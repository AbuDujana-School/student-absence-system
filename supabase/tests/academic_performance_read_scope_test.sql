-- Read-only academic delegation regression coverage.
-- Executed only after the complete academic schema test in a disposable PostgreSQL database.
do $$
declare
  v_context jsonb;
  v_school_scope jsonb;
  v_pair_count integer;
  v_active_timetable_id uuid;
begin
  -- School-wide readers receive every actual teaching class-subject pair,
  -- even where the teacher-name match is still unresolved. This does not widen
  -- any teacher's personal scope.
  insert into academic_performance.academic_subjects(name,normalized_name,aliases,created_by,is_active)
  values('التاريخ',academic_performance.normalize_student_name('التاريخ'),'{}'::text[],'اختبار نطاق القراءة',true)
  on conflict(normalized_name) do update set is_active=true;

  select id into strict v_active_timetable_id from public.timetable_weekly_versions
   where status='active' order by activated_at desc nulls last limit 1;
  insert into public.timetable_weekly_cells(
    version_id,teacher_source_name,matched_teacher_name,match_status,
    weekday,period,cell_status,class_sections,subject,source_data
  ) values(
    v_active_timetable_id,'اسم غير مطابق',null,'unmatched',
    'الخميس',7,'teaching','["1/9"]'::jsonb,'التاريخ','{}'::jsonb
  );

  -- Historical published schedules remain readable in a school-wide archive
  -- even if a subject no longer appears in the currently active timetable.
  insert into public.timetable_weekly_versions(
    id,version,status,activated_at
  ) values(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',2,'superseded',now()-interval '30 days'
  );
  insert into public.timetable_weekly_cells(
    version_id,teacher_source_name,matched_teacher_name,match_status,
    weekday,period,cell_status,class_sections,subject,source_data
  ) values(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','معلم سابق','معلم سابق','matched',
    'الأربعاء',6,'teaching','["1/9"]'::jsonb,'التاريخ القديم','{}'::jsonb
  );

  v_school_scope:=public.academic_performance_get_school_read_scope();
  if jsonb_array_length(v_school_scope->'classes') < 5 then
    raise exception 'School-wide reader did not receive all school classes: %',v_school_scope;
  end if;
  if not (v_school_scope->'class_subjects' ? ('1/11'||chr(31)||'الجغرافيا الإقتصادية')) then
    raise exception 'School-wide reader did not receive an exact active timetable pair: %',v_school_scope;
  end if;
  if v_school_scope->'class_subjects' ? ('1/9'||chr(31)||'الجغرافيا الإقتصادية') then
    raise exception 'School-wide reader scope manufactured a class-subject cross product: %',v_school_scope;
  end if;
  if not (v_school_scope->'class_subjects' ? ('1/9'||chr(31)||'التاريخ')) then
    raise exception 'A teaching subject disappeared from school-wide reads because its teacher name was not matched: %',v_school_scope;
  end if;
  if not (v_school_scope->'class_subjects' ? ('1/9'||chr(31)||'التاريخ القديم')) then
    raise exception 'A previously published subject disappeared from school-wide historical reads: %',v_school_scope;
  end if;

  -- A custom manager/deputy account gains school-wide view only from the
  -- explicit scope flag saved by General Admin in Beneficiaries > Permissions.
  insert into public.teachers(id,name,role,permissions)
  values(9701,'قارئ مدرسي مخصص','custom',
    '{"academicPerformance":true,"academicPerformanceScope":"school_read"}'::jsonb);
  v_context:=public.academic_performance_get_request_context(9701,'قارئ مدرسي مخصص',false,false);
  if v_context->'grant'->>'is_schoolwide_reader'<>'true'
     or v_context->'grant'->>'can_import'<>'false'
     or v_context->'grant'->>'can_approve'<>'false'
     or jsonb_array_length(v_context->'scope'->'classes') < 5
     or jsonb_array_length(v_context->'scope'->'class_subjects') < 1 then
    raise exception 'Custom school-wide account did not receive read-only school scope: %',v_context;
  end if;

  -- A custom account cannot infer the school-wide scope from its role or
  -- from a blank/assigned selector. It requires the explicit school_read flag.
  insert into public.teachers(id,name,role,permissions)
  values(9702,'مستخدم مخصص بلا تفويض','custom',
    '{"academicPerformance":true,"academicPerformanceScope":"assigned"}'::jsonb);
  v_context:=public.academic_performance_get_request_context(9702,'مستخدم مخصص بلا تفويض',false,false);
  if coalesce(v_context->'grant'->>'is_schoolwide_reader','false')='true'
     or jsonb_array_length(v_context->'scope'->'classes')<>0 then
    raise exception 'Custom assigned scope was widened without an explicit grant: %',v_context;
  end if;

  -- A principal or deputy may use a normal teacher-role beneficiary.
  -- The explicit school_read grant still grants only school-wide reading,
  -- never import, approval, or administration capabilities.
  insert into public.teachers(id,name,role,permissions)
  values(9706,'مدير مدرسة بحساب معلم','teacher',
    '{"academicPerformance":true,"academicPerformanceScope":"school_read"}'::jsonb);
  v_context:=public.academic_performance_get_request_context(9706,'مدير مدرسة بحساب معلم',false,false);
  if v_context->'grant'->>'is_schoolwide_reader'<>'true'
     or v_context->'grant'->>'is_subject_wide_reader'<>'false'
     or v_context->'grant'->>'can_import'<>'false'
     or v_context->'grant'->>'can_approve'<>'false'
     or jsonb_array_length(v_context->'scope'->'classes') < 5
     or not (v_context->'scope'->'class_subjects' ? ('1/11'||chr(31)||'الجغرافيا الإقتصادية'))
     or v_context->'scope'->'class_subjects' ? ('1/9'||chr(31)||'الجغرافيا الإقتصادية') then
    raise exception 'Teacher-role school reader did not receive exact read-only school scope: %',v_context;
  end if;

  -- An additional administrator's explicit academic override also works,
  -- but it does not derive school-wide scope unless the General Admin saved
  -- the explicit scope selector on the beneficiary permission record.
  insert into public.teachers(id,name,role,permissions)
  values(9707,'مساعد مدير بحساب إداري مفوض','teacher',
    '{"additionalAdmin":true,"academicPerformance":true,"academicPerformanceScope":"school_read","additionalAdminOverrides":{"academicPerformance":true,"academicPerformanceScope":"school_read"}}'::jsonb);
  v_context:=public.academic_performance_get_request_context(9707,'مساعد مدير بحساب إداري مفوض',false,false);
  if v_context->'grant'->>'is_schoolwide_reader'<>'true'
     or v_context->'grant'->>'can_import'<>'false'
     or v_context->'grant'->>'can_approve'<>'false'
     or jsonb_array_length(v_context->'scope'->'class_subjects') < 1 then
    raise exception 'Delegated administrator school-read grant was not read-only: %',v_context;
  end if;

  -- A legacy import/approval grant, including a legacy subject-leader flag,
  -- cannot restore write privileges or widen the teacher beyond exact pairs
  -- in the active timetable.
  insert into academic_performance.teacher_access(
    teacher_id,teacher_name_snapshot,can_view,can_import,can_approve,
    is_subject_leader,allowed_subject_names,updated_by
  ) values(
    7,'معلم اختبار',true,true,true,true,array['الرياضيات'],'اختبار حدود القراءة فقط'
  )
  on conflict(teacher_id) do update set
    teacher_name_snapshot=excluded.teacher_name_snapshot,
    can_view=excluded.can_view,can_import=excluded.can_import,
    can_approve=excluded.can_approve,is_subject_leader=excluded.is_subject_leader,
    allowed_subject_names=excluded.allowed_subject_names,updated_by=excluded.updated_by;

  v_context:=public.academic_performance_get_request_context(7,'معلم اختبار',false,false);
  if v_context->'grant'->>'can_import'<>'false'
     or v_context->'grant'->>'can_approve'<>'false'
     or v_context->'grant'->>'is_subject_leader'<>'false' then
    raise exception 'Legacy teacher write grants were not neutralized: %',v_context;
  end if;
  if jsonb_array_length(v_context->'scope'->'classes')<>1
     or not (v_context->'scope'->'class_subjects' ? ('1/11'||chr(31)||'الجغرافيا الإقتصادية'))
     or not (v_context->'scope'->'class_subjects' ? ('1/11'||chr(31)||'المهارات الحياتية'))
     or (v_context->'scope'->'class_subjects' ? ('1/11'||chr(31)||'الرياضيات')) then
    raise exception 'Teacher scope does not match exact active timetable assignments: %',v_context;
  end if;

  -- Additional-admin status plus an entry override is not an implicit
  -- school-wide grant and cannot restore the old subject-leader expansion.
  insert into public.teachers(id,name,role,permissions)
  values(9703,'إداري إضافي بلا نطاق شامل','teacher',
    '{"additionalAdmin":true,"additionalAdminOverrides":{"academicPerformance":true},"academicPerformanceScope":"assigned"}'::jsonb);
  v_context:=public.academic_performance_get_request_context(9703,'إداري إضافي بلا نطاق شامل',false,false);
  if coalesce(v_context->'grant'->>'is_schoolwide_reader','false')='true'
     or jsonb_array_length(v_context->'scope'->'classes')<>0 then
    raise exception 'Additional-admin status inferred a school-wide academic scope: %',v_context;
  end if;

  -- First-teacher subject-wide scope is explicitly granted, but only for the
  -- subject(s) the teacher personally teaches in the current timetable.
  insert into public.teachers(id,name,role,permissions)
  values(9704,'معلم أول اختبار','teacher',
    '{"academicPerformance":true,"academicPerformanceScope":"subject_wide"}'::jsonb);

  insert into public.timetable_weekly_cells(
    version_id,teacher_source_name,matched_teacher_name,match_status,
    weekday,period,cell_status,class_sections,subject,source_data
  ) values
    (v_active_timetable_id,'نطاق معلم أول عربي','معلم أول اختبار','matched',
     'الأحد',8,'teaching','["1/9"]'::jsonb,'اللغة العربية','{}'::jsonb),
    (v_active_timetable_id,'نطاق عربي 10','معلم عربي آخر','matched',
     'الأحد',7,'teaching','["10/2"]'::jsonb,'اللغة العربية','{}'::jsonb),
    (v_active_timetable_id,'نطاق عربي 11','معلم عربي آخر','matched',
     'الاثنين',7,'teaching','["1/11"]'::jsonb,'اللغة العربية','{}'::jsonb),
    (v_active_timetable_id,'نطاق عربي 12','معلم عربي آخر','matched',
     'الثلاثاء',7,'teaching','["1/12"]'::jsonb,'اللغة العربية','{}'::jsonb),
    (v_active_timetable_id,'نطاق رياضيات 10','معلم رياضيات آخر','matched',
     'الأربعاء',7,'teaching','["10/2"]'::jsonb,'الرياضيات','{}'::jsonb);

  v_context:=public.academic_performance_get_request_context(9704,'معلم أول اختبار',false,false);
  if v_context->'grant'->>'is_subject_wide_reader'<>'true'
     or v_context->'grant'->>'is_schoolwide_reader'<>'false'
     or v_context->'grant'->>'can_import'<>'false'
     or v_context->'grant'->>'can_approve'<>'false'
     or jsonb_array_length(v_context->'scope'->'subjects')<>1
     or v_context->'scope'->'subjects'->>0<>'اللغة العربية'
     or jsonb_array_length(v_context->'scope'->'classes')<4
     or not (v_context->'scope'->'class_subjects' ? ('10/2'||chr(31)||'اللغة العربية'))
     or not (v_context->'scope'->'class_subjects' ? ('1/11'||chr(31)||'اللغة العربية'))
     or not (v_context->'scope'->'class_subjects' ? ('1/12'||chr(31)||'اللغة العربية'))
     or (v_context->'scope'->'class_subjects' ? ('10/2'||chr(31)||'الرياضيات'))
     or (v_context->'scope'->'class_subjects' ? ('1/12'||chr(31)||'الكيمياء')) then
    raise exception 'First-teacher subject-wide scope widened beyond the assigned subject or missed another grade: %',v_context;
  end if;

  -- A normal teacher keeps their exact assigned pair, plus only the manually
  -- selected extra pairs that exist in the active timetable.
  insert into public.teachers(id,name,role,permissions)
  values(9705,'معلم إضافات اختبار','teacher',
    jsonb_build_object(
      'academicPerformance',true,
      'academicPerformanceScope','assigned',
      'academicPerformanceExtraScopes',jsonb_build_array(
        '10/2'||chr(31)||'اللغة العربية',
        '10/2'||chr(31)||'الرياضيات',
        '1/10'||chr(31)||'مادة غير موجودة',
        '2/9'||chr(31)||'اللغة العربية'
      )
    ));

  insert into public.timetable_weekly_cells(
    version_id,teacher_source_name,matched_teacher_name,match_status,
    weekday,period,cell_status,class_sections,subject,source_data
  ) values
    (v_active_timetable_id,'تكليف معلم إضافات اختبار','معلم إضافات اختبار','matched',
     'الاثنين',8,'teaching','["1/9"]'::jsonb,'اللغة الإنجليزية','{}'::jsonb);

  v_context:=public.academic_performance_get_request_context(9705,'معلم إضافات اختبار',false,false);
  if v_context->'grant'->>'can_import'<>'false'
     or v_context->'grant'->>'can_approve'<>'false'
     or not (v_context->'scope'->'class_subjects' ? ('1/9'||chr(31)||'اللغة الإنجليزية'))
     or not (v_context->'scope'->'class_subjects' ? ('10/2'||chr(31)||'اللغة العربية'))
     or not (v_context->'scope'->'class_subjects' ? ('10/2'||chr(31)||'الرياضيات'))
     or (v_context->'scope'->'class_subjects' ? ('1/10'||chr(31)||'مادة غير موجودة'))
     or (v_context->'scope'->'class_subjects' ? ('2/9'||chr(31)||'اللغة العربية')) then
    raise exception 'Manual academic additions were not constrained to exact active timetable pairs: %',v_context;
  end if;

  v_school_scope:=public.academic_performance_get_current_timetable_pairs();
  if not (v_school_scope->'class_subjects' ? ('10/2'||chr(31)||'اللغة العربية'))
     or v_school_scope->'class_subjects' ? ('1/7'||chr(31)||'اللغة العربية') then
    raise exception 'Manual scope options do not match the current Grades 9-12 timetable: %',v_school_scope;
  end if;

end
$$;

select 'academic_performance_read_scope_test_passed' as result;
