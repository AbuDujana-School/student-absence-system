-- Additive performance indexes for attendance and behaviors class + date queries.
-- Safe and non-destructive: does not alter rows, constraints, policies, or auth.
-- Note: supabase/migrations files are executed inside a transaction by default,
-- so CONCURRENTLY is intentionally omitted here. Both tables are currently small
-- (attendance: ~1,887 rows / 1,096 kB; behaviors: ~369 rows / 600 kB), so index
-- creation completes almost instantaneously.

CREATE INDEX IF NOT EXISTS idx_attendance_class_date
  ON public.attendance (class_name, date_str);

CREATE INDEX IF NOT EXISTS idx_behaviors_class_date
  ON public.behaviors (class_name, date_str);
