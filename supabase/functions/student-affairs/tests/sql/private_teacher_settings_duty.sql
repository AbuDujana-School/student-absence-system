-- Run only against the disposable PostgreSQL database created by CI.
do $$
declare
  v_table text;
begin
  foreach v_table in array array['teachers','school_settings','duty_reports'] loop
    if has_table_privilege('anon', format('public.%I', v_table), 'SELECT')
      or has_table_privilege('anon', format('public.%I', v_table), 'INSERT')
      or has_table_privilege('anon', format('public.%I', v_table), 'UPDATE')
      or has_table_privilege('anon', format('public.%I', v_table), 'DELETE') then
      raise exception 'anon must not access public.%', v_table;
    end if;
    if has_table_privilege('authenticated', format('public.%I', v_table), 'SELECT')
      or has_table_privilege('authenticated', format('public.%I', v_table), 'INSERT')
      or has_table_privilege('authenticated', format('public.%I', v_table), 'UPDATE')
      or has_table_privilege('authenticated', format('public.%I', v_table), 'DELETE') then
      raise exception 'authenticated must not access public.% directly', v_table;
    end if;
    if not has_table_privilege('service_role', format('public.%I', v_table), 'SELECT')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'INSERT')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'UPDATE') then
      raise exception 'service_role must retain required protected access to public.%', v_table;
    end if;
  end loop;

  if exists (
    select 1 from pg_policies
    where schemaname='public'
      and tablename in ('teachers','school_settings','duty_reports')
      and policyname in ('public_all_teachers','public_all_settings','Enable all for duty_reports')
  ) then
    raise exception 'A permissive public policy remains on a protected table';
  end if;
end
$$;
