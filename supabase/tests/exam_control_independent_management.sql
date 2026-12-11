-- Local-only integration test for the independent Final Exams management controls.
-- Run after the four isolated exam-control migrations in a disposable PostgreSQL database.
-- Never run this script against hosted/production data.

do $$
declare
  v_signature text;
  v_signatures text[] := array[
    'public.exam_control_get_control_settings()',
    'public.exam_control_fetch_state()',
    'public.exam_control_save_state(bigint,jsonb,text)',
    'public.exam_control_set_frozen(boolean,text)',
    'public.exam_control_reset_schedule(text)',
    'public.exam_control_reset_observers(text)'
  ];
  v_table text;
  v_tables text[] := array[
    'exam_control.state',
    'exam_control.control_settings',
    'exam_control.audit_events'
  ];
begin
  foreach v_signature in array v_signatures loop
    if has_function_privilege('anon', v_signature, 'EXECUTE')
       or has_function_privilege('authenticated', v_signature, 'EXECUTE') then
      raise exception 'Browser role can execute private Exam Control RPC %', v_signature;
    end if;
    if not has_function_privilege('service_role', v_signature, 'EXECUTE') then
      raise exception 'service_role is missing Exam Control RPC %', v_signature;
    end if;
  end loop;

  foreach v_table in array v_tables loop
    if not (select c.relrowsecurity from pg_class c where c.oid = to_regclass(v_table)) then
      raise exception 'RLS must remain enabled on %', v_table;
    end if;
    if has_table_privilege('anon', v_table, 'SELECT')
       or has_table_privilege('anon', v_table, 'INSERT')
       or has_table_privilege('anon', v_table, 'UPDATE')
       or has_table_privilege('anon', v_table, 'DELETE')
       or has_table_privilege('authenticated', v_table, 'SELECT')
       or has_table_privilege('authenticated', v_table, 'INSERT')
       or has_table_privilege('authenticated', v_table, 'UPDATE')
       or has_table_privilege('authenticated', v_table, 'DELETE') then
      raise exception 'Browser role has direct table access to %', v_table;
    end if;
  end loop;

  if has_schema_privilege('anon', 'exam_control', 'USAGE')
     or has_schema_privilege('authenticated', 'exam_control', 'USAGE') then
    raise exception 'Exam Control private schema is exposed to browser roles';
  end if;
end;
$$;

set role service_role;

do $$
declare
  v_payload jsonb := jsonb_build_object(
    'schemaVersion', 6,
    'examSchedule', jsonb_build_array(jsonb_build_object(
      'id', 'exam-reset-test-1',
      'stageId', 'grade9',
      'grade', 'تاسع',
      'subject', 'رياضيات',
      'date', '2026/12/01',
      'start', '07:00',
      'end', '08:00',
      'startMin', 420,
      'endMin', 480
    )),
    'examStages', jsonb_build_array(jsonb_build_object(
      'id', 'grade9',
      'label', 'تاسع',
      'sections', 1,
      'committeeNumbers', jsonb_build_array(1)
    )),
    'g11Selection', jsonb_build_object('g11_1', jsonb_build_array(1)),
    'g11CommitteeSubjects', jsonb_build_object('committee-1', 'مهارات حياتية'),
    'g11ClassSettings', jsonb_build_object('g11_1', jsonb_build_object('sections', 1)),
    'teachers', jsonb_build_object(
      'omani', jsonb_build_array(jsonb_build_object('id', 'exam-teacher-1', 'name', 'معلم اختبار اصطناعي')),
      'expat', '[]'::jsonb
    ),
    'assignments', jsonb_build_array(jsonb_build_object(
      'uid', 'committee-1',
      'inv1Id', 'exam-teacher-1',
      'inv2Id', null
    )),
    'lockedCommittees', jsonb_build_object('committee-1', true),
    'standbyManualByPeriod', jsonb_build_object('grade9-period1', jsonb_build_array('exam-teacher-1')),
    'distributionDirty', true,
    'distributionVersion', 5,
    'lastDistributedAt', '2026-11-30T07:00:00Z'
  );
  v_settings jsonb;
  v_result jsonb;
  v_fetched jsonb;
  v_before_revision bigint;
  v_after_revision bigint;
  v_before_audit bigint;
  v_after_audit bigint;
