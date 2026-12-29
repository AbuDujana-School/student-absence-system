\set ON_ERROR_STOP on
set role service_role;
insert into public.duty_reports(id,date_str,day_num,period,class_name,reported_by,status) values
 ('old-a','2026-12-07','الاثنين',1,'1/9','Reporter A','pending'),
 ('old-duplicate','2026-12-07','الاثنين',1,'1/9','Reporter A','pending'),
 ('other-period','2026-12-07','الاثنين',2,'3/9','Reporter A','pending'),
 ('reviewed','2026-12-07','الاثنين',3,'4/9','Reporter A','absence'),
 ('other-legacy','2026-12-07','الاثنين',1,'5/9','Legacy Other','pending');
insert into public.duty_teacher_lateness_ledger(late_date,period,academic_term_start,academic_term_end,academic_term_label,timetable_version_id,teacher_name,class_names,subjects,reported_by)
values ('2026-12-07',1,'2026-09-01','2026-12-31','Term','00000000-0000-0000-0000-000000000001','Old Teacher',array['1/9'],array['Old'],'Reporter A'),
 ('2026-12-07',1,'2026-09-01','2026-12-31','Term','00000000-0000-0000-0000-000000000001','Legacy Teacher',array['5/9'],array['Other'],'Legacy Other');

do $$
declare r jsonb; expected jsonb; selected jsonb; observations jsonb; current_id text;
begin
 expected:='[{"id":"old-a","class_name":"1/9","status":"pending"},{"id":"old-duplicate","class_name":"1/9","status":"pending"}]';
 selected:='[{"class_name":"2/9","teacher_name":"New Teacher","subject":"Math"}]';
 observations:='[{"teacher_name":"New Teacher","department_name":"Math","class_names":["2/9"],"subjects":["Math"],"academic_term_label":"Term","timetable_version_id":"00000000-0000-0000-0000-000000000001"}]';
 r:=public.replace_duty_report_v1('Reporter A','2026-12-07','الاثنين',1,'00000000-0000-0000-0000-000000000011',expected,selected,observations);
 if not (r->>'ok')::boolean or jsonb_array_length(r->'rows')<>1 then raise exception 'replace failed: %',r; end if;
 current_id:=r->'rows'->0->>'id';
 if (select count(*) from public.duty_reports where reported_by='Reporter A' and period=1)<>1
    or not exists(select 1 from public.duty_report_revision_history where jsonb_array_length(prior_reports)=2)
    or not exists(select 1 from public.duty_reports where id='other-period')
    or not exists(select 1 from public.duty_reports where id='other-legacy') then raise exception 'archive/scope failed'; end if;
 if (select count(*) from public.duty_teacher_lateness_ledger)<>2 then raise exception 'historical ledger changed'; end if;
 if exists(select 1 from public.read_current_duty_observations_v1('2026-12-07','2026-12-07',null,null,null,1000) where teacher_name='Old Teacher')
    or not exists(select 1 from public.read_current_duty_observations_v1('2026-12-07','2026-12-07',null,null,null,1000) where teacher_name='New Teacher' and class_names=array['2/9']) then raise exception 'active projection failed'; end if;
 r:=public.replace_duty_report_v1('Reporter A','2026-12-07','الاثنين',1,'00000000-0000-0000-0000-000000000011',expected,selected,observations);
 if not (r->>'replayed')::boolean or (r->'rows'->0->>'id')<>current_id then raise exception 'idempotent retry failed'; end if;
 r:=public.replace_duty_report_v1('Reporter A','2026-12-07','الاثنين',1,'00000000-0000-0000-0000-000000000012',expected,'[]','[]');
 if r->>'code'<>'conflict' then raise exception 'stale device was not rejected'; end if;
 r:=public.replace_duty_report_v1('Reporter B','2026-12-07','الاثنين',1,'00000000-0000-0000-0000-000000000013','[]',selected,observations);
 if not (r->>'ok')::boolean then raise exception 'second reporter failed'; end if;
 if (select count(*) from public.read_current_duty_observations_v1('2026-12-07','2026-12-07',null,null,null,1000) where teacher_name='New Teacher')<>1 then raise exception 'duplicate teacher observation'; end if;
 if (select count(*) from public.read_current_duty_observations_v1('2026-12-07','2026-12-07','2026-12-07',1,'Legacy Teacher',1000))<>1 then raise exception 'keyset pagination failed'; end if;
 expected:=jsonb_build_array(jsonb_build_object('id',current_id,'class_name','2/9','status','pending'));
 r:=public.replace_duty_report_v1('Reporter A','2026-12-07','الاثنين',1,'00000000-0000-0000-0000-000000000014',expected,'[]','[]');
 if not (r->>'ok')::boolean or jsonb_array_length(r->'rows')<>0 or not exists(select 1 from public.read_current_duty_observations_v1('2026-12-07','2026-12-07',null,null,null,1000) where teacher_name='New Teacher' and reported_by='Reporter B') then raise exception 'clear wrongly removed other reporter'; end if;
 r:=public.replace_duty_report_v1('Reporter A','2026-12-07','الاثنين',3,'00000000-0000-0000-0000-000000000015','[{"id":"reviewed","class_name":"4/9","status":"absence"}]','[]','[]');
 if r->>'code'<>'reviewed' or not exists(select 1 from public.duty_reports where id='reviewed' and status='absence') then raise exception 'review protection failed'; end if;
 -- Stale administrator may not recreate an archived identity.
 r:=public.review_duty_report_v1('old-a','absence','pending',null,'Manager');
 if r->>'code'<>'missing' or exists(select 1 from public.duty_reports where id='old-a') then raise exception 'stale review resurrected report'; end if;
 r:=public.review_duty_report_v1('other-period','late','pending',null,'Manager');
 if not (r->>'ok')::boolean or r->'row'->>'reviewed_by'<>'Manager' then raise exception 'review failed'; end if;
 r:=public.review_duty_report_v1('other-period','absence','pending',null,'Other Manager');
 if r->>'code'<>'conflict' then raise exception 'review CAS failed'; end if;
 -- Forced error after raw row replacement: duplicate PK in observations.
 begin
   perform public.replace_duty_report_v1('Reporter C','2026-12-07','الاثنين',1,'00000000-0000-0000-0000-000000000016','[]',selected,observations||observations);
   raise exception 'expected rollback';
 exception when unique_violation then null;
 end;
 if exists(select 1 from public.duty_reports where reported_by='Reporter C') or exists(select 1 from public.duty_report_group_revisions where reported_by='Reporter C') then raise exception 'transaction rollback failed'; end if;
 -- Repeating the same selection under a new request is a read-only no-op.
 r:=public.replace_duty_report_v1('Metadata Reporter','2026-12-07','الاثنين',6,'00000000-0000-0000-0000-000000000031','[]',selected,observations);
 current_id:=r->'rows'->0->>'id';
 expected:=jsonb_build_array(jsonb_build_object('id',current_id,'class_name','2/9','status','pending'));
 r:=public.replace_duty_report_v1('Metadata Reporter','2026-12-07','الاثنين',6,'00000000-0000-0000-0000-000000000032',expected,selected,observations);
 if (r->>'revision')::int<>1 or (select count(*) from public.duty_report_revision_history where reported_by='Metadata Reporter')<>1 then raise exception 'unchanged selection generated a revision'; end if;
 selected:='[{"class_name":"2/9","teacher_name":"Corrected Teacher","subject":"Science"}]';
 observations:='[{"teacher_name":"Corrected Teacher","department_name":"Science","class_names":["2/9"],"subjects":["Science"],"academic_term_label":"Term","timetable_version_id":"00000000-0000-0000-0000-000000000001"}]';
 r:=public.replace_duty_report_v1('Metadata Reporter','2026-12-07','الاثنين',6,'00000000-0000-0000-0000-000000000033',expected,selected,observations);
 if r->'rows'->0->>'id'<>current_id or r->'rows'->0->>'teacher_name'<>'Corrected Teacher'
    or exists(select 1 from public.read_current_duty_observations_v1('2026-12-07','2026-12-07',null,null,null,1000) where teacher_name='New Teacher' and period=6)
    or not exists(select 1 from public.read_current_duty_observations_v1('2026-12-07','2026-12-07',null,null,null,1000) where teacher_name='Corrected Teacher' and period=6) then raise exception 'metadata and projection disagree'; end if;
