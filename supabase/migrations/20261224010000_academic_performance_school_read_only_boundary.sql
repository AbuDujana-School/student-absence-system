-- Explicit school-wide read-only scope for delegated academic viewers.
-- No academic records, imports, teacher schedules, PINs, or existing grants are removed.
-- The Edge Function enforces General-Admin-only writes independently of legacy grant values.

create or replace function public.academic_performance_get_school_read_scope()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with published_timetables as (
    select v.id
      from public.timetable_weekly_versions v
     where v.status in ('active','superseded')
  ),
  active_timetable as (
    select v.id
      from public.timetable_weekly_versions v
     where v.status='active'
     order by v.activated_at desc nulls last,v.version desc
     limit 1
  ),
  class_rows as (
    select c.name
      from public.classes c
     where length(btrim(coalesce(c.name,'')))>0
       and case
         when split_part(c.name,'/',1) in ('9','10','11','12') then split_part(c.name,'/',1)
         when split_part(c.name,'/',2) in ('9','10','11','12') then split_part(c.name,'/',2)
         when c.name in ('9','10','11','12') then c.name
         else null
       end is not null
  ),
  subject_rows as (
    select s.name
      from academic_performance.academic_subjects s
     where length(btrim(coalesce(s.name,'')))>0
  ),
  pair_rows as (
    select distinct
      btrim(section.value)||chr(31)||coalesce(matched_subject.name,btrim(cell.subject)) as pair_key
      from published_timetables published
      join public.timetable_weekly_cells cell on cell.version_id=published.id
      cross join lateral jsonb_array_elements_text(coalesce(cell.class_sections,'[]'::jsonb)) section(value)
      left join lateral (
        select s.name
          from academic_performance.academic_subjects s
         where s.is_active=true
           and (
             academic_performance.normalize_student_name(s.name)
               =academic_performance.normalize_student_name(btrim(cell.subject))
             or exists(
               select 1
                 from unnest(s.aliases) alias_name(value)
                where academic_performance.normalize_student_name(alias_name.value)
                  =academic_performance.normalize_student_name(btrim(cell.subject))
             )
           )
         order by s.name
         limit 1
      ) matched_subject on true
     where cell.cell_status='teaching'
       and length(btrim(coalesce(cell.subject,'')))>0
       and exists(select 1 from class_rows cls where cls.name=btrim(section.value))
  )
  select jsonb_build_object(
    'active_timetable_id',(select id from active_timetable),
    'school_classes',coalesce((select jsonb_agg(name order by name) from class_rows),'[]'::jsonb),
    'classes',coalesce((select jsonb_agg(name order by name) from class_rows),'[]'::jsonb),
    'subjects',coalesce((select jsonb_agg(name order by name) from subject_rows),'[]'::jsonb),
    'class_subjects',coalesce((select jsonb_agg(pair_key order by pair_key) from pair_rows),'[]'::jsonb)
  );
$$;

revoke all on function public.academic_performance_get_school_read_scope() from public,anon,authenticated;
grant execute on function public.academic_performance_get_school_read_scope() to service_role;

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
  v_school_scope jsonb;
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

    -- The main application permission is always the entry gate.
    -- Additional-admin overrides only control entry; they never imply a wider scope.
    if coalesce((v_teacher_permissions->>'additionalAdmin')::boolean,false)
       and jsonb_typeof(v_teacher_permissions->'additionalAdminOverrides')='object'
       and (v_teacher_permissions->'additionalAdminOverrides') ? 'academicPerformance' then
      v_entry_allowed:=coalesce((v_teacher_permissions->'additionalAdminOverrides'->>'academicPerformance')::boolean,false);
    else
      v_entry_allowed:=coalesce((v_teacher_permissions->>'academicPerformance')::boolean,false);
    end if;

    -- Scope is an independent explicit grant. This works for teacher and custom
    -- accounts alike; no title, name, or additional-admin status widens visibility.
    if v_entry_allowed
       and v_teacher_role in ('teacher','custom')
       and v_teacher_permissions->>'academicPerformanceScope'='school_read' then
      v_grant:=jsonb_build_object(
        'teacher_id',p_teacher_id,
        'teacher_name_snapshot',p_teacher_name,
        'can_view',true,
        'can_import',false,
        'can_approve',false,
        'is_subject_leader',false,
        'is_supervisor',false,
        'is_schoolwide_reader',true,
        'allowed_subject_names','[]'::jsonb,
        'allowed_class_names','[]'::jsonb,
        'allowed_class_subjects','[]'::jsonb
      );
      v_scope:=public.academic_performance_get_school_read_scope();

    elsif v_entry_allowed and v_teacher_role='custom' then
      -- Preserve explicitly configured legacy custom-supervisor ranges, read-only.
      select jsonb_build_object(
        'teacher_id',a.teacher_id,'teacher_name_snapshot',a.teacher_name_snapshot,
        'can_view',a.can_view,'can_import',false,'can_approve',false,
        'is_subject_leader',false,'is_supervisor',a.is_supervisor,
        'is_schoolwide_reader',false,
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
      -- The main beneficiary permission and its explicit scope selector are
      -- the sole access controls for teachers. Legacy teacher_access rows are
      -- retained for audit/history but cannot override the current assignment
      -- scope or restore any import/approval capability.
      v_grant:=jsonb_build_object(
        'teacher_id',p_teacher_id,'teacher_name_snapshot',p_teacher_name,
        'can_view',true,'can_import',false,'can_approve',false,
        'is_subject_leader',false,'is_supervisor',false,'is_schoolwide_reader',false,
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
