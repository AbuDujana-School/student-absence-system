-- Run only against the disposable PostgreSQL database prepared by CI.
begin;

do $$
begin
  if has_function_privilege('anon', 'public.app_update_general_admin_pin(text,text,text,text,text,boolean)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.app_update_general_admin_pin(text,text,text,text,text,boolean)', 'EXECUTE') then
    raise exception 'Browser roles must not execute the administrator PIN rotation RPC';
  end if;
  if not has_function_privilege('service_role', 'public.app_update_general_admin_pin(text,text,text,text,text,boolean)', 'EXECUTE') then
    raise exception 'service_role must execute the administrator PIN rotation RPC';
  end if;
end
$$;

insert into public.school_settings(key, value)
values
  ('admin_pin', '{"hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","salt":"bbbbbbbbbbbbbbbb"}'::jsonb),
  ('duty_module', '{"enabled":true}'::jsonb)
on conflict (key) do update set value = excluded.value;

insert into public.app_sessions(token_hash, principal_type, principal_name, expires_at)
values
  (repeat('c',64), 'admin', 'مدير النظام العام', now() + interval '1 hour'),
  (repeat('d',64), 'admin', 'مدير النظام العام', now() + interval '1 hour'),
  (repeat('e',64), 'admin', 'مدير النظام العام', now() - interval '1 minute'),
  (repeat('f',64), 'admin', 'Additional Admin', now() + interval '1 hour'),
  (repeat('g',64), 'teacher', 'Teacher A', now() + interval '1 hour');

insert into public.student_affairs_sessions(token_hash, principal_type, principal_name, expires_at, app_session_hash)
values
  (repeat('i',64), 'admin', 'مدير النظام العام', now() + interval '1 hour', repeat('c',64)),
  (repeat('j',64), 'admin', 'مدير النظام العام', now() + interval '1 hour', repeat('d',64)),
  (repeat('k',64), 'admin', 'مدير النظام العام', now() + interval '1 hour', null),
  (repeat('l',64), 'admin', 'Additional Admin', now() + interval '1 hour', repeat('f',64)),
  (repeat('m',64), 'teacher', 'Teacher A', now() + interval '1 hour', repeat('g',64));

set local role service_role;

do $$
declare
  v_result jsonb;
  v_pin jsonb;
  v_count integer;
  v_expected_pin_hash text;
  v_expected_pin_salt text;
