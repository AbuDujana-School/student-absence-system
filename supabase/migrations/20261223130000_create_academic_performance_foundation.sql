create schema if not exists academic_performance;

revoke all on schema academic_performance from public, anon, authenticated;
grant usage on schema academic_performance to service_role;

create table academic_performance.academic_years (
  id uuid primary key default gen_random_uuid(),
  label text not null unique,
  status text not null default 'planned'
    check (status in ('planned', 'active', 'archived')),
  starts_on date,
  ends_on date,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  constraint academic_years_label_format check (
    label ~ '^[0-9]{4}/[0-9]{4}$'
    and split_part(label, '/', 2)::integer = split_part(label, '/', 1)::integer + 1
  ),
  constraint academic_years_date_range check (starts_on is null or ends_on is null or starts_on <= ends_on),
  constraint academic_years_archive_state check ((status = 'archived') = (archived_at is not null))
);

create unique index academic_years_one_active_idx
  on academic_performance.academic_years(status) where status = 'active';

create table academic_performance.academic_periods (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references academic_performance.academic_years(id) on delete restrict,
  term_code text not null check (term_code in ('first', 'second')),
  status text not null default 'awaiting_results'
    check (status in ('awaiting_results', 'importing', 'review', 'approved', 'archived')),
  starts_on date,
  ends_on date,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by text,
  unique (academic_year_id, term_code),
  unique (id, academic_year_id),
  constraint academic_periods_date_range check (starts_on is null or ends_on is null or starts_on <= ends_on),
  constraint academic_periods_approval_state check (
    status <> 'approved' or (approved_at is not null and approved_by is not null)
  )
);

create table academic_performance.academic_subjects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  normalized_name text not null unique,
  aliases text[] not null default '{}',
  is_active boolean not null default true,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint academic_subjects_name_nonblank check (length(btrim(name)) between 1 and 160),
  constraint academic_subjects_aliases_size check (cardinality(aliases) <= 30)
);

create table academic_performance.teacher_access (
  teacher_id bigint primary key references public.teachers(id) on delete restrict,
  teacher_name_snapshot text not null,
  can_view boolean not null default false,
  can_import boolean not null default false,
  can_approve boolean not null default false,
  is_subject_leader boolean not null default false,
  allowed_subject_names text[] not null default '{}',
  updated_by text not null,
  updated_at timestamptz not null default now(),
  constraint academic_teacher_access_import_implies_view check (not can_import or can_view),
  constraint academic_teacher_access_approve_implies_import check (not can_approve or can_import),
  constraint academic_teacher_access_subject_leader_scope check (
    not is_subject_leader or (can_view and cardinality(allowed_subject_names) > 0)
  ),
  constraint academic_teacher_access_subject_limit check (cardinality(allowed_subject_names) <= 80)
);

create table academic_performance.academic_import_batches (
  id uuid primary key default gen_random_uuid(),
  academic_period_id uuid not null references academic_performance.academic_periods(id) on delete restrict,
  class_name text not null references public.classes(name) on update cascade on delete restrict,
  status text not null default 'draft'
    check (status in ('draft', 'processing', 'review', 'partially_failed', 'approved', 'rejected', 'cancelled')),
  expected_file_count smallint not null check (expected_file_count between 1 and 20),
  created_by text not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  approved_by text,
  approved_at timestamptz,
  unique (id, academic_period_id, class_name),
  constraint academic_import_batches_approval_state check (
    (status = 'approved') = (approved_at is not null and approved_by is not null)
  )
);

create table academic_performance.academic_import_sources (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references academic_performance.academic_import_batches(id) on delete restrict,
  file_name text not null,
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  file_size_bytes bigint not null check (file_size_bytes between 1 and 26214400),
  mime_type text not null,
  storage_path text not null unique,
  sheet_count smallint not null check (sheet_count between 1 and 20),
  row_count integer not null default 0 check (row_count between 0 and 20000),
  cell_count integer not null default 0 check (cell_count between 0 and 250000),
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (id, batch_id),
  unique (batch_id, sha256),
  constraint academic_import_sources_file_name check (length(btrim(file_name)) between 1 and 240),
  constraint academic_import_sources_mime_type check (
    mime_type in (
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel.sheet.macroEnabled.12',
      'application/vnd.ms-excel.sheet.binary.macroEnabled.12'
    )
  )
);

