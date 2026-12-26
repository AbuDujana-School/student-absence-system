-- Isolated checks for the private row-level school-data change feed.
-- All synthetic mutations are rolled back before this test file exits.

DO $access$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='private.app_sync_changes'::regclass) THEN
    RAISE EXCEPTION 'RLS must be enabled on private.app_sync_changes';
  END IF;
  IF has_table_privilege('anon','private.app_sync_changes','SELECT')
     OR has_table_privilege('authenticated','private.app_sync_changes','SELECT')
     OR has_table_privilege('anon','private.app_sync_changes','INSERT')
     OR has_table_privilege('authenticated','private.app_sync_changes','INSERT') THEN
    RAISE EXCEPTION 'Browser roles must not read or write the private change feed';
  END IF;
  IF NOT has_function_privilege('service_role','public.get_app_sync_change_feed(timestamptz,text[],text[],text[],integer)','EXECUTE')
     OR has_function_privilege('anon','public.get_app_sync_change_feed(timestamptz,text[],text[],text[],integer)','EXECUTE')
     OR has_function_privilege('authenticated','public.get_app_sync_change_feed(timestamptz,text[],text[],text[],integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Only service_role may execute the sync change feed RPC';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid='private.capture_app_sync_row_change()'::regprocedure) IS DISTINCT FROM true
     OR (SELECT prosecdef FROM pg_proc WHERE oid='public.get_app_sync_change_feed(timestamptz,text[],text[],text[],integer)'::regprocedure) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Private trigger and feed functions must use controlled definer privileges';
  END IF;
  IF (SELECT count(*) FROM pg_trigger t
      JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public'
        AND t.tgname IN ('app_sync_change_students','app_sync_change_attendance','app_sync_change_behaviors')
        AND t.tgenabled='O' AND NOT t.tgisinternal) <> 3 THEN
    RAISE EXCEPTION 'All three row-level change triggers must be enabled';
  END IF;
END
$access$;

BEGIN;

DO $changes$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_student_id bigint;
  v_attendance_id bigint;
  v_behavior_id bigint;
  v_feed jsonb;
  v_student_move jsonb;
  v_attendance_delete jsonb;
  v_other_scope jsonb;
  v_overflow jsonb;
  v_stale jsonb;
  v_missing jsonb;
  v_before_count integer;
