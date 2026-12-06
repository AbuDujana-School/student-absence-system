-- Acquire the same absence-group lock before any ledger trigger runs.
-- The legacy points trigger handles INSERT and status UPDATE events; locking
-- before the row operation makes its read/credit/reversal sequence serializable
-- with reason corrections made by the AFTER UPDATE synchronizer below.
create or replace function public.lock_timetable_emergency_compensation_groups()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_old_prefix text;
  v_new_prefix text;
  v_first_lock text;
  v_second_lock text;
begin
  if TG_OP='INSERT' then
    if NEW.assignment_type='substitution'
      and NEW.status in ('assigned','confirmed','completed')
      and nullif(btrim(coalesce(NEW.absent_teacher_name,'')),'') is not null
      and NEW.assignment_date is not null
      and coalesce(NEW.absence_reason,'') ilike '%طارئ%' then
      v_new_prefix:='absence-emergency:'||NEW.absent_teacher_name||':'||NEW.assignment_date::text||':';
      perform pg_advisory_xact_lock(hashtext('timetable-emergency:'||v_new_prefix)::bigint);
    end if;
    return NEW;
  end if;

  if TG_OP='UPDATE'
    and OLD.assignment_type='substitution'
    and NEW.assignment_type='substitution' then
    if OLD.status in ('assigned','confirmed','completed')
      and nullif(btrim(coalesce(OLD.absent_teacher_name,'')),'') is not null
      and OLD.assignment_date is not null
      and coalesce(OLD.absence_reason,'') ilike '%طارئ%' then
      v_old_prefix:='absence-emergency:'||OLD.absent_teacher_name||':'||OLD.assignment_date::text||':';
    end if;

    if NEW.status in ('assigned','confirmed','completed')
      and nullif(btrim(coalesce(NEW.absent_teacher_name,'')),'') is not null
      and NEW.assignment_date is not null
      and coalesce(NEW.absence_reason,'') ilike '%طارئ%' then
      v_new_prefix:='absence-emergency:'||NEW.absent_teacher_name||':'||NEW.assignment_date::text||':';
    end if;

    if v_old_prefix is not null and v_new_prefix is not null then
      if v_old_prefix <= v_new_prefix then
        v_first_lock:=v_old_prefix; v_second_lock:=v_new_prefix;
      else
        v_first_lock:=v_new_prefix; v_second_lock:=v_old_prefix;
      end if;
    else
      v_first_lock:=coalesce(v_old_prefix,v_new_prefix);
    end if;

    if v_first_lock is not null then
      perform pg_advisory_xact_lock(hashtext('timetable-emergency:'||v_first_lock)::bigint);
    end if;
    if v_second_lock is not null and v_second_lock<>v_first_lock then
      perform pg_advisory_xact_lock(hashtext('timetable-emergency:'||v_second_lock)::bigint);
    end if;
  end if;

  return NEW;
end;
$function$;

revoke all on function public.lock_timetable_emergency_compensation_groups() from public,anon,authenticated;
grant execute on function public.lock_timetable_emergency_compensation_groups() to service_role;

drop trigger if exists timetable_substitution_emergency_compensation_lock_insert
  on public.timetable_assignments;
create trigger timetable_substitution_emergency_compensation_lock_insert
before insert on public.timetable_assignments
for each row
execute function public.lock_timetable_emergency_compensation_groups();

drop trigger if exists timetable_substitution_emergency_compensation_lock_update
  on public.timetable_assignments;
create trigger timetable_substitution_emergency_compensation_lock_update
before update of absence_reason, absent_teacher_name, assignment_date, status
on public.timetable_assignments
for each row
execute function public.lock_timetable_emergency_compensation_groups();

-- Reconcile the once-per-absent-teacher/day emergency compensation whenever
-- the saved absence reason or the identity/date of that absence is corrected.
-- This is additive: existing ledger history and assignment rows are retained.

create or replace function public.sync_timetable_emergency_compensation_after_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_old_prefix text;
  v_new_prefix text;
  v_old_remaining integer := 0;
  v_net numeric(10,2) := 0;
  v_first_lock text;
  v_second_lock text;
