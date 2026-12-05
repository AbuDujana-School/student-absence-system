begin;

do $$
begin
  if has_function_privilege('anon', 'public.app_save_student_affairs_member_permissions(text,text,jsonb,boolean,jsonb,jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.app_save_student_affairs_member_permissions(text,text,jsonb,boolean,jsonb,jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.app_remove_student_affairs_member(text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.app_remove_student_affairs_member(text)', 'EXECUTE') then
    raise exception 'Browser roles must not execute Student Affairs membership RPCs';
  end if;
  if not has_function_privilege('service_role', 'public.app_save_student_affairs_member_permissions(text,text,jsonb,boolean,jsonb,jsonb)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.app_remove_student_affairs_member(text)', 'EXECUTE') then
    raise exception 'service_role must execute Student Affairs membership RPCs';
  end if;
end $$;

insert into public.teachers(name, role, pin_hash, pin_salt, permissions) values
  ('__atomic_set_success__','teacher','set-hash','set-salt','{"keep":"yes"}'::jsonb),
  ('__atomic_set_failure__','teacher','fail-hash','fail-salt','{"keep":"failure"}'::jsonb),
  ('__atomic_remove_failure__','teacher','remove-fail-hash','remove-fail-salt',
    '{"keep":"failure","studentAffairs":true,"student_affairs_role":"team_leader","student_affairs_team_name":"فريق الاختبار"}'::jsonb),
  ('__atomic_remove_supervisor__','teacher','supervisor-hash','supervisor-salt',
    '{"studentAffairs":true,"student_affairs_role":"supervisor","student_affairs_team_name":"فريق الاختبار","supervisor_team_leader_name":"__atomic_remove_failure__"}'::jsonb),
  ('__atomic_remove_success__','teacher','remove-hash','remove-salt',
    '{"keep":"preserve","studentAffairs":true,"student_affairs_role":"team_leader","student_affairs_team_name":"فريق الإزالة","can_view_competition":true,"competition_participant":true,"competition_team_name":"الفريق القديم","competition_team_classes":["9/1"]}'::jsonb),
  ('__atomic_success_supervisor__','teacher','success-supervisor-hash','success-supervisor-salt',
    '{"studentAffairs":true,"student_affairs_role":"supervisor","student_affairs_team_name":"فريق الإزالة","supervisor_team_leader_name":"__atomic_remove_success__"}'::jsonb),
  ('__atomic_other_supervisor__','teacher','other-supervisor-hash','other-supervisor-salt',
    '{"studentAffairs":true,"student_affairs_role":"supervisor","student_affairs_team_name":"فريق آخر","supervisor_team_leader_name":"Other Leader"}'::jsonb);

insert into public.student_affairs_permissions(
  principal_type, principal_name, allowed_classes, allowed_attendance_classes, allowed_behavior_classes,
  attendance_statuses, can_read_attendance, can_read_behavior, can_view_analytics,
  can_print_attendance, can_print_behavior, can_print_combined
) values
  ('teacher','__atomic_remove_failure__',array['9/1'],array['9/1'],array['9/1'],array['absent'],true,true,true,true,true,true),
  ('teacher','__atomic_remove_success__',array['9/1'],array['9/1'],array['9/1'],array['absent'],true,true,true,true,true,true);

insert into public.student_affairs_sessions(token_hash,principal_type,principal_name,expires_at) values
  ('__set-success-session__','teacher','__atomic_set_success__',now()+interval '1 hour'),
  ('__set-failure-session__','teacher','__atomic_set_failure__',now()+interval '1 hour'),
  ('__remove-failure-session__','teacher','__atomic_remove_failure__',now()+interval '1 hour'),
  ('__remove-success-session__','teacher','__atomic_remove_success__',now()+interval '1 hour');

create or replace function public.test_fail_student_affairs_update()
returns trigger
language plpgsql
as $trigger$
begin
  if new.name = '__atomic_set_failure__'
     and current_setting('test.fail_student_affairs_teacher_update', true) = 'on' then
    raise exception 'forced Student Affairs teacher update failure';
  end if;
  return new;
end;
$trigger$;

