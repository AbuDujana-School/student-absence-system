const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const { webkit } = require("playwright");

const APP_URL = process.env.PEARL_PREVIEW_URL || "http://127.0.0.1:4173/index.html";
const OUT = path.join(process.cwd(), "test-results", "pearl-emerald-visual-preview");
const VIEWS = ["dashboardSelectionView", "studentAffairsView", "teacherTimetableView", "dutyView", "dutyClassesView", "morningAssemblyLatenessView", "substitutionView"];
const save = (name) => { fs.mkdirSync(OUT, { recursive: true }); return path.join(OUT, name); };

async function showOnly(page, id) {
  await page.evaluate(({ id, ids }) => {
    ids.forEach(key => document.getElementById(key)?.classList.add("hidden"));
    document.getElementById("loginView")?.classList.add("hidden");
    document.getElementById("adminRecordsCenterModal")?.classList.add("hidden");
    document.body.classList.remove("login-mode");
    document.body.style.overflow = "";
    const view = document.getElementById(id);
    if (!view) throw new Error("Missing screen: " + id);
    view.classList.remove("hidden");
    window.scrollTo(0, 0);
  }, { id, ids: VIEWS });
}


async function expectResponsiveNoOverflow(page, section) {
  const originalViewport = page.viewportSize() || { width: 1440, height: 1000 };
  for (const width of [360, 390, 430, 768, 1440]) {
    const height = width === 768 ? 1024 : width === 1440 ? 1000 : 844;
    await page.setViewportSize({ width, height });
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth
    }));
    expect(
      dimensions.document,
      `${section}: horizontal overflow at ${width}px (${dimensions.document}px > ${dimensions.viewport}px)`
    ).toBeLessThanOrEqual(dimensions.viewport + 1);
  }
  await page.setViewportSize(originalViewport);
}

test("Pearl & Emerald Royale — isolated GitHub visual preview", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const intercepted = [];
  const blockedWrites = [];
  const readOnlyFixtureRequests = [];
  const errors = [];

  // Supabase requests are intercepted before reaching either project.
  await page.route(/^https:\/\/[^/]+\.supabase\.co\/.*/, async route => {
    const req = route.request(), url = new URL(req.url()), method = req.method();
    intercepted.push({ method, host: url.hostname, path: url.pathname });
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json", "content-range": "*/0" };
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    let payload = null;
    try { payload = req.postDataJSON(); } catch (_) {}
    if (method === "POST" &&
        url.pathname === "/functions/v1/timetable-management" &&
        payload?.action === "timetable_substitution_archive_access") {
      readOnlyFixtureRequests.push({ method, host: url.hostname, path: url.pathname, action: payload.action });
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          canView: true,
          canViewDepartmentArchive: true,
          canViewSchoolwide: true,
          departmentId: "fixture-math",
          departmentName: "قسم الرياضيات",
          departments: [{ id: "fixture-math", name: "قسم الرياضيات" }]
        })
      });
    }
    if (method === "POST" &&
        url.pathname === "/functions/v1/timetable-management" &&
        payload?.action === "timetable_substitution_archive") {
      readOnlyFixtureRequests.push({ method, host: url.hostname, path: url.pathname, action: payload.action, archiveScope: payload.archiveScope || "edit" });
      const omanToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const shiftDay = (date, offset) => {
        const next = new Date(date + "T00:00:00Z");
        next.setUTCDate(next.getUTCDate() + offset);
        return next.toISOString().slice(0, 10);
      };
      const forEdit = !payload.archiveScope;
      const dates = forEdit ? [omanToday, shiftDay(omanToday, 1)] : [shiftDay(omanToday, -3), shiftDay(omanToday, -7)];
      const archive = dates.map((assignmentDate, dayIndex) => ({
        id: "fixture-reserve-" + dayIndex,
        assignmentDate,
        absentTeacherName: dayIndex ? "معلم تجريبي ثانٍ" : "معلم تجريبي",
        substituteTeacherName: dayIndex ? "بديل تجريبي ثانٍ" : "بديل تجريبي",
        period: dayIndex ? 3 : 1,
        className: dayIndex ? "10/2" : "9/1",
        subject: "رياضيات",
        departmentName: "قسم الرياضيات",
        reason: "احتياط",
        absenceReason: "مرضية",
        status: "assigned",
        canEdit: forEdit,
        canDelete: forEdit
      }));
      return route.fulfill({ status: 200, headers, body: JSON.stringify({ archive }) });
    }
    // This endpoint uses POST as an RPC transport, but this exact action only reads
    // the available departments. Return a synthetic fixture and never reach Supabase.
    if (method === "POST" &&
        url.pathname === "/functions/v1/timetable-management" &&
        payload?.action === "timetable_substitution_departments") {
      readOnlyFixtureRequests.push({ method, host: url.hostname, path: url.pathname, action: payload.action });
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ departments: [], actorDepartmentName: "قسم تجريبي" })
      });
    }
    if (method === "POST" &&
        url.pathname === "/functions/v1/timetable-management" &&
        payload?.action === "timetable_substitution_batch_preview") {
      readOnlyFixtureRequests.push({ method, host: url.hostname, path: url.pathname, action: payload.action });
      const candidateOptions = [
        { teacherName: "بديل تجريبي", pointsBalance: 5.25, effortPoints: 1, streakPenalty: 0, sameDayPenalty: 0, compensationBalance: 0, candidateScore: 6.25, dailyTeachingCount: 2, teachingPeriods: [1, 3], occupiedPeriods: [1, 3], loadLabel: "نصاب خفيف" },
        { teacherName: "بديل تجريبي ثانٍ", pointsBalance: 12, effortPoints: 1.25, streakPenalty: 15, sameDayPenalty: 10, compensationBalance: 2, candidateScore: 37.5, dailyTeachingCount: 3, teachingPeriods: [1, 2, 3], occupiedPeriods: [1, 2, 3], loadLabel: "نصاب متوسط" }
      ];
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          active: true,
          weekday: payload.weekday,
          assignmentDate: payload.assignmentDate,
          assignments: [{ absentTeacherName: "معلم تجريبي", substituteTeacherName: "بديل تجريبي", systemSuggestedSubstituteTeacherName: "بديل تجريبي", period: 1, className: "9/1", subject: "رياضيات", candidateOptions, additionalCandidateOptions: [] }],
          existingAssignments: [],
          unassigned: [],
          unassignedCount: 0
        })
      });
    }
    if (method === "POST" &&
        url.pathname === "/functions/v1/timetable-management" &&
        payload?.action === "timetable_substitution_stats") {
      readOnlyFixtureRequests.push({ method, host: url.hostname, path: url.pathname, action: payload.action });
      const periods = counts => Array.from({ length: 8 }, (_, index) => ({ period: index + 1, count: counts[index] || 0 }));
      const teachers = [
        { teacherName: "معلم تجريبي", pointsBalance: 8.5, substitutionCount: 5, coveredAbsenceDays: 2, periods: periods([1, 1, 0, 1, 1, 0, 1, 0]) },
        { teacherName: "معلم تجريبي ثانٍ", pointsBalance: 3.25, substitutionCount: 3, coveredAbsenceDays: 1, periods: periods([0, 1, 1, 0, 0, 1, 0, 0]) },
        { teacherName: "معلمة تجريبية", pointsBalance: -1.5, substitutionCount: 2, coveredAbsenceDays: 0, periods: periods([1, 0, 0, 0, 0, 0, 0, 1]) }
      ];
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          ok: true,
          periodCount: payload?.assignmentDate === "2026-12-10" ? 8 : 7,
          ownStats: teachers[0],
          teachers,
          topPoints: teachers.slice().sort((a, b) => b.pointsBalance - a.pointsBalance),
          mostSubstitutions: teachers.slice().sort((a, b) => b.substitutionCount - a.substitutionCount),
          mostCoveredAbsenceDays: teachers.slice().sort((a, b) => b.coveredAbsenceDays - a.coveredAbsenceDays)
        })
      });
    }
    if (method === "POST" &&
        url.pathname === "/functions/v1/timetable-management" &&
        payload?.action === "timetable_substitution_preview") {
      readOnlyFixtureRequests.push({ method, host: url.hostname, path: url.pathname, action: payload.action });
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ active: true, absentTeachers: ["معلم تجريبي"] })
      });
    }
    if (method !== "GET" && method !== "HEAD") {
      blockedWrites.push({ method, host: url.hostname, path: url.pathname, action: payload?.action || null });
      return route.fulfill({ status: 403, headers, body: '{"error":"read-only preview"}' });
    }
    return route.fulfill({ status: 200, headers, body: method === "HEAD" ? "" : "[]" });
  });
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (_) {} });

  const response = await page.goto(APP_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  expect(response).not.toBeNull();
  expect(response.status()).toBe(200);
  await page.waitForFunction(() => {
    const css = document.querySelector('link[href*="pearl-emerald-royale.css"]');
    return !!(css && css.sheet);
  }, undefined, { timeout: 30000 });

  const css = await page.evaluate(() => ({
    loaded: !!document.querySelector('link[href*="pearl-emerald-royale.css"]')?.sheet,
    href: document.querySelector('link[href*="pearl-emerald-royale.css"]')?.getAttribute("href") || "",
    pinType: document.getElementById("schoolLoginPinInput")?.type || "",
    cards: document.querySelectorAll("#dashboardSelectionView .hero-card").length,
    dashboardCardIds: [
      "adminRecordsDashboardCard",
      "attendanceDashboardCard",
      "behaviorDashboardCard",
      "studentAffairsDashboardCard",
      "dutyDashboardCard",
      "morningAssemblyLatenessDashboardCard",
      "substitutionDashboardCard"
    ].map(id => ({ id, count: document.querySelectorAll("#" + id).length })),
    loginTokensAbsent: getComputedStyle(document.body).getPropertyValue("--page-bg").trim() === "",
    darkModeApi: {
      init: typeof window.initDarkMode === "function",
      toggle: typeof window.toggleDarkMode === "function",
      iconCount: document.querySelectorAll("#darkModeIcon").length
    },
    printMediaRules: (() => {
      const sheet = document.querySelector('link[href*="pearl-emerald-royale.css"]')?.sheet;
      return sheet ? Array.from(sheet.cssRules).filter(rule =>
        typeof rule.conditionText === "string" && /print/i.test(rule.conditionText)
      ).length : -1;
    })(),
    protectedStyleIds: [
      "school-login-auth-hidden-guard",
      "admin-observatory-single-home",
      "sa-notice-print-readability",
      "sa-notice-pdf-final-layout",
      "sa-notice-a4-exact-layout",
      "sa-notice-times-new-roman-smart-spacing"
    ].map(id => ({ id, count: document.querySelectorAll("#" + id).length }))
  }));
  expect(css.loaded).toBe(true);
  expect(css.pinType).toBe("password");
  expect(css.cards).toBe(7);
  expect(css.dashboardCardIds.every(item => item.count === 1)).toBe(true);
  expect(css.loginTokensAbsent).toBe(true);
  expect(css.darkModeApi.init).toBe(true);
  expect(css.darkModeApi.toggle).toBe(true);
  expect(css.darkModeApi.iconCount).toBe(1);
  expect(css.printMediaRules).toBe(0);
  expect(css.protectedStyleIds.every(item => item.count === 1)).toBe(true);
  await expect(page.locator("#loginView")).toBeVisible();
  await page.screenshot({ path: save("00-login-desktop.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: save("00-login-mobile.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Synthetic in-memory admin view only. No PIN is entered and no login is performed.
  await page.evaluate(() => {
    document.body.classList.remove("login-mode");
    document.getElementById("loginView")?.classList.add("hidden");
    activeUser = { type: "admin", adminScope: "general", name: "معاينة التصميم", permissions: {} };
    renderAuthenticatedDashboardShell();
    document.getElementById("dashboardSelectionView")?.classList.remove("hidden");
  });
  const themeBefore = await page.evaluate(() => document.documentElement.classList.contains("dark"));
  await page.evaluate(() => window.toggleDarkMode());
  const themeAfter = await page.evaluate(() => ({
    dark: document.documentElement.classList.contains("dark"),
    stored: localStorage.getItem("abuDujana_darkMode"),
    icon: document.getElementById("darkModeIcon")?.className || ""
  }));
  expect(themeAfter.dark).toBe(!themeBefore);
  expect(themeAfter.stored).toBe(String(themeAfter.dark));
  await page.evaluate(() => window.toggleDarkMode());
  expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(themeBefore);

  const paint = await page.evaluate(() => ({
    body: getComputedStyle(document.body).backgroundImage,
    header: getComputedStyle(document.querySelector("body > header")).backgroundImage,
    card: getComputedStyle(document.getElementById("attendanceDashboardCard")).backgroundImage
  }));
  expect(paint.body).toContain("gradient");
  expect(paint.header).toContain("gradient");
  expect(paint.card).toContain("gradient");
  await page.screenshot({ path: save("01-dashboard-desktop-light.png"), fullPage: true, animations: "disabled" });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: save("02-dashboard-mobile-light.png"), fullPage: true, animations: "disabled" });
  const width = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
  expect(width[1]).toBeLessThanOrEqual(width[0] + 1);
  await expectResponsiveNoOverflow(page, "dashboard light");

  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedMotionDuration = await page.locator("#attendanceDashboardCard").evaluate(el => getComputedStyle(el).transitionDuration);
  expect(reducedMotionDuration.split(",").every(value => Number.parseFloat(value) === 0)).toBe(true);
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const studentAffairsDarkContrast = await page.evaluate(() => ({
    description: getComputedStyle(document.querySelector("#studentAffairsDashboardCard p")).color,
    icon: getComputedStyle(document.querySelector("#studentAffairsDashboardCard .fa-user-graduate")).color,
    action: getComputedStyle(document.querySelector("#studentAffairsDashboardCard .fa-arrow-left")).color
  }));
  expect(studentAffairsDarkContrast.description).toBe("rgb(232, 255, 244)");
  expect(studentAffairsDarkContrast.icon).toBe("rgb(232, 255, 244)");
  expect(studentAffairsDarkContrast.action).toBe("rgb(232, 255, 244)");
  await page.screenshot({ path: save("03-dashboard-desktop-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "dashboard dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.evaluate(() => {
    document.getElementById("dashboardSelectionView")?.classList.add("hidden");
    window.openAdminRecordsCenter();
  });
  const hub = page.locator("#adminRecordsCenterModal");
  await expect(hub).toBeVisible();
  const executiveNav = hub.locator(".arc-executive-nav");
  await expect(executiveNav.locator('[data-arc-view]')).toHaveCount(3);
  await expect(executiveNav.locator('[data-arc-view="pulse"]')).toHaveAttribute("aria-current", "page");
  await expect(hub.locator(".arc-portal")).toHaveCount(0);
  await expect(hub).toHaveClass(/arc-pulse-mode/);
  await page.screenshot({ path: save("04-administration-pulse.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "administration pulse light");

  await executiveNav.locator('[data-arc-view="reports"]').click();
  await expect(executiveNav.locator('[data-arc-view="reports"]')).toHaveAttribute("aria-current", "page");
  await expect(hub.locator("#arcReportsGrid")).toBeVisible();
  await page.screenshot({ path: save("04-administration-reports.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "administration reports light");

  await executiveNav.locator('[data-arc-view="stats"]').click();
  await expect(executiveNav.locator('[data-arc-view="stats"]')).toHaveAttribute("aria-current", "page");
  await expect(hub.locator("#advancedAnalyticsSection")).toBeVisible();
  await page.screenshot({ path: save("04-administration-analytics.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "administration analytics light");

  await page.setViewportSize({ width: 390, height: 844 });
  await executiveNav.locator('[data-arc-view="pulse"]').click();
  await expect(executiveNav.locator('[data-arc-view="pulse"]')).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: save("04-administration-mobile.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "administration mobile tabs");

  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("04-administration-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "administration dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.evaluate(() => window.closeAdminRecordsCenter?.());

  await showOnly(page, "studentAffairsView");
  await page.evaluate(() => {
    document.getElementById("saLogin")?.classList.add("hidden");
    document.getElementById("saContent")?.classList.remove("hidden");
    document.getElementById("saMainNav")?.classList.remove("hidden");
    document.getElementById("saSec1")?.classList.remove("hidden");
  });
  await page.screenshot({ path: save("05-student-affairs.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "student affairs light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("05-student-affairs-dark.png"), fullPage: true, animations: "disabled" });
  const saDarkContrast = await page.evaluate(() => ({
    classHeading: getComputedStyle(document.querySelector("#saReportClassPicker h4")).color,
    classHelp: getComputedStyle(document.querySelector("#saReportClassPicker p")).color,
    statusLabel: getComputedStyle(document.querySelector("#saStatusFilterWrap > div > label")).color,
    periodLabel: getComputedStyle(document.querySelector("#saReportPeriodControls .sa-glass-label")).color
  }));
  expect(saDarkContrast.classHeading).toBe("rgb(248, 250, 252)");
  expect(saDarkContrast.classHelp).toBe("rgb(184, 199, 216)");
  expect(saDarkContrast.statusLabel).toBe("rgb(229, 241, 239)");
  expect(saDarkContrast.periodLabel).toBe("rgb(40, 80, 62)");
  await expectResponsiveNoOverflow(page, "student affairs dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await showOnly(page, "teacherTimetableView");
  await page.evaluate(() => {
    const days = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"];
    const grid = document.getElementById("teacherTimetableWeekGrid");
    grid.innerHTML = '<div class="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-3 shadow-sm"><table class="w-full min-w-[620px] text-center text-xs"><thead><tr><th>الحصة</th>' +
      days.map(d => '<th class="p-3">' + d + '</th>').join("") + '</tr></thead><tbody>' +
      Array.from({ length: 7 }, (_, p) => '<tr><th class="p-3">الحصة ' + (p + 1) + '</th>' +
        ["تدريس", "حالية", "احتياط", "فراغ", "تدريس"].map(s => '<td class="p-2"><div class="rounded-xl border p-3 ' +
          (s === "تدريس" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : s === "حالية" ? "bg-blue-50 border-blue-300 text-blue-800" : s === "احتياط" ? "bg-pink-50 border-pink-200 text-pink-800" : "bg-white border-slate-200 text-slate-500") +
          '">' + s + '</div></td>').join("") + '</tr>').join("") + '</tbody></table></div>';
  });
  await page.screenshot({ path: save("06-weekly-timetable.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "weekly timetable light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("06-weekly-timetable-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "weekly timetable dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await showOnly(page, "dutyView");
  await page.evaluate(() => {
    document.getElementById("dutyPeriodsGrid").innerHTML = Array.from({ length: 8 }, (_, p) =>
      '<button type="button" class="period-btn text-white rounded-2xl p-4 flex flex-col items-center gap-2" style="background:linear-gradient(135deg,#0f766e,#0f4c5c)"><span class="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center text-2xl font-black">' +
      (p + 1) + '</span><span class="font-extrabold text-sm">الحصة ' + (p + 1) + '</span><span class="text-[10px]">07:10 – 07:50</span></button>').join("");
    document.getElementById("dutyTodayLabel").textContent = "معاينة تصميمية";
  });
  await page.screenshot({ path: save("07-duty-periods.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "duty periods light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("07-duty-periods-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "duty periods dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await showOnly(page, "dutyClassesView");
  await page.evaluate(() => {
    document.getElementById("dutyClassesPageGrid").innerHTML = Array.from({ length: 12 }, (_, i) => {
      const empty = i === 2 || i === 7;
      return '<button type="button" data-no-teacher="' + String(empty) + '" class="rounded-2xl border p-4 text-center font-black ' +
        (empty ? "border-rose-300 bg-rose-50 text-rose-800" : "border-emerald-200 bg-emerald-50 text-emerald-800") +
        '"><span class="block text-[10px]">الصف</span><span dir="ltr">' + (9 + Math.floor(i / 4)) + "/" + (i % 4 + 1) +
        '</span><span class="mt-2 block text-[10px]">' + (empty ? "بلا معلم" : "متابعة") + '</span></button>';
    }).join("");
  });
  await page.screenshot({ path: save("08-duty-class-statuses.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "duty class states light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("08-duty-class-statuses-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "duty class states dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await showOnly(page, "morningAssemblyLatenessView");
  await page.evaluate(() => {
    const filters = document.getElementById("morningAssemblyGradeFilters");
    if (filters) filters.innerHTML = ["الكل", "الصف 9", "الصف 10", "الصف 11", "الصف 12"]
      .map((label, i) => '<button type="button" class="ma-day-filter rounded-xl border px-4 py-2 text-xs font-extrabold" aria-pressed="' + String(i === 0) + '">' + label + '</button>').join("");
    const classes = document.getElementById("morningAssemblyClassesGrid");
    if (classes) classes.innerHTML = Array.from({ length: 12 }, (_, i) =>
      '<button type="button" class="min-h-[62px] rounded-xl border p-3 text-center font-black bg-white/85 text-slate-800 border-slate-200"><span class="block text-[9px]">الصف</span><span dir="ltr">' +
      (9 + Math.floor(i / 4)) + "/" + (i % 4 + 1) + '</span></button>').join("");
    const status = document.getElementById("morningAssemblyTodayStatus");
    if (status) status.textContent = "معاينة واجهة فقط — لا توجد سجلات فعلية.";
  });
  await page.screenshot({ path: save("09-morning-assembly.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "morning assembly light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("09-morning-assembly-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "morning assembly dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.evaluate(() => {
    if (typeof window.substitutionLoadStats !== "function") throw new Error("Reserve statistics loader was not initialized");
    window.__subxOriginalStatsLoader = window.substitutionLoadStats;
    window.substitutionLoadStats = async () => {};
  });
  await showOnly(page, "substitutionView");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    if (typeof window.subxNavigateToScreen !== "function") throw new Error("Reserve date screen was not mounted");
    window.subxNavigateToScreen("date", false);
  });
  const reserveDateCard = page.locator("#substitutionView .subx-date-card-enhanced");
  await expect(reserveDateCard).toHaveCount(1);
  await expect(reserveDateCard.locator("#subxTodayDateText, #subxDateRelativeText")).toHaveCount(0);
  await expect(reserveDateCard.locator("#subxDateTomorrowButton")).toBeVisible();
  await expect(reserveDateCard.locator("#subxDateFullText")).not.toBeEmpty();
  await expect(page.getByRole("button", { name: /التالي: تحديد المعلم الغائب/ })).toBeVisible();
  const defaultDateState = await page.evaluate(() => {
    const today = window.getOmanLocalDate?.() || new Date().toISOString().slice(0, 10);
    const calendarTomorrowDate = new Date(today + "T00:00:00Z");
    calendarTomorrowDate.setUTCDate(calendarTomorrowDate.getUTCDate() + 1);
    const calendarTomorrow = calendarTomorrowDate.toISOString().slice(0, 10);
    const expectedDistributionDate = today;
    const input = document.getElementById("substitutionDate");
    return {
      todayMin: input?.min,
      selectedDate: input?.value,
      expectedDistributionDate,
      nativeDateInputPreserved: input?.type === "date",
      oldCalendarRemoved: !document.querySelector("#subxCanonicalDatePicker, .subx-calendar-panel, .subx-date-quick-actions"),
      visibleDateControls: Array.from(document.querySelectorAll("#substitutionView .subx-screen.is-visible button")).map(button => button.textContent.trim())
    };
  });
  expect(defaultDateState.todayMin).not.toBe("");
  expect(defaultDateState.selectedDate).toBe(defaultDateState.expectedDistributionDate);
  await expect(reserveDateCard.locator("#subxTodayDateText, #subxDateRelativeText")).toHaveCount(0);
  expect(defaultDateState.nativeDateInputPreserved).toBe(true);
  expect(defaultDateState.oldCalendarRemoved).toBe(true);
  const nativeDateTargetState = await page.evaluate(() => {
    const input = document.getElementById("substitutionDate");
    const button = document.getElementById("subxDateTomorrowButton");
    return {
      nativeDateInput: input?.type === "date",
      supportsShowPicker: typeof input?.showPicker === "function",
      overlay: input?.classList.contains("subx-date-native-overlay"),
      apiTarget: input?.classList.contains("subx-date-native-api-target"),
      pointerEvents: input ? getComputedStyle(input).pointerEvents : "",
      tabIndex: input?.tabIndex,
      ariaHidden: input?.getAttribute("aria-hidden"),
      buttonHidden: button?.getAttribute("aria-hidden") === "true",
      buttonTabIndex: button?.tabIndex
    };
  });
  expect(nativeDateTargetState.nativeDateInput).toBe(true);
  if (nativeDateTargetState.supportsShowPicker) {
    expect(nativeDateTargetState).toMatchObject({
      overlay: false,
      apiTarget: true,
      pointerEvents: "none",
      tabIndex: -1,
      ariaHidden: null,
      buttonHidden: false,
      buttonTabIndex: 0
    });
  } else {
    expect(nativeDateTargetState).toMatchObject({
      overlay: true,
      apiTarget: false,
      pointerEvents: "auto",
      tabIndex: 0,
      ariaHidden: null,
      buttonHidden: true,
      buttonTabIndex: -1
    });
  }
  expect(defaultDateState.visibleDateControls.some(text => text.includes("التالي: تحديد المعلم الغائب"))).toBe(true);
  if (nativeDateTargetState.supportsShowPicker) {
    await page.evaluate(() => {
      const input = document.getElementById("substitutionDate");
      window.__reserveShowPickerCalls = 0;
      input.showPicker = () => { window.__reserveShowPickerCalls += 1; };
    });
    await reserveDateCard.locator("#subxDateTomorrowButton").click();
    expect(await page.evaluate(() => window.__reserveShowPickerCalls)).toBe(1);
    await page.evaluate(() => { delete document.getElementById("substitutionDate").showPicker; });
  } else {
    await page.evaluate(() => {
      const input = document.getElementById("substitutionDate");
      input.addEventListener("click", () => { input.dataset.testNativeDateTapped = "true"; }, { once: true });
    });
    await reserveDateCard.locator("#substitutionDate").click();
    await expect(page.locator("#substitutionDate")).toHaveAttribute("data-test-native-date-tapped", "true");
  }
  await page.screenshot({ path: save("10-substitution-date-mobile-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve date light mobile");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-date-mobile-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve date dark mobile");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: save("10-substitution-date-desktop-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve date desktop");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-date-desktop-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve date desktop dark");
  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
    window.subxNavigateToScreen("date", false);
  });
  const royalHeaderVisual = await page.locator("#substitutionView header.subx-topbar").evaluate(header => {
    const title = header.querySelector(".subx-main-heading");
    const nav = document.querySelector("#substitutionView .subx-primary-nav");
    return {
      backgroundImage: getComputedStyle(header).backgroundImage,
      titleClip: title ? getComputedStyle(title).backgroundClip : "",
      titleFill: title ? getComputedStyle(title).webkitTextFillColor : "",
      navPosition: nav ? getComputedStyle(nav).position : "",
      navLabels: nav ? Array.from(nav.querySelectorAll("button")).map(button => button.textContent.trim()) : []
    };
  });
  expect(royalHeaderVisual.backgroundImage).toContain("linear-gradient");
  expect(royalHeaderVisual.backgroundImage).toContain("radial-gradient");
  expect(royalHeaderVisual.titleClip).toBe("text");
  expect(royalHeaderVisual.navPosition).toBe("sticky");
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileRoyalNavPosition = await page.locator("#substitutionView .subx-primary-nav").evaluate(nav => getComputedStyle(nav).position);
  expect(mobileRoyalNavPosition).toBe("fixed");
  await expectResponsiveNoOverflow(page, "royal reserve navigation mobile");
  await page.setViewportSize({ width: 1440, height: 1000 });
  expect(royalHeaderVisual.navLabels).toEqual(["التوزيع", "التعديل", "الأرشيف", "الإحصائيات"]);
  await page.screenshot({ path: save("10-substitution-workspace.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "substitution light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-workspace-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "substitution dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  // Render the actual statistics loader against a read-only synthetic response.
  await page.evaluate(() => {
    if (typeof window.__subxOriginalStatsLoader !== "function") throw new Error("Original reserve statistics loader was not preserved");
    const dateInput = document.getElementById("substitutionDate");
    if (!dateInput) throw new Error("Reserve statistics date input is missing");
    // The statistics screen is limited to Sunday–Thursday. Pin the fixture to
    // a known school day so the test does not depend on the runner's weekday.
    dateInput.value = "2026-12-10";
    window.substitutionLoadStats = window.__subxOriginalStatsLoader;
    window.subxNavigateToScreen("stats", false);
  });
  await expect(page.locator("#substitutionStatsPanel")).toBeVisible();
  await expect(page.locator("#substitutionStatsContent")).toBeVisible();
  await expect(page.locator("#substitutionStatsContent .subx-stats-kpi")).toHaveCount(4);
  await expect(page.locator("#substitutionStatsContent .subx-column-chart-panel")).toHaveCount(3);
  await expect(page.locator("#substitutionStatsContent .subx-column-grid")).toHaveCount(3);
  await expect(page.locator("#substitutionStatsContent .subx-column-grid .subx-chart-column")).toHaveCount(9);
  await expect(page.locator("#substitutionStatsContent .subx-stats-details th")).toHaveCount(4);
  await expect(page.locator("#substitutionStatsContent")).toContainText("حصص الاحتياط لكل معلم");
  await expect(page.locator("#substitutionStatsContent")).toContainText("رصيد نقاط الجهد لكل معلم");
  await expect(page.locator("#substitutionStatsContent")).toContainText("أيام الغياب المغطاة لكل معلم");
  await expect(page.locator("#substitutionStatsContent")).toContainText("معلم تجريبي");
  await expect(page.locator("#substitutionStatsContent .subx-fairness-panel, #substitutionStatsContent .subx-period-panel")).toHaveCount(0);
  await expect(page.locator("#substitutionStatsContent .subx-stats-kpi").nth(1)).toContainText(/10|١٠/);
  await page.evaluate(() => window.substitutionLoadStats());
  await expect(page.locator("#substitutionStatsContent .subx-column-chart-panel")).toHaveCount(3);
  await page.locator("#substitutionDate").evaluate(input => { input.value = "2026-12-07"; });
  await page.evaluate(() => window.substitutionLoadStats());
  await expect(page.locator("#substitutionStatsContent .subx-chart-bar.is-negative")).toHaveCount(1);
  const lightStatsLayout = await page.locator("#substitutionStatsContent .subx-stats-dashboard").evaluate(node => {
    const children = Array.from(node.children);
    return children.map((child, index) => {
      const rect = child.getBoundingClientRect();
      const previous = children[index - 1]?.getBoundingClientRect();
      const style = getComputedStyle(child);
      return {
        className: child.className,
        top: Math.round(rect.top + scrollY),
        height: Math.round(rect.height),
        gapBefore: previous ? Math.round(rect.top - previous.bottom) : 0,
        display: style.display,
        minHeight: style.minHeight
      };
    });
  });
  console.log("SUBX_STATS_LIGHT_LAYOUT " + JSON.stringify(lightStatsLayout));
  expect(lightStatsLayout.every(item => item.height > 0)).toBe(true);
  await page.screenshot({ path: save("10-substitution-statistics-dashboard-desktop-light.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expectResponsiveNoOverflow(page, "reserve statistics dashboard mobile");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: save("10-substitution-statistics-dashboard-mobile-light.png"), fullPage: true, animations: "disabled" });
  const mobileLightStatsLayout = await page.locator("#substitutionStatsContent .subx-stats-dashboard").evaluate(node => Array.from(node.children).map((child, index, children) => {
    const rect = child.getBoundingClientRect(), previous = children[index - 1]?.getBoundingClientRect();
    return { className: child.className, top: Math.round(rect.top + scrollY), height: Math.round(rect.height), gapBefore: previous ? Math.round(rect.top - previous.bottom) : 0 };
  }));
  console.log("SUBX_STATS_MOBILE_LIGHT_LAYOUT " + JSON.stringify(mobileLightStatsLayout));
  expect(mobileLightStatsLayout.slice(1, 6).every(item => item.gapBefore <= 16)).toBe(true);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const darkStatsLayout = await page.locator("#substitutionStatsContent .subx-stats-dashboard").evaluate(node => Array.from(node.children).map((child, index, children) => {
    const rect = child.getBoundingClientRect(), previous = children[index - 1]?.getBoundingClientRect(), style = getComputedStyle(child);
    return { className: child.className, top: Math.round(rect.top + scrollY), height: Math.round(rect.height), gapBefore: previous ? Math.round(rect.top - previous.bottom) : 0, display: style.display, minHeight: style.minHeight };
  }));
  console.log("SUBX_STATS_DARK_LAYOUT " + JSON.stringify(darkStatsLayout));
  expect(darkStatsLayout.slice(1, 6).every(item => item.gapBefore <= 16)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: save("10-substitution-statistics-dashboard-mobile-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve statistics dashboard dark mobile");
  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
    window.substitutionLoadStats = async () => {};
    window.subxNavigateToScreen("date", false);
  });
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Edit workspace — only records explicitly marked editable by the synthetic server fixture are shown.
  await page.evaluate(() => window.subxNavigateToScreen("edit", false));
  await expect(page.locator("#subxEditMountArea article")).toHaveCount(2);
  await expect(page.locator("#subxEditMountArea .subx-edit-open-absent")).toHaveCount(2);
  await expect(page.locator("#subxEditMountArea .subx-edit-delete-group")).toHaveCount(2);
  await expect(page.locator("#subxEditMountArea")).toContainText("توزيع نشط");
  await page.screenshot({ path: save("10-substitution-edit-desktop-light.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expectResponsiveNoOverflow(page, "reserve edit screen mobile");
  await page.screenshot({ path: save("10-substitution-edit-mobile-light.png"), fullPage: true, animations: "disabled" });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-edit-mobile-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve edit screen dark mobile");

  // Reset to a real desktop viewport before capturing the archive desktop evidence.
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Archive workspace — access scope and history are synthetic read-only server responses.
  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
    // Supply a synthetic, session-scoped token for the read-only archive fixture.
    sessionStorage.setItem("abuDujana_appSession", "a".repeat(64));
    window.substitutionArchiveOnlyMode = true;
    window.subxNavigateToScreen("archive", false);
  });
  await expect(page.locator("#subxDepartmentArchiveCard")).toBeHidden();
  await page.evaluate(() => window.subxNavigateToScreen("hub", false));
  await page.evaluate(() => {
    window.substitutionArchiveOnlyMode = false;
    window.subxNavigateToScreen("archive", false);
  });
  await expect(page.locator("#subxArchiveStatus")).toContainText("اختر أرشيف القسم أو الأرشيف الشامل للمدرسة.", { timeout: 10000 });
  await expect(page.locator("#subxDepartmentArchiveCard")).toBeVisible({ timeout: 10000 });
  await expect(page.locator("#subxSchoolArchiveCard")).toBeVisible();
  await expect(page.locator("#subxDepartmentArchiveCard")).toHaveCSS("align-self", "start");
  await expect(page.locator("#subxSchoolArchiveCard")).toHaveCSS("align-self", "start");
  await expect(page.locator("#subxArchiveStatus")).toContainText("أرشيف");
  const archiveHeaderSkin = await page.locator("#subxScreen_archive #subxArchiveMountArea > section:first-child > div.relative h2").evaluate(node => ({
    color: getComputedStyle(node).color,
    fill: getComputedStyle(node).webkitTextFillColor
  }));
  expect(archiveHeaderSkin.color).toBe("rgb(255, 248, 232)");
  expect(archiveHeaderSkin.fill).toBe("rgb(255, 248, 232)");
  await page.locator("#subxArchiveDepartmentOpen").click();
  await expect(page.locator("#subxArchiveDepartmentPanel")).toBeVisible();
  await expect(page.locator("#subxArchiveDepartmentFrom")).toBeVisible();
  await page.locator("#subxArchiveDepartmentLoad").click();
  await expect(page.locator("#subxArchiveDepartmentResults article")).toHaveCount(2);
  await expect(page.locator("#subxArchiveDepartmentResults")).toContainText("معلم تجريبي");
  await expect(page.locator("#subxArchiveDepartmentPrint")).toBeEnabled();
  expect(page.viewportSize()).toEqual({ width: 1440, height: 1000 });
  await page.screenshot({ path: save("10-substitution-archive-desktop-light.png"), fullPage: true, animations: "disabled" });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const archiveDateDarkSkin = await page.evaluate(() => {
    const input = document.querySelector("#subxArchiveDepartmentFrom");
    const label = input?.closest("label");
    return {
      textFill: input ? getComputedStyle(input).webkitTextFillColor : "",
      opacity: input ? getComputedStyle(input).opacity : "",
      labelColor: label ? getComputedStyle(label).color : ""
    };
  });
  expect(archiveDateDarkSkin.textFill).toBe("rgb(240, 248, 244)");
  expect(archiveDateDarkSkin.opacity).toBe("1");
  expect(archiveDateDarkSkin.labelColor).toBe("rgb(194, 215, 209)");
  const archiveDarkContrast = await page.evaluate(() => {
    const root = document.querySelector("#subxArchiveDepartmentResults");
    const row = root?.querySelector("article>div>section .grid.rounded-xl");
    const label = document.querySelector("#subxArchiveDepartmentPickerWrap>label");
    return {
      pickerLabel: label ? getComputedStyle(label).color : "",
      rowValues: row ? Array.from(row.querySelectorAll(":scope>span")).map(node => getComputedStyle(node).color) : []
    };
  });
  expect(archiveDarkContrast.pickerLabel).toBe("rgb(217, 233, 226)");
  expect(archiveDarkContrast.rowValues).toEqual([
    "rgb(141, 217, 191)",
    "rgb(198, 216, 210)",
    "rgb(241, 247, 244)",
    "rgb(184, 204, 197)"
  ]);
  await page.screenshot({ path: save("10-substitution-archive-desktop-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve archive screen dark desktop");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize({ width: 390, height: 844 });
  await expectResponsiveNoOverflow(page, "reserve archive screen mobile");
  await page.screenshot({ path: save("10-substitution-archive-mobile-light.png"), fullPage: true, animations: "disabled" });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-archive-mobile-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve archive screen dark mobile");
  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
    window.subxNavigateToScreen("date", false);
  });
  await page.setViewportSize({ width: 1440, height: 1000 });

  // The production button now owns its inline SVG; wait for the smart screen to mount
  // and become active before asserting layout or activating the synthetic click target.
  const reserveGenerateButton = page.locator("#substitutionGenerateButton");
  await expect(reserveGenerateButton).toHaveCount(1);
  await page.evaluate(async () => {
    if (typeof window.subxNavigateToScreen !== "function" ||
        typeof window.substitutionLoadAbsentees !== "function") {
      throw new Error("Reserve workflow navigation or absentee loader was not initialized");
    }
    // Use only a local fixture: no real teacher identity, school records or backend call.
    window.timetableLoadOtherDepartmentOptions = async () => [];
    window.renderSubstitutionOtherTeacherChoices = () => {};
    // Keep the production absence-reason picker active; only the teacher list and
    // timetable response are synthetic and isolated from school data.
    const omanToday = window.getOmanLocalDate?.() || new Date().toISOString().slice(0, 10);
    const base = new Date(omanToday + "T00:00:00Z");
    const daysUntilSunday = (7 - base.getUTCDay()) % 7 || 7;
    base.setUTCDate(base.getUTCDate() + daysUntilSunday);
    const dateInput = document.getElementById("substitutionDate");
    if (!dateInput) throw new Error("Reserve assignment date input is missing");
    dateInput.value = base.toISOString().slice(0, 10);
    // Set the fixture date without dispatching change: its production handler already
    // starts a loader, and the explicit awaited call below must be the only request.
    window.subxNavigateToScreen("absentees", false);
    await window.substitutionLoadAbsentees();
  });
  const absenteeCheckbox = page.locator('input[name="substitutionAbsentTeacher"][value="معلم تجريبي"]');
  await expect(absenteeCheckbox).toHaveCount(1);
  await expect(reserveGenerateButton).toBeDisabled();
  await page.evaluate(() => {
    window.__reservePreviewButtonActivated = false;
    if (typeof window.substitutionGeneratePlan !== "function") throw new Error("Canonical reserve planner is not available");
    window.__reserveOriginalGeneratePlan = window.substitutionGeneratePlan;
    window.substitutionGeneratePlan = () => { window.__reservePreviewButtonActivated = true; };
  });
  await reserveGenerateButton.evaluate(button => button.click());
  await expect.poll(() => page.evaluate(() => window.__reservePreviewButtonActivated)).toBe(false);

  // The first checkbox click is intentionally intercepted by the main reserve
  // reason guard. It opens the real reason dialog and commits the checkbox only
  // after the user confirms a reason. Use click(), not check(), for that flow.
  await page.setViewportSize({ width: 390, height: 844 });
  await absenteeCheckbox.click();
  const reasonDialog = page.locator("#timetableDailyAbsenceReasonModal");
  await expect(reasonDialog).toBeVisible();
  await expect(absenteeCheckbox).not.toBeChecked();
  await expect(reserveGenerateButton).toBeDisabled();
  await page.screenshot({ path: save("10-substitution-absence-reason-modal-mobile.png"), fullPage: true, animations: "disabled" });
  const sickReasonOption = reasonDialog.locator('label.tt-absence-reason-option:has(input[name="ttAbsenceReasonChoice"][value="إجازة مرضية"])');
  await expect(sickReasonOption).toHaveCount(1);
  await sickReasonOption.click();
  await expect(reasonDialog.locator('input[name="ttAbsenceReasonChoice"][value="إجازة مرضية"]')).toBeChecked();
  await reasonDialog.locator("[data-absence-reason-confirm]").click();
  await expect(absenteeCheckbox).toBeChecked();
  await expect(absenteeCheckbox).toBeEnabled();
  await expect(absenteeCheckbox.locator("xpath=..")).toContainText("سبب الغياب: إجازة مرضية");
  await expect(reserveGenerateButton).toBeEnabled();

  await page.evaluate(() => {
    window.subxNavigateToScreen("smart", false);
    document.getElementById("substitutionGenerateButton")?.scrollIntoView({ block: "center" });
  });
  await page.waitForFunction(() => {
    const button = document.getElementById("substitutionGenerateButton");
    const icon = button?.querySelector(".subx-smart-generate-icon > svg.subx-smart-generate-svg");
    const label = button?.querySelector(".subx-smart-generate-label");
    return !!button && !!icon && !!label &&
      button.closest("#subxScreen_smart")?.classList.contains("is-visible") &&
      label.textContent.trim() === "التوزيع الذكي للاحتياط";
  }, undefined, { timeout: 10000 });
  await expect(reserveGenerateButton).toBeVisible();
  await expect(reserveGenerateButton).toBeEnabled();
  await expect(reserveGenerateButton.locator("svg.subx-smart-generate-svg")).toHaveCount(1);
  await expect(reserveGenerateButton).toContainText("التوزيع الذكي للاحتياط");

  const buttonGeometry = await reserveGenerateButton.evaluate(button => {
    const icon = button.querySelector(".subx-smart-generate-icon").getBoundingClientRect();
    const label = button.querySelector(".subx-smart-generate-label").getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return {
      overlaps: icon.left < label.right && icon.right > label.left &&
        icon.top < label.bottom && icon.bottom > label.top,
      scrollWidth: button.scrollWidth,
      clientWidth: button.clientWidth,
      width: rect.width,
      height: rect.height,
      tagName: button.tagName,
      centerHitIsButton: hit === button || button.contains(hit)
    };
  });
  expect(buttonGeometry.overlaps, "The SVG icon must not overlap the button label").toBe(false);
  expect(buttonGeometry.scrollWidth, "The button contents must fit without clipping").toBeLessThanOrEqual(buttonGeometry.clientWidth + 1);
  expect(buttonGeometry.tagName, "The generate action must remain a semantic button").toBe("BUTTON");
  expect(buttonGeometry.width, "The generate button must retain a usable pointer target").toBeGreaterThanOrEqual(44);
  expect(buttonGeometry.height, "The generate button must retain a usable touch target").toBeGreaterThanOrEqual(44);
  expect(buttonGeometry.centerHitIsButton, "The visible center of the generate button must receive pointer input").toBe(true);

  await page.screenshot({ path: save("10-substitution-generate-button-svg.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: save("10-substitution-generate-button-svg-mobile-light.png"), fullPage: true, animations: "disabled" });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-generate-button-svg-mobile-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve generate button dark mobile");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Invoke the visible control through a normal Playwright pointer click. The planner
  // remains stubbed, so this verifies the real button handler without calculating or
  // saving any substitution plan.
  await reserveGenerateButton.click();
  await expect.poll(() => page.evaluate(() => window.__reservePreviewButtonActivated)).toBe(true);
  expect(readOnlyFixtureRequests.map(request => request.action)).toContain("timetable_substitution_preview");

  // Re-enable the canonical planner once against the read-only synthetic batch-preview fixture.
  await page.evaluate(async () => {
    window.substitutionGeneratePlan = window.__reserveOriginalGeneratePlan;
    await window.substitutionGeneratePlan();
  });
  await expect(page.locator("#substitutionPlanAssignments .subx-candidate-card")).toHaveCount(2);
  await expect(page.locator("#substitutionPlanAssignments .subx-candidate-fairness")).toHaveCount(0);
  await expect(page.locator("#substitutionPlanAssignments .subx-candidate-score-main, #substitutionPlanAssignments .subx-candidate-meter-wrap")).toHaveCount(0);
  const bestCandidate = page.locator('#substitutionPlanAssignments .subx-candidate-card[data-candidate-name="بديل تجريبي"]');
  await expect(bestCandidate).toHaveCount(1);
  await expect(bestCandidate).toContainText("الأنسب");
  await expect(bestCandidate).toContainText("بديل تجريبي");
  await expect(bestCandidate).toContainText("الحصص المشغولة:");
  await expect(bestCandidate).not.toContainText("6.25");
  expect(readOnlyFixtureRequests.map(request => request.action)).toContain("timetable_substitution_batch_preview");
  await page.setViewportSize({ width: 390, height: 844 });
  const selectedCandidate = page.locator("#substitutionPlanAssignments .subx-candidate-card.is-current");
  await expect(selectedCandidate).toHaveCount(1);
  const selectedCandidateSkin = await selectedCandidate.evaluate(card => ({
    backgroundImage: getComputedStyle(card).backgroundImage,
    color: getComputedStyle(card).color,
    opacity: getComputedStyle(card).opacity,
    nameColor: getComputedStyle(card.querySelector(".subx-candidate-name")).color
  }));
  expect(selectedCandidateSkin.backgroundImage).toContain("rgb(6, 78, 59)");
  expect(selectedCandidateSkin.color).toBe("rgb(255, 255, 255)");
  expect(selectedCandidateSkin.opacity).toBe("1");
  expect(selectedCandidateSkin.nameColor).toBe("rgb(255, 248, 232)");
  const alternativeCandidate = page.locator('#substitutionPlanAssignments .subx-candidate-card[data-candidate-name="بديل تجريبي ثانٍ"]');
  await expect(alternativeCandidate).toHaveCount(1);
  await alternativeCandidate.click();
  await expect(page.locator("#substitutionPlanAssignments .subx-candidate-card.is-current")).toHaveCount(1);
  await expect(page.locator("#substitutionPlanAssignments .subx-candidate-card.is-current")).toContainText("بديل تجريبي ثانٍ");
  await expect(alternativeCandidate).toHaveAttribute("aria-pressed", "true");
  const planMetrics = page.locator("#substitutionPlanAssignments .subx-plan-live-metrics");
  await expect(planMetrics).toHaveCount(1);
  await expect(planMetrics).toHaveAttribute("role", "status");
  await expect(planMetrics.locator('[data-metric="absentees"]')).toContainText(/1|١/);
  await expect(planMetrics.locator('[data-metric="assigned"]')).toContainText(/1|١/);
  await expect(planMetrics.locator('[data-metric="unassigned"]')).toContainText(/0|٠/);
  await expect(planMetrics.locator(".subx-plan-live-coverage")).toContainText(/100|١٠٠/);
  await expect(page.locator("#substitutionPlanAssignments .subx-live-fairness-panel")).toHaveCount(0);
  await page.screenshot({ path: save("10-substitution-candidate-shortlist-mobile-light.png"), fullPage: false, animations: "disabled" });
  const selectedTagSkin = await alternativeCandidate.locator(".subx-candidate-selected-tag").evaluate(tag => ({
    color: getComputedStyle(tag).color,
    backgroundImage: getComputedStyle(tag).backgroundImage
  }));
  expect(selectedTagSkin.color).toBe("rgb(23, 61, 66)");
  expect(selectedTagSkin.backgroundImage).toContain("linear-gradient");
  await page.locator("#toastContainer").evaluate(node => node.replaceChildren());
  const candidateReview = page.locator("#substitutionPlanAssignments .subx-review-slot");
  await candidateReview.evaluate(element => element.scrollIntoView({ block: "start", behavior: "instant" }));
  await expect(candidateReview).toBeInViewport();
  await page.screenshot({ path: save("10-substitution-candidate-shortlist-mobile-light.png"), fullPage: false, animations: "disabled" });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-candidate-shortlist-mobile-dark.png"), fullPage: false, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve candidate shortlist dark mobile");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize({ width: 1440, height: 1000 });

  expect(blockedWrites).toEqual([]);
  expect(errors).toEqual([]);
  fs.writeFileSync(path.join(OUT, "evidence-summary.json"), JSON.stringify({
    css,
    screenshots: fs.readdirSync(OUT).filter(n => n.endsWith(".png")).sort(),
    interceptedSupabaseRequests: intercepted.length,
    readOnlyFixtureRequests,
    blockedWriteAttempts: blockedWrites.length,
    browserErrors: errors.length,
    responsiveWidths: [360, 390, 430, 768, 1440],
    testedViews: ["dashboard", "administration hub", "student affairs", "weekly timetable", "duty periods", "duty class states", "morning assembly", "substitution", "reserve fairness dashboard", "reserve candidate scoring", "reserve edit screen", "reserve archive screen"],
    lightAndDarkModuleScreenshots: true,
    loginScreenshots: ["00-login-desktop.png", "00-login-mobile.png"],
    data: "Synthetic visual fixtures only; no school records, personal names, PINs or saved data."
  }, null, 2));
  await context.close();
});



test("Chromium Android-style touch viewport — responsive smoke", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    serviceWorkers: "block"
  });
  const page = await context.newPage();
  const blockedWrites = [];
  const errors = [];
  try {
    await page.route(/^https:\/\/[^/]+\.supabase\.co\/.*/, async route => {
      const method = route.request().method();
      if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
        blockedWrites.push({ method, url: route.request().url() });
        return route.fulfill({ status: 403, contentType: "application/json", body: '{"error":"read-only preview"}' });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });
    page.on("pageerror", error => errors.push(error.message));
    const response = await page.goto(APP_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    expect(response).not.toBeNull();
    expect(response.status()).toBe(200);
    await page.waitForFunction(() => !!document.querySelector('link[href*="pearl-emerald-royale.css"]')?.sheet, undefined, { timeout: 30000 });
    expect(await page.locator("#schoolLoginPinInput").getAttribute("type")).toBe("password");
    expect(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--page-bg").trim())).toBe("");
    await page.evaluate(() => {
      document.body.classList.remove("login-mode");
      document.getElementById("loginView")?.classList.add("hidden");
      activeUser = { type: "admin", adminScope: "general", name: "معاينة Chromium للهاتف", permissions: {} };
      renderAuthenticatedDashboardShell();
      document.getElementById("dashboardSelectionView")?.classList.remove("hidden");
    });
    for (const width of [360, 390, 430, 768]) {
      await page.setViewportSize({ width, height: width === 768 ? 1024 : 844 });
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth
      }));
      expect(dimensions.document, `Chromium touch horizontal overflow at ${width}px`).toBeLessThanOrEqual(dimensions.viewport + 1);
    }
    await page.screenshot({ path: save("12-chromium-android-touch-smoke.png"), fullPage: true, animations: "disabled" });
    expect(blockedWrites).toEqual([]);
    expect(errors).toEqual([]);
    fs.writeFileSync(path.join(OUT, "chromium-android-evidence.json"), JSON.stringify({
      engine: "Chromium on Linux CI with mobile/touch emulation",
      viewportWidths: [360, 390, 430, 768],
      loginTokensScopedAway: true,
      browserErrors: errors.length,
      blockedWriteAttempts: blockedWrites.length,
      note: "Android-style Chromium emulation; not a physical Android device."
    }, null, 2));
  } finally {
    await context.close();
  }
});

test("WebKit engine compatibility smoke — isolated touch viewport", async () => {
  const browser = await webkit.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    serviceWorkers: "block"
  });
  const page = await context.newPage();
  try {
    await page.route(/^https:\/\/[^/]+\.supabase\.co\/.*/, route =>
      route.fulfill({ status: 200, contentType: "application/json", body: "[]" })
    );
    const response = await page.goto(APP_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    expect(response).not.toBeNull();
    expect(response.status()).toBe(200);
    await page.waitForFunction(() => !!document.querySelector('link[href*="pearl-emerald-royale.css"]')?.sheet, undefined, { timeout: 30000 });
    const loginToken = await page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--page-bg").trim());
    expect(loginToken).toBe("");
    await page.evaluate(() => {
      document.body.classList.remove("login-mode");
      document.getElementById("loginView")?.classList.add("hidden");
      activeUser = { type: "admin", adminScope: "general", name: "معاينة WebKit", permissions: {} };
      renderAuthenticatedDashboardShell();
      document.getElementById("dashboardSelectionView")?.classList.remove("hidden");
    });
    for (const width of [360, 390, 430, 768, 1440]) {
      await page.setViewportSize({ width, height: width === 768 ? 1024 : width === 1440 ? 1000 : 844 });
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth
      }));
      expect(dimensions.document, `WebKit horizontal overflow at ${width}px`).toBeLessThanOrEqual(dimensions.viewport + 1);
    }
    await page.screenshot({ path: save("11-webkit-touch-smoke.png"), fullPage: true, animations: "disabled" });
    fs.writeFileSync(path.join(OUT, "webkit-evidence.json"), JSON.stringify({
      engine: "WebKit on Linux CI",
      viewportWidths: [360, 390, 430, 768, 1440],
      loginTokensScopedAway: true,
      note: "WebKit engine smoke test; not a physical iOS device or Safari iOS test."
    }, null, 2));
  } finally {
    await context.close();
    await browser.close();
  }
});


test("Pearl & Emerald Royale — attendance, behavior and eight-period chooser", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const blockedWrites = [];
  const errors = [];
  await page.route(/^https:\/\/[^/]+\.supabase\.co\/.*/, async route => {
    const method = route.request().method();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      blockedWrites.push({ method, url: route.request().url() });
      return route.fulfill({ status: 403, contentType: "application/json", body: '{"error":"read-only visual fixture"}' });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (_) {} });
  try {
    const response = await page.goto(APP_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    expect(response).not.toBeNull();
    expect(response.status()).toBe(200);
    await page.waitForFunction(() =>
      typeof renderClassesGrid === "function" &&
      typeof renderBehaviorClassesGrid === "function" &&
      typeof renderPeriodButtons === "function" &&
      typeof db === "object"
    , undefined, { timeout: 30000 });

    // Temporary diagnosis: record the exact caller that hides the behavior
    // session after the period-selection handler has opened it.
    await page.evaluate(() => {
      const target = document.getElementById("behaviorSessionView");
      const tokenList = target.classList;
      window.__behaviorViewTrace = [];
      for (const method of ["add", "remove", "toggle", "replace"]) {
        const original = DOMTokenList.prototype[method];
        DOMTokenList.prototype[method] = function (...args) {
          if (this === tokenList) {
            window.__behaviorViewTrace.push({
              method, args: args.map(String), className: target.className,
              stack: new Error().stack
            });
          }
          return original.apply(this, args);
        };
      }
      new MutationObserver(records => {
        for (const record of records) {
          window.__behaviorViewTrace.push({
            mutation: true, className: target.className,
            stack: "mutation observer"
          });
        }
      }).observe(target, { attributes: true, attributeFilter: ["class"] });
    });

    await page.evaluate(() => {
      // Fix only the clock used for period-status rendering. CI may run after
      // 22:00 in Muscat; deriving periods from that wall clock can wrap periods
      // 7–8 past midnight and turn future lessons into false missed lessons.
      // Keep the real Oman date and weekday, but use a stable 10:00 school time.
      const actualNowParts = omanNowParts();
      window.omanNowParts = () => ({ ...actualNowParts, minutes: 10 * 60 });
      const today = getOmanLocalDate();
      const now = omanNowParts().minutes;
      const time = value => {
        const safe = (value + 1440) % 1440;
        return String(Math.floor(safe / 60)).padStart(2, "0") + ":" + String(safe % 60).padStart(2, "0");
      };
      // Keep the missed lesson earlier on the same Oman-local day, including
      // test runs shortly after midnight (never wrap it into the previous night).
      const missedStart = Math.max(0, now - 30);
      const missedEnd = Math.max(0, now - 10);
      db.classes = ["9/1", "9/2", "10/1", "10/2", "11/3", "11/2", "12/3", "12/2"];
      db.students = [];
      db.attendance = {
        [today + "_9/1_p1"]: { teacher: "fixture", records: {} },
        [today + "_9/1_p2"]: { teacher: "fixture", records: {} }, // Current lesson stays yellow even when a record exists.
        [today + "_9/1_p6"]: { teacher: "fixture", records: {} }
      };
      db.behaviors = {
        [today + "_9/2_p1"]: { teacher: "fixture", records: {} }
      };
      db.dutyModule = {
        subjectDays: {}, graceMinutes: 5, records: [],
        periods: [
          { start: time(now - 120), end: time(now - 90) },
          // Keep the current lesson active while the multi-viewport layout loop runs.
          { start: time(now - 30), end: time(now + 30) },
          { start: time(now + 40), end: time(now + 50) },
          { start: time(missedStart), end: time(missedEnd) },
          { start: time(now + 60), end: time(now + 70) },
          { start: time(now + 80), end: time(now + 90) },
          { start: time(now + 100), end: time(now + 110) },
          { start: time(now + 120), end: time(now + 130) }
        ]
      };
      document.querySelectorAll("#classesView,#behaviorClassesView,#attendanceView,#behaviorSessionView,#selectPeriodModal")
        .forEach(node => node.classList.add("hidden"));
      renderClassesGrid();
      renderBehaviorClassesGrid();
      document.getElementById("classesView").classList.remove("hidden");
    });

    const attendanceGrid = page.locator("#classesGrid");
    await expect(attendanceGrid.locator(".pe-grade-col")).toHaveCount(4);
    await expect(attendanceGrid.locator(".pe-grade-col").nth(0)).toHaveAttribute("data-grade", "9");
    await expect(attendanceGrid.locator(".pe-grade-col").nth(1)).toHaveAttribute("data-grade", "10");
    await expect(attendanceGrid.locator(".pe-grade-col").nth(2)).toHaveAttribute("data-grade", "11");
    await expect(attendanceGrid.locator(".pe-grade-col").nth(3)).toHaveAttribute("data-grade", "12");
    await expect(attendanceGrid.locator(".pe-grade-count")).toHaveCount(0);
    await expect(attendanceGrid.locator(".pe-grade-head")).toHaveText(["التاسع", "العاشر", "الحادي عشر", "الثاني عشر"]);
    await expect(attendanceGrid.locator(".pe-class-card")).toHaveCount(8);
    const grade11Label = attendanceGrid.locator('[data-class-key="11/3"] .pe-class-label-ltr');
    await expect(attendanceGrid.locator('[data-class-key="9/1"] .pe-class-label-ltr')).toHaveText("9/1");
    await expect(grade11Label).toHaveText("11/3");
    await expect(attendanceGrid.locator('[data-class-key="12/3"] .pe-class-label-ltr')).toHaveText("12/3");
    await expect(grade11Label).toHaveAttribute("dir", "ltr");
    await expect(grade11Label).toHaveAttribute("lang", "en");
    await expect(grade11Label.locator(".pe-class-label-ar")).toHaveCount(0);
    await expect(attendanceGrid.locator('[data-class-key="11/3"]')).toHaveAttribute("aria-label", "اختيار الصف 11/3");

    // A single LTR text run renders digits only, with grade before section.
    await page.setViewportSize({ width: 768, height: 1024 });
    const wideLabelGeometry = await grade11Label.evaluate(el => {
      const node = el.firstChild;
      const centers = Array.from(node.textContent, (_, index) => {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getBoundingClientRect();
        return rect.left + rect.width / 2;
      });
      return {
        text: el.textContent,
        direction: getComputedStyle(el).direction,
        unicodeBidi: getComputedStyle(el).unicodeBidi,
        centers
      };
    });
    expect(wideLabelGeometry.text).toBe("11/3");
    expect(wideLabelGeometry.direction).toBe("ltr");
    expect(wideLabelGeometry.unicodeBidi).toBe("isolate");
    expect(wideLabelGeometry.centers).toHaveLength(4);
    expect(wideLabelGeometry.centers[0]).toBeLessThan(wideLabelGeometry.centers[1]);
    expect(wideLabelGeometry.centers[1]).toBeLessThan(wideLabelGeometry.centers[2]);
    expect(wideLabelGeometry.centers[2]).toBeLessThan(wideLabelGeometry.centers[3]);

    // Narrow phones keep this numeric label on one line; it never stacks.
    await page.setViewportSize({ width: 320, height: 568 });
    const narrowLabelGeometry = await grade11Label.evaluate(el => ({
      text: el.textContent,
      direction: getComputedStyle(el).direction,
      whiteSpace: getComputedStyle(el).whiteSpace,
      height: el.getBoundingClientRect().height
    }));
    expect(narrowLabelGeometry.text).toBe("11/3");
    expect(narrowLabelGeometry.direction).toBe("ltr");
    expect(narrowLabelGeometry.whiteSpace).toBe("nowrap");
    expect(narrowLabelGeometry.height).toBeLessThan(30);
    const renderedClassLabels = await attendanceGrid.locator(".pe-class-name").allTextContents();
    expect(renderedClassLabels.every(label => /^\d+\/\d+$/.test(label.trim()))).toBe(true);
    await expect(attendanceGrid.locator('[data-class-key="9/1"] .pe-class-stat')).toContainText("رُصد");
    await expect(attendanceGrid.locator('[data-class-key="9/2"] .pe-class-stat')).toContainText("لم يُرصد");

    const lightGradeAccent = await attendanceGrid.locator('[data-grade="9"] .pe-class-card').first().evaluate(el =>
      getComputedStyle(el.closest(".pe-grade-col")).getPropertyValue("--pe-grade-accent").trim()
    );
    expect(lightGradeAccent).toBe("#2563eb");
    const emptyCardStyle = await attendanceGrid.locator('[data-class-key="9/2"]').evaluate(el => ({
      borderStyle: getComputedStyle(el).borderTopStyle,
      badgeColor: getComputedStyle(el.querySelector(".pe-class-stat")).color
    }));
    expect(emptyCardStyle.borderStyle).toBe("dashed");
    expect(emptyCardStyle.badgeColor).toBe("rgb(166, 27, 80)");
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    const darkGradePaint = await attendanceGrid.locator('[data-grade="9"] .pe-class-card').first().evaluate(el => getComputedStyle(el).backgroundImage);
    expect(darkGradePaint).toContain("rgb(38, 63, 92)");
    const darkClassContrast = await page.evaluate(() => {
      const labels = Array.from(document.querySelectorAll("#classesGrid .pe-class-name"));
      const read = selector => getComputedStyle(document.querySelector(selector)).backgroundImage;
      return {
        labels: labels.map(el => ({ color: getComputedStyle(el).color, fill: getComputedStyle(el).webkitTextFillColor, visible: getComputedStyle(el).visibility, opacity: getComputedStyle(el).opacity })),
        grade11: read('#classesGrid [data-grade="11"] .pe-class-card'),
        grade12: read('#classesGrid [data-grade="12"] .pe-class-card')
      };
    });
    expect(darkClassContrast.labels.length).toBe(8);
    expect(darkClassContrast.labels.every(item => item.color === "rgb(255, 255, 255)" && item.fill === "rgb(255, 255, 255)" && item.visible === "visible" && item.opacity === "1")).toBe(true);
    expect(darkClassContrast.grade11).not.toBe(darkClassContrast.grade12);
    expect(darkClassContrast.grade11).toContain("rgb(101, 67, 38)");
    expect(darkClassContrast.grade12).toContain("rgb(12, 35, 60)");
    await page.screenshot({ path: save("13-attendance-classes-mobile-dark.png"), fullPage: true, animations: "disabled" });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    await page.screenshot({ path: save("13-attendance-classes-mobile-light.png"), fullPage: true, animations: "disabled" });

    for (const [width, expectedColumns] of [[320, 4], [360, 4], [390, 4], [430, 4], [560, 4], [768, 4], [900, 4], [1440, 4]]) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : width === 768 ? 1024 : 844 });
      const dimensions = await page.evaluate(() => {
        const grid = document.getElementById("classesGrid");
        const cards = Array.from(grid.querySelectorAll(".pe-class-card"));
        const cardContentFits = cards.every(card => {
          const cardRect = card.getBoundingClientRect();
          return Array.from(card.querySelectorAll(".pe-class-name,.pe-class-stat")).every(node => {
            const rect = node.getBoundingClientRect();
            return rect.left >= cardRect.left - 1 && rect.right <= cardRect.right + 1;
          });
        });
        const gradeHeadersFit = Array.from(grid.querySelectorAll(".pe-grade-head")).every(head => {
          const headRect = head.getBoundingClientRect();
          const titleRect = head.querySelector(".pe-grade-title").getBoundingClientRect();
          return titleRect.left >= headRect.left - 1 && titleRect.right <= headRect.right + 1;
        });
        return {
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
          gridClient: grid.clientWidth,
          gridScroll: grid.scrollWidth,
          columns: getComputedStyle(grid).gridTemplateColumns.trim().split(" ").filter(Boolean).length,
          direction: getComputedStyle(grid).direction,
          cardContentFits,
          gradeHeadersFit
        };
      });
      expect(dimensions.columns,"Four grade columns at "+width+"px").toBe(expectedColumns);
      expect(dimensions.direction,"Grade columns retain RTL reading order").toBe("rtl");
      expect(dimensions.cardContentFits,"Class labels and status badges fit at "+width+"px").toBe(true);
      expect(dimensions.gradeHeadersFit,"Full grade names fit at "+width+"px").toBe(true);
      expect(dimensions.document,"Attendance classes horizontal overflow at "+width).toBeLessThanOrEqual(dimensions.viewport + 1);
      expect(dimensions.gridScroll,"Attendance grid horizontal overflow at "+width).toBeLessThanOrEqual(dimensions.gridClient + 1);
    }

    await page.locator('#classesGrid .pe-class-card[data-class-key="9/1"]').click();
    const modal = page.locator("#selectPeriodModal");
    await expect(modal).toBeVisible();
    await expect(modal.locator("#periodButtonsGrid .pe-period-card")).toHaveCount(8);
    await expect(modal.locator("#pePeriodSubtitle")).toContainText("رصد الغياب");
    await expect(modal.locator("#pePeriodClassPill .pe-class-label-ltr")).toHaveText("9/1");
    await expect(modal.locator("#pePeriodClassPill .pe-class-label-ltr")).toHaveCSS("unicode-bidi", "isolate");
    await expect(modal.locator(".pe-period-card.is-recorded")).toHaveCount(2);
    await expect(modal.locator(".pe-period-card.is-current")).toHaveCount(1);
    await expect(modal.locator(".pe-period-card.is-missed")).toHaveCount(1);
    await expect(modal.locator(".pe-period-card.is-upcoming")).toHaveCount(4);
    await expect(modal.locator(".pe-period-card.is-current .pe-period-badge")).toHaveText("الحصة الجارية");
    await expect(modal.locator(".pe-period-card.is-recorded .pe-period-badge").first()).toHaveText("مرصودة");
    await expect(modal.locator(".pe-period-card.is-missed .pe-period-badge")).toHaveText("لم تُرصد");
    const periodPalette = await modal.evaluate(root => {
      const read = state => {
        const card = root.querySelector(".pe-period-card." + state);
        const style = getComputedStyle(card);
        return { badge: card.querySelector(".pe-period-badge").textContent.trim(), backgroundImage: style.backgroundImage, backgroundColor: style.backgroundColor };
      };
      return { recorded: read("is-recorded"), current: read("is-current"), missed: read("is-missed") };
    });
    expect(periodPalette.recorded.backgroundColor).toBe("rgb(226, 241, 234)");
    expect(periodPalette.current.backgroundImage).toContain("rgb(255, 244, 194)");
    expect(periodPalette.missed.backgroundImage).toContain("rgb(255, 240, 238)");

    await page.setViewportSize({ width: 320, height: 568 });
    const modalFit = await modal.evaluate(el => {
      const list = el.querySelector("#periodButtonsGrid");
      const cards = Array.from(list.querySelectorAll(".pe-period-card")).map(card => {
        const rect = card.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, height: rect.height };
      });
      return {
        modalHeight: el.getBoundingClientRect().height,
        viewportHeight: window.innerHeight,
        listClientHeight: list.clientHeight,
        listScrollHeight: list.scrollHeight,
        cards,
        horizontalOverflow: el.scrollWidth > el.clientWidth
      };
    });
    expect(Math.abs(modalFit.modalHeight - modalFit.viewportHeight)).toBeLessThanOrEqual(1);
    expect(modalFit.listScrollHeight, "All eight periods must fit without vertical scrolling").toBeLessThanOrEqual(modalFit.listClientHeight + 1);
    expect(modalFit.cards).toHaveLength(8);
    expect(modalFit.cards.every(card => card.top >= 0 && card.bottom <= modalFit.viewportHeight && card.height >= 38)).toBe(true);
    expect(modalFit.horizontalOverflow).toBe(false);
    await page.screenshot({ path: save("14-period-modal-mobile-320-light.png"), fullPage: true, animations: "disabled" });

    await page.evaluate(() => document.documentElement.classList.add("dark"));
    const darkPeriodPalette = await modal.evaluate(root => {
      const read = state => getComputedStyle(root.querySelector(".pe-period-card." + state)).backgroundImage;
      return { current: read("is-current"), missed: read("is-missed") };
    });
    expect(darkPeriodPalette.current).toContain("rgb(102, 83, 30)");
    expect(darkPeriodPalette.missed).toContain("rgb(66, 31, 34)");
    await page.screenshot({ path: save("14-period-modal-mobile-320-dark.png"), fullPage: true, animations: "disabled" });
    await expect(modal.locator(".pe-period-card.is-current")).toBeVisible();
    await page.evaluate(() => document.documentElement.classList.remove("dark"));

    await modal.locator(".pe-period-card.is-current").click();
    await expect(page.locator("#attendanceView")).toBeVisible();
    await expect(page.locator("#sessionPeriodSelect")).toHaveValue("2");
    await expect(page.locator("#selectedClassTitle .pe-class-label-ltr")).toHaveText("9/1");

    await page.evaluate(() => {
      document.getElementById("attendanceView").classList.add("hidden");
      document.getElementById("behaviorClassesView").classList.remove("hidden");
      renderBehaviorClassesGrid();
    });
    const behaviorGrid = page.locator("#behaviorClassesGrid");
    await expect(behaviorGrid.locator(".pe-grade-col")).toHaveCount(4);
    await expect(behaviorGrid.locator(".pe-grade-count")).toHaveCount(0);
    await expect(behaviorGrid.locator(".pe-grade-head")).toHaveText(["التاسع", "العاشر", "الحادي عشر", "الثاني عشر"]);
    await expect(behaviorGrid.locator(".pe-class-card")).toHaveCount(8);
    await expect(behaviorGrid.locator('[data-class-key="11/3"] .pe-class-label-ltr')).toHaveText("11/3");
    await behaviorGrid.locator('.pe-class-card[data-class-key="11/3"]').click();
    await expect(modal).toBeVisible();
    await expect(modal.locator("#pePeriodClassPill .pe-class-label-ltr")).toHaveText("11/3");
    await expect(modal.locator("#pePeriodClassPill .pe-class-label-ltr")).toHaveCSS("unicode-bidi", "isolate");
    await page.evaluate(() => document.getElementById("selectPeriodModal")?.classList.add("hidden"));
    await expect(behaviorGrid.locator(".pe-class-stat")).toHaveCount(0);
    await page.screenshot({ path: save("15-behavior-classes-mobile-light.png"), fullPage: true, animations: "disabled" });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.screenshot({ path: save("15-behavior-classes-mobile-dark.png"), fullPage: true, animations: "disabled" });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));

    await page.locator('#behaviorClassesGrid .pe-class-card[data-class-key="9/2"]').click();
    await expect(modal).toBeVisible();
    await expect(modal.locator("#pePeriodSubtitle")).toContainText("رصد السلوك");
    await expect(modal.locator("#pePeriodClassPill .pe-class-label-ltr")).toHaveText("9/2");
    await expect(modal.locator(".pe-period-card.is-recorded")).toHaveCount(1);
    const behaviorPeriodDebugBefore = await page.evaluate(() => ({
      pendingMode, pendingTargetClass, behaviorDirty,
      currentPeriodCards: document.querySelectorAll("#periodButtonsGrid .pe-period-card.is-current").length,
      behaviorViewHidden: document.getElementById("behaviorSessionView").classList.contains("hidden")
    }));
    console.log("BEHAVIOR_PERIOD_DEBUG_BEFORE", JSON.stringify(behaviorPeriodDebugBefore));
    await modal.locator(".pe-period-card.is-current").click();
    await page.waitForTimeout(150);
    const behaviorPeriodDebugAfter = await page.evaluate(() => ({
      pendingMode, pendingTargetClass, behaviorDirty,
      modalHidden: document.getElementById("selectPeriodModal").classList.contains("hidden"),
      behaviorViewHidden: document.getElementById("behaviorSessionView").classList.contains("hidden"),
      confirmVisible: !document.getElementById("customConfirmModal")?.classList.contains("hidden")
    }));
    console.log("BEHAVIOR_PERIOD_DEBUG_AFTER", JSON.stringify(behaviorPeriodDebugAfter));
    await page.waitForTimeout(750);
    console.log("BEHAVIOR_VIEW_CALL_TRACE", JSON.stringify(await page.evaluate(() => ({
      trace: window.__behaviorViewTrace,
      activeUser: activeUser?.name || null,
      loginVisible: !document.getElementById("loginView").classList.contains("hidden"),
      confirmModal: document.getElementById("customConfirmModal")?.className || "missing",
      sessionClass: document.getElementById("behaviorSessionView").className,
      ancestors: (() => {
        const rows = [];
        let node = document.getElementById("behaviorSessionView");
        while (node) {
          const style = getComputedStyle(node);
          rows.push({
            tag: node.tagName, id: node.id, className: typeof node.className === "string" ? node.className : "",
            display: style.display, visibility: style.visibility,
            rect: (() => { const r = node.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height,top:r.top,bottom:r.bottom}; })(),
            offset: { width: node.offsetWidth, height: node.offsetHeight },
            scroll: { width: node.scrollWidth, height: node.scrollHeight },
            hidden: node.classList?.contains("hidden") || false
          });
          node = node.parentElement;
        }
        return rows;
      })(),
      firstChild: (() => { const node = document.getElementById("behaviorSessionView").firstElementChild; if(!node) return null; const r=node.getBoundingClientRect(); return {tag:node.tagName,className:node.className,rect:{width:r.width,height:r.height,top:r.top,bottom:r.bottom},display:getComputedStyle(node).display,visibility:getComputedStyle(node).visibility}; })()
    }))));
    await expect(page.locator("#behaviorSessionView")).toBeVisible();
    await expect(page.locator("#behaviorPeriodSelect")).toHaveValue("2");
    await expect(page.locator("#selectedBehaviorClassTitle .pe-class-label-ltr")).toHaveText("9/2");

    expect(blockedWrites).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
