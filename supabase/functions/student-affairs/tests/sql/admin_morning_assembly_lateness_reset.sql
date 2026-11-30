\set ON_ERROR_STOP on
begin;

insert into public.morning_assembly_lateness (id, cancelled_at, cancelled_by, cancelled_by_type)
values
  ('10000000-0000-0000-0000-000000000001', null, null, null),
  ('10000000-0000-0000-0000-000000000002', null, null, null),
  ('10000000-0000-0000-0000-000000000003', now(), 'مدير النظام العام', 'admin');

set local role service_role;

do $test$
declare
  v_result jsonb;
  v_active bigint;
  v_total bigint;
  v_audited bigint;
begin
  if has_function_privilege('anon', 'public.admin_delete_all_morning_assembly_lateness_records(text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.admin_delete_all_morning_assembly_lateness_records(text)', 'EXECUTE') then
    raise exception 'Browser-facing roles must not be able to execute the reset RPC.';
  end if;

  if not has_function_privilege('service_role', 'public.admin_delete_all_morning_assembly_lateness_records(text)', 'EXECUTE') then
    raise exception 'service_role must be able to execute the reset RPC.';
  end if;

  v_result := public.admin_delete_all_morning_assembly_lateness_records('مدير النظام العام');

  if coalesce((v_result ->> 'ok')::boolean, false) is not true then
    raise exception 'Reset RPC did not return ok=true: %', v_result;
  end if;
  if coalesce((v_result ->> 'deleted_records')::bigint, -1) <> 2 then
    raise exception 'Expected exactly two active records to be cancelled: %', v_result;
  end if;

  select count(*) into v_active
    from public.morning_assembly_lateness
   where cancelled_at is null;
  select count(*) into v_total
    from public.morning_assembly_lateness;
  select count(*) into v_audited
    from public.morning_assembly_lateness
   where cancelled_by = 'مدير النظام العام'
     and cancelled_by_type = 'admin'
     and cancelled_at is not null;

  if v_active <> 0 then
    raise exception 'Reset left % active records.', v_active;
  end if;
  if v_total <> 3 then
    raise exception 'Reset must preserve all three audit rows; found %.', v_total;
  end if;
  if v_audited <> 3 then
    raise exception 'Expected all three rows to retain cancellation audit metadata; found %.', v_audited;
  end if;
end;
$test$;

reset role;
rollback;
