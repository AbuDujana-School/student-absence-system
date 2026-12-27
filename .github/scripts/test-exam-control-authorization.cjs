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
assert.match(
  requestBody,
  /if\s*\(EXAM_CONTROL_IS_PREVIEW\)[\s\S]*?error\.status\s*=\s*503[\s\S]*?throw error/,
  'The request function itself must fail closed on preview, local, fork, and non-official hosts before reading a token or sending a request'
);
assert.ok(
  requestBody.indexOf('if (EXAM_CONTROL_IS_PREVIEW)') < requestBody.indexOf('throw error'),
  'The environment guard must run before the request can proceed'
);
const supabaseConfig = fs.readFileSync('supabase/config.toml', 'utf8');
assert.match(supabaseConfig, /\[functions\.exam-control\][\s\S]*?verify_jwt\s*=\s*false/, 'Exam Control must preserve its own school-app session authentication gateway');
const backend = fs.readFileSync('supabase/functions/exam-control/index.ts', 'utf8');
const studentAffairsBackend = fs.readFileSync('supabase/functions/student-affairs/index.ts', 'utf8');
const storageMigration = fs.readFileSync(
  'supabase/migrations/20261209154149_create_isolated_exam_control_storage.sql',
  'utf8'
);
const rpcMigration = fs.readFileSync(
  'supabase/migrations/20261209154434_add_private_exam_control_rpc_gateway.sql',
  'utf8'
);
const atomicAuditMigration = fs.readFileSync(
  'supabase/migrations/20261211113020_20261209184403_exam_control_atomic_audit.sql',
  'utf8'
);
const independentManagementMigration = fs.readFileSync(
  'supabase/migrations/20261211113043_20261211130000_exam_control_independent_management.sql',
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
for (const rpc of ['exam_control_get_control_settings', 'exam_control_fetch_state', 'exam_control_save_state', 'exam_control_set_frozen', 'exam_control_reset_schedule']) {
  assert.ok(rpcNames.includes(rpc), 'Missing private Exam Control RPC call: ' + rpc);
}

assert.doesNotMatch(
  backend,
  /\.rpc\(\s*["']exam_control_log_event["']/,
  'The Edge Function must not append a second audit write; the atomic save/access RPCs own their audit rows'
);
assert.match(atomicAuditMigration, /insert into exam_control\.audit_events[\s\S]*?state_saved/i);
assert.match(atomicAuditMigration, /insert into exam_control\.audit_events[\s\S]*?teacher_access_updated/i);
assert.match(backend, /body\.action === "get_control_settings"[\s\S]*?principal\.isGeneralAdmin/);
assert.match(backend, /body\.action === "set_control_frozen"[\s\S]*?exam_control_set_frozen/);
assert.match(backend, /body\.action === "reset_exam_schedule"[\s\S]*?exam_control_reset_schedule/);
const directObserverResetStart = backend.indexOf('if (body.action === "reset_exam_observers")');
const directObserverResetEnd = backend.indexOf('if (body.action === "reset_exam_schedule")', directObserverResetStart);
assert.notEqual(directObserverResetStart, -1, 'Legacy observer reset action must be explicitly intercepted');
assert.notEqual(directObserverResetEnd, -1, 'Observer reset rejection must precede the schedule reset action');
const directObserverResetGate = backend.slice(directObserverResetStart, directObserverResetEnd);
assert.match(directObserverResetGate, /return reply\(403/);
assert.doesNotMatch(directObserverResetGate, /db\.rpc|exam_control_reset_observers/,
  'The regular Exam Control session must never bypass the administrator password for observer reset');

const observerResetStart = studentAffairsBackend.indexOf('if (body?.action === "admin_reset_exam_observers")');
const observerResetEnd = studentAffairsBackend.indexOf('if (body?.action === "admin_reset_reserve_records")', observerResetStart);
assert.notEqual(observerResetStart, -1, 'Student Affairs must expose the server-side password-verified observer reset action');
assert.notEqual(observerResetEnd, -1, 'Observer reset action must remain isolated from the following reserve reset action');
const observerResetAction = studentAffairsBackend.slice(observerResetStart, observerResetEnd);
assert.match(observerResetAction, /readAuthorizedAppSession/);
assert.match(observerResetAction, /isGeneralAdminPrincipal\(principal\)[\s\S]*?hasFullAdministrativeAccess\(principal\)/);
assert.match(observerResetAction, /validPin\(pin\)/);
assert.match(observerResetAction, /rateLimit\(req\)[\s\S]*?failedLogin\(rate\.key\)/);
assert.match(observerResetAction, /verifyNewPin\(pin[\s\S]*?verifyExistingPin\(pin/);
assert.match(observerResetAction, /db\.rpc\([\s\S]*?["']exam_control_reset_observers["']/);
assert.match(observerResetAction, /clearFailedLogin\(rate\.key\)/);
assert.match(backend, /if \(settings\.is_frozen\)[\s\S]*?reply\(423/);
assert.match(backend, /const stateReadUsesAuthoritativeFreeze = body\.action === "get_state"/,
  'A state read may skip the separate settings lookup only when its state RPC is the freeze authority');
assert.match(backend, /if \(body\.action === "get_state"\)[\s\S]*?db\.rpc\("exam_control_fetch_state"\)[\s\S]*?data\?\.is_frozen === true/,
  'The get_state action must still reject the authoritative frozen state before returning the payload');
assert.match(backend, /has_explicit_view:\s*hasExplicitView[\s\S]*?has_explicit_control:\s*hasExplicitControl/);
assert.match(backend, /canManageTeacherPermissions/);
assert.ok(independentManagementMigration.includes("'g11Selection', '{}'::jsonb"));
assert.ok(independentManagementMigration.includes("'g11CommitteeSubjects', '{}'::jsonb"));
assert.ok(independentManagementMigration.includes("'g11ClassSettings', '{}'::jsonb"));
assert.ok(independentManagementMigration.includes("'examSchedule', '[]'::jsonb"));
assert.match(independentManagementMigration, /exam_control_fetch_state\(\)[\s\S]*?for share[\s\S]*?is_frozen/i);
assert.match(independentManagementMigration, /exam_control_save_state\([\s\S]*?for share[\s\S]*?v_is_frozen/i);
assert.match(independentManagementMigration, /alter table exam_control\.control_settings enable row level security/i);
assert.match(independentManagementMigration, /revoke all on table exam_control\.control_settings from public, anon, authenticated/i);
assert.match(independentManagementMigration, /grant select, insert, update on table exam_control\.control_settings to service_role/i);
for (const rpc of ['exam_control_set_frozen', 'exam_control_reset_schedule', 'exam_control_reset_observers']) {
  assert.ok(independentManagementMigration.includes('create or replace function public.' + rpc + '('), 'Missing function ' + rpc);
  assert.ok(independentManagementMigration.includes('revoke all on function public.' + rpc), 'Missing revoke for ' + rpc);
  assert.ok(independentManagementMigration.includes('grant execute on function public.' + rpc), 'Missing service-role grant for ' + rpc);
}
assert.match(independentManagementMigration, /for update[\s\S]*?exam_control\.state/i);
assert.match(independentManagementMigration, /exam_schedule_reset[\s\S]*?exam_observers_reset[\s\S]*?section_freeze_changed/i);

const getAccessStart = backend.indexOf('async function getAccess(');
const getAccessEnd = backend.indexOf('function validExamPayload(', getAccessStart);
assert.notEqual(getAccessStart, -1);
const getAccess = backend.slice(getAccessStart, getAccessEnd);
assert.match(getAccess, /principal\.isGeneralAdmin[\s\S]*?can_view:\s*true,\s*can_manage:\s*true/);
assert.match(getAccess, /readExamPermission\(principal,\s*"examFinalView"\)/);
assert.match(getAccess, /readExamPermission\(principal,\s*"examFinalControl"\)/);
assert.match(backend, /if \(principal\.permissions\.additionalAdmin === true\)[\s\S]*?hasOwnProperty\.call\(overrides, key\)/);
assert.match(backend, /permissions\.additionalAdmin === true && isPlainObject\(permissions\.additionalAdminOverrides\)/);
assert.match(getAccess, /controlGrant\s*===\s*null\s*\?\s*legacy\.can_manage\s*===\s*true\s*:\s*controlGrant/);
assert.match(getAccess, /canView\s*=\s*canManage\s*\|\|/);
assert.match(getAccess, /legacy\.can_view\s*===\s*true/);
assert.match(getAccess, /principal\.type\s*===\s*"teacher"\s*\|\|\s*principal\.type\s*===\s*"admin"/);

const saveStart = backend.indexOf('if (body.action === "save_state")');
const accessReadStart = backend.indexOf('if (body.action === "get_teacher_access")', saveStart);
const saveAction = backend.slice(saveStart, accessReadStart);
assert.match(saveAction, /if\s*\(!access\.can_manage\)\s*return\s+reply\(403/);
assert.match(saveAction, /db\.rpc\(["']exam_control_save_state["']/);
assert.ok(
  saveAction.includes('if (!principal.isGeneralAdmin)') &&
  saveAction.includes('gradingReleaseDecisionSignature(requestedDecisions)') &&
  saveAction.includes('gradingReleaseDecisionSignature(currentDecisions)'),
  'A non-general-admin manager must not change correction-release decisions in the cloud snapshot'
);
assert.ok(backend.includes('function gradingReleaseDecisionSignature(value: unknown)'),
  'The server must compare normalized correction-release decision signatures');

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

// Cache only the CORS preflight result; never cache POST data responses.
{
  const vm = require('node:vm');
  const headerStart = backend.indexOf('const corsHeaders = {');
  const replyStart = backend.indexOf('function reply(');
  const replyEnd = backend.indexOf('\n}', replyStart);
  const optionsStart = backend.indexOf('if (req.method === "OPTIONS")');
  const optionsEnd = backend.indexOf('\n', optionsStart);
  assert.ok(headerStart >= 0 && replyStart > headerStart && replyEnd > replyStart && optionsStart >= 0);
  const source = backend.slice(headerStart, replyEnd + 2)
    .replace('status: number, body: Record<string, unknown>): Response', 'status, body)') +
    '\nfunction handleOptions(req) { ' + backend.slice(optionsStart, optionsEnd) + ' }\n' +
    '({ handleOptions, reply })';
  const { handleOptions, reply } = vm.runInNewContext(source, { Response }, { timeout: 1000 });
  const preflight = handleOptions({ method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.body, null);
  assert.equal(preflight.headers.get('access-control-max-age'), '600');
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
  for (const status of [200, 400, 401, 403, 500]) {
    const response = reply(status, { synthetic: true });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('access-control-max-age'), null);
    assert.equal(response.headers.get('cache-control'), 'no-store, max-age=0');
    assert.equal(response.headers.get('pragma'), 'no-cache');
    for (const header of ['access-control-allow-origin', 'access-control-allow-headers', 'access-control-allow-methods']) {
      assert.equal(response.headers.get(header), preflight.headers.get(header));
    }
  }
  assert.equal(handleOptions({ method: 'POST' }), undefined);
  console.log('CORS preflight: bodyless 204, 600-second preflight-only cache, five uncached JSON response statuses.');
}

// Exercise the actual production policy functions in isolation. No network or
// Supabase credentials are available in this VM, and the mocked legacy ledger
// records each call. Enumerate every explicit/absent grant and legacy value.
async function verifyExamAccessQueryBudget() {
  const vm = require('node:vm');
  const permissionStart = backend.indexOf('function readExamPermission(');
  const permissionEnd = backend.indexOf('\nasync function readExamControlSettings(', permissionStart);
  const actualAccessEnd = backend.indexOf('\nfunction storedReserveAssignments(', getAccessStart);
  assert.ok(permissionStart >= 0 && permissionEnd > permissionStart && actualAccessEnd > getAccessStart);
  const plainObjectStart = backend.indexOf('function isPlainObject(');
  const plainObjectEnd = backend.indexOf('\nfunction bearerToken(', plainObjectStart);
  assert.ok(plainObjectStart >= 0 && plainObjectEnd > plainObjectStart);
  const policySource = backend.slice(plainObjectStart, plainObjectEnd)
    .replace('value: unknown): value is Record<string, unknown>', 'value)') + '\n' +
    backend.slice(permissionStart, permissionEnd)
      .replace('principal: Principal, key: string): boolean | null', 'principal, key)') + '\n' +
    backend.slice(getAccessStart, actualAccessEnd)
      .replace('principal: Principal', 'principal') + '\ngetAccess';
  let legacy = { can_manage: false, can_view: false };
  let calls = [];
  let failLegacy = false;
  const policy = vm.runInNewContext(policySource, {
    readTeacherAccess: async name => {
      calls.push(name);
      if (failLegacy) throw new Error('synthetic legacy failure');
      return legacy;
    }
  }, { timeout: 1000 });
  const grants = [null, false, true];
  let cases = 0;
  let savedReads = 0;
  for (const kind of ['teacher', 'admin', 'additional-admin-overrides']) {
    for (const control of grants) for (const view of grants) {
      for (const legacyManage of [false, true]) for (const legacyView of [false, true]) {
        legacy = { can_manage: legacyManage, can_view: legacyView };
        const explicit = {};
        if (control !== null) explicit.examFinalControl = control;
        if (view !== null) explicit.examFinalView = view;
        const permissions = kind === 'additional-admin-overrides'
          ? { additionalAdmin: true, additionalAdminOverrides: explicit }
          : explicit;
        calls = [];
        const actual = await policy({ type: kind === 'teacher' ? 'teacher' : 'admin',
          name: 'synthetic-user', isGeneralAdmin: false, permissions });
        const canManage = control === null ? legacyManage : control;
        const canView = canManage || (view === null ? legacyView : view);
        assert.equal(actual.can_manage, canManage);
        assert.equal(actual.can_view, canView);
        assert.equal(actual.is_general_admin, false);
        const expectedReads = control === null || (control === false && view === null) ? 1 : 0;
        assert.deepEqual(calls, expectedReads ? ['synthetic-user'] : []);
        cases++;
        savedReads += 1 - expectedReads;
      }
    }
  }
  // An explicit delegated override must still supersede its ordinary grant.
  calls = [];
  const delegated = { type: 'admin', name: 'synthetic-user', isGeneralAdmin: false,
    permissions: { additionalAdmin: true, examFinalControl: true, examFinalView: true,
      additionalAdminOverrides: { examFinalControl: false, examFinalView: false } } };
  assert.equal((await policy(delegated)).can_view, false);
  assert.deepEqual(calls, []);
  // Re-evaluate the same principal on the next request; avoid stale decisions.
  delegated.permissions.additionalAdminOverrides.examFinalView = true;
  assert.equal((await policy(delegated)).can_view, true);
  assert.deepEqual(calls, []);
  // Absent overrides inherit the ordinary explicitly stored grants.
  delegated.permissions.additionalAdminOverrides = {};
  assert.equal((await policy(delegated)).can_manage, true);
  assert.deepEqual(calls, []);
  // The existing general administrator and custom principal gates are unchanged.
  assert.equal((await policy({ type: 'admin', name: 'synthetic-admin',
    isGeneralAdmin: true, permissions: {} })).is_general_admin, true);
  assert.equal((await policy({ type: 'custom', name: 'synthetic-custom',
    isGeneralAdmin: false, permissions: { examFinalControl: true } })).can_view, false);
  assert.deepEqual(calls, []);
  // A needed legacy read failing must still fail closed, not invent a grant.
  failLegacy = true;
  await assert.rejects(policy({ type: 'teacher', name: 'synthetic-user',
    isGeneralAdmin: false, permissions: {} }), /synthetic legacy failure/);
  assert.deepEqual(calls, ['synthetic-user']);
  console.log('Exam access query budget: ' + cases + ' truth-table cases, ' +
    savedReads + ' redundant legacy reads avoided in the synthetic matrix.');
}
verifyExamAccessQueryBudget().then(() => {
  console.log('Exam Control server authorization and data-isolation regression tests passed.');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
