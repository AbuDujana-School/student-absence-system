-- Academic Performance: make General Admin the only manager.
-- Scope is resolved from the explicit beneficiary permission:
--   academicPerformance = entry gate
--   academicPerformanceScope = assigned | school_read
-- This migration does not rewrite/delete any school, timetable, PIN, result,
-- import, student, teacher, or existing access-grant rows.

create or replace function public.academic_performance_list_teacher_access()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'teachers',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',t.id,
        'name',t.name,
        'role',t.role,
        'entry_allowed',true,
        'academic_scope',case
          when coalesce((t.permissions->>'additionalAdmin')::boolean,false)
            and jsonb_typeof(t.permissions->'additionalAdminOverrides')='object'
            and (t.permissions->'additionalAdminOverrides') ? 'academicPerformanceScope'
          then coalesce(t.permissions->'additionalAdminOverrides'->>'academicPerformanceScope','assigned')
          else coalesce(t.permissions->>'academicPerformanceScope','assigned')
        end,
        'can_view',case
          when (
            case
              when coalesce((t.permissions->>'additionalAdmin')::boolean,false)
                and jsonb_typeof(t.permissions->'additionalAdminOverrides')='object'
                and (t.permissions->'additionalAdminOverrides') ? 'academicPerformanceScope'
              then coalesce(t.permissions->'additionalAdminOverrides'->>'academicPerformanceScope','assigned')
              else coalesce(t.permissions->>'academicPerformanceScope','assigned')
            end
          )='school_read' then true
          else coalesce(a.can_view,t.role='teacher')
        end,
        -- UI compatibility only: non-admin operational grants are deliberately disabled.
        'can_import',false,
        'can_approve',false,
        'is_subject_leader',false,
        'is_supervisor',coalesce(a.is_supervisor,false),
        'allowed_subject_names',to_jsonb(coalesce(a.allowed_subject_names,'{}'::text[])),
        'allowed_class_names',to_jsonb(coalesce(a.allowed_class_names,'{}'::text[])),
        'allowed_class_subjects',to_jsonb(coalesce(a.allowed_class_subjects,'{}'::text[]))
      ) order by t.name,t.id)
      from public.teachers t
      left join academic_performance.teacher_access a on a.teacher_id=t.id
      where t.role in ('teacher','custom')
        and case
          when coalesce((t.permissions->>'additionalAdmin')::boolean,false)
            and jsonb_typeof(t.permissions->'additionalAdminOverrides')='object'
            and (t.permissions->'additionalAdminOverrides') ? 'academicPerformance'
          then coalesce((t.permissions->'additionalAdminOverrides'->>'academicPerformance')::boolean,false)
          else coalesce((t.permissions->>'academicPerformance')::boolean,false)
        end
    ),'[]'::jsonb),
    'classes',coalesce((select jsonb_agg(c.name order by c.name) from public.classes c),'[]'::jsonb)
  );
$$;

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
  v_school_read boolean := false;
  v_grant jsonb := null;
  v_scope jsonb;
  v_archive jsonb := '{}'::jsonb;
