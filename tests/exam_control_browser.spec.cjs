const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const APP_ORIGIN = "https://abudujana-school.github.io";
const APP_BASE = "/student-absence-system/";
const APP_URL = APP_ORIGIN + APP_BASE + "exam-command.html";
const API_URL = "https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/exam-control";
const STUDENT_AFFAIRS_API_URL = "https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/student-affairs";
const REPO_ROOT = path.join(__dirname, "..");

const EMPTY_EXAM_PAYLOAD = {
  // Deliberately legacy v5 fixture: boot must migrate it to the server's v6 contract.
  schemaVersion: 5,
  g11Selection: { g11_1: [15], g11_3: [16] },
  g11CommitteeSubjects: {
    g11_1: { 15: "الرياضيات الأساسية" },
    g11_3: { 16: "الرياضة المدرسية" }
  },
  teachers: { omani: [], expat: [] },
  enableGradingRelease: false,
  isDemoMode: false,
  distributionDirty: false,
  distributionVersion: 0,
  lastDistributedAt: null,
  lockedCommittees: {},
  auditLog: [],
  assignments: null
};

function jsonResponse(route, status, body) {
  return route.fulfill({
    status,
    contentType: "application/json; charset=utf-8",
    headers: { "cache-control": "no-store", "access-control-allow-origin": "*" },
    body: JSON.stringify(body)
  });
}

function installExamBootDiagnostics() {
  window.__examControlDiagnostics = { requests: [], errors: [] };
  window.__examControlIntervalDelays = [];
  window.addEventListener("error", event => {
    window.__examControlDiagnostics.errors.push({
      type: "error",
      message: String(event.message || ""),
      file: String(event.filename || ""),
      line: Number(event.lineno || 0)
    });
  });
  window.addEventListener("unhandledrejection", event => {
    window.__examControlDiagnostics.errors.push({
      type: "unhandledrejection",
      message: String(event.reason?.stack || event.reason?.message || event.reason || "")
    });
  });

  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const url = typeof args[0] === "string" ? args[0] : String(args[0]?.url || "");
    let action = "";
    try { action = JSON.parse(args[1]?.body || "{}").action || ""; } catch (_) {}
    try {
      const response = await nativeFetch(...args);
      window.__examControlDiagnostics.requests.push({ url, action, status: response.status });
      return response;
    } catch (error) {
      window.__examControlDiagnostics.requests.push({ url, action, error: String(error?.message || error) });
      throw error;
    }
  };

  const nativeSetInterval = window.setInterval.bind(window);
  window.setInterval = (callback, delay, ...args) => {
    window.__examControlIntervalDelays.push(Number(delay));
    return nativeSetInterval(callback, delay, ...args);
  };

  const snapshot = () => {
    if (!document.body?.classList.contains("exam-booting")) return;
    const symbols = {};
    for (const name of ["EXAM_CONTROL_IS_PREVIEW", "examCloudAccess", "examCloudRevision"]) {
      try { symbols[name] = typeof eval(name); } catch (_) { symbols[name] = "unreadable"; }
    }
    console.error("__EXAM_CONTROL_BOOT_DIAGNOSTIC__" + JSON.stringify({
      bodyClass: document.body.className,
      bootTitle: document.getElementById("exam-boot-title")?.textContent || "",
      bootMessage: document.getElementById("exam-boot-message")?.textContent || "",
      scripts: [...document.scripts].map(script => script.src ? script.src.split("/").pop() : "inline"),
      symbols,
      requests: window.__examControlDiagnostics.requests,
      errors: window.__examControlDiagnostics.errors
    }));
  };
  window.setTimeout(snapshot, 3500);
  window.setTimeout(snapshot, 8000);
}

function attachExamDiagnostics(targetPage) {
  targetPage.on("pageerror", error => {
    console.error("[Exam Control pageerror]", error.stack || error.message);
  });
  targetPage.on("console", message => {
    if (message.type() === "error" &&
        (/__EXAM_CONTROL_BOOT_DIAGNOSTIC__|exam-command|exam-control|Supabase|ReferenceError|TypeError/i.test(message.text()))) {
      console.error("[Exam Control console error]", message.text());
    }
  });
  targetPage.on("requestfailed", request => {
    if (/exam-command|exam-control|supabase/i.test(request.url())) {
      console.error("[Exam Control request failed]", request.url(), request.failure()?.errorText || "");
    }
  });
}

async function openExam(page, options = {}) {
  const calls = [];
  calls.adminActions = [];
  let cloudPayload = options.payload || EMPTY_EXAM_PAYLOAD;
  let cloudRevision = 4;
  let saveAttempts = 0;
  let resolveFirstSaveConflict = null;
  let signalFirstSaveStarted = null;
  const firstSaveStarted = new Promise(resolve => { signalFirstSaveStarted = resolve; });
  calls.waitForHeldFirstSave = () => firstSaveStarted;
  calls.resolveHeldFirstSaveAsConflict = () => {
    if (!resolveFirstSaveConflict) throw new Error("No held first save is waiting for a conflict response.");
    resolveFirstSaveConflict();
  };
  const token = options.withToken === false ? "" : "a".repeat(64);

  attachExamDiagnostics(page);
  page.context().on("page", attachExamDiagnostics);
  await page.addInitScript(installExamBootDiagnostics);

  await page.addInitScript(({ sessionToken, memoryOnly, localRecovery }) => {
    if (sessionToken) sessionStorage.setItem("abuDujana_appSession", sessionToken);
    if (localRecovery) {
      localStorage.setItem("exam_control_local_cache_v1", JSON.stringify(localRecovery));
    }
    if (memoryOnly) {
      window.getExamControlSessionToken = () => sessionToken;
      const originalGetItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (this === window.sessionStorage && key === "abuDujana_appSession") {
          throw new DOMException("Storage access is blocked", "SecurityError");
        }
        return originalGetItem.call(this, key);
      };
    }
    const appendTestStyle = () => {
      if (!document.documentElement) return;
      const style = document.createElement("style");
      style.textContent = ".hidden{display:none!important}";
      document.documentElement.appendChild(style);
    };
    if (document.documentElement) appendTestStyle();
    else document.addEventListener("DOMContentLoaded", appendTestStyle, { once: true });
  }, {
    sessionToken: token,
    memoryOnly: options.memoryOnly === true,
    localRecovery: options.localRecovery || null
  });

  // Serve the real, committed Exam Control HTML from this checkout under the
  // official hostname. This preserves the production-host guard while all API
  // traffic remains mocked and isolated from the school's live database.
  await page.route(APP_ORIGIN + APP_BASE + "**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const relativePath = pathname.startsWith(APP_BASE) ? pathname.slice(APP_BASE.length) : "";
    const safePath = path.resolve(REPO_ROOT, relativePath || "exam-command.html");
    if (!safePath.startsWith(REPO_ROOT + path.sep) || !fs.existsSync(safePath) || !fs.statSync(safePath).isFile()) {
      return route.fulfill({ status: 404, body: "Not found" });
    }
    const extension = path.extname(safePath).toLowerCase();
    const contentType = extension === ".html" ? "text/html; charset=utf-8"
      : extension === ".js" ? "application/javascript; charset=utf-8"
      : extension === ".css" ? "text/css; charset=utf-8"
      : "application/octet-stream";
    return route.fulfill({ status: 200, contentType, body: fs.readFileSync(safePath) });
  });

  await page.route(STUDENT_AFFAIRS_API_URL, async route => {
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "POST, OPTIONS",
          "access-control-allow-headers": "authorization, apikey, content-type"
        },
        body: ""
      });
    }
    let body = {};
    try { body = route.request().postDataJSON() || {}; } catch (_) {}
    if (body.action === "admin_reset_exam_observers") {
      calls.adminActions.push(body);
      if (options.role === "teacher") {
        return jsonResponse(route, 403, { error: "تصفير مراقبي الاختبارات متاح لمدير النظام العام فقط." });
      }
      if (options.adminObserverResetStatus && options.adminObserverResetStatus !== 200) {
        return jsonResponse(route, options.adminObserverResetStatus, {
          error: options.adminObserverResetStatus === 401
            ? "كلمة مرور مدير النظام غير صحيحة."
            : "تعذر التحقق من كلمة مرور مدير النظام."
        });
      }
      cloudPayload = {
        ...cloudPayload,
        teachers: { omani: [], expat: [] },
        assignments: null,
        lockedCommittees: {},
        standbyManualByPeriod: {},
        distributionDirty: false,
        distributionVersion: 0,
        lastDistributedAt: null
      };
      cloudRevision = Math.max(cloudRevision + 1, 5);
      return jsonResponse(route, 200, {
        ok: true,
        changed: true,
        revision: cloudRevision,
        result: { ok: true, changed: true, revision: cloudRevision }
      });
    }
    return jsonResponse(route, 400, { error: "Unknown Student Affairs test action." });
  });

  await page.route(API_URL, async (route) => {
    const request = route.request();
    let body = {};
    try { body = request.postDataJSON() || {}; } catch (_) {}
    calls.push(body);

    if (body.action === "get_access") {
      if (options.frozen === true || options.accessStatus === 423) {
        return jsonResponse(route, 423, { error: "قسم الاختبارات النهائية مجمّد حالياً من الإدارة.", is_frozen: true });
      }
      if (options.accessStatus === 403) {
        return jsonResponse(route, 403, { error: "لا تملك صلاحية الاطلاع على الاختبارات النهائية." });
      }
      const isGeneralAdmin = options.role !== "teacher";
      const isManager = isGeneralAdmin || options.canManage === true;
      return jsonResponse(route, 200, {
        can_view: true,
        can_manage: isManager,
        is_general_admin: isGeneralAdmin,
        principal: isGeneralAdmin
          ? { type: "admin", name: "مدير النظام العام" }
          : { type: "teacher", name: "معلم الاختبار التجريبي" }
      });
    }

    if (body.action === "get_state") {
      return jsonResponse(route, 200, {
        payload: cloudPayload,
        revision: cloudRevision,
        updated_at: "2026-12-09T00:00:00.000Z",
        updated_by: "fixture",
        can_manage: options.role !== "teacher" || options.canManage === true
      });
    }

    if (body.action === "reset_exam_observers") {
      return jsonResponse(route, 403, { error: "تصفير المراقبين يتطلب التحقق من كلمة مرور مدير النظام." });
    }

    if (body.action === "reset_exam_schedule") {
      if (options.role === "teacher") {
        return jsonResponse(route, 403, { error: "إدارة أمان الكنترول متاحة لمدير النظام العام فقط." });
      }
      cloudPayload = {
        ...cloudPayload,
        examSchedule: [],
        assignments: null,
        lockedCommittees: {},
        standbyManualByPeriod: {},
        distributionDirty: false,
        distributionVersion: 0,
        lastDistributedAt: null
      };
      cloudRevision += 1;
      return jsonResponse(route, 200, { ok: true, changed: true, revision: cloudRevision });
    }

    if (body.action === "save_state") {
      saveAttempts += 1;
      if (options.holdFirstSave && saveAttempts === 1) {
        return new Promise(resolve => {
          resolveFirstSaveConflict = () => resolve(jsonResponse(route, 409, {
            error: "هناك نسخة سحابية أحدث من هذه النسخة.",
            revision: 5
          }));
          signalFirstSaveStarted();
        });
      }
      if (options.holdFirstSaveWithoutResponse && saveAttempts === 1) {
        await new Promise(resolve => setTimeout(resolve, 25000));
        return jsonResponse(route, 200, { ok: true, revision: cloudRevision + 1 });
      }
      if (options.failFirstSave && saveAttempts === 1) {
        return route.abort("failed");
      }
      if (options.saveStatus === 409) {
        return jsonResponse(route, 409, {
          error: "هناك نسخة سحابية أحدث من هذه النسخة.",
          revision: 5
        });
      }
      cloudPayload = body.payload;
      cloudRevision = Number(body.expected_revision || cloudRevision) + 1;
      return jsonResponse(route, 200, {
        ok: true,
        revision: cloudRevision,
        updated_at: "2026-12-09T00:01:00.000Z"
      });
    }

    return jsonResponse(route, 400, { error: "Unexpected test action: " + String(body.action) });
  });

  await page.goto(options.url || APP_URL, { waitUntil: "domcontentloaded" });
  return calls;
}

async function waitForExamCloudBootSync(page) {
  await expect.poll(() => page.evaluate(() => ({
    pending: !!examCloudPendingPayload,
    saving: !!examCloudSaving
  })), { timeout: 15000 }).toEqual({ pending: false, saving: false });
}

test("incomplete same-revision local recovery is quarantined while valid cloud data still opens", async ({ page }) => {
  const malformedLocalRecovery = {
    cacheVersion: 1,
    baseRevision: 4,
    savedAt: "2026-12-13T07:00:00.000Z",
    payload: {
      schemaVersion: 6,
      examSchedule: [],
      examStages: [],
      teachers: { omani: [], expat: [] },
      assignments: null
    }
  };
  // Reuse the same complete v6 cloud fixture exercised by the allocation regressions.
  const validCloudPayload = buildDutySwapFixture();

  const calls = await openExam(page, {
    role: "admin",
    payload: validCloudPayload,
    localRecovery: malformedLocalRecovery
  });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#exam-boot-overlay")).toBeHidden();
  await expect(page.locator("#exam-cloud-status")).toContainText("متصل");
  await expect(page.locator("#btn-exam-download-local-recovery")).toBeVisible();

  const recoveryState = await page.evaluate(() => ({
    primary: JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "null"),
    quarantined: JSON.parse(localStorage.getItem("exam_control_local_quarantined_cache_v1") || "null"),
    backup: examCloudLocalBackup?.payload || null,
    revision: examCloudRevision,
    stageLabels: state.examStages.map(stage => stage.label)
  }));

  expect(recoveryState.primary).toEqual(malformedLocalRecovery);
  expect(recoveryState.quarantined).toEqual(malformedLocalRecovery);
  expect(recoveryState.backup).toEqual(malformedLocalRecovery.payload);
  expect(recoveryState.revision).toBe(4);
  expect(recoveryState.stageLabels).toContain("تاسع");
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#btn-exam-download-local-recovery").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^exam_control_local_recovery_.*\.json$/);
});

async function runDistributionThroughManager(page) {
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  const savesBefore = await page.evaluate(() =>
    window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length
  );
  await page.locator("#edm-auto-run").click();
  await expect.poll(async () => page.locator("#edm-save-status").getAttribute("data-tone"), { timeout: 30000 })
    .toMatch(/good|bad/);

  const statusTone = await page.locator("#edm-save-status").getAttribute("data-tone");
  if (statusTone === "bad") {
    const diagnostic = await page.evaluate(() => {
      const committees = getActiveCommittees();
      refreshActiveStandbyPeriodKeys(committees);
      const roster = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
      const releasePlan = ConstraintValidator.buildReleaseMap(committees, roster);
      const releaseMap = releasePlan?.releaseMap || {};
      const periodEligibility = getStandbyPeriodGroups(committees).map(group => {
        const dayCommittees = committees.filter(item => item.date === group.date);
        const assigned = new Set(dayCommittees.flatMap(item => [item.inv1?.id, item.inv2?.id].filter(Boolean).map(String)));
        return {
          date: group.date,
          period: group.label,
          stageChecks: group.stageIds.map(stageLabel => {
            const stageCommittees = dayCommittees.filter(item => isCommitteeInStandbyStage(item, stageLabel));
            const serving = roster.filter(teacher => teacherServesReleaseStage(teacher, stageLabel));
            const free = serving.filter(teacher => !assigned.has(String(teacher.id)));
            const notExcused = free.filter(teacher => !ConstraintValidator.isExcused(teacher, group.date));
            const notReleased = notExcused.filter(teacher => !ConstraintValidator.isGradingReleaseDay(teacher, group.date, releaseMap));
            const compatible = notReleased.filter(teacher =>
              stageCommittees.every(item => !ConstraintValidator.isSubjectConflict(teacher, item)));
            return {
              stageLabel,
              rosterCount: roster.length,
              servingCount: serving.length,
              freeCount: free.length,
              notExcusedCount: notExcused.length,
              notReleasedCount: notReleased.length,
              subjectCompatibleCount: compatible.length,
              candidateIds: compatible.slice(0, 12).map(teacher => teacher.id)
            };
          })
        };
      });
      return {
        statusText: document.getElementById("edm-save-status")?.textContent || "",
        toastText: document.getElementById("toast-container")?.innerText || "",
        proposal: !!state.pendingDistributionProposal,
        gradingReleasePlanOk: releasePlan?.ok === true,
        gradingReleaseUnresolved: releasePlan?.diagnostics?.shortages || [],
        scheduleCount: committees.length,
        teacherCount: roster.length,
        dailyRequirement: computeDailyStaffRequirement(committees),
        periodEligibility,
        validation: state.lastValidation,
        standbyShortages: state.standbyPlan?.shortages || []
      };
    });
    console.log("[EXAM DISTRIBUTION DIAGNOSTIC] " + JSON.stringify(diagnostic));
  }
  if (statusTone !== "bad") {
    await expect(page.locator("#edm-proposal-notice")).toBeVisible();
    await expect(page.locator("#edm-proposal-approve")).toBeEnabled();
    const beforeApproval = await page.evaluate(() => ({
      saves: window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length,
      pending: !!state.pendingDistributionProposal,
      savedAssignments: Array.isArray(state.assignments) ? state.assignments.length : null
    }));
    expect(beforeApproval.saves).toBe(savesBefore);
    expect(beforeApproval.pending).toBe(true);

    await page.locator("#edm-proposal-approve").click();
    await expect(page.locator("#modal-confirm")).toBeVisible();
    await page.locator("#btn-confirm-ok").click();
    await expect.poll(async () => page.evaluate(() =>
      window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length
    ), { timeout: 30000 }).toBeGreaterThan(savesBefore);
    await expect.poll(async () => page.locator("#edm-save-status").getAttribute("data-tone"), { timeout: 30000 })
      .toMatch(/good|bad/);
  }
  await page.locator("#edm-close").click();
}


const INTEGRATION_FIXTURE = [
  "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"><title>Exam integration fixture</title><style>.hidden{display:none!important}</style></head><body>",
  "<div id=\"dashboardSelectionView\"><div class=\"grid\">",
  "<button id=\"substitutionDashboardCard\" type=\"button\">نظام الاحتياط</button>",
  "</div></div>",
  "<div id=\"adminModal\" class=\"hidden\"><div class=\"grid\">",
  "<button id=\"tab-dashboard\" type=\"button\">الرئيسية</button>",
  "<button id=\"tab-timetable\" type=\"button\">الجداول</button>",
  "</div></div>",
  "<div id=\"teacherPermissionsModal\" class=\"hidden\"><div id=\"permissionsShell\">",
  "<span id=\"permTeacherName\">معلم تجريبي</span><input type=\"checkbox\" id=\"perm_p_examFinalView\" data-exam-needs-legacy=\"true\" data-exam-legacy-loaded=\"false\"><input type=\"checkbox\" id=\"perm_p_examFinalControl\" data-exam-needs-legacy=\"true\" data-exam-legacy-loaded=\"false\"><div class=\"flex justify-end\"></div>",
  "</div></div>",
  "<div id=\"sec-alerts\" class=\"hidden\"><section id=\"examFinalFreezePanel\" class=\"hidden\"><span id=\"examFinalFreezeStatus\"></span><button id=\"examFinalFreezeButton\" onclick=\"examControlToggleFreeze()\"></button></section></div>",
  "<div id=\"sec-security\" class=\"hidden\"></div>",
  "<script>window.getExamControlSessionToken = () => window.__testExamSessionToken || ''; window.__openerHandoffRequestCount = 0; window.addEventListener('message', event => { if (event.data?.type === 'abu-dujana:exam-control-session-request') window.__openerHandoffRequestCount += 1; });</script>",
  "<script defer src=\"./exam-control-integration.js?v=browser-test\"></script>",
  "</body></html>"
].join("");

async function openSchoolIntegration(page, options = {}) {
  const calls = [];
  const token = "b".repeat(64);
  let isFrozen = options.frozen === true;
  calls.setFrozen = frozen => { isFrozen = frozen === true; };
  attachExamDiagnostics(page);
  page.context().on("page", attachExamDiagnostics);
  await page.context().addInitScript(installExamBootDiagnostics);
  await page.context().addInitScript(({ sessionToken, memoryOnly }) => {
    sessionStorage.setItem("abuDujana_appSession", sessionToken);
    window.__testExamSessionToken = sessionToken;
    window.confirm = () => true;
    window.prompt = message => message.includes("تصفير جدول الاختبارات") ? "تصفير جدول الاختبارات" : "تصفير المراقبين";
    if (memoryOnly) {
      Storage.prototype.getItem = function () { throw new Error("sessionStorage blocked"); };
    }
    const appendTestStyle = () => {
      if (!document.documentElement) return;
      const style = document.createElement("style");
      style.textContent = ".hidden{display:none!important}";
      document.documentElement.appendChild(style);
    };
    if (document.documentElement) appendTestStyle();
    else document.addEventListener("DOMContentLoaded", appendTestStyle, { once: true });
  }, { sessionToken: token, memoryOnly: options.memoryOnly === true });

  // The popup is a separate Playwright page; route at context scope so it
  // receives this branch's HTML and mocked assets rather than live GitHub Pages.
  await page.context().route(APP_ORIGIN + APP_BASE + "**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const relativePath = pathname.startsWith(APP_BASE) ? pathname.slice(APP_BASE.length) : "";
    if (relativePath === "index.html") {
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: INTEGRATION_FIXTURE });
    }
    if (relativePath === "exam-control-integration.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-control-integration.js"), "utf8")
      });
    }
    if (relativePath === "exam-command.html") {
      const source = fs.readFileSync(path.join(REPO_ROOT, "exam-command.html"), "utf8");
      const sessionHandoffProbe = `<script>
        window.__sessionHandoffRequestCount = 0;
        if (${options.disableBroadcastChannel === true}) {
          Object.defineProperty(window, 'BroadcastChannel', { configurable: true, value: undefined });
        } else {
          const NativeBroadcastChannel = window.BroadcastChannel;
          if (typeof NativeBroadcastChannel === 'function') {
            window.BroadcastChannel = class extends NativeBroadcastChannel {
              postMessage(message) {
                if (message?.type === 'abu-dujana:exam-control-session-request') {
                  window.__sessionHandoffRequestCount += 1;
                }
                return super.postMessage(message);
              }
            };
          }
        }
      </script>`;
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: source.replace("</head>", sessionHandoffProbe + "</head>")
      });
    }
    if (relativePath === "exam-command.css") {
      return route.fulfill({
        status: 200,
        contentType: "text/css; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command.css"), "utf8")
      });
    }
    if (relativePath === "exam-command-core.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-core.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-date-utils.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-date-utils.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-rules.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-rules.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-fairness.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-fairness.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-ui-helpers.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-ui-helpers.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-viewer.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-viewer.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-reports.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-reports.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-allocation.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-allocation.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-dashboard.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-dashboard.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-results-view.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-results-view.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-management-view.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-management-view.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-cloud.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-cloud.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-dialog-views.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-dialog-views.js"), "utf8")
      });
    }
    if (relativePath === "exam-command-print-gates.js") {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-print-gates.js"), "utf8")
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.context().route(API_URL, async (route) => {
    let body = {};
    try { body = route.request().postDataJSON() || {}; } catch (_) {}
    calls.push(body);
    const isAdmin = options.role !== "teacher";

    if (body.action === "get_access") {
      if (isFrozen) return jsonResponse(route, 423, { error: "قسم الاختبارات النهائية مجمّد حالياً من الإدارة.", is_frozen: true });
      return jsonResponse(route, 200, {
        can_view: options.canView !== false,
        can_manage: isAdmin,
        is_general_admin: isAdmin,
        principal: isAdmin
          ? { type: "admin", name: "مدير النظام العام" }
          : { type: "teacher", name: "معلم تجريبي" }
      });
    }
    if (body.action === "get_teacher_access") {
      if (!isAdmin) return jsonResponse(route, 403, { error: "Forbidden" });
      return jsonResponse(route, 200, {
        can_view: options.legacyAccess?.can_view === true,
        can_manage: options.legacyAccess?.can_manage === true,
        has_explicit_view: false,
        has_explicit_control: false
      });
    }
    if (body.action === "get_control_settings") {
      return jsonResponse(route, isAdmin ? 200 : 403, isAdmin
        ? { can_admin: true, is_frozen: isFrozen, updated_by: "مدير النظام العام" }
        : { error: "إدارة الحالة للمدير العام فقط." });
    }
    if (body.action === "set_control_frozen") {
      if (!isAdmin) return jsonResponse(route, 403, { error: "Forbidden" });
      isFrozen = body.is_frozen === true;
      return jsonResponse(route, 200, { ok: true, changed: true, is_frozen: isFrozen });
    }
    if (body.action === "reset_exam_schedule" || body.action === "reset_exam_observers") {
      if (!isAdmin) return jsonResponse(route, 403, { error: "Forbidden" });
      return jsonResponse(route, 200, { ok: true, changed: true, revision: 5, action: body.action });
    }
    if (body.action === "get_state") {
      return jsonResponse(route, 200, {
        payload: EMPTY_EXAM_PAYLOAD,
        revision: 4,
        updated_at: "2026-12-09T00:00:00.000Z",
        updated_by: "fixture",
        can_manage: isAdmin
      });
    }
    if (body.action === "save_state") {
      return jsonResponse(route, 200, {
        ok: true,
        revision: Number(body.expected_revision || 4) + 1,
        updated_at: "2026-12-09T00:01:00.000Z"
      });
    }
    if (body.action === "get_teacher_access") {
      return jsonResponse(route, 200, {
        principal_name: body.principal_name,
        can_view: true,
        can_manage: false
      });
    }
    if (body.action === "update_teacher_access") {
      return jsonResponse(route, 200, {
        ok: true,
        principal_name: body.principal_name,
        can_view: body.can_view === true,
        can_manage: false
      });
    }
    return jsonResponse(route, 400, { error: "Unexpected integration test action" });
  });

  await page.goto(APP_ORIGIN + APP_BASE + "index.html", { waitUntil: "domcontentloaded" });
  return calls;
}

test("memory-only school session is handed off once to the exam-control window", async ({ page }) => {
  const calls = await openSchoolIntegration(page, { memoryOnly: true });

  await expect(page.locator("#examControlDashboardCard")).toBeVisible({ timeout: 10000 });
  const popupPromise = page.context().waitForEvent("page");
  await page.locator("#examControlDashboardCard").click();
  const popup = await popupPromise;

  await expect(popup.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  expect(calls.filter(call => call.action === "get_access").length).toBeGreaterThanOrEqual(2);
  expect(calls.some(call => call.action === "get_state")).toBe(true);
  expect(await popup.evaluate(() => window.__sessionHandoffRequestCount)).toBe(1);
  expect(new URL(popup.url()).hash).toBe("");
  expect(popup.url()).not.toContain("b".repeat(64));

  await page.locator("#adminModal").evaluate((element) => element.classList.remove("hidden"));
  await expect(page.locator("#examControlAdminCard")).toHaveCount(0);
  // The manager shortcut now lives inside the Final Exams viewer, not the
  // general school Control Panel.
  await expect(popup.locator("#exam-viewer-control-button")).toBeVisible({ timeout: 10000 });
});

test("memory-only session falls back to the exact child window when BroadcastChannel is unavailable", async ({ page }) => {
  const calls = await openSchoolIntegration(page, { memoryOnly: true, disableBroadcastChannel: true });

  await expect(page.locator("#examControlDashboardCard")).toBeVisible({ timeout: 10000 });
  const popupPromise = page.context().waitForEvent("page");
  await page.locator("#examControlDashboardCard").click();
  const popup = await popupPromise;

  await expect(popup.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  expect(calls.filter(call => call.action === "get_access").length).toBeGreaterThanOrEqual(2);
  expect(calls.some(call => call.action === "get_state")).toBe(true);
  expect(await page.evaluate(() => window.__openerHandoffRequestCount)).toBe(1);
  expect(await popup.evaluate(() => window.__sessionHandoffRequestCount)).toBe(0);
  expect(new URL(popup.url()).hash).toBe("");
});

test("general system administrator edits Grade 11 participation through the four-grade schedule manager", async ({ page }) => {
  const calls = await openExam(page, { role: "admin" });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#nav-exam-schedule")).toBeVisible();
  await expect(page.locator("#tab-home")).toBeVisible();

  await page.locator('[data-tab="teachers"]').click();
  await expect(page.locator("#tab-teachers")).toBeVisible();

  await page.locator('[data-tab="home"]').click();
  await page.locator('#tab-home [data-open-stage="grade11"]').click();
  await expect(page.locator("#tab-stage")).toBeVisible();
  await expect(page.locator("#btn-g11-default")).toBeHidden();

  await page.locator("#nav-exam-schedule").click();
  await expect(page.locator("#schedule-stage-list [data-schedule-stage]")).toHaveCount(4);
  await page.locator('#schedule-stage-list [data-schedule-stage="grade11"]').click();
  await expect(page.locator("#schedule-exam-rows .schedule-exam-row")).toHaveCount(13);
  const firstGrade11Exam = page.locator("#schedule-exam-rows .schedule-exam-row").first();
  const firstGrade11ExamId = await firstGrade11Exam.getAttribute("data-exam-id");
  const allClassesToggle = firstGrade11Exam.locator('[data-stage-all-classes]');
  if (await allClassesToggle.isChecked()) await allClassesToggle.uncheck();
  await firstGrade11Exam.locator('[data-g11-class-status][data-class-num="15"]').selectOption("none");
  await page.locator("#btn-schedule-save").click();

  await expect.poll(() => calls.filter((call) => call.action === "save_state").length).toBe(2);
  const saveCalls = calls.filter((call) => call.action === "save_state");
  const saveCall = saveCalls[1];
  expect(saveCalls[0].payload.schemaVersion).toBe(6); // Safe one-time v5 -> v6 schedule migration.
  expect(saveCall.expected_revision).toBe(5);
  expect(saveCall.payload.schemaVersion).toBe(6);
  expect(saveCall.payload.examSchedule).toHaveLength(29);
  expect(saveCall.payload.examSchedule.map((exam) => exam.id)).toContain("g11_13");
  expect(saveCall.payload.g11ClassSettings[firstGrade11ExamId]["15"].status).toBe("none");
  expect(calls.filter((call) => call.action === "get_state")).toHaveLength(1);
});

test("teacher with view-only access can inspect and print menus but cannot mutate or save", async ({ page }) => {
  const calls = await openExam(page, { role: "teacher" });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("body")).toHaveClass(/exam-readonly/);
  await expect(page.locator("#exam-cloud-status")).toHaveAttribute("title", /عرض مباشر/);

  await expect(page.locator('[data-tab="teachers"]')).toBeHidden();
  await page.locator('[data-tab="teachers"]').evaluate((element) => element.click());
  await expect(page.locator("#tab-teachers")).toBeHidden();

  await page.locator('#tab-home [data-open-stage="grade11"]').click();
  await expect(page.locator("#tab-stage")).toBeVisible();
  await expect(page.locator("#btn-g11-default")).toBeHidden();
  await page.locator('[data-toggle-checklist="g11_1"]').click();
  await expect(page.locator('#tab-stage input[data-g11-check]').first()).toBeDisabled();
  await expect(page.locator('#tab-stage select[data-g11-track]:enabled')).toHaveCount(0);

  // Dispatch a non-click change event directly: function-level guards must still
  // prevent a read-only account from mutating Grade 11 selection state.
  await page.locator('#tab-stage input[data-g11-check]').first().dispatchEvent("change");
  await expect(page.locator("#toast-container")).toContainText("حسابك مخصص للاطلاع والطباعة فقط.");

  // Exercise the capture-phase guard even if another script dispatches a click
  // programmatically against a hidden control.
  await page.locator("#btn-g11-default").evaluate((element) => element.click());
  await expect.poll(() => calls.filter((call) => call.action === "save_state").length).toBe(0);

  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator("#print-gate-list [data-print-gate]")).toHaveCount(8);
  await expect(page.locator("#print-gate-list [data-print-gate='distribution']")).toHaveAttribute("data-ready", "false");
  expect(calls.filter((call) => call.action === "save_state")).toHaveLength(0);
});

test("print gate calculation separates hard blockers from roster and report-specific standby warnings", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const snapshot = {
      assignments: [{
        uid: "committee-a",
        inv1: { id: "teacher-omani" },
        inv2: { id: "teacher-expat" }
      }],
      teacherStats: [{ id: "teacher-omani" }, { id: "teacher-expat" }],
      lastValidation: { ok: true, requiresReview: [] },
      teachers: {
        omani: [{ id: "teacher-omani", name: "معلم عماني" }, { id: "teacher-unused", name: "معلم بلا تكليف" }],
        expat: [{ id: "teacher-expat", name: "معلم وافد" }]
      },
      standbyByPeriod: {
        "2026/12/20|1": { date: "2026/12/20", label: "الفترة الأولى", required: 1, teachers: [] }
      },
      standbyPlan: { ok: false, shortages: [{ date: "2026/12/20", label: "الفترة الأولى", assigned: 0, required: 1 }] },
      distributionDirty: false
    };
    const before = JSON.stringify(snapshot);
    const preview = getPrintGateResults(snapshot);
    const daily = getPrintGateResults(snapshot, { action: "daily-comprehensive" });
    const staleSnapshot = JSON.parse(JSON.stringify(snapshot));
    staleSnapshot.distributionDirty = true;
    const staleFreshness = getPrintGateResults(staleSnapshot).find(gate => gate.id === "freshness");
    const find = (gates, id) => gates.find(gate => gate.id === id);
    return {
      ids: preview.map(gate => gate.id),
      unchanged: JSON.stringify(snapshot) === before,
      rosterWarning: { ok: find(preview, "roster")?.ok, blocking: find(preview, "roster")?.blocking },
      previewStandby: { ok: find(preview, "standby")?.ok, blocking: find(preview, "standby")?.blocking },
      dailyStandby: { ok: find(daily, "standby")?.ok, blocking: find(daily, "standby")?.blocking },
      seats: { ok: find(preview, "seats")?.ok, blocking: find(preview, "seats")?.blocking },
      staleFreshness: staleFreshness?.ok
    };
  });

  expect(result.ids).toEqual(["distribution", "freshness", "validation", "release", "review", "seats", "roster", "standby"]);
  expect(result.unchanged).toBe(true);
  expect(result.rosterWarning).toEqual({ ok: false, blocking: false });
  expect(result.previewStandby).toEqual({ ok: false, blocking: false });
  expect(result.dailyStandby).toEqual({ ok: false, blocking: true });
  expect(result.seats).toEqual({ ok: true, blocking: true });
  expect(result.staleFreshness).toBe(false);
});



test("committee print gates block an unresolved general correction-release plan but not door lists", async ({ page }) => {
  const calls = await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await waitForExamCloudBootSync(page);
  const savesBeforeInspection = calls.filter(call => call.action === "save_state").length;
  const result = await page.evaluate(() => {
    const snapshot = {
      assignments: [],
      teachers: { omani: [], expat: [] },
      gradingReleasePlanOk: false,
      gradingReleaseUnresolved: [{
        groupId: "science",
        groupLabel: "معلمو العلوم",
        date: "2026/12/20",
        reason: "لا يوجد يوم يحافظ على التغطية"
      }]
    };
    const committeeGates = getPrintGateResults(snapshot, { action: "daily-comprehensive" });
    const doorsGates = getPrintGateResults(snapshot, { action: "doors" });
    return {
      releaseGate: committeeGates.find(gate => gate.id === "release"),
      doorsReleaseGate: doorsGates.find(gate => gate.id === "release")
    };
  });
  expect(result.releaseGate?.ok).toBe(false);
  expect(result.releaseGate?.blocking).toBe(true);
  expect(result.releaseGate?.detail).toContain("معلمو العلوم");
  expect(result.doorsReleaseGate?.ok).toBe(true);
  expect(result.doorsReleaseGate?.blocking).toBe(false);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeInspection);
});


