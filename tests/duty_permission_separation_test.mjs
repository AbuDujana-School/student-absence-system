import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const dutyPolicy = await readFile(new URL("../supabase/functions/timetable-management/duty_report_access.ts", import.meta.url), "utf8");
const appDataPolicy = await readFile(new URL("../supabase/functions/student-affairs/app_data_gateway_policy.ts", import.meta.url), "utf8");
const timetable = await readFile(new URL("../supabase/functions/timetable-management/index.ts", import.meta.url), "utf8");
const adminDefaults = await readFile(new URL("../supabase/functions/_shared/admin_principal_policy.ts", import.meta.url), "utf8");

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, "missing section: " + start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, "missing section boundary: " + end);
  return source.slice(from, to);
}

test("permission editor presents permanent daily duty and duty management separately", () => {
  const modal = section(html, 'id="teacherPermissionsModal"', 'id="adminModal"');
  assert.match(modal, /id="perm_p_duty"[\s\S]*المناوبة اليومية الدائمة/);
  assert.match(modal, /id="perm_p_dutyManagement"[\s\S]*إدارة المناوبة في لوحة التحكم/);
  const editor = section(html, "function readEditableTeacherPermission", "function openPermissionsModal");
  assert.match(editor, /duty: false, dutyManagement: true/);
  assert.match(editor, /if \(key === 'duty'\) return typeof p\.duty === 'boolean' \? p\.duty : fallback/);
  assert.match(editor, /key === 'dutyManagement' && typeof overrides\.duty === 'boolean'/);
  const open = section(html, "function openPermissionsModal", "function closePermissionsModal");
  assert.match(open, /perm_p_dutyManagement.*dutyManagement/);
  const save = section(html, "async function saveTeacherPermissions()", "/* ============ Custom Users ============ */");
  assert.match(save, /nextPermissions\.duty = document\.getElementById\('perm_p_duty'\)\.checked/);
  assert.match(save, /nextPermissions\.dutyManagement = document\.getElementById\('perm_p_dutyManagement'\)\.checked/);
  assert.match(save, /dutyManagement: nextPermissions\.dutyManagement/);
});

test("the admin-panel Duty tab requires dutyManagement, never the daily assignment", () => {
  const policy = section(html, "function canAccessAdminTab(key, user = activeUser)", "function grantTemporaryAdminAuth()");
  assert.match(policy, /if \(key === 'duty'\) return permissions\.dutyManagement === true/);
  assert.doesNotMatch(policy, /key === 'duty'.{0,100}permissions\.duty === true/);
  const defaults = section(adminDefaults, "const ADDITIONAL_ADMIN_PERMISSION_DEFAULTS", "/** Apply explicit");
  assert.match(defaults, /duty: false, dutyManagement: true/);
  const projection = section(adminDefaults, "for (const key of Object.keys(ADDITIONAL_ADMIN_PERMISSION_DEFAULTS))", "return result;");
  assert.match(projection, /key === "duty" && typeof permissions\.duty === "boolean"/);
  assert.match(projection, /key === "dutyManagement" && typeof overrides\.duty === "boolean"/);
  const permissionKeys = section(html, "function getAssignedAdminPermissionKeys(user = activeUser)", "function getSingleAdminPermission(");
  assert.match(permissionKeys, /key === 'duty' \? permissions\.dutyManagement === true/);
});

test("daily duty applies every school day and does not depend on weekly dutyToday", () => {
  const duty = section(html, "function canManageDuty(user = activeUser)", "/* ============ Unified Duty Period Buttons ============ */");
  assert.match(duty, /user\.permissions\?\.dutyManagement === true/);
  assert.match(duty, /function isTeacherAssignedToDutyToday/);
  assert.match(duty, /if \(user\.permissions\?\.duty === true\) return SCHOOL_DAYS\.includes\(weekday\)/);
  assert.match(duty, /if \(user\.permissions\?\.dutyToday === false\) return false/);
  assert.match(duty, /return isTeacherOnDutyToday\(user\.name\)/);
  assert.match(duty, /function isWithinDutySchoolDay/);
  assert.match(duty, /now <= lastEnd \+ 30/);
  assert.match(duty, /function canTeacherUseDutyModule/);
});

