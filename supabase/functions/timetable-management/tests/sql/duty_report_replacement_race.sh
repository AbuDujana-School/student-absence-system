#!/usr/bin/env bash
set -euo pipefail
: "${DATABASE_URL:?isolated DATABASE_URL required}"
# The workflow defines its own localhost Postgres service. Refuse anything else.
case "$DATABASE_URL" in postgres://postgres:postgres@localhost:5432/duty_replacement_test) ;; *) exit 2;; esac
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
set role service_role;
insert into public.duty_reports(id,date_str,period,class_name,reported_by,status)
values('race-original','2026-12-07',5,'1/9','Race Reporter','pending');
SQL
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At <<'SQL' >"$dir/a" &
begin;
set local role service_role;
select public.replace_duty_report_v1('Race Reporter','2026-12-07','الاثنين',5,'00000000-0000-0000-0000-000000000021','[{"id":"race-original","class_name":"1/9","status":"pending"}]','[{"class_name":"2/9","teacher_name":"A","subject":"A"}]','[]')->>'ok';
select pg_sleep(1);
commit;
SQL
a=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At <<'SQL' >"$dir/b" &
begin;
set local role service_role;
select public.replace_duty_report_v1('Race Reporter','2026-12-07','الاثنين',5,'00000000-0000-0000-0000-000000000022','[{"id":"race-original","class_name":"1/9","status":"pending"}]','[{"class_name":"3/9","teacher_name":"B","subject":"B"}]','[]')->>'ok';
commit;
SQL
b=$!
wait "$a"; wait "$b"
cat "$dir/a" "$dir/b"
test "$(awk '$0=="true"{n++} END{print n+0}' "$dir/a" "$dir/b")" = 1
test "$(awk '$0=="false"{n++} END{print n+0}' "$dir/a" "$dir/b")" = 1
test "$(psql "$DATABASE_URL" -At -c "select count(*) from public.duty_reports where reported_by='Race Reporter' and period=5")" = 1
test "$(psql "$DATABASE_URL" -At -c "select count(*) from public.duty_report_revision_history where reported_by='Race Reporter' and period=5")" = 1
