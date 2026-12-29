# Production Read-Only Audit: `behaviors`, `attendance`, and `students` (2026-12-29)

Scope: read-only audit of Supabase production (`ylsocrvwqibptuwfzbke`) and `student-affairs` v101. No production rows, credentials, `admin_pin`, PDFs, or `main` branch code were altered.

## 1. Current Baseline (`pg_stat_user_tables`)

| Table | Live Rows | Dead Rows | Seq Scans | Seq Tuples Read | Idx Scans | Updates | Total Size |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `attendance` | 1,887 | 48 | 17,158 | 11,703,047 | 17,114 | 1,498 | 1,096 kB |
| `behaviors` | 369 | 74 | 14,497 | 2,258,383 | 6,815 | 330 | 600 kB |
| `students` | 872 | 96 | 3,261 | 2,850,498 | 36,385 | 30,111 | 1,040 kB |

## 2. Top Hotspots (`extensions.pg_stat_statements`)

- **`behaviors` `SELECT * LIMIT $1 OFFSET $2`**: `6,659` calls, `89,945.36 ms` (`mean 13.51 ms`)
- **`attendance` `SELECT * LIMIT $1 OFFSET $2`**: `6,672` calls, `63,521.67 ms` (`mean 9.52 ms`)
- **`students` `SELECT class_name, student_name LIMIT $1 OFFSET $2`**: `6,816` calls, `42,859.43 ms` (`mean 6.29 ms`)
- **`attendance` explicit cols `LIMIT $1 OFFSET $2`**: `3,707` calls, `32,524.62 ms`
- **`behaviors` explicit cols `LIMIT $1 OFFSET $2`**: `1,206` calls, `28,058.12 ms`
- **`attendance` `WHERE class_name = ANY($1) ORDER BY record_key`**: `2,135` calls, `19,053.00 ms`
- **`behaviors` `WHERE class_name = ANY($1) ORDER BY record_key`**: `295` calls, `10,201.81 ms`
- **`behaviors` `WHERE class_name = $1 AND date_str >= $2 AND date_str <= $3`**: `9,279` calls, `4,518.38 ms`
- **`attendance` `WHERE class_name = ANY($1) AND date_str >= $2 AND date_str <= $3`**: `3,686` calls, `3,925.76 ms`
- **`attendance` `WHERE class_name = $1 AND date_str >= $2 AND date_str <= $3`**: `9,279` calls, `3,811.26 ms`

### Root Causes Found

1. **Missing composite `(class_name, date_str)` indexes on `attendance` and `behaviors`:**
   - Verified via `pg_indexes`: neither `public.attendance` nor `public.behaviors` has any index starting with `class_name`.
   - `student-affairs/source/analytics_batch_fetch.ts` and `student-affairs/source/index.ts` filter heavily on `class_name` + `date_str` range (including fallback per-class loops: `9,279` calls each on `behaviors` and `attendance`).
2. **Repeated full-table PostgREST reads (`~6,700` calls each):**
   - `behaviors` (`6,659`), `attendance` (`6,672`), and `students` (`6,816`) share nearly identical call counts (~196 seconds cumulative).
   - These do **not** originate from `student-affairs/source/app_data_gateway_handler.ts` (which selects explicit columns and orders by `record_key`), indicating a legacy/unfiltered full-table sync or bootstrap reader.
3. **High `students` update churn (`30,111` updates on 872 rows):**
   - `pg_stat_statements` shows `151` batch `INSERT INTO public.students ...` (`pgrst_body`) calls (`1,071.99 ms`), consistent with full-roster upserts touching unchanged rows.
4. **Functional index kept intentionally:**
   - `students_academic_normalized_name_class_idx` (`academic_performance.normalize_student_name(student_name), class_name, id`) currently has 0 scans, but belongs to the `academic-performance` module and is **not** dropped here to avoid impacting academic name lookups.

## 3. Safe Action in This PR

- Added `supabase/migrations/20261229130000_add_behaviors_attendance_class_date_indexes.sql`:
  - `idx_attendance_class_date` on `public.attendance (class_name, date_str)`
  - `idx_behaviors_class_date` on `public.behaviors (class_name, date_str)`

## 4. Expected Impact & Honest Caveat

- These indexes target the `class_name` + `date_str` filter paths directly, eliminating avoidable full scans on scoped analytics and `student-affairs` queries.
- **No percentage reduction (such as 95%) is guaranteed before rollout and post-deployment measurement.** Achieving a major reduction in the remaining **~196 s** requires also eliminating or caching the `~6,700` unfiltered `SELECT *` full-table reads (and applying the pending SQL/Edge Function deployments from PR #1159 and PR #1161).
