-- Remove direct Data API access to school records.
-- All browser reads/writes are routed through the verified app-session Edge Function gateway.
-- This is privilege-only hardening: no school rows, PIN verifiers, permissions, or IDs are changed.
-- Existing service_role grants are intentionally left untouched for the Edge Functions.

begin;

do $migration$
declare
  v_table text;
  v_policy record;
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
    execute format('alter table public.%I enable row level security', v_table);
    execute format(
      'revoke all privileges on table public.%I from public, anon, authenticated',
      v_table
    );
  end loop;

  -- Remove the old broad policies for browser roles. No service_role policy is
  -- needed because the dedicated backend role retains its existing RLS bypass.
  for v_policy in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = any(array[
        'classes','students','teachers','attendance','behaviors','school_settings','duty_reports'
      ])
      and roles && array['public','anon','authenticated']::name[]
  loop
    execute format(
      'drop policy if exists %I on %I.%I',
      v_policy.policyname,
      v_policy.schemaname,
      v_policy.tablename
    );
  end loop;
end;
$migration$;

commit;
