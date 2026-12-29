'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {baseline,buildPlan} = require('../../exam-command-signature-exception-plan.js');
const teachers = ['a','b','c','d','e','f','g','h'].map(id=>({id,name:'Fixture '+id,nat:'عماني'}));
const p = id=>teachers.find(x=>x.id===id);
const date='2026/12/28';
const row = (uid, first, second, startMin, endMin, extra={})=>({
  uid,date,stageId:'grade10',committeeNum:uid,subject:'Fixture',periodId:startMin<600?'1':'2',
  startMin,endMin,hours:(endMin-startMin)/60,requiredMonitorCount:2,inv1:p(first)||null,inv2:p(second)||null,...extra
});
const requiredCount = r=>r.dashboardManualOverride?.requiredMonitorCount || r.requiredMonitorCount;
const fixtures=()=>[row('7','a','b',480,600),row('9','c','d',480,600),row('15','e','f',630,750),row('16','g','h',630,750)];
const change=(r,inv1Id,inv2Id,requiredCountAfter=2,confirmSeatCount=false)=>({
  before:baseline(r,requiredCount(r)),after:{inv1Id,inv2Id,requiredCount:requiredCountAfter},confirmSeatCount
});
const build=(rows,changes,opts={})=>buildPlan({rows,teachers,changes,expectedVersion:12,currentVersion:12,
  requiredCount,reason:'fixture reason',...opts});
const grant=(teacherId,committeeUids)=>({teacherId,date,committeeUids});

