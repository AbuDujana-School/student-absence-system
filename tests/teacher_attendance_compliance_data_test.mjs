import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../teacher-attendance-compliance-data.js", import.meta.url), "utf8");
const module = fs.readFileSync(new URL("../teacher-attendance-compliance.js", import.meta.url), "utf8");
function load() { const window = {}; vm.runInNewContext(source, { window }); return window.TeacherAttendanceComplianceData; }

test("server attendance rows are indexed by date, period and normalized class", () => {
  const saved = load().buildSavedAttendanceIndex([
    { date_str: "2026-11-20", class_name: "9/1", period: 2, teacher_name: "أحمد بن علي" },
    { date: "2026-11-20", className: " 9/2 ", period: 3, teacherName: "محمد" },
  ], "2026-11-20", "2026-11-20", "2026-11-20");
  assert.equal(saved.get("2026-11-20|2|9/1"), "احمدبنعلي");
  assert.equal(saved.get("2026-11-20|3|9/2"), "محمد");
  assert.equal(saved.size, 2);
});

test("attendance outside the selected window, future dates and invalid periods are ignored", () => {
  const saved = load().buildSavedAttendanceIndex([
    { date_str: "2026-11-19", class_name: "9/1", period: 1, teacher_name: "أ" },
    { date_str: "2026-11-21", class_name: "9/1", period: 1, teacher_name: "ب" },
    { date_str: "2026-11-20", class_name: "9/1", period: 9, teacher_name: "ج" },
  ], "2026-11-20", "2026-11-21", "2026-11-20");
  assert.equal(saved.size, 0);
});

test("missing server attendance payload fails closed instead of reporting every lesson as unrecorded", () => {
  assert.throws(() => load().buildSavedAttendanceIndex(undefined, "2026-11-20", "2026-11-20", "2026-11-20"), /لم يرسل الخادم سجلات الرصد/);
});


test("administrative compliance view renders independent prefixed controls without moving dashboard DOM", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const start = html.indexOf("async function teacherComplianceReportsView(from,to)");
  const end = html.indexOf("\nasync function studentAffairsReportsView", start);
  assert.ok(start >= 0 && end > start);
  const view = html.slice(start, end);
  assert.match(view, /arcTeachersActivityTableBody/);
  assert.match(view, /hostPrefix:'arc'/);
  assert.doesNotMatch(view, /dashboardTeachersActivity|appendChild\(panel\)|teacherActivityHome/);
});

test("compliance report UI resolves summary and controls within its selected host", () => {
  const module = fs.readFileSync(new URL("../teacher-attendance-compliance.js", import.meta.url), "utf8");
  assert.match(module, /function reportId\(id\)/);
  assert.match(module, /const setCount = \(id, value\) => \{ const el = reportElement\(id\)/);
  assert.match(module, /reportElement\("teachersActivityFrom"\)/);
  assert.match(module, /window\.printTeachersActivityPDF = printReport/);
});

test("server compliance action retrieves attendance sessions directly for the requested dates", () => {
  const server = fs.readFileSync(new URL("../supabase/functions/timetable-management/index.ts", import.meta.url), "utf8");
  const start = server.indexOf('if (body.action === "timetable_activity_report_data")');
  const end = server.indexOf('if (body.action === "timetable_teacher_weekly_get")', start);
  assert.ok(start >= 0 && end > start);
  const action = server.slice(start, end);
  assert.match(action, /db\.from\("attendance"\)/);
  assert.match(action, /\.gte\("date_str", dateFrom\)\.lte\("date_str", dateTo\)/);
  assert.match(action, /resolveTimetableTeacherName\(row\.teacher_name, row\.teacher_name, systemTeachers\)/);
  assert.match(action, /attendanceRows/);
});


test("dashboard and administrative compliance reports keep separate request and print state", () => {
  const module = fs.readFileSync(new URL("../teacher-attendance-compliance.js", import.meta.url), "utf8");
  assert.match(module, /requestIds:\s*\{\s*dashboard:\s*0,\s*arc:\s*0\s*\}/);
  assert.match(module, /reports:\s*\{\s*dashboard:\s*null,\s*arc:\s*null\s*\}/);
  assert.match(module, /state\.hostPrefix = options\?\.hostPrefix === "arc" \? "arc" : ""/);
  assert.match(module, /state\.reports\[hostKey\] = \{ report, token, body, scoped:/);
  assert.match(module, /saved\.token === currentToken\(\)/);
  assert.match(module, /saved\.body === reportElement\("teachersActivityTableBody"\)/);
});


test("absence and behavior report renderers target the administrative host without touching dashboard containers", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const absenceStart = html.indexOf("function renderReportsSection()");
  const printAbsenceStart = html.indexOf("function printHorizontalReport()");
  const behaviorStart = html.indexOf("function renderBehaviorReportsSection()");
  const printBehaviorStart = html.indexOf("function printHorizontalBehaviorReport()");
  assert.ok(absenceStart >= 0 && printAbsenceStart > absenceStart && behaviorStart > printAbsenceStart && printBehaviorStart > behaviorStart);
  const absence = html.slice(absenceStart, behaviorStart);
  const behavior = html.slice(behaviorStart, printBehaviorStart);
  assert.match(absence, /adminReportHostElement\('reportClassesContainer'\)/);
  assert.match(absence, /cb\.querySelector\('#' \+ gridId\)/);
  assert.match(behavior, /adminReportHostElement\('behaviorReportClassesContainer'\)/);
  assert.match(behavior, /cb\.querySelector\('#' \+ gridId\)/);
});


test("late, reserve, and morning-lateness reports use independent administrative controls and original printers", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const lateStart = html.indexOf("function getLateFollowupRows()");
  const lateEnd = html.indexOf("\nfunction resetLateFollowupReport", lateStart);
  assert.ok(lateStart >= 0 && lateEnd > lateStart);
  const late = html.slice(lateStart, lateEnd);
  assert.match(late, /adminReportHostElement\('lateReportFrom'\)/);
  assert.match(late, /adminReportHostElement\('lateFollowupReportBody'\)/);
  assert.match(late, /adminReportHostElement\('lateReportTotal'\)/);

  const reserveStart = html.indexOf("function initSubstitutionDistributionReport()");
  const reserveEnd = html.indexOf("\nfunction printSubstitutionDistributionReport()", reserveStart);
  assert.ok(reserveStart >= 0 && reserveEnd > reserveStart);
  const reserve = html.slice(reserveStart, reserveEnd);
  assert.match(reserve, /adminReportHostElement\('reserveDistributionFrom'\)/);
  assert.match(reserve, /adminReportHostElement\('reserveDistributionReportResults'\)/);
  assert.match(reserve, /adminReportHostElement\('reserveDistributionLoadBtn'\)/);

  const morningStart = html.indexOf("async function loadMorningAssemblyLatenessReport()");
  const morningEnd = html.indexOf("\nfunction printMorningAssemblyLatenessReport()", morningStart);
  assert.ok(morningStart >= 0 && morningEnd > morningStart);
  const morning = html.slice(morningStart, morningEnd);
  assert.match(morning, /adminReportHostElement\('morningAssemblyReportContainer'\)/);
  assert.match(morning, /adminReportHostElement\('morningAssemblyReportYear'\)/);
});

test("teacher compliance PDF keeps lesson class lists in school class order", () => {
  assert.match(module, /const classOrder = new Map\(\(typeof window\.sortClassesList === "function"/);
  assert.match(module, /slotEntries\.sort\(\(a,b\) =>/);
  assert.match(module, /a\[1\]\.date\.localeCompare\(b\[1\]\.date\)/);
});
