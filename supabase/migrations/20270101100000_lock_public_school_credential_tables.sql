-- Final access lockdown for credential-bearing and administrative school tables.
-- Apply only after the new Edge Function and browser frontend are deployed and verified.
-- This migration changes grants and policies only; it never updates or deletes school rows.

BEGIN;

-- Future objects created by the migration owner must not become browser APIs
-- merely because they live in the exposed public schema. Keep service_role's
-- existing schema defaults; future public browser access must be granted
-- explicitly by a reviewed migration.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL PRIVILEGES ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL PRIVILEGES ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
-- PostgreSQL grants EXECUTE on new functions to PUBLIC unless explicitly revoked.
-- Scope the default-deny rule to the exposed public API schema only; internal
-- schemas retain their existing defaults and must be reviewed independently.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Existing public sequences are not protected by table RLS. Browser clients
-- now write through the authenticated Edge Function, so sequence privileges
-- are restricted to the server role.
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- PostgreSQL 17 adds MAINTAIN. The classes directory remains readable, but
-- browser roles do not need maintenance privileges on it.
DO $revoke_classes_maintain$
BEGIN
  IF current_setting('server_version_num')::integer >= 170000
     AND to_regclass('public.classes') IS NOT NULL THEN
    EXECUTE 'REVOKE MAINTAIN ON TABLE public.classes FROM PUBLIC, anon, authenticated';
  END IF;
END
$revoke_classes_maintain$;

ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.duty_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS public_all_teachers ON public.teachers;
DROP POLICY IF EXISTS public_all_settings ON public.school_settings;
DROP POLICY IF EXISTS "Enable all for duty_reports" ON public.duty_reports;

REVOKE ALL PRIVILEGES ON TABLE public.teachers FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.school_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.duty_reports FROM PUBLIC, anon, authenticated;

GRANT ALL PRIVILEGES ON TABLE public.teachers TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.school_settings TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.duty_reports TO service_role;

COMMENT ON TABLE public.teachers IS
  'Credential-bearing beneficiary directory. Browser access is session-protected through student-affairs Edge Function; direct anon/authenticated table access is revoked.';
COMMENT ON TABLE public.school_settings IS
  'School settings, including PIN verifier metadata. Browser access is session-protected through student-affairs Edge Function; direct anon/authenticated table access is revoked.';
COMMENT ON TABLE public.duty_reports IS
  'Student Affairs duty reports. Browser access is session-protected through student-affairs Edge Function; direct anon/authenticated table access is revoked.';

COMMIT;