test('remove second seat and preserve original stage policy and input',()=>{
  const rows=fixtures(), original=JSON.stringify(rows);
  const result=build(rows,[change(rows[0],'a','',1,true)]);
  assert.equal(result.ok,true);
  assert.equal(result.rows[0].inv2,null);
  assert.equal(result.rows[0].dashboardManualOverride.requiredMonitorCount,1);
  assert.equal(result.rows[0].requiredMonitorCount,2);
  assert.deepEqual(result.rows.slice(1),rows.slice(1));
  assert.equal(JSON.stringify(rows),original);
  assert.deepEqual(result.changedCommitteeUids,['7']);
  assert.equal(result.audit[0].before.inv2Id,'b');
});
test('delete first seat, move remaining monitor to first, no phantom second',()=>{
  const rows=fixtures();
  const result=build(rows,[change(rows[0],'b','',1,true)]);
  assert.equal(result.ok,true);
  assert.equal(result.rows[0].inv1.id,'b');
  assert.equal(result.rows[0].inv2,null);
});
test('count change must be explicitly confirmed and cannot leave all seats vacant',()=>{
  const rows=fixtures();
  assert.equal(build(rows,[change(rows[0],'a','',1)]).ok,false);
  assert.equal(build(rows,[change(rows[0],'','',1,true)]).ok,false);
  assert.equal(build(rows,[change(rows[0],'a','',2,true)]).ok,false);
});
test('same-day swap is atomic and does not require multi-period exemption',()=>{
  const rows=fixtures(), result=build(rows,[change(rows[0],'c','b'),change(rows[1],'a','d')]);
  assert.equal(result.ok,true);
  assert.equal(result.rows[0].inv1.id,'c');
  assert.equal(result.rows[1].inv1.id,'a');
  assert.deepEqual(result.rows.slice(2),rows.slice(2));
});
test('double assignment requires exact explicit group and counts both hours but one date',()=>{
  const rows=fixtures(), edits=[change(rows[2],'a','f')];
  assert.equal(build(rows,edits).ok,false);
  assert.equal(build(rows,edits,{approveAdditionalDuty:[grant('a',['15','16'])]}).ok,false);
  const result=build(rows,edits,{approveAdditionalDuty:[grant('a',['7','15'])]});
  assert.equal(result.ok,true);
  assert.deepEqual(result.rows[0].manualSameDayAssignmentOverrideTeacherIds,['a']);
  assert.deepEqual(result.rows[2].manualSameDayAssignmentOverrideTeacherIds,['a']);
  const duties=result.rows.filter(r=>[r.inv1?.id,r.inv2?.id].includes('a'));
  assert.equal(duties.reduce((sum,r)=>sum+r.hours,0),4);
  assert.equal(new Set(duties.map(r=>r.date)).size,1);
  assert.deepEqual(result.rows[1],rows[1]);
  assert.deepEqual(result.rows[3],rows[3]);
});
test('overlapping committee is never accepted even with an explicit exemption',()=>{
  const rows=fixtures();
  assert.equal(build(rows,[change(rows[1],'a','d')],{approveAdditionalDuty:[grant('a',['7','9'])]}).ok,false);
  rows[2].startMin=590;
  assert.equal(build(rows,[change(rows[2],'a','f')],{approveAdditionalDuty:[grant('a',['7','15'])]}).ok,false);
});
test('removing extra duty clears only obsolete exception markers',()=>{
  const rows=fixtures();
  rows[2].inv1=p('a');
  rows[0].manualSameDayAssignmentOverrideTeacherIds=['a'];
  rows[2].manualSameDayAssignmentOverrideTeacherIds=['a'];
  rows.push(row('old','a','b',480,600,{date:'2026/12/27',manualSameDayAssignmentOverrideTeacherIds:['a']}));
  const result=build(rows,[change(rows[2],'e','f')]);
  assert.equal(result.ok,true);
  assert.deepEqual(result.rows[0].manualSameDayAssignmentOverrideTeacherIds,[]);
  assert.deepEqual(result.rows[2].manualSameDayAssignmentOverrideTeacherIds,[]);
  assert.deepEqual(result.rows[4],rows[4]);
});
test('existing same-day exception survives unrelated change to paired monitor',()=>{
  const rows=fixtures();
  rows[2].inv1=p('a');
  rows[0].manualSameDayAssignmentOverrideTeacherIds=['a'];
  rows[2].manualSameDayAssignmentOverrideTeacherIds=['a'];
  const result=build(rows,[change(rows[2],'a','e')]);
  assert.equal(result.ok,true);
  assert.deepEqual(result.rows[0].manualSameDayAssignmentOverrideTeacherIds,['a']);
  assert.deepEqual(result.rows[2].manualSameDayAssignmentOverrideTeacherIds,['a']);
});
test('no inherited nationality or administrative waiver for replacement',()=>{
  const rows=fixtures();
  rows[0].dashboardManualOverride={requiredMonitorCount:1,nationalityOverride:true};
  rows[0].inv2=null;
  rows[0].adminManualDutyOverrideTeacherIds=['a'];
  const result=build(rows,[change(rows[0],'b','',1)]);
  assert.equal(result.ok,true);
  assert.equal(result.rows[0].dashboardManualOverride.nationalityOverride,false);
  assert.deepEqual(result.rows[0].adminManualDutyOverrideTeacherIds,[]);
});
test('stale revision, changed committee, unknown teacher and cosmetic rows are rejected',()=>{
  const rows=fixtures(), edits=[change(rows[0],'b','',1,true)];
  assert.equal(build(rows,edits,{currentVersion:13}).ok,false);
  assert.equal(build(rows,edits,{reason:''}).ok,false);
  const moved=fixtures(); moved[0].date='2026/12/29';
  assert.equal(build(moved,edits).ok,false);
  assert.equal(build(rows,[change(rows[0],'unknown','',1,true)]).ok,false);
  assert.equal(build(rows,[change({...rows[0],uid:'new'},'b','',1,true)]).ok,false);
  assert.equal(build(rows,[edits[0],edits[0]]).ok,false);
});
test('Grade 12 ordinary seat changes are supported without adding a paid multi-period waiver',()=>{
  const rows=fixtures();
  rows[0].stageId='grade12';
  const extra={id:'i',name:'Fixture i',nat:'عماني'};
  teachers.push(extra);
  try {
    const result=build(rows,[change(rows[0],'i','b')]);
    assert.equal(result.ok,true);
    assert.equal(result.rows[0].inv1.id,'i');
    assert.deepEqual(result.rows[0].manualSameDayAssignmentOverrideTeacherIds || [],[]);
    const groupRows=fixtures();
    groupRows[0].stageId='grade12';groupRows[2].stageId='grade12';
    const grouped=build(groupRows,[change(groupRows[0],'i','b'),change(groupRows[2],'i','f')],
      {approveAdditionalDuty:[grant('i',['7','15'])]});
    assert.equal(grouped.ok,false);
  } finally {
    teachers.pop();
  }
});
test('General Admin full exception allows overlapping same-day assignment but waives only the selected committee rules',()=>{
  const rows=fixtures();
  rows[2].startMin=590;
  rows[2].periodId='1';
  const selected={...change(rows[2],'a','f'),adminExceptionTeacherId:'a'};
  const result=build(rows,[selected]);
  assert.equal(result.ok,true);
  assert.deepEqual(result.rows[2].adminManualDutyOverrideTeacherIds || [],[]);
  assert.deepEqual(result.rows[2].adminManualSignatureExceptionTeacherIds,['a']);
  assert.deepEqual(result.rows[0].adminManualSignatureExceptionTeacherIds || [],[]);
  assert.deepEqual(result.rows[0].adminManualDutyOverrideTeacherIds || [],[]);
  assert.deepEqual(result.rows[0].adminManualSameDayAssignmentOverrideTeacherIds || [],[]);
  assert.deepEqual(result.rows[2].adminManualSameDayAssignmentOverrideTeacherIds || [],[]);
  assert.deepEqual(result.rows[0].adminManualSignatureSameDayExceptionTeacherIds,['a']);
  assert.deepEqual(result.rows[2].adminManualSignatureSameDayExceptionTeacherIds,['a']);
  assert.ok(result.adminExceptionCommitteeUids.includes('15'));
  assert.ok(result.adminExceptionCommitteeUids.includes('7'));
  assert.ok(result.audit.some(item=>item.adminExceptionTeacherId==='a'));
});
test('Grade 12 multi-committee waiver requires an explicit exception on a Grade 12 committee',()=>{
  const rows=fixtures();
  rows[0].stageId='grade12';
  rows[2].stageId='grade12';
  rows[2].date='2026/12/29';
  rows[2].inv1=p('a');
  const result=build(rows,[{...change(rows[0],'a','b'),adminExceptionTeacherId:'a'}]);
  assert.equal(result.ok,true);
  assert.deepEqual(result.rows[0].adminManualGrade12MultiCommitteeOverrideTeacherIds || [],[]);
  assert.deepEqual(result.rows[2].adminManualGrade12MultiCommitteeOverrideTeacherIds || [],[]);
  assert.deepEqual(result.rows[0].adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds,['a']);
  assert.deepEqual(result.rows[2].adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds,['a']);
});
test('a non-Grade-12 exception never silently waives the paid Grade 12 one-committee rule',()=>{
  const rows=fixtures();
  rows[2].stageId='grade12';
  rows[2].date='2026/12/29';
  rows[2].inv1=p('a');
  rows[3].stageId='grade12';
  rows[3].date='2026/12/30';
  rows[3].inv1=p('a');
  const result=build(rows,[{...change(rows[0],'a','b'),adminExceptionTeacherId:'a'}]);
  assert.equal(result.ok,true);
  assert.deepEqual(result.rows[2].adminManualGrade12MultiCommitteeOverrideTeacherIds || [],[]);
  assert.deepEqual(result.rows[3].adminManualGrade12MultiCommitteeOverrideTeacherIds || [],[]);
  assert.deepEqual(result.rows[2].adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds || [],[]);
  assert.deepEqual(result.rows[3].adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds || [],[]);
});

