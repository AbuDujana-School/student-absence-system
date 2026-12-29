import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const start = source.indexOf('async function saveAttendanceSession() {');
const end = source.indexOf('/* ============ Morning Assembly Lateness', start);
assert.ok(start >= 0 && end > start);
const implementation = source.slice(start, end);
const key = '2026-12-29_9/1_p1';
function fixture({existing = null, records = {}, dirty = false, pending = false, online = true, localOnly = false, save} = {}) {
  const calls = {cloud: 0, load: 0, pulse: 0, competition: 0};
  const nodes = {
    saveSessionBtn: {disabled: false, innerHTML: ''},
    sessionPeriodSelect: {value: '1'},
    attendanceView: {classList: {contains: () => false}},
    unsavedStatusIndicator: {textContent: ''}
  };
  const ctx = {
    selectedClass: '9/1', activeUser: {name: 'Synthetic Teacher'}, db: {students: {'9/1': ['Synthetic Student']}, attendance: existing ? {[key]: existing} : {}},
    currentAttendanceRecord: {...records}, dirtySets: {attendance: new Set(pending ? [key] : [])},
    attendanceDirty: dirty, attendanceUndoStack: [], localOnlySession: localOnly, navigator: {onLine: online},
    cloudDataLoadState: 'ready', cloudWritesBlockedByManifestFailure: false, cloudSaveInProgress: false,
    document: {getElementById: id => nodes[id]}, window: {refreshSchoolDayPulse: () => calls.pulse++},
    showToast() {}, console, getOmanLocalDate: () => '2026-12-29',
    getTrustedDate: () => new Date('2026-12-29T10:00:00Z'),
    syncValuesEqual: (a,b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null),
    hasPendingOfflineRecordChanges: () => ctx.dirtySets.attendance.size > 0,
    hasUnexpiredAppAuthSession: () => true,
    saveSystemDataToCloud: async () => { calls.cloud++; return save ? save(ctx) : true; },
    loadSessionAttendance: () => calls.load++, saRefreshCompetitionAfterRecordSave: () => calls.competition++
  };
  vm.createContext(ctx); vm.runInContext(implementation, ctx);
  return {ctx, calls, nodes, run: () => ctx.saveAttendanceSession()};
}
const old = {teacher: 'Synthetic Teacher', records: {}, timestamp: '2026-12-29T09:00:00Z'};
test('unchanged saved lesson makes zero cloud, pulse or competition calls', async () => {
  const {ctx,calls,run,nodes} = fixture({existing: old}); await run();
  assert.deepEqual(calls, {cloud:0,load:0,pulse:0,competition:0});
  assert.equal(ctx.db.attendance[key].timestamp, old.timestamp); assert.equal(nodes.saveSessionBtn.disabled,false);
});
test('initial all-present lesson still submits exactly one cloud save', async () => {
  const {ctx,calls,run} = fixture(); await run();
  assert.equal(calls.cloud,1); assert.equal(calls.load,1); assert.equal(ctx.db.attendance[key].teacher,'Synthetic Teacher');
});
test('changed attendance still saves', async () => {
  const {ctx,calls,run} = fixture({existing:old,records:{'Synthetic Student':'absent'},dirty:true}); await run();
  assert.equal(calls.cloud,1); assert.equal(ctx.db.attendance[key].records['Synthetic Student'],'absent');
});
test('pending offline save is never suppressed', async () => {
  const {calls,run} = fixture({existing:old,pending:true}); await run(); assert.equal(calls.cloud,1);
});
test('offline and local-only paths are preserved', async () => {
  for(const args of [{online:false},{localOnly:true}]) {
    const {calls,run} = fixture({existing:old,...args,save:()=>false}); await run(); assert.equal(calls.cloud,1);
  }
});
test('different recording teacher is not suppressed', async () => {
  const {calls,run} = fixture({existing:{...old,teacher:'Other Synthetic Teacher'}}); await run(); assert.equal(calls.cloud,1);
});
test('newer draft edited during an in-flight save is not overwritten', async () => {
  const {ctx,calls,run} = fixture({records:{'Synthetic Student':'absent'},dirty:true,save:c=>{c.currentAttendanceRecord['Synthetic Student']='late';return true;}});
  await run(); assert.equal(calls.load,0); assert.equal(ctx.attendanceDirty,true); assert.equal(ctx.currentAttendanceRecord['Synthetic Student'],'late');
  assert.equal(ctx.db.attendance[key].records['Synthetic Student'],'absent');
});
test('navigation during save does not clear the next lesson draft', async () => {
  const {ctx,calls,run} = fixture({dirty:true,save:c=>{c.selectedClass='10/1';c.attendanceDirty=true;return true;}});
  await run(); assert.equal(calls.load,0); assert.equal(ctx.attendanceDirty,true);
});
test('failed cloud save preserves dirty draft and local queued record', async () => {
  const {ctx,calls,run} = fixture({dirty:true,save:()=>false}); await run();
  assert.equal(calls.load,0); assert.equal(ctx.attendanceDirty,true); assert.ok(ctx.dirtySets.attendance.has(key));
});
