\set ON_ERROR_STOP on
-- Disposable PostgreSQL with real pg_cron; no external network or real secrets.
CREATE EXTENSION pg_cron;
CREATE SCHEMA net;
CREATE SCHEMA vault;
CREATE TABLE vault.decrypted_secrets(name text PRIMARY KEY, decrypted_secret text NOT NULL);
INSERT INTO vault.decrypted_secrets
SELECT name, 'synthetic-only' FROM unnest(ARRAY['project_url','publishable_key',
'teacher_lesson_cron_secret','VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT']) name;
CREATE TABLE public.school_settings(key text PRIMARY KEY, value jsonb NOT NULL);
INSERT INTO public.school_settings VALUES ('teacher_lesson_notifications','{"enabled":false}');
CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic test must never dispatch HTTP'; END $$;

SELECT cron.schedule('teacher-lesson-notifications-every-minute','* * * * *',
'SELECT 1 /* /functions/v1/send-teacher-lesson-notifications teacher_lesson_notifications */') AS target_id \gset
SELECT cron.alter_job(:target_id, active:=false);
SELECT cron.schedule('unrelated-test-job','0 0 1 1 *','SELECT 2') AS other_id \gset
CREATE TEMP TABLE snapshot AS SELECT jobid,jobname,username,database,active,command,schedule
FROM cron.job WHERE jobname IN ('teacher-lesson-notifications-every-minute','unrelated-test-job');
\ir ../supabase/operations/teacher-lesson-notifications-cron.sql
\ir ../supabase/operations/teacher-lesson-notifications-cron.sql
DO $test$ BEGIN
 IF current_setting('cron.timezone') NOT IN ('GMT','UTC','Etc/UTC') THEN RAISE EXCEPTION 'Unexpected runner cron timezone'; END IF;
 IF NOT EXISTS (SELECT 1 FROM cron.job j JOIN snapshot s USING(jobid,jobname,username,database,active)
 WHERE j.jobname='teacher-lesson-notifications-every-minute' AND j.schedule='* * * * 0-4,6'
 AND j.active=false AND j.command LIKE '%Asia/Muscat%' AND j.command LIKE '%teacher_lesson_notifications%')
 THEN RAISE EXCEPTION 'Target job identity, activation, or guarded schedule changed unexpectedly'; END IF;
 IF NOT EXISTS (SELECT 1 FROM cron.job j JOIN snapshot s USING(jobid,jobname,username,database,active,command,schedule)
 WHERE j.jobname='unrelated-test-job') THEN RAISE EXCEPTION 'Unrelated job changed'; END IF;
 IF (SELECT count(*) FROM cron.job WHERE jobname='teacher-lesson-notifications-every-minute')<>1
 OR (SELECT value->>'enabled' FROM public.school_settings WHERE key='teacher_lesson_notifications')<>'false'
 THEN RAISE EXCEPTION 'Unexpected duplicate job or setting change'; END IF;
END $test$;
SELECT 'real pg_cron: existing identity, pause, unrelated job and setting preserved' AS result;
