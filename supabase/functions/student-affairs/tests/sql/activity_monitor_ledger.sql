DO $do$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.student_affairs_activity_events'::regclass) THEN
    RAISE EXCEPTION 'activity ledger RLS is not enabled';
  END IF;
  IF has_table_privilege('anon','public.student_affairs_activity_events','SELECT')
    OR has_table_privilege('anon','public.student_affairs_activity_events','INSERT')
    OR has_table_privilege('authenticated','public.student_affairs_activity_events','SELECT')
    OR has_table_privilege('authenticated','public.student_affairs_activity_events','INSERT') THEN
    RAISE EXCEPTION 'browser roles can access the activity ledger';
  END IF;
  IF NOT has_table_privilege('service_role','public.student_affairs_activity_events','SELECT')
    OR NOT has_table_privilege('service_role','public.student_affairs_activity_events','INSERT')
    OR has_table_privilege('service_role','public.student_affairs_activity_events','UPDATE')
    OR has_table_privilege('service_role','public.student_affairs_activity_events','DELETE') THEN
    RAISE EXCEPTION 'activity ledger is not append-only for service_role';
  END IF;
END $do$;

SET ROLE service_role;
INSERT INTO public.student_affairs_activity_events(event_type,actor_type,actor_name,metadata)
VALUES ('absence_report_view','teacher','synthetic-activity-teacher','{"from":"2026-11-23","to":"2026-11-23"}');
DO $do$
BEGIN
  IF (SELECT count(*) FROM public.student_affairs_activity_events WHERE actor_name='synthetic-activity-teacher') <> 1 THEN
    RAISE EXCEPTION 'service_role could not append/read synthetic activity';
  END IF;
END $do$;

-- A teacher may print more than once in one authenticated app session.
-- Repeated non-print activity remains deduplicated per session and event type.
INSERT INTO public.student_affairs_activity_events(event_type,actor_type,actor_name,session_hash,metadata)
VALUES
  ('formal_warning_print','teacher','synthetic-print-teacher',repeat('c',64),'{"notice_count":2}'),
  ('formal_warning_print','teacher','synthetic-print-teacher',repeat('c',64),'{"notice_count":2}');
DO $do$
BEGIN
  IF (SELECT count(*) FROM public.student_affairs_activity_events
      WHERE actor_name='synthetic-print-teacher' AND event_type='formal_warning_print') <> 2 THEN
    RAISE EXCEPTION 'repeat formal warning print events were not recorded separately';
  END IF;
  INSERT INTO public.student_affairs_activity_events(event_type,actor_type,actor_name,session_hash,metadata)
  VALUES ('module_access','teacher','synthetic-dedupe-teacher',repeat('d',64),'{}');
  BEGIN
    INSERT INTO public.student_affairs_activity_events(event_type,actor_type,actor_name,session_hash,metadata)
    VALUES ('module_access','teacher','synthetic-dedupe-teacher',repeat('d',64),'{}');
    RAISE EXCEPTION 'module access dedupe unexpectedly allowed a duplicate';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END $do$;

RESET ROLE;

SELECT 'isolated Student Affairs activity ledger checks passed' AS result;
