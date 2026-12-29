#!/usr/bin/env bash
# Runs only on the isolated CI PostgreSQL service.
set -euo pipefail
: "${PGHOST:=127.0.0.1}" "${PGPORT:=5432}" "${PGUSER:=postgres}" "${PGPASSWORD:=postgres}" "${PGDATABASE:=app_sync_test}"
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE
[[ "$PGDATABASE" == app_sync_test ]] || exit 1
sql() { psql -XAtq -v ON_ERROR_STOP=1 "$@"; }
writer="" reader=""
cleanup() {
  for pid in "$reader" "$writer"; do
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  done
}
trap cleanup EXIT
cursor="$(sql -c 'SELECT pg_current_snapshot()::text')"
[[ "$cursor" =~ ^[0-9]+:[0-9]+:[0-9,]*$ ]]
sql -c "INSERT INTO private.app_sync_changes_v2 (transaction_id,table_name,operation,record_id,new_class_name,changed_at)
 VALUES (pg_current_xact_id(),'students','UPDATE',999999,'__retention_race__',clock_timestamp()-interval '40 days')"
# Freeze the reader at the feed relation, after it has read the initial floor.
# The production cleanup does not take this table lock; it is test orchestration only.
PGAPPNAME=retention-race-writer sql -c "BEGIN; LOCK TABLE private.app_sync_changes_v2 IN ACCESS EXCLUSIVE MODE;
 SELECT pg_sleep(10);
 SELECT private.prune_app_sync_changes_v2(clock_timestamp()-interval '30 days',5000); COMMIT;" >/tmp/retention-race-writer.log 2>&1 &
writer=$!
for attempt in $(seq 1 30); do
  ready="$(sql -c "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a USING(pid)
    WHERE a.application_name='retention-race-writer' AND l.relation='private.app_sync_changes_v2'::regclass
      AND l.mode='AccessExclusiveLock' AND l.granted")"
  [[ "$ready" == 1 ]] && break
  sleep .2
done
[[ "$ready" == 1 ]] || { cat /tmp/retention-race-writer.log; exit 1; }
PGAPPNAME=retention-race-reader sql -c "SELECT public.get_app_sync_change_feed_v2(
 '$cursor',ARRAY['__retention_race__']::text[],ARRAY[]::text[],ARRAY[]::text[],100)->>'reason'" >/tmp/retention-race-reader.log 2>&1 &
reader=$!
for attempt in $(seq 1 30); do
  blocked="$(sql -c "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a USING(pid)
    WHERE a.application_name='retention-race-reader' AND l.relation='private.app_sync_changes_v2'::regclass AND NOT l.granted")"
  [[ "$blocked" == 1 ]] && break
  sleep .2
done
[[ "$blocked" == 1 ]] || { cat /tmp/retention-race-reader.log; exit 1; }
wait "$writer"; writer=""
wait "$reader"; reader=""
[[ "$(cat /tmp/retention-race-reader.log)" == cursor_before_feed ]] || { cat /tmp/retention-race-reader.log; exit 1; }
echo "Retention race: stale cursor safely reset after concurrent metadata deletion."
