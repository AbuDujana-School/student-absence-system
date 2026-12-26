# Optional lesson notification scheduler activation

This is an opt-in operator procedure, **not an automatically applied migration**. No production execution is authorized by this draft. Supabase CLI was unavailable for generating a migration locally. Review and convert to a timestamped migration using the supported CLI workflow before any automated deployment, or explicitly approve the operator procedure.

## What changes
- Keep the administrator's existing `teacher_lesson_notifications` setting and its existing UI/authentication unchanged.
- Stop the exact named minute cron job when notifications are explicitly disabled, and resume only a job paused by this mechanism when enabled.
- Provide owner-only maintenance pause/release helpers. An explicit maintenance marker wins over setting changes; release restores the state that applied before maintenance, then follows the live setting.
- Serialize the existing cron setup and activation reconciliation; run setup as a transaction so a failed reconcile cannot leave a half-replaced job.
- Preserve manual maintenance pauses, the existing enabled setting, the minute cadence, the current weekend guard, job command, owner, database, retry windows, and Edge Function's last-moment disable check.
- No public RPC, browser grant, storage of credentials, deletion of school records, or change to any other job.

## Review and verification before any production step
1. Verify the existing job exactly once, its owner is the installing DB role, schedule is `* * * * *`, and its command still includes the dispatcher endpoint and existing explicit-false guard. Do not print commands or credentials into shared logs.
2. Run the isolated SQL test and then validate on an actual non-production Supabase project using the real pg_cron extension. The repository adds both a synthetic catalog test and a disposable PostgreSQL 16 container test using the real pg_cron extension with no external network and harmless mock commands. Supabase-specific project permissions and dashboard schedule behavior still require staging verification.
3. In staging, toggle the existing setting through the existing authorized General Admin path; ensure disabling stops subsequent cron runs, enabling resumes the same job ID and minute cadence, and no other jobs change. Test operator-maintenance pause both while the job is active and while it is already feature-paused. While the controller is installed, use only the owner-only helpers below for maintenance; a raw `cron.alter_job` cannot reveal a manual pause applied to an already inactive job; use the maintenance helper so its override is recorded. A later setting change re-asserts the pause while the override remains active. Test job replacement and rollback. The setting change and job activation must commit atomically.
4. For maintenance, run as the database owner: `SELECT private.pause_teacher_lesson_notification_cron_for_maintenance();` and, after work is complete, `SELECT private.release_teacher_lesson_notification_cron_maintenance();`. The first helper captures whether the job was already inactive; the release helper preserves that state or returns to the current notification setting. Neither helper is exposed to browser or service roles.
5. Preserve the existing in-job SQL guard and Edge guard even after enabling this optional mechanism. A job already in flight at disable time is not canceled; the existing Edge last-moment check remains in force.
6. Obtain the owner's specific approval before applying any operator SQL in production. Restore using the named rollback procedure, which removes only these private triggers and restores a job paused by this mechanism. Do not delete school data or manually toggle unrelated jobs.

## Measurement
At one run per minute this can avoid up to 1,440 scheduler executions in a full 24-hour **disabled** period, a theoretical 100% reduction of that job's periodic invocations only. It does not show 90% less total usage, billable egress, or database queries across the school; measure the real before/after school-day baseline separately. Use only aggregate counts, not personal data or credential-bearing commands.
