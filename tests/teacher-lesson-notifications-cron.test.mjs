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

test("disabled global setting prevents the scheduled Edge Function HTTP request", () => {
  const jobStart = sql.indexOf("select cron.schedule");
  const command = sql.slice(jobStart);
  const guard = command.toLowerCase().indexOf("when not exists");
  const post = command.toLowerCase().indexOf("then net.http_post");

  assert.ok(jobStart >= 0, "the named dispatcher job must be scheduled");
  assert.ok(guard >= 0 && post > guard, "the database setting guard must run before net.http_post");
  assert.ok(command.includes("from public.school_settings"),
    "the guard must read the existing school notification setting");
  assert.ok(command.includes("key = 'teacher_lesson_notifications'"));
  assert.ok(command.includes("value->>'enabled' = 'false'"),
    "only an explicit disabled flag should skip the dispatcher, matching the Edge Function behavior");
  assert.ok(command.toLowerCase().includes("else null"),
    "the disabled branch must not issue a replacement HTTP request");
});


test("cron skips Friday and Saturday using Asia/Muscat before checking settings or invoking Edge", () => {
  const jobStart = sql.indexOf("select cron.schedule");
  const command = sql.slice(jobStart).toLowerCase();
  const weekdayGuard = command.indexOf(
    "when extract(isodow from (now() at time zone 'asia/muscat')) not in (5, 6)",
  );
  const notificationSettingGuard = command.indexOf("when not exists");
  const edgePost = command.indexOf("then net.http_post");

  assert.ok(jobStart >= 0, "the named dispatcher job must be scheduled");
  assert.ok(weekdayGuard >= 0, "the job must use the Oman weekday, not the database timezone");
  assert.ok(notificationSettingGuard > weekdayGuard,
    "the weekend branch must short-circuit before reading school_settings");
  assert.ok(edgePost > notificationSettingGuard,
    "the HTTP request must remain inside both guards");
  assert.ok(command.includes("' * * * * *'") === false && command.includes("'* * * * *'"),
    "one-minute precision must remain unchanged on Sunday through Thursday");
});

test("Muscat weekend boundaries match Friday and Saturday even when UTC date differs", () => {
  const weekday = (iso) => new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Muscat",
    weekday: "short",
  }).format(new Date(iso));

  assert.equal(weekday("2026-12-24T20:00:00Z"), "Fri");
  assert.equal(weekday("2026-12-25T19:59:00Z"), "Fri");
  assert.equal(weekday("2026-12-25T20:00:00Z"), "Sat");
  assert.equal(weekday("2026-12-26T20:00:00Z"), "Sun");
});
