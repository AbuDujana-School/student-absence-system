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
-- Preserve the existing named job ID, owner, database and active state.
-- Refuse to schedule if the required extensions or Vault entries are missing.
-- This preflight intentionally runs before touching the job.
-- No trigger or new privilege is installed. Apply only with operator approval.
BEGIN;
-- Match the activation trigger lock order: school settings before the shared advisory lock.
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

do $schedule$
declare
  v_job_id bigint;
  v_owner text;
  v_existing_schedule text;
  v_existing_command text;
  -- In UTC/GMT the entire UTC Friday is within the Muscat weekend.
  -- UTC Saturday evening is already Sunday in Muscat, so preserve it.
  -- If cron timezone changes, fall back to the original minute cadence.
  v_schedule text := case
    when current_setting('cron.timezone', true) in ('GMT', 'UTC', 'Etc/UTC')
      then '* * * * 0-4,6'
    else '* * * * *'
  end;
  v_command text := $job$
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
  $job$;
begin
  begin
    select jobid, username, schedule, command
      into strict v_job_id, v_owner, v_existing_schedule, v_existing_command
    -- Supabase owns cron.job as supabase_admin; postgres may read it and call
    -- cron.alter_job but cannot SELECT FOR UPDATE or UPDATE the catalog directly.
    from cron.job
    where jobname = 'teacher-lesson-notifications-every-minute';
  exception
    when no_data_found then
      perform cron.schedule('teacher-lesson-notifications-every-minute', v_schedule, v_command);
      return;
    when too_many_rows then
      raise exception 'Ambiguous notification job; setup refused';
  end;
  if v_owner is distinct from current_user
     or v_existing_schedule not in ('* * * * *', '* * * * 0-4,6')
     or position('/functions/v1/send-teacher-lesson-notifications' in v_existing_command) = 0
     or position('teacher_lesson_notifications' in v_existing_command) = 0 then
    raise exception 'Unexpected notification job definition; setup refused';
  end if;
  -- Preserve active, owner, database and job ID; do not reactivate a manual pause.
  if v_existing_schedule is distinct from v_schedule or v_existing_command is distinct from v_command then
    perform cron.alter_job(v_job_id, schedule := v_schedule, command := v_command);
  end if;
end
$schedule$;

-- Reconcile the optional controller after both an existing-job update and a fresh schedule.
DO $activation$
BEGIN
  IF to_regprocedure('private.reconcile_teacher_lesson_notification_cron_activation()') IS NOT NULL THEN
    PERFORM private.reconcile_teacher_lesson_notification_cron_activation();
  END IF;
END
$activation$;

COMMIT;
