#!/usr/bin/env bash
# Run only inside the disposable pg_cron CI container after the existing real test.
set -euo pipefail
PSQL=(psql -X -U postgres -d postgres -qAt -v ON_ERROR_STOP=1)
query() { "${PSQL[@]}" -c "$1"; }
OP=/workspace/supabase/operations/teacher-lesson-notifications-cron-idle-control.sql
# The previous real test created exactly this target and an unrelated test job.
# Force an ordinary minute cadence for the synthetic wall-clock experiment even
# on a Friday; the synthetic command cannot perform network access.
query "SELECT cron.alter_job(jobid, schedule := '* * * * *', command := 'SELECT 1 /* /functions/v1/send-teacher-lesson-notifications teacher_lesson_notifications */', active := true) FROM cron.job WHERE jobname='teacher-lesson-notifications-every-minute';" >/dev/null
IFS='|' read -r JOB_ID OWNER DATABASE SCHEDULE COMMAND_MD5 <<< "$(query "SELECT jobid, username, database, schedule, md5(command) FROM cron.job WHERE jobname='teacher-lesson-notifications-every-minute';")"
[[ "$JOB_ID" =~ ^[0-9]+$ && "$COMMAND_MD5" =~ ^[0-9a-f]{32}$ ]]
job_definition() { query "SELECT jobid,jobname,username,database,schedule,md5(command) FROM cron.job WHERE jobid=$JOB_ID;"; }
job_active() { query "SELECT active FROM cron.job WHERE jobid=$JOB_ID;"; }
other_jobs() { query "SELECT jobid,jobname,username,database,schedule,active,md5(command) FROM cron.job WHERE jobid <> $JOB_ID ORDER BY jobid;"; }
settings() { query "SELECT key,value FROM public.school_settings ORDER BY key;"; }
success_count() { query "SELECT count(*) FROM cron.job_run_details WHERE jobid=$JOB_ID AND status='succeeded';"; }
run_count() { query "SELECT count(*) FROM cron.job_run_details WHERE jobid=$JOB_ID;"; }

ORIGINAL_DEFINITION="$(job_definition)"
ORIGINAL_OTHER="$(other_jobs)"
ORIGINAL_SETTINGS="$(settings)"
[[ -n "$ORIGINAL_OTHER" && "$(job_active)" == t ]]

run_control() {
  local action="$1" confirmation="$2"; shift 2
  "${PSQL[@]}" -v "action=$action" -v "confirmation=$confirmation" \
    -v "expected_job_id=$JOB_ID" -v "expected_owner=$OWNER" \
    -v "expected_database=$DATABASE" -v "expected_schedule=$SCHEDULE" \
    -v "expected_command_md5=$COMMAND_MD5" "$@" -f "$OP"
}
assert_unchanged() {
  [[ "$(job_definition)" == "$ORIGINAL_DEFINITION" ]]
  [[ "$(other_jobs)" == "$ORIGINAL_OTHER" ]]
}
expect_failure() {
  local reason="$1" before_active before_settings out; shift
  before_active="$(job_active)"
  before_settings="$(settings)"
  if out="$(run_control "$@" 2>&1)"; then
    echo "Expected rejection but command succeeded: $reason" >&2
    exit 1
  fi
  grep -Fq "$reason" <<< "$out" || { echo "$out" >&2; exit 1; }
  [[ "$(job_active)" == "$before_active" && "$(settings)" == "$before_settings" ]]
  assert_unchanged
  echo "Rejected safely: $reason"
}
wait_for_success() {
  local before="$1" stage="$2" start now
  start="$(date +%s)"
  while true; do
    now="$(success_count)"
    if (( now > before )); then
      echo "Actual pg_cron execution observed ($stage): $before -> $now"
      return 0
    fi
    if (( $(date +%s) - start > 100 )); then
      echo "Timed out waiting for real scheduled execution: $stage" >&2
      return 1
    fi
    sleep 3
  done
}

