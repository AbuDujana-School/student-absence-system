-- Duty reports are an administrative ledger. Browser clients must read them
-- through app_data_gateway_read, which revalidates the app session and applies
-- the current duty-management or own-submission scope. Keep legacy submission
-- and review writes available until their dedicated write paths are migrated.
-- No rows, identities, status values, or delete permissions are changed.

begin;

revoke select on table public.duty_reports from public, anon, authenticated;

commit;
