-- Students, attendance, and behavior are private school records.
-- The browser now reads these tables through app_data_gateway_read, which
-- requires an active app session and applies server-derived class scopes.
-- No rows are modified or deleted. service_role retains server-side access.

begin;

drop policy if exists public_read_students on public.students;
drop policy if exists public_read_attendance on public.attendance;
drop policy if exists public_read_behaviors on public.behaviors;

revoke select on table
  public.students,
  public.attendance,
  public.behaviors
from public, anon, authenticated;

commit;
