-- Secure creation of a teacher/custom beneficiary through the authenticated Edge Function.
-- Browser roles never receive execute permission and never write credential columns directly.
create or replace function public.admin_create_beneficiary(
  p_principal_name text,
  p_principal_role text,
  p_permissions jsonb,
  p_pin_hash text,
  p_pin_salt text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permissions jsonb;
begin
  if p_principal_name is null
    or length(btrim(p_principal_name)) = 0
    or length(p_principal_name) > 200
    or p_principal_name <> btrim(p_principal_name)
    or p_principal_role is null
    or p_principal_role not in ('teacher', 'custom') then
    raise exception 'Invalid beneficiary identity' using errcode = '22023';
  end if;

  if p_permissions is null or jsonb_typeof(p_permissions) <> 'object' then
    raise exception 'A permissions object is required' using errcode = '22023';
  end if;

  if coalesce(p_permissions -> 'admin' = 'true'::jsonb, false)
    or coalesce(p_permissions -> 'additionalAdmin' = 'true'::jsonb, false) then
    raise exception 'Elevated administrator accounts cannot be created through ordinary beneficiary creation' using errcode = '42501';
  end if;

  if p_pin_hash is null or p_pin_hash !~ '^[a-f0-9]{64,128}$'
    or p_pin_salt is null or p_pin_salt !~ '^[a-f0-9]{16,128}$' then
    raise exception 'Invalid PIN credential material' using errcode = '22023';
  end if;

  -- Teacher accounts retain the existing forced-PIN-change flow. Custom users
  -- keep their established login behavior and do not receive this teacher-only flag.
  if p_principal_role = 'teacher' then
    v_permissions := jsonb_set(p_permissions, '{mustChangePin}', 'true'::jsonb, true);
  else
    v_permissions := p_permissions - 'mustChangePin';
  end if;

  insert into public.teachers(name, role, pin_hash, pin_salt, permissions)
  values (p_principal_name, p_principal_role, lower(p_pin_hash), lower(p_pin_salt), v_permissions);

  return jsonb_build_object(
    'ok', true,
    'action', 'created',
    'principal_name', p_principal_name,
    'principal_role', p_principal_role,
    'must_change_pin', p_principal_role = 'teacher'
  );
end;
$$;

revoke all on function public.admin_create_beneficiary(text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.admin_create_beneficiary(text, text, jsonb, text, text) to service_role;
comment on function public.admin_create_beneficiary(text, text, jsonb, text, text) is
  'Creates one teacher/custom beneficiary atomically. Callable only by service_role after Edge Function authorization; new teacher accounts must change their generated PIN at first login.';
