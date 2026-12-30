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
create index if not exists academic_assessment_component_student_lookup_idx on academic_performance.academic_component_scores(student_id,version_id);
create index academic_assessment_approvals_latest_idx on academic_performance.academic_assessment_class_approvals(period_id,class_name,approved_at desc,id desc);

-- A transfer is eligible only with the same immutable student ID, grade,
-- subject and explicitly configured assessment mode in both official schedules.
create or replace function academic_performance.assessment_grade(p_class text)
returns text language sql immutable set search_path=pg_catalog as $$
 select case when split_part(p_class,'/',1) in ('9','10','11','12') then split_part(p_class,'/',1) else split_part(p_class,'/',2) end
$$;
create or replace function academic_performance.assessment_transfer_valid(p_period uuid,p_from text,p_to text,p_subject uuid,p_student bigint)
returns boolean language sql stable set search_path=pg_catalog as $$
 select p_from<>p_to and academic_performance.assessment_grade(p_from)=academic_performance.assessment_grade(p_to)
 and exists(select 1 from academic_performance.academic_assessment_policies f
 join academic_performance.academic_assessment_policies t on t.period_id=f.period_id and t.subject_id=f.subject_id and t.mode=f.mode
 where f.period_id=p_period and f.class_name=p_from and t.class_name=p_to and f.subject_id=p_subject
 and f.mode in ('paired','full')
 and (f.enrolled_student_ids is null or p_student=any(f.enrolled_student_ids))
 and (t.enrolled_student_ids is null or p_student=any(t.enrolled_student_ids))
 and exists(select 1 from academic_performance.assessment_expected_pairs(p_period,p_from) e where e.matched and e.subject_id=p_subject)
 and exists(select 1 from academic_performance.assessment_expected_pairs(p_period,p_to) e where e.matched and e.subject_id=p_subject))
