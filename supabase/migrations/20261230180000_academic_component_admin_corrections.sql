-- Add audited student-level component corrections and safe source replacement.
-- Previous source versions and private workbook objects remain available for audit/recovery.
begin;

alter table academic_performance.academic_component_audit
 drop constraint if exists academic_component_audit_event_type_check;
alter table academic_performance.academic_component_audit
 add constraint academic_component_audit_event_type_check
 check(event_type in ('component_saved','component_withdrawn','component_replaced','component_score_corrected'));

create or replace function public.academic_component_save(
 p_period uuid,p_class text,p_subject uuid,p_kind text,p_sha text,p_file text,p_rows jsonb,p_actor text,p_storage_path text
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare
 v_id uuid;
 v_storage_path text;
 v_period academic_performance.academic_periods%rowtype;
 v_name text;
 v_aliases text[];
 v_timetable_version uuid;
 v_teachers bigint[];
 v_count integer;
 v_distinct integer;
 v_rows jsonb;
 v_previous academic_performance.academic_component_versions%rowtype;
 v_batch_number integer;
begin
 if p_storage_path is null
    or p_storage_path !~ ('^components/'||p_period::text||'/[0-9a-f-]{36}[.](xls|xlsx)$')
    or p_kind not in ('continuous','final') or p_kind is null
    or coalesce(p_sha,'') !~ '^[a-f0-9]{64}$'
    or length(btrim(coalesce(p_file,''))) not between 1 and 240
    or jsonb_typeof(p_rows) is distinct from 'array'
    or jsonb_array_length(p_rows) not between 1 and 1000
    or nullif(btrim(p_actor),'') is null then
  raise exception 'ACADEMIC_COMPONENT_INVALID';
 end if;

 select * into v_period from academic_performance.academic_periods where id=p_period for update;
 if not found or v_period.status in ('approved','archived') then
  raise exception 'ACADEMIC_COMPONENT_PERIOD_CLOSED';
 end if;
 if not exists(select 1 from public.classes where name=p_class) then
  raise exception 'ACADEMIC_COMPONENT_CLASS_UNKNOWN';
 end if;
 select name,aliases into v_name,v_aliases
 from academic_performance.academic_subjects where id=p_subject and is_active=true;
 if not found then raise exception 'ACADEMIC_COMPONENT_SUBJECT_UNKNOWN'; end if;

 -- A retry for the active source is idempotent. An archived identical source
 -- is never silently reactivated as if it were a new correction.
 select * into v_previous
 from academic_performance.academic_component_versions
 where period_id=p_period and class_name=p_class and subject_id=p_subject and kind=p_kind and sha256=p_sha;
 if found then
  if v_previous.withdrawn_at is null and v_previous.superseded_at is null then
   return jsonb_build_object('id',v_previous.id,'storage_path',v_previous.storage_path,'idempotent',true);
  end if;
  raise exception 'ACADEMIC_COMPONENT_SOURCE_ALREADY_ARCHIVED';
 end if;

 if exists(
  select 1 from jsonb_array_elements(p_rows) as x(value)
  where jsonb_typeof(x.value) is distinct from 'object'
    or length(btrim(coalesce(x.value->>'name',''))) not between 1 and 240
    or coalesce(x.value->>'score','') !~ '^[0-9]+([.][0-9]+)?$'
 ) then raise exception 'ACADEMIC_COMPONENT_ROW_INVALID'; end if;
 if exists(
  select 1 from jsonb_array_elements(p_rows) as x(value)
  where (x.value->>'score')::numeric < 0
     or (x.value->>'score')::numeric > case when p_kind='final' then 60 else 40 end
 ) then raise exception 'ACADEMIC_COMPONENT_SCORE_RANGE'; end if;

 if v_period.ends_on is not null then
  select id into v_timetable_version
  from public.timetable_weekly_versions
  where status in ('active','superseded')
    and activated_at < (v_period.ends_on+1)::timestamptz
  order by activated_at desc,version desc limit 1;
 elsif exists(select 1 from academic_performance.academic_years where id=v_period.academic_year_id and status='active') then
  select id into v_timetable_version
  from public.timetable_weekly_versions
  where status='active' order by version desc limit 1;
 end if;
 select array_agg(distinct t.id order by t.id) into v_teachers
 from public.timetable_weekly_cells c
 join public.teachers t on t.name=c.matched_teacher_name and t.role='teacher'
 where c.version_id=v_timetable_version and c.cell_status='teaching' and c.match_status='matched'
   and c.class_sections @> jsonb_build_array(p_class)
   and (c.subject=v_name or c.subject=any(v_aliases));
 if coalesce(cardinality(v_teachers),0)=0 then raise exception 'ACADEMIC_COMPONENT_TEACHER_UNKNOWN'; end if;

 -- Resolve each source name to exactly one student in the selected class.
 with source as (
  select ordinality n,value->>'name' name,(value->>'score')::numeric score
  from jsonb_array_elements(p_rows) with ordinality
 ), matched as (
  select s.n,s.score,min(st.id) student_id,count(st.id) matches
  from source s
  left join public.students st on st.class_name=p_class
   and academic_performance.normalize_student_name(st.student_name)=academic_performance.normalize_student_name(s.name)
  group by s.n,s.score
 )
 select count(*) filter(where matches=1),count(distinct student_id),
        jsonb_agg(jsonb_build_object('student_id',student_id,'score',score) order by n)
 into v_count,v_distinct,v_rows
 from matched;
 if v_count<>jsonb_array_length(p_rows) or v_distinct<>v_count then
  raise exception 'ACADEMIC_COMPONENT_STUDENT_MATCH_REVIEW';
 end if;

 select * into v_previous
 from academic_performance.academic_component_versions
 where period_id=p_period and class_name=p_class and subject_id=p_subject and kind=p_kind
   and withdrawn_at is null and superseded_at is null
 for update;
 select coalesce(max(batch_number),0)+1 into v_batch_number
 from academic_performance.academic_component_versions
 where period_id=p_period and class_name=p_class and subject_id=p_subject and kind=p_kind;

 if v_previous.id is not null then
  update academic_performance.academic_component_versions
   set superseded_at=now(),superseded_by=null where id=v_previous.id;
 end if;

 insert into academic_performance.academic_component_versions(
  period_id,class_name,subject_id,kind,sha256,file_name,storage_path,timetable_version_id,
  teacher_ids,created_by,batch_number,supersedes_version_id
 ) values(
  p_period,p_class,p_subject,p_kind,p_sha,btrim(p_file),p_storage_path,v_timetable_version,
  v_teachers,p_actor,v_batch_number,case when v_previous.id is null then null else v_previous.id end
 ) returning id into v_id;

 insert into academic_performance.academic_component_scores(version_id,student_id,score)
 select v_id,(r->>'student_id')::bigint,(r->>'score')::numeric from jsonb_array_elements(v_rows) r;

 if v_previous.id is not null then
  update academic_performance.academic_component_versions
   set superseded_by=v_id where id=v_previous.id;
 end if;

 insert into academic_performance.academic_component_audit(event_type,actor_name,target_type,target_id,details)
 values(case when v_previous.id is null then 'component_saved' else 'component_replaced' end,
  p_actor,'academic_component_version',v_id::text,
  jsonb_build_object('kind',p_kind,'period_id',p_period,'class_name',p_class,'subject_id',p_subject,
   'row_count',v_count,'source_kind','excel','supersedes_version_id',v_previous.id));
 return jsonb_build_object('id',v_id,'storage_path',p_storage_path,'supersedes_version_id',v_previous.id,'idempotent',false);
end $$;

create or replace function public.academic_component_student_grades(p_period uuid,p_student_id bigint)
returns jsonb
language plpgsql stable security invoker set search_path=pg_catalog as $$
declare
 v_student jsonb;
 v_grades jsonb;
begin
 select jsonb_build_object('id',s.id,'student_name',s.student_name,'class_name',s.class_name)
 into v_student from public.students s where s.id=p_student_id;
 if not found then raise exception 'ACADEMIC_COMPONENT_STUDENT_UNKNOWN'; end if;

 select coalesce(jsonb_agg(jsonb_build_object(
  'version_id',v.id,'period_id',v.period_id,'class_name',v.class_name,
  'subject_id',v.subject_id,'subject_name',sub.name,'kind',v.kind,
  'score',sc.score,'max_score',case when v.kind='continuous' then 40 else 60 end,
  'file_name',v.file_name,'source_kind',v.source_kind,'teacher_binding_source',v.teacher_binding_source,
  'teacher_names',(select coalesce(jsonb_agg(t.name order by t.name),'[]'::jsonb)
                   from public.teachers t where t.id=any(v.teacher_ids)),
  'created_at',v.created_at
 ) order by sub.name,case when v.kind='continuous' then 0 else 1 end,v.class_name),'[]'::jsonb)
 into v_grades
 from academic_performance.academic_component_versions v
 join academic_performance.academic_subjects sub on sub.id=v.subject_id
 left join academic_performance.academic_component_scores sc
  on sc.version_id=v.id and sc.student_id=p_student_id
 where v.period_id=p_period and v.withdrawn_at is null and v.superseded_at is null
  and (v.class_name=(v_student->>'class_name')
       or exists(select 1 from academic_performance.academic_component_scores old_sc
                 where old_sc.version_id=v.id and old_sc.student_id=p_student_id));

 return jsonb_build_object('student',v_student,'period_id',p_period,'grades',coalesce(v_grades,'[]'::jsonb));
end $$;

create or replace function public.academic_component_correct_score(
 p_period uuid,p_version uuid,p_student_id bigint,p_expected_score numeric,
 p_score numeric,p_reason text,p_actor text,p_sha text
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare
 v_period academic_performance.academic_periods%rowtype;
 v_previous academic_performance.academic_component_versions%rowtype;
 v_new_id uuid;
 v_current_score numeric;
 v_max numeric;
 v_student_class text;
 v_batch_number integer;
 v_existing_score numeric;
begin
 if p_period is null or p_version is null or p_student_id is null or p_student_id<1
    or p_score is null or nullif(btrim(p_actor),'') is null
    or length(btrim(coalesce(p_reason,''))) not between 5 and 500
    or coalesce(p_sha,'') !~ '^[a-f0-9]{64}$' then
  raise exception 'ACADEMIC_COMPONENT_CORRECTION_INVALID';
 end if;

 select * into v_period from academic_performance.academic_periods where id=p_period for update;
 if not found or v_period.status in ('approved','archived') then
  raise exception 'ACADEMIC_COMPONENT_PERIOD_CLOSED';
 end if;

 -- Idempotent retry after the first request committed successfully.
 select id into v_new_id from academic_performance.academic_component_versions
 where period_id=p_period and sha256=p_sha and supersedes_version_id=p_version;
 if found then
  select score into v_existing_score from academic_performance.academic_component_scores
  where version_id=v_new_id and student_id=p_student_id;
  return jsonb_build_object('version_id',v_new_id,'student_id',p_student_id,
   'score',v_existing_score,'idempotent',true);
 end if;

 select * into v_previous from academic_performance.academic_component_versions
 where id=p_version and period_id=p_period and withdrawn_at is null and superseded_at is null
 for update;
 if not found then raise exception 'ACADEMIC_COMPONENT_VERSION_NOT_ACTIVE'; end if;
 v_max:=case when v_previous.kind='continuous' then 40 else 60 end;
 if p_score<0 or p_score>v_max then raise exception 'ACADEMIC_COMPONENT_SCORE_RANGE'; end if;

 select score into v_current_score from academic_performance.academic_component_scores
 where version_id=p_version and student_id=p_student_id;
 if v_current_score is distinct from p_expected_score then
  raise exception 'ACADEMIC_COMPONENT_SCORE_STALE';
 end if;
 select class_name into v_student_class from public.students where id=p_student_id;
 if not found then raise exception 'ACADEMIC_COMPONENT_STUDENT_UNKNOWN'; end if;
 if v_current_score is null and v_student_class<>v_previous.class_name then
  raise exception 'ACADEMIC_COMPONENT_STUDENT_CLASS_MISMATCH';
 end if;

 select coalesce(max(batch_number),0)+1 into v_batch_number
 from academic_performance.academic_component_versions
 where period_id=p_period and class_name=v_previous.class_name
  and subject_id=v_previous.subject_id and kind=v_previous.kind;

 update academic_performance.academic_component_versions
  set superseded_at=now(),superseded_by=null where id=p_version;

 insert into academic_performance.academic_component_versions(
  period_id,class_name,subject_id,kind,sha256,file_name,storage_path,timetable_version_id,
  teacher_ids,created_by,source_kind,batch_number,teacher_binding_source,supersedes_version_id
 ) values(
  p_period,v_previous.class_name,v_previous.subject_id,v_previous.kind,p_sha,
  'تصحيح يدوي — '||left(btrim(p_reason),190),null,v_previous.timetable_version_id,
  v_previous.teacher_ids,p_actor,'manual',v_batch_number,v_previous.teacher_binding_source,p_version
 ) returning id into v_new_id;

 insert into academic_performance.academic_component_scores(version_id,student_id,score)
 select v_new_id,student_id,score
 from academic_performance.academic_component_scores where version_id=p_version;
 insert into academic_performance.academic_component_scores(version_id,student_id,score)
 values(v_new_id,p_student_id,p_score)
 on conflict(version_id,student_id) do update set score=excluded.score;

 update academic_performance.academic_component_versions set superseded_by=v_new_id where id=p_version;

 insert into academic_performance.academic_component_audit(event_type,actor_name,target_type,target_id,details)
 values('component_score_corrected',p_actor,'academic_component_version',v_new_id::text,
  jsonb_build_object('period_id',p_period,'class_name',v_previous.class_name,'subject_id',v_previous.subject_id,
   'kind',v_previous.kind,'student_id',p_student_id,'previous_score',v_current_score,
   'new_score',p_score,'reason',btrim(p_reason),'previous_version_id',p_version,
   'new_version_id',v_new_id,'source_file',v_previous.file_name));

 return jsonb_build_object('version_id',v_new_id,'previous_version_id',p_version,
  'student_id',p_student_id,'previous_score',v_current_score,'score',p_score,
  'max_score',v_max,'idempotent',false);
end $$;

revoke all on function public.academic_component_student_grades(uuid,bigint),
 public.academic_component_correct_score(uuid,uuid,bigint,numeric,numeric,text,text,text)
 from public,anon,authenticated;
grant execute on function public.academic_component_student_grades(uuid,bigint),
 public.academic_component_correct_score(uuid,uuid,bigint,numeric,numeric,text,text,text)
 to service_role;
revoke all on function public.academic_component_save(uuid,text,uuid,text,text,text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.academic_component_save(uuid,text,uuid,text,text,text,jsonb,text,text) to service_role;

commit;
