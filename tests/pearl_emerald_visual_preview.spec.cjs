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
  await page.setViewportSize({ width: 1440, height: 1000 });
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
        payload?.action === "timetable_substitution_preview") {
      readOnlyFixtureRequests.push({ method, host: url.hostname, path: url.pathname, action: payload.action });
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          active: true,
          periodCount: 8,
          version: { period_count: 8 },
          absentTeachers: ["معلم تجريبي"],
          periodPointsByPeriod: [
            { period: 1, points: 1 }, { period: 2, points: 1 },
            { period: 3, points: 1.5 }, { period: 4, points: 1.5 },
            { period: 5, points: 3 }, { period: 6, points: 2.5 },
            { period: 7, points: 4 }, { period: 8, points: 5 }
          ],
          lessonsByAbsentTeacher: [{
            absentTeacherName: "معلم تجريبي",
            lessons: [
              { period: 1, className: "10/1", subject: "رياضيات" },
              { period: 4, className: "10/2", subject: "علوم" }
            ]
          }]
        })
      });
    }
    if (method === "POST" &&
        url.pathname === "/functions/v1/timetable-management" &&
        payload?.action === "timetable_substitution_archive") {
      readOnlyFixtureRequests.push({ method, host: url.hostname, path: url.pathname, action: payload.action });
      return route.fulfill({ status: 200, headers, body: JSON.stringify({ archive: [] }) });
    }
    if (method === "POST" &&
        url.pathname === "/functions/v1/timetable-management" &&
        payload?.action === "timetable_substitution_stats") {
      readOnlyFixtureRequests.push({ method, host: url.hostname, path: url.pathname, action: payload.action });
      const teachers = [{
        teacherName: "QA بديل ألف", pointsBalance: 10, substitutionCount: 2, coveredAbsenceDays: 1,
        periods: Array.from({ length: 8 }, (_, i) => ({ period: i + 1, count: i === 2 ? 2 : 0 }))
      },{
        teacherName: "QA بديل باء", pointsBalance: 18, substitutionCount: 1, coveredAbsenceDays: 1,
        periods: Array.from({ length: 8 }, (_, i) => ({ period: i + 1, count: i === 5 ? 1 : 0 }))
      }];
      return route.fulfill({ status: 200, headers, body: JSON.stringify({
        ownStats: null, teachers, topPoints: teachers, mostSubstitutions: teachers,
        mostCoveredAbsenceDays: teachers
      }) });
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
    const reserveCss = document.querySelector('link[href*="reserve-masterpiece.css"]');
    return !!(css && css.sheet && reserveCss && reserveCss.sheet);
  }, undefined, { timeout: 30000 });

  const css = await page.evaluate(() => ({
    loaded: !!document.querySelector('link[href*="pearl-emerald-royale.css"]')?.sheet,
    reserveThemeLoaded: !!document.querySelector('link[href*="reserve-masterpiece.css"]')?.sheet,
    reservePalette: getComputedStyle(document.getElementById("substitutionView")).getPropertyValue("--sx-brass").trim(),
    reserveSurface: getComputedStyle(document.getElementById("substitutionView")).getPropertyValue("--sx-paper").trim(),
    reserveMuted: getComputedStyle(document.getElementById("substitutionView")).getPropertyValue("--sx-muted").trim(),
    reserveTeal: getComputedStyle(document.getElementById("substitutionView")).getPropertyValue("--sx-teal").trim(),
    reserveThemeHref: document.querySelector('link[href*="reserve-masterpiece.css"]')?.getAttribute("href") || "",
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
  expect(css.reserveThemeLoaded).toBe(true);
  expect(css.reservePalette).toBe("#E0A21A");
  expect(css.reserveSurface).toBe("#F1F3EF");
  expect(css.reserveMuted).toBe("#66727F");
  expect(css.reserveTeal).toBe("#0E8A6B");
  expect(css.reserveThemeHref).toContain("reserve-masterpiece.css");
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
  await page.screenshot({ path: save("03-dashboard-desktop-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "dashboard dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.evaluate(() => {
    document.getElementById("dashboardSelectionView")?.classList.add("hidden");
    window.openAdminRecordsCenter();
  });
  const hub = page.locator("#adminRecordsCenterModal");
  await expect(hub).toBeVisible();
  await expect(hub.locator(".arc-portal")).toHaveCount(3);
  await page.screenshot({ path: save("04-administration-hub.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "administration hub light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("04-administration-hub-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "administration hub dark");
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

  await page.evaluate(() => { window.__reserveOriginalLoadStats = window.substitutionLoadStats; window.substitutionLoadStats = async () => {}; });
  await showOnly(page, "substitutionView");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    if (typeof window.subxNavigateToScreen !== "function") throw new Error("Reserve date screen was not mounted");
    window.subxNavigateToScreen("date", false);
  });
  const reserveDateCard = page.locator("#substitutionView .subx-date-card-enhanced");
  await expect(reserveDateCard).toHaveCount(1);
  await expect(page.locator("#subxScreen_hub")).not.toBeVisible();
  await expect(page.locator("#subxScreen_date")).toBeVisible();
  await expect(reserveDateCard.locator("#subxTodayDateText")).toBeVisible();
  await expect(reserveDateCard.locator("#subxTodayDateText")).not.toBeEmpty();
  await expect(reserveDateCard.locator("#subxDateTomorrowButton")).toBeVisible();
  await expect(reserveDateCard.locator("#subxDateFullText")).not.toBeEmpty();
  await expect(page.getByRole("button", { name: /التالي: تحديد المعلم الغائب/ })).toBeVisible();
  const defaultDateState = await page.evaluate(() => {
    const today = window.getOmanLocalDate?.() || new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(today + "T00:00:00Z");
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const calendarTomorrow = tomorrow.toISOString().slice(0, 10);
    while (tomorrow.getUTCDay() > 4) tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const expectedDistributionDate = tomorrow.toISOString().slice(0, 10);
    const input = document.getElementById("substitutionDate");
    return {
      todayMin: input?.min,
      selectedDate: input?.value,
      expectedDistributionDate,
      relativeLabel: input?.value === today ? "اليوم" : input?.value === calendarTomorrow ? "غدًا" : input?.value === expectedDistributionDate ? "أول يوم دراسي قادم" : "التاريخ المحدد",
      nativeDateInputPreserved: input?.type === "date",
      oldCalendarRemoved: !document.querySelector("#subxCanonicalDatePicker, .subx-calendar-panel, .subx-date-quick-actions"),
      visibleDateControls: Array.from(document.querySelectorAll("#substitutionView .subx-screen.is-visible button")).map(button => button.textContent.trim())
    };
  });
  expect(defaultDateState.todayMin).not.toBe("");
  expect(defaultDateState.selectedDate).toBe(defaultDateState.expectedDistributionDate);
  await expect(reserveDateCard.locator("#subxDateRelativeText")).toHaveText(defaultDateState.relativeLabel);
  expect(defaultDateState.nativeDateInputPreserved).toBe(true);
  expect(defaultDateState.oldCalendarRemoved).toBe(true);
  expect(defaultDateState.visibleDateControls.some(text => text.includes("التالي: تحديد المعلم الغائب"))).toBe(true);
  await page.evaluate(() => {
    const input = document.getElementById("substitutionDate");
    input.showPicker = () => { input.dataset.testPickerOpened = "true"; };
  });
  await reserveDateCard.locator("#subxDateTomorrowButton").click();
  await expect(page.locator("#substitutionDate")).toHaveAttribute("data-test-picker-opened", "true");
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
    window.subxNavigateToScreen("hub", false);
  });
  const reserveHubVisual = await page.evaluate(() => {
    const hub = document.getElementById("subxScreen_hub");
    const firstTile = hub?.querySelector(".subx-hub-rect");
    return {
      tiles: hub?.querySelectorAll(".subx-hub-rect").length || 0,
      columns: getComputedStyle(hub).gridTemplateColumns.split(" ").filter(Boolean).length,
      tileRadius: firstTile ? getComputedStyle(firstTile).borderRadius : "",
      palette: getComputedStyle(document.getElementById("substitutionView")).getPropertyValue("--sx-brass").trim()
    };
  });
  expect(reserveHubVisual.tiles).toBe(4);
  expect(reserveHubVisual.columns).toBe(2);
  expect(reserveHubVisual.tileRadius).toBe("24px");
  expect(reserveHubVisual.palette).toBe("#E0A21A");
  await page.screenshot({ path: save("10-substitution-workspace.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "substitution light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-workspace-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "substitution dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.evaluate(() => window.subxNavigateToScreen("edit", false));
  await expect(page.locator("#subxEditMountArea")).toBeVisible();
  await page.screenshot({ path: save("10-substitution-edit-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve edit light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-edit-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve edit dark");
  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
    window.subxNavigateToScreen("archive", false);
  });
  await expect(page.locator("#subxArchiveMountArea")).toBeVisible();
  await page.screenshot({ path: save("10-substitution-archive-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve archive light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-archive-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve archive dark");
  await page.evaluate(async () => {
    document.documentElement.classList.remove("dark");
    const dateInput = document.getElementById("substitutionDate");
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const dateParts = Object.fromEntries(parts.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
    const omanToday = dateParts.year + "-" + dateParts.month + "-" + dateParts.day;
    const studyDate = new Date(omanToday + "T12:00:00Z");
    while (studyDate.getUTCDay() > 4) studyDate.setUTCDate(studyDate.getUTCDate() + 1);
    if (dateInput) dateInput.value = studyDate.toISOString().slice(0, 10);
    if (typeof window.substitutionDateChanged !== "function") throw new Error("Reserve date-change loader is unavailable");
    await window.substitutionDateChanged();
    if (typeof window.__reserveOriginalLoadStats === "function") window.substitutionLoadStats = window.__reserveOriginalLoadStats;
    window.subxNavigateToScreen("stats", false);
    // Isolated visual fixture: expose the existing stats panel for responsive inspection
    // without changing the production role/permission visibility logic.
    document.getElementById("substitutionStatsPanel")?.classList.remove("hidden");
  });
  await expect(page.locator("#subxScreen_stats")).toBeVisible();
  await expect.poll(() => readOnlyFixtureRequests.map(request => request.action)).toContain("timetable_substitution_stats");
  await expect(page.locator("#substitutionStatsPanel")).toBeVisible();
  await expect(page.locator("#substitutionStatsContent .subx-stats-mobile-card")).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#substitutionStatsContent .subx-stats-mobile-cards")).toBeVisible();
  await page.screenshot({ path: save("10-substitution-stats-mobile-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve stats mobile cards");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => window.innerWidth)).toBe(390);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-stats-mobile-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve stats mobile dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: save("10-substitution-stats-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve stats light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-stats-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve stats dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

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
  await expect(page.locator("#substitutionView + #timetableDailyAbsenceReasonModal")).toBeVisible();
  const reasonDialogStyle = await reasonDialog.locator(".tt-absence-reason-dialog").evaluate(node => ({
    background: getComputedStyle(node).backgroundColor,
    borderRadius: getComputedStyle(node).borderTopLeftRadius
  }));
  expect(reasonDialogStyle.borderRadius).not.toBe("0px");
  await expect(absenteeCheckbox).not.toBeChecked();
  await expect(reserveGenerateButton).toBeDisabled();
  await page.screenshot({ path: save("10-substitution-absence-reason-modal-mobile.png"), fullPage: true, animations: "disabled" });
  const sickReasonOption = reasonDialog.locator('label.tt-absence-reason-option:has(input[name="ttAbsenceReasonChoice"][value="مرضية"])');
  await expect(sickReasonOption).toHaveCount(1);
  await sickReasonOption.click();
  await expect(reasonDialog.locator('input[name="ttAbsenceReasonChoice"][value="مرضية"]')).toBeChecked();
  await reasonDialog.locator("[data-absence-reason-confirm]").click();
  await expect(reasonDialog).toHaveCount(0);
  await expect(absenteeCheckbox).toBeChecked();
  await expect(absenteeCheckbox).toBeEnabled();
  await expect(absenteeCheckbox.locator("xpath=..")).toContainText("سبب الغياب: مرضية");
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
  // Return to a real desktop viewport before asserting desktop board geometry.
  await page.setViewportSize({ width: 1440, height: 1000 });
  expect(await page.evaluate(() => window.innerWidth)).toBe(1440);
  await expect(page.locator("#subxBoardV2")).toBeVisible();
  await expect(page.locator("#subxBoardV2Grid .subx-v2-period-head")).toHaveCount(8);
  await expect(page.locator("#subxBoardV2Grid")).toHaveCSS("min-width", "889px");
  await expect.poll(() => page.locator("#subxBoardV2 .subx-v2-board-card").evaluate(node => Math.round(node.getBoundingClientRect().width))).toBeGreaterThanOrEqual(925);
  await expect(page.locator("#subxBoardV2Grid .subx-v2-lesson.is-not-proposed")).toHaveCount(2);
  await expect(page.locator("#subxBoardV2Grid")).toContainText("بانتظار الاقتراح العادل");
  await expectResponsiveNoOverflow(page, "reserve board before proposal");
  await page.evaluate(() => {
    window.__reserveConfirmResult = null;
    window.subxConfirmReserveAction("تأكيد تجريبي دون أي عملية حفظ.", {
      title: "تأكيد الإجراء", confirmText: "تأكيد"
    }).then(value => { window.__reserveConfirmResult = value; });
  });
  await expect(page.locator("#substitutionView + #subxReserveConfirmModal")).toBeVisible();
  await expect(page.locator("#subxReserveConfirmModal")).toContainText("تأكيد تجريبي دون أي عملية حفظ");
  await page.locator("#subxReserveConfirmModal .subx-reserve-confirm-cancel").click();
  await expect.poll(() => page.evaluate(() => window.__reserveConfirmResult)).toBe(false);
  await page.evaluate(() => {
    window.__reserveConfirmResult = null;
    window.subxConfirmReserveAction("تأكيد تجريبي دون أي عملية حفظ.", {
      title: "تأكيد الإجراء", confirmText: "تأكيد"
    }).then(value => { window.__reserveConfirmResult = value; });
  });
  await page.locator("#subxReserveConfirmModal .subx-reserve-confirm-accept").click();
  await expect.poll(() => page.evaluate(() => window.__reserveConfirmResult)).toBe(true);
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
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-generate-button-svg-desktop-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve generate button dark desktop");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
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

  // Exercise the V2 presentation bridge with synthetic-only data. No teacher directory
  // or production preview/save call is used by this fixture.
  await page.evaluate(() => {
    window.subxNavigateToScreen("smart", false);
    document.getElementById("substitutionPlanPanel")?.classList.remove("hidden");
    window.dispatchEvent(new CustomEvent("subx:stats-loaded", { detail: { teachers: [
      { teacherName: "QA بديل ألف", pointsBalance: 10 },
      { teacherName: "QA بديل باء", pointsBalance: 18 }
    ] } }));
    window.dispatchEvent(new CustomEvent("subx:plan-rendered", { detail: {
      periodCount: 8,
      animate: true,
      periodPointsByPeriod: [
        { period: 1, points: 1 }, { period: 2, points: 1 },
        { period: 3, points: 1.5 }, { period: 4, points: 1.5 },
        { period: 5, points: 3 }, { period: 6, points: 2.5 },
        { period: 7, points: 4 }, { period: 8, points: 5 }
      ],
      absentTeacherNames: ["QA غائب تجريبي"],
      assignments: [
        { rowIndex: 0, absentTeacherName: "QA غائب تجريبي", period: 3, className: "11/1", subject: "رياضيات", substituteTeacherName: "QA بديل ألف", effortPoints: 3.75, pointsBalance: 10 },
        { rowIndex: 1, absentTeacherName: "QA غائب تجريبي", period: 6, className: "11/2", subject: "علوم", substituteTeacherName: "QA بديل باء", effortPoints: 6.25, pointsBalance: 18 }
      ],
      existingAssignments: [
        { absentTeacherName: "QA غائب تجريبي", period: 2, className: "11/3", subject: "لغة عربية", substituteTeacherName: "QA محفوظ مسبقاً" }
      ],
      unassigned: [
        { absentTeacherName: "QA غائب تجريبي", period: 8, className: "11/4", subject: "لغة إنجليزية" }
      ]
    } }));
  });
  await expect(page.locator("#subxBoardV2")).toBeVisible();
  await expect(page.locator("#subxBoardV2Grid .subx-v2-period-head")).toHaveCount(8);
  await expect(page.locator("#subxBoardV2Grid .subx-v2-period-head").nth(2)).toContainText("1.50 نقطة");
  await expect(page.locator("#subxBoardV2Grid .subx-v2-period-head").nth(5)).toContainText("2.50 نقطة");
  await expect(page.locator("#subxBoardV2")).toHaveClass(/subx-v2-plan-arrived/);
  await expect(page.locator("#subxBoardV2Grid")).toContainText("3.75 نقطة جهد");
  await expect(page.locator("#subxBoardV2Grid")).toContainText("6.25 نقطة جهد");
  await expect(page.locator("#subxBoardV2Grid .subx-v2-lesson.is-saved")).toContainText("محفوظ مسبقاً");
  await expect(page.locator("#subxBoardV2Grid .subx-v2-lesson.is-unassigned")).toContainText("بانتظار بديل");
  await expect(page.locator("#subxBoardV2Fairness .subx-v2-meter-row")).toHaveCount(2);
  await expect(page.locator("#subxBoardV2Fairness")).toContainText("متوسط المجموعة الظاهرة");
  await page.evaluate(() => {
    const content = document.getElementById("subxCandidateDetailsV2Content");
    content.innerHTML = '<section class="subx-review-absent"><article class="subx-review-slot" data-subx-review-row="0"><div class="subx-review-slot-body"><div class="subx-review-candidates"><button type="button" class="subx-candidate-card" data-subx-select-candidate="0">QA مرشح أصلي</button></div></div></article></section>';
  });
  await page.locator('#subxBoardV2Grid [data-subx-v2-open-row="0"]').click();
  await expect(page.locator("#subxCandidateDetailsV2")).toHaveClass(/is-sheet-open/);
  await expect(page.locator("#subxCandidateDetailsV2")).toHaveAttribute("aria-modal", "true");
  await expect(page.locator("#subxCandidateDetailsV2 .subx-candidate-card")).toContainText("QA مرشح أصلي");
  await expect(page.locator("#subxBoardV2CandidateBackdrop")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#subxCandidateDetailsV2")).not.toHaveClass(/is-sheet-open/);
  await expect(page.locator("#subxBoardV2CandidateBackdrop")).toHaveCount(0);
  await page.screenshot({ path: save("11-reserve-board-eight-periods-desktop-light.png"), fullPage: true, animations: "disabled" });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("11-reserve-board-eight-periods-desktop-dark.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await expect(page.locator("#subxBoardV2Mobile")).toBeVisible();
  await expect(page.locator("#subxBoardV2Mobile .subx-v2-mobile-lesson")).toHaveCount(4);
  await expect(page.locator("#subxBoardV2MobileActions")).toHaveClass(/is-active/);
  await page.screenshot({ path: save("11-reserve-board-eight-periods-mobile-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve board eight-periods mobile light");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => window.innerWidth)).toBe(390);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("11-reserve-board-eight-periods-mobile-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve board eight-periods mobile dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize({ width: 1440, height: 1000 });

  // The same board must follow the active version's returned period_count, not a fixed eight.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("subx:plan-rendered", { detail: {
    periodCount: 7,
    animate: false,
    periodPointsByPeriod: [
      { period: 1, points: 1 }, { period: 2, points: 1 },
      { period: 3, points: 1.5 }, { period: 4, points: 1.5 },
      { period: 5, points: 3 }, { period: 6, points: 2.5 },
      { period: 7, points: 4 }
    ],
    absentTeacherNames: ["QA غائب تجريبي"],
    assignments: [{ rowIndex: 0, absentTeacherName: "QA غائب تجريبي", period: 7, className: "11/1", subject: "رياضيات", substituteTeacherName: "QA بديل ألف", effortPoints: 4.5, pointsBalance: 10 }],
    existingAssignments: [],
    unassigned: []
  } })));
  await expect(page.locator("#subxBoardV2Grid .subx-v2-period-head")).toHaveCount(7);
  await expect(page.locator("#subxBoardV2Grid")).toHaveCSS("min-width", "792px");
  await page.setViewportSize({ width: 360, height: 844 });
  await expect(page.locator("#subxBoardV2Mobile")).toBeVisible();
  await expect(page.locator("#subxBoardV2Mobile .subx-v2-mobile-lesson")).toHaveCount(1);
  await expect(page.locator("#subxBoardV2MobileActions")).toHaveClass(/is-active/);
  await expect(page.locator("#subxBoardV2MobileActions #substitutionGenerateButton")).toHaveCount(1);
  await expect(page.locator("#subxBoardV2MobileActions #substitutionSaveButton")).toHaveCount(1);
  await page.screenshot({ path: save("11-reserve-board-seven-periods-mobile-light.png"), fullPage: true, animations: "disabled" });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("11-reserve-board-seven-periods-mobile-dark.png"), fullPage: true, animations: "disabled" });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await expectResponsiveNoOverflow(page, "reserve board V2 with synthetic plan");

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
    testedViews: ["dashboard", "administration hub", "student affairs", "weekly timetable", "duty periods", "duty class states", "morning assembly", "reserve hub", "reserve date", "reserve absence reason", "reserve smart", "reserve board 7 and 8 periods desktop/mobile light/dark", "reserve edit", "reserve archive", "reserve stats desktop/mobile light/dark"],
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
