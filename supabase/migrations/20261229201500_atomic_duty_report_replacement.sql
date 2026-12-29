-- STAGED ONLY: do not apply to production before explicit release approval.
-- Existing duty_reports remains the active projection used by the app sync manifest.
-- Removed pending rows are preserved verbatim in a private revision journal.
begin;

create schema if not exists duty_private;
revoke all on schema duty_private from public, anon, authenticated;
grant usage on schema duty_private to service_role;

create table public.duty_report_group_revisions (
  reported_by text not null,
  date_str text not null,
  period integer not null check (period between 1 and 8),
  revision bigint not null default 0,
  primary key (reported_by,date_str,period)
);
create table public.duty_report_revision_history (
  reported_by text not null,
  date_str text not null,
  period integer not null,
  revision bigint not null,
  request_id uuid not null,
  selected_classes jsonb not null,
  prior_reports jsonb not null,
  prior_observations jsonb not null,
  created_at timestamptz not null default now(),
  primary key (reported_by,date_str,period,revision),
  unique (reported_by,date_str,period,request_id)
);
create table public.duty_report_current_observations (
  reported_by text not null,
  late_date date not null,
  period integer not null check(period between 1 and 8),
  teacher_name text not null,
  department_name text not null default '',
  class_names text[] not null,
  subjects text[] not null,
  academic_term_label text not null,
  timetable_version_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (reported_by,late_date,period,teacher_name)
);
create index duty_report_current_observations_date_idx
  on public.duty_report_current_observations(late_date,period,teacher_name);
create index if not exists duty_reports_replacement_scope_idx
  on public.duty_reports(reported_by,date_str,period);
alter table public.duty_report_group_revisions enable row level security;
alter table public.duty_report_revision_history enable row level security;
alter table public.duty_report_current_observations enable row level security;
revoke all on public.duty_report_group_revisions, public.duty_report_revision_history,
  public.duty_report_current_observations from public, anon, authenticated;
grant select,insert,update on public.duty_report_group_revisions to service_role;
grant select,insert on public.duty_report_revision_history to service_role;
grant select,insert,delete on public.duty_report_current_observations to service_role;

-- Existing browser DELETE remains revoked. A narrowly scoped trigger guards
-- upgraded groups from old installed clients attempting to reinsert archived
-- IDs or overwrite a reviewed row. Such groups use only the authenticated
-- replacement/review RPCs. It does not expand any legacy browser permission. New groups still use
-- the existing privileges until explicitly upgraded by the authenticated RPC.
-- SECURITY DEFINER only for a private metadata lookup, not callable as RPC.
create function duty_private.guard_legacy_duty_report() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  managed boolean;
begin
  if current_setting('role', true) = 'service_role' then return new; end if;
  if tg_op = 'INSERT' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      pg_catalog.jsonb_build_array(new.reported_by,new.date_str,new.period)::text, 1163));
  else
    -- UPDATE already holds a row lock. Never wait for the group lock (the
    -- replacement transaction may be waiting for this row); retry instead.
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
      pg_catalog.jsonb_build_array(old.reported_by,old.date_str,old.period)::text,1163))
      or not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
      pg_catalog.jsonb_build_array(new.reported_by,new.date_str,new.period)::text,1163)) then
      raise exception 'Duty report changed concurrently; refresh and retry' using errcode='40001';
    end if;
  end if;
  select exists(select 1 from public.duty_report_group_revisions g
    where g.reported_by=new.reported_by and g.date_str=new.date_str and g.period=new.period
      and g.revision>0) into managed;
  if tg_op = 'UPDATE' then
    managed := managed or exists(select 1 from public.duty_report_group_revisions g
      where g.reported_by=old.reported_by and g.date_str=old.date_str and g.period=old.period and g.revision>0);
  end if;
  if managed then
    raise exception 'Update application before changing this revision-managed duty report' using errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function duty_private.guard_legacy_duty_report() from public, anon, authenticated;
