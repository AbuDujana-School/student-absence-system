begin;

insert into public.duty_teacher_lateness_ledger (
  late_date, period, academic_term_start, academic_term_end, academic_term_label,
  timetable_version_id, teacher_name, department_name, class_names, subjects, reported_by
) values (
  date '2026-11-29', 2, date '2026-09-06', date '2027-01-21',
  'الفصل الدراسي الأول 2026/2027', gen_random_uuid(), 'معلم اختبار', 'الرياضيات',
  array['9/1','9/2'], array['الرياضيات'], 'مناوب اختبار'
);

insert into public.duty_teacher_lateness_ledger (
  late_date, period, academic_term_start, academic_term_end, academic_term_label,
  timetable_version_id, teacher_name, department_name, class_names, subjects, reported_by
) values (
  date '2026-11-29', 2, date '2026-09-06', date '2027-01-21',
  'الفصل الدراسي الأول 2026/2027', gen_random_uuid(), 'معلم اختبار', 'الرياضيات',
  array['10/1'], array['الرياضيات'], 'مناوب آخر'
) on conflict (late_date, period, teacher_name) do nothing;

do $$
begin
  if (select count(*) from public.duty_teacher_lateness_ledger
      where late_date = date '2026-11-29' and period = 2 and teacher_name = 'معلم اختبار') <> 1 then
    raise exception 'Duplicate reports created more than one teacher/date/period event';
  end if;
  if (select class_names from public.duty_teacher_lateness_ledger
      where late_date = date '2026-11-29' and period = 2 and teacher_name = 'معلم اختبار') <> array['9/1','9/2'] then
    raise exception 'The first verified report snapshot was unexpectedly overwritten';
  end if;
end $$;

rollback;
