-- Academic permission scopes and subject-merit certificate source.
-- Additive functions only: no student, teacher, grade, or existing permission rows are modified.
begin;

create or replace function public.academic_performance_get_department_subject_names(
  p_category text
) returns text[]
language sql
stable
security invoker
set search_path=pg_catalog
as $department_subject_names$
  with active_timetable as materialized (
    select v.id
      from public.timetable_weekly_versions v
     where v.status='active'
     order by v.version desc,v.activated_at desc nulls last
     limit 1
  ),
  school_classes as materialized (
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
  department_cells as materialized (
    select distinct btrim(cell.subject) as timetable_subject
      from active_timetable active
      join public.timetable_weekly_cells cell on cell.version_id=active.id
      join public.teachers teacher
        on teacher.role='teacher'
       and teacher.name=btrim(coalesce(cell.matched_teacher_name,''))
      cross join lateral jsonb_array_elements_text(
        coalesce(cell.class_sections,'[]'::jsonb)
      ) section(value)
      join school_classes cls on cls.name=btrim(section.value)
     where cell.cell_status='teaching'
       and cell.match_status='matched'
       and length(btrim(coalesce(cell.subject,'')))>0
       and nullif(btrim(coalesce(p_category,'')),'') is not null
       and lower(regexp_replace(btrim(coalesce(teacher.permissions->>'category','')),'\\s+',' ','g'))
           =lower(regexp_replace(btrim(p_category),'\\s+',' ','g'))
  ),
  canonical_subjects as materialized (
    select coalesce(canonical.name,btrim(d.timetable_subject)) as subject_name
      from department_cells d
      left join lateral (
        select subject.name
          from academic_performance.academic_subjects subject
         where subject.is_active=true
           and (
             academic_performance.normalize_student_name(subject.name)
               =academic_performance.normalize_student_name(btrim(d.timetable_subject))
             or exists (
               select 1 from unnest(subject.aliases) alias_name(value)
                where academic_performance.normalize_student_name(alias_name.value)
                  =academic_performance.normalize_student_name(btrim(d.timetable_subject))
             )
           )
         order by subject.name
         limit 1
      ) canonical on true
  )
  select coalesce(array_agg(distinct subject_name order by subject_name),'{}'::text[])
    from canonical_subjects;
$department_subject_names$;
revoke all on function public.academic_performance_get_department_subject_names(text) from public,anon,authenticated;
grant execute on function public.academic_performance_get_department_subject_names(text) to service_role;

create or replace function public.academic_performance_get_teacher_subject_read_scope(
  p_allowed_subject_names text[],
  p_extra_class_subjects text[] default '{}'::text[]
) returns jsonb
language plpgsql
stable
security invoker
set search_path=pg_catalog
as $$
declare
  v_options jsonb;
  v_pairs text[] := '{}'::text[];
  v_classes text[] := '{}'::text[];
  v_subjects text[] := '{}'::text[];
begin
  v_options:=public.academic_performance_get_current_timetable_pairs();

  -- Canonicalize timetable subject labels through the active subject catalogue.
  -- This handles harmless aliases such as hamza/diacritic variants without
  -- widening the grant beyond the real active class-subject pairs.
  with options as materialized (
    select option_row.class_name,option_row.subject_name,option_row.key
      from jsonb_to_recordset(coalesce(v_options->'options','[]'::jsonb))
        as option_row(class_name text,subject_name text,key text)
  ), mapped as materialized (
    select o.class_name,o.key,
      coalesce(canonical.name,btrim(o.subject_name)) subject_name
    from options o
    left join lateral (
      select subject.name
        from academic_performance.academic_subjects subject
       where subject.is_active=true
         and (
           academic_performance.normalize_student_name(subject.name)
             =academic_performance.normalize_student_name(btrim(o.subject_name))
           or exists (
             select 1 from unnest(subject.aliases) alias_name(value)
              where academic_performance.normalize_student_name(alias_name.value)
                =academic_performance.normalize_student_name(btrim(o.subject_name))
           )
         )
       order by subject.name limit 1
    ) canonical on true
  )
  select coalesce(array_agg(distinct m.class_name||chr(31)||m.subject_name order by m.class_name||chr(31)||m.subject_name),'{}'::text[])
    into v_pairs
    from mapped m
   where m.subject_name=any(coalesce(p_allowed_subject_names,'{}'::text[]))
      or exists (
        select 1 from unnest(coalesce(p_extra_class_subjects,'{}'::text[])) extra(pair_key)
         where extra.pair_key=m.key
            or extra.pair_key=m.class_name||chr(31)||m.subject_name
      );

  select coalesce(array_agg(distinct split_part(pair_key,chr(31),1) order by split_part(pair_key,chr(31),1)),'{}'::text[]),
         coalesce(array_agg(distinct substr(pair_key,strpos(pair_key,chr(31))+1) order by substr(pair_key,strpos(pair_key,chr(31))+1)),'{}'::text[])
    into v_classes,v_subjects
    from unnest(v_pairs) pairs(pair_key)
   where strpos(pair_key,chr(31))>1;

  return jsonb_build_object(
    'active_timetable_id',v_options->'active_timetable_id',
    'school_classes',coalesce(v_options->'classes','[]'::jsonb),
    'classes',to_jsonb(v_classes),
    'subjects',to_jsonb(v_subjects),
    'class_subjects',to_jsonb(v_pairs)
  );
end;
$$;

revoke all on function public.academic_performance_get_teacher_subject_read_scope(text[],text[]) from public,anon,authenticated;
grant execute on function public.academic_performance_get_teacher_subject_read_scope(text[],text[]) to service_role;

create or replace function public.academic_performance_get_request_context(
  p_teacher_id bigint,
  p_teacher_name text,
  p_is_general_admin boolean,
  p_include_archive boolean default false,
  p_include_certificate_scope boolean default false
) returns jsonb
language plpgsql
stable
security invoker
set search_path=pg_catalog
as $$
declare
  v_teacher_permissions jsonb := '{}'::jsonb;
  v_teacher_role text;
  v_entry_allowed boolean := false;
  v_grant jsonb := null;
  v_scope jsonb;
  v_archive jsonb := '{}'::jsonb;
  v_overrides jsonb := '{}'::jsonb;
  v_scope_mode text := 'assigned';
  v_extra_class_subjects text[] := '{}'::text[];
  v_leader_subject_names text[] := '{}'::text[];
  v_category text := '';
  v_first_teacher boolean := false;
  v_schoolwide boolean := false;
  v_certificate_scope jsonb := '{}'::jsonb;
begin
  if coalesce(p_is_general_admin,false) then
    v_scope:=public.academic_performance_get_timetable_scope(null,p_teacher_name,true,false,'{}'::text[]);
  else
    if p_teacher_id is null or length(btrim(coalesce(p_teacher_name,'')))=0 then
      raise exception 'ACADEMIC_CONTEXT_INVALID_PRINCIPAL';
    end if;

    select t.role,coalesce(t.permissions,'{}'::jsonb)
      into v_teacher_role,v_teacher_permissions
      from public.teachers t
     where t.id=p_teacher_id and t.name=p_teacher_name;
    if not found then raise exception 'ACADEMIC_CONTEXT_INVALID_PRINCIPAL'; end if;

    v_overrides:=case
      when jsonb_typeof(v_teacher_permissions->'additionalAdminOverrides')='object'
        then v_teacher_permissions->'additionalAdminOverrides'
      else '{}'::jsonb end;

    if coalesce((v_teacher_permissions->>'additionalAdmin')::boolean,false)
       and v_overrides ? 'academicPerformance' then
      v_entry_allowed:=coalesce((v_overrides->>'academicPerformance')::boolean,false);
    else
      v_entry_allowed:=coalesce((v_teacher_permissions->>'academicPerformance')::boolean,false);
    end if;

    v_scope_mode:=case
      when coalesce(v_teacher_permissions->>'academicPerformanceScope',v_overrides->>'academicPerformanceScope')
        in ('assigned','subject_wide','school_read')
        then coalesce(v_teacher_permissions->>'academicPerformanceScope',v_overrides->>'academicPerformanceScope')
      else 'assigned' end;

    if jsonb_typeof(v_teacher_permissions->'academicPerformanceExtraScopes')='array' then
      select coalesce(array_agg(value),'{}'::text[]) into v_extra_class_subjects
      from (select value from jsonb_array_elements_text(v_teacher_permissions->'academicPerformanceExtraScopes') limit 500) extras;
    elsif jsonb_typeof(v_overrides->'academicPerformanceExtraScopes')='array' then
      select coalesce(array_agg(value),'{}'::text[]) into v_extra_class_subjects
      from (select value from jsonb_array_elements_text(v_overrides->'academicPerformanceExtraScopes') limit 500) extras;
    end if;

    v_category:=btrim(coalesce(v_teacher_permissions->>'category',''));
    v_first_teacher:=coalesce((v_teacher_permissions->>'academicPerformanceFirstTeacher')::boolean,false)
      or coalesce((v_overrides->>'academicPerformanceFirstTeacher')::boolean,false);
    v_schoolwide:=coalesce((v_teacher_permissions->>'academicPerformanceSchoolwide')::boolean,false)
      or coalesce((v_overrides->>'academicPerformanceSchoolwide')::boolean,false)
      or v_teacher_permissions->>'academicPerformanceScope'='school_read'
      or v_overrides->>'academicPerformanceScope'='school_read';
    if v_first_teacher then
      v_scope_mode:='subject_wide';
    elsif v_schoolwide then
      v_scope_mode:='school_read';
    end if;
    if v_first_teacher and v_teacher_role='teacher' then
      v_leader_subject_names:=public.academic_performance_get_department_subject_names(v_category);
    elsif jsonb_typeof(v_teacher_permissions->'academicPerformanceLeaderSubjects')='array' then
      -- Backward compatibility for already-saved explicit subject lists.
      select coalesce(array_agg(value),'{}'::text[]) into v_leader_subject_names
      from (select value from jsonb_array_elements_text(v_teacher_permissions->'academicPerformanceLeaderSubjects') limit 80) subjects;
    elsif jsonb_typeof(v_overrides->'academicPerformanceLeaderSubjects')='array' then
      select coalesce(array_agg(value),'{}'::text[]) into v_leader_subject_names
      from (select value from jsonb_array_elements_text(v_overrides->'academicPerformanceLeaderSubjects') limit 80) subjects;
    end if;

    -- Ordinary teachers may issue subject certificates only for their own
    -- current timetable pairs. A designated first teacher receives the
    -- department-wide certificate pair scope only when the separate certificate
    -- permission is also explicitly granted by the General System Admin.
    -- Resolve personal teaching pairs only when the certificate panel or endpoint requests them.
    -- First-teacher analytics remain department-wide, but certificate issuance remains tied
    -- to the selected teacher's own current timetable assignments.
    if p_include_certificate_scope and v_teacher_role='teacher' then
      v_certificate_scope:=public.academic_performance_get_teacher_read_scope(
        p_teacher_name,'assigned','{}'::text[]
      );
    end if;

    if v_entry_allowed and v_teacher_role in ('teacher','custom') and v_scope_mode='school_read' and not v_first_teacher then
      v_grant:=jsonb_build_object(
        'teacher_id',p_teacher_id,'teacher_name_snapshot',p_teacher_name,'can_view',true,
        'can_import',false,'can_approve',false,'is_subject_leader',false,'is_supervisor',false,
        'is_schoolwide_reader',true,'is_subject_wide_reader',false,'academic_scope_mode','school_read',
        'allowed_subject_names','[]'::jsonb,'allowed_class_names','[]'::jsonb,'allowed_class_subjects','[]'::jsonb
      );
      v_scope:=public.academic_performance_get_school_read_scope();

    elsif v_entry_allowed and v_teacher_role='custom' then
      select jsonb_build_object(
        'teacher_id',a.teacher_id,'teacher_name_snapshot',a.teacher_name_snapshot,
        'can_view',a.can_view,'can_import',false,'can_approve',false,'is_subject_leader',false,
        'is_supervisor',a.is_supervisor,'is_schoolwide_reader',false,'is_subject_wide_reader',false,
        'academic_scope_mode','assigned','allowed_subject_names',to_jsonb(a.allowed_subject_names),
        'allowed_class_names',to_jsonb(a.allowed_class_names),'allowed_class_subjects',to_jsonb(a.allowed_class_subjects),
        'updated_by',a.updated_by,'updated_at',a.updated_at
      ) into v_grant
      from academic_performance.teacher_access a
      where a.teacher_id=p_teacher_id and a.is_supervisor=true and a.can_view=true
        and a.can_import=false and a.can_approve=false;

      if v_grant is not null then
        v_scope:=jsonb_build_object('active_timetable_id',null,
          'school_classes',coalesce(v_grant->'allowed_class_names','[]'::jsonb),
          'classes',coalesce(v_grant->'allowed_class_names','[]'::jsonb),
          'subjects',coalesce(v_grant->'allowed_subject_names','[]'::jsonb),
          'class_subjects',coalesce(v_grant->'allowed_class_subjects','[]'::jsonb));
      else
        v_scope:=jsonb_build_object('active_timetable_id',null,'school_classes','[]'::jsonb,
          'classes','[]'::jsonb,'subjects','[]'::jsonb,'class_subjects','[]'::jsonb);
      end if;

    elsif v_entry_allowed and v_teacher_role='teacher' then
      if v_first_teacher then
        -- The system infers the specialty from the teacher directory and expands
        -- every active Grade 9-12 subject taught by that department across its real classes.
        v_scope:=public.academic_performance_get_teacher_subject_read_scope(v_leader_subject_names,v_extra_class_subjects);
        v_scope_mode:='subject_wide';
      elsif v_scope_mode='subject_wide' and cardinality(v_leader_subject_names)>0 then
        v_scope:=public.academic_performance_get_teacher_subject_read_scope(v_leader_subject_names,v_extra_class_subjects);
      else
        -- Existing ordinary/legacy teacher grants keep their current timetable scope.
        v_scope:=public.academic_performance_get_teacher_read_scope(p_teacher_name,v_scope_mode,v_extra_class_subjects);
      end if;
      v_grant:=jsonb_build_object(
        'teacher_id',p_teacher_id,'teacher_name_snapshot',p_teacher_name,'can_view',true,
        'can_import',false,'can_approve',false,'is_subject_leader',v_first_teacher or v_scope_mode='subject_wide',
        'is_supervisor',false,'is_schoolwide_reader',false,'is_subject_wide_reader',v_first_teacher or v_scope_mode='subject_wide',
        'academic_scope_mode',v_scope_mode,
        'allowed_subject_names',coalesce(v_scope->'subjects','[]'::jsonb),
        'allowed_class_names',coalesce(v_scope->'classes','[]'::jsonb),
        'allowed_class_subjects',coalesce(v_scope->'class_subjects','[]'::jsonb)
      );
    else
      v_grant:=null;
      v_scope:=jsonb_build_object('active_timetable_id',null,'school_classes','[]'::jsonb,
        'classes','[]'::jsonb,'subjects','[]'::jsonb,'class_subjects','[]'::jsonb);
    end if;
  end if;

  if p_include_certificate_scope and v_teacher_role='teacher' and v_scope is not null then
    v_scope:=v_scope||jsonb_build_object(
      'certificate_class_subjects',coalesce(v_certificate_scope->'class_subjects','[]'::jsonb)
    );
  end if;

  if coalesce(p_include_archive,false) then v_archive:=public.academic_performance_bootstrap(); end if;
  return jsonb_build_object('grant',v_grant,'scope',v_scope,'archive',v_archive);
end;
$$;

-- Replace the previous four-argument overload so every caller resolves
-- to one request-context function with an opt-in certificate-scope flag.
drop function if exists public.academic_performance_get_request_context(bigint,text,boolean,boolean);
revoke all on function public.academic_performance_get_request_context(bigint,text,boolean,boolean,boolean) from public,anon,authenticated;
grant execute on function public.academic_performance_get_request_context(bigint,text,boolean,boolean,boolean) to service_role;



-- The row-locked beneficiary update wrapper also protects the newly-separated
-- first-teacher, schoolwide, print and certificate capabilities from delegated
-- administrator changes, at the database boundary as well as the Edge Function.
create or replace function public.admin_manage_beneficiary_academic_guarded(
  p_action text,
  p_principal_name text,
  p_principal_role text,
  p_permissions jsonb default null,
  p_pin_hash text default null,
  p_pin_salt text default null,
  p_allow_academic_scope_change boolean default false
) returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_existing_permissions jsonb;
  v_existing_overrides jsonb;
  v_next_overrides jsonb;
  v_key text;
  v_value jsonb;
  v_keys text[]:=array[
    'academicPerformance','academicPerformanceScope','academicPerformanceExtraScopes',
    'academicPerformanceFirstTeacher','academicPerformanceSchoolwide',
    'academicPerformanceReportsPrint','academicPerformanceGradeToppers',
    'academicPerformanceGradeToppersPrint','academicPerformanceSubjectCertificates'
  ];
  v_has_academic_grant boolean:=false;
begin
  if p_action in ('update','delete') then
    if p_action='update' and (p_permissions is null or jsonb_typeof(p_permissions)<>'object') then
      raise exception 'A permissions object is required' using errcode='22023';
    end if;

    if not coalesce(p_allow_academic_scope_change,false) then
      select coalesce(permissions,'{}'::jsonb)
        into v_existing_permissions
        from public.teachers
       where name=p_principal_name and role=p_principal_role
       for update;
      if not found then raise exception 'Beneficiary not found' using errcode='P0002'; end if;

      v_existing_overrides:=case
        when jsonb_typeof(v_existing_permissions->'additionalAdminOverrides')='object'
          then v_existing_permissions->'additionalAdminOverrides'
        else '{}'::jsonb end;

      if p_action='delete' then
        foreach v_key in array v_keys loop
          v_value:=v_existing_permissions->v_key;
          if v_value is not null and v_value<>'false'::jsonb and v_value<>'null'::jsonb
             and not (v_key='academicPerformanceScope' and v_value='"assigned"'::jsonb)
             and not (v_key='academicPerformanceExtraScopes' and v_value='[]'::jsonb) then
            v_has_academic_grant:=true;
          end if;
          v_value:=v_existing_overrides->v_key;
          if v_value is not null and v_value<>'false'::jsonb and v_value<>'null'::jsonb
             and not (v_key='academicPerformanceScope' and v_value='"assigned"'::jsonb)
             and not (v_key='academicPerformanceExtraScopes' and v_value='[]'::jsonb) then
            v_has_academic_grant:=true;
          end if;
        end loop;
        if v_has_academic_grant then
          raise exception 'Academic-performance access is managed by the General System Admin only'
            using errcode='42501';
        end if;
      else
        v_next_overrides:=case
          when jsonb_typeof(p_permissions->'additionalAdminOverrides')='object'
            then p_permissions->'additionalAdminOverrides'
          else '{}'::jsonb end;
        foreach v_key in array v_keys loop
          if (v_existing_permissions->v_key) is distinct from (p_permissions->v_key)
             or (v_existing_overrides->v_key) is distinct from (v_next_overrides->v_key) then
            raise exception 'Academic-performance access is managed by the General System Admin only'
              using errcode='42501';
          end if;
        end loop;
      end if;
    end if;
  end if;

  return public.admin_manage_beneficiary(
    p_action,p_principal_name,p_principal_role,p_permissions,p_pin_hash,p_pin_salt
  );
end;
$$;

revoke all on function public.admin_manage_beneficiary_academic_guarded(
  text,text,text,jsonb,text,text,boolean
) from public,anon,authenticated;
grant execute on function public.admin_manage_beneficiary_academic_guarded(
  text,text,text,jsonb,text,text,boolean
) to service_role;

-- A first teacher is assigned to the teacher's existing department/category.
-- The latest selection automatically replaces the previous first teacher in that
-- department, while the unique index remains the final concurrency safeguard.
create or replace function public.enforce_one_academic_first_teacher_per_specialty()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_category text;
  v_subjects text[];
  v_old public.teachers%rowtype;
  v_old_permissions jsonb;
  v_old_overrides jsonb;
  v_first_teacher boolean := false;
  v_schoolwide boolean := false;
begin
  v_first_teacher:=coalesce((new.permissions->>'academicPerformanceFirstTeacher')::boolean,false)
    or coalesce((new.permissions->'additionalAdminOverrides'->>'academicPerformanceFirstTeacher')::boolean,false);
  v_schoolwide:=coalesce((new.permissions->>'academicPerformanceSchoolwide')::boolean,false)
    or coalesce((new.permissions->'additionalAdminOverrides'->>'academicPerformanceSchoolwide')::boolean,false)
    or new.permissions->>'academicPerformanceScope'='school_read'
    or new.permissions->'additionalAdminOverrides'->>'academicPerformanceScope'='school_read';

  if new.role<>'teacher' then
    if v_first_teacher then
      raise exception 'ACADEMIC_FIRST_TEACHER_REQUIRES_TEACHER';
    end if;
    return new;
  end if;

  if not (v_first_teacher or v_schoolwide) then
    return new;
  end if;

  if not (
    coalesce((new.permissions->>'academicPerformance')::boolean,false)
    or coalesce((new.permissions->'additionalAdminOverrides'->>'academicPerformance')::boolean,false)
  ) then
    raise exception 'ACADEMIC_FIRST_TEACHER_ENTRY_REQUIRED';
  end if;
  if v_first_teacher and v_schoolwide then
    raise exception 'ACADEMIC_FIRST_TEACHER_SCOPE_CONFLICT';
  end if;

  -- School-wide read access is an independent capability. It does not depend
  -- on teaching specialty or a matching timetable assignment.
  if v_schoolwide and not v_first_teacher then
    return new;
  end if;

  v_category:=btrim(coalesce(new.permissions->>'category',''));
  if v_category='' then
    raise exception 'ACADEMIC_FIRST_TEACHER_SPECIALTY_REQUIRED';
  end if;
  if regexp_replace(lower(v_category),'\s+','','g') ~ '(فني|الدعم|إدار|ادار|خدمات|شؤون)' then
    raise exception 'ACADEMIC_FIRST_TEACHER_CATEGORY_NOT_ELIGIBLE';
  end if;

  -- Serialize assignments by specialty. A later selection transfers the title
  -- and returns the previous teacher to their ordinary timetable scope.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(lower(regexp_replace(v_category,'\s+',' ','g')),0)
  );

  v_subjects:=public.academic_performance_get_department_subject_names(v_category);
  if coalesce(cardinality(v_subjects),0)=0 then
    raise exception 'ACADEMIC_FIRST_TEACHER_NO_TIMETABLE_SUBJECT';
  end if;

  for v_old in
    select t.* from public.teachers t
     where t.role='teacher' and t.id<>new.id
       and lower(regexp_replace(btrim(coalesce(t.permissions->>'category','')),'\s+',' ','g'))
         =lower(regexp_replace(v_category,'\s+',' ','g'))
       and (
         coalesce((t.permissions->>'academicPerformanceFirstTeacher')::boolean,false)
         or coalesce((t.permissions->'additionalAdminOverrides'->>'academicPerformanceFirstTeacher')::boolean,false)
       )
     for update
  loop
    v_old_permissions:=coalesce(v_old.permissions,'{}'::jsonb);
    v_old_permissions:=jsonb_set(v_old_permissions,'{academicPerformanceFirstTeacher}','false'::jsonb,true);
    v_old_permissions:=jsonb_set(v_old_permissions,'{academicPerformanceSchoolwide}','false'::jsonb,true);
    v_old_permissions:=jsonb_set(v_old_permissions,'{academicPerformanceScope}','"assigned"'::jsonb,true);
    if jsonb_typeof(v_old_permissions->'additionalAdminOverrides')='object' then
      v_old_overrides:=v_old_permissions->'additionalAdminOverrides';
      v_old_overrides:=jsonb_set(v_old_overrides,'{academicPerformanceFirstTeacher}','false'::jsonb,true);
      v_old_overrides:=jsonb_set(v_old_overrides,'{academicPerformanceSchoolwide}','false'::jsonb,true);
      v_old_overrides:=jsonb_set(v_old_overrides,'{academicPerformanceScope}','"assigned"'::jsonb,true);
      v_old_permissions:=jsonb_set(v_old_permissions,'{additionalAdminOverrides}',v_old_overrides,true);
    end if;
    update public.teachers set permissions=v_old_permissions where id=v_old.id;
  end loop;

  return new;