test("manual monitor assignment can complete all committee seats while unresolved coverage remains visible", async ({ page }) => {
  const teachers = Array.from({ length: 5 }, (_, index) => ({
    id: "manual-reserve-teacher-" + (index + 1),
    name: "مراقب يدوي " + (index + 1),
    nat: index % 2 ? "وافد" : "عماني",
    subject: "أخصائي",
    directoryGroup: "specialists",
    classificationNeedsReview: false,
    nationalityNeedsReview: false,
    excludedDates: []
  }));
  const payload = {
    ...structuredClone(EMPTY_EXAM_PAYLOAD),
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" },
      { id: "grade10", label: "عاشر", sections: 1, committeeNumbers: [8], sortOrder: 10, tone: "grade10" }
    ],
    examSchedule: [
      { id: "manual-reserve-g9", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "الرياضيات", subjKeys: ["الرياضيات"], periodId: "1" },
      { id: "manual-reserve-g10", stageId: "grade10", grade: "عاشر", day: "الأحد", date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اللغة العربية", subjKeys: ["اللغة العربية"], periodId: "1" }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: { omani: teachers.filter(item => item.nat === "عماني"), expat: teachers.filter(item => item.nat === "وافد") },
    assignments: null,
    distributionDirty: true
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.locator("#edm-date-list [data-edm-date]").first().click();

  const used = new Set();
  for (const [rowIndex, slot] of [[0, "inv1"], [0, "inv2"], [1, "inv1"], [1, "inv2"]]) {
    const row = page.locator("#edm-committee-body tr").nth(rowIndex);
    const select = row.locator('select[data-edm-slot="' + slot + '"]');
    const available = await select.locator('option:not([value=""])').evaluateAll(options => options.map(option => option.value));
    const next = available.find(id => !used.has(id));
    expect(next, "each committee seat must have a distinct teacher option").toBeTruthy();
    const savesBefore = calls.filter(call => call.action === "save_state").length;
    await select.selectOption(next);
    used.add(next);
    await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
      .toBe(savesBefore + 1);
    if (rowIndex === 1 && slot === "inv2") {
      await expect(page.locator("#edm-save-status")).toContainText("تم اعتماد التوزيع اليدوي وحفظه سحابياً", { timeout: 15000 });
    } else {
      await expect(page.locator("#edm-save-status")).toContainText("تم حفظ التعديل يدوياً", { timeout: 15000 });
    }
  }

  const manualState = await page.evaluate(() => ({
    distributionDirty: state.distributionDirty,
    distributionVersion: state.distributionVersion,
    lastDistributedAt: state.lastDistributedAt,
    seatsComplete: state.assignments.length === 2 && state.assignments.every(item =>
      !!item.inv1 && !!item.inv2 && item.inv1.id !== item.inv2.id
    ),
    validationOk: state.lastValidation?.ok === true,
    releasePlanOk: state.gradingReleasePlanOk === true,
    releaseUnresolved: state.gradingReleaseUnresolved || [],
    standbyOk: state.standbyPlan?.ok === true,
    standbyShortages: state.standbyPlan?.shortages || []
  }));
  expect(manualState.distributionDirty).toBe(false);
  expect(manualState.distributionVersion).toBeGreaterThan(0);
  expect(manualState.lastDistributedAt).toBeTruthy();
  expect(manualState.seatsComplete).toBe(true);
  expect(manualState.validationOk).toBe(true);
  expect(manualState.releasePlanOk).toBe(false);
  expect(manualState.releaseUnresolved.length).toBeGreaterThan(0);
  expect(manualState.standbyOk).toBe(false);
  expect(manualState.standbyShortages.length).toBeGreaterThan(0);
  // A manually complete committee list remains saved and visible, but the
  // unresolved day-coverage proof blocks committee reports until staffing is
  // sufficient; report-specific standby gates are exercised separately above.
});

test("unauthorized teacher is rejected before the exam state is requested", async ({ page }) => {
  const calls = await openExam(page, { role: "teacher", accessStatus: 403 });

  await expect(page.locator("#exam-boot-overlay")).toBeVisible({ timeout: 10000 });
  await expect(page.locator("#exam-boot-title")).toContainText("تعذر");
  expect(calls.map((call) => call.action)).toEqual(["get_access"]);
  expect(calls.some((call) => call.action === "get_state" || call.action === "save_state")).toBe(false);
});

test("view-only teacher cannot see the control icon or open the admin URL", async ({ page }) => {
  const calls = await openExam(page, { role: "teacher", url: APP_URL + "?mode=viewer" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#exam-viewer-control-button")).toBeHidden();

  await page.goto(APP_URL + "?mode=admin", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#exam-boot-overlay")).toBeVisible({ timeout: 10000 });
  await expect(page.locator("#exam-boot-message")).toContainText("لا تملك صلاحية دخول كنترول الاختبارات");
  expect(calls.filter(call => call.action === "get_state")).toHaveLength(1);
  expect(calls.filter(call => call.action === "get_access")).toHaveLength(2);
});

test("teacher with an explicit Exam Control grant can open manager mode without general-admin identity", async ({ page }) => {
  const calls = await openExam(page, {
    role: "teacher",
    canManage: true,
    url: APP_URL + "?mode=viewer"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#exam-viewer-control-button")).toBeVisible();

  await page.goto(APP_URL + "?mode=admin", { waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const managerState = await page.evaluate(() => ({
    readOnly: document.body.classList.contains("exam-readonly"),
    scheduleNavigationHidden: document.getElementById("nav-exam-schedule")?.classList.contains("hidden") === true
  }));
  expect(managerState).toEqual({ readOnly: false, scheduleNavigationHidden: false });
  expect(calls.filter(call => call.action === "get_access")).toHaveLength(2);
  expect(calls.filter(call => call.action === "get_state")).toHaveLength(2);
});

test("active exam page revalidates freeze state at a bounded interval", async ({ page }) => {
  await openExam(page, { role: "admin" });
  const delays = await page.evaluate(() => window.__examControlIntervalDelays || []);
  expect(delays).toContain(60000);
});

test("a frozen final-exam module rejects direct links before loading exam data", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", frozen: true, url: APP_URL + "?mode=admin" });
  await expect(page.locator("#exam-boot-overlay")).toBeVisible({ timeout: 10000 });
  await expect(page.locator("#exam-boot-message")).toContainText("مجمّد حالياً");
  expect(calls.map(call => call.action)).toEqual(["get_access"]);
});

test("an empty exam schedule is a valid reset state and remains editable", async ({ page }) => {
  const payload = {
    schemaVersion: 6,
    examSchedule: [],
    examStages: [
      { id: "grade9", label: "تاسع", sections: 6, committeeNumbers: [1,2,3,4,5,6] },
      { id: "grade10", label: "عاشر", sections: 8, committeeNumbers: [7,8,9,10,11,12,13,14] },
      { id: "grade11", label: "حادي عشر", sections: 7, committeeNumbers: [15,16,17,18,19,20,21] }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    g11ClassSettings: {},
    standbyManualByPeriod: {},
    teachers: { omani: [], expat: [] },
    enableGradingRelease: true,
    isDemoMode: false,
    distributionDirty: false,
    distributionVersion: 0,
    lastDistributedAt: null,
    lockedCommittees: {},
    auditLog: [],
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#tab-home")).toBeVisible();
  await expect(page.locator("#tab-home #cmd-live-timeline")).toHaveCount(0);
  await expect(page.locator("#tab-home #cmd-live-days [data-live-date]")).toHaveCount(0);
  await page.locator("#nav-exam-schedule").click();
  await expect(page.locator("#schedule-record-count")).toContainText("0 اختباراً");
  await page.locator("#schedule-new-exam-stage").selectOption("grade11");
  await page.locator("#btn-schedule-add-exam").click();
  await expect(page.locator(".schedule-exam-row")).toHaveCount(1);
  expect(calls.some(call => call.action === "get_state")).toBe(true);
});

test("general administrator runs isolated exam reset actions from the module security tab", async ({ page }) => {
  const fixture = buildDutySwapFixture();
  const payload = {
    ...fixture,
    assignments: [
      { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
      { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: "duty-swap-teacher-4" }
    ],
    lockedCommittees: {
      "duty-day-one_c1": { inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
      "duty-day-two_c1": { inv1Id: "duty-swap-teacher-3", inv2Id: "duty-swap-teacher-4" }
    },
    standbyManualByPeriod: {
      "2026/12/20|1": ["duty-swap-teacher-5"],
      "2026/12/21|1": ["duty-swap-teacher-6"]
    },
    distributionDirty: false,
    distributionVersion: 1,
    lastDistributedAt: "2026-12-10T06:00:00.000Z",
    gradingReleaseSelections: {
      "manual-reset-test|grade9": { mode: "date", releaseDate: "2026/12/22" }
    }
  };
  const calls = await openExam(page, { role: "admin", payload, url: APP_URL + "?mode=admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#nav-exam-security")).toBeVisible();
  await page.locator("#nav-exam-security").click();
  await expect(page.locator("#tab-security")).toBeVisible();

  page.on("dialog", async dialog => {
    if (dialog.type() === "confirm") {
      await dialog.accept();
    } else if (dialog.type() === "prompt") {
      await dialog.accept(dialog.message().includes("جدول") ? "تصفير جدول الاختبارات" : "تصفير المراقبين");
    }
  });

  const beforeObserverReset = await page.evaluate(() => ({
    teachers: state.teachers,
    assignments: state.assignments,
    lockedCommittees: state.lockedCommittees,
    standbyManualByPeriod: state.standbyManualByPeriod,
    examSchedule: state.examSchedule,
    examStages: state.examStages
  }));
  expect(beforeObserverReset.teachers.omani.length + beforeObserverReset.teachers.expat.length).toBeGreaterThan(0);
  expect(beforeObserverReset.examSchedule).toHaveLength(2);
  expect(beforeObserverReset.assignments.length).toBe(2);
  expect(beforeObserverReset.assignments.every(item => item.inv1 && item.inv2)).toBe(true);
  expect(Object.keys(beforeObserverReset.lockedCommittees)).toHaveLength(2);
  expect(Object.values(beforeObserverReset.standbyManualByPeriod).flat()).toHaveLength(2);

  await page.locator("#btn-exam-reset-observers").click();
  await expect(page.locator("#exam-admin-pin-modal")).toBeVisible();
  await expect(page.locator("#exam-admin-pin-input")).toHaveAttribute("type", "password");
  await page.locator("#exam-admin-pin-input").fill("123456");
  await page.locator("#exam-admin-pin-submit").click();
  await expect.poll(() => calls.adminActions.length).toBe(1);
  expect(calls.adminActions[0]).toEqual({ action: "admin_reset_exam_observers", pin: "123456" });
  expect(calls.some(call => call.action === "reset_exam_observers")).toBe(false);
  await expect(page.locator("#exam-command-security-status")).toContainText("بنجاح");
  const savedCache = await page.evaluate(() => JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "{}"));
  expect(savedCache.payload.teachers).toEqual({ omani: [], expat: [] });
  expect(savedCache.payload.assignments).toBe(null);
  expect(savedCache.payload.lockedCommittees).toEqual({});
  expect(savedCache.payload.standbyManualByPeriod).toEqual({});
  expect(savedCache.payload.examSchedule.map(exam => exam.id)).toEqual(["duty-day-one", "duty-day-two"]);
  expect(savedCache.payload.examStages.map(stage => stage.id)).toEqual(["grade9"]);
  expect(savedCache.payload.gradingReleaseSelections["manual-reset-test|grade9"])
    .toEqual({ mode: "date", releaseDate: "2026/12/22" });
  await expect(page.locator("#exam-admin-pin-input")).toHaveValue("");

  // The unrelated schedule-reset action retains its own existing phrase confirmation.
  await page.locator("#btn-exam-reset-schedule").click();
  await expect.poll(() => calls.filter(call => call.action === "reset_exam_schedule").length).toBe(1);
  await expect(page.locator("#exam-command-security-status")).toContainText("بنجاح");
  await expect.poll(() => page.evaluate(() =>
    Object.keys(state.gradingReleaseSelections || {}).length
  )).toBe(0);
});

test("incorrect administrator password prevents observer reset and does not call the exam reset endpoint", async ({ page }) => {
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examSchedule: [],
    examStages: [
      { id: "grade9", label: "تاسع", sections: 6, committeeNumbers: [1,2,3,4,5,6] },
      { id: "grade10", label: "عاشر", sections: 8, committeeNumbers: [7,8,9,10,11,12,13,14] },
      { id: "grade11", label: "حادي عشر", sections: 13, committeeNumbers: Array.from({ length: 13 }, (_, i) => i + 15) }
    ]
  };
  const calls = await openExam(page, {
    role: "admin",
    payload,
    adminObserverResetStatus: 401,
    url: APP_URL + "?mode=admin"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#nav-exam-security").click();
  page.on("dialog", async dialog => {
    if (dialog.type() === "confirm") await dialog.accept();
  });

  await page.locator("#btn-exam-reset-observers").click();
  await page.locator("#exam-admin-pin-input").fill("111111");
  await page.locator("#exam-admin-pin-submit").click();
  await expect(page.locator("#exam-command-security-status")).toContainText("كلمة مرور مدير النظام غير صحيحة.");
  expect(calls.adminActions).toEqual([{ action: "admin_reset_exam_observers", pin: "111111" }]);
  expect(calls.some(call => call.action === "reset_exam_observers")).toBe(false);
});

test("delegated exam managers cannot access general-administrator reset actions", async ({ page }) => {
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examSchedule: [],
    examStages: [
      { id: "grade9", label: "تاسع", sections: 6, committeeNumbers: [1,2,3,4,5,6] },
      { id: "grade10", label: "عاشر", sections: 8, committeeNumbers: [7,8,9,10,11,12,13,14] },
      { id: "grade11", label: "حادي عشر", sections: 13, committeeNumbers: Array.from({ length: 13 }, (_, i) => i + 15) }
    ]
  };
  const calls = await openExam(page, {
    role: "teacher",
    canManage: true,
    payload,
    url: APP_URL + "?mode=admin"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#nav-exam-security")).toBeHidden();

  // Even if someone manually exposes the hidden tab, the reset handler denies the action locally.
  await page.locator("#nav-exam-security").evaluate(element => element.classList.remove("hidden"));
  await page.locator("#nav-exam-security").click();
  await page.locator("#btn-exam-reset-observers").click();
  expect(calls.some(call => call.action === "reset_exam_observers")).toBe(false);
  await expect(page.locator("#toast-container")).toContainText("مدير النظام العام فقط");
});

test("missing school app session fails closed without making any API request", async ({ page }) => {
  const calls = await openExam(page, { withToken: false });

  await expect(page.locator("#exam-boot-overlay")).toBeVisible({ timeout: 10000 });
  await expect(page.locator("#exam-boot-message")).toContainText("جلسة دخول المدرسة");
  expect(calls).toHaveLength(0);
});


test("final exams home entry is separate from the Control Panel and freeze is managed from Alerts", async ({ page }) => {
  const calls = await openSchoolIntegration(page, { role: "admin" });

  await expect(page.locator("#examControlDashboardCard")).toBeVisible({ timeout: 10000 });
  await expect(page.locator("#examControlDashboardCard")).toContainText("الاختبارات النهائية");
  await page.locator("#examControlDashboardCard").evaluate(card => card.after(card.cloneNode(true)));
  await expect(page.locator("#examControlDashboardCard")).toHaveCount(2);
  await page.locator("#dashboardSelectionView").evaluate(element => element.classList.add("hidden"));
  await page.locator("#dashboardSelectionView").evaluate(element => element.classList.remove("hidden"));
  await expect(page.locator("#examControlDashboardCard")).toHaveCount(1, { timeout: 10000 });

  await page.locator("#adminModal").evaluate(element => element.classList.remove("hidden"));
  await expect(page.locator("#examControlAdminCard")).toHaveCount(0);
  await page.locator("#teacherPermissionsModal").evaluate(element => element.classList.remove("hidden"));
  await expect(page.locator("#examControlTeacherPermissionPanel")).toHaveCount(0);
  await expect(page.locator("#examFinalSecurityPanel")).toHaveCount(0);

  await page.locator("#sec-alerts").evaluate(element => element.classList.remove("hidden"));
  await expect(page.locator("#examFinalFreezePanel")).toBeVisible({ timeout: 10000 });
  await expect(page.locator("#examFinalFreezeStatus")).toContainText("القسم نشط");
  await page.locator("#examFinalFreezeButton").click();
  await expect.poll(() => calls.filter(call => call.action === "set_control_frozen").length).toBe(1);
  expect(calls.find(call => call.action === "set_control_frozen").is_frozen).toBe(true);
  await expect(page.locator("#examFinalFreezeStatus")).toContainText("القسم مجمّد");
  await expect(page.locator("#examControlDashboardCard")).toHaveCount(0);

  await page.locator("#examFinalFreezeButton").click();
  await expect.poll(() => calls.filter(call => call.action === "set_control_frozen").length).toBe(2);
  expect(calls.filter(call => call.action === "set_control_frozen")[1].is_frozen).toBe(false);
  await expect(page.locator("#examFinalFreezeStatus")).toContainText("القسم نشط");
  await expect(page.locator("#examControlDashboardCard")).toBeVisible();
});

test("legacy exam-control grants populate the native teacher permission checkboxes before saving", async ({ page }) => {
  const calls = await openSchoolIntegration(page, {
    role: "admin",
    legacyAccess: { can_view: true, can_manage: false }
  });
  await page.locator("#teacherPermissionsModal").evaluate(element => element.classList.remove("hidden"));
  await expect(page.locator("#perm_p_examFinalView")).toBeChecked({ timeout: 10000 });
  await expect(page.locator("#perm_p_examFinalControl")).not.toBeChecked();
  expect(calls.some(call => call.action === "get_teacher_access" && call.principal_name === "معلم تجريبي")).toBe(true);
});

test("teacher with viewing grant sees the exam home entry but not admin controls", async ({ page }) => {
  const calls = await openSchoolIntegration(page, { role: "teacher" });

  await expect(page.locator("#examControlDashboardCard")).toBeVisible({ timeout: 10000 });
  await page.locator("#adminModal").evaluate(element => element.classList.remove("hidden"));
  await expect(page.locator("#examControlAdminCard")).toHaveCount(0);
  await page.locator("#teacherPermissionsModal").evaluate(element => element.classList.remove("hidden"));
  await expect(page.locator("#examControlTeacherPermissionPanel")).toHaveCount(0);

  await page.locator("#sec-security").evaluate(element => element.classList.remove("hidden"));
  await expect(page.locator("#examFinalSecurityPanel")).toHaveCount(0);
  expect(calls.some(call => call.action === "get_control_settings")).toBe(false);
});

test("an active school dashboard removes its exam entry after a remote freeze", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-11T09:00:00.000Z") });
  const calls = await openSchoolIntegration(page, { role: "teacher" });
  const entry = page.locator("#examControlDashboardCard");
  await expect(entry).toBeVisible({ timeout: 10000 });

  // Simulate the general administrator freezing the module from another session.
  // The school dashboard remains open and focused; the periodic access-only
  // check must remove its stale entry without requiring a reload or focus event.
  calls.setFrozen(true);
  await page.clock.fastForward(60000);
  await expect(entry).toHaveCount(0, { timeout: 5000 });

  // The same still-open dashboard must restore the entry after unfreeze too.
  calls.setFrozen(false);
  await page.clock.fastForward(60000);
  await expect(entry).toBeVisible({ timeout: 5000 });
  expect(calls.filter(call => call.action === "get_access").length).toBeGreaterThanOrEqual(3);
});

test("a dashboard opened during freeze restores its permitted exam entry after unfreeze", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-11T09:00:00.000Z") });
  const frozenResponse = page.waitForResponse(response =>
    response.url() === API_URL && response.status() === 423
  );
  const calls = await openSchoolIntegration(page, { role: "teacher", frozen: true });
  await frozenResponse;
  const entry = page.locator("#examControlDashboardCard");
  await expect(entry).toHaveCount(0);

  // The first access check was blocked by the freeze, so the dashboard must
  // keep only its bounded permission check until the freeze is lifted.
  calls.setFrozen(false);
  await page.clock.fastForward(60000);
  await expect(entry).toBeVisible({ timeout: 5000 });
  expect(calls.filter(call => call.action === "get_access").length).toBeGreaterThanOrEqual(2);
});

test("teacher without final-exam viewing permission does not receive the home entry", async ({ page }) => {
  await openSchoolIntegration(page, { role: "teacher", canView: false });
  await expect(page.locator("#examControlDashboardCard")).toHaveCount(0, { timeout: 10000 });
});


test("same GitHub Pages hostname outside the official school-app path cannot call the exam API", async ({ page }) => {
  const calls = [];
  let integrationLoaded = false;
  await page.addInitScript(() => {
    sessionStorage.setItem("abuDujana_appSession", "c".repeat(64));
  });

  page.on("requestfinished", (request) => {
    if (request.url().includes("exam-control-integration.js")) integrationLoaded = true;
  });

  await page.route("https://abudujana-school.github.io/other-project/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith("/index.html")) {
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: INTEGRATION_FIXTURE });
    }
    if (pathname.endsWith("/exam-control-integration.js")) {
      return route.fulfill({
        status: 200,
        contentType: "application/javascript; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-control-integration.js"), "utf8")
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.route(API_URL, async (route) => {
    let body = {};
    try { body = route.request().postDataJSON() || {}; } catch (_) {}
    calls.push(body);
    return jsonResponse(route, 200, { can_view: true, can_manage: true, is_general_admin: true });
  });

  await page.goto("https://abudujana-school.github.io/other-project/index.html", { waitUntil: "domcontentloaded" });
  await expect.poll(() => integrationLoaded).toBe(true);
  await page.waitForTimeout(250);

  expect(calls).toHaveLength(0);
  await expect(page.locator("#examControlDashboardCard")).toHaveCount(0);
});


test("Exam Control refuses API access from preview and non-official project paths", async ({ page }) => {
  const calls = [];
  const token = "d".repeat(64);
  await page.addInitScript((sessionToken) => {
    sessionStorage.setItem("abuDujana_appSession", sessionToken);
  }, token);

  await page.route(API_URL, async (route) => {
    calls.push(route.request().url());
    return jsonResponse(route, 200, { can_view: true, can_manage: true, is_general_admin: true });
  });

  const targets = [
    "https://preview.example.test/student-absence-system/exam-command.html",
    "https://abudujana-school.github.io/other-project/exam-command.html",
    "http://localhost:4173/student-absence-system/exam-command.html"
  ];

  for (const target of targets) {
    const origin = new URL(target).origin;
    await page.route(origin + "/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      const requestedFile = pathname.slice(pathname.lastIndexOf("/") + 1);
      if (requestedFile === "exam-command-core.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-core.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command.css") {
        return route.fulfill({
          status: 200,
          contentType: "text/css; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command.css"), "utf8")
        });
      }
      if (requestedFile === "exam-command-date-utils.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-date-utils.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-rules.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-rules.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-fairness.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-fairness.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-ui-helpers.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-ui-helpers.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-viewer.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-viewer.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-reports.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-reports.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-allocation.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-allocation.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-dashboard.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-dashboard.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-results-view.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-results-view.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-management-view.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-management-view.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-cloud.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-cloud.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-dialog-views.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-dialog-views.js"), "utf8")
        });
      }
      if (requestedFile === "exam-command-print-gates.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript; charset=utf-8",
          body: fs.readFileSync(path.join(REPO_ROOT, "exam-command-print-gates.js"), "utf8")
        });
      }
      if (requestedFile !== "exam-command.html") {
        return route.fulfill({ status: 404, body: "Not found" });
      }
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: fs.readFileSync(path.join(REPO_ROOT, "exam-command.html"), "utf8")
      });
    });

    await page.goto(target, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#exam-boot-overlay")).toBeVisible({ timeout: 10000 });
    await expect(page.locator("#exam-boot-title")).toContainText("تعذر");
    expect(calls, "No production API request is allowed from " + target).toHaveLength(0);
  }
});


test("Admin returns to final-exam viewer and viewer returns to school home in the same tab", async ({ page }) => {
  await page.addInitScript((token) => {
    sessionStorage.setItem("abuDujana_appSession", token);
    const style = document.createElement("style");
    style.textContent = ".hidden{display:none!important}";
    document.documentElement.appendChild(style);
  }, "e".repeat(64));

  const homeHtml = [
    "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"><title>School home</title></head><body>",
    "<main id=\"school-home-marker\"><h1>القائمة الرئيسية للمدرسة</h1><a id=\"open-exam\" href=\"./exam-command.html?mode=admin\">فتح الكنترول</a></main>",
    "</body></html>"
  ].join("");

  await page.route(APP_ORIGIN + APP_BASE + "**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const relativePath = pathname.startsWith(APP_BASE) ? pathname.slice(APP_BASE.length) : "";
    if (relativePath === "index.html" || relativePath === "") {
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: homeHtml });
    }
    const safePath = path.resolve(REPO_ROOT, relativePath || "exam-command.html");
    if (!safePath.startsWith(REPO_ROOT + path.sep) || !fs.existsSync(safePath) || !fs.statSync(safePath).isFile()) {
      return route.fulfill({ status: 404, body: "Not found" });
    }
    const extension = path.extname(safePath).toLowerCase();
    const contentType = extension === ".html" ? "text/html; charset=utf-8"
      : extension === ".js" ? "application/javascript; charset=utf-8"
      : extension === ".css" ? "text/css; charset=utf-8"
      : "application/octet-stream";
    return route.fulfill({ status: 200, contentType, body: fs.readFileSync(safePath) });
  });

  await page.route(API_URL, async (route) => {
    let body = {};
    try { body = route.request().postDataJSON() || {}; } catch (_) {}
    if (body.action === "get_access") {
      return jsonResponse(route, 200, {
        can_view: true,
        can_manage: true,
        is_general_admin: true,
        principal: { type: "admin", name: "مدير النظام العام" }
      });
    }
    if (body.action === "get_state") {
      return jsonResponse(route, 200, {
        payload: EMPTY_EXAM_PAYLOAD,
        revision: 4,
        updated_at: "2026-12-09T00:00:00.000Z",
        updated_by: "fixture",
        can_manage: true
      });
    }
    if (body.action === "save_state") {
      return jsonResponse(route, 200, {
        ok: true,
        revision: Number(body.expected_revision || 4) + 1,
        updated_at: "2026-12-09T00:01:00.000Z"
      });
    }
    return jsonResponse(route, 400, { error: "Unexpected test action: " + String(body.action) });
  });

  await page.goto(APP_ORIGIN + APP_BASE + "index.html", { waitUntil: "domcontentloaded" });

  for (const mode of ["admin", "viewer"]) {
    await page.locator("#open-exam").evaluate((link, selectedMode) => {
      link.href = "./exam-command.html?mode=" + selectedMode;
    }, mode);
    await page.locator("#open-exam").click();
    await expect(page).toHaveURL(new RegExp("exam-command\\.html\\?mode=" + mode));
    await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

    if (mode === "admin") {
      const returnControl = page.locator("#btn-back-school");
      await expect(returnControl).toBeVisible();
      await expect(returnControl).toContainText("الاختبارات النهائية");
      await returnControl.click();
      await expect(page).toHaveURL(/exam-command\.html\?mode=viewer$/);
      await expect(page.locator("#exam-viewer-root")).toBeVisible();
      await page.locator("#exam-viewer-root header a[data-return-school]").click();
    } else {
      const returnControl = page.locator("#exam-viewer-root header a[data-return-school]");
      await expect(returnControl).toBeVisible();
      await returnControl.click();
    }

    await expect(page).toHaveURL(/\/index\.html$/);
    await expect(page.locator("#school-home-marker")).toBeVisible();
    await expect(page.locator("#school-home-marker h1")).toContainText("القائمة الرئيسية");
  }
});

test("committees home route is a read-only view for the general system administrator", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", url: APP_URL + "?mode=viewer", payload: buildPrintCenterPayload() });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#exam-viewer-root")).toBeVisible();
  await expect(page.locator("#tab-home")).toBeHidden();
  await expect(page.locator("#exam-viewer-grade-filters")).toBeVisible();
  await expect(page.locator("#exam-viewer-date-filters")).toBeVisible();
  await expect(page.locator("#exam-viewer-control-button")).toBeVisible();
  await expect.poll(() => page.locator("#exam-viewer-list [data-view-committee]").count()).toBeGreaterThan(0);
  const renderedClassCodes = await page.locator(".exam-viewer-class-code").allTextContents();
  expect(renderedClassCodes).toContain("9/1");
  expect(renderedClassCodes).toContain("10/1");
  expect(renderedClassCodes).toContain("11/1");
  const classCodeStyle = await page.locator(".exam-viewer-class-code").first().evaluate((element) => {
    const style = getComputedStyle(element);
    return { direction: style.direction, unicodeBidi: style.unicodeBidi, writingMode: style.writingMode };
  });
  expect(classCodeStyle).toEqual({ direction: "ltr", unicodeBidi: "isolate", writingMode: "horizontal-tb" });
  await expect(page.locator("#exam-viewer-list .exam-viewer-day-group").first()).toContainText("الأحد");
  await expect(page.locator("#exam-viewer-list .exam-viewer-day-group").first()).toContainText("20/12/2026");
  await expect(page.locator("#exam-viewer-list .exam-viewer-day-group").first().locator("[data-view-grade-section]")).toHaveCount(4);

  await page.locator('[data-view-grade="grade9"]').click();
  await expect(page.locator("#exam-viewer-list")).toContainText("لجنة رقم 1");
  await expect(page.locator("#exam-viewer-list")).toContainText("9/1");
  await expect(page.locator("#exam-viewer-list")).not.toContainText("لجان صف العاشر");
  await expect(page.locator("#exam-viewer-list [data-view-grade-section='grade9']")).toHaveCount(8);

  await page.locator("#exam-viewer-list [data-view-committee]").first().click();
  await expect(page.locator("#exam-viewer-modal")).toBeVisible();
  await expect(page.locator("#exam-viewer-modal-committee")).toContainText("9/1");
  await expect(page.locator("#exam-viewer-modal-subject")).not.toBeEmpty();
  await expect(page.locator("#exam-viewer-modal-meta")).not.toBeEmpty();
  await expect(page.locator("#exam-viewer-modal-inv1")).not.toBeEmpty();
  await expect(page.locator("#exam-viewer-modal-inv2")).not.toBeEmpty();
  await page.locator("#exam-viewer-modal-close").click();

  await page.locator('[data-view-date="range"]').click();
  await page.locator("#exam-viewer-date-from").fill("2026-12-21");
  await page.locator("#exam-viewer-date-to").fill("2026-12-21");
  await page.locator("#exam-viewer-apply-range").click();
  await expect(page.locator("#exam-viewer-list .exam-viewer-day-group")).toHaveCount(1);
  await expect(page.locator("#exam-viewer-list .exam-viewer-day-title")).toContainText("الاثنين");
  await expect(page.locator("#exam-viewer-list")).toContainText("21/12/2026");
  await expect(page.locator("#exam-viewer-list")).toContainText("9/2");

  expect(calls.some((call) => call.action === "save_state")).toBe(false);
  expect(calls.filter((call) => call.action === "get_state")).toHaveLength(1);
});


test("committees viewer keeps scheduled committees and all grade columns visible before distribution", async ({ page }) => {
  const payload = buildPrintCenterPayload();
  payload.assignments = null;
  payload.distributionDirty = false;
  const calls = await openExam(page, {
    role: "admin",
    url: APP_URL + "?mode=viewer",
    payload
  });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect.poll(() => page.locator("#exam-viewer-list [data-view-committee]").count()).toBeGreaterThan(0);
  await expect(page.locator("#exam-viewer-list .exam-viewer-day-group").first().locator("[data-view-grade-section]")).toHaveCount(4);

  const summary = await page.evaluate(() => ({
    total: Number(document.getElementById("ev-sum-total")?.textContent || 0),
    grade9: Number(document.getElementById("ev-sum-g9")?.textContent || 0),
    grade10: Number(document.getElementById("ev-sum-g10")?.textContent || 0),
    grade11: Number(document.getElementById("ev-sum-g11")?.textContent || 0),
    grade12: Number(document.getElementById("ev-sum-g12")?.textContent || 0)
  }));
  expect(summary.total).toBeGreaterThan(0);
  expect(summary.grade9).toBeGreaterThan(0);
  expect(summary.grade10).toBeGreaterThan(0);
  expect(summary.grade11).toBeGreaterThan(0);
  expect(summary.grade12).toBe(0);
  await expect(page.locator("#exam-viewer-list .exam-viewer-observer-chip").first()).toContainText("لم يُعيّن بعد");

  await page.locator("#exam-viewer-list [data-view-committee]").first().click();
  await expect(page.locator("#exam-viewer-modal")).toBeVisible();
  await expect(page.locator("#exam-viewer-modal-inv1")).toContainText("لم يُعيّن بعد");
  await expect(page.locator("#exam-viewer-modal-inv2")).toContainText("لم يُعيّن بعد");

  expect(calls.some(call => call.action === "save_state")).toBe(false);
  expect(calls.filter(call => call.action === "get_state")).toHaveLength(1);
});

test("exam viewer search filters by subject and assigned monitor without changing data", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const payload = buildPrintCenterPayload();
  const calls = await openExam(page, {
    role: "admin",
    url: APP_URL + "?mode=viewer",
    payload
  });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#exam-viewer-search")).toBeVisible();
  const target = await page.evaluate(() => {
    const item = getExamViewerRecords().find(record =>
      record.subject && record.inv1 && record.inv1.name && record.inv2 && record.inv2.name
    );
    return item ? {
      uid: item.uid,
      subject: item.subject,
      monitor: item.inv1.name
    } : null;
  });
  expect(target).not.toBeNull();
  const targetCard = page.locator('[data-view-committee="' + target.uid + '"]');

  await page.locator("#exam-viewer-search").fill(target.subject);
  await expect(targetCard).toBeVisible();
  await expect(page.locator("#exam-viewer-list")).toContainText(target.subject);
  await expect(page.locator("#exam-viewer-search-clear")).toBeVisible();

  await page.locator("#exam-viewer-search").fill(target.monitor);
  await expect(targetCard).toBeVisible();
  const expectedMonitorMatches = await page.evaluate(monitor => {
    const needle = normalizeExamViewerSearchText(monitor);
    return getExamViewerRecords().filter(record => normalizeExamViewerSearchText([
      record.subject,
      record.inv1 && record.inv1.name,
      record.inv2 && record.inv2.name,
      record.committeeLabel,
      record.classLabel,
      record.committeeNum,
      record.grade
    ].filter(Boolean).join(" ")).includes(needle)).length;
  }, target.monitor);
  await expect(page.locator("#exam-viewer-list [data-view-committee]")).toHaveCount(expectedMonitorMatches);

  await page.locator("#exam-viewer-search-clear").click();
  await expect(page.locator("#exam-viewer-search")).toHaveValue("");
  await expect(page.locator("#exam-viewer-search-clear")).toBeHidden();
  await expect(page.locator("#exam-viewer-list [data-view-committee]").count()).resolves.toBeGreaterThan(1);

  expect(calls.some(call => call.action === "save_state")).toBe(false);
  expect(calls.filter(call => call.action === "get_state")).toHaveLength(1);
});


test("exam viewer countdown follows the official stage date and time and sounds once at the end", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-20T03:59:00.000Z") }); // 07:59 in Muscat
  await page.addInitScript(() => {
    window.__examAudioOscillators = 0;
    window.AudioContext = class {
      constructor() { this.currentTime = 0; this.destination = {}; }
      resume() { return Promise.resolve(); }
      createOscillator() {
        window.__examAudioOscillators += 1;
        return {
          type: "sine",
          frequency: { setValueAtTime() {} },
          connect() {},
          start() {},
          stop() {}
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {}
        };
      }
    };
  });
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 1, tone: "grade9" },
      { id: "grade10", label: "عاشر", sections: 1, committeeNumbers: [2], sortOrder: 2, tone: "grade10" },
      { id: "grade11", label: "حادي عشر", sections: 1, committeeNumbers: [3], sortOrder: 3, tone: "grade11" }
    ],
    examSchedule: [{
      id: "countdown-math-exam",
      stageId: "grade9",
      grade: "تاسع",
      day: "الأحد",
      date: "2026/12/20",
      start: "08:00",
      end: "09:30",
      startMin: 480,
      endMin: 570,
      hours: 1.5,
      subject: "الرياضيات"
    }],
    teachers: {
      omani: [{ id: "countdown-monitor-1", name: "مراقب أول", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] }],
      expat: [{ id: "countdown-monitor-2", name: "مراقب ثانٍ", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] }]
    },
    // The committee card remains visible with vacant seats; today's timer also comes from the official schedule.
    assignments: []
  };
  await openExam(page, { role: "admin", url: APP_URL + "?mode=viewer", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const timer = page.locator("#exam-viewer-list [data-countdown-timer]").first();
  await expect(timer).toBeVisible();
  await expect(page.locator("#exam-viewer-list [data-view-committee]")).toHaveCount(1);
  await expect(page.locator("#exam-viewer-list .exam-viewer-observer-chip").first()).toContainText("لم يُعيّن بعد");
  await expect(page.locator("#exam-viewer-empty")).toBeHidden();
  await expect(page.locator("#exam-viewer-list .exam-viewer-today-timers")).toBeVisible();
  await page.clock.setFixedTime(new Date("2026-12-20T03:59:00.000Z"));
  await page.evaluate(() => updateExamViewerTimers());
  await expect(timer.locator("[data-countdown-state]")).toHaveText("لم يبدأ بعد");
  await expect.poll(() => timer.locator("[data-countdown-ring]").evaluate(element => element.style.strokeDashoffset)).toBe("150.8");
  await expect.poll(() => timer.locator("[data-countdown-progress]").evaluate(element => element.style.width)).toBe("0%");
  await expect(timer.locator("[data-countdown-clock]")).toHaveCount(0);
  await page.locator("#exam-viewer-audio-toggle").click();
  await expect(page.locator("#exam-viewer-audio-toggle")).toHaveAttribute("aria-pressed", "true");

  await page.clock.setFixedTime(new Date("2026-12-20T04:00:00.000Z"));
  await page.evaluate(() => updateExamViewerTimers());
  await expect(timer).toHaveAttribute("data-timer-state", "running");
  await expect(timer.locator("[data-countdown-state]")).toHaveText("الاختبار جارٍ");
  await expect.poll(() => timer.locator("[data-countdown-ring]").evaluate(element => element.style.strokeDashoffset)).toBe("150.8");
  await expect.poll(() => timer.locator("[data-countdown-progress]").evaluate(element => element.style.width)).toBe("0%");
  await expect(timer.locator("[data-countdown-clock]")).toHaveCount(0);

  await page.clock.setFixedTime(new Date("2026-12-20T05:30:00.000Z"));
  await page.evaluate(() => updateExamViewerTimers());
  await expect(timer).toHaveAttribute("data-timer-state", "finished");
  await expect(timer.locator("[data-countdown-state]")).toHaveText("انتهى الاختبار");
  await expect.poll(() => timer.locator("[data-countdown-ring]").evaluate(element => element.style.strokeDashoffset)).toBe("0");
  await expect.poll(() => timer.locator("[data-countdown-progress]").evaluate(element => element.style.width)).toBe("100%");
  await expect(timer.locator("[data-countdown-clock]")).toHaveCount(0);
  expect(await page.evaluate(() => window.__examAudioOscillators)).toBe(3);
});

