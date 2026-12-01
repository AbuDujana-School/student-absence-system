import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const policy = fs.readFileSync(new URL("../supabase/functions/_shared/admin_principal_policy.ts", import.meta.url), "utf8");
const reportPolicy = fs.readFileSync(new URL("../supabase/functions/_shared/report_access_policy.ts", import.meta.url), "utf8");
const edge = fs.readFileSync(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
const timetableEdge = fs.readFileSync(new URL("../supabase/functions/timetable-management/index.ts", import.meta.url), "utf8");
const timetableAuth = fs.readFileSync(new URL("../supabase/functions/timetable-management/session_auth.ts", import.meta.url), "utf8");
const morningEdge = fs.readFileSync(new URL("../supabase/functions/morning-assembly-lateness/index.ts", import.meta.url), "utf8");
const centerStart = html.indexOf("/* Administrative records center:");
const centerEnd = html.indexOf("</script>", centerStart);
const centerScript = centerStart >= 0 && centerEnd > centerStart ? html.slice(centerStart, centerEnd) : "";

test("administrative records portal has a separate persisted permission", () => {
  assert.match(html, /id="perm_p_adminRecords"/);
  assert.ok(html.includes("p.additionalAdmin === true && p.additionalAdminOverrides"), "Additional-admin permission editor must read the explicit override");
  assert.ok(html.includes("adminRecords: document.getElementById('perm_p_adminRecords').checked"), "Additional-admin permission editor must persist the explicit override");
  assert.ok(html.includes("else {\n    nextPermissions.adminRecords = document.getElementById('perm_p_adminRecords').checked;\n  }"), "Ordinary teachers must keep the direct permission field in the server-first permission payload");
  assert.match(centerScript, /function canViewAdminRecords\(user=activeUser\)/);
  assert.match(centerScript, /user\.canViewAdminRecords===true\|\|p\.canViewAdminRecords===true\|\|p\.adminRecords===true\|\|p\.additionalAdminOverrides\?\.adminRecords===true/);
  assert.match(centerScript, /function allowed\(\)\{return canViewAdminRecords\(activeUser\);\}/);
});

test("the appended administrative center script parses as JavaScript", () => {
  assert.ok(centerScript.length > 1000, "Expected the administrative center module in the final inline script");
  assert.doesNotThrow(() => new vm.Script(centerScript));
});

test("daily pulse keeps live indicators permission-gated and independent from analytics and report functions", () => {
  const start = centerScript.indexOf("function pulseFormatClock(");
  const end = centerScript.indexOf("\nfunction pulseMetricCard", start);
  assert.ok(start >= 0 && end > start, "Could not locate the pulse data adapter integration");
  const source = centerScript.slice(start, end);
  assert.match(source, /var attendanceAccess=tab\('studstats'\)/);
  assert.match(source, /var behaviorAccess=tab\('behaviorstats'\)/);
  assert.match(source, /adapters\.collectAttendance\(db,date\)/);
  assert.match(source, /adapters\.collectAttendance\(db,yesterday\)/);
  assert.match(source, /adapters\.collectBehavior\(db,date,normalizeBehaviorRecord\)/);
  assert.match(source, /adapters\.resolveSchedule\(dutyData\(\)\.periods/);
  assert.match(source, /adapters\.collectClassCoverage\(db\.classes,attendanceToday,date,currentPeriod/);
  assert.match(source, /attendanceAccess:attendanceAccess,behaviorAccess:behaviorAccess/);
  assert.doesNotMatch(source, /printHorizontalReport|renderReportsSection|updateAdvancedAnalytics|Chart\(/);

  const viewStart = centerScript.indexOf("function pulseView(");
  const viewEnd = centerScript.indexOf("\nfunction detail()", viewStart);
  assert.ok(viewStart >= 0 && viewEnd > viewStart, "Could not locate pulseView");
  const view = centerScript.slice(viewStart, viewEnd);
  assert.match(view, /الغياب الطلابي/);
  assert.match(view, /نسبة الغياب أمس/);
  assert.match(view, /حالات التسرب أمس/);
  assert.match(view, /ملاحظات أمس/);
  assert.match(view, /المعلمون المتأخرون عن الحصص/);
  assert.match(view, /المعلمون الغائبون/);
  assert.match(view, /رصد الغياب للصفوف/);
  assert.equal((view.match(/pulseMetricCard\('/g) || []).length, 6, "Expected six interactive daily cards");
  assert.match(view, /arc-pulse-live-grid/);
  assert.match(view, /تسلسل حصص اليوم/);
  assert.doesNotMatch(view, /<canvas|طباعة PDF|تحديد الفترة|data-arc-report/);

  const teacherStart = centerScript.indexOf("function pulseTeacherLatenessSnapshot(");
  const teacherEnd = centerScript.indexOf("\nfunction pulseReserveSnapshot", teacherStart);
  assert.ok(teacherStart >= 0 && teacherEnd > teacherStart, "Could not locate the teacher-lateness reader");
  const teacher = centerScript.slice(teacherStart, teacherEnd);
  assert.match(source, /teacherLatenessAccess:rep\('reportDutyTeacherLateness'\)/);
  assert.match(teacher, /DutyTeacherLatenessReport\.api\(\{dateFrom:date,dateTo:date\}\)/);
  assert.match(teacher, /pulseTeacherLatenessRequest/);
  assert.match(teacher, /if\(!force&&pulseTeacherLatenessCache&&pulseTeacherLatenessCache\.date===date/);

  const reserveStart = centerScript.indexOf("function pulseReserveSnapshot(");
  const reserveEnd = centerScript.indexOf("\nfunction pulseApplyAsyncCards", reserveStart);
  assert.ok(reserveStart >= 0 && reserveEnd > reserveStart, "Could not locate the reserve archive reader");
  const reserve = centerScript.slice(reserveStart, reserveEnd);
  assert.match(source, /reserveAccess:rep\('reportSubstitutionDistribution'\)/);
  assert.match(reserve, /action:'timetable_substitution_report'/);
  assert.match(reserve, /pulseReserveRequest/);
  assert.match(reserve, /if\(!force&&pulseReserveCache&&pulseReserveCache\.date===date/);

  const timerStart = centerScript.indexOf("function pulseStartClock()");
  const timerEnd = centerScript.indexOf("\nfunction pulseFormatClock", timerStart);
  assert.ok(timerStart >= 0 && timerEnd > timerStart, "Could not locate the local pulse clock");
  const timer = centerScript.slice(timerStart, timerEnd);
  assert.match(timer, /setInterval\([\s\S]*?60000\)/);
  assert.match(timer, /document\.hidden/);
  assert.doesNotMatch(timer, /appAuthRequest|fetch\s*\(|DutyTeacherLatenessReport|timetable_substitution_report/);
  assert.ok(centerScript.includes("function pulseOpenDetail(kind)"));
  assert.ok(centerScript.includes("data-pulse-detail"));
  assert.ok(centerScript.includes("pulseDetailSource(source,updated)"));
});

test("school-day pulse timeline handles configured period boundaries without remote reads", () => {
  const start = centerScript.indexOf("function pulseFormatClock(");
  const end = centerScript.indexOf("\nfunction pulseMetricCard", start);
  assert.ok(start >= 0 && end > start, "Could not isolate pulseData");
  const source = centerScript.slice(start, end);

  const periods = [
    ["07:00", "07:40"], ["07:50", "08:30"], ["08:40", "09:20"],
    ["09:30", "10:10"], ["10:20", "11:00"], ["11:10", "11:50"],
    ["12:00", "12:40"]
  ].map(([start, end]) => ({ start, end }));
  const run = (minutes, weekday = "Sunday", configured = periods) => {
    const sandbox = {
      omanNowParts: () => ({ weekday, minutes }),
      getOmanLocalDate: () => "2026-11-30",
      getTrustedDate: () => new Date("2026-11-30T06:00:00Z"),
      dutyData: () => ({ periods: configured }),
      toMinutes: value => {
        if (typeof value !== "string" || !/^\d{2}:\d{2}$/.test(value)) return null;
        const [hour, minute] = value.split(":").map(Number);
        return hour < 24 && minute < 60 ? hour * 60 + minute : null;
      },
      periodNamesMap: {},
      SCHOOL_DAYS: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"],
      tab: () => false,
      rep: () => false,
      db: { attendance: {}, behaviors: {}, students: {} },
      dateKey: () => "",
      parseAttendanceKey: () => ({}),
      normalizeBehaviorRecord: () => ({ types: [] }),
      Intl, Map, Set, Object, Array, Math, String, Number
    };
    return vm.runInNewContext(source + "\npulseData();", sandbox);
  };

  const before = run(419);
  assert.equal(before.state.kind, "before");
  assert.equal(before.periods.length, 7);
  assert.equal(before.periods[0].status, "upcoming");

  const atStart = run(420);
  assert.equal(atStart.state.kind, "current");
  assert.equal(atStart.state.period.number, 1);
  assert.equal(atStart.periods[0].status, "current");

  const atEnd = run(460);
  assert.equal(atEnd.state.kind, "between");
  assert.equal(atEnd.periods[0].status, "done");
  assert.equal(atEnd.periods[1].status, "upcoming");

  const nextStart = run(470);
  assert.equal(nextStart.state.kind, "current");
  assert.equal(nextStart.state.period.number, 2);

  const afterLast = run(761);
  assert.equal(afterLast.state.kind, "finished");
  assert.ok(afterLast.periods.every(period => period.status === "done"));

  const weekend = run(470, "Friday");
  assert.equal(weekend.state.kind, "closed");
  assert.ok(weekend.periods.every(period => period.status === "scheduled"));

  const noSchedule = run(470, "Sunday", []);
  assert.equal(noSchedule.state.kind, "pending");
  assert.equal(noSchedule.periods.length, 0);

  const overlapping = run(465, "Sunday", [
    { start: "07:00", end: "07:50" },
    { start: "07:40", end: "08:20" }
  ]);
  assert.equal(overlapping.state.kind, "warning");
  assert.ok(overlapping.periods.every(period => period.status === "scheduled"));
  assert.doesNotMatch(source, /fetch\s*\(|appAuthRequest|DutyTeacherLatenessReport/);
});

test("school-day pulse timeline delegates to the real schedule adapter without issuing remote reads", () => {
  const start = centerScript.indexOf("function pulseFormatClock(");
  const end = centerScript.indexOf("\nfunction pulseMetricCard", start);
  assert.ok(start >= 0 && end > start, "Could not isolate pulseData");
  const source = centerScript.slice(start, end);
  const helperSource = fs.readFileSync(new URL("../admin-school-day-pulse-data.js", import.meta.url), "utf8");
  const helperContext = { window: {} };
  vm.runInNewContext(helperSource, helperContext);
  const periods = [
    ["07:00", "07:40"], ["07:50", "08:30"], ["08:40", "09:20"],
    ["09:30", "10:10"], ["10:20", "11:00"], ["11:10", "11:50"],
    ["12:00", "12:40"]
  ].map(([start, end]) => ({ start, end }));
  const run = (minutes, weekday = "Sunday", configured = periods) => {
    const sandbox = {
      window: helperContext.window,
      omanNowParts: () => ({ weekday, minutes }),
      getOmanLocalDate: () => "2026-11-30",
      getTrustedDate: () => new Date("2026-11-30T06:00:00Z"),
      dutyData: () => ({ periods: configured }),
      periodNamesMap: {},
      SCHOOL_DAYS: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"],
      tab: () => true,
      rep: () => false,
      db: { attendance: {}, behaviors: {}, students: {}, classes: ["9/1", "9/2"] },
      normalizeBehaviorRecord: () => ({ types: [] }),
      Intl, Map, Set, Object, Array, Math, String, Number, Date
    };
    return vm.runInNewContext(source + "\npulseData();", sandbox);
  };

  const before = run(419);
  assert.equal(before.schedule.state.kind, "before");
  assert.equal(before.periods.length, 7);
  assert.equal(before.periods[0].status, "upcoming");

  const atStart = run(420);
  assert.equal(atStart.schedule.state.kind, "current");
  assert.equal(atStart.schedule.state.period.number, 1);
  assert.equal(atStart.periods[0].status, "current");

  const atEnd = run(460);
  assert.equal(atEnd.schedule.state.kind, "break");
  assert.equal(atEnd.periods[0].status, "done");
  assert.equal(atEnd.periods[1].status, "upcoming");

  const nextStart = run(470);
  assert.equal(nextStart.schedule.state.kind, "current");
  assert.equal(nextStart.schedule.state.period.number, 2);

  const afterLast = run(761);
  assert.equal(afterLast.schedule.state.kind, "finished");
  assert.ok(afterLast.periods.every(period => period.status === "done"));

  const weekend = run(470, "Friday");
  assert.equal(weekend.schedule.state.kind, "closed");
  assert.ok(weekend.periods.every(period => period.status === "scheduled"));

  const noSchedule = run(470, "Sunday", []);
  assert.equal(noSchedule.schedule.state.kind, "pending");
  assert.equal(noSchedule.periods.length, 0);

  const overlapping = run(465, "Sunday", [
    { start: "07:00", end: "07:50" },
    { start: "07:40", end: "08:20" }
  ]);
  assert.equal(overlapping.schedule.state.kind, "invalid");
  assert.ok(overlapping.periods.every(period => period.status === "scheduled"));
  assert.doesNotMatch(source, /fetch\s*\(|appAuthRequest|DutyTeacherLatenessReport|timetable_substitution_report/);
});

test("trend aggregation is gated independently by attendance and behavior permissions", () => {
  const start = html.indexOf("async function updateAdvancedAnalytics()");
  const end = html.indexOf("\nfunction renderAdminOverview()", start);
  assert.ok(start >= 0 && end > start, "Could not locate updateAdvancedAnalytics");
  const source = html.slice(start, end);
  assert.match(source, /canAccessAdminTab\('studstats', activeUser\)/);
  assert.match(source, /canAccessAdminTab\('behaviorstats', activeUser\)/);
  assert.match(source, /if \(canReadAttendance\)\s*\{\s*Object\.entries\(db\.attendance/);
  assert.match(source, /if \(canReadBehavior\)\s*\{\s*Object\.entries\(db\.behaviors/);
  assert.match(source, /attendanceCard\.classList\.toggle\('hidden', !canReadAttendance\)/);
  assert.match(source, /behaviorCard\.classList\.toggle\('hidden', !canReadBehavior\)/);
  assert.match(source, /يتطلب هذا المؤشر صلاحية الاطلاع على إحصائيات السلوكيات/);
  const centerStart = html.indexOf("/* Administrative records center:");
  const centerEnd = html.indexOf("</script>", centerStart);
  const center = html.slice(centerStart, centerEnd);
  assert.match(center, /if\(!tab\('studstats'\)\)/);
});

test("additional-admin permission projection defaults to denied and preserves an explicit grant", () => {
  assert.match(policy, /adminRecords: false/);
  assert.match(policy, /key === "adminRecords" && typeof permissions\.adminRecords === "boolean"/);
  assert.match(policy, /if \(typeof overrides\[key\] === "boolean"\) result\[key\] = overrides\[key\] as boolean;/);
});

test("administrative-records access unlocks the center only while its modal is open", () => {
  assert.ok(html.includes("function isAdminRecordsCenterScopedAccess(user = activeUser)"));
  assert.ok(html.includes("return granted && !!modal && !modal.classList.contains('hidden')"));
  const adminTabPolicyStart = html.indexOf("function canAccessAdminTab(key, user = activeUser)");
  const adminTabPolicyEnd = html.indexOf("function grantTemporaryAdminAuth()", adminTabPolicyStart);
  const adminTabPolicy = html.slice(adminTabPolicyStart, adminTabPolicyEnd);
  assert.doesNotMatch(adminTabPolicy, /isAdminRecordsCenterScopedAccess/);
  assert.match(adminTabPolicy, /DASHBOARD_CHILD_PERMISSION_KEYS\.includes\(key\) && !hasDashboardPermission\(user\)/);
  assert.ok(centerScript.includes("function tab(k){return canAccessAdminTab(k,activeUser)||(isAdminRecordsCenterScopedAccess(activeUser)&&['studstats','behaviorstats','teachers'].includes(k));}"));
  assert.match(html, /const REPORT_PERMISSION_KEYS = \['reportMorningAssemblyLateness','reportStudentAffairs'/);
  assert.ok(centerScript.includes("function rep(k){return isAdminRecordsCenterScopedAccess(activeUser)&&['reportMorningAssemblyLateness','reportStudentAffairs','reportComprehensiveAbsence','reportClassLatenessFollowup','reportSubstitutionDistribution','reportDutyTeacherLateness'].includes(k)?true:"));
  const panelStart = html.indexOf("function hasAdminPanelAccess(user = activeUser)");
  const panelEnd = html.indexOf("function getSingleAdminPanelPermission", panelStart);
  const panelAccess = html.slice(panelStart, panelEnd);
  assert.ok(panelStart >= 0 && panelEnd > panelStart);
  assert.ok(panelAccess.includes("return canBypassDashboard(user) || hasDashboardPermission(user);"));
  assert.doesNotMatch(panelAccess, /adminRecords/);
  assert.ok(html.includes("function isAdminAuthorized() { if (isGeneralAdminUser() || isAdditionalAdminUser()) return true;"));
  assert.ok(centerScript.includes("function close(){if(!modal)return;delete window.__arcReportRange;window.__arcReportHostPrefix='';restoreRepPanel();modal.classList.add('hidden');document.body.style.overflow='';document.getElementById('dashboardSelectionView')?.classList.remove('hidden');view='hub';if(typeof refreshReportPanelsVisibility==='function')refreshReportPanelsVisibility();}"));
});

test("Student Affairs and morning-assembly reports retain their independent access checks", () => {
  assert.ok(centerScript.includes("allowed:rep('reportStudentAffairs')"));
  assert.ok(centerScript.includes("allowed:rep('reportMorningAssemblyLateness')"));
  assert.ok(centerScript.includes("function rep(k){return isAdminRecordsCenterScopedAccess(activeUser)&&['reportMorningAssemblyLateness','reportStudentAffairs','reportComprehensiveAbsence','reportClassLatenessFollowup','reportSubstitutionDistribution','reportDutyTeacherLateness'].includes(k)?true:(k==='reportMorningAssemblyLateness'?canViewMorningAssemblyLatenessReport(activeUser):canAccessReport(k,activeUser));}"));
  assert.ok(centerScript.includes("allowed:rep('reportMorningAssemblyLateness')"));
});


test("Student Affairs reports open inside the records center without granting dashboard entry", () => {
  assert.ok(centerScript.includes("async function studentAffairsReportsView(from,to)"));
  assert.ok(centerScript.includes("modal.querySelector('#arcStudentAffairsReportHost').appendChild(panel)"));
  const actionStart = centerScript.indexOf("sa:async function()");
  const actionEnd = centerScript.indexOf("teachers:async function()", actionStart);
  assert.ok(actionStart >= 0 && actionEnd > actionStart, "Student Affairs report must remain a dedicated center handler");
  const action = centerScript.slice(actionStart, actionEnd);
  assert.ok(action.includes("rep('reportStudentAffairs')"), "Student Affairs handler must retain its report permission");
  assert.ok(action.includes("studentAffairsReportsView(from,to)"), "Student Affairs handler must use its original report view");
  assert.ok(!action.includes("openAdminModal"), "Student Affairs report must not open the dashboard admin panel");
  assert.ok(html.includes("admin_records_center:true"));
  assert.ok(edge.includes("hasAdminRecordsCenterAccess(appPrincipal.type, appPrincipal.permissions"));
  assert.ok(edge.includes("permissionsFor(p, false, adminRecordsCenterAccess)"));
  assert.ok(edge.includes("const preserveAssignedStudentAffairsScope = adminRecordsCenterAccess && p.permissions?.studentAffairs === true;"));
  assert.ok(edge.includes("const recordsCenterTeacherLookup = adminRecordsCenterAccess && p.type === \"admin\""));
  assert.ok(edge.includes("reportsAccess = canAccessReportPermission(p.type, tp, \"reportStudentAffairs\", hasFullAdministrativeAccess(p), adminRecordsCenterAccess)"));
  assert.ok(edge.includes("(adminRecordsCenterAccess && !preserveAssignedStudentAffairsScope)"));
  assert.ok(edge.includes("mode === \"notice_issue_commit\""));
  assert.ok(timetableEdge.includes("isSchoolwideReport = action === \"timetable_substitution_report\""));
  assert.ok(timetableEdge.includes("principal.adminRecordsCenterReportOnly === true"));
  assert.ok(morningEdge.includes("hasAdminRecordsCenterAccess(principal.type, principal.permissions"));
  assert.ok(reportPolicy.includes("report === \"reportStudentAffairs\" && adminRecordsCenterAccess"));
});

test("schoolwide reserve archive is independently granted and remains read-only", () => {
  assert.match(html, /id="perm_p_schoolwideReserveArchive"/);
  assert.match(html, /readEditableTeacherPermission\(p, 'schoolwideReserveArchive', false\)/);
  assert.match(html, /nextPermissions\.schoolwideReserveArchive = document\.getElementById\('perm_p_schoolwideReserveArchive'\)\.checked/);
  assert.match(html, /schoolwideReserveArchive: nextPermissions\.schoolwideReserveArchive/);
  assert.match(html, /schoolwideReserveArchive: false/);
  assert.match(policy, /schoolwideReserveArchive: false/);
  assert.match(timetableAuth, /additionalOverrides\.schoolwideReserveArchive/);
  assert.match(timetableAuth, /schoolwideReserveArchiveAccess && new Set\(\[/);
  assert.match(timetableEdge, /hasExplicitSchoolwideArchivePermission = principal\.type === "teacher" && \([\s\S]*?archiveOverrides\.schoolwideReserveArchive/);
  const reportGateStart = timetableEdge.indexOf("const hasSubstitutionReportPermission =");
  const reportGateEnd = timetableEdge.indexOf("if (!canUseTimetableAction", reportGateStart);
  assert.ok(reportGateStart >= 0 && reportGateEnd > reportGateStart, "Could not locate substitution report permission gate");
  assert.doesNotMatch(timetableEdge.slice(reportGateStart, reportGateEnd), /hasExplicitSchoolwideArchivePermission|hasReservePermission|hasTimetableGrant/);
  assert.match(html, /const archiveOnly=!canManage&&activeUser\?\.permissions\?\.schoolwideReserveArchive===true/);
  assert.match(html, /card\.classList\.toggle\('hidden',!\(canManage\|\|archiveOnly\)\)/);
  assert.match(html, /if\(archiveOnly\)return/);
  assert.match(html, /go\(window\.substitutionArchiveOnlyMode===true\?'archive':'hub',false\)/);
  assert.match(html, /window\.substitutionArchiveOnlyMode===true\|\|current==='hub'/);
  assert.match(html, /if\(window\.substitutionArchiveOnlyMode===true\)\{if\(section\)section\.classList\.add\('hidden'\);return;\}/);
  assert.match(html, /const archiveOnly=window\.substitutionArchiveOnlyMode===true;[\s\S]*?departmentCard\.classList\.toggle\('hidden',archiveOnly\|\|!/);
});
