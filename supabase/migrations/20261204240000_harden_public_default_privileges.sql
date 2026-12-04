-- Secure future public objects created by the school migration owner.
-- Existing table/data permissions are handled by their dedicated migrations.
-- Keep service_role defaults intact for server-side Edge Function operations.

begin;

alter default privileges for role postgres in schema public
  revoke all privileges on tables from public, anon, authenticated;

alter default privileges for role postgres in schema public
  revoke all privileges on sequences from public, anon, authenticated;

-- PostgreSQL grants EXECUTE to PUBLIC globally for new functions by default.
-- A per-schema REVOKE cannot remove that global default, so remove PUBLIC's
-- default execution grant for postgres-owned functions, then remove the explicit
-- browser-role defaults scoped to the public schema.
alter default privileges for role postgres
  revoke execute on functions from public;

alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated;

commit;