test("exam viewer today and tomorrow filters always use Asia/Muscat dates", async ({ page }) => {
  // 21:30 UTC on Dec 19 is already 01:30 on Dec 20 in Muscat.
  await page.clock.install({ time: new Date("2026-12-19T21:30:00.000Z") });
  await page.emulateMedia({ colorScheme: "dark" });
  await openExam(page, {
    role: "admin",
    url: APP_URL + "?mode=viewer",
    payload: buildPrintCenterPayload()
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await expect.poll(() => page.evaluate(() => examViewerTodayKey(0))).toBe("2026/12/20");
  await expect.poll(() => page.evaluate(() => examViewerTodayKey(1))).toBe("2026/12/21");

  await page.locator('[data-view-date="today"]').click();
  await expect(page.locator("#exam-viewer-list .exam-viewer-day-group")).toHaveCount(1);
  await expect(page.locator("#exam-viewer-list")).toContainText("20/12/2026");

  await page.locator('[data-view-date="tomorrow"]').click();
  await expect(page.locator("#exam-viewer-list .exam-viewer-day-group")).toHaveCount(1);
  await expect(page.locator("#exam-viewer-list")).toContainText("21/12/2026");
});


test("exam viewer adapts grade columns and keeps the mobile layout inside the viewport", async ({ page, browser }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openExam(page, { role: "admin", url: APP_URL + "?mode=viewer", payload: buildPrintCenterPayload() });
  await expect(page.locator("#exam-viewer-root")).toBeVisible({ timeout: 15000 });
  const output = path.join(__dirname, "..", "test-results", "exam-control-visual-check");
  fs.mkdirSync(output, { recursive: true });
  const columns = page.locator("#exam-viewer-list .exam-viewer-grade-columns").first();
  await expect(columns).toBeVisible();
  const desktopColumns = await columns.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length);
  expect(desktopColumns).toBe(4);
  const arabicIdentity = await page.evaluate(() => {
    const title = document.querySelector("#exam-viewer-root > header h1");
    const subtitle = document.querySelector("#exam-viewer-root > header p");
    const titleStyle = getComputedStyle(title);
    const fontStyle = getComputedStyle(document.body);
    return {
      title: title.textContent.trim(),
      subtitleCount: subtitle ? 1 : 0,
      titleVisible: titleStyle.display !== "none" && titleStyle.visibility === "visible" &&
        Number(titleStyle.opacity) > 0 && title.getBoundingClientRect().height > 0,
      fontFamily: fontStyle.fontFamily
    };
  });
  expect(arabicIdentity.title).toBe("الاختبارات النهائية");
  expect(arabicIdentity.subtitleCount).toBe(0);
  expect(arabicIdentity.titleVisible).toBe(true);
  expect(arabicIdentity.fontFamily).toContain("system-ui");
  expect(arabicIdentity.fontFamily).toContain("Noto Sans Arabic");
  const viewerCanvas = await page.locator("body").evaluate(element => getComputedStyle(element).backgroundImage);
  expect(viewerCanvas).toContain("rgb(234, 242, 255)");
  expect(viewerCanvas).toContain("rgb(241, 238, 255)");
  expect(viewerCanvas).toContain("rgb(235, 251, 246)");

  const viewerThemeToggle = await page.locator("#exam-viewer-theme-toggle").evaluate(element => ({
    label: element.textContent.trim(),
    color: getComputedStyle(element).color,
    background: getComputedStyle(element).backgroundColor
  }));
  expect(viewerThemeToggle.label).toBe("🌙");
  expect(viewerThemeToggle.color).toBe("rgb(51, 65, 85)");
  expect(viewerThemeToggle.background).toBe("rgb(255, 255, 255)");
  await expect(page.locator("#exam-viewer-root main h2")).toHaveCount(0);
  await expect(page.locator("#exam-viewer-root #cmd-live-timeline")).toBeVisible();
  await expect(page.locator("#exam-viewer-root #cmd-live-timeline")).toHaveText(/مسار الاختبارات اليومي/);
  await expect(page.locator("#exam-viewer-root #exam-viewer-period-controls h3")).toHaveText("فترة الاختبارات");
  await expect(page.locator("#exam-viewer-data-note")).toHaveCount(0);
  const viewerBranding = await page.evaluate(() => ({
    markBackground: getComputedStyle(document.getElementById("exam-viewer-school-mark")).backgroundImage,
    controlBackground: getComputedStyle(document.getElementById("exam-viewer-control-button")).backgroundImage
  }));
  expect(viewerBranding.markBackground).toContain("linear-gradient");
  expect(viewerBranding.controlBackground).toContain("linear-gradient");
  const stageCardAccents = await page.evaluate(() => Object.fromEntries(
    ["grade9", "grade10", "grade11"].map(id => {
      const card = document.querySelector('#exam-viewer-root .exam-viewer-card[data-grade-tone="' + id + '"]');
      const stripe = getComputedStyle(card.querySelector(".exam-viewer-card-accent"));
      const badge = getComputedStyle(card.querySelector(".exam-viewer-class-code"));
      return [id, {
        stripe: stripe.backgroundImage,
        badgeColor: badge.color,
        badgeBackground: badge.backgroundColor,
        badgeBorder: badge.borderColor
      }];
    })
  ));
  expect(stageCardAccents.grade9.stripe).toContain("rgb(13, 148, 136)");
  expect(stageCardAccents.grade10.stripe).toContain("rgb(37, 99, 235)");
  expect(stageCardAccents.grade11.stripe).toContain("rgb(124, 58, 237)");
  expect(stageCardAccents.grade9.badgeColor).toBe("rgb(13, 148, 136)");
  expect(stageCardAccents.grade10.badgeColor).toBe("rgb(37, 99, 235)");
  expect(stageCardAccents.grade11.badgeColor).toBe("rgb(124, 58, 237)");
  expect(stageCardAccents.grade9.badgeBackground).toBe("rgb(204, 251, 241)");
  expect(stageCardAccents.grade10.badgeBackground).toBe("rgb(219, 234, 254)");
  expect(stageCardAccents.grade11.badgeBackground).toBe("rgb(237, 233, 254)");
  const desktopWidth = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth
  }));
  expect(desktopWidth.document).toBeLessThanOrEqual(desktopWidth.viewport + 1);
  // Keep a viewport-only capture as the visual truth for sticky/full-page layouts.
  await page.screenshot({ path: path.join(output, "viewer-desktop-viewport.png"), animations: "disabled" });
  await page.screenshot({ path: path.join(output, "viewer-desktop.png"), fullPage: true, animations: "disabled" });

  await page.setViewportSize({ width: 768, height: 1024 });
  const tabletColumns = await columns.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length);
  expect(tabletColumns).toBe(2);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(100);
  const mobileLayout = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    gridColumns: getComputedStyle(document.querySelector("#exam-viewer-list .exam-viewer-grade-columns")).gridTemplateColumns.split(" ").length,
    filterColumns: getComputedStyle(document.querySelector("#exam-viewer-grade-filters")).gridTemplateColumns.split(" ").length,
    periodLayoutColumns: getComputedStyle(document.getElementById("exam-viewer-period-controls")).gridTemplateColumns.split(" ").length,
    dateFilterColumns: getComputedStyle(document.getElementById("exam-viewer-date-filters")).gridTemplateColumns.split(" ").length,
    dateFiltersWidth: document.getElementById("exam-viewer-date-filters").getBoundingClientRect().width,
    periodControlsWidth: document.getElementById("exam-viewer-period-controls").getBoundingClientRect().width
  }));
  expect(mobileLayout.gridColumns).toBe(1);
  expect(mobileLayout.periodLayoutColumns).toBe(1);
  expect(mobileLayout.dateFilterColumns).toBe(2);
  expect(mobileLayout.dateFiltersWidth).toBeGreaterThan(0);
  expect(mobileLayout.periodControlsWidth).toBeGreaterThanOrEqual(mobileLayout.dateFiltersWidth);
  expect(mobileLayout.documentWidth).toBeLessThanOrEqual(mobileLayout.viewportWidth + 1);
  expect(mobileLayout.filterColumns).toBe(2);
  await page.screenshot({ path: path.join(output, "viewer-mobile-viewport.png"), animations: "disabled" });
  await page.screenshot({ path: path.join(output, "viewer-mobile.png"), fullPage: true, animations: "disabled" });

  // Use a separate browser context: a new tab shares localStorage with the
  // read-only viewer and can inherit its test fixture state during concurrent boot.
  // The administrator home must boot from an isolated, deterministic storage state.
  const homeContext = await browser.newContext();
  const homePage = await homeContext.newPage();
  await homePage.emulateMedia({ colorScheme: "light" });
  await homePage.setViewportSize({ width: 1440, height: 1000 });
  await openExam(homePage, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(homePage.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(homePage.locator("#tab-home")).toBeVisible({ timeout: 15000 });

  // Verify all four grade actions are rendered before capturing mobile evidence;
  // a visible panel alone can hide an unfinished render.
  const stageCards = homePage.locator("#tab-home button.stage-card[data-open-stage]");
  await expect(stageCards).toHaveCount(4);
  for (let index = 0; index < 4; index += 1) {
    const card = stageCards.nth(index);
    await expect(card).toBeVisible();
    await expect(card.locator("h3")).toBeVisible();
    await expect(card.locator("h3")).not.toBeEmpty();
    await expect(card.locator("p")).toBeVisible();
    await expect(card.locator("p")).not.toBeEmpty();
    await expect(card).toContainText(index === 3 ? "فتح وإدارة لجان الثاني عشر" : "فتح وإدارة اللجان");
    await expect(card.locator("span").first()).toHaveText(String(index + 9));

    const lightTheme = await homePage.locator("body").evaluate(element => element.classList.contains("theme-light"));
    const lightGradeColors = ["rgb(13, 148, 136)", "rgb(37, 99, 235)", "rgb(124, 58, 237)", "rgb(29, 78, 216)"];
    const expectedHeadingColor = lightTheme ? lightGradeColors[index] : "rgb(248, 250, 252)";
    await expect.poll(
      () => card.locator("h3").evaluate(element => getComputedStyle(element).color),
      { timeout: 3000 }
    ).toBe(expectedHeadingColor);
    const visualState = await card.evaluate((element) => {
      const heading = element.querySelector("h3");
      const description = element.querySelector("p");
      const icon = element.querySelector(":scope > div:first-child > div:first-child > span:first-child");
      const headingStyle = getComputedStyle(heading);
      const descriptionStyle = getComputedStyle(description);
      const iconRect = icon.getBoundingClientRect();
      return {
        title: heading.textContent.trim(),
        description: description.textContent.trim(),
        cardOpacity: getComputedStyle(element).opacity,
        headingColor: headingStyle.color,
        headingOpacity: headingStyle.opacity,
        headingDisplay: headingStyle.display,
        descriptionOpacity: descriptionStyle.opacity,
        descriptionDisplay: descriptionStyle.display,
        iconWidth: iconRect.width,
        iconHeight: iconRect.height
      };
    });
    expect(visualState.cardOpacity).toBe("1");
    expect(visualState.headingOpacity).toBe("1");
    expect(visualState.descriptionOpacity).toBe("1");
    expect(visualState.headingDisplay).not.toBe("none");
    expect(visualState.descriptionDisplay).not.toBe("none");
    expect(visualState.headingColor).toBe(expectedHeadingColor);
    expect(visualState.iconWidth).toBeGreaterThanOrEqual(38);
    expect(visualState.iconHeight).toBeGreaterThanOrEqual(38);
  }

  const stageIcon = homePage.locator("#tab-home .stage-card > div:first-child > div:first-child > span:first-child").first();
  const desktopIconWidth = await stageIcon.evaluate((element) => parseFloat(getComputedStyle(element).width));
  const desktopStageColumns = await homePage.locator("#tab-home button[data-open-stage]").first().evaluate((element) => getComputedStyle(element.parentElement).gridTemplateColumns.split(" ").length);
  expect(desktopIconWidth).toBeGreaterThanOrEqual(54);
  expect(desktopStageColumns).toBe(4);

  await homePage.setViewportSize({ width: 390, height: 844 });
  const mobileIconWidth = await stageIcon.evaluate((element) => parseFloat(getComputedStyle(element).width));
  expect(mobileIconWidth).toBeLessThan(desktopIconWidth);
  expect(mobileIconWidth).toBeLessThanOrEqual(44);
  await homePage.screenshot({ path: path.join(output, "manager-home-mobile.png"), fullPage: true, animations: "disabled" });
  await homePage.close();
  await homeContext.close();
});


function buildPrintCenterPayload() {
  const teachers = Array.from({ length: 112 }, (_, index) => ({
    id: `print-teacher-${index + 1}`,
    name: index === 0 ? "المعلم الأول للاختبار"
      : index === 1 ? "المعلم الثاني للاختبار"
      : `معلم اختبار ${index + 1}`,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  const dates = {
    g9: ["2026/12/20", "2026/12/21", "2026/12/22", "2026/12/23", "2026/12/24", "2026/12/27", "2026/12/28", "2026/12/29"],
    g10: ["2026/12/20", "2026/12/21", "2026/12/22", "2026/12/23", "2026/12/24", "2026/12/27", "2026/12/28", "2026/12/29"],
    g11: ["2026/12/20", "2026/12/21", "2026/12/21", "2026/12/22", "2026/12/22", "2026/12/23", "2026/12/24", "2026/12/27", "2026/12/27", "2026/12/28", "2026/12/28", "2026/12/29", "2026/12/30"]
  };
  const committeeRecords = [];
  dates.g9.forEach((date, examIndex) => {
    for (let number = 1; number <= 6; number++) committeeRecords.push({ uid: `g9_${examIndex + 1}_c${number}`, date });
  });
  dates.g10.forEach((date, examIndex) => {
    for (let number = 7; number <= 14; number++) committeeRecords.push({ uid: `g10_${examIndex + 1}_c${number}`, date });
  });
  dates.g11.forEach((date, examIndex) => {
    const numbers = examIndex === 0 ? [15] : examIndex === 1 ? [15] : examIndex === 2 ? [16] : [15, 16, 17, 18, 19, 20, 21];
    numbers.forEach(number => committeeRecords.push({ uid: `g11_${examIndex + 1}_c${number}`, date }));
  });
  const activeDates = [...new Set(committeeRecords.map(record => record.date))].sort();
  const assignments = committeeRecords.map(record => {
    const dayIndex = activeDates.indexOf(record.date);
    const sameDay = committeeRecords.filter(item => item.date === record.date);
    const committeeIndex = sameDay.findIndex(item => item.uid === record.uid);
    const pairIndex = (dayIndex * 28 + committeeIndex) % 56;
    return {
      uid: record.uid,
      inv1Id: teachers[pairIndex * 2].id,
      inv2Id: teachers[pairIndex * 2 + 1].id
    };
  });
  return {
    ...EMPTY_EXAM_PAYLOAD,
    g11Selection: { g11_1: [15], g11_2: [15], g11_3: [16] },
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: false,
    distributionVersion: 18,
    lastDistributedAt: "2026-12-10T06:30:00.000Z",
    assignments
  };
}

function buildAllocationPolicyPayload() {
  const teachers = Array.from({ length: 112 }, (_, index) => ({
    id: `allocation-teacher-${index + 1}`,
    name: `معلم توزيع ${index + 1}`,
    // The first two records deliberately have unconfirmed nationality/classification.
    // They remain in the fairness denominator but must not masquerade as the opposite category.
    nat: index < 2 ? "غير محدد" : (index % 2 === 0 ? "عماني" : "وافد"),
    nationalityNeedsReview: index < 2,
    classificationNeedsReview: index < 2,
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  const dates = {
    g9: ["2026/12/20", "2026/12/21", "2026/12/22", "2026/12/23", "2026/12/24", "2026/12/27", "2026/12/28", "2026/12/29"],
    g10: ["2026/12/20", "2026/12/21", "2026/12/22", "2026/12/23", "2026/12/24", "2026/12/27", "2026/12/28", "2026/12/29"],
    g11: ["2026/12/20", "2026/12/21", "2026/12/21", "2026/12/22", "2026/12/22", "2026/12/23", "2026/12/24", "2026/12/27", "2026/12/27", "2026/12/28", "2026/12/28", "2026/12/29", "2026/12/30"]
  };
  const g11Selection = Object.fromEntries(Array.from({ length: 13 }, (_, index) => [`g11_${index + 1}`, [15, 16, 17, 18, 19, 20, 21]]));
  const dateByUid = new Map();
  dates.g9.forEach((date, examIndex) => {
    for (let number = 1; number <= 6; number++) dateByUid.set(`g9_${examIndex + 1}_c${number}`, date);
  });
  dates.g10.forEach((date, examIndex) => {
    for (let number = 7; number <= 14; number++) dateByUid.set(`g10_${examIndex + 1}_c${number}`, date);
  });
  dates.g11.forEach((date, examIndex) => {
    for (let number = 15; number <= 21; number++) dateByUid.set(`g11_${examIndex + 1}_c${number}`, date);
  });
  return {
    payload: {
      ...EMPTY_EXAM_PAYLOAD,
      g11Selection,
      teachers: {
        omani: teachers.filter(teacher => teacher.nat === "عماني"),
        // Preserve unconfirmed entries in the stored roster rather than dropping them.
        expat: teachers.filter(teacher => teacher.nat !== "عماني")
      },
      distributionDirty: true,
      assignments: null
    },
    dateByUid,
    nationalityById: new Map(teachers.map(teacher => [teacher.id, teacher.nat]))
  };
}


test("Print Center date modes, comprehensive daily PDF, monitor lists and WhatsApp use assigned data only", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-20T04:00:00.000Z") });
  const calls = await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const savesBeforePrint = calls.filter(call => call.action === "save_state").length;
  await page.evaluate(() => {
    window.print = () => { window.__printCount = (window.__printCount || 0) + 1; };
    window.open = url => { window.__openedWhatsAppUrl = String(url); return null; };
  });

  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator('[data-print-date-mode="today"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#print-center-range")).toBeHidden();

  // Today: the monitor output is detailed by class, exam, committee and both assigned teachers.
  await page.locator('[data-print-action="monitors"]').click();
  await expect(page.locator("#print-area")).toContainText("المراقبون ليوم الأحد");
  await expect(page.locator("#print-area")).toContainText("9/1");
  await expect(page.locator("#print-area")).toContainText("لجنة رقم 1");
  await expect(page.locator("#print-area")).toContainText("المعلم الأول للاختبار");
  await expect(page.locator("#print-area")).toContainText("المعلم الثاني للاختبار");

  // Tomorrow: the monitor list contains names only, never committee or class details.
  await page.locator("#btn-print-menu").click();
  await page.locator('[data-print-date-mode="tomorrow"]').click();
  await expect(page.locator('[data-print-date-mode="tomorrow"]')).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-print-action="monitors"]').click();
  await expect(page.locator("#print-area")).toContainText("المراقبون ليوم الاثنين");
  // The expanded synthetic roster intentionally distributes the next day's names
  // across the pool; assert the actual assigned names rather than the first two roster entries.
  await expect(page.locator("#print-area")).toContainText("معلم اختبار 57");
  await expect(page.locator("#print-area")).toContainText("معلم اختبار 86");
  await expect(page.locator("#print-area")).not.toContainText("لجنة رقم");
  await expect(page.locator("#print-area")).not.toContainText("9/1");

  // The report module owns the pure WhatsApp text formatter; the page owns access checks and share action.
  await expect.poll(() => page.evaluate(() => typeof buildMonitorWhatsAppMessage)).toBe("function");
  // WhatsApp shares the same selected day and only unique assigned monitor names.
  await page.locator("#btn-print-menu").click();
  await page.locator('[data-print-date-mode="tomorrow"]').click();
  await page.locator('[data-print-action="whatsapp"]').click();
  const waUrl = await page.evaluate(() => window.__openedWhatsAppUrl);
  expect(waUrl).toContain("https://wa.me/?text=");
  const message = decodeURIComponent(waUrl.split("?text=")[1]);
  expect(message).toContain("المراقبون ليوم الاثنين");
  expect(message).toContain("معلم اختبار 57");
  expect(message).not.toContain("لجنة رقم");

  // The duplicate signing-only action is removed; the comprehensive sheet is the sole daily PDF.
  await expect(page.locator('[data-print-action="daily-signature"]')).toHaveCount(0);
  await expect(page.locator('[data-print-action="daily-comprehensive"]')).toHaveCount(1);
  await page.locator('[data-print-date-mode="range"]').click();
  await expect(page.locator("#print-center-range")).toBeVisible();
  await page.locator("#print-center-date-from").fill("2026-12-20");
  await page.locator("#print-center-date-to").fill("2026-12-21");

  // The comprehensive sheet keeps the scheduled grade sections distinct and includes both dates.
  // The Print Center remains open after WhatsApp sharing, so reuse the selected range.
  await page.locator('[data-print-action="daily-comprehensive"]').click();
  const comprehensiveHtml = await page.locator("#print-area").innerHTML();
  const comprehensiveText = await page.locator("#print-area").innerText();
  expect(comprehensiveText).toContain("الكشف اليومي الشامل للمراقبة");
  expect(comprehensiveText).toContain("لجان الصف التاسع");
  expect(comprehensiveText).toContain("لجان الصف العاشر");
  expect(comprehensiveText).toContain("لجان الصف الحادي عشر");
  expect(comprehensiveText).toContain("9/1");
  expect(comprehensiveText).toContain("10/1");
  expect(comprehensiveText).toContain("11/1");
  expect((comprehensiveHtml.match(/daily-grade-divider/g) || []).length).toBeGreaterThanOrEqual(6);
  expect(comprehensiveHtml).toContain("daily-signature-cell");

  // No-exam and invalid-range errors must stay visible above the open Print Center.
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await page.locator('[data-print-date-mode="range"]').click();
  await page.locator("#print-center-date-from").fill("2026-12-25");
  await page.locator("#print-center-date-to").fill("2026-12-25");
  await page.locator('[data-print-action="daily-comprehensive"]').click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator("#toast-container")).toContainText("لا توجد لجان أو تكليفات في التاريخ المحدد.");
  await expect(page.locator("#toast-container > div").last()).toBeVisible();
  const layerOrder = await page.evaluate(() => ({
    toast: Number(getComputedStyle(document.querySelector("#toast-container")).zIndex),
    dialog: Number(getComputedStyle(document.querySelector("#modal-print-center")).zIndex)
  }));
  expect(layerOrder.toast).toBeGreaterThan(layerOrder.dialog);

  await page.locator("#print-center-date-from").fill("2026-12-23");
  await page.locator("#print-center-date-to").fill("2026-12-22");
  await page.locator('[data-print-action="daily-comprehensive"]').click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator("#toast-container")).toContainText("حدد اليوم أو غداً أو فترة زمنية صحيحة.");

  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforePrint);
});



test("general synchronized PDF reports export all teachers and only grades 9–11 from one fresh snapshot", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const before = await page.evaluate(() => JSON.stringify({
    schedule: state.examSchedule,
    stages: state.examStages,
    assignments: state.assignments,
    teachers: state.teachers
  }));
  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await page.evaluate(() => {
    window.__generalReportPrints = 0;
    window.print = () => { window.__generalReportPrints += 1; };
  });

  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator("#exam-general-reports-export")).toBeVisible();
  await expect(page.locator('[data-print-mode="grade12"]')).toBeVisible();
  await expect(page.locator("[data-exam-general-export='monitors']")).toBeVisible();
  await expect(page.locator("[data-exam-general-export='committees']")).toBeVisible();

  const model = await page.evaluate(() => {
    const snapshot = ExamGeneralReports.buildReportModel(state, getActiveCommittees(), {
      dates: ExamConfig.EXAM_DATES_ORDER,
      labels: ExamConfig.EXAM_DATES_LABELS
    });
    return {
      teacherCount: snapshot.teachers.length,
      committeeCount: snapshot.committees.length,
      grades: [...new Set(snapshot.committees.map(item => item.stageId))].sort(),
      dateCount: snapshot.days.length,
      grade12ScheduleCount: snapshot.allCommittees.filter(item => item.stageId === "grade12").length
    };
  });
  expect(model.teacherCount).toBe(112);
  expect(model.committeeCount).toBeGreaterThan(0);
  expect(model.grades).toEqual(["grade10", "grade11", "grade9"]);
  expect(model.dateCount).toBe(9);

  // Report 1: 112 real directory entries, ten per page, no Grade 12 workload.
  await page.locator("[data-exam-general-export='monitors']").click();
  await expect.poll(() => page.evaluate(() => window.__generalReportPrints)).toBe(1);
  const monitorReport = await page.evaluate(() => ({
    pages: document.querySelectorAll("#print-area .gmr-page").length,
    text: document.getElementById("print-area").textContent,
    style: document.getElementById("exam-general-pdf-style")?.textContent || "",
    title: document.title
  }));
  expect(monitorReport.pages).toBe(12);
  expect(monitorReport.title).toContain("التقرير العام للمراقبين");
  expect(monitorReport.text).toContain("مدرسة أبو دجانة الأنصاري");
  expect(monitorReport.text).toContain("الأحد 20/12");
  expect(monitorReport.text).toContain("الأربعاء 30/12");
  expect(monitorReport.text).not.toContain("ثاني عشر");
  expect(monitorReport.style).toContain("@page{size:A4 landscape;margin:3mm 3mm 8mm;");
  expect(monitorReport.style).toContain("18px 86px repeat(9");

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("#exam-general-pdf-style")).toHaveCount(0);
  await expect(page.locator("#print-area .gmr-page")).toHaveCount(0);

  // Report 2: exactly one matrix page for each requested stage, built from the same assignments.
  await page.locator("[data-exam-general-export='committees']").click();
  await expect.poll(() => page.evaluate(() => window.__generalReportPrints)).toBe(2);
  const committeeReport = await page.evaluate(() => ({
    pages: document.querySelectorAll("#print-area .cc-page").length,
    text: document.getElementById("print-area").textContent,
    style: document.getElementById("exam-general-pdf-style")?.textContent || "",
    pageStyles: [...document.querySelectorAll("#print-area .cc-page")].map(page => page.getAttribute("style") || ""),
    title: document.title
  }));
  expect(committeeReport.pages).toBe(3);
  expect(committeeReport.title).toContain("التقرير العام للجان");
  expect(committeeReport.text).toContain("الصف التاسع");
  expect(committeeReport.text).toContain("الصف العاشر");
  expect(committeeReport.text).toContain("الصف الحادي عشر");
  expect(committeeReport.text).toContain("9/1");
  expect(committeeReport.text).toContain("10/1");
  expect(committeeReport.text).toContain("11/1");
  expect(committeeReport.text).not.toContain("ثاني عشر");
  expect(committeeReport.style).toContain("50px repeat(9");
  expect(committeeReport.pageStyles).toHaveLength(3);
  expect(committeeReport.pageStyles[0]).toContain("--committee-row-height:20mm");
  expect(committeeReport.pageStyles[1]).toContain("--committee-row-height:17mm");
  expect(committeeReport.pageStyles[2]).toContain("--committee-row-height:18mm");

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator("#exam-general-pdf-style")).toHaveCount(0);
  const after = await page.evaluate(() => JSON.stringify({
    schedule: state.examSchedule,
    stages: state.examStages,
    assignments: state.assignments,
    teachers: state.teachers
  }));
  expect(after).toBe(before);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBefore);
});

test("Grade 12 paid-monitoring print mode renders a separate Grade 12-only sheet", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-20T04:00:00.000Z") });
  await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const output = await page.evaluate(() => {
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const firstTeacher = roster[110];
    const secondTeacher = roster[111];
    state.standbyPlan.byPeriod["2026/12/20|grade12-test"] = {
      date: "2026/12/20", label: "الفترة الثانية", stageIds: ["ثاني عشر"], required: 1, startMin: 600,
      teachers: [{ id: roster[10].id, name: "احتياط ثاني عشر خاص" }]
    };
    state.standbyPlan.byPeriod["2026/12/20|shared-test"] = {
      date: "2026/12/20", label: "الفترة الثالثة", stageIds: ["تاسع", "ثاني عشر"], required: 2, startMin: 720,
      teachers: [{ id: roster[11].id, name: "احتياط فترة مشتركة" }]
    };
    const grade12Row = {
      uid: "paid-grade12-print-fixture",
      stageId: "grade12",
      grade: "ثاني عشر",
      committeeNum: 22,
      date: "2026/12/20",
      day: "الأحد",
      subject: "اللغة الإنجليزية",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      inv1: firstTeacher,
      inv2: secondTeacher
    };
    window.__grade12PrintRowForEmptyStandbyTest = grade12Row;
    renderPrintArea([grade12Row], state.teacherStats || [], 2, "grade12");
    return document.getElementById("print-area").textContent;
  });

  expect(output).toContain("كشف مراقبة اختبارات الصف الثاني عشر");
  expect(output).toContain("اللغة الإنجليزية");
  expect(output).toContain("احتياط الصف الثاني عشر حسب الفترة");
  expect(output).toContain("احتياط ثاني عشر خاص");
  expect(output).toContain("توجد فترة احتياط مشتركة");
  expect(output).not.toContain("احتياط فترة مشتركة");
  expect(output).not.toContain("الصف التاسع");
  expect(output).not.toContain("الصف العاشر");
  expect(output).not.toContain("الصف الحادي عشر");

  const noStandbyOutput = await page.evaluate(() => {
    state.standbyPlan.byPeriod = {};
    renderPrintArea([window.__grade12PrintRowForEmptyStandbyTest], state.teacherStats || [], 2, "grade12");
    return document.getElementById("print-area").textContent;
  });
  expect(noStandbyOutput).toContain("لا توجد فترات احتياط مستقلة مسجلة للصف الثاني عشر خلال الفترة المحددة.");
  expect(noStandbyOutput).not.toContain("احتياط الصف الثاني عشر حسب الفترة");
});

test("Grade 12 starts unconfigured and can be set up through the shared schedule manager", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: EMPTY_EXAM_PAYLOAD });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await page.locator("#nav-exam-schedule").click();
  await expect(page.locator("#tab-schedule")).toBeVisible();
  await expect(page.locator("#schedule-stage-list [data-schedule-stage]")).toHaveCount(4);
  const grade12Button = page.locator('#schedule-stage-list [data-schedule-stage="grade12"]');
  const grade12Card = grade12Button.locator("xpath=..");
  await expect(grade12Button).toContainText("الصف الثاني عشر");
  await expect(grade12Button).toContainText("0 شعب");
  await expect(grade12Card.locator('[data-stage-sections="grade12"]')).toHaveValue("0");
  await expect(grade12Card.locator('[data-stage-label="grade12"]')).toHaveAttribute("readonly", "");

  await grade12Button.click();
  await expect(page.locator("#schedule-selected-stage-title")).toContainText("الصف الثاني عشر");
  await expect(page.locator("#schedule-exam-rows .schedule-exam-row")).toHaveCount(0);

  await page.locator('[data-stage-sections="grade12"]').fill("2");
  await page.locator('[data-update-stage="grade12"]').click();
  await expect(page.locator('#schedule-stage-list [data-schedule-stage="grade12"]')).toContainText("2 شعب");
  await expect(page.locator('[data-stage-sections="grade12"]')).toHaveValue("2");

  await page.locator("#btn-schedule-add-exam").click();
  const manualEntry = page.locator("#schedule-grade12-manual-entry");
  await expect(manualEntry).toBeVisible();
  await expect(manualEntry.locator("#grade12-new-exam-date")).toHaveValue("");
  await expect(manualEntry.locator("#grade12-new-exam-start")).toHaveValue("");
  await expect(manualEntry.locator("#grade12-new-exam-end")).toHaveValue("");
  await manualEntry.locator("#grade12-new-exam-subject").fill("الأحياء — اختبار الصف الثاني عشر");
  await manualEntry.locator("#grade12-new-exam-start").fill("10:00");
  await manualEntry.locator("#grade12-new-exam-end").fill("08:00");
  await manualEntry.locator("#grade12-new-exam-period").selectOption("1");
  await manualEntry.locator("#btn-confirm-grade12-manual-entry").click();
  await expect(page.locator("#schedule-exam-rows .schedule-exam-row")).toHaveCount(0);
  await expect(manualEntry.locator("#schedule-grade12-manual-status")).toContainText("أكمل المادة والتاريخ");
  await manualEntry.locator("#grade12-new-exam-date").fill("2027-01-06");
  await manualEntry.locator("#btn-confirm-grade12-manual-entry").click();
  await expect(page.locator("#schedule-exam-rows .schedule-exam-row")).toHaveCount(0);
  await manualEntry.locator("#grade12-new-exam-start").fill("08:00");
  await manualEntry.locator("#grade12-new-exam-end").fill("10:00");
  await manualEntry.locator("#btn-confirm-grade12-manual-entry").click();
  await expect(page.locator("#schedule-exam-rows .schedule-exam-row")).toHaveCount(1);
  const grade12Exam = page.locator("#schedule-exam-rows .schedule-exam-row").first();
  await expect(grade12Exam.locator("[data-stage-all-classes]")).toBeChecked();
  await expect(grade12Exam.locator('[data-field="subject"]')).toHaveValue("الأحياء — اختبار الصف الثاني عشر");
  await expect(grade12Exam.locator('[data-field="date"]')).toHaveValue("2027-01-06");
  await expect(grade12Exam.locator('[data-field="start"]')).toHaveValue("08:00");
  await expect(grade12Exam.locator('[data-field="end"]')).toHaveValue("10:00");
  await expect(grade12Exam.locator('[data-field="periodId"]')).toHaveValue("1");
  await page.locator("#btn-schedule-save").click();

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.examStages?.some(stage =>
      stage.id === "grade12" && stage.sections === 2 &&
      JSON.stringify(stage.committeeNumbers) === JSON.stringify([22, 23])
    ) &&
    call.payload.examSchedule?.some(exam =>
      exam.stageId === "grade12" && exam.grade === "ثاني عشر" &&
      exam.subject === "الأحياء — اختبار الصف الثاني عشر" && exam.date === "2027/01/06" &&
      exam.start === "08:00" && exam.end === "10:00" && exam.periodId === "1"
    )
  ), { timeout: 15000 }).toBe(true);

  const grade12State = await page.evaluate(() => {
    const committees = getActiveCommittees().filter(item => item.grade === "ثاني عشر");
    return {
      committees: committees.map(item => ({
        uid: item.uid,
        classLabel: item.classLabel,
        displayCode: examClassCode(item.grade, item.committeeNum)
      })),
      teachers: state.teachers.omani.length + state.teachers.expat.length,
      gradeIds: state.examStages.map(stage => stage.id)
    };
  });
  expect(grade12State.committees).toEqual([
    { uid: "manual_30_c22", classLabel: "ثاني عشر 1", displayCode: "12/1" },
    { uid: "manual_30_c23", classLabel: "ثاني عشر 2", displayCode: "12/2" }
  ]);
  expect(grade12State.teachers).toBe(0);
  expect(grade12State.gradeIds).toEqual(["grade9", "grade10", "grade11", "grade12"]);
  expect(calls.filter(call => call.action === "get_state")).toHaveLength(1);

  // Verify the Grade 12 stage uses the same live stage-card renderer and
  // opens its actual committee actions, not just a settings-only placeholder.
  await page.locator('[data-tab="home"]').click();
  await page.locator('#tab-home [data-open-stage="grade12"]').click();
  await expect(page.locator("#tab-stage")).toBeVisible();
  await expect(page.locator("#stage-title")).toContainText("الثاني عشر");
  await expect(page.locator("#stage-subtitle")).toContainText("2 شعب");
  await expect(page.locator("#stage-exams-grid")).toContainText("الأحياء — اختبار الصف الثاني عشر");
  await expect(page.locator('#stage-exams-grid [data-open-committee="manual_30_c22"]')).toContainText("ثاني عشر 1");
  await expect(page.locator('#stage-exams-grid [data-open-committee="manual_30_c23"]')).toContainText("ثاني عشر 2");

  const printEvidence = await page.evaluate(() => ({
    label: dailyPrintGradeLabel("ثاني عشر"),
    html: buildComprehensiveDailyPrintSection("2027/01/06", getActiveCommittees(), true)
  }));
  expect(printEvidence.label).toBe("الصف الثاني عشر");
  expect(printEvidence.html).toContain("لجان الصف الثاني عشر");
  expect(printEvidence.html).toContain("12/1");
  expect(printEvidence.html).toContain("12/2");

  const saved = calls.filter(call => call.action === "save_state").at(-1).payload;
  expect(saved.examSchedule).toHaveLength(30);
  expect(saved.examSchedule.filter(exam => exam.stageId === "grade12")).toHaveLength(1);
  expect(saved.examSchedule.filter(exam => exam.stageId === "grade9")).toHaveLength(8);
  expect(saved.examSchedule.filter(exam => exam.stageId === "grade10")).toHaveLength(8);
  expect(saved.examSchedule.filter(exam => exam.stageId === "grade11")).toHaveLength(13);
});

test("schedule manager shows all four exam grades and saves a new exam without dropping other grades", async ({ page }) => {
  const calls = await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#nav-exam-schedule")).toBeVisible();
  await page.locator("#nav-exam-schedule").click();
  await expect(page.locator("#tab-schedule")).toBeVisible();
  await expect(page.locator("#schedule-stage-list [data-schedule-stage]")).toHaveCount(4);
  await expect(page.locator("#schedule-stage-list")).toContainText("الصف التاسع");
  await expect(page.locator("#schedule-stage-list")).toContainText("الصف العاشر");
  await expect(page.locator("#schedule-stage-list")).toContainText("الصف الحادي عشر");
  await expect(page.locator("#schedule-stage-list")).toContainText("الصف الثاني عشر");
  await expect(page.locator("#btn-schedule-add-stage")).toBeHidden();

  await page.locator('#schedule-stage-list [data-schedule-stage="grade9"]').click();
  await expect(page.locator("#schedule-exam-rows .schedule-exam-row")).toHaveCount(8);
  await page.locator("#btn-schedule-add-exam").click();
  await expect(page.locator("#schedule-exam-rows .schedule-exam-row")).toHaveCount(9);

  const newRow = page.locator("#schedule-exam-rows .schedule-exam-row").last();
  await newRow.locator('[data-field="subject"]').fill("اللغة العربية — اختبار إضافي");
  await newRow.locator('[data-field="date"]').fill("2027-01-05");
  await newRow.locator('[data-field="start"]').fill("08:00");
  await newRow.locator('[data-field="end"]').fill("10:00");
  await newRow.locator('[data-field="periodId"]').selectOption("1");
  await page.locator("#btn-schedule-save").click();

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.examSchedule) &&
    call.payload.examSchedule.length === 30 &&
    call.payload.examSchedule.some(exam => exam.grade === "تاسع" && exam.subject === "اللغة العربية — اختبار إضافي" && exam.date === "2027/01/05") &&
    call.payload.examSchedule.some(exam => exam.id === "g10_1") &&
    call.payload.examSchedule.some(exam => exam.id === "g11_13")
  ), { timeout: 15000 }).toBe(true);
});


