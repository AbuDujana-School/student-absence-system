DO $test$
DECLARE
  v_teacher jsonb;
  v_custom jsonb;
  v_admin jsonb;
  v_result jsonb;
BEGIN
  -- No browser role may read or mutate any of the three sensitive tables.
  IF has_table_privilege('anon','public.teachers','SELECT')
     OR has_table_privilege('authenticated','public.teachers','SELECT')
     OR has_table_privilege('anon','public.teachers','UPDATE')
     OR has_table_privilege('authenticated','public.teachers','UPDATE')
     OR has_table_privilege('anon','public.teachers','INSERT')
     OR has_table_privilege('authenticated','public.teachers','INSERT') THEN
    RAISE EXCEPTION 'browser roles still have teachers access';
  END IF;
  IF has_table_privilege('anon','public.school_settings','SELECT')
     OR has_table_privilege('authenticated','public.school_settings','SELECT')
     OR has_table_privilege('anon','public.school_settings','UPDATE')
     OR has_table_privilege('authenticated','public.school_settings','UPDATE')
     OR has_table_privilege('anon','public.school_settings','INSERT')
     OR has_table_privilege('authenticated','public.school_settings','INSERT') THEN
    RAISE EXCEPTION 'browser roles still have school_settings access';
  END IF;
  IF has_table_privilege('anon','public.duty_reports','SELECT')
     OR has_table_privilege('authenticated','public.duty_reports','SELECT')
     OR has_table_privilege('anon','public.duty_reports','UPDATE')
     OR has_table_privilege('authenticated','public.duty_reports','UPDATE')
     OR has_table_privilege('anon','public.duty_reports','INSERT')
     OR has_table_privilege('authenticated','public.duty_reports','INSERT')
     OR has_table_privilege('anon','public.duty_reports','TRUNCATE')
     OR has_table_privilege('authenticated','public.duty_reports','TRUNCATE') THEN
    RAISE EXCEPTION 'browser roles still have duty_reports access';
  END IF;

  -- service_role remains the only direct Data API role for these tables.
  IF NOT has_table_privilege('service_role','public.teachers','SELECT')
     OR NOT has_table_privilege('service_role','public.teachers','UPDATE')
     OR NOT has_table_privilege('service_role','public.school_settings','SELECT')
     OR NOT has_table_privilege('service_role','public.school_settings','UPDATE')
     OR NOT has_table_privilege('service_role','public.duty_reports','SELECT')
     OR NOT has_table_privilege('service_role','public.duty_reports','INSERT')
     OR NOT has_table_privilege('service_role','public.duty_reports','UPDATE') THEN
    RAISE EXCEPTION 'service_role lost required table privileges';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.teachers'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.school_settings'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.duty_reports'::regclass) THEN
    RAISE EXCEPTION 'RLS must remain enabled on all sensitive tables';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname='public' AND (
       (tablename='teachers' AND policyname='public_all_teachers')
       OR (tablename='school_settings' AND policyname='public_all_settings')
       OR (tablename='duty_reports' AND policyname='Enable all for duty_reports')
     )
  ) THEN
    RAISE EXCEPTION 'legacy blanket policy remains installed';
  END IF;

  IF has_function_privilege('anon','public.app_update_own_pin(text,text,text,text,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.app_update_own_pin(text,text,text,text,text)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.app_update_own_pin(text,text,text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'own-PIN RPC grants are not service-role only';
  END IF;

  IF (SELECT prosecdef FROM pg_proc WHERE oid=to_regprocedure('public.app_update_own_pin(text,text,text,text,text)')) IS NOT TRUE THEN
    RAISE EXCEPTION 'own-PIN RPC must be SECURITY DEFINER';
  END IF;

  -- The migration is privilege-only: original rows and values must be intact.
  IF NOT EXISTS (
    SELECT 1 FROM public.teachers
     WHERE name='teacher-write-lockdown-sentinel' AND pin_hash='sentinel-hash'
       AND pin_salt='sentinel-salt' AND permissions @> '{"attendance":true}'::jsonb
  ) THEN
    RAISE EXCEPTION 'teacher row was lost or modified by the migration';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.school_settings
     WHERE key='admin_pin' AND value @> '{"hash":"admin-sentinel-hash","salt":"admin-sentinel-salt"}'::jsonb
  ) THEN
    RAISE EXCEPTION 'admin PIN setting was lost or modified by the migration';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.duty_reports
     WHERE id='duty-write-lockdown-sentinel' AND reported_by='teacher-write-lockdown-sentinel'
       AND status='pending'
  ) THEN
    RAISE EXCEPTION 'duty report was lost or modified by the migration';
  END IF;

  -- An authenticated current session can rotate only its own PIN. Other
  -- sessions for the same principal are revoked; the current session survives.
  v_result := public.app_update_own_pin(
    'teacher',
    'teacher-write-lockdown-sentinel',
    repeat('c',64),
    repeat('d',32),
    repeat('a',64)
  );
  SELECT to_jsonb(t) INTO v_teacher
    FROM public.teachers t WHERE t.name='teacher-write-lockdown-sentinel';
  IF v_teacher->>'pin_hash' <> repeat('c',64)
     OR v_teacher->>'pin_salt' <> repeat('d',32)
     OR (v_teacher->>'must_change_pin')::boolean IS DISTINCT FROM false
     OR v_teacher->'permissions'->>'mustChangePin' <> 'false' THEN
    RAISE EXCEPTION 'own teacher PIN was not updated safely';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.app_sessions WHERE token_hash=repeat('a',64))
     OR EXISTS (SELECT 1 FROM public.app_sessions WHERE token_hash=repeat('b',64)) THEN
    RAISE EXCEPTION 'current app session was not preserved or older session was not revoked';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.student_affairs_sessions WHERE app_session_hash=repeat('a',64))
     OR EXISTS (SELECT 1 FROM public.student_affairs_sessions WHERE app_session_hash=repeat('b',64))
     OR EXISTS (SELECT 1 FROM public.student_affairs_sessions WHERE app_session_hash IS NULL AND principal_name='teacher-write-lockdown-sentinel') THEN
    RAISE EXCEPTION 'old Student Affairs sessions were not revoked for that account';
  END IF;

  -- The same RPC supports self-service for custom users and teacher-backed
  -- additional administrators, while keeping their roles and permissions.
  PERFORM public.app_update_own_pin('custom','custom-write-lockdown-sentinel',repeat('e',64),repeat('f',32),repeat('e',64));
  SELECT to_jsonb(t) INTO v_custom FROM public.teachers t WHERE t.name='custom-write-lockdown-sentinel';
  IF v_custom->>'role' <> 'custom' OR v_custom->>'pin_hash' <> repeat('e',64) THEN
    RAISE EXCEPTION 'custom-user self PIN update failed';
  END IF;

  PERFORM public.app_update_own_pin('admin','additional-admin-write-lockdown-sentinel',repeat('1',64),repeat('2',32),repeat('1',64));
  SELECT to_jsonb(t) INTO v_admin FROM public.teachers t WHERE t.name='additional-admin-write-lockdown-sentinel';
  IF v_admin->>'pin_hash' <> repeat('1',64) OR v_admin->'permissions'->>'admin' <> 'true' THEN
    RAISE EXCEPTION 'additional-admin self PIN update altered the wrong account or permissions';
  END IF;

  -- Invalid or mismatched sessions must fail closed and leave credentials unchanged.
  BEGIN
    PERFORM public.app_update_own_pin('teacher','teacher-write-lockdown-sentinel',repeat('9',64),repeat('8',32),repeat('0',64));
    RAISE EXCEPTION 'invalid current session was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.app_update_own_pin('custom','teacher-write-lockdown-sentinel',repeat('9',64),repeat('8',32),repeat('a',64));
    RAISE EXCEPTION 'cross-role self PIN update was accepted';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;
END;
$test$;
