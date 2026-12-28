\set ON_ERROR_STOP on
-- Explicit, operator-only maintenance action. Never run this as a migration or
-- from a client, trigger, or scheduled job. See the accompanying runbook.
-- Supply all psql variables from the reviewed pause receipt / live preflight.
-- No default action: missing variables abort before any write.
BEGIN ISOLATION LEVEL SERIALIZABLE;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

SELECT set_config('abudujana.cron_idle_action', :'action', true),
       set_config('abudujana.cron_idle_confirmation', :'confirmation', true),
       set_config('abudujana.cron_idle_job_id', :'expected_job_id', true),
       set_config('abudujana.cron_idle_owner', :'expected_owner', true),
       set_config('abudujana.cron_idle_database', :'expected_database', true),
       set_config('abudujana.cron_idle_schedule', :'expected_schedule', true),
       set_config('abudujana.cron_idle_command_md5', :'expected_command_md5', true);

DO $idle_control$
DECLARE
  v_action text := current_setting('abudujana.cron_idle_action');
  v_confirmation text := current_setting('abudujana.cron_idle_confirmation');
  v_expected_id bigint := current_setting('abudujana.cron_idle_job_id')::bigint;
  v_expected_owner text := current_setting('abudujana.cron_idle_owner');
  v_expected_database text := current_setting('abudujana.cron_idle_database');
  v_expected_schedule text := current_setting('abudujana.cron_idle_schedule');
  v_expected_md5 text := current_setting('abudujana.cron_idle_command_md5');
  v_before record;
  v_after record;
  v_target_active boolean;
  v_enabled jsonb;
BEGIN
  IF v_action = 'pause' AND v_confirmation = 'PAUSE_DISABLED_NOTIFICATIONS' THEN
    v_target_active := false;
  ELSIF v_action = 'resume' AND v_confirmation = 'RESUME_APPROVED_PAUSE' THEN
    v_target_active := true;
  ELSE
    RAISE EXCEPTION 'Explicit matching maintenance confirmation is required';
  END IF;
  IF v_expected_id <= 0 OR v_expected_owner IS DISTINCT FROM current_user
     OR v_expected_database IS DISTINCT FROM current_database()
     OR v_expected_schedule NOT IN ('* * * * *', '* * * * 0-4,6')
     OR v_expected_md5 !~ '^[0-9a-f]{32}$' THEN
    RAISE EXCEPTION 'Invalid or unauthorized maintenance snapshot';
  END IF;

  -- Serialize cooperating operators without locking cron.job directly.
  -- A conflicting change to the target row must fail serializable commit.
  PERFORM pg_advisory_xact_lock(hashtext('teacher-lesson-notifications-idle-control'), 4);
  SELECT jobid, jobname, username, database, schedule, active, md5(command) AS command_md5
    INTO STRICT v_before
    FROM cron.job
    WHERE jobname = 'teacher-lesson-notifications-every-minute'
      AND position('/functions/v1/send-teacher-lesson-notifications' in command) > 0
      AND position('teacher_lesson_notifications' in command) > 0;

  IF v_before.jobid IS DISTINCT FROM v_expected_id
     OR v_before.username IS DISTINCT FROM v_expected_owner
     OR v_before.database IS DISTINCT FROM v_expected_database
     OR v_before.schedule IS DISTINCT FROM v_expected_schedule
     OR v_before.command_md5 IS DISTINCT FROM v_expected_md5
     OR v_before.active IS DISTINCT FROM (NOT v_target_active) THEN
    RAISE EXCEPTION 'Job definition or active state changed; no operation performed';
  END IF;

  -- An absent, malformed, duplicated or enabled setting is not permission to
  -- pause. This is only an additional safety precondition, not authorization.
  -- The authenticated database job owner must coordinate the maintenance window.
  IF NOT v_target_active THEN
    SELECT value->'enabled' INTO STRICT v_enabled
      FROM public.school_settings WHERE key = 'teacher_lesson_notifications';
    IF v_enabled IS DISTINCT FROM 'false'::jsonb THEN
      RAISE EXCEPTION 'Only an explicitly disabled notification service may be paused';
    END IF;
  END IF;

  -- The only persistent mutation: active on the approved existing named job.
  PERFORM cron.alter_job(v_before.jobid, active := v_target_active);

  SELECT jobid, jobname, username, database, schedule, active, md5(command) AS command_md5
    INTO STRICT v_after FROM cron.job
    WHERE jobname = 'teacher-lesson-notifications-every-minute';
  IF v_after.jobid IS DISTINCT FROM v_before.jobid
     OR v_after.jobname IS DISTINCT FROM v_before.jobname
     OR v_after.username IS DISTINCT FROM v_before.username
     OR v_after.database IS DISTINCT FROM v_before.database
     OR v_after.schedule IS DISTINCT FROM v_before.schedule
     OR v_after.command_md5 IS DISTINCT FROM v_before.command_md5
     OR v_after.active IS DISTINCT FROM v_target_active THEN
    RAISE EXCEPTION 'Unexpected job mutation; rolling back';
  END IF;
  IF NOT v_target_active THEN
    SELECT value->'enabled' INTO STRICT v_enabled
      FROM public.school_settings WHERE key = 'teacher_lesson_notifications';
    IF v_enabled IS DISTINCT FROM 'false'::jsonb THEN
      RAISE EXCEPTION 'Notification setting no longer disabled; rolling back';
    END IF;
  END IF;
END
$idle_control$;

COMMIT;

-- Record this committed nonsecret receipt privately. No raw command or Vault.
SELECT jobid, jobname, username, database, schedule, active,
       md5(command) AS command_md5
FROM cron.job
WHERE jobname = 'teacher-lesson-notifications-every-minute';