create trigger duty_report_revision_legacy_guard before insert or update on public.duty_reports
  for each row execute function duty_private.guard_legacy_duty_report();

-- Only the authenticated Edge service calls this SECURITY INVOKER function.
-- reporter/day/period and class identities are resolved/validated by that service.
create function public.replace_duty_report_v1(
  p_reported_by text, p_date text, p_weekday text, p_period integer,
  p_request_id uuid, p_expected jsonb, p_rows jsonb, p_observations jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_revision bigint;
  v_prior jsonb;
  v_prior_observations jsonb;
  v_actual jsonb;
  v_selected jsonb;
  v_current jsonb;
  v_previous public.duty_report_revision_history%rowtype;
  v_keep_ids text[];
  v_now timestamptz := pg_catalog.now();
begin
  if p_reported_by is null or btrim(p_reported_by)='' or p_date is null
     or p_date !~ '^\d{4}-\d{2}-\d{2}$' or p_period is null or p_period not between 1 and 8
     or p_request_id is null or p_weekday is null
     or jsonb_typeof(p_expected) is distinct from 'array'
     or jsonb_typeof(p_rows) is distinct from 'array'
     or jsonb_typeof(p_observations) is distinct from 'array'
     or jsonb_array_length(p_rows)>50 or jsonb_array_length(p_expected)>500
     or jsonb_array_length(p_observations)>500 then
    raise exception 'Invalid duty replacement payload' using errcode='22023';
  end if;
  perform p_date::date;
  if exists(select 1 from jsonb_array_elements(p_rows) r where
      coalesce(r->>'class_name','') in ('','__CLEAN__') or length(r->>'class_name')>100)
     or (select count(distinct r->>'class_name') from jsonb_array_elements(p_rows) r)<>jsonb_array_length(p_rows)
     or exists(select 1 from jsonb_array_elements(p_observations) o where
       coalesce(o->>'teacher_name','')='' or jsonb_typeof(o->'class_names') is distinct from 'array'
       or jsonb_typeof(o->'subjects') is distinct from 'array'
       or exists(select 1 from jsonb_array_elements_text(o->'class_names') c
         where not exists(select 1 from jsonb_array_elements(p_rows) r where r->>'class_name'=c))) then
    raise exception 'Invalid duty classes or observation scope' using errcode='22023';
  end if;
  select coalesce(jsonb_agg(r->>'class_name' order by r->>'class_name'),'[]'::jsonb)
    into v_selected from jsonb_array_elements(p_rows) r;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    pg_catalog.jsonb_build_array(p_reported_by,p_date,p_period)::text,1163));
  select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]'::jsonb) into v_prior from
    (select * from public.duty_reports where reported_by=p_reported_by and date_str=p_date
      and period=p_period and class_name is distinct from '__CLEAN__' order by id for update) r;
  select coalesce(jsonb_agg(jsonb_build_object('id',r->>'id','class_name',r->>'class_name','status',r->'status') order by r->>'id'),'[]'::jsonb)
    into v_actual from jsonb_array_elements(v_prior) r;
  select revision into v_revision from public.duty_report_group_revisions
    where reported_by=p_reported_by and date_str=p_date and period=p_period;
  v_revision:=coalesce(v_revision,0);
  select * into v_previous from public.duty_report_revision_history
    where reported_by=p_reported_by and date_str=p_date and period=p_period and request_id=p_request_id;
  if found then
    if v_previous.revision=v_revision and v_previous.selected_classes=v_selected then
      return jsonb_build_object('ok',true,'replayed',true,'revision',v_revision,'rows',v_prior);
    end if;
    return jsonb_build_object('ok',false,'code','conflict','rows',v_prior);
  end if;
  if v_actual is distinct from (select coalesce(jsonb_agg(x order by x->>'id'),'[]'::jsonb) from jsonb_array_elements(p_expected) x) then
    return jsonb_build_object('ok',false,'code','conflict','rows',v_prior);
  end if;
  -- Any administrative review freezes the entire report group. This avoids
  -- reassigning a reviewed observation if the timetable changes. Exact re-share
  -- is read-only; a different selection requires an explicit admin workflow.
  if exists(select 1 from jsonb_array_elements(v_prior) r where
      r->>'status' is distinct from 'pending' or r->>'reviewed_at' is not null or coalesce(r->>'reviewed_by','')<>'') then
    if v_selected = (select coalesce(jsonb_agg(r->>'class_name' order by r->>'class_name'),'[]'::jsonb) from jsonb_array_elements(v_prior) r) then
      return jsonb_build_object('ok',true,'revision',v_revision,'rows',v_prior,'reviewed',true);
    end if;
    return jsonb_build_object('ok',false,'code','reviewed','rows',v_prior);
  end if;
  -- With no active rows and no earlier revision, a clean report is read-only.
  if v_revision=0 and v_prior='[]'::jsonb and v_selected='[]'::jsonb then
    return jsonb_build_object('ok',true,'revision',0,'rows',v_prior);
  end if;
  select coalesce(jsonb_agg(to_jsonb(o) order by o.teacher_name),'[]'::jsonb) into v_prior_observations
    from public.duty_report_current_observations o where o.reported_by=p_reported_by and o.late_date=p_date::date and o.period=p_period;
  -- Exact repeated selection with identical authoritative observations is read-only.
  if v_revision>0 and v_selected=(select coalesce(jsonb_agg(r->>'class_name' order by r->>'class_name'),'[]'::jsonb) from jsonb_array_elements(v_prior) r)
    and (select coalesce(jsonb_agg(o-'reported_by'-'late_date'-'period'-'created_at' order by o->>'teacher_name'),'[]'::jsonb)
      from jsonb_array_elements(v_prior_observations) o) =
      (select coalesce(jsonb_agg(o order by o->>'teacher_name'),'[]'::jsonb) from jsonb_array_elements(p_observations) o)
    and not exists(select 1 from jsonb_array_elements(v_prior) r join jsonb_array_elements(p_rows) n on r->>'class_name'=n->>'class_name'
      where coalesce(r->>'teacher_name','') is distinct from coalesce(n->>'teacher_name','') or
            coalesce(r->>'subject','') is distinct from coalesce(n->>'subject',''))
  then return jsonb_build_object('ok',true,'revision',v_revision,'rows',v_prior); end if;
  v_revision:=v_revision+1;
  insert into public.duty_report_group_revisions(reported_by,date_str,period,revision)
    values(p_reported_by,p_date,p_period,v_revision)
    on conflict(reported_by,date_str,period) do update set revision=excluded.revision;
  insert into public.duty_report_revision_history(reported_by,date_str,period,revision,request_id,selected_classes,prior_reports,prior_observations)
    values(p_reported_by,p_date,p_period,v_revision,p_request_id,v_selected,v_prior,v_prior_observations);
  -- Set-based write set: at most one DELETE, UPDATE and INSERT statement for
  -- all classes, to avoid a manifest revision/lock per selected classroom.
  select coalesce(array_agg(x.id),'{}'::text[]) into v_keep_ids from (
    select distinct on(r.class_name) r.id from public.duty_reports r
      where r.reported_by=p_reported_by and r.date_str=p_date and r.period=p_period and v_selected ? r.class_name
      order by r.class_name,r.created_at nulls last,r.id
  ) x;
  if exists(select 1 from jsonb_array_elements(v_prior) r where not ((r->>'id')=any(v_keep_ids))) then
    delete from public.duty_reports where reported_by=p_reported_by and date_str=p_date and period=p_period
      and class_name is distinct from '__CLEAN__' and not (id=any(v_keep_ids))
      and status='pending' and reviewed_at is null and coalesce(reviewed_by,'')='';
  end if;
  if exists(select 1 from public.duty_reports r join jsonb_array_elements(p_rows) n on r.class_name=n->>'class_name'
      where r.id=any(v_keep_ids) and (coalesce(r.teacher_name,'') is distinct from coalesce(n->>'teacher_name','') or
             coalesce(r.subject,'') is distinct from coalesce(n->>'subject',''))) then
    update public.duty_reports r set teacher_name=nullif(n->>'teacher_name',''),
      subject=nullif(n->>'subject','')
      from jsonb_array_elements(p_rows) n where r.id=any(v_keep_ids) and r.class_name=n->>'class_name'
      and r.status='pending' and r.reviewed_at is null and coalesce(r.reviewed_by,'')=''
      and (coalesce(r.teacher_name,'') is distinct from coalesce(n->>'teacher_name','') or
           coalesce(r.subject,'') is distinct from coalesce(n->>'subject',''));
  end if;
  if exists(select 1 from jsonb_array_elements(p_rows) n where not exists(
      select 1 from public.duty_reports r where r.id=any(v_keep_ids) and r.class_name=n->>'class_name')) then
    insert into public.duty_reports(id,date_str,day_num,period,class_name,subject,teacher_name,reported_by,status,created_at)
      select gen_random_uuid()::text,p_date,p_weekday,p_period,n->>'class_name',nullif(n->>'subject',''),
        nullif(n->>'teacher_name',''),p_reported_by,'pending',v_now
      from jsonb_array_elements(p_rows) n where not exists(
        select 1 from public.duty_reports r where r.id=any(v_keep_ids) and r.class_name=n->>'class_name');
  end if;
  delete from public.duty_report_current_observations where reported_by=p_reported_by and late_date=p_date::date and period=p_period;
  insert into public.duty_report_current_observations(reported_by,late_date,period,teacher_name,department_name,class_names,subjects,academic_term_label,timetable_version_id,created_at)
    select p_reported_by,p_date::date,p_period,o->>'teacher_name',coalesce(o->>'department_name',''),
      array(select jsonb_array_elements_text(o->'class_names')),array(select jsonb_array_elements_text(o->'subjects')),
      o->>'academic_term_label',(o->>'timetable_version_id')::uuid,v_now from jsonb_array_elements(p_observations) o;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.id),'[]'::jsonb) into v_current from public.duty_reports r
    where r.reported_by=p_reported_by and r.date_str=p_date and r.period=p_period and r.class_name is distinct from '__CLEAN__';
  return jsonb_build_object('ok',true,'revision',v_revision,'rows',v_current);
