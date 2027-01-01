BEGIN;

-- Revoke the three legacy blanket policies that exposed account credentials,
-- school settings, and duty reports to the browser roles.
DROP POLICY IF EXISTS public_all_teachers ON public.teachers;
DROP POLICY IF EXISTS public_all_settings ON public.school_settings;
DROP POLICY IF EXISTS "Enable all for duty_reports" ON public.duty_reports;

ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.duty_reports ENABLE ROW LEVEL SECURITY;

-- All reads and writes for these sensitive tables now flow through the
-- authenticated student-affairs Edge gateway using its server-side client.
-- Do not revoke service_role or alter any stored school row.
REVOKE ALL PRIVILEGES ON TABLE
  public.teachers,
  public.school_settings,
  public.duty_reports
FROM PUBLIC, anon, authenticated;

GRANT ALL PRIVILEGES ON TABLE
  public.teachers,
  public.school_settings,
  public.duty_reports
TO service_role;

-- A teacher/custom user can change only their own PIN through the current
-- authenticated app session. The function updates no role/permission grant,
-- preserves Student Affairs-managed permission fields, keeps the current
-- session alive, and revokes only other sessions for this same principal.
CREATE OR REPLACE FUNCTION public.app_update_own_pin(
  p_principal_type text,
  p_principal_name text,
  p_pin_hash text,
  p_pin_salt text,
  p_current_session_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_rows integer;
BEGIN
  IF p_principal_type IS NULL
    OR p_principal_type NOT IN ('admin', 'teacher', 'custom')
    OR p_principal_name IS NULL
    OR length(pg_catalog.btrim(p_principal_name)) = 0
    OR length(p_principal_name) > 200
    OR p_pin_hash IS NULL OR p_pin_hash !~ '^[a-f0-9]{64,128}$'
    OR p_pin_salt IS NULL OR p_pin_salt !~ '^[a-f0-9]{16,128}$'
    OR p_current_session_hash IS NULL OR p_current_session_hash !~ '^[a-f0-9]{64}$'
  THEN
    RAISE EXCEPTION 'Invalid own-PIN update request' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.app_sessions AS current_session
     WHERE current_session.token_hash = p_current_session_hash
       AND current_session.principal_type = p_principal_type
       AND current_session.principal_name = p_principal_name
       AND current_session.expires_at > pg_catalog.clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'Current app session is no longer valid' USING ERRCODE = '42501';
  END IF;

  UPDATE public.teachers AS account
     SET pin_hash = p_pin_hash,
         pin_salt = p_pin_salt,
         must_change_pin = false,
         permissions = pg_catalog.jsonb_set(
           pg_catalog.coalesce(account.permissions, '{}'::jsonb),
           ARRAY['mustChangePin'],
           'false'::jsonb,
           true
         )
   WHERE account.name = p_principal_name
     AND (
       (p_principal_type = 'custom' AND account.role = 'custom')
       OR (
         p_principal_type = 'teacher'
         AND pg_catalog.coalesce(account.role, 'teacher') = 'teacher'
         AND pg_catalog.coalesce(account.permissions ->> 'admin', 'false') <> 'true'
         AND pg_catalog.coalesce(account.permissions ->> 'additionalAdmin', 'false') <> 'true'
       )
       OR (
         p_principal_type = 'admin'
         AND pg_catalog.coalesce(account.role, 'teacher') = 'teacher'
         AND (
           account.permissions ->> 'admin' = 'true'
           OR account.permissions ->> 'additionalAdmin' = 'true'
         )
       )
     );
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'Matching teacher-backed account not found' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.app_sessions AS old_session
   WHERE old_session.principal_type = p_principal_type
     AND old_session.principal_name = p_principal_name
     AND old_session.token_hash <> p_current_session_hash;

  DELETE FROM public.student_affairs_sessions AS old_session
   WHERE old_session.principal_type = p_principal_type
     AND old_session.principal_name = p_principal_name
     AND old_session.app_session_hash IS DISTINCT FROM p_current_session_hash;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'principal_type', p_principal_type,
    'sessions_revoked', true
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.app_update_own_pin(text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_update_own_pin(text, text, text, text, text)
  TO service_role;

COMMENT ON FUNCTION public.app_update_own_pin(text, text, text, text, text) IS
  'Updates the authenticated teacher/custom account PIN only; keeps the current app session and revokes other sessions for that same account. Service-role only.';

COMMIT;
