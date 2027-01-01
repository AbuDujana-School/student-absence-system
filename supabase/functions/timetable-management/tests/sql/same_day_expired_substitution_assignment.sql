-- Verify current-day-only expired-period creation and exact-day saved assignment editing.
DO $test$
DECLARE
  v_create_definition text;
  v_period_definition text;
  v_edit_definition text;
  v_cancel_definition text;
  v_replace_definition text;
  v_reassign_definition text;
  v_create_batch_definition text;
  v_cancel_batch_definition text;
  v_replace_batch_definition text;
BEGIN
  SELECT pg_get_functiondef('public.create_timetable_substitution(jsonb)'::regprocedure)
    INTO v_create_definition;
  IF position('v_date < (now() at time zone ''Asia/Muscat'')::date' IN v_create_definition) = 0 THEN
    RAISE EXCEPTION 'Past-date creation is not blocked for every role';
  END IF;
  IF position('timetable_substitution_period_edit_deadline(v_date,v_period) is null' IN v_create_definition) = 0 THEN
    RAISE EXCEPTION 'Unknown period timings must fail closed';
  END IF;
  IF position('v_date is distinct from (now() at time zone ''Asia/Muscat'')::date' IN v_create_definition) = 0 THEN
    RAISE EXCEPTION 'Expired-period creation must be limited to the current Muscat day';
  END IF;
  IF position('app.allow_saved_substitution_replacement' IN v_create_definition) = 0 THEN
    RAISE EXCEPTION 'The protected saved-assignment replacement path must be preserved';
  END IF;

  SELECT pg_get_functiondef('public.timetable_substitution_period_is_open(date,integer)'::regprocedure)
    INTO v_period_definition;
  IF position('now() < public.timetable_substitution_period_edit_deadline' IN v_period_definition) = 0 THEN
    RAISE EXCEPTION 'The ordinary period deadline helper must remain unchanged';
  END IF;

  SELECT pg_get_functiondef('public.timetable_substitution_assignment_editable_until_day_end(date)'::regprocedure)
    INTO v_edit_definition;
  IF position('p_assignment_date = (now() AT TIME ZONE ''Asia/Muscat'')::date' IN v_edit_definition) = 0 THEN
    RAISE EXCEPTION 'Saved edits must be restricted to the exact Muscat distribution date';
  END IF;
  IF position('p_assignment_date >=' IN v_edit_definition) > 0 THEN
    RAISE EXCEPTION 'Future-dated saved assignments must not be editable early';
  END IF;

  SELECT pg_get_functiondef('public.cancel_timetable_substitution(jsonb)'::regprocedure)
    INTO v_cancel_definition;
  SELECT pg_get_functiondef('public.replace_timetable_substitution_with_reason(jsonb)'::regprocedure)
    INTO v_replace_definition;
  SELECT pg_get_functiondef('public.reassign_timetable_substitution_absent_with_reason(jsonb)'::regprocedure)
    INTO v_reassign_definition;
  IF position('timetable_substitution_assignment_editable_until_day_end' IN v_cancel_definition) = 0
     OR position('timetable_substitution_assignment_editable_until_day_end' IN v_replace_definition) = 0
     OR position('timetable_substitution_assignment_editable_until_day_end' IN v_reassign_definition) = 0 THEN
    RAISE EXCEPTION 'Cancel, replace and reassign must all use the exact-day edit gate';
  END IF;

  SELECT pg_get_functiondef('public.create_timetable_substitution_batch_with_reason(jsonb)'::regprocedure)
    INTO v_create_batch_definition;
  SELECT pg_get_functiondef('public.cancel_timetable_substitution_batch(jsonb)'::regprocedure)
    INTO v_cancel_batch_definition;
  SELECT pg_get_functiondef('public.replace_timetable_substitution_batch_with_reason(jsonb)'::regprocedure)
    INTO v_replace_batch_definition;
  IF position('create_timetable_substitution_with_reason' IN v_create_batch_definition) = 0
     OR position('cancel_timetable_substitution(' IN v_cancel_batch_definition) = 0
     OR position('reassign_timetable_substitution_absent_with_reason' IN v_replace_batch_definition) = 0 THEN
    RAISE EXCEPTION 'Batch create, cancel and replace must delegate to the guarded single-record RPCs';
  END IF;
END;
$test$;
