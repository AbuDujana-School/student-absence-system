-- REVIEW CANDIDATE ONLY. Requires academic_assessment_unification.sql.
begin;
alter table academic_performance.academic_assessment_policies add column enrolled_student_ids bigint[];
-- Null = all students in the class; explicit list = elective enrollment.
create or replace function public.academic_assessment_set_policy(
 p_period uuid,p_class text,p_subject uuid,p_mode text,p_reason text,p_actor text,p_students bigint[]
) returns boolean language plpgsql set search_path=pg_catalog as $$
begin
 if p_students is not null and (p_mode='excluded' or cardinality(p_students) not between 1 and 1000
  or cardinality(p_students)<>(select count(distinct x) from unnest(p_students) x)
  or exists(select 1 from unnest(p_students) x where not exists(select 1 from public.students s where s.id=x and s.class_name=p_class)))
 then raise exception 'INVALID_ELECTIVE_ROSTER'; end if;
 if p_mode='excluded' and exists(select 1 from academic_performance.academic_imports i where i.academic_period_id=p_period and i.class_name=p_class and i.subject_id=p_subject and i.status='approved')
 then raise exception 'APPROVED_TOTAL_CONFLICT'; end if;
 perform public.academic_assessment_configure(p_period,p_class,p_subject,p_mode,p_reason,p_actor);
 update academic_performance.academic_assessment_policies set enrolled_student_ids=(case when p_students is null then null else array(select x from unnest(p_students) x order by x) end)
 where period_id=p_period and class_name=p_class and subject_id=p_subject;
 return true;
end $$;

create table academic_performance.academic_assessment_class_approvals(
 id uuid primary key default gen_random_uuid(),period_id uuid not null references academic_performance.academic_periods(id),
 class_name text not null references public.classes(name),snapshot jsonb not null,
 actor text not null,reason text not null check(length(btrim(reason)) between 5 and 500),
 approved_at timestamptz not null default clock_timestamp()
);
alter table academic_performance.academic_assessment_class_approvals enable row level security;
revoke all on academic_performance.academic_assessment_class_approvals from public,anon,authenticated;
grant select,insert on academic_performance.academic_assessment_class_approvals to service_role;
create index academic_assessment_approvals_latest_idx on academic_performance.academic_assessment_class_approvals(period_id,class_name,approved_at desc,id desc);

