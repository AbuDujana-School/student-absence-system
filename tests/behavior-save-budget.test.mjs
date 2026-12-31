import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const extract=(a,b)=>{const x=source.indexOf(a),y=source.indexOf(b,x);assert.ok(x>=0&&y>x,a);return source.slice(x,y);};
const key='2026-12-31_9/1_p1', student='Synthetic Student';
const normal={types:[],type:'normal',note:''};
const old={teacher:'Synthetic Teacher',className:'9/1',period:1,timestamp:'2026-12-31T05:00:00Z',records:{[student]:normal}};
const copy=x=>JSON.parse(JSON.stringify(x));
function fixture(opts={}){
 const calls={cloud:0,load:0,pulse:0,competition:0,filter:0};
 const nodes={saveBehaviorSessionBtn:{disabled:false},behaviorPeriodSelect:{value:'1'},behaviorSessionView:{classList:{contains:()=>false}},behaviorClassesView:{classList:{contains:()=>true}},undoBehaviorBtn:{disabled:true},unsavedBehaviorStatusIndicator:{}};
 const noteInput={value:opts.noteInput||''};
 const noteClasses=new Set(['hidden']);
 const noteWrapper={classList:{toggle(name,force){if(force)noteClasses.add(name);else noteClasses.delete(name);},contains(name){return noteClasses.has(name);}},querySelector:()=>noteInput};
 const behaviorRow={querySelectorAll:()=>[],querySelector:()=>noteWrapper};
 const ctx={SA_BEHAVIOR_TYPES:Object.fromEntries(['eating','talking','tools','chaos','sleeping','homework','other'].map(x=>[x,x])),selectedBehaviorClass:'9/1',activeUser:{name:'Synthetic Teacher'},token:'synthetic-a',db:{students:{'9/1':[student]},behaviors:opts.initial?{}:{[key]:copy(old)}},currentBehaviorRecord:{[student]:copy(normal)},behaviorDirty:false,behaviorUndoStack:[],dirtySets:{behaviors:new Set()},localOnlySession:false,navigator:{onLine:true},cloudDataLoadState:'ready',cloudSaveInProgress:false,cloudRefreshInProgress:false,cloudWritesBlockedByManifestFailure:false,document:{getElementById:id=>nodes[id],querySelector:()=>behaviorRow},CSS:{escape:s=>s},console,showToast(){},canAccessBehavior:()=>true,readAppAuthToken:()=>ctx.token,hasUnexpiredAppAuthSession:()=>true,hasPendingOfflineRecordChanges:()=>ctx.dirtySets.behaviors.size>0,getOmanLocalDate:()=> '2026-12-31',getTrustedDate:()=>new Date('2026-12-31T06:00:00Z'),syncValuesEqual:(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null),saveSystemDataToCloud:async()=>{calls.cloud++;return opts.save?opts.save(ctx):true;},window:{refreshSchoolDayPulse:()=>calls.pulse++},saRefreshCompetitionAfterRecordSave:()=>calls.competition++,filterStudentList:()=>calls.filter++,renderBehaviorClassesGrid(){}};
 vm.createContext(ctx);
 vm.runInContext(extract('function getBehaviorTypesFromRecord','function loadSessionBehavior()'),ctx);
 vm.runInContext(extract('function setStudentBehaviorType','function filterStudentList'),ctx);
 ctx.loadSessionBehavior=()=>{calls.load++;vm.runInContext('behaviorRenderedSnapshot = behaviorSessionSnapshot("'+key+'")',ctx);};
 vm.runInContext('behaviorRenderedSnapshot = behaviorSessionSnapshot("'+key+'")',ctx);
 return {ctx,calls,nodes,noteInput,noteWrapper,run:()=>ctx.saveBehaviorSession()};
}
test('20 redundant saves: zero cloud writes, no timestamp changes or hidden report refresh',async()=>{
 const f=fixture();for(let i=0;i<20;i++)await f.run();
 assert.equal(f.calls.cloud,0);assert.equal(f.calls.pulse,0);assert.equal(f.calls.competition,0);assert.equal(f.ctx.db.behaviors[key].timestamp,old.timestamp);
});
test('first normal session, multiple marks, and another teacher still save',async()=>{
 for(const setup of [f=>delete f.ctx.db.behaviors[key],f=>{f.ctx.setStudentBehaviorType(student,'talking');f.ctx.setStudentBehaviorType(student,'other');f.ctx.updateBehaviorNoteFromInput({dataset:{student},value:'Synthetic note'});},f=>f.ctx.db.behaviors[key].teacher='Other teacher']){
  const f=fixture();setup(f);await f.run();assert.equal(f.calls.cloud,1);assert.equal(f.calls.competition,1);
 }
 const f=fixture();f.ctx.setStudentBehaviorType(student,'talking');f.ctx.setStudentBehaviorType(student,'other');f.ctx.updateBehaviorNoteFromInput({dataset:{student},value:'Synthetic note'});await f.run();
 assert.deepEqual(copy(f.ctx.db.behaviors[key].records[student]),{types:['talking','other'],type:'talking',note:'Synthetic note'});
});
test('pending, offline, blocked, and unverified session saves are not skipped',async()=>{
 for(const setup of [f=>f.ctx.dirtySets.behaviors.add(key),f=>f.ctx.navigator.onLine=false,f=>f.ctx.localOnlySession=true,f=>f.ctx.cloudWritesBlockedByManifestFailure=true,f=>f.ctx.hasUnexpiredAppAuthSession=()=>false,f=>f.ctx.cloudRefreshInProgress=true]){
  const f=fixture({save:()=>false});setup(f);await f.run();assert.equal(f.calls.cloud,1);assert.equal(f.calls.competition,0);assert.ok(f.ctx.dirtySets.behaviors.has(key));
 }
});
test('denied access cannot initiate save',async()=>{const f=fixture({initial:true});f.ctx.canAccessBehavior=()=>false;await f.run();assert.equal(f.calls.cloud,0);});
test('new note or mark during save and navigation do not overwrite the newer draft',async()=>{
 const f=fixture({save:c=>{c.setStudentBehaviorType(student,'other');return true;}});f.ctx.setStudentBehaviorType(student,'talking');await f.run();assert.equal(f.calls.load,0);assert.equal(f.ctx.behaviorDirty,true);assert.deepEqual(copy(f.ctx.currentBehaviorRecord[student].types),['talking','other']);assert.deepEqual(copy(f.ctx.db.behaviors[key].records[student].types),['talking']);
 const g=fixture({save:c=>{c.selectedBehaviorClass='10/1';c.behaviorDirty=true;return true;}});g.ctx.setStudentBehaviorType(student,'talking');await g.run();assert.equal(g.calls.load,0);assert.equal(g.ctx.behaviorDirty,true);
});
test('late save from previous account does not refresh the new account',async()=>{const f=fixture({save:c=>{c.token='synthetic-b';c.activeUser={name:'Other'};return true;}});f.ctx.setStudentBehaviorType(student,'talking');await f.run();assert.equal(f.calls.load,0);assert.equal(f.calls.pulse,0);assert.equal(f.calls.competition,0);});
test('normal click and reverted changes do not create redundant writes; valid undo and multi-toggle survive',async()=>{
 const f=fixture();f.ctx.setStudentBehaviorType(student,'normal');assert.equal(f.ctx.behaviorDirty,false);f.ctx.setStudentBehaviorType(student,'talking');f.ctx.setStudentBehaviorType(student,'other');f.ctx.undoLastBehaviorChange();assert.deepEqual(copy(f.ctx.currentBehaviorRecord[student].types),['talking']);f.ctx.undoLastBehaviorChange();await f.run();assert.equal(f.calls.cloud,0);assert.equal(f.ctx.behaviorDirty,false);
});
test('refresh on remote record change, deletion and roster change uses only local data',()=>{
 const f=fixture();f.ctx.refreshCleanBehaviorSession();assert.equal(f.calls.load,0);
 f.ctx.db.behaviors[key].records[student]={types:['chaos'],type:'chaos',note:''};f.ctx.refreshCleanBehaviorSession();f.ctx.refreshCleanBehaviorSession();assert.equal(f.calls.load,1);assert.equal(f.calls.filter,1);
 delete f.ctx.db.behaviors[key];f.ctx.refreshCleanBehaviorSession();assert.equal(f.calls.load,2);assert.equal(f.nodes.unsavedBehaviorStatusIndicator.textContent,'جاهز للحفظ');
 f.ctx.db.students['9/1'].push('Synthetic New');f.ctx.refreshCleanBehaviorSession();assert.equal(f.calls.load,3);assert.equal(f.calls.cloud,0);
});
test('refresh never replaces a dirty, pending, saving or hidden sheet',()=>{
 for(const block of [f=>f.ctx.behaviorDirty=true,f=>f.ctx.dirtySets.behaviors.add(key),f=>f.ctx.cloudSaveInProgress=true,f=>f.nodes.saveBehaviorSessionBtn.disabled=true,f=>f.nodes.behaviorSessionView.classList.contains=()=>true]){
  const f=fixture();f.ctx.db.behaviors[key].teacher='Other';block(f);f.ctx.refreshCleanBehaviorSession();assert.equal(f.calls.load,0);
 }
});
test('record snapshot copies only dirty rows for behavior and mixed records; other dirty types keep full snapshot',()=>{
 const fn=vm.runInNewContext(extract('function captureCloudUploadSnapshot','async function saveSystemDataToCloud')+';captureCloudUploadSnapshot',{cloneOfflineValue:copy});
 const live={attendance:{a:{records:{s:'late'}},b:{}},behaviors:Object.fromEntries(Array.from({length:500},(_,i)=>['b'+i,{records:{s:copy(normal)}}])),students:{x:['Synthetic']}};
 const one=fn(live,{behaviors:['b0']});assert.deepEqual(Object.keys(one),['behaviors']);assert.deepEqual(Object.keys(one.behaviors),['b0']);
 assert.ok(JSON.stringify(one).length/JSON.stringify(live).length<0.05);
 const mixed=fn(live,{attendance:['a'],behaviors:['b0']});assert.deepEqual(Object.keys(mixed),['attendance','behaviors']);assert.deepEqual(Object.keys(mixed.attendance),['a']);
 live.behaviors.b0.records.s.type='talking';assert.equal(one.behaviors.b0.records.s.type,'normal');
 assert.deepEqual(fn(live,{behaviors:['b0'],students:['x']}),live);
});