begin
  if coalesce(p_is_general_admin,false) then
    v_scope := public.academic_performance_get_timetable_scope(
      null,p_teacher_name,true,false,'{}'::text[]
    );
  else
    if p_teacher_id is null or length(btrim(coalesce(p_teacher_name,'')))=0 then
      raise exception 'ACADEMIC_CONTEXT_INVALID_PRINCIPAL';
    end if;

    select t.role,coalesce(t.permissions,'{}'::jsonb)
      into v_teacher_role,v_teacher_permissions
      from public.teachers t
     where t.id=p_teacher_id and t.name=p_teacher_name;
    if not found then raise exception 'ACADEMIC_CONTEXT_INVALID_PRINCIPAL'; end if;

    -- Additional-admin overrides take precedence only for permissions they explicitly contain.
    if coalesce((v_teacher_permissions->>'additionalAdmin')::boolean,false)
       and jsonb_typeof(v_teacher_permissions->'additionalAdminOverrides')='object'
       and (v_teacher_permissions->'additionalAdminOverrides') ? 'academicPerformance' then
      v_entry_allowed:=coalesce((v_teacher_permissions->'additionalAdminOverrides'->>'academicPerformance')::boolean,false);
    else
      v_entry_allowed:=coalesce((v_teacher_permissions->>'academicPerformance')::boolean,false);
    end if;

    if coalesce((v_teacher_permissions->>'additionalAdmin')::boolean,false)
       and jsonb_typeof(v_teacher_permissions->'additionalAdminOverrides')='object'
       and (v_teacher_permissions->'additionalAdminOverrides') ? 'academicPerformanceScope' then
      v_school_read:=coalesce(v_teacher_permissions->'additionalAdminOverrides'->>'academicPerformanceScope','assigned')='school_read';
    else
      v_school_read:=coalesce(v_teacher_permissions->>'academicPerformanceScope','assigned')='school_read';
    end if;

    if v_entry_allowed and v_school_read and v_teacher_role in ('teacher','custom') then
      -- Explicit school-wide permission: all school class/subject records are readable,
      -- while all write capabilities are hard-disabled by the Edge Function policy.
      v_grant:=jsonb_build_object(
        'teacher_id',p_teacher_id,
        'teacher_name_snapshot',p_teacher_name,
        'can_view',true,
        'can_import',false,
        'can_approve',false,
        'is_subject_leader',false,
        'is_supervisor',false,
        'academic_scope','school_read',
        'allowed_subject_names','[]'::jsonb,
        'allowed_class_names','[]'::jsonb,
        'allowed_class_subjects','[]'::jsonb
      );
      v_scope:=public.academic_performance_get_timetable_scope(
        null,p_teacher_name,true,false,'{}'::text[]
      );
    elsif v_entry_allowed and v_teacher_role='custom' then
      -- Existing custom supervisors retain their explicit class/subject matrix.
      select jsonb_build_object(
        'teacher_id',a.teacher_id,
        'teacher_name_snapshot',a.teacher_name_snapshot,
        'can_view',a.can_view,
        'can_import',false,
        'can_approve',false,
        'is_subject_leader',false,
        'is_supervisor',a.is_supervisor,
        'academic_scope','assigned',
        'allowed_subject_names',to_jsonb(a.allowed_subject_names),
        'allowed_class_names',to_jsonb(a.allowed_class_names),
        'allowed_class_subjects',to_jsonb(a.allowed_class_subjects),
        'updated_by',a.updated_by,
        'updated_at',a.updated_at
      ) into v_grant
      from academic_performance.teacher_access a
      where a.teacher_id=p_teacher_id
        and a.is_supervisor=true
        and a.can_view=true
        and a.can_import=false
        and a.can_approve=false;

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
          'active_timetable_id',null,
          'school_classes','[]'::jsonb,
          'classes','[]'::jsonb,
          'subjects','[]'::jsonb,
          'class_subjects','[]'::jsonb
        );
      end if;
    elsif v_entry_allowed and v_teacher_role='teacher' then
      -- Legacy can_import / can_approve / subject-leader settings remain stored,
      -- but are not used to grant operational access or widen a teacher's scope.
      select jsonb_build_object(
        'teacher_id',a.teacher_id,
        'teacher_name_snapshot',a.teacher_name_snapshot,
        'can_view',a.can_view,
        'can_import',false,
        'can_approve',false,
        'is_subject_leader',false,
        'is_supervisor',false,
        'academic_scope','assigned',
        'allowed_subject_names',a.allowed_subject_names,
        'allowed_class_names','[]'::jsonb,
        'allowed_class_subjects','[]'::jsonb,
        'updated_by',a.updated_by,
        'updated_at',a.updated_at
      ) into v_grant
      from academic_performance.teacher_access a
      where a.teacher_id=p_teacher_id and a.is_supervisor=false;

      if v_grant is null then
        v_grant:=jsonb_build_object(
          'teacher_id',p_teacher_id,
          'teacher_name_snapshot',p_teacher_name,
          'can_view',true,
          'can_import',false,
          'can_approve',false,
          'is_subject_leader',false,
          'is_supervisor',false,
          'academic_scope','assigned',
          'allowed_subject_names','[]'::jsonb,
          'allowed_class_names','[]'::jsonb,
          'allowed_class_subjects','[]'::jsonb
        );
      end if;

      if coalesce((v_grant->>'can_view')::boolean,false) then
        -- Only the current timetable's exact teacher assignments define this scope.
        v_scope:=public.academic_performance_get_timetable_scope(
          null,p_teacher_name,false,false,'{}'::text[]
        );
      else
        v_scope:=jsonb_build_object(
          'active_timetable_id',null,
          'school_classes','[]'::jsonb,
          'classes','[]'::jsonb,
          'subjects','[]'::jsonb,
          'class_subjects','[]'::jsonb
        );
      end if;
    else
      v_grant:=null;
      v_scope:=jsonb_build_object(
        'active_timetable_id',null,
        'school_classes','[]'::jsonb,
        'classes','[]'::jsonb,
        'subjects','[]'::jsonb,
        'class_subjects','[]'::jsonb
      );
    end if;
  end if;

  if coalesce(p_include_archive,false) then
    v_archive:=public.academic_performance_bootstrap();
  end if;
  return jsonb_build_object('grant',v_grant,'scope',v_scope,'archive',v_archive);
end;
$$;

revoke all on function public.academic_performance_list_teacher_access() from public,anon,authenticated;
grant execute on function public.academic_performance_list_teacher_access() to service_role;
revoke all on function public.academic_performance_get_request_context(bigint,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.academic_performance_get_request_context(bigint,text,boolean,boolean) to service_role;
