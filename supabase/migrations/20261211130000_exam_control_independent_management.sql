-- Dedicated, transactional controls for the isolated Final Exams module.
-- All mutations are scoped to exam_control.state; school teachers, students,
-- attendance, behavior, PINs and credentials are deliberately untouched.

create table if not exists exam_control.control_settings (
  id smallint primary key default 1 check (id = 1),
  is_frozen boolean not null default false,
  updated_by text not null default 'system',
  updated_at timestamptz not null default now()
);

alter table exam_control.control_settings enable row level security;
revoke all on table exam_control.control_settings from public, anon, authenticated;
grant select, insert, update on table exam_control.control_settings to service_role;

insert into exam_control.control_settings (id, is_frozen, updated_by)
values (1, false, 'system')
on conflict (id) do nothing;

alter table exam_control.audit_events
  drop constraint if exists audit_events_event_type_check;
alter table exam_control.audit_events
  add constraint audit_events_event_type_check
  check (event_type in (
    'state_saved',
    'teacher_access_updated',
    'exam_schedule_reset',
    'exam_observers_reset',
    'section_freeze_changed'
  ));

create or replace function public.exam_control_set_frozen(
  p_is_frozen boolean,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_previous boolean;
  v_actor text := coalesce(nullif(btrim(p_actor), ''), 'unknown');
begin
  insert into exam_control.control_settings (id, is_frozen, updated_by)
  values (1, false, 'system')
  on conflict (id) do nothing;

  select s.is_frozen into v_previous
    from exam_control.control_settings as s
   where s.id = 1
   for update;

  if v_previous = coalesce(p_is_frozen, false) then
    return jsonb_build_object('ok', true, 'changed', false, 'is_frozen', v_previous);
  end if;

  update exam_control.control_settings
     set is_frozen = coalesce(p_is_frozen, false),
         updated_by = v_actor,
         updated_at = now()
   where id = 1;

  insert into exam_control.audit_events (event_type, actor_name, target_name, revision, details)
  values (
    'section_freeze_changed',
    v_actor,
    null,
    null,
    jsonb_build_object('is_frozen', coalesce(p_is_frozen, false), 'previous', v_previous)
  );

  return jsonb_build_object('ok', true, 'changed', true, 'is_frozen', coalesce(p_is_frozen, false));
end;
$$;

create or replace function public.exam_control_reset_schedule(p_actor text)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_revision bigint;
  v_next_revision bigint;
  v_payload jsonb;
  v_actor text := coalesce(nullif(btrim(p_actor), ''), 'unknown');
begin
  perform 1
    from exam_control.control_settings as s
   where s.id = 1 and s.is_frozen = false
   for share;
  if not found then
    return jsonb_build_object('ok', false, 'frozen', true);
  end if;

  select s.revision, s.payload
    into v_revision, v_payload
    from exam_control.state as s
   where s.id = 1
   for update;

  if not found then
    insert into exam_control.audit_events (event_type, actor_name, revision, details)
    values ('exam_schedule_reset', v_actor, null, jsonb_build_object('changed', false, 'reason', 'no_state'));
    return jsonb_build_object('ok', true, 'changed', false, 'revision', 0);
  end if;

  update exam_control.state
     set payload = v_payload || jsonb_build_object(
           'examSchedule', '[]'::jsonb,
           'g11Selection', '{}'::jsonb,
           'g11CommitteeSubjects', '{}'::jsonb,
           'g11ClassSettings', '{}'::jsonb,
           'assignments', 'null'::jsonb,
           'lockedCommittees', '{}'::jsonb,
           'standbyManualByPeriod', '{}'::jsonb,
           'distributionDirty', false,
           'distributionVersion', 0,
           'lastDistributedAt', 'null'::jsonb
         ),
         revision = v_revision + 1,
         updated_by = v_actor,
         updated_at = now()
   where id = 1
   returning revision into v_next_revision;

  insert into exam_control.audit_events (event_type, actor_name, revision, details)
  values (
    'exam_schedule_reset',
    v_actor,
    v_next_revision,
    jsonb_build_object(
      'cleared', jsonb_build_array('examSchedule', 'g11Selection', 'g11CommitteeSubjects', 'g11ClassSettings', 'assignments', 'lockedCommittees', 'standbyManualByPeriod'),
      'preserved', jsonb_build_array('teachers', 'examStages')
    )
  );

  return jsonb_build_object('ok', true, 'changed', true, 'revision', v_next_revision);
end;
$$;

create or replace function public.exam_control_reset_observers(p_actor text)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_revision bigint;
  v_next_revision bigint;
  v_payload jsonb;
  v_actor text := coalesce(nullif(btrim(p_actor), ''), 'unknown');
begin
  perform 1
    from exam_control.control_settings as s
   where s.id = 1 and s.is_frozen = false
   for share;
  if not found then
    return jsonb_build_object('ok', false, 'frozen', true);
  end if;

  select s.revision, s.payload
    into v_revision, v_payload
    from exam_control.state as s
   where s.id = 1
   for update;

  if not found then
    insert into exam_control.audit_events (event_type, actor_name, revision, details)
    values ('exam_observers_reset', v_actor, null, jsonb_build_object('changed', false, 'reason', 'no_state'));
    return jsonb_build_object('ok', true, 'changed', false, 'revision', 0);
  end if;

  update exam_control.state
     set payload = v_payload || jsonb_build_object(
           'teachers', jsonb_build_object('omani', '[]'::jsonb, 'expat', '[]'::jsonb),
           'assignments', 'null'::jsonb,
           'lockedCommittees', '{}'::jsonb,
           'standbyManualByPeriod', '{}'::jsonb,
           'distributionDirty', false,
           'distributionVersion', 0,
           'lastDistributedAt', 'null'::jsonb
         ),
         revision = v_revision + 1,
         updated_by = v_actor,
         updated_at = now()
   where id = 1
   returning revision into v_next_revision;

  insert into exam_control.audit_events (event_type, actor_name, revision, details)
  values (
    'exam_observers_reset',
    v_actor,
    v_next_revision,
    jsonb_build_object(
      'cleared', jsonb_build_array('examControlTeacherRoster', 'assignments', 'lockedCommittees', 'standbyManualByPeriod'),
      'preserved', jsonb_build_array('schoolTeacherDirectory', 'schoolStudentRecords', 'examSchedule', 'examStages')
    )
  );

  return jsonb_build_object('ok', true, 'changed', true, 'revision', v_next_revision);
end;
$$;

revoke all on function public.exam_control_set_frozen(boolean, text) from public, anon, authenticated;
revoke all on function public.exam_control_reset_schedule(text) from public, anon, authenticated;
revoke all on function public.exam_control_reset_observers(text) from public, anon, authenticated;
grant execute on function public.exam_control_set_frozen(boolean, text) to service_role;
grant execute on function public.exam_control_reset_schedule(text) to service_role;
grant execute on function public.exam_control_reset_observers(text) to service_role;

comment on table exam_control.control_settings is
  'Singleton freeze switch for the isolated Final Exams module; readable and writable only by the exam-control service role.';


-- Read the singleton settings through the private public-schema RPC gateway.
-- This avoids exposing the isolated schema through the client-facing Data API.
create or replace function public.exam_control_get_control_settings()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'is_frozen', coalesce(s.is_frozen, false),
    'updated_by', s.updated_by,
    'updated_at', s.updated_at
  )
  from exam_control.control_settings as s
  where s.id = 1
  limit 1;
