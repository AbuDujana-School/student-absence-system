-- Hide current roster identity fields when a teacher is authorized only for historical classes.
create or replace function public.academic_performance_get_student_timeline(
  p_student_id bigint,
  p_allowed_class_names text[] default null,
  p_allowed_subject_names text[] default null,
  p_allowed_class_subjects text[] default null,
  p_include_superseded boolean default true,
  p_offset integer default 0,
  p_limit integer default 200
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with permitted as (
    select
      r.id as result_id,
      r.import_id,
      i.academic_period_id,
      r.source_row_number,
      r.student_name_snapshot as source_name_snapshot,
      case when p_allowed_class_names is null or current_student.class_name=any(p_allowed_class_names) then r.matched_student_name_snapshot else null end as matched_student_name_snapshot,
      r.student_class_name_snapshot,
      r.score,
      r.max_score,
      case when r.score is null then null
           when r.max_score is not null and r.max_score > 0 then round((r.score / r.max_score) * 100,3)
           else r.score end as normalized_score,
      r.grade_label_snapshot,
      r.result_status,
      i.status as import_status,
      i.subject_name_snapshot,
      i.class_name,
      p.term_code,
      y.label as academic_year_label,
      y.starts_on,
      i.created_at as import_created_at
    from academic_performance.academic_results r
    join academic_performance.academic_imports i on i.id = r.import_id
    join academic_performance.academic_periods p on p.id = i.academic_period_id
    join academic_performance.academic_years y on y.id = p.academic_year_id
    left join public.students current_student on current_student.id=r.student_id
    where r.student_id = p_student_id
      and i.status in ('approved','superseded')
      and (coalesce(p_include_superseded,true) or i.status = 'approved')
      and (p_allowed_class_names is null or i.class_name = any(p_allowed_class_names))
      and (p_allowed_subject_names is null or i.subject_name_snapshot = any(p_allowed_subject_names))
      and (p_allowed_class_subjects is null or
           (i.class_name || chr(31) || i.subject_name_snapshot) = any(p_allowed_class_subjects))
  ),
  page as (
    select * from permitted
     order by starts_on nulls last,academic_year_label,
              case term_code when 'first' then 1 when 'second' then 2 else 3 end,
              class_name,subject_name_snapshot,import_created_at,result_id
     offset greatest(0,least(coalesce(p_offset,0),100000))
     limit greatest(1,least(coalesce(p_limit,200),500))
  ),
  totals as (
    select count(*)::integer as total_count from permitted
  ),
  identity_row as (
    select id,
      case when p_allowed_class_names is null or class_name=any(p_allowed_class_names) then student_name else null end as current_name,
      case when p_allowed_class_names is null or class_name=any(p_allowed_class_names) then class_name else null end as current_class_name
      from public.students
     where id = p_student_id
  )
  select case when exists(select 1 from identity_row) and exists(select 1 from permitted) then jsonb_build_object(
    'student_id',p_student_id,
    'current_student',(select jsonb_build_object(
       'student_id',id,'current_name',current_name,'current_class_name',current_class_name
     ) from identity_row),
    'total_count',(select total_count from totals),
    'records',coalesce((select jsonb_agg(jsonb_build_object(
       'result_id',result_id,
       'import_id',import_id,
       'academic_period_id',academic_period_id,
       'source_row_number',source_row_number,
       'source_name_snapshot',source_name_snapshot,
       'matched_student_name_snapshot',matched_student_name_snapshot,
       'class_name',class_name,
       'academic_year_label',academic_year_label,
       'term_code',term_code,
       'subject_name',subject_name_snapshot,
       'score',score,
       'max_score',max_score,
       'normalized_score',normalized_score,
       'grade_label',grade_label_snapshot,
       'result_status',result_status,
       'import_status',import_status,
       'is_current_analysis_version',(import_status = 'approved')
     ) order by starts_on nulls last,academic_year_label,
                case term_code when 'first' then 1 when 'second' then 2 else 3 end,
                class_name,subject_name_snapshot,import_created_at,result_id)
       from page),'[]'::jsonb),
    'next_offset',case
       when greatest(0,least(coalesce(p_offset,0),100000)) +
            greatest(1,least(coalesce(p_limit,200),500)) < (select total_count from totals)
       then greatest(0,least(coalesce(p_offset,0),100000)) +
            greatest(1,least(coalesce(p_limit,200),500))
       else null end
  ) else null end;
$$;

revoke all on function public.academic_performance_get_student_timeline(bigint,text[],text[],text[],boolean,integer,integer) from public,anon,authenticated;
grant execute on function public.academic_performance_get_student_timeline(bigint,text[],text[],text[],boolean,integer,integer) to service_role;
