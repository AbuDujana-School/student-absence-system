-- Isolated PostgreSQL only. Run after the scope migration and BEFORE v2.
DO $preflight$
BEGIN
  IF to_regprocedure('public.get_app_sync_change_feed_v2(text,text[],text[],text[],integer,boolean)') IS NOT NULL THEN
    RAISE EXCEPTION 'This regression must run before the v2 RPC exists';
  END IF;
END
$preflight$;

SET ROLE anon;
DO $anon_partial$
DECLARE manifest jsonb := public.get_app_sync_manifest();
BEGIN
  IF manifest ? '__sync'
     OR (SELECT count(*) FROM jsonb_object_keys(manifest)) <> 7
     OR NOT (manifest ?& ARRAY['classes','students','teachers','attendance','behaviors','school_settings','duty_reports']) THEN
    RAISE EXCEPTION 'Incomplete installation must preserve the seven-table legacy manifest: %',manifest;
  END IF;
END
$anon_partial$;
RESET ROLE;

SET ROLE authenticated;
DO $authenticated_partial$
BEGIN
  IF public.get_app_sync_manifest() ? '__sync' THEN
    RAISE EXCEPTION 'Authenticated callers must not see an unavailable delta capability';
  END IF;
END
$authenticated_partial$;
RESET ROLE;