test('JSONB key reorder still skips redundant writes, but note changes are submitted',async()=>{
 const f=fixture();f.ctx.db.behaviors[key].records[student]={note:'',type:'normal',types:[]};await f.run();assert.equal(f.calls.cloud,0);
 f.ctx.setStudentBehaviorType(student,'other');f.ctx.updateBehaviorNoteFromInput({dataset:{student},value:'Synthetic note'});await f.run();assert.equal(f.calls.cloud,1);
});

test('normal status clears behavior notes, orphan notes, and restores them on undo',async()=>{
 const f=fixture();
 const original={types:['other'],type:'other',note:'Original behavior note'};
 f.ctx.currentBehaviorRecord[student]=copy(original);
 f.ctx.db.behaviors[key].records[student]=copy(original);
 f.noteInput.value=original.note;
 f.ctx.setStudentBehaviorType(student,'normal');
 assert.deepEqual(copy(f.ctx.currentBehaviorRecord[student]),{types:[],type:'normal',note:''});
 assert.equal(f.noteInput.value,'');
 f.ctx.undoLastBehaviorChange();
 assert.deepEqual(copy(f.ctx.currentBehaviorRecord[student]),original);
 assert.equal(f.noteInput.value,original.note);

 const orphan={types:[],type:'normal',note:'Orphan note without a behavior type'};
 f.ctx.currentBehaviorRecord[student]=copy(orphan);
 f.ctx.db.behaviors[key].records[student]=copy(orphan);
 f.noteInput.value=orphan.note;
 f.ctx.behaviorUndoStack=[];
 f.ctx.setStudentBehaviorType(student,'normal');
 assert.deepEqual(copy(f.ctx.currentBehaviorRecord[student]),{types:[],type:'normal',note:''});
 assert.equal(f.noteInput.value,'');
 assert.equal(f.noteWrapper.classList.contains('hidden'),true);
 f.ctx.undoLastBehaviorChange();
 assert.deepEqual(copy(f.ctx.currentBehaviorRecord[student]),orphan);
 assert.equal(f.noteInput.value,orphan.note);
 assert.equal(f.noteWrapper.classList.contains('hidden'),false);
 f.ctx.setStudentBehaviorType(student,'normal');
 assert.deepEqual(copy(f.ctx.currentBehaviorRecord[student]),{types:[],type:'normal',note:''});
 assert.equal(f.noteWrapper.classList.contains('hidden'),true);
 await f.run();
 assert.equal(f.calls.cloud,1);
 assert.deepEqual(copy(f.ctx.db.behaviors[key].records[student]),{types:[],type:'normal',note:''});
});

