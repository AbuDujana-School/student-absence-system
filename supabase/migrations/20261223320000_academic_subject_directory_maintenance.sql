-- Allow the general administrator to add canonical academic subjects and aliases without changing the timetable.
create or replace function public.academic_performance_create_subject(
  p_name text,
  p_aliases text[] default '{}'::text[],
  p_actor text default 'مدير النظام'
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_name text := btrim(coalesce(p_name,''));
  v_normalized text;
  v_aliases text[];
  v_subject academic_performance.academic_subjects%rowtype;
begin
  if length(v_name)<2 or length(v_name)>160 then
    raise exception 'ACADEMIC_SUBJECT_NAME_INVALID';
  end if;
  v_normalized := academic_performance.normalize_student_name(v_name);
  if length(v_normalized)<2 then raise exception 'ACADEMIC_SUBJECT_NAME_INVALID'; end if;

  select coalesce(array_agg(distinct btrim(alias_value)),'{}'::text[])
    into v_aliases
    from unnest(coalesce(p_aliases,'{}'::text[])) as input_aliases(alias_value)
   where length(btrim(alias_value)) between 2 and 160
     and academic_performance.normalize_student_name(alias_value)<>v_normalized;

  if cardinality(v_aliases)>30 then raise exception 'ACADEMIC_SUBJECT_ALIASES_LIMIT'; end if;

  select * into v_subject
    from academic_performance.academic_subjects
   where normalized_name=v_normalized
   for update;

  if found then
    select coalesce(array_agg(distinct btrim(alias_value)),'{}'::text[])
      into v_aliases
      from unnest(v_subject.aliases||v_aliases) as merged_aliases(alias_value);
    if cardinality(v_aliases)>30 then raise exception 'ACADEMIC_SUBJECT_ALIASES_LIMIT'; end if;
    update academic_performance.academic_subjects
       set aliases=v_aliases,is_active=true,updated_at=now()
     where id=v_subject.id
    returning * into v_subject;
  else
    insert into academic_performance.academic_subjects(name,normalized_name,aliases,created_by)
    values(v_name,v_normalized,v_aliases,coalesce(nullif(btrim(p_actor),''),'مدير النظام'))
    returning * into v_subject;
  end if;

  return jsonb_build_object(
    'id',v_subject.id,'name',v_subject.name,'normalized_name',v_subject.normalized_name,
    'aliases',to_jsonb(v_subject.aliases),'is_active',v_subject.is_active
  );
end;
$$;

revoke all on function public.academic_performance_create_subject(text,text[],text) from public,anon,authenticated;
grant execute on function public.academic_performance_create_subject(text,text[],text) to service_role;
