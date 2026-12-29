-- Run only against the disposable PostgreSQL database created by CI.
do $$
declare
  v_table text;
  v_browser_role text;
  v_rows bigint;
  v_pin jsonb;
begin
  foreach v_table in array array['teachers','school_settings','duty_reports'] loop
    foreach v_browser_role in array array['anon','authenticated'] loop
      if has_table_privilege(v_browser_role, format('public.%I', v_table), 'SELECT')
        or has_table_privilege(v_browser_role, format('public.%I', v_table), 'INSERT')
        or has_table_privilege(v_browser_role, format('public.%I', v_table), 'UPDATE')
        or has_table_privilege(v_browser_role, format('public.%I', v_table), 'DELETE') then
        raise exception 'Browser role % still has direct access to %', v_browser_role, v_table;
      end if;
    end loop;

    if not has_table_privilege('service_role', format('public.%I', v_table), 'SELECT')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'INSERT')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'UPDATE')
      or not has_table_privilege('service_role', format('public.%I', v_table), 'DELETE') then
      raise exception 'service_role lost server-side access to %', v_table;
    end if;

    if exists (
      select 1 from pg_policies
       where schemaname = 'public'
         and tablename = v_table
         and ('public' = any(roles) or 'anon' = any(roles) or 'authenticated' = any(roles))
    ) then
      raise exception 'A public/browser RLS policy remains on %', v_table;
    end if;
  end loop;

  select count(*) into v_rows from public.teachers;
  if v_rows <> 2 then raise exception 'Teacher rows were changed by the privilege migration'; end if;
  select count(*) into v_rows from public.duty_reports;
  if v_rows <> 1 then raise exception 'Duty-report rows were changed by the privilege migration'; end if;
  select count(*) into v_rows from public.school_settings;
  if v_rows <> 1 then raise exception 'School-settings rows were changed by the privilege migration'; end if;

  if has_function_privilege('anon', 'public.admin_rotate_general_admin_pin(text,text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.admin_rotate_general_admin_pin(text,text)', 'EXECUTE') then
    raise exception 'Browser roles must not execute the administrator PIN rotation function';
  end if;
  if not has_function_privilege('service_role', 'public.admin_rotate_general_admin_pin(text,text)', 'EXECUTE') then
    raise exception 'service_role must execute the administrator PIN rotation function';
  end if;
  if has_function_privilege('anon', 'public.app_rotate_own_teacher_pin(text,text,text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.app_rotate_own_teacher_pin(text,text,text)', 'EXECUTE') then
    raise exception 'Browser roles must not execute teacher PIN rotation';
  end if;
  if not has_function_privilege('service_role', 'public.app_rotate_own_teacher_pin(text,text,text)', 'EXECUTE') then
    raise exception 'service_role must execute teacher PIN rotation';
  end if;
end
$$;

-- The RPC must atomically update the existing PIN row and revoke only the
-- General System Administrator sessions.
set role service_role;
select public.admin_rotate_general_admin_pin(repeat('a', 64), repeat('b', 32));
reset role;

do $$
declare
  v_value jsonb;
  v_admin_sessions bigint;
  v_other_sessions bigint;
  v_other_sa_sessions bigint;
  v_teachers bigint;
  v_duty_reports bigint;
begin
  select value into v_value from public.school_settings where key = 'admin_pin';
  if v_value ->> 'hash' <> repeat('a', 64) or v_value ->> 'salt' <> repeat('b', 32) then
    raise exception 'PIN rotation did not update the verifier record';
  end if;

  select count(*) into v_admin_sessions from public.app_sessions
   where principal_type = 'admin' and principal_name = 'مدير النظام العام';
  select count(*) into v_other_sessions from public.app_sessions
   where principal_name <> 'مدير النظام العام';
  if v_admin_sessions <> 0 or v_other_sessions <> 2 then
    raise exception 'PIN rotation did not revoke only General Admin app sessions';
  end if;

  select count(*) into v_admin_sessions from public.student_affairs_sessions
   where principal_type = 'admin' and principal_name = 'مدير النظام العام';
  select count(*) into v_other_sa_sessions from public.student_affairs_sessions
   where principal_name <> 'مدير النظام العام';
  if v_admin_sessions <> 0 or v_other_sa_sessions <> 2 then
    raise exception 'PIN rotation did not revoke only General Admin Student Affairs sessions';
  end if;

  select count(*) into v_teachers from public.teachers;
  select count(*) into v_duty_reports from public.duty_reports;
  if v_teachers <> 2 or v_duty_reports <> 1 then
    raise exception 'PIN rotation changed teacher or duty-report data';
  end if;
