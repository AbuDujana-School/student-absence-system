import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../supabase/operations/teacher-lesson-notifications-cron-idle-control.sql", import.meta.url), "utf8");
const docs = await readFile(new URL("../docs/TEACHER_LESSON_NOTIFICATION_IDLE_CONTROL.md", import.meta.url), "utf8");

test("idle control is an explicit owner-only, snapshot-bound transaction", () => {
  assert.match(sql, /BEGIN ISOLATION LEVEL SERIALIZABLE;/);
  assert.match(sql, /v_expected_owner IS DISTINCT FROM current_user/);
  assert.match(sql, /v_expected_database IS DISTINCT FROM current_database\(\)/);
  assert.match(sql, /INTO STRICT v_before/);
  for (const field of ["jobid", "username", "database", "schedule", "command_md5", "active"]) {
    assert.ok(sql.includes("v_before." + field + " IS DISTINCT FROM"));
    assert.ok(sql.includes("v_after." + field + " IS DISTINCT FROM"));
  }
  assert.match(sql, /PAUSE_DISABLED_NOTIFICATIONS/);
  assert.match(sql, /RESUME_APPROVED_PAUSE/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.doesNotMatch(sql, /FOR UPDATE|SECURITY DEFINER|CREATE\s+(?:OR REPLACE\s+)?(?:FUNCTION|TRIGGER)|\bGRANT\b/i);
});

test("only active is mutated; no SQL changes to data, settings, grants, job identity or secrets", () => {
  assert.equal((sql.match(/cron\.alter_job\(/g) || []).length, 1);
  assert.match(sql, /cron\.alter_job\(v_before\.jobid, active := v_target_active\)/);
  const executable = sql.split("\n").filter(line => !line.trimStart().startsWith("--")).join("\n");
  assert.doesNotMatch(executable, /cron\.(?:schedule|unschedule)\(|\b(?:INSERT INTO|UPDATE|DELETE FROM|TRUNCATE|DROP)\b|vault\.|decrypted_secret/i);
  assert.equal((sql.match(/SELECT value->'enabled' INTO STRICT v_enabled/g) || []).length, 2);
  assert.match(sql, /v_enabled IS DISTINCT FROM 'false'::jsonb/);
  assert.ok(sql.indexOf("IF v_enabled IS DISTINCT FROM") < sql.indexOf("PERFORM cron.alter_job"));
  assert.ok(sql.indexOf("INTO STRICT v_after") < sql.indexOf("COMMIT;"));
});

test("paused workflow is operational and never silently re-enables on an untrusted setting", () => {
  assert.ok(docs.includes("قبل تفعيل الإشعارات"));
  assert.ok(docs.includes("لا يعيد تفعيل المجدول تلقائيًا"));
  assert.ok(docs.includes("الموافقة"));
  assert.ok(docs.includes("95%"));
});
