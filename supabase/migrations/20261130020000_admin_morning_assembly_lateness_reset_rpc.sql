-- Safely reset the active morning-assembly lateness ledger.
-- Lateness events remain auditable: reset marks active rows as cancelled
-- rather than physically deleting historical records.
create or replace function public.admin_delete_all_morning_assembly_lateness_records(
  p_actor_name text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_cancelled_records bigint := 0;
begin
  -- The Edge Function performs session + PIN verification before calling this RPC.
  -- This database-level guard ensures only its service-role client can execute it.
  if current_user <> 'service_role' then
    raise exception 'Insufficient privilege to reset morning assembly lateness.'
      using errcode = '42501';
  end if;

  if pg_catalog.btrim(coalesce(p_actor_name, '')) <> 'مدير النظام العام' then
    raise exception 'Invalid administrator identity for morning assembly reset.'
      using errcode = '42501';
  end if;

  update public.morning_assembly_lateness
     set cancelled_at = pg_catalog.clock_timestamp(),
         cancelled_by = 'مدير النظام العام',
         cancelled_by_type = 'admin'
   where cancelled_at is null;

  get diagnostics v_cancelled_records = row_count;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'deleted_records', v_cancelled_records,
    'cancelled_records', v_cancelled_records
  );
end;
$function$;

-- Never expose this destructive administrative RPC to browser-facing roles.
revoke all on function public.admin_delete_all_morning_assembly_lateness_records(text) from public;
revoke all on function public.admin_delete_all_morning_assembly_lateness_records(text) from anon, authenticated;
grant execute on function public.admin_delete_all_morning_assembly_lateness_records(text) to service_role;

comment on function public.admin_delete_all_morning_assembly_lateness_records(text) is
  'Marks all active morning assembly lateness events as cancelled for a verified general-admin reset; preserves append-only audit history.';
