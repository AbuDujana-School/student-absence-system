import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const edge = await readFile(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const gateway = await readFile(new URL("../supabase/functions/student-affairs/app_data_gateway_handler.ts", import.meta.url), "utf8");
const policy = await readFile(new URL("../supabase/functions/student-affairs/app_data_gateway_policy.ts", import.meta.url), "utf8");

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, "missing section: " + start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, "missing boundary: " + end);
  return source.slice(from, to);
}

test("sensitive sync reads are routed through the authenticated app-data gateway", () => {
  assert.match(html, /APP_DATA_GATEWAY_READ_TABLES\s*=\s*new Set\(\["students", "attendance", "behaviors"\]\)/);
  assert.match(html, /for \(const table of \["teachers", "school_settings", "duty_reports"\]\) APP_DATA_GATEWAY_READ_TABLES\.add\(table\)/);
  const fetch = section(html, "async function fetchAllPaginated(", "/* ============ Duty helpers ============ */");
  assert.match(fetch, /action:\s*"app_data_gateway_read"/);
  assert.match(fetch, /tableName === "teachers" && canReadTeacherDirectory\(activeUser\) \? \{ teacher_directory: true \} : \{\}/);
  const directoryGate = section(html, "function canReadTeacherDirectory(", "function canReadAppDataGatewayTable(");
  assert.match(directoryGate, /generalAdmin \|\| delegatedFullAdmin \|\| additionalAdminDirectory \|\| explicitlyDelegatedDirectory/);
  assert.match(directoryGate, /permissions\.teachers === true \|\| permissions\.users === true/);
  assert.ok(fetch.indexOf("if (APP_DATA_GATEWAY_READ_TABLES.has(tableName))") <
    fetch.indexOf("const url = new URL"));
});

test("only principals with explicit teacher-management scope may request the full staff directory", () => {
  const source = section(html, "function canReadTeacherDirectory(", "function canReadAppDataGatewayTable(");
  const canReadDirectory = new Function(
    "isGeneralAdminUser",
    source + "\nreturn canReadTeacherDirectory;"
  )(user => user?.type === "admin" && user.name === "مدير النظام العام");
  assert.equal(canReadDirectory({ type: "admin", name: "مدير النظام العام" }), true);
  assert.equal(canReadDirectory({ type: "teacher", permissions: { admin: true } }), true);
  assert.equal(canReadDirectory({ type: "admin", name: "Records Admin", permissions: { teachers: true } }), true);
  assert.equal(canReadDirectory({ type: "admin", name: "Limited Admin", permissions: { duty: true } }), false);
  assert.equal(canReadDirectory({ type: "teacher", name: "Teacher A", permissions: { attendance: true } }), false);
  assert.equal(canReadDirectory({ type: "custom", name: "Custom Admin", permissions: { users: true } }), true);
  assert.equal(canReadDirectory({ type: "custom", name: "Custom User", permissions: { reports: true } }), false);
});

test("generic settings reads are limited to duty_module and custom_categories", () => {
  assert.match(gateway, /query = query\.in\("key", \["duty_module", "custom_categories"\]\)/);
  assert.match(policy, /row\.key === "duty_module" \|\| row\.key === "custom_categories"/);
  assert.match(policy, /projected\.key === "admin_pin"\) return null/);
});

test("offline credential snapshot requires a current general-administrator app session", () => {
  const route = section(edge,
    'if (body?.action === "app_offline_login_credentials_read")',
    'if (body?.action === "app_data_gateway_read")');
  assert.match(route, /readAuthorizedAppSession\(req\.headers\.get\("authorization"\)\)/);
  assert.match(route, /principal\.type !== "admin" \|\| principal\.adminScope !== "general"/);
  assert.match(route, /from\("teachers"\)\.select\("name,role,pin_hash,pin_salt"\)\.order\("name", \{ ascending: true \}\)/);
  assert.match(route, /row\.role == null \|\| row\.role === "teacher" \|\| row\.role === "custom"/);
  assert.match(route, /role: row\.role \|\| "teacher"/);
  assert.match(route, /from\("school_settings"\)\.select\("value"\)\.eq\("key", "admin_pin"\)/);
  assert.match(route, /if \(!rowsComplete \|\| !adminPin\)/);
  assert.match(route, /typeof row\.pin_hash === "string"/);
  assert.match(route, /typeof row\.pin_salt === "string"/);
  assert.match(route, /return reply\(200, \{ rows, admin_pin: adminPin \}\)/);
  assert.match(edge, /"Cache-Control": "no-store"/);
});

test("the browser requests full offline credentials only when the general administrator refreshes the teacher directory", () => {
  assert.match(html, /if \(shouldLoad\('teachers'\) && isGeneralAdminUser\(activeUser\)\)/);
  assert.match(html, /action: "app_offline_login_credentials_read"/);
  assert.match(html, /buildOfflineCredentialByName\(teachersData, offlineCredentialSnapshot, db\)/);
  assert.match(html, /offlineCredentialByName\.get\(t\.name\)/);
  assert.match(html, /offlineCredentialByName\.get\(u\.name\)/);
  assert.match(html, /hasCompleteOfflineCredentialSnapshot\(teachers, offlineCredentialSnapshot\)/);
});
