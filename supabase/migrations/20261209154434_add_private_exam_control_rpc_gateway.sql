create or replace function public.exam_control_fetch_state()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'payload', s.payload,
    'revision', s.revision,
    'updated_at', s.updated_at,
    'updated_by', s.updated_by
  )
  from exam_control.state as s
  where s.id = 1
  limit 1;
$$;

create or replace function public.exam_control_get_teacher_access(p_principal_name text)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'can_view', a.can_view,
    'can_manage', a.can_manage,
    'updated_at', a.updated_at,
    'updated_by', a.updated_by
  )
  from exam_control.teacher_access as a
  where a.principal_name = p_principal_name
  limit 1;
$$;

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
  v_current_revision bigint;
  v_next_revision bigint;
  v_updated_at timestamptz;
begin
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

  return jsonb_build_object('ok', true, 'conflict', false, 'revision', v_next_revision, 'updated_at', v_updated_at);
end;
$$;

create or replace function public.exam_control_set_teacher_access(
  p_principal_name text,
  p_can_view boolean,
  p_can_manage boolean,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_can_view boolean := coalesce(p_can_view, false) or coalesce(p_can_manage, false);
  v_can_manage boolean := coalesce(p_can_manage, false);
begin
  if not v_can_view and not v_can_manage then
    delete from exam_control.teacher_access where principal_name = p_principal_name;
  else
    insert into exam_control.teacher_access (
      principal_name, can_view, can_manage, updated_by, updated_at
    ) values (
      p_principal_name, v_can_view, v_can_manage, p_actor, now()
    )
    on conflict (principal_name) do update
      set can_view = excluded.can_view,
          can_manage = excluded.can_manage,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at;
  end if;

  return jsonb_build_object('ok', true, 'can_view', v_can_view, 'can_manage', v_can_manage);
end;
$$;

create or replace function public.exam_control_log_event(
  p_event_type text,
  p_actor_name text,
  p_target_name text,
  p_revision bigint,
  p_details jsonb
)
returns void
language sql
security invoker
set search_path = pg_catalog
as $$
  insert into exam_control.audit_events (event_type, actor_name, target_name, revision, details)
  values (p_event_type, p_actor_name, p_target_name, p_revision, coalesce(p_details, '{}'::jsonb));
$$;

revoke all on function public.exam_control_fetch_state() from public, anon, authenticated;
revoke all on function public.exam_control_get_teacher_access(text) from public, anon, authenticated;
revoke all on function public.exam_control_save_state(bigint, jsonb, text) from public, anon, authenticated;
revoke all on function public.exam_control_set_teacher_access(text, boolean, boolean, text) from public, anon, authenticated;
revoke all on function public.exam_control_log_event(text, text, text, bigint, jsonb) from public, anon, authenticated;

grant execute on function public.exam_control_fetch_state() to service_role;
grant execute on function public.exam_control_get_teacher_access(text) to service_role;
grant execute on function public.exam_control_save_state(bigint, jsonb, text) to service_role;
grant execute on function public.exam_control_set_teacher_access(text, boolean, boolean, text) to service_role;
grant execute on function public.exam_control_log_event(text, text, text, bigint, jsonb) to service_role;