begin
  if TG_OP <> 'UPDATE'
    or OLD.assignment_type <> 'substitution'
    or NEW.assignment_type <> 'substitution' then
    return NEW;
  end if;

  -- A cancellation is governed by the existing 14-hour / forced-reversal
  -- policy in record_timetable_substitution_points(). Do not bypass it here.
  if OLD.status in ('assigned','confirmed','completed')
    and NEW.status = 'cancelled' then
    return NEW;
  end if;

  if OLD.absence_reason is not distinct from NEW.absence_reason
    and OLD.absent_teacher_name is not distinct from NEW.absent_teacher_name
    and OLD.assignment_date is not distinct from NEW.assignment_date then
    return NEW;
  end if;

  if OLD.status in ('assigned','confirmed','completed')
    and nullif(btrim(coalesce(OLD.absent_teacher_name,'')),'') is not null
    and OLD.assignment_date is not null
    and coalesce(OLD.absence_reason,'') ilike '%طارئ%' then
    v_old_prefix := 'absence-emergency:'||OLD.absent_teacher_name||':'||OLD.assignment_date::text||':';
  end if;

  if NEW.status in ('assigned','confirmed','completed')
    and nullif(btrim(coalesce(NEW.absent_teacher_name,'')),'') is not null
    and NEW.assignment_date is not null
    and coalesce(NEW.absence_reason,'') ilike '%طارئ%' then
    v_new_prefix := 'absence-emergency:'||NEW.absent_teacher_name||':'||NEW.assignment_date::text||':';
  end if;

  if v_old_prefix is null and v_new_prefix is null then
    return NEW;
  end if;

  -- Serialize transitions for both affected absence groups in a stable order.
  -- This prevents concurrent reason corrections from awarding/reversing twice.
  if v_old_prefix is not null and v_new_prefix is not null then
    if v_old_prefix <= v_new_prefix then
      v_first_lock := v_old_prefix;
      v_second_lock := v_new_prefix;
    else
      v_first_lock := v_new_prefix;
      v_second_lock := v_old_prefix;
    end if;
  else
    v_first_lock := coalesce(v_old_prefix,v_new_prefix);
  end if;

  perform pg_advisory_xact_lock(hashtext('timetable-emergency:'||v_first_lock)::bigint);
  if v_second_lock is not null and v_second_lock <> v_first_lock then
    perform pg_advisory_xact_lock(hashtext('timetable-emergency:'||v_second_lock)::bigint);
  end if;

  -- If the old group no longer qualifies, reverse its remaining bonus only
  -- after the last active emergency assignment has left that group.
  if v_old_prefix is not null
    and (v_new_prefix is null or v_new_prefix <> v_old_prefix) then
    select count(*)::integer into v_old_remaining
    from public.timetable_assignments a
    where a.assignment_type='substitution'
      and a.absent_teacher_name=OLD.absent_teacher_name
      and a.assignment_date=OLD.assignment_date
      and coalesce(a.absence_reason,'') ilike '%طارئ%'
      and a.status in ('assigned','confirmed','completed');

    if v_old_remaining=0 then
      select coalesce(sum(l.points_delta),0) into v_net
      from public.timetable_substitution_points_ledger l
      where l.teacher_name=OLD.absent_teacher_name
        and left(l.event_key,length(v_old_prefix))=v_old_prefix;

      if v_net > 0 then
        insert into public.timetable_substitution_points_ledger(
          assignment_id,teacher_name,event_key,event_type,points_delta,
          period,weekday,assignment_date,absent_teacher_name
        ) values (
          OLD.id,OLD.absent_teacher_name,
          v_old_prefix||'reason-reversal:'||gen_random_uuid()::text,
          'coverage_reversal',-v_net,OLD.period,OLD.weekday,
          OLD.assignment_date,OLD.absent_teacher_name
        );
      end if;
    end if;
  end if;

  -- The new emergency group must have exactly +2.00 net compensation:
  -- add a missing amount or trim any legacy/concurrent over-credit.
  if v_new_prefix is not null then
    select coalesce(sum(l.points_delta),0) into v_net
    from public.timetable_substitution_points_ledger l
    where l.teacher_name=NEW.absent_teacher_name
      and left(l.event_key,length(v_new_prefix))=v_new_prefix;

    if v_net <> 2.00 then
      insert into public.timetable_substitution_points_ledger(
        assignment_id,teacher_name,event_key,event_type,points_delta,
        period,weekday,assignment_date,absent_teacher_name
      ) values (
        NEW.id,NEW.absent_teacher_name,
        v_new_prefix||case when v_net < 2.00 then 'sync-credit:' else 'sync-trim:' end||gen_random_uuid()::text,
        case when v_net < 2.00 then 'coverage_credit' else 'coverage_reversal' end,
        round(2.00-v_net,2),NEW.period,NEW.weekday,
        NEW.assignment_date,NEW.absent_teacher_name
      );
    end if;
  end if;

  return NEW;
end;
$function$;

revoke all on function public.sync_timetable_emergency_compensation_after_update() from public,anon,authenticated;
grant execute on function public.sync_timetable_emergency_compensation_after_update() to service_role;

drop trigger if exists timetable_substitution_emergency_compensation_sync
  on public.timetable_assignments;

create trigger timetable_substitution_emergency_compensation_sync
after update of absence_reason, absent_teacher_name, assignment_date
on public.timetable_assignments
for each row
execute function public.sync_timetable_emergency_compensation_after_update();
