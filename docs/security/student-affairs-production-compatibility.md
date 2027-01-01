# Student Affairs production compatibility checkpoint

**Evidence date:** 2027-01-01  
**Production project:** ylsocrvwqibptuwfzbke  
**Production Edge Function:** student-affairs  
**Current deployed version:** 109  
**Deployed source baseline:** repository main at e858debb75a15bd0a804fa491a57b2123d05e80e  
**Deployment verification:** all 32 deployed files match their corresponding repository source files exactly; `verify_jwt=false` preserved.

## Historical compatibility gap — resolved in the 2027-01-01 rollout

A read-only comparison at the start of the rollout found 46 action handlers in production version 108 while the repository source contained 53. The following seven actions were absent from v108 and have now been deployed in v109:

- admin_pin_sync
- admin_rotate_pin
- admin_force_rotate_pin
- teacher_change_own_pin
- teacher_rotate_own_pin
- admin_rotate_beneficiary_pin
- app_duty_report_write

This was a code/version compatibility finding; no request was made to v108 to test or mutate any school account or duty report. The missing handlers are now present in v109. Their complete live business flows still require controlled functional verification.

## Purpose of the contract test

tests/student_affairs_edge_frontend_contract.test.mjs locks the source-level contract between:

1. The actions sent by the current browser application.
2. The corresponding authenticated handlers in student-affairs.
3. The service-role-only SQL functions required by PIN rotation.
4. The authenticated duty-report writer and its row ownership / review-state rules.
5. The post-verification nature of the final credential-table lockdown migration.

The test runs only against checked-out repository files. It does not connect to Supabase or alter production data.

## Production rollout record and remaining gates

Completed production steps:

1. Compared the deployed v108 source and production schema with the repository source and confirmed the required helper modules and all RPC dependencies.
2. Applied `20270101090000_prepare_secure_school_write_rpcs.sql` to production. Supabase recorded it as migration version `20270101191855` (`prepare_secure_school_write_rpcs`).
3. Verified both RPCs exist and are executable by `service_role` only; `anon` and `authenticated` cannot execute either RPC.
4. Deployed `student-affairs` as v109 using the 30-file production baseline plus the reviewed current source modules and two required helper files. A subsequent comparison confirmed all 32 deployed files match repository `main` exactly. `verify_jwt=false` was preserved. No other Edge Function was deployed.

Remaining gates:

5. Verify app login/session, administrator PIN rotation, forced default-PIN transition, teacher voluntary and forced PIN changes, beneficiary PIN reset, duty-report insert/replay/review, and offline queue retention with controlled test accounts and synthetic records in a dedicated test environment. Do not use real school accounts or live school records as fixtures. No post-deployment request to v109 was visible in the reviewed 15-minute log window, so live business-flow verification is not claimed.
6. Apply `20270101100000_lock_public_school_credential_tables.sql` only after the new Edge paths and already-deployed frontend pass those compatibility checks. This grant/policy change is a separate final stage and still requires its own explicit authorization.
7. Recheck Security Advisor, PostgREST exposure, RLS/grants, and live feature workflows after the final stage.

## Preservation boundaries

- No student or teacher rows, attendance, behavior, exam, timetable, result, or duty-report data may be deleted, reset, or reseeded.
- Do not change PIN values, login/session rules, roles, or permissions during this work.
- Preserve PWA/offline credential snapshots, local pending changes, and retry/idempotency semantics.
- Do not deploy teacher-push-subscriptions or alter its production verify_jwt=true setting as part of this work.
- Do not apply the final lockdown migration before its Edge/API dependencies are live and verified.
- Do not expose PINs, hashes, salts, service-role credentials, or token material in logs, comments, CI output, or documentation.

## Current limitation

The source contract and PostgreSQL 17 integration tests passed before merge. Production now has the preparation RPC migration and `student-affairs` v109. An unauthenticated v109 session-denial smoke test has passed, but no authenticated end-to-end business-flow test has yet been performed against v109; do not treat deployment or source-level tests as proof that real user journeys have passed. The final table privilege lockdown remains unapplied.

## Frontend access boundary before the final lockdown

A read-only source inspection of the current `index.html` confirms the three tables locked by the final migration have dedicated browser-to-Edge routing:

