#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('exam-command.html', 'utf8');
assert.match(html, /examInteractiveDraftSaveAuthorized/,
  'Interactive edits must have an explicit persistence authorization gate.');
const serializeStart = html.indexOf('StorageManager.serialize = () => {');
const serializeEnd = html.indexOf('\n    StorageManager.hydrate =', serializeStart);
assert.ok(serializeStart >= 0 && serializeEnd > serializeStart, 'Workspace serializer must be available.');
const serializeSource = html.slice(serializeStart, serializeEnd);
assert.match(serializeSource, /hasUnsavedChanges[\s\S]*examInteractiveDraftSaveAuthorized/,
  'Generic serialization must not copy unsaved interactive edits into the durable workspace payload.');
const pauseStart = html.indexOf('async function pauseExamDistributionWorkspace()');
const pauseEnd = html.indexOf('async function discardExamDistributionWorkspace(', pauseStart);
assert.ok(pauseStart >= 0 && pauseEnd > pauseStart, 'Workspace pause function must be available.');
const pauseSource = html.slice(pauseStart, pauseEnd);
assert.match(pauseSource, /hasUnsavedChanges[\s\S]*return false/,
  'Pausing must refuse to hide unsaved interactive changes.');
assert.ok(pauseSource.indexOf('hasUnsavedChanges') < pauseSource.indexOf('StorageManager.save()'),
  'The unsaved-change guard must run before any pause persistence.');
const editor = fs.readFileSync('exam-command-interactive-editor.js', 'utf8');
const moveStart = editor.indexOf('function move(source,targetUid,targetSlot)');
const moveEnd = editor.indexOf('function undo()', moveStart);
assert.ok(moveStart >= 0 && moveEnd > moveStart, 'Interactive committee move handler must be available.');
const moveSource = editor.slice(moveStart, moveEnd);
assert.doesNotMatch(moveSource, /clearFloorDutyForDate/,
  'Moving a committee monitor must never erase a same-day floor-monitor duty.');
assert.match(moveSource, /candidateIssue\(person,target,rows,ignored,targetSlot\)/,
  'A floor-monitor duty must be validated as a same-day conflict before committee assignment.');
assert.doesNotMatch(editor.slice(editor.indexOf('function renderStorage('), editor.indexOf('function renderKpis(')),
  /floorReleasable|متاح بعد إلغاء مراقبة الدور/,
  'Floor monitors must not be offered as available committee candidates.');
const saveDraftStart = html.indexOf('saveDraft: async function()');
const saveDraftEnd = html.indexOf('\n      },', saveDraftStart);
assert.ok(saveDraftStart >= 0 && saveDraftEnd > saveDraftStart, 'Explicit draft save API must be available.');
assert.match(html.slice(saveDraftStart, saveDraftEnd), /examInteractiveDraftSaveAuthorized\s*=\s*true/,
  'Only explicit Save Draft may authorize persistence of unsaved editor changes.');

const discardStart = html.indexOf('async function discardExamDistributionWorkspace(');
const discardEnd = html.indexOf('\n    function withOfficialExamRead(', discardStart);
assert.ok(discardStart >= 0 && discardEnd > discardStart, 'Discard function must be available.');
const discardSource = html.slice(discardStart, discardEnd);
const beginStart = html.indexOf('async function beginExamDistributionWorkspace(mode)');
const beginEnd = html.indexOf('function resumeExamDistributionWorkspace(', beginStart);
assert.ok(beginStart >= 0 && beginEnd > beginStart, 'Workspace initializer must be available.');
const beginSource = html.slice(beginStart, beginEnd);
assert.match(beginSource, /draft\.assignments\s*=\s*\(official\.assignments\s*\|\|\s*\[\]\)/,
  'Fresh distribution must reset ordinary committee allocations.');
assert.doesNotMatch(beginSource, /draft\.specialCommittee\s*=/,
  'Fresh distribution must preserve independent special-committee inputs.');
assert.match(beginSource, /await flushExamCloudSave\(\)/,
  'Pending recovery/migration writes must finish before a workspace is opened.');
assert.ok(beginSource.indexOf('await flushExamCloudSave()') < beginSource.indexOf('const official ='),
  'The official snapshot and base revision must be captured only after pending writes finish.');