test("core default factories preserve Grade 11 setup and sample teacher records without mutating state", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const before = JSON.stringify({
      g11Selection: state.g11Selection,
      g11CommitteeSubjects: state.g11CommitteeSubjects,
      teachers: state.teachers
    });
    const selection = defaultG11Selection();
    const subjects = defaultG11CommitteeSubjects();
    const subjectKeyCases = {
      empty: getG11SubjectKeys('   '),
      geography: getG11SubjectKeys('الجغرافيا الاقتصادية'),
      civilization: getG11SubjectKeys('الحضارة الإسلامية'),
      history: getG11SubjectKeys('التاريخ'),
      lifeSkills: getG11SubjectKeys('المهارات الحياتية'),
      unknown: getG11SubjectKeys('مادة تجريبية')
    };
    const sample = makeSampleTeachers(3, 2);
    const sourceTeacher = {
      id: "teacher-17",
      name: "المعلم السابع عشر",
      nat: "عماني",
      subject: "الرياضيات",
      nationalityNeedsReview: false,
      classificationNeedsReview: true,
      directoryGroup: "math",
      directoryGroupLabel: "معلمو الرياضيات",
      excludedDates: ["2026/12/20"],
      internalNote: "must not be copied"
    };
    const assignmentRecord = toTeacherAssignmentRecord(sourceTeacher);
    const normalizedSettings = normalizeG11ClassSettings({
      exam_g11: {
        "15": {
          status: "groups",
          subject: "s".repeat(130),
          groups: [
            { id: "i".repeat(90), name: "n".repeat(90), subject: "q".repeat(130), room: "r".repeat(90) },
            null
          ]
        },
        "16": { status: "single", subject: "رياضيات", groups: "not-an-array" },
        "17": { status: "invalid", subject: "ignored" },
        "18": null
      },
      malformed: "ignored"
    });
    const expectedSubjects = {};
    ExamConfig.EXAMS_G11.forEach(exam => {
      if (!exam.trackOptions || !exam.trackOptions.length) return;
      expectedSubjects[exam.id] = {};
      ExamConfig.G11_COMMITTEES.forEach(num => {
        expectedSubjects[exam.id][num] = exam.trackOptions[0];
      });
    });
    return {
      selection,
      subjectKeyCases,
      expectedSelection: Object.fromEntries(ExamConfig.EXAMS_G11.map(exam =>
        [exam.id, ExamConfig.G11_COMMITTEES.slice()])),
      subjects,
      expectedSubjects,
      omani: sample.omani,
      expat: sample.expat,
      assignmentRecord,
      sourceTeacherUnchanged: sourceTeacher.internalNote === "must not be copied" && sourceTeacher.excludedDates.length === 1,
      normalizedSettings,
      invalidSettings: normalizeG11ClassSettings(null),
      arraySettings: normalizeG11ClassSettings([]),
      unchanged: before === JSON.stringify({
        g11Selection: state.g11Selection,
        g11CommitteeSubjects: state.g11CommitteeSubjects,
        teachers: state.teachers
      })
    };
  });
  expect(result.selection).toEqual(result.expectedSelection);
  expect(result.subjects).toEqual(result.expectedSubjects);
  expect(result.subjectKeyCases).toEqual({
    empty: [],
    geography: ['الجغرافيا الاقتصادية'],
    civilization: ['الحضارة الإسلامية'],
    history: ['التاريخ'],
    lifeSkills: ['المهارات الحياتية'],
    unknown: ['مادة تجريبية']
  });
  expect(result.omani.map(teacher => teacher.id)).toEqual(["om_1", "om_2", "om_3"]);
  expect(result.expat.map(teacher => teacher.id)).toEqual(["ex_1", "ex_2"]);
  expect(result.omani.map(teacher => teacher.nat)).toEqual(["عماني", "عماني", "عماني"]);
  expect(result.expat.map(teacher => teacher.nat)).toEqual(["وافد", "وافد"]);
  expect(result.assignmentRecord).toEqual({
    id: "teacher-17",
    name: "المعلم السابع عشر",
    nat: "عماني",
    subject: "الرياضيات",
    nationalityNeedsReview: false,
    classificationNeedsReview: true,
    directoryGroup: "math",
    directoryGroupLabel: "معلمو الرياضيات"
  });
  expect(result.sourceTeacherUnchanged).toBe(true);
  expect(result.normalizedSettings).toEqual({
    exam_g11: {
      "15": {
        status: "groups",
        subject: "s".repeat(120),
        groups: [
          { id: "i".repeat(80), name: "n".repeat(80), subject: "q".repeat(120), room: "r".repeat(80) },
          { id: "group-1", name: "", subject: "", room: "القاعة نفسها" }
        ]
      },
      "16": { status: "single", subject: "رياضيات", groups: [] }
    }
  });
  expect(result.invalidSettings).toEqual({});
  expect(result.arraySettings).toEqual({});
  expect(result.omani.every(teacher => Array.isArray(teacher.excludedDates) && teacher.excludedDates.length === 0)).toBe(true);
  expect(result.expat.every(teacher => Array.isArray(teacher.excludedDates) && teacher.excludedDates.length === 0)).toBe(true);
  expect(result.unchanged).toBe(true);
});


test("manual teacher entry assigns nationality and classifies teachers by job title", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  // Day theme is the first-use default; explicitly choose dark for this contrast pass.
  await page.locator("#btn-theme-toggle").click();
  await expect(page.locator("body")).not.toHaveClass(/theme-light/);
  await page.locator('[data-tab="teachers"]').click();

  await expect(page.locator("#bulk-omani")).toBeVisible();
  await expect(page.locator("#bulk-expat")).toBeVisible();
  await expect(page.locator("#bulk-omani").getAttribute("placeholder")).resolves.toContain("المسمى الوظيفي");
  await expect(page.locator("#bulk-expat").getAttribute("placeholder")).resolves.toContain("المسمى الوظيفي");

  await page.locator("#bulk-omani").fill(
    "اختبار معلم رياضيات - الرياضيات\nاختبار معلم كيمياء - الكيمياء"
  );
  await page.locator("#btn-bulk-omani").click();
  await expect(page.locator("#modal-import-preview")).toBeVisible();
  await expect(page.locator("#modal-preview-tbody tr")).toHaveCount(2);
  await expect(page.locator("#modal-preview-tbody tr").nth(0).locator("td").nth(2)).toHaveText("عماني");
  await expect(page.locator("#modal-preview-tbody tr").nth(0).locator("td").nth(4)).toHaveText("معلمو الرياضيات");
  await expect(page.locator("#modal-preview-tbody tr").nth(1).locator("td").nth(4)).toHaveText("معلمو قسم العلوم");
  await page.locator("#btn-confirm-preview").click();

  await page.locator("#bulk-expat").fill(
    "اختبار فني مختبر علوم - فني مختبر علوم\nاختبار أخصائي توجيه مهني - أخصائي توجيه مهني\nاختبار أخصائي أنظمة مدرسية - أخصائي أنظمة مدرسية\nاختبار معلم مهارات حياتية - مهارات حياتية\nاختبار معلم إنجليزي - اللغة الإنجليزية"
  );
  await page.locator("#btn-bulk-expat").click();
  await expect(page.locator("#modal-preview-tbody tr")).toHaveCount(5);
  await expect(page.locator("#modal-preview-tbody tr").nth(0).locator("td").nth(2)).toHaveText("وافد");
  await expect(page.locator("#modal-preview-tbody tr").nth(0).locator("td").nth(4)).toHaveText("فنيو مختبر العلوم");
  await expect(page.locator("#modal-preview-tbody tr").nth(1).locator("td").nth(4)).toHaveText("أخصائيو التوجيه المهني");
  await expect(page.locator("#modal-preview-tbody tr").nth(2).locator("td").nth(4)).toHaveText("أخصائيو الأنظمة المدرسية");
  await expect(page.locator("#modal-preview-tbody tr").nth(3).locator("td").nth(4)).toHaveText("معلمو المهارات الحياتية");
  await expect(page.locator("#modal-preview-tbody tr").nth(4).locator("td").nth(4)).toHaveText("معلمو اللغة الإنجليزية");
  await page.locator("#btn-confirm-preview").click();

  await expect(page.locator("#omani-badge")).toHaveText("2");
  await expect(page.locator("#expat-badge")).toHaveText("5");
  const groups = await page.locator("#teacher-group-overview > section b").allTextContents();
  expect(groups).toEqual([
    "معلمو اللغة الإنجليزية",
    "معلمو الرياضيات",
    "معلمو قسم العلوم",
    "معلمو المهارات الحياتية",
    "أخصائيو التوجيه المهني",
    "أخصائيو الأنظمة المدرسية",
    "فنيو مختبر العلوم"
  ]);
  await expect(page.locator("#tbody-manage-teachers [data-row-name]")).toHaveCount(7);
  await expect(page.locator("#tbody-manage-teachers [data-toggle-nat]").filter({ hasText: "عماني" })).toHaveCount(2);
  await expect(page.locator("#tbody-manage-teachers [data-toggle-nat]").filter({ hasText: "وافد" })).toHaveCount(5);
  const visibleTeacherSubjects = await page.locator("#tbody-manage-teachers [data-row-subj]").evaluateAll(selects => selects.map(select => select.value));
  expect(visibleTeacherSubjects).toContain("المهارات الحياتية");
  await expect(page.locator("#t-filter-subject option[value='المهارات الحياتية']")).toHaveCount(1);
});

 
test("stateless UI helpers populate subject filters and animate dashboard KPI values", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    populateSubjectDropdowns();
    setCommandKpiNumber("cmd-kpi-committees", 17);
    const subjectFilter = document.getElementById("t-filter-subject");
    const excuseFilter = document.getElementById("t-filter-excuse");
    return {
      subjectOptions: [...subjectFilter.options].map(option => option.value),
      excuseOptions: [...excuseFilter.options].map(option => option.value),
      kpi: document.getElementById("cmd-kpi-committees").textContent
    };
  });
  expect(result.subjectOptions[0]).toBe("all");
  expect(result.subjectOptions).toContain("الرياضيات");
  expect(result.excuseOptions).toEqual(expect.arrayContaining(["all", "has", "none"]));
  expect(result.kpi).toBe("17");
});


test("teacher directory pure helpers normalize, classify and group without mutating app state", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const normalized = normalizeTeacherDirectoryName("  مُعَلِّم   عُلُوم  ");
    const lab = classifySchoolDepartment("فني مختبر علوم");
    const science = classifySchoolDepartment("معلم علوم");
    const systems = classifySchoolDepartment("أخصائي أنظمة مدرسية");
    const administration = classifySchoolDepartment("إدارة المدرسة");
    const stableId = stableSchoolTeacherId("معلم اختبار ثابت");
    const stableIdAgain = stableSchoolTeacherId("معلم اختبار ثابت");
    const groups = getTeacherDirectoryGroups([
      { id: "life-1", subject: "مهارات حياتية (شامل)", directoryGroup: "activities", directoryGroupLabel: "معلمو الأنشطة" },
      { id: "math-1", subject: "الرياضيات", directoryGroup: "math", directoryGroupLabel: "معلمو الرياضيات" }
    ]).map(group => ({ id: group.id, label: group.label, count: group.teachers.length }));
    return { normalized, lab, science, systems, administration, stableId, stableIdAgain, groups };
  });
  expect(result.normalized).toBe("معلم علوم");
  expect(result.lab.groupId).toBe("science-lab-tech");
  expect(result.science.groupId).toBe("science");
  expect(result.systems.groupId).toBe("school-systems");
  expect(result.administration.excluded).toBe(true);
  expect(result.stableId).toMatch(/^school_/);
  expect(result.stableIdAgain).toBe(result.stableId);
  expect(result.groups.map(group => group.id)).toEqual(["math", "activities-life-skills"]);
  expect(result.groups[1].label).toBe("معلمو المهارات الحياتية");
  expect(result.groups.every(group => group.count === 1)).toBe(true);
});


test("teacher directory filters and department cards remain readable in dark and light themes", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: [
      { id: "visual-math-1", name: "معلم رياضيات أول", nat: "عماني", subject: "الرياضيات", directoryGroup: "math", directoryGroupLabel: "معلمو الرياضيات", excludedDates: ["2026/12/15"] },
      { id: "visual-math-2", name: "معلم رياضيات ثانٍ", nat: "عماني", subject: "الرياضيات", directoryGroup: "math", directoryGroupLabel: "معلمو الرياضيات", excludedDates: [] }
    ],
    expat: [
      { id: "visual-life-skills-legacy", name: "معلم مهارات حياتية قديم", nat: "وافد", subject: "مهارات حياتية (شامل: تقنية المعلومات/رياضة/فنون/موسيقى)", directoryGroup: "activities", directoryGroupLabel: "معلمو الأنشطة", excludedDates: [] }
    ]
  };
  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  // The first-use appearance is light; explicitly switch to dark for the dark contrast assertions.
  await page.locator("#btn-theme-toggle").click();
  await expect(page.locator("body")).not.toHaveClass(/theme-light/);
  await page.locator('[data-tab="teachers"]').click();
  await expect.poll(() => page.evaluate(() => typeof renderTeacherDirectoryOverview + ':' + typeof applyTeacherDirectoryGroupTheme))
    .toBe('function:function');
  await expect(page.locator("#teacher-group-overview > section")).toHaveCount(2);
  await expect(page.locator("#teacher-group-overview > section b").filter({ hasText: "معلمو المهارات الحياتية" })).toHaveCount(1);
  await expect(page.locator("#t-filter-subject")).toBeVisible();
  await expect(page.locator("#t-filter-excuse")).toBeVisible();
  // Let the one-time migration toast clear so the screenshots show the actual filter bar unobstructed.
  await page.waitForTimeout(5000);

  const output = path.join(process.cwd(), "test-results", "exam-control-visual-check");
  fs.mkdirSync(output, { recursive: true });
  const dark = await page.evaluate(() => {
    const card = document.querySelector("#teacher-group-overview > section");
    const title = card?.querySelector("b");
    const groupHeader = document.querySelector("#tbody-manage-teachers tr.teacher-directory-group-heading");
    const groupTitle = groupHeader?.querySelector("b");
    const groupMeta = groupHeader?.querySelector("span");
    const filter = document.getElementById("t-filter-excuse");
    return {
      cardBackground: getComputedStyle(card).backgroundImage,
      cardText: getComputedStyle(title).color,
      groupHeaderBackground: getComputedStyle(groupHeader).backgroundColor,
      groupHeaderTitle: getComputedStyle(groupTitle).color,
      groupHeaderMeta: getComputedStyle(groupMeta).color,
      filterBackground: getComputedStyle(filter).backgroundColor,
      filterText: getComputedStyle(filter).color
    };
  });
  expect(dark.cardBackground).toContain("linear-gradient");
  expect(dark.cardText).toBe("rgb(248, 250, 252)");
  expect(dark.groupHeaderBackground).toBe("rgb(22, 78, 99)");
  expect(dark.groupHeaderTitle).toBe("rgb(241, 245, 249)");
  expect(dark.groupHeaderMeta).toBe("rgb(241, 245, 249)");
  expect(dark.filterBackground).toBe("rgb(255, 255, 255)");
  expect(dark.filterText).toBe("rgb(23, 59, 80)");
  await page.screenshot({ path: path.join(output, "teachers-dark.png"), fullPage: true, animations: "disabled" });

  await page.locator("#btn-theme-toggle").click();
  await expect(page.locator("body")).toHaveClass(/theme-light/);
  await expect.poll(() => page.locator("#btn-exam-refresh").evaluate(element => getComputedStyle(element).color)).toBe("rgb(23, 32, 51)");
  // The table rows intentionally transition their background over 150ms.
  // Wait for the computed row background to settle before checking contrast.
  await expect.poll(() =>
    page.locator("#tbody-manage-teachers tr.teacher-directory-group-heading").first()
      .evaluate(row => getComputedStyle(row).backgroundColor)
  ).toBe("rgb(226, 232, 240)");
  const light = await page.evaluate(() => {
    const card = document.querySelector("#teacher-group-overview > section");
    const title = card?.querySelector("b");
    const groupHeader = document.querySelector("#tbody-manage-teachers tr.teacher-directory-group-heading");
    const groupTitle = groupHeader?.querySelector("b");
    const groupMeta = groupHeader?.querySelector("span");
    const filter = document.getElementById("t-filter-excuse");
    return {
      cardBackground: getComputedStyle(card).backgroundImage,
      cardText: getComputedStyle(title).color,
      groupHeaderBackground: getComputedStyle(groupHeader).backgroundColor,
      groupHeaderTitle: getComputedStyle(groupTitle).color,
      groupHeaderMeta: getComputedStyle(groupMeta).color,
      filterBackground: getComputedStyle(filter).backgroundColor,
      filterText: getComputedStyle(filter).color,
      refreshText: getComputedStyle(document.getElementById("btn-exam-refresh")).color,
      backText: getComputedStyle(document.getElementById("btn-back-school")).color,
      importText: getComputedStyle(document.getElementById("btn-import-school-teachers")).color,
      importPlaceholder: getComputedStyle(document.getElementById("bulk-omani"), "::placeholder").color
    };
  });
  expect(light.cardBackground).toContain("linear-gradient");
  expect(light.cardText).toBe("rgb(23, 32, 51)");
  expect(light.groupHeaderBackground).toBe("rgb(226, 232, 240)");
  expect(light.groupHeaderTitle).toBe("rgb(15, 23, 42)");
  expect(light.groupHeaderMeta).toBe("rgb(71, 85, 105)");
  expect(light.filterBackground).toBe("rgb(255, 255, 255)");
  expect(light.filterText).toBe("rgb(23, 32, 51)");
  expect(light.refreshText).toBe("rgb(23, 32, 51)");
  expect(light.backText).toBe("rgb(23, 32, 51)");
  expect(light.importText).toBe("rgb(6, 95, 70)");
  expect(light.importPlaceholder).toBe("rgb(100, 116, 139)");
  await page.screenshot({ path: path.join(output, "teachers-light.png"), fullPage: true, animations: "disabled" });

  await page.locator("#t-filter-subject").selectOption("المهارات الحياتية");
  await expect(page.locator("#tbody-manage-teachers [data-row-name]")).toHaveCount(1);
  await expect(page.locator("#tbody-manage-teachers [data-row-subj]")).toHaveValue("المهارات الحياتية");
  await page.locator("#t-filter-subject").selectOption("الرياضيات");
  await expect(page.locator("#tbody-manage-teachers [data-row-name]")).toHaveCount(2);
  await page.locator("#t-filter-excuse").selectOption("has");
  await expect(page.locator("#tbody-manage-teachers [data-row-name]")).toHaveCount(1);
  await page.locator("#t-filter-excuse").selectOption("none");
  await expect(page.locator("#tbody-manage-teachers [data-row-name]")).toHaveCount(1);
});


test("exam allocation policy keeps the full roster, spreads work, pairs nationalities, and enforces hard rules", async () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, "exam-command.html"), "utf8");
  const rules = fs.readFileSync(path.join(REPO_ROOT, "exam-command-rules.js"), "utf8");
  const dashboard = fs.readFileSync(path.join(REPO_ROOT, "exam-command-dashboard.js"), "utf8");
  const allocation = fs.readFileSync(path.join(REPO_ROOT, "exam-command-allocation.js"), "utf8");
  const resultsView = fs.readFileSync(path.join(REPO_ROOT, "exam-command-results-view.js"), "utf8");
  const dialogViews = fs.readFileSync(path.join(REPO_ROOT, "exam-command-dialog-views.js"), "utf8");
  const printGates = fs.readFileSync(path.join(REPO_ROOT, "exam-command-print-gates.js"), "utf8");
  const code = html + "\\n" + rules + "\\n" + dashboard + "\\n" + allocation + "\\n" + resultsView + "\\n" + dialogViews + "\\n" + printGates;
  const css = fs.readFileSync(path.join(REPO_ROOT, "exam-command.css"), "utf8");
  expect(code).toContain("const allTeachers = [...state.teachers.omani, ...state.teachers.expat];");
  expect(code).toContain("function computePeakDailyCommitteeCount(committees)");
  expect(code).toContain("const minimumDailyStaff = dailyRequirement.peak");
  expect(code).toContain("Coverage pass: if the roster is smaller than the available monitor slots");
  expect(code).toContain("تنبيه عدالة: يوجد معلم بلا تكليف مراقبة");
  expect(code).toContain("if (allTeachers.length < minimumDailyStaff)");
  expect(code).toContain("statusEl.className = totalT < dailyRequirement.peak");
  expect(code).not.toContain("totalT < peak * 2 + 3");
  expect(code).not.toContain("state.teachers.omani.length < peak");
  expect(code).toContain("function pickDeterministic(pool, c, excludeId, pairedTeacher = null)");
  expect(code).toContain("// Workload, rest and spreading always outrank nationality composition.");
  expect(code).toContain("// Only break an otherwise equal fairness tie in favor of a confirmed mixed pair.");
  expect(code).not.toContain("const oppositeNationalityPool = nationality =>");
  expect(code).toContain("const hasConfirmedNationality = t => ['عماني', 'وافد'].includes(t?.nat) && t.nationalityNeedsReview !== true;");
  expect(code).toContain("const targetHours = averageWorkHours * progress;");
  expect(code).toContain("if (afternoon && a.afternoonCount !== b.afternoonCount) return a.afternoonCount - b.afternoonCount;");
  expect(code).toContain("// Nationality is only a final tie-break after workload and rest are equal.");
  expect(code).toContain("const currentDayIndex = ExamConfig.EXAM_DATES_ORDER.indexOf(c.date);");
  expect(code).toContain("const progress = activeDates.length ? (activeDayIndex + 1) / activeDates.length : 1;");
  expect(code).toContain("replacementOptions.sort((a, b) => Number(b.preservesMixedPair) - Number(a.preservesMixedPair));");
  expect(code).not.toContain("hasEligibleOppositeForPair");
  expect(code).toContain("// Nationality must never veto an otherwise valid hours-fairness or day-spread improvement.");
  expect(code).not.toContain("if (minT.nat !== replacedSeatNat) continue;");
  expect(code).not.toContain("if (maxT.nat !== replacedMinSeatNat) continue;");
  expect(code).not.toContain("if (earlyT.nat !== lateSeatNat || lateT.nat !== earlySeatNat) continue;");
  expect(code).toContain("// Nationality is only a final tie-break after workload and rest are equal.");
  expect(code).toContain("if (c.startMin >= 600 && a.t.afternoonCount !== b.t.afternoonCount) return a.t.afternoonCount - b.t.afternoonCount;");
  expect(code).toContain("if (gapA !== gapB) return gapB - gapA;");
  expect(code).toContain("t.standbyPeriods.push(group.key)");
  expect(code).toContain("(Number(b.hours) || 0) - (Number(a.hours) || 0)");
  expect(code).toContain("teacherServesReleaseStage(t, stageLabel)");
  expect(code).toContain("stageCommittees.every(c => !ConstraintValidator.isSubjectConflict(t, c))");
  expect(code).toContain("const hasEligibleOpposite = roster.some(t =>");
  expect(code).toContain("const progress = activeDates.length ? (curDayIdx + 1) / activeDates.length : 1;");
  expect(code).toContain("(Number(b.hours) || 0) - (Number(a.hours) || 0)");
  expect(code).toContain("const isBaseEligibleForCommittee = (teacher, committee) =>");
  expect(code).toContain("!ConstraintValidator.isGradingReleaseDay(teacher, committee.date, releaseMap)");
  expect(code).toContain("!hasSameDay(teacherMap[teacher.id], c)");
  expect(code).toContain("ممنوع تكليف المعلم بأكثر من لجنة في اليوم نفسه");
  expect(code).toContain("ممنوع تكليف ${inv.name} بالمراقبة في يوم تصحيح مادته");
  expect(code).toContain("if (!validation.ok) return { ok: false, error:");
  expect(code).toContain("state.lastValidation.requiresReview");
  expect(code).toContain("String(inv.subject).includes('غير محدد')");
  expect(css).toContain("body:not(.theme-light) #allocation-policy-overview");
  expect(code).toContain("policy-minimum-staff");
});


