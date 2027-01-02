-- Return the global Web Push enable switch from the same server-only Vault RPC.
-- This removes a second PostgREST read from every scheduled notification run.
-- The browser roles remain unable to execute this SECURITY DEFINER function.

CREATE OR REPLACE FUNCTION public.get_teacher_lesson_notification_config()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT jsonb_build_object(
    'teacher_lesson_cron_secret',
      (SELECT stored.decrypted_secret FROM vault.decrypted_secrets AS stored WHERE stored.name = 'teacher_lesson_cron_secret'),
    'vapid_public_key',
      (SELECT stored.decrypted_secret FROM vault.decrypted_secrets AS stored WHERE stored.name = 'VAPID_PUBLIC_KEY'),
    'vapid_private_key',
      (SELECT stored.decrypted_secret FROM vault.decrypted_secrets AS stored WHERE stored.name = 'VAPID_PRIVATE_KEY'),
    'vapid_subject',
      (SELECT stored.decrypted_secret FROM vault.decrypted_secrets AS stored WHERE stored.name = 'VAPID_SUBJECT'),
    'notifications_enabled',
      NOT COALESCE(
        (
          SELECT setting.value->'enabled' = 'false'::jsonb
          FROM public.school_settings AS setting
          WHERE setting.key = 'teacher_lesson_notifications'
        ),
        false
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.get_teacher_lesson_notification_config() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_teacher_lesson_notification_config() TO service_role;

COMMENT ON FUNCTION public.get_teacher_lesson_notification_config() IS
  'Returns server-only Vault notification credentials and the current global enable switch; browser roles cannot execute it.';