function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }

async function verifyDiscardCloudFailureRestores(mode) {
  const official = {
    schemaVersion: 7,
    marker: 'official-snapshot',
    distributionVersion: 4,
    assignments: [{ uid: 'official-seat', inv1Id: 'official-teacher' }]
  };
  const originalWorkspace = {
    mode: mode || 'new',
    createdAt: '2026-12-18T04:00:00.000Z',
    updatedAt: '2026-12-18T04:02:00.000Z',
    baseRevision: 12,
    baseDistributionVersion: 4,
    payload: {
      schemaVersion: 7,
      marker: 'draft-only-change',
      teachers: { omani: [{ id: 'draft-teacher' }], expat: [] },
      assignments: []
    }
  };
  const state = { pendingDistributionProposal: { id: 'proposal-preserved' } };
  const toasts = [], backups = [], writes = [];
  let flushCount = 0;
  const failingFlushNumber = mode ? 2 : 1;
  const context = {
    window: { confirm: () => true, ExamInteractiveAssignmentEditor: { resetState: () => {} } },
    examDistributionWorkspace: {
      officialSnapshot: clone(official),
      workspace: clone(originalWorkspace),
      officialEditWorkspace: null,
      activeMode: mode,
      officialReadDepth: 0
    },
    getExamWorkspaceForMode: () => context.examDistributionWorkspace.workspace,
    setExamWorkspaceForMode: (_mode, workspace) => {
      context.examDistributionWorkspace.workspace = clone(workspace);
    },
    lastDurableExamSnapshot: null,
    examCloudLastError: null,
    setExamCloudStatus: () => {},
    examCloudRevision: 12,
    examCloudSaveTimer: null,
    examCloudPendingPayload: null,
    state,
    StorageManager: {
      save: () => true,
      hydrateCore(payload) { context.liveCore = clone(payload); return true; },
      serialize() {
        return {
          schemaVersion: 8,
          officialSnapshot: clone(context.examDistributionWorkspace.officialSnapshot),
          workspace: clone(context.examDistributionWorkspace.workspace)
        };
      }
    },
    cloneExamSnapshot: clone,
    captureExamOfficialStateIdentity: () => {},
    writeExamLocalCache(payload) { writes.push(clone(payload)); return true; },
    flushExamCloudSave: async () => {
      flushCount += 1;
      return flushCount === failingFlushNumber
        ? { ok: false, error: 'mock cloud failure' }
        : { ok: true, revision: 13 };
    },
    queueExamCloudSave: () => {},
    preserveExamLocalBackup: backup => backups.push(clone(backup)),
    recomputeDerivedState: () => {},
    renderExamDistributionWorkspace: () => {},
    renderAll: () => {},
    showToast: (message, tone) => toasts.push({ message, tone })
  };

  vm.createContext(context);
  vm.runInContext(
    discardSource + ';this.discardExamDistributionWorkspace = discardExamDistributionWorkspace;',
    context,
    { filename: 'exam-command.html:discardExamDistributionWorkspace:cloud-failure' }
  );
  const result = await context.discardExamDistributionWorkspace();

  assert.equal(result, false, 'A failed cloud discard must not report success.');
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.examDistributionWorkspace.workspace)),
    originalWorkspace,
    'The exact draft must be restored after the cloud rejects the clear.'
  );
  assert.equal(context.examDistributionWorkspace.activeMode, mode,
    'Active/paused state must be restored after a cloud failure.');
  assert.equal(context.liveCore.marker, mode ? 'draft-only-change' : 'official-snapshot',
    'Live state must show the original draft (or official view for a paused draft).');
  assert.deepEqual(
    JSON.parse(JSON.stringify(state.pendingDistributionProposal)),
    { id: 'proposal-preserved' },
    'The pending proposal must survive the failed discard.'
  );
  assert.equal(context.examCloudPendingPayload, null,
    'The failed clear must not remain queued for automatic retry.');
  assert.deepEqual(
    writes.at(-1).workspace,
    originalWorkspace,
    'The local recovery snapshot must contain the exact original draft.');
  assert.equal(backups.at(-1).payload.workspace.mode, originalWorkspace.mode,
    'The quarantined backup must not represent the cleared workspace.');
  assert.ok(toasts.some(item => /استُعيدت المسودة كما كانت/.test(item.message)),
    'The administrator must be told that the original draft has been restored.');
}