# Negative paths: confirmation, stale snapshot, unrelated ID, wrong owner.
expect_failure 'Explicit matching maintenance confirmation is required' pause INVALID
expect_failure 'Job definition or active state changed' pause PAUSE_DISABLED_NOTIFICATIONS -v "expected_command_md5=00000000000000000000000000000000"
expect_failure 'Job definition or active state changed' pause PAUSE_DISABLED_NOTIFICATIONS -v "expected_job_id=$((JOB_ID+1000))"
expect_failure 'Invalid or unauthorized maintenance snapshot' pause PAUSE_DISABLED_NOTIFICATIONS -v "expected_owner=not_the_owner"
expect_failure 'Job definition or active state changed' pause PAUSE_DISABLED_NOTIFICATIONS -v "expected_schedule=* * * * 0-4,6"
query "CREATE ROLE synthetic_idle_nonowner NOLOGIN;" >/dev/null
if out="$(PGOPTIONS='-c role=synthetic_idle_nonowner' run_control pause PAUSE_DISABLED_NOTIFICATIONS 2>&1)"; then
  echo 'Non-owner unexpectedly performed maintenance' >&2; exit 1
fi
grep -Fq 'Invalid or unauthorized maintenance snapshot' <<< "$out"
[[ "$(job_active)" == t && "$(settings)" == "$ORIGINAL_SETTINGS" ]]
assert_unchanged
echo 'Rejected safely: non-owner'

# Synthetic setting changes are deliberate test fixtures, never production.
query "UPDATE public.school_settings SET value='{\"enabled\":true}'::jsonb WHERE key='teacher_lesson_notifications';" >/dev/null
expect_failure 'Only an explicitly disabled notification service may be paused' pause PAUSE_DISABLED_NOTIFICATIONS
query "UPDATE public.school_settings SET value='{\"enabled\":\"false\"}'::jsonb WHERE key='teacher_lesson_notifications';" >/dev/null
expect_failure 'Only an explicitly disabled notification service may be paused' pause PAUSE_DISABLED_NOTIFICATIONS
query "UPDATE public.school_settings SET value='{}'::jsonb WHERE key='teacher_lesson_notifications';" >/dev/null
expect_failure 'Only an explicitly disabled notification service may be paused' pause PAUSE_DISABLED_NOTIFICATIONS
query "UPDATE public.school_settings SET value='{\"enabled\":false}'::jsonb WHERE key='teacher_lesson_notifications';" >/dev/null
[[ "$(settings)" == "$ORIGINAL_SETTINGS" ]]

# Verify a real scheduled successful execution before pausing.
wait_for_success "$(success_count)" before_pause
run_control pause PAUSE_DISABLED_NOTIFICATIONS >/dev/null
[[ "$(job_active)" == f && "$(settings)" == "$ORIGINAL_SETTINGS" ]]
assert_unchanged
expect_failure 'Job definition or active state changed' pause PAUSE_DISABLED_NOTIFICATIONS

# Drain any execution already dispatched before commit, then observe more than
# a complete minute; no new run may be registered while inactive.
sleep 5
PAUSED_BEFORE="$(run_count)"
sleep 70
PAUSED_AFTER="$(run_count)"
[[ "$PAUSED_AFTER" == "$PAUSED_BEFORE" ]]
echo "Actual paused pg_cron new runs during 70s: $((PAUSED_AFTER-PAUSED_BEFORE))"

# A stale receipt must not restore the wrong job. The approved receipt restores
# the exact same ID, command fingerprint, schedule, owner and database.
expect_failure 'Job definition or active state changed' resume RESUME_APPROVED_PAUSE -v "expected_command_md5=00000000000000000000000000000000"
BEFORE_RESUME="$(success_count)"
run_control resume RESUME_APPROVED_PAUSE >/dev/null
[[ "$(job_active)" == t && "$(settings)" == "$ORIGINAL_SETTINGS" ]]
assert_unchanged
wait_for_success "$BEFORE_RESUME" after_resume
expect_failure 'Job definition or active state changed' resume RESUME_APPROVED_PAUSE
assert_unchanged
[[ "$(settings)" == "$ORIGINAL_SETTINGS" ]]
echo 'Real pg_cron idle control passed: pause, zero new runs, resume, identity, unrelated jobs, setting and rejection cases.'