end;
$$;
revoke all on function public.replace_duty_report_v1(text,text,text,integer,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.replace_duty_report_v1(text,text,text,integer,uuid,jsonb,jsonb,jsonb) to service_role;

-- Review through the same trusted service. A stale administrator cannot
-- recreate an archived row by upserting its old ID. Row locking and expected
-- review version serialize review against concurrent report replacement.
create function public.review_duty_report_v1(p_id text,p_status text,p_expected_status text,
  p_expected_reviewed_at timestamptz,p_reviewer text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare r public.duty_reports%rowtype;
begin
  if p_status is null or p_status not in ('pending','absence','late','swap','excused','dismissed')
    or coalesce(p_reviewer,'')='' then raise exception 'Invalid review' using errcode='22023'; end if;
  select * into r from public.duty_reports where id=p_id for update;
  if not found then return jsonb_build_object('ok',false,'code','missing','row',null); end if;
  if r.class_name='__CLEAN__' then return jsonb_build_object('ok',false,'code','locked','row',to_jsonb(r)); end if;
  if r.status is distinct from p_expected_status or r.reviewed_at is distinct from p_expected_reviewed_at then
    return jsonb_build_object('ok',false,'code','conflict','row',to_jsonb(r));
  end if;
  update public.duty_reports set status=p_status,reviewed_by=p_reviewer,reviewed_at=now()
    where id=p_id returning * into r;
  return jsonb_build_object('ok',true,'row',to_jsonb(r));
end;
$$;
revoke all on function public.review_duty_report_v1(text,text,text,timestamptz,text) from public,anon,authenticated;
grant execute on function public.review_duty_report_v1(text,text,text,timestamptz,text) to service_role;

-- Current reporting projection: retain legacy observations whose source group
-- has not been revised, union current per-reporter observations, and count each
-- canonical teacher/date/period once. Original historical ledger is untouched.
create function public.read_current_duty_observations_v1(p_from date,p_to date,p_after_date date,p_after_period integer,p_after_teacher text,p_limit integer)
returns table(late_date date,period integer,academic_term_label text,timetable_version_id uuid,
  teacher_name text,department_name text,class_names text[],subjects text[],reported_by text,created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  with candidates as (
    select l.late_date,l.period::integer as period,l.academic_term_label,l.timetable_version_id,l.teacher_name,l.department_name,l.class_names,l.subjects,l.reported_by,l.created_at
    from public.duty_teacher_lateness_ledger l
    where l.late_date between p_from and p_to
      and (p_after_date is null or (l.late_date,l.period::integer,l.teacher_name)>(p_after_date,p_after_period,p_after_teacher)) and not exists(
      select 1 from public.duty_report_group_revisions g where g.reported_by=l.reported_by and g.date_str=l.late_date::text and g.period=l.period and g.revision>0)
    union all
    select o.late_date,o.period,o.academic_term_label,o.timetable_version_id,o.teacher_name,o.department_name,o.class_names,o.subjects,o.reported_by,o.created_at
    from public.duty_report_current_observations o where o.late_date between p_from and p_to
      and (p_after_date is null or (o.late_date,o.period,o.teacher_name)>(p_after_date,p_after_period,p_after_teacher))
  ), ranked as (
    -- Rank the sorted source once rather than joining page keys back through
    -- both candidate scans. A key group remains intact even at a page boundary.
    select s.*,dense_rank() over(order by s.late_date,s.period,s.teacher_name) as page_rank
    from candidates s
  ), source as materialized (
    select s.* from ranked s where s.page_rank <= least(greatest(p_limit,1),1000)
  ), chosen as (
    select distinct on (s.late_date,s.period,s.teacher_name) s.late_date,s.period,s.teacher_name,s.academic_term_label,s.timetable_version_id,s.department_name
    from source s order by s.late_date,s.period,s.teacher_name,s.created_at desc,s.reported_by,s.timetable_version_id
  ), c as (
    select s.late_date,s.period,s.teacher_name,array_agg(distinct x order by x) filter(where x is not null) as classes
    from source s left join lateral unnest(s.class_names) x on true group by s.late_date,s.period,s.teacher_name
  ), sub as (
    select s.late_date,s.period,s.teacher_name,array_agg(distinct x order by x) filter(where x is not null) as subjects
    from source s left join lateral unnest(s.subjects) x on true group by s.late_date,s.period,s.teacher_name
  ), reporters as (
    select s.late_date,s.period,s.teacher_name,string_agg(distinct s.reported_by,'، ' order by s.reported_by) as reporters,min(s.created_at) as first_seen
    from source s group by s.late_date,s.period,s.teacher_name
  )
  select a.late_date,a.period,a.academic_term_label,a.timetable_version_id,a.teacher_name,a.department_name,
    coalesce(c.classes,'{}'::text[]),coalesce(sub.subjects,'{}'::text[]),r.reporters,r.first_seen
  from chosen a join c using(late_date,period,teacher_name) join sub using(late_date,period,teacher_name) join reporters r using(late_date,period,teacher_name)
  order by a.late_date,a.period,a.teacher_name
$$;
revoke all on function public.read_current_duty_observations_v1(date,date,date,integer,text,integer) from public,anon,authenticated;
grant execute on function public.read_current_duty_observations_v1(date,date,date,integer,text,integer) to service_role;

commit;
