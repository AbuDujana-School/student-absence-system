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
const pauseEnd = html.indexOf('\n    function withOfficialExamRead(', pauseStart);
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

assert.doesNotMatch(html, /discardExamDistributionWorkspace|exam-workspace-discard/,
  'Draft deletion must not have an internal implementation or UI control.');
assert.doesNotMatch(html, /إلغاء المسودة نهائياً|إلغاء المسودة/,
  'The workspace must not offer draft cancellation.');
const workspaceApiStart = html.indexOf('window.ExamDistributionWorkspace = {');
const workspaceApiEnd = html.indexOf('\n    };', workspaceApiStart);
assert.ok(workspaceApiStart >= 0 && workspaceApiEnd > workspaceApiStart,
  'The isolated workspace API must be available.');
assert.doesNotMatch(html.slice(workspaceApiStart, workspaceApiEnd), /\bdiscard\b/i,
  'The public workspace API must not expose a discard operation.');
assert.match(html, /id="exam-workspace-edit"/,
  'The official distribution must remain editable through its separate action.');
assert.match(html, /id="exam-workspace-resume"/,
  'A saved new-distribution draft must remain resumable through its separate action.');

console.log('Exam distribution workspace save, pause, resume and no-discard safety checks passed.');
