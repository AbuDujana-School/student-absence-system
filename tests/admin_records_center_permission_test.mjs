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

test("daily pulse renders six source-linked cards and preserves permission boundaries", () => {
  const start = centerScript.indexOf("function pulseFormatClock(");
  const end = centerScript.indexOf("\nfunction pulseMetricCard", start);
  assert.ok(start >= 0 && end > start);
  const source = centerScript.slice(start, end);
  assert.match(source, /tab\(['"]studstats['"]\)\s*&&\s*db\.attendance/);
  assert.match(source, /tab\(['"]behaviorstats['"]\)\s*&&\s*db\.behaviors/);
  assert.match(source, /normalizeBehaviorRecord/);
  assert.match(source, /absent\.set\(/);
  assert.match(source, /escape\.set\(/);
  assert.match(source, /attendanceDenominator/);
  assert.match(source, /Object\.values\(db\.students\|\|\{\}\)\.reduce/);
  assert.match(source, /attendanceComplete/);
  assert.match(source, /yesterdayAttendanceComplete/);
  assert.match(source, /attendanceExpectedClasses/);
  assert.match(source, /attendanceReady/);
  assert.match(source, /adminCenterReportScope=typeof isAdminRecordsCenterScopedAccess/);
  assert.match(source, /teacherLatenessAccess:rep\('reportDutyTeacherLateness'\)\|\|adminCenterReportScope/);
  assert.match(source, /teacherAbsenceAccess:rep\('reportSubstitutionDistribution'\)\|\|adminCenterReportScope/);
  assert.match(centerScript, /locked\?' disabled aria-disabled="true"'/);
  assert.match(source, /behaviorPeriod=String\(session\.period\|\|parsed\.period\|\|'—'\)/);
  assert.ok(source.includes("behavior.set(className+'|'+behaviorPeriod+'|'+name+'|'+type"));
  assert.doesNotMatch(source, /printHorizontalReport|renderReportsSection|updateAdvancedAnalytics|Chart\(/);

  const viewStart = centerScript.indexOf("function pulseView(");
  const viewEnd = centerScript.indexOf("\nfunction pulseDetailMeta(", viewStart);
  assert.ok(viewStart >= 0 && viewEnd > viewStart);
  const view = centerScript.slice(viewStart, viewEnd);
  assert.equal((view.match(/pulseMetricCard\('/g) || []).length, 6);
  for (const label of ["الغياب الطلابي", "حالات التسرب", "الملاحظات السلوكية", "المعلمون المتأخرون عن الحصص", "المعلمون الغائبون", "رصد الغياب للصفوف"]) assert.ok(view.includes(label));
  assert.match(view, /نسبة الغياب اليوم/);
  assert.match(view, /نسبة الغياب أمس/);
  assert.match(view, /رصد جزئي/);
  assert.match(view, /المقارنة تنتظر اكتمال رصد الصفوف في اليومين/);
  assert.match(view, /#1E3A8A/);
  assert.match(view, /#881337/);
  assert.match(view, /#78350F/);
  assert.match(view, /#9A3412/);
  assert.match(view, /#064E3B/);
  assert.match(view, /#134E4A/);
  assert.ok(view.includes("رحلة الحصص"), "The existing live lesson timeline must remain visible.");
  assert.ok(centerScript.includes(".arc-pulse-period.current"), "The lesson timeline must have a distinct current-period style.");
  assert.ok(centerScript.includes(".arc-pulse-timeline-scroll"), "The lesson timeline must remain horizontally scrollable on small screens.");
  assert.match(view, /p\.periods\.map/);
  assert.match(centerScript, /data-arc-detail/);
  assert.doesNotMatch(view, /توقيت سلطنة عُمان|توقيت مسقط|طباعة PDF|تحديد الفترة|data-arc-report/);
  assert.match(centerScript, /function pulseTeacherAbsenceSnapshot\(date,force\)/);
  assert.ok(centerScript.includes("action:'timetable_substitution_report'"));
  assert.ok(centerScript.includes("المصدر: '+source"));
  assert.ok(centerScript.includes("آخر تحديث: '+updated"));
  assert.ok(centerScript.includes("arc-pulse-sheet-grip"));
  assert.match(centerScript, /@keyframes arcPulseSheetUp/);
  assert.match(centerScript, /pulseBehaviorLabel\(r\.type\)/);
  assert.ok(centerScript.includes("المعلم المكلف بالاحتياط:"), "teacher absence detail must name the assigned substitute teacher");
  assert.match(centerScript, /pulseLastDetailKey=key;dlg\.dataset\.detailTheme=key/);
  assert.match(centerScript, /window\.refreshSchoolDayPulse=function\(\)/);
  assert.match(centerScript, /if \(typeof window\.refreshSchoolDayPulse === 'function'\) window\.refreshSchoolDayPulse\(\)/);
  for (const color of ["#1E3A8A", "#881337", "#78350F", "#9A3412", "#064E3B", "#134E4A"]) {
    assert.ok(centerScript.includes(color), "detail surfaces must retain the matching requested palette: " + color);
  }
  assert.match(centerScript, /#arcDetailDialog>section>header h3\{color:#fff!important/);
  assert.match(centerScript, /\.arc-pulse-detail-row\{[\s\S]*?background:linear-gradient\(135deg,var\(--detail-start\),var\(--detail-end\)\)/);
  assert.match(fullHtml, /#adminRecordsCenterModal\\.arc-pulse-mode \\.arc-pulse-card,[\\s\\S]*?background:linear-gradient\\(135deg,var\\(--pulse-start\\),var\\(--pulse-end\\)\\)!important/);
  assert.match(fullHtml, /#adminRecordsCenterModal\\.arc-pulse-mode \\.arc-pulse-card-title\\{[\\s\\S]*?color:#fff!important/);
  assert.ok(fullHtml.lastIndexOf("FINAL CASCADE OVERRIDES") > fullHtml.indexOf("function injectStyle"), "Final palette overrides must appear after legacy white rules.");

  const teacherStart = centerScript.indexOf("function pulseTeacherLatenessSnapshot(");
  const teacherEnd = centerScript.indexOf("\nfunction pulseApplyTeacherLatenessCard", teacherStart);
  const teacher = centerScript.slice(teacherStart, teacherEnd);
  assert.match(source, /teacherLatenessAccess:rep\('reportDutyTeacherLateness'\)/);
  assert.match(teacher, /DutyTeacherLatenessReport\.api\(\{dateFrom:date,dateTo:date\}\)/);
  assert.match(teacher, /pulseTeacherLatenessRequest/);
  assert.match(teacher, /typeof window\.DutyTeacherLatenessReport\.api!==\'function\'/);

  const timerStart = centerScript.indexOf("function pulseStartClock()");
  const timerEnd = centerScript.indexOf("\nfunction pulseFormatClock", timerStart);
  const timer = centerScript.slice(timerStart, timerEnd);
  assert.match(timer, /setInterval\([\s\S]*?15000\)/);
  assert.match(timer, /document\.hidden/);
  assert.doesNotMatch(timer, /appAuthRequest|fetch\s*\(|DutyTeacherLatenessReport/);
  assert.match(centerScript, /function reportsView\(\)\{pulseStopClock\(\)/);
  assert.match(centerScript, /function statsView\(\)\{\s*pulseStopClock\(\)/);
});

test("daily absence rate exposes incomplete class coverage and unlocks comparison only after all classes are recorded", () => {
  const start = centerScript.indexOf("function pulseFormatClock(");
  const end = centerScript.indexOf("\nfunction pulseMetricCard", start);
  assert.ok(start >= 0 && end > start);
  const source = centerScript.slice(start, end);
  const baseDb = {
    classes: ["9/1", "9/2"],
    students: { "9/1": ["طالب 1", "طالب 2"], "9/2": ["طالب 3"] },
    attendance: {
      "today_9_1_p1": {
        date: "2026-12-01", className: "9/1", period: 1, teacher: "المعلم أ",
        timestamp: "2026-12-01T06:15:00.000Z", records: { "طالب 1": { status: "absent" }, "طالب 2": { status: "present" } }
      }
    },
    behaviors: {}
  };
  const run = db => vm.runInNewContext(source + "\npulseData();", {
    db,
    omanNowParts: () => ({ weekday: "Tuesday", minutes: 600 }),
    getOmanLocalDate: () => "2026-12-01",
    getTrustedDate: () => new Date("2026-12-01T06:00:00.000Z"),
    dutyData: () => ({ periods: [] }),
    toMinutes: () => null,
    periodNamesMap: {},
    SCHOOL_DAYS: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"],
    tab: key => key === "studstats",
    rep: () => false,
    activeUser: null,
    isAdminRecordsCenterScopedAccess: () => false,
    dateKey: (key, session) => session.date,
    parseAttendanceKey: () => ({ className: "غير محدد", period: 1 }),
    normalizeBehaviorRecord: () => ({ types: [], note: "" }),
    sortClassesList: values => values
  });

  const partial = run(baseDb);
  assert.equal(partial.attendanceReady, true);
  assert.equal(partial.attendanceComplete, false);
  assert.equal(partial.attendanceClasses, 1);
  assert.equal(partial.attendanceExpectedClasses, 2);
  assert.equal(partial.absent.length, 1);
  assert.equal(partial.absenceRate, 33.3);
  assert.equal(partial.yesterdayAttendanceComplete, false);

  const completeDb = structuredClone(baseDb);
  completeDb.attendance["today_9_2_p1"] = {
    date: "2026-12-01", className: "9/2", period: 1, teacher: "المعلم ب",
    timestamp: "2026-12-01T06:20:00.000Z", records: { "طالب 3": { status: "present" } }
  };
  const complete = run(completeDb);
  assert.equal(complete.attendanceComplete, true);
  assert.equal(complete.attendanceClasses, 2);
  assert.equal(complete.absenceRate, 33.3);
});
test("current-class absence coverage follows the active lesson and updates when a class attendance snapshot appears", () => {
  const start = centerScript.indexOf("function pulseFormatClock(");
  const end = centerScript.indexOf("\\nfunction pulseMetricCard", start);
  assert.ok(start >= 0 && end > start);
  const source = centerScript.slice(start, end);
  const baseDb = {
    classes: ["9/1", "9/2"],
    students: { "9/1": ["طالب 1"], "9/2": ["طالب 2"] },
    attendance: {
      "today_9_1_p2": {
        date: "2026-12-01", className: "9/1", period: 2, teacher: "المعلم أ",
        timestamp: "2026-12-01T04:00:00.000Z", records: { "طالب 1": { status: "present" } }
      },
      "today_9_2_p1": {
        date: "2026-12-01", className: "9/2", period: 1, teacher: "المعلم ب",
        timestamp: "2026-12-01T03:20:00.000Z", records: { "طالب 2": { status: "present" } }
      }
    },
    behaviors: {}
  };
  const periods = [{ start: "07:00", end: "07:40" }, { start: "07:50", end: "08:30" }];
  const run = db => vm.runInNewContext(source + "\\npulseData();", {
    db,
    omanNowParts: () => ({ weekday: "Tuesday", minutes: 430 }),
    getOmanLocalDate: () => "2026-12-01",
    getTrustedDate: () => new Date("2026-12-01T06:00:00.000Z"),
    dutyData: () => ({ periods }),
    toMinutes: value => {
      if (typeof value !== "string" || !/^\\d{2}:\\d{2}$/.test(value)) return null;
      const [hour, minute] = value.split(":").map(Number);
      return hour < 24 && minute < 60 ? hour * 60 + minute : null;
    },
    periodNamesMap: { 1: "الحصة الأولى", 2: "الحصة الثانية" },
    SCHOOL_DAYS: ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"],
    tab: key => key === "studstats",
    rep: () => false,
    activeUser: null,
    isAdminRecordsCenterScopedAccess: () => false,
    dateKey: (key, session) => session.date,
    parseAttendanceKey: () => ({}),
    normalizeBehaviorRecord: () => ({ types: [], note: "" }),
    sortClassesList: values => values
  });

  const firstSnapshot = run(baseDb);
  assert.equal(firstSnapshot.state.kind, "current");
  assert.equal(firstSnapshot.currentAttendance.periodNumber, 1);
  assert.deepEqual(Array.from(firstSnapshot.currentAttendance.observed, row => row.className), ["9/2"]);
  assert.deepEqual(Array.from(firstSnapshot.currentAttendance.pending), ["9/1"]);
  assert.equal(firstSnapshot.currentAttendance.total, 2);

  const updatedDb = structuredClone(baseDb);
  updatedDb.attendance["today_9_1_p1"] = {
    date: "2026-12-01", className: "9/1", period: 1, teacher: "المعلم أ",
    timestamp: "2026-12-01T06:12:00.000Z", records: { "طالب 1": { status: "absent" } }
  };
  const secondSnapshot = run(updatedDb);
  assert.deepEqual(
    Array.from(secondSnapshot.currentAttendance.observed, row => row.className),
    ["9/1", "9/2"]
  );
  assert.deepEqual(Array.from(secondSnapshot.currentAttendance.pending), []);
  assert.equal(secondSnapshot.currentAttendance.lastUpdated, "2026-12-01T06:12:00.000Z");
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
