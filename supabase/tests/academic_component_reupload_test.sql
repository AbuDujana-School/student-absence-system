-- Disposable PostgreSQL only. All data is rolled back.
begin;
do $$
declare
 y uuid;p uuid;s uuid;teacher_id bigint;timetable_id uuid;
 first_result jsonb;second_result jsonb;retry_result jsonb;
 old_version uuid;new_version uuid;active_count integer;
begin
 update academic_performance.academic_years set status='planned' where status='active';
 insert into academic_performance.academic_years(label,status,created_by)
 values('2093/2094','active','fixture') returning id into y;
 insert into academic_performance.academic_periods(academic_year_id,term_code,created_by)
 values(y,'first','fixture') returning id into p;
 insert into public.students(id,class_name,student_name)
 values(990301,'1/11','طالب اختبار إعادة الرفع');
 insert into academic_performance.academic_subjects(name,normalized_name,created_by)
 values('fixture-component-reupload','fixture-component-reupload','fixture') returning id into s;
 select id into teacher_id from public.teachers where role='teacher' order by id limit 1;
 select id into timetable_id from public.timetable_weekly_versions where status='active' order by version desc limit 1;
 if teacher_id is null or timetable_id is null then raise exception 'fixture timetable or teacher missing'; end if;
 insert into public.timetable_weekly_cells(version_id,teacher_source_name,matched_teacher_name,match_status,weekday,period,cell_status,class_sections,subject)
 values(timetable_id,(select name from public.teachers where id=teacher_id),(select name from public.teachers where id=teacher_id),
  'matched','الأحد',1,'teaching','["1/11"]'::jsonb,'fixture-component-reupload');

 first_result:=public.academic_component_save(p,'1/11',s,'continuous',repeat('d',64),
  'continuous-v1.xls','[{"name":"طالب اختبار إعادة الرفع","score":20}]','fixture',
  'components/'||p::text||'/'||gen_random_uuid()::text||'.xls');
 old_version:=(first_result->>'id')::uuid;
 second_result:=public.academic_component_save(p,'1/11',s,'continuous',repeat('e',64),
  'continuous-v2.xls','[{"name":"طالب اختبار إعادة الرفع","score":35}]','fixture',
  'components/'||p::text||'/'||gen_random_uuid()::text||'.xls');
 new_version:=(second_result->>'id')::uuid;
 if new_version=old_version then raise exception 'updated source did not create a replacement version'; end if;
 if (select score from academic_performance.academic_component_scores where version_id=old_version and student_id=990301)<>20
 then raise exception 'original workbook snapshot was overwritten'; end if;
 if (select score from academic_performance.academic_component_scores where version_id=new_version and student_id=990301)<>35
 then raise exception 'updated workbook score was not saved'; end if;
 if (select superseded_by from academic_performance.academic_component_versions where id=old_version)<>new_version
 then raise exception 'old workbook version does not point to replacement'; end if;
 select count(*) into active_count from academic_performance.academic_component_versions
 where period_id=p and class_name='1/11' and subject_id=s and kind='continuous'
  and withdrawn_at is null and superseded_at is null;
 if active_count<>1 then raise exception 'there must be exactly one active workbook version'; end if;
 retry_result:=public.academic_component_save(p,'1/11',s,'continuous',repeat('e',64),
  'continuous-v2.xls','[{"name":"طالب اختبار إعادة الرفع","score":35}]','fixture',
  'components/'||p::text||'/'||gen_random_uuid()::text||'.xls');
 if (retry_result->>'id')::uuid<>new_version or retry_result->>'idempotent'<>'true'
 then raise exception 'same-source retry did not return the active replacement'; end if;
 if not exists(select 1 from academic_performance.academic_component_audit
  where event_type='component_replaced' and target_id=new_version::text
   and details->>'supersedes_version_id'=old_version::text)
 then raise exception 'replacement audit entry missing'; end if;
end $$;
rollback;
