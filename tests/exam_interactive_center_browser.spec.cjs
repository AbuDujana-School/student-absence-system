const {test,expect}=require('@playwright/test');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const origin='https://abudujana-school.github.io';
const base='/student-absence-system/';
const app=origin+base+'exam-command.html?mode=admin';
test.use({serviceWorkers:'block'});
function fixture(){
  const roster=Array.from({length:10},(_,i)=>({id:'test-center-'+i,name:'معلم اختباري '+i,nat:i%2?'وافد':'عماني',subject:'أخصائي',directoryGroup:'specialists',excludedDates:[]}));
  const makeExam=(i,date,period,start,end,startMin,endMin)=>({id:'center-exam-'+i,stageId:'grade9',grade:'تاسع',day:'يوم اختبار',date,periodId:period,start,end,startMin,endMin,hours:(endMin-startMin)/60,subject:'مادة اختبار '+i,subjKeys:['مادة اختبار '+i]});
  return {schemaVersion:7,examStages:[{id:'grade9',label:'تاسع',sections:1,committeeNumbers:[1],sortOrder:9,tone:'grade9'}],
    examSchedule:[makeExam(0,'2026/12/24','1','08:00','10:00',480,600),makeExam(1,'2026/12/24','2','11:00','13:00',660,780),makeExam(2,'2026/12/27','1','08:00','10:00',480,600)],
    teachers:{omani:roster.filter(t=>t.nat==='عماني'),expat:roster.filter(t=>t.nat==='وافد')},
    monitorCountByStageDate:{},floorMonitorAssignments:[],reserveTeacherAssignments:[],g11Selection:{},g11CommitteeSubjects:{},
    enableGradingRelease:false,isDemoMode:false,distributionDirty:false,distributionVersion:3,lastDistributedAt:'2026-12-10T06:00:00.000Z',lockedCommittees:{},auditLog:[],
    assignments:[0,1,2].map(i=>({uid:'center-exam-'+i+'_c1',inv1Id:'test-center-'+(i*2),inv2Id:null}))};
}
async function isolated(context,{admin=true,memoryOnly=false,movement=false,allowWrites=false,noBasicReserve=false}={}){
  const actions=[],token='a'.repeat(64);let payload=fixture(),revision=4;actions.saves=[];
  if(allowWrites||noBasicReserve)payload.standbyRequiredPerPeriod=0;
  if(movement){payload.teachers.omani[0].subject='رياضيات';payload.teachers.omani[0].directoryGroup='math';payload.examSchedule[2].subject='رياضيات';payload.examSchedule[2].subjKeys=['رياضيات'];}
  await context.addInitScript(({token,memoryOnly})=>{
    const standalone=new URLSearchParams(location.search).get('interactive')==='1';
    if(!standalone){
      if(memoryOnly)window.getExamControlSessionToken=()=>token;
      else sessionStorage.setItem('abuDujana_appSession',token);
    }
    const addStyle=()=>{const style=document.createElement('style');style.textContent='.hidden{display:none!important}';document.documentElement.appendChild(style)};
    if(document.documentElement)addStyle();else document.addEventListener('DOMContentLoaded',addStyle,{once:true});
  },{token,memoryOnly});
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin===origin&&url.pathname.startsWith(base)){
      const file=path.resolve(root,url.pathname.slice(base.length));
      if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:'Not found'});
      const ext=path.extname(file);
      const contentType=({'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.woff2':'font/woff2'})[ext]||'application/octet-stream';
      return route.fulfill({status:200,contentType,body:fs.readFileSync(file)});
    }
    if(url.pathname.endsWith('/functions/v1/exam-control')){
      const headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'authorization, apikey, content-type, x-app-session'};
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers,body:''});
      const body=request.postDataJSON()||{},action=body.action;
      actions.push(action);
      const access={can_view:true,can_manage:true,is_general_admin:admin,principal:{type:admin?'admin':'teacher',name:'حساب اختباري'}};
      if(action==='get_access')return route.fulfill({status:200,headers,json:access});
      if(action==='get_state')return route.fulfill({status:200,headers,json:body.known_revision===revision?{...access,revision,not_modified:true}:{...access,payload,revision,updated_at:'2026-12-09T00:00:00.000Z'}});
      if(action==='save_state'&&allowWrites){
        if(body.expected_revision!==revision)return route.fulfill({status:409,headers,json:{error:'Mock concurrent revision',revision}});
        payload=JSON.parse(JSON.stringify(body.payload));actions.saves.push(payload);revision++;
        return route.fulfill({status:200,headers,json:{ok:true,revision,updated_at:'2026-12-09T00:01:00.000Z'}});
      }
      return route.fulfill({status:403,headers,json:{error:'Unexpected write in isolated open-only test'}});
    }
    // The test must never fall through to the live school or CDN.
    return route.fulfill({status:200,contentType:'application/javascript',body:''});
  });
  return actions;
}
for(const memoryOnly of [false,true]){
  test('interactive center opens separate authenticated browser tab without a write ('+(memoryOnly?'memory only':'session storage')+')',async({page,context})=>{
    const actions=await isolated(context,{memoryOnly});
    await page.goto(app,{waitUntil:'domcontentloaded'});
    await expect(page.locator('body')).not.toHaveClass(/exam-booting/,{timeout:20000});
    await expect(page.locator('body')).not.toHaveClass(/exam-access-denied/);
    await page.evaluate(()=>window.openExamDistributionManager('home'));
    await expect(page.locator('#edm-home-view .edm-home-card')).toHaveCount(3);
    const button=page.locator('#edm-home-interactive');
    await expect(button).toBeVisible();await expect(button).toBeEnabled();
    const popupPromise=page.waitForEvent('popup');
    await button.click();const popup=await popupPromise;
    await expect(popup.locator('body')).toHaveClass(/exam-interactive-standalone/,{timeout:20000});
    const matrix=popup.locator('.exam-interactive-committee-matrix');
    await expect(matrix).toBeVisible({timeout:15000});
    expect(page.url()).toBe(app);
    expect(new URL(popup.url()).searchParams.get('interactive')).toBe('1');
    expect(popup.url()).not.toContain('a'.repeat(64));
    await expect(matrix.locator('thead th')).toHaveCount(4);
    await expect(matrix.locator('tbody tr')).toHaveCount(1);
    for(let i=0;i<3;i++)await expect(matrix.locator('[data-editor-uid="center-exam-'+i+'_c1"][data-editor-slot="inv1"]')).toContainText('معلم اختباري '+(i*2));
    await expect(matrix.locator('thead .week-start')).toHaveCount(1);
    expect(await popup.evaluate(()=>window.ExamDistributionWorkspace.activeMode)).toBeNull();
    expect(actions.every(action=>['get_access','get_state'].includes(action))).toBe(true);
    await popup.close();
  });
}
test('delegated manager direct standalone route is rejected before roster fetch',async({page,context})=>{
  // Open via an ordinary authenticated tab so the direct route inherits a valid session.
  const actions=await isolated(context,{admin:false});
  await page.goto(app,{waitUntil:'domcontentloaded'});
  await expect(page.locator('body')).not.toHaveClass(/exam-booting/,{timeout:20000});
  const start=actions.filter(action=>action==='get_state').length;
  await page.goto(app+'&interactive=1',{waitUntil:'domcontentloaded'});
  await expect(page.locator('body')).toHaveClass(/exam-access-denied/,{timeout:15000});
  await expect(page.locator('#exam-boot-message')).toContainText('مدير النظام العام');
  expect(actions.filter(action=>action==='get_state')).toHaveLength(start);
  await expect(page.locator('.exam-interactive-committee-matrix')).toHaveCount(0);
});

