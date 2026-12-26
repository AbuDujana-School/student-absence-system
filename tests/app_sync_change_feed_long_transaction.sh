#!/usr/bin/env bash
set -euo pipefail

: "${PGHOST:=127.0.0.1}"
: "${PGPORT:=5432}"
: "${PGUSER:=postgres}"
: "${PGPASSWORD:=postgres}"
: "${PGDATABASE:=app_sync_test}"
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE

marker="__sync_feed_longtx_${GITHUB_RUN_ID:-local}_${GITHUB_RUN_ATTEMPT:-1}__"
app_name="app-sync-long-transaction-probe"
long_pid=""

cleanup() {
  if [[ -n "$long_pid" ]] && kill -0 "$long_pid" 2>/dev/null; then
    kill "$long_pid" 2>/dev/null || true
    wait "$long_pid" 2>/dev/null || true
  fi
  psql -Xq -v ON_ERROR_STOP=1 -c \
    "DELETE FROM public.students WHERE class_name = '$marker' OR class_name = '$marker-later';
     DELETE FROM public.attendance WHERE record_key = '$marker-attendance';" \
    >/dev/null 2>&1 || true
}
trap cleanup EXIT

base_cursor="$(psql -XAt -v ON_ERROR_STOP=1 -c \
  "SELECT baseline_cursor FROM private.app_sync_feed_state WHERE singleton = true")"
if [[ ! "$base_cursor" =~ ^[0-9]{1,20}:[0-9]{1,20}:[0-9]{0,20}(,[0-9]{1,20})*$ ]]; then
  echo "The transaction-safe feed baseline snapshot is missing or invalid." >&2
  exit 1
fi

# Session A writes an event, then deliberately remains open. Its transaction ID
# is therefore the snapshot xmin while Session B commits a later transaction.
PGAPPNAME="$app_name" psql -Xq -v ON_ERROR_STOP=1 -c \
  "BEGIN;
   INSERT INTO public.students(class_name, student_name)
   VALUES ('$marker', '$marker-student');
   SELECT pg_advisory_lock(80465121);
   SELECT pg_sleep(30);
   COMMIT;" >/tmp/app-sync-long-transaction-probe.log 2>&1 &
long_pid=$!

sleep 2
ready="$(psql -XAt -v ON_ERROR_STOP=1 -c \
  "SELECT count(*)
     FROM pg_locks l
     JOIN pg_stat_activity a ON a.pid = l.pid
    WHERE l.locktype = 'advisory'
      AND l.granted
      AND l.classid = 0
      AND l.objid = 80465121
      AND l.objsubid = 1
      AND a.application_name = '$app_name'
      AND a.state = 'active'")"
if [[ "$ready" -lt 1 ]]; then
  echo "The delayed transaction did not reach its post-insert advisory-lock phase." >&2
  cat /tmp/app-sync-long-transaction-probe.log >&2 || true
  exit 1
fi

# Session B writes attendance while Session A holds a student revision row.
# The two per-table revision counters are independent, so Session B can commit
# before Session A without waiting on the same revision-row lock.
psql -Xq -v ON_ERROR_STOP=1 -c \
  "INSERT INTO public.attendance(record_key, date_str, class_name, period, records)
   VALUES ('$marker-attendance', '2026-12-26', '$marker', 1, '{}'::jsonb);"

first_cursor="$(psql -XAt -v ON_ERROR_STOP=1 -c \
  "SELECT public.get_app_sync_change_feed_v2(
     '$base_cursor', ARRAY['$marker']::text[], ARRAY['$marker']::text[], ARRAY[]::text[], 100
   )->>'cursor'")"
first_count="$(psql -XAt -v ON_ERROR_STOP=1 -c \
  "SELECT (public.get_app_sync_change_feed_v2(
     '$base_cursor', ARRAY['$marker']::text[], ARRAY['$marker']::text[], ARRAY[]::text[], 100
   )->>'count')::integer")"

if [[ ! "$first_cursor" =~ ^[0-9]{1,20}:[0-9]{1,20}:[0-9]{0,20}(,[0-9]{1,20})*$ || "$first_count" -ne 1 ]]; then
  echo "First page diagnostics: count=$first_count cursor=$first_cursor" >&2
  psql -XAt -v ON_ERROR_STOP=1 -c \
    "SELECT transaction_id::text, table_name, operation, new_student_name
       FROM private.app_sync_changes_v2
      WHERE old_class_name = '$marker' OR new_class_name = '$marker'
      ORDER BY transaction_id, id" >&2 || true
  echo "The feed did not defer exactly the in-flight transaction while returning the later committed row." >&2
  exit 1
fi
first_event="$(psql -XAt -v ON_ERROR_STOP=1 -c \
  "SELECT (public.get_app_sync_change_feed_v2(
     '$base_cursor', ARRAY['$marker']::text[], ARRAY['$marker']::text[], ARRAY[]::text[], 100
   )->'changes'->0->>'table_name') || ':' || (public.get_app_sync_change_feed_v2(
     '$base_cursor', ARRAY['$marker']::text[], ARRAY['$marker']::text[], ARRAY[]::text[], 100
   )->'changes'->0->>'new_record_key'")"
if [[ "$first_event" != "attendance:$marker-attendance" ]]; then
  echo "The first response did not return the later committed attendance transaction: $first_event" >&2
  exit 1
fi

wait "$long_pid"
long_pid=""

# After Session A commits, only its previously deferred row must be returned.
# The later committed row was already delivered by the first snapshot response.
second_count="$(psql -XAt -v ON_ERROR_STOP=1 -c \
  "SELECT (public.get_app_sync_change_feed_v2(
     '$first_cursor', ARRAY['$marker']::text[], ARRAY['$marker']::text[], ARRAY[]::text[], 100
   )->>'count')::integer")"

if [[ "$second_count" -ne 1 ]]; then
  echo "Expected only the previously in-flight transaction after it committed; got $second_count." >&2
  exit 1
fi
second_name="$(psql -XAt -v ON_ERROR_STOP=1 -c \
  "SELECT public.get_app_sync_change_feed_v2(
     '$first_cursor', ARRAY['$marker']::text[], ARRAY['$marker']::text[], ARRAY[]::text[], 100
   )->'changes'->0->>'new_student_name'")"
if [[ "$second_name" != "$marker-student" ]]; then
  echo "The second response did not return the previously in-flight transaction." >&2
  exit 1
fi

echo "Transaction-safe sync cursor concurrency test passed."
