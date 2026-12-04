-- Update the general administrator verifier and revoke all other general-admin
-- app sessions in the same transaction. The initiating verified session is kept
-- alive; Additional Admin and teacher sessions are never affected.
begin;

create or replace function public.app_update_general_admin_pin(
  p_pin_hash text,
  p_pin_salt text,
  p_keep_session_hash text,
  p_revoke_other_sessions boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  v_revoked integer := 0;
  v_revoked_sa integer := 0;
begin
  if p_pin_hash is null or p_pin_hash !~ '^[a-f0-9]{64,128}$'
     or p_pin_salt is null or p_pin_salt !~ '^[a-f0-9]{16,128}$'
     or p_keep_session_hash is null or p_keep_session_hash !~ '^[a-f0-9]{64}$'
     or p_revoke_other_sessions is null then
    raise exception 'Invalid general administrator PIN update' using errcode = '22023';
  end if;

  -- Recheck the initiating session at the transaction boundary. A session
  -- revoked between Edge Function validation and this RPC cannot change PIN.
  perform 1
    from public.app_sessions as s
   where s.token_hash = p_keep_session_hash
     and s.principal_type = 'admin'
     and s.principal_name = 'مدير النظام العام'
     and s.expires_at > now()
   for update;

  if not found then
    raise exception 'The initiating general administrator session is no longer active'
      using errcode = '42501';
  end if;

  insert into public.school_settings(key, value)
  values ('admin_pin', jsonb_build_object('hash', p_pin_hash, 'salt', p_pin_salt))
  on conflict (key) do update set value = excluded.value;

  if p_revoke_other_sessions then
    delete from public.app_sessions
     where principal_type = 'admin'
       and principal_name = 'مدير النظام العام'
       and token_hash <> p_keep_session_hash;
    get diagnostics v_revoked = row_count;

    -- Revoke standalone legacy Student Affairs PIN sessions and bridges
    -- created by every other app session. Keep only bridges tied to the
    -- initiating administrator app session.
    delete from public.student_affairs_sessions
     where principal_type = 'admin'
       and principal_name = 'مدير النظام العام'
       and (app_session_hash is null or app_session_hash <> p_keep_session_hash);
    get diagnostics v_revoked_sa = row_count;
  end if;

  return jsonb_build_object(
    'ok', true,
    'revoked_other_sessions', v_revoked,
    'revoked_other_student_affairs_sessions', v_revoked_sa,
    'kept_current_session', true
  );
end;
$function$;

revoke all on function public.app_update_general_admin_pin(text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.app_update_general_admin_pin(text, text, text, boolean)
  to service_role;

commit;