async function verifyDiscardFailureRestores(mode) {
  const official = { schemaVersion: 7, marker: 'official-snapshot', distributionVersion: 4,
    assignments: [{ uid: 'official-seat', inv1Id: 'official-teacher' }] };
  const originalWorkspace = { mode: mode || 'new', createdAt: '2026-12-18T04:00:00.000Z',
    updatedAt: '2026-12-18T04:02:00.000Z', baseRevision: 12, baseDistributionVersion: 4,
    payload: { schemaVersion: 7, marker: 'draft-only-change',
      teachers: { omani: [{ id: 'draft-teacher' }], expat: [] }, assignments: [] } };
  const state = { pendingDistributionProposal: { id: 'draft-proposal-must-survive' } };
  const toasts = [], cloudQueue = [];
  const context = {
    window: { confirm: () => true, ExamInteractiveAssignmentEditor: { resetState: () => {} } },
    examDistributionWorkspace: { officialSnapshot: clone(official),
      workspace: clone(originalWorkspace), officialEditWorkspace: null,
      activeMode: mode, officialReadDepth: 0 },
    getExamWorkspaceForMode: () => context.examDistributionWorkspace.workspace,
    setExamWorkspaceForMode: (_mode, workspace) => {
      context.examDistributionWorkspace.workspace = clone(workspace);
    },
    lastDurableExamSnapshot: null,
    examCloudLastError: null,
    setExamCloudStatus: () => {},
    examCloudRevision: 12, examCloudSaveTimer: null, state,
    StorageManager: {
      save: () => true,
      hydrateCore(payload) { context.liveCore = clone(payload); return true; },
      serialize() { return { schemaVersion: 8,
        officialSnapshot: clone(context.examDistributionWorkspace.officialSnapshot),
        workspace: clone(context.examDistributionWorkspace.workspace) }; }
    },
    cloneExamSnapshot: clone,
    captureExamOfficialStateIdentity: () => {},
    writeExamLocalCache: () => false,
    flushExamCloudSave: async () => ({ ok: true, revision: 13 }),
    queueExamCloudSave: payload => cloudQueue.push(clone(payload)),
    preserveExamLocalBackup: () => {}, recomputeDerivedState: () => {},
    renderExamDistributionWorkspace: () => {}, renderAll: () => {},
    showToast: (message, tone) => toasts.push({ message, tone })
  };
  vm.createContext(context);
  vm.runInContext(discardSource + '\nthis.discardExamDistributionWorkspace = discardExamDistributionWorkspace;',
    context, { filename: 'exam-command.html:discardExamDistributionWorkspace' });
  const result = await context.discardExamDistributionWorkspace();
  assert.equal(result, false, 'Failed local cache write must not report a successful discard.');
  assert.deepEqual(JSON.parse(JSON.stringify(context.examDistributionWorkspace.workspace)), originalWorkspace,
    'Exact draft payload and metadata must be restored after local write failure.');
  assert.equal(context.examDistributionWorkspace.activeMode, mode, 'Prior active/paused state must be restored.');
  assert.equal(context.liveCore.marker, mode ? 'draft-only-change' : 'official-snapshot',
    'Active drafts must be rehydrated while paused workspaces keep the official snapshot visible.');
  assert.deepEqual(JSON.parse(JSON.stringify(state.pendingDistributionProposal)),
    { id: 'draft-proposal-must-survive' }, 'Pending proposal must survive a failed local discard.');
  assert.equal(cloudQueue.length, 0, 'Failed local discard must not queue a cloud operation that clears the draft.');
  assert.ok(toasts.some(item => /استُعيدت المسودة كما كانت/.test(item.message)),
    'The user must be told the original draft was restored.');
}
(async () => {
  await verifyDiscardFailureRestores('new');
  await verifyDiscardFailureRestores('edit');
  await verifyDiscardFailureRestores(null);
  await verifyDiscardCloudFailureRestores('new');
  await verifyDiscardCloudFailureRestores('edit');
  await verifyDiscardCloudFailureRestores(null);
  console.log('Exam distribution workspace rollback and fresh-input preservation tests passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
