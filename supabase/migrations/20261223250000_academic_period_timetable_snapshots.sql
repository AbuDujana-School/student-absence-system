-- Freeze the timetable version selected for an academic period at batch creation.
-- Current periods use the active version; dated historical periods use the latest approved/superseded version active by their end date.
alter table academic_performance.academic_import_batches
  add column if not exists timetable_version_id uuid
  references public.timetable_weekly_versions(id) on delete restrict;

create index if not exists academic_import_batches_timetable_version_idx
  on academic_performance.academic_import_batches(timetable_version_id)
  where timetable_version_id is not null;

create or replace function public.academic_performance_create_import_batch(
  p_period_id uuid,
  p_class_name text,
  p_expected_file_count integer,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_period academic_performance.academic_periods%rowtype;
  v_year_status text;
  v_timetable_version_id uuid;
  v_batch academic_performance.academic_import_batches%rowtype;
begin
  if p_period_id is null or length(btrim(coalesce(p_class_name,''))) = 0 or
     p_expected_file_count not between 1 and 20 or length(btrim(coalesce(p_actor,''))) = 0 then
    raise exception 'ACADEMIC_BATCH_INVALID_INPUT';
  end if;

  select * into v_period
    from academic_performance.academic_periods
   where id = p_period_id
   for update;
  if not found then raise exception 'ACADEMIC_PERIOD_NOT_FOUND'; end if;
  if v_period.status = 'archived' then raise exception 'ACADEMIC_PERIOD_ARCHIVED'; end if;

  select y.status into v_year_status
    from academic_performance.academic_years y
   where y.id=v_period.academic_year_id;

  if v_period.ends_on is not null then
    select v.id into v_timetable_version_id
      from public.timetable_weekly_versions v
     where v.status in ('active','superseded')
       and v.activated_at is not null
       and v.activated_at < (v_period.ends_on + 1)::timestamptz
     order by v.activated_at desc,v.version desc
     limit 1;
  elsif v_year_status='active' then
    select v.id into v_timetable_version_id
      from public.timetable_weekly_versions v
     where v.status='active'
     order by v.version desc,v.activated_at desc nulls last
     limit 1;
  end if;

  insert into academic_performance.academic_import_batches(
    academic_period_id,class_name,timetable_version_id,expected_file_count,created_by,status
  ) values (
    p_period_id,p_class_name,v_timetable_version_id,p_expected_file_count,p_actor,'draft'
  ) returning * into v_batch;

  insert into academic_performance.academic_audit_events(
    event_type,actor_name,target_type,target_id,details
  ) values (
    'import_batch_created',p_actor,'academic_import_batch',v_batch.id::text,
    jsonb_build_object('period_id',p_period_id,'class_name',p_class_name,
      'expected_file_count',p_expected_file_count,'timetable_version_id',v_timetable_version_id)
  );

  update academic_performance.academic_periods
     set status='importing',updated_at=now()
   where id=p_period_id and status='awaiting_results';

  return jsonb_build_object(
    'id',v_batch.id,'academic_period_id',v_batch.academic_period_id,
    'class_name',v_batch.class_name,'expected_file_count',v_batch.expected_file_count,
    'timetable_version_id',v_batch.timetable_version_id,'status',v_batch.status
  );
end;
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
    'timetable_version_id',b.timetable_version_id,
    'expected_file_count',b.expected_file_count,
    'status',b.status
  )
  from academic_performance.academic_import_batches b
  join academic_performance.academic_periods p on p.id=b.academic_period_id
  join academic_performance.academic_years y on y.id=p.academic_year_id
  where b.id=p_batch_id;
$$;
