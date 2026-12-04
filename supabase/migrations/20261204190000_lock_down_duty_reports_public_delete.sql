-- The current browser application never executes queued duty-report deletes.
-- Keep reading, insertion, and review updates available during the staged gateway
-- migration, but remove the unused destructive permission from public/browser roles.
-- service_role retains its existing privileges for controlled server-side maintenance.

begin;

revoke delete on table public.duty_reports from public, anon, authenticated;

commit;
