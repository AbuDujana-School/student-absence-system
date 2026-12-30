-- Disposable PostgreSQL only. All data is rolled back.
begin;
do $$
declare
 y uuid;p uuid;s uuid;teacher_id bigint;
 initial jsonb;corrected jsonb;grades jsonb;
 old_version uuid;new_version uuid;
begin
 update academic_performance.academic_years set status='planned' where status='active';
 insert into academic_performance.academic_years(label,status,created_by)
 values('2092/2093','active','fixture') returning id into y;
 insert into academic_performance.academic_periods(academic_year_id,term_code,created_by)
 values(y,'first','fixture') returning id into p;
 insert into public.students(id,class_name,student_name)
 values(990201,'1/11','طالب اختبار تصحيح مكون'),(990202,'1/11','طالب ثان في المكون');
 insert into academic_performance.academic_subjects(name,normalized_name,created_by)
 values('fixture-component-correction','fixture-component-correction','fixture') returning id into s;
 select id into teacher_id from public.teachers where role='teacher' order by id limit 1;
 if teacher_id is null then raise exception 'fixture teacher missing'; end if;

 initial:=public.academic_component_manual_save(p,'1/11',s,'continuous',teacher_id,
  '[{"student_id":990201,"source_name":"طالب اختبار تصحيح مكون","score":22},{"student_id":990202,"source_name":"طالب ثان في المكون","score":30}]',
  'دفعة اختبار التصحيح','fixture',repeat('a',64));
 old_version:=(initial->>'version_id')::uuid;
 grades:=public.academic_component_student_grades(p,990201);
 if jsonb_array_length(grades->'grades')<>1 then raise exception 'student component grade view should return one active component'; end if;
 if grades->'grades'->0->>'score'<>'22' then raise exception 'student component view returned the wrong score'; end if;

 corrected:=public.academic_component_correct_score(p,old_version,990201,22,34,
  'تصحيح بعد مراجعة كشف المعلم','fixture',repeat('b',64));
 new_version:=(corrected->>'version_id')::uuid;
 if new_version=old_version then raise exception 'correction did not create a new immutable version'; end if;
 if (select score from academic_performance.academic_component_scores where version_id=old_version and student_id=990201)<>22
 then raise exception 'previous score snapshot was modified'; end if;
 if (select score from academic_performance.academic_component_scores where version_id=new_version and student_id=990201)<>34
 then raise exception 'corrected score was not written'; end if;
 if (select score from academic_performance.academic_component_scores where version_id=new_version and student_id=990202)<>30
 then raise exception 'other students were not carried forward'; end if;
 if (select superseded_by from academic_performance.academic_component_versions where id=old_version)<>new_version
 then raise exception 'previous version was not linked to the correction'; end if;
 grades:=public.academic_component_student_grades(p,990201);
 if grades->'grades'->0->>'score'<>'34' then raise exception 'student view did not expose the new active score'; end if;
 if not exists(select 1 from academic_performance.academic_component_audit
  where event_type='component_score_corrected' and target_id=new_version::text
   and details->>'reason'='تصحيح بعد مراجعة كشف المعلم'
   and details->>'previous_score'='22' and details->>'new_score'='34')
 then raise exception 'correction audit details missing'; end if;

 if (public.academic_component_correct_score(p,old_version,990201,22,34,
  'تصحيح بعد مراجعة كشف المعلم','fixture',repeat('b',64))->>'version_id')::uuid<>new_version
 then raise exception 'correction retry was not idempotent'; end if;

 begin
  perform public.academic_component_correct_score(p,new_version,990201,34,41,
   'درجة مستمرة تتجاوز الحد','fixture',repeat('c',64));
  raise exception 'score above continuous maximum was accepted';
 exception when others then
  if sqlerrm<>'ACADEMIC_COMPONENT_SCORE_RANGE' then raise; end if;
 end;
 if has_function_privilege('authenticated','public.academic_component_student_grades(uuid,bigint)','execute')
 then raise exception 'student component grade function exposed to authenticated'; end if;
 if has_function_privilege('authenticated','public.academic_component_correct_score(uuid,uuid,bigint,numeric,numeric,text,text,text)','execute')
 then raise exception 'component correction function exposed to authenticated'; end if;
 if not has_function_privilege('service_role','public.academic_component_correct_score(uuid,uuid,bigint,numeric,numeric,text,text,text)','execute')
 then raise exception 'service role cannot execute correction'; end if;
end $$;
rollback;
