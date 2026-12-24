-- Runs only against the disposable PostgreSQL beneficiary-management database.
insert into public.teachers(name,role,pin_hash,pin_salt,permissions)
values (
  'academic-scope-target','teacher',repeat('a',64),repeat('b',32),
  '{"academicPerformance":false,"academicPerformanceScope":"assigned","additionalAdminOverrides":{"academicPerformance":false,"academicPerformanceScope":"assigned"}}'::jsonb
);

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
  '{"academicPerformance":true,"academicPerformanceScope":"school_read","additionalAdminOverrides":{"academicPerformance":true,"academicPerformanceScope":"school_read"},"attendance":true}'::jsonb,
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
         '{"academicPerformance":true,"academicPerformanceScope":"school_read"}'::jsonb
  ) then
    raise exception 'General Admin academic scope update was not applied';
  end if;
end
$$;

reset role;
select 'atomic academic beneficiary scope guard checks passed' as result;
