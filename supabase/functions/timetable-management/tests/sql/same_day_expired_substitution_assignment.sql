-- Verify the production creation RPC uses a strict current-Muscat-day exception
-- while the per-period edit/delete helper remains the original lesson-time gate.
DO $test$
DECLARE
  v_create_definition text;
  v_period_definition text;
  v_edit_definition text;
BEGIN
  SELECT pg_get_functiondef('public.create_timetable_substitution(jsonb)'::regprocedure)
    INTO v_create_definition;
  IF position('v_date is distinct from (now() at time zone ''Asia/Muscat'')::date' IN v_create_definition) = 0 THEN
    RAISE EXCEPTION 'The creation RPC does not restrict expired-period creation to the current Muscat date';
  END IF;

  IF position('v_date < (now() at time zone ''Asia/Muscat'')::date' IN v_create_definition) = 0 THEN
    RAISE EXCEPTION 'Past-date creation is not blocked for every role';
  END IF;

  SELECT pg_get_functiondef('public.timetable_substitution_period_is_open(date,integer)'::regprocedure)
    INTO v_period_definition;
  IF position('now() < public.timetable_substitution_period_edit_deadline' IN v_period_definition) = 0 THEN
    RAISE EXCEPTION 'The per-period edit/delete deadline helper was unexpectedly changed';
  END IF;
END;
$test$;

  SELECT pg_get_functiondef('public.timetable_substitution_assignment_editable_until_day_end(date)'::regprocedure)
    INTO v_edit_definition;
  IF position('p_assignment_date = (now() AT TIME ZONE ''Asia/Muscat'')::date' IN v_edit_definition) = 0 THEN
    RAISE EXCEPTION 'Saved assignment editing must be limited to the exact Muscat distribution date';
  END IF;
  IF position('p_assignment_date >=' IN v_edit_definition) > 0 THEN
    RAISE EXCEPTION 'Future-dated saved assignments must not be editable early';
  END IF;
