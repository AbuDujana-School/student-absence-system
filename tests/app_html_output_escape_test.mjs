import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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
