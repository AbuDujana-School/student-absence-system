-- Keep the academic subject catalogue aligned with the real school timetable.
-- Preserve the original subject text; normalization is only used to avoid duplicate catalogue keys.
with source_subjects as (
  select distinct btrim(subject) as name
    from public.timetable_weekly_cells
   where length(btrim(coalesce(subject,''))) between 1 and 160
), normalized as (
  select name,academic_performance.normalize_student_name(name) as normalized_name
    from source_subjects
), ranked as (
  select name,normalized_name,
         row_number() over(
           partition by normalized_name
           order by length(name) desc,name
         ) as duplicate_rank
    from normalized
   where normalized_name <> ''
)
insert into academic_performance.academic_subjects(
  name,normalized_name,aliases,created_by,is_active
)
select name,normalized_name,'{}'::text[],'مزامنة من الجدول المدرسي',true
  from ranked
 where duplicate_rank=1
on conflict (normalized_name) do nothing;

comment on table academic_performance.academic_subjects is
  'Academic subject catalogue; seeded from the school timetable while preserving the exact source label for each subject.';
