-- Longitudinal student identity, name-change confirmations and bounded student history.
alter table academic_performance.academic_results
  add column if not exists matched_student_name_snapshot text;

create or replace function academic_performance.capture_matched_student_name()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_name text;
begin
  if new.student_id is null then
    new.matched_student_name_snapshot := null;
    return new;
  end if;
  select s.student_name into v_name
    from public.students s
   where s.id = new.student_id;
  if not found then raise exception 'ACADEMIC_STUDENT_NOT_FOUND'; end if;
  new.matched_student_name_snapshot := v_name;
  return new;
end;
$$;

drop trigger if exists academic_results_capture_student_name on academic_performance.academic_results;
create trigger academic_results_capture_student_name
before insert or update of student_id on academic_performance.academic_results
for each row execute function academic_performance.capture_matched_student_name();

create or replace function public.academic_performance_match_student_names(
  p_academic_year_id uuid,
  p_class_name text,
  p_source_names jsonb
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with source_rows as (
    select item.value as source_name,
           item.ordinality::integer as source_ordinal,
           academic_performance.normalize_student_name(item.value) as normalized_name
      from jsonb_array_elements_text(coalesce(p_source_names,'[]'::jsonb))
           with ordinality as item(value, ordinality)
  ),
  mapped as (
    select s.source_ordinal,s.source_name,s.normalized_name,
           coalesce(a.saved_id_count,0) as saved_id_count,
           a.saved_student_id,
           coalesce(a.saved_candidates,'[]'::jsonb) as saved_candidates,
           coalesce(m.candidate_count,0) as candidate_count,
           coalesce(m.same_class_count,0) as same_class_count,
           coalesce(m.all_candidates,'[]'::jsonb) as candidates,
           coalesce(m.same_class_ids,'[]'::jsonb) as same_class_ids
      from source_rows s
      left join lateral (
        select count(*)::integer as saved_id_count,
               case when count(*)=1 then min(x.student_id) else null end as saved_student_id,
               coalesce((
                 select jsonb_agg(jsonb_build_object(
                   'id',y.id,'student_name',y.student_name,'class_name',y.class_name
                 ) order by y.class_name,y.student_name,y.id)
                   from (
                     select distinct st.id,st.student_name,st.class_name
                       from academic_performance.academic_student_links l2
                       join public.students st on st.id=l2.student_id
                      where l2.normalized_source_name=s.normalized_name
                   ) y
               ),'[]'::jsonb) as saved_candidates
          from (
            select distinct l.student_id
              from academic_performance.academic_student_links l
             where l.normalized_source_name=s.normalized_name
          ) x
      ) a on true
      left join lateral (
        select count(*)::integer as candidate_count,
               count(*) filter(where st.class_name = p_class_name)::integer as same_class_count,
               (
                 select coalesce(jsonb_agg(jsonb_build_object(
                   'id',x.id,'student_name',x.student_name,'class_name',x.class_name
                 ) order by x.class_name,x.student_name,x.id),'[]'::jsonb)
                   from (
                     select st2.id,st2.student_name,st2.class_name
                       from public.students st2
                      where academic_performance.normalize_student_name(st2.student_name) = s.normalized_name
                      order by (st2.class_name = p_class_name) desc,st2.class_name,st2.student_name,st2.id
                      limit 50
                   ) x
               ) as all_candidates,
               (
                 select coalesce(jsonb_agg(x.id order by x.id),'[]'::jsonb)
                   from (
                     select st3.id
                       from public.students st3
                      where st3.class_name = p_class_name
                        and academic_performance.normalize_student_name(st3.student_name) = s.normalized_name
                      order by st3.id
                      limit 50
                   ) x
               ) as same_class_ids
          from public.students st
         where academic_performance.normalize_student_name(st.student_name) = s.normalized_name
      ) m on true
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'source_name',source_name,
    'normalized_name',normalized_name,
    'match_reason',case
      when saved_id_count=1 then 'confirmed_historical_name_alias'
      when candidate_count=1 then 'unique_exact_full_name'
      when same_class_count=1 then 'unique_exact_full_name_in_class'
      when same_class_count>1 then 'duplicate_exact_full_name_in_class'
      when saved_id_count>1 then 'historical_alias_maps_to_multiple_students'
      when candidate_count>1 then 'same_name_requires_historical_or_manual_review'
      else 'full_name_not_found' end,
    'student_id',case
      when saved_id_count=1 then saved_student_id
      when candidate_count=1 then (candidates->0->>'id')::bigint
      when same_class_count=1 then (same_class_ids->>0)::bigint
      else null end,
    'match_status',case
      when saved_id_count=1 then 'manual'
      when candidate_count=1 or same_class_count=1 then 'matched'
      when same_class_count>1 or saved_id_count>1 or candidate_count>1 then 'ambiguous'
      else 'unmatched' end,
    'candidate_ids',case
      when saved_id_count=1 then jsonb_build_array(saved_student_id)
      when candidate_count=1 then jsonb_build_array((candidates->0->>'id')::bigint)
      when same_class_count>0 then same_class_ids
      when saved_id_count>1 then coalesce((select jsonb_agg((v->>'id')::bigint)
        from jsonb_array_elements(saved_candidates) v),'[]'::jsonb)
      else coalesce((select jsonb_agg((v->>'id')::bigint)
        from jsonb_array_elements(candidates) v),'[]'::jsonb)
    end,
    'candidates',case when saved_id_count>1 then saved_candidates else candidates end
  ) order by source_ordinal), '[]'::jsonb)
  from mapped;
