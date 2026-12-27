-- Isolated PostgreSQL runner only; all fixture changes roll back.
begin;
do $$
declare
  v_signature text := 'public.exam_control_fetch_state_if_changed(bigint)';
begin
  if has_function_privilege('anon', v_signature, 'EXECUTE')
     or has_function_privilege('authenticated', v_signature, 'EXECUTE')
     or not has_function_privilege('service_role', v_signature, 'EXECUTE')
     or (select prosecdef from pg_proc where oid = to_regprocedure(v_signature)) then
    raise exception 'Conditional RPC must be private and SECURITY INVOKER';
  end if;
end;
$$;

insert into exam_control.control_settings(id, is_frozen, updated_by)
values (1, false, 'synthetic-ci')
on conflict (id) do update set is_frozen = false;
insert into exam_control.state(id, payload, revision, updated_by)
values (1, jsonb_build_object('synthetic', (
  select jsonb_agg(md5(i::text) order by i) from generate_series(1, 30000) i
)), 42, 'synthetic-ci')
on conflict (id) do update set payload = excluded.payload, revision = excluded.revision,
  updated_by = excluded.updated_by, updated_at = now();

set local role service_role;
do $$
declare
  v_full jsonb := public.exam_control_fetch_state();
  v_short jsonb := public.exam_control_fetch_state_if_changed(42);
  v_input bigint;
begin
  if v_short is distinct from ((v_full - 'payload') || '{"not_modified":true}'::jsonb) then
    raise exception 'Unchanged projection does not match legacy metadata';
  end if;
  foreach v_input in array array[null::bigint, 0, -1, 41, 43, 9007199254740991] loop
    if public.exam_control_fetch_state_if_changed(v_input) is distinct from v_full then
      raise exception 'Changed/invalid revision failed to return exact legacy payload';
    end if;
  end loop;
  if octet_length(v_short::text) >= octet_length(v_full::text) / 10 then
    raise exception 'Conditional state response failed byte budget';
  end if;
  raise notice 'Synthetic PostgreSQL JSON bytes (full -> unchanged): % -> %',
    octet_length(v_full::text), octet_length(v_short::text);
end;
$$;
reset role;

-- A second revision must return the new snapshot, not stale metadata.
update exam_control.state set revision = 43, payload = '{"synthetic":"new"}' where id = 1;
set local role service_role;
do $$
begin
  if public.exam_control_fetch_state_if_changed(42) is distinct from public.exam_control_fetch_state()
     or public.exam_control_fetch_state_if_changed(43)->>'not_modified' is distinct from 'true' then
    raise exception 'Changed revision or new unchanged projection is invalid';
  end if;
end;
$$;
reset role;

update exam_control.control_settings set is_frozen = true where id = 1;
set local role service_role;
do $$
begin
  if public.exam_control_fetch_state_if_changed(43) is distinct from '{"is_frozen":true}'::jsonb
     or public.exam_control_fetch_state_if_changed(42) is distinct from '{"is_frozen":true}'::jsonb then
    raise exception 'Frozen state leaked data or revision';
  end if;
end;
$$;
reset role;
-- No-state parity, on disposable CI database only.
update exam_control.control_settings set is_frozen = false where id = 1;
delete from exam_control.state where id = 1;
set local role service_role;
do $$
begin
  if public.exam_control_fetch_state_if_changed(43) is not null
     or public.exam_control_fetch_state() is not null then
    raise exception 'Missing state must remain SQL NULL';
  end if;
end;
$$;
reset role;
rollback;
