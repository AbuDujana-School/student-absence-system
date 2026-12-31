'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(process.env.EXAM_INTEGRATION_TEST_SOURCE ||
  path.join(__dirname, '../exam-control-integration.js'), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture({ modalHidden = false, contentHidden = false, alertsHidden = false, visibility = 'visible' } = {}) {
  const nodes = new Map();
  const listeners = {};
  const watched = new Map();
  const calls = [];
  let token = 'a'.repeat(64);
  let respond = async () => ({ ok: true, json: async () => ({ can_admin: true, is_frozen: false }) });
  function element(id, hidden, parent = null) {
    const classes = new Set(hidden ? ['hidden'] : []);
    const el = {
      id, parentElement: parent, hidden: false, dataset: {}, textContent: '', isConnected: true,
      classList: {
        contains: c => classes.has(c),
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        toggle: (c, flag) => { if (flag) classes.add(c); else classes.delete(c); }
      },
      closest(selector) {
        assert.equal(selector, '.hidden, [hidden]');
        for (let n = this; n; n = n.parentElement) {
          if (n.hidden || n.classList.contains('hidden')) return n;
        }
        return null;
      },
      remove() { nodes.delete(id); }
    };
    nodes.set(id,el);
    return el;
  }
  const modal = element('adminModal', modalHidden);
  const content = element('adminContentSection', contentHidden, modal);
  const alerts = element('sec-alerts', alertsHidden, content);
  const panel = element('examFinalFreezePanel', true, alerts);
  const status = element('examFinalFreezeStatus', false, panel);
  const button = element('examFinalFreezeButton', false, panel);
  element('dashboardSelectionView', true);
  element('teacherPermissionsModal', true);
  const document = {
    readyState:'complete', visibilityState: visibility,
    getElementById: id => nodes.get(id) || null,
    addEventListener: (type, cb) => { listeners['document:'+type] = cb; }
  };
  const window = {
    getExamControlSessionToken: () => token,
    addEventListener: (type, cb) => { listeners['window:'+type] = cb; },
    setInterval: () => 1
  };
  class MutationObserver {
    constructor(cb) { this.cb = cb; }
    observe(el) { watched.set(el,this.cb); }
  }
  vm.runInNewContext(source, {
    document, window, MutationObserver,
    location:{ hostname:'abudujana-school.github.io', pathname:'/student-absence-system/' },
    sessionStorage:{ getItem: () => token },
    fetch: async (_url, opts) => {
      calls.push(JSON.parse(opts.body).action);
      return respond(opts);
    }
  });
  async function mutate(el, hidden) {
    el.classList[hidden ? 'add' : 'remove']('hidden');
    watched.get(el)?.([{ target:el }]);
    await flush();
  }
  return { nodes, modal, content, alerts, panel, status, button, calls, document,
    mutate, window, setRespond: fn => { respond = fn; }, changeToken: () => { token = 'b'.repeat(64); },
    fireFocus: async () => { listeners['window:focus'](); await flush(); },
    fireVisibility: async () => { listeners['document:visibilitychange'](); await flush(); },
    refresh: () => window.examControlRefreshAdminPanels() };
}
const settingsCount = f => f.calls.filter(action => action === 'get_control_settings').length;

test('closed outer modal: no requests on startup, focus, or explicit incidental refresh', async () => {
  const f = fixture({ modalHidden:true });
  await flush();
  for (let i=0; i<12; i++) { await f.fireFocus(); await f.refresh(); }
  assert.equal(settingsCount(f),0);
  await f.mutate(f.modal,false);
  assert.equal(settingsCount(f),1);
  assert.equal(f.panel.classList.contains('hidden'),false);
  await f.mutate(f.modal,true);
  await f.fireFocus();
  assert.equal(settingsCount(f),1);
  await f.mutate(f.modal,false);
  assert.equal(settingsCount(f),2);
});

