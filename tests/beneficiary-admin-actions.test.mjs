import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261129180000_admin_beneficiary_management.sql", import.meta.url), "utf8");

function functionBody(source, marker, endMarker) {
  const start = source.indexOf(marker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `Missing function boundaries: ${marker}`);
  return source.slice(start, end);
}

test("teacher permission changes are committed by the authorized server before closing the editor", () => {
  const body = functionBody(html, "async function saveTeacherPermissions()", "/* ============ Custom Users ============ */");
  assert.match(body, /appAuthRequest\(\{[\s\S]*action:\s*['"]admin_update_beneficiary['"]/);
  assert.ok(body.indexOf("await appAuthRequest") < body.indexOf("closePermissionsModal()"));
  assert.match(body, /catch\(e\)[\s\S]*فشل حفظ الصلاحيات/);
  assert.doesNotMatch(body, /saveSystemDataToCloud\(\)/);
});

test("PIN rotation is not revealed or applied locally until the server confirms it", () => {
  const body = functionBody(html, "async function showTeacherPin(idx)", "async function deleteTeacher(idx)");
  assert.ok(body.indexOf("await appAuthRequest") < body.indexOf("t.pin_hash = rec.hash"));
  assert.ok(body.indexOf("await appAuthRequest") < body.indexOf("showPinModal(t.name, pin)"));
  assert.match(body, /catch\(e\)[\s\S]*لم يتم اعتماد الرمز/);
});

test("beneficiary deletion is server-first and never queues a local-only tombstone", () => {
  const body = functionBody(html, "async function deleteTeacher(idx)", "function openPermissionsModal(idx)");
  assert.ok(body.indexOf("await appAuthRequest") < body.indexOf("db.teachers.splice"));
  assert.match(body, /action:\s*['"]admin_delete_beneficiary['"]/);
  assert.doesNotMatch(body, /queueCloudDelete/);
  assert.match(body, /catch\(e\)[\s\S]*لم تتغير القائمة المحلية/);
});

test("custom beneficiary permissions and deletion also require server confirmation", () => {
  const toggle = functionBody(html, "async function toggleCustomMorningAssemblyPermission(idx)", "async function deleteCustomUser(idx)");
  assert.match(toggle, /admin_update_beneficiary/);
  assert.ok(toggle.indexOf("await appAuthRequest") < toggle.indexOf("user.permissions = nextPermissions"));
  const remove = functionBody(html, "async function deleteCustomUser(idx)", "/* ============ Admin PIN & reset ============ */");
  assert.match(remove, /admin_delete_beneficiary/);
  assert.ok(remove.indexOf("await appAuthRequest") < remove.indexOf("db.customUsers.splice"));
  assert.doesNotMatch(remove, /queueCloudDelete/);
});

test("Edge Function requires a verified administrator session and calls the restricted RPC", () => {
  const start = edge.indexOf('body?.action === "admin_update_beneficiary"');
  const end = edge.indexOf('body?.action === "app_session"', start);
  assert.ok(start >= 0 && end > start);
  const handler = edge.slice(start, end);
  assert.match(handler, /readAuthorizedAppSession/);
  assert.match(handler, /canManageBeneficiaries/);
  assert.match(handler, /db\.rpc\("admin_manage_beneficiary"/);
  assert.match(handler, /لا يمكن حذف الحساب المستخدم حالياً/);
});

test("database mutation is service-role-only and leaves historical school records untouched", () => {
  assert.match(migration, /security definer/i);
  assert.match(migration, /revoke all on function[\s\S]*from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function[\s\S]*to service_role/i);
  assert.match(migration, /delete from public\.student_affairs_credentials/);
  assert.match(migration, /delete from public\.teachers/);
  assert.doesNotMatch(migration, /delete from public\.(attendance|behaviors|duty_reports|students|classes)/i);
});

test("teacher management controls use delegated click handling after dynamic list rendering", () => {
  const renderer = functionBody(html, "function renderTeachersList()", "function filterTeachers()");
  const binder = functionBody(html, "function bindTeacherManagementActions(container)", "function renderTeachersList()");
  assert.match(renderer, /bindTeacherManagementActions\(c\)/);
  assert.match(renderer, /data-teacher-action="permissions"/);
  assert.match(renderer, /data-teacher-action="pin"/);
  assert.match(renderer, /data-teacher-action="delete"/);
  assert.doesNotMatch(renderer, /onclick="(?:openPermissionsModal|showTeacherPin|deleteTeacher)/);
  assert.match(binder, /container\.addEventListener\(['"]click['"]/);
  assert.match(binder, /openPermissionsModal\(idx\)/);
  assert.match(binder, /await showTeacherPin\(idx\)/);
  assert.match(binder, /await deleteTeacher\(idx\)/);
});

test("every permission field read by the teacher editor exists in its modal", () => {
  const opener = functionBody(html, "function openPermissionsModal(idx)", "function closePermissionsModal()");
  const save = functionBody(html, "async function saveTeacherPermissions()", "/* ============ Custom Users ============ */");
  const referencedIds = [...new Set([...opener, ...save].flatMap(source =>
    [...source.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(match => match[1])
  ))];
  for (const id of referencedIds) {
    assert.ok(html.includes(`id="${id}"`), `Missing teacher permission control: ${id}`);
  }
});


test("beneficiary action dialogs are promoted above the admin panel", () => {
  const helper = functionBody(html, "function promoteModalToTop(modal)", "function showConfirm(message, options = {})");
  assert.ok(helper.includes("document.body.appendChild(modal)"));
  assert.ok(helper.includes("modal.style.zIndex = '2147483647'"));
  const permissions = functionBody(html, "function openPermissionsModal(idx)", "function closePermissionsModal()");
  assert.ok(permissions.includes("promoteModalToTop(modal)"));
  const pin = functionBody(html, "function showPinModal(name, pin)", "function showBulkPinModal(created, skipped)");
  assert.ok(pin.includes("promoteModalToTop(m)"));
  const confirm = functionBody(html, "function showConfirm(message, options = {})", "function showPrompt(message, options = {})");
  assert.ok(confirm.includes("modal.style.zIndex = '2147483647'"));
});


test("retired local teacher editors stay removed while the active server-first management controls remain", () => {
  assert.doesNotMatch(html, /async function editTeacherName\(idx\)/);
  assert.doesNotMatch(html, /async function editTeacherPin\(idx\)/);
  const renderer = functionBody(html, "function renderTeachersList()", "function filterTeachers()");
  const binder = functionBody(html, "function bindTeacherManagementActions(container)", "function renderTeachersList()");
  assert.match(renderer, /data-teacher-action="permissions"/);
  assert.match(renderer, /data-teacher-action="pin"/);
  assert.match(renderer, /data-teacher-action="delete"/);
  assert.match(binder, /await showTeacherPin\(idx\)/);
  assert.match(binder, /await deleteTeacher\(idx\)/);
});


test("single teacher creation uses the secure beneficiary endpoint and exposes PIN only after confirmation", () => {
  const helper = functionBody(html, "async function createBeneficiaryWithGeneratedPin", "function cacheCreatedBeneficiaryLocally");
  for (const required of [
    "action: 'admin_create_beneficiary'",
    "principal_name: name",
    "principal_role: role",
    "pin_hash: credential.hash",
    "pin_salt: credential.salt",
  ]) assert.ok(helper.includes(required), "Missing secure creation payload field: " + required);
  assert.ok(helper.indexOf("await appAuthRequest") < helper.indexOf("return { pin, credential }"));
  const add = functionBody(html, "async function addNewTeacher()", "async function bulkAddTeachers(evt)");
  assert.ok(add.indexOf("await createBeneficiaryWithGeneratedPin") < add.indexOf("showPinModal(name, created.pin)"));
  assert.ok(!add.includes("dirtySets.teachers.add") && !add.includes("saveSystemDataToCloud"));
});

test("bulk and custom account creation never use the generic public teacher-table upsert", () => {
  const bulk = functionBody(html, "async function bulkAddTeachers(evt)", "function showPinModal(name, pin)");
  assert.ok(bulk.includes("await createBeneficiaryWithGeneratedPin(name, 'teacher', permissions)"));
  assert.ok(bulk.includes("showBulkPinModal(created, skipped)"));
  assert.ok(!bulk.includes("dirtySets.teachers.add") && !bulk.includes("saveSystemDataToCloud"));
  const custom = functionBody(html, "async function addCustomUser()", "function renderCustomUsersList()");
  assert.ok(custom.includes("await createBeneficiaryWithGeneratedPin(name, 'custom', permissions)"));
  assert.ok(custom.indexOf("await createBeneficiaryWithGeneratedPin") < custom.indexOf("showPinModal(name, created.pin)"));
  assert.ok(!custom.includes("dirtySets.teachers.add") && !custom.includes("saveSystemDataToCloud"));
});

test("admin-side local profile cache never keeps another account's new PIN verifier", () => {
  const cache = functionBody(html, "function cacheCreatedBeneficiaryLocally", "async function addNewTeacher()");
  assert.ok(cache.includes("credential_revision: null"));
  assert.ok(!cache.includes("pin_hash") && !cache.includes("pin_salt"));
  assert.ok(!cache.includes("persistOfflineStateWithTimeout"));
});
