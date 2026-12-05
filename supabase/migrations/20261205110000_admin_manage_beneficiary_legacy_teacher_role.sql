-- Additive correction: legacy teacher rows with a NULL role remain teachers.
-- Do not rewrite the role column or migrate existing school/account data.
begin;

-- Secure, atomic beneficiary administration. Browser clients never receive direct
-- write access to account credentials; only the authenticated Edge Function's
-- service-role client may execute this narrowly scoped operation.
create or replace function public.admin_manage_beneficiary(
  p_action text,
  p_principal_name text,
  p_principal_role text,
  p_permissions jsonb default null,
  p_pin_hash text default null,
  p_pin_salt text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permissions jsonb;
  v_existing_permissions jsonb;
  v_key text;
  v_rows integer;
begin
  if p_action is null or p_action not in ('update', 'delete')
    or p_principal_role not in ('teacher', 'custom')
    or p_principal_name is null
    or length(btrim(p_principal_name)) = 0
    or length(p_principal_name) > 200 then
    raise exception 'Invalid beneficiary operation' using errcode = '22023';
  end if;

  if p_action = 'update' then
    if p_permissions is null or jsonb_typeof(p_permissions) <> 'object' then
      raise exception 'A permissions object is required' using errcode = '22023';
    end if;
    if (p_pin_hash is null) <> (p_pin_salt is null) then
      raise exception 'PIN hash and salt must be supplied together' using errcode = '22023';
    end if;
    if p_pin_hash is not null and
      (p_pin_hash !~ '^[a-f0-9]{64,128}$' or p_pin_salt !~ '^[a-f0-9]{16,128}$') then
      raise exception 'Invalid PIN credential material' using errcode = '22023';
    end if;

    select permissions into v_existing_permissions
      from public.teachers
     where name = p_principal_name
       and (role = p_principal_role or (p_principal_role = 'teacher' and role is null))
     for update;
    if not found then
      raise exception 'Beneficiary not found' using errcode = 'P0002';
    end if;

    -- Preserve Student Affairs-owned fields from the canonical server row.
    -- The general admin editor must never overwrite supervision/competition
    -- assignments that are maintained by the separate Student Affairs module.
    v_permissions := p_permissions;
    foreach v_key in array array[
      'studentAffairs', 'can_view_competition', 'competition_participant',
      'competition_team_name', 'competition_team_classes',
      'student_affairs_role', 'student_affairs_team_name',
      'supervisor_team_leader_name'
    ] loop
      if v_existing_permissions ? v_key then
        v_permissions := jsonb_set(v_permissions, array[v_key], v_existing_permissions -> v_key, true);
      else
        v_permissions := v_permissions - v_key;
      end if;
    end loop;

    update public.teachers
       set permissions = v_permissions,
           pin_hash = coalesce(p_pin_hash, pin_hash),
           pin_salt = coalesce(p_pin_salt, pin_salt)
     where name = p_principal_name
       and (role = p_principal_role or (p_principal_role = 'teacher' and role is null));
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception 'Beneficiary update was not confirmed' using errcode = 'P0002';
    end if;

    -- A PIN rotation invalidates active sessions for this account immediately.
    if p_pin_hash is not null then
      delete from public.app_sessions
       where principal_name = p_principal_name
         and (principal_type = p_principal_role
              or (p_principal_role = 'teacher' and principal_type = 'admin'));
      delete from public.student_affairs_sessions
       where principal_name = p_principal_name
         and (principal_type = p_principal_role
              or (p_principal_role = 'teacher' and principal_type = 'admin'));
    end if;
    return jsonb_build_object('ok', true, 'action', 'updated', 'pin_rotated', p_pin_hash is not null);
  end if;

  select permissions into v_permissions
    from public.teachers
   where name = p_principal_name
       and (role = p_principal_role or (p_principal_role = 'teacher' and role is null))
   for update;
  if not found then
    raise exception 'Beneficiary not found' using errcode = 'P0002';
  end if;
  if coalesce((v_permissions ->> 'admin')::boolean, false)
    or coalesce((v_permissions ->> 'additionalAdmin')::boolean, false) then
    raise exception 'Administrative accounts must have their elevated access revoked before deletion' using errcode = '42501';
  end if;

  -- Remove only authentication material and sessions for the exact account.
  -- Attendance, behavior, duty, student, class, and historical records are untouched.
  delete from public.app_sessions
   where principal_name = p_principal_name
     and (principal_type = p_principal_role
          or (p_principal_role = 'teacher' and principal_type = 'admin'));
  delete from public.student_affairs_sessions
   where principal_name = p_principal_name
     and (principal_type = p_principal_role
          or (p_principal_role = 'teacher' and principal_type = 'admin'));
  delete from public.student_affairs_credentials
   where principal_type = p_principal_role and principal_name = p_principal_name;
  delete from public.student_affairs_permissions
   where principal_type = p_principal_role and principal_name = p_principal_name;
  delete from public.teachers
   where name = p_principal_name
       and (role = p_principal_role or (p_principal_role = 'teacher' and role is null));
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Beneficiary deletion was not confirmed' using errcode = 'P0002';
  end if;

  return jsonb_build_object('ok', true, 'action', 'deleted', 'principal_name', p_principal_name);
end;
$$;

revoke all on function public.admin_manage_beneficiary(text, text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.admin_manage_beneficiary(text, text, text, jsonb, text, text) to service_role;
comment on function public.admin_manage_beneficiary(text, text, text, jsonb, text, text) is
  'Atomically updates or deletes one teacher/custom beneficiary. A NULL role matches teacher only. Executable only by the service role after Edge Function session authorization.';


commit;
