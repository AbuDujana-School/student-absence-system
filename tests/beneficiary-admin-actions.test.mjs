import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261129180000_admin_beneficiary_management.sql", import.meta.url), "utf8");
const legacyRoleMigration = readFileSync(new URL("../supabase/migrations/20261205110000_admin_manage_beneficiary_legacy_teacher_role.sql", import.meta.url), "utf8");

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

test("normal teacher PIN change uses the dedicated server action before local cache changes", () => {
  const body = functionBody(html, "async function submitNewTeacherPin()", "/* ============ Navigation ============ */");
  assert.match(body, /pendingOwnPinPlaintext = newPin/);
  assert.match(body, /await appOwnPinUpsert\(\{ pin_hash: rec\.hash, pin_salt: rec\.salt \}, currentPin\)/);
  assert.ok(body.indexOf("await appOwnPinUpsert") < body.indexOf("teacher.pin_hash = rec.hash"));
  assert.ok(body.indexOf("await appOwnPinUpsert") < body.indexOf("closeChangePinModal()"));
  assert.doesNotMatch(body, /saveSystemDataToCloud\(\)/);
});

test("mandatory first-login PIN change keeps its flow but requires the server-owned must-change flag", () => {
  const body = functionBody(html, "async function submitForcedPinChange()", "async function submitForcedAdminPinChange()");
  assert.match(body, /appOwnPinUpsert\(\{ pin_hash: rec\.hash, pin_salt: rec\.salt \}, null, true\)/);
  const helper = functionBody(html, "async function appOwnPinUpsert(", "async function appBeneficiaryBatchUpsert(");
  assert.match(helper, /current_pin: currentPin/);
  assert.match(helper, /force_change: true/);
  const edgeAction = functionBody(edge, 'if (body?.action === "app_change_own_pin")', 'if (body?.action === "app_get_own_offline_credential")');
  assert.match(edgeAction, /principal\.mustChangePin === true/);
  assert.match(edgeAction, /if \(body\.force_change === true && !requiredFirstChange\)/);
});

test("legacy Student Affairs PIN login also recognizes NULL-role teachers without elevating Additional Admins", () => {
  const resolver = functionBody(edge, "async function findPrincipal(", "async function permissionsFor(");
  assert.ok(resolver.includes('(x: any) => (x.role === "teacher" || x.role == null) && !isAdditionalAdminTeacher(x)'),
    "The legacy Student Affairs login must include ordinary teacher rows with NULL roles");
  assert.ok(resolver.includes('x.role === "custom"'),
    "Custom accounts must remain in their dedicated principal category");
  assert.ok(resolver.includes("isAdditionalAdminTeacher(x)"),
    "Additional Admin accounts must retain their elevated principal classification");
});

test("legacy NULL-role teacher rows remain valid targets for secure beneficiary update and deletion", () => {
  const predicates = legacyRoleMigration.match(/role = p_principal_role or \(p_principal_role = 'teacher' and role is null\)/g) ?? [];
  assert.equal(predicates.length, 5, "Both beneficiary RPCs and the delete path must match a NULL role only for teacher principals");
  const adminSessionPredicates = legacyRoleMigration.match(/and \(principal_type = p_principal_role\s+or \(p_principal_role = 'teacher' and principal_type = 'admin'\)\)/g) ?? [];
  assert.equal(adminSessionPredicates.length, 6, "Teacher PIN rotation or deletion must also invalidate that exact Additional Admin identity's admin-type sessions");
  assert.match(legacyRoleMigration, /revoke all on function[\s\S]*from public, anon, authenticated/i);
  assert.match(legacyRoleMigration, /grant execute on function[\s\S]*to service_role/i);
  assert.doesNotMatch(legacyRoleMigration, /set role\s*=/i, "The migration must not rewrite legacy account role values");
});


