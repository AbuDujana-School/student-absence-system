-- Academic import workflow: immutable sources, per-sheet versions, safe matching and atomic approval.
alter table academic_performance.academic_imports
  add column if not exists source_sha256 text,
  add column if not exists teacher_assignment_status text not null default 'pending'
    check (teacher_assignment_status in ('pending','resolved','ambiguous','historical_review','unassigned_confirmed'));

update academic_performance.academic_imports i
   set source_sha256 = s.sha256
  from academic_performance.academic_import_sources s
 where s.id = i.source_id and i.source_sha256 is null;

alter table academic_performance.academic_imports
  alter column source_sha256 set not null;

alter table academic_performance.academic_results
  add column if not exists max_score numeric(9,3),
  add column if not exists normalized_student_name text not null default '';

alter table academic_performance.academic_results
  add constraint academic_results_score_nonnegative check (score is null or score >= 0),
  add constraint academic_results_max_score_positive check (max_score is null or max_score > 0),
  add constraint academic_results_score_within_max check (score is null or max_score is null or score <= max_score);

alter table academic_performance.academic_results
  drop constraint if exists academic_results_result_status_check;
alter table academic_performance.academic_results
  add constraint academic_results_result_status_check
  check (result_status in ('included','absent','transferred','exempt','withdrawn','unknown'));

create unique index if not exists academic_imports_source_hash_subject_unique
  on academic_performance.academic_imports(
    academic_period_id, class_name, subject_id, source_sha256, sheet_name
  );

create table if not exists academic_performance.academic_student_links (
  academic_year_id uuid not null references academic_performance.academic_years(id) on delete restrict,
  class_name text not null references public.classes(name) on update cascade on delete restrict,
  normalized_source_name text not null check (length(btrim(normalized_source_name)) between 1 and 240),
  student_id bigint not null references public.students(id) on delete restrict,
  confirmed_by text not null,
  confirmed_at timestamptz not null default now(),
  primary key (academic_year_id, class_name, normalized_source_name)
);
create index if not exists academic_student_links_student_idx
  on academic_performance.academic_student_links(student_id);

alter table academic_performance.academic_student_links enable row level security;
revoke all on academic_performance.academic_student_links from public, anon, authenticated;
grant select, insert, update, delete on academic_performance.academic_student_links to service_role;

alter table academic_performance.academic_audit_events
  drop constraint if exists academic_audit_events_event_type_check;
alter table academic_performance.academic_audit_events
  add constraint academic_audit_events_event_type_check
  check (event_type in (
    'academic_year_created','academic_period_created','subject_created','access_grant_changed',
    'import_batch_created','source_uploaded','import_staged','student_match_resolved',
    'teacher_assignment_verified','grade_scale_saved','import_approved','import_superseded',
    'period_approved','report_generated','improvement_plan_created','improvement_plan_updated',
    'import_error_resolved'
  ));

create or replace function academic_performance.normalize_student_name(p_value text)
returns text
language sql
immutable
parallel safe
set search_path = pg_catalog
as $$
  -- Keep hamza and letter variants distinct for automatic matching.
  -- NFKC, diacritic/tatweel removal, and whitespace folding are safe normalization only.
  select lower(trim(regexp_replace(
    regexp_replace(normalize(coalesce(p_value, ''), NFKC), '[ًٌٍَُِّْٰـ]', '', 'g'),
    '[[:space:]]+',
    ' ',
    'g'
  )));
$$;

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

  insert into academic_performance.academic_import_batches(
    academic_period_id, class_name, expected_file_count, created_by, status
  ) values (
    p_period_id, p_class_name, p_expected_file_count, p_actor, 'draft'
  ) returning * into v_batch;

  insert into academic_performance.academic_audit_events(
    event_type, actor_name, target_type, target_id, details
  ) values (
    'import_batch_created', p_actor, 'academic_import_batch', v_batch.id::text,
    jsonb_build_object('period_id', p_period_id, 'class_name', p_class_name,
                       'expected_file_count', p_expected_file_count)
  );

  update academic_performance.academic_periods
     set status = 'importing', updated_at = now()
   where id = p_period_id and status = 'awaiting_results';

  return jsonb_build_object(
    'id', v_batch.id, 'academic_period_id', v_batch.academic_period_id,
    'class_name', v_batch.class_name, 'expected_file_count', v_batch.expected_file_count,
    'status', v_batch.status
  );
end;
$$;

