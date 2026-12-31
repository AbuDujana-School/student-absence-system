\\set ON_ERROR_STOP on

DO $$
DECLARE
  table_name text;
  target_tables text[] := ARRAY['teachers','school_settings','duty_reports'];
  table_oid oid;
  row_security boolean;
BEGIN
  FOREACH table_name IN ARRAY target_tables LOOP
    table_oid := to_regclass(format('public.%I', table_name));
    IF table_oid IS NULL THEN
      RAISE EXCEPTION 'Expected table public.% is missing', table_name;
    END IF;
    SELECT relrowsecurity INTO row_security FROM pg_class WHERE oid = table_oid;
    IF row_security IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'RLS is not enabled on public.%', table_name;
    END IF;
    IF has_table_privilege('anon', table_oid, 'SELECT')
      OR has_table_privilege('anon', table_oid, 'INSERT')
      OR has_table_privilege('anon', table_oid, 'UPDATE')
      OR has_table_privilege('anon', table_oid, 'DELETE')
      OR has_table_privilege('authenticated', table_oid, 'SELECT')
      OR has_table_privilege('authenticated', table_oid, 'INSERT')
      OR has_table_privilege('authenticated', table_oid, 'UPDATE')
      OR has_table_privilege('authenticated', table_oid, 'DELETE') THEN
      RAISE EXCEPTION 'anon/authenticated still hold direct privileges on public.%', table_name;
    END IF;
    IF has_table_privilege('service_role', table_oid, 'SELECT') IS DISTINCT FROM true
      OR has_table_privilege('service_role', table_oid, 'INSERT') IS DISTINCT FROM true
      OR has_table_privilege('service_role', table_oid, 'UPDATE') IS DISTINCT FROM true
      OR has_table_privilege('service_role', table_oid, 'DELETE') IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'service_role lost a required privilege on public.%', table_name;
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = table_name
    ) THEN
      RAISE EXCEPTION 'Unexpected public policy remains on public.%', table_name;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM public.teachers
    WHERE name = 'qa-security-preservation'
      AND pin_hash = repeat('a', 64)
      AND pin_salt = repeat('b', 32)
  ) THEN
    RAISE EXCEPTION 'Teacher credential verifier fixture changed or disappeared';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.school_settings
    WHERE key = 'admin_pin'
      AND value = jsonb_build_object('hash', repeat('c', 64), 'salt', repeat('d', 32))
  ) THEN
    RAISE EXCEPTION 'Administrator PIN verifier fixture changed or disappeared';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.duty_reports
    WHERE id = 'qa-security-preservation'
      AND reported_by = 'QA Reporter'
      AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Duty report fixture changed or disappeared';
  END IF;
END
$$;

SELECT
  table_name,
  has_table_privilege('anon', format('public.%I', table_name), 'SELECT') AS anon_select,
  has_table_privilege('authenticated', format('public.%I', table_name), 'SELECT') AS authenticated_select,
  has_table_privilege('service_role', format('public.%I', table_name), 'SELECT') AS service_role_select
FROM unnest(ARRAY['teachers','school_settings','duty_reports']) AS table_name
ORDER BY table_name;