test('existing external may remain but cannot be assigned by arbitrary typed identity',()=>{
  const rows=fixtures();
  rows[0].inv1={id:'external:fixture',name:'External',externalManual:true,externalScope:'committee-seat'};
  const result=build(rows,[change(rows[0],'external:fixture','',1,true)]);
  assert.equal(result.ok,true);
  assert.deepEqual(result.rows[0].inv1,rows[0].inv1);
  assert.equal(build(rows,[change(rows[1],'external:fixture','d')]).ok,false);
});
test('compact IDs follow new occupants, original payload is not mutated',()=>{
  const rows=fixtures();
  rows[0].inv1Id='a';rows[0].inv2Id='b';
  const result=build(rows,[change(rows[0],'b','',1,true)]);
  assert.equal(result.ok,true);
  assert.equal(result.rows[0].inv1Id,'b');
  assert.equal(result.rows[0].inv2Id,null);
  assert.equal(rows[0].inv1Id,'a');
});

const {collectExistingCommitteeChanges:collect}=require('../../exam-command-signature-exception-plan.js');
function preview(rows){
  return [{date,scope:'core',periodId:'1',period:'First',title:'Fixture',
    model:{day:'Monday',rows:rows.map(r=>({sourceUid:r.uid,committeeNum:r.committeeNum,
      previewGrade:'10/1',subject:r.subject,requiredMonitorCount:requiredCount(r),
      inv1Key:r.inv1?'id:'+r.inv1.id:'',inv2Key:r.inv2?'id:'+r.inv2.id:'',
      inv1Name:r.inv1?.name||'',inv2Name:r.inv2?.name||''})),specialRows:[],floorMonitors:[],reserveTeachers:[]}}];
}
const project=(officialRows,originalSheets,editedSheets)=>collect({officialRows,originalSheets,editedSheets,teachers,requiredCount});
test('preview adapter uses stable IDs and emits exact seat count delta',()=>{
  const rows=fixtures(), original=preview(rows.slice(0,2)), edited=structuredClone(original);
  Object.assign(edited[0].model.rows[0],{requiredMonitorCount:1,inv2Key:'',inv2Name:''});
  const result=project(rows,original,edited);
  assert.equal(result.ok,true);
  assert.deepEqual(result.changes,[change(rows[0],'a','',1,true)]);
  assert.equal(build(rows,result.changes).ok,true);
});
test('preview adapter rejects cosmetic date/class changes, new rows and duplicate sheets',()=>{
  const rows=fixtures(), original=preview(rows.slice(0,2));
  const edits=[
    x=>x[0].date='2026/12/29',
    x=>x[0].model.rows[0].previewGrade='11/1',
    x=>x[0].model.rows.push({...x[0].model.rows[0],sourceUid:'new'}),
    x=>x.push(structuredClone(x[0])),
    x=>x[0].model.rows[1].sourceUid=x[0].model.rows[0].sourceUid,

    x=>x[0].model.rows[0].inv1Name='typed label'
  ];
  for(const edit of edits){
    const altered=structuredClone(original);
    edit(altered);
    assert.equal(project(rows,original,altered).ok,false);
  }
  const specialPreview=structuredClone(original);
  specialPreview[0].model.specialRows.push({sourceSpecialUid:'special-fixture',inv1Key:'id:a',inv1Name:'Fixture a'});
  const specialChanges=project(rows,original,specialPreview);
  assert.equal(specialChanges.ok,true);
  assert.deepEqual(specialChanges.changes,[]);
});
test('preview adapter rejects a changed authoritative assignment even on unchanged displayed row',()=>{
  const rows=fixtures(),original=preview(rows.slice(0,2)),edited=structuredClone(original);
  Object.assign(edited[0].model.rows[0],{requiredMonitorCount:1,inv2Key:'',inv2Name:''});
  rows[1].inv1=p('h');
  assert.equal(project(rows,original,edited).ok,false);
});

