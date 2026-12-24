-- Grade-wide toppers must rank by raw final subject totals, never by averaging percentages.
-- This script runs only against the disposable CI PostgreSQL database after the academic schema suite.
do $$
declare
  v_period_id uuid;
  v_arabic_subject_id uuid;
  v_math_subject_id uuid;
  v_batch_id uuid;
  v_arabic_source_id uuid;
  v_math_source_id uuid;
  v_arabic_import_id uuid;
  v_math_import_id uuid;
  v_grade12_batch_id uuid;
  v_grade12_source_id uuid;
  v_grade12_import_id uuid;
  v_transfer_batch_id uuid;
  v_transfer_arabic_source_id uuid;
  v_transfer_math_source_id uuid;
  v_transfer_arabic_import_id uuid;
  v_transfer_math_import_id uuid;
  v_result jsonb;
  v_detail jsonb;
  v_grade12 jsonb;
begin
  select p.id into strict v_period_id
    from academic_performance.academic_periods p
    join academic_performance.academic_years y on y.id=p.academic_year_id
   where y.label='2026/2027' and p.term_code='first';

  select id into strict v_arabic_subject_id
    from academic_performance.academic_subjects
   where normalized_name=academic_performance.normalize_student_name('اللغة العربية')
     and is_active=true;

  insert into academic_performance.academic_subjects(name,normalized_name,aliases,created_by,is_active)
  values('الرياضيات',academic_performance.normalize_student_name('الرياضيات'),'{}'::text[],'اختبار أوائل الصفوف',true)
  on conflict(normalized_name) do update set is_active=true
  returning id into v_math_subject_id;

  -- The test timetable provides two required subjects in each grade-10 section,
  -- and two required subjects for Grade 12, whose files intentionally arrive later.
  insert into public.classes(name) values ('10/3') on conflict(name) do nothing;
  insert into public.timetable_weekly_cells(
    version_id,teacher_source_name,matched_teacher_name,match_status,
    weekday,period,cell_status,class_sections,subject,source_data
  ) values
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم العربية','معلم العربية','matched',
     'الاثنين',5,'teaching','["10/2"]'::jsonb,'اللغة العربية','{}'::jsonb),
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم الرياضيات','معلم الرياضيات','matched',
     'الاثنين',6,'teaching','["10/2"]'::jsonb,'الرياضيات','{}'::jsonb),
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم العربية','معلم العربية','matched',
     'الثلاثاء',1,'teaching','["1/12"]'::jsonb,'اللغة العربية','{}'::jsonb),
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم الرياضيات','معلم الرياضيات','matched',
     'الثلاثاء',2,'teaching','["1/12"]'::jsonb,'الرياضيات','{}'::jsonb),
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم العربية','معلم العربية','matched',
     'الأربعاء',3,'teaching','["10/3"]'::jsonb,'اللغة العربية','{}'::jsonb),
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم الرياضيات','معلم الرياضيات','matched',
     'الأربعاء',4,'teaching','["10/3"]'::jsonb,'الرياضيات','{}'::jsonb);

  insert into public.students(id,class_name,student_name) values
    (9801,'10/2','طالب المجموع الأعلى'),
    (9802,'10/2','طالب النسبة الأعلى'),
    (9803,'10/2','طالب نتيجته ناقصة'),
    (9804,'1/12','طالب انتظار الصف الثاني عشر'),
    (9805,'10/2','طالب انتقل من شعبة أخرى'),
    (9806,'10/3','طالب الشعبة السابقة');

  -- One batch freezes the active timetable version used to determine subject coverage.
  insert into academic_performance.academic_import_batches(
    academic_period_id,class_name,timetable_version_id,expected_file_count,
    status,created_by,completed_at,approved_by,approved_at
  ) values(
    v_period_id,'10/2','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',2,
    'approved','اختبار أوائل الصفوف',now(),'اختبار أوائل الصفوف',now()
  ) returning id into v_batch_id;

  insert into academic_performance.academic_import_sources(
    batch_id,file_name,sha256,file_size_bytes,mime_type,storage_path,
    sheet_count,row_count,cell_count,created_by
  ) values(
    v_batch_id,'toppers-arabic.xlsx',repeat('a',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_batch_id::text||'/source/toppers-arabic.xlsx',1,4,20,'اختبار أوائل الصفوف'
  ) returning id into v_arabic_source_id;

  insert into academic_performance.academic_import_sources(
    batch_id,file_name,sha256,file_size_bytes,mime_type,storage_path,
    sheet_count,row_count,cell_count,created_by
  ) values(
    v_batch_id,'toppers-math.xlsx',repeat('b',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_batch_id::text||'/source/toppers-math.xlsx',1,3,15,'اختبار أوائل الصفوف'
  ) returning id into v_math_source_id;

  insert into academic_performance.academic_imports(
    batch_id,source_id,academic_period_id,class_name,subject_id,subject_name_snapshot,
    sheet_name,status,parser_version,columns_map,grade_scale_snapshot,timetable_version_id,
    teacher_assignment_snapshot,teacher_assignment_status,source_sha256,
    row_count,matched_count,ambiguous_count,unmatched_count,created_by,approved_by,approved_at
  ) values(
    v_batch_id,v_arabic_source_id,v_period_id,'10/2',v_arabic_subject_id,'اللغة العربية',
    'كشف العربية','approved','toppers-test-1','{}'::jsonb,
    '{"pass_mark":50,"grade_definitions":[]}'::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '[]'::jsonb,'unassigned_confirmed',repeat('a',64),
    3,3,0,0,'اختبار أوائل الصفوف','اختبار أوائل الصفوف',now()
  ) returning id into v_arabic_import_id;

  insert into academic_performance.academic_imports(
    batch_id,source_id,academic_period_id,class_name,subject_id,subject_name_snapshot,
    sheet_name,status,parser_version,columns_map,grade_scale_snapshot,timetable_version_id,
    teacher_assignment_snapshot,teacher_assignment_status,source_sha256,
    row_count,matched_count,ambiguous_count,unmatched_count,created_by,approved_by,approved_at
  ) values(
    v_batch_id,v_math_source_id,v_period_id,'10/2',v_math_subject_id,'الرياضيات',
    'كشف الرياضيات','approved','toppers-test-1','{}'::jsonb,
    '{"pass_mark":5,"grade_definitions":[]}'::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '[]'::jsonb,'unassigned_confirmed',repeat('b',64),
    3,3,0,0,'اختبار أوائل الصفوف','اختبار أوائل الصفوف',now()
  ) returning id into v_math_import_id;

  -- Class 10/3 is also part of the same grade. Student 9805 is currently
  -- registered in 10/2, but their Arabic result was finalized in the former
  -- section 10/3 while their Mathematics result is in the current section.
  insert into academic_performance.academic_import_batches(
    academic_period_id,class_name,timetable_version_id,expected_file_count,
    status,created_by,completed_at,approved_by,approved_at
  ) values(
    v_period_id,'10/3','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',2,
    'approved','اختبار أوائل الصفوف',now(),'اختبار أوائل الصفوف',now()
  ) returning id into v_transfer_batch_id;

  insert into academic_performance.academic_import_sources(
    batch_id,file_name,sha256,file_size_bytes,mime_type,storage_path,
    sheet_count,row_count,cell_count,created_by
  ) values
   (v_transfer_batch_id,'transfer-arabic.xlsx',repeat('d',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_transfer_batch_id::text||'/source/transfer-arabic.xlsx',1,2,10,'اختبار أوائل الصفوف'),
   (v_transfer_batch_id,'transfer-math.xlsx',repeat('e',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_transfer_batch_id::text||'/source/transfer-math.xlsx',1,1,5,'اختبار أوائل الصفوف');

  select id into strict v_transfer_arabic_source_id
    from academic_performance.academic_import_sources
   where batch_id=v_transfer_batch_id and file_name='transfer-arabic.xlsx';

  select id into strict v_transfer_math_source_id
    from academic_performance.academic_import_sources
   where batch_id=v_transfer_batch_id and file_name='transfer-math.xlsx';

  insert into academic_performance.academic_imports(
    batch_id,source_id,academic_period_id,class_name,subject_id,subject_name_snapshot,
    sheet_name,status,parser_version,columns_map,grade_scale_snapshot,timetable_version_id,
    teacher_assignment_snapshot,teacher_assignment_status,source_sha256,
    row_count,matched_count,ambiguous_count,unmatched_count,created_by,approved_by,approved_at
  ) values
   (v_transfer_batch_id,v_transfer_arabic_source_id,v_period_id,'10/3',v_arabic_subject_id,'اللغة العربية',
    'كشف العربية','approved','toppers-test-1','{}'::jsonb,
    '{"pass_mark":50,"grade_definitions":[]}'::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '[]'::jsonb,'unassigned_confirmed',repeat('d',64),
    2,2,0,0,'اختبار أوائل الصفوف','اختبار أوائل الصفوف',now())
  returning id into v_transfer_arabic_import_id;

  insert into academic_performance.academic_imports(
    batch_id,source_id,academic_period_id,class_name,subject_id,subject_name_snapshot,
    sheet_name,status,parser_version,columns_map,grade_scale_snapshot,timetable_version_id,
    teacher_assignment_snapshot,teacher_assignment_status,source_sha256,
    row_count,matched_count,ambiguous_count,unmatched_count,created_by,approved_by,approved_at
  ) values(
    v_transfer_batch_id,v_transfer_math_source_id,v_period_id,'10/3',v_math_subject_id,'الرياضيات',
    'كشف الرياضيات','approved','toppers-test-1','{}'::jsonb,
    '{"pass_mark":5,"grade_definitions":[]}'::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '[]'::jsonb,'unassigned_confirmed',repeat('e',64),
    1,1,0,0,'اختبار أوائل الصفوف','اختبار أوائل الصفوف',now()
  ) returning id into v_transfer_math_import_id;

  insert into academic_performance.academic_results(
    import_id,student_id,source_row_number,student_name_snapshot,student_class_name_snapshot,
    score,max_score,grade_label_snapshot,student_status_snapshot,result_status,match_status,source_values
  ) values
    (v_transfer_arabic_import_id,9805,2,'طالب انتقل من شعبة أخرى','10/3',70,200,'ب','منتظم','included','matched','{}'::jsonb),
    (v_transfer_arabic_import_id,9806,3,'طالب الشعبة السابقة','10/3',20,200,'هـ','منتظم','included','matched','{}'::jsonb),
    (v_transfer_math_import_id,9806,2,'طالب الشعبة السابقة','10/3',10,10,'أ','منتظم','included','matched','{}'::jsonb),
    (v_math_import_id,9805,4,'طالب انتقل من شعبة أخرى','10/2',10,10,'أ','منتظم','included','matched','{}'::jsonb);

  -- Student 9801 has the largest raw total (100) but the lowest aggregate percentage (33.33%).
  -- Student 9802 has a smaller raw total (70) but the highest aggregate percentage (100%).
  -- The ranking must follow the total score, not the percentage.
  insert into academic_performance.academic_results(
    import_id,student_id,source_row_number,student_name_snapshot,student_class_name_snapshot,
    score,max_score,grade_label_snapshot,student_status_snapshot,result_status,match_status,source_values
  ) values
    (v_arabic_import_id,9801,2,'طالب المجموع الأعلى','10/2',100,200,'أ','منتظم','included','matched','{}'::jsonb),
    (v_arabic_import_id,9802,3,'طالب النسبة الأعلى','10/2',60,60,'ج','منتظم','included','matched','{}'::jsonb),
    (v_arabic_import_id,9803,4,'طالب نتيجته ناقصة','10/2',99,200,'أ','منتظم','included','matched','{}'::jsonb),
    (v_math_import_id,9801,2,'طالب المجموع الأعلى','10/2',0,100,'هـ','منتظم','included','matched','{}'::jsonb),
    (v_math_import_id,9802,3,'طالب النسبة الأعلى','10/2',10,10,'أ','منتظم','included','matched','{}'::jsonb);

  v_result:=public.academic_performance_get_grade_toppers(v_period_id,10,null,0,100);
  if v_result->>'status'<>'ready'
     or (v_result->>'expected_subject_count')::integer<>4
     or (v_result->>'approved_subject_count')::integer<>4
     or jsonb_array_length(v_result->'rankings')<>4
     or v_result->'rankings'->0->>'student_id'<>'9801'
     or v_result->'rankings'->1->>'student_id'<>'9805'
     or v_result->'rankings'->2->>'student_id'<>'9802'
     or v_result->'rankings'->3->>'student_id'<>'9806'
     or (v_result->'rankings'->0->>'total_score')::numeric<>100
     or (v_result->'rankings'->1->>'total_score')::numeric<>80
     or (v_result->'rankings'->2->>'total_score')::numeric<>70
     or (v_result->'rankings'->3->>'total_score')::numeric<>30
     or abs((v_result->'rankings'->3->>'percentage')::numeric-14.29)>0.01
     or abs((v_result->'rankings'->0->>'percentage')::numeric-33.33)>0.01
     or abs((v_result->'rankings'->1->>'percentage')::numeric-38.10)>0.01
     or abs((v_result->'rankings'->2->>'percentage')::numeric-100.00)>0.01
     or (v_result->'rankings'->2->>'percentage')::numeric
        <= (v_result->'rankings'->0->>'percentage')::numeric
     or v_result->'rankings' @> '[{"student_id":9803}]'::jsonb then
    raise exception 'Grade-wide ranking must sum raw final marks and exclude incomplete students: %',v_result;
  end if;

  v_detail:=public.academic_performance_get_grade_toppers(v_period_id,10,9801,0,1)->'student_detail';
  if v_detail->>'rank'<>'1'
     or (v_detail->>'total_score')::numeric<>100
     or (v_detail->>'max_total_score')::numeric<>300
     or abs((v_detail->>'percentage')::numeric-33.33)>0.01
     or jsonb_array_length(v_detail->'subjects')<>2
     or v_detail->'subjects'->0->>'subject_name' is null then
    raise exception 'Toppers certificate detail did not include the complete subject breakdown and total: %',v_detail;
  end if;

  -- Grade 12 is deliberately left without approved files: it must not publish an empty/fake ranking.
  v_grade12:=public.academic_performance_get_grade_toppers(v_period_id,12,null,0,100);
  if v_grade12->>'status'<>'awaiting_results'
     or jsonb_array_length(v_grade12->'rankings')<>0
     or (v_grade12->>'expected_subject_count')::integer<>2
     or (v_grade12->>'missing_subject_count')::integer<>2 then
    raise exception 'Grade 12 must remain in the waiting state until its Excel result files are approved: %',v_grade12;
  end if;

  -- A partially approved grade is not ready either; one approved subject cannot create a provisional top list.
  insert into academic_performance.academic_import_batches(
    academic_period_id,class_name,timetable_version_id,expected_file_count,
    status,created_by,completed_at,approved_by,approved_at
  ) values(
    v_period_id,'1/12','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,
    'approved','اختبار أوائل الصفوف',now(),'اختبار أوائل الصفوف',now()
  ) returning id into v_grade12_batch_id;

  insert into academic_performance.academic_import_sources(
    batch_id,file_name,sha256,file_size_bytes,mime_type,storage_path,
    sheet_count,row_count,cell_count,created_by
  ) values(
    v_grade12_batch_id,'grade12-arabic.xlsx',repeat('c',64),1024,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    v_grade12_batch_id::text||'/source/grade12-arabic.xlsx',1,1,5,'اختبار أوائل الصفوف'
  ) returning id into v_grade12_source_id;

  insert into academic_performance.academic_imports(
    batch_id,source_id,academic_period_id,class_name,subject_id,subject_name_snapshot,
    sheet_name,status,parser_version,columns_map,grade_scale_snapshot,timetable_version_id,
    teacher_assignment_snapshot,teacher_assignment_status,source_sha256,
    row_count,matched_count,ambiguous_count,unmatched_count,created_by,approved_by,approved_at
  ) values(
    v_grade12_batch_id,v_grade12_source_id,v_period_id,'1/12',v_arabic_subject_id,'اللغة العربية',
    'كشف العربية','approved','toppers-test-1','{}'::jsonb,
    '{"pass_mark":50,"grade_definitions":[]}'::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '[]'::jsonb,'unassigned_confirmed',repeat('c',64),
    1,1,0,0,'اختبار أوائل الصفوف','اختبار أوائل الصفوف',now()
  ) returning id into v_grade12_import_id;

  insert into academic_performance.academic_results(
    import_id,student_id,source_row_number,student_name_snapshot,student_class_name_snapshot,
    score,max_score,grade_label_snapshot,student_status_snapshot,result_status,match_status,source_values
  ) values(
    v_grade12_import_id,9804,2,'طالب انتظار الصف الثاني عشر','1/12',98,100,'أ','منتظم','included','matched','{}'::jsonb
  );

  v_grade12:=public.academic_performance_get_grade_toppers(v_period_id,12,null,0,100);
  if v_grade12->>'status'<>'partial'
     or jsonb_array_length(v_grade12->'rankings')<>0
     or (v_grade12->>'missing_subject_count')::integer<>1 then
    raise exception 'A partially approved Grade 12 cohort must remain unranked: %',v_grade12;
  end if;
end
$$;

select 'academic_performance_grade_toppers_test_passed' as result;
