-- Keep the public class directory read-only without granting PostgreSQL 17 table-maintenance rights.
-- The school UI needs SELECT on classes; browser roles do not need VACUUM/ANALYZE,
-- CLUSTER, REFRESH MATERIALIZED VIEW, REINDEX, or LOCK TABLE capabilities.

begin;

do $revoke_browser_maintain$
begin
  if current_setting('server_version_num')::integer >= 170000 then
    execute 'revoke maintain on table public.classes from public, anon, authenticated';
  end if;
end
$revoke_browser_maintain$;

commit;
