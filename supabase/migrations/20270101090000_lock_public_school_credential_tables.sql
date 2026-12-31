-- Close direct public access to credential-bearing and administrative school tables.
-- All browser reads/writes now go through session-protected student-affairs Edge handlers.
-- This migration changes privileges/policies only; it does not update or delete school rows.

BEGIN;

ALTER TABLE public.teachers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.duty_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS public_all_teachers ON public.teachers;
DROP POLICY IF EXISTS public_all_settings ON public.school_settings;
DROP POLICY IF EXISTS "Enable all for duty_reports" ON public.duty_reports;

REVOKE ALL PRIVILEGES ON TABLE public.teachers
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.school_settings
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.duty_reports
  FROM PUBLIC, anon, authenticated;

-- The service-role Edge Function remains the only direct table writer/reader.
GRANT ALL PRIVILEGES ON TABLE public.teachers TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.school_settings TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.duty_reports TO service_role;

COMMENT ON TABLE public.teachers IS
  'Credential-bearing beneficiary directory. Browser access is session-protected through student-affairs Edge Function; direct anon/authenticated table access is revoked.';
COMMENT ON TABLE public.school_settings IS
  'School settings, including PIN verifier metadata. Browser access is session-protected through student-affairs Edge Function; direct anon/authenticated table access is revoked.';
COMMENT ON TABLE public.duty_reports IS
  'Student-affairs duty reports. Browser access is session-protected through student-affairs Edge Function; direct anon/authenticated table access is revoked.';


create or replace function public.admin_rotate_general_admin_pin(
  p_hash text,
  p_salt text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $
declare
  v_rows integer;
begin
  if p_hash is null or p_hash !~ '^[a-f0-9]{64,128}

    or p_salt is null or p_salt !~ '^[a-f0-9]{16,128}
 then
    raise exception 'Invalid administrator PIN verifier' using errcode = '22023';
  end if;

  -- Lock the existing canonical credential before updating it. Never insert a
  -- replacement administrator row from this rotation-only operation.
  perform 1
    from public.school_settings
   where key = 'admin_pin'
   for update;
  if not found then
    raise exception 'General administrator PIN record not found' using errcode = 'P0002';
  end if;

  update public.school_settings
     set value = jsonb_build_object('hash', p_hash, 'salt', p_salt)
   where key = 'admin_pin';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Administrator PIN rotation was not confirmed' using errcode = 'P0002';
  end if;

  -- A PIN change invalidates every active app and Student Affairs session for
  -- the General System Administrator. Other users and their sessions are untouched.
  delete from public.app_sessions
   where principal_type = 'admin'
     and principal_name = 'مدير النظام العام';
  delete from public.student_affairs_sessions
   where principal_type = 'admin'
     and principal_name = 'مدير النظام العام';

  return jsonb_build_object('ok', true, 'sessions_revoked', true);
end;
$;

revoke all on function public.admin_rotate_general_admin_pin(text, text)
  from public, anon, authenticated;
grant execute on function public.admin_rotate_general_admin_pin(text, text)
  to service_role;

comment on function public.admin_rotate_general_admin_pin(text, text) is
  'Updates the existing General System Administrator PIN verifier and revokes only that administrator sessions. Callable only by the service-role Edge Function after app-session and current-PIN verification.';

create or replace function public.app_rotate_own_teacher_pin(
  p_principal_name text,
  p_hash text,
  p_salt text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $
declare
  v_rows integer;
begin
  if p_principal_name is null or length(btrim(p_principal_name)) = 0
    or length(p_principal_name) > 200
    or p_hash is null or p_hash !~ '^[a-f0-9]{64,128}

    or p_salt is null or p_salt !~ '^[a-f0-9]{16,128}
 then
    raise exception 'Invalid teacher PIN rotation input' using errcode = '22023';
  end if;

  -- The Edge Function has already authenticated the current teacher session
  -- and verified the account still has a forced PIN change pending.
  update public.teachers
     set pin_hash = p_hash,
         pin_salt = p_salt,
         must_change_pin = false,
         permissions = coalesce(permissions, '{}'::jsonb) - 'mustChangePin'
   where name = p_principal_name
     and role = 'teacher';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Teacher PIN change is not pending or account is unavailable' using errcode = 'P0002';
  end if;

  delete from public.app_sessions
   where principal_type = 'teacher'
     and principal_name = p_principal_name;
  delete from public.student_affairs_sessions
   where principal_type = 'teacher'
     and principal_name = p_principal_name;

  return jsonb_build_object('ok', true, 'sessions_revoked', true);
end;
$;

revoke all on function public.app_rotate_own_teacher_pin(text, text, text)
  from public, anon, authenticated;
grant execute on function public.app_rotate_own_teacher_pin(text, text, text)
  to service_role;

comment on function public.app_rotate_own_teacher_pin(text, text, text) is
  'Updates one teacher PIN after the authenticated Edge Function verifies the teacher session and, for voluntary changes, the current PIN; revokes only that teacher sessions.';


COMMIT;
