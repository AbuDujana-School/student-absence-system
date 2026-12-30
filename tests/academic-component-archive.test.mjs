import test from "node:test";
import assert from "node:assert/strict";
import {validateComponent,summarizeArchivedComponents,finalMasteryScope,finalMasteryImpact} from "../academic-performance/component-archive.mjs";
const subjects=Array.from({length:5},(_,i)=>({id:"subject-"+i,name:"مادة "+i,aliases:[]}));
const classes=["1/9","2/9"];
const component=(kind,subject,className,score)=>({kind,subject,className,records:[{name:"طالب اختبار",score}]});
test("ten files classify independently across subjects, classes and upload lanes",()=>{
 const entries=subjects.flatMap((s,i)=>["continuous","final"].map(kind=>validateComponent(component(kind,s.name,classes[i%2],kind==="final"?45:20),kind,subjects,classes)));
 assert.equal(entries.length,10);
 assert.equal(new Set(entries.map(e=>JSON.stringify([e.className,e.subjectId,e.kind]))).size,10);
});
test("ambiguous subject, wrong lane, wrong class, duplicate name and invalid score fail closed",()=>{
 const c=component("final",subjects[0].name,classes[0],45);
 assert.throws(()=>validateComponent(c,"continuous",subjects,classes));
 assert.throws(()=>validateComponent(c,"final",[...subjects,{id:"other",name:c.subject}],classes));
 assert.throws(()=>validateComponent({...c,className:"5/12"},"final",subjects,classes));
 assert.throws(()=>validateComponent({...c,records:[...c.records,...c.records]},"final",subjects,classes));
 assert.throws(()=>validateComponent({...c,records:[{name:"طالب اختبار",score:61}]},"final",subjects,classes));
});
const archived=(kind,score,id="s1")=>({class_name:"1/9",subject_id:id,subject_name:id,kind,rows:[{student_id:1,score},{student_id:2,score:30}]});
test("final mastery survives different-day uploads and withdrawing continuous grades",()=>{
 const final=archived("final",45),continuous=archived("continuous",40);
 const first=summarizeArchivedComponents([final])[0].metrics;
 const later=summarizeArchivedComponents([final,continuous])[0].metrics;
 const withdrawn=summarizeArchivedComponents([final])[0].metrics;
 assert.equal(first.masteryPct,50);assert.equal(later.masteryPct,50);assert.equal(withdrawn.masteryPct,50);
 assert.equal(summarizeArchivedComponents([continuous])[0].metrics.testedCount,0);
 assert.equal(summarizeArchivedComponents([final,archived("final",60,"s2")]).length,2);
 assert.throws(()=>summarizeArchivedComponents([final,final]));
});

test("report and impact scopes use exact filters and no missing-score substitution",()=>{
 assert.deepEqual(finalMasteryScope("class","1/11"),{class_name:"1/11"});
 assert.deepEqual(finalMasteryScope("grade","11"),{grade:"11"});
 assert.deepEqual(finalMasteryScope("subject","دراسات"),{subject_name:"دراسات"});
 assert.deepEqual(finalMasteryScope("school","school"),{});
 assert.throws(()=>finalMasteryScope("student","1"));
 assert.equal(finalMasteryImpact({tested_count:29,mastery_pct:34.48},{tested_count:30,mastery_pct:50}),15.52);
 assert.equal(finalMasteryImpact({tested_count:29,mastery_pct:34.48},{tested_count:0,mastery_pct:null}),null);
 assert.equal(finalMasteryImpact({tested_count:29,mastery_pct:34.48},{tested_count:30,mastery_pct:0}),-34.48);
});
