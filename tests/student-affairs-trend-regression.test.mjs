import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync("index.html", "utf8");
const helperMatch = html.match(/function saFilterSupervisionTrendRows\(rows\)\{[^\n]*\}/);
assert.ok(helperMatch, "weekend filtering helper must exist");
const filterRows = vm.runInNewContext("(" + helperMatch[0] + ")");
test("supervision trends exclude Friday and Saturday but retain Sunday-Thursday", () => {
  const input = [
    { date: "2026-11-22" },
    { date: "2026-11-23" },
    { date: "2026-11-26" },
    { date: "2026-11-27" },
    { date: "2026-11-28" },
    { date: "not-a-date" },
  ];
  assert.deepEqual(Array.from(filterRows(input), row => row.date), [
    "2026-11-22", "2026-11-23", "2026-11-26"
  ]);
});
test("chaos chart and legend use a distinct amber color", () => {
  assert.match(html, /\["الفوضى","chaos","#a16207"\]/);
  assert.match(html, /style="background:#a16207"><\/i>الفوضى/);
});
function competitionFixture({ancestorHidden=false, online=true, authorized=true, visibility="visible", initialized=true}={}){
  const calls={settings:0,loads:0,timers:[]}, events={};
  const state={ancestorHidden,online,authorized,visibility,hidden:false};
  const panel={dataset: initialized?{initialized:"true"}:{},
    closest:selector=>{assert.equal(selector,".hidden");return state.hidden||state.ancestorHidden?panel:null;},
    classList:{toggle:(name,value)=>{assert.equal(name,"hidden");state.hidden=value;}}};
  const context={
    document:{getElementById:id=>id==="saCompetitionPanel"?panel:null,
      get visibilityState(){return state.visibility;},addEventListener:(name,fn)=>events[name]=fn},
    window:{addEventListener:(name,fn)=>events[name]=fn},
    navigator:{get onLine(){return state.online;}},
    saCanViewCompetition:()=>state.authorized,
    saCompetitionLoadSettings:async()=>{calls.settings++;},
    saSetCompetitionPeriod:async period=>{assert.equal(period,"weekly");calls.loads++;},
    saLoadCompetition:async()=>{calls.loads++;},
    getOmanLocalDate:()=>"2026-12-31",omanNowParts:()=>({minutes:13*60+51}),
    getTrustedDate:()=>new Date("2026-12-31T09:51:00Z"),
    setTimeout:(fn,delay)=>{calls.timers.push({fn,delay});return calls.timers.length;},
    clearTimeout:()=>{}
  };
  const start=html.indexOf("function saCompetitionPanelIsVisible(){");
  const end=html.indexOf("function saNormalizeCompetitionResponse",start);
  assert.ok(start>=0&&end>start);
  vm.createContext(context);vm.runInContext(html.slice(start,end),context);
  return {context,state,calls,events,panel};
}
test("record saves refresh only a visible authorized online competition panel",()=>{
  const visible=competitionFixture();visible.context.saRefreshCompetitionAfterRecordSave();
  assert.equal(visible.calls.loads,1);
  for(const options of [{ancestorHidden:true},{online:false},{authorized:false},{visibility:"hidden"}]){
    const f=competitionFixture(options);f.context.saRefreshCompetitionAfterRecordSave();
    assert.equal(f.calls.loads,0,JSON.stringify(options));
  }
  // Attendance success/failure and unchanged-save integration is exercised in attendance-save-budget.
  assert.match(html.slice(html.indexOf("async function saveBehaviorSession()"),html.indexOf("function filterStudentList")),/if \(success\) \{[\s\S]*saRefreshCompetitionAfterRecordSave\(\);/);
});
test("hidden landing page does not load competition; indicators entry initializes once",async()=>{
  const f=competitionFixture({ancestorHidden:true,initialized:false});
  await f.context.saSetupCompetitionPanel();
  assert.equal(f.calls.settings,0);assert.equal(f.calls.loads,0);
  f.state.ancestorHidden=false;
  assert.match(html,/document\.dispatchEvent\(new Event\("sa:indicators-open"\)\)/);
  f.events["sa:indicators-open"]();f.events["sa:indicators-open"]();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.calls.settings,1);assert.equal(f.calls.loads,1);
  assert.equal(f.panel.dataset.initialized,"true");
});
test("visible competition refreshes on return without polling or duplicate focus requests",()=>{
  const f=competitionFixture();
  f.events.visibilitychange();f.events.focus();f.events.online();
  assert.equal(f.calls.loads,1);
  f.state.ancestorHidden=true;f.events.focus();
  assert.equal(f.calls.loads,1);
  assert.doesNotMatch(html,/setInterval\([^\n]*saLoadCompetition/);
});
test("competition cutoff schedules Thursday 13:56 Oman and rechecks visibility at execution",()=>{
  const f=competitionFixture();f.context.saScheduleCompetitionCutoffRefresh();
  assert.equal(f.calls.timers.length,1);assert.equal(f.calls.timers[0].delay,5*60*1000);
  f.calls.timers[0].fn();assert.equal(f.calls.loads,1);
  for(const change of [{ancestorHidden:true},{online:false},{authorized:false},{visibility:"hidden"}]){
    const v=competitionFixture();v.context.saScheduleCompetitionCutoffRefresh();
    Object.assign(v.state,change);v.calls.timers[0].fn();assert.equal(v.calls.loads,0);
    v.context.saScheduleCompetitionCutoffRefresh();assert.equal(v.calls.timers.length,1);
  }
  assert.match(html,/targetMinutes=14\*60\+6/);
  assert.match(html,/saScheduleCompetitionCutoffRefresh\(\);/);
  assert.doesNotMatch(html,/setInterval\([^\n]*saLoadCompetition/);
});

test("competition API complete snapshots are normalized to the UI approved contract", () => {
  const helperStart = html.indexOf("function saNormalizeCompetitionResponse(data){");
  const helperEnd = html.indexOf("async function saLoadCompetition(){", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "competition response normalizer must exist before the loader");
  const normalize = vm.runInNewContext("(" + html.slice(helperStart, helperEnd).trim() + ")");
  const complete = { status: "complete", period: "weekly", teams: [{ teamId: "synthetic", rank: 1 }] };
  assert.equal(normalize(complete).status, "approved");
  assert.equal(normalize(complete).teams.length, 1);
  assert.equal(normalize({ status: "complete", teams: [] }).status, "complete", "empty snapshots must not be promoted to approved");
  assert.equal(normalize({ status: "no_completed_weeks", teams: [] }).status, "no_completed_weeks");
  assert.ok(html.includes('const response=await saRequest(request);' + String.fromCharCode(10) + '    const data=saNormalizeCompetitionResponse(response);'));
});


function getElementById(source,id){
  const openPattern = new RegExp('<([A-Za-z][\\w:-]*)\\b(?=[^>]*\\bid="' + id + '")[^>]*>',"i");
  const open = openPattern.exec(source);
  assert.ok(open, "missing element #" + id);
  const tag = open[1].toLowerCase();
  const token = new RegExp('<\\/?' + tag + '\\b[^>]*>',"gi");
  token.lastIndex = open.index;
  let depth = 0, match;
  while((match = token.exec(source))){
    if(/^<\//.test(match[0])) depth--;
    else if(!/\/>$/.test(match[0])) depth++;
    if(depth === 0) return source.slice(open.index, token.lastIndex);
  }
  assert.fail("unclosed element #" + id);
}

test("four main sections are presentation-only and retain the original report controls",()=>{
  const content = getElementById(html,"saContent");
  const nav = getElementById(content,"saMainNav");
  assert.equal((nav.match(/class="sa-nav-card/g)||[]).length,4);
  for(const sec of ["1","2","3","4"]) assert.ok(nav.includes('data-sec="' + sec + '"'));
  const first = getElementById(content,"saSec1");
  for(const id of ["saAttendanceTab","saBehaviorTab","saDatePreset","saFrom","saTo","saReportClass","saReportClassPicker","saStatusFilterWrap","saStatusCheckboxesContainer","saSummary","saResults"]) assert.ok(first.includes('id="' + id + '"'), "#" + id + " remains in reports");
  assert.ok(first.includes("saSetDomain('attendance')"));
  assert.ok(first.includes("saSetDomain('behavior')"));
  const second = getElementById(content,"saSec2");
  for(const id of ["saSupervisionPanel","saSupervisionTeamBtn","saSupervisionTeacherWrap","saSupervisionStatus","saSupervisionTrendChart","saSupervisionBehaviorChart","saCompetitionPanel","saCompetitionStatus","saCompetitionPodium","saCompetitionOtherRanksSection","saCompetitionOtherRanksList"]) assert.ok(second.includes('id="' + id + '"'), "#" + id + " remains in indicators");
  const third = getElementById(content,"saSec3");
  assert.ok(third.includes('id="saAutomaticNotices"'));
  assert.ok(third.includes('onclick="saOpenNoticeModal()"'));
  const fourth = getElementById(content,"saSec4");
  for(const id of ["saStudentProfileClass","saStudentProfileName","saStudentProfileNames","saStudentProfileStatus","saStudentProfileResult","saStudentProfilePrintRoot"]) assert.ok(fourth.includes('id="' + id + '"'), "#" + id + " remains in student profile");
});

test("main menu access gates and original Student Affairs permission logic remain intact",()=>{
  assert.ok(html.includes('const showStudentAffairs = !localOnlySession && (isAdmin || activeUser.permissions?.studentAffairs === true) && !distronDashboardStagePending(15000);'));
  assert.ok(html.includes('const allowed = isGeneralAdminUser(activeUser) ||\n    activeUser?.permissions?.studentAffairs === true;'));
  const controller = getElementById(html,"sa-four-section-navigation-controller");
  assert.doesNotMatch(controller,/saRequest|saReportPermissions|activeUser|saLoadReport|saLoadCompetition|saLoadStudentProfileDirectory/);
});

test("notice modal and print entry points remain present outside the four tab panes",()=>{
  const content = getElementById(html,"saContent");
  assert.ok(!content.includes('id="saNoticeModal"'));
  const modal = getElementById(html,"saNoticeModal");
  for(const id of ["saNoticeTargetWrap","saNoticeThreshold","saNoticeIssueMode","saNoticeTypeFilters","saNoticePreviewPanel","saNoticePreviewSummary","saNoticePrintRoot"]) assert.ok(modal.includes('id="' + id + '"'));
  for(const fn of ["saOpenNoticeModal","saCloseNoticeModal","saGenerateAutomaticNotices","saNoticeBackToConfig","saNoticeHandlePrint","saPrint","saBuildPrintHtml","saStudentProfilePrintableHtml"]) {
    assert.ok(html.includes("function " + fn + "(") || html.includes("async function " + fn + "("), "original function " + fn + " remains");
  }
});


test("Student Affairs navigation is four independent square cards with responsive 4/2-column layout",()=>{
  const content = getElementById(html,"saContent");
  const nav = getElementById(content,"saMainNav");
  assert.equal((nav.match(/class="sa-nav-card/g)||[]).length,4);
  for(const label of [
    "متابعة الغياب والسلوكيات",
    "مؤشرات الغياب والسلوكيات",
    "طباعة التنبيهات",
    "السجل التفصيلي للطالب"
  ]) assert.ok(nav.includes(label), "missing card title: " + label);
  assert.equal((nav.match(/class="sa-nav-icon"/g)||[]).length,4);
  assert.ok(nav.includes('role="group"'));
  const styleStart = html.indexOf('<style id="sa-four-section-navigation-ui">');
  const styleEnd = html.indexOf("</style>", styleStart);
  const navCss = html.slice(styleStart, styleEnd);
  const compactCss = navCss.replace(/\s+/g, "");
  assert.ok(compactCss.includes("grid-template-columns:repeat(4,minmax(0,1fr))"));
  assert.ok(compactCss.includes("@mediascreenand(max-width:760px)"));
  assert.ok(compactCss.includes("grid-template-columns:repeat(2,minmax(0,1fr))"));
  assert.ok(compactCss.includes("aspect-ratio:1/1"));
  assert.ok(compactCss.includes("flex-direction:column"));
  const dashboard = getElementById(html,"dashboardSelectionView");
  const dashboardCard = getElementById(dashboard,"studentAffairsDashboardCard");
  assert.ok(dashboardCard.includes('onclick="openStudentAffairsView(true)"'));
  assert.ok(dashboardCard.includes('role="button"') && dashboardCard.includes('tabindex="0"'));
  assert.ok(dashboardCard.includes("شؤون الطلبة"));
  assert.ok(dashboardCard.includes("class=\"hidden hero-card"));
  assert.ok(dashboard.indexOf('id="behaviorDashboardCard"') < dashboard.indexOf('id="studentAffairsDashboardCard"'));
  assert.ok(dashboard.indexOf('id="studentAffairsDashboardCard"') < dashboard.indexOf('id="dutyDashboardCard"'));
  assert.match(html,/studentAffairsDashboardCard[\s\S]{0,140}classList\.toggle\(['"]hidden['"], !allowed\)/);
  assert.match(html,/studentAffairsDashboardCard[\s\S]{0,160}classList\.toggle\(["']hidden["'], !showStudentAffairs\)/);
});

test("Student Affairs initially shows only the four-card landing and resets it on every entry",()=>{
  const content = getElementById(html,"saContent");
  const nav = getElementById(content,"saMainNav");
  const firstCard = nav.match(/<button[^>]*data-sec="1"[^>]*>/)?.[0] || "";
  assert.ok(firstCard, "first portal card must exist");
  assert.doesNotMatch(firstCard,/is-active/);
  assert.match(firstCard,/aria-selected="false"/);
  assert.match(firstCard,/aria-pressed="false"/);
  const firstPane = getElementById(content,"saSec1");
  assert.match(firstPane,/class="sa-main-pane hidden/);
  const controller = getElementById(html,"sa-four-section-navigation-controller");
  assert.match(controller,/function saResetMainSectionView\(\)/);
  assert.match(controller,/querySelectorAll\("#saContent > \.sa-main-pane"\)[\s\S]*pane\.classList\.add\("hidden"\)/);
  assert.match(controller,/button\.classList\.remove\("is-active"\)/);
  assert.ok(html.includes('saResetMainSectionView();\n  document.getElementById("adminModal")'),
    "opening the Student Affairs module must reset to its landing view");
  assert.ok(html.includes('classList.add("hidden");saResetMainSectionView();document.getElementById("saContent").classList.remove("hidden")'),
    "successful module login must also start from the landing view");
});

test("only the selected Student Affairs pane can remain visible, including indicators pane",()=>{
  const styleStart = html.indexOf('<style id="sa-four-section-navigation-ui">');
  const styleEnd = html.indexOf("</style>", styleStart);
  const compactCss = html.slice(styleStart, styleEnd).replace(/\s+/g, "");
  assert.ok(compactCss.includes(".sa-main-pane.hidden{display:none!important"));
  assert.ok(compactCss.includes("#saSec2:not(.hidden){display:flex"));
  const controller = getElementById(html,"sa-four-section-navigation-controller");
  assert.match(controller,/pane\.classList\.toggle\("hidden",pane\.id!==\"saSec\"\+selected\)/);
  assert.match(controller,/button\.setAttribute\("aria-selected",active\?\"true\":\"false\"\)/);
  assert.match(controller,/button\.setAttribute\("aria-pressed",active\?\"true\":\"false\"\)/);
  assert.match(controller,/saSupervisionTrendChart/);
  assert.match(controller,/saSupervisionBehaviorChart/);
});


test("Student Affairs navigation stylesheet is in the live document head, not the print HTML template",()=>{
  const styleStart = html.indexOf('<style id="sa-four-section-navigation-ui">');
  const headEnd = html.indexOf("</head>");
  const styleEnd = html.indexOf("</style>",styleStart);
  assert.ok(styleStart >= 0 && styleStart < headEnd, "navigation CSS must be parsed by the actual application document");
  assert.ok(styleEnd > styleStart && styleEnd < headEnd, "navigation stylesheet must close inside the actual head");
  assert.equal((html.match(/id="sa-four-section-navigation-ui"/g)||[]).length,1);
  const css = html.slice(styleStart,styleEnd);
  assert.match(css,/grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css,/aspect-ratio:\s*1\s*\/\s*1/);
  assert.match(css,/\.sa-main-pane\.hidden\s*\{\s*display:\s*none\s*!important/);
  assert.match(css,/@media screen and \(max-width:\s*760px\)[\s\S]*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
});


test("Student Affairs section cards open a standalone view and hide the card navigation", () => {
  assert.match(html, /id="saSectionBackbar" class="hidden/);
  assert.match(html, /function saSwitchMainSection\(secNumber\)/);
  assert.match(html, /nav\.classList\.add\("hidden"\)/);
  assert.match(html, /backbar\.classList\.remove\("hidden"\)/);
  assert.match(html, /pane\.classList\.toggle\("hidden",pane\.id!==\"saSec\"\+selected\)/);
});

test("Student Affairs inner view has a working return action that restores the four cards", () => {
  assert.match(html, /onclick="saReturnToMainNavigation\(\)"/);
  assert.match(html, /function saReturnToMainNavigation\(\)/);
  assert.match(html, /nav\?\.classList\.remove\("hidden"\)/);
  assert.match(html, /backbar\?\.classList\.add\("hidden"\)/);
});


test("Student Affairs browsing keeps only concise summaries instead of long report tables",()=>{
  const singleStart=html.indexOf("function saRenderReport(d,classes)");
  const singleEnd=html.indexOf("async function saGetVerifiedPrintRows()",singleStart);
  assert.ok(singleStart>=0&&singleEnd>singleStart);
  const singleRenderer=html.slice(singleStart,singleEnd);
  assert.match(singleRenderer,/saSummary/);
  assert.match(singleRenderer,/تم إعداد الملخص/);
  assert.doesNotMatch(singleRenderer,/results\.innerHTML=Object\.entries\(groups\)/);
  const combinedStart=html.indexOf("function render(prefix,rows)");
  const combinedEnd=html.indexOf("async function load(prefix)",combinedStart);
  assert.ok(combinedStart>=0&&combinedEnd>combinedStart);
  const combinedRenderer=html.slice(combinedStart,combinedEnd);
  assert.match(combinedRenderer,/الملخص الإجمالي للتقرير/);
  assert.match(combinedRenderer,/تم إعداد الملخص/);
  assert.doesNotMatch(combinedRenderer,/matrix-preview/);
});

test("Student Affairs detailed print/PDF is generated independently of browser preview",()=>{
  assert.match(html,/async function saPrint\(\)[\s\S]*?saGetVerifiedPrintRows\(\)[\s\S]*?saBuildPrintHtml\(data\)/);
  assert.match(html,/async function saGetVerifiedPrintRows\(\)[\s\S]*?report_mode:domain==="attendance"\?"print_attendance":"print_behavior"/);
  assert.match(html,/function saBuildPrintHtml\(data\)[\s\S]*?const tableRows=/);
  assert.match(html,/async function print\(prefix\)[\s\S]*?getData\(prefix\)[\s\S]*?printHtml\(data\)/);
  assert.match(html,/report_mode:"print_combined"/);
});


test("Student Affairs activity monitor is mounted on the statistics dashboard and remains permission-gated",()=>{
  const dashboard=getElementById(html,"sec-dashboard");
  const monitor=getElementById(dashboard,"studentAffairsActivityMonitor");
  assert.ok(monitor.includes('id="saActivityFrom"'));
  assert.ok(monitor.includes('id="saActivityTo"'));
  assert.ok(monitor.includes('id="saActivitySummary"'));
  assert.ok(monitor.includes('id="saActivityTeacherTable"'));
  assert.ok(monitor.includes('id="saActivityEventTable"'));
  assert.ok(monitor.includes('onclick="loadStudentAffairsActivityStats()"'));
  assert.ok(monitor.includes('onclick="printStudentAffairsActivityPdf()"'));
  assert.equal((html.match(/id="studentAffairsActivityMonitor"/g)||[]).length,1);
  const loaderStart=html.indexOf("async function loadStudentAffairsActivityStats()");
  const loaderEnd=html.indexOf("function printStudentAffairsActivityPdf()",loaderStart);
  assert.ok(loaderStart>=0&&loaderEnd>loaderStart);
  const loader=html.slice(loaderStart,loaderEnd);
  assert.match(loader,/canAccessAdminTab\('studstats',activeUser\)/);
  assert.match(loader,/action:'student_affairs_activity_list'/);
  const overviewStart=html.indexOf("function renderAdminOverview()");
  const overviewEnd=html.indexOf("\n}",overviewStart)+2;
  const overview=html.slice(overviewStart,overviewEnd);
  assert.match(overview,/toggle\('studentAffairsActivityMonitor',canStats\)/);
  const switchStart=html.indexOf("function switchAdminTab(tab)");
  const switchEnd=html.indexOf("/* ============ Students admin",switchStart);
  const switcher=html.slice(switchStart,switchEnd);
  assert.match(switcher,/if \(tab === 'dashboard'\)[\s\S]*scheduleStudentAffairsActivityStats\(\)/);
  const scheduler=html.slice(html.indexOf('function scheduleStudentAffairsActivityStats()'),loaderStart);
  assert.match(scheduler,/canAccessAdminTab\('studstats',activeUser\)/);
  assert.match(scheduler,/loadStudentAffairsActivityStats\(\)/);
  assert.match(switcher,/const canDashboard = isA \|\| hasDashboardPermission\(activeUser\) \|\| has\('studstats'\)/);
  assert.match(html,/const canDashboard = hasDashboardPermission\(activeUser\) \|\| canAccessAdminTab\('studstats', activeUser\);/);

});