test('preview adapter converts an explicit additional-duty selection into the exact non-overlapping same-day exception',()=>{
  const rows=fixtures(), original=preview([rows[0],rows[2]]), edited=structuredClone(original);
  Object.assign(edited[0].model.rows[1],{
    inv1Key:'id:a',inv1Name:'Fixture a',previewAdditionalDutyKey:'id:a'
  });
  const collected=project(rows,original,edited);
  assert.equal(collected.ok,true);
  assert.deepEqual(collected.approveAdditionalDuty,[{
    teacherId:'a',date,committeeUids:['7','15']
  }]);
  const approved=build(rows,collected.changes,{approveAdditionalDuty:collected.approveAdditionalDuty});
  assert.equal(approved.ok,true);
  assert.ok(approved.rows[0].manualSameDayAssignmentOverrideTeacherIds.includes('a'));
  assert.ok(approved.rows[2].manualSameDayAssignmentOverrideTeacherIds.includes('a'));
});
test('preview adapter rejects a false or mismatched additional-duty approval marker',()=>{
  const rows=fixtures(), original=preview([rows[0],rows[2]]), edited=structuredClone(original);
  Object.assign(edited[0].model.rows[1],{
    inv1Key:'id:c',inv1Name:'Fixture c',previewAdditionalDutyKey:'id:a'
  });
  assert.equal(project(rows,original,edited).ok,false);

  const isolatedRows=fixtures().slice(2,3);
  const isolatedTeacher={id:'z',name:'Fixture z'};
  const isolatedOriginal=preview(isolatedRows);
  const isolatedEdited=structuredClone(isolatedOriginal);
  Object.assign(isolatedEdited[0].model.rows[0],{
    inv1Key:'id:z',inv1Name:'Fixture z',previewAdditionalDutyKey:'id:z'
  });
  const isolated=collect({
    officialRows:isolatedRows,
    originalSheets:isolatedOriginal,
    editedSheets:isolatedEdited,
    teachers:[...teachers,isolatedTeacher],
    requiredCount
  });
  assert.equal(isolated.ok,false);
  assert.match(isolated.reason,/لا يوجد تكليف ثانٍ فعلي/);
});

