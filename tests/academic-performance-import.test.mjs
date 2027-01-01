import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source=readFileSync(new URL("../academic-performance/academic-import-core.js",import.meta.url),"utf8");
const sandbox={};
runInNewContext(source,sandbox);
const core=sandbox.AcademicImportCore;

test("academic drilldown heading escapes its ampersand as valid HTML text",()=>{
  const html=readFileSync(new URL("../academic-performance/academic-performance.html",import.meta.url),"utf8");
  assert.match(html,/SUBJECT &amp; CLASS DRILLDOWN/);
  assert.doesNotMatch(html,/SUBJECT & CLASS DRILLDOWN/);
});

test("Arabic normalization removes diacritics and tatweel but preserves hamza differences",()=>{
  assert.equal(core.normalizeStudentName("  مُحَمَّد   بنــ سالم "),"محمد بن سالم");
  assert.notEqual(core.normalizeStudentName("أحمد سالم"),core.normalizeStudentName("احمد سالم"));
});

test("current enrolment labels remain included when the school roster status is explicit",()=>{
  assert.equal(core.classifyStudentStatus("منتظم"),"included");
  assert.equal(core.classifyStudentStatus("باقٍ"),"included");
  assert.equal(core.classifyStudentStatus("مستمر"),"included");
});

test("Arabic and Persian digits, decimal separators and percent values parse safely",()=>{
  assert.equal(core.parseNumericValue("١٨٫٥"),18.5);
  assert.equal(core.parseNumericValue("۷۵"),75);
  assert.equal(core.parseNumericValue("85%"),85);
  assert.equal(core.parseNumericValue("غائب"),null);
  assert.equal(core.parseNumericValue(""),null);
});

test("detailed student result format is detected after title rows",()=>{
  const rows=[
    ["سلطنة عمان",null,null],
    ["كشف نتائج الصف العاشر",null,null],
    ["م","اسم الطالب","المجموع","التقدير","حالة القيد","الجنسية","الرقم التسلسلي"],
    [1,"أحمد سالم",87,"ب","منتظم","عماني","0001"],
    [2,"خالد ناصر",92,"أ","منقول","عماني","0002"]
  ];
  const result=core.extractRecords(rows,"نتائج");
  assert.equal(result.ok,true);
  assert.equal(result.header.rowIndex,2);
  assert.equal(result.header.columns.studentName,1);
  assert.equal(result.records.length,2);
  assert.equal(result.records[0].score,87);
  assert.equal(result.records[0].gradeLabel,"ب");
  assert.equal(result.records[0].resultStatus,"included");
  assert.equal(result.records[1].resultStatus,"transferred");
  assert.equal(result.records[0].serial,"0001");
  assert.equal(result.records[0].nationality,"عماني");
});

test("header metadata tie-break selects the fuller row without guessing a score column",()=>{
  const result=core.extractRecords([
    ["تقرير النتائج"],
    ["اسم الطالب","التقدير"],
    ["اسم الطالب","التقدير","حالة القيد","الرقم التسلسلي","الجنسية"]
  ],"Sheet1");
  assert.equal(result.ok,false);
  assert.match(result.error,/عمود الدرجة أو المجموع/);
  assert.equal(result.header.rowIndex,2);
  assert.equal(result.header.columns.serial,3);
  assert.equal(result.header.columns.nationality,4);
});

test("maximum score column is captured without forcing it to exist",()=>{
  const rows=[
    ["اسم الطالب","الدرجة","النهاية العظمى"],
    ["أحمد سالم","٤٥٫٥","50"]
  ];
  const result=core.extractRecords(rows,"Sheet1");
  assert.equal(result.ok,true);
  assert.equal(result.records[0].score,45.5);
  assert.equal(result.records[0].maxScore,50);
});

test("an aggregated summary without individual student names is not accepted as a student import",()=>{
  const rows=[
    ["المادة","عدد الطلبة","أ","ب","ج","د","هـ"],
    ["اللغة الإنجليزية",201,22,28,75,71,5]
  ];
  const result=core.extractRecords(rows,"التقرير التجميعي");
  assert.equal(result.ok,false);
  assert.match(result.error,/اسم الطالب/);
});

