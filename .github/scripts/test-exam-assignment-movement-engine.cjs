const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const engineSource = fs.readFileSync("exam-command-assignment-movement-engine.js", "utf8");
const editor = fs.readFileSync("exam-command-interactive-editor.js", "utf8");
const html = fs.readFileSync("exam-command.html", "utf8");
const sw = fs.readFileSync("sw.js", "utf8");
const index = fs.readFileSync("index.html", "utf8");
const cloud = fs.readFileSync("exam-command-cloud.js", "utf8");
const edge = fs.readFileSync("supabase/functions/exam-control/index.ts", "utf8");
const payloadValidator = fs.readFileSync("supabase/functions/exam-control/payload-validation.ts", "utf8");
const printCenter = fs.readFileSync("exam-command-print-center.js", "utf8");
const browserTests = fs.readFileSync("tests/exam_control_browser.spec.cjs", "utf8");

const context = { window: {} };
vm.runInNewContext(engineSource, context, { filename: "exam-command-assignment-movement-engine.js" });
const engine = context.window.ExamAssignmentMovementEngine;
assert.ok(engine, "The isolated movement engine must expose its public command API");
assert.equal(engine.version, "1.0.0");

const people = ["A","B","C","D","E"].map(id => ({ id, name: "Teacher " + id }));
const makeRows = (count = 5) => Array.from({ length: count }, (_, index) => ({
  uid: "committee-" + (index + 1),
  examId: "exam-" + (index + 1),
  stageId: "grade9",
  grade: "تاسع",
  committeeNum: index + 1,
  committeeLabel: "لجنة رقم " + (index + 1),
  date: "2026/12/20",
  subject: "اللغة العربية",
  start: "08:00",
  end: "10:00",
  startMin: 480,
  endMin: 600,
  periodId: "1",
  inv1Id: people[index]?.id || null,
  inv2Id: null,
  inv1: people[index] ? { ...people[index] } : null,
  inv2: null
}));
const id = (rows, index, slot = "inv1") => engine.seatId(rows[index].uid, slot);
const clone = value => JSON.parse(JSON.stringify(value));
const assignmentId = (row, slot = "inv1") => row[slot]?.id || null;
const immutableRows = rows => Array.from(rows, row => {
  const copy = { ...row };
  delete copy.inv1; delete copy.inv2; delete copy.inv1Id; delete copy.inv2Id;
  return copy;
});
const assertAuthorizedDiff = (before, after, authorizedSeatIds) => {
  assert.deepEqual(immutableRows(after), immutableRows(before),
    "Dates, periods, subjects, committee identity and every non-assignment field must remain unchanged");
  const allowed = new Set(authorizedSeatIds);
  const changed = [];
  for (let i = 0; i < before.length; i++) {
    for (const slot of ["inv1", "inv2"]) {
      const beforeId = assignmentId(before[i], slot);
      const afterId = assignmentId(after[i], slot);
      if (beforeId !== afterId) changed.push(engine.seatId(before[i].uid, slot));
    }
  }
  assert.deepEqual(changed.sort(), [...allowed].sort(),
    "Only the explicitly authorized seat IDs may change");
};

// Stable identity belongs to the seat, not its current teacher or date display.
{
  const rows = makeRows(2);
  const first = id(rows, 0);
  rows[0].inv1 = { id: "other-teacher" };
  assert.equal(engine.seatId(rows[0].uid, "inv1"), first);
  assert.notEqual(engine.seatId(rows[0].uid, "inv2"), first);
  assert.notEqual(engine.seatId(rows[1].uid, "inv1"), first);
}

// SWAP exchanges exactly two occupied core-stage seats.
{
  const rows = makeRows(2);
  const command = engine.buildCommand("SWAP", {
    firstSeatId: id(rows, 0), secondSeatId: id(rows, 1)
  }, rows, 41);
  assert.equal(command.ok, true);
  assert.equal(command.command.expectedVersion, 41);
  assert.equal(command.command.authorizedSeatIds.length, 2);
  const applied = engine.applyCommand(rows, command.command, people);
  assert.equal(applied.ok, true);
  assert.equal(assignmentId(applied.rows[0]), "B");
  assert.equal(assignmentId(applied.rows[1]), "A");
  assertAuthorizedDiff(rows, applied.rows, command.command.authorizedSeatIds);

  const tampered = clone(command.command);
  tampered.assignments[0].seatId = id(makeRows(3), 2);
  assert.equal(engine.applyCommand(rows, tampered, people).ok, false,
    "A command that writes outside the authorized seat set must be rejected");
}

