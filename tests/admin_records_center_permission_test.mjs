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

test("School Day Pulse and reserve report match the exact mobile-first brief", () => {
  const fullHtml = html;
  const pulseStart = centerScript.indexOf("function pulseData()");
  const pulseEnd = centerScript.indexOf("\nfunction pulseMetricIcon", pulseStart);
  assert.ok(pulseStart >= 0 && pulseEnd > pulseStart);
  const source = centerScript.slice(pulseStart, pulseEnd);
  assert.match(centerScript, /tab\(['"]studstats['"]\)\s*&&\s*db\.attendance/);
  assert.match(centerScript, /tab\(['"]behaviorstats['"]\)\s*&&\s*db\.behaviors/);
  assert.match(centerScript, /normalizeBehaviorRecord/);
  assert.match(source, /attendanceDenominator/);
  assert.match(source, /attendanceComplete/);
  assert.match(source, /yesterdayAttendanceComplete/);
  assert.match(source, /teacherLatenessAccess:rep\('reportDutyTeacherLateness'\)\|\|adminCenterReportScope/);
  assert.match(source, /teacherAbsenceAccess:rep\('reportSubstitutionDistribution'\)\|\|adminCenterReportScope/);
  assert.match(source, /todayData\.attendanceSessions\.forEach\(function\(session\)/);
  assert.doesNotMatch(source, /pulsePeriodNumber\(session\.period\)!==periodNo/);
  assert.match(source, /ready:classNames\.length>0/);
  assert.match(source, /title:'انتهى اليوم الدراسي'/);
  assert.match(source, /انتهى اليوم الدراسي عند/);
  assert.doesNotMatch(source, /توجد أوقات متداخلة أو غير مرتبة/);

  const viewStart = centerScript.indexOf("function pulseView(");
  const viewEnd = centerScript.indexOf("\nfunction pulseDetailMeta(", viewStart);
  assert.ok(viewStart >= 0 && viewEnd > viewStart);
  const view = centerScript.slice(viewStart, viewEnd);
  assert.equal((view.match(/pulseMetricCard\('/g) || []).length, 6);
  for (const label of ["الغياب الطلابي", "حالات التسرب", "الملاحظات السلوكية", "المعلمون المتأخرون عن الحصص", "المعلمون الغائبون", "رصد الغياب للصفوف"]) assert.ok(view.includes(label));
  assert.match(view, /نسبة الغياب اليوم/);
  assert.match(view, /نسبة الغياب أمس/);
  assert.doesNotMatch(view, /رحلة الحصص|THE SCHOOL DAY|arc-pulse-timeline|المصدر:/);
  assert.match(view, /انتهى اليوم الدراسي/);
  assert.match(view, /يكفي حفظ رصد الغياب في أي حصة/);
  assert.match(centerScript, /function pulseMetricIcon\(key\)/);
  const cardStart = centerScript.indexOf("function pulseMetricCard(");
  const cardEnd = centerScript.indexOf("\nfunction pulseTeacherLatenessSnapshot", cardStart);
  const card = centerScript.slice(cardStart, cardEnd);
  assert.match(card, /pulseMetricIcon\(detailKey\)/);
  assert.match(card, /--pulse-start:/);
  assert.match(card, /arc-pulse-card-comparison/);
  assert.doesNotMatch(centerScript, /\.arc-pulse-card-comparison\s*,[\s\S]{0,400}display:none/);
  assert.doesNotMatch(centerScript, /arc-pulse-card:nth-child\(1\)/);
  assert.doesNotMatch(card, /المصدر:|arc-pulse-card-source/);
  assert.doesNotMatch(card, /disabled aria-disabled/);
  assert.match(card, /aria-label="التفاصيل غير متاحة ضمن الصلاحية"/);

  const detailStart = centerScript.indexOf("function detail(key,silentRefresh)");
  const detailEnd = centerScript.indexOf("\nfunction reportDateDefaults", detailStart);
  const detail = centerScript.slice(detailStart, detailEnd);
  assert.match(detail, /الصفوف التي لم ترصد/);
  assert.match(detail, /الحصص التي تم الرصد فيها/);
  assert.match(detail, /لم يُحفظ رصد الغياب لهذا الصف في أي حصة/);
  assert.match(detail, /المعلم المكلف بالاحتياط:/);
  assert.match(detail, /المعلم المناوب المبلّغ:/);
  assert.match(detail, /pulseDetailTable\(\['اسم الطالب','الصف والشعبة','الحصص المرصودة'/);
  assert.match(detail, /pulseCollectSchoolYearEscapeRows\(schoolYear\.start,pulse\.date\)/);
  assert.match(detail, /تفاصيل التسرب اليوم/);
  assert.match(detail, /حصص التسرب \(اليوم\)/);
  assert.match(detail, /عدد مرات التسرب في العام الدراسي/);
  assert.match(detail, /pulseDetailTable\(\['اسم الطالب','الصف والشعبة','الحصة','نوع السلوك'/);
  assert.match(detail, /مدة التأخير حتى توثيق البلاغ/);
  assert.match(detail, /pulseLatenessDuration\(r,pulse\.date\)/);
  assert.match(detail, /تُحسب المدة من بداية الحصة المحفوظة/);
  assert.match(centerScript, /function pulseLatenessDuration\(row,date\)/);
  assert.match(centerScript, /إجمالي السجلات المعروضة:/);
  assert.match(centerScript, /teacherLate.*arc-pulse-detail-row/);
  assert.doesNotMatch(centerScript, /tools\.id='arcPulseMeta'/);
  assert.match(centerScript, /title\.style\.display=pulseHeader\?'none'/);
  assert.match(detail, /body\.innerHTML=content\+pulseDetailMeta\(src,updated,note\)/);
  assert.match(centerScript, /function pulseDetailMeta\(source,updated,note\)/);
  assert.match(centerScript, /data-detail-theme/);
  assert.match(centerScript, /background:#f8fafc!important/);
  assert.match(centerScript, /section>header\{margin:0 0 14px!important[\s\S]*?background:#f8fafc!important;color:#0f172a!important/);
  assert.match(centerScript, /arc-pulse-detail-row\{background:#fff!important;color:#0f172a!important/);
  assert.match(centerScript, /height:5px/);
  assert.match(centerScript, /#FBBF24/);
  assert.match(centerScript, /#0B192C/);
  assert.match(centerScript, /#064E3B/);

  const timerStart = centerScript.indexOf("function pulseStartClock()");
  const timerEnd = centerScript.indexOf("\nfunction pulseFormatClock", timerStart);
  const timer = centerScript.slice(timerStart, timerEnd);
  assert.match(timer, /setInterval\([\s\S]*?15000\)/);
  assert.match(timer, /document\.hidden/);
  assert.doesNotMatch(timer, /appAuthRequest|fetch\s*\(|DutyTeacherLatenessReport/);
  assert.match(centerScript, /function reportsView\(\)\{pulseStopClock\(\)/);
  assert.match(centerScript, /function statsView\(\)\{\s*pulseStopClock\(\)/);

  const reserveRenderStart = fullHtml.indexOf("function renderSubstitutionDistributionReport()");
  const reserveRenderEnd = fullHtml.indexOf("async function loadSubstitutionDistributionReport", reserveRenderStart);
  assert.ok(reserveRenderStart >= 0 && reserveRenderEnd > reserveRenderStart);
  const reserveRender = fullHtml.slice(reserveRenderStart, reserveRenderEnd);
  assert.match(reserveRender, /reserveDistributionSpecialty/);
  assert.match(reserveRender, /sort\(\(a,b\)=>b\.localeCompare\(a\)\)/);
  assert.match(reserveRender, /arc-reserve-mobile-lesson/);
  assert.match(reserveRender, /سبب الغياب:/);
  assert.doesNotMatch(reserveRender, /row\.absenceReason\|\|row\.reason/);
  assert.match(reserveRender, /المعلم الغائب:/);
  assert.match(reserveRender, /arc-reserve-day-group/);
  assert.match(fullHtml, /color-scheme:light!important/);
  assert.match(fullHtml, /border-bottom:5px dotted/);
  assert.match(fullHtml, /window\.printSchoolwideReserveDistributionReport\(pages\)/);
  assert.match(fullHtml, /function adminReportHostElement\(id\)[\s\S]*?activeCopy/);
  assert.match(fullHtml, /printRows=reserveDistributionReportRows\.filter/);
});
test("teacher lateness duration uses the saved period start and Muscat-local ledger timestamp", () => {
  const start = centerScript.indexOf("function pulseLatenessDuration(row,date)");
  const end = centerScript.indexOf("\nfunction detail(key,silentRefresh)", start);
  assert.ok(start >= 0 && end > start, "Could not isolate the lateness duration helper");
  const helper = centerScript.slice(start, end);
  const run = (row, date, periods) => vm.runInNewContext(
    helper + "\npulseLatenessDuration(row,date);",
    {
      row, date,
      dutyData: () => ({ periods }),
      toMinutes: value => {
        if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
        const [hour, minute] = value.split(":").map(Number);
        return hour * 60 + minute;
      },
      pulsePeriodNumber: value => Number(String(value || "").match(/\d+/)?.[0] || 0)
    }
  );
  const periods = [{ start: "08:10" }, { start: "09:05" }];
  assert.equal(run({ period: 2, created_at: "2026-12-01T05:11:00.000Z" }, "2026-12-01", periods), "6 دقائق");
  assert.equal(run({ period: 2, created_at: "2026-12-01T05:11:00.000Z" }, "2026-12-01", []), "غير متاح لعدم اكتمال التوقيت");
  assert.equal(run({ period: 2, created_at: "2026-12-01T05:11:00.000Z" }, "2026-12-02", periods), "غير متاح لاختلاف تاريخ التوثيق");
  assert.equal(run({ period: 2, created_at: "2026-12-01T05:02:00.000Z" }, "2026-12-01", periods), "قبل بداية الحصة بـ 3 دقائق");
  assert.equal(run({ period: 2, created_at: "2026-12-01T05:11:00.000Z" }, "2026-12-01", []), "غير متاح لعدم اكتمال التوقيت");
});

test("daily absence rate uses the full school roster while clearly exposing incomplete class coverage", () => {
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
test("School Day Pulse percentages count affected students once and show an explicit daily trend", () => {
  const start = centerScript.indexOf("function pulseUniqueStudentCount(");
  const end = centerScript.indexOf("\nfunction pulseMetricIcon", start);
  assert.ok(start >= 0 && end > start, "Could not isolate School Day Pulse metric helpers");
  const helpers = centerScript.slice(start, end);
  const uniqueCount = vm.runInNewContext(
    helpers + "\npulseUniqueStudentCount(rows);",
    { rows: [
      { className: "9/1", name: "طالب أ" },
      { className: "9/1", name: "طالب أ" },
      { className: "9/1", name: "طالب ب" },
      { className: "9/2", name: "طالب أ" }
    ] }
  );
  assert.equal(uniqueCount, 3, "A student with several records in the same class counts once");
  const rate = vm.runInNewContext(helpers + "\npulseMetricRate(24,1000,true);");
  assert.equal(rate, 2.4, "The percentage must use the entire school roster");
  const unavailableRate = vm.runInNewContext(helpers + "\npulseMetricRate(24,0,true);");
  assert.equal(unavailableRate, null, "A missing denominator must not fabricate a percentage");
  const down = vm.runInNewContext(helpers + "\npulseMetricComparisonMarkup(24,30,2.4,3.0,'طالباً',true,true,true);");
  assert.match(down, /is-down/);
  assert.match(down, /نسبة أمس 3.0%/);
  assert.match(down, /انخفاض/);
  const up = vm.runInNewContext(helpers + "\npulseMetricComparisonMarkup(35,30,3.5,3.0,'طالباً',true,true,false);");
  assert.match(up, /is-up/);
  assert.match(up, /ارتفاع/);
  assert.match(up, /مقارنة أولية/);
  const steady = vm.runInNewContext(helpers + "\npulseMetricComparisonMarkup(30,30,3.0,3.0,'طالباً',true,true,true);");
  assert.match(steady, /is-steady/);
});
test("School Day Pulse uses framed large numbers and soft teacher detail windows", () => {
  assert.ok(centerScript.includes("clear framed metrics and light detail sheets"));
  assert.ok(centerScript.includes("#adminRecordsCenterModal.arc-pulse-mode .arc-pulse-card-value{display:flex!important"));
  assert.ok(centerScript.includes("#adminRecordsCenterModal.arc-pulse-mode .arc-pulse-card-value:before,#adminRecordsCenterModal.arc-pulse-mode .arc-pulse-card-value:after{display:none!important"));
  assert.ok(centerScript.includes("linear-gradient(112deg,#315d71,#54858a)") && centerScript.includes("teacherLate"));
  assert.ok(centerScript.includes("linear-gradient(112deg,#315d71,#54858a)") && centerScript.includes("teacherAbsence"));
  assert.ok(centerScript.includes(".arc-pulse-trend.is-up"));
  assert.ok(centerScript.includes(".arc-pulse-trend.is-down"));
});
test("all-day class coverage counts a saved attendance snapshot from any period", () => {
  const start = centerScript.indexOf("function pulseFormatClock(");
  const end = centerScript.indexOf("\nfunction pulseMetricIcon", start);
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
  const periods = [{ start: "07:10", end: "07:50" }, { start: "07:50", end: "08:30" }];
  const run = db => vm.runInNewContext(source + "\npulseData();", {
    db,
    omanNowParts: () => ({ weekday: "Tuesday", minutes: 430 }),
    getOmanLocalDate: () => "2026-12-01",
    getTrustedDate: () => new Date("2026-12-01T06:00:00.000Z"),
    dutyData: () => ({ periods }),
    toMinutes: value => {
      if (typeof value !== "string" || !/^\d{2}:\d{2}$/.test(value)) return null;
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
  assert.deepEqual(Array.from(firstSnapshot.currentAttendance.observed, row => row.className), ["9/1", "9/2"]);
  assert.deepEqual(Array.from(firstSnapshot.currentAttendance.pending), []);
  assert.equal(firstSnapshot.currentAttendance.total, 2);
  assert.equal(firstSnapshot.currentAttendance.lastUpdated, "2026-12-01T04:00:00.000Z");

  const updatedDb = structuredClone(baseDb);
  updatedDb.attendance["today_9_1_p1"] = {
    date: "2026-12-01", className: "9/1", period: 1, teacher: "المعلم أ",
    timestamp: "2026-12-01T06:12:00.000Z", records: { "طالب 1": { status: "absent" } }
  };
  const secondSnapshot = run(updatedDb);
  assert.deepEqual(Array.from(secondSnapshot.currentAttendance.observed, row => row.className), ["9/1", "9/2"]);
  assert.deepEqual(Array.from(secondSnapshot.currentAttendance.pending), []);
  assert.equal(secondSnapshot.currentAttendance.lastUpdated, "2026-12-01T06:12:00.000Z");
});
test("school-day pulse schedule state includes morning assembly and saved school periods", () => {
  const start = centerScript.indexOf("function pulseFormatClock(");
  const end = centerScript.indexOf("\nfunction pulseMetricCard", start);
  assert.ok(start >= 0 && end > start, "Could not isolate pulseData");
  const source = centerScript.slice(start, end);

  const periods = [
    ["07:10", "07:45"], ["07:45", "08:25"], ["08:25", "09:05"],
    ["09:05", "09:45"], ["10:05", "10:40"], ["10:40", "11:25"],
    ["11:25", "12:00"], ["11:25", "12:00"]
  ].map(([start, end]) => ({ start, end }));
  const run = (minutes, weekday = "Tuesday", configured = periods) => {
    const sandbox = {
      omanNowParts: () => ({ weekday, minutes }),
      getOmanLocalDate: () => "2026-12-01",
      getTrustedDate: () => new Date("2026-12-01T06:00:00Z"),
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
      sortClassesList: values => values,
      Intl, Map, Set, Object, Array, Math, String, Number
    };
    return vm.runInNewContext(source + "\npulseData();", sandbox);
  };

  const before = run(419);
  assert.equal(before.state.kind, "before");
  assert.equal(before.state.next.label, "الطابور الصباحي");
  assert.equal(before.state.next.startLabel, "7:00 ص");
  assert.equal(before.periods.length, 8);
  assert.equal(before.periods[0].status, "upcoming");

  const assembly = run(420);
  assert.equal(assembly.state.kind, "current");
  assert.equal(assembly.state.period.number, 0);
  assert.equal(assembly.state.period.label, "الطابور الصباحي");
  assert.equal(assembly.periods[0].status, "current");

  const firstPeriod = run(430);
  assert.equal(firstPeriod.state.kind, "current");
  assert.equal(firstPeriod.state.period.number, 1);
  assert.equal(firstPeriod.state.period.startLabel, "7:10 ص");
  assert.equal(firstPeriod.periods[1].status, "current");

  const recess = run(585);
  assert.equal(recess.state.kind, "break");
  assert.equal(recess.periods[4].status, "done");
  assert.equal(recess.periods[5].status, "upcoming");

  const fifthPeriod = run(605);
  assert.equal(fifthPeriod.state.kind, "current");
  assert.equal(fifthPeriod.state.period.number, 5);

  const afterLast = run(721);
  assert.equal(afterLast.state.kind, "finished");
  assert.equal(afterLast.state.title, "انتهى اليوم الدراسي");
  assert.ok(afterLast.periods.every(period => period.status === "done"));
  assert.equal(afterLast.periods.filter(period => period.number === 7).length, 1);

  const weekend = run(605, "Friday");
  assert.equal(weekend.state.kind, "closed");
  assert.ok(weekend.periods.every(period => period.status === "scheduled"));

  const noSchedule = run(605, "Tuesday", []);
  assert.equal(noSchedule.state.kind, "pending");
  assert.equal(noSchedule.periods.length, 0);

  const overlapping = run(465, "Tuesday", [
    { start: "07:00", end: "07:50" },
    { start: "07:40", end: "08:20" }
  ]);
  assert.equal(overlapping.state.kind, "pending");
  assert.equal(overlapping.state.title, "الحصة الحالية غير محددة");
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
  const authStart = html.indexOf("function isAdminAuthorized()");
  const authEnd = html.indexOf("\\n}", authStart);
  assert.ok(authStart >= 0 && authEnd > authStart, "Could not isolate the administrative authorization helper");
  const authFunction = html.slice(authStart, authEnd + 2);
  assert.match(authFunction, /if \\(isGeneralAdminUser\\(\\) \\|\\| isAdditionalAdminUser\\(\\)\\) return true;/);
  assert.match(authFunction, /temporaryAdminAuthUntil > Date\\.now\\(\\)/);
  assert.doesNotMatch(authFunction, /sessionStorage\\s*\\.\\s*getItem\\s*\\(/);
  assert.ok(centerScript.includes("function close(){if(!modal)return;delete window.__arcReportRange;window.__arcReportHostPrefix='';delete window.__arcAttendanceReportIndex;delete window.__arcAttendanceReportOwner;restoreRepPanel();modal.classList.add('hidden');document.body.style.overflow='';document.getElementById('dashboardSelectionView')?.classList.remove('hidden');view='hub';if(typeof refreshReportPanelsVisibility==='function')refreshReportPanelsVisibility();}"));
});

test("closing the records center removes report ownership and scoped access at runtime", () => {
  const closeSource = centerScript.match(/function close\(\)\{[^\n]*\}/)?.[0];
  const scopeStart = html.indexOf("function isAdminRecordsCenterScopedAccess(user = activeUser)");
  const scopeEnd = html.indexOf("\n// Statistics are separately granted", scopeStart);
  assert.ok(closeSource && scopeStart >= 0 && scopeEnd > scopeStart);
  let hidden = false, dashboardShown = false, restored = 0, refreshed = 0;
  const user = {permissions: {adminRecords: true}};
  const modal = {classList: {
    contains: key => key === "hidden" && hidden,
    add: key => { assert.equal(key, "hidden"); hidden = true; }
  }};
  const window = {__arcReportRange: {}, __arcReportHostPrefix: "arc",
    __arcAttendanceReportIndex: {}, __arcAttendanceReportOwner: {}};
  const document = {body: {style: {overflow: "hidden"}}, getElementById: id =>
    id === "adminRecordsCenterModal" ? modal : id === "dashboardSelectionView" ?
      {classList: {remove: key => {assert.equal(key, "hidden"); dashboardShown = true;}}} : null};
  const ctx = vm.createContext({window, document, modal, activeUser: user, view: "reports",
    isGeneralAdminUser: () => false, restoreRepPanel: () => restored++,
    refreshReportPanelsVisibility: () => { assert.equal(hidden, true); refreshed++; }});
  vm.runInContext(html.slice(scopeStart, scopeEnd) + "\n" + closeSource, ctx);
  assert.equal(vm.runInContext("isAdminRecordsCenterScopedAccess()", ctx), true);
  vm.runInContext("close()", ctx);
  assert.equal(vm.runInContext("isAdminRecordsCenterScopedAccess()", ctx), false);
  assert.equal(vm.runInContext("view", ctx), "hub");
  assert.equal(window.__arcReportHostPrefix, "");
  for (const key of ["__arcReportRange", "__arcAttendanceReportIndex", "__arcAttendanceReportOwner"]) {
    assert.equal(Object.hasOwn(window, key), false, key + " must be cleared on close");
  }
  assert.equal(document.body.style.overflow, "");
  assert.equal(dashboardShown, true);
  assert.equal(restored, 1);
  assert.equal(refreshed, 1);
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
  assert.match(html, /go\(window\.substitutionArchiveOnlyMode===true\?'archive':'date',false\)/);
  assert.match(html, /window\.substitutionArchiveOnlyMode===true\|\|current==='hub'\|\|current==='date'/);
  assert.match(html, /if\(window\.substitutionArchiveOnlyMode===true\)\{if\(section\)section\.classList\.add\('hidden'\);return;\}/);
  assert.match(html, /const archiveOnly=window\.substitutionArchiveOnlyMode===true;[\s\S]*?departmentCard\.classList\.toggle\('hidden',archiveOnly\|\|!/);
});


test("School Day Pulse calculates today's escape totals and academic-year counts from saved records", () => {
  const helperStart = centerScript.indexOf("function pulseSchoolYearRange(");
  const helperEnd = centerScript.indexOf("\nfunction pulseEnglishDigits", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "Could not locate school-year escape aggregation helpers");
  const helper = centerScript.slice(helperStart, helperEnd);
  const records = {
    first: { date:"2026-09-02", className:"9/1", period:1, records:{ "طالب أ":"escape" } },
    second: { date:"2026-09-02", className:"9/1", period:3, records:{ "طالب أ":{status:"escape"} } },
    prior: { date:"2026-09-12", className:"9/1", period:1, records:{ "طالب أ":"escape" } },
    todayFirst: { date:"2026-10-03", className:"9/1", period:2, records:{ "طالب أ":"escape" } },
    todaySecond: { date:"2026-10-03", className:"9/1", period:4, records:{ "طالب أ":"escape" } },
    duplicateSameEvent: { date:"2026-10-03", className:"9/1", period:4, records:{ "طالب أ":{status:"escape"} } },
    sameStudentOtherClass: { date:"2026-10-03", className:"9/2", period:1, records:{ "طالب أ":"escape" } },
    todayOtherStudent: { date:"2026-10-03", className:"9/1", period:5, records:{ "طالب ب":"escape" } },
    beforeSchoolYear: { date:"2026-08-31", className:"9/1", period:6, records:{ "طالب أ":"escape" } },
    future: { date:"2026-10-04", className:"9/1", period:7, records:{ "طالب أ":"escape" } }
  };
  const result = vm.runInNewContext(
    helper + "\npulseCollectSchoolYearEscapeRows('2026-09-01','2026-10-03',records);",
    {
      records,
      tab: () => true,
      parseAttendanceKey: () => ({ date:"", className:"", period:0 }),
      dateKey: (key, session) => session.date || "",
      pulsePeriodNumber: value => Number(value || 0),
      periodNamesMap: { 1:"الحصة الأولى", 2:"الحصة الثانية", 3:"الحصة الثالثة", 4:"الحصة الرابعة", 5:"الحصة الخامسة" }
    }
  );
  assert.equal(result.length, 3, "Only students with escape records today should be shown");
  assert.equal(result[0].name, "طالب أ");
  assert.equal(result[0].className, "9/1");
  assert.equal(result[0].todayCount, 2, "Students with more escape lessons today should appear first");
  assert.equal(result[0].annualCount, 5, "The annual count must include saved events from the school-year start through today");
  assert.deepEqual(Array.from(result[0].todayPeriods), ["الحصة الثانية", "الحصة الرابعة"]);
  assert.equal(result[1].name, "طالب ب");
  assert.equal(result[2].className, "9/2", "The same student in a different class must remain a separate class record");
  assert.equal(result[2].annualCount, 1);
});
test("School Day Pulse exposes all three daily ratios against total school population and gives a relative comparison", () => {
  assert.match(centerScript, /pulseMetricRateMarkup\(absenceRate,'نسبة الغياب اليوم',p\.attendanceDenominator\)/);
  assert.match(centerScript, /pulseMetricRateMarkup\(escapeRate,'نسبة التسرب اليوم',p\.attendanceDenominator\)/);
  assert.match(centerScript, /pulseMetricRateMarkup\(behaviorRate,'نسبة الملاحظات السلوكية اليوم',p\.attendanceDenominator\)/);
  assert.ok(centerScript.includes("من أصل '+population.toLocaleString('en-US')+' طالباً"));
  assert.match(centerScript, /نسبة الغياب أمس/);
  assert.match(centerScript, /نسبة التسرب أمس/);
  assert.match(centerScript, /نسبة الملاحظات السلوكية أمس/);
  assert.match(centerScript, /relativePart=Number\(yesterdayCount\)>0/);
  assert.match(centerScript, /أعلى من أمس/);
  assert.match(centerScript, /أقل من أمس/);
});

test("School Day Pulse restores a high-contrast framed metric number and readable detail palettes", () => {
  const styleStart = centerScript.indexOf("School Day Pulse visual contrast correction 2026-12-02");
  assert.ok(styleStart >= 0, "Missing the final contrast correction that overrides the legacy unframed-number rules");
  const style = centerScript.slice(styleStart);
  assert.match(style, /arc-pulse-card-value[\s\S]*?border:2px solid #c5d5df!important[\s\S]*?background:linear-gradient\(180deg,#ffffff 0%,#f4f8fa 100%\)!important/);
  assert.match(style, /arc-pulse-number[\s\S]*?color:#173f56!important[\s\S]*?font-size:clamp\(37px,4\.4vw,48px\)!important/);
  assert.match(style, /arc-pulse-rate-value[\s\S]*?background:#eaf2f6!important;color:#183f56!important/);
  assert.match(style, /teacherLate[\s\S]*?background:#f5f8fa!important[\s\S]*?color:#203648!important/);
  assert.match(style, /teacherAbsence[\s\S]*?background:#eaf3ed!important[\s\S]*?color:#315b40!important/);
  assert.match(style, /classCoverage[\s\S]*?background:#e6f0f3!important[\s\S]*?color:#244c60!important/);
  assert.match(style, /arc-pulse-card-value\{flex-direction:column!important/);
  assert.match(style, /arc-pulse-detail-row-head>strong[\s\S]*?font-size:14px!important/);
  assert.match(style, /arc-pulse-detail-row-fields>span[\s\S]*?font-size:11px!important/);
  assert.doesNotMatch(style, /arc-pulse-card-value\{[^}]*background:transparent!important/);
});

test("School Day Pulse shows unrecorded classes first and renders today's escape list with school-year totals", () => {
  const detailStart = centerScript.indexOf("function detail(key,silentRefresh)");
  const detailEnd = centerScript.indexOf("\nfunction reportDateDefaults", detailStart);
  assert.ok(detailStart >= 0 && detailEnd > detailStart);
  const detail = centerScript.slice(detailStart, detailEnd);
  const coverageStart = detail.indexOf("}else if(key==='classCoverage')");
  const coverageEnd = detail.indexOf("body.innerHTML=content", coverageStart);
  const coverage = detail.slice(coverageStart, coverageEnd);
  assert.ok(coverage.indexOf("الصفوف التي لم ترصد") < coverage.indexOf("الصفوف المرصودة"));
  assert.match(detail, /تفاصيل التسرب اليوم/);
  assert.match(detail, /pulseCollectSchoolYearEscapeRows\(schoolYear\.start,pulse\.date\)/);
  assert.match(detail, /حصص التسرب \(اليوم\)/);
  assert.match(detail, /عدد مرات التسرب في العام الدراسي/);
  assert.match(detail, /localStorageFallbackSnapshot/);
  assert.doesNotMatch(detail, /تفاصيل التسرب خلال الفصل الدراسي/);
  assert.match(centerScript, /function pulseSchoolYearRange\(today\)/);
  assert.match(centerScript, /function pulseCollectSchoolYearEscapeRows\(schoolYearStart,today,source\)/);
  assert.match(centerScript, /records=source&&typeof source==='object'\?source:\(db\.attendance\|\|\{\}\)/);
});
test("School Day Pulse converts Arabic and Eastern Arabic numerals to English in visible KPI and detail text", () => {
  const helperStart = centerScript.indexOf("function pulseEnglishDigits(");
  const helperEnd = centerScript.indexOf("\nfunction pulseLatinizeTextNodes", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "Missing the isolated English-digit formatter");
  const helper = centerScript.slice(helperStart, centerScript.indexOf("\nfunction pulseMetricRate", helperEnd));
  const converted = vm.runInNewContext(helper + "\npulseEnglishDigits('١٢٨ طالباً · ٧٫٥% · ۱۲۳');");
  assert.equal(converted, "128 طالباً · 7.5% · 123");
  assert.match(centerScript, /pulseLatinizeTextNodes\(b\.querySelector\('\.arc-pulse-kpi-section'\)\)/);
  assert.match(centerScript, /pulseLatinizeTextNodes\(body\)/);
  assert.match(centerScript, /pulseLatinizeTextNodes\(v\.closest\('\.arc-pulse-card'\)\|\|v\)/);
  assert.ok(centerScript.includes("population.toLocaleString('en-US')"));
  assert.ok(centerScript.includes("Number(yesterdayCount).toLocaleString('en-US')"));
});

test("School Day Pulse stacks unrecorded classes above recorded classes on every viewport", () => {
  const detailStart = centerScript.indexOf("function detail(key,silentRefresh)");
  const detailEnd = centerScript.indexOf("\nfunction reportDateDefaults", detailStart);
  assert.ok(detailStart >= 0 && detailEnd > detailStart, "Could not isolate the Pulse detail renderer");
  const detail = centerScript.slice(detailStart, detailEnd);
  const unrecorded = detail.indexOf("الصفوف التي لم ترصد");
  const recorded = detail.indexOf("الصفوف المرصودة");
  assert.ok(unrecorded >= 0 && recorded > unrecorded, "Unrecorded classes must be rendered before recorded classes");

  const marker = "[data-detail-theme=classCoverage] .arc-pulse-class-columns";
  const ruleIndex = centerScript.lastIndexOf(marker);
  const styleStart = centerScript.indexOf("School Day Pulse legibility on narrow cards and detail rows.");
  assert.ok(styleStart >= 0 && ruleIndex > styleStart, "The vertical-order rule must be in the final Pulse style overrides");
  const rule = centerScript.slice(ruleIndex, ruleIndex + 240);
  assert.match(rule, /display:grid!important/);
  assert.match(rule, /grid-template-columns:minmax\(0,1fr\)!important/);
});

test("PWA release identifier updates the worker URL and rotates only school app caches", () => {
  const serviceWorker = fs.readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  const appBuild = html.match(/<meta name="app-build" content="([^"]+)"/)?.[1];
  const workerMarker = 'workerContainer.register("./sw.js?v=';
  const workerBuild = html.split(workerMarker)[1]?.split('"')[0];

  assert.equal(appBuild, "2026-12-31-exam-perf-1");
  const expectedWorkerBuild = appBuild?.replace(/^(\d{4})-(\d{2})-(\d{2})-/, "$1$2$3-");
  assert.equal(workerBuild, expectedWorkerBuild, "The worker URL must use the compact form of the app build identifier");
  assert.match(serviceWorker, /const CACHE_NAME = 'abudujana-app-v[0-9]+';/, 'PWA release must declare a numeric app-shell cache version');
  const runtimeCacheName = serviceWorker.match(/const RUNTIME_CACHE = ['"]([^'"]+)['"];/)?.[1] || "";
  assert.match(runtimeCacheName, /^abudujana-static-v[0-9]+$/,
    "The runtime cache must use the current numeric version in the school-app namespace");
  assert.ok(serviceWorker.includes("const isSchoolAppCache = key => key.startsWith('abudujana-app-') || key.startsWith('abudujana-static-');"));
});


test("School Day Pulse final cascade keeps KPI context visible and the three requested detail windows light", () => {
  const styleStart = html.lastIndexOf('<style id="school-pulse-light-schoolday-20261130">');
  const styleEnd = html.indexOf("</style>", styleStart);
  assert.ok(styleStart >= 0 && styleEnd > styleStart, "Could not locate the final School Day Pulse stylesheet");
  const style = html.slice(styleStart, styleEnd);
  const marker = style.indexOf("Final School Day Pulse cascade repair — 2026-12-02");
  assert.ok(marker >= 0, "Missing the last-in-document cascade repair");
  const finalRules = style.slice(marker);

  assert.match(finalRules, /\.arc-pulse-card-secondary\{[\s\S]*?display:flex!important/);
  assert.match(finalRules, /\.arc-pulse-card-comparison\{[\s\S]*?display:grid!important/);
  assert.doesNotMatch(finalRules, /\.arc-pulse-card-secondary[\s\S]*?display:none!important/);
  assert.doesNotMatch(finalRules, /\.arc-pulse-card-comparison[\s\S]*?display:none!important/);
  assert.match(finalRules, /\.arc-pulse-card-value\{[\s\S]*?border:2px solid #c5d5df!important[\s\S]*?background:#ffffff!important/);

  assert.match(finalRules, /data-detail-theme="teacherLate"]>section\{[\s\S]*?background:#f7fafc!important[\s\S]*?color:#203648!important/);
  assert.match(finalRules, /data-detail-theme="teacherAbsence"]>section\{[\s\S]*?background:#f7faf8!important[\s\S]*?color:#203b30!important/);
  assert.match(finalRules, /data-detail-theme="classCoverage"]>section\{[\s\S]*?background:#f7fafb!important[\s\S]*?color:#203a4b!important/);
  assert.match(finalRules, /data-detail-theme="classCoverage"\] \.arc-pulse-class-columns\{[\s\S]*?grid-template-columns:minmax\(0,1fr\)!important/);
});


test("School Day Pulse manual refresh retrieves current cloud data and never overwrites unsaved local records", () => {
  assert.match(centerScript, /function pulseCloudRefreshBlockReason\(\)/);
  assert.match(centerScript, /hasPendingOfflineRecordChanges\(\)/);
  assert.match(centerScript, /attendanceDirty\|\|behaviorDirty/);
  assert.match(centerScript, /localOnlySession/);
  assert.match(centerScript, /async function pulseRefreshCloudSnapshot\(notify\)/);
  assert.match(centerScript, /refreshCloudDataSilently\(\)/);
  assert.match(centerScript, /pulseView\(true\)/);
  assert.match(centerScript, /data-arc-action="refresh"/);
  assert.match(centerScript, /void pulseRefreshCloudSnapshot\(true\)/);
  assert.match(centerScript, /pulseRefreshOnOpen\(\)/);
  assert.match(centerScript, /pulseRefreshOnOpen\(\);/);
});

test("School Day Pulse teacher data caches expire and retry failed reads", () => {
  const start = centerScript.indexOf("function pulseSnapshotCacheIsFresh(");
  const end = centerScript.indexOf("\nfunction pulseCloudRefreshBlockReason", start);
  assert.ok(start >= 0 && end > start, "Could not locate the cache freshness policy");
  const helper = centerScript.slice(start, end);
  const fresh = vm.runInNewContext(helper + "\npulseSnapshotCacheIsFresh", {});
  const now = Date.parse("2026-12-06T06:00:00.000Z");
  const loaded = { date: "2026-12-06", state: "loaded", readAt: new Date(now).toISOString() };
  const failed = { date: "2026-12-06", state: "error", readAt: new Date(now).toISOString() };
  assert.equal(fresh(loaded, "2026-12-06", now + 119999), true);
  assert.equal(fresh(loaded, "2026-12-06", now + 120000), false);
  assert.equal(fresh(failed, "2026-12-06", now + 29999), true);
  assert.equal(fresh(failed, "2026-12-06", now + 30000), false);
  assert.equal(fresh(loaded, "2026-12-05", now + 1000), false);
  assert.match(centerScript, /pulseSnapshotCacheIsFresh\(pulseTeacherLatenessCache,date,Date\.now\(\)\)/);
  assert.match(centerScript, /pulseSnapshotCacheIsFresh\(pulseTeacherAbsenceCache,date,Date\.now\(\)\)/);
  assert.match(centerScript, /if\(pulseTeacherLatenessRequest&&pulseTeacherLatenessRequest\.date===date\)return/);
  assert.match(centerScript, /if\(pulseTeacherAbsenceRequest&&pulseTeacherAbsenceRequest\.date===date\)return/);
});

test("saving a behavior session immediately refreshes the visible School Day Pulse", () => {
  const start = html.indexOf("async function saveBehaviorSession()");
  const end = html.indexOf("\nfunction filterStudentList", start);
  assert.ok(start >= 0 && end > start, "Could not locate the behavior save routine");
  const save = html.slice(start, end);
  assert.match(save, /const success = await saveSystemDataToCloud\(\);\s*if \(!sameOwner\(\)\) return;\s*if \(typeof window\.refreshSchoolDayPulse === 'function'\) window\.refreshSchoolDayPulse\(\);/);
});

test("executive center opens on School Day Pulse with persistent permission-aware top navigation", () => {
  assert.match(centerScript, /<nav class="arc-executive-nav" aria-label="التنقل في القسم الإداري">/);
  for (const [key, label] of [["pulse","نبض اليوم"],["reports","التقارير"],["stats","الإحصائيات"]]) {
    assert.match(centerScript, new RegExp('data-arc-view="' + key + '"'));
    assert.ok(centerScript.includes(label), "Missing executive navigation label: " + label);
  }
  const hubStart = centerScript.indexOf("function hub(){");
  const hubEnd = centerScript.indexOf("\nfunction table(rows,cols)", hubStart);
  assert.ok(hubStart >= 0 && hubEnd > hubStart, "Could not isolate the administrative center entry view");
  const hub = centerScript.slice(hubStart, hubEnd);
  assert.match(hub, /pulseView\(\);pulseRefreshOnOpen\(\)/);
  assert.doesNotMatch(hub, /arc-portal|مساحات العمل/);
  assert.match(centerScript, /nav\.querySelectorAll\('\[data-arc-view\]'\)/);
  assert.match(centerScript, /button\.setAttribute\('aria-current',active\?'page':'false'\)/);
  assert.match(centerScript, /stats\.classList\.toggle\('hidden',!tab\('studstats'\)\)/);
  assert.match(centerScript, /@media\(max-width:560px\)/);
  assert.match(centerScript, /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
});

test("analytics trend labels distinguish adverse changes from neutral activity volume", () => {
  const start = html.indexOf("function updateAdvancedAnalyticsTrendBadge(");
  const end = html.indexOf("\nfunction updateAdvancedAnalyticsChart", start);
  assert.ok(start >= 0 && end > start, "Could not isolate the analytics trend helper");
  const helper = html.slice(start, end);
  const run = (values, options) => {
    const node = { textContent: "", dataset: {} };
    vm.runInNewContext(helper + "\nupdateAdvancedAnalyticsTrendBadge('trend', values, options);", {
      document: { getElementById: () => node }, values, options, node
    });
    return node;
  };
  const fewerAbsences = run([8, 5], { label: "حالات الغياب", higherIsBetter: false });
  assert.equal(fewerAbsences.dataset.direction, "good");
  assert.match(fewerAbsences.textContent, /حالات الغياب أقل/);
  const moreAbsences = run([5, 8], { label: "حالات الغياب", higherIsBetter: false });
  assert.equal(moreAbsences.dataset.direction, "bad");
  assert.match(moreAbsences.textContent, /حالات الغياب أكثر/);
  const moreRecording = run([10, 14], { label: "جلسات الرصد" });
  assert.equal(moreRecording.dataset.direction, "neutral");
  assert.match(moreRecording.textContent, /جلسات الرصد أكثر/);
  const insufficient = run([7], { label: "سجلات" });
  assert.equal(insufficient.dataset.direction, "flat");
  assert.match(insufficient.textContent, /بيانات غير كافية/);
});


test("School Day Pulse ranks today's absent students by unique absence days since the active term start", () => {
  const helperStart = centerScript.indexOf("function pulseCollectTermAbsenceRows(");
  const helperEnd = centerScript.indexOf("\nfunction pulseData()", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "Could not locate term absence aggregation helper");
  const helper = centerScript.slice(helperStart, helperEnd);
  const records = {
    a1: { date:"2026-09-10", className:"9/1", period:1, records:{ "طالب أ":"absent" } },
    a2: { date:"2026-09-11", className:"9/1", period:2, records:{ "طالب أ":{status:"absent"} } },
    aToday1: { date:"2026-10-03", className:"9/1", period:3, records:{ "طالب أ":"absent" } },
    aTodayDuplicate: { date:"2026-10-03", className:"9/1", period:"الحصة 3", records:{ "طالب أ":{status:"absent"} } },
    aToday2: { date:"2026-10-03", className:"9/1", period:4, records:{ "طالب أ":"absent" } },
    b1: { date:"2026-09-15", className:"9/1", period:1, records:{ "طالب ب":"absent" } },
    b2: { date:"2026-09-17", className:"9/1", period:2, records:{ "طالب ب":"absent" } },
    b3: { date:"2026-09-19", className:"9/1", period:3, records:{ "طالب ب":"absent" } },
    bToday: { date:"2026-10-03", className:"9/1", period:5, records:{ "طالب ب":"absent" } },
    otherClassToday: { date:"2026-10-03", className:"9/2", period:1, records:{ "طالب أ":"absent" } },
    beforeTerm: { date:"2026-09-09", className:"9/1", period:6, records:{ "طالب أ":"absent" } },
    afterToday: { date:"2026-10-04", className:"9/1", period:7, records:{ "طالب ب":"absent" } },
    nonAbsence: { date:"2026-10-03", className:"9/1", period:6, records:{ "طالب ج":"escape" } },
    notAbsentToday: { date:"2026-09-12", className:"9/1", period:1, records:{ "طالب د":"absent" } }
  };
  const result = vm.runInNewContext(
    helper + "\npulseCollectTermAbsenceRows('2026-09-10','2026-10-03',records);",
    {
      records,
      tab: () => true,
      parseAttendanceKey: () => ({ date:"", className:"", period:0 }),
      dateKey: (key, session) => session.date || "",
      pulsePeriodNumber: value => {
        const match = String(value == null ? "" : value).match(/\d+/);
        return match ? Number(match[0]) : 0;
      }
    }
  );
  assert.equal(result.length, 3, "Only students with an absence recorded today should be displayed");
  assert.equal(result[0].name, "طالب ب", "The student absent on more unique days should rank first");
  assert.equal(result[0].termDays, 4);
  assert.equal(result[0].todayDays, 1);
  assert.equal(result[1].name, "طالب أ");
  assert.equal(result[1].termDays, 3, "Multiple absent periods on the same date must count as one day");
  assert.equal(result[1].todayDays, 1);
  assert.equal(result[2].className, "9/2", "The same name in another class must be counted separately");
  assert.equal(result[2].termDays, 1);
});
test("School Day Pulse adds the current-term absence-day count column and asynchronously loads the approved term dates", () => {
  const detailStart = centerScript.indexOf("function detail(key,silentRefresh)");
  const detailEnd = centerScript.indexOf("\nfunction reportDateDefaults", detailStart);
  assert.ok(detailStart >= 0 && detailEnd > detailStart, "Could not isolate the detail renderer");
  const detail = centerScript.slice(detailStart, detailEnd);
  assert.match(detail, /pulseCollectTermAbsenceRows\(pulseTermSettingsCache\.start,pulse\.date\)/);
  assert.match(detail, /أيام الغياب منذ بداية الفصل/);
  assert.match(detail, /b\.termDays-a\.termDays/);
  assert.match(detail, /localStorageFallbackSnapshot/);
  assert.match(detail, /pulseEnsureTermSettings\(dlg,'absence'\)/);
  assert.match(centerScript, /function pulseEnsureTermSettings\(dialog,key\)/);
  assert.match(centerScript, /action:'admin_pulse_term_settings',admin_records_center:true/);
});