test('manual external seat is stable across validation, isolated from roster and survives first-seat removal',()=>{
  const rows=fixtures(), original=preview([rows[0]]), edited=structuredClone(original);
  Object.assign(edited[0].model.rows[0],{inv2Key:'manual:مراقب خارجي',inv2Name:'مراقب خارجي'});
  const projected=project(rows,original,edited);
  const result=build(rows,projected.changes);
  assert.equal(result.ok,true);
  const person=result.rows[0].inv2;
  assert.match(person.id,/^external:sig:/);
  assert.equal(person.externalScope,'committee-seat');
  assert.equal(person.externalManual,true);
  assert.equal(teachers.length,8);
  assert.equal(rows[0].inv2.id,'b');
  assert.deepEqual(build(rows,projected.changes).rows[0].inv2,person);
  const merged=build(result.rows,[change(result.rows[0],person.id,'',1,true)]);
  assert.deepEqual(merged.rows[0].inv1,person);
  assert.equal(merged.rows[0].inv2,null);
});
test('external entry cannot impersonate a directory teacher or duplicate a hidden same-day seat',()=>{
  const rows=fixtures();
  rows[2].inv2={id:'external:old',name:'أحمد سالم',externalManual:true,externalScope:'committee-seat'};
  const original=preview([rows[0]]);
  for(const name of ['Fixture A','احمد  سالم','<b>name</b>','x'.repeat(101)]){
    const edited=structuredClone(original);
    Object.assign(edited[0].model.rows[0],{inv2Key:'manual:'+name,inv2Name:name});
    const projected=project(rows,original,edited);
    assert.equal(build(rows,projected.changes).ok,false,name);
  }
});

