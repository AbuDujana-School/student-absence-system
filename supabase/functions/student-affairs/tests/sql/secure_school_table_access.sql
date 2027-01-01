DO $qa_school_access$
DECLARE
  v_table text;
  v_oid oid;
  v_rls boolean;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['teachers','school_settings','duty_reports'] LOOP
    v_oid := to_regclass(format('public.%I', v_table));
    IF v_oid IS NULL THEN RAISE EXCEPTION 'Missing table public.%', v_table; END IF;
    SELECT relrowsecurity INTO v_rls FROM pg_class WHERE oid = v_oid;
    IF v_rls IS DISTINCT FROM true THEN RAISE EXCEPTION 'RLS is disabled on public.%', v_table; END IF;
    IF has_table_privilege('anon',v_oid,'SELECT') OR has_table_privilege('anon',v_oid,'INSERT')
      OR has_table_privilege('anon',v_oid,'UPDATE') OR has_table_privilege('anon',v_oid,'DELETE')
      OR has_table_privilege('anon',v_oid,'TRUNCATE') OR has_table_privilege('anon',v_oid,'REFERENCES')
      OR has_table_privilege('anon',v_oid,'TRIGGER')
      OR has_table_privilege('authenticated',v_oid,'SELECT') OR has_table_privilege('authenticated',v_oid,'INSERT')
      OR has_table_privilege('authenticated',v_oid,'UPDATE') OR has_table_privilege('authenticated',v_oid,'DELETE')
      OR has_table_privilege('authenticated',v_oid,'TRUNCATE') OR has_table_privilege('authenticated',v_oid,'REFERENCES')
      OR has_table_privilege('authenticated',v_oid,'TRIGGER')
      OR EXISTS (
        SELECT 1 FROM pg_class c
        CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r',c.relowner))) acl
        WHERE c.oid=v_oid AND acl.grantee=0
          AND acl.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER')
      ) THEN
      RAISE EXCEPTION 'Browser/PUBLIC privileges remain on public.%',v_table;
    END IF;
    IF NOT has_table_privilege('service_role',v_oid,'SELECT')
      OR NOT has_table_privilege('service_role',v_oid,'INSERT')
      OR NOT has_table_privilege('service_role',v_oid,'UPDATE')
      OR NOT has_table_privilege('service_role',v_oid,'DELETE') THEN
      RAISE EXCEPTION 'service_role lacks a required privilege on public.%',v_table;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=v_table) THEN
      RAISE EXCEPTION 'A policy remains on public.%',v_table;
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM public.teachers WHERE name='qa-security-preservation'
    AND pin_hash=repeat('a',64) AND pin_salt=repeat('b',32)) THEN
    RAISE EXCEPTION 'Teacher credential fixture changed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.school_settings WHERE key='admin_pin'
    AND value=jsonb_build_object('hash',repeat('c',64),'salt',repeat('d',32))) THEN
    RAISE EXCEPTION 'Administrator PIN fixture changed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.duty_reports WHERE id='qa-security-preservation'
    AND reported_by='QA Reporter' AND status='pending') THEN
    RAISE EXCEPTION 'Duty report fixture changed';
  END IF;

  IF has_function_privilege('anon','public.admin_rotate_general_admin_pin(text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.admin_rotate_general_admin_pin(text,text)','EXECUTE')
    OR has_function_privilege('anon','public.app_rotate_own_teacher_pin(text,text,text)','EXECUTE')
    OR has_function_privilege('authenticated','public.app_rotate_own_teacher_pin(text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Browser roles can execute a PIN rotation function';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) acl
    WHERE p.oid IN (
      'public.admin_rotate_general_admin_pin(text,text)'::regprocedure,
      'public.app_rotate_own_teacher_pin(text,text,text)'::regprocedure
    ) AND acl.grantee=0 AND acl.privilege_type='EXECUTE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC can execute a PIN rotation function';
  END IF;
  IF NOT has_function_privilege('service_role','public.admin_rotate_general_admin_pin(text,text)','EXECUTE')
    OR NOT has_function_privilege('service_role','public.app_rotate_own_teacher_pin(text,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role cannot execute the PIN rotation functions';
  END IF;
END $qa_school_access$;

-- pg_net must remain available to trusted server-side roles only.
DO $qa_pg_net$
DECLARE
  v_queue oid := to_regclass('net.http_request_queue');
  v_sequence oid := to_regclass('net.http_request_queue_id_seq');
  v_http_post oid := to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)');
