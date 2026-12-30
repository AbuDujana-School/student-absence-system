-- Scope: absence-only report views. Existing event rows and print auditing are untouched.
-- Deploy before the matching student-affairs Edge update; no historical backfill.
CREATE OR REPLACE FUNCTION public.record_absence_report_view_once(
  p_session_hash text, p_actor_type text, p_actor_name text, p_metadata jsonb
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE v_inserted integer;
BEGIN
  IF p_session_hash IS NULL OR p_session_hash !~ '^[a-f0-9]{64}$'
     OR p_actor_type IS NULL OR p_actor_type NOT IN ('admin','teacher','custom')
     OR p_actor_name IS NULL OR length(trim(p_actor_name)) = 0
     OR p_metadata IS NULL OR jsonb_typeof(p_metadata) <> 'object' THEN
    RAISE EXCEPTION 'Invalid absence report audit event' USING ERRCODE = '22023';
  END IF;
  -- Avoid consuming a sequence value/attempting an insert on ordinary repeated views.
  -- The partial unique index still arbitrates concurrent first views atomically.
  INSERT INTO public.student_affairs_activity_events
    (event_type, actor_type, actor_name, session_hash, metadata)
  SELECT 'absence_report_view', p_actor_type, p_actor_name, p_session_hash, p_metadata
  WHERE NOT EXISTS (
    SELECT 1 FROM public.student_affairs_activity_events
    WHERE session_hash = p_session_hash AND event_type = 'absence_report_view'
  )
  ON CONFLICT (session_hash, event_type) WHERE event_type <> 'formal_warning_print' DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted = 1;
END;
$$;
REVOKE ALL ON FUNCTION public.record_absence_report_view_once(text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_absence_report_view_once(text,text,text,jsonb) TO service_role;
