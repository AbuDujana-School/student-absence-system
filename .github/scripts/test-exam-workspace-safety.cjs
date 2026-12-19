#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('exam-command.html', 'utf8');
const editor = fs.readFileSync('exam-command-interactive-editor.js', 'utf8');
const rules = fs.readFileSync('exam-command-rules.js', 'utf8');
const manager = fs.readFileSync('exam-command-distribution-manager.js', 'utf8');
const printCenter = fs.readFileSync('exam-command-print-center.js', 'utf8');

// The editor's live mutations may only reach durable storage through explicit Save Draft.
assert.match(html, /examInteractiveDraftSaveAuthorized/,
  'Interactive edits need an explicit persistence authorization gate.');
const serializeStart = html.indexOf('StorageManager.serialize = () => {');
const serializeEnd = html.indexOf('\n    StorageManager.hydrate =', serializeStart);
assert.ok(serializeStart >= 0 && serializeEnd > serializeStart,
  'Workspace serializer must be available.');
const serializeSource = html.slice(serializeStart, serializeEnd);
assert.match(serializeSource, /hasUnsavedChanges[\s\S]*examInteractiveDraftSaveAuthorized/,
  'Generic serialization must not copy unsaved editor edits into the durable workspace payload.');

const saveDraftStart = html.indexOf('saveDraft: async function()');
const saveDraftEnd = html.indexOf('\n      },', saveDraftStart);
assert.ok(saveDraftStart >= 0 && saveDraftEnd > saveDraftStart,
  'Explicit draft save API must be available.');
const saveDraftSource = html.slice(saveDraftStart, saveDraftEnd);
assert.match(saveDraftSource, /examInteractiveDraftSaveAuthorized\s*=\s*true/,
  'Only explicit Save Draft may authorize persistence of unsaved editor changes.');
