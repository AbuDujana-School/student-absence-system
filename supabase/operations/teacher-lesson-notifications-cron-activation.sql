-- Opt-in operator procedure. Review and test before running against a school project.
-- Existing notification settings and the dispatcher's in-job guard remain authoritative.
-- This script only pauses/resumes the exact named lesson notification cron job.
-- Run as the database owner of the existing cron job; never as a browser role.
BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- Track only a pause performed by this feature, so a manually paused cron job
-- is never started when notification control is toggled.
CREATE TABLE IF NOT EXISTS private.teacher_lesson_notification_cron_pause (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  job_id bigint NOT NULL
);
ALTER TABLE private.teacher_lesson_notification_cron_pause ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.teacher_lesson_notification_cron_pause FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.reconcile_teacher_lesson_notification_cron_activation()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_job_id bigint;
  v_active boolean;
  v_schedule text;
  v_command text;
  v_disabled boolean;
  v_paused_job_id bigint;
BEGIN
  -- Serialize this event-driven reconciliation with operator rescheduling.
  PERFORM pg_advisory_xact_lock(hashtextextended('private.teacher_lesson_notification_cron_activation', 0));
  -- A restored database without pg_cron or without this job must still be
  -- writable. The setup procedure reconciles the job after it is created.
  IF to_regclass('cron.job') IS NULL THEN
    RETURN;
  END IF;

  BEGIN
    SELECT jobid, active, schedule, command
      INTO STRICT v_job_id, v_active, v_schedule, v_command
    FROM cron.job
    WHERE jobname = 'teacher-lesson-notifications-every-minute'
    FOR UPDATE;
  EXCEPTION
    WHEN no_data_found THEN RETURN;
    WHEN too_many_rows THEN
      RAISE EXCEPTION 'Ambiguous lesson notification dispatcher; no cron job was altered';
  END;

  IF v_schedule IS DISTINCT FROM '* * * * *'
     OR position('/functions/v1/send-teacher-lesson-notifications' IN coalesce(v_command, '')) = 0 THEN
    RAISE EXCEPTION 'Unexpected lesson notification dispatcher definition; no cron job was altered';
  END IF;

  -- Match the current cron guard: missing setting => enabled; explicit false
  -- => disabled. This is a read only when the control changes, not per minute.
  SELECT EXISTS (
    SELECT 1 FROM public.school_settings
    WHERE key = 'teacher_lesson_notifications' AND value->>'enabled' = 'false'
  ) INTO v_disabled;

  SELECT job_id INTO v_paused_job_id
  FROM private.teacher_lesson_notification_cron_pause
  WHERE singleton;

  -- A maintenance reschedule can replace the job ID; do not resurrect or
  -- reuse a marker from a different job.
  IF v_paused_job_id IS NOT NULL AND v_paused_job_id <> v_job_id THEN
    DELETE FROM private.teacher_lesson_notification_cron_pause WHERE singleton;
    v_paused_job_id := NULL;
  END IF;

  IF v_disabled AND v_active IS TRUE THEN
    -- Change only "active": schedule, command, database and owner are untouched.
    PERFORM cron.alter_job(v_job_id, NULL, NULL, NULL, NULL, false);
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job_id AND active IS FALSE) THEN
      RAISE EXCEPTION 'Lesson notification cron pause could not be verified';
    END IF;
    INSERT INTO private.teacher_lesson_notification_cron_pause(singleton, job_id)
      VALUES (true, v_job_id)
      ON CONFLICT (singleton) DO UPDATE SET job_id = EXCLUDED.job_id;
  ELSIF NOT v_disabled AND v_paused_job_id = v_job_id THEN
    -- Only resume a job paused by this feature; leave manual pauses alone.
    IF v_active IS FALSE THEN
      PERFORM cron.alter_job(v_job_id, NULL, NULL, NULL, NULL, true);
      IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job_id AND active IS TRUE) THEN
        RAISE EXCEPTION 'Lesson notification cron resume could not be verified';
      END IF;
    END IF;
    DELETE FROM private.teacher_lesson_notification_cron_pause WHERE singleton;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION private.reconcile_teacher_lesson_notification_cron_activation() FROM PUBLIC, anon, authenticated, service_role;

-- Existing authorized school_settings writes are the sole event source.
-- The private trigger runs as its owner; no public RPC or new grant is exposed.
CREATE OR REPLACE FUNCTION private.on_teacher_lesson_notification_control_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN
  PERFORM private.reconcile_teacher_lesson_notification_cron_activation();
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION private.on_teacher_lesson_notification_control_change() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER teacher_lesson_notification_cron_after_insert
AFTER INSERT ON public.school_settings
FOR EACH ROW WHEN (NEW.key = 'teacher_lesson_notifications')
EXECUTE FUNCTION private.on_teacher_lesson_notification_control_change();

CREATE OR REPLACE TRIGGER teacher_lesson_notification_cron_after_update
AFTER UPDATE OF key, value ON public.school_settings
FOR EACH ROW WHEN (OLD.key = 'teacher_lesson_notifications' OR NEW.key = 'teacher_lesson_notifications')
EXECUTE FUNCTION private.on_teacher_lesson_notification_control_change();

CREATE OR REPLACE TRIGGER teacher_lesson_notification_cron_after_delete
AFTER DELETE ON public.school_settings
FOR EACH ROW WHEN (OLD.key = 'teacher_lesson_notifications')
EXECUTE FUNCTION private.on_teacher_lesson_notification_control_change();

-- Preserve the existing setting exactly; reconcile only the job activation.
SELECT private.reconcile_teacher_lesson_notification_cron_activation();

COMMIT;
