-- Isolated regression for the official-notice monitoring-window boundary.
-- This test creates a disposable table and rolls every change back.
begin;

create table public.student_affairs_notice_issues (
  class_name text not null,
  student_name text not null,
  issue_number integer not null,
  issued_on date not null,
  issued_by_type text not null,
  issued_by_name text not null,
  delivered boolean not null,
  delivered_at timestamptz,
  threshold smallint not null,
  period_start date,
  period_end date not null,
  selected_types jsonb not null,
  events jsonb not null
);

\ir ../../../../migrations/20261120120000_fix_notice_period_end_validation.sql

do $allow_earlier_period$
declare
  v_result jsonb;
begin
  v_result := public.issue_student_affairs_notices(
    jsonb_build_array(jsonb_build_object(
      'class_name','9/1',
      'student_name','طالب اختبار معزول',
      'issued_by_name','مدير اختبار',
      'issued_by_type','admin',
      'delivered',false,
      'threshold',1,
      'period_start','2026-12-01',
      'period_end','2026-12-03',
      'issued_on','2026-12-04',
      'selected_types',jsonb_build_array('absent'),
      'events',jsonb_build_array(jsonb_build_object(
        'type','absent','date','2026-12-03','period',1,'note','اختبار معزول'
      ))
    ))
  );

  if jsonb_array_length(v_result) <> 1 then
    raise exception 'A monitoring window ending before issue date must be accepted';
  end if;

  if not exists (
    select 1 from public.student_affairs_notice_issues
    where class_name='9/1'
      and student_name='طالب اختبار معزول'
      and issued_on=date '2026-12-04'
      and period_end=date '2026-12-03'
  ) then
    raise exception 'The accepted notice was not persisted with its original monitoring window';
  end if;
end
$allow_earlier_period$;

do $reject_later_period$
declare
  v_rejected boolean := false;
begin
  begin
    perform public.issue_student_affairs_notices(
      jsonb_build_array(jsonb_build_object(
        'class_name','9/1',
        'student_name','طالب اختبار ثانٍ',
        'issued_by_name','مدير اختبار',
        'issued_by_type','admin',
        'delivered',false,
        'threshold',1,
        'period_start','2026-12-01',
        'period_end','2026-12-05',
        'issued_on','2026-12-04',
        'selected_types',jsonb_build_array('absent'),
        'events',jsonb_build_array(jsonb_build_object(
          'type','absent','date','2026-12-03','period',1,'note','اختبار معزول'
        ))
      ))
    );
  exception when raise_exception then
    if sqlerrm = 'Invalid notice item' then
      v_rejected := true;
    else
      raise;
    end if;
  end;

  if not v_rejected then
    raise exception 'A monitoring window ending after issue date must be rejected';
  end if;

  if exists (
    select 1 from public.student_affairs_notice_issues
    where student_name='طالب اختبار ثانٍ'
  ) then
    raise exception 'An invalid notice must not be persisted';
  end if;
end
$reject_later_period$;

do $service_role_only$
begin
  if has_function_privilege('anon','public.issue_student_affairs_notices(jsonb)','EXECUTE')
     or has_function_privilege('authenticated','public.issue_student_affairs_notices(jsonb)','EXECUTE') then
    raise exception 'Notice issuance RPC must remain unavailable to browser roles';
  end if;
  if not has_function_privilege('service_role','public.issue_student_affairs_notices(jsonb)','EXECUTE') then
    raise exception 'Service role must retain notice issuance access';
  end if;
end
$service_role_only$;

rollback;
