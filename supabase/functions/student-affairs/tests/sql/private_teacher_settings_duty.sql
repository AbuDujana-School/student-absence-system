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
      or not has_table_privilege('service_role', format('public.%I', v_table), 'UPDATE')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'DELETE')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'TRUNCATE')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'REFERENCES')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'TRIGGER') then
      raise exception 'service_role must retain required protected access to public.%', v_table;
    end if;
  end loop;

  -- Existing sequence grants are revoked only at this final client cutover.
  if exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('S',c.relowner))) acl
    where n.nspname='public'
      and c.relkind='S'
      and acl.grantee in (
        0,
        (select oid from pg_roles where rolname='anon'),
        (select oid from pg_roles where rolname='authenticated')
      )
      and acl.privilege_type in ('USAGE','SELECT','UPDATE')
  ) then
    raise exception 'Browser roles must not retain privileges on existing public sequences after final cutover';
  end if;

  if not has_sequence_privilege('service_role','public.existing_sequence_acl_probe','USAGE')
     or not has_sequence_privilege('service_role','public.existing_sequence_acl_probe','SELECT')
     or not has_sequence_privilege('service_role','public.existing_sequence_acl_probe','UPDATE') then
    raise exception 'service_role must retain existing sequence access after final cutover';
  end if;

  -- Preserve the server maintenance capability when running against PostgreSQL 17+.
  if current_setting('server_version_num')::integer >= 170000 then
    foreach v_table in array array['teachers','school_settings','duty_reports'] loop
      if not has_table_privilege('service_role', format('public.%I', v_table), 'MAINTAIN') then
        raise exception 'service_role must retain MAINTAIN on public.%', v_table;
      end if;
    end loop;
  end if;

  if exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r',c.relowner))) acl
    where n.nspname='public'
      and c.relname in ('teachers','school_settings','duty_reports')
      and c.relkind in ('r','p')
      and acl.grantee in (
        0,
        (select oid from pg_roles where rolname='anon'),
        (select oid from pg_roles where rolname='authenticated')
      )
      and acl.privilege_type in (
        'SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'
      )
  ) then
    raise exception 'Browser roles must not retain any direct table privilege on protected teacher/settings/duty tables';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='public'
      and tablename in ('teachers','school_settings','duty_reports')
      and policyname in ('public_all_teachers','public_all_settings','Enable all for duty_reports')
  ) then
    raise exception 'A permissive public policy remains on a protected table';
  end if;

  -- The migration must change permissions only: existing account/PIN,
  -- administrator verifier and duty report records must remain byte-for-byte intact.
  if not exists (
    select 1 from public.teachers
    where name='__security_fixture_teacher__'
      and role='teacher'
      and pin_hash='fixture-pin-hash'
      and pin_salt='fixture-pin-salt'
      and permissions='{"category":"علوم"}'::jsonb
  ) then
    raise exception 'Teacher account or PIN material changed during privilege lockdown';
  end if;

  if not exists (
    select 1 from public.school_settings
    where key='admin_pin'
      and value='{"hash":"fixture-admin-hash","salt":"fixture-admin-salt"}'::jsonb
  ) then
    raise exception 'Administrator PIN verifier setting changed during privilege lockdown';
  end if;

  if not exists (
    select 1 from public.duty_reports
    where id='__security_fixture_duty__'
      and reported_by='مبلّغ تجريبي'
      and status='pending'
      and reviewed_by is null
  ) then
    raise exception 'Existing duty report or review status changed during privilege lockdown';
  end if;

  -- Column-level grants are separate from table-level grants in PostgreSQL.
  -- Explicitly verify that secret-bearing columns are not left exposed.
  if has_column_privilege('anon','public.teachers','pin_hash','SELECT')
     or has_column_privilege('anon','public.teachers','pin_salt','SELECT')
     or has_column_privilege('authenticated','public.teachers','pin_hash','SELECT')
     or has_column_privilege('authenticated','public.teachers','pin_salt','SELECT') then
    raise exception 'Teacher PIN verifier columns remain publicly readable';
  end if;
  if has_column_privilege('anon','public.school_settings','value','SELECT')
     or has_column_privilege('authenticated','public.school_settings','value','SELECT') then
    raise exception 'School settings values remain publicly readable';
  end if;
  if has_column_privilege('anon','public.duty_reports','reported_by','SELECT')
     or has_column_privilege('anon','public.duty_reports','reviewed_by','SELECT')
     or has_column_privilege('authenticated','public.duty_reports','reported_by','SELECT')
     or has_column_privilege('authenticated','public.duty_reports','reviewed_by','SELECT') then
    raise exception 'Duty report identity fields remain publicly readable';
  end if;
end
$$;