const {prepareEmergencyRooms,expandEmergencyRooms}=require('../../exam-command-signature-exception-plan.js');
test('linked emergency committee uses authoritative dates and times, round trips via compact UID',()=>{
  const rows=fixtures(),original=preview([rows[0]]),edited=structuredClone(original);
  edited[0].model.rows.push({...edited[0].model.rows[0],sourceUid:'',emergencyParentUid:'7',
    committeeNum:'27',inv1Key:'id:g',inv1Name:'Fixture g',inv2Key:'',inv2Name:'',requiredMonitorCount:1,startMin:1});
  const prepared=prepareEmergencyRooms(original,edited,rows.slice(0,2),requiredCount);
  assert.equal(prepared.ok,true);
  const full=rows.slice(0,2).concat(prepared.added);
  const changes=project(full,prepared.originalSheets,prepared.editedSheets);
  const result=build(full,changes.changes);
  assert.equal(result.ok,true);
  assert.equal(result.rows[2].startMin,480);
  assert.equal(result.rows[2].inv1.id,'g');
  assert.equal(result.rows[2].dashboardManualOverride.requiredMonitorCount,1);
  assert.equal(result.rows[2].inv2,null);
  assert.equal(original[0].model.rows.length,1);
  const compact=result.rows.map(({uid})=>({uid}));
  const restored=expandEmergencyRooms(rows.slice(0,2),compact);
  assert.equal(restored[2].committeeNum,27);
  assert.equal(restored[2].emergencyParentNumber,'7');
  assert.equal(restored[2].inv1,undefined);
  assert.throws(()=>expandEmergencyRooms([rows[1]],compact));
});
test('reject forged, overlapping or unlinked emergency rooms',()=>{
  const rows=fixtures(),original=preview([rows[0]]);
  for(const patch of [{committeeNum:'9'},{subject:'fake'},{emergencyParentUid:'9'},
      {committeeNum:'-3'},{inv1Key:''},{sourceUid:'forged'}]){
    const edited=structuredClone(original);
    edited[0].model.rows.push({...edited[0].model.rows[0],sourceUid:'',emergencyParentUid:'7',committeeNum:'27',...patch});
    assert.equal(prepareEmergencyRooms(original,edited,rows,requiredCount).ok,false);
  }
});

// Exercise the real workspace commit function with the same-day swap plan.
// A mocked HTTP success without persisted seats must not be promoted.
test('signature swap requires verified official read-back before local promotion', async () => {
  const fs = require('node:fs'), vm = require('node:vm');
  const source = fs.readFileSync(require('node:path').join(__dirname,'../../exam-command.html'),'utf8');
  const start = source.indexOf('    async function commitExamDistributionWorkspace(');
  const end = source.indexOf('    async function switchExamDistributionWorkspace(',start);
  assert.ok(start >= 0 && end > start);
  const oldRows = fixtures();
  const swap = build(oldRows,[change(oldRows[0],'c','b'),change(oldRows[1],'a','d')]);
  assert.equal(swap.ok,true);
  const official = {distributionVersion:12,assignments:oldRows};
  const candidate = {distributionVersion:13,assignments:swap.rows};
  const ledgers = {reserveTeacherAssignments:[],floorMonitorAssignments:[],floorMonitorSubjectLabels:{}};
  for (const outcome of ['persisted','stale','unreachable','lost-response','newer-revision']) {
    const clone = value => JSON.parse(JSON.stringify(value));
    const workspace = {baseDistributionVersion:12,independentLedgers:ledgers,independentLedgersBase:ledgers};
    let sent, backup, writes = 0, reads = 0;
    const context = {
      examDistributionWorkspace:{activeMode:'edit',officialSnapshot:clone(official),workspace:null,officialEditWorkspace:workspace,recoveryWorkspaces:[]},
      examCloudAccess:{canManage:true,isGeneralAdmin:true}, EXAM_COMMITTEES_VIEWER_MODE:false,
      examCloudConflict:false,examCloudSaveTimer:null,examCloudSaving:false,examCloudPendingPayload:null,
      examCloudRevision:4,examCloudLastError:null,lastDurableExamSnapshot:null,window:{},
      isExamDailySignaturePreviewApproval:()=>false,isExamDailySignatureTransaction:()=>true,getActiveExamWorkspace:()=>workspace, cloneExamSnapshot:clone,cloneExamIndependentLedgers:clone,
      getOfficialExamIndependentLedgers:()=>clone(ledgers),canonicalExamJson:JSON.stringify,
      StorageManager:{serializeCore:()=>clone(candidate),serialize:()=>({workspace:'recovery'})},
      examControlRequest:async (action,payload)=>{
        if(action==='save_state'){
          writes++;sent=clone(payload.payload);assert.equal(payload.expected_revision,4);
          if(outcome==='lost-response') throw Error('network timeout');
          return {ok:true,revision:5};
        }
        assert.equal(action,'get_state'); reads++;
        if(outcome==='unreachable') throw Error('offline');
        return {revision:outcome==='newer-revision'?6:5,payload:outcome==='stale'
          ? {...sent,officialSnapshot:official}:sent};
      },
      setLiveExamIndependentLedgers:()=>{},captureExamOfficialStateIdentity:()=>{},
      writeExamLocalCache:()=>true,preserveExamLocalBackup:value=>{backup=value;},
      setExamCloudStatus:()=>{},renderExamDistributionWorkspace:()=>{}
    };
    vm.createContext(context);
    vm.runInContext(source.slice(start,end),context);
    const result = await vm.runInContext('commitExamDistributionWorkspace()',context);
    assert.equal(writes,1,outcome);assert.equal(reads,1,outcome);
    const accepted = ['persisted','lost-response'].includes(outcome);
    assert.equal(result.ok,accepted,outcome);
    assert.equal(context.examDistributionWorkspace.officialSnapshot.assignments[0].inv1.id,accepted?'c':'a',outcome);
    assert.equal(context.examDistributionWorkspace.officialSnapshot.assignments[1].inv1.id,accepted?'a':'c',outcome);
    if(accepted) {
      assert.equal(context.examCloudRevision,5);
      assert.equal(context.examDistributionWorkspace.activeMode,null);
    } else {
      assert.equal(context.examCloudRevision,4);
      assert.equal(context.examDistributionWorkspace.activeMode,'edit');
      assert.ok(backup);
      assert.equal(context.examCloudConflict,true);
    }
  }
});

