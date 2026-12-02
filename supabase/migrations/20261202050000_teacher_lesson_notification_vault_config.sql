-- Keep Web Push credentials encrypted in Supabase Vault.
-- Only the server-side service_role may call this RPC. Browser roles cannot execute it.
create or replace function public.get_teacher_lesson_notification_config()
returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select jsonb_build_object(
    'teacher_lesson_cron_secret',
      (select stored.decrypted_secret from vault.decrypted_secrets as stored where stored.name = 'teacher_lesson_cron_secret'),
    'vapid_public_key',
      (select stored.decrypted_secret from vault.decrypted_secrets as stored where stored.name = 'VAPID_PUBLIC_KEY'),
    'vapid_private_key',
      (select stored.decrypted_secret from vault.decrypted_secrets as stored where stored.name = 'VAPID_PRIVATE_KEY'),
    'vapid_subject',
      (select stored.decrypted_secret from vault.decrypted_secrets as stored where stored.name = 'VAPID_SUBJECT')
  );
$function$;

revoke all on function public.get_teacher_lesson_notification_config() from public, anon, authenticated;
grant execute on function public.get_teacher_lesson_notification_config() to service_role;

comment on function public.get_teacher_lesson_notification_config() is
  'Returns encrypted-at-rest Web Push runtime configuration to service_role only; never executable by browser roles.';
