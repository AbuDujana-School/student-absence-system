-- Production migration: component archive and incremental audited manual-grade entry.
-- This migration adds isolated tables and functions; it does not update or delete existing school records.
begin;
create table academic_performance.academic_component_versions (
 id uuid primary key default gen_random_uuid(),
 period_id uuid not null references academic_performance.academic_periods(id),
 class_name text not null references public.classes(name),
 subject_id uuid not null references academic_performance.academic_subjects(id),
 kind text not null check(kind in ('continuous','final')),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 file_name text not null check(length(file_name) between 1 and 240),
 storage_path text unique check(storage_path is null or storage_path ~ '^components/[0-9a-f-]{36}/[0-9a-f-]{36}\.(xls|xlsx)$'),
 timetable_version_id uuid references public.timetable_weekly_versions(id),
 teacher_ids bigint[] not null check(cardinality(teacher_ids)>0),
 created_at timestamptz not null default now(),
 created_by text not null,
 withdrawn_at timestamptz,
 withdrawn_by text,
 withdrawal_reason text,
 source_kind text not null default 'excel' check(source_kind in ('excel','manual')),
 batch_number integer not null default 1 check(batch_number>0),
 teacher_binding_source text not null default 'timetable' check(teacher_binding_source in ('timetable','manual')),
 superseded_at timestamptz,
 superseded_by uuid references academic_performance.academic_component_versions(id),
 supersedes_version_id uuid references academic_performance.academic_component_versions(id),
 check((source_kind='excel' and storage_path is not null) or (source_kind='manual' and storage_path is null)),
 check(source_kind='manual' or timetable_version_id is not null),
 unique(period_id,class_name,subject_id,kind,sha256)
);
create unique index academic_component_active_key on academic_performance.academic_component_versions(period_id,class_name,subject_id,kind) where withdrawn_at is null and superseded_at is null;
create index academic_component_versions_period_idx on academic_performance.academic_component_versions(period_id);
create index academic_component_versions_class_idx on academic_performance.academic_component_versions(class_name);
create index academic_component_versions_subject_idx on academic_performance.academic_component_versions(subject_id);
create index academic_component_versions_timetable_idx on academic_performance.academic_component_versions(timetable_version_id) where timetable_version_id is not null;
create index academic_component_versions_superseded_by_idx on academic_performance.academic_component_versions(superseded_by) where superseded_by is not null;
create index academic_component_versions_supersedes_idx on academic_performance.academic_component_versions(supersedes_version_id) where supersedes_version_id is not null;
create table academic_performance.academic_component_scores (
 version_id uuid not null references academic_performance.academic_component_versions(id),
 student_id bigint not null references public.students(id),
 score numeric not null check(score between 0 and 60),
 primary key(version_id,student_id)
);
create index academic_component_scores_student_idx on academic_performance.academic_component_scores(student_id);
create table academic_performance.academic_component_audit (
 id uuid primary key default gen_random_uuid(),
 event_type text not null check(event_type in ('component_saved','component_withdrawn')),
 actor_name text not null,
 target_type text not null,
 target_id text not null,
 details jsonb not null,
 created_at timestamptz not null default now()
);
alter table academic_performance.academic_component_audit enable row level security;
revoke all on academic_performance.academic_component_audit from public,anon,authenticated;
grant select,insert on academic_performance.academic_component_audit to service_role;
alter table academic_performance.academic_component_versions enable row level security;
alter table academic_performance.academic_component_scores enable row level security;
revoke all on academic_performance.academic_component_versions,academic_performance.academic_component_scores from public,anon,authenticated;
grant select,insert,update on academic_performance.academic_component_versions to service_role;
grant select,insert,update on academic_performance.academic_component_scores to service_role;

create function public.academic_component_save(p_period uuid,p_class text,p_subject uuid,p_kind text,p_sha text,p_file text,p_rows jsonb,p_actor text,p_storage_path text)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare v_id uuid; v_storage_path text; v_period academic_performance.academic_periods%rowtype; v_name text; v_aliases text[];
 v_version uuid; v_teachers bigint[]; v_count integer; v_distinct integer; v_rows jsonb;