end;
$$;

drop trigger if exists teachers_academic_first_teacher_specialty_guard on public.teachers;
create trigger teachers_academic_first_teacher_specialty_guard
before insert or update on public.teachers
for each row execute function public.enforce_one_academic_first_teacher_per_specialty();

revoke all on function public.enforce_one_academic_first_teacher_per_specialty() from public,anon,authenticated;

create unique index if not exists teachers_one_academic_first_teacher_per_specialty_uidx
  on public.teachers (
    lower(regexp_replace(btrim(coalesce(permissions->>'category','')),'\s+',' ','g'))
  )
  where role='teacher'
    and (
      coalesce(permissions->>'academicPerformanceFirstTeacher','false')='true'
      or coalesce(permissions->'additionalAdminOverrides'->>'academicPerformanceFirstTeacher','false')='true'
    );

revoke all on function public.enforce_one_academic_first_teacher_per_specialty() from public,anon,authenticated;

-- A subject certificate is issued only from the latest class approval snapshot.
-- Incomplete or changed snapshots fail closed, even if component files exist.
create or replace function public.academic_assessment_get_subject_merits(
  p_period uuid,p_class text,p_subject uuid
) returns jsonb
language plpgsql
stable
security invoker
set search_path=pg_catalog
as $$
declare
  v_readiness jsonb;
  v_snapshot jsonb;
  v_pair jsonb;
  v_approval uuid;
  v_top_label text;
  v_students jsonb;
