import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const html=fs.readFileSync(new URL("../index.html",import.meta.url),"utf8");
const adapterSource=fs.readFileSync(new URL("../admin-report-center-adapters.js",import.meta.url),"utf8");
function loadRegistry(){const context={window:{}};vm.runInNewContext(adapterSource,context);return context.window.AdminReportCenterAdapters;}

test("the independent registry contains all seven live school report adapters",()=>{
 const registry=loadRegistry();
 assert.deepEqual(Array.from(registry.keys),["absence","behavior","late","morning","reserve","sa","teachers"]);
 const rows=registry.list(()=>true);
 assert.equal(rows.length,7);
 assert.equal(new Set(rows.map(row=>row.key)).size,7);
 assert.ok(rows.every(row=>row.readOnly===true));
 assert.ok(rows.every(row=>row.source?.module&&row.source?.reader&&row.source?.authority));
 assert.ok(rows.every(row=>row.permission?.key&&row.handler));
});
test("each adapter resolves its original permission independently",()=>{
 const registry=loadRegistry();
 const rows=registry.list(permission=>permission.key==="reportStudentAffairs");
 assert.equal(rows.filter(row=>row.allowed).length,1);
 assert.equal(rows.find(row=>row.allowed).key,"sa");
 const teacherRows=registry.list(permission=>permission.type==="tab"&&permission.key==="teachers");
 assert.equal(teacherRows.find(row=>row.allowed).key,"teachers");
});
test("adapter execution delegates only to the selected original-section handler",async()=>{
 const registry=loadRegistry();let called="";
 const result=await registry.execute("reserve",{from:"2026-11-01",to:"2026-11-28"},{reserve:async context=>{called=context.from+"|"+context.to;return "loaded";},absence:async()=>{throw new Error("wrong handler");}});
 assert.equal(called,"2026-11-01|2026-11-28");assert.equal(result,"loaded");
});
test("unknown reports and missing adapters fail closed",async()=>{
 const registry=loadRegistry();
 await assert.rejects(registry.execute("unknown",{},{}),/غير معروف/);
 await assert.rejects(registry.execute("absence",{},{ }),/محوّل التقرير غير محمّل/);
});
test("the report center uses the detachable registry for catalog and dispatch",()=>{
 assert.match(html,/<script src="\.\/admin-report-center-adapters\.js\?v=20261128-independent-1"><\/script>/);
 const cs=html.indexOf("function reportCatalog()"),ce=html.indexOf("\nfunction reportsView()",cs);
 assert.ok(cs>=0&&ce>cs);assert.match(html.slice(cs,ce),/registry\.list/);
 const as=html.indexOf("async function reportAction(k,from,to)"),ae=html.indexOf("\nfunction statsView()",as);
 assert.ok(as>=0&&ae>as);assert.match(html.slice(as,ae),/registry\.execute/);
});
test("the adapter module is metadata and dispatch only; it performs no school-data writes",()=>{
 assert.doesNotMatch(adapterSource,/\.insert\s*\(|\.update\s*\(|\.delete\s*\(|fetch\s*\(/);
});

test("all seven source handlers are registered and the original fallback remains available",()=>{
 const start=html.indexOf("async function reportAction(k,from,to)");
 const end=html.indexOf("\nfunction statsView()",start);
 assert.ok(start>=0&&end>start);
 const source=html.slice(start,end);
 for(const key of ["absence","behavior","late","morning","reserve","sa","teachers"]) assert.ok(source.includes(key+":async function"),"Missing report handler: "+key);
 assert.match(source,/else if\(typeof handlers\[k\]==='function'\)await handlers\[k\]\(\)/);
 const catalogStart=html.indexOf("function reportCatalog()");
 const catalogEnd=html.indexOf("\nfunction reportsView()",catalogStart);
 assert.match(html.slice(catalogStart,catalogEnd),/return \[/);
});

test("every report preserves the original section PDF or print view instead of using a replacement template",()=>{
 const registry=loadRegistry();
 const expected={
  absence:"printHorizontalReport",
  behavior:"printHorizontalBehaviorReport",
  late:"printLateFollowupReport",
  morning:"printMorningAssemblyLatenessReport",
  reserve:"printSubstitutionDistributionReport",
  sa:"repPrint",
  teachers:"printTeachersActivityPDF"
 };
 for(const [key,renderer] of Object.entries(expected)){
  const item=registry.get(key);
  assert.ok(item, "Missing report adapter: "+key);
  assert.ok(item.pdfRenderer.includes(renderer), "Wrong PDF renderer for "+key);
 }
 const start=html.indexOf("async function reportAction(k,from,to)");
 const end=html.indexOf("\nfunction statsView()",start);
 assert.ok(start>=0&&end>start);
 const source=html.slice(start,end);
 for(const renderer of ["printHorizontalReport()","printHorizontalBehaviorReport()","printLateFollowupReport()","printMorningAssemblyLatenessReport()","printSubstitutionDistributionReport()","studentAffairsReportsView(from,to)","teacherComplianceReportsView(from,to)"]){
  assert.ok(source.includes(renderer), "Center must call the original report output: "+renderer);
 }
});

test("Student Affairs and teacher-compliance PDF actions are the original section renderers",()=>{
 const saStart=html.indexOf("async function repPrint()");
 const saEnd=html.indexOf("\nconst REPORT_PERMISSION_KEYS",saStart);
 assert.ok(saStart>=0&&saEnd>saStart,"Student Affairs original PDF renderer must exist");
 assert.ok(html.includes('onclick="repPrint()"'),"Student Affairs panel must retain its original PDF button");
 const compliance=fs.readFileSync(new URL("../teacher-attendance-compliance.js",import.meta.url),"utf8");
 assert.ok(compliance.includes("window.printTeachersActivityPDF = printReport"),"Compliance module must expose its original PDF renderer");
 assert.ok(compliance.includes("function printReport()"),"Compliance PDF renderer must use its original print implementation");
 assert.ok(html.includes('onclick="printTeachersActivityPDF()"'),"Teacher activity panel must retain its original PDF button");
 const registry=loadRegistry();
 assert.equal(registry.get("sa").pdfRenderer,"repPrint (original Student Affairs verified PDF renderer)");
 assert.equal(registry.get("teachers").pdfRenderer,"window.printTeachersActivityPDF (original compliance PDF renderer)");
});


test("administrative teacher compliance mounts an isolated clone and never moves the dashboard panel",()=>{
 const start=html.indexOf("async function teacherComplianceReportsView(from,to)");
 const end=html.indexOf("\nasync function studentAffairsReportsView",start);
 assert.ok(start>=0&&end>start);
 const source=html.slice(start,end);
 assert.match(source,/sourcePanel\.cloneNode\(true\)/);
 assert.match(source,/mountTeachersActivityCompliance\(isolatedPanel,from,to\)/);
 assert.doesNotMatch(source,/appendChild\(panel\)/);
 assert.doesNotMatch(source,/teacherActivityHome/);
 const module=fs.readFileSync(new URL("../teacher-attendance-compliance.js",import.meta.url),"utf8");
 assert.match(module,/window\.mountTeachersActivityCompliance/);
 assert.match(module,/window\.unmountTeachersActivityCompliance/);
 assert.match(module,/let reportRoot = document/);
});

test("teacher compliance uses fresh server attendance sessions rather than the local attendance cache",()=>{
 const module=fs.readFileSync(new URL("../teacher-attendance-compliance.js",import.meta.url),"utf8");
 const backend=fs.readFileSync(new URL("../supabase/functions/timetable-management/index.ts",import.meta.url),"utf8");
 assert.match(module,/Array\.isArray\(data\.attendance\)/);
 assert.match(module,/session\.teacherName/);
 assert.doesNotMatch(module,/Object\.entries\(db\?\.attendance/);
 const action=backend.slice(backend.indexOf('if (body.action === "timetable_activity_report_data")'),backend.indexOf('if (body.action === "timetable_teacher_weekly_get")'));
 assert.match(action,/db\.from\("attendance"\)/);
 assert.match(action,/\.gte\("date_str", dateFrom\)/);
 assert.match(action,/\.lte\("date_str", dateTo\)/);
 assert.match(action,/attendance:\s*\(rawAttendance\s*\|\|\s*\[\]\)/);
});
