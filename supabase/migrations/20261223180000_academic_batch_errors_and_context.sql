-- Batch-level and period-context support for secure academic uploads.
create table if not exists academic_performance.academic_import_batch_errors (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references academic_performance.academic_import_batches(id) on delete restrict,
  file_name text not null,
  sheet_name text,
  error_code text not null,
  severity text not null check (severity in ('info','warning','blocking')),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details)='object'),
  created_by text not null,
  created_at timestamptz not null default now(),
  resolved_by text,
  resolved_at timestamptz,
  constraint academic_import_batch_errors_resolution_state
    check ((resolved_by is null) = (resolved_at is null)),
  constraint academic_import_batch_errors_file_name
    check (length(btrim(file_name)) between 1 and 240),
  constraint academic_import_batch_errors_code
    check (length(btrim(error_code)) between 1 and 100)
);

create index if not exists academic_import_batch_errors_batch_idx
  on academic_performance.academic_import_batch_errors(batch_id,severity,resolved_at,created_at);

alter table academic_performance.academic_import_batch_errors enable row level security;
revoke all on academic_performance.academic_import_batch_errors from public,anon,authenticated;
grant select,insert,update,delete on academic_performance.academic_import_batch_errors to service_role;

alter table academic_performance.academic_audit_events
  drop constraint if exists academic_audit_events_event_type_check;
alter table academic_performance.academic_audit_events
  add constraint academic_audit_events_event_type_check
  check (event_type in (
    'academic_year_created','academic_period_created','subject_created','access_grant_changed',
    'import_batch_created','source_uploaded','import_staged','student_match_resolved',
    'teacher_assignment_verified','grade_scale_saved','import_approved','import_superseded',
    'period_approved','report_generated','improvement_plan_created','improvement_plan_updated',
    'import_error_resolved','batch_import_error_recorded','batch_import_error_resolved'
  ));

create or replace function public.academic_performance_get_period_context(p_period_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'period_id',p.id,
    'academic_year_id',y.id,
    'year_label',y.label,
    'year_status',y.status,
    'term_code',p.term_code,
    'period_status',p.status,
    'starts_on',p.starts_on,
    'ends_on',p.ends_on
  )
  from academic_performance.academic_periods p
  join academic_performance.academic_years y on y.id=p.academic_year_id
  where p.id=p_period_id;
$$;

create or replace function public.academic_performance_get_batch_context(p_batch_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'batch_id',b.id,
    'academic_period_id',b.academic_period_id,
    'academic_year_id',y.id,
    'year_label',y.label,
    'year_status',y.status,
    'term_code',p.term_code,
    'period_status',p.status,
    'class_name',b.class_name,
    'expected_file_count',b.expected_file_count,
    'status',b.status
  )
  from academic_performance.academic_import_batches b
  join academic_performance.academic_periods p on p.id=b.academic_period_id
  join academic_performance.academic_years y on y.id=p.academic_year_id
  where b.id=p_batch_id;
$$;

create or replace function public.academic_performance_record_import_errors(
  p_import_id uuid,
  p_errors jsonb,
  p_actor text
)
returns integer
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_error jsonb;
  v_count integer := 0;
  v_severity text;
  v_code text;
  v_row integer;
begin
  if p_import_id is null or jsonb_typeof(coalesce(p_errors,'[]'::jsonb)) <> 'array' or
     jsonb_array_length(coalesce(p_errors,'[]'::jsonb)) > 1000 or
     length(btrim(coalesce(p_actor,'')))=0 then
    raise exception 'ACADEMIC_IMPORT_ERRORS_INVALID';
  end if;
  if not exists(
    select 1 from academic_performance.academic_imports
    where id=p_import_id and status in ('staged','review')
  ) then
    raise exception 'ACADEMIC_IMPORT_NOT_REVIEWABLE';
  end if;

  for v_error in select value from jsonb_array_elements(coalesce(p_errors,'[]'::jsonb))
  loop
    v_severity := coalesce(v_error->>'severity','blocking');
    v_code := btrim(coalesce(v_error->>'code',''));
    v_row := nullif(v_error->>'source_row_number','')::integer;
    if v_severity not in ('info','warning','blocking') or
       length(v_code) not between 1 and 100 or (v_row is not null and v_row<1) then
      raise exception 'ACADEMIC_IMPORT_ERROR_ROW_INVALID';
    end if;
    insert into academic_performance.academic_import_errors(
      import_id,source_row_number,error_code,severity,details
    ) values (
      p_import_id,v_row,v_code,v_severity,
      case when jsonb_typeof(v_error->'details')='object' then v_error->'details' else '{}'::jsonb end
    );
    v_count := v_count+1;
  end loop;

  if v_count>0 then
    insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
    values ('import_staged',p_actor,'academic_import',p_import_id::text,
            jsonb_build_object('errors_recorded',v_count));
  end if;
  return v_count;
end;
$$;

