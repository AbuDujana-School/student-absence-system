import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const edge = await readFile(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const secureWrites = await readFile(new URL("../supabase/functions/student-affairs/secure_school_writes.ts", import.meta.url), "utf8");
const pinMigration = await readFile(new URL("../supabase/migrations/20270101090000_prepare_secure_school_write_rpcs.sql", import.meta.url), "utf8");
const lockdownMigration = await readFile(new URL("../supabase/migrations/20270101100000_lock_public_school_credential_tables.sql", import.meta.url), "utf8");

const requiredActions = [
  "admin_pin_sync",
  "admin_rotate_pin",
  "admin_force_rotate_pin",
  "teacher_change_own_pin",
  "teacher_rotate_own_pin",
  "admin_rotate_beneficiary_pin",
  "app_duty_report_write",
];

function actionBlock(source, action) {
  const marker = 'if (body?.action === "' + action + '")';
  const start = source.indexOf(marker);
  assert.ok(start >= 0, "Missing Edge action handler: " + action);
  const remainder = source.slice(start + marker.length);
  const next = /\n\s*if \(body(?:\?\.|\.)action === ["']/.exec(remainder);
  return remainder.slice(0, next ? next.index : remainder.length);
}

function functionBody(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, "Missing source boundaries: " + startMarker);
  return source.slice(start, end);
}

test("all new production frontend actions have matching Student Affairs Edge handlers", () => {
  for (const action of requiredActions) {
    assert.ok(html.includes(action), "Frontend no longer declares " + action + "; review this contract change explicitly.");
    const handler = actionBlock(edge, action);
    assert.match(handler, /try\s*\{/);
    assert.match(handler, /catch\s*\(/);
  }
});

test("administrator PIN synchronization is session-bound, general-admin-only, and refuses overwrite", () => {
  const handler = actionBlock(edge, "admin_pin_sync");
  assert.match(handler, /readAuthorizedAppSession/);
  assert.match(handler, /isGeneralAdminPrincipal/);
  assert.match(handler, /isGeneralAdminPrincipal\(session\.principal\)/);
  assert.match(handler, /\^\[a-f0-9\]\{64\}\$/);
  assert.match(handler, /\^\[a-f0-9\]\{32\}\$/);
  assert.match(handler, /current\?\.hash\s*&&\s*current\?\.salt/);
  assert.match(handler, /return reply\(409/);
  // This compatibility contract intentionally accepts the base implementation
  // and the hardened insert-only implementation in the separate PIN-CAS PR.
  // PR #1254 has the stronger assertion that forbids upsert and handles 23505.
  assert.match(handler, /db\.from\("school_settings"\)/);
  assert.ok(handler.includes(".insert(") || handler.includes(".upsert("),
    "Administrator PIN synchronization must persist only through school_settings.");
});

test("general administrator PIN rotation verifies the current PIN, rate-limits, checks uniqueness, and calls the restricted RPC", () => {
  const handler = actionBlock(edge, "admin_rotate_pin");
  assert.match(handler, /readAuthorizedAppSession/);
  assert.match(handler, /isGeneralAdminPrincipal/);
  assert.match(handler, /validPin\(currentPin\)/);
  assert.match(handler, /rateLimit\(req\)/);
  assert.match(handler, /verifyExistingPin\(currentPin/);
  assert.match(handler, /failedLogin\(rate\.key\)/);
  assert.match(handler, /isAppPinAlreadyAssigned\(newPin\)/);
  assert.match(handler, /admin_rotate_general_admin_pin/);
  assert.match(handler, /sessions_revoked:\s*true/);
});

test("default administrator PIN recovery is limited to a still-active default PIN", () => {
  const handler = actionBlock(edge, "admin_force_rotate_pin");
  assert.match(handler, /readAuthorizedAppSession/);
  assert.match(handler, /isGeneralAdminPrincipal/);
  assert.match(handler, /verifyExistingPin\("1234"/);
  assert.match(handler, /isStillDefault/);
  assert.match(handler, /isAppPinAlreadyAssigned\(newPin\)/);
  assert.match(handler, /admin_rotate_general_admin_pin/);
  assert.match(handler, /sessions_revoked:\s*true/);
});

test("teacher self-service PIN change verifies the teacher's current credential before changing it", () => {
  const handler = actionBlock(edge, "teacher_change_own_pin");
  assert.match(handler, /readAuthorizedAppSession/);
  assert.match(handler, /session\.principal\.type !== "teacher"/);
  assert.match(handler, /rateLimit\(req\)/);
  assert.match(handler, /verifyExistingPin\(currentPin/);
  assert.match(handler, /failedLogin\(rate\.key\)/);
  assert.match(handler, /isAppPinAlreadyAssigned\(newPin\)/);
  assert.match(handler, /app_rotate_own_teacher_pin/);
  assert.match(handler, /sessions_revoked:\s*true/);
});

test("forced teacher PIN rotation requires the authenticated teacher's pending must-change state", () => {
  const handler = actionBlock(edge, "teacher_rotate_own_pin");
  assert.match(handler, /readAuthorizedAppSession/);
  assert.match(handler, /session\.principal\.type !== "teacher"/);
  assert.match(handler, /currentAppPrincipal\("teacher",\s*session\.principal\.name\)/);
  assert.match(handler, /principal\.mustChangePin !== true/);
  assert.match(handler, /isAppPinAlreadyAssigned\(newPin\)/);
  assert.match(handler, /app_rotate_own_teacher_pin/);
  assert.match(handler, /sessions_revoked:\s*true/);
});

test("administrator beneficiary PIN reset preserves delegated-admin boundaries and academic scope", () => {
  const handler = actionBlock(edge, "admin_rotate_beneficiary_pin");
  assert.match(handler, /readAuthorizedAppSession/);
  assert.match(handler, /canManageBeneficiaries/);
  assert.match(handler, /principal\.name/);
  assert.match(handler, /isAppPinAlreadyAssigned\(newPin\)/);
  assert.match(handler, /targetPermissions\.mustChangePin = true/);
  assert.match(handler, /admin_manage_beneficiary_academic_guarded/);
  assert.match(handler, /p_allow_academic_scope_change:\s*false/);
  assert.match(handler, /sessions_revoked:\s*true/);
});

test("duty-report synchronization uses the authenticated, row-scoped validator and never a generic public write", () => {
  const handler = actionBlock(edge, "app_duty_report_write");
  assert.match(handler, /readAuthorizedAppSession/);
  assert.match(handler, /currentAppPrincipal/);
  assert.match(handler, /handleDutyReportWrite\(req,\s*body,\s*writeDependencies\)/);

  assert.match(secureWrites, /REPORT_COLUMNS/);
  assert.match(secureWrites, /parseDutyReport/);
  assert.match(secureWrites, /sameReportIdentity/);
  assert.match(secureWrites, /canSubmitDutyReport/);
  assert.match(secureWrites, /isDutyManager/);
  assert.match(secureWrites, /row\.reported_by !== principal\.name/);
  assert.match(secureWrites, /row\.status !== "pending"/);
  assert.match(secureWrites, /reviewed_by !== null/);
  assert.match(secureWrites, /reviewed_at !== null/);
  assert.match(secureWrites, /update\(\{/);
  assert.doesNotMatch(secureWrites, /delete\(/i);
});

test("the two PIN database RPCs are service-role-only and revoke only the matching principal sessions", () => {
  assert.match(pinMigration, /CREATE OR REPLACE FUNCTION public\.admin_rotate_general_admin_pin\([\s\S]*?\)/i);
  assert.match(pinMigration, /CREATE OR REPLACE FUNCTION public\.app_rotate_own_teacher_pin\([\s\S]*?\)/i);

  // The RPC signatures may grow as compare-and-swap preconditions are added;
  // every deployed signature must still be non-public and service-role-only.
  for (const name of ["admin_rotate_general_admin_pin", "app_rotate_own_teacher_pin"]) {
    assert.match(pinMigration, new RegExp("REVOKE ALL ON FUNCTION public\\." + name + "\\([^)]*\\)[\\s\\S]*FROM PUBLIC, anon, authenticated", "i"));
    assert.match(pinMigration, new RegExp("GRANT EXECUTE ON FUNCTION public\\." + name + "\\([^)]*\\)[\\s\\S]*TO service_role", "i"));
  }

  assert.match(pinMigration, /DELETE FROM public\.app_sessions[\s\S]*principal_type[\s\S]*principal_name/);
  assert.match(pinMigration, /DELETE FROM public\.student_affairs_sessions[\s\S]*principal_type[\s\S]*principal_name/);
  assert.doesNotMatch(pinMigration, /DELETE\s+FROM\s+public\.(students|attendance|behaviors|duty_reports|classes)\b/i);
});

test("frontend only updates its local PIN snapshot after the authenticated Edge response succeeds", () => {
  const admin = functionBody(html, "async function saveNewAdminPin()", "async function executeFullReset()");
  assert.ok(admin.indexOf("await appAuthRequest") < admin.indexOf("db.adminPin ="));
  assert.match(admin, /action:\s*['"]admin_rotate_pin['"]/);
  assert.match(admin, /result\?\.ok !== true/);

  const teacher = functionBody(html, "async function submitNewTeacherPin()", "/* ============ Navigation ============ */");
  assert.ok(teacher.indexOf("await appAuthRequest") < teacher.indexOf("teacher.pin_hash = result.pin.hash"));
  assert.match(teacher, /action:\s*['"]teacher_change_own_pin['"]/);
});

test("duty reports and protected credential writes remain on the authenticated gateway", () => {
  const writer = functionBody(html, "async function secureDutyReportWrite(rows)", "function shouldUseAppDataGatewayForTable(table)");
  assert.match(writer, /appAuthRequest\(\{\s*action:\s*["']app_duty_report_write["']/);

  const upsert = functionBody(html, "async function robustUpsert(table, rows", "const APP_DATA_GATEWAY_READ_TABLES");
  assert.match(upsert, /table === "teachers"/);
  assert.match(upsert, /secureTeacherDirectoryUpsert\(rows\)/);
  assert.match(upsert, /table === "duty_reports"/);
  assert.match(upsert, /secureDutyReportWrite/);
  assert.match(upsert, /table === "school_settings"/);
  assert.match(upsert, /secureAdminPinSync/);
  assert.match(upsert, /لم يتم تفعيل كاتب آمن لهذا الجدول/);
  assert.doesNotMatch(upsert, /fetch\(.*\/rest\/v1/i);
});

test("the final credential-table lockdown remains a distinct post-verification rollout stage", () => {
  assert.match(lockdownMigration, /Apply only after the new Edge Function and browser frontend are deployed and verified/i);
  assert.match(lockdownMigration, /ALTER DEFAULT PRIVILEGES[\s\S]*REVOKE ALL PRIVILEGES ON TABLES FROM anon, authenticated/i);
  assert.match(lockdownMigration, /REVOKE ALL PRIVILEGES ON TABLE public\.teachers FROM PUBLIC, anon, authenticated/i);
  assert.match(lockdownMigration, /REVOKE ALL PRIVILEGES ON TABLE public\.school_settings FROM PUBLIC, anon, authenticated/i);
  assert.match(lockdownMigration, /REVOKE ALL PRIVILEGES ON TABLE public\.duty_reports FROM PUBLIC, anon, authenticated/i);
  assert.doesNotMatch(lockdownMigration, /DELETE\s+FROM\s+public\.(students|attendance|behaviors|duty_reports|classes)\b/i);
});

test("the final credential-table lockdown has no browser-side PostgREST fallback", () => {
  const readSetStart = html.indexOf("const APP_DATA_GATEWAY_READ_TABLES = new Set(");
  assert.ok(readSetStart >= 0, "Missing protected-table read gateway allowlist.");
  const readSetEnd = html.indexOf(";", readSetStart);
  const readSet = html.slice(readSetStart, readSetEnd);
  for (const table of ["teachers", "school_settings", "duty_reports"]) {
    assert.ok(readSet.includes('"' + table + '"'), "Missing protected read route for " + table);
  }

  const readStart = html.indexOf("async function fetchAllPaginated(");
  const gatewayRead = html.indexOf('action: "app_data_gateway_read"', readStart);
  const gatewayReturn = html.indexOf("return allRows;", readStart);
  const publicRestRead = html.indexOf("/rest/v1/${encodeURIComponent(tableName)}", readStart);
  assert.ok(readStart >= 0 && gatewayRead > readStart, "Protected tables must read through the authenticated Edge gateway.");
  assert.ok(gatewayReturn > gatewayRead && publicRestRead > gatewayReturn,
    "The protected-table gateway must return before the generic public REST read path.");

  const writeStart = html.indexOf("async function robustUpsert(");
  const writeEnd = html.indexOf("const APP_DATA_GATEWAY_READ_TABLES", writeStart);
  assert.ok(writeStart >= 0 && writeEnd > writeStart, "Missing protected-table write router.");
  const writeRouter = html.slice(writeStart, writeEnd);
  assert.match(writeRouter, /table === "teachers"[\s\S]*secureTeacherDirectoryUpsert/);
  assert.match(writeRouter, /table === "duty_reports"[\s\S]*secureDutyReportWrite/);
  assert.match(writeRouter, /table === "school_settings"[\s\S]*admin_pin[\s\S]*secureAdminPinSync/);
  assert.match(writeRouter, /shouldUseAppDataGatewayForTable\(table\)/);
  assert.match(writeRouter, /appDataGatewayUpsert\(table, chunk, onConflictCols\)/);
  assert.match(writeRouter, /Never use the public anon REST role for school tables[\s\S]*throw new Error/);

  assert.match(html, /async function secureDutyReportWrite\(rows\)[\s\S]*action: "app_duty_report_write"/);
  assert.match(html, /async function secureAdminPinSync\(value\)[\s\S]*action: "admin_pin_sync"/);
});
