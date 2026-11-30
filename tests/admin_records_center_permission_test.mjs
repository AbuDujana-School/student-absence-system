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

test("daily pulse keeps concise live KPIs while leaving analytics and report functions independent", () => {
  const start = centerScript.indexOf("function pulseData()");
  const end = centerScript.indexOf("\nfunction pulseMetricCard", start);
  assert.ok(start >= 0 && end > start, "Could not locate pulseData");
  const source = centerScript.slice(start, end);
  assert.match(source, /tab\(['"]studstats['"]\)\s*&&\s*db\.attendance/);
  assert.match(source, /tab\(['"]behaviorstats['"]\)\s*&&\s*db\.behaviors/);
  assert.match(source, /normalizeBehaviorRecord/);
  assert.match(source, /absent\.set\(/);
  assert.match(source, /escape\.set\(/);
  assert.match(source, /attendanceDenominator/);
  assert.match(source, /attendanceReady/);
  assert.match(source, /behaviorPeriod=String\(session\.period\|\|parsed\.period\|\|'—'\)/);
  assert.ok(source.includes("behavior.set(className+'|'+behaviorPeriod+'|'+name+'|'+type"));
  assert.doesNotMatch(source, /printHorizontalReport|renderReportsSection|updateAdvancedAnalytics|Chart\(/);

  const viewStart = centerScript.indexOf("function pulseView(");
  const viewEnd = centerScript.indexOf("\nfunction detail()", viewStart);
  assert.ok(viewStart >= 0 && viewEnd > viewStart, "Could not locate pulseView");
  const view = centerScript.slice(viewStart, viewEnd);
  assert.match(view, /عدد الطلاب الغائبين اليوم/);
  assert.match(view, /نسبة الغياب اليوم/);
  assert.match(view, /نسبة المعلمين المتأخرين عن الحصص/);
  assert.equal((view.match(/pulseMetricCard\(/g) || []).length, 5, "Expected five separate daily KPI cards");
  assert.match(view, /حالات التسرب اليوم/);
  assert.match(view, /الملاحظات السلوكية اليوم/);
  assert.match(view, /رحلة الحصص/);
  assert.doesNotMatch(view, /<canvas|طباعة PDF|تحديد الفترة|data-arc-report/);
  assert.ok(centerScript.includes("رحلة اليوم والحصة الجارية ومواعيد الحصص، دون إحصاءات أو تقارير."));

  const teacherStart = centerScript.indexOf("function pulseTeacherLatenessSnapshot(");
  const teacherEnd = centerScript.indexOf("\nfunction pulseApplyTeacherLatenessCard", teacherStart);
  assert.ok(teacherStart >= 0 && teacherEnd > teacherStart, "Could not locate teacher lateness snapshot");
  const teacher = centerScript.slice(teacherStart, teacherEnd);
  assert.match(source, /teacherLatenessAccess:rep\('reportDutyTeacherLateness'\)/);
  assert.match(teacher, /DutyTeacherLatenessReport\.api\(\{dateFrom:date,dateTo:date\}\)/);
  assert.match(teacher, /pulseTeacherLatenessRequest/);
  assert.match(teacher, /if\(!force&&pulseTeacherLatenessCache&&pulseTeacherLatenessCache\.date===date\)\{pulseApplyTeacherLatenessCard\(pulseTeacherLatenessCache\);return;\}/);
  const teacherApplyStart = centerScript.indexOf("function pulseApplyTeacherLatenessCard(");
  const teacherApplyEnd = centerScript.indexOf("\nfunction pulseView(", teacherApplyStart);
  const teacherApply = centerScript.slice(teacherApplyStart, teacherApplyEnd);
  assert.match(teacherApply, /value\.textContent=Number\(snapshot\.rate\)\.toFixed\(1\)\+'%'/);

  const timerStart = centerScript.indexOf("function pulseStartClock()");
  const timerEnd = centerScript.indexOf("\nfunction pulseFormatClock", timerStart);
  assert.ok(timerStart >= 0 && timerEnd > timerStart, "Could not locate the local pulse clock");
  const timer = centerScript.slice(timerStart, timerEnd);
  assert.match(timer, /setInterval\([\s\S]*?60000\)/);
  assert.match(timer, /document\.hidden/);
  assert.doesNotMatch(timer, /appAuthRequest|fetch\s*\(|DutyTeacherLatenessReport/);
  assert.ok(centerScript.includes("function close(){if(!modal)return;delete window.__arcReportRange;window.__arcReportHostPrefix='';restoreRepPanel();modal.classList.add('hidden');document.body.style.overflow='';document.getElementById('dashboardSelectionView')?.classList.remove('hidden');view='hub';if(typeof refreshReportPanelsVisibility==='function')refreshReportPanelsVisibility();}"));
  assert.match(centerScript, /function reportsView\(\)\{pulseStopClock\(\)/);
  assert.match(centerScript, /function statsView\(\)\{\s*pulseStopClock\(\)/);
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
