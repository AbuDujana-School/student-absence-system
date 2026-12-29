-- Representative synthetic volume, rolled back. Never point this at school data.
begin;
insert into public.duty_report_current_observations(reported_by,late_date,period,teacher_name,department_name,class_names,subjects,academic_term_label,timetable_version_id)
select 'Synthetic Reporter '||r, date '2026-09-01'+d, p, 'Synthetic Teacher '||t, 'Synthetic Department',
  array['1/9','2/9'],array['Synthetic Subject'],'Synthetic Term','00000000-0000-0000-0000-000000000001'::uuid
from generate_series(0,59) d cross join generate_series(1,8) p cross join generate_series(1,20) t cross join generate_series(1,2) r;
analyze public.duty_report_current_observations;
explain (analyze,buffers) select * from public.read_current_duty_observations_v1('2026-09-01','2026-10-30',null,null,null,1000);
explain (analyze,buffers) select * from public.read_current_duty_observations_v1('2026-09-01','2026-10-30','2026-10-01',5,'Synthetic Teacher 10',1000);
do $$ begin
 if (select count(*) from public.read_current_duty_observations_v1('2026-09-01','2026-10-30',null,null,null,1000))<>1000 then raise exception 'page size mismatch';end if;
 if (select count(distinct (late_date,period,teacher_name)) from public.read_current_duty_observations_v1('2026-09-01','2026-10-30',null,null,null,1000))<>1000 then raise exception 'duplicated teachers in representative volume';end if;
end $$;
-- Measure the actual batch write too; keep the test bounded and roll it back.
set local role service_role;
explain (analyze,buffers) select public.replace_duty_report_v1(
 'Perf Reporter','2026-12-07','الاثنين',8,'00000000-0000-0000-0000-000000000041','[]',
 (select jsonb_agg(jsonb_build_object('class_name',n||'/9','teacher_name','Teacher '||n,'subject','Math')) from generate_series(1,28) n),
 (select jsonb_agg(jsonb_build_object('teacher_name','Teacher '||n,'department_name','Math','class_names',jsonb_build_array(n||'/9'),
  'subjects','["Math"]'::jsonb,'academic_term_label','Synthetic Term','timetable_version_id','00000000-0000-0000-0000-000000000001')) from generate_series(1,28) n)
);
explain (analyze,buffers) select public.replace_duty_report_v1(
 'Perf Reporter','2026-12-07','الاثنين',8,'00000000-0000-0000-0000-000000000042',
 (select jsonb_agg(jsonb_build_object('id',id,'class_name',class_name,'status',status)) from public.duty_reports where reported_by='Perf Reporter'),
 (select jsonb_agg(jsonb_build_object('class_name',n||'/10','teacher_name','Teacher '||n,'subject','Math')) from generate_series(1,28) n),
 (select jsonb_agg(jsonb_build_object('teacher_name','Teacher '||n,'department_name','Math','class_names',jsonb_build_array(n||'/10'),
  'subjects','["Math"]'::jsonb,'academic_term_label','Synthetic Term','timetable_version_id','00000000-0000-0000-0000-000000000001')) from generate_series(1,28) n)
);
do $$ begin
 if (select count(*) from public.duty_reports where reported_by='Perf Reporter')<>28 or
    exists(select 1 from public.duty_reports where reported_by='Perf Reporter' and class_name like '%/9') then raise exception 'batch replacement duplicates';end if;
end $$;
reset role;
rollback;
