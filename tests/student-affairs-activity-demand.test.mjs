import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const begin=html.indexOf('let studentAffairsActivityPending = null;');
const end=html.indexOf('function filterStudentAffairsActivityTeachers()',begin);
assert.ok(begin>=0&&end>begin);
const code=html.slice(begin,end);
function setup({observer=true}={}) {
  const nodes=new Map();
  for(const id of ['studentAffairsActivityMonitor','sec-dashboard','saActivityFrom','saActivityTo','saActivitySummary','saActivityTeacherTable','saActivityEventTable']){
    const classes=new Set();
    const node={value:'',textContent:'',innerHTML:'',classList:{
      contains:k=>classes.has(k),toggle:(k,v)=>v?classes.add(k):classes.delete(k),
      add:k=>classes.add(k),remove:k=>classes.delete(k)
    },querySelectorAll:()=>[]};
    nodes.set(id,node);
  }
  const calls=[],observers=[];
  const context=vm.createContext({
    document:{getElementById:id=>nodes.get(id)},
    window:{},activeUser:{allowed:true},appAuthSession:{token:'synthetic-a'},
    readAppAuthToken:()=>'',getOmanLocalDate:()=> '2026-12-29',
    canAccessAdminTab:(_,u)=>u?.allowed===true,
    showToast:()=>{},renderStudentAffairsActivityEventDetails:()=>{},
    filterStudentAffairsActivityTeachers:()=>{},
    appAuthRequest:(body,token)=>new Promise((resolve,reject)=>calls.push({body,token,resolve,reject})),
    IntersectionObserver:observer?class {
      constructor(cb,opts){this.cb=cb;this.opts=opts;observers.push(this);}
      observe(node){this.node=node;}
      disconnect(){this.disconnected=true;}
      enter(){this.cb([{isIntersecting:true}]);}
    }:undefined
  });
  vm.runInContext(code,context);
  const run=expr=>vm.runInContext(expr,context);
  const response=name=>({teachers:[{name}],events:[]});
  return {nodes,context,calls,observers,run,response};
}
test('20 dashboard entries away from monitor perform zero requests; entering starts exactly one',async()=>{
  const h=setup();
  for(let i=0;i<20;i++)h.run('scheduleStudentAffairsActivityStats()');
  assert.equal(h.calls.length,0);
  assert.equal(h.observers.filter(o=>o.disconnected).length,19);
  h.observers[0].enter(); // cancelled observers cannot issue a read
  assert.equal(h.calls.length,0);
  h.observers.at(-1).enter();
  assert.equal(h.calls.length,1);
  const promises=Array.from({length:20},()=>h.run('loadStudentAffairsActivityStats()'));
  assert.ok(promises.every(p=>typeof p.then==='function'));
  assert.equal(h.calls.length,1);
  h.calls[0].resolve(h.response('Synthetic teacher'));
  await Promise.all(promises);
  assert.equal(h.context.window.studentAffairsActivitySnapshot.teachers[0].name,'Synthetic teacher');
  const fresh=h.run('loadStudentAffairsActivityStats()');
  assert.equal(h.calls.length,2,'completed response is never reused');
  h.calls[1].resolve(h.response('Fresh'));
  await fresh;
  console.log('Dashboard probe: 20 unseen auto entries -> 0 requests; 20 overlapping reads -> 1; manual after completion -> 1 new request');
});
test('date and account changes isolate results; stale failures do not replace current display',async()=>{
  const h=setup();
  const a=h.run('loadStudentAffairsActivityStats()');
  h.nodes.get('saActivityFrom').value='2026-12-01';
  const b=h.run('loadStudentAffairsActivityStats()');
  assert.equal(h.calls.length,2);
  h.calls[1].resolve(h.response('New date')); await b;
  h.calls[0].resolve(h.response('Old date')); await a;
  assert.equal(h.context.window.studentAffairsActivitySnapshot.teachers[0].name,'New date');
  const c=h.run('loadStudentAffairsActivityStats()');
  h.context.activeUser={allowed:true};h.context.appAuthSession={token:'synthetic-b'};
  const d=h.run('loadStudentAffairsActivityStats()');
  assert.equal(h.calls.length,4);
  assert.equal(h.calls[3].token,'synthetic-b');
  h.calls[3].resolve(h.response('New account'));await d;
  h.calls[2].reject(new Error('stale failure'));await c;
  assert.equal(h.context.window.studentAffairsActivitySnapshot.teachers[0].name,'New account');
  const e=h.run('loadStudentAffairsActivityStats()');
  h.context.activeUser.allowed=false;
  h.calls[4].resolve(h.response('Revoked'));await e;
  assert.equal(h.context.window.studentAffairsActivitySnapshot,null);
});
test('offscreen, denied, and cancelled schedules never query; unsupported observer falls back; failed read retries',async()=>{
  const h=setup();
  h.run('scheduleStudentAffairsActivityStats()');
  h.nodes.get('sec-dashboard').classList.add('hidden');
  h.observers[0].enter();
  assert.equal(h.calls.length,0);
  h.context.activeUser.allowed=false;
  h.run('scheduleStudentAffairsActivityStats()');
  assert.equal(h.calls.length,0);
  const f=setup({observer:false});
  f.run('scheduleStudentAffairsActivityStats()');
  assert.equal(f.calls.length,1);
  const pending=f.run('loadStudentAffairsActivityStats()');
  f.calls[0].reject(new Error('network failure'));await pending;
  assert.equal(f.nodes.get('saActivitySummary').textContent,'network failure');
  const retry=f.run('loadStudentAffairsActivityStats()');
  assert.equal(f.calls.length,2);
  f.calls[1].resolve(f.response('Retry'));await retry;
});