assert.match(saveDraftSource, /finally\s*\{\s*examInteractiveDraftSaveAuthorized\s*=\s*false/,
  'The explicit persistence authorization must always be released.');

// Pausing is a save-and-return operation, not a draft deletion.
const pauseStart = html.indexOf('async function pauseExamDistributionWorkspace()');
const pauseEnd = html.indexOf('function withOfficialExamRead(', pauseStart);
assert.ok(pauseStart >= 0 && pauseEnd > pauseStart,
  'Workspace pause function must be available.');
const pauseSource = html.slice(pauseStart, pauseEnd);
assert.match(pauseSource, /hasUnsavedChanges[\s\S]*return false/,
  'Pausing must refuse to hide unsaved interactive changes.');
assert.ok(pauseSource.indexOf('hasUnsavedChanges') < pauseSource.indexOf('StorageManager.save()'),
  'The unsaved-change guard must run before any pause persistence.');
assert.match(pauseSource, /await flushExamCloudSave\(\)/,
  'Pausing must wait for a confirmed cloud save before returning to the official view.');
assert.ok(pauseSource.indexOf('flushExamCloudSave()') < pauseSource.indexOf('StorageManager.hydrateCore(official'),
  'The official snapshot must not be restored before the draft save succeeds.');
assert.match(pauseSource, /examDistributionWorkspace\.activeMode\s*=\s*null/,
  'A successful pause must return to the official read-only view.');

// Draft cancellation must not be exposed or reachable through an administrator control.
const workspaceExportStart = html.indexOf('window.ExamDistributionWorkspace = {');
const workspaceExportEnd = html.indexOf('// A default anchor', workspaceExportStart);
assert.ok(workspaceExportStart >= 0 && workspaceExportEnd > workspaceExportStart,
  'Workspace public API must be available.');
const workspaceExport = html.slice(workspaceExportStart, workspaceExportEnd);
assert.match(workspaceExport, /pause:\s*pauseExamDistributionWorkspace/,
  'The save-and-return operation must remain available.');
assert.doesNotMatch(workspaceExport, /discard|cancelDraft/i,
  'The public workspace API must not expose any draft discard/cancel operation.');
assert.doesNotMatch(html, /async function discardExamDistributionWorkspace|id=["']exam-workspace-discard["']/,
  'The draft discard implementation and UI control must be absent.');

// Moving a committee monitor must preserve and respect same-day floor-monitor duty.
const moveStart = editor.indexOf('function move(source,targetUid,targetSlot)');
const moveEnd = editor.indexOf('function undo()', moveStart);
assert.ok(moveStart >= 0 && moveEnd > moveStart,
  'Interactive committee move handler must be available.');
const moveSource = editor.slice(moveStart, moveEnd);
assert.doesNotMatch(moveSource, /clearFloorDutyForDate/,
  'Moving a committee monitor must never erase a same-day floor-monitor duty.');
assert.match(editor, /currentMode\(\)!=='edit'\)return 'التوزيع الجديد لا يسمح بأكثر من لجنة للمعلم في اليوم نفسه.'/,
  'Only manual editing of the approved distribution may allow a second same-day committee.');
assert.match(editor, /manualSameDayAssignmentOverrideTeacherIds/,
  'Manual same-day assignments must be explicitly marked on every involved committee record.');
assert.match(editor, /item.start<intervals\[index-1\].end/,
  'Manual same-day committee assignments must reject overlapping time intervals.');
assert.match(editor, /editorView==='matrix'\?renderTeacherDayMatrix/,
  'The editor must expose the teacher-by-day matrix view.');
assert.match(editor, /matrix-task correction[\s\S]*matrix-task floor/,
  'Correction and floor-monitor duties must have separate matrix cell styles.');
assert.match(moveSource, /candidateIssue\(person,target,rows,ignored,targetSlot\)/,
  'A floor-monitor duty must be validated as a same-day conflict before committee assignment.');
assert.doesNotMatch(
  editor.slice(editor.indexOf('function renderStorage('), editor.indexOf('function renderKpis(')),
  /floorReleasable|متاح بعد إلغاء مراقبة الدور/,
  'Floor monitors must not be offered as available committee candidates.'
);

// Correction-release triggers and beneficiary cohorts are deliberately separate.
assert.match(rules, /science:\s*\{\s*label:\s*'معلمو العلوم[\s\S]*?matchSubjects:\s*\['العلوم','الفيزياء','الكيمياء','العلوم البيئية','الأحياء'\]/,
  'A qualifying Science release must benefit Physics, Chemistry, Biology and Environmental Science teachers.');
assert.match(rules, /'الفيزياء':\s*\['science'\][\s\S]*?'الكيمياء':\s*\['science'\][\s\S]*?'العلوم البيئية':\s*\['science'\][\s\S]*?'الأحياء':\s*\[\]/,
  'Physics, Chemistry and Environmental Science trigger Science release; Biology alone does not.');
assert.match(rules, /social:\s*\{\s*label:\s*'معلمو الدراسات الاجتماعية'[\s\S]*?matchSubjects:\s*\['الدراسات الاجتماعية \(يشمل التاريخ والجغرافيا\)','الدراسات الاجتماعية','هذا وطني','التاريخ','الجغرافيا','الجغرافيا الاقتصادية','الحضارة الإسلامية'\]/,
  'A Social Studies release must include all linked History/Geography/This Is My Country/Civilization teachers.');
assert.match(rules, /'الدراسات الاجتماعية':\s*\['social'\][\s\S]*?'هذا وطني':\s*\['social'\][\s\S]*?'التاريخ':\s*\[\][\s\S]*?'الجغرافيا':\s*\[\][\s\S]*?'الجغرافيا الاقتصادية':\s*\[\][\s\S]*?'الحضارة الإسلامية':\s*\[\]/,
  'Only Social Studies and This Is My Country open a Social release; linked subjects are beneficiaries only.');
assert.match(rules, /if \(groupId === 'science'\)\s*\{\s*return EXAM_GRADING_RELEASE_GROUP_META\.science\.matchSubjects;\s*\}/,
  'Biology and Environmental Science teachers must match Science cohort release tokens.');
assert.match(rules, /'الدراسات الاجتماعية \(يشمل التاريخ والجغرافيا\)','الدراسات الاجتماعية','هذا وطني','التاريخ','الجغرافيا','الجغرافيا الاقتصادية','الحضارة الإسلامية'\s*\]\.includes\(normalized\)\) return 'social';/,
  'Teachers recorded under linked social subject names must resolve to the common Social cohort.');
assert.match(rules, /workingDayOffset !== null && workingDayOffset >= 3/,
  'A correction release must follow three complete working days and use a school working day.');
assert.match(manager, /releaseOffset === null \|\| releaseOffset < 3/,
  'Individual correction decisions must reject dates before three complete working days.');
assert.match(manager, /releaseOffset === null \|\| releaseOffset < 3/,
  'Bulk correction dates must reject dates before three complete working days.');
// Standby planning is independent from committee allocation and is shown in both the proposal and unassigned pool.
assert.match(html, /StandbyAllocator:\s*Object\.freeze\(/,
  'The engine must expose the independent standby planner.');
assert.match(html, /standbyRequiredPerPeriod:\s*state\.standbyRequiredPerPeriod/,
  'The configured primary-reserve count must persist in the core snapshot.');
assert.match(html, /'standbyRequiredPerPeriod', 'grade12DedicatedTeacherIds'/,
  'The standby policy must be part of the official snapshot identity.');
assert.match(manager, /function renderStandbyAssignments\([\s\S]*?احتياط أساسي[\s\S]*?احتياط إضافي/,
  'Each exam date must display primary and additional standby by period.');
assert.match(manager, /function saveStandbyRequiredPerPeriod\([\s\S]*?freshDistributionWorkspaceActive/,
  'Only the general administrator may change the reserve policy before calculating a new proposal.');
assert.match(editor, /edm-ie-reserve-tag basic/,
  'The unassigned teacher pool must label primary standby teachers.');
assert.match(editor, /edm-ie-reserve-tag additional/,
  'The unassigned teacher pool must label additional standby teachers.');
assert.match(editor, /standbyBasicByTeacherDateCache\.get\(String\(teacher\.id\)\+'\|'\+dateKey\(target\.date\)\)/,
  'A primary standby teacher must remain tied to their selected period even after the temporary render context is cleared.');
assert.match(html, /additionalByDate\.get\(date\)[\s\S]*?additionalReserved\.has\(item\.id\)/,
  'An additional standby teacher must not be listed for multiple periods in one day.');
assert.match(html, /specialOverlap[\s\S]*?start<Number\(group\.endMin\)&&Number\(group\.startMin\)<end/,
  'A special-committee duty blocks standby only when its actual time overlaps the exam period.');
assert.match(html, /nationality===requiredNationality/,
  'Standby candidates must meet each committee’s configured nationality requirement.');
assert.match(printCenter, /oh-correction-day/,
  'Correction days must be printed with their dedicated green cell class.');
assert.match(printCenter, /oh-floor-day/,
  'Floor-monitor days must be printed with their dedicated pink cell class.');
assert.match(printCenter, /oh-empty-day/,
  'Days without any duty must retain the empty white cell class.');
assert.match(printCenter, /if \(!duty \|\| !duty\.entries\.length\) return;[\s\S]*?actualCount\+\+/,
  'Correction and floor-monitor-only days must not increment actual committee supervision days.');
assert.match(printCenter, /if \(!duty\.entries\.length && corrections\.length\)[\s\S]*?oh-correction-day/,
  'Correction-only days must be printed as correction, not as supervision.');
assert.match(printCenter, /if \(!duty\.entries\.length && duty\.floorMonitor\)[\s\S]*?oh-floor-day/,
  'Floor-monitor-only days must be printed separately from committee supervision.');

// The fast teacher/day matrix accepts direct committee-card reassignment only in edit mode.
assert.match(editor, /data-editor-matrix-drop="true"/,
  'Teacher/day cells must expose the direct committee-card drop target.');
assert.match(editor, /function matrixCardDropIssue\([\s\S]*?candidateIssue\(teacher,sourceRow,rowsCache,new Set\(\),slot\)/,
  'Matrix drops must validate the target teacher using the existing eligibility policy.');
assert.match(editor, /dateKey\(sourceRow\.date\)!==dateKey\(targetDate\)/,
  'Matrix editing must not alter the official exam date.');
assert.match(editor, /matrix-drop-blocked/,
  'Unavailable targets must be shown in red during drag.');
assert.match(editor, /matrix-drop-ready/,
  'Available targets must have visible valid-drop feedback.');
assert.match(editor, /function correctionMoveIssue\([\s\S]*?floorDuty\(teacher,\{date\}\)[\s\S]*?specialDuty\(teacher,\{date\}\)/,
  'Correction-day moves must turn red and be blocked when a teacher has committee/floor/special duty conflicts.');
assert.match(editor, /correction-drop-blocked/,
  'Unavailable correction destinations must be highlighted red.');
assert.match(editor, /dragValidationCache/,
  'Drag eligibility must be cached during pointer movement to avoid repeated full checks.');
assert.match(manager, /preserveEditWorkspace[\s\S]*?StorageManager\.save\(\)/,
  'A correction move in edit mode must persist inside the edit workspace without invalidating the allocation.');
assert.match(manager, /const affected=roster\.filter\([\s\S]*?isGradingReleaseDay[\s\S]*?floorChecker\(teacher,\{date\}\)/,
  'A moved correction day must validate every linked teacher against committees, special duties and active floor-monitor duties.');
assert.match(manager, /saveGradingReleaseDecision\(row\.key,'release',date,\{preserveEditWorkspace:true\}\)/,
  'Correction moves must use the safe edit-workspace save path.');
assert.doesNotMatch(editor, /sameDayRows\.length>=2|group\.rows\.length>2/,
  'Approved editing must allow any number of non-overlapping committees in one day.');
assert.match(editor, /currentMode\(\)!=='edit'\)return 'التوزيع الجديد لا يسمح بأكثر من لجنة للمعلم في اليوم نفسه\.'/,
  'The new-distribution rules must continue to reject multiple committees per teacher/day.');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function pauseContext({ unsaved = false, saveOk = true, cloudOk = true } = {}) {
  const calls = { save:0, flush:0, hydrate:0, local:0, toast:[], refresh:0, render:0 };
  const context = {
    window: {
      ExamInteractiveAssignmentEditor: { hasUnsavedChanges:unsaved },
      refreshExamDistributionManager:() => { calls.refresh += 1; }
    },
    examDistributionWorkspace: {
      activeMode:'edit',
      officialSnapshot:{ marker:'official-snapshot' },
      officialReadDepth:0
    },
    examCloudSaveTimer:null,
    examCloudRevision:17,
    lastDurableExamSnapshot:null,
    state:{ pendingDistributionProposal:{ id:'draft-proposal' } },
    StorageManager:{
      save() { calls.save += 1; return saveOk; },
      hydrateCore(payload) { calls.hydrate += 1; context.liveCore=clone(payload); return true; },
      serialize() { return { schemaVersion:8, marker:'saved-envelope' }; }
    },
    cloneExamSnapshot:clone,
    flushExamCloudSave:async () => {
      calls.flush += 1;
      return cloudOk ? { ok:true, revision:18 } : { ok:false, error:'mock cloud failure' };
    },
    captureExamOfficialStateIdentity:() => {},
    recomputeDerivedState:() => {},
    writeExamLocalCache:() => { calls.local += 1; return true; },
    renderExamDistributionWorkspace:() => { calls.render += 1; },
    renderAll:() => { calls.render += 1; },
    showToast:(message,tone) => calls.toast.push({message,tone})
  };
  vm.createContext(context);
  vm.runInContext(
    pauseSource + '\nthis.pauseExamDistributionWorkspace = pauseExamDistributionWorkspace;',
    context,
    { filename:'exam-command.html:pauseExamDistributionWorkspace' }
  );
  return { context, calls };
}

(async () => {
  {
    const { context, calls } = pauseContext({ unsaved:true });
    const result = await context.pauseExamDistributionWorkspace();
    assert.equal(result,false,'Pause must be refused while the interactive editor has unsaved changes.');
    assert.equal(calls.save,0,'An unsaved editor state must not be copied by generic pause serialization.');
    assert.equal(calls.flush,0,'No cloud save may start while the editor remains dirty.');
    assert.equal(context.examDistributionWorkspace.activeMode,'edit');
    assert.ok(calls.toast.some(item => item.tone === 'warning'));
  }
  {
    const { context, calls } = pauseContext({ saveOk:false });
    const result = await context.pauseExamDistributionWorkspace();
    assert.equal(result,false,'A failed local save must not return to the official view.');
    assert.equal(calls.flush,0,'A cloud save must not start when the local save failed.');
    assert.equal(context.examDistributionWorkspace.activeMode,'edit');
    assert.equal(calls.hydrate,0);
  }
  {
    const { context, calls } = pauseContext({ cloudOk:false });
    const result = await context.pauseExamDistributionWorkspace();
    assert.equal(result,false,'A failed cloud save must not report a successful pause.');
    assert.equal(calls.save,1);
    assert.equal(calls.flush,1);
    assert.equal(calls.hydrate,0,'The official snapshot must remain untouched when cloud persistence fails.');
    assert.equal(context.examDistributionWorkspace.activeMode,'edit');
    assert.equal(calls.local,0);
    assert.ok(calls.toast.some(item => item.tone === 'error'));
  }
  {
    const { context, calls } = pauseContext();
    const result = await context.pauseExamDistributionWorkspace();
    assert.equal(result,true,'A successfully persisted draft should return to the official view.');
    assert.equal(calls.save,1);
    assert.equal(calls.flush,1);
    assert.equal(calls.hydrate,1);
    assert.equal(context.liveCore.marker,'official-snapshot');
    assert.equal(context.examDistributionWorkspace.activeMode,null);
    assert.equal(context.state.pendingDistributionProposal,null);
    assert.equal(calls.local,1,'The resulting envelope should be written to local recovery storage.');
    assert.equal(context.lastDurableExamSnapshot.marker,'saved-envelope');
    assert.ok(calls.toast.some(item => item.tone === 'success'));
  }

  console.log('Exam workspace explicit-save, safe pause, floor-duty protection and no-discard tests passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });