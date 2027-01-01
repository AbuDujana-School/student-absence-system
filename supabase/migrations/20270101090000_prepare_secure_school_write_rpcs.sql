-- Prepare server-only write RPCs before switching browser traffic to Edge Functions.
-- This phase is safe while the legacy browser grants remain in place: it only
-- creates narrowly scoped server RPCs and does not change existing table access.

BEGIN;

-- Called only by the service-role Edge Function after verifying the existing
-- General System Administrator PIN and current app session.
CREATE OR REPLACE FUNCTION public.admin_rotate_general_admin_pin(
  p_expected_hash text,
  p_expected_salt text,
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
  IF p_expected_hash IS NULL OR p_expected_hash !~ '^[a-f0-9]{64}$'
     OR p_expected_salt IS NULL OR p_expected_salt !~ '^[a-f0-9]{32}$'
     OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$'
     OR p_salt IS NULL OR p_salt !~ '^[a-f0-9]{32}$' THEN
    RAISE EXCEPTION 'Invalid administrator PIN verifier'
      USING ERRCODE = '22023';
  END IF;

  -- Compare-and-swap: update only if the verifier is still the exact pair
  -- verified by the Edge Function. The UPDATE obtains the row lock atomically.
  UPDATE public.school_settings
     SET value = value || pg_catalog.jsonb_build_object('hash', p_hash, 'salt', p_salt)
   WHERE key = 'admin_pin'
     AND value ->> 'hash' = p_expected_hash
     AND value ->> 'salt' = p_expected_salt;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'Administrator PIN verifier changed during rotation'
      USING ERRCODE = '40001';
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

REVOKE ALL ON FUNCTION public.admin_rotate_general_admin_pin(text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_rotate_general_admin_pin(text, text, text, text)
  TO service_role;

COMMENT ON FUNCTION public.admin_rotate_general_admin_pin(text, text, text, text) IS
  'Updates the existing General System Administrator PIN verifier and revokes only that administrator sessions. Service-role only; the Edge Function verifies the existing PIN and app session first.';

-- The Edge Function verifies that the authenticated teacher is changing their
-- own PIN (and verifies the current PIN for voluntary changes) before calling.
CREATE OR REPLACE FUNCTION public.app_rotate_own_teacher_pin(
  p_principal_name text,
  p_expected_hash text,
  p_expected_salt text,
  p_hash text,
  p_salt text,
  p_require_must_change boolean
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
     OR p_expected_hash IS NULL OR p_expected_hash !~ '^[a-f0-9]{64}$'
     OR p_expected_salt IS NULL OR p_expected_salt !~ '^[a-f0-9]{32}$'
     OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$'
     OR p_salt IS NULL OR p_salt !~ '^[a-f0-9]{32}$'
     OR p_require_must_change IS NULL THEN
    RAISE EXCEPTION 'Invalid teacher PIN rotation input'
      USING ERRCODE = '22023';
  END IF;

  -- Compare-and-swap against the exact legacy verifier checked in Edge.
  -- Forced changes additionally require that the pending flag is still set.
  UPDATE public.teachers
     SET pin_hash = p_hash,
         pin_salt = p_salt,
         must_change_pin = false,
         permissions = COALESCE(permissions, '{}'::jsonb) - 'mustChangePin'
   WHERE name = p_principal_name
     AND role = 'teacher'
     AND pin_hash = p_expected_hash
     AND pin_salt = p_expected_salt
     AND (
       NOT p_require_must_change
       OR COALESCE(must_change_pin, false) = true
       OR COALESCE(permissions ->> 'mustChangePin', 'false') = 'true'
     );

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'Teacher PIN verifier or pending state changed during rotation'
      USING ERRCODE = '40001';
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

REVOKE ALL ON FUNCTION public.app_rotate_own_teacher_pin(text, text, text, text, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_rotate_own_teacher_pin(text, text, text, text, text, boolean)
  TO service_role;

COMMENT ON FUNCTION public.app_rotate_own_teacher_pin(text, text, text, text, text, boolean) IS
  'Updates one teacher PIN after the authenticated Edge Function validates the teacher and any current PIN requirement; revokes only that teacher sessions. Service-role only.';

COMMIT;