// Assigning a teacher from the available pool to an occupied seat requires explicit standby.
{
  const rows = makeRows(2);
  const missing = engine.buildCommand("ASSIGN", {
    targetSeatId: id(rows, 1), assignedTeacherId: "E"
  }, rows, 23);
  assert.equal(missing.ok, false);
  const assignment = engine.buildCommand("ASSIGN", {
    targetSeatId: id(rows, 1), assignedTeacherId: "E",
    displacedDestination: "temporary-hold"
  }, rows, 23);
  assert.equal(assignment.ok, true);
  assert.equal(assignment.command.targetSeatId, id(rows, 1));
  assert.equal(assignment.command.assignedTeacherId, "E");
  assert.deepEqual(Array.from(assignment.command.heldTeacherIds), ["B"]);
  const applied = engine.applyCommand(rows, assignment.command, people);
  assert.equal(applied.ok, true);
  assert.equal(assignmentId(applied.rows[1]), "E");
  assert.equal(assignmentId(applied.rows[0]), "A");
  assertAuthorizedDiff(rows, applied.rows, assignment.command.authorizedSeatIds);
  const emptyRows = makeRows(2);
  emptyRows[1].inv1 = null; emptyRows[1].inv1Id = null;
  const emptyAssignment = engine.buildCommand("ASSIGN", {
    targetSeatId: id(emptyRows, 1), assignedTeacherId: "E"
  }, emptyRows, 24);
  assert.equal(emptyAssignment.ok, true);
  assert.deepEqual(Array.from(emptyAssignment.command.heldTeacherIds), []);
}

// An occupied MOVE target cannot be applied until the displaced teacher has an explicit destination.
{
  const rows = makeRows(2);
  const missing = engine.buildCommand("MOVE", {
    sourceSeatId: id(rows, 0), targetSeatId: id(rows, 1)
  }, rows, 41);
  assert.equal(missing.ok, false);

  const hold = engine.buildCommand("MOVE", {
    sourceSeatId: id(rows, 0), targetSeatId: id(rows, 1),
    displacedDestination: "temporary-hold"
  }, rows, 41);
  assert.equal(hold.ok, true);
  assert.deepEqual(Array.from(hold.command.heldTeacherIds), ["B"]);
  assert.equal(hold.command.sourceSeatId, id(rows, 0));
  assert.equal(hold.command.targetSeatId, id(rows, 1));
  assert.equal(hold.command.displacedDestination, "temporary-hold");
  const applied = engine.applyCommand(rows, hold.command, people);
  assert.equal(applied.ok, true);
  assert.equal(assignmentId(applied.rows[0]), null);
  assert.equal(assignmentId(applied.rows[1]), "A");
  assertAuthorizedDiff(rows, applied.rows, hold.command.authorizedSeatIds);

  const sourceSeatMove = engine.buildCommand("MOVE", {
    sourceSeatId: id(rows, 0), targetSeatId: id(rows, 1),
    displacedDestination: "source-seat"
  }, rows, 41);
  assert.equal(sourceSeatMove.ok, true);
  const swapped = engine.applyCommand(rows, sourceSeatMove.command, people);
  assert.equal(assignmentId(swapped.rows[0]), "B");
  assert.equal(assignmentId(swapped.rows[1]), "A");
}

// A MOVE into an empty target leaves only the source seat vacant.
{
  const rows = makeRows(2);
  rows[1].inv1 = null; rows[1].inv1Id = null;
  const move = engine.buildCommand("MOVE", {
    sourceSeatId: id(rows, 0), targetSeatId: id(rows, 1)
  }, rows, 9);
  assert.equal(move.ok, true);
  const applied = engine.applyCommand(rows, move.command, people);
  assert.equal(applied.ok, true);
  assert.equal(assignmentId(applied.rows[0]), null);
  assert.equal(assignmentId(applied.rows[1]), "A");
  assertAuthorizedDiff(rows, applied.rows, move.command.authorizedSeatIds);
}

