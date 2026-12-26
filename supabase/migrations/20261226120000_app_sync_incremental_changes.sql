-- Private row-level change feed for safe incremental school-data synchronization.
-- The existing table revision triggers remain authoritative for deciding whether
-- a dataset changed. This feed carries only row identity and old/new scope metadata.

CREATE TABLE IF NOT EXISTS private.app_sync_changes (
  change_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name text NOT NULL CHECK (table_name IN ('students','attendance','behaviors')),
  operation text NOT NULL CHECK (operation IN ('INSERT','UPDATE','DELETE')),
  row_id bigint NOT NULL,
  old_record_key text,
  new_record_key text,
  old_class_name text,
  new_class_name text,
  old_student_name text,
  new_student_name text,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS app_sync_changes_table_cursor_idx
  ON private.app_sync_changes (table_name, change_id);

ALTER TABLE private.app_sync_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.app_sync_changes FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS private.app_sync_scope_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE private.app_sync_scope_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.app_sync_scope_state FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO private.app_sync_scope_state(singleton, revision)
VALUES (true, 1)
ON CONFLICT (singleton) DO NOTHING;

-- Serialize the start of tracked writes. The transaction-level lock is held until
-- commit, so a later change_id cannot become visible before an earlier one.
CREATE TABLE IF NOT EXISTS private.app_sync_change_retention (
  table_name text PRIMARY KEY CHECK (table_name IN ('students','attendance','behaviors')),
  purged_through_id bigint NOT NULL DEFAULT 0 CHECK (purged_through_id >= 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE private.app_sync_change_retention ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.app_sync_change_retention FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO private.app_sync_change_retention(table_name)
VALUES ('students'), ('attendance'), ('behaviors')
ON CONFLICT (table_name) DO NOTHING;

CREATE OR REPLACE FUNCTION private.lock_app_sync_change_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, private
AS $function$
DECLARE
  v_lock_key bigint;
BEGIN
  -- Preserve commit-ordered cursors independently per tracked table. Attendance
  -- writes must not queue behind behavior or roster writes.
  v_lock_key := CASE TG_TABLE_NAME
    WHEN 'students' THEN 731904127
    WHEN 'attendance' THEN 731904128
    WHEN 'behaviors' THEN 731904129
    ELSE NULL
  END;
  IF v_lock_key IS NULL THEN
    RAISE EXCEPTION 'Unsupported app sync change-order table %', TG_TABLE_NAME;
  END IF;
  PERFORM pg_advisory_xact_lock(v_lock_key);
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.lock_app_sync_change_order() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS app_sync_change_order_students ON public.students;
CREATE TRIGGER app_sync_change_order_students
BEFORE INSERT OR UPDATE OR DELETE ON public.students
FOR EACH STATEMENT EXECUTE FUNCTION private.lock_app_sync_change_order();

DROP TRIGGER IF EXISTS app_sync_change_order_attendance ON public.attendance;
CREATE TRIGGER app_sync_change_order_attendance
BEFORE INSERT OR UPDATE OR DELETE ON public.attendance
FOR EACH STATEMENT EXECUTE FUNCTION private.lock_app_sync_change_order();

DROP TRIGGER IF EXISTS app_sync_change_order_behaviors ON public.behaviors;
CREATE TRIGGER app_sync_change_order_behaviors
BEFORE INSERT OR UPDATE OR DELETE ON public.behaviors
FOR EACH STATEMENT EXECUTE FUNCTION private.lock_app_sync_change_order();

CREATE OR REPLACE FUNCTION private.log_app_sync_row_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, private
AS $function$
DECLARE
  v_old jsonb;
  v_new jsonb;
  v_row_id bigint;
  v_old_key text;
  v_new_key text;
  v_old_class text;
  v_new_class text;
  v_old_student text;
  v_new_student text;
BEGIN
  IF TG_OP <> 'INSERT' THEN v_old := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN v_new := to_jsonb(NEW); END IF;

  v_row_id := COALESCE(
    NULLIF(v_new->>'id', '')::bigint,
    NULLIF(v_old->>'id', '')::bigint
  );

  IF v_row_id IS NULL THEN
    RAISE EXCEPTION 'App sync change row has no stable id for table %', TG_TABLE_NAME;
  END IF;

  v_old_class := v_old->>'class_name';
  v_new_class := v_new->>'class_name';

  IF TG_TABLE_NAME = 'students' THEN
    v_old_student := v_old->>'student_name';
    v_new_student := v_new->>'student_name';

    IF TG_OP = 'UPDATE'
      AND v_old_class IS NOT DISTINCT FROM v_new_class
      AND v_old_student IS NOT DISTINCT FROM v_new_student THEN
      RETURN NULL;
    END IF;
  ELSE
    v_old_key := v_old->>'record_key';
    v_new_key := v_new->>'record_key';

    IF TG_OP = 'UPDATE'
      AND v_old_class IS NOT DISTINCT FROM v_new_class
      AND v_old_key IS NOT DISTINCT FROM v_new_key
      AND v_old->'records' IS NOT DISTINCT FROM v_new->'records'
      AND v_old->>'date_str' IS NOT DISTINCT FROM v_new->>'date_str'
      AND v_old->>'period' IS NOT DISTINCT FROM v_new->>'period'
      AND v_old->>'teacher_name' IS NOT DISTINCT FROM v_new->>'teacher_name' THEN
      RETURN NULL;
    END IF;
  END IF;

  INSERT INTO private.app_sync_changes (
    table_name, operation, row_id,
    old_record_key, new_record_key,
    old_class_name, new_class_name,
    old_student_name, new_student_name
  ) VALUES (
    TG_TABLE_NAME, TG_OP, v_row_id,
    v_old_key, v_new_key,
    v_old_class, v_new_class,
    v_old_student, v_new_student
  );

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.log_app_sync_row_change() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS app_sync_log_students ON public.students;
CREATE TRIGGER app_sync_log_students
AFTER INSERT OR UPDATE OR DELETE ON public.students
FOR EACH ROW EXECUTE FUNCTION private.log_app_sync_row_change();

DROP TRIGGER IF EXISTS app_sync_log_attendance ON public.attendance;
CREATE TRIGGER app_sync_log_attendance
AFTER INSERT OR UPDATE OR DELETE ON public.attendance
FOR EACH ROW EXECUTE FUNCTION private.log_app_sync_row_change();

DROP TRIGGER IF EXISTS app_sync_log_behaviors ON public.behaviors;
CREATE TRIGGER app_sync_log_behaviors
AFTER INSERT OR UPDATE OR DELETE ON public.behaviors
FOR EACH ROW EXECUTE FUNCTION private.log_app_sync_row_change();

CREATE OR REPLACE FUNCTION private.bump_app_sync_scope_revision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, private
AS $function$
BEGIN
  INSERT INTO private.app_sync_scope_state AS current_scope (singleton, revision, updated_at)
  VALUES (true, 2, clock_timestamp())
  ON CONFLICT (singleton) DO UPDATE
    SET revision = current_scope.revision + 1,
        updated_at = EXCLUDED.updated_at;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.bump_app_sync_scope_revision() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS app_sync_scope_classes ON public.classes;
CREATE TRIGGER app_sync_scope_classes
AFTER INSERT OR UPDATE OR DELETE ON public.classes
FOR EACH STATEMENT EXECUTE FUNCTION private.bump_app_sync_scope_revision();

DROP TRIGGER IF EXISTS app_sync_scope_student_affairs_permissions ON public.student_affairs_permissions;
CREATE TRIGGER app_sync_scope_student_affairs_permissions
AFTER INSERT OR UPDATE OR DELETE ON public.student_affairs_permissions
FOR EACH STATEMENT EXECUTE FUNCTION private.bump_app_sync_scope_revision();

DROP TRIGGER IF EXISTS app_sync_scope_teachers_insert_delete ON public.teachers;
CREATE TRIGGER app_sync_scope_teachers_insert_delete
AFTER INSERT OR DELETE ON public.teachers
FOR EACH STATEMENT EXECUTE FUNCTION private.bump_app_sync_scope_revision();

DROP TRIGGER IF EXISTS app_sync_scope_teachers_permissions_update ON public.teachers;
CREATE TRIGGER app_sync_scope_teachers_permissions_update
AFTER UPDATE ON public.teachers
FOR EACH ROW
WHEN (OLD.name IS DISTINCT FROM NEW.name
  OR OLD.role IS DISTINCT FROM NEW.role
  OR OLD.permissions IS DISTINCT FROM NEW.permissions)
EXECUTE FUNCTION private.bump_app_sync_scope_revision();

DROP TRIGGER IF EXISTS app_sync_scope_timetable_version_insert ON public.timetable_weekly_versions;
CREATE TRIGGER app_sync_scope_timetable_version_insert
AFTER INSERT ON public.timetable_weekly_versions
FOR EACH ROW
WHEN (NEW.status = 'active')
EXECUTE FUNCTION private.bump_app_sync_scope_revision();

DROP TRIGGER IF EXISTS app_sync_scope_timetable_version_delete ON public.timetable_weekly_versions;
CREATE TRIGGER app_sync_scope_timetable_version_delete
AFTER DELETE ON public.timetable_weekly_versions
FOR EACH ROW
WHEN (OLD.status = 'active')
EXECUTE FUNCTION private.bump_app_sync_scope_revision();

DROP TRIGGER IF EXISTS app_sync_scope_timetable_version_status ON public.timetable_weekly_versions;
CREATE TRIGGER app_sync_scope_timetable_version_status
AFTER UPDATE ON public.timetable_weekly_versions
FOR EACH ROW
WHEN (
  OLD.status IS DISTINCT FROM NEW.status
  AND (OLD.status = 'active' OR NEW.status = 'active')
)
EXECUTE FUNCTION private.bump_app_sync_scope_revision();

DROP TRIGGER IF EXISTS app_sync_scope_student_affairs_setting_insert ON public.school_settings;
CREATE TRIGGER app_sync_scope_student_affairs_setting_insert
AFTER INSERT ON public.school_settings
FOR EACH ROW
WHEN (NEW.key = 'admin_student_affairs_access')
EXECUTE FUNCTION private.bump_app_sync_scope_revision();

DROP TRIGGER IF EXISTS app_sync_scope_student_affairs_setting_delete ON public.school_settings;
CREATE TRIGGER app_sync_scope_student_affairs_setting_delete
AFTER DELETE ON public.school_settings
FOR EACH ROW
WHEN (OLD.key = 'admin_student_affairs_access')
EXECUTE FUNCTION private.bump_app_sync_scope_revision();

DROP TRIGGER IF EXISTS app_sync_scope_student_affairs_setting_update ON public.school_settings;
CREATE TRIGGER app_sync_scope_student_affairs_setting_update
AFTER UPDATE ON public.school_settings
FOR EACH ROW
WHEN (
  OLD.key IS DISTINCT FROM NEW.key
  OR OLD.key = 'admin_student_affairs_access'
  OR NEW.key = 'admin_student_affairs_access'
)
EXECUTE FUNCTION private.bump_app_sync_scope_revision();

CREATE OR REPLACE FUNCTION public.get_app_sync_scope_revision()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, private
AS $function$
  SELECT revision::text
  FROM private.app_sync_scope_state
  WHERE singleton = true;
$function$;

REVOKE ALL ON FUNCTION public.get_app_sync_scope_revision() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_app_sync_scope_revision() TO service_role;

CREATE OR REPLACE FUNCTION public.get_app_sync_change_page(
  p_table_name text,
  p_after_id bigint,
  p_through_id bigint,
  p_limit integer,
  p_allowed_classes text[]
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, private
AS $function$
DECLARE
  v_next_cursor bigint;
  v_has_more boolean;
  v_changes jsonb;
  v_purged_through bigint := 0;
BEGIN
  IF p_table_name IS NULL OR p_table_name NOT IN ('students', 'attendance', 'behaviors')
    OR p_after_id IS NULL OR p_after_id < 0
    OR p_through_id IS NULL OR p_through_id < 0
    OR p_limit IS NULL OR p_limit < 1 OR p_limit > 500
    OR p_allowed_classes IS NULL THEN
    RAISE EXCEPTION 'Invalid app sync change-page request';
  END IF;

  SELECT purged_through_id INTO v_purged_through
  FROM private.app_sync_change_retention
  WHERE table_name = p_table_name;

  IF p_after_id < COALESCE(v_purged_through, 0) THEN
    RETURN jsonb_build_object(
      'reset_required', true,
      'purged_through_id', COALESCE(v_purged_through, 0)::text,
      'next_cursor', p_after_id::text,
      'has_more', false,
      'changes', '[]'::jsonb
    );
  END IF;

  IF p_after_id >= p_through_id THEN
    RETURN jsonb_build_object(
      'next_cursor', p_after_id::text,
      'has_more', false,
      'changes', '[]'::jsonb
    );
  END IF;

  WITH scanned AS MATERIALIZED (
    SELECT
      change_id, operation, row_id,
      old_record_key, new_record_key,
      old_class_name, new_class_name,
      old_student_name, new_student_name
    FROM private.app_sync_changes
    WHERE table_name = p_table_name
      AND change_id > p_after_id
      AND change_id <= p_through_id
    ORDER BY change_id
    LIMIT p_limit
  ),
  visible AS (
    SELECT * FROM scanned
    WHERE old_class_name = ANY(p_allowed_classes)
       OR new_class_name = ANY(p_allowed_classes)
  )
  SELECT
    COALESCE((SELECT max(change_id) FROM scanned), p_after_id),
    COALESCE((SELECT max(change_id) FROM scanned), p_after_id) < p_through_id,
    COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'change_id', change_id::text,
        'operation', operation,
        'row_id', row_id::text,
        'old_record_key', old_record_key,
        'new_record_key', new_record_key,
        'old_class_name', old_class_name,
        'new_class_name', new_class_name,
        'old_student_name', old_student_name,
        'new_student_name', new_student_name
      ) ORDER BY change_id)
      FROM visible
    ), '[]'::jsonb)
  INTO v_next_cursor, v_has_more, v_changes;

  RETURN jsonb_build_object(
    'next_cursor', v_next_cursor::text,
    'has_more', v_has_more,
    'changes', v_changes
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_app_sync_change_page(text, bigint, bigint, integer, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_app_sync_change_page(text, bigint, bigint, integer, text[]) TO service_role;

-- The public manifest remains SECURITY INVOKER as established by the earlier
-- hardening migration. A narrowly scoped SECURITY DEFINER helper exposes only
-- opaque cursor/revision metadata; it never returns change rows or school data.
-- Retain only a 90-day window of change metadata. Purging advances a per-table
-- high-water cursor; older clients are forced to full sync and cannot skip rows.
CREATE OR REPLACE FUNCTION private.prune_app_sync_changes()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, private
AS $function$
DECLARE
  v_table text;
  v_lock_key bigint;
  v_cutoff timestamptz := clock_timestamp() - interval '90 days';
  v_first_recent_id bigint;
  v_max_id bigint;
  v_purge_through bigint;
  v_deleted bigint := 0;
  v_table_deleted bigint;
  v_result jsonb := '{}'::jsonb;
BEGIN
  FOR v_table IN SELECT unnest(ARRAY['students','attendance','behaviors']::text[])
  LOOP
    v_lock_key := CASE v_table
      WHEN 'students' THEN 731904127
      WHEN 'attendance' THEN 731904128
      WHEN 'behaviors' THEN 731904129
    END;
    PERFORM pg_advisory_xact_lock(v_lock_key);

    SELECT min(change_id) FILTER (WHERE changed_at >= v_cutoff),
           max(change_id)
      INTO v_first_recent_id, v_max_id
    FROM private.app_sync_changes
    WHERE table_name = v_table;

    -- Purge only a contiguous prefix. This remains safe if wall-clock time
    -- moves backwards and a later sequence value has an older timestamp.
    v_purge_through := CASE
      WHEN v_first_recent_id IS NOT NULL THEN v_first_recent_id - 1
      ELSE COALESCE(v_max_id, 0)
    END;

    SELECT GREATEST(v_purge_through, purged_through_id)
      INTO v_purge_through
    FROM private.app_sync_change_retention
    WHERE table_name = v_table
    FOR UPDATE;

    DELETE FROM private.app_sync_changes
    WHERE table_name = v_table
      AND change_id <= v_purge_through;

    GET DIAGNOSTICS v_table_deleted = ROW_COUNT;
    v_deleted := v_deleted + v_table_deleted;

    UPDATE private.app_sync_change_retention
    SET purged_through_id = v_purge_through,
        updated_at = clock_timestamp()
    WHERE table_name = v_table;

    v_result := v_result || jsonb_build_object(
      v_table,
      jsonb_build_object(
        'purged_through_id', v_purge_through::text,
        'deleted_rows', v_table_deleted
      )
    );
  END LOOP;

  RETURN jsonb_build_object(
    'retention_days', 90,
    'deleted_rows', v_deleted,
    'tables', v_result
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.prune_app_sync_changes() FROM PUBLIC, anon, authenticated, service_role;

DO $cron$
DECLARE
  v_job_id bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND to_regclass('cron.job') IS NOT NULL THEN
    FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname = 'app-sync-change-retention-daily'
    LOOP
      PERFORM cron.unschedule(v_job_id);
    END LOOP;
    PERFORM cron.schedule(
      'app-sync-change-retention-daily',
      '15 0 * * *',
      'SELECT private.prune_app_sync_changes();'
    );
  END IF;
END;
$cron$;

CREATE OR REPLACE FUNCTION public.get_app_sync_metadata()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, private
AS $function$
  SELECT jsonb_build_object(
    'scope_revision',
    COALESCE((SELECT revision::text FROM private.app_sync_scope_state WHERE singleton = true), '1'),
    'change_cursors',
    jsonb_build_object(
      'students', GREATEST(
        COALESCE((SELECT max(change_id) FROM private.app_sync_changes WHERE table_name = 'students'), 0),
        COALESCE((SELECT purged_through_id FROM private.app_sync_change_retention WHERE table_name = 'students'), 0)
      )::text,
      'attendance', GREATEST(
        COALESCE((SELECT max(change_id) FROM private.app_sync_changes WHERE table_name = 'attendance'), 0),
        COALESCE((SELECT purged_through_id FROM private.app_sync_change_retention WHERE table_name = 'attendance'), 0)
      )::text,
      'behaviors', GREATEST(
        COALESCE((SELECT max(change_id) FROM private.app_sync_changes WHERE table_name = 'behaviors'), 0),
        COALESCE((SELECT purged_through_id FROM private.app_sync_change_retention WHERE table_name = 'behaviors'), 0)
      )::text
    )
  );
$function$;

REVOKE ALL ON FUNCTION public.get_app_sync_metadata() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_app_sync_metadata() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_app_sync_manifest()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, private
AS $function$
  SELECT
    COALESCE((
      SELECT jsonb_object_agg(table_name, revision ORDER BY table_name)
      FROM private.app_sync_revisions
    ), '{}'::jsonb)
    || jsonb_build_object('__sync', public.get_app_sync_metadata());
$function$;

REVOKE ALL ON FUNCTION public.get_app_sync_manifest() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_app_sync_manifest() TO anon, authenticated, service_role;
