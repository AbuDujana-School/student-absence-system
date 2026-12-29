import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
const html=readFileSync(new URL('../index.html', import.meta.url),'utf8');
const part=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return html.slice(i,j)};
const code=[
part('function serializeDirtySets()','async function persistOfflineState()'),
part('function cloneOfflineValue(value)','function markOfflineDatabaseForUpload()'),
part('function syncValuesEqual(a, b)','function forceSyncWithCloud()'),
part('function canManageDuty(user','function isTeacherAssignedToDutyToday'),
part('function isGeneralAdminUser(user','// Reserve management'),
part('function dutyStatusLabel(s)','\n'),
part('function escapeCsvField(v)','\n'),
part('function renderDutyTodayRecords()','</script>'),
part('async function queueCloudDelete(table, filters)','const APP_DATA_GATEWAY_WRITE_TABLES'),
part('function refreshCloudDependentViews()','async function refreshCloudDataSilently()'),
].join('\n');
const load=part("    if (shouldLoad('duty_reports')) {","    if (shouldLoad('attendance')) {");
const record=(id,teacherName='')=>({id,date:'2026-12-07',day:'الاثنين',period:1,className:'1/9',teacherName,reportedBy:'Synthetic English',status:'pending',createdAt:'2026-12-07T04:10:00Z'});
const user={type:'teacher',name:'Synthetic English',permissions:{}};
const admin={type:'custom',name:'Synthetic Admin',permissions:{dutyManagement:true}};
const cloud=()=>({rows:new Map(),writes:[],fail:false});
function device(server,activeUser,storage={}) {
 const nodes=new Map(), state={csv:null,logs:[],toasts:[]};
 const node=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'',textContent:'',classList:{contains:()=>!['adminModal','adminContentSection','sec-duty'].includes(id)},replaceChildren(){this.innerHTML='';this.textContent=''}});return nodes.get(id)};
 const init={classes:['1/9'],teachers:[user],customUsers:[admin],students:{'1/9':['Synthetic Student']},attendance:{},behaviors:{},dutyModule:{records:[],periods:[],graceMinutes:5}};
 return new Function('server','activeUser','storage','state','node','init',`
 let db=structuredClone(init);
 const dirtySets={classes:new Set(),teachers:new Set(),students:new Set(),attendance:new Set(),behaviors:new Set(),duty_reports:new Set(),admin_pin:false,duty_module:false,custom_categories:false};
 const navigator={onLine:true},window={}; let localOnlySession=false,cloudDataLoadState='ready',cloudWritesBlockedByManifestFailure=false,cloudSaveInProgress=false,cloudRefreshInProgress=false; const appAuthSession={token:'test'};
 const document={getElementById:node,createElement:()=>({click(){state.download=this.download}})};
 const URL={createObjectURL(b){state.csv=b;return 'blob:test'}};
 function getTrustedDate(){return new Date('2026-12-07T04:20:00Z')}
 function getOmanLocalDate(){return '2026-12-07'}
 function escapeHtml(v){return String(v??'')}
 function ltrHtml(v){return String(v)}
 function formatClassName(v){return String(v)}
 function isAdminAuthorized(){return false}
 function dutyData(){return db.dutyModule}
 function showToast(v){state.toasts.push(v)}
 function updateSyncStatus(ok,msg){state.logs.push([ok,msg])}
 function hasUnexpiredAppAuthSession(){return true}
 function hasPendingOfflineRecordChanges(){return Object.values(dirtySets).some(v=>v instanceof Set?v.size:v)}
 function getPendingDeletes(){return storage.deletes||[]}
 function setPendingDeletes(x){storage.deletes=structuredClone(x);return true}
 function saveToLocalStorageSafe(){return true}
 async function persistOfflineState(){storage.snapshot=JSON.stringify({db,dirty:serializeDirtySets()});return true}
 async function robustUpsert(table,rows,conflict,chunk){
  assertWrite(table,conflict,chunk);
  if(server.fail)throw Error('synthetic network failure');
  server.writes.push({table,rows:structuredClone(rows),conflict,chunk});
  for(const row of rows)server.rows.set(row.id,structuredClone(row));
 }
 async function appAuthRequest(payload){
  if(payload.action!=='timetable_duty_report_review_v1'||!canManageDuty(activeUser))throw Error('unauthorized');
  const row=server.rows.get(payload.id);if(!row)return {ok:false,code:'missing',row:null};
  if(row.status!==payload.expectedStatus || (row.reviewed_at??null)!==payload.expectedReviewedAt)return {ok:false,code:'conflict',row:structuredClone(row)};
  row.status=payload.status;row.reviewed_by=activeUser.name;row.reviewed_at=getTrustedDate().toISOString();
  server.writes.push({table:'duty_reports',review:true});return {ok:true,row:structuredClone(row)};
 }
 function readAppAuthToken(){return 'test'}
 function assertWrite(t,c,n){if(t!=='duty_reports'||c!=='id'||n!==100)throw Error('unexpected write '+t)}
 function renderTeachersList(){}function renderSubjectDutyDays(){}function renderCustomUsersList(){}function renderClassesGrid(){}function renderBehaviorClassesGrid(){}function refreshDutyDashboardCard(){}
 ${code}
 function load(){
 const dirty=captureDirtyLocalState();
 const drData=[...server.rows.values()].filter(r=>canManageDuty(activeUser)||r.reported_by===activeUser.name);
 const shouldLoad=t=>t==='duty_reports';
 ${load}
 mergeDirtyLocalState(dirty);
 applyPendingLocalDeletions();
 }
 return {get db(){return db},state,node,add(r){db.dutyModule.records.push(r);dirtySets.duty_reports.add(r.id)},save:saveSystemDataToCloud,load,render:renderDutyAdminReview,today:renderDutyTodayRecords,review:updateDutyRecordStatus,exportCSV:exportDutyReportsCSV,restore(){const x=JSON.parse(storage.snapshot);db=x.db;restoreDirtySetsObject(x.dirty)},dirty:serializeDirtySets,remove:async(id)=>{db.dutyModule.records=db.dutyModule.records.filter(r=>r.id!==id);await queueCloudDelete('duty_reports',{id})},flush:flushPendingDeletes,refresh:refreshCloudDependentViews};
 `)(server,activeUser,storage,state,node,init);
}
test('first report actual save mapping, one write, persisted snapshot, same-device and fresh-device reload, admin counters and CSV',async()=>{
 const c=cloud(),s={},a=device(c,user,s);a.add(record('a'));assert.equal(await a.save(),true);assert.deepEqual(a.dirty().duty_reports,[]);assert.equal(c.writes.length,1);assert.equal(c.rows.get('a').class_name,'1/9');assert.equal(c.rows.get('a').reported_by,user.name);
 const reopened=device(c,user,s);reopened.restore();reopened.today();assert.match(reopened.node('dutyTodayRecords').innerHTML,/1\/9/);
 const other=device(c,admin);other.load();other.render();assert.match(other.node('dutyReviewList').innerHTML,/Synthetic English/);assert.match(other.node('dutyAdminStats').innerHTML,/بانتظار<\/div><div[^>]*>1</);other.exportCSV();const csv=await other.state.csv.text();assert.match(csv,/1\/9/);assert.match(csv,/بانتظار المراجعة/);assert.match(csv,/Synthetic English/);assert.deepEqual(other.db.students,{'1/9':['Synthetic Student']});
 await a.save();assert.equal(c.writes.length,1);
});
test('approved absence and lateness, review metadata, per-teacher stats and export, fresh device',async()=>{
 const c=cloud(),a=device(c,user);a.add(record('a','Synthetic Target'));a.add({...record('b','Synthetic Target'),className:'2/9'});await a.save();
 const b=device(c,admin);b.load();await b.review({dataset:{id:'a'},value:'absence'});await b.review({dataset:{id:'b'},value:'late'});
 const d=device(c,admin);d.load();d.render();assert.match(d.node('dutyTeacherStats').innerHTML,/Synthetic Target/);assert.match(d.node('dutyTeacherStats').innerHTML,/غياب: 1 · تأخر: 1/);d.exportCSV();const csv=await d.state.csv.text();assert.match(csv,/غياب معتمد/);assert.match(csv,/تأخر معتمد/);assert.match(csv,/Synthetic Admin/);assert.equal(c.rows.get('b').reviewed_at,'2026-12-07T04:20:00.000Z');
});
test('ordinary teacher blocked from admin review/export, only own today reports in scoped read simulation',async()=>{
 const c=cloud(),a=device(c,user);a.add(record('a'));await a.save();const b=device(c,{...user,name:'Other'});b.load();b.render();b.exportCSV();await b.review({dataset:{id:'a'},value:'absence'});assert.match(b.node('dutyReviewList').textContent,/لا تملك/);assert.equal(b.state.csv,null);assert.equal(b.db.dutyModule.records.length,0);assert.equal(c.writes.length,1);assert.equal(c.rows.get('a').status,'pending');
});
test('failed network save persists dirty snapshot, reload and retry idempotently',async()=>{
 const c=cloud(),s={},a=device(c,user,s);a.add(record('a'));c.fail=true;assert.equal(await a.save({silent:true}),false);assert.equal(c.rows.size,0);
 const b=device(c,user,s);b.restore();b.load();assert.equal(b.db.dutyModule.records.length,1);assert.deepEqual(b.dirty().duty_reports,['a']);c.fail=false;assert.equal(await b.save(),true);assert.equal(c.rows.size,1);await b.save();assert.equal(c.writes.length,1);
});
test('legacy public deletion remains blocked; replacement still requires a secure server transaction',async()=>{
 const c=cloud(),s={},a=device(c,user,s);a.add(record('a'));await a.save();a.add({...record('b'),className:'2/9'});await a.save();await a.remove('a');assert.equal(await a.flush(),false);assert.deepEqual(a.db.dutyModule.records.map(x=>x.id),['b']);const b=device(c,admin);b.load();assert.deepEqual(b.db.dutyModule.records.map(x=>x.id),['a','b']);assert.equal(s.deletes.length,1);
});
test('admin panel already open reflects latest cloud data without manual rerender',async()=>{
 const c=cloud(),a=device(c,user),b=device(c,admin);b.render();assert.match(b.node('dutyReviewList').innerHTML,/لا بلاغات/);a.add(record('a'));await a.save();b.load();b.refresh();assert.match(b.node('dutyReviewList').innerHTML,/Synthetic English/);
});
test('unresolved legacy report is clearly identified after approval without inventing a teacher',async()=>{
 const c=cloud(),a=device(c,user);a.add(record('a'));await a.save();const b=device(c,admin);b.load();await b.review({dataset:{id:'a'},value:'absence'});assert.equal(c.rows.get('a').teacher_name,null);assert.match(b.node('dutyTeacherStats').innerHTML,/غير محدد في البلاغ/);assert.match(b.node('dutyTeacherStats').innerHTML,/غياب: 1/);
});

test('stale admin review cannot recreate an archived report; fresh view removes it without queued writes',async()=>{
 const c=cloud(),a=device(c,user),b=device(c,admin);a.add(record('a'));await a.save();b.load();
 c.rows.delete('a');await b.review({dataset:{id:'a'},value:'absence'});
 assert.equal(b.db.dutyModule.records.length,0);assert.equal(c.rows.size,0);assert.deepEqual(b.dirty().duty_reports,[]);assert.equal(c.writes.length,1);
});
