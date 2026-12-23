-- Return only teachers who have the main app entry permission, plus their academic capability overrides.
create or replace function public.academic_performance_list_teacher_access()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'teachers',coalesce(jsonb_agg(jsonb_build_object(
      'id',t.id,'name',t.name,'role',t.role,'entry_allowed',true,
      'can_view',coalesce(a.can_view,true),
      'can_import',coalesce(a.can_import,false),
      'can_approve',coalesce(a.can_approve,false),
      'is_subject_leader',coalesce(a.is_subject_leader,false),
      'allowed_subject_names',to_jsonb(coalesce(a.allowed_subject_names,'{}'::text[]))
    ) order by t.name,t.id),'[]'::jsonb)
  )
  from public.teachers t
  left join academic_performance.teacher_access a on a.teacher_id=t.id
  where case
    when coalesce((t.permissions->>'additionalAdmin')::boolean,false)
      and jsonb_typeof(t.permissions->'additionalAdminOverrides')='object'
      and (t.permissions->'additionalAdminOverrides') ? 'academicPerformance'
    then coalesce((t.permissions->'additionalAdminOverrides'->>'academicPerformance')::boolean,false)
    else coalesce((t.permissions->>'academicPerformance')::boolean,false)
  end;
$$;

revoke all on function public.academic_performance_list_teacher_access() from public,anon,authenticated;
grant execute on function public.academic_performance_list_teacher_access() to service_role;
