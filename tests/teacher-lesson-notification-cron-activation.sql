\set ON_ERROR_STOP on
-- Isolated synthetic database only. No real cron extension or school data.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA cron;
CREATE TABLE public.school_settings (key text PRIMARY KEY, value jsonb NOT NULL);
GRANT SELECT,INSERT,UPDATE,DELETE ON public.school_settings TO service_role;
CREATE TABLE cron.job (
  jobid bigint PRIMARY KEY, jobname text NOT NULL, schedule text NOT NULL,
  command text NOT NULL, database text NOT NULL, username text NOT NULL, active boolean NOT NULL
);
CREATE TABLE cron.alter_calls (job_id bigint, active boolean);
CREATE FUNCTION cron.alter_job(job_id bigint, schedule text DEFAULT NULL,
    command text DEFAULT NULL, database text DEFAULT NULL,
    username text DEFAULT NULL, active boolean DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- The mock actively refuses all changes except active, exactly the intended API.
  IF schedule IS NOT NULL OR command IS NOT NULL OR database IS NOT NULL OR username IS NOT NULL
    THEN RAISE EXCEPTION 'Unexpected cron definition change'; END IF;
  INSERT INTO cron.alter_calls VALUES (job_id, active);
  UPDATE cron.job j SET active = alter_job.active WHERE j.jobid = alter_job.job_id;
END;
$$;
REVOKE ALL ON FUNCTION cron.alter_job(bigint,text,text,text,text,boolean) FROM PUBLIC;
INSERT INTO cron.job VALUES
 (1, 'teacher-lesson-notifications-every-minute', '* * * * 0-4,6', '/functions/v1/send-teacher-lesson-notifications', 'synthetic', 'owner', true),
 (2, 'unrelated-job', '* * * * *', 'select 1', 'synthetic', 'owner', true);
INSERT INTO public.school_settings VALUES ('teacher_lesson_notifications', '{"enabled":true}');

-- Existing enabled job remains untouched; installer is idempotent.
\ir ../supabase/operations/teacher-lesson-notifications-cron-activation.sql
\ir ../supabase/operations/teacher-lesson-notifications-cron-activation.sql

DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM cron.alter_calls) THEN RAISE EXCEPTION 'Unnecessary alter call at install'; END IF;
 IF has_table_privilege('anon','private.teacher_lesson_notification_cron_pause','SELECT')
 OR has_table_privilege('authenticated','private.teacher_lesson_notification_cron_pause','SELECT')
 OR has_table_privilege('service_role','private.teacher_lesson_notification_cron_pause','SELECT')
 OR has_function_privilege('anon','private.reconcile_teacher_lesson_notification_cron_activation()','EXECUTE')
 OR has_function_privilege('authenticated','private.reconcile_teacher_lesson_notification_cron_activation()','EXECUTE')
 OR has_function_privilege('service_role','private.reconcile_teacher_lesson_notification_cron_activation()','EXECUTE')
 OR has_function_privilege('anon','private.on_teacher_lesson_notification_control_change()','EXECUTE')
 OR has_function_privilege('authenticated','private.on_teacher_lesson_notification_control_change()','EXECUTE')
 OR has_function_privilege('service_role','private.on_teacher_lesson_notification_control_change()','EXECUTE')
 THEN RAISE EXCEPTION 'Private activation objects unexpectedly callable/readable'; END IF;
END $$;

-- Actual authorized setting upsert takes effect transactionally, without a
-- direct cron grant to the API role. Unrelated settings do not touch cron.
SET ROLE service_role;
INSERT INTO public.school_settings VALUES ('unrelated', '{"enabled":false}');
UPDATE public.school_settings SET value='{"enabled":false}' WHERE key='unrelated';
INSERT INTO public.school_settings VALUES ('teacher_lesson_notifications','{"enabled":false}')
 ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value;
UPDATE public.school_settings SET value='{"enabled":false,"updated_at":"synthetic"}'
 WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobid=1) IS DISTINCT FROM false
 OR (SELECT schedule FROM cron.job WHERE jobid=1) IS DISTINCT FROM '* * * * 0-4,6'
 OR NOT (SELECT active FROM cron.job WHERE jobid=2)
 OR (SELECT count(*) FROM cron.alter_calls) <> 1
 OR (SELECT job_id FROM private.teacher_lesson_notification_cron_pause WHERE singleton) IS DISTINCT FROM 1::bigint
 THEN RAISE EXCEPTION 'Disable, no-op or isolation failure'; END IF;
END $$;

SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":true}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $$ BEGIN
 IF NOT (SELECT active FROM cron.job WHERE jobid=1)
 OR (SELECT schedule FROM cron.job WHERE jobid=1) IS DISTINCT FROM '* * * * 0-4,6'
 OR (SELECT count(*) FROM cron.alter_calls) <> 2
 OR EXISTS (SELECT 1 FROM private.teacher_lesson_notification_cron_pause)
 THEN RAISE EXCEPTION 'Re-enable failed'; END IF;
END $$;

-- Reinstall while already disabled is an idempotent no-op for the pause.
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":false}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
\ir ../supabase/operations/teacher-lesson-notifications-cron-activation.sql
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":true}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM cron.alter_calls) <> 4 THEN RAISE EXCEPTION 'Reinstall during pause changed activation'; END IF;
END $$;

-- A maintenance-paused job must NOT be activated by the setting toggle.
SELECT cron.alter_job(1,active:=false);
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":false}' WHERE key='teacher_lesson_notifications';
UPDATE public.school_settings SET value='{"enabled":true}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobid=1)
 OR (SELECT count(*) FROM cron.alter_calls) <> 5
 THEN RAISE EXCEPTION 'Manual pause was not preserved'; END IF;
END $$;

-- Installing again while the setting is already disabled should pause a job
-- that a maintenance operation has recreated active, without touching settings.
SELECT cron.alter_job(1,active:=true);
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":false}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DELETE FROM cron.job WHERE jobid=1;
-- No job yet (e.g. a restore) is a safe no-op, not an application outage.
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":false,"updated_at":"restore"}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
INSERT INTO cron.job VALUES
 (3, 'teacher-lesson-notifications-every-minute', '* * * * 0-4,6', '/functions/v1/send-teacher-lesson-notifications', 'synthetic', 'owner', true);
SELECT private.reconcile_teacher_lesson_notification_cron_activation();
DO $$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobid=3) IS DISTINCT FROM false
 OR (SELECT job_id FROM private.teacher_lesson_notification_cron_pause WHERE singleton) IS DISTINCT FROM 3::bigint
 OR (SELECT value->>'enabled' FROM public.school_settings WHERE key='teacher_lesson_notifications') <> 'false'
 THEN RAISE EXCEPTION 'Rescheduled job was not reconciled'; END IF;
END $$;

-- Setting removal has the current default-enabled semantics. Only the job
-- previously paused by this feature can resume.
SET ROLE service_role;
DELETE FROM public.school_settings WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $$ BEGIN
 IF NOT (SELECT active FROM cron.job WHERE jobid=3)
 OR EXISTS (SELECT 1 FROM private.teacher_lesson_notification_cron_pause)
 THEN RAISE EXCEPTION 'Default enabled after deletion was not preserved'; END IF;
END $$;

-- Unexpected schedule or dispatcher identity fails closed; the setting
-- mutation is rolled back instead of silently reporting a false success.
UPDATE cron.job SET schedule='0 * * * *' WHERE jobid=3;
DO $$ BEGIN
 BEGIN
   INSERT INTO public.school_settings VALUES ('teacher_lesson_notifications','{"enabled":false}');
   RAISE EXCEPTION 'Unexpected definition should have failed';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM NOT LIKE 'Unexpected lesson notification dispatcher definition%' THEN RAISE; END IF;
 END;
 IF EXISTS (SELECT 1 FROM public.school_settings WHERE key='teacher_lesson_notifications') THEN
   RAISE EXCEPTION 'Setting mutation was not rolled back';
 END IF;
END $$;
UPDATE cron.job SET schedule='* * * * 0-4,6' WHERE jobid=3;

-- The alternate all-minute schedule is also supported when cron.timezone is not UTC/GMT.
UPDATE cron.job SET schedule='* * * * *' WHERE jobid=3;
SET ROLE service_role;
INSERT INTO public.school_settings VALUES ('teacher_lesson_notifications','{"enabled":false}')
  ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value;
RESET ROLE;
DO $schedule_test$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobid=3) IS DISTINCT FROM false
 OR (SELECT schedule FROM cron.job WHERE jobid=3) IS DISTINCT FROM '* * * * *'
 OR (SELECT job_id FROM private.teacher_lesson_notification_cron_pause WHERE singleton) IS DISTINCT FROM 3::bigint
 THEN RAISE EXCEPTION 'All-minute schedule was not accepted and preserved'; END IF;
END $schedule_test$;
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":true}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $schedule_test$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobid=3) IS DISTINCT FROM true
 OR (SELECT schedule FROM cron.job WHERE jobid=3) IS DISTINCT FROM '* * * * *'
 THEN RAISE EXCEPTION 'All-minute schedule was not restored exactly'; END IF;