test("the home duty card matches existing reporting access without granting management-only access", () => {
  const refresh = section(html, "function refreshDutyDashboardCard()", "function openDutyView()");
  assert.match(refresh, /const assignedTeacher = canTeacherUseDutyModule\(activeUser\)/);
  assert.match(refresh, /const adminBypass = canBypassDutyPeriodWindow\(activeUser\)/);
  assert.match(refresh, /const show = \(adminBypass \|\| assignedTeacher\) && !distronDashboardStagePending\(10000\)/);
  assert.doesNotMatch(refresh, /canManageDuty/);

  const open = section(html, "function openDutyView()", "function closeDutyView()");
  assert.match(open, /canBypassDutyPeriodWindow\(activeUser\)/);
  assert.match(open, /canTeacherUseDutyModule\(activeUser\)/);
  assert.doesNotMatch(open, /canManageDuty/);

  const periodRenderer = section(html, "function renderDutyPeriods()", "/* ============ NAVIGATE TO SEPARATE DUTY CLASSES VIEW");
  assert.match(periodRenderer, /canBypassDutyPeriodWindow\(activeUser\)/);
  assert.doesNotMatch(periodRenderer, /canManageDuty/);

  const selectPeriod = section(html, "function selectDutyPeriod(period)", "function toggleDutyClassSelection(btn)");
  assert.match(selectPeriod, /canBypassDutyPeriodWindow\(activeUser\)/);
  assert.doesNotMatch(selectPeriod, /canManageDuty/);

  const schedule = section(html, "function startDistronDashboardStages()", "function renderAuthenticatedDashboardShell()");
  assert.match(schedule, /schedule\(10000,[\s\S]*refreshDutyDashboardCard\(\)/);
});

test("only duty managers can edit settings, review the administrative log, and export it", () => {
  const settings = section(html, "async function saveDutySettings()", "function renderDutyAdminReview()");
  assert.match(settings, /if \(!canManageDuty\(activeUser\)\)/);
  const panel = section(html, "function initDutyAdminPanel()", "async function saveDutySettings()");
  assert.match(panel, /if \(!canManageDuty\(activeUser\)\)/);
  const reviewList = section(html, "function renderDutyAdminReview()", "async function updateDutyRecordStatus(sel)");
  assert.match(reviewList, /if \(!canManageDuty\(activeUser\)\)/);
  const review = section(html, "async function updateDutyRecordStatus(sel)", "function exportDutyReportsCSV()");
  assert.match(review, /if \(!canManageDuty\(activeUser\)\)/);
  assert.doesNotMatch(review, /permissions\?\.duty\s*;/);
  const exportReport = section(html, "function exportDutyReportsCSV()", "</script>");
  assert.match(exportReport, /if \(!canManageDuty\(activeUser\)\)/);
});

test("daily and weekly duty flags authorize reporting only inside the assigned open period", () => {
  const eligible = section(dutyPolicy, "export function isDutyReportEligibleOnDay", "function omanDateParts");
  assert.doesNotMatch(eligible, /dutyManagement/);
  assert.match(eligible, /if \(permissions\.duty === true\) return true/);
  assert.match(eligible, /permissions\.dutyToday === false/);
  const periodStart = dutyPolicy.indexOf("export function canReadDutyReportPeriod");
  assert.notEqual(periodStart, -1);
  const period = dutyPolicy.slice(periodStart);
  assert.doesNotMatch(period, /dutyManagement/);
  assert.match(period, /permissions\.duty !== true && assignedDutyDay/);
  assert.match(period, /current\.minutes >= start \+ grace && current\.minutes <= end/);
  const server = section(timetable, "async hasDutyReportAccess", "async canReadDutyReportContext");
  assert.doesNotMatch(server, /permissions\.dutyManagement/);
  assert.match(server, /if \(!checkCurrentDay\) return true/);
});

test("duty management alone cannot use the timetable context required to submit a duty report", () => {
  const eligible = section(dutyPolicy, "export function isDutyReportEligibleOnDay", "function omanDateParts");
  assert.doesNotMatch(eligible, /permissions\.dutyManagement === true/);
  const periodStart = dutyPolicy.indexOf("export function canReadDutyReportPeriod");
  assert.notEqual(periodStart, -1);
  const period = dutyPolicy.slice(periodStart);
  assert.doesNotMatch(period, /permissions\.dutyManagement === true/);
});

test("duty report data is schoolwide for managers and own-submission-only for reporters", () => {
  const dutyStart = appDataPolicy.indexOf('if (table === "duty_reports")');
  const dutyEnd = appDataPolicy.indexOf("\n  }\n\n  return false;", dutyStart);
  assert.notEqual(dutyStart, -1);
  assert.notEqual(dutyEnd, -1);
  const policy = appDataPolicy.slice(dutyStart, dutyEnd);
  assert.match(policy, /permissions\.dutyManagement === true/);
  assert.match(policy, /row\.reported_by[\s\S]*principal\.name/);
  assert.doesNotMatch(policy, /permissions\.duty === true &&[\s\S]*classes\.has/);
});


// Execute the real inline duty handlers against synthetic data, not a school database.
function dutyHarness() {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) {
      const classes = new Set(["hidden"]);
      nodes.set(id, { textContent: "", innerHTML: "", classList: {
        add: key => classes.add(key),
        remove: key => classes.delete(key),
        contains: key => classes.has(key),
        toggle: (key, force) => force ? classes.add(key) : classes.delete(key),
      }});
    }
    return nodes.get(id);
  };
  const state = { date: "2026-12-06", minutes: 8 * 60 + 10,
    staged: false, selected: ["1/9"], requests: [], toasts: [], saveOk: true };
  const db = { teachers: [], dutyModule: {
    subjectDays: { TestSubject: "الأحد" }, graceMinutes: 5,
    periods: [{ start: "08:00", end: "08:45" }, ...Array.from({length: 7}, () => ({start: "", end: ""}))],
    records: [],
  }};
  const dirtySets = { duty_reports: new Set() };
  const document = { getElementById: node, querySelectorAll: () =>
    state.selected.map(className => ({dataset: {className}})) };
  const logic = [
    section(html, "const SCHOOL_DAYS =", "const ADMIN_TAB_PERMISSIONS ="),
    section(html, "function dutyDayForDate(", "/* ============ DB ============ */"),
    section(html, "function normalizeDutyModule(", "/* ============ Durable Offline Storage"),
    section(html, "function isGeneralAdminUser(", "// Reserve management"),
    section(html, "function canManageDuty(", "function closeDutyView()"),
    section(html, "function dutyExpectedRows(", "function openWhatsAppSafely"),
    section(html, "function renderDutyTodayRecords()", "function initDutyAdminPanel()"),
  ].join("\n");
  return new Function("state", "db", "document", "dirtySets", 'node', "let activeUser = null, selectedDutyPeriod = 1, lastDutyMessage = ''; const appAuthSession = null; const navigator={onLine:true}; let localOnlySession=false,cloudDataLoadState='ready',cloudSaveInProgress=false,cloudRefreshInProgress=false,cloudWritesBlockedByManifestFailure=false; const window = {crypto:{randomUUID:()=>'synthetic-id'}};\n" + logic + [
    "",
    "return { setUser(user) { activeUser = user; }, refresh: refreshDutyDashboardCard,",
    "  open: openDutyView, submit: submitDutyReport, render: renderDutyTodayRecords,",
    "  periodOpen: isDutyPeriodOpen, state, db, dirtySets, node,",
    "  visible: () => !node('dutyDashboardCard').classList.contains('hidden') };",
    "function refreshMorningAssemblyLatenessCard() {}",
    "function getOmanLocalDate() { return state.date; }",
    "function omanNowParts() { return {minutes: state.minutes}; }",
    "function distronDashboardStagePending() { return state.staged; }",
    "function isAdminAuthorized() { return false; }",
    "function renderDutyPeriods() {}",
    "function showToast(message) { state.toasts.push(message); }",
    "function getTrustedDate() { return new Date(state.date + 'T04:10:00Z'); }",
    "function sortClassesList(v) { return v.slice().sort(); }",
    "function getPendingDeletes() { return []; } function setPendingDeletes() { return true; } function saveToLocalStorageSafe() { return true; } async function persistOfflineState() { return true; } function renderDutyAdminReview() {} function backToDutyPeriods() {}",
    "function queueCloudDelete() { state.requests.push('delete'); return Promise.resolve(); }",
    "function buildDutyWhatsAppMessage() { return Promise.resolve({message: 'synthetic', contextLoaded: true}); }",
    "function appAuthRequest(payload) { state.requests.push(payload.action); if(!state.saveOk) return Promise.reject(new Error('synthetic failure')); return Promise.resolve({ok:true, contextComplete:true, rows:payload.classNames.map(class_name=>({id:'synthetic-id',date_str:payload.date,day_num:payload.weekday,period:payload.period,class_name,reported_by:activeUser.name,status:'pending'}))}); }",
    "function readAppAuthToken() { return 'test-token'; }",
    "function openWhatsAppSafely() { state.requests.push('share'); }",
    "function ltrHtml(value) { return String(value); }",
    "function escapeHtml(value) { return String(value); }",
    "function setTimeout() {}",
  ].join("\n") + "\n", 
  )(state, db, document, dirtySets, node);
}

