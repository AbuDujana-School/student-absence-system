-- Run only against the disposable PostgreSQL database created by CI.
do $$
declare
  v_table text;
begin
  foreach v_table in array array['students','attendance','behaviors'] loop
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
end
$$;
