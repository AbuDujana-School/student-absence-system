-- Isolated integration coverage for the private incremental app-sync change feed.

DO $$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'private.app_sync_changes'::regclass) THEN
    RAISE EXCEPTION 'app_sync_changes RLS must be enabled';
  END IF;
  IF has_function_privilege('anon', 'private.prune_app_sync_changes()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'private.prune_app_sync_changes()', 'EXECUTE')
    OR has_function_privilege('service_role', 'private.prune_app_sync_changes()', 'EXECUTE') THEN
    RAISE EXCEPTION 'change-feed retention must be runnable only by its scheduled database owner';
  END IF;
  IF NOT has_function_privilege('anon', 'public.get_app_sync_metadata()', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.get_app_sync_metadata()', 'EXECUTE') THEN
    RAISE EXCEPTION 'opaque sync metadata helper must remain executable by manifest readers';
  END IF;
  IF has_table_privilege('anon', 'private.app_sync_changes', 'SELECT')
    OR has_table_privilege('authenticated', 'private.app_sync_changes', 'SELECT')
    OR has_table_privilege('service_role', 'private.app_sync_changes', 'SELECT') THEN
    RAISE EXCEPTION 'browser and service roles must not read the private change table directly';
  END IF;
  IF has_function_privilege('anon', 'public.get_app_sync_change_page(text,bigint,bigint,integer,text[])', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.get_app_sync_change_page(text,bigint,bigint,integer,text[])', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.get_app_sync_change_page(text,bigint,bigint,integer,text[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'change-page RPC execution must be service-role only';
  END IF;
  IF has_function_privilege('anon', 'public.get_app_sync_scope_revision()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.get_app_sync_scope_revision()', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.get_app_sync_scope_revision()', 'EXECUTE') THEN
    RAISE EXCEPTION 'scope revision RPC execution must be service-role only';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid='public.get_app_sync_manifest()'::regprocedure) THEN
    RAISE EXCEPTION 'public sync manifest must preserve SECURITY INVOKER hardening';
  END IF;
  IF NOT has_function_privilege('anon', 'public.get_app_sync_metadata()', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.get_app_sync_metadata()', 'EXECUTE')
    OR has_table_privilege('anon', 'private.app_sync_scope_state', 'SELECT')
    OR has_table_privilege('authenticated', 'private.app_sync_scope_state', 'SELECT')
    OR has_table_privilege('anon', 'private.app_sync_changes', 'SELECT')
    OR has_table_privilege('authenticated', 'private.app_sync_changes', 'SELECT') THEN
    RAISE EXCEPTION 'manifest callers must receive cursor metadata only, never private change-table access';
  END IF;
END $$;

INSERT INTO public.classes(name) VALUES ('delta-test-5/1'), ('delta-test-6/1')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.teachers(name, role, permissions)
VALUES ('delta-scope-teacher', 'teacher', '{}'::jsonb)
ON CONFLICT (name) DO NOTHING;

DO $$
DECLARE
  v_student_id bigint;
  v_attendance_id bigint;
  v_behavior_id bigint;
  v_student_before bigint;
  v_student_after bigint;
  v_attendance_before bigint;
  v_attendance_after bigint;
  v_behavior_before bigint;
  v_behavior_after bigint;
  v_scope_before bigint;
  v_scope_after bigint;
  v_page jsonb;
  v_changes jsonb;
BEGIN
  SELECT COALESCE(max(change_id),0) INTO v_student_before
  FROM private.app_sync_changes WHERE table_name='students';
  SELECT COALESCE(max(change_id),0) INTO v_attendance_before
  FROM private.app_sync_changes WHERE table_name='attendance';
  SELECT COALESCE(max(change_id),0) INTO v_behavior_before
  FROM private.app_sync_changes WHERE table_name='behaviors';
  SELECT revision INTO v_scope_before FROM private.app_sync_scope_state WHERE singleton=true;

  INSERT INTO public.classes(name) VALUES ('delta-test-7/1')
  ON CONFLICT (name) DO NOTHING;

  INSERT INTO public.students(class_name, student_name)
  VALUES ('delta-test-5/1', 'delta-student-before')
  RETURNING id INTO v_student_id;

  UPDATE public.students
  SET class_name='delta-test-6/1', student_name='delta-student-after'
  WHERE id=v_student_id;

  DELETE FROM public.students WHERE id=v_student_id;

  INSERT INTO public.attendance(record_key,date_str,class_name,period,teacher_name,records)
  VALUES ('delta-attendance-old','2026-12-01','delta-test-5/1',1,'delta-teacher','{"delta-student-before":"absent"}')
  RETURNING id INTO v_attendance_id;

  UPDATE public.attendance
  SET record_key='delta-attendance-new', class_name='delta-test-6/1',
      records='{"delta-student-after":"late"}'::jsonb, updated_at=now()
  WHERE id=v_attendance_id;

  DELETE FROM public.attendance WHERE id=v_attendance_id;

  INSERT INTO public.behaviors(record_key,date_str,class_name,period,teacher_name,records)
  VALUES ('delta-behavior-key','2026-12-01','delta-test-5/1',1,'delta-teacher','{"delta-student-before":{"type":"positive"}}')
  RETURNING id INTO v_behavior_id;

  UPDATE public.behaviors
  SET records='{"delta-student-before":{"type":"negative"}}'::jsonb, updated_at=now()
  WHERE id=v_behavior_id;

  DELETE FROM public.behaviors WHERE id=v_behavior_id;

  SELECT COALESCE(max(change_id),0) INTO v_student_after
  FROM private.app_sync_changes WHERE table_name='students';
  SELECT COALESCE(max(change_id),0) INTO v_attendance_after
  FROM private.app_sync_changes WHERE table_name='attendance';
  SELECT COALESCE(max(change_id),0) INTO v_behavior_after
  FROM private.app_sync_changes WHERE table_name='behaviors';

  IF v_student_after <= v_student_before
    OR v_attendance_after <= v_attendance_before
    OR v_behavior_after <= v_behavior_before THEN
    RAISE EXCEPTION 'row-level change feed did not record inserts, updates, and deletes';
  END IF;

  -- The authorized old class receives the student move/delete metadata.
  v_page := public.get_app_sync_change_page(
    'students', v_student_before, v_student_after, 500, ARRAY['delta-test-5/1']::text[]
  );
  v_changes := v_page->'changes';
  IF jsonb_array_length(v_changes) < 2
    OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_changes) AS entries(item)
      WHERE item->>'old_class_name'='delta-test-5/1'
        AND item->>'old_student_name'='delta-student-before'
    ) THEN
    RAISE EXCEPTION 'authorized old class did not receive its student change metadata';
  END IF;

  v_page := public.get_app_sync_change_page(
    'students', v_student_before, v_student_after, 500, ARRAY['delta-test-6/1']::text[]
  );
  IF jsonb_array_length(v_page->'changes') < 1 THEN
    RAISE EXCEPTION 'authorized destination class did not receive the student move';
  END IF;

  v_page := public.get_app_sync_change_page(
    'students', v_student_before, v_student_after, 500, ARRAY['unrelated-class']::text[]
  );
  IF jsonb_array_length(v_page->'changes') <> 0 THEN
    RAISE EXCEPTION 'change metadata leaked to an unrelated class';
  END IF;

  v_page := public.get_app_sync_change_page(
    'attendance', v_attendance_before, v_attendance_after, 500, ARRAY['delta-test-5/1']::text[]
  );
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_page->'changes') AS entries(item)
    WHERE item->>'old_record_key'='delta-attendance-old'
  ) THEN
    RAISE EXCEPTION 'attendance record-key and class moves were not recorded';
  END IF;

  v_page := public.get_app_sync_change_page(
    'behaviors', v_behavior_before, v_behavior_after, 500, ARRAY['delta-test-5/1']::text[]
  );
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_page->'changes') AS entries(item)
    WHERE item->>'old_record_key'='delta-behavior-key'
  ) THEN
    RAISE EXCEPTION 'behavior changes were not recorded';
  END IF;

  SELECT revision INTO v_scope_after FROM private.app_sync_scope_state WHERE singleton=true;
  IF v_scope_after <= v_scope_before THEN
    RAISE EXCEPTION 'scope revision did not advance after class changes';
  END IF;

  v_page := public.get_app_sync_manifest();
  IF NOT (v_page ? 'classes' AND v_page ? 'students' AND v_page ? 'teachers'
    AND v_page ? 'attendance' AND v_page ? 'behaviors'
    AND v_page ? 'school_settings' AND v_page ? 'duty_reports'
    AND v_page ? '__sync') THEN
    RAISE EXCEPTION 'extended app sync manifest lost a legacy revision field';
  END IF;
  IF v_page->'__sync'->>'scope_revision' IS NULL
    OR v_page->'__sync'->'change_cursors'->>'students' IS NULL
    OR v_page->'__sync'->'change_cursors'->>'attendance' IS NULL
    OR v_page->'__sync'->'change_cursors'->>'behaviors' IS NULL THEN
    RAISE EXCEPTION 'extended app sync manifest is missing a sync cursor';
  END IF;
