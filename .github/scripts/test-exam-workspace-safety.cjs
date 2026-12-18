#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('exam-command.html', 'utf8');
const discardStart = html.indexOf('async function discardExamDistributionWorkspace()');
const discardEnd = html.indexOf('\n    function withOfficialExamRead(', discardStart);
assert.ok(discardStart >= 0 && discardEnd > discardStart, 'Discard function must be available.');
const discardSource = html.slice(discardStart, discardEnd);
const beginStart = html.indexOf('async function beginExamDistributionWorkspace(mode)');
const beginEnd = html.indexOf('\n    function resumeExamDistributionWorkspace()', beginStart);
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
    window: { confirm: () => true },
    examDistributionWorkspace: { officialSnapshot: clone(official),
      workspace: clone(originalWorkspace), activeMode: mode, officialReadDepth: 0 },
    examCloudRevision: 12, examCloudSaveTimer: null, state,
    StorageManager: {
      save: () => true,
      hydrateCore(payload) { context.liveCore = clone(payload); return true; },
      serialize() { return { schemaVersion: 8,
        officialSnapshot: clone(context.examDistributionWorkspace.officialSnapshot),
        workspace: clone(context.examDistributionWorkspace.workspace) }; }
    },
    cloneExamSnapshot: clone,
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
  assert.ok(toasts.some(item => /استُعيدت المسودة الأصلية/.test(item.message)),
    'The user must be told the original draft was restored.');
}
(async () => {
  await verifyDiscardFailureRestores('new');
  await verifyDiscardFailureRestores('edit');
  await verifyDiscardFailureRestores(null);
  console.log('Exam distribution workspace rollback and fresh-input preservation tests passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
