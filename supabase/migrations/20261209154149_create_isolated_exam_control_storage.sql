create schema if not exists exam_control;

revoke all on schema exam_control from public, anon, authenticated;
grant usage on schema exam_control to service_role;

create table if not exists exam_control.state (
  id smallint primary key default 1 check (id = 1),
  payload jsonb not null,
  revision bigint not null default 1 check (revision > 0),
  updated_by text not null,
  updated_at timestamptz not null default now()
);

alter table exam_control.state enable row level security;
revoke all on table exam_control.state from public, anon, authenticated;
grant select, insert, update on table exam_control.state to service_role;

create table if not exists exam_control.teacher_access (
  principal_name text primary key check (length(btrim(principal_name)) between 1 and 200),
  can_view boolean not null default false,
  can_manage boolean not null default false,
  updated_by text not null,
  updated_at timestamptz not null default now(),
  constraint teacher_access_manage_implies_view check (not can_manage or can_view)
);

alter table exam_control.teacher_access enable row level security;
revoke all on table exam_control.teacher_access from public, anon, authenticated;
grant select, insert, update, delete on table exam_control.teacher_access to service_role;

create table if not exists exam_control.audit_events (
  id bigint generated always as identity primary key,
  event_type text not null check (event_type in ('state_saved','teacher_access_updated')),
  actor_name text not null,
  target_name text,
  revision bigint,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table exam_control.audit_events enable row level security;
revoke all on table exam_control.audit_events from public, anon, authenticated;
grant select, insert on table exam_control.audit_events to service_role;
grant usage, select on sequence exam_control.audit_events_id_seq to service_role;

comment on schema exam_control is 'Isolated storage for the school final-exam command module; not exposed through the public Data API.';
comment on table exam_control.state is 'Singleton JSON state for the exam-control application; independent of school teachers, students, attendance and behavior data.';
comment on table exam_control.teacher_access is 'Module-specific exam-control access grants, managed only by the general system administrator.';
comment on table exam_control.audit_events is 'Audit trail for exam-control state and access changes.';
