'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('exam-interactive-center.js','utf8');
function fixture({query='?mode=admin',admin=true,manage=true,preview=false,activeMode=null,unsaved=false,stored=true,blocked=false}={}) {
  const token = 'a'.repeat(64), childMessages=[], sent=[], opened=[], toasts=[], channels=[], callbacks=new Map();
  const child = {location:{replace:url=>opened.push(url)},close(){},postMessage:(message,origin)=>childMessages.push({message,origin})};
  const button={classList:{toggle(){}},addEventListener(){}};
  const window={ExamDistributionWorkspace:{activeMode},ExamInteractiveAssignmentEditor:{hasUnsavedChanges:unsaved},
    open:(url,name)=>{assert.equal(url,'about:blank');assert.equal(name,'_blank');return blocked?null:child;},
    addEventListener:(name,fn)=>callbacks.set(name,fn),removeEventListener:(name,fn)=>{if(callbacks.get(name)===fn)callbacks.delete(name);}
  };
  const context=vm.createContext({window,URL,URLSearchParams,Uint8Array,crypto:{getRandomValues:bytes=>bytes.fill(34)},
    location:{search:query,origin:'https://school.invalid',href:'https://school.invalid/exam-command.html'+query},
    document:{getElementById:()=>button,visibilityState:'visible',body:{classList:{add(){}}}},
    EXAM_COMMITTEES_VIEWER_MODE:query.includes('mode=viewer'),EXAM_CONTROL_IS_PREVIEW:preview,
    examCloudAccess:{canManage:manage,isGeneralAdmin:admin},examCloudRevision:10,examCloudPendingPayload:null,
    examCloudSaving:false,examCloudConflict:false,examIndependentLedgerSaveInFlight:false,examIndependentLedgerSavePreparing:false,
    examControlSessionTokenCache:token,sessionStorage:{getItem:()=>stored?token:''},
    showToast:message=>toasts.push(message),setTimeout:()=>1,clearTimeout(){},lastExamAccessCheckAt:100,
    revalidateExamAccess:()=>sent.push('revalidate'),
    BroadcastChannel:class {constructor(name){this.name=name;channels.push(this)} postMessage(message){sent.push(message)} close(){}}
  });
  vm.runInContext(source,context);
  return {api:window.ExamInteractiveCenter,context,window,child,opened,toasts,channels,callbacks,childMessages,sent,token};
}
test('launches a new tab with route, never a token in the URL',()=>{
  const f=fixture();assert.equal(f.api.open(),true);assert.equal(f.opened.length,1);
  assert.equal(f.opened[0],'https://school.invalid/exam-command.html?mode=admin&interactive=1');
  assert.ok(!f.opened[0].includes(f.token));
});
test('denies viewers, delegated managers, isolated preview, and active unsaved work',()=>{
  for(const options of [{query:'?mode=viewer'},{admin:false},{manage:false},{preview:true},{activeMode:'edit'},{unsaved:true}]){
    const f=fixture(options);assert.equal(f.api.open(),false);assert.equal(f.opened.length,0);
  }
});
test('popup failure preserves current tab',()=>{
  const f=fixture({blocked:true});assert.equal(f.api.open(),false);assert.equal(f.opened.length,0);assert.equal(f.toasts.length,1);
});
test('in-memory handoff uses a random fragment, validates exact child and origin, and is one-shot',()=>{
  const f=fixture({stored:false});assert.equal(f.api.open(),true);
  assert.match(f.opened[0],/#exam-session=[a-f0-9]{48}$/);assert.ok(!f.opened[0].includes(f.token));
  const receive=f.callbacks.get('message'),data={type:'abu-dujana:exam-control-session-request',requestId:'request-1234'};
  receive({origin:'https://wrong.invalid',source:f.child,data});receive({origin:'https://school.invalid',source:{},data});
  assert.equal(f.childMessages.length,0);
  receive({origin:'https://school.invalid',source:f.child,data});receive({origin:'https://school.invalid',source:f.child,data});
  assert.equal(f.childMessages.length,1);assert.equal(f.childMessages[0].message.token,f.token);
});
test('standalone routes cannot recursively launch tabs and use the existing editor',()=>{
  const f=fixture({query:'?mode=admin&interactive=1'}),calls=[];
  f.window.ExamInteractiveAssignmentEditor.setView=view=>calls.push(view);
  f.window.openExamDistributionManager=view=>calls.push(view);
  assert.equal(f.api.open(),false);assert.equal(f.api.enter(),true);
  assert.deepEqual(calls,['board','workspace']);
});
test('matrix preserves real UIDs, separated stages, unequal record counts, and all periods',()=>{
  const rows=[
    {uid:'a',stageId:'grade9',committeeNum:1,classLabel:'9/1'},
    {uid:'b',stageId:'grade9',committeeNum:1,classLabel:'9/1'},
    {uid:'c',stageId:'grade12',committeeNum:1,classLabel:'12/1'},
    {uid:'d',stageId:'grade11',committeeNum:21,classLabel:'11/7'},
    {uid:'e',stageId:'grade11',committeeNum:21,classLabel:'11/7'}
  ];
  const groups=[
    {key:'x',date:'2026/12/24',periodId:'1',committees:[rows[0],rows[2]]},
    {key:'y',date:'2026/12/24',periodId:'2',committees:[rows[1]]},
    {key:'z',date:'2026/12/27',periodId:'3',committees:[rows[3],rows[4]]}
  ];
  const matrix=fixture().api.projectCommitteeMatrix(rows,groups,r=>r.stageId);
  assert.equal(matrix.rows.length,3);assert.equal(matrix.columns.length,3);
  assert.equal(matrix.columns[2].weekStart,true);assert.equal(matrix.columns[1].weekStart,undefined);
  assert.equal(matrix.rows[0].cells.get('x')[0],rows[0]);
  assert.equal(matrix.rows[0].cells.get('y')[0],rows[1]);
  assert.equal(matrix.rows[1].cells.get('z').length,2);
  assert.equal(matrix.rows[2].cells.get('x')[0],rows[2]);
  assert.throws(()=>fixture().api.projectCommitteeMatrix([rows[0]],[],r=>r.stageId),/تعذر ربط/);
});
test('cross-tab message announces revision only; trusted state is fetched through the existing gateway',()=>{
  const f=fixture();f.api.armRevisionBus();f.api.announceOfficialRevision(11);
  assert.equal(f.sent[0].type,'official-committed');assert.equal(f.sent[0].revision,11);
  assert.equal(Object.keys(f.sent[0]).length,2);
  const bus=f.channels[0];bus.onmessage({data:{type:'official-committed',revision:9}});
  assert.equal(f.sent.length,1);bus.onmessage({data:{type:'official-committed',revision:12,payload:{untrusted:true}}});
  assert.equal(f.sent[1],'revalidate');assert.equal(f.context.lastExamAccessCheckAt,0);
});
function moveFixture(){
  const a={id:'a'},b={id:'b'},c={id:'c'};
  const rows=[{uid:'1',inv1:a,inv1Id:'a',inv2:b,inv2Id:'b'},{uid:'2',inv1:c,inv1Id:'c',inv2:null,inv2Id:null}];
  const rules={teacherById:id=>({a,b,c}[id]),requiredSeats:()=>2,isPaid:r=>!!r.paid,checkAssignment:()=>({})};
  return {rows,rules,plan:fixture().api.planSeatMove};
}
test('seat move validates both directions against the same projected state without mutating live rows',()=>{
  const {rows,rules,plan}=moveFixture();const before=JSON.stringify(rows),checks=[];
  rules.checkAssignment=(teacher,row,slot,next)=>{checks.push(teacher.id);assert.equal(next[0].inv1.id,'c');assert.equal(next[1].inv1.id,'a');return teacher.id==='c'?{reason:'تخصص المعلم يتعارض مع مادة الاختبار'}:{};};
  const result=plan(rows,{teacherId:'a',fromUid:'1',fromSlot:'inv1'},'2','inv1',rules);
  assert.equal(result.ok,false);assert.deepEqual(checks,['a','c']);assert.equal(JSON.stringify(rows),before);
});
test('successful atomic swap preserves other seats; vacancy and displaced reserve require warnings',()=>{
  const {rows,rules,plan}=moveFixture();
  const source={teacherId:'a',fromUid:'1',fromSlot:'inv1'};
  const result=plan(rows,source,'2','inv1',rules);assert.equal(result.level,'safe');assert.equal(result.rows[0].inv2.id,'b');assert.equal(result.rows[0].inv1Id,'c');assert.equal(result.rows[1].inv1Id,'a');
  const vacancy=plan(rows,source,'2','inv2',rules);assert.equal(vacancy.level,'warning');assert.equal(vacancy.rows[0].inv1,null);
  const displaced=plan(rows,{teacherId:'a'},'2','inv1',rules);assert.equal(displaced.level,'warning');assert.equal(displaced.heldTeacherId,'c');
});
test('paid seat boundary and stale source are rejected',()=>{
  const {rows,rules,plan}=moveFixture();rows[1].paid=true;
  assert.equal(plan(rows,{teacherId:'a',fromUid:'1',fromSlot:'inv1'},'2','inv1',rules).ok,false);
  assert.equal(plan(rows,{teacherId:'b',fromUid:'1',fromSlot:'inv1'},'2','inv1',rules).ok,false);
});
test('standalone preflight also rejects pre-existing subject, correction, excuse and same-period conflicts',()=>{
  const editor=fs.readFileSync('exam-command-interactive-editor.js','utf8');
  const start=editor.indexOf('  function strictCenterConflicts(rows) {'),end=editor.indexOf('  function showCenterConflicts',start);
  assert.ok(start>=0&&end>start);
  const a={id:'a',name:'معلم'},b={id:'b',name:'آخر'};
  const context=vm.createContext({rosterMap:()=>new Map([['a',a],['b',b]]),getReleaseMap:()=>({}),requiredSeats:()=>2,dateKey:x=>x,getExamPeriodId:x=>x.period,teacherName:x=>x.name,movementSeatLabel:x=>x.uid,
    ConstraintValidator:{isSubjectConflict:(teacher,row)=>row.subjectConflict&&teacher.id==='a',isGradingReleaseDay:(teacher,date)=>teacher.id==='a'&&date==='2',isExcused:teacher=>teacher.id==='b'}});
  vm.runInContext(editor.slice(start,end),context);
  const conflicts=context.strictCenterConflicts([{uid:'1',date:'2',period:1,subjectConflict:true,inv1:a,inv2:b},{uid:'2',date:'2',period:1,inv1:a}]);
  assert.equal(conflicts.length,5);assert.ok(conflicts.some(x=>x.reason.includes('مرتين')));assert.ok(conflicts.some(x=>x.reason.includes('تصحيح')));assert.ok(conflicts.some(x=>x.reason.includes('عذر')));assert.ok(conflicts.some(x=>x.reason.includes('مادة الاختبار')));
});
test('fill vacancies uses ranked eligible roster, preserves every occupied seat, and never assigns a blocked teacher',()=>{
  const api=fixture().api, a={id:'a'},b={id:'b'},c={id:'c'};
  const rows=[{uid:'1',date:'2026/12/20',stageId:'grade10',committeeNum:1,inv1:a,inv2:null},{uid:'2',date:'2026/12/21',stageId:'grade10',committeeNum:2,inv1:null,inv2:null}];
  const original=JSON.stringify(rows),rules={requiredSeats:()=>2,hours:()=>2,eligible:()=>true,checkAssignment:(teacher,row,slot)=>row.uid==='1'&&teacher.id==='b'||row.inv1?.id===teacher.id||row.inv2?.id===teacher.id?{reason:'blocked'}:{}};
  const result=api.planVacancies(rows,[a,b,c],rules);
  assert.equal(JSON.stringify(rows),original);assert.equal(result.changes.length,3);assert.equal(result.remaining,0);
  assert.equal(result.rows[0].inv1.id,'a');assert.equal(result.rows[0].inv2.id,'c');assert.notEqual(result.rows[1].inv1.id,result.rows[1].inv2.id);
});
test('JSON restore is versioned, schedule-bound and atomic with strict candidate validation',()=>{
  const api=fixture().api,a={id:'a'},b={id:'b'},rows=[{uid:'1',date:'2026/12/20',stageId:'grade9',subject:'رياضيات',startMin:480,endMin:600,committeeNum:1,inv1:a,inv2:null}];
  const rules={requiredSeats:()=>1,teacherById:id=>({a,b}[id]),checkAssignment:()=>({})};
  const backup=api.assignmentBackup(rows,42,rules);assert.equal(backup.rows[0].inv1,'a');backup.rows[0].inv1='b';
  const before=JSON.stringify(rows),ok=api.restoreSeatBackup(rows,backup,42,rules);assert.equal(ok.ok,true);assert.equal(ok.rows[0].inv1.id,'b');assert.equal(JSON.stringify(rows),before);
  assert.equal(api.restoreSeatBackup(rows,backup,43,rules).ok,false);
  assert.equal(api.restoreSeatBackup([{...rows[0],subject:'فيزياء'}],backup,42,rules).ok,false);
  assert.equal(api.restoreSeatBackup(rows,backup,42,{...rules,checkAssignment:()=>({reason:'تصحيح'})}).ok,false);
  backup.rows[0].inv1='unknown';assert.equal(api.restoreSeatBackup(rows,backup,42,rules).ok,false);
});
test('CSV is Arabic Excel-compatible and protects formula-like names',()=>{
  const csv=fixture().api.scheduleCsv([{uid:'a',date:'2026/12/20',committeeNum:1,subject:'رياضيات',inv1:{id:'a',name:'=1+1'},inv2:{id:'b',name:'اسم "معلم"'}}],{requiredSeats:()=>2,period:()=>1,stage:()=> 'التاسع'});
  assert.ok(csv.startsWith('\ufeff'));assert.ok(csv.includes('"\'=1+1"'));assert.ok(csv.includes('اسم ""معلم""'));assert.ok(csv.includes('الصف'));
});
test('cross-date duplicate for the returning teacher uses only an explicitly validated substitute',()=>{
  const {rows,rules,plan}=moveFixture();rows[0].date='2026/12/20';rows[1].date='2026/12/21';const d={id:'d',name:'بديل'};
  rules.checkAssignment=(teacher,row)=>teacher.id==='c'&&row.uid==='1'?{reason:'already assigned',code:'duplicate_period'}:{};
  rules.replacementCandidates=()=>[d];
  const before=JSON.stringify(rows),result=plan(rows,{teacherId:'a',fromUid:'1',fromSlot:'inv1'},'2','inv1',rules);
  assert.equal(result.ok,true);assert.equal(result.level,'warning');assert.equal(result.replacementTeacherId,'d');assert.equal(result.rows[0].inv1Id,'d');assert.equal(result.rows[1].inv1Id,'a');assert.equal(JSON.stringify(rows),before);
  rules.checkAssignment=(teacher,row)=>teacher.id==='c'&&row.uid==='1'?{reason:'subject conflict'}:{};
  assert.equal(plan(rows,{teacherId:'a',fromUid:'1',fromSlot:'inv1'},'2','inv1',rules).ok,false);
});

test('standalone dock click guard preserves legacy seat movement and empty-selection clicks',()=>{
  const editor=fs.readFileSync('exam-command-interactive-editor.js','utf8');
  const start=editor.indexOf('  function clickHandler(event) {'),end=editor.indexOf('  function changeHandler(event) {',start);
  assert.ok(start>=0&&end>start);
  const handler=editor.slice(start,end);
  const source={fromUid:'a',fromSlot:'inv1',teacherId:'t'};
  const targetSeat={dataset:{editorUid:'b',editorSlot:'inv2'}};
  function click({standalone,selection,pool=null}){
    const calls=[];
    const event={target:{closest(selector){
      if(selector==='[data-editor-pool]')return pool?{dataset:{editorPool:pool}}:null;
      if(selector==='[data-editor-drop="true"]')return targetSeat;
      if(selector==='[data-editor-teacher]')return {dataset:{editorTeacher:'r'}};
      return null;
    }}};
    vm.runInNewContext(handler+';clickHandler(event);',{
      event,selected:selection,standaloneCenter:()=>standalone,standaloneBoard:()=>standalone,
      editorView:'board',currentMode:()=> 'edit',move:(...args)=>calls.push(['move',...args]),
      chooseSeat:(...args)=>calls.push(['choose',...args]),sendToStorage:(...args)=>calls.push(['hold',...args]),
      centerMoveToReserve:(...args)=>calls.push(['reserve',...args])
    });
    return calls;
  }
  assert.deepEqual(click({standalone:false,selection:source}),[['move',source,'b','inv2']]);
  assert.deepEqual(click({standalone:false,selection:null}),[]);
  assert.deepEqual(click({standalone:true,selection:null}),[['choose','b','inv2']]);
  assert.deepEqual(click({standalone:true,selection:source}),[['move',source,'b','inv2']]);
  assert.deepEqual(click({standalone:true,selection:source,pool:'held'}),[['hold','a','inv1']]);
  assert.deepEqual(click({standalone:true,selection:source,pool:'unassigned'}),[['reserve',source,'r']]);
});
