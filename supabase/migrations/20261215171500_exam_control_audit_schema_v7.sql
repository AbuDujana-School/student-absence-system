-- Keep the audit metadata aligned with the v7 payload written by the current Exam Control client.
-- The state row and audit event remain one transaction; a failed audit insert rolls back the state write.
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
  values ('state_saved', p_actor, null, v_next_revision, jsonb_build_object('schema_version', 7));

  return jsonb_build_object('ok', true, 'conflict', false, 'revision', v_next_revision, 'updated_at', v_updated_at);
end;
$$;

revoke all on function public.exam_control_save_state(bigint, jsonb, text) from public, anon, authenticated;
grant execute on function public.exam_control_save_state(bigint, jsonb, text) to service_role;
