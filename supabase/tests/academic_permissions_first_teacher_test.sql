-- Disposable database only. Synthetic department and timetable fixtures; all changes roll back.
begin;
do $$
declare
  v_timetable uuid;
  v_subject uuid;
  v_first_id bigint;
  v_second_id bigint;
  v_context jsonb;
  v_scope jsonb;
  v_pairs text[];
  v_count integer;
  v_merits jsonb;
begin
  insert into public.classes(name) values('1/9'),('2/9'),('1/10')
  on conflict(name) do nothing;

  insert into academic_performance.academic_subjects(name,normalized_name,created_by)
  values('fixture-arabic-department','fixture-arabic-department','fixture')
  returning id into v_subject;

  update public.timetable_weekly_versions set status='superseded'
   where status='active';
  insert into public.timetable_weekly_versions(id,version,status,activated_at)
  values(gen_random_uuid(),9100,'active',clock_timestamp())
  returning id into v_timetable;

  -- Missing optional scope flags are not a first-teacher designation.
  -- Exercise both INSERT and UPDATE before any active timetable rows exist.
  insert into public.teachers(id,name,role,permissions) values
    (991107,'__academic_ordinary_no_scope','teacher','{}'::jsonb),
    (991108,'__academic_ordinary_false_scope','teacher',
      jsonb_build_object('category','قسم اللغة العربية','academicPerformance',true,
                         'academicPerformanceFirstTeacher',false,'academicPerformanceSchoolwide',false));
  update public.teachers set permissions=jsonb_build_object('category','قسم اللغة العربية','academicPerformance',true)
    where id=991107;
  if exists(select 1 from public.teachers where id in (991107,991108)
    and (permissions->>'academicPerformanceFirstTeacher'='true'
      or permissions->>'academicPerformanceSchoolwide'='true')) then
    raise exception 'ordinary teacher unexpectedly acquired expanded academic scope';
  end if;

  insert into public.teachers(id,name,role,permissions) values
    (991101,'__academic_first_teacher_a','teacher',jsonb_build_object('category','قسم اللغة العربية','academicPerformance',true)),
    (991102,'__academic_first_teacher_b','teacher',jsonb_build_object('category','قسم اللغة العربية','academicPerformance',true)),
    (991103,'__academic_other_department','teacher',jsonb_build_object('category','قسم الرياضيات','academicPerformance',true));

  select id into v_first_id from public.teachers where name='__academic_first_teacher_a';
  select id into v_second_id from public.teachers where name='__academic_first_teacher_b';

  insert into public.timetable_weekly_cells(
    version_id,teacher_source_name,matched_teacher_name,match_status,weekday,period,
    cell_status,class_sections,subject,source_data
  ) values
    (v_timetable,'__academic_first_teacher_a','__academic_first_teacher_a','matched','الأحد',1,'teaching','["1/9"]','fixture-arabic-department','{}'),
    (v_timetable,'__academic_first_teacher_b','__academic_first_teacher_b','matched','الأحد',2,'teaching','["2/9"]','fixture-arabic-department','{}'),
    (v_timetable,'__academic_first_teacher_b','__academic_first_teacher_b','matched','الأحد',3,'teaching','["1/10"]','fixture-arabic-department','{}'),
    (v_timetable,'__academic_other_department','__academic_other_department','matched','الأحد',4,'teaching','["1/9"]','fixture-math-department','{}');

  if not ('fixture-arabic-department'=any(public.academic_performance_get_department_subject_names('قسم اللغة العربية'))) then
    raise exception 'department subject inference failed';
  end if;
  if 'fixture-math-department'=any(public.academic_performance_get_department_subject_names('قسم اللغة العربية')) then
    raise exception 'department inference leaked a different specialty';
  end if;

  update public.teachers
     set permissions=jsonb_set(
       jsonb_set(permissions,'{academicPerformanceFirstTeacher}','true'::jsonb,true),
       '{academicPerformanceScope}','"subject_wide"'::jsonb,true
     )
   where id=v_first_id;

  v_context:=public.academic_performance_get_request_context(v_first_id,'__academic_first_teacher_a',false,false,true);
  v_scope:=v_context->'scope';
  select array_agg(value order by value) into v_pairs
    from jsonb_array_elements_text(v_scope->'class_subjects') item(value);
  if not (v_scope->'classes' @> jsonb_build_array('1/9','2/9','1/10'))
     or jsonb_array_length(v_scope->'class_subjects')<>3 then
    raise exception 'first teacher did not receive all actual department class-subject pairs: %',v_scope;
  end if;

  -- First-teacher analytics expand across the specialty, but subject certificates
  -- remain restricted to the selected teacher's own active timetable assignments.
  if jsonb_array_length(coalesce(v_scope->'certificate_class_subjects','[]'::jsonb))<>1
     or not (v_scope->'certificate_class_subjects' @> jsonb_build_array(
       '1/9'||chr(31)||'fixture-arabic-department'
     )) then
    raise exception 'first-teacher certificate scope exceeded personal timetable assignments: %',v_scope->'certificate_class_subjects';
  end if;

  -- Selecting another teacher in the same specialty automatically transfers
  -- the designation, while retaining the previous teacher's ordinary entry.
  update public.teachers
     set permissions=jsonb_set(
       jsonb_set(permissions,'{academicPerformanceFirstTeacher}','true'::jsonb,true),
       '{academicPerformanceScope}','"subject_wide"'::jsonb,true
     )
   where id=v_second_id;

  select count(*) into v_count
    from public.teachers
   where role='teacher'
     and lower(btrim(permissions->>'category'))=lower('قسم اللغة العربية')
     and coalesce(permissions->>'academicPerformanceFirstTeacher','false')='true';
  if v_count<>1 then raise exception 'more than one first teacher remains in the same specialty'; end if;
  if not coalesce((select (permissions->>'academicPerformanceFirstTeacher')::boolean
                    from public.teachers where id=v_second_id),false) then
    raise exception 'new first teacher was not retained';
  end if;
  if coalesce((select (permissions->>'academicPerformanceFirstTeacher')::boolean
                from public.teachers where id=v_first_id),true) then
    raise exception 'previous first teacher was not demoted';
  end if;
  if (select permissions->>'academicPerformanceScope' from public.teachers where id=v_first_id)<>'assigned' then
    raise exception 'previous first teacher did not return to assigned scope';
  end if;
  -- The former first teacher's certificate scope falls back to their own
  -- personal timetable pairs after the designation is transferred.
  v_context:=public.academic_performance_get_request_context(v_first_id,'__academic_first_teacher_a',false,false,true);
  if jsonb_array_length(coalesce(v_context->'scope'->'certificate_class_subjects','[]'::jsonb))<>1
     or not (v_context->'scope'->'certificate_class_subjects' @> jsonb_build_array('1/9'||chr(31)||'fixture-arabic-department')) then
    raise exception 'former first teacher retained an expanded certificate scope: %',v_context->'scope'->'certificate_class_subjects';
  end if;
  -- The newly designated first teacher also receives only their own live teaching pairs.
  v_context:=public.academic_performance_get_request_context(v_second_id,'__academic_first_teacher_b',false,false,true);
  if jsonb_array_length(coalesce(v_context->'scope'->'certificate_class_subjects','[]'::jsonb))<>2
     or not (v_context->'scope'->'certificate_class_subjects' @> jsonb_build_array(
       '2/9'||chr(31)||'fixture-arabic-department',
       '1/10'||chr(31)||'fixture-arabic-department'
     )) then
    raise exception 'new first teacher certificate scope exceeded personal timetable assignments: %',v_context->'scope'->'certificate_class_subjects';
  end if;

  -- A technical teacher may still receive explicit school-wide read access,
  -- but this is not a first-teacher designation and needs no timetable subject.
  insert into public.teachers(id,name,role,permissions)
  values(991105,'__academic_technical_schoolwide','teacher',
    jsonb_build_object('category','فني','academicPerformance',true,'academicPerformanceSchoolwide',true));
  if not coalesce((select (permissions->>'academicPerformanceSchoolwide')::boolean
                    from public.teachers where id=991105),false) then
    raise exception 'technical teacher schoolwide read permission was not accepted';
  end if;
  v_context:=public.academic_performance_get_request_context(991105,'__academic_technical_schoolwide',false,false);
  if coalesce((v_context->'grant'->>'is_schoolwide_reader')::boolean,false) is not true then
    raise exception 'schoolwide flag did not create the schoolwide read scope';
  end if;

  -- Expanded academic scope must never be stored without the main module entry grant.
  begin
    insert into public.teachers(id,name,role,permissions)
    values(991106,'__academic_schoolwide_without_entry','teacher',
      jsonb_build_object('category','قسم الإدارة','academicPerformanceSchoolwide',true));
    raise exception 'schoolwide read without academic entry was unexpectedly accepted';
  exception when others then
    if sqlerrm not in ('ACADEMIC_FIRST_TEACHER_ENTRY_REQUIRED') then raise; end if;
  end;

  -- A specialty with no active Grade 9-12 subject assignment cannot appoint a first teacher.
  begin
    insert into public.teachers(id,name,role,permissions)
    values(991104,'__academic_non_teaching_first','teacher',
      jsonb_build_object('category','فني','academicPerformance',true,'academicPerformanceFirstTeacher',true));
    raise exception 'non-teaching category unexpectedly accepted as first teacher';
  exception when others then
    if sqlerrm not in ('ACADEMIC_FIRST_TEACHER_CATEGORY_NOT_ELIGIBLE') then raise; end if;
  end;

  -- Subject certificate service fails closed until an official class approval exists.
  v_merits:=public.academic_assessment_get_subject_merits(gen_random_uuid(),'1/9',v_subject);
  if v_merits->>'status'<>'not_approved' then
    raise exception 'subject merit certificate was returned without a class approval: %',v_merits;
  end if;
end;
$$;
rollback;