create or replace function public.test_fail_student_affairs_permission_delete()
returns trigger
language plpgsql
as $trigger$
begin
  if old.principal_name = '__atomic_remove_failure__'
     and current_setting('test.fail_student_affairs_permission_delete', true) = 'on' then
    raise exception 'forced Student Affairs permission delete failure';
  end if;
  return old;
end;
$trigger$;

create trigger test_fail_student_affairs_update
before update on public.teachers
for each row execute function public.test_fail_student_affairs_update();

create trigger test_fail_student_affairs_permission_delete
before delete on public.student_affairs_permissions
for each row execute function public.test_fail_student_affairs_permission_delete();

set local role service_role;

do $$
declare
  v_result jsonb;
begin
  v_result := public.app_save_student_affairs_member_permissions(
    'teacher',
    '__missing_student_affairs_principal__',
    jsonb_build_object(
      'allowed_classes', '[]'::jsonb,
      'allowed_attendance_classes', '[]'::jsonb,
      'allowed_behavior_classes', '[]'::jsonb,
      'attendance_statuses', '[]'::jsonb
    ),
    false,
    '{}'::jsonb,
    '{}'::jsonb
  );
  raise exception 'Missing principal should not be saved: %', v_result;
exception when no_data_found then
  -- A stale or missing teacher row must be rejected before any write.
  null;
end $$;
do $$
declare
  v_result jsonb;
  v_permissions jsonb;
  v_saved_count integer;
begin
  v_result := public.app_save_student_affairs_member_permissions(
    'teacher',
    '__atomic_set_success__',
    jsonb_build_object(
      'allowed_classes', jsonb_build_array('9/1'),
      'allowed_attendance_classes', jsonb_build_array('9/1'),
      'allowed_behavior_classes', jsonb_build_array('9/1'),
      'attendance_statuses', jsonb_build_array('absent','late'),
      'can_read_attendance', true,
      'can_read_behavior', true,
      'can_view_analytics', true,
      'can_print_attendance', true,
      'can_print_behavior', true,
      'can_print_combined', true,
      'updated_at', now()
    ),
    true,
    '{"keep":"yes","studentAffairs":true,"student_affairs_role":"team_leader","student_affairs_team_name":"فريق الحفظ"}'::jsonb,
    '{"keep":"yes"}'::jsonb
  );
  if v_result->>'ok' <> 'true' or v_result->'teacher_permissions'->>'studentAffairs' <> 'true' then
    raise exception 'Atomic member permission save did not return the saved teacher permissions: %', v_result;
  end if;

  select permissions into v_permissions from public.teachers where name='__atomic_set_success__';
  if v_permissions->>'keep' <> 'yes' or v_permissions->>'student_affairs_role' <> 'team_leader' then
    raise exception 'Atomic member permission save did not preserve unrelated teacher permissions';
  end if;
  if not exists (
    select 1 from public.student_affairs_permissions
     where principal_type='teacher' and principal_name='__atomic_set_success__'
       and allowed_attendance_classes = array['9/1']
       and can_view_analytics = true
  ) then
    raise exception 'Atomic member permission save did not persist the Student Affairs permission row';
  end if;
  select count(*) into v_saved_count from public.student_affairs_sessions
   where principal_type='teacher' and principal_name='__atomic_set_success__';
  if v_saved_count <> 0 then raise exception 'Permission save did not revoke stale Student Affairs sessions'; end if;
end $$;

do $$
declare
  v_failed boolean := false;
  v_exists boolean;
  v_permissions jsonb;
  v_sessions integer;
