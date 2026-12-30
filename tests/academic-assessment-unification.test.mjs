import test from "node:test";
import assert from "node:assert/strict";
import {inspectPortalComponent} from "../academic-performance/portal-pair-preview.mjs";
import {validateComponent,summarizeArchivedComponents} from "../academic-performance/component-archive.mjs";
import {normalizeComponentCorrection} from "../academic-performance/component-student-control.mjs";
const subject={id:"sport",name:"الرياضة المدرسية",aliases:["رياضة"]};
const sheet=(element,score)=>[["اسم الطالب","عنصر المادة","درجة عنصر المادة"],["طالب تجريبي",element,score]];
const lane=(element,score,file="رياضة 9.1.xls")=>inspectPortalComponent(sheet(element,score),file,"full");
test("full lane explicitly retains 100, low values and zero; score never infers type",()=>{
 for(const score of [0,38,60,100]){
  const c=lane("التقويم المستمر",score);
  assert.equal(c.kind,"full");
  assert.equal(validateComponent(c,"full",[subject],["1/9"]).rows[0].score,score);
 }
 assert.notEqual(inspectPortalComponent(sheet("التقويم المستمر",38),"رياضة 9.1.xls").kind,"full");
});
test("single total column permitted only in full lane",()=>{
 const rows=[["اسم الطالب","المجموع"],["طالب تجريبي",99]];
 assert.equal(inspectPortalComponent(rows,"رياضة 9.1.xls"),null);
 const c=inspectPortalComponent(rows,"رياضة 9.1.xls","full");
 assert.equal(validateComponent(c,"full",[subject],["1/9"]).rows[0].score,99);
});
test("reject exam, over-range, blanks, mixed archive and explicit max60 evidence",()=>{
 assert.equal(lane("اختبار",45).kind,"unknown");
 assert.throws(()=>validateComponent(lane("التقويم المستمر",101),"full",[subject],["1/9"]));
 assert.throws(()=>validateComponent(lane("التقويم المستمر",null),"full",[subject],["1/9"]));
 assert.equal(inspectPortalComponent([["الدرجة العظمى: 60"],...sheet("تقويم",45)],"رياضة 9.1.xls","full").kind,"unknown");
 const version={class_name:"1/9",subject_id:subject.id,subject_name:subject.name,kind:"full",rows:[{student_id:1,score:100}]};
 assert.equal(summarizeArchivedComponents([version])[0].metrics.testedCount,0);
 assert.throws(()=>summarizeArchivedComponents([version,{...version,kind:"final"}]));
 assert.equal(normalizeComponentCorrection("100",100,"تصحيح تجريبي").score,100);
 assert.throws(()=>normalizeComponentCorrection("61",60,"تصحيح تجريبي"));
});