end $$;
reset role;
set role anon;
do $$ begin
 begin perform public.replace_duty_report_v1('Reporter A','2026-12-07','الاثنين',1,'00000000-0000-0000-0000-000000000017','[]','[]','[]');raise exception 'anon RPC allowed';exception when insufficient_privilege then null;end;
 begin perform public.read_current_duty_observations_v1('2026-12-07','2026-12-07',null,null,null,1000);raise exception 'anon report allowed';exception when insufficient_privilege then null;end;
 begin perform public.review_duty_report_v1('other-period','absence','late',null,'Forged');raise exception 'anon review allowed';exception when insufficient_privilege then null;end;
 begin perform count(*) from public.duty_report_revision_history;raise exception 'anon archive allowed';exception when insufficient_privilege then null;end;
 begin insert into public.duty_reports(id,date_str,period,class_name,reported_by) values('old-a','2026-12-07',1,'1/9','Reporter A');raise exception 'legacy reinsertion allowed';exception when insufficient_privilege then null;end;
 begin update public.duty_reports set status='absence' where reported_by='Metadata Reporter' and period=6;raise exception 'legacy direct review allowed';exception when insufficient_privilege then null;end;
 -- Existing legacy unupgraded group remains writable; direct delete stays denied.
 insert into public.duty_reports(id,date_str,period,class_name,reported_by) values('legacy-new','2026-12-07',4,'3/9','Legacy Other');
 begin delete from public.duty_reports where id='legacy-new';raise exception 'public delete allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
-- Fixed representative read and plan: all data are synthetic.
explain (analyze,buffers) select * from public.read_current_duty_observations_v1('2026-12-01','2026-12-31',null,null,null,1000);
