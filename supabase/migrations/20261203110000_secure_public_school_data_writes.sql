-- The four roster/record tables now write only through the authenticated app-session gateway.
-- Keep existing browser reads temporarily; remove public DML rights and ALL policies that enabled writes.
-- This changes privileges and RLS policies only. It does not alter or delete any school rows.

begin;

drop policy if exists public_all_classes on public.classes;
create policy public_read_classes
  on public.classes for select to anon, authenticated
  using (true);

drop policy if exists public_all_students on public.students;
create policy public_read_students
  on public.students for select to anon, authenticated
  using (true);

drop policy if exists public_all_attendance on public.attendance;
create policy public_read_attendance
  on public.attendance for select to anon, authenticated
  using (true);

drop policy if exists public_all_behaviors on public.behaviors;
create policy public_read_behaviors
  on public.behaviors for select to anon, authenticated
  using (true);

revoke insert, update, delete, truncate, references, trigger
  on table public.classes, public.students, public.attendance, public.behaviors
  from anon, authenticated;

commit;
