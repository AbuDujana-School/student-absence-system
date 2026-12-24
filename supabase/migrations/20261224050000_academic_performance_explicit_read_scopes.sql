-- Explicit academic read scopes for ordinary teachers, first teachers, principals and deputies.
-- Scope is always derived from the currently active timetable; manual additions are
-- intersected with exact, real class-subject pairs from that same timetable.
-- No school records, credentials, PINs, timetable data or prior result snapshots are changed.

create or replace function public.academic_performance_get_current_timetable_pairs()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with active_timetable as (
    select v.id, v.version
      from public.timetable_weekly_versions v
     where v.status = 'active'
     order by v.version desc, v.activated_at desc nulls last
     limit 1
  ),
  school_classes as (
    select c.name
      from public.classes c
     where length(btrim(coalesce(c.name, ''))) > 0
       and case
         when split_part(c.name, '/', 1) in ('9', '10', '11', '12') then split_part(c.name, '/', 1)
         when split_part(c.name, '/', 2) in ('9', '10', '11', '12') then split_part(c.name, '/', 2)
         when c.name in ('9', '10', '11', '12') then c.name
         else null
       end is not null
  ),
  pair_rows as (
    select distinct
      btrim(section.value) as class_name,
      coalesce(matched_subject.name, btrim(cell.subject)) as subject_name
      from active_timetable active
      join public.timetable_weekly_cells cell on cell.version_id = active.id
      cross join lateral jsonb_array_elements_text(
        coalesce(cell.class_sections, '[]'::jsonb)
      ) section(value)
      join school_classes cls on cls.name = btrim(section.value)
      left join lateral (
        select subject.name
          from academic_performance.academic_subjects subject
         where subject.is_active = true
           and (
             academic_performance.normalize_student_name(subject.name)
               = academic_performance.normalize_student_name(btrim(cell.subject))
             or exists (
               select 1
                 from unnest(subject.aliases) alias_name(value)
                where academic_performance.normalize_student_name(alias_name.value)
                  = academic_performance.normalize_student_name(btrim(cell.subject))
             )
           )
         order by subject.name
         limit 1
      ) matched_subject on true
     where cell.cell_status = 'teaching'
       and length(btrim(coalesce(cell.subject, ''))) > 0
  )
  select jsonb_build_object(
    'active_timetable_id', (select id from active_timetable),
    'classes', coalesce((
      select jsonb_agg(class_name order by class_name)
        from (select distinct class_name from pair_rows) classes
    ), '[]'::jsonb),
    'subjects', coalesce((
      select jsonb_agg(subject_name order by subject_name)
        from (select distinct subject_name from pair_rows) subjects
    ), '[]'::jsonb),
    'class_subjects', coalesce((
      select jsonb_agg(class_name || chr(31) || subject_name
                       order by class_name, subject_name)
        from pair_rows
    ), '[]'::jsonb),
    'options', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'class_name', class_name,
          'subject_name', subject_name,
          'key', class_name || chr(31) || subject_name
        ) order by class_name, subject_name
      )
        from pair_rows
    ), '[]'::jsonb)
  );
$$;

