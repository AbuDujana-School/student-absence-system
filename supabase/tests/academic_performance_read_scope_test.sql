-- Read-only academic delegation regression coverage.
-- Executed only after the complete academic schema test in a disposable PostgreSQL database.
do $$
declare
  v_context jsonb;
  v_school_scope jsonb;
  v_pair_count integer;
begin
  -- The delegated school-wide scope is built from the entire school class
  -- directory and the exact matched teaching pairs in the active timetable.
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
end
$$;

select 'academic_performance_read_scope_test_passed' as result;
