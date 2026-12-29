-- Safe, operator-run maintenance script for Supabase production (ylsocrvwqibptuwfzbke).
-- Purpose: Remove historical pg_cron execution log bloat from cron.job_run_details
-- (measured at 45 MB / 39,367 rows on 2026-12-29 — the largest table in the DB)
-- and install a lightweight weekly retention job so it never bloats again.
--
-- SAFETY:
-- - Touches ONLY cron.job_run_details and schedules 1 weekly prune job.
-- - Does NOT touch any school, student, teacher, attendance, behavior, timetable,
--   exam control, academic performance, PIN, session, or RLS table.
-- - Does NOT re-enable teacher-lesson-notifications-every-minute (jobid 4).

-- 1) Before snapshot (read-only)
SELECT
  pg_size_pretty(pg_total_relation_size('cron.job_run_details')) AS size_before,
  count(*) AS rows_before,
  min(start_time) AS earliest_run,
  max(start_time) AS latest_run
FROM cron.job_run_details;

-- 2) One-time cleanup: remove cron execution logs older than 7 days
DELETE FROM cron.job_run_details
WHERE start_time < now() - interval '7 days';

-- 3) Reclaim dead tuple space (run outside a transaction block if needed)
-- VACUUM (ANALYZE) cron.job_run_details;

-- 4) Optional: keep cron.job_run_details bounded automatically every Sunday 03:15 UTC
-- Idempotent: unschedules any previous copy with the same name first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cron-job-run-details-weekly-prune') THEN
    PERFORM cron.unschedule('cron-job-run-details-weekly-prune');
  END IF;
  PERFORM cron.schedule(
    'cron-job-run-details-weekly-prune',
    '15 3 * * 0',
    $job$DELETE FROM cron.job_run_details WHERE start_time < now() - interval '7 days';$job$
  );
END $$;

-- 5) After snapshot (read-only)
SELECT
  pg_size_pretty(pg_total_relation_size('cron.job_run_details')) AS size_after,
  count(*) AS rows_after
FROM cron.job_run_details;

SELECT jobid, jobname, schedule, active
FROM cron.job
ORDER BY jobid;
