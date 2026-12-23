-- Expose a deliberately small set of private-schema operations through service-role-only public RPCs.
-- Browser users cannot execute these functions directly; the academic-performance Edge Function
-- must first validate the existing school app session and then perform all scope checks.

create or replace function public.academic_performance_bootstrap()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'academic_years', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', y.id, 'label', y.label, 'status', y.status,
        'starts_on', y.starts_on, 'ends_on', y.ends_on
      ) order by y.label desc)
      from academic_performance.academic_years y
    ), '[]'::jsonb),
    'academic_periods', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'academic_year_id', p.academic_year_id,
        'term_code', p.term_code, 'status', p.status,
        'starts_on', p.starts_on, 'ends_on', p.ends_on
      ) order by y.label desc, p.term_code)
      from academic_performance.academic_periods p
      join academic_performance.academic_years y on y.id = p.academic_year_id
    ), '[]'::jsonb),
    'academic_subjects', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'aliases', s.aliases, 'is_active', s.is_active
      ) order by s.name)
      from academic_performance.academic_subjects s
      where s.is_active = true
    ), '[]'::jsonb),
    'school_classes', coalesce((
      select jsonb_agg(jsonb_build_object('name', c.name) order by c.name)
      from public.classes c
    ), '[]'::jsonb),
    'active_timetable', (
      select jsonb_build_object('id', v.id, 'version', v.version, 'activated_at', v.activated_at)
      from public.timetable_weekly_versions v
      where v.status = 'active'
      limit 1
    )
  );
$$;

create or replace function public.academic_performance_get_teacher_access(p_teacher_id bigint)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select case when a.teacher_id is null then null else jsonb_build_object(
    'teacher_id', a.teacher_id,
    'teacher_name_snapshot', a.teacher_name_snapshot,
    'can_view', a.can_view,
    'can_import', a.can_import,
    'can_approve', a.can_approve,
    'is_subject_leader', a.is_subject_leader,
    'allowed_subject_names', a.allowed_subject_names,
    'updated_by', a.updated_by,
    'updated_at', a.updated_at
  ) end
  from (select p_teacher_id as teacher_id) requested
  left join academic_performance.teacher_access a on a.teacher_id = requested.teacher_id;
$$;

create or replace function public.academic_performance_list_teacher_access()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'teacher_id', t.id,
    'teacher_name', t.name,
    'can_view', coalesce(a.can_view, false),
    'can_import', coalesce(a.can_import, false),
    'can_approve', coalesce(a.can_approve, false),
    'is_subject_leader', coalesce(a.is_subject_leader, false),
    'allowed_subject_names', coalesce(a.allowed_subject_names, '{}'::text[]),
    'updated_by', a.updated_by,
    'updated_at', a.updated_at
  ) order by t.name), '[]'::jsonb)
  from public.teachers t
  left join academic_performance.teacher_access a on a.teacher_id = t.id
  where t.role = 'teacher';
$$;

