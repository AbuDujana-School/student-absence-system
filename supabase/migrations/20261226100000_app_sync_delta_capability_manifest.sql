-- Advertise the authenticated row-delta protocol without changing its caller
-- permissions or exposing any change-feed rows/cursors to browser clients.
-- Legacy clients ignore this additive key; clients without delta support continue
-- to use the existing seven-table revision manifest and full-sync fallback.

CREATE OR REPLACE FUNCTION public.get_app_sync_manifest()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, private
AS $function$
  SELECT COALESCE(
    jsonb_object_agg(table_name, revision ORDER BY table_name),
    '{}'::jsonb
  ) || jsonb_build_object(
    '__sync',
    jsonb_build_object('delta_version', 1)
  )
  FROM private.app_sync_revisions;
$function$;

-- Preserve the established browser contract: read-only manifest execution.
REVOKE ALL ON FUNCTION public.get_app_sync_manifest() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_app_sync_manifest() TO anon, authenticated;
