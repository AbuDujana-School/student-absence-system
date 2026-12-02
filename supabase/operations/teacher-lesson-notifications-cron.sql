-- Run only after reviewing the migration and deploying the Edge Functions.
-- Enable pg_cron and pg_net from Supabase Dashboard > Database > Extensions first.
-- Store these values in Supabase Vault (run once; never commit real values):
--
-- select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co', 'project_url');
-- select vault.create_secret('YOUR_SUPABASE_PUBLISHABLE_KEY', 'publishable_key');
-- select vault.create_secret('GENERATE_A_LONG_RANDOM_SECRET', 'teacher_lesson_cron_secret');
--
-- Also set the identical random secret as the Edge Function secret:
-- TEACHER_LESSON_CRON_SECRET
--
-- VAPID secrets required by the dispatcher:
-- VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
--
-- This job invokes the dispatcher once per minute. All lesson time decisions
-- are made by the function in Asia/Muscat, not by the database server timezone.
-- Make re-application safe: remove only this feature's prior named job.
-- Refuse to schedule if the required extensions or Vault entries are missing.
-- This preflight intentionally runs before unscheduling/replacing the feature job.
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
  from unnest(array['project_url', 'publishable_key', 'teacher_lesson_cron_secret']) as required(name)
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
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
        || '/functions/v1/send-teacher-lesson-notifications',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'teacher_lesson_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 55000
    ) as request_id;
  $job$
);
