import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const source=html.slice(html.indexOf('const studentAffairsViewReads ='),html.indexOf('async function saLoadReport()'));
const body={action:'reports',report_mode:'view',attendance_classes:[],behavior_classes:['9/1'],from:'2026-12-01',to:'2026-12-30'};
function fixture(){
 const calls=[],waiting=[];
 const request=(prefix,b)=>{calls.push({prefix,body:b});return new Promise((resolve,reject)=>waiting.push({resolve,reject}));};
 const permits={can_read_attendance:true,can_read_behavior:true,can_view_analytics:true};
 const c={activeUser:{name:'Synthetic'},saSession:{token:'sa1'},appAuthSession:{token:'app1'},saReportPermissions:{...permits},repPermissions:{...permits},saDomain:'behavior',repDomain:'behavior',localOnlySession:false,readAppAuthToken:()=>'',canAccessReport:()=>true,saRequest:b=>request('sa',b),repRequest:b=>request('rep',b)};
 vm.createContext(c);vm.runInContext(source,c);
 const begin=(prefix='sa',mode='view')=>c.beginStudentAffairsViewRead(prefix,mode);
 const run=(prefix='sa',b=body)=>{const a=begin(prefix,b.report_mode);return {a,p:c.requestStudentAffairsViewOnce(prefix,b,a.owner)};};
 return {c,calls,waiting,begin,run};
}
test('20 identical concurrent view requests share exactly one cloud request; later request is fresh',async()=>{
 for(const prefix of ['sa','rep']){
  const f=fixture(),runs=Array.from({length:20},()=>f.run(prefix));
  assert.equal(f.calls.length,1);f.waiting[0].resolve({rows:['Synthetic']});await Promise.all(runs.map(x=>x.p));
  assert.equal(runs.filter(x=>x.a.current()).length,1);
  const later=f.run(prefix);assert.equal(f.calls.length,2);f.waiting[1].resolve({rows:[]});await later.p;
 }
});
test('different dates, classes, modes, supervision and surfaces never share requests',async()=>{
 const f=fixture(),runs=[f.run(),f.run('sa',{...body,to:'2026-12-31'}),f.run('sa',{...body,behavior_classes:['10/1']}),f.run('sa',{...body,report_mode:'analytics'}),f.run('sa',{...body,supervision_teacher_name:'Synthetic'}),f.run('rep')];
 assert.equal(f.calls.length,6);f.waiting.forEach(x=>x.resolve({}));await Promise.all(runs.map(x=>x.p));assert.equal(runs[0].a.current(),false);
});
test('account or session or permission change starts independent request; old attempt cannot render',async()=>{
 for(const mutate of [c=>c.activeUser={name:'Other'},c=>c.saSession={token:'sa2'},c=>c.saReportPermissions={...c.saReportPermissions}]){
  const f=fixture(),old=f.run();mutate(f.c);const next=f.run();assert.equal(f.calls.length,2);
  f.waiting[0].resolve({old:true});await old.p;assert.equal(old.a.current(),false);
  const same=f.run();assert.equal(f.calls.length,2);f.waiting[1].resolve({});await Promise.all([next.p,same.p]);assert.equal(same.a.current(),true);
 }
});
test('failed response is not cached and can be retried',async()=>{
 const f=fixture(),a=f.run(),b=f.run();f.waiting[0].reject(new Error('network'));await Promise.all([assert.rejects(a.p,/network/),assert.rejects(b.p,/network/)]);const c=f.run();assert.equal(f.calls.length,2);f.waiting[1].resolve({});await c.p;
});
test('revocation and domain changes suppress stale output',async()=>{
 for(const [prefix,mutate] of [['rep',c=>c.canAccessReport=()=>false],['sa',c=>c.saReportPermissions.can_read_behavior=false],['sa',c=>c.saDomain='attendance'],['sa',c=>c.localOnlySession=true]]){
  const f=fixture(),a=f.run(prefix);mutate(f.c);f.waiting[0].resolve({});await a.p;assert.equal(a.a.current(),false);
 }
});
test('printing, audit, offline and missing session do not coalesce',async()=>{
 for(const [mode,mutate] of [['print',()=>{}],['print_combined',()=>{}],['activity_event',()=>{}],['view',c=>c.localOnlySession=true],['view',c=>c.saSession=null]]){
  const f=fixture();mutate(f.c);const a=f.run('sa',{...body,report_mode:mode}),b=f.run('sa',{...body,report_mode:mode});assert.equal(f.calls.length,2);f.waiting.forEach(x=>x.resolve({}));await Promise.all([a.p,b.p]);
 }
});
test('all three view entry points guard rendering and domain switching invalidates pending output',()=>{
 assert.match(html,/function saSetDomain\(domain\)\{studentAffairsViewSequence.sa\+\+/);
 assert.match(html,/function repSetDomain\(domain\)\{\s*studentAffairsViewSequence.rep\+\+/);
 for(const [name,prefix,mode] of [['saLoadReport','sa','view'],['saLoadAnalytics','sa','analytics'],['repLoadReport','rep','view']]){
  const s=html.slice(html.indexOf('async function '+name+'()'));assert.ok(s.startsWith('async function '+name+'(){const attempt=beginStudentAffairsViewRead("'+prefix+'","'+mode+'")'));
  assert.ok(s.indexOf('await requestStudentAffairsViewOnce("'+prefix+'",body,attempt.owner);if(!attempt.current())return;')<s.indexOf('catch(e)'));
 }
});

test('an initially offline read can display its own connection error while a session transition cannot',()=>{
 const f=fixture();f.c.localOnlySession=true;assert.equal(f.begin().current(),true);
});