begin
  perform set_config('test.fail_student_affairs_teacher_update','on',true);
  begin
    perform public.app_save_student_affairs_member_permissions(
      'teacher',
      '__atomic_set_failure__',
      jsonb_build_object(
        'allowed_classes', jsonb_build_array('9/2'),
        'allowed_attendance_classes', jsonb_build_array('9/2'),
        'allowed_behavior_classes', jsonb_build_array('9/2'),
        'attendance_statuses', jsonb_build_array('absent'),
        'can_read_attendance', true,
        'can_read_behavior', false,
        'can_view_analytics', false,
        'can_print_attendance', true,
        'can_print_behavior', false,
        'can_print_combined', false,
        'updated_at', now()
      ),
      true,
      '{"keep":"failure","studentAffairs":true}'::jsonb,
      '{"keep":"failure"}'::jsonb
    );
  exception when others then
    v_failed := true;
  end;
  perform set_config('test.fail_student_affairs_teacher_update','off',true);
  if not v_failed then raise exception 'Expected forced teacher-update failure'; end if;
  select exists(select 1 from public.student_affairs_permissions where principal_name='__atomic_set_failure__') into v_exists;
  if v_exists then raise exception 'Permission row survived a failed atomic teacher update'; end if;
  select permissions into v_permissions from public.teachers where name='__atomic_set_failure__';
  if v_permissions <> '{"keep":"failure"}'::jsonb then raise exception 'Teacher permissions changed after failed atomic save'; end if;
  select count(*) into v_sessions from public.student_affairs_sessions where principal_name='__atomic_set_failure__';
  if v_sessions <> 1 then raise exception 'Sessions changed after failed atomic save'; end if;
end $$;

do $$
declare
  v_failed boolean := false;
  v_exists boolean;
  v_member boolean;
  v_supervisor_link text;
  v_sessions integer;
begin
  perform set_config('test.fail_student_affairs_permission_delete','on',true);
  begin
    perform public.app_remove_student_affairs_member('__atomic_remove_failure__');
  exception when others then
    v_failed := true;
  end;
  perform set_config('test.fail_student_affairs_permission_delete','off',true);
  if not v_failed then raise exception 'Expected forced membership-delete failure'; end if;
  select exists(select 1 from public.student_affairs_permissions where principal_name='__atomic_remove_failure__') into v_exists;
  if not v_exists then raise exception 'Permission row was deleted despite failed atomic removal'; end if;
  select coalesce((permissions->>'studentAffairs')::boolean,false) into v_member
    from public.teachers where name='__atomic_remove_failure__';
  if not v_member then raise exception 'Teacher membership changed despite failed atomic removal'; end if;
  select permissions->>'supervisor_team_leader_name' into v_supervisor_link
    from public.teachers where name='__atomic_remove_supervisor__';
  if v_supervisor_link <> '__atomic_remove_failure__' then raise exception 'Supervisor link changed despite failed atomic removal'; end if;
  select count(*) into v_sessions from public.student_affairs_sessions where principal_name='__atomic_remove_failure__';
  if v_sessions <> 1 then raise exception 'Session was deleted despite failed atomic removal'; end if;
end $$;

do $$
declare
  v_result jsonb;
  v_permissions jsonb;
  v_pin_hash text;
  v_supervisor_link text;
  v_other_link text;
  v_sessions integer;
begin
  v_result := public.app_remove_student_affairs_member('__atomic_remove_success__');
  if v_result->>'ok' <> 'true' or (v_result->>'detached_supervisors')::integer <> 1 then
    raise exception 'Atomic member removal returned an unexpected result: %', v_result;
  end if;
  select permissions, pin_hash into v_permissions, v_pin_hash
    from public.teachers where name='__atomic_remove_success__';
  if v_permissions->>'studentAffairs' <> 'false'
     or v_permissions ? 'student_affairs_role'
     or v_permissions ? 'can_view_competition'
     or v_permissions ? 'competition_participant'
     or v_permissions->>'keep' <> 'preserve'
     or v_pin_hash <> 'remove-hash' then
    raise exception 'Atomic member removal did not preserve unrelated teacher data and clear Student Affairs keys';
  end if;
  if exists(select 1 from public.student_affairs_permissions where principal_name='__atomic_remove_success__') then
    raise exception 'Student Affairs permission row remains after removal';
  end if;
  select permissions->>'supervisor_team_leader_name' into v_supervisor_link
    from public.teachers where name='__atomic_success_supervisor__';
  if v_supervisor_link is not null then raise exception 'Supervisor was not detached from the removed leader'; end if;
  select permissions->>'supervisor_team_leader_name' into v_other_link
    from public.teachers where name='__atomic_other_supervisor__';
  if v_other_link <> 'Other Leader' then raise exception 'An unrelated supervisor assignment was changed'; end if;
  select count(*) into v_sessions from public.student_affairs_sessions where principal_name='__atomic_remove_success__';
  if v_sessions <> 0 then raise exception 'Student Affairs sessions remain after member removal'; end if;
end $$;

reset role;
rollback;