test('standalone tool controls and atomic seat swap work on the isolated actual runtime',async({page,context})=>{
  const actions=await isolated(context,{movement:true});
  await page.goto(app,{waitUntil:'domcontentloaded'});
  await expect(page.locator('body')).not.toHaveClass(/exam-booting/,{timeout:20000});
  await page.goto(app+'&interactive=1',{waitUntil:'domcontentloaded'});
  const matrix=page.locator('.exam-interactive-committee-matrix');await expect(matrix).toBeVisible({timeout:20000});
  await page.locator('[data-editor-start-edit]').click();
  await expect.poll(()=>page.evaluate(()=>window.ExamDistributionWorkspace.activeMode)).toBe('edit');
  const seat=i=>matrix.locator('.edm-ie-seat[data-editor-uid="center-exam-'+i+'_c1"][data-editor-slot="inv1"]');
  await expect(seat(0)).toContainText('معلم اختباري 0');
  await page.locator('[data-center-theme]').click();await expect(page.locator('[data-center-theme]')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('body')).toHaveClass(/exam-center-dark/);await page.locator('[data-center-theme]').click();
  page.once('dialog',dialog=>dialog.accept());const jsonPromise=page.waitForEvent('download');
  await page.locator('[data-center-json]').click();const json=await jsonPromise;const jsonPath=await json.path();
  expect(JSON.parse(fs.readFileSync(jsonPath,'utf8')).format).toBe('abudujana-exam-center-seat-backup');
  await seat(0).locator('[data-editor-pick-seat]').click();
  await expect(seat(2)).toHaveClass(/interactive-blocked/);await expect(seat(2)).toHaveAttribute('title',/تخصص/);
  await expect(seat(1)).toHaveClass(/interactive-safe|interactive-warning/);
  await seat(2).locator('[data-editor-pick-seat]').click();await expect(seat(0)).toContainText('معلم اختباري 0');
  await seat(1).locator('[data-editor-pick-seat]').click();
  await expect(seat(0)).toContainText('معلم اختباري 2');await expect(seat(1)).toContainText('معلم اختباري 0');
  expect(await page.evaluate(()=>window.ExamInteractiveAssignmentEditor.hasUnsavedChanges)).toBe(true);
  await page.locator('[data-editor-undo]').click();await expect(seat(0)).toContainText('معلم اختباري 0');
  await page.locator('[data-center-redo]').click();await expect(seat(0)).toContainText('معلم اختباري 2');
  page.once('dialog',dialog=>dialog.accept());const csvPromise=page.waitForEvent('download');await page.locator('[data-center-csv]').click();const csv=await csvPromise;
  expect(fs.readFileSync(await csv.path(),'utf8')).toContain('معلم اختباري 2');
  page.once('dialog',dialog=>dialog.accept());await page.locator('[data-center-file]').setInputFiles(jsonPath);
  await expect(seat(0)).toContainText('معلم اختباري 0');await expect(seat(1)).toContainText('معلم اختباري 2');
  await page.locator('[data-editor-view="matrix"]').click();await expect(page.locator('.center-row-load')).not.toHaveCount(0);
  expect(actions.every(action=>['get_access','get_state'].includes(action))).toBe(true);
});