END $$;

-- Permission, role, and active-timetable changes force a full scope refresh.
DO $$
DECLARE
  v_before bigint;
  v_after bigint;
BEGIN
  SELECT revision INTO v_before FROM private.app_sync_scope_state WHERE singleton=true;
  INSERT INTO public.student_affairs_permissions(principal_type,principal_name,allowed_classes)
  VALUES ('teacher','delta-scope-teacher',ARRAY['delta-test-5/1'])
  ON CONFLICT (principal_type,principal_name) DO UPDATE
    SET allowed_classes=EXCLUDED.allowed_classes;
  SELECT revision INTO v_after FROM private.app_sync_scope_state WHERE singleton=true;
  IF v_after <= v_before THEN RAISE EXCEPTION 'Student Affairs grants did not invalidate scope'; END IF;

  v_before := v_after;
  UPDATE public.teachers SET permissions = coalesce(permissions,'{}'::jsonb) || '{"students":true}'::jsonb
  WHERE name='delta-scope-teacher';
  SELECT revision INTO v_after FROM private.app_sync_scope_state WHERE singleton=true;
  IF v_after <= v_before THEN RAISE EXCEPTION 'Teacher permissions did not invalidate scope'; END IF;

  v_before := v_after;
  INSERT INTO public.timetable_weekly_versions(id,status)
  VALUES ('00000000-0000-0000-0000-000000000777','active');
  SELECT revision INTO v_after FROM private.app_sync_scope_state WHERE singleton=true;
  IF v_after <= v_before THEN RAISE EXCEPTION 'Active timetable insertion did not invalidate scope'; END IF;

  v_before := v_after;
  UPDATE public.timetable_weekly_versions SET status='superseded'
  WHERE id='00000000-0000-0000-0000-000000000777';
  SELECT revision INTO v_after FROM private.app_sync_scope_state WHERE singleton=true;
  IF v_after <= v_before THEN RAISE EXCEPTION 'Active timetable replacement did not invalidate scope'; END IF;
