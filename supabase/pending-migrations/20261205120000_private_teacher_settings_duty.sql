-- Teacher credential rows, administrator settings, and duty reports contain
-- account, authorization, and review data. The browser must use the authenticated
-- Student Affairs/session gateway for these tables. No rows are changed or deleted.
-- service_role remains available to the protected Edge Functions.

begin;

drop policy if exists public_all_teachers on public.teachers;
drop policy if exists public_all_settings on public.school_settings;
drop policy if exists "Enable all for duty_reports" on public.duty_reports;

revoke all privileges on table
  public.teachers,
  public.school_settings,
  public.duty_reports
from public, anon, authenticated;

-- Legacy app shells still write directly through PostgREST during staged rollout.
-- Their sequence privileges are therefore removed only at this final cutover,
-- after the new frontend has switched every sequence-backed write to the gateway.
revoke all privileges on all sequences in schema public from public, anon, authenticated;

commit;