test('launcher hidden content keeps the selected Alerts section silent; reopen refreshes live', async () => {
  const f = fixture({ contentHidden:true });
  await flush();
  await f.fireFocus();
  assert.equal(settingsCount(f),0);
  await f.mutate(f.content,false);
  assert.equal(settingsCount(f),1);
  await f.mutate(f.content,true);
  await f.fireFocus();
  assert.equal(settingsCount(f),1);
});
test('hidden tab does not read freeze settings; visible return does', async () => {
  const f = fixture({ visibility:'hidden' });
  await flush();
  await f.fireFocus();
  await f.refresh();
  assert.equal(settingsCount(f),0);
  f.document.visibilityState='visible';
  await f.fireVisibility();
  assert.equal(settingsCount(f),1);
});
test('visible Alerts still queries the server every refresh and denies access on 403', async () => {
  const f = fixture();
  await flush();
  assert.equal(settingsCount(f),1);
  f.setRespond(async () => ({ok:true,json:async()=>({can_admin:true,is_frozen:true})}));
  await f.refresh();
  assert.equal(f.button.dataset.frozen,'true');
  assert.equal(settingsCount(f),2);
  f.setRespond(async () => ({ok:false,status:403,json:async()=>({error:'denied'})}));
  await f.refresh();
  assert.equal(settingsCount(f),3);
  assert.equal(f.panel.classList.contains('hidden'),true);
});
test('an older response cannot replace a newer freeze setting', async () => {
  const f = fixture();
  await flush();
  let resolveOld;
  f.setRespond(() => new Promise(resolve => { resolveOld=resolve; }));
  const old = f.refresh();
  f.setRespond(async () => ({ok:true,json:async()=>({can_admin:true,is_frozen:true})}));
  await f.refresh();
  resolveOld({ok:true,json:async()=>({can_admin:true,is_frozen:false})});
  await old;
  assert.equal(f.button.dataset.frozen,'true');
});
test('response from an earlier account is not applied after token changes', async () => {
  const f = fixture();
  await flush();
  let resolveOld;
  f.setRespond(() => new Promise(resolve => { resolveOld=resolve; }));
  const old = f.refresh();
  f.changeToken();
  resolveOld({ok:true,json:async()=>({can_admin:true,is_frozen:true})});
  await old;
  assert.equal(f.button.dataset.frozen,'false');
});
// Exercise the actual conditional state gateway and idle client in isolated VMs.
const cloudSource = fs.readFileSync(path.join(__dirname, '../exam-command-cloud.js'), 'utf8');
const edgeSource = fs.readFileSync(path.join(__dirname, '../supabase/functions/exam-control/index.ts'), 'utf8');
const actionStart = edgeSource.indexOf('if (body.action === "get_state")');
const actionEnd = edgeSource.indexOf('if (body.action === "save_floor_monitor_assignments")', actionStart);
const pollStart = cloudSource.indexOf('async function revalidateExamAccess()');
const pollEnd = cloudSource.indexOf('function applyExamReadOnlyMode()', pollStart);
assert.ok(actionStart >= 0 && actionEnd > actionStart && pollStart >= 0 && pollEnd > pollStart);

