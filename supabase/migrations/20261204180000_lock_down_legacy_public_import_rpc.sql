-- The legacy import RPC accepts arbitrary JSON and writes school tables, including
-- teacher accounts and the administrator PIN setting. The active application
-- uses authenticated application-session gateways instead of this public RPC.
-- Keep service_role access for controlled server-side maintenance/import jobs.
-- This privilege-only change does not modify or delete any school data.

begin;

revoke execute on function public.import_jsonbin_data(jsonb) from public;
revoke execute on function public.import_jsonbin_data(jsonb) from anon, authenticated;
grant execute on function public.import_jsonbin_data(jsonb) to service_role;

commit;
