-- Run only against the disposable PostgreSQL fixture prepared by security-hardening-tests.yml.
-- A NULL role is a supported legacy representation of an ordinary teacher account.
begin;

do $$
begin
  if has_function_privilege('anon', 'public.admin_manage_beneficiary(text,text,text,jsonb,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.admin_manage_beneficiary(text,text,text,jsonb,text,text)', 'EXECUTE') then
    raise exception 'Browser roles must not execute beneficiary administration';
  end if;
  if not has_function_privilege('service_role', 'public.admin_manage_beneficiary(text,text,text,jsonb,text,text)', 'EXECUTE') then
    raise exception 'service_role must execute beneficiary administration';
  end if;
  if has_function_privilege('anon', 'public.admin_update_beneficiary_if_unchanged(text,text,jsonb,jsonb,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.admin_update_beneficiary_if_unchanged(text,text,jsonb,jsonb,text,text)', 'EXECUTE') then
    raise exception 'Browser roles must not execute compare-and-swap beneficiary updates';
  end if;
  if not has_function_privilege('service_role', 'public.admin_update_beneficiary_if_unchanged(text,text,jsonb,jsonb,text,text)', 'EXECUTE') then
    raise exception 'service_role must execute compare-and-swap beneficiary updates';
  end if;
end
$$;

insert into public.teachers(name, role, pin_hash, pin_salt, permissions)
values
  (
    'Legacy Update Teacher', null, repeat('a',64), repeat('b',16),
    jsonb_build_object(
      'attendance', true,
      'behavior', false,
      'reserve', true,
      'duty', true,
      'dutyManagement', true,
      'schoolwideReserveArchive', true,
      'reportDutyTeacherLateness', true,
      'admin', true,
      'additionalAdmin', true,
      'mustChangePin', true,
      'studentAffairs', true,
      'can_view_competition', true,
      'competition_participant', true,
      'competition_team_name', 'Legacy Science',
      'competition_team_classes', jsonb_build_array('5/1','6/1'),
      'student_affairs_role', 'team_leader',
      'student_affairs_team_name', 'Science',
      'supervisor_team_leader_name', 'Leader A'
    )
  ),
  (
    'Legacy Delete Teacher', null, repeat('c',64), repeat('d',16),
    jsonb_build_object('attendance', true, 'behavior', false)
  ),
  (
    'Modern Teacher', 'teacher', repeat('e',64), repeat('f',16),
    jsonb_build_object('attendance', true)
  ),
  (
    'Custom Account', 'custom', repeat('1',64), repeat('2',16),
    jsonb_build_object('reports', true)
  );

insert into public.student_affairs_credentials(principal_type, principal_name)
values ('teacher','Legacy Delete Teacher');

insert into public.student_affairs_permissions(principal_type, principal_name, allowed_classes, can_read_attendance)
values
  ('teacher','Legacy Update Teacher', ARRAY['5/1'], true),
  ('teacher','Legacy Delete Teacher', ARRAY['6/1'], true);

insert into public.app_sessions(token_hash, principal_type, principal_name, expires_at)
values
  (repeat('3',64), 'teacher', 'Legacy Update Teacher', now() + interval '1 hour'),
  (repeat('4',64), 'teacher', 'Legacy Delete Teacher', now() + interval '1 hour'),
  (repeat('5',64), 'teacher', 'Modern Teacher', now() + interval '1 hour'),
  (repeat('6',64), 'custom', 'Custom Account', now() + interval '1 hour'),
  (repeat('a',64), 'admin', 'Legacy Update Teacher', now() + interval '1 hour'),
  (repeat('b',64), 'admin', 'Legacy Delete Teacher', now() + interval '1 hour'),
  (repeat('c',64), 'admin', 'مدير النظام العام', now() + interval '1 hour');

