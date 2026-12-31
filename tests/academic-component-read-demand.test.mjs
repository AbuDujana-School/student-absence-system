import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const src=fs.readFileSync(new URL('../academic-performance/academic-performance.js',import.meta.url),'utf8');
const code=src.slice(src.indexOf('const ACADEMIC_SHARED_COMPONENT_READS='),src.indexOf('function currentAcademicContext()'));
function fixture(){
 const calls=[];let token='a'.repeat(64);
 const context={ACADEMIC_API_URL:'https://synthetic.invalid',ACADEMIC_API_KEY:'synthetic',
  readAppSessionToken:()=>token,structuredClone,FormData,Blob,
  fetch:(url,options)=>new Promise((resolve,reject)=>calls.push({options,
    ok:data=>resolve({ok:true,json:async()=>data}),fail:()=>resolve({ok:false,json:async()=>({error:'denied'})}),reject}))};
 vm.createContext(context);vm.runInContext(code,context);
 return {calls,changeToken:t=>{token=t},request:(action,payload)=>{context.action=action;context.payload=payload;return vm.runInContext('academicRequest(action,payload)',context)},
  upload:()=>vm.runInContext('academicUpload({action:"component_save"},new Blob(["synthetic"]))',context)};
}
test('20 overlapping identical component reads yield 1 network operation and independently mutable results',async()=>{
 const f=fixture();
 const waiting=Array.from({length:20},()=>f.request('component_marks',{period_id:'test',class_name:'9/1',subject_name:'Synthetic'}));
 assert.equal(f.calls.length,1);
 f.calls[0].ok({marks:{rows:[{score:42}]}});
 const data=await Promise.all(waiting);
 data[0].marks.rows[0].score=0;assert.equal(data[1].marks.rows[0].score,42);
 const next=f.request('component_marks',{period_id:'test',class_name:'9/1',subject_name:'Synthetic'});
 assert.equal(f.calls.length,2);f.calls[1].ok({marks:{rows:[]}});await next;
});
test('different actions, scopes, and options remain independent',async()=>{
 const f=fixture();
 const pending=[f.request('component_marks',{class_name:'9/1'}),f.request('component_marks',{class_name:'9/2'}),f.request('component_mastery',{include_saved_groups:true}),f.request('component_mastery',{}),f.request('component_list',{})];
 assert.equal(f.calls.length,5);for(const call of f.calls)call.ok({});await Promise.all(pending);
});
test('session switches force a fresh authenticated request and reject old response',async()=>{
 const f=fixture(),a=f.request('component_marks',{});const failure=assert.rejects(a,/تغيرت جلسة/);
 f.changeToken('b'.repeat(64));const b=f.request('component_marks',{});
 assert.equal(f.calls.length,2);assert.notEqual(f.calls[0].options.headers.Authorization,f.calls[1].options.headers.Authorization);
 f.calls[0].ok({old:true});f.calls[1].ok({new:true});await failure;assert.equal((await b).new,true);
});
test('failure is not cached; previously unknown and mutation actions never share',async()=>{
 const f=fixture(),a=f.request('component_list',{}),b=f.request('component_list',{});
 const fail=Promise.all([assert.rejects(a,/denied/),assert.rejects(b,/denied/)]);
 f.calls[0].fail();await fail;
 const c=f.request('component_list',{});assert.equal(f.calls.length,2);f.calls[1].ok({});await c;
 const d=f.request('component_withdraw',{}),e=f.request('component_withdraw',{});
 assert.equal(f.calls.length,4);f.calls[2].ok({});f.calls[3].ok({});await Promise.all([d,e]);
});
test('a grade mutation establishes a barrier, with no sharing during or across it',async()=>{
 const f=fixture(),a=f.request('component_marks',{}),write=f.request('component_manual_save',{});
 const b=f.request('component_marks',{}),c=f.request('component_marks',{});
 assert.equal(f.calls.length,4);
 f.calls[1].ok({saved:true});await write;
 const d=f.request('component_marks',{});assert.equal(f.calls.length,5);
 f.calls[0].ok({old:true});f.calls[2].ok({});f.calls[3].ok({});f.calls[4].ok({fresh:true});
 await Promise.all([a,b,c]);assert.equal((await d).fresh,true);
});
test('multipart upload also blocks sharing across a grade save',async()=>{
 const f=fixture(),before=f.request('component_mastery',{}),upload=f.upload();
 const during=f.request('component_mastery',{});assert.equal(f.calls.length,3);
 f.calls[1].ok({saved:true});await upload;
 const after=f.request('component_mastery',{});assert.equal(f.calls.length,4);
 f.calls[0].ok({});f.calls[2].ok({});f.calls[3].ok({fresh:true});
 await Promise.all([before,during]);assert.equal((await after).fresh,true);
});