// ROTATE supports 3 and 5 seats, in either direction, as one all-or-nothing command.
for (const count of [3, 5]) {
  const rows = makeRows(count);
  const seatIds = rows.map(row => engine.seatId(row.uid, "inv1"));
  for (const direction of ["forward", "reverse"]) {
    const command = engine.buildCommand("ROTATE", { seatIds, direction }, rows, 17);
    assert.equal(command.ok, true);
    const applied = engine.applyCommand(rows, command.command, people);
    assert.equal(applied.ok, true);
    const ids = applied.rows.map(row => assignmentId(row));
    const expected = direction === "forward"
      ? [people[count - 1].id, ...people.slice(0, count - 1).map(person => person.id)]
      : [...people.slice(1, count).map(person => person.id), people[0].id];
    assert.deepEqual(Array.from(ids), expected);
    assertAuthorizedDiff(rows, applied.rows, seatIds);
    const tamperedRotation = clone(command.command);
    tamperedRotation.assignments[0].assignedTeacherId = "A";
    assert.equal(engine.applyCommand(rows, tamperedRotation, people).ok, false,
      "ROTATE must reject a mapping which does not match its selected direction");
  }
}

// Targeted UNDO reverses only the original command seats, preserves unrelated edits and rejects a changed affected seat.
{
  const rows = makeRows(5);
  const seatIds = rows.slice(0, 3).map(row => engine.seatId(row.uid, "inv1"));
  const originalIds = rows.slice(0, 3).map(row => assignmentId(row));
  const command = engine.buildCommand("ROTATE", { seatIds, direction: "forward" }, rows, 40);
  assert.equal(command.ok, true);
  const applied = engine.applyCommand(rows, command.command, people);
  assert.equal(applied.ok, true);
  const withUnrelatedEdit = clone(applied.rows);
  withUnrelatedEdit[4].committeeLabel = "تعديل مستقل خارج نطاق الحركة";
  const undo = engine.buildUndoCommand(command.command, withUnrelatedEdit, 41);
  assert.equal(undo.ok, true);
  assert.equal(undo.command.operationType, "UNDO");
  assert.equal(undo.command.expectedVersion, 41);
  assert.deepEqual(Array.from(undo.command.authorizedSeatIds), seatIds);
  const reversed = engine.applyCommand(withUnrelatedEdit, undo.command, people);
  assert.equal(reversed.ok, true);
  assert.deepEqual(Array.from(reversed.rows.slice(0, 3).map(row => assignmentId(row))), originalIds);
  assert.equal(reversed.rows[4].committeeLabel, "تعديل مستقل خارج نطاق الحركة");
  assertAuthorizedDiff(withUnrelatedEdit, reversed.rows, seatIds);

  const stale = clone(applied.rows);
  stale[0].inv1 = { id: "E", name: "Teacher E" };
  stale[0].inv1Id = "E";
  assert.equal(engine.buildUndoCommand(command.command, stale, 41).ok, false,
    "Undo must reject if an affected seat changed after the original movement");
}
 
// Grade 12 never enters the 9–11 command surface.
{
  const rows = makeRows(2);
  rows[1].stageId = "grade12";
  rows[1].grade = "ثاني عشر";
  assert.equal(engine.buildCommand("SWAP", {
    firstSeatId: id(rows, 0), secondSeatId: id(rows, 1)
  }, rows, 5).ok, false);
}

// The command must be based on the exact seat occupancy captured in its preview.
{
  const rows = makeRows(2);
  const command = engine.buildCommand("SWAP", {
    firstSeatId: id(rows, 0), secondSeatId: id(rows, 1)
  }, rows, 5);
  const changed = clone(rows);
  changed[0].inv1 = { id: "E" }; changed[0].inv1Id = "E";
  assert.equal(engine.applyCommand(changed, command.command, people).ok, false);
}

