import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../admin-school-day-pulse-data.js", import.meta.url), "utf8");
const context = { window: {} };
vm.runInNewContext(source, context);
const pulse = context.window.AdminSchoolDayPulseData;

test("attendance counts each absent student once per class while retaining every period", () => {
  const db = {
    attendance: {
      "2026-12-01_9/1_p1": {
        date: "2026-12-01", className: "9/1", period: 1, teacher: "معلم 1",
        timestamp: "2026-12-01T04:10:00Z",
        records: { "طالب أ": { status: "absent", reason: "بعذر" }, "طالب ب": "present" }
      },
      "2026-12-01_9/1_p2": {
        date: "2026-12-01", className: "9/1", period: 2, teacher: "معلم 2",
        timestamp: "2026-12-01T05:10:00Z",
        records: { "طالب أ": { status: "absent" }, "طالب ج": "escape" }
      },
      "2026-12-01_9/2_p2": {
        date: "2026-12-01", className: "9/2", period: 2, teacher: "معلم 3",
        timestamp: "2026-12-01T05:12:00Z",
        records: { "طالب د": "escape" }
      },
      "2026-11-30_9/2_p1": {
        date: "2026-11-30", className: "9/2", period: 1,
        records: { "طالب هـ": "absent" }
      }
    },
    students: { "9/1": ["طالب أ", "طالب ب", "طالب ج"], "9/2": ["طالب د", "طالب هـ"] }
  };
  const rows = pulse.collectAttendance(db, "2026-12-01");
  assert.equal(rows.absent.length, 1);
  assert.deepEqual(Array.from(rows.absent[0].periods), [1, 2]);
  assert.equal(rows.escape.length, 2);
  assert.equal(rows.sessionCount, 3);
  assert.equal(rows.denominator, 5);
  assert.equal(rows.ready, true);
  assert.equal(rows.latestTimestamp, "2026-12-01T05:12:00Z");
});

test("behavior adapter keeps type, class and period details from saved behavior records", () => {
  const db = {
    behaviors: {
      "2026-12-01_9/1_p2": {
        date: "2026-12-01", className: "9/1", period: 2, teacher: "المعلم الراصد",
        timestamp: "2026-12-01T05:15:00Z",
        records: {
          "طالب أ": { types: ["talking", "homework"], note: "ملاحظة محفوظة" },
          "طالب ب": { types: ["normal"] }
        }
      }
    }
  };
  const rows = pulse.collectBehavior(db, "2026-12-01", value => ({
    types: Array.isArray(value.types) ? value.types : [],
    note: value.note || ""
  }));
  assert.equal(rows.rows.length, 2);
  assert.deepEqual(Array.from(rows.rows.map(row => row.type).sort()), ["homework", "talking"]);
  assert.equal(rows.rows[0].className, "9/1");
  assert.equal(rows.rows[0].period, 2);
  assert.equal(rows.rows[0].teacher, "المعلم الراصد");
  assert.equal(rows.latestTimestamp, "2026-12-01T05:15:00Z");
});

test("schedule resolves current lesson from saved times and labels the configured long third-to-fourth break", () => {
  const periods = [
    { start: "07:30", end: "08:15" },
    { start: "08:20", end: "09:05" },
    { start: "09:20", end: "10:10" },
    { start: "10:35", end: "11:20" }
  ];
  const names = { 1: "الحصة الأولى", 2: "الحصة الثانية", 3: "الحصة الثالثة", 4: "الحصة الرابعة" };
  const current = pulse.resolveSchedule(periods, 8 * 60 + 30, true, value => String(value), names);
  assert.equal(current.valid, true);
  assert.equal(current.state.kind, "current");
  assert.equal(current.state.title, "الحصة الثانية");
  assert.equal(current.state.progress, 22);

  const recess = pulse.resolveSchedule(periods, 10 * 60 + 20, true, value => String(value), names);
  assert.equal(recess.state.kind, "break");
  assert.equal(recess.state.title, "الفسحة المدرسية");
  assert.equal(recess.state.remaining, 15);
});

test("invalid or overlapping period times do not invent a current lesson", () => {
  const result = pulse.resolveSchedule([
    { start: "08:30", end: "09:15" },
    { start: "09:00", end: "09:45" }
  ], 8 * 60 + 45, true, String, {});
  assert.equal(result.valid, false);
  assert.equal(result.state.kind, "invalid");
  assert.equal(result.state.title, "الحصة الحالية غير محددة");
});

