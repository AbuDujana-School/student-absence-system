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
  const errors = [];

  // Supabase requests are intercepted before reaching either project.
  await page.route(/^https:\/\/[^/]+\.supabase\.co\/.*/, async route => {
    const req = route.request(), url = new URL(req.url()), method = req.method();
    intercepted.push({ method, host: url.hostname, path: url.pathname });
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json", "content-range": "*/0" };
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (method !== "GET" && method !== "HEAD") {
      blockedWrites.push({ method, host: url.hostname, path: url.pathname });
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

  await showOnly(page, "substitutionView");
  await page.screenshot({ path: save("10-substitution-workspace.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "substitution light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("10-substitution-workspace-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "substitution dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  // Deep reserve workspace coverage: real production adapter + synthetic, in-memory-only content.
  await page.evaluate(() => {
    const root = document.getElementById("substitutionView");
    root?.classList.remove("hidden");
    // Keep visual-only screens fully offline: navigation must not invoke real cloud reads.
    window.timetableLoadOtherDepartmentOptions = async () => {};
    window.renderSubstitutionOtherTeacherChoices = () => {};
    window.substitutionLoadStats = () => {};
    window.substitutionLoadAbsentees = async () => {};
    window.subxNavigateToScreen?.("date", false);
    const date = document.getElementById("substitutionDate");
    if (date && !date.value) date.value = "2026-12-06";
  });
  await page.screenshot({ path: save("11-reserve-wizard-date-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve wizard date light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("11-reserve-wizard-date-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve wizard date dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.evaluate(() => {
    window.subxNavigateToScreen?.("absentees", false);
    const list = document.getElementById("substitutionAbsenteeList");
    if (list) list.innerHTML = [
      ["معلم تجريبي أول","قسم العلوم","مرضية"],
      ["معلم تجريبي ثان","قسم الرياضيات","موعد مستشفى"],
      ["معلم تجريبي ثالث","قسم اللغة العربية","طارئة"]
    ].map((x,i) => '<label class="subx-absentee-card flex items-center gap-3 rounded-2xl border p-4"><input type="checkbox" name="substitutionAbsentTeacher" value="'+x[0]+'" '+(i===0?'checked':'')+'><span class="min-w-0 flex-1"><b class="block">'+x[0]+'</b><small class="block text-slate-500">'+x[1]+'</small><span data-subx-absence-reason class="text-xs font-bold text-emerald-700">'+x[2]+'</span></span></label>').join("");
  });
  await page.screenshot({ path: save("12-reserve-wizard-absentees-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve wizard absentees light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("12-reserve-wizard-absentees-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve wizard absentees dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.evaluate(() => {
    window.subxNavigateToScreen?.("smart", false);
    const panel = document.getElementById("substitutionPlanPanel");
    if (panel) panel.innerHTML = '<div class="subx-glass-card p-4"><h3 class="font-black text-lg">التوزيع المقترح</h3><p class="text-xs text-slate-500">بيانات تجريبية للمعاينة فقط</p><div class="mt-3 grid gap-3 sm:grid-cols-2"><article class="rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><b>الحصة الأولى</b><p class="mt-2 text-sm font-black">معلم بديل تجريبي</p><small>12/1 · العلوم</small></article><article class="rounded-2xl border border-amber-200 bg-amber-50 p-4"><b>الحصة الثالثة</b><p class="mt-2 text-sm font-black">معلم بديل آخر</p><small>11/2 · الرياضيات</small></article></div></div>';
    const dept = document.getElementById("substitutionOtherDepartmentsWrap");
    dept?.classList.remove("hidden");
  });
  const disabledGenerateStyle = await page.locator("#substitutionGenerateButton").evaluate(el => ({
    disabled: el.disabled,
    opacity: getComputedStyle(el).opacity,
    backgroundImage: getComputedStyle(el).backgroundImage,
    color: getComputedStyle(el).color
  }));
  expect(disabledGenerateStyle.disabled).toBe(true);
  expect(disabledGenerateStyle.opacity).toBe("1");
  expect(disabledGenerateStyle.backgroundImage).toContain("linear-gradient");
  expect(disabledGenerateStyle.color).toBe("rgb(255, 255, 255)");
  const generateIconDisplays = await page.locator("#substitutionGenerateButton i").evaluateAll(els => els.map(el => getComputedStyle(el).display));
  expect(generateIconDisplays.every(display => display === "none")).toBe(true);
  const generateDecorativeIcon = await page.locator("#substitutionGenerateButton .subx-smart-generate-icon").evaluate(el => ({ display: getComputedStyle(el).display, width: getComputedStyle(el).width, height: getComputedStyle(el).height }));
  expect(generateDecorativeIcon.display).toBe("none");
  expect(generateDecorativeIcon.width).toBe("0px");
  expect(generateDecorativeIcon.height).toBe("0px");
  const generateSvgDisplays = await page.locator("#substitutionGenerateButton > svg").evaluateAll(els => els.map(el => getComputedStyle(el).display));
  expect(generateSvgDisplays.every(display => display === "none")).toBe(true);
  const generatePseudoContent = await page.locator("#substitutionGenerateButton").evaluate(el => ["::before", "::after"].map(pseudo => getComputedStyle(el, pseudo).content));
  expect(generatePseudoContent.every(content => content === "none")).toBe(true);
  const reserveStylesheetHref = await page.locator('link[rel="stylesheet"][href*="pearl-emerald-royale.css"]').getAttribute("href");
  expect(reserveStylesheetHref).toContain("v=20261206-14");
  const generateLabel = await page.locator("#substitutionGenerateButton").innerText();
  expect(generateLabel).toContain("التوزيع الذكي");
  await page.screenshot({ path: save("13-reserve-wizard-smart-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve wizard smart light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("13-reserve-wizard-smart-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve wizard smart dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.evaluate(() => {
    window.subxNavigateToScreen?.("edit", false);
  });
  // Let the read-only archive request settle before inserting visual-only fixture content.
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const mount = document.getElementById("subxEditMountArea");
    if (mount) mount.innerHTML = '<article class="subx-glass-card p-4"><div class="flex flex-wrap items-center justify-between gap-3"><div><b>معلم غائب تجريبي</b><p class="text-xs text-slate-500">الأحد · الحصة الثانية · الصف 12/1</p></div><span class="rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-800">معتمد</span></div><div class="mt-3 flex flex-wrap gap-2"><button class="subx-archive-edit">تعديل البديل</button><button class="subx-archive-delete">إلغاء التكليف</button></div></article>';
  });
  await page.screenshot({ path: save("14-reserve-edit-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve edit light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("14-reserve-edit-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve edit dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.evaluate(() => {
    window.subxNavigateToScreen?.("archive", false);
  });
  // Wait for the intercepted read to finish, then open the archive panels for screenshots.
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    ["subxDepartmentArchiveCard","subxSchoolArchiveCard"].forEach(id => document.getElementById(id)?.classList.remove("hidden"));
    ["subxArchiveDepartmentPanel","subxArchiveSchoolPanel"].forEach(id => document.getElementById(id)?.classList.remove("hidden"));
    const status = document.getElementById("subxArchiveStatus");
    if (status) status.textContent = "معاينة شكلية بسجلات تجريبية — لا توجد بيانات حقيقية.";
    const result = document.getElementById("subxArchiveDepartmentResults");
    if (result) result.innerHTML = '<article class="subx-glass-card rounded-2xl p-4"><div class="flex justify-between gap-2"><b>الأحد · 6 ديسمبر</b><span class="text-xs font-bold text-emerald-700">مكتمل</span></div><p class="mt-2 text-sm">معلم غائب تجريبي ← معلم بديل تجريبي</p><p class="text-xs text-slate-500">الحصة الثانية · الصف 12/1</p></article>';
  });
  await page.screenshot({ path: save("15-reserve-archive-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve archive light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("15-reserve-archive-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve archive dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.evaluate(() => {
    window.subxNavigateToScreen?.("stats", false);
  });
  // Stats loader is intentionally offline; wait for screen transition before painting the fixture.
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    const panel = document.getElementById("substitutionStatsPanel");
    panel?.classList.remove("hidden");
    const stats = document.getElementById("substitutionStatsContent");
    if (stats) stats.innerHTML = '<div class="grid grid-cols-2 gap-3 sm:grid-cols-4"><div class="rounded-2xl bg-emerald-50 p-3 text-center"><b class="block text-2xl text-emerald-800">12</b><small>إجمالي الاحتياط</small></div><div class="rounded-2xl bg-sky-50 p-3 text-center"><b class="block text-2xl text-sky-800">4</b><small>حصص هذا الأسبوع</small></div><div class="rounded-2xl bg-amber-50 p-3 text-center"><b class="block text-2xl text-amber-800">8</b><small>رصيد النقاط</small></div><div class="rounded-2xl bg-indigo-50 p-3 text-center"><b class="block text-2xl text-indigo-800">3</b><small>الترتيب</small></div></div><div class="mt-4 rounded-2xl border p-4"><b>توزيع الحصص</b><div class="mt-3 grid grid-cols-4 gap-2">'+Array.from({length:8},(_,i)=>'<div class="rounded-xl bg-slate-100 p-2 text-center"><b class="block">'+(i+1)+'</b><small>'+(i%3)+'</small></div>').join("")+'</div></div>';
  });
  await page.screenshot({ path: save("16-reserve-stats-light.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve stats light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: save("16-reserve-stats-dark.png"), fullPage: true, animations: "disabled" });
  await expectResponsiveNoOverflow(page, "reserve stats dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  // POSTs to this known read-only preview endpoint are expected to be intercepted and rejected before Supabase; unexpected writes fail the gate.
  expect(blockedWrites.every(item => item.method === "POST" && item.path === "/functions/v1/timetable-management")).toBe(true);
  expect(errors).toEqual([]);
  fs.writeFileSync(path.join(OUT, "evidence-summary.json"), JSON.stringify({
    css,
    screenshots: fs.readdirSync(OUT).filter(n => n.endsWith(".png")).sort(),
    interceptedSupabaseRequests: intercepted.length,
    blockedOutboundWriteRequests: blockedWrites.length,
    writesReachedSupabase: 0,
    browserErrors: errors.length,
    responsiveWidths: [360, 390, 430, 768, 1440],
    testedViews: ["dashboard", "administration hub", "student affairs", "weekly timetable", "duty periods", "duty class states", "morning assembly", "substitution"],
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
