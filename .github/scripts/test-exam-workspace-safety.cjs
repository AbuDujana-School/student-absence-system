#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('exam-command.html', 'utf8');
const discardStart = html.indexOf('async function discardExamDistributionWorkspace()');
const discardEnd = html.indexOf('\\n    function withOfficialExamRead(', discardStart);
assert.ok(discardStart >= 0 && discardEnd > discardStart,
  'The workspace discard function must remain available for isolated safety testing.');
const discardSource = html.slice(discardStart, discardEnd);

const beginStart = html.indexOf('function beginExamDistributionWorkspace(mode)');
const beginEnd = html.indexOf('\\n    function resumeExamDistributionWorkspace()', beginStart);
assert.ok(beginStart >= 0 && beginEnd > beginStart,
  'The new/edit workspace initializer must remain available.');
const beginSource = html.slice(beginStart, beginEnd);
assert.match(beginSource, /draft\\.assignments\\s*=\\s*\\(official\\.assignments\\s*\\|\\|\\s*\\[\\]\\)/,
  'A fresh distribution must reset the ordinary committee assignments.');
assert.doesNotMatch(beginSource, /draft\\.specialCommittee\\s*=/,
  'A fresh distribution must preserve separately entered special-committee settings and manual slots.');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

async function verifyDiscardFailureRestores(mode) {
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
  const state = {
    pendingDistributionProposal: { id: 'draft-proposal-must-survive' }
  };
  const toasts = [];
  const hydratedPayloads = [];
  const cloudQueue = [];
  const context = {
    window: { confirm: () => true },
    examDistributionWorkspace: {
      officialSnapshot: clone(official),
      workspace: clone(originalWorkspace),
      activeMode: mode,
      officialReadDepth: 0
    },
    examCloudRevision: 12,
    examCloudSaveTimer: null,
    state,
    StorageManager: {
      save: () => true,
      hydrateCore(payload) {
        context.liveCore = clone(payload);
        hydratedPayloads.push(clone(payload));
        return true;
      },
      serialize() {
        return {
          schemaVersion: 8,
          officialSnapshot: clone(context.examDistributionWorkspace.officialSnapshot),
          workspace: clone(context.examDistributionWorkspace.workspace)
        };
      }
    },
    cloneExamSnapshot: clone,
    writeExamLocalCache: () => false,
    flushExamCloudSave: async () => ({ ok: true, revision: 13 }),
    queueExamCloudSave: payload => cloudQueue.push(clone(payload)),
    preserveExamLocalBackup: () => {},
    recomputeDerivedState: () => {},
    renderExamDistributionWorkspace: () => {},
    renderAll: () => {},
    showToast: (message, tone) => toasts.push({ message, tone })
  };

  vm.createContext(context);
  vm.runInContext(
    discardSource + '\\nthis.discardExamDistributionWorkspace = discardExamDistributionWorkspace;',
    context,
    { filename: 'exam-command.html:discardExamDistributionWorkspace' }
  );
  const result = await context.discardExamDistributionWorkspace();

  assert.equal(result, false, 'A failed local cache write must not report successful discard.');
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.examDistributionWorkspace.workspace)),
    originalWorkspace,
    'The exact original draft payload and metadata must be restored after local write failure.'
  );
  assert.equal(context.examDistributionWorkspace.activeMode, mode,
    'The previous active/paused state must be restored exactly.');
  assert.equal(context.liveCore.marker, mode ? 'draft-only-change' : 'official-snapshot',
    'An active draft must be rehydrated; a paused draft must leave the official snapshot visible.');
  assert.deepEqual(
    JSON.parse(JSON.stringify(state.pendingDistributionProposal)),
    { id: 'draft-proposal-must-survive' },
    'A pending distribution proposal must not be silently discarded by a failed local write.'
  );
  assert.equal(cloudQueue.length, 0,
    'A failed local discard must not queue a cloud operation that clears the saved draft.');
  assert.ok(toasts.some(item => /استُعيدت المسودة الأصلية/.test(item.message)),
    'The user must be told that the original draft was restored.');
}

(async () => {
  await verifyDiscardFailureRestores('new');
  await verifyDiscardFailureRestores('edit');
  await verifyDiscardFailureRestores(null);
  console.log('Exam distribution workspace rollback and fresh-input preservation tests passed.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