function loadBehaviorSessionFixture(record){
 const makeElement=()=>({className:'',dataset:{},children:[],appendChild(child){this.children.push(child);}});
 const nodes={
  behaviorPeriodSelect:{value:'1'},
  behaviorSessionDateStatus:{},
  behaviorStudentsListContainer:{innerHTML:'',children:[],appendChild(child){this.children.push(child);}},
  behaviorStudentsCount:{},
  undoBehaviorBtn:{disabled:false}
 };
 const ctx={
  SA_BEHAVIOR_TYPES:Object.fromEntries(['eating','talking','tools','chaos','sleeping','homework','other'].map(x=>[x,x])),
  selectedBehaviorClass:'9/1',
  activeUser:{name:'Synthetic Teacher'},
  db:{students:{'9/1':[student]},behaviors:{[key]:{teacher:'Synthetic Teacher',timestamp:'2026-12-31T05:00:00Z',records:{[student]:copy(record)}}}},
  currentBehaviorRecord:{},behaviorDirty:false,behaviorUndoStack:[],
  getOmanLocalDate:()=> '2026-12-31',
  arabicSort:values=>values,
  escapeHtml:value=>String(value??''),
  document:{getElementById:id=>nodes[id],createElement:()=>makeElement()},
  console
 };
 vm.createContext(ctx);
 vm.runInContext(extract('function getBehaviorTypesFromRecord','function setStudentBehaviorType'),ctx);
 ctx.loadSessionBehavior();
 return {ctx,nodes};
}
test('legacy note-only observations remain visible for teacher review',()=>{
 const legacy=loadBehaviorSessionFixture({types:[],type:'normal',note:'Legacy note to review'});
 const legacyNote=legacy.nodes.behaviorStudentsListContainer.children[0].children[1];
 assert.equal(legacyNote.className.includes('hidden'),false);
 assert.match(legacyNote.innerHTML,/Legacy note to review/);

 const normal=loadBehaviorSessionFixture({types:[],type:'normal',note:''});
 const normalNote=normal.nodes.behaviorStudentsListContainer.children[0].children[1];
 assert.equal(normalNote.className.includes('hidden'),true);

 const other=loadBehaviorSessionFixture({types:['other'],type:'other',note:'Recorded description'});
 const otherNote=other.nodes.behaviorStudentsListContainer.children[0].children[1];
 assert.equal(otherNote.className.includes('hidden'),false);
});