create table academic_performance.academic_imports (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null,
  source_id uuid not null,
  academic_period_id uuid not null,
  class_name text not null,
  subject_id uuid not null references academic_performance.academic_subjects(id) on delete restrict,
  subject_name_snapshot text not null,
  sheet_name text not null,
  status text not null default 'staged'
    check (status in ('staged', 'review', 'approved', 'superseded', 'rejected')),
  parser_version text not null,
  columns_map jsonb not null default '{}'::jsonb check (jsonb_typeof(columns_map) = 'object'),
  grade_scale_snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(grade_scale_snapshot) = 'object'),
  timetable_version_id uuid references public.timetable_weekly_versions(id) on delete restrict,
  teacher_assignment_snapshot jsonb not null default '[]'::jsonb
    check (jsonb_typeof(teacher_assignment_snapshot) = 'array'),
  supersedes_import_id uuid references academic_performance.academic_imports(id) on delete restrict,
  row_count integer not null default 0 check (row_count between 0 and 20000),
  matched_count integer not null default 0 check (matched_count between 0 and 20000),
  ambiguous_count integer not null default 0 check (ambiguous_count between 0 and 20000),
  unmatched_count integer not null default 0 check (unmatched_count between 0 and 20000),
  created_by text not null,
  created_at timestamptz not null default now(),
  approved_by text,
  approved_at timestamptz,
  unique (id, class_name),
  unique (source_id, sheet_name),
  foreign key (batch_id, academic_period_id, class_name)
    references academic_performance.academic_import_batches(id, academic_period_id, class_name) on delete restrict,
  foreign key (source_id, batch_id)
    references academic_performance.academic_import_sources(id, batch_id) on delete restrict,
  constraint academic_imports_sheet_name check (length(btrim(sheet_name)) between 1 and 120),
  constraint academic_imports_subject_snapshot check (length(btrim(subject_name_snapshot)) between 1 and 160),
  constraint academic_imports_approval_state check (
    status <> 'approved' or (approved_at is not null and approved_by is not null)
  )
);

create unique index academic_imports_one_approved_subject_per_period
  on academic_performance.academic_imports(academic_period_id, class_name, subject_id)
  where status = 'approved';

create index academic_imports_period_class_idx
  on academic_performance.academic_imports(academic_period_id, class_name, status);

create index academic_import_batches_period_class_idx
  on academic_performance.academic_import_batches(academic_period_id, class_name, created_at desc);