create or replace function public.academic_performance_record_batch_error(
  p_batch_id uuid,
  p_file_name text,
  p_sheet_name text,
  p_error_code text,
  p_severity text,
  p_details jsonb,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_batch academic_performance.academic_import_batches%rowtype;
  v_error academic_performance.academic_import_batch_errors%rowtype;
begin
  if p_batch_id is null or length(btrim(coalesce(p_file_name,''))) not between 1 and 240 or
     length(btrim(coalesce(p_error_code,''))) not between 1 and 100 or
     p_severity not in ('info','warning','blocking') or
     jsonb_typeof(coalesce(p_details,'{}'::jsonb)) <> 'object' or
     length(btrim(coalesce(p_actor,'')))=0 then
    raise exception 'ACADEMIC_BATCH_ERROR_INVALID';
  end if;
  select * into v_batch from academic_performance.academic_import_batches
   where id=p_batch_id for update;
  if not found then raise exception 'ACADEMIC_BATCH_NOT_FOUND'; end if;
  if v_batch.status in ('approved','rejected','cancelled') then raise exception 'ACADEMIC_BATCH_CLOSED'; end if;

  insert into academic_performance.academic_import_batch_errors(
    batch_id,file_name,sheet_name,error_code,severity,details,created_by
  ) values (
    p_batch_id,btrim(p_file_name),nullif(btrim(coalesce(p_sheet_name,'')), ''),
    btrim(p_error_code),p_severity,coalesce(p_details,'{}'::jsonb),p_actor
  ) returning * into v_error;

  if p_severity='blocking' then
    update academic_performance.academic_import_batches
       set status='partially_failed'
     where id=p_batch_id;
  end if;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values ('batch_import_error_recorded',p_actor,'academic_import_batch_error',v_error.id::text,
          jsonb_build_object('batch_id',p_batch_id,'file_name',p_file_name,
                             'sheet_name',p_sheet_name,'error_code',p_error_code,'severity',p_severity));
  return jsonb_build_object('id',v_error.id,'batch_id',p_batch_id,'severity',p_severity);
end;
$$;

create or replace function public.academic_performance_resolve_batch_error(
  p_error_id uuid,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_error academic_performance.academic_import_batch_errors%rowtype;
  v_batch academic_performance.academic_import_batches%rowtype;
  v_remaining integer;
  v_sources integer;
  v_expected integer;
  v_open_imports integer;
begin
  if p_error_id is null or length(btrim(coalesce(p_actor,'')))=0 then
    raise exception 'ACADEMIC_BATCH_ERROR_INVALID';
  end if;
  select * into v_error from academic_performance.academic_import_batch_errors
   where id=p_error_id for update;
  if not found then raise exception 'ACADEMIC_BATCH_ERROR_NOT_FOUND'; end if;
  if v_error.resolved_at is null then
    update academic_performance.academic_import_batch_errors
       set resolved_by=p_actor,resolved_at=now()
     where id=p_error_id returning * into v_error;
    insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
    values ('batch_import_error_resolved',p_actor,'academic_import_batch_error',p_error_id::text,
            jsonb_build_object('batch_id',v_error.batch_id,'error_code',v_error.error_code));
  end if;

  select * into v_batch from academic_performance.academic_import_batches where id=v_error.batch_id for update;
  select count(*) into v_remaining from academic_performance.academic_import_batch_errors
   where batch_id=v_batch.id and severity='blocking' and resolved_at is null;
  select count(*) into v_sources from academic_performance.academic_import_sources where batch_id=v_batch.id;
  v_expected:=v_batch.expected_file_count;
  select count(*) into v_open_imports from academic_performance.academic_imports
   where batch_id=v_batch.id and status not in ('approved','superseded','rejected');

  update academic_performance.academic_import_batches
     set status=case
       when v_remaining>0 or v_sources<v_expected then 'partially_failed'
       when v_open_imports=0 then 'approved'
       else 'review' end,
         approved_at=case when v_remaining=0 and v_sources>=v_expected and v_open_imports=0 then coalesce(approved_at,now()) else approved_at end,
         approved_by=case when v_remaining=0 and v_sources>=v_expected and v_open_imports=0 then coalesce(approved_by,p_actor) else approved_by end
   where id=v_batch.id;

  return jsonb_build_object('batch_id',v_batch.id,'resolved_error_id',p_error_id,
                            'remaining_blocking_errors',v_remaining,'source_file_count',v_sources,
                            'expected_file_count',v_expected,'open_import_count',v_open_imports);
end;
$$;

revoke all on function public.academic_performance_get_period_context(uuid) from public,anon,authenticated;
revoke all on function public.academic_performance_get_batch_context(uuid) from public,anon,authenticated;
revoke all on function public.academic_performance_record_import_errors(uuid,jsonb,text) from public,anon,authenticated;
revoke all on function public.academic_performance_record_batch_error(uuid,text,text,text,text,jsonb,text) from public,anon,authenticated;
revoke all on function public.academic_performance_resolve_batch_error(uuid,text) from public,anon,authenticated;

grant execute on function public.academic_performance_get_period_context(uuid) to service_role;
grant execute on function public.academic_performance_get_batch_context(uuid) to service_role;
grant execute on function public.academic_performance_record_import_errors(uuid,jsonb,text) to service_role;
grant execute on function public.academic_performance_record_batch_error(uuid,text,text,text,text,jsonb,text) to service_role;
grant execute on function public.academic_performance_resolve_batch_error(uuid,text) to service_role;