test("allocation engine enforces daily staffing, mixed pairs, one duty per day, stage-based period standbys and workload spread", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const fixture = buildAllocationPolicyPayload();
  const calls = await openExam(page, { role: "admin", payload: fixture.payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  // Explicitly enter dark mode; light is the first-use default regardless of OS preference.
  await page.locator("#btn-theme-toggle").click();
  await expect(page.locator("body")).not.toHaveClass(/theme-light/);

  const allocationStartedAt = Date.now();
  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 203
  ), { timeout: 10000 }).toBe(true);
  const allocationElapsedMs = Date.now() - allocationStartedAt;
  test.info().annotations.push({
    type: "allocation-benchmark",
    description: "203 committees / 112 teachers / 3 strategies: " + allocationElapsedMs + " ms (UI click through accepted save)"
  });
  console.log("[allocation-benchmark] committees=203 teachers=112 strategies=3 elapsed_ms=" + allocationElapsedMs);
  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 203
  ).at(-1).payload;
  expect(saved.assignments).toHaveLength(203);

  const byTeacherAndDate = new Set();
  const assignedTeacherIds = new Set();
  for (const assignment of saved.assignments) {
    expect(assignment.inv1Id).toBeTruthy();
    expect(assignment.inv2Id).toBeTruthy();
    const pairNationalities = [
      fixture.nationalityById.get(assignment.inv1Id),
      fixture.nationalityById.get(assignment.inv2Id)
    ];
    if (!pairNationalities.every(nat => ["عماني", "وافد"].includes(nat))) {
      expect(pairNationalities).toContain("غير محدد");
    }
    const date = fixture.dateByUid.get(assignment.uid);
    expect(date).toBeTruthy();
    for (const teacherId of [assignment.inv1Id, assignment.inv2Id]) {
      assignedTeacherIds.add(teacherId);
      const key = teacherId + "|" + date;
      expect(byTeacherAndDate.has(key)).toBe(false);
      byTeacherAndDate.add(key);
    }
  }
  expect(assignedTeacherIds.size).toBe(112);

  await expect(page.locator("#policy-standby-count")).toHaveText("13 من 13");
  const workload = new Map(Array.from({ length: 112 }, (_, index) => [
    `allocation-teacher-${index + 1}`,
    { hours: 0, days: new Set(), afternoonCount: 0, standbyCount: 0, name: `معلم توزيع ${index + 1}` }
  ]));
  for (const assignment of saved.assignments) {
    const date = fixture.dateByUid.get(assignment.uid);
    const examId = assignment.uid.slice(0, assignment.uid.lastIndexOf("_c"));
    const scheduledExam = saved.examSchedule.find(exam => exam.id === examId);
    const monitoringHours = Number(scheduledExam?.hours);
    expect(Number.isFinite(monitoringHours) && monitoringHours > 0).toBe(true);
    const isAfternoon = Number(scheduledExam?.startMin) >= 600;
    for (const teacherId of [assignment.inv1Id, assignment.inv2Id]) {
      const stat = workload.get(teacherId);
      stat.hours += monitoringHours;
      stat.days.add(date);
      if (isAfternoon) stat.afternoonCount++;
    }
  }
  // 203 committees create 406 teacher-day assignments across 112 retained teachers.
  // Since every teacher can work at most once per day, the best possible spread is
  // exactly 42 teachers on three days and 70 teachers on four days.
  const dayCounts = [...workload.values()].map(stat => stat.days.size);
  expect(Math.min(...dayCounts)).toBe(3);
  expect(Math.max(...dayCounts)).toBe(4);
  expect(dayCounts.filter(days => days === 3)).toHaveLength(42);
  expect(dayCounts.filter(days => days === 4)).toHaveLength(70);

  const hourTotals = [...workload.values()].map(stat => stat.hours);
  const averageHours = hourTotals.reduce((sum, hours) => sum + hours, 0) / hourTotals.length;
  const hoursFairness = Math.max(0, Math.min(100, Math.round(
    100 - ((Math.max(...hourTotals) - Math.min(...hourTotals)) / Math.max(averageHours, 1)) * 35
  )));
  expect(hoursFairness).toBeGreaterThanOrEqual(98);
  expect(Math.min(...hourTotals)).toBe(7.5);
  expect(Math.max(...hourTotals)).toBe(8);
  expect(hourTotals.filter(hours => hours === 7.5)).toHaveLength(52);
  expect(hourTotals.filter(hours => hours === 8)).toHaveLength(60);

  const afternoonCounts = [...workload.values()].map(stat => stat.afternoonCount);
  const afternoonSpread = Math.max(...afternoonCounts) - Math.min(...afternoonCounts);
  expect(afternoonSpread).toBe(1);
  expect(afternoonCounts.filter(count => count === 0)).toHaveLength(56);
  expect(afternoonCounts.filter(count => count === 1)).toHaveLength(56);

  await expect(page.locator("#metric-hours-pct")).toHaveText("100%");
  await expect(page.locator("#metric-days-pct")).toHaveText("100%");
  await expect(page.locator("#metric-afternoon-pct")).toHaveText("100%");
  await expect(page.locator("#metric-safety-pct")).toHaveText("100%");
  await expect(page.locator("#stat-hours-range")).toContainText("7.5 - 8");
  await expect(page.locator("#stat-days-range")).toContainText("3 - 4");
  await expect(page.locator("#results-top-hours > div")).toHaveCount(3);
  await expect(page.locator("#results-bottom-hours > div")).toHaveCount(3);
  await expect(page.locator("#results-top-days > div")).toHaveCount(3);
  await expect(page.locator("#results-bottom-days > div")).toHaveCount(3);
  await expect(page.locator("#results-top-hours")).toContainText("معلم توزيع");
  await expect(page.locator("#results-bottom-hours")).toContainText("معلم توزيع");
  await expect(page.locator("#results-optimization-note")).toContainText("Pass 5 / 2-Opt Local Search");
  await expect(page.locator("#results-optimization-note")).toContainText("معيار القبول");
  const assignedIdsByDate = new Map();
  for (const assignment of saved.assignments) {
    const date = fixture.dateByUid.get(assignment.uid);
    if (!assignedIdsByDate.has(date)) assignedIdsByDate.set(date, new Set());
    assignedIdsByDate.get(date).add(assignment.inv1Id);
    assignedIdsByDate.get(date).add(assignment.inv2Id);
  }
  // Each distinct active academic stage contributes one standby per period.
  // Early-finishing stages disappear from later dates; G11 afternoon sessions remain independent.
  const expectedStandbyCountsByDate = [
    [3], [3, 1], [3, 1], [3], [3], [3, 1], [3, 1], [3], [1]
  ];
  const actualStandbyByDate = await page.locator("#daily-summary-list > div").evaluateAll(cards =>
    cards.map(card => {
      const periods = [...card.querySelectorAll("div[data-standby-period-key]")];
      return periods.map(period => {
        const summary = period.querySelector("strong")?.textContent || "";
        const match = summary.match(/(\d+)\s*\/\s*(\d+)\s*احتياط/);
        const names = [...period.querySelectorAll("span")].map(span => span.textContent.trim()).filter(Boolean);
        return {
          key: period.dataset.standbyPeriodKey || "",
          stages: (period.dataset.standbyStages || "").split("|").filter(Boolean).sort(),
          assigned: match ? Number(match[1]) : -1,
          required: match ? Number(match[2]) : -1,
          names
        };
      });
    })
  );
  // Keep the broad daily requirement regression above, then verify every rendered
  // period against its own stable key so counts cannot be swapped between stages.
  expect(actualStandbyByDate.map(periods =>
    periods.map(period => period.required).sort((a, b) => a - b)
  )).toEqual(expectedStandbyCountsByDate.map(periods => periods.slice().sort((a, b) => a - b)));
  const expectedStandbyByKey = await page.evaluate(() => {
    // Derive the expected groups from scheduled committees, independently of the
    // standby planner, so a stage cannot silently move to another period.
    const groups = new Map();
    getActiveCommittees().forEach(committee => {
      const explicitId = String(committee.periodId || committee.periodNumber || committee.period || "").trim();
      const periodId = explicitId || (Number.isFinite(Number(committee.startMin))
        ? "start-" + committee.startMin
        : "start-" + String(committee.start || "unknown"));
      const key = String(committee.date || "") + "|" + periodId;
      if (!groups.has(key)) groups.set(key, new Set());
      const stageLabel = String(
        state.examStages.find(stage => stage.id === committee.stageId)?.label ||
        committee.grade || committee.stageId || "unknown"
      );
      groups.get(key).add(stageLabel);
    });
    return [...groups.entries()].map(([key, stages]) => ({
      key,
      stages: [...stages].sort(),
      required: stages.size
    })).sort((a, b) => a.key.localeCompare(b.key));
  });
  const actualStandbyByKey = actualStandbyByDate.flat()
    .map(period => ({
      key: period.key,
      stages: period.stages,
      assigned: period.assigned,
      required: period.required
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
  expect(actualStandbyByKey).toEqual(expectedStandbyByKey.map(period => ({
    key: period.key,
    stages: period.stages,
    assigned: period.required,
    required: period.required
  })));
  const teacherIdByName = new Map([...workload.entries()].map(([id, stat]) => [stat.name, id]));
  for (let dateIndex = 0; dateIndex < actualStandbyByDate.length; dateIndex++) {
    const usedOnDate = new Set();
    for (const period of actualStandbyByDate[dateIndex]) {
      expect(period.assigned).toBe(period.required);
      for (const name of period.names) {
        const id = teacherIdByName.get(name);
        expect(id, "unknown standby teacher: " + name).toBeTruthy();
        expect(assignedIdsByDate.get([...assignedIdsByDate.keys()].sort()[dateIndex])?.has(id) || false).toBe(false);
        expect(usedOnDate.has(id)).toBe(false);
        usedOnDate.add(id);
      }
    }
  }
  await expect(page.locator("#policy-roster-count")).toHaveText("112");
  const mixedCount = Number((await page.locator("#policy-mixed-count").textContent()).split(" من ")[0]);
  expect(mixedCount).toBeGreaterThan(0);
  expect(mixedCount).toBeLessThan(203);
  const spread = await page.locator("#policy-spread-count").textContent();
  expect(Number(String(spread).split(" من ")[0].trim())).toBeGreaterThan(0);
  expect(Number(String(spread).split(" من ")[1].trim())).toBe(112);
  await expect(page.locator("#policy-review-note")).toContainText("ملاحظة تتطلب تأكيد بيانات الجنسية أو التخصص قبل الطباعة");

  const output = path.join(process.cwd(), "test-results", "exam-control-visual-check");
  fs.mkdirSync(output, { recursive: true });
  await page.screenshot({ path: path.join(output, "allocation-policy-dark.png"), fullPage: true, animations: "disabled" });
  await page.locator("#btn-theme-toggle").click();
  await expect(page.locator("body")).toHaveClass(/theme-light/);
  await page.screenshot({ path: path.join(output, "allocation-policy-light.png"), fullPage: true, animations: "disabled" });
});


function buildExactCoveragePayload() {
  const teachers = Array.from({ length: 24 }, (_, index) => ({
    id: `exact-coverage-teacher-${index + 1}`,
    name: `معلم تغطية ${index + 1}`,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  const examSchedule = [
    { id: "coverage-day-1", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اختبار تجريبي أول", subjKeys: ["اختبار تجريبي أول"] },
    { id: "coverage-day-2", stageId: "grade9", grade: "تاسع", day: "الاثنين", date: "2026/12/21", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اختبار تجريبي ثانٍ", subjKeys: ["اختبار تجريبي ثانٍ"] }
  ];
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examSchedule,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 6, committeeNumbers: [1, 2, 3, 4, 5, 6], sortOrder: 9, tone: "grade9" }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test("exact monitor-seat coverage keeps every retained teacher assigned through fairness passes", async ({ page }) => {
  const payload = buildExactCoveragePayload();
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 12
  ), { timeout: 10000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 12
  ).at(-1).payload;
  expect(saved.assignments).toHaveLength(12);

  const assignedTeacherIds = new Set();
  const byTeacherAndDate = new Set();
  const dateByUid = new Map();
  for (const exam of payload.examSchedule) {
    for (let committee = 1; committee <= 6; committee++) {
      dateByUid.set(`${exam.id}_c${committee}`, exam.date);
    }
  }
  for (const assignment of saved.assignments) {
    const date = dateByUid.get(assignment.uid);
    expect(date).toBeTruthy();
    for (const teacherId of [assignment.inv1Id, assignment.inv2Id]) {
      expect(teacherId).toBeTruthy();
      assignedTeacherIds.add(teacherId);
      const key = teacherId + "|" + date;
      expect(byTeacherAndDate.has(key)).toBe(false);
      byTeacherAndDate.add(key);
    }
  }

  // 12 committees × 2 seats = 24 seats, exactly matching the retained roster.
  expect(assignedTeacherIds.size).toBe(24);
  expect([...assignedTeacherIds].sort()).toEqual(
    Array.from({ length: 24 }, (_, index) => `exact-coverage-teacher-${index + 1}`).sort()
  );
  await expect(page.locator("#policy-roster-count")).toHaveText("24");
  await expect(page.locator("#policy-standby-count")).toHaveText("2 من 2");
  await expect(page.locator("#policy-review-note")).not.toContainText("بلا تكليف");
  await expect(page.locator("#tbody-committees details")).toHaveCount(24);
  await expect(page.locator("#tbody-committees details").first()).toContainText("مؤشرات تكليف المراقب");
  await expect(page.locator("#tbody-committees details p").first()).not.toBeEmpty();
});


function buildStandbySubjectEligibilityPayload() {
  const teachers = Array.from({ length: 27 }, (_, index) => ({
    id: `standby-subject-teacher-${index + 1}`,
    name: index === 0 ? "معلم رياضيات" : `معلم احتياط تجريبي ${index + 1}`,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: index === 0 ? "الرياضيات" : "أخصائي",
    directoryGroup: index === 0 ? "math" : "specialists",
    excludedDates: []
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 6, committeeNumbers: [1, 2, 3, 4, 5, 6], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      {
        id: "standby-math-day", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480,
        endMin: 600, hours: 2, subject: "الرياضيات", subjKeys: ["الرياضيات"]
      },
      {
        id: "standby-other-day", stageId: "grade9", grade: "تاسع", day: "الاثنين",
        date: "2026/12/21", start: "08:00", end: "10:00", startMin: 480,
        endMin: 600, hours: 2, subject: "اختبار تجريبي آخر", subjKeys: ["اختبار تجريبي آخر"]
      }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test("standby selection excludes a teacher whose subject conflicts with any exam that day", async ({ page }) => {
  const payload = buildStandbySubjectEligibilityPayload();
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 12
  ), { timeout: 10000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 12
  ).at(-1).payload;
  const mathDayAssignments = saved.assignments.filter(assignment => assignment.uid.startsWith("standby-math-day_"));
  expect(mathDayAssignments).toHaveLength(6);
  expect(mathDayAssignments.some(assignment =>
    assignment.inv1Id === "standby-subject-teacher-1" || assignment.inv2Id === "standby-subject-teacher-1"
  )).toBe(false);

  const mathDayCard = page.locator("#daily-summary-list > div").filter({ hasText: "الأحد" });
  await expect(mathDayCard).toHaveCount(1);
  // The subject-conflicted teacher must be excluded from both committee seats and standby.
  await expect(mathDayCard).not.toContainText("معلم رياضيات");
  await expect(mathDayCard).toContainText("الاحتياط (1 / 1)");
});


function buildInsufficientMonitorRosterPayload() {
  const teachers = Array.from({ length: 12 }, (_, index) => ({
    id: `shortage-teacher-${index + 1}`,
    name: `معلم عجز ${index + 1}`,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examSchedule: [
      {
        id: "shortage-exam-day", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480,
        endMin: 600, hours: 2, subject: "اختبار عجز تجريبي", subjKeys: ["اختبار عجز تجريبي"]
      }
    ],
    examStages: [
      { id: "grade9", label: "تاسع", sections: 6, committeeNumbers: [1, 2, 3, 4, 5, 6], sortOrder: 9, tone: "grade9" }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test("allocation refuses an undersized roster without saving a partial or unsafe schedule", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildInsufficientMonitorRosterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect(page.locator("#toast-container")).toContainText("لا يكفي");
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});


function buildSubjectFamilyEligibilityPayload() {
  const restricted = [
    { id: "family-math", name: "معلم الرياضيات", subject: "الرياضيات", directoryGroup: "math" },
    { id: "family-science", name: "معلم العلوم", subject: "العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)", directoryGroup: "science" },
    { id: "family-social", name: "معلم الدراسات الاجتماعية", subject: "الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)", directoryGroup: "social" },
    { id: "family-it", name: "معلم تقنية المعلومات", subject: "تقنية المعلومات", directoryGroup: "activities-it" },
    { id: "family-english", name: "معلم اللغة الإنجليزية", subject: "اللغة الإنجليزية", directoryGroup: "english" },
    { id: "family-life-skills", name: "معلم المهارات الحياتية", subject: "المهارات الحياتية", directoryGroup: "activities-life-skills" }
  ];
  const teachers = [
    ...restricted,
    ...Array.from({ length: 18 }, (_, index) => ({
      id: `family-general-${index + 1}`,
      name: `معلم عام ${index + 1}`,
      subject: "أخصائي",
      directoryGroup: "specialists"
    }))
  ].map((teacher, index) => ({
    ...teacher,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    excludedDates: []
  }));
  const examSchedule = [
    { id: "family-math-exam", subject: "الرياضيات", subjKeys: ["الرياضيات"], startMin: 480, endMin: 600 },
    { id: "family-science-exam", subject: "الكيمياء", subjKeys: ["الكيمياء"], startMin: 600, endMin: 720 },
    { id: "family-social-exam", subject: "الدراسات الاجتماعية", subjKeys: ["الدراسات الاجتماعية"], startMin: 720, endMin: 840 },
    { id: "family-activities-exam", subject: "تقنية المعلومات", subjKeys: ["تقنية المعلومات"], startMin: 840, endMin: 960 },
    { id: "family-life-skills-exam", subject: "المهارات الحياتية", subjKeys: ["المهارات الحياتية"], startMin: 960, endMin: 1080 },
    { id: "family-english-exam", subject: "اللغة الإنجليزية", subjKeys: ["اللغة الإنجليزية"], startMin: 1080, endMin: 1200 }
  ].map(exam => ({
    ...exam, stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
    start: "08:00", end: "10:00", hours: 2
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examSchedule,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test("science, social studies, mathematics and life-skills teachers are blocked from their subject committees", async ({ page }) => {
  const payload = buildSubjectFamilyEligibilityPayload();
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 6
  ), { timeout: 10000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 6
  ).at(-1).payload;
  const blockedByExam = {
    "family-math-exam": "family-math",
    "family-science-exam": "family-science",
    "family-social-exam": "family-social",
    "family-activities-exam": "family-it",
    "family-life-skills-exam": "family-life-skills",
    "family-english-exam": "family-english"
  };
  for (const assignment of saved.assignments) {
    const examId = assignment.uid.slice(0, assignment.uid.lastIndexOf("_c"));
    const blockedTeacherId = blockedByExam[examId];
    expect([assignment.inv1Id, assignment.inv2Id]).not.toContain(blockedTeacherId);
  }

  const dayCard = page.locator("#daily-summary-list > div").filter({ hasText: "الأحد" });
  await expect(dayCard).toHaveCount(1);
  await expect(dayCard).not.toContainText("معلم الرياضيات");
  await expect(dayCard).not.toContainText("معلم العلوم");
  await expect(dayCard).not.toContainText("معلم الدراسات الاجتماعية");
  await expect(dayCard).toContainText("الاحتياط (6 / 6)");
});


function buildLockedCommitteePayload(invalidLock = false, duplicateAcrossLocks = false, missingLockedTeacher = false) {
  const teachers = Array.from({ length: 16 }, (_, index) => ({
    id: `locked-teacher-${index + 1}`,
    name: `معلم لجنة مقفلة ${index + 1}`,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examSchedule: [
      {
        id: "locked-exam-one", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480,
        endMin: 600, hours: 2, subject: "اختبار اللجنة المقفلة", subjKeys: ["اختبار اللجنة المقفلة"]
      },
      {
        id: "locked-exam-two", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", start: "10:00", end: "12:00", startMin: 600,
        endMin: 720, hours: 2, subject: "اختبار لجنة أخرى", subjKeys: ["اختبار لجنة أخرى"]
      }
    ],
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    lockedCommittees: {
      "locked-exam-one_c1": {
        inv1Id: "locked-teacher-1",
        inv2Id: missingLockedTeacher ? "teacher-removed-from-roster" : (invalidLock ? "locked-teacher-1" : "locked-teacher-2")
      },
      ...(duplicateAcrossLocks ? {
        "locked-exam-two_c1": {
          inv1Id: "locked-teacher-1",
          inv2Id: "locked-teacher-3"
        }
      } : {})
    },
    distributionDirty: true,
    assignments: null
  };
}

test("valid locked committee keeps its assigned monitors through allocation and fairness passes", async ({ page }) => {
  const payload = buildLockedCommitteePayload(false);
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ), { timeout: 10000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ).at(-1).payload;
  const locked = saved.assignments.find(assignment => assignment.uid === "locked-exam-one_c1");
  expect(locked).toBeTruthy();
  expect(locked.inv1Id).toBe("locked-teacher-1");
  expect(locked.inv2Id).toBe("locked-teacher-2");
});

test("invalid locked committee with a duplicate monitor is rejected without saving", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildLockedCommitteePayload(true) });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect(page.locator("#edm-save-status")).toContainText("تكرار نفس المعلم");
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});


function buildLockedSubjectConflictPayload() {
  const teachers = Array.from({ length: 16 }, (_, index) => ({
    id: `locked-subject-teacher-${index + 1}`,
    name: index === 0 ? "معلم الرياضيات المقفل" : `معلم لجنة ${index + 1}`,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: index === 0 ? "الرياضيات" : "أخصائي",
    directoryGroup: index === 0 ? "math" : "specialists",
    excludedDates: []
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examSchedule: [
      {
        id: "locked-math-exam", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480,
        endMin: 600, hours: 2, subject: "الرياضيات", subjKeys: ["الرياضيات"]
      },
      {
        id: "locked-other-exam", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", start: "10:00", end: "12:00", startMin: 600,
        endMin: 720, hours: 2, subject: "اختبار آخر", subjKeys: ["اختبار آخر"]
      }
    ],
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    lockedCommittees: {
      "locked-math-exam_c1": {
        inv1Id: "locked-subject-teacher-1",
        inv2Id: "locked-subject-teacher-2"
      }
    },
    distributionDirty: true,
    assignments: null
  };
}

test("locked committee cannot bypass subject-conflict validation", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildLockedSubjectConflictPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect(page.locator("#edm-save-status")).toContainText("تعارض تخصص");
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});


function buildStandbyReleaseAndExcusePayload() {
  const dates = {
    dayOne: "2026/12/20",
    dayTwo: "2026/12/21",
    dayThree: "2026/12/22"
  };
  const teachers = Array.from({ length: 12 }, (_, index) => ({
    id: `standby-release-teacher-${index + 1}`,
    name: index === 0 ? "معلم تصحيح الرياضيات" : index === 1 ? "معلم معتذر" : `معلم متاح ${index + 1}`,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: index === 0 ? "الرياضيات" : "أخصائي",
    directoryGroup: index === 0 ? "math" : "specialists",
    excludedDates: index === 1 ? [dates.dayTwo] : []
  }));
  const examSchedule = [
    { id: "release-math", subject: "الرياضيات", subjKeys: ["الرياضيات"], date: dates.dayOne, day: "الأحد" },
    { id: "release-other-one", subject: "اختبار آخر", subjKeys: ["اختبار آخر"], date: dates.dayOne, day: "الأحد" },
    { id: "release-other-two", subject: "اختبار اليوم التالي", subjKeys: ["اختبار اليوم التالي"], date: dates.dayTwo, day: "الاثنين" },
    { id: "release-other-three", subject: "اختبار اليوم الثالث", subjKeys: ["اختبار اليوم الثالث"], date: dates.dayThree, day: "الثلاثاء" }
  ].map((exam, index) => ({
    ...exam, stageId: "grade9", grade: "تاسع", start: "08:00", end: "10:00",
    startMin: 480, endMin: 600, hours: 2
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examSchedule,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    gradingReleaseSelections: {
      "math|grade9": { mode: "date", releaseDate: dates.dayTwo }
    },
    assignments: [
      { uid: "release-math_c1", inv1Id: "standby-release-teacher-3", inv2Id: "standby-release-teacher-4" },
      { uid: "release-other-one_c1", inv1Id: "standby-release-teacher-1", inv2Id: "standby-release-teacher-2" },
      { uid: "release-other-two_c1", inv1Id: "standby-release-teacher-5", inv2Id: "standby-release-teacher-6" },
      { uid: "release-other-three_c1", inv1Id: "standby-release-teacher-1", inv2Id: "standby-release-teacher-2" }
    ],
    distributionDirty: false
  };
}

test("standby excludes teachers on subject-correction release and excused dates", async ({ page }) => {
  const payload = buildStandbyReleaseAndExcusePayload();
  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const nextDayCard = page.locator("#daily-summary-list > div").filter({ hasText: "الاثنين" });
  await expect(nextDayCard).toHaveCount(1);
  await expect(nextDayCard).not.toContainText("معلم تصحيح الرياضيات");
  await expect(nextDayCard).not.toContainText("معلم معتذر");
  await expect(nextDayCard).toContainText("الاحتياط (1 / 1)");
});


test("locked committees cannot assign the same teacher twice on one day", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildLockedCommitteePayload(false, true) });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect(page.locator("#edm-save-status")).toContainText("أكثر من لجنة في اليوم نفسه");
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});


test("locked committee with a removed teacher is not silently reassigned", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildLockedCommitteePayload(false, false, true) });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect(page.locator("#edm-save-status")).toContainText("أحد المراقبين المثبتين غير موجود");
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});

function buildGradeElevenTrackStandbyPayload() {
  const restricted = [
    { id: "g11-track-english", name: "معلم الإنجليزية", subject: "اللغة الإنجليزية", directoryGroup: "english" },
    { id: "g11-track-sports", name: "معلم الرياضة المدرسية", subject: "الرياضة المدرسية", directoryGroup: "activities-sports" },
    { id: "g11-track-arts", name: "معلم الفنون التشكيلية", subject: "الفنون التشكيلية", directoryGroup: "activities-arts" }
  ];
  const teachers = [
    ...restricted,
    ...Array.from({ length: 24 }, (_, index) => ({
      id: `g11-track-general-${index + 1}`,
      name: `معلم احتياط حادي عشر ${index + 1}`,
      subject: "أخصائي",
      directoryGroup: "specialists"
    }))
  ].map((teacher, index) => ({
    ...teacher,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    excludedDates: []
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade11", label: "حادي عشر", sections: 7, committeeNumbers: [15, 16, 17, 18, 19, 20, 21], sortOrder: 11, tone: "grade11" }
    ],
    examSchedule: [
      {
        id: "g11_2", stageId: "grade11", grade: "حادي عشر", day: "الاثنين",
        date: "2026/12/21", start: "08:00", end: "10:30", startMin: 480,
        endMin: 630, hours: 2.5, subject: "اللغة الإنجليزية", subjKeys: ["اللغة الإنجليزية"]
      },
      {
        id: "g11_3", stageId: "grade11", grade: "حادي عشر", day: "الاثنين",
        date: "2026/12/21", start: "11:00", end: "13:00", startMin: 660,
        endMin: 780, hours: 2, subject: "الرياضة المدرسية / الفنون التشكيلية / المهارات الموسيقية",
        subjKeys: ["الرياضة المدرسية", "الفنون التشكيلية", "المهارات الموسيقية"],
        elective: true,
        trackOptions: ["الرياضة المدرسية", "الفنون التشكيلية", "المهارات الموسيقية"]
      }
    ],
    g11Selection: { g11_2: [15], g11_3: [16, 17] },
    g11CommitteeSubjects: {
      g11_3: { 16: "الرياضة المدرسية", 17: "الفنون التشكيلية" }
    },
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test("grade eleven selected tracks exclude matching teachers from all daily standby candidates", async ({ page }) => {
  const payload = buildGradeElevenTrackStandbyPayload();
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 3
  ), { timeout: 10000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 3
  ).at(-1).payload;
  const blockedByCommittee = {
    "g11_2_c15": "g11-track-english",
    "g11_3_c16": "g11-track-sports",
    "g11_3_c17": "g11-track-arts"
  };
  for (const assignment of saved.assignments) {
    const blockedTeacherId = blockedByCommittee[assignment.uid];
    if (blockedTeacherId) {
      expect([assignment.inv1Id, assignment.inv2Id]).not.toContain(blockedTeacherId);
    }
  }

  const dayCard = page.locator("#daily-summary-list > div").filter({ hasText: "الاثنين" });
  await expect(dayCard).toHaveCount(1);
  await expect(dayCard).toContainText("الاحتياط (2 / 2)");
  await expect(dayCard).not.toContainText("معلم الإنجليزية");
  await expect(dayCard).not.toContainText("معلم الرياضة المدرسية");
  await expect(dayCard).not.toContainText("معلم الفنون التشكيلية");
});

function buildEverySubjectKeyEligibilityPayload() {
  const cases = [
    { key: "الفيزياء", group: "science", family: "science", name: "معلم الفيزياء" },
    { key: "الكيمياء", group: "science", family: "science", name: "معلم الكيمياء" },
    { key: "الأحياء", group: "science", family: "science", name: "معلم الأحياء" },
    { key: "العلوم البيئية", group: "science", family: "science", name: "معلم العلوم البيئية" },
    { key: "التاريخ", group: "social", family: "social", name: "معلم التاريخ" },
    { key: "الجغرافيا الاقتصادية", group: "social", family: "social", name: "معلم الجغرافيا" },
    { key: "هذا وطني", group: "social", family: "social", name: "معلم هذا وطني" },
    { key: "الحضارة الإسلامية", group: "social", family: "social", name: "معلم الحضارة الإسلامية" },
    { key: "الرياضيات الأساسية", group: "math", family: "math", name: "معلم الرياضيات الأساسية" },
    { key: "الرياضيات المتقدمة", group: "math", family: "math", name: "معلم الرياضيات المتقدمة" },
    { key: "تقنية المعلومات", group: "activities-it", family: "activities", name: "معلم تقنية المعلومات" },
    { key: "الرياضة المدرسية", group: "activities-sports", family: "activities", name: "معلم الرياضة المدرسية" },
    { key: "الفنون التشكيلية", group: "activities-arts", family: "activities", name: "معلم الفنون التشكيلية" },
    { key: "المهارات الموسيقية", group: "activities-music", family: "activities", name: "معلم المهارات الموسيقية" },
    { key: "المهارات الحياتية", group: "activities-life-skills", family: "life-skills", name: "معلم المهارات الحياتية" }
  ];
  const restricted = cases.map((item, index) => ({
    id: `subject-key-teacher-${index + 1}`,
    name: item.name,
    subject: item.key,
    directoryGroup: item.group,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    excludedDates: []
  }));
  const general = Array.from({ length: 50 }, (_, index) => ({
    id: `subject-key-general-${index + 1}`,
    name: `أخصائي عام ${index + 1}`,
    subject: "أخصائي",
    directoryGroup: "specialists",
    nat: index % 2 === 0 ? "عماني" : "وافد",
    excludedDates: []
  }));
  const stages = cases.map((item, index) => ({
    id: `subject-key-stage-${index + 1}`,
    label: "تاسع",
    sections: 1,
    committeeNumbers: [index + 1],
    sortOrder: 9,
    tone: "grade9"
  }));
  const examSchedule = cases.map((item, index) => ({
    id: `subject-key-exam-${index + 1}`,
    stageId: `subject-key-stage-${index + 1}`,
    grade: "تاسع",
    day: "الأحد",
    date: "2026/12/20",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
    hours: 2,
    subject: item.key,
    subjKeys: [item.key]
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examSchedule,
    examStages: stages,
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: [...restricted, ...general].filter(teacher => teacher.nat === "عماني"),
      expat: [...restricted, ...general].filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test("every science, social-studies, mathematics, activity, and standalone life-skills subject blocks its matching teacher from daily standby and its own committee", async ({ page }) => {
  const payload = buildEverySubjectKeyEligibilityPayload();
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 15
  ), { timeout: 15000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 15
  ).at(-1).payload;
  const restricted = [
    ["الفيزياء", "subject-key-teacher-1"],
    ["الكيمياء", "subject-key-teacher-2"],
    ["الأحياء", "subject-key-teacher-3"],
    ["العلوم البيئية", "subject-key-teacher-4"],
    ["التاريخ", "subject-key-teacher-5"],
    ["الجغرافيا الاقتصادية", "subject-key-teacher-6"],
    ["هذا وطني", "subject-key-teacher-7"],
    ["الحضارة الإسلامية", "subject-key-teacher-8"],
    ["الرياضيات الأساسية", "subject-key-teacher-9"],
    ["الرياضيات المتقدمة", "subject-key-teacher-10"],
    ["تقنية المعلومات", "subject-key-teacher-11"],
    ["الرياضة المدرسية", "subject-key-teacher-12"],
    ["الفنون التشكيلية", "subject-key-teacher-13"],
    ["المهارات الموسيقية", "subject-key-teacher-14"],
    ["المهارات الحياتية", "subject-key-teacher-15"]
  ];
  for (let index = 0; index < restricted.length; index += 1) {
    const assignment = saved.assignments.find(item => item.uid === `subject-key-exam-${index + 1}_c${index + 1}`);
    expect(assignment, `missing assignment for ${restricted[index][0]}`).toBeTruthy();
    expect([assignment.inv1Id, assignment.inv2Id]).not.toContain(restricted[index][1]);
  }

  const dayCard = page.locator("#daily-summary-list > div").filter({ hasText: "الأحد" });
  await expect(dayCard).toHaveCount(1);
  await expect(dayCard).toContainText("الاحتياط (1 / 1)");
  for (const [, teacherId] of restricted) {
    const teacher = [...payload.teachers.omani, ...payload.teachers.expat].find(item => item.id === teacherId);
    await expect(dayCard).not.toContainText(teacher.name);
  }
});


test("locked committee cannot bypass a teacher's explicit excuse date", async ({ page }) => {
  const payload = buildLockedCommitteePayload(false);
  const excusedTeacher = [...payload.teachers.omani, ...payload.teachers.expat]
    .find(teacher => teacher.id === "locked-teacher-1");
  excusedTeacher.excludedDates = ["2026/12/20"];

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect(page.locator("#edm-save-status")).toContainText("تعارض استثناء");
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});


test("manual department release date preserves a locked committee and its entitlement", async ({ page }) => {
  const payload = buildLockedSubjectConflictPayload();
  payload.examSchedule[1].date = "2026/12/21";
  payload.examSchedule[1].day = "الاثنين";
  payload.lockedCommittees = {
    "locked-other-exam_c1": {
      inv1Id: "locked-subject-teacher-1",
      inv2Id: "locked-subject-teacher-3"
    }
  };
  payload.gradingReleaseSelections = {
    "math|grade9": { mode: "date", releaseDate: "2026/12/22" }
  };

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  const result = await page.evaluate(() => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "locked-subject-teacher-1");
    const locked = state.assignments.find(item => item.uid === "locked-other-exam_c1");
    const release = state.gradingReleaseSchedule.find(item => item.groupId === "math");
    return {
      releaseDate: release?.releaseDate || null,
      lockedInvigilators: [locked?.inv1?.id, locked?.inv2?.id],
      releasedOnLockDate: ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/21", state.releaseMap),
      releasedOnPostScheduleDate: ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/22", state.releaseMap),
      validationOk: state.lastValidation?.ok === true
    };
  });
  expect(result.releaseDate).toBe("2026/12/22");
  expect(result.lockedInvigilators).toContain("locked-subject-teacher-1");
  expect(result.releasedOnLockDate).toBe(false);
  expect(result.releasedOnPostScheduleDate).toBe(true);
  expect(result.validationOk).toBe(true);
  expect(calls.some(call => call.action === "save_state")).toBe(true);
});


test("manual department release choices preserve all selected entitlements around locked committees", async ({ page }) => {
  const payload = buildEverySubjectKeyEligibilityPayload();
  // Keep release-day committee numbers separate from the subject fixtures (1–15).
  const releaseCommitteeNumbers = [16, 17, 18, 19, 20, 21, 22, 23];
  payload.examStages.push({
    id: "subject-key-release-stage",
    label: "تاسع",
    sections: releaseCommitteeNumbers.length,
    committeeNumbers: releaseCommitteeNumbers,
    sortOrder: 10,
    tone: "grade9"
  });
  payload.examSchedule.push({
    id: "subject-key-release-exam",
    stageId: "subject-key-release-stage",
    grade: "تاسع",
    day: "الاثنين",
    date: "2026/12/21",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
    hours: 2,
    subject: "اختبار متابعة",
    subjKeys: ["اختبار متابعة"]
  });
  payload.lockedCommittees = {};
  for (let index = 0; index < 7; index += 1) {
    payload.lockedCommittees[`subject-key-release-exam_c${releaseCommitteeNumbers[index]}`] = {
      inv1Id: `subject-key-teacher-${index * 2 + 1}`,
      inv2Id: `subject-key-teacher-${index * 2 + 2}`
    };
  }
  payload.lockedCommittees[`subject-key-release-exam_c${releaseCommitteeNumbers[7]}`] = {
    inv1Id: "subject-key-teacher-15",
    inv2Id: "subject-key-general-1"
  };

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await page.evaluate(() => {
    const qualifyingGroups = new Set([
      "science","social","math","activities-it","activities-sports",
      "activities-arts","activities-music","activities-life-skills"
    ]);
    const preview = ConstraintValidator.buildReleaseMap(
      getActiveCommittees(), [...state.teachers.omani, ...state.teachers.expat]
    );
    state.gradingReleaseSelections = Object.fromEntries(
      (preview.controlRows || []).filter(row => qualifyingGroups.has(row.groupId))
        .map(row => [row.key, { mode: "date", releaseDate: "2026/12/22" }])
    );
    recomputeDerivedState();
  });

  await runDistributionThroughManager(page);
  const result = await page.evaluate(() => ({
    releaseRows: state.gradingReleaseSchedule,
    lockedAssignments: (state.assignments || []).filter(item => item.date === "2026/12/21"),
    validationOk: state.lastValidation?.ok === true
  }));
  const qualifying = result.releaseRows.filter(row =>
    ["science","social","math","activities-it","activities-sports","activities-arts","activities-music","activities-life-skills"].includes(row.groupId)
  );
  expect(qualifying.length).toBeGreaterThan(0);
  expect(qualifying.every(row => row.releaseDate === "2026/12/22")).toBe(true);
  expect(result.lockedAssignments).toHaveLength(8);
  expect(result.validationOk).toBe(true);
  expect(calls.some(call => call.action === "save_state")).toBe(true);
});


test("allocation is not saved when subject conflicts leave fewer than the required period standbys", async ({ page }) => {
  const teachers = Array.from({ length: 3 }, (_, index) => ({
    id: `standby-shortage-teacher-${index + 1}`,
    name: index === 0 ? "معلم رياضيات" : `معلم احتياط متاح ${index + 1}`,
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: index === 0 ? "الرياضيات" : "أخصائي",
    directoryGroup: index === 0 ? "math" : "specialists",
    excludedDates: []
  }));
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      {
        id: "standby-shortage-math", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480,
        endMin: 600, hours: 2, subject: "الرياضيات", subjKeys: ["الرياضيات"]
      }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect(page.locator("#edm-save-status")).toContainText("المطلوب 3 مهمة، والمتاح 2");
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});

test("multi-day standby coverage respects subject conflicts, excuses and next-day correction releases", async ({ page }) => {
  const dates = [
    { date: "2026/12/20", day: "الأحد", subject: "الرياضيات", key: "الرياضيات" },
    { date: "2026/12/21", day: "الاثنين", subject: "الكيمياء", key: "الكيمياء" },
    { date: "2026/12/22", day: "الثلاثاء", subject: "الدراسات الاجتماعية", key: "الدراسات الاجتماعية" },
    { date: "2026/12/23", day: "الأربعاء", subject: "اللغة العربية", key: "اللغة العربية" }
  ];
  const teachers = [
    ...Array.from({ length: 2 }, (_, i) => ({ id: `math-specialist-${i + 1}`, name: `معلم رياضيات ${i + 1}`, nat: i % 2 ? "وافد" : "عماني", subject: "الرياضيات", directoryGroup: "math", excludedDates: [] })),
    ...Array.from({ length: 2 }, (_, i) => ({ id: `science-specialist-${i + 1}`, name: `معلم كيمياء ${i + 1}`, nat: i % 2 ? "عماني" : "وافد", subject: "العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)", directoryGroup: "science", excludedDates: [] })),
    ...Array.from({ length: 2 }, (_, i) => ({ id: `social-specialist-${i + 1}`, name: `معلم اجتماعيات ${i + 1}`, nat: i % 2 ? "وافد" : "عماني", subject: "الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)", directoryGroup: "social", excludedDates: [] })),
    ...Array.from({ length: 12 }, (_, i) => ({
      id: `general-specialist-${i + 1}`,
      name: `أخصائي عام ${i + 1}`,
      nat: i % 2 ? "وافد" : "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      excludedDates: i === 0 ? ["2026/12/21"] : i === 1 ? ["2026/12/22"] : []
    }))
  ];
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [{ id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }],
    examSchedule: dates.map((exam, index) => ({
      id: `standby-multi-day-${index + 1}`,
      stageId: "grade9",
      grade: "تاسع",
      day: exam.day,
      date: exam.date,
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: exam.subject,
      subjKeys: [exam.key]
    })),
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 4
  ), { timeout: 10000 }).toBe(true);
  await expect(page.locator("#policy-standby-count")).toHaveText("4 من 4");

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 4
  ).at(-1).payload;
  const dateByUid = new Map(dates.map((exam, index) => [`standby-multi-day-${index + 1}_c1`, exam.date]));
  const assignedByDate = new Map();
  for (const assignment of saved.assignments) {
    const date = dateByUid.get(assignment.uid);
    if (!assignedByDate.has(date)) assignedByDate.set(date, new Set());
    assignedByDate.get(date).add(assignment.inv1Id);
    assignedByDate.get(date).add(assignment.inv2Id);
  }

  const selectedStandbys = await page.locator("#daily-summary-list > div").evaluateAll(cards =>
    cards.map(card => {
      const line = [...card.querySelectorAll("div")].find(element => element.textContent.includes("الاحتياط ("));
      return line ? [...line.querySelectorAll("span")].map(span => span.textContent.trim()).filter(Boolean) : [];
    })
  );
  expect(selectedStandbys).toHaveLength(4);
  const teacherByName = new Map(teachers.map(teacher => [teacher.name, teacher]));
  const releaseKeysByDate = new Map([
    ["2026/12/21", new Set(["الرياضيات"])],
    ["2026/12/22", new Set(["الكيمياء"])],
    ["2026/12/23", new Set(["الدراسات الاجتماعية"])]
  ]);
  const blockedKeys = teacher => {
    if (teacher.directoryGroup === "math") return ["الرياضيات", "الرياضيات الأساسية", "الرياضيات المتقدمة"];
    if (teacher.directoryGroup === "science") return ["العلوم", "الفيزياء", "الكيمياء", "الأحياء", "العلوم البيئية"];
    if (teacher.directoryGroup === "social") return ["الدراسات الاجتماعية", "هذا وطني", "التاريخ", "الحضارة الإسلامية", "الجغرافيا الاقتصادية"];
    return [];
  };
  for (let dayIndex = 0; dayIndex < dates.length; dayIndex++) {
    const date = dates[dayIndex].date;
    const names = selectedStandbys[dayIndex];
    expect(names).toHaveLength(1);
    for (const name of names) {
      const teacher = teacherByName.get(name);
      expect(teacher, `unknown standby teacher: ${name}`).toBeTruthy();
      expect(assignedByDate.get(date)?.has(teacher.id) || false).toBe(false);
      expect(teacher.excludedDates.includes(date)).toBe(false);
      expect(blockedKeys(teacher)).not.toContain(dates[dayIndex].key);
      const releaseKeys = releaseKeysByDate.get(date);
      if (releaseKeys) expect(blockedKeys(teacher).some(key => releaseKeys.has(key))).toBe(false);
    }
  }
});

test("duplicate teacher IDs cannot inflate the eligible standby count for two active stages", async ({ page }) => {
  const teachers = [
    { id: "monitor-1", name: "مراقب واحد", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] },
    { id: "monitor-2", name: "مراقب اثنان", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] },
    { id: "monitor-3", name: "مراقب ثلاثة", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] },
    { id: "monitor-4", name: "مراقب أربعة", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] },
    { id: "z-duplicate", name: "احتياط مكرر 1", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] },
    { id: "z-duplicate", name: "احتياط مكرر 2", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] }
  ];
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" },
      { id: "grade10", label: "عاشر", sections: 1, committeeNumbers: [7], sortOrder: 10, tone: "grade10" }
    ],
    examSchedule: [
      {
        id: "standby-duplicate-grade9", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480,
        endMin: 600, hours: 2, subject: "اختبار تاسع", subjKeys: ["اختبار تاسع"]
      },
      {
        id: "standby-duplicate-grade10", stageId: "grade10", grade: "عاشر", day: "الأحد",
        date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480,
        endMin: 600, hours: 2, subject: "اختبار عاشر", subjKeys: ["اختبار عاشر"]
      }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    lockedCommittees: {
      "standby-duplicate-grade9_c1": { inv1Id: "monitor-1", inv2Id: "monitor-2" },
      "standby-duplicate-grade10_c7": { inv1Id: "monitor-3", inv2Id: "monitor-4" }
    },
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect(page.locator("#edm-save-status")).toContainText("المطلوب 6 مهمة، والمتاح 5");
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});


function buildStagePeriodAndEarlyFinishPayload() {
  const teachers = Array.from({ length: 18 }, (_, index) => ({
    id: "period-teacher-" + (index + 1),
    name: "معلم فترات " + (index + 1),
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" },
      { id: "grade10", label: "عاشر", sections: 1, committeeNumbers: [7], sortOrder: 10, tone: "grade10" },
      { id: "grade11", label: "حادي عشر", sections: 1, committeeNumbers: [15], sortOrder: 11, tone: "grade11" }
    ],
    examSchedule: [
      { id: "early-g9", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20", periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اختبار التاسع", subjKeys: ["اختبار التاسع"] },
      { id: "early-g10", stageId: "grade10", grade: "عاشر", day: "الأحد", date: "2026/12/20", periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اختبار العاشر", subjKeys: ["اختبار العاشر"] },
      { id: "g11-period-one", stageId: "grade11", grade: "حادي عشر", day: "الأحد", date: "2026/12/20", periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اختبار الحادي عشر الأول", subjKeys: ["اختبار الحادي عشر الأول"] },
      { id: "g11-period-two", stageId: "grade11", grade: "حادي عشر", day: "الأحد", date: "2026/12/20", periodId: "2", start: "11:00", end: "13:00", startMin: 660, endMin: 780, hours: 2, subject: "اختبار الحادي عشر الثاني", subjKeys: ["اختبار الحادي عشر الثاني"] },
      { id: "g11-later-day", stageId: "grade11", grade: "حادي عشر", day: "الاثنين", date: "2026/12/21", periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اختبار الحادي عشر الأخير", subjKeys: ["اختبار الحادي عشر الأخير"] }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test("standby follows the active stages in each period after grades nine and ten finish", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildStagePeriodAndEarlyFinishPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 5
  ), { timeout: 15000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 5
  ).at(-1).payload;
  expect(saved.assignments).toHaveLength(5);

  const laterDayAssignments = saved.assignments.filter(item =>
    item.uid.startsWith("g11-later-day_")
  );
  expect(laterDayAssignments).toHaveLength(1);
  expect(saved.assignments.some(item => item.uid.startsWith("early-g9_") && item.date === "2026/12/21")).toBe(false);
  expect(saved.assignments.some(item => item.uid.startsWith("early-g10_") && item.date === "2026/12/21")).toBe(false);

  const sunday = page.locator("#daily-summary-list > div").filter({ hasText: "الأحد" });
  const monday = page.locator("#daily-summary-list > div").filter({ hasText: "الاثنين" });
  await expect(sunday).toContainText("الاحتياط (4 / 4)");
  await expect(sunday).toContainText("الفترة الأولى");
  await expect(sunday).toContainText("3 / 3 احتياط");
  await expect(sunday).toContainText("الفترة الثانية");
  await expect(sunday).toContainText("1 / 1 احتياط");
  await expect(monday).toContainText("1 لجنة");
  await expect(monday).toContainText("الاحتياط (1 / 1)");
  await expect(page.locator("#policy-standby-count")).toHaveText("3 من 3");

  // The operational grade screens must use the same real schedule as allocation.
  // Grades nine and ten have one exam only; grade eleven continues on Monday.
  await page.locator('.nav-tab[data-tab="home"]').click();
  await page.locator('#tab-home button.stage-card[data-open-stage="grade9"]').click();
  await expect(page.locator("#stage-exams-grid > div")).toHaveCount(1);
  await expect(page.locator("#stage-exams-grid")).toContainText("اختبار التاسع");
  await expect(page.locator("#stage-exams-grid")).not.toContainText("اختبار العاشر");
  await expect(page.locator("#stage-exams-grid")).not.toContainText("اختبار الحادي عشر");

  await page.locator('.nav-tab[data-tab="home"]').click();
  await page.locator('#tab-home button.stage-card[data-open-stage="grade10"]').click();
  await expect(page.locator("#stage-exams-grid > div")).toHaveCount(1);
  await expect(page.locator("#stage-exams-grid")).toContainText("اختبار العاشر");
  await expect(page.locator("#stage-exams-grid")).not.toContainText("اختبار التاسع");

  await page.locator('.nav-tab[data-tab="home"]').click();
  await page.locator('#tab-home button.stage-card[data-open-stage="grade11"]').click();
  await expect(page.locator("#stage-exams-grid > div")).toHaveCount(3);
  await expect(page.locator("#stage-exams-grid")).toContainText("اختبار الحادي عشر الأخير");
});


test("standby pins from inactive periods do not block allocation after earlier stages finish", async ({ page }) => {
  const payload = buildStagePeriodAndEarlyFinishPayload();
  // This pin belongs to a period with no active exam on Monday. It must not
  // reserve these teachers or make them unavailable for the live period.
  payload.standbyManualByPeriod = {
    "2026/12/21|2": payload.teachers.omani.concat(payload.teachers.expat).map(teacher => teacher.id)
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 5
  ), { timeout: 15000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 5
  ).at(-1).payload;
  expect(saved.assignments).toHaveLength(5);
  expect(saved.assignments.some(item => item.uid.startsWith("g11-later-day_"))).toBe(true);
  await expect(page.locator("#daily-summary-list > div").filter({ hasText: "الاثنين" }))
    .toContainText("الاحتياط (1 / 1)");
  await expect(page.locator("#policy-standby-count")).toHaveText("3 من 3");
});

function buildG11ClassSettingsPayload() {
  const teachers = Array.from({ length: 24 }, (_, index) => ({
    id: "g11-section-teacher-" + (index + 1),
    name: "معلم الحادي عشر " + (index + 1),
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade11", label: "حادي عشر", sections: 4, committeeNumbers: [15, 16, 17, 18], sortOrder: 11, tone: "grade11" }
    ],
    examSchedule: [
      { id: "g11-section-settings", stageId: "grade11", grade: "حادي عشر", day: "الأحد", date: "2026/12/20", periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اختبار اختياري", subjKeys: ["اختبار اختياري"] }
    ],
    g11Selection: { "g11-section-settings": [15, 16, 17, 18] },
    g11CommitteeSubjects: {},
    g11ClassSettings: {
      "g11-section-settings": {
        "15": { status: "none", subject: "", groups: [] },
        "16": { status: "single", subject: "الأحياء", groups: [] },
        "17": {
          status: "groups", subject: "", groups: [
            { id: "same-a", name: "المجموعة أ", subject: "الجغرافيا الاقتصادية", room: "القاعة نفسها" },
            { id: "same-b", name: "المجموعة ب", subject: "التاريخ", room: "القاعة نفسها" }
          ]
        },
        "18": {
          status: "groups", subject: "", groups: [
            { id: "split-a", name: "المجموعة أ", subject: "الجغرافيا الاقتصادية", room: "قاعة أ" },
            { id: "split-b", name: "المجموعة ب", subject: "التاريخ", room: "قاعة ب" }
          ]
        }
      }
    },
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test("grade eleven no-exam sections, different subjects in one room, and separate rooms create the correct committees", async ({ page }) => {
  const payload = buildG11ClassSettingsPayload();
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 4
  ), { timeout: 15000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 4
  ).at(-1).payload;
  const uids = saved.assignments.map(item => item.uid);

  expect(uids).toContain("g11-section-settings_c16");
  expect(uids).toContain("g11-section-settings_c17");
  expect(uids).toContain("g11-section-settings_c18");
  expect(uids.filter(uid => uid.startsWith("g11-section-settings_c18_room_"))).toHaveLength(1);
  expect(uids.some(uid => uid.endsWith("_c15"))).toBe(false);
  expect(saved.g11ClassSettings["g11-section-settings"]["15"].status).toBe("none");
  expect(saved.g11ClassSettings["g11-section-settings"]["17"].groups).toHaveLength(2);
  await expect(page.locator("#policy-standby-count")).toHaveText("1 من 1");
  await expect(page.locator("#daily-summary-list > div").first()).toContainText("الاحتياط (1 / 1)");
});

test("Grade 12 varied mode stores individual subjects, durations, periods and no-exam sections", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: EMPTY_EXAM_PAYLOAD });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#nav-exam-schedule").click();
  await page.locator('#schedule-stage-list [data-schedule-stage="grade12"]').click();
  await page.locator('[data-stage-sections="grade12"]').fill("2");
  await page.locator('[data-update-stage="grade12"]').click();
  await page.locator("#btn-schedule-add-exam").click();
  const manualEntry = page.locator("#schedule-grade12-manual-entry");
  await expect(manualEntry).toBeVisible();
  await manualEntry.locator("#grade12-new-exam-subject").fill("اختبار موحد مبدئي");
  await manualEntry.locator("#grade12-new-exam-date").fill("2027-01-08");
  await manualEntry.locator("#grade12-new-exam-start").fill("08:00");
  await manualEntry.locator("#grade12-new-exam-end").fill("10:00");
  await manualEntry.locator("#grade12-new-exam-period").selectOption("1");
  await manualEntry.locator("#btn-confirm-grade12-manual-entry").click();

  const exam = page.locator("#schedule-exam-rows .schedule-exam-row").first();
  await expect(exam.locator('[data-field="subject"]')).toHaveValue("اختبار موحد مبدئي");
  await exam.locator("[data-stage-all-classes]").uncheck();

  await exam.locator('[data-g11-class-status][data-class-num="22"]').selectOption("single");
  await exam.locator('[data-g11-class-subject][data-class-num="22"]').fill("الفيزياء المتقدمة");
  await exam.locator('[data-g11-class-start][data-class-num="22"]').fill("08:30");
  await exam.locator('[data-g11-class-end][data-class-num="22"]').fill("11:00");
  await exam.locator('[data-g11-class-period][data-class-num="22"]').selectOption("2");
  await exam.locator('[data-g11-class-status][data-class-num="23"]').selectOption("none");

  await page.locator("#btn-schedule-save").click();
  await expect.poll(() => calls.some(call => call.action === "save_state" &&
    call.payload?.g11ClassSettings?.manual_30?._mode === "varied" &&
    call.payload?.g11ClassSettings?.manual_30?.["22"]?.subject === "الفيزياء المتقدمة" &&
    call.payload?.g11ClassSettings?.manual_30?.["22"]?.start === "08:30" &&
    call.payload?.g11ClassSettings?.manual_30?.["22"]?.end === "11:00" &&
    call.payload?.g11ClassSettings?.manual_30?.["22"]?.periodId === "2" &&
    call.payload?.g11ClassSettings?.manual_30?.["23"]?.status === "none"
  ), { timeout: 15000 }).toBe(true);

  const active = await page.evaluate(() => getActiveCommittees()
    .filter(item => item.stageId === "grade12" || item.grade === "ثاني عشر")
    .map(item => ({ uid: item.uid, subject: item.subject, start: item.start, end: item.end, periodId: item.periodId })));
  expect(active).toEqual([{
    uid: "manual_30_c22",
    subject: "الفيزياء المتقدمة",
    start: "08:30",
    end: "11:00",
    periodId: "2"
  }]);
});

function buildDateOnlyMovePayload() {
  const teachers = Array.from({ length: 8 }, (_, index) => ({
    id: "date-move-teacher-" + (index + 1),
    name: "معلم ترحيل " + (index + 1),
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 2, committeeNumbers: [1, 2], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      { id: "date-move-a", stageId: "grade9", grade: "تاسع", day: "الثلاثاء",
        date: "2026/12/22", start: "08:00", end: "10:00", startMin: 480, endMin: 600,
        hours: 2, periodId: "1", subject: "اللغة العربية", subjKeys: ["اللغة العربية"] },
      { id: "date-move-b", stageId: "grade9", grade: "تاسع", day: "الجمعة",
        date: "2026/12/25", start: "10:30", end: "12:30", startMin: 630, endMin: 750,
        hours: 2, periodId: "2", subject: "العلوم", subjKeys: ["العلوم", "علوم بيئية"] }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    standbyManualByPeriod: { "2026/12/25|2": ["date-move-teacher-7"] },
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    lockedCommittees: {
      "date-move-b_c2": { inv1Id: "date-move-teacher-1", inv2Id: "date-move-teacher-2" }
    },
    distributionDirty: false,
    distributionVersion: 4,
    lastDistributedAt: "2026-12-20T08:00:00.000Z",
    assignments: [
      { uid: "date-move-a_c1", inv1Id: "date-move-teacher-1", inv2Id: "date-move-teacher-2" },
      { uid: "date-move-a_c2", inv1Id: "date-move-teacher-3", inv2Id: "date-move-teacher-4" },
      { uid: "date-move-b_c1", inv1Id: "date-move-teacher-5", inv2Id: "date-move-teacher-6" },
      { uid: "date-move-b_c2", inv1Id: "date-move-teacher-1", inv2Id: "date-move-teacher-2" }
    ]
  };
}

test("date-only schedule edit moves saved monitors without reallocating and surfaces manual conflicts", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDateOnlyMovePayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#nav-exam-schedule").click();

  const before = await page.evaluate(() => ({
    distributionVersion: state.distributionVersion,
    assignments: state.assignments.map(item => ({
      uid: item.uid, date: item.date, inv1: item.inv1?.id, inv2: item.inv2?.id
    })),
    locks: JSON.parse(JSON.stringify(state.lockedCommittees))
  }));
  expect(before.assignments.find(item => item.uid === "date-move-b_c2")).toEqual({
    uid: "date-move-b_c2", date: "2026/12/25",
    inv1: "date-move-teacher-1", inv2: "date-move-teacher-2"
  });

  await page.locator('#schedule-exam-rows [data-exam-id="date-move-b"] [data-field="date"]').fill("2026-12-22");
  await page.locator("#btn-schedule-save").click();

  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 }).toBeGreaterThan(0);
  await expect(page.locator("#schedule-save-status")).toContainText("نُقل التاريخ والمراقبون كما هم");
  const after = await page.evaluate(() => ({
    schedule: state.examSchedule.map(item => ({
      id: item.id, date: item.date, subject: item.subject, hours: item.hours,
      periodId: item.periodId, subjKeys: item.subjKeys
    })).sort((a,b) => a.id.localeCompare(b.id)),
    assignments: state.assignments.map(item => ({
      uid: item.uid, date: item.date, inv1: item.inv1?.id, inv2: item.inv2?.id
    })).sort((a,b) => a.uid.localeCompare(b.uid)),
    standbyManualByPeriod: JSON.parse(JSON.stringify(state.standbyManualByPeriod)),
    locks: JSON.parse(JSON.stringify(state.lockedCommittees)),
    dirty: state.distributionDirty,
    distributionVersion: state.distributionVersion,
    violations: state.lastValidation?.violations || []
  }));
  expect(after.schedule.find(item => item.id === "date-move-b")).toMatchObject({
    date: "2026/12/22", subject: "العلوم", hours: 2,
    periodId: "2", subjKeys: ["العلوم", "علوم بيئية"]
  });
  expect(after.standbyManualByPeriod["2026/12/22|2"]).toEqual(["date-move-teacher-7"]);
  expect(after.standbyManualByPeriod).not.toHaveProperty("2026/12/25|2");
  expect(after.assignments.find(item => item.uid === "date-move-b_c2")).toEqual({
    uid: "date-move-b_c2", date: "2026/12/22",
    inv1: "date-move-teacher-1", inv2: "date-move-teacher-2"
  });
  expect(after.locks).toEqual(before.locks);
  expect(after.dirty).toBe(false);
  expect(after.distributionVersion).toBe(before.distributionVersion);
  expect(JSON.stringify(after.violations)).toMatch(/date-move-teacher-1|date-move-teacher-2|نفس اليوم|في اليوم/);

  const saved = calls.filter(call => call.action === "save_state").at(-1).payload;
  expect(saved.examSchedule.find(item => item.id === "date-move-b").date).toBe("2026/12/22");
  const savedAssignment = saved.assignments.find(item => item.uid === "date-move-b_c2");
  expect([savedAssignment.inv1Id, savedAssignment.inv2Id]).toEqual(["date-move-teacher-1", "date-move-teacher-2"]);

  // The schedule may move beyond its original published date range; the same
  // committee and monitors must follow it without changing the allocation version.
  await page.locator('#schedule-exam-rows [data-exam-id="date-move-b"] [data-field="date"]').fill("2026-12-31");
  await page.locator("#btn-schedule-save").click();
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 }).toBeGreaterThan(1);
  await expect(page.locator("#schedule-save-status")).toContainText("تم نقل الاختبار ومراقبيه معاً دون إعادة التوزيع الآلي.");
  const movedBeyondOriginalRange = await page.evaluate(() => ({
    date: state.examSchedule.find(item => item.id === "date-move-b")?.date,
    assignment: state.assignments.find(item => item.uid === "date-move-b_c2"),
    standby: state.standbyManualByPeriod["2026/12/31|2"],
    dateOrderIncludesNewDate: ExamConfig.EXAM_DATES_ORDER.includes("2026/12/31"),
    distributionVersion: state.distributionVersion,
    dirty: state.distributionDirty
  }));
  expect(movedBeyondOriginalRange.date).toBe("2026/12/31");
  expect(movedBeyondOriginalRange.assignment).toMatchObject({
    date: "2026/12/31",
    inv1: { id: "date-move-teacher-1" },
    inv2: { id: "date-move-teacher-2" }
  });
  expect(movedBeyondOriginalRange.standby).toEqual(["date-move-teacher-7"]);
  expect(movedBeyondOriginalRange.dateOrderIncludesNewDate).toBe(true);
  expect(movedBeyondOriginalRange.distributionVersion).toBe(before.distributionVersion);
  expect(movedBeyondOriginalRange.dirty).toBe(false);
});

test("Grade 12 manual schedule keeps its exam label while accepting class-specific subject overrides", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: EMPTY_EXAM_PAYLOAD });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#nav-exam-schedule").click();
  await page.locator('#schedule-stage-list [data-schedule-stage="grade12"]').click();
  await page.locator('[data-stage-sections="grade12"]').fill("2");
  await page.locator('[data-update-stage="grade12"]').click();
  await page.locator("#btn-schedule-add-exam").click();
  const manualEntry = page.locator("#schedule-grade12-manual-entry");
  await expect(manualEntry).toBeVisible();
  await manualEntry.locator("#grade12-new-exam-subject").fill("اختبار متنوع للشعب");
  await manualEntry.locator("#grade12-new-exam-date").fill("2027-01-07");
  await manualEntry.locator("#grade12-new-exam-start").fill("08:00");
  await manualEntry.locator("#grade12-new-exam-end").fill("10:00");
  await manualEntry.locator("#btn-confirm-grade12-manual-entry").click();

  const exam = page.locator("#schedule-exam-rows .schedule-exam-row").first();
  await expect(exam.locator('[data-field="date"]')).toHaveValue("2027-01-07");
  await expect(exam.locator('[data-stage-all-classes]')).toBeChecked();
  await exam.locator('[data-stage-all-classes]').uncheck();
  await expect(page.locator('[data-g11-class-status][data-class-num="22"]')).toHaveValue("single");
  await expect(page.locator('[data-g11-class-status][data-class-num="23"]')).toHaveValue("single");

  await page.locator('[data-g11-class-subject][data-class-num="22"]').fill("الرياضيات المتقدمة");
  await page.locator('[data-g11-class-start][data-class-num="22"]').fill("08:30");
  await page.locator('[data-g11-class-end][data-class-num="22"]').fill("10:30");
  await page.locator('[data-g11-class-period][data-class-num="22"]').selectOption("2");
  await page.locator('[data-g11-class-status][data-class-num="23"]').selectOption("none");

  await page.locator("#btn-schedule-save").click();
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.g11ClassSettings?.manual_30?._mode === "varied" &&
    call.payload?.g11ClassSettings?.manual_30?.[22]?.subject === "الرياضيات المتقدمة" &&
    call.payload?.g11ClassSettings?.manual_30?.[23]?.status === "none"
  ), { timeout: 15000 }).toBe(true);

  const varied = await page.evaluate(() => ({
    scheduleSubject: state.examSchedule.find(item => item.stageId === "grade12")?.subject,
    settings: state.g11ClassSettings.manual_30,
    committees: getActiveCommittees().filter(item => item.stageId === "grade12").map(item => ({
      uid: item.uid, subject: item.subject, start: item.start, end: item.end,
      periodId: item.periodId, hours: item.hours
    }))
  }));
  expect(varied.scheduleSubject).toBe("اختبار متنوع للشعب");
  expect(varied.settings._mode).toBe("varied");
  expect(varied.committees).toEqual([{
    uid: "manual_30_c22", subject: "الرياضيات المتقدمة",
    start: "08:30", end: "10:30", periodId: "2", hours: 2
  }]);
});

