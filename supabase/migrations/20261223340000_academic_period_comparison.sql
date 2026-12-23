-- Compare two to four periods using each import's own archived pass threshold.
create or replace function public.academic_performance_get_period_comparison(
  p_period_ids uuid[],
  p_class_name text default null,
  p_subject_name text default null,
  p_grade_prefix text default null,
  p_allowed_class_names text[] default null,
  p_allowed_subject_names text[] default null,
  p_allowed_class_subjects text[] default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_period_count integer;
begin
  if cardinality(p_period_ids) not between 2 and 4 then
    raise exception 'ACADEMIC_COMPARISON_PERIOD_COUNT_INVALID';
  end if;
  select count(distinct id) into v_period_count
    from academic_performance.academic_periods
   where id=any(p_period_ids);
  if v_period_count<>cardinality(p_period_ids) then
    raise exception 'ACADEMIC_COMPARISON_PERIOD_NOT_FOUND';
  end if;

  return (
    with selected_periods as (
      select p.id,p.term_code,p.starts_on,p.ends_on,p.status,y.label as academic_year_label
        from academic_performance.academic_periods p
        join academic_performance.academic_years y on y.id=p.academic_year_id
       where p.id=any(p_period_ids)
    ),
    selected_imports as (
      select i.id,i.academic_period_id,i.class_name,i.subject_id,s.name as subject_name,
             nullif(i.grade_scale_snapshot->>'pass_mark','')::numeric as pass_mark
        from academic_performance.academic_imports i
        join selected_periods p on p.id=i.academic_period_id
        join academic_performance.academic_subjects s on s.id=i.subject_id
       where i.status='approved'
         and (p_class_name is null or i.class_name=p_class_name)
         and (p_subject_name is null or s.name=p_subject_name)
         and (p_grade_prefix is null or i.class_name like p_grade_prefix||'/%')
         and (p_allowed_class_names is null or i.class_name=any(p_allowed_class_names))
         and (p_allowed_subject_names is null or s.name=any(p_allowed_subject_names))
         and (p_allowed_class_subjects is null or (i.class_name||chr(31)||s.name)=any(p_allowed_class_subjects))
    ),
    result_rows as (
      select r.student_id,r.score,
             case when r.score is null then null
                  when r.max_score is not null and r.max_score > 0
                    then round((r.score / r.max_score) * 100,3)
                  else r.score end as normalized_score,
             i.academic_period_id,i.class_name,i.subject_id,i.subject_name,i.pass_mark
        from selected_imports i
        join academic_performance.academic_results r on r.import_id=i.id
       where r.result_status='included' and r.student_id is not null
    ),
    scored as (
      select * from result_rows where score is not null and pass_mark is not null
    ),
    period_stats as (
      select p.id,p.academic_year_label,p.term_code,p.starts_on,p.ends_on,p.status,
        count(distinct r.student_id) as student_count,
        count(r.student_id) as result_count,
        count(distinct r.subject_id) as subject_count,
        count(distinct r.class_name) as class_count,
        count(r.student_id) filter(where r.score>=r.pass_mark) as passed_results,
        count(r.student_id) filter(where r.score<r.pass_mark) as failed_results,
        round(100.0*count(r.student_id) filter(where r.score>=r.pass_mark)/nullif(count(r.student_id),0),1) as pass_rate,
        round(avg(r.normalized_score),1) as average_normalized_score
      from selected_periods p
      left join scored r on r.academic_period_id=p.id
      group by p.id,p.academic_year_label,p.term_code,p.starts_on,p.ends_on,p.status
    ),
    subject_stats as (
      select r.academic_period_id,p.academic_year_label,p.term_code,r.class_name,r.subject_id,r.subject_name,
        count(distinct r.student_id) as student_count,count(*) as result_count,
        round(avg(r.normalized_score),1) as average_normalized_score,
        round(100.0*count(*) filter(where r.score>=r.pass_mark)/nullif(count(*),0),1) as pass_rate
      from scored r
      join selected_periods p on p.id=r.academic_period_id
      group by r.academic_period_id,p.academic_year_label,p.term_code,r.class_name,r.subject_id,r.subject_name
    ),
    cohort as (
      select
        count(*) filter(where period_count=(select count(*) from selected_periods)) as shared_student_count,
        count(*) as union_student_count
      from (
        select student_id,count(distinct academic_period_id) as period_count
          from scored group by student_id
      ) students
    )
    select jsonb_build_object(
      'periods',coalesce((select jsonb_agg(to_jsonb(period_stats) order by starts_on,id) from period_stats),'[]'::jsonb),
      'subjects',coalesce((select jsonb_agg(to_jsonb(subject_stats) order by subject_name,class_name,academic_period_id) from subject_stats),'[]'::jsonb),
      'cohort',jsonb_build_object(
        'shared_student_count',coalesce((select shared_student_count from cohort),0),
        'union_student_count',coalesce((select union_student_count from cohort),0),
        'overlap_rate',round(100.0*coalesce((select shared_student_count from cohort),0)/nullif((select union_student_count from cohort),0),1)
      )
    )
  );
end;
$$;

revoke all on function public.academic_performance_get_period_comparison(uuid[],text,text,text,text[],text[],text[]) from public,anon,authenticated;
grant execute on function public.academic_performance_get_period_comparison(uuid[],text,text,text,text[],text[],text[]) to service_role;
