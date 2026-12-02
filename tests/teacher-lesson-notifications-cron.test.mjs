import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(
  new URL("../supabase/operations/teacher-lesson-notifications-cron.sql", import.meta.url),
  "utf8",
);

test("cron setup checks extensions and Vault secrets before touching the named job", () => {
  const preflight = sql.indexOf("do $preflight$");
  const unschedule = sql.indexOf("select cron.unschedule");
  const schedule = sql.indexOf("select cron.schedule");

  assert.ok(preflight >= 0, "preflight block is required");
  assert.ok(unschedule > preflight, "preflight must run before unscheduling");
  assert.ok(schedule > unschedule, "schedule must run after the guarded unschedule");

  assert.match(sql, /to_regnamespace\('cron'\)/, "pg_cron must be checked");
  assert.match(sql, /to_regnamespace\('net'\)/, "pg_net must be checked");
  assert.match(sql, /to_regclass\('vault\.decrypted_secrets'\)/, "Vault must be checked");
  assert.match(sql, /project_url/);
  assert.match(sql, /publishable_key/);
  assert.match(sql, /teacher_lesson_cron_secret/);
  assert.match(sql, /VAPID_PUBLIC_KEY/);
  assert.match(sql, /VAPID_PRIVATE_KEY/);
  assert.match(sql, /VAPID_SUBJECT/);
  assert.match(sql, /length\(btrim\(coalesce\(stored\.decrypted_secret, ''\)\)\) > 0/,
    "empty Vault values must not pass preflight");
  assert.match(sql, /raise exception 'Missing non-empty Vault secrets: %'/,
    "missing requirements must stop cron setup");
});

test("cron setup manages only its own every-minute dispatcher job", () => {
  const jobName = "teacher-lesson-notifications-every-minute";
  assert.match(sql, new RegExp(jobName));
  assert.match(sql, /where jobname = 'teacher-lesson-notifications-every-minute'/);
  assert.match(sql, /'\* \* \* \* \*'/, "dispatcher cadence should remain once per minute");
  assert.match(sql, /timeout_milliseconds := 55000/);
});