test("schedule manager starts with four grade cards and saves one grade without dropping the others", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: EMPTY_EXAM_PAYLOAD });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await page.locator("#nav-exam-schedule").click();
  await expect(page.locator("#tab-schedule")).toBeVisible();
  await expect(page.locator("#schedule-stage-list [data-schedule-stage]")).toHaveCount(4);

  await page.locator('#schedule-stage-list [data-schedule-stage="grade9"]').click();
  await expect(page.locator("#schedule-exam-rows .schedule-exam-row")).toHaveCount(8);
  await page.locator('#schedule-stage-list [data-schedule-stage="grade10"]').click();
  await expect(page.locator("#schedule-exam-rows .schedule-exam-row")).toHaveCount(8);
  await page.locator('#schedule-stage-list [data-schedule-stage="grade9"]').click();

  await page.locator('#schedule-exam-rows .schedule-exam-row[data-exam-id="g9_1"] [data-field="periodId"]').selectOption("2");
  await page.locator("#btn-schedule-save").click();

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.examSchedule) &&
    call.payload.examSchedule.length === 29 &&
    call.payload.examSchedule.some(exam => exam.id === "g9_1" && exam.periodId === "2") &&
    call.payload.examSchedule.some(exam => exam.id === "g10_1") &&
    call.payload.examSchedule.some(exam => exam.id === "g11_13")
  ), { timeout: 15000 }).toBe(true);
});

function buildDutySwapFixture() {
  const teachers = Array.from({ length: 10 }, (_, index) => ({
    id: "duty-swap-teacher-" + (index + 1),
    name: "معلم تبديل " + (index + 1),
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      { id: "duty-day-one", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20", periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اختبار أول", subjKeys: ["اختبار أول"] },
      { id: "duty-day-two", stageId: "grade9", grade: "تاسع", day: "الاثنين", date: "2026/12/21", periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اختبار ثانٍ", subjKeys: ["اختبار ثانٍ"] }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test("monitor can be replaced by the standby teacher and the outgoing monitor becomes the reserved standby", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ), { timeout: 15000 }).toBe(true);
  const before = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ).at(-1).payload;
  const firstBefore = before.assignments.find(item => item.uid === "duty-day-one_c1");
  const outgoingId = firstBefore.inv1Id;

  await page.locator('.nav-tab[data-tab="home"]').click();
  await page.locator('#tab-home button.stage-card[data-open-stage="grade9"]').click();
  await page.locator("#stage-exams-grid [data-open-committee]").first().click();
  await expect(page.locator("#modal-committee")).toBeVisible();
  await expect(page.locator("#modal-comm-inv1-reason")).toContainText("مؤشرات التكليف");
  await expect(page.locator("#modal-comm-inv1-reason")).toContainText("التخصص متوافق مع اللجنة");
  await expect(page.locator("#modal-comm-inv2-reason")).toContainText("متوسط");
  await page.locator('#modal-committee [data-comm-pick="1"]').click();
  await expect(page.locator("#modal-swap")).toBeVisible();
  const enabledSwapCandidates = page.locator("#modal-swap-list [data-confirm-swap]:not([disabled])");
  await expect(enabledSwapCandidates).not.toHaveCount(0);
  await enabledSwapCandidates.first().click();

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) &&
    call.payload.assignments.some(item => item.uid === "duty-day-one_c1" && item.inv1Id !== outgoingId) &&
    Array.isArray(call.payload.standbyManualByPeriod?.["2026/12/20|1"]) &&
    call.payload.standbyManualByPeriod["2026/12/20|1"].includes(outgoingId)
  ), { timeout: 15000 }).toBe(true);
});

test("two monitors can exchange their assignments across different days atomically", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ), { timeout: 15000 }).toBe(true);
  const before = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ).at(-1).payload;
  const firstBefore = before.assignments.find(item => item.uid === "duty-day-one_c1");
  const secondBefore = before.assignments.find(item => item.uid === "duty-day-two_c1");
  const firstTeacherId = firstBefore.inv1Id;
  const secondTeacherId = secondBefore.inv1Id;

  await page.locator('.nav-tab[data-tab="home"]').click();
  await page.locator('#tab-home button.stage-card[data-open-stage="grade9"]').click();
  await page.locator("#stage-exams-grid [data-open-committee]").first().click();
  await expect(page.locator("#modal-committee")).toBeVisible();
  await page.locator('#modal-committee [data-day-exchange-pick="1"]').click();
  await expect(page.locator("#modal-duty-exchange")).toBeVisible();
  await expect(page.locator('#modal-duty-exchange-list [data-confirm-duty-exchange][data-exchange-role="1"]')).toHaveCount(1);
  await page.locator('#modal-duty-exchange-list [data-confirm-duty-exchange][data-exchange-role="1"]').click();

  await expect.poll(() => {
    const saved = calls.filter(call =>
      call.action === "save_state" && call.payload &&
      Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
    ).at(-1)?.payload;
    if (!saved) return false;
    const first = saved.assignments.find(item => item.uid === "duty-day-one_c1");
    const second = saved.assignments.find(item => item.uid === "duty-day-two_c1");
    return first?.inv1Id === secondTeacherId && second?.inv1Id === firstTeacherId;
  }, { timeout: 15000 }).toBe(true);
});


function buildIncompleteG11GroupPayload() {
  const teachers = Array.from({ length: 20 }, (_, index) => ({
    id: "g11-incomplete-teacher-" + (index + 1),
    name: "معلم حادي عشر اختبار " + (index + 1),
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade11", label: "حادي عشر", sections: 3, committeeNumbers: [15, 16, 17], sortOrder: 11, tone: "grade11" }
    ],
    examSchedule: [
      { id: "g11-incomplete-groups", stageId: "grade11", grade: "حادي عشر", day: "الأحد", date: "2026/12/20", periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, subject: "اختبار الحادي عشر", subjKeys: ["اختبار الحادي عشر"] }
    ],
    g11Selection: { "g11-incomplete-groups": [15, 16, 17] },
    g11CommitteeSubjects: {},
    g11ClassSettings: {
      "g11-incomplete-groups": {
        "15": { status: "single", subject: "الأحياء", groups: [] },
        "16": {
          status: "groups", subject: "", groups: [
            { id: "incomplete-a", name: "المجموعة أ", subject: "الجغرافيا الاقتصادية", room: "القاعة نفسها" },
            { id: "incomplete-b", name: "المجموعة ب", subject: "", room: "القاعة نفسها" }
          ]
        },
        "17": { status: "none", subject: "", groups: [] }
      }
    },
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test("cross-day monitor exchange rejects an incoming teacher excused on the destination date", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.lockedCommittees = {
    "duty-day-one_c1": { inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
    "duty-day-two_c1": { inv1Id: "duty-swap-teacher-3", inv2Id: "duty-swap-teacher-4" }
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ), { timeout: 15000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ).at(-1).payload;
  const second = saved.assignments.find(item => item.uid === "duty-day-two_c1");
  const incomingTeacherId = second.inv1Id;
  const assignmentsBefore = saved.assignments.map(item => ({
    uid: item.uid, inv1Id: item.inv1Id, inv2Id: item.inv2Id
  }));
  const savesBeforeExchange = calls.filter(call => call.action === "save_state").length;

  // Simulate a newly recorded excuse after the original allocation but before
  // the coordinator attempts to move the Tuesday monitor into Sunday's duty.
  await page.evaluate((teacherId) => {
    const teacher = state.teacherStats.find(item => item.id === teacherId);
    if (!teacher) throw new Error("Expected incoming teacher is missing from teacherStats");
    teacher.excludedDates = [...new Set([...(teacher.excludedDates || []), "2026/12/20"])];
  }, incomingTeacherId);

  await page.locator('.nav-tab[data-tab="home"]').click();
  await page.locator('#tab-home button.stage-card[data-open-stage="grade9"]').click();
  await page.locator("#stage-exams-grid [data-open-committee]").first().click();
  await expect(page.locator("#modal-committee")).toBeVisible();
  await page.locator('#modal-committee [data-day-exchange-pick="1"]').click();
  await expect(page.locator("#modal-duty-exchange")).toBeVisible();

  const blocked = page.locator('#modal-duty-exchange-list [data-confirm-duty-exchange][data-exchange-role="1"]');
  await expect(blocked).toHaveCount(1);
  await expect(blocked).toBeDisabled();
  await expect(page.locator("#modal-duty-exchange-list")).toContainText("المعلم معتذر في هذا اليوم.");

  const assignmentsAfter = await page.evaluate(() => state.assignments.map(item => ({
    uid: item.uid, inv1Id: item.inv1?.id || null, inv2Id: item.inv2?.id || null
  })));
  expect(assignmentsAfter).toEqual(assignmentsBefore);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeExchange);
});

test("incomplete grade eleven group subjects block allocation instead of silently omitting a group", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildIncompleteG11GroupPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect(page.locator("#toast-container")).toContainText("أكمل أسماء ومواد وقاعات مجموعات الشعبة 11/2");
  expect(calls.some(call => call.action === "save_state" && call.payload && Array.isArray(call.payload.assignments))).toBe(false);
});

test("exam page honors a same-document authenticated session bridge when available", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", memoryOnly: true });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  expect(calls.some(call => call.action === "get_access")).toBe(true);
  expect(calls.some(call => call.action === "get_state")).toBe(true);
});

test("browser payload schema version matches the exam-control Edge Function contract", () => {
  const edgeFunction = fs.readFileSync(
    path.join(REPO_ROOT, "supabase", "functions", "exam-control", "index.ts"),
    "utf8"
  );
  const payloadValidator = fs.readFileSync(
    path.join(REPO_ROOT, "supabase", "functions", "exam-control", "payload-validation.ts"),
    "utf8"
  );

  // The browser fixture intentionally exercises legacy v5 hydration;
  // the page serializer upgrades it before every cloud save, and the server accepts v6 only.
  const examPage = fs.readFileSync(path.join(REPO_ROOT, "exam-command.html"), "utf8");
  expect(EMPTY_EXAM_PAYLOAD.schemaVersion).toBe(5);
  expect(examPage).toMatch(/serialize\(\)\s*\{[\s\S]*?schemaVersion:\s*6/);
  expect(edgeFunction).toContain('from "./payload-validation.ts"');
  expect(payloadValidator).toMatch(/value\.schemaVersion\s*!==\s*6/);
  expect(payloadValidator).toContain('rawStage.id !== "grade12"');
  expect(payloadValidator).toContain('stage.committeeNumbers.length === 0');
});

test("revision conflict recovery preserves the newest local edit made while the cloud save is in flight", async ({ page }) => {
  // Use a complete, valid v6 fixture so boot tests the in-flight save path,
  // not the intentional incomplete-payload rejection guard.
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers.omani.push({
    id: "concurrent-recovery-teacher",
    name: "معلم الاسترداد المتزامن",
    nat: "غير محدد",
    nationalityNeedsReview: true,
    subject: "الرياضيات",
    excludedDates: []
  });
  const calls = await openExam(page, { role: "admin", payload, holdFirstSave: true });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator('[data-tab="teachers"]').click();

  const nationalityButton = page.locator('#tbody-manage-teachers [data-toggle-nat="concurrent-recovery-teacher"]');
  await expect(nationalityButton).toContainText("حدد الجنسية");
  await nationalityButton.click();
  await expect.poll(() => page.evaluate(() => state.teachers.omani.some(t =>
    t.id === "concurrent-recovery-teacher"
  ))).toBe(true);

  await calls.waitForHeldFirstSave();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(1);

  await page.locator('#tbody-manage-teachers [data-toggle-nat="concurrent-recovery-teacher"]').click();
  const latestLocal = await page.evaluate(() => JSON.parse(
    localStorage.getItem("exam_control_local_cache_v1") || "null"
  ));
  expect(latestLocal.payload.teachers.expat.some(t => t.id === "concurrent-recovery-teacher")).toBe(true);
  expect(latestLocal.payload.teachers.omani.some(t => t.id === "concurrent-recovery-teacher")).toBe(false);

  calls.resolveHeldFirstSaveAsConflict();
  await expect(page.locator("#exam-cloud-status")).toContainText("تعارض نسخة", { timeout: 10000 });
  await expect(page.locator("#btn-exam-download-local-recovery")).toBeVisible();

  const recovery = await page.evaluate(() => ({
    backup: examCloudLocalBackup?.payload,
    pending: examCloudPendingPayload,
    conflict: examCloudConflict
  }));
  expect(recovery.conflict).toBe(true);
  expect(recovery.pending).toBeNull();
  expect(recovery.backup.teachers.expat.some(t => t.id === "concurrent-recovery-teacher")).toBe(true);
  expect(recovery.backup.teachers.omani.some(t => t.id === "concurrent-recovery-teacher")).toBe(false);

  await page.waitForTimeout(1100);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(1);
});

test("revision conflict preserves a downloadable local recovery snapshot and never retries over cloud", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", saveStatus: 409 });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#exam-cloud-status")).toContainText("تعارض نسخة", { timeout: 10000 });
  await expect(page.locator("#btn-exam-download-local-recovery")).toBeVisible();

  const localRecovery = await page.evaluate(() => JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "null"));
  expect(localRecovery?.payload?.schemaVersion).toBe(6);
  expect(localRecovery?.baseRevision).toBe(4);

  await page.waitForTimeout(1100);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(1);
  expect(calls.filter(call => call.action === "get_state")).toHaveLength(1);
});

test("state-changing exam entry points enforce the same manage-access guard", () => {
  const examPage = fs.readFileSync(path.join(REPO_ROOT, "exam-command.html"), "utf8");
  const cloudModule = fs.readFileSync(path.join(REPO_ROOT, "exam-command-cloud.js"), "utf8");
  const source = examPage + "\n" + cloudModule;

  expect(source).toMatch(/function requireExamManageAccess\(\)\s*\{[\s\S]*?examCloudAccess\?\.canManage\s*!==\s*true/);
  for (const functionName of [
    "markDistributionDirty",
    "runDistribution",
    "applyG11ScheduleField",
    "autoAssignSingleCommittee",
    "moveSelectedToNat",
    "commitDutyExchange",
    "handleDeleteAllTeachers",
    "saveScheduleManager",
    "addScheduleExam",
    "updateScheduleStage",
    "addScheduleStage",
    "removeScheduleExam",
    "captureScheduleEditorRows"
  ]) {
    const guardedEntry = new RegExp(
      "function\\s+" + functionName + "\\s*\\([^)]*\\)\\s*\\{\\s*if\\s*\\(!requireExamManageAccess\\(\\)\\)"
    );
    expect(source, functionName + " must guard itself before changing state").toMatch(guardedEntry);
  }
});


test("monitor selection explanation uses explicit stats and release inputs without mutating them", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const teacherStats = [
      {
        id: "reason-teacher",
        subject: "الرياضيات",
        directoryGroup: "math",
        excludedDates: [],
        slots: [],
        hours: 4,
        daysSet: new Set(["2026/12/15", "2026/12/16"]),
        afternoonCount: 1
      },
      {
        id: "other-teacher",
        subject: "اللغة العربية",
        directoryGroup: "arabic",
        excludedDates: [],
        slots: [],
        hours: 2,
        daysSet: new Set(["2026/12/15"]),
        afternoonCount: 0
      }
    ];
    const committee = { uid: "reason-committee", date: "2026/12/20", subjKeys: ["اللغة العربية"] };
    const releaseMap = {};
    const before = teacherStats.map(item => ({
      id: item.id, hours: item.hours, days: [...item.daysSet],
      afternoonCount: item.afternoonCount, slots: item.slots.slice(),
      excludedDates: item.excludedDates.slice()
    }));
    const message = getMonitorSelectionReason({ id: "reason-teacher" }, committee, teacherStats, releaseMap);
    const after = teacherStats.map(item => ({
      id: item.id, hours: item.hours, days: [...item.daysSet],
      afternoonCount: item.afternoonCount, slots: item.slots.slice(),
      excludedDates: item.excludedDates.slice()
    }));
    return { message, before, after };
  });
  expect(result.message).toContain("التخصص متوافق مع اللجنة");
  expect(result.message).toContain("لا يوجد اعتذار في هذا اليوم");
  expect(result.message).toContain("ليس يوم تصحيح للمعلم");
  expect(result.message).toContain("لا يوجد تكليف مراقبة آخر في اليوم");
  expect(result.message).toContain("الساعات: 4.0 مقابل متوسط 3.0");
  expect(result.message).toContain("أيام المراقبة: 2 مقابل متوسط 1.5");
  expect(result.message).toContain("الفترات المتأخرة: 1 مقابل متوسط 0.5");
  expect(result.after).toEqual(result.before);
});


test("fairness diagnostics calculate population variance for hours and days without changing allocation scores", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const metrics = await page.evaluate(() => {
    const stats = [
      { hours: 2, daysSet: new Set(["d1"]), afternoonCount: 0 },
      { hours: 4, daysSet: new Set(["d1", "d2"]), afternoonCount: 1 },
      { hours: 6, daysSet: new Set(["d1", "d2", "d3"]), afternoonCount: 2 }
    ];
    return window.computeFairnessMetrics(
      stats,
      [{ hours: 1 }, { hours: 1 }],
      { violations: [] }
    );
  });

  expect(metrics.hoursVariance).toBe(2.6667);
  expect(metrics.daysVariance).toBe(0.6667);
  expect(metrics.afternoonVariance).toBe(0.6667);
  expect(metrics.hoursPct).toEqual(expect.any(Number));
  expect(metrics.daysPct).toEqual(expect.any(Number));
});

test("clear-excuse and schedule-editor paths guard local state mutation", () => {
  const examPage = fs.readFileSync(path.join(REPO_ROOT, "exam-command.html"), "utf8");

  expect(examPage).toMatch(/getElementById\('btn-clear-excuse'\)\.addEventListener\('click',\s*\(\)\s*=>\s*\{\s*if\s*\(!requireExamManageAccess\(\)\)\s*return/);
  expect(examPage).toMatch(/getElementById\('schedule-stage-list'\)\.addEventListener\('click',\s*event\s*=>\s*\{\s*if\s*\(!requireExamManageAccess\(\)\)\s*return/);
  expect(examPage).toMatch(/function captureScheduleEditorRows\(\)\s*\{\s*if\s*\(!requireExamManageAccess\(\)\)/);
});

test("session handoff is limited to the authorized same-origin popup", () => {
  const integration = fs.readFileSync(path.join(REPO_ROOT, "exam-control-integration.js"), "utf8");
  const examPage = fs.readFileSync(path.join(REPO_ROOT, "exam-command.html"), "utf8");
  const cloudModule = fs.readFileSync(path.join(REPO_ROOT, "exam-command-cloud.js"), "utf8");
  const source = examPage + "\n" + cloudModule;

  expect(integration).toMatch(/function memoryOnlySessionToken\(\)/);
  expect(integration).toMatch(/examControlSessionHandoffWindows\.set\(child/);
  expect(integration).toMatch(/event\.origin !== window\.location\.origin/);
  expect(integration).toMatch(/examControlSessionHandoffWindows\.get\(event\.source\)/);
  expect(integration).toMatch(/window\.open\('about:blank', popupName\)/);
  expect(integration).toMatch(/const popupName = 'exam-control-session-'/);
  expect(integration).toMatch(/new BroadcastChannel\(channelName\)/);
  expect(integration).toMatch(/destination\.hash = 'exam-session=' \+ handoffId/);
  expect(source).toMatch(/requestExamControlSessionFromBroadcastChannel\(\)/);
  expect(source).toMatch(/history\.replaceState\(history\.state, '', location\.pathname \+ location\.search\)/);
  expect(source).toMatch(/requestExamControlSessionFromOpener\(\)/);
  expect(source).toMatch(/event\.source !== window\.opener/);
  expect(source).toMatch(/event\.origin !== window\.location\.origin/);
});

test("exam-control manager header stays within phone, tablet and desktop viewports", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  for (const width of [360, 390, 430, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    const layout = await page.evaluate(() => {
      const toolbar = document.querySelector("header .max-w-7xl.mx-auto.px-4.py-3");
      const controls = toolbar
        ? [...toolbar.querySelectorAll("#btn-run-algo, #btn-print-menu, #btn-theme-toggle, #exam-cloud-status, #btn-exam-refresh, #btn-exam-download-local-recovery, #btn-back-school")]
        : [];
      const overflowCandidates = [...document.querySelectorAll('html, body, body *')].map(element => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          tag: element.tagName,
          id: element.id || '',
          className: typeof element.className === 'string' ? element.className.slice(0,100) : '',
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          offsetWidth: element.offsetWidth,
          minWidth: style.minWidth,
          cssWidth: style.width,
          overflowX: style.overflowX,
          position: style.position,
          display: style.display
        };
      }).filter(item => item.display !== 'none' &&
        (item.right > window.innerWidth + 1 ||
         (item.scrollWidth > window.innerWidth + 10 && item.scrollWidth > item.clientWidth + 2)))
        .sort((a,b) => Math.max(b.right,b.scrollWidth) - Math.max(a.right,a.scrollWidth)).slice(0,24);
      return {
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        toolbarFound: !!toolbar,
        controlsOutside: controls.filter(element => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && (rect.left < -1 || rect.right > window.innerWidth + 1);
        }).map(element => element.id),
        overflowCandidates
      };
    });

    expect(layout.toolbarFound, "header command toolbar must exist at " + width + "px").toBe(true);
    expect(layout.documentWidth, "page must not overflow horizontally at " + width + "px: " + JSON.stringify(layout.overflowCandidates)).toBeLessThanOrEqual(width + 1);
    expect(layout.controlsOutside, "header controls must remain inside the viewport at " + width + "px").toEqual([]);
  }
});

test("a stalled cloud save times out, keeps its local payload and releases the saving lock", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", holdFirstSaveWithoutResponse: true });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#exam-cloud-status")).toContainText("تعذر الحفظ", { timeout: 25000 });
  await expect(page.locator("#toast-container")).toContainText("انتهت مهلة الاتصال", { timeout: 5000 });
  await expect.poll(() => page.evaluate(() => ({
    saving: !!examCloudSaving,
    pending: !!examCloudPendingPayload,
    error: examCloudLastError?.code || null
  })), { timeout: 5000 }).toEqual({
    saving: false,
    pending: true,
    error: "EXAM_CLOUD_TIMEOUT"
  });
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(1);
});

test("distribution approval timeout releases the manager lock and keeps the approved snapshot pending locally", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  // Keep the legacy v5 fixture so StorageManager performs the normal migration
  // and supplies every required v6 field before this browser test reaches approval.
  payload.teachers = {
    omani: Array.from({ length: 80 }, (_, index) => ({
      id: "approval-timeout-monitor-" + (index + 1),
      name: "مراقب اعتماد " + (index + 1),
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      classificationNeedsReview: false,
      nationalityNeedsReview: false,
      excludedDates: []
    })),
    expat: []
  };
  payload.assignments = null;
  payload.distributionDirty = true;

  const calls = await openExam(page, {
    role: "admin",
    payload,
    holdFirstSaveWithoutResponse: true
  });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.locator("#edm-auto-run").click();
  await expect(page.locator("#edm-proposal-notice")).toBeVisible({ timeout: 30000 });
  await expect(page.locator("#edm-proposal-approve")).toBeEnabled();

  await page.locator("#edm-proposal-approve").click();
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();

  await expect.poll(
    () => calls.filter(call => call.action === "save_state").length,
    { timeout: 15000 }
  ).toBe(1);
  await expect(page.locator("#toast-container")).toContainText("انتهت مهلة الاتصال", { timeout: 25000 });
  await expect(page.locator("#edm-save-status")).toContainText("انتهت مهلة الاتصال", { timeout: 5000 });
  await expect(page.locator("#edm-auto-run")).toBeEnabled({ timeout: 5000 });

  const result = await page.evaluate(() => ({
    cloudSaving: !!examCloudSaving,
    pendingCloudPayload: !!examCloudPendingPayload,
    cloudError: examCloudLastError?.code || null,
    approvedAssignments: Array.isArray(state.assignments) ? state.assignments.length : 0,
    proposalCleared: state.pendingDistributionProposal === null,
    managerUnlocked: document.getElementById("edm-auto-run")?.disabled === false
  }));
  expect(result).toEqual({
    cloudSaving: false,
    pendingCloudPayload: true,
    cloudError: "EXAM_CLOUD_TIMEOUT",
    approvedAssignments: expect.any(Number),
    proposalCleared: true,
    managerUnlocked: true
  });
  expect(result.approvedAssignments).toBeGreaterThan(0);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(1);
});

test("failed cloud save is retained and retried with the same revision when the browser returns online", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", failFirstSave: true });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#exam-cloud-status")).toContainText("تعذر الحفظ", { timeout: 10000 });

  const firstSave = calls.find(call => call.action === "save_state");
  expect(firstSave).toBeTruthy();
  expect(firstSave.expected_revision).toBe(4);
  expect(firstSave.payload.schemaVersion).toBe(6);

  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  await expect(page.locator("#exam-cloud-status")).toContainText("تم الحفظ السحابي", { timeout: 10000 });
  const saves = calls.filter(call => call.action === "save_state");
  expect(saves).toHaveLength(2);
  expect(saves[1].expected_revision).toBe(4);
  expect(saves[1].payload).toEqual(firstSave.payload);

  const localCache = await page.evaluate(() => JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "null"));
  expect(localCache?.baseRevision).toBe(5);
});


test("failed monitor replacement restores assignments, locks and standby pins without saving a partial change", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ), { timeout: 15000 }).toBe(true);

  const savesBeforeEdit = calls.filter(call => call.action === "save_state").length;
  await page.locator('.nav-tab[data-tab="home"]').click();
  await page.locator('#tab-home button.stage-card[data-open-stage="grade9"]').click();
  await page.locator("#stage-exams-grid [data-open-committee]").first().click();
  await expect(page.locator("#modal-committee")).toBeVisible();
  await page.locator('#modal-committee [data-comm-pick="1"]').click();
  await expect(page.locator("#modal-swap")).toBeVisible();
  const enabledSwapCandidates = page.locator("#modal-swap-list [data-confirm-swap]:not([disabled])");
  await expect(enabledSwapCandidates).not.toHaveCount(0);

  const before = await page.evaluate(() => ({
    assignments: state.assignments.map(item => ({
      uid: item.uid,
      inv1Id: item.inv1?.id || null,
      inv2Id: item.inv2?.id || null
    })),
    lockedCommittees: JSON.parse(JSON.stringify(state.lockedCommittees || {})),
    standbyManualByPeriod: JSON.parse(JSON.stringify(state.standbyManualByPeriod || {}))
  }));

  const hookInstalled = await page.evaluate(() => {
    if (typeof window.recomputeDerivedState !== "function") return false;
    const original = window.recomputeDerivedState;
    let forceOneFailure = true;
    window.recomputeDerivedState = function (...args) {
      const result = original.apply(this, args);
      if (forceOneFailure) {
        forceOneFailure = false;
        state.lastValidation = { ...(state.lastValidation || {}), ok: false };
      }
      return result;
    };
    return true;
  });
  expect(hookInstalled, "the browser fixture must be able to force a post-edit validation failure").toBe(true);

  await page.locator("#modal-swap-list [data-confirm-swap]:not([disabled])").first().click();
  await expect(page.locator("#toast-container")).toContainText("أُعيدت التكليفات كما كانت", { timeout: 10000 });

  const after = await page.evaluate(() => ({
    assignments: state.assignments.map(item => ({
      uid: item.uid,
      inv1Id: item.inv1?.id || null,
      inv2Id: item.inv2?.id || null
    })),
    lockedCommittees: JSON.parse(JSON.stringify(state.lockedCommittees || {})),
    standbyManualByPeriod: JSON.parse(JSON.stringify(state.standbyManualByPeriod || {}))
  }));

  expect(after).toEqual(before);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeEdit);
});

test("manual standby pin is honored and prevents same-day monitor allocation", async ({ page }) => {
  const payload = {
    ...buildDutySwapFixture(),
    standbyManualByPeriod: {
      "2026/12/20|1": ["duty-swap-teacher-10"]
    }
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2 &&
    Array.isArray(call.payload.standbyManualByPeriod?.["2026/12/20|1"])
  ), { timeout: 15000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ).at(-1).payload;
  const firstDayAssignment = saved.assignments.find(item => item.uid === "duty-day-one_c1");

  expect(saved.standbyManualByPeriod["2026/12/20|1"]).toContain("duty-swap-teacher-10");
  expect([firstDayAssignment.inv1Id, firstDayAssignment.inv2Id]).not.toContain("duty-swap-teacher-10");
  await expect(page.locator("#daily-summary-list > div").filter({ hasText: "الأحد" }))
    .toContainText("معلم تبديل 10");
  await expect(page.locator("#policy-standby-count")).toHaveText("2 من 2");
});

