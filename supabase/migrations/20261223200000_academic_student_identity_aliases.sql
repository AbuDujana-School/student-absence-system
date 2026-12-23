-- Global, confirmed historical student-name aliases.
-- A stable student_id remains the identity across grade, section, academic year and official name changes.
create table if not exists academic_performance.academic_student_identity_aliases (
  id uuid primary key default gen_random_uuid(),
  student_id bigint not null references public.students(id) on delete restrict,
  normalized_source_name text not null,
  source_name_snapshot text not null,
  first_seen_academic_year_id uuid references academic_performance.academic_years(id) on delete restrict,
  first_seen_class_name text,
  confirmed_by text not null,
  confirmed_at timestamptz not null default now(),
  last_seen_academic_year_id uuid references academic_performance.academic_years(id) on delete restrict,
  last_seen_class_name text,
  last_seen_at timestamptz not null default now(),
  constraint academic_student_identity_alias_name_check
    check(length(btrim(normalized_source_name)) between 2 and 240),
  constraint academic_student_identity_alias_snapshot_check
    check(length(btrim(source_name_snapshot)) between 2 and 240),
  constraint academic_student_identity_alias_actor_check
    check(length(btrim(confirmed_by)) between 1 and 200),
  unique(student_id,normalized_source_name)
);

create index if not exists academic_student_identity_alias_name_idx
  on academic_performance.academic_student_identity_aliases(normalized_source_name,student_id);

