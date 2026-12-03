-- These checks run only against an isolated PostgreSQL test database.
do $$
declare
  v_table text;
  v_role text;
  v_count bigint;
begin
  foreach v_table in array array['classes','students','attendance','behaviors'] loop
    if not has_table_privilege('anon', format('public.%I', v_table), 'SELECT')
      or not has_table_privilege('authenticated', format('public.%I', v_table), 'SELECT') then
      raise exception 'Browser SELECT must remain available for %', v_table;
    end if;

    foreach v_role in array array['anon','authenticated'] loop
      if has_table_privilege(v_role, format('public.%I', v_table), 'INSERT')
        or has_table_privilege(v_role, format('public.%I', v_table), 'UPDATE')
        or has_table_privilege(v_role, format('public.%I', v_table), 'DELETE')
        or has_table_privilege(v_role, format('public.%I', v_table), 'TRUNCATE')
        or has_table_privilege(v_role, format('public.%I', v_table), 'REFERENCES')
        or has_table_privilege(v_role, format('public.%I', v_table), 'TRIGGER') then
        raise exception 'Browser role % still has a write/DDL privilege on %', v_role, v_table;
      end if;
    end loop;

    if not has_table_privilege('service_role', format('public.%I', v_table), 'INSERT')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'UPDATE')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'DELETE') then
      raise exception 'service_role lost required gateway privileges on %', v_table;
    end if;

    if exists (
      select 1 from pg_policies
      where schemaname='public' and tablename=v_table and cmd in ('ALL','INSERT','UPDATE','DELETE')
        and 'anon' = any(roles)
    ) then
      raise exception 'An anonymous write policy remains on %', v_table;
    end if;

    if not exists (
      select 1 from pg_policies
      where schemaname='public' and tablename=v_table and cmd='SELECT'
        and 'anon' = any(roles) and 'authenticated' = any(roles)
    ) then
      raise exception 'The explicit browser SELECT policy is missing on %', v_table;
    end if;

    execute format('select count(*) from public.%I', v_table) into v_count;
    if v_count <> 1 then
      raise exception 'Migration changed existing rows in % (expected 1, found %)', v_table, v_count;
    end if;
  end loop;
end $$;

-- Confirm that each browser role can still read the synthetic row after the policy swap.
set role anon;
select 'anon-readable' as proof, count(*) as rows from public.classes;
reset role;

set role authenticated;
select 'authenticated-readable' as proof, count(*) as rows from public.classes;
reset role;
