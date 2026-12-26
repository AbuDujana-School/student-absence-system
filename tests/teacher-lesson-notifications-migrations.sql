-- Isolated PostgreSQL integration test for the two additive teacher-notification migrations.
-- This script is run only against a disposable PostgreSQL 16 service in GitHub Actions.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;

-- Minimal Vault-shaped fixture for the server-only notification config migration.
CREATE SCHEMA vault;
CREATE TABLE vault.decrypted_secrets (
  name text PRIMARY KEY,
  decrypted_secret text NOT NULL
);

-- Minimal setting table used only to verify the service-role config projection.
CREATE TABLE public.school_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL DEFAULT '{}'::jsonb
);
GRANT SELECT ON public.school_settings TO service_role;

CREATE TABLE public.school_data_sentinel (
  id integer PRIMARY KEY,
  note text NOT NULL
);
INSERT INTO public.school_data_sentinel (id, note)
VALUES (1, 'school data must remain unchanged');

\i supabase/migrations/20261202010000_teacher_push_subscriptions.sql
\i supabase/migrations/20261202020000_teacher_lesson_notification_ledger.sql
\i supabase/migrations/20261202050000_teacher_lesson_notification_vault_config.sql
\i supabase/migrations/20261226150000_teacher_lesson_notification_vault_config_enabled_flag.sql

-- Reapplying must be safe and must not create duplicate objects or fail.
\i supabase/migrations/20261202010000_teacher_push_subscriptions.sql
\i supabase/migrations/20261202020000_teacher_lesson_notification_ledger.sql
\i supabase/migrations/20261202050000_teacher_lesson_notification_vault_config.sql
\i supabase/migrations/20261226150000_teacher_lesson_notification_vault_config_enabled_flag.sql

DO $$
DECLARE
  sentinel_note text;