function buildStandbyHighestWorkloadPayload() {
  const payload = buildDutySwapFixture();
  payload.examSchedule.push({
    id: "duty-day-three",
    stageId: "grade9",
    grade: "تاسع",
    day: "الثلاثاء",
    date: "2026/12/22",
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
    hours: 2,
    subject: "اختبار ثالث",
    subjKeys: ["اختبار ثالث"]
  });
  // Lock two earlier days to the same pair. They accumulate four monitoring
  // hours each, then become eligible again on Tuesday for standby selection.
  payload.lockedCommittees = {
    "duty-day-one_c1": {
      inv1Id: "duty-swap-teacher-1",
      inv2Id: "duty-swap-teacher-2"
    },
    "duty-day-two_c1": {
      inv1Id: "duty-swap-teacher-1",
      inv2Id: "duty-swap-teacher-2"
    }
  };
  return payload;
}

test("standby selection prioritizes the highest accumulated monitoring hours among eligible teachers", async ({ page }) => {
  const payload = buildStandbyHighestWorkloadPayload();
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 3
  ), { timeout: 15000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 3
  ).at(-1).payload;
  expect(saved.assignments.map(item => item.uid).sort()).toEqual([
    "duty-day-one_c1",
    "duty-day-three_c1",
    "duty-day-two_c1"
  ]);

  // Teachers 1 and 2 each carry two prior two-hour monitor duties. They are
  // eligible on Tuesday, while teachers 5 and 6 have no monitoring hours.
  const tuesday = page.locator("#daily-summary-list > div").filter({ hasText: "الثلاثاء" });
  await expect(tuesday).toContainText(/معلم تبديل 1|معلم تبديل 2/);
  await expect(tuesday).not.toContainText(/معلم تبديل [5-9]|معلم تبديل 10/);
  await expect(tuesday).toContainText("الاحتياط (1 / 1)");
});

test("failed cross-day monitor exchange restores both assignments, locks and standby state without a partial save", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ), { timeout: 15000 }).toBe(true);

  const savesBeforeEdit = calls.filter(call => call.action === "save_state").length;
  await page.locator('.nav-tab[data-tab="home"]').click();
  await page.locator('#tab-home button.stage-card[data-open-stage="grade9"]').click();
  await page.locator("#stage-exams-grid [data-open-committee]").first().click();
  await expect(page.locator("#modal-committee")).toBeVisible();
  await page.locator('#modal-committee [data-day-exchange-pick="1"]').click();
  await expect(page.locator("#modal-duty-exchange")).toBeVisible();
  await expect(page.locator('#modal-duty-exchange-list [data-confirm-duty-exchange][data-exchange-role="1"]')).toHaveCount(1);

  const before = await page.evaluate(() => ({
    assignments: state.assignments.map(item => ({
      uid: item.uid,
      inv1Id: item.inv1?.id || null,
      inv2Id: item.inv2?.id || null
    })),
    lockedCommittees: JSON.parse(JSON.stringify(state.lockedCommittees || {})),
    standbyManualByPeriod: JSON.parse(JSON.stringify(state.standbyManualByPeriod || {}))
  }));

  const hookInstalled = await page.evaluate(() => {
    if (typeof window.recomputeDerivedState !== "function") return false;
    const original = window.recomputeDerivedState;
    let forceOneFailure = true;
    window.recomputeDerivedState = function (...args) {
      const result = original.apply(this, args);
      if (forceOneFailure) {
        forceOneFailure = false;
        state.lastValidation = { ...(state.lastValidation || {}), ok: false };
      }
      return result;
    };
    return true;
  });
  expect(hookInstalled, "the browser fixture must be able to force a post-exchange validation failure").toBe(true);

  await page.locator('#modal-duty-exchange-list [data-confirm-duty-exchange][data-exchange-role="1"]').click();
  await expect(page.locator("#toast-container")).toContainText("لم تتغير التكليفات", { timeout: 10000 });

  const after = await page.evaluate(() => ({
    assignments: state.assignments.map(item => ({
      uid: item.uid,
      inv1Id: item.inv1?.id || null,
      inv2Id: item.inv2?.id || null
    })),
    lockedCommittees: JSON.parse(JSON.stringify(state.lockedCommittees || {})),
    standbyManualByPeriod: JSON.parse(JSON.stringify(state.standbyManualByPeriod || {}))
  }));

  expect(after).toEqual(before);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeEdit);
});

test("failed backup import leaves the current teacher directory unchanged", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const malformedBackup = {
    ...EMPTY_EXAM_PAYLOAD,
    teachers: { omani: [null], expat: [] }
  };
  await page.locator("#input-import-json").setInputFiles({
    name: "malformed-exam-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(malformedBackup))
  });
  await expect(page.locator("#toast-container")).toContainText("هيكل ملف النسخة الاحتياطية غير مكتمل");

  const teachersAfterFailedImport = await page.evaluate(() => state.teachers);
  expect(teachersAfterFailedImport).toEqual({ omani: [], expat: [] });
});

test("legacy v5 backup import preserves current assignments and distribution timestamp", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const teacher = {
    id: "legacy-backup-preserved-teacher",
    name: "معلم محفوظ",
    nat: "عماني",
    subject: "الرياضيات",
    excludedDates: []
  };
  const before = await page.evaluate((teacherRecord) => {
    state.teachers = { omani: [teacherRecord], expat: [] };
    const committees = getActiveCommittees();
    state.assignments = committees.map((committee, index) => ({
      ...committee,
      inv1: index === 0 ? { ...teacherRecord } : null,
      inv2: null
    }));
    state.lastDistributedAt = "2026-12-01T07:30:00.000Z";
    return {
      assignments: JSON.parse(JSON.stringify(state.assignments.map(committee => ({
        uid: committee.uid,
        inv1Id: committee.inv1?.id || null,
        inv2Id: committee.inv2?.id || null
      })))),
      lastDistributedAt: state.lastDistributedAt
    };
  }, teacher);

  const legacyBackup = {
    ...EMPTY_EXAM_PAYLOAD,
    teachers: { omani: [teacher], expat: [] },
    assignments: null,
    lastDistributedAt: null
  };
  await page.locator("#input-import-json").setInputFiles({
    name: "legacy-v5-exam-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(legacyBackup))
  });
  await expect(page.locator("#toast-container")).toContainText("تم استيراد النسخة الاحتياطية الكاملة بنجاح!");

  const after = await page.evaluate(() => ({
    assignments: JSON.parse(JSON.stringify((state.assignments || []).map(committee => ({
      uid: committee.uid,
      inv1Id: committee.inv1?.id || null,
      inv2Id: committee.inv2?.id || null
    })))),
    lastDistributedAt: state.lastDistributedAt
  }));
  expect(after).toEqual(before);
});

test("malformed nested backup collections are rejected before changing exam state", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const before = await page.evaluate(() => JSON.parse(JSON.stringify({
    teachers: state.teachers,
    examSchedule: state.examSchedule,
    examStages: state.examStages,
    g11Selection: state.g11Selection,
    assignments: state.assignments
  })));

  for (const [name, invalidFields] of [
    ["invalid-g11-selection.json", { g11Selection: { malformed: "not-an-array" } }],
    ["invalid-assignments.json", { assignments: [null] }]
  ]) {
    await expect(page.locator("#toast-container")).not.toContainText("هيكل ملف النسخة الاحتياطية غير مكتمل");
    await page.locator("#input-import-json").setInputFiles({
      name,
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ ...EMPTY_EXAM_PAYLOAD, ...invalidFields }))
    });
    await expect(page.locator("#toast-container")).toContainText("هيكل ملف النسخة الاحتياطية غير مكتمل");
    const after = await page.evaluate(() => JSON.parse(JSON.stringify({
      teachers: state.teachers,
      examSchedule: state.examSchedule,
      examStages: state.examStages,
      g11Selection: state.g11Selection,
      assignments: state.assignments
    })));
    expect(after).toEqual(before);
  }
});


test("Exam Control date utilities preserve Oman-local dates and strict time parsing", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const values = await page.evaluate(() => {
    const today = commandTimelineTodayKey();
    const printToday = omanDateInputValue(0);
    const printTomorrow = omanDateInputValue(1);
    const parsedToday = new Date(printToday + "T12:00:00Z");
    parsedToday.setUTCDate(parsedToday.getUTCDate() + 1);
    const expectedTomorrow = parsedToday.getUTCFullYear() + "-" +
      String(parsedToday.getUTCMonth() + 1).padStart(2, "0") + "-" +
      String(parsedToday.getUTCDate()).padStart(2, "0");
    return {
      normalizedDate: commandTimelineDateKey("2026-12-09"),
      malformedDate: commandTimelineDateKey("bad"),
      today,
      printToday,
      printTomorrow,
      expectedTomorrow,
      dateLabel: commandTimelineDateLabel("2026/12/09"),
      timelineMinutes: commandTimelineTimeMinutes("08:30"),
      invalidTimelineMinutes: commandTimelineTimeMinutes("bad"),
      scheduleDay: scheduleDateDay("2026/12/09"),
      scheduleMinutes: scheduleTimeMinutes("08:30"),
      invalidScheduleMinutes: scheduleTimeMinutes("8:30"),
      inputDateKey: dateInputToKey("2026-12-09"),
      formattedSync: formatExamCloudLastSync("2026-12-09T08:30:00.000Z"),
      missingSync: formatExamCloudLastSync("not-a-date")
    };
  });
  expect(values.normalizedDate).toBe("2026/12/09");
  expect(values.malformedDate).toBe("");
  expect(values.today).toMatch(/^\d{4}\/\d{2}\/\d{2}$/);
  expect(values.printToday).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(values.printTomorrow).toBe(values.expectedTomorrow);
  expect(values.today).toBe(values.printToday.replace(/-/g, "/"));
  expect(values.dateLabel).not.toBe("");
  expect(values.timelineMinutes).toBe(510);
  expect(Number.isNaN(values.invalidTimelineMinutes)).toBe(true);
  expect(values.scheduleDay).not.toBe("");
  expect(values.scheduleMinutes).toBe(510);
  expect(Number.isNaN(values.invalidScheduleMinutes)).toBe(true);
  expect(values.inputDateKey).toBe("2026/12/09");
  expect(values.formattedSync).toContain("آخر مزامنة:");
  expect(values.formattedSync).not.toBe("لم تتم مزامنة سابقة");
  expect(values.missingSync).toBe("لم تتم مزامنة سابقة");
});


test("committees viewer hosts the daily timeline, displays only scheduled dates and preserves all exam data", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-12T06:00:00.000Z") }); // 10:00 in Muscat
  await page.addInitScript(() => {
    HTMLInputElement.prototype.showPicker = function () {
      this.dataset.showPickerCalled = "true";
    };
  });
  await page.emulateMedia({ colorScheme: "dark" });
  const calls = await openExam(page, { role: "admin", url: APP_URL + "?mode=viewer" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#exam-viewer-root")).toBeVisible();
  await expect(page.locator("#cmd-live-timeline")).toBeVisible();
  await expect(page.locator("#exam-viewer-period-controls")).toBeVisible();

  const placement = await page.evaluate(() => ({
    timelineInsideViewer: document.getElementById("exam-viewer-root").contains(document.getElementById("cmd-live-timeline")),
    timelineBeforePeriod: !!(document.getElementById("cmd-live-timeline").compareDocumentPosition(
      document.getElementById("exam-viewer-period-controls")
    ) & Node.DOCUMENT_POSITION_FOLLOWING),
    hasDuplicateHeading: [...document.querySelectorAll("#exam-viewer-root main h2")]
      .some(node => node.textContent.includes("استعراض لجان الاختبارات")),
    hasOldTimelineDescription: document.getElementById("cmd-live-timeline").textContent.includes("عرض زمني للمراحل")
  }));
  expect(placement).toEqual({
    timelineInsideViewer: true,
    timelineBeforePeriod: true,
    hasDuplicateHeading: false,
    hasOldTimelineDescription: false
  });

  const dates = await page.evaluate(() => ({
    today: commandTimelineTodayKey(),
    expected: [...new Set(getActiveCommittees().map(item => commandTimelineDateKey(item.date)).filter(Boolean))].sort(),
    actual: [...document.querySelectorAll("#cmd-live-days [data-live-date]")].map(button => button.dataset.liveDate),
    currentInSchedule: getActiveCommittees().some(item => commandTimelineDateKey(item.date) === commandTimelineTodayKey())
  }));
  expect(dates.expected.length).toBeGreaterThan(0);
  expect(dates.actual).toEqual(dates.expected);
  if (!dates.currentInSchedule) expect(dates.actual).not.toContain(dates.today);
  expect(dates.actual).not.toContain("2026/12/12");

  const statuses = await page.evaluate(() => {
    const previous = activeCommandTimelineDate;
    const today = commandTimelineTodayKey();
    const sample = ["2026/12/11", "2026/12/12", "2026/12/13"].map((date, index) => ({
      date, stageId: "grade9", grade: state.examStages[0].label,
      startMin: 510, endMin: 600, start: "08:30", end: "10:00",
      subject: "الرياضيات", uid: "timeline-state-" + index, committeeNum: index + 1,
      committeeLabel: "لجنة " + (index + 1), classLabel: "9/" + (index + 1)
    }));
    renderCommandTimeline(sample);
    const result = [...document.querySelectorAll("#cmd-live-days [data-live-date]")].map(button => ({
      date: button.dataset.liveDate,
      state: button.dataset.examDayState
    }));
    activeCommandTimelineDate = previous;
    renderCommandTimeline(getActiveCommittees());
    return { today, result };
  });
  expect(statuses.today).toBe("2026/12/12");
  expect(statuses.result).toEqual([
    { date: "2026/12/11", state: "completed" },
    { date: "2026/12/12", state: "today" },
    { date: "2026/12/13", state: "upcoming" }
  ]);

  expect(await page.evaluate(() => [
    examArabicCommitteeCountLabel(6),
    examArabicCommitteeCountLabel(8),
    examArabicCommitteeCountLabel(21)
  ])).toEqual(["6 لجان", "8 لجان", "21 لجنة"]);

  const laneCount = await page.locator("#cmd-live-lanes .cmd-live-lane").count();
  const configuredStageCount = await page.evaluate(() => state.examStages.length);
  expect(laneCount).toBe(configuredStageCount);
  const dayButtons = page.locator("#cmd-live-days [data-live-date]");
  expect(await dayButtons.count()).toBe(dates.expected.length);

  const firstScheduledDate = dates.expected[0];
  await page.locator('#cmd-live-days [data-live-date="' + firstScheduledDate + '"]').click();
  const firstSlotButton = page.locator("#cmd-live-lanes [data-live-slot]").first();
  await expect(firstSlotButton).toBeVisible();
  const firstSlotId = await firstSlotButton.getAttribute("data-live-slot");
  const expectedSlotCommitteeCount = await page.evaluate(slotId =>
    commandTimelineSlots.get(slotId).committees.length, firstSlotId);
  const savesBeforeModal = calls.filter(call => call.action === "save_state").length;
  await firstSlotButton.click();
  await expect(page.locator("#cmd-live-slot-modal")).toBeVisible();
  await expect(page.locator("#cmd-live-slot-list article")).toHaveCount(expectedSlotCommitteeCount);
  const detailButton = page.locator("#cmd-live-slot-list [data-timeline-open-committee]").first();
  await expect(detailButton).toBeVisible();
  await detailButton.click();
  await expect(page.locator("#cmd-live-slot-modal")).toBeHidden();
  await expect(page.locator("#exam-viewer-modal")).toBeVisible();
  await page.locator("#exam-viewer-modal-close").click();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeModal);

  await page.locator('#exam-viewer-date-filters [data-view-date="range"]').click();
  await expect(page.locator("#exam-viewer-range-panel")).toBeVisible();
  const rangeValues = await page.evaluate(() => ({
    from: document.getElementById("exam-viewer-date-from").value,
    to: document.getElementById("exam-viewer-date-to").value,
    expectedFrom: [...new Set(getExamViewerRecords().map(item => examViewerDateKey(item.date)).filter(Boolean))].sort()[0].replace(/\//g, "-"),
    expectedTo: examViewerTodayKey(0).replace(/\//g, "-")
  }));
  expect(rangeValues.from).toBe(rangeValues.expectedFrom);
  expect(rangeValues.to).toBe(rangeValues.expectedTo);
  await page.locator("#exam-viewer-date-from").click();
  await expect(page.locator("#exam-viewer-date-from")).toHaveAttribute("data-show-picker-called", "true");

  const classCode = await page.evaluate(() => {
    const record = getExamViewerRecords().find(item => examViewerGradeKey(item.grade) === "grade9");
    const card = record && document.querySelector('[data-view-committee="' + record.uid + '"] .exam-viewer-class-code');
    const code = card && card.querySelector(".exam-class-label-ltr");
    if (!code) return null;
    const grade = code.querySelector(".exam-class-grade").getBoundingClientRect();
    const slash = code.querySelector(".exam-class-separator").getBoundingClientRect();
    const section = code.querySelector(".exam-class-section").getBoundingClientRect();
    return {
      text: code.textContent,
      code: code.dataset.classCode,
      gradeLeft: grade.left,
      slashLeft: slash.left,
      sectionLeft: section.left
    };
  });
  expect(classCode).not.toBeNull();
  expect(classCode.text).toBe("9/1");
  expect(classCode.code).toBe("9/1");
  expect(classCode.gradeLeft).toBeLessThan(classCode.slashLeft);
  expect(classCode.slashLeft).toBeLessThan(classCode.sectionLeft);

  const gradeHeader = await page.locator("#exam-viewer-list [data-view-grade-section='grade9'] .exam-viewer-grade-heading").first().evaluate(element => ({
    title: element.querySelector(".exam-viewer-grade-title")?.textContent || "",
    icon: element.querySelector(".exam-viewer-grade-icon")?.textContent || "",
    fontSize: getComputedStyle(element.querySelector(".exam-viewer-grade-title")).fontSize
  }));
  expect(gradeHeader.title).toContain("لجان صف التاسع");
  expect(gradeHeader.icon).toBe("🌿");
  expect(Number.parseFloat(gradeHeader.fontSize)).toBeGreaterThanOrEqual(20);

  const before = await page.evaluate(() => JSON.stringify({
    examSchedule: state.examSchedule,
    examStages: state.examStages,
    assignments: state.assignments || null,
    lockedCommittees: state.lockedCommittees || {},
    distributionVersion: state.distributionVersion,
    distributionDirty: state.distributionDirty
  }));
  expect(calls.some(call => call.action === "save_state")).toBe(false);
  expect(calls.filter(call => call.action === "get_state")).toHaveLength(1);

  const visualOutput = path.join(process.cwd(), "test-results", "exam-control-visual-check");
  fs.mkdirSync(visualOutput, { recursive: true });
  await page.locator("#exam-viewer-modal").evaluate(element => element.classList.add("hidden"));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: path.join(visualOutput, "committees-viewer-light.png"), fullPage: true, animations: "disabled" });
  await page.locator("#exam-viewer-theme-toggle").click();
  await expect(page.locator("body")).not.toHaveClass(/theme-light/);
  await expect(page.locator("#exam-viewer-theme-toggle")).toHaveText("☀️");
  await page.screenshot({ path: path.join(visualOutput, "committees-viewer-dark.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(visualOutput, "committees-viewer-mobile-dark.png"), fullPage: true, animations: "disabled" });
  await page.locator("#exam-viewer-theme-toggle").click();
  await expect(page.locator("body")).toHaveClass(/theme-light/);
  await page.screenshot({ path: path.join(visualOutput, "committees-viewer-mobile-light.png"), fullPage: true, animations: "disabled" });
  const widths = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    viewport: window.innerWidth
  }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport + 1);

  const after = await page.evaluate(() => JSON.stringify({
    examSchedule: state.examSchedule,
    examStages: state.examStages,
    assignments: state.assignments || null,
    lockedCommittees: state.lockedCommittees || {},
    distributionVersion: state.distributionVersion,
    distributionDirty: state.distributionDirty
  }));
  expect(after).toBe(before);
});
test("exam command defaults to light mode and changes themes only after an explicit user choice", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("body")).toHaveClass(/theme-light/);
  expect(await page.evaluate(() => localStorage.getItem("exam_invigilation_theme"))).toBeNull();

  await page.emulateMedia({ colorScheme: "dark" });
  // The requested first-use default stays light even if the operating system prefers dark.
  await expect(page.locator("body")).toHaveClass(/theme-light/);
  expect(await page.evaluate(() => localStorage.getItem("exam_invigilation_theme"))).toBeNull();

  await page.locator("#btn-theme-toggle").click();
  await expect(page.locator("body")).not.toHaveClass(/theme-light/);
  expect(await page.evaluate(() => localStorage.getItem("exam_invigilation_theme"))).toBe("dark");
  await page.locator("#btn-theme-toggle").click();
  await expect(page.locator("body")).toHaveClass(/theme-light/);
  expect(await page.evaluate(() => localStorage.getItem("exam_invigilation_theme"))).toBe("light");

  await page.locator('#tab-home [data-open-stage="grade11"]').click();
  const activeGrade11Tab = page.locator('#tab-stage .stage-switch-btn[data-open-stage="grade11"]');
  await expect(activeGrade11Tab).toBeVisible();
  const lightStageContrast = await page.evaluate(() => ({
    heading: getComputedStyle(document.getElementById("stage-title")).color,
    action: getComputedStyle(document.querySelector('#tab-stage .stage-switch-btn[data-open-stage="grade11"]')).color,
    background: getComputedStyle(document.querySelector('#tab-stage .stage-switch-btn[data-open-stage="grade11"]')).backgroundImage
  }));
  expect(lightStageContrast.heading).toBe("rgb(23, 37, 54)");
  expect(lightStageContrast.action).toBe("rgb(43, 33, 9)");
  expect(lightStageContrast.background).toContain("linear-gradient");

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("body")).toHaveClass(/theme-light/);
});

test("the exam command release invalidates the installed app shell cache", () => {
  const serviceWorker = fs.readFileSync(path.join(REPO_ROOT, "sw.js"), "utf8");
  expect(serviceWorker).toMatch(/const CACHE_NAME = 'abudujana-app-v[0-9]+'/);
  expect(serviceWorker).not.toMatch(/const CACHE_NAME = 'abudujana-app-v107'/);
  expect(serviceWorker).toContain("'./exam-command.html'");
  expect(serviceWorker).toContain("const RUNTIME_CACHE = 'abudujana-static-v100'");
});

test("teacher data edits before the first allocation mark the distribution dirty and persist", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: [{
      id: "pre-allocation-nationality",
      name: "معلم لم يوزع بعد",
      nat: "غير محدد",
      nationalityNeedsReview: true,
      subject: "الرياضيات",
      excludedDates: []
    }],
    expat: []
  };

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator('[data-tab="teachers"]').click();

  const nationalityButton = page.locator('#tbody-manage-teachers [data-toggle-nat="pre-allocation-nationality"]');
  await expect(nationalityButton).toContainText("حدد الجنسية");
  const before = await page.evaluate(() => ({
    dirty: state.distributionDirty,
    assignments: state.assignments,
    auditCount: state.auditLog.length
  }));
  expect(before.dirty).toBe(false);
  expect(before.assignments).toBeNull();

  const savesBeforeEdit = calls.filter(call => call.action === "save_state").length;
  await nationalityButton.click();

  await expect.poll(() => page.evaluate(() => state.distributionDirty)).toBe(true);
  const after = await page.evaluate(() => ({
    dirty: state.distributionDirty,
    nationality: [...state.teachers.omani, ...state.teachers.expat].find(t => t.id === "pre-allocation-nationality")?.nat,
    nationalityNeedsReview: [...state.teachers.omani, ...state.teachers.expat].find(t => t.id === "pre-allocation-nationality")?.nationalityNeedsReview,
    auditCount: state.auditLog.length
  }));
  expect(after.dirty).toBe(true);
  expect(after.nationality).toBe("عماني");
  expect(after.nationalityNeedsReview).toBe(false);
  expect(after.auditCount).toBeGreaterThan(before.auditCount);
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBeGreaterThan(savesBeforeEdit);
});


test("distribution action opens date summaries and does not allocate or write state", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  // Use the legacy v5 fixture so StorageManager upgrades the canonical built-in schedule.
  payload.assignments = null;

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#edm-period-summary")).toBeVisible();
  await expect(page.locator("#edm-date-list [data-edm-date]").first()).toBeVisible();

  const stateAfterOpen = await page.evaluate(() => ({
    assignments: state.assignments,
    dates: [...document.querySelectorAll("#edm-date-list [data-edm-date]")].map(item => item.dataset.edmDate),
    saves: window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length
  }));
  expect(stateAfterOpen.assignments).toBeNull();
  expect(stateAfterOpen.dates.length).toBeGreaterThan(1);
  expect(stateAfterOpen.saves).toBe(savesBefore);

  await page.locator("#edm-date-list [data-edm-date]").first().click();
  await expect(page.locator("#edm-details-panel")).toBeVisible();
  await expect(page.locator("#edm-committee-body tr").first()).toBeVisible();
  await expect(page.locator("#edm-committee-body")).toContainText("لم يعيّن");
  await expect(page.locator("#edm-auto-run")).toBeVisible();
  expect(await page.locator("#edm-committee-body tr").count()).toBeGreaterThan(1);
  expect(calls.filter(call => call.action === "save_state").length).toBe(savesBefore);
});



test("custom stage identifiers resolve through their canonical Arabic grade labels", async ({ page }) => {
  const calls = await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await waitForExamCloudBootSync(page);
  const savesBeforeInspection = calls.filter(call => call.action === "save_state").length;
  const stages = [
    { id: "custom-nine", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9 },
    { id: "custom-ten", label: "عاشر", sections: 1, committeeNumbers: [7], sortOrder: 10 },
    { id: "custom-twelve", label: "ثاني عشر", sections: 1, committeeNumbers: [22], sortOrder: 12 }
  ];
  await page.evaluate(value => { state.examStages = value; }, stages);
  const result = await page.evaluate(() => {
    const teacher = { id: "legacy-custom-scope", name: "معلم قديم" };
    return {
      nine: teacherServesReleaseStage(teacher, "custom-nine"),
      ten: teacherServesReleaseStage(teacher, "custom-ten"),
      twelve: teacherServesReleaseStage(teacher, "custom-twelve")
    };
  });
  expect(result).toEqual({ nine: true, ten: true, twelve: false });
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeInspection);
});


test("stage-specific correction release cannot fall back to legacy subject keys for out-of-scope teachers", async ({ page }) => {
  const calls = await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await waitForExamCloudBootSync(page);
  const savesBeforeInspection = calls.filter(call => call.action === "save_state").length;
  const result = await page.evaluate(() => {
    state.examStages = [{ id: "grade12", label: "ثاني عشر" }];
    const legacy = {
      id: "legacy-science-nine-to-eleven",
      name: "معلم علوم قديم",
      subject: "العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)",
      directoryGroup: "science"
    };
    const optedIn = {
      ...legacy,
      id: "science-grade-twelve",
      stageIds: ["grade12"]
    };
    const releaseMap = {
      "2026/12/21": new Set([
        "__release_group__:science|grade12",
        "العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)",
        "الفيزياء",
        "الكيمياء"
      ])
    };
    return {
      legacyServesTwelve: teacherServesReleaseStage(legacy, "grade12"),
      optedInServesTwelve: teacherServesReleaseStage(optedIn, "grade12"),
      legacyReleased: ConstraintValidator.isGradingReleaseDay(legacy, "2026/12/21", releaseMap),
      optedInReleased: ConstraintValidator.isGradingReleaseDay(optedIn, "2026/12/21", releaseMap)
    };
  });
  expect(result).toEqual({
    legacyServesTwelve: false,
    optedInServesTwelve: true,
    legacyReleased: false,
    optedInReleased: true
  });
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeInspection);
});


test("Grade 12 teachers require an explicit stage opt-in while legacy teachers stay in grades 9–11", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: Array.from({ length: 3 }, (_, index) => ({
      id: "grade12-scope-" + (index + 1),
      name: "مراقب نطاق " + (index + 1),
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      classificationNeedsReview: false,
      nationalityNeedsReview: false,
      excludedDates: []
    })),
    expat: []
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await waitForExamCloudBootSync(page);
  const savesBeforeInspection = calls.filter(call => call.action === "save_state").length;

  const eligibility = await page.evaluate(() => {
    const legacy = [...state.teachers.omani, ...state.teachers.expat].map(item => ({ ...item }));
    const committee = {
      uid: "grade12-scope-committee",
      examId: "grade12-scope-exam",
      date: "2026/12/20",
      day: "الأحد",
      stageId: "grade12",
      grade: "ثاني عشر",
      committeeNum: 22,
      committeeLabel: "لجنة 22",
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"],
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      periodId: "1"
    };
    state.examStages = [{ id: "grade12", label: "ثاني عشر", sortOrder: 12, committeeNumbers: [22] }];
    state.lockedCommittees = {};
    state.standbyManualByPeriod = {};
    state.teachers = { omani: legacy, expat: [] };
    refreshActiveStandbyPeriodKeys([committee]);

    const legacyResult = AllocationEngine.runStrategy([committee], legacy, {}, "date_asc");
    const opted = legacy.map(item => ({ ...item, stageIds: ["grade12"] }));
    state.teachers = { omani: opted, expat: [] };
    const optedResult = AllocationEngine.runStrategy([committee], opted, {}, "date_asc");
    return {
      legacyEligible: legacy.map(item => teacherServesReleaseStage(item, "grade12")),
      legacyDistributionOk: legacyResult.ok === true,
      optedEligible: opted.map(item => teacherServesReleaseStage(item, "grade12")),
      optedDistributionOk: optedResult.ok === true,
      optedStandbyOk: optedResult.standbyPlan?.ok === true,
      allSeatsDistinct: !!optedResult.committees?.[0]?.inv1 && !!optedResult.committees?.[0]?.inv2 &&
        optedResult.committees[0].inv1.id !== optedResult.committees[0].inv2.id
    };
  });

  console.log("[GRADE12 STANDBY DIAGNOSTIC] " + JSON.stringify({
    eligibility,
    stage: "grade12",
    standby: await page.evaluate(() => ({
      stages: state.examStages,
      group: getStandbyPeriodGroups([{
        uid: "grade12-scope-committee", date: "2026/12/20", stageId: "grade12",
        grade: "ثاني عشر", periodId: "1", startMin: 480, endMin: 600
      }]),
      teacherStages: [...state.teachers.omani, ...state.teachers.expat].map(t => ({
        id: t.id, stageIds: t.stageIds, serves: teacherServesReleaseStage(t, "ثاني عشر")
      }))
    }))
  }));
  expect(eligibility.legacyEligible).toEqual([false, false, false]);
  expect(eligibility.legacyDistributionOk).toBe(false);
  expect(eligibility.optedEligible).toEqual([true, true, true]);
  expect(eligibility.optedDistributionOk).toBe(true);
  expect(eligibility.optedStandbyOk).toBe(true);
  expect(eligibility.allSeatsDistinct).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeInspection);
});


test("teacher stage checkboxes persist an explicit Grade 12 opt-in", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: [{
      id: "stage-scope-editor",
      name: "معلم نطاق المراحل",
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      classificationNeedsReview: false,
      nationalityNeedsReview: false,
      excludedDates: []
    }],
    expat: []
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator('[data-tab="teachers"]').click();

  const grade12 = page.locator('#tbody-manage-teachers [data-teacher-stage="stage-scope-editor"][data-stage-id="grade12"]');
  const grade9 = page.locator('#tbody-manage-teachers [data-teacher-stage="stage-scope-editor"][data-stage-id="grade9"]');
  await expect(grade9).toBeChecked();
  await expect(grade12).not.toBeChecked();
  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await grade12.check();

  await expect.poll(() => page.evaluate(() =>
    state.teachers.omani.find(item => item.id === "stage-scope-editor")?.stageIds
  )).toEqual(["grade9","grade10","grade11","grade12"]);
  await expect.poll(() => page.evaluate(() => state.distributionDirty)).toBe(true);
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBeGreaterThan(savesBefore);
});



test("a pending proposal is invalidated when saved assignments change before approval", async ({ page }) => {
  const payload = buildExactCoveragePayload();
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const savesBefore = calls.filter(item => item.action === "save_state").length;

  await page.locator("#btn-run-algo").click();
  await page.locator("#edm-auto-run").click();
  await expect(page.locator("#edm-proposal-notice")).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!state.pendingDistributionProposal)).toBe(true);

  const newerAssignment = [{
    uid: "externally-updated-assignment",
    inv1: { id: "external-monitor-1", name: "مراقب تحديث خارجي" },
    inv2: { id: "external-monitor-2", name: "مراقب تحديث خارجي 2" }
  }];
  await page.evaluate(value => { state.assignments = value; }, newerAssignment);

  await page.locator("#edm-proposal-approve").click();
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();

  await expect.poll(() => page.evaluate(() => state.pendingDistributionProposal)).toBeNull();
  const after = await page.evaluate(() => ({
    assignments: state.assignments,
    pending: state.pendingDistributionProposal,
    saves: window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length
  }));
  expect(after.assignments).toEqual(newerAssignment);
  expect(after.pending).toBeNull();
  expect(after.saves).toBe(savesBefore);
  await expect(page.locator("#edm-save-status")).toContainText("تغير جدول الاختبارات أو دليل المعلمين أو القيود");
});


test("automatic distribution stays preview-only until a general administrator approves it", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: Array.from({ length: 80 }, (_, index) => ({
      id: "preview-monitor-" + (index + 1),
      name: "مراقب معاينة " + (index + 1),
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      classificationNeedsReview: false,
      nationalityNeedsReview: false,
      excludedDates: []
    })),
    expat: []
  };
  payload.assignments = null;
  payload.distributionDirty = true;

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const before = await page.evaluate(() => ({
    assignments: state.assignments,
    version: state.distributionVersion,
    saves: window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length
  }));

  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.locator("#edm-auto-run").click();
  await expect(page.locator("#edm-proposal-notice")).toBeVisible();
  const preview = await page.evaluate(() => ({
    assignments: state.assignments,
    version: state.distributionVersion,
    pending: !!state.pendingDistributionProposal,
    saveCount: window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length,
    scheduleCount: state.pendingDistributionProposal?.scheduleCount || 0
  }));
  expect(preview.pending).toBe(true);
  expect(preview.scheduleCount).toBeGreaterThan(0);
  expect(preview.assignments).toBe(before.assignments);
  expect(preview.version).toBe(before.version);
  expect(preview.saveCount).toBe(before.saves);

  await page.locator("#edm-proposal-approve").click();
  await expect(page.locator("#modal-confirm")).toBeVisible();
  const modalLayers = await page.evaluate(() => ({
    manager: Number(getComputedStyle(document.getElementById("exam-distribution-manager")).zIndex),
    confirmation: Number(getComputedStyle(document.getElementById("modal-confirm")).zIndex)
  }));
  expect(modalLayers.confirmation).toBeGreaterThan(modalLayers.manager);
  await page.locator("#btn-confirm-cancel").click();
  await expect(page.locator("#modal-confirm")).toBeHidden();

  await page.locator("#edm-proposal-discard").click();
  await expect(page.locator("#edm-proposal-notice")).toBeHidden();
  const discarded = await page.evaluate(() => ({
    pending: state.pendingDistributionProposal,
    assignments: state.assignments,
    version: state.distributionVersion,
    saveCount: window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length
  }));
  expect(discarded.pending).toBeNull();
  expect(discarded.assignments).toBe(before.assignments);
  expect(discarded.version).toBe(before.version);
  expect(discarded.saveCount).toBe(before.saves);
});


test("an exam-control manager without general-admin status cannot approve a distribution proposal", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: Array.from({ length: 80 }, (_, index) => ({
      id: "restricted-preview-" + (index + 1),
      name: "مراقب صلاحية " + (index + 1),
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      classificationNeedsReview: false,
      nationalityNeedsReview: false,
      excludedDates: []
    })),
    expat: []
  };
  payload.assignments = null;

  const calls = await openExam(page, { role: "teacher", canManage: true, payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-run-algo").click();
  await page.locator("#edm-auto-run").click();
  await expect(page.locator("#edm-proposal-notice")).toBeVisible();
  await expect(page.locator("#edm-proposal-approve")).toBeDisabled();

  const before = await page.evaluate(() => ({
    assignments: state.assignments,
    pending: !!state.pendingDistributionProposal,
    saves: window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length
  }));
  expect(before.pending).toBe(true);
  await page.locator("#edm-proposal-approve").click({ force: true });
  await page.waitForTimeout(100);
  const after = await page.evaluate(() => ({
    assignments: state.assignments,
    pending: !!state.pendingDistributionProposal,
    saves: window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length
  }));
  expect(after.assignments).toBe(before.assignments);
  expect(after.pending).toBe(true);
  expect(after.saves).toBe(before.saves);
});


test("distribution approval local-cache failures roll back and keep the proposal retryable", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.assignments = null;
  payload.distributionDirty = true;
  payload.teachers = {
    omani: Array.from({ length: 80 }, (_, index) => ({
      id: "approval-local-failure-" + (index + 1),
      name: "مراقب اعتماد محلي " + (index + 1),
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      classificationNeedsReview: false,
      nationalityNeedsReview: false,
      excludedDates: []
    })),
    expat: []
  };

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await waitForExamCloudBootSync(page);
  const savesBefore = calls.filter(call => call.action === "save_state").length;

  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.locator("#edm-auto-run").click();
  await expect(page.locator("#edm-proposal-notice")).toBeVisible({ timeout: 30000 });
  const before = await page.evaluate(() => ({
    assignments: structuredClone(state.assignments),
    version: state.distributionVersion,
    dirty: state.distributionDirty,
    lastDistributedAt: state.lastDistributedAt,
    audit: structuredClone(state.auditLog),
    releaseMap: structuredClone(state.releaseMap),
    releaseSchedule: structuredClone(state.gradingReleaseSchedule),
    proposalCreatedAt: state.pendingDistributionProposal?.createdAt || null
  }));
  expect(before.proposalCreatedAt).toBeTruthy();

  await page.evaluate(() => {
    window.__examApprovalOriginalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "exam_control_local_cache_v1") {
        throw new Error("SIMULATED_APPROVAL_LOCAL_SAVE_FAILURE");
      }
      return window.__examApprovalOriginalSetItem.call(this, key, value);
    };
  });

  await page.locator("#edm-proposal-approve").click();
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();

  await expect(page.locator("#edm-save-status")).toContainText("تعذر حفظ نسخة الاسترداد المحلية");
  await expect(page.locator("#edm-proposal-notice")).toBeVisible();
  await expect(page.locator("#edm-proposal-approve")).toBeEnabled();

  const after = await page.evaluate(() => ({
    assignments: structuredClone(state.assignments),
    version: state.distributionVersion,
    dirty: state.distributionDirty,
    lastDistributedAt: state.lastDistributedAt,
    audit: structuredClone(state.auditLog),
    releaseMap: structuredClone(state.releaseMap),
    releaseSchedule: structuredClone(state.gradingReleaseSchedule),
    proposalCreatedAt: state.pendingDistributionProposal?.createdAt || null,
    pendingCloudPayload: !!examCloudPendingPayload,
    cloudSaving: !!examCloudSaving
  }));
  expect(after.assignments).toEqual(before.assignments);
  expect(after.version).toBe(before.version);
  expect(after.dirty).toBe(before.dirty);
  expect(after.lastDistributedAt).toBe(before.lastDistributedAt);
  expect(after.audit).toEqual(before.audit);
  expect(after.releaseMap).toEqual(before.releaseMap);
  expect(after.releaseSchedule).toEqual(before.releaseSchedule);
  expect(after.proposalCreatedAt).toBe(before.proposalCreatedAt);
  expect(after.pendingCloudPayload).toBe(false);
  expect(after.cloudSaving).toBe(false);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBefore);

  await page.evaluate(() => {
    Storage.prototype.setItem = window.__examApprovalOriginalSetItem;
    delete window.__examApprovalOriginalSetItem;
  });
});

