\set ON_ERROR_STOP on
-- Isolated PostgreSQL only. Never run against the school database.
DO $acl$
BEGIN
  IF has_function_privilege('anon','private.prune_app_sync_changes_v2(timestamptz,integer)','EXECUTE')
    OR has_function_privilege('authenticated','private.prune_app_sync_changes_v2(timestamptz,integer)','EXECUTE')
    OR has_function_privilege('service_role','private.prune_app_sync_changes_v2(timestamptz,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Pruning must be inaccessible even to the gateway role';
  END IF;
  BEGIN
    PERFORM private.prune_app_sync_changes_v2(clock_timestamp(), 1);
    RAISE EXCEPTION 'Unsafe cutoff accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM private.prune_app_sync_changes_v2(clock_timestamp()-interval '40 days', 5001);
    RAISE EXCEPTION 'Unbounded batch accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END
$acl$;

CREATE TEMP TABLE retention_test_cursors (name text PRIMARY KEY, cursor text);
INSERT INTO retention_test_cursors VALUES ('stale', pg_current_snapshot()::text);

BEGIN;
INSERT INTO private.app_sync_changes_v2
  (transaction_id,table_name,operation,record_id,new_class_name,new_record_key,changed_at)
SELECT pg_current_xact_id(),'attendance','UPDATE',n,'__retention_probe__','__retention_probe__'||n,
  clock_timestamp()-interval '40 days'
FROM generate_series(1,10000) n;
INSERT INTO public.students(class_name,student_name)
VALUES ('__retention_probe__','__retention_probe__student');
COMMIT;

INSERT INTO retention_test_cursors VALUES ('fresh', pg_current_snapshot()::text);

-- A rolled-back cleanup must not change either metadata or watermark.
BEGIN;
SELECT private.prune_app_sync_changes_v2(clock_timestamp()-interval '30 days', 5000);
ROLLBACK;
DO $rollback$
BEGIN
  IF (SELECT count(*) FROM private.app_sync_changes_v2 WHERE new_class_name='__retention_probe__' AND table_name='attendance')<>10000
    OR (SELECT retention_floor FROM private.app_sync_feed_state WHERE singleton) IS NOT NULL THEN
    RAISE EXCEPTION 'Rollback must restore metadata and floor';
  END IF;
END
$rollback$;

DO $batch1$
DECLARE v_result jsonb; v_feed jsonb;
BEGIN
  SELECT private.prune_app_sync_changes_v2(clock_timestamp()-interval '30 days', 5000) INTO v_result;
  IF (v_result->>'removed')::integer <> 5000 THEN
    RAISE EXCEPTION 'First batch must remove exactly 5000: %', v_result;
  END IF;
  SELECT public.get_app_sync_change_feed_v2(cursor,ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[],100,true)
    INTO v_feed FROM retention_test_cursors WHERE name='stale';
  IF v_feed->>'reason' IS DISTINCT FROM 'cursor_before_feed'
    OR v_feed->>'reset_required' IS DISTINCT FROM 'true'
    OR jsonb_array_length(v_feed->'changes') <> 0 THEN
    RAISE EXCEPTION 'An expired cursor must request full refresh, not advance: %', v_feed;
  END IF;
END
$batch1$;

DO $batch2$
DECLARE v_result jsonb; v_floor xid8; v_feed jsonb;
BEGIN
  SELECT retention_floor INTO v_floor FROM private.app_sync_feed_state WHERE singleton;
  SELECT private.prune_app_sync_changes_v2(clock_timestamp()-interval '30 days',5000) INTO v_result;
  IF (v_result->>'removed')::integer <> 5000
    OR (v_result->>'retention_floor')::xid8 < v_floor THEN
    RAISE EXCEPTION 'Second batch or monotonic floor failed: %',v_result;
  END IF;
  SELECT private.prune_app_sync_changes_v2(clock_timestamp()-interval '30 days',5000) INTO v_result;
  IF (v_result->>'removed')::integer <> 0
    OR (v_result->>'retention_floor')::xid8 IS DISTINCT FROM
      (SELECT retention_floor FROM private.app_sync_feed_state WHERE singleton) THEN
    RAISE EXCEPTION 'Empty batch must not advance the floor';
  END IF;
  IF EXISTS (SELECT 1 FROM private.app_sync_changes_v2 WHERE new_class_name='__retention_probe__' AND table_name='attendance')
    OR (SELECT count(*) FROM private.app_sync_changes_v2 WHERE new_class_name='__retention_probe__' AND table_name='students') <> 1
    OR (SELECT count(*) FROM public.students WHERE class_name='__retention_probe__') <> 1 THEN
    RAISE EXCEPTION 'Old metadata must be gone; recent event and original student must remain';
  END IF;
  SELECT public.get_app_sync_change_feed_v2(cursor,ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[],100,true)
    INTO v_feed FROM retention_test_cursors WHERE name='fresh';
  IF v_feed->>'reset_required' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'A fresh cursor must not be reset: %',v_feed;
  END IF;
  RAISE NOTICE 'Retention budget: 10000 old metadata rows -> 5000 -> 0; 1 recent metadata and 1 school row retained';
END
$batch2$;
UPDATE public.students SET student_name='__retention_probe__renamed' WHERE class_name='__retention_probe__';
DO $after$
DECLARE v_feed jsonb;
BEGIN
  SELECT public.get_app_sync_change_feed_v2(cursor,ARRAY['__retention_probe__']::text[],ARRAY[]::text[],ARRAY[]::text[],100)
    INTO v_feed FROM retention_test_cursors WHERE name='fresh';
  IF v_feed->>'reset_required' IS DISTINCT FROM 'false'
    OR v_feed->>'count' IS DISTINCT FROM '1'
    OR v_feed->'changes'->0->>'new_student_name' IS DISTINCT FROM '__retention_probe__renamed' THEN
    RAISE EXCEPTION 'Post-retention delta must preserve normal scoped updates: %',v_feed;
  END IF;
END
$after$;
SELECT 'isolated retention checks passed' AS result;
