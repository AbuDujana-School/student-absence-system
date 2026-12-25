const fs = require("node:fs");
const assert = require("node:assert/strict");

const editor = fs.readFileSync("exam-command-interactive-editor.js", "utf8");
const html = fs.readFileSync("exam-command.html", "utf8");
const sw = fs.readFileSync("sw.js", "utf8");
const index = fs.readFileSync("index.html", "utf8");

assert.match(editor, /function buildFreeDayPlan\(/, "free-day planner must exist");
assert.match(editor, /function confirmFreeDay\(/, "free-day confirmation must exist");
assert.match(editor, /data-editor-free-day-confirm/, "free-day action must use the two-click confirmation");
assert.match(editor, /ConstraintValidator\.isGradingReleaseDay\(teacher,day,getReleaseMap\(\)\)/,
  "automatic cover must never borrow an individual teacher from a shared correction group");
assert.match(editor, /ConstraintValidator\.isExcused\(teacher,day\)/,
  "automatic cover must reject a teacher with a day exception");
assert.match(editor, /state\?\.reserveTeacherAssignments/,
  "automatic cover must reject a teacher already assigned to reserve that day");
assert.match(editor, /state\?\.floorMonitorAssignments/,
  "automatic cover must reject a teacher already assigned as a floor monitor that day");
assert.match(editor, /assignmentsOnDate\(rows,id,day,new Set\(\)\)\.length/,
  "automatic cover must reject a teacher already monitoring a committee that day");
assert.match(editor, /candidateIssue\(teacher,target,rows,new Set\(\[String\(target\.uid\)\]\),slot\)===''/,
  "automatic cover must accept only candidates with no eligibility warning or override");
const confirmStart = editor.indexOf("function confirmFreeDay()");
const confirmEnd = editor.indexOf("function sendToStorage(", confirmStart);
assert.ok(confirmStart >= 0 && confirmEnd > confirmStart, "free-day save path must be isolated");
const confirm = editor.slice(confirmStart, confirmEnd);
assert.match(confirm, /saveRows\(rows,'edit',before,actionText\)/,
  "the free-day action must save through the existing edit-draft path");
assert.match(confirm, /await saveDraft\(\{atomicAssignmentMovement:true\}\)/,
  "the second confirmation click must save the edit draft without a third manual save click");
assert.doesNotMatch(confirm, /temporaryHoldIds\.add|runAutoAllocation|approve\(\)/,
  "free-day coverage must not send teachers to temporary hold, rerun the allocator, or approve silently");
assert.match(confirm, /لم تُمس مجموعة التصحيح/,
  "the audit entry must explicitly preserve the correction cohort");
assert.ok(html.includes("./exam-command-interactive-editor.js?v=20261222-cross-duty-rotation-2"));
assert.ok(sw.includes("./exam-command-interactive-editor.js?v=20261222-cross-duty-rotation-2"));
assert.ok(sw.includes("const CACHE_NAME = 'abudujana-app-v397'"));
assert.ok(sw.includes("const RUNTIME_CACHE = 'abudujana-static-v255'"));
assert.ok(index.includes('content="2026-12-25-authenticated-teacher-settings-reads-1"'));
assert.ok(index.includes('./sw.js?v=20261225-authenticated-teacher-settings-reads-1'));
console.log("Free-day auto-cover safety guards passed.");
