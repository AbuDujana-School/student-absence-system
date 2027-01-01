import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const start = source.indexOf('async function saveAttendanceSession(options = {}) {');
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
    undoAttendanceBtn: {disabled:true},
    markNoAbsenceBtn: {disabled:false,innerHTML:''},
    activePeriodText: {textContent:'الحصة الأولى'},
    attendanceSaveState: {dataset:{saveState:'pending'}}
  };
  const ctx = {
    selectedClass: '9/1', activeUser: {name: 'Synthetic Teacher'}, db: {students: {'9/1': ['Synthetic Student']}, attendance: existing ? {[key]: existing} : {}},
    currentAttendanceRecord: {...records}, dirtySets: {attendance: new Set(pending ? [key] : [])},
    attendanceDirty: dirty, attendanceUndoStack: [], attendanceNoAbsenceInProgress:false, localOnlySession: localOnly, navigator: {onLine: online},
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
    ['const ATTENDANCE_MARKS = Object.freeze','let attendanceRenderedSnapshot'],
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
  assert.deepEqual(Object.keys(captureCloudUploadSnapshot(live,{attendance:[],behaviors:['a']})),['behaviors']);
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
    cloudDataLoadState:'loading',dirtySets:dirty,assertCloudLoadOwner(){},snapshotOwnerToken:'synthetic',console:{info(){}},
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

function cloudOwnerFixture({manifestChange=['attendance','behaviors'], stage, reject=false, delta=false}={}) {
  const calls={manifest:0,tables:[],persist:0,status:[],merge:0,rollback:0};
  const originalUser={type:'teacher',name:'Synthetic A'};
  const nextUser={type:'teacher',name:'Synthetic B'};
  const ctx={activeUser:originalUser,appAuthSession:{token:'owner-a'},localOnlySession:false,navigator:{onLine:true},
    cloudDataLoadState:'ready',cloudWritesBlockedByManifestFailure:false,offlineSnapshotRestoredAtBoot:true,
    readAppAuthToken:()=>ctx.appAuthSession?.token||'',ensureAppAuthSession:async()=>true,
    performance:{now:()=>0},console:{info(){},warn(){},error(){}},
    updateSyncStatus:(...args)=>calls.status.push(args),ensureOfflineSnapshotRestored:async()=>true,
    loadDirtySetsFromLocal(){},captureDirtyLocalState:()=>({}),getChangedAppSyncTables:()=>manifestChange.slice(),
    fetchAppSyncManifest:async()=>{calls.manifest++;if(stage==='manifest')await pause();return {attendance:2,behaviors:2,...(delta?{__sync:{delta_version:1,scope_revision:1}}:{})};},
    fetchAppSyncDelta:async()=>{if(stage==='delta')await pause();throw new Error('unexpected unguarded delta');},
    localStorageFallbackSnapshot:false,canAttemptAppSyncDelta:()=>true,hasAppSyncScopeRevisionChanged:()=>false,
    getAppSyncDeltaPrincipalKey:()=> 'teacher-a',normalizeAppSyncDeltaState:()=>delta?{cursor:'1000:1000:',principal_key:'teacher-a',scope_fingerprint:'a'.repeat(64)}:null,lastLoadedCloudDeltaState:null,lastLoadedCloudManifest:{attendance:1},
    APP_SYNC_TABLES:['classes','students','teachers','attendance','behaviors','school_settings','duty_reports'],
    APP_SYNC_DELTA_TABLES:['attendance','behaviors'],APP_SYNC_DELTA_SCOPE_TABLES:['classes','students','teachers','attendance','behaviors'],
    APP_SYNC_TABLES_TIMEOUT_MS:100,canReadAppDataGatewayTable:()=>false,withAppSyncTimeout:async p=>p,
    fetchAllPaginated:async table=>{calls.tables.push(table);if(stage===table)await pause();return table==='attendance'?[{record_key:key,teacher_name:'Synthetic A',date_str:'2026-12-29',class_name:'9/1',period:1,records:{synthetic:'absent'},updated_at:'2026-12-29T10:00:00Z'}]:[];},
    isGeneralAdminUser:()=>false,db:{classes:['9/1'],attendance:{local:{records:{synthetic:'late'}}},behaviors:{},students:{},teachers:[]},
    applyPendingLocalDeletions(){},mergeDirtyLocalState(){calls.merge++;},getPendingDeletes:()=>[],
    hasPendingAuthenticatedSnapshotPersistence:()=>stage==='unchanged-persist',
    persistOfflineStateWithTimeout:async()=>{calls.persist++;if(stage==='unchanged-persist'||stage==='persist')await pause();return true;},
    noteCloudSnapshotPersistence(){},saveToLocalStorageSafe(){return true;},
    dirtySets:Object.fromEntries(['classes','teachers','students','attendance','behaviors','duty_reports'].map(k=>[k,new Set()])),
    localStorage:{getItem(){calls.rollback++;return null;}}};
  let enter,release;const entered=new Promise(r=>enter=r),released=new Promise(r=>release=r);
  async function pause(){enter();await released;if(reject)throw new Error('obsolete failure');}
  vm.createContext(ctx);vm.runInContext(extract('async function loadSystemDataFromCloud()','function syncValuesEqual'),ctx);
  function switchAccount(){ctx.activeUser=nextUser;ctx.appAuthSession={token:'owner-b'};ctx.cloudDataLoadState='not-started';ctx.db.attendance={newAccount:{records:{synthetic:'present'}}};ctx.lastLoadedCloudManifest={attendance:99};}
  return {ctx,calls,entered,release,switchAccount,run:()=>ctx.loadSystemDataFromCloud()};
}
test('old cloud response after new login never reads attendance, changes status or rolls back new data',async()=>{
  for (const reject of [false,true]) {
    const f=cloudOwnerFixture({stage:'manifest',reject});const result=f.run();await f.entered;f.switchAccount();
    const statusCount=f.calls.status.length;f.release();assert.equal(await result,false);assert.deepEqual(f.calls.tables,[]);
    assert.equal(f.calls.status.length,statusCount);assert.equal(f.calls.rollback,0);assert.equal(f.ctx.cloudDataLoadState,'not-started');
    assert.equal(f.ctx.lastLoadedCloudManifest.attendance,99);assert.ok(f.ctx.db.attendance.newAccount);
  }
});
test('switching accounts while attendance page is pending does not read behavior or apply stale records',async()=>{
  const f=cloudOwnerFixture({stage:'attendance'});const result=f.run();await f.entered;f.switchAccount();f.release();
  assert.equal(await result,false);assert.deepEqual(f.calls.tables,['attendance']);assert.equal(f.calls.merge,0);
  assert.equal(f.calls.persist,0);assert.ok(f.ctx.db.attendance.newAccount);assert.equal(f.ctx.lastLoadedCloudManifest.attendance,99);
});
test('unchanged manifest persistence from an earlier login cannot report new session ready',async()=>{
  const f=cloudOwnerFixture({stage:'unchanged-persist',manifestChange:[]});const result=f.run();await f.entered;f.switchAccount();
  const statusCount=f.calls.status.length;f.release();assert.equal(await result,false);assert.equal(f.calls.status.length,statusCount);
  assert.equal(f.ctx.cloudDataLoadState,'not-started');assert.equal(f.calls.rollback,0);
});
test('same login can still load and persist attendance; an actually revoked token fails without stale rollback',async()=>{
  const f=cloudOwnerFixture();assert.equal(await f.run(),true);assert.equal(f.ctx.db.attendance[key].records.synthetic,'absent');
  assert.deepEqual(f.calls.tables,['attendance','behaviors']);assert.equal(f.calls.persist,1);assert.equal(f.ctx.cloudDataLoadState,'ready');
  const expired=cloudOwnerFixture({stage:'attendance',reject:true});const result=expired.run();await expired.entered;
  expired.ctx.appAuthSession=null;expired.release();assert.equal(await result,false);assert.equal(expired.ctx.cloudDataLoadState,'failed');
  assert.equal(expired.calls.rollback,0);assert.ok(expired.ctx.db.attendance.local);
});
test('paginated attendance gateway stops after first returned page when token changes',async()=>{
  const calls=[];const ctx={activeUser:{type:'teacher'},appAuthSession:{token:'a'},APP_SYNC_TABLES:['attendance'],
    readAppAuthToken:()=>ctx.appAuthSession?.token||'',isGeneralAdminUser:()=>false,isAdminRecordsCenterScopedAccess:()=>false,
    appAuthRequest:async(body,token)=>{calls.push([body.offset,token]);ctx.appAuthSession={token:'b'};return {rows:[{record_key:key}],next_offset:500};},
    console:{info(){}}};
  vm.createContext(ctx);vm.runInContext(extract('const APP_DATA_GATEWAY_READ_TABLES =','function openOfflineDatabase'),ctx);
  await assert.rejects(ctx.fetchAllPaginated('attendance'),e=>e.code==='APP_SYNC_OWNER_CHANGED');
  assert.deepEqual(calls,[[0,'a']]);
});
test('late secure session validation cannot restore a previous account or clear the new token',async()=>{
  for(const fail of [false,true]){
    let release, entered;const ready=new Promise(r=>entered=r),hold=new Promise(r=>release=r);
    const ctx={activeUser:{type:'teacher',name:'A'},appAuthSession:null,localOnlySession:false,storedToken:'old',
      hasUnexpiredAppAuthSession:()=>false,readAppAuthToken:()=>ctx.appAuthSession?.token||ctx.storedToken,
      clearAppAuthSession(){ctx.appAuthSession=null;ctx.storedToken='';},console:{warn(){}},
      appAuthRequest:async()=>{entered();await hold;if(fail)throw Object.assign(new Error('expired'),{status:401});return {principal:{type:'teacher',name:'A'},expires_at:'2099-01-01T00:00:00Z'};}};
    vm.createContext(ctx);vm.runInContext(extract('async function ensureAppAuthSession()','async function revokeAppAuthSession()'),ctx);
    const pending=ctx.ensureAppAuthSession();await ready;
    ctx.appAuthSession={token:'new'};ctx.activeUser={type:'teacher',name:'B'};release();
    assert.equal(await pending,false);assert.equal(ctx.appAuthSession.token,'new');assert.equal(ctx.activeUser.name,'B');
  }
});

test('obsolete differential response cannot trigger the fallback full history refresh',async()=>{
  const f=cloudOwnerFixture({stage:'delta',delta:true,reject:true});const result=f.run();await f.entered;f.switchAccount();f.release();
  assert.equal(await result,false);assert.deepEqual(f.calls.tables,[]);assert.equal(f.calls.persist,0);
  assert.equal(f.ctx.lastLoadedCloudManifest.attendance,99);assert.ok(f.ctx.db.attendance.newAccount);
});

test('reverted draft with identical saved records makes zero writes and clears undo state', async () => {
  const {ctx,calls,run,nodes} = fixture({existing:old,dirty:true});
  ctx.attendanceUndoStack.push({student:'Synthetic Student',prevStatus:'absent'});
  await run();
  assert.equal(calls.cloud,0);
  assert.equal(ctx.attendanceDirty,false);
  assert.equal(ctx.attendanceUndoStack.length,0);
  assert.equal(nodes.undoAttendanceBtn.disabled,true);
});
test('excused selection follows the existing mark and save contract', async () => {
  const {ctx,calls,run} = fixture({existing:old});
  ctx.setStudentStatus('Synthetic Student','excused');
  assert.equal(ctx.attendanceDirty,true);
  assert.equal(ctx.attendanceUndoStack.length,1);
  ctx.setStudentStatus('Synthetic Student','excused');
  assert.equal(ctx.attendanceUndoStack.length,1);
  await run();
  assert.equal(calls.cloud,1);
  assert.equal(ctx.db.attendance[key].records['Synthetic Student'],'excused');
});
test('excused has an independent count, blue style and a single six-column mobile row', () => {
  assert.match(source,/id="statExcused"/);
  assert.match(source,/key: 'excused', label: 'مستأذن'/);
  assert.match(source,/\.att-status-row\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*repeat\(6,minmax\(0,1fr\)\)/);
  assert.match(source,/else if \(status === 'excused'\) excused\+\+/);
});
test('excused is excluded from administrative discipline alerts and notice types', () => {
  const alerts=source.slice(source.indexOf('function generateSmartAlerts()'),source.indexOf('/* ============ Duty Module'));
  assert.match(alerts,/\['absent','late','escape','outside'\]\.includes\(status\)/);
  assert.match(source,/{title:"سجلات الحضور",items:\["absent","late","escape","outside"\]}/);
});

test('six attendance marks keep their data keys and rely on accessible light/dark CSS tokens', () => {
  const {ctx}=fixture();
  for (const key of ['present','absent','late','escape','outside','excused']) {
    assert.ok(ctx.attendanceStatusButtonClass(key,key).includes('is-active'));
    assert.ok(ctx.attendanceStatusButtonClass(key,'unselected').includes('is-inactive'));
  }
  const marks=source.slice(source.indexOf('const ATTENDANCE_MARKS = Object.freeze'),source.indexOf('function attendanceStatusButtonClass'));
  for (const key of ['present','absent','late','escape','outside','excused']) assert.ok(marks.includes("key: '"+key+"'"));
  const css=source.slice(source.indexOf('<style id="attendance-entry-redesign">'),source.indexOf('</style>',source.indexOf('<style id="attendance-entry-redesign">')));
  assert.match(css,/data-status="outside"[^}]*--status-active-bg:#B88A33/);
  assert.match(css,/#attendanceView \.att-status-btn\[data-status="outside"\]\s*\{[^}]*--status-active-bg:#9333EA/);
  assert.match(css,/#attendanceView \.att-student-card\[data-current-status="outside"\]\s*\{[^}]*--card-accent:#9333EA/);
  const purpleRules=[...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([,selector,declarations]) =>
    /#(?:9333EA|C084FC|F3E8FF|FCF9FF|E9D5FF)|rgba?\(147,\s*51,\s*234|rgba?\(192,\s*132,\s*252/i.test(declarations)
  );
  assert.ok(purpleRules.length>0);
  assert.ok(purpleRules.every(([,selector])=>/outside/.test(selector)),
    "purple is permitted only for the owner-approved Outside status in the attendance screen");
  assert.match(css,/\.dark #attendanceView \.att-status-btn\[data-status="present"\]/);
  assert.match(css,/grid-template-columns: repeat\(6,minmax\(0,1fr\)\)/);
});
test('no-absence action marks the roster present and immediately runs the canonical cloud save', async () => {
  const f=fixture({records:{'Synthetic Student':'absent'}});
  f.ctx.db.students['9/1'].push('Synthetic Student Two');
  f.ctx.currentAttendanceRecord['Synthetic Student Two']='late';
  const messages=[];
  f.ctx.showToast=(message,type)=>messages.push({message,type});
  const helperStart=source.indexOf('async function markNoAbsenceForCurrentLesson()');
  const helperEnd=source.indexOf('async function saveAttendanceSession(options',helperStart);
  assert.ok(helperStart>=0 && helperEnd>helperStart);
  vm.runInContext(source.slice(helperStart,helperEnd),f.ctx);
  assert.equal(await f.ctx.markNoAbsenceForCurrentLesson(),true);
  assert.equal(f.calls.cloud,1);
  assert.deepEqual({...f.ctx.currentAttendanceRecord},{'Synthetic Student':'present','Synthetic Student Two':'present'});
  assert.equal(f.ctx.db.attendance[key].records['Synthetic Student Two'],'present');
  assert.equal(f.ctx.dirtySets.attendance.has(key),true);
  assert.equal(f.nodes.markNoAbsenceBtn.disabled,false);
  assert.ok(messages.some(x=>x.message==='تم الحفظ مباشرة: لا غائب في الحصة الأولى ✓' && x.type==='success'));
});
test('a new no-absence lesson is created even when all students already default to present', async () => {
  const f=fixture();
  const messages=[];
  f.ctx.showToast=(message,type)=>messages.push({message,type});
  const helperStart=source.indexOf('async function markNoAbsenceForCurrentLesson()');
  const helperEnd=source.indexOf('async function saveAttendanceSession(options',helperStart);
  assert.ok(helperStart>=0 && helperEnd>helperStart);
  vm.runInContext(source.slice(helperStart,helperEnd),f.ctx);
  assert.equal(await f.ctx.markNoAbsenceForCurrentLesson(),true);
  assert.deepEqual({...f.ctx.db.attendance[key].records},{});
  assert.equal(f.ctx.db.attendance[key].teacher,'Synthetic Teacher');
  assert.equal(f.ctx.db.attendance[key].period,1);
  assert.equal(f.calls.cloud,1);
  assert.equal(f.ctx.dirtySets.attendance.has(key),true);
  assert.ok(messages.some(x=>x.message==='تم الحفظ مباشرة: لا غائب في الحصة الأولى ✓' && x.type==='success'));
});
test('a saved empty-record lesson remains a no-absence row in the comprehensive report, print and CSV', () => {
  const reportModule = readFileSync(new URL('../admin-comprehensive-absence-report-data.js', import.meta.url), 'utf8');
  const reportWindow = {};
  vm.runInNewContext(reportModule, { window: reportWindow });
  const reportIndex = reportWindow.AdminAttendanceReportData.buildIndex([{
    record_key: key,
    date_str: '2026-12-29',
    class_name: '9/1',
    period: 1,
    teacher_name: 'Synthetic Teacher',
    records: {},
    updated_at: '2026-12-29T10:00:00.000Z'
  }], [], '2026-12-29', '2026-12-29');
  assert.ok(reportIndex[key]);
  assert.equal(Object.keys(reportIndex[key].records).length, 0);
  const previewStart = source.indexOf('function renderReportsSection()');
  const printStart = source.indexOf('function printHorizontalReport()');
  const csvStart = source.indexOf('function exportAttendanceExcel()');
  assert.ok(previewStart >= 0 && printStart > previewStart && csvStart > printStart);
  assert.match(source.slice(previewStart, printStart), /if\(!hasAbsent\)body\.innerHTML=.*لا غائب/);
  assert.match(source.slice(printStart, csvStart), /if\(!hasAbsent\)printHTML\+=[\s\S]{0,180}لا غائب/);
  assert.match(source.slice(csvStart), /escapeCsvField\('لا غائب'\)/);
});
test('a later absent mark updates the same saved lesson key through the existing save handler', async () => {
  const existing={teacher:'Synthetic Teacher',className:'9/1',period:1,records:{'Synthetic Student':'present'},timestamp:'2026-12-29T09:00:00Z'};
  const f=fixture({existing,records:{'Synthetic Student':'present'}});
  f.ctx.setStudentStatus('Synthetic Student','absent');
  assert.equal(await f.run(),true);
  assert.deepEqual(Object.keys(f.ctx.db.attendance),[key]);
  assert.equal(f.ctx.db.attendance[key].records['Synthetic Student'],'absent');
  assert.equal(f.calls.cloud,1);
  assert.equal(f.ctx.dirtySets.attendance.has(key),true);
});
test('attendance teacher and date labels use text nodes instead of HTML parsing', () => {
  const start = source.indexOf('function loadSessionAttendance()');
  const end = source.indexOf('function setStudentStatus(', start);
  assert.ok(start >= 0 && end > start);
  const loader = source.slice(start, end);
  assert.match(loader, /sessionStatus\.replaceChildren\(\)/);
  assert.match(loader, /teacherLabel\.textContent = sd\.teacher \|\| 'معلم'/);
  assert.match(loader, /dateLabel\.textContent = today/);
  assert.doesNotMatch(loader, /classSessionDateStatus['"]?\)?\.innerHTML|classSessionDateStatus.*innerHTML/);
});
test('attendance entry UI retains the internal period selector and keeps period selection screen code untouched', () => {
  const view=source.slice(source.indexOf('<div id="attendanceView"'),source.indexOf('<div id="behaviorClassesView"'));
  assert.match(view,/id="sessionPeriodSelect" class="hidden"/);
  assert.match(view,/onclick="reselectAttendancePeriod\(\)"/);
  assert.match(view,/onclick="backToClasses\(\)"/);
  assert.match(view,/id="liveStatsBar" class="att-stats-grid"/);
  assert.match(view,/id="attendanceFilterBar"/);
  assert.match(view,/id="attendanceSearchClear"/);
  assert.match(view,/id="markNoAbsenceBtn"/);
  assert.doesNotMatch(view,/زر الألوان|مرصودة \(\d+ ملاحظة\)|student-name-badge|#04/);
  assert.match(source,/function renderPeriodButtons\(\) \{[\s\S]*?for \(let i = 1; i <= 8; i\+\+\)/);
});
