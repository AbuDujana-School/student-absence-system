-- Proposed additive RPC, tested only in isolated PostgreSQL.
-- The versioned migration must be generated and reviewed before production use.
begin;
create function public.exam_control_fetch_state_if_changed(p_known_revision bigint)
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

  -- One statement/snapshot: only build the large payload if the revision differs.
  select case
    when p_known_revision > 0 and s.revision = p_known_revision then
      jsonb_build_object('not_modified', true, 'revision', s.revision,
                         'updated_at', s.updated_at, 'updated_by', s.updated_by)
    else
      jsonb_build_object('payload', s.payload, 'revision', s.revision,
                         'updated_at', s.updated_at, 'updated_by', s.updated_by)
    end into v_state
    from exam_control.state as s
   where s.id = 1
   limit 1;

  return v_state;
end;
$$;
revoke all on function public.exam_control_fetch_state_if_changed(bigint) from public, anon, authenticated;
grant execute on function public.exam_control_fetch_state_if_changed(bigint) to service_role;
commit;
