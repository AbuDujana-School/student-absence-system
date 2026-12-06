DO $$
DECLARE
  v_definition text;
BEGIN
  IF to_regprocedure('public.update_timetable_substitution_with_absence_reason(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Atomic single-reserve update RPC is missing';
  END IF;
  v_definition := pg_get_functiondef('public.update_timetable_substitution_with_absence_reason(jsonb)'::regprocedure);
  IF position('reassign_timetable_substitution_absent_with_reason' in v_definition)=0
    OR position('absence_reason' in v_definition)=0
    OR position('timetable_assignment_audit' in v_definition)=0
    OR position('version_id' in v_definition)=0
    OR position('assignment_date' in v_definition)=0 THEN
    RAISE EXCEPTION 'Atomic single-reserve update must replace the assignment and update the version/date-scoped reason and audit in one RPC';
  END IF;
  IF NOT has_function_privilege('service_role','public.update_timetable_substitution_with_absence_reason(jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role is missing the atomic single-reserve update RPC grant';
  END IF;
  IF has_function_privilege('authenticated','public.update_timetable_substitution_with_absence_reason(jsonb)','EXECUTE')
    OR has_function_privilege('anon','public.update_timetable_substitution_with_absence_reason(jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Atomic single-reserve update RPC must not be directly executable by client roles';
  END IF;
END;
$$;
