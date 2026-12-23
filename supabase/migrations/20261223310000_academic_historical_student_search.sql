-- Search current roster and historical approved results by stable student ID.
create index if not exists academic_imports_class_history_search_idx
  on academic_performance.academic_imports(class_name,status,subject_id,created_at desc)
  where status in ('approved','superseded');
-- Current identity is shown only when the current class is within the caller's authorized class scope.
create or replace function public.academic_performance_search_students_scoped(
  p_class_name text,
  p_query text,
  p_limit integer default 30,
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
  with query_value as (
    select academic_performance.normalize_student_name(p_query) as normalized_query
  ),
  current_roster as (
    select s.id,
      s.student_name,
      s.class_name,
      0 as source_rank
    from public.students s,query_value q
    where s.class_name=p_class_name
      and length(btrim(coalesce(p_query,'')))>=2
      and strpos(academic_performance.normalize_student_name(s.student_name),q.normalized_query)>0
  ),
  historical_roster as (
    select distinct on (r.student_id)
      r.student_id as id,
      case
        when p_allowed_class_names is null or current_student.class_name=any(p_allowed_class_names)
          then coalesce(current_student.student_name,r.matched_student_name_snapshot,r.source_name_snapshot)
        else coalesce(r.matched_student_name_snapshot,r.source_name_snapshot)
      end as student_name,
      i.class_name,
      1 as source_rank
    from academic_performance.academic_results r
    join academic_performance.academic_imports i on i.id=r.import_id
    join academic_performance.academic_subjects subject on subject.id=i.subject_id
    left join public.students current_student on current_student.id=r.student_id
    cross join query_value q
    where i.class_name=p_class_name
      and length(btrim(coalesce(p_query,'')))>=2
      and i.status in ('approved','superseded')
      and r.student_id is not null
      and r.result_status='included'
      and (p_allowed_class_names is null or i.class_name=any(p_allowed_class_names))
      and (p_allowed_subject_names is null or subject.name=any(p_allowed_subject_names))
      and (p_allowed_class_subjects is null or (i.class_name||chr(31)||subject.name)=any(p_allowed_class_subjects))
      and (
        strpos(academic_performance.normalize_student_name(coalesce(r.source_name_snapshot,'')),q.normalized_query)>0
        or strpos(academic_performance.normalize_student_name(coalesce(r.matched_student_name_snapshot,'')),q.normalized_query)>0
        or (
          (p_allowed_class_names is null or current_student.class_name=any(p_allowed_class_names))
          and strpos(academic_performance.normalize_student_name(coalesce(current_student.student_name,'')),q.normalized_query)>0
        )
      )
    order by r.student_id,
      (i.status='approved') desc,
      i.created_at desc,
      r.created_at desc
  ),
  candidates as (
    select * from current_roster
    union all
    select * from historical_roster
  ),
  distinct_candidates as (
    select distinct on (id) id,student_name,class_name
      from candidates
     order by id,source_rank,student_name
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'student_name',student_name,'class_name',class_name
  ) order by student_name,id),'[]'::jsonb)
  from (
    select * from distinct_candidates
     order by student_name,id
     limit greatest(1,least(coalesce(p_limit,30),50))
  ) result;
$$;

revoke all on function public.academic_performance_search_students_scoped(text,text,integer,text[],text[],text[]) from public,anon,authenticated;
grant execute on function public.academic_performance_search_students_scoped(text,text,integer,text[],text[],text[]) to service_role;
