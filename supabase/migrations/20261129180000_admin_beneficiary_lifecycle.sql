-- Secure, narrowly scoped deletion for beneficiary accounts.
-- Historical attendance, behavior, duty, and timetable records are intentionally preserved.
create or replace function public.admin_delete_beneficiary(
  p_name text,
  p_role text,
  p_actor_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  if p_name is null or length(btrim(p_name)) = 0 or length(p_name) > 120
     or p_role not in ('teacher', 'custom')
     or p_actor_name is null or length(btrim(p_actor_name)) = 0 then
    raise exception 'BENEFICIARY_INVALID_INPUT';
  end if;

  if p_name = p_actor_name or p_name = 'مدير النظام العام' then
    raise exception 'BENEFICIARY_PROTECTED_ACCOUNT';
  end if;

  -- Remove only authentication/session material for this exact account.
  delete from public.student_affairs_sessions
   where principal_name = p_name
     and principal_type in ('teacher', 'custom', 'admin');

  delete from public.app_sessions
   where principal_name = p_name
     and principal_type in ('teacher', 'custom', 'admin');

  delete from public.student_affairs_credentials
   where principal_name = p_name
     and principal_type in ('teacher', 'custom');

  -- Remove account-scoped access grants, not the records those grants referenced.
  delete from public.student_affairs_permissions
   where principal_name = p_name
     and principal_type in ('teacher', 'custom');

  delete from public.timetable_access_permissions
   where principal_name = p_name
     and principal_type in ('teacher', 'custom');

  delete from public.teachers
   where name = p_name and role = p_role;

  get diagnostics v_deleted = row_count;
  if v_deleted <> 1 then
    raise exception 'BENEFICIARY_NOT_FOUND';
  end if;

  return jsonb_build_object('ok', true, 'name', p_name, 'role', p_role);
end;
$$;

revoke all on function public.admin_delete_beneficiary(text, text, text) from public, anon, authenticated;
grant execute on function public.admin_delete_beneficiary(text, text, text) to service_role;

comment on function public.admin_delete_beneficiary(text, text, text) is
  'Deletes one teacher/custom beneficiary and their authentication grants/sessions only; preserves all historical school records.';
