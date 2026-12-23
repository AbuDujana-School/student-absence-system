-- Combine teacher access, timetable scope and optional archive bootstrap into one bounded RPC.
-- The Edge Function still validates the existing school session and principal before calling this.
create or replace function public.academic_performance_get_request_context(
  p_teacher_id bigint,
  p_teacher_name text,
  p_is_general_admin boolean,
  p_include_archive boolean default false
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_grant jsonb := null;
  v_scope jsonb;
  v_archive jsonb := '{}'::jsonb;
  v_allowed_subject_names text[] := '{}'::text[];
begin
  if coalesce(p_is_general_admin,false) then
    v_scope := public.academic_performance_get_timetable_scope(
      null,p_teacher_name,true,false,'{}'::text[]
    );
  else
    if p_teacher_id is null or length(btrim(coalesce(p_teacher_name,'')))=0 then
      raise exception 'ACADEMIC_CONTEXT_INVALID_PRINCIPAL';
    end if;

    select jsonb_build_object(
      'teacher_id',a.teacher_id,
      'teacher_name_snapshot',a.teacher_name_snapshot,
      'can_view',a.can_view,
      'can_import',a.can_import,
      'can_approve',a.can_approve,
      'is_subject_leader',a.is_subject_leader,
      'allowed_subject_names',a.allowed_subject_names,
      'updated_by',a.updated_by,
      'updated_at',a.updated_at
    )
      into v_grant
      from academic_performance.teacher_access a
     where a.teacher_id=p_teacher_id;

    if coalesce((v_grant->>'can_view')::boolean,false) then
      select coalesce(array_agg(value),'{}'::text[])
        into v_allowed_subject_names
        from jsonb_array_elements_text(coalesce(v_grant->'allowed_subject_names','[]'::jsonb)) as allowed(value);
      v_scope := public.academic_performance_get_timetable_scope(
        null,p_teacher_name,false,
        coalesce((v_grant->>'is_subject_leader')::boolean,false),
        v_allowed_subject_names
      );
    else
      v_scope := jsonb_build_object(
        'active_timetable_id',null,
        'school_classes','[]'::jsonb,
        'classes','[]'::jsonb,
        'subjects','[]'::jsonb,
        'class_subjects','[]'::jsonb
      );
    end if;
  end if;

  if coalesce(p_include_archive,false) then
    v_archive := public.academic_performance_bootstrap();
  end if;

  return jsonb_build_object('grant',v_grant,'scope',v_scope,'archive',v_archive);
end;
$$;

revoke all on function public.academic_performance_get_request_context(bigint,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.academic_performance_get_request_context(bigint,text,boolean,boolean) to service_role;
