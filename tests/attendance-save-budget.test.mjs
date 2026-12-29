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
function fixture({existing = null, records = {}, dirty = false, pending = false, online = true, localOnly = false, competitionVisible = false, save} = {}) {
  const calls = {cloud: 0, load: 0, pulse: 0, competition: 0};
  const nodes = {
    saveSessionBtn: {disabled: false, innerHTML: ''},
    sessionPeriodSelect: {value: '1'},
    attendanceView: {classList: {contains: () => false}},
    unsavedStatusIndicator: {textContent: ''},
    saCompetitionPanel: {closest: () => competitionVisible ? null : {}},
    undoAttendanceBtn: {disabled:true}
  };
  const ctx = {
    selectedClass: '9/1', activeUser: {name: 'Synthetic Teacher'}, db: {students: {'9/1': ['Synthetic Student']}, attendance: existing ? {[key]: existing} : {}},
    currentAttendanceRecord: {...records}, dirtySets: {attendance: new Set(pending ? [key] : [])},
    attendanceDirty: dirty, attendanceUndoStack: [], localOnlySession: localOnly, navigator: {onLine: online},
    cloudDataLoadState: 'ready', cloudWritesBlockedByManifestFailure: false, cloudSaveInProgress: false,
    document: {visibilityState:"visible",getElementById: id => nodes[id],querySelector:()=>null}, CSS:{escape:s=>s}, updateLiveStats(){}, window: {refreshSchoolDayPulse: () => calls.pulse++},
    showToast() {}, console, getOmanLocalDate: () => '2026-12-29',
    getTrustedDate: () => new Date('2026-12-29T10:00:00Z'),
    syncValuesEqual: (a,b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null),
    hasPendingOfflineRecordChanges: () => ctx.dirtySets.attendance.size > 0,
    hasUnexpiredAppAuthSession: () => true,
    saveSystemDataToCloud: async () => { calls.cloud++; return save ? save(ctx) : true; },
    loadSessionAttendance: () => calls.load++, saCompetitionSetupInFlight:false, saCanViewCompetition:()=>true, saLoadCompetition:()=>calls.competition++
  };
  vm.createContext(ctx); vm.runInContext(implementation, ctx);
  for(const [from,to] of [
    ['function saCompetitionPanelIsVisible','let saCompetitionSetupInFlight'],
    ['function saRefreshCompetitionAfterRecordSave','let saCompetitionCutoffRefreshTimer'],
    ['function setStudentStatus','function undoLastAttendanceChange']
  ]) {
    const a=source.indexOf(from),b=source.indexOf(to,a);assert.ok(a>=0&&b>a);
    vm.runInContext(source.slice(a,b),ctx);
  }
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

test('successful changed save refreshes visible competition exactly once, hidden panel zero times', async()=>{
  for(const visible of [true,false]){
    const {calls,run}=fixture({existing:old,records:{'Synthetic Student':'absent'},dirty:true,competitionVisible:visible});
    await run();assert.equal(calls.competition,visible?1:0);
  }
});
test('unchanged or failed saves never refresh competition even when visible', async()=>{
  for(const args of [{existing:old},{dirty:true,save:()=>false}]){
    const {calls,run}=fixture({...args,competitionVisible:true});await run();assert.equal(calls.competition,0);
  }
});
test('clicking the effective existing status does not dirty the record or cause a save', async()=>{
  const {ctx,calls,run}=fixture({existing:old});
  ctx.setStudentStatus('Synthetic Student','present');
  assert.equal(ctx.attendanceDirty,false);assert.equal(ctx.attendanceUndoStack.length,0);
  await run();assert.equal(calls.cloud,0);
  ctx.setStudentStatus('Synthetic Student','absent');
  assert.equal(ctx.attendanceDirty,true);assert.equal(ctx.attendanceUndoStack.length,1);
  ctx.setStudentStatus('Synthetic Student','absent');
  assert.equal(ctx.attendanceUndoStack.length,1);
  await run();assert.equal(calls.cloud,1);
});

function cleanRefreshFixture(){
  const nodes={attendanceView:{classList:{contains:()=>false}},sessionPeriodSelect:{value:'1'},
    saveSessionBtn:{disabled:false},unsavedStatusIndicator:{textContent:''}};
  const calls={load:0,filter:0};
  const ctx={activeUser:{name:'Synthetic Teacher'},selectedClass:'9/1',attendanceDirty:false,
    cloudSaveInProgress:false,db:{attendance:{[key]:old},students:{'9/1':['Synthetic Student']}},
    hasPendingOfflineRecordChanges:()=>false,getOmanLocalDate:()=> '2026-12-29',
    document:{getElementById:id=>nodes[id]},filterStudentList:id=>{assert.equal(id,'studentsListContainer');calls.filter++;},
    loadSessionAttendance:()=>{calls.load++;vm.runInContext('attendanceRenderedSnapshot = attendanceSessionSnapshot("'+key+'")',ctx);}
  };
  const a=source.indexOf('let attendanceRenderedSnapshot'),b=source.indexOf('function loadSessionAttendance()',a);
  assert.ok(a>=0&&b>a);vm.createContext(ctx);vm.runInContext(source.slice(a,b),ctx);
  vm.runInContext('attendanceRenderedSnapshot = attendanceSessionSnapshot("'+key+'")',ctx);
  return {ctx,calls,nodes,run:()=>ctx.refreshCleanAttendanceSession()};
}
test('remote attendance update or deletion refreshes the clean visible sheet once without a DB request',()=>{
  const {ctx,calls,nodes,run}=cleanRefreshFixture();
  run();assert.equal(calls.load,0);
  ctx.db.attendance[key]={...old,records:{'Synthetic Student':'absent'}};run();run();
  assert.deepEqual(calls,{load:1,filter:1});assert.equal(nodes.unsavedStatusIndicator.textContent,'تم التحديث');
  delete ctx.db.attendance[key];run();assert.equal(calls.load,2);
  assert.equal(nodes.unsavedStatusIndicator.textContent,'جاهز للحفظ');
});
test('remote updates never overwrite dirty, pending, saving or hidden attendance sheets',()=>{
  for(const block of [
    f=>f.ctx.attendanceDirty=true,
    f=>f.ctx.hasPendingOfflineRecordChanges=()=>true,
    f=>f.ctx.cloudSaveInProgress=true,
    f=>f.nodes.saveSessionBtn.disabled=true,
    f=>f.nodes.attendanceView.classList.contains=()=>true
  ]){
    const f=cleanRefreshFixture();f.ctx.db.attendance[key]={...old,records:{'Synthetic Student':'late'}};
    block(f);f.run();assert.deepEqual(f.calls,{load:0,filter:0});
  }
});
test('roster changes refresh the same clean sheet while unrelated class changes do not',()=>{
  const {ctx,calls,run}=cleanRefreshFixture();
  ctx.db.students['10/1']=['Other Synthetic Student'];run();assert.equal(calls.load,0);
  ctx.db.students['9/1'].push('New Synthetic Student');run();assert.equal(calls.load,1);
});

function extract(from,to){
  const a=source.indexOf(from),b=source.indexOf(to,a);
  assert.ok(a>=0&&b>a,from);return source.slice(a,b);
}
test('attendance-only immutable upload intent copies only dirty rows; mixed edits retain the full path',()=>{
  const {captureCloudUploadSnapshot}=vm.runInNewContext(extract('function captureCloudUploadSnapshot','async function saveSystemDataToCloud')+';({captureCloudUploadSnapshot})',{cloneOfflineValue:x=>JSON.parse(JSON.stringify(x))});
  const live={attendance:{[key]:{records:{student:'absent'}},other:{records:{student:'late'}}},students:{x:['Synthetic']},behaviors:{a:{}}};
  const captured=captureCloudUploadSnapshot(live,{attendance:[key],students:[],admin_pin:false});
  assert.deepEqual(Object.keys(captured),['attendance']);
  assert.deepEqual(Object.keys(captured.attendance),[key]);
  live.attendance[key].records.student='late';
  assert.equal(captured.attendance[key].records.student,'absent');
  assert.deepEqual(captureCloudUploadSnapshot(live,{attendance:[key],students:['x']}),live);
  assert.deepEqual(captureCloudUploadSnapshot(live,{attendance:[],behaviors:['a']}),live);
});
test('failed durable storage keeps the complete RAM snapshot only for the same login; successful retry restores ordinary durable state',async()=>{
  let restores=0;
  const ctx={appAuthSession:{token:'synthetic-a'},localStorageFallbackSnapshot:true,offlineSnapshotRestoredAtBoot:false,
    restoreOfflineState:async()=>{restores++;return false;}};
  vm.createContext(ctx);
  vm.runInContext(extract('let offlineSnapshotRestorePromise = null;','let localOnlySession = false;'),ctx);
  ctx.noteCloudSnapshotPersistence(false,'synthetic-a');
  assert.equal(ctx.localStorageFallbackSnapshot,false);
  assert.equal(ctx.hasPendingAuthenticatedSnapshotPersistence(),true);
  assert.equal(await ctx.ensureOfflineSnapshotRestored(),true);
  assert.equal(restores,0);
  ctx.noteCloudSnapshotPersistence(true,'synthetic-a');
  assert.equal(ctx.hasPendingAuthenticatedSnapshotPersistence(),false);
  assert.equal(ctx.offlineSnapshotRestoredAtBoot,true);
  assert.equal(await ctx.ensureOfflineSnapshotRestored(),true);
  ctx.noteCloudSnapshotPersistence(false,'synthetic-a');
  ctx.appAuthSession={token:'synthetic-b'};
  assert.equal(ctx.hasPendingAuthenticatedSnapshotPersistence(),false);
  ctx.noteCloudSnapshotPersistence(true,'synthetic-a');
  assert.equal(await ctx.ensureOfflineSnapshotRestored(),false);
  assert.equal(restores,1);
});
test('IndexedDB open errors and blocked requests do not poison later persistence attempts',async()=>{
  const requests=[],closed=[];
  const ctx={window:{indexedDB:{}},indexedDB:{open(){const r={};requests.push(r);return r;}}};
  vm.createContext(ctx);vm.runInContext(extract("const OFFLINE_DB_NAME =","function serializeDirtySets"),ctx);
  const first=ctx.openOfflineDatabase();requests[0].error=new Error('temporary');requests[0].onerror();
  await assert.rejects(first,/temporary/);
  const second=ctx.openOfflineDatabase();requests[1].onblocked();await assert.rejects(second,/مشغول/);
  const third=ctx.openOfflineDatabase();
  requests[1].result={close(){closed.push('abandoned');}};requests[1].onsuccess();
  const db={close(){closed.push('current');}};requests[2].result=db;requests[2].onsuccess();
  assert.equal(await third,db);assert.equal(await ctx.openOfflineDatabase(),db);
  assert.deepEqual(closed,['abandoned']);
});
test('unchanged manifest retries only the durable snapshot after a storage failure and never claims success prematurely',async()=>{
  const body=extract('if (nextManifest && changedTables.length === 0 && !scopeRevisionChanged)',"// An account without duty-log read scope");
  const calls={persist:0,notes:[],statuses:[],local:0};
  const dirty=Object.fromEntries(['classes','teachers','students','attendance','behaviors','duty_reports'].map(k=>[k,new Set()]));
  let pending=true,saved=false;
  const ctx={nextManifest:{attendance:1},changedTables:[],scopeRevisionChanged:false,cloudWritesBlockedByManifestFailure:true,
    cloudDataLoadState:'loading',dirtySets:dirty,snapshotOwnerToken:'synthetic',console:{info(){}},
    applyPendingLocalDeletions(){},getPendingDeletes:()=>[],hasPendingAuthenticatedSnapshotPersistence:()=>pending,
    persistOfflineStateWithTimeout:async()=>{calls.persist++;return saved;},
    noteCloudSnapshotPersistence(v,token){assert.equal(token,'synthetic');calls.notes.push(v);pending=!v;},
    saveToLocalStorageSafe:()=>{calls.local++;return true;},updateSyncStatus:(...args)=>calls.statuses.push(args)};
  vm.createContext(ctx);const fn=vm.runInContext('(async()=>{'+body+';throw new Error("unexpected full read");})',ctx);
  assert.equal(await fn(),true);assert.equal(calls.persist,1);assert.equal(calls.statuses.at(-1)[0],false);
  saved=true;assert.equal(await fn(),true);assert.equal(calls.persist,2);assert.equal(calls.statuses.at(-1)[0],true);
  assert.equal(await fn(),true);assert.equal(calls.persist,2);assert.equal(calls.local,0);
});
function resumeFixture(){
  let clock=10000;
  const timers=[],calls={read:0,retry:0,welcome:0,load:0},flags={dirty:false,persist:false,success:true};
  const ctx={appAuthSession:{token:'synthetic-a'},activeUser:{type:'teacher'},navigator:{onLine:true},document:{hidden:false},
    localOnlySession:false,cloudSaveInProgress:false,cloudRefreshInProgress:false,manualOfflineSyncInProgress:false,
    attendanceDirty:false,behaviorDirty:false,cloudDataLoadState:'ready',cloudWritesBlockedByManifestFailure:false,
    hasUnexpiredAppAuthSession:()=>true,hasPendingOfflineRecordChanges:()=>flags.dirty,
    hasPendingAuthenticatedSnapshotPersistence:()=>flags.persist,performance:{now:()=>clock},console:{warn(){}},
    setTimeout:(fn,delay)=>{assert.equal(delay,1200);timers.push(fn);},
    refreshCloudDataSilently:async()=>{calls.read++;return flags.success;},
    loadSystemDataFromCloud:async()=>{calls.load++;return flags.success;},
    refreshCloudDependentViews(){},retryOfflineSyncSilently:async()=>{calls.retry++;},
    teacherShowDailySubstitutionWelcome:()=>{calls.welcome++;}
  };
  vm.createContext(ctx);
  const resume=vm.runInContext(extract('let cloudResumeInProgress = false;', "window.addEventListener('online',")+ ';resumeCloudSync',ctx);
  return {ctx,flags,calls,timers,resume,advance:ms=>{clock+=ms;},flush:async()=>{while(timers.length)await timers.shift()();}};
}
test('resume duplicates coalesce after a successful manifest check but true reconnect and later checks still run',async()=>{
  const f=resumeFixture();f.resume();f.resume();assert.equal(f.timers.length,1);await f.flush();assert.equal(f.calls.read,1);
  f.advance(1000);f.resume();await f.flush();assert.equal(f.calls.read,1);
  f.resume('online');await f.flush();assert.equal(f.calls.read,2);
  f.advance(3000);f.resume();await f.flush();assert.equal(f.calls.read,3);
});
test('failed checks and pending writes or local snapshot persistence bypass resume suppression',async()=>{
  const f=resumeFixture();f.flags.success=false;f.resume();await f.flush();f.resume();await f.flush();assert.equal(f.calls.read,2);
  f.flags.success=true;f.resume();await f.flush();f.flags.dirty=true;f.resume();await f.flush();assert.equal(f.calls.retry,1);
  f.flags.dirty=false;f.resume();await f.flush();f.flags.persist=true;f.resume();await f.flush();assert.equal(f.calls.read,5);
});
test('a scheduled resume belonging to an earlier login does not read under a new login',async()=>{
  const f=resumeFixture();f.resume();f.ctx.appAuthSession={token:'synthetic-b'};await f.flush();assert.equal(f.calls.read,0);
  f.resume();await f.flush();assert.equal(f.calls.read,1);
});