$$;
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
 case when (select count(*) from imports i where i.subject_id=e.subject_id)=1 then (select i.grade_scale_snapshot from academic_performance.academic_imports i join imports a on a.id=i.id where a.subject_id=e.subject_id) when e.subject_id is not null then to_jsonb(public.academic_performance_get_grade_scale(p_period,
 case academic_performance.assessment_grade(p_class) when '9' then 'الصف التاسع' when '10' then 'الصف العاشر' when '11' then 'الصف الحادي عشر' when '12' then 'الصف الثاني عشر' end,p_class,e.subject_id)) end grading_scale,
 (select count(*) from versions v where v.subject_id=e.subject_id) version_count,
 (select count(*) from imports i where i.subject_id=e.subject_id) import_count,
 coalesce((select jsonb_agg(v.id order by v.id) from versions v where v.subject_id=e.subject_id),'[]'::jsonb) version_ids,
 coalesce((select jsonb_agg(i.id order by i.id) from imports i where i.subject_id=e.subject_id),'[]'::jsonb) import_ids
 from expected e left join academic_performance.academic_assessment_policies p on p.period_id=p_period and p.class_name=p_class and p.subject_id=e.subject_id
), component_rows as materialized (
 select v.subject_id,v.kind,v.id version_id,s.student_id,s.score,p_class source_class
 from versions v join academic_performance.academic_component_scores s on s.version_id=v.id
 union all
 select v.subject_id,v.kind,v.id,s.student_id,s.score,v.class_name
 from roster r join academic_performance.academic_component_scores s on s.student_id=r.id
 join academic_performance.academic_component_versions v on v.id=s.version_id
 where v.period_id=p_period and v.class_name<>p_class and v.withdrawn_at is null and v.superseded_at is null
 and academic_performance.assessment_transfer_valid(p_period,v.class_name,p_class,v.subject_id,r.id)
), component as materialized (
 select subject_id,student_id,
 case when count(distinct score) filter(where kind='continuous')=1 then max(score) filter(where kind='continuous') end continuous,
 case when count(distinct score) filter(where kind='final')=1 then max(score) filter(where kind='final') end final,
 case when count(distinct score) filter(where kind='full')=1 then max(score) filter(where kind='full') end full_score,
 (count(distinct score) filter(where kind='continuous')>1 or count(distinct score) filter(where kind='final')>1 or count(distinct score) filter(where kind='full')>1) conflict,
 jsonb_agg(jsonb_build_object('id',version_id,'class',source_class,'kind',kind,'score',score) order by version_id) sources
 from component_rows group by subject_id,student_id
), legacy_rows as materialized (
 select i.subject_id,r.student_id,r.score,r.max_score,r.result_status,i.id import_id,p_class source_class
 from imports i join academic_performance.academic_results r on r.import_id=i.id
 union all
 select i.subject_id,r.student_id,r.score,r.max_score,r.result_status,i.id,i.class_name
 from roster st join academic_performance.academic_results r on r.student_id=st.id
 join academic_performance.academic_imports i on i.id=r.import_id
 where i.academic_period_id=p_period and i.class_name<>p_class and i.status='approved'
 and academic_performance.assessment_transfer_valid(p_period,i.class_name,p_class,i.subject_id,st.id)
), legacy as materialized (
 select subject_id,student_id,
 case when count(distinct score)=1 and bool_and(coalesce(result_status='included' and max_score=100 and score between 0 and 100,false))
 and count(*)=count(distinct import_id) then max(score) end total,
 jsonb_agg(jsonb_build_object('id',import_id,'class',source_class,'score',score) order by import_id) sources
 from legacy_rows group by subject_id,student_id
), enrolled as materialized (
 select p.subject_id,p.subject_name,p.mode,p.grading_scale,r.id student_id,
 (p.version_count>0 or c.sources is not null) has_component,(p.import_count>0 or l.sources is not null) has_legacy,p.import_count,
 case when not coalesce(c.conflict,false) then case when p.mode='full' then c.full_score when p.mode='paired' then c.continuous+c.final end end component_score,
 l.total legacy_score,c.continuous,c.final,c.sources component_sources,l.sources legacy_sources
 from policies p cross join roster r
 left join component c on c.subject_id=p.subject_id and c.student_id=r.id
 left join legacy l on l.subject_id=p.subject_id and l.student_id=r.id
 where p.matched and p.mode in ('full','paired') and (p.enrolled_student_ids is null or r.id=any(p.enrolled_student_ids))
), marks as materialized (
 select *,case
 when import_count>1 then null
 when has_component and has_legacy then case when component_score=legacy_score then component_score end
 when has_component then component_score
 when has_legacy then legacy_score end score,
 case when has_component and has_legacy then 'reconciled' when has_component then 'components' else 'legacy' end source
 from enrolled
), checks as materialized (
 select p.subject_id,p.subject_name,p.matched,p.mode,p.updated_at,p.enrolled_student_ids,p.version_ids,p.import_ids,
 (select count(*) from marks m where m.subject_id=p.subject_id) expected_count,
 (select count(*) from marks m where m.subject_id=p.subject_id and m.score is not null) complete_count,
 (p.enrolled_student_ids is not null and exists(select 1 from unnest(p.enrolled_student_ids) x where not exists(select 1 from roster r where r.id=x) and not exists(select 1 from public.students st where st.id=x and academic_performance.assessment_transfer_valid(p_period,p_class,st.class_name,p.subject_id,st.id)))) roster_conflict,
 (p.mode='excluded' and (p.import_count>0 or p.version_count>0)
  or exists(select 1 from component c where c.subject_id=p.subject_id and not exists(select 1 from enrolled m where m.subject_id=c.subject_id and m.student_id=c.student_id) and not exists(select 1 from public.students st where st.id=c.student_id and academic_performance.assessment_transfer_valid(p_period,p_class,st.class_name,c.subject_id,st.id)))
  or exists(select 1 from legacy l where l.subject_id=p.subject_id and not exists(select 1 from enrolled m where m.subject_id=l.subject_id and m.student_id=l.student_id) and not exists(select 1 from public.students st where st.id=l.student_id and academic_performance.assessment_transfer_valid(p_period,p_class,st.class_name,l.subject_id,st.id)))
 ) source_conflict
 from policies p
), student_rollups as materialized (
 select r.id student_id,r.student_name,p_class class_name,
 count(m.subject_id) expected_subject_count,count(m.score) scored_subject_count,
 (count(m.subject_id)>0 and count(m.subject_id)=count(m.score)) is_complete,
 sum(m.score) total_score,100*count(m.subject_id) max_total_score,
 coalesce(jsonb_agg(jsonb_build_object('subject_id',m.subject_id,'subject_name',m.subject_name,'score',m.score,'max_score',100,'source',m.source,'mode',m.mode,'pass_mark',m.grading_scale->'pass_mark','grade_label',(select b->>'label' from jsonb_array_elements(coalesce(nullif(m.grading_scale->'grade_definitions','null'::jsonb),'[]'::jsonb)) b where m.score between (b->>'min')::numeric and (b->>'max')::numeric limit 1),'continuous_score',m.continuous,'final_score',m.final,'component_sources',m.component_sources,'legacy_sources',m.legacy_sources) order by m.subject_name,m.subject_id) filter(where m.subject_id is not null),'[]'::jsonb) subjects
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
create table academic_performance.academic_assessment_grade_seals(
 id uuid primary key default gen_random_uuid(),period_id uuid not null references academic_performance.academic_periods(id),
 grade integer not null check(grade between 9 and 12),approval_ids uuid[] not null check(cardinality(approval_ids)>0),
 actor text not null,reason text not null check(length(btrim(reason)) between 5 and 500),sealed_at timestamptz not null default clock_timestamp(),
 unique(period_id,grade)
);
alter table academic_performance.academic_assessment_grade_seals enable row level security;
revoke all on academic_performance.academic_assessment_grade_seals from public,anon,authenticated;
grant select,insert on academic_performance.academic_assessment_grade_seals to service_role;
-- Archived grade cohorts come only from explicitly frozen approval IDs.
create or replace function academic_performance.assessment_scope_docs(p_period uuid,p_grade integer,p_class text)
returns table(name text,doc jsonb,snapshot jsonb,id uuid) language sql stable set search_path=pg_catalog as $$
 with seal as materialized(select approval_ids from academic_performance.academic_assessment_grade_seals where period_id=p_period and grade=p_grade)
 select a.class_name,a.snapshot,a.snapshot,a.id
 from seal s join academic_performance.academic_assessment_class_approvals a on a.id=any(s.approval_ids)
 where a.period_id=p_period and (p_class is null or a.class_name=p_class)
 union all
 select c.name,academic_performance.assessment_class_snapshot(p_period,c.name),a.snapshot,a.id
 from public.classes c left join lateral(select x.id,x.snapshot from academic_performance.academic_assessment_class_approvals x where x.period_id=p_period and x.class_name=c.name order by x.approved_at desc,x.id desc limit 1) a on true
 where academic_performance.assessment_grade(c.name)=p_grade::text and (p_class is null or c.name=p_class)
 and not exists(select 1 from seal)
 and exists(select 1 from academic_performance.academic_periods p where p.id=p_period and p.status not in ('approved','archived'))
$$;
create or replace function public.academic_assessment_seal_grade(p_period uuid,p_grade integer,p_actor text,p_reason text)
returns uuid language plpgsql set search_path=pg_catalog as $$
declare result uuid; ids uuid[]; valid boolean;
begin
 if p_grade not between 9 and 12 or length(btrim(coalesce(p_reason,''))) not between 5 and 500 or nullif(btrim(p_actor),'') is null then raise exception 'INVALID_SEAL'; end if;
 perform 1 from academic_performance.academic_periods where id=p_period and status not in ('approved','archived') for update;
 if not found then raise exception 'PERIOD_CLOSED'; end if;
 select s.id into result from academic_performance.academic_assessment_grade_seals s where period_id=p_period and grade=p_grade;
 if result is not null then return result; end if;
 with docs as materialized(select * from academic_performance.assessment_scope_docs(p_period,p_grade,null))
 select array_agg(d.id order by d.name),count(*)>0 and bool_and(coalesce(d.doc=d.snapshot and d.doc->>'status'='ready_for_review',false))
 and not exists(select 1 from docs x cross join lateral jsonb_array_elements(x.snapshot->'students') st group by st->>'student_id' having count(*)>1)
 into ids,valid from docs d;
 if valid is distinct from true then raise exception 'GRADE_INCOMPLETE'; end if;
 insert into academic_performance.academic_assessment_grade_seals(period_id,grade,approval_ids,actor,reason) values(p_period,p_grade,ids,p_actor,p_reason) returning id into result;
 return result;
end $$;
create or replace function public.academic_assessment_readiness(p_period uuid,p_class text)
returns jsonb language sql stable set search_path=pg_catalog as $$
 with frozen as (select a.id,a.snapshot,a.approved_at from academic_performance.academic_assessment_grade_seals g join academic_performance.academic_assessment_class_approvals a on a.id=any(g.approval_ids) where g.period_id=p_period and a.class_name=p_class),
 current_doc as (select coalesce((select snapshot from frozen),academic_performance.assessment_class_snapshot(p_period,p_class)) doc),
 last_approval as (select id,snapshot,approved_at from academic_performance.academic_assessment_class_approvals where period_id=p_period and class_name=p_class and (not exists(select 1 from frozen) or id in(select id from frozen)) order by approved_at desc,id desc limit 1)
 select (doc-'students')||jsonb_build_object('status',case when l.snapshot=doc and doc->>'status'='ready_for_review' then 'approved' else doc->>'status' end,'approval_id',case when l.snapshot=doc then l.id end,'previous_approval',l.id is not null,'sealed',exists(select 1 from frozen),'review_token',md5(doc::text))
 from current_doc left join last_approval l on true
$$;
create or replace function public.academic_assessment_approve(p_period uuid,p_class text,p_actor text,p_reason text,p_review_token text)
returns uuid language plpgsql set search_path=pg_catalog as $$
declare doc jsonb; approval uuid;
begin
 perform 1 from academic_performance.academic_periods where id=p_period and status not in ('approved','archived') for update;
 if not found then raise exception 'PERIOD_CLOSED'; end if;
 if exists(select 1 from academic_performance.academic_assessment_grade_seals where period_id=p_period and grade::text=academic_performance.assessment_grade(p_class)) then raise exception 'GRADE_SEALED'; end if;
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
with docs as materialized (
 select * from academic_performance.assessment_scope_docs(p_period,p_grade,p_class)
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
 'sealed',exists(select 1 from academic_performance.academic_assessment_grade_seals where period_id=p_period and grade=p_grade),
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
revoke execute on function academic_performance.assessment_grade(text),academic_performance.assessment_transfer_valid(uuid,text,text,uuid,bigint),academic_performance.assessment_scope_docs(uuid,integer,text),public.academic_assessment_seal_grade(uuid,integer,text,text) from public,anon,authenticated;
grant execute on function academic_performance.assessment_grade(text),academic_performance.assessment_transfer_valid(uuid,text,text,uuid,bigint),academic_performance.assessment_scope_docs(uuid,integer,text),public.academic_assessment_seal_grade(uuid,integer,text,text) to service_role;
-- One scoped, normalized result stream for analytics and period comparison.
create or replace function academic_performance.assessment_result_rows(
 p_period_id uuid,p_class_name text,p_allowed_class_names text[],p_allowed_subject_names text[],p_allowed_class_subjects text[]
) returns table(student_id bigint,created_at timestamptz,source_name_snapshot text,matched_student_name_snapshot text,
 score numeric,max_score numeric,normalized_score numeric,grade_label_snapshot text,result_status text,class_name text,subject_id uuid,subject_name text,pass_mark numeric)
language sql stable set search_path=pg_catalog as $$
with
  scoped_classes as materialized (
    select c.name,academic_performance.assessment_grade(c.name)::integer grade from public.classes c
    where academic_performance.assessment_grade(c.name) in ('9','10','11','12')
    and (p_class_name is null or c.name=p_class_name)
    and (p_allowed_class_names is null or c.name=any(p_allowed_class_names))
    and exists(select 1 from academic_performance.academic_assessment_class_approvals a where a.period_id=p_period_id and a.class_name=c.name)
  ),
  docs as materialized (
    select d.* from scoped_classes c cross join lateral academic_performance.assessment_scope_docs(p_period_id,c.grade,c.name) d
    where d.doc=d.snapshot and d.doc->>'status'='ready_for_review'
  ),
  unified_rows as materialized (
    select (st->>'student_id')::bigint student_id,null::timestamptz created_at,
     st->>'student_name' source_name_snapshot,st->>'student_name' matched_student_name_snapshot,
     (m->>'score')::numeric score,100::numeric max_score,(m->>'score')::numeric normalized_score,
     m->>'grade_label' grade_label_snapshot,'included'::text result_status,d.name class_name,
     (m->>'subject_id')::uuid subject_id,m->>'subject_name' subject_name,(m->>'pass_mark')::numeric pass_mark
    from docs d cross join lateral jsonb_array_elements(d.snapshot->'students') st
    cross join lateral jsonb_array_elements(st->'subjects') m
    where m->>'score' is not null
    and (p_allowed_subject_names is null or (m->>'subject_name')=any(p_allowed_subject_names))
    and (p_allowed_class_subjects is null or (d.name||chr(31)||(m->>'subject_name'))=any(p_allowed_class_subjects))
  ),
  result_rows as materialized (
    select * from unified_rows
    union all
    select r.student_id,r.created_at,r.student_name_snapshot,r.matched_student_name_snapshot,r.score,r.max_score,
      case when r.max_score>0 then round(r.score/r.max_score*100,3) else r.score end,
      r.grade_label_snapshot,r.result_status::text,i.class_name,i.subject_id,s.name,nullif(i.grade_scale_snapshot->>'pass_mark','')::numeric
    from academic_performance.academic_imports i join academic_performance.academic_results r on r.import_id=i.id
    join academic_performance.academic_subjects s on s.id=i.subject_id
    where i.academic_period_id=p_period_id and i.status='approved' and r.result_status='included' and r.student_id is not null
    and (p_class_name is null or i.class_name=p_class_name)
    and (p_allowed_class_names is null or i.class_name=any(p_allowed_class_names))
    and (p_allowed_subject_names is null or s.name=any(p_allowed_subject_names))
    and (p_allowed_class_subjects is null or (i.class_name||chr(31)||s.name)=any(p_allowed_class_subjects))
    and not exists(select 1 from academic_performance.academic_assessment_policies p where p.period_id=p_period_id and p.class_name=i.class_name)
    and not exists(select 1 from unified_rows u where u.student_id=r.student_id and u.subject_id=i.subject_id)
  )
select * from result_rows
$$;
revoke execute on function academic_performance.assessment_result_rows(uuid,text,text[],text[],text[]) from public,anon,authenticated;
grant execute on function academic_performance.assessment_result_rows(uuid,text,text[],text[],text[]) to service_role;
create or replace function public.academic_assessment_get_period_analytics(
  p_period_id uuid,
  p_class_name text default null,
  p_allowed_class_names text[] default null,
  p_allowed_subject_names text[] default null,
  p_allowed_class_subjects text[] default null
)
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  with period_info as (
    select p.id,p.term_code,p.starts_on,p.ends_on,p.status,y.label as academic_year_label
      from academic_performance.academic_periods p
      join academic_performance.academic_years y on y.id=p.academic_year_id
     where p.id=p_period_id
  ),
  scoped_classes as materialized (
    select distinct p.class_name name from academic_performance.academic_assessment_policies p
    where p.period_id=p_period_id and (p_class_name is null or p.class_name=p_class_name)
    and (p_allowed_class_names is null or p.class_name=any(p_allowed_class_names))
  ),
  result_rows as materialized (
    select * from academic_performance.assessment_result_rows(p_period_id,p_class_name,p_allowed_class_names,p_allowed_subject_names,p_allowed_class_subjects)
  ),
  scored as (
    select * from result_rows where score is not null
  ),
  summary as (
    select
      (select count(*) from (select distinct class_name,subject_id from result_rows) p) as approved_import_count,
      count(*) as total_results,
      count(distinct student_id) as student_count,
      count(distinct subject_id) as subject_count,
      count(distinct class_name) as class_count,
      case when count(*) filter(where pass_mark is not null)>0 then count(*) filter(where score>=pass_mark) end as passed_results,
      case when count(*) filter(where pass_mark is not null)>0 then count(*) filter(where score<pass_mark) end as failed_results,
      round(100.0*count(*) filter(where score>=pass_mark)/nullif(count(*) filter(where pass_mark is not null),0),1) as pass_rate,
      round(avg(normalized_score),1) as average_normalized_score,
      count(distinct student_id) filter(where score<pass_mark) as students_at_risk
    from scored
  ),
  grade_counts as (
    select coalesce(jsonb_object_agg(grade_label,grade_count),'{}'::jsonb) as value
      from (
        select coalesce(grade_label_snapshot,'غير مصنف') as grade_label,count(*) as grade_count
          from result_rows group by coalesce(grade_label_snapshot,'غير مصنف')
      ) g
  ),
  subject_grade_counts as (
    select class_name,subject_id,coalesce(grade_label_snapshot,'غير مصنف') as grade_label,count(*) as grade_count
      from result_rows
     group by class_name,subject_id,coalesce(grade_label_snapshot,'غير مصنف')
  ),
  subject_benchmarks as (
    select subject_id,subject_name,
      round(100.0*count(*) filter(where score>=pass_mark)/nullif(count(*) filter(where score is not null and pass_mark is not null),0),1) as subject_pass_rate
    from result_rows
    group by subject_id,subject_name
  ),
  subject_stats as (
    select r.class_name,r.subject_id,r.subject_name,
      count(distinct r.student_id) as student_count,count(*) as result_count,
      round(avg(r.normalized_score),1) as average_normalized_score,
      round(100.0*count(*) filter(where r.score>=r.pass_mark)/nullif(count(*) filter(where r.score is not null and r.pass_mark is not null),0),1) as pass_rate,
      b.subject_pass_rate,
      round(
        round(100.0*count(*) filter(where r.score>=r.pass_mark)/nullif(count(*) filter(where r.score is not null and r.pass_mark is not null),0),1)
        - b.subject_pass_rate,1
      ) as pass_rate_difference,
      coalesce((select jsonb_object_agg(g.grade_label,g.grade_count)
                  from subject_grade_counts g
                 where g.class_name=r.class_name and g.subject_id=r.subject_id),'{}'::jsonb) as grade_counts
    from result_rows r
    join subject_benchmarks b on b.subject_id=r.subject_id
    group by r.class_name,r.subject_id,r.subject_name,b.subject_pass_rate
  ),
  class_stats as (
    select class_name,count(distinct student_id) as student_count,count(*) as result_count,
      round(avg(normalized_score),1) as average_normalized_score,
      round(100.0*count(*) filter(where score>=pass_mark)/nullif(count(*) filter(where score is not null and pass_mark is not null),0),1) as pass_rate
    from result_rows group by class_name
  ),
  top_students_ranked as (
    select r.student_id,r.source_name_snapshot student_name,r.class_name,r.subject_name,r.normalized_score,r.grade_label_snapshot,
      row_number() over(partition by r.class_name,r.subject_id order by r.normalized_score desc nulls last,r.source_name_snapshot,r.student_id) subject_rank
    from scored r where r.normalized_score is not null
  ),
  top_students as (
    select student_id,student_name,class_name,subject_name,normalized_score,grade_label_snapshot,subject_rank
      from top_students_ranked
     where subject_rank<=10
     order by subject_name,class_name,subject_rank
     limit 500
  ),
  student_risk as (
    select r.student_id,array_agg(distinct r.class_name order by r.class_name) class_names,
      max(r.source_name_snapshot) student_name,null::text current_class_name,
      count(*) filter(where r.score<r.pass_mark) failed_subject_count,count(*) included_subject_count,
      array_agg(distinct r.subject_name order by r.subject_name) filter(where r.score<r.pass_mark) failed_subjects
    from scored r group by r.student_id having count(*) filter(where r.score<r.pass_mark)>0
    order by failed_subject_count desc,student_name limit 200
  )
  select case when not exists(select 1 from academic_performance.academic_assessment_policies where period_id=p_period_id)
    then public.academic_performance_get_period_analytics(p_period_id,p_class_name,p_allowed_class_names,p_allowed_subject_names,p_allowed_class_subjects)
    else jsonb_build_object(
    'unified',true,'approved_class_count',(select count(distinct r.class_name) from result_rows r join scoped_classes c on c.name=r.class_name),
    'configured_class_count',(select count(*) from scoped_classes),
    'unclassified_count',(select count(*) from result_rows where pass_mark is null),
    'period',(select to_jsonb(period_info) from period_info),
    'summary',jsonb_build_object(
      'approved_import_count',coalesce(s.approved_import_count,0),
      'total_results',coalesce(s.total_results,0),
      'student_count',coalesce(s.student_count,0),
      'subject_count',coalesce(s.subject_count,0),
      'class_count',coalesce(s.class_count,0),
      'passed_results',coalesce(s.passed_results,0),
      'failed_results',coalesce(s.failed_results,0),
      'pass_rate',s.pass_rate,
      'average_normalized_score',s.average_normalized_score,
      'students_at_risk',coalesce(s.students_at_risk,0),
      'students_at_risk_multi_subject',(
        select count(*) from (
          select student_id from scored group by student_id
           having count(*) filter(where score<pass_mark)>=2
        ) multi
      )
    ),
    'grade_counts',(select value from grade_counts),
    'subjects',coalesce((select jsonb_agg(to_jsonb(subject_stats) order by subject_name,class_name) from subject_stats),'[]'::jsonb),
    'relative_strengths',coalesce((select jsonb_agg(to_jsonb(subject_stats) order by pass_rate_difference desc,subject_name,class_name) from subject_stats where pass_rate_difference>0),'[]'::jsonb),
    'relative_followups',coalesce((select jsonb_agg(to_jsonb(subject_stats) order by pass_rate_difference,subject_name,class_name) from subject_stats where pass_rate_difference<0),'[]'::jsonb),
    'classes',coalesce((select jsonb_agg(to_jsonb(class_stats) order by class_name) from class_stats),'[]'::jsonb),
    'students_at_risk',coalesce((select jsonb_agg(to_jsonb(student_risk) order by failed_subject_count desc,student_name) from student_risk),'[]'::jsonb),
    'top_students',coalesce((select jsonb_agg(to_jsonb(top_students) order by subject_name,class_name,subject_rank) from top_students),'[]'::jsonb)
  ) end
  from summary s;
$$;

revoke execute on function public.academic_assessment_get_period_analytics(uuid,text,text[],text[],text[]) from public,anon,authenticated;
grant execute on function public.academic_assessment_get_period_analytics(uuid,text,text[],text[],text[]) to service_role;
create or replace function public.academic_assessment_history_capability() returns boolean language sql stable set search_path=pg_catalog as $$select true$$;
revoke execute on function public.academic_assessment_history_capability() from public,anon,authenticated;
grant execute on function public.academic_assessment_history_capability() to service_role;
-- Compare two to four periods using each import's own archived pass threshold.
create or replace function public.academic_assessment_get_period_comparison(
  p_period_ids uuid[],
  p_class_name text default null,
  p_subject_name text default null,
  p_grade_prefix text default null,
  p_allowed_class_names text[] default null,
  p_allowed_subject_names text[] default null,
  p_allowed_class_subjects text[] default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog
as $$
declare
  v_period_count integer;
begin
  if cardinality(p_period_ids) not between 2 and 4 then
    raise exception 'ACADEMIC_COMPARISON_PERIOD_COUNT_INVALID';
  end if;
  select count(distinct id) into v_period_count
    from academic_performance.academic_periods
   where id=any(p_period_ids);
  if v_period_count<>cardinality(p_period_ids) then
    raise exception 'ACADEMIC_COMPARISON_PERIOD_NOT_FOUND';
  end if;

  return (
    with selected_periods as (
      select p.id,p.term_code,p.starts_on,p.ends_on,p.status,y.label as academic_year_label
        from academic_performance.academic_periods p
        join academic_performance.academic_years y on y.id=p.academic_year_id
       where p.id=any(p_period_ids)
    ),
    result_rows as materialized (
      select r.*,p.id academic_period_id
      from selected_periods p cross join lateral academic_performance.assessment_result_rows(p.id,p_class_name,p_allowed_class_names,p_allowed_subject_names,p_allowed_class_subjects) r
      where (p_subject_name is null or r.subject_name=p_subject_name)
      and (p_grade_prefix is null or academic_performance.assessment_grade(r.class_name)=p_grade_prefix)
    ),
    scored as (
      select * from result_rows where score is not null
    ),
    period_stats as (
      select p.id,p.academic_year_label,p.term_code,p.starts_on,p.ends_on,p.status,
        count(distinct r.student_id) as student_count,
        count(r.student_id) as result_count,
        count(distinct r.subject_id) as subject_count,
        count(distinct r.class_name) as class_count,
        count(r.student_id) filter(where r.score>=r.pass_mark) as passed_results,
        count(r.student_id) filter(where r.score<r.pass_mark) as failed_results,
        round(100.0*count(r.student_id) filter(where r.score>=r.pass_mark)/nullif(count(r.student_id) filter(where r.pass_mark is not null),0),1) as pass_rate,
        round(avg(r.normalized_score),1) as average_normalized_score
      from selected_periods p
      left join scored r on r.academic_period_id=p.id
      group by p.id,p.academic_year_label,p.term_code,p.starts_on,p.ends_on,p.status
    ),
    subject_stats as (
      select r.academic_period_id,p.academic_year_label,p.term_code,r.class_name,r.subject_id,r.subject_name,
        count(distinct r.student_id) as student_count,count(*) as result_count,
        round(avg(r.normalized_score),1) as average_normalized_score,
        round(100.0*count(*) filter(where r.score>=r.pass_mark)/nullif(count(*) filter(where r.pass_mark is not null),0),1) as pass_rate
      from scored r
      join selected_periods p on p.id=r.academic_period_id
      group by r.academic_period_id,p.academic_year_label,p.term_code,r.class_name,r.subject_id,r.subject_name
    ),
    cohort as (
      select
        count(*) filter(where period_count=(select count(*) from selected_periods)) as shared_student_count,
        count(*) as union_student_count
      from (
        select student_id,count(distinct academic_period_id) as period_count
          from scored group by student_id
      ) students
    )
    select jsonb_build_object(
      'periods',coalesce((select jsonb_agg(to_jsonb(period_stats) order by starts_on,id) from period_stats),'[]'::jsonb),
      'subjects',coalesce((select jsonb_agg(to_jsonb(subject_stats) order by subject_name,class_name,academic_period_id) from subject_stats),'[]'::jsonb),
      'cohort',jsonb_build_object(
        'shared_student_count',coalesce((select shared_student_count from cohort),0),
        'union_student_count',coalesce((select union_student_count from cohort),0),
        'overlap_rate',round(100.0*coalesce((select shared_student_count from cohort),0)/nullif((select union_student_count from cohort),0),1)
      )
    )
  );
end;
$$;

revoke all on function public.academic_assessment_get_period_comparison(uuid[],text,text,text,text[],text[],text[]) from public,anon,authenticated;
grant execute on function public.academic_assessment_get_period_comparison(uuid[],text,text,text,text[],text[],text[]) to service_role;


-- Student history is a point lookup; GIN identifies approvals containing the stable ID.
create index academic_assessment_approval_students_idx on academic_performance.academic_assessment_class_approvals using gin ((snapshot->'students') jsonb_path_ops);
create or replace function public.academic_assessment_get_student_timeline(
 p_student_id bigint,p_allowed_class_names text[] default null,p_allowed_subject_names text[] default null,
 p_allowed_class_subjects text[] default null,p_include_superseded boolean default false,p_offset integer default 0,p_limit integer default 200
) returns jsonb language sql stable set search_path=pg_catalog as $$
with candidates as materialized (
 select a.* from academic_performance.academic_assessment_class_approvals a
 where a.snapshot->'students' @> jsonb_build_array(jsonb_build_object('student_id',p_student_id))
 and (p_allowed_class_names is null or a.class_name=any(p_allowed_class_names))
), scopes as materialized (
 select distinct period_id,class_name from candidates
), current_docs as materialized (
 select c.period_id,d.id from scopes c cross join lateral academic_performance.assessment_scope_docs(c.period_id,academic_performance.assessment_grade(c.class_name)::integer,c.class_name) d
 where d.doc=d.snapshot and d.doc->>'status'='ready_for_review'
), unified as materialized (
 select a.period_id,a.class_name,m->>'subject_name' subject_name,(m->>'subject_id')::uuid subject_id,a.approved_at sort_at,
 jsonb_build_object('result_id',a.id,'import_id',null,'academic_period_id',a.period_id,'source_name_snapshot',st->>'student_name',
 'matched_student_name_snapshot',st->>'student_name','class_name',a.class_name,'academic_year_label',y.label,'term_code',p.term_code,
 'subject_name',m->>'subject_name','score',m->'score','max_score',100,'normalized_score',m->'score','grade_label',m->>'grade_label',
 'result_status','included','import_status',case when d.id is not null then 'approved' else 'superseded' end,
 'is_current_analysis_version',d.id is not null,'continuous_score',m->'continuous_score','final_score',m->'final_score',
 'source',m->>'source','mode',m->>'mode') item,
 y.starts_on,y.label,p.term_code,d.id is not null current_version
 from candidates a left join current_docs d on d.period_id=a.period_id and d.id=a.id
 join academic_performance.academic_periods p on p.id=a.period_id join academic_performance.academic_years y on y.id=p.academic_year_id
 cross join lateral jsonb_array_elements(a.snapshot->'students') st cross join lateral jsonb_array_elements(st->'subjects') m
 where (st->>'student_id')::bigint=p_student_id and (d.id is not null or p_include_superseded)
 and (p_allowed_subject_names is null or (m->>'subject_name')=any(p_allowed_subject_names))
 and (p_allowed_class_subjects is null or (a.class_name||chr(31)||(m->>'subject_name'))=any(p_allowed_class_subjects))
), legacy as (
 select i.academic_period_id period_id,i.class_name,i.subject_name_snapshot subject_name,i.subject_id,i.created_at sort_at,
 jsonb_build_object('result_id',r.id,'import_id',i.id,'academic_period_id',i.academic_period_id,'source_row_number',r.source_row_number,
 'source_name_snapshot',r.student_name_snapshot,'matched_student_name_snapshot',r.matched_student_name_snapshot,'class_name',i.class_name,
 'academic_year_label',y.label,'term_code',p.term_code,'subject_name',i.subject_name_snapshot,'score',r.score,'max_score',r.max_score,
 'normalized_score',case when r.max_score>0 then round(r.score/r.max_score*100,3) else r.score end,
 'grade_label',r.grade_label_snapshot,'result_status',r.result_status,
 'import_status',case when i.status='approved' and not exists(select 1 from academic_performance.academic_assessment_policies ap where ap.period_id=i.academic_period_id and ap.class_name=i.class_name) then 'approved' else 'superseded' end,
 'is_current_analysis_version',i.status='approved' and not exists(select 1 from academic_performance.academic_assessment_policies ap where ap.period_id=i.academic_period_id and ap.class_name=i.class_name)) item,
 y.starts_on,y.label,p.term_code,i.status='approved' current_version
 from academic_performance.academic_results r join academic_performance.academic_imports i on i.id=r.import_id
 join academic_performance.academic_periods p on p.id=i.academic_period_id join academic_performance.academic_years y on y.id=p.academic_year_id
 where r.student_id=p_student_id and i.status in ('approved','superseded')
 and (p_allowed_class_names is null or i.class_name=any(p_allowed_class_names))
 and (p_allowed_subject_names is null or i.subject_name_snapshot=any(p_allowed_subject_names))
 and (p_allowed_class_subjects is null or (i.class_name||chr(31)||i.subject_name_snapshot)=any(p_allowed_class_subjects))
 and (p_include_superseded or (i.status='approved'
 and not exists(select 1 from academic_performance.academic_assessment_policies ap where ap.period_id=i.academic_period_id and ap.class_name=i.class_name)
 and not exists(select 1 from unified u where u.period_id=i.academic_period_id and u.subject_id=i.subject_id and u.current_version)))
), records as materialized (select * from unified union all select * from legacy),
 paged as (
 select * from records order by starts_on nulls last,label,case term_code when 'first' then 1 when 'second' then 2 else 3 end,class_name,subject_name,sort_at,item->>'result_id'
 offset greatest(0,least(coalesce(p_offset,0),100000)) limit greatest(1,least(coalesce(p_limit,200),500))
 )
 select case when exists(select 1 from records) then jsonb_build_object('student_id',p_student_id,
 'current_student',coalesce((select jsonb_build_object('student_id',st.id,'current_name',st.student_name,'current_class_name',st.class_name) from public.students st
 where st.id=p_student_id and (p_allowed_class_names is null or st.class_name=any(p_allowed_class_names))),
 (select jsonb_build_object('student_id',p_student_id,'current_name',item->>'source_name_snapshot','current_class_name',null) from records order by starts_on desc nulls last,sort_at desc limit 1)),
 'total_count',(select count(*) from records),'records',coalesce((select jsonb_agg(item order by starts_on nulls last,label,case term_code when 'first' then 1 when 'second' then 2 else 3 end,class_name,subject_name,sort_at,item->>'result_id') from paged),'[]'::jsonb),
 'next_offset',case when greatest(0,least(coalesce(p_offset,0),100000))+greatest(1,least(coalesce(p_limit,200),500))<(select count(*) from records) then greatest(0,least(coalesce(p_offset,0),100000))+greatest(1,least(coalesce(p_limit,200),500)) end) end
$$;
revoke execute on function public.academic_assessment_get_student_timeline(bigint,text[],text[],text[],boolean,integer,integer) from public,anon,authenticated;
grant execute on function public.academic_assessment_get_student_timeline(bigint,text[],text[],text[],boolean,integer,integer) to service_role;

commit;