test("offline credential hydration is restricted to the authenticated principal", () => {
  const edgeAction = functionBody(
    edge,
    'if (body?.action === "app_get_own_offline_credential")',
    'if (body?.action === "app_generate_unique_pins")'
  );
  assert.match(edgeAction, /readAuthorizedAppSession/);
  assert.match(edgeAction, /currentAppPrincipal\(session\.principal\.type, session\.principal\.name\)/);
  assert.match(edgeAction, /db\.from\("teachers"\)\.select\("pin_hash,pin_salt"\)\.eq\("name", principal\.name\)/);
  assert.match(edgeAction, /credentialQuery\.or\("role\.is\.null,role\.eq\.teacher"\)/);
  assert.match(edgeAction, /credentialQuery\.eq\("role", role\)/);
  assert.match(edgeAction, /db\.from\("school_settings"\)[\s\S]*\.eq\("key", "admin_pin"\)/);
  assert.doesNotMatch(edgeAction, /db\.from\("teachers"\)\.select\("\*"/);
  assert.doesNotMatch(edgeAction, /db\.from\("teachers"\)\.select\("pin_hash,pin_salt"\)(?!\.eq\("name", principal\.name\))/);

  const refresh = functionBody(
    html,
    "async function refreshOwnOfflineCredential()",
    "async function appAdminPinUpsert("
  );
  assert.match(refresh, /action:\s*"app_get_own_offline_credential"/);
  assert.match(refresh, /result\?\.principal\?\.name !== user\.name/);
  assert.match(refresh, /result\?\.principal\?\.type !== user\.type/);
  assert.match(refresh, /find\(item => item\.name === user\.name\)/);
  assert.match(refresh, /await persistOfflineState\(\)/);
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
  assert.ok(handler.includes('targetQuery.or("role.is.null,role.eq.teacher")'),
    "The direct admin update route must accept legacy NULL-role teacher rows before invoking the database RPC");
  assert.ok(handler.includes('else targetQuery.eq("role", role)'),
    "Custom beneficiary updates must continue to match their exact role");
  assert.match(handler, /لا يمكن حذف الحساب المستخدم حالياً/);
});

test("direct account PIN rotation requires a verifiable new PIN; permission-only updates remain supported", () => {
  const start = edge.indexOf('body?.action === "admin_update_beneficiary"');
  const end = edge.indexOf('body?.action === "app_session"', start);
  const handler = edge.slice(start, end);
  assert.ok(handler.includes("if (body.pin_hash !== undefined || body.pin_salt !== undefined)"),
    "Credential verification must run only when PIN material is being changed");
  assert.ok(handler.includes("if (!validPin(body.new_pin))"),
    "Changing credential hashes without the corresponding new PIN must be rejected");
  assert.ok(handler.includes("verifyExistingPin(body.new_pin, verifiedPinSalt, verifiedPinHash"),
    "Account PIN rotation must verify the supplied PIN matches its hash and salt");
  assert.ok(handler.includes("findAppPrincipal(body.new_pin"),
    "Account PIN rotation must reject an already-used PIN");
  assert.ok(handler.includes("permissions = body.permissions as Record<string, unknown>"),
    "Permission-only updates must remain available without PIN rotation");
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


test("beneficiary permission and PIN updates use a compare-and-swap server snapshot", () => {
  const adminStart = edge.indexOf('if (body?.action === "admin_update_beneficiary"');
  const adminEnd = edge.indexOf('if (body?.action === "app_session")', adminStart);
  const adminHandler = edge.slice(adminStart, adminEnd);
  assert.match(adminHandler, /db\.rpc\("admin_update_beneficiary_if_unchanged"/);
  assert.match(adminHandler, /expectedPermissions = body\.expected_permissions/);
  assert.match(adminHandler, /p_expected_permissions:\s*expectedPermissions/);
  assert.match(adminHandler, /error\.code === "40001"/);
  assert.match(adminHandler, /db\.rpc\("admin_manage_beneficiary"/, "The legacy RPC remains only for the explicitly requested delete path");

  const teacherPin = functionBody(html, "async function showTeacherPin(idx)", "async function deleteTeacher(idx)");
  assert.match(teacherPin, /expected_permissions:\s*expectedPermissions/);
  const teacherEditor = functionBody(html, "async function saveTeacherPermissions()", "/* ============ Custom Users ============ */");
  assert.match(teacherEditor, /expected_permissions:\s*expectedPermissions/);
  const customEditor = functionBody(html, "async function toggleCustomMorningAssemblyPermission(idx)", "async function deleteCustomUser(idx)");
  assert.match(customEditor, /expected_permissions:\s*expectedPermissions/);

  const batchStart = edge.indexOf('if (body?.action === "app_sync_beneficiaries")');
  const batchEnd = edge.indexOf('if (body?.action === "app_duty_report_upsert")', batchStart);
  const batchHandler = edge.slice(batchStart, batchEnd);
  assert.match(batchHandler, /db\.rpc\("admin_update_beneficiary_if_unchanged"/);
  assert.match(batchHandler, /row\.expected_permissions === undefined/);
  assert.match(batchHandler, /permissions = \{ \.\.\.saved \}/);
  assert.match(batchHandler, /p_expected_permissions:\s*row\.expectedPermissions/);

  const ownPinStart = edge.indexOf('if (body?.action === "app_change_own_pin")');
  const ownPinEnd = edge.indexOf('if (body?.action === "app_get_own_offline_credential")', ownPinStart);
  const ownPinHandler = edge.slice(ownPinStart, ownPinEnd);
  assert.match(ownPinHandler, /db\.rpc\("admin_update_beneficiary_if_unchanged"/);
  assert.match(ownPinHandler, /p_expected_permissions:\s*current\.permissions/);

  assert.match(legacyRoleMigration, /create or replace function public\.admin_update_beneficiary_if_unchanged/);
  assert.match(legacyRoleMigration, /is distinct from p_expected_permissions/);
  assert.match(legacyRoleMigration, /using errcode = '40001'/);
  assert.match(legacyRoleMigration, /v_existing_permissions \|\| p_permissions/);
});


test("attendance and behavior default on for new teachers but can be explicitly revoked", () => {
  const modal = functionBody(html, 'id="teacherPermissionsModal"', 'id="adminModal"');
  for (const id of ["perm_p_attendance", "perm_p_behavior"]) {
    const control = modal.match(new RegExp('<input[^>]*id="' + id + '"[^>]*>'))?.[0];
    assert.ok(control, "Missing permission control: " + id);
    assert.doesNotMatch(control, /disabled/);
  }
  assert.doesNotMatch(modal, /متاح لجميع المعلمين/);

  const defaults = functionBody(html, "function buildTeacherPermissions(category)", "async function addNewTeacher()");
  assert.match(defaults, /attendance:\\s*true/);
  assert.match(defaults, /behavior:\\s*true/);

  const open = functionBody(html, "function openPermissionsModal(idx)", "function closePermissionsModal()");
  assert.match(open, /p\\.attendance !== false/);
  assert.match(open, /p\\.behavior !== false/);

  const save = functionBody(html, "async function saveTeacherPermissions()", "/* ============ Custom Users ============ */");
  assert.match(save, /nextPermissions\\.attendance = document\\.getElementById\\('perm_p_attendance'\\)\\.checked/);
  assert.match(save, /nextPermissions\\.behavior = document\\.getElementById\\('perm_p_behavior'\\)\\.checked/);
});
