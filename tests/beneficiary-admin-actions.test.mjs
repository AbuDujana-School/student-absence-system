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
  const body = functionBody(html, "async function showTeacherPin(idx)", "async function editTeacherName(idx)");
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

test("permission modal opener references only fields present in the modal markup", () => {
  const body = functionBody(html, "function openPermissionsModal(idx)", "function closePermissionsModal");
  const ids = [...body.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map(match => match[1]);
  for (const id of ids) {
    assert.ok(html.includes('id="' + id + '"') || html.includes("id='" + id + "'"), "Missing permission modal field: " + id);
  }
});

test("dynamic teacher action buttons have explicit global handlers", () => {
  assert.match(html, /window\.openPermissionsModal\s*=\s*openPermissionsModal/);
  assert.match(html, /window\.showTeacherPin\s*=\s*showTeacherPin/);
  assert.match(html, /onclick="openPermissionsModal\(\$\{idx\}\)"/);
  assert.match(html, /onclick="showTeacherPin\(\$\{idx\}\)"/);
});