begin
 if p_storage_path is null or p_storage_path !~ ('^components/'||p_period::text||'/[0-9a-f-]{36}\.(xls|xlsx)$') or p_kind not in ('continuous','final') or p_kind is null or jsonb_typeof(p_rows) is distinct from 'array'
 or jsonb_array_length(p_rows) not between 1 and 1000 or nullif(btrim(p_actor),'') is null then raise exception 'ACADEMIC_COMPONENT_INVALID'; end if;
 select * into v_period from academic_performance.academic_periods where id=p_period for update;
 if not found or v_period.status='archived' then raise exception 'ACADEMIC_COMPONENT_PERIOD_CLOSED'; end if;
 select name,aliases into v_name,v_aliases from academic_performance.academic_subjects where id=p_subject and is_active;
 if not found then raise exception 'ACADEMIC_COMPONENT_SUBJECT_UNKNOWN'; end if;
 select id,storage_path into v_id,v_storage_path from academic_performance.academic_component_versions
 where period_id=p_period and class_name=p_class and subject_id=p_subject and kind=p_kind and sha256=p_sha and withdrawn_at is null and superseded_at is null;
 if found then return jsonb_build_object('id',v_id,'storage_path',v_storage_path); end if;
 if exists(select 1 from academic_performance.academic_component_versions where period_id=p_period and class_name=p_class and subject_id=p_subject and kind=p_kind and withdrawn_at is null and superseded_at is null) then raise exception 'ACADEMIC_COMPONENT_ALREADY_ACTIVE'; end if;
 if v_period.ends_on is not null then
 select id into v_version from public.timetable_weekly_versions where status in ('active','superseded') and activated_at < (v_period.ends_on+1)::timestamptz order by activated_at desc,version desc limit 1;
 elsif exists(select 1 from academic_performance.academic_years where id=v_period.academic_year_id and status='active') then
 select id into v_version from public.timetable_weekly_versions where status='active' order by version desc limit 1;
 end if;
 select array_agg(distinct t.id order by t.id) into v_teachers from public.timetable_weekly_cells c
 join public.teachers t on t.name=c.matched_teacher_name and t.role='teacher'
 where c.version_id=v_version and c.cell_status='teaching' and c.match_status='matched'
 and c.class_sections @> jsonb_build_array(p_class) and (c.subject=v_name or c.subject=any(v_aliases));
 if v_teachers is null then raise exception 'ACADEMIC_COMPONENT_TEACHER_UNKNOWN'; end if;
 -- Require a single exact normalized full-name match IN the selected class.
 with source as (select ordinality n,value->>'name' name,(value->>'score')::numeric score from jsonb_array_elements(p_rows) with ordinality),
 matched as (select s.n,s.score,min(st.id) student_id,count(st.id) matches from source s
 left join public.students st on st.class_name=p_class and academic_performance.normalize_student_name(st.student_name)=academic_performance.normalize_student_name(s.name)
 group by s.n,s.score)
 select count(*) filter(where matches=1 and score between 0 and case when p_kind='final' then 60 else 40 end),
 count(distinct student_id),jsonb_agg(jsonb_build_object('student_id',student_id,'score',score)) into v_count,v_distinct,v_rows from matched;
 if v_count<>jsonb_array_length(p_rows) or v_distinct<>v_count then raise exception 'ACADEMIC_COMPONENT_MATCH_REVIEW'; end if;
 insert into academic_performance.academic_component_versions(period_id,class_name,subject_id,kind,sha256,file_name,storage_path,timetable_version_id,teacher_ids,created_by)
 values(p_period,p_class,p_subject,p_kind,p_sha,p_file,p_storage_path,v_version,v_teachers,p_actor) returning id into v_id;
 insert into academic_performance.academic_component_scores(version_id,student_id,score)
 select v_id,(r->>'student_id')::bigint,(r->>'score')::numeric from jsonb_array_elements(v_rows) r;
 insert into academic_performance.academic_component_audit(event_type,actor_name,target_type,target_id,details)
 values('component_saved',p_actor,'academic_component_version',v_id::text,jsonb_build_object('kind',p_kind,'period_id',p_period,'class_name',p_class,'subject_id',p_subject,'row_count',v_count));
 return jsonb_build_object('id',v_id,'storage_path',p_storage_path);
end $$;

create function public.academic_component_withdraw(p_id uuid,p_period uuid,p_class text,p_subject uuid,p_kind text,p_reason text,p_actor text)
returns uuid language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if length(btrim(coalesce(p_reason,''))) not between 5 and 500 or nullif(btrim(p_actor),'') is null then raise exception 'ACADEMIC_COMPONENT_REASON_REQUIRED'; end if;
 perform 1 from academic_performance.academic_periods where id=p_period and status<>'archived' for update;
 if not found then raise exception 'ACADEMIC_COMPONENT_PERIOD_CLOSED'; end if;
 update academic_performance.academic_component_versions set withdrawn_at=now(),withdrawn_by=p_actor,withdrawal_reason=p_reason
 where id=p_id and period_id=p_period and class_name=p_class and subject_id=p_subject and kind=p_kind and withdrawn_at is null and superseded_at is null;
 if not found then raise exception 'ACADEMIC_COMPONENT_STALE_SCOPE'; end if;
 insert into academic_performance.academic_component_audit(event_type,actor_name,target_type,target_id,details)
 values('component_withdrawn',p_actor,'academic_component_version',p_id::text,jsonb_build_object('kind',p_kind,'period_id',p_period,'class_name',p_class,'subject_id',p_subject,'reason',p_reason));
 return p_id;
