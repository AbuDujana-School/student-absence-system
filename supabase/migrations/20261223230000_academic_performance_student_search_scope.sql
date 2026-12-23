-- Restrict student directory search to the exact class in the caller's authorized scope.
-- Historical name aliases are used by the import matcher, never as a cross-class directory search.
create or replace function public.academic_performance_search_students(
  p_class_name text,
  p_query text,
  p_limit integer default 30
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'student_name',s.student_name,'class_name',s.class_name
  ) order by s.student_name,s.id),'[]'::jsonb)
  from (
    select id,student_name,class_name
      from public.students
     where class_name = p_class_name
       and length(btrim(coalesce(p_query,''))) >= 2
       and strpos(academic_performance.normalize_student_name(student_name),
                   academic_performance.normalize_student_name(p_query)) > 0
     order by student_name,id
     limit greatest(1,least(coalesce(p_limit,30),50))
  ) s;
$$;

revoke all on function public.academic_performance_search_students(text,text,integer) from public,anon,authenticated;
grant execute on function public.academic_performance_search_students(text,text,integer) to service_role;
