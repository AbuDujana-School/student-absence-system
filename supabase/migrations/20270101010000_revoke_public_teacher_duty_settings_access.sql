-- Remove unauthenticated PostgREST access to teacher credentials, school settings,
-- and duty reports. All legitimate reads/writes now use the app-session Edge gateways
-- and service_role. This migration changes only ACLs and RLS policies; it never
-- updates or deletes application rows, PIN hashes, or school records.

begin;

drop policy if exists public_all_teachers on public.teachers;
drop policy if exists public_all_settings on public.school_settings;
drop policy if exists "Enable all for duty_reports" on public.duty_reports;

revoke all privileges on table
  public.teachers,
  public.school_settings,
  public.duty_reports
from public, anon, authenticated;

alter table public.teachers enable row level security;
alter table public.school_settings enable row level security;
alter table public.duty_reports enable row level security;

commit;
