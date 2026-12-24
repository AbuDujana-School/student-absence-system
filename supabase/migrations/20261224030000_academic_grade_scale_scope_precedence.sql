-- Make grade-scale precedence deterministic. PostgreSQL sorts NULL values first for DESC
-- unless stated otherwise, so boolean comparisons against nullable scope columns are unsafe.
-- The intended order is: exact class+subject, grade-wide subject, then whole-grade default.

create or replace function public.academic_performance_get_grade_scale(
  p_period_id uuid,
  p_stage_label text,
  p_class_name text,
  p_subject_id uuid
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select to_jsonb(g)
    from academic_performance.academic_grade_scales g
   where g.academic_period_id = p_period_id
     and g.stage_label = p_stage_label
     and g.is_active = true
     and (g.class_name is null or g.class_name = nullif(btrim(coalesce(p_class_name,'')),''))
     and (g.subject_id is null or g.subject_id = p_subject_id)
   order by
     case
       when g.class_name is not null
         and g.class_name = nullif(btrim(coalesce(p_class_name,'')),'')
         and g.subject_id is not null
         and g.subject_id = p_subject_id then 3
       when g.class_name is null
         and g.subject_id is not null
         and g.subject_id = p_subject_id then 2
       when g.class_name is null and g.subject_id is null then 1
       else 0
     end desc,
     g.version desc,
     g.configured_at desc
   limit 1;
$$;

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

  select * into v_import
    from academic_performance.academic_imports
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
   order by
     case
       when g.class_name is not null
         and g.class_name=v_import.class_name
         and g.subject_id is not null
         and g.subject_id=v_import.subject_id then 3
       when g.class_name is null
         and g.subject_id is not null
         and g.subject_id=v_import.subject_id then 2
       when g.class_name is null and g.subject_id is null then 1
       else 0
     end desc,
     g.version desc,
     g.configured_at desc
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

revoke all on function public.academic_performance_get_grade_scale(uuid,text,text,uuid) from public,anon,authenticated;
revoke all on function public.academic_performance_attach_grade_scale(uuid,text,text) from public,anon,authenticated;
grant execute on function public.academic_performance_get_grade_scale(uuid,text,text,uuid) to service_role;
grant execute on function public.academic_performance_attach_grade_scale(uuid,text,text) to service_role;

comment on function public.academic_performance_get_grade_scale(uuid,text,text,uuid) is
  'Returns the most-specific active grade scale: class+subject, then subject across grade, then grade-wide.';
comment on function public.academic_performance_attach_grade_scale(uuid,text,text) is
  'Snapshots the most-specific active grade scale on an import before approval.';
