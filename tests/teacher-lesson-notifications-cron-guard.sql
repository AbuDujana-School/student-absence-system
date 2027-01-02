-- Isolated pg_cron command rewrite test.
-- This fixture simulates the catalog/function signature; it never calls an HTTP endpoint.

CREATE SCHEMA cron;
CREATE TABLE cron.job (
  jobid bigint PRIMARY KEY,
  jobname text NOT NULL UNIQUE,
  schedule text NOT NULL,
  command text NOT NULL,
  database text NOT NULL,
  username text NOT NULL,
  active boolean NOT NULL
);

CREATE FUNCTION cron.alter_job(
  job_id bigint,
  schedule text,
  command text,
  database text,
  username text,
  active boolean
)
RETURNS void
LANGUAGE plpgsql
AS $alter_job$
BEGIN
  UPDATE cron.job
  SET schedule = $2,
      command = $3,
      database = $4,
      username = $5,
      active = $6
  WHERE jobid = $1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cron.alter_job fixture could not find job %', $1;
  END IF;
END;
$alter_job$;

INSERT INTO cron.job(jobid, jobname, schedule, command, database, username, active)
VALUES (
  7001,
  'teacher-lesson-notifications-every-minute',
  '* * * * *',
  'SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.school_settings WHERE key = ''teacher_lesson_notifications'' AND value->>''enabled'' = ''false'') THEN net.http_post(url := ''https://project.example.test/functions/v1/send-teacher-lesson-notifications'', headers := jsonb_build_object(''apikey'', ''fixture-key''), body := ''{}''::jsonb, timeout_milliseconds := 55000) ELSE NULL END;',
  'postgres',
  'postgres',
  true
);

\i supabase/migrations/20261226160000_teacher_lesson_notifications_cron_schoolday_guard.sql
\i supabase/migrations/20261226160000_teacher_lesson_notifications_cron_schoolday_guard.sql

DO $cron_guard_test$
DECLARE
  job cron.job%ROWTYPE;
  guard_text constant text := 'extract(dow from ((now() at time zone ''utc'') + interval ''4 hours'')) between 0 and 4';
BEGIN
  SELECT * INTO job
  FROM cron.job
  WHERE jobname = 'teacher-lesson-notifications-every-minute';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Notification cron job disappeared';
  END IF;

  IF job.schedule IS DISTINCT FROM '* * * * *'
     OR job.database IS DISTINCT FROM 'postgres'
     OR job.username IS DISTINCT FROM 'postgres'
     OR job.active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Cron cadence, target database/user or active state changed';
  END IF;

  IF position('case when ' || guard_text || ' then not exists' IN lower(job.command)) = 0 THEN
    RAISE EXCEPTION 'The Muscat day guard must wrap, and therefore short-circuit, the settings subquery';
  END IF;
  IF position('net.http_post(' IN lower(job.command)) = 0
     OR position('teacher_lesson_notifications' IN job.command) = 0
     OR position('send-teacher-lesson-notifications' IN job.command) = 0
     OR position('fixture-key' IN job.command) = 0
     OR position('timeout_milliseconds := 55000' IN job.command) = 0 THEN
    RAISE EXCEPTION 'The original enabled check or HTTP request payload was not preserved';
  END IF;
  IF (length(lower(job.command)) - length(replace(lower(job.command), guard_text, ''))) / length(guard_text) <> 1 THEN
    RAISE EXCEPTION 'The Muscat day guard must be inserted exactly once';
  END IF;

  -- pg_cron runs on UTC here. Adding four hours must classify the local
  -- Muscat day correctly across both Friday and Sunday midnight boundaries.
  IF extract(dow FROM (timestamp '2026-12-24 19:59:59' + interval '4 hours')) <> 4
     OR extract(dow FROM (timestamp '2026-12-24 20:00:00' + interval '4 hours')) <> 5
     OR extract(dow FROM (timestamp '2026-12-19 19:59:59' + interval '4 hours')) <> 6
     OR extract(dow FROM (timestamp '2026-12-19 20:00:00' + interval '4 hours')) <> 0 THEN
    RAISE EXCEPTION 'UTC-to-Muscat school-day boundaries are incorrect';
  END IF;
END
$cron_guard_test$;
