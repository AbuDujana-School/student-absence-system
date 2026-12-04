-- Regression assertions for the authenticated school-table gateway lockdown.
-- Run after 20261204070000_secure_public_school_table_access.sql in an isolated database.
begin;

do $test$
declare
  v_table text;
  v_role text;
  v_privilege text;
  v_table_ref text;
begin
  foreach v_table in array array[
    'classes',
    'students',
    'teachers',
    'attendance',
    'behaviors',
    'school_settings',
    'duty_reports'
  ] loop
    v_table_ref := format('public.%I', v_table);

    if not exists (
      select 1
      from pg_class c
      join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname=v_table and c.relrowsecurity
    ) then
      raise exception 'Row level security is not enabled for %', v_table_ref;
    end if;

    foreach v_role in array array['anon','authenticated'] loop
      foreach v_privilege in array array[
        'SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'
      ] loop
        if has_table_privilege(v_role, v_table_ref, v_privilege) then
          raise exception 'Browser role % still has % on %', v_role, v_privilege, v_table_ref;
        end if;
      end loop;
    end loop;

    foreach v_privilege in array array[
      'SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'
    ] loop
      if not has_table_privilege('service_role', v_table_ref, v_privilege) then
        raise exception 'service_role lost % on %', v_privilege, v_table_ref;
      end if;
    end loop;

    if exists (
      select 1 from pg_policies
      where schemaname='public' and tablename=v_table
        and roles && array['public','anon','authenticated']::name[]
    ) then
      raise exception 'A browser-facing RLS policy remains on %', v_table_ref;
    end if;
  end loop;

  if not has_function_privilege('anon', 'public.get_app_sync_manifest()', 'EXECUTE') then
    raise exception 'Metadata-only sync manifest execution was unexpectedly removed from anon';
  end if;
  if not has_function_privilege('authenticated', 'public.get_app_sync_manifest()', 'EXECUTE') then
    raise exception 'Metadata-only sync manifest execution was unexpectedly removed from authenticated';
  end if;

  if not exists (select 1 from public.classes where name='10/1') then
    raise exception 'Existing class row was lost during access lockdown';
  end if;
  if not exists (select 1 from public.students where class_name='10/1' and student_name='gateway-lockdown-test-student') then
    raise exception 'Existing student row was lost during access lockdown';
  end if;
  if not exists (select 1 from public.teachers where name='gateway-lockdown-test-teacher') then
    raise exception 'Existing teacher row was lost during access lockdown';
  end if;
  if not exists (select 1 from public.attendance where record_key='gateway-lockdown-test-attendance') then
    raise exception 'Existing attendance row was lost during access lockdown';
  end if;
  if not exists (select 1 from public.behaviors where record_key='gateway-lockdown-test-behavior') then
    raise exception 'Existing behavior row was lost during access lockdown';
  end if;
  if not exists (select 1 from public.school_settings where key='duty_module') then
    raise exception 'Existing school setting was lost during access lockdown';
  end if;
  if not exists (select 1 from public.duty_reports where id='gateway-lockdown-test-duty-report') then
    raise exception 'Existing duty report was lost during access lockdown';
  end if;

  if to_regclass('public.teachers_id_seq') is not null then
    if has_sequence_privilege('anon','public.teachers_id_seq','USAGE') or
       has_sequence_privilege('anon','public.teachers_id_seq','SELECT') or
       has_sequence_privilege('authenticated','public.teachers_id_seq','USAGE') or
       has_sequence_privilege('authenticated','public.teachers_id_seq','SELECT') then
      raise exception 'A browser role still has access to the teacher identity sequence';
    end if;
    if not has_sequence_privilege('service_role','public.teachers_id_seq','USAGE') or
       not has_sequence_privilege('service_role','public.teachers_id_seq','SELECT') then
      raise exception 'service_role lost teacher identity sequence access';
    end if;
  end if;
end;
$test$;

rollback;
