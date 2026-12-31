import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("../exam-command-interactive-editor.js", import.meta.url), "utf8");

function section(start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, "missing section: " + start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, "missing section boundary: " + end);
  return source.slice(from, to);
}

test("the shared HTML escaping helper encodes markup, attributes, quotes and apostrophes", () => {
  const start = source.indexOf("const esc = value =>");
  const end = source.indexOf("\n  const dateKey =", start);
  assert.ok(start >= 0 && end > start);
  const helper = source.slice(start, end);
  const esc = runInNewContext(helper + "\nesc", { SecurityUtils: undefined });
  assert.equal(
    esc('<img src=x onerror="alert(1)">&\''),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;",
  );
  assert.equal(esc(null), "");
  assert.equal(esc("9/1"), "9/1");
});

test("cross-duty dialog escapes every dynamic user, target and displaced-teacher value", () => {
  const dialog = section("function previewCrossDutyMovement(source,target)", "function captureCrossDutyUndoEntry(");
  for (const expression of [
    "esc(sourceName||source.teacherId)",
    "esc(dutyKindLabel(source.kind))",
    "esc(target.kind==='committee'?'لجنة رقم '+String(movementSeat(target.uid,target.slot)?.row?.committeeNum||target.uid):target.kind==='reserve'?'الاحتياط '+target.date+' · '+target.periodId:'مراقبة الدور '+target.date+' · '+target.periodId+' · '+target.subjectKey)",
    "esc(displaced)",
  ]) {
    assert.ok(dialog.includes(expression), "dynamic dialog value must be escaped: " + expression);
  }
  assert.match(dialog, /root\?\.insertAdjacentHTML\('beforeend',dialog\)/);
  assert.match(dialog, /nosemgrep: typescript\.react\.security\.audit\.react-unsanitized-method\.react-unsanitized-method/);
});

test("cross-day picker escapes all dynamic attributes, labels, warnings, dates and teacher names", () => {
  const picker = section("function showCrossDayTargetPicker(data,targetTeacherId,targetDate,choices)", "function matrixCardDropIssue(");
  for (const expression of [
    "esc(choice.uid)",
    "esc(choice.slot)",
    "esc(teacherName(occupant))",
    "esc(choice.warning)",
    "esc(committee)",
    "esc(stage)",
    "esc(row.subject||'المادة غير محددة')",
    "esc(row.start||'وقت غير محدد')",
    "esc(row.end||'')",
    "esc(teacherName(teacher))",
    "esc(targetDate)",
    "esc(dateKey(rowsCache.find(row=>String(row.uid)===String(data?.fromUid||''))?.date))",
  ]) {
    assert.ok(picker.includes(expression), "dynamic picker value must be escaped: " + expression);
  }
  assert.match(picker, /root\?\.insertAdjacentHTML\('beforeend',markup\)/);
  assert.match(picker, /nosemgrep: typescript\.react\.security\.audit\.react-unsanitized-method\.react-unsanitized-method/);
});