create or replace function public.academic_performance_set_teacher_access(
  p_teacher_id bigint,
  p_can_view boolean,
  p_can_import boolean,
  p_can_approve boolean,
  p_is_subject_leader boolean,
  p_allowed_subject_names text[],
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_teacher_name text;
  v_subject_names text[] := coalesce(p_allowed_subject_names, '{}'::text[]);
  v_result jsonb;
begin
  if p_teacher_id is null or length(btrim(coalesce(p_actor, ''))) = 0 then
    raise exception 'ACADEMIC_ACCESS_INVALID_INPUT';
  end if;
  if coalesce(p_can_import, false) and not coalesce(p_can_view, false) then
    raise exception 'ACADEMIC_ACCESS_IMPORT_REQUIRES_VIEW';
  end if;
  if coalesce(p_can_approve, false) and not coalesce(p_can_import, false) then
    raise exception 'ACADEMIC_ACCESS_APPROVAL_REQUIRES_IMPORT';
  end if;
  if cardinality(v_subject_names) > 80 or exists (
    select 1 from unnest(v_subject_names) as item
    where length(btrim(coalesce(item, ''))) = 0 or length(btrim(item)) > 160
  ) then
    raise exception 'ACADEMIC_ACCESS_INVALID_SUBJECT_SCOPE';
  end if;
  if exists (
    select 1 from unnest(v_subject_names) as requested(subject_name)
    where not exists (
      select 1 from academic_performance.academic_subjects s
      where s.is_active = true and s.name = requested.subject_name
    )
  ) then
    raise exception 'ACADEMIC_ACCESS_UNKNOWN_SUBJECT';
  end if;
  select t.name into v_teacher_name
    from public.teachers t
   where t.id = p_teacher_id and t.role = 'teacher';
  if not found then raise exception 'ACADEMIC_TEACHER_NOT_FOUND'; end if;
  if coalesce(p_is_subject_leader, false) and
     (not coalesce(p_can_view, false) or cardinality(v_subject_names) = 0) then
    raise exception 'ACADEMIC_SUBJECT_LEADER_REQUIRES_SUBJECT_SCOPE';
  end if;

  if not coalesce(p_can_view, false) and not coalesce(p_can_import, false) and
     not coalesce(p_can_approve, false) and not coalesce(p_is_subject_leader, false) then
    delete from academic_performance.teacher_access where teacher_id = p_teacher_id;
    v_result := jsonb_build_object(
      'teacher_id', p_teacher_id, 'teacher_name', v_teacher_name,
      'can_view', false, 'can_import', false, 'can_approve', false,
      'is_subject_leader', false, 'allowed_subject_names', '[]'::jsonb
    );
  else
    insert into academic_performance.teacher_access(
      teacher_id, teacher_name_snapshot, can_view, can_import, can_approve,
      is_subject_leader, allowed_subject_names, updated_by, updated_at
    ) values (
      p_teacher_id, v_teacher_name, coalesce(p_can_view, false),
      coalesce(p_can_import, false), coalesce(p_can_approve, false),
      coalesce(p_is_subject_leader, false), v_subject_names, p_actor, now()
    )
    on conflict (teacher_id) do update set
      teacher_name_snapshot = excluded.teacher_name_snapshot,
      can_view = excluded.can_view,
      can_import = excluded.can_import,
      can_approve = excluded.can_approve,
      is_subject_leader = excluded.is_subject_leader,
      allowed_subject_names = excluded.allowed_subject_names,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at;

    v_result := jsonb_build_object(
      'teacher_id', p_teacher_id, 'teacher_name', v_teacher_name,
      'can_view', coalesce(p_can_view, false),
      'can_import', coalesce(p_can_import, false),
      'can_approve', coalesce(p_can_approve, false),
      'is_subject_leader', coalesce(p_is_subject_leader, false),
      'allowed_subject_names', to_jsonb(v_subject_names)
    );
  end if;

  insert into academic_performance.academic_audit_events(
    event_type, actor_name, target_type, target_id, details
  ) values (
    'access_grant_changed', p_actor, 'teacher', p_teacher_id::text, v_result
  );
  return v_result;
end;
$$;

create or replace function public.academic_performance_create_year(
  p_label text,
  p_actor text,
  p_status text default 'planned',
  p_starts_on date default null,
  p_ends_on date default null
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_year academic_performance.academic_years%rowtype;
  v_first_period uuid;
  v_second_period uuid;
begin
  if p_label is null or p_label !~ '^[0-9]{4}/[0-9]{4}$' or
     split_part(p_label, '/', 2)::integer <> split_part(p_label, '/', 1)::integer + 1 then
    raise exception 'ACADEMIC_YEAR_INVALID_LABEL';
  end if;
  if coalesce(p_status, '') not in ('planned', 'active') or length(btrim(coalesce(p_actor, ''))) = 0 then
    raise exception 'ACADEMIC_YEAR_INVALID_INPUT';
  end if;
  if p_starts_on is not null and p_ends_on is not null and p_starts_on > p_ends_on then
    raise exception 'ACADEMIC_YEAR_INVALID_DATE_RANGE';
  end if;

  if p_status = 'active' then
    update academic_performance.academic_years
       set status = 'archived', archived_at = now(), updated_at = now()
     where status = 'active';
  end if;

  insert into academic_performance.academic_years(label, status, starts_on, ends_on, created_by)
  values (p_label, p_status, p_starts_on, p_ends_on, p_actor)
  returning * into v_year;

  insert into academic_performance.academic_periods(academic_year_id, term_code, created_by)
  values (v_year.id, 'first', p_actor) returning id into v_first_period;

  insert into academic_performance.academic_periods(academic_year_id, term_code, created_by)
  values (v_year.id, 'second', p_actor) returning id into v_second_period;

  insert into academic_performance.academic_audit_events(
    event_type, actor_name, target_type, target_id, details
  ) values (
    'academic_year_created', p_actor, 'academic_year', v_year.id::text,
    jsonb_build_object('label', v_year.label, 'status', v_year.status,
      'periods', jsonb_build_array(v_first_period, v_second_period))
  );

  return jsonb_build_object(
    'id', v_year.id, 'label', v_year.label, 'status', v_year.status,
    'periods', jsonb_build_array(
      jsonb_build_object('id', v_first_period, 'term_code', 'first', 'status', 'awaiting_results'),
      jsonb_build_object('id', v_second_period, 'term_code', 'second', 'status', 'awaiting_results')
    )
  );
end;
$$;

revoke all on function public.academic_performance_bootstrap() from public, anon, authenticated;
revoke all on function public.academic_performance_get_teacher_access(bigint) from public, anon, authenticated;
revoke all on function public.academic_performance_list_teacher_access() from public, anon, authenticated;
revoke all on function public.academic_performance_set_teacher_access(bigint, boolean, boolean, boolean, boolean, text[], text) from public, anon, authenticated;
revoke all on function public.academic_performance_create_year(text, text, text, date, date) from public, anon, authenticated;

grant execute on function public.academic_performance_bootstrap() to service_role;
grant execute on function public.academic_performance_get_teacher_access(bigint) to service_role;
grant execute on function public.academic_performance_list_teacher_access() to service_role;
grant execute on function public.academic_performance_set_teacher_access(bigint, boolean, boolean, boolean, boolean, text[], text) to service_role;
grant execute on function public.academic_performance_create_year(text, text, text, date, date) to service_role;
