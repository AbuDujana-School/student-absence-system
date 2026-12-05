import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync("index.html", "utf8");

function blockBetween(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  assert.ok(start >= 0, `Missing source marker: ${startMarker}`);
  const end = html.indexOf(endMarker, start);
  assert.ok(end > start, `Missing end marker: ${endMarker}`);
  return html.slice(start, end);
}

const attendanceGrid = blockBetween("function renderClassesGrid()", "function openClassAttendance");
assert.ok(
  attendanceGrid.includes("${escapeHtml(formatClassName(c))}"),
  "Attendance class cards must HTML-escape class names before assigning innerHTML",
);

const behaviorGrid = blockBetween("function renderBehaviorClassesGrid()", "function getBehaviorTypesFromRecord");
assert.ok(
  behaviorGrid.includes("${escapeHtml(formatClassName(c))}"),
  "Behavior class cards must HTML-escape class names before assigning innerHTML",
);

const dutyGrid = blockBetween("function selectDutyPeriod(period)", "function updateDutySelectionCount");
assert.equal(
  (dutyGrid.match(/\$\{escapeHtml\(formatClassName\(cn\)\)\}/g) || []).length,
  3,
  "Duty class cards and both selection states must HTML-escape the class name",
);

assert.equal((html.match(/\$\{formatClassName\(c\)\}/g) || []).length, 0,
  "No raw class-name interpolation may remain in attendance or behavior templates");
assert.equal((html.match(/\$\{formatClassName\(cn\)\}/g) || []).length, 0,
  "No raw class-name interpolation may remain in duty templates");

console.log("Dynamic school class-name HTML escaping checks passed.");
const timetableDetails = blockBetween(
  "function timetableSelectTeacher(index) {",
  "async function timetableOpenOwnerSwitcher()",
);
assert.ok(
  timetableDetails.includes("'+timetableEsc(status)+'</p>"),
  "Imported timetable owner names must be HTML-escaped in the status label",
);
assert.equal(
  timetableDetails.includes("'+status+'</p>"),
  false,
  "A stored timetable owner name must never be inserted into HTML without escaping",
);

// Exercise the real renderer with a hostile stored teacher name. Keep the
// browser dependencies stubbed so this test runs without executing the app.
const timetableEscapeHelper = html.match(/function timetableEsc\(value\) \{[\s\S]*?\n\}/);
assert.ok(timetableEscapeHelper, "Timetable UI must define its HTML escaping helper");
const timetableEscape = vm.runInNewContext(`${timetableEscapeHelper[0]}; timetableEsc`);
const hostileOwnerName = '<img src=x onerror="alert(1)">';
const timetableDetailsTarget = { innerHTML: "" };
const timetableContext = {
  timetableImportPreview: {
    result: {
      teachers: [{
        sourceName: "sample.xlsx",
        matchedTeacherName: hostileOwnerName,
        matchedDepartmentName: "",
        records: [],
        aliases: [],
      }],
    },
  },
  timetableActiveImport: null,
  timetableSelectedTeacherIndex: 0,
  timetableRenderTeacherList() {},
  timetableEsc: timetableEscape,
  document: {
    getElementById(id) {
      assert.equal(id, "timetableTeacherDetails");
      return timetableDetailsTarget;
    },
  },
};
vm.createContext(timetableContext);
vm.runInContext(`${timetableDetails}\ntimetableSelectTeacher(0);`, timetableContext);
assert.ok(
  timetableDetailsTarget.innerHTML.includes("مالك الجدول: &lt;img src=x onerror=&quot;alert(1)&quot;&gt;"),
  "A hostile timetable owner name must be rendered as encoded text",
);
assert.equal(
  timetableDetailsTarget.innerHTML.includes(hostileOwnerName),
  false,
  "Raw HTML from a stored timetable owner name must not reach the details panel",
);
const activityStats = blockBetween(
  "async function loadStudentAffairsActivityStats()",
  "function printStudentAffairsActivityPdf()",
);
assert.ok(
  activityStats.includes("escapeHtml(error?.message||'تعذر تحميل التقرير.')"),
  "Server and network errors must be HTML-escaped before rendering in the activity panel",
);
assert.equal(
  activityStats.includes("String(error?.message||'تعذر تحميل التقرير.')"),
  false,
  "Raw server error messages must never be inserted into activity-panel HTML",
);
const savedImportList = blockBetween(
  "async function timetableLoadImports(options = {})",
  "async function timetableLoadSavedImport(importId)",
);
assert.ok(
  savedImportList.includes("timetableLoadSavedImport('+timetableInlineJson(item.id)+')"),
  "Saved timetable import IDs must be embedded as JSON-safe JavaScript arguments",
);
assert.equal(
  savedImportList.includes("timetableLoadSavedImport(\\'"),
  false,
  "HTML-only escaping must not be used as JavaScript-string escaping in inline handlers",
);

const timetableDetailsForActions = blockBetween(
  "function timetableSelectTeacher(index) {",
  "async function timetableOpenOwnerSwitcher()",
);
for (const action of ["timetableOpenEditor", "timetableDeleteRecord"]) {
  assert.ok(
    timetableDetailsForActions.includes(action + "('+timetableInlineJson(record.dbRecordId)+')"),
    action + " must receive its record ID through a JSON-safe inline argument",
  );
  assert.equal(
    timetableDetailsForActions.includes(action + "(\\'"),
    false,
    action + " must not place an HTML-escaped ID inside a quoted JavaScript string",
  );
}

const timetablePreview = blockBetween(
  "function timetableRenderDayPreview() {",
  "function timetableFindDayInText(sourceText) {",
);
assert.ok(
  timetablePreview.includes("data-day=\"'+timetableEsc(day.weekday)+'\""),
  "Imported weekday names must be escaped before entering HTML data attributes",
);
assert.equal(
  timetablePreview.includes("data-day=\"'+day.weekday+'\""),
  false,
  "Imported weekday names must never be interpolated raw into HTML attributes",
);

const inlineJsonHelper = html.match(/function timetableInlineJson\(value\) \{[\s\S]*?\n\}/);
assert.ok(inlineJsonHelper, "Timetable inline handlers must use a dedicated JSON-escaping helper");
const inlineJson = vm.runInNewContext(`${timetableEscapeHelper[0]}; ${inlineJsonHelper[0]}; timetableInlineJson`);
const hostileInlineValue = `x');alert(1);//\"<tag>&`;
const encodedInlineValue = inlineJson(hostileInlineValue);
const decodedInlineValue = encodedInlineValue
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&amp;/g, "&");
assert.equal(
  JSON.parse(decodedInlineValue),
  hostileInlineValue,
  "After HTML entity decoding, the inline argument must remain one valid JSON string literal",
);
