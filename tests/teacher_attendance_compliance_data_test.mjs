import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../teacher-attendance-compliance.js", import.meta.url), "utf8");
const window = {};
const context = {
  window,
  document: { addEventListener() {}, getElementById() { return null; } },
  console,
};
vm.runInNewContext(source, context);
const buildIndex = window.TeacherAttendanceComplianceInternals?.buildSavedAttendanceIndex;
assert.equal(typeof buildIndex, "function", "compliance module must expose its pure attendance index builder");

test("compliance index uses server-fetched attendance rows and normalizes Arabic class names", () => {
  const index = buildIndex([
    { dateStr: "2026-11-20", className: "9/١", period: 1, teacherName: "أحمد بن علي" },
    { date_str: "2026-11-21", class_name: "9/1", period: 2, teacher_name: "محمد" },
    { dateStr: "2026-11-22", className: "9/1", period: 3, teacherName: "مستقبل" },
  ], "2026-11-20", "2026-11-21", "2026-11-28");
  assert.equal(index.get("2026-11-20|1|9/1"), "احمدبنعلي");
  assert.equal(index.get("2026-11-21|2|9/1"), "محمد");
  assert.equal(index.has("2026-11-22|3|9/1"), false);
});

test("compliance index ignores malformed rows and future attendance", () => {
  const index = buildIndex([
    null,
    { dateStr: "2026-11-20", className: "9/1", period: 1, teacherName: "معلم" },
    { dateStr: "2026-11-20", className: "", period: 2, teacherName: "معلم" },
    { dateStr: "2026-11-20", className: "9/1", period: 0, teacherName: "معلم" },
    { dateStr: "2026-11-29", className: "9/1", period: 3, teacherName: "معلم" },
  ], "2026-11-20", "2026-11-30", "2026-11-28");
  assert.equal(index.size, 1);
  assert.equal(index.get("2026-11-20|1|9/1"), "معلم");
});

test("the report no longer derives saved attendance from the browser's local db cache", () => {
  assert.match(source, /buildSavedAttendanceIndex\(data\.attendance, from, to, today\)/);
  assert.doesNotMatch(source, /Object\.entries\(db\?\.attendance\s*\|\|\s*\{\}\)/);
});
