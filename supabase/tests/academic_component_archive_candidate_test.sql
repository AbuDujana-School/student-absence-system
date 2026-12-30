-- Disposable PostgreSQL only. All fixture mutations rolled back.
begin;
do $$
declare p uuid; y uuid; s uuid; f uuid; c uuid; i integer; other uuid; blocked boolean:=false; rows jsonb:='[{"name":"طالب مكون اختباري","score":45}]';
begin
 update academic_performance.academic_years set status='planned' where status='active';
 insert into academic_performance.academic_years(label,status,created_by) values('2090/2091','active','fixture') returning id into y;
 insert into academic_performance.academic_periods(academic_year_id,term_code,created_by) values(y,'first','fixture') returning id into p;
 insert into public.students(id,class_name,student_name) values(900001,'1/11','طالب مكون اختباري');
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
 begin
 other:=public.academic_component_save(p,'1/11',s,'final',repeat('c',64),'new.xls',rows,'fixture','components/'||p::text||'/'||gen_random_uuid()::text||'.xls')->>'id';
 exception when others then if sqlerrm='ACADEMIC_COMPONENT_ALREADY_ACTIVE' then blocked:=true;else raise;end if; end;
 if not blocked then raise exception 'replacement allowed';end if;
 perform public.academic_component_withdraw(c,p,'1/11',s,'continuous','fixture reason','fixture');
 if jsonb_array_length(public.academic_component_list(p))<>9 then raise exception 'withdraw scope not isolated';end if;
 if (public.academic_component_mastery(p,null,null)->>'tested_count')::int<>5 then raise exception 'withdrawing continuous affected mastery';end if;
 if not exists(select 1 from academic_performance.academic_component_versions where id=f and withdrawn_at is null) then raise exception 'final affected';end if;
 if (select count(*) from academic_performance.academic_component_audit where target_id=c::text)<>2 then raise exception 'audit missing';end if;
 if has_function_privilege('authenticated','public.academic_component_save(uuid,text,uuid,text,text,text,jsonb,text,text)','execute') then raise exception 'unexpected client grant';end if;
end $$;
rollback;
