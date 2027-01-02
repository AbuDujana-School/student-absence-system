-- Opt-in operator procedure. Review and test before running against a school project.
-- Existing notification settings and the dispatcher's in-job guard remain authoritative.
-- This script only pauses/resumes the exact named lesson notification cron job.
-- Run as the database owner of the existing cron job; never as a browser role.
BEGIN;

-- Match the setting-update trigger lock order: settings table before advisory lock.
LOCK TABLE public.school_settings IN SHARE ROW EXCLUSIVE MODE;
SELECT pg_advisory_xact_lock(hashtextextended('private.teacher_lesson_notification_cron_activation', 0));

CREATE SCHEMA IF NOT EXISTS private;

-- Track only a pause performed by this feature, so a manually paused cron job
-- is never started when notification control is toggled.
CREATE TABLE IF NOT EXISTS private.teacher_lesson_notification_cron_pause (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  job_id bigint NOT NULL,
  pause_reason text NOT NULL DEFAULT 'disabled',
  resume_on_release boolean NOT NULL DEFAULT true
);
ALTER TABLE private.teacher_lesson_notification_cron_pause
  ADD COLUMN IF NOT EXISTS pause_reason text NOT NULL DEFAULT 'disabled';
ALTER TABLE private.teacher_lesson_notification_cron_pause
  ADD COLUMN IF NOT EXISTS resume_on_release boolean NOT NULL DEFAULT true;
DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'teacher_lesson_notification_cron_pause_reason_check'
      AND conrelid = 'private.teacher_lesson_notification_cron_pause'::regclass
  ) THEN
    ALTER TABLE private.teacher_lesson_notification_cron_pause
      ADD CONSTRAINT teacher_lesson_notification_cron_pause_reason_check
      CHECK (pause_reason IN ('disabled','maintenance'));
  END IF;
END
$constraint$;
ALTER TABLE private.teacher_lesson_notification_cron_pause ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.teacher_lesson_notification_cron_pause FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.reconcile_teacher_lesson_notification_cron_activation()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_job_id bigint; v_active boolean; v_schedule text; v_command text;
  v_disabled boolean; v_paused_job_id bigint; v_pause_reason text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('private.teacher_lesson_notification_cron_activation', 0));
  IF to_regclass('cron.job') IS NULL THEN RETURN; END IF;
  BEGIN
    SELECT jobid, active, schedule, command
      INTO STRICT v_job_id, v_active, v_schedule, v_command
    -- Supabase owns cron.job as supabase_admin; postgres has SELECT plus cron.alter_job,
    -- but no UPDATE privilege, so SELECT FOR UPDATE is not available here.
    -- Cooperative setup, trigger, and maintenance operations share this advisory lock.
    FROM cron.job
    WHERE jobname = 'teacher-lesson-notifications-every-minute';
  EXCEPTION
    WHEN no_data_found THEN RETURN;
    WHEN too_many_rows THEN RAISE EXCEPTION 'Ambiguous lesson notification dispatcher; no cron job was altered';
  END;
  IF (v_schedule IS DISTINCT FROM '* * * * *' AND v_schedule IS DISTINCT FROM '* * * * 0-4,6')
     OR position('/functions/v1/send-teacher-lesson-notifications' IN coalesce(v_command, '')) = 0 THEN
    RAISE EXCEPTION 'Unexpected lesson notification dispatcher definition; no cron job was altered';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.school_settings
    WHERE key = 'teacher_lesson_notifications' AND value->>'enabled' = 'false'
  ) INTO v_disabled;
  SELECT job_id, pause_reason INTO v_paused_job_id, v_pause_reason
  FROM private.teacher_lesson_notification_cron_pause WHERE singleton FOR UPDATE;
  IF v_paused_job_id IS NOT NULL AND v_paused_job_id <> v_job_id THEN
    DELETE FROM private.teacher_lesson_notification_cron_pause WHERE singleton;
    v_paused_job_id := NULL; v_pause_reason := NULL;
  END IF;
  -- Explicit operator maintenance override always wins until released by owner.
  -- If an outside maintenance action re-enabled the job, re-assert the pause.
  IF v_pause_reason = 'maintenance' THEN
    IF v_active IS TRUE THEN
      PERFORM cron.alter_job(v_job_id, NULL, NULL, NULL, NULL, false);
      IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job_id AND active IS FALSE) THEN
        RAISE EXCEPTION 'Maintenance cron pause could not be re-verified';
      END IF;
    END IF;
    RETURN;
  END IF;
  IF v_disabled AND v_active IS TRUE THEN
    PERFORM cron.alter_job(v_job_id, NULL, NULL, NULL, NULL, false);
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job_id AND active IS FALSE) THEN
      RAISE EXCEPTION 'Lesson notification cron pause could not be verified';
    END IF;
    INSERT INTO private.teacher_lesson_notification_cron_pause
      (singleton, job_id, pause_reason, resume_on_release)
    VALUES (true, v_job_id, 'disabled', true)
    ON CONFLICT (singleton) DO UPDATE
      SET job_id = EXCLUDED.job_id, pause_reason = 'disabled', resume_on_release = true;
  ELSIF NOT v_disabled AND v_pause_reason = 'disabled' AND v_paused_job_id = v_job_id THEN
    IF v_active IS FALSE THEN
      PERFORM cron.alter_job(v_job_id, NULL, NULL, NULL, NULL, true);
      IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job_id AND active IS TRUE) THEN
        RAISE EXCEPTION 'Lesson notification cron resume could not be verified';
      END IF;
    END IF;
    DELETE FROM private.teacher_lesson_notification_cron_pause WHERE singleton;
  END IF;
  -- An inactive job without our marker is a pre-existing manual pause.