function stateGateway({ conditionalError = null, inconsistent = false } = {}) {
  let access = { can_view: true, can_manage: true, is_general_admin: true };
  let stored = { revision: 4, payload: { teachers: Array.from({ length: 500 }, (_, i) => ({
    id: 'synthetic-' + i, name: 'Synthetic teacher ' + i, subject: 'Synthetic subject'
  })) }, updated_at: null, updated_by: 'fixture' };
  let accessChecks = 0, reads = 0;
  const rpcCalls = [], dbBytes = [];
  const handle = vm.runInNewContext('async function handle(body, principal) {' +
    edgeSource.slice(actionStart, actionEnd) + '}\nhandle', {
    getAccess: async () => { accessChecks++; return access; },
    db: { rpc: async (name, args) => {
      rpcCalls.push(name);
      reads++;
      let data = stored;
      if (name === 'exam_control_fetch_state_if_changed') {
        if (conditionalError) return { data: null, error: { code: conditionalError } };
        if (inconsistent) return { data: { not_modified: true, revision: 99 }, error: null };
        if (stored && !stored.is_frozen && stored.revision === args.p_known_revision) {
          const { payload, ...metadata } = stored;
          data = { ...metadata, not_modified: true };
        }
      } else {
        assert.equal(name, 'exam_control_fetch_state');
      }
      dbBytes.push(Buffer.byteLength(JSON.stringify(data)));
      return { data, error: null };
    } },
    reply: (status, body) => ({ status, body })
  });
  return {
    read: extra => handle({ action: 'get_state', ...extra }, { type: 'admin', name: 'fixture' }),
    get accessChecks() { return accessChecks; }, get reads() { return reads; },
    rpcCalls, dbBytes,
    setAccess: value => { access = value; },
    setState: value => { stored = value; },
    get stored() { return stored; },
    get access() { return access; }
  };
}
function idleDevice(gateway, { legacy = false } = {}) {
  const calls = [], hydrated = [], cached = [], errors = [];
  let reloads = 0;
  const context = {
    examCloudAccess: { canManage: true, isGeneralAdmin: true },
    examCloudRevision: 4, lastExamAccessCheckAt: 0,
    examCloudSaving: false, examCloudPendingPayload: null, examCloudConflict: null,
    document: { visibilityState: 'visible' },
    isExamEditableControlFocused: () => false,
    examControlRequest: async (action, extra) => {
      calls.push({ action, extra });
      if (action === 'get_access') return gateway.access;
      const result = await gateway.read(legacy ? {} : extra);
      if (result.status !== 200) throw Object.assign(new Error('denied'), { status: result.status });
      if (legacy) {
        const { can_view, is_general_admin, ...old } = result.body;
        return old;
      }
      return result.body;
    },
    StorageManager: { hydrate: payload => { hydrated.push(payload); return true; }, serialize: () => ({}) },
    writeExamLocalCache: (payload, revision) => { cached.push({ payload, revision }); return true; },
    recomputeDerivedState: () => {}, renderAll: () => {}, EXAM_COMMITTEES_VIEWER_MODE: false,
    showToast: () => {}, setExamCloudStatus: () => {}, showExamBootFailure: message => errors.push(message),
    location: { reload: () => { reloads++; } }
  };
  const poll = vm.runInNewContext(cloudSource.slice(pollStart, pollEnd) + '\nrevalidateExamAccess', context);
  return { context, calls, hydrated, cached, errors, get reloads() { return reloads; },
    poll: async () => { context.lastExamAccessCheckAt = 0; await poll(); } };
}

test('unchanged revision omits the payload only after live access and authoritative freeze checks', async () => {
  const gateway = stateGateway();
  const baseline = await gateway.read({});
  const unchanged = await gateway.read({ known_revision: 4 });
  const changed = await gateway.read({ known_revision: 3 });
  const invalid = await gateway.read({ known_revision: '4' });
  assert.equal(baseline.status, 200);
  assert.equal(unchanged.body.not_modified, true);
  assert.equal(Object.hasOwn(unchanged.body, 'payload'), false);
  assert.equal(changed.body.payload.teachers.length, 500);
  assert.equal(invalid.body.payload.teachers.length, 500);
  const before = Buffer.byteLength(JSON.stringify(baseline.body));
  const after = Buffer.byteLength(JSON.stringify(unchanged.body));
  assert.ok(after < before / 10);
  console.log('Synthetic exam-state response bytes: ' + before + ' -> ' + after);
  assert.equal(gateway.accessChecks, 4);
  assert.equal(gateway.reads, 4);
  assert.deepEqual(gateway.rpcCalls, ['exam_control_fetch_state', 'exam_control_fetch_state_if_changed',
    'exam_control_fetch_state_if_changed', 'exam_control_fetch_state']);
  assert.ok(gateway.dbBytes[1] < gateway.dbBytes[0] / 10);
  console.log('Synthetic database RPC response bytes: ' + gateway.dbBytes[0] + ' -> ' + gateway.dbBytes[1]);
  gateway.setState({ is_frozen: true });
  assert.equal((await gateway.read({ known_revision: 4 })).status, 423);
  gateway.setAccess({ can_view: false, can_manage: false, is_general_admin: false });
  const previousReads = gateway.reads;
  assert.equal((await gateway.read({ known_revision: 4 })).status, 403);
  assert.equal(gateway.reads, previousReads);
});

