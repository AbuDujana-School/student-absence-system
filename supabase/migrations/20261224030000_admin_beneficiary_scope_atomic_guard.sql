-- Atomically protect academic-performance beneficiary grants at the database boundary.
-- The Edge Function supplies the allow flag only after authenticating the General System Admin.
-- This wrapper locks the beneficiary row before comparing the stored and requested scopes,
-- so a delegated administrator cannot race a concurrent General-Admin grant.
create or replace function public.admin_manage_beneficiary_academic_guarded(
  p_action text,
  p_principal_name text,
  p_principal_role text,
  p_permissions jsonb default null,
  p_pin_hash text default null,
  p_pin_salt text default null,
  p_allow_academic_scope_change boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing_permissions jsonb;
  v_existing_overrides jsonb;
  v_next_overrides jsonb;
begin
  if p_action in ('update', 'delete') then
    if p_action = 'update'
      and (p_permissions is null or jsonb_typeof(p_permissions) <> 'object') then
      raise exception 'A permissions object is required' using errcode = '22023';
    end if;

    if not coalesce(p_allow_academic_scope_change, false) then
      -- Lock the canonical row before checking either a permission update or a
      -- deletion. This prevents a concurrent admin grant from racing this action.
      select coalesce(permissions, '{}'::jsonb)
        into v_existing_permissions
        from public.teachers
       where name = p_principal_name
         and role = p_principal_role
       for update;

      if not found then
        raise exception 'Beneficiary not found' using errcode = 'P0002';
      end if;

      v_existing_overrides := case
        when jsonb_typeof(v_existing_permissions -> 'additionalAdminOverrides') = 'object'
          then v_existing_permissions -> 'additionalAdminOverrides'
        else '{}'::jsonb
      end;

      if p_action = 'delete' then
        -- Deleting the beneficiary would also revoke the General-Admin-owned
        -- academic entry grant. Require the General System Admin for that too.
        if (v_existing_permissions -> 'academicPerformance') = 'true'::jsonb
          or (v_existing_overrides -> 'academicPerformance') = 'true'::jsonb then
          raise exception 'Academic-performance access is managed by the General System Admin only'
            using errcode = '42501';
        end if;
      else
        v_next_overrides := case
          when jsonb_typeof(p_permissions -> 'additionalAdminOverrides') = 'object'
            then p_permissions -> 'additionalAdminOverrides'
          else '{}'::jsonb
        end;

        if (v_existing_permissions -> 'academicPerformance')
             is distinct from (p_permissions -> 'academicPerformance')
          or (v_existing_permissions -> 'academicPerformanceScope')
             is distinct from (p_permissions -> 'academicPerformanceScope')
          or (v_existing_overrides -> 'academicPerformance')
             is distinct from (v_next_overrides -> 'academicPerformance')
          or (v_existing_overrides -> 'academicPerformanceScope')
             is distinct from (v_next_overrides -> 'academicPerformanceScope')
          or (v_existing_overrides -> 'academicPerformanceExtraScopes')
             is distinct from (v_next_overrides -> 'academicPerformanceExtraScopes') then
          raise exception 'Academic-performance access is managed by the General System Admin only'
            using errcode = '42501';
        end if;
      end if;
    end if;
  end if;

  return public.admin_manage_beneficiary(
    p_action,
    p_principal_name,
    p_principal_role,
    p_permissions,
    p_pin_hash,
    p_pin_salt
  );
end;
$$;

revoke all on function public.admin_manage_beneficiary_academic_guarded(
  text, text, text, jsonb, text, text, boolean
) from public, anon, authenticated;
grant execute on function public.admin_manage_beneficiary_academic_guarded(
  text, text, text, jsonb, text, text, boolean
) to service_role;

comment on function public.admin_manage_beneficiary_academic_guarded(
  text, text, text, jsonb, text, text, boolean
) is
  'Atomically enforces General-System-Admin-only academic scope changes before delegating to the existing beneficiary update/delete transaction.';
