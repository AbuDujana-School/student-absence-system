-- Stop scheduled notification HTTP requests outside the Muscat school week.
-- pg_cron runs in UTC on this project, so derive the Muscat weekday explicitly.
--
-- Preserve the existing job, minute cadence, enabled-setting condition, URL,
-- headers, Vault lookups, request body and timeout. Wrap the existing enabled
-- setting check in a CASE so PostgreSQL never evaluates that subquery on
-- Friday/Saturday. This migration does not execute the job.

DO $migration$
DECLARE
  v_job_id bigint;
  v_schedule text;
  v_command text;
  v_database text;
  v_username text;
  v_active boolean;
  v_condition_start integer;
  v_dispatch_start integer;
  v_prefix text;
  v_condition text;
  v_suffix text;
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
  IF position(lower('case when ' || v_guard || ' then not exists') IN lower(v_command)) > 0 THEN
    RETURN;
  END IF;

  -- Locate the existing CASE WHEN NOT EXISTS(...) THEN net.http_post(...) shape.
  -- Preserve the original condition and the entire HTTP request text verbatim.
  v_condition_start := position('not exists' IN lower(v_command));
  v_dispatch_start := position('then net.http_post(' IN lower(v_command));
  IF v_condition_start = 0 OR v_dispatch_start <= v_condition_start THEN
    RAISE EXCEPTION 'Could not safely locate the notification enabled check and HTTP dispatch';
  END IF;

  v_prefix := substr(v_command, 1, v_condition_start - 1);
  v_condition := substr(v_command, v_condition_start, v_dispatch_start - v_condition_start);
  v_suffix := substr(v_command, v_dispatch_start);

  -- CASE guarantees the setting subquery is not evaluated on non-school days.
  v_updated_command := v_prefix
    || 'CASE WHEN ' || v_guard || ' THEN '
    || v_condition
    || ' ELSE FALSE END '
    || v_suffix;

  IF v_updated_command IS NOT DISTINCT FROM v_command THEN
    RAISE EXCEPTION 'The notification cron command was not changed';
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
     OR position(lower('case when ' || v_guard || ' then not exists') IN lower(v_final_command)) = 0
     OR position('net.http_post(' IN lower(v_final_command)) = 0 THEN
    RAISE EXCEPTION 'The Muscat school-day guard was not persisted to the notification cron job';
  END IF;
END
$migration$;
