-- Disposable PostgreSQL CI only. No production data or schema changes.
-- Compare the former merge-upsert and key-only conflict-ignore on identical
-- synthetic roster replay, with the actual manifest and feed triggers active.
BEGIN;
DO $roster_replay$
DECLARE
  old_rows integer;
  new_rows integer;
  new_insert_rows integer;
  before_ids jsonb;
  after_ids jsonb;
  before_revision bigint;
  old_revision_delta bigint;
  new_revision_delta bigint;
  before_feed bigint;
BEGIN
  INSERT INTO public.classes(name) VALUES ('__roster_replay_test_class__');
  INSERT INTO public.students(class_name, student_name)
    SELECT '__roster_replay_test_class__', 'Synthetic ' || n
    FROM generate_series(1, 500) n;
  SELECT jsonb_object_agg(student_name, to_jsonb(s)) INTO before_ids
    FROM public.students s WHERE class_name = '__roster_replay_test_class__';
  SELECT revision INTO before_revision FROM private.app_sync_revisions WHERE table_name = 'students';
  SELECT count(*) INTO before_feed FROM private.app_sync_changes_v2;

  INSERT INTO public.students(class_name, student_name)
    SELECT '__roster_replay_test_class__', 'Synthetic ' || n FROM generate_series(1, 500) n
    ON CONFLICT (class_name, student_name) DO UPDATE
      SET class_name = EXCLUDED.class_name, student_name = EXCLUDED.student_name;
  GET DIAGNOSTICS old_rows = ROW_COUNT;
  SELECT revision - before_revision INTO old_revision_delta FROM private.app_sync_revisions WHERE table_name = 'students';
  IF old_rows <> 500 OR (SELECT count(*) FROM private.app_sync_changes_v2) <> before_feed THEN
    RAISE EXCEPTION 'Unexpected merge replay or identical-update feed semantics';
  END IF;
  SELECT revision INTO before_revision FROM private.app_sync_revisions WHERE table_name = 'students';

  INSERT INTO public.students(class_name, student_name)
    SELECT '__roster_replay_test_class__', 'Synthetic ' || n FROM generate_series(1, 500) n
    ON CONFLICT (class_name, student_name) DO NOTHING;
  GET DIAGNOSTICS new_rows = ROW_COUNT;
  SELECT revision - before_revision INTO new_revision_delta FROM private.app_sync_revisions WHERE table_name = 'students';
  IF new_rows <> 0 OR old_revision_delta <> 2 OR new_revision_delta <> 1
    OR (SELECT count(*) FROM private.app_sync_changes_v2) <> before_feed THEN
    RAISE EXCEPTION 'Unexpected conflict-ignore or revision/feed behavior';
  END IF;

  -- Mixed new and existing keys: the new student must be inserted while
  -- every existing row and stable ID stays byte-for-byte unchanged.
  INSERT INTO public.students(class_name, student_name)
    VALUES ('__roster_replay_test_class__', 'Synthetic 1'),
           ('__roster_replay_test_class__', 'Synthetic 501')
    ON CONFLICT (class_name, student_name) DO NOTHING;
  GET DIAGNOSTICS new_insert_rows = ROW_COUNT;
  SELECT jsonb_object_agg(student_name, to_jsonb(s)) INTO after_ids
    FROM public.students s WHERE class_name = '__roster_replay_test_class__' AND student_name <> 'Synthetic 501';
  IF new_insert_rows <> 1 OR after_ids IS DISTINCT FROM before_ids
    OR (SELECT count(*) FROM public.students WHERE class_name = '__roster_replay_test_class__') <> 501
    OR (SELECT count(*) FROM private.app_sync_changes_v2) <> before_feed + 1 THEN
    RAISE EXCEPTION 'Mixed insert/replay changed existing rows or missed a real insert';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM private.app_sync_changes_v2 WHERE table_name = 'students' AND operation = 'INSERT'
      AND new_class_name = '__roster_replay_test_class__' AND new_student_name = 'Synthetic 501'
  ) THEN RAISE EXCEPTION 'New roster row missing from feed'; END IF;
  RAISE NOTICE 'Roster replay: affected rows % -> %; revision increments % -> %; mixed insert %; existing identity and feed verified',
    old_rows, new_rows, old_revision_delta, new_revision_delta, new_insert_rows;
END
$roster_replay$;
ROLLBACK;