end $$;

-- Forced teacher PIN change is permitted only for that teacher's own pending
-- change and revokes only that teacher sessions.
set role service_role;
select public.app_rotate_own_teacher_pin('Forced Teacher', repeat('c', 64), repeat('d', 32));
reset role;

do $$
declare
  v_hash text;
  v_salt text;
  v_must_change boolean;
  v_permissions jsonb;
  v_forced_sessions bigint;
  v_other_sessions bigint;
  v_forced_sa_sessions bigint;
  v_other_sa_sessions bigint;
begin
  select pin_hash, pin_salt, must_change_pin, permissions
    into v_hash, v_salt, v_must_change, v_permissions
    from public.teachers where name = 'Forced Teacher' and role = 'teacher';
  if v_hash <> repeat('c', 64) or v_salt <> repeat('d', 32)
    or v_must_change is true or v_permissions ? 'mustChangePin' then
    raise exception 'Forced teacher PIN was not updated or required-change flags remain';
  end if;

  select count(*) into v_forced_sessions from public.app_sessions
   where principal_type = 'teacher' and principal_name = 'Forced Teacher';
  select count(*) into v_other_sessions from public.app_sessions
   where principal_name = 'Synthetic Teacher';
  if v_forced_sessions <> 0 or v_other_sessions <> 1 then
    raise exception 'Teacher PIN rotation did not revoke only the forced teacher app sessions';
  end if;

  select count(*) into v_forced_sa_sessions from public.student_affairs_sessions
   where principal_type = 'teacher' and principal_name = 'Forced Teacher';
  select count(*) into v_other_sa_sessions from public.student_affairs_sessions
   where principal_name = 'Synthetic Teacher';
  if v_forced_sa_sessions <> 0 or v_other_sa_sessions <> 1 then
    raise exception 'Teacher PIN rotation did not revoke only the forced teacher Student Affairs sessions';
  end if;

  if (select count(*) from public.teachers) <> 2 then
    raise exception 'Teacher PIN rotation changed the number of school accounts';
  end if;
end $$;

-- Voluntary self-service PIN change uses the same server-only RPC after the
-- Edge Function verifies the teacher's existing PIN.
set role service_role;
select public.app_rotate_own_teacher_pin('Synthetic Teacher', repeat('e', 64), repeat('f', 32));
reset role;

do $$
declare
  v_hash text;
  v_salt text;
  v_sessions bigint;
  v_sa_sessions bigint;
begin
  select pin_hash, pin_salt into v_hash, v_salt
    from public.teachers where name = 'Synthetic Teacher' and role = 'teacher';
  if v_hash <> repeat('e', 64) or v_salt <> repeat('f', 32) then
    raise exception 'Voluntary teacher PIN change did not update the account';
  end if;

  select count(*) into v_sessions from public.app_sessions
   where principal_type = 'teacher' and principal_name = 'Synthetic Teacher';
  select count(*) into v_sa_sessions from public.student_affairs_sessions
   where principal_type = 'teacher' and principal_name = 'Synthetic Teacher';
  if v_sessions <> 0 or v_sa_sessions <> 0 then
    raise exception 'Voluntary teacher PIN change did not revoke only the teacher sessions';
  end if;

  if (select count(*) from public.teachers) <> 2 then
    raise exception 'Voluntary teacher PIN change changed the number of school accounts';
  end if;
end $$;