BEGIN
  IF to_regnamespace('net') IS NOT NULL THEN
    IF has_schema_privilege('anon','net','USAGE')
      OR has_schema_privilege('authenticated','net','USAGE') THEN
      RAISE EXCEPTION 'Browser roles can use the pg_net schema';
    END IF;
    IF v_queue IS NULL OR v_sequence IS NULL OR v_http_post IS NULL THEN
      RAISE EXCEPTION 'Synthetic pg_net fixture is incomplete';
    END IF;
    IF has_table_privilege('anon',v_queue,'SELECT')
      OR has_table_privilege('anon',v_queue,'INSERT')
      OR has_table_privilege('anon',v_queue,'UPDATE')
      OR has_table_privilege('anon',v_queue,'DELETE')
      OR has_table_privilege('authenticated',v_queue,'SELECT')
      OR has_table_privilege('authenticated',v_queue,'INSERT')
      OR has_table_privilege('authenticated',v_queue,'UPDATE')
      OR has_table_privilege('authenticated',v_queue,'DELETE')
      OR has_sequence_privilege('anon',v_sequence,'USAGE')
      OR has_sequence_privilege('authenticated',v_sequence,'USAGE')
      OR has_function_privilege('anon',v_http_post,'EXECUTE')
      OR has_function_privilege('authenticated',v_http_post,'EXECUTE') THEN
      RAISE EXCEPTION 'Browser roles retained pg_net queue or HTTP privileges';
    END IF;
    IF NOT has_schema_privilege('postgres','net','USAGE')
      OR NOT has_schema_privilege('service_role','net','USAGE')
      OR NOT has_table_privilege('postgres',v_queue,'INSERT')
      OR NOT has_table_privilege('service_role',v_queue,'INSERT')
      OR NOT has_sequence_privilege('postgres',v_sequence,'USAGE')
      OR NOT has_sequence_privilege('service_role',v_sequence,'USAGE')
      OR NOT has_function_privilege('postgres',v_http_post,'EXECUTE')
      OR NOT has_function_privilege('service_role',v_http_post,'EXECUTE') THEN
      RAISE EXCEPTION 'Trusted server roles lost pg_net privileges';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='supabase_functions_admin') THEN
      IF NOT has_schema_privilege('supabase_functions_admin','net','USAGE')
        OR NOT has_table_privilege('supabase_functions_admin',v_queue,'SELECT')
        OR NOT has_sequence_privilege('supabase_functions_admin',v_sequence,'USAGE')
        OR NOT has_function_privilege('supabase_functions_admin',v_http_post,'EXECUTE') THEN
        RAISE EXCEPTION 'Supabase Functions admin lost its existing pg_net capabilities';
      END IF;
    END IF;
  END IF;
END $qa_pg_net$;

-- Existing public sequences must not be controlled by browser roles.
DO $qa_public_sequences$
DECLARE
  v_sequence record;
BEGIN
  FOR v_sequence IN
    SELECT c.oid, c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='S'
  LOOP
    IF has_sequence_privilege('anon',v_sequence.oid,'USAGE')
      OR has_sequence_privilege('anon',v_sequence.oid,'SELECT')
      OR has_sequence_privilege('anon',v_sequence.oid,'UPDATE')
      OR has_sequence_privilege('authenticated',v_sequence.oid,'USAGE')
      OR has_sequence_privilege('authenticated',v_sequence.oid,'SELECT')
      OR has_sequence_privilege('authenticated',v_sequence.oid,'UPDATE') THEN
      RAISE EXCEPTION 'Browser role retains privileges on public sequence %',v_sequence.relname;
    END IF;
    IF NOT has_sequence_privilege('service_role',v_sequence.oid,'USAGE')
      OR NOT has_sequence_privilege('service_role',v_sequence.oid,'SELECT')
      OR NOT has_sequence_privilege('service_role',v_sequence.oid,'UPDATE') THEN
      RAISE EXCEPTION 'service_role lost privileges on public sequence %',v_sequence.relname;
    END IF;
  END LOOP;
END $qa_public_sequences$;

-- The public class directory remains readable, but browser roles must not
-- retain PostgreSQL 17 MAINTAIN privileges.
DO $qa_classes_maintain$
BEGIN
  IF current_setting('server_version_num')::integer >= 170000
     AND to_regclass('public.classes') IS NOT NULL THEN
    IF has_table_privilege('anon','public.classes','MAINTAIN')
      OR has_table_privilege('authenticated','public.classes','MAINTAIN')
      OR NOT has_table_privilege('anon','public.classes','SELECT')
      OR NOT has_table_privilege('authenticated','public.classes','SELECT') THEN
      RAISE EXCEPTION 'public.classes browser privileges are not least-privilege';
    END IF;
  END IF;
END $qa_classes_maintain$;

