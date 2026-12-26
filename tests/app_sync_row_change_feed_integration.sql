-- Isolated checks for the transaction-safe private school-data change feed.
-- Synthetic school records are cleaned up at the end of this test.

DO $access$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='private.app_sync_changes_v2'::regclass) THEN
    RAISE EXCEPTION 'RLS must be enabled on private.app_sync_changes_v2';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='private.app_sync_feed_state'::regclass) THEN
    RAISE EXCEPTION 'RLS must be enabled on private.app_sync_feed_state';
  END IF;
  IF has_table_privilege('anon','private.app_sync_changes_v2','SELECT')
     OR has_table_privilege('authenticated','private.app_sync_changes_v2','SELECT')
     OR has_table_privilege('anon','private.app_sync_feed_state','SELECT')
     OR has_table_privilege('authenticated','private.app_sync_feed_state','SELECT') THEN
    RAISE EXCEPTION 'Browser roles must not read private feed or cursor metadata';
  END IF;
  IF NOT has_function_privilege('service_role',
      'public.get_app_sync_change_feed_v2(text,text[],text[],text[],integer)','EXECUTE')
     OR has_function_privilege('anon',
      'public.get_app_sync_change_feed_v2(text,text[],text[],text[],integer)','EXECUTE')
     OR has_function_privilege('authenticated',
      'public.get_app_sync_change_feed_v2(text,text[],text[],text[],integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Only service_role may execute the transaction-safe sync feed RPC';
  END IF;
  IF (SELECT prosecdef FROM pg_proc
      WHERE oid='private.capture_app_sync_row_change()'::regprocedure) IS DISTINCT FROM true
     OR (SELECT prosecdef FROM pg_proc
      WHERE oid='public.get_app_sync_change_feed_v2(text,text[],text[],text[],integer)'::regprocedure) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Private trigger and feed functions must use controlled definer privileges';
  END IF;
  IF (SELECT count(*) FROM pg_trigger t
      JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public'
        AND t.tgname IN ('app_sync_change_students','app_sync_change_attendance','app_sync_change_behaviors')
        AND t.tgenabled='O' AND NOT t.tgisinternal) <> 3 THEN
    RAISE EXCEPTION 'All three row-level change triggers must be enabled';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='private' AND table_name='app_sync_changes_v2'
      AND column_name='transaction_id' AND udt_name='xid8'
  ) THEN
    RAISE EXCEPTION 'Every feed record must retain its top-level 64-bit transaction ID';
  END IF;
END
$access$;

CREATE TEMP TABLE app_sync_feed_test_context (base_cursor text NOT NULL) ON COMMIT PRESERVE ROWS;
INSERT INTO pg_temp.app_sync_feed_test_context(base_cursor)
SELECT baseline_cursor
FROM private.app_sync_feed_state
WHERE singleton = true;

BEGIN;
DO $insert$
DECLARE
  v_student_id bigint;
  v_attendance_id bigint;
  v_behavior_id bigint;
BEGIN
  INSERT INTO public.students(class_name, student_name)
  VALUES ('__sync_feed_probe__A', '__sync_feed_probe__Student')
  RETURNING id INTO v_student_id;

  INSERT INTO public.attendance(record_key,date_str,class_name,period,records)
  VALUES ('__sync_feed_probe__attendance','2026-12-26','__sync_feed_probe__A',1,'{}'::jsonb)
  RETURNING id INTO v_attendance_id;

  INSERT INTO public.behaviors(record_key,date_str,class_name,period,records)
  VALUES ('__sync_feed_probe__behavior','2026-12-26','__sync_feed_probe__A',1,'{}'::jsonb)
  RETURNING id INTO v_behavior_id;

  UPDATE public.students
  SET class_name='__sync_feed_probe__B', student_name='__sync_feed_probe__Student New'
  WHERE id=v_student_id;

  UPDATE public.behaviors
  SET records='{"__sync_feed_probe__Student New":{"type":"positive"}}'::jsonb
  WHERE id=v_behavior_id;

  DELETE FROM public.attendance WHERE id=v_attendance_id;
END
$insert$;
COMMIT;

DO $changes$
DECLARE
  v_since text;
  v_stale_cursor text;
  v_feed jsonb;
  v_student_move jsonb;
  v_attendance_delete jsonb;
  v_other_scope jsonb;
  v_overflow jsonb;
  v_stale jsonb;
  v_missing jsonb;
  v_invalid jsonb;
  v_future jsonb;
  v_future_cursor text;
  v_future_xmax numeric;
