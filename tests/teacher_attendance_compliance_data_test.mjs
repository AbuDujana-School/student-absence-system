import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../teacher-attendance-compliance-data.js", import.meta.url), "utf8");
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
