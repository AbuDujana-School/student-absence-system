import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(
  new URL("../supabase/operations/teacher-lesson-notifications-cron.sql", import.meta.url),
  "utf8",
);

test("cron setup checks extensions and Vault secrets before touching the named job", () => {
  const preflight = sql.indexOf("do $preflight$");
  const schedule = sql.indexOf("do $schedule$");
  assert.ok(preflight >= 0, "preflight block is required");
  assert.ok(schedule > preflight, "preflight must run before scheduling");
  assert.doesNotMatch(sql, /cron\.unschedule/i);
  assert.match(sql, /cron\.alter_job\(v_job_id, schedule := v_schedule, command := v_command\)/);
  assert.doesNotMatch(sql, /active\s*:=/i);
  assert.doesNotMatch(sql, /security definer|create (?:or replace )?trigger/i);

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
  assert.match(sql, /\* \* \* \* \*/, "dispatcher cadence should remain once per minute");
  assert.match(sql, /timeout_milliseconds := 55000/);
});

test("Muscat Sunday-to-Thursday guard runs before settings, Vault reads, and HTTP dispatch", () => {
  const jobStart = sql.indexOf("$job$");
  const command = sql.slice(jobStart);
  const dayGuard = command.toLowerCase().indexOf("when extract(dow");
  const settingsGuard = command.toLowerCase().indexOf("when not exists");
  const post = command.toLowerCase().indexOf("then net.http_post");
  const vaultRead = command.toLowerCase().indexOf("from vault.decrypted_secrets");

  assert.ok(jobStart >= 0, "the named dispatcher job must be scheduled");
  assert.ok(dayGuard >= 0, "the workday gate must be the outer CASE");
  assert.ok(settingsGuard > dayGuard, "the existing enabled-setting lookup must be nested after the workday gate");
  assert.ok(post > settingsGuard, "the HTTP dispatcher must remain inside both guards");
  assert.ok(vaultRead > post, "Vault lookups must occur only inside the permitted HTTP-dispatch branch");
  assert.match(command, /extract\(dow from \(clock_timestamp\(\) at time zone 'Asia\/Muscat'\)\)::integer between 0 and 4/i,
    "PostgreSQL DOW 0..4 must represent Sunday through Thursday in Muscat time");
  assert.match(command, /else null\s+end\s+else null\s+end as request_id/i,
    "both a weekend and an explicitly disabled setting must return without issuing a request");

  const workdays = new Set(["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"]);
  const weekdayInMuscat = (instant) => new Intl.DateTimeFormat("ar-OM", {
    timeZone: "Asia/Muscat",
    weekday: "long",
  }).format(new Date(instant));
  const samples = [
    ["2026-12-31T19:59:00Z", true, "Thursday 23:59 in Muscat"],
    ["2026-12-31T20:01:00Z", false, "Friday 00:01 in Muscat"],
    ["2027-01-02T08:00:00Z", false, "Saturday 12:00 in Muscat"],
    ["2026-12-26T20:01:00Z", true, "Sunday 00:01 in Muscat"],
  ];
  for (const [instant, expected, label] of samples) {
    assert.equal(workdays.has(weekdayInMuscat(instant)), expected, label);
  }
});

test("disabled global setting still prevents the scheduled Edge Function HTTP request", () => {
  const jobStart = sql.indexOf("$job$");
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

test("UTC Friday can be omitted without losing a single Muscat school-day minute", () => {
  assert.match(sql, /current_setting\('cron\.timezone', true\) in \('GMT', 'UTC', 'Etc\/UTC'\)/);
  assert.match(sql, /then '\* \* \* \* 0-4,6'\s+else '\* \* \* \* \*'/);
  const formatter = new Intl.DateTimeFormat("en-GB", {timeZone:"Asia/Muscat", weekday:"short"});
  const weekStart = Date.parse("2026-12-27T00:00:00Z");
  let baseline=0, scheduled=0, eligible=0, retained=0;
  for (let i=0;i<7*24*60;i++) {
    const instant=new Date(weekStart+i*60000);
    const localWorkday=!["Fri","Sat"].includes(formatter.format(instant));
    const scheduledUtc=instant.getUTCDay()!==5;
    baseline++;
    if(scheduledUtc) scheduled++;
    if(localWorkday) eligible++;
    if(localWorkday&&scheduledUtc) retained++;
  }
  assert.equal(baseline,10080);
  assert.equal(scheduled,8640);
  assert.equal(eligible,7200);
  assert.equal(retained,eligible);
  console.log("Synthetic weekly scheduler starts:",baseline,"->",scheduled,"; retained school-day minutes:",retained);
});


test("cron setup serializes with notification setting changes and reconciles after scheduling", () => {
  const begin = sql.indexOf("BEGIN;");
  const tableLock = sql.indexOf("LOCK TABLE public.school_settings IN SHARE ROW EXCLUSIVE MODE", begin);
  const lock = sql.indexOf("pg_advisory_xact_lock", begin);
  const preflight = sql.indexOf("do $preflight$");
  const schedule = sql.indexOf("do $schedule$");
  const activation = sql.indexOf("private.reconcile_teacher_lesson_notification_cron_activation()");
  const commit = sql.lastIndexOf("COMMIT;");
  assert.ok(begin >= 0 && tableLock > begin && lock > tableLock && preflight > lock,
    "the setup transaction must lock school_settings before the shared advisory lock and preflight");
  assert.ok(schedule > preflight && activation > schedule && commit > activation,
    "the optional activation state must be reconciled after scheduling and before commit");
  assert.match(sql, /private\.teacher_lesson_notification_cron_activation/,
    "cron setup and the setting trigger must use the same advisory lock identity");
});


const activationSql = await readFile(
  new URL("../supabase/operations/teacher-lesson-notifications-cron-activation.sql", import.meta.url),
  "utf8",
);
const rollbackSql = await readFile(
  new URL("../supabase/operations/teacher-lesson-notifications-cron-activation-rollback.sql", import.meta.url),
  "utf8",
);

test("Supabase cron control uses cron.alter_job without row-locking the platform-owned cron.job catalog", () => {
  for (const [name, source] of [
    ["cron setup", sql],
    ["activation controller", activationSql],
    ["activation rollback", rollbackSql],
  ]) {
    assert.doesNotMatch(
      source,
      /from\s+cron\.job\b[^;]*\bfor\s+update\b/i,
      name + " must not request row-level UPDATE locks on Supabase's platform-owned cron.job",
    );
  }
});
