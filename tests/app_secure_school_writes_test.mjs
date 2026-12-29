import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("index.html", "utf8");
const edge = readFileSync("supabase/functions/student-affairs/index.ts", "utf8");
const absenceReader = readFileSync("admin-comprehensive-absence-report-data.js", "utf8");
const writeTables = html.match(/const APP_DATA_GATEWAY_WRITE_TABLES\s*=\s*new Set\((\[[^;]+\])\);/);
assert.ok(writeTables, "Authenticated write-gateway table allowlist must be declared");
for (const table of ["teachers", "school_settings", "duty_reports"]) {
  assert.ok(writeTables[1].includes(`"${table}"`), `${table} must use the authenticated gateway`);
}

for (const table of ["teachers", "school_settings", "duty_reports"]) {
  const directRestWrite = new RegExp(`sb\\s*\\.\\s*from\\s*\\(\\s*["']${table}["']\\s*\\)\\s*\\.\\s*upsert`, "i");
  assert.doesNotMatch(html, directRestWrite, `${table} must not be written directly from the browser`);
}

const saveStart = html.indexOf("async function saveSystemDataToCloud(");
assert.ok(saveStart >= 0, "Cloud synchronization function must exist");
const saveEnd = html.indexOf("\nfunction forceSyncWithCloud(", saveStart);
assert.ok(saveEnd > saveStart, "Cloud synchronization function boundary must be found");
const saveBlock = html.slice(saveStart, saveEnd);
assert.ok(saveBlock.includes("appDataGatewayUpsert('teachers'") || saveBlock.includes('appDataGatewayUpsert("teachers"') || saveBlock.includes("robustUpsert('teachers'"), "Teacher profile sync must use the protected upsert adapter");
assert.ok(saveBlock.includes("robustUpsert('duty_reports'"), "Duty reports must use the protected upsert adapter");
assert.ok(saveBlock.includes("action: 'admin_pin_sync'"), "Legacy PIN migration must use the protected server action");
assert.doesNotMatch(saveBlock, /sb\s*\.\s*from\s*\(\s*["']school_settings["']\s*\)/, "Administrator PIN must not be written through public PostgREST");

const pinAction = html.slice(html.indexOf("async function saveNewAdminPin()"), html.indexOf("async function executeFullReset()", html.indexOf("async function saveNewAdminPin()")));
assert.ok(pinAction.includes("action: 'admin_rotate_pin'"), "PIN rotation must use the dedicated server-side action");

const selfPinStart = html.indexOf("async function submitNewTeacherPin()");
const selfPinEnd = html.indexOf("\n\n/* ============ Navigation", selfPinStart);
assert.ok(selfPinStart >= 0 && selfPinEnd > selfPinStart, "Normal teacher PIN change handler must exist");
const selfPin = html.slice(selfPinStart, selfPinEnd);
assert.ok(selfPin.includes("action: 'teacher_change_own_pin'"), "Normal teacher PIN change must use the verified self-service action");
assert.equal(selfPin.includes("dirtySets.teachers.add"), false, "Normal teacher PIN change must not enqueue a generic teacher-profile write");
assert.equal(selfPin.includes("saveSystemDataToCloud"), false, "Normal teacher PIN change must not use generic school-data sync");

const forcedTeacherStart = html.indexOf("async function submitForcedPinChange()");
const forcedTeacherEnd = html.indexOf("async function submitForcedAdminPinChange()", forcedTeacherStart);
assert.ok(forcedTeacherStart >= 0 && forcedTeacherEnd > forcedTeacherStart, "Forced teacher PIN handler must exist");
const forcedTeacher = html.slice(forcedTeacherStart, forcedTeacherEnd);
assert.ok(forcedTeacher.includes("action: 'teacher_rotate_own_pin'"), "Forced teacher PIN must use its own authenticated server action");
assert.equal(forcedTeacher.includes("dirtySets.teachers.add"), false, "Forced teacher PIN must not enqueue a generic teacher-profile write");
assert.equal(forcedTeacher.includes("saveSystemDataToCloud"), false, "Forced teacher PIN must not use generic school-data sync");

const forcedAdminStart = html.indexOf("async function submitForcedAdminPinChange()");
const forcedAdminEnd = html.indexOf("async function isPinTaken(", forcedAdminStart);
assert.ok(forcedAdminStart >= 0 && forcedAdminEnd > forcedAdminStart, "Forced administrator PIN handler must exist");
const forcedAdmin = html.slice(forcedAdminStart, forcedAdminEnd);
assert.ok(forcedAdmin.includes("action: 'admin_force_rotate_pin'"), "Default administrator PIN must use the default-only server action");
assert.equal(forcedAdmin.includes("dirtySets.admin_pin = true"), false, "Forced administrator PIN must not enqueue a generic settings write");
assert.equal(forcedAdmin.includes("saveSystemDataToCloud"), false, "Forced administrator PIN must not use generic school-data sync");

const voluntaryEdgeStart = edge.indexOf('body?.action === "teacher_change_own_pin"');
const voluntaryEdgeEnd = edge.indexOf('body?.action === "teacher_rotate_own_pin"', voluntaryEdgeStart);
assert.ok(voluntaryEdgeStart >= 0 && voluntaryEdgeEnd > voluntaryEdgeStart, "Voluntary teacher PIN server action must exist");
const voluntaryEdge = edge.slice(voluntaryEdgeStart, voluntaryEdgeEnd);
assert.ok(voluntaryEdge.includes("verifyExistingPin(currentPin"), "Voluntary teacher PIN action must verify the existing PIN on the server");
assert.ok(voluntaryEdge.includes("legacyPeppers.pbkdf2"), "New teacher PIN verifier must use the server-managed compatibility pepper");
assert.ok(voluntaryEdge.includes("app_rotate_own_teacher_pin"), "Teacher PIN update must use the narrow server-only database function");
assert.equal(voluntaryEdge.includes("body.pin_hash"), false, "The browser must not supply the new teacher PIN verifier");

const forcedEdgeStart = edge.indexOf('body?.action === "teacher_rotate_own_pin"');
const forcedEdgeEnd = edge.indexOf('body?.action === "admin_save_student_roster"', forcedEdgeStart);
assert.ok(forcedEdgeStart >= 0 && forcedEdgeEnd > forcedEdgeStart, "Forced teacher PIN server action must exist");
const forcedEdge = edge.slice(forcedEdgeStart, forcedEdgeEnd);
assert.ok(forcedEdge.includes("principal.mustChangePin !== true"), "Forced teacher PIN action must require a pending forced-change flag");
assert.ok(forcedEdge.includes("legacyPeppers.pbkdf2"), "Forced teacher PIN verifier must be generated by the server");

const absenceCallStart = html.indexOf("async function loadComprehensiveAbsenceReportData(");
const absenceCallEnd = html.indexOf("async function refreshComprehensiveAbsenceReport(", absenceCallStart);
assert.ok(absenceCallStart >= 0 && absenceCallEnd > absenceCallStart, "Comprehensive absence report loader must exist");
const absenceCall = html.slice(absenceCallStart, absenceCallEnd);
assert.ok(absenceCall.includes("action:'admin_comprehensive_absence_report_range'"), "Comprehensive absence report must use its permission-checked server action");
assert.ok(absenceCall.includes("appAuthRequest("), "Comprehensive absence report must use the authenticated app session");
assert.ok(absenceCall.includes("action:'admin_comprehensive_absence_report_authorize'"), "Cached absence reports must revalidate the current server permission");
assert.ok(absenceCall.includes("actorKey"), "Cached absence reports must be bound to the current account identity");
assert.ok(absenceCall.includes("error?.status>=400&&error?.status<500"), "Report client errors and authorization denials must not fall back to local attendance data");
assert.equal(/AdminAttendanceReportData\.fetchRange\(\{baseUrl:SUPABASE_URL/.test(absenceCall), false, "Comprehensive absence report must not pass public REST credentials");

assert.doesNotMatch(absenceReader, /\/rest\/v1\/attendance|XMLHttpRequest|SUPABASE_URL/, "The absence reader must never issue public PostgREST requests");
assert.ok(absenceReader.includes("fetchPage"), "The absence reader must accept only the authenticated page provider");
assert.ok(edge.includes('body?.action === "admin_comprehensive_absence_report_range"'), "The server-side absence report action must exist");
assert.ok(edge.includes('body?.action === "admin_comprehensive_absence_report_authorize"'), "The cached-report authorization endpoint must exist");
assert.ok(edge.includes("hasComprehensiveAbsenceReportAccess(principal)"), "The server must check the report-specific grant");
assert.ok(edge.includes('.gte("date_str", fromDate)') && edge.includes('.lte("date_str", toDate)'), "The server query must be bounded by the requested date range");

console.log("Sensitive school-table writes and all forced PIN changes use authenticated server actions.");
