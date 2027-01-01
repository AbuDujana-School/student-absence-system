import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [html, edge, gateway, policy] = await Promise.all([
  readFile(new URL("../index.html", import.meta.url), "utf8"),
  readFile(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8"),
  readFile(new URL("../supabase/functions/student-affairs/app_data_gateway_handler.ts", import.meta.url), "utf8"),
  readFile(new URL("../supabase/functions/student-affairs/app_data_gateway_policy.ts", import.meta.url), "utf8"),
]);

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, "missing section: " + start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, "missing boundary: " + end);
  return source.slice(from, to);
}

test("teacher and settings sync reads use the authenticated app-data gateway", () => {
  assert.match(html, /APP_DATA_GATEWAY_READ_TABLES\s*=\s*new Set\(\[[^\]]*"teachers"[^\]]*"school_settings"[^\]]*"duty_reports"[^\]]*\]\)/);
  const fetch = section(html, "async function fetchAllPaginated(", "/* ============ Duty helpers ============ */");
  assert.match(fetch, /action:\s*"app_data_gateway_read"/);
  assert.match(fetch, /tableName === "teachers" && canReadTeacherDirectory\(activeUser\) \? \{ teacher_directory: true \} : \{\}/);
  assert.ok(fetch.indexOf("if (APP_DATA_GATEWAY_READ_TABLES.has(tableName))") < fetch.indexOf("const url = new URL"));
  assert.doesNotMatch(fetch, /tableName === "teachers"[\s\S]{0,500}new XMLHttpRequest/);
});

test("only a directory-authorized principal may request full teacher metadata", () => {
  const directoryGate = section(html, "function canReadTeacherDirectory(", "function canReadAppDataGatewayTable(");
  const canReadDirectory = new Function(
    "isGeneralAdminUser",
    directoryGate + "\nreturn canReadTeacherDirectory;"
  )(user => user?.type === "admin" && user.name === "مدير النظام العام");
  assert.equal(canReadDirectory({ type: "admin", name: "مدير النظام العام" }), true);
  assert.equal(canReadDirectory({ type: "teacher", permissions: { admin: true } }), true);
  assert.equal(canReadDirectory({ type: "admin", name: "Directory Admin", permissions: { teachers: true } }), true);
  assert.equal(canReadDirectory({ type: "custom", name: "Directory User", permissions: { users: true } }), true);
  assert.equal(canReadDirectory({ type: "admin", name: "Limited Admin", permissions: { duty: true } }), false);
  assert.equal(canReadDirectory({ type: "teacher", name: "Teacher A", permissions: { attendance: true } }), false);
});

