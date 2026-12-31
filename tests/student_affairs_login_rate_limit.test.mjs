import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");

function section(start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing section: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing section boundary: ${end}`);
  return source.slice(from, to);
}

test("failed PIN attempts are recorded through the atomic service-only database function", () => {
  const failed = section("async function failedLogin(key: string)", "async function clearFailedLogin(key: string)");
  assert.match(failed, /db\.rpc\("student_affairs_record_login_failure"/);
  assert.match(failed, /p_client_key:\s*key/);
  assert.match(failed, /if \(error\) throw error/);
  assert.doesNotMatch(failed, /\.select\(|\.upsert\(/);
});

test("rate-limit checks are read-only and no longer race a window-reset upsert", () => {
  const check = section("async function rateLimit(req: Request)", "async function failedLogin(key: string)");
  assert.match(check, /\.select\("blocked_until"\)/);
  assert.match(check, /\.maybeSingle\(\)/);
  assert.match(check, /blocked:/);
  assert.doesNotMatch(check, /\.upsert\(|\.insert\(|\.update\(/);
});

test("successful authentication still clears only the attempt-counter row", () => {
  const clear = section("async function clearFailedLogin(key: string)", "type Principal");
  assert.match(clear, /student_affairs_login_attempts/);
  assert.match(clear, /\.delete\(\)/);
  assert.doesNotMatch(clear, /students|attendance|behaviors|teachers|school_settings/);
});

test("the six-failure threshold and fifteen-minute response remain unchanged", () => {
  assert.match(source, /if \(rate\.blocked\) return reply\(429, \{ error: "محاولات كثيرة\. حاول بعد 15 دقيقة\." \}\)/);
  assert.match(source, /if \(!principal\) \{ await failedLogin\(rate\.key\); return reply\(401/);
});
