-- Verify that the prepare phase is safe before the final browser-access cutover.
-- This runs only against isolated synthetic tables with deliberately broad grants.
DO $prepare_stage$
DECLARE
  v_sequence oid;
BEGIN
  IF NOT has_table_privilege('anon','public.teachers','SELECT')
    OR NOT has_table_privilege('anon','public.teachers','INSERT')
    OR NOT has_table_privilege('anon','public.teachers','UPDATE')
    OR NOT has_table_privilege('authenticated','public.teachers','SELECT')
    OR NOT has_table_privilege('authenticated','public.teachers','INSERT')
    OR NOT has_table_privilege('authenticated','public.teachers','UPDATE') THEN
    RAISE EXCEPTION 'Prepare phase unexpectedly removed legacy teacher table access';
  END IF;

  IF NOT has_table_privilege('anon','public.school_settings','SELECT')
    OR NOT has_table_privilege('anon','public.school_settings','INSERT')
    OR NOT has_table_privilege('anon','public.school_settings','UPDATE')
    OR NOT has_table_privilege('authenticated','public.school_settings','SELECT')
    OR NOT has_table_privilege('authenticated','public.school_settings','INSERT')
    OR NOT has_table_privilege('authenticated','public.school_settings','UPDATE') THEN
    RAISE EXCEPTION 'Prepare phase unexpectedly removed legacy school-settings access';
  END IF;

  IF NOT has_table_privilege('anon','public.duty_reports','SELECT')
    OR NOT has_table_privilege('anon','public.duty_reports','INSERT')
    OR NOT has_table_privilege('anon','public.duty_reports','UPDATE')
    OR NOT has_table_privilege('anon','public.duty_reports','TRUNCATE')
    OR NOT has_table_privilege('authenticated','public.duty_reports','SELECT')
    OR NOT has_table_privilege('authenticated','public.duty_reports','INSERT')
    OR NOT has_table_privilege('authenticated','public.duty_reports','UPDATE')
    OR NOT has_table_privilege('authenticated','public.duty_reports','TRUNCATE') THEN
    RAISE EXCEPTION 'Prepare phase unexpectedly removed legacy duty-report access';
  END IF;

  v_sequence := to_regclass('public.qa_browser_exposed_sequence');
  IF v_sequence IS NULL THEN
    SELECT c.oid INTO v_sequence
    FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='S'
    ORDER BY c.relname
    LIMIT 1;
  END IF;
  IF v_sequence IS NULL
    OR NOT has_sequence_privilege('anon',v_sequence,'USAGE')
    OR NOT has_sequence_privilege('authenticated',v_sequence,'USAGE')
    OR NOT has_function_privilege('service_role',
      'public.admin_rotate_general_admin_pin(text,text,text,text)'::regprocedure,'EXECUTE')
    OR NOT has_function_privilege('service_role',
      'public.app_rotate_own_teacher_pin(text,text,text,text,text,boolean)'::regprocedure,'EXECUTE') THEN
    RAISE EXCEPTION 'Prepare phase did not preserve legacy sequence access or grant service RPC access';
  END IF;

  IF has_function_privilege('anon',
      'public.admin_rotate_general_admin_pin(text,text,text,text)'::regprocedure,'EXECUTE')
    OR has_function_privilege('authenticated',
      'public.admin_rotate_general_admin_pin(text,text,text,text)'::regprocedure,'EXECUTE')
    OR has_function_privilege('anon',
      'public.app_rotate_own_teacher_pin(text,text,text,text,text,boolean)'::regprocedure,'EXECUTE')
    OR has_function_privilege('authenticated',
      'public.app_rotate_own_teacher_pin(text,text,text,text,text,boolean)'::regprocedure,'EXECUTE') THEN
    RAISE EXCEPTION 'Browser role can execute a server-only PIN RPC during prepare phase';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='teachers'
      AND policyname='public_all_teachers'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='school_settings'
      AND policyname='public_all_settings'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='duty_reports'
      AND policyname='Enable all for duty_reports'
  ) THEN
    RAISE EXCEPTION 'Prepare phase unexpectedly removed a legacy browser RLS policy';
  END IF;
END
$prepare_stage$;