test('idle devices use one live request, skip unchanged hydration, and receive a changed revision', async () => {
  const gateway = stateGateway();
  const a = idleDevice(gateway), b = idleDevice(gateway);
  await a.poll(); await b.poll();
  assert.equal(a.calls.length, 1); assert.equal(b.calls.length, 1);
  assert.equal(a.calls[0].extra.known_revision, 4);
  assert.equal(a.hydrated.length, 0); assert.equal(b.hydrated.length, 0);
  gateway.setState({ ...gateway.stored, revision: 5, payload: { synthetic: 'remote update' } });
  await a.poll(); await b.poll();
  assert.equal(a.context.examCloudRevision, 5); assert.equal(b.context.examCloudRevision, 5);
  assert.equal(a.hydrated.length, 1); assert.equal(b.hydrated.length, 1);
  assert.equal(a.cached[0].revision, 5); assert.equal(b.cached[0].revision, 5);
});

test('pending edits still recheck access without reading or overwriting state; legacy Edge falls back', async () => {
  const gateway = stateGateway();
  const busy = idleDevice(gateway);
  busy.context.examCloudPendingPayload = { local: true };
  await busy.poll();
  assert.deepEqual(busy.calls.map(c => c.action), ['get_access']);
  assert.equal(busy.hydrated.length, 0);
  assert.equal(gateway.reads, 0);
  const unsaved = idleDevice(gateway);
  unsaved.context.ExamInteractiveAssignmentEditor = { hasUnsavedChanges: true };
  await unsaved.poll();
  assert.deepEqual(unsaved.calls.map(c => c.action), ['get_access']);
  assert.equal(unsaved.hydrated.length, 0);
  const legacy = idleDevice(gateway, { legacy: true });
  await legacy.poll();
  assert.deepEqual(legacy.calls.map(c => c.action), ['get_state', 'get_access']);
  assert.equal(legacy.hydrated.length, 0);
  gateway.setAccess({ can_view: true, can_manage: false, is_general_admin: false });
  await busy.poll(); assert.equal(busy.reloads, 1);
});

test('freeze, revocation and a local edit beginning in flight never hydrate state', async () => {
  const gateway = stateGateway();
  const frozen = idleDevice(gateway);
  gateway.setState({ is_frozen: true });
  await frozen.poll(); assert.equal(frozen.context.examCloudAccess, null);
  assert.equal(frozen.errors.length, 1);
  const revoked = idleDevice(gateway);
  gateway.setAccess({ can_view: false, can_manage: false, is_general_admin: false });
  await revoked.poll(); assert.equal(revoked.context.examCloudAccess, null);
  gateway.setAccess({ can_view: true, can_manage: true, is_general_admin: true });
  gateway.setState({ revision: 5, payload: { synthetic: 'changed' } });
  const editing = idleDevice(gateway);
  const request = editing.context.examControlRequest;
  editing.context.examControlRequest = async (...args) => {
    const response = await request(...args);
    editing.context.examCloudPendingPayload = { local: true };
    return response;
  };
  await editing.poll();
  assert.equal(editing.hydrated.length, 0);
  assert.equal(editing.context.examCloudRevision, 4);
});


