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

truncate table exam_control.audit_events, exam_control.teacher_access, exam_control.state, exam_control.control_settings restart identity;
insert into exam_control.control_settings (id, is_frozen, updated_by)
values (1, false, 'test-setup');

drop trigger if exists exam_control_test_reject_audit on exam_control.audit_events;
create trigger exam_control_test_reject_audit
before insert on exam_control.audit_events
for each row execute function public.exam_control_test_reject_audit();

set role service_role;

do $$
declare
  v_payload jsonb := jsonb_build_object(
    'schemaVersion', 6,
    'examSchedule', jsonb_build_array(jsonb_build_object('id', 'exam-9', 'stageId', 'grade9', 'grade', 'تاسع', 'subject', 'رياضيات')),
    'examStages', jsonb_build_array(jsonb_build_object('id', 'grade9', 'label', 'تاسع')),
    'g11Selection', jsonb_build_object('exam-11', jsonb_build_array(1)),
    'g11CommitteeSubjects', jsonb_build_object('exam-11', jsonb_build_object('1', 'رياضيات')),
    'g11ClassSettings', jsonb_build_object('exam-11', jsonb_build_object('1', jsonb_build_object('status', 'single'))),
    'teachers', jsonb_build_object(
      'omani', jsonb_build_array(jsonb_build_object('id', 'teacher-1', 'name', 'Test Teacher')),
      'expat', '[]'::jsonb
    ),
    'assignments', jsonb_build_array(jsonb_build_object('uid', 'test-committee')),
    'lockedCommittees', jsonb_build_object('test-committee', true),
    'standbyManualByPeriod', jsonb_build_object('period-1', jsonb_build_array('teacher-1')),
    'distributionDirty', true,
    'distributionVersion', 1
  );
  v_result jsonb;
  v_count bigint;
  v_revision bigint;
  v_state jsonb;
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

  if not exists (
    select 1
      from exam_control.audit_events
     where event_type = 'state_saved'
       and revision = 1
       and details ->> 'schema_version' = '7'
  ) then
    raise exception 'The state_saved audit event must record schema version 7 and the committed revision';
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
  -- The isolated control switch is readable only through the service-role RPC.
  v_result := public.exam_control_get_control_settings();
  if v_result ->> 'is_frozen' <> 'false' then
    raise exception 'Expected the new exam-control module to start unfrozen: %', v_result;
  end if;

  -- Schedule reset removes every grade-specific schedule/selection/allocation field,
  -- but retains the isolated roster and stage definitions.
  v_result := public.exam_control_reset_schedule('test-admin');
  if v_result ->> 'ok' <> 'true' or v_result ->> 'changed' <> 'true' or
     (v_result ->> 'revision')::bigint <> 2 then
    raise exception 'Exam schedule reset failed: %', v_result;
  end if;
  v_result := public.exam_control_fetch_state();
  v_state := v_result -> 'payload';
  if jsonb_array_length(v_state -> 'examSchedule') <> 0 or
     v_state -> 'g11Selection' <> '{}'::jsonb or
     v_state -> 'g11CommitteeSubjects' <> '{}'::jsonb or
     v_state -> 'g11ClassSettings' <> '{}'::jsonb or
     v_state -> 'assignments' <> 'null'::jsonb or
     v_state -> 'lockedCommittees' <> '{}'::jsonb or
     v_state -> 'standbyManualByPeriod' <> '{}'::jsonb then
    raise exception 'Schedule reset did not clear all exam-only schedule and allocation data: %', v_state;
  end if;
  if jsonb_array_length(v_state #> '{teachers,omani}') <> 1 or
     jsonb_array_length(v_state -> 'examStages') <> 1 then
    raise exception 'Schedule reset unexpectedly removed the exam roster or stage setup: %', v_state;
  end if;

  -- Reinsert the test schedule, then reset the exam roster independently.
  v_result := public.exam_control_save_state(2, v_payload, 'test-admin');
  if v_result ->> 'ok' <> 'true' or (v_result ->> 'revision')::bigint <> 3 then
    raise exception 'Could not restore test exam data before observer reset: %', v_result;
  end if;
  v_result := public.exam_control_reset_observers('test-admin');
  if v_result ->> 'ok' <> 'true' or v_result ->> 'changed' <> 'true' or
     (v_result ->> 'revision')::bigint <> 4 then
    raise exception 'Observer reset failed: %', v_result;
  end if;
  v_result := public.exam_control_fetch_state();
  v_state := v_result -> 'payload';
  if jsonb_array_length(v_state #> '{teachers,omani}') <> 0 or
     jsonb_array_length(v_state #> '{teachers,expat}') <> 0 or
     v_state -> 'assignments' <> 'null'::jsonb or
     v_state -> 'lockedCommittees' <> '{}'::jsonb or
     v_state -> 'standbyManualByPeriod' <> '{}'::jsonb then
    raise exception 'Observer reset left exam roster or allocations behind: %', v_state;
  end if;
  if jsonb_array_length(v_state -> 'examSchedule') <> 1 or
     jsonb_array_length(v_state -> 'examStages') <> 1 then
    raise exception 'Observer reset unexpectedly changed the exam schedule: %', v_state;
  end if;

  -- A failed reset audit must roll back the revision and all payload mutations.
  v_result := public.exam_control_save_state(4, v_payload, 'test-admin');
  if v_result ->> 'ok' <> 'true' or (v_result ->> 'revision')::bigint <> 5 then
    raise exception 'Could not restore the test roster before reset rollback checks: %', v_result;
  end if;
  v_failed := false;
  begin
    perform public.exam_control_reset_schedule('force_audit_failure');
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Expected schedule reset to fail when its audit insert is rejected';
  end if;
  select revision, payload into v_revision, v_state from exam_control.state where id = 1;
  if v_revision <> 5 or jsonb_array_length(v_state -> 'examSchedule') <> 1 then
    raise exception 'Failed schedule reset was not rolled back atomically: revision %, payload %', v_revision, v_state;
  end if;

  v_failed := false;
  begin
    perform public.exam_control_reset_observers('force_audit_failure');
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Expected observer reset to fail when its audit insert is rejected';
  end if;
  select revision, payload into v_revision, v_state from exam_control.state where id = 1;
  if v_revision <> 5 or jsonb_array_length(v_state #> '{teachers,omani}') <> 1 then
    raise exception 'Failed observer reset was not rolled back atomically: revision %, payload %', v_revision, v_state;
  end if;

  -- A failed freeze audit must leave the module active.
  v_failed := false;
  begin
    perform public.exam_control_set_frozen(true, 'force_audit_failure');
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Expected freeze transition to fail when its audit insert is rejected';
  end if;
  v_result := public.exam_control_get_control_settings();
  if v_result ->> 'is_frozen' <> 'false' then
    raise exception 'Failed freeze transition left the module frozen: %', v_result;
  end if;

  -- A successful freeze blocks state reads, saves and both reset operations.
  v_result := public.exam_control_set_frozen(true, 'test-admin');
  if v_result ->> 'ok' <> 'true' or v_result ->> 'is_frozen' <> 'true' then
    raise exception 'Could not freeze the exam module: %', v_result;
  end if;
  v_result := public.exam_control_fetch_state();
  if v_result ->> 'is_frozen' <> 'true' or v_result ? 'payload' then
    raise exception 'Frozen state read must return only the frozen flag: %', v_result;
  end if;
  v_result := public.exam_control_save_state(5, v_payload, 'test-admin');
  if v_result ->> 'frozen' <> 'true' or v_result ->> 'ok' = 'true' then
    raise exception 'Frozen module accepted a state save: %', v_result;
  end if;
  v_result := public.exam_control_reset_schedule('test-admin');
  if v_result ->> 'frozen' <> 'true' or v_result ->> 'ok' = 'true' then
    raise exception 'Frozen module accepted a schedule reset: %', v_result;
  end if;
  v_result := public.exam_control_reset_observers('test-admin');
  if v_result ->> 'frozen' <> 'true' or v_result ->> 'ok' = 'true' then
    raise exception 'Frozen module accepted an observer reset: %', v_result;
  end if;
  select revision into v_revision from exam_control.state where id = 1;
  if v_revision <> 5 then
    raise exception 'Frozen actions changed the exam state revision: %', v_revision;
  end if;

  -- Only the general administrator's server action can unfreeze; the database
  -- state transition itself is recorded atomically with its audit event.
  v_result := public.exam_control_set_frozen(false, 'test-admin');
  if v_result ->> 'ok' <> 'true' or v_result ->> 'is_frozen' <> 'false' then
    raise exception 'Could not unfreeze the exam module: %', v_result;
  end if;
  v_result := public.exam_control_get_control_settings();
  if v_result ->> 'is_frozen' <> 'false' then
    raise exception 'Exam module remains frozen after reactivation: %', v_result;
  end if;
  select count(*) into v_count from exam_control.audit_events where event_type = 'section_freeze_changed';
  if v_count <> 2 then
    raise exception 'Expected exactly two successful freeze transition audit events, found %', v_count;
  end if;
  select count(*) into v_count from exam_control.audit_events where event_type = 'exam_schedule_reset';
  if v_count <> 1 then
    raise exception 'Expected one successful schedule reset audit event, found %', v_count;
  end if;
  select count(*) into v_count from exam_control.audit_events where event_type = 'exam_observers_reset';
  if v_count <> 1 then
    raise exception 'Expected one successful observer reset audit event, found %', v_count;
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
    'public.exam_control_log_event(text,text,text,bigint,jsonb)',
    'public.exam_control_get_control_settings()',
    'public.exam_control_set_frozen(boolean,text)',
    'public.exam_control_reset_schedule(text)',
    'public.exam_control_reset_observers(text)'
  ];
  v_table text;
  v_tables text[] := array[
    'exam_control.state',
    'exam_control.teacher_access',
    'exam_control.audit_events',
    'exam_control.control_settings'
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

  if not has_table_privilege('service_role', 'exam_control.control_settings', 'SELECT')
     or not has_table_privilege('service_role', 'exam_control.control_settings', 'INSERT')
     or not has_table_privilege('service_role', 'exam_control.control_settings', 'UPDATE') then
    raise exception 'service_role is missing the required private control_settings table privileges';
  end if;
  if has_table_privilege('service_role', 'exam_control.control_settings', 'DELETE') then
    raise exception 'service_role should not need direct DELETE access to control_settings';
  end if;

  if has_sequence_privilege('anon', 'exam_control.audit_events_id_seq', 'USAGE')
     or has_sequence_privilege('authenticated', 'exam_control.audit_events_id_seq', 'USAGE') then
    raise exception 'An untrusted role can use the exam-control audit sequence';
  end if;
end;
$$;

drop trigger exam_control_test_reject_audit on exam_control.audit_events;
drop function public.exam_control_test_reject_audit();
