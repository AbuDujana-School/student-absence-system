-- Explicit, read-only supervision scope for custom school principals.
-- Existing teacher and subject-leader grants remain unchanged.
alter table academic_performance.teacher_access
  add column is_supervisor boolean not null default false,
  add column allowed_class_names text[] not null default '{}',
  add column allowed_class_subjects text[] not null default '{}';

alter table academic_performance.teacher_access
  add constraint academic_teacher_access_supervisor_read_only check (
    not is_supervisor or (
      can_view and not can_import and not can_approve and not is_subject_leader
      and cardinality(allowed_class_names)>0
      and cardinality(allowed_subject_names)>0
      and cardinality(allowed_class_subjects)>0
    )
  ),
  add constraint academic_teacher_access_supervisor_limits check (
    cardinality(allowed_class_names)<=80 and cardinality(allowed_class_subjects)<=500
  );

-- Keep the main-app entry permission as the first gate. Custom principals only
-- appear in this directory after that permission is granted.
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
        'id',t.id,'name',t.name,'role',t.role,'entry_allowed',true,
        'can_view',coalesce(a.can_view,t.role='teacher'),
        'can_import',coalesce(a.can_import,false),
        'can_approve',coalesce(a.can_approve,false),
        'is_subject_leader',coalesce(a.is_subject_leader,false),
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

