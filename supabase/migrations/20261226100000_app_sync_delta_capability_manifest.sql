-- Advertise the authenticated row-delta protocol without changing its caller
-- permissions or exposing any change-feed rows/cursors to browser clients.
-- Legacy clients ignore this additive key; clients without delta support continue
-- to use the existing seven-table revision manifest and full-sync fallback.

-- Scope can change even when no school-data table revision changes.
-- Track only metadata changes to the trusted inputs used by the server-side
-- class-scope resolver; no roster or timetable row values are exposed to clients.
CREATE TABLE IF NOT EXISTS private.app_sync_scope_revision (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton IS TRUE),
  revision bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE private.app_sync_scope_revision ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.app_sync_scope_revision FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE private.app_sync_scope_revision TO anon, authenticated;
CREATE POLICY app_sync_scope_revision_read_manifest
ON private.app_sync_scope_revision
FOR SELECT
TO anon, authenticated
USING (true);

INSERT INTO private.app_sync_scope_revision (singleton, revision)
VALUES (true, 1)
ON CONFLICT (singleton) DO NOTHING;

CREATE OR REPLACE FUNCTION private.bump_app_sync_scope_revision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, private
AS $function$
BEGIN
  UPDATE private.app_sync_scope_revision
  SET revision = revision + 1,
      updated_at = clock_timestamp()
  WHERE singleton = true;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.bump_app_sync_scope_revision() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER app_sync_scope_revision_timetable_weekly_versions
AFTER INSERT OR UPDATE OR DELETE ON public.timetable_weekly_versions
FOR EACH STATEMENT EXECUTE FUNCTION private.bump_app_sync_scope_revision();

CREATE TRIGGER app_sync_scope_revision_timetable_weekly_cells
AFTER INSERT OR UPDATE OR DELETE ON public.timetable_weekly_cells
FOR EACH STATEMENT EXECUTE FUNCTION private.bump_app_sync_scope_revision();

CREATE TRIGGER app_sync_scope_revision_student_affairs_permissions
AFTER INSERT OR UPDATE OR DELETE ON public.student_affairs_permissions
FOR EACH STATEMENT EXECUTE FUNCTION private.bump_app_sync_scope_revision();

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
  ) || CASE
    -- This migration precedes the transaction-safe feed migration. A failed
    -- or interrupted deployment must leave clients on the legacy path until
    -- the precise v2 RPC is committed and executable by the gateway role.
    WHEN has_function_privilege(
      'service_role',
      to_regprocedure('public.get_app_sync_change_feed_v2(text,text[],text[],text[],integer,boolean)'),
      'EXECUTE'
    ) IS TRUE THEN jsonb_build_object(
      '__sync',
      jsonb_build_object(
        'delta_version', 1,
        'scope_revision', (SELECT revision FROM private.app_sync_scope_revision WHERE singleton = true)
      )
    )
    ELSE '{}'::jsonb
  END
  FROM private.app_sync_revisions;
$function$;

-- Preserve the established browser contract: read-only manifest execution.
REVOKE ALL ON FUNCTION public.get_app_sync_manifest() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_app_sync_manifest() TO anon, authenticated;
