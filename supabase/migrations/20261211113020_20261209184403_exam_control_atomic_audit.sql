-- Keep exam-control state/access changes and their audit records in one transaction.
-- These SECURITY INVOKER RPCs are callable only by service_role, as established
-- by the preceding private RPC gateway migration.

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

  -- Any audit insert error aborts this function call and rolls back the state write.
  insert into exam_control.audit_events (event_type, actor_name, target_name, revision, details)
  values ('state_saved', p_actor, null, v_next_revision, jsonb_build_object('schema_version', 5));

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

  -- Any audit insert error aborts this function call and rolls back the access write.
  insert into exam_control.audit_events (event_type, actor_name, target_name, revision, details)
  values (
    'teacher_access_updated',
    p_actor,
    p_principal_name,
    null,
    jsonb_build_object('can_view', v_can_view, 'can_manage', v_can_manage)
  );

  return jsonb_build_object('ok', true, 'can_view', v_can_view, 'can_manage', v_can_manage);
end;
$$;

-- Preserve the private service-role-only execution boundary.
revoke all on function public.exam_control_save_state(bigint, jsonb, text) from public, anon, authenticated;
revoke all on function public.exam_control_set_teacher_access(text, boolean, boolean, text) from public, anon, authenticated;
grant execute on function public.exam_control_save_state(bigint, jsonb, text) to service_role;
grant execute on function public.exam_control_set_teacher_access(text, boolean, boolean, text) to service_role;
