#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('exam-command.html', 'utf8');
const editor = fs.readFileSync('exam-command-interactive-editor.js', 'utf8');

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

// Stale edit workspaces are archived durably before a fresh edit is opened.
assert.match(serializeSource, /recoveryWorkspaces:\s*cloneExamSnapshot/,
  'The workspace envelope must serialize its bounded recovery archive.');
assert.match(html, /validExamRecoveryWorkspaceRecord/,
  'Archived recovery records must be validated during hydration.');
const archiveStart = html.indexOf('async function archiveStaleExamWorkspace(');
const archiveEnd = html.indexOf('function renderExamDistributionWorkspace()', archiveStart);
assert.ok(archiveStart >= 0 && archiveEnd > archiveStart,
  'The stale-workspace archive operation must be present.');
const archiveSource = html.slice(archiveStart, archiveEnd);
assert.match(archiveSource, /expected_revision:\s*examCloudRevision/,
  'Archiving a stale workspace must use optimistic cloud revision control.');
assert.match(archiveSource, /canonicalExamJson\(readBack\.payload\) === canonicalExamJson\(candidate\)/,
  'An uncertain archive save must be confirmed by reading back the exact saved envelope.');
assert.match(archiveSource, /setExamWorkspaceForMode\(mode, staleWorkspace\)/,
  'The active stale draft must be restored when its archive cannot be confirmed.');
const beginStart = html.indexOf('async function beginExamDistributionWorkspace(');
const beginEnd = html.indexOf('async function resumeExamDistributionWorkspace(', beginStart);
assert.match(html.slice(beginStart, beginEnd), /await archiveStaleExamWorkspace\(mode\)/,
  'Starting an edit from a stale draft must archive it before making a fresh copy.');
const resumeStart = html.indexOf('async function resumeExamDistributionWorkspace(');
const resumeEnd = html.indexOf('async function pauseExamDistributionWorkspace(', resumeStart);
assert.match(html.slice(resumeStart, resumeEnd), /await archiveStaleExamWorkspace\(targetMode\)/,
  'Direct resume must also recover from stale workspace metadata.');
const commitStart = html.indexOf('async function commitExamDistributionWorkspace()');
const commitEnd = html.indexOf('async function switchExamDistributionWorkspace(', commitStart);
assert.match(html.slice(commitStart, commitEnd), /nextRecoveryWorkspaces/,
  'Approval must archive other drafts whose official baseline was superseded.');
assert.match(workspaceExport, /archivedRecoveryCount/,
  'The administrator workspace API must expose the number of archived recovery drafts.');

// Moving a committee monitor must preserve and respect same-day floor-monitor duty.
const moveStart = editor.indexOf('function move(source,targetUid,targetSlot)');
const moveEnd = editor.indexOf('function undo()', moveStart);
assert.ok(moveStart >= 0 && moveEnd > moveStart,
  'Interactive committee move handler must be available.');
const moveSource = editor.slice(moveStart, moveEnd);
assert.doesNotMatch(moveSource, /clearFloorDutyForDate/,
  'Moving a committee monitor must never erase a same-day floor-monitor duty.');
assert.match(moveSource, /candidateIssue\(person,target,rows,ignored,targetSlot\)/,
  'A floor-monitor duty must be validated as a same-day conflict before committee assignment.');
assert.doesNotMatch(
  editor.slice(editor.indexOf('function renderStorage('), editor.indexOf('function renderKpis(')),
  /floorReleasable|متاح بعد إلغاء مراقبة الدور/,
  'Floor monitors must not be offered as available committee candidates.'
);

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
