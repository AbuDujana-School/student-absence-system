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

create table public.timetable_weekly_cells (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.timetable_weekly_versions(id),
  teacher_source_name text not null,
  matched_teacher_name text,
  match_status text not null,
  weekday text not null,
  period smallint not null,
  cell_status text not null,
  class_sections jsonb not null default '[]'::jsonb,
  subject text not null,
  source_page integer,
  source_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.classes(name) values ('1/9'),('2/9'),('1/10'),('10/2'),('1/11'),('1/12');
insert into public.teachers(id,name,role,permissions) values (7,'معلم اختبار','teacher','{"academicPerformance":true}'::jsonb);
insert into public.students(id,class_name,student_name) values
  (8,'1/9','طالب اختبار'),
  (9,'1/9','اسم طالب آخر'),
  (105,'1/9','اسم الطالب الحالي في دليل المدرسة');
insert into public.timetable_weekly_versions(id,version,status)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,'active');

insert into public.timetable_weekly_cells(
  version_id,teacher_source_name,matched_teacher_name,match_status,
  weekday,period,cell_status,class_sections,subject,source_data
) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم اختبار','معلم اختبار','matched',
   'الأحد',1,'teaching','["1/11"]'::jsonb,'الجغرافيا الإقتصادية','{}'::jsonb),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','معلم اختبار','معلم اختبار','matched',
   'الأحد',2,'teaching','["1/11"]'::jsonb,'المهارات الحياتية','{}'::jsonb);