test('official approval updates signature, teacher matrix and hours reports in both tabs; draft stays isolated',async({page,context})=>{
  const actions=await isolated(context,{allowWrites:true});
  await page.goto(app,{waitUntil:'domcontentloaded'});await expect(page.locator('body')).not.toHaveClass(/exam-booting/,{timeout:20000});
  const reports=page=>page.evaluate(()=>window.ExamDistributionWorkspace.withOfficialRead(()=>{
    const api=window.ExamOfficialPrintCenter,date='2026/12/27',id='id:test-center-2|'+date;
    return {signature:api.signatureModel(date,'core','1').rows[0]?.inv1Name||'',matrix:api.matrixModel().duties.get(id)?.assignments?.map(x=>x.uid)||[],minutes:api.hoursModel('combined').duties.get(id)?.totalMinutes||0};
  }));
  expect((await reports(page)).signature).toBe('معلم اختباري 4');
  await page.evaluate(()=>window.openExamDistributionManager('home'));
  const popupPromise=page.waitForEvent('popup');await page.locator('#edm-home-interactive').click();const popup=await popupPromise;
  const matrix=popup.locator('.exam-interactive-committee-matrix');await expect(matrix).toBeVisible({timeout:20000});
  await popup.locator('[data-editor-start-edit]').click();await expect.poll(()=>popup.evaluate(()=>window.ExamDistributionWorkspace.activeMode)).toBe('edit');
  const seat=i=>matrix.locator('.edm-ie-seat[data-editor-uid="center-exam-'+i+'_c1"][data-editor-slot="inv1"]');
  await seat(1).locator('[data-editor-pick-seat]').click();await seat(2).locator('[data-editor-pick-seat]').click();
  await expect(seat(2)).toContainText('معلم اختباري 2');
  expect((await reports(popup)).signature).toBe('معلم اختباري 4');expect(actions.saves).toHaveLength(0);
  await popup.locator('[data-editor-save-approve]').click();
  await expect.poll(()=>popup.evaluate(()=>window.ExamDistributionWorkspace.activeMode),{timeout:25000}).toBeNull();
  const expected={signature:'معلم اختباري 2',matrix:['center-exam-2_c1'],minutes:120};
  expect(await reports(popup)).toEqual(expected);
  expect(actions.saves.length).toBeGreaterThanOrEqual(2);
  expect(actions.saves[0].officialSnapshot.assignments.find(x=>x.uid==='center-exam-2_c1').inv1Id).toBe('test-center-4');
  expect(actions.saves.at(-1).officialSnapshot.assignments.find(x=>x.uid==='center-exam-2_c1').inv1Id).toBe('test-center-2');
  await page.bringToFront();
  await expect.poll(()=>reports(page),{timeout:25000}).toEqual(expected);
  await popup.close();
});

