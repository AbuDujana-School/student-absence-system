-- Migration: Drop redundant btree index public.idx_students_class
--
-- Verified against production (ylsocrvwqibptuwfzbke) on 2026-12-29:
--   - idx_students_class:                   btree (class_name)                     -- 56 kB,   134 scans
--   - students_class_name_student_name_key: UNIQUE btree (class_name, student_name) -- 296 kB, 36,247 scans
--
-- Because PostgreSQL uses the leftmost prefix of a composite btree index,
-- queries filtering on class_name are already served by students_class_name_student_name_key.
-- Dropping idx_students_class reduces write amplification on public.students
-- (which recorded 30,111 updates across 872 rows) with zero change to data,
-- constraints, uniqueness guarantees, RLS, authentication, or application behavior.
--
-- Rollback:
--   CREATE INDEX IF NOT EXISTS idx_students_class ON public.students USING btree (class_name);

DROP INDEX IF EXISTS public.idx_students_class;
