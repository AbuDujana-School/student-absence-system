-- Increase the server-side insertion chunk to reduce repeated PostgREST/Log Explorer events.
-- The limit is capped at 1,000 compact rows per Edge Function RPC call.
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
  if p_import_id is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 1000 then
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


