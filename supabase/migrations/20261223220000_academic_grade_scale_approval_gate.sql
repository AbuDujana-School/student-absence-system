-- Attach an approved school grade scale to a staged/review import and require it before official approval.
create or replace function public.academic_performance_attach_grade_scale(
  p_import_id uuid,
  p_stage_label text,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_import academic_performance.academic_imports%rowtype;
  v_scale academic_performance.academic_grade_scales%rowtype;
  v_snapshot jsonb;
begin
  if p_import_id is null or length(btrim(coalesce(p_stage_label,''))) not between 1 and 120 or
     length(btrim(coalesce(p_actor,'')))=0 then
    raise exception 'ACADEMIC_GRADE_SCALE_INPUT_INVALID';
  end if;
  select * into v_import from academic_performance.academic_imports
   where id=p_import_id for update;
  if not found or v_import.status not in ('staged','review') then
    raise exception 'ACADEMIC_IMPORT_NOT_REVIEWABLE';
  end if;

  select * into v_scale
    from academic_performance.academic_grade_scales g
   where g.academic_period_id=v_import.academic_period_id
     and g.stage_label=btrim(p_stage_label)
     and g.is_active=true
     and (g.class_name is null or g.class_name=v_import.class_name)
     and (g.subject_id is null or g.subject_id=v_import.subject_id)
   order by (g.subject_id=v_import.subject_id) desc,
            (g.class_name=v_import.class_name) desc,g.version desc
   limit 1;
  if not found or v_scale.pass_mark is null or jsonb_array_length(v_scale.grade_definitions)=0 then
    raise exception 'ACADEMIC_GRADE_SCALE_NOT_CONFIGURED';
  end if;

  v_snapshot:=jsonb_build_object(
    'status','configured','pass_mark',v_scale.pass_mark,
    'grade_definitions',v_scale.grade_definitions,
    'excluded_statuses',to_jsonb(v_scale.excluded_statuses),
    'grade_scale_id',v_scale.id,'grade_scale_version',v_scale.version,
    'stage_label',v_scale.stage_label
  );
  update academic_performance.academic_imports
     set grade_scale_snapshot=v_snapshot,updated_at=now()
   where id=p_import_id;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values('grade_scale_saved',p_actor,'academic_import',p_import_id::text,
         jsonb_build_object('grade_scale_id',v_scale.id,'grade_scale_version',v_scale.version,
                            'stage_label',v_scale.stage_label,'pass_mark',v_scale.pass_mark));

  return v_snapshot;
end;
$$;

create or replace function public.academic_performance_approve_import(
  p_import_id uuid,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_import academic_performance.academic_imports%rowtype;
  v_unresolved integer;
  v_blocking integer;
  v_duplicates integer;
  v_previous_ids uuid[];
  v_grade_definitions jsonb;
begin
  if p_import_id is null or length(btrim(coalesce(p_actor,''))) = 0 then
    raise exception 'ACADEMIC_APPROVAL_INVALID_INPUT';
  end if;
  select * into v_import from academic_performance.academic_imports
   where id = p_import_id for update;
  if not found or v_import.status <> 'review' then
    raise exception 'ACADEMIC_IMPORT_NOT_REVIEWABLE';
  end if;

  select count(*) into v_unresolved
    from academic_performance.academic_results
   where import_id = p_import_id
     and (student_id is null or match_status not in ('matched','manual'));
  select count(*) into v_blocking
    from academic_performance.academic_import_errors
   where import_id = p_import_id and severity = 'blocking' and resolved_at is null;
  select count(*) into v_duplicates from (
    select student_id from academic_performance.academic_results
     where import_id = p_import_id and student_id is not null
     group by student_id having count(*) > 1
  ) d;

  if v_unresolved > 0 then raise exception 'ACADEMIC_IMPORT_HAS_UNRESOLVED_STUDENTS'; end if;
  if v_blocking > 0 or v_duplicates > 0 then raise exception 'ACADEMIC_IMPORT_HAS_BLOCKING_ERRORS'; end if;
  if v_import.teacher_assignment_status not in ('resolved','unassigned_confirmed') then
    raise exception 'ACADEMIC_TEACHER_ASSIGNMENT_REQUIRES_REVIEW';
  end if;
  v_grade_definitions := v_import.grade_scale_snapshot->'grade_definitions';
  if nullif(v_import.grade_scale_snapshot->>'pass_mark','') is null or
     jsonb_typeof(v_grade_definitions)<>'array' or jsonb_array_length(v_grade_definitions)=0 then
    raise exception 'ACADEMIC_GRADE_SCALE_REQUIRES_CONFIGURATION';
  end if;

  select array_agg(id) into v_previous_ids
    from academic_performance.academic_imports
   where academic_period_id = v_import.academic_period_id
     and class_name = v_import.class_name
     and subject_id = v_import.subject_id
     and status = 'approved'
     and id <> p_import_id;

  update academic_performance.academic_imports
     set status = 'superseded'
   where academic_period_id = v_import.academic_period_id
     and class_name = v_import.class_name
     and subject_id = v_import.subject_id
     and status = 'approved'
     and id <> p_import_id;

  update academic_performance.academic_imports
     set status = 'approved',approved_by = p_actor,approved_at = now()
   where id = p_import_id;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values ('import_approved',p_actor,'academic_import',p_import_id::text,
          jsonb_build_object('period_id',v_import.academic_period_id,'class_name',v_import.class_name,
                             'subject_id',v_import.subject_id,'source_sha256',v_import.source_sha256,
                             'superseded_import_ids',coalesce(to_jsonb(v_previous_ids),'[]'::jsonb)));

  update academic_performance.academic_import_batches b
     set status = case
       when not exists(
         select 1 from academic_performance.academic_imports i
          where i.batch_id = b.id and i.status not in ('approved','superseded','rejected')
       ) then 'approved'
       else 'review' end,
         approved_by = case when not exists(
           select 1 from academic_performance.academic_imports i
            where i.batch_id = b.id and i.status not in ('approved','superseded','rejected')
         ) then p_actor else approved_by end,
         approved_at = case when not exists(
           select 1 from academic_performance.academic_imports i
            where i.batch_id = b.id and i.status not in ('approved','superseded','rejected')
         ) then now() else approved_at end
   where b.id = v_import.batch_id;

  return jsonb_build_object('ok',true,'import_id',p_import_id,'status','approved',
                            'superseded_import_ids',coalesce(to_jsonb(v_previous_ids),'[]'::jsonb));
end;
$$;


revoke all on function public.academic_performance_attach_grade_scale(uuid,text,text) from public,anon,authenticated;
grant execute on function public.academic_performance_attach_grade_scale(uuid,text,text) to service_role;
