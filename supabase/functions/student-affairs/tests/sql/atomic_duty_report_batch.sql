begin;

do $$
begin
  if has_function_privilege('anon', 'public.app_upsert_duty_report_batch(jsonb)', 'EXECUTE') then
    raise exception 'anon must not execute the duty-report batch writer';
  end if;
  if has_function_privilege('authenticated', 'public.app_upsert_duty_report_batch(jsonb)', 'EXECUTE') then
    raise exception 'authenticated must not execute the duty-report batch writer';
  end if;
  if not has_function_privilege('service_role', 'public.app_upsert_duty_report_batch(jsonb)', 'EXECUTE') then
    raise exception 'service_role must execute the duty-report batch writer';
  end if;
  -- Direct browser table access is checked by the later staged-cutover
  -- test (private_teacher_settings_duty.sql). This earlier test validates
  -- only that the atomic writer is executable by service_role, before the
  -- production rollout revokes legacy browser INSERT/UPDATE grants.
end $$;

insert into public.duty_reports (
  id, date_str, day_num, period, class_name, subject, teacher_name,
  reported_by, status, reviewed_by, reviewed_at, created_at
) values (
  'seed-review', '2026-12-04', '5', 2, '9/1', 'رياضيات', 'Teacher B',
  'Teacher A', 'pending', null, null, '2026-12-04T08:00:00Z'
);

set local role service_role;

do $$
declare
  v_result jsonb;
  v_count integer;
  v_status text;
  v_reviewed_by text;
begin
  v_result := public.app_upsert_duty_report_batch(
    '[
      {
        "operation":"insert",
        "row":{
          "id":"batch-new-1","date_str":"2026-12-04","day_num":5,"period":3,
          "class_name":"9/1","subject":"علوم","teacher_name":"Teacher C",
          "reported_by":"Teacher A","status":"pending",
          "reviewed_by":null,"reviewed_at":null,"created_at":"2026-12-04T08:05:00Z"
        }
      },
      {
        "operation":"update",
        "expected_source":{
          "date_str":"2026-12-04","day_num":"5","period":2,
          "class_name":"9/1","subject":"رياضيات","teacher_name":"Teacher B",
          "reported_by":"Teacher A","created_at":"2026-12-04T08:00:00Z",
          "status":"pending","reviewed_by":null,"reviewed_at":null
        },
        "row":{
          "id":"seed-review","status":"absence",
          "reviewed_by":"Manager A","reviewed_at":"2026-12-04T09:00:00Z"
        }
      }
    ]'::jsonb
  );
  if v_result->>'ok' <> 'true' or (v_result->>'saved_count')::integer <> 2 then
    raise exception 'Mixed batch did not report two saved rows: %', v_result;
  end if;

  select count(*) into v_count from public.duty_reports where id in ('batch-new-1','seed-review');
  if v_count <> 2 then raise exception 'Mixed batch rows missing'; end if;

  select status, reviewed_by into v_status, v_reviewed_by
    from public.duty_reports where id='seed-review';
  if v_status <> 'absence' or v_reviewed_by <> 'Manager A' then
    raise exception 'Review update was not applied';
  end if;
end $$;

-- A failure on a later item must roll back an earlier insert in the same batch.
do $$
declare
  v_failed boolean := false;
begin
  begin
    perform public.app_upsert_duty_report_batch(
      '[
        {
          "operation":"insert",
          "row":{
            "id":"must-rollback","date_str":"2026-12-04","day_num":5,"period":4,
            "class_name":"9/1","subject":"لغة عربية","teacher_name":"Teacher D",
            "reported_by":"Teacher A","status":"pending","reviewed_by":null,
            "reviewed_at":null,"created_at":"2026-12-04T09:05:00Z"
          }
        },
        {
          "operation":"update",
          "expected_source":{
            "date_str":"2026-12-04","day_num":"5","period":2,
            "class_name":"9/1","subject":"رياضيات","teacher_name":"Teacher B",
            "reported_by":"Teacher A","created_at":"2026-12-04T08:00:00Z",
            "status":"absence","reviewed_by":"Manager A","reviewed_at":"2026-12-04T09:00:00Z"
          },
          "row":{
            "id":"missing-row","status":"absence",
            "reviewed_by":"Manager A","reviewed_at":"2026-12-04T09:10:00Z"
          }
        }
      ]'::jsonb
    );
  exception when serialization_failure then
    v_failed := true;
  end;

  if not v_failed then raise exception 'Expected stale review update to abort the batch'; end if;
  if exists (select 1 from public.duty_reports where id='must-rollback') then
    raise exception 'Earlier insert survived a failed batch';
  end if;
end $$;

-- A source-field race is also rejected and rolls back the entire statement.
do $$
declare
  v_failed boolean := false;
begin
  begin
    perform public.app_upsert_duty_report_batch(
      '[
        {
          "operation":"update",
          "expected_source":{
            "date_str":"2026-12-04","day_num":"5","period":2,
            "class_name":"WRONG-CLASS","subject":"رياضيات","teacher_name":"Teacher B",
            "reported_by":"Teacher A","created_at":"2026-12-04T08:00:00Z",
            "status":"absence","reviewed_by":"Manager A","reviewed_at":"2026-12-04T09:00:00Z"
          },
          "row":{
            "id":"seed-review","status":"late",
            "reviewed_by":"Manager A","reviewed_at":"2026-12-04T09:15:00Z"
          }
        }
      ]'::jsonb
    );
  exception when serialization_failure then
    v_failed := true;
  end;
  if not v_failed then raise exception 'Expected source mismatch to abort the review update'; end if;
end $$;

-- A second reviewer that read the old pending state must not overwrite the first review.
do $stale_review$
declare
  v_failed boolean := false;
  v_status text;
begin
  begin
    perform public.app_upsert_duty_report_batch(
      '[
        {
          "operation":"update",
          "expected_source":{
            "date_str":"2026-12-04","day_num":"5","period":2,
            "class_name":"9/1","subject":"رياضيات","teacher_name":"Teacher B",
            "reported_by":"Teacher A","created_at":"2026-12-04T08:00:00Z",
            "status":"pending","reviewed_by":null,"reviewed_at":null
          },
          "row":{
            "id":"seed-review","status":"late",
            "reviewed_by":"Manager B","reviewed_at":"2026-12-04T09:30:00Z"
          }
        }
      ]'::jsonb
    );
  exception when serialization_failure then
    v_failed := true;
  end;
  if not v_failed then raise exception 'A stale reviewer overwrote a newer review'; end if;
  select status into v_status from public.duty_reports where id='seed-review';
  if v_status <> 'absence' then raise exception 'The original review was overwritten'; end if;
end $stale_review$;

reset role;
rollback;
