import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const complianceModule = fs.readFileSync(new URL("../teacher-attendance-compliance.js", import.meta.url), "utf8");
const backend = fs.readFileSync(new URL("../supabase/functions/timetable-management/index.ts", import.meta.url), "utf8");
const start = html.indexOf("function reportDateRangeDays(");
const exportBoundary = html.indexOf("\n// Expose the validator", start);
const end = exportBoundary > start ? exportBoundary : html.indexOf("\nfunction reportCatalog()", start);
assert.ok(start >= 0 && end > start, "report date range helper must exist");
assert.ok(html.includes("window.reportDateRangeDays=reportDateRangeDays"), "date-range helper must be exposed to report functions in other script scopes");
const helperSource = html.slice(start, end).trim();
const reportDateRangeDays = vm.runInNewContext("(" + helperSource + ")");

test("report date range includes both endpoints", () => {
  assert.deepEqual(Array.from(reportDateRangeDays("2026-11-20", "2026-11-26")), [
    "2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23",
    "2026-11-24", "2026-11-25", "2026-11-26",
  ]);
});

test("report date range accepts the maximum safe inclusive span", () => {
  const dates = reportDateRangeDays("2026-01-01", "2027-01-05");
  assert.equal(dates.length, 370);
  assert.equal(dates[0], "2026-01-01");
  assert.equal(dates.at(-1), "2027-01-05");
});

test("report date range rejects spans that would previously be silently truncated", () => {
  assert.throws(
    () => reportDateRangeDays("2026-01-01", "2027-01-06"),
    /370/,
  );
});

test("report date range rejects invalid and reversed dates", () => {
  assert.throws(() => reportDateRangeDays("not-a-date", "2026-11-26"), /غير صحيحة/);
  assert.throws(() => reportDateRangeDays("2026-11-27", "2026-11-26"), /غير صحيحة/);
});

test("report action preserves the validation message for the user", () => {
  assert.match(html, /catch\s*\(e\)\s*\{\s*delete window\.__arcReportRange;\s*window\.__arcReportHostPrefix=\x27\x27;\s*if\(msg\)msg\.textContent=e\.message/);
});


test("morning assembly report filters events to the exact selected date window and recalculates thresholds", () => {
  const helperStart = html.indexOf("function filterMorningAssemblyReportRowsByDate(");
  const helperEnd = html.indexOf("\nwindow.filterMorningAssemblyReportRowsByDate", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "morning report date filter helper must exist");
  const helper = vm.runInNewContext("(" + html.slice(helperStart, helperEnd).trim() + ")");
  const rows = helper([{
    name: "طالب تجريبي", className: "9/1", count: 5, absenceDays: 1,
    events: [
      { late_date: "2026-11-19" },
      { late_date: "2026-11-20" },
      { late_date: "2026-11-21" },
      { late_date: "2026-11-26" },
      { late_date: "2026-11-27" },
    ],
  }], "2026-11-20", "2026-11-26");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].count, 3);
  assert.equal(rows[0].absenceDays, 0);
  assert.equal(rows[0].remaining, 3);
  assert.deepEqual(Array.from(rows[0].events, event => event.late_date), [
    "2026-11-20", "2026-11-21", "2026-11-26",
  ]);
});

test("administrative report actions validate every date range and constrain morning reports to one academic year", () => {
  const actionStart = html.indexOf("async function reportAction(k,from,to)");
  const actionEnd = html.indexOf("\nfunction statsView()", actionStart);
  assert.ok(actionStart >= 0 && actionEnd > actionStart, "report action dispatcher must exist");
  const source = html.slice(actionStart, actionEnd);
  assert.match(source, /reportDateRangeDays\(from,to\)/);
  assert.match(source, /academicYearForDate\(from\)!==academicYearForDate\(to\)/);
  assert.match(source, /filterMorningAssemblyReportRowsByDate\(morningAssemblyReportRows,from,to\)/);
});


test("teacher activity report counts normalized multi-type behavior records", () => {
  const start = html.indexOf("function getTeachersActivityRows(");
  const end = html.indexOf("\nfunction renderTeachersActivity(", start);
  assert.ok(start >= 0 && end > start, "teacher activity data adapter must exist");
  const source = html.slice(start, end);
  const context = {
    db: {
      teachers: [{ name: "معلم الاختبار" }],
      customUsers: [],
      attendance: { "2026-11-20_9/1_p1": { teacher: "معلم الاختبار", records: { طالب: "absent" } } },
      behaviors: { "2026-11-20_9/1_p2": { teacher: "معلم الاختبار", records: {
        طالب: { types: ["talking", "homework"], note: "" },
        طالب2: { type: "normal" },
      } } },
    },
    normalizeBehaviorRecord(record) {
      const raw = Array.isArray(record?.types) ? record.types : [record?.type];
      return { types: raw.map(String).filter(value => value && value !== "normal") };
    },
  };
  const fn = vm.runInNewContext("(" + source + ")", context);
  const rows = fn("2026-11-20", "2026-11-20");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].absences, 1);
  assert.equal(rows[0].behaviors, 1);
  assert.equal(rows[0].total, 2);
});


test("administrative records center mounts the timetable-backed compliance report instead of printing stale local totals", () => {
  assert.ok(html.includes("async function teacherComplianceReportsView(from,to)"));
  assert.ok(html.includes("await window.loadTeachersActivityCompliance(from,to,{hostPrefix:'arc'})"));
  assert.ok(html.includes("await teacherComplianceReportsView(from,to)"));
  assert.ok(html.includes("dashboardTeachersActivity"));
  assert.ok(complianceModule.includes("timetable_activity_report_data"));
  assert.ok(complianceModule.includes("reportRequest.admin_records_center = true"));
  assert.ok(complianceModule.includes("async function loadReport(fromOverride, toOverride, options)"));
});


