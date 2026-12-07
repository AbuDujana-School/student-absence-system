-- Verify the production creation RPC uses a strict current-Muscat-day exception
-- while the per-period edit/delete helper remains the original lesson-time gate.
DO $test$
DECLARE
  v_create_definition text;
  v_period_definition text;
BEGIN
  SELECT pg_get_functiondef('public.create_timetable_substitution(jsonb)'::regprocedure)
    INTO v_create_definition;
  IF position('v_date is distinct from (now() at time zone ''Asia/Muscat'')::date' IN v_create_definition) = 0 THEN
    RAISE EXCEPTION 'The creation RPC does not restrict expired-period creation to the current Muscat date';
  END IF;

  SELECT pg_get_functiondef('public.timetable_substitution_period_is_open(date,integer)'::regprocedure)
    INTO v_period_definition;
  IF position('now() < public.timetable_substitution_period_edit_deadline' IN v_period_definition) = 0 THEN
    RAISE EXCEPTION 'The per-period edit/delete deadline helper was unexpectedly changed';
  END IF;
END;
$test$;