function teacher(permissions = {}) {
  return {name: "Synthetic Teacher", type: "teacher", permissions};
}

test("general and delegated full admins see and can open the existing duty card outside school hours", () => {
  for (const user of [{type:"admin", adminScope:"general", name:"Admin"}, teacher({admin:true})]) {
    const h = dutyHarness();
    h.state.date = "2026-12-04"; // Friday
    h.state.minutes = 20 * 60;
    h.setUser(user);
    h.refresh();
    assert.equal(h.visible(), true);
    assert.match(h.node("dutyDashboardTime").textContent, /صلاحية إدارية/);
    h.open();
    assert.equal(h.node("dutyView").classList.contains("hidden"), false);
    assert.deepEqual(h.state.requests, []);
  }
});

test("management-only, non-duty teachers, and logged-out users cannot see or open the reporting card", () => {
  for (const user of [null, teacher({dutyManagement:true}), {type:"admin", adminScope:"additional", name:"Limited", permissions:{dutyManagement:true}}, teacher({dutyToday:false})]) {
    const h = dutyHarness();
    h.setUser(user);
    h.db.teachers = [{name:"Synthetic Teacher", permissions:{dutyDay:"الاثنين"}}];
    h.refresh();
    assert.equal(h.visible(), false);
    h.open();
    assert.equal(h.node("dutyView").classList.contains("hidden"), true);
    assert.deepEqual(h.state.requests, []);
  }
});

