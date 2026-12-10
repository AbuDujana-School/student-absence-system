#!/usr/bin/env node
// Verifies server-side roles and independent Exam Control storage.

const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('exam-command.html', 'utf8');
assert.ok(
  html.includes('!/^\\/student-absence-system(?:\\/|$)/.test(location.pathname);'),
  'The exam page must enforce the official GitHub Pages project path, not only the shared hostname'
);

const requestStart = html.indexOf('async function examControlRequest(action, extra = {})');
assert.notEqual(requestStart, -1, 'The page must retain its isolated Exam Control request function');
const requestBody = html.slice(requestStart, html.indexOf('const token = getSchoolAppSessionToken();', requestStart));
assert.match(
  requestBody,
  /if\s*\(EXAM_CONTROL_IS_PREVIEW\)[\s\S]*?error\.status\s*=\s*503[\s\S]*?throw error/,
  'The request function itself must fail closed on preview, local, fork, and non-official hosts before reading a token or sending a request'
);
assert.ok(
  requestBody.indexOf('if (EXAM_CONTROL_IS_PREVIEW)') < requestBody.indexOf('throw error'),
  'The environment guard must run before the request can proceed'
);
const backend = fs.readFileSync('supabase/functions/exam-control/index.ts', 'utf8');
const storageMigration = fs.readFileSync(
  'supabase/migrations/20261209154149_create_isolated_exam_control_storage.sql',
  'utf8'
);
const rpcMigration = fs.readFileSync(
  'supabase/migrations/20261209154434_add_private_exam_control_rpc_gateway.sql',
  'utf8'
);
const atomicAuditMigration = fs.readFileSync(
  'supabase/migrations/20261209184403_exam_control_atomic_audit.sql',
  'utf8'
);

assert.match(backend, /Bearer \(\[a-f0-9\]\{64\}\)/i, 'Only a valid 64-character app session token is accepted');
assert.match(backend, /\.from\(["']app_sessions["']\)[\s\S]*?\.eq\(["']token_hash["'],\s*tokenHash\)/, 'The app session must be verified by its stored SHA-256 token hash');
assert.match(backend, /expires_at[\s\S]*?Date\.now\(\)/, 'Expired school app sessions must be rejected');

const accessedTables = [...backend.matchAll(/\.from\(\s*["']([^"']+)["']\s*\)/g)].map(match => match[1]);
assert.deepEqual(
  [...new Set(accessedTables)].sort(),
  ['app_sessions', 'school_settings', 'teachers'],
  'Exam Control may read only app identity/settings tables outside its isolated schema'
);

const rpcNames = [...backend.matchAll(/\.rpc\(\s*["']([^"']+)["']/g)].map(match => match[1]);
assert.ok(rpcNames.length > 0, 'Exam Control must use its private RPC gateway');
assert.ok(rpcNames.every(name => name.startsWith('exam_control_')), 'Every database RPC must be scoped to Exam Control');

assert.doesNotMatch(
  backend,
  /\\.rpc\\(\\s*["']exam_control_log_event["']/,
  'The Edge Function must not append a second audit write; the atomic save/access RPCs own their audit rows'
);
assert.match(atomicAuditMigration, /insert into exam_control\\.audit_events[\\s\\S]*?state_saved/i);
assert.match(atomicAuditMigration, /insert into exam_control\\.audit_events[\\s\\S]*?teacher_access_updated/i);

const getAccessStart = backend.indexOf('async function getAccess(');
const getAccessEnd = backend.indexOf('function validExamPayload(', getAccessStart);
assert.notEqual(getAccessStart, -1);
const getAccess = backend.slice(getAccessStart, getAccessEnd);
assert.match(getAccess, /principal\.isGeneralAdmin[\s\S]*?can_view:\s*true,\s*can_manage:\s*true/);
assert.match(getAccess, /can_view:\s*access\.can_view\s*===\s*true,\s*can_manage:\s*false/);
assert.match(getAccess, /principal\.type\s*===\s*"teacher"\s*\|\|\s*principal\.type\s*===\s*"admin"/);

const saveStart = backend.indexOf('if (body.action === "save_state")');
const accessReadStart = backend.indexOf('if (body.action === "get_teacher_access")', saveStart);
const saveAction = backend.slice(saveStart, accessReadStart);
assert.match(saveAction, /if\s*\(!access\.can_manage\)\s*return\s+reply\(403/);
assert.match(saveAction, /db\.rpc\(["']exam_control_save_state["']/);

const getGrantStart = backend.indexOf('if (body.action === "get_teacher_access")');
const setGrantStart = backend.indexOf('if (body.action === "update_teacher_access")', getGrantStart);
const getGrantAction = backend.slice(getGrantStart, setGrantStart);
assert.match(getGrantAction, /if\s*\(!principal\.isGeneralAdmin\)\s*return\s+reply\(403/);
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
  storageMigration + rpcMigration,
  /DROP\s+TABLE|TRUNCATE\s+TABLE|DELETE\s+FROM\s+public\.(teachers|students)/i,
  'Exam Control migrations must not remove or truncate existing school records'
);

assert.equal((rpcMigration.match(/security invoker/gi) || []).length, 5, 'All five RPC functions must remain SECURITY INVOKER');
assert.equal((rpcMigration.match(/revoke all on function public\.exam_control_/gi) || []).length, 5);
assert.equal((rpcMigration.match(/grant execute on function public\.exam_control_/gi) || []).length, 5);
assert.doesNotMatch(rpcMigration, /grant execute on function public\.exam_control_[^;]+ to (public|anon|authenticated)/i);

console.log('Exam Control server authorization and data-isolation regression tests passed.');
