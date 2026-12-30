-- ONLY for the isolated CI PostgreSQL database. Never run on production.
BEGIN;
DO $$
BEGIN
  IF has_function_privilege('anon','public.record_absence_report_view_once(text,text,text,jsonb)','EXECUTE')
    OR has_function_privilege('authenticated','public.record_absence_report_view_once(text,text,text,jsonb)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.record_absence_report_view_once(text,text,text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'unexpected absence audit RPC privileges';
  END IF;
END;
$$;
SET LOCAL ROLE service_role;
DO $$
DECLARE h text := repeat('f',64); h2 text := repeat('e',64);
BEGIN
  IF NOT public.record_absence_report_view_once(h,'teacher','synthetic-absence-test','{"first":true}') THEN
    RAISE EXCEPTION 'first view not recorded';
  END IF;
  IF public.record_absence_report_view_once(h,'teacher','synthetic-absence-test','{"first":false}') THEN
    RAISE EXCEPTION 'duplicate view recorded';
  END IF;
  IF NOT public.record_absence_report_view_once(h2,'teacher','synthetic-absence-test','{}') THEN
    RAISE EXCEPTION 'new login not counted';
  END IF;
  IF (SELECT count(*) FROM public.student_affairs_activity_events WHERE session_hash IN (h,h2) AND event_type='absence_report_view') <> 2
    OR NOT EXISTS (SELECT 1 FROM public.student_affairs_activity_events WHERE session_hash=h AND event_type='absence_report_view' AND metadata='{"first":true}') THEN
    RAISE EXCEPTION 'missing session or changed original metadata';
  END IF;
  BEGIN
    PERFORM public.record_absence_report_view_once(NULL,'teacher','synthetic-absence-test','{}');
    RAISE EXCEPTION 'invalid session accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  INSERT INTO public.student_affairs_activity_events(event_type,actor_type,actor_name,session_hash)
  VALUES ('formal_warning_print','teacher','synthetic-absence-test',h),
         ('formal_warning_print','teacher','synthetic-absence-test',h),
         ('behavior_report_view','teacher','synthetic-absence-test',h);
  IF (SELECT count(*) FROM public.student_affairs_activity_events WHERE session_hash=h AND event_type='formal_warning_print') <> 2 THEN
    RAISE EXCEPTION 'print audit semantics changed';
  END IF;
END;
$$;
ROLLBACK;
