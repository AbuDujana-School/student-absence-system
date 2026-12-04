-- Run only against the disposable PostgreSQL database created by CI.
do $$
declare
  v_role text;
begin
  foreach v_role in array array['anon','authenticated'] loop
    if has_table_privilege(v_role, 'public.duty_reports', 'DELETE') then
      raise exception 'Browser role % must not delete duty reports', v_role;
    end if;
    if not has_table_privilege(v_role, 'public.duty_reports', 'SELECT')
      or not has_table_privilege(v_role, 'public.duty_reports', 'INSERT')
      or not has_table_privilege(v_role, 'public.duty_reports', 'UPDATE') then
      raise exception 'Temporary read/insert/update compatibility was not preserved for %', v_role;
    end if;
  end loop;

  if not has_table_privilege('service_role', 'public.duty_reports', 'DELETE') then
    raise exception 'service_role must retain controlled delete privilege';
  end if;
end
$$;