- Reads of `teachers`, `school_settings`, and `duty_reports` are included in `APP_DATA_GATEWAY_READ_TABLES`. `fetchAllPaginated` calls `app_data_gateway_read` with the application session token and returns the collected rows before reaching its generic PostgREST read path.
- Writes to `teachers` are routed through `secureTeacherDirectoryUpsert` and authenticated beneficiary actions.
- Writes to `duty_reports` are routed through `secureDutyReportWrite` and the dedicated `app_duty_report_write` Edge action.
- The `admin_pin` row in `school_settings` is routed through `secureAdminPinSync` and `admin_pin_sync`; other enabled setting keys use the authenticated data gateway. Unsupported writes throw and remain local instead of falling back to anon REST.

A regression test now guards this routing order and the absence of a public REST fallback for these three tables.

## Post-deployment v109 session-denial smoke test

On 2027-01-01 at approximately 19:29 UTC, a free GitHub Actions smoke workflow sent two read-only `app_data_gateway_read` requests to the production `student-affairs` endpoint for the `students` table:

- No application session token.
- A synthetic, non-existent application session token.

Both requests returned HTTP `401`. The Supabase `function_edge_logs` stream independently recorded exactly two requests on Edge version `109`, both with status `401`, at 19:29:27–19:29:29 UTC. The workflow run is [53188039701](https://github.com/AbuDujana-School/student-absence-system/actions/runs/53188039701).

This verifies that the deployed v109 handler is serving requests and rejects absent/unknown app sessions before returning school data. The requests used no real account, issued no write action, and returned no student rows.

**Scope limitation:** this is an unauthenticated denial-path check only. It does not verify successful authenticated login, authorized reads, PIN rotation, beneficiary actions, duty-report writes/retries/review, or offline-queue replay. Those remain unverified end-to-end.

**Final-lockdown gate remains:** v109 now includes `app_duty_report_write`, `admin_pin_sync`, and the other five missing actions. The final migration is deliberately not applied yet: direct browser grants on `teachers`, `school_settings`, and `duty_reports` are still present. Before revoking them, verify the v109 routes with dedicated test identities and synthetic records, including offline retries and reviewed-duty-report replay. Do not use real school records for this test.

## Read-only production schema check

A second metadata-only check of the production schema confirmed:

- `duty_reports` has the exact columns selected and written by `secure_school_writes.ts`; its `id` is the primary key.
- `classes.name`, `teachers.name`, and `school_settings.key` each have unique indexes.
- `teachers` includes `role`, `permissions`, `pin_hash`, `pin_salt`, and `must_change_pin`.
- `school_settings.value` is `jsonb`.
- `app_sessions` and `student_affairs_sessions` contain the principal identity fields needed for scoped revocation.
- The two PIN-rotation RPCs are installed in production and restricted to `service_role`; the verification query confirmed no execute privilege for `anon` or `authenticated`.

This was an `information_schema` / index metadata inspection only. No table rows, PIN values, hashes, salts, session tokens, or duty-report contents were read.

## Additional database HTTP-extension ACL finding (pg_net)

Read-only production metadata inspection on 2027-01-01 found:

- PostgreSQL is `17.11.0.011`; installed `pg_net` is `0.20.4`.
- The extension catalog namespace is `public`, and `pg_net` is marked non-relocatable. Its HTTP objects live in schema `net`.
- Schema `net` grants `USAGE` to `PUBLIC`, `anon`, and `authenticated`; the recorded grantor is `supabase_admin`.
- `net.http_get`, `net.http_post`, and `net.http_delete` have `EXECUTE` granted to `PUBLIC`; the recorded grantor is `supabase_admin`.
- `net.http_request_queue` and `net._http_response` both have RLS disabled and zero policies. Their ACLs grant `PUBLIC` all table privileges (including SELECT, INSERT, UPDATE, DELETE, and TRUNCATE); `anon` and `authenticated` inherit those privileges. The table ACL grantor is `supabase_admin`.
- `net.http_request_queue_id_seq` grants `SELECT` and `UPDATE` to `anon` and `authenticated`.
- The enabled `issue_pg_net_access` DDL event trigger points to `extensions.grant_pg_net_access()`. Its body contains a legacy grant path for much older pg_net versions; the installed 0.20.4 version is outside that version list.
- A metadata-only scan found no application-defined database function (outside the extension helper) whose source directly calls `net.http_*`.

**Exploitability boundary:** these privileges exist at the PostgreSQL role level. The project’s PostgREST exposed-schema setting could not be verified from the available project metadata. An unauthenticated OpenAPI probe stopped with HTTP 401 before PostgREST schema selection, so it did not establish whether `net` is exposed. No `net.http_*` call was attempted and no outbound request was made. Treat this as a significant ACL-hardening risk with REST reachability still unconfirmed, not as evidence of a successful exploit.

**Do not issue a blind REVOKE now.** Supabase’s official guidance explains that older pg_net grants may have been made by `supabase_admin`, so a revoke executed as `postgres` may not take effect until the platform’s pg_net/Postgres upgrade transfers grant ownership. The current installed version is still 0.20.4. Supabase announced pg_net 1.0.0 to stop granting `PUBLIC` access and described the upgrade path and post-upgrade revoke behavior:

- https://supabase.com/changelog/pg-net-1-0-0-stops-granting-public
- https://supabase.com/changelog/pg-net-revoke-sticks

After the project receives the platform upgrade, re-read ACL grantors and privileges. If `anon` or `authenticated` still have `USAGE` on `net`, revoke only those roles after checking Database Webhooks and any platform integration dependencies; keep required server/platform roles intact. No pg_net, schema, grant, extension, webhook, or database object was changed during this inspection.

## Teacher Push function JWT-setting drift and production smoke evidence

A read-only comparison found an existing configuration drift:

- Repository `supabase/config.toml` declares `[functions.teacher-push-subscriptions]` with `verify_jwt = false`.
- Production currently has `teacher-push-subscriptions` version `11` with `verify_jwt = true`.
- The browser module `teacher-lesson-notifications.js` sends the project publishable key in both `apikey` and `Authorization: Bearer` headers, and sends the separate school app-session token in `x-app-session`.
- A free production smoke request used the same public-key header pattern and a synthetic unknown `x-app-session` token, requesting only `public_key`. The response was HTTP `401` with the function's Arabic invalid/expired teacher-session message. The Supabase Edge logs recorded one request on version `11` at `2027-01-01T19:43:41.422Z`, HTTP `401`.
- The test therefore reached the Edge handler's app-session authorization path; the mismatch did not block this request at the JWT gateway.

**Scope limitation:** no real teacher session, push subscription, public VAPID key response, test push, or notification delivery was exercised. This does not prove the full teacher notification workflow. No `verify_jwt` setting was changed. Preserve the production setting until a dedicated authorized test of authenticated subscription/history/control actions and the notification scheduler establishes the intended configuration.

## v109 unauthenticated write-action denial smoke test

A free GitHub Actions run on 2027-01-01 at 19:46:33–19:46:34 UTC sent eight requests to production `student-affairs v109`, each with the public publishable key but **without** an application-session Authorization header:

- `admin_pin_sync`
- `admin_rotate_pin`
- `admin_force_rotate_pin`
- `teacher_change_own_pin`
- `teacher_rotate_own_pin`
- `app_duty_report_write`
- `admin_create_beneficiary`
- `admin_rotate_beneficiary_pin`

The five administrator/teacher PIN actions returned HTTP `403`; duty-report write and both beneficiary management actions returned HTTP `401`. The complete workflow succeeded: [run 53190094711](https://github.com/AbuDujana-School/student-absence-system/actions/runs/53190094711).

This confirms the deployed handlers exist and reject unauthenticated callers before processing write payloads. No session was supplied, no school rows were inserted or updated, and no PIN or beneficiary operation ran.

**Scope limitation:** this is a denial-path check only. It does not establish that authorized writes, review flows, or offline replays succeed.

## SECURITY DEFINER function metadata check

A read-only catalog audit on production counted 23 application `SECURITY DEFINER` functions across `public` (20) and `private` (3):

- All 23 have an explicit `search_path` function configuration.
- None grants `EXECUTE` to `PUBLIC`.
- None grants `EXECUTE` to `anon` or `authenticated`.

This finding covers application functions in the two schemas above only. It excludes extension-owned objects such as `net.http_*`, whose separate ACL risk is documented in the pg_net section. No function was invoked or modified.