$$;

-- Reads are serialized against a freeze transition. The page is either read
-- while the module is active, or receives an explicit frozen response.
create or replace function public.exam_control_fetch_state()
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_is_frozen boolean;
  v_state jsonb;
begin
  select s.is_frozen into v_is_frozen
    from exam_control.control_settings as s
   where s.id = 1
   for share;

  if coalesce(v_is_frozen, false) then
    return jsonb_build_object('is_frozen', true);
  end if;

  select jsonb_build_object(
    'payload', s.payload,
    'revision', s.revision,
    'updated_at', s.updated_at,
    'updated_by', s.updated_by
  ) into v_state
    from exam_control.state as s
   where s.id = 1
   limit 1;

  return v_state;
end;
$$;

-- A save that started before a freeze holds a shared settings-row lock until
-- it commits; a freeze waits for it. A save starting after freeze is rejected.
create or replace function public.exam_control_save_state(
  p_expected_revision bigint,
  p_payload jsonb,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_is_frozen boolean;
  v_current_revision bigint;
  v_next_revision bigint;
  v_updated_at timestamptz;
begin
  select s.is_frozen into v_is_frozen
    from exam_control.control_settings as s
   where s.id = 1
   for share;

  if coalesce(v_is_frozen, false) then
    return jsonb_build_object('ok', false, 'frozen', true);
  end if;

  select s.revision
    into v_current_revision
    from exam_control.state as s
   where s.id = 1
   for update;

  if not found then
    if p_expected_revision <> 0 then
      return jsonb_build_object('ok', false, 'conflict', true, 'revision', 0);
    end if;

    begin
      insert into exam_control.state (id, payload, revision, updated_by, updated_at)
      values (1, p_payload, 1, p_actor, now())
      returning revision, updated_at into v_next_revision, v_updated_at;
    exception when unique_violation then
      select s.revision into v_current_revision
        from exam_control.state as s where s.id = 1;
      return jsonb_build_object('ok', false, 'conflict', true, 'revision', coalesce(v_current_revision, 1));
    end;
  else
    if v_current_revision <> p_expected_revision then
      return jsonb_build_object('ok', false, 'conflict', true, 'revision', v_current_revision);
    end if;

    update exam_control.state
       set payload = p_payload,
           revision = v_current_revision + 1,
           updated_by = p_actor,
           updated_at = now()
     where id = 1
     returning revision, updated_at into v_next_revision, v_updated_at;
  end if;

  insert into exam_control.audit_events (event_type, actor_name, target_name, revision, details)
  values ('state_saved', p_actor, null, v_next_revision, jsonb_build_object('schema_version', 6));

  return jsonb_build_object('ok', true, 'conflict', false, 'revision', v_next_revision, 'updated_at', v_updated_at);
end;
$$;

revoke all on function public.exam_control_get_control_settings() from public, anon, authenticated;
revoke all on function public.exam_control_fetch_state() from public, anon, authenticated;
revoke all on function public.exam_control_save_state(bigint, jsonb, text) from public, anon, authenticated;
grant execute on function public.exam_control_get_control_settings() to service_role;
grant execute on function public.exam_control_fetch_state() to service_role;
grant execute on function public.exam_control_save_state(bigint, jsonb, text) to service_role;
