-- Read-only manual performance snapshot; no scheduling, reset, DDL or DML.
-- Run once per comparable school-day boundary. Export result securely.
-- Never export query text, student records, tokens or role names.
BEGIN READ ONLY;
SELECT now() AS captured_at, stats_reset, dealloc
FROM pg_stat_statements_info;
SELECT queryid::text AS query_id, userid::text AS role_id, toplevel,
  CASE
    WHEN query ILIKE '%morning_assembly%' THEN 'morning_assembly'
    WHEN query ILIKE '%attendance%' THEN 'attendance'
    WHEN query ILIKE '%behaviors%' THEN 'behaviors'
    WHEN query ILIKE '%reserve%' OR query ILIKE '%substitution%' THEN 'reserve'
    WHEN query ILIKE '%notice_history%' THEN 'notices'
    WHEN query ILIKE '%students%' THEN 'students'
    WHEN query ILIKE '%timetable%' THEN 'timetable'
    WHEN query ILIKE '%exam%' THEN 'exam'
    ELSE 'other'
  END AS area,
  calls, total_exec_time, rows, shared_blks_read, shared_blks_hit,
  temp_blks_written, wal_bytes
FROM pg_stat_statements
WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
ORDER BY queryid, userid, toplevel;
ROLLBACK;