end $$;

create function public.academic_component_list(p_period uuid)
returns jsonb language sql stable security invoker set search_path=pg_catalog as $$
 select coalesce(jsonb_agg((to_jsonb(v)-'storage_path')||jsonb_build_object('subject_name',s.name,'rows',(
 select coalesce(jsonb_agg(jsonb_build_object('student_id',r.student_id,'score',r.score) order by r.student_id),'[]') from academic_performance.academic_component_scores r where r.version_id=v.id
 )) order by v.class_name,s.name,v.kind),'[]') from academic_performance.academic_component_versions v join academic_performance.academic_subjects s on s.id=v.subject_id where v.period_id=p_period and v.withdrawn_at is null and v.superseded_at is null
$$;
-- Return aggregate counts only, restricted to the server-resolved exact class/subject pairs.
-- NULL pairs are reserved for the General Admin; an empty array grants no results.
create function public.academic_component_mastery(p_period uuid,p_class text,p_pairs text[],p_grade text default null,p_subject text default null)
returns jsonb language sql stable security invoker set search_path=pg_catalog as $$
 with grouped as (
  select v.class_name,v.subject_id,s.name subject_name,
   count(*)::integer tested_count,count(*) filter(where r.score>=45)::integer mastered_count,
   v.id version_id
  from academic_performance.academic_component_versions v
  join academic_performance.academic_subjects s on s.id=v.subject_id
  join academic_performance.academic_component_scores r on r.version_id=v.id
  where v.period_id=p_period and v.kind='final' and v.withdrawn_at is null and v.superseded_at is null
    and (p_class is null or v.class_name=p_class)
    and (p_pairs is null or (v.class_name||chr(31)||s.name)=any(p_pairs))
    and (p_grade is null or split_part(v.class_name,'/',2)=p_grade)
    and (p_subject is null or s.name=p_subject)
  group by v.class_name,v.subject_id,s.name,v.id
 )
 select jsonb_build_object(
  'tested_count',coalesce(sum(tested_count),0),
  'mastered_count',coalesce(sum(mastered_count),0),
  'mastery_pct',round(100.0*sum(mastered_count)/nullif(sum(tested_count),0),2),
  'groups',coalesce(jsonb_agg(jsonb_build_object('class_name',class_name,'subject_id',subject_id,'subject_name',subject_name,
    'version_id',version_id,'tested_count',tested_count,'mastered_count',mastered_count,'mastery_pct',round(100.0*mastered_count/nullif(tested_count,0),2))
    order by class_name,subject_name),'[]'::jsonb)
 ) from grouped
$$;
revoke all on function public.academic_component_mastery(uuid,text,text[],text,text) from public,anon,authenticated;
grant execute on function public.academic_component_mastery(uuid,text,text[],text,text) to service_role;
revoke all on function public.academic_component_save(uuid,text,uuid,text,text,text,jsonb,text,text),public.academic_component_withdraw(uuid,uuid,text,uuid,text,text,text),public.academic_component_list(uuid) from public,anon,authenticated;
grant execute on function public.academic_component_save(uuid,text,uuid,text,text,text,jsonb,text,text),public.academic_component_withdraw(uuid,uuid,text,uuid,text,text,text),public.academic_component_list(uuid) to service_role;

-- Versioned authoritative component report; reuse the established report archive.
-- Only the server's General Admin route may invoke this service-role-only RPC.
-- Recompute and verify preview evidence under the same period lock as component edits.
create function public.academic_component_save_mastery_report(
 p_report uuid,p_period uuid,p_scope text,p_key text,p_expected jsonb,p_actor text
) returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare
 v_id uuid; v_version integer; v_period_label text; v_scope_label text;
 v_mastery jsonb; v_snapshot jsonb; v_groups jsonb; v_ids jsonb; v_pairs jsonb;
 v_title constant text:='نسبة الإتقان في الاختبار النهائي'; v_now timestamptz:=now();