create or replace function public.academic_performance_get_teacher_read_scope(
  p_teacher_name text,
  p_scope_mode text default 'assigned',
  p_extra_class_subjects text[] default '{}'::text[]
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_personal jsonb;
  v_options jsonb;
  v_subjects text[] := '{}'::text[];
  v_base_pairs text[] := '{}'::text[];
  v_current_pairs text[] := '{}'::text[];
  v_extra_pairs text[] := '{}'::text[];
  v_pairs text[] := '{}'::text[];
  v_classes text[] := '{}'::text[];
  v_scoped_subjects text[] := '{}'::text[];
  v_mode text := case when p_scope_mode = 'subject_wide' then 'subject_wide' else 'assigned' end;
  v_active_timetable_id uuid;
begin
  v_personal := public.academic_performance_get_timetable_scope(
    null, p_teacher_name, false, false, '{}'::text[]
  );
  v_options := public.academic_performance_get_current_timetable_pairs();
  v_active_timetable_id := nullif(v_options->>'active_timetable_id', '')::uuid;
  select coalesce(array_agg(value), '{}'::text[])
    into v_current_pairs
    from jsonb_array_elements_text(coalesce(v_options->'class_subjects', '[]'::jsonb)) pair(value);

  -- Convert the teacher's currently assigned subject labels to the canonical
  -- subject catalogue names without relying on the teacher's department label.
  select coalesce(array_agg(distinct coalesce(matched_subject.name, btrim(item.value))
                            order by coalesce(matched_subject.name, btrim(item.value))),
                  '{}'::text[])
    into v_subjects
    from jsonb_array_elements_text(coalesce(v_personal->'subjects', '[]'::jsonb)) item(value)
    left join lateral (
      select subject.name
        from academic_performance.academic_subjects subject
       where subject.is_active = true
         and (
           academic_performance.normalize_student_name(subject.name)
             = academic_performance.normalize_student_name(btrim(item.value))
           or exists (
             select 1 from unnest(subject.aliases) alias_name(value)
              where academic_performance.normalize_student_name(alias_name.value)
                = academic_performance.normalize_student_name(btrim(item.value))
           )
         )
       order by subject.name
       limit 1
    ) matched_subject on true;

  if v_mode = 'subject_wide' then
    -- A first teacher receives every real Grade 9-12 timetable pair for only
    -- the subjects they personally teach in the active timetable.
    select coalesce(array_agg(option_row.key order by option_row.key), '{}'::text[])
      into v_base_pairs
      from jsonb_to_recordset(coalesce(v_options->'options', '[]'::jsonb))
           as option_row(class_name text, subject_name text, key text)
     where option_row.subject_name = any(v_subjects);
  else
    -- Ordinary teachers retain only their own matched active timetable pairs.
    select coalesce(array_agg(distinct
             btrim(split_part(item.value, chr(31), 1)) || chr(31) ||
             coalesce(matched_subject.name, btrim(substr(item.value, length(split_part(item.value, chr(31), 1)) + 2)))
             order by
             btrim(split_part(item.value, chr(31), 1)) || chr(31) ||
             coalesce(matched_subject.name, btrim(substr(item.value, length(split_part(item.value, chr(31), 1)) + 2)))
           ), '{}'::text[])
      into v_base_pairs
      from jsonb_array_elements_text(coalesce(v_personal->'class_subjects', '[]'::jsonb)) item(value)
      left join lateral (
        select subject.name
          from academic_performance.academic_subjects subject
         where subject.is_active = true
           and (
             academic_performance.normalize_student_name(subject.name)
               = academic_performance.normalize_student_name(
                   btrim(substr(item.value, length(split_part(item.value, chr(31), 1)) + 2))
                 )
             or exists (
               select 1 from unnest(subject.aliases) alias_name(value)
                where academic_performance.normalize_student_name(alias_name.value)
                  = academic_performance.normalize_student_name(
                      btrim(substr(item.value, length(split_part(item.value, chr(31), 1)) + 2))
                    )
             )
           )
         order by subject.name
         limit 1
      ) matched_subject on true
     where position(chr(31) in item.value) > 1;
  end if;

  -- Keep the default teacher scope inside the exact active Grades 9-12 pair set.
  select coalesce(array_agg(distinct pair_key order by pair_key), '{}'::text[])
    into v_base_pairs
    from unnest(coalesce(v_base_pairs, '{}'::text[])) base_pairs(pair_key)
   where pair_key = any(v_current_pairs);

  -- Manual additions are accepted only when the exact class-subject pair still
  -- exists in the active school timetable. Unknown or stale values fail closed.
  select coalesce(array_agg(distinct option_row.key order by option_row.key), '{}'::text[])
    into v_extra_pairs
    from jsonb_to_recordset(coalesce(v_options->'options', '[]'::jsonb))
         as option_row(class_name text, subject_name text, key text)
   where option_row.key = any(coalesce(p_extra_class_subjects, '{}'::text[]));

  select coalesce(array_agg(pair_key order by pair_key), '{}'::text[])
    into v_pairs
    from (
      select unnest(coalesce(v_base_pairs, '{}'::text[])) as pair_key
      union
      select unnest(coalesce(v_extra_pairs, '{}'::text[])) as pair_key
    ) combined;

  select coalesce(array_agg(distinct split_part(pair_key, chr(31), 1)
                            order by split_part(pair_key, chr(31), 1)), '{}'::text[]),
         coalesce(array_agg(distinct substr(pair_key, length(split_part(pair_key, chr(31), 1)) + 2)
                            order by substr(pair_key, length(split_part(pair_key, chr(31), 1)) + 2)), '{}'::text[])
    into v_classes, v_scoped_subjects
    from unnest(v_pairs) pair_rows(pair_key)
   where position(chr(31) in pair_key) > 1;

  return jsonb_build_object(
    'active_timetable_id', v_active_timetable_id,
    'school_classes', coalesce(v_options->'classes', '[]'::jsonb),
    'classes', to_jsonb(v_classes),
    'subjects', to_jsonb(v_scoped_subjects),
    'class_subjects', to_jsonb(v_pairs)
  );
end;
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
  v_grant jsonb := null;
  v_scope jsonb;
  v_archive jsonb := '{}'::jsonb;
  v_scope_mode text := 'assigned';
  v_extra_class_subjects text[] := '{}'::text[];
begin
  if coalesce(p_is_general_admin, false) then
    v_scope := public.academic_performance_get_timetable_scope(
      null, p_teacher_name, true, false, '{}'::text[]
    );
  else
    if p_teacher_id is null or length(btrim(coalesce(p_teacher_name, ''))) = 0 then
      raise exception 'ACADEMIC_CONTEXT_INVALID_PRINCIPAL';
    end if;

    select t.role, coalesce(t.permissions, '{}'::jsonb)
      into v_teacher_role, v_teacher_permissions
      from public.teachers t
     where t.id = p_teacher_id and t.name = p_teacher_name;
    if not found then
      raise exception 'ACADEMIC_CONTEXT_INVALID_PRINCIPAL';
    end if;

    -- Main beneficiary entry permission is mandatory. Additional-admin overrides
    -- control entry only and never infer a wider academic scope.
    if coalesce((v_teacher_permissions->>'additionalAdmin')::boolean, false)
       and jsonb_typeof(v_teacher_permissions->'additionalAdminOverrides') = 'object'
       and (v_teacher_permissions->'additionalAdminOverrides') ? 'academicPerformance' then
      v_entry_allowed := coalesce(
        (v_teacher_permissions->'additionalAdminOverrides'->>'academicPerformance')::boolean,
        false
      );
    else
      v_entry_allowed := coalesce((v_teacher_permissions->>'academicPerformance')::boolean, false);
    end if;

    v_scope_mode := case
      when v_teacher_permissions->>'academicPerformanceScope' in ('assigned', 'subject_wide', 'school_read')
        then v_teacher_permissions->>'academicPerformanceScope'
      else 'assigned'
    end;

    if jsonb_typeof(v_teacher_permissions->'academicPerformanceExtraScopes') = 'array' then
      select coalesce(array_agg(value), '{}'::text[])
        into v_extra_class_subjects
        from (
          select value
            from jsonb_array_elements_text(v_teacher_permissions->'academicPerformanceExtraScopes')
           limit 120
        ) extra_scope;
    end if;

    if v_entry_allowed
       and v_teacher_role in ('teacher', 'custom')
       and v_scope_mode = 'school_read' then
      v_grant := jsonb_build_object(
        'teacher_id', p_teacher_id,
        'teacher_name_snapshot', p_teacher_name,
        'can_view', true,
        'can_import', false,
        'can_approve', false,
        'is_subject_leader', false,
        'is_supervisor', false,
        'is_schoolwide_reader', true,
        'is_subject_wide_reader', false,
        'academic_scope_mode', 'school_read',
        'allowed_subject_names', '[]'::jsonb,
        'allowed_class_names', '[]'::jsonb,
        'allowed_class_subjects', '[]'::jsonb
      );
      v_scope := public.academic_performance_get_school_read_scope();

    elsif v_entry_allowed and v_teacher_role = 'custom' then
      -- Preserve existing explicit custom-supervisor pair scopes as read-only.
      select jsonb_build_object(
        'teacher_id', a.teacher_id,
        'teacher_name_snapshot', a.teacher_name_snapshot,
        'can_view', a.can_view,
        'can_import', false,
        'can_approve', false,
        'is_subject_leader', false,
        'is_supervisor', a.is_supervisor,
        'is_schoolwide_reader', false,
        'is_subject_wide_reader', false,
        'academic_scope_mode', 'assigned',
        'allowed_subject_names', to_jsonb(a.allowed_subject_names),
        'allowed_class_names', to_jsonb(a.allowed_class_names),
        'allowed_class_subjects', to_jsonb(a.allowed_class_subjects),
        'updated_by', a.updated_by,
        'updated_at', a.updated_at
      ) into v_grant
      from academic_performance.teacher_access a
      where a.teacher_id = p_teacher_id
        and a.is_supervisor = true
        and a.can_view = true
        and a.can_import = false
        and a.can_approve = false;

      if v_grant is not null then
        v_scope := jsonb_build_object(
          'active_timetable_id', null,
          'school_classes', coalesce(v_grant->'allowed_class_names', '[]'::jsonb),
          'classes', coalesce(v_grant->'allowed_class_names', '[]'::jsonb),
          'subjects', coalesce(v_grant->'allowed_subject_names', '[]'::jsonb),
          'class_subjects', coalesce(v_grant->'allowed_class_subjects', '[]'::jsonb)
        );
      else
        v_scope := jsonb_build_object(
          'active_timetable_id', null,
          'school_classes', '[]'::jsonb,
          'classes', '[]'::jsonb,
          'subjects', '[]'::jsonb,
          'class_subjects', '[]'::jsonb
        );
      end if;

    elsif v_entry_allowed and v_teacher_role = 'teacher' then
      -- Existing teacher_access rows are retained for audit/history, but current
      -- timetable assignments and General-Admin beneficiary scope are authoritative.
      v_scope := public.academic_performance_get_teacher_read_scope(
        p_teacher_name, v_scope_mode, v_extra_class_subjects
      );
      v_grant := jsonb_build_object(
        'teacher_id', p_teacher_id,
        'teacher_name_snapshot', p_teacher_name,
        'can_view', true,
        'can_import', false,
        'can_approve', false,
        'is_subject_leader', false,
        'is_supervisor', false,
        'is_schoolwide_reader', false,
        'is_subject_wide_reader', v_scope_mode = 'subject_wide',
        'academic_scope_mode', v_scope_mode,
        'allowed_subject_names', coalesce(v_scope->'subjects', '[]'::jsonb),
        'allowed_class_names', coalesce(v_scope->'classes', '[]'::jsonb),
        'allowed_class_subjects', coalesce(v_scope->'class_subjects', '[]'::jsonb)
      );
    else
      v_grant := null;
      v_scope := jsonb_build_object(
        'active_timetable_id', null,
        'school_classes', '[]'::jsonb,
        'classes', '[]'::jsonb,
        'subjects', '[]'::jsonb,
        'class_subjects', '[]'::jsonb
      );
    end if;
  end if;

  if coalesce(p_include_archive, false) then
    v_archive := public.academic_performance_bootstrap();
  end if;
  return jsonb_build_object('grant', v_grant, 'scope', v_scope, 'archive', v_archive);
end;
$$;

revoke all on function public.academic_performance_get_current_timetable_pairs() from public, anon, authenticated;
grant execute on function public.academic_performance_get_current_timetable_pairs() to service_role;
revoke all on function public.academic_performance_get_teacher_read_scope(text, text, text[]) from public, anon, authenticated;
grant execute on function public.academic_performance_get_teacher_read_scope(text, text, text[]) to service_role;
revoke all on function public.academic_performance_get_request_context(bigint, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.academic_performance_get_request_context(bigint, text, boolean, boolean) to service_role;

comment on function public.academic_performance_get_teacher_read_scope(text, text, text[]) is
  'Returns exact read-only class-subject pairs from the active timetable. subject_wide expands only subjects currently taught by the selected teacher across Grades 9-12; manual pairs must exist in the active timetable.';


-- Extend the atomic beneficiary guard to protect the manually assigned
-- class-subject pairs as well as the academic entry and scope selector.
create or replace function public.admin_manage_beneficiary_academic_guarded(
  p_action text,
  p_principal_name text,
  p_principal_role text,
  p_permissions jsonb default null,
  p_pin_hash text default null,
  p_pin_salt text default null,
  p_allow_academic_scope_change boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing_permissions jsonb;
  v_existing_overrides jsonb;
  v_next_overrides jsonb;
begin
  if p_action in ('update', 'delete') then
    if p_action = 'update'
      and (p_permissions is null or jsonb_typeof(p_permissions) <> 'object') then
      raise exception 'A permissions object is required' using errcode = '22023';
    end if;

    if not coalesce(p_allow_academic_scope_change, false) then
      select coalesce(permissions, '{}'::jsonb)
        into v_existing_permissions
        from public.teachers
       where name = p_principal_name
         and role = p_principal_role
       for update;

      if not found then
        raise exception 'Beneficiary not found' using errcode = 'P0002';
      end if;

      v_existing_overrides := case
        when jsonb_typeof(v_existing_permissions -> 'additionalAdminOverrides') = 'object'
          then v_existing_permissions -> 'additionalAdminOverrides'
        else '{}'::jsonb
      end;

      if p_action = 'delete' then
        if (v_existing_permissions -> 'academicPerformance') = 'true'::jsonb
          or (v_existing_overrides -> 'academicPerformance') = 'true'::jsonb then
          raise exception 'Academic-performance access is managed by the General System Admin only'
            using errcode = '42501';
        end if;
      else
        v_next_overrides := case
          when jsonb_typeof(p_permissions -> 'additionalAdminOverrides') = 'object'
            then p_permissions -> 'additionalAdminOverrides'
          else '{}'::jsonb
        end;

        if (v_existing_permissions -> 'academicPerformance')
             is distinct from (p_permissions -> 'academicPerformance')
          or (v_existing_permissions -> 'academicPerformanceScope')
             is distinct from (p_permissions -> 'academicPerformanceScope')
          or (v_existing_permissions -> 'academicPerformanceExtraScopes')
             is distinct from (p_permissions -> 'academicPerformanceExtraScopes')
          or (v_existing_overrides -> 'academicPerformance')
             is distinct from (v_next_overrides -> 'academicPerformance')
          or (v_existing_overrides -> 'academicPerformanceScope')
             is distinct from (v_next_overrides -> 'academicPerformanceScope')
          or (v_existing_overrides -> 'academicPerformanceExtraScopes')
             is distinct from (v_next_overrides -> 'academicPerformanceExtraScopes') then
          raise exception 'Academic-performance access is managed by the General System Admin only'
            using errcode = '42501';
        end if;
      end if;
    end if;
  end if;

  return public.admin_manage_beneficiary(
    p_action,
    p_principal_name,
    p_principal_role,
    p_permissions,
    p_pin_hash,
    p_pin_salt
  );
end;
$$;

revoke all on function public.admin_manage_beneficiary_academic_guarded(
  text, text, text, jsonb, text, text, boolean
) from public, anon, authenticated;
grant execute on function public.admin_manage_beneficiary_academic_guarded(
  text, text, text, jsonb, text, text, boolean
) to service_role;

comment on function public.admin_manage_beneficiary_academic_guarded(
  text, text, text, jsonb, text, text, boolean
) is
  'Atomically protects General-System-Admin-owned academic entry, read-scope and exact class-subject additions before updating or deleting beneficiaries.';


-- Keep read-only improvement-plan visibility inside the same exact class-subject
-- boundary. A class/subject-wide plan is visible to a teacher only when their
-- explicit scope covers every current timetable pair for that plan's dimension.
create or replace function public.academic_performance_list_improvement_plans_scoped(
  p_period_id uuid,
  p_allowed_class_names text[] default null,
  p_allowed_subject_names text[] default null,
  p_allowed_class_subjects text[] default null,
  p_is_schoolwide_reader boolean default false
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with current_options as (
    select option_row.class_name, option_row.subject_name, option_row.key
      from jsonb_to_recordset(
        coalesce(public.academic_performance_get_current_timetable_pairs()->'options', '[]'::jsonb)
      ) as option_row(class_name text, subject_name text, key text)
  ),
  visible_plans as (
    select plan.*
      from academic_performance.academic_improvement_plans plan
     where plan.academic_period_id = p_period_id
       and (
         coalesce(p_is_schoolwide_reader, false)
         or (
           plan.scope_type = 'class'
           and plan.scope_key = any(coalesce(p_allowed_class_names, '{}'::text[]))
           and exists (
             select 1 from current_options option_row
              where option_row.class_name = plan.scope_key
           )
           and not exists (
             select 1 from current_options option_row
              where option_row.class_name = plan.scope_key
                and not option_row.key = any(coalesce(p_allowed_class_subjects, '{}'::text[]))
           )
         )
         or (
           plan.scope_type = 'subject'
           and plan.scope_key = any(coalesce(p_allowed_subject_names, '{}'::text[]))
           and exists (
             select 1 from current_options option_row
              where option_row.subject_name = plan.scope_key
           )
           and not exists (
             select 1 from current_options option_row
              where option_row.subject_name = plan.scope_key
                and not option_row.key = any(coalesce(p_allowed_class_subjects, '{}'::text[]))
           )
         )
       )
  )
  select jsonb_build_object(
    'plans', coalesce(jsonb_agg(
      jsonb_build_object(
        'id', p.id, 'academic_period_id', p.academic_period_id,
        'scope_type', p.scope_type, 'scope_key', p.scope_key,
        'title', p.title, 'focus_area', p.focus_area,
        'baseline_snapshot', p.baseline_snapshot, 'target_snapshot', p.target_snapshot,
        'status', p.status, 'created_by', p.created_by, 'created_at', p.created_at,
        'approved_by', p.approved_by, 'approved_at', p.approved_at,
        'actions', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', a.id, 'action_title', a.action_title,
            'action_description', a.action_description, 'responsible_name', a.responsible_name,
            'due_date', a.due_date, 'status', a.status, 'result_note', a.result_note,
            'created_by', a.created_by, 'created_at', a.created_at,
            'evidence', coalesce((
              select jsonb_agg(jsonb_build_object(
                'id', e.id, 'evidence_type', e.evidence_type, 'evidence_note', e.evidence_note,
                'recorded_by', e.recorded_by, 'recorded_at', e.recorded_at
              ) order by e.recorded_at)
                from academic_performance.academic_plan_evidence e
               where e.plan_action_id = a.id
            ), '[]'::jsonb)
          ) order by a.created_at, a.id)
            from academic_performance.academic_plan_actions a
           where a.plan_id = p.id
        ), '[]'::jsonb)
      ) order by p.created_at desc, p.id
    ), '[]'::jsonb)
  )
    from visible_plans p;
$$;

revoke all on function public.academic_performance_list_improvement_plans_scoped(
  uuid, text[], text[], text[], boolean
) from public, anon, authenticated;
grant execute on function public.academic_performance_list_improvement_plans_scoped(
  uuid, text[], text[], text[], boolean
) to service_role;
