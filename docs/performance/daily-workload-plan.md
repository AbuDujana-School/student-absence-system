# Daily school workload — PERF-90-ABUDUJANA-2026-12-26

Exam viewer #1142 deferred by owner. No exam changes. Target 95% overall reduction is aspirational, not measured. No production SQL changes, Edge deployments or scheduler changes without separate approval.

## Read-only observation, 2026-12-28
Statistics reset 2026-11-04 18:37:34 UTC; four deallocations. Cumulative observations, not November-only billing. First-match query-text classification is approximate and not a UI-module attribution.
| Area | Calls | Execution seconds |
|---|---:|---:|
| timetable | 73843 | 281.64 |
| attendance | 31243 | 159.39 |
| behaviors | 20864 | 146.71 |
| students | 7648 | 48.81 |
| reserve | 9466 | 18.29 |
| morning assembly | 609 | 1.52 |
| exam (deferred) | 11007 | 78.31 |
| other | 1966992 | 1608.59 |

Full unfiltered attendance and behavior reads account for 6672 and 6659 executions respectively. Weekly timetable cell reads are another major hotspot. Investigate other by normalized query ID and safe classification before attributing to any module.

## Execution order
1. Validate deployment readiness of merged #1141 and #1145; protect live permissions, offline dirty edits, transfer tombstones and two-device conflicts. No production activation yet. Bound private feed retention with safe cursor reset and isolated concurrent tests before activation.
2. Audit admin dashboard and student affairs read paths; avoid duplicate reads, use existing scoped manifest/delta and date filters; preserve print/report results. Never cache authorization.
3. Verify timetable #1140 effect and reserve candidate reads; keep 40-minute teacher timetable refresh and no manual refresh. Preserve eligibility and assignments.
4. Audit morning assembly only after larger hotspots; preserve ledger, cutoff and duplicate prevention.
5. Compare five equivalent school days before/after activation. Capture calls, execution time, rows, I/O, WAL and separate billing/log-query metrics. No claim of savings from cumulative counters.

## Measurement
Use daily-workload-snapshot.sql manually, once at each matched boundary. Match query_id, role_id and toplevel. Reject comparisons across reset, counter decrease or changed deallocation count; report missing/new query IDs and classification limitations. Subtract counters, not averages. Normalize by comparable school-day duration and workload. Percent reduction = 100 * (baseline - observed) / baseline, only for positive baseline. Never equate SQL execution seconds to billing or Log Query usage. No automated polling or production modifications.
