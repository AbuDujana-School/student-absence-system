-- Additive, isolated storage for teacher Web Push subscriptions.
-- No existing school records, credentials, or timetable data are modified.
create table if not exists public.teacher_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  teacher_name text not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists teacher_push_subscriptions_teacher_idx
  on public.teacher_push_subscriptions (teacher_name);

alter table public.teacher_push_subscriptions enable row level security;

-- All reads/writes are performed by the Edge Function with service-role access
-- after resolving the existing app session. No browser role receives table access.
revoke all on public.teacher_push_subscriptions from public, anon, authenticated;
grant all on public.teacher_push_subscriptions to service_role;
