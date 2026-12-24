-- Replace the legacy timetable scope helper with an exact assignment-based scope.
-- The school-wide branch returns the real class-subject pairs from the active
-- timetable; it never creates a synthetic classes x subjects cross-product.
create or replace function public.academic_performance_get_timetable_scope(
  p_version_id uuid,
  p_teacher_name text,
  p_is_general_admin boolean,
  p_is_subject_leader boolean,
  p_allowed_subject_names text[]
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $
  with chosen_version as (
    select coalesce(
      p_version_id,
      (select v.id from public.timetable_weekly_versions v
        where v.status='active'
        order by v.version desc,v.activated_at desc nulls last
        limit 1)
    ) as version_id
  ),
  school_classes as (
    select coalesce(array_agg(c.name order by c.name),'{}'::text[]) as names
      from public.classes c
  ),
  catalogue_subjects as (
    select coalesce(array_agg(s.name order by s.name),'{}'::text[]) as names
      from academic_performance.academic_subjects s
     where s.is_active=true
  ),
  timetable_pairs as (
    select distinct
      lower(regexp_replace(btrim(coalesce(c.matched_teacher_name,'')),'\s+',' ','g')) as teacher_key,
      btrim(section.value) as class_name,
      btrim(c.subject) as subject_name
      from chosen_version v
      join public.timetable_weekly_cells c on c.version_id=v.version_id
      cross join lateral jsonb_array_elements_text(
        case when jsonb_typeof(c.class_sections)='array' then c.class_sections else '[]'::jsonb end
      ) as section(value)
     where c.cell_status='teaching'
       and c.match_status='matched'
       and length(btrim(coalesce(c.matched_teacher_name,'')))>0
       and length(btrim(section.value))>0
       and length(btrim(coalesce(c.subject,'')))>0
  ),
  school_scope as (
    select
      coalesce(array_agg(distinct class_name order by class_name),'{}'::text[]) as classes,
      coalesce(array_agg(distinct subject_name order by subject_name),'{}'::text[]) as subjects,
      coalesce(array_agg(distinct class_name||chr(31)||subject_name
                         order by class_name||chr(31)||subject_name),'{}'::text[]) as pairs
      from timetable_pairs
  ),
  teacher_scope as (
    select
      coalesce(array_agg(distinct class_name order by class_name),'{}'::text[]) as classes,
      coalesce(array_agg(distinct subject_name order by subject_name),'{}'::text[]) as subjects,
      coalesce(array_agg(distinct class_name||chr(31)||subject_name
                         order by class_name||chr(31)||subject_name),'{}'::text[]) as pairs
      from timetable_pairs
     where teacher_key=lower(regexp_replace(btrim(coalesce(p_teacher_name,'')),'\s+',' ','g'))
  )
  select jsonb_build_object(
    'active_timetable_id',(select version_id from chosen_version),
    'school_classes',to_jsonb((select names from school_classes)),
    'classes',case
      when coalesce(p_is_general_admin,false) then to_jsonb((select names from school_classes))
      else to_jsonb((select classes from teacher_scope)) end,
    'subjects',case
      when coalesce(p_is_general_admin,false) then to_jsonb((select names from catalogue_subjects))
      else to_jsonb((select subjects from teacher_scope)) end,
    'class_subjects',case
      when coalesce(p_is_general_admin,false) then to_jsonb((select pairs from school_scope))
      else to_jsonb((select pairs from teacher_scope)) end
  );
$;

revoke all on function public.academic_performance_get_timetable_scope(uuid,text,boolean,boolean,text[]) from public,anon,authenticated;
grant execute on function public.academic_performance_get_timetable_scope(uuid,text,boolean,boolean,text[]) to service_role;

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
  v_teacher_view_allowed boolean := true;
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
      -- Preserve an explicit academic view denial, but ignore all legacy write,
      -- approval and subject-leader expansion flags for every teacher.
      select a.can_view into v_teacher_view_allowed
        from academic_performance.teacher_access a
       where a.teacher_id=p_teacher_id and a.is_supervisor=false;
      if not found then v_teacher_view_allowed:=true; end if;
      v_grant:=jsonb_build_object(
        'teacher_id',p_teacher_id,'teacher_name_snapshot',p_teacher_name,
        'can_view',v_teacher_view_allowed,'can_import',false,'can_approve',false,
        'is_subject_leader',false,'is_supervisor',false,
        'allowed_subject_names','[]'::jsonb,
        'allowed_class_names','[]'::jsonb,'allowed_class_subjects','[]'::jsonb
      );
      if v_teacher_view_allowed then
        v_scope:=public.academic_performance_get_timetable_scope(
          null,p_teacher_name,false,false,'{}'::text[]
        );
      else
        v_scope:=jsonb_build_object(
          'active_timetable_id',null,'school_classes','[]'::jsonb,
          'classes','[]'::jsonb,'subjects','[]'::jsonb,'class_subjects','[]'::jsonb
        );
      end if;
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
