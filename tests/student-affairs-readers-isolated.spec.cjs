const { test, expect } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const indexHtml = readFileSync(path.join(__dirname, "../index.html"), "utf8");

const SUPABASE_HOST = "ylsocrvwqibptuwfzbke.supabase.co";
const BASE_URL = process.env.APP_PREVIEW_URL || "http://127.0.0.1:4173/index.html";

async function openIsolatedApp(page) {
  const traffic = { functionCalls: [], blockedWrites: [], unexpected: [], pageErrors: [] };
  // The isolated pilot blocks Tailwind's remote runtime to avoid mutation observers
  // in the large page. Keep its config bootstrap defined so the inline config
  // statement remains valid when the CDN script is intentionally unavailable.
  await page.addInitScript(() => {
    if (!window.tailwind) window.tailwind = { config: {} };
  });
  page.on("pageerror", (error) => traffic.pageErrors.push(error.stack || error.message));

  await page.route(/^https:\/\/[^/]+\.supabase\.co\/.*/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET,HEAD,POST,OPTIONS",
      "access-control-expose-headers": "content-range,content-location",
      "content-type": "application/json",
    };
    if (url.hostname !== SUPABASE_HOST) {
      traffic.unexpected.push({ method, url: request.url() });
      await route.abort();
      return;
    }
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    // Supabase JS performs a lightweight HEAD health check against the project root.
    if (url.pathname === "/" && (method === "HEAD" || method === "GET")) {
      await route.fulfill({ status: 200, headers, body: "" });
      return;
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      if (method !== "GET" && method !== "HEAD") {
        traffic.blockedWrites.push({ method, path: url.pathname });
        await route.fulfill({ status: 405, headers, body: JSON.stringify({ error: "Writes disabled in isolated browser tests" }) });
        return;
      }
      await route.fulfill({ status: 200, headers: { ...headers, "content-range": "*/0" }, body: method === "HEAD" ? "" : "[]" });
      return;
    }
    if (url.pathname.startsWith("/auth/v1/")) {
      if (method !== "GET" && method !== "HEAD") {
        traffic.blockedWrites.push({ method, path: url.pathname });
        await route.fulfill({ status: 405, headers, body: JSON.stringify({ error: "Auth writes disabled in isolated browser tests" }) });
        return;
      }
      await route.fulfill({ status: 200, headers, body: "{}" });
      return;
    }
    if (url.pathname === "/functions/v1/student-affairs" && method === "POST") {
      let body = {};
      try { body = JSON.parse(request.postData() || "{}"); } catch (_) {}
      traffic.functionCalls.push(body);
      if (body.action === "logout") {
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ ok: true }) });
        return;
      }
      if (body.action === "supervision_trend") {
        await route.fulfill({ status: 200, headers, body: JSON.stringify({
          class_count: 1,
          series: [{ date: "2026-11-19", absent: 2, late: 1, escape: 0, outside: 0, eating: 1, talking: 0, tools: 0, chaos: 0, sleeping: 0, homework: 0, other: 0 }],
        }) });
        return;
      }
      if (body.action === "reports" && body.report_mode === "view") {
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ attendance: [], behaviors: [] }) });
        return;
      }
      if (body.action === "reports" && body.report_mode === "analytics") {
        await route.fulfill({ status: 200, headers, body: JSON.stringify({
          analytics: { QA_ONLY_CLASS: { selected_attendance_records: 3, behavior_sessions: 2 } },
        }) });
        return;
      }
      if (body.action === "reports" && body.report_mode === "notice_scan") {
        const className = (body.attendance_classes || body.behavior_classes || [])[0] || "QA_ONLY_CLASS";
        await route.fulfill({ status: 200, headers, body: JSON.stringify({
          attendance: [
            { class_name: className, date_str: body.from, period: 1, records: { QA_ONLY_STUDENT: "absent" } },
            { class_name: className, date_str: body.to, period: 1, records: { QA_ONLY_STUDENT: "absent" } },
          ],
          behaviors: [],
        }) });
        return;
      }
      if (body.action === "reports" && body.report_mode === "notice_history") {
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ notices: [] }) });
        return;
      }
      if (body.action === "reports" && body.report_mode === "notice_issue_commit") {
        traffic.blockedWrites.push({ method, action: body.report_mode });
        await route.fulfill({ status: 405, headers, body: JSON.stringify({ error: "Official issue commits are forbidden in QA" }) });
        return;
      }
      traffic.unexpected.push({ method, path: url.pathname, body });
      await route.fulfill({ status: 400, headers, body: JSON.stringify({ error: "Unexpected QA action" }) });
      return;
    }
    traffic.unexpected.push({ method, url: request.url() });
    await route.fulfill({ status: 404, headers, body: "{}" });
  });

  const response = await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  expect(response, "Local app must return an HTTP response").not.toBeNull();
  expect(response.status()).toBe(200);
  await page.waitForFunction(
    () => typeof saLoadAnalytics === "function" &&
      typeof saLoadSupervisionTrend === "function" &&
      typeof saGenerateAutomaticNotices === "function",
    undefined,
    { timeout: 30_000 },
  );
  return traffic;
}

