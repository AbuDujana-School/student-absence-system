-- Local-only integration test for the exam-control atomic audit RPCs.
-- Run after a clean local "supabase db reset"; never target a hosted database.

create or replace function public.exam_control_test_reject_audit()
returns trigger
language plpgsql
as $$
begin
  if new.actor_name = 'force_audit_failure' then
    raise exception 'forced audit failure for atomicity test';
  end if;
  return new;
end;
$$;

truncate table exam_control.audit_events, exam_control.teacher_access, exam_control.state restart identity;

drop trigger if exists exam_control_test_reject_audit on exam_control.audit_events;
create trigger exam_control_test_reject_audit
before insert on exam_control.audit_events
for each row execute function public.exam_control_test_reject_audit();

set role service_role;

do $$
declare
  v_payload jsonb := jsonb_build_object(
    'schemaVersion', 5,
    'teachers', jsonb_build_object('omani', '[]'::jsonb, 'expat', '[]'::jsonb),
    'assignments', '[]'::jsonb
  );
  v_result jsonb;
  v_count bigint;
  v_revision bigint;
  v_failed boolean;
  v_can_view boolean;
begin
  select count(*) into v_count from exam_control.audit_events;
  if v_count <> 0 then
    raise exception 'Expected an empty audit table in the fresh local database; found % rows', v_count;
  end if;

  -- A successful state write and its audit event must commit together.
  v_result := public.exam_control_save_state(0, v_payload, 'test-admin');
  if v_result ->> 'ok' <> 'true' or (v_result ->> 'revision')::bigint <> 1 then
    raise exception 'Initial state save failed: %', v_result;
  end if;
  select count(*) into v_count from exam_control.audit_events where event_type = 'state_saved';
  if v_count <> 1 then
    raise exception 'Expected exactly one state_saved event, found %', v_count;
  end if;

  -- Optimistic revision conflicts must not create audit records.
  v_result := public.exam_control_save_state(0, v_payload, 'test-admin');
  if v_result ->> 'conflict' <> 'true' then
    raise exception 'Expected an optimistic revision conflict: %', v_result;
  end if;
  select count(*) into v_count from exam_control.audit_events where event_type = 'state_saved';
  if v_count <> 1 then
    raise exception 'Revision conflict unexpectedly wrote an audit event';
  end if;

  -- An audit insert failure must roll back the state update.
  v_failed := false;
  begin
    perform public.exam_control_save_state(1, v_payload || jsonb_build_object('marker', 'must-rollback'), 'force_audit_failure');
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Expected state save to fail when its audit insert is rejected';
  end if;
  select revision into v_revision from exam_control.state where id = 1;
  if v_revision <> 1 then
    raise exception 'State write was not rolled back; revision is %', v_revision;
  end if;
  select count(*) into v_count from exam_control.audit_events where event_type = 'state_saved';
  if v_count <> 1 then
    raise exception 'Failed state save changed the audit event count';
  end if;

  -- A successful access update and its audit event must commit together.
  v_result := public.exam_control_set_teacher_access('Atomic Test Teacher', true, false, 'test-admin');
  if v_result ->> 'ok' <> 'true' then
    raise exception 'Teacher access update failed: %', v_result;
  end if;
  select count(*) into v_count from exam_control.audit_events where event_type = 'teacher_access_updated';
  if v_count <> 1 then
    raise exception 'Expected exactly one teacher_access_updated event, found %', v_count;
  end if;

  -- If auditing a revoke fails, the deleted access row must be restored.
  v_failed := false;
  begin
    perform public.exam_control_set_teacher_access('Atomic Test Teacher', false, false, 'force_audit_failure');
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Expected teacher access update to fail when its audit insert is rejected';
  end if;
  select can_view into v_can_view
    from exam_control.teacher_access
   where principal_name = 'Atomic Test Teacher';
  if v_can_view is distinct from true then
    raise exception 'Teacher access deletion was not rolled back';
  end if;
  select count(*) into v_count from exam_control.audit_events where event_type = 'teacher_access_updated';
  if v_count <> 1 then
    raise exception 'Failed teacher access update changed the audit event count';
  end if;
end;
$$;

reset role;

-- Verify the complete RPC and storage boundary remains private.
do $$
declare
  v_signature text;
  v_security_definer boolean;
  v_signatures text[] := array[
    'public.exam_control_fetch_state()',
    'public.exam_control_get_teacher_access(text)',
    'public.exam_control_save_state(bigint,jsonb,text)',
    'public.exam_control_set_teacher_access(text,boolean,boolean,text)',
    'public.exam_control_log_event(text,text,text,bigint,jsonb)'
  ];
  v_table text;
  v_tables text[] := array[
    'exam_control.state',
    'exam_control.teacher_access',
    'exam_control.audit_events'
  ];
begin
  -- Neither browser role may execute any RPC, and only service_role may.
  foreach v_signature in array v_signatures loop
    if has_function_privilege('anon', v_signature, 'EXECUTE')
       or has_function_privilege('authenticated', v_signature, 'EXECUTE') then
      raise exception 'An untrusted role can execute private exam-control RPC %', v_signature;
    end if;
    if not has_function_privilege('service_role', v_signature, 'EXECUTE') then
      raise exception 'service_role is missing required exam-control RPC access for %', v_signature;
    end if;

    select p.prosecdef into v_security_definer
      from pg_proc p
     where p.oid = to_regprocedure(v_signature);
    if v_security_definer is distinct from false then
      raise exception 'Exam-control RPC % must remain SECURITY INVOKER', v_signature;
    end if;
  end loop;

  if has_schema_privilege('anon', 'exam_control', 'USAGE')
     or has_schema_privilege('authenticated', 'exam_control', 'USAGE') then
    raise exception 'An untrusted role can use the private exam_control schema';
  end if;
  if not has_schema_privilege('service_role', 'exam_control', 'USAGE') then
    raise exception 'service_role is missing exam_control schema usage';
  end if;

  -- Direct table and sequence access must remain blocked for browser roles.
  foreach v_table in array v_tables loop
    if has_table_privilege('anon', v_table, 'SELECT')
       or has_table_privilege('anon', v_table, 'INSERT')
       or has_table_privilege('anon', v_table, 'UPDATE')
       or has_table_privilege('anon', v_table, 'DELETE')
       or has_table_privilege('authenticated', v_table, 'SELECT')
       or has_table_privilege('authenticated', v_table, 'INSERT')
       or has_table_privilege('authenticated', v_table, 'UPDATE')
       or has_table_privilege('authenticated', v_table, 'DELETE') then
      raise exception 'An untrusted role has direct privileges on %', v_table;
    end if;
    if not (select c.relrowsecurity from pg_class c where c.oid = to_regclass(v_table)) then
      raise exception 'Row-level security is not enabled on %', v_table;
    end if;
  end loop;

  if has_sequence_privilege('anon', 'exam_control.audit_events_id_seq', 'USAGE')
     or has_sequence_privilege('authenticated', 'exam_control.audit_events_id_seq', 'USAGE') then
    raise exception 'An untrusted role can use the exam-control audit sequence';
  end if;
end;
$$;

drop trigger exam_control_test_reject_audit on exam_control.audit_events;
drop function public.exam_control_test_reject_audit();
