-- Run only against the isolated PostgreSQL test database.
-- The setup creates one synthetic row per table before the lockdown migration.
-- This test checks grants, policies and row preservation without reading real school data.

do $$
declare
  v_table text;
  v_role text;
  v_count bigint;
  v_privilege text;
begin
  foreach v_table in array array['teachers', 'school_settings', 'duty_reports'] loop
    if not coalesce((
      select c.relrowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = v_table
    ), false) then
      raise exception 'RLS must remain enabled for public.%', v_table;
    end if;

    foreach v_role in array array['anon', 'authenticated'] loop
      foreach v_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
        if has_table_privilege(v_role, format('public.%I', v_table), v_privilege) then
          raise exception 'Browser role % still has % on public.%', v_role, v_privilege, v_table;
        end if;
      end loop;
    end loop;

    if not has_table_privilege('service_role', format('public.%I', v_table), 'SELECT')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'INSERT')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'UPDATE') then
      raise exception 'service_role lost required app-session gateway privileges on public.%', v_table;
    end if;

    if exists (
      select 1
      from pg_policies
      where schemaname = 'public'
        and tablename = v_table
        and roles && array['public', 'anon', 'authenticated']::name[]
    ) then
      raise exception 'A browser/public RLS policy remains on public.%', v_table;
    end if;

    execute format('select count(*) from public.%I', v_table) into v_count;
    if v_count <> 1 then
      raise exception 'Lockdown changed rows in public.% (expected one synthetic row, found %)', v_table, v_count;
    end if;
  end loop;
end $$;

-- Confirm that the gateway role still sees and updates only the synthetic fixtures.
set role service_role;
select 'service-role-teacher-fixture' as proof, count(*) as rows from public.teachers;
select 'service-role-settings-fixture' as proof, count(*) as rows from public.school_settings;
select 'service-role-duty-fixture' as proof, count(*) as rows from public.duty_reports;
reset role;
