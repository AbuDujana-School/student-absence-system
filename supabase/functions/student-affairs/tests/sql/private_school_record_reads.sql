-- Run only against the disposable PostgreSQL database created by CI.
do $$
declare
  v_table text;
  v_role text;
begin
  foreach v_table in array array['students','attendance','behaviors','duty_reports'] loop
    if has_table_privilege('anon', format('public.%I', v_table), 'SELECT') then
      raise exception 'anon must not read public.%', v_table;
    end if;
    if has_table_privilege('authenticated', format('public.%I', v_table), 'SELECT') then
      raise exception 'authenticated must not read public.%', v_table;
    end if;
    if not has_table_privilege('service_role', format('public.%I', v_table), 'SELECT') then
      raise exception 'service_role must retain read access to public.%', v_table;
    end if;
  end loop;

  -- Duty-report submission and review remain available through their existing
  -- dedicated paths; this migration removes browser reads only.
  foreach v_role in array array['anon','authenticated'] loop
    if not has_table_privilege(v_role, 'public.duty_reports', 'INSERT') then
      raise exception '% must retain duty-report INSERT access', v_role;
    end if;
    if not has_table_privilege(v_role, 'public.duty_reports', 'UPDATE') then
      raise exception '% must retain duty-report UPDATE access', v_role;
    end if;
  end loop;
end
$$;