BEGIN
  SELECT base_cursor INTO v_since FROM pg_temp.app_sync_feed_test_context;
  v_stale_cursor :=
    GREATEST(0, split_part(v_since, ':', 1)::numeric - 1)::text || ':' ||
    GREATEST(0, split_part(v_since, ':', 2)::numeric - 1)::text || ':';

  SELECT public.get_app_sync_change_feed_v2(
    v_since, ARRAY['__sync_feed_probe__A']::text[],
    ARRAY['__sync_feed_probe__A']::text[], ARRAY['__sync_feed_probe__A']::text[], 100
  ) INTO v_feed;

  IF (v_feed->>'reset_required')::boolean IS DISTINCT FROM false
     OR jsonb_array_length(v_feed->'changes') <> 6 THEN
    RAISE EXCEPTION 'Expected six committed feed events, got %',
      COALESCE(jsonb_array_length(v_feed->'changes'),-1);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_feed->'changes') item
    WHERE item->>'transaction_id' IS NOT NULL
      AND item->>'transaction_id' <> ''
  ) THEN
    RAISE EXCEPTION 'Returned changes must expose only a text transaction watermark for diagnostics';
  END IF;

  SELECT item INTO v_student_move
  FROM jsonb_array_elements(v_feed->'changes') item
  WHERE item->>'table_name'='students' AND item->>'operation'='UPDATE'
  LIMIT 1;

  IF v_student_move IS NULL
     OR jsonb_typeof(v_student_move->'record_id') <> 'string'
     OR v_student_move->>'record_id' = ''
     OR v_student_move->>'record_id' ~ '[^0-9]'
     OR v_student_move->>'old_class_name' <> '__sync_feed_probe__A'
     OR v_student_move->>'new_class_name' <> '__sync_feed_probe__B'
     OR v_student_move->>'old_student_name' <> '__sync_feed_probe__Student'
     OR v_student_move->>'new_student_name' <> '__sync_feed_probe__Student New' THEN
    RAISE EXCEPTION 'Student move must preserve a decimal text ID and old/new identity keys';
  END IF;
  SELECT item INTO v_attendance_delete
  FROM jsonb_array_elements(v_feed->'changes') item
  WHERE item->>'table_name'='attendance' AND item->>'operation'='DELETE'
  LIMIT 1;

  IF v_attendance_delete IS NULL
     OR v_attendance_delete->>'old_record_key' <> '__sync_feed_probe__attendance'
     OR v_attendance_delete->>'old_class_name' <> '__sync_feed_probe__A'
     OR v_attendance_delete->>'new_record_key' IS NOT NULL THEN
    RAISE EXCEPTION 'Attendance delete must retain a scoped tombstone with the old record key';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    v_since, ARRAY['__sync_feed_probe__B']::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_other_scope;

  IF (v_other_scope->>'reset_required')::boolean IS DISTINCT FROM false
     OR NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(v_other_scope->'changes') item
       WHERE item->>'table_name'='students'
         AND item->>'operation'='UPDATE'
     ) THEN
    RAISE EXCEPTION 'The destination class must see the student transfer event';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    v_since, ARRAY['__sync_feed_probe__Z']::text[],
    ARRAY['__sync_feed_probe__Z']::text[], ARRAY['__sync_feed_probe__Z']::text[], 100
  ) INTO v_other_scope;

  IF jsonb_array_length(v_other_scope->'changes') <> 0 THEN
    RAISE EXCEPTION 'Unrelated class events must not be returned';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    v_since, ARRAY['__sync_feed_probe__A']::text[],
    ARRAY['__sync_feed_probe__A']::text[], ARRAY['__sync_feed_probe__A']::text[], 1
  ) INTO v_overflow;

  IF (v_overflow->>'reset_required')::boolean IS DISTINCT FROM true
     OR jsonb_array_length(v_overflow->'changes') <> 0
     OR (v_overflow->>'has_more')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Overflow must request full refresh, never return a partial change page';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    v_stale_cursor, ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_stale;

  IF (v_stale->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_stale->>'reason' <> 'cursor_before_feed' THEN
    RAISE EXCEPTION 'A cursor from before feed installation must request a full refresh (cursor %, result %)', v_stale_cursor, v_stale;
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    NULL, ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_missing;

  IF (v_missing->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_missing->>'reason' <> 'missing_cursor' THEN
    RAISE EXCEPTION 'Missing cursors must request a full initial snapshot';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    'not-a-number', ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_invalid;

  IF (v_invalid->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_invalid->>'reason' <> 'invalid_cursor' THEN
    RAISE EXCEPTION 'Malformed transaction cursors must request a full refresh';
  END IF;

  v_future_xmax := (pg_snapshot_xmax(pg_current_snapshot())::text)::numeric + 100;
  v_future_cursor := v_future_xmax::text || ':' || v_future_xmax::text || ':';
  SELECT public.get_app_sync_change_feed_v2(
    v_future_cursor, ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_future;

  IF (v_future->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_future->>'reason' <> 'invalid_future_cursor' THEN
    RAISE EXCEPTION 'Future transaction cursors must request a full refresh';
  END IF;
END
$changes$;

SET ROLE service_role;
SELECT public.get_app_sync_change_feed_v2(NULL, ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100);
RESET ROLE;

BEGIN;
DELETE FROM public.students WHERE student_name LIKE '__sync_feed_probe__%';
DELETE FROM public.attendance WHERE record_key LIKE '__sync_feed_probe__%';
DELETE FROM public.behaviors WHERE record_key LIKE '__sync_feed_probe__%';
COMMIT;

DO $rollback$
BEGIN
  IF EXISTS (SELECT 1 FROM public.students WHERE student_name LIKE '__sync_feed_probe__%')
     OR EXISTS (SELECT 1 FROM public.attendance WHERE record_key LIKE '__sync_feed_probe__%')
     OR EXISTS (SELECT 1 FROM public.behaviors WHERE record_key LIKE '__sync_feed_probe__%') THEN
    RAISE EXCEPTION 'Synthetic school rows were not removed from the isolated test database';
  END IF;
END
$rollback$;

SELECT 'transaction-safe app sync row-change feed integration checks passed' AS result;

     OR v_student_move->>'old_class_name' <> '__sync_feed_probe__A'
     OR v_student_move->>'new_class_name' <> '__sync_feed_probe__B'
     OR v_student_move->>'old_student_name' <> '__sync_feed_probe__Student'
     OR v_student_move->>'new_student_name' <> '__sync_feed_probe__Student New' THEN
    RAISE EXCEPTION 'Student move must preserve a decimal text ID and old/new identity keys';
  END IF;

  SELECT item INTO v_attendance_delete
  FROM jsonb_array_elements(v_feed->'changes') item
  WHERE item->>'table_name'='attendance' AND item->>'operation'='DELETE'
  LIMIT 1;

  IF v_attendance_delete IS NULL
     OR v_attendance_delete->>'old_record_key' <> '__sync_feed_probe__attendance'
     OR v_attendance_delete->>'old_class_name' <> '__sync_feed_probe__A'
     OR v_attendance_delete->>'new_record_key' IS NOT NULL THEN
    RAISE EXCEPTION 'Attendance delete must retain a scoped tombstone with the old record key';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    v_since, ARRAY['__sync_feed_probe__B']::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_other_scope;

  IF (v_other_scope->>'reset_required')::boolean IS DISTINCT FROM false
     OR NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(v_other_scope->'changes') item
       WHERE item->>'table_name'='students'
         AND item->>'operation'='UPDATE'
     ) THEN
    RAISE EXCEPTION 'The destination class must see the student transfer event';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    v_since, ARRAY['__sync_feed_probe__Z']::text[],
    ARRAY['__sync_feed_probe__Z']::text[], ARRAY['__sync_feed_probe__Z']::text[], 100
  ) INTO v_other_scope;

  IF jsonb_array_length(v_other_scope->'changes') <> 0 THEN
    RAISE EXCEPTION 'Unrelated class events must not be returned';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    v_since, ARRAY['__sync_feed_probe__A']::text[],
    ARRAY['__sync_feed_probe__A']::text[], ARRAY['__sync_feed_probe__A']::text[], 1
  ) INTO v_overflow;

  IF (v_overflow->>'reset_required')::boolean IS DISTINCT FROM true
     OR jsonb_array_length(v_overflow->'changes') <> 0
     OR (v_overflow->>'has_more')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Overflow must request full refresh, never return a partial change page';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    v_stale_cursor, ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_stale;

  IF (v_stale->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_stale->>'reason' <> 'cursor_before_feed' THEN
    RAISE EXCEPTION 'A cursor from before feed installation must request a full refresh (cursor %, result %)', v_stale_cursor, v_stale;
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    NULL, ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_missing;

  IF (v_missing->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_missing->>'reason' <> 'missing_cursor' THEN
    RAISE EXCEPTION 'Missing cursors must request a full initial snapshot';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    'not-a-number', ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_invalid;

  IF (v_invalid->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_invalid->>'reason' <> 'invalid_cursor' THEN
    RAISE EXCEPTION 'Malformed transaction cursors must request a full refresh';
  END IF;

  v_future_xmax := (pg_snapshot_xmax(pg_current_snapshot())::text)::numeric + 100;
  v_future_cursor := v_future_xmax::text || ':' || v_future_xmax::text || ':';
  SELECT public.get_app_sync_change_feed_v2(
    v_future_cursor, ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_future;

  IF (v_future->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_future->>'reason' <> 'invalid_future_cursor' THEN
    RAISE EXCEPTION 'Future transaction cursors must request a full refresh';
  END IF;
END
$changes$;

SET ROLE service_role;
SELECT public.get_app_sync_change_feed_v2(NULL, ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100);
RESET ROLE;

BEGIN;
DELETE FROM public.students WHERE student_name LIKE '__sync_feed_probe__%';
DELETE FROM public.attendance WHERE record_key LIKE '__sync_feed_probe__%';
DELETE FROM public.behaviors WHERE record_key LIKE '__sync_feed_probe__%';
COMMIT;

DO $rollback$
BEGIN
  IF EXISTS (SELECT 1 FROM public.students WHERE student_name LIKE '__sync_feed_probe__%')
     OR EXISTS (SELECT 1 FROM public.attendance WHERE record_key LIKE '__sync_feed_probe__%')
     OR EXISTS (SELECT 1 FROM public.behaviors WHERE record_key LIKE '__sync_feed_probe__%') THEN
    RAISE EXCEPTION 'Synthetic school rows were not removed from the isolated test database';
  END IF;
END
$rollback$;

SELECT 'transaction-safe app sync row-change feed integration checks passed' AS result;