create table academic_performance.academic_results (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null,
  student_id bigint references public.students(id) on delete restrict,
  source_row_number integer not null check (source_row_number > 0),
  student_name_snapshot text not null,
  student_class_name_snapshot text not null,
  score numeric(9,3),
  grade_label_snapshot text,
  student_status_snapshot text,
  result_status text not null default 'included'
    check (result_status in ('included', 'absent', 'transferred', 'exempt', 'unknown')),
  match_status text not null default 'pending'
    check (match_status in ('pending', 'matched', 'ambiguous', 'unmatched', 'manual')),
  source_values jsonb not null default '{}'::jsonb check (jsonb_typeof(source_values) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (import_id, student_class_name_snapshot)
    references academic_performance.academic_imports(id, class_name) on delete restrict,
  unique (import_id, source_row_number),
  constraint academic_results_name_nonblank check (length(btrim(student_name_snapshot)) between 1 and 240),
  constraint academic_results_match_id_consistency check (
    (match_status in ('matched', 'manual') and student_id is not null)
    or (match_status in ('pending', 'ambiguous', 'unmatched') and student_id is null)
  )
);

create index academic_results_student_period_idx
  on academic_performance.academic_results(student_id, import_id)
  where student_id is not null;

create index academic_results_import_status_idx
  on academic_performance.academic_results(import_id, match_status, result_status);

create table academic_performance.academic_result_match_candidates (
  result_id uuid not null references academic_performance.academic_results(id) on delete cascade,
  student_id bigint not null references public.students(id) on delete restrict,
  match_reason text not null,
  candidate_rank smallint not null default 1 check (candidate_rank between 1 and 50),
  created_at timestamptz not null default now(),
  primary key (result_id, student_id)
);

create table academic_performance.academic_teacher_assignments (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references academic_performance.academic_imports(id) on delete restrict,
  teacher_id bigint references public.teachers(id) on delete restrict,
  teacher_name_snapshot text not null,
  subject_name_snapshot text not null,
  class_name text not null,
  timetable_version_id uuid references public.timetable_weekly_versions(id) on delete restrict,
  match_status text not null default 'matched' check (match_status in ('matched', 'unmatched', 'ambiguous')),
  created_at timestamptz not null default now(),
  constraint academic_teacher_assignment_identity check (
    (match_status = 'matched' and teacher_id is not null)
    or (match_status in ('unmatched', 'ambiguous') and teacher_id is null)
  )
);

create index academic_teacher_assignments_teacher_period_idx
  on academic_performance.academic_teacher_assignments(teacher_id, import_id)
  where teacher_id is not null;

create table academic_performance.academic_grade_scales (
  id uuid primary key default gen_random_uuid(),
  academic_period_id uuid not null references academic_performance.academic_periods(id) on delete restrict,
  stage_label text not null,
  class_name text references public.classes(name) on update cascade on delete restrict,
  subject_id uuid references academic_performance.academic_subjects(id) on delete restrict,
  pass_mark numeric(9,3),
  grade_definitions jsonb not null default '[]'::jsonb check (jsonb_typeof(grade_definitions) = 'array'),
  excluded_statuses text[] not null default '{}',
  version integer not null default 1 check (version > 0),
  is_active boolean not null default true,
  configured_by text not null,
  configured_at timestamptz not null default now(),
  constraint academic_grade_scales_scope check (class_name is null or length(btrim(class_name)) > 0),
  constraint academic_grade_scales_excluded_limit check (cardinality(excluded_statuses) <= 50)
);

create unique index academic_grade_scales_one_active_scope_idx
  on academic_performance.academic_grade_scales(
    academic_period_id,
    stage_label,
    coalesce(class_name, ''),
    coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) where is_active = true;

create table academic_performance.academic_import_errors (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references academic_performance.academic_imports(id) on delete restrict,
  source_row_number integer,
  error_code text not null,
  severity text not null check (severity in ('info', 'warning', 'blocking')),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  resolved_by text,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint academic_import_errors_resolution_state check ((resolved_by is null) = (resolved_at is null))
);

create table academic_performance.academic_audit_events (
  id bigint generated always as identity primary key,
  event_type text not null check (event_type in (
    'academic_year_created', 'academic_period_created', 'subject_created',
    'access_grant_changed', 'import_batch_created', 'source_uploaded',
    'import_staged', 'student_match_resolved', 'import_approved',
    'import_superseded', 'period_approved', 'report_generated',
    'improvement_plan_created', 'improvement_plan_updated'
  )),
  actor_name text not null,
  target_type text not null,
  target_id text,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create table academic_performance.academic_reports (
  id uuid primary key default gen_random_uuid(),
  academic_period_id uuid not null references academic_performance.academic_periods(id) on delete restrict,
  report_type text not null,
  scope_type text not null check (scope_type in ('school', 'grade', 'class', 'subject', 'student')),
  scope_key text not null,
  title text not null,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table academic_performance.academic_report_versions (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references academic_performance.academic_reports(id) on delete restrict,
  version_number integer not null check (version_number > 0),
  import_ids uuid[] not null default '{}',
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  source_metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(source_metadata) = 'object'),
  generated_by text not null,
  generated_at timestamptz not null default now(),
  unique (report_id, version_number)
);

create table academic_performance.academic_improvement_plans (
  id uuid primary key default gen_random_uuid(),
  academic_period_id uuid not null references academic_performance.academic_periods(id) on delete restrict,
  scope_type text not null check (scope_type in ('school', 'grade', 'class', 'subject')),
  scope_key text not null,
  title text not null,
  focus_area text not null,
  baseline_snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(baseline_snapshot) = 'object'),
  target_snapshot jsonb not null default '{}'::jsonb check (jsonb_typeof(target_snapshot) = 'object'),
  status text not null default 'draft' check (status in ('draft', 'approved', 'in_progress', 'completed', 'cancelled')),
  created_by text not null,
  created_at timestamptz not null default now(),
  approved_by text,
  approved_at timestamptz,
  constraint academic_improvement_plan_approval_state check (
    (status in ('approved', 'in_progress', 'completed')) = (approved_at is not null and approved_by is not null)
  )
);

create table academic_performance.academic_plan_actions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references academic_performance.academic_improvement_plans(id) on delete restrict,
  action_title text not null,
  action_description text not null default '',
  responsible_name text,
  due_date date,
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'completed', 'cancelled')),
  result_note text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table academic_performance.academic_plan_evidence (
  id uuid primary key default gen_random_uuid(),
  plan_action_id uuid not null references academic_performance.academic_plan_actions(id) on delete restrict,
  evidence_type text not null,
  evidence_note text,
  storage_path text,
  recorded_by text not null,
  recorded_at timestamptz not null default now(),
  constraint academic_plan_evidence_source check (storage_path is not null or length(btrim(coalesce(evidence_note, ''))) > 0)
);

create index academic_reports_period_scope_idx
  on academic_performance.academic_reports(academic_period_id, scope_type, scope_key);