test('native drag, period reserve, waiting shelf and fill keep all writes local',async({page,context})=>{
  await page.setViewportSize({width:1480,height:1000});
  const actions=await isolated(context,{noBasicReserve:true});
  await page.goto(app,{waitUntil:'domcontentloaded'});await expect(page.locator('body')).not.toHaveClass(/exam-booting/,{timeout:20000});
  await page.goto(app+'&interactive=1',{waitUntil:'domcontentloaded'});
  const matrix=page.locator('.exam-interactive-committee-matrix');await expect(matrix).toBeVisible({timeout:20000});
  await page.locator('[data-editor-start-edit]').click();await expect.poll(()=>page.evaluate(()=>window.ExamDistributionWorkspace.activeMode)).toBe('edit');
  const seat=i=>matrix.locator('.edm-ie-seat[data-editor-uid="center-exam-'+i+'_c1"][data-editor-slot="inv1"]');
  await seat(0).locator('[data-editor-drag="seat"]').dragTo(seat(1));
  await expect(seat(0)).toContainText('معلم اختباري 2');await expect(seat(1)).toContainText('معلم اختباري 0');
  await seat(1).locator('[data-editor-store]').click();await expect(seat(1)).toHaveClass(/empty/);
  const held=page.locator('[data-editor-pool="held"] [data-editor-teacher="test-center-0"]');await expect(held).toBeVisible();
  await held.locator('[data-editor-pick-storage]').click();await seat(1).click();await expect(seat(1)).toContainText('معلم اختباري 0');
  await expect(held).toHaveCount(0);
  await matrix.locator('[data-center-period-date="2026/12/24"][data-center-period-id="2"]').click();
  await expect(page.locator('[data-center-storage-period]')).toHaveValue('2');
  await seat(1).locator('[data-editor-pick-seat]').click();page.once('dialog',dialog=>dialog.accept());
  await page.locator('[data-editor-pool="unassigned"] h3').click();await expect(seat(1)).toHaveClass(/empty/);
  await seat(1).locator('[data-center-suggest]').click();const suggest=page.locator('dialog.center-suggestion');await expect(suggest).toBeVisible();
  const candidates=suggest.locator('.exam-center-conflict-list button');expect(await candidates.count()).toBeGreaterThan(0);expect(await candidates.count()).toBeLessThanOrEqual(3);
  await candidates.first().click();await expect(seat(1)).not.toHaveClass(/empty/);
  await page.locator('[data-editor-undo]').click();await expect(seat(1)).toHaveClass(/empty/);
  page.once('dialog',dialog=>dialog.accept());await page.locator('[data-center-fill]').click();await expect(seat(1)).not.toHaveClass(/empty/);
  await expect(seat(0)).toContainText('معلم اختباري 2');await expect(seat(2)).toContainText('معلم اختباري 4');
  expect(await page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})))).toBe(true);
  expect(actions.every(action=>['get_access','get_state'].includes(action))).toBe(true);
});

