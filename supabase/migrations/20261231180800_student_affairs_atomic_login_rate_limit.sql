-- Atomically count failed PIN attempts so concurrent requests cannot lose increments.
-- The Edge Function calls this only with its service-role client.
CREATE OR REPLACE FUNCTION public.student_affairs_record_login_failure(p_client_key text)
RETURNS TABLE (
  failed_attempts integer,
  blocked_until timestamptz,
  window_started_at timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_now timestamptz := pg_catalog.clock_timestamp();
BEGIN
  IF p_client_key IS NULL OR p_client_key !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid login client key' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  INSERT INTO public.student_affairs_login_attempts AS current_attempt (
    client_key,
    window_started_at,
    failed_attempts,
    blocked_until
  )
  VALUES (p_client_key, v_now, 1, NULL)
  ON CONFLICT (client_key) DO UPDATE
  SET
    window_started_at = CASE
      WHEN current_attempt.window_started_at <= v_now - INTERVAL '15 minutes'
        THEN v_now
      ELSE current_attempt.window_started_at
    END,
    failed_attempts = CASE
      WHEN current_attempt.window_started_at <= v_now - INTERVAL '15 minutes'
        THEN 1
      ELSE current_attempt.failed_attempts + 1
    END,
    blocked_until = CASE
      WHEN (
        CASE
          WHEN current_attempt.window_started_at <= v_now - INTERVAL '15 minutes'
            THEN 1
          ELSE current_attempt.failed_attempts + 1
        END
      ) >= 6
        THEN v_now + INTERVAL '15 minutes'
      WHEN current_attempt.window_started_at <= v_now - INTERVAL '15 minutes'
        THEN NULL
      ELSE current_attempt.blocked_until
    END
  RETURNING
    current_attempt.failed_attempts,
    current_attempt.blocked_until,
    current_attempt.window_started_at;
END;
$function$;

REVOKE ALL ON FUNCTION public.student_affairs_record_login_failure(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.student_affairs_record_login_failure(text)
  TO service_role;