test("weekly rotation, personal override, permanent duty, time limit and staged pilot remain enforced", () => {
  const h = dutyHarness();
  const user = teacher({category:"TestSubject"});
  h.setUser(user);
  h.refresh();
  assert.equal(h.visible(), false); // no hydrated teacher row yet
  h.db.teachers = [user];
  h.refresh();
  assert.equal(h.visible(), true);
  assert.equal(h.periodOpen(1), true);
  h.state.staged = true;
  h.refresh();
  assert.equal(h.visible(), false);
  h.state.staged = false;
  h.refresh();
  assert.equal(h.visible(), true);
  user.permissions.dutyDay = "الاثنين";
  h.refresh();
  assert.equal(h.visible(), false);
  user.permissions.duty = true;
  user.permissions.dutyToday = false;
  h.refresh();
  assert.equal(h.visible(), true);
  h.state.minutes = 9 * 60 + 16;
  h.refresh();
  assert.equal(h.visible(), false); // 30-minute end-of-day grace ended
  h.state.minutes = 8 * 60 + 2;
  h.refresh();
  assert.equal(h.visible(), true);
  assert.equal(h.periodOpen(1), false); // five-minute period grace
  h.state.date = "2026-12-04";
  h.refresh();
  assert.equal(h.visible(), false);
  assert.deepEqual(h.state.requests, []); // refresh/eligibility triggers no network calls
});