test('conditional RPC falls back only when absent; other failures do not read legacy state', async () => {
  const old = stateGateway({ conditionalError: 'PGRST202' });
  assert.equal((await old.read({ known_revision: 4 })).body.not_modified, true);
  assert.deepEqual(old.rpcCalls, ['exam_control_fetch_state_if_changed', 'exam_control_fetch_state']);
  const denied = stateGateway({ conditionalError: '42501' });
  await assert.rejects(denied.read({ known_revision: 4 }), /Unable to read/);
  assert.deepEqual(denied.rpcCalls, ['exam_control_fetch_state_if_changed']);
  const inconsistent = stateGateway({ inconsistent: true });
  await assert.rejects(inconsistent.read({ known_revision: 4 }), /Invalid conditional/);
});

test('offline failure preserves the local revision; reconnect hydrates both devices once', async () => {
  const gateway = stateGateway();
  const a = idleDevice(gateway), b = idleDevice(gateway);
  const request = a.context.examControlRequest;
  a.context.examControlRequest = async () => { throw new Error('offline'); };
  gateway.setState({ ...gateway.stored, revision: 5, payload: { synthetic: 'remote' } });
  await a.poll(); await b.poll();
  assert.equal(a.context.examCloudRevision, 4);
  assert.equal(a.hydrated.length, 0);
  assert.equal(b.context.examCloudRevision, 5);
  a.context.examControlRequest = request;
  await a.poll(); await b.poll();
  assert.equal(a.context.examCloudRevision, 5);
  assert.equal(a.hydrated.length, 1);
  assert.equal(b.hydrated.length, 1);
});


// Boot mode budget: execute the actual client helper against the actual mocked
// state gateway. No school accounts, live credentials, or production requests.
const bootReadStart = cloudSource.indexOf('async function readExamBootState(');
const bootReadEnd = cloudSource.indexOf('async function bootExamCloud()', bootReadStart);
assert.ok(bootReadStart >= 0 && bootReadEnd > bootReadStart);

function bootDevice(gateway, { viewer = true, legacy = false, denied = null } = {}) {
  const actions = [];
  const bootRead = vm.runInNewContext(cloudSource.slice(bootReadStart, bootReadEnd) +
    '\nreadExamBootState', {
      EXAM_COMMITTEES_VIEWER_MODE: viewer,
      examControlRequest: async action => {
        actions.push(action);
        if (action === 'get_access') {
          if (denied) throw Object.assign(new Error('denied'), { status: denied });
          return { ...gateway.access, principal: { type: 'teacher', name: 'fixture' } };
        }
        const result = await gateway.read({});
        if (result.status !== 200) throw Object.assign(new Error('denied'), { status: result.status });
        if (legacy) {
          const { can_view, is_general_admin, principal, ...old } = result.body;
          return old;
        }
        return result.body;
      }
    });
  return { actions, boot: (admin = false, standalone = false) => bootRead(admin, standalone) };
}

test('modern viewer boot uses a single live state request per device, not two', async () => {
  const g = stateGateway();
  for (const permission of [
    { can_view: true, can_manage: false, is_general_admin: false },
    { can_view: true, can_manage: true, is_general_admin: true }
  ]) {
    g.setAccess(permission);
    const a = bootDevice(g);
    const b = bootDevice(g);
    const first = await a.boot();
    const second = await b.boot();
    for (const result of [first, second]) {
      assert.equal(result.access.can_manage, permission.can_manage);
      assert.equal(result.access.is_general_admin, permission.is_general_admin);
      assert.equal(result.cloud.revision, 4);
      assert.equal(result.cloud.payload.teachers.length, 500);
      assert.equal(result.access.principal.name, 'fixture');
    }
    assert.deepEqual(a.actions, ['get_state']);
    assert.deepEqual(b.actions, ['get_state']);
  }
  assert.equal(g.accessChecks, 4);
  assert.equal(g.reads, 4);
  console.log('Synthetic modern viewer boot request budget: 8 -> 4 for four openings (50% fewer POST requests).');
});