-- Build one deterministic snapshot. The legacy archive may supply an approved /100
-- total when component data do not exist. If both exist, both must fully agree.
create or replace function academic_performance.assessment_class_snapshot(p_period uuid,p_class text)
returns jsonb language sql stable set search_path=pg_catalog as $$
with roster as materialized (select id,student_name from public.students where class_name=p_class),
 timetable as materialized (
 select e.subject_id,coalesce(s.name,e.subject_name) subject_name,e.matched
 from academic_performance.assessment_expected_pairs(p_period,p_class) e
 left join academic_performance.academic_subjects s on s.id=e.subject_id
 group by e.subject_id,coalesce(s.name,e.subject_name),e.matched
), versions as materialized (
 select v.id,v.subject_id,v.kind from academic_performance.academic_component_versions v
 where v.period_id=p_period and v.class_name=p_class and v.withdrawn_at is null and v.superseded_at is null
), imports as materialized (
 select i.id,i.subject_id from academic_performance.academic_imports i
 where i.academic_period_id=p_period and i.class_name=p_class and i.status='approved'
), extras as (
 select subject_id from versions union select subject_id from imports
), expected as (
 select * from timetable
 union all select s.id,s.name,false from extras x join academic_performance.academic_subjects s on s.id=x.subject_id
 where not exists(select 1 from timetable t where t.subject_id=x.subject_id)
), policies as materialized (
 select e.*,p.mode,p.enrolled_student_ids,p.updated_at,
 (select count(*) from versions v where v.subject_id=e.subject_id) version_count,
 (select count(*) from imports i where i.subject_id=e.subject_id) import_count,
 coalesce((select jsonb_agg(v.id order by v.id) from versions v where v.subject_id=e.subject_id),'[]'::jsonb) version_ids,
 coalesce((select jsonb_agg(i.id order by i.id) from imports i where i.subject_id=e.subject_id),'[]'::jsonb) import_ids
 from expected e left join academic_performance.academic_assessment_policies p on p.period_id=p_period and p.class_name=p_class and p.subject_id=e.subject_id
), component as materialized (
 select v.subject_id,s.student_id,max(s.score) filter(where v.kind='continuous') continuous,
 max(s.score) filter(where v.kind='final') final,max(s.score) filter(where v.kind='full') full_score
 from versions v join academic_performance.academic_component_scores s on s.version_id=v.id
 group by v.subject_id,s.student_id
), legacy as materialized (
 select i.subject_id,r.student_id,count(*) n,
 max(r.score) filter(where r.result_status='included' and r.max_score=100 and r.score between 0 and 100) total
 from imports i join academic_performance.academic_results r on r.import_id=i.id
 group by i.subject_id,r.student_id
), enrolled as materialized (
 select p.subject_id,p.subject_name,p.mode,p.version_count,p.import_count,r.id student_id,
 case when p.mode='full' then c.full_score when p.mode='paired' then c.continuous+c.final end component_score,
 case when l.n=1 then l.total end legacy_score
 from policies p cross join roster r
 left join component c on c.subject_id=p.subject_id and c.student_id=r.id
 left join legacy l on l.subject_id=p.subject_id and l.student_id=r.id
 where p.matched and p.mode in ('full','paired') and (p.enrolled_student_ids is null or r.id=any(p.enrolled_student_ids))
), marks as materialized (
 select *,case
 when import_count>1 then null
 when version_count>0 and import_count>0 then case when component_score=legacy_score then component_score end
 when version_count>0 then component_score
 when import_count=1 then legacy_score end score,
 case when version_count>0 and import_count>0 then 'reconciled' when version_count>0 then 'components' else 'legacy' end source
 from enrolled
), checks as materialized (
 select p.subject_id,p.subject_name,p.matched,p.mode,p.updated_at,p.enrolled_student_ids,p.version_ids,p.import_ids,
 (select count(*) from marks m where m.subject_id=p.subject_id) expected_count,
 (select count(*) from marks m where m.subject_id=p.subject_id and m.score is not null) complete_count,
 (p.enrolled_student_ids is not null and exists(select 1 from unnest(p.enrolled_student_ids) x where not exists(select 1 from roster r where r.id=x))) roster_conflict,
 (p.mode='excluded' and (p.import_count>0 or p.version_count>0)
  or exists(select 1 from component c where c.subject_id=p.subject_id and not exists(select 1 from enrolled m where m.subject_id=c.subject_id and m.student_id=c.student_id))
  or exists(select 1 from legacy l where l.subject_id=p.subject_id and not exists(select 1 from enrolled m where m.subject_id=l.subject_id and m.student_id=l.student_id))
 ) source_conflict
 from policies p
), student_rollups as materialized (
 select r.id student_id,r.student_name,p_class class_name,
 count(m.subject_id) expected_subject_count,count(m.score) scored_subject_count,
 (count(m.subject_id)>0 and count(m.subject_id)=count(m.score)) is_complete,
 sum(m.score) total_score,100*count(m.subject_id) max_total_score,
 coalesce(jsonb_agg(jsonb_build_object('subject_name',m.subject_name,'score',m.score,'max_score',100,'source',m.source,'mode',m.mode) order by m.subject_name,m.subject_id) filter(where m.subject_id is not null),'[]'::jsonb) subjects
 from roster r left join marks m on m.student_id=r.id group by r.id,r.student_name
)
select jsonb_build_object('class_name',p_class,
 'status',case when exists(select 1 from academic_performance.academic_periods where id=p_period)
 and exists(select 1 from checks) and exists(select 1 from roster)
 and not exists(select 1 from checks where not matched or mode is null or roster_conflict or source_conflict or (mode<>'excluded' and (expected_count=0 or complete_count<>expected_count)))
 and not exists(select 1 from student_rollups where not is_complete) then 'ready_for_review' else 'incomplete' end,
 'pairs',coalesce((select jsonb_agg(to_jsonb(c) order by c.subject_name,c.subject_id) from checks c),'[]'::jsonb),
 'students',coalesce((select jsonb_agg(to_jsonb(r) order by r.student_id) from student_rollups r),'[]'::jsonb))