END $$;


-- Retention removes only old change metadata; it never touches school data.
DO $$
DECLARE
  v_cursor bigint;
  v_recent_id bigint;
  v_page jsonb;
  v_retention jsonb;
BEGIN
  -- Mark earlier synthetic student changes as expired so this test exercises
  -- the contiguous-prefix rule rather than pruning across a recent cursor.
  UPDATE private.app_sync_changes
  SET changed_at = now() - interval '91 days'
  WHERE table_name = 'students';

  INSERT INTO private.app_sync_changes(
    table_name,operation,row_id,old_class_name,old_student_name,changed_at
  ) VALUES (
    'students','INSERT',900001,'delta-test-5/1','retention-old-student',now()-interval '91 days'
  );

  INSERT INTO private.app_sync_changes(
    table_name,operation,row_id,new_class_name,new_student_name,changed_at
  ) VALUES (
    'students','INSERT',900002,'delta-test-5/1','retention-recent-student',now()
  ) RETURNING change_id INTO v_recent_id;

  SELECT private.prune_app_sync_changes() INTO v_retention;
  SELECT purged_through_id INTO v_cursor
  FROM private.app_sync_change_retention WHERE table_name='students';

  IF v_cursor <= 0 OR v_cursor >= v_recent_id THEN
    RAISE EXCEPTION 'retention watermark did not advance to a safe prefix';
  END IF;
  IF EXISTS (
    SELECT 1 FROM private.app_sync_changes
    WHERE table_name='students' AND old_student_name='retention-old-student'
  ) THEN
    RAISE EXCEPTION 'old change metadata remained after 90-day pruning';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM private.app_sync_changes
    WHERE table_name='students' AND change_id=v_recent_id
  ) THEN
    RAISE EXCEPTION 'recent change metadata was incorrectly deleted';
  END IF;

  SELECT public.get_app_sync_manifest() INTO v_page;
  IF (v_page->'__sync'->'change_cursors'->>'students')::bigint < v_cursor THEN
    RAISE EXCEPTION 'manifest cursor must include the purged high-water mark';
  END IF;

  v_page := public.get_app_sync_change_page(
    'students', 0, (v_page->'__sync'->'change_cursors'->>'students')::bigint,
    100, ARRAY['delta-test-5/1']::text[]
  );
  IF v_page->>'reset_required' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'a stale offline client cursor must require a full table refresh';
  END IF;
  IF coalesce((v_retention->>'retention_days')::integer,0) <> 90 THEN
    RAISE EXCEPTION 'retention policy must remain fixed at 90 days';
  END IF;
END $$;
