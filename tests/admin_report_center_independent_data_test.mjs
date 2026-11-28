import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const compliance = fs.readFileSync(new URL("../teacher-attendance-compliance.js", import.meta.url), "utf8");
const endpoint = fs.readFileSync(new URL("../supabase/functions/timetable-management/index.ts", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("compliance report uses the server attendance snapshot, not a possibly stale dashboard cache", () => {
  assert.match(compliance, /Array\.isArray\(data\.attendance\)/);
  assert.doesNotMatch(compliance, /Object\.entries\(db\?\.attendance\s*\|\|\s*\{\}\)/);
});

test("authenticated timetable report fetches saved registers for the requested date range", () => {
  const start = endpoint.indexOf('if (body.action === "timetable_activity_report_data")');
  const end = endpoint.indexOf('if (body.action === "timetable_teacher_weekly_get")', start);
  assert.ok(start >= 0 && end > start);
  const action = endpoint.slice(start, end);
  assert.match(action, /db\.from\("attendance"\)/);
  assert.match(action, /\.gte\("date_str", dateFrom\)/);
  assert.match(action, /\.lte\("date_str", dateTo\)/);
  assert.match(action, /attendance,\s*\}\);/);
});

test("administrative report action remains read-only and keeps the original compliance PDF renderer", () => {
  const start = html.indexOf("async function reportAction(k,from,to)");
  const end = html.indexOf("\nfunction statsView()", start);
  assert.ok(start >= 0 && end > start);
  const action = html.slice(start, end);
  assert.match(action, /teacherComplianceReportsView\(from,to\)/);
  assert.match(compliance, /window\.printTeachersActivityPDF = printReport/);
});