test("class coverage is scoped to the currently running period only", () => {
  const attendance = {
    sessions: [
      { className: "9/1", period: 1, teacher: "معلم أول", timestamp: "2026-12-01T04:00:00Z" },
      { className: "9/1", period: 2, teacher: "معلم ثان", timestamp: "2026-12-01T05:00:00Z" },
      { className: "9/2", period: 1, teacher: "معلم ثالث", timestamp: "2026-12-01T04:05:00Z" }
    ]
  };
  const coverage = pulse.collectClassCoverage(["9/1", "9/2", "9/3"], attendance, "2026-12-01", 2, true);
  assert.equal(coverage.total, 3);
  assert.equal(coverage.recordedCount, 1);
  assert.equal(coverage.remainingCount, 2);
  assert.equal(coverage.recorded[0].teacher, "معلم ثان");
  assert.deepEqual(Array.from(coverage.remaining.map(row => row.className)), ["9/2", "9/3"]);
});

test("teacher absence details combine saved reserve assignments with confirmed duty absence reports only", () => {
  const archive = [
    { assignmentDate: "2026-12-01", absentTeacherName: "معلم أ", absentTeacherDepartment: "العلوم", period: 2, className: "9/1", substituteTeacherName: "بديل أ", status: "confirmed", subject: "الفيزياء" },
    { assignmentDate: "2026-12-01", absentTeacherName: "معلم أ", absentTeacherDepartment: "العلوم", period: 3, className: "9/2", substituteTeacherName: "بديل ب", status: "assigned", subject: "الكيمياء" },
    { assignmentDate: "2026-12-01", absentTeacherName: "ملغى", period: 1, className: "9/3", status: "cancelled" },
    { assignmentDate: "2026-11-30", absentTeacherName: "أمس", period: 1, className: "9/4", status: "assigned" }
  ];
  const duty = [
    { date: "2026-12-01", teacherName: "معلم ب", className: "10/1", period: 1, status: "absence", reportedBy: "المناوب" },
    { date: "2026-12-01", teacherName: "معلم ج", className: "10/2", period: 2, status: "late", reportedBy: "المناوب" }
  ];
  const teachers = [
    { name: "معلم ب", permissions: { category: "الرياضيات" } }
  ];
  const result = pulse.collectTeacherAbsences(archive, duty, teachers, "2026-12-01");
  assert.equal(result.length, 2);
  const science = result.find(row => row.name === "معلم أ");
  assert.equal(science.department, "العلوم");
  assert.equal(science.assignments.length, 2);
  assert.equal(science.hasReserve, true);
  const math = result.find(row => row.name === "معلم ب");
  assert.equal(math.department, "الرياضيات");
  assert.equal(math.reports.length, 1);
  assert.equal(math.hasReserve, false);
  assert.equal(result.some(row => row.name === "ملغى" || row.name === "معلم ج"), false);
});

test("teacher late metric counts unique teachers rather than the number of reports", () => {
  assert.equal(pulse.countUniqueLateTeachers([
    { teacher_name: "معلم أ" }, { teacher_name: "معلم أ" }, { teacher_name: "معلم ب" }
  ]), 2);
});


test("School Day Pulse loads the real data adapter and avoids hard-coded sample metrics", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../admin-school-day-pulse.css", import.meta.url), "utf8");
  assert.match(html, /admin-school-day-pulse-data\.js/);
  assert.match(html, /admin-school-day-pulse\.css/);
  assert.match(html, /p\.attendanceToday\.absent\.length/);
  assert.match(html, /p\.behaviorToday\.rows\.length/);
  assert.match(html, /classCoverage\.recordedCount/);
  assert.match(html, /timetable_substitution_report/);
  assert.match(html, /'lateTeachers'/);
  assert.match(html, /'absentTeachers'/);
  assert.match(html, /'classAttendance'/);
  assert.match(html, /data-pulse-detail/);
  assert.doesNotMatch(html, /توجد أوقات متداخلة أو غير مرتبة في إعدادات الجدول/);
  assert.doesNotMatch(html, /توقيت سلطنة عُمان|THE SCHOOL DAY|توقيت مسقط/);
  assert.match(html, /'#1E3A8A'/);
  assert.match(html, /'#881337'/);
  assert.match(html, /'#78350F'/);
  assert.match(html, /'#9A3412'/);
  assert.match(html, /'#064E3B'/);
  assert.match(html, /'#134E4A'/);
  assert.match(css, /@media\(min-width:560px\)/);
  assert.match(css, /@media\(min-width:1024px\)/);
});

test("School Day Pulse details close from the backdrop and Escape before closing the admin center", () => {
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /if\(e\.target===detailDialog&&!detailDialog\.classList\.contains\('hidden'\)\)\{detailDialog\.classList\.add\('hidden'\);return;\}/);
  assert.match(html, /if\(detailDialog&&!detailDialog\.classList\.contains\('hidden'\)\)detailDialog\.classList\.add\('hidden'\);else close\(\);/);
});
