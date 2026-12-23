-- Draft, approve and track academic improvement plans with append-only audit events.
create or replace function public.academic_performance_list_improvement_plans(
  p_period_id uuid,
  p_allowed_class_names text[] default null,
  p_allowed_subject_names text[] default null,
  p_is_general_admin boolean default false
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'plans',coalesce(jsonb_agg(
      jsonb_build_object(
        'id',p.id,'academic_period_id',p.academic_period_id,'scope_type',p.scope_type,
        'scope_key',p.scope_key,'title',p.title,'focus_area',p.focus_area,
        'baseline_snapshot',p.baseline_snapshot,'target_snapshot',p.target_snapshot,
        'status',p.status,'created_by',p.created_by,'created_at',p.created_at,
        'approved_by',p.approved_by,'approved_at',p.approved_at,
        'actions',coalesce((
          select jsonb_agg(jsonb_build_object(
            'id',a.id,'action_title',a.action_title,'action_description',a.action_description,
            'responsible_name',a.responsible_name,'due_date',a.due_date,'status',a.status,
            'result_note',a.result_note,'created_by',a.created_by,'created_at',a.created_at,
            'evidence',coalesce((
              select jsonb_agg(jsonb_build_object(
                'id',e.id,'evidence_type',e.evidence_type,'evidence_note',e.evidence_note,
                'recorded_by',e.recorded_by,'recorded_at',e.recorded_at
              ) order by e.recorded_at)
              from academic_performance.academic_plan_evidence e
              where e.plan_action_id=a.id
            ),'[]'::jsonb)
          ) order by a.created_at,a.id)
          from academic_performance.academic_plan_actions a
          where a.plan_id=p.id
        ),'[]'::jsonb)
      ) order by p.created_at desc,p.id
    ),'[]'::jsonb)
  )
  from academic_performance.academic_improvement_plans p
  where p.academic_period_id=p_period_id
    and (
      coalesce(p_is_general_admin,false)
      or (p.scope_type='class' and p.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
      or (p.scope_type='subject' and p.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
    );
$$;

create or replace function public.academic_performance_save_improvement_plan(
  p_plan_id uuid,
  p_period_id uuid,
  p_scope_type text,
  p_scope_key text,
  p_title text,
  p_focus_area text,
  p_baseline_snapshot jsonb,
  p_target_snapshot jsonb,
  p_actions jsonb,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_is_general_admin boolean,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_plan academic_performance.academic_improvement_plans%rowtype;
  v_action jsonb;
  v_action_id uuid;
  v_action_count integer := 0;
  v_event_type text;
begin
  if p_scope_type is null or p_scope_type not in ('school','grade','class','subject') or length(btrim(coalesce(p_scope_key,'')))<1 then
    raise exception 'ACADEMIC_PLAN_SCOPE_INVALID';
  end if;
  if length(btrim(coalesce(p_title,''))) not between 3 and 200 or length(btrim(coalesce(p_focus_area,''))) not between 3 and 500 then
    raise exception 'ACADEMIC_PLAN_TEXT_INVALID';
  end if;
  if jsonb_typeof(coalesce(p_baseline_snapshot,'{}'::jsonb))<>'object'
     or jsonb_typeof(coalesce(p_target_snapshot,'{}'::jsonb))<>'object'
     or jsonb_typeof(coalesce(p_actions,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_actions,'[]'::jsonb)) not between 1 and 20 then
    raise exception 'ACADEMIC_PLAN_PAYLOAD_INVALID';
  end if;
  if not coalesce(p_is_general_admin,false) and not (
    (p_scope_type='class' and p_scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (p_scope_type='subject' and p_scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
  ) then
    raise exception 'ACADEMIC_PLAN_SCOPE_FORBIDDEN';
  end if;

  if p_plan_id is null then
    insert into academic_performance.academic_improvement_plans(
      academic_period_id,scope_type,scope_key,title,focus_area,
      baseline_snapshot,target_snapshot,status,created_by
    ) values(
      p_period_id,p_scope_type,p_scope_key,btrim(p_title),btrim(p_focus_area),
      coalesce(p_baseline_snapshot,'{}'::jsonb),coalesce(p_target_snapshot,'{}'::jsonb),
      'draft',coalesce(nullif(btrim(p_actor),''),'مستخدم مخول')
    ) returning * into v_plan;
    v_event_type:='improvement_plan_created';
  else
    select * into v_plan from academic_performance.academic_improvement_plans
     where id=p_plan_id and academic_period_id=p_period_id for update;
    if not found then raise exception 'ACADEMIC_PLAN_NOT_FOUND'; end if;
    if not coalesce(p_is_general_admin,false) and not (
      (v_plan.scope_type='class' and v_plan.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
      or (v_plan.scope_type='subject' and v_plan.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
    ) then raise exception 'ACADEMIC_PLAN_SCOPE_FORBIDDEN'; end if;
    if v_plan.status<>'draft' then raise exception 'ACADEMIC_PLAN_NOT_EDITABLE'; end if;
    update academic_performance.academic_improvement_plans
       set scope_type=p_scope_type,scope_key=p_scope_key,title=btrim(p_title),focus_area=btrim(p_focus_area),
           baseline_snapshot=coalesce(p_baseline_snapshot,'{}'::jsonb),
           target_snapshot=coalesce(p_target_snapshot,'{}'::jsonb)
     where id=p_plan_id returning * into v_plan;
    v_event_type:='improvement_plan_updated';
  end if;

  for v_action in select value from jsonb_array_elements(coalesce(p_actions,'[]'::jsonb)) loop
    if length(btrim(coalesce(v_action->>'title',''))) not between 2 and 200 then
      raise exception 'ACADEMIC_PLAN_ACTION_TITLE_INVALID';
    end if;
    insert into academic_performance.academic_plan_actions(
      plan_id,action_title,action_description,responsible_name,due_date,created_by
    ) values(
      v_plan.id,btrim(v_action->>'title'),left(btrim(coalesce(v_action->>'description','')),1000),
      nullif(left(btrim(coalesce(v_action->>'responsible','')),160),''),
      case when coalesce(v_action->>'due_date','') ~ '^\\d{4}-\\d{2}-\\d{2}$' then (v_action->>'due_date')::date else null end,
      coalesce(nullif(btrim(p_actor),''),'مستخدم مخول')
    ) returning id into v_action_id;
    v_action_count:=v_action_count+1;
  end loop;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values(v_event_type,coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'),'improvement_plan',v_plan.id::text,
    jsonb_build_object('scope_type',v_plan.scope_type,'scope_key',v_plan.scope_key,'action_count_added',v_action_count));

  return jsonb_build_object('id',v_plan.id,'status',v_plan.status,'action_count_added',v_action_count);
end;
$$;

create or replace function public.academic_performance_transition_improvement_plan(
  p_plan_id uuid,
  p_new_status text,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_is_general_admin boolean,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_plan academic_performance.academic_improvement_plans%rowtype;
begin
  if p_new_status not in ('approved','in_progress','completed','cancelled') then
    raise exception 'ACADEMIC_PLAN_STATUS_INVALID';
  end if;
  select * into v_plan from academic_performance.academic_improvement_plans
   where id=p_plan_id for update;
  if not found then raise exception 'ACADEMIC_PLAN_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and not (
    (v_plan.scope_type='class' and v_plan.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (v_plan.scope_type='subject' and v_plan.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
  ) then raise exception 'ACADEMIC_PLAN_SCOPE_FORBIDDEN'; end if;

  if p_new_status='approved' and v_plan.status='draft' then
    update academic_performance.academic_improvement_plans
       set status='approved',approved_by=coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'),approved_at=now()
     where id=p_plan_id returning * into v_plan;
  elsif p_new_status='in_progress' and v_plan.status='approved' then
    update academic_performance.academic_improvement_plans set status='in_progress'
     where id=p_plan_id returning * into v_plan;
  elsif p_new_status='completed' and v_plan.status in ('approved','in_progress') then
    if exists(select 1 from academic_performance.academic_plan_actions where plan_id=p_plan_id and status not in ('completed','cancelled')) then
      raise exception 'ACADEMIC_PLAN_ACTIONS_INCOMPLETE';
    end if;
    update academic_performance.academic_improvement_plans set status='completed'
     where id=p_plan_id returning * into v_plan;
  elsif p_new_status='cancelled' and v_plan.status in ('draft','approved','in_progress') then
    update academic_performance.academic_improvement_plans
       set status='cancelled',approved_by=null,approved_at=null
     where id=p_plan_id returning * into v_plan;
  else
    raise exception 'ACADEMIC_PLAN_TRANSITION_INVALID';
  end if;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values('improvement_plan_updated',coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'),'improvement_plan',v_plan.id::text,
    jsonb_build_object('status',v_plan.status));
  return jsonb_build_object('id',v_plan.id,'status',v_plan.status,'approved_by',v_plan.approved_by,'approved_at',v_plan.approved_at);
end;
$$;

create or replace function public.academic_performance_update_plan_action(
  p_action_id uuid,
  p_status text,
  p_result_note text,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_is_general_admin boolean,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_action academic_performance.academic_plan_actions%rowtype;
  v_plan academic_performance.academic_improvement_plans%rowtype;
begin
  if p_status not in ('pending','in_progress','completed','cancelled') then raise exception 'ACADEMIC_PLAN_ACTION_STATUS_INVALID'; end if;
  select p.* into v_plan
    from academic_performance.academic_improvement_plans p
    join academic_performance.academic_plan_actions a on a.plan_id=p.id
   where a.id=p_action_id for update of p;
  if not found then raise exception 'ACADEMIC_PLAN_ACTION_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and not (
    (v_plan.scope_type='class' and v_plan.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (v_plan.scope_type='subject' and v_plan.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
  ) then raise exception 'ACADEMIC_PLAN_SCOPE_FORBIDDEN'; end if;
  if v_plan.status not in ('approved','in_progress') then raise exception 'ACADEMIC_PLAN_NOT_ACTIVE'; end if;
  update academic_performance.academic_plan_actions
     set status=p_status,result_note=left(btrim(coalesce(p_result_note,'')),2000),updated_at=now()
   where id=p_action_id returning * into v_action;
  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values('improvement_plan_updated',coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'),'improvement_plan_action',v_action.id::text,
    jsonb_build_object('plan_id',v_plan.id,'status',v_action.status));
  return jsonb_build_object('id',v_action.id,'status',v_action.status,'result_note',v_action.result_note);
end;
$$;

create or replace function public.academic_performance_add_plan_evidence(
  p_action_id uuid,
  p_evidence_type text,
  p_evidence_note text,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_is_general_admin boolean,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_plan academic_performance.academic_improvement_plans%rowtype;
  v_evidence academic_performance.academic_plan_evidence%rowtype;
begin
  if length(btrim(coalesce(p_evidence_type,''))) not between 2 and 120 or
     length(btrim(coalesce(p_evidence_note,''))) not between 2 and 2000 then
    raise exception 'ACADEMIC_PLAN_EVIDENCE_INVALID';
  end if;
  select p.* into v_plan
    from academic_performance.academic_improvement_plans p
    join academic_performance.academic_plan_actions a on a.plan_id=p.id
   where a.id=p_action_id for update of p;
  if not found then raise exception 'ACADEMIC_PLAN_ACTION_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and not (
    (v_plan.scope_type='class' and v_plan.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (v_plan.scope_type='subject' and v_plan.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
  ) then raise exception 'ACADEMIC_PLAN_SCOPE_FORBIDDEN'; end if;
  if v_plan.status not in ('approved','in_progress','completed') then raise exception 'ACADEMIC_PLAN_NOT_ACTIVE'; end if;
  insert into academic_performance.academic_plan_evidence(
    plan_action_id,evidence_type,evidence_note,recorded_by
  ) values(
    p_action_id,btrim(p_evidence_type),btrim(p_evidence_note),
    coalesce(nullif(btrim(p_actor),''),'مستخدم مخول')
  ) returning * into v_evidence;
  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values('improvement_plan_updated',coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'),'academic_plan_evidence',v_evidence.id::text,
    jsonb_build_object('action_id',p_action_id,'evidence_type',v_evidence.evidence_type));
  return jsonb_build_object(
    'id',v_evidence.id,'evidence_type',v_evidence.evidence_type,
    'evidence_note',v_evidence.evidence_note,'recorded_by',v_evidence.recorded_by,
    'recorded_at',v_evidence.recorded_at
  );
end;
$$;

revoke all on function public.academic_performance_list_improvement_plans(uuid,text[],text[],boolean) from public,anon,authenticated;
revoke all on function public.academic_performance_save_improvement_plan(uuid,uuid,text,text,text,text,jsonb,jsonb,jsonb,text[],text[],boolean,text) from public,anon,authenticated;
revoke all on function public.academic_performance_transition_improvement_plan(uuid,text,text[],text[],boolean,text) from public,anon,authenticated;
revoke all on function public.academic_performance_update_plan_action(uuid,text,text,text[],text[],boolean,text) from public,anon,authenticated;
revoke all on function public.academic_performance_add_plan_evidence(uuid,text,text,text[],text[],boolean,text) from public,anon,authenticated;
grant execute on function public.academic_performance_list_improvement_plans(uuid,text[],text[],boolean) to service_role;
grant execute on function public.academic_performance_save_improvement_plan(uuid,uuid,text,text,text,text,jsonb,jsonb,jsonb,text[],text[],boolean,text) to service_role;
grant execute on function public.academic_performance_transition_improvement_plan(uuid,text,text[],text[],boolean,text) to service_role;
grant execute on function public.academic_performance_update_plan_action(uuid,text,text,text[],text[],boolean,text) to service_role;
grant execute on function public.academic_performance_add_plan_evidence(uuid,text,text,text[],text[],boolean,text) to service_role;