begin
 if nullif(btrim(p_actor),'') is null or p_key is null or p_scope is null or not (
  (p_scope='school' and p_key='school') or
  (p_scope='grade' and p_key in ('9','10','11','12')) or
  (p_scope='class' and exists(select 1 from public.classes where name=p_key)) or
  (p_scope='subject' and exists(select 1 from academic_performance.academic_subjects where name=p_key))
 ) then raise exception 'ACADEMIC_COMPONENT_REPORT_SCOPE_INVALID'; end if;
 select y.label||' — '||case when a.term_code='first' then 'الفصل الأول' else 'الفصل الثاني' end
 into v_period_label from academic_performance.academic_periods a
 join academic_performance.academic_years y on y.id=a.academic_year_id
 where a.id=p_period for update of a;
 if not found then raise exception 'ACADEMIC_COMPONENT_PERIOD_UNKNOWN';end if;
 v_mastery:=public.academic_component_mastery(p_period,case when p_scope='class' then p_key end,null,
  case when p_scope='grade' then p_key end,case when p_scope='subject' then p_key end);
 if coalesce((v_mastery->>'tested_count')::int,0)=0 then raise exception 'ACADEMIC_COMPONENT_REPORT_NO_SOURCE';end if;
 if v_mastery is distinct from p_expected then raise exception 'ACADEMIC_COMPONENT_REPORT_STALE';end if;
 select jsonb_agg(g||jsonb_build_object('mastery_pct',(g->>'mastery_pct')||'%') order by g->>'class_name',g->>'subject_name'),
 jsonb_agg(g->'version_id' order by g->>'version_id'),
 jsonb_agg((g->>'class_name')||chr(31)||(g->>'subject_name') order by g->>'class_name',g->>'subject_name')
 into v_groups,v_ids,v_pairs from jsonb_array_elements(v_mastery->'groups') g;
 v_scope_label:=case p_scope when 'school' then 'المدرسة كاملة' when 'grade' then 'الصف '||p_key
  when 'class' then 'الشعبة '||p_key else 'المادة '||p_key end;
 if p_report is not null then
  select id into v_id from academic_performance.academic_reports
  where id=p_report and academic_period_id=p_period and report_type='final_exam_mastery'
   and scope_type=p_scope and scope_key=p_key for update;
  if not found then raise exception 'ACADEMIC_COMPONENT_REPORT_SCOPE_MISMATCH';end if;
 else
  select id into v_id from academic_performance.academic_reports where academic_period_id=p_period
   and report_type='final_exam_mastery' and scope_type=p_scope and scope_key=p_key order by created_at,id limit 1 for update;
  if not found then
   insert into academic_performance.academic_reports(academic_period_id,report_type,scope_type,scope_key,title,created_by)
   values(p_period,'final_exam_mastery',p_scope,p_key,v_title,p_actor) returning id into v_id;
  end if;
 end if;
 select coalesce(max(version_number),0)+1 into v_version from academic_performance.academic_report_versions where report_id=v_id;
 v_snapshot:=jsonb_build_object('report_id',v_id,'report_type','final_exam_mastery','title',v_title,
  'period_id',p_period,'source_period_ids',jsonb_build_array(p_period),'period_label',v_period_label,
  'scope_type',p_scope,'scope_key',p_key,'scope_label',v_scope_label,
  'generated_at',to_char(v_now at time zone 'Asia/Muscat','YYYY-MM-DD HH24:MI'),
  'intro','الحد المعتمد 45 من 60 في الاختبار النهائي وحده. تُحتسب سجلات الطالب والمادة، لا عدد الطلاب الفريدين عبر المواد. لا يدخل التقويم المستمر في المؤشر.',
  'notes',jsonb_build_array('المصدر: نسخ الاختبار النهائي النشطة عند حفظ التقرير.','لا تدخل درجات التقويم المستمر في المؤشر.','حُفظت معرفات نسخ المصدر لأغراض المراجعة.'),
  'sections',jsonb_build_array(
   jsonb_build_object('title',v_title||' — ملخص النطاق','headers',jsonb_build_array('سجلات الاختبار النهائي','سجلات متقنة',v_title),
    'fields',jsonb_build_array('tested_count','mastered_count','mastery_pct'),'rows',jsonb_build_array(
      (v_mastery-'groups')||jsonb_build_object('mastery_pct',(v_mastery->>'mastery_pct')||'%'))),
   jsonb_build_object('title',v_title||' حسب الشعبة والمادة','headers',jsonb_build_array('الشعبة','المادة','سجلات الاختبار النهائي','سجلات متقنة',v_title),
    'fields',jsonb_build_array('class_name','subject_name','tested_count','mastered_count','mastery_pct'),'rows',v_groups)));
 insert into academic_performance.academic_report_versions(report_id,version_number,import_ids,snapshot,source_metadata,generated_by)
 values(v_id,v_version,'{}'::uuid[],v_snapshot,jsonb_build_object('period_ids',jsonb_build_array(p_period),
 'source_kind','final_exam_components','source_import_ids','[]'::jsonb,'source_import_count',0,
 'source_component_version_ids',v_ids,'source_class_subject_pairs',v_pairs,'threshold',45,'max_score',60,'final_exam_mastery',v_mastery),p_actor);
 insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
 values('report_generated',p_actor,'academic_report',v_id::text,jsonb_build_object('report_type','final_exam_mastery','version',v_version,'source_component_version_ids',v_ids));
 return jsonb_build_object('id',v_id,'version',v_version,'title',v_title,'snapshot',v_snapshot);