END;
$function$;
REVOKE ALL ON FUNCTION private.reconcile_teacher_lesson_notification_cron_activation()
  FROM PUBLIC, anon, authenticated, service_role;

-- Owner-only maintenance helpers. Use these instead of raw cron.alter_job while
-- automatic activation is installed; direct changes to an already inactive job
-- cannot otherwise be distinguished from the feature's own pause.
CREATE OR REPLACE FUNCTION private.pause_teacher_lesson_notification_cron_for_maintenance()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_job_id bigint; v_active boolean; v_schedule text; v_command text;
  v_old_job_id bigint; v_old_reason text; v_resume_on_release boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('private.teacher_lesson_notification_cron_activation', 0));
  IF to_regclass('cron.job') IS NULL THEN
    RAISE EXCEPTION 'pg_cron is unavailable; maintenance pause was not recorded';
  END IF;
  BEGIN
    SELECT jobid, active, schedule, command
      INTO STRICT v_job_id, v_active, v_schedule, v_command
    FROM cron.job WHERE jobname = 'teacher-lesson-notifications-every-minute';
  EXCEPTION
    WHEN no_data_found THEN RAISE EXCEPTION 'Lesson notification cron job does not exist';
    WHEN too_many_rows THEN RAISE EXCEPTION 'Ambiguous lesson notification cron job';
  END;
  IF (v_schedule IS DISTINCT FROM '* * * * *' AND v_schedule IS DISTINCT FROM '* * * * 0-4,6')
     OR position('/functions/v1/send-teacher-lesson-notifications' IN coalesce(v_command, '')) = 0 THEN
    RAISE EXCEPTION 'Unexpected lesson notification dispatcher; maintenance pause refused';
  END IF;
  SELECT job_id, pause_reason, resume_on_release
    INTO v_old_job_id, v_old_reason, v_resume_on_release
  FROM private.teacher_lesson_notification_cron_pause WHERE singleton FOR UPDATE;
  IF v_old_job_id IS NOT NULL AND v_old_job_id <> v_job_id THEN
    DELETE FROM private.teacher_lesson_notification_cron_pause WHERE singleton;
    v_old_job_id := NULL; v_old_reason := NULL;
  END IF;
  IF v_old_reason = 'maintenance' THEN RETURN; END IF;
  v_resume_on_release := CASE WHEN v_old_reason = 'disabled' THEN true ELSE v_active END;
  IF v_active IS TRUE THEN
    PERFORM cron.alter_job(v_job_id, NULL, NULL, NULL, NULL, false);
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job_id AND active IS FALSE) THEN
      RAISE EXCEPTION 'Maintenance pause could not be verified';
    END IF;
  END IF;
  INSERT INTO private.teacher_lesson_notification_cron_pause
    (singleton, job_id, pause_reason, resume_on_release)
  VALUES (true, v_job_id, 'maintenance', v_resume_on_release)
  ON CONFLICT (singleton) DO UPDATE
    SET job_id = EXCLUDED.job_id, pause_reason = 'maintenance',
        resume_on_release = EXCLUDED.resume_on_release;
