-- Compact, server-side active timetable scope for the independent academic module.
-- Returns only the caller's current scope; the Edge Function supplies a verified principal and grant.
create or replace function public.academic_performance_get_live_scope(
  p_is_general_admin boolean,
  p_principal_name text,
  p_is_subject_leader boolean,
  p_allowed_subject_names text[]
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with active_version as (
    select v.id,v.version,v.activated_at
      from public.timetable_weekly_versions v
     where v.status='active'
     order by v.version desc
     limit 1
  ),
  allowed_subjects as (
    select distinct btrim(value) as subject
      from unnest(coalesce(p_allowed_subject_names,'{}'::text[])) value
     where length(btrim(value)) between 1 and 160
  ),
  scoped_cells as (
    select c.subject,c.class_sections
      from public.timetable_weekly_cells c
      join active_version v on v.id=c.version_id
     where c.cell_status='teaching'
       and (
         coalesce(p_is_general_admin,false)
         or (
           coalesce(p_is_subject_leader,false)
           and c.subject in (select subject from allowed_subjects)
         )
         or (
           not coalesce(p_is_subject_leader,false)
           and not coalesce(p_is_general_admin,false)
           and c.matched_teacher_name=btrim(coalesce(p_principal_name,''))
         )
       )
  ),
  expanded_cells as (
    select distinct c.subject,section.class_name
      from scoped_cells c
      cross join lateral jsonb_array_elements_text(
        case when jsonb_typeof(c.class_sections)='array' then c.class_sections else '[]'::jsonb end
      ) section(class_name)
     where length(btrim(section.class_name)) between 1 and 120
  ),
  all_classes as (
    select c.name from public.classes c
  ),
  class_values as (
    select name from all_classes
     where coalesce(p_is_general_admin,false) or coalesce(p_is_subject_leader,false)
    union
    select class_name from expanded_cells
  ),
  subject_values as (
    select subject from expanded_cells
    union
    select subject from allowed_subjects
     where coalesce(p_is_subject_leader,false)
  ),
  pair_values as (
    select class_name,subject from expanded_cells
    union
    select c.name,s.subject
      from all_classes c
      cross join allowed_subjects s
     where coalesce(p_is_subject_leader,false)
  )
  select jsonb_build_object(
    'classes',coalesce((select jsonb_agg(name order by name) from class_values),'[]'::jsonb),
    'subjects',coalesce((select jsonb_agg(subject order by subject) from subject_values),'[]'::jsonb),
    'class_subjects',coalesce((
      select jsonb_agg(class_name||chr(31)||subject order by class_name,subject)
        from pair_values
    ),'[]'::jsonb),
    'active_timetable',(
      select jsonb_build_object('id',id,'version',version,'activated_at',activated_at)
        from active_version
    )
  );
$$;

revoke all on function public.academic_performance_get_live_scope(boolean,text,boolean,text[])
  from public,anon,authenticated;
grant execute on function public.academic_performance_get_live_scope(boolean,text,boolean,text[])
  to service_role;

comment on function public.academic_performance_get_live_scope(boolean,text,boolean,text[]) is
  'Returns bounded class, subject and class-subject scope from one active-timetable query; callable only by the authenticated Edge Function service role.';