// Editor adapter enforces strict cohort/exception/other-duty checks and draft-only persistence.
// Cross-duty movement persists the edit workspace and both independent ledgers in one revision-checked RPC.
assert.match(edge, /body\.action === "save_assignment_movement"/);
assert.match(edge, /!access\.can_manage \|\| !access\.is_general_admin/);
assert.match(edge, /requestedEnvelope\.reserveTeacherAssignments/);
assert.match(edge, /requestedEnvelope\.floorMonitorAssignments/);
assert.match(edge, /canonical\(requestedEnvelope\.officialSnapshot\) !== canonical\(currentOfficial\)/);
assert.match(edge, /const draftLedgers = requestedEditWorkspace\.independentLedgers/);
assert.match(edge, /const baseLedgers = requestedEditWorkspace\.independentLedgersBase/);
assert.match(edge, /canonical\(submittedRootLedgers\) !== canonical\(officialRootLedgers\)/);
assert.match(edge, /canonical\(baseLedgers\) !== canonical\(officialRootLedgers\)/);
assert.match(edge, /official_ledgers_unchanged: true/);
assert.doesNotMatch(edge, /attachIndependentReserveAssignments\(\s*requestedEnvelope,\s*reserveAssignments/);
assert.doesNotMatch(edge, /attachIndependentFloorMonitorLedger\(withReserve/);
assert.match(edge, /p_expected_revision: expectedRevision/);
assert.match(edge, /p_payload: nextEnvelope/);
assert.match(edge, /atomic: true/);
assert.match(cloud, /function saveExamAssignmentMovementDraft\(/);
assert.match(cloud, /examControlRequest\('save_assignment_movement'/);
assert.match(cloud, /saveAssignmentMovementDraft: saveExamAssignmentMovementDraft/);
assert.match(browserTests, /body\.action === "save_assignment_movement"/);
assert.match(browserTests, /atomicWrites\)\.toHaveLength\(7\)/);
const crossDutyPlanSource = extractFunction(editor, "buildCrossDutyMovementPlan");
const crossDutyRotationPlanSource = extractFunction(editor, "buildCrossDutyRotationPlan");
const crossDutyGroupSource = extractFunction(editor, "validateCrossDutyGroup");
const crossDutyConfirmSource = extractFunction(editor, "confirmCrossDutyMovement");
const crossDutyUndoSource = extractFunction(editor, "undoCrossDutyMovement");
assert.match(editor, /function crossDutySideLedgerIssue\(teacher,date,reserve,floor/);
assert.match(crossDutyPlanSource, /crossDutySideLedgerIssue\(sourceTeacher,dateKey\(targetRow\.date\),reserve,floor\)/);
assert.match(crossDutyRotationPlanSource, /crossDutySideLedgerIssue\(teacher,dateKey\(row\?\.date\),reserve,floor\)/);
assert.match(browserTests, /cross-duty committee transfer blocks a second same-day reserve duty/);
assert.match(editor, /function activateDutySource\(/);
const crossDutyMatrixSource = extractFunction(editor, "renderTeacherDayMatrix");
assert.ok(crossDutyMatrixSource.includes('data-editor-duty-source="true"'));
assert.ok(crossDutyMatrixSource.includes('data-editor-duty-type="reserve"'));
assert.ok(crossDutyMatrixSource.includes('data-editor-duty-type="floor"'));
assert.match(crossDutyPlanSource, /crossDutyRecordDeltas\('reserve'/);
assert.match(crossDutyPlanSource, /crossDutyRecordDeltas\('floor'/);
assert.match(crossDutyPlanSource, /validateCrossDutyGroup\(/);
assert.match(crossDutyGroupSource, /previousFloorDays\.size/);
assert.match(crossDutyGroupSource, /highest-5/);
assert.match(crossDutyPlanSource, /crossDutyTeacherIssue\(/);
assert.match(crossDutyPlanSource, /if\(targetRow\[targetSlot\]\?\.id&&!displacedTeacher\)/,
  "A movement must never overwrite a committee occupant missing from the teacher roster");
assert.match(crossDutyPlanSource, /String\(displacedTeacher\.id\)===String\(sourceTeacher\.id\)/,
  "A cross-duty swap cannot use the same teacher as both source and displaced occupant");
assert.match(crossDutyPlanSource, /displacedDestination==='source-duty'/);
assert.match(crossDutyPlanSource, /displacedDestination==='temporary-hold'/);
assert.doesNotMatch(crossDutyPlanSource, /setLock\(/,
  "Previewing cross-duty movement must not mutate committee locks");
assert.doesNotMatch(crossDutyPlanSource, /temporaryHoldIds\.add/,
  "Previewing cross-duty movement must not send a teacher to temporary hold");
assert.match(crossDutyConfirmSource, /crossDutyStableJson\(rebuilt\.source\)/);
assert.match(crossDutyConfirmSource, /saveDraft\(\{atomicAssignmentMovement:true\}\)/);
assert.match(crossDutyConfirmSource, /state\.assignments=cloneRows\(before\.rows\)/);
assert.match(crossDutyUndoSource, /applyCrossDutyLedgerUndo\(entry,reserve,floor,labels\)/);
const crossDutyLedgerUndoSource = extractFunction(editor, "applyCrossDutyLedgerUndo");
assert.match(crossDutyUndoSource, /applyCrossDutyLedgerUndo\(entry,reserve,floor,labels\)/);
assert.match(crossDutyLedgerUndoSource, /crossDutyStableJson\(current\)!==crossDutyStableJson\(delta\.after\|\|null\)/,
  "Cross-duty undo must reject a changed current ledger record before applying its inverse delta.");
assert.match(crossDutyUndoSource, /saveDraft\(\{atomicAssignmentMovement:true\}\)/);
assert.match(crossDutyUndoSource, /state\.assignments=cloneRows\(current\.rows\)/);
assert.match(browserTests, /cross-duty movement atomically swaps a floor monitor/);
assert.match(browserTests, /cross-duty movement transfers a committee monitor into reserve/);
assert.match(browserTests, /cross-duty MOVE requires choosing the source reserve group/);
assert.match(editor, /function strictMovementEligibility\(/);
assert.match(editor, /function previewPoolAssignment\(/);
assert.match(editor, /if\(which===\x27edit\x27&&!sourceRow\)\{/);
assert.match(editor, /operationType:\x27ASSIGN\x27/);
assert.match(editor, /function movementCommandOptions\(intent\)/);
assert.match(editor, /refreshManualSameDayOverrides\(applied\.rows,affectedTeacherIds,false,authorizedRowUids\)/,
  "Movement-side same-day metadata must be scoped to the command's authorized rows");
assert.match(editor, /function refreshManualSameDayOverrides\(rows, teacherIds, allowInvalidExisting=false, authorizedRowUids=null\)/);
const sameDayRefresh = extractFunction(editor, "refreshManualSameDayOverrides");
assert.match(sameDayRefresh, /if\(authorizedRows&&!authorizedRows\.has\(String\(row\.uid\|\|''\)\)\)return/);
assert.match(sameDayRefresh, /const outside=group\.rows\.filter\(item=>!authorizedRows\.has\(String\(item\.uid\|\|''\)\)\)/);
assert.match(sameDayRefresh, /outside\.some\(item=>!Array\.isArray\(item\.manualSameDayAssignmentOverrideTeacherIds\)/);
assert.match(editor, /operationType:\x27ASSIGN\x27/);
// Movement metadata refresh is covered by the authorized-row scoped assertions above.
assert.match(editor, /ConstraintValidator\.isGradingReleaseDay\(teacher,day,getReleaseMap\(\)\)/);
assert.match(editor, /ConstraintValidator\.isExcused\(teacher,day\)/);
assert.match(editor, /state\?\.reserveTeacherAssignments/);
function extractFunction(source, name) {
  const start = source.indexOf("function " + name + "(");
  assert.ok(start >= 0, "Expected function " + name + " to exist");
  const tail = source.slice(start + 1);
  const nextFunctionMatch = /\n  (?:async )?function [A-Za-z0-9_$]+\(/.exec(tail);
  const end = nextFunctionMatch ? start + 1 + nextFunctionMatch.index : source.length;
  return source.slice(start, end);
}
const freeDayEligibilitySource = extractFunction(editor, "freeDayReplacementIsEligible");
const strictEligibilitySource = extractFunction(editor, "strictMovementEligibility");
const strictDayEligibilitySource = extractFunction(editor, "strictMovementDayIssue");
assert.ok(freeDayEligibilitySource.includes(".some(item=>dateKey(item?.date)===day&&String(item?.teacherId||'')===id))return false;"),
  "A roster-linked manual reserve duty must make a teacher ineligible for CLEAR_DAY cover");
assert.ok(strictEligibilitySource.includes("strictMovementDayIssue(teacher,target?.date,rows,ignoredUids,target,slot,authorizedSeatIds)"),
  "All committee seat movements must delegate to the full destination-day validator");
assert.match(strictDayEligibilitySource, /ConstraintValidator\.isGradingReleaseDay\(teacher,day,getReleaseMap\(\)\)/);
assert.match(strictDayEligibilitySource, /assignmentsOnDate\(rows,id,day,ignoredUids\|\|new Set\(\)\)\.length/);
assert.match(strictDayEligibilitySource, /state\?\.reserveTeacherAssignments/);
assert.match(strictDayEligibilitySource, /state\?\.floorMonitorAssignments/);
assert.match(strictDayEligibilitySource, /specialDuties\(teacher\)/);
assert.match(strictDayEligibilitySource, /ConstraintValidator\.isExcused\(teacher,day\)/);
assert.ok(editor.includes("function freeDayReplacementIsEligible("));
assert.ok(editor.includes("function strictMovementEligibility("));
assert.doesNotMatch(freeDayEligibilitySource, /manualOnly/);
assert.doesNotMatch(strictEligibilitySource, /manualOnly/);
assert.match(editor, /state\?\.floorMonitorAssignments/);
assert.match(editor, /function confirmMovementCommand\(\)/);
assert.match(engineSource, /function buildUndoCommand\(/);
assert.match(editor, /buildUndoCommand/);
const movementUndoSource = extractFunction(editor, "undoMovementCommand");
assert.match(movementUndoSource, /buildUndoCommand\?\.\(entry\.command,rowsCache,revision\)/);
assert.match(movementUndoSource, /strictMovementEligibility\(/);
assert.match(movementUndoSource, /refreshManualSameDayOverrides\(applied\.rows,affectedTeacherIds,false,authorizedRowUids\)/);
assert.match(movementUndoSource, /await saveDraft\(\{atomicAssignmentMovement:true\}\)/);
assert.doesNotMatch(movementUndoSource, /saveRows\(entry\.before\.rows/);
assert.match(engineSource, /operationType: 'UNDO'/);
assert.match(editor, /async function undoMovementCommand\(/);
assert.match(editor, /previous\?\.kind==='movement-delta'/);
assert.match(editor, /function buildCrossDutyRotationPlan\(/);
assert.match(editor, /function previewCrossDutyRotation\(/);
assert.match(editor, /function compileCrossDutyRotation\(/);
assert.match(editor, /async function confirmCrossDutyRotation\(/);
assert.match(editor, /crossDutyRotationSources\.length<3/);
assert.match(editor, /crossDutyRotationTaskKey/);
assert.match(editor, /const seatChanges=Array\.isArray\(entry\.seatChanges\)/);
assert.match(editor, /saveDraft\(\{atomicAssignmentMovement:true\}\)/);
assert.ok(browserTests.includes("cross-duty rotation atomically rotates three mixed tasks and targeted undo restores only their seats and ledgers"),
  "The mixed committee/reserve/floor rotation must have a browser-level atomic-save and targeted-undo regression");
assert.match(editor, /resetState:\(\)=>\{movementUndoBusy=false/);
const matrixSource = extractFunction(editor, "renderTeacherDayMatrix");
assert.match(matrixSource, /const orderedFiltered=people\.slice\(\)\.sort/);
assert.match(matrixSource, /matrix-status-badge/);
assert.match(matrixSource, /reserveByTeacherDate/);
assert.match(matrixSource, /matchedTeacherCount/);
assert.ok(
  matrixSource.indexOf("(hasOnFocus('correction')") < matrixSource.indexOf("(hasOnFocus('reserve')"),
  "Correction, excuse and blocked-conflict statuses must rank after otherwise eligible duty categories"
);
assert.doesNotMatch(matrixSource, /const filtered=people\.filter/,
  "Teacher search must never hide directory entries");
assert.match(matrixSource, /people\.length/,
  "The matrix must report and render the complete teacher directory");
const draftSaveSource = extractFunction(editor, "saveDraft");
assert.match(draftSaveSource, /history\.some\(entry=>\s*entry\?\.kind==='cross-duty-delta'\|\|\(entry\?\.kind==='movement-delta'&&entry\?\.undoApplied===true\)\)/,
  "A failed cross-duty write or applied seat-only undo must be retried atomically from Save Draft");
assert.match(draftSaveSource, /hasUnsavedChanges&&hasPendingAtomicMovement/,
  "Atomic retry must be limited to a dirty draft with a pending atomic movement or undo");
assert.match(draftSaveSource, /api\.saveDraft\(\{atomicAssignmentMovement\}\)/);
assert.match(editor, /if\(!persisted\)\{\s*entry\.undoApplied=true;\s*render\(\)/,
  "A failed undo write must remain a retryable local inverse and not be replayed twice");
assert.match(editor, /history=history\.filter\(entry=>\['movement-delta','cross-duty-delta'\]\.includes\(entry\?\.kind\)&&entry\?\.undoApplied!==true\)/);
assert.match(editor, /entry\.undoApplied=true/);
assert.match(editor, /previous\?\.undoApplied===true/);
assert.match(editor, /history\[history\.length-1\]\?\.undoApplied===true\|\|movementUndoBusy\|\|crossDutyMovementBusy\?' disabled':''/);
assert.match(editor, /function syncUndoButtonAvailability\(\)/);
assert.match(editor, /revision!==command\.expectedVersion/);
assert.match(editor, /await saveDraft\(\)/);
assert.match(editor, /examCloudConflict===true/);
assert.match(editor, /function previewRotation\(\)/);
assert.match(editor, /function toggleRotationSeat\(/);
assert.match(editor, /data-eame-displaced="temporary-hold"/);
assert.match(editor, /previewCommitteeMovement\(source,targetUid,targetSlot\)/);
assert.match(editor, /data-eame-displaced=\"temporary-hold\"/);
assert.match(editor, /function previewPoolAssignment\(/);
assert.ok(editor.includes("if(which==='edit'&&!sourceRow){"));
const moveFunctionSource = extractFunction(editor, "move");
assert.ok(moveFunctionSource.includes("if(which==='edit'&&!sourceRow){"),
  "Every 9–11 assignment from storage, including an empty target seat, must use the strict assignment route");
assert.ok(moveFunctionSource.includes("previewPoolAssignment(source.teacherId,targetUid,targetSlot)"),
  "Occupied 9–11 committee seats must route pool assignments through the explicit destination dialog");
assert.ok(moveFunctionSource.includes("const targetStage=stageKey(target)"));
assert.ok(moveFunctionSource.includes("Grade 12 remains on its independent paid-roster editor path."),
  "Paid Grade 12 editing must remain available separately from the 9–11 movement engine");
assert.match(editor, /for\(const heldId of command\.heldTeacherIds\|\|\[\]\)/,
  "A displaced teacher must be checked before being sent to temporary hold");
const movementConfirmSource = extractFunction(editor, "confirmMovementCommand");
assert.match(movementConfirmSource, /ConstraintValidator\.isGradingReleaseDay\(\s*outgoingTeacher\s*,\s*dateKey\(seat\.row\.date\),\s*getReleaseMap\(\)\s*\)/,
  "A teacher on a correction-release cohort date must not be removed from a committee seat individually");
assert.match(movementConfirmSource, /authorized\.has\(originSeatId\)/,
  "A teacher sent to temporary hold must originate from an explicitly authorized seat");
assert.doesNotMatch(movementConfirmSource, /strictMovementEligibility\(\s*displacedTeacher/,
  "A displaced teacher is leaving the duty and must not be rejected for being ineligible on the day they leave");
assert.match(html, /activeWorkspace\.independentLedgers = cloneExamIndependentLedgers/);
assert.match(html, /reserveTeacherAssignments: officialLedgers\.reserveTeacherAssignments/);
assert.match(html, /independentLedgersBase/);
assert.match(html, /setLiveExamIndependentLedgers\(getOfficialExamIndependentLedgers\(\)\)/);
assert.match(html, /const commitLedgers = draftLedgersChanged \? draftLedgers : latestOfficialLedgers/);
assert.match(html, /canonicalExamJson\(latestOfficialLedgers\) !== canonicalExamJson\(baseLedgers\)/);
assert.match(edge, /const draftLedgers = isPlainObject\(currentEditWorkspace\?\.independentLedgers\)/);
assert.match(edge, /const draftBaseLedgers = isPlainObject\(currentEditWorkspace\?\.independentLedgersBase\)/);
assert.match(edge, /const draftReserveAssignments = Array\.isArray\(draftLedgers\?\.reserveTeacherAssignments\)/);
assert.match(edge, /const draftFloorAssignments = Array\.isArray\(draftLedgers\?\.floorMonitorAssignments\)/);
assert.match(edge, /const draftFloorSubjectLabels = isPlainObject\(draftLedgers\?\.floorMonitorSubjectLabels\)/);
assert.match(edge, /canonical\(submittedRootLedgers\) !== canonical\(officialRootLedgers\)/);
assert.match(edge, /official_ledgers_unchanged: true/);
assert.match(edge, /const isWorkspaceLedgerPromotion = principal\.isGeneralAdmin === true/);
assert.match(edge, /canonicalExamEnvelope\(draftBaseLedgers\) === canonicalExamEnvelope\(currentOfficialLedgers\)/);
assert.match(edge, /const hasActiveEditWorkspace = !!currentEditWorkspace/);
assert.match(edge, /: hasActiveEditWorkspace\s*\? currentFloorLedger/);
assert.match(payloadValidator, /independentLedgersBase/);
assert.match(payloadValidator, /validWorkspaceIndependentLedgers\(workspace\.independentLedgers/);
const printWhatsAppSource = extractFunction(printCenter, "whatsappDailyModel");
const printDateContextSource = extractFunction(printCenter, "getPrintCenterDateContext");
assert.match(printDateContextSource, /withPrintDataSnapshot\(\s*function\s*\(\s*\)/);
assert.match(printDateContextSource, /state.reserveTeacherAssignments/);
assert.match(printWhatsAppSource, /var selectedDate = dateKey\(date\)/);
assert.match(printWhatsAppSource, /whatsappDailyModelFromSnapshot\(context\.reserveAssignments,context,\[selectedDate\]\)/);
assert.match(printWhatsAppSource, /root\.ExamDistributionWorkspace\?\.activeMode\s*\?\s*withPrintDataSnapshot\(build\)\s*:\s*build\(\)/);
assert.match(printWhatsAppSource, /modelsByDate\.has\(selectedDate\)/);
assert.match(printWhatsAppSource, /modelsByDate\.set\(selectedDate,model\)/);
assert.ok(printDateContextSource.indexOf("withPrintDataSnapshot") <
  printDateContextSource.indexOf("reserveAssignments:Array.isArray(state.reserveTeacherAssignments)"),
  "WhatsApp must capture official reserve assignments only inside the approved snapshot read");
assert.ok(printWhatsAppSource.indexOf("withPrintDataSnapshot") <
  printWhatsAppSource.indexOf("modelsByDate.set(selectedDate,model)"),
  "A per-day WhatsApp model must be derived from the approved snapshot before it is cached");
assert.match(browserTests, /cross-duty draft remains invisible to official signature print and WhatsApp until committee approval promotes both ledgers/);
assert.match(html, /exam-command-assignment-movement-engine\.js\?v=20261222-cross-duty-rotation-1[\s\S]*exam-command-interactive-editor\.js\?v=20270101-offline-session-security-1/);
assert.match(html, /atomicAssignmentMovement/);
assert.match(html, /saveAssignmentMovementDraft/);
assert.match(html, /get revision\(\) \{ return Number\(examCloudRevision\) \|\| 0; \}/);
assert.ok(sw.includes("./exam-command-assignment-movement-engine.js?v=20261222-cross-duty-rotation-1"));
assert.ok(sw.includes("./exam-command-interactive-editor.js?v=20270101-offline-session-security-1"));
assert.match(html, /exam-command-cloud\.js\?v=20270101-offline-session-security-1/);
assert.ok(sw.includes("./exam-command-cloud.js?v=20270101-offline-session-security-1"));
assert.ok(sw.includes("const CACHE_NAME = 'abudujana-app-v436'"));
assert.ok(sw.includes("const RUNTIME_CACHE = 'abudujana-static-v265'"));
assert.ok(index.includes('content="2027-01-01-offline-session-security-1"'));
assert.ok(index.includes('./sw.js?v=20270101-offline-session-security-1'));

console.log("Exam assignment movement engine safety tests passed.");
