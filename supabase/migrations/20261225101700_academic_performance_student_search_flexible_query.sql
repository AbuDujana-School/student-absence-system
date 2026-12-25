-- Expand the student-history search to all classes in the caller's existing read scope.
-- Keep the original RPC unchanged for compatibility with already deployed clients.
create or replace function public.academic_performance_search_students_scoped_v2(
  p_query text,
  p_class_name text default null,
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
    select trim(regexp_replace(
      regexp_replace(
        academic_performance.normalize_student_name(coalesce(p_query,'')),
        '(^|[[:space:]])بن([[:space:]]|$)', ' ', 'g'
      ),
      '[[:space:]]+', ' ', 'g'
    )) as normalized_query
  ),
  current_roster as (
    select s.id,
      s.student_name,
      s.class_name,
      0 as source_rank
    from public.students s
    cross join query_value q
    where (p_class_name is null or s.class_name=p_class_name)
      and (p_allowed_class_names is null or s.class_name=any(p_allowed_class_names))
      and char_length(q.normalized_query)>=2
      and strpos(
        trim(regexp_replace(
          regexp_replace(
            academic_performance.normalize_student_name(coalesce(s.student_name,'')),
            '(^|[[:space:]])بن([[:space:]]|$)', ' ', 'g'
          ),
          '[[:space:]]+', ' ', 'g'
        )),
        q.normalized_query
      )>0
  ),
  historical_roster as (
    select distinct on (r.student_id)
      r.student_id as id,
      case
        when p_allowed_class_names is null or current_student.class_name=any(p_allowed_class_names)
          then coalesce(current_student.student_name,r.matched_student_name_snapshot,r.student_name_snapshot)
        else r.student_name_snapshot
      end as student_name,
      i.class_name,
      1 as source_rank
    from academic_performance.academic_results r
    join academic_performance.academic_imports i on i.id=r.import_id
    join academic_performance.academic_subjects subject on subject.id=i.subject_id
    left join public.students current_student on current_student.id=r.student_id
    cross join query_value q
    where (p_class_name is null or i.class_name=p_class_name)
      and char_length(q.normalized_query)>=2
      and i.status in ('approved','superseded')
      and r.student_id is not null
      and r.result_status='included'
      and (p_allowed_class_names is null or i.class_name=any(p_allowed_class_names))
      and (p_allowed_subject_names is null or subject.name=any(p_allowed_subject_names))
      and (p_allowed_class_subjects is null or (i.class_name||chr(31)||subject.name)=any(p_allowed_class_subjects))
      and (
        strpos(
          trim(regexp_replace(
            regexp_replace(
              academic_performance.normalize_student_name(coalesce(r.student_name_snapshot,'')),
              '(^|[[:space:]])بن([[:space:]]|$)', ' ', 'g'
            ),
            '[[:space:]]+', ' ', 'g'
          )),
          q.normalized_query
        )>0
        or (
          (p_allowed_class_names is null or current_student.class_name=any(p_allowed_class_names))
          and (
            strpos(
              trim(regexp_replace(
                regexp_replace(
                  academic_performance.normalize_student_name(coalesce(r.matched_student_name_snapshot,'')),
                  '(^|[[:space:]])بن([[:space:]]|$)', ' ', 'g'
                ),
                '[[:space:]]+', ' ', 'g'
              )),
              q.normalized_query
            )>0
            or strpos(
              trim(regexp_replace(
                regexp_replace(
                  academic_performance.normalize_student_name(coalesce(current_student.student_name,'')),
                  '(^|[[:space:]])بن([[:space:]]|$)', ' ', 'g'
                ),
                '[[:space:]]+', ' ', 'g'
              )),
              q.normalized_query
            )>0
          )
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

revoke all on function public.academic_performance_search_students_scoped_v2(text,text,integer,text[],text[],text[])
  from public,anon,authenticated;
grant execute on function public.academic_performance_search_students_scoped_v2(text,text,integer,text[],text[],text[])
  to service_role;