END $schedule_test$;
UPDATE cron.job SET schedule='* * * * 0-4,6' WHERE jobid=3;

-- Maintenance requested after the feature paused the job must survive a
-- setting toggle; release returns the job to the current setting.
SET ROLE service_role;
INSERT INTO public.school_settings VALUES ('teacher_lesson_notifications','{"enabled":false}')
  ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value;
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobid=3) IS DISTINCT FROM false
 OR (SELECT pause_reason FROM private.teacher_lesson_notification_cron_pause WHERE singleton) IS DISTINCT FROM 'disabled'
 THEN RAISE EXCEPTION 'Expected an automatic disabled pause before maintenance override'; END IF;
END $test$;
SELECT private.pause_teacher_lesson_notification_cron_for_maintenance();
-- Re-enable the job externally; the next setting event must re-assert maintenance.
SELECT cron.alter_job(3,active:=true);
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":false,"updated_at":"maintenance-check"}' WHERE key='teacher_lesson_notifications';
UPDATE public.school_settings SET value='{"enabled":true}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobid=3) IS DISTINCT FROM false
 OR (SELECT pause_reason FROM private.teacher_lesson_notification_cron_pause WHERE singleton) IS DISTINCT FROM 'maintenance'
 OR (SELECT resume_on_release FROM private.teacher_lesson_notification_cron_pause WHERE singleton) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'A maintenance override was lost when notifications were enabled'; END IF;
END $test$;
SELECT private.release_teacher_lesson_notification_cron_maintenance();
DO $test$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobid=3) IS DISTINCT FROM true
 OR EXISTS (SELECT 1 FROM private.teacher_lesson_notification_cron_pause)
 THEN RAISE EXCEPTION 'Releasing a feature-paused maintenance hold did not restore enabled operation'; END IF;
END $test$;

-- A job manually inactive before automatic control must remain inactive. The
-- maintenance helper records that pre-existing state and release keeps it.
SELECT cron.alter_job(3,active:=false);
SET ROLE service_role;
UPDATE public.school_settings SET value='{"enabled":false}' WHERE key='teacher_lesson_notifications';
UPDATE public.school_settings SET value='{"enabled":true}' WHERE key='teacher_lesson_notifications';
RESET ROLE;
DO $test$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobid=3) IS DISTINCT FROM false
 OR EXISTS (SELECT 1 FROM private.teacher_lesson_notification_cron_pause)
 THEN RAISE EXCEPTION 'A pre-existing manual pause was changed by automatic control'; END IF;
END $test$;
SELECT private.pause_teacher_lesson_notification_cron_for_maintenance();
DO $test$ BEGIN
 IF (SELECT resume_on_release FROM private.teacher_lesson_notification_cron_pause WHERE singleton) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'The maintenance helper did not capture the pre-existing inactive state'; END IF;
END $test$;
SELECT private.release_teacher_lesson_notification_cron_maintenance();
DO $test$ BEGIN
 IF (SELECT active FROM cron.job WHERE jobid=3) IS DISTINCT FROM false
 OR EXISTS (SELECT 1 FROM private.teacher_lesson_notification_cron_pause)
 THEN RAISE EXCEPTION 'Releasing maintenance unexpectedly resumed a pre-existing manual pause'; END IF;
END $test$;
SELECT cron.alter_job(3,active:=true);

-- Rollback restores only the previous active state. The disabled setting is
-- untouched, so the normal in-job guard continues to prevent HTTP dispatch.
SET ROLE service_role;
INSERT INTO public.school_settings VALUES ('teacher_lesson_notifications','{"enabled":false}')
  ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value;
RESET ROLE;
\ir ../supabase/operations/teacher-lesson-notifications-cron-activation-rollback.sql
DO $$ BEGIN
 IF NOT (SELECT active FROM cron.job WHERE jobid=3)
 OR (SELECT value->>'enabled' FROM public.school_settings WHERE key='teacher_lesson_notifications') <> 'false'
 OR EXISTS (SELECT 1 FROM private.teacher_lesson_notification_cron_pause)
 OR to_regprocedure('private.reconcile_teacher_lesson_notification_cron_activation()') IS NOT NULL
 OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE 'teacher_lesson_notification_cron_after_%')
 OR EXISTS (SELECT 1 FROM cron.alter_calls WHERE job_id=2)
 THEN RAISE EXCEPTION 'Rollback or job isolation failure'; END IF;
END $$;
SELECT 'cron activation: all isolated SQL checks passed' AS result;