$$;
create or replace function public.academic_assessment_readiness(p_period uuid,p_class text)
returns jsonb language sql stable set search_path=pg_catalog as $$
 with current_doc as (select academic_performance.assessment_class_snapshot(p_period,p_class) doc),
 last_approval as (select id,snapshot,approved_at from academic_performance.academic_assessment_class_approvals where period_id=p_period and class_name=p_class order by approved_at desc,id desc limit 1)
 select (doc-'students')||jsonb_build_object('status',case when l.snapshot=doc and doc->>'status'='ready_for_review' then 'approved' else doc->>'status' end,'approval_id',case when l.snapshot=doc then l.id end,'previous_approval',l.id is not null,'review_token',md5(doc::text))
 from current_doc left join last_approval l on true
$$;
create or replace function public.academic_assessment_approve(p_period uuid,p_class text,p_actor text,p_reason text,p_review_token text)
returns uuid language plpgsql set search_path=pg_catalog as $$
declare doc jsonb; approval uuid;
begin
 perform 1 from academic_performance.academic_periods where id=p_period and status not in ('approved','archived') for update;
 if not found then raise exception 'PERIOD_CLOSED'; end if;
 if length(btrim(coalesce(p_reason,''))) not between 5 and 500 or nullif(btrim(p_actor),'') is null then raise exception 'INVALID_APPROVAL'; end if;
 doc:=academic_performance.assessment_class_snapshot(p_period,p_class);
 if doc->>'status'<>'ready_for_review' then raise exception 'ASSESSMENT_INCOMPLETE'; end if;
 if p_review_token is distinct from md5(doc::text) then raise exception 'ASSESSMENT_REVIEW_STALE'; end if;
 select a.id into approval from (select id,snapshot from academic_performance.academic_assessment_class_approvals where period_id=p_period and class_name=p_class order by approved_at desc,id desc limit 1) a where a.snapshot=doc;
 if approval is not null then return approval; end if;
 insert into academic_performance.academic_assessment_class_approvals(period_id,class_name,snapshot,actor,reason)
 values(p_period,p_class,doc,p_actor,p_reason) returning id into approval;
 return approval;
