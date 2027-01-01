import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const index = await readFile(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const migration = await readFile(new URL("../supabase/migrations/20270101090000_prepare_secure_school_write_rpcs.sql", import.meta.url), "utf8");

function actionBlock(action) {
  const marker = 'if (body?.action === "' + action + '")';
  const start = index.indexOf(marker);
  assert.ok(start >= 0, "Missing action: " + action);
  const rest = index.slice(start + marker.length);
  const next = /\n\s*if \(body(?:\?\.|\.)action === ["']/.exec(rest);
  return rest.slice(0, next ? next.index : rest.length);
}

test("administrator PIN snapshot restoration is insert-only and cannot overwrite a concurrent verifier", () => {
  const block = actionBlock("admin_pin_sync");
  assert.match(block, /\.insert\(\{\s*key:\s*"admin_pin"/);
  assert.match(block, /saveError\?\.code === "23505"/);
  assert.doesNotMatch(block, /\.upsert\(/);
});

test("both administrator PIN rotation paths send the verified prior verifier to the atomic RPC", () => {
  for (const action of ["admin_rotate_pin", "admin_force_rotate_pin"]) {
    const block = actionBlock(action);
    assert.match(block, /p_expected_hash:\s*record\.hash/);
    assert.match(block, /p_expected_salt:\s*record\.salt/);
    assert.match(block, /rotateError\?\.code === "40001"/);
  }
  assert.equal((index.match(/p_expected_hash:\s*record\.hash/g) || []).length, 2);
});

test("voluntary teacher PIN changes use the exact verifier whose current PIN was checked", () => {
  const block = actionBlock("teacher_change_own_pin");
  assert.match(block, /p_expected_hash:\s*teacher\.pin_hash/);
  assert.match(block, /p_expected_salt:\s*teacher\.pin_salt/);
  assert.match(block, /p_require_must_change:\s*false/);
  assert.match(block, /rotateError\?\.code === "40001"/);
});

test("forced teacher PIN change re-reads the pending state and requests an atomic pending-state guard", () => {
  const block = actionBlock("teacher_rotate_own_pin");
  assert.match(block, /select\("pin_hash,pin_salt,must_change_pin,permissions"\)/);
  assert.match(block, /currentTeacher\.must_change_pin !== true/);
  assert.match(block, /currentTeacher\.permissions\?\.mustChangePin !== true/);
  assert.match(block, /p_expected_hash:\s*currentTeacher\.pin_hash/);
  assert.match(block, /p_expected_salt:\s*currentTeacher\.pin_salt/);
  assert.match(block, /p_require_must_change:\s*true/);
  assert.match(block, /rotateError\?\.code === "40001"/);
});

test("administrator PIN SQL RPC uses one compare-and-swap update against the prior stored hash and salt", () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.admin_rotate_general_admin_pin\(\s*p_expected_hash text,\s*p_expected_salt text,\s*p_hash text,\s*p_salt text\s*\)/i);
  assert.match(migration, /UPDATE public\.school_settings[\s\S]*WHERE key = 'admin_pin'[\s\S]*value\s*->>\s*'hash'\s*=\s*p_expected_hash[\s\S]*value\s*->>\s*'salt'\s*=\s*p_expected_salt/i);
  assert.match(migration, /RAISE EXCEPTION 'Administrator PIN verifier changed during rotation'[\s\S]*ERRCODE = '40001'/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.admin_rotate_general_admin_pin\(text, text, text, text\)[\s\S]*FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.admin_rotate_general_admin_pin\(text, text, text, text\)[\s\S]*TO service_role/i);
});

test("teacher PIN SQL RPC uses compare-and-swap plus a server-side pending-state condition", () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.app_rotate_own_teacher_pin\(\s*p_principal_name text,\s*p_expected_hash text,\s*p_expected_salt text,\s*p_hash text,\s*p_salt text,\s*p_require_must_change boolean\s*\)/i);
  assert.match(migration, /UPDATE public\.teachers[\s\S]*WHERE name = p_principal_name[\s\S]*AND role = 'teacher'[\s\S]*AND pin_hash = p_expected_hash[\s\S]*AND pin_salt = p_expected_salt/i);
  assert.match(migration, /NOT p_require_must_change[\s\S]*COALESCE\(must_change_pin, false\) = true[\s\S]*COALESCE\(permissions ->> 'mustChangePin', 'false'\) = 'true'/i);
  assert.match(migration, /RAISE EXCEPTION 'Teacher PIN verifier or pending state changed during rotation'[\s\S]*ERRCODE = '40001'/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.app_rotate_own_teacher_pin\(text, text, text, text, text, boolean\)[\s\S]*FROM PUBLIC, anon, authenticated/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.app_rotate_own_teacher_pin\(text, text, text, text, text, boolean\)[\s\S]*TO service_role/i);
});

test("session revocation is limited to the administrator or teacher principal being rotated", () => {
  assert.match(migration, /DELETE FROM public\.app_sessions[\s\S]*principal_type = 'admin'[\s\S]*principal_name = 'مدير النظام العام'/);
  assert.match(migration, /DELETE FROM public\.student_affairs_sessions[\s\S]*principal_type = 'admin'[\s\S]*principal_name = 'مدير النظام العام'/);
  assert.match(migration, /DELETE FROM public\.app_sessions[\s\S]*principal_type = 'teacher'[\s\S]*principal_name = p_principal_name/);
  assert.match(migration, /DELETE FROM public\.student_affairs_sessions[\s\S]*principal_type = 'teacher'[\s\S]*principal_name = p_principal_name/);
  assert.doesNotMatch(migration, /DELETE\s+FROM\s+public\.(students|attendance|behaviors|duty_reports|classes)\b/i);
});