test("every principal refreshes only the offline PIN verifiers allowed by the server", () => {
  const load = section(html, "async function loadSystemDataFromCloud()", "function syncValuesEqual");
  assert.match(load, /fetchAllPaginated\('teachers', 'name,role,permissions,must_change_pin'\)/);
  assert.doesNotMatch(load, /fetchAllPaginated\('teachers', '[^']*pin_hash/);
  assert.match(load, /if \(shouldLoad\('teachers'\)\)\s*\{/);
  assert.match(load, /action: "app_offline_login_credentials_read"/);
  assert.match(load, /hasCompleteOfflineCredentialSnapshot\(teachers, offlineCredentialSnapshot, activeUser\)/);
  assert.match(load, /buildOfflineCredentialByName\(teachersData, offlineCredentialSnapshot, db\)/);
  assert.match(load, /mergeOwnTeacherDirectoryRow\(teachersData, activeUser, db, offlineCredentialByName\)/);
  assert.match(load, /لم يمسح أي PIN محفوظ/);
  const validator = section(html, "function hasCompleteOfflineCredentialSnapshot(", "// Build verifier lookups");
  assert.match(validator, /isGeneralAdminUser\(principal\)/);
  assert.match(validator, /new Set\(\[String\(principal\.name\)\.trim\(\)\]\)/);
  assert.match(validator, /const ownMetadata = \(teacherRows \|\| \[\]\)\.find/);
  assert.match(validator, /const expectedRole = principal\.type === "custom" \? "custom" : "teacher"/);
  assert.match(validator, /return snapshot\.admin_pin == null/);
});

test("offline verifier validation enforces whole-school versus self-only completeness", () => {
  const validatorSource = section(html, "function hasCompleteOfflineCredentialSnapshot(", "// Build verifier lookups");
  const validate = new Function(
    "activeUser",
    "isGeneralAdminUser",
    validatorSource + "\nreturn hasCompleteOfflineCredentialSnapshot;"
  )(
    null,
    user => user?.type === "admin" && user?.name === "مدير النظام العام"
  );
  const teacherRows = [
    { name: "Teacher A", role: "teacher" },
    { name: "Teacher B", role: "teacher" },
    { name: "Custom A", role: "custom" },
  ];
  const verifier = name => ({ name, pin_hash: "hash-" + name, pin_salt: "salt-" + name });
  const fullSchoolSnapshot = {
    rows: [verifier("Teacher A"), verifier("Teacher B"), verifier("Custom A")],
    admin_pin: { hash: "admin-hash", salt: "admin-salt" },
  };
  assert.equal(validate(teacherRows, fullSchoolSnapshot, { type: "admin", name: "مدير النظام العام" }), true);
  assert.equal(validate(teacherRows, {
    rows: [verifier("Teacher A")],
    admin_pin: { hash: "admin-hash", salt: "admin-salt" },
  }, { type: "admin", name: "مدير النظام العام" }), false);

  const ownTeacherMetadata = [{ name: "Teacher A", role: "teacher" }];
  assert.equal(validate(ownTeacherMetadata, {
    rows: [verifier("Teacher A")],
    admin_pin: null,
  }, { type: "teacher", name: "Teacher A" }), true);
  assert.equal(validate(ownTeacherMetadata, {
    rows: [verifier("Teacher A"), verifier("Teacher B")],
    admin_pin: null,
  }, { type: "teacher", name: "Teacher A" }), false);
  assert.equal(validate(ownTeacherMetadata, {
    rows: [verifier("Teacher B")],
    admin_pin: null,
  }, { type: "teacher", name: "Teacher A" }), false);
  assert.equal(validate([{ name: "Teacher A", role: "custom" }], {
    rows: [verifier("Teacher A")],
    admin_pin: null,
  }, { type: "teacher", name: "Teacher A" }), false);
  assert.equal(validate(ownTeacherMetadata, {
    rows: [verifier("Teacher A")],
    admin_pin: { hash: "not-for-teachers", salt: "not-for-teachers" },
  }, { type: "teacher", name: "Teacher A" }), false);
});

test("offline verifier refresh preserves other shared-device accounts for self-scoped principals", () => {
  const builderSource = section(html, "function buildOfflineCredentialByName(", "function mergeOwnTeacherDirectoryRow(");
  const build = new Function(builderSource + "\nreturn buildOfflineCredentialByName;")();
  const currentDb = {
    teachers: [
      { name: "Teacher A", pin_hash: "old-a", pin_salt: "salt-a" },
      { name: "Teacher B", pin_hash: "cached-b", pin_salt: "cached-salt-b" },
    ],
    customUsers: [
      { name: "Custom A", pin_hash: "cached-c", pin_salt: "cached-salt-c" },
    ],
  };
  const rows = [
    { name: "Teacher A", role: "teacher" },
    { name: "Teacher B", role: "teacher" },
    { name: "Custom A", role: "custom" },
  ];
  const selfSnapshot = { rows: [verifier("Teacher A")], admin_pin: null };
  function verifier(name) {
    return { name, pin_hash: "new-" + name, pin_salt: "new-salt-" + name };
  }
  const selfCache = build(rows, selfSnapshot, currentDb);
  assert.deepEqual(selfCache.get("Teacher A"), { pin_hash: "new-Teacher A", pin_salt: "new-salt-Teacher A" });
  assert.deepEqual(selfCache.get("Teacher B"), { pin_hash: "cached-b", pin_salt: "cached-salt-b" });
  assert.deepEqual(selfCache.get("Custom A"), { pin_hash: "cached-c", pin_salt: "cached-salt-c" });

  const schoolSnapshot = {
    rows: [verifier("Teacher A"), verifier("Teacher B"), verifier("Custom A")],
    admin_pin: { hash: "admin-hash", salt: "admin-salt" },
  };
  const schoolCache = build(rows, schoolSnapshot, currentDb);
  assert.deepEqual(schoolCache.get("Teacher B"), { pin_hash: "new-Teacher B", pin_salt: "new-salt-Teacher B" });
  assert.deepEqual(schoolCache.get("Custom A"), { pin_hash: "new-Custom A", pin_salt: "new-salt-Custom A" });
});

test("offline credential snapshots give the General Admin the school cache and all others only their own verifier", () => {
  const route = section(
    edge,
    'if (body?.action === "app_offline_login_credentials_read")',
    'if (body?.action === "app_data_gateway_read")'
  );
  assert.match(route, /readAuthorizedAppSession\(req\.headers\.get\("authorization"\)\)/);
  assert.match(route, /currentAppPrincipal\(appSession\.principal\.type, appSession\.principal\.name\)/);
  assert.match(route, /offlineCredentialReadScope\(principal as AppDataPrincipal\)/);
  assert.match(route, /if \(credentialScope === "school"\)/);
  assert.match(route, /from\("teachers"\)\.select\("name,role,pin_hash,pin_salt"\)\.order\("name", \{ ascending: true \}\)\.range\(0, 999\)/);
  assert.match(route, /from\("school_settings"\)\.select\("value"\)\.eq\("key", "admin_pin"\)/);
  assert.match(route, /if \(!rowsComplete \|\| !adminPin\)/);
  assert.match(route, /return reply\(200, \{ scope: "school", rows, admin_pin: adminPin \}\)/);
  assert.match(route, /\.eq\("name", principal\.name\)/);
  assert.match(route, /const expectedRole = principal\.type === "custom" \? "custom"/);
  assert.match(route, /admin_pin: null/);
  const cors = edge.match(/^const cors = \{[^\n]+\};$/m);
  assert.ok(cors, "the actual shared HTTP response headers must exist");
  assert.match(cors[0], /"Cache-Control": "no-store"/);
  assert.match(edge, /function reply\([^\n]+headers: cors \}\);/);
});