test('correction releases are blocked before movement and during final approval',async({page,context})=>{
  const actions=await isolated(context,{noBasicReserve:true});
  await page.goto(app,{waitUntil:'domcontentloaded'});await expect(page.locator('body')).not.toHaveClass(/exam-booting/,{timeout:20000});
  await page.goto(app+'&interactive=1',{waitUntil:'domcontentloaded'});
  const matrix=page.locator('.exam-interactive-committee-matrix');await expect(matrix).toBeVisible({timeout:20000});
  await page.locator('[data-editor-start-edit]').click();await expect.poll(()=>page.evaluate(()=>window.ExamDistributionWorkspace.activeMode)).toBe('edit');
  const marked=await page.evaluate(()=>{
    const date='2026/12/27',people=state.teachers.omani.filter(t=>['test-center-0','test-center-4'].includes(t.id));
    people.forEach(t=>{t.subject='لغة عربية';t.directoryGroup='arabic';t.stageIds=['grade9'];});
    const teacher=people[0],key=normalizeTeacherExamSubject(getTeacherGradingReleaseSubjectKeys(teacher)[0]),group=getTeacherGradingReleaseGroupId(teacher);
    state.coreReleaseMap={[date]:new Set(['__release__:'+group+'|grade9|'+key])};state.releaseMap=state.coreReleaseMap;
    window.ExamInteractiveAssignmentEditor.render();return people.every(t=>ConstraintValidator.isGradingReleaseDay(t,date,state.releaseMap));
  });expect(marked).toBe(true);
  const seat=i=>matrix.locator('.edm-ie-seat[data-editor-uid="center-exam-'+i+'_c1"][data-editor-slot="inv1"]');
  await seat(0).locator('[data-editor-pick-seat]').click();await expect(seat(2)).toHaveClass(/interactive-blocked/);await expect(seat(2)).toHaveAttribute('title',/تصحيح/);
  await seat(2).locator('[data-editor-pick-seat]').click();await expect(seat(2)).toContainText('معلم اختباري 4');
  await page.keyboard.press('Escape');await page.locator('[data-editor-save-approve]').click();
  const report=page.locator('dialog.exam-center-conflicts');await expect(report).toBeVisible();await expect(report).toContainText('مفرّغ للتصحيح');
  await report.locator('.exam-center-conflict-list button').first().click();await expect(seat(2)).toHaveClass(/interactive-blocked/);
  expect(actions.saves).toHaveLength(0);
});

test('standalone opens authoritative cloud with divergent local recovery and never uploads it',async({page,context})=>{
  const actions=await isolated(context);
  await page.goto(app,{waitUntil:'domcontentloaded'});
  await expect(page.locator('body')).not.toHaveClass(/exam-booting/,{timeout:20000});
  const local=await page.evaluate(()=>{
    const payload=StorageManager.serialize();
    payload.officialSnapshot.assignments[0].inv1Id='test-center-8';
    const cache={cacheVersion:1,baseRevision:3,savedAt:'2026-12-26T00:00:00Z',payload};
    localStorage.setItem('exam_control_local_cache_v1',JSON.stringify(cache));
    return cache;
  });
  await page.goto(app+'&interactive=1',{waitUntil:'domcontentloaded'});
  const matrix=page.locator('.exam-interactive-committee-matrix');
  await expect(matrix).toBeVisible({timeout:20000});
  await expect(matrix.locator('[data-editor-uid="center-exam-0_c1"][data-editor-slot="inv1"]')).toContainText('معلم اختباري 0');
  const recovery=await page.evaluate(()=>JSON.parse(localStorage.getItem('exam_control_local_quarantined_cache_v1')).snapshots);
  expect(recovery).toContainEqual(local);
  expect(actions.every(action=>['get_access','get_state'].includes(action))).toBe(true);
});
