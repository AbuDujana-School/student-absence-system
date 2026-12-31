-- Review-only follow-up to the applied academic permissions migration.
-- Missing optional scope fields must be false, not SQL NULL. No rows, grants,
-- trigger bindings, roles, PINs or permission values are changed by this candidate.
-- Do not apply to production without explicit approval and drift review.
begin;
create or replace function public.enforce_one_academic_first_teacher_per_specialty()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
declare
  v_category text;
  v_subjects text[];
  v_old public.teachers%rowtype;
  v_old_permissions jsonb;
  v_old_overrides jsonb;
  v_first_teacher boolean := false;
  v_schoolwide boolean := false;
begin
  v_first_teacher:=coalesce((new.permissions->>'academicPerformanceFirstTeacher')::boolean,false)
    or coalesce((new.permissions->'additionalAdminOverrides'->>'academicPerformanceFirstTeacher')::boolean,false);
  v_schoolwide:=coalesce((new.permissions->>'academicPerformanceSchoolwide')::boolean,false)
    or coalesce((new.permissions->'additionalAdminOverrides'->>'academicPerformanceSchoolwide')::boolean,false)
    or coalesce(new.permissions->>'academicPerformanceScope'='school_read',false)
    or coalesce(new.permissions->'additionalAdminOverrides'->>'academicPerformanceScope'='school_read',false);

  if new.role<>'teacher' then
    if v_first_teacher then
      raise exception 'ACADEMIC_FIRST_TEACHER_REQUIRES_TEACHER';
    end if;
    return new;
  end if;

  if not (v_first_teacher or v_schoolwide) then
    return new;
  end if;

  if not (
    coalesce((new.permissions->>'academicPerformance')::boolean,false)
    or coalesce((new.permissions->'additionalAdminOverrides'->>'academicPerformance')::boolean,false)
  ) then
    raise exception 'ACADEMIC_FIRST_TEACHER_ENTRY_REQUIRED';
  end if;
  if v_first_teacher and v_schoolwide then
    raise exception 'ACADEMIC_FIRST_TEACHER_SCOPE_CONFLICT';
  end if;

  -- School-wide read access is an independent capability. It does not depend
  -- on teaching specialty or a matching timetable assignment.
  if v_schoolwide and not v_first_teacher then
    return new;
  end if;

  v_category:=btrim(coalesce(new.permissions->>'category',''));
  if v_category='' then
    raise exception 'ACADEMIC_FIRST_TEACHER_SPECIALTY_REQUIRED';
  end if;
  if regexp_replace(lower(v_category),'\s+','','g') ~ '(فني|الدعم|إدار|ادار|خدمات|شؤون)' then
    raise exception 'ACADEMIC_FIRST_TEACHER_CATEGORY_NOT_ELIGIBLE';
  end if;

  -- Serialize assignments by specialty. A later selection transfers the title
  -- and returns the previous teacher to their ordinary timetable scope.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(lower(regexp_replace(v_category,'\s+',' ','g')),0)
  );

  v_subjects:=public.academic_performance_get_department_subject_names(v_category);
  if coalesce(cardinality(v_subjects),0)=0 then
    raise exception 'ACADEMIC_FIRST_TEACHER_NO_TIMETABLE_SUBJECT';
  end if;

  for v_old in
    select t.* from public.teachers t
     where t.role='teacher' and t.id<>new.id
       and lower(regexp_replace(btrim(coalesce(t.permissions->>'category','')),'\s+',' ','g'))
         =lower(regexp_replace(v_category,'\s+',' ','g'))
       and (
         coalesce((t.permissions->>'academicPerformanceFirstTeacher')::boolean,false)
         or coalesce((t.permissions->'additionalAdminOverrides'->>'academicPerformanceFirstTeacher')::boolean,false)
       )
     for update
  loop
    v_old_permissions:=coalesce(v_old.permissions,'{}'::jsonb);
    v_old_permissions:=jsonb_set(v_old_permissions,'{academicPerformanceFirstTeacher}','false'::jsonb,true);
    v_old_permissions:=jsonb_set(v_old_permissions,'{academicPerformanceSchoolwide}','false'::jsonb,true);
    v_old_permissions:=jsonb_set(v_old_permissions,'{academicPerformanceScope}','"assigned"'::jsonb,true);
    if jsonb_typeof(v_old_permissions->'additionalAdminOverrides')='object' then
      v_old_overrides:=v_old_permissions->'additionalAdminOverrides';
      v_old_overrides:=jsonb_set(v_old_overrides,'{academicPerformanceFirstTeacher}','false'::jsonb,true);
      v_old_overrides:=jsonb_set(v_old_overrides,'{academicPerformanceSchoolwide}','false'::jsonb,true);
      v_old_overrides:=jsonb_set(v_old_overrides,'{academicPerformanceScope}','"assigned"'::jsonb,true);
      v_old_permissions:=jsonb_set(v_old_permissions,'{additionalAdminOverrides}',v_old_overrides,true);
    end if;
    update public.teachers set permissions=v_old_permissions where id=v_old.id;
  end loop;

  return new;
end;
$$;
commit;