test("administrative compliance report owns its markup and does not move the dashboard report panel", () => {
  const start = html.indexOf("async function teacherComplianceReportsView(from,to)");
  const end = html.indexOf("\nasync function studentAffairsReportsView(from,to)", start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  assert.match(source, /arcTeachersActivityTableBody/);
  assert.match(source, /hostPrefix:'arc'/);
  assert.doesNotMatch(source, /dashboardTeachersActivity|appendChild\(panel\)|teacherActivityHome/);
});

test("timetable report endpoint retrieves saved attendance rows inside the requested date range", () => {
  const start = backend.indexOf('if (body.action === "timetable_activity_report_data")');
  const end = backend.indexOf('if (body.action === "timetable_teacher_weekly_get")', start);
  assert.ok(start >= 0 && end > start);
  const source = backend.slice(start, end);
  assert.match(source, /db\.from\("attendance"\)/);
  assert.match(source, /select\("record_key,date_str,class_name,period,teacher_name"\)/);
  assert.match(source, /\.gte\("date_str", dateFrom\)\.lte\("date_str", dateTo\)/);
  assert.match(source, /attendance:\s*\(attendanceRows\s*\|\|\s*\[\]\)\.map/);
});


test("absence and behavior reports render into administrative-owned hosts while retaining original PDF renderers", () => {
  assert.match(html, /function adminReportHostElement\(id\)/);
  for (const id of ["reportDatePicker","reportClassFilter","reportClassesContainer","behaviorReportDatePicker","behaviorReportClassFilter","behaviorReportClassesContainer"]) {
    assert.ok(html.includes("adminReportHostElement('" + id + "')"), "Missing isolated host mapping for " + id);
  }
  const actionStart = html.indexOf("async function reportAction(k,from,to)");
  const actionEnd = html.indexOf("\nfunction statsView()", actionStart);
  const action = html.slice(actionStart, actionEnd);
  assert.match(action, /arcReportClassesContainer/);
  assert.match(action, /arcBehaviorReportClassesContainer/);
  assert.match(action, /await refreshComprehensiveAbsenceReport\(\{force:true\}\)/);
  assert.match(action, /onclick="printHorizontalReport\(\)"/);
  assert.doesNotMatch(action, /renderReportsSection\(\);printHorizontalReport\(\)/);
  assert.match(action, /renderBehaviorReportsSection\(\);printHorizontalBehaviorReport\(\)/);
  assert.match(action, /window\.__arcReportHostPrefix=''/);
});



test("comprehensive absence report counts saved sessions across the selected range and prints only on an explicit click", () => {
  const renderStart = html.indexOf("function renderReportsSection()");
  const renderEnd = html.indexOf("\nfunction printHorizontalReport()", renderStart);
  assert.ok(renderStart >= 0 && renderEnd > renderStart);
  const render = html.slice(renderStart, renderEnd);
  assert.match(render, /getAttendanceReportDates\(from,td,classes\)/);
  assert.match(render, /recordedPeriods/);
  assert.match(render, /dates\.length/);
  assert.match(render, /getAttendanceReportRecord\(date,cn,p\)/);
  assert.match(html, /async function loadComprehensiveAbsenceReportData\(from,to,options\)/);
  const printStart = html.indexOf("function printHorizontalReport()");
  const printEnd = html.indexOf("\nfunction exportAttendanceExcel()", printStart);
  assert.ok(printStart >= 0 && printEnd > printStart);
  const printer = html.slice(printStart, printEnd);
  assert.match(printer, /arcReportFromDate/);
  assert.ok(printer.includes("getAttendanceReportDates(range.from||endDate,range.to||endDate,classes)"));
  assert.match(printer, /انتظر اكتمال تحميل سجلات الغياب قبل الطباعة/);
  assert.match(printer, /لا توجد سجلات رصد محفوظة ضمن الفترة/);
  assert.match(printer, /new DOMParser\(\)/);
  assert.match(printer, /adminAbsenceReportPrintRoot/);
  assert.match(printer, /window\.print\(\)/);
  assert.doesNotMatch(printer, /window\.open\(/);
  const actionStart = html.indexOf("async function reportAction(k,from,to)");
  const actionEnd = html.indexOf("\nfunction statsView()", actionStart);
  const action = html.slice(actionStart, actionEnd);
  assert.match(action, /onclick="printHorizontalReport\(\)"/);
  assert.doesNotMatch(action, /renderReportsSection\(\);printHorizontalReport\(\)/);
  assert.match(html, /function close\(\)\{if\(!modal\)return;delete window\.__arcReportRange;window\.__arcReportHostPrefix=\x27\x27;/);
  assert.match(html, /function hub\(\)\{if\(!allowed\(\)\)return close\(\);pulseView\(\);pulseRefreshOnOpen\(\);\}/);
});

test("legacy general reports permission preserves the comprehensive absence report only", () => {
  const policyStart = html.indexOf("function hasGranularReportPermissions(permissions)");
  const policyEnd = html.indexOf("\nfunction refreshReportPanelsVisibility()", policyStart);
  assert.ok(policyStart >= 0 && policyEnd > policyStart, "report permission policy must exist");
  const policySource = html.slice(policyStart, policyEnd);
  const policy = vm.runInNewContext(`(function () {
    const REPORT_PERMISSION_KEYS = ["reportMorningAssemblyLateness","reportStudentAffairs","reportComprehensiveAbsence","reportClassLatenessFollowup","reportSubstitutionDistribution"];
    const activeUser = null;
    function isAdminRecordsCenterScopedAccess(user) { return user?.recordsCenter === true; }
    function canBypassDashboard(user) { return user?.bypass === true; }
    function isGeneralAdminUser() { return false; }
    function isAdminAuthorized() { return false; }
    ${policySource}
    return { canAccessReport, canAccessAnyReport };
  })()`);

  const can = (key, permissions, extra = {}) => policy.canAccessReport(key, { permissions, ...extra });
  const legacy = { reports: true };
  assert.equal(can("reportComprehensiveAbsence", legacy), true);
  assert.equal(policy.canAccessAnyReport({ permissions: legacy }), true);
  for (const key of ["reportMorningAssemblyLateness","reportStudentAffairs","reportClassLatenessFollowup","reportSubstitutionDistribution"]) {
    assert.equal(can(key, legacy), false, key + " must not be granted by the legacy broad permission");
  }
  assert.equal(can("reportComprehensiveAbsence", { reports: true, reportComprehensiveAbsence: false }), false);
  assert.equal(can("reportComprehensiveAbsence", { reports: true, reportStudentAffairs: true }), false);
  assert.equal(can("reportComprehensiveAbsence", { reports: true, reportStudentAffairs: false }), false);
  assert.equal(can("reportComprehensiveAbsence", { reports: false }), false);
  assert.equal(can("reportComprehensiveAbsence", { reportComprehensiveAbsence: true }), true);
  assert.equal(can("reportStudentAffairs", { reportStudentAffairs: true }), true);
  assert.equal(can("reportComprehensiveAbsence", {}, { recordsCenter: true }), true);
  assert.equal(can("reportComprehensiveAbsence", {}, { bypass: true }), true);
});

const attendanceReportModule = fs.readFileSync(new URL("../admin-comprehensive-absence-report-data.js", import.meta.url), "utf8");
function loadAttendanceReportData(XMLHttpRequestImpl) {
  const context = { window: { XMLHttpRequest: XMLHttpRequestImpl }, URL, XMLHttpRequest: XMLHttpRequestImpl };
  vm.runInNewContext(attendanceReportModule, context);
  return context.window.AdminAttendanceReportData;
}
test("comprehensive absence report reads only authorized saved attendance rows through the date-bounded gateway", async () => {
  const requests=[];
  const reader=loadAttendanceReportData();
  const row={record_key:"2026-11-20_9/1_p1",date_str:"2026-11-20",class_name:"9/1",teacher_name:"معلم",period:1,records:{طالب:"absent"}};
  const result=await reader.fetchRange({from:"2026-11-20",to:"2026-11-26",pageSize:1,requestPage:async body=>{
    requests.push({...body});
    return requests.length===1?{rows:[row],next_offset:1}:{rows:[],next_offset:null};
  }});
  assert.equal(result.rows.length,1);assert.equal(result.pages,2);
  assert.deepEqual(requests,[0,1].map(offset=>({action:"app_data_gateway_read",table:"attendance",admin_records_center:true,from_date:"2026-11-20",to_date:"2026-11-26",offset,limit:1})));
});
test("range reader rejects partial, duplicate and out-of-range pages; empty cloud result remains empty",async()=>{
  const reader=loadAttendanceReportData(),from="2026-11-20",to="2026-11-26";
  const row={record_key:"synthetic",date_str:from,class_name:"9/1"};
  const read=async responses=>reader.fetchRange({from,to,pageSize:1,requestPage:async()=>responses.shift()});
  assert.equal((await read([{rows:[],next_offset:null}])).rows.length,0);
  await assert.rejects(()=>read([{rows:[row],next_offset:null}]),/غير مكتمل/);
  await assert.rejects(()=>read([{rows:[row],next_offset:1},{rows:[row],next_offset:2}]),/مكرر/);
  await assert.rejects(()=>read([{rows:[{...row,date_str:"2026-11-19"}],next_offset:null}]),/خارج الفترة/);
});

test("comprehensive absence report index merges unsynced dirty records and excludes rows outside the range", () => {
  const reader=loadAttendanceReportData();
  const index=reader.buildIndex([{record_key:"2026-11-20_9/1_p1",date_str:"2026-11-20",class_name:"9/1",teacher_name:"Cloud",period:1,records:{طالب:"present"}}],
    [{record_key:"2026-11-20_9/1_p1",date_str:"2026-11-20",class_name:"9/1",teacher_name:"Local",period:1,records:{طالب:"absent"}},
     {record_key:"2026-11-19_9/1_p1",date_str:"2026-11-19",class_name:"9/1",teacher_name:"Old",period:1,records:{}}],
    "2026-11-20","2026-11-26");
  assert.equal(index["2026-11-20_9/1_p1"].teacher,"Local");
  assert.equal(index["2026-11-20_9/1_p1"].records["طالب"],"absent");
  assert.equal(index["2026-11-19_9/1_p1"],undefined);
});

test("comprehensive absence report normalizes legacy record keys to the renderer's date/class/period key", () => {
  const reader=loadAttendanceReportData();
  const index=reader.buildIndex([{
    record_key:"legacy-or-external-key",
    date_str:"2026-11-20",
    class_name:"9/1",
    teacher_name:"معلم",
    period:"1",
    records:{طالب:"absent"}
  }], [], "2026-11-20", "2026-11-20");
  assert.equal(index["2026-11-20_9/1_p1"]?.teacher, "معلم");
  assert.equal(index["legacy-or-external-key"], undefined);
});

test("administrative report never resurrects a missing cloud record or exposes a prior user's index", () => {
  const start=html.indexOf("function getAttendanceReportRecord(");
  const end=html.indexOf("\nfunction getAttendanceReportDates(",start);
  assert.ok(start>=0&&end>start);
  const source=html.slice(start,end),user={name:"Synthetic Admin"};
  const context={
    activeUser:user,
    window:{__arcReportHostPrefix:"arc",__arcAttendanceReportOwner:user,__arcAttendanceReportIndex:{}},
    db:{attendance:{"2026-11-20_9/1_p1":{teacher:"Loaded snapshot",records:{طالب:"absent"}}}}
  };
  vm.runInNewContext(source,context);
  assert.equal(context.getAttendanceReportRecord("2026-11-20","9/1",1),null);
  context.window.__arcAttendanceReportIndex["2026-11-20_9/1_p1"]={teacher:"Cloud"};
  assert.equal(context.getAttendanceReportRecord("2026-11-20","9/1",1).teacher,"Cloud");
  context.activeUser={name:"Other Synthetic Admin"};
  assert.equal(context.getAttendanceReportRecord("2026-11-20","9/1",1),null);
  context.window.__arcReportHostPrefix="";
  assert.equal(context.getAttendanceReportRecord("2026-11-20","9/1",1).teacher,"Loaded snapshot");
});
function rangeLoaderFixture({request,online=true,localOnly=false}={}){
  const reader=loadAttendanceReportData(),user={name:"Synthetic Admin"},key="2026-11-20_9/1_p1";
  const ctx={window:{AdminAttendanceReportData:reader},activeUser:user,appAuthSession:{token:"synthetic"},
    readAppAuthToken:()=>null,isAdminRecordsCenterScopedAccess:u=>u===ctx.activeUser,canAccessReport:()=>true,
    localOnlySession:localOnly,navigator:{onLine:online},db:{attendance:{[key]:{teacher:"Local",className:"9/1",period:1,records:{student:"absent"}}}},
    dirtySets:{attendance:new Set()},parseAttendanceKey:()=>({date:"2026-11-20",className:"9/1",period:1}),
    appAuthRequest:async(body,token)=>{assert.equal(token,"synthetic");return request(body);}
  };
  const start=html.indexOf("let arcAttendanceReportPending="),end=html.indexOf("async function refreshComprehensiveAbsenceReport",start);
  vm.runInNewContext(html.slice(start,end),ctx);
  return {ctx,key,run:()=>ctx.loadComprehensiveAbsenceReportData("2026-11-20","2026-11-26",{})};
}
test("online empty and denied report responses never fall back to stale local records",async()=>{
  const empty=rangeLoaderFixture({request:()=>({rows:[],next_offset:null})});
  const r=await empty.run();assert.equal(r.meta.source,"cloud");assert.equal(Object.keys(r.index).length,0);
  const denied=rangeLoaderFixture({request:()=>{throw Object.assign(new Error("denied"),{status:403});}});
  await assert.rejects(denied.run,/denied/);
});
test("only simultaneous identical range requests share a read; subsequent reads revalidate",async()=>{
  let calls=0,resolve;
  const f=rangeLoaderFixture({request:()=>{calls++;return new Promise(r=>{resolve=r;});}});
  const a=f.run(),b=f.run();assert.equal(calls,1);resolve({rows:[],next_offset:null});await Promise.all([a,b]);
  const c=f.run();assert.equal(calls,2);resolve({rows:[],next_offset:null});await c;
});
test("offline local report remains usable and explicitly separate from authoritative cloud",async()=>{
  const f=rangeLoaderFixture({online:false,request:()=>{throw new Error("must not request");}});
  const r=await f.run();assert.equal(r.meta.source,"local-cache");assert.equal(r.index[f.key].teacher,"Local");
});
test("a dirty record created during the range read is included without resurrecting other cached rows",async()=>{
  let resolve;const f=rangeLoaderFixture({request:()=>new Promise(r=>{resolve=r;})});
  const p=f.run();f.ctx.dirtySets.attendance.add(f.key);
  resolve({rows:[],next_offset:null});const result=await p;
  assert.equal(result.meta.localDirtyRows,1);assert.equal(result.index[f.key].teacher,"Local");
});
test("identity changes during a range read prevent adopting the response",async()=>{
  let resolve;const f=rangeLoaderFixture({request:()=>new Promise(r=>{resolve=r;})});
  const p=f.run();f.ctx.activeUser={name:"Other Synthetic Admin"};resolve({rows:[],next_offset:null});await assert.rejects(p,/تغيرت جلسة التقرير/);
});

test("report host element resolves dashboard IDs and isolated administrative report IDs", () => {
  const start = html.indexOf("function adminReportHostElement(id)");
  const end = html.indexOf("function getAttendanceReportRecord", start + "function adminReportHostElement(id)".length);
  assert.ok(start >= 0 && end > start, "report host element helper must exist");
  const helperSource = html.slice(start, end);
  const elements = new Map([
    ["reportDatePicker", { id: "reportDatePicker" }],
    ["reportClassFilter", { id: "reportClassFilter" }],
    ["reportClassesContainer", { id: "reportClassesContainer" }],
    ["arcReportDatePicker", { id: "arcReportDatePicker" }],
    ["arcReportClassFilter", { id: "arcReportClassFilter" }],
    ["arcReportClassesContainer", { id: "arcReportClassesContainer" }],
  ]);
  const context = {
    window: { __arcReportHostPrefix: "" },
    document: { getElementById(id) { return elements.get(id) || null; } },
  };
  vm.runInNewContext(helperSource, context);

  for (const id of ["reportDatePicker", "reportClassFilter", "reportClassesContainer"]) {
    assert.strictEqual(context.adminReportHostElement(id), elements.get(id), id + " must resolve in the regular dashboard");
  }

  context.window.__arcReportHostPrefix = "arc";
  for (const id of ["reportDatePicker", "reportClassFilter", "reportClassesContainer"]) {
    const prefixedId = "arc" + id.charAt(0).toUpperCase() + id.slice(1);
    assert.strictEqual(context.adminReportHostElement(id), elements.get(prefixedId), prefixedId + " must resolve in the administrative report center");
  }
});

test("comprehensive absence report class filter uses the exact requested labels and ordered section ranges", () => {
  const orderStart = html.indexOf("function getSchoolClassOrderParts(value)");
  const sorterEnd = html.indexOf("\nfunction sortClassesList(classesArray)", orderStart);
  const start = html.indexOf("const COMPREHENSIVE_REPORT_GRADE_LABELS");
  const end = html.indexOf("function adminReportHostElement(id)", start);
  assert.ok(orderStart >= 0 && sorterEnd > orderStart && start > sorterEnd && end > start, "comprehensive class filter helpers must exist");
  const helperSource = html.slice(orderStart, sorterEnd) + html.slice(start, end);
  const context = {
    db: { classes: ["12/7", "9/3", "10/2", "9/1", "11/1", "9/2", "12/1", "10/1", "غير مصنف", "9/1", "9/4", "9/5", "9/6", "9/7", "10/7", "10/6", "11/7"] },
    escapeHtml(value) { return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); },
  };
  vm.runInNewContext(helperSource, context);

  assert.deepEqual(Array.from(context.getComprehensiveAbsenceReportClasses("all")), [
    "9/1", "9/2", "9/3", "9/4", "9/5", "9/6", "9/7",
    "10/1", "10/2", "10/6", "10/7", "11/1", "11/7", "12/1", "12/7", "غير مصنف",
  ]);
  assert.deepEqual(Array.from(context.getComprehensiveAbsenceReportClasses("grade:9")), ["9/1", "9/2", "9/3", "9/4", "9/5", "9/6"]);
  assert.deepEqual(Array.from(context.getComprehensiveAbsenceReportClasses("grade:10")), ["10/1", "10/2", "10/6", "10/7"]);
  assert.deepEqual(Array.from(context.getComprehensiveAbsenceReportClasses("grade:11")), ["11/1", "11/7"]);
  assert.deepEqual(Array.from(context.getComprehensiveAbsenceReportClasses("grade:12")), ["12/1", "12/7"]);
  assert.deepEqual(Array.from(context.getComprehensiveAbsenceReportClasses("9/2")), ["9/2"]);
  assert.deepEqual(Array.from(context.getComprehensiveAbsenceReportClasses("9/7")), []);
  assert.deepEqual(Array.from(context.getComprehensiveAbsenceReportClasses("9/99")), []);
  assert.deepEqual(Array.from(context.getComprehensiveAbsenceReportClasses("grade:8")), []);

  context.db.classes = ["7/12", "1/9", "2/10", "2/9", "1/12", "1/11", "1/10"];
  assert.deepEqual(Array.from(context.getComprehensiveAbsenceReportClasses("all")), [
    "1/9", "2/9", "1/10", "2/10", "1/11", "1/12", "7/12",
  ], "legacy section/grade keys must produce the same visible grade/section order");
  context.db.classes = ["12/7", "9/3", "10/2", "9/1", "11/1", "9/2", "12/1", "10/1", "غير مصنف", "9/1", "9/4", "9/5", "9/6", "9/7", "10/7", "10/6", "11/7"];

  const options = context.buildComprehensiveAbsenceReportClassOptions();
  const optionPairs = Array.from(options.matchAll(/<option value="([^"]+)">([^<]*)<\/option>/g), match => [match[1], match[2]]);
  assert.deepEqual(optionPairs.slice(0, 5), [
    ["all", "جميع الصفوف"],
    ["grade:9", "التواسع"],
    ["grade:10", "العواشر"],
    ["grade:11", "الحادي عشر"],
    ["grade:12", "الثاني عشر"],
  ]);
  assert.deepEqual(optionPairs.slice(5), [
    ["9/1", "9/1"], ["9/2", "9/2"], ["9/3", "9/3"], ["9/4", "9/4"], ["9/5", "9/5"], ["9/6", "9/6"],
    ["10/1", "10/1"], ["10/2", "10/2"], ["10/6", "10/6"], ["10/7", "10/7"],
    ["11/1", "11/1"], ["11/7", "11/7"], ["12/1", "12/1"], ["12/7", "12/7"],
  ]);
  assert.ok(!options.includes("جميع شعب الصف") && !options.includes("التجميع حسب الصف") && !options.includes("الشعب الفردية") && !options.includes("صف 9/"));
  assert.equal(options.split('value="9/1"').length - 1, 1, "duplicate live classes must not duplicate options");
});
test("shared class sorting handles both stored section/grade and rendered grade/section formats", () => {
  const start = html.indexOf("function getSchoolClassOrderParts(value)");
  const end = html.indexOf("\nconst SA_ATTENDANCE_STATUS", start);
  assert.ok(start >= 0 && end > start, "shared class-order helper must exist");
  const context = {};
  vm.runInNewContext(html.slice(start, end), context);
  assert.deepEqual(Array.from(context.sortClassesList([
    "12/7", "9/3", "10/2", "9/1", "11/1", "9/2", "12/1", "10/1",
  ])), ["9/1", "9/2", "9/3", "10/1", "10/2", "11/1", "12/1", "12/7"]);
  assert.deepEqual(Array.from(context.sortClassesList([
    "7/12", "3/9", "2/10", "1/9", "1/11", "2/9", "1/12", "1/10",
  ])), ["1/9", "2/9", "3/9", "1/10", "2/10", "1/11", "1/12", "7/12"]);
  assert.deepEqual(Array.from(context.sortClassesList([
    "۱۲/۷", "۹/۲", "۱۰/۱", "۹/۱",
  ])), ["۹/۱", "۹/۲", "۱۰/۱", "۱۲/۷"]);
});

test("PDF class-based reports apply numeric class order without changing their print templates", () => {
  const lateStart = html.indexOf("function printLateFollowupReport()");
  const lateEnd = html.indexOf("\nfunction initSubstitutionDistributionReport()", lateStart);
  const morningStart = html.indexOf("function printMorningAssemblyLatenessReport()");
  const morningEnd = html.indexOf("\nfunction renderBehaviorClassesGrid()", morningStart);
  const behaviorStart = html.indexOf("function printHorizontalBehaviorReport()");
  const behaviorEnd = html.indexOf("\nasync function openAdminModal()", behaviorStart);
  assert.ok(lateStart >= 0 && lateEnd > lateStart);
  assert.ok(morningStart >= 0 && morningEnd > morningStart);
  assert.ok(behaviorStart >= 0 && behaviorEnd > behaviorStart);
  assert.match(html.slice(lateStart, lateEnd), /const classOrder=new Map\(sortClassesList/);
  assert.match(html.slice(morningStart, morningEnd), /const orderedRows=filtered\.slice\(\)\.sort/);
  assert.match(html.slice(morningStart, morningEnd), /classOrder\.get\(a\.className\)/);
  assert.match(html.slice(behaviorStart, behaviorEnd), /sortClassesList\(cf==='all'\?db\.classes:\[cf\]\)/);
});

test("comprehensive absence preview, PDF and Excel share the selected class scope", () => {
  const renderStart = html.indexOf("function renderReportsSection()");
  const renderEnd = html.indexOf("\nfunction printHorizontalReport()", renderStart);
  const render = html.slice(renderStart, renderEnd);
  const printStart = html.indexOf("function printHorizontalReport()");
  const printEnd = html.indexOf("\nfunction exportAttendanceExcel()", printStart);
  const printer = html.slice(printStart, printEnd);
  const excelStart = html.indexOf("function exportAttendanceExcel()");
  const excelEnd = html.indexOf("\nfunction populateReportClassSelect()", excelStart);
  const excel = html.slice(excelStart, excelEnd);
  assert.ok(render.includes("getComprehensiveAbsenceReportClasses(cf)"));
  assert.ok(printer.includes("getComprehensiveAbsenceReportClasses(cf)"));
  assert.ok(excel.includes("getComprehensiveAbsenceReportClasses("));
  assert.ok(html.includes("var options=buildComprehensiveAbsenceReportClassOptions()"), "administrative report center must show the same grade and class choices");
});


test("teacher compliance PDF print scopes classify teachers and provide matching Arabic document names", () => {
  const helperStart = complianceModule.indexOf("const COMPLIANCE_PRINT_SCOPES");
  const helperEnd = complianceModule.indexOf("  function printReport(options)", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "compliance print scope helpers must exist");
  const helperSource = complianceModule.slice(helperStart, helperEnd);
  const helpers = vm.runInNewContext("(function(){ " + helperSource + "; return { getComplianceRowStatus, getCompliancePrintSelection }; })()");
  const sampleRows = [
    { name: "معلم رصد تام", total: 3, complete: ["أ", "ب", "ج"], pending: [], percentage: 100 },
    { name: "معلم رصد جزئي", total: 3, complete: ["أ"], pending: ["ب", "ج"], percentage: 33.3 },
    { name: "معلم لم يرصد", total: 2, complete: [], pending: ["أ", "ب"], percentage: 0 },
  ];
  assert.deepEqual(sampleRows.map(row => helpers.getComplianceRowStatus(row)), ["full", "partial", "zero"]);
  const all = helpers.getCompliancePrintSelection(sampleRows, "all");
  assert.equal(all.title, "تقرير الالتزام العام برصد الغياب");
  assert.equal(all.fileName, "تقرير الالتزام العام برصد الغياب");
  assert.deepEqual(Array.from(all.rows, row => row.name), ["معلم رصد تام", "معلم رصد جزئي", "معلم لم يرصد"]);
  const full = helpers.getCompliancePrintSelection(sampleRows, "full");
  assert.equal(full.title, "المعلمون الملتزمون بتسجيل الغياب");
  assert.equal(full.fileName, "المعلمون الملتزمون بتسجيل الغياب");
  assert.deepEqual(Array.from(full.rows, row => row.name), ["معلم رصد تام"]);
  const partial = helpers.getCompliancePrintSelection(sampleRows, "partial");
  assert.equal(partial.title, "المعلمون ذوو الرصد الجزئي للغياب");
  assert.equal(partial.fileName, "المعلمون ذوو الرصد الجزئي للغياب");
  assert.deepEqual(Array.from(partial.rows, row => row.name), ["معلم رصد جزئي"]);
  const zero = helpers.getCompliancePrintSelection(sampleRows, "zero");
  assert.equal(zero.title, "المعلمون الذين لم يرصدوا الغياب");
  assert.equal(zero.fileName, "المعلمون الذين لم يرصدوا الغياب");
  assert.deepEqual(Array.from(zero.rows, row => row.name), ["معلم لم يرصد"]);
  assert.equal(helpers.getCompliancePrintSelection(sampleRows, "unknown").scope, "all");
});

test("administrative compliance print selector passes the chosen scope and names the PDF accordingly", () => {
  const start = html.indexOf("async function teacherComplianceReportsView(from,to)");
  const end = html.indexOf("\nasync function studentAffairsReportsView(from,to)", start);
  assert.ok(start >= 0 && end > start);
  const source = html.slice(start, end);
  for (const [value,label] of [["all","الالتزام العام"],["full","رصد تام"],["partial","رصد جزئي"],["zero","لم يرصد"]]) {
    assert.ok(source.includes('<option value="' + value + '">' + label + '</option>'));
  }
  assert.ok(source.includes('id="arcTeachersActivityPrintScope"'));
  assert.ok(source.includes('scope:document.getElementById(&quot;arcTeachersActivityPrintScope&quot;).value'));
  assert.ok(complianceModule.includes("getCompliancePrintSelection(sourceReport.rows, options?.scope)"));
  assert.ok(complianceModule.includes("<title>' + esc(selection.fileName) + '</title>"));
  assert.ok(complianceModule.includes("<h1>' + esc(selection.title) + '</h1>"));
  assert.ok(complianceModule.includes("totalLessons: selection.rows.reduce"));
});

test("administrative teacher-compliance report defaults to today while keeping editable from/to dates", () => {
  const start = html.indexOf("async function teacherComplianceReportsView(from,to)");
  const end = html.indexOf("\nasync function studentAffairsReportsView", start);
  assert.ok(start >= 0 && end > start, "administrative compliance report view must exist");
  const source = html.slice(start, end);
  assert.match(source, /var today=getOmanLocalDate\(\);from=today;to=today;/);
  assert.ok(source.includes("id=\"arcTeachersActivityFrom\" type=\"date\" value=\"'+from+'\""));
  assert.ok(source.includes("id=\"arcTeachersActivityTo\" type=\"date\" value=\"'+to+'\""));
  assert.match(source, /color-scheme:light/);
  assert.match(source, /text-slate-900/);
});

test("teacher-compliance PDF uses a visible in-app preview and synchronous print action instead of a delayed popup", () => {
  const start = complianceModule.indexOf("function printReport(options)");
  const end = complianceModule.indexOf("\n  window.setTeachersActivityMode", start);
  assert.ok(start >= 0 && end > start, "compliance print handler must exist");
  const source = complianceModule.slice(start, end);
  assert.equal(source.includes("window.open("), false, "popup blockers must not silently discard the print request");
  assert.ok(source.includes('document.createElement("iframe")'));
  assert.ok(source.includes("teachersActivityPdfPreview"));
  assert.ok(source.includes("w.print()"), "print must be invoked directly from the button click");
  assert.ok(source.includes("afterprint"));
  assert.ok(source.includes("closeTeachersActivityPdfPreview"));
  assert.ok(source.includes("طباعة / حفظ PDF"));
});

test("teacher-compliance report displays high-contrast dates in day/month/year format", () => {
  const start = complianceModule.indexOf("function formatComplianceDate(value)");
  const end = complianceModule.indexOf("  const DAYS", start);
  assert.ok(start >= 0 && end > start, "date formatting helper must exist");
  const source = complianceModule.slice(start, end);
  const helpers = vm.runInNewContext("(function(){ " + source + "; return {formatComplianceDate,formatCompliancePeriod}; })()");
  assert.equal(helpers.formatComplianceDate("2026-11-29"), "29/11/2026");
  assert.equal(helpers.formatCompliancePeriod("2026-11-20","2026-11-29"), "20/11/2026 إلى 29/11/2026");
  assert.ok(complianceModule.includes(".period-date{"));
  assert.ok(complianceModule.includes("color:#102f49!important"));
  assert.ok(complianceModule.includes(".period{") && complianceModule.includes("background:#eaf2f8"));
});


test("administrative teacher-compliance report opens its own date window directly without the intermediate report date dialog", () => {
  const start = html.indexOf("function openReportDateDialog(key)");
  const end = html.indexOf("\nfunction setReportDateShortcut", start);
  assert.ok(start >= 0 && end > start, "report date dialog dispatcher must exist");
  const source = html.slice(start, end);
  assert.ok(source.includes("if(key==='teachers'){var today=getOmanLocalDate();reportAction(key,today,today);return;}"));
  assert.ok(source.includes("var report=reportCatalog().find"), "other reports must retain their date dialog");
  assert.ok(html.includes("async function teacherComplianceReportsView(from,to)"), "direct route must keep the existing report view with editable dates");
});

test("teacher compliance quick date presets use inclusive Oman-local dates and select today first", () => {
  const helperStart = complianceModule.indexOf("function shiftComplianceIsoDate(");
  const helperEnd = complianceModule.indexOf("  const DAYS =", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "quick date range helpers must exist");
  const helperSource = complianceModule.slice(helperStart, helperEnd);
  const helpers = vm.runInNewContext("(function(){ " + helperSource + "; return { shiftComplianceIsoDate, getComplianceQuickRange }; })()");

  const today = helpers.getComplianceQuickRange("today", "2026-11-29");
  assert.equal(today.from, "2026-11-29");
  assert.equal(today.to, "2026-11-29");

  const lastSevenDays = helpers.getComplianceQuickRange("last7", "2026-11-29");
  assert.equal(lastSevenDays.from, "2026-11-23");
  assert.equal(lastSevenDays.to, "2026-11-29");

  const currentMonth = helpers.getComplianceQuickRange("month", "2026-11-29");
  assert.equal(currentMonth.from, "2026-11-01");
  assert.equal(currentMonth.to, "2026-11-29");

  const yearBoundary = helpers.getComplianceQuickRange("last7", "2027-01-03");
  assert.equal(yearBoundary.from, "2026-12-28");
  assert.equal(yearBoundary.to, "2027-01-03");

  const leapBoundary = helpers.getComplianceQuickRange("last7", "2024-03-01");
  assert.equal(leapBoundary.from, "2024-02-24");
  assert.equal(leapBoundary.to, "2024-03-01");
  assert.equal(helpers.getComplianceQuickRange("unknown", "2026-11-29"), null);
});

test("teacher compliance report injects three visible quick-range buttons in the requested order and loads the selected range", () => {
  assert.ok(complianceModule.includes("installComplianceQuickRangeControls();"), "quick buttons must install even when report styles already exist");
  const start = complianceModule.indexOf("function installComplianceQuickRangeControls()");
  const end = complianceModule.indexOf("function installComplianceModernUI()", start);
  assert.ok(start >= 0 && end > start, "quick date controls installer must exist");
  const source = complianceModule.slice(start, end);
  const todayIndex = source.indexOf('{ key: "today", label: "اليوم" }');
  const sevenDaysIndex = source.indexOf('{ key: "last7", label: "آخر 7 أيام" }');
  const monthIndex = source.indexOf('{ key: "month", label: "الشهر الحالي" }');
  assert.ok(todayIndex >= 0 && todayIndex < sevenDaysIndex && sevenDaysIndex < monthIndex, "Today must be the first quick choice");
  assert.ok(source.includes('button.classList.toggle("is-active", active)'));
  assert.ok(source.includes('button.setAttribute("aria-pressed", active ? "true" : "false")'));
  assert.ok(source.includes("from.value = range.from"));
  assert.ok(source.includes("to.value = range.to"));
  assert.ok(source.includes("loadReport(range.from, range.to, { hostPrefix })"));
  assert.ok(source.includes("dateGrid.parentNode.insertBefore(group, dateGrid)"), "quick choices must appear above the date fields");
  const loadStart = complianceModule.indexOf("async function loadReport(");
  const loadEnd = complianceModule.indexOf("const COMPLIANCE_PRINT_SCOPES", loadStart);
  assert.ok(loadStart >= 0 && loadEnd > loadStart);
  assert.ok(complianceModule.slice(loadStart, loadEnd).includes("installComplianceQuickRangeControls()"), "quick choices must be visible before the initial report fetch");
  assert.ok(source.includes("tac-quick-range-btn.is-active"));
});


test("shared reserve and matrix print CSS rules are not duplicated within their active stylesheets", () => {
  const styles = [];
  let cursor = 0;
  while (true) {
    const opening = html.indexOf("<style", cursor);
    if (opening < 0) break;
    const contentStart = html.indexOf(">", opening) + 1;
    const closing = html.indexOf("</style>", contentStart);
    if (contentStart <= 0 || closing < 0) break;
    styles.push(html.slice(contentStart, closing));
    cursor = closing + 8;
  }
  const substitutions = styles.find(style => style.includes(".dark #substitutionView .subx-rules-grid p") && style.includes("subxShimmer"));
  const matrix = styles.find(style => style.includes(".matrix-table thead") && style.includes(".matrix-day-line"));
  assert.ok(substitutions, "reserve stylesheet must remain present");
  assert.ok(matrix, "matrix print stylesheet must remain present");
  const count = (source, rule) => source.split(rule).length - 1;
  assert.equal(count(substitutions, ".dark #substitutionView .subx-rules-grid p{color:#cbd5e1}"), 1);
  assert.equal(count(substitutions, "#substitutionView .subx-rules-grid{grid-template-columns:repeat(2,minmax(0,1fr))}"), 2,
    "the 900px and 640px responsive rules must both remain");
  assert.equal(count(matrix, ".matrix-table thead{display:table-header-group!important}"), 1);
  assert.equal(count(matrix, ".matrix-table tr{break-inside:avoid!important;page-break-inside:avoid!important}"), 1);
  assert.equal(count(matrix, ".class-sheet,.matrix-table{break-inside:auto!important;page-break-inside:auto!important}"), 1);
});

test("static feature stylesheets keep only the final copy of identical cascade rules", () => {
  const styleById = id => {
    const opening = html.indexOf('<style id="' + id + '"');
    assert.ok(opening >= 0, "missing stylesheet " + id);
    const contentStart = html.indexOf(">", opening) + 1;
    const closing = html.indexOf("</style>", contentStart);
    assert.ok(closing > contentStart, "unclosed stylesheet " + id);
    return html.slice(contentStart, closing);
  };
  const count = (source, rule) => source.split(rule).length - 1;
  const a4 = styleById("sa-notice-a4-exact-layout");
  const natural = styleById("sa-notice-natural-height-layout");
  const morningVibrant = styleById("morning-assembly-vibrant-glass-theme");
  const morningCalm = styleById("calm-glass-report-and-assembly-overrides-20261127");
  const reserveBase = styleById("substitution-cinematic-ui");
  const reserveRedesign = styleById("substitution-redesign-v2");

  for (const rule of [
    "#saNoticePrintRoot{overflow-x:auto!important}",
    "#saNoticePrintRoot{width:100%!important;overflow:visible!important}",
  ]) {
    assert.equal(count(a4, rule), 0, "the earlier A4 style must not duplicate " + rule);
    assert.equal(count(natural, rule), 1, "the later notice style must retain " + rule);
  }
  assert.equal(a4.includes("#saNoticePrintRoot .sa-notice-page:last-child{"), false);
  assert.equal(natural.includes("#saNoticePrintRoot .sa-notice-page:last-child{"), true);
  assert.equal(count(morningVibrant, "#morningAssemblyLatenessView .tier-black td{color:#fff!important}"), 0);
  assert.equal(count(morningCalm, "#morningAssemblyLatenessView .tier-black td{color:#fff!important}"), 1);
  const reducedMotionBlock = "@media(prefers-reduced-motion:reduce){#substitutionView *,#substitutionView *:before,#substitutionView *:after{animation:none!important;transition:none!important}}";
  assert.equal(count(reserveBase, reducedMotionBlock), 0);
  assert.equal(count(reserveRedesign, reducedMotionBlock), 1);
});

function complianceRuntime() {
  const dates = { today:"2026-12-29", earlier:"2026-12-28" };
  const nodes = new Map(), calls = [];
  const node = (id, extra={}) => {
    const value = { id, value:"", innerHTML:"", textContent:"", disabled:false,
      classList:{remove(){},toggle(){},contains(){return false;}}, setAttribute(){},
      closest(){return null;}, ...extra };
    nodes.set(id,value); return value;
  };
  for(const prefix of ["","arc"]) {
    const id = name => prefix ? prefix+name[0].toUpperCase()+name.slice(1) : name;
    for(const name of ["teachersActivityFrom","teachersActivityTo","teachersActivityTableBody","teachersActivitySummary","teachersActivityStatus","teachersActivityPrintBtn","teachersActivityReportHeader","teachersActivityKpis","teachersActivityFullCount","teachersActivityPartialCount","teachersActivityZeroCount","teachersActivityHeaderPeriod"]) node(id(name));
  }
  node("teacherComplianceModernStyles");node("teacherComplianceModernStylesArc");
  let hidden=false, scoped=false, closed=0;
  node("dashboardTeachersActivity",{closest:selector=>selector===".hidden"&&hidden?{}:null});
  const ctx={window:{},document:{getElementById:id=>nodes.get(id)||null,addEventListener(){},createElement(){throw Error("unexpected markup creation in fixture");}},
    activeUser:{type:"admin",name:"Synthetic A"},appAuthSession:{token:"a"},readAppAuthToken:()=>ctx.appAuthSession?.token||"",
    getOmanLocalDate:()=>dates.today,isAdminRecordsCenterScopedAccess:()=>scoped,
    appAuthRequest:(request,token)=>new Promise((resolve,reject)=>calls.push({request,token,resolve,reject})),
  };
  ctx.window.closeTeachersActivityPdfPreview=()=>closed++;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL("../teacher-attendance-compliance-data.js",import.meta.url),"utf8"),ctx);
  vm.runInContext(complianceModule,ctx);
  const makeData=(name,day,weekday)=>({version:{id:"v"},versions:[{id:"v",activatedDate:"2026-12-01"}],
    teachers:[name],cells:[{versionId:"v",teacherName:name,weekday,period:1,status:"teaching",classSections:["9/1"]}],
    assignments:[],attendance:[{date_str:day,class_name:"9/1",period:1,teacher_name:name}]});
  return {ctx,nodes,calls,dates,makeData,setHidden:v=>hidden=v,setScoped:v=>scoped=v,closed:()=>closed,
    flush:()=>new Promise(r=>setImmediate(r))};
}
test("hidden dashboard makes no compliance request; identical overlapping refreshes make one, later refresh reads fresh data",async()=>{
  const f=complianceRuntime(),w=f.ctx.window;
  f.setHidden(true);await w.renderTeachersActivity();await f.flush();assert.equal(f.calls.length,0);
  f.setHidden(false);const first=w.renderTeachersActivity(),second=w.renderTeachersActivity();await f.flush();
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].request.dateFrom,f.dates.today);
  f.calls[0].resolve(f.makeData("Synthetic First",f.dates.today,"الثلاثاء"));await Promise.all([first,second]);
  assert.match(f.nodes.get("teachersActivityTableBody").innerHTML,/Synthetic First/);
  const fresh=w.loadTeachersActivityCompliance();await f.flush();assert.equal(f.calls.length,2);
  f.calls[1].resolve(f.makeData("Synthetic Second",f.dates.today,"الثلاثاء"));await fresh;
  assert.match(f.nodes.get("teachersActivityTableBody").innerHTML,/Synthetic Second/);
});
test("dashboard and records-center reports render in their own host even when requests resolve out of order",async()=>{
  const f=complianceRuntime(),w=f.ctx.window;
  const dashboard=w.renderTeachersActivity(),arc=w.loadTeachersActivityCompliance(f.dates.earlier,f.dates.earlier,{hostPrefix:"arc"});
  await f.flush();assert.equal(f.calls.length,2);
  f.calls[1].resolve(f.makeData("Synthetic Arc",f.dates.earlier,"الاثنين"));await arc;
  f.calls[0].resolve(f.makeData("Synthetic Dashboard",f.dates.today,"الثلاثاء"));await dashboard;
  assert.match(f.nodes.get("arcTeachersActivityTableBody").innerHTML,/Synthetic Arc/);
  assert.doesNotMatch(f.nodes.get("arcTeachersActivityTableBody").innerHTML,/Synthetic Dashboard/);
  assert.match(f.nodes.get("teachersActivityTableBody").innerHTML,/Synthetic Dashboard/);
  assert.match(f.nodes.get("arcTeachersActivityHeaderPeriod").textContent,/28\/12\/2026/);
  assert.match(f.nodes.get("teachersActivityHeaderPeriod").textContent,/29\/12\/2026/);
  const refresh=w.renderTeachersActivity();await f.flush();assert.equal(f.calls[2].request.dateFrom,f.dates.today);
  f.calls[2].resolve(f.makeData("Synthetic Dashboard",f.dates.today,"الثلاثاء"));await refresh;
});
test("records-center grant is not reused for dashboard; scoped response cannot render after modal grant closes",async()=>{
  const f=complianceRuntime(),w=f.ctx.window;f.setScoped(true);
  const dashboard=w.renderTeachersActivity(),arc=w.loadTeachersActivityCompliance(f.dates.today,f.dates.today,{hostPrefix:"arc"});
  await f.flush();assert.equal(f.calls.length,2);assert.equal(f.calls[0].request.admin_records_center,undefined);assert.equal(f.calls[1].request.admin_records_center,true);
  f.setScoped(false);f.calls[1].resolve(f.makeData("Synthetic Scoped",f.dates.today,"الثلاثاء"));await arc;
  assert.doesNotMatch(f.nodes.get("arcTeachersActivityTableBody").innerHTML,/Synthetic Scoped/);
  assert.equal(f.nodes.get("arcTeachersActivityPrintBtn").disabled,true);
  f.calls[0].resolve(f.makeData("Synthetic Dashboard",f.dates.today,"الثلاثاء"));await dashboard;
  assert.match(f.nodes.get("teachersActivityTableBody").innerHTML,/Synthetic Dashboard/);
});
test("logout and a new token discard old report responses and prohibit printing a report from the previous login",async()=>{
  const f=complianceRuntime(),w=f.ctx.window;const prior=w.renderTeachersActivity();await f.flush();
  w.invalidateTeacherAttendanceCompliance();assert.equal(f.closed(),1);
  f.ctx.activeUser={type:"admin",name:"Synthetic B"};f.ctx.appAuthSession={token:"b"};
  const next=w.renderTeachersActivity();await f.flush();assert.equal(f.calls.length,2);assert.equal(f.calls[1].token,"b");
  f.calls[0].resolve(f.makeData("Synthetic Old",f.dates.today,"الثلاثاء"));await prior;
  assert.doesNotMatch(f.nodes.get("teachersActivityTableBody").innerHTML,/Synthetic Old/);
  f.calls[1].resolve(f.makeData("Synthetic New",f.dates.today,"الثلاثاء"));await next;
  assert.match(f.nodes.get("teachersActivityTableBody").innerHTML,/Synthetic New/);
  f.ctx.appAuthSession={token:"c"};w.printTeachersActivityPDF();
  assert.match(f.nodes.get("teachersActivityStatus").textContent,/لا توجد بيانات جاهزة للطباعة/);
});
test("failed shared report requests are removed, so explicit retry still contacts the server",async()=>{
  const f=complianceRuntime(),w=f.ctx.window;
  const a=w.renderTeachersActivity(),b=w.renderTeachersActivity();await f.flush();assert.equal(f.calls.length,1);
  f.calls[0].reject(Error("synthetic offline"));await Promise.all([a,b]);
  assert.match(f.nodes.get("teachersActivityStatus").textContent,/synthetic offline/);
  const retry=w.renderTeachersActivity();await f.flush();assert.equal(f.calls.length,2);
  f.calls[1].resolve(f.makeData("Synthetic Retry",f.dates.today,"الثلاثاء"));await retry;
  assert.match(f.nodes.get("teachersActivityTableBody").innerHTML,/Synthetic Retry/);
});
