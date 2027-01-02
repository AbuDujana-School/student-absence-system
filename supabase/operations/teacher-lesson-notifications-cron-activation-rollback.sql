-- Rollback only this optional activation mechanism, after review and approval.
-- Re-enable only a job this mechanism paused; its existing in-job setting
-- guard continues to prevent dispatch when the administrator has disabled it.
BEGIN;
-- Acquire the setting table lock before the advisory lock to avoid racing a
-- setting update that holds a row lock and is waiting for reconciliation.
LOCK TABLE public.school_settings IN SHARE ROW EXCLUSIVE MODE;
SELECT pg_advisory_xact_lock(hashtextextended('private.teacher_lesson_notification_cron_activation', 0));
DO $rollback$
DECLARE
  v_job_id bigint;
  v_active boolean;
  v_schedule text;
  v_command text;
BEGIN
  IF to_regclass('cron.job') IS NULL OR
     to_regclass('private.teacher_lesson_notification_cron_pause') IS NULL THEN
    RETURN;
  END IF;
  -- Supabase owns cron.job as supabase_admin; do not row-lock its catalog.
  SELECT j.jobid, j.active, j.schedule, j.command
    INTO v_job_id, v_active, v_schedule, v_command
  FROM cron.job j
  JOIN private.teacher_lesson_notification_cron_pause p ON p.job_id = j.jobid
  WHERE j.jobname = 'teacher-lesson-notifications-every-minute'
    AND p.singleton AND p.pause_reason = 'disabled'
  ;
  -- An explicit maintenance override is deliberately never auto-resumed by rollback.
  IF FOUND AND v_active IS FALSE THEN
    IF (v_schedule IS DISTINCT FROM '* * * * *' AND v_schedule IS DISTINCT FROM '* * * * 0-4,6')
       OR position('/functions/v1/send-teacher-lesson-notifications' IN coalesce(v_command, '')) = 0 THEN
      RAISE EXCEPTION 'Unexpected dispatcher; rollback refused to reactivate it';
    END IF;
    PERFORM cron.alter_job(v_job_id, NULL, NULL, NULL, NULL, true);
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = v_job_id AND active IS TRUE) THEN
      RAISE EXCEPTION 'Lesson notification cron rollback could not be verified';
    END IF;
  END IF;
  DELETE FROM private.teacher_lesson_notification_cron_pause WHERE singleton;
END;
$rollback$;

DROP TRIGGER IF EXISTS teacher_lesson_notification_cron_after_insert ON public.school_settings;
DROP TRIGGER IF EXISTS teacher_lesson_notification_cron_after_update ON public.school_settings;
DROP TRIGGER IF EXISTS teacher_lesson_notification_cron_after_delete ON public.school_settings;
-- Remove the optional helper so a later cron setup cannot reapply the pause.
DROP FUNCTION IF EXISTS private.on_teacher_lesson_notification_control_change();
DROP FUNCTION IF EXISTS private.pause_teacher_lesson_notification_cron_for_maintenance();
DROP FUNCTION IF EXISTS private.release_teacher_lesson_notification_cron_maintenance();
DROP FUNCTION IF EXISTS private.reconcile_teacher_lesson_notification_cron_activation();
-- Keep the private (now empty) marker table; no school data is removed.
COMMIT;
