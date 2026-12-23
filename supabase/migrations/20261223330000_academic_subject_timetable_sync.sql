-- Reconcile the academic subject directory with distinct subject labels in the school timetable.
create or replace function public.academic_performance_sync_subjects_from_timetable()
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_synced_count integer := 0;
  v_source_count integer := 0;
  v_subjects jsonb := '[]'::jsonb;
begin
  with source_subjects as (
    select distinct btrim(subject) as name
      from public.timetable_weekly_cells
     where length(btrim(coalesce(subject,''))) between 1 and 160
  ), normalized as (
    select name,academic_performance.normalize_student_name(name) as normalized_name
      from source_subjects
  ), ranked as (
    select name,normalized_name,
      row_number() over(partition by normalized_name order by length(name) desc,name) as duplicate_rank
      from normalized
     where normalized_name<>''
  ), synced as (
    insert into academic_performance.academic_subjects(name,normalized_name,aliases,created_by,is_active)
    select name,normalized_name,'{}'::text[],'مزامنة من الجدول المدرسي',true
      from ranked where duplicate_rank=1
    on conflict(normalized_name) do update
      set is_active=true,updated_at=now()
    returning id
  )
  select (select count(*) from ranked where duplicate_rank=1),
         (select count(*) from synced)
    into v_source_count,v_synced_count;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'name',name,'aliases',to_jsonb(aliases),'is_active',is_active
  ) order by name),'[]'::jsonb)
    into v_subjects
    from academic_performance.academic_subjects
   where is_active=true;

  return jsonb_build_object(
    'source_subject_count',v_source_count,
    'synced_row_count',v_synced_count,
    'subjects',v_subjects
  );
end;
$$;

revoke all on function public.academic_performance_sync_subjects_from_timetable() from public,anon,authenticated;
grant execute on function public.academic_performance_sync_subjects_from_timetable() to service_role;