alter table academic_performance.academic_student_identity_aliases enable row level security;
revoke all on academic_performance.academic_student_identity_aliases from public,anon,authenticated;
grant select,insert,update,delete on academic_performance.academic_student_identity_aliases to service_role;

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
           l.student_id as saved_student_id,
           coalesce(m.candidate_count,0) as candidate_count,
           coalesce(m.same_class_count,0) as same_class_count,
           coalesce(m.historical_alias_count,0) as historical_alias_count,
           coalesce(m.all_candidates,'[]'::jsonb) as candidates,
           coalesce(m.same_class_ids,'[]'::jsonb) as same_class_ids,
           coalesce(m.unique_candidate_id,null) as unique_candidate_id
      from source_rows s
      left join academic_performance.academic_student_links l
        on l.academic_year_id=p_academic_year_id
       and l.class_name=p_class_name
       and l.normalized_source_name=s.normalized_name
      left join lateral (
        with identity_candidates as (
          select st.id,st.student_name,st.class_name,false as historical_alias
            from public.students st
           where academic_performance.normalize_student_name(st.student_name)=s.normalized_name
          union
          select st.id,st.student_name,st.class_name,true as historical_alias
            from academic_performance.academic_student_identity_aliases a
            join public.students st on st.id=a.student_id
           where a.normalized_source_name=s.normalized_name
        )
        select count(distinct id)::integer as candidate_count,
               count(distinct id) filter(where class_name=p_class_name)::integer as same_class_count,
               count(distinct id) filter(where historical_alias)::integer as historical_alias_count,
               case when count(distinct id)=1 then min(id)::bigint else null end as unique_candidate_id,
               (
                 select coalesce(jsonb_agg(jsonb_build_object(
                   'id',x.id,'student_name',x.student_name,'class_name',x.class_name,
                   'historical_alias',x.historical_alias
                 ) order by x.class_name,x.student_name,x.id),'[]'::jsonb)
                   from (
                     select distinct on (id) id,student_name,class_name,historical_alias
                       from identity_candidates
                      order by id,historical_alias desc
                      limit 50
                   ) x
               ) as all_candidates,
               (
                 select coalesce(jsonb_agg(x.id order by x.id),'[]'::jsonb)
                   from (
                     select distinct id
                       from identity_candidates
                      where class_name=p_class_name
                      order by id limit 50
                   ) x
               ) as same_class_ids
          from identity_candidates
      ) m on true
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'source_name',source_name,
    'normalized_name',normalized_name,
    'match_reason',case
      when saved_student_id is not null then 'saved_year_class_link'
      when historical_alias_count=1 and candidate_count=1 then 'confirmed_historical_name_alias'
      when candidate_count=1 then 'unique_exact_full_name'
      when same_class_count=1 then 'unique_exact_full_name_in_class'
      when same_class_count>1 then 'duplicate_exact_full_name_in_class'
      when candidate_count>1 then 'same_name_requires_manual_review'
      else 'full_name_not_found' end,
    'student_id',case
      when saved_student_id is not null then saved_student_id
      when candidate_count=1 then unique_candidate_id
      when same_class_count=1 then (same_class_ids->>0)::bigint
      else null end,
    'match_status',case
      when saved_student_id is not null then 'manual'
      when historical_alias_count=1 and candidate_count=1 then 'manual'
      when candidate_count=1 or same_class_count=1 then 'matched'
      when candidate_count>1 then 'ambiguous'
      else 'unmatched' end,
    'candidate_ids',case
      when saved_student_id is not null then jsonb_build_array(saved_student_id)
      when candidate_count=1 then jsonb_build_array(unique_candidate_id)
      when same_class_count>0 then same_class_ids
      else coalesce((select jsonb_agg((v->>'id')::bigint) from jsonb_array_elements(candidates) v),'[]'::jsonb)
    end,
    'candidates',candidates
  ) order by source_ordinal),'[]'::jsonb)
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
  if p_result_id is null or p_student_id is null or length(btrim(coalesce(p_actor,'')))=0 then
    raise exception 'ACADEMIC_MATCH_INVALID_INPUT';
  end if;
  select * into v_result from academic_performance.academic_results
   where id=p_result_id for update;
  if not found then raise exception 'ACADEMIC_RESULT_NOT_FOUND'; end if;
  select * into v_import from academic_performance.academic_imports where id=v_result.import_id;
  if v_import.status<>'review' then raise exception 'ACADEMIC_IMPORT_NOT_REVIEWABLE'; end if;
  select * into v_student from public.students where id=p_student_id;
  if not found then raise exception 'ACADEMIC_STUDENT_NOT_FOUND'; end if;

  v_normalized:=coalesce(nullif(v_result.normalized_student_name,''),
                         academic_performance.normalize_student_name(v_result.student_name_snapshot));
  v_name_changed:=academic_performance.normalize_student_name(v_student.student_name)<>v_normalized;
  if v_name_changed and coalesce(p_confirm_identity_change,false) is not true then
    raise exception 'ACADEMIC_STUDENT_FULL_NAME_MISMATCH';
  end if;

  select student_id into v_existing_link
    from academic_performance.academic_student_links
   where academic_year_id=(select academic_year_id from academic_performance.academic_periods where id=v_import.academic_period_id)
     and class_name=v_import.class_name and normalized_source_name=v_normalized;
  if found and v_existing_link<>p_student_id then raise exception 'ACADEMIC_STUDENT_LINK_CONFLICT'; end if;

  select student_id into v_existing_link
    from academic_performance.academic_student_identity_aliases
   where normalized_source_name=v_normalized and student_id<>p_student_id
   limit 1;
  if found then raise exception 'ACADEMIC_STUDENT_HISTORICAL_ALIAS_CONFLICT'; end if;

  update academic_performance.academic_results
     set student_id=p_student_id,match_status='manual',updated_at=now()
   where id=p_result_id;

  select y.id into v_year_id
    from academic_performance.academic_periods p
    join academic_performance.academic_years y on y.id=p.academic_year_id
   where p.id=v_import.academic_period_id;

  insert into academic_performance.academic_student_links(
    academic_year_id,class_name,normalized_source_name,student_id,confirmed_by,confirmed_at
  ) values(v_year_id,v_import.class_name,v_normalized,p_student_id,p_actor,now())
  on conflict(academic_year_id,class_name,normalized_source_name) do nothing;

  select student_id into v_existing_link
    from academic_performance.academic_student_links
   where academic_year_id=v_year_id and class_name=v_import.class_name and normalized_source_name=v_normalized;
  if v_existing_link<>p_student_id then raise exception 'ACADEMIC_STUDENT_LINK_CONFLICT'; end if;

  insert into academic_performance.academic_student_identity_aliases(
    student_id,normalized_source_name,source_name_snapshot,first_seen_academic_year_id,
    first_seen_class_name,confirmed_by,confirmed_at,last_seen_academic_year_id,last_seen_class_name,last_seen_at
  ) values (
    p_student_id,v_normalized,v_result.student_name_snapshot,v_year_id,v_import.class_name,
    p_actor,now(),v_year_id,v_import.class_name,now()
  )
  on conflict(student_id,normalized_source_name) do update set
    last_seen_academic_year_id=excluded.last_seen_academic_year_id,
    last_seen_class_name=excluded.last_seen_class_name,
    last_seen_at=now();

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values('student_match_resolved',p_actor,'academic_result',p_result_id::text,
    jsonb_build_object('student_id',p_student_id,'import_id',v_import.id,
      'class_name',v_import.class_name,'source_name_snapshot',v_result.student_name_snapshot,
      'matched_student_name_snapshot',v_result.matched_student_name_snapshot,
      'identity_change_confirmed',v_name_changed));
  return jsonb_build_object('result_id',p_result_id,'student_id',p_student_id,
    'source_name_snapshot',v_result.student_name_snapshot,
    'matched_student_name_snapshot',v_result.matched_student_name_snapshot,
    'identity_change_confirmed',v_name_changed,'current_class_name',v_student.class_name);
end;
$$;

revoke all on function public.academic_performance_match_student_names(uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.academic_performance_resolve_result_match(uuid,bigint,text,boolean) from public,anon,authenticated;
grant execute on function public.academic_performance_match_student_names(uuid,text,jsonb) to service_role;
grant execute on function public.academic_performance_resolve_result_match(uuid,bigint,text,boolean) to service_role;

