-- Run only against the disposable schema created by student_affairs_pin_rotation_cas_setup.sql.
BEGIN;

DO $test$
BEGIN
  IF has_function_privilege('anon', 'public.admin_rotate_general_admin_pin(text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute administrator PIN rotation';
  END IF;
  IF has_function_privilege('authenticated', 'public.admin_rotate_general_admin_pin(text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must not execute administrator PIN rotation';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.admin_rotate_general_admin_pin(text,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute administrator PIN rotation';
  END IF;
  IF has_function_privilege('anon', 'public.app_rotate_own_teacher_pin(text,text,text,text,text,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute teacher PIN rotation';
  END IF;
  IF has_function_privilege('authenticated', 'public.app_rotate_own_teacher_pin(text,text,text,text,text,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must not execute teacher PIN rotation';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.app_rotate_own_teacher_pin(text,text,text,text,text,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute teacher PIN rotation';
  END IF;
END;
$test$;

INSERT INTO public.school_settings(key, value)
VALUES ('admin_pin', jsonb_build_object(
  'hash', repeat('a', 64),
  'salt', repeat('b', 32),
  'metadata_marker', 'preserve-this-value'
));

INSERT INTO public.app_sessions(token_hash, principal_type, principal_name, expires_at)
VALUES
  ('admin-target-app', 'admin', 'مدير النظام العام', now() + interval '1 hour'),
  ('admin-other-app', 'admin', 'مدير آخر', now() + interval '1 hour'),
  ('teacher-keep-app', 'teacher', 'معلم احتفاظ', now() + interval '1 hour');

INSERT INTO public.student_affairs_sessions(token_hash, principal_type, principal_name, expires_at)
VALUES
  ('admin-target-bridge', 'admin', 'مدير النظام العام', now() + interval '1 hour'),
  ('admin-other-bridge', 'admin', 'مدير آخر', now() + interval '1 hour'),
  ('teacher-keep-bridge', 'teacher', 'معلم احتفاظ', now() + interval '1 hour');

SET LOCAL ROLE service_role;
DO $test$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.admin_rotate_general_admin_pin(
    repeat('a', 64), repeat('b', 32), repeat('c', 64), repeat('d', 32)
  );
  IF v_result ->> 'ok' <> 'true' THEN
    RAISE EXCEPTION 'Administrator PIN rotation did not return success';
  END IF;
END;
$test$;
RESET ROLE;

DO $test$
DECLARE
  v_value jsonb;
  v_count integer;
BEGIN
  SELECT value INTO v_value FROM public.school_settings WHERE key = 'admin_pin';
  IF v_value ->> 'hash' <> repeat('c', 64) OR v_value ->> 'salt' <> repeat('d', 32) THEN
    RAISE EXCEPTION 'Administrator verifier was not replaced';
  END IF;
  IF v_value ->> 'metadata_marker' <> 'preserve-this-value' THEN
    RAISE EXCEPTION 'Administrator PIN rotation discarded unrelated setting metadata';
  END IF;

  SELECT count(*) INTO v_count FROM public.app_sessions
   WHERE principal_type = 'admin' AND principal_name = 'مدير النظام العام';
  IF v_count <> 0 THEN RAISE EXCEPTION 'General administrator app sessions were not revoked'; END IF;

  SELECT count(*) INTO v_count FROM public.student_affairs_sessions
   WHERE principal_type = 'admin' AND principal_name = 'مدير النظام العام';
  IF v_count <> 0 THEN RAISE EXCEPTION 'General administrator bridge sessions were not revoked'; END IF;

  SELECT count(*) INTO v_count FROM public.app_sessions
   WHERE token_hash = 'admin-other-app';
  IF v_count <> 1 THEN RAISE EXCEPTION 'An unrelated administrator app session was changed'; END IF;

  SELECT count(*) INTO v_count FROM public.student_affairs_sessions
   WHERE token_hash = 'admin-other-bridge';
  IF v_count <> 1 THEN RAISE EXCEPTION 'An unrelated administrator bridge session was changed'; END IF;

  SELECT count(*) INTO v_count FROM public.app_sessions WHERE token_hash = 'teacher-keep-app';
  IF v_count <> 1 THEN RAISE EXCEPTION 'A teacher app session was changed by administrator rotation'; END IF;
END;
$test$;

SET LOCAL ROLE service_role;
DO $test$
BEGIN
  BEGIN
    PERFORM public.admin_rotate_general_admin_pin(
      repeat('a', 64), repeat('b', 32), repeat('e', 64), repeat('f', 32)
    );
    RAISE EXCEPTION 'Stale administrator verifier unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '40001' THEN
    NULL;
  END;
END;
$test$;
RESET ROLE;

INSERT INTO public.teachers(name, role, permissions, pin_hash, pin_salt, must_change_pin)
VALUES
  ('معلم تدوير إجباري', 'teacher', jsonb_build_object('mustChangePin', true, 'customMetadata', 'keep'), repeat('1', 64), repeat('2', 32), true),
  ('معلم دون تدوير إجباري', 'teacher', '{}'::jsonb, repeat('3', 64), repeat('4', 32), false),
  ('معلم تغيير اختياري', 'teacher', '{}'::jsonb, repeat('5', 64), repeat('6', 32), false);

INSERT INTO public.app_sessions(token_hash, principal_type, principal_name, expires_at)
VALUES
  ('teacher-target-app', 'teacher', 'معلم تدوير إجباري', now() + interval '1 hour'),
  ('teacher-other-app', 'teacher', 'معلم احتفاظ', now() + interval '1 hour');

INSERT INTO public.student_affairs_sessions(token_hash, principal_type, principal_name, expires_at)
VALUES
  ('teacher-target-bridge', 'teacher', 'معلم تدوير إجباري', now() + interval '1 hour'),
  ('teacher-other-bridge', 'teacher', 'معلم احتفاظ', now() + interval '1 hour');

SET LOCAL ROLE service_role;
DO $test$
DECLARE
  v_result jsonb;
BEGIN
  v_result := public.app_rotate_own_teacher_pin(
    'معلم تدوير إجباري', repeat('1', 64), repeat('2', 32),
    repeat('7', 64), repeat('8', 32), true
  );
  IF v_result ->> 'ok' <> 'true' THEN
    RAISE EXCEPTION 'Forced teacher PIN rotation did not return success';
  END IF;
END;
$test$;
RESET ROLE;

DO $test$
DECLARE
  v_teacher public.teachers%ROWTYPE;
  v_count integer;
BEGIN
  SELECT * INTO v_teacher FROM public.teachers WHERE name = 'معلم تدوير إجباري';
  IF v_teacher.pin_hash <> repeat('7', 64) OR v_teacher.pin_salt <> repeat('8', 32) THEN
    RAISE EXCEPTION 'Forced teacher PIN verifier was not replaced';
  END IF;
  IF v_teacher.must_change_pin IS DISTINCT FROM false OR v_teacher.permissions ? 'mustChangePin' THEN
    RAISE EXCEPTION 'Forced teacher PIN pending flags were not cleared';
  END IF;
  IF v_teacher.permissions ->> 'customMetadata' <> 'keep' THEN
    RAISE EXCEPTION 'Teacher PIN rotation discarded unrelated permission metadata';
  END IF;

  SELECT count(*) INTO v_count FROM public.app_sessions WHERE token_hash = 'teacher-target-app';
  IF v_count <> 0 THEN RAISE EXCEPTION 'Target teacher app session was not revoked'; END IF;
  SELECT count(*) INTO v_count FROM public.student_affairs_sessions WHERE token_hash = 'teacher-target-bridge';
  IF v_count <> 0 THEN RAISE EXCEPTION 'Target teacher bridge session was not revoked'; END IF;

  SELECT count(*) INTO v_count FROM public.app_sessions WHERE token_hash = 'teacher-other-app';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Unrelated teacher app session was changed'; END IF;
  SELECT count(*) INTO v_count FROM public.student_affairs_sessions WHERE token_hash = 'teacher-other-bridge';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Unrelated teacher bridge session was changed'; END IF;
END;
$test$;

SET LOCAL ROLE service_role;
DO $test$
BEGIN
  BEGIN
    PERFORM public.app_rotate_own_teacher_pin(
      'معلم تدوير إجباري', repeat('1', 64), repeat('2', 32),
      repeat('9', 64), repeat('a', 32), true
    );
    RAISE EXCEPTION 'Stale teacher verifier unexpectedly succeeded';
  EXCEPTION WHEN SQLSTATE '40001' THEN
    NULL;
  END;

  BEGIN
    PERFORM public.app_rotate_own_teacher_pin(
      'معلم دون تدوير إجباري', repeat('3', 64), repeat('4', 32),
      repeat('9', 64), repeat('a', 32), true
    );
    RAISE EXCEPTION 'Teacher rotation succeeded without a pending forced-change state';
  EXCEPTION WHEN SQLSTATE '40001' THEN
    NULL;
  END;

  PERFORM public.app_rotate_own_teacher_pin(
    'معلم تغيير اختياري', repeat('5', 64), repeat('6', 32),
    repeat('b', 64), repeat('c', 32), false
  );
END;
$test$;
RESET ROLE;

DO $test$
DECLARE
  v_hash text;
BEGIN
  SELECT pin_hash INTO v_hash FROM public.teachers WHERE name = 'معلم تغيير اختياري';
  IF v_hash <> repeat('b', 64) THEN
    RAISE EXCEPTION 'Voluntary teacher PIN rotation did not update verifier';
  END IF;
END;
$test$;

ROLLBACK;
