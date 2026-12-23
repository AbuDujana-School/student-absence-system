-- Accelerate exact full-name matching for batched academic imports.
-- This is an additive expression index; it does not rewrite or re-key student records.
create index if not exists students_academic_normalized_name_class_idx
  on public.students (
    academic_performance.normalize_student_name(student_name),
    class_name,
    id
  );

comment on index public.students_academic_normalized_name_class_idx is
  'Supports exact normalized full-name candidate lookup for the isolated academic-performance importer.';