-- Snapshot row counts before the only permitted credential updates.
CREATE TEMP TABLE _qa_school_table_baseline AS
SELECT
  (SELECT count(*) FROM public.teachers) AS teachers_count,
  (SELECT count(*) FROM public.school_settings) AS settings_count,
  (SELECT count(*) FROM public.duty_reports) AS duty_reports_count;

-- Synthetic digests only: no live bearer token is included.
INSERT INTO public.app_sessions(token_hash,principal_type,principal_name,expires_at) VALUES
  (repeat('1',64),'admin','مدير النظام العام',now()+interval '1 hour'),
  (repeat('2',64),'teacher','Forced Teacher',now()+interval '1 hour'),
  (repeat('3',64),'teacher','qa-security-preservation',now()+interval '1 hour');
INSERT INTO public.student_affairs_sessions(token_hash,principal_type,principal_name,expires_at) VALUES
  (repeat('4',64),'admin','مدير النظام العام',now()+interval '1 hour'),
  (repeat('5',64),'teacher','Forced Teacher',now()+interval '1 hour'),
  (repeat('6',64),'teacher','qa-security-preservation',now()+interval '1 hour');

SET ROLE service_role;
SELECT public.admin_rotate_general_admin_pin(repeat('e',64),repeat('f',32));
RESET ROLE;

DO $$
DECLARE
  v_value jsonb;
  v_target integer;
  v_other integer;
BEGIN
  SELECT value INTO v_value FROM public.school_settings WHERE key='admin_pin';
  IF v_value<>jsonb_build_object('hash',repeat('e',64),'salt',repeat('f',32)) THEN
    RAISE EXCEPTION 'Admin PIN verifier did not change';
  END IF;
  SELECT count(*) INTO v_target FROM public.app_sessions WHERE principal_type='admin' AND principal_name='مدير النظام العام';
  SELECT count(*) INTO v_other FROM public.app_sessions WHERE principal_name<>'مدير النظام العام';
  IF v_target<>0 OR v_other<>2 THEN RAISE EXCEPTION 'Wrong app sessions revoked by admin PIN rotation'; END IF;
  SELECT count(*) INTO v_target FROM public.student_affairs_sessions WHERE principal_type='admin' AND principal_name='مدير النظام العام';
  SELECT count(*) INTO v_other FROM public.student_affairs_sessions WHERE principal_name<>'مدير النظام العام';
  IF v_target<>0 OR v_other<>2 THEN RAISE EXCEPTION 'Wrong Student Affairs sessions revoked by admin PIN rotation'; END IF;
  IF (SELECT count(*) FROM public.teachers) <> (SELECT teachers_count FROM _qa_school_table_baseline)
    OR (SELECT count(*) FROM public.school_settings) <> (SELECT settings_count FROM _qa_school_table_baseline)
    OR (SELECT count(*) FROM public.duty_reports) <> (SELECT duty_reports_count FROM _qa_school_table_baseline) THEN
    RAISE EXCEPTION 'Admin PIN rotation changed school row counts';
  END IF;
END $$;

SET ROLE service_role;
SELECT public.app_rotate_own_teacher_pin('Forced Teacher',repeat('a',64),repeat('b',32));
RESET ROLE;

DO $$
DECLARE
  v_hash text; v_salt text; v_flag boolean; v_permissions jsonb;
  v_target integer; v_other integer;
BEGIN
  SELECT pin_hash,pin_salt,must_change_pin,permissions
    INTO v_hash,v_salt,v_flag,v_permissions FROM public.teachers
   WHERE name='Forced Teacher' AND role='teacher';
  IF v_hash<>repeat('a',64) OR v_salt<>repeat('b',32)
    OR v_flag IS DISTINCT FROM false OR v_permissions ? 'mustChangePin' THEN
    RAISE EXCEPTION 'Forced teacher PIN fields were not safely updated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.teachers WHERE name='qa-security-preservation'
    AND pin_hash=repeat('a',64) AND pin_salt=repeat('b',32)) THEN
    RAISE EXCEPTION 'Another teacher credential was changed';
  END IF;
  SELECT count(*) INTO v_target FROM public.app_sessions WHERE principal_type='teacher' AND principal_name='Forced Teacher';
  SELECT count(*) INTO v_other FROM public.app_sessions WHERE principal_name NOT IN ('Forced Teacher','مدير النظام العام');
  IF v_target<>0 OR v_other<>1 THEN RAISE EXCEPTION 'Wrong app sessions revoked by teacher PIN rotation'; END IF;
  SELECT count(*) INTO v_target FROM public.student_affairs_sessions WHERE principal_type='teacher' AND principal_name='Forced Teacher';
  SELECT count(*) INTO v_other FROM public.student_affairs_sessions WHERE principal_name NOT IN ('Forced Teacher','مدير النظام العام');
  IF v_target<>0 OR v_other<>1 THEN RAISE EXCEPTION 'Wrong Student Affairs sessions revoked by teacher PIN rotation'; END IF;
  IF (SELECT count(*) FROM public.teachers) <> (SELECT teachers_count FROM _qa_school_table_baseline)
    OR (SELECT count(*) FROM public.school_settings) <> (SELECT settings_count FROM _qa_school_table_baseline)
    OR (SELECT count(*) FROM public.duty_reports) <> (SELECT duty_reports_count FROM _qa_school_table_baseline) THEN
    RAISE EXCEPTION 'Teacher PIN rotation changed school row counts';
  END IF;
