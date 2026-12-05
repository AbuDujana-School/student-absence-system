-- Execute an already-validated duty-report batch as one PostgreSQL statement.
-- Any insert/update error aborts the function statement and rolls back every row
-- in this batch. Source fields are checked again for review updates to prevent
-- a time-of-check/time-of-use overwrite.
begin;

create or replace function public.app_upsert_duty_report_batch(p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  v_item jsonb;
  v_row jsonb;
  v_expected jsonb;
  v_operation text;
  v_affected integer;
  v_saved integer := 0;
  v_id text;
begin
  if jsonb_typeof(p_rows) is distinct from 'array'
     or jsonb_array_length(p_rows) < 1
     or jsonb_array_length(p_rows) > 100 then
    raise exception 'Invalid duty report batch size' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_rows)
  loop
    if jsonb_typeof(v_item) is distinct from 'object'
       or jsonb_typeof(v_item->'row') is distinct from 'object' then
      raise exception 'Invalid duty report batch item' using errcode = '22023';
    end if;

    v_operation := v_item->>'operation';
    v_row := v_item->'row';
    v_id := nullif(v_row->>'id', '');

    if v_id is null or length(v_id) > 200 then
      raise exception 'Invalid duty report id' using errcode = '22023';
    end if;

    if v_operation = 'insert' then
      insert into public.duty_reports (
        id, date_str, day_num, period, class_name, subject, teacher_name,
        reported_by, status, reviewed_by, reviewed_at, created_at
      ) values (
        v_id,
        v_row->>'date_str',
        nullif(v_row->>'day_num', ''),
        nullif(v_row->>'period', '')::integer,
        v_row->>'class_name',
        nullif(v_row->>'subject', ''),
        nullif(v_row->>'teacher_name', ''),
        v_row->>'reported_by',
        'pending',
        null,
        null,
        coalesce(nullif(v_row->>'created_at', '')::timestamptz, now())
      );

    elsif v_operation = 'update' then
      v_expected := v_item->'expected_source';
      if jsonb_typeof(v_expected) is distinct from 'object' then
        raise exception 'Missing expected duty report source' using errcode = '22023';
      end if;

      update public.duty_reports as d
      set status = v_row->>'status',
          reviewed_by = v_row->>'reviewed_by',
          reviewed_at = nullif(v_row->>'reviewed_at', '')::timestamptz
      where d.id = v_id
        and d.date_str is not distinct from v_expected->>'date_str'
        and d.day_num is not distinct from v_expected->>'day_num'
        and d.period is not distinct from nullif(v_expected->>'period', '')::integer
        and d.class_name is not distinct from v_expected->>'class_name'
        and coalesce(d.subject, '') = coalesce(v_expected->>'subject', '')
        and coalesce(d.teacher_name, '') = coalesce(v_expected->>'teacher_name', '')
        and d.reported_by is not distinct from v_expected->>'reported_by'
        and d.created_at is not distinct from nullif(v_expected->>'created_at', '')::timestamptz
        and d.status is not distinct from v_expected->>'status'
        and d.reviewed_by is not distinct from v_expected->>'reviewed_by'
        and d.reviewed_at is not distinct from nullif(v_expected->>'reviewed_at', '')::timestamptz;

      get diagnostics v_affected = row_count;
      if v_affected <> 1 then
        raise exception 'Duty report changed while batch was being saved' using errcode = '40001';
      end if;
    else
      raise exception 'Unsupported duty report operation' using errcode = '22023';
    end if;

    v_saved := v_saved + 1;
  end loop;

  return jsonb_build_object('ok', true, 'saved_count', v_saved);
end;
$function$;

revoke all on function public.app_upsert_duty_report_batch(jsonb) from public, anon, authenticated;
grant execute on function public.app_upsert_duty_report_batch(jsonb) to service_role;

commit;