test('daily preview swaps monitors when the printed directory name collapses whitespace',()=>{
  const directory=teachers.map(t=>({...t,name:t.id==='a'?'Fixture   a':t.id==='d'?'Fixture\u00a0d':t.name}));
  const rows=fixtures().map(r=>({...r,inv1:directory.find(t=>t.id===r.inv1?.id)||null,inv2:directory.find(t=>t.id===r.inv2?.id)||null}));
  const original=preview(rows.slice(0,2));
  for(const r of original[0].model.rows) for(const slot of ['inv1','inv2']) r[slot+'Name']=r[slot+'Name'].trim().replace(/\s+/g,' ');
  const edited=structuredClone(original);
  Object.assign(edited[0].model.rows[0],{inv1Key:'id:c',inv1Name:'Fixture c'});
  Object.assign(edited[0].model.rows[1],{inv1Key:'id:a',inv1Name:'Fixture a'});
  const result=collect({officialRows:rows,originalSheets:original,editedSheets:edited,teachers:directory,requiredCount});
  assert.equal(result.ok,true,result.reason);
  const plan=buildPlan({rows,teachers:directory,changes:result.changes,expectedVersion:12,currentVersion:12,requiredCount,reason:'fixture swap'});
  assert.equal(plan.ok,true,plan.reason);
  assert.equal(plan.rows[1].inv1.name,'Fixture   a');
  assert.equal(plan.rows[0].inv1.id,'c');
  assert.deepEqual(plan.rows.slice(2),rows.slice(2));
  edited[0].model.rows[1].inv1Name='Fixture other';
  assert.equal(collect({officialRows:rows,originalSheets:original,editedSheets:edited,teachers:directory,requiredCount}).ok,false);
});