test("student ID headers are never mistaken for the full student name",()=>{
  const result=core.extractRecords([
    ["رقم الطالب","المجموع"],
    ["12345",80]
  ],"Sheet1");
  assert.equal(result.ok,false);
  assert.match(result.error,/اسم الطالب/);
});

test("multiple plausible total-score columns require review instead of guessing",()=>{
  const result=core.extractRecords([
    ["اسم الطالب","المجموع","المجموع النهائي"],
    ["أحمد سالم",80,90]
  ],"Sheet1");
  assert.equal(result.ok,false);
  assert.match(result.error,/أكثر من عمود محتمل/);
  assert.ok(result.ambiguousFields.score.length>=2);
});

test("absent, transferred, exempt, withdrawn and unknown statuses never become failed marks",()=>{
  assert.equal(core.classifyStudentStatus("غائب"),"absent");
  assert.equal(core.classifyStudentStatus("منقول"),"transferred");
  assert.equal(core.classifyStudentStatus("معفى"),"exempt");
  assert.equal(core.classifyStudentStatus("منسحب"),"withdrawn");
  assert.equal(core.classifyStudentStatus("محروم"),"unknown");
  assert.equal(core.classifyStudentStatus(""),"included");
  const stats=core.calculateStatistics([
    {score:90,maxScore:100,status:"",resultStatus:"included",originalName:"طالب 1",gradeLabel:"أ"},
    {score:null,status:"",resultStatus:"included",originalName:"طالب 2"},
    {score:0,status:"غائب",resultStatus:"absent",originalName:"طالب 3"},
    {score:20,status:"منقول",resultStatus:"transferred",originalName:"طالب 4"},
    {score:15,status:"محروم",resultStatus:"unknown",originalName:"طالب 5"}
  ],{passMark:50});
  assert.equal(stats.includedCount,1);
  assert.equal(stats.missingScoreCount,1);
  assert.equal(stats.excludedCount,3);
  assert.equal(stats.average,90);
  assert.equal(stats.passed,1);
  assert.equal(stats.failed,0);
});

test("student matching auto-links a globally unique full name after class promotion",()=>{
  const roster=[{id:10,student_name:"أحمد سالم",class_name:"1/10"}];
  const result=core.matchStudentByFullName("أحمد سالم","1/9",roster);
  assert.equal(result.status,"matched");
  assert.equal(result.studentId,10);
  assert.equal(result.reason,"unique_full_name");
});

test("duplicate full names use the exact class as a discriminator and otherwise stay ambiguous",()=>{
  const roster=[
    {id:10,student_name:"محمد سالم",class_name:"1/9"},
    {id:11,student_name:"محمد سالم",class_name:"2/9"},
    {id:12,student_name:"خالد ناصر",class_name:"1/9"},
    {id:13,student_name:"خالد ناصر",class_name:"1/9"}
  ];
  const withinClass=core.matchStudentByFullName("محمد سالم","1/9",roster);
  assert.equal(withinClass.status,"matched");
  assert.equal(withinClass.studentId,10);
  const duplicate=core.matchStudentByFullName("خالد ناصر","1/9",roster);
  assert.equal(duplicate.status,"ambiguous");
  assert.equal(duplicate.studentId,null);
  assert.equal(duplicate.candidates.length,2);
});

test("subject inference flags multiple hits and proposes filename-derived fallbacks only",()=>{
  const catalogue=[
    {id:"en",name:"اللغة الإنجليزية",aliases:["إنجليزي"]},
    {id:"ar",name:"اللغة العربية",aliases:["عربي"]}
  ];
  assert.equal(core.suggestSubject("كشف إنجليزي.xlsx","",catalogue).subject.id,"en");
  assert.equal(core.suggestSubject("إنجليزي عربي.xlsx","",catalogue).status,"ambiguous");
  assert.equal(core.suggestSubject("كشف 1-9 الفصل الأول.xlsx","",[]).status,"suggestion");
});

test("duplicate full names remain separate source rows and are reported",()=>{
  const result=core.extractRecords([
    ["اسم الطالب","المجموع"],
    ["أحمد سالم",70],
    ["أحمد سالم",80]
  ],"Sheet1");
  assert.equal(result.records.length,2);
  assert.equal(result.duplicateRows.length,1);
  assert.deepEqual(
    Array.from(result.duplicateRows, item=>[item.firstSourceRow,item.duplicateSourceRow]),
    [[2,3]]
  );
});