$$;

create or replace function public.academic_performance_resolve_result_match(
  p_result_id uuid,
  p_student_id bigint,
  p_actor text,
  p_confirm_identity_change boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_result academic_performance.academic_results%rowtype;
  v_import academic_performance.academic_imports%rowtype;
  v_year_id uuid;
  v_student public.students%rowtype;
  v_normalized text;
  v_existing_link bigint;
  v_name_changed boolean;
begin
  if p_result_id is null or p_student_id is null or length(btrim(coalesce(p_actor,''))) = 0 then
    raise exception 'ACADEMIC_MATCH_INVALID_INPUT';
  end if;
  select * into v_result
    from academic_performance.academic_results
   where id = p_result_id for update;
  if not found then raise exception 'ACADEMIC_RESULT_NOT_FOUND'; end if;
  select * into v_import
    from academic_performance.academic_imports
   where id = v_result.import_id;
  if v_import.status <> 'review' then raise exception 'ACADEMIC_IMPORT_NOT_REVIEWABLE'; end if;
  select * into v_student from public.students where id = p_student_id;
  if not found then raise exception 'ACADEMIC_STUDENT_NOT_FOUND'; end if;

  v_normalized := coalesce(nullif(v_result.normalized_student_name,''),
                           academic_performance.normalize_student_name(v_result.student_name_snapshot));
  v_name_changed := academic_performance.normalize_student_name(v_student.student_name) <> v_normalized;
  if v_name_changed and coalesce(p_confirm_identity_change,false) is not true then
    raise exception 'ACADEMIC_STUDENT_FULL_NAME_MISMATCH';
  end if;
  if v_student.class_name <> v_import.class_name and
     coalesce(p_confirm_identity_change,false) is not true then
    raise exception 'ACADEMIC_STUDENT_OUTSIDE_MATCH_CANDIDATES';
  end if;

  select student_id into v_existing_link
    from academic_performance.academic_student_links
   where academic_year_id = (
     select academic_year_id from academic_performance.academic_periods
      where id = v_import.academic_period_id
   )
     and class_name = v_import.class_name
     and normalized_source_name = v_normalized;
  if found and v_existing_link <> p_student_id then
    raise exception 'ACADEMIC_STUDENT_LINK_CONFLICT';
  end if;

  update academic_performance.academic_results
     set student_id = p_student_id,match_status = 'manual',updated_at = now()
   where id = p_result_id;

  select y.id into v_year_id
    from academic_performance.academic_periods p
    join academic_performance.academic_years y on y.id = p.academic_year_id
   where p.id = v_import.academic_period_id;

  insert into academic_performance.academic_student_links(
    academic_year_id,class_name,normalized_source_name,student_id,confirmed_by,confirmed_at
  ) values (
    v_year_id,v_import.class_name,v_normalized,p_student_id,p_actor,now()
  ) on conflict (academic_year_id,class_name,normalized_source_name) do nothing;

  select student_id into v_existing_link
    from academic_performance.academic_student_links
   where academic_year_id = v_year_id
     and class_name = v_import.class_name
     and normalized_source_name = v_normalized;
  if v_existing_link <> p_student_id then
    raise exception 'ACADEMIC_STUDENT_LINK_CONFLICT';
  end if;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values ('student_match_resolved',p_actor,'academic_result',p_result_id::text,
          jsonb_build_object(
            'student_id',p_student_id,'import_id',v_import.id,'class_name',v_import.class_name,
            'source_name_snapshot',v_result.student_name_snapshot,
            'matched_student_name_snapshot',v_student.student_name,
            'identity_change_confirmed',v_name_changed
          ));

  return jsonb_build_object(
    'result_id',p_result_id,'student_id',p_student_id,
    'source_name_snapshot',v_result.student_name_snapshot,
    'matched_student_name_snapshot',v_student.student_name,
    'identity_change_confirmed',v_name_changed,
    'current_class_name',v_student.class_name
  );
end;
$$;

create or replace function public.academic_performance_resolve_result_match(
  p_result_id uuid,
  p_student_id bigint,
  p_actor text
)
returns jsonb
language sql
security invoker
set search_path = pg_catalog
as $$
  select public.academic_performance_resolve_result_match(
    p_result_id,p_student_id,p_actor,false
  );
$$;

create or replace function public.academic_performance_correct_result(
  p_result_id uuid,
  p_score numeric,
  p_max_score numeric,
  p_result_status text,
  p_grade_label text,
  p_student_status text,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_result academic_performance.academic_results%rowtype;
  v_import academic_performance.academic_imports%rowtype;
  v_resolved integer := 0;
begin
  if p_result_id is null or length(btrim(coalesce(p_actor,'')))=0 or
     p_result_status not in ('included','absent','transferred','exempt','withdrawn','unknown') or
     (p_score is not null and p_score<0) or
     (p_max_score is not null and p_max_score<=0) or
     (p_score is not null and p_max_score is not null and p_score>p_max_score) or
     (p_result_status='included' and p_score is null) then
    raise exception 'ACADEMIC_RESULT_CORRECTION_INVALID';
  end if;

  select * into v_result
    from academic_performance.academic_results
   where id=p_result_id for update;
  if not found then raise exception 'ACADEMIC_RESULT_NOT_FOUND'; end if;
  select * into v_import
    from academic_performance.academic_imports
   where id=v_result.import_id;
  if v_import.status<>'review' then raise exception 'ACADEMIC_IMPORT_NOT_REVIEWABLE'; end if;

  update academic_performance.academic_results
     set score=p_score,max_score=p_max_score,result_status=p_result_status,
         grade_label_snapshot=nullif(btrim(coalesce(p_grade_label,'')),''),
         student_status_snapshot=nullif(btrim(coalesce(p_student_status,'')),''),
         updated_at=now()
   where id=p_result_id;

  update academic_performance.academic_import_errors
     set resolved_by=p_actor,resolved_at=now()
   where import_id=v_import.id
     and source_row_number=v_result.source_row_number
     and severity='blocking'
     and resolved_at is null
     and error_code in ('SCORE_REQUIRES_CORRECTION','INCLUDED_SCORE_MISSING','STATUS_REQUIRES_REVIEW');
  get diagnostics v_resolved = row_count;

  insert into academic_performance.academic_audit_events(
    event_type,actor_name,target_type,target_id,details
  ) values (
    'import_row_corrected',p_actor,'academic_result',p_result_id::text,
    jsonb_build_object(
      'import_id',v_import.id,'source_row_number',v_result.source_row_number,
      'score',p_score,'max_score',p_max_score,'result_status',p_result_status,
      'resolved_errors',v_resolved
    )
  );

  return jsonb_build_object(
    'result_id',p_result_id,'source_row_number',v_result.source_row_number,
    'score',p_score,'max_score',p_max_score,'result_status',p_result_status,
    'resolved_errors',v_resolved
  );
end;
$$;

create or replace function public.academic_performance_get_result_context(p_result_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'result_id',r.id,
    'import_id',i.id,
    'academic_period_id',i.academic_period_id,
    'class_name',i.class_name,
    'subject_id',i.subject_id,
    'subject_name',i.subject_name_snapshot,
    'import_status',i.status,
    'match_status',r.match_status,
    'student_id',r.student_id,
    'source_name_snapshot',r.student_name_snapshot
  )
  from academic_performance.academic_results r
  join academic_performance.academic_imports i on i.id=r.import_id
  where r.id=p_result_id;
$$;

create or replace function public.academic_performance_get_student_timeline(
  p_student_id bigint,
  p_allowed_class_names text[] default null,
  p_allowed_subject_names text[] default null,
  p_allowed_class_subjects text[] default null,
  p_include_superseded boolean default true,
  p_offset integer default 0,
  p_limit integer default 200
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with permitted as (
    select
      r.id as result_id,
      r.import_id,
      i.academic_period_id,
      r.source_row_number,
      r.student_name_snapshot as source_name_snapshot,
      r.matched_student_name_snapshot,
      r.student_class_name_snapshot,
      r.score,
      r.max_score,
      case when r.score is null then null
           when r.max_score is not null and r.max_score > 0 then round((r.score / r.max_score) * 100,3)
           else r.score end as normalized_score,
      r.grade_label_snapshot,
      r.result_status,
      i.status as import_status,
      i.subject_name_snapshot,
      i.class_name,
      p.term_code,
      y.label as academic_year_label,
      y.starts_on,
      i.created_at as import_created_at
    from academic_performance.academic_results r
    join academic_performance.academic_imports i on i.id = r.import_id
    join academic_performance.academic_periods p on p.id = i.academic_period_id
    join academic_performance.academic_years y on y.id = p.academic_year_id
    where r.student_id = p_student_id
      and i.status in ('approved','superseded')
      and (coalesce(p_include_superseded,true) or i.status = 'approved')
      and (p_allowed_class_names is null or i.class_name = any(p_allowed_class_names))
      and (p_allowed_subject_names is null or i.subject_name_snapshot = any(p_allowed_subject_names))
      and (p_allowed_class_subjects is null or
           (i.class_name || chr(31) || i.subject_name_snapshot) = any(p_allowed_class_subjects))
  ),
  page as (
    select * from permitted
     order by starts_on nulls last,academic_year_label,
              case term_code when 'first' then 1 when 'second' then 2 else 3 end,
              class_name,subject_name_snapshot,import_created_at,result_id
     offset greatest(0,least(coalesce(p_offset,0),100000))
     limit greatest(1,least(coalesce(p_limit,200),500))
  ),
  totals as (
    select count(*)::integer as total_count from permitted
  ),
  identity_row as (
    select id,student_name,class_name
      from public.students
     where id = p_student_id
  )
  select case when exists(select 1 from identity_row) and exists(select 1 from permitted) then jsonb_build_object(
    'student_id',p_student_id,
    'current_student',(select jsonb_build_object(
       'student_id',id,'current_name',student_name,'current_class_name',class_name
     ) from identity_row),
    'total_count',(select total_count from totals),
    'records',coalesce((select jsonb_agg(jsonb_build_object(
       'result_id',result_id,
       'import_id',import_id,
       'academic_period_id',academic_period_id,
       'source_row_number',source_row_number,
       'source_name_snapshot',source_name_snapshot,
       'matched_student_name_snapshot',matched_student_name_snapshot,
       'class_name',class_name,
       'academic_year_label',academic_year_label,
       'term_code',term_code,
       'subject_name',subject_name_snapshot,
       'score',score,
       'max_score',max_score,
       'normalized_score',normalized_score,
       'grade_label',grade_label_snapshot,
       'result_status',result_status,
       'import_status',import_status,
       'is_current_analysis_version',(import_status = 'approved')
     ) order by starts_on nulls last,academic_year_label,
                case term_code when 'first' then 1 when 'second' then 2 else 3 end,
                class_name,subject_name_snapshot,import_created_at,result_id)
       from page),'[]'::jsonb),
    'next_offset',case
       when greatest(0,least(coalesce(p_offset,0),100000)) +
            greatest(1,least(coalesce(p_limit,200),500)) < (select total_count from totals)
       then greatest(0,least(coalesce(p_offset,0),100000)) +
            greatest(1,least(coalesce(p_limit,200),500))
       else null end
  ) else null end;
$$;

-- Keep teacher-to-subject attribution explicit: timetable-backed or human-confirmed.
alter table academic_performance.academic_teacher_assignments
  add column if not exists assignment_source text not null default 'manual_confirmed'
    check (assignment_source in ('timetable_verified','manual_confirmed')),
  add column if not exists confirmed_by text,
  add column if not exists confirmed_at timestamptz;

update academic_performance.academic_teacher_assignments
   set confirmed_by = coalesce(confirmed_by,'ترحيل سجل سابق'),
       confirmed_at = coalesce(confirmed_at,created_at)
 where confirmed_by is null or confirmed_at is null;

alter table academic_performance.academic_teacher_assignments
  alter column confirmed_by set not null,
  alter column confirmed_at set not null;

create or replace function public.academic_performance_verify_teacher_assignments(
  p_import_id uuid,
  p_assignments jsonb,
  p_confirm_unassigned boolean,
  p_confirm_timetable_applicability boolean,
  p_confirm_manual_assignments boolean,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_import academic_performance.academic_imports%rowtype;
  v_item jsonb;
  v_teacher_id bigint;
  v_teacher_name text;
  v_count integer := 0;
  v_source text;
  v_seen_ids bigint[] := '{}';
begin
  if p_import_id is null or length(btrim(coalesce(p_actor,'')))=0 or
     jsonb_typeof(coalesce(p_assignments,'[]'::jsonb))<>'array' or
     jsonb_array_length(coalesce(p_assignments,'[]'::jsonb))>10 or
     (coalesce(p_confirm_timetable_applicability,false) and coalesce(p_confirm_manual_assignments,false)) then
    raise exception 'ACADEMIC_TEACHER_ASSIGNMENT_INVALID_INPUT';
  end if;

  select * into v_import from academic_performance.academic_imports
   where id=p_import_id for update;
  if not found or v_import.status<>'review' then
    raise exception 'ACADEMIC_IMPORT_NOT_REVIEWABLE';
  end if;

  delete from academic_performance.academic_teacher_assignments where import_id=p_import_id;

  if coalesce(p_confirm_unassigned,false) then
    if jsonb_array_length(coalesce(p_assignments,'[]'::jsonb))>0 or
       coalesce(p_confirm_timetable_applicability,false) or
       coalesce(p_confirm_manual_assignments,false) then
      raise exception 'ACADEMIC_UNASSIGNED_CONFIRMATION_INVALID';
    end if;
    update academic_performance.academic_imports
       set teacher_assignment_status='unassigned_confirmed',
           teacher_assignment_snapshot='[]'::jsonb
     where id=p_import_id;
    v_source := 'unassigned_confirmed';
  else
    if jsonb_array_length(coalesce(p_assignments,'[]'::jsonb))=0 then
      raise exception 'ACADEMIC_TEACHER_ASSIGNMENT_REQUIRED';
    end if;
    if coalesce(p_confirm_timetable_applicability,false) then
      if v_import.timetable_version_id is null or not exists(
        select 1 from public.timetable_weekly_versions v
         where v.id=v_import.timetable_version_id
           and v.status in ('active','superseded')
      ) then
        raise exception 'ACADEMIC_TIMETABLE_VERSION_NOT_APPROVED';
      end if;
      v_source := 'timetable_verified';
    elsif coalesce(p_confirm_manual_assignments,false) then
      v_source := 'manual_confirmed';
    else
      raise exception 'ACADEMIC_TEACHER_ASSIGNMENT_CONFIRMATION_REQUIRED';
    end if;

    for v_item in select value from jsonb_array_elements(p_assignments)
    loop
      v_teacher_id := nullif(v_item->>'teacher_id','')::bigint;
      if v_teacher_id is null or v_teacher_id=any(v_seen_ids) then
        raise exception 'ACADEMIC_TEACHER_ID_INVALID_OR_DUPLICATED';
      end if;
      v_seen_ids := array_append(v_seen_ids,v_teacher_id);

      select name into v_teacher_name from public.teachers
       where id=v_teacher_id and role='teacher';
      if not found then raise exception 'ACADEMIC_TEACHER_NOT_FOUND'; end if;

      if v_source='timetable_verified' and not exists(
        select 1 from public.timetable_weekly_cells c
         where c.version_id=v_import.timetable_version_id
           and c.cell_status='teaching'
           and c.match_status='matched'
           and c.matched_teacher_name=v_teacher_name
           and c.subject=v_import.subject_name_snapshot
           and c.class_sections @> jsonb_build_array(v_import.class_name)
      ) then
        raise exception 'ACADEMIC_TEACHER_NOT_IN_SELECTED_TIMETABLE_SCOPE';
      end if;

      insert into academic_performance.academic_teacher_assignments(
        import_id,teacher_id,teacher_name_snapshot,subject_name_snapshot,class_name,
        timetable_version_id,match_status,assignment_source,confirmed_by,confirmed_at
      ) values (
        p_import_id,v_teacher_id,v_teacher_name,v_import.subject_name_snapshot,
        v_import.class_name,v_import.timetable_version_id,'matched',v_source,p_actor,now()
      );
      v_count:=v_count+1;
    end loop;

    update academic_performance.academic_imports
       set teacher_assignment_status='resolved',
           teacher_assignment_snapshot=(
             select coalesce(jsonb_agg(jsonb_build_object(
               'teacher_id',teacher_id,'teacher_name',teacher_name_snapshot,
               'assignment_source',assignment_source,'confirmed_by',confirmed_by,
               'timetable_version_id',timetable_version_id
             ) order by teacher_name_snapshot),'[]'::jsonb)
               from academic_performance.academic_teacher_assignments
              where import_id=p_import_id
           )
     where id=p_import_id;
  end if;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values ('teacher_assignment_verified',p_actor,'academic_import',p_import_id::text,
          jsonb_build_object('confirmed_unassigned',coalesce(p_confirm_unassigned,false),
                             'assignment_source',v_source,'teacher_count',v_count));
  return jsonb_build_object('import_id',p_import_id,
    'teacher_assignment_status',case when p_confirm_unassigned then 'unassigned_confirmed' else 'resolved' end,
    'assignment_source',v_source,'teacher_count',v_count);
end;
$$;

-- Compatibility wrapper: legacy callers must treat the selection as a manual confirmation.
create or replace function public.academic_performance_verify_teacher_assignments(
  p_import_id uuid,
  p_assignments jsonb,
  p_confirm_unassigned boolean,
  p_actor text
)
returns jsonb
language sql
security invoker
set search_path = pg_catalog
as $$
  select public.academic_performance_verify_teacher_assignments(
    p_import_id,p_assignments,p_confirm_unassigned,false,not coalesce(p_confirm_unassigned,false),p_actor
  );
$$;

-- Compact timetable scope avoids transferring hundreds of weekly cells on every API action.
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
as $$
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
  filtered_pairs as (
    select distinct btrim(section.value) as class_name,btrim(c.subject) as subject_name
      from chosen_version v
      join public.timetable_weekly_cells c on c.version_id=v.version_id
      cross join lateral jsonb_array_elements_text(c.class_sections) as section(value)
     where not coalesce(p_is_general_admin,false)
       and c.cell_status='teaching'
       and c.match_status='matched'
       and (
         (coalesce(p_is_subject_leader,false)
          and c.subject=any(coalesce(p_allowed_subject_names,'{}'::text[])))
         or
         (not coalesce(p_is_subject_leader,false)
          and c.matched_teacher_name=btrim(coalesce(p_teacher_name,'')))
       )
       and length(btrim(section.value))>0
       and length(btrim(c.subject))>0
  ),
  regular_scope as (
    select
      coalesce(array_agg(distinct class_name order by class_name),'{}'::text[]) as classes,
      coalesce(array_agg(distinct subject_name order by subject_name),'{}'::text[]) as subjects,
      coalesce(array_agg(distinct class_name||chr(31)||subject_name
                         order by class_name||chr(31)||subject_name),'{}'::text[]) as pairs
      from filtered_pairs
  ),
  leader_scope as (
    select
      coalesce(array_agg(distinct class_items.class_name order by class_items.class_name),'{}'::text[]) as classes,
      coalesce(array_agg(distinct subject_items.subject_name order by subject_items.subject_name),'{}'::text[]) as subjects,
      coalesce(array_agg(distinct class_items.class_name||chr(31)||subject_items.subject_name
                         order by class_items.class_name||chr(31)||subject_items.subject_name),'{}'::text[]) as pairs
      from unnest((select names from school_classes)) as class_items(class_name)
      cross join unnest(coalesce(p_allowed_subject_names,'{}'::text[])) as subject_items(subject_name)
  )
  select jsonb_build_object(
    'active_timetable_id',(select version_id from chosen_version),
    'school_classes',to_jsonb((select names from school_classes)),
    'classes',case
      when coalesce(p_is_general_admin,false) then to_jsonb((select names from school_classes))
      when coalesce(p_is_subject_leader,false) then to_jsonb((select classes from leader_scope))
      else to_jsonb((select classes from regular_scope)) end,
    'subjects',case
      when coalesce(p_is_general_admin,false) then to_jsonb((select names from catalogue_subjects))
      when coalesce(p_is_subject_leader,false) then to_jsonb((select subjects from leader_scope))
      else to_jsonb((select subjects from regular_scope)) end,
    'class_subjects',case
      when coalesce(p_is_general_admin,false) then '[]'::jsonb
      when coalesce(p_is_subject_leader,false) then to_jsonb((select pairs from leader_scope))
      else to_jsonb((select pairs from regular_scope)) end
  );
$$;

revoke all on function academic_performance.capture_matched_student_name() from public,anon,authenticated;
revoke all on function public.academic_performance_match_student_names(uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.academic_performance_resolve_result_match(uuid,bigint,text,boolean) from public,anon,authenticated;
alter table academic_performance.academic_audit_events
  drop constraint if exists academic_audit_events_event_type_check;
alter table academic_performance.academic_audit_events
  add constraint academic_audit_events_event_type_check check (event_type in (
    'academic_year_created','academic_period_created','subject_created','access_grant_changed',
    'import_batch_created','source_uploaded','import_staged','student_match_resolved',
    'teacher_assignment_verified','grade_scale_saved','import_approved','import_superseded',
    'period_approved','report_generated','improvement_plan_created','improvement_plan_updated',
    'import_error_resolved','batch_import_error_recorded','batch_import_error_resolved','import_row_corrected'
  ));

revoke all on function public.academic_performance_correct_result(uuid,numeric,numeric,text,text,text,text) from public,anon,authenticated;
revoke all on function public.academic_performance_get_result_context(uuid) from public,anon,authenticated;
revoke all on function public.academic_performance_get_student_timeline(bigint,text[],text[],text[],boolean,integer,integer) from public,anon,authenticated;
revoke all on function public.academic_performance_get_timetable_scope(uuid,text,boolean,boolean,text[]) from public,anon,authenticated;
revoke all on function public.academic_performance_verify_teacher_assignments(uuid,jsonb,boolean,boolean,boolean,text) from public,anon,authenticated;

grant execute on function public.academic_performance_match_student_names(uuid,text,jsonb) to service_role;
grant execute on function public.academic_performance_resolve_result_match(uuid,bigint,text,boolean) to service_role;
grant execute on function public.academic_performance_correct_result(uuid,numeric,numeric,text,text,text,text) to service_role;
grant execute on function public.academic_performance_get_result_context(uuid) to service_role;
grant execute on function public.academic_performance_get_student_timeline(bigint,text[],text[],text[],boolean,integer,integer) to service_role;
grant execute on function public.academic_performance_get_timetable_scope(uuid,text,boolean,boolean,text[]) to service_role;
grant execute on function public.academic_performance_verify_teacher_assignments(uuid,jsonb,boolean,boolean,boolean,text) to service_role;