test('daily signature ledger planner adds registered and manual support duties, rejects directory impersonation and fake subjects',()=>{
  const fs=require('node:fs'), vm=require('node:vm');
  const source=fs.readFileSync(require('node:path').join(__dirname,'../../exam-command.html'),'utf8');
  const start=source.indexOf('    function collectDailySignatureIndependentLedgerEdits(');
  const end=source.indexOf('    function dailySignaturePreviewApprovalBlockReason()',start);
  assert.ok(start>=0 && end>start);
  const date='2026/12/29',periodId='1',subjectKey='fixture';
  const directory=[{id:'a',name:'Demo  A'},{id:'b',name:'Demo B'}];
  const base={reserveTeacherAssignments:[],floorMonitorAssignments:[],floorMonitorSubjectLabels:{}};
  const context={cloneExamIndependentLedgers:structuredClone,getOfficialExamIndependentLedgers:()=>base,
    canonicalExamJson:JSON.stringify,validIndependentFloorMonitorAssignments:()=>true,
    validWorkspaceIndependentLedgers:()=>true,examDistributionWorkspace:{officialSnapshot:{}},
    window:{ExamReserveManagerAPI:{getContext:()=>({dates:[{date,periods:[{id:periodId}]}]}),
      validatePreviewSelection:(d,p,ids)=>ids.every(id=>id==='a')},
      ExamFloorMonitorManagerAPI:{getContext:()=>({exams:[{date,periodId,subjectKey}]}),
      validatePreviewSelection:(d,p,s,ids)=>ids.every(id=>id==='b')}}};
  vm.createContext(context);
  vm.runInContext(source.slice(start,end),context);
  const before=[{date,periodId,scope:'core',model:{day:'Tuesday',rows:[],reserveTeachers:[],floorMonitors:[]}}];
  const after=structuredClone(before);
  after[0].model.reserveTeachers=[{name:'Demo A',key:'id:a',periodId,sourceIndexes:[]},
    {name:'External reserve',key:'manual:External reserve',periodId,sourceIndexes:[]}];
  after[0].model.floorMonitors=[{name:'Demo B',key:'id:b',periodId,subjectKey,sourceIndexes:[]},
    {name:'External floor',key:'manual:External floor',periodId,subjectKey,sourceIndexes:[]}];
  const plan=(edited)=>context.collectDailySignatureIndependentLedgerEdits(before,edited,directory);
  const result=plan(after);
  assert.equal(result.ok,true,result.reason);
  assert.equal(result.changedReserveCount,2);
  assert.equal(result.changedFloorCount,2);
  assert.equal(result.ledgers.reserveTeacherAssignments[0].displayName,'Demo  A');
  assert.equal(result.ledgers.reserveTeacherAssignments[1].manualOnly,true);
  assert.equal(result.ledgers.floorMonitorAssignments[1].manualOnly,true);
  assert.equal(base.reserveTeacherAssignments.length,0);
  assert.equal(base.floorMonitorAssignments.length,0);
  const forged=structuredClone(after);
  forged[0].model.reserveTeachers[1]={name:'Demo A',key:'manual:Demo A',periodId,sourceIndexes:[]};
  assert.equal(plan(forged).ok,false);
  const invalid=structuredClone(after);
  invalid[0].model.floorMonitors[1].subjectKey='fake';
  assert.equal(plan(invalid).ok,false);
  const ineligible=structuredClone(after);
  ineligible[0].model.floorMonitors[0]={name:'Demo A',key:'id:a',periodId,subjectKey,sourceIndexes:[]};
  assert.equal(plan(ineligible).ok,false);
});

test('daily signature full exception survives unrelated edits and clears a dissolved group',()=>{
  const rows=fixtures();
  const approved=build(rows,[{...change(rows[1],'a','d'),adminExceptionTeacherId:'a'}]);
  assert.equal(approved.ok,true,approved.reason);
  assert.deepEqual(approved.rows[0].adminManualSignatureSameDayExceptionTeacherIds,['a']);
  assert.deepEqual(approved.rows[1].adminManualSignatureSameDayExceptionTeacherIds,['a']);
  const unrelated=build(approved.rows,[change(approved.rows[0],'a','c')]);
  assert.equal(unrelated.ok,true,unrelated.reason);
  assert.deepEqual(unrelated.rows[0].adminManualSignatureSameDayExceptionTeacherIds,['a']);
  assert.deepEqual(unrelated.rows[1].adminManualSignatureSameDayExceptionTeacherIds,['a']);
  const dissolved=build(unrelated.rows,[change(unrelated.rows[1],'b','d')]);
  assert.equal(dissolved.ok,true,dissolved.reason);
  assert.deepEqual(dissolved.rows[0].adminManualSignatureSameDayExceptionTeacherIds,[]);
  assert.deepEqual(dissolved.rows[1].adminManualSignatureSameDayExceptionTeacherIds,[]);
  assert.ok(dissolved.changedCommitteeUids.includes('7'));
});