# Exam control post-1186 performance and cleanup audit — 2026-12-31

Baseline: `bf85e10318d22b03ec1f4c8049a622561a179557` (merged PR #1186). Scope: explicit viewer entry, home integration, distribution manager, interactive editor, independent reserve and printing. No SQL, Edge deployment, production data or permission changes.

## Request budget
| Isolated scenario | Before | After |
|---|---:|---:|
| Explicit viewer open, current authorized get_state metadata | 2 POST | 1 POST |
| Four such openings | 8 POST | 4 POST |
| 20 unrelated teacher-permission modal class transitions, dashboard and Alerts visible, no legacy permission fields | 20 get_access + 20 get_control_settings | 0 of either |
| Admin or standalone initial authorization | get_access then get_state | unchanged |
| Legacy viewer response without complete access metadata | 2 POST | 2 POST |

The modal baseline was run using the actual original integration source via EXAM_INTEGRATION_TEST_SOURCE; the new assertion deliberately failed on the baseline with 20 + 20 and passed on the candidate with 0 + 0. Viewer budget is the original boot control flow vs the new helper executed against the actual gateway extracted into a mock VM with synthetic data. These are endpoint request counts, not billable Log Query bytes or a school-wide percentage. Current get_state independently enforces live session, view access and authoritative freeze status. Legacy metadata requires the existing live get_access fallback; failed/frozen state cannot hydrate. Admin and standalone continue to authorize before fetching state. Concurrent home reads share only an identical token's pending request, never cached permission decisions. Stale responses from a prior token are ignored.

A read-only aggregate log sample (2026-12-30 20:00–21:00 UTC) yielded four matching function-edge log events. This low-activity hour is not a reliable billing baseline. Compare comparable active exam days after an explicitly approved merge; measure endpoint counts, RPC calls, transferred bytes and Supabase billed Logs Query independently. Do not extrapolate mock percentages to billing.

## Removed private unreachable code
Nine declarations, each had one identifier occurrence in its own closed module, no export or call. Removed 86 lines / 4198 JS characters (not bytes): reserve `loadSelection`; print `normalizedStageIds`, `formatDuration`, `renderRoot`, `cloudIsSynced`; interactive `violationSet`, `clearFloorDutyForDate`, `crossDutyFindRecord`; distribution `updateReleasePolicy`. No allocation, validation, fairness, independent duty save, print model or actual PDF export logic removed. Retained uncertain dynamic handlers and CSS.

## Existing efficiency protections retained
- Existing five-minute visible access checks and conditional revision read; local edits protected, offline recovery and cross-device revision reconciliation unchanged.
- Print center uses locally prepared snapshots/assets; no new database queries. Retain font/PDF safeguards and official approval gates.
- Interactive invalidation hints must be followed by authorized reads; no caching of session/role decisions.
- Freeze write no longer immediately reads its settings twice. Observer targets only the changed UI region; initial load, focus and visibility continue to recheck.
- New four-section stylesheet/script are in static exam precache; versioned changed assets and cache namespaces synchronized. No API response cached.

## Regression and release gate
Local isolated idle requests suite: 18 passed; external assets/print diagnostics, assignment movement, free-day auto-cover and SW navigation passed. Added two browser cases for modern viewer boot and denial; full CI required before approval. The overlapping earlier draft #1142 boot optimization is carried forward on this baseline; do not merge both independent implementations. No merge, Edge deployment or SQL without explicit permission.

## Remaining opportunities
Profile actual exam-day use before tuning further. Measure state read size vs changed revisions, write concurrency and print preview timing separately. Do not reduce access/freeze revalidation cadence, change save semantics, trim official data or delete uncertain code solely to reduce counts.