test('legacy viewer still checks live access; denied fallback cannot return state', async () => {
  const g = stateGateway();
  const old = bootDevice(g, { legacy: true });
  assert.equal((await old.boot()).access.can_view, true);
  assert.deepEqual(old.actions, ['get_state', 'get_access']);
  const denied = bootDevice(g, { legacy: true, denied: 403 });
  await assert.rejects(denied.boot(), error => error.status === 403);
  assert.deepEqual(denied.actions, ['get_state', 'get_access']);
});

test('frozen and revoked viewer boots fail before any fallback or hydration', async () => {
  const g = stateGateway();
  g.setState({ is_frozen: true });
  const frozen = bootDevice(g);
  await assert.rejects(frozen.boot(), error => error.status === 423);
  assert.deepEqual(frozen.actions, ['get_state']);
  g.setAccess({ can_view: false, can_manage: false, is_general_admin: false });
  const revoked = bootDevice(g);
  const previousReads = g.reads;
  await assert.rejects(revoked.boot(), error => error.status === 403);
  assert.deepEqual(revoked.actions, ['get_state']);
  assert.equal(g.reads, previousReads);
});

test('manager and standalone boot retain authorization before state retrieval', async () => {
  const g = stateGateway();
  const manager = bootDevice(g, { viewer: false });
  assert.equal((await manager.boot(true)).cloud.revision, 4);
  assert.deepEqual(manager.actions, ['get_access', 'get_state']);
  const standalone = bootDevice(g);
  assert.equal((await standalone.boot(true, true)).access.is_general_admin, true);
  assert.deepEqual(standalone.actions, ['get_access', 'get_state']);
  g.setAccess({ can_view: true, can_manage: false, is_general_admin: false });
  const forbiddenManager = bootDevice(g);
  await assert.rejects(forbiddenManager.boot(true));
  assert.deepEqual(forbiddenManager.actions, ['get_access']);
  const forbiddenStandalone = bootDevice(g);
  await assert.rejects(forbiddenStandalone.boot(true, true));
  assert.deepEqual(forbiddenStandalone.actions, ['get_access']);
});

test('unrelated modal changes do not repeat home access or visible freeze settings', async () => {
  const f = fixture();
  await flush();
  await f.mutate(f.nodes.get('dashboardSelectionView'), false);
  f.calls.length = 0;
  for (let i = 0; i < 10; i++) {
    await f.mutate(f.nodes.get('teacherPermissionsModal'), false);
    await f.mutate(f.nodes.get('teacherPermissionsModal'), true);
  }
  console.log('20 unrelated modal transitions: ' + f.calls.filter(a => a === 'get_access').length + ' home access, ' + settingsCount(f) + ' freeze setting requests');
  assert.equal(f.calls.filter(a => a === 'get_access').length, 0);
  assert.equal(settingsCount(f), 0);
  await f.mutate(f.alerts, true);
  await f.mutate(f.alerts, false);
  assert.equal(settingsCount(f), 1);
  assert.equal(f.calls.filter(a => a === 'get_access').length, 0);
  await f.fireFocus();
  assert.equal(f.calls.filter(a => a === 'get_access').length, 1);
  assert.equal(settingsCount(f), 2);
});
test('home read is not shared with a new account and old denial does not remove its card', async () => {
  const f = fixture({ modalHidden: true });
  await flush();
  let resolveOld;
  f.setRespond(() => new Promise(resolve => { resolveOld = resolve; }));
  await f.mutate(f.nodes.get('dashboardSelectionView'), false);
  f.changeToken();
  f.setRespond(async () => ({ok:true,json:async()=>({can_view:false})}));
  await f.fireFocus();
  assert.equal(f.calls.filter(a=>a==='get_access').length, 2);
  const card = { removed: false, remove() { this.removed = true; } };
  f.nodes.set('examControlDashboardCard', card);
  resolveOld({ok:false,status:403,json:async()=>({error:'denied'})});
  await flush();
  assert.equal(card.removed, false);
});
