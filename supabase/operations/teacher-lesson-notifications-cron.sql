-- Run only after reviewing the migration and deploying the Edge Functions.
-- Enable pg_cron and pg_net from Supabase Dashboard > Database > Extensions first.
-- Store the following runtime configuration values in Supabase Vault:
-- project_url, publishable_key, teacher_lesson_cron_secret,
-- VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT.
-- Edge Functions read VAPID and cron credentials through the
-- service_role-only RPC public.get_teacher_lesson_notification_config().
-- Never commit real secret values to the repository.
--
-- This job keeps its one-minute cadence on school workdays. The dispatcher
-- decides lesson times in Asia/Muscat. The outer database-side day guard uses
-- that same timezone and prevents both Edge Function calls and Vault reads
-- on Friday/Saturday, regardless of the database server timezone.
-- PostgreSQL DOW is 0=Sunday through 6=Saturday; Oman workdays are 0..4.
-- Make re-application safe: remove only this feature's prior named job.
-- Refuse to schedule if the required extensions or Vault entries are missing.
-- This preflight intentionally runs before unscheduling/replacing the feature job.
BEGIN;
-- Match the setting-update trigger lock order to avoid waiting on a row held
-- by a transaction that is itself waiting for the advisory lock.
LOCK TABLE public.school_settings IN SHARE ROW EXCLUSIVE MODE;
SELECT pg_advisory_xact_lock(hashtextextended('private.teacher_lesson_notification_cron_activation', 0));

do $preflight$
declare
  missing_secrets text;
begin
  if to_regnamespace('cron') is null then
    raise exception 'pg_cron is not enabled; enable it before scheduling lesson notifications.';
  end if;
  if to_regnamespace('net') is null then
    raise exception 'pg_net is not enabled; enable it before scheduling lesson notifications.';
  end if;
  if to_regnamespace('vault') is null or to_regclass('vault.decrypted_secrets') is null then
    raise exception 'Supabase Vault is not available in this project.';
  end if;

  select string_agg(required.name, ', ' order by required.name)
    into missing_secrets
  from unnest(array['project_url', 'publishable_key', 'teacher_lesson_cron_secret', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT']) as required(name)
  where not exists (
    select 1
    from vault.decrypted_secrets as stored
    where stored.name = required.name
      and length(btrim(coalesce(stored.decrypted_secret, ''))) > 0
  );

  if missing_secrets is not null then
    raise exception 'Missing non-empty Vault secrets: %', missing_secrets;
  end if;
end
$preflight$;

select cron.unschedule(jobid)
from cron.job
where jobname = 'teacher-lesson-notifications-every-minute';

select cron.schedule(
  'teacher-lesson-notifications-every-minute',
  '* * * * *',
  $job$
    -- The outer CASE must pass the Muscat workday check before the disabled
    -- setting is read; the inner CASE preserves the existing explicit-false
    -- guard. Neither branch performs an HTTP request or reads Vault secrets
    -- on Friday or Saturday.
    select case
      when extract(dow from (clock_timestamp() at time zone 'Asia/Muscat'))::integer between 0 and 4
      then case
        when not exists (
          select 1
          from public.school_settings
          where key = 'teacher_lesson_notifications'
            and value->>'enabled' = 'false'
        )
        then net.http_post(
          url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
            || '/functions/v1/send-teacher-lesson-notifications',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
            'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'teacher_lesson_cron_secret')
          ),
          body := '{}'::jsonb,
          timeout_milliseconds := 55000
        )
        else null
      end
      else null
    end as request_id;
  $job$
);

-- If the optional owner-installed pause controller exists, reconcile after
-- rescheduling so an explicitly disabled setting cannot leave the job active.
DO $activation$
BEGIN
  IF to_regprocedure('private.reconcile_teacher_lesson_notification_cron_activation()') IS NOT NULL THEN
    PERFORM private.reconcile_teacher_lesson_notification_cron_activation();
  END IF;
END
$activation$;

COMMIT;
