-- Stop scheduled notification HTTP requests outside the Muscat school week.
-- pg_cron runs in UTC on this project, so derive the Muscat weekday explicitly
-- instead of using a UTC day-of-week expression.
--
-- Preserve the existing job, minute cadence, enabled-setting condition, URL,
-- headers, Vault lookups, request body and timeout. Only add a school-day
-- predicate to the existing CASE guard. This migration does not execute the job.

DO $migration$
DECLARE
  v_job_id bigint;
  v_schedule text;
  v_command text;
  v_database text;
  v_username text;
  v_active boolean;
  v_updated_command text;
  v_final_command text;
  v_guard constant text := $guard$extract(dow from ((now() at time zone 'UTC') + interval '4 hours')) between 0 and 4$guard$;
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RAISE EXCEPTION 'pg_cron job catalog is unavailable; refusing to alter notification scheduling';
  END IF;

  SELECT jobid, schedule, command, database, username, active
  INTO v_job_id, v_schedule, v_command, v_database, v_username, v_active
  FROM cron.job
  WHERE jobname = 'teacher-lesson-notifications-every-minute'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expected teacher lesson notification cron job was not found';
  END IF;

  -- Re-running the migration is safe.
  IF position(lower(v_guard) IN lower(v_command)) > 0 THEN
    RETURN;
  END IF;

  -- Add the Muscat Sunday-Thursday guard only to the existing HTTP dispatch.
  v_updated_command := regexp_replace(
    v_command,
    'then[[:space:]]+net\.http_post[[:space:]]*\(',
    'AND ' || v_guard || ' THEN net.http_post(',
    'i'
  );

  IF v_updated_command IS NOT DISTINCT FROM v_command THEN
    RAISE EXCEPTION 'Could not safely locate the existing notification HTTP dispatch in cron command';
  END IF;

  PERFORM cron.alter_job(
    v_job_id,
    v_schedule,
    v_updated_command,
    v_database,
    v_username,
    v_active
  );

  SELECT command INTO v_final_command
  FROM cron.job
  WHERE jobid = v_job_id;

  IF v_final_command IS NULL
     OR position(lower(v_guard) IN lower(v_final_command)) = 0
     OR position('net.http_post(' IN lower(v_final_command)) = 0 THEN
    RAISE EXCEPTION 'The Muscat school-day guard was not persisted to the notification cron job';
  END IF;
END
$migration$;