test("manual monitor local-cache failures roll back safely and release the manager lock", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.assignments = null;
  payload.teachers = {
    omani: Array.from({ length: 80 }, (_, index) => ({
      id: "manual-save-error-monitor-" + (index + 1),
      name: "مراقب اختبار حفظ " + (index + 1),
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      directoryGroupLabel: "أخصائيون",
      classificationNeedsReview: false,
      nationalityNeedsReview: false,
      excludedDates: []
    })),
    expat: []
  };

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await waitForExamCloudBootSync(page);
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.locator("#edm-date-list [data-edm-date]").first().click();

  const row = page.locator("#edm-committee-body tr").first();
  const uid = await row.getAttribute("data-edm-row");
  const firstSelect = row.locator('select[data-edm-slot="inv1"]');
  const teacherId = await firstSelect.locator('option:not([value=""])').first().getAttribute("value");
  expect(teacherId).toBeTruthy();
  const savesBefore = calls.filter(call => call.action === "save_state").length;
  const before = await page.evaluate(uid => {
    // The manager can render an unallocated schedule before assignment rows exist.
    // The save handler creates blank rows itself; capture the semantic empty state here.
    const assignments = Array.isArray(state.assignments) ? state.assignments : [];
    recomputeDerivedState();
    return {
      selectedId: assignments.find(item => item.uid === uid)?.inv1?.id || null,
      assignmentUids: getActiveCommittees().map(item => item.uid),
      lockedFirst: state.lockedCommittees[uid]?.inv1Id || null,
      audit: state.auditLog.slice(),
      dirty: state.distributionDirty,
      version: state.distributionVersion,
      lastDistributedAt: state.lastDistributedAt
    };
  }, uid);

  await page.evaluate(() => {
    // Exercise the actual quota/security failure path in the local recovery cache.
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "exam_control_local_cache_v1") {
        throw new Error("SIMULATED_LOCAL_SAVE_FAILURE");
      }
      return originalSetItem.call(this, key, value);
    };
  });
  await firstSelect.selectOption(teacherId);

  await expect(page.locator("#edm-save-status")).toContainText("تعذر حفظ نسخة الاسترداد المحلية");
  await expect(page.locator("#edm-auto-run")).toBeEnabled();
  const after = await page.evaluate(uid => ({
    selectedId: state.assignments.find(item => item.uid === uid)?.inv1?.id || null,
    lockedFirst: state.lockedCommittees[uid]?.inv1Id || null,
    audit: state.auditLog.slice(),
    dirty: state.distributionDirty,
    version: state.distributionVersion,
    lastDistributedAt: state.lastDistributedAt,
    assignmentUids: Array.isArray(state.assignments) ? state.assignments.map(item => item.uid) : [],
    allAssignmentSeatsEmpty: Array.isArray(state.assignments) && state.assignments.every(item => !item.inv1 && !item.inv2),
    saving: !!document.getElementById("edm-auto-run")?.disabled,
    pendingCloudPayload: !!examCloudPendingPayload,
    cloudSaving: !!examCloudSaving
  }), uid);
  expect(after.selectedId).toBe(before.selectedId);
  expect(after.assignmentUids).toEqual(before.assignmentUids);
  expect(after.allAssignmentSeatsEmpty).toBe(true);
  expect(after.lockedFirst).toBe(before.lockedFirst);
  expect(after.audit).toEqual(before.audit);
  expect(after.dirty).toBe(before.dirty);
  expect(after.version).toBe(before.version);
  expect(after.lastDistributedAt).toBe(before.lastDistributedAt);
  expect(after.saving).toBe(false);
  expect(after.pendingCloudPayload).toBe(false);
  expect(after.cloudSaving).toBe(false);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBefore);
});


test("manual monitor changes are validated, partially pinned and cloud-saved automatically", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  // Use the legacy v5 fixture so StorageManager upgrades the canonical built-in schedule.
  payload.assignments = null;
  payload.teachers = {
    omani: Array.from({ length: 80 }, (_, index) => ({
      id: "manager-monitor-" + (index + 1),
      name: "مراقب تجريبي " + (index + 1),
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      directoryGroupLabel: "أخصائيون",
      classificationNeedsReview: false,
      nationalityNeedsReview: false,
      excludedDates: []
    })),
    expat: []
  };

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await waitForExamCloudBootSync(page);
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.locator("#edm-date-list [data-edm-date]").first().click();

  const row = page.locator("#edm-committee-body tr").first();
  const uid = await row.getAttribute("data-edm-row");
  const firstSelect = row.locator('select[data-edm-slot="inv1"]');
  const teacherId = await firstSelect.locator('option:not([value=""])').first().getAttribute("value");
  expect(teacherId).toBeTruthy();

  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await firstSelect.selectOption(teacherId);
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBeGreaterThan(savesBefore);
  await waitForExamCloudBootSync(page);
  await expect(page.locator("#edm-save-status")).toContainText("تم حفظ التعديل يدوياً", { timeout: 15000 });

  const saved = await page.evaluate(uid => {
    const assignment = state.assignments.find(item => item.uid === uid);
    const lock = state.lockedCommittees[uid];
    return {
      firstId: assignment?.inv1?.id || null,
      secondId: assignment?.inv2?.id || null,
      lockedFirst: lock?.inv1Id || null,
      lockedSecond: lock?.inv2Id || null
    };
  }, uid);
  expect(saved.firstId).toBe(teacherId);
  expect(saved.secondId).toBeNull();
  expect(saved.lockedFirst).toBe(teacherId);
  expect(saved.lockedSecond).toBeNull();

  const secondOptions = await row.locator('select[data-edm-slot="inv2"] option').evaluateAll(options =>
    options.map(option => option.value));
  expect(secondOptions).not.toContain(teacherId);

  const otherRow = page.locator("#edm-committee-body tr").nth(1);
  const otherFirstOptions = await otherRow.locator('select[data-edm-slot="inv1"] option').evaluateAll(options =>
    options.map(option => option.value));
  expect(otherFirstOptions).not.toContain(teacherId);

  // The manual pin remains fixed. Automatic calculation is only a proposal;
  // the general administrator must explicitly confirm before any cloud save.
  const savesBeforeAllocation = calls.filter(call => call.action === "save_state").length;
  await page.locator("#edm-auto-run").click();
  await expect(page.locator("#edm-proposal-notice")).toBeVisible();
  await expect.poll(() => page.evaluate(() => state.pendingDistributionProposal !== null)).toBe(true);
  expect(calls.filter(call => call.action === "save_state").length).toBe(savesBeforeAllocation);
  await page.locator("#edm-proposal-approve").click();
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBeGreaterThan(savesBeforeAllocation);
  await waitForExamCloudBootSync(page);
  await expect(page.locator("#edm-save-status")).toContainText("تم اعتماد التوزيع وحفظه سحابياً", { timeout: 15000 });
  const completed = await page.evaluate(uid => {
    const item = state.assignments.find(row => row.uid === uid);
    const lock = state.lockedCommittees[uid];
    return {
      firstId: item?.inv1?.id || null,
      secondId: item?.inv2?.id || null,
      pinnedFirst: lock?.inv1Id || null,
      pinnedSecond: lock?.inv2Id || null
    };
  }, uid);
  expect(completed.firstId).toBe(teacherId);
  expect(completed.secondId).toBeTruthy();
  expect(completed.secondId).not.toBe(teacherId);
  expect(completed.pinnedFirst).toBe(teacherId);
  expect(completed.pinnedSecond).toBeNull();
});


test("a partial manual monitor pin remains compatible during ordinary allocation", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  // Use the legacy v5 fixture so StorageManager upgrades the canonical built-in schedule.
  payload.assignments = null;
  payload.teachers = {
    omani: Array.from({ length: 80 }, (_, index) => ({
      id: "frozen-manager-monitor-" + (index + 1),
      name: "مراقب تجريبي " + (index + 1),
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      classificationNeedsReview: false,
      nationalityNeedsReview: false,
      excludedDates: []
    })),
    expat: []
  };

  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const schedule = getActiveCommittees();
    const releaseMap = ConstraintValidator.buildReleaseMap(schedule).releaseMap;
    const initial = AllocationEngine.runStrategy(schedule, roster, releaseMap, "hours_desc");
    if (!initial.ok) return { ok: false, error: initial.error };

    state.assignments = initial.committees;
    const frozen = initial.committees[0];
    const originalFirst = frozen.inv1?.id || null;
    const originalSecond = frozen.inv2?.id || null;
    state.lockedCommittees[frozen.uid] = { inv1Id: originalFirst, inv2Id: null };

    const repeated = AllocationEngine.runStrategy(schedule, roster, releaseMap, "date_asc");
    const retained = repeated.ok ? repeated.committees.find(item => item.uid === frozen.uid) : null;
    return {
      ok: repeated.ok,
      error: repeated.error || null,
      originalFirst,
      originalSecond,
      retainedFirst: retained?.inv1?.id || null,
      retainedSecond: retained?.inv2?.id || null
    };
  });

  expect(result.ok, result.error || "The ordinary allocation with a partial manual lock must remain valid").toBe(true);
  expect(result.retainedFirst).toBe(result.originalFirst);
  expect(result.retainedSecond).not.toBeNull();
  expect(result.retainedSecond).not.toBe(result.retainedFirst);
});




test("manual department correction releases cannot use consecutive scheduled exam dates", async ({ page }) => {
  const teachers = Array.from({ length: 30 }, (_, index) => ({
    id: "release-gap-" + (index + 1),
    name: "موظف تغطية " + (index + 1),
    nat: index % 2 ? "وافد" : "عماني",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  const payload = {
    ...structuredClone(EMPTY_EXAM_PAYLOAD),
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" },
      { id: "grade10", label: "عاشر", sections: 1, committeeNumbers: [7], sortOrder: 10, tone: "grade10" },
      { id: "grade11", label: "حادي عشر", sections: 1, committeeNumbers: [15], sortOrder: 11, tone: "grade11" }
    ],
    examSchedule: [],
    gradingReleasePolicy: {
      allowCombineStageEntitlements: false,
      minimumGapScheduledDays: 2
    },
    teachers: {
      omani: teachers.filter(item => item.nat === "عماني"),
      expat: teachers.filter(item => item.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    state.examStages = [
      { id: "grade9", label: "تاسع", sortOrder: 9 },
      { id: "grade10", label: "عاشر", sortOrder: 10 },
      { id: "grade11", label: "حادي عشر", sortOrder: 11 }
    ];
    state.gradingReleasePolicy = {
      allowCombineStageEntitlements: false,
      minimumGapScheduledDays: 2
    };
    state.standbyManualByPeriod = {};
    state.lockedCommittees = {};
    state.gradingReleaseSelections = {
      "science|grade9": { mode: "date", releaseDate: "2026/12/21" },
      "science|grade10": { mode: "date", releaseDate: "2026/12/23" }
    };
    const make = (uid, date, stageId, grade, subject, subjectKey) => ({
      uid, examId: uid, date, stageId, grade, day: "الأحد",
      subject, subjKeys: [subjectKey], start: "08:00", end: "10:00",
      startMin: 480, endMin: 600, hours: 2, periodId: "1", committeeNum: 1
    });
    const schedule = [
      make("release-science-grade9", "2026/12/20", "grade9", "تاسع", "الفيزياء", "الفيزياء"),
      make("release-science-grade10", "2026/12/21", "grade10", "عاشر", "الكيمياء", "الكيمياء"),
      make("release-unrelated-grade11", "2026/12/22", "grade11", "حادي عشر", "اللغة العربية", "اللغة العربية")
    ];
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const plan = ConstraintValidator.buildReleaseMap(schedule, roster);
    const scienceRows = (plan.scheduleRows || []).filter(row => row.groupId === "science");
    const dateOrder = [...new Set(schedule.map(row => row.date))].sort();
    dateOrder.push(addDaysToExamDate(dateOrder[dateOrder.length - 1], 1));
    const ranks = scienceRows.map(row => dateOrder.indexOf(row.releaseDate)).sort((a, b) => a - b);
    return {
      ok: plan.ok,
      scienceRows: scienceRows.map(row => ({ stageId: row.stageId, releaseDate: row.releaseDate })),
      ranks,
      gap: ranks.length === 2 ? ranks[1] - ranks[0] : null
    };
  });

  expect(result.ok).toBe(true);
  expect(result.scienceRows).toHaveLength(2);
  expect(result.ranks.every(rank => rank >= 0)).toBe(true);
  expect(result.gap).toBeGreaterThanOrEqual(2);
  expect(result.scienceRows.map(row => row.releaseDate).sort())
    .toEqual(["2026/12/21", "2026/12/23"]);
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});


test("default correction-release policy permits two stage entitlements on the same day", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: Array.from({ length: 20 }, (_, index) => ({
      id: "release-combine-" + (index + 1),
      name: "معلم سياسة " + (index + 1),
      nat: index % 2 ? "وافد" : "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      excludedDates: []
    })),
    expat: []
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await waitForExamCloudBootSync(page);
  const savesBeforeInspection = calls.filter(call => call.action === "save_state").length;

  const result = await page.evaluate(() => {
    state.examStages = [
      { id: "grade9", label: "تاسع", sortOrder: 9 },
      { id: "grade10", label: "عاشر", sortOrder: 10 }
    ];
    state.gradingReleaseSelections = {
      "science|grade9": { mode: "date", releaseDate: "2026/12/22" },
      "science|grade10": { mode: "date", releaseDate: "2026/12/22" }
    };
    const committees = [
      { uid: "release-science-9", date: "2026/12/20", stageId: "grade9", grade: "تاسع",
        subject: "الفيزياء", subjKeys: ["الفيزياء"], startMin: 480, endMin: 600,
        start: "08:00", end: "10:00", hours: 2, periodId: "1" },
      { uid: "release-science-10", date: "2026/12/21", stageId: "grade10", grade: "عاشر",
        subject: "الكيمياء", subjKeys: ["الكيمياء"], startMin: 480, endMin: 600,
        start: "08:00", end: "10:00", hours: 2, periodId: "1" }
    ];
    const teachers = [...state.teachers.omani, ...state.teachers.expat];
    const plan = ConstraintValidator.buildReleaseMap(committees, teachers);
    return {
      policy: { ...state.gradingReleasePolicy },
      ok: plan.ok,
      scienceRows: (plan.scheduleRows || []).filter(row => row.groupId === "science")
        .map(row => ({ stageId: row.stageId, date: row.releaseDate }))
    };
  });

  expect(result.policy.allowCombineStageEntitlements).toBe(true);
  expect(result.policy.minimumGapScheduledDays).toBe(2);
  expect(result.ok).toBe(true);
  expect(result.scienceRows).toHaveLength(2);
  expect(new Set(result.scienceRows.map(row => row.date)).size).toBe(1);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeInspection);
});


test("computed correction-release map keeps each department entitlement scoped to its exam stage", async ({ page }) => {
  const calls = await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await waitForExamCloudBootSync(page);
  const savesBeforeInspection = calls.filter(call => call.action === "save_state").length;

  const result = await page.evaluate(() => {
    state.examStages = [
      { id: "grade9", label: "تاسع", sortOrder: 9 },
      { id: "grade12", label: "ثاني عشر", sortOrder: 12 }
    ];
    const exam = {
      uid: "stage-token-science-grade12",
      examId: "stage-token-science-grade12",
      id: "stage-token-science-grade12",
      date: "2026/12/20",
      day: "الأحد",
      stageId: "grade12",
      grade: "ثاني عشر",
      subject: "الكيمياء",
      subjKeys: ["الكيمياء"],
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      periodId: "1"
    };
    const legacyScienceTeacher = {
      id: "legacy-science-teacher",
      name: "معلم علوم للصفوف 9–11",
      subject: "العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)",
      directoryGroup: "science",
      excludedDates: []
    };
    const grade12ScienceTeacher = {
      ...legacyScienceTeacher,
      id: "grade12-science-teacher",
      name: "معلم علوم للصف الثاني عشر",
      stageIds: ["grade12"]
    };
    state.gradingReleaseSelections = {
      "science|grade12": { mode: "date", releaseDate: "2026/12/21" }
    };
    const plan = ConstraintValidator.buildReleaseMap(
      [exam],
      [
        legacyScienceTeacher,
        grade12ScienceTeacher,
        ...Array.from({ length: 3 }, (_, index) => ({
          id: "grade12-general-monitor-" + (index + 1),
          name: "مراقب عام للثاني عشر " + (index + 1),
          nat: index % 2 ? "وافد" : "عماني",
          subject: "أخصائي",
          directoryGroup: "specialists",
          stageIds: ["grade12"],
          excludedDates: []
        }))
      ]
    );
    const releaseDate = plan.scheduleRows.find(row =>
      row.groupId === "science" && row.stageId === "grade12"
    )?.releaseDate;
    const tokens = [...(plan.releaseMap[releaseDate] || [])];
    return {
      ok: plan.ok,
      releaseDate,
      tokens,
      legacyServesGrade12: teacherServesReleaseStage(legacyScienceTeacher, "grade12"),
      optedInServesGrade12: teacherServesReleaseStage(grade12ScienceTeacher, "grade12"),
      legacyBlocked: ConstraintValidator.isGradingReleaseDay(
        legacyScienceTeacher, releaseDate, plan.releaseMap
      ),
      optedInBlocked: ConstraintValidator.isGradingReleaseDay(
        grade12ScienceTeacher, releaseDate, plan.releaseMap
      )
    };
  });

  expect(result.ok).toBe(true);
  expect(result.releaseDate).toBe("2026/12/21");
  expect(result.tokens).toContain("__release_group__:science|grade12");
  expect(result.tokens).toContain("الكيمياء");
  expect(result.legacyServesGrade12).toBe(false);
  expect(result.optedInServesGrade12).toBe(true);
  expect(result.legacyBlocked).toBe(false);
  expect(result.optedInBlocked).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeInspection);
});


test("additional standby availability is period-specific and can reuse a basic standby from a non-overlapping period", async ({ page }) => {
  const teachers = Array.from({ length: 7 }, (_, index) => ({
    id: "period-pool-" + (index + 1),
    name: "مراقب فترة " + (index + 1),
    nat: index % 2 ? "وافد" : "عماني",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 2, committeeNumbers: [1,2], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      { id: "pool-period-1", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار أول", subjKeys: ["اختبار أول"] },
      { id: "pool-period-2", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
        start: "10:00", end: "12:00", startMin: 600, endMin: 720, hours: 2, periodId: "2",
        subject: "اختبار ثانٍ", subjKeys: ["اختبار ثانٍ"] }
    ],
    teachers: {
      omani: teachers.filter(item => item.nat === "عماني"),
      expat: teachers.filter(item => item.nat === "وافد")
    },
    g11Selection: {},
    g11CommitteeSubjects: {},
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const byId = new Map(roster.map(item => [item.id, item]));
    const committee = (uid, start, end, periodId, first, second) => ({
      uid, date: "2026/12/20", stageId: "grade9", grade: "تاسع", periodId,
      start, end, startMin: start === "08:00" ? 480 : 600, endMin: end === "10:00" ? 600 : 720,
      hours: 2, subject: "اختبار عام", subjKeys: ["اختبار عام"],
      inv1: { ...byId.get(first) }, inv2: { ...byId.get(second) }
    });
    const committees = [
      committee("pool-c1", "08:00", "10:00", "1", "period-pool-1", "period-pool-2"),
      committee("pool-c2", "10:00", "12:00", "2", "period-pool-3", "period-pool-4")
    ];
    const stats = roster.map(teacher => ({
      ...teacher,
      hours: teacher.id === "period-pool-5" ? 50 :
        teacher.id === "period-pool-6" ? 40 :
        teacher.id === "period-pool-7" ? 30 : 0,
      daysSet: new Set(),
      standbyPeriods: [],
      standbyDates: [],
      slots: []
    }));
    const plan = buildStandbyPlan(committees, stats, {});
    const first = plan.byPeriod["2026/12/20|1"];
    const second = plan.byPeriod["2026/12/20|2"];
    return {
      ok: plan.ok,
      firstBasic: first?.teachers?.map(item => item.id) || [],
      secondBasic: second?.teachers?.map(item => item.id) || [],
      firstExtras: first?.additionalTeachers?.map(item => item.id) || [],
      secondExtras: second?.additionalTeachers?.map(item => item.id) || []
    };
  });

  expect(result.ok).toBe(true);
  expect(result.firstBasic).toEqual(["period-pool-5"]);
  expect(result.secondBasic).toEqual(["period-pool-6"]);
  expect(result.firstExtras).toContain("period-pool-6");
  expect(result.secondExtras).toContain("period-pool-5");
  expect(result.firstExtras).toContain("period-pool-7");
  expect(result.secondExtras).toContain("period-pool-7");
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});


test("general correction-release rules respect science and social-studies qualifications by stage", async ({ page }) => {
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" },
      { id: "grade10", label: "عاشر", sections: 1, committeeNumbers: [7], sortOrder: 10, tone: "grade10" },
      { id: "grade11", label: "حادي عشر", sections: 1, committeeNumbers: [15], sortOrder: 11, tone: "grade11" }
    ],
    examSchedule: [],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: [
        { id: "planner-science", name: "معلم العلوم", nat: "عماني", subject: "العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)", directoryGroup: "science", excludedDates: [] },
        { id: "planner-social", name: "معلم الدراسات الاجتماعية", nat: "عماني", subject: "الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)", directoryGroup: "social", excludedDates: [] }
      ],
      expat: Array.from({ length: 24 }, (_, index) => ({
        id: "planner-general-" + (index + 1), name: "أخصائي " + (index + 1),
        nat: index % 2 ? "وافد" : "عماني", subject: "أخصائي",
        directoryGroup: "specialists", excludedDates: []
      }))
    },
    distributionDirty: true,
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    state.examStages = [
      { id: "grade9", label: "تاسع" },
      { id: "grade10", label: "عاشر" },
      { id: "grade11", label: "حادي عشر" }
    ];
    const make = (uid, date, stageId, grade, subject, subjKeys) => ({
      uid, examId: uid, date, stageId, grade, day: "الأحد",
      subject, subjKeys, start: "08:00", end: "10:00",
      startMin: 480, endMin: 600, hours: 2, periodId: "1", committeeNum: 1
    });
    const schedule = [
      make("biology-grade9", "2026/12/20", "grade9", "تاسع", "الأحياء", ["الأحياء"]),
      make("history-grade11", "2026/12/20", "grade11", "حادي عشر", "التاريخ (الحضارة الإسلامية)", ["التاريخ", "الدراسات الاجتماعية"]),
      make("physics-grade10", "2026/12/20", "grade10", "عاشر", "الفيزياء", ["الفيزياء"]),
      make("social-grade9", "2026/12/21", "grade9", "تاسع", "الدراسات الاجتماعية", ["الدراسات الاجتماعية"]),
      make("general-grade10", "2026/12/22", "grade10", "عاشر", "اختبار عام", ["اختبار عام"])
    ];
    state.standbyManualByPeriod = {};
    state.lockedCommittees = {};
    state.gradingReleaseSelections = {
      "science|grade10": { mode: "date", releaseDate: "2026/12/21" },
      "social|grade9": { mode: "date", releaseDate: "2026/12/22" }
    };
    const plan = ConstraintValidator.buildReleaseMap(schedule);
    const science = state.teachers.omani.find(item => item.id === "planner-science");
    const social = state.teachers.omani.find(item => item.id === "planner-social");
    const history = schedule.find(item => item.uid === "history-grade11");
    return {
      scienceRows: plan.scheduleRows.filter(row => row.groupId === "science").map(row => ({ stageId: row.stageId, releaseDate: row.releaseDate })),
      socialRows: plan.scheduleRows.filter(row => row.groupId === "social").map(row => ({ stageId: row.stageId, releaseDate: row.releaseDate })),
      scienceReleased21: ConstraintValidator.isGradingReleaseDay(science, "2026/12/21", plan.releaseMap),
      socialReleased21: ConstraintValidator.isGradingReleaseDay(social, "2026/12/21", plan.releaseMap),
      socialReleased22: ConstraintValidator.isGradingReleaseDay(social, "2026/12/22", plan.releaseMap),
      scienceCanMonitorHistory: !ConstraintValidator.isSubjectConflict(science, history),
      biologyOnlyDoesNotCreateGrade9ScienceRelease: !plan.scheduleRows.some(row => row.groupId === "science" && row.stageId === "grade9")
    };
  });

  expect(result.scienceRows).toEqual([{ stageId: "grade10", releaseDate: "2026/12/21" }]);
  expect(result.socialRows).toEqual([{ stageId: "grade9", releaseDate: "2026/12/22" }]);
  expect(result.scienceReleased21).toBe(true);
  expect(result.socialReleased21).toBe(false);
  expect(result.socialReleased22).toBe(true);
  expect(result.scienceCanMonitorHistory).toBe(true);
  expect(result.biologyOnlyDoesNotCreateGrade9ScienceRelease).toBe(true);
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});

test("manual release date avoids the high-demand exam day while preserving the department entitlement", async ({ page }) => {
  const teachers = [
    { id: "planner-math", name: "معلم الرياضيات", nat: "عماني", subject: "الرياضيات", directoryGroup: "math", excludedDates: [] },
    ...Array.from({ length: 10 }, (_, index) => ({
      id: "planner-reserve-" + (index + 1), name: "أخصائي احتياط " + (index + 1),
      nat: index % 2 ? "وافد" : "عماني", subject: "أخصائي",
      directoryGroup: "specialists", excludedDates: []
    }))
  ];
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 5, committeeNumbers: [1, 2, 3, 4, 5], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(item => item.nat === "عماني"),
      expat: teachers.filter(item => item.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    state.examStages = [{ id: "grade9", label: "تاسع" }];
    state.standbyManualByPeriod = {};
    state.lockedCommittees = {};
    const make = (uid, date, subject, subjKeys) => ({
      uid, examId: uid, date, stageId: "grade9", grade: "تاسع", day: "الأحد",
      subject, subjKeys, start: "08:00", end: "10:00",
      startMin: 480, endMin: 600, hours: 2, periodId: "1", committeeNum: 1
    });
    const schedule = [
      make("math-trigger", "2026/12/20", "الرياضيات", ["الرياضيات"]),
      ...Array.from({ length: 5 }, (_, index) =>
        make("heavy-day-" + (index + 1), "2026/12/21", "مواد عامة", ["مواد عامة"])
      ),
      make("light-day", "2026/12/22", "اختبار ختامي", ["اختبار ختامي"])
    ];
    state.gradingReleaseSelections = {
      "math|grade9": { mode: "date", releaseDate: "2026/12/22" }
    };
    const plan = ConstraintValidator.buildReleaseMap(schedule);
    const mathRow = plan.scheduleRows.find(row => row.groupId === "math");
    const highDay = plan.diagnostics.dayMetrics.find(row => row.date === "2026/12/21");
    const shiftedDay = plan.diagnostics.dayMetrics.find(row => row.date === "2026/12/22");
    return {
      releaseDate: mathRow?.releaseDate || null,
      mathBlockedOnHighDay: ConstraintValidator.isGradingReleaseDay(
        state.teachers.omani.find(item => item.id === "planner-math"),
        "2026/12/21",
        plan.releaseMap
      ),
      highDayShortage: highDay?.shortage ?? null,
      highDaySurplus: highDay?.surplus ?? null,
      shiftedDayShortage: shiftedDay?.shortage ?? null,
      shiftedDaySurplus: shiftedDay?.surplus ?? null,
      movedEvents: plan.diagnostics.moved
    };
  });

  expect(result.releaseDate).toBe("2026/12/22");
  expect(result.mathBlockedOnHighDay).toBe(false);
  expect(result.highDayShortage).toBe(0);
  expect(result.shiftedDayShortage).toBe(0);
  expect(result.movedEvents).toBeGreaterThan(0);
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});


test("subject-conflicted teachers remain excluded from daily standby while a compatible general teacher is selected", async ({ page }) => {
  const teachers = [
    ...Array.from({ length: 5 }, (_, index) => ({
      id: "mixed-general-" + (index + 1), name: "مراقب عام " + (index + 1),
      nat: index % 2 ? "وافد" : "عماني", subject: "أخصائي",
      directoryGroup: "specialists", excludedDates: []
    })),
    { id: "mixed-math-reserve", name: "معلم الرياضيات", nat: "عماني", subject: "الرياضيات", directoryGroup: "math", excludedDates: [] },
    { id: "mixed-english-reserve", name: "معلم الإنجليزية", nat: "وافد", subject: "اللغة الإنجليزية", directoryGroup: "english", excludedDates: [] }
  ];
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 6,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 2, committeeNumbers: [1, 2], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      {
        id: "mixed-standby-math", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480,
        endMin: 600, hours: 2, subject: "الرياضيات", subjKeys: ["الرياضيات"]
      },
      {
        id: "mixed-standby-english", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", start: "08:00", end: "10:00", startMin: 480,
        endMin: 600, hours: 2, subject: "اللغة الإنجليزية", subjKeys: ["اللغة الإنجليزية"]
      }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    teachers: {
      omani: teachers.filter(item => item.nat === "عماني"),
      expat: teachers.filter(item => item.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    state.examStages = [{ id: "grade9", label: "تاسع" }];
    state.standbyManualByPeriod = {};
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const byId = new Map(roster.map(item => [item.id, item]));
    const general = ["mixed-general-1", "mixed-general-2", "mixed-general-3", "mixed-general-4", "mixed-general-5"];
    const committee = (uid, subject, keys, firstId, secondId) => ({
      uid, date: "2026/12/20", stageId: "grade9", grade: "تاسع",
      periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600,
      hours: 2, subject, subjKeys: keys,
      inv1: { ...byId.get(firstId) }, inv2: { ...byId.get(secondId) }
    });
    const committees = [
      committee("mixed-math", "الرياضيات", ["الرياضيات"], general[0], general[1]),
      committee("mixed-english", "اللغة الإنجليزية", ["اللغة الإنجليزية"], general[2], general[3])
    ];
    const stats = roster.map(teacher => ({
      ...teacher,
      hours: general.slice(0,4).includes(teacher.id) ? 2 : 0,
      daysSet: new Set(general.slice(0,4).includes(teacher.id) ? ["2026/12/20"] : []),
      standbyPeriods: [],
      standbyDates: [],
      slots: []
    }));
    const plan = buildStandbyPlan(committees, stats, {});
    const entry = plan.byPeriod["2026/12/20|1"];
    const selected = entry?.teachers?.[0];
    const selectedTeacher = selected ? byId.get(selected.id) : null;
    return {
      ok: plan.ok,
      selectedId: selected?.id || null,
      selectedSubject: selectedTeacher?.subject || null,
      canCoverMath: selectedTeacher ? !ConstraintValidator.isSubjectConflict(selectedTeacher, committees[0]) : false,
      canCoverEnglish: selectedTeacher ? !ConstraintValidator.isSubjectConflict(selectedTeacher, committees[1]) : false,
      mathTeacherConflict: ConstraintValidator.isSubjectConflict(byId.get("mixed-math-reserve"), committees[0]),
      englishTeacherConflict: ConstraintValidator.isSubjectConflict(byId.get("mixed-english-reserve"), committees[1]),
      additionalIds: (entry?.additionalTeachers || []).map(item => item.id)
    };
  });

  expect(result.ok).toBe(true);
  expect(result.selectedId).toBe("mixed-general-5");
  expect(result.canCoverMath).toBe(true);
  expect(result.canCoverEnglish).toBe(true);
  expect(result.mathTeacherConflict).toBe(true);
  expect(result.englishTeacherConflict).toBe(true);
  expect(result.additionalIds).not.toContain("mixed-math-reserve");
  expect(result.additionalIds).not.toContain("mixed-english-reserve");
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});


function buildCorrectionReleaseManagerFixture() {
  const teachers = [
    {
      id: "correction-math-teacher",
      name: "معلم الرياضيات للاختبار",
      nat: "عماني",
      subject: "الرياضيات",
      directoryGroup: "math",
      excludedDates: []
    },
    ...Array.from({ length: 30 }, (_, index) => ({
      id: "correction-general-" + (index + 1),
      name: "أخصائي تغطية " + (index + 1),
      nat: index % 2 ? "وافد" : "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      excludedDates: []
    }))
  ];
  const exam = (id, date, subject, subjKeys) => ({
    id,
    stageId: "grade9",
    grade: "تاسع",
    day: "الأحد",
    date,
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
    hours: 2,
    subject,
    subjKeys
  });
  return {
    schemaVersion: 6,
    examStages: [{
      id: "grade9",
      label: "تاسع",
      sections: 1,
      committeeNumbers: [1],
      sortOrder: 9,
      tone: "grade9"
    }],
    examSchedule: [
      exam("correction-math-exam", "2026/12/20", "الرياضيات", ["الرياضيات"]),
      exam("correction-general-21", "2026/12/21", "اختبار عام", ["اختبار عام"]),
      exam("correction-general-22", "2026/12/22", "اختبار عام", ["اختبار عام"]),
      exam("correction-general-23", "2026/12/23", "اختبار عام", ["اختبار عام"])
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    g11ClassSettings: {},
    standbyManualByPeriod: {},
    gradingReleaseSelections: {},
    gradingReleasePolicy: {
      allowCombineStageEntitlements: true,
      minimumGapScheduledDays: 2
    },
    distributionPolicy: {
      subjectCompatibility: {},
      gradingReleaseTriggers: {},
      gradingReleaseExclusions: {}
    },
    teachers: {
      omani: teachers.filter(item => item.nat === "عماني"),
      expat: teachers.filter(item => item.nat === "وافد")
    },
    isDemoMode: false,
    distributionDirty: true,
    distributionVersion: 0,
    lastDistributedAt: null,
    lockedCommittees: {},
    auditLog: [],
    assignments: null
  };
}

test("administrator can schedule a correction release date, then mark the same material as no release", async ({ page }) => {
  const calls = await openExam(page, {
    role: "admin",
    payload: buildCorrectionReleaseManagerFixture()
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#nav-exam-grading-release")).toBeVisible();
  await page.locator("#nav-exam-grading-release").click();
  await expect(page.locator("#tab-grading-release")).toBeVisible();

  const themeContrast = await page.evaluate(() => {
    const heading = document.querySelector("#grm-days article h4");
    if (!heading) return null;
    document.body.classList.add("theme-light");
    const light = getComputedStyle(heading).color;
    document.body.classList.remove("theme-light");
    const dark = getComputedStyle(heading).color;
    return { light, dark };
  });
  expect(themeContrast).not.toBeNull();
  expect(themeContrast.light).toBe("rgb(23, 37, 54)");
  expect(themeContrast.dark).toBe("rgb(255, 255, 255)");

  const selector = page.locator('select[data-grm-selection="math|grade9"]');
  await expect(selector).toBeVisible();
  await expect(selector.locator('option[value="2026/12/22"]')).toHaveCount(1);
  await selector.selectOption("2026/12/22");
  await expect(page.locator("#grm-save")).toBeEnabled();

  const originalTeacherIds = await page.evaluate(() =>
    [...state.teachers.omani, ...state.teachers.expat].map(item => item.id).sort()
  );
  await page.locator("#grm-save").click();
  await expect.poll(() => calls.filter(call => call.action === "save_state").length).toBe(1);
  await expect.poll(() => page.evaluate(() =>
    state.gradingReleaseSelections?.["math|grade9"]?.releaseDate || ""
  )).toBe("2026/12/22");
  await waitForExamCloudBootSync(page);

  const manualResult = await page.evaluate(() => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "correction-math-teacher");
    return {
      blockedBefore: ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/21", state.releaseMap),
      blockedOnSelectedDate: ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/22", state.releaseMap),
      blockedAfter: ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/23", state.releaseMap),
      savedSelection: StorageManager.serialize().gradingReleaseSelections?.["math|grade9"] || null
    };
  });
  expect(manualResult.blockedBefore).toBe(false);
  expect(manualResult.blockedOnSelectedDate).toBe(true);
  expect(manualResult.blockedAfter).toBe(false);
  expect(manualResult.savedSelection).toEqual({ mode: "date", releaseDate: "2026/12/22" });

  const savedPayload = calls.filter(call => call.action === "save_state").at(-1)?.payload;
  expect(savedPayload?.gradingReleaseSelections?.["math|grade9"])
    .toEqual({ mode: "date", releaseDate: "2026/12/22" });

  await page.locator('select[data-grm-selection="math|grade9"]').selectOption("__none__");
  await expect(page.locator("#grm-save")).toBeEnabled();
  await page.locator("#grm-save").click();
  await expect.poll(() => calls.filter(call => call.action === "save_state").length).toBe(2);
  await expect.poll(() => page.evaluate(() =>
    state.gradingReleaseSelections?.["math|grade9"]?.mode || ""
  )).toBe("none");
  await waitForExamCloudBootSync(page);

  const noReleaseResult = await page.evaluate(() => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "correction-math-teacher");
    return {
      blockedDates: ["2026/12/21","2026/12/22","2026/12/23"].filter(date =>
        ConstraintValidator.isGradingReleaseDay(teacher, date, state.releaseMap)
      ),
      teachers: [...state.teachers.omani, ...state.teachers.expat].map(item => item.id).sort(),
      selection: StorageManager.serialize().gradingReleaseSelections?.["math|grade9"] || null
    };
  });
  expect(noReleaseResult.blockedDates).toEqual([]);
  expect(noReleaseResult.selection).toEqual({ mode: "none" });
  expect(noReleaseResult.teachers).toEqual(originalTeacherIds);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(2);
});

test("correction release workspace is hidden and non-editable for read-only Exam Control users", async ({ page }) => {
  await openExam(page, {
    role: "teacher",
    payload: buildCorrectionReleaseManagerFixture()
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#nav-exam-grading-release")).toBeHidden();
  // Open the panel programmatically to inspect its disabled controls;
  // the real navigation click remains intentionally blocked for read-only users.
  await page.evaluate(() => switchTab("grading-release"));
  await expect(page.locator("#tab-grading-release select[data-grm-selection]")).not.toHaveCount(0);
  await expect(page.locator("#tab-grading-release select[data-grm-selection]").first()).toBeDisabled();
  await expect(page.locator("#grm-save")).toBeDisabled();
});