BEGIN
  IF to_regclass('public.teacher_push_subscriptions') IS NULL
     OR to_regclass('public.teacher_lesson_notification_events') IS NULL
     OR to_regclass('public.teacher_lesson_notification_deliveries') IS NULL THEN
    RAISE EXCEPTION 'A notification migration table is missing';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.teacher_push_subscriptions'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.teacher_lesson_notification_events'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.teacher_lesson_notification_deliveries'::regclass) THEN
    RAISE EXCEPTION 'RLS is not enabled on every notification table';
  END IF;

  IF has_table_privilege('anon', 'public.teacher_push_subscriptions', 'SELECT')
     OR has_table_privilege('authenticated', 'public.teacher_push_subscriptions', 'SELECT')
     OR has_table_privilege('anon', 'public.teacher_lesson_notification_events', 'SELECT')
     OR has_table_privilege('authenticated', 'public.teacher_lesson_notification_events', 'SELECT')
     OR has_table_privilege('anon', 'public.teacher_lesson_notification_deliveries', 'SELECT')
     OR has_table_privilege('authenticated', 'public.teacher_lesson_notification_deliveries', 'SELECT') THEN
    RAISE EXCEPTION 'Browser roles unexpectedly have direct read access';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.teacher_push_subscriptions', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.teacher_push_subscriptions', 'INSERT')
     OR NOT has_table_privilege('service_role', 'public.teacher_push_subscriptions', 'DELETE')
     OR NOT has_table_privilege('service_role', 'public.teacher_lesson_notification_events', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.teacher_lesson_notification_events', 'INSERT')
     OR NOT has_table_privilege('service_role', 'public.teacher_lesson_notification_events', 'DELETE')
     OR NOT has_table_privilege('service_role', 'public.teacher_lesson_notification_deliveries', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.teacher_lesson_notification_deliveries', 'UPDATE') THEN
    RAISE EXCEPTION 'Service role is missing required ledger permissions';
  END IF;

  SELECT note INTO sentinel_note FROM public.school_data_sentinel WHERE id = 1;
  IF sentinel_note IS DISTINCT FROM 'school data must remain unchanged' THEN
    RAISE EXCEPTION 'The unrelated school-data sentinel was modified';
  END IF;
END $$;

INSERT INTO vault.decrypted_secrets(name,decrypted_secret) VALUES
  ('teacher_lesson_cron_secret','dummy-cron-secret'),
  ('VAPID_PUBLIC_KEY','dummy-public-key'),
  ('VAPID_PRIVATE_KEY','dummy-private-key'),
  ('VAPID_SUBJECT','https://school.example.test'),
  ('project_url','https://project.example.test'),
  ('publishable_key','dummy-publishable-key');

DO $vault_config_privileges$
DECLARE
  config jsonb;
BEGIN
  IF has_function_privilege('anon', 'public.get_teacher_lesson_notification_config()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_teacher_lesson_notification_config()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Browser roles must not execute the Vault config function';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.get_teacher_lesson_notification_config()', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute the Vault config function';
  END IF;
END $vault_config_privileges$;

DO $settings_grants$
BEGIN
  IF has_table_privilege('anon', 'public.school_settings', 'SELECT')
     OR has_table_privilege('authenticated', 'public.school_settings', 'SELECT') THEN
    RAISE EXCEPTION 'Browser roles must not read the notification setting fixture directly';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.school_settings', 'SELECT') THEN
    RAISE EXCEPTION 'service_role must read the global notification switch server-side';
  END IF;
END $settings_grants$;

INSERT INTO public.school_settings(key, value)
VALUES ('teacher_lesson_notifications', '{"enabled": false}'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

SET ROLE service_role;
DO $notification_config_disabled$
DECLARE
  config jsonb;
BEGIN
  config := public.get_teacher_lesson_notification_config();
  IF config->>'teacher_lesson_cron_secret' IS DISTINCT FROM 'dummy-cron-secret'
     OR config->>'vapid_public_key' IS DISTINCT FROM 'dummy-public-key'
     OR config->>'vapid_private_key' IS DISTINCT FROM 'dummy-private-key'
     OR config->>'vapid_subject' IS DISTINCT FROM 'https://school.example.test' THEN
    RAISE EXCEPTION 'Vault config RPC did not return the expected server-side test settings';
  END IF;
  IF config->>'notifications_enabled' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'The server-only RPC did not return the disabled notification switch';
  END IF;
END $notification_config_disabled$;
RESET ROLE;

UPDATE public.school_settings
SET value = '{"enabled": true}'::jsonb
WHERE key = 'teacher_lesson_notifications';

SET ROLE service_role;
DO $notification_config_enabled$
DECLARE
  config jsonb;
BEGIN
  config := public.get_teacher_lesson_notification_config();
  IF config->>'notifications_enabled' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'The server-only RPC did not return the enabled notification switch';
  END IF;
END $notification_config_enabled$;
RESET ROLE;

DELETE FROM public.school_settings
WHERE key = 'teacher_lesson_notifications';

SET ROLE service_role;
DO $notification_config_default$
DECLARE
  config jsonb;
BEGIN
  config := public.get_teacher_lesson_notification_config();
  IF config->>'notifications_enabled' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Missing global setting must preserve the existing default-enabled behavior';
  END IF;
END $notification_config_default$;
RESET ROLE;

INSERT INTO public.teacher_lesson_notification_events (
  event_id, schedule_version_id, teacher_name, lesson_date, weekday,
  period, kind, scheduled_at, class_sections, subject
) VALUES (
  'integration-test-event', 'test-version', 'معلم اختباري', DATE '2026-12-06',
  'الأحد', 4, 'start', TIMESTAMPTZ '2026-12-06 05:45:00+00',
  '["8/1"]'::jsonb, 'الرياضيات'
);

INSERT INTO public.teacher_lesson_notification_deliveries (
  event_id, endpoint, status, attempts
) VALUES (
  'integration-test-event', 'https://fcm.googleapis.com/fcm/send/test-endpoint', 'pending', 0
);

DO $$
BEGIN
  BEGIN
    INSERT INTO public.teacher_lesson_notification_events (
      event_id, schedule_version_id, teacher_name, lesson_date, weekday,
      period, kind, scheduled_at
    ) VALUES (
      'invalid-period-event', 'test-version', 'معلم اختباري', DATE '2026-12-06',
      'الأحد', 9, 'start', TIMESTAMPTZ '2026-12-06 05:45:00+00'
    );
    RAISE EXCEPTION 'Out-of-range period was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.teacher_lesson_notification_events (
      event_id, schedule_version_id, teacher_name, lesson_date, weekday,
      period, kind, scheduled_at
    ) VALUES (
      'invalid-kind-event', 'test-version', 'معلم اختباري', DATE '2026-12-06',
      'الأحد', 4, 'unknown', TIMESTAMPTZ '2026-12-06 05:45:00+00'
    );
    RAISE EXCEPTION 'Unknown notification kind was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.teacher_lesson_notification_events (
      event_id, schedule_version_id, teacher_name, lesson_date, weekday,
      period, kind, scheduled_at, class_sections
    ) VALUES (
      'invalid-sections-event', 'test-version', 'معلم اختباري', DATE '2026-12-06',
      'الأحد', 4, 'start', TIMESTAMPTZ '2026-12-06 05:45:00+00', '{}'::jsonb
    );
    RAISE EXCEPTION 'Non-array class sections were accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.teacher_lesson_notification_deliveries (
      event_id, endpoint, status, attempts
    ) VALUES (
      'integration-test-event', 'https://fcm.googleapis.com/fcm/send/invalid', 'pending', 6
    );
    RAISE EXCEPTION 'Out-of-range delivery attempts were accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

DELETE FROM public.teacher_lesson_notification_events
WHERE event_id = 'integration-test-event';

DO $$
DECLARE
  remaining_deliveries integer;
  sentinel_count integer;
BEGIN
  SELECT count(*) INTO remaining_deliveries
  FROM public.teacher_lesson_notification_deliveries
  WHERE event_id = 'integration-test-event';
  IF remaining_deliveries <> 0 THEN
    RAISE EXCEPTION 'Deleting an event did not cascade to its delivery rows';
  END IF;

  SELECT count(*) INTO sentinel_count FROM public.school_data_sentinel
  WHERE id = 1 AND note = 'school data must remain unchanged';
  IF sentinel_count <> 1 THEN
    RAISE EXCEPTION 'Unrelated school data did not remain intact';
  END IF;
END $$;

SELECT 'teacher lesson notification migrations: PASS' AS result;
