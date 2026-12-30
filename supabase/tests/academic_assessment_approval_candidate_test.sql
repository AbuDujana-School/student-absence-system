-- Disposable database only. Synthetic names/IDs and rollback.
begin;
do $$
declare y uuid;p uuid;tv uuid;core uuid;elective uuid;legacy uuid;batch uuid;src uuid;imp uuid;ready jsonb;ranked jsonb;approval uuid;v uuid;path text;seal uuid;other_period uuid;frozen jsonb;analytics jsonb;history jsonb;comparison jsonb;
begin
 update academic_performance.academic_years set status='planned' where status='active';
 insert into academic_performance.academic_years(label,status,created_by) values('2092/2093','active','fixture') returning id into y;
 insert into academic_performance.academic_periods(academic_year_id,term_code,created_by) values(y,'first','fixture') returning id into p;
 update public.timetable_weekly_versions set status='superseded' where status='active';
 insert into public.timetable_weekly_versions(id,version,status,activated_at) values(gen_random_uuid(),100,'active',now()) returning id into tv;
 insert into public.classes(name) values('2/11') on conflict do nothing;
 insert into public.students(id,class_name,student_name) values(910001,'1/11','طالب ألف تجريبي'),(910002,'1/11','طالب باء تجريبي'),(910003,'2/11','طالب جيم تجريبي');
 insert into academic_performance.academic_subjects(name,normalized_name,created_by) values('fixture-core','fixture-core','fixture') returning id into core;
 insert into academic_performance.academic_subjects(name,normalized_name,created_by) values('fixture-elective','fixture-elective','fixture') returning id into elective;
 insert into academic_performance.academic_subjects(name,normalized_name,created_by) values('fixture-legacy','fixture-legacy','fixture') returning id into legacy;
 insert into public.timetable_weekly_cells(version_id,teacher_source_name,matched_teacher_name,match_status,weekday,period,cell_status,class_sections,subject,source_data) values
 (tv,'معلم اختبار','معلم اختبار','matched','الأحد',1,'teaching','["1/11"]','fixture-core','{}'),
 (tv,'معلم اختبار','معلم اختبار','matched','الأحد',2,'teaching','["1/11"]','fixture-elective','{}'),
 (tv,'معلم اختبار','معلم اختبار','matched','الأحد',3,'teaching','["2/11"]','fixture-legacy','{}');
 perform public.academic_assessment_set_policy(p,'1/11',core,'paired','fixture core','fixture',null);
 perform public.academic_assessment_set_policy(p,'1/11',elective,'full','fixture elective','fixture',array[910001::bigint]);
 perform public.academic_assessment_set_policy(p,'2/11',legacy,'full','fixture legacy','fixture',null);
 path:='components/'||p||'/'||gen_random_uuid()||'.xls';
 perform public.academic_component_save(p,'1/11',core,'continuous',repeat('a',64),'cont.xls','[{"name":"طالب ألف تجريبي","score":40},{"name":"طالب باء تجريبي","score":40}]','fixture',path);
 if public.academic_assessment_readiness(p,'1/11')->>'status'<>'incomplete' then raise exception 'missing final accepted';end if;
 perform public.academic_component_save(p,'1/11',core,'final',repeat('b',64),'exam.xls','[{"name":"طالب ألف تجريبي","score":60},{"name":"طالب باء تجريبي","score":60}]','fixture','components/'||p||'/'||gen_random_uuid()||'.xls');
 perform public.academic_component_save(p,'1/11',elective,'full',repeat('c',64),'full.xls','[{"name":"طالب ألف تجريبي","score":100}]','fixture','components/'||p||'/'||gen_random_uuid()||'.xls');
 ready:=public.academic_assessment_readiness(p,'1/11');
 if ready->>'status'<>'ready_for_review' then raise exception 'elective coverage or paired marks wrong: %',ready;end if;
 begin
  perform public.academic_assessment_approve(p,'1/11','fixture','fixture approval',repeat('0',32));
  raise exception 'stale approval not rejected';
 exception when others then if sqlerrm<>'ASSESSMENT_REVIEW_STALE' then raise;end if;end;
 approval:=public.academic_assessment_approve(p,'1/11','fixture','fixture approval',ready->>'review_token');
 if approval is null or public.academic_assessment_readiness(p,'1/11')->>'status'<>'approved' then raise exception 'approval not recorded';end if;
 if public.academic_assessment_approve(p,'1/11','fixture','fixture retry',ready->>'review_token')<>approval then raise exception 'approval not idempotent';end if;
 ranked:=public.academic_assessment_get_toppers(p,11,'1/11',null,0,100,array[910001::bigint,910002::bigint]);
 if ranked->>'status'<>'ready' or jsonb_array_length(ranked->'rankings')<>2 or ranked->'rankings'->0->>'rank'<>'1' or ranked->'rankings'->1->>'rank'<>'1' or jsonb_array_length(ranked->'student_details')<>2 then raise exception 'class ranking/ties/batch incorrect: %',ranked;end if;
 if public.academic_assessment_get_toppers(p,11,null,null,0,100)->>'status'<>'partial' then raise exception 'grade premature';end if;
 -- Approved legacy /100 total: no component and no exam fabricated.
 insert into academic_performance.academic_import_batches(academic_period_id,class_name,timetable_version_id,expected_file_count,status,created_by,completed_at,approved_by,approved_at)
 values(p,'2/11',tv,1,'approved','fixture',now(),'fixture',now()) returning id into batch;
 insert into academic_performance.academic_import_sources(batch_id,file_name,sha256,file_size_bytes,mime_type,storage_path,sheet_count,row_count,cell_count,created_by)
 values(batch,'legacy.xlsx',repeat('d',64),1024,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',batch||'/source/legacy.xlsx',1,1,4,'fixture') returning id into src;
 insert into academic_performance.academic_imports(batch_id,source_id,academic_period_id,class_name,subject_id,subject_name_snapshot,sheet_name,status,parser_version,columns_map,grade_scale_snapshot,timetable_version_id,teacher_assignment_snapshot,teacher_assignment_status,source_sha256,row_count,matched_count,ambiguous_count,unmatched_count,created_by,approved_by,approved_at)
 values(batch,src,p,'2/11',legacy,'fixture-legacy','legacy','approved','fixture','{}','{"pass_mark":50,"grade_definitions":[]}',tv,'[]','unassigned_confirmed',repeat('d',64),1,1,0,0,'fixture','fixture',now()) returning id into imp;
 insert into academic_performance.academic_results(import_id,student_id,source_row_number,student_name_snapshot,student_class_name_snapshot,score,max_score,grade_label_snapshot,student_status_snapshot,result_status,match_status,source_values)
 values(imp,910003,2,'طالب جيم تجريبي','2/11',95,100,'أ','منتظم','included','matched','{}');
 ready:=public.academic_assessment_readiness(p,'2/11');
 if ready->>'status'<>'ready_for_review' then raise exception 'legacy total not reconciled: %',ready;end if;
 perform public.academic_assessment_approve(p,'2/11','fixture','fixture approval',ready->>'review_token');
 ranked:=public.academic_assessment_get_toppers(p,11,null,null,0,100);
 if ranked->>'status'<>'ready' or jsonb_array_length(ranked->'rankings')<>3 or ranked->'rankings'->2->>'rank'<>'3' then raise exception 'grade ranking wrong: %',ranked;end if;
 if public.academic_assessment_get_toppers(p,12,null,null,0,100)->>'status'='ready' then raise exception 'grade 12 must await';end if;
 -- Conflicting new source invalidates only affected class and grade.
 perform public.academic_component_save(p,'2/11',legacy,'full',repeat('e',64),'new.xls','[{"name":"طالب جيم تجريبي","score":90}]','fixture','components/'||p||'/'||gen_random_uuid()||'.xls');
 if public.academic_assessment_readiness(p,'2/11')->>'status'<>'incomplete' or public.academic_assessment_get_toppers(p,11,null,null,0,100)->>'status'<>'partial' or public.academic_assessment_get_toppers(p,11,'1/11',null,0,100)->>'status'<>'ready' then raise exception 'stale/conflicting source not isolated';end if;
 -- Repair synthetic conflict, then move a student within the same grade.
 update academic_performance.academic_component_scores cs set score=95
 from academic_performance.academic_component_versions cv where cs.version_id=cv.id and cv.period_id=p and cv.class_name='2/11' and cv.subject_id=legacy;
 update public.students set class_name='2/11' where id=910002;
 insert into public.timetable_weekly_cells(version_id,teacher_source_name,matched_teacher_name,match_status,weekday,period,cell_status,class_sections,subject,source_data)
 values(tv,'معلم اختبار','معلم اختبار','matched','الأحد',4,'teaching','["2/11"]','fixture-core','{}');
 perform public.academic_assessment_set_policy(p,'2/11',legacy,'full','fixture elective legacy','fixture',array[910003::bigint]);
 perform public.academic_assessment_set_policy(p,'2/11',core,'paired','fixture transfer','fixture',array[910002::bigint]);
 ready:=public.academic_assessment_readiness(p,'1/11');
 if ready->>'status'<>'ready_for_review' then raise exception 'outbound transfer wrong: %',ready;end if;
 perform public.academic_assessment_approve(p,'1/11','fixture','transfer review',ready->>'review_token');
 ready:=public.academic_assessment_readiness(p,'2/11');
 if ready->>'status'<>'ready_for_review' then raise exception 'inbound transfer wrong: %',ready;end if;
 perform public.academic_assessment_approve(p,'2/11','fixture','transfer review',ready->>'review_token');
 ranked:=public.academic_assessment_get_toppers(p,11,null,910002,0,100);
 if ranked->>'status'<>'ready' or ranked->'student_detail'->>'class_name'<>'2/11' or (ranked->'student_detail'->>'total_score')::numeric<>100 or jsonb_array_length(ranked->'rankings')<>3 then raise exception 'transfer total or duplicate: %',ranked;end if;
 analytics:=public.academic_assessment_get_period_analytics(p,null,null,null,null);
 if (analytics->'summary'->>'total_results')::int<>4 or (analytics->'summary'->>'student_count')::int<>3 then raise exception 'unified statistics double count or loss: %',analytics;end if;
 analytics:=public.academic_assessment_get_period_analytics(p,null,array['2/11'],array['fixture-core'],array['2/11'||chr(31)||'fixture-core']);
 if (analytics->'summary'->>'total_results')::int<>1 or (analytics->'summary'->>'student_count')::int<>1 then raise exception 'summary scope leak: %',analytics;end if;
 seal:=public.academic_assessment_seal_grade(p,11,'fixture','freeze test cohort');
 if seal is null or public.academic_assessment_seal_grade(p,11,'fixture','repeat freeze')<>seal then raise exception 'seal not idempotent';end if;
 frozen:=public.academic_assessment_get_toppers(p,11,null,910002,0,100);
 update public.students set class_name='1/12' where id=910002;
 update academic_performance.academic_periods set status='archived' where id=p;
 if public.academic_assessment_get_toppers(p,11,null,910002,0,100)<>frozen then raise exception 'historical rank changed after promotion';end if;
 if (public.academic_assessment_get_period_analytics(p,null,null,null,null)->'summary'->>'total_results')::int<>4 then raise exception 'historical summary changed after promotion';end if;
 history:=public.academic_assessment_get_student_timeline(910002,null,null,null,false,0,100);
 if history->>'total_count'<>'1' or history->'records'->0->>'class_name'<>'2/11' or (history->'records'->0->>'score')::numeric<>100 then raise exception 'history not frozen or duplicated: %',history;end if;
 if public.academic_assessment_get_student_timeline(910002,array['1/11'],array['fixture-core'],array['1/11'||chr(31)||'fixture-core'],false,0,100) is not null then raise exception 'historic scope leak';end if;
 insert into academic_performance.academic_periods(academic_year_id,term_code,created_by) values(y,'second','fixture') returning id into other_period;
 comparison:=public.academic_assessment_get_period_comparison(array[p,other_period],null,null,'11',null,null,null);
 if (select (item->>'result_count')::int from jsonb_array_elements(comparison->'periods') item where item->>'id'=p::text)<>4 then raise exception 'comparison diverges from frozen report: %',comparison;end if;
 if has_function_privilege('authenticated','public.academic_assessment_seal_grade(uuid,integer,text,text)','execute') then raise exception 'seal permission leak';end if;
 if has_function_privilege('authenticated','public.academic_assessment_approve(uuid,text,text,text,text)','execute') or has_function_privilege('anon','public.academic_assessment_get_toppers(uuid,integer,text,bigint,integer,integer,bigint[])','execute') then raise exception 'unified permission leak';end if;
end $$;
rollback;