test("server gateway restricts generic settings and protects the teacher directory", () => {
  assert.match(gateway, /body\?\.teacher_directory !== undefined/);
  assert.match(gateway, /teacherDirectoryRequested && !canReadTeacherDirectory/);
  assert.match(gateway, /teacherDirectory: true/);
  assert.match(gateway, /query = query\.in\("key", \["duty_module", "custom_categories"\]\)/);
  assert.match(gateway, /teacher_directory/);
  assert.match(policy, /row\.key === "duty_module" \|\| row\.key === "custom_categories"/);
  assert.match(policy, /scope\?\.teacherDirectory === true/);
  assert.match(policy, /projected\.key === "admin_pin"\) return null/);
});

test("no frontend teacher or settings metadata reads bypass the authenticated gateway", () => {
  assert(!html.includes(".from('teachers').select("), "Teacher metadata must never be read directly through public REST");
  assert(!html.includes(".from('school_settings').select("), "Settings metadata must never be read directly through public REST");
  const teacherWriter = section(html, "async function secureTeacherDirectoryUpsert(", "async function secureAdminPinSync(");
  assert.match(teacherWriter, /fetchAllPaginated\("teachers", "name,role,permissions"\)/);
  assert.match(teacherWriter, /canReadTeacherDirectory\(activeUser\)/);
  assert.match(teacherWriter, /admin_update_beneficiary/);
  assert.match(html, /teacher_directory: true/);
  const refresh = section(html, "async function refreshActiveUserPermissions()", "async function finalizeLoginState()");
  assert.match(refresh, /action: 'app_data_gateway_read'/);
  assert.doesNotMatch(refresh, /sb\.from\(['"]teachers['"]\)/);
});
