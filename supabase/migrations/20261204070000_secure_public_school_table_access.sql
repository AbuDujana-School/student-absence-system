-- Close direct browser access to core school tables.
-- All application reads/writes now run through the app-session authenticated
-- Student Affairs data gateway. This migration changes grants/policies only;
-- it does not update, delete, or migrate any school row.
begin;

do $migration$
declare
  v_table text;
  v_policy record;
  v_sequence text;
begin
  for v_table in
    select unnest(array[
      'classes',
      'students',
      'teachers',
      'attendance',
      'behaviors',
      'school_settings',
      'duty_reports'
    ])
  loop
    if to_regclass(format('public.%I', v_table)) is null then
      raise exception 'Required school table public.% is missing; access lockdown aborted.', v_table;
    end if;

    execute format('alter table public.%I enable row level security', v_table);
    execute format(
      'revoke all privileges on table public.%I from public, anon, authenticated',
      v_table
    );
  end loop;

  -- Remove any prior browser-facing policies, including permissive policies
  -- whose names differ between environments. service_role bypasses RLS.
  for v_policy in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = any(array[
        'classes',
        'students',
        'teachers',
        'attendance',
        'behaviors',
        'school_settings',
        'duty_reports'
      ])
      and roles && array['public', 'anon', 'authenticated']::name[]
  loop
    execute format(
      'drop policy if exists %I on %I.%I',
      v_policy.policyname,
      v_policy.schemaname,
      v_policy.tablename
    );
  end loop;

  -- Preserve identity/serial inserts for service-role teacher and roster writes.
  for v_sequence in
    select distinct pg_get_serial_sequence(
      format('%I.%I', table_schema, table_name),
      column_name
    )
    from information_schema.columns
    where table_schema = 'public'
      and table_name = any(array[
        'classes',
        'students',
        'teachers',
        'attendance',
        'behaviors',
        'school_settings',
        'duty_reports'
      ])
      and column_default like 'nextval(%'
  loop
    if v_sequence is not null then
      execute format('revoke all privileges on sequence %s from public, anon, authenticated', v_sequence);
      execute format('grant usage, select on sequence %s to service_role', v_sequence);
    end if;
  end loop;
end;
$migration$;

-- Preserve server-side access used by authenticated Edge Functions.
grant usage on schema public to service_role;
grant all privileges on table
  public.classes,
  public.students,
  public.teachers,
  public.attendance,
  public.behaviors,
  public.school_settings,
  public.duty_reports
to service_role;

commit;
