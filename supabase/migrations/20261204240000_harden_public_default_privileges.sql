-- Secure future public objects created by the school migration owner.
-- Existing table permissions are handled by their dedicated migrations.
-- Existing public sequences are locked down here as well as future sequence defaults.
-- Keep service_role grants intact for server-side Edge Function operations.

begin;

-- Existing sequences can retain grants even after table privileges are revoked.
-- Remove browser-role sequence usage/read/update to prevent direct sequence abuse.
revoke all privileges on all sequences in schema public from public, anon, authenticated;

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