begin
  if p_period is null or nullif(btrim(coalesce(p_class,'')),'') is null or p_subject is null then
    raise exception 'SUBJECT_MERIT_INVALID_INPUT';
  end if;
  v_readiness:=public.academic_assessment_readiness(p_period,p_class);
  if coalesce(v_readiness->>'status','')<>'approved'
     or nullif(v_readiness->>'approval_id','') is null then
    return jsonb_build_object('status','not_approved','class_name',p_class);
  end if;
  v_approval:=(v_readiness->>'approval_id')::uuid;
  select a.snapshot into v_snapshot
    from academic_performance.academic_assessment_class_approvals a
   where a.id=v_approval and a.period_id=p_period and a.class_name=p_class;
  if v_snapshot is null then
    return jsonb_build_object('status','not_approved','class_name',p_class);
  end if;
  select pair.value into v_pair
    from jsonb_array_elements(coalesce(v_snapshot->'pairs','[]'::jsonb)) pair(value)
   where pair.value->>'subject_id'=p_subject::text
   limit 1;
  if v_pair is null or coalesce((v_pair->>'matched')::boolean,false) is not true
     or coalesce(v_pair->>'mode','') not in ('paired','full')
     or coalesce((v_pair->>'roster_conflict')::boolean,false)
     or coalesce((v_pair->>'source_conflict')::boolean,false)
     or coalesce((v_pair->>'expected_count')::integer,0)<1
     or coalesce((v_pair->>'complete_count')::integer,0)<>coalesce((v_pair->>'expected_count')::integer,0) then
    return jsonb_build_object('status','subject_not_ready','class_name',p_class);
  end if;

  -- The approved student snapshot already stores each score's grade label
  -- calculated with the exact grade-scale snapshot used at class approval.
  -- Select the label attached to the highest attained numeric score; do not
  -- recompute a historical grade with a possibly changed current scale.
  select subject.value->>'grade_label' into v_top_label
    from jsonb_array_elements(coalesce(v_snapshot->'students','[]'::jsonb)) student(value)
    cross join lateral jsonb_array_elements(coalesce(student.value->'subjects','[]'::jsonb)) subject(value)
   where subject.value->>'subject_id'=p_subject::text
     and coalesce(subject.value->>'score','') ~ '^-?[0-9]+([.][0-9]+)?$'
     and nullif(btrim(coalesce(subject.value->>'grade_label','')),'') is not null
   order by (subject.value->>'score')::numeric desc,
            (student.value->>'student_id')::bigint
   limit 1;
  if nullif(btrim(coalesce(v_top_label,'')),'') is null then
    return jsonb_build_object('status','grading_scale_unavailable','class_name',p_class);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'student_id',(student.value->>'student_id')::bigint,
    'student_name',student.value->>'student_name',
    'class_name',student.value->>'class_name',
    'grade_label',subject.value->>'grade_label'
  ) order by student.value->>'student_name',(student.value->>'student_id')::bigint),'[]'::jsonb)
    into v_students
    from jsonb_array_elements(coalesce(v_snapshot->'students','[]'::jsonb)) student(value)
    cross join lateral jsonb_array_elements(coalesce(student.value->'subjects','[]'::jsonb)) subject(value)
   where subject.value->>'subject_id'=p_subject::text
     and subject.value->>'grade_label'=v_top_label
     and nullif(subject.value->>'score','') is not null;

  return jsonb_build_object(
    'status','ready','approval_id',v_approval,'class_name',p_class,
    'subject_name',v_pair->>'subject_name','subject_id',p_subject,
    'top_grade_label',v_top_label,'students',v_students,
    'eligible_count',jsonb_array_length(v_students)
  );
end;
$$;

revoke all on function public.academic_assessment_get_subject_merits(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.academic_assessment_get_subject_merits(uuid,text,uuid) to service_role;

commit;
