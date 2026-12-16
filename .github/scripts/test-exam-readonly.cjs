#!/usr/bin/env node
// Guard read-only behavior against UI regressions in Exam Control.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('exam-command.html', 'utf8') + '\n' + fs.readFileSync('exam-command-cloud.js', 'utf8');
const dashboard = fs.readFileSync('exam-command-dashboard.js', 'utf8');
const start = html.indexOf('function applyExamReadOnlyMode()');
const end = html.indexOf('// A read-only grant can browse, inspect and print', start);

assert.notEqual(start, -1, 'Read-only mode function must exist');
assert.notEqual(end, -1, 'Read-only enforcement block must follow the function');
const guard = html.slice(start, end);

assert.match(
  guard,
  /querySelectorAll\(['"]#tab-stage input,#tab-stage select,#tab-stage textarea['"]\)/,
  'Read-only mode must disable every editable control in the stage panel, including Grade 11 subject selectors'
);
assert.match(
  guard,
  /getElementById\(['"]chk-grading-release['"]\)[\s\S]{0,220}\.disabled\s*=\s*true/,
  'The grading-release toggle outside the stage panel must be disabled for read-only users'
);
assert.match(
  guard,
  /querySelectorAll\(['"]#tab-teachers input,#tab-teachers select,#tab-teachers textarea,#tab-teachers button['"]\)/,
  'Teacher management controls must remain disabled for read-only users'
);
assert.match(
  html,
  /#chk-grading-release/,
  'The document-level read-only click guard must retain explicit grading toggle protection'
);
assert.match(
  html,
  /id="chk-grading-release" type="checkbox" checked disabled aria-disabled="true"/,
  'Next-day subject correction release is a fixed official rule, not an optional toggle'
);
assert.doesNotMatch(
  html,
  /document\.getElementById\(['"]chk-grading-release['"]\)\.addEventListener\(['"]change['"]/,
  'The fixed correction-release rule must not be disabled through a change handler'
);
assert.match(
  dashboard,
  /data-g11-track=/,
  'Regression scope: Grade 11 subject selectors are dynamically rendered by the dashboard module'
);
assert.match(
  guard,
  /querySelectorAll\(['"]#tab-stage \[data-g11-all\],#tab-stage \[data-g11-none\],#tab-stage \[data-g11-track-all\]['"]\)/,
  'Read-only mode must disable Grade 11 actions that alter selected committees or tracks'
);
assert.match(
  html,
  /'\[data-g11-all\]','\[data-g11-none\]','\[data-g11-track-all\]'/,
  'The capture-phase guard must block Grade 11 committee and track mutations'
);
const openCommitteeStart = html.search(/function openCommitteeModal\\(uid(?:,\\s*source\\s*=\\s*null)?\\)/);
const openCommitteeEnd = html.indexOf('// Atomic Single-Committee Auto-Assign', openCommitteeStart);
const openCommittee = html.slice(openCommitteeStart, openCommitteeEnd);
assert.match(
  openCommittee,
  /if\s*\(!state\.assignments\)[\s\S]*?showToast\([\s\S]*?return;[\s\S]*?if\s*\(!c\)[\s\S]*?showToast\([\s\S]*?return;/,
  'Opening a committee without saved assignments must show a notice and never allocate implicitly'
);
assert.doesNotMatch(
  openCommittee,
  /runDistribution\s*\(/,
  'Opening a committee must never run allocation; proposals are created only from the explicit distribution manager'
);
assert.match(
  html,
  /save\(\)\s*\{\s*if\s*\(!examCloudAccess\s*\|\|\s*examCloudAccess\.canManage\s*!==\s*true\s*\|\|\s*examCloudConflict\)\s*return false;/,
  'Local/cloud persistence must remain blocked unless the user has explicit manager access'
);


const renderStageStart = dashboard.indexOf('function renderStage(stageKey)');
assert.notEqual(renderStageStart, -1, 'Dynamic stage renderer must exist in the dashboard module');
const renderStage = dashboard.slice(renderStageStart);
assert.match(
  renderStage,
  /renderHeaderStats\(\);[\s\S]{0,240}applyExamReadOnlyMode\(\);/,
  'Read-only mode must be re-applied after Grade 11 dynamic controls are rendered'
);

assert.match(
  guard,
  /querySelectorAll\(['"]#tab-grading-release input,#tab-grading-release select,#tab-grading-release textarea,#tab-grading-release button['"]\)/,
  'Read-only mode must disable every correction-release editor control'
);
assert.match(
  html,
  /'#nav-exam-grading-release','\[data-tab="grading-release"\]'/,
  'The capture-phase guard must block opening correction-release management for read-only users'
);

console.log('Exam Control read-only interaction regression tests passed.');