end $$;
revoke all on function public.academic_component_save_mastery_report(uuid,uuid,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.academic_component_save_mastery_report(uuid,uuid,text,text,jsonb,text) to service_role;

-- Immutable before/after measurements for approved improvement plans.
create table academic_performance.academic_component_plan_measurements (
 id uuid primary key default gen_random_uuid(),
 plan_id uuid not null references academic_performance.academic_improvement_plans(id),
 period_id uuid not null references academic_performance.academic_periods(id),
 baseline jsonb not null check(jsonb_typeof(baseline)='object'),
 measurement jsonb not null check(jsonb_typeof(measurement)='object'),
 delta_pct numeric not null,
 created_by text not null,
 created_at timestamptz not null default now()
);
create index academic_component_plan_measurements_plan on academic_performance.academic_component_plan_measurements(plan_id,created_at desc,id);
create index academic_component_plan_measurements_period_idx on academic_performance.academic_component_plan_measurements(period_id);
alter table academic_performance.academic_component_plan_measurements enable row level security;
revoke all on academic_performance.academic_component_plan_measurements from public,anon,authenticated;
grant select,insert on academic_performance.academic_component_plan_measurements to service_role;

create function public.academic_component_measure_plan(p_plan uuid,p_period uuid,p_expected jsonb,p_actor text)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare v_plan academic_performance.academic_improvement_plans%rowtype;
 v_base jsonb; v_current jsonb; v_delta numeric; v_id uuid; v_measure academic_performance.academic_component_plan_measurements%rowtype;
 v_baseline_order integer; v_current_order integer;
begin
 if nullif(btrim(p_actor),'') is null then raise exception 'ACADEMIC_COMPONENT_PLAN_ACTOR_REQUIRED';end if;
 select * into v_plan from academic_performance.academic_improvement_plans where id=p_plan for update;
 if not found or v_plan.status not in ('approved','in_progress','completed') then raise exception 'ACADEMIC_COMPONENT_PLAN_NOT_APPROVED';end if;
 v_base:=v_plan.baseline_snapshot->'final_exam_mastery';
 if v_base is null or coalesce((v_base->>'tested_count')::int,0)<=0 or v_base->>'threshold'<>'45' or v_base->>'max_score'<>'60'
 then raise exception 'ACADEMIC_COMPONENT_PLAN_NO_BASELINE';end if;
 select split_part(y.label,'/',1)::int*2+case when a.term_code='second' then 1 else 0 end into v_baseline_order
 from academic_performance.academic_periods a join academic_performance.academic_years y on y.id=a.academic_year_id
 where a.id=v_plan.academic_period_id and a.id=(v_base->>'period_id')::uuid;
 select split_part(y.label,'/',1)::int*2+case when a.term_code='second' then 1 else 0 end into v_current_order
 from academic_performance.academic_periods a join academic_performance.academic_years y on y.id=a.academic_year_id
 where a.id=p_period for update of a;
 if v_current_order is null or v_baseline_order is null or v_current_order<=v_baseline_order
 then raise exception 'ACADEMIC_COMPONENT_PLAN_PERIOD_ORDER';end if;
 v_current:=public.academic_component_mastery(p_period,case when v_plan.scope_type='class' then v_plan.scope_key end,null,
 case when v_plan.scope_type='grade' then v_plan.scope_key end,case when v_plan.scope_type='subject' then v_plan.scope_key end);
 if coalesce((v_current->>'tested_count')::int,0)<=0 then raise exception 'ACADEMIC_COMPONENT_PLAN_NO_MEASUREMENT';end if;
 if v_current is distinct from p_expected then raise exception 'ACADEMIC_COMPONENT_PLAN_STALE';end if;
 v_delta:=round((v_current->>'mastery_pct')::numeric-(v_base->>'mastery_pct')::numeric,2);
 -- Identical evidence is idempotent. A later changed source becomes a new measurement.
 select * into v_measure from academic_performance.academic_component_plan_measurements
 where plan_id=p_plan and period_id=p_period and baseline=v_base and measurement=v_current order by created_at,id limit 1;
 if found then return to_jsonb(v_measure);end if;
 insert into academic_performance.academic_component_plan_measurements(plan_id,period_id,baseline,measurement,delta_pct,created_by)
 values(p_plan,p_period,v_base,v_current,v_delta,p_actor) returning * into v_measure;
 insert into academic_performance.academic_audit_events(event_type,actor_name,target_type,target_id,details)
 values('improvement_plan_updated',p_actor,'academic_component_plan_measurement',v_measure.id::text,
 jsonb_build_object('plan_id',p_plan,'period_id',p_period,'delta_pct',v_delta));
 return to_jsonb(v_measure);
end $$;

create function public.academic_component_plan_measurements(p_plan uuid)
returns jsonb language sql stable security invoker set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(to_jsonb(m) order by m.created_at desc,m.id),'[]'::jsonb)
 from academic_performance.academic_component_plan_measurements m where m.plan_id=p_plan