create or replace function public.academic_performance_register_source(
  p_batch_id uuid,
  p_file_name text,
  p_sha256 text,
  p_file_size_bytes bigint,
  p_mime_type text,
  p_storage_path text,
  p_sheet_count integer,
  p_row_count integer,
  p_cell_count integer,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_batch academic_performance.academic_import_batches%rowtype;
  v_source academic_performance.academic_import_sources%rowtype;
begin
  if p_batch_id is null or p_file_name is null or length(btrim(p_file_name)) not between 1 and 240 or
     p_sha256 !~ '^[a-f0-9]{64}$' or p_file_size_bytes not between 1 and 26214400 or
     p_sheet_count not between 1 and 20 or p_row_count not between 0 and 20000 or
     p_cell_count not between 0 and 250000 or length(btrim(coalesce(p_actor,''))) = 0 then
    raise exception 'ACADEMIC_SOURCE_INVALID_INPUT';
  end if;

  select * into v_batch from academic_performance.academic_import_batches
   where id = p_batch_id for update;
  if not found then raise exception 'ACADEMIC_BATCH_NOT_FOUND'; end if;
  if v_batch.status in ('approved','rejected','cancelled') then raise exception 'ACADEMIC_BATCH_CLOSED'; end if;

  if exists (
    select 1 from academic_performance.academic_import_sources
     where batch_id = p_batch_id and sha256 = p_sha256
  ) then
    raise exception 'ACADEMIC_SOURCE_DUPLICATE';
  end if;

  insert into academic_performance.academic_import_sources(
    batch_id,file_name,sha256,file_size_bytes,mime_type,storage_path,sheet_count,row_count,cell_count,created_by
  ) values (
    p_batch_id,p_file_name,p_sha256,p_file_size_bytes,p_mime_type,p_storage_path,
    p_sheet_count,p_row_count,p_cell_count,p_actor
  ) returning * into v_source;

  update academic_performance.academic_import_batches
     set status = 'processing'
   where id = p_batch_id and status = 'draft';

  insert into academic_performance.academic_audit_events(
    event_type,actor_name,target_type,target_id,details
  ) values (
    'source_uploaded',p_actor,'academic_import_source',v_source.id::text,
    jsonb_build_object('batch_id',p_batch_id,'file_name',p_file_name,'sha256',p_sha256,
                       'file_size_bytes',p_file_size_bytes,'sheet_count',p_sheet_count)
  );

  return jsonb_build_object(
    'id',v_source.id,'batch_id',v_source.batch_id,'file_name',v_source.file_name,
    'sha256',v_source.sha256,'file_size_bytes',v_source.file_size_bytes,
    'sheet_count',v_source.sheet_count,'row_count',v_source.row_count,'cell_count',v_source.cell_count
  );
end;
$$;

create or replace function public.academic_performance_create_sheet_import(
  p_batch_id uuid,
  p_source_id uuid,
  p_subject_id uuid,
  p_sheet_name text,
  p_parser_version text,
  p_columns_map jsonb,
  p_grade_scale_snapshot jsonb,
  p_timetable_version_id uuid,
  p_teacher_assignment_status text,
  p_teacher_assignments jsonb,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_batch academic_performance.academic_import_batches%rowtype;
  v_source academic_performance.academic_import_sources%rowtype;
  v_subject academic_performance.academic_subjects%rowtype;
  v_import academic_performance.academic_imports%rowtype;
  v_assignment jsonb;
  v_teacher_id bigint;
  v_name text;
  v_status text;
begin
  if p_batch_id is null or p_source_id is null or p_subject_id is null or
     length(btrim(coalesce(p_sheet_name,''))) not between 1 and 120 or
     length(btrim(coalesce(p_parser_version,''))) not between 1 and 30 or
     jsonb_typeof(coalesce(p_columns_map,'{}'::jsonb)) <> 'object' or
     jsonb_typeof(coalesce(p_grade_scale_snapshot,'{}'::jsonb)) <> 'object' or
     jsonb_typeof(coalesce(p_teacher_assignments,'[]'::jsonb)) <> 'array' or
     p_teacher_assignment_status not in ('pending','resolved','ambiguous','historical_review','unassigned_confirmed') or
     length(btrim(coalesce(p_actor,''))) = 0 then
    raise exception 'ACADEMIC_IMPORT_INVALID_INPUT';
  end if;

  select * into v_batch from academic_performance.academic_import_batches
   where id = p_batch_id for update;
  if not found then raise exception 'ACADEMIC_BATCH_NOT_FOUND'; end if;
  if v_batch.status in ('approved','rejected','cancelled') then raise exception 'ACADEMIC_BATCH_CLOSED'; end if;

  select * into v_source from academic_performance.academic_import_sources
   where id = p_source_id and batch_id = p_batch_id;
  if not found then raise exception 'ACADEMIC_SOURCE_NOT_FOUND'; end if;

  select * into v_subject from academic_performance.academic_subjects
   where id = p_subject_id and is_active = true;
  if not found then raise exception 'ACADEMIC_SUBJECT_NOT_FOUND'; end if;

  if exists (
    select 1 from academic_performance.academic_imports
     where academic_period_id = v_batch.academic_period_id
       and class_name = v_batch.class_name
       and subject_id = p_subject_id
       and source_sha256 = v_source.sha256
       and sheet_name = p_sheet_name
  ) then
    raise exception 'ACADEMIC_IMPORT_DUPLICATE_SOURCE';
  end if;

  select id into v_import.supersedes_import_id
    from academic_performance.academic_imports
   where academic_period_id = v_batch.academic_period_id
     and class_name = v_batch.class_name
     and subject_id = p_subject_id
     and status in ('approved','superseded')
   order by created_at desc
   limit 1;

  insert into academic_performance.academic_imports(
    batch_id,source_id,academic_period_id,class_name,subject_id,subject_name_snapshot,
    sheet_name,source_sha256,parser_version,columns_map,grade_scale_snapshot,
    timetable_version_id,teacher_assignment_snapshot,supersedes_import_id,
    teacher_assignment_status,created_by
  ) values (
    p_batch_id,p_source_id,v_batch.academic_period_id,v_batch.class_name,p_subject_id,v_subject.name,
    p_sheet_name,v_source.sha256,p_parser_version,coalesce(p_columns_map,'{}'::jsonb),
    coalesce(p_grade_scale_snapshot,'{}'::jsonb),p_timetable_version_id,
    coalesce(p_teacher_assignments,'[]'::jsonb),v_import.supersedes_import_id,
    p_teacher_assignment_status,p_actor
  ) returning * into v_import;

  for v_assignment in select value from jsonb_array_elements(coalesce(p_teacher_assignments,'[]'::jsonb))
  loop
    v_teacher_id := nullif(v_assignment->>'teacher_id','')::bigint;
    v_name := btrim(coalesce(v_assignment->>'teacher_name_snapshot',''));
    v_status := coalesce(v_assignment->>'match_status','matched');
    if v_status not in ('matched','unmatched','ambiguous') or
       length(v_name) not between 1 and 200 or
       (v_status = 'matched' and v_teacher_id is null) or
       (v_status <> 'matched' and v_teacher_id is not null) then
      raise exception 'ACADEMIC_TEACHER_ASSIGNMENT_INVALID';
    end if;
    insert into academic_performance.academic_teacher_assignments(
      import_id,teacher_id,teacher_name_snapshot,subject_name_snapshot,class_name,timetable_version_id,match_status
    ) values (
      v_import.id,v_teacher_id,v_name,v_subject.name,v_batch.class_name,p_timetable_version_id,v_status
    );
  end loop;

  insert into academic_performance.academic_audit_events(
    event_type,actor_name,target_type,target_id,details
  ) values (
    'import_staged',p_actor,'academic_import',v_import.id::text,
    jsonb_build_object('batch_id',p_batch_id,'source_id',p_source_id,'subject_id',p_subject_id,
                       'sheet_name',p_sheet_name,'source_sha256',v_source.sha256)
  );

  return jsonb_build_object(
    'id',v_import.id,'batch_id',v_import.batch_id,'source_id',v_import.source_id,
    'academic_period_id',v_import.academic_period_id,'class_name',v_import.class_name,
    'subject_id',v_import.subject_id,'subject_name',v_import.subject_name_snapshot,
    'sheet_name',v_import.sheet_name,'status',v_import.status,
    'version_parent_id',v_import.supersedes_import_id,
    'teacher_assignment_status',v_import.teacher_assignment_status
  );
end;
$$;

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
           case when exists(
             select 1 from public.students linked
              where linked.id = l.student_id
                and academic_performance.normalize_student_name(linked.student_name) = s.normalized_name
           ) then l.student_id else null end as saved_student_id,
           coalesce(m.candidate_count,0) as candidate_count,
           coalesce(m.same_class_count,0) as same_class_count,
           coalesce(m.all_candidates,'[]'::jsonb) as candidates,
           coalesce(m.same_class_ids,'[]'::jsonb) as same_class_ids
      from source_rows s
      left join academic_performance.academic_student_links l
        on l.academic_year_id = p_academic_year_id
       and l.class_name = p_class_name
       and l.normalized_source_name = s.normalized_name
      left join lateral (
        select count(*)::integer as candidate_count,
               count(*) filter(where st.class_name = p_class_name)::integer as same_class_count,
               (
                 select coalesce(jsonb_agg(jsonb_build_object(
                   'id',x.id,'student_name',x.student_name,'class_name',x.class_name
                 ) order by x.class_name,x.student_name,x.id),'[]'::jsonb)
                   from (
                     select st2.id,st2.student_name,st2.class_name
                       from public.students st2
                      where academic_performance.normalize_student_name(st2.student_name) = s.normalized_name
                      order by (st2.class_name = p_class_name) desc,st2.class_name,st2.student_name,st2.id
                      limit 50
                   ) x
               ) as all_candidates,
               (
                 select coalesce(jsonb_agg(x.id order by x.id),'[]'::jsonb)
                   from (
                     select st3.id
                       from public.students st3
                      where st3.class_name = p_class_name
                        and academic_performance.normalize_student_name(st3.student_name) = s.normalized_name
                      order by st3.id
                      limit 50
                   ) x
               ) as same_class_ids
          from public.students st
         where academic_performance.normalize_student_name(st.student_name) = s.normalized_name
      ) m on true
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'source_name',source_name,
    'normalized_name',normalized_name,
    'match_reason',case
      when saved_student_id is not null then 'saved_manual_link'
      when candidate_count = 1 then 'unique_exact_full_name'
      when same_class_count = 1 then 'unique_exact_full_name_in_class'
      when same_class_count > 1 then 'duplicate_exact_full_name_in_class'
      when candidate_count > 1 then 'same_name_requires_historical_or_manual_review'
      else 'full_name_not_found' end,
    'student_id',case
      when saved_student_id is not null then saved_student_id
      when candidate_count = 1 then (candidates->0->>'id')::bigint
      when same_class_count = 1 then (same_class_ids->>0)::bigint
      else null end,
    'match_status',case
      when saved_student_id is not null then 'manual'
      when candidate_count = 1 or same_class_count = 1 then 'matched'
      when candidate_count > 1 then 'ambiguous'
      else 'unmatched' end,
    'candidate_ids',case
      when saved_student_id is not null then jsonb_build_array(saved_student_id)
      when candidate_count = 1 then jsonb_build_array((candidates->0->>'id')::bigint)
      when same_class_count > 0 then same_class_ids
      else coalesce((select jsonb_agg((v->>'id')::bigint) from jsonb_array_elements(candidates) v),'[]'::jsonb)
    end,
    'candidates',candidates
  ) order by source_ordinal), '[]'::jsonb)
  from mapped;
