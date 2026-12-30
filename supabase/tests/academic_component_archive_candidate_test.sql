-- Disposable PostgreSQL only. All fixture mutations rolled back.
begin;
do $$
declare p uuid; y uuid; s uuid; f uuid; c uuid; i integer; other uuid; blocked boolean:=false; report_id uuid; evidence jsonb; saved jsonb; p2 uuid; plan_id uuid; measured jsonb; current_evidence jsonb; manual_subject uuid; manual_teacher bigint; manual_one jsonb; manual_two jsonb; rows jsonb:='[{"name":"طالب مكون اختباري","score":45}]';
begin
 update academic_performance.academic_years set status='planned' where status='active';
 insert into academic_performance.academic_years(label,status,created_by) values('2090/2091','active','fixture') returning id into y;
 insert into academic_performance.academic_periods(academic_year_id,term_code,created_by) values(y,'first','fixture') returning id into p;
 insert into public.students(id,class_name,student_name) values(900001,'1/11','طالب مكون اختباري'),(900002,'1/11','طالب دفعة ثانية');
 for i in 1..5 loop
 insert into academic_performance.academic_subjects(name,normalized_name,created_by) values('fixture-component-'||i,'fixture-component-'||i,'fixture') returning id into s;
 insert into public.timetable_weekly_cells(version_id,teacher_source_name,matched_teacher_name,match_status,weekday,period,cell_status,class_sections,subject)
 select id,'معلم اختبار','معلم اختبار','matched','الأحد',i,'teaching','["1/11"]', 'fixture-component-'||i from public.timetable_weekly_versions where status='active' order by version desc limit 1;
 f:=public.academic_component_save(p,'1/11',s,'final',repeat('a',64),'final.xls',rows,'fixture','components/'||p::text||'/'||gen_random_uuid()::text||'.xls')->>'id';
 c:=public.academic_component_save(p,'1/11',s,'continuous',repeat('b',64),'continuous.xls','[{"name":"طالب مكون اختباري","score":40}]','fixture','components/'||p::text||'/'||gen_random_uuid()::text||'.xls')->>'id';
 if f::text<>(public.academic_component_save(p,'1/11',s,'final',repeat('a',64),'final.xls',rows,'fixture','components/'||p::text||'/'||gen_random_uuid()::text||'.xls')->>'id') then raise exception 'retry not idempotent'; end if;
 end loop;
 if (public.academic_component_mastery(p,null,null)->>'tested_count')::int<>5 then raise exception 'continuous counted in mastery';end if;
 if (public.academic_component_mastery(p,null,array[]::text[])->>'tested_count')::int<>0 then raise exception 'empty scope leaks';end if;
 if (public.academic_component_mastery(p,null,array['1/11'||chr(31)||'fixture-component-1'])->>'tested_count')::int<>1 then raise exception 'exact scope not enforced';end if;
 if (public.academic_component_mastery(p,'2/9',null)->>'tested_count')::int<>0 then raise exception 'class filter not enforced';end if;
 if (public.academic_component_mastery(p,null,null,'11',null)->>'tested_count')::int<>5 then raise exception 'grade scope incorrect';end if;
 if (public.academic_component_mastery(p,null,null,'9',null)->>'tested_count')::int<>0 then raise exception 'grade scope leaks';end if;
 if (public.academic_component_mastery(p,null,null,null,'fixture-component-1')->>'tested_count')::int<>1 then raise exception 'subject scope incorrect';end if;
 if (public.academic_component_mastery(p,null,array['1/11'||chr(31)||'fixture-component-1'],null,'fixture-component-2')->>'tested_count')::int<>0 then raise exception 'subject scope bypasses pair scope';end if;
 if (public.academic_component_mastery(p,'1/11',null,null,'fixture-component-5')->'groups'->0->>'version_id')::uuid<>f then raise exception 'source version missing';end if;
 if exists(select 1 from jsonb_array_elements(public.academic_component_list(p)) j where j ? 'storage_path') then raise exception 'private path leaked';end if;
 if jsonb_array_length(public.academic_component_list(p))<>10 then raise exception 'ten versions expected';end if;

 -- An unmapped subject is explicitly linked to a teacher and students by stable IDs.
 insert into academic_performance.academic_subjects(name,normalized_name,created_by)
 values('fixture-manual-entry','fixture-manual-entry','fixture') returning id into manual_subject;
 select id into manual_teacher from public.teachers where name='معلم اختبار' and role='teacher' order by id limit 1;
 if manual_teacher is null then raise exception 'fixture teacher missing';end if;
 manual_one:=public.academic_component_manual_save(p,'1/11',manual_subject,'continuous',manual_teacher,
  '[{"student_id":900001,"source_name":"اسم مصدر يحتاج ربطاً يدوياً","score":22}]',
  'الدفعة الأولى','fixture',repeat('c',64));
 manual_two:=public.academic_component_manual_save(p,'1/11',manual_subject,'continuous',manual_teacher,
  '[{"student_id":900001,"source_name":"طالب مكون اختباري بعد التصحيح","score":24},{"student_id":900002,"source_name":"طالب دفعة ثانية","score":35}]',
  'الدفعة الثانية','fixture',repeat('d',64));
 if manual_one->>'batch_number'<>'1' or manual_two->>'batch_number'<>'2' then raise exception 'manual batch sequence incorrect';end if;
 if manual_two->>'teacher_binding_source'<>'manual' then raise exception 'manual teacher binding not audited';end if;
 if (select count(*) from academic_performance.academic_component_scores where version_id=(manual_two->>'version_id')::uuid)<>2 then raise exception 'manual batch did not carry forward prior students';end if;
 if (select score from academic_performance.academic_component_scores where version_id=(manual_two->>'version_id')::uuid and student_id=900001)<>24 then raise exception 'manual batch failed to update an existing student';end if;
 if (select score from academic_performance.academic_component_scores where version_id=(manual_two->>'version_id')::uuid and student_id=900002)<>35 then raise exception 'manual batch failed to add the next student';end if;
 if (public.academic_component_manual_save(p,'1/11',manual_subject,'continuous',manual_teacher,
   '[{"student_id":900001,"source_name":"طالب مكون اختباري بعد التصحيح","score":24},{"student_id":900002,"source_name":"طالب دفعة ثانية","score":35}]',
   'الدفعة الثانية','fixture',repeat('d',64))->>'batch_id')<>manual_two->>'batch_id' then raise exception 'manual batch retry is not idempotent';end if;
 if (select source_kind from academic_performance.academic_component_versions where id=(manual_two->>'version_id')::uuid)<>'manual' then raise exception 'manual source kind missing';end if;
 if (select superseded_by from academic_performance.academic_component_versions where id=(manual_one->>'version_id')::uuid)<>(manual_two->>'version_id')::uuid then raise exception 'previous batch snapshot not superseded';end if;
 if (select count(*) from academic_performance.academic_component_entry_batch_scores where batch_id=(manual_one->>'batch_id')::uuid)<>1 then raise exception 'manual student identity audit missing';end if;
 if has_function_privilege('authenticated','public.academic_component_manual_save(uuid,text,uuid,text,bigint,jsonb,text,text,text)','execute') then raise exception 'manual save exposed to authenticated';end if;
 if not exists(select 1 from pg_indexes where schemaname='academic_performance' and indexname='academic_component_scores_student_idx') then raise exception 'component student FK index missing';end if;
 if not exists(select 1 from pg_indexes where schemaname='academic_performance' and indexname='academic_component_entry_batches_teacher_idx') then raise exception 'batch teacher FK index missing';end if;
 if not exists(select 1 from pg_indexes where schemaname='academic_performance' and indexname='academic_component_versions_timetable_idx') then raise exception 'timetable version FK index missing';end if;
 begin
  perform public.academic_component_manual_save(p,'1/11',manual_subject,'continuous',manual_teacher,
   '[{"student_id":900001,"source_name":"طالب مكون اختباري","score":41}]',
   'دفعة غير صالحة','fixture',repeat('e',64));
  raise exception 'continuous score above 40 was accepted';
 exception when others then if sqlerrm<>'ACADEMIC_COMPONENT_MANUAL_SCORE_RANGE' then raise;end if;end;

 if public.academic_component_marks(p,'1/11','fixture-component-5',null)->'rows'->0->>'total_score'<>'85' then raise exception 'marks total wrong';end if;
 if public.academic_component_marks(p,'1/11','fixture-component-5',null)->'rows'->0->>'final_mastered'<>'true' then raise exception 'final mastery not independent in marks';end if;
 if jsonb_array_length(public.academic_component_marks(p,'1/11','fixture-component-5',array['1/11'||chr(31)||'fixture-component-4'])->'rows')<>0 then raise exception 'marks scope leaked';end if;
 if jsonb_array_length(public.academic_component_marks(p,'1/11','fixture-component-5',null)->'sources')<>2 then raise exception 'component source not linked';end if;

 -- Archive whole subject using source version IDs, not legacy import ids.
 evidence:=public.academic_component_mastery(p,null,null,null,'fixture-component-5');
 saved:=public.academic_component_save_mastery_report(null,p,'subject','fixture-component-5',evidence,'fixture');
 report_id:=(saved->>'id')::uuid;
 if saved->>'version'<>'1' or saved->'snapshot'->>'title'<>'نسبة الإتقان في الاختبار النهائي' then raise exception 'mastery report missing';end if;
 if not exists(select 1 from academic_performance.academic_report_versions v where v.report_id=(saved->>'id')::uuid and cardinality(v.import_ids)=0 and v.source_metadata->'source_component_version_ids'=jsonb_build_array(f)) then raise exception 'mastery source not archived';end if;
 if jsonb_array_length(public.academic_performance_list_reports(p,array['1/11'],array['fixture-component-5'],array['1/11'||chr(31)||'fixture-component-5'],false))<>1 then raise exception 'authorized report not listed';end if;
 if jsonb_array_length(public.academic_performance_list_reports(p,array['1/11'],array['fixture-component-5'],array[]::text[],false))<>0 then raise exception 'report leaked';end if;
 if public.academic_performance_get_report_snapshot(report_id,1,array['1/11'],array['fixture-component-5'],array['1/11'||chr(31)||'fixture-component-5'],false)->'version'->'snapshot'->>'title'<>'نسبة الإتقان في الاختبار النهائي' then raise exception 'report reopen failed';end if;
 begin
 perform public.academic_performance_get_report_snapshot(report_id,1,array['1/11'],array['fixture-component-5'],array[]::text[],false);
 raise exception 'unauthorized report opened';
 exception when others then if sqlerrm<>'ACADEMIC_REPORT_SCOPE_FORBIDDEN' then raise;end if;end;
 saved:=public.academic_component_save_mastery_report(null,p,'subject','fixture-component-5',evidence,'fixture');
 if (saved->>'id')::uuid<>report_id or saved->>'version'<>'2' then raise exception 'report versioning failed';end if;
 begin
 perform public.academic_component_save_mastery_report(report_id,p,'subject','fixture-component-5',evidence||'{"mastery_pct":0}'::jsonb,'fixture');
 raise exception 'tampered report accepted';
 exception when others then if sqlerrm<>'ACADEMIC_COMPONENT_REPORT_STALE' then raise;end if;end;
 if has_function_privilege('authenticated','public.academic_component_save_mastery_report(uuid,uuid,text,text,jsonb,text)','execute') then raise exception 'unexpected report grant';end if;
 insert into academic_performance.academic_periods(academic_year_id,term_code,created_by) values(y,'second','fixture') returning id into p2;
 insert into academic_performance.academic_improvement_plans(academic_period_id,scope_type,scope_key,title,focus_area,baseline_snapshot,target_snapshot,status,created_by,approved_by,approved_at)
 values(p,'subject','fixture-component-5','fixture plan','fixture focus',
 jsonb_build_object('final_exam_mastery',evidence||jsonb_build_object('period_id',p,'threshold',45,'max_score',60)),
 '{"target_final_exam_mastery_pct":100}','approved','fixture','fixture',now()) returning id into plan_id;
 perform public.academic_component_save(p2,'1/11',s,'final',repeat('d',64),'followup.xls','[{"name":"طالب مكون اختباري","score":30}]','fixture','components/'||p2::text||'/'||gen_random_uuid()::text||'.xls');
 current_evidence:=public.academic_component_mastery(p2,null,null,null,'fixture-component-5');
 measured:=public.academic_component_measure_plan(plan_id,p2,current_evidence,'fixture');
 if measured->>'delta_pct' not in ('-100.00','-100') then raise exception 'impact calculation incorrect';end if;
 if public.academic_component_measure_plan(plan_id,p2,current_evidence,'fixture')->>'id'<>measured->>'id' then raise exception 'impact not idempotent';end if;
 if jsonb_array_length(public.academic_component_plan_measurements(plan_id))<>1 then raise exception 'saved impact missing';end if;
 begin
 perform public.academic_component_measure_plan(plan_id,p,evidence,'fixture');
 raise exception 'same period allowed';
 exception when others then if sqlerrm<>'ACADEMIC_COMPONENT_PLAN_PERIOD_ORDER' then raise;end if;end;
 begin
 perform public.academic_component_measure_plan(plan_id,p2,current_evidence||'{"mastery_pct":100}'::jsonb,'fixture');
 raise exception 'tampered impact accepted';
 exception when others then if sqlerrm<>'ACADEMIC_COMPONENT_PLAN_STALE' then raise;end if;end;
 if has_function_privilege('authenticated','public.academic_component_measure_plan(uuid,uuid,jsonb,text)','execute') then raise exception 'unexpected impact grant';end if;


 begin
 other:=public.academic_component_save(p,'1/11',s,'final',repeat('c',64),'new.xls',rows,'fixture','components/'||p::text||'/'||gen_random_uuid()::text||'.xls')->>'id';
 exception when others then if sqlerrm='ACADEMIC_COMPONENT_ALREADY_ACTIVE' then blocked:=true;else raise;end if; end;
 if not blocked then raise exception 'replacement allowed';end if;
 perform public.academic_component_withdraw(c,p,'1/11',s,'continuous','fixture reason','fixture');
 if jsonb_array_length(public.academic_component_list(p))<>10 then raise exception 'withdraw scope not isolated';end if;
 if (public.academic_component_mastery(p,null,null)->>'tested_count')::int<>5 then raise exception 'withdrawing continuous affected mastery';end if;
 if public.academic_component_marks(p,'1/11','fixture-component-5',null)->'rows'->0->>'total_score' is not null then raise exception 'incomplete marks became total';end if;
 if public.academic_component_marks(p,'1/11','fixture-component-5',null)->'rows'->0->>'final_mastered'<>'true' then raise exception 'continuous withdrawal changed marks mastery';end if;

 if not exists(select 1 from academic_performance.academic_component_versions where id=f and withdrawn_at is null) then raise exception 'final affected';end if;
 if (select count(*) from academic_performance.academic_component_audit where target_id=c::text)<>2 then raise exception 'audit missing';end if;
 perform public.academic_component_withdraw(f,p,'1/11',s,'final','fixture final withdrawal','fixture');
 if public.academic_performance_get_report_snapshot(report_id,1,null,null,null,true)->'version'->'source_metadata'->'source_component_version_ids'<>jsonb_build_array(f) then raise exception 'withdrawal changed history';end if;
 begin
 perform public.academic_component_save_mastery_report(report_id,p,'subject','fixture-component-5',evidence,'fixture');
 raise exception 'withdrawn source accepted';
 exception when others then if sqlerrm<>'ACADEMIC_COMPONENT_REPORT_NO_SOURCE' then raise;end if;end;
 if has_function_privilege('authenticated','public.academic_component_save(uuid,text,uuid,text,text,text,jsonb,text,text)','execute') then raise exception 'unexpected client grant';end if;
end $$;
rollback;