-- A custom principal can only receive an explicit supervisor grant. Its
-- class/subject selections must describe a complete, validated matrix so
-- legacy scoped read RPCs cannot widen the scope through separate arrays.
create or replace function public.academic_performance_set_teacher_access(
  p_teacher_id bigint,
  p_can_view boolean,
  p_can_import boolean,
  p_can_approve boolean,
  p_is_subject_leader boolean,
  p_is_supervisor boolean,
  p_allowed_subject_names text[],
  p_allowed_class_names text[],
  p_allowed_class_subjects text[],
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_teacher_name text;
  v_teacher_role text;
  v_subject_names text[] := coalesce(p_allowed_subject_names,'{}'::text[]);
  v_class_names text[] := coalesce(p_allowed_class_names,'{}'::text[]);
  v_class_subjects text[] := coalesce(p_allowed_class_subjects,'{}'::text[]);
  v_result jsonb;
  v_expected_pairs bigint;
begin
  if p_teacher_id is null or length(btrim(coalesce(p_actor,'')))=0 then
    raise exception 'ACADEMIC_ACCESS_INVALID_INPUT';
  end if;
  if coalesce(p_can_import,false) and not coalesce(p_can_view,false) then
    raise exception 'ACADEMIC_ACCESS_IMPORT_REQUIRES_VIEW';
  end if;
  if coalesce(p_can_approve,false) and not coalesce(p_can_import,false) then
    raise exception 'ACADEMIC_ACCESS_APPROVAL_REQUIRES_IMPORT';
  end if;
  if cardinality(v_subject_names)>80 or exists(
    select 1 from unnest(v_subject_names) as item
    where length(btrim(coalesce(item,'')))=0 or length(btrim(item))>160
  ) then
    raise exception 'ACADEMIC_ACCESS_INVALID_SUBJECT_SCOPE';
  end if;
  select coalesce(array_agg(distinct btrim(value) order by btrim(value)),'{}'::text[])
    into v_subject_names from unnest(v_subject_names) as subjects(value);
  if exists(
    select 1 from unnest(v_subject_names) as requested(subject_name)
    where not exists(select 1 from academic_performance.academic_subjects s
                     where s.is_active=true and s.name=requested.subject_name)
  ) then
    raise exception 'ACADEMIC_ACCESS_UNKNOWN_SUBJECT';
  end if;

  select t.name,t.role into v_teacher_name,v_teacher_role
    from public.teachers t
   where t.id=p_teacher_id;
  if not found or v_teacher_name is null then raise exception 'ACADEMIC_TEACHER_NOT_FOUND'; end if;
  if v_teacher_role not in ('teacher','custom') then raise exception 'ACADEMIC_TEACHER_NOT_FOUND'; end if;

  if coalesce(p_is_supervisor,false) then
    if v_teacher_role<>'custom' or not coalesce(p_can_view,false)
       or coalesce(p_can_import,false) or coalesce(p_can_approve,false)
       or coalesce(p_is_subject_leader,false) then
      raise exception 'ACADEMIC_SUPERVISOR_MUST_BE_CUSTOM_READ_ONLY';
    end if;
    if cardinality(v_class_names)>80 or cardinality(v_class_subjects)>500
       or cardinality(v_class_names)=0 or cardinality(v_subject_names)=0
       or cardinality(v_class_subjects)=0 then
      raise exception 'ACADEMIC_SUPERVISOR_SCOPE_REQUIRED';
    end if;
    if exists(
      select 1 from unnest(v_class_names) as requested(class_name)
      where length(btrim(coalesce(requested.class_name,'')))=0
         or length(btrim(requested.class_name))>120
    ) then raise exception 'ACADEMIC_SUPERVISOR_CLASS_SCOPE_INVALID'; end if;
    select coalesce(array_agg(distinct btrim(value) order by btrim(value)),'{}'::text[])
      into v_class_names from unnest(v_class_names) as classes(value);
    if exists(
      select 1 from unnest(v_class_names) as requested(class_name)
      where not exists(select 1 from public.classes c where c.name=requested.class_name)
    ) then raise exception 'ACADEMIC_SUPERVISOR_UNKNOWN_CLASS'; end if;
    if exists(
      select 1 from unnest(v_class_subjects) as requested(pair_key)
      where pair_key is null or length(btrim(pair_key))=0
         or length(coalesce(pair_key,''))>320
         or length(coalesce(pair_key,''))-length(replace(coalesce(pair_key,''),chr(31),''))<>1
         or not (split_part(pair_key,chr(31),1)=any(v_class_names))
         or not (split_part(pair_key,chr(31),2)=any(v_subject_names))
    ) then
      raise exception 'ACADEMIC_SUPERVISOR_CLASS_SUBJECT_PAIR_INVALID';
    end if;
    select coalesce(array_agg(distinct btrim(value) order by btrim(value)),'{}'::text[])
      into v_class_subjects from unnest(v_class_subjects) as pairs(value);
    v_expected_pairs:=cardinality(v_class_names)::bigint*cardinality(v_subject_names)::bigint;
    if cardinality(v_class_subjects)::bigint<>v_expected_pairs or exists(
      select 1 from unnest(v_class_names) as classes(class_name)
      cross join unnest(v_subject_names) as subjects(subject_name)
      where not ((classes.class_name||chr(31)||subjects.subject_name)=any(v_class_subjects))
    ) then
      raise exception 'ACADEMIC_SUPERVISOR_SCOPE_MUST_BE_COMPLETE_MATRIX';
    end if;
  else
    if v_teacher_role='custom' and coalesce(p_can_view,false) then
      raise exception 'ACADEMIC_CUSTOM_PRINCIPAL_REQUIRES_SUPERVISOR_SCOPE';
    end if;
    if cardinality(v_class_names)>0 or cardinality(v_class_subjects)>0 then
      raise exception 'ACADEMIC_ACCESS_CLASS_SCOPE_ONLY_FOR_SUPERVISORS';
    end if;
    if coalesce(p_is_subject_leader,false) and
       (v_teacher_role<>'teacher' or not coalesce(p_can_view,false) or cardinality(v_subject_names)=0) then
      raise exception 'ACADEMIC_SUBJECT_LEADER_REQUIRES_SUBJECT_SCOPE';
    end if;
  end if;

  if not coalesce(p_can_view,false) and not coalesce(p_can_import,false)
     and not coalesce(p_can_approve,false) and not coalesce(p_is_subject_leader,false)
     and not coalesce(p_is_supervisor,false) and v_teacher_role='custom' then
    delete from academic_performance.teacher_access where teacher_id=p_teacher_id;
    v_result:=jsonb_build_object(
      'teacher_id',p_teacher_id,'teacher_name',v_teacher_name,
      'can_view',false,'can_import',false,'can_approve',false,
      'is_subject_leader',false,'is_supervisor',false,
      'allowed_subject_names','[]'::jsonb,'allowed_class_names','[]'::jsonb,
      'allowed_class_subjects','[]'::jsonb
    );
  else
    insert into academic_performance.teacher_access(
      teacher_id,teacher_name_snapshot,can_view,can_import,can_approve,
      is_subject_leader,is_supervisor,allowed_subject_names,allowed_class_names,
      allowed_class_subjects,updated_by,updated_at
    ) values(
      p_teacher_id,v_teacher_name,coalesce(p_can_view,false),coalesce(p_can_import,false),
      coalesce(p_can_approve,false),coalesce(p_is_subject_leader,false),
      coalesce(p_is_supervisor,false),v_subject_names,v_class_names,v_class_subjects,p_actor,now()
    )
    on conflict(teacher_id) do update set
      teacher_name_snapshot=excluded.teacher_name_snapshot,
      can_view=excluded.can_view,can_import=excluded.can_import,
      can_approve=excluded.can_approve,is_subject_leader=excluded.is_subject_leader,
      is_supervisor=excluded.is_supervisor,allowed_subject_names=excluded.allowed_subject_names,
      allowed_class_names=excluded.allowed_class_names,allowed_class_subjects=excluded.allowed_class_subjects,
      updated_by=excluded.updated_by,updated_at=excluded.updated_at;
    v_result:=jsonb_build_object(
      'teacher_id',p_teacher_id,'teacher_name',v_teacher_name,
      'can_view',coalesce(p_can_view,false),'can_import',coalesce(p_can_import,false),
      'can_approve',coalesce(p_can_approve,false),'is_subject_leader',coalesce(p_is_subject_leader,false),
      'is_supervisor',coalesce(p_is_supervisor,false),
      'allowed_subject_names',to_jsonb(v_subject_names),
      'allowed_class_names',to_jsonb(v_class_names),
      'allowed_class_subjects',to_jsonb(v_class_subjects)
    );
  end if;

  insert into academic_performance.academic_audit_events(
    event_type,actor_name,target_type,target_id,details
  ) values(
    'access_grant_changed',p_actor,'teacher',p_teacher_id::text,v_result
  );
  return v_result;
end;
$$;

-- The legacy setter cannot grant supervisor scopes. Keep it unavailable to
-- service_role so all future access changes use the validated, expanded RPC.
revoke all on function public.academic_performance_set_teacher_access(bigint,boolean,boolean,boolean,boolean,text[],text)
  from public,anon,authenticated,service_role;
revoke all on function public.academic_performance_set_teacher_access(bigint,boolean,boolean,boolean,boolean,boolean,text[],text[],text[],text)
  from public,anon,authenticated;
grant execute on function public.academic_performance_set_teacher_access(bigint,boolean,boolean,boolean,boolean,boolean,text[],text[],text[],text)
  to service_role;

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
  v_allowed_subject_names text[] := '{}'::text[];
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
      select jsonb_build_object(
        'teacher_id',a.teacher_id,'teacher_name_snapshot',a.teacher_name_snapshot,
        'can_view',a.can_view,'can_import',a.can_import,'can_approve',a.can_approve,
        'is_subject_leader',a.is_subject_leader,'is_supervisor',a.is_supervisor,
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
      select jsonb_build_object(
        'teacher_id',a.teacher_id,'teacher_name_snapshot',a.teacher_name_snapshot,
        'can_view',a.can_view,'can_import',a.can_import,'can_approve',a.can_approve,
        'is_subject_leader',a.is_subject_leader,'is_supervisor',false,
        'allowed_subject_names',a.allowed_subject_names,
        'allowed_class_names','[]'::jsonb,'allowed_class_subjects','[]'::jsonb,
        'updated_by',a.updated_by,'updated_at',a.updated_at
      ) into v_grant
      from academic_performance.teacher_access a
      where a.teacher_id=p_teacher_id and a.is_supervisor=false;
      if v_grant is null then
        v_grant:=jsonb_build_object(
          'teacher_id',p_teacher_id,'teacher_name_snapshot',p_teacher_name,
          'can_view',true,'can_import',false,'can_approve',false,
          'is_subject_leader',false,'is_supervisor',false,'allowed_subject_names','[]'::jsonb,
          'allowed_class_names','[]'::jsonb,'allowed_class_subjects','[]'::jsonb
        );
      end if;
      if coalesce((v_grant->>'can_view')::boolean,false) then
        select coalesce(array_agg(value),'{}'::text[])
          into v_allowed_subject_names
          from jsonb_array_elements_text(coalesce(v_grant->'allowed_subject_names','[]'::jsonb)) as allowed(value);
        v_scope:=public.academic_performance_get_timetable_scope(
          null,p_teacher_name,false,
          coalesce((v_grant->>'is_subject_leader')::boolean,false),
          v_allowed_subject_names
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

revoke all on function public.academic_performance_list_teacher_access() from public,anon,authenticated;
grant execute on function public.academic_performance_list_teacher_access() to service_role;
revoke all on function public.academic_performance_get_request_context(bigint,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.academic_performance_get_request_context(bigint,text,boolean,boolean) to service_role;
