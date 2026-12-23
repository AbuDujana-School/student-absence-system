# Academic Performance — Import Foundation

This is the first isolated engineering increment for **التحصيل الدراسي وتحليل الأداء المدرسي**.

## Included
- A separate RTL workspace with academic context fields and batch-file intake.
- A dedicated Web Worker for XLS, XLSX, XLSM, and XLSB workbook parsing.
- A fixed SheetJS Community Edition browser build (0.20.3), loaded inside the worker.
- SHA-256 source-file fingerprints, multi-sheet extraction, row/cell/size limits, and progress messages.
- Conservative Arabic full-name normalization, exact-class matching, ambiguous/unmatched states, subject-catalogue suggestions, duplicate warnings, and configurable pass-mark statistics.
- Regression tests for the parser-independent core.

## Safety boundary
This increment is intentionally **local-preview only**. Selected workbooks are read in the browser worker and are not uploaded, persisted, or added to the existing application database, localStorage, IndexedDB, dirty-record sets, or school-wide sync pipeline. The page explicitly disables approval.

No real student roster is embedded. The matcher accepts a server-authorized roster as an input contract, but this preview does not fetch student records. This increment therefore does not link real internal student IDs, save academic imports, create archive records, or expose the workspace through production navigation.

Those operations require an authenticated academic-data API, server-side teacher/subject/class scope rules, archival schema, immutable source versions, historical timetable snapshots, and reviewed RLS/private-storage policies. They are not simulated here.

## Resource limits
- Maximum 25 MiB per workbook.
- Maximum 20 worksheets.
- Maximum 20,000 source rows.
- Maximum 250,000 non-empty cells.
- Maximum 10,000 characters per cell.
- Maximum 20 files per browser batch in the preview.

Limits are intentionally conservative and must be checked against genuine Abu Dujana exports before production tuning.

## Run tests
node --test tests/academic-performance-import.test.mjs

## Follow-on work before production
1. Add an academic-only authenticated API that reuses the existing app session but independently checks the academic-performance grant and requested class/subject scope.
2. Add a versioned academic-year/term/import/result schema and private source-file storage. Do not reuse the general app-data sync gateway.
3. Fetch a roster projection containing the internal students.id only through the authorized API; persist the confirmed ID on each result.
4. Snapshot the approved timetable version and teacher/subject/section assignment at the academic period/import version.
5. Implement controlled import preview, duplicate-subject conflict comparison, partial-file reprocessing, approval, version history, and audit.
6. Only then expose the workspace to the correct roles in the existing school app.

No production database, school records, credentials, permissions, or existing app behavior are modified by this increment.
