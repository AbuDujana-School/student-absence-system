#!/usr/bin/env node
// Verifies server-side roles and independent Exam Control storage.

const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('exam-command.html', 'utf8') + '\n' + fs.readFileSync('exam-command-cloud.js', 'utf8');
assert.ok(
  html.includes('!/^\\/student-absence-system(?:\\/|$)/.test(location.pathname);'),
  'The exam page must enforce the official GitHub Pages project path, not only the shared hostname'
);

const requestStart = html.indexOf('async function examControlRequest(action, extra = {})');
assert.notEqual(requestStart, -1, 'The page must retain its isolated Exam Control request function');
const requestBody = html.slice(requestStart, html.indexOf('const token = getSchoolAppSessionToken();', requestStart));
assert.ok(saveAction.includes('if (!principal.isGeneralAdmin)') &&
  saveAction.includes('gradingReleaseDecisionSignature(requestedDecisions)') &&
  saveAction.includes('gradingReleaseDecisionSignature(currentDecisions)'),
  'A non-general-admin manager must not change correction-release decisions in the cloud snapshot'
);
assert.ok(backend.includes('function gradingReleaseDecisionSignature(value: unknown)'),
  'The server must compare normalized correction-release decision signatures');
assert.match(backend, /function gradingReleaseDecisionSignature\\(value: unknown\\)/);

const getGrantStart = backend.indexOf('if (body.action === "get_teacher_access")');
const setGrantStart = backend.indexOf('if (body.action === "update_teacher_access")', getGrantStart);
const getGrantAction = backend.slice(getGrantStart, setGrantStart);
assert.match(getGrantAction, /canManageTeacherPermissions/);
assert.match(getGrantAction, /principal\.isGeneralAdmin\s*\|\|/);
assert.match(getGrantAction, /teacher\.role\s*!==\s*"teacher"/);

const updateGrantEnd = backend.indexOf('return reply(400, { error: "Unknown exam-control action."', setGrantStart);
const updateGrantAction = backend.slice(setGrantStart, updateGrantEnd);
assert.match(updateGrantAction, /if\s*\(!principal\.isGeneralAdmin\)\s*return\s+reply\(403/);
assert.match(updateGrantAction, /body\.can_manage\s*===\s*true[\s\S]*?return\s+reply\(403/);
assert.match(updateGrantAction, /p_can_manage:\s*false/);
assert.match(updateGrantAction, /db\.rpc\(["']exam_control_set_teacher_access["']/);

assert.match(storageMigration, /revoke all on schema exam_control from public, anon, authenticated;/i);
assert.match(storageMigration, /grant usage on schema exam_control to service_role;/i);
for (const table of ['state', 'teacher_access', 'audit_events']) {
  assert.match(storageMigration, new RegExp('alter table exam_control\\.' + table + ' enable row level security;', 'i'));
  assert.match(storageMigration, new RegExp('revoke all on table exam_control\\.' + table + ' from public, anon, authenticated;', 'i'));
  assert.match(storageMigration, new RegExp('grant [^;]+ on table exam_control\\.' + table + ' to service_role;', 'i'));
}
assert.doesNotMatch(
  storageMigration + rpcMigration + independentManagementMigration,
  /DROP\s+TABLE|TRUNCATE\s+TABLE|DELETE\s+FROM\s+public\.(teachers|students)/i,
  'Exam Control migrations must not remove or truncate existing school records'
);

assert.equal((rpcMigration.match(/security invoker/gi) || []).length, 5, 'All five RPC functions must remain SECURITY INVOKER');
assert.equal((rpcMigration.match(/revoke all on function public\.exam_control_/gi) || []).length, 5);
assert.equal((rpcMigration.match(/grant execute on function public\.exam_control_/gi) || []).length, 5);
assert.doesNotMatch(rpcMigration, /grant execute on function public\.exam_control_[^;]+ to (public|anon|authenticated)/i);

console.log('Exam Control server authorization and data-isolation regression tests passed.');
