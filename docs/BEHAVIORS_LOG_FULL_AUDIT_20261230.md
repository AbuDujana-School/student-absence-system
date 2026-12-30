# Full Backend Audit: `behaviors` Log (`student-affairs` v101 vs `main`, 2026-12-30)

Scope: line-by-line review of all behavior-related backend modules (`report_policy.ts`, `app_data_gateway_policy.ts`, `app_data_gateway_handler.ts`, `app_data_gateway_write.ts`, `app_data_gateway_resolver.ts`, `analytics_batch_fetch.ts`, `notice_issue_fetch.ts`, `supervision_trend_fetch.ts`, and `index.ts`). `exam-control` was not touched.

## 1. Bugs Found

1. **Phantom `"undefined"` / `"null"` behavior types in `report_policy.ts` (`behaviorTypesFromRecord`) — FIXED in this PR:**
   - Previously, `raw = [record.type]` followed by `raw.map(String)` converted `null`/`undefined` into literal `"null"`/`"undefined"`, which passed `type && type !== "normal"` and counted empty/note-only objects as behavior violations.
   - Fixed by filtering out `null`/`undefined` and trimming whitespace before checking `type && type !== "normal"`.
2. **Non-deterministic ordering & silent truncation at 5,000 rows (`student-affairs/source/index.ts` L2944–L2946):**
   - Orders only by `date_str DESC` without `class_name, record_key` tie-breakers, and silently stops at `.limit(5000)` without warning if truncated.

## 2. Redundant / Long-Query Issues Found

1. **Missing `(class_name, record_key)` indexes for gateway reads — FIXED in this PR (migration file):**
   - `app_data_gateway_handler.ts` queries `WHERE class_name = ANY($1) ORDER BY record_key ASC`.
   - Production baseline (before reset): `behaviors` took `10,201.81 ms` (295 calls) and `attendance` took `19,053.00 ms` (2,135 calls).
   - Added `idx_behaviors_class_record_key` and `idx_attendance_class_record_key`.
2. **Per-class `HEAD` count fallback storm (`analytics_batch_fetch.ts`):**
   - When `batchIsComplete` is false, `fetchBehaviorCounts` loops per class with `HEAD` count queries (contributed to `9,279` calls each on `behaviors` and `attendance`).
3. **Synchronous audit-event insert blocking report view (`source/index.ts` L2964):**
   - `mode === "view"` blocks the HTTP response waiting for `student_affairs_activity_events.insert(...)` after already fetching up to 5,000 rows.
4. **Already-resolved historical `anon` spike:**
   - Verified on production (`2026-12-29`): `anon` now has zero grants on `behaviors`, `attendance`, and `students`. All `SELECT *` `anon` stats (`89.9 s` on `behaviors`) were historical and `pg_stat_statements` was reset cleanly on `2026-12-29 18:07:03+00`.

## 3. Critical Missing Deployment Gap

Live Supabase **`student-affairs` v101** is behind GitHub `main`:
- Missing `app_data_gateway_delta.ts` (17,026 bytes — delta sync present on `main`).
- Missing `attendance_report_fetch.ts` (2,561 bytes — present on `main`).
- `index.ts` on `main` is `202,148` bytes vs `190,887` bytes in live v101.
- `app_data_gateway_write.ts` on `main` is `5,245` bytes vs `3,943` bytes in live v101.
- `analytics_batch_fetch.ts` on `main` is `4,392` bytes vs `5,993` bytes in live v101.

Deploying the updated `student-affairs` Edge Function from `main` (after merging approved PRs) is the highest-leverage step to bring delta sync and trimmed analytics live.
