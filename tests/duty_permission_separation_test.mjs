import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const dutyPolicy = await readFile(new URL("../supabase/functions/timetable-management/duty_report_access.ts", import.meta.url), "utf8");
const appDataPolicy = await readFile(new URL("../supabase/functions/student-affairs/app_data_gateway_policy.ts", import.meta.url), "utf8");
const timetable = await readFile(new URL("../supabase/functions/timetable-management/index.ts", import.meta.url), "utf8");
const adminDefaults = await readFile(new URL("../supabase/functions/_shared/admin_principal_policy.ts", import.meta.url), "utf8");

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing section: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing section boundary: ${end}`);
  return source.slice(from, to);
}

test("permission editor presents permanent daily duty and duty management separately", () => {
  const modal = section(html, 'id="teacherPermissionsModal"', 'id="generalModal"');
  assert.match(modal, /id="perm_p_duty"[\s\S]*المناوبة اليومية الدائمة/);
  assert.match(modal, /id="perm_p_dutyManagement"[\s\S]*إدارة المناوبة في لوحة التحكم/);
  const editor = section(html, "function readEditableTeacherPermission", "function openPermissionsModal");
  assert.match(editor, /duty: false, dutyManagement: true/);
  assert.match(editor, /key === 'duty' && typeof p\\.duty === 'boolean'[\\s\\S]*overrides\\[key\\][\\s\\S]*key === 'dutyManagement'/);
  const open = section(html, "function openPermissionsModal", "function closePermissionsModal");
  assert.match(open, /perm_p_dutyManagement.*dutyManagement/);
  const save = section(html, "async function saveTeacherPermissions()", "/* ============ Custom Users ============ */");
  assert.match(save, /nextPermissions\.duty = document\.getElementById\('perm_p_duty'\)\.checked/);
  assert.match(save, /nextPermissions\.dutyManagement = document\.getElementById\('perm_p_dutyManagement'\)\.checked/);
  assert.match(save, /dutyManagement: nextPermissions\.dutyManagement/);
});

test("the Dashboard's Duty tab requires dutyManagement, never the daily duty assignment", () => {
  const policy = section(html, "function canAccessAdminTab(key, user = activeUser)", "function grantTemporaryAdminAuth()");
  assert.match(policy, /if \(key === 'duty'\) return permissions\.dutyManagement === true/);
  assert.doesNotMatch(policy, /key === 'duty'.{0,100}permissions\.duty === true/);
  const adminDefaultsBlock = section(adminDefaults, "const ADDITIONAL_ADMIN_PERMISSION_DEFAULTS", "/** Apply explicit");
  assert.match(adminDefaultsBlock, /duty: false, dutyManagement: true/);
  const projection = section(adminDefaults, "for (const key of Object.keys(ADDITIONAL_ADMIN_PERMISSION_DEFAULTS))", "return result;");
  assert.match(projection, /key === "duty" && typeof permissions\.duty === "boolean"/);
  assert.match(projection, /key === "dutyManagement" && typeof overrides\.duty === "boolean"/);
  const permissionKeys = section(html, "function getAssignedAdminPermissionKeys(user = activeUser)", "function getSingleAdminPermission(");
  assert.match(permissionKeys, /key === 'duty' \? permissions\.dutyManagement === true/);
});

test("daily duty is available every school day and weekly duty only on its assigned day", () => {
  const duty = section(html, "function canManageDuty(user = activeUser)", "/* ============ Unified Duty Period Buttons ============ */");
  assert.match(duty, /permissions\.dutyManagement === true/);
  assert.match(duty, /function isTeacherAssignedToDutyToday/);
  assert.match(duty, /if \(user\.permissions\?\.duty === true\) return SCHOOL_DAYS\.includes\(weekday\)/);
  assert.match(duty, /return isTeacherOnDutyToday\(user\.name\)/);
  assert.match(duty, /if \\(user\\.permissions\\?\\.dutyToday === false\\) return false/);
  assert.match(duty, /function isWithinDutySchoolDay/);
  assert.match(duty, /now <= lastEnd \+ 30/);
  assert.match(duty, /function canTeacherUseDutyModule/);
});

test("the home duty card uses teacher assignment or a distinct manager grant", () => {
  const refresh = section(html, "function refreshDutyDashboardCard()", "function openDutyView()");
  assert.match(refresh, /canManageDuty\(activeUser\)/);
  assert.match(refresh, /canTeacherUseDutyModule\(activeUser\)/);
  assert.match(refresh, /const show = \(manager \|\| assignedTeacher\)/);
  assert.doesNotMatch(refresh, /permissions\?\.duty === true \|\| isGeneralAdminUser/);

  const open = section(html, "function openDutyView()", "function closeDutyView()");
  assert.match(open, /canManageDuty\(activeUser\)/);
  assert.match(open, /canTeacherUseDutyModule\(activeUser\)/);
  assert.doesNotMatch(open, /hasDutyPerm|permissions\?\.duty === true/);

  const schedule = section(html, "function startDistronDashboardStages()", "function renderAuthenticatedDashboardShell()");
  assert.match(schedule, /schedule\(10000,[\s\S]*refreshDutyDashboardCard\(\)/);
});

test("only duty managers can edit duty settings and review the administrative log", () => {
  const settings = section(html, "async function saveDutySettings()", "function renderDutyAdminReview()");
  assert.match(settings, /if \(!canManageDuty\(activeUser\)\)/);
  const panel = section(html, "function initDutyAdminPanel()", "async function saveDutySettings()");
  assert.match(panel, /if \(!canManageDuty\(activeUser\)\)/);
  const reviewList = section(html, "function renderDutyAdminReview()", "async function updateDutyRecordStatus(sel)");
  assert.match(reviewList, /if \\(!canManageDuty\\(activeUser\\)\\)/);
  const review = section(html, "async function updateDutyRecordStatus(sel)", "function exportDutyReportsCSV()");
  assert.match(review, /const isA = canManageDuty\(activeUser\)/);
  assert.doesNotMatch(review, /permissions\?\.duty\s*;/);
});

test("server-side duty report context treats daily duty as assignment, not management bypass", () => {
  const eligible = section(dutyPolicy, "export function isDutyReportEligibleOnDay", "function omanDateParts");
  assert.match(eligible, /permissions\.dutyManagement === true/);
  assert.match(eligible, /if \(permissions\.duty === true\) return true/);
  assert.match(eligible, /principalType !== "teacher"/);
  const periodStart = dutyPolicy.indexOf("export function canReadDutyReportPeriod");
  assert.notEqual(periodStart, -1);
  const period = dutyPolicy.slice(periodStart);
  assert.match(period, /permissions\.dutyManagement === true/);
  assert.match(period, /permissions\.duty !== true && assignedDutyDay/);
  assert.match(period, /current\.minutes >= start \+ grace && current\.minutes <= end/);
  const server = section(timetable, "async hasDutyReportAccess", "async canReadDutyReportContext");
  assert.match(server, /permissions\.dutyManagement === true/);
  assert.doesNotMatch(server, /if \(permissions\.duty === true\) return true/);
});

test("duty report data is schoolwide for managers and own-submission-only for reporters", () => {
  const dutyStart = appDataPolicy.indexOf('if (table === "duty_reports")');
  const dutyEnd = appDataPolicy.indexOf("\n  }\n\n  return false;", dutyStart);
  assert.notEqual(dutyStart, -1);
  assert.notEqual(dutyEnd, -1);
  const policy = appDataPolicy.slice(dutyStart, dutyEnd);
  assert.match(policy, /permissions\.dutyManagement === true/);
  assert.match(policy, /row\.reported_by[\s\S]*principal\.name/);
  assert.doesNotMatch(policy, /permissions\.duty === true &&[\s\S]*classes\.has/);
});
