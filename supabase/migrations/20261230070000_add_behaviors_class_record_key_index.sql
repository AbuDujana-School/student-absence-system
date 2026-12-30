-- Additive composite indexes matching app_data_gateway_handler.ts:
--   WHERE class_name = ANY($1) ORDER BY record_key ASC
-- Production baseline showed:
--   behaviors: 295 calls, 10,201.81 ms
--   attendance: 2,135 calls, 19,053.00 ms
-- Non-destructive and additive only.

CREATE INDEX IF NOT EXISTS idx_behaviors_class_record_key
  ON public.behaviors (class_name, record_key);

CREATE INDEX IF NOT EXISTS idx_attendance_class_record_key
  ON public.attendance (class_name, record_key);