begin
  -- Reinitialize only the dedicated singleton test rows.
  insert into exam_control.control_settings(id, is_frozen, updated_by)
  values (1, false, 'local-test')
  on conflict (id) do update
    set is_frozen = false, updated_by = 'local-test', updated_at = now();

  insert into exam_control.state(id, payload, revision, updated_by, updated_at)
  values (1, v_payload, 7, 'local-test', now())
  on conflict (id) do update
    set payload = excluded.payload,
        revision = excluded.revision,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;

  select public.exam_control_get_control_settings() into v_settings;
  if coalesce((v_settings ->> 'is_frozen')::boolean, true) then
    raise exception 'Fresh module must start unfrozen';
  end if;

  select revision into v_before_revision from exam_control.state where id = 1;
  select count(*) into v_before_audit from exam_control.audit_events;

  -- Freeze must block reads, state saves, and both destructive reset actions.
  v_result := public.exam_control_set_frozen(true, 'local-test');
  if v_result ->> 'ok' <> 'true' or v_result ->> 'is_frozen' <> 'true' then
    raise exception 'Unable to freeze the isolated module: %', v_result;
  end if;

  v_fetched := public.exam_control_fetch_state();
  if v_fetched ->> 'is_frozen' <> 'true' then
    raise exception 'Frozen state fetch did not fail closed: %', v_fetched;
  end if;

  v_result := public.exam_control_save_state(v_before_revision, v_payload, 'local-test');
  if v_result ->> 'frozen' <> 'true' then
    raise exception 'Frozen module accepted a state save: %', v_result;
  end if;

  v_result := public.exam_control_reset_schedule('local-test');
  if v_result ->> 'frozen' <> 'true' then
    raise exception 'Frozen module accepted schedule reset: %', v_result;
  end if;

  v_result := public.exam_control_reset_observers('local-test');
  if v_result ->> 'frozen' <> 'true' then
    raise exception 'Frozen module accepted observer reset: %', v_result;
  end if;

  select revision into v_after_revision from exam_control.state where id = 1;
  if v_after_revision <> v_before_revision then
    raise exception 'A blocked operation changed state revision while frozen';
  end if;

  -- Unfreeze is a separate administrative action; the test role represents the trusted server.
  v_result := public.exam_control_set_frozen(false, 'local-test');
  if v_result ->> 'ok' <> 'true' or v_result ->> 'is_frozen' <> 'false' then
    raise exception 'Unable to unfreeze the isolated module: %', v_result;
  end if;

  -- Schedule reset clears every grade's timetable-specific data, committees,
  -- assignments and locks, but preserves the Exam Control observer roster and stage definitions.
  v_result := public.exam_control_reset_schedule('local-test');
  if v_result ->> 'ok' <> 'true' or v_result ->> 'changed' <> 'true' then
    raise exception 'Schedule reset failed: %', v_result;
  end if;

  select payload, revision into v_fetched, v_after_revision
    from exam_control.state where id = 1;
  if jsonb_array_length(v_fetched -> 'examSchedule') <> 0
     or v_fetched -> 'g11Selection' <> '{}'::jsonb
     or v_fetched -> 'g11CommitteeSubjects' <> '{}'::jsonb
     or v_fetched -> 'g11ClassSettings' <> '{}'::jsonb
     or v_fetched -> 'assignments' <> 'null'::jsonb
     or v_fetched -> 'lockedCommittees' <> '{}'::jsonb
     or v_fetched -> 'standbyManualByPeriod' <> '{}'::jsonb then
    raise exception 'Schedule reset left timetable or assignment data behind: %', v_fetched;
  end if;
  if jsonb_array_length(v_fetched #> '{teachers,omani}') <> 1
     or jsonb_array_length(v_fetched #> '{teachers,expat}') <> 0
     or jsonb_array_length(v_fetched -> 'examStages') <> 1 then
    raise exception 'Schedule reset unexpectedly removed the observer roster or stage definitions';
  end if;
  if v_after_revision <> v_before_revision + 1 then
    raise exception 'Schedule reset must increment the revision exactly once';
  end if;

  -- Re-seed timetable-only data, then verify observer reset leaves it intact.
  update exam_control.state
     set payload = payload || jsonb_build_object(
       'examSchedule', v_payload -> 'examSchedule',
       'assignments', v_payload -> 'assignments',
       'lockedCommittees', v_payload -> 'lockedCommittees',
       'standbyManualByPeriod', v_payload -> 'standbyManualByPeriod'
     ),
     revision = revision + 1,
     updated_by = 'local-test',
     updated_at = now()
   where id = 1;

  select revision into v_before_revision from exam_control.state where id = 1;
  v_result := public.exam_control_reset_observers('local-test');
  if v_result ->> 'ok' <> 'true' or v_result ->> 'changed' <> 'true' then
    raise exception 'Observer reset failed: %', v_result;
  end if;

  select payload, revision into v_fetched, v_after_revision
    from exam_control.state where id = 1;
  if jsonb_array_length(v_fetched #> '{teachers,omani}') <> 0
     or jsonb_array_length(v_fetched #> '{teachers,expat}') <> 0
     or v_fetched -> 'assignments' <> 'null'::jsonb
     or v_fetched -> 'lockedCommittees' <> '{}'::jsonb
     or v_fetched -> 'standbyManualByPeriod' <> '{}'::jsonb then
    raise exception 'Observer reset failed to clear isolated observer data: %', v_fetched;
  end if;
  if jsonb_array_length(v_fetched -> 'examSchedule') <> 1
     or jsonb_array_length(v_fetched -> 'examStages') <> 1 then
    raise exception 'Observer reset unexpectedly changed the exam schedule or stage definitions';
  end if;
  if v_after_revision <> v_before_revision + 1 then
    raise exception 'Observer reset must increment the revision exactly once';
  end if;

  select count(*) into v_after_audit from exam_control.audit_events;
  if v_after_audit < v_before_audit + 4 then
    raise exception 'Expected audit records for freeze, unfreeze and both reset operations';
  end if;

  -- The final test row remains isolated in exam_control; no public school table is referenced.
end;
$$;

reset role;

-- Confirm the updated audit constraint accepts each new administrative event.
do $$
declare
  v_count integer;
begin
  select count(*) into v_count
    from exam_control.audit_events
   where event_type in ('section_freeze_changed', 'exam_schedule_reset', 'exam_observers_reset');
  if v_count < 4 then
    raise exception 'Expected freeze and reset audit records; found %', v_count;
  end if;
end;
$$;
