-- Keep Student Affairs membership rows, teacher permission JSON and sessions in one transaction.
-- The Edge Function validates business rules; these RPCs enforce atomic persistence,
-- optimistic concurrency for teacher-permission changes, and server-only execution.
begin;

create or replace function public.app_save_student_affairs_member_permissions(
  p_principal_type text,
  p_principal_name text,
  p_permission_row jsonb,
  p_update_teacher_permissions boolean,
  p_teacher_permissions jsonb,
  p_expected_teacher_permissions jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  v_role text;
  v_current_permissions jsonb;
  v_saved_permissions jsonb;
  v_revoked_sessions integer := 0;
begin
  if p_principal_type is null
     or p_principal_type not in ('teacher', 'custom')
     or nullif(btrim(p_principal_name), '') is null
     or jsonb_typeof(p_permission_row) is distinct from 'object' then
    raise exception 'Invalid Student Affairs membership input' using errcode = '22023';
  end if;

  if exists (
    select 1
    from (values
      ('allowed_classes'),
      ('allowed_attendance_classes'),
      ('allowed_behavior_classes'),
      ('attendance_statuses')
    ) as required(key)
    where jsonb_typeof(p_permission_row -> required.key) is distinct from 'array'
  ) then
    raise exception 'Invalid Student Affairs class or status arrays' using errcode = '22023';
  end if;

  if p_update_teacher_permissions
     and (jsonb_typeof(p_teacher_permissions) is distinct from 'object'
       or jsonb_typeof(coalesce(p_expected_teacher_permissions, '{}'::jsonb)) is distinct from 'object') then
    raise exception 'Invalid teacher permission update' using errcode = '22023';
  end if;

  select t.role, t.permissions
    into v_role, v_current_permissions
    from public.teachers as t
   where t.name = p_principal_name
   for update;

  if not found
     or (p_principal_type = 'custom' and v_role is distinct from 'custom')
     or (p_principal_type = 'teacher' and v_role = 'custom') then
    raise exception 'Student Affairs principal does not match a current teacher record' using errcode = 'P0002';
  end if;

  if p_update_teacher_permissions
     and coalesce(v_current_permissions, '{}'::jsonb)
         is distinct from coalesce(p_expected_teacher_permissions, '{}'::jsonb) then
    raise exception 'Teacher permissions changed during Student Affairs save' using errcode = '40001';
  end if;

  insert into public.student_affairs_permissions (
    principal_type,
    principal_name,
    allowed_classes,
    allowed_attendance_classes,
    allowed_behavior_classes,
    attendance_statuses,
    can_read_attendance,
    can_read_behavior,
    can_view_analytics,
    can_print_attendance,
    can_print_behavior,
    can_print_combined,
    updated_at
  )
  values (
    p_principal_type,
    p_principal_name,
    array(select jsonb_array_elements_text(p_permission_row -> 'allowed_classes')),
    array(select jsonb_array_elements_text(p_permission_row -> 'allowed_attendance_classes')),
    array(select jsonb_array_elements_text(p_permission_row -> 'allowed_behavior_classes')),
    array(select jsonb_array_elements_text(p_permission_row -> 'attendance_statuses')),
    coalesce((p_permission_row ->> 'can_read_attendance')::boolean, false),
    coalesce((p_permission_row ->> 'can_read_behavior')::boolean, false),
    coalesce((p_permission_row ->> 'can_view_analytics')::boolean, false),
    coalesce((p_permission_row ->> 'can_print_attendance')::boolean, false),
    coalesce((p_permission_row ->> 'can_print_behavior')::boolean, false),
    coalesce((p_permission_row ->> 'can_print_combined')::boolean, false),
    coalesce(nullif(p_permission_row ->> 'updated_at', '')::timestamptz, now())
  )
  on conflict (principal_type, principal_name) do update
    set allowed_classes = excluded.allowed_classes,
        allowed_attendance_classes = excluded.allowed_attendance_classes,
        allowed_behavior_classes = excluded.allowed_behavior_classes,
        attendance_statuses = excluded.attendance_statuses,
        can_read_attendance = excluded.can_read_attendance,
        can_read_behavior = excluded.can_read_behavior,
        can_view_analytics = excluded.can_view_analytics,
        can_print_attendance = excluded.can_print_attendance,
        can_print_behavior = excluded.can_print_behavior,
        can_print_combined = excluded.can_print_combined,
        updated_at = excluded.updated_at;

  if p_update_teacher_permissions then
    update public.teachers
       set permissions = p_teacher_permissions
     where name = p_principal_name
    returning permissions into v_saved_permissions;
  else
    v_saved_permissions := v_current_permissions;
  end if;

  delete from public.student_affairs_sessions
   where principal_type = p_principal_type
     and principal_name = p_principal_name;
  get diagnostics v_revoked_sessions = row_count;

  return jsonb_build_object(
    'ok', true,
    'teacher_permissions', v_saved_permissions,
    'revoked_sessions', v_revoked_sessions
  );
end;
$function$;

create or replace function public.app_remove_student_affairs_member(p_principal_name text)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  v_role text;
  v_permissions jsonb;
  v_cleaned_permissions jsonb;
  v_is_member boolean := false;
  v_detached_supervisors integer := 0;
begin
  if nullif(btrim(p_principal_name), '') is null then
    raise exception 'Invalid Student Affairs principal name' using errcode = '22023';
  end if;

  select t.role, t.permissions
    into v_role, v_permissions
    from public.teachers as t
   where t.name = p_principal_name
   for update;

  if not found or v_role = 'custom' then
    return jsonb_build_object('ok', false, 'not_found', true, 'detached_supervisors', 0);
  end if;

  select
    coalesce(v_permissions -> 'studentAffairs' = 'true'::jsonb, false)
    or coalesce(v_permissions ->> 'student_affairs_role', '') in ('team_leader', 'supervisor', 'visitor')
    or exists (
      select 1
        from public.student_affairs_permissions as sap
       where sap.principal_type = 'teacher'
         and sap.principal_name = p_principal_name
    )
    into v_is_member;

  if not v_is_member then
    return jsonb_build_object('ok', false, 'not_found', true, 'detached_supervisors', 0);
  end if;

  delete from public.student_affairs_sessions
   where principal_type = 'teacher'
     and principal_name = p_principal_name;

  v_cleaned_permissions :=
    (coalesce(v_permissions, '{}'::jsonb) || jsonb_build_object('studentAffairs', false))
      - array[
        'student_affairs_role',
        'student_affairs_team_name',
        'supervisor_team_leader_name',
        'can_read_attendance',
        'can_read_behavior',
        'can_view_analytics',
        'can_print_attendance',
        'can_print_behavior',
        'can_print_combined',
        'can_view_competition',
        'competition_participant',
        'competition_team_name',
        'competition_team_classes'
      ]::text[];

  update public.teachers
     set permissions = v_cleaned_permissions
   where name = p_principal_name;

  if v_permissions ->> 'student_affairs_role' = 'team_leader' then
    update public.teachers
       set permissions = coalesce(permissions, '{}'::jsonb) - 'supervisor_team_leader_name'
     where name <> p_principal_name
       and permissions ->> 'student_affairs_role' = 'supervisor'
       and permissions ->> 'supervisor_team_leader_name' = p_principal_name;
    get diagnostics v_detached_supervisors = row_count;
  end if;

  delete from public.student_affairs_permissions
   where principal_type = 'teacher'
     and principal_name = p_principal_name;

  return jsonb_build_object(
    'ok', true,
    'not_found', false,
    'detached_supervisors', v_detached_supervisors
  );
end;
$function$;

revoke all on function public.app_save_student_affairs_member_permissions(text, text, jsonb, boolean, jsonb, jsonb)
  from public, anon, authenticated;
revoke all on function public.app_remove_student_affairs_member(text)
  from public, anon, authenticated;
grant execute on function public.app_save_student_affairs_member_permissions(text, text, jsonb, boolean, jsonb, jsonb)
  to service_role;
grant execute on function public.app_remove_student_affairs_member(text)
  to service_role;

commit;
