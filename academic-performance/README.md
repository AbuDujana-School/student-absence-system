# Academic Performance — Isolated Foundation

This development increment establishes the independent technical foundation for **التحصيل الدراسي وتحليل الأداء المدرسي** inside Abu Dujana School's existing application.

## Included in this branch
- Standalone Arabic RTL workspace, kept outside `index.html` and the general application sync pipeline.
- A dedicated Web Worker for XLS, XLSX, XLSM, and XLSB workbooks with multiple worksheets, SHA-256 fingerprints, resource limits, and compact structured extraction.
- Conservative Arabic full-name matching: unique names may match across current class changes; duplicate names use the exact class as a discriminator and remain unresolved when ambiguity persists.
- Detailed-result parsing for student name, score, maximum score, grade, enrolment status, nationality, and serial fields. Aggregate-only reports are not accepted as individual student data.
- Status handling that separates absent, transferred, exempt, withdrawn, and unknown records from counted marks; blank grades are not converted to zero.
- Separate academic-year and two-term archive schema, immutable source/import versions, audit records, private source storage, service-role-only RPCs, and per-teacher subject access grants.
- Subject catalogue seeding from the actual school timetable while preserving the exact timetable label, including the separately named Life Skills subject.
- Regression tests for parser behavior, browser isolation, RLS, private storage, matching, approval, and version replacement.

## Current runtime boundary
The page is still a **local preview**. It does not yet upload workbooks, persist imports, resolve real student IDs through the page, or approve school results. The Edge Function currently contains authentication, bootstrap, roster, access management, and academic-year setup; the complete staged-upload/import/review/approval API and production UI connection remain follow-on work.

The SQL migrations in this branch have only been applied by CI to a disposable PostgreSQL test database. They have **not** been applied to the live Supabase project. No school results, roster rows, PINs, roles, existing permissions, or production records have been modified.

## Input workbook notes
The detailed per-student workbook structure is the source pattern for individual result imports. The aggregate summary workbook is useful for cross-checking counts, but it cannot replace the detailed list because it contains no student-level identity/score rows. Both sample workbooks from the other school remain test references only; none of their student data is imported into Abu Dujana.

## Resource limits in this preview
- 25 MiB per workbook.
- 20 worksheets and 20,000 rows per workbook.
- 250,000 non-empty cells per workbook.
- 10,000 characters per cell.
- 20 files and 100 MiB per browser batch, with a 100,000-row and 1,000,000-cell batch ceiling.

These limits are conservative starting values and must be validated against genuine Abu Dujana exports before production tuning.

## Tests
- `node --test tests/academic-performance-import.test.mjs`
- `npx playwright test tests/academic-performance-browser.spec.cjs`
- `deno test supabase/functions/academic-performance/access_policy_test.ts`
- Disposable PostgreSQL migration and archive workflow verification through the dedicated GitHub Actions workflow.

## Before production exposure
1. Complete the authenticated batch upload, private-source storage, per-sheet staging, chunked result insertion, manual student matching, teacher/timetable snapshot verification, and atomic approval API.
2. Resolve historical student rosters and teacher assignments for periods whose old roster/timetable cannot be proven from existing history. Never infer a past class or teacher from the current assignment alone.
3. Build the review UI for column mapping, subject confirmation, duplicate-version comparison, unresolved student matching, and per-file partial failure.
4. Connect the module to existing app sessions and permissions without changing PIN or general sync behavior.
5. Add role-scoped analytics, reports, and the school-wide navigation entry only after end-to-end tests pass.

No live database migration, deployment, or application release is performed by this branch.
