-- Run only in the disposable CI PostgreSQL database after the manifest isolation migration.
begin;

do $manifest_permissions$
declare
  v_is_security_definer boolean;
  v_config text[];
begin
  if has_schema_privilege('anon','private','USAGE')
     or has_schema_privilege('authenticated','private','USAGE') then
    raise exception 'Browser roles must not use the private schema directly';
  end if;

  if has_table_privilege('anon','private.app_sync_revisions','SELECT')
     or has_table_privilege('authenticated','private.app_sync_revisions','SELECT')
     or has_table_privilege('service_role','private.app_sync_revisions','SELECT') then
    raise exception 'Browser/service roles must not read the private sync revision table directly';
  end if;
  if has_schema_privilege('service_role','private','USAGE') then
    raise exception 'service_role must not require direct private schema access for the manifest';
  end if;

  if not has_function_privilege('anon','public.get_app_sync_manifest()','EXECUTE')
     or not has_function_privilege('authenticated','public.get_app_sync_manifest()','EXECUTE') then
    raise exception 'Browser roles must retain access to the metadata-only sync manifest RPC';
  end if;

  select p.prosecdef, p.proconfig
    into v_is_security_definer, v_config
    from pg_proc p
   where p.oid = 'public.get_app_sync_manifest()'::regprocedure;

  if v_is_security_definer is distinct from true
     or not coalesce(v_config @> array['search_path=pg_catalog, private'], false) then
    raise exception 'The sync manifest RPC must be SECURITY DEFINER with a fixed safe search_path';
  end if;
end
$manifest_permissions$;

-- Verify the revision trigger can update the private table under its owner
-- and that app clients still receive the new counter solely through the RPC.
set local role service_role;
insert into public.sync_manifest_trigger_probe (id) values (1);
reset role;

-- Verify that each browser role can still invoke the metadata-only function
-- even though it has no direct access to the private backing schema/table.
set local role anon;
do $anon_manifest_call$
declare
  v_manifest jsonb;
begin
  v_manifest := public.get_app_sync_manifest();
  if v_manifest is null or jsonb_typeof(v_manifest) <> 'object' then
    raise exception 'anon sync manifest RPC returned an invalid result';
  end if;
  if v_manifest->>'sync_manifest_trigger_probe' <> '1' then
    raise exception 'The revision trigger did not update the private manifest under restricted service-role access';
  end if;
end
$anon_manifest_call$;
reset role;

set local role authenticated;
do $authenticated_manifest_call$
declare
  v_manifest jsonb;
begin
  v_manifest := public.get_app_sync_manifest();
  if v_manifest is null or jsonb_typeof(v_manifest) <> 'object' then
    raise exception 'authenticated sync manifest RPC returned an invalid result';
  end if;
end
$authenticated_manifest_call$;
reset role;

rollback;
