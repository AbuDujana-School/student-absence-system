# Student Affairs production compatibility checkpoint

**Evidence date:** 2027-01-01  
**Production project:** ylsocrvwqibptuwfzbke  
**Production Edge Function:** student-affairs  
**Observed deployed version:** 108  
**Source baseline:** repository main at 5b0457a5bcbb223fceec907d9cb9f9ac490bfe3e

## Confirmed compatibility gap

A read-only comparison of the deployed student-affairs function with repository main found 46 action handlers in the deployed version and 53 in the current source. The following seven actions exist in the frontend/current source but were absent from deployed version 108:

- admin_pin_sync
- admin_rotate_pin
- admin_force_rotate_pin
- teacher_change_own_pin
- teacher_rotate_own_pin
- admin_rotate_beneficiary_pin
- app_duty_report_write

This is a code/version compatibility finding. No live request was submitted to test or mutate any school account or duty report. The expected runtime behavior of the older function for these requests is its unknown-action response; this has not been exercised against production.

## Purpose of the contract test

tests/student_affairs_edge_frontend_contract.test.mjs locks the source-level contract between:

1. The actions sent by the current browser application.
2. The corresponding authenticated handlers in student-affairs.
3. The service-role-only SQL functions required by PIN rotation.
4. The authenticated duty-report writer and its row ownership / review-state rules.
5. The post-verification nature of the final credential-table lockdown migration.

The test runs only against checked-out repository files. It does not connect to Supabase or alter production data.

## Required production rollout sequence — separate approvals required

The PR is a source and test guardrail only. It does **not** deploy Edge Functions or run SQL.

1. Confirm that the reviewed student-affairs source and its imported modules are compatible with the production schema and the currently deployed function baseline. Do not replace the function blindly with a full source version if it contains unrelated newer features or RPC dependencies.
2. Apply 20270101090000_prepare_secure_school_write_rpcs.sql only after an approved rollout plan and isolated PostgreSQL validation. It introduces the two server-side PIN rotation RPCs while retaining existing browser grants.
3. Deploy only the reviewed student-affairs function bundle with its exact required dependencies. Preserve verify_jwt=false as the currently observed deployed setting; do not alter other Edge functions or configuration drift as part of this rollout.
4. Verify app login/session, administrator PIN rotation, forced default-PIN transition, teacher voluntary and forced PIN changes, beneficiary PIN reset, duty-report insert/replay/review, and offline queue retention using controlled test accounts/records. Never use real school accounts or live school records as test fixtures.
5. Apply 20270101100000_lock_public_school_credential_tables.sql only after the new Edge paths and already-deployed frontend have passed the compatibility checks. Its grant/policy changes are a separate, final stage and require a separate explicit approval.
6. Recheck Security Advisor, PostgREST exposure, RLS/grants, and the live feature workflows after each approved stage.

## Preservation boundaries

- No student or teacher rows, attendance, behavior, exam, timetable, result, or duty-report data may be deleted, reset, or reseeded.
- Do not change PIN values, login/session rules, roles, or permissions during this work.
- Preserve PWA/offline credential snapshots, local pending changes, and retry/idempotency semantics.
- Do not deploy teacher-push-subscriptions or alter its production verify_jwt=true setting as part of this work.
- Do not apply the final lockdown migration before its Edge/API dependencies are live and verified.
- Do not expose PINs, hashes, salts, service-role credentials, or token material in logs, comments, CI output, or documentation.

## Current limitation

Passing this contract test proves source-level wiring and guard assertions only. It does not prove that production version 108 has been repaired, that the SQL migrations have been applied, or that any live user journey works. Production remains unchanged until separately authorized deployment and migration steps are completed.

## Frontend access boundary before the final lockdown

A read-only source inspection of the current `index.html` confirms the three tables locked by the final migration have dedicated browser-to-Edge routing:

- Reads of `teachers`, `school_settings`, and `duty_reports` are included in `APP_DATA_GATEWAY_READ_TABLES`. `fetchAllPaginated` calls `app_data_gateway_read` with the application session token and returns the collected rows before reaching its generic PostgREST read path.
- Writes to `teachers` are routed through `secureTeacherDirectoryUpsert` and authenticated beneficiary actions.
- Writes to `duty_reports` are routed through `secureDutyReportWrite` and the dedicated `app_duty_report_write` Edge action.
- The `admin_pin` row in `school_settings` is routed through `secureAdminPinSync` and `admin_pin_sync`; other enabled setting keys use the authenticated data gateway. Unsupported writes throw and remain local instead of falling back to anon REST.

A regression test now guards this routing order and the absence of a public REST fallback for these three tables.

**Deployment blocker remains:** production version 108 is missing `app_duty_report_write` and `admin_pin_sync` (among the seven listed actions). Applying the final lockdown while that version remains deployed would revoke the old browser path before its replacement exists. Duty-report cloud writes and administrator PIN snapshot synchronization would fail, though the frontend's existing local-pending-change behavior should retain unsent changes. Therefore the final lockdown stays blocked until the selective Edge bundle is deployed and verified against controlled synthetic/test accounts.

## Read-only production schema check

A second metadata-only check of the production schema confirmed:

- `duty_reports` has the exact columns selected and written by `secure_school_writes.ts`; its `id` is the primary key.
- `classes.name`, `teachers.name`, and `school_settings.key` each have unique indexes.
- `teachers` includes `role`, `permissions`, `pin_hash`, `pin_salt`, and `must_change_pin`.
- `school_settings.value` is `jsonb`.
- `app_sessions` and `student_affairs_sessions` contain the principal identity fields needed for scoped revocation.
- The two PIN-rotation RPCs are not yet installed in production; the preparation migration is their only confirmed missing schema dependency for these new actions.

This was an `information_schema` / index metadata inspection only. No table rows, PIN values, hashes, salts, session tokens, or duty-report contents were read.