create index academic_plans_period_scope_idx
  on academic_performance.academic_improvement_plans(academic_period_id, scope_type, scope_key);

do $$
declare
  table_record record;
begin
  for table_record in
    select tablename from pg_tables where schemaname = 'academic_performance'
  loop
    execute format('alter table academic_performance.%I enable row level security', table_record.tablename);
  end loop;
end
$$;

revoke all on all tables in schema academic_performance from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema academic_performance to service_role;
grant usage, select on all sequences in schema academic_performance to service_role;

-- Audit records are append-only even for the Edge Function service role.
revoke update, delete, truncate on academic_performance.academic_audit_events from service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'academic-results-source',
  'academic-results-source',
  false,
  26214400,
  array[
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel.sheet.macroEnabled.12',
    'application/vnd.ms-excel.sheet.binary.macroEnabled.12'
  ]
)
on conflict (id) do update
set name = excluded.name,
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

comment on schema academic_performance is 'Private, versioned academic achievement and school performance data. Access is mediated by the academic-performance Edge Function.';
comment on table academic_performance.academic_years is 'Academic years are never overwritten when a new school year begins.';
comment on table academic_performance.academic_periods is 'First and second terms remain independent archival periods.';
comment on table academic_performance.academic_import_sources is 'Private source-workbook metadata and immutable source-file path with SHA-256 fingerprint.';
comment on table academic_performance.academic_imports is 'A workbook-sheet result set, with teacher/timetable and grading snapshots captured at approval time.';
comment on table academic_performance.academic_results is 'Individual student results retain the internal students.id when a match is confirmed.';
comment on table academic_performance.academic_audit_events is 'Append-only audit history for academic data, imports, approvals, reports and access grants.';


-- Prepare the in-progress academic year and both independent terms without creating result rows or fabricated statistics.
insert into academic_performance.academic_years(label,status,created_by)
values ('2026/2027','active','تهيئة المنظومة')
on conflict (label) do nothing;

insert into academic_performance.academic_periods(academic_year_id,term_code,status,created_by)
select y.id,terms.term_code,'awaiting_results','تهيئة المنظومة'
  from academic_performance.academic_years y
 cross join (values ('first'),('second')) as terms(term_code)
 where y.label='2026/2027'
on conflict (academic_year_id,term_code) do nothing;

-- Seed the official school subject catalogue, including the independent Life Skills subject.
insert into academic_performance.academic_subjects(name,normalized_name,aliases,created_by)
values
 ('اللغة العربية','اللغة العربية',array['العربية','عربي'],'تهيئة المنظومة'),
 ('اللغة الإنجليزية','اللغة الإنجليزية',array['الإنجليزية','الانجليزية','إنجليزي','انجليزي'],'تهيئة المنظومة'),
 ('التربية الإسلامية','التربية الإسلامية',array['الإسلامية','الاسلامية','التربية الدينية'],'تهيئة المنظومة'),
 ('الرياضيات','الرياضيات',array['رياضيات'],'تهيئة المنظومة'),
 ('الرياضيات الأساسية','الرياضيات الأساسية',array['أساسي رياضيات','رياضيات أساسية'],'تهيئة المنظومة'),
 ('الرياضيات المتقدمة','الرياضيات المتقدمة',array['متقدم رياضيات','رياضيات متقدمة'],'تهيئة المنظومة'),
 ('العلوم','العلوم',array['علوم'],'تهيئة المنظومة'),
 ('الفيزياء','الفيزياء',array['فيزياء'],'تهيئة المنظومة'),
 ('الكيمياء','الكيمياء',array['كيمياء'],'تهيئة المنظومة'),
 ('الأحياء','الأحياء',array['احياء'],'تهيئة المنظومة'),
 ('الدراسات الاجتماعية','الدراسات الاجتماعية',array['اجتماعيات'],'تهيئة المنظومة'),
 ('التاريخ','التاريخ',array['تاريخ'],'تهيئة المنظومة'),
 ('الجغرافيا','الجغرافيا',array['جغرافيا'],'تهيئة المنظومة'),
 ('المهارات الحياتية','المهارات الحياتية',array['مهارات حياتية'],'تهيئة المنظومة'),
 ('تقنية المعلومات','تقنية المعلومات',array['الحاسوب','تقنية المعلومات'],'تهيئة المنظومة'),
 ('الفنون التشكيلية','الفنون التشكيلية',array['فنون'],'تهيئة المنظومة'),
 ('الرياضة المدرسية','الرياضة المدرسية',array['رياضة','التربية البدنية'],'تهيئة المنظومة')
on conflict (normalized_name) do nothing;
