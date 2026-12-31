-- Exercise canonical indexed-name lookup and alias fallback on disposable CI data only.
-- Roll back every fixture edit after asserting the official ranking response remains stable.
begin;
do $$
declare
  v_period_id uuid;
  v_math_subject_id uuid;
  v_before jsonb;
  v_after_alias jsonb;
  v_after_unmapped jsonb;
  v_alias text := 'اسم بديل لاختبار فهرسة المادة';
  v_unmapped text := 'مادة غير معرفة لاختبار فهرسة المادة';
begin
  select p.id into strict v_period_id
    from academic_performance.academic_periods p
    join academic_performance.academic_years y on y.id=p.academic_year_id
   where y.label='2026/2027' and p.term_code='first';

  select id into strict v_math_subject_id
    from academic_performance.academic_subjects
   where normalized_name=academic_performance.normalize_student_name('الرياضيات')
     and is_active=true;

  v_before:=public.academic_performance_get_grade_toppers(v_period_id,10,null,0,100);
  if v_before->>'status'<>'ready' or jsonb_array_length(v_before->'rankings')<>4 then
    raise exception 'Indexed lookup fixture did not start from the expected complete Grade 10 state.';
  end if;

  update academic_performance.academic_subjects
     set aliases=array_append(aliases,v_alias),updated_at=now()
   where id=v_math_subject_id;

  insert into public.timetable_weekly_cells(
    version_id,teacher_source_name,matched_teacher_name,match_status,
    weekday,period,cell_status,class_sections,subject,source_data
  ) values(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'اختبار بديل فهرسة المواد','اختبار بديل فهرسة المواد','matched',
    'الخميس',7,'teaching','["10/2"]'::jsonb,v_alias,'{}'::jsonb
  );

  v_after_alias:=public.academic_performance_get_grade_toppers(v_period_id,10,null,0,100);
  if v_after_alias->>'status'<>'ready'
     or v_after_alias->>'expected_subject_count' is distinct from v_before->>'expected_subject_count'
     or v_after_alias->'rankings' is distinct from v_before->'rankings' then
    raise exception 'Alias fallback changed approved subject coverage or official rankings.';
  end if;

  insert into public.timetable_weekly_cells(
    version_id,teacher_source_name,matched_teacher_name,match_status,
    weekday,period,cell_status,class_sections,subject,source_data
  ) values(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'اختبار مادة غير معرفة','اختبار مادة غير معرفة','matched',
    'الخميس',8,'teaching','["10/2"]'::jsonb,v_unmapped,'{}'::jsonb
  );

  v_after_unmapped:=public.academic_performance_get_grade_toppers(v_period_id,10,null,0,100);
  if v_after_unmapped->>'status'<>'partial'
     or (v_after_unmapped->>'missing_subject_count')::integer<>1
     or jsonb_array_length(v_after_unmapped->'rankings')<>0 then
    raise exception 'Unmapped timetable subject did not fail closed and withhold provisional rankings.';
  end if;
end
$$;
rollback;

select 'academic_performance_grade_toppers_indexed_lookup_test_passed' as result;
