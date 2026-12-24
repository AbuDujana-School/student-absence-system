-- Make the approved beneficiary permission the sole entry gate for academic results.
-- Teachers receive read-only visibility from their active timetable assignments.
-- Historical teacher_access rows remain intact for audit/rollback; their legacy
-- import, approval and subject-leader flags no longer widen or mutate access.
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
  v_teacher_permissions jsonb := '{}'::jsonb;
  v_teacher_role text;
  v_entry_allowed boolean := false;
  v_grant jsonb := null;
  v_scope jsonb;
  v_archive jsonb := '{}'::jsonb;
begin
  if coalesce(p_is_general_admin,false) then
    v_scope := public.academic_performance_get_timetable_scope(null,p_teacher_name,true,false,'{}'::text[]);
  else
    if p_teacher_id is null or length(btrim(coalesce(p_teacher_name,'')))=0 then
      raise exception 'ACADEMIC_CONTEXT_INVALID_PRINCIPAL';
    end if;

    select t.role,coalesce(t.permissions,'{}'::jsonb)
      into v_teacher_role,v_teacher_permissions
      from public.teachers t
     where t.id=p_teacher_id and t.name=p_teacher_name;
    if not found then raise exception 'ACADEMIC_CONTEXT_INVALID_PRINCIPAL'; end if;

    if coalesce((v_teacher_permissions->>'additionalAdmin')::boolean,false)
       and jsonb_typeof(v_teacher_permissions->'additionalAdminOverrides')='object'
       and (v_teacher_permissions->'additionalAdminOverrides') ? 'academicPerformance' then
      v_entry_allowed:=coalesce((v_teacher_permissions->'additionalAdminOverrides'->>'academicPerformance')::boolean,false);
    else
      v_entry_allowed:=coalesce((v_teacher_permissions->>'academicPerformance')::boolean,false);
    end if;

    if v_entry_allowed and v_teacher_role='custom' then
      -- Custom beneficiaries have no timetable identity. They may only see an
      -- explicitly granted, bounded supervisor scope or a separate school_read
      -- grant resolved by the Edge Function.
      select jsonb_build_object(
        'teacher_id',a.teacher_id,'teacher_name_snapshot',a.teacher_name_snapshot,
        'can_view',a.can_view,'can_import',false,'can_approve',false,
        'is_subject_leader',false,'is_supervisor',a.is_supervisor,
        'allowed_subject_names',to_jsonb(a.allowed_subject_names),
        'allowed_class_names',to_jsonb(a.allowed_class_names),
        'allowed_class_subjects',to_jsonb(a.allowed_class_subjects),
        'updated_by',a.updated_by,'updated_at',a.updated_at
      ) into v_grant
      from academic_performance.teacher_access a
      where a.teacher_id=p_teacher_id and a.is_supervisor=true
        and a.can_view=true and a.can_import=false and a.can_approve=false;

      if v_grant is not null then
        v_scope:=jsonb_build_object(
          'active_timetable_id',null,
          'school_classes',coalesce(v_grant->'allowed_class_names','[]'::jsonb),
          'classes',coalesce(v_grant->'allowed_class_names','[]'::jsonb),
          'subjects',coalesce(v_grant->'allowed_subject_names','[]'::jsonb),
          'class_subjects',coalesce(v_grant->'allowed_class_subjects','[]'::jsonb)
        );
      else
        v_scope:=jsonb_build_object(
          'active_timetable_id',null,'school_classes','[]'::jsonb,
          'classes','[]'::jsonb,'subjects','[]'::jsonb,'class_subjects','[]'::jsonb
        );
      end if;
    elsif v_entry_allowed and v_teacher_role='teacher' then
      -- Ignore legacy import/approval/subject-leader flags and use the exact
      -- teacher/class/subject pairs from the active timetable, read-only.
      v_grant:=jsonb_build_object(
        'teacher_id',p_teacher_id,'teacher_name_snapshot',p_teacher_name,
        'can_view',true,'can_import',false,'can_approve',false,
        'is_subject_leader',false,'is_supervisor',false,
        'allowed_subject_names','[]'::jsonb,
        'allowed_class_names','[]'::jsonb,'allowed_class_subjects','[]'::jsonb
      );
      v_scope:=public.academic_performance_get_timetable_scope(
        null,p_teacher_name,false,false,'{}'::text[]
      );
    else
      v_grant:=null;
      v_scope:=jsonb_build_object(
        'active_timetable_id',null,'school_classes','[]'::jsonb,
        'classes','[]'::jsonb,'subjects','[]'::jsonb,'class_subjects','[]'::jsonb
      );
    end if;
  end if;

  if coalesce(p_include_archive,false) then
    v_archive:=public.academic_performance_bootstrap();
  end if;

  return jsonb_build_object('grant',v_grant,'scope',v_scope,'archive',v_archive);
end;
$$;

revoke all on function public.academic_performance_get_request_context(bigint,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.academic_performance_get_request_context(bigint,text,boolean,boolean) to service_role;
