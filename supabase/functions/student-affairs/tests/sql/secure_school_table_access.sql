DO $$
DECLARE
  v_table_name text;
  target_tables text[] := ARRAY['teachers','school_settings','duty_reports'];
  table_oid oid;
  row_security boolean;
BEGIN
  FOREACH v_table_name IN ARRAY target_tables LOOP
    table_oid := to_regclass(format('public.%I', v_table_name));
    IF table_oid IS NULL THEN
      RAISE EXCEPTION 'Expected table public.% is missing', v_table_name;
    END IF;
    SELECT relrowsecurity INTO row_security FROM pg_class WHERE oid = table_oid;
    IF row_security IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'RLS is not enabled on public.%', v_table_name;
    END IF;
    IF has_table_privilege('anon', table_oid, 'SELECT')
      OR has_table_privilege('anon', table_oid, 'INSERT')
      OR has_table_privilege('anon', table_oid, 'UPDATE')
      OR has_table_privilege('anon', table_oid, 'DELETE')
      OR has_table_privilege('anon', table_oid, 'TRUNCATE')
      OR has_table_privilege('anon', table_oid, 'REFERENCES')
      OR has_table_privilege('anon', table_oid, 'TRIGGER')
      OR has_table_privilege('authenticated', table_oid, 'SELECT')
      OR has_table_privilege('authenticated', table_oid, 'INSERT')
      OR has_table_privilege('authenticated', table_oid, 'UPDATE')
      OR has_table_privilege('authenticated', table_oid, 'DELETE')
      OR has_table_privilege('authenticated', table_oid, 'TRUNCATE')
      OR has_table_privilege('authenticated', table_oid, 'REFERENCES')
      OR has_table_privilege('authenticated', table_oid, 'TRIGGER')
      OR EXISTS (
        SELECT 1
        FROM pg_class c
        CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS acl
        WHERE c.oid = table_oid AND acl.grantee = 0
          AND acl.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER')
      ) THEN
      RAISE EXCEPTION 'anon/authenticated/PUBLIC still hold direct privileges on public.%', v_table_name;
    END IF;
    IF has_table_privilege('service_role', table_oid, 'SELECT') IS DISTINCT FROM true
      OR has_table_privilege('service_role', table_oid, 'INSERT') IS DISTINCT FROM true
      OR has_table_privilege('service_role', table_oid, 'UPDATE') IS DISTINCT FROM true
      OR has_table_privilege('service_role', table_oid, 'DELETE') IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'service_role lost a required privilege on public.%', v_table_name;
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = v_table_name
    ) THEN
      RAISE EXCEPTION 'Unexpected public policy remains on public.%', v_table_name;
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
  v_table_name,
  has_table_privilege('anon', format('public.%I', v_table_name), 'SELECT') AS anon_select,
  has_table_privilege('authenticated', format('public.%I', v_table_name), 'SELECT') AS authenticated_select,
  has_table_privilege('service_role', format('public.%I', v_table_name), 'SELECT') AS service_role_select
FROM unnest(ARRAY['teachers','school_settings','duty_reports']) AS t(v_table_name)
ORDER BY t.v_table_name;