test("analytics screen renders only the selected synthetic class", async ({ page }) => {
  const traffic = await openIsolatedApp(page);
  const analyticsDebug = await page.evaluate(async () => {
    activeUser = {type:"teacher",name:"Synthetic QA teacher"};
    saSession = {token:"synthetic-qa-session"};
    saReportPermissions = {
      role: "admin", can_read_attendance: true, can_view_analytics: true,
      allowed_attendance_classes: ["QA_ONLY_CLASS"],
      attendance_statuses: ["absent", "late", "escape", "outside"],
    };
    saDomain = "attendance";
    // Populate only the permitted QA class. Avoid saSetDomain here because it
    // intentionally auto-loads the ordinary report as part of real navigation.
    document.getElementById("saReportClassesContainer").innerHTML =
      '<input type="checkbox" class="sa-report-class-chk" value="QA_ONLY_CLASS" checked>';
    saPopulateStatusFilter();
    const allStatuses = document.querySelector('.sa-status-filter-chk[value="all"]');
    if (allStatuses) allStatuses.checked = true;
    document.getElementById("saFrom").value = "2026-11-18";
    document.getElementById("saTo").value = "2026-11-20";
    await Promise.all(Array.from({length:20},()=>saLoadAnalytics()));
    return {
      domain: saDomain,
      permission: saReportPermissions?.can_view_analytics,
      allowed: saGetAllowedReportClasses("attendance"),
      selected: saGetSelectedReportClasses("attendance"),
      resultText: document.getElementById("saResults")?.innerText || "",
      statusSelection: saGetSelectedStatusFilters(),
    };
  });
  const call = traffic.functionCalls.find((item) => item.report_mode === "analytics");
  expect(call, "Analytics request missing; browser state: " + JSON.stringify(analyticsDebug) + "; observed calls: " + JSON.stringify(traffic.functionCalls)).toBeTruthy();
  expect(traffic.functionCalls.filter(item=>item.report_mode==="analytics")).toHaveLength(1);
  expect(call.attendance_classes).toEqual(["QA_ONLY_CLASS"]);
  expect(call.behavior_classes).toEqual([]);
  expect(call.from).toBe("2026-11-18");
  expect(call.to).toBe("2026-11-20");
  await expect(page.locator("#saResults")).toContainText("QA_ONLY_CLASS");
  await expect(page.locator("#saResults")).toContainText("3");
  expect(traffic.blockedWrites).toEqual([]);
  expect(traffic.unexpected).toEqual([]);
  expect(traffic.pageErrors).toEqual([]);
});

test("supervision screen renders the synthetic team trend", async ({ page }) => {
  const traffic = await openIsolatedApp(page);
  await page.evaluate(async () => {
    const permissions = {
      role: "team_leader", can_read_attendance: true, can_read_behavior: true,
      can_view_analytics: true, allowed_attendance_classes: ["QA_ONLY_CLASS"],
      allowed_behavior_classes: ["QA_ONLY_CLASS"],
      attendance_statuses: ["absent", "late", "escape", "outside"],
    };
    saBaseReportPermissions = permissions;
    saReportPermissions = { ...permissions };
    saDomain = "attendance";
    saPopulateReportClasses();
    document.getElementById("saSupervisionPanel").classList.remove("hidden");
    document.getElementById("saSupervisionFrom").value = "2026-11-18";
    document.getElementById("saSupervisionTo").value = "2026-11-20";
    await saLoadSupervisionTrend("team");
  });
  const call = traffic.functionCalls.find((item) => item.action === "supervision_trend");
  expect(call).toBeTruthy();
  expect(call.scope).toBe("team");
  expect(call.from).toBe("2026-11-18");
  expect(call.to).toBe("2026-11-20");
  await expect(page.locator("#saSupervisionStatus")).toContainText("عدد الصفوف المشمولة: 1");
  expect(traffic.blockedWrites).toEqual([]);
  expect(traffic.unexpected).toEqual([]);
  expect(traffic.pageErrors).toEqual([]);
});

test("notice class checklist supports multi-select and retains team target selector", async ({ page }) => {
  const traffic = await openIsolatedApp(page);
  await page.evaluate(() => {
    saReportPermissions = {
      role: "team_leader", can_read_attendance: true, can_read_behavior: true,
      can_print_attendance: true, can_print_behavior: true, can_print_combined: true,
      allowed_attendance_classes: ["QA_OWN_CLASS"], allowed_behavior_classes: ["QA_OWN_CLASS"],
      attendance_statuses: ["absent", "late", "escape", "outside"],
      team_members: [{
        name: "QA_TEAM_TEACHER",
        allowed_attendance_classes: ["QA_TEAM_CLASS"],
        allowed_behavior_classes: ["QA_TEAM_CLASS"],
        attendance_statuses: ["absent", "late", "escape", "outside"],
      }],
    };
    saSession = { token: "a".repeat(64) };
    saOpenNoticeModal();
  });

  await expect(page.locator("#saNoticeTargetSelect")).toBeVisible();
  await expect(page.locator("#saNoticeTargetSelect option")).toHaveCount(2);
  await expect(page.locator('#saNoticeClassesGrid input[data-sa-notice-class="QA_OWN_CLASS"]')).toBeChecked();
  await page.locator("#saNoticeTargetSelect").selectOption("QA_TEAM_TEACHER");
  await expect(page.locator('#saNoticeClassesGrid input[data-sa-notice-class="QA_TEAM_CLASS"]')).toBeChecked();
  await expect(page.locator('#saNoticeClassesGrid input[data-sa-notice-class="QA_OWN_CLASS"]')).toHaveCount(0);

  await page.locator("#saNoticeTargetSelect").selectOption("__self__");
  await page.locator('#saNoticeClassesGrid input[data-sa-notice-class="QA_OWN_CLASS"]').uncheck();
  await page.evaluate(() => {
    saReportPermissions.allowed_attendance_classes = ["QA_OWN_CLASS", "QA_SECOND_CLASS"];
    saReportPermissions.allowed_behavior_classes = [];
    saNoticeTargetChanged();
    document.querySelectorAll("#saNoticeClassesGrid input[data-sa-notice-class]").forEach(input => { input.checked = false; });
    document.querySelector('#saNoticeClassesGrid input[data-sa-notice-class="QA_SECOND_CLASS"]').checked = true;
  });
  await expect(page.locator("#saNoticeClassesGrid input[data-sa-notice-class]:checked")).toHaveCount(1);
  const selected = await page.evaluate(() => saNoticeSelectedClasses());
  expect(selected).toEqual(["QA_SECOND_CLASS"]);
  expect(traffic.functionCalls.some((item) => item.report_mode === "notice_issue_commit")).toBe(false);
  expect(traffic.blockedWrites).toEqual([]);
  expect(traffic.unexpected).toEqual([]);
  expect(traffic.pageErrors).toEqual([]);
});

