create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema storage;
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text
);
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);

create table public.classes (name text primary key);
create table public.teachers (
  id bigint primary key,
  name text not null unique,
  role text not null default 'teacher',
  permissions jsonb not null default '{}'::jsonb
);
create table public.students (
  id bigint primary key,
  class_name text not null references public.classes(name),
  student_name text not null
);
create table public.timetable_weekly_versions (
  id uuid primary key,
  version integer not null,
  status text not null,
  activated_at timestamptz
);

insert into public.classes(name) values ('1/9');
insert into public.teachers(id,name,role) values (7,'معلم اختبار','teacher');
insert into public.students(id,class_name,student_name) values
  (8,'1/9','طالب اختبار'),
  (9,'1/9','اسم طالب آخر');
insert into public.timetable_weekly_versions(id,version,status)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,'active');
