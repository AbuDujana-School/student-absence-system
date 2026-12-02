-- Durable, idempotent event and per-device delivery ledger for teacher lesson alerts.
-- Additive only: existing school records are untouched.
create table if not exists public.teacher_lesson_notification_events (
  event_id text primary key check (length(event_id) between 1 and 512),
  schedule_version_id text not null,
  schedule_version_id text not null,
  teacher_name text not null check (length(btrim(teacher_name)) > 0),
  lesson_date date not null,
  weekday text not null check (weekday in ('الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس')),
  period smallint not null check (period between 1 and 8),
  kind text not null check (kind in ('start','ending_soon')),
  scheduled_at timestamptz not null,
  class_sections jsonb not null default '[]'::jsonb check (jsonb_typeof(class_sections) = 'array'),
  subject text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists teacher_lesson_notification_events_due_idx
  on public.teacher_lesson_notification_events (scheduled_at);

create index if not exists teacher_lesson_notification_events_teacher_date_idx
  on public.teacher_lesson_notification_events (teacher_name, lesson_date, scheduled_at desc);

create table if not exists public.teacher_lesson_notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_id text not null references public.teacher_lesson_notification_events(event_id) on delete cascade,
  endpoint text not null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed')),
  attempts smallint not null default 0 check (attempts between 0 and 5),
  retry_after timestamptz not null default now(),
  locked_until timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, endpoint)
);

create index if not exists teacher_lesson_notification_deliveries_due_idx
  on public.teacher_lesson_notification_deliveries (status, retry_after, locked_until);

alter table public.teacher_lesson_notification_events enable row level security;
alter table public.teacher_lesson_notification_deliveries enable row level security;

revoke all on public.teacher_lesson_notification_events from public, anon, authenticated;
revoke all on public.teacher_lesson_notification_deliveries from public, anon, authenticated;
grant all on public.teacher_lesson_notification_events to service_role;
grant all on public.teacher_lesson_notification_deliveries to service_role;
