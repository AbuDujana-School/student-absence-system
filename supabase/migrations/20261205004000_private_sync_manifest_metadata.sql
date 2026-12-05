-- Expose only the small sync-revision manifest RPC, not its backing table.
-- The application calls public.get_app_sync_manifest() with the public API role;
-- it does not need direct schema/table access to private.app_sync_revisions.

begin;

create or replace function public.get_app_sync_manifest()
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, private
as $function$
  select coalesce(
    jsonb_object_agg(table_name, revision order by table_name),
    '{}'::jsonb
  )
  from private.app_sync_revisions;
$function$;

-- Keep the metadata-only RPC callable by the browser roles and service role.
-- The pinned search_path above and fixed SQL body avoid caller-controlled object lookup.
revoke all on function public.get_app_sync_manifest() from public;
grant execute on function public.get_app_sync_manifest() to anon, authenticated, service_role;

-- The SECURITY DEFINER function's owner (postgres) reads the backing table.
-- Browser clients must never read the private schema or its rows directly.
drop policy if exists app_sync_revisions_read_manifest on private.app_sync_revisions;
revoke all privileges on schema private from public, anon, authenticated;
revoke all privileges on all tables in schema private from public, anon, authenticated;

commit;