BEGIN
  SELECT count(*) INTO v_before_count
  FROM private.app_sync_changes
  WHERE old_class_name LIKE '__sync_feed_probe__%'
     OR new_class_name LIKE '__sync_feed_probe__%';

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

  SELECT public.get_app_sync_change_feed(
    v_started, ARRAY['__sync_feed_probe__A']::text[],
    ARRAY['__sync_feed_probe__A']::text[], ARRAY['__sync_feed_probe__A']::text[], 100
  ) INTO v_feed;

  IF (v_feed->>'reset_required')::boolean IS DISTINCT FROM false
     OR jsonb_array_length(v_feed->'changes') <> 6 THEN
    RAISE EXCEPTION 'Expected six visible insert/update/delete events, got %',
      COALESCE(jsonb_array_length(v_feed->'changes'),-1);
  END IF;

  SELECT item INTO v_student_move
  FROM jsonb_array_elements(v_feed->'changes') item
  WHERE item->>'table_name'='students' AND item->>'operation'='UPDATE'
    AND (item->>'record_id')::bigint=v_student_id
  LIMIT 1;

  IF v_student_move IS NULL
     OR v_student_move->>'old_class_name' <> '__sync_feed_probe__A'
     OR v_student_move->>'new_class_name' <> '__sync_feed_probe__B'
     OR v_student_move->>'old_student_name' <> '__sync_feed_probe__Student'
     OR v_student_move->>'new_student_name' <> '__sync_feed_probe__Student New' THEN
    RAISE EXCEPTION 'Student class/name move must preserve old and new identity keys';
  END IF;

  SELECT item INTO v_attendance_delete
  FROM jsonb_array_elements(v_feed->'changes') item
  WHERE item->>'table_name'='attendance' AND item->>'operation'='DELETE'
    AND (item->>'record_id')::bigint=v_attendance_id
  LIMIT 1;

  IF v_attendance_delete IS NULL
     OR v_attendance_delete->>'old_record_key' <> '__sync_feed_probe__attendance'
     OR v_attendance_delete->>'old_class_name' <> '__sync_feed_probe__A'
     OR v_attendance_delete->>'new_record_key' IS NOT NULL THEN
    RAISE EXCEPTION 'Attendance delete must retain a scoped tombstone with the old record key';
  END IF;

  SELECT public.get_app_sync_change_feed(
    v_started, ARRAY['__sync_feed_probe__B']::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_other_scope;

  IF (v_other_scope->>'reset_required')::boolean IS DISTINCT FROM false
     OR NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(v_other_scope->'changes') item
       WHERE item->>'table_name'='students'
         AND item->>'operation'='UPDATE'
         AND (item->>'record_id')::bigint=v_student_id
     ) THEN
    RAISE EXCEPTION 'The destination class must see the student transfer event';
  END IF;

  SELECT public.get_app_sync_change_feed(
    v_started, ARRAY['__sync_feed_probe__Z']::text[],
    ARRAY['__sync_feed_probe__Z']::text[], ARRAY['__sync_feed_probe__Z']::text[], 100
  ) INTO v_other_scope;

  IF jsonb_array_length(v_other_scope->'changes') <> 0 THEN
    RAISE EXCEPTION 'Unrelated class events must not be returned';
  END IF;

  SELECT public.get_app_sync_change_feed(
    v_started, ARRAY['__sync_feed_probe__A']::text[],
    ARRAY['__sync_feed_probe__A']::text[], ARRAY['__sync_feed_probe__A']::text[], 1
  ) INTO v_overflow;

  IF (v_overflow->>'reset_required')::boolean IS DISTINCT FROM true
     OR jsonb_array_length(v_overflow->'changes') <> 0
     OR (v_overflow->>'has_more')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Overflow must request full refresh, never return a partial change page';
  END IF;

  SELECT public.get_app_sync_change_feed(
    v_started - interval '31 days', ARRAY['__sync_feed_probe__A']::text[],
    ARRAY['__sync_feed_probe__A']::text[], ARRAY['__sync_feed_probe__A']::text[], 100
  ) INTO v_stale;

  IF (v_stale->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_stale->>'reason' <> 'cursor_expired' THEN
    RAISE EXCEPTION 'Expired cursors must request a full scoped refresh';
  END IF;

  SELECT public.get_app_sync_change_feed(
    NULL, ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100
  ) INTO v_missing;

  IF (v_missing->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_missing->>'reason' <> 'missing_cursor' THEN
    RAISE EXCEPTION 'Missing cursors must request a full initial snapshot';
  END IF;

  IF (SELECT count(*) FROM private.app_sync_changes
      WHERE old_class_name LIKE '__sync_feed_probe__%'
         OR new_class_name LIKE '__sync_feed_probe__%') <> v_before_count + 6 THEN
    RAISE EXCEPTION 'Expected six append-only change records inside transaction';
  END IF;
END
$changes$;

SET ROLE service_role;
SELECT public.get_app_sync_change_feed(NULL, ARRAY[]::text[], ARRAY[]::text[], ARRAY[]::text[], 100);
RESET ROLE;

ROLLBACK;

DO $rollback$
BEGIN
  IF EXISTS (SELECT 1 FROM private.app_sync_changes
             WHERE old_class_name LIKE '__sync_feed_probe__%' OR new_class_name LIKE '__sync_feed_probe__%') THEN
    RAISE EXCEPTION 'Synthetic change-feed rows survived rollback';
  END IF;
  IF EXISTS (SELECT 1 FROM public.students WHERE student_name LIKE '__sync_feed_probe__%')
     OR EXISTS (SELECT 1 FROM public.attendance WHERE record_key LIKE '__sync_feed_probe__%')
     OR EXISTS (SELECT 1 FROM public.behaviors WHERE record_key LIKE '__sync_feed_probe__%') THEN
    RAISE EXCEPTION 'Synthetic school rows survived rollback';
  END IF;
END
$rollback$;

SELECT 'app sync row-change feed integration checks passed' AS result;
