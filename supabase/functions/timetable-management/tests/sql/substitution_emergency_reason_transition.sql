-- Verify emergency compensation follows saved reason and absence-group corrections.
-- All fixtures and ledger events are rolled back at the end.
begin;

do $test$
declare
  v_version_id uuid;
  v_version_number integer;
  v_one_id uuid;
  v_two_id uuid;
  v_cancel_id uuid;
  v_net numeric(10,2);
  v_prefix text;
begin
  select coalesce(max(version),0)+3000 into v_version_number
  from public.timetable_weekly_versions;

  insert into public.timetable_weekly_versions(
    version,status,expected_teacher_count,period_count,created_by
  ) values (
    v_version_number,'draft',5,7,'emergency-transition-test'
  ) returning id into v_version_id;

  if not exists (
    select 1 from pg_trigger
    where tgrelid='public.timetable_assignments'::regclass
      and tgname='timetable_substitution_emergency_compensation_sync'
      and not tgisinternal
  ) then
    raise exception 'Emergency compensation reason-transition trigger is missing';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgrelid='public.timetable_assignments'::regclass
      and tgname='timetable_substitution_emergency_compensation_lock_insert'
      and not tgisinternal
      and (tgtype & 2)=2 and (tgtype & 4)=4
  ) or not exists (
    select 1 from pg_trigger
    where tgrelid='public.timetable_assignments'::regclass
      and tgname='timetable_substitution_emergency_compensation_lock_update'
      and not tgisinternal
      and (tgtype & 2)=2 and (tgtype & 16)=16
  ) then
    raise exception 'Emergency compensation must acquire its group lock before inserts and updates';
  end if;

  if not has_function_privilege('service_role','public.lock_timetable_emergency_compensation_groups()','EXECUTE')
    or not has_function_privilege('service_role','public.sync_timetable_emergency_compensation_after_update()','EXECUTE') then
    raise exception 'service_role is missing execution rights for emergency compensation trigger functions';
  end if;
  if has_function_privilege('anon','public.lock_timetable_emergency_compensation_groups()','EXECUTE')
    or has_function_privilege('authenticated','public.lock_timetable_emergency_compensation_groups()','EXECUTE')
    or has_function_privilege('anon','public.sync_timetable_emergency_compensation_after_update()','EXECUTE')
    or has_function_privilege('authenticated','public.sync_timetable_emergency_compensation_after_update()','EXECUTE') then
    raise exception 'Emergency compensation trigger functions must not be directly executable by client roles';
  end if;
  if not (
    select p.prosecdef
    from pg_proc p
    where p.oid='public.lock_timetable_emergency_compensation_groups()'::regprocedure
  ) or not (
    select p.prosecdef
    from pg_proc p
    where p.oid='public.sync_timetable_emergency_compensation_after_update()'::regprocedure
  ) then
    raise exception 'Emergency compensation triggers must run as security-definer functions';
  end if;

  -- Two lessons for one absent teacher/day receive one shared +2.00 bonus.
  insert into public.timetable_assignments(
    version_id,teacher_name,assignment_type,weekday,period,assignment_date,
    absent_teacher_name,absence_reason,status,created_by
  ) values (
    v_version_id,'__emergency_cover_one__','substitution','الأحد',1,date '2026-11-29',
    '__emergency_absent_shared__','طارئة','assigned','emergency-transition-test'
  ) returning id into v_one_id;

  insert into public.timetable_assignments(
    version_id,teacher_name,assignment_type,weekday,period,assignment_date,
    absent_teacher_name,absence_reason,status,created_by
  ) values (
    v_version_id,'__emergency_cover_two__','substitution','الأحد',2,date '2026-11-29',
    '__emergency_absent_shared__','طارئة','assigned','emergency-transition-test'
  ) returning id into v_two_id;

  v_prefix:='absence-emergency:__emergency_absent_shared__:2026-11-29:';
  select coalesce(sum(points_delta),0) into v_net
  from public.timetable_substitution_points_ledger
  where teacher_name='__emergency_absent_shared__'
    and left(event_key,length(v_prefix))=v_prefix;
  if v_net<>2.00 then
    raise exception 'Shared emergency bonus must equal 2.00, got %',v_net;
  end if;

  -- Removing one emergency reason must retain the shared bonus for the other.
  update public.timetable_assignments
  set absence_reason='مرضية'
  where id=v_one_id;
  select coalesce(sum(points_delta),0) into v_net
  from public.timetable_substitution_points_ledger
  where teacher_name='__emergency_absent_shared__'
    and left(event_key,length(v_prefix))=v_prefix;
  if v_net<>2.00 then
    raise exception 'Bonus must remain while another emergency lesson exists, got %',v_net;
  end if;

  -- Removing the final emergency reason reverses the remaining +2.00 exactly.
  update public.timetable_assignments
  set absence_reason='موعد مستشفى'
  where id=v_two_id;
  select coalesce(sum(points_delta),0) into v_net
  from public.timetable_substitution_points_ledger
  where teacher_name='__emergency_absent_shared__'
    and left(event_key,length(v_prefix))=v_prefix;
  if v_net<>0.00 then
    raise exception 'Bonus must reverse after the final emergency reason is removed, got %',v_net;
  end if;

  -- Restoring the emergency reason awards +2.00 again, without deleting history.
  update public.timetable_assignments
  set absence_reason='طارئة'
  where id=v_one_id;
  select coalesce(sum(points_delta),0) into v_net
  from public.timetable_substitution_points_ledger
  where teacher_name='__emergency_absent_shared__'
    and left(event_key,length(v_prefix))=v_prefix;
  if v_net<>2.00 then
    raise exception 'Restoring an emergency reason must restore exactly +2.00, got %',v_net;
  end if;

  -- Changing the absent teacher moves the bonus from the old group to the new.
  update public.timetable_assignments
  set absent_teacher_name='__emergency_absent_reassigned__'
  where id=v_one_id;

  select coalesce(sum(points_delta),0) into v_net
  from public.timetable_substitution_points_ledger
  where teacher_name='__emergency_absent_shared__'
    and left(event_key,length(v_prefix))=v_prefix;
  if v_net<>0.00 then
    raise exception 'Old absent-teacher group must be fully reversed, got %',v_net;
  end if;

  v_prefix:='absence-emergency:__emergency_absent_reassigned__:2026-11-29:';
  select coalesce(sum(points_delta),0) into v_net
  from public.timetable_substitution_points_ledger
  where teacher_name='__emergency_absent_reassigned__'
    and left(event_key,length(v_prefix))=v_prefix;
  if v_net<>2.00 then
    raise exception 'New absent-teacher group must receive exactly +2.00, got %',v_net;
  end if;

  -- Changing the date moves the bonus again and leaves the old date at zero.
  update public.timetable_assignments
  set assignment_date=date '2026-11-30', weekday='الاثنين'
  where id=v_one_id;

  v_prefix:='absence-emergency:__emergency_absent_reassigned__:2026-11-29:';
  select coalesce(sum(points_delta),0) into v_net
  from public.timetable_substitution_points_ledger
  where teacher_name='__emergency_absent_reassigned__'
    and left(event_key,length(v_prefix))=v_prefix;
  if v_net<>0.00 then
    raise exception 'Old date group must be fully reversed, got %',v_net;
  end if;

  v_prefix:='absence-emergency:__emergency_absent_reassigned__:2026-11-30:';
  select coalesce(sum(points_delta),0) into v_net
  from public.timetable_substitution_points_ledger
  where teacher_name='__emergency_absent_reassigned__'
    and left(event_key,length(v_prefix))=v_prefix;
  if v_net<>2.00 then
    raise exception 'New date group must receive exactly +2.00, got %',v_net;
  end if;

  -- Status-only cancellation still follows the original explicit reversal policy.
  insert into public.timetable_assignments(
    version_id,teacher_name,assignment_type,weekday,period,assignment_date,
    absent_teacher_name,absence_reason,status,created_by
  ) values (
    v_version_id,'__emergency_cover_cancel__','substitution','الأحد',3,date '2026-12-03',
    '__emergency_absent_cancel__','طارئة','assigned','emergency-transition-test'
  ) returning id into v_cancel_id;

  perform set_config('app.force_substitution_points_reversal','true',true);
  update public.timetable_assignments set status='cancelled' where id=v_cancel_id;
  perform set_config('app.force_substitution_points_reversal','false',true);

  v_prefix:='absence-emergency:__emergency_absent_cancel__:2026-12-03:';
  select coalesce(sum(points_delta),0) into v_net
  from public.timetable_substitution_points_ledger
  where teacher_name='__emergency_absent_cancel__'
    and left(event_key,length(v_prefix))=v_prefix;
  if v_net<>0.00 then
    raise exception 'Status-only cancellation must keep the existing forced-reversal behavior, got %',v_net;
  end if;
end;
$test$;

rollback;
