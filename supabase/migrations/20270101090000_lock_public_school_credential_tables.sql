-- Close direct public access to credential-bearing and administrative school tables.
-- Browser access is served only through the authenticated student-affairs Edge Function.
-- This migration changes privileges/policies and adds server-only RPCs; it never bulk-updates or deletes school rows.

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
-- This global default prevents future postgres-owned functions in any schema
-- from silently becoming callable by every database role.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- pg_net's HTTP queue and request functions are not a browser feature.
-- Restrict its schema and existing objects to trusted server-side roles.
-- Keep the postgres role used by pg_cron and the server-only service_role.
DO $lock_pg_net$
BEGIN
  IF to_regnamespace('net') IS NOT NULL THEN
    EXECUTE 'REVOKE USAGE ON SCHEMA net FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT USAGE ON SCHEMA net TO postgres, service_role';
    EXECUTE 'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA net FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA net TO postgres, service_role';
    EXECUTE 'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA net FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA net TO postgres, service_role';
    EXECUTE 'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA net FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA net TO postgres, service_role';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='supabase_functions_admin') THEN
      EXECUTE 'GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA net TO supabase_functions_admin';
      EXECUTE 'GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA net TO supabase_functions_admin';
      EXECUTE 'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA net TO supabase_functions_admin';
    END IF;
  END IF;
END
$lock_pg_net$;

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

-- Called only by the service-role Edge Function after verifying the existing
-- General System Administrator PIN and current app session.
CREATE OR REPLACE FUNCTION public.admin_rotate_general_admin_pin(
  p_hash text,
  p_salt text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_rows integer;
BEGIN
  IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$'
     OR p_salt IS NULL OR p_salt !~ '^[a-f0-9]{32}$' THEN
    RAISE EXCEPTION 'Invalid administrator PIN verifier'
      USING ERRCODE = '22023';
  END IF;

  -- Lock and replace only the pre-existing canonical verifier row.
  PERFORM 1
    FROM public.school_settings
   WHERE key = 'admin_pin'
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'General administrator PIN record not found'
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.school_settings
     SET value = pg_catalog.jsonb_build_object('hash', p_hash, 'salt', p_salt)
   WHERE key = 'admin_pin';

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'Administrator PIN rotation was not confirmed'
      USING ERRCODE = 'P0002';
  END IF;

  -- Revoke only General System Administrator sessions in both session stores.
  DELETE FROM public.app_sessions
   WHERE principal_type = 'admin'
     AND principal_name = 'مدير النظام العام';

  DELETE FROM public.student_affairs_sessions
   WHERE principal_type = 'admin'
     AND principal_name = 'مدير النظام العام';

  RETURN pg_catalog.jsonb_build_object('ok', true, 'sessions_revoked', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_rotate_general_admin_pin(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_rotate_general_admin_pin(text, text)
  TO service_role;

COMMENT ON FUNCTION public.admin_rotate_general_admin_pin(text, text) IS
  'Updates the existing General System Administrator PIN verifier and revokes only that administrator sessions. Service-role only; the Edge Function verifies the existing PIN and app session first.';

-- The Edge Function verifies that the authenticated teacher is changing their
-- own PIN (and verifies the current PIN for voluntary changes) before calling.
CREATE OR REPLACE FUNCTION public.app_rotate_own_teacher_pin(
  p_principal_name text,
  p_hash text,
  p_salt text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_rows integer;
BEGIN
  IF p_principal_name IS NULL
     OR pg_catalog.length(pg_catalog.btrim(p_principal_name)) = 0
     OR pg_catalog.length(p_principal_name) > 200
     OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$'
     OR p_salt IS NULL OR p_salt !~ '^[a-f0-9]{32}$' THEN
    RAISE EXCEPTION 'Invalid teacher PIN rotation input'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.teachers
     SET pin_hash = p_hash,
         pin_salt = p_salt,
         must_change_pin = false,
         permissions = COALESCE(permissions, '{}'::jsonb) - 'mustChangePin'
   WHERE name = p_principal_name
     AND role = 'teacher';

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'Teacher PIN change is not pending or account is unavailable'
      USING ERRCODE = 'P0002';
  END IF;

  -- Revoke only the affected teacher's sessions. Other accounts are untouched.
  DELETE FROM public.app_sessions
   WHERE principal_type = 'teacher'
     AND principal_name = p_principal_name;

  DELETE FROM public.student_affairs_sessions
   WHERE principal_type = 'teacher'
     AND principal_name = p_principal_name;

  RETURN pg_catalog.jsonb_build_object('ok', true, 'sessions_revoked', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.app_rotate_own_teacher_pin(text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_rotate_own_teacher_pin(text, text, text)
  TO service_role;

COMMENT ON FUNCTION public.app_rotate_own_teacher_pin(text, text, text) IS
  'Updates one teacher PIN after the authenticated Edge Function validates the teacher and any current PIN requirement; revokes only that teacher sessions. Service-role only.';

COMMIT;
