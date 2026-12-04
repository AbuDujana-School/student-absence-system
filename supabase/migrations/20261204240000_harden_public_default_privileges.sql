-- Secure future public objects created by the school migration owner.
-- Existing table/data permissions are handled by their dedicated migrations.
-- Keep service_role defaults intact for server-side Edge Function operations.

begin;

alter default privileges for role postgres in schema public
  revoke all privileges on tables from public, anon, authenticated;

alter default privileges for role postgres in schema public
  revoke all privileges on sequences from public, anon, authenticated;

alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;

commit;