$$;
revoke all on function public.academic_component_measure_plan(uuid,uuid,jsonb,text),public.academic_component_plan_measurements(uuid) from public,anon,authenticated;
grant execute on function public.academic_component_measure_plan(uuid,uuid,jsonb,text),public.academic_component_plan_measurements(uuid) to service_role;

-- On-demand one-class/one-subject marks sheet. Missing components stay null.
create function public.academic_component_marks(p_period uuid,p_class text,p_subject text,p_pairs text[])
returns jsonb language sql stable security invoker set search_path=pg_catalog as $$
 with versions as (
  select v.id,v.kind,v.teacher_ids
  from academic_performance.academic_component_versions v
  join academic_performance.academic_subjects s on s.id=v.subject_id
  where v.period_id=p_period and v.class_name=p_class and s.name=p_subject and v.withdrawn_at is null and v.superseded_at is null
  and (p_pairs is null or (v.class_name||chr(31)||s.name)=any(p_pairs))
 ), marks as (
  select r.student_id,max(r.score) filter(where v.kind='continuous') continuous_score,
   max(r.score) filter(where v.kind='final') final_score
  from versions v join academic_performance.academic_component_scores r on r.version_id=v.id group by r.student_id
 )
 select jsonb_build_object('class_name',p_class,'subject_name',p_subject,'period_id',p_period,
  'sources',(select coalesce(jsonb_agg(jsonb_build_object('version_id',v.id,'kind',v.kind,
   'teachers',(select coalesce(jsonb_agg(t.name order by t.name),'[]'::jsonb) from public.teachers t where t.id=any(v.teacher_ids))) order by v.kind),'[]'::jsonb) from versions v),
  'rows',coalesce(jsonb_agg(jsonb_build_object('student_id',m.student_id,'student_name',st.student_name,
   'continuous_score',m.continuous_score,'final_score',m.final_score,'total_score',m.continuous_score+m.final_score,
   'final_mastered',case when m.final_score is null then null else m.final_score>=45 end)
   order by st.student_name,m.student_id),'[]'::jsonb))
 from marks m join public.students st on st.id=m.student_id
$$;
revoke all on function public.academic_component_marks(uuid,text,text,text[]) from public,anon,authenticated;
grant execute on function public.academic_component_marks(uuid,text,text,text[]) to service_role;

-- Durable history of manual batches and exact student bindings.
create table academic_performance.academic_component_entry_batches (
 id uuid primary key default gen_random_uuid(),
 version_id uuid not null references academic_performance.academic_component_versions(id),
 period_id uuid not null references academic_performance.academic_periods(id),
 class_name text not null references public.classes(name),
 subject_id uuid not null references academic_performance.academic_subjects(id),
 kind text not null check(kind in ('continuous','final')),
 batch_number integer not null check(batch_number>0),
 batch_label text not null check(length(btrim(batch_label)) between 1 and 120),
 batch_sha256 text not null check(batch_sha256 ~ '^[a-f0-9]{64}$'),
 teacher_id bigint not null references public.teachers(id),
 teacher_binding_source text not null check(teacher_binding_source in ('timetable','manual')),
 rows_count integer not null check(rows_count between 1 and 1000),
 created_by text not null,
 created_at timestamptz not null default now(),
 unique(period_id,class_name,subject_id,kind,batch_sha256),
 unique(period_id,class_name,subject_id,kind,batch_number)
);
create index academic_component_entry_batches_version on academic_performance.academic_component_entry_batches(version_id,batch_number desc);
create index academic_component_entry_batches_period_idx on academic_performance.academic_component_entry_batches(period_id);
create index academic_component_entry_batches_class_idx on academic_performance.academic_component_entry_batches(class_name);
create index academic_component_entry_batches_subject_idx on academic_performance.academic_component_entry_batches(subject_id);
create index academic_component_entry_batches_teacher_idx on academic_performance.academic_component_entry_batches(teacher_id);
create table academic_performance.academic_component_entry_batch_scores (
 batch_id uuid not null references academic_performance.academic_component_entry_batches(id),
 student_id bigint not null references public.students(id),
 source_name_snapshot text not null check(length(btrim(source_name_snapshot)) between 1 and 240),
 score numeric not null check(score between 0 and 60),
 primary key(batch_id,student_id)
);
create index academic_component_entry_batch_scores_student_idx on academic_performance.academic_component_entry_batch_scores(student_id);
alter table academic_performance.academic_component_entry_batches enable row level security;
alter table academic_performance.academic_component_entry_batch_scores enable row level security;
revoke all on academic_performance.academic_component_entry_batches,academic_performance.academic_component_entry_batch_scores from public,anon,authenticated;
grant select,insert on academic_performance.academic_component_entry_batches to service_role;
grant select,insert on academic_performance.academic_component_entry_batch_scores to service_role;

