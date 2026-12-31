-- Run only against the disposable PostgreSQL database created by CI.
DO $test$
DECLARE
  v_key text := repeat('a', 64);
  v_attempt record;
  v_i integer;
BEGIN
  IF has_function_privilege('anon', 'public.student_affairs_record_login_failure(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute the login-failure counter';
  END IF;
  IF has_function_privilege('authenticated', 'public.student_affairs_record_login_failure(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must not execute the login-failure counter';
  END IF;
  IF has_function_privilege('service_role', 'public.student_affairs_record_login_failure(text)', 'EXECUTE') IS NOT TRUE THEN
    RAISE EXCEPTION 'service_role must execute the login-failure counter';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.student_affairs_login_attempts', 'INSERT')
     OR NOT has_table_privilege('service_role', 'public.student_affairs_login_attempts', 'UPDATE') THEN
    RAISE EXCEPTION 'service_role must retain its counter table privileges';
  END IF;

  FOR v_i IN 1..5 LOOP
    SELECT * INTO v_attempt
    FROM public.student_affairs_record_login_failure(v_key);
    IF v_attempt.failed_attempts <> v_i OR v_attempt.blocked_until IS NOT NULL THEN
      RAISE EXCEPTION 'unexpected pre-threshold state at attempt %: %', v_i, row_to_json(v_attempt);
    END IF;
  END LOOP;

  SELECT * INTO v_attempt
  FROM public.student_affairs_record_login_failure(v_key);
  IF v_attempt.failed_attempts <> 6 OR v_attempt.blocked_until IS NULL THEN
    RAISE EXCEPTION 'sixth failed attempt must start the 15-minute block: %', row_to_json(v_attempt);
  END IF;
  IF v_attempt.blocked_until < clock_timestamp() + INTERVAL '14 minutes'
     OR v_attempt.blocked_until > clock_timestamp() + INTERVAL '16 minutes' THEN
    RAISE EXCEPTION 'block duration must remain approximately 15 minutes: %', v_attempt.blocked_until;
  END IF;

  UPDATE public.student_affairs_login_attempts
  SET window_started_at = clock_timestamp() - INTERVAL '16 minutes',
      failed_attempts = 6,
      blocked_until = clock_timestamp() - INTERVAL '1 minute'
  WHERE client_key = v_key;

  SELECT * INTO v_attempt
  FROM public.student_affairs_record_login_failure(v_key);
  IF v_attempt.failed_attempts <> 1
     OR v_attempt.blocked_until IS NOT NULL
     OR v_attempt.window_started_at < clock_timestamp() - INTERVAL '1 second' THEN
    RAISE EXCEPTION 'expired failure window must reset atomically: %', row_to_json(v_attempt);
  END IF;

  BEGIN
    PERFORM * FROM public.student_affairs_record_login_failure('not-a-sha256-key');
    RAISE EXCEPTION 'invalid client key was accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
END;
$test$;