END $$;

SELECT t.table_name,
  has_table_privilege('anon',format('public.%I',t.table_name),'SELECT') AS anon_select,
  has_table_privilege('authenticated',format('public.%I',t.table_name),'SELECT') AS authenticated_select,
  has_table_privilege('service_role',format('public.%I',t.table_name),'SELECT') AS service_role_select
FROM unnest(ARRAY['teachers','school_settings','duty_reports']) AS t(table_name)
ORDER BY t.table_name;

-- Verify the migration also closes default grants for future objects created
-- by the migration owner, not just the three existing school tables.
CREATE TABLE public.qa_future_public_table (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  note text
);
CREATE SEQUENCE public.qa_future_public_sequence;
CREATE FUNCTION public.qa_future_public_function()
RETURNS integer
LANGUAGE sql
AS $function$ SELECT 1 $function$;

DO $$
DECLARE
  v_table oid := 'public.qa_future_public_table'::regclass;
  v_sequence oid := 'public.qa_future_public_sequence'::regclass;
  v_function oid := 'public.qa_future_public_function()'::regprocedure;
BEGIN
  IF has_table_privilege('anon',v_table,'SELECT')
    OR has_table_privilege('anon',v_table,'INSERT')
    OR has_table_privilege('anon',v_table,'UPDATE')
    OR has_table_privilege('anon',v_table,'DELETE')
    OR has_table_privilege('anon',v_table,'TRUNCATE')
    OR has_table_privilege('anon',v_table,'REFERENCES')
    OR has_table_privilege('anon',v_table,'TRIGGER')
    OR has_table_privilege('authenticated',v_table,'SELECT')
    OR has_table_privilege('authenticated',v_table,'INSERT')
    OR has_table_privilege('authenticated',v_table,'UPDATE')
    OR has_table_privilege('authenticated',v_table,'DELETE')
    OR has_table_privilege('authenticated',v_table,'TRUNCATE')
    OR has_table_privilege('authenticated',v_table,'REFERENCES')
    OR has_table_privilege('authenticated',v_table,'TRIGGER') THEN
    RAISE EXCEPTION 'New public table inherited browser-role privileges';
  END IF;
  IF has_sequence_privilege('anon',v_sequence,'USAGE')
    OR has_sequence_privilege('anon',v_sequence,'SELECT')
    OR has_sequence_privilege('authenticated',v_sequence,'USAGE')
    OR has_sequence_privilege('authenticated',v_sequence,'SELECT')
    OR has_sequence_privilege('anon',v_sequence,'UPDATE')
    OR has_sequence_privilege('authenticated',v_sequence,'UPDATE') THEN
    RAISE EXCEPTION 'New public sequence inherited browser-role privileges';
  END IF;
  IF has_function_privilege('anon',v_function,'EXECUTE')
    OR has_function_privilege('authenticated',v_function,'EXECUTE')
    OR EXISTS (
      SELECT 1 FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) acl
      WHERE p.oid=v_function AND acl.grantee=0 AND acl.privilege_type='EXECUTE'
    ) THEN
    RAISE EXCEPTION 'New public function inherited browser/PUBLIC EXECUTE';
  END IF;
  IF NOT has_table_privilege('service_role',v_table,'SELECT')
    OR NOT has_table_privilege('service_role',v_table,'INSERT')
    OR NOT has_table_privilege('service_role',v_table,'UPDATE')
    OR NOT has_table_privilege('service_role',v_table,'DELETE')
    OR NOT has_sequence_privilege('service_role',v_sequence,'USAGE')
    OR NOT has_sequence_privilege('service_role',v_sequence,'SELECT')
    OR NOT has_sequence_privilege('service_role',v_sequence,'UPDATE')
    OR NOT has_function_privilege('service_role',v_function,'EXECUTE') THEN
    RAISE EXCEPTION 'service_role lost an expected default privilege on a future object';
  END IF;
END $$;
