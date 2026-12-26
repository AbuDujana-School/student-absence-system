-- Isolated retention test: prune old completed change-feed entries without
-- allowing a client cursor to silently miss the pruned changes.
-- This runs only against the disposable PostgreSQL database created by CI.

CREATE TEMP TABLE app_sync_retention_probe_context (
  base_cursor text NOT NULL,
  student_id bigint
) ON COMMIT PRESERVE ROWS;

INSERT INTO pg_temp.app_sync_retention_probe_context(base_cursor)
VALUES (pg_current_snapshot()::text);

BEGIN;
DO $insert$
DECLARE
  v_student_id bigint;
BEGIN
  INSERT INTO public.students(class_name, student_name)
  VALUES ('__sync_retention_probe__', '__sync_retention_probe__Student')
  RETURNING id INTO v_student_id;

  UPDATE private.app_sync_changes_v2
  SET changed_at = clock_timestamp() - interval '31 days'
  WHERE table_name = 'students' AND record_id = v_student_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The synthetic student write did not reach the private v2 change feed';
  END IF;

  UPDATE private.app_sync_feed_state
  SET last_pruned_at = '-infinity'::timestamptz
  WHERE singleton = true;

  UPDATE pg_temp.app_sync_retention_probe_context
  SET student_id = v_student_id;
END
$insert$;
COMMIT;

DO $retention$
DECLARE
  v_deleted bigint;
  v_base_cursor text;
  v_feed jsonb;
  v_retention_floor xid8;
BEGIN
  SELECT base_cursor INTO v_base_cursor
  FROM pg_temp.app_sync_retention_probe_context;

  SELECT private.prune_app_sync_change_feed_v2()
    INTO v_deleted;

  IF v_deleted < 1 THEN
    RAISE EXCEPTION 'Retention pruning did not remove the expired synthetic feed entries';
  END IF;

  SELECT retention_floor INTO v_retention_floor
  FROM private.app_sync_feed_state
  WHERE singleton = true;

  IF v_retention_floor IS NULL THEN
    RAISE EXCEPTION 'Retention floor must advance when expired feed entries are removed';
  END IF;

  SELECT public.get_app_sync_change_feed_v2(
    v_base_cursor,
    ARRAY['__sync_retention_probe__']::text[],
    ARRAY[]::text[],
    ARRAY[]::text[],
    100
  ) INTO v_feed;

  IF (v_feed->>'reset_required')::boolean IS DISTINCT FROM true
     OR v_feed->>'reason' <> 'cursor_before_retention_floor'
     OR jsonb_array_length(v_feed->'changes') <> 0 THEN
    RAISE EXCEPTION 'A cursor predating pruned feed entries must request a clean full reconciliation (result %)', v_feed;
  END IF;
END
$retention$;

BEGIN;
DELETE FROM public.students
WHERE student_name = '__sync_retention_probe__Student';
DELETE FROM private.app_sync_changes_v2
WHERE table_name = 'students'
  AND record_id = (SELECT student_id FROM pg_temp.app_sync_retention_probe_context);
COMMIT;

SELECT 'app sync change-feed retention integration checks passed' AS result;