end $$;
-- Class and grade-wide ranking uses identical rules; any stale approval blocks
-- official ranks for that scope. Ranking is by exact unrounded ratio.
create or replace function public.academic_assessment_get_toppers(p_period uuid,p_grade integer,p_class text,p_student bigint,p_offset integer,p_limit integer,p_students bigint[] default null)
returns jsonb language sql stable set search_path=pg_catalog as $$
with classes as materialized (
 select name from public.classes where
 (case when split_part(name,'/',1) in ('9','10','11','12') then split_part(name,'/',1) else split_part(name,'/',2) end)=p_grade::text
 and (p_class is null or name=p_class)
), docs as materialized (
 select c.name,academic_performance.assessment_class_snapshot(p_period,c.name) doc,a.snapshot,a.id
 from classes c left join lateral(select id,snapshot from academic_performance.academic_assessment_class_approvals where period_id=p_period and class_name=c.name order by approved_at desc,id desc limit 1) a on true
), state as (
 select count(*) class_count,count(*) filter(where doc=snapshot and doc->>'status'='ready_for_review') approved_count
 from docs
), students as (
 select s.* from docs d cross join lateral jsonb_to_recordset(d.snapshot->'students')
 s(student_id bigint,student_name text,class_name text,expected_subject_count bigint,scored_subject_count bigint,is_complete boolean,total_score numeric,max_total_score numeric,subjects jsonb)
 where d.doc=d.snapshot and d.doc->>'status'='ready_for_review'
), ranking as (
 select s.*,rank() over(order by total_score/nullif(max_total_score,0) desc) rank,
 row_number() over(order by total_score/nullif(max_total_score,0) desc,student_name,student_id) position,
 round(100*total_score/nullif(max_total_score,0),2) percentage
 from students s where is_complete and max_total_score>0
), ready as (
 select class_count>0 and class_count=approved_count and not exists(select 1 from students group by student_id having count(*)>1) ok from state
)
select case when p_class is null and p_students is null
 and exists(select 1 from academic_performance.academic_periods where id=p_period and status in ('approved','archived'))
 and not exists(select 1 from academic_performance.academic_assessment_policies where period_id=p_period)
 and not exists(select 1 from academic_performance.academic_component_versions where period_id=p_period)
 then public.academic_performance_get_grade_toppers(p_period,p_grade,p_student,p_offset,p_limit)
 else jsonb_build_object('grade',p_grade,'class_name',p_class,'unified',true,
 'revision',case when (select ok from ready) then (select md5(string_agg(id::text,',' order by name)) from docs) end,
 'status',case when not exists(select 1 from academic_performance.academic_periods where id=p_period) then 'period_not_found'
 when (select class_count from state)=0 then 'no_classes' when (select ok from ready) then 'ready' else 'partial' end,
 'expected_subject_count',coalesce((select sum(jsonb_array_length(doc->'pairs')) from docs),0),
 'approved_subject_count',coalesce((select sum(jsonb_array_length(doc->'pairs')) from docs where doc=snapshot and doc->>'status'='ready_for_review'),0),
 'missing_pairs',coalesce((select jsonb_agg(jsonb_build_object('class_name',name,'subject_name','بانتظار اعتماد الشعبة')) from docs where doc is distinct from snapshot or doc->>'status'<>'ready_for_review'),'[]'::jsonb),
 'missing_subject_count',(select class_count-approved_count from state),
 'ranked_student_count',case when (select ok from ready) then (select count(*) from ranking) else 0 end,
 'excluded_student_count',0,
 'rankings',case when (select ok from ready) then coalesce((select jsonb_agg((to_jsonb(r)-'subjects'-'position')||jsonb_build_object('subject_count',expected_subject_count) order by position) from ranking r where position>greatest(0,p_offset) and position<=greatest(0,p_offset)+least(200,greatest(1,p_limit))),'[]'::jsonb) else '[]'::jsonb end,
 'student_detail',case when (select ok from ready) and p_student is not null then (select (to_jsonb(r)-'position')||jsonb_build_object('recorded_subject_count',scored_subject_count) from ranking r where student_id=p_student) end,
 'student_details',case when (select ok from ready) and cardinality(p_students) between 1 and 200 then coalesce((select jsonb_agg((to_jsonb(r)-'position')||jsonb_build_object('recorded_subject_count',scored_subject_count) order by position) from ranking r where student_id=any(p_students)),'[]'::jsonb) else '[]'::jsonb end) end
$$;
revoke execute on function academic_performance.assessment_class_snapshot(uuid,text) from public,anon,authenticated;
grant execute on function academic_performance.assessment_class_snapshot(uuid,text) to service_role;
revoke execute on function public.academic_assessment_set_policy(uuid,text,uuid,text,text,text,bigint[]) from public,anon,authenticated;
grant execute on function public.academic_assessment_set_policy(uuid,text,uuid,text,text,text,bigint[]) to service_role;
revoke execute on function public.academic_assessment_approve(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.academic_assessment_approve(uuid,text,text,text,text) to service_role;
revoke execute on function public.academic_assessment_get_toppers(uuid,integer,text,bigint,integer,integer,bigint[]) from public,anon,authenticated;
grant execute on function public.academic_assessment_get_toppers(uuid,integer,text,bigint,integer,integer,bigint[]) to service_role;
create or replace function public.academic_assessment_approval_capability() returns boolean language sql stable set search_path=pg_catalog as $$select true$$;
revoke execute on function public.academic_assessment_approval_capability() from public,anon,authenticated;
grant execute on function public.academic_assessment_approval_capability() to service_role;
commit;