$$;

create or replace function public.academic_performance_append_result_chunk(
  p_import_id uuid,
  p_rows jsonb
)
returns integer
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_import academic_performance.academic_imports%rowtype;
  v_row jsonb;
  v_result_id uuid;
  v_candidate jsonb;
  v_rank integer;
  v_inserted integer := 0;
  v_student_id bigint;
  v_match_status text;
  v_result_status text;
begin
  if p_import_id is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 200 then
    raise exception 'ACADEMIC_RESULT_CHUNK_INVALID';
  end if;
  select * into v_import from academic_performance.academic_imports
   where id = p_import_id for update;
  if not found then raise exception 'ACADEMIC_IMPORT_NOT_FOUND'; end if;
  if v_import.status <> 'staged' then raise exception 'ACADEMIC_IMPORT_CLOSED'; end if;

  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    v_student_id := nullif(v_row->>'student_id','')::bigint;
    v_match_status := coalesce(v_row->>'match_status','unmatched');
    v_result_status := coalesce(v_row->>'result_status','unknown');
    if v_match_status not in ('pending','matched','ambiguous','unmatched','manual') or
       v_result_status not in ('included','absent','transferred','exempt','withdrawn','unknown') or
       (v_match_status in ('matched','manual') and v_student_id is null) or
       (v_match_status in ('pending','ambiguous','unmatched') and v_student_id is not null) then
      raise exception 'ACADEMIC_RESULT_ROW_INVALID';
    end if;

    insert into academic_performance.academic_results(
      import_id,student_id,source_row_number,student_name_snapshot,student_class_name_snapshot,
      normalized_student_name,score,max_score,grade_label_snapshot,student_status_snapshot,
      result_status,match_status,source_values
    ) values (
      p_import_id,v_student_id,(v_row->>'source_row_number')::integer,
      btrim(coalesce(v_row->>'student_name_snapshot','')),v_import.class_name,
      coalesce(v_row->>'normalized_student_name',''),
      nullif(v_row->>'score','')::numeric,nullif(v_row->>'max_score','')::numeric,
      nullif(btrim(coalesce(v_row->>'grade_label_snapshot','')),''),
      nullif(btrim(coalesce(v_row->>'student_status_snapshot','')),''),
      v_result_status,v_match_status,
      case when jsonb_typeof(v_row->'source_values') = 'object' then v_row->'source_values' else '{}'::jsonb end
    ) returning id into v_result_id;

    if jsonb_typeof(v_row->'candidate_ids') = 'array' then
      v_rank := 0;
      for v_candidate in select value from jsonb_array_elements(v_row->'candidate_ids')
      loop
        v_rank := v_rank + 1;
        if v_rank > 50 then exit; end if;
        insert into academic_performance.academic_result_match_candidates(
          result_id,student_id,match_reason,candidate_rank
        ) values (v_result_id,(v_candidate#>>'{}')::bigint,'exact_normalized_full_name',v_rank)
        on conflict (result_id,student_id) do nothing;
      end loop;
    end if;
    v_inserted := v_inserted + 1;
  end loop;
  return v_inserted;
end;
$$;

create or replace function public.academic_performance_finalize_import(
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
  v_row_count integer;
  v_matched integer;
  v_ambiguous integer;
  v_unmatched integer;
  v_duplicates integer;
begin
  if p_import_id is null or length(btrim(coalesce(p_actor,''))) = 0 then
    raise exception 'ACADEMIC_IMPORT_INVALID_INPUT';
  end if;
  select * into v_import from academic_performance.academic_imports
   where id = p_import_id for update;
  if not found then raise exception 'ACADEMIC_IMPORT_NOT_FOUND'; end if;
  if v_import.status <> 'staged' then raise exception 'ACADEMIC_IMPORT_NOT_STAGED'; end if;

  select count(*),
         count(*) filter (where match_status in ('matched','manual')),
         count(*) filter (where match_status = 'ambiguous'),
         count(*) filter (where match_status in ('pending','unmatched'))
    into v_row_count,v_matched,v_ambiguous,v_unmatched
    from academic_performance.academic_results
   where import_id = p_import_id;

  if v_row_count = 0 then raise exception 'ACADEMIC_IMPORT_EMPTY'; end if;

  select count(*) into v_duplicates from (
    select student_id from academic_performance.academic_results
     where import_id = p_import_id and student_id is not null
     group by student_id having count(*) > 1
  ) duplicates;

  insert into academic_performance.academic_import_errors(import_id,source_row_number,error_code,severity,details)
  select p_import_id,min(source_row_number),'duplicate_student_in_sheet','blocking',
         jsonb_build_object('student_id',student_id,'source_rows',jsonb_agg(source_row_number order by source_row_number))
    from academic_performance.academic_results
   where import_id = p_import_id and student_id is not null
   group by student_id having count(*) > 1;

  update academic_performance.academic_imports
     set row_count = v_row_count,matched_count = v_matched,
         ambiguous_count = v_ambiguous,unmatched_count = v_unmatched,
         status = 'review'
   where id = p_import_id;

  update academic_performance.academic_import_batches b
     set status = case
       when (select count(*) from academic_performance.academic_import_sources s where s.batch_id = b.id) < b.expected_file_count
         then 'partially_failed'
       else 'review' end,
         completed_at = case
           when (select count(*) from academic_performance.academic_import_sources s where s.batch_id = b.id) >= b.expected_file_count
           then now() else completed_at end
   where b.id = v_import.batch_id;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values ('import_staged',p_actor,'academic_import',p_import_id::text,
          jsonb_build_object('rows',v_row_count,'matched',v_matched,'ambiguous',v_ambiguous,
                             'unmatched',v_unmatched,'duplicate_students',v_duplicates));

  return jsonb_build_object(
    'import_id',p_import_id,'row_count',v_row_count,'matched_count',v_matched,
    'ambiguous_count',v_ambiguous,'unmatched_count',v_unmatched,'duplicate_students',v_duplicates,
    'teacher_assignment_status',v_import.teacher_assignment_status
  );
end;
$$;

create or replace function public.academic_performance_resolve_result_match(
  p_result_id uuid,
  p_student_id bigint,
  p_actor text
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
begin
  if p_result_id is null or p_student_id is null or length(btrim(coalesce(p_actor,''))) = 0 then
    raise exception 'ACADEMIC_MATCH_INVALID_INPUT';
  end if;
  select * into v_result from academic_performance.academic_results where id = p_result_id for update;
  if not found then raise exception 'ACADEMIC_RESULT_NOT_FOUND'; end if;
  select * into v_import from academic_performance.academic_imports where id = v_result.import_id;
  if v_import.status <> 'review' then raise exception 'ACADEMIC_IMPORT_NOT_REVIEWABLE'; end if;

  select * into v_student from public.students where id = p_student_id;
  if not found then raise exception 'ACADEMIC_STUDENT_NOT_FOUND'; end if;
  v_normalized := coalesce(nullif(v_result.normalized_student_name,''),academic_performance.normalize_student_name(v_result.student_name_snapshot));
  if academic_performance.normalize_student_name(v_student.student_name) <> v_normalized then
    raise exception 'ACADEMIC_STUDENT_FULL_NAME_MISMATCH';
  end if;
  if v_student.class_name <> v_import.class_name and not exists(
    select 1 from academic_performance.academic_result_match_candidates
     where result_id = p_result_id and student_id = p_student_id
  ) then raise exception 'ACADEMIC_STUDENT_OUTSIDE_MATCH_CANDIDATES'; end if;

  update academic_performance.academic_results
     set student_id = p_student_id,match_status = 'manual',updated_at = now()
   where id = p_result_id;

  select y.id into v_year_id
    from academic_performance.academic_periods p
    join academic_performance.academic_years y on y.id = p.academic_year_id
   where p.id = v_import.academic_period_id;

  insert into academic_performance.academic_student_links(
    academic_year_id,class_name,normalized_source_name,student_id,confirmed_by,confirmed_at
  ) values (
    v_year_id,v_import.class_name,v_normalized,p_student_id,p_actor,now()
  )
  on conflict (academic_year_id,class_name,normalized_source_name) do update
    set student_id = excluded.student_id,confirmed_by = excluded.confirmed_by,confirmed_at = excluded.confirmed_at;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values ('student_match_resolved',p_actor,'academic_result',p_result_id::text,
          jsonb_build_object('student_id',p_student_id,'import_id',v_import.id,'class_name',v_import.class_name));

  return jsonb_build_object('result_id',p_result_id,'student_id',p_student_id,
                            'student_name',v_student.student_name,'class_name',v_student.class_name);
end;
$$;

create or replace function public.academic_performance_verify_teacher_assignments(
  p_import_id uuid,
  p_assignments jsonb,
  p_confirm_unassigned boolean,
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_import academic_performance.academic_imports%rowtype;
  v_item jsonb;
  v_teacher_id bigint;
  v_teacher_name text;
  v_count integer := 0;
begin
  if p_import_id is null or length(btrim(coalesce(p_actor,''))) = 0 or
     jsonb_typeof(coalesce(p_assignments,'[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_assignments,'[]'::jsonb)) > 10 then
    raise exception 'ACADEMIC_TEACHER_ASSIGNMENT_INVALID_INPUT';
  end if;
  select * into v_import from academic_performance.academic_imports where id = p_import_id for update;
  if not found or v_import.status <> 'review' then raise exception 'ACADEMIC_IMPORT_NOT_REVIEWABLE'; end if;

  delete from academic_performance.academic_teacher_assignments where import_id = p_import_id;

  if p_confirm_unassigned then
    if jsonb_array_length(coalesce(p_assignments,'[]'::jsonb)) > 0 then
      raise exception 'ACADEMIC_UNASSIGNED_MUST_NOT_INCLUDE_TEACHERS';
    end if;
    update academic_performance.academic_imports
       set teacher_assignment_status = 'unassigned_confirmed'
     where id = p_import_id;
  else
    if jsonb_array_length(coalesce(p_assignments,'[]'::jsonb)) = 0 then
      raise exception 'ACADEMIC_TEACHER_ASSIGNMENT_REQUIRED';
    end if;
    for v_item in select value from jsonb_array_elements(p_assignments)
    loop
      v_teacher_id := nullif(v_item->>'teacher_id','')::bigint;
      if v_teacher_id is null then raise exception 'ACADEMIC_TEACHER_ID_REQUIRED'; end if;
      select name into v_teacher_name from public.teachers where id = v_teacher_id and role = 'teacher';
      if not found then raise exception 'ACADEMIC_TEACHER_NOT_FOUND'; end if;
      insert into academic_performance.academic_teacher_assignments(
        import_id,teacher_id,teacher_name_snapshot,subject_name_snapshot,class_name,
        timetable_version_id,match_status
      ) values (
        p_import_id,v_teacher_id,v_teacher_name,v_import.subject_name_snapshot,v_import.class_name,
        v_import.timetable_version_id,'matched'
      );
      v_count := v_count + 1;
    end loop;
    update academic_performance.academic_imports
       set teacher_assignment_status = 'resolved',
           teacher_assignment_snapshot = coalesce(p_assignments,'[]'::jsonb)
     where id = p_import_id;
  end if;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values ('teacher_assignment_verified',p_actor,'academic_import',p_import_id::text,
          jsonb_build_object('confirmed_unassigned',p_confirm_unassigned,'teacher_count',v_count));

  return jsonb_build_object('import_id',p_import_id,'teacher_assignment_status',
    case when p_confirm_unassigned then 'unassigned_confirmed' else 'resolved' end,
    'teacher_count',v_count);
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

create or replace function public.academic_performance_list_imports(p_period_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',i.id,'batch_id',i.batch_id,'source_id',i.source_id,'academic_period_id',i.academic_period_id,
    'class_name',i.class_name,'subject_id',i.subject_id,'subject_name',i.subject_name_snapshot,
    'sheet_name',i.sheet_name,'file_name',s.file_name,'source_sha256',i.source_sha256,
    'status',i.status,'version_parent_id',i.supersedes_import_id,'row_count',i.row_count,
    'matched_count',i.matched_count,'ambiguous_count',i.ambiguous_count,'unmatched_count',i.unmatched_count,
    'teacher_assignment_status',i.teacher_assignment_status,'created_by',i.created_by,'created_at',i.created_at,
    'approved_by',i.approved_by,'approved_at',i.approved_at
  ) order by i.created_at desc,i.subject_name_snapshot)
  ,'[]'::jsonb)
  from academic_performance.academic_imports i
  join academic_performance.academic_import_sources s on s.id = i.source_id
  where i.academic_period_id = p_period_id;
$$;

create or replace function public.academic_performance_get_import_review_rows(
  p_import_id uuid,
  p_offset integer default 0,
  p_limit integer default 100
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with selected as (
    select r.*
      from academic_performance.academic_results r
     where r.import_id = p_import_id
     order by r.source_row_number
     offset greatest(0,least(coalesce(p_offset,0),20000))
     limit greatest(1,least(coalesce(p_limit,100),200))
  ),
  total as (
    select count(*)::integer as total_count
      from academic_performance.academic_results
     where import_id = p_import_id
  )
  select jsonb_build_object(
    'rows',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',r.id,'source_row_number',r.source_row_number,'student_name_snapshot',r.student_name_snapshot,
        'normalized_student_name',r.normalized_student_name,'student_id',r.student_id,
        'student_class_name_snapshot',r.student_class_name_snapshot,
        'score',r.score,'max_score',r.max_score,'grade_label_snapshot',r.grade_label_snapshot,
        'student_status_snapshot',r.student_status_snapshot,'result_status',r.result_status,
        'match_status',r.match_status,'source_values',r.source_values,
        'candidate_ids',coalesce((
          select jsonb_agg(jsonb_build_object('id',c.student_id,'student_name',st.student_name,'class_name',st.class_name)
                           order by c.candidate_rank,c.student_id)
            from academic_performance.academic_result_match_candidates c
            join public.students st on st.id = c.student_id
           where c.result_id = r.id
        ),'[]'::jsonb)
      ) order by r.source_row_number)
        from selected r
    ),'[]'::jsonb),
    'total_count',(select total_count from total),
    'next_offset',case
      when greatest(0,least(coalesce(p_offset,0),20000))+greatest(1,least(coalesce(p_limit,100),200))
           < (select total_count from total)
      then greatest(0,least(coalesce(p_offset,0),20000))+greatest(1,least(coalesce(p_limit,100),200))
      else null end
  );
$$;

create or replace function public.academic_performance_get_import_analytics(p_import_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with import_row as (
    select i.id,i.grade_scale_snapshot
      from academic_performance.academic_imports i
     where i.id = p_import_id
  ),
  settings as (
    select coalesce(grade_scale_snapshot,'{}'::jsonb) snapshot from import_row
  ),
  base as (
    select r.*,
      case when r.score is null then null
           when r.max_score is not null and r.max_score > 0 then (r.score / r.max_score) * 100
           else r.score end as normalized_score
      from academic_performance.academic_results r
     where r.import_id = p_import_id
  ),
  classified as (
    select b.*,
      coalesce(nullif(b.grade_label_snapshot,''),(
        select g->>'label'
          from jsonb_array_elements(coalesce((select snapshot->'grade_definitions' from settings),'[]'::jsonb)) g
         where b.normalized_score is not null
           and b.normalized_score >= coalesce(nullif(g->>'min','')::numeric,0)
           and b.normalized_score <= coalesce(nullif(g->>'max','')::numeric,999999)
         order by coalesce(nullif(g->>'min','')::numeric,0) desc
         limit 1
      ),'غير مصنف') as computed_grade
      from base b
  ),
  unique_students as (
    select *,row_number() over(partition by student_id order by source_row_number) as student_rank
      from classified
     where result_status='included' and score is not null and student_id is not null
  ),
  eligible as (
    select * from unique_students where student_rank=1
  ),
  score_stats as (
    select count(*)::integer as included_count,
      avg(normalized_score) as average,
      percentile_cont(0.5) within group(order by normalized_score) as median,
      max(normalized_score) as highest,min(normalized_score) as lowest,
      count(*) filter(where normalized_score >= nullif((select snapshot->>'pass_mark' from settings),'')::numeric)::integer as passed,
      count(*) filter(where normalized_score < nullif((select snapshot->>'pass_mark' from settings),'')::numeric)::integer as failed,
      count(*) filter(where nullif((select snapshot->>'pass_mark' from settings),'') is not null)::integer as classified_count
      from eligible
  ),
  grade_counts as (
    select coalesce(jsonb_object_agg(computed_grade,cnt),'{}'::jsonb) as counts
      from (select computed_grade,count(*)::integer as cnt from eligible group by computed_grade) x
  ),
  all_counts as (
    select count(*)::integer as total_rows,
      count(*) filter(where result_status='absent')::integer as absent_count,
      count(*) filter(where result_status in ('transferred','exempt','withdrawn','unknown'))::integer as excluded_count,
      count(*) filter(where score is null and result_status='included')::integer as blank_score_count,
      count(*) filter(where match_status not in ('matched','manual') or student_id is null)::integer as unresolved_count,
      (select count(*)::integer from (
        select student_id from academic_performance.academic_results
         where import_id=p_import_id and student_id is not null group by student_id having count(*)>1
      ) d) as duplicate_students
      from academic_performance.academic_results where import_id=p_import_id
  )
  select jsonb_build_object(
    'total_rows',a.total_rows,'included_students',s.included_count,
    'passed',s.passed,'failed',s.failed,'classified',s.classified_count,
    'pass_rate',case when s.classified_count>0 then round((s.passed::numeric/s.classified_count)*100,2) else null end,
    'average',s.average,'median',s.median,'highest',s.highest,'lowest',s.lowest,
    'grade_counts',g.counts,'absent',a.absent_count,'excluded',a.excluded_count,
    'blank_scores',a.blank_score_count,'unresolved',a.unresolved_count,
    'duplicate_students',a.duplicate_students,
    'grade_scale_configured',nullif((select snapshot->>'pass_mark' from settings),'') is not null
  )
  from all_counts a cross join score_stats s cross join grade_counts g;
$$;

create or replace function public.academic_performance_get_grade_students(
  p_import_id uuid,
  p_grade_label text,
  p_offset integer default 0,
  p_limit integer default 200
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with imp as (
    select id,grade_scale_snapshot
      from academic_performance.academic_imports
     where id=p_import_id and status in ('approved','superseded')
  ),
  base as (
    select r.*,
      case when r.score is null then null
           when r.max_score is not null and r.max_score > 0 then (r.score/r.max_score)*100
           else r.score end as normalized_score,
      coalesce(nullif(r.grade_label_snapshot,''),(
        select g->>'label'
          from jsonb_array_elements(coalesce(imp.grade_scale_snapshot->'grade_definitions','[]'::jsonb)) g
         where r.score is not null
           and (case when r.max_score>0 then (r.score/r.max_score)*100 else r.score end) >= coalesce(nullif(g->>'min','')::numeric,0)
           and (case when r.max_score>0 then (r.score/r.max_score)*100 else r.score end) <= coalesce(nullif(g->>'max','')::numeric,999999)
         order by coalesce(nullif(g->>'min','')::numeric,0) desc
         limit 1
      ),'غير مصنف') as computed_grade
      from imp join academic_performance.academic_results r on r.import_id=imp.id
     where r.result_status='included' and r.student_id is not null
  ),
  numbered as (
    select *,row_number() over(partition by student_id order by source_row_number) as student_rank
      from base
  ),
  matched as (
    select * from numbered where student_rank=1 and computed_grade=p_grade_label
  ),
  page as (
    select * from matched
     order by student_name_snapshot,source_row_number
     offset greatest(0,least(coalesce(p_offset,0),100000))
     limit greatest(1,least(coalesce(p_limit,200),500))
  ),
  totals as (
    select count(*)::integer as total_count from matched
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(jsonb_build_object(
      'student_id',student_id,'student_name',student_name_snapshot,
      'class_name',student_class_name_snapshot,'score',score,'max_score',max_score,
      'grade_label',computed_grade,'source_row_number',source_row_number
    ) order by student_name_snapshot,source_row_number) from page),'[]'::jsonb),
    'total_count',(select total_count from totals),
    'next_offset',case
      when greatest(0,least(coalesce(p_offset,0),100000))+greatest(1,least(coalesce(p_limit,200),500)) < (select total_count from totals)
      then greatest(0,least(coalesce(p_offset,0),100000))+greatest(1,least(coalesce(p_limit,200),500))
      else null end
  );
$$;

create or replace function public.academic_performance_search_students(
  p_class_name text,
  p_query text,
  p_limit integer default 30
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'student_name',s.student_name,'class_name',s.class_name
  ) order by (s.class_name = p_class_name) desc,s.student_name,s.id),'[]'::jsonb)
  from (
    select id,student_name,class_name
      from public.students
     where length(btrim(coalesce(p_query,''))) >= 2
       and (
         (class_name = p_class_name and student_name ilike '%'||replace(replace(p_query,'%','\\%'),'_','\\_')||'%')
         or academic_performance.normalize_student_name(student_name) = academic_performance.normalize_student_name(p_query)
       )
     order by (class_name = p_class_name) desc,student_name,id
     limit greatest(1,least(coalesce(p_limit,30),50))
  ) s;
