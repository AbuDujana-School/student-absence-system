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

COMMIT;
