-- Runs only against the disposable PostgreSQL beneficiary-management database.
insert into public.teachers(name,role,pin_hash,pin_salt,permissions)
values (
  'academic-scope-target','teacher',repeat('a',64),repeat('b',32),
  '{"academicPerformance":false,"academicPerformanceScope":"assigned","additionalAdminOverrides":{"academicPerformance":false,"academicPerformanceScope":"assigned"}}'::jsonb
);
insert into public.teachers(name,role,pin_hash,pin_salt,permissions)
values
  ('academic-scope-delete-top','teacher',repeat('c',64),repeat('d',32),
   '{"academicPerformance":true,"academicPerformanceScope":"assigned"}'::jsonb),
  ('academic-scope-delete-nested','teacher',repeat('e',64),repeat('f',32),
   '{"academicPerformance":false,"academicPerformanceScope":"assigned","additionalAdminOverrides":{"academicPerformance":true,"academicPerformanceScope":"school_read"}}'::jsonb),
  ('academic-scope-delete-admin','teacher',repeat('1',64),repeat('2',32),
   '{"academicPerformance":true,"academicPerformanceScope":"school_read"}'::jsonb);

set role service_role;

-- Non-academic permission changes remain available while all academic-scope fields are preserved.
select public.admin_manage_beneficiary_academic_guarded(
  'update','academic-scope-target','teacher',
  '{"academicPerformance":false,"academicPerformanceScope":"assigned","additionalAdminOverrides":{"academicPerformance":false,"academicPerformanceScope":"assigned"},"attendance":true}'::jsonb,
  null,null,false
);

do $$
begin
  begin
    perform public.admin_manage_beneficiary_academic_guarded(
      'update','academic-scope-target','teacher',
      '{"academicPerformance":true,"academicPerformanceScope":"school_read","additionalAdminOverrides":{"academicPerformance":false,"academicPerformanceScope":"assigned"}}'::jsonb,
      null,null,false
    );
    raise exception 'Delegated academic entry escalation unexpectedly succeeded';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.admin_manage_beneficiary_academic_guarded(
      'update','academic-scope-target','teacher',
      '{"academicPerformance":false,"academicPerformanceScope":"assigned","additionalAdminOverrides":{"academicPerformance":true,"academicPerformanceScope":"school_read"}}'::jsonb,
      null,null,false
    );
    raise exception 'Nested delegated academic scope escalation unexpectedly succeeded';
  exception when insufficient_privilege then
    null;
  end;
end
$$;

do $$
begin
  begin
    perform public.admin_manage_beneficiary_academic_guarded(
      'delete','academic-scope-delete-top','teacher',null,null,null,false
    );
    raise exception 'Delegated deletion of a direct academic beneficiary unexpectedly succeeded';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.admin_manage_beneficiary_academic_guarded(
      'delete','academic-scope-delete-nested','teacher',null,null,null,false
    );
    raise exception 'Delegated deletion of a nested academic beneficiary unexpectedly succeeded';
  exception when insufficient_privilege then
    null;
  end;
end
$$;

do $$
begin
  if not exists(select 1 from public.teachers where name='academic-scope-delete-top' and role='teacher')
    or not exists(select 1 from public.teachers where name='academic-scope-delete-nested' and role='teacher') then
    raise exception 'A rejected beneficiary deletion removed an academic-granted account';
  end if;
end
$$;

-- General Admin may delete an academic-granted beneficiary after explicit authorization.
select public.admin_manage_beneficiary_academic_guarded(
  'delete','academic-scope-delete-admin','teacher',null,null,null,true
);

do $$
begin
  if exists(select 1 from public.teachers where name='academic-scope-delete-admin' and role='teacher') then
    raise exception 'General Admin-authorized beneficiary deletion was not applied';
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1 from public.teachers
     where name='academic-scope-target'
       and permissions ->> 'academicPerformance' = 'false'
       and permissions ->> 'academicPerformanceScope' = 'assigned'
       and permissions -> 'additionalAdminOverrides' =
         '{"academicPerformance":false,"academicPerformanceScope":"assigned"}'::jsonb
       and permissions ->> 'attendance' = 'true'
  ) then
    raise exception 'Rejected academic-scope updates changed the stored beneficiary permissions';
  end if;
end
$$;

-- The authenticated General System Admin is the only caller allowed to change the protected fields.
select public.admin_manage_beneficiary_academic_guarded(
  'update','academic-scope-target','teacher',
  '{"academicPerformance":true,"academicPerformanceScope":"school_read","academicPerformanceExtraScopes":[],"additionalAdminOverrides":{"academicPerformance":true,"academicPerformanceScope":"school_read","academicPerformanceExtraScopes":[]},"attendance":true}'::jsonb,
  null,null,true
);

do $$
begin
  if not exists (
    select 1 from public.teachers
     where name='academic-scope-target'
       and permissions ->> 'academicPerformance' = 'true'
       and permissions ->> 'academicPerformanceScope' = 'school_read'
       and permissions -> 'additionalAdminOverrides' =
         '{"academicPerformance":true,"academicPerformanceScope":"school_read","academicPerformanceExtraScopes":[]}'::jsonb
  ) then
    raise exception 'General Admin academic scope update was not applied';
  end if;
end
$$;

-- A delegated beneficiary manager may still update unrelated permissions on an
-- actively granted account, provided every academic field remains identical.
select public.admin_manage_beneficiary_academic_guarded(
  'update','academic-scope-target','teacher',
  '{"academicPerformance":true,"academicPerformanceScope":"school_read","academicPerformanceExtraScopes":[],"additionalAdminOverrides":{"academicPerformance":true,"academicPerformanceScope":"school_read","academicPerformanceExtraScopes":[]},"attendance":false}'::jsonb,
  null,null,false
);

do $$
begin
  if not exists (
    select 1 from public.teachers
     where name='academic-scope-target'
       and permissions ->> 'academicPerformance' = 'true'
       and permissions ->> 'academicPerformanceScope' = 'school_read'
       and permissions -> 'academicPerformanceExtraScopes' = '[]'::jsonb
       and permissions -> 'additionalAdminOverrides' ->> 'academicPerformance' = 'true'
       and permissions -> 'additionalAdminOverrides' ->> 'academicPerformanceScope' = 'school_read'
       and permissions -> 'additionalAdminOverrides' -> 'academicPerformanceExtraScopes' = '[]'::jsonb
       and permissions ->> 'attendance' = 'false'
  ) then
    raise exception 'Unrelated beneficiary update either changed the academic grant or was not applied';
  end if;
end
$$;

reset role;
select 'atomic academic beneficiary scope guard checks passed' as result;
