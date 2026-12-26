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