test("inline single-student fallback loads all years once with a bounded, class-scoped report", () => {
  const start = indexHtml.indexOf("async function saLoadStudentNoticeProfile(){");
  const end = indexHtml.indexOf("\nfunction saPrintStudentProfile(){", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const fallback = indexHtml.slice(start, end);
  expect((fallback.match(/report_mode:"view"/g) || []).length).toBe(1);
  expect(fallback).toContain('from="2000-01-01"');
  expect(fallback).not.toMatch(/for\(let year=2000;/);
  expect(fallback).toMatch(/attendance.length>60000\|\|behaviors.length>60000/);
  expect(fallback).toContain("attendanceAllowed?[className]:[]");
  expect(fallback).toContain("behaviorAllowed?[className]:[]");
  expect(fallback).toContain('String(x.class_name||"")!==className');
});

test("notice preview scans synthetic rows without issuing official notices", async ({ page }) => {
  const traffic = await openIsolatedApp(page);
  // Cross the calendar-year boundary: the authorized class must still be
  // scanned with one full-range request, not one request per year.
  const dates = { issueDate: "2027-01-01", from: "2026-12-31" };
  await page.evaluate(async ({ issueDate, from }) => {
    saReportPermissions = {
      role: "admin", can_read_attendance: true, can_read_behavior: false,
      can_print_attendance: true, can_print_behavior: false, can_print_combined: true,
      allowed_attendance_classes: ["QA_ONLY_CLASS"], allowed_behavior_classes: [],
      attendance_statuses: ["absent", "late", "escape", "outside"],
    };
    saSession = { token: "a".repeat(64) };
    db.students = { QA_ONLY_CLASS: ["QA_ONLY_STUDENT"] };
    saOpenNoticeModal();
    document.getElementById("saNoticeThreshold").value = "2";
    document.getElementById("saNoticeFromDate").value = from;
    document.getElementById("saNoticeToDate").value = issueDate;
    document.getElementById("saNoticeDate").value = issueDate;
    document.getElementById("saNoticeIssueMode").value = "test";
    const absent = document.querySelector('#saNoticeTypeFilters input[data-sa-notice-type="absent"]');
    if (!absent) throw new Error("Absent filter was not rendered for permitted synthetic scope");
    absent.checked = true;
    await saGenerateAutomaticNotices();
  }, dates);

  const scans = traffic.functionCalls.filter((item) => item.report_mode === "notice_scan");
  const history = traffic.functionCalls.filter((item) => item.report_mode === "notice_history");
  expect(scans).toHaveLength(1);
  expect(scans[0].attendance_classes).toEqual(["QA_ONLY_CLASS"]);
  expect(scans[0].behavior_classes).toEqual([]);
  expect(scans[0].from).toBe("2026-12-31");
  expect(scans[0].to).toBe("2027-01-01");
  expect(history).toHaveLength(1);
  expect(history[0].notice_classes).toEqual(["QA_ONLY_CLASS"]);
  await expect(page.locator("#saNoticePreviewPanel")).not.toHaveClass(/hidden/);
  await expect(page.locator("#saNoticePreviewSummary")).toContainText("عدد الطلاب المستحقين: 1");
  await expect(page.locator("#saNoticePreviewSummary")).toContainText("المخالفات الجديدة المحتسبة: 2");
  const generated = await page.evaluate(() => ({
    count: saNoticeLastGenerated.length,
    student: saNoticeLastGenerated[0]?.name,
    className: saNoticeLastGenerated[0]?.className,
    issueNumber: saNoticeLastGenerated[0]?.issue_number,
    officialCommitted: saNoticeOfficialCommitted,
  }));
  expect(generated).toEqual({
    count: 1, student: "QA_ONLY_STUDENT", className: "QA_ONLY_CLASS",
    issueNumber: 1, officialCommitted: false,
  });
  expect(traffic.functionCalls.some((item) => item.report_mode === "notice_issue_commit")).toBe(false);
  expect(traffic.blockedWrites).toEqual([]);
  expect(traffic.unexpected).toEqual([]);
  expect(traffic.pageErrors).toEqual([]);
});



test("notice PDF packs three short notices after a hidden preview is revealed for measurement", async ({ page }) => {
  await openIsolatedApp(page);
  const result = await page.evaluate(async () => {
    const panel = document.getElementById("saNoticePreviewPanel");
    panel.classList.add("hidden");
    const students = Array.from({ length: 3 }, (_, i) => ({
      className: "QA_ONLY_CLASS",
      name: "QA_SHORT_NOTICE_" + (i + 1),
      issue_number: i + 1,
      events: [{ type: "absent", date: "2026/11/20", period: "1", note: "" }],
      groups: new Map([["absent", {
        type: "absent", note: "",
        events: [{ date: "2026/11/20", period: "1" }],
      }]]),
    }));
    saNoticeRenderPreview(students, 3);
    const ready = await saNoticePreviewReady;
    const root = document.getElementById("saNoticePrintRoot");
    const pages = [...root.querySelectorAll(":scope > .sa-notice-page")];
    return {
      ready,
      previewVisible: !panel.classList.contains("hidden"),
      pageCount: pages.length,
      cardCounts: pages.map(item => item.querySelectorAll(".sa-notice-card").length),
      capacities: pages.map(item => Number(item.dataset.capacity)),
      failedCards: root.querySelectorAll('.sa-notice-card[data-fit-failed="true"]').length,
      cardDisplay: getComputedStyle(pages[0]?.querySelector(".sa-notice-card")).display,
      cardFlexGrow: getComputedStyle(pages[0]?.querySelector(".sa-notice-card")).flexGrow,
      pageHeight: getComputedStyle(pages[0]).height,
    };
  });
  expect(result.ready).toBe(true);
  expect(result.previewVisible).toBe(true);
  expect(result.pageCount).toBe(1);
  expect(result.cardCounts).toEqual([3]);
  expect(result.cardDisplay).toBe("block");
  expect(result.cardFlexGrow).toBe("0");
  expect(result.pageHeight).not.toBe("287mm");
  expect(result.capacities).toEqual([3]);
  expect(result.failedCards).toBe(0);
});



test("notice PDF uses natural-height A4 packing without flex expansion", async ({ page }) => {
  await openIsolatedApp(page);
  const result = await page.evaluate(() => {
    const style = document.getElementById("sa-notice-natural-height-layout");
    const css = style?.textContent || "";
    const source = saNoticeRenderPreview.toString();
    return {
      stylePresent: Boolean(style),
      previewWidth: /width:200mm!important/.test(css),
      naturalPageHeight: /height:auto!important;min-height:0!important;max-height:none!important/.test(css),
      printMargins: /@page\s*\{size:A4 portrait;margin:5mm\}/.test(css),
      printWidth: /width:100%!important;min-width:0!important;max-width:none!important/.test(css),
      avoidPageBreak: /break-inside:avoid!important;page-break-inside:avoid!important/.test(css),
      naturalCard: /flex:none!important;flex-grow:0!important;flex-shrink:0!important/.test(css),
      readableFont: /font-size:11pt!important;line-height:1\.38!important/.test(css),
      naturalMeasurement: /getBoundingClientRect\(\)/.test(source)&&/Math\.max\(rect\.height,item\.card\.scrollHeight\)/.test(source),
      cappedAtThree: /Math\.min\(3,Number\(perPage\)\|\|3\)/.test(source),
    };
  });
  expect(result).toEqual({
    stylePresent: true,
    previewWidth: true,
    naturalPageHeight: true,
    printMargins: true,
    printWidth: true,
    avoidPageBreak: true,
    naturalCard: true,
    readableFont: true,
    naturalMeasurement: true,
    cappedAtThree: true,
  });
});

test("notice PDF keeps short violation lines grouped without vertical space distribution", async ({ page }) => {
  await openIsolatedApp(page);
  const result = await page.evaluate(async () => {
    const panel = document.getElementById("saNoticePreviewPanel");
    panel.classList.remove("hidden");
    const students = Array.from({ length: 3 }, (_, i) => ({
      className: "QA_ONLY_CLASS",
      name: "QA_COMPACT_NOTICE_" + (i + 1),
      issue_number: i + 1,
      events: [{ type: "absent", date: "2026/11/20", period: "1", note: "" }],
      groups: new Map([["absent", {
        type: "absent", note: "",
        events: [{ date: "2026/11/20", period: "1" }],
      }]]),
    }));
    saNoticeRenderPreview(students, 3);
    const ready = await saNoticePreviewReady;
    const root = document.getElementById("saNoticePrintRoot");
    const page = root.querySelector(".sa-notice-page");
    const card = page?.querySelector(".sa-notice-card");
    const list = card?.querySelector(".notice-items");
    const inner = card?.firstElementChild;
    const style = element => element ? getComputedStyle(element) : null;
    return {
      ready,
      pageCount: root.querySelectorAll(":scope > .sa-notice-page").length,
      cardCount: page?.querySelectorAll(".sa-notice-card").length || 0,
      cardJustify: style(card)?.justifyContent,
      innerDisplay: style(inner)?.display,
      listDisplay: style(list)?.display,
      listJustify: style(list)?.justifyContent,
      failedCards: root.querySelectorAll('.sa-notice-card[data-fit-failed="true"]').length,
    };
  });
  expect(result.ready).toBe(true);
  expect(result.pageCount).toBe(1);
  expect(result.cardCount).toBe(3);
  expect(result.cardJustify).toBe("flow-start");
  expect(result.innerDisplay).toBe("block");
  expect(result.listDisplay).toBe("block");
  expect(result.listJustify).toBe("flow-start");
  expect(result.failedCards).toBe(0);
});

test("notice PDF keeps each complete notice on one page with readable minimum font", async ({ page }) => {
  await openIsolatedApp(page);
  const result = await page.evaluate(async () => {
    const student = {
      className: "QA_ONLY_CLASS",
      name: "QA_NOTICE_STUDENT",
      issue_number: 1,
      events: [{ type: "absent", date: "2026/11/20", period: "1", note: "" }],
      groups: new Map([["absent", {
        type: "absent", note: "",
        events: Array.from({ length: 8 }, (_, i) => ({ date: "2026/11/" + String(20 - i).padStart(2, "0"), period: String(i + 1) })),
      }]]),
    };
    saNoticeRenderPreview([student], 3);
    const ready = await saNoticePreviewReady;
    const root = document.getElementById("saNoticePrintRoot");
    const page = root.querySelector(".sa-notice-page");
    const card = root.querySelector(".sa-notice-card");
    return {
      ready,
      pageCount: root.querySelectorAll(":scope > .sa-notice-page").length,
      cardCount: page?.querySelectorAll(".sa-notice-card").length || 0,
      hasHeading: !!card?.querySelector(".notice-title"),
      hasIntro: !!card?.querySelector(".notice-intro"),
      hasAllEvents: card?.querySelectorAll(".notice-items li").length === 1,
      hasConclusion: !!card?.querySelector(".notice-conclusion"),
      hasSignatures: !!card?.querySelector(".notice-signatures"),
      failed: card?.dataset.fitFailed === "true",
      fontSize: Number.parseFloat(getComputedStyle(card).fontSize),
    };
  });
  expect(result.ready).toBe(true);
  expect(result.pageCount).toBe(1);
  expect(result.cardCount).toBe(1);
  expect(result.hasHeading).toBe(true);
  expect(result.hasIntro).toBe(true);
  expect(result.hasAllEvents).toBe(true);
  expect(result.hasConclusion).toBe(true);
  expect(result.hasSignatures).toBe(true);
  expect(result.failed).toBe(false);
  expect(result.fontSize).toBeGreaterThanOrEqual(14);
});

test("Distron dashboard pilot reveals secondary sections in staged order without affecting admin principals", async ({ page }) => {
  // Tailwind's CDN runtime observes every class mutation and can stall this
  // large page during isolated DOM visibility assertions. The app's own
  // stylesheet defines .hidden, so the runtime is not needed for this test.
  await page.route("**/*", (route) => new URL(route.request().url()).hostname === "cdn.tailwindcss.com" ? route.abort() : route.continue());
  const traffic = await openIsolatedApp(page);
  const initial = await page.evaluate(() => {
    activeUser = {
      type: "custom", name: "Distron",
      permissions: { admin: true, duty: true, morningAssemblyLateness: true, studentAffairs: true },
    };
    localOnlySession = false;
    document.getElementById("loginView")?.classList.add("hidden");
    document.getElementById("dashboardSelectionView")?.classList.remove("hidden");
    window.timetablePilotCalls = [];
    timetableRefreshAccess = async () => {
      window.timetablePilotCalls.push(Date.now() - distronDashboardStageStartedAt);
      return true;
    };
    canUseMorningAssemblyLateness = () => true;
    isAdminAuthorized = () => true;
    const pilotNodeIds = ["morningAssemblyLatenessDashboardCard", "morningAssemblyLatenessCardStatus", "dutyDashboardCard", "dutyDashboardTime", "studentAffairsBtn"];
    const pilotNodes = Object.fromEntries(pilotNodeIds.map((id) => {
      const classes = new Set(["hidden"]);
      return [id, {
        classList: {
          contains: (name) => classes.has(name),
          toggle: (name, force) => {
            const next = force === undefined ? !classes.has(name) : !!force;
            if (next) classes.add(name); else classes.delete(name);
            return next;
          },
        },
        textContent: "",
      }];
    }));
    window.__distronPilotNodes = pilotNodes;
    // Isolate the staged-visibility contract from real-time teacher eligibility.
    // This pilot fixture represents an admin principal, not a daily-duty teacher.
    refreshMorningAssemblyLatenessCard = () => {};
    refreshDutyDashboardCard = () => {
      pilotNodes.dutyDashboardCard.classList.toggle("hidden", false);
    };
    const nativeGetElementById = document.getElementById.bind(document);
    document.getElementById = (id) => pilotNodes[id] || nativeGetElementById(id);
    const nativeSetTimeout = window.setTimeout;
    window.__distronScheduledTimers = [];
    window.setTimeout = (callback, delay, ...args) => {
      window.__distronScheduledTimers.push({ callback: () => callback(...args), delay });
      return window.__distronScheduledTimers.length;
    };
    try {
      startDistronDashboardStages();
    } finally {
      window.setTimeout = nativeSetTimeout;
    }
    return {
      morning: !document.getElementById("morningAssemblyLatenessDashboardCard")?.classList.contains("hidden"),
      duty: !document.getElementById("dutyDashboardCard")?.classList.contains("hidden"),
      affairs: !document.getElementById("studentAffairsBtn")?.classList.contains("hidden"),
      attendance: !document.getElementById("attendanceDashboardCard")?.classList.contains("hidden"),
      behavior: !document.getElementById("behaviorDashboardCard")?.classList.contains("hidden"),
      adminPilot: isDistronStagedPilot({ type: "admin", name: "مدير النظام العام", permissions: { admin: true } }),
      delays: window.__distronScheduledTimers.map(timer => timer.delay),
    };
  });
  expect(initial).toEqual({
    morning: false, duty: false, affairs: false,
    attendance: true, behavior: true, adminPilot: false,
    delays: [5000, 10000, 15000],
  });

  await page.evaluate(() => window.__distronScheduledTimers[0].callback());
  let visibility = await page.evaluate(() => ({
    morning: !window.__distronPilotNodes.morningAssemblyLatenessDashboardCard.classList.contains("hidden"),
    duty: !window.__distronPilotNodes.dutyDashboardCard.classList.contains("hidden"),
    affairs: !window.__distronPilotNodes.studentAffairsBtn.classList.contains("hidden"),
  }));
  expect(visibility).toEqual({ morning: true, duty: false, affairs: false });
  expect(await page.evaluate(() => window.timetablePilotCalls.slice())).toEqual([]);

  await page.evaluate(() => window.__distronScheduledTimers[1].callback());
  visibility = await page.evaluate(() => ({
    morning: !window.__distronPilotNodes.morningAssemblyLatenessDashboardCard.classList.contains("hidden"),
    duty: !window.__distronPilotNodes.dutyDashboardCard.classList.contains("hidden"),
    affairs: !window.__distronPilotNodes.studentAffairsBtn.classList.contains("hidden"),
  }));
  expect(visibility).toEqual({ morning: true, duty: true, affairs: false });
  expect((await page.evaluate(() => window.timetablePilotCalls)).length).toBe(1);

  await page.evaluate(() => window.__distronScheduledTimers[2].callback());
  visibility = await page.evaluate(() => ({
    morning: !window.__distronPilotNodes.morningAssemblyLatenessDashboardCard.classList.contains("hidden"),
    duty: !window.__distronPilotNodes.dutyDashboardCard.classList.contains("hidden"),
    affairs: !window.__distronPilotNodes.studentAffairsBtn.classList.contains("hidden"),
  }));
  expect(visibility).toEqual({ morning: true, duty: true, affairs: true });
  expect(traffic.blockedWrites).toEqual([]);
  expect(traffic.unexpected).toEqual([]);
  expect(traffic.pageErrors).toEqual([]);
});


test("Student Affairs four navigation cards render as actual squares on desktop and mobile and switch one pane only", async ({ page }) => {
  const traffic = await openIsolatedApp(page);
  await page.evaluate(() => {
    // This test opens a post-authentication screen directly. Mirror the real
    // successful-login transition so the temporary PIN-gate viewport rules
    // are no longer active while measuring the Student Affairs dashboard.
    document.body.classList.remove("login-mode");
    document.getElementById("loginView")?.classList.add("hidden");
    let node = document.getElementById("studentAffairsView");
    while (node && node !== document.body) {
      node.classList.remove("hidden");
      node = node.parentElement;
    }
    document.getElementById("saContent")?.classList.remove("hidden");
    saResetMainSectionView();
  });

  const landing = await page.evaluate(() => ({
    visiblePanes: document.querySelectorAll("#saContent > .sa-main-pane:not(.hidden)").length,
    activeCards: document.querySelectorAll("#saMainNav .sa-nav-card.is-active").length,
    selectedCards: [...document.querySelectorAll("#saMainNav .sa-nav-card")]
      .filter(button => button.getAttribute("aria-selected") === "true").length,
  }));
  expect(landing).toEqual({ visiblePanes: 0, activeCards: 0, selectedCards: 0 });

  await page.setViewportSize({ width: 1280, height: 900 });
  const desktop = await page.evaluate(() => {
    const style = document.getElementById("sa-four-section-navigation-ui");
    const nav = document.getElementById("saMainNav");
    const cards = [...nav.querySelectorAll(".sa-nav-card")];
    return {
      styleInHead: document.head.contains(style),
      display: getComputedStyle(nav).display,
      columns: getComputedStyle(nav).gridTemplateColumns.trim().split(" ").length,
      aspectRatio: getComputedStyle(cards[0]).aspectRatio,
      rects: cards.map(card => {
        const rect = card.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      }),
      labels: cards.map(card => card.querySelector(".sa-nav-title")?.textContent.trim()),
    };
  });
  expect(desktop.styleInHead).toBe(true);
  expect(desktop.display).toBe("grid");
  expect(desktop.columns).toBe(4);
  expect(desktop.aspectRatio).toBe("1 / 1");
  expect(desktop.labels).toEqual([
    "متابعة الغياب والسلوكيات",
    "مؤشرات الغياب والسلوكيات",
    "طباعة التنبيهات",
    "السجل التفصيلي للطالب",
  ]);
  for (const rect of desktop.rects) {
    expect(Math.abs(rect.width - rect.height)).toBeLessThanOrEqual(1.5);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await page.evaluate(() => {
    const nav = document.getElementById("saMainNav");
    const cards = [...nav.querySelectorAll(".sa-nav-card")];
    return {
      columns: getComputedStyle(nav).gridTemplateColumns.trim().split(" ").length,
      rects: cards.map(card => {
        const rect = card.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      }),
    };
  });
  expect(mobile.columns).toBe(2);
  for (const rect of mobile.rects) {
    expect(Math.abs(rect.width - rect.height)).toBeLessThanOrEqual(1.5);
  }

  await page.locator('#saMainNav .sa-nav-card[data-sec="1"]').click();
  await expect(page.locator("#saSec1")).not.toHaveClass(/hidden/);
  await expect(page.locator("#saContent > .sa-main-pane:not(.hidden)")).toHaveCount(1);
  await expect(page.locator("#saMainNav")).toHaveClass(/hidden/);
  await expect(page.locator("#saSectionBackbar")).not.toHaveClass(/hidden/);
  await expect(page.locator("#saSectionBackbarTitle")).toHaveText("متابعة الغياب والسلوكيات");

  // The inner screen intentionally hides the four-card landing. Return to it
  // before selecting another section.
  await page.locator("#saSectionBackbar button").click();
  await expect(page.locator("#saMainNav")).not.toHaveClass(/hidden/);
  await expect(page.locator("#saSectionBackbar")).toHaveClass(/hidden/);
  await expect(page.locator("#saSec1")).toHaveClass(/hidden/);

  await page.locator('#saMainNav .sa-nav-card[data-sec="3"]').click();
  await expect(page.locator("#saMainNav")).toHaveClass(/hidden/);
  await expect(page.locator("#saSectionBackbar")).not.toHaveClass(/hidden/);
  await expect(page.locator("#saSectionBackbarTitle")).toHaveText("طباعة التنبيهات");
  await expect(page.locator("#saSec3")).not.toHaveClass(/hidden/);
  for (const id of ["saSec1", "saSec2", "saSec4"]) {
    await expect(page.locator("#" + id)).toHaveClass(/hidden/);
  }
  await expect(page.locator("#saContent > .sa-main-pane:not(.hidden)")).toHaveCount(1);
  expect(traffic.blockedWrites).toEqual([]);
  expect(traffic.unexpected).toEqual([]);
  expect(traffic.pageErrors).toEqual([]);
});


test("student detailed record finds names when the standalone ibn token is omitted and preserves multi-select", async ({ page }) => {
  const traffic = await openIsolatedApp(page);
  await page.waitForFunction(
    () => typeof window.saLoadStudentProfileDirectory === "function" &&
      typeof window.saLoadStudentNoticeProfile === "function",
    undefined,
    { timeout: 30_000 },
  );

  await page.evaluate(() => {
    saSession = {
      token: "a".repeat(64),
      expires_at: "2099-01-01T00:00:00.000Z",
      principal: { type: "admin", name: "QA_ONLY_ADMIN" },
    };
    // Simulate the authenticated Student Affairs view. This is a synthetic
    // browser test, so reveal the same hidden panes that a successful login
    // and navigation to the detailed-record section would reveal.
    document.getElementById("studentAffairsView")?.classList.remove("hidden");
    document.getElementById("saContent")?.classList.remove("hidden");
    document.getElementById("saSec4")?.classList.remove("hidden");
    saReportPermissions = {
      role: "admin",
      can_read_attendance: true,
      can_read_behavior: false,
      can_print_attendance: true,
      attendance_statuses: ["absent", "late", "escape", "outside"],
      allowed_attendance_classes: ["QA_ONLY_CLASS"],
      allowed_behavior_classes: [],
    };
    db.students = {
      QA_ONLY_CLASS: ["الحيثم بن هلال", "مريم بن علي", "خالد سعيد"],
    };
    saLoadStudentProfileDirectory();
  });

  await expect(page.locator("#saStudentProfileClass option").first()).toHaveAttribute("value", "__all__");
  await expect(page.locator("#saStudentProfileClass option").first()).toHaveText("جميع صفوف المدرسة");

  await page.locator("#saStudentProfileName").fill("الحيثم هلال");
  await page.locator("#saStudentDetailSearchResults label.sa-sdm-result")
    .filter({ hasText: "الحيثم بن هلال" }).click();
  await page.locator("#saStudentProfileName").fill("مريم علي");
  await page.locator("#saStudentDetailSearchResults label.sa-sdm-result")
    .filter({ hasText: "مريم بن علي" }).click();

  await expect(page.locator("#saStudentDetailCount")).toHaveText("2");
  await expect(page.locator("#saStudentDetailSelectedList")).toContainText("الحيثم بن هلال");
  await expect(page.locator("#saStudentDetailSelectedList")).toContainText("مريم بن علي");

  await page.evaluate(async () => { await saLoadStudentNoticeProfile(); });
  await expect(page.locator("#saStudentProfileResult")).toContainText("تم تجهيز 2 ملفات طلابية");
  await expect(page.locator("#saStudentProfileResult .sa-sdm-print-all")).toBeVisible();

  const requestSummary = await page.evaluate(() => ({
    selectionCount: document.getElementById("saStudentDetailCount")?.textContent,
    profileText: document.getElementById("saStudentProfileResult")?.innerText || "",
  }));
  const viewCalls = traffic.functionCalls.filter(item => item.action === "reports" && item.report_mode === "view");
  const historyCalls = traffic.functionCalls.filter(item => item.action === "reports" && item.report_mode === "notice_history");
  expect(requestSummary.selectionCount).toBe("2");
  expect(viewCalls.length).toBeGreaterThan(0);
  expect(historyCalls).toHaveLength(1);
  expect(historyCalls[0].student_names.slice().sort()).toEqual(["الحيثم بن هلال", "مريم بن علي"]);
  expect(historyCalls.every(item => item.notice_classes?.[0] === "QA_ONLY_CLASS")).toBe(true);
  expect(historyCalls.every(item => !Object.prototype.hasOwnProperty.call(item, "student_name"))).toBe(true);
  expect(traffic.blockedWrites).toEqual([]);
  expect(traffic.unexpected).toEqual([]);
  expect(traffic.pageErrors).toEqual([]);

  await page.evaluate(async () => { await saLogout(); });
  await expect(page.locator("#saStudentDetailCount")).toHaveText("0");
  await expect(page.locator("#saStudentDetailSelectedList")).toContainText("لم تحدد أي طالب بعد");
  expect(traffic.blockedWrites).toEqual([]);
  expect(traffic.unexpected).toEqual([]);
  expect(traffic.pageErrors).toEqual([]);
});


test("activity monitor lists every enabled Student Affairs teacher and opens accurate per-teacher details", async ({ page }) => {
  const traffic = await openIsolatedApp(page);
  const mockTeachers = [
    { name: "أحمد العجمي" },
    { name: "سالم البلوشي" },
    { name: "معلم بلا نشاط" },
  ];
  const mockEvents = [
    {
      id: "qa-activity-1", actor_type: "teacher", actor_name: "أحمد العجمي",
      event_type: "module_access", created_at: "2026-12-05T06:10:00.000Z", metadata: {},
    },
    {
      id: "qa-activity-2", actor_type: "teacher", actor_name: "أحمد العجمي",
      event_type: "absence_report_view", created_at: "2026-12-05T06:15:00.000Z", metadata: {},
    },
    {
      id: "qa-activity-3", actor_type: "teacher", actor_name: "سالم البلوشي",
      event_type: "behavior_report_view", created_at: "2026-12-04T07:20:00.000Z", metadata: {},
    },
  ];

  await page.evaluate(async ({ mockTeachers, mockEvents }) => {
    activeUser = { name: "QA_ACTIVITY_ADMIN", permissions: { studstats: true } };
    appAuthSession = { token: "qa-activity-session-token" };
    window.canAccessAdminTab = (key) => key === "studstats";
    window.appAuthRequest = async (payload, token) => {
      if (payload?.action !== "student_affairs_activity_list" || token !== "qa-activity-session-token") {
        throw new Error("Unexpected isolated activity request");
      }
      return { teachers: mockTeachers, events: mockEvents, tracking_started_at: "2026-11-23T00:00:00.000Z" };
    };
    const activityPanel = document.getElementById("studentAffairsActivityMonitor");
    activityPanel?.classList.remove("hidden");
    // Reveal the containing admin dashboard panes in this isolated DOM-only test.
    for (let parent = activityPanel?.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      parent.classList.remove("hidden");
    }
    await loadStudentAffairsActivityStats();
  }, { mockTeachers, mockEvents });

  await expect(page.locator("#saActivityTeacherTable [data-sa-activity-teacher]")).toHaveCount(3);
  // Start from an explicitly unfiltered state before asserting zero-activity teachers.
  await page.locator("#saActivityNameSearch").fill("");
  await expect(page.locator("#saActivityTeacherTable")).toContainText("أحمد العجمي");
  await expect(page.locator("#saActivityTeacherTable")).toContainText("سالم البلوشي");
  await expect(page.locator("#saActivityTeacherTable")).toContainText("معلم بلا نشاط");

  const zeroTeacherRow = page.locator('#saActivityTeacherTable [data-sa-activity-teacher="معلم بلا نشاط"]').locator("xpath=ancestor::tr");
  await expect(zeroTeacherRow).toBeVisible();
  await expect(zeroTeacherRow).toContainText("0");

  await page.locator("#saActivityNameSearch").fill("أحمد");
  await expect(page.locator('#saActivityTeacherTable [data-sa-activity-teacher="أحمد العجمي"]')).toBeVisible();
  await expect(page.locator('#saActivityTeacherTable [data-sa-activity-teacher="سالم البلوشي"]')).toBeHidden();
  await expect(page.locator('#saActivityTeacherTable [data-sa-activity-teacher="معلم بلا نشاط"]')).toBeHidden();

  await page.locator("#saActivityNameSearch").fill("");
  await page.locator('#saActivityTeacherTable [data-sa-activity-teacher="أحمد العجمي"]').click();
  await expect(page.locator("#saActivityEventTable")).toContainText("تفاصيل نشاط المعلم: أحمد العجمي");
  await expect(page.locator("#saActivityEventTable")).toContainText("دخول شؤون الطلبة");
  await expect(page.locator("#saActivityEventTable")).toContainText("اطلاع على تقارير الغياب");
  await expect(page.locator("#saActivityEventTable")).not.toContainText("سالم البلوشي");

  await page.locator("#saActivityTeacherTable [data-sa-activity-teacher=\"معلم بلا نشاط\"]").click();
  await expect(page.locator("#saActivityEventTable")).toContainText("تفاصيل نشاط المعلم: معلم بلا نشاط");
  await expect(page.locator("#saActivityEventTable")).toContainText("لا توجد عمليات موثقة لهذا المعلم");

  const snapshot = await page.evaluate(() => ({
    teacherCount: window.studentAffairsActivitySnapshot?.teachers?.length,
    eventCount: window.studentAffairsActivitySnapshot?.events?.length,
    selectedTeacher: window.studentAffairsActivitySelectedTeacher,
  }));
  expect(snapshot).toEqual({ teacherCount: 3, eventCount: 3, selectedTeacher: "معلم بلا نشاط" });
  expect(traffic.functionCalls).toEqual([]);
  expect(traffic.blockedWrites).toEqual([]);
  expect(traffic.unexpected).toEqual([]);
  expect(traffic.pageErrors).toEqual([]);
});

test("attendance excused remains a sixth single-row status with unchanged selection and undo", async ({ page }) => {
  const traffic = await openIsolatedApp(page);
  await page.evaluate(() => {
    document.body.classList.remove("login-mode");
    document.getElementById("loginView")?.classList.add("hidden");
    document.getElementById("attendanceView").classList.remove("hidden");
    selectedClass = "QA_ONLY_CLASS";
    activeUser = { name: "QA_ONLY_TEACHER", type: "teacher", permissions: {} };
    db.students = { QA_ONLY_CLASS: ["طالب تجريبي"] };
    db.attendance = {};
    document.getElementById("sessionPeriodSelect").value = "1";
    loadSessionAttendance();
  });
  const marks = page.locator("#studentsListContainer .status-btn");
  await expect(marks).toHaveCount(6);
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 800 });
    const geometry = await marks.evaluateAll(buttons => buttons.map(button => {
      const r = button.getBoundingClientRect();
      return {top:r.top,left:r.left,right:r.right,client:button.clientWidth,scroll:button.scrollWidth};
    }));
    const verticalSpread = Math.max(...geometry.map(v => v.top)) - Math.min(...geometry.map(v => v.top));
    expect(verticalSpread, `the six status buttons must remain in one horizontal row at ${width}px; only the intentional 1px active-button lift is allowed: ${JSON.stringify(geometry)}`).toBeLessThanOrEqual(1.5);
    expect(geometry.every(v => v.left >= 0 && v.right <= width && v.client > 0 && v.scroll <= v.client + 1), JSON.stringify({ width, geometry })).toBe(true);
  }
  const excused = page.locator('#studentsListContainer [data-status="excused"]');
  await excused.click();
  await expect(excused).toHaveClass(/is-active/);
  await expect(page.locator("#statExcused")).toHaveText("1");
  expect(await page.evaluate(() => currentAttendanceRecord["طالب تجريبي"])).toBe("excused");
  await excused.click();
  expect(await page.evaluate(() => attendanceUndoStack.length)).toBe(1);
  await page.locator("#undoAttendanceBtn").click();
  await expect(page.locator("#statExcused")).toHaveText("0");
  await expect(page.locator('#studentsListContainer [data-status="present"]')).toHaveClass(/is-active/);
  expect(traffic.blockedWrites).toEqual([]);
});
