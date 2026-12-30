import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {
 normalizeManualScoreRows,chooseManualTeacher,resolveManualStudentLink,
 resolveManualSubjectLink,sortManualStudents
} from "../academic-performance/component-manual-entry-core.mjs";
const roster=[{id:2,student_name:"محمد سالم"},{id:1,student_name:"محمد سالم"},{id:3,student_name:"أحمد"}];
const teachers=[{id:7,name:"معلم الجدول"},{id:8,name:"معلم آخر"}];
const subjects=[{id:"s1",name:"اللغة العربية",aliases:["عربي"]},{id:"s2",name:"الرياضيات",aliases:["رياضيات"]}];

test("manual score batches enforce the independent 40 and 60 point limits",()=>{
 assert.deepEqual(normalizeManualScoreRows([
  {studentId:3,sourceName:"أحمد   سالم",score:"٤٠٫٥"},{studentId:2,sourceName:"محمد سالم",score:""}
 ],60,[1,2,3]),[{student_id:3,source_name:"أحمد سالم",score:40.5}]);
 assert.throws(()=>normalizeManualScoreRows([{studentId:3,sourceName:"أحمد",score:41}],40,[1,2,3]),/SCORE_OUT_OF_RANGE/);
 assert.throws(()=>normalizeManualScoreRows([{studentId:3,sourceName:"أحمد",score:61}],60,[1,2,3]),/SCORE_OUT_OF_RANGE/);
});
test("unlinked or out-of-class students and duplicate student rows fail closed",()=>{
 assert.throws(()=>normalizeManualScoreRows([{studentId:"",sourceName:"غير مربوط",score:10}],40,[1,2,3]),/STUDENT_LINK_REQUIRED/);
 assert.throws(()=>normalizeManualScoreRows([{studentId:99,sourceName:"طالب",score:10}],40,[1,2,3]),/STUDENT_OUTSIDE_CLASS/);
 assert.throws(()=>normalizeManualScoreRows([
  {studentId:3,sourceName:"أحمد",score:10},{studentId:3,sourceName:"أحمد",score:11}
 ],60,[1,2,3]),/DUPLICATE_STUDENT/);
});
test("one unique timetable teacher is automatic but ambiguous or missing teachers require manual choice",()=>{
 assert.deepEqual(chooseManualTeacher({matched_teachers:[teachers[0]],teachers},null),{teacherId:7,source:"timetable",name:"معلم الجدول"});
 assert.throws(()=>chooseManualTeacher({matched_teachers:[teachers[0]],teachers},8),/EXACT_TEACHER_MISMATCH/);
 assert.equal(chooseManualTeacher({matched_teachers:[],teachers},8).source,"manual");
 assert.throws(()=>chooseManualTeacher({matched_teachers:teachers,teachers},null),/MANUAL_TEACHER_REQUIRED/);
 const sameName=[{id:9,name:"معلم متشابه"},{id:10,name:"معلم متشابه"}];
 assert.throws(()=>chooseManualTeacher({matched_teachers:sameName,teachers:sameName},null),/MANUAL_TEACHER_REQUIRED/);
});
test("student names use a unique exact match only; duplicate names require an explicit student ID",()=>{
 assert.equal(resolveManualStudentLink("أَحمد",roster).studentId,3);
 assert.throws(()=>resolveManualStudentLink("احمد",roster),/STUDENT_REQUIRES_MANUAL_LINK/);
 assert.throws(()=>resolveManualStudentLink("محمد سالم",roster),/AMBIGUOUS_STUDENT_REQUIRES_MANUAL_LINK/);
 assert.deepEqual(resolveManualStudentLink("محمد سالم",roster,1),{studentId:1,source:"manual",name:"محمد سالم"});
 assert.throws(()=>resolveManualStudentLink("اسم غير موجود",roster),/STUDENT_REQUIRES_MANUAL_LINK/);
});
test("subjects use an exact unique catalogue alias; unresolved aliases require manual selection",()=>{
 assert.equal(resolveManualSubjectLink("عربي",subjects).id,"s1");
 assert.deepEqual(resolveManualSubjectLink("المادة",subjects,"s2"),{id:"s2",source:"manual",name:"الرياضيات"});
 assert.throws(()=>resolveManualSubjectLink("غير معروف",subjects),/SUBJECT_REQUIRES_MANUAL_LINK/);
});
test("roster order is Arabic and stable by student ID for duplicate names",()=>{
 const sorted=sortManualStudents(roster);assert.equal(sorted[0].student_name,"أحمد");
 assert.deepEqual(sorted.slice(1).map(student=>student.id),[1,2]);
});
test("manual entry UI wires both lanes, mapping controls and protected server actions",async()=>{
 const html=await readFile(new URL("../academic-performance/academic-performance.html",import.meta.url),"utf8");
 const moduleText=await readFile(new URL("../academic-performance/component-manual-entry.mjs",import.meta.url),"utf8");
 const edge=await readFile(new URL("../supabase/functions/academic-performance/index.ts",import.meta.url),"utf8");
 const edgeArchive=await readFile(new URL("../supabase/functions/academic-performance/component-archive.mjs",import.meta.url),"utf8");
 assert.match(html,/data-manual-kind="continuous"/);assert.match(html,/data-manual-kind="final"/);
 assert.match(html,/componentManualClass/);assert.match(html,/componentManualSubject/);
 assert.match(html,/componentManualTeacher/);assert.match(html,/componentManualAddRow/);
 assert.match(moduleText,/component_manual_context/);assert.match(moduleText,/component_manual_save/);
 assert.match(moduleText,/resolveManualStudentLink/);assert.match(moduleText,/studentSelect.value=""/);assert.match(moduleText,/academic:subjects-updated/);assert.match(edge,/component_manual_context/);
 assert.match(edge,/component_manual_save/);assert.match(edge,/import \{ validateComponent \} from "\.\/component-archive\.mjs"/);
 assert.doesNotMatch(edge,/await import\("\.\/component-archive\.mjs"\)/);
 assert.match(edgeArchive,/export function validateComponent/);
});
