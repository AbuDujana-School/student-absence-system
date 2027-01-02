\set ON_ERROR_STOP on
-- Run only inside the disposable CI PostgreSQL instance with pg_cron installed.
-- All cron commands are harmless synthetic SELECTs and contain no credentials.
CREATE EXTENSION pg_cron;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE TABLE public.school_settings (key text PRIMARY KEY, value jsonb NOT NULL);
GRANT SELECT,INSERT,UPDATE,DELETE ON public.school_settings TO service_role;

SELECT cron.schedule('teacher-lesson-notifications-every-minute', '* * * * 0-4,6',
  'SELECT 1 /* /functions/v1/send-teacher-lesson-notifications */') AS dispatcher_id \gset
SELECT cron.schedule('synthetic-unrelated-job', '0 0 1 1 *', 'SELECT 2') AS unrelated_id \gset

-- Snapshot only synthetic job definition metadata, to assert exact preservation.
CREATE TEMP TABLE before_jobs AS
 SELECT jobid, jobname, schedule, command, database, username
 FROM cron.job WHERE jobname IN ('teacher-lesson-notifications-every-minute','synthetic-unrelated-job');

INSERT INTO public.school_settings VALUES ('teacher_lesson_notifications','{"enabled":false}');
\ir ../supabase/operations/teacher-lesson-notifications-cron-activation.sql
DO $$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobname='teacher-lesson-notifications-every-minute') IS DISTINCT FROM false
 OR (SELECT active FROM cron.job WHERE jobname='synthetic-unrelated-job') IS DISTINCT FROM true
 OR EXISTS (
   SELECT * FROM before_jobs
   EXCEPT
   SELECT jobid,jobname,schedule,command,database,username
   FROM cron.job WHERE jobname IN ('teacher-lesson-notifications-every-minute','synthetic-unrelated-job')
 )
 THEN RAISE EXCEPTION 'Real pg_cron pause changed a job definition or touched an unrelated job'; END IF;
END $$;

SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":true}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobname='teacher-lesson-notifications-every-minute') IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Real pg_cron did not resume the feature-paused job'; END IF;
END $$;


-- A maintenance hold made while the feature already paused the job survives
-- enabling the setting; owner release returns it to the enabled state.
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":false}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
SELECT private.pause_teacher_lesson_notification_cron_for_maintenance();
-- An external activation is corrected by the next setting event during maintenance.
SELECT cron.alter_job(:dispatcher_id, active:=true);
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":false}' WHERE key='teacher_lesson_notifications';
UPDATE public.school_settings SET value='{"enabled":true}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobname='teacher-lesson-notifications-every-minute') IS DISTINCT FROM false
 OR (SELECT pause_reason FROM private.teacher_lesson_notification_cron_pause WHERE singleton) IS DISTINCT FROM 'maintenance'
 THEN RAISE EXCEPTION 'Real pg_cron maintenance override was lost on setting enable'; END IF;
END $test$;
SELECT private.release_teacher_lesson_notification_cron_maintenance();
DO $test$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobname='teacher-lesson-notifications-every-minute') IS DISTINCT FROM true
 OR EXISTS (SELECT 1 FROM private.teacher_lesson_notification_cron_pause)
 THEN RAISE EXCEPTION 'Real pg_cron maintenance release did not restore enabled operation'; END IF;
END $test$;

-- Confirm an extension-level maintenance pause is not overridden.
SELECT cron.alter_job(:dispatcher_id, active:=false);
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":false}' WHERE key='teacher_lesson_notifications';
UPDATE public.school_settings SET value='{"enabled":true}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobname='teacher-lesson-notifications-every-minute') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'Real pg_cron manually paused job was resumed unexpectedly'; END IF;
END $$;

-- Resume administratively, then pause via the application setting, and rollback.
SELECT cron.alter_job(:dispatcher_id, active:=true);
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":false}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobname='teacher-lesson-notifications-every-minute') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'Expected real cron pause before rollback'; END IF;
END $$;
\ir ../supabase/operations/teacher-lesson-notifications-cron-activation-rollback.sql

DO $$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobname='teacher-lesson-notifications-every-minute') IS DISTINCT FROM true
 OR (SELECT value->>'enabled' FROM public.school_settings WHERE key='teacher_lesson_notifications') IS DISTINCT FROM 'false'
 OR (SELECT active FROM cron.job WHERE jobname='synthetic-unrelated-job') IS DISTINCT FROM true
 OR EXISTS (
   SELECT * FROM before_jobs
   EXCEPT
   SELECT jobid,jobname,schedule,command,database,username
   FROM cron.job WHERE jobname IN ('teacher-lesson-notifications-every-minute','synthetic-unrelated-job')
 )
 OR (SELECT count(*) FROM cron.job WHERE jobname IN ('teacher-lesson-notifications-every-minute','synthetic-unrelated-job')) <> 2
 THEN RAISE EXCEPTION 'Real pg_cron rollback or job definition changed'; END IF;
END $$;
SELECT 'real pg_cron: isolated activation and rollback checks passed' AS result;