test("async post-login hydration refreshes the card from the existing load without a new query", () => {
  const finalize = section(html, "async function finalizeLoginState()", "function getAssignedAdminPermissionKeys(");
  assert.match(finalize, /const loaded = await loadSystemDataFromCloud\(\);[\s\S]*?if \(loaded && activeUser\) \{\s*refreshDutyDashboardCard\(\);\s*refreshVisibleDutyRecords\(\);/);
});

test("the authorized teacher can save a selected class and see its report without unrelated writes", async () => {
  const h = dutyHarness();
  const user = teacher({dutyDay:"الأحد"});
  h.setUser(user);
  h.db.teachers = [user];
  await h.submit();
  h.render();
  assert.equal(h.db.dutyModule.records.length, 1);
  assert.equal(h.db.dutyModule.records[0].className, "1/9");
  assert.equal(h.db.dutyModule.records[0].status, "pending");
  assert.equal(h.dirtySets.duty_reports.size,0);
  assert.match(h.node("dutyTodayRecords").innerHTML, /1\/9/);
  assert.deepEqual(h.state.requests, ["timetable_duty_report_replace_v1", "share"]);
  // Synthetic hydrated snapshot remains readable after a new harness/login.
  const reopened = dutyHarness();
  reopened.setUser(user);
  reopened.db.teachers = [user];
  reopened.db.dutyModule = JSON.parse(JSON.stringify(h.db.dutyModule));
  reopened.refresh();
  reopened.render();
  assert.equal(reopened.visible(), true);
  assert.match(reopened.node("dutyTodayRecords").innerHTML, /1\/9/);
  assert.deepEqual(reopened.state.requests, []);
});

test("unauthorized or failed saves do not create report records or send a lateness ledger request", async () => {
  const h = dutyHarness();
  const user = teacher({dutyDay:"الاثنين"});
  h.setUser(user);
  h.db.teachers = [user];
  await h.submit();
  assert.equal(h.db.dutyModule.records.length, 0);
  assert.deepEqual(h.state.requests, []);
  user.permissions.dutyDay = "الأحد";
  h.state.saveOk = false;
  await h.submit();
  assert.equal(h.db.dutyModule.records.length, 0);
  assert.equal(h.dirtySets.duty_reports.size, 0);
  assert.deepEqual(h.state.requests, ["timetable_duty_report_replace_v1"]);
});

test("replacing a report updates only the current reporter's local rows after the save normalizes duty data", async () => {
  const h = dutyHarness();
  const user = teacher({dutyDay:"الأحد"});
  h.setUser(user);
  h.db.teachers = [user];
  h.db.dutyModule.records = [
    {id:"previous-own", date:h.state.date, period:1, reportedBy:user.name, className:"2/9"},
    {id:"other-teacher", date:h.state.date, period:1, reportedBy:"Other Synthetic Teacher", className:"3/9"},
    {id:"other-period", date:h.state.date, period:2, reportedBy:user.name, className:"4/9"},
  ];
  await h.submit();
  assert.deepEqual(h.db.dutyModule.records.map(r => r.id), ["other-teacher", "other-period", "synthetic-id"]);
  assert.deepEqual(h.state.requests, ["timetable_duty_report_replace_v1", "share"]);
  h.render();
  assert.doesNotMatch(h.node("dutyTodayRecords").innerHTML, /3\/9/);
  h.setUser({type:"admin", adminScope:"general", name:"Admin"});
  h.render();
  assert.match(h.node("dutyTodayRecords").innerHTML, /3\/9/);
});
