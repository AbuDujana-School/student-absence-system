-- Aggregate approved academic results for one period in a single scoped database call.
create index if not exists academic_imports_period_approved_scope_idx
  on academic_performance.academic_imports(academic_period_id,class_name,subject_id)
  where status='approved';
create index if not exists academic_results_included_import_student_idx
  on academic_performance.academic_results(import_id,student_id)
  where result_status='included';
create or replace function public.academic_performance_get_period_analytics(
  p_period_id uuid,
  p_class_name text default null,
  p_allowed_class_names text[] default null,
  p_allowed_subject_names text[] default null,
  p_allowed_class_subjects text[] default null
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with period_info as (
    select p.id,p.term_code,p.starts_on,p.ends_on,p.status,y.label as academic_year_label
      from academic_performance.academic_periods p
      join academic_performance.academic_years y on y.id=p.academic_year_id
     where p.id=p_period_id
  ),
  selected_imports as (
    select i.id,i.class_name,i.subject_id,s.name as subject_name,i.grade_scale_snapshot
      from academic_performance.academic_imports i
      join academic_performance.academic_subjects s on s.id=i.subject_id
     where i.academic_period_id=p_period_id
       and i.status='approved'
       and (p_class_name is null or i.class_name=p_class_name)
       and (p_allowed_class_names is null or i.class_name=any(p_allowed_class_names))
       and (p_allowed_subject_names is null or s.name=any(p_allowed_subject_names))
       and (p_allowed_class_subjects is null or (i.class_name||chr(31)||s.name)=any(p_allowed_class_subjects))
  ),
  result_rows as (
    select r.id,r.student_id,r.created_at,
           r.student_name_snapshot as source_name_snapshot,
           r.matched_student_name_snapshot,
           r.score,r.max_score,
           case when r.score is null then null
                when r.max_score is not null and r.max_score > 0
                  then round((r.score / r.max_score) * 100,3)
                else r.score end as normalized_score,
           r.grade_label_snapshot,r.result_status,
           i.class_name,i.subject_id,i.subject_name,
           nullif(i.grade_scale_snapshot->>'pass_mark','')::numeric as pass_mark
      from selected_imports i
      join academic_performance.academic_results r on r.import_id=i.id
     where r.result_status='included' and r.student_id is not null
  ),
  scored as (
    select * from result_rows where score is not null and pass_mark is not null
  ),
  summary as (
    select
      (select count(*) from selected_imports) as approved_import_count,
      count(*) as total_results,
      count(distinct student_id) as student_count,
      count(distinct subject_id) as subject_count,
      count(distinct class_name) as class_count,
      count(*) filter(where score>=pass_mark) as passed_results,
      count(*) filter(where score<pass_mark) as failed_results,
      round(100.0*count(*) filter(where score>=pass_mark)/nullif(count(*),0),1) as pass_rate,
      round(avg(normalized_score),1) as average_normalized_score,
      count(distinct student_id) filter(where score<pass_mark) as students_at_risk
    from scored
  ),
  grade_counts as (
    select coalesce(jsonb_object_agg(grade_label,grade_count),'{}'::jsonb) as value
      from (
        select coalesce(grade_label_snapshot,'غير مصنف') as grade_label,count(*) as grade_count
          from result_rows group by coalesce(grade_label_snapshot,'غير مصنف')
      ) g
  ),
  subject_grade_counts as (
    select class_name,subject_id,coalesce(grade_label_snapshot,'غير مصنف') as grade_label,count(*) as grade_count
      from result_rows
     group by class_name,subject_id,coalesce(grade_label_snapshot,'غير مصنف')
  ),
  subject_benchmarks as (
    select subject_id,subject_name,
      round(100.0*count(*) filter(where score>=pass_mark)/nullif(count(*) filter(where score is not null and pass_mark is not null),0),1) as subject_pass_rate
    from result_rows
    group by subject_id,subject_name
  ),
  subject_stats as (
    select r.class_name,r.subject_id,r.subject_name,
      count(distinct r.student_id) as student_count,count(*) as result_count,
      round(avg(r.normalized_score),1) as average_normalized_score,
      round(100.0*count(*) filter(where r.score>=r.pass_mark)/nullif(count(*) filter(where r.score is not null and r.pass_mark is not null),0),1) as pass_rate,
      b.subject_pass_rate,
      round(
        round(100.0*count(*) filter(where r.score>=r.pass_mark)/nullif(count(*) filter(where r.score is not null and r.pass_mark is not null),0),1)
        - b.subject_pass_rate,1
      ) as pass_rate_difference,
      coalesce((select jsonb_object_agg(g.grade_label,g.grade_count)
                  from subject_grade_counts g
                 where g.class_name=r.class_name and g.subject_id=r.subject_id),'{}'::jsonb) as grade_counts
    from result_rows r
    join subject_benchmarks b on b.subject_id=r.subject_id
    group by r.class_name,r.subject_id,r.subject_name,b.subject_pass_rate
  ),
  class_stats as (
    select class_name,count(distinct student_id) as student_count,count(*) as result_count,
      round(avg(normalized_score),1) as average_normalized_score,
      round(100.0*count(*) filter(where score>=pass_mark)/nullif(count(*) filter(where score is not null and pass_mark is not null),0),1) as pass_rate
    from result_rows group by class_name
  ),
  top_students_ranked as (
    select r.student_id,
      case when p_allowed_class_names is null or current_student.class_name=any(p_allowed_class_names)
        then coalesce(current_student.student_name,r.matched_student_name_snapshot,r.source_name_snapshot)
        else r.source_name_snapshot end as student_name,
      r.class_name,r.subject_name,r.normalized_score,r.grade_label_snapshot,
      row_number() over(
        partition by r.class_name,r.subject_id
        order by r.normalized_score desc nulls last,
          case when p_allowed_class_names is null or current_student.class_name=any(p_allowed_class_names)
            then coalesce(current_student.student_name,r.matched_student_name_snapshot,r.source_name_snapshot)
            else r.source_name_snapshot end,
          r.student_id
      ) as subject_rank
    from scored r
    left join public.students current_student on current_student.id=r.student_id
    where r.normalized_score is not null
  ),
  top_students as (
    select student_id,student_name,class_name,subject_name,normalized_score,grade_label_snapshot,subject_rank
      from top_students_ranked
     where subject_rank<=10
     order by subject_name,class_name,subject_rank
     limit 500
  ),
  student_risk as (
    select r.student_id,
      array_agg(distinct r.class_name order by r.class_name) as class_names,
      case when p_allowed_class_names is null or current_student.class_name=any(p_allowed_class_names)
        then coalesce(max(current_student.student_name),(array_agg(coalesce(r.matched_student_name_snapshot,r.source_name_snapshot) order by r.created_at desc))[1])
        else (array_agg(r.source_name_snapshot order by r.created_at desc))[1] end as student_name,
      case when p_allowed_class_names is null or current_student.class_name=any(p_allowed_class_names)
        then max(current_student.class_name) else null end as current_class_name,
      count(*) filter(where r.score<r.pass_mark) as failed_subject_count,
      count(*) as included_subject_count,
      array_agg(distinct r.subject_name order by r.subject_name) filter(where r.score<r.pass_mark) as failed_subjects
    from scored r
    left join public.students current_student on current_student.id=r.student_id
    group by r.student_id,current_student.student_name,current_student.class_name
    having count(*) filter(where r.score<r.pass_mark)>0
    order by count(*) filter(where r.score<r.pass_mark) desc,
             coalesce(max(current_student.student_name),(array_agg(coalesce(r.matched_student_name_snapshot,r.source_name_snapshot) order by r.created_at desc))[1])
    limit 200
  )
  select jsonb_build_object(
    'period',(select to_jsonb(period_info) from period_info),
    'summary',jsonb_build_object(
      'approved_import_count',coalesce(s.approved_import_count,0),
      'total_results',coalesce(s.total_results,0),
      'student_count',coalesce(s.student_count,0),
      'subject_count',coalesce(s.subject_count,0),
      'class_count',coalesce(s.class_count,0),
      'passed_results',coalesce(s.passed_results,0),
      'failed_results',coalesce(s.failed_results,0),
      'pass_rate',s.pass_rate,
      'average_normalized_score',s.average_normalized_score,
      'students_at_risk',coalesce(s.students_at_risk,0),
      'students_at_risk_multi_subject',(
        select count(*) from (
          select student_id from scored group by student_id
           having count(*) filter(where score<pass_mark)>=2
        ) multi
      )
    ),
    'grade_counts',(select value from grade_counts),
    'subjects',coalesce((select jsonb_agg(to_jsonb(subject_stats) order by subject_name,class_name) from subject_stats),'[]'::jsonb),
    'relative_strengths',coalesce((select jsonb_agg(to_jsonb(subject_stats) order by pass_rate_difference desc,subject_name,class_name) from subject_stats where pass_rate_difference>0),'[]'::jsonb),
    'relative_followups',coalesce((select jsonb_agg(to_jsonb(subject_stats) order by pass_rate_difference,subject_name,class_name) from subject_stats where pass_rate_difference<0),'[]'::jsonb),
    'classes',coalesce((select jsonb_agg(to_jsonb(class_stats) order by class_name) from class_stats),'[]'::jsonb),
    'students_at_risk',coalesce((select jsonb_agg(to_jsonb(student_risk) order by failed_subject_count desc,student_name) from student_risk),'[]'::jsonb),
    'top_students',coalesce((select jsonb_agg(to_jsonb(top_students) order by subject_name,class_name,subject_rank) from top_students),'[]'::jsonb)
  )
  from summary s;
$$;

revoke all on function public.academic_performance_get_period_analytics(uuid,text,text[],text[],text[]) from public,anon,authenticated;
grant execute on function public.academic_performance_get_period_analytics(uuid,text,text[],text[],text[]) to service_role;