begin
  -- Read and assert the exact seeded verifier, mirroring the Edge Function snapshot.
  select value->>'hash', value->>'salt'
    into v_expected_pin_hash, v_expected_pin_salt
    from public.school_settings
   where key='admin_pin';
  if v_expected_pin_hash is distinct from repeat('a',64)
     or v_expected_pin_salt is distinct from repeat('b',16) then
    raise exception 'Initial admin PIN test fixture did not persist the expected verifier: hash length %, salt length %',
      length(v_expected_pin_hash), length(v_expected_pin_salt);
  end if;

  -- Real PIN rotation: verifier update and unrelated-session revocation are atomic.
  v_result := public.app_update_general_admin_pin(
    repeat('1',64), repeat('2',16), repeat('c',64),
    v_expected_pin_hash, v_expected_pin_salt, true
  );
  if v_result->>'ok' <> 'true'
     or (v_result->>'revoked_other_sessions')::integer <> 2
     or (v_result->>'revoked_other_student_affairs_sessions')::integer <> 2
     or v_result->>'kept_current_session' <> 'true' then
    raise exception 'PIN update did not report the expected session handling: %', v_result;
  end if;

  select value into v_pin from public.school_settings where key='admin_pin';
  if v_pin <> jsonb_build_object('hash', repeat('1',64), 'salt', repeat('2',16)) then
    raise exception 'Administrator PIN verifier was not updated exactly';
  end if;
  if not exists (select 1 from public.app_sessions where token_hash=repeat('c',64)) then
    raise exception 'The initiating administrator session was not preserved';
  end if;
  if not exists (select 1 from public.student_affairs_sessions
                 where token_hash=repeat('i',64) and app_session_hash=repeat('c',64)) then
    raise exception 'The active administrator Student Affairs bridge was not preserved';
  end if;
  if exists (select 1 from public.student_affairs_sessions
             where token_hash=repeat('j',64) or token_hash=repeat('k',64)) then
    raise exception 'Other or legacy standalone administrator Student Affairs sessions were not revoked';
  end if;
  if exists (select 1 from public.app_sessions where token_hash=repeat('d',64)
             or token_hash=repeat('e',64)) then
    raise exception 'Other general administrator sessions were not revoked';
  end if;
  if not exists (select 1 from public.app_sessions where token_hash=repeat('f',64)
                 and principal_name='Additional Admin')
     or not exists (select 1 from public.app_sessions where token_hash=repeat('g',64)
                    and principal_name='Teacher A') then
    raise exception 'PIN rotation changed a non-general-admin session';
  end if;
  if not exists (select 1 from public.student_affairs_sessions where token_hash=repeat('l',64))
     or not exists (select 1 from public.student_affairs_sessions where token_hash=repeat('m',64)) then
    raise exception 'PIN rotation changed another principal Student Affairs session';
  end if;
  select count(*) into v_count from public.school_settings
   where key='duty_module' and value='{"enabled":true}'::jsonb;
  if v_count <> 1 then raise exception 'Unrelated school settings were changed'; end if;

  -- Non-destructive migration rehash of the same PIN must not revoke sessions.
  insert into public.app_sessions(token_hash, principal_type, principal_name, expires_at)
  values (repeat('h',64), 'admin', 'مدير النظام العام', now() + interval '1 hour');
  insert into public.student_affairs_sessions(token_hash, principal_type, principal_name, expires_at, app_session_hash)
  values (repeat('n',64), 'admin', 'مدير النظام العام', now() + interval '1 hour', repeat('h',64));
  v_result := public.app_update_general_admin_pin(
    repeat('3',64), repeat('4',16), repeat('c',64), repeat('1',64), repeat('2',16), false
  );
  if (v_result->>'revoked_other_sessions')::integer <> 0
     or (v_result->>'revoked_other_student_affairs_sessions')::integer <> 0
     or not exists (select 1 from public.app_sessions where token_hash=repeat('h',64))
     or not exists (select 1 from public.student_affairs_sessions where token_hash=repeat('n',64)) then
    raise exception 'Non-destructive migration rehash unexpectedly revoked sessions';
  end if;
  select value into v_pin from public.school_settings where key='admin_pin';
  if v_pin <> jsonb_build_object('hash', repeat('3',64), 'salt', repeat('4',16)) then
    raise exception 'Migration rehash did not update the expected verifier';
  end if;

  -- A second request that checked the old verifier before the first rotation
  -- must fail compare-and-swap, even while its initiating session remains active.
  begin
    perform public.app_update_general_admin_pin(
      repeat('5',64), repeat('6',16), repeat('c',64), repeat('a',64), repeat('b',16), true
    );
    raise exception 'A stale verified PIN snapshot unexpectedly overwrote a newer PIN';
  exception when serialization_failure then
    null;
  end;
  select value into v_pin from public.school_settings where key='admin_pin';
  if v_pin <> jsonb_build_object('hash', repeat('3',64), 'salt', repeat('4',16)) then
    raise exception 'A stale concurrent PIN update changed the current verifier';
  end if;

  -- A missing initiating session cannot change the PIN even with a current verifier snapshot.
  begin
    perform public.app_update_general_admin_pin(
      repeat('5',64), repeat('6',16), repeat('9',64), repeat('3',64), repeat('4',16), true
    );
    raise exception 'A missing initiating session unexpectedly changed the PIN';
  exception when insufficient_privilege then
    null;
  end;
  select value into v_pin from public.school_settings where key='admin_pin';
  if v_pin <> jsonb_build_object('hash', repeat('3',64), 'salt', repeat('4',16)) then
    raise exception 'A missing session changed the current verifier';
  end if;
end
$$;

reset role;
rollback;
