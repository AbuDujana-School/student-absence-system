-- Disposable PostgreSQL only; all fixture changes rolled back.
begin;
do $$
declare p uuid; y uuid; s uuid; v uuid; m jsonb; stored jsonb; current_path text;
begin
 update academic_performance.academic_years set status='planned' where status='active';
 insert into academic_performance.academic_years(label,status,created_by) values('2091/2092','active','fixture') returning id into y;
 insert into academic_performance.academic_periods(academic_year_id,term_code,created_by) values(y,'first','fixture') returning id into p;
 insert into public.students(id,class_name,student_name) values(900101,'1/11','طالب تجريبي ألف'),(900102,'1/11','طالب تجريبي باء');
 insert into academic_performance.academic_subjects(name,normalized_name,created_by) values('fixture-full','fixture-full','fixture') returning id into s;
 insert into public.timetable_weekly_cells(version_id,teacher_source_name,matched_teacher_name,match_status,weekday,period,cell_status,class_sections,subject)
 select id,'معلم اختبار','معلم اختبار','matched','الأحد',1,'teaching','["1/11"]','fixture-full' from public.timetable_weekly_versions where status='active' order by version desc limit 1;
 current_path:='components/'||p::text||'/'||gen_random_uuid()::text||'.xls';
 begin
  perform public.academic_component_save(p,'1/11',s,'full',repeat('a',64),'full.xls','[{"name":"طالب تجريبي ألف","score":100}]','fixture',current_path);
  raise exception 'unconfigured full accepted';
 exception when others then if sqlerrm<>'ASSESSMENT_POLICY_CONFLICT' then raise; end if;end;
 perform public.academic_assessment_configure(p,'1/11',s,'full','fixture no exam','fixture');
 stored:=public.academic_component_save(p,'1/11',s,'full',repeat('a',64),'full.xls','[{"name":"طالب تجريبي ألف","score":100},{"name":"طالب تجريبي باء","score":0}]','fixture',current_path);
 v:=(stored->>'id')::uuid;
 if (public.academic_component_save(p,'1/11',s,'full',repeat('a',64),'full.xls','[{"name":"طالب تجريبي ألف","score":100},{"name":"طالب تجريبي باء","score":0}]','fixture',current_path)->>'id')::uuid<>v then raise exception 'retry mismatch';end if;
 m:=public.academic_component_marks(p,'1/11','fixture-full',null);
 if not exists(select 1 from jsonb_array_elements(m->'rows') x where (x->>'student_id')::bigint=900101 and (x->>'total_score')::numeric=100 and x->'final_mastered'='null'::jsonb) then raise exception 'full mark incorrect';end if;
 if not exists(select 1 from jsonb_array_elements(m->'rows') x where (x->>'student_id')::bigint=900102 and (x->>'total_score')::numeric=0) then raise exception 'zero lost';end if;
 if (public.academic_component_mastery(p,null,null)->>'tested_count')::int<>0 then raise exception 'full leaked into final mastery';end if;
 if jsonb_array_length(public.academic_assessment_saved_groups(p,'1/11',array[]::text[]))<>0 then raise exception 'scope leaked';end if;
 if jsonb_array_length(public.academic_assessment_saved_groups(p,'1/11',array['1/11'||chr(31)||'fixture-full']))<>1 then raise exception 'full undiscoverable';end if;
 if not exists(select 1 from jsonb_array_elements(public.academic_assessment_readiness(p,'1/11')->'pairs') x where x->>'subject_name'='fixture-full' and (x->>'complete_count')::int=2) then raise exception 'readiness coverage incorrect';end if;
 begin
  perform public.academic_assessment_configure(p,'1/11',s,'paired','fixture conflict','fixture');
  raise exception 'active version changed policy';
 exception when others then if sqlerrm<>'ACTIVE_COMPONENT_CONFLICT' then raise;end if;end;
 if has_function_privilege('authenticated','public.academic_assessment_configure(uuid,text,uuid,text,text,text)','execute') then raise exception 'public write access';end if;
end $$;
rollback;
