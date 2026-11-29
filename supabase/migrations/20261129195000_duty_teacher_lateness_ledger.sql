create table if not exists public.duty_teacher_lateness_ledger (
  id uuid primary key default gen_random_uuid(),
  late_date date not null,
  period smallint not null check (period between 1 and 8),
  academic_term_start date not null,
  academic_term_end date not null,
  academic_term_label text not null,
  timetable_version_id uuid not null,
  teacher_name text not null check (length(btrim(teacher_name)) > 0),
  department_name text not null default '',
  class_names text[] not null default '{}',
  subjects text[] not null default '{}',
  reported_by text not null check (length(btrim(reported_by)) > 0),
  created_at timestamptz not null default now(),
  constraint duty_teacher_lateness_term_range_check check (academic_term_start <= academic_term_end),
  constraint duty_teacher_lateness_event_uidx unique (late_date, period, teacher_name)
);

create index if not exists duty_teacher_lateness_date_idx
  on public.duty_teacher_lateness_ledger (late_date desc);
create index if not exists duty_teacher_lateness_term_date_idx
  on public.duty_teacher_lateness_ledger (academic_term_start, late_date desc);
create index if not exists duty_teacher_lateness_teacher_date_idx
  on public.duty_teacher_lateness_ledger (teacher_name, late_date desc);
create index if not exists duty_teacher_lateness_department_date_idx
  on public.duty_teacher_lateness_ledger (department_name, late_date desc);

alter table public.duty_teacher_lateness_ledger enable row level security;
revoke all on table public.duty_teacher_lateness_ledger from anon, authenticated;
grant all on table public.duty_teacher_lateness_ledger to service_role;

comment on table public.duty_teacher_lateness_ledger is
  'Append-only duty observations: one event per teacher/date/period after an authenticated duty report is shared. Independent from attendance, behavior, and existing duty_reports.';
comment on column public.duty_teacher_lateness_ledger.teacher_name is
  'Canonical teacher name resolved server-side from the approved timetable, never supplied by the browser.';
