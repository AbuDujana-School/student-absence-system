-- Runs only in the isolated beneficiary_management_test database in CI.
do $$
begin
  if has_function_privilege('anon','public.admin_create_beneficiary(text,text,jsonb,text,text)','EXECUTE')
    or has_function_privilege('authenticated','public.admin_create_beneficiary(text,text,jsonb,text,text)','EXECUTE')
    or not has_function_privilege('service_role','public.admin_create_beneficiary(text,text,jsonb,text,text)','EXECUTE') then
    raise exception 'Beneficiary creation RPC grants are not restricted to service_role';
  end if;
end $$;

set role service_role;

select public.admin_create_beneficiary(
  'beneficiary-new-teacher',
  'teacher',
  '{"attendance":true,"behavior":true,"mustChangePin":false}'::jsonb,
  repeat('a',64),
  repeat('b',32)
);
select public.admin_create_beneficiary(
  'beneficiary-new-custom',
  'custom',
  '{"students":true,"reports":false}'::jsonb,
  repeat('c',64),
  repeat('d',32)
);

do $$
declare
  v_teacher_count integer;
  v_custom_count integer;
begin
  select count(*) into v_teacher_count
    from public.teachers
   where name='beneficiary-new-teacher' and role='teacher'
     and pin_hash=repeat('a',64) and pin_salt=repeat('b',32)
     and permissions->>'attendance'='true'
     and permissions->>'mustChangePin'='true';
  select count(*) into v_custom_count
    from public.teachers
   where name='beneficiary-new-custom' and role='custom'
     and pin_hash=repeat('c',64) and pin_salt=repeat('d',32)
     and permissions->>'students'='true'
     and permissions->>'mustChangePin'='true';
  if v_teacher_count <> 1 or v_custom_count <> 1 then
    raise exception 'Teacher/custom beneficiary creation or forced first-login PIN change failed';
  end if;

  begin
    perform public.admin_create_beneficiary(
      'beneficiary-elevated',
      'teacher',
      '{"admin":true,"additionalAdmin":true}'::jsonb,
      repeat('e',64),
      repeat('f',32)
    );
    raise exception 'Elevated administrator creation unexpectedly succeeded';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.admin_create_beneficiary(
      'beneficiary-invalid-pin',
      'teacher',
      '{"attendance":true}'::jsonb,
      'not-a-pin-hash',
      repeat('1',32)
    );
    raise exception 'Invalid PIN material unexpectedly succeeded';
  exception when invalid_parameter_value then
    null;
  end;

  begin
    perform public.admin_create_beneficiary(
      'beneficiary-new-teacher',
      'teacher',
      '{"attendance":true}'::jsonb,
      repeat('1',64),
      repeat('2',32)
    );
    raise exception 'Duplicate beneficiary creation unexpectedly succeeded';
  exception when unique_violation then
    null;
  end;

  if exists (select 1 from public.teachers where name='beneficiary-elevated')
    or exists (select 1 from public.teachers where name='beneficiary-invalid-pin') then
    raise exception 'Rejected beneficiary creation left a row behind';
  end if;
end $$;

reset role;
select 'isolated beneficiary creation checks passed' as result;