-- Manually entered grades are tied to stable student IDs, a selected teacher,
-- a period, a class, a subject, and one of the two independent score lanes.
-- A later batch clones the previous active snapshot, changes only sent rows,
-- and supersedes only that same component; it never resets another class/subject/lane.
create function public.academic_component_manual_save(
 p_period uuid,p_class text,p_subject uuid,p_kind text,p_teacher_id bigint,
 p_rows jsonb,p_batch_label text,p_actor text,p_sha text
) returns jsonb language plpgsql security invoker set search_path=pg_catalog as $fn$
declare
 v_period academic_performance.academic_periods%rowtype;
 v_subject academic_performance.academic_subjects%rowtype;
 v_previous academic_performance.academic_component_versions%rowtype;
 v_version_id uuid;
 v_batch_id uuid;
 v_batch_number integer;
 v_max numeric;
 v_row_count integer;
 v_distinct_count integer;
 v_invalid_students integer;
 v_invalid_scores integer;
 v_timetable_version uuid;
 v_year_status text;
 v_matched_teachers bigint[]:='{}'::bigint[];
 v_teacher_binding text;
 v_teacher_exists boolean;
 v_existing academic_performance.academic_component_entry_batches%rowtype;
begin
 if p_kind not in ('continuous','final') or p_kind is null
    or p_teacher_id is null or p_teacher_id<1
    or jsonb_typeof(p_rows) is distinct from 'array'
    or jsonb_array_length(p_rows) not between 1 and 1000
    or nullif(btrim(p_actor),'') is null
    or length(btrim(coalesce(p_batch_label,''))) not between 1 and 120
    or coalesce(p_sha,'') !~ '^[a-f0-9]{64}$' then
  raise exception 'ACADEMIC_COMPONENT_MANUAL_INVALID';
 end if;
 v_max:=case when p_kind='continuous' then 40 else 60 end;
 if exists(
  select 1 from jsonb_array_elements(p_rows) r
  where jsonb_typeof(r) is distinct from 'object'
    or coalesce(r->>'student_id','') !~ '^[0-9]+$'
    or coalesce(r->>'score','') !~ '^[0-9]+([.][0-9]+)?$'
    or length(btrim(coalesce(r->>'source_name',''))) not between 1 and 240
 ) then raise exception 'ACADEMIC_COMPONENT_MANUAL_ROW_INVALID'; end if;
 select * into v_period from academic_performance.academic_periods where id=p_period for update;
 if not found or v_period.status in ('approved','archived') then
  raise exception 'ACADEMIC_COMPONENT_MANUAL_PERIOD_CLOSED';
 end if;
 select * into v_subject from academic_performance.academic_subjects where id=p_subject and is_active=true;
 if not found then raise exception 'ACADEMIC_COMPONENT_MANUAL_SUBJECT_UNKNOWN'; end if;
 if not exists(select 1 from public.classes where name=p_class) then
  raise exception 'ACADEMIC_COMPONENT_MANUAL_CLASS_UNKNOWN';
 end if;
 select count(*),count(distinct (r->>'student_id')::bigint),
        count(*) filter(where st.id is null or st.class_name<>p_class),
        count(*) filter(where (r->>'score')::numeric<0 or (r->>'score')::numeric>v_max)
 into v_row_count,v_distinct_count,v_invalid_students,v_invalid_scores
 from jsonb_array_elements(p_rows) r
 left join public.students st on st.id=(r->>'student_id')::bigint;
 if v_row_count<>jsonb_array_length(p_rows) or v_distinct_count<>v_row_count then
  raise exception 'ACADEMIC_COMPONENT_MANUAL_DUPLICATE_STUDENT';
 end if;
 if v_invalid_students>0 then raise exception 'ACADEMIC_COMPONENT_MANUAL_STUDENT_CLASS_MISMATCH'; end if;
 if v_invalid_scores>0 then raise exception 'ACADEMIC_COMPONENT_MANUAL_SCORE_RANGE'; end if;
 select exists(select 1 from public.teachers where id=p_teacher_id and role='teacher') into v_teacher_exists;
 if not v_teacher_exists then raise exception 'ACADEMIC_COMPONENT_MANUAL_TEACHER_UNKNOWN'; end if;
 select y.status into v_year_status
 from academic_performance.academic_years y where y.id=v_period.academic_year_id;
 if v_period.ends_on is not null then
  select id into v_timetable_version from public.timetable_weekly_versions
  where status in ('active','superseded') and activated_at < (v_period.ends_on+1)::timestamptz
  order by activated_at desc,version desc limit 1;
 elsif v_year_status='active' then
  select id into v_timetable_version from public.timetable_weekly_versions
  where status='active' order by version desc limit 1;
 end if;
 if v_timetable_version is not null then
  select coalesce(array_agg(distinct t.id order by t.id),'{}'::bigint[]) into v_matched_teachers
  from public.timetable_weekly_cells c
  join public.teachers t on t.name=c.matched_teacher_name and t.role='teacher'
  where c.version_id=v_timetable_version and c.cell_status='teaching' and c.match_status='matched'
    and c.class_sections @> jsonb_build_array(p_class)
    and (c.subject=v_subject.name or c.subject=any(v_subject.aliases));
 end if;
 if cardinality(v_matched_teachers)=1 then
  if v_matched_teachers[1]<>p_teacher_id then raise exception 'ACADEMIC_COMPONENT_MANUAL_TEACHER_MISMATCH'; end if;
  v_teacher_binding:='timetable';
 else
  v_teacher_binding:='manual';
 end if;
 -- A retry with the same batch hash is idempotent.
 select * into v_existing from academic_performance.academic_component_entry_batches
 where period_id=p_period and class_name=p_class and subject_id=p_subject and kind=p_kind and batch_sha256=p_sha;
 if found then
  return jsonb_build_object('batch_id',v_existing.id,'version_id',v_existing.version_id,
   'batch_number',v_existing.batch_number,'rows_count',v_existing.rows_count,
   'teacher_binding_source',v_existing.teacher_binding_source,'idempotent',true);
 end if;
 select * into v_previous from academic_performance.academic_component_versions
 where period_id=p_period and class_name=p_class and subject_id=p_subject and kind=p_kind
   and withdrawn_at is null and superseded_at is null
 for update;
 select coalesce(max(batch_number),0)+1 into v_batch_number
 from academic_performance.academic_component_entry_batches
 where period_id=p_period and class_name=p_class and subject_id=p_subject and kind=p_kind;
 if v_previous.id is not null then
  update academic_performance.academic_component_versions
   set superseded_at=now(),superseded_by=null
   where id=v_previous.id;
 end if;
 insert into academic_performance.academic_component_versions(
  period_id,class_name,subject_id,kind,sha256,file_name,storage_path,timetable_version_id,
  teacher_ids,created_by,source_kind,batch_number,teacher_binding_source,supersedes_version_id
 ) values(
  p_period,p_class,p_subject,p_kind,p_sha,
  'إدخال يدوي — '||btrim(p_batch_label),null,v_timetable_version,
  array[p_teacher_id],p_actor,'manual',v_batch_number,v_teacher_binding,
  case when v_previous.id is null then null else v_previous.id end
 ) returning id into v_version_id;
 if v_previous.id is not null then
  insert into academic_performance.academic_component_scores(version_id,student_id,score)
  select v_version_id,student_id,score from academic_performance.academic_component_scores
  where version_id=v_previous.id;
  update academic_performance.academic_component_versions set superseded_by=v_version_id where id=v_previous.id;
 end if;
 insert into academic_performance.academic_component_scores(version_id,student_id,score)
 select v_version_id,(r->>'student_id')::bigint,(r->>'score')::numeric
 from jsonb_array_elements(p_rows) r
 on conflict(version_id,student_id) do update set score=excluded.score;
 insert into academic_performance.academic_component_entry_batches(
  version_id,period_id,class_name,subject_id,kind,batch_number,batch_label,batch_sha256,
  teacher_id,teacher_binding_source,rows_count,created_by
 ) values(
  v_version_id,p_period,p_class,p_subject,p_kind,v_batch_number,btrim(p_batch_label),p_sha,
  p_teacher_id,v_teacher_binding,v_row_count,p_actor
 ) returning id into v_batch_id;
 insert into academic_performance.academic_component_entry_batch_scores(batch_id,student_id,source_name_snapshot,score)
 select v_batch_id,(r->>'student_id')::bigint,btrim(r->>'source_name'),(r->>'score')::numeric
 from jsonb_array_elements(p_rows) r;
 insert into academic_performance.academic_component_audit(event_type,actor_name,target_type,target_id,details)
 values('component_saved',p_actor,'academic_component_manual_batch',v_batch_id::text,
  jsonb_build_object('source_kind','manual','version_id',v_version_id,'batch_number',v_batch_number,
   'period_id',p_period,'class_name',p_class,'subject_id',p_subject,'kind',p_kind,
   'teacher_id',p_teacher_id,'teacher_binding_source',v_teacher_binding,'row_count',v_row_count));
 return jsonb_build_object('batch_id',v_batch_id,'version_id',v_version_id,
  'batch_number',v_batch_number,'rows_count',v_row_count,
  'teacher_binding_source',v_teacher_binding,'idempotent',false);
end $fn$;
revoke all on function public.academic_component_manual_save(uuid,text,uuid,text,bigint,jsonb,text,text,text) from public,anon,authenticated;
grant execute on function public.academic_component_manual_save(uuid,text,uuid,text,bigint,jsonb,text,text,text) to service_role;

commit;
