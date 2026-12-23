-- Versioned, provenance-backed report snapshots.
create or replace function public.academic_performance_save_report_snapshot(
  p_report_id uuid,
  p_period_id uuid,
  p_source_period_ids uuid[],
  p_report_type text,
  p_scope_type text,
  p_scope_key text,
  p_title text,
  p_snapshot jsonb,
  p_source_metadata jsonb,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_allowed_class_subjects text[],
  p_is_general_admin boolean,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_report academic_performance.academic_reports%rowtype;
  v_import_ids uuid[];
  v_version integer;
  v_period_ids uuid[];
  v_snapshot_period_ids uuid[];
  v_metadata jsonb;
  v_source_pairs text[];
  v_comparison_year_count integer;
  v_comparison_term_count integer;
  v_period_count integer;
begin
  if p_report_type not in (
    'overall','by_grade','by_class','subject_detail','grade_distribution','top_students',
    'below_level','multi_subject_risk','term_comparison','year_comparison','student_profile',
    'strengths_followups','improvement_plans','supervisory_visit_pack'
  ) then raise exception 'ACADEMIC_REPORT_TYPE_INVALID'; end if;
  if p_scope_type is null or p_scope_type not in ('school','grade','class','subject','student')
     or length(btrim(coalesce(p_scope_key,'')))<1
     or (p_scope_type='school' and p_scope_key<>'school')
     or (p_scope_type='grade' and p_scope_key not in ('9','10','11','12'))
     or (p_scope_type='student' and p_scope_key !~ '^[0-9]{1,18}$') then
    raise exception 'ACADEMIC_REPORT_PAYLOAD_INVALID';
  end if;
  v_period_ids:=array(select distinct period_id from unnest(coalesce(p_source_period_ids,array[p_period_id])) as source_periods(period_id) order by period_id);
  if cardinality(v_period_ids)<1 or p_period_id is null or not (p_period_id=any(v_period_ids)) then
    raise exception 'ACADEMIC_REPORT_PERIOD_INVALID';
  end if;
  if p_snapshot->>'report_type' is distinct from p_report_type
     or p_snapshot->>'scope_type' is distinct from p_scope_type
     or p_snapshot->>'scope_key' is distinct from p_scope_key
     or p_snapshot->>'period_id' is distinct from p_period_id::text
     or p_snapshot->>'title' is distinct from btrim(p_title)
     or jsonb_typeof(p_snapshot->'source_period_ids')<>'array' then
    raise exception 'ACADEMIC_REPORT_SNAPSHOT_SCOPE_MISMATCH';
  end if;
  select array_agg(distinct value::uuid order by value::uuid)
    into v_snapshot_period_ids
    from jsonb_array_elements_text(p_snapshot->'source_period_ids') as source_periods(value);
  if v_snapshot_period_ids is distinct from v_period_ids then
    raise exception 'ACADEMIC_REPORT_SNAPSHOT_PERIOD_MISMATCH';
  end if;
  select count(*) into v_period_count from academic_performance.academic_periods where id=any(v_period_ids);
  if v_period_count<>cardinality(v_period_ids) then raise exception 'ACADEMIC_REPORT_PERIOD_NOT_FOUND'; end if;
  if p_report_type in ('term_comparison','year_comparison') and cardinality(v_period_ids)<2 then
    raise exception 'ACADEMIC_REPORT_COMPARISON_PERIODS_REQUIRED';
  end if;
  if p_report_type in ('term_comparison','year_comparison') and cardinality(v_period_ids)<>2 then
    raise exception 'ACADEMIC_REPORT_COMPARISON_REQUIRES_TWO_PERIODS';
  end if;
  if p_report_type in ('term_comparison','year_comparison') then
    select count(distinct academic_year_id),count(distinct term_code)
      into v_comparison_year_count,v_comparison_term_count
      from academic_performance.academic_periods where id=any(v_period_ids);
    if p_report_type='term_comparison' and (v_comparison_year_count<>1 or v_comparison_term_count<>2) then
      raise exception 'ACADEMIC_TERM_COMPARISON_REQUIRES_TWO_TERMS_OF_ONE_YEAR';
    end if;
    if p_report_type='year_comparison' and (v_comparison_year_count<>2 or v_comparison_term_count<>1) then
      raise exception 'ACADEMIC_YEAR_COMPARISON_REQUIRES_SAME_TERM_ACROSS_TWO_YEARS';
    end if;
  end if;
  if p_report_type not in ('term_comparison','year_comparison','student_profile') and cardinality(v_period_ids)<>1 then
    raise exception 'ACADEMIC_REPORT_SINGLE_PERIOD_REQUIRED';
  end if;

  if not coalesce(p_is_general_admin,false) and not (
    (p_scope_type='class' and p_scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (p_scope_type='subject' and p_scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
    or (p_scope_type='student' and coalesce(p_is_general_admin,false))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;

  select coalesce(array_agg(distinct i.id),'{}'::uuid[])
    into v_import_ids
    from academic_performance.academic_imports i
    join academic_performance.academic_subjects s on s.id=i.subject_id
   where i.academic_period_id=any(v_period_ids) and i.status='approved'
     and (
       p_scope_type='school'
       or (p_scope_type='grade' and i.class_name like p_scope_key||'/%')
       or (p_scope_type='class' and i.class_name=p_scope_key)
       or (p_scope_type='subject' and s.name=p_scope_key)
       or (p_scope_type='student' and exists(
         select 1 from academic_performance.academic_results r
          where r.import_id=i.id and r.student_id=p_scope_key::bigint and r.result_status='included'
       ))
     )
     and (
       coalesce(p_is_general_admin,false)
       or (p_scope_type='class' and p_scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
       or (p_scope_type='subject' and p_scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
     )
     and (
       coalesce(p_is_general_admin,false)
       or (i.class_name||chr(31)||s.name)=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
     );

  if cardinality(v_import_ids)=0 then raise exception 'ACADEMIC_REPORT_NO_APPROVED_SOURCE'; end if;
  select coalesce(array_agg(distinct i.class_name||chr(31)||s.name),'{}'::text[])
    into v_source_pairs
    from academic_performance.academic_imports i
    join academic_performance.academic_subjects s on s.id=i.subject_id
   where i.id=any(v_import_ids);

  if p_report_id is null then
    insert into academic_performance.academic_reports(
      academic_period_id,report_type,scope_type,scope_key,title,created_by
    ) values(p_period_id,p_report_type,p_scope_type,p_scope_key,btrim(p_title),coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'))
    returning * into v_report;
  else
    select * into v_report from academic_performance.academic_reports where id=p_report_id for update;
    if not found then raise exception 'ACADEMIC_REPORT_NOT_FOUND'; end if;
    if v_report.academic_period_id<>p_period_id or v_report.report_type<>p_report_type
       or v_report.scope_type<>p_scope_type or v_report.scope_key<>p_scope_key then
      raise exception 'ACADEMIC_REPORT_VERSION_SCOPE_MISMATCH';
    end if;
    if not coalesce(p_is_general_admin,false) and not (
      (v_report.scope_type='class' and v_report.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
      or (v_report.scope_type='subject' and v_report.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
    ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
    update academic_performance.academic_reports set title=btrim(p_title) where id=p_report_id returning * into v_report;
  end if;

  select coalesce(max(version_number),0)+1 into v_version
    from academic_performance.academic_report_versions where report_id=v_report.id;
  v_metadata:=coalesce(p_source_metadata,'{}'::jsonb)||jsonb_build_object(
    'period_ids',to_jsonb(v_period_ids),'source_import_count',cardinality(v_import_ids),
    'source_import_ids',to_jsonb(v_import_ids),'source_class_subject_pairs',to_jsonb(v_source_pairs)
  );
  insert into academic_performance.academic_report_versions(
    report_id,version_number,import_ids,snapshot,source_metadata,generated_by
  ) values(
    v_report.id,v_version,v_import_ids,p_snapshot,v_metadata,
    coalesce(nullif(btrim(p_actor),''),'مستخدم مخول')
  );

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values('report_generated',coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'),'academic_report',v_report.id::text,
    jsonb_build_object('report_type',p_report_type,'version',v_version,'source_import_count',cardinality(v_import_ids)));

  return jsonb_build_object('id',v_report.id,'version',v_version,'title',v_report.title,'source_import_count',cardinality(v_import_ids));
end;
$$;

create or replace function public.academic_performance_list_reports(
  p_period_id uuid,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_allowed_class_subjects text[],
  p_is_general_admin boolean
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'report_type',r.report_type,'scope_type',r.scope_type,'scope_key',r.scope_key,
    'title',r.title,'created_by',r.created_by,'created_at',r.created_at,
    'latest_version',coalesce(v.version_number,0),'generated_at',v.generated_at,
    'versions',(select coalesce(jsonb_agg(jsonb_build_object(
       'version_number',rv.version_number,'generated_at',rv.generated_at
     ) order by rv.version_number desc),'[]'::jsonb)
       from academic_performance.academic_report_versions rv where rv.report_id=r.id)
  ) order by v.generated_at desc nulls last,r.created_at desc),'[]'::jsonb)
  from academic_performance.academic_reports r
  left join lateral (
    select version_number,generated_at
      from academic_performance.academic_report_versions
     where report_id=r.id order by version_number desc limit 1
  ) v on true
  where r.academic_period_id=p_period_id
    and (
      coalesce(p_is_general_admin,false)
      or (
        ((r.scope_type='class' and r.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
         or (r.scope_type='subject' and r.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[]))))
        and not exists(
          select 1 from academic_performance.academic_report_versions archived_version
          cross join lateral jsonb_array_elements_text(coalesce(archived_version.source_metadata->'source_class_subject_pairs','[]'::jsonb)) as pairs(pair)
           where archived_version.report_id=r.id
             and not pair=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
        )
      )
    );
$$;

create or replace function public.academic_performance_get_report_snapshot(
  p_report_id uuid,
  p_version_number integer,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_allowed_class_subjects text[],
  p_is_general_admin boolean
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_report academic_performance.academic_reports%rowtype;
  v_version academic_performance.academic_report_versions%rowtype;
begin
  select * into v_report from academic_performance.academic_reports where id=p_report_id;
  if not found then raise exception 'ACADEMIC_REPORT_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and not (
    (v_report.scope_type='class' and v_report.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (v_report.scope_type='subject' and v_report.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
  if p_version_number is null then
    select * into v_version from academic_performance.academic_report_versions
     where report_id=p_report_id order by version_number desc limit 1;
  else
    select * into v_version from academic_performance.academic_report_versions
     where report_id=p_report_id and version_number=p_version_number;
  end if;
  if not found then raise exception 'ACADEMIC_REPORT_VERSION_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and exists(
    select 1 from jsonb_array_elements_text(coalesce(v_version.source_metadata->'source_class_subject_pairs','[]'::jsonb)) as pairs(pair)
     where not pair=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
  return jsonb_build_object(
    'report',jsonb_build_object('id',v_report.id,'academic_period_id',v_report.academic_period_id,
      'report_type',v_report.report_type,'scope_type',v_report.scope_type,'scope_key',v_report.scope_key,
      'title',v_report.title,'created_by',v_report.created_by,'created_at',v_report.created_at),
    'version',jsonb_build_object('version_number',v_version.version_number,'snapshot',v_version.snapshot,
      'source_metadata',v_version.source_metadata,'generated_by',v_version.generated_by,'generated_at',v_version.generated_at)
  );
end;
$$;

revoke all on function public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text) from public,anon,authenticated;
revoke all on function public.academic_performance_list_reports(uuid,text[],text[],text[],boolean) from public,anon,authenticated;
revoke all on function public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean) from public,anon,authenticated;
grant execute on function public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text) to service_role;
grant execute on function public.academic_performance_list_reports(uuid,text[],text[],text[],boolean) to service_role;
grant execute on function public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean) to service_role;
)
     or length(btrim(coalesce(p_title,''))) not between 3 and 200
     or jsonb_typeof(coalesce(p_snapshot,'{}'::jsonb))<>'object'
     or jsonb_typeof(coalesce(p_source_metadata,'{}'::jsonb))<>'object' then
    raise exception 'ACADEMIC_REPORT_PAYLOAD_INVALID';
  end if;
  v_period_ids:=array(select distinct period_id from unnest(coalesce(p_source_period_ids,array[p_period_id])) as source_periods(period_id) order by period_id);
  if cardinality(v_period_ids)<1 or p_period_id is null or not (p_period_id=any(v_period_ids)) then
    raise exception 'ACADEMIC_REPORT_PERIOD_INVALID';
  end if;
  if p_snapshot->>'report_type' is distinct from p_report_type
     or p_snapshot->>'scope_type' is distinct from p_scope_type
     or p_snapshot->>'scope_key' is distinct from p_scope_key
     or p_snapshot->>'period_id' is distinct from p_period_id::text
     or p_snapshot->>'title' is distinct from btrim(p_title)
     or jsonb_typeof(p_snapshot->'source_period_ids')<>'array' then
    raise exception 'ACADEMIC_REPORT_SNAPSHOT_SCOPE_MISMATCH';
  end if;
  select array_agg(distinct value::uuid order by value::uuid)
    into v_snapshot_period_ids
    from jsonb_array_elements_text(p_snapshot->'source_period_ids') as source_periods(value);
  if v_snapshot_period_ids is distinct from v_period_ids then
    raise exception 'ACADEMIC_REPORT_SNAPSHOT_PERIOD_MISMATCH';
  end if;
  select count(*) into v_period_count from academic_performance.academic_periods where id=any(v_period_ids);
  if v_period_count<>cardinality(v_period_ids) then raise exception 'ACADEMIC_REPORT_PERIOD_NOT_FOUND'; end if;
  if p_report_type in ('term_comparison','year_comparison') and cardinality(v_period_ids)<2 then
    raise exception 'ACADEMIC_REPORT_COMPARISON_PERIODS_REQUIRED';
  end if;
  if p_report_type in ('term_comparison','year_comparison') and cardinality(v_period_ids)<>2 then
    raise exception 'ACADEMIC_REPORT_COMPARISON_REQUIRES_TWO_PERIODS';
  end if;
  if p_report_type in ('term_comparison','year_comparison') then
    select count(distinct academic_year_id),count(distinct term_code)
      into v_comparison_year_count,v_comparison_term_count
      from academic_performance.academic_periods where id=any(v_period_ids);
    if p_report_type='term_comparison' and (v_comparison_year_count<>1 or v_comparison_term_count<>2) then
      raise exception 'ACADEMIC_TERM_COMPARISON_REQUIRES_TWO_TERMS_OF_ONE_YEAR';
    end if;
    if p_report_type='year_comparison' and (v_comparison_year_count<>2 or v_comparison_term_count<>1) then
      raise exception 'ACADEMIC_YEAR_COMPARISON_REQUIRES_SAME_TERM_ACROSS_TWO_YEARS';
    end if;
  end if;
  if p_report_type not in ('term_comparison','year_comparison','student_profile') and cardinality(v_period_ids)<>1 then
    raise exception 'ACADEMIC_REPORT_SINGLE_PERIOD_REQUIRED';
  end if;

  if not coalesce(p_is_general_admin,false) and not (
    (p_scope_type='class' and p_scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (p_scope_type='subject' and p_scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
    or (p_scope_type='student' and coalesce(p_is_general_admin,false))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;

  select coalesce(array_agg(distinct i.id),'{}'::uuid[])
    into v_import_ids
    from academic_performance.academic_imports i
    join academic_performance.academic_subjects s on s.id=i.subject_id
   where i.academic_period_id=any(v_period_ids) and i.status='approved'
     and (
       p_scope_type='school'
       or (p_scope_type='grade' and i.class_name like p_scope_key||'/%')
       or (p_scope_type='class' and i.class_name=p_scope_key)
       or (p_scope_type='subject' and s.name=p_scope_key)
       or (p_scope_type='student' and exists(
         select 1 from academic_performance.academic_results r
          where r.import_id=i.id and r.student_id=p_scope_key::bigint and r.result_status='included'
       ))
     )
     and (
       coalesce(p_is_general_admin,false)
       or (p_scope_type='class' and p_scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
       or (p_scope_type='subject' and p_scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
     )
     and (
       coalesce(p_is_general_admin,false)
       or (i.class_name||chr(31)||s.name)=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
     );

  if cardinality(v_import_ids)=0 then raise exception 'ACADEMIC_REPORT_NO_APPROVED_SOURCE'; end if;
  select coalesce(array_agg(distinct i.class_name||chr(31)||s.name),'{}'::text[])
    into v_source_pairs
    from academic_performance.academic_imports i
    join academic_performance.academic_subjects s on s.id=i.subject_id
   where i.id=any(v_import_ids);

  if p_report_id is null then
    insert into academic_performance.academic_reports(
      academic_period_id,report_type,scope_type,scope_key,title,created_by
    ) values(p_period_id,p_report_type,p_scope_type,p_scope_key,btrim(p_title),coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'))
    returning * into v_report;
  else
    select * into v_report from academic_performance.academic_reports where id=p_report_id for update;
    if not found then raise exception 'ACADEMIC_REPORT_NOT_FOUND'; end if;
    if v_report.academic_period_id<>p_period_id or v_report.report_type<>p_report_type
       or v_report.scope_type<>p_scope_type or v_report.scope_key<>p_scope_key then
      raise exception 'ACADEMIC_REPORT_VERSION_SCOPE_MISMATCH';
    end if;
    if not coalesce(p_is_general_admin,false) and not (
      (v_report.scope_type='class' and v_report.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
      or (v_report.scope_type='subject' and v_report.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
    ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
    update academic_performance.academic_reports set title=btrim(p_title) where id=p_report_id returning * into v_report;
  end if;

  select coalesce(max(version_number),0)+1 into v_version
    from academic_performance.academic_report_versions where report_id=v_report.id;
  v_metadata:=coalesce(p_source_metadata,'{}'::jsonb)||jsonb_build_object(
    'period_ids',to_jsonb(v_period_ids),'source_import_count',cardinality(v_import_ids),
    'source_import_ids',to_jsonb(v_import_ids),'source_class_subject_pairs',to_jsonb(v_source_pairs)
  );
  insert into academic_performance.academic_report_versions(
    report_id,version_number,import_ids,snapshot,source_metadata,generated_by
  ) values(
    v_report.id,v_version,v_import_ids,p_snapshot,v_metadata,
    coalesce(nullif(btrim(p_actor),''),'مستخدم مخول')
  );

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values('report_generated',coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'),'academic_report',v_report.id::text,
    jsonb_build_object('report_type',p_report_type,'version',v_version,'source_import_count',cardinality(v_import_ids)));

  return jsonb_build_object('id',v_report.id,'version',v_version,'title',v_report.title,'source_import_count',cardinality(v_import_ids));
end;
$$;

create or replace function public.academic_performance_list_reports(
  p_period_id uuid,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_allowed_class_subjects text[],
  p_is_general_admin boolean
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'report_type',r.report_type,'scope_type',r.scope_type,'scope_key',r.scope_key,
    'title',r.title,'created_by',r.created_by,'created_at',r.created_at,
    'latest_version',coalesce(v.version_number,0),'generated_at',v.generated_at,
    'versions',(select coalesce(jsonb_agg(jsonb_build_object(
       'version_number',rv.version_number,'generated_at',rv.generated_at
     ) order by rv.version_number desc),'[]'::jsonb)
       from academic_performance.academic_report_versions rv where rv.report_id=r.id)
  ) order by v.generated_at desc nulls last,r.created_at desc),'[]'::jsonb)
  from academic_performance.academic_reports r
  left join lateral (
    select version_number,generated_at
      from academic_performance.academic_report_versions
     where report_id=r.id order by version_number desc limit 1
  ) v on true
  where r.academic_period_id=p_period_id
    and (
      coalesce(p_is_general_admin,false)
      or (
        ((r.scope_type='class' and r.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
         or (r.scope_type='subject' and r.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[]))))
        and not exists(
          select 1 from academic_performance.academic_report_versions archived_version
          cross join lateral jsonb_array_elements_text(coalesce(archived_version.source_metadata->'source_class_subject_pairs','[]'::jsonb)) as pairs(pair)
           where archived_version.report_id=r.id
             and not pair=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
        )
      )
    );
$$;

create or replace function public.academic_performance_get_report_snapshot(
  p_report_id uuid,
  p_version_number integer,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_allowed_class_subjects text[],
  p_is_general_admin boolean
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_report academic_performance.academic_reports%rowtype;
  v_version academic_performance.academic_report_versions%rowtype;
begin
  select * into v_report from academic_performance.academic_reports where id=p_report_id;
  if not found then raise exception 'ACADEMIC_REPORT_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and not (
    (v_report.scope_type='class' and v_report.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (v_report.scope_type='subject' and v_report.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
  if p_version_number is null then
    select * into v_version from academic_performance.academic_report_versions
     where report_id=p_report_id order by version_number desc limit 1;
  else
    select * into v_version from academic_performance.academic_report_versions
     where report_id=p_report_id and version_number=p_version_number;
  end if;
  if not found then raise exception 'ACADEMIC_REPORT_VERSION_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and exists(
    select 1 from jsonb_array_elements_text(coalesce(v_version.source_metadata->'source_class_subject_pairs','[]'::jsonb)) as pairs(pair)
     where not pair=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
  return jsonb_build_object(
    'report',jsonb_build_object('id',v_report.id,'academic_period_id',v_report.academic_period_id,
      'report_type',v_report.report_type,'scope_type',v_report.scope_type,'scope_key',v_report.scope_key,
      'title',v_report.title,'created_by',v_report.created_by,'created_at',v_report.created_at),
    'version',jsonb_build_object('version_number',v_version.version_number,'snapshot',v_version.snapshot,
      'source_metadata',v_version.source_metadata,'generated_by',v_version.generated_by,'generated_at',v_version.generated_at)
  );
end;
$$;

revoke all on function public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text) from public,anon,authenticated;
revoke all on function public.academic_performance_list_reports(uuid,text[],text[],text[],boolean) from public,anon,authenticated;
revoke all on function public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean) from public,anon,authenticated;
grant execute on function public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text) to service_role;
grant execute on function public.academic_performance_list_reports(uuid,text[],text[],text[],boolean) to service_role;
grant execute on function public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean) to service_role;
)
    raise exception 'ACADEMIC_REPORT_PAYLOAD_INVALID';
  end if;
  v_period_ids:=array(select distinct period_id from unnest(coalesce(p_source_period_ids,array[p_period_id])) as source_periods(period_id) order by period_id);
  if cardinality(v_period_ids)<1 or p_period_id is null or not (p_period_id=any(v_period_ids)) then
    raise exception 'ACADEMIC_REPORT_PERIOD_INVALID';
  end if;
  if p_snapshot->>'report_type' is distinct from p_report_type
     or p_snapshot->>'scope_type' is distinct from p_scope_type
     or p_snapshot->>'scope_key' is distinct from p_scope_key
     or p_snapshot->>'period_id' is distinct from p_period_id::text
     or p_snapshot->>'title' is distinct from btrim(p_title)
     or jsonb_typeof(p_snapshot->'source_period_ids')<>'array' then
    raise exception 'ACADEMIC_REPORT_SNAPSHOT_SCOPE_MISMATCH';
  end if;
  select array_agg(distinct value::uuid order by value::uuid)
    into v_snapshot_period_ids
    from jsonb_array_elements_text(p_snapshot->'source_period_ids') as source_periods(value);
  if v_snapshot_period_ids is distinct from v_period_ids then
    raise exception 'ACADEMIC_REPORT_SNAPSHOT_PERIOD_MISMATCH';
  end if;
  select count(*) into v_period_count from academic_performance.academic_periods where id=any(v_period_ids);
  if v_period_count<>cardinality(v_period_ids) then raise exception 'ACADEMIC_REPORT_PERIOD_NOT_FOUND'; end if;
  if p_report_type in ('term_comparison','year_comparison') and cardinality(v_period_ids)<2 then
    raise exception 'ACADEMIC_REPORT_COMPARISON_PERIODS_REQUIRED';
  end if;
  if p_report_type in ('term_comparison','year_comparison') and cardinality(v_period_ids)<>2 then
    raise exception 'ACADEMIC_REPORT_COMPARISON_REQUIRES_TWO_PERIODS';
  end if;
  if p_report_type in ('term_comparison','year_comparison') then
    select count(distinct academic_year_id),count(distinct term_code)
      into v_comparison_year_count,v_comparison_term_count
      from academic_performance.academic_periods where id=any(v_period_ids);
    if p_report_type='term_comparison' and (v_comparison_year_count<>1 or v_comparison_term_count<>2) then
      raise exception 'ACADEMIC_TERM_COMPARISON_REQUIRES_TWO_TERMS_OF_ONE_YEAR';
    end if;
    if p_report_type='year_comparison' and (v_comparison_year_count<>2 or v_comparison_term_count<>1) then
      raise exception 'ACADEMIC_YEAR_COMPARISON_REQUIRES_SAME_TERM_ACROSS_TWO_YEARS';
    end if;
  end if;
  if p_report_type not in ('term_comparison','year_comparison','student_profile') and cardinality(v_period_ids)<>1 then
    raise exception 'ACADEMIC_REPORT_SINGLE_PERIOD_REQUIRED';
  end if;

  if not coalesce(p_is_general_admin,false) and not (
    (p_scope_type='class' and p_scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (p_scope_type='subject' and p_scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
    or (p_scope_type='student' and coalesce(p_is_general_admin,false))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;

  select coalesce(array_agg(distinct i.id),'{}'::uuid[])
    into v_import_ids
    from academic_performance.academic_imports i
    join academic_performance.academic_subjects s on s.id=i.subject_id
   where i.academic_period_id=any(v_period_ids) and i.status='approved'
     and (
       p_scope_type='school'
       or (p_scope_type='grade' and i.class_name like p_scope_key||'/%')
       or (p_scope_type='class' and i.class_name=p_scope_key)
       or (p_scope_type='subject' and s.name=p_scope_key)
       or (p_scope_type='student' and exists(
         select 1 from academic_performance.academic_results r
          where r.import_id=i.id and r.student_id=p_scope_key::bigint and r.result_status='included'
       ))
     )
     and (
       coalesce(p_is_general_admin,false)
       or (p_scope_type='class' and p_scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
       or (p_scope_type='subject' and p_scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
     )
     and (
       coalesce(p_is_general_admin,false)
       or (i.class_name||chr(31)||s.name)=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
     );

  if cardinality(v_import_ids)=0 then raise exception 'ACADEMIC_REPORT_NO_APPROVED_SOURCE'; end if;
  select coalesce(array_agg(distinct i.class_name||chr(31)||s.name),'{}'::text[])
    into v_source_pairs
    from academic_performance.academic_imports i
    join academic_performance.academic_subjects s on s.id=i.subject_id
   where i.id=any(v_import_ids);

  if p_report_id is null then
    insert into academic_performance.academic_reports(
      academic_period_id,report_type,scope_type,scope_key,title,created_by
    ) values(p_period_id,p_report_type,p_scope_type,p_scope_key,btrim(p_title),coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'))
    returning * into v_report;
  else
    select * into v_report from academic_performance.academic_reports where id=p_report_id for update;
    if not found then raise exception 'ACADEMIC_REPORT_NOT_FOUND'; end if;
    if v_report.academic_period_id<>p_period_id or v_report.report_type<>p_report_type
       or v_report.scope_type<>p_scope_type or v_report.scope_key<>p_scope_key then
      raise exception 'ACADEMIC_REPORT_VERSION_SCOPE_MISMATCH';
    end if;
    if not coalesce(p_is_general_admin,false) and not (
      (v_report.scope_type='class' and v_report.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
      or (v_report.scope_type='subject' and v_report.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
    ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
    update academic_performance.academic_reports set title=btrim(p_title) where id=p_report_id returning * into v_report;
  end if;

  select coalesce(max(version_number),0)+1 into v_version
    from academic_performance.academic_report_versions where report_id=v_report.id;
  v_metadata:=coalesce(p_source_metadata,'{}'::jsonb)||jsonb_build_object(
    'period_ids',to_jsonb(v_period_ids),'source_import_count',cardinality(v_import_ids),
    'source_import_ids',to_jsonb(v_import_ids),'source_class_subject_pairs',to_jsonb(v_source_pairs)
  );
  insert into academic_performance.academic_report_versions(
    report_id,version_number,import_ids,snapshot,source_metadata,generated_by
  ) values(
    v_report.id,v_version,v_import_ids,p_snapshot,v_metadata,
    coalesce(nullif(btrim(p_actor),''),'مستخدم مخول')
  );

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values('report_generated',coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'),'academic_report',v_report.id::text,
    jsonb_build_object('report_type',p_report_type,'version',v_version,'source_import_count',cardinality(v_import_ids)));

  return jsonb_build_object('id',v_report.id,'version',v_version,'title',v_report.title,'source_import_count',cardinality(v_import_ids));
end;
$$;

create or replace function public.academic_performance_list_reports(
  p_period_id uuid,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_allowed_class_subjects text[],
  p_is_general_admin boolean
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'report_type',r.report_type,'scope_type',r.scope_type,'scope_key',r.scope_key,
    'title',r.title,'created_by',r.created_by,'created_at',r.created_at,
    'latest_version',coalesce(v.version_number,0),'generated_at',v.generated_at,
    'versions',(select coalesce(jsonb_agg(jsonb_build_object(
       'version_number',rv.version_number,'generated_at',rv.generated_at
     ) order by rv.version_number desc),'[]'::jsonb)
       from academic_performance.academic_report_versions rv where rv.report_id=r.id)
  ) order by v.generated_at desc nulls last,r.created_at desc),'[]'::jsonb)
  from academic_performance.academic_reports r
  left join lateral (
    select version_number,generated_at
      from academic_performance.academic_report_versions
     where report_id=r.id order by version_number desc limit 1
  ) v on true
  where r.academic_period_id=p_period_id
    and (
      coalesce(p_is_general_admin,false)
      or (
        ((r.scope_type='class' and r.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
         or (r.scope_type='subject' and r.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[]))))
        and not exists(
          select 1 from academic_performance.academic_report_versions archived_version
          cross join lateral jsonb_array_elements_text(coalesce(archived_version.source_metadata->'source_class_subject_pairs','[]'::jsonb)) as pairs(pair)
           where archived_version.report_id=r.id
             and not pair=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
        )
      )
    );
$$;

create or replace function public.academic_performance_get_report_snapshot(
  p_report_id uuid,
  p_version_number integer,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_allowed_class_subjects text[],
  p_is_general_admin boolean
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_report academic_performance.academic_reports%rowtype;
  v_version academic_performance.academic_report_versions%rowtype;
begin
  select * into v_report from academic_performance.academic_reports where id=p_report_id;
  if not found then raise exception 'ACADEMIC_REPORT_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and not (
    (v_report.scope_type='class' and v_report.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (v_report.scope_type='subject' and v_report.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
  if p_version_number is null then
    select * into v_version from academic_performance.academic_report_versions
     where report_id=p_report_id order by version_number desc limit 1;
  else
    select * into v_version from academic_performance.academic_report_versions
     where report_id=p_report_id and version_number=p_version_number;
  end if;
  if not found then raise exception 'ACADEMIC_REPORT_VERSION_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and exists(
    select 1 from jsonb_array_elements_text(coalesce(v_version.source_metadata->'source_class_subject_pairs','[]'::jsonb)) as pairs(pair)
     where not pair=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
  return jsonb_build_object(
    'report',jsonb_build_object('id',v_report.id,'academic_period_id',v_report.academic_period_id,
      'report_type',v_report.report_type,'scope_type',v_report.scope_type,'scope_key',v_report.scope_key,
      'title',v_report.title,'created_by',v_report.created_by,'created_at',v_report.created_at),
    'version',jsonb_build_object('version_number',v_version.version_number,'snapshot',v_version.snapshot,
      'source_metadata',v_version.source_metadata,'generated_by',v_version.generated_by,'generated_at',v_version.generated_at)
  );
end;
$$;

revoke all on function public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text) from public,anon,authenticated;
revoke all on function public.academic_performance_list_reports(uuid,text[],text[],text[],boolean) from public,anon,authenticated;
revoke all on function public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean) from public,anon,authenticated;
grant execute on function public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text) to service_role;
grant execute on function public.academic_performance_list_reports(uuid,text[],text[],text[],boolean) to service_role;
grant execute on function public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean) to service_role;
)
     or length(btrim(coalesce(p_title,''))) not between 3 and 200
     or jsonb_typeof(coalesce(p_snapshot,'{}'::jsonb))<>'object'
     or jsonb_typeof(coalesce(p_source_metadata,'{}'::jsonb))<>'object' then
    raise exception 'ACADEMIC_REPORT_PAYLOAD_INVALID';
  end if;
  v_period_ids:=array(select distinct period_id from unnest(coalesce(p_source_period_ids,array[p_period_id])) as source_periods(period_id) order by period_id);
  if cardinality(v_period_ids)<1 or p_period_id is null or not (p_period_id=any(v_period_ids)) then
    raise exception 'ACADEMIC_REPORT_PERIOD_INVALID';
  end if;
  if p_snapshot->>'report_type' is distinct from p_report_type
     or p_snapshot->>'scope_type' is distinct from p_scope_type
     or p_snapshot->>'scope_key' is distinct from p_scope_key
     or p_snapshot->>'period_id' is distinct from p_period_id::text
     or p_snapshot->>'title' is distinct from btrim(p_title)
     or jsonb_typeof(p_snapshot->'source_period_ids')<>'array' then
    raise exception 'ACADEMIC_REPORT_SNAPSHOT_SCOPE_MISMATCH';
  end if;
  select array_agg(distinct value::uuid order by value::uuid)
    into v_snapshot_period_ids
    from jsonb_array_elements_text(p_snapshot->'source_period_ids') as source_periods(value);
  if v_snapshot_period_ids is distinct from v_period_ids then
    raise exception 'ACADEMIC_REPORT_SNAPSHOT_PERIOD_MISMATCH';
  end if;
  select count(*) into v_period_count from academic_performance.academic_periods where id=any(v_period_ids);
  if v_period_count<>cardinality(v_period_ids) then raise exception 'ACADEMIC_REPORT_PERIOD_NOT_FOUND'; end if;
  if p_report_type in ('term_comparison','year_comparison') and cardinality(v_period_ids)<2 then
    raise exception 'ACADEMIC_REPORT_COMPARISON_PERIODS_REQUIRED';
  end if;
  if p_report_type in ('term_comparison','year_comparison') and cardinality(v_period_ids)<>2 then
    raise exception 'ACADEMIC_REPORT_COMPARISON_REQUIRES_TWO_PERIODS';
  end if;
  if p_report_type in ('term_comparison','year_comparison') then
    select count(distinct academic_year_id),count(distinct term_code)
      into v_comparison_year_count,v_comparison_term_count
      from academic_performance.academic_periods where id=any(v_period_ids);
    if p_report_type='term_comparison' and (v_comparison_year_count<>1 or v_comparison_term_count<>2) then
      raise exception 'ACADEMIC_TERM_COMPARISON_REQUIRES_TWO_TERMS_OF_ONE_YEAR';
    end if;
    if p_report_type='year_comparison' and (v_comparison_year_count<>2 or v_comparison_term_count<>1) then
      raise exception 'ACADEMIC_YEAR_COMPARISON_REQUIRES_SAME_TERM_ACROSS_TWO_YEARS';
    end if;
  end if;
  if p_report_type not in ('term_comparison','year_comparison','student_profile') and cardinality(v_period_ids)<>1 then
    raise exception 'ACADEMIC_REPORT_SINGLE_PERIOD_REQUIRED';
  end if;

  if not coalesce(p_is_general_admin,false) and not (
    (p_scope_type='class' and p_scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (p_scope_type='subject' and p_scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
    or (p_scope_type='student' and coalesce(p_is_general_admin,false))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;

  select coalesce(array_agg(distinct i.id),'{}'::uuid[])
    into v_import_ids
    from academic_performance.academic_imports i
    join academic_performance.academic_subjects s on s.id=i.subject_id
   where i.academic_period_id=any(v_period_ids) and i.status='approved'
     and (
       p_scope_type='school'
       or (p_scope_type='grade' and i.class_name like p_scope_key||'/%')
       or (p_scope_type='class' and i.class_name=p_scope_key)
       or (p_scope_type='subject' and s.name=p_scope_key)
       or (p_scope_type='student' and exists(
         select 1 from academic_performance.academic_results r
          where r.import_id=i.id and r.student_id=p_scope_key::bigint and r.result_status='included'
       ))
     )
     and (
       coalesce(p_is_general_admin,false)
       or (p_scope_type='class' and p_scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
       or (p_scope_type='subject' and p_scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
     )
     and (
       coalesce(p_is_general_admin,false)
       or (i.class_name||chr(31)||s.name)=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
     );

  if cardinality(v_import_ids)=0 then raise exception 'ACADEMIC_REPORT_NO_APPROVED_SOURCE'; end if;
  select coalesce(array_agg(distinct i.class_name||chr(31)||s.name),'{}'::text[])
    into v_source_pairs
    from academic_performance.academic_imports i
    join academic_performance.academic_subjects s on s.id=i.subject_id
   where i.id=any(v_import_ids);

  if p_report_id is null then
    insert into academic_performance.academic_reports(
      academic_period_id,report_type,scope_type,scope_key,title,created_by
    ) values(p_period_id,p_report_type,p_scope_type,p_scope_key,btrim(p_title),coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'))
    returning * into v_report;
  else
    select * into v_report from academic_performance.academic_reports where id=p_report_id for update;
    if not found then raise exception 'ACADEMIC_REPORT_NOT_FOUND'; end if;
    if v_report.academic_period_id<>p_period_id or v_report.report_type<>p_report_type
       or v_report.scope_type<>p_scope_type or v_report.scope_key<>p_scope_key then
      raise exception 'ACADEMIC_REPORT_VERSION_SCOPE_MISMATCH';
    end if;
    if not coalesce(p_is_general_admin,false) and not (
      (v_report.scope_type='class' and v_report.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
      or (v_report.scope_type='subject' and v_report.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
    ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
    update academic_performance.academic_reports set title=btrim(p_title) where id=p_report_id returning * into v_report;
  end if;

  select coalesce(max(version_number),0)+1 into v_version
    from academic_performance.academic_report_versions where report_id=v_report.id;
  v_metadata:=coalesce(p_source_metadata,'{}'::jsonb)||jsonb_build_object(
    'period_ids',to_jsonb(v_period_ids),'source_import_count',cardinality(v_import_ids),
    'source_import_ids',to_jsonb(v_import_ids),'source_class_subject_pairs',to_jsonb(v_source_pairs)
  );
  insert into academic_performance.academic_report_versions(
    report_id,version_number,import_ids,snapshot,source_metadata,generated_by
  ) values(
    v_report.id,v_version,v_import_ids,p_snapshot,v_metadata,
    coalesce(nullif(btrim(p_actor),''),'مستخدم مخول')
  );

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values('report_generated',coalesce(nullif(btrim(p_actor),''),'مستخدم مخول'),'academic_report',v_report.id::text,
    jsonb_build_object('report_type',p_report_type,'version',v_version,'source_import_count',cardinality(v_import_ids)));

  return jsonb_build_object('id',v_report.id,'version',v_version,'title',v_report.title,'source_import_count',cardinality(v_import_ids));
end;
$$;

create or replace function public.academic_performance_list_reports(
  p_period_id uuid,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_allowed_class_subjects text[],
  p_is_general_admin boolean
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'report_type',r.report_type,'scope_type',r.scope_type,'scope_key',r.scope_key,
    'title',r.title,'created_by',r.created_by,'created_at',r.created_at,
    'latest_version',coalesce(v.version_number,0),'generated_at',v.generated_at,
    'versions',(select coalesce(jsonb_agg(jsonb_build_object(
       'version_number',rv.version_number,'generated_at',rv.generated_at
     ) order by rv.version_number desc),'[]'::jsonb)
       from academic_performance.academic_report_versions rv where rv.report_id=r.id)
  ) order by v.generated_at desc nulls last,r.created_at desc),'[]'::jsonb)
  from academic_performance.academic_reports r
  left join lateral (
    select version_number,generated_at
      from academic_performance.academic_report_versions
     where report_id=r.id order by version_number desc limit 1
  ) v on true
  where r.academic_period_id=p_period_id
    and (
      coalesce(p_is_general_admin,false)
      or (
        ((r.scope_type='class' and r.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
         or (r.scope_type='subject' and r.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[]))))
        and not exists(
          select 1 from academic_performance.academic_report_versions archived_version
          cross join lateral jsonb_array_elements_text(coalesce(archived_version.source_metadata->'source_class_subject_pairs','[]'::jsonb)) as pairs(pair)
           where archived_version.report_id=r.id
             and not pair=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
        )
      )
    );
$$;

create or replace function public.academic_performance_get_report_snapshot(
  p_report_id uuid,
  p_version_number integer,
  p_allowed_class_names text[],
  p_allowed_subject_names text[],
  p_allowed_class_subjects text[],
  p_is_general_admin boolean
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_report academic_performance.academic_reports%rowtype;
  v_version academic_performance.academic_report_versions%rowtype;
begin
  select * into v_report from academic_performance.academic_reports where id=p_report_id;
  if not found then raise exception 'ACADEMIC_REPORT_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and not (
    (v_report.scope_type='class' and v_report.scope_key=any(coalesce(p_allowed_class_names,'{}'::text[])))
    or (v_report.scope_type='subject' and v_report.scope_key=any(coalesce(p_allowed_subject_names,'{}'::text[])))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
  if p_version_number is null then
    select * into v_version from academic_performance.academic_report_versions
     where report_id=p_report_id order by version_number desc limit 1;
  else
    select * into v_version from academic_performance.academic_report_versions
     where report_id=p_report_id and version_number=p_version_number;
  end if;
  if not found then raise exception 'ACADEMIC_REPORT_VERSION_NOT_FOUND'; end if;
  if not coalesce(p_is_general_admin,false) and exists(
    select 1 from jsonb_array_elements_text(coalesce(v_version.source_metadata->'source_class_subject_pairs','[]'::jsonb)) as pairs(pair)
     where not pair=any(coalesce(p_allowed_class_subjects,'{}'::text[]))
  ) then raise exception 'ACADEMIC_REPORT_SCOPE_FORBIDDEN'; end if;
  return jsonb_build_object(
    'report',jsonb_build_object('id',v_report.id,'academic_period_id',v_report.academic_period_id,
      'report_type',v_report.report_type,'scope_type',v_report.scope_type,'scope_key',v_report.scope_key,
      'title',v_report.title,'created_by',v_report.created_by,'created_at',v_report.created_at),
    'version',jsonb_build_object('version_number',v_version.version_number,'snapshot',v_version.snapshot,
      'source_metadata',v_version.source_metadata,'generated_by',v_version.generated_by,'generated_at',v_version.generated_at)
  );
end;
$$;

revoke all on function public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text) from public,anon,authenticated;
revoke all on function public.academic_performance_list_reports(uuid,text[],text[],text[],boolean) from public,anon,authenticated;
revoke all on function public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean) from public,anon,authenticated;
grant execute on function public.academic_performance_save_report_snapshot(uuid,uuid,uuid[],text,text,text,text,jsonb,jsonb,text[],text[],text[],boolean,text) to service_role;
grant execute on function public.academic_performance_list_reports(uuid,text[],text[],text[],boolean) to service_role;
grant execute on function public.academic_performance_get_report_snapshot(uuid,integer,text[],text[],text[],boolean) to service_role;