END;
$function$;
REVOKE ALL ON FUNCTION private.pause_teacher_lesson_notification_cron_for_maintenance()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.release_teacher_lesson_notification_cron_maintenance()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_job_id bigint; v_pause_reason text; v_resume_on_release boolean;
  v_active boolean; v_schedule text; v_command text; v_disabled boolean;
BEGIN
  LOCK TABLE public.school_settings IN SHARE ROW EXCLUSIVE MODE;
  PERFORM pg_advisory_xact_lock(hashtextextended('private.teacher_lesson_notification_cron_activation', 0));
  SELECT job_id, pause_reason, resume_on_release
    INTO v_job_id, v_pause_reason, v_resume_on_release
  FROM private.teacher_lesson_notification_cron_pause WHERE singleton FOR UPDATE;
  IF NOT FOUND OR v_pause_reason <> 'maintenance' THEN RETURN; END IF;
  BEGIN
    SELECT active, schedule, command INTO STRICT v_active, v_schedule, v_command
    FROM cron.job
    WHERE jobid = v_job_id AND jobname = 'teacher-lesson-notifications-every-minute';
  EXCEPTION
    WHEN no_data_found THEN
      DELETE FROM private.teacher_lesson_notification_cron_pause WHERE singleton;
      RETURN;
    WHEN too_many_rows THEN RAISE EXCEPTION 'Ambiguous lesson notification cron job';
  END;
  IF (v_schedule IS DISTINCT FROM '* * * * *' AND v_schedule IS DISTINCT FROM '* * * * 0-4,6')
     OR position('/functions/v1/send-teacher-lesson-notifications' IN coalesce(v_command, '')) = 0 THEN
    RAISE EXCEPTION 'Unexpected lesson notification dispatcher; maintenance release refused';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.school_settings
    WHERE key = 'teacher_lesson_notifications' AND value->>'enabled' = 'false'
  ) INTO v_disabled;
  IF v_resume_on_release IS TRUE THEN
    IF v_disabled THEN
      IF v_active IS TRUE THEN
        PERFORM cron.alter_job(v_job_id, NULL, NULL, NULL, NULL, false);
        IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job_id AND active IS FALSE) THEN
          RAISE EXCEPTION 'Disabled notification cron pause could not be verified';
        END IF;
      END IF;
      UPDATE private.teacher_lesson_notification_cron_pause
        SET pause_reason = 'disabled', resume_on_release = true WHERE singleton;
    ELSE
      IF v_active IS FALSE THEN
        PERFORM cron.alter_job(v_job_id, NULL, NULL, NULL, NULL, true);
        IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job_id AND active IS TRUE) THEN
          RAISE EXCEPTION 'Maintenance release could not resume the notification job';
        END IF;
      END IF;
      DELETE FROM private.teacher_lesson_notification_cron_pause WHERE singleton;
    END IF;
  ELSE
    -- It was inactive before the maintenance override; preserve that pause.
    IF v_active IS TRUE THEN
      PERFORM cron.alter_job(v_job_id, NULL, NULL, NULL, NULL, false);
      IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job_id AND active IS FALSE) THEN
        RAISE EXCEPTION 'Pre-existing manual cron pause could not be preserved';
      END IF;
    END IF;
    DELETE FROM private.teacher_lesson_notification_cron_pause WHERE singleton;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION private.release_teacher_lesson_notification_cron_maintenance()
  FROM PUBLIC, anon, authenticated, service_role;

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
