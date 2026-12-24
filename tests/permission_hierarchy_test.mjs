import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const additionalAdminPolicy = await readFile(new URL("../supabase/functions/_shared/admin_principal_policy.ts", import.meta.url), "utf8");
const studentAffairs = await readFile(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const morningLateness = await readFile(new URL("../supabase/functions/morning-assembly-lateness/index.ts", import.meta.url), "utf8");

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing section: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing boundary: ${end}`);
  return source.slice(from, to);
}

test("dashboard children require the dashboard parent; standalone reports do not", () => {
  const policy = section(html, "function canAccessAdminTab(key, user = activeUser)", "function grantTemporaryAdminAuth()");
  assert.match(policy, /DASHBOARD_CHILD_PERMISSION_KEYS\.includes\(key\) && !hasDashboardPermission\(user\)/);
  assert.match(policy, /if \(key === 'reports'\) return canAccessAnyReport\(user\)/);
  const entry = section(html, "function hasAdminPanelAccess(user = activeUser)", "function getSingleAdminPanelPermission(user = activeUser)");
  assert.match(entry, /canBypassDashboard\(user\) \|\| hasDashboardPermission\(user\)/);
  assert.doesNotMatch(entry, /adminRecords|report[A-Z]/);
});

test("the admin-records center is isolated from dashboard management but keeps its own analytics", () => {
  const center = section(html, "/* Administrative records center:", "</script>");
  assert.match(center, /function tab\(k\)\{return canAccessAdminTab\(k,activeUser\)\|\|\(isAdminRecordsCenterScopedAccess\(activeUser\)/);
  const panel = section(html, "function hasAdminPanelAccess(user = activeUser)", "function getSingleAdminPanelPermission(user = activeUser)");
  assert.doesNotMatch(panel, /isAdminRecordsCenterScopedAccess/);
});

test("new teachers retain default attendance and behavior while dashboard entry remains disabled", () => {
  const defaults = section(html, "function buildTeacherPermissions(category)", "async function addNewTeacher()");
  assert.match(defaults, /attendance: true, behavior: true, dashboard: false/);
});

test("additional administrators retain their existing dashboard by default but can be explicitly scoped", () => {
  assert.match(additionalAdminPolicy, /dashboard: true, studstats: true/);
  assert.match(additionalAdminPolicy, /if \(typeof overrides\[key\] === "boolean"\) result\[key\] = overrides\[key\] as boolean/);
  assert.match(html, /dashboard: nextPermissions\.dashboard/);
});

test("Student Affairs role assignments keep their own attendance and behavior scopes inside the records center", () => {
  assert.match(studentAffairs, /preserveAssignedStudentAffairsScope = adminRecordsCenterAccess && p\.permissions\?\.studentAffairs === true/);
  assert.match(studentAffairs, /adminRecordsCenterAccess && !preserveAssignedStudentAffairsScope/);
  const permissions = section(studentAffairs, "async function permissionsFor(", "async function hasStudentAffairsAccess");
  assert.match(permissions, /ownAttendanceUnique/);
  assert.match(permissions, /teamAttendanceUnique/);
  assert.match(permissions, /visitor/);
});

test("morning assembly report access uses its report grant, independently of recording", () => {
  assert.match(html, /const REPORT_PERMISSION_KEYS = \['reportMorningAssemblyLateness'/);
  assert.match(html, /function canViewMorningAssemblyLatenessReport\(user = activeUser\)\{?\s*return canAccessReport\('reportMorningAssemblyLateness', user\)/);
  assert.match(html, /function canViewMorningAssemblyLatenessCard\(\)[\s\S]*?if \(canViewMorningAssemblyLatenessReport\(activeUser\)\) return true/);
  assert.match(html, /صلاحية الاطلاع على التقرير فقط/);
  assert.match(morningLateness, /nonDutyPermission:principal\.permissions\.reportMorningAssemblyLateness === true,customPermission:principal\.permissions\.reportMorningAssemblyLateness === true/);
  assert.match(morningLateness, /principal\.permissions\.morningAssemblyLatenessNonDuty === true/);
});

test("Student Affairs remains lazy-loaded after primary login and keeps its original gate", () => {
  const login = section(html, "async function handleUserLogin(e)", "async function findUserByPinWithRecord(");
  assert.doesNotMatch(login, /saLogin\(/);
  assert.match(login, /void finalizeLoginState\(\)/);
  const entry = section(html, "async function openStudentAffairsView(fromHome = false)", "function closeStudentAffairsView()");
  assert.match(entry, /await saLogin\(\)/);
  assert.match(entry, /return; \/\/ saLogin initializes the module screen/);
  assert.match(entry, /activeUser\?\.permissions\?\.studentAffairs === true/);
});

test("all school teachers can record absence and behavior in any class", () => {
  const access = section(html, "function canAccessAttendance()", "async function checkAndEnforcePinChange()");
  assert.match(access, /if \(activeUser\.type === 'teacher'\) return true;/);
  assert.match(access, /if \(activeUser\.type === 'custom'\) return !!activeUser\.permissions\?\.attendance;/);
  assert.match(access, /if \(activeUser\.type === 'custom'\) return !!activeUser\.permissions\?\.behavior;/);
  assert.match(html, /id="perm_p_attendance"[^>]*checked disabled/);
  assert.match(html, /id="perm_p_behavior"[^>]*checked disabled/);
  assert.match(html, /nextPermissions\.attendance = true;/);
  assert.match(html, /nextPermissions\.behavior = true;/);
});


test("custom beneficiaries can be granted academic entry without gaining academic management", () => {
  assert.match(html, /id="perm_academicPerformance"/);
  assert.match(html, /academicPerformance: document\.getElementById\('perm_academicPerformance'\)\.checked/);
  const toggle = section(html, "async function toggleCustomAcademicPerformancePermission(idx)", "async function deleteCustomUser(idx)");
  assert.match(toggle, /principal_role: 'custom'/);
  assert.match(toggle, /action: 'admin_update_beneficiary'/);
  assert.match(toggle, /academicPerformance = enable/);
  assert.match(toggle, /للعرض فقط/);
});