$$;

create or replace function public.academic_performance_save_grade_scale(
  p_period_id uuid,
  p_stage_label text,
  p_class_name text,
  p_subject_id uuid,
  p_pass_mark numeric,
  p_grade_definitions jsonb,
  p_excluded_statuses text[],
  p_actor text
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_version integer;
  v_scale academic_performance.academic_grade_scales%rowtype;
  v_def jsonb;
  v_min numeric;
  v_max numeric;
  v_previous_min numeric := null;
  v_count integer := 0;
begin
  if p_period_id is null or length(btrim(coalesce(p_stage_label,''))) = 0 or
     jsonb_typeof(coalesce(p_grade_definitions,'[]'::jsonb)) <> 'array' or
     jsonb_array_length(coalesce(p_grade_definitions,'[]'::jsonb)) not between 1 and 12 or
     p_pass_mark is null or p_pass_mark < 0 or length(btrim(coalesce(p_actor,''))) = 0 then
    raise exception 'ACADEMIC_GRADE_SCALE_INVALID';
  end if;

  for v_def in select value from jsonb_array_elements(p_grade_definitions)
  loop
    v_count := v_count + 1;
    v_min := nullif(v_def->>'min','')::numeric;
    v_max := nullif(v_def->>'max','')::numeric;
    if length(btrim(coalesce(v_def->>'label',''))) = 0 or v_min is null or v_min < 0 or
       (v_max is not null and v_max < v_min) then
      raise exception 'ACADEMIC_GRADE_BAND_INVALID';
    end if;
    if v_previous_min is not null and (v_min >= v_previous_min or v_max is null or v_max >= v_previous_min) then
      raise exception 'ACADEMIC_GRADE_BANDS_OVERLAP_OR_UNSORTED';
    end if;
    v_previous_min := v_min;
  end loop;

  update academic_performance.academic_grade_scales
     set is_active = false
   where academic_period_id = p_period_id
     and stage_label = p_stage_label
     and coalesce(class_name,'') = coalesce(p_class_name,'')
     and coalesce(subject_id,'00000000-0000-0000-0000-000000000000'::uuid) =
         coalesce(p_subject_id,'00000000-0000-0000-0000-000000000000'::uuid)
     and is_active = true;

  select coalesce(max(version),0)+1 into v_version
    from academic_performance.academic_grade_scales
   where academic_period_id = p_period_id and stage_label = p_stage_label
     and coalesce(class_name,'') = coalesce(p_class_name,'')
     and coalesce(subject_id,'00000000-0000-0000-0000-000000000000'::uuid) =
         coalesce(p_subject_id,'00000000-0000-0000-0000-000000000000'::uuid);

  insert into academic_performance.academic_grade_scales(
    academic_period_id,stage_label,class_name,subject_id,pass_mark,grade_definitions,
    excluded_statuses,version,is_active,configured_by
  ) values (
    p_period_id,p_stage_label,p_class_name,p_subject_id,p_pass_mark,p_grade_definitions,
    coalesce(p_excluded_statuses,'{}'),v_version,true,p_actor
  ) returning * into v_scale;

  insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
  values ('grade_scale_saved',p_actor,'academic_grade_scale',v_scale.id::text,
          jsonb_build_object('period_id',p_period_id,'stage_label',p_stage_label,
                             'class_name',p_class_name,'subject_id',p_subject_id,'version',v_version));
  return jsonb_build_object('id',v_scale.id,'version',v_scale.version,'pass_mark',v_scale.pass_mark,
                            'grade_definitions',v_scale.grade_definitions,'is_active',v_scale.is_active);
end;
$$;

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
     and (g.class_name is null or g.class_name = p_class_name)
     and (g.subject_id is null or g.subject_id = p_subject_id)
   order by (g.subject_id = p_subject_id) desc,(g.class_name = p_class_name) desc,g.version desc
   limit 1;
$$;

revoke all on function public.academic_performance_create_import_batch(uuid,text,integer,text) from public,anon,authenticated;
revoke all on function public.academic_performance_register_source(uuid,text,text,bigint,text,text,integer,integer,integer,text) from public,anon,authenticated;
revoke all on function public.academic_performance_create_sheet_import(uuid,uuid,uuid,text,text,jsonb,jsonb,uuid,text,jsonb,text) from public,anon,authenticated;
revoke all on function public.academic_performance_match_student_names(uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.academic_performance_append_result_chunk(uuid,jsonb) from public,anon,authenticated;
revoke all on function public.academic_performance_finalize_import(uuid,text) from public,anon,authenticated;
revoke all on function public.academic_performance_resolve_result_match(uuid,bigint,text) from public,anon,authenticated;
revoke all on function public.academic_performance_verify_teacher_assignments(uuid,jsonb,boolean,text) from public,anon,authenticated;
revoke all on function public.academic_performance_approve_import(uuid,text) from public,anon,authenticated;
revoke all on function public.academic_performance_list_imports(uuid) from public,anon,authenticated;
revoke all on function public.academic_performance_get_import_review_rows(uuid,integer,integer) from public,anon,authenticated;
revoke all on function public.academic_performance_get_import_analytics(uuid) from public,anon,authenticated;
revoke all on function public.academic_performance_get_grade_students(uuid,text,integer,integer) from public,anon,authenticated;
revoke all on function public.academic_performance_search_students(text,text,integer) from public,anon,authenticated;
revoke all on function public.academic_performance_save_grade_scale(uuid,text,text,uuid,numeric,jsonb,text[],text) from public,anon,authenticated;
revoke all on function public.academic_performance_get_grade_scale(uuid,text,text,uuid) from public,anon,authenticated;

grant execute on function public.academic_performance_create_import_batch(uuid,text,integer,text) to service_role;
grant execute on function public.academic_performance_register_source(uuid,text,text,bigint,text,text,integer,integer,integer,text) to service_role;
grant execute on function public.academic_performance_create_sheet_import(uuid,uuid,uuid,text,text,jsonb,jsonb,uuid,text,jsonb,text) to service_role;
grant execute on function public.academic_performance_match_student_names(uuid,text,jsonb) to service_role;
grant execute on function public.academic_performance_append_result_chunk(uuid,jsonb) to service_role;
grant execute on function public.academic_performance_finalize_import(uuid,text) to service_role;
grant execute on function public.academic_performance_resolve_result_match(uuid,bigint,text) to service_role;
grant execute on function public.academic_performance_verify_teacher_assignments(uuid,jsonb,boolean,text) to service_role;
grant execute on function public.academic_performance_approve_import(uuid,text) to service_role;
grant execute on function public.academic_performance_list_imports(uuid) to service_role;
grant execute on function public.academic_performance_get_import_review_rows(uuid,integer,integer) to service_role;
grant execute on function public.academic_performance_get_import_analytics(uuid) to service_role;
grant execute on function public.academic_performance_get_grade_students(uuid,text,integer,integer) to service_role;
grant execute on function public.academic_performance_search_students(text,text,integer) to service_role;
grant execute on function public.academic_performance_save_grade_scale(uuid,text,text,uuid,numeric,jsonb,text[],text) to service_role;
grant execute on function public.academic_performance_get_grade_scale(uuid,text,text,uuid) to service_role;

comment on function public.academic_performance_create_import_batch(uuid,text,integer,text) is 'Service-role-only creation of an academic import batch after verified Edge Function authorization.';
comment on function public.academic_performance_match_student_names(uuid,text,jsonb) is 'Exact full-name matching within a stored class key, with manual year-scoped links and ambiguity candidates.';
comment on function public.academic_performance_approve_import(uuid,text) is 'Atomically approves a reviewed subject import and supersedes the previous approved version for the same period, class and subject.';