insert into public.student_affairs_sessions(token_hash, principal_type, principal_name, expires_at, app_session_hash)
values
  (repeat('7',64), 'teacher', 'Legacy Update Teacher', now() + interval '1 hour', repeat('3',64)),
  (repeat('8',64), 'teacher', 'Legacy Delete Teacher', now() + interval '1 hour', repeat('4',64)),
  (repeat('9',64), 'teacher', 'Modern Teacher', now() + interval '1 hour', repeat('5',64)),
  (repeat('a',64), 'admin', 'Legacy Update Teacher', now() + interval '1 hour', repeat('a',64)),
  (repeat('b',64), 'admin', 'Legacy Delete Teacher', now() + interval '1 hour', repeat('b',64)),
  (repeat('c',64), 'admin', 'مدير النظام العام', now() + interval '1 hour', repeat('c',64));

set local role service_role;

do $$
declare
  v_result jsonb;
  v_teacher public.teachers%rowtype;
  v_expected_permissions jsonb;
begin
  -- Updating a legacy row must work without converting role=NULL into role='teacher'.
  select permissions into v_expected_permissions
    from public.teachers
   where name = 'Legacy Update Teacher';

  v_result := public.admin_update_beneficiary_if_unchanged(
    'Legacy Update Teacher',
    'teacher',
    v_expected_permissions,
    jsonb_build_object(
      'attendance', false,
      'behavior', true,
      'admin', true,
      'additionalAdmin', true,
      'mustChangePin', false,
      'studentAffairs', false,
      'can_view_competition', false,
      'competition_participant', false,
      'competition_team_name', 'Overwritten',
      'competition_team_classes', jsonb_build_array('9/1'),
      'student_affairs_role', 'ordinary',
      'student_affairs_team_name', 'Overwritten',
      'supervisor_team_leader_name', 'Overwritten'
    ),
    repeat('9',64),
    repeat('8',16)
  );

  if v_result->>'ok' <> 'true' or v_result->>'pin_rotated' <> 'true' then
    raise exception 'Legacy teacher PIN update was not confirmed: %', v_result;
  end if;

  select * into v_teacher
    from public.teachers
   where name = 'Legacy Update Teacher';

  if not found then
    raise exception 'Legacy teacher row was unexpectedly removed';
  end if;
  if v_teacher.role is not null then
    raise exception 'Legacy teacher role was rewritten instead of being preserved';
  end if;
  if v_teacher.pin_hash <> repeat('9',64) or v_teacher.pin_salt <> repeat('8',16) then
    raise exception 'The target legacy teacher PIN verifier was not updated';
  end if;
  if v_teacher.permissions->>'attendance' <> 'false'
     or v_teacher.permissions->>'behavior' <> 'true'
     or v_teacher.permissions->>'mustChangePin' <> 'false' then
    raise exception 'The requested ordinary teacher permission fields were not updated';
  end if;
  if v_teacher.permissions->>'reserve' <> 'true'
     or v_teacher.permissions->>'duty' <> 'true'
     or v_teacher.permissions->>'dutyManagement' <> 'true'
     or v_teacher.permissions->>'schoolwideReserveArchive' <> 'true'
     or v_teacher.permissions->>'reportDutyTeacherLateness' <> 'true' then
    raise exception 'Omitted reserve, duty, archive or reporting permissions were lost';
  end if;
  if v_teacher.permissions->>'studentAffairs' <> 'true'
     or v_teacher.permissions->>'can_view_competition' <> 'true'
     or v_teacher.permissions->>'competition_participant' <> 'true'
     or v_teacher.permissions->>'competition_team_name' <> 'Legacy Science'
     or v_teacher.permissions->'competition_team_classes' <> jsonb_build_array('5/1','6/1')
     or v_teacher.permissions->>'student_affairs_role' <> 'team_leader'
     or v_teacher.permissions->>'student_affairs_team_name' <> 'Science'
     or v_teacher.permissions->>'supervisor_team_leader_name' <> 'Leader A' then
    raise exception 'Student Affairs-owned teacher permissions were not preserved';
  end if;

  if exists (select 1 from public.app_sessions where principal_name='Legacy Update Teacher' and principal_type in ('teacher','admin'))
     or exists (select 1 from public.student_affairs_sessions where principal_name='Legacy Update Teacher' and principal_type in ('teacher','admin')) then
    raise exception 'PIN rotation did not revoke both teacher and Additional Admin sessions for the exact account';
  end if;
  if not exists (select 1 from public.student_affairs_permissions
                 where principal_type='teacher' and principal_name='Legacy Update Teacher') then
    raise exception 'The teacher Student Affairs permissions row was unexpectedly removed';
  end if;

  -- A second editor with the old snapshot must not overwrite newer duty/reserve
  -- or other permission changes after the first transaction has committed.
  begin
    perform public.admin_update_beneficiary_if_unchanged(
      'Legacy Update Teacher',
      'teacher',
      v_expected_permissions,
      jsonb_build_object('attendance', true, 'reserve', false),
      null,
      null
    );
    raise exception 'A stale beneficiary permission snapshot was accepted';
  exception
    when serialization_failure then
      null;
  end;

  select * into v_teacher
    from public.teachers
   where name = 'Legacy Update Teacher';
  if v_teacher.permissions->>'attendance' <> 'false' then
    raise exception 'A stale permission update overwrote the latest teacher settings';
  end if;

  -- Deletion uses the same legacy-role match but remains limited to that account.
  v_result := public.admin_manage_beneficiary(
    'delete', 'Legacy Delete Teacher', 'teacher', null, null, null
  );
  if v_result->>'ok' <> 'true' or v_result->>'action' <> 'deleted' then
    raise exception 'Legacy teacher deletion was not confirmed: %', v_result;
  end if;
  if exists (select 1 from public.teachers where name='Legacy Delete Teacher')
     or exists (select 1 from public.student_affairs_credentials
                where principal_type='teacher' and principal_name='Legacy Delete Teacher')
     or exists (select 1 from public.student_affairs_permissions
                where principal_type='teacher' and principal_name='Legacy Delete Teacher')
     or exists (select 1 from public.app_sessions
                where principal_type='teacher' and principal_name='Legacy Delete Teacher')
     or exists (select 1 from public.student_affairs_sessions
                where principal_name='Legacy Delete Teacher' and principal_type in ('teacher','admin'))
     or exists (select 1 from public.app_sessions
                where principal_name='Legacy Delete Teacher' and principal_type='admin') then
    raise exception 'Legacy teacher deletion left account-specific authentication records behind';
  end if;

  -- A modern teacher, a custom account and unrelated school history must remain intact.
  if not exists (select 1 from public.teachers where name='Modern Teacher' and role='teacher'
                 and pin_hash=repeat('e',64) and pin_salt=repeat('f',16))
     or not exists (select 1 from public.teachers where name='Custom Account' and role='custom'
                    and pin_hash=repeat('1',64) and pin_salt=repeat('2',16)) then
    raise exception 'Legacy teacher operation changed another account or credential';
  end if;
  if not exists (select 1 from public.app_sessions where token_hash=repeat('5',64))
     or not exists (select 1 from public.app_sessions where token_hash=repeat('6',64))
     or not exists (select 1 from public.student_affairs_sessions where token_hash=repeat('9',64))
     or not exists (select 1 from public.app_sessions where token_hash=repeat('c',64) and principal_type='admin' and principal_name='مدير النظام العام')
     or not exists (select 1 from public.student_affairs_sessions where token_hash=repeat('c',64) and principal_type='admin' and principal_name='مدير النظام العام') then
    raise exception 'Legacy teacher operation revoked an unrelated principal session';
  end if;
  if not exists (select 1 from public.duty_reports where id='__security_fixture_duty__') then
    raise exception 'Legacy teacher operation changed unrelated duty history';
  end if;
end
$$;

reset role;
rollback;
