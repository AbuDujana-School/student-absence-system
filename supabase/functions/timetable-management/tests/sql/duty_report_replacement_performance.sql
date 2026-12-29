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
rollback;
