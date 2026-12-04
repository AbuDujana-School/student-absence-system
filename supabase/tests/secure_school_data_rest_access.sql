-- Isolated integration assertions for the school Data API privilege lockdown.
-- Run only after the test database has created the seven school tables and applied
-- 20261204100000_secure_school_data_rest_access.sql.

do $test$
declare
  v_table text;
  v_privilege text;
  v_relrowsecurity boolean;
begin
  foreach v_table in array array[
    'classes',
    'students',
    'teachers',
    'attendance',
    'behaviors',
    'school_settings',
    'duty_reports'
  ] loop
    foreach v_privilege in array array[
      'SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'
    ] loop
      if has_table_privilege('anon', format('public.%I', v_table), v_privilege) then
        raise exception 'anon still has % on public.%', v_privilege, v_table;
      end if;
      if has_table_privilege('authenticated', format('public.%I', v_table), v_privilege) then
        raise exception 'authenticated still has % on public.%', v_privilege, v_table;
      end if;
    end loop;

    if not has_table_privilege('service_role', format('public.%I', v_table), 'SELECT') or
       not has_table_privilege('service_role', format('public.%I', v_table), 'INSERT') or
       not has_table_privilege('service_role', format('public.%I', v_table), 'UPDATE') or
       not has_table_privilege('service_role', format('public.%I', v_table), 'DELETE') then
      raise exception 'service_role lost a required backend privilege on public.%', v_table;
    end if;

    select c.relrowsecurity into v_relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=v_table;

    if coalesce(v_relrowsecurity,false) is not true then
      raise exception 'RLS is not enabled on public.%', v_table;
    end if;

    if exists (
      select 1 from pg_policies p
      where p.schemaname='public' and p.tablename=v_table
        and p.roles && array['public','anon','authenticated']::name[]
    ) then
      raise exception 'A browser-role RLS policy remains on public.%', v_table;
    end if;
  end loop;
end;
$test$;
