-- EXAM COMMAND database schema
-- Apply ONLY to the dedicated Exam Command Supabase project.
-- Do not run this migration against the School application project.
--
-- The module stores its complete independent state as JSONB so its existing
-- versioned application model can be preserved without foreign keys to school
-- teachers, students, attendance, behavior, or substitution records.

create schema if not exists exam_control;

revoke all on schema exam_control from public, anon, authenticated;
grant usage on schema exam_control to service_role;

create table if not exists exam_control.app_state (
  singleton boolean primary key default true check (singleton = true),
  schema_version integer not null default 5 check (schema_version >= 1),
  revision bigint not null default 0 check (revision >= 0),
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists exam_control.audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_name text not null,
  action text not null,
  details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(details) = 'object'),
  state_revision bigint,
  created_at timestamptz not null default now()
);

alter table exam_control.app_state enable row level security;
alter table exam_control.audit_events enable row level security;

revoke all on table exam_control.app_state from public, anon, authenticated;
revoke all on table exam_control.audit_events from public, anon, authenticated;

grant select, insert, update, delete on table exam_control.app_state to service_role;
grant select, insert, update, delete on table exam_control.audit_events to service_role;

-- Deliberately no policies are granted to anon/authenticated. The browser
-- never receives service_role credentials; the dedicated Edge Function
-- validates a short-lived authorization ticket before accessing these tables.
