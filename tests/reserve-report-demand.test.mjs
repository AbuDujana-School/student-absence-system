import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const code=html.slice(html.indexOf('const reserveDistributionReportStates'),html.indexOf('function resetSubstitutionDistributionReport()'))+
  html.slice(html.indexOf('async function loadSubstitutionDistributionReport(silent)'),html.indexOf('function printSubstitutionDistributionReport()'));
function fixture({observer=true}={}){
  const panelFor=()=>{const nodes={};const panel={isConnected:true,classList:{contains:()=>false},contains:n=>Object.values(nodes).includes(n)};
    for(const [id,value] of Object.entries({reserveDistributionFrom:'2026-12-30',reserveDistributionTo:'2026-12-30',reserveDistributionLoadBtn:'',reserveDistributionReportSummary:'',reserveDistributionReportResults:''}))nodes[id]={value,innerHTML:'original'};
    nodes.reserveDistributionReportPanel=panel;return {panel,nodes};};
  const ordinary=panelFor(),arc=panelFor(),calls=[],observers=[],renders=[];
  let active=ordinary, allowed=true, visible=true;
  const context={activeUser:{permissions:{}},appAuthSession:{token:'A'},readAppAuthToken:()=>null,
    canAccessReport:()=>allowed,isAdminRecordsCenterScopedAccess:()=>active===arc,
    adminReportHostElement:id=>active.nodes[id],getOmanLocalDate:()=> '2026-12-30',
    document:{getElementById:id=>id==='reserveDistributionReportPanel'?ordinary.panel:
      id==='adminRecordsCenterModal'?{contains:p=>p===arc.panel,classList:{contains:()=>!visible}}:
      {classList:{contains:()=>!visible}}},
    setSubstitutionDistributionReportStatus:()=>{},showToast:()=>{},
    renderSubstitutionDistributionReport:()=>renders.push(vm.runInContext('getReserveDistributionReportRows().length',context)),
    appAuthRequest:(body,token)=>new Promise((resolve,reject)=>calls.push({body,token,resolve,reject})),
    IntersectionObserver:observer?class {constructor(cb,opts){this.cb=cb;this.opts=opts;observers.push(this)}observe(p){this.panel=p}disconnect(){this.disconnected=true}}:undefined};
  vm.createContext(context);vm.runInContext(code,context);
  return {calls,observers,renders,ordinary,arc,context,
    schedule:()=>vm.runInContext('scheduleReserveDistributionReport()',context),
    load:()=>vm.runInContext('loadSubstitutionDistributionReport()',context),
    rows:()=>vm.runInContext('getReserveDistributionReportRows().length',context),
    activate:p=>{active=p},allow:v=>{allowed=v},visible:v=>{visible=v},
    reveal:i=>observers[i].cb([{isIntersecting:true}]),
    cancel:()=>vm.runInContext('cancelReserveDistributionReportSchedule()',context)};
}
test('20 unviewed entries issue zero reads; latest observer loads only upon approach',async()=>{
 const f=fixture();
 for(let i=0;i<20;i++)f.schedule();
 assert.equal(f.calls.length,0);f.reveal(0);assert.equal(f.calls.length,0);
 f.reveal(19);assert.equal(f.calls.length,1);
 f.calls[0].resolve({archive:[{}]});await new Promise(setImmediate);
 assert.equal(f.rows(),1);
});
test('20 matching overlapping requests share one, subsequent completed read is fresh',async()=>{
 const f=fixture();
 const waiting=Array.from({length:20},()=>f.load());
 assert.equal(f.calls.length,1);
 f.calls[0].resolve({archive:[{}]});await Promise.all(waiting);
 assert.equal(f.rows(),1);
 const next=f.load();assert.equal(f.calls.length,2);assert.equal(f.rows(),0);
 f.calls[1].resolve({archive:[{},{}]});await next;assert.equal(f.rows(),2);
});
test('different dates or accounts do not share or publish stale data',async()=>{
 const f=fixture();const a=f.load();
 f.ordinary.nodes.reserveDistributionTo.value='2026-12-31';
 const b=f.load();assert.equal(f.calls.length,2);
 f.calls[1].resolve({archive:[{},{}]});await b;
 f.calls[0].resolve({archive:[{}]});await a;assert.equal(f.rows(),2);
 f.context.activeUser={permissions:{}};f.context.appAuthSession={token:'B'};
 assert.equal(f.rows(),0);const c=f.load();assert.equal(f.calls[2].token,'B');
 f.allow(false);f.calls[2].resolve({archive:[{}]});await c;assert.equal(f.rows(),0);
});
test('ordinary and report center hosts remain independent, scoped request preserved',async()=>{
 const f=fixture();const a=f.load();f.activate(f.arc);const b=f.load();
 assert.equal(f.calls.length,2);assert.equal(f.calls[1].body.admin_records_center,true);
 f.calls[0].resolve({archive:[{}]});await a;assert.equal(f.rows(),0);
 f.calls[1].resolve({archive:[{},{}]});await b;assert.equal(f.rows(),2);
 f.activate(f.ordinary);assert.equal(f.rows(),0);
});
test('cancelled and hidden observer cannot start a request; fallback and retries work',async()=>{
 const f=fixture();f.schedule();f.cancel();f.reveal(0);assert.equal(f.calls.length,0);
 f.schedule();f.visible(false);f.reveal(1);assert.equal(f.calls.length,0);
 const g=fixture({observer:false});g.schedule();assert.equal(g.calls.length,1);
 g.calls[0].reject(new Error('offline'));await new Promise(setImmediate);
 const next=g.load();assert.equal(g.calls.length,2);g.calls[1].resolve({archive:[]});await next;
});
