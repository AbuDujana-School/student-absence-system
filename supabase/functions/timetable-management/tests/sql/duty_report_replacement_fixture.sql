-- Run ONLY in the ephemeral postgres service of this workflow.
create role anon;
create role authenticated;
create role service_role bypassrls;
create table public.duty_reports(
 id text primary key, date_str text not null, day_num text, period integer, class_name text,
 subject text, teacher_name text, reported_by text, status text default 'pending',
 reviewed_by text, reviewed_at timestamptz, created_at timestamptz default now());
alter table public.duty_reports enable row level security;
create policy legacy_duty_policy on public.duty_reports for all to public using(true) with check(true);
grant select,insert,update,delete on public.duty_reports to anon,authenticated,service_role;
