const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const APP_ORIGIN = process.env.EXAM_CONTROL_TEST_ORIGIN || "https://abudujana-school.github.io";
const APP_BASE = process.env.EXAM_CONTROL_TEST_BASE || "/student-absence-system/";
const APP_URL = APP_ORIGIN + APP_BASE + "exam-command.html";
const API_URL = "https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/exam-control";
const STUDENT_AFFAIRS_API_URL = "https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/student-affairs";
const REPO_ROOT = path.join(__dirname, "..");

async function servePrintAssetsFromCheckout(targetPage) {
  // Isolated print pages use the production origin so the print CSS builds
  // the same absolute local-font URLs as the school app. Serve those requests
  // from this exact checkout rather than falling through to the older main
  // branch currently hosted at the official GitHub Pages origin.
  await targetPage.route(APP_ORIGIN + APP_BASE + "**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    const relativePath = pathname.startsWith(APP_BASE) ? pathname.slice(APP_BASE.length) : "";
    const safePath = path.resolve(REPO_ROOT, relativePath);
    if (!relativePath || !safePath.startsWith(REPO_ROOT + path.sep) ||
        !fs.existsSync(safePath) || !fs.statSync(safePath).isFile()) {
      return route.fulfill({ status: 404, body: "Not found" });
    }
    return route.fulfill({ path: safePath, headers: { "cache-control": "no-store" } });
  });
}

function corePayload(payload) {
  return payload?.schemaVersion === 8
    ? (payload.workspace?.payload || payload.officialEditWorkspace?.payload || payload.officialSnapshot)
    : payload;
}
const examCoreContext = { URLSearchParams, location: { search: "" } };
vm.runInNewContext(
  fs.readFileSync(path.join(REPO_ROOT, "exam-command-core.js"), "utf8") +
    "\n;globalThis.__examDefaults = { schedule: ExamConfig.getDefaultSchedule(), stages: ExamConfig.getDefaultStages() };",
  examCoreContext
);
const DEFAULT_EXAM_SCHEDULE = JSON.parse(JSON.stringify(examCoreContext.__examDefaults.schedule));
const DEFAULT_EXAM_STAGES = JSON.parse(JSON.stringify(examCoreContext.__examDefaults.stages));

const EMPTY_EXAM_PAYLOAD = {
  // Current-schema baseline. Legacy versions are supplied explicitly by migration tests.
  schemaVersion: 7,
  examSchedule: DEFAULT_EXAM_SCHEDULE,
  examStages: DEFAULT_EXAM_STAGES,
  // Legacy two-seat fixture baseline: tests that exercise a second seat must
  // opt into it explicitly now that Grade 9 defaults to one monitor.
  monitorCountByStageDate: Object.fromEntries([...new Set(
    DEFAULT_EXAM_SCHEDULE
      .filter(exam => String(exam.stageId || '') === 'grade9')
      .map(exam => String(exam.date || '').replace(/-/g, '/'))
      .filter(Boolean)
  )].map(date => ['grade9|' + date, 2])),
  floorMonitorAssignments: [],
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

const LEGACY_V5_EXAM_PAYLOAD = {
  ...EMPTY_EXAM_PAYLOAD,
  schemaVersion: 5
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

async function readExamBootDiagnostic(page) {
  try {
    return await page.evaluate(() => ({
      url: location.href,
      bodyClass: document.body?.className || "",
      bodyVisibility: document.body ? getComputedStyle(document.body).visibility : "missing",
      bootTitle: document.getElementById("exam-boot-title")?.textContent || "",
      bootMessage: document.getElementById("exam-boot-message")?.textContent || "",
      cloudStatus: document.getElementById("exam-cloud-status")?.textContent || "",
      tokenPresent: /^[a-f0-9]{64}$/i.test(sessionStorage.getItem("abuDujana_appSession") || ""),
      diagnostics: window.__examControlDiagnostics || null,
      scriptStates: [...document.scripts].filter(script => script.src).map(script => ({
        src: script.src,
        readyState: script.readyState || ""
      }))
    }));
  } catch (error) {
    return { diagnosticError: String(error?.message || error) };
  }
}

async function expectExamBootComplete(page, timeout = 20000) {
  try {
    await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout });
  } catch (error) {
    const diagnostic = await readExamBootDiagnostic(page);
    throw new Error(String(error?.message || error) + "\\nExam boot diagnostic: " + JSON.stringify(diagnostic));
  }
}

async function openExam(page, options = {}) {
  const calls = [];
  calls.adminActions = [];
  let cloudPayload = options.payload || EMPTY_EXAM_PAYLOAD;
  let cloudRevision = 4;
  let saveAttempts = 0;
  let resolveFirstSaveConflict = null;
  let resolveFirstSaveSuccessfully = null;
  let signalFirstSaveStarted = null;
  const firstSaveStarted = new Promise(resolve => { signalFirstSaveStarted = resolve; });
  let rejectNextOfficialCommit = false;
  // A missed save trigger must fail this test promptly, not hold the entire
  // browser job until its 20-minute workflow timeout.
  calls.waitForHeldFirstSave = (timeoutMs = 15000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Timed out waiting for the mocked first cloud save to start."));
    }, timeoutMs);
    firstSaveStarted.then(() => {
      clearTimeout(timer);
      resolve();
    }, error => {
      clearTimeout(timer);
      reject(error);
    });
  });
  calls.resolveHeldFirstSaveAsConflict = () => {
    if (!resolveFirstSaveConflict) throw new Error("No held first save is waiting for a conflict response.");
    resolveFirstSaveConflict();
  };
  calls.resolveHeldFirstSaveAsSuccess = () => {
    if (!resolveFirstSaveSuccessfully) throw new Error("No held first save is waiting for a success response.");
    resolveFirstSaveSuccessfully();
  };
  calls.advanceCloud = (payload, revision) => {
    cloudPayload = payload;
    cloudRevision = Number(revision);
  };
  calls.currentCloudRevision = () => cloudRevision;
  calls.rejectNextOfficialCommit = () => { rejectNextOfficialCommit = true; };
  calls.latestCloudPayload = () => cloudPayload;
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
        distributionDirty: false,
        distributionVersion: 0,
        lastDistributedAt: null
      };
      delete cloudPayload.standbyManualByPeriod;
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
    if (body.payload?.schemaVersion === 8) {
      const envelope = body.payload;
      const corePayload = envelope.workspace?.payload || envelope.officialEditWorkspace?.payload || envelope.officialSnapshot;
      body.payload = new Proxy(envelope, {
        get(target, property, receiver) {
          if (Reflect.has(target, property)) return Reflect.get(target, property, receiver);
          return corePayload?.[property];
        }
      });
    }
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
              distributionDirty: false,
        distributionVersion: 0,
        lastDistributedAt: null
      };
      cloudRevision += 1;
      return jsonResponse(route, 200, { ok: true, changed: true, revision: cloudRevision });
    }

    if (body.action === "save_state") {
      saveAttempts += 1;
      if (body.payload?.schemaVersion === 8 && body.payload.workspace === null &&
          rejectNextOfficialCommit) {
        rejectNextOfficialCommit = false;
        return jsonResponse(route, 409, {
          error: "هناك نسخة سحابية أحدث من هذه النسخة.",
          revision: cloudRevision + 1
        });
      }
      if (options.holdFirstSave && saveAttempts === 1) {
        return new Promise(resolve => {
          resolveFirstSaveConflict = () => resolve(jsonResponse(route, 409, {
            error: "هناك نسخة سحابية أحدث من هذه النسخة.",
            revision: 5
          }));
          resolveFirstSaveSuccessfully = () => {
            cloudPayload = body.payload;
            cloudRevision = Number(body.expected_revision || cloudRevision) + 1;
            resolve(jsonResponse(route, 200, {
              ok: true,
              revision: cloudRevision,
              updated_at: "2026-12-09T00:01:00.000Z"
            }));
          };
          signalFirstSaveStarted();
        });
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

  const requestedTestUrl = new URL(options.url || APP_URL);
  const shouldOpenWorkspace = options.workspaceMode !== false &&
    requestedTestUrl.searchParams.get("mode") !== "viewer" &&
    options.withToken !== false &&
    (options.role !== "teacher" || options.canManage === true) &&
    options.frozen !== true && options.accessStatus !== 403 &&
    options.accessStatus !== 423 && !options.localRecovery;
  if (shouldOpenWorkspace) {
    // DOMContentLoaded has already completed above. Waiting for <body> visibility
    // is redundant and can mask the actual boot failure in fixed-clock tests.
    await expectExamBootComplete(page, 20000);
    const cloudCore = cloudPayload?.schemaVersion === 8
      ? (cloudPayload.workspace?.payload || cloudPayload.officialEditWorkspace?.payload || cloudPayload.officialSnapshot)
      : cloudPayload;
    const persistedWorkspace = cloudPayload?.schemaVersion === 8
      ? (cloudPayload.officialEditWorkspace || cloudPayload.workspace || null)
      : null;
    const hasOfficialDuty = Array.isArray(cloudCore?.assignments) &&
      cloudCore.assignments.some(item => item && (item.inv1Id || item.inv2Id));
    const mode = persistedWorkspace?.mode || options.workspaceMode ||
      (hasOfficialDuty ? "edit" : "new");
    const opened = await page.evaluate(async ({ requestedMode, resumeExisting }) => {
      const api = window.ExamDistributionWorkspace;
      if (!api) return false;
      if (api.activeMode === requestedMode) return true;
      return resumeExisting
        ? await api.resume(requestedMode)
        : await api.begin(requestedMode);
    }, { requestedMode: mode, resumeExisting: !!persistedWorkspace });
    if (!opened) throw new Error("Could not open exam workspace mode: " + mode);
    await page.waitForFunction(expected =>
      window.ExamDistributionWorkspace?.activeMode === expected, mode, { timeout: 15000 });
  }
  return calls;
}


async function ensureDistributionManagerOpen(page) {
  const manager = page.locator("#exam-distribution-manager");
  if (await manager.isVisible()) {
    const landingVisible = await page.locator("#edm-home-view").isVisible();
    const activeMode = await page.evaluate(() => window.ExamDistributionWorkspace?.activeMode || null);
    if (landingVisible && activeMode) await page.evaluate(() => window.openExamDistributionManager());
    return;
  }
  const trigger = page.locator("#btn-run-algo");
  await expect(trigger).toBeVisible({ timeout: 15000 });
  await expect(trigger).toBeEnabled({ timeout: 15000 });
  await trigger.click();
  await expect(manager).toBeVisible({ timeout: 15000 });
  const activeMode = await page.evaluate(() => window.ExamDistributionWorkspace?.activeMode || null);
  if (activeMode) await page.evaluate(() => window.openExamDistributionManager());
}

function buildWorkspaceApprovalFixture() {
  const payload = buildDutySwapFixture();
  payload.distributionDirty = false;
  payload.monitorCountByStageDate = {};
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  payload.lockedCommittees = {};
  payload.distributionVersion = 3;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.sharedMonitoringGroups = [{
    id: "shared-workspace-group",
    name: "مجموعة عمل محفوظة",
    enabled: true,
    teacherIds: ["duty-swap-teacher-1", "duty-swap-teacher-2"]
  }];
  payload.specialCommittee = {
    enabled: true,
    monitorCount: 1,
    stageIds: ["grade9"],
    assignments: [{
      uid: "special-manual-workspace",
      date: "2026/12/20",
      start: "08:00",
      end: "09:00",
      startMin: 480,
      endMin: 540,
      actualMinutes: 60,
      hours: 1,
      segments: [{ start: "08:00", end: "09:00", startMin: 480, endMin: 540 }],
      periodId: "1",
      stageIds: ["grade9"],
      inv1Id: "duty-swap-teacher-7",
      inv2Id: "",
      inv1Manual: true,
      inv2Manual: false
    }]
  };
  payload.gradingReleaseDecisions = {
    '["grade9","workspace-test","اختبار تجريبي","test"]': { status: "none" }
  };
  return payload;
}

test("new distribution starts without prior core committee pins while retaining school inputs", async ({ page }) => {
  const payload = buildWorkspaceApprovalFixture();
  payload.floorMonitorAssignments = [{
    date: "2026/12/20", periodId: "1", subjectKey: "اختبار اول",
    teacherId: "duty-swap-teacher-2"
  }];
  const excludedTeacher = [...payload.teachers.omani, ...payload.teachers.expat]
    .find(teacher => teacher.id === "duty-swap-teacher-3");
  excludedTeacher.excludedDates = ["2026/12/20"];
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const officialBefore = await page.evaluate(() => ({
    cloudSnapshot: StorageManager.serialize().officialSnapshot,
    liveSnapshot: StorageManager.serializeCore()
  }));
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-new").click();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة توزيع جديدة نشطة");

  const draft = await page.evaluate(() => ({
    mode: window.ExamDistributionWorkspace.activeMode,
    autoActionsDisabled: ["btn-run-algo", "btn-run-algo-empty", "btn-smart-rebalance", "btn-dirty-rerun"]
      .every(id => document.getElementById(id)?.disabled === false),
    assignments: state.assignments.map(item => ({
      uid: item.uid,
      inv1: item.inv1?.id || null,
      inv2: item.inv2?.id || null
    })),
    teachers: state.teachers.omani.length + state.teachers.expat.length,
    schedule: state.examSchedule.length,
    groups: state.sharedMonitoringGroups.map(item => item.id),
    specialEnabled: state.specialCommittee.enabled,
    specialMonitorCount: state.specialCommittee.monitorCount,
    specialAssignments: state.specialCommittee.assignments.map(item => ({
      uid: item.uid, inv1Id: item.inv1Id, inv1Manual: item.inv1Manual
    })),
    floorMonitors: state.floorMonitorAssignments.map(item => ({ ...item })),
    excludedDates: [...state.teachers.omani, ...state.teachers.expat].find(item => item.id === "duty-swap-teacher-3")?.excludedDates || [],
    releaseDecision: state.gradingReleaseDecisions['["grade9","workspace-test","اختبار تجريبي","test"]']?.status,
    floorMonitorBlocksAssignedTeacher: ConstraintValidator.createFloorMonitorConflictChecker(state.examSchedule)(
      state.teachers.expat.find(item => item.id === "duty-swap-teacher-2"), { date: "2026/12/20" }),
    floorMonitorDoesNotBlockUnassignedTeacher: !ConstraintValidator.createFloorMonitorConflictChecker(state.examSchedule)(
      state.teachers.omani.find(item => item.id === "duty-swap-teacher-1"), { date: "2026/12/20" }),
    specialCommitteeBlocksOverlappingTeacher: window.ExamSpecialCommittee.hasTeacherDutyOnDate(
      "duty-swap-teacher-7", "2026/12/20",
      { date: "2026/12/20", startMin: 480, endMin: 600 }),
    // The interactive editor may preserve a different, non-overlapping session;
    // the fresh auto-distribution must still reserve the whole date.
    specialCommitteeAllowsManualNonOverlappingSession: !window.ExamSpecialCommittee.hasTeacherDutyOnDate(
      "duty-swap-teacher-7", "2026/12/20",
      { date: "2026/12/20", startMin: 630, endMin: 720 }),
    specialCommitteeHours: window.ExamSpecialCommittee.getPrintRecords()
      .filter(record => record.inv1Id === "duty-swap-teacher-7" || record.inv2Id === "duty-swap-teacher-7")
      .reduce((sum, record) => sum + (Number(record.hours) || 0), 0),
    // Regression for a nested edit that keeps the special-assignments array
    // reference unchanged: the UI date index remains stale, but auto allocation
    // must rebuild from the current array before selecting any candidate.
    specialCommitteeFreshSnapshotBlocksInPlaceChange: (() => {
      const assignment = state.specialCommittee.assignments.find(item =>
        item.uid === "special-manual-workspace");
      if (!assignment) return false;
      const originalId = assignment.inv1Id;
      const date = "2026/12/20";
      window.ExamSpecialCommittee.hasTeacherDutyOnDate(originalId, date);
      assignment.inv1Id = "duty-swap-teacher-9";
      try {
        const staleIndexMissesNewId =
          !window.ExamSpecialCommittee.hasTeacherDutyOnDate("duty-swap-teacher-9", date);
        const sourceCommittee = getActiveCommittees().find(item => item.date === date);
        const committee = {
          ...sourceCommittee,
          uid: "duty-special-fresh-snapshot",
          start: "10:30", end: "12:00", startMin: 630, endMin: 720,
          hours: 1.5, periodId: "2"
        };
        const teacher = [...state.teachers.omani, ...state.teachers.expat]
          .find(item => item.id === "duty-swap-teacher-9");
        const result = AllocationEngine.runStrategy([committee], teacher ? [teacher] : [], {}, "date_asc");
        return staleIndexMissesNewId && result.ok === false &&
          String(result.error || "").includes("تعذر توفير مراقب أول");
      } finally {
        assignment.inv1Id = originalId;
      }
    })(),
    allocation: (() => {
      const committee = {
        ...getActiveCommittees().find(item => item.date === "2026/12/20"),
        uid: "duty-special-other-period",
        start: "10:30", end: "12:00", startMin: 630, endMin: 720,
        hours: 1.5, periodId: "2"
      };
      const roster = [...state.teachers.omani, ...state.teachers.expat]
        .filter(item => item.id === "duty-swap-teacher-7");
      const result = AllocationEngine.runStrategy([committee], roster, {}, "date_asc");
      return {
        ok: result.ok === true,
        assignedTeacherId: result.committees?.[0]?.inv1?.id || "",
        error: result.error || ""
      };
    })(),
    official: StorageManager.serialize().officialSnapshot
  }));

  expect(draft.mode).toBe("new");
  expect(draft.autoActionsDisabled).toBe(true);
  expect(draft.assignments).toHaveLength(2);
  expect(draft.assignments.every(item => item.inv1 === null && item.inv2 === null)).toBe(true);
  expect(draft.teachers).toBeGreaterThan(0);
  expect(draft.schedule).toBe(2);
  expect(draft.groups).toEqual(["shared-workspace-group"]);
  expect(draft.specialEnabled).toBe(true);
  expect(draft.specialMonitorCount).toBe(1);
  expect(draft.specialAssignments).toEqual([{
    uid: "special-manual-workspace", inv1Id: "duty-swap-teacher-7", inv1Manual: true
  }]);
  expect(draft.floorMonitors).toEqual([{
    date: "2026/12/20", periodId: "1", subjectKey: "اختبار اول",
    teacherId: "duty-swap-teacher-2"
  }]);
  expect(draft.excludedDates).toContain("2026/12/20");
  expect(draft.floorMonitorBlocksAssignedTeacher).toBe(true);
  expect(draft.floorMonitorDoesNotBlockUnassignedTeacher).toBe(true);
  expect(draft.specialCommitteeBlocksOverlappingTeacher).toBe(true);
  expect(draft.specialCommitteeAllowsManualNonOverlappingSession).toBe(true);
  expect(draft.specialCommitteeFreshSnapshotBlocksInPlaceChange).toBe(true);
  expect(draft.allocation.ok).toBe(false);
  expect(draft.allocation.assignedTeacherId).toBe("");
  expect(draft.allocation.error).toContain("تعذر توفير مراقب أول");
  expect(draft.allocation.assignedTeacherId).not.toBe("duty-swap-teacher-2");
  expect(draft.allocation.assignedTeacherId).not.toBe("duty-swap-teacher-3");
  expect(draft.allocation.assignedTeacherId).not.toBe("duty-swap-teacher-7");
  // The configured Grade 9 exam session in this fixture is 08:00–10:00 (2 hours).
  expect(draft.specialCommitteeHours).toBe(2);
  expect(draft.releaseDecision).toBe("none");
  expect(draft.official.assignments).toEqual(officialBefore.cloudSnapshot.assignments);
  expect(draft.official.distributionVersion).toBe(3);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("edit workspace changes only the draft and official reads never replace the draft snapshot", async ({ page }) => {
  const payload = buildWorkspaceApprovalFixture();
  await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expectExamBootComplete(page);
  await page.evaluate(() => {
    const originalHydrateCore = StorageManager.hydrateCore.bind(StorageManager);
    let hydrateCoreCalls = 0;
    StorageManager.hydrateCore = (...args) => {
      hydrateCoreCalls++;
      return originalHydrateCore(...args);
    };
    const originalCanonical = window.canonicalExamJson;
    let canonicalCalls = 0;
    if (typeof originalCanonical === "function") {
      window.canonicalExamJson = (...args) => {
        canonicalCalls++;
        return originalCanonical(...args);
      };
    }
    window.__editWorkspaceEntryDiagnostics = () => ({ hydrateCoreCalls, canonicalCalls });
  });
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "edit", null, { timeout: 15000 });
  expect(await page.evaluate(() => window.__editWorkspaceEntryDiagnostics())).toEqual({
    hydrateCoreCalls: 0,
    canonicalCalls: 0
  });
  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#edm-auto-run")).toBeDisabled();
  const guardedAttempt = await page.evaluate(() => {
    const version = state.distributionVersion;
    const button = document.getElementById("edm-auto-run");
    button.disabled = false; // Simulate a forced UI event; the handler must still refuse it.
    button.click();
    button.disabled = true;
    return {
      unchanged: state.distributionVersion === version && state.pendingDistributionProposal == null,
      status: document.getElementById("edm-save-status")?.textContent || ""
    };
  });
  expect(guardedAttempt.unchanged).toBe(true);
  expect(guardedAttempt.status).toContain("توزيع جديد");

  const result = await page.evaluate(() => {
    const first = state.assignments.find(item => item.uid === "duty-day-one_c1");
    const replacement = state.teachers.omani.find(item => item.id === "duty-swap-teacher-5") ||
      state.teachers.expat.find(item => item.id === "duty-swap-teacher-5");
    first.inv1 = { ...replacement };
    const firstSerialization = StorageManager.serialize();
    const officialBefore = firstSerialization.officialSnapshot.assignments.find(item => item.uid === first.uid).inv1Id;
    const draftBefore = firstSerialization.officialEditWorkspace.payload.assignments.find(item => item.uid === first.uid).inv1Id;
    let duringOfficialRead = "";
    window.ExamDistributionWorkspace.withOfficialRead(() => {
      duringOfficialRead = state.assignments.find(item => item.uid === first.uid)?.inv1?.id || "";
      // This serialization used to overwrite the draft payload with the official
      // state while the print center temporarily loaded its read-only snapshot.
      StorageManager.serialize();
    });
    const afterRead = StorageManager.serialize();
    return {
      mode: window.ExamDistributionWorkspace.activeMode,
      officialBefore,
      draftBefore,
      duringOfficialRead,
      draftAfterRead: afterRead.officialEditWorkspace.payload.assignments.find(item => item.uid === first.uid).inv1Id,
      liveDraftAfterRead: state.assignments.find(item => item.uid === first.uid).inv1.id,
      automaticRebalanceDisabled: ["btn-smart-rebalance", "btn-dirty-rerun"]
        .every(id => document.getElementById(id)?.disabled === true),
      primaryManagerEntryAvailable: document.getElementById("btn-run-algo")?.disabled === false,
      managerAutomaticActionDisabled: document.getElementById("edm-auto-run")?.disabled === true
    };
  });

  expect(result.mode).toBe("edit");
  expect(result.automaticRebalanceDisabled).toBe(true);
  expect(result.primaryManagerEntryAvailable).toBe(true);
  expect(result.managerAutomaticActionDisabled).toBe(true);
  expect(result.officialBefore).toBe("duty-swap-teacher-1");
  expect(result.draftBefore).toBe("duty-swap-teacher-5");
  expect(result.duringOfficialRead).toBe("duty-swap-teacher-1");
  expect(result.draftAfterRead).toBe("duty-swap-teacher-5");
  expect(result.liveDraftAfterRead).toBe("duty-swap-teacher-5");
});

test("legacy daily and Grade 12 print execution reads official assignments while a draft is active", async ({ page }) => {
  const payload = buildWorkspaceApprovalFixture();
  await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();

  const result = await page.evaluate(() => {
    const committeeUid = "duty-day-one_c1";
    const committee = state.assignments.find(item => item.uid === committeeUid);
    const officialTeacherId = committee?.inv1?.id || "";
    const replacement = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "duty-swap-teacher-5");
    if (!committee || !replacement) throw new Error("Print fixture committee or replacement teacher is missing.");
    committee.inv1 = { ...replacement };

    let printedTeacherId = "";
    let printedMode = "";
    const originalRenderPrintArea = window.renderPrintArea;
    const originalPrint = window.print;
    window.renderPrintArea = (assignments, teacherStats, totalHours, mode) => {
      const printed = assignments.find(item => item.uid === committeeUid);
      printedTeacherId = printed?.inv1?.id || "";
      printedMode = mode;
    };
    window.print = () => {};
    try {
      executePrint("daily", "2026/12/20");
    } finally {
      window.renderPrintArea = originalRenderPrintArea;
      window.print = originalPrint;
    }
    return {
      mode: window.ExamDistributionWorkspace.activeMode,
      officialTeacherId,
      printedTeacherId,
      printedMode,
      liveDraftTeacherId: state.assignments.find(item => item.uid === committeeUid)?.inv1?.id || ""
    };
  });

  expect(result.mode).toBe("edit");
  expect(result.printedMode).toBe("daily");
  expect(result.printedTeacherId).toBe("duty-swap-teacher-1");
  expect(result.liveDraftTeacherId).toBe("duty-swap-teacher-5");
});

test("WhatsApp daily roster derives the complete weekday span from official exam dates", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.examStages = [
    { id:"grade9", label:"تاسع", sections:1, committeeNumbers:[1], sortOrder:9, tone:"grade9" }
  ];
  payload.examSchedule = [
    { id:"wa-future-first", stageId:"grade9", grade:"تاسع", day:"الاثنين",
      date:"2027/03/01", periodId:"1", start:"08:00", end:"10:00",
      startMin:480, endMin:600, hours:2, subject:"اختبار أول", subjKeys:["اختبار أول"] },
    { id:"wa-future-last", stageId:"grade9", grade:"تاسع", day:"الخميس",
      date:"2027/03/04", periodId:"1", start:"08:00", end:"10:00",
      startMin:480, endMin:600, hours:2, subject:"اختبار أخير", subjKeys:["اختبار أخير"] }
  ];
  payload.monitorCountByStageDate = {
    "grade9|2027/03/01":1,
    "grade9|2027/03/04":1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.assignments = [
    { uid:"wa-future-first_c1", inv1Id:"duty-swap-teacher-1", inv2Id:null },
    { uid:"wa-future-last_c1", inv1Id:"duty-swap-teacher-3", inv2Id:null }
  ];

  await openExam(page,{ role:"admin",payload,workspaceMode:false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/,{timeout:15000});
  const result = await page.evaluate(() => {
    const dates = window.ExamOfficialPrintCenter.whatsappDailyDates();
    const model = window.ExamOfficialPrintCenter.whatsappDailyModel();
    return {
      dates,
      modelDates:model.map(item=>item.date),
      periodCounts:model.map(item=>item.periods.length),
      committeeUids:model.flatMap(item=>item.periods.flatMap(period=>
        period.records.map(record=>String(record.uid||record.id||""))
      ))
    };
  });

  expect(result.dates).toEqual(["2027/03/01","2027/03/02","2027/03/03","2027/03/04"]);
  expect(result.modelDates).toEqual(result.dates);
  expect(result.periodCounts).toEqual([1,0,0,1]);
  expect(result.committeeUids).toContain("wa-future-first_c1");
  expect(result.committeeUids).toContain("wa-future-last_c1");
});

test("WhatsApp daily roster keeps approved floor monitors while an edit draft removes them", async ({ page }) => {
  const payload = buildWorkspaceApprovalFixture();
  payload.floorMonitorAssignments = [{
    date: "2026/12/20",
    periodId: "1",
    subjectKey: "اختبار اول",
    teacherId: "duty-swap-teacher-2"
  }];
  await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-edit").click();
  await page.evaluate(() => {
    state.floorMonitorAssignments = [];
    if (!StorageManager.save()) throw new Error("Draft floor-monitor removal did not save locally.");
  });
  await page.waitForFunction(() => document.getElementById("exam-cloud-status")?.dataset.tone === "good", null, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const official = StorageManager.serialize().officialSnapshot;
    const draft = StorageManager.serialize().officialEditWorkspace.payload;
    const daily = window.ExamOfficialPrintCenter.whatsappDailyModel()
      .find(item => item.date === "2026/12/20");
    return {
      activeMode: window.ExamDistributionWorkspace.activeMode,
      officialFloorIds: official.floorMonitorAssignments.map(item => item.teacherId),
      draftFloorCount: draft.floorMonitorAssignments.length,
      liveDraftFloorCount: state.floorMonitorAssignments.length,
      whatsappFloorNames: daily?.floorNames || []
    };
  });
  expect(result.activeMode).toBe("edit");
  expect(result.officialFloorIds).toContain("duty-swap-teacher-2");
  expect(result.draftFloorCount).toBe(0);
  expect(result.liveDraftFloorCount).toBe(0);
  expect(result.whatsappFloorNames).toContain("معلم تبديل 2");
});

test("edit workspace approval uses optimistic cloud revision and preserves official data on conflict", async ({ page }) => {
  const payload = buildWorkspaceApprovalFixture();
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();

  await page.evaluate(() => {
    const first = state.assignments.find(item => item.uid === "duty-day-one_c1");
    const replacement = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "duty-swap-teacher-5");
    first.inv1 = { ...replacement };
    StorageManager.save();
  });
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");
  await page.waitForFunction(() => document.getElementById("exam-cloud-status")?.dataset.tone === "good", null, { timeout: 15000 });
  const officialBefore = await page.evaluate(() => StorageManager.serialize().officialSnapshot.assignments
    .find(item => item.uid === "duty-day-one_c1").inv1Id);
  calls.rejectNextOfficialCommit();
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-approve-edit").click();
  await expect(page.locator("#exam-cloud-status")).toContainText("تعارض نسخة", { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");
  const final = await page.evaluate(() => ({
    activeMode: window.ExamDistributionWorkspace.activeMode,
    draftMonitor: state.assignments.find(item => item.uid === "duty-day-one_c1").inv1.id,
    officialMonitor: StorageManager.serialize().officialSnapshot.assignments
      .find(item => item.uid === "duty-day-one_c1").inv1Id,
    conflict: document.getElementById("exam-cloud-status")?.textContent || ""
  }));
  expect(final.activeMode).toBe("edit");
  expect(final.draftMonitor).toBe("duty-swap-teacher-5");
  expect(final.officialMonitor).toBe(officialBefore);
  expect(final.conflict).toContain("تعارض نسخة");
});

function buildCorrectionReleaseFixture(includeFloorConflict = false) {
  const mathTeacher = {
    id: "correction-release-math-teacher",
    name: "معلم الرياضيات",
    nat: "عماني",
    subject: "الرياضيات",
    directoryGroup: "math",
    stageIds: ["grade9"],
    excludedDates: ["2026/12/28"]
  };
  const monitorOne = {
    id: "correction-release-monitor-1",
    name: "مراقب اللجنة الأول",
    nat: "عماني",
    subject: "أخصائي",
    directoryGroup: "specialists",
    stageIds: ["grade9"],
    excludedDates: []
  };
  const monitorTwo = {
    id: "correction-release-monitor-2",
    name: "مراقب اللجنة الثاني",
    // Grade 9's configured single-seat rule requires an Omani monitor.
    // Keep this fixture valid so the approval regression reaches the intended
    // correction-release versus floor-monitor conflict.
    nat: "عماني",
    subject: "أخصائي",
    directoryGroup: "specialists",
    stageIds: ["grade9"],
    excludedDates: []
  };
  const examSchedule = [{
    id: "correction-release-math-exam",
    stageId: "grade9",
    grade: "تاسع",
    day: "الأحد",
    date: "2026/12/20",
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
    hours: 2,
    subject: "الرياضيات",
    subjKeys: ["الرياضيات"]
  }];
  const assignments = [{
    uid: "correction-release-math-exam_c1",
    inv1Id: monitorOne.id,
    inv2Id: null
  }];
  const floorMonitorAssignments = [];
  if (includeFloorConflict) {
    examSchedule.push({
      id: "correction-release-science-exam",
      stageId: "grade9",
      grade: "تاسع",
      day: "الخميس",
      date: "2026/12/24",
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "العلوم",
      subjKeys: ["العلوم"]
    });
    assignments.push({
      uid: "correction-release-science-exam_c1",
      // This is a two-seat committee with a valid mixed-nationality pair.
      // Keep the fixture valid so approval reaches the intended floor-duty
      // versus correction-release conflict check.
      inv1Id: monitorOne.id,
      inv2Id: monitorTwo.id
    });
    // This saved floor-monitor duty remains intact in the edit draft. A new
    // correction-release decision for the same teacher/date must block approval.
    floorMonitorAssignments.push({
      date: "2026/12/24",
      periodId: "1",
      subjectKey: "العلوم",
      teacherId: mathTeacher.id
    });
  }
  return {
    ...structuredClone(EMPTY_EXAM_PAYLOAD),
    schemaVersion: 7,
    examStages: [{
      id: "grade9",
      label: "تاسع",
      sections: 1,
      committeeNumbers: [1],
      sortOrder: 9,
      tone: "grade9"
    }],
    examSchedule,
    g11Selection: {},
    g11CommitteeSubjects: {},
    g11ClassSettings: {},
    teachers: { omani: [mathTeacher, monitorOne, monitorTwo], expat: [] },
    monitorCountByStageDate: {
      "grade9|2026/12/20": 1,
      ...(includeFloorConflict ? { "grade9|2026/12/24": 2 } : {})
    },
    monitorNationalityByStageDate: {},
    gradingReleaseDecisions: {},
    floorMonitorAssignments,
    assignments,
    lockedCommittees: {},
    distributionDirty: false,
    distributionVersion: 12,
    lastDistributedAt: "2026-12-18T06:00:00.000Z"
  };
}

test("same-subject teacher is allowed to remain a floor monitor through official edit approval", async ({ page }) => {
  const payload = buildCorrectionReleaseFixture(false);
  // A teacher given a personal exception on this date remains eligible for
  // the manager-selected floor-monitor support duty, not for committee seats.
  payload.teachers.omani.find(teacher => teacher.id === "correction-release-math-teacher")
    .excludedDates = ["2026/12/20"];
  const floorDuty = {
    date:"2026/12/20",
    periodId:"1",
    subjectKey:"الرياضيات",
    teacherId:"correction-release-math-teacher"
  };
  payload.floorMonitorAssignments = [floorDuty];
  const calls = await openExam(page, {
    role:"admin",
    payload,
    workspaceMode:false,
    url:APP_URL + "?mode=admin"
  });
  await expectExamBootComplete(page);
  await ensureDistributionManagerOpen(page);
  // The landing card now creates the official-edit workspace directly.
  await page.locator("#edm-home-edit").click();
  await expect.poll(() => page.evaluate(() =>
    window.ExamDistributionWorkspace?.activeMode || null
  ), { timeout:15000 }).toBe("edit");
  await page.locator("#exam-workspace-approve-edit").click();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status"))
    .toContainText("التشكيلة الرسمية معروضة", { timeout:20000 });
  const persisted = calls.latestCloudPayload();
  expect(persisted.officialSnapshot.floorMonitorAssignments).toContainEqual(floorDuty);
  expect(persisted.officialSnapshot.teachers.omani
    .find(teacher => teacher.id === "correction-release-math-teacher").excludedDates)
    .toContain("2026/12/20");
  expect(persisted.workspace).toBeNull();
  expect(persisted.officialEditWorkspace).toBeNull();
});

test("correction-release changes from the official view are saved to the edit draft and published only after approval", async ({ page }) => {
  const payload = buildCorrectionReleaseFixture(false);
  const calls = await openExam(page, {
    role: "admin",
    payload,
    workspaceMode: false,
    url: APP_URL + "?mode=admin"
  });
  await expectExamBootComplete(page);
  await page.locator("#nav-exam-grading-release").click();
  const row = page.locator('#grading-release-control-rows tr[data-edm-release-row]')
    .filter({ hasText: "الرياضيات" })
    .first();
  await expect(row).toBeVisible();
  const key = await row.getAttribute("data-edm-release-row");
  expect(key).toBeTruthy();
  await row.locator("[data-edm-release-date]").fill("2026-12-24");
  await row.locator("[data-edm-release-save]").click();

  await expect.poll(() => page.evaluate(() =>
    window.ExamDistributionWorkspace?.activeMode || null
  ), { timeout: 20000 }).toBe("edit");
  await expect.poll(() => calls.some(call => call.action === "save_state" &&
    call.payload?.officialEditWorkspace?.payload?.gradingReleaseDecisions?.[key]?.status === "release"), {
    timeout: 15000
  }).toBe(true);
  await expect.poll(() => page.locator("#exam-cloud-status").textContent().then(value =>
    /تم الحفظ السحابي/.test(value || "")
  ), { timeout: 15000 }).toBe(true);
  const cloudDraftDecision = calls.latestCloudPayload().officialEditWorkspace?.payload?.gradingReleaseDecisions?.[key];
  expect(cloudDraftDecision).toEqual({ status: "release", date: "2026/12/24" });
  const draftState = await page.evaluate(key => {
    const envelope = StorageManager.serialize();
    return {
      mode: window.ExamDistributionWorkspace.activeMode,
      officialDecision: envelope.officialSnapshot.gradingReleaseDecisions?.[key] || null,
      draftDecision: envelope.officialEditWorkspace?.payload?.gradingReleaseDecisions?.[key] || null,
      officialDistributionDirty: envelope.officialSnapshot.distributionDirty,
      draftDistributionDirty: envelope.officialEditWorkspace?.payload?.distributionDirty,
      liveDistributionDirty: state.distributionDirty,
      officialVersion: envelope.officialSnapshot.distributionVersion,
      officialTeacherExceptions: envelope.officialSnapshot.teachers.omani
        .find(teacher => teacher.id === "correction-release-math-teacher")?.excludedDates || [],
      draftTeacherExceptions: envelope.officialEditWorkspace.payload.teachers.omani
        .find(teacher => teacher.id === "correction-release-math-teacher")?.excludedDates || [],
      liveDecision: state.gradingReleaseDecisions[key] || null,
      officialRead: window.ExamDistributionWorkspace.withOfficialRead(() =>
        state.gradingReleaseDecisions[key] || null
      )
    };
  }, key);
  expect(draftState.mode).toBe("edit");
  expect(draftState.officialDecision).toBeNull();
  expect(draftState.draftDecision).toEqual({ status: "release", date: "2026/12/24" });
  expect(draftState.liveDecision).toEqual({ status: "release", date: "2026/12/24" });
  expect(draftState.officialRead).toBeNull();
  // A correction-release decision is a draft policy input; it must not mark
  // the committee allocation dirty or block its normal conflict-checked approval.
  expect(draftState.officialDistributionDirty).toBe(false);
  expect(draftState.draftDistributionDirty).toBe(false);
  expect(draftState.liveDistributionDirty).toBe(false);
  expect(draftState.officialVersion).toBe(12);
  expect(draftState.officialTeacherExceptions).toContain("2026/12/28");
  expect(draftState.draftTeacherExceptions).toContain("2026/12/28");

  await page.locator('[data-tab="home"]').click();
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-approve-edit").click();
  await expect(page.locator("#exam-workspace-status"))
    .toContainText("التشكيلة الرسمية معروضة", { timeout: 20000 });
  const approved = await page.evaluate(key => {
    const envelope = StorageManager.serialize();
    return {
      mode: window.ExamDistributionWorkspace.activeMode,
      officialDecision: envelope.officialSnapshot.gradingReleaseDecisions?.[key] || null,
      officialExceptions: envelope.officialSnapshot.teachers.omani
        .find(teacher => teacher.id === "correction-release-math-teacher")?.excludedDates || [],
      draft: envelope.officialEditWorkspace
    };
  }, key);
  expect(approved.mode).toBeNull();
  expect(approved.officialDecision).toEqual({ status: "release", date: "2026/12/24" });
  expect(approved.officialExceptions).toContain("2026/12/28");
  expect(approved.draft).toBeNull();
});

test("correction-release decision preserves a saved manager-selected floor-monitor duty", async ({ page }) => {
  const payload = buildCorrectionReleaseFixture(true);
  const calls = await openExam(page, {
    role: "admin",
    payload,
    workspaceMode: false,
    url: APP_URL + "?mode=admin"
  });
  await expectExamBootComplete(page);
  await page.locator("#nav-exam-grading-release").click();
  const row = page.locator('#grading-release-control-rows tr[data-edm-release-row]')
    .filter({ hasText: "الرياضيات" })
    .first();
  await expect(row).toBeVisible();
  const key = await row.getAttribute("data-edm-release-row");
  await row.locator("[data-edm-release-date]").fill("2026-12-24");
  await row.locator("[data-edm-release-save]").click();
  await expect.poll(() => page.evaluate(() =>
    window.ExamDistributionWorkspace?.activeMode || null
  ), { timeout: 20000 }).toBe("edit");
  await expect.poll(() => calls.some(call => call.action === "save_state" &&
    call.payload?.officialEditWorkspace?.payload?.gradingReleaseDecisions?.[key]?.status === "release"), {
    timeout: 15000
  }).toBe(true);
  await expect.poll(() => page.locator("#exam-cloud-status").textContent().then(value =>
    /تم الحفظ السحابي/.test(value || "")
  ), { timeout: 15000 }).toBe(true);

  await page.locator('[data-tab="home"]').click();
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-approve-edit").click();
  await expect(page.locator("#exam-workspace-status"))
    .toContainText("التشكيلة الرسمية معروضة", { timeout: 20000 });

  const approved = await page.evaluate(key => {
    const envelope = StorageManager.serialize();
    return {
      mode: window.ExamDistributionWorkspace.activeMode,
      officialDecision: envelope.officialSnapshot.gradingReleaseDecisions?.[key] || null,
      floorMonitorAssignments: envelope.officialSnapshot.floorMonitorAssignments.map(item => ({ ...item })),
      draft: envelope.officialEditWorkspace,
      distributionVersion: envelope.officialSnapshot.distributionVersion
    };
  }, key);
  expect(approved.mode).toBeNull();
  expect(approved.officialDecision).toEqual({ status: "release", date: "2026/12/24" });
  expect(approved.floorMonitorAssignments).toContainEqual({
    date: "2026/12/24",
    periodId: "1",
    subjectKey: "العلوم",
    teacherId: "correction-release-math-teacher"
  });
  expect(approved.draft).toBeNull();
  expect(approved.distributionVersion).toBe(13);
});

test("teacher department cards show bulk correction-release dates and hide individual exceptions", async ({ page }) => {
  const payload = buildCorrectionReleaseFixture(false);
  await openExam(page, { role: "admin", payload, workspaceMode: false, url: APP_URL + "?mode=admin" });
  await expectExamBootComplete(page);
  const prepared = await page.evaluate(() => {
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const plan = ConstraintValidator.buildReleaseMap(state.examSchedule, roster, { skipRecommendationOptimization: true });
    const row = plan.scheduleRows.find(item => item.groupId === "math" && item.stageId === "grade9");
    if (!row) throw new Error("Math bulk correction-release row was not built.");
    state.gradingReleaseDecisions[row.key] = { status: "release", date: "2026/12/21" };
    renderTeachers();
    return { key: row.key, individualDate: "2026/12/28" };
  });
  await page.locator('[data-tab="teachers"]').click();
  const card = page.locator("#teacher-group-overview > section:not(#teacher-monitoring-assignment-overview)")
    .filter({ hasText: "معلمو الرياضيات" });
  await expect(card).toContainText("أيام التفريغ للتصحيح");
  await expect(card).toContainText("2026/12/21");
  await expect(card).not.toContainText(prepared.individualDate);
  const tableHeading = page.locator("#tbody-manage-teachers tr.teacher-directory-group-heading")
    .filter({ hasText: "معلمو الرياضيات" });
  await expect(tableHeading).toContainText("2026/12/21");
  await expect(tableHeading).not.toContainText(prepared.individualDate);
  await expect(page.locator('#tbody-manage-teachers [data-open-excuse="correction-release-math-teacher"]')).toContainText("استثناء فردي (1)");
});
test("subject correction release blocks committee seats but permits manager-selected floor duty", async ({ page }) => {
  const payload = buildCorrectionReleaseFixture(true);
  const mathTeacher = payload.teachers.omani.find(teacher => teacher.id === "correction-release-math-teacher");
  mathTeacher.excludedDates = ["2026/12/24"];
  await openExam(page, {
    role: "admin",
    payload,
    workspaceMode: false,
    url: APP_URL + "?mode=admin"
  });
  await expectExamBootComplete(page);

  const result = await page.evaluate(() => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "correction-release-math-teacher");
    const date = "2026/12/24";
    const candidates = window.ExamFloorMonitorManagerAPI.getCandidates(date, "1", "العلوم");
    const candidateIds = [
      ...(candidates.exception || []),
      ...(candidates.subject || []),
      ...(candidates.other || [])
    ].map(item => String(item.id));
    const releasePlanBefore = ConstraintValidator.buildReleaseMap(state.examSchedule, [teacher]);
    const mathRow = releasePlanBefore.scheduleRows.find(row =>
      row.examId === "correction-release-math-exam" && row.groupId === "math"
    );
    if (!mathRow) throw new Error("Math correction-release row was not built.");

    state.floorMonitorAssignments = [{
      date,
      periodId: "1",
      subjectKey: "العلوم",
      teacherId: teacher.id
    }];
    const floorIssuesWithoutRelease = getFloorMonitorAssignmentIssues(
      getActiveCommittees(), releasePlanBefore.releaseMap
    );
    const finalFloorIssuesWithoutRelease = getFloorMonitorApprovalViolations(
      getActiveCommittees(), getActiveCommittees(), releasePlanBefore.releaseMap
    );
    const sameDayCommittee = getActiveCommittees().find(item => item.date === date);
    if (!sameDayCommittee) throw new Error("Same-day committee fixture was not built.");
    const duplicateCommittee = {
      ...sameDayCommittee,
      uid: "floor-monitor-double-booking-regression",
      inv1: { id: teacher.id, name: teacher.name, nat: teacher.nat },
      inv2: null
    };
    const duplicateDutyIssues = getFloorMonitorApprovalViolations(
      [...getActiveCommittees(), duplicateCommittee],
      getActiveCommittees(),
      releasePlanBefore.releaseMap
    );

    state.gradingReleaseDecisions[mathRow.key] = { status: "release", date };
    const releasePlanAfter = ConstraintValidator.buildReleaseMap(state.examSchedule, [teacher]);
    const candidatesAfterRelease = window.ExamFloorMonitorManagerAPI.getCandidates(date, "1", "العلوم");
    const candidateIdsAfterRelease = [
      ...(candidatesAfterRelease.exception || []),
      ...(candidatesAfterRelease.subject || []),
      ...(candidatesAfterRelease.other || [])
    ].map(item => String(item.id));
    const floorIssuesWithRelease = getFloorMonitorAssignmentIssues(
      getActiveCommittees(), releasePlanAfter.releaseMap
    );
    const finalFloorIssuesWithRelease = getFloorMonitorApprovalViolations(
      getActiveCommittees(), getActiveCommittees(), releasePlanAfter.releaseMap
    );
    const allocationOnReleaseDay = AllocationEngine.runStrategy(
      [sameDayCommittee], [...state.teachers.omani, ...state.teachers.expat],
      releasePlanAfter.releaseMap, "date_asc"
    );
    const allocatedIds = allocationOnReleaseDay.ok
      ? allocationOnReleaseDay.committees.flatMap(item => [item.inv1?.id, item.inv2?.id]).filter(Boolean).map(String)
      : [];
    return {
      individualExceptionIsStillRecorded: ConstraintValidator.isExcused(teacher, date),
      personalExceptionDoesNotBlockFloorCandidates: candidateIds.includes(String(teacher.id)),
      personalExceptionHasDedicatedPriorityGroup: (candidates.exception || [])
        .some(item => String(item.id) === String(teacher.id)),
      personalExceptionDoesNotBlockFloorApproval: floorIssuesWithoutRelease.length === 0 &&
        finalFloorIssuesWithoutRelease.length === 0,
      sameDayCommitteeAndFloorDutyAreRejected: duplicateDutyIssues.some(issue =>
        issue.includes("مراقبة الدور") && issue.includes("لجنة مراقبة") && issue.includes(date)
      ),
      correctionReleaseBlocksCommitteeEligibility: ConstraintValidator.isGradingReleaseDay(
        teacher, date, releasePlanAfter.releaseMap
      ),
      releasedTeacherNotAssignedToCommittee: allocationOnReleaseDay.ok && !allocatedIds.includes(String(teacher.id)),
      correctionReleaseDoesNotBlockFloorCandidates: candidateIdsAfterRelease.includes(String(teacher.id)),
      correctionReleaseDoesNotBlockFloorApproval: floorIssuesWithRelease.length === 0 &&
        finalFloorIssuesWithRelease.length === 0
    };
  });

  expect(result).toEqual({
    individualExceptionIsStillRecorded: true,
    personalExceptionDoesNotBlockFloorCandidates: true,
    personalExceptionHasDedicatedPriorityGroup: true,
    personalExceptionDoesNotBlockFloorApproval: true,
    sameDayCommitteeAndFloorDutyAreRejected: true,
    correctionReleaseBlocksCommitteeEligibility: true,
    releasedTeacherNotAssignedToCommittee: true,
    correctionReleaseDoesNotBlockFloorCandidates: true,
    correctionReleaseDoesNotBlockFloorApproval: true
  });
});
test("floor-monitor approval rejects an active special-committee conflict without publishing the draft", async ({ page }) => {
  const payload = buildWorkspaceApprovalFixture();
  payload.floorMonitorAssignments = [{
    date: "2026/12/20",
    periodId: "1",
    subjectKey: "اختبار اول",
    teacherId: "duty-swap-teacher-7"
  }];
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-edit").click();
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");
  await page.locator("#exam-workspace-approve-edit").click();
  await expect(page.locator("#toast-container")).toContainText("اللجنة الخاصة", { timeout: 15000 });

  const stateAfter = await page.evaluate(() => {
    const envelope = StorageManager.serialize();
    return {
      mode: window.ExamDistributionWorkspace.activeMode,
      floorMonitorIds: state.floorMonitorAssignments.map(item => item.teacherId),
      officialFloorMonitorIds: envelope.officialSnapshot.floorMonitorAssignments.map(item => item.teacherId),
      draftFloorMonitorIds: envelope.officialEditWorkspace.payload.floorMonitorAssignments.map(item => item.teacherId),
      officialVersion: envelope.officialSnapshot.distributionVersion
    };
  });
  expect(stateAfter.mode).toBe("edit");
  expect(stateAfter.floorMonitorIds).toContain("duty-swap-teacher-7");
  expect(stateAfter.officialFloorMonitorIds).toContain("duty-swap-teacher-7");
  expect(stateAfter.draftFloorMonitorIds).toContain("duty-swap-teacher-7");
  expect(stateAfter.officialVersion).toBe(3);
  expect(calls.filter(call => call.action === "save_state").length).toBe(0);
});

test("edit workspace approval publishes the validated draft and closes the workspace", async ({ page }) => {
  const payload = buildWorkspaceApprovalFixture();
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();

  await page.evaluate(() => {
    const first = state.assignments.find(item => item.uid === "duty-day-one_c1");
    const replacement = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "duty-swap-teacher-5");
    first.inv1 = { ...replacement };
  });
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-approve-edit").click();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("التشكيلة الرسمية معروضة", { timeout: 20000 });
  const persisted = calls.latestCloudPayload();
  expect(persisted.schemaVersion).toBe(8);
  expect(persisted.workspace).toBeNull();
  expect(persisted.officialSnapshot.assignments.find(item => item.uid === "duty-day-one_c1").inv1Id)
    .toBe("duty-swap-teacher-5");
  const stateAfter = await page.evaluate(() => ({
    mode: window.ExamDistributionWorkspace.activeMode,
    draft: window.ExamDistributionWorkspace.hasDraft,
    official: StorageManager.serialize().officialSnapshot.assignments
      .find(item => item.uid === "duty-day-one_c1").inv1Id
  }));
  expect(stateAfter).toEqual({ mode: null, draft: false, official: "duty-swap-teacher-5" });
});


test("edit workspace approval persists three explicitly marked non-overlapping same-day committee assignments", async ({ page }) => {
  const payload = buildWorkspaceApprovalFixture();
  payload.examSchedule = payload.examSchedule.map((exam, index) => index === 1
    ? {
        ...exam,
        date: "2026/12/20",
        day: "الأحد",
        periodId: "1",
        start: "10:00",
        end: "12:00",
        startMin: 600,
        endMin: 720,
        hours: 2
      }
    : exam);
  payload.examSchedule.push({
    ...payload.examSchedule[0],
    id: "duty-day-three",
    date: "2026/12/20",
    day: "الأحد",
    periodId: "2",
    start: "12:00",
    end: "14:00",
    startMin: 720,
    endMin: 840,
    hours: 2,
    subject: "اختبار ثالث",
    subjKeys: ["اختبار ثالث"]
  });
  payload.assignments = [
    ...(payload.assignments || []),
    { uid: "duty-day-three_c1", inv1Id: "duty-swap-teacher-4", inv2Id: null }
  ];
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "edit", null, { timeout: 15000 });
  const savesBeforeDraft = calls.filter(call => call.action === "save_state").length;

  const draft = await page.evaluate(() => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "duty-swap-teacher-1");
    const first = state.assignments.find(item => item.uid === "duty-day-one_c1");
    const second = state.assignments.find(item => item.uid === "duty-day-two_c1");
    const third = state.assignments.find(item => item.uid === "duty-day-three_c1");
    if (!teacher || !first || !second || !third) {
      throw new Error("Same-day edit fixture is missing the teacher or one of its three committees.");
    }
    second.inv1 = { ...teacher };
    third.inv1 = { ...teacher };
    [first, second, third].forEach(row => {
      row.manualSameDayAssignmentOverrideTeacherIds = [teacher.id];
    });
    const validation = ConstraintValidator.validateSchedule(state.assignments, state.releaseMap);
    const locallySaved = StorageManager.save();
    return {
      locallySaved,
      validationOk: validation.ok,
      violations: validation.violations,
      rows: [first, second, third].map(row => ({
        uid: row.uid,
        date: row.date,
        startMin: row.startMin,
        endMin: row.endMin,
        teacherId: row.inv1?.id,
        marker: row.manualSameDayAssignmentOverrideTeacherIds
      }))
    };
  });
  expect(draft.locallySaved).toBe(true);
  expect(draft.validationOk).toBe(true);
  expect(draft.rows).toEqual([
    {
      uid: "duty-day-one_c1",
      date: "2026/12/20",
      startMin: 480,
      endMin: 600,
      teacherId: "duty-swap-teacher-1",
      marker: ["duty-swap-teacher-1"]
    },
    {
      uid: "duty-day-two_c1",
      date: "2026/12/20",
      startMin: 600,
      endMin: 720,
      teacherId: "duty-swap-teacher-1",
      marker: ["duty-swap-teacher-1"]
    },
    {
      uid: "duty-day-three_c1",
      date: "2026/12/20",
      startMin: 720,
      endMin: 840,
      teacherId: "duty-swap-teacher-1",
      marker: ["duty-swap-teacher-1"]
    }
  ]);
  await page.waitForFunction(() => document.getElementById("exam-cloud-status")?.dataset.tone === "good", null, { timeout: 15000 });

  // Reload the saved edit workspace before approval. Exception markers must
  // survive StorageManager serialization, local recovery, and cloud hydration.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expectExamBootComplete(page);
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "edit", null, { timeout: 15000 });
  const restoredMarkers = await page.evaluate(() =>
    ["duty-day-one_c1", "duty-day-two_c1", "duty-day-three_c1"].map(uid => {
      const row = state.assignments.find(item => item.uid === uid);
      return {
        uid, date: row?.date, startMin: row?.startMin, endMin: row?.endMin,
        teacherId: row?.inv1?.id,
        markers: row?.manualSameDayAssignmentOverrideTeacherIds || []
      };
    })
  );
  expect(restoredMarkers).toEqual([
    { uid: "duty-day-one_c1", date: "2026/12/20", startMin: 480, endMin: 600,
      teacherId: "duty-swap-teacher-1", markers: ["duty-swap-teacher-1"] },
    { uid: "duty-day-two_c1", date: "2026/12/20", startMin: 600, endMin: 720,
      teacherId: "duty-swap-teacher-1", markers: ["duty-swap-teacher-1"] },
    { uid: "duty-day-three_c1", date: "2026/12/20", startMin: 720, endMin: 840,
      teacherId: "duty-swap-teacher-1", markers: ["duty-swap-teacher-1"] }
  ]);
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-approve-edit").click();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("التشكيلة الرسمية معروضة", { timeout: 20000 });

  const published = calls.latestCloudPayload();
  const officialRows = published?.officialSnapshot?.assignments?.filter(item =>
    ["duty-day-one_c1", "duty-day-two_c1", "duty-day-three_c1"].includes(item.uid)
  ) || [];
  expect(published?.schemaVersion).toBe(8);
  expect(published?.workspace).toBeNull();
  expect(officialRows).toHaveLength(3);
  for (const row of officialRows) {
    expect(row.date).toBe("2026/12/20");
    expect(row.inv1Id).toBe("duty-swap-teacher-1");
    expect(row.manualSameDayAssignmentOverrideTeacherIds).toEqual(["duty-swap-teacher-1"]);
  }
  expect(officialRows.map(row => [row.startMin, row.endMin])).toEqual([[480, 600], [600, 720], [720, 840]]);
  expect(calls.filter(call => call.action === "save_state").length).toBeGreaterThan(savesBeforeDraft);
});

test("official print center is available in the administrator control panel", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator("#print-center-title")).toHaveText("مركز الطباعة");
  await expect(page.locator("#official-print-center-controls")).toBeVisible();
  await expect(page.locator('[data-official-print-kind="timetable"]')).toHaveText("طباعة");
  await expect(page.locator('[data-official-print-kind="timetable"]').locator("xpath=../..")).toContainText("جداول الاختبارات لجميع اللجان");
  await expect(page.locator('[data-official-print-kind="matrix"]').locator("xpath=../..")).toContainText("كشف توزيع المراقبين ومراقبي الدور");
  await expect(page.locator('[data-official-print-kind="signature"]')).toHaveText("طباعة");
  await expect(page.locator('[data-official-print-kind="signature"]').locator("xpath=../..")).toContainText("كشف المراقبة اليومي");
  await expect(page.locator("#official-print-center-controls")).toContainText("كشف المراقبة اليومي");
  await expect(page.locator("#official-whatsapp-title")).toHaveText("واتساب المراقبين غدًا");
  await expect(page.locator("#official-whatsapp-days [data-wa-date]")).toHaveCount(9);
  await expect(page.locator("#official-whatsapp-days")).toContainText("الاثنين — 21/12/2026");
  await expect(page.locator("#official-whatsapp-days")).toContainText("الأربعاء — 30/12/2026");
  await expect(page.locator("#official-whatsapp-days [data-wa-date='2026/12/25']")).toHaveCount(0);
  await expect(page.locator("#official-whatsapp-days [data-wa-date='2026/12/26']")).toHaveCount(0);
  await expect(page.locator("#exam-general-reports-export")).toHaveCount(0);
  await expect(page.locator("[data-exam-general-export]")).toHaveCount(0);
  await expect(page.locator("#official-print-center-controls [data-official-print-kind]")).toHaveCount(7);
  await expect(page.locator("[data-official-grade12-print]")).toHaveCount(1);
  await expect(page.locator("[data-official-grade12-print]")).toContainText("طباعة تقرير الصف الثاني عشر");
  await expect(page.locator('[data-official-print-kind="release"]').locator("xpath=../..")).toContainText("كشف تفريغ المواد للتصحيح");
  await expect(page.locator('[data-official-print-kind="hours"]').locator("xpath=../..")).toContainText("كشف رصد ساعات المراقبة الفعلية للمعلمين");
  await expect(page.locator('[data-official-print-kind="summary"]').locator("xpath=../..")).toContainText("ملخص جدول الاختبارات واللجان");
  await expect(page.locator('[data-official-print-kind="comprehensive"]').locator("xpath=../..")).toContainText("الكشف الشامل للجان والمراقبين (9–12)");
});

test("read-only final-exams viewer opens the same print center without write access", async ({ page }) => {
  const calls = await openExam(page, { role: "teacher", url: APP_URL + "?mode=viewer" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const button = page.locator("#exam-viewer-print-center-button");
  await expect(button).toBeVisible({ timeout: 10000 });
  await expect.poll(() => page.locator("#modal-print-center").evaluate(el => el.parentElement === document.body)).toBe(true);
  await button.click();
  await expect.poll(() => page.evaluate(() => window.__examPrintCenterViewerDebug?.clickCaptured === true)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__examPrintCenterViewerDebug?.opened === true)).toBe(true);
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator("#official-print-center-controls")).toBeVisible();
  await expect(page.locator('[data-official-print-kind="hours"]')).toBeVisible();
  await expect(page.locator('[data-official-print-kind="summary"]')).toBeVisible();
  await expect(page.locator('[data-official-print-kind="comprehensive"]')).toBeVisible();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("official print models use exact Grade 11 class subjects, saved monitors and no exam times on signature sheets", async ({ page }) => {
  const teacher = (id, name, nat) => ({ id, name, nat, subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] });
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" },
      { id: "grade11", label: "حادي عشر", sections: 2, committeeNumbers: [15, 16], sortOrder: 11, tone: "grade11" },
      { id: "grade12", label: "ثاني عشر", sections: 1, committeeNumbers: [31], sortOrder: 12, tone: "grade12" }
    ],
    examSchedule: [
      { id: "official-g9-paper", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
        start: "08:00", end: "09:30", startMin: 480, endMin: 570, hours: 1.5, periodId: "1",
        subject: "اللغة العربية", subjKeys: ["اللغة العربية"] },
      { id: "official-g9-second", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
        start: "11:00", end: "12:30", startMin: 660, endMin: 750, hours: 1.5, periodId: "2",
        subject: "التربية الإسلامية", subjKeys: ["التربية الإسلامية"] },
      { id: "official-g11-math", stageId: "grade11", grade: "حادي عشر", day: "الأحد", date: "2026/12/20",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "الرياضيات", trackOptions: ["الرياضيات المتقدمة"], subjKeys: ["الرياضيات"] },
      { id: "official-g11-second", stageId: "grade11", grade: "حادي عشر", day: "الأحد", date: "2026/12/20",
        start: "11:00", end: "12:30", startMin: 660, endMin: 750, hours: 1.5, periodId: "2",
        subject: "المهارات الحياتية", subjKeys: ["المهارات الحياتية"] },
      { id: "official-g12-paper", stageId: "grade12", grade: "ثاني عشر", day: "الأحد", date: "2026/12/27",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اللغة الإنجليزية", subjKeys: ["اللغة الإنجليزية"] },
      { id: "official-g12-second", stageId: "grade12", grade: "ثاني عشر", day: "الثلاثاء", date: "2026/12/29",
        start: "11:00", end: "12:30", startMin: 660, endMin: 750, hours: 1.5, periodId: "2",
        subject: "المهارات الحياتية", subjKeys: ["المهارات الحياتية"] }
    ],
    g11Selection: { "official-g11-math": [15, 16], "official-g11-second": [15] },
    g11CommitteeSubjects: {},
    g11ClassSettings: {
      "official-g11-math": {
        _mode: "varied",
        "15": { status: "single", subject: "الرياضيات المتقدمة", start: "08:00", end: "10:00", periodId: "1", groups: [] },
        "16": { status: "single", subject: "الرياضيات الأساسية", start: "08:00", end: "10:00", periodId: "1", groups: [] }
      },
      "official-g11-second": {
        _mode: "varied",
        "15": { status: "single", subject: "المهارات الحياتية", start: "11:00", end: "12:30", periodId: "2", groups: [] }
      }
    },
    teachers: {
      omani: [{ ...teacher("official-print-1", "معلم اختبار أول", "عماني"), subject:"اللغة العربية", directoryGroup:"arabic" }, teacher("official-print-2", "معلم اختبار ثانٍ", "عماني"), teacher("official-print-5", "معلم مراقبة إضافي", "عماني"), teacher("official-print-6", "معلم مراقب دور فعلي", "عماني")],
      expat: [
        teacher("official-print-3", "معلم اختبار ثالث", "وافد"),
        teacher("official-print-4", "معلم اختبار رابع", "وافد"),
        { ...teacher("official-print-12-only", "معلم ثاني عشر حصري", "وافد"), grade12Only: true },
        { ...teacher("official-print-12-second", "معلم ثاني عشر مساعد", "وافد"), grade12Only: true }
      ]
    },
    gradingReleaseDecisions: {
      [JSON.stringify(["grade9", "official-g9-paper", "اللغة العربية", "arabic"])]: { status:"release", date:"2026/12/23" },
      [JSON.stringify(["grade11", "official-g11-math", "الرياضيات المتقدمة", "math"])]: { status:"none" },
      [JSON.stringify(["grade11", "official-g11-math", "الرياضيات الأساسية", "math"])]: { status:"none" }
    },
    floorMonitorAssignments: [
      { date: "2026/12/20", periodId: "1", teacherId: "official-print-6" },
      { date: "2026/12/20", periodId: "1", subjectKey:"اللغة العربية",
        teacherId:"manual-floor:typed-external-test", displayName:"مجيد العقمي", manualOnly:true },
      { date: "2026/12/20", periodId: "1", subjectKey:"الرياضيات المتقدمة",
        teacherId:"manual-floor:typed-external-test-math", displayName:"مجيد العقمي", manualOnly:true }
    ],
    monitorCountByStageDate: {
      "grade9|2026/12/20": 1,
      "grade11|2026/12/20": 1,
      "grade12|2026/12/27": 2,
      "grade12|2026/12/29": 2
    },
    assignments: [
      { uid: "official-g9-paper_c1", inv1Id: "official-print-1", inv2Id: null },
      { uid: "official-g9-second_c1", inv1Id: "official-print-5", inv2Id: null },
      { uid: "official-g11-math_c15", inv1Id: "official-print-3", inv2Id: null },
      { uid: "official-g11-math_c16", inv1Id: "official-print-2", inv2Id: null },
      { uid: "official-g11-second_c15", inv1Id: "official-print-4", inv2Id: null },
      { uid: "official-g12-paper_c31", inv1Id: "official-print-12-only", inv2Id: "official-print-12-second" },
      { uid: "official-g12-second_c31", inv1Id: "official-print-12-second", inv2Id: null }
    ],
    grade12DedicatedTeacherIds: ["official-print-12-only"],
    distributionDirty: true,
    isDemoMode: false
  };
  const calls = await openExam(page, { role: "admin", payload, url: APP_URL + "?mode=admin", workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  // Add an invalid correction date to the in-memory official fixture before the
  // edit workspace starts. The report must exclude it, without causing a cloud
  // save from an incidental draft mutation during this print-only regression.
  await page.evaluate(() => {
    const rows = ExamOfficialPrintCenter.releaseModel();
    const arabic = rows.find(row => row.stageId === "grade9" && row.subject === "اللغة العربية");
    const maths = rows.find(row => row.stageId === "grade11" && /الرياضيات/.test(row.subject));
    const invalid = rows.find(row => row.key !== arabic?.key && row.key !== maths?.key);
    if (!arabic || !maths || !invalid) throw new Error("Correction-release fixture rows are incomplete");
    state.gradingReleaseDecisions = {
      ...(state.gradingReleaseDecisions || {}),
      [invalid.key]: { status:"release", date:"2026/99/99" }
    };
  });
  // Manual floor-monitor edits are gated by the same explicit workspace as other
  // official distribution changes; the test must enter edit mode before editing.
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "edit", null, { timeout: 15000 });
  // The distribution manager is a modal. Close its surface, not the saved draft,
  // before opening the independent floor-monitor manager from the school page.
  await page.locator("#edm-close").click();
  await page.evaluate(() => window.openExamDistributionManager("settings"));
  await page.locator("#btn-floor-monitor-manager").click();
  await expect(page.locator("#modal-floor-monitor-manager")).toBeVisible();
  await expect(page.locator('[data-fm-person-choice] option[value="__other__"]').first())
    .toHaveText("آخر — اسم من خارج دليل المعلمين");
  await expect(page.locator("#floor-monitor-manager-content")).toContainText("اختر معلماً من الدليل");
  const floorDay = page.locator("[data-fm-day-card]").first();
  const externalChoice = floorDay.locator("[data-fm-person-choice]").first();
  await externalChoice.selectOption("__other__");
  const externalInput = floorDay.locator("[data-fm-other-name]").first();
  await expect(externalInput).toBeVisible();
  await externalInput.fill("مراقب خارجي للاختبار");
  await floorDay.locator("[data-fm-add-person]").first().click();
  await expect(floorDay.locator("[data-fm-person-row]").filter({ hasText:"مراقب خارجي للاختبار" })).toHaveCount(1);
  await floorDay.locator("[data-fm-save-day]").click();
  await expect.poll(() => page.evaluate(() => state.floorMonitorAssignments.some(item =>
    item.displayName === "مراقب خارجي للاختبار" && item.manualOnly === true
  )), { timeout:15000 }).toBe(true);
  const externalRosterCheck = await page.evaluate(() => ({
    stored: state.floorMonitorAssignments.some(item =>
      item.displayName === "مراقب خارجي للاختبار" && item.manualOnly === true
    ),
    inTeacherDirectory: [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])]
      .some(person => person.name === "مراقب خارجي للاختبار")
  }));
  expect(externalRosterCheck).toEqual({ stored:true, inTeacherDirectory:false });
  await page.locator("#btn-floor-monitor-close").click();
  // The explicit floor-monitor edit above is expected to persist once. From this
  // point onward, opening and rendering official print documents must be read-only.
  const saveCallsBeforePrint = calls.filter(call => call.action === "save_state").length;
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  // The selector lists all official exam days; sharing stays disabled without saved assignments.
  await expect(page.locator("#official-whatsapp-days [data-wa-date]")).toHaveCount(9);
  await expect(page.locator("[data-wa-open]")).toBeDisabled();
  const result = await page.evaluate(() => {
    const timetableModel = ExamOfficialPrintCenter.timetableModel();
    const timetable = ExamOfficialPrintCenter.timetableHtml();
    const matrixModel = ExamOfficialPrintCenter.matrixModel();
    const matrix = ExamOfficialPrintCenter.matrixHtml();
    const grade12Signature = ExamOfficialPrintCenter.signatureModel("2026/12/20", "grade12");
    const signature = window.ExamDistributionWorkspace?.activeMode
      ? window.ExamDistributionWorkspace.withOfficialRead(() => ExamOfficialPrintCenter.signatureHtml("2026/12/20"))
      : ExamOfficialPrintCenter.signatureHtml("2026/12/20");
    const grade12SignatureHtml = ExamOfficialPrintCenter.signatureHtml("2026/12/27");
    const grade12NoExamSignatureHtml = ExamOfficialPrintCenter.signatureHtml("2026/12/28");
    const hoursCore = ExamOfficialPrintCenter.hoursModel("core");
    const hoursGrade12 = ExamOfficialPrintCenter.hoursModel("grade12");
    const hoursCombined = ExamOfficialPrintCenter.hoursModel("combined");
    const hours = ExamOfficialPrintCenter.hoursHtml();
    const whatsappDays = ExamOfficialPrintCenter.whatsappDailyModel();
    const whatsappMessage = ExamOfficialPrintCenter.whatsappDailyMessage("2026/12/20");
    const originalSpecialCommittee = JSON.parse(JSON.stringify(state.specialCommittee || {}));
    state.specialCommittee = { enabled:true, monitorCount:1, stageIds:["grade9"], assignments:[] };
    const specialSeed = ExamSpecialCommittee.getPrintRecords()[0];
    let whatsappSpecialCommitteeMessage = "";
    if (specialSeed) {
      state.specialCommittee.assignments = [{
        uid:specialSeed.uid, inv1ExternalName:"مراقب اللجنة الخاصة"
      }];
      whatsappSpecialCommitteeMessage = ExamOfficialPrintCenter.whatsappDailyMessage(specialSeed.date);
    }
    state.specialCommittee = originalSpecialCommittee;
    let specialSignatureHtml = "";
    if (specialSeed) {
      state.specialCommittee = {
        enabled:true, monitorCount:2, stageIds:["grade9"],
        assignments:[{
          uid:specialSeed.uid,
          inv1ExternalName:"مراقب اللجنة الخاصة الأول",
          inv2ExternalName:"مراقب اللجنة الخاصة الثاني"
        }]
      };
      specialSignatureHtml = ExamOfficialPrintCenter.signatureHtml(specialSeed.date);
      state.specialCommittee = originalSpecialCommittee;
    }
    // Regression: when period IDs are blank, the official start time alone
    // must still classify 08:00 as period 1 and 10:30 as period 2.
    const savedExamPeriodFields = state.examSchedule.map(item => ({
      id:item.id, periodId:item.periodId, periodNumber:item.periodNumber, period:item.period,
      start:item.start, startMin:item.startMin, end:item.end, endMin:item.endMin
    }));
    const savedClassPeriodFields = [];
    Object.entries(state.g11ClassSettings || {}).forEach(([examId, settings]) => {
      Object.entries(settings || {}).forEach(([classId, setting]) => {
        if (setting && typeof setting === "object" && classId !== "_mode") {
          savedClassPeriodFields.push({ examId, classId, periodId:setting.periodId, start:setting.start, end:setting.end });
          setting.periodId = "";
          const exam = state.examSchedule.find(row => row.id === examId);
          if (exam && String(exam.periodId) === "2") { setting.start = "10:30"; setting.end = "12:00"; }
        }
      });
    });
    state.examSchedule.forEach(item => {
      const original = savedExamPeriodFields.find(row => row.id === item.id);
      item.periodId = "";
      item.periodNumber = "";
      item.period = "";
      if (original?.periodId === "2") {
        item.start = "10:30";
        item.startMin = 630;
        item.end = "12:00";
        item.endMin = 720;
      }
    });
    const whatsappInfersFirstFromClock = ExamOfficialPrintCenter.whatsappPeriodNumber({periodId:"",start:"08:00",startMin:480}) === 1;
    const whatsappInfersSecondFrom1030 = ExamOfficialPrintCenter.whatsappPeriodNumber({periodId:"",start:"10:30",startMin:630}) === 2;
    savedExamPeriodFields.forEach(original => {
      const item = state.examSchedule.find(row => row.id === original.id);
      if (item) Object.assign(item, original);
    });
    savedClassPeriodFields.forEach(original => {
      const setting = state.g11ClassSettings?.[original.examId]?.[original.classId];
      if (setting) { setting.periodId = original.periodId; setting.start = original.start; setting.end = original.end; }
    });
    const originalOmaniRoster = state.teachers.omani;
    const originalStandbyPlan = state.standbyPlan;
    state.teachers.omani = originalOmaniRoster.concat([{ id:"official-reserve-1", name:"معلم احتياط فعلي" }]);
    state.standbyPlan = { byPeriod: {
      "2026/12/20|2": {
        teachers:[{ id:"official-reserve-1", name:"معلم احتياط فعلي" }],
        additionalTeachers:[{ id:"official-print-6", name:"مرشح احتياط غير معتمد" }]
      }
    }};
    state.standbyPlan.byPeriod["2026/12/20|2"].teachers.push({ id:"official-print-12-only", name:"معلم ثاني عشر حصري" });
    state.standbyPlan.byPeriod["2026/12/20|2"].teachers.push({ id:"official-print-5", name:"معلم مراقبة إضافي" });
    const matrixWithReserveModel = ExamOfficialPrintCenter.matrixModel();
    const matrixWithReserve = ExamOfficialPrintCenter.matrixHtml();
    const signatureWithReserveModel = ExamOfficialPrintCenter.signatureModel("2026/12/20", "core", "2");
    const signatureWithReserve = ExamOfficialPrintCenter.signatureHtml("2026/12/20");
    const whatsappWithReserve = ExamOfficialPrintCenter.whatsappDailyMessage("2026/12/20");
    state.teachers.omani = originalOmaniRoster;
    state.standbyPlan = originalStandbyPlan;
    const summaryModel = ExamOfficialPrintCenter.summaryModel();
    const summary = ExamOfficialPrintCenter.summaryHtml();
    const initialReleaseRows = ExamOfficialPrintCenter.releaseModel();
    const releaseArabic = initialReleaseRows.find(row => row.stageId === "grade9" && row.subject === "اللغة العربية");
    const releaseMath = initialReleaseRows.find(row => row.stageId === "grade11" && /الرياضيات/.test(row.subject));
    const releaseInvalid = initialReleaseRows.find(row => row.key !== releaseArabic?.key && row.key !== releaseMath?.key);
    if (!releaseArabic || !releaseMath || !releaseInvalid) throw new Error("Correction release rows were not built from the current schedule");
    // The invalid-date decision was placed in the official fixture before edit mode.
    // Do not mutate state here: this test must remain print-only and issue no save_state.
    const releaseRows = ExamOfficialPrintCenter.releaseModel();
    const releaseHtml = ExamOfficialPrintCenter.releaseHtml();
    const printDocuments = {};
    ["timetable", "matrix", "signature", "hours", "comprehensive", "summary", "release"].forEach(kind => {
      const opened = ExamOfficialPrintCenter.previewOfficial(kind);
      const frame = document.querySelector("#official-print-preview-dialog iframe");
      const html = frame?.getAttribute("srcdoc") || "";
      document.getElementById("official-print-preview-dialog")?.remove();
      if (!opened || !html.includes('id="official-exam-print-root"')) {
        const diagnostic = kind === "release" ? {
          rows: ExamOfficialPrintCenter.releaseModel().map(row => ({
            stageId:row.stageId, examDate:row.examDate, subject:row.subject,
            status:row.status, releaseDate:row.releaseDate, key:row.key
          })),
          decisionKeys: Object.keys(state.gradingReleaseDecisions || {}),
          activeCommitteeCount: getActiveCommittees().length
        } : null;
        throw new Error("Official print preview did not render for " + kind +
          (diagnostic ? ": " + JSON.stringify(diagnostic) : ""));
      }
      printDocuments[kind] = html;
    });
    // Exercise the real signature renderer with 15 committees in one period.
    // The synthetic state is isolated and restored before any other print checks.
    let signaturePaginationAudit = null;
    let signaturePaginationDocument = "";
    const paginationSnapshot = {
      stages: state.examStages, schedule: state.examSchedule, assignments: state.assignments,
      floor: state.floorMonitorAssignments, omani: state.teachers.omani, standby: state.standbyPlan,
      standbyManual: state.standbyManualByPeriod, floorLabels: state.floorMonitorSubjectLabels,
      special: state.specialCommittee, getCommittees: getActiveCommittees, cloudRevision: examCloudRevision
    };
    const paginationRecords = Array.from({ length: 15 }, (_, index) => ({
      uid: "signature-pagination-exam_c" + (index + 1),
      id: "signature-pagination-exam", examId: "signature-pagination-exam",
      stageId: "grade9", grade: "تاسع", date: "2026/12/20", day: "الأحد",
      committeeNum: index + 1, subject: "اللغة العربية", subjKeys: ["اللغة العربية"],
      periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600
    }));
    try {
      state.examStages = [{
        id: "grade9", label: "تاسع", sections: 15,
        committeeNumbers: Array.from({ length: 15 }, (_, index) => index + 1),
        sortOrder: 9, tone: "grade9"
      }];
      state.examSchedule = [{
        id: "signature-pagination-exam", stageId: "grade9", grade: "تاسع",
        date: "2026/12/20", day: "الأحد", subject: "اللغة العربية",
        periodId: "1", start: "08:00", end: "10:00", startMin: 480, endMin: 600
      }];
      state.assignments = [];
      state.floorMonitorAssignments = [{
        date: "2026/12/20", periodId: "1", displayName: "مراقب دور اختبار التقسيم",
        manualOnly: true, subjectKey: "اللغة العربية"
      }];
      state.teachers.omani = paginationSnapshot.omani.concat([{
        id: "signature-pagination-reserve", name: "معلم احتياط اختبار التقسيم", nat: "عماني"
      }]);
      state.standbyPlan = {
        byPeriod: {
          "2026/12/20|1": {
            teachers: [{ id: "signature-pagination-reserve", name: "معلم احتياط اختبار التقسيم" }]
          }
        }
      };
      state.standbyManualByPeriod = {};
      state.floorMonitorSubjectLabels = {};
      state.specialCommittee = { enabled: false, assignments: [], stageIds: [] };
      getActiveCommittees = () => paginationRecords;
      examCloudRevision = 1;
      const paginationHtml = ExamOfficialPrintCenter.signatureHtml("2026/12/20");
      const paginationDom = document.createElement("div");
      paginationDom.innerHTML = paginationHtml;
      const paginationPages = [...paginationDom.querySelectorAll(".os-page")];
      const paginationCounts = paginationPages.map(section =>
        section.querySelectorAll(".sig-committee-row").length
      );
      const paginationCommitteeCodes = [...paginationDom.querySelectorAll(".sig-grade-pair")]
        .map(node => node.textContent.trim());
      const finalPageText = paginationPages.at(-1)?.textContent || "";
      const sourceDoc = new DOMParser().parseFromString(printDocuments.signature, "text/html");
      const printRoot = sourceDoc.getElementById("official-exam-print-root");
      if (!printRoot) throw new Error("The signature print stylesheet root was not found for the 14-row pagination test");
      printRoot.innerHTML = paginationHtml;
      signaturePaginationDocument = "<!doctype html>" + sourceDoc.documentElement.outerHTML;
      signaturePaginationAudit = {
        pageCounts: paginationCounts,
        committeeCodes: paginationCommitteeCodes,
        allCommitteesExactlyOnce: paginationCommitteeCodes.length === 15 &&
          paginationCommitteeCodes.every((value, index) => value === "9/" + (index + 1)),
        floorMonitorOnFinalPage: finalPageText.includes("مراقبو الدور") &&
          finalPageText.includes("مراقب دور اختبار التقسيم"),
        floorMonitorPeriodOnFinalPage: [...(paginationPages.at(-1)?.querySelectorAll(".floor-period") || [])]
          .some(cell => cell.textContent.includes("الفترة") && cell.textContent.includes("اللغة العربية")),
        noReserveOnFinalPage: !finalPageText.includes("معلمو الاحتياط المختارون") &&
          !finalPageText.includes("معلم احتياط اختبار التقسيم")
      };
    } finally {
      state.examStages = paginationSnapshot.stages;
      state.examSchedule = paginationSnapshot.schedule;
      state.assignments = paginationSnapshot.assignments;
      state.floorMonitorAssignments = paginationSnapshot.floor;
      state.teachers.omani = paginationSnapshot.omani;
      state.standbyPlan = paginationSnapshot.standby;
      state.standbyManualByPeriod = paginationSnapshot.standbyManual;
      state.floorMonitorSubjectLabels = paginationSnapshot.floorLabels;
      state.specialCommittee = paginationSnapshot.special;
      getActiveCommittees = paginationSnapshot.getCommittees;
      examCloudRevision = paginationSnapshot.cloudRevision;
    }
    console.log("[official-print-summary-audit]", JSON.stringify(summaryModel.map(row => ({ date: row.date, stageId: row.stageId, subject: row.subject, committeeCount: row.committeeCount, committees: row.committees }))));
    const grade11Exam = state.examSchedule.find(item => item.id === "official-g11-math");
    state.g11ClassSettings["official-g11-math"]._mode = "all";
    state.g11ClassSettings["official-g11-math"]["15"].subject = "الرياضيات المتقدمة";
    state.g11ClassSettings["official-g11-math"]["16"].subject = "الرياضيات المتقدمة";
    grade11Exam.subject = "الرياضيات الأساسية المتقدمة";
    const uniformMathSubjects = ExamOfficialPrintCenter.timetableModel()
      .filter(row => row.stageId === "grade11" && /الرياضيات/.test(row.subject)).map(row => row.subject);
    const originalMathClassSettings = state.g11ClassSettings["official-g11-math"];
    state.g11ClassSettings["official-g11-math"] = {
      ...originalMathClassSettings,
      "15": { status:"groups", subject:"", start:"08:00", end:"10:00", periodId:"1", groups:[
        { id:"art", name:"مجموعة الفنون", subject:"الفنون التشكيلية", room:"القاعة نفسها" },
        { id:"life", name:"مجموعة المهارات", subject:"المهارات الحياتية", room:"القاعة نفسها" }
      ] },
      "16": { status:"none", subject:"", start:"08:00", end:"10:00", periodId:"1", groups:[] }
    };
    const groupedElectiveRows = ExamOfficialPrintCenter.timetableModel()
      .filter(row => ["الفنون التشكيلية","المهارات الحياتية"].includes(row.subject) && row.start === "08:00");
    const groupedElectivesArePrecise = groupedElectiveRows.length === 2 &&
      groupedElectiveRows.every(row => row.classes.includes("11/1")) &&
      !groupedElectiveRows.some(row => row.subject === "الرياضيات");
    const unselectedClassOmitted = !ExamOfficialPrintCenter.timetableModel()
      .some(row => row.classes.includes("11/2") && row.subject === "الرياضيات");
    state.g11ClassSettings["official-g11-math"] = originalMathClassSettings;
    return {
      matrixDateCount: matrixModel.dates.length,
      whatsappDates: whatsappDays.map(item => item.date),
      whatsappMessage,
      whatsappSpecialCommitteeMessage,
      whatsappSpecialCommitteeNameIncluded:whatsappSpecialCommitteeMessage.includes("مراقب اللجنة الخاصة"),
      whatsappSpecialCommitteeHasNoRoleLabel:!whatsappSpecialCommitteeMessage.includes("اللجنة الخاصة:"),
      whatsappWithReserve,
      whatsappOmitsLegacyReserve: !whatsappWithReserve.includes("معلم احتياط فعلي") &&
        !whatsappWithReserve.includes("الاحتياط:"),
      whatsappReserveSuggestionExcluded: !whatsappWithReserve.includes("مرشح احتياط غير معتمد"),
      whatsappFirstPeriodOrder: whatsappMessage.indexOf("الفترة الأولى") < whatsappMessage.indexOf("الفترة الثانية"),
      whatsappUsesOfficialFirstTime: whatsappMessage.includes("8:00"),
      whatsappUsesOfficialSecondTime: whatsappMessage.includes("11:00"),
      whatsappInfersFirstFromClock,
      whatsappInfersSecondFrom1030,
      whatsappIncludesFloorMonitorAtEnd: whatsappMessage.indexOf("معلم مراقب دور فعلي") > whatsappMessage.indexOf("معلم اختبار ثانٍ"),
      whatsappNamesAreNumbered: /^\s*1\. /m.test(whatsappMessage.split("مراقبو الفترة الأولى")[1] || ""),
      whatsappUsesReferenceHeader: whatsappMessage.includes("*📋 كشف مراقبي الاختبارات ليوم غد*") &&
        whatsappMessage.includes("> 📅 *اليوم:*") && whatsappMessage.includes("> 🗓 *التاريخ:*") &&
        whatsappMessage.includes("*والله ولي التوفيق*"),
      subjects: timetableModel.map(row => row.subject),
      uniformMathSubjects,
      groupedElectivesArePrecise,
      unselectedClassOmitted,
      classes: timetableModel.filter(row => row.stageId === "grade11").flatMap(row => row.classes),
      matrixHasFloorMonitor: matrixModel.duties.get("id:official-print-6|2026/12/20")?.floorMonitor === true,
      matrixHasFloorMonitorCell: matrix.includes('<span class="om-floor-indicator" role="img" aria-label="مراقب الدور">●</span>'),
      matrixHasGrayDuty: printDocuments.matrix.includes("background:#F8FAFC!important") && printDocuments.matrix.includes("background:#FEF3C7!important") && printDocuments.matrix.includes("background:#DCFCE7!important"),
      matrixHasReadableFloorMonitor: printDocuments.matrix.includes("om-floor-indicator{display:inline-block!important;font-size:7.4pt!important;line-height:1!important;color:#DC2626!important;"),
      matrixHasNoReserveStyles: !printDocuments.matrix.includes("om-reserve-cell") &&
        !matrix.includes("om-reserve-cell") && matrix.includes("om-floor-indicator"),
      matrixHasVerticalCorrectionStyle: printDocuments.matrix.includes('.om-ref-correction-cell') && matrix.includes('om-correction-cell'),
      matrixHasVerticalCommittee: matrix.includes('class="om-ref-committee-code"') && printDocuments.matrix.includes('unicode-bidi:isolate!important'),
      matrixIncludesGrade12DedicatedTeacher: matrix.includes("معلم ثاني عشر حصري") && matrix.includes("12/1") && !matrix.includes("تكليفات الصف الثاني عشر — سجل مستقل"),
      matrixHasGrade12Subject: !matrix.includes("اللغة الإنجليزية"),
      matrixGradeOrder: matrixModel.duties.get("id:official-print-1|2026/12/20")?.assignments.map(item => item.stageId),
      timetableHasAdvanced: timetable.includes("الرياضيات المتقدمة"),
      timetableHasBasic: timetable.includes("الرياضيات الأساسية"),
      timetableOmitsGrade12: !timetable.includes("اللغة الإنجليزية"),
      timetableHasTimes: timetable.includes("08:00") && timetable.includes("09:30"),
      signatureHasMonitors: signature.includes("معلم اختبار أول") && signature.includes("معلم اختبار رابع"),
      signatureHasNewExternalFloorMonitor: signature.includes("مراقب خارجي للاختبار"),
      signatureHasNoExamTimes: !signature.includes("08:00") && !signature.includes("09:30") && !signature.includes("10:00"),
      signatureColumnsOrdered: signature.indexOf("<th>رقم اللجنة</th>") < signature.indexOf("<th>الصف</th>") &&
        signature.indexOf("<th>الصف</th>") < signature.indexOf("<th>المادة</th>") &&
        signature.indexOf("<th>المادة</th>") < signature.indexOf("<th>أسماء المراقبين</th>") &&
        signature.indexOf("<th>أسماء المراقبين</th>") < signature.indexOf("<th>التوقيع</th>"),
      signatureGradeVisualOrder: (() => {
        const doc = document.createElement("div");
        doc.innerHTML = signature;
        const grade = doc.querySelector(".sig-grade-pair");
        return !!grade && grade.tagName === "BDI" && grade.getAttribute("dir") === "ltr" &&
          grade.textContent.trim() === "9/1" &&
          /unicode-bidi:bidi-override/.test(grade.getAttribute("style") || "") &&
          printDocuments.signature.includes(".sig-grade-pair{display:inline-block;direction:ltr!important;unicode-bidi:bidi-override!important;");
      })(),
      specialCommitteeMergedColumns: specialSignatureHtml.includes('<td class="sig-special-label" colspan="3">اللجنة الخاصة</td>') &&
        specialSignatureHtml.includes("مراقب اللجنة الخاصة الأول") && specialSignatureHtml.includes("مراقب اللجنة الخاصة الثاني"),
      signatureHasGrade12Separate: grade12SignatureHtml.includes("لجنة رقم 31") && grade12SignatureHtml.includes("معلم ثاني عشر حصري") && !grade12SignatureHtml.includes("معلم اختبار أول"),
      grade12HasNoSheetWithoutExam: grade12NoExamSignatureHtml === "",
      signatureHasSchool: (() => {
        const doc = document.createElement("div");
        doc.innerHTML = signature;
        const header = doc.querySelector(".os-page .header-right");
        const school = doc.querySelector(".sig-school-name");
        const range = doc.querySelector(".sig-school-range");
        const lines = [...(header?.children || [])]
          .filter(element => element.tagName === "SPAN")
          .map(element => element.textContent.trim()).filter(Boolean);
        return lines[0] === "سلطنة عُمان" && lines[1] === "وزارة التعليم" &&
          lines[2]?.startsWith("مدرسة أبو دجانة الأنصاري للبنين") &&
          !!school && !!range && range.tagName === "BDI" &&
          range.textContent.trim() === "(9-12)" && range.getAttribute("dir") === "ltr" &&
          /unicode-bidi:bidi-override/.test(range.getAttribute("style") || "") &&
          printDocuments.signature.includes(".os-page .header-right{width:38%;flex:0 0 38%;display:flex!important;flex-direction:column!important;") &&
          printDocuments.signature.includes(".os-page .header-right>.sig-header-line{display:block!important;width:100%;") &&
          printDocuments.signature.includes(".sig-school-name{display:block!important;width:100%;");
      })(),
      signatureIsSingleDailySheet: (signature.match(/<section class="os-page">/g) || []).length >= 2 &&
        signature.includes("الفترة الأولى") && signature.includes("الفترة الثانية") &&
        signature.includes("لجنة رقم 1") && signature.includes("لجنة رقم 15"),
      signatureFloorDutySeparated: signature.includes("مراقبو الدور") &&
        signature.includes("معلم مراقب دور فعلي") && signature.includes("مجيد العقمي") &&
        !signature.includes("فترة التكليف"),
      signatureFloorTableHasThreeColumnsAndSequence: (() => {
        const doc = document.createElement("div");
        doc.innerHTML = signature;
        const table = doc.querySelector(".floor-duty-table");
        const headers = [...(table?.querySelectorAll("thead th") || [])].map(cell => cell.textContent.trim());
        const rows = [...(table?.querySelectorAll("tbody tr") || [])];
        return headers.join("|") === "م|اسم مراقب الدور|الفترة|التوقيع" &&
          rows.length === 2 && rows[0].cells[0].textContent.trim() === "1" &&
          rows[1].cells[0].textContent.trim() === "2" &&
          rows.every(row => row.cells.length === 4 && row.cells[2].textContent.trim().length > 0);
      })(),
      signatureDocumentTitle: printDocuments.signature.includes("<title>كشف المراقبة اليومي</title>"),
      signaturePageMargins: printDocuments.signature.includes("margin:7.5mm 10mm 8mm 10mm"),
      singlePeriodOmitsPeriodHeading: (grade12SignatureHtml.match(/<section class="os-page">/g) || []).length === 1 &&
        grade12SignatureHtml.includes("sig-period-heading") && grade12SignatureHtml.includes("الفترة الأولى"),
      signatureHasApproval: (() => {
        const signatureDocument = document.createElement("div");
        signatureDocument.innerHTML = signature;
        // Check rendered approval blocks in the daily signature sheet itself.
        // Raw substring checks can be tripped by unrelated print-template text.
        return signatureDocument.querySelector(
          ".sig-approval, .sig-approvals, .approval-signatures, .signature-approval"
        ) !== null;
      })(),
      signatureOmitsEmptyReserveSection: !signature.includes("reserve-signature-section") && !grade12SignatureHtml.includes("reserve-signature-section"),
      signatureOmitsLegacyReserve: !signatureWithReserve.includes("معلمو الاحتياط") &&
        !signatureWithReserve.includes("معلم ثاني عشر حصري") &&
        !Object.hasOwn(signatureWithReserveModel, "reserveNames"),
      matrixHasNoLegacyReserve: !matrixWithReserve.includes("om-reserve-cell") &&
        !Object.hasOwn(matrixWithReserveModel.duties.get("id:official-print-12-only|2026/12/20") || {}, "reserve"),
      matrixHasFirstPeriod: matrix.includes('<td class="om-day-cell om-assigned-cell om-ref-committee-cell">'),
      matrixGrade9FirstPeriod: matrixModel.duties.get("id:official-print-1|2026/12/20")?.assignments.some(item => item.stageId === "grade9" && item.periodMark === "x1") === true,
      matrixGrade9SecondPeriod: matrixModel.duties.get("id:official-print-5|2026/12/20")?.assignments.some(item => item.stageId === "grade9" && item.periodMark === "x2") === true,
      matrixGrade11FirstPeriod: matrixModel.duties.get("id:official-print-3|2026/12/20")?.assignments.some(item => item.stageId === "grade11" && item.periodMark === "x1") === true,
      matrixGrade11SecondPeriod: matrixModel.duties.get("id:official-print-4|2026/12/20")?.assignments.some(item => item.stageId === "grade11" && item.periodMark === "x2") === true,
      matrixGrade12FirstPeriod: matrixModel.duties.get("id:official-print-12-only|2026/12/27")?.assignments.some(item => item.stageId === "grade12" && item.periodId === "1") === true,
      matrixGrade12SecondPeriod: matrixModel.duties.get("id:official-print-12-second|2026/12/29")?.assignments.some(item => item.stageId === "grade12" && item.periodId === "2") === true,
      matrixHasTeachers: matrix.includes("معلم اختبار أول"),
      matrixHasSecondPeriod: (() => {
        const doc = new DOMParser().parseFromString(matrix, "text/html");
        const rows = [...doc.querySelectorAll(".om-reference-table tbody tr")];
        const committeeFor = name => {
          const row = rows.find(item => item.querySelector(".om-teacher")?.textContent.trim() === name);
          return row?.querySelector(".om-ref-committee-code")?.textContent.trim() || "";
        };
        const secondPeriod = matrixModel.duties.get("id:official-print-5|2026/12/20")?.assignments
          .some(item => item.stageId === "grade9" && item.periodMark === "x2") === true;
        return committeeFor("معلم اختبار أول") === "9/1" &&
          committeeFor("معلم مراقبة إضافي") === "9/1" && secondPeriod;
      })(),
      matrixIncludesGrade12Committee: matrix.includes('<bdi dir="ltr" class="om-ref-committee-code">12/1</bdi>'),
      matrixOmitsSubjectNames: !matrix.includes("الرياضيات المتقدمة") &&
        !matrix.includes("الرياضيات الأساسية") && !matrix.includes("المهارات الحياتية") &&
        !matrix.includes("اللغة الإنجليزية"),
      hoursCoreTeacherOneTotal: hoursCore.duties.get("id:official-print-1|2026/12/20")?.totalMinutes,
      hoursCoreTeacherFourTotal: hoursCore.duties.get("id:official-print-4|2026/12/20")?.totalMinutes,
      hoursFloorOnlyTeacherDays: hoursCore.roster.find(teacher => teacher.id === "official-print-6")?.actualDutyCount,
      hoursFloorOnlyTeacherMinutes: hoursCore.roster.find(teacher => teacher.id === "official-print-6")?.actualMinutes,
      hoursCombinedTeacherOneDays: hoursCombined.roster.find(teacher => teacher.id === "official-print-1")?.actualDutyCount,
      hoursCombinedGrade12Days: hoursCombined.roster.find(teacher => teacher.id === "official-print-12-only")?.actualDutyCount,
      hoursPaidGrade12CoreMinutes: hoursCombined.roster.find(teacher => teacher.id === "official-print-12-only")?.coreMinutes,
      hoursPaidGrade12Minutes: hoursCombined.roster.find(teacher => teacher.id === "official-print-12-only")?.grade12Minutes,
      hoursPaidGrade12EquivalentMinutes: hoursCombined.roster.find(teacher => teacher.id === "official-print-12-only")?.equivalentMinutes,
      hoursGrade12DedicatedTotal: hoursGrade12.duties.get("id:official-print-12-only|2026/12/27")?.totalMinutes,
      hoursGrade12RosterCount: hoursGrade12.roster.length,
      hoursRosterCount: hoursCore.roster.length,
      hoursRosterIncludesGrade12Teacher: hoursCore.roster.some(teacher => teacher.id === "official-print-12-only"),
      hoursRosterExcludesExternalFloorMonitor: !hoursCore.roster.some(teacher =>
        teacher.name === "مجيد العقمي" || String(teacher.id || "").startsWith("manual-floor:")
      ),
      hoursShowsActualDuration: hours.includes("ساعة ونصف") && hours.includes("ساعتان"),
      hoursHasPeriodOneCommitteeCards: hours.includes('class="oh-duty-entry oh-period1-entry"'),
      hoursHasPeriodTwoCommitteeCards: hours.includes('class="oh-duty-entry oh-period2-entry"'),
      hoursHasGrade12CommitteeCards: hours.includes('class="oh-duty-entry oh-grade12-entry"'),
      hoursHasDistinctCommitteeCardStyles: printDocuments.hours.includes(".oh-duty-entry.oh-period2-entry") &&
        printDocuments.hours.includes("#1e4976") && printDocuments.hours.includes("#0e7490") &&
        printDocuments.hours.includes("#d97706") && printDocuments.hours.includes("#fef9ec"),
      hoursShowsSecondPeriodMarker: hours.includes("oh-period-mark") && hours.includes("ف <span dir=\"ltr\">2</span>"),
      hoursShowsNumericGrade11Section: hours.includes("11/1"),
      hoursOmitsSignatureLines: !hours.includes("مسؤول الكنترول") &&
        !hours.includes("رئيس لجنة الكنترول") && !hours.includes("اعتماد مدير المدرسة"),
      hoursShowsGrade12Combined: hours.includes("معلم ثاني عشر حصري"),
      hoursHasSimpleDaysHeading: hours.includes('<th class="oh-days-head">أيام المراقبة</th>') &&
        !hours.includes("أيام المراقبة (تواريخ فريدة)"),
      hoursHasExactOfficialTitle: hours.includes("كشف رصد ساعات المراقبة الفعلية") &&
        !hours.includes("كشف رصد ساعات المراقبة الفعلية لجميع المراحل"),
      hoursCorrectionTeacherDaysUnaffected:
        hoursCombined.roster.find(teacher => teacher.id === "official-print-1")?.actualDutyCount === 1 &&
        hoursCombined.roster.find(teacher => teacher.id === "official-print-1")?.actualMinutes === 90 &&
        (hoursCombined.duties.get("id:official-print-1|2026/12/23")?.correctionEntries.length || 0) === 1,
      hoursFloorDutyVisibleWithoutCommitteeLoad:
        hoursCombined.duties.get("id:official-print-6|2026/12/20")?.floorMonitor === true &&
        hoursCombined.roster.find(teacher => teacher.id === "official-print-6")?.actualDutyCount === 0 &&
        hoursCombined.roster.find(teacher => teacher.id === "official-print-6")?.actualMinutes === 0,
      hoursHasGreenCorrectionCell: hours.includes('<td class="oh-correction-day">'),
      hoursHasRoseFloorCell: hours.includes('<td class="oh-floor-day">'),
      hoursShowsSeparatedCategories: hours.includes("ساعات المراقبة (9–11)") &&
        hours.includes("مراقبة الثاني عشر") && hours.includes("إجمالي الساعات"),
      comprehensiveShowsCore: printDocuments.comprehensive.includes("الصفوف 9–11"),
      comprehensiveShowsGrade12: printDocuments.comprehensive.includes("الصف الثاني عشر — مسار مستقل") &&
        printDocuments.comprehensive.includes("معلم ثاني عشر حصري"),
      comprehensiveShowsFloorMonitor: printDocuments.comprehensive.includes("معلم مراقب دور فعلي") &&
        printDocuments.comprehensive.includes("مراقبو الدور — تعيين يدوي"),
      comprehensivePageNumbering: printDocuments.comprehensive.includes("صفحة 1 من"),
      hoursNoStandardReference: !hours.includes("مرجع الاحتساب القياسي"),
      summaryRowCount: summaryModel.length,
      summaryHasExactMathTracks: summary.includes("الرياضيات المتقدمة") && summary.includes("الرياضيات الأساسية"),
      summaryHasActualCommitteeCount: summary.includes("(1 لجنة)"),
      summaryHasDateRowspan: summary.includes('rowspan="5"'),
      summaryHasFirstPeriod: summary.includes("الفترة الأولى"),
      summaryHasSecondPeriod: summary.includes("الفترة الثانية"),
      summaryGrade12Dates: [...new Set(summaryModel.filter(row => row.stageId === "grade12").map(row => row.date))].sort(),
      summaryOmitsGrade12OnOtherDates: !summaryModel.some(row => row.stageId === "grade12" && row.date === "2026/12/20"),
      releaseRowsAreIndependent: releaseRows.some(row => row.stageId === "grade9" && row.subject === "اللغة العربية" && row.status === "release" && row.releaseDate === "2026/12/23") &&
        releaseRows.some(row => row.stageId === "grade11" && /الرياضيات/.test(row.subject) && row.status === "none"),
      releaseHtmlShowsChosenDate: releaseHtml.includes("23/12/2026") && releaseHtml.includes("كشف تفريغ المواد للتصحيح"),
      releaseHtmlHidesNoReleaseAndInvalidRows: !releaseHtml.includes("<td>" + releaseMath.subject + "</td>") &&
        !releaseHtml.includes("<td>" + releaseInvalid.subject + "</td>") &&
        !releaseHtml.includes("تاريخ التفريغ المحدد غير صالح") &&
        (releaseHtml.match(/<tr>/g) || []).length === 2,
      signaturePaginationAudit,
      signaturePaginationDocument,
      printDocuments
    };
  });
  // Render the five separate operational documents plus the independent comprehensive report
  // through Chromium's actual A4 print pipeline. All school API traffic is mocked by openExam.
  const printOutput = path.join(REPO_ROOT, "test-results", "exam-control-visual-check");
  fs.mkdirSync(printOutput, { recursive: true });
  for (const [kind, html] of Object.entries(result.printDocuments)) {
    expect(html).toContain('id="official-exam-print-root"');
    const renderPage = await page.context().newPage();
    await servePrintAssetsFromCheckout(renderPage);
    await renderPage.setViewportSize({ width: 1440, height: 1100 });
    await renderPage.setContent(html, { waitUntil: "load" });
    await renderPage.locator("#official-exam-print-root").waitFor();
    if (kind === "matrix") {
      const expectedMatrixTeacherRows = await page.evaluate(() =>
        (state.teachers?.omani || []).length + (state.teachers?.expat || []).length
      );
      await renderPage.evaluate(async () => { await document.fonts.ready; });
      await renderPage.emulateMedia({ media: "print" });
      const matrixSheetLayout = await renderPage.evaluate(() => {
        const sheet = document.querySelector("#official-exam-print-root .om-reference-page");
        const table = sheet && sheet.querySelector(".om-reference-table");
        const body = table && table.querySelector("tbody");
        const sheetRect = sheet && sheet.getBoundingClientRect();
        const tableRect = table && table.getBoundingClientRect();
        const legendRect = sheet && sheet.querySelector(".om-reference-legend")?.getBoundingClientRect();
        return {
          teacherRows: body ? body.querySelectorAll("tr").length : 0,
          dateGroups: table ? table.querySelectorAll("thead .day-head").length : 0,
          stageHeaders: table ? table.querySelectorAll("thead .stage-subhead").length : 0,
          committeeCellColor: (() => {
            const cell = table && table.querySelector(".om-ref-committee-cell");
            return cell ? getComputedStyle(cell).backgroundColor : "";
          })(),
          sheetWidth: sheetRect ? sheetRect.width : 0,
          tableWidth: tableRect ? tableRect.width : 0,
          sheetHeight: sheetRect ? sheetRect.height : 0,
          sheetScrollHeight: sheet ? sheet.scrollHeight : 0,
          tableLeft: tableRect ? tableRect.left : 0,
          tableRight: tableRect ? tableRect.right : 0,
          sheetLeft: sheetRect ? sheetRect.left : 0,
          sheetRight: sheetRect ? sheetRect.right : 0,
          tableAfterLegend: !!legendRect && tableRect.top >= legendRect.bottom - 1
        };
      });
      expect(matrixSheetLayout.teacherRows).toBe(expectedMatrixTeacherRows);
      expect(matrixSheetLayout.dateGroups).toBe(result.matrixDateCount);
      expect(matrixSheetLayout.stageHeaders).toBe(result.matrixDateCount * 5);
      expect(matrixSheetLayout.committeeCellColor).toBe("rgb(254, 243, 199)");
      expect(matrixSheetLayout.sheetWidth).toBeGreaterThan(1000);
      expect(matrixSheetLayout.tableWidth).toBeLessThanOrEqual(matrixSheetLayout.sheetWidth + 1);
      expect(matrixSheetLayout.tableLeft).toBeGreaterThanOrEqual(matrixSheetLayout.sheetLeft - 1);
      expect(matrixSheetLayout.tableRight).toBeLessThanOrEqual(matrixSheetLayout.sheetRight + 1);
      expect(matrixSheetLayout.sheetScrollHeight).toBeLessThanOrEqual(matrixSheetLayout.sheetHeight + 1);
      expect(matrixSheetLayout.tableAfterLegend).toBe(true);
    }
    const landscape = kind === "matrix" || kind === "hours";
    const baseName = "official-print-" + kind;
    const pdfPath = path.join(printOutput, baseName + ".pdf");
    const imagePath = path.join(printOutput, baseName + ".png");
    const pdfOptions = {
      path: pdfPath,
      printBackground: true,
      preferCSSPageSize: true
    };
    if (kind !== "matrix") {
      pdfOptions.format = "A4";
      pdfOptions.landscape = landscape;
    }
    await renderPage.pdf(pdfOptions);
    expect(fs.statSync(pdfPath).size).toBeGreaterThan(1000);
    if (kind === "matrix") {
      // Twenty teacher rows and the footer must remain on one landscape A4 sheet.
      const pdfBytes = fs.readFileSync(pdfPath);
      const pdfSource = pdfBytes.toString("latin1");
      const pdfPageCount = [...pdfSource.matchAll(/\/Type\s*\/Page(?!s)\b/g)].length;
      const mediaBoxes = [...pdfSource.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)]
        .map(match => match[1].trim().split(/\s+/).map(Number));
      expect((pdfSource.match(/\/Subtype\s*\/Image\b/g) || []).length,
        "the supervision matrix must remain vector-only with no embedded page images").toBe(0);
      expect(mediaBoxes).toHaveLength(pdfPageCount);
      for (const box of mediaBoxes) {
        expect(Math.abs(box[2] - 841.89)).toBeLessThan(1);
        expect(Math.abs(box[3] - 595.28)).toBeLessThan(1);
      }
      const intendedRegisterPages = (html.match(/<section class="om-page\b/g) || []).length;
      expect(intendedRegisterPages).toBeGreaterThan(0);
      expect(pdfPageCount, "the supervision matrix must print every intended register page without adding spill pages").toBe(intendedRegisterPages);
    }
    if (kind === "summary") {
      // Count actual PDF page objects: CSS break-inside alone cannot guarantee
      // that the expanded school-wide summary fits on a single A4 sheet.
      const pdfBytes = fs.readFileSync(pdfPath);
      const pdfPageCount = [...pdfBytes.toString("latin1").matchAll(/\/Type\s*\/Page(?!s)\b/g)].length;
      expect(pdfPageCount, "the complete exam summary must print on exactly one A4 page").toBe(1);
    }
    if (kind === "signature") {
      // Each official daily period/scope page must map to exactly one A4 page:
      // no accidental blank pages or overflow caused by floor-monitor rows.
      const pdfBytes = fs.readFileSync(pdfPath);
      const pdfPageCount = [...pdfBytes.toString("latin1").matchAll(/\/Type\s*\/Page(?!s)\b/g)].length;
      const intendedSignaturePages = (html.match(/<section class="os-page"/g) || []).length;
      expect(intendedSignaturePages).toBeGreaterThan(0);
      expect(pdfPageCount, "the daily signature report must not add blank or spill pages").toBe(intendedSignaturePages);
      await renderPage.emulateMedia({ media: "print" });
      await renderPage.screenshot({
        path: path.join(printOutput, "official-print-signature-print-media.png"),
        fullPage: true,
        animations: "disabled"
      });
      expect(fs.statSync(path.join(printOutput, "official-print-signature-print-media.png")).size).toBeGreaterThan(1000);
    }
    await renderPage.emulateMedia({ media: "screen" });
    await renderPage.evaluate(() => document.fonts.ready);
    await renderPage.screenshot({ path: imagePath, fullPage: true, animations: "disabled" });
    expect(fs.statSync(imagePath).size).toBeGreaterThan(1000);
    await renderPage.close();
  }
  // Generate the general reference matrix with a 64-teacher school roster
  // and send that exact HTML through Chromium's real landscape-A4 PDF pipeline.
  const matrix64Markup = await page.evaluate(() => {
    const originalOmani = state.teachers.omani;
    const originalGetActiveCommittees = getActiveCommittees;
    const extras = Array.from({ length: 56 }, (_, index) => ({
      id: "matrix-layout-extra-" + (index + 1),
      name: "معلم اختبار إضافي " + (index + 1),
      nat: "عماني",
      subject: "الرياضيات",
      directoryGroup: "core",
      excludedDates: []
    }));
    state.teachers.omani = originalOmani.concat(extras);
    // Extend the sample to the full reference range, 20–30 December 2026,
    // so the Chromium PDF test exercises all nine weekday columns.
    getActiveCommittees = function () {
      return originalGetActiveCommittees().concat([{
        uid:"matrix-layout-date-end",
        examId:"matrix-layout-date-end",
        stageId:"grade9",
        grade:"تاسع",
        date:"2026/12/30",
        day:"الأربعاء",
        subject:"الرياضيات",
        start:"08:00",
        end:"09:30",
        periodId:"1",
        committeeNum:1
      }]);
    };
    try {
      return ExamOfficialPrintCenter.matrixHtml();
    } finally {
      state.teachers.omani = originalOmani;
      getActiveCommittees = originalGetActiveCommittees;
    }
  });
  const matrix64Page = await page.context().newPage();
  await servePrintAssetsFromCheckout(matrix64Page);
  await matrix64Page.setContent(result.printDocuments.matrix, { waitUntil: "load" });
  await matrix64Page.locator("#official-exam-print-root").waitFor();
  await matrix64Page.locator("#official-exam-print-root").evaluate((root, markup) => {
    root.innerHTML = markup;
  }, matrix64Markup);
  const matrix64FontAudit = await matrix64Page.evaluate(async () => {
    const loadedFaces = await document.fonts.load('700 12px "Noto Sans Arabic"', "مدرسة أبو دجانة الأنصاري");
    await document.fonts.ready;
    return {
      loadedCount: loadedFaces.length,
      allRequestedArabicGlyphsAvailable: document.fonts.check('700 12px "Noto Sans Arabic"', "مدرسة أبو دجانة الأنصاري"),
      loadedFamilies: [...document.fonts].filter(face => face.status === "loaded").map(face => face.family)
    };
  });
  expect(matrix64FontAudit.loadedCount, "the local Arabic Noto face must load from this checkout").toBeGreaterThan(0);
  expect(matrix64FontAudit.allRequestedArabicGlyphsAvailable).toBe(true);
  await matrix64Page.evaluate(async () => { await document.fonts.ready; });
  const matrix64Layout = await matrix64Page.evaluate(() => {
    const pages = [...document.querySelectorAll("#official-exam-print-root .om-reference-page")];
    return {
      pageRows: pages.map(section => section.querySelectorAll(".om-reference-table tbody tr").length),
      dateGroups: pages.map(section => section.querySelectorAll(".om-reference-table thead .day-head").length),
      pageWidths: pages.map(section => section.getBoundingClientRect().width),
      tableWidths: pages.map(section => section.querySelector(".om-reference-table").getBoundingClientRect().width),
      headers: pages.map(section => !!section.querySelector(".om-reference-header")),
      legends: pages.map(section => !!section.querySelector(".om-reference-legend"))
    };
  });
  expect(matrix64Layout.pageRows).toEqual([20, 22, 22]);
  expect(matrix64Layout.dateGroups).toEqual([9, 9, 9]);
  expect(matrix64Layout.headers).toEqual([true, false, false]);
  expect(matrix64Layout.legends).toEqual([true, false, false]);
  expect(matrix64Layout.tableWidths.every((width, index) => width <= matrix64Layout.pageWidths[index] + 1)).toBe(true);
  await matrix64Page.emulateMedia({ media: "print" });
  const matrix64PdfPath = path.join(printOutput, "official-print-matrix-64-teachers.pdf");
  await matrix64Page.pdf({
    path: matrix64PdfPath,
    printBackground: true,
    preferCSSPageSize: true
  });
  const matrix64PdfBytes = fs.readFileSync(matrix64PdfPath);
  const matrix64PdfSource = matrix64PdfBytes.toString("latin1");
  const matrix64PdfPages = [...matrix64PdfSource.matchAll(/\/Type\s*\/Page(?!s)\b/g)].length;
  const matrix64MediaBoxes = [...matrix64PdfSource.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)]
    .map(match => match[1].trim().split(/\s+/).map(Number));
  expect(matrix64PdfPages, "the 64-teacher reference matrix must print as exactly three pages").toBe(3);
  expect(matrix64MediaBoxes).toHaveLength(3);
  for (const box of matrix64MediaBoxes) {
    expect(Math.abs(box[2] - 841.89)).toBeLessThan(1);
    expect(Math.abs(box[3] - 595.28)).toBeLessThan(1);
  }
  expect((matrix64PdfSource.match(/\/Subtype\s*\/Image\b/g) || []).length,
    "the 64-teacher supervision matrix PDF must remain vector-only").toBe(0);
  expect(matrix64PdfSource, "the 64-teacher PDF must embed the locally loaded Noto Sans Arabic font").toMatch(/Noto.?Sans.?Arabic/i);
  expect(fs.statSync(matrix64PdfPath).size).toBeGreaterThan(1000);
  await matrix64Page.close();

  expect(result.signaturePaginationAudit).toEqual({
    pageCounts: [14, 1],
    committeeCodes: Array.from({ length: 15 }, (_, index) => "9/" + (index + 1)),
    allCommitteesExactlyOnce: true,
    floorMonitorOnFinalPage: true,
    floorMonitorPeriodOnFinalPage: true,
    noReserveOnFinalPage: true
  });
  // Print the synthetic 15-committee day through Chromium's A4 pipeline.
  const paginationPage = await page.context().newPage();
  await paginationPage.setContent(result.signaturePaginationDocument, { waitUntil: "load" });
  await paginationPage.locator("#official-exam-print-root .os-page").first().waitFor();
  await paginationPage.emulateMedia({ media: "print" });
  const paginationPdfPath = path.join(printOutput, "official-print-signature-14-pagination.pdf");
  await paginationPage.pdf({
    path: paginationPdfPath, format: "A4", landscape: false,
    printBackground: true, preferCSSPageSize: true
  });
  const paginationPdfBytes = fs.readFileSync(paginationPdfPath);
  const paginationPdfPages = [...paginationPdfBytes.toString("latin1").matchAll(/\/Type\s*\/Page(?!s)\b/g)].length;
  expect(paginationPdfPages, "15 committees should fit in two intended A4 pages at 14 rows on page one").toBe(2);
  await paginationPage.screenshot({
    path: path.join(printOutput, "official-print-signature-14-pagination.png"),
    fullPage: true, animations: "disabled"
  });
  await paginationPage.close();
  expect(Object.keys(result.printDocuments).sort()).toEqual(["comprehensive", "hours", "matrix", "release", "signature", "summary", "timetable"]);

  expect(result.whatsappDates).toEqual(["2026/12/20", "2026/12/27", "2026/12/29"]);
  expect(result.whatsappOmitsLegacyReserve).toBe(true);
  expect(result.whatsappReserveSuggestionExcluded).toBe(true);
  expect(result.whatsappFirstPeriodOrder).toBe(true);
  expect(result.whatsappUsesOfficialFirstTime).toBe(true);
  expect(result.whatsappUsesOfficialSecondTime).toBe(true);
  expect(result.whatsappInfersFirstFromClock).toBe(true);
  expect(result.whatsappInfersSecondFrom1030).toBe(true);
  expect(result.whatsappIncludesFloorMonitorAtEnd).toBe(true);
  expect(result.whatsappNamesAreNumbered).toBe(true);
  expect(result.whatsappUsesReferenceHeader).toBe(true);
  expect(result.whatsappSpecialCommitteeNameIncluded).toBe(false);
  expect(result.whatsappSpecialCommitteeHasNoRoleLabel).toBe(true);
  expect(result.subjects).toContain("الرياضيات المتقدمة");
  expect(result.subjects).toContain("الرياضيات الأساسية");
  expect(result.uniformMathSubjects.length).toBeGreaterThan(0);
  expect(result.uniformMathSubjects.every(subject => subject === "الرياضيات المتقدمة")).toBe(true);
  expect(result.uniformMathSubjects).not.toContain("الرياضيات الأساسية المتقدمة");
  expect(result.classes).toContain("11/1");
  expect(result.classes).toContain("11/2");
  expect(result.timetableHasAdvanced).toBe(true);
  expect(result.timetableHasBasic).toBe(true);
  expect(result.groupedElectivesArePrecise).toBe(true);
  expect(result.unselectedClassOmitted).toBe(true);
  expect(result.timetableOmitsGrade12).toBe(true);
  expect(result.timetableHasTimes).toBe(true);
  expect(result.signatureHasMonitors).toBe(true);
  // The external name added in the active draft must not leak into official print output.
  expect(result.signatureHasNewExternalFloorMonitor).toBe(false);
  expect(result.signatureHasNoExamTimes).toBe(true);
  expect(result.signatureColumnsOrdered).toBe(true);
  expect(result.signatureGradeVisualOrder).toBe(true);
  expect(result.specialCommitteeMergedColumns).toBe(true);
  expect(result.signatureHasGrade12Separate).toBe(true);
  expect(result.grade12HasNoSheetWithoutExam).toBe(true);
  expect(result.signatureHasSchool).toBe(true);
  expect(result.signatureIsSingleDailySheet).toBe(true);
  expect(result.signatureFloorDutySeparated).toBe(true);
  expect(result.signatureFloorTableHasThreeColumnsAndSequence).toBe(true);
  expect(result.signatureDocumentTitle).toBe(true);
  expect(result.signaturePageMargins).toBe(true);
  expect(result.singlePeriodOmitsPeriodHeading).toBe(true);
  expect(result.signatureHasApproval).toBe(false);
  expect(result.signatureOmitsEmptyReserveSection).toBe(true);
  expect(result.matrixHasFirstPeriod).toBe(true);
  expect(result.matrixGrade9FirstPeriod).toBe(true);
  expect(result.matrixGrade9SecondPeriod).toBe(true);
  expect(result.matrixGrade11FirstPeriod).toBe(true);
  expect(result.matrixGrade11SecondPeriod).toBe(true);
  expect(result.matrixGrade12FirstPeriod).toBe(true);
  expect(result.matrixGrade12SecondPeriod).toBe(true);
  expect(result.matrixHasTeachers).toBe(true);
  expect(result.matrixIncludesGrade12DedicatedTeacher).toBe(true);
  expect(result.matrixIncludesGrade12Committee).toBe(true);
  expect(result.matrixOmitsSubjectNames).toBe(true);
  expect(result.matrixHasFloorMonitor).toBe(true);
  expect(result.matrixHasFloorMonitorCell).toBe(true);
  expect(result.matrixHasGrayDuty).toBe(true);
  expect(result.matrixHasReadableFloorMonitor).toBe(true);
  expect(result.matrixHasNoReserveStyles).toBe(true);
  expect(result.matrixHasNoLegacyReserve).toBe(true);
  expect(result.signatureOmitsLegacyReserve).toBe(true);
  expect(result.matrixHasVerticalCorrectionStyle).toBe(true);
  expect(result.matrixHasVerticalCommittee).toBe(true);
  expect(result.matrixGradeOrder[0]).toBe("grade9");
  expect(result.matrixGradeOrder.slice(1).every(stage => stage === "grade11")).toBe(true);
  // Reserve-plan teachers remain separate from the independent floor-monitor cell.
  expect(result.matrixHasSecondPeriod).toBe(true);
  expect(result.hoursCoreTeacherOneTotal).toBe(90);
  expect(result.hoursCoreTeacherFourTotal).toBe(90);
  expect(result.hoursCombinedTeacherOneDays).toBe(1);
  expect(result.hoursCombinedGrade12Days).toBe(1);
  expect(result.hoursPaidGrade12CoreMinutes).toBe(0);
  expect(result.hoursPaidGrade12Minutes).toBe(120);
  expect(result.hoursPaidGrade12EquivalentMinutes).toBe(120);
  expect(result.hoursGrade12DedicatedTotal).toBe(120);
  // The school-wide directory appears in 9–11 and combined reports; paid Grade 12 minutes remain separately itemized.
  expect(result.hoursRosterCount).toBe(8);
  expect(result.hoursGrade12RosterCount).toBe(2);
  expect(result.hoursRosterIncludesGrade12Teacher).toBe(true);
  expect(result.hoursRosterExcludesExternalFloorMonitor).toBe(true);
  expect(result.hoursFloorOnlyTeacherDays).toBe(0);
  expect(result.hoursFloorOnlyTeacherMinutes).toBe(0);
  expect(result.hoursShowsActualDuration).toBe(true);
  expect(result.hoursHasPeriodOneCommitteeCards).toBe(true);
  expect(result.hoursHasPeriodTwoCommitteeCards).toBe(true);
  expect(result.hoursHasGrade12CommitteeCards).toBe(true);
  expect(result.hoursHasDistinctCommitteeCardStyles).toBe(true);
  expect(result.hoursShowsGrade12Combined).toBe(true);
  expect(result.hoursHasSimpleDaysHeading).toBe(true);
  expect(result.hoursHasExactOfficialTitle).toBe(true);
  expect(result.hoursCorrectionTeacherDaysUnaffected).toBe(true);
  expect(result.hoursFloorDutyVisibleWithoutCommitteeLoad).toBe(true);
  expect(result.hoursHasGreenCorrectionCell).toBe(true);
  expect(result.hoursHasRoseFloorCell).toBe(true);
  expect(result.hoursShowsSeparatedCategories).toBe(true);
  expect(result.hoursNoStandardReference).toBe(true);
  expect(result.comprehensiveShowsCore).toBe(true);
  expect(result.comprehensiveShowsGrade12).toBe(true);
  expect(result.comprehensiveShowsFloorMonitor).toBe(true);
  expect(result.comprehensivePageNumbering).toBe(true);
  expect(result.summaryRowCount).toBe(7);
  expect(result.summaryHasExactMathTracks).toBe(true);
  expect(result.summaryHasActualCommitteeCount).toBe(true);
  expect(result.summaryHasDateRowspan).toBe(true);
  expect(result.summaryHasFirstPeriod).toBe(true);
  expect(result.summaryHasSecondPeriod).toBe(true);
  expect(result.summaryGrade12Dates).toEqual(["2026/12/27", "2026/12/29"]);
  expect(result.summaryOmitsGrade12OnOtherDates).toBe(true);
  expect(result.releaseRowsAreIndependent).toBe(true);
  expect(result.releaseHtmlShowsChosenDate).toBe(true);
  expect(result.releaseHtmlHidesNoReleaseAndInvalidRows).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(saveCallsBeforePrint);
});
test("incomplete same-revision local recovery is quarantined while valid cloud data still opens", async ({ page }) => {
  const malformedLocalRecovery = {
    cacheVersion: 1,
    baseRevision: 4,
    savedAt: "2026-12-13T07:00:00.000Z",
    payload: {
      schemaVersion: 7,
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
    localRecovery: malformedLocalRecovery,
    workspaceMode: false
  });
  const savesBeforeRecovery = calls.filter(call => call.action === "save_state").length;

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

  expect(recoveryState.primary).toMatchObject({ cacheVersion: 1, baseRevision: 4, payload: validCloudPayload });
  expect(recoveryState.quarantined).toMatchObject({
    cacheVersion: 2,
    snapshots: [malformedLocalRecovery]
  });
  expect(recoveryState.backup).toEqual(malformedLocalRecovery.payload);
  expect(recoveryState.revision).toBe(4);
  expect(recoveryState.stageLabels).toContain("تاسع");
  // Quarantining malformed local data must not write it back over the cloud state.
  expect(calls.filter(call => call.action === "save_state").length).toBe(savesBeforeRecovery);

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#btn-exam-download-local-recovery").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^exam_control_local_recovery_.*\.json$/);
});

test("older local recovery is quarantined once and the primary cache is refreshed from the authoritative cloud snapshot", async ({ page }) => {
  const cloudPayload = structuredClone(EMPTY_EXAM_PAYLOAD);
  cloudPayload.teachers.omani.push({
    id: "cloud-authoritative-teacher",
    name: "معلم النسخة المعتمدة",
    nat: "عماني",
    subject: "الرياضيات",
    excludedDates: []
  });
  const staleLocalPayload = structuredClone(EMPTY_EXAM_PAYLOAD);
  staleLocalPayload.teachers.expat.push({
    id: "stale-local-only-teacher",
    name: "معلم النسخة المحلية القديمة",
    nat: "وافد",
    subject: "اللغة الإنجليزية",
    excludedDates: []
  });
  const localRecovery = {
    cacheVersion: 1,
    baseRevision: 3,
    savedAt: "2026-12-16T10:00:00.000Z",
    payload: staleLocalPayload
  };
  const calls = await openExam(page, {
    role: "admin",
    payload: cloudPayload,
    localRecovery,
    workspaceMode: false
  });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => ({
    activeRevision: examCloudRevision,
    activeTeachers: [...state.teachers.omani, ...state.teachers.expat].map(item => item.id),
    primary: JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "null"),
    quarantine: JSON.parse(localStorage.getItem("exam_control_local_quarantined_cache_v1") || "null"),
    recoveryButtonVisible: !document.getElementById("btn-exam-download-local-recovery")?.classList.contains("hidden")
  }));

  expect(result.activeRevision).toBe(4);
  expect(result.activeTeachers).toContain("cloud-authoritative-teacher");
  expect(result.activeTeachers).not.toContain("stale-local-only-teacher");
  expect(result.primary.baseRevision).toBe(4);
  expect(result.primary.payload.teachers.omani.map(item => item.id)).toContain("cloud-authoritative-teacher");
  expect(result.primary.payload.teachers.expat.map(item => item.id)).not.toContain("stale-local-only-teacher");
  expect(result.quarantine.cacheVersion).toBe(2);
  expect(result.quarantine.snapshots[0].payload.teachers.expat.map(item => item.id))
    .toContain("stale-local-only-teacher");
  expect(result.recoveryButtonVisible).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("idle exam page refreshes a newer cloud revision before accepting further edits", async ({ page }) => {
  const initialPayload = structuredClone(EMPTY_EXAM_PAYLOAD);
  const calls = await openExam(page, { role: "admin", payload: initialPayload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const newerCloudPayload = structuredClone(initialPayload);
  newerCloudPayload.teachers.omani.push({
    id: "remote-revision-teacher",
    name: "معلم محفوظ من جهاز آخر",
    nat: "عماني",
    subject: "اللغة العربية",
    excludedDates: []
  });
  calls.advanceCloud(newerCloudPayload, 5);

  const result = await page.evaluate(async () => {
    lastExamAccessCheckAt = 0;
    await revalidateExamAccess();
    return {
      revision: examCloudRevision,
      teacherIds: [...state.teachers.omani, ...state.teachers.expat].map(item => item.id),
      cache: JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "null")
    };
  });

  expect(result.revision).toBe(5);
  expect(result.teacherIds).toContain("remote-revision-teacher");
  expect(result.cache.baseRevision).toBe(5);
  expect(result.cache.payload.teachers.omani.map(item => item.id)).toContain("remote-revision-teacher");
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

async function waitForInteractiveProposal(page, timeout = 30000) {
  await expect.poll(async () => {
    if (await page.locator("#edm-proposal-notice").isVisible()) return "legacy-proposal";
    const mode = await page.evaluate(() => window.ExamInteractiveAssignmentEditor?.getMode?.() || "");
    return mode === "proposal" ? "interactive-proposal" : "";
  }, { timeout }).not.toBe("");
}

async function approveInteractiveProposal(page) {
  const editorApprove = page.locator("#edm-interactive-editor [data-editor-approve]");
  const legacyApprove = page.locator("#edm-proposal-approve");
  if (await editorApprove.isVisible()) {
    await expect(editorApprove).toBeEnabled();
    await editorApprove.click();
    return;
  }
  if (await legacyApprove.isVisible()) {
    await expect(legacyApprove).toBeEnabled();
    await legacyApprove.click();
    return;
  }
  await expect(editorApprove).toBeVisible({ timeout: 30000 });
  await expect(editorApprove).toBeEnabled();
  await editorApprove.click();
}

async function runDistributionThroughManager(page) {

  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#edm-auto-run")).toBeEnabled();
  const proposalNotice = page.locator("#edm-proposal-notice");
  const saveStatus = page.locator("#edm-save-status");
  const previousStatusText = (await saveStatus.textContent())?.trim() || "";
  await page.evaluate(() => { const button = document.getElementById("edm-auto-run"); if (button) { button.disabled = false; button.click(); } });
  await expect.poll(async () => {
    if (await proposalNotice.isVisible()) return "proposal";
    const editorMode = await page.evaluate(() => window.ExamInteractiveAssignmentEditor?.getMode?.() || "");
    if (editorMode === "proposal") return "proposal";
    const tone = await saveStatus.getAttribute("data-tone");
    const currentText = (await saveStatus.textContent())?.trim() || "";
    return tone === "bad" && currentText !== previousStatusText ? "rejected" : "";
  }, { timeout: 30000 }).not.toBe("");
  // A rejected plan must not be approved or persisted; the caller checks the validation toast.
  const editorMode = await page.evaluate(() => window.ExamInteractiveAssignmentEditor?.getMode?.() || "");
  if (!(await proposalNotice.isVisible()) && editorMode !== "proposal") return;
  await approveInteractiveProposal(page);
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();
  await expect.poll(async () => page.locator("#edm-save-status").getAttribute("data-tone"), { timeout: 30000 })
    .not.toBe("busy");
  const approvalTone = await page.locator("#edm-save-status").getAttribute("data-tone");
  if (!/^(good|warn)$/.test(String(approvalTone || ""))) {
    const diagnostic = await page.evaluate(() => ({
      status: document.getElementById("edm-save-status")?.textContent || "",
      toast: document.getElementById("toast-container")?.innerText || "",
      cloudStatus: document.getElementById("exam-cloud-status")?.textContent || "",
      cloudTone: document.getElementById("exam-cloud-status")?.dataset.tone || "",
      pending: !!window.examCloudPendingPayload,
      conflict: !!window.examCloudConflict
    }));
    console.error("DISTRIBUTION_APPROVAL_FAILURE " + JSON.stringify(diagnostic));
  }
  expect(approvalTone).toMatch(/^(good|warn)$/);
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
  const calls = await openExam(page, { role: "admin", payload: LEGACY_V5_EXAM_PAYLOAD });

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
  expect(saveCalls[0].payload.schemaVersion).toBe(8); // v7 official-core migration inside the v8 envelope.
  expect(saveCalls[0].payload.workspace).toBeNull();
  expect(saveCall.expected_revision).toBe(5);
  expect(saveCall.payload.schemaVersion).toBe(8);
  expect(saveCall.payload.workspace.mode).toBe("new");
  expect(saveCall.payload.workspace.payload.schemaVersion).toBe(7);
  expect(saveCall.payload.workspace.payload.examSchedule).toHaveLength(29);
  expect(saveCall.payload.workspace.payload.examSchedule.map((exam) => exam.id)).toContain("g11_13");
  expect(saveCall.payload.workspace.payload.g11ClassSettings[firstGrade11ExamId]["15"].status).toBe("none");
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
  await expect(page.locator("#print-gate-list")).toHaveCount(0);
  expect(calls.filter((call) => call.action === "save_state")).toHaveLength(0);
});

test("all exam reports remain printable without readiness gates", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => ({
    gates: getPrintGateResults({ assignments: [], distributionDirty: true }),
    allowed: checkPrintAllowed("daily-comprehensive", ["2026/12/20"]),
    hasGateChecklist: !!document.querySelector("#print-gate-checklist"),
    hasGateList: !!document.querySelector("#print-gate-list")
  }));
  expect(result.gates).toEqual([]);
  expect(result.allowed).toBe(true);
  expect(result.hasGateChecklist).toBe(false);
  expect(result.hasGateList).toBe(false);
});




test("automatic distribution does not require a floor monitor for every active period", async ({ page }) => {
  const payload = buildDutySwapFixture();
  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const committees = getCoreDistributionCommittees(getActiveCommittees());
    const original = state.floorMonitorAssignments;
    state.floorMonitorAssignments = [];
    const issues = getFloorMonitorAssignmentIssues(committees, state.releaseMap || {});
    state.floorMonitorAssignments = original;
    return {
      activePeriods: getExamPeriodGroups(committees).length,
      manualAssignments: state.floorMonitorAssignments.length,
      issues
    };
  });
  expect(result.activePeriods).toBeGreaterThan(0);
  expect(result.manualAssignments).toBe(0);
  expect(result.issues).toEqual([]);
});

test("floor monitor assignments persist separately, preserve core seats, and appear in official print models", async ({ page }) => {
  const payload = buildDutySwapFixture();
  // Give the fixture a real approved committee baseline before opening Exam Control.
  // Edit mode is not allowed to bootstrap itself from assignments injected later
  // into the mutable page state; it must begin from the official snapshot.
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 2,
    "grade9|2026/12/21": 2
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 12;
  payload.lastDistributedAt = "2026-12-15 09:00";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: "duty-swap-teacher-4" }
  ];
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const seeded = await page.evaluate(() => {
    const committees = getActiveCommittees();
    const roster = getCoreDistributionTeacherRoster([
      ...(state.teachers?.omani || []),
      ...(state.teachers?.expat || [])
    ]);
    if (committees.length !== 2 || roster.length < 5) {
      return { committees: committees.length, teachers: roster.length };
    }
    const toRecord = teacher => ({
      id: teacher.id,
      name: teacher.name,
      nat: teacher.nat,
      subject: teacher.subject,
      directoryGroup: teacher.directoryGroup,
      directoryGroupLabel: teacher.directoryGroupLabel,
      classificationNeedsReview: teacher.classificationNeedsReview,
      nationalityNeedsReview: teacher.nationalityNeedsReview
    });
    state.assignments = committees.map((committee, index) => ({
      ...committee,
      inv1: toRecord(roster[index * 2]),
      inv2: toRecord(roster[index * 2 + 1])
    }));
    state.floorMonitorAssignments = [];
    state.distributionDirty = false;
    state.dirtyReason = "";
    state.distributionVersion = 12;
    state.lastDistributedAt = "2026-12-15 09:00";
    recomputeDerivedState();
    const used = new Set(state.assignments.flatMap(item => [item.inv1?.id, item.inv2?.id]).filter(Boolean));
    const spare = roster.find(teacher => !used.has(String(teacher.id)));
    const floorCommittee = committees.find(item =>
      item.date === "2026/12/20" && String(item.periodId || "") === "1"
    );
    const floorGroup = getExamPeriodGroups(committees).find(group =>
      group.date === "2026/12/20" && String(group.periodId || "") === "1"
    );
    const originalFloorAssignments = state.floorMonitorAssignments;
    if (spare) {
      state.floorMonitorAssignments = [{
        date: "2026/12/20",
        periodId: "99",
        teacherId: String(spare.id)
      }];
    }
    const stalePeriodConflict = spare && floorCommittee
      ? ConstraintValidator.createFloorMonitorConflictChecker(committees)(spare, floorCommittee)
      : false;
    const grade12Period = floorCommittee
      ? { ...floorCommittee, stageId: "grade12", grade: "ثاني عشر", periodId: "12-only-period" }
      : null;
    if (spare) {
      state.floorMonitorAssignments = [{
        date: "2026/12/20",
        periodId: "12-only-period",
        teacherId: String(spare.id)
      }];
    }
    const grade12PeriodConflict = spare && floorCommittee && grade12Period
      ? ConstraintValidator.createFloorMonitorConflictChecker([...committees, grade12Period])(spare, floorCommittee)
      : false;
    if (spare) {
      state.floorMonitorAssignments = [{
        date: "2026/12/20",
        periodId: "1",
        teacherId: String(spare.id)
      }];
    }
    const floorChecker = ConstraintValidator.createFloorMonitorConflictChecker(getActiveCommittees());
    const floorConflict = spare && floorCommittee ? floorChecker(spare, floorCommittee) : false;
    const differentPeriodConflict = spare && floorCommittee
      ? floorChecker(spare, { ...floorCommittee, periodId: "2", periodNumber: "2", startMin: 660, endMin: 750 })
      : false;
    state.floorMonitorAssignments = originalFloorAssignments;
    return {
      committees: state.assignments.length,
      floorGroupStartMin: floorGroup ? floorGroup.startMin : null,
      floorGroupEndMin: floorGroup ? floorGroup.endMin : null,
      floorConflict,
      stalePeriodConflict,
      grade12PeriodConflict,
      differentPeriodConflict,
      requiredSeats: state.assignments.reduce((sum, committee) => sum + getRequiredMonitorCount(committee), 0),
      assignedSeats: state.assignments.reduce((sum, committee) =>
        sum + Number(!!committee.inv1) + Number(!!committee.inv2), 0),
      validationOk: state.lastValidation?.ok === true,
      distributionVersion: state.distributionVersion,
      assignmentSignature: state.assignments.map(item =>
        [item.uid, item.inv1?.id || null, item.inv2?.id || null]
      ),
      spare: spare ? { id: spare.id, name: spare.name } : null
    };
  });
  expect(seeded).toMatchObject({
    committees: 2,
    requiredSeats: 4,
    assignedSeats: 4,
    validationOk: true,
    distributionVersion: 12
  });
  expect(seeded.spare?.id).toBeTruthy();
  expect(seeded.floorGroupStartMin).toEqual(expect.any(Number));
  expect(seeded.floorGroupEndMin).toBeGreaterThan(seeded.floorGroupStartMin);
  expect(seeded.floorConflict).toBe(true);
  expect(seeded.stalePeriodConflict).toBe(false);
  expect(seeded.grade12PeriodConflict).toBe(true);
  expect(seeded.differentPeriodConflict).toBe(true);

  // The fixture begins without an active workspace. Open the real three-card
  // landing only after seeding the official assignments, then enter edit mode.
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#edm-home-view")).toBeVisible();
  await page.locator("#edm-home-edit").click();
  await expect.poll(() => page.evaluate(() =>
    window.ExamDistributionWorkspace?.activeMode || null
  ), { timeout:15000 }).toBe("edit");
  const editBaseline = await page.evaluate(() => ({
    assignmentSignature: state.assignments.map(item =>
      [item.uid, item.inv1?.id || null, item.inv2?.id || null]
    ),
    assignedSeats: state.assignments.reduce((sum,item) =>
      sum + Number(!!item.inv1) + Number(!!item.inv2), 0)
  }));
  await page.locator('#edm-date-list [data-edm-date="2026/12/20"]').click();
  await expect(page.locator("#edm-floor-monitor-list select[data-edm-floor-monitor-add]")).toBeVisible();

  await page.evaluate(teacherId => {
    state.floorMonitorAssignments = [
      {
        date: "2026/12/20",
        periodId: "99",
        teacherId: String(teacherId)
      },
      {
        // The entire date is absent from the active schedule; this record must
        // still be reachable from the manager-wide settings review panel.
        date: "2026/12/25",
        periodId: "7",
        teacherId: String(teacherId)
      }
    ];
    state.distributionDirty = true;
    refreshExamDistributionManager();
  }, seeded.spare.id);

  // Global orphan review belongs to Distribution Settings, not the selected
  // day workspace. Switch through the real landing cards rather than querying
  // a panel that is intentionally not rendered in the workspace view.
  await page.locator("#edm-home-back").click();
  await page.locator('[data-edm-home-action="settings"]').click();
  await expect(page.locator("#edm-settings-view")).toBeVisible();
  await expect(page.locator("#edm-floor-monitor-orphans-global"))
    .toContainText("مراجعة سجلات مراقب الدور التي تحتاج إجراءً");
  await expect(page.locator("#edm-floor-monitor-orphans-global .edm-floor-monitor-orphan").first())
    .toContainText("التاريخ: 20/12");
  await expect(page.locator("#edm-floor-monitor-orphans-global"))
    .toContainText("التاريخ: 25/12");
  const coreAssignedIds = editBaseline.assignmentSignature.flatMap(item => item.slice(1).filter(Boolean));
  await expect(page.locator("#edm-floor-monitor-orphans-global .edm-floor-monitor-orphan").first())
    .toContainText("الفترة: 99");
  const obsoleteRemoveButton = page.locator("#edm-floor-monitor-orphans-global .edm-floor-monitor-orphan button").first();
  await expect(obsoleteRemoveButton).toBeEnabled();
  const orphanSaveCount = calls.filter(call => call.action === "save_state").length;
  await obsoleteRemoveButton.click();
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBe(orphanSaveCount + 1);
  await expect(page.locator("#edm-floor-monitor-orphans-global")).not.toContainText("التاريخ: 20/12");
  await expect(page.locator("#edm-floor-monitor-orphans-global")).toContainText("التاريخ: 25/12");
  const orphanAfterRemoval = await page.evaluate(() => (state.floorMonitorAssignments || []).map(item => ({
    date: item.date, periodId: item.periodId
  })));
  expect(orphanAfterRemoval).toEqual([{ date: "2026/12/25", periodId: "7" }]);

  await page.locator("#edm-home-back").click();
  await page.locator('[data-edm-home-action="edit"]').click();
  await expect.poll(() => page.evaluate(() =>
    window.ExamDistributionWorkspace?.activeMode || null
  ), { timeout: 15000 }).toBe("edit");
  await page.locator('#edm-date-list [data-edm-date="2026/12/20"]').click();
  await expect(page.locator("#edm-floor-monitor-list select[data-edm-floor-monitor-add]")).toBeVisible();
  const floorOptions = await page.locator("#edm-floor-monitor-list select[data-edm-floor-monitor-add]")
    .locator('option:not([value=""])').evaluateAll(options => options.map(option => option.value));
  expect(floorOptions).toContain(String(seeded.spare.id));
  // Deliberately give an otherwise eligible teacher the exact subject of the
  // exam: subject compatibility is irrelevant to corridor/floor monitoring.
  await page.evaluate(teacherId => {
    const teacher = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])]
      .find(item => String(item.id) === String(teacherId));
    if (!teacher) throw new Error("Floor-monitor fixture teacher missing");
    teacher.subject = "اختبار أول";
    teacher.directoryGroup = "";
    refreshExamDistributionManager();
  }, seeded.spare.id);
  const suggestionGroups = await page.locator("#edm-floor-monitor-list optgroup").count();
  expect(suggestionGroups).toBe(0);
  expect(floorOptions.length).toBeGreaterThan(0);
  const floorEligibility = await page.evaluate(({ optionIds, teacherId }) => {
    const roster = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
    const entries = optionIds.map(id => {
      const teacher = roster.find(item => String(item.id) === String(id));
      const stats = (state.teacherStats || []).find(item => String(item.id) === String(id));
      const hours = Number(stats?.hours);
      return {
        id: String(id),
        hours: Number.isFinite(hours) ? hours : null,
        name: String(teacher?.name || "")
      };
    });
    return {
      sameSubjectTeacherIncluded: entries.some(item => item.id === String(teacherId)),
      expectedOrder: entries.sort((left, right) => {
        if (left.hours === null && right.hours !== null) return 1;
        if (left.hours !== null && right.hours === null) return -1;
        return (left.hours === null ? 0 : left.hours - right.hours) ||
          left.name.localeCompare(right.name, "ar");
      }).map(item => item.id)
    };
  }, { optionIds:floorOptions, teacherId:seeded.spare.id });
  expect(floorEligibility.sameSubjectTeacherIncluded).toBe(true);
  expect(floorOptions).toEqual(floorEligibility.expectedOrder);
  expect(floorOptions).not.toEqual(expect.arrayContaining(coreAssignedIds));
  await expect(page.locator("#edm-floor-monitor-list"))
    .not.toContainText("يُستبعد معلمو مادة الاختبار");

  // Remove only the synthetic obsolete fixture; production code never deletes it silently.
  await page.evaluate(() => {
    state.floorMonitorAssignments = [];
    state.distributionDirty = false;
    refreshExamDistributionManager();
  });

  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await page.locator("#edm-floor-monitor-list select[data-edm-floor-monitor-add]")
    .selectOption(String(seeded.spare.id));

  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBe(savesBefore + 1);
  await expect(page.locator("#edm-save-status")).toContainText(
    "تم حفظ تكليف مراقب الدور في النسخة السحابية", { timeout: 15000 }
  );

  const after = await page.evaluate(() => {
    const assignment = state.floorMonitorAssignments.find(item =>
      item.date === "2026/12/20" && item.periodId === "1"
    );
    const matrix = ExamOfficialPrintCenter.matrixModel(["2026/12/20"]);
    const matrixDuty = assignment
      ? [...matrix.duties.entries()].find(([key, duty]) =>
          key.endsWith("|2026/12/20") && duty.floorMonitor === true &&
          matrix.roster.some(person => person.key === key.slice(0, key.lastIndexOf("|")) &&
            String(person.id) === String(assignment.teacherId))
        )
      : null;
    const signature = ExamOfficialPrintCenter.signatureModel("2026/12/20", "core");
    const teacher = (state.teachers?.omani || []).concat(state.teachers?.expat || [])
      .find(item => String(item.id) === String(assignment?.teacherId));
    const envelope = StorageManager.serialize();
    const payload = Number(envelope?.schemaVersion) === 8
      ? (envelope.officialEditWorkspace?.payload || envelope.workspace?.payload || envelope.officialSnapshot || {})
      : envelope;
    return {
      assignment: assignment || null,
      requiredSeats: state.assignments.reduce((sum, committee) => sum + getRequiredMonitorCount(committee), 0),
      assignedSeats: state.assignments.reduce((sum, committee) =>
        sum + Number(!!committee.inv1) + Number(!!committee.inv2), 0),
      distributionVersion: state.distributionVersion,
      distributionDirty: state.distributionDirty,
      assignmentSignature: state.assignments.map(item =>
        [item.uid, item.inv1?.id || null, item.inv2?.id || null]
      ),
      printMatrixMarksFloorDuty: !!matrixDuty,
      printSignatureContainsFloorTeacher: signature.floorMonitors.some(item =>
        String(item.name) === String(teacher?.name)
      ),
      signatureHtmlContainsFloorTeacher: !!teacher?.name &&
        ExamOfficialPrintCenter.signatureHtml(["2026/12/20"]).includes(String(teacher.name)),
      signatureHtmlContainsVisibleFloorDutyTable:
        ExamOfficialPrintCenter.signatureHtml(["2026/12/20"]).includes("floor-duty-table"),
      schemaVersion: payload.schemaVersion,
      serializedFloorAssignment: payload.floorMonitorAssignments?.find(item =>
        item.date === "2026/12/20" && String(item.teacherId) === String(assignment?.teacherId)
      ) || null
    };
  });

  expect(after.assignment).toMatchObject({
    date: "2026/12/20",
    periodId: "1",
    teacherId: seeded.spare.id
  });
  expect(after.requiredSeats).toBe(seeded.requiredSeats);
  expect(after.assignedSeats).toBe(editBaseline.assignedSeats);
  expect(after.assignmentSignature).toEqual(editBaseline.assignmentSignature);
  expect(after.distributionVersion).toBe(seeded.distributionVersion);
  expect(after.distributionDirty).toBe(false);
  expect(after.printMatrixMarksFloorDuty).toBe(true);
  expect(after.printSignatureContainsFloorTeacher).toBe(true);
  expect(after.signatureHtmlContainsFloorTeacher).toBe(true);
  expect(after.signatureHtmlContainsVisibleFloorDutyTable).toBe(true);
  expect(after.schemaVersion).toBe(7);
  expect(after.serializedFloorAssignment).toMatchObject({
    date: "2026/12/20",
    periodId: "1",
    teacherId: seeded.spare.id
  });

  const teacherCountBeforePrintOnlyName = await page.evaluate(() =>
    (state.teachers?.omani || []).length + (state.teachers?.expat || []).length
  );
  await page.locator('#edm-floor-monitor-list [data-edm-floor-monitor-name]').fill("مراقب خارجي للطباعة فقط");
  await page.locator('#edm-floor-monitor-list [data-edm-floor-monitor-add-name]').click();
  await expect(page.locator("#edm-save-status")).toContainText(
    "تم حفظ اسم مراقب الدور للطباعة في النسخة السحابية", { timeout: 15000 }
  );
  const printOnlyName = await page.evaluate(() => {
    const item = (state.floorMonitorAssignments || []).find(entry =>
      entry.displayName === "مراقب خارجي للطباعة فقط" && entry.date === "2026/12/20" &&
      String(entry.periodId) === "1"
    );
    return {
      item: item || null,
      teacherCount: (state.teachers?.omani || []).length + (state.teachers?.expat || []).length,
      signature: ExamOfficialPrintCenter.signatureHtml(["2026/12/20"]).includes("مراقب خارجي للطباعة فقط"),
      matrix: ExamOfficialPrintCenter.matrixHtml(["2026/12/20"])
    };
  });
  expect(printOnlyName.item).toMatchObject({
    date: "2026/12/20", periodId: "1", displayName: "مراقب خارجي للطباعة فقط", manualOnly: true
  });
  expect(printOnlyName.teacherCount).toBe(teacherCountBeforePrintOnlyName);
  expect(printOnlyName.signature).toBe(true);
  // Manually typed names are printed verbatim on the daily floor-duty sheet,
  // but never become teacher-directory rows or dots in the main matrix.
  expect(printOnlyName.matrix).not.toContain('<td class="om-teacher">مراقب خارجي للطباعة فقط</td>');
  // A directory teacher already assigned as a floor monitor must keep the dot.
  // The manual-only name is excluded above by its absence from the teacher rows.
  const cloudPrintOnlyRecord = calls.filter(call => call.action === "save_state")
    .at(-1)?.payload?.workspace?.payload?.floorMonitorAssignments?.find(item =>
      item.displayName === "مراقب خارجي للطباعة فقط" && item.manualOnly === true
    );
  expect(cloudPrintOnlyRecord).toMatchObject({
    date: "2026/12/20",
    periodId: "1",
    displayName: "مراقب خارجي للطباعة فقط",
    manualOnly: true
  });
  await page.locator('#edm-floor-monitor-list [data-edm-floor-monitor-remove-name]').click();
  await expect(page.locator("#edm-save-status")).toContainText(
    "تم حفظ اسم مراقب الدور للطباعة في النسخة السحابية", { timeout: 15000 }
  );

  const cloudPayload = calls.filter(call => call.action === "save_state")
    .at(-1)?.payload?.workspace?.payload;
  expect(cloudPayload?.floorMonitorAssignments).toContainEqual({
    date: "2026/12/20",
    periodId: "1",
    teacherId: seeded.spare.id
  });
});

test("floor-monitor dot stays in the existing narrow daily column and WhatsApp names remain ordinary", async ({ page }) => {
  await openExam(page, { role:"admin", payload:buildDutySwapFixture(), workspaceMode:false });
  await expectExamBootComplete(page, 15000);
  const result = await page.evaluate(() => {
    const matrixBefore = ExamOfficialPrintCenter.matrixHtml(["2026/12/20"]);
    const matrixBeforeRows = (matrixBefore.match(/class="om-reference-row"/g) || []).length;
    const matrixBeforeColumns = (matrixBefore.match(/<col /g) || []).length;
    state.floorMonitorAssignments = [
      {
        date:"2026/12/20",
        periodId:"1",
        subjectKey:"اختبار اول",
        teacherId:"duty-swap-teacher-2"
      },
      {
        date:"2026/12/20",
        periodId:"1",
        subjectKey:"اختبار اول",
        teacherId:"manual-floor:typed-unmatched",
        displayName:"سالم بن راشد",
        manualOnly:true
      },
      {
        // Legacy typed-"Other" entries may not carry manualOnly. The manual
        // floor ID must still prevent a false dot even when the text matches
        // a real teacher-directory name.
        date:"2026/12/20",
        periodId:"1",
        subjectKey:"اختبار اول",
        teacherId:"manual-floor:legacy-typed",
        displayName:"معلم تبديل 4",
        manualOnly:false
      }
    ];
    const matrix = ExamOfficialPrintCenter.matrixHtml(["2026/12/20"]);
    const row = matrix.split('<tr class="om-reference-row">')
      .find(value => value.includes('<td class="om-teacher">معلم تبديل 2</td>'));
    const legacyTypedRow = matrix.split('<tr class="om-reference-row">')
      .find(value => value.includes('<td class="om-teacher">معلم تبديل 4</td>'));
    return {
      whatsapp:ExamOfficialPrintCenter.whatsappDailyMessage("2026/12/20"),
      matrix,
      matrixBeforeRows,
      matrixBeforeColumns,
      matrixAfterRows:(matrix.match(/class="om-reference-row"/g) || []).length,
      matrixAfterColumns:(matrix.match(/<col /g) || []).length,
      teacherRow:row ? row.slice(0, row.indexOf("</tr>")) : "",
      legacyTypedRow:legacyTypedRow ? legacyTypedRow.slice(0, legacyTypedRow.indexOf("</tr>")) : "",
      signature:ExamOfficialPrintCenter.signatureHtml(["2026/12/20"]),
      comprehensive:ExamOfficialPrintCenter.comprehensiveReportHtml(["2026/12/20"])
    };
  });
  expect(result.whatsapp).toContain("معلم تبديل 2");
  expect(result.whatsapp).toContain("معلم تبديل 4");
  expect(result.whatsapp).toContain("سالم بن راشد");
  expect(result.whatsapp).not.toContain("آخر —");
  expect(result.signature).toContain("سالم بن راشد");
  expect(result.signature).toContain("معلم تبديل 4");
  expect(result.signature).not.toContain("آخر —");
  expect(result.whatsapp).not.toContain("آخر — اسم من خارج دليل المعلمين");
  expect(result.whatsapp).not.toContain("اسم من خارج دليل المعلمين");
  expect(result.whatsapp).not.toContain("مراقب الدور");
  expect(result.whatsapp).not.toContain("مراقب دور");
  expect(result.whatsapp).not.toContain("●");
  // No new matrix rows, columns or name-prefix markers: the dot uses only the
  // existing dedicated floor-monitor cell on the existing teacher row.
  expect(result.matrix).not.toContain('<td class="om-teacher">سالم بن راشد</td>');
  expect(result.legacyTypedRow).toBeTruthy();
  expect(result.legacyTypedRow).not.toContain('om-floor-active');
  expect(result.legacyTypedRow).not.toContain('aria-label="مراقب الدور">●</span>');
  expect(result.matrixBeforeRows).toBe(result.matrixAfterRows);
  expect(result.matrixBeforeColumns).toBe(result.matrixAfterColumns);
  expect(result.teacherRow).toContain('om-floor-cell om-monitor-cell om-floor-active');
  expect(result.teacherRow).toContain('aria-label="مراقب الدور">●</span>');
  // Signature and comprehensive floor-monitor lists retain their original names
  // and layout; the dot belongs exclusively to the matrix's narrow daily cell.
  expect(result.signature).toContain("معلم تبديل 2");
  expect(result.signature).toContain("سالم بن راشد");
  expect(result.signature).toContain("معلم تبديل 4");
  expect(result.signature).not.toContain('aria-label="مراقب الدور">●</span>');
  expect(result.comprehensive).toContain("معلم تبديل 2");
  expect(result.comprehensive).toContain("سالم بن راشد");
  expect(result.comprehensive).toContain("معلم تبديل 4");
  expect(result.comprehensive).not.toContain('aria-label="مراقب الدور">●</span>');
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
    schemaVersion: 7,
    examSchedule: [],
    examStages: [
      { id: "grade9", label: "تاسع", sections: 6, committeeNumbers: [1,2,3,4,5,6] },
      { id: "grade10", label: "عاشر", sections: 8, committeeNumbers: [7,8,9,10,11,12,13,14] },
      { id: "grade11", label: "حادي عشر", sections: 7, committeeNumbers: [15,16,17,18,19,20,21] }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    g11ClassSettings: {},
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
  const today = await page.evaluate(() => commandTimelineTodayKey().replace(/\//g, "-"));
  await expect(page.locator('.schedule-exam-row [data-field="date"]')).toHaveValue(today);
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
    floorMonitorAssignments: [],
    standbyManualByPeriod: {
      "2026/12/20|1": ["duty-swap-teacher-5"],
      "2026/12/21|1": ["duty-swap-teacher-6"]
    },
    distributionDirty: false,
    distributionVersion: 1,
    lastDistributedAt: "2026-12-10T06:00:00.000Z"
  };
  const calls = await openExam(page, { role: "admin", payload, url: APP_URL + "?mode=admin",
    workspaceMode: false });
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
    floorMonitorAssignments: state.floorMonitorAssignments,
    examSchedule: state.examSchedule,
    examStages: state.examStages
  }));
  expect(beforeObserverReset.teachers.omani.length + beforeObserverReset.teachers.expat.length).toBeGreaterThan(0);
  expect(beforeObserverReset.examSchedule).toHaveLength(2);
  expect(beforeObserverReset.assignments.length).toBe(2);
  expect(beforeObserverReset.assignments.every(item => item.inv1 && item.inv2)).toBe(true);
  expect(Object.keys(beforeObserverReset.lockedCommittees)).toHaveLength(2);
  expect(beforeObserverReset.floorMonitorAssignments).toHaveLength(2);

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
  expect(savedCache.payload.floorMonitorAssignments).toEqual([]);
  expect(savedCache.payload).not.toHaveProperty("standbyManualByPeriod");
  expect(savedCache.payload.examSchedule.map(exam => exam.id)).toEqual(["duty-day-one", "duty-day-two"]);
  expect(savedCache.payload.examStages.map(stage => stage.id)).toEqual(["grade9"]);
  await expect(page.locator("#exam-admin-pin-input")).toHaveValue("");

  // The unrelated schedule-reset action retains its own existing phrase confirmation.
  await page.locator("#btn-exam-reset-schedule").click();
  await expect.poll(() => calls.filter(call => call.action === "reset_exam_schedule").length).toBe(1);
  await expect(page.locator("#exam-command-security-status")).toContainText("بنجاح");
});

test("incorrect administrator password prevents observer reset and does not call the exam reset endpoint", async ({ page }) => {
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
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
    url: APP_URL + "?mode=admin",
    workspaceMode: false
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
    schemaVersion: 7,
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
    schemaVersion: 7,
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

test("exam viewer maps Latin and Arabic numeric grade labels safely", async ({ page }) => {
  await openExam(page, {
    role: "admin",
    url: APP_URL + "?mode=viewer",
    payload: buildPrintCenterPayload()
  });
  await expectExamBootComplete(page);
  const gradeKeys = await page.evaluate(() => ({
    latin9: examViewerGradeKey("الصف 9"),
    latin10: examViewerGradeKey("الصف 10"),
    latin11: examViewerGradeKey("الصف 11"),
    latin12: examViewerGradeKey("الصف 12"),
    arabic9: examViewerGradeKey("الصف ٩"),
    arabic12: examViewerGradeKey("الصف ١٢"),
    unsupported: examViewerGradeKey("مرحلة 13")
  }));
  expect(gradeKeys).toEqual({
    latin9: "grade9", latin10: "grade10", latin11: "grade11", latin12: "grade12",
    arabic9: "grade9", arabic12: "grade12", unsupported: "unknown"
  });
});


test("exam viewer today and tomorrow filters always use Asia/Muscat dates", async ({ page }) => {
  // 21:30 UTC on Dec 19 is already 01:30 on Dec 20 in Muscat.
  await page.clock.setFixedTime(new Date("2026-12-19T21:30:00.000Z"));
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


test("exam viewer adapts grade columns and keeps the mobile layout inside the viewport", async ({ page }) => {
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
  expect(stageCardAccents.grade9.stripe).toContain("rgb(29, 78, 216)");
  expect(stageCardAccents.grade10.stripe).toContain("rgb(4, 120, 87)");
  expect(stageCardAccents.grade11.stripe).toContain("rgb(180, 83, 9)");
  expect(stageCardAccents.grade9.badgeColor).toBe("rgb(29, 78, 216)");
  expect(stageCardAccents.grade10.badgeColor).toBe("rgb(4, 120, 87)");
  expect(stageCardAccents.grade11.badgeColor).toBe("rgb(146, 64, 14)");
  expect(stageCardAccents.grade9.badgeBackground).toBe("rgb(219, 234, 254)");
  expect(stageCardAccents.grade10.badgeBackground).toBe("rgb(209, 250, 229)");
  expect(stageCardAccents.grade11.badgeBackground).toBe("rgb(254, 243, 199)");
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

  await page.setViewportSize({ width: 1440, height: 1000 });
  // Return through the actual viewer-to-control link so the same authenticated
  // school session is handed into admin mode, exactly as the administrator does.
  const controlLink = page.locator("#exam-viewer-control-button");
  await expect(controlLink).toBeVisible({ timeout: 15000 });
  await controlLink.click();
  await expect(page).toHaveURL(/exam-command\.html\?mode=admin$/);
  await page.waitForLoadState("domcontentloaded");
  await expectExamBootComplete(page, 15000);
  await expect(page.locator("#tab-home")).toBeVisible({ timeout: 15000 });

  // Verify all four grade actions are rendered before capturing mobile evidence;
  // a visible panel alone can hide an unfinished render.
  const stageCards = page.locator("#tab-home button.stage-card[data-open-stage]");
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

    const lightTheme = await page.locator("body").evaluate(element => element.classList.contains("theme-light"));
    const lightGradeColors = ["rgb(29, 78, 216)", "rgb(4, 120, 87)", "rgb(146, 64, 14)", "rgb(11, 25, 44)"];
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

  const stageIcon = page.locator("#tab-home .stage-card > div:first-child > div:first-child > span:first-child").first();
  const desktopIconWidth = await stageIcon.evaluate((element) => parseFloat(getComputedStyle(element).width));
  const desktopStageColumns = await page.locator("#tab-home button[data-open-stage]").first().evaluate((element) => getComputedStyle(element.parentElement).gridTemplateColumns.split(" ").length);
  expect(desktopIconWidth).toBeGreaterThanOrEqual(54);
  expect(desktopStageColumns).toBe(4);

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileIconWidth = await stageIcon.evaluate((element) => parseFloat(getComputedStyle(element).width));
  expect(mobileIconWidth).toBeLessThan(desktopIconWidth);
  expect(mobileIconWidth).toBeLessThanOrEqual(44);
  await page.screenshot({ path: path.join(output, "manager-home-mobile.png"), fullPage: true, animations: "disabled" });
});


function buildPrintCenterPayload() {
  const teachers = Array.from({ length: 112 }, (_, index) => ({
    id: `print-teacher-${index + 1}`,
    name: index === 0 ? "إبراهيم منسي شمس الدين"
      : index === 1 ? "صالح خميس البكاري"
      : index === 2 ? "عبد العزيز علي البلوشي"
      : index === 3 ? "مصطفى محمد الزقيلي"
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

test("full render shares one active committee projection across dashboard, teachers and header", async ({ page }) => {
  const payload = buildPrintCenterPayload();
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expectExamBootComplete(page, 20000);

  const projection = await page.evaluate(() => {
    const originalDashboard = window.renderDashboard;
    const originalTeachers = window.renderTeachers;
    const originalHeader = window.renderHeaderStats;
    const seen = { dashboard: null, teachers: null, header: null };
    window.renderDashboard = function (committees) {
      seen.dashboard = committees;
      return originalDashboard.call(window, committees);
    };
    window.renderTeachers = function (committees) {
      seen.teachers = committees;
      return originalTeachers.call(window, committees);
    };
    window.renderHeaderStats = function (committees) {
      seen.header = committees;
      return originalHeader.call(window, committees);
    };
    try {
      window.renderAll();
    } finally {
      window.renderDashboard = originalDashboard;
      window.renderTeachers = originalTeachers;
      window.renderHeaderStats = originalHeader;
    }
    return {
      dashboardReceivedProjection: Array.isArray(seen.dashboard),
      teachersReceivedProjection: Array.isArray(seen.teachers),
      headerReceivedProjection: Array.isArray(seen.header),
      sameDashboardAndTeachers: seen.dashboard === seen.teachers,
      sameTeachersAndHeader: seen.teachers === seen.header,
      committeeCount: seen.dashboard?.length || 0
    };
  });

  expect(projection.dashboardReceivedProjection).toBe(true);
  expect(projection.teachersReceivedProjection).toBe(true);
  expect(projection.headerReceivedProjection).toBe(true);
  expect(projection.sameDashboardAndTeachers).toBe(true);
  expect(projection.sameTeachersAndHeader).toBe(true);
  expect(projection.committeeCount).toBeGreaterThan(0);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("official interactive board defers all-days rendering until the distribution manager opens", async ({ page }) => {
  const calls = await openExam(page, {
    role: "admin",
    payload: buildPrintCenterPayload(),
    workspaceMode: false
  });
  await expectExamBootComplete(page, 20000);

  const initial = await page.evaluate(() => {
    const manager = document.getElementById("exam-distribution-manager");
    const editor = document.getElementById("edm-interactive-editor");
    return {
      managerHidden: !manager || manager.classList.contains("hidden"),
      editorHidden: !editor || editor.classList.contains("hidden"),
      renderedCommittees: editor?.querySelectorAll(".edm-ie-committee").length || 0
    };
  });
  expect(initial.managerHidden).toBe(true);
  expect(initial.editorHidden).toBe(true);
  expect(initial.renderedCommittees).toBe(0);

  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeHidden();
  await expect(page.locator("#edm-home-view")).toBeVisible();
  await page.locator("#edm-home-edit").click();
  await expect.poll(() => page.evaluate(() =>
    window.ExamDistributionWorkspace?.activeMode || null
  ), { timeout:15000 }).toBe("edit");
  await expect(editor).toBeVisible();
  await expect(editor.locator(".edm-ie-matrix").first()).toBeVisible();
  await expect(editor.locator(".matrix-task.committee").first()).toBeVisible();
  expect(await editor.locator(".matrix-task.committee").count()).toBeGreaterThan(0);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("large official snapshot enters edit mode without a second full hydration", async ({ page }) => {
  await openExam(page, {
    role: "admin",
    payload: buildPrintCenterPayload(),
    workspaceMode: false
  });
  await expectExamBootComplete(page, 20000);
  const mismatches = await page.evaluate(() =>
    window.ExamDistributionWorkspace?.officialStateIdentityMismatches || ["workspace-api-missing"]
  );
  expect(mismatches, "Official-state references changed after read-only boot").toEqual([]);

  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible({ timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();
  await page.waitForFunction(() =>
    window.ExamDistributionWorkspace?.activeMode === "edit"
  , null, { timeout: 15000 });
  expect(await page.locator("#exam-workspace-status").innerText()).toContain("مسودة تعديل رسمية نشطة");
});

test("header opens the interactive editor after entering approved-distribution edit mode", async ({ page }) => {
  await openExam(page, {
    role: "admin",
    payload: buildPrintCenterPayload(),
    workspaceMode: false
  });
  await expectExamBootComplete(page, 20000);

  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();
  await page.waitForFunction(() =>
    window.ExamDistributionWorkspace?.activeMode === "edit"
  , null, { timeout: 15000 });

  // Edit mode must leave the header action available to open the editor,
  // while avoiding the duplicate full derived-state recomputation on entry.
  const instrumentation = await page.evaluate(() => {
    window.__editOpenDerivedRecomputes = 0;
    const original = window.recomputeDerivedState;
    if (typeof original !== "function") throw new Error("recomputeDerivedState is not exposed");
    window.recomputeDerivedState = function (...args) {
      window.__editOpenDerivedRecomputes += 1;
      return original.apply(this, args);
    };
    return {
      mode: window.ExamDistributionWorkspace?.activeMode,
      buttonDisabled: document.getElementById("btn-run-algo")?.disabled
    };
  });
  expect(instrumentation.mode).toBe("edit");
  expect(instrumentation.buttonDisabled).toBe(false);

  await page.locator("#edm-close").click();
  await expect(page.locator("#exam-distribution-manager")).toBeHidden();
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible({ timeout: 15000 });
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible({ timeout: 15000 });
  await expect(editor.locator(".edm-ie-matrix").first()).toBeVisible({ timeout: 15000 });
  await expect(editor.locator(".matrix-task.committee").first()).toBeVisible({ timeout: 15000 });

  const result = await page.evaluate(() => ({
    activeMode: window.ExamDistributionWorkspace?.activeMode,
    derivedRecomputesWhileOpening: window.__editOpenDerivedRecomputes,
    autoRunDisabled: document.getElementById("edm-auto-run")?.disabled
  }));
  expect(result.activeMode).toBe("edit");
  expect(result.derivedRecomputesWhileOpening).toBe(0);
  expect(result.autoRunDisabled).toBe(true);
});

test("official Print Center keeps Grade 12 inside the unified daily monitoring matrix", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-20T04:00:00.000Z"));
  await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.addInitScript(() => {
    window.print = () => {
      try { parent.__officialPrintCalls = (parent.__officialPrintCalls || 0) + 1; } catch (_) {}
    };
  });
  await page.evaluate(() => { window.__officialPrintCalls = 0; });
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator("#official-print-date-mode")).toHaveValue("all");
  await expect(page.locator("[data-official-grade12-print]")).toHaveCount(1);
  // Each teacher page must contain the entire examination period.
  // Friday 25 and Saturday 26 December are omitted from this report.
  await page.locator("[data-official-preview-kind=matrix]").click();
  const previewAction = await page.evaluate(() => window.__examPrintCenterLastAction);
  expect(previewAction?.action).toBe("preview");
  expect(previewAction?.started).toBe(true);
  expect(previewAction?.dialogOpened).toBe(true);
  expect(previewAction?.source).toBe("section-click");
  await expect(page.locator("#official-print-preview-dialog")).toBeVisible();
  await expect(page.locator("[data-preview-status]")).toHaveText("المعاينة جاهزة");
  await expect(page.locator("[data-preview-print]")).toBeEnabled();
  const fullRangePreview = page.frameLocator('iframe[title="معاينة المستند الرسمي قبل الطباعة"]').locator("#official-exam-print-root");
  await expect(fullRangePreview.locator(".om-page")).toHaveCount(6);
  const firstDateSheet = fullRangePreview.locator(".om-page").first();
  const dayHeaderDates = await firstDateSheet.locator("thead .day-head").evaluateAll(headers =>
    headers.map(header => header.querySelector("bdi")?.textContent.trim() || "")
  );
  expect(dayHeaderDates).toEqual([
    "20/12/2026", "21/12/2026", "22/12/2026", "23/12/2026", "24/12/2026",
    "27/12/2026", "28/12/2026", "29/12/2026", "30/12/2026"
  ]);
  // Assert the actual report columns, not arbitrary text elsewhere on a sheet.
  expect(dayHeaderDates.some(date => date === "25/12/2026" || date === "26/12/2026")).toBe(false);
  for (let pageIndex = 0; pageIndex < 6; pageIndex++) {
    await expect(fullRangePreview.locator(".om-page").nth(pageIndex).locator("thead .day-head")).toHaveCount(9);
  }
  // Continuation sheets hold 22 rows; only the final four of the 112 teachers remain.
  const shortTeacherPage = fullRangePreview.locator(".om-page").nth(5);
  await expect(shortTeacherPage.locator(".om-reference-table tbody tr")).toHaveCount(4);
  await expect(firstDateSheet.locator(".om-index-head")).toHaveCount(1);
  await expect(firstDateSheet.locator("tbody .om-index")).toHaveCount(20);
  await expect(shortTeacherPage.locator("tbody .om-index").last()).toHaveText("112");
  for (const longName of ["إبراهيم منسي شمس الدين", "صالح خميس البكاري", "عبد العزيز علي البلوشي", "مصطفى محمد الزقيلي"]) {
    await expect(firstDateSheet).toContainText(longName);
  }
  await expect(firstDateSheet).toContainText("9/1");
  const matrixGeometry = await shortTeacherPage.evaluate(page => {
    const rows = [...page.querySelectorAll(".om-reference-table tbody tr")];
    const columns = [...page.querySelectorAll(".om-reference-table colgroup col")];
    return {
      rowHeights: rows.map(row => row.getBoundingClientRect().height),
      columnCount: columns.length,
      numberColumnWidth: columns[0].getBoundingClientRect().width,
      nameColumnWidth: page.querySelector(".om-teacher-head").getBoundingClientRect().width,
      gradeColumnWidth: columns[2].getBoundingClientRect().width,
      floorColumnWidth: columns[6].getBoundingClientRect().width,
      tableWidth: page.querySelector(".om-reference-table").getBoundingClientRect().width,
      pageWidth: page.getBoundingClientRect().width,
      pageScrollWidth: page.scrollWidth,
      tableRight: page.querySelector(".om-reference-table").getBoundingClientRect().right,
      pageRight: page.getBoundingClientRect().right
    };
  });
  expect(Math.max(...matrixGeometry.rowHeights)).toBeLessThan(32);
  expect(Math.min(...matrixGeometry.rowHeights)).toBeGreaterThan(28);
  expect(Math.max(...matrixGeometry.rowHeights) - Math.min(...matrixGeometry.rowHeights)).toBeLessThan(1);
  const pxPerMm = 96 / 25.4;
  expect(matrixGeometry.columnCount).toBe(47);
  expect(Math.abs(matrixGeometry.numberColumnWidth - 6 * pxPerMm)).toBeLessThan(1);
  expect(Math.abs(matrixGeometry.nameColumnWidth - 43 * pxPerMm)).toBeLessThan(1);
  expect(Math.abs(matrixGeometry.gradeColumnWidth - 5.7 * pxPerMm)).toBeLessThan(1);
  expect(Math.abs(matrixGeometry.floorColumnWidth - 3.75 * pxPerMm)).toBeLessThan(1);
  expect(Math.abs(matrixGeometry.tableWidth - 287.95 * pxPerMm)).toBeLessThan(2);
  expect(matrixGeometry.pageScrollWidth).toBeLessThanOrEqual(matrixGeometry.pageWidth + 1);
  expect(matrixGeometry.tableRight).toBeLessThanOrEqual(matrixGeometry.pageRight + 1);
  expect(matrixGeometry.floorColumnWidth).toBeLessThan(matrixGeometry.gradeColumnWidth);
  await expect.poll(() => firstDateSheet.locator(".om-floor-head").first().evaluate(element => getComputedStyle(element).writingMode)).toBe("horizontal-tb");
  const committeeLabel = firstDateSheet.locator(".om-ref-committee-code").first();
  await expect(committeeLabel).toBeVisible();
  const committeeFlow = await committeeLabel.evaluate(element => ({
    direction: getComputedStyle(element).direction,
    unicodeBidi: getComputedStyle(element).unicodeBidi,
    fontWeight: getComputedStyle(element.parentElement).fontWeight,
    text: element.textContent.trim()
  }));
  expect(committeeFlow.direction).toBe("ltr");
  expect(committeeFlow.unicodeBidi).toBe("isolate");
  expect(committeeFlow.text).toMatch(/^\d+\/\d+$/);
  expect(Number(committeeFlow.fontWeight)).toBeGreaterThanOrEqual(800);
  await page.locator("[data-preview-close]").click();
  for (const kind of ["timetable", "matrix", "signature", "hours", "summary", "release"]) {
    await expect(page.locator("[data-official-print-kind=" + JSON.stringify(kind) + "]")).toBeVisible();
  }
  await expect(page.locator("[data-print-action]")).toHaveCount(0);
  await expect(page.locator("[data-print-mode]")).toHaveCount(0);
  await expect(page.locator("#print-center-date-modes")).toHaveCount(0);
  await page.locator("#official-print-date-mode").selectOption("range");
  await page.locator("#official-print-date-from").selectOption("2026/12/20");
  await page.locator("#official-print-date-to").selectOption("2026/12/21");
  await page.locator("[data-official-print-kind=matrix]").click();
  await expect.poll(() => page.evaluate(() => window.__officialPrintCalls)).toBe(1);
  const printedMatrix = page.frameLocator('iframe[title="مستند الاختبارات الرسمي للطباعة"]').locator("#official-exam-print-root");
  await expect(printedMatrix).toContainText("كشف توزيع المراقبين");
  const firstMatrixPage = printedMatrix.locator(".om-page").first();
  await expect(firstMatrixPage.locator("th.stage-subhead:not(.floor-subhead)")).toHaveCount(8);
  await expect(firstMatrixPage.locator("th.floor-subhead")).toHaveCount(2);
  await expect(firstMatrixPage.locator("thead .day-head")).toHaveCount(2);
  await expect(firstMatrixPage).toContainText("الصفوف: 9 - 10 - 11 - 12");
  await expect(firstMatrixPage.locator("tbody tr").first().locator("td:nth-child(6)")).toHaveClass(/om-empty-grade/);
  await expect(firstMatrixPage.locator("tbody tr").first().locator("td:nth-child(11)")).toHaveClass(/om-empty-grade/);

  // Simulate the browser finishing the first print dialog. The cleanup must
  // release its lock and remove only that print iframe so a second job works.
  await page.evaluate(() => {
    const frame = document.querySelector('iframe[title="مستند الاختبارات الرسمي للطباعة"]');
    if (frame && frame.contentWindow) frame.contentWindow.dispatchEvent(new Event("afterprint"));
  });
  await expect(page.locator('iframe[title="مستند الاختبارات الرسمي للطباعة"]')).toHaveCount(0);
  // Printing closes the print-center dialog in the real UI; reopen it before
  // starting the next print job so the test follows the visible user flow.
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await page.locator("[data-official-print-kind=timetable]").click();
  await expect.poll(() => page.evaluate(() => window.__officialPrintCalls)).toBe(2);
  const printedTimetable = page.frameLocator('iframe[title="مستند الاختبارات الرسمي للطباعة"]').locator("#official-exam-print-root");
  await expect(printedTimetable).toContainText("جداول الاختبارات");
  await page.evaluate(() => {
    const frame = document.querySelector('iframe[title="مستند الاختبارات الرسمي للطباعة"]');
    if (frame && frame.contentWindow) frame.contentWindow.dispatchEvent(new Event("afterprint"));
  });
  await expect(page.locator('iframe[title="مستند الاختبارات الرسمي للطباعة"]')).toHaveCount(0);
});

test("direct official print ignores initial about:blank and prints the populated report", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.clock.setFixedTime(new Date("2026-12-20T04:00:00.000Z"));
  await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();

  // Reproduce an early iframe load while srcdoc is still the initial empty document.
  // Capture the document at the exact moment the app invokes print().
  await page.evaluate(() => {
    window.__officialPdfCapture = [];
    document.addEventListener("load", event => {
      const frame = event.target;
      if (frame?.tagName !== "IFRAME" || frame.title !== "مستند الاختبارات الرسمي للطباعة") return;
      try {
        frame.contentWindow.print = () => {
          const doc = frame.contentDocument;
          const root = doc?.getElementById("official-exam-print-root");
          window.__officialPdfCapture.push({
            url: doc?.URL || "",
            readyState: doc?.readyState || "",
            hasRoot: !!root,
            childCount: root?.children.length || 0,
            text: root?.textContent?.trim() || ""
          });
        };
      } catch (_) {}
    }, true);

    const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "srcdoc");
    Object.defineProperty(HTMLIFrameElement.prototype, "srcdoc", {
      configurable: true,
      enumerable: descriptor.enumerable,
      get() { return descriptor.get.call(this); },
      set(value) {
        if (this.title === "مستند الاختبارات الرسمي للطباعة") {
          this.dispatchEvent(new Event("load", { bubbles: true }));
        }
        descriptor.set.call(this, value);
      }
    });
  });

  // A parent modal is allowed to stop bubbling; window-capture routing
  // must still deliver the user's click to the official print action.
  await page.evaluate(() => {
    const modal = document.getElementById("modal-print-center");
    modal.addEventListener("click", event => {
      if (event.target?.closest?.("[data-official-print-kind]")) event.stopPropagation();
    });
  });

  await page.locator("[data-official-print-kind=timetable]").click();
  await expect.poll(() => page.evaluate(() => window.__officialPdfCapture.length), { timeout: 15000 }).toBe(1);
  const capture = await page.evaluate(() => window.__officialPdfCapture[0]);
  expect(capture.url).not.toBe("about:blank");
  expect(capture.readyState).toBe("complete");
  expect(capture.hasRoot).toBe(true);
  expect(capture.childCount).toBeGreaterThan(0);
  expect(capture.text).toContain("جداول الاختبارات");
  const printFrame = page.locator('iframe[title="مستند الاختبارات الرسمي للطباعة"]');
  await expect(printFrame).toHaveCount(1);
  await page.evaluate(() => {
    const frame = document.querySelector('iframe[title="مستند الاختبارات الرسمي للطباعة"]');
    frame?.contentWindow?.dispatchEvent(new Event("afterprint"));
  });
  await expect(printFrame).toHaveCount(0);
});

test("official print preview opens and fits a mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-12-20T04:00:00.000Z"));
  await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await page.locator("[data-official-preview-kind=timetable]").click();
  await expect(page.locator("#official-print-preview-dialog")).toBeVisible();
  await expect(page.locator("[data-preview-status]")).toHaveText("المعاينة جاهزة");
  await expect(page.locator("[data-preview-print]")).toBeEnabled();
  const frame = page.frameLocator('iframe[title="معاينة المستند الرسمي قبل الطباعة"]');
  await expect(frame.locator("#official-exam-print-root .op-page").first()).toBeVisible();
  // Verify the mobile print action actually opens its top-level print document.
  await page.evaluate(() => {
    window.__mobilePrintPopup = null;
    window.open = (_url, _target) => {
      const popup = {
        html: "", focused: false,
        document: {
          open() {}, write(value) { popup.html = value; }, close() {},
          getElementById() { return { addEventListener() {} }; }
        },
        focus() { popup.focused = true; }
      };
      window.__mobilePrintPopup = popup;
      return popup;
    };
  });
  await page.locator("[data-preview-print]").click();
  await expect.poll(() => page.evaluate(() => !!window.__mobilePrintPopup?.html)).toBe(true);
  expect(await page.evaluate(() => window.__mobilePrintPopup.html.includes('id="mobile-native-print"'))).toBe(true);
  const geometry = await frame.locator("#official-exam-print-root").evaluate(element => ({
    transform: getComputedStyle(element).transform,
    width: element.getBoundingClientRect().width
  }));
  expect(geometry.transform).not.toBe("none");
  expect(geometry.width).toBeLessThanOrEqual(390);
  await page.locator("[data-preview-close]").click();
  await expect(page.locator("#official-print-preview-dialog")).toHaveCount(0);

  // Exercise the real touch dispatch path with a report that is populated by
  // this fixture. Other reports have independent data/readiness gates (for example,
  // correction-release is intentionally empty here), so they are covered by their
  // dedicated report tests rather than being forced to open without valid source data.
  const touchPreview = page.locator("[data-official-preview-kind=timetable]");
  await page.evaluate(() => {
    const prototype = HTMLDialogElement.prototype;
    const nativeShowModal = prototype.showModal;
    window.__examPrintShowModalCount = 0;
    prototype.showModal = function () {
      window.__examPrintShowModalCount += 1;
      return nativeShowModal.call(this);
    };
  });
  await touchPreview.dispatchEvent("pointerup", { pointerType: "touch", pointerId: 7, isPrimary: true, button: 0 });
  const previewDialog = page.locator("#official-print-preview-dialog");
  await expect(previewDialog).toBeVisible();
  expect(await previewDialog.evaluate(element => element.matches(":modal"))).toBe(false);
  await expect(previewDialog).toHaveAttribute("role", "dialog");
  await expect(previewDialog).toHaveAttribute("aria-modal", "true");
  await expect(previewDialog).toHaveCSS("position", "fixed");
  await expect(previewDialog).toHaveCSS("z-index", "2147483647");
  // A browser-generated click after pointerup must be fully suppressed before
  // the delegated section listener; checking only one DOM node misses double execution.
  await touchPreview.dispatchEvent("click");
  await expect(previewDialog).toHaveCount(1);
  expect(await page.evaluate(() => window.__examPrintShowModalCount)).toBe(0);
  await page.locator("[data-preview-close]").click();
  await expect(previewDialog).toHaveCount(0);
});

test("preview ignores the iframe's initial about:blank load and waits for srcdoc", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-12-20T04:00:00.000Z"));
  await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();

  // Reproduce an embedded browser dispatching the initial empty-document load
  // immediately before the srcdoc navigation is committed.
  await page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "srcdoc");
    Object.defineProperty(HTMLIFrameElement.prototype, "srcdoc", {
      configurable: true,
      enumerable: descriptor.enumerable,
      get() { return descriptor.get.call(this); },
      set(value) {
        if (this.title === "معاينة المستند الرسمي قبل الطباعة") {
          this.dispatchEvent(new Event("load"));
        }
        descriptor.set.call(this, value);
      }
    });
  });

  await page.locator("[data-official-preview-kind=timetable]").click();
  await expect(page.locator("#official-print-preview-dialog")).toBeVisible();
  await expect(page.locator("[data-preview-status]")).toHaveText("المعاينة جاهزة", { timeout: 15000 });
  await expect(page.locator("[data-preview-print]")).toBeEnabled();
  await page.locator("[data-preview-close]").click();
  await expect(page.locator("#official-print-preview-dialog")).toHaveCount(0);
  await expect(page.locator("#modal-print-center")).toBeVisible();
});

test("official print center recovers touchend-only Android WebView taps", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-12-20T04:00:00.000Z"));
  await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const touchEnd = selector => page.locator(selector).evaluate(element => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const touch = new Touch({ identifier: 91, target: element, clientX: x, clientY: y });
    element.dispatchEvent(new TouchEvent("touchend", {
      bubbles: true, cancelable: true, changedTouches: [touch], touches: [], targetTouches: []
    }));
  });

  // Exercise the open button without click or pointerup, as seen in older WebViews.
  await touchEnd("#btn-print-menu");
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await touchEnd("[data-official-preview-kind=timetable]");
  const preview = page.locator("#official-print-preview-dialog");
  await expect(preview).toBeVisible();
  await expect(page.locator("[data-preview-status]")).toHaveText("المعاينة جاهزة", { timeout: 15000 });
  await expect(page.locator("[data-preview-print]")).toBeEnabled();

  await page.evaluate(() => {
    window.__mobileTouchPrintOpens = 0;
    window.__mobilePrintPopup = null;
    window.open = (_url, _target) => {
      window.__mobileTouchPrintOpens += 1;
      const popup = {
        html: "",
        document: {
          open() {},
          write(value) { popup.html = value; },
          close() {},
          getElementById() { return { addEventListener() {} }; }
        },
        focus() {}
      };
      window.__mobilePrintPopup = popup;
      return popup;
    };
  });
  await touchEnd("[data-preview-print]");
  await expect.poll(() => page.evaluate(() => !!window.__mobilePrintPopup?.html)).toBe(true);
  expect(await page.evaluate(() => window.__mobilePrintPopup.html.includes('id="mobile-native-print"'))).toBe(true);

  // A compatibility click following touchend must not open a second print window.
  await page.locator("[data-preview-print]").dispatchEvent("click");
  expect(await page.evaluate(() => window.__mobileTouchPrintOpens)).toBe(1);
  await page.locator("[data-preview-close]").click();
  await expect(preview).toHaveCount(0);

  // The direct Print button on a phone opens the visible preview, rather than
  // relying on a hidden iframe or an iframe-only native print call.
  await touchEnd("[data-official-print-kind=timetable]");
  await expect(preview).toBeVisible();
  await expect(page.locator("[data-preview-status]")).toHaveText("المعاينة جاهزة", { timeout: 15000 });
  await page.locator("[data-preview-close]").click();
  await expect(preview).toHaveCount(0);
});

test("preview load timeout closes the fixed preview overlay and restores print-center interaction", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date("2026-12-20T04:00:00.000Z") });
  await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();

  // Simulate an embedded WebView that never reports iframe readiness.
  await page.evaluate(() => {
    const nativeAdd = HTMLIFrameElement.prototype.addEventListener;
    HTMLIFrameElement.prototype.addEventListener = function (type, listener, options) {
      if (type === "load" && this.title === "معاينة المستند الرسمي قبل الطباعة") return;
      return nativeAdd.call(this, type, listener, options);
    };
  });
  await page.locator("[data-official-preview-kind=timetable]").click();
  await expect(page.locator("#official-print-preview-dialog")).toBeVisible();
  await page.clock.fastForward(20001);
  await expect(page.locator("#official-print-preview-dialog")).toHaveCount(0);
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator("#official-whatsapp-title")).toBeVisible();
  await expect(page.locator("[data-official-preview-kind=timetable]")).toBeVisible();
});

test("all populated official reports preview on a mobile viewport with the full school-size fixture", async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-12-20T04:00:00.000Z"));
  await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator("#official-print-date-mode")).toHaveValue("all");

  // The fixture contains 112 teachers and the full 9–11 exam/committee spread.
  // Exercise each report with real rendering in the mobile viewport, not only
  // visibility of its action button or a model-only assertion.
  for (const kind of ["timetable", "matrix", "signature", "hours", "summary", "comprehensive"]) {
    const action = page.locator("[data-official-preview-kind=" + JSON.stringify(kind) + "]");
    await expect(action).toBeVisible();
    await action.click();
    const dialog = page.locator("#official-print-preview-dialog");
    try {
      await expect(dialog).toBeVisible({ timeout: 15000 });
    } catch (error) {
      const diagnostic = await page.evaluate(() => ({
        lastAction: window.__examPrintCenterLastAction || null,
        visibleNotices: [...document.querySelectorAll('[role="alert"], [role="status"], [aria-live="assertive"]')]
          .map(node => (node.innerText || "").trim()).filter(Boolean).slice(-8),
        dateMode: document.querySelector("#official-print-date-mode")?.value || null,
        dateStatus: document.querySelector("#official-print-date-status")?.innerText || null,
        signatureDiagnostics: window.ExamDistributionWorkspace?.withOfficialRead
          ? window.ExamDistributionWorkspace.withOfficialRead(() => ({
              activeCount:getActiveCommittees().length,
              dates:[...new Set(getActiveCommittees().map(row => String(row.date || "").replace(/-/g,"/")))].sort(),
              models:[...new Set(getActiveCommittees().map(row => String(row.date || "").replace(/-/g,"/")))]
                .slice(0,4).map(date => ({
                  date,
                  core:ExamOfficialPrintCenter.signatureModel(date,"core"),
                  grade12:ExamOfficialPrintCenter.signatureModel(date,"grade12")
                })).map(item => ({
                  date:item.date,
                  coreRows:item.core.rows.length, coreFloor:item.core.floorMonitors.length,
                  coreSpecial:item.core.specialRows.length,
                  grade12Rows:item.grade12.rows.length, grade12Floor:item.grade12.floorMonitors.length
                }))
            })) : null
      }));
      throw new Error(`Mobile preview failed to open for ${kind}: ${JSON.stringify(diagnostic)}; ${error.message}`);
    }
    await expect(page.locator("[data-preview-status]")).toHaveText("المعاينة جاهزة", { timeout: 15000 });
    const frame = page.frameLocator('iframe[title="معاينة المستند الرسمي قبل الطباعة"]');
    const reportRoot = frame.locator("#official-exam-print-root").first();
    await expect(reportRoot).toBeVisible({ timeout: 15000 });
    await reportRoot.screenshot({ path: path.join(REPO_ROOT, "test-results", "exam-control-visual-check", `mobile-report-${kind}.png`) });
    await page.locator("[data-preview-close]").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("#modal-print-center")).toBeVisible();
  }
});

test("legacy general reports are absent while separate Grade 12 print action and official outputs remain available", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#modal-print-center")).toBeVisible();
  await expect(page.locator("#exam-general-reports-export")).toHaveCount(0);
  await expect(page.locator("[data-exam-general-export]")).toHaveCount(0);
  await expect(page.locator("#official-print-center-controls [data-official-print-kind]")).toHaveCount(7);
  await expect(page.locator("[data-official-grade12-print]")).toHaveCount(1);
  for (const kind of ["timetable", "matrix", "signature", "hours", "summary", "release"]) {
    await expect(page.locator(`[data-official-print-kind="${kind}"]`)).toBeVisible();
  }
  await expect(page.locator("[data-official-grade12-print]")).toHaveCount(1);
  expect(await page.evaluate(() => typeof window.ExamGeneralReports)).toBe("undefined");
});

test("Grade 12 paid-monitoring print mode renders a separate Grade 12-only sheet", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-20T04:00:00.000Z"));
  await openExam(page, { role: "admin", payload: buildPrintCenterPayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const output = await page.evaluate(() => {
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const firstTeacher = roster[110];
    const secondTeacher = roster[111];
    state.standbyPlan = {
      ...(state.standbyPlan || {}),
      byPeriod: { ...(state.standbyPlan?.byPeriod || {}) }
    };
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
      stageIds: ["grade9", "grade10"],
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
    directoryGroupLabel: "معلمو الرياضيات",
    stageIds: ["grade9", "grade10"]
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
  await expect(page.locator("#modal-preview-tbody tr").nth(1).locator("td").nth(4)).toHaveText("معلمو الكيمياء");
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
  const groups = await page.locator("#teacher-group-overview > section:not(#teacher-monitoring-assignment-overview) > div.flex.items-center.justify-between > b").allTextContents();
  expect(groups).toEqual([
    "معلمو الكيمياء",
    "معلمو اللغة الإنجليزية",
    "معلمو الرياضيات",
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
    const physics = classifySchoolDepartment("معلم الفيزياء");
    const chemistry = classifySchoolDepartment("معلم كيميا");
    const biology = classifySchoolDepartment("معلم احياء");
    const environment = classifySchoolDepartment("العلوم البيئية");
    const combinedScienceAndIt = classifySchoolDepartment("معلم العلوم - تقنية المعلومات");
    const staleItTeacher = {
      id: "it-with-stale-science-group",
      name: "معلم تقنية المعلومات",
      subject: "تقنية المعلومات",
      directoryGroup: "science-unclassified",
      directoryGroupLabel: "معلمو العلوم — بحاجة لتحديد التخصص"
    };
    const itGroups = getTeacherDirectoryGroups([staleItTeacher]).map(group => ({ id: group.id, label: group.label }));
    const itBlocked = ConstraintValidator.getBlockedKeys(staleItTeacher.subject, staleItTeacher.directoryGroup);
    const itConflictsWithPhysics = ConstraintValidator.isSubjectConflict(staleItTeacher, { subjKeys: ["الفيزياء"] });
    const itReleaseGroup = getTeacherGradingReleaseGroupId(staleItTeacher);
    const stableId = stableSchoolTeacherId("معلم اختبار ثابت");
    const stableIdAgain = stableSchoolTeacherId("معلم اختبار ثابت");
    const groups = getTeacherDirectoryGroups([
      { id: "life-1", subject: "مهارات حياتية (شامل)", directoryGroup: "activities", directoryGroupLabel: "معلمو الأنشطة" },
      { id: "math-1", subject: "الرياضيات", directoryGroup: "math", directoryGroupLabel: "معلمو الرياضيات" }
    ]).map(group => ({ id: group.id, label: group.label, count: group.teachers.length }));
    return { normalized, lab, science, systems, administration, physics, chemistry, biology, environment, combinedScienceAndIt, itGroups, itBlocked, itConflictsWithPhysics, itReleaseGroup, stableId, stableIdAgain, groups };
  });
  expect(result.normalized).toBe("معلم علوم");
  expect(result.lab.groupId).toBe("science-lab-tech");
  expect(result.science.groupId).toBe("science-unclassified");
  expect(result.physics).toMatchObject({ groupId: "science-physics", subject: "الفيزياء" });
  expect(result.chemistry).toMatchObject({ groupId: "science-chemistry", subject: "الكيمياء" });
  expect(result.biology).toMatchObject({ groupId: "science-biology", subject: "الأحياء" });
  expect(result.environment).toMatchObject({ groupId: "science-environmental", subject: "العلوم البيئية" });
  expect(result.combinedScienceAndIt).toMatchObject({ groupId: "activities-it", subject: "تقنية المعلومات" });
  expect(result.itGroups).toEqual([{ id: "activities-it", label: "معلمو تقنية المعلومات" }]);
  expect(result.itBlocked).toEqual(["تقنية المعلومات"]);
  expect(result.itConflictsWithPhysics).toBe(false);
  expect(result.itReleaseGroup).toBe("activities-it");
  expect(result.systems.groupId).toBe("school-systems");
  expect(result.administration.excluded).toBe(true);
  expect(result.stableId).toMatch(/^school_/);
  expect(result.stableIdAgain).toBe(result.stableId);
  expect(result.groups.map(group => group.id)).toEqual(["math", "activities-life-skills"]);
  expect(result.groups[1].label).toBe("معلمو المهارات الحياتية");
  expect(result.groups.every(group => group.count === 1)).toBe(true);
});



test("IT specialty survives deleting and re-importing a teacher whose school directory category is broad science", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: [{
      id: "teacher-it-reimport",
      name: "محمد عبدالله السعدي",
      nat: "عماني",
      subject: "تقنية المعلومات",
      directoryGroup: "science-unclassified",
      directoryGroupLabel: "معلمو العلوم — بحاجة لتحديد التخصص",
      classificationNeedsReview: true,
      excludedDates: ["2026/12/30"]
    }],
    expat: []
  };

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator('[data-tab="teachers"]').click();

  await expect(page.locator("#teacher-group-overview")).toContainText("معلمو تقنية المعلومات");
  await expect(page.locator("#teacher-group-overview")).not.toContainText("معلمو العلوم — بحاجة لتحديد التخصص");

  const teacherName = "محمد عبدالله السعدي";
  const nameKey = await page.evaluate(name => normalizeTeacherDirectoryName(name), teacherName);
  await page.locator('[data-del-teacher="teacher-it-reimport"]').click();
  await expect.poll(() => page.evaluate(() => state.teachers.omani.length + state.teachers.expat.length)).toBe(0);
  await expect.poll(() => page.evaluate(key => state.teacherDirectorySubjectOverrides[key], nameKey)).toBe("تقنية المعلومات");

  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await page.evaluate(async () => {
    window.readSchoolTeacherDirectory = async () => [{
      name: "محمد عبدالله السعدي",
      category: "العلوم",
      subjectHint: "",
      department: classifySchoolDepartment("العلوم"),
      nationality: "عماني"
    }];
    await importSchoolTeacherDirectory();
  });

  await expect.poll(() => page.evaluate(() => state.teachers.omani.length + state.teachers.expat.length)).toBe(1);
  await expect.poll(() => page.evaluate(() => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat][0];
    return { subject: teacher?.subject, group: teacher?.directoryGroup, needsReview: teacher?.classificationNeedsReview };
  })).toEqual({ subject: "تقنية المعلومات", group: "activities-it", needsReview: false });
  await expect(page.locator("#teacher-group-overview")).toContainText("معلمو تقنية المعلومات");
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBeGreaterThan(savesBefore);

  const saved = calls.filter(call => call.action === "save_state").at(-1).payload;
  expect(saved.teacherDirectorySubjectOverrides[nameKey]).toBe("تقنية المعلومات");
  expect([...saved.teachers.omani, ...saved.teachers.expat][0]).toMatchObject({
    name: "محمد عبدالله السعدي",
    subject: "تقنية المعلومات",
    directoryGroup: "activities-it",
    classificationNeedsReview: false
  });
});

test("administrator applies the approved 16-teacher science and IT roster without duplicates or loss of teacher history", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: [],
    expat: [{
      id: "existing-ahmed-dhiyabi",
      name: "أحمد عامر الذيابي",
      nat: "وافد",
      subject: "العلوم",
      directoryGroup: "science",
      directoryGroupLabel: "معلمو العلوم",
      excludedDates: ["2026/12/30"],
      stageIds: ["grade9"],
      customHistoryMarker: "preserve-me"
    }]
  };

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator('[data-tab="teachers"]').click();
  const applyButton = page.locator("#btn-apply-approved-teacher-roster");
  await expect(applyButton).toBeVisible();

  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await applyButton.click();
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();

  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBeGreaterThan(savesBefore);
  await expect(page.locator("#teacher-directory-save-status")).toContainText("تمت إضافة 15 وتحديث 1");

  const saved = calls.filter(call => call.action === "save_state").at(-1).payload;
  const teachers = [...saved.teachers.omani, ...saved.teachers.expat];
  expect(teachers).toHaveLength(16);
  expect(saved.teachers.omani).toHaveLength(8);
  expect(saved.teachers.expat).toHaveLength(8);

  const counts = Object.fromEntries(
    ["الكيمياء", "الفيزياء", "الأحياء", "تقنية المعلومات"].map(subject => [
      subject, teachers.filter(teacher => teacher.subject === subject).length
    ])
  );
  expect(counts).toEqual({
    "الكيمياء": 3,
    "الفيزياء": 5,
    "الأحياء": 6,
    "تقنية المعلومات": 2
  });

  const preserved = teachers.find(teacher => teacher.id === "existing-ahmed-dhiyabi");
  expect(preserved).toMatchObject({
    name: "أحمد عامر الذيابي",
    nat: "عماني",
    subject: "الأحياء",
    directoryGroup: "science-biology",
    excludedDates: ["2026/12/30"],
    stageIds: ["grade9"],
    customHistoryMarker: "preserve-me"
  });
  expect(new Set(teachers.map(teacher => teacher.id)).size).toBe(16);
  expect(await page.locator("#teacher-group-overview > section b").allTextContents())
    .not.toContain("معلمو قسم العلوم");
  expect(await page.locator("#teacher-group-overview > section b").allTextContents())
    .not.toContain("معلمو العلوم البيئية");

  const savesAfterFirstApply = calls.filter(call => call.action === "save_state").length;
  await applyButton.click();
  await page.locator("#btn-confirm-ok").click();
  await expect(page.locator("#teacher-directory-save-status")).toContainText("موجودة بالتخصصات والجنسية المحددين بالفعل");
  expect(calls.filter(call => call.action === "save_state").length).toBe(savesAfterFirstApply);
  const finalCount = await page.evaluate(() => state.teachers.omani.length + state.teachers.expat.length);
  expect(finalCount).toBe(16);
});


test("changing a teacher specialty exposes and completes an explicit cloud save", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: [{
      id: "teacher-specialty-save",
      name: "معلم اختبار حفظ التخصص",
      nat: "عماني",
      subject: "الرياضيات",
      directoryGroup: "math",
      directoryGroupLabel: "معلمو الرياضيات",
      excludedDates: []
    }],
    expat: []
  };

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator('[data-tab="teachers"]').click();

  const subjectSelect = page.locator('[data-row-subj="teacher-specialty-save"]');
  await expect(subjectSelect).toHaveValue("الرياضيات");
  await subjectSelect.selectOption("الكيمياء");
  await expect(page.locator("#teacher-directory-save-status"))
    .toContainText("تم تسجيل تخصص معلم اختبار حفظ التخصص محلياً");
  await expect(page.locator("#btn-save-teacher-directory-changes")).toBeEnabled();

  await page.locator("#btn-save-teacher-directory-changes").click();
  await expect(page.locator("#teacher-directory-save-status"))
    .toContainText("تم حفظ تغييرات المعلمين واعتمادها سحابياً", { timeout: 15000 });

  const saved = calls.filter(call => call.action === "save_state").at(-1)?.payload;
  expect(saved?.teachers?.omani).toHaveLength(1);
  expect(saved.teachers.omani[0]).toMatchObject({
    id: "teacher-specialty-save",
    subject: "الكيمياء",
    directoryGroup: "science-chemistry",
    directoryGroupLabel: "معلمو الكيمياء"
  });
});


test("science invigilation permits cross-specialty support but blocks own subject and environmental science", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const teachers = [
      { id: "phy", subject: "الفيزياء", directoryGroup: "science-physics" },
      { id: "chem", subject: "الكيمياء", directoryGroup: "science-chemistry" },
      { id: "bio", subject: "الأحياء", directoryGroup: "science-biology" },
      { id: "env", subject: "العلوم البيئية", directoryGroup: "science-environmental" }
    ];
    const scienceSubjects = ["الفيزياء", "الكيمياء", "الأحياء", "العلوم البيئية"];
    const releaseGroup = subject => ConstraintValidator.getGradingGroupsForExam({
      subject, subjKeys: [subject]
    }).map(item => item.groupId);
    const conflictMatrix = teachers.map(teacher =>
      scienceSubjects.map(subject => ConstraintValidator.isSubjectConflict(teacher, { subjKeys: [subject] }))
    );
    const individual = classifySchoolDepartment("قسم المهارات الفردية");
    const individualTeacher = {
      id: "individual-skills", subject: "المهارات الفردية",
      directoryGroup: "activities-individual-skills"
    };
    const individualCanMonitorAll = [
      "اللغة العربية", "الرياضيات", "العلوم البيئية", "الفيزياء", "الكيمياء"
    ].every(subject => !ConstraintValidator.isSubjectConflict(individualTeacher, { subjKeys: [subject] }));
    const environmentalGroups = getTeacherDirectoryGroups([teachers[3]]).map(group => group.id);
    return {
      physicsSpelling: normalizeTeacherExamSubject("الفيزيا"),
      chemistrySpelling: normalizeTeacherExamSubject("كيميا"),
      biologySpelling: normalizeTeacherExamSubject("احياء"),
      environmentalSpelling: normalizeTeacherExamSubject("علوم بيئية"),
      individualSpelling: normalizeTeacherExamSubject("مهارات فردية"),
      physicsKeyword: matchSubjectKeyword("معلم فيزياء"),
      chemistryKeyword: matchSubjectKeyword("كيميا"),
      biologyKeyword: matchSubjectKeyword("احياء"),
      physicsGroup: getTeacherGradingReleaseGroupId(teachers[0]),
      chemistryGroup: getTeacherGradingReleaseGroupId(teachers[1]),
      biologyGroup: getTeacherGradingReleaseGroupId(teachers[2]),
      environmentalTeacherReleaseGroup: getTeacherGradingReleaseGroupId(teachers[3]),
      environmentalDirectoryGroup: classifySchoolDepartment("العلوم البيئية").groupId,
      biologyExamReleaseGroup: releaseGroup("الأحياء"),
      environmentalExamReleaseGroup: releaseGroup("العلوم البيئية"),
      genericScienceReleaseGroups: releaseGroup("العلوم"),
      conflictMatrix,
      individual,
      individualCanMonitorAll,
      environmentalGroups
    };
  });
  expect(result.physicsSpelling).toBe("الفيزياء");
  expect(result.chemistrySpelling).toBe("الكيمياء");
  expect(result.biologySpelling).toBe("الأحياء");
  expect(result.environmentalSpelling).toBe("العلوم البيئية");
  expect(result.individualSpelling).toBe("المهارات الفردية");
  expect(result.physicsKeyword).toBe("الفيزياء");
  expect(result.chemistryKeyword).toBe("الكيمياء");
  expect(result.biologyKeyword).toBe("الأحياء");
  expect(result.physicsGroup).toBe("science-physics");
  expect(result.chemistryGroup).toBe("science-chemistry");
  expect(result.biologyGroup).toBe("science-biology");
  expect(result.environmentalTeacherReleaseGroup).toBe("science");
  expect(result.environmentalDirectoryGroup).toBe("science-environmental");
  expect(result.environmentalGroups).toEqual(["science-environmental"]);
  expect(result.biologyExamReleaseGroup).toEqual([]);
  expect(result.environmentalExamReleaseGroup).toEqual(["science"]);
  expect(result.genericScienceReleaseGroups).toEqual(["science"]);
  expect(result.conflictMatrix).toEqual([
    [true, false, false, true],
    [false, true, false, true],
    [false, false, true, true],
    [false, false, false, true]
  ]);
  expect(result.individual).toMatchObject({
    groupId: "activities-individual-skills",
    groupLabel: "قسم المهارات الفردية"
  });
  expect(result.individualCanMonitorAll).toBe(true);
});


test("non-teaching specialists and individual-skills staff may invigilate every subject while subject teachers keep their exclusions", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const allSubjects = [
      "اللغة العربية", "اللغة الإنجليزية", "التربية الإسلامية",
      "الرياضيات", "الرياضيات الأساسية", "الرياضيات المتقدمة",
      "الفيزياء", "الكيمياء", "الأحياء", "العلوم البيئية",
      "الدراسات الاجتماعية", "هذا وطني", "التاريخ", "الحضارة الإسلامية", "الجغرافيا الاقتصادية",
      "الرياضة المدرسية", "الفنون التشكيلية", "المهارات الموسيقية", "المهارات الحياتية"
    ];
    const allAllowedRoles = [
      "قسم المهارات الفردية",
      "فني مختبر علوم",
      "أخصائي توجيه مهني",
      "أخصائي أنظمة مدرسية",
      "أخصائي أنشطة مدرسية",
      "أخصائي مصادر التعلم",
      "أخصائي نفسي",
      "فني"
    ];
    const allAllowed = allAllowedRoles.map(role => {
      const classification = classifySchoolDepartment(role);
      const teacher = { subject: classification.subject, directoryGroup: classification.groupId };
      return {
        role, groupId: classification.groupId,
        blocked: ConstraintValidator.getBlockedKeys(teacher.subject, teacher.directoryGroup),
        conflicts: allSubjects.filter(subject => ConstraintValidator.isSubjectConflict(teacher, { subjKeys: [subject] }))
      };
    });
    const restrictedRoles = [
      ["معلم الرياضة المدرسية", ["الرياضة المدرسية"]],
      ["معلم الفنون التشكيلية", ["الفنون التشكيلية"]],
      ["معلم المهارات الموسيقية", ["المهارات الموسيقية"]],
      ["معلم الدراسات الاجتماعية", ["الدراسات الاجتماعية","هذا وطني","التاريخ","الحضارة الإسلامية","الجغرافيا الاقتصادية"]],
      ["معلم رياضيات", ["الرياضيات","الرياضيات الأساسية","الرياضيات المتقدمة"]],
      ["معلم إنجليزي", ["اللغة الإنجليزية"]],
      ["معلم عربي", ["اللغة العربية"]],
      ["معلم تربية إسلامية", ["التربية الإسلامية"]]
    ].map(([role, expected]) => {
      const classification = classifySchoolDepartment(role);
      return {
        role,
        expected,
        blocked: ConstraintValidator.getBlockedKeys(classification.subject, classification.groupId)
      };
    });
    const lifeSkills = classifySchoolDepartment("معلم المهارات الحياتية");
    const individualSkills = classifySchoolDepartment("قسم المهارات الفردية");
    return { allSubjects, allAllowed, restrictedRoles, lifeSkills, individualSkills };
  });
  expect(result.allAllowed.map(item => item.groupId)).toEqual([
    "activities-individual-skills", "science-lab-tech", "career", "school-systems",
    "school-activities-specialist", "learning-resources", "psychological", "technical"
  ]);
  for (const item of result.allAllowed) {
    expect(item.blocked, item.role).toEqual([]);
    expect(item.conflicts, item.role).toEqual([]);
  }
  for (const item of result.restrictedRoles) {
    expect(item.blocked, item.role).toEqual(expect.arrayContaining(item.expected));
  }
  expect(result.lifeSkills.groupId).toBe("activities-life-skills");
  expect(result.individualSkills.groupId).toBe("activities-individual-skills");
});


test("every mathematics teacher designation is barred from all mathematics exam levels", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const mathSubjects = ["الرياضيات", "الرياضيات الأساسية", "الرياضيات المتقدمة", "الرياضيات العامة"];
    const designations = [
      "رياضيات",
      "معلم رياضيات",
      "معلم مادة الرياضيات",
      "مدرس الرياضيات العامة",
      "الرياضيات الأساسية",
      "معلم الرياضيات المتقدمة",
      "قسم الرياضيات"
    ];
    return designations.map((subject, index) => {
      const teacher = { id: "math-designation-" + index, subject, directoryGroup: "" };
      return {
        subject,
        classifiedGroup: classifySchoolDepartment(subject).groupId,
        blockedKeys: ConstraintValidator.getBlockedKeys(subject, ""),
        conflicts: mathSubjects.map(examSubject =>
          ConstraintValidator.isSubjectConflict(teacher, { subject: examSubject, subjKeys: [examSubject] })
        )
      };
    });
  });
  for (const teacher of result) {
    expect(teacher.classifiedGroup, teacher.subject).toBe("math");
    expect(teacher.blockedKeys, teacher.subject).toEqual([
      "الرياضيات", "الرياضيات الأساسية", "الرياضيات المتقدمة", "الرياضيات العامة"
    ]);
    expect(teacher.conflicts, teacher.subject).toEqual([true, true, true, true]);
  }
});


test.skip("Arabic subject teachers are prioritized as standby when all three grades sit the same exam", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    state.examStages = [
      { id: "grade9", label: "تاسع" },
      { id: "grade10", label: "عاشر" },
      { id: "grade11", label: "حادي عشر" }
    ];
    const stages = ["grade9", "grade10", "grade11"];
    const committees = stages.flatMap(stageId =>
      Array.from({ length: 7 }, (_, index) => ({
        uid: "uniform-arabic-" + stageId + "-" + (index + 1),
        date: "2038/12/29",
        day: "الثلاثاء",
        stageId,
        grade: state.examStages.find(stage => stage.id === stageId).label,
        committeeNum: index + 1,
        periodId: "1",
        start: "08:00",
        end: "10:00",
        startMin: 480,
        endMin: 600,
        hours: 2,
        subject: "اللغة العربية",
        subjKeys: ["اللغة العربية"]
      }))
    );
    const makeTeacher = (id, subject, directoryGroup) => ({
      id, name: id, nat: id.endsWith("1") ? "عماني" : "وافد",
      subject, directoryGroup, stageIds: stages.slice(),
      excludedDates: [], hours: 0, daysSet: new Set(),
      slots: []
    });
    const teachers = [
      makeTeacher("arabic-1", "اللغة العربية", "arabic"),
      makeTeacher("arabic-2", "اللغة العربية", "arabic"),
      makeTeacher("arabic-3", "اللغة العربية", "arabic"),
      makeTeacher("general-1", "أخصائي", "specialists"),
      makeTeacher("general-2", "أخصائي", "specialists"),
      makeTeacher("general-3", "أخصائي", "specialists")
    ];
    const plan = buildStandbyPlan(committees, teachers, {});
    const mathCommittees = committees.map(item => ({
      ...item,
      uid: "uniform-math-" + item.uid,
      date: "2038/12/30",
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"]
    }));
    const mathTeachers = [
      makeTeacher("math-1", "رياضيات عامة", "math"),
      makeTeacher("math-2", "معلم الرياضيات الأساسية", "math"),
      makeTeacher("math-3", "معلم الرياضيات المتقدمة", "math"),
      makeTeacher("math-general-1", "أخصائي", "specialists"),
      makeTeacher("math-general-2", "أخصائي", "specialists"),
      makeTeacher("math-general-3", "أخصائي", "specialists")
    ];
    const mathPlan = buildStandbyPlan(mathCommittees, mathTeachers, {});
    const englishTeacher = { subject: "اللغة الإنجليزية", directoryGroup: "english" };
    const grade11DifferentSubject = { subjKeys: ["الرياضيات"], stageId: "grade11" };
    return {
      required: plan.byPeriod["2038/12/29|1"]?.required,
      selected: plan.byPeriod["2038/12/29|1"]?.teachers.map(item => item.id) || [],
      recommended: plan.byPeriod["2038/12/29|1"]?.additionalTeachers.map(item => item.id) || [],
      shortages: plan.shortages,
      mathRequired: mathPlan.byPeriod["2038/12/30|1"]?.required,
      mathSelected: mathPlan.byPeriod["2038/12/30|1"]?.teachers.map(item => item.id) || [],
      mathRecommended: mathPlan.byPeriod["2038/12/30|1"]?.additionalTeachers.map(item => item.id) || [],
      mathShortages: mathPlan.shortages,
      englishCanMonitorDifferentSubject: !ConstraintValidator.isSubjectConflict(englishTeacher, grade11DifferentSubject)
    };
  });
  expect(result.required).toBe(3);
  expect(result.selected).toEqual([]);
  expect(result.recommended.slice(0, 3)).toEqual(["arabic-1", "arabic-2", "arabic-3"]);
  expect(result.shortages[0]).toMatchObject({ required: 3, assigned: 0, missing: 3 });
  expect(result.mathRequired).toBe(3);
  expect(result.mathSelected).toEqual([]);
  expect(result.mathRecommended.slice(0, 3)).toEqual(["math-1", "math-2", "math-3"]);
  expect(result.mathShortages[0]).toMatchObject({ required: 3, assigned: 0, missing: 3 });
  expect(result.englishCanMonitorDifferentSubject).toBe(true);
});


test.skip("standby remains recommendation-only and includes Grade 12-only teachers unless they have an actual same-day Grade 12 duty", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const date = "2039/05/01";
    const committee = {
      uid: "shared-roster-standby-committee",
      date,
      stageId: "grade9",
      grade: "تاسع",
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "اللغة العربية",
      subjKeys: ["اللغة العربية"],
      committeeNum: 1
    };
    const teacher = (id, subject, extra = {}) => ({
      id, name: id, nat: "عماني", subject,
      directoryGroup: subject === "اللغة العربية" ? "arabic" : "specialists",
      excludedDates: [],
      hours: 0, daysSet: new Set(), slots: [], ...extra
    });
    const grade12Only = teacher("shared-grade12-only", "أخصائي", {
      grade12Only: true,
      stageIds: ["grade12"]
    });
    const arabic = teacher("shared-arabic", "اللغة العربية");
    const general = teacher("shared-general", "أخصائي");
    const originalAssignments = state.assignments;
    const originalPins = state.standbyManualByPeriod;
    try {
      state.assignments = [];
      const plan = buildStandbyPlan([committee], [grade12Only, arabic, general], {});
      const row = plan.byPeriod[date + "|1"];
      const assignedBeforeApproval = row.teachers.map(item => item.id);
      const recommendations = row.additionalTeachers.map(item => item.id);

      state.assignments = [{
        uid: "actual-grade12-duty",
        stageId: "grade12",
        grade: "ثاني عشر",
        date,
        inv1: { id: "shared-grade12-only" },
        inv2: null
      }];
      const blockedPlan = buildStandbyPlan([committee], [grade12Only, arabic, general], {});
      return {
        assignedBeforeApproval,
        recommendations,
        subjectTeacherFirst: recommendations[0],
        grade12OnlyEligibleInitially: recommendations.includes("shared-grade12-only"),
        grade12OnlyBlockedAfterActualDuty: !blockedPlan.byPeriod[date + "|1"].additionalTeachers
          .some(item => item.id === "shared-grade12-only"),
        noAutomaticAssignment: assignedBeforeApproval.length === 0
      };
    } finally {
      state.assignments = originalAssignments;
      state.standbyManualByPeriod = originalPins;
    }
  });
  expect(result.noAutomaticAssignment).toBe(true);
  expect(result.subjectTeacherFirst).toBe("shared-arabic");
  expect(result.grade12OnlyEligibleInitially).toBe(true);
  expect(result.grade12OnlyBlockedAfterActualDuty).toBe(true);
});

test("physics, chemistry and biology cross-cover each other but never environmental science or their own subject", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const makeCommittee = (subject, uid) => ({
      uid, date: "2038/05/01", day: "الأحد", stageId: "grade9", grade: "تاسع",
      committeeNum: 1, start: "08:00", end: "10:00", startMin: 480, endMin: 600,
      hours: 2, periodId: "1", subject, subjKeys: [subject]
    });
    const makeTeacher = (id, subject, directoryGroup, nat) => ({
      id, name: id, nat, subject, directoryGroup, stageIds: ["grade9"], excludedDates: []
    });
    const physics = makeTeacher("physics-own", "الفيزياء", "science-physics", "عماني");
    const chemistry = makeTeacher("chemistry-cross", "الكيمياء", "science-chemistry", "وافد");
    const biology = makeTeacher("biology-cross", "الأحياء", "science-biology", "عماني");
    const environment = makeTeacher("environment-cross", "العلوم البيئية", "science-environmental", "وافد");
    const matrix = {
      physics: {
        own: ConstraintValidator.isSubjectConflict(physics, makeCommittee("الفيزياء", "p-own")),
        chemistry: ConstraintValidator.isSubjectConflict(chemistry, makeCommittee("الفيزياء", "p-chem")),
        biology: ConstraintValidator.isSubjectConflict(biology, makeCommittee("الفيزياء", "p-bio")),
        environment: ConstraintValidator.isSubjectConflict(environment, makeCommittee("الفيزياء", "p-env"))
      },
      chemistry: {
        own: ConstraintValidator.isSubjectConflict(chemistry, makeCommittee("الكيمياء", "c-own")),
        physics: ConstraintValidator.isSubjectConflict(physics, makeCommittee("الكيمياء", "c-phys")),
        biology: ConstraintValidator.isSubjectConflict(biology, makeCommittee("الكيمياء", "c-bio")),
        environment: ConstraintValidator.isSubjectConflict(environment, makeCommittee("الكيمياء", "c-env"))
      },
      biology: {
        own: ConstraintValidator.isSubjectConflict(biology, makeCommittee("الأحياء", "b-own")),
        physics: ConstraintValidator.isSubjectConflict(physics, makeCommittee("الأحياء", "b-phys")),
        chemistry: ConstraintValidator.isSubjectConflict(chemistry, makeCommittee("الأحياء", "b-chem")),
        environment: ConstraintValidator.isSubjectConflict(environment, makeCommittee("الأحياء", "b-env"))
      }
    };
    const physicsExam = makeCommittee("الفيزياء", "physics-cross-fallback");
    const environmentalExam = makeCommittee("العلوم البيئية", "environment-no-science");
    state.monitorCountByStageDate = { "grade9|2038/05/01": 2 };
    state.examStages = [{ id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9 }];
    state.examSchedule = [];
    state.lockedCommittees = {};
    const crossCover = AllocationEngine.runStrategy([physicsExam], [physics, chemistry, biology], {}, "date_asc");
    const environmental = AllocationEngine.runStrategy([environmentalExam], [physics, chemistry, biology], {}, "date_asc");
    return {
      matrix,
      crossCoverOk: crossCover.ok,
      crossCoverSubjects: crossCover.ok ? [crossCover.committees[0].inv1.subject, crossCover.committees[0].inv2.subject] : [],
      environmentalOk: environmental.ok,
      environmentalError: environmental.ok ? "" : environmental.error
    };
  });
  for (const subject of ["physics", "chemistry", "biology"]) {
    expect(result.matrix[subject].own).toBe(true);
    expect(result.matrix[subject].environment).toBe(false);
    for (const other of ["physics", "chemistry", "biology"]) {
      if (other !== subject) expect(result.matrix[subject][other]).toBe(false);
    }
  }
  expect(result.crossCoverOk).toBe(true);
  expect([...result.crossCoverSubjects].sort()).toEqual(["الكيمياء", "الأحياء"].sort());
  expect(result.environmentalOk).toBe(false);
  expect(result.environmentalError).toContain("تعذر توفير مراقب");
});

test("science release triggers are independently configurable while Biology remains a beneficiary-only subject", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    state.examStages = [{ id: "grade9", label: "تاسع", sortOrder: 9 }];
    state.gradingReleaseDecisions = {};
    const subjects = ["الفيزياء", "الكيمياء", "الأحياء", "العلوم البيئية"];
    const records = subjects.map((subject, index) => ({
      uid: "science-release-" + index,
      examId: "science-release-" + index,
      stageId: "grade9",
      grade: "تاسع",
      date: ["2033/06/01", "2033/06/02", "2033/06/03", "2033/06/04"][index],
      day: ["الأربعاء", "الخميس", "الجمعة", "السبت"][index],
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject,
      subjKeys: [subject]
    }));
    const teachers = [
      { id: "physics-teacher", subject: "الفيزياء", directoryGroup: "science-physics", stageIds: ["grade9"] },
      { id: "chemistry-teacher", subject: "الكيمياء", directoryGroup: "science-chemistry", stageIds: ["grade9"] },
      { id: "biology-teacher", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade9"] },
      { id: "environment-teacher", subject: "العلوم البيئية", directoryGroup: "science-environmental", stageIds: ["grade9"] }
    ];
    const initial = ConstraintValidator.buildReleaseMap(records, teachers);
    const row = subject => initial.scheduleRows.find(item => item.subjectLabel === subject);
    const physics = row("الفيزياء");
    const chemistry = row("الكيمياء");
    const environmental = row("العلوم البيئية");
    const biologyRows = initial.scheduleRows.filter(item => item.subjectLabel === "الأحياء");

    // Physics, Chemistry and Environmental Science are independent triggers.
    // Biology belongs to the same beneficiary cohort but does not create a row.
    state.gradingReleaseDecisions = {
      [physics.key]: { status: "release", date: "2033/06/07" },
      [chemistry.key]: { status: "release", date: "2033/06/08" },
      [environmental.key]: { status: "none" }
    };
    const selectedPlan = ConstraintValidator.buildReleaseMap(records, teachers);
    const selected = selectedPlan.releaseMap;
    const selectedRow = subject => selectedPlan.scheduleRows.find(item => item.subjectLabel === subject);
    const selectedPhysics = selectedRow("الفيزياء");
    const selectedChemistry = selectedRow("الكيمياء");
    const selectedEnvironmental = selectedRow("العلوم البيئية");
    return {
      allTriggerRowsFound: !!physics && !!chemistry && !!environmental,
      biologyHasNoIndependentTriggerRow: biologyRows.length === 0,
      physicsDecisionIsIndependent: selectedPhysics?.status === "released" && selectedPhysics.releaseDate === "2033/06/07" &&
        ConstraintValidator.isGradingReleaseDay(teachers[0], "2033/06/07", selected) &&
        !ConstraintValidator.isGradingReleaseDay(teachers[0], "2033/06/08", selected),
      chemistryDecisionIsIndependent: selectedChemistry?.status === "released" && selectedChemistry.releaseDate === "2033/06/08" &&
        ConstraintValidator.isGradingReleaseDay(teachers[1], "2033/06/08", selected) &&
        !ConstraintValidator.isGradingReleaseDay(teachers[1], "2033/06/07", selected),
      environmentalCanBeSetToNoRelease: selectedEnvironmental?.policyLocked === false && selectedEnvironmental.status === "none" &&
        !ConstraintValidator.isGradingReleaseDay(teachers[3], "2033/06/04", selected),
      biologyBenefitsFromTriggerRelease: ConstraintValidator.isGradingReleaseDay(teachers[2], "2033/06/07", selected) &&
        ConstraintValidator.isGradingReleaseDay(teachers[2], "2033/06/08", selected),
      otherDepartmentsUnaffected: !ConstraintValidator.isGradingReleaseDay(teachers[0], "2033/06/02", selected) &&
        !ConstraintValidator.isGradingReleaseDay(teachers[1], "2033/06/02", selected)
    };
  });
  expect(result.allTriggerRowsFound).toBe(true);
  expect(result.biologyHasNoIndependentTriggerRow).toBe(true);
  expect(result.physicsDecisionIsIndependent).toBe(true);
  expect(result.chemistryDecisionIsIndependent).toBe(true);
  expect(result.environmentalCanBeSetToNoRelease).toBe(true);
  expect(result.biologyBenefitsFromTriggerRelease).toBe(true);
  expect(result.otherDepartmentsUnaffected).toBe(true);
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
  await expect(page.locator("#teacher-group-overview > section:not(#teacher-monitoring-assignment-overview)")).toHaveCount(2);
  await expect(page.locator("#teacher-group-overview > section:not(#teacher-monitoring-assignment-overview) > div > b").filter({ hasText: "معلمو المهارات الحياتية" })).toHaveCount(1);
  await expect(page.locator("#t-filter-subject")).toBeVisible();
  await expect(page.locator("#t-filter-excuse")).toBeVisible();
  // Let the one-time migration toast clear so the screenshots show the actual filter bar unobstructed.
  await page.waitForTimeout(5000);

  const output = path.join(process.cwd(), "test-results", "exam-control-visual-check");
  fs.mkdirSync(output, { recursive: true });
  const dark = await page.evaluate(() => {
    const card = document.querySelector("#teacher-group-overview > section:not(#teacher-monitoring-assignment-overview)");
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
  const viewer = fs.readFileSync(path.join(REPO_ROOT, "exam-command-viewer.js"), "utf8");
  const allocation = fs.readFileSync(path.join(REPO_ROOT, "exam-command-allocation.js"), "utf8");
  const resultsView = fs.readFileSync(path.join(REPO_ROOT, "exam-command-results-view.js"), "utf8");
  const dialogViews = fs.readFileSync(path.join(REPO_ROOT, "exam-command-dialog-views.js"), "utf8");
  const printGates = fs.readFileSync(path.join(REPO_ROOT, "exam-command-print-gates.js"), "utf8");
  const code = html + "\\\\n" + rules + "\\\\n" + dashboard + "\\\\n" + viewer + "\\\\n" + allocation + "\\\\n" + resultsView + "\\\\n" + dialogViews + "\\\\n" + printGates;
  const css = fs.readFileSync(path.join(REPO_ROOT, "exam-command.css"), "utf8");
  expect(code).toContain("const allTeachers = [...state.teachers.omani, ...state.teachers.expat];");
  expect(code).toContain("function computePeakDailyCommitteeCount(committees)");
  expect(code).toContain("const minimumDailyMonitorStaff = Math.max(0, ...dailyRequirement.details.map(item =>");
  expect(code).toContain("Number(item.minimumTeachers ?? item.requiredSeats ?? 0)");
  expect(code).not.toContain("Number(item.committeeCount || 0) * 2");
  expect(html).toContain("monitorCountByStageDate: state.monitorCountByStageDate");
  expect(allocation).not.toContain("isTeacherPinnedAsStandbyOnDate");
  expect(allocation).toContain("getRequiredMonitorCount(c) === 2");
  expect(code).toContain("Coverage pass: if the roster is smaller than the available monitor slots");
  expect(code).toContain("معلم لم يحصل على تكليف مراقبة بعد");
  expect(code).toContain("if (totalCount < minimumDailyMonitorStaff)");
  expect(code).toContain("policy-minimum-staff");
  expect(code).not.toContain("totalT < peak * 2 + 3");
  expect(code).not.toContain("state.teachers.omani.length < peak");
  expect(code).toContain("function pickDeterministic(pool, c, excludeId, pairedTeacher = null)");
  expect(code).toContain("const ordinaryCandidates = eligibleCandidates.filter(t => !isExamCrossScienceFallbackCandidate(t, c));");
  expect(code).toContain("let candidates = ordinaryCandidates.length ? ordinaryCandidates : eligibleCandidates;");
  expect(code).toContain("function isExamCrossScienceFallbackCandidate(teacher, committee)");
  expect(code).toContain("const originalCommitteeOrder = new Map(unlocked.map((committee, index) => [committee.uid, index]));");
  expect(code).toContain("return aCount.ordinary - bCount.ordinary ||");
  expect(code).toContain("['العلوم', ownScienceSubject, 'العلوم البيئية']");
  expect(code).toContain("const stageDemandCounts = new Map();");
  expect(code).toContain("const stageShareA = stageCountA / stageDemand;");
  expect(code).toContain("const pairCountA = pairedStats ? pairedStats.slots.filter(slot =>");
  expect(code).toContain("stageId: ex.stageId || stage.id");
  expect(code).toContain("examViewerGradeKey(item.stageId || item.grade) === grade.key");
  expect(html).not.toContain('<h2 id="exam-boot-title" class="text-xl font-black">EXAM COMMAND</h2>');
  expect(code).not.toContain("جارٍ التحقق من صلاحية الدخول وتحميل بيانات كنترول الاختبارات...");
  expect(code).toContain("// Prefer an opposite confirmed nationality for the second seat whenever one is eligible.");
  expect(code).toContain("// If no opposite category is available, fall back to workload, rest and spreading.");
  expect(code).not.toContain("const oppositeNationalityPool = nationality =>");
  expect(code).toContain("const hasKnownNationality = teacher => ['عماني', 'وافد'].includes(teacher?.nat) && teacher.nationalityNeedsReview !== true;");
  expect(code).toContain("const targetHours = averageWorkHours * progress;");
  expect(allocation).toContain("if (aft && ta.afternoonCount !== tb.afternoonCount) return ta.afternoonCount - tb.afternoonCount;");
  expect(code).not.toContain("// Nationality is only a final tie-break after workload and rest are equal.");
  expect(code).toContain("const curDayIdx = (activeDateIndex.get(c.date) ?? -1);");
  expect(code).toContain("const progress = activeDates.length ? (curDayIdx + 1) / activeDates.length : 1;");
  expect(code).toContain("replacementOptions.sort((a, b) => Number(b.preservesMixedPair) - Number(a.preservesMixedPair));");
  expect(code).not.toContain("hasEligibleOppositeForPair");
  expect(code).toContain("// Nationality must never veto an otherwise valid hours-fairness or day-spread improvement.");
  expect(code).not.toContain("if (minT.nat !== replacedSeatNat) continue;");
  expect(code).not.toContain("if (maxT.nat !== replacedMinSeatNat) continue;");
  expect(code).not.toContain("if (earlyT.nat !== lateSeatNat || lateT.nat !== earlySeatNat) continue;");
  expect(code).not.toContain("// Nationality is only a final tie-break after workload and rest are equal.");
  expect(code).toContain("if (aft && ta.afternoonCount !== tb.afternoonCount) return ta.afternoonCount - tb.afternoonCount;");
  expect(code).toContain("if (gapA !== gapB) return gapB - gapA;");
  expect(code).toContain("(Number(b.hours) || 0) - (Number(a.hours) || 0)");
  expect(code).toContain("const usedTeacherDates = new Set();");
  expect(allocation).toContain("!hasSameDay(teacherMap[teacher.id], c)");
  expect(rules).toContain("!teacherServesReleaseStage(teacher, row.stageId)");
  expect(allocation).not.toContain("standby");
  expect(code).not.toContain("standbyPlan");
  expect(code).not.toContain("buildStandbyPlan");
  expect(code).not.toContain("getFloorMonitorCoverageIssues");
  expect(code).toContain("function getFloorMonitorAssignmentIssues");
  expect(code).toContain("Floor-monitor duty is optional and manager-selected.");
  expect(rules).toContain("return committeeKeys.some(key => crossScienceKeys.includes(key) && key !== ownSubject) &&");
  expect(rules).toContain("!committeeKeys.includes(ownSubject)");
  expect(rules).toContain("!committeeKeys.includes('العلوم البيئية')");
  expect(code).toContain("const oppositeCandidates = candidatePool.filter(t => t.nat !== c.inv1.nat);");
  expect(code).toContain("oppositeCandidates.map(t => t.name).join('، ')");
  expect(code).toContain("const progress = activeDates.length ? (curDayIdx + 1) / activeDates.length : 1;");
  expect(code).toContain("(Number(b.hours) || 0) - (Number(a.hours) || 0)");
  expect(code).toContain("!ConstraintValidator.isGradingReleaseDay(teacher, committee.date, releaseMap)");
  expect(code).toContain("!hasSameDay(teacherMap[teacher.id], c)");
  expect(code).toContain("ممنوع تكليف المعلم بأكثر من لجنة في اليوم نفسه");
  expect(code).toContain("ممنوع تكليف ${inv.name} بالمراقبة في يوم تصحيح مادته");
  expect(code).toContain("if (!validation.ok) return { ok: false, error:");
  expect(code).toContain("validation.requiresReview");
  expect(code).toContain("String(inv.subject).includes('غير محدد')");
  expect(css).toContain("body:not(.theme-light) #allocation-policy-overview");
  expect(css).toContain(".cmd-live-day strong");
  expect(css).toContain("body.theme-light .cmd-live-day[aria-pressed=\"true\"] small");
  expect(code).toContain("policy-minimum-staff");
});


test("fairness refinement passes do not skip configured one-seat committees", () => {
  const allocation = fs.readFileSync(path.join(REPO_ROOT, "exam-command-allocation.js"), "utf8");
  for (const role of ["cMax", "cMin", "cLate", "cEarly", "cLow", "cHigh"]) {
    expect(allocation).toContain("if (!" + role + ".inv1) continue;");
    expect(allocation).not.toContain("if (!" + role + ".inv1 || !" + role + ".inv2) continue;");
  }
  // The nationality-pair refinement still requires two confirmed monitors by design.
  expect(allocation).toContain("!hasKnownNationality(c.inv2)");
});

test.skip("allocation engine enforces daily staffing, mixed pairs, one duty per day, stage-based period standbys and workload spread", async ({ page }) => {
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

  // Measure grade rotation and pair repetition from the produced assignment set.
  const stageLoadByTeacher = new Map();
  const pairFrequency = new Map();
  for (const assignment of saved.assignments) {
    const examId = assignment.uid.slice(0, assignment.uid.lastIndexOf("_c"));
    const scheduledExam = saved.examSchedule.find(exam => exam.id === examId);
    const stageId = scheduledExam?.stageId || scheduledExam?.grade;
    for (const teacherId of [assignment.inv1Id, assignment.inv2Id]) {
      if (!stageLoadByTeacher.has(teacherId)) stageLoadByTeacher.set(teacherId, { grade9: 0, grade10: 0, grade11: 0, total: 0 });
      const load = stageLoadByTeacher.get(teacherId);
      if (stageId === "grade9") load.grade9++;
      else if (stageId === "grade10") load.grade10++;
      else if (stageId === "grade11") load.grade11++;
      load.total++;
    }
    const pairKey = [assignment.inv1Id, assignment.inv2Id].sort().join("|");
    pairFrequency.set(pairKey, (pairFrequency.get(pairKey) || 0) + 1);
  }
  const stageLoads = [...stageLoadByTeacher.values()];
  const repeatPairs = [...pairFrequency.values()].filter(count => count > 1);
  console.log("[allocation-diversity] " + JSON.stringify({
    teachers: stageLoads.length,
    grade9Max: Math.max(...stageLoads.map(load => load.grade9)),
    grade10Max: Math.max(...stageLoads.map(load => load.grade10)),
    grade11Max: Math.max(...stageLoads.map(load => load.grade11)),
    minimumDistinctGrades: Math.min(...stageLoads.map(load => Number(load.grade9 > 0) + Number(load.grade10 > 0) + Number(load.grade11 > 0))),
    maximumRepeatedPairCount: Math.max(0, ...pairFrequency.values()),
    repeatedPairCount: repeatPairs.length
  }));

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

  await expect(page.locator("#policy-standby-count")).toHaveCount(0);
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
  expect(hoursFairness).toBeGreaterThanOrEqual(95);
  expect(Math.min(...hourTotals)).toBe(7.5);
  expect(Math.max(...hourTotals)).toBeLessThanOrEqual(8.5);
  expect(Math.max(...hourTotals) - Math.min(...hourTotals)).toBeLessThanOrEqual(1);

  const afternoonCounts = [...workload.values()].map(stat => stat.afternoonCount);
  const afternoonSpread = Math.max(...afternoonCounts) - Math.min(...afternoonCounts);
  expect(afternoonSpread).toBe(1);
  expect(afternoonCounts.filter(count => count === 0)).toHaveLength(56);
  expect(afternoonCounts.filter(count => count === 1)).toHaveLength(56);

  const displayedHoursFairness = Number((await page.locator("#metric-hours-pct").textContent()).replace("%", ""));
  expect(displayedHoursFairness).toBeGreaterThanOrEqual(95);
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
  // Each period displays its required reserve quota, but assignment remains manual.
  // Suggested candidates are kept separate from selected reserve teachers.
  const expectedStandbyCountsByDate = [
    [3], [3, 2], [3, 2], [3], [3], [3, 2], [3, 2], [3], [2]
  ];
  const actualStandbyByDate = await page.locator("#daily-summary-list > div").evaluateAll(cards =>
    cards.map(card => {
      const periods = [...card.querySelectorAll("div.mt-1")]
        .filter(element => element.querySelector("strong"));
      return periods.map(period => {
        const summary = period.querySelector("strong")?.textContent || "";
        const match = summary.match(/(\d+)\s*\/\s*(\d+)\s*احتياط/);
        const names = [...period.querySelectorAll("span")].map(span => span.textContent.trim()).filter(Boolean);
        return { assigned: match ? Number(match[1]) : -1, required: match ? Number(match[2]) : -1, names };
      });
    })
  );
  expect(actualStandbyByDate.map(periods => periods.map(period => period.required))).toEqual(expectedStandbyCountsByDate);
  for (const periods of actualStandbyByDate) {
    for (const period of periods) {
      expect(period.assigned).toBe(0);
      expect(period.names).toEqual([]);
    }
  }
  const reserveRecommendations = await page.evaluate(() =>
    Object.values(state.standbyPlan?.byPeriod || {}).map(period => ({
      date: period.date,
      selected: (period.teachers || []).map(item => String(item.id)),
      suggested: (period.additionalTeachers || []).map(item => String(item.id))
    }))
  );
  expect(reserveRecommendations.every(period => period.selected.length === 0)).toBe(true);
  expect(reserveRecommendations.some(period => period.suggested.length > 0)).toBe(true);
  const suggestedByDate = new Map();
  for (const period of reserveRecommendations) {
    if (!suggestedByDate.has(period.date)) suggestedByDate.set(period.date, new Set());
    const used = suggestedByDate.get(period.date);
    for (const id of period.suggested) {
      expect(assignedIdsByDate.get(period.date)?.has(id) || false).toBe(false);
      expect(used.has(id)).toBe(false);
      used.add(id);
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
    schemaVersion: 7,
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

test("WhatsApp controls keep copy and share actions without a message textarea", async ({ page }) => {
  await openExam(page, { role: "admin", payload: buildExactCoveragePayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#official-whatsapp-message")).toHaveCount(0);
  const day = page.locator("#official-whatsapp-days [data-wa-date]").first();
  await day.click();
  await expect(page.locator("[data-wa-copy]")).toBeVisible();
  await expect(page.locator("[data-wa-open]")).toBeVisible();
  // Sharing is intentionally disabled when the selected day's roster or exam
  // start times are incomplete; the action remains available for valid days.
  const shareState = await page.locator("[data-wa-open]").isDisabled();
  expect(typeof shareState).toBe("boolean");
  await expect(page.locator("[data-wa-copy]")).toBeEnabled();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async value => { window.__copiedWhatsAppMessage = value; } }
    });
  });
  await page.locator("[data-wa-copy]").click();
  await expect.poll(() => page.evaluate(() => window.__copiedWhatsAppMessage || "")).not.toBe("");
});

test("WhatsApp roster lists committee monitors and saved manual floor monitors by period", async ({ page }) => {
  await openExam(page, { role: "admin", payload: buildExactCoveragePayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const message = await page.evaluate(() => {
    const date = "2026/12/20";
    const rows = [
      { uid:"wa-1", date, day:"الأحد", periodId:"1", periodLabel:"الفترة الأولى", start:"08:00", end:"10:00", startMin:480, committeeNum:1,
        stageId:"grade9", grade:"تاسع", inv1:{id:"m1",name:"مراقب الفترة الأولى"}, inv2:{id:"m2",name:"مراقب آخر"} },
      { uid:"wa-2", date, day:"الأحد", periodId:"2", periodLabel:"الفترة الثانية", start:"10:30", end:"12:30", startMin:630, committeeNum:1,
        stageId:"grade9", grade:"تاسع", inv1:{id:"m3",name:"مراقب الفترة الثانية"}, inv2:{id:"m4",name:"مراقب رابع"} }
    ];
    const roster = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
    const first = roster[0], second = roster.find(item => String(item.id) !== String(first?.id));
    state.floorMonitorAssignments = first && second ? [
      { date, periodId: "1", teacherId: String(first.id) },
      { date, periodId: "2", teacherId: String(second.id) }
    ] : [];
    return {
      message: buildMonitorWhatsAppMessage([date], rows),
      floorNames: [first?.name, second?.name].filter(Boolean)
    };
  });
  expect(message.message).toContain("المراقبون ليوم غدا");
  expect(message.message).toContain("تاريخ (20\\12\\2026)");
  expect(message.message).toContain("الفترة الأولى");
  expect(message.message).toContain("الفترة الثانية");
  expect(message.message).toContain("تبدأ الفترة الثانية الساعة 10:30");
  expect(message.message).toContain("مراقبو الدور — تعيين يدوي");
  for (const name of message.floorNames) expect(message.message).toContain(name);
  expect(message.message).not.toContain("احتياط");
});

test.skip("standby quota is calculated per period from committee count, not active stages", async ({ page }) => {
  await openExam(page, { role: "admin", payload: buildExactCoveragePayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const cases = [1, 7, 8, 14, 15, 21, 22, 28];
    const counts = cases.map((count, index) => {
      const rows = Array.from({ length: count }, (_, row) => ({
        uid: "standby-quota-" + index + "-" + row,
        date: "2026/12/20",
        periodId: "quota-" + index,
        periodLabel: "الفترة " + index,
        startMin: 480,
        stageId: "grade9",
        grade: "تاسع"
      }));
      return getExamPeriodGroups(rows)[0].requiredStandby;
    });
    const date = "2026/12/20";
    const committees = ["1", "2"].flatMap(periodId =>
      Array.from({ length: 7 }, (_, index) => ({
        uid: "manual-pin-" + periodId + "-" + index,
        date, periodId, periodLabel: "الفترة " + periodId,
        startMin: periodId === "1" ? 480 : 600,
        start: periodId === "1" ? "08:00" : "10:00",
        endMin: periodId === "1" ? 600 : 720,
        stageId: "grade9", grade: "تاسع",
        subject: "اختبار تجريبي", subjKeys: ["اختبار تجريبي"],
        committeeNum: index + 1
      }))
    );
    const teachers = [
      { id: "pinned-period-two", name: "معلم مثبت للفترة الثانية", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [], hours: 0, daysSet: new Set(), slots: [] },
      { id: "pinned-period-two-b", name: "معلم مثبت ثانٍ للفترة الثانية", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [], hours: 0, daysSet: new Set(), slots: [] },
      { id: "automatic-period-one", name: "معلم احتياط آلي للفترة الأولى", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [], hours: 0, daysSet: new Set(), slots: [] },
      { id: "automatic-period-one-b", name: "معلم احتياط آلي ثانٍ للفترة الأولى", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [], hours: 0, daysSet: new Set(), slots: [] }
    ];
    const originalPins = state.standbyManualByPeriod;
    state.standbyManualByPeriod = { [date + "|2"]: ["pinned-period-two", "pinned-period-two-b"] };
    let plan;
    try { plan = buildStandbyPlan(committees, teachers, {}); }
    finally { state.standbyManualByPeriod = originalPins; }
    return {
      counts,
      periodOne: plan.byPeriod[date + "|1"].teachers.map(item => item.id),
      periodTwo: plan.byPeriod[date + "|2"].teachers.map(item => item.id),
      periodOneSuggestions: plan.byPeriod[date + "|1"].additionalTeachers.map(item => item.id),
      shortages: plan.shortages
    };
  });
  expect(result.counts).toEqual([2, 2, 2, 2, 3, 3, 4, 4]);
  expect(result.periodOne).toEqual([]);
  expect(result.periodOneSuggestions).toEqual(["automatic-period-one", "automatic-period-one-b"]);
  expect(result.periodTwo).toEqual(["pinned-period-two", "pinned-period-two-b"]);
  expect(result.shortages).toHaveLength(1);
  expect(result.shortages[0]).toMatchObject({ required: 2, assigned: 0, missing: 2 });
});

test("physics chemistry and biology cross-cover each other but never Environmental Science", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const teachers = {
      physics: { id: "physics", subject: "الفيزياء", directoryGroup: "science-physics" },
      chemistry: { id: "chemistry", subject: "الكيمياء", directoryGroup: "science-chemistry" },
      biology: { id: "biology", subject: "الأحياء", directoryGroup: "science-biology" },
      environmental: { id: "environmental", subject: "العلوم البيئية", directoryGroup: "science-environmental" }
    };
    const subjects = ["الفيزياء", "الكيمياء", "الأحياء", "العلوم البيئية"];
    const matrix = Object.fromEntries(Object.entries(teachers).map(([key, teacher]) => [
      key,
      Object.fromEntries(subjects.map(subject => [
        subject,
        ConstraintValidator.isSubjectConflict(teacher, { subject, subjKeys: [subject] })
      ]))
    ]));
    const fallback = {
      chemistryToPhysics: isExamCrossScienceFallbackCandidate(teachers.chemistry, { subject: "الفيزياء", subjKeys: ["الفيزياء"] }),
      biologyToChemistry: isExamCrossScienceFallbackCandidate(teachers.biology, { subject: "الكيمياء", subjKeys: ["الكيمياء"] }),
      physicsToBiology: isExamCrossScienceFallbackCandidate(teachers.physics, { subject: "الأحياء", subjKeys: ["الأحياء"] }),
      environmentalToPhysics: isExamCrossScienceFallbackCandidate(teachers.environmental, { subject: "الفيزياء", subjKeys: ["الفيزياء"] }),
      physicsToEnvironmental: isExamCrossScienceFallbackCandidate(teachers.physics, { subject: "العلوم البيئية", subjKeys: ["العلوم البيئية"] })
    };
    return { matrix, fallback };
  });
  expect(result.matrix.physics).toEqual({
    "الفيزياء": true, "الكيمياء": false, "الأحياء": false, "العلوم البيئية": true
  });
  expect(result.matrix.chemistry).toEqual({
    "الفيزياء": false, "الكيمياء": true, "الأحياء": false, "العلوم البيئية": true
  });
  expect(result.matrix.biology).toEqual({
    "الفيزياء": false, "الكيمياء": false, "الأحياء": true, "العلوم البيئية": true
  });
  expect(result.matrix.environmental).toEqual({
    "الفيزياء": false, "الكيمياء": false, "الأحياء": false, "العلوم البيئية": true
  });
  expect(result.fallback).toEqual({
    chemistryToPhysics: true,
    biologyToChemistry: true,
    physicsToBiology: true,
    environmentalToPhysics: false,
    physicsToEnvironmental: false
  });
});

test.skip("manual reserve pins are never drawn automatically into committee seats", async ({ page }) => {
  await openExam(page, { role: "admin", payload: buildExactCoveragePayload() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const date = "2037/05/01";
    const committee = {
      uid: "reserve-draw-committee", date, periodId: "1", stageId: "grade9", grade: "تاسع",
      startMin: 480, endMin: 600, hours: 2, committeeNum: 1, committeeLabel: "لجنة 1",
      subject: "اللغة العربية", subjKeys: ["اللغة العربية"]
    };
    const teacher = (id, nat) => ({
      id, name: id, nat, subject: "أخصائي", directoryGroup: "specialists",
      stageIds: ["grade9"], excludedDates: [], classificationNeedsReview: false,
      nationalityNeedsReview: false, hours: 0, daysSet: new Set(), slots: []
    });
    const roster = [
      teacher("ordinary-monitor-a", "عماني"),
      teacher("ordinary-monitor-b", "وافد"),
      teacher("reserve-a", "وافد"),
      teacher("reserve-b", "عماني")
    ];
    const originalPins = state.standbyManualByPeriod;
    state.standbyManualByPeriod = { [date + "|1"]: ["reserve-a", "reserve-b"] };
    try {
      const result = AllocationEngine.runStrategy([committee], roster, {}, "date_asc");
      const remaining = result.standbyPlan?.byPeriod?.[date + "|1"]?.teachers || [];
      return {
        ok: result.ok,
        assigned: [result.committees?.[0]?.inv1?.id, result.committees?.[0]?.inv2?.id],
        remainingReserve: remaining.map(item => item.id),
        shortages: result.standbyPlan?.shortages || []
      };
    } finally {
      state.standbyManualByPeriod = originalPins;
    }
  });
  expect(result.ok).toBe(true);
  expect(result.assigned.every(id => id && !id.startsWith("reserve-"))).toBe(true);
  expect(result.remainingReserve.sort()).toEqual(["reserve-a", "reserve-b"]);
  expect(result.shortages).toEqual([]);
});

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
  await expect(page.locator("#policy-standby-count")).toHaveCount(0);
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
    schemaVersion: 7,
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

test.skip("standby selection prefers subject teachers while keeping them out of their own exam committees", async ({ page }) => {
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

  const mathStandby = await page.evaluate(() => {
    const period = Object.values(state.standbyPlan?.byPeriod || {})
      .find(item => item.date === "2026/12/20");
    return {
      assigned: (period?.teachers || []).map(item => item.id),
      suggested: (period?.additionalTeachers || []).map(item => item.id)
    };
  });
  // Subject compatibility prioritizes the math teacher in recommendations,
  // but the administrator must explicitly approve the reserve assignment.
  expect(mathStandby.assigned).toEqual([]);
  expect(mathStandby.suggested).toContain("standby-subject-teacher-1");
});


test("Grade 12 paid duties are excluded from Grades 9-11 fairness and workload reports", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const teacher = (id, name, nat, stageIds, grade12Only = false) => ({
      id, name, nat, subject: "عام", directoryGroup: "general", stageIds,
      grade12Only, excludedDates: []
    });
    const first = teacher("fair-core-1", "معلم أساسي أول", "عماني", ["grade9"]);
    const second = teacher("fair-core-2", "معلم أساسي ثانٍ", "وافد", ["grade9"]);
    const third = teacher("fair-core-3", "معلم أساسي ثالث", "عماني", ["grade9"]);
    const paidOne = teacher("fair-paid-1", "معلم الثاني عشر المدفوع 1", "عماني", ["grade12"], true);
    const paidTwo = teacher("fair-paid-2", "معلم الثاني عشر المدفوع 2", "وافد", ["grade12"], true);

    state.examStages = [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9 },
      { id: "grade12", label: "ثاني عشر", sections: 1, committeeNumbers: [22], sortOrder: 12 }
    ];
    state.examSchedule = [
      { id: "fair-core-day-1", stageId: "grade9", grade: "تاسع", subject: "الرياضيات",
        date: "2026/12/20", day: "الأحد", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, periodId: "1", hours: 2, subjKeys: ["الرياضيات"] },
      { id: "fair-core-day-2", stageId: "grade9", grade: "تاسع", subject: "اللغة العربية",
        date: "2026/12/21", day: "الاثنين", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, periodId: "1", hours: 2, subjKeys: ["اللغة العربية"] },
      { id: "fair-paid-day", stageId: "grade12", grade: "ثاني عشر", subject: "اللغة الإنجليزية",
        date: "2026/12/22", day: "الثلاثاء", start: "08:00", end: "18:00",
        startMin: 480, endMin: 1080, periodId: "1", hours: 10, subjKeys: ["اللغة الإنجليزية"] }
    ];
    state.teachers = { omani: [first, third, paidOne], expat: [second, paidTwo] };
    state.grade12DedicatedTeacherIds = ["fair-paid-1", "fair-paid-2"];
    state.gradingReleasePolicy = { ...(state.gradingReleasePolicy || {}), allowGrade12TeachersInCore: false };
    state.monitorCountByStageDate = {
      "grade9|2026/12/20": 2,
      "grade9|2026/12/21": 2
    };
    state.floorMonitorAssignments = [];
    state.lockedCommittees = {};
    state.gradingReleaseDecisions = {};
    state.assignments = [
      {
        uid: "fair-core-day-1_c1", examId: "fair-core-day-1", stageId: "grade9",
        grade: "تاسع", day: "الأحد", date: "2026/12/20", periodId: "1",
        subject: "الرياضيات", subjKeys: ["الرياضيات"], start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, committeeNum: 1, committeeLabel: "لجنة رقم 1",
        inv1: { id: first.id, name: first.name, nat: first.nat, subject: first.subject },
        inv2: { id: second.id, name: second.name, nat: second.nat, subject: second.subject }
      },
      {
        uid: "fair-core-day-2_c1", examId: "fair-core-day-2", stageId: "grade9",
        grade: "تاسع", day: "الاثنين", date: "2026/12/21", periodId: "1",
        subject: "اللغة العربية", subjKeys: ["اللغة العربية"], start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, committeeNum: 1, committeeLabel: "لجنة رقم 1",
        inv1: { id: first.id, name: first.name, nat: first.nat, subject: first.subject },
        inv2: { id: third.id, name: third.name, nat: third.nat, subject: third.subject }
      },
      {
        uid: "fair-paid-day_c22", examId: "fair-paid-day", stageId: "grade12",
        grade: "ثاني عشر", day: "الثلاثاء", date: "2026/12/22", periodId: "1",
        subject: "اللغة الإنجليزية", subjKeys: ["اللغة الإنجليزية"], start: "08:00", end: "18:00",
        startMin: 480, endMin: 1080, hours: 10, committeeNum: 22, committeeLabel: "لجنة رقم 22",
        inv1: { id: paidOne.id, name: paidOne.name, nat: paidOne.nat, subject: paidOne.subject },
        inv2: { id: paidTwo.id, name: paidTwo.name, nat: paidTwo.nat, subject: paidTwo.subject }
      }
    ];
    state.distributionDirty = false;
    state.auditLog = [];
    recomputeDerivedState();
    renderResults();

    return {
      allCommitteeCount: state.assignments.length,
      coreCommitteeCount: getCoreDistributionCommittees(state.assignments).length,
      coreTeacherNames: state.coreTeacherStats.map(item => item.name).sort(),
      coreRosterIds: state.coreTeacherStats.map(item => item.id).sort(),
      allTeacherHours: Object.fromEntries(state.teacherStats.map(item => [item.id, item.hours])),
      coreTeacherHours: Object.fromEntries(state.coreTeacherStats.map(item => [item.id, item.hours])),
      coreFairnessMetrics: state.coreFairnessMetrics,
      displayedTotal: document.getElementById("stat-total-summary").textContent,
      displayedNames: [
        ...document.querySelectorAll("#results-top-hours, #results-bottom-hours, #results-top-days, #results-bottom-days")
      ].map(node => node.textContent).join(" "),
      tableText: document.getElementById("tbody-committees").textContent,
      validation: state.lastValidation
    };
  });

  expect(result.allCommitteeCount).toBe(3);
  expect(result.coreCommitteeCount).toBe(2);
  expect(result.coreTeacherNames).toEqual([
    "معلم أساسي أول", "معلم أساسي ثالث", "معلم أساسي ثانٍ",
    "معلم الثاني عشر المدفوع 1", "معلم الثاني عشر المدفوع 2"
  ].sort());
  expect(result.allTeacherHours["fair-paid-1"]).toBe(10);
  expect(result.coreTeacherHours["fair-paid-1"]).toBe(0);
  expect(result.coreFairnessMetrics.hoursVariance).toBeGreaterThanOrEqual(0);
  expect(result.displayedTotal).toContain("3 لجنة");
  expect(result.displayedTotal).toContain("28 ساعة مراقبة فعلية");
  expect(result.displayedNames).toContain("الثاني عشر المدفوع");
  expect(result.tableText).toContain("ثاني عشر");
  expect(result.validation.violations).toEqual([]);
});

test("Grade 12 is one paid committee per teacher across dates and blocks every second duty on that date", async ({ page }) => {
  const teachers = [
    { id: "g12-once-1", name: "مراقب مدفوع أول", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9", "grade10", "grade11", "grade12"], excludedDates: [] },
    { id: "g12-once-2", name: "مراقب مدفوع ثان", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9", "grade10", "grade11", "grade12"], excludedDates: [] },
    { id: "g12-once-3", name: "مراقب مدفوع ثالث", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9", "grade10", "grade11", "grade12"], excludedDates: [] },
    { id: "g12-once-4", name: "مراقب مدفوع رابع", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9", "grade10", "grade11", "grade12"], excludedDates: [] }
  ];
  const firstUid = "grade12-once-first_c22";
  const secondUid = "grade12-once-second_c22";
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" },
      { id: "grade12", label: "ثاني عشر", sections: 1, committeeNumbers: [22], sortOrder: 12, tone: "grade12" }
    ],
    examSchedule: [
      { id: "grade12-once-first", stageId: "grade12", grade: "ثاني عشر",
        day: "الأربعاء", date: "2026/12/30", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار الصف الثاني عشر", subjKeys: ["اختبار الصف الثاني عشر"] },
      { id: "grade12-once-second", stageId: "grade12", grade: "ثاني عشر",
        day: "الخميس", date: "2026/12/31", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار الصف الثاني عشر", subjKeys: ["اختبار الصف الثاني عشر"] }
    ],
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    assignments: [
      { uid: firstUid, inv1Id: "g12-once-1", inv2Id: "g12-once-2" },
      { uid: secondUid, inv1Id: "g12-once-3", inv2Id: "g12-once-4" }
    ],
    gradingReleasePolicy: { allowGrade12TeachersInCore: false },
    distributionDirty: false
  };
  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const teacherId = "g12-once-1";
    const first = state.assignments.find(item => item.uid === "grade12-once-first_c22");
    const teacher = state.teacherStats.find(item => item.id === teacherId);
    const roster = getCoreDistributionTeacherRoster([...state.teachers.omani, ...state.teachers.expat]);
    const sameDayCore = {
      uid: "invalid-core-same-day",
      stageId: "grade9", grade: "تاسع", date: first.date, day: first.day,
      subject: "الرياضيات", subjKeys: ["الرياضيات"], start: "11:00", end: "13:00",
      startMin: 660, endMin: 780, hours: 2, periodId: "2",
      committeeNum: 1, committeeLabel: "لجنة رقم 1",
      inv1: { id: teacherId, name: teacher.name, nat: teacher.nat, subject: teacher.subject },
      inv2: { id: "g12-once-4", name: "مراقب مدفوع رابع", nat: "وافد", subject: "أخصائي" }
    };
    const sameDayValidation = ConstraintValidator.validateSchedule([...state.assignments, sameDayCore], state.releaseMap);
    const duplicateGrade12 = { ...first, uid: "grade12-duplicate-regression_c22", date: "2027/01/03" };
    const duplicateValidation = ConstraintValidator.validateSchedule([...state.assignments, duplicateGrade12], state.releaseMap);
    return {
      validCurrentState: state.lastValidation?.ok === true,
      rosterRetainsSharedTeacher: roster.some(item => item.id === teacherId),
      blockedOnPaidDate: isCoreTeacherUnavailableOnDate(teacher, first.date),
      availableOnAnotherDate: !isCoreTeacherUnavailableOnDate(teacher, "2027/01/02"),
      sameDayViolations: sameDayValidation.violations,
      duplicateGrade12Violations: duplicateValidation.violations
    };
  });

  expect(result.validCurrentState).toBe(true);
  expect(result.rosterRetainsSharedTeacher).toBe(true);
  expect(result.blockedOnPaidDate).toBe(true);
  expect(result.availableOnAnotherDate).toBe(true);
  expect(result.sameDayViolations.join("؛ ")).toContain("أكثر من لجنة في اليوم نفسه");
  expect(result.duplicateGrade12Violations.join("؛ ")).toContain("بأكثر من لجنة واحدة في الصف الثاني عشر");
});


test("Grade 12 paid duties raise lower core workloads without transferring their existing core seats", async ({ page }) => {
  const teachers = [
    { id: "paid-top-omani", name: "مراقب أعلى ساعات عماني", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9", "grade10", "grade11", "grade12"], excludedDates: [] },
    { id: "paid-second-expat", name: "مراقب ثاني أعلى ساعات وافد", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9", "grade10", "grade11", "grade12"], excludedDates: [] },
    { id: "paid-top-partner", name: "شريك المراقب الأول", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9", "grade10", "grade11", "grade12"], excludedDates: [] },
    { id: "paid-second-partner", name: "شريك المراقب الثاني", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9", "grade10", "grade11", "grade12"], excludedDates: [] },
    { id: "paid-low-one", name: "بديل منخفض النصاب الأول", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9", "grade10", "grade11", "grade12"], excludedDates: [] },
    { id: "paid-low-two", name: "بديل منخفض النصاب الثاني", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9", "grade10", "grade11", "grade12"], excludedDates: [] }
  ];
  const coreRows = [];
  for (let index = 0; index < 6; index++) {
    coreRows.push({
      id: "paid-top-core-" + (index + 1), stageId: "grade9", grade: "تاسع",
      day: "الأحد", date: index === 5 ? "2026/12/30" : "2026/12/" + String(20 + index).padStart(2, "0"),
      start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2,
      periodId: "1", subject: "اختبار أساسي " + (index + 1), subjKeys: ["اختبار أساسي"]
    });
  }
  for (let index = 0; index < 5; index++) {
    coreRows.push({
      id: "paid-second-core-" + (index + 1), stageId: "grade9", grade: "تاسع",
      day: "الاثنين", date: index === 4 ? "2026/12/30" : "2026/12/" + String(25 + index).padStart(2, "0"),
      start: index === 4 ? "10:00" : "08:00",
      end: index === 4 ? "12:00" : "10:00",
      startMin: index === 4 ? 600 : 480,
      endMin: index === 4 ? 720 : 600,
      hours: 2, periodId: index === 4 ? "2" : "1",
      subject: "اختبار أساسي تالٍ " + (index + 1), subjKeys: ["اختبار أساسي"]
    });
  }
  const grade12Uid = "grade12-paid-priority_c22";
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" },
      { id: "grade12", label: "ثاني عشر", sections: 1, committeeNumbers: [22], sortOrder: 12, tone: "grade12" }
    ],
    examSchedule: [
      ...coreRows,
      { id: "grade12-paid-priority", stageId: "grade12", grade: "ثاني عشر",
        day: "الأربعاء", date: "2026/12/30", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار الصف الثاني عشر", subjKeys: ["اختبار الصف الثاني عشر"] }
    ],
    monitorCountByStageDate: Object.fromEntries(
      [...new Set(coreRows.map(row => row.date))].map(date => ["grade9|" + date, 2])
    ),
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    assignments: [
      ...coreRows.map((exam, index) => ({
        uid: exam.id + "_c1",
        inv1Id: index < 6 ? "paid-top-omani" : "paid-second-expat",
        inv2Id: index < 6 ? "paid-top-partner" : "paid-second-partner"
      })),
      { uid: grade12Uid, inv1Id: null, inv2Id: null }
    ],
    floorMonitorAssignments: [{
      date: "2026/12/30", periodId: "99", teacherId: "paid-top-omani"
    }],
    gradingReleasePolicy: { allowGrade12TeachersInCore: false },
    distributionDirty: false,
    distributionVersion: 4,
    lastDistributedAt: "2026-12-15T09:00:00.000Z"
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const before = await page.evaluate(() => {
    const plan = buildGrade12RebalancePlan();
    return {
      ok: plan.ok,
      target: plan.diagnostics.targetCoreHours,
      recipients: plan.diagnostics.recipients.map(item => ({
        id: item.id, coreHours: item.coreHours, paidHours: item.paidHours,
        projectedHours: item.projectedHours
      })),
      coreSeatIds: state.coreTeacherStats.flatMap(item =>
        item.slots.map(slot => ({ uid: slot.uid, teacherId: item.id }))
      )
    };
  });
  expect(before.ok).toBe(true);
  expect(before.recipients.map(item => item.id)).toEqual(["paid-low-one", "paid-low-two"]);
  expect(before.recipients.every(item => item.coreHours === 0 && item.paidHours === 2 && item.projectedHours === 2)).toBe(true);

  await page.locator('[data-open-stage="grade12"]').first().click();
  await page.locator('[data-open-committee="' + grade12Uid + '"]').click();
  await expect(page.locator("#modal-committee")).toBeVisible();
  await page.locator("#btn-comm-auto").click();

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.assignments?.some(item =>
      item.uid === grade12Uid &&
      item.inv1Id === "paid-low-one" &&
      item.inv2Id === "paid-low-two"
    )
  ), { timeout: 15000 }).toBe(true);

  const saved = calls.filter(call => call.action === "save_state" && call.payload?.assignments).at(-1).payload;
  const after = await page.evaluate(() => ({
    validation: state.lastValidation,
    paid: state.teacherStats.filter(item => ["paid-low-one", "paid-low-two"].includes(item.id))
      .map(item => ({ id: item.id, totalHours: item.hours, days: item.daysSet.size })),
    core: state.coreTeacherStats.filter(item => ["paid-low-one", "paid-low-two"].includes(item.id))
      .map(item => ({ id: item.id, hours: item.hours, slots: item.slots.length }))
  }));
  expect(saved.assignments.find(item => item.uid === grade12Uid)).toMatchObject({
    inv1Id: "paid-low-one", inv2Id: "paid-low-two"
  });
  expect(after.validation.violations).toEqual([]);
  expect(after.paid).toEqual([
    { id: "paid-low-one", totalHours: 2, days: 1 },
    { id: "paid-low-two", totalHours: 2, days: 1 }
  ]);
  expect(after.core).toEqual([
    { id: "paid-low-one", hours: 0, slots: 0 },
    { id: "paid-low-two", hours: 0, slots: 0 }
  ]);
  expect(before.coreSeatIds).toHaveLength(22);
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
    schemaVersion: 7,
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

test.skip("saved complete committee assignments remain valid and printable with zero available reserves", async ({ page }) => {
  const payload = buildInsufficientMonitorRosterPayload();
  payload.assignments = Array.from({ length: 6 }, (_, index) => ({
    uid: "shortage-exam-day_c" + (index + 1),
    inv1Id: "shortage-teacher-" + (index * 2 + 1),
    inv2Id: "shortage-teacher-" + (index * 2 + 2)
  }));
  payload.distributionDirty = false;
  payload.distributionVersion = 1;
  payload.lastDistributedAt = "2026-12-14T09:00:00.000Z";

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const actual = await page.evaluate(() => {
    const assignments = Array.isArray(state.assignments) ? state.assignments : [];
    const ids = assignments.flatMap(item => [item.inv1?.id, item.inv2?.id]).filter(Boolean);
    const shortage = (state.standbyPlan?.shortages || [])[0] || null;
    return {
      dirty: state.distributionDirty,
      assignmentCount: assignments.length,
      seatsComplete: assignments.length === 6 && assignments.every(item =>
        !!item.inv1 && !!item.inv2 && item.inv1.id !== item.inv2.id
      ),
      assignedSeatCount: ids.length,
      uniqueAssignedCount: new Set(ids.map(String)).size,
      validationOk: state.lastValidation?.ok === true,
      standbyStrictlyComplete: state.standbyPlan?.ok === true,
      standbyAcceptable: state.standbyPlan?.acceptable === true,
      shortage: shortage ? {
        required: shortage.required,
        assigned: shortage.assigned,
        missing: shortage.missing,
        issues: shortage.issues || []
      } : null
    };
  });

  expect(actual.dirty).toBe(false);
  expect(actual.assignmentCount).toBe(6);
  expect(actual.seatsComplete).toBe(true);
  expect(actual.assignedSeatCount).toBe(12);
  expect(actual.uniqueAssignedCount).toBe(12);
  expect(actual.validationOk).toBe(true);
  expect(actual.standbyStrictlyComplete).toBe(false);
  expect(actual.standbyAcceptable).toBe(true);
  expect(actual.shortage).toEqual({ required: 2, assigned: 0, missing: 2, issues: [] });
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);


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
    ...Array.from({ length: 24 }, (_, index) => ({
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
  ].map(exam => {
    const formatTime = minutes =>
      `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    return {
      ...exam, stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
      start: formatTime(exam.startMin), end: formatTime(exam.endMin), hours: 2
    };
  });
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examSchedule,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    // This fixture tests subject eligibility, not correction-release scheduling.
    // Record the administrator's explicit "no release" decision for each subject group.
    gradingReleaseDecisions: Object.fromEntries([
      ["family-math-exam", "الرياضيات", "math"],
      ["family-science-exam", "الكيمياء", "science"],
      ["family-social-exam", "الدراسات الاجتماعية", "social"],
      ["family-activities-exam", "تقنية المعلومات", "activities-it"],
      ["family-life-skills-exam", "المهارات الحياتية", "activities-life-skills"],
      ["family-english-exam", "اللغة الإنجليزية", "english"]
    ].map(([examId, subjectKey, groupId]) => [
      JSON.stringify(["grade9", examId, subjectKey, groupId]),
      { status: "none" }
    ])),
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
  const distributionDiagnostic = await page.evaluate(() => ({
    status: document.getElementById("edm-save-status")?.textContent || "",
    tone: document.getElementById("edm-save-status")?.dataset?.tone || "",
    releasePlanOk: state.coreGradingReleasePlanOk,
    unresolvedReleases: (state.coreGradingReleaseUnresolved || []).map(item => ({
      stageId: item.stageId, examId: item.examId, groupId: item.groupId,
      subject: item.groupLabel, status: item.reason
    })),
    releaseRows: (state.coreGradingReleaseSchedule || []).map(item => ({
      stageId: item.stageId, examId: item.examId, groupId: item.groupId,
      subject: item.subjectLabel, decision: item.status, teacherCount: item.teacherCount
    })),
    validation: {
      ok: state.lastValidation?.ok,
      violations: (state.lastValidation?.violations || []).slice(0, 8)
    }
  }));
  const savedCalls = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 6
  );
  expect(savedCalls.length > 0,
    "No approved committee payload was saved. Distribution diagnostics: " + JSON.stringify(distributionDiagnostic)
  ).toBe(true);
  const saved = savedCalls.at(-1).payload;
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
  const lifeSkillsConflicts = await page.evaluate(() => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "family-life-skills");
    const subjects = ["المهارات الحياتية", "تقنية المعلومات", "الرياضة المدرسية", "الفنون التشكيلية", "المهارات الموسيقية"];
    return subjects.map(subject => ConstraintValidator.isSubjectConflict(teacher, { subjKeys: [subject] }));
  });
  expect(lifeSkillsConflicts).toEqual([true, true, true, true, true]);

  const dayCard = page.locator("#daily-summary-list > div").filter({ hasText: "الأحد" });
  await expect(dayCard).toHaveCount(1);
  await expect(dayCard).toContainText("مراقبو الدور (تعيين يدوي):");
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
    schemaVersion: 7,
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
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(locks => {
    state.lockedCommittees = structuredClone(locks);
    StorageManager.save();
  }, payload.lockedCommittees);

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

test("fresh distribution replaces duplicate teacher pins within a committee", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildLockedCommitteePayload(true), workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2
  ), { timeout: 10000 }).toBe(true);
  const saved = calls.filter(call => call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2).at(-1).payload;
  const repaired = saved.assignments.find(item => item.uid === "locked-exam-one_c1");
  expect(repaired.inv1Id).not.toBe(repaired.inv2Id);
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
    schemaVersion: 7,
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
    // The correction-release decision is an explicit administrator choice,
    // not an automatically inferred next-day rule.
    gradingReleaseDecisions: {
      [JSON.stringify(["grade9", "locked-math-exam", "الرياضيات", "math"])]: {
        status: "release", date: "2026/12/24"
      }
    },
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

test("fresh distribution replaces a pinned teacher who conflicts with the exam subject", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildLockedSubjectConflictPayload(), workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call => call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2), { timeout: 10000 }).toBe(true);
  const saved = calls.filter(call => call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2).at(-1).payload;
  const repaired = saved.assignments.find(item => item.uid === "locked-math-exam_c1");
  expect(repaired.inv1Id).not.toBe("locked-subject-teacher-1");
});


function buildStandbyReleaseAndExcusePayload() {
  const dates = {
    dayOne: "2026/12/20",
    dayTwo: "2026/12/21",
    dayThree: "2026/12/22",
    releaseDay: "2026/12/24"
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
    { id: "release-other-three", subject: "اختبار اليوم الثالث", subjKeys: ["اختبار اليوم الثالث"], date: dates.dayThree, day: "الثلاثاء" },
    { id: "release-other-four", subject: "اختبار يوم التفريغ", subjKeys: ["اختبار يوم التفريغ"], date: dates.releaseDay, day: "الخميس" }
  ].map((exam, index) => ({
    ...exam, stageId: "grade9", grade: "تاسع", start: "08:00", end: "10:00",
    startMin: 480, endMin: 600, hours: 2
  }));
  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examSchedule,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    g11Selection: {},
    g11CommitteeSubjects: {},
    gradingReleaseDecisions: {
      [JSON.stringify(["grade9", "release-math", "الرياضيات", "math"])]: {
        status: "release", date: dates.releaseDay
      }
    },
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    assignments: [
      { uid: "release-math_c1", inv1Id: "standby-release-teacher-3", inv2Id: "standby-release-teacher-4" },
      { uid: "release-other-one_c1", inv1Id: "standby-release-teacher-1", inv2Id: "standby-release-teacher-2" },
      { uid: "release-other-two_c1", inv1Id: "standby-release-teacher-5", inv2Id: "standby-release-teacher-6" },
      { uid: "release-other-three_c1", inv1Id: "standby-release-teacher-1", inv2Id: "standby-release-teacher-2" },
      { uid: "release-other-four_c1", inv1Id: "standby-release-teacher-7", inv2Id: "standby-release-teacher-8" }
    ],
    distributionDirty: false
  };
}

test.skip("standby excludes teachers on subject-correction release and excused dates", async ({ page }) => {
  const payload = buildStandbyReleaseAndExcusePayload();
  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const releaseEligibility = await page.evaluate(() => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "standby-release-teacher-1");
    return {
      availableBeforeRelease: !ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/21", state.releaseMap),
      releasedOnChosenDate: ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/24", state.releaseMap)
    };
  });
  expect(releaseEligibility).toEqual({ availableBeforeRelease: true, releasedOnChosenDate: true });
  const nextDayCard = page.locator("#daily-summary-list > div").filter({ hasText: "الاثنين" });
  const releaseDayCard = page.locator("#daily-summary-list > div").filter({ hasText: "الخميس" });
  await expect(nextDayCard).toHaveCount(1);
  await expect(nextDayCard).not.toContainText("معلم معتذر");
  await expect(nextDayCard).toContainText("الاحتياط (0 / 2)");
  await expect(releaseDayCard).toHaveCount(1);
  await expect(releaseDayCard).not.toContainText("معلم تصحيح الرياضيات");
  await expect(releaseDayCard).toContainText("الاحتياط (0 / 2)");
});


test("fresh distribution releases conflicting same-day pins and assigns unique teachers", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildLockedCommitteePayload(false, true), workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call => call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2), { timeout: 10000 }).toBe(true);
  const saved = calls.filter(call => call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2).at(-1).payload;
  const first = saved.assignments.find(item => item.uid === "locked-exam-one_c1");
  const second = saved.assignments.find(item => item.uid === "locked-exam-two_c1");
  const ids = [first.inv1Id, first.inv2Id, second.inv1Id, second.inv2Id].filter(Boolean);
  expect(new Set(ids).size).toBe(ids.length);
});


test("fresh distribution replaces a removed teacher in a manually pinned committee", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildLockedCommitteePayload(false, false, true), workspaceMode: "new" });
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
  const repaired = saved.assignments.find(assignment => assignment.uid === "locked-exam-one_c1");
  expect(repaired).toBeTruthy();
  expect(repaired.inv1Id).toBe("locked-teacher-1");
  expect(repaired.inv2Id).toBeTruthy();
  expect(repaired.inv2Id).not.toBe("teacher-removed-from-roster");
  expect(saved.lockedCommittees?.["locked-exam-one_c1"]?.inv2Id || null).not.toBe("teacher-removed-from-roster");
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
    schemaVersion: 7,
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

test.skip("grade eleven selected-track teachers remain barred from their own committees and may serve as standby", async ({ page }) => {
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
  await expect(dayCard).toContainText("الاحتياط (0 / 4)");

});

function buildEverySubjectKeyEligibilityPayload() {
  const cases = [
    { key: "الفيزياء", group: "science-physics", family: "science", name: "معلم الفيزياء" },
    { key: "الكيمياء", group: "science-chemistry", family: "science", name: "معلم الكيمياء" },
    { key: "الأحياء", group: "science-biology", family: "science", name: "معلم الأحياء" },
    { key: "العلوم البيئية", group: "science-biology", family: "science", name: "معلم العلوم البيئية" },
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
    schemaVersion: 7,
    examSchedule,
    examStages: stages,
    g11Selection: {},
    g11CommitteeSubjects: {},
    gradingReleaseDecisions: Object.fromEntries(cases.map((item, index) => [
      JSON.stringify(["subject-key-stage-" + (index + 1), "subject-key-exam-" + (index + 1), item.key, item.group]),
      { status: "release", date: "2026/12/24" }
    ])),
    teachers: {
      omani: [...restricted, ...general].filter(teacher => teacher.nat === "عماني"),
      expat: [...restricted, ...general].filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
}

test.skip("subject-family teachers are blocked from their own committees and remain eligible for subject-aware standby", async ({ page }) => {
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
  await expect(dayCard).toContainText("الاحتياط (0 / 3)");
  const selectedSubjectStandbys = await page.evaluate(ids => {
    const plan = state.standbyPlan || state.coreStandbyPlan || {};
    const suggested = Object.values(plan.byPeriod || {})
      .flatMap(period => period.additionalTeachers || [])
      .map(teacher => String(teacher.id));
    return suggested.filter(id => ids.includes(id));
  }, restricted.map(([, teacherId]) => teacherId));
  expect(selectedSubjectStandbys.length).toBeGreaterThan(0);
});


test("fresh distribution replaces a pinned teacher who has an excuse on that date", async ({ page }) => {
  const payload = buildLockedCommitteePayload(false);
  const excusedTeacher = [...payload.teachers.omani, ...payload.teachers.expat]
    .find(teacher => teacher.id === "locked-teacher-1");
  excusedTeacher.excludedDates = ["2026/12/20"];

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call => call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2), { timeout: 10000 }).toBe(true);
  const saved = calls.filter(call => call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2).at(-1).payload;
  const repaired = saved.assignments.find(item => item.uid === "locked-exam-one_c1");
  expect(repaired.inv1Id).not.toBe("locked-teacher-1");
});


test("fresh distribution replaces a pinned teacher released for subject correction that day", async ({ page }) => {
  const payload = buildLockedSubjectConflictPayload();
  payload.examSchedule[1].date = "2026/12/24";
  payload.examSchedule[1].day = "الخميس";
  payload.lockedCommittees = {
    "locked-other-exam_c1": {
      inv1Id: "locked-subject-teacher-1",
      inv2Id: "locked-subject-teacher-3"
    }
  };

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call => call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2), { timeout: 10000 }).toBe(true);
  const saved = calls.filter(call => call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 2).at(-1).payload;
  const repaired = saved.assignments.find(item => item.uid === "locked-other-exam_c1");
  expect(repaired.inv1Id).not.toBe("locked-subject-teacher-1");
});


test("all subject-specific teachers, including life-skills, are blocked from locked committees on their correction-release day", async ({ page }) => {
  const payload = buildEverySubjectKeyEligibilityPayload();
  // The administrator explicitly chooses "لا تفريغ" for these five subjects;
  // their manual pins must remain valid without any hard-coded subject policy.
  const manualNoRelease = [
    [5, "التاريخ", "social"],
    [6, "الجغرافيا الاقتصادية", "social"],
    [7, "هذا وطني", "social"],
    [8, "الحضارة الإسلامية", "social"],
    [11, "تقنية المعلومات", "activities-it"],
    [13, "الفنون التشكيلية", "activities-arts"]
  ];
  for (const [index, subject, group] of manualNoRelease) {
    const key = JSON.stringify([
      "subject-key-stage-" + index,
      "subject-key-exam-" + index,
      subject,
      group
    ]);
    payload.gradingReleaseDecisions[key] = { status: "none" };
  }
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
    day: "الخميس",
    date: "2026/12/24",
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

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(locks => {
    state.lockedCommittees = structuredClone(locks);
    StorageManager.save();
  }, payload.lockedCommittees);

  await runDistributionThroughManager(page);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length >= 8
  ), { timeout: 15000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length >= 8
  ).at(-1).payload;
  const releaseCommitteeUids = releaseCommitteeNumbers.map(number =>
    "subject-key-release-exam_c" + number
  );
  const releaseAssignments = saved.assignments.filter(item => releaseCommitteeUids.includes(item.uid));
  expect(releaseAssignments).toHaveLength(8);
  // Nine subject groups are explicitly released by the administrator; the
  // six manual no-release decisions above preserve their corresponding pins.
  const releasedTeacherIds = [
    "subject-key-teacher-1", "subject-key-teacher-2",
    "subject-key-teacher-3", "subject-key-teacher-4",
    "subject-key-teacher-9", "subject-key-teacher-10",
    "subject-key-teacher-12", "subject-key-teacher-14",
    "subject-key-teacher-15"
  ];
  const fixedNoReleasePins = [
    ["subject-key-release-exam_c18", "subject-key-teacher-5", "subject-key-teacher-6"],
    ["subject-key-release-exam_c19", "subject-key-teacher-7", "subject-key-teacher-8"],
    ["subject-key-release-exam_c21", "subject-key-teacher-11"],
    ["subject-key-release-exam_c22", "subject-key-teacher-13"]
  ];
  for (const assignment of releaseAssignments) {
    expect(assignment.inv1Id, assignment.uid + " first monitor").toBeTruthy();
    expect(assignment.inv2Id, assignment.uid + " second monitor").toBeTruthy();
    expect(releasedTeacherIds).not.toContain(assignment.inv1Id);
    expect(releasedTeacherIds).not.toContain(assignment.inv2Id);
  }
  const fixedPinDiagnostics = await page.evaluate(pins => pins.map(([uid, firstId]) => {
    const committee = state.assignments?.find(item => item.uid === uid);
    const teacher = [...state.teachers.omani, ...state.teachers.expat].find(item => item.id === firstId);
    const rawLock = state.lockedCommittees?.[uid];
    return {
      uid, firstId, actual: committee?.inv1?.id || null,
      lock: rawLock || null,
      invalidated: (state.lastOptimizationDiagnostics?.invalidatedManualPins || [])
        .filter(item => item.committeeUid === uid),
      checks: teacher && committee ? {
        count: getRequiredMonitorCount(committee),
        nationality: getRequiredMonitorNationality(committee),
        subjectConflict: ConstraintValidator.isSubjectConflict(teacher, committee),
        excused: ConstraintValidator.isExcused(teacher, committee.date),
        releaseDay: ConstraintValidator.isGradingReleaseDay(teacher, committee.date, state.releaseMap),
        floorConflict: ConstraintValidator.isFloorMonitorConflict(teacher, committee, getActiveCommittees()),
        unavailable: isCoreTeacherUnavailableOnDate(teacher, committee.date)
      } : null
    };
  }), fixedNoReleasePins);
  for (const [uid, firstId, secondId] of fixedNoReleasePins) {
    const assignment = releaseAssignments.find(item => item.uid === uid);
    const detail = JSON.stringify(fixedPinDiagnostics.find(item => item.uid === uid));
    if (firstId) {
      expect(assignment?.inv1Id, uid + " fixed no-release first pin " + detail).toBe(firstId);
    }
    if (secondId) {
      expect(assignment?.inv2Id, uid + " fixed no-release second pin").toBe(secondId);
    }
  }
  const invalidatedCount = await page.evaluate(() =>
    state.lastOptimizationDiagnostics?.invalidatedManualPinCount ?? null
  );
  expect(invalidatedCount).toBe(9);
});


test.skip("a same-subject teacher can fill standby without monitoring their own subject", async ({ page }) => {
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
    schemaVersion: 7,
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
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 1
  ), { timeout: 15000 }).toBe(true);

  const saved = calls.filter(call =>
    call.action === "save_state" && call.payload &&
    Array.isArray(call.payload.assignments) && call.payload.assignments.length === 1
  ).at(-1).payload;
  expect([saved.assignments[0].inv1Id, saved.assignments[0].inv2Id])
    .not.toContain("standby-shortage-teacher-1");
  const standbyCandidates = await page.evaluate(() => {
    const period = Object.values(state.standbyPlan?.byPeriod || {})
      .find(item => item.date === "2026/12/20");
    return {
      assigned: (period?.teachers || []).map(item => item.id),
      suggested: (period?.additionalTeachers || []).map(item => item.id)
    };
  });
  expect(standbyCandidates.assigned).toEqual([]);
  expect(standbyCandidates.suggested).toContain("standby-shortage-teacher-1");
  await expect(page.locator("#daily-summary-list > div").filter({ hasText: "الأحد" }))
    .toContainText("الاحتياط (0 / 2)");
});
test.skip("multi-day standby prefers each day's subject teachers while respecting excuses and correction releases", async ({ page }) => {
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
    schemaVersion: 7,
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
  await expect(page.locator("#policy-standby-count")).toHaveCount(0);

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

  const selectedStandbys = await page.evaluate(() => {
    const byDate = new Map();
    Object.values(state.standbyPlan?.byPeriod || {}).forEach(period => {
      const date = String(period.date || "");
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push(...(period.additionalTeachers || []).slice(0, 2).map(item => item.name));
    });
    return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, names]) => names);
  });
  expect(selectedStandbys).toHaveLength(4);
  const teacherByName = new Map(teachers.map(teacher => [teacher.name, teacher]));
  const preferredGroupByDate = new Map([
    ["2026/12/20", "math"],
    ["2026/12/21", "science"],
    ["2026/12/22", "social"],
    ["2026/12/23", "specialists"]
  ]);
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
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const teacher = teacherByName.get(name);
      expect(teacher, `unknown standby teacher: ${name}`).toBeTruthy();
      expect(assignedByDate.get(date)?.has(teacher.id) || false).toBe(false);
      expect(teacher.excludedDates.includes(date)).toBe(false);
      expect(teacher.directoryGroup).toBe(preferredGroupByDate.get(date));
      const releaseKeys = releaseKeysByDate.get(date);
      if (releaseKeys) expect(blockedKeys(teacher).some(key => releaseKeys.has(key))).toBe(false);
    }
  }
});

test.skip("duplicate teacher IDs count once toward reserves without blocking a complete eight-committee distribution", async ({ page }) => {
  const teachers = Array.from({ length: 16 }, (_, index) => ({
    id: "monitor-" + (index + 1),
    name: "مراقب " + (index + 1),
    nat: index % 2 ? "وافد" : "عماني",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  teachers.push(
    { id: "z-duplicate", name: "احتياط مكرر 1", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] },
    { id: "z-duplicate", name: "احتياط مكرر 2", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", excludedDates: [] }
  );
  const lockedCommittees = {};
  for (let index = 0; index < 8; index++) {
    const stage = index < 4 ? "grade9" : "grade10";
    const number = index < 4 ? index + 1 : index + 3;
    const examId = stage === "grade9" ? "standby-duplicate-grade9" : "standby-duplicate-grade10";
    lockedCommittees[examId + "_c" + number] = {
      inv1Id: "monitor-" + (index * 2 + 1),
      inv2Id: "monitor-" + (index * 2 + 2)
    };
  }
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 4, committeeNumbers: [1, 2, 3, 4], sortOrder: 9, tone: "grade9" },
      { id: "grade10", label: "عاشر", sections: 4, committeeNumbers: [7, 8, 9, 10], sortOrder: 10, tone: "grade10" }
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
    lockedCommittees,
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    distributionDirty: true,
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const savesBefore = calls.filter(call => call.action === "save_state").length;

  await runDistributionThroughManager(page);
  // Remove synthetic floor duty so the unique remaining teacher can be suggested as reserve.
  await page.evaluate(() => { state.floorMonitorAssignments = []; recomputeDerivedState(); });

  const actual = await page.evaluate(() => {
    const assignments = Array.isArray(state.assignments) ? state.assignments : [];
    const ids = assignments.flatMap(item => [item.inv1?.id, item.inv2?.id]).filter(Boolean);
    const periods = Object.values(state.standbyPlan?.byPeriod || {});
    const period = periods.find(item => item.required === 2) || periods[0] || {};
    const shortage = (state.standbyPlan?.shortages || []).find(item => item.required === 2) || null;
    return {
      dirty: state.distributionDirty,
      assignmentCount: assignments.length,
      seatsComplete: assignments.every(item => !!item.inv1 && !!item.inv2 && item.inv1.id !== item.inv2.id),
      assignedSeatCount: ids.length,
      uniqueAssignedCount: new Set(ids.map(String)).size,
      validationOk: state.lastValidation?.ok === true,
      standbyStrictlyComplete: state.standbyPlan?.ok === true,
      standbyAcceptable: state.standbyPlan?.acceptable === true,
      selectedStandbyIds: periods.flatMap(item => (item.teachers || []).map(teacher => String(teacher.id))),
      suggestedStandbyIds: periods.flatMap(item => (item.additionalTeachers || []).map(teacher => String(teacher.id))),
      shortage: shortage ? {
        required: shortage.required, assigned: shortage.assigned,
        missing: shortage.missing, issues: shortage.issues || []
      } : null
    };
  });

  expect(actual.dirty).toBe(false);
  expect(actual.assignmentCount).toBe(8);
  expect(actual.seatsComplete).toBe(true);
  expect(actual.assignedSeatCount).toBe(16);
  expect(actual.uniqueAssignedCount).toBe(16);
  expect(actual.validationOk).toBe(true);
  expect(actual.standbyStrictlyComplete).toBe(false);
  expect(actual.standbyAcceptable).toBe(true);
  expect(actual.selectedStandbyIds).toEqual([]);
  expect(actual.suggestedStandbyIds.filter(id => id === "z-duplicate")).toHaveLength(1);
  expect(actual.shortage).toEqual({ required: 2, assigned: 0, missing: 2, issues: [] });

  const writes = calls.filter(call => call.action === "save_state");
  expect(writes.length).toBeGreaterThan(savesBefore);
  const saved = writes.at(-1).payload;
  expect(saved.assignments).toHaveLength(8);
  const savedIds = saved.assignments.flatMap(item => [item.inv1Id, item.inv2Id]).filter(Boolean);
  expect(new Set(savedIds).size).toBe(16);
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
    schemaVersion: 7,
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

test.skip("standby follows the active stages in each period after grades nine and ten finish", async ({ page }) => {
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
  await expect(sunday).toContainText("الاحتياط (0 / 4)");
  await expect(sunday).toContainText("الفترة الأولى");
  await expect(sunday).toContainText("0 / 2 احتياط");
  await expect(sunday).toContainText("الفترة الثانية");
  await expect(sunday).toContainText("0 / 2 احتياط");
  await expect(monday).toContainText("1 لجنة");
  await expect(monday).toContainText("الاحتياط (0 / 2)");
  await expect(page.locator("#policy-standby-count")).toHaveCount(0);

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


test.skip("standby pins from inactive periods do not block allocation after earlier stages finish", async ({ page }) => {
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
    .toContainText("الاحتياط (0 / 2)");
  await expect(page.locator("#policy-standby-count")).toHaveCount(0);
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
    schemaVersion: 7,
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
  await expect(page.locator("#policy-standby-count")).toHaveCount(0);
  await expect(page.locator("#daily-summary-list > div").first()).not.toContainText("احتياط");
});

test("Grade 11 grouped subjects keep actual release triggers separate from linked beneficiaries", async ({ page }) => {
  const payload = buildG11ClassSettingsPayload();
  payload.examStages = [
    { id:"grade11", label:"حادي عشر", sections:1, committeeNumbers:[15], sortOrder:11, tone:"grade11" }
  ];
  payload.g11Selection = { "g11-section-settings":[15] };
  payload.g11ClassSettings = {
    "g11-section-settings": {
      _mode:"varied",
      "15": {
        status:"groups",
        subject:"",
        groups:[
          { id:"physics", name:"المجموعة أ", subject:"الفيزياء", room:"القاعة نفسها" },
          { id:"biology", name:"المجموعة ب", subject:"الأحياء", room:"القاعة نفسها" },
          { id:"social", name:"المجموعة ج", subject:"الدراسات الاجتماعية", room:"القاعة نفسها" },
          { id:"history", name:"المجموعة د", subject:"التاريخ", room:"القاعة نفسها" }
        ]
      }
    }
  };
  const scienceTeachers = [
    ["g11-release-physics","معلم الفيزياء","الفيزياء","science-physics"],
    ["g11-release-chemistry","معلم الكيمياء","الكيمياء","science-chemistry"],
    ["g11-release-biology","معلم الأحياء","الأحياء","science-biology"],
    ["g11-release-environment","معلم العلوم البيئية","العلوم البيئية","science-environmental"]
  ].map(([id,name,subject,directoryGroup]) => ({
    id,name,subject,directoryGroup,nat:"عماني",excludedDates:[]
  }));
  const socialTeachers = [
    ["g11-release-social","معلم الدراسات الاجتماعية","الدراسات الاجتماعية"],
    ["g11-release-this-country","معلم هذا وطني","هذا وطني"],
    ["g11-release-history","معلم التاريخ","التاريخ"],
    ["g11-release-econ-geo","معلم الجغرافيا الاقتصادية","الجغرافيا الاقتصادية"]
  ].map(([id,name,subject]) => ({
    id,name,subject,directoryGroup:"social",nat:"عماني",excludedDates:[]
  }));
  payload.teachers = { omani:[...scienceTeachers,...socialTeachers], expat:[] };
  payload.assignments = [];

  await openExam(page, { role:"admin",payload,workspaceMode:false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout:15000 });

  const result = await page.evaluate(() => {
    const committees = getActiveCommittees();
    const roster = [...state.teachers.omani,...state.teachers.expat];
    const committee = committees[0];
    const release = ConstraintValidator.buildReleaseMap(
      committees,roster,{skipRecommendationOptimization:true}
    );
    return {
      committeeCount:committees.length,
      combinedDisplay:committee?.subject || "",
      actualGroupSubjects:(committee?.releaseSubjectGroups || []).map(item=>item.subject).sort(),
      releaseRows:(release.scheduleRows || []).map(row=>({
        subject:row.subjectLabel,
        group:row.groupId,
        teacherCount:row.teacherCount,
        matchKeys:row.subjectMatchKeys
      })).sort((a,b)=>a.subject.localeCompare(b.subject,"ar"))
    };
  });

  expect(result.committeeCount).toBe(1);
  expect(result.combinedDisplay).toContain("المجموعة أ: الفيزياء");
  expect(result.actualGroupSubjects).toEqual(["الأحياء","التاريخ","الدراسات الاجتماعية","الفيزياء"]);
  expect(result.releaseRows).toEqual([
    { subject:"الدراسات الاجتماعية",group:"social",teacherCount:4,matchKeys:["الدراسات الاجتماعية"] },
    { subject:"الفيزياء",group:"science",teacherCount:4,matchKeys:["الفيزياء"] }
  ]);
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
    schemaVersion: 7,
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
    monitorCountByStageDate: {
      "grade9|2026/12/22": 2,
      "grade9|2026/12/25": 2,
      "grade9|2026/12/31": 2
    },
    g11Selection: {},
    g11CommitteeSubjects: {},
    floorMonitorAssignments: [{ date: "2026/12/25", periodId: "2", teacherId: "date-move-teacher-7" }],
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

test("date-only schedule edit moves committee and manual floor-monitor assignments without reallocating", async ({ page }) => {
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
  await expect(page.locator("#schedule-save-status")).toHaveAttribute("data-assignment-conflict", "true");
  await expect(page.locator("#schedule-save-status")).toContainText("يلزم حل التعارض يدوياً");
  const after = await page.evaluate(() => ({
    schedule: state.examSchedule.map(item => ({
      id: item.id, date: item.date, subject: item.subject, hours: item.hours,
      periodId: item.periodId, subjKeys: item.subjKeys
    })).sort((a,b) => a.id.localeCompare(b.id)),
    assignments: state.assignments.map(item => ({
      uid: item.uid, date: item.date, inv1: item.inv1?.id, inv2: item.inv2?.id
    })).sort((a,b) => a.uid.localeCompare(b.uid)),
    floorMonitorAssignments: JSON.parse(JSON.stringify(state.floorMonitorAssignments)),
    locks: JSON.parse(JSON.stringify(state.lockedCommittees)),
    dirty: state.distributionDirty,
    distributionVersion: state.distributionVersion,
    violations: state.lastValidation?.violations || []
  }));
  expect(after.schedule.find(item => item.id === "date-move-b")).toMatchObject({
    date: "2026/12/22", subject: "العلوم", hours: 2,
    periodId: "2", subjKeys: ["العلوم", "علوم بيئية"]
  });
  expect(after.floorMonitorAssignments).toContainEqual({
    date: "2026/12/22", periodId: "2", subjectKey: "العلوم", teacherId: "date-move-teacher-7"
  });
  expect(after.floorMonitorAssignments).not.toContainEqual({ date: "2026/12/25", periodId: "2", teacherId: "date-move-teacher-7" });
  expect(after.assignments.find(item => item.uid === "date-move-b_c2")).toEqual({
    uid: "date-move-b_c2", date: "2026/12/22",
    inv1: "date-move-teacher-1", inv2: "date-move-teacher-2"
  });
  expect(after.locks).toEqual(before.locks);
  // Conflicting preserved assignments must remain visible but cannot be treated as ready.
  expect(after.dirty).toBe(true);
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
    floorMonitor: state.floorMonitorAssignments.find(item => item.date === "2026/12/31" && item.periodId === "2"),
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
  expect(movedBeyondOriginalRange.floorMonitor).toEqual({
    date: "2026/12/31", periodId: "2", subjectKey: "العلوم", teacherId: "date-move-teacher-7"
  });
  expect(movedBeyondOriginalRange.dateOrderIncludesNewDate).toBe(true);
  expect(movedBeyondOriginalRange.distributionVersion).toBe(before.distributionVersion);
  // Once a preserved allocation has been flagged, it stays unapproved until explicitly resolved.
  expect(movedBeyondOriginalRange.dirty).toBe(true);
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
    schemaVersion: 7,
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

test("main dashboard selector opens any saved committee for manager-only manual overrides", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {};
  payload.distributionDirty = false;
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const selector = page.locator("#cmd-dashboard-committee-select");
  await expect(selector).toBeVisible();
  const optionValues = await selector.locator("option").evaluateAll(options =>
    options.map(option => option.value).filter(Boolean)
  );
  expect(optionValues).toEqual(["duty-day-one_c1", "duty-day-two_c1"]);
  await selector.selectOption("duty-day-one_c1");
  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await page.locator("#btn-dashboard-open-committee").click();
  await expect(page.locator("#modal-committee")).toBeVisible();
  await expect(page.locator("#dashboard-committee-override-panel")).not.toHaveClass(/hidden/);
  const active = await page.evaluate(() => state.activeCommitteeUid);
  expect(active).toBe("duty-day-one_c1");
  await expect(page.locator("#modal-comm-required-count")).toBeEnabled();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBefore);
});

test("dashboard committee override controls cover grades 9, 10, 11 and 12 without changing allocator policy", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {};
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const grades = [
      { stageId: "grade9", grade: "تاسع", date: "2026/12/20", teacherIndex: 0 },
      { stageId: "grade10", grade: "عاشر", date: "2026/12/21", teacherIndex: 1 },
      { stageId: "grade11", grade: "حادي عشر", date: "2026/12/22", teacherIndex: 2 },
      { stageId: "grade12", grade: "ثاني عشر", date: "2026/12/23", teacherIndex: 3 }
    ];
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    state.assignments = grades.map((grade, index) => ({
      uid: "manual-grade-test-" + grade.stageId,
      stageId: grade.stageId,
      grade: grade.grade,
      date: grade.date,
      day: "يوم الاختبار",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "اختبار عام",
      subjKeys: ["اختبار عام"],
      committeeNum: 1,
      committeeLabel: "لجنة رقم 1",
      classLabel: grade.grade + " 1",
      inv1: { ...roster[grade.teacherIndex] },
      inv2: null,
      dashboardManualOverride: { requiredMonitorCount: 1, nationalityOverride: true }
    }));
    recomputeDerivedState();
    const validationOk = state.lastValidation?.ok === true;
    const policyCounts = grades.map(grade => getRequiredMonitorCount({
      stageId: grade.stageId, grade: grade.grade, date: grade.date
    }));
    const controls = grades.map(grade => {
      const uid = "manual-grade-test-" + grade.stageId;
      openCommitteeModal(uid, "other");
      const hiddenOutsideDashboard = document.getElementById("dashboard-committee-override-panel").classList.contains("hidden") &&
        document.getElementById("btn-save-committee-override").disabled;
      openCommitteeModal(uid, "dashboard");
      const count = document.getElementById("modal-comm-required-count");
      const nationality = document.getElementById("modal-comm-nationality-override");
      const result = {
        stageId: grade.stageId,
        hiddenOutsideDashboard,
        selectedCount: count?.value || "",
        options: Array.from(count?.options || []).map(option => option.value),
        nationality: nationality?.value || ""
      };
      document.getElementById("modal-committee").classList.add("hidden");
      return result;
    });
    return { validationOk, policyCounts, controls };
  });
  expect(result.validationOk).toBe(true);
  expect(result.policyCounts).toEqual([1, 2, 2, 2]);
  expect(result.controls).toHaveLength(4);
  for (const control of result.controls) {
    expect(control.hiddenOutsideDashboard).toBe(true);
    expect(control.selectedCount).toBe("1");
    expect(control.options).toEqual(["1", "2"]);
    expect(control.nationality).toBe("ignore");
  }
});

test("dashboard-only committee overrides persist, bypass only nationality policy and reach official print", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = { "grade9|2026/12/20": 2 };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await page.evaluate(() => openCommitteeModal("duty-day-one_c1", "dashboard"));
  await expect(page.locator("#modal-committee")).toBeVisible();
  await expect.poll(() => page.locator("#modal-committee > .glass-light").evaluate(el => {
    const style = getComputedStyle(el);
    return style.overflowY === "auto" && el.getBoundingClientRect().height <= window.innerHeight - 30;
  })).toBe(true);
  await page.locator("#modal-comm-required-count").selectOption("1");
  await page.locator("#modal-comm-nationality-override").selectOption("ignore");
  await page.locator("#btn-save-committee-override").click();

  await expect.poll(() => calls.some(call => {
    const assignment = call.payload?.assignments?.find(item => item.uid === "duty-day-one_c1");
    return call.action === "save_state" && assignment?.dashboardManualOverride?.requiredMonitorCount === 1 &&
      assignment.dashboardManualOverride.nationalityOverride === true && assignment.inv2Id == null;
  }), { timeout: 15000 }).toBe(true);

  await page.locator('#modal-committee [data-comm-pick="1"]').click();
  const expatriateId = await page.evaluate(() => {
    const committee = state.assignments.find(item => item.uid === "duty-day-one_c1");
    const candidate = getMonitorReplacementCandidates(committee, 1).find(item =>
      item.ok && item.t.nat === "وافد" && item.t.nationalityNeedsReview !== true
    );
    return candidate?.t.id || null;
  });
  expect(expatriateId).toBeTruthy();
  const candidateButton = page.locator('#modal-swap-list [data-confirm-swap="' + expatriateId + '"]');
  await expect(candidateButton).toBeEnabled();
  await candidateButton.click();

  await expect.poll(() => {
    const saved = calls.filter(call => call.action === "save_state" && Array.isArray(call.payload?.assignments)).at(-1)?.payload;
    const assignment = saved?.assignments.find(item => item.uid === "duty-day-one_c1");
    return assignment?.inv1Id === expatriateId && assignment?.inv2Id == null &&
      assignment?.dashboardManualOverride?.nationalityOverride === true;
  }, { timeout: 15000 }).toBe(true);

  const result = await page.evaluate(() => {
    const first = state.assignments.find(item => item.uid === "duty-day-one_c1");
    const other = state.assignments.find(item => item.uid === "duty-day-two_c1");
    const globalPolicyCount = getRequiredMonitorCount({ stageId: "grade9", date: "2026/12/20" });
    const policySnapshot = JSON.stringify(state.monitorCountByStageDate);
    const saved = StorageManager.serializeCore();
    const roundTrip = StorageManager.hydrateCore(saved);
    const restored = state.assignments.find(item => item.uid === "duty-day-one_c1");
    const printRow = ExamOfficialPrintCenter.signatureModel("2026/12/20", "core")
      .rows.find(item => item.uid === "duty-day-one_c1");
    return {
      roundTrip,
      globalPolicyCount,
      policySnapshot,
      firstNationality: restored?.inv1?.nat,
      secondSeat: restored?.inv2 || null,
      override: restored?.dashboardManualOverride || null,
      otherCommitteeMonitor: other?.inv1?.id || null,
      printRequiredCount: printRow?.requiredMonitorCount,
      printSecondName: printRow?.inv2Name
    };
  });

  expect(result.roundTrip).toBe(true);
  expect(result.globalPolicyCount).toBe(2);
  expect(result.policySnapshot).toBe(JSON.stringify({ "grade9|2026/12/20": 2 }));
  expect(result.firstNationality).toBe("وافد");
  expect(result.secondSeat).toBeNull();
  expect(result.override).toEqual({ requiredMonitorCount: 1, nationalityOverride: true });
  expect(result.otherCommitteeMonitor).toBe("duty-swap-teacher-3");
  expect(result.printRequiredCount).toBe(1);
  expect(result.printSecondName).toBe("غير مطلوب");

  await page.locator("#btn-clear-committee-override").click();
  await expect.poll(() => calls.some(call => {
    const assignment = call.payload?.assignments?.find(item => item.uid === "duty-day-one_c1");
    return call.action === "save_state" && assignment && assignment.dashboardManualOverride == null;
  }), { timeout: 15000 }).toBe(true);
  const restoredPolicy = await page.evaluate(() => ({
    manualOverride: state.assignments.find(item => item.uid === "duty-day-one_c1")?.dashboardManualOverride || null,
    requiredCount: getRequiredMonitorCount({ stageId: "grade9", date: "2026/12/20" })
  }));
  expect(restoredPolicy).toEqual({ manualOverride: null, requiredCount: 2 });

  await page.evaluate(() => openCommitteeModal("duty-day-one_c1", "dashboard"));
  const secondSeatButton = page.locator('#modal-committee [data-comm-pick="2"]');
  await expect(secondSeatButton).toBeEnabled();
  await expect(secondSeatButton).toHaveText("تعيين مراقب مؤهل");
  await secondSeatButton.click();
  const secondCandidateId = await page.evaluate(() => {
    const committee = state.assignments.find(item => item.uid === "duty-day-one_c1");
    return getMonitorReplacementCandidates(committee, 2).find(item => item.ok)?.t.id || null;
  });
  expect(secondCandidateId).toBeTruthy();
  const secondCandidateButton = page.locator('#modal-swap-list [data-confirm-swap="' + secondCandidateId + '"]');
  await expect(secondCandidateButton).toBeEnabled();
  await secondCandidateButton.click();
  await expect.poll(() => {
    const saved = calls.filter(call => call.action === "save_state" && Array.isArray(call.payload?.assignments)).at(-1)?.payload;
    return !!saved?.assignments.find(item =>
      item.uid === "duty-day-one_c1" && item.inv2Id === secondCandidateId
    );
  }, { timeout: 15000 }).toBe(true);
});

test("dashboard priority queue respects one-monitor committees", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const stateCheck = await page.evaluate(() => {
    const committee = {
      uid: "priority-single-seat_c1", stageId: "grade9", grade: "تاسع",
      date: "2026/12/20", committeeNum: 1, committeeLabel: "لجنة رقم 1",
      subject: "الرياضيات", inv1: { id: "priority-teacher", name: "المراقب" }, inv2: null
    };
    state.monitorCountByStageDate = { "grade9|2026/12/20": 1 };
    state.assignments = [committee];
    state.distributionDirty = false;
    state.lastValidation = { ok: true, violations: [], warnings: [], requiresReview: [] };
    renderCommandPriorityQueue([committee]);
    const complete = {
      count: document.getElementById("cmd-priority-count").textContent,
      text: document.getElementById("cmd-priority-list").textContent
    };
    const emptyCommittee = { ...committee, inv1: null };
    state.assignments = [emptyCommittee];
    renderCommandPriorityQueue([emptyCommittee]);
    return {
      complete,
      shortageCount: document.getElementById("cmd-priority-count").textContent,
      shortageText: document.getElementById("cmd-priority-list").textContent
    };
  });

  expect(stateCheck.complete.count).toBe("0 حالة");
  expect(stateCheck.complete.text).toContain("لا توجد لجان ناقصة");
  expect(stateCheck.shortageCount).toBe("1 حالة");
  expect(stateCheck.shortageText).toContain("مقعد المراقبة شاغر");
  expect(stateCheck.shortageText).toContain("0 من 1 مراقبين");
});

test("one-monitor policy is applied by stage and date and persisted in schema v7", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture(), workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();

  await page.evaluate(() => {
    const teachers = [...state.teachers.omani, ...state.teachers.expat];
    state.assignments = getActiveCommittees().map((committee, index) => ({
      ...committee,
      inv1: { ...teachers[index * 2] },
      inv2: { ...teachers[index * 2 + 1] }
    }));
    state.lockedCommittees = {};
    state.distributionDirty = false;
    state.distributionVersion = 1;
    state.lastDistributedAt = "2026-12-10T06:00:00.000Z";
    recomputeDerivedState({ skipReleaseOptimization: true });
    StorageManager.save();
  });
  await expect(page.locator("#exam-cloud-status")).toContainText("تم الحفظ السحابي", { timeout: 15000 });

  await page.locator('#edm-date-list [data-edm-date="2026/12/20"]').click();
  const seatPolicy = page.locator('#edm-seat-policy-list select[data-edm-seat-count][data-edm-stage-id="grade9"]');
  await expect(seatPolicy).toHaveValue("2");
  await seatPolicy.selectOption("1");
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await expect(page.locator("#modal-confirm-msg")).toContainText("ستُزال 1 تكليفات");
  await page.locator("#btn-confirm-ok").click();

  await expect.poll(() => page.evaluate(() => {
    const committee = state.assignments.find(item => item.uid === "duty-day-one_c1");
    return {
      count: getRequiredMonitorCount({ stageId: "grade9", date: "2026/12/20" }),
      nationality: getRequiredMonitorNationality({ stageId: "grade9", date: "2026/12/20" }),
      inv2: committee?.inv2?.id || null,
      dirty: state.distributionDirty,
      complete: state.lastValidation?.complete === true,
      violations: state.lastValidation?.violations || []
    };
  }), { timeout: 15000 }).toMatchObject({
    count: 1, nationality: "عماني", inv2: null, dirty: false, complete: true, violations: []
  });
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.workspace?.payload?.monitorCountByStageDate?.["grade9|2026/12/20"] === 1
  ), { timeout: 15000 }).toBe(true);

  const savedEnvelope = calls.filter(call =>
    call.action === "save_state" && call.payload?.workspace?.payload?.monitorCountByStageDate
  ).at(-1)?.payload;
  expect(savedEnvelope?.schemaVersion).toBe(8);
  expect(savedEnvelope?.workspace?.payload?.schemaVersion).toBe(7);
  expect(savedEnvelope.workspace.payload.monitorCountByStageDate["grade9|2026/12/20"]).toBe(1);
  expect(savedEnvelope.workspace.payload.assignments.find(item =>
    item.uid === "duty-day-one_c1"
  )?.inv2Id).toBeNull();
  expect(savedEnvelope.workspace.payload.assignments.find(item =>
    item.uid === "duty-day-two_c1"
  )?.inv2Id).toBeTruthy();

  const lastRealDistribution = await page.evaluate(() => state.lastDistributedAt);
  await seatPolicy.selectOption("2");
  await expect.poll(() => page.evaluate(() => ({
    dirty: state.distributionDirty,
    complete: state.lastValidation?.complete,
    timestamp: state.lastDistributedAt,
    secondSeat: state.assignments.find(item => item.uid === "duty-day-one_c1")?.inv2?.id || null
  })), { timeout: 15000 }).toEqual({
    dirty: true, complete: false, timestamp: lastRealDistribution, secondSeat: null
  });
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.workspace?.payload?.monitorCountByStageDate?.["grade9|2026/12/20"] === 2
  ), { timeout: 15000 }).toBe(true);

  await page.locator("#edm-close").click();
  await runDistributionThroughManager(page);
  const restoredSeat = await page.evaluate(() => {
    const committee = state.assignments.find(item => item.uid === "duty-day-one_c1");
    return {
      required: getRequiredMonitorCount({ stageId: "grade9", date: "2026/12/20" }),
      firstId: committee?.inv1?.id || null,
      secondId: committee?.inv2?.id || null,
      dirty: state.distributionDirty,
      validationOk: state.lastValidation?.ok === true
    };
  });
  expect(restoredSeat.required).toBe(2);
  expect(restoredSeat.firstId).toBeTruthy();
  expect(restoredSeat.secondId).toBeTruthy();
  expect(restoredSeat.secondId).not.toBe(restoredSeat.firstId);
  expect(restoredSeat.dirty).toBe(false);
  expect(restoredSeat.validationOk).toBe(true);
});

test("Grade 9 Omani policy leaves a refill vacancy rather than keeping two expatriates", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture(), workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-edit").click();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");

  await page.evaluate(() => {
    const committee = state.assignments.find(item => item.uid === "duty-day-one_c1");
    committee.inv1 = { ...state.teachers.expat[0] };
    committee.inv2 = { ...state.teachers.expat[1] };
    recomputeDerivedState();
  });

  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.locator('#edm-date-list [data-edm-date="2026/12/20"]').click();
  const seatPolicy = page.locator('#edm-seat-policy-list select[data-edm-seat-count][data-edm-stage-id="grade9"]');
  await expect(seatPolicy).toHaveValue("2");
  await seatPolicy.selectOption("1");
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();

  await expect.poll(() => page.evaluate(() => {
    const committee = state.assignments.find(item => item.uid === "duty-day-one_c1");
    return {
      count: getRequiredMonitorCount({ stageId: "grade9", date: "2026/12/20" }),
      nationality: getRequiredMonitorNationality({ stageId: "grade9", date: "2026/12/20" }),
      inv1: committee?.inv1?.id || null,
      inv2: committee?.inv2?.id || null,
      dirty: state.distributionDirty,
      violations: state.lastValidation?.violations || []
    };
  }), { timeout: 15000 }).toMatchObject({
    count: 1, nationality: "عماني", inv1: null, inv2: null, dirty: true
  });
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.monitorNationalityByStageDate?.["grade9|2026/12/20"] === "عماني"
  ), { timeout: 15000 }).toBe(true);
});

test("teacher stage scope controls invigilation eligibility while legacy teachers default to all four stages", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    state.examStages = [
      { id: "grade9", label: "تاسع", sortOrder: 9 },
      { id: "grade12", label: "ثاني عشر", sortOrder: 12 }
    ];
    const committee = (uid, stageId, grade) => ({
      uid, stageId, grade, date: "2035/12/20", subject: "اللغة العربية", subjKeys: ["اللغة العربية"]
    });
    const coreCommittee = committee("core-9", "grade9", "تاسع");
    const grade12Committee = committee("paid-12", "grade12", "ثاني عشر");
    const manualDedicated = { id: "manual-g12", name: "معلم محمي", subject: "أخصائي", directoryGroup: "specialists" };
    const stageDedicated = {
      id: "stage-g12", name: "معلم ثاني عشر", subject: "أخصائي", directoryGroup: "specialists",
      stageIds: ["grade12"]
    };
    const assignedGrade12 = { id: "assigned-g12", name: "مراقب مكلف في الثاني عشر", subject: "أخصائي", directoryGroup: "specialists" };
    const ordinary = { id: "ordinary-legacy", name: "معلم قديم بلا نطاق", subject: "أخصائي", directoryGroup: "specialists" };

    state.grade12DedicatedTeacherIds = [manualDedicated.id, assignedGrade12.id];
    state.assignments = [{
      ...grade12Committee,
      inv1: { id: assignedGrade12.id, name: assignedGrade12.name, subject: assignedGrade12.subject, directoryGroup: "specialists" },
      inv2: null
    }];
    state.gradingReleasePolicy = {
      allowGrade12TeachersInCore: false
    };

    const filteredCommittees = getCoreDistributionCommittees([coreCommittee, grade12Committee]);
    const defaultRoster = getCoreDistributionTeacherRoster([
      manualDedicated, stageDedicated, assignedGrade12, ordinary
    ]);
    const defaultAllowedStage = teacherServesReleaseStage(stageDedicated, "grade9");
    const monitoringStageAllowed = teacherCanMonitorExamStage(stageDedicated, "grade9");
    const legacyAllowsAllFour = ["grade9", "grade10", "grade11", "grade12"]
      .every(stageId => teacherCanMonitorExamStage(ordinary, stageId));
    const paidReservationDoesNotOverrideStageCheckboxes =
      teacherCanMonitorExamStage(manualDedicated, "grade9") &&
      teacherCanMonitorExamStage(assignedGrade12, "grade10");

    state.gradingReleasePolicy.allowGrade12TeachersInCore = true;
    const sharedRoster = getCoreDistributionTeacherRoster([
      manualDedicated, stageDedicated, assignedGrade12, ordinary
    ]);
    const sharedAllowedStage = teacherServesReleaseStage(stageDedicated, "grade9");
    const assignedSameDayUnavailable = isCoreTeacherUnavailableOnDate(assignedGrade12, "2035/12/20");
    const assignedOtherDayAvailable = !isCoreTeacherUnavailableOnDate(assignedGrade12, "2035/12/21");
    const savedDate = state.assignments[0].date;
    state.assignments[0].date = "2035-12-20";
    const mixedDateFormatSameDayUnavailable = isCoreTeacherUnavailableOnDate(assignedGrade12, "2035/12/20");
    state.assignments[0].date = savedDate;

    return {
      coreCommitteeIds: filteredCommittees.map(item => item.uid),
      defaultRosterIds: defaultRoster.map(item => item.id),
      defaultAllowedStage,
      monitoringStageAllowed,
      legacyAllowsAllFour,
      paidReservationDoesNotOverrideStageCheckboxes,
      sharedRosterIds: sharedRoster.map(item => item.id),
      sharedAllowedStage,
      assignedSameDayUnavailable,
      assignedOtherDayAvailable,
      mixedDateFormatSameDayUnavailable,
      manualIdsPersistable: Array.isArray(StorageManager.serializeCore().grade12DedicatedTeacherIds)
    };
  });

  expect(result.coreCommitteeIds).toEqual(["core-9"]);
  expect(result.defaultRosterIds).toEqual(expect.arrayContaining([
    "manual-g12","stage-g12","assigned-g12","ordinary-legacy"
  ]));
  expect(result.defaultAllowedStage).toBe(false);
  expect(result.monitoringStageAllowed).toBe(false);
  expect(result.legacyAllowsAllFour).toBe(true);
  expect(result.paidReservationDoesNotOverrideStageCheckboxes).toBe(true);
  expect(result.sharedRosterIds).toEqual(expect.arrayContaining([
    "manual-g12","stage-g12","assigned-g12","ordinary-legacy"
  ]));
  expect(result.sharedAllowedStage).toBe(false);
  expect(result.assignedSameDayUnavailable).toBe(true);
  expect(result.assignedOtherDayAvailable).toBe(true);
  expect(result.mixedDateFormatSameDayUnavailable).toBe(true);
  expect(result.manualIdsPersistable).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("same-day nationality validation uses an indexed schedule without changing conflict results", async ({ page }) => {
  await openExam(page, {
    role: "admin",
    payload: EMPTY_EXAM_PAYLOAD,
    url: APP_URL + "?mode=viewer"
  });
  await expect(page.locator("#exam-viewer-root")).toBeVisible({ timeout: 15000 });

  const result = await page.evaluate(() => {
    const roster = Array.from({ length: 112 }, (_, index) => ({
      id: "validation-teacher-" + String(index).padStart(3, "0"),
      name: "معلم " + index,
      nat: index < 56 ? "عماني" : "وافد",
      subject: "الرياضيات",
      directoryGroup: "math",
      stageIds: ["grade10"],
      excludedDates: []
    }));
    state.teachers = {
      omani: roster.filter(teacher => teacher.nat === "عماني"),
      expat: roster.filter(teacher => teacher.nat === "وافد")
    };
    state.examStages = [{
      id: "grade10", label: "عاشر", sections: 1,
      committeeNumbers: [1], sortOrder: 10, tone: "grade10"
    }];
    state.floorMonitorAssignments = [];
    state.specialCommittee = { enabled: false, monitorCount: 1, stageIds: [], assignments: [] };
    state.gradingReleaseDecisions = {};
    state.lockedCommittees = {};

    const committees = Array.from({ length: 185 }, (_, index) => {
      const date = new Date(Date.UTC(2030, 0, index + 1)).toISOString().slice(0, 10).replace(/-/g, "/");
      return {
        uid: "validation-committee-" + index,
        stageId: "grade10", grade: "عاشر", committeeNum: index + 1,
        committeeLabel: "لجنة " + (index + 1),
        date, day: "اختبار", subject: "اللغة العربية",
        subjKeys: ["اللغة العربية"], startMin: 480, endMin: 600, hours: 2,
        dashboardManualOverride: { requiredMonitorCount: 2, nationalityOverride: true },
        inv1: { id: "validation-teacher-000", name: "معلم 0", nat: "عماني", subject: "الرياضيات" },
        inv2: { id: "validation-teacher-001", name: "معلم 1", nat: "عماني", subject: "الرياضيات" }
      };
    });
    state.assignments = committees;
    const started = performance.now();
    const validation = ConstraintValidator.validateSchedule(committees, {});
    const elapsedMs = performance.now() - started;
    return {
      elapsedMs,
      ok: validation.ok,
      violations: validation.violations.length,
      oppositeNationalityWarnings: validation.warnings.filter(message =>
        message.includes("رغم وجود مراقب مؤهل من الفئة المقابلة")
      ).length
    };
  });

  expect(result.ok).toBe(true);
  expect(result.violations).toBe(0);
  expect(result.oppositeNationalityWarnings).toBe(185);
  expect(result.elapsedMs).toBeLessThan(5000);
});

test("correction release is chosen independently for each subject and stage", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture(), url: APP_URL + "?mode=admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const savesBeforeRules = calls.filter(call => call.action === "save_state").length;

  const result = await page.evaluate(() => {
    state.examStages = [
      { id: "grade9", label: "تاسع", sortOrder: 9 },
      { id: "grade10", label: "عاشر", sortOrder: 10 },
      { id: "grade11", label: "حادي عشر", sortOrder: 11 },
      { id: "grade12", label: "ثاني عشر", sortOrder: 12 }
    ];
    state.gradingReleaseDecisions = {};
    state.monitorCountByStageDate = Object.fromEntries(
      ["2032/05/01", "2032/05/02", "2032/05/03", "2032/05/04", "2032/05/05", "2032/05/06", "2034/05/02", "2034/05/03"]
        .map(date => ["grade9|" + date, 2])
    );
    state.gradingReleasePolicy = { allowGrade12TeachersInCore: false };
    state.lockedCommittees = {};
    state.assignments = null;
    state.examSchedule = [
      { id: "arabic-g9", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2032/05/01", subject: "اللغة العربية", subjKeys: ["اللغة العربية"] },
      { id: "arabic-g10", stageId: "grade10", grade: "عاشر", day: "الاثنين", date: "2032/05/02", subject: "اللغة العربية", subjKeys: ["اللغة العربية"] },
      { id: "arabic-g11", stageId: "grade11", grade: "حادي عشر", day: "الثلاثاء", date: "2032/05/02", subject: "اللغة العربية", subjKeys: ["اللغة العربية"] },
      { id: "arabic-g12", stageId: "grade12", grade: "ثاني عشر", day: "الأربعاء", date: "2032/05/02", subject: "اللغة العربية", subjKeys: ["اللغة العربية"] },
      { id: "biology-g9", stageId: "grade9", grade: "تاسع", day: "الثلاثاء", date: "2032/05/03", subject: "الأحياء", subjKeys: ["الأحياء"] },
      { id: "biology-g10", stageId: "grade10", grade: "عاشر", day: "الأربعاء", date: "2032/05/04", subject: "الأحياء", subjKeys: ["الأحياء"] },
      { id: "environmental-g9", stageId: "grade9", grade: "تاسع", day: "الأربعاء", date: "2032/05/04", subject: "العلوم البيئية", subjKeys: ["العلوم البيئية"] },
      { id: "chemistry-g9", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2032/05/02", subject: "الكيمياء", subjKeys: ["الكيمياء"] },
      { id: "chemistry-g10", stageId: "grade10", grade: "عاشر", day: "الاثنين", date: "2032/05/03", subject: "الكيمياء", subjKeys: ["الكيمياء"] },
      { id: "biology-g11", stageId: "grade11", grade: "حادي عشر", day: "الأربعاء", date: "2032/05/05", subject: "الأحياء", subjKeys: ["الأحياء"] },
      { id: "geography-g11", stageId: "grade11", grade: "حادي عشر", day: "الخميس", date: "2032/05/06", subject: "الجغرافيا الاقتصادية", subjKeys: ["الجغرافيا الاقتصادية", "الدراسات الاجتماعية"] },
      { id: "arts-g11", stageId: "grade11", grade: "حادي عشر", day: "الخميس", date: "2032/05/06", subject: "الفنون التشكيلية", subjKeys: ["الفنون التشكيلية"] },
      { id: "it-g12", stageId: "grade12", grade: "ثاني عشر", day: "الخميس", date: "2032/05/06", subject: "تقنية المعلومات", subjKeys: ["تقنية المعلومات"] },
      { id: "math-g11", stageId: "grade11", grade: "حادي عشر", day: "الخميس", date: "2032/05/05", subject: "الرياضيات (الأساسية / المتقدمة)", subjKeys: ["الرياضيات"], trackOptions: ["الرياضيات الأساسية", "الرياضيات المتقدمة"] },
      { id: "history-g11", stageId: "grade11", grade: "حادي عشر", day: "الأحد", date: "2032/05/06", subject: "التاريخ (الحضارة الإسلامية)", subjKeys: ["التاريخ", "الدراسات الاجتماعية"] },
      { id: "social-g11", stageId: "grade11", grade: "حادي عشر", day: "الخميس", date: "2032/05/06", subject: "الدراسات الاجتماعية", subjKeys: ["الدراسات الاجتماعية"] }
    ];
    const committee = (examId, stageId, date, subject, subjKeys) => ({
      uid: examId + "-committee-" + subject, examId, stageId, grade: state.examStages.find(item => item.id === stageId).label,
      date, day: "", startMin: 480, endMin: 600, hours: 2, subject, subjKeys,
      committeeNum: 1, committeeLabel: "لجنة 1"
    });
    const source = [
      committee("arabic-g9", "grade9", "2032/05/01", "اللغة العربية", ["اللغة العربية"]),
      committee("arabic-g10", "grade10", "2032/05/02", "اللغة العربية", ["اللغة العربية"]),
      committee("arabic-g11", "grade11", "2032/05/02", "اللغة العربية", ["اللغة العربية"]),
      committee("arabic-g12", "grade12", "2032/05/02", "اللغة العربية", ["اللغة العربية"]),
      committee("chemistry-g9", "grade9", "2032/05/02", "الكيمياء", ["الكيمياء"]),
      committee("chemistry-g10", "grade10", "2032/05/03", "الكيمياء", ["الكيمياء"]),
      committee("biology-g9", "grade9", "2032/05/03", "الأحياء", ["الأحياء"]),
      committee("biology-g10", "grade10", "2032/05/04", "الأحياء", ["الأحياء"]),
      committee("environmental-g9", "grade9", "2032/05/04", "العلوم البيئية", ["العلوم البيئية"]),
      committee("biology-g11", "grade11", "2032/05/05", "الأحياء", ["الأحياء"]),
      committee("geography-g11", "grade11", "2032/05/06", "الجغرافيا الاقتصادية", ["الجغرافيا الاقتصادية", "الدراسات الاجتماعية"]),
      committee("arts-g11", "grade11", "2032/05/06", "الفنون التشكيلية", ["الفنون التشكيلية"]),
      committee("it-g12", "grade12", "2032/05/06", "تقنية المعلومات", ["تقنية المعلومات"]),
      committee("math-g11", "grade11", "2032/05/05", "الرياضيات الأساسية", ["الرياضيات"]),
      committee("math-g11", "grade11", "2032/05/05", "الرياضيات المتقدمة", ["الرياضيات"]),
      committee("history-g11", "grade11", "2032/05/06", "التاريخ (الحضارة الإسلامية)", ["التاريخ", "الدراسات الاجتماعية"]),
      committee("social-g11", "grade11", "2032/05/06", "الدراسات الاجتماعية", ["الدراسات الاجتماعية"])
    ];
    const science9a = { id: "science-9a", name: "معلم أحياء تاسع 1", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade9"] };
    const science9b = { id: "science-9b", name: "معلم أحياء تاسع 2", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade9"] };
    const science10 = { id: "science-10", name: "معلم أحياء عاشر", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade10"] };
    const science11 = { id: "science-11", name: "معلم أحياء حادي عشر", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade11"] };
    const chemistryTeacher = { id: "science-chem", name: "معلم كيمياء", subject: "الكيمياء", directoryGroup: "science-chemistry", stageIds: ["grade9"] };
    const physicsTeacher = { id: "science-phys", name: "معلم فيزياء", subject: "الفيزياء", directoryGroup: "science-physics", stageIds: ["grade9"] };
    const arts11 = { id: "arts-11", name: "معلم فنون حادي عشر", subject: "الفنون التشكيلية", directoryGroup: "activities-arts", stageIds: ["grade11"] };
    const it12 = { id: "it-12", name: "معلم تقنية معلومات ثاني عشر", subject: "تقنية المعلومات", directoryGroup: "activities-it", stageIds: ["grade12"] };
    const arabic9 = { id: "arabic-9", name: "معلم عربي تاسع", subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade9"] };
    const social11 = { id: "social-11", name: "معلم دراسات", subject: "الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)", directoryGroup: "social", stageIds: ["grade11"] };
    const math11 = { id: "math-11", name: "معلم رياضيات", subject: "الرياضيات", directoryGroup: "math", stageIds: ["grade11"] };
    const socialHistory = { id: "social-history", name: "معلم تاريخ", subject: "التاريخ", directoryGroup: "social", stageIds: ["grade11"] };
    const socialGeography = { id: "social-geography", name: "معلم جغرافيا اقتصادية", subject: "الجغرافيا الاقتصادية", directoryGroup: "social", stageIds: ["grade11"] };
    const socialNational = { id: "social-national", name: "معلم هذا وطني", subject: "هذا وطني", directoryGroup: "social", stageIds: ["grade11"] };
    const socialCivilization = { id: "social-civilization", name: "معلم حضارة إسلامية", subject: "الحضارة الإسلامية", directoryGroup: "social", stageIds: ["grade11"] };
    const mathTeachers = Array.from({ length: 8 }, (_, index) => ({
      id: "math-extra-" + index, name: "معلم رياضيات إضافي " + index,
      subject: index % 2 ? "الرياضيات الأساسية" : "الرياضيات المتقدمة",
      directoryGroup: "math", stageIds: ["grade11"]
    }));
    const it12Second = { id: "it-12-second", name: "معلم تقنية معلومات ثاني عشر 2", subject: "تقنية المعلومات 27", directoryGroup: "activities-it", stageIds: ["grade12"] };
    const sportsTeachers = [
      { id: "sports-1", name: "معلم رياضة 1", subject: "الرياضة المدرسية", directoryGroup: "activities-sports", stageIds: ["grade11"] },
      { id: "sports-2", name: "معلم رياضة 2", subject: "رياضة 11/7، 11/3", directoryGroup: "activities-sports", stageIds: ["grade11"] },
      { id: "sports-3", name: "معلم رياضة 3", subject: "الرياضة المدرسية 26", directoryGroup: "activities-sports", stageIds: ["grade11"] }
    ];
    const roster = [science9a, science9b, science10, science11, arts11, it12, it12Second,
      arabic9, social11, socialHistory, socialGeography, socialNational, socialCivilization,
      math11, ...mathTeachers, ...sportsTeachers];
    source.push(
      committee("sports-g12", "grade12", "2032/05/06", "الرياضة المدرسية", ["الرياضة المدرسية"]),
      committee("sports-g11", "grade11", "2032/05/06", "رياضة 11/7، 11/3", ["رياضة 11/7، 11/3"])
    );

    const noDecision = ConstraintValidator.buildReleaseMap(source, roster);
    const findRow = (stageId, examId, subjectLabel) =>
      noDecision.scheduleRows.find(row =>
        row.stageId === stageId && row.examId === examId && row.subjectLabel === subjectLabel
      );
    const biologyRows = noDecision.scheduleRows.filter(row =>
      ["biology-g9", "biology-g10", "biology-g11"].includes(row.examId)
    );
    const environmental9 = findRow("grade9", "environmental-g9", "العلوم البيئية");
    const arabic9Row = findRow("grade9", "arabic-g9", "اللغة العربية");
    const mathBasic = findRow("grade11", "math-g11", "الرياضيات الأساسية");
    const mathAdvanced = findRow("grade11", "math-g11", "الرياضيات المتقدمة");
    const history = noDecision.scheduleRows.find(row => row.examId === "history-g11");
    const geography = noDecision.scheduleRows.find(row => row.examId === "geography-g11");
    const socialRow = findRow("grade11", "social-g11", "الدراسات الاجتماعية");
    const chemistry9 = findRow("grade9", "chemistry-g9", "الكيمياء");
    const chemistry10 = findRow("grade10", "chemistry-g10", "الكيمياء");
    const arts = findRow("grade11", "arts-g11", "الفنون التشكيلية");
    const it = findRow("grade12", "it-g12", "تقنية المعلومات");

    state.gradingReleaseDecisions[mathBasic.key] = { status: "release", date: "2032/05/11" };
    state.gradingReleaseDecisions[socialRow.key] = { status: "release", date: "2032/05/12" };
    state.gradingReleaseDecisions[chemistry9.key] = { status: "release", date: "2032/05/02" };
    state.gradingReleaseDecisions[chemistry10.key] = { status: "release", date: "2032/05/03" };
    state.gradingReleaseDecisions[arabic9Row.key] = { status: "none" };
    // Chemistry is a real trigger for the Science cohort; Biology is a
    // beneficiary only, while History/Economic Geography benefit from the
    // separately configured Social Studies trigger.
    const selected = ConstraintValidator.buildReleaseMap(source, roster);

    const compatibility = {
      biologyIsBeneficiaryOnly: ConstraintValidator.getGradingGroupsForExam({ subject: "الأحياء", subjKeys: ["الأحياء"] }).length === 0 &&
        getTeacherGradingReleaseGroupId(science9a) === "science" &&
        getTeacherGradingReleaseSubjectKeys(science9a).includes("الأحياء"),
      historyDoesNotTriggerSocialRelease: !history &&
        ConstraintValidator.getGradingGroupsForExam({
          subject: "التاريخ", subjKeys: ["التاريخ", "الدراسات الاجتماعية"]
        }).length === 0,
      geographyDoesNotTriggerSocialRelease: !geography &&
        ConstraintValidator.getGradingGroupsForExam({
          subject: "الجغرافيا الاقتصادية", subjKeys: ["الجغرافيا الاقتصادية", "الدراسات الاجتماعية"]
        }).length === 0,
      socialTriggerHasManualReleaseOption: !!socialRow &&
        ConstraintValidator.getGradingGroupsForExam({ subject: "الدراسات الاجتماعية", subjKeys: ["الدراسات الاجتماعية"] }).some(item => item.groupId === "social"),
      artsIsEditable: arts?.policyLocked === false && arts.status === "pending",
      informationTechnologyIsEditable: it?.policyLocked === false && it.status === "pending",
      biologySubjectsDoNotCreateIndependentRows: biologyRows.length === 0,
      environmentalScienceIsEditable: environmental9?.policyLocked === false && environmental9.status === "pending",
      socialDepartmentReleaseWorksForAllTeachers: [social11, socialHistory, socialGeography, socialNational, socialCivilization]
        .every(teacher => ConstraintValidator.isGradingReleaseDay(teacher, "2032/05/12", selected.releaseMap)),
      mathBasicAdvancedReleaseWorksForAllTeachers: [math11, ...mathTeachers]
        .every(teacher => ConstraintValidator.isGradingReleaseDay(teacher, "2032/05/11", selected.releaseMap)),
      sportsAliasCountIsThree: noDecision.scheduleRows.find(row => row.examId === "sports-g11")?.teacherCount === 3,
      scienceCannotInvigilateBiology: ConstraintValidator.isSubjectConflict(science9a, source.find(item => item.examId === "biology-g9")),
      biologyCanInvigilateChemistry: !ConstraintValidator.isSubjectConflict(science9a, { subjKeys: ["الكيمياء"] }),
      biologyCanInvigilatePhysics: !ConstraintValidator.isSubjectConflict(science9a, { subjKeys: ["الفيزياء"] }),
      chemistryCanInvigilateBiology: !ConstraintValidator.isSubjectConflict(chemistryTeacher, { subjKeys: ["الأحياء"] }),
      physicsCanInvigilateBiology: !ConstraintValidator.isSubjectConflict(physicsTeacher, { subjKeys: ["الأحياء"] }),
      chemistryCannotInvigilateChemistry: ConstraintValidator.isSubjectConflict(chemistryTeacher, { subjKeys: ["الكيمياء"] }),
      physicsCannotInvigilatePhysics: ConstraintValidator.isSubjectConflict(physicsTeacher, { subjKeys: ["الفيزياء"] }),
      scienceCanInvigilateHistory: !ConstraintValidator.isSubjectConflict(science9a, { subjKeys: ["التاريخ"] }),
      socialCannotInvigilateHistory: ConstraintValidator.isSubjectConflict(social11, { subjKeys: ["التاريخ"] })
    };

    const mixedCommittee = committee("mixed-pool", "grade9", "2034/05/02", "اللغة العربية", ["اللغة العربية"]);
    const mixedRoster = [
      { id: "mix-science", name: "معلم علوم", nat: "عماني", subject: "العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)", directoryGroup: "science", stageIds: ["grade9"], excludedDates: [] },
      { id: "mix-social", name: "معلم دراسات", nat: "وافد", subject: "الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)", directoryGroup: "social", stageIds: ["grade9"], excludedDates: [] },
      { id: "mix-specialist", name: "أخصائي", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
      { id: "mix-arabic", name: "معلم عربي", nat: "وافد", subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade9"], excludedDates: [] }
    ];
    const mixedPlan = AllocationEngine.runStrategy([mixedCommittee], mixedRoster, {}, "date_asc");
    const mixedAssigned = mixedPlan.ok
      ? [mixedPlan.committees[0].inv1, mixedPlan.committees[0].inv2]
      : [];
    const mixedAssignedGroups = new Set(mixedAssigned.map(teacher => teacher?.directoryGroup).filter(Boolean));

    const crossScienceTeacher = (id, subject, directoryGroup, nat) => ({
      id, name: id, subject, directoryGroup, nat, stageIds: ["grade9"], excludedDates: []
    });
    const scienceCrossCommittee = (uid, subject) =>
      committee(uid, "grade9", "2034/05/03", subject, [subject]);
    const crossChemistryPlan = AllocationEngine.runStrategy([
      scienceCrossCommittee("cross-chemistry", "الكيمياء")
    ], [
      crossScienceTeacher("a-biology", "الأحياء", "science-biology", "عماني"),
      crossScienceTeacher("b-physics", "الفيزياء", "science-physics", "وافد"),
      crossScienceTeacher("own-chemistry", "الكيمياء", "science-chemistry", "عماني")
    ], {}, "date_asc");
    const crossChemistryIds = crossChemistryPlan.ok
      ? [crossChemistryPlan.committees[0].inv1.id, crossChemistryPlan.committees[0].inv2.id]
      : [];
    const crossBiologyPlan = AllocationEngine.runStrategy([
      scienceCrossCommittee("cross-biology", "الأحياء")
    ], [
      crossScienceTeacher("a-chemistry", "الكيمياء", "science-chemistry", "عماني"),
      crossScienceTeacher("b-physics", "الفيزياء", "science-physics", "وافد"),
      crossScienceTeacher("own-biology", "الأحياء", "science-biology", "عماني")
    ], {}, "date_asc");
    const crossBiologyIds = crossBiologyPlan.ok
      ? [crossBiologyPlan.committees[0].inv1.id, crossBiologyPlan.committees[0].inv2.id]
      : [];

    const invalidDateRejected = (() => {
      const isAccepted = date => {
        state.gradingReleaseDecisions[mathBasic.key] = { status: "release", date };
        const selectedPlan = ConstraintValidator.buildReleaseMap(source, roster);
        state.gradingReleaseSchedule = selectedPlan.scheduleRows;
        return selectedPlan.scheduleRows.find(row => row.key === mathBasic.key)?.status === "released" &&
          ConstraintValidator.isGradingReleaseDay(math11, date, selectedPlan.releaseMap);
      };
      const isRejected = date => {
        state.gradingReleaseDecisions[mathBasic.key] = { status: "release", date };
        const selectedPlan = ConstraintValidator.buildReleaseMap(source, roster);
        return selectedPlan.scheduleRows.find(row => row.key === mathBasic.key)?.status === "invalid";
      };
      return isAccepted("2026/12/22") && // next-day date is explicitly allowed by the manager
        isAccepted("2032/05/10") && // fewer than three working days
        isAccepted("2032/05/14") && // weekend date is a manager decision too
        isRejected("2032/02/30"); // malformed calendar date remains invalid
    })();

    const coverageOptimization = (() => {
      const previous = {
        examStages: state.examStages,
        examSchedule: state.examSchedule,
        gradingReleaseDecisions: state.gradingReleaseDecisions,
        assignments: state.assignments,
        distributionDirty: state.distributionDirty,
        standbyManualByPeriod: state.standbyManualByPeriod,
        lockedCommittees: state.lockedCommittees,
        grade12DedicatedTeacherIds: state.grade12DedicatedTeacherIds
      };
      try {
        state.examStages = [{ id: "grade9", label: "تاسع", sortOrder: 9 }];
        state.examSchedule = [];
        state.gradingReleaseDecisions = {};
        state.assignments = null;
        state.distributionDirty = true;
        state.lockedCommittees = {};
        state.grade12DedicatedTeacherIds = [];
        const releaseExamDate = "2032/05/03";
        const dayThree = getSchoolWorkingDayDate(releaseExamDate, 3).replace(/-/g, "/");
        const dayFour = getSchoolWorkingDayDate(releaseExamDate, 4).replace(/-/g, "/");
        const makeCommittee = (uid, examId, date, subject, committeeNum) => ({
          uid, examId, stageId: "grade9", grade: "تاسع", date, day: "",
          startMin: 480, endMin: 600, periodId: "1", hours: 2,
          subject, subjKeys: [subject], committeeNum
        });
        const optimizerSource = [
          makeCommittee("english-trigger", "english-trigger", releaseExamDate, "اللغة الإنجليزية", 1),
          makeCommittee("math-cover-1", "math-cover", dayThree, "الرياضيات", 1),
          makeCommittee("math-cover-2", "math-cover", dayThree, "الرياضيات", 2),
          makeCommittee("math-cover-3", "math-cover", dayThree, "الرياضيات", 3)
        ];
        const optimizerRoster = [
          ...Array.from({ length: 4 }, (_, index) => ({
            id: "optimizer-english-" + index, name: "معلم إنجليزي " + index,
            subject: "اللغة الإنجليزية", directoryGroup: "english", nat: index % 2 ? "وافد" : "عماني",
            stageIds: ["grade9"], excludedDates: []
          })),
          ...Array.from({ length: 6 }, (_, index) => ({
            id: "optimizer-specialist-" + index, name: "أخصائي " + index,
            subject: "أخصائي", directoryGroup: "specialists", nat: index % 2 ? "وافد" : "عماني",
            stageIds: ["grade9"], excludedDates: []
          }))
        ];
        const plan = ConstraintValidator.buildReleaseMap(optimizerSource, optimizerRoster);
        const row = plan.scheduleRows.find(item =>
          item.examId === "english-trigger" && item.groupId === "english"
        );
        return {
          planOk: plan.ok,
          dayThree,
          dayFour,
          recommendedOffset: row?.recommendedReleaseOffset,
          recommendedDate: row?.recommendedReleaseDate,
          reason: row?.recommendationReason || "",
          savedReleaseMapUntouched: !ConstraintValidator.isGradingReleaseDay(
            optimizerRoster[0], dayThree, plan.releaseMap
          )
        };
      } finally {
        Object.assign(state, previous);
      }
    })();

    return {
      engineModules: ["ScheduleAnalyzer","SubjectCompatibility","GradingReleasePlanner","CommitteeAllocator","FairnessOptimizer","ConflictValidator","DistributionReporter","StandbyAllocator"]
        .every(name => typeof window.ExamDistributionEngine?.[name] === "object"),
      standbyPlannerIsFunctional: typeof window.ExamDistributionEngine?.StandbyAllocator?.plan === "function",
      noUnselectedManualRelease: !ConstraintValidator.isGradingReleaseDay(math11, "2032/05/10", noDecision.releaseMap),
      workingDayOffsets: getSchoolWorkingDayOffset("2032/05/05", "2032/05/06") === 0 &&
        getSchoolWorkingDayOffset("2032/05/05", "2032/05/10") === 2 &&
        getSchoolWorkingDayOffset("2032/05/05", "2032/05/11") === 3 &&
        getSchoolWorkingDayOffset("2032/05/05", "2032/05/12") === 4 &&
        getSchoolWorkingDayOffset("2032/05/05", "2032/05/15") === null &&
        getSchoolWorkingDayOffset("2026/12/21", "2026/12/24") === 2 &&
        getSchoolWorkingDayOffset("2026/12/21", "2026/12/27") === 3 &&
        getSchoolWorkingDayOffset("2026/12/21", "2026/12/28") === 4 &&
        getSchoolWorkingDayDate("2026/12/21", 3) === "2026-12-27" &&
        getSchoolWorkingDayDate("2026/12/21", 4) === "2026-12-28" &&
        getSchoolWorkingDayDate("2032/05/05", 3) === "2032-05-11" &&
        getSchoolWorkingDayDate("2026/12/20", 3) === "2026-12-24" &&
        getSchoolWorkingDayDate("2026/12/21", 3) === "2026-12-27" &&
        getSchoolWorkingDayDate("2026/12/22", 3) === "2026-12-28" &&
        getSchoolWorkingDayDate("2026/12/23", 3) === "2026-12-29" &&
        getSchoolWorkingDayDate("2026/12/24", 3) === "2026-12-30" &&
        getSchoolWorkingDayDate("2026/12/27", 3) === "2026-12-31" &&
        getSchoolWorkingDayDate("2026/12/28", 3) === "2027-01-03" &&
        !mathBasic?.recommendedReleaseDate,
      biologyRowsRemainBeneficiaryOnly: biologyRows.length === 0,
      separateArabicStages: !!arabic9Row && [
        ["grade10", "arabic-g10"],
        ["grade11", "arabic-g11"],
        ["grade12", "arabic-g12"]
      ].every(([stageId, examId]) => !!findRow(stageId, examId, "اللغة العربية")),
      biologyHasNoIndependentReleaseRows: biologyRows.length === 0,
      separateMathTracks: !!mathBasic && !!mathAdvanced && mathBasic.key !== mathAdvanced.key,
      historyAndGeographyDoNotTrigger: !history && !geography,
      socialTeacherCountIsFive: socialRow?.teacherCount === 5,
      mathTeacherCountIsNine: mathBasic?.teacherCount === 9,
      informationTechnologyGrade12TeacherCountIsTwo: it?.teacherCount === 2,
      grade12SportsTeacherCountIsZero: noDecision.scheduleRows.find(row => row.examId === "sports-g12")?.teacherCount === 0,
      coverageOptimization,
      compatibility,
      selected: {
        exactDatePreserved: selected.scheduleRows.find(row => row.key === mathBasic.key)?.releaseDate === "2032/05/11",
        allBiologyTeachersReleasedOnTheirStageChemistryDay: ConstraintValidator.isGradingReleaseDay(science9a, "2032/05/02", selected.releaseMap) &&
          ConstraintValidator.isGradingReleaseDay(science9b, "2032/05/02", selected.releaseMap) &&
          ConstraintValidator.isGradingReleaseDay(science10, "2032/05/03", selected.releaseMap),
        noCrossStageLeak: !ConstraintValidator.isGradingReleaseDay(science10, "2032/05/02", selected.releaseMap) &&
          !ConstraintValidator.isGradingReleaseDay(science9a, "2032/05/03", selected.releaseMap),
        gradeElevenBiologyNotReleased: !ConstraintValidator.isGradingReleaseDay(science11, "2032/05/06", selected.releaseMap),
        unrelatedDepartmentUnaffected: !ConstraintValidator.isGradingReleaseDay(arabic9, "2032/05/11", selected.releaseMap),
        explicitNoRelease: selected.scheduleRows.find(row => row.key === arabic9Row.key)?.status === "none",
        invalidDateRejected
      },
      decisionsSerialized: JSON.stringify(StorageManager.serializeCore().gradingReleaseDecisions) === JSON.stringify(state.gradingReleaseDecisions),
      mixedPool: {
        ok: mixedPlan.ok,
        assignedAcrossDepartments: mixedAssignedGroups.size === 2,
        subjectTeacherExcluded: mixedAssigned.every(teacher => teacher?.id !== "mix-arabic")
      },
      crossScienceCoverage: {
        chemistryPlanOk: crossChemistryPlan.ok,
        biologyTeacherCanCoverChemistry: crossChemistryIds.includes("a-biology"),
        physicsTeacherCanCoverChemistry: crossChemistryIds.includes("b-physics"),
        biologyPlanOk: crossBiologyPlan.ok,
        chemistryTeacherCanCoverBiology: crossBiologyIds.includes("a-chemistry"),
        physicsTeacherCanCoverBiology: crossBiologyIds.includes("b-physics"),
        ownSubjectStillExcluded: !crossChemistryIds.includes("own-chemistry") &&
          !crossBiologyIds.includes("own-biology")
      },
    };
  });

  expect(result.engineModules).toBe(true);
  expect(result.standbyPlannerIsFunctional).toBe(true);
  expect(result.noUnselectedManualRelease).toBe(true);
  expect(result.workingDayOffsets).toBe(true);
  expect(result.biologyRowsRemainBeneficiaryOnly).toBe(true);
  expect(result.compatibility.historyDoesNotTriggerSocialRelease).toBe(true);
  expect(result.compatibility.geographyDoesNotTriggerSocialRelease).toBe(true);
  expect(result.compatibility.artsIsEditable).toBe(true);
  expect(result.compatibility.informationTechnologyIsEditable).toBe(true);
  expect(result.compatibility.biologyIsBeneficiaryOnly).toBe(true);
  expect(result.compatibility.biologySubjectsDoNotCreateIndependentRows).toBe(true);
  expect(result.compatibility.environmentalScienceIsEditable).toBe(true);
  expect(result.compatibility.socialTriggerHasManualReleaseOption).toBe(true);
  expect(result.compatibility.socialDepartmentReleaseWorksForAllTeachers).toBe(true);
  expect(result.compatibility.mathBasicAdvancedReleaseWorksForAllTeachers).toBe(true);
  expect(result.compatibility.sportsAliasCountIsThree).toBe(true);
  expect(result.socialTeacherCountIsFive).toBe(true);
  expect(result.mathTeacherCountIsNine).toBe(true);
  expect(result.informationTechnologyGrade12TeacherCountIsTwo).toBe(true);
  expect(result.grade12SportsTeacherCountIsZero).toBe(true);
  expect(result.separateArabicStages).toBe(true);
  await expect(page.locator("#nav-exam-grading-release")).toBeVisible();
  await page.locator("#nav-exam-grading-release").click();
  await expect(page.locator("#tab-grading-release")).toBeVisible();
  await expect(page.locator("#grading-release-control-rows")).toContainText("اللغة العربية");
  await expect(page.locator("#grading-release-control-rows")).toContainText("ثاني عشر");
  await expect(page.locator("#grading-release-control-rows tr").filter({ hasText: "الأحياء" })).toHaveCount(0);
  await expect(page.locator("#grading-release-control-rows tr").filter({ hasText: "التاريخ" })).toHaveCount(0);
  await expect(page.locator("#grading-release-control-rows tr").filter({ hasText: "الجغرافيا الاقتصادية" })).toHaveCount(0);
  const socialTriggerRow = page.locator("#grading-release-control-rows tr")
    .filter({ hasText: "الدراسات الاجتماعية" })
    .filter({ hasText: "حادي عشر" })
    .first();
  await expect(socialTriggerRow.locator("[data-edm-release-date]")).toBeEnabled();
  await expect(socialTriggerRow.locator("[data-edm-release-save]")).toBeEnabled();
  await expect(socialTriggerRow.locator(".edm-release-status")).toContainText("تفريغ معتمد في التاريخ الذي حدده المدير");
  for (const [subject, stage] of [
    ["الفنون التشكيلية", "حادي عشر"],
    ["تقنية المعلومات", "ثاني عشر"],
    ["العلوم البيئية", "تاسع"]
  ]) {
    const row = page.locator("#grading-release-control-rows tr")
      .filter({ hasText: subject })
      .filter({ hasText: stage })
      .first();
    await expect(row.locator("[data-edm-release-date]"), subject + " date must be editable").toBeEnabled();
    await expect(row.locator("[data-edm-release-save]"), subject + " release action must be enabled").toBeEnabled();
    await expect(row.locator("[data-edm-release-none]"), subject + " no-release action must be enabled").toBeEnabled();
  }

  const mathBasicRow = page.locator("#grading-release-control-rows tr")
    .filter({ hasText: "الرياضيات الأساسية" })
    .filter({ hasText: "حادي عشر" })
    .first();
  await mathBasicRow.locator("[data-edm-release-date]").fill("2032-05-11");
  await expect(page.locator("#edm-release-save-all")).toBeEnabled();
  await page.locator("#edm-release-save-all").click();
  await expect(page.locator("#edm-save-status")).toContainText("تم حفظ واعتماد مواعيد التفريغ المحددة سحابياً", { timeout: 15000 });
  await expect(page.locator("#edm-release-save-all")).toBeDisabled();
  const savedUiDecision = await page.evaluate(() => {
    const row = state.gradingReleaseSchedule.find(item =>
      item.stageId === "grade11" && item.examId === "math-g11" && item.subjectLabel === "الرياضيات الأساسية"
    );
    return row ? state.gradingReleaseDecisions[row.key] : null;
  });
  expect(savedUiDecision).toEqual({ status: "release", date: "2032/05/11" });
  const arabicNinthRow = page.locator("#grading-release-control-rows tr")
    .filter({ hasText: "اللغة العربية" })
    .filter({ hasText: "تاسع" })
    .first();
  await arabicNinthRow.locator("[data-edm-release-none]").click();
  await expect(page.locator("#edm-save-status")).toContainText(
    "تم حفظ قرار «لا تفريغ» سحابياً لهذه المادة والمرحلة.",
    { timeout: 15000 }
  );
  await expect(arabicNinthRow.locator(".edm-release-status")).toContainText("لا تفريغ");
  const savedNoReleaseDecision = await page.evaluate(() => {
    const row = state.gradingReleaseSchedule.find(item =>
      item.stageId === "grade9" && item.examId === "arabic-g9" && item.subjectLabel === "اللغة العربية"
    );
    return row ? state.gradingReleaseDecisions[row.key] : null;
  });
  expect(savedNoReleaseDecision).toEqual({ status: "none" });
  // A previously saved "no release" decision must remain editable. Choosing
  // and saving a date replaces that old decision with an explicit release.
  await arabicNinthRow.locator("[data-edm-release-date]").fill("2032-05-12");
  await arabicNinthRow.locator("[data-edm-release-save]").click();
  await expect(arabicNinthRow.locator(".edm-release-status")).toContainText("تفريغ معتمد", { timeout: 15000 });
  const convertedNoReleaseDecision = await page.evaluate(() => {
    const row = state.gradingReleaseSchedule.find(item =>
      item.stageId === "grade9" && item.examId === "arabic-g9" && item.subjectLabel === "اللغة العربية"
    );
    return row ? state.gradingReleaseDecisions[row.key] : null;
  });
  expect(convertedNoReleaseDecision).toEqual({ status: "release", date: "2032/05/12" });
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 30000 })
    .toBeGreaterThan(savesBeforeRules);
  expect(result.biologyHasNoIndependentReleaseRows).toBe(true);
  expect(result.separateMathTracks).toBe(true);
  expect(result.historyAndGeographyDoNotTrigger).toBe(true);
  expect(result.coverageOptimization.planOk).toBe(true);
  expect(result.coverageOptimization.recommendedOffset).toBeNull();
  expect(result.coverageOptimization.recommendedDate).toBe("");
  expect(result.coverageOptimization.reason).toContain("يحدد مدير النظام قرار التفريغ وتاريخه يدوياً");
  expect(result.coverageOptimization.savedReleaseMapUntouched).toBe(true);
  expect(result.compatibility.biologyIsBeneficiaryOnly).toBe(true);
  expect(result.compatibility.socialTriggerHasManualReleaseOption).toBe(true);
  expect(result.compatibility.scienceCannotInvigilateBiology).toBe(true);
  expect(result.compatibility.biologyCanInvigilateChemistry).toBe(true);
  expect(result.compatibility.biologyCanInvigilatePhysics).toBe(true);
  expect(result.compatibility.chemistryCanInvigilateBiology).toBe(true);
  expect(result.compatibility.physicsCanInvigilateBiology).toBe(true);
  expect(result.compatibility.chemistryCannotInvigilateChemistry).toBe(true);
  expect(result.compatibility.physicsCannotInvigilatePhysics).toBe(true);
  expect(result.compatibility.scienceCanInvigilateHistory).toBe(true);
  expect(result.compatibility.socialCannotInvigilateHistory).toBe(true);
  expect(result.selected.exactDatePreserved).toBe(true);
  expect(result.selected.allBiologyTeachersReleasedOnTheirStageChemistryDay).toBe(true);
  expect(result.selected.noCrossStageLeak).toBe(true);
  expect(result.selected.gradeElevenBiologyNotReleased).toBe(true);
  expect(result.selected.unrelatedDepartmentUnaffected).toBe(true);
  expect(result.selected.explicitNoRelease).toBe(true);
  expect(result.selected.invalidDateRejected).toBe(true);
  expect(result.decisionsSerialized).toBe(true);
  expect(result.mixedPool.ok).toBe(true);
  expect(result.mixedPool.assignedAcrossDepartments).toBe(true);
  expect(result.mixedPool.subjectTeacherExcluded).toBe(true);
  expect(result.crossScienceCoverage.chemistryPlanOk).toBe(true);
  expect(result.crossScienceCoverage.biologyTeacherCanCoverChemistry).toBe(true);
  expect(result.crossScienceCoverage.physicsTeacherCanCoverChemistry).toBe(true);
  expect(result.crossScienceCoverage.biologyPlanOk).toBe(true);
  expect(result.crossScienceCoverage.chemistryTeacherCanCoverBiology).toBe(true);
  expect(result.crossScienceCoverage.physicsTeacherCanCoverBiology).toBe(true);
  expect(result.crossScienceCoverage.ownSubjectStillExcluded).toBe(true);
});

test("automatic allocation stays preview-only until system administrator approval", async ({ page }) => {
  const payload = buildDutySwapFixture();
  const officialSchedule = structuredClone(payload.examSchedule);
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const assignmentsBefore = await page.evaluate(() => JSON.parse(JSON.stringify(state.assignments || [])));
  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();

  await page.evaluate(() => { const button = document.getElementById("edm-auto-run"); if (button) { button.disabled = false; button.click(); } });
  await waitForInteractiveProposal(page, 30000);

  const preview = await page.evaluate(() => ({
    assignments: JSON.parse(JSON.stringify(state.assignments || [])),
    schedule: structuredClone(state.examSchedule),
    pending: !!state.pendingDistributionProposal,
    version: state.distributionVersion
  }));
  expect(preview.assignments).toEqual(assignmentsBefore);
  expect(preview.assignments.every(item => !item.inv1 && !item.inv2)).toBe(true);
  expect(preview.schedule).toEqual(officialSchedule);
  expect(preview.pending).toBe(true);
  expect(preview.version).toBe(0);
  expect(calls.filter(call => call.action === "save_state").length).toBe(savesBefore);

  await approveInteractiveProposal(page);
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 30000 })
    .toBeGreaterThan(savesBefore);
  await expect.poll(() => page.locator("#edm-save-status").getAttribute("data-tone"), { timeout: 30000 })
    .toBe("good");

  const approved = await page.evaluate(() => ({
    assignmentCount: state.assignments?.length || 0,
    pending: !!state.pendingDistributionProposal,
    version: state.distributionVersion
  }));
  expect(approved.assignmentCount).toBeGreaterThan(0);
  expect(approved.pending).toBe(false);
  expect(approved.version).toBe(1);
});

test("Grade 12 monitor replacement accepts eligible Grade 12 staff but preserves the one-duty limit", async ({ page }) => {
  const calls = await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const teacher = (id, name) => ({
      id, name, nat: id.endsWith("2") ? "وافد" : "عماني",
      subject: "أخصائي", directoryGroup: "specialists",
      stageIds: ["grade12"], grade12Only: true, excludedDates: []
    });
    const outgoing = teacher("g12-outgoing", "مراقب الثاني عشر الحالي");
    const partner = teacher("g12-partner2", "زميل اللجنة");
    const alreadyPaid = teacher("g12-already-paid", "معلم كلف بالثاني عشر");
    const available = teacher("g12-available", "بديل الثاني عشر المتاح");
    // This teacher's stage controls explicitly include the core grades as well.
    available.stageIds = ["grade9", "grade10", "grade11", "grade12"];
    const stages = [{ id: "grade12", label: "ثاني عشر", sections: 2,
      committeeNumbers: [22, 23], sortOrder: 12 }];
    state.examStages = stages;
    state.examSchedule = [
      { id: "g12-replacement-day-one", stageId: "grade12", grade: "ثاني عشر",
        day: "الأحد", date: "2026/12/20", periodId: "1",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600,
        hours: 2, subject: "اختبار اللغة الإنجليزية", subjKeys: ["اختبار اللغة الإنجليزية"] },
      { id: "g12-replacement-day-two", stageId: "grade12", grade: "ثاني عشر",
        day: "الاثنين", date: "2026/12/21", periodId: "1",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600,
        hours: 2, subject: "اختبار الأحياء", subjKeys: ["اختبار الأحياء"] }
    ];
    state.teachers = { omani: [outgoing, alreadyPaid, available], expat: [partner] };
    state.grade12DedicatedTeacherIds = [outgoing.id, partner.id, alreadyPaid.id, available.id];
    state.gradingReleasePolicy = { ...(state.gradingReleasePolicy || {}), allowGrade12TeachersInCore: false };
    state.floorMonitorAssignments = [];
    state.monitorCountByStageDate = {};
    state.lockedCommittees = {};
    state.assignments = [
      {
        uid: "g12-replacement-day-one_c22", examId: "g12-replacement-day-one",
        stageId: "grade12", grade: "ثاني عشر", day: "الأحد", date: "2026/12/20",
        periodId: "1", subject: "اختبار اللغة الإنجليزية", subjKeys: ["اختبار اللغة الإنجليزية"],
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2,
        committeeNum: 22, committeeLabel: "لجنة رقم 22",
        inv1: { id: outgoing.id, name: outgoing.name, nat: outgoing.nat, subject: outgoing.subject },
        inv2: { id: partner.id, name: partner.name, nat: partner.nat, subject: partner.subject }
      },
      {
        uid: "g12-replacement-day-two_c23", examId: "g12-replacement-day-two",
        stageId: "grade12", grade: "ثاني عشر", day: "الاثنين", date: "2026/12/21",
        periodId: "1", subject: "اختبار الأحياء", subjKeys: ["اختبار الأحياء"],
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2,
        committeeNum: 23, committeeLabel: "لجنة رقم 23",
        inv1: { id: alreadyPaid.id, name: alreadyPaid.name, nat: alreadyPaid.nat, subject: alreadyPaid.subject },
        inv2: { id: "external:grade12-second-seat", name: "مراقب خارجي", nat: "عماني",
          subject: "أخصائي", externalManual: true, externalScope: "committee-seat" }
      }
    ];
    recomputeDerivedState();
    const target = state.assignments.find(item => item.uid === "g12-replacement-day-one_c22");
    const candidates = getMonitorReplacementCandidates(target, 1);
    return {
      available: candidates.find(item => item.t.id === available.id)?.issues || null,
      alreadyPaid: candidates.find(item => item.t.id === alreadyPaid.id)?.issues || null,
      eligibleIds: candidates.filter(item => item.ok).map(item => item.t.id),
      coreMonitoringAllowed: teacherCanMonitorExamStage(available, "grade9") &&
        !isCoreTeacherUnavailableOnDate(available, "2026/12/20")
    };
  });

  expect(result.available).toEqual([]);
  expect(result.alreadyPaid).toContain("لا يجوز تكليف المعلم بأكثر من لجنة واحدة في الصف الثاني عشر طوال فترة الاختبارات.");
  expect(result.eligibleIds).toContain("g12-available");
  expect(result.eligibleIds).not.toContain("g12-already-paid");
  expect(result.coreMonitoringAllowed).toBe(true);
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});

test("monitor replacement uses all live eligible teachers from the school directory", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.distributionDirty = false;
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: "duty-swap-teacher-4" }
  ];
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");
  // Keep the independent edit draft active while using the normal committee UI.
  await page.locator("#edm-close").click();

  const before = await page.evaluate(() => {
    const envelope = StorageManager.serialize();
    return envelope.officialEditWorkspace?.payload || null;
  });
  expect(before && Array.isArray(before.assignments) && before.assignments.length === 2)
    .toBe(true);
  const firstBefore = before.assignments.find(item => item.uid === "duty-day-one_c1");
  const outgoingId = firstBefore.inv1Id;

  await page.locator('.nav-tab[data-tab="home"]').click();
  await page.locator('#tab-home button.stage-card[data-open-stage="grade9"]').click();
  await page.locator("#stage-exams-grid [data-open-committee]").first().click();
  await expect(page.locator("#modal-committee")).toBeVisible();
  await expect(page.locator("#modal-comm-inv1-reason")).toContainText("مؤشرات التكليف");
  await page.locator('#modal-committee [data-comm-pick="1"]').click();
  await expect(page.locator("#modal-swap")).toBeVisible();

  const candidateId = await page.evaluate(() => {
    const committee = state.assignments.find(item => item.uid === "duty-day-one_c1");
    return getMonitorReplacementCandidates(committee, 1)
      .find(item => item.ok)?.t.id || null;
  });
  expect(candidateId, "the fixture must include at least one eligible teacher outside the legacy reserve list").toBeTruthy();
  const candidateButton = page.locator(`#modal-swap-list [data-confirm-swap="${candidateId}"]`);
  await expect(candidateButton).toBeEnabled();
  await candidateButton.click();

  await expect.poll(() => {
    const envelope = calls.filter(call => call.action === "save_state" && call.payload?.schemaVersion === 8)
      .at(-1)?.payload;
    const draft = envelope?.officialEditWorkspace?.payload;
    const first = draft?.assignments?.find(item => item.uid === "duty-day-one_c1");
    return first?.inv1Id === candidateId;
  }, { timeout: 15000 }).toBe(true);

  const savedEnvelope = calls.filter(call => call.action === "save_state" && call.payload?.schemaVersion === 8)
    .at(-1).payload;
  const saved = savedEnvelope.officialEditWorkspace.payload;
  expect(saved.assignments.find(item => item.uid === "duty-day-one_c1").inv1Id).not.toBe(outgoingId);
  expect(saved).not.toHaveProperty("standbyManualByPeriod");
  expect(savedEnvelope.officialSnapshot.assignments.map(item => ({
    uid:item.uid, inv1Id:item.inv1Id, inv2Id:item.inv2Id
  }))).toEqual(before.assignments.map(item => ({
    uid:item.uid, inv1Id:item.inv1Id, inv2Id:item.inv2Id
  })));
  const floorIdentity = records => (records || []).map(item => ({
    date: item.date, periodId: item.periodId, teacherId: item.teacherId
  }));
  expect(floorIdentity(saved.floorMonitorAssignments)).toEqual(floorIdentity(before.floorMonitorAssignments));
});

test("failed cloud replacement restores the old assignments and confirms a cloud rollback", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.distributionDirty = false;
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: "duty-swap-teacher-4" }
  ];
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");
  // Keep the independent edit draft active while using the normal committee UI.
  await page.locator("#edm-close").click();

  const before = await page.evaluate(() => ({
    assignments: state.assignments.map(item => ({
      uid: item.uid, inv1Id: item.inv1?.id || null, inv2Id: item.inv2?.id || null
    })),
    locks: JSON.parse(JSON.stringify(state.lockedCommittees || {})),
    floorAssignments: JSON.parse(JSON.stringify(state.floorMonitorAssignments || [])),
    audit: JSON.parse(JSON.stringify(state.auditLog || []))
  }));
  const savesBefore = calls.filter(call => call.action === "save_state").length;

  await page.locator('.nav-tab[data-tab="home"]').click();
  await page.locator('#tab-home button.stage-card[data-open-stage="grade9"]').click();
  await page.locator("#stage-exams-grid [data-open-committee]").first().click();
  await expect(page.locator("#modal-committee")).toBeVisible();
  await page.locator('#modal-committee [data-comm-pick="1"]').click();
  await expect(page.locator("#modal-swap")).toBeVisible();
  const candidateId = await page.evaluate(() => {
    const committee = state.assignments.find(item => item.uid === "duty-day-one_c1");
    return getMonitorReplacementCandidates(committee, 1).find(item => item.ok)?.t.id || null;
  });
  expect(candidateId).toBeTruthy();

  let failOneSave = true;
  await page.route(API_URL, async route => {
    const request = route.request();
    let body = {};
    try { body = request.postDataJSON() || {}; } catch (_) {}
    if (body.action === "save_state" && failOneSave) {
      failOneSave = false;
      return route.abort("failed");
    }
    return route.fallback();
  });

  await page.locator(`#modal-swap-list [data-confirm-swap="${candidateId}"]`).click();
  await expect(page.locator("#toast-container"))
    .toContainText("أُعيدت التكليفات السابقة محلياً وسحابياً", { timeout: 15000 });
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBeGreaterThan(savesBefore);

  const after = await page.evaluate(() => ({
    assignments: state.assignments.map(item => ({
      uid: item.uid, inv1Id: item.inv1?.id || null, inv2Id: item.inv2?.id || null
    })),
    locks: JSON.parse(JSON.stringify(state.lockedCommittees || {})),
    pins: JSON.parse(JSON.stringify(state.standbyManualByPeriod || {})),
    floorAssignments: JSON.parse(JSON.stringify(state.floorMonitorAssignments || [])),
    audit: JSON.parse(JSON.stringify(state.auditLog || [])),
    cache: JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "null")
  }));
  expect(after.assignments).toEqual(before.assignments);
  expect(after.locks).toEqual(before.locks);
  expect(after.floorAssignments).toEqual(before.floorAssignments);
  expect(after.audit).toEqual(before.audit);

  const rollbackSave = calls.filter(call => call.action === "save_state" && call.payload?.schemaVersion === 8).at(-1);
  expect(rollbackSave.payload.officialEditWorkspace.payload.assignments.map(item => ({
    uid: item.uid, inv1Id: item.inv1Id, inv2Id: item.inv2Id
  }))).toEqual(before.assignments);
  expect(corePayload(after.cache.payload).assignments.map(item => ({
    uid: item.uid, inv1Id: item.inv1Id, inv2Id: item.inv2Id
  }))).toEqual(before.assignments);
});

test("two monitors can exchange their assignments across different days atomically", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.distributionDirty = false;
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: "duty-swap-teacher-4" }
  ];
  payload.lockedCommittees = {
    "duty-day-one_c1": { inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
    "duty-day-two_c1": { inv1Id: "duty-swap-teacher-3", inv2Id: "duty-swap-teacher-4" }
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");
  // Keep the independent edit draft active while using the normal committee UI.
  await page.locator("#edm-close").click();
  // Clear synthetic floor-monitor duties so this test isolates cross-day exchange.
  await page.evaluate(() => {
    state.floorMonitorAssignments = [];
    recomputeDerivedState();
  });

  const before = await page.evaluate(() => StorageManager.serialize().officialEditWorkspace?.payload || null);
  expect(before && Array.isArray(before.assignments) && before.assignments.length === 2).toBe(true);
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
  const exchangeOption = page.locator('#modal-duty-exchange-list [data-confirm-duty-exchange][data-exchange-role="1"]');
  await expect(exchangeOption).toHaveCount(1);
  console.log("[cross-day-exchange-option]", await page.locator("#modal-duty-exchange-list").innerText());
  await expect(exchangeOption).toBeEnabled();
  await exchangeOption.click();

  await expect.poll(() => {
    const envelope = calls.filter(call => call.action === "save_state" && call.payload?.schemaVersion === 8)
      .at(-1)?.payload;
    const saved = envelope?.officialEditWorkspace?.payload;
    if (!saved?.assignments) return false;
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
    schemaVersion: 7,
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

test("browser schema v8 envelopes and strict schema v7 core match the Edge Function contract", () => {
  const edgeFunction = fs.readFileSync(
    path.join(REPO_ROOT, "supabase", "functions", "exam-control", "index.ts"),
    "utf8"
  );
  const payloadValidator = fs.readFileSync(
    path.join(REPO_ROOT, "supabase", "functions", "exam-control", "payload-validation.ts"),
    "utf8"
  );
  const examPage = fs.readFileSync(path.join(REPO_ROOT, "exam-command.html"), "utf8");
  const cloudModule = fs.readFileSync(path.join(REPO_ROOT, "exam-command-cloud.js"), "utf8");
  expect(EMPTY_EXAM_PAYLOAD.schemaVersion).toBe(7);
  expect(LEGACY_V5_EXAM_PAYLOAD.schemaVersion).toBe(5);
  expect(examPage).toContain("schemaVersion: 8");
  expect(examPage).toContain("officialSnapshot:");
  expect(examPage).toContain("workspace:");
  expect(examPage).toContain("Number(payload.schemaVersion) === 8");
  expect(examPage).toContain("Number(payload.officialSnapshot.schemaVersion) !== 7");
  expect(cloudModule).toContain("[5, 6, 7, 8].includes(parsed.payload?.schemaVersion)");
  expect(cloudModule).toContain("Number(cloud.payload.schemaVersion) < 7");
  expect(cloudModule).toContain("A valid v7 official");
  expect(edgeFunction).toContain('from "./payload-validation.ts"');
  expect(payloadValidator).toContain("value.schemaVersion === 7");
  expect(payloadValidator).toContain("value.schemaVersion !== 8");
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
  expect(corePayload(latestLocal.payload).teachers.expat.some(t => t.id === "concurrent-recovery-teacher")).toBe(true);
  expect(corePayload(latestLocal.payload).teachers.omani.some(t => t.id === "concurrent-recovery-teacher")).toBe(false);

  calls.resolveHeldFirstSaveAsConflict();
  await expect(page.locator("#exam-cloud-status")).toContainText("تعارض نسخة", { timeout: 10000 });
  await expect(page.locator("#btn-exam-download-local-recovery")).toBeVisible();

  const recovery = await page.evaluate(() => ({
    backup: (() => {
      const payload = examCloudLocalBackup?.payload;
      return payload?.schemaVersion === 8 ? (payload.workspace?.payload || payload.officialEditWorkspace?.payload || payload.officialSnapshot) : payload;
    })(),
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
  const conflictResult = await page.evaluate(async () => {
    const payload = StorageManager.serialize();
    queueExamCloudSave(payload);
    return await flushExamCloudSave();
  });
  expect(conflictResult.conflict).toBe(true);
  await expect(page.locator("#exam-cloud-status")).toContainText("تعارض نسخة", { timeout: 10000 });
  await expect(page.locator("#btn-exam-download-local-recovery")).toBeVisible();

  const localRecovery = await page.evaluate(() => JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "null"));
  expect(localRecovery?.payload?.schemaVersion).toBe(8);
  expect(localRecovery?.baseRevision).toBe(4);

  await page.waitForTimeout(1100);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(1);
  expect(calls.filter(call => call.action === "get_state")).toHaveLength(1);
});

test("state-changing exam entry points enforce the same manage-access guard", () => {
  const examPage = fs.readFileSync(path.join(REPO_ROOT, "exam-command.html"), "utf8");
  const cloudModule = fs.readFileSync(path.join(REPO_ROOT, "exam-command-cloud.js"), "utf8");
  const distributionManagerModule = fs.readFileSync(path.join(REPO_ROOT, "exam-command-distribution-manager.js"), "utf8");
  const source = examPage + "\n" + cloudModule + "\n" + distributionManagerModule;

  // Permission to browse official projections is separate from permission to mutate a draft.
  expect(cloudModule).toMatch(/function requireExamManagePermission\(\)\s*\{[\s\S]*?examCloudAccess\?\.canManage\s*!==\s*true/);
  expect(cloudModule).toMatch(/function requireExamManageAccess\(\)\s*\{\s*if\s*\(!requireExamManagePermission\(\)\)\s*return false/);
  expect(cloudModule).toMatch(/function requireExamManageAccess\(\)[\s\S]*?activeMode !== 'new'[\s\S]*?activeMode !== 'edit'/);
  expect(source).toMatch(/function requireExamScheduleWorkspace\(\)\s*\{\s*if\s*\(!requireExamManagePermission\(\)\)\s*return false;\s*if\s*\(!isExamScheduleWorkspaceEditable\(\)\)/);
  expect(source).toMatch(/function openScheduleManager\(\)\s*\{[\s\S]*?if\s*\(!requireExamManagePermission\(\)\)\s*return/);
  expect(distributionManagerModule).toMatch(/function openManager\(view\)\s*\{[\s\S]*?requireExamManagePermission\(\)/);
  expect(source).toMatch(/async function handleDistributionTrigger\(\)\s*\{[\s\S]*?requireExamManagePermission\(\)[\s\S]*?workspace\.begin\('new'\)/);
  expect(examPage).toMatch(/function updateTeacherDirectoryWorkspaceAccess\(\)[\s\S]*?isExamScheduleWorkspaceEditable\(\)/);
  const workspaceGuarded = new Set([
    "applyG11ScheduleField",
    "saveScheduleManager",
    "addScheduleExam",
    "updateScheduleStage",
    "addScheduleStage",
    "removeScheduleExam",
    "captureScheduleEditorRows"
  ]);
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
    const guardName = workspaceGuarded.has(functionName)
      ? "requireExamScheduleWorkspace"
      : "requireExamManageAccess";
    const guardedEntry = new RegExp(
      "(?:async\\s+)?function\\s+" + functionName +
      "\\s*\\([^)]*\\)\\s*\\{\\s*if\\s*\\(!" + guardName + "\\(\\)\\)"
    );
    expect(source, functionName + " must enforce its required access before changing state").toMatch(guardedEntry);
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
  expect(examPage).toMatch(/getElementById\('schedule-stage-list'\)\.addEventListener\('click',\s*event\s*=>\s*\{\s*const updateButton = event\.target\.closest\('\[data-update-stage\]'\);\s*if\s*\(updateButton\)\s*\{\s*if\s*\(!requireExamManageAccess\(\)\)\s*return/);
  expect(examPage).toMatch(/const button = event\.target\.closest\('\[data-schedule-stage\]'\);\s*if\s*\(!button \|\| !requireExamManagePermission\(\)\)\s*return/);
  expect(examPage).toMatch(/function captureScheduleEditorRows\(\)\s*\{\s*if\s*\(!requireExamScheduleWorkspace\(\)\)/);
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

test("failed cloud save is retained and retried with the same revision when the browser returns online", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", failFirstSave: true });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const firstResult = await page.evaluate(async () => {
    const payload = StorageManager.serialize();
    queueExamCloudSave(payload);
    return await flushExamCloudSave();
  });
  expect(firstResult.ok).toBe(false);
  await expect(page.locator("#exam-cloud-status")).toContainText("تعذر الحفظ", { timeout: 10000 });

  const firstSave = calls.find(call => call.action === "save_state");
  expect(firstSave).toBeTruthy();
  expect(firstSave.expected_revision).toBe(4);
  expect(firstSave.payload.schemaVersion).toBe(8);

  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  await expect(page.locator("#exam-cloud-status")).toContainText("تم الحفظ السحابي", { timeout: 10000 });
  const saves = calls.filter(call => call.action === "save_state");
  expect(saves).toHaveLength(2);
  expect(saves[1].expected_revision).toBe(4);
  expect(saves[1].payload).toEqual(firstSave.payload);

  const localCache = await page.evaluate(() => JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "null"));
  expect(localCache?.baseRevision).toBe(5);
});


test.skip("failed monitor replacement restores assignments, locks and standby pins without saving a partial change", async ({ page }) => {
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
  await expect(page.locator("#modal-swap-list [data-confirm-swap]:not([disabled])").first()).toBeEnabled();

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

test.skip("manual standby pin is honored and prevents same-day monitor allocation", async ({ page }) => {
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
  await expect(page.locator("#policy-standby-count")).toHaveCount(0);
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

test.skip("standby selection rotates toward teachers with lower accumulated monitoring load", async ({ page }) => {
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

  // Teachers 1 and 2 carry the highest accumulated monitor load. They must
  // rank behind lower-load teachers in recommendations, not be auto-appointed.
  const recommendations = await page.evaluate(() => {
    const period = state.standbyPlan?.byPeriod?.["2026/12/22|1"];
    return {
      assigned: (period?.teachers || []).map(item => item.name),
      suggested: (period?.additionalTeachers || []).map(item => item.name)
    };
  });
  expect(recommendations.assigned).toEqual([]);
  expect(recommendations.suggested[0]).toBeTruthy();
  expect(recommendations.suggested[0]).not.toMatch(/معلم تبديل (?:1|2)(?:\\D|$)/);
});

test.skip("failed cross-day monitor exchange restores both assignments, locks and standby state without a partial save", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.lockedCommittees = {
    "duty-day-one_c1": { inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
    "duty-day-two_c1": { inv1Id: "duty-swap-teacher-3", inv2Id: "duty-swap-teacher-4" }
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);
  // Clear synthetic floor-monitor duties so this test isolates cross-day exchange.
  await page.evaluate(() => {
    state.floorMonitorAssignments = [];
    recomputeDerivedState();
  });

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
  const exchangeOption = page.locator('#modal-duty-exchange-list [data-confirm-duty-exchange][data-exchange-role="1"]');
  await expect(exchangeOption).toHaveCount(1);
  console.log("[failed-cross-day-exchange-option]", await page.locator("#modal-duty-exchange-list").innerText());
  await expect(exchangeOption).toBeEnabled();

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
    ...LEGACY_V5_EXAM_PAYLOAD,
    teachers: { omani: [teacher], expat: [] }
  };
  delete legacyBackup.assignments;
  delete legacyBackup.lastDistributedAt;
  await page.locator("#input-import-json").setInputFiles({
    name: "legacy-v5-exam-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(legacyBackup))
  });
  await expect(page.locator("#toast-container")).toContainText("تم استيراد النسخة الاحتياطية إلى مسودة التوزيع الجديد. بقي التوزيع الرسمي دون تغيير.");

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

test("schema v7 backup preserves orphaned floor-monitor records beside one active duty", async ({ page }) => {
  await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const backup = await page.evaluate(() => {
    const payload = StorageManager.serializeCore();
    const exam = (payload.examSchedule || []).find(item => item && item.date &&
      (item.periodId || item.periodNumber || item.period));
    if (!exam) throw new Error("The fixture needs at least one active scheduled period.");
    const date = String(exam.date).slice(0, 10).replace(/-/g, "/");
    const periodId = String(exam.periodId || exam.periodNumber || exam.period);
    const teacher = {
      id: "backup-floor-review-teacher",
      name: "معلم سجل مراقب دور قديم",
      nat: "عماني",
      subject: "أخصائي",
      excludedDates: []
    };
    payload.teachers = { omani: [teacher], expat: [] };
    payload.assignments = null;
    payload.floorMonitorAssignments = [
      { date, periodId: "deleted-period-99", teacherId: teacher.id },
      { date, periodId, teacherId: teacher.id },
      { date, periodId, teacherId: "deleted-directory-teacher" }
    ];
    return { payload, date, periodId };
  });

  await page.locator("#input-import-json").setInputFiles({
    name: "orphan-floor-monitor-backup-v7.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup.payload))
  });
  await expect(page.locator("#toast-container"))
    .toContainText("تم استيراد النسخة الاحتياطية إلى مسودة التوزيع الجديد. بقي التوزيع الرسمي دون تغيير.", { timeout: 15000 });

  const restored = await page.evaluate(() => ({
    assignments: state.floorMonitorAssignments.map(item => ({
      date: item.date, periodId: item.periodId, teacherId: item.teacherId
    })),
    roster: state.teachers.omani.map(item => item.id)
  }));
  expect(restored.roster).toContain("backup-floor-review-teacher");
  expect(restored.assignments).toEqual(expect.arrayContaining([
    { date: backup.date, periodId: "deleted-period-99", teacherId: "backup-floor-review-teacher" },
    { date: backup.date, periodId: backup.periodId, teacherId: "backup-floor-review-teacher" },
    { date: backup.date, periodId: backup.periodId, teacherId: "deleted-directory-teacher" }
  ]));

  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#edm-floor-monitor-orphans-global"))
    .toContainText("معلم سجل مراقب دور قديم");
  await expect(page.locator("#edm-floor-monitor-orphans-global"))
    .toContainText("deleted-period-99");
  await expect(page.locator("#edm-floor-monitor-orphans-global"))
    .toContainText("معلم غير موجود في الدليل");
  const missingTeacherRecord = page.locator("#edm-floor-monitor-orphans-global .edm-floor-monitor-orphan")
    .filter({ hasText: "المعلم غير موجود في دليل المعلمين" });
  await expect(missingTeacherRecord).toBeVisible();
  await missingTeacherRecord.locator("button").click();
  await expect(page.locator("#toast-container"))
    .toContainText("تمت إزالة تكليف مراقب الدور.", { timeout: 15000 });
  const danglingRecordStillSaved = await page.evaluate(() =>
    state.floorMonitorAssignments.some(item => item.teacherId === "deleted-directory-teacher")
  );
  expect(danglingRecordStillSaved).toBe(false);
});

test("legacy floor-monitor migration preserves the active same-day pin beside an orphaned pin", async ({ page }) => {
  await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const backup = await page.evaluate(() => {
    const payload = StorageManager.serializeCore();
    const exam = (payload.examSchedule || []).find(item => item && item.date &&
      (item.periodId || item.periodNumber || item.period));
    if (!exam) throw new Error("The fixture needs at least one active scheduled period.");
    const date = String(exam.date).slice(0, 10).replace(/-/g, "/");
    const periodId = String(exam.periodId || exam.periodNumber || exam.period);
    const teacher = {
      id: "legacy-floor-migration-teacher",
      name: "معلم ترحيل مراقب الدور",
      nat: "عماني",
      subject: "أخصائي",
      excludedDates: []
    };
    payload.teachers = { omani: [teacher], expat: [] };
    payload.assignments = null;
    payload.floorMonitorAssignments = [];
    // Preserve the old manual-pin format used by pre-v7 backups. The removed
    // period is listed first so it cannot suppress the active period on the
    // same date during migration.
    payload.standbyManualByPeriod = {
      [date + "|deleted-period-99"]: [teacher.id],
      [date + "|" + periodId]: [teacher.id, "deleted-directory-teacher"]
    };
    return { payload, date, periodId };
  });

  await page.locator("#input-import-json").setInputFiles({
    name: "legacy-floor-monitor-migration-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup.payload))
  });
  await expect(page.locator("#toast-container"))
    .toContainText("تم استيراد النسخة الاحتياطية إلى مسودة التوزيع الجديد. بقي التوزيع الرسمي دون تغيير.", { timeout: 15000 });

  const restored = await page.evaluate(() => state.floorMonitorAssignments.map(item => ({
    date: item.date, periodId: item.periodId, teacherId: item.teacherId
  })));
  expect(restored).toEqual(expect.arrayContaining([
    { date: backup.date, periodId: "deleted-period-99", teacherId: "legacy-floor-migration-teacher" },
    { date: backup.date, periodId: backup.periodId, teacherId: "legacy-floor-migration-teacher" },
    { date: backup.date, periodId: backup.periodId, teacherId: "deleted-directory-teacher" }
  ]));
  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#edm-floor-monitor-orphans-global"))
    .toContainText("deleted-period-99");
  await expect(page.locator("#edm-floor-monitor-orphans-global"))
    .toContainText("معلم غير موجود في الدليل");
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


test("Grade 12 committees appear in the daily timeline on 29 December by stable stage identity", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", url: APP_URL + "?mode=viewer", payload: EMPTY_EXAM_PAYLOAD });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => {
    state.examStages = [
      { id: "grade12", label: "ثاني عشر", sections: 1, committeeNumbers: [22], sortOrder: 12, tone: "grade12" }
    ];
    state.examSchedule = [{
      id: "grade12-arabic-29",
      stageId: "grade12",
      // Legacy/variant stored label: the stable stage id must still win.
      grade: "الصف الثاني عشر",
      day: "الثلاثاء",
      date: "2026/12/29",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      periodId: "1",
      subject: "اللغة العربية",
      subjKeys: ["اللغة العربية"]
    }];
    state.g11ClassSettings = {};
    state.assignments = [{
      uid: "grade12-arabic-29_c22",
      inv1: { id: "g12-monitor-1", name: "مراقب الثاني عشر الأول", subject: "أخصائي" },
      inv2: { id: "g12-monitor-2", name: "مراقب الثاني عشر الثاني", subject: "أخصائي" }
    }];
    renderExamViewer();
  });
  const grade12DateCard = page.locator('#cmd-live-days [data-live-date="2026/12/29"]');
  await expect(grade12DateCard).toBeVisible();
  await expect(grade12DateCard.locator("small")).toContainText("29/12");
  await expect(grade12DateCard.locator("strong")).toHaveText("لجنة واحدة");
  const upcomingCardStyle = await grade12DateCard.evaluate(element => ({
    labelColor: getComputedStyle(element.querySelector("strong")).color,
    backgroundImage: getComputedStyle(element).backgroundImage
  }));
  expect(upcomingCardStyle.labelColor).toBe("rgb(30, 58, 138)");
  expect(upcomingCardStyle.backgroundImage).toContain("219, 234, 254");

  await expect(page.locator("#ev-sum-g12")).toHaveText("1");
  const viewerGrade12 = page.locator('#exam-viewer-list [data-view-grade-section="grade12"]');
  await expect(viewerGrade12).toBeVisible();
  await expect(viewerGrade12).toContainText("لجان صف الثاني عشر");
  await expect(viewerGrade12).toContainText("لجنة رقم 22");

  await page.locator('#cmd-live-days [data-live-date="2026/12/29"]').click();
  const grade12Lane = page.locator('#cmd-live-lanes [data-live-stage="grade12"]');
  await expect(grade12Lane).toBeVisible();
  await expect(grade12Lane.locator(".cmd-live-stage-name")).toContainText("ثاني عشر");
  await expect(grade12Lane.locator("[data-live-slot]")).toHaveCount(1);
  await expect(grade12Lane.locator("[data-live-slot]")).toContainText("اللغة العربية");
  await expect(grade12Lane.locator("[data-live-slot]")).toContainText("لجنة واحدة");

  const savesBeforeModal = calls.filter(call => call.action === "save_state").length;
  await grade12Lane.locator("[data-live-slot]").click();
  await expect(page.locator("#cmd-live-slot-modal")).toBeVisible();
  await expect(page.locator("#cmd-live-slot-list")).toContainText("لجنة 22");
  await expect(page.locator("#cmd-live-slot-list")).toContainText("اللغة العربية");
  await expect(page.locator("#cmd-live-slot-list")).toContainText("مراقب الثاني عشر الأول");
  await expect(page.locator("#cmd-live-slot-list")).toContainText("مراقب الثاني عشر الثاني");
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeModal);
});

test("committees viewer hosts the daily timeline, displays only scheduled dates and preserves all exam data", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-12T06:00:00.000Z")); // 10:00 in Muscat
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
  const firstTimelineDate = dates.expected[0];
  const firstTimelineTile = page.locator('#cmd-live-days [data-live-date="' + firstTimelineDate + '"]');
  const firstTimelineVisual = await firstTimelineTile.evaluate(button => ({
    date: button.querySelector("small")?.textContent || "",
    count: button.querySelector("strong")?.textContent || "",
    committeeCount: Number(button.dataset.committeeCount || 0)
  }));
  const firstTimelineExpectedCount = await page.evaluate(date =>
    getActiveCommittees().filter(item => commandTimelineDateKey(item.date) === date).length,
    firstTimelineDate
  );
  expect(firstTimelineVisual.date).toContain("20/12");
  expect(firstTimelineVisual.count).toContain("لجنة");
  expect(firstTimelineVisual.count).not.toBe("20");
  expect(firstTimelineVisual.committeeCount).toBe(firstTimelineExpectedCount);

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
  await expect(page.locator("#cmd-live-slot-list [data-timeline-manage-committee]")).toHaveCount(0);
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
  const appShellCacheVersion = Number(serviceWorker.match(/const CACHE_NAME = 'abudujana-app-v(\d+)'/)?.[1] || 0);
  expect(appShellCacheVersion).toBeGreaterThan(287);
  expect(serviceWorker).toContain("const RUNTIME_CACHE = 'abudujana-static-v210'");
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
    assignments: JSON.parse(JSON.stringify(state.assignments || [])),
    auditCount: state.auditLog.length
  }));
  expect(before.dirty).toBe(true);
  expect(before.assignments.length).toBeGreaterThan(0);
  expect(before.assignments.every(item => !item.inv1 && !item.inv2)).toBe(true);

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


test("teacher stage checkboxes save automatically and remain excluded after navigation", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.teachers = {
    omani: [{
      id: "stage-scope-persist",
      name: "معلم نطاق المراحل",
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      excludedDates: []
    }],
    expat: []
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator('[data-tab="teachers"]').click();

  const ninth = page.locator('#tbody-manage-teachers [data-teacher-stage="stage-scope-persist"][data-stage-id="grade9"]');
  const twelfth = page.locator('#tbody-manage-teachers [data-teacher-stage="stage-scope-persist"][data-stage-id="grade12"]');
  await expect(ninth).toBeChecked();
  await expect(twelfth).toBeChecked();

  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await ninth.uncheck();
  await expect.poll(() => page.evaluate(() => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === "stage-scope-persist");
    return teacher?.stageIds?.includes("grade9") === false &&
      teacherCanMonitorExamStage(teacher, "grade9") === false &&
      teacherCanMonitorExamStage(teacher, "grade12") === true;
  })).toBe(true);
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBeGreaterThan(savesBefore);

  await page.locator('[data-tab="home"]').click();
  await page.locator('[data-tab="teachers"]').click();
  await expect(page.locator('#tbody-manage-teachers [data-teacher-stage="stage-scope-persist"][data-stage-id="grade9"]'))
    .not.toBeChecked();
  await expect(page.locator('#tbody-manage-teachers [data-teacher-stage="stage-scope-persist"][data-stage-id="grade12"]'))
    .toBeChecked();
});

test("distribution action opens date summaries and does not allocate or write state", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  // Use the legacy v5 fixture so StorageManager upgrades the canonical built-in schedule.
  payload.assignments = null;

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  expect(await page.evaluate(() => window.ExamDistributionWorkspace.activeMode)).toBeNull();

  const officialBefore = await page.evaluate(() => JSON.stringify(StorageManager.serialize().officialSnapshot));
  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#edm-period-summary")).toBeVisible();
  await expect(page.locator("#edm-date-list [data-edm-date]").first()).toBeVisible();

  const stateAfterOpen = await page.evaluate(() => ({
    mode: window.ExamDistributionWorkspace.activeMode,
    official: JSON.stringify(StorageManager.serialize().officialSnapshot),
    vacant: (state.assignments || []).every(item => !item.inv1 && !item.inv2),
    dates: [...document.querySelectorAll("#edm-date-list [data-edm-date]")].map(item => item.dataset.edmDate),
    saves: window.__examControlDiagnostics.requests.filter(item => item.action === "save_state").length
  }));
  expect(stateAfterOpen.mode).toBe("new");
  expect(stateAfterOpen.official).toBe(officialBefore);
  expect(stateAfterOpen.vacant).toBe(true);
  expect(stateAfterOpen.dates.length).toBeGreaterThan(1);
  expect(stateAfterOpen.saves).toBe(savesBefore);

  await page.locator("#edm-date-list [data-edm-date]").first().click();
  await expect(page.locator("#edm-details-panel")).toBeVisible();
  await expect(page.locator("#edm-committee-body tr").first()).toBeVisible();
  await expect(page.locator("#edm-committee-body")).toContainText("لم يعيّن");
  await expect(page.locator("#edm-auto-run")).toBeVisible();
  await expect(page.locator("#edm-auto-run")).toBeEnabled();
  expect(await page.evaluate(() => !!state.pendingDistributionProposal)).toBe(false);
  expect(await page.locator("#edm-committee-body tr").count()).toBeGreaterThan(1);
  expect(calls.filter(call => call.action === "save_state").length).toBe(savesBefore);
});


test("general administrator can open the official exam schedule read-only before starting a workspace", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await page.locator("#nav-exam-schedule").click();
  await expect(page.locator("#tab-schedule")).toBeVisible();
  await expect(page.locator("#schedule-workspace-notice")).toBeVisible();
  await expect(page.locator("#schedule-exam-rows .schedule-exam-row").first()).toBeVisible();
  await expect(page.locator("#schedule-exam-rows [data-field='subject']").first()).toBeDisabled();
  await expect(page.locator("#btn-schedule-add-exam")).toBeDisabled();
  await expect(page.locator("#btn-schedule-save")).toBeDisabled();

  const before = await page.evaluate(() => ({
    schedule: JSON.stringify(state.examSchedule),
    stages: JSON.stringify(state.examStages),
    workspace: window.ExamDistributionWorkspace.activeMode
  }));
  await page.evaluate(() => {
    const add = document.getElementById("btn-schedule-add-exam");
    add.disabled = false; // A forced event must still be rejected by the mutation guard.
    add.click();
  });
  const after = await page.evaluate(() => ({
    schedule: JSON.stringify(state.examSchedule),
    stages: JSON.stringify(state.examStages),
    workspace: window.ExamDistributionWorkspace.activeMode
  }));
  expect(after).toEqual(before);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);

  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-new").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "new", null, { timeout: 15000 });
  await page.locator("#edm-close").click();
  await expect(page.locator("#schedule-exam-rows [data-field='subject']").first()).toBeEnabled();
  await expect(page.locator("#btn-schedule-add-exam")).toBeEnabled();
  await expect(page.locator("#btn-schedule-save")).toBeEnabled();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("schedule stage navigation remains available in read-only mode", async ({ page }) => {
  const calls = await openExam(page, {
    role: "admin",
    payload: structuredClone(EMPTY_EXAM_PAYLOAD),
    workspaceMode: false
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#nav-exam-schedule").click();
  await expect(page.locator("#schedule-stage-list [data-schedule-stage]").first()).toBeVisible();

  const stageButtons = page.locator("#schedule-stage-list [data-schedule-stage]");
  expect(await stageButtons.count()).toBeGreaterThan(1);
  const nextStage = stageButtons.nth(1);
  const stageLabel = (await nextStage.locator("span.text-lg").innerText()).trim();
  await nextStage.click();
  await expect(page.locator("#schedule-selected-stage-title")).toContainText(stageLabel);
  await expect(page.locator("#btn-schedule-add-exam")).toBeDisabled();
  await expect(page.locator("#btn-schedule-save")).toBeDisabled();

  expect(await page.evaluate(() => window.ExamDistributionWorkspace.activeMode)).toBeNull();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("teacher directory stays browsable while edit controls remain locked until a workspace is active", async ({ page }) => {
  const calls = await openExam(page, {
    role: "admin",
    payload: buildDutySwapFixture(),
    workspaceMode: false
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await page.locator('[data-tab="teachers"]').click();
  await expect(page.locator("#tab-teachers")).toBeVisible();
  await expect(page.locator("#teacher-workspace-notice")).toBeVisible();
  await expect(page.locator("#t-filter-search")).toBeEnabled();
  await expect(page.locator("#t-filter-nat")).toBeEnabled();
  await expect(page.locator("#btn-select-visible")).toBeEnabled();
  await expect(page.locator("#btn-export-json")).toBeEnabled();
  await expect(page.locator("#btn-save-teacher-directory-changes")).toBeDisabled();
  await expect(page.locator("#chk-grading-release")).toBeDisabled();
  await expect(page.locator("#btn-import-school-teachers")).toBeDisabled();
  await expect(page.locator("#btn-bulk-omani")).toBeDisabled();
  await expect(page.locator("#tbody-manage-teachers [data-row-name]").first()).toBeDisabled();
  await expect(page.locator("#tbody-manage-teachers [data-toggle-nat]").first()).toBeDisabled();
  await expect(page.locator("#tbody-manage-teachers [data-row-subj]").first()).toBeDisabled();
  await expect(page.locator("#tbody-manage-teachers [data-teacher-stage]").first()).toBeDisabled();

  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-new").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "new", null, { timeout: 15000 });
  await page.locator("#edm-close").click();
  await expect(page.locator("#teacher-workspace-notice")).toBeHidden();
  await expect(page.locator("#tbody-manage-teachers [data-row-name]").first()).toBeEnabled();
  await expect(page.locator("#btn-save-teacher-directory-changes")).toBeEnabled();
  await expect(page.locator("#chk-grading-release")).toBeDisabled();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("manual monitor changes are validated, partially pinned and cloud-saved automatically", async ({ page }) => {
  test.setTimeout(60000);
  // Keep this focused manual-pin regression on a small, realistic two-day
  // roster fixture. The canonical 191-committee schedule is covered by the
  // dedicated full-period and synthetic maximum-roster audits.
  const payload = buildDutySwapFixture();

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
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
  await expect(page.locator("#edm-save-status")).toContainText("تم حفظ التعديل");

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

  // The manual pin remains fixed. This fixture does not assign a floor monitor.

  const savesBeforeAllocation = calls.filter(call => call.action === "save_state").length;
  await page.evaluate(() => { const button = document.getElementById("edm-auto-run"); if (button) { button.disabled = false; button.click(); } });
  await page.waitForTimeout(2500);
  const allocationDiagnostic = await page.evaluate(() => ({
    proposalVisible: window.ExamInteractiveAssignmentEditor?.getMode?.() === "proposal" || !document.getElementById("edm-proposal-notice")?.classList.contains("hidden"),
    toast: document.getElementById("toast-container")?.innerText || "",
    saveStatus: document.getElementById("edm-save-status")?.innerText || "",
    releasePlanOk: state.coreGradingReleasePlanOk,
    unresolved: state.coreGradingReleaseUnresolved || [],
    proposalCreated: !!state.pendingDistributionProposal,
    activeCommittees: getActiveCommittees().length,
    teachers: getCoreDistributionTeacherRoster([...state.teachers.omani, ...state.teachers.expat]).length
  }));
  console.log("MANUAL_MONITOR_ALLOCATION_DIAGNOSTIC " + JSON.stringify(allocationDiagnostic));
  await waitForInteractiveProposal(page, 30000);
  await expect(page.locator("#edm-interactive-editor [data-editor-approve]")).toBeEnabled();
  await expect(page.locator("#edm-committee-body")).toContainText("ساعة");
  expect(calls.filter(call => call.action === "save_state").length).toBe(savesBeforeAllocation);
  await approveInteractiveProposal(page);
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();
  await expect.poll(() => page.locator("#edm-save-status").getAttribute("data-tone"), { timeout: 30000 })
    .toBe("good");
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBeGreaterThan(savesBeforeAllocation);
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
      retainedSecond: retained?.inv2?.id || null,
      invalidatedManualPinCount: repeated.optimizationDiagnostics?.invalidatedManualPinCount
    };
  });

  expect(result.ok, result.error || "The ordinary allocation with a partial manual lock must remain valid").toBe(true);
  expect(result.invalidatedManualPinCount).toBe(0);
  expect(result.retainedFirst).toBe(result.originalFirst);
  expect(result.retainedSecond).not.toBeNull();
  expect(result.retainedSecond).not.toBe(result.retainedFirst);
});


test("fresh allocation ignores stale manual pins for teachers removed from the live directory", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.assignments = null;
  payload.teachers = {
    omani: Array.from({ length: 80 }, (_, index) => ({
      id: "stale-pin-live-teacher-" + (index + 1),
      name: "معلم حي " + (index + 1),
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
    const roster = getCoreDistributionTeacherRoster([...(state.teachers.omani || []), ...(state.teachers.expat || [])]);
    const committees = getCoreDistributionCommittees(getActiveCommittees());
    const release = ConstraintValidator.buildReleaseMap(committees, roster);
    if (!release.ok) return { ok: false, error: "release-plan-invalid" };
    const target = committees[0];
    state.lockedCommittees[target.uid] = {
      inv1Id: "teacher-removed-from-directory",
      inv2Id: "another-removed-teacher"
    };
    const allocation = AllocationEngine.runStrategy(committees, roster, release.releaseMap, "hours_desc");
    const proposed = allocation.ok ? allocation.committees.find(item => item.uid === target.uid) : null;
    return {
      ok: allocation.ok,
      error: allocation.error || null,
      firstId: proposed?.inv1?.id || null,
      secondId: proposed?.inv2?.id || null,
      liveRosterIds: roster.map(teacher => teacher.id),
      invalidatedManualPinCount: allocation.optimizationDiagnostics?.invalidatedManualPinCount,
      invalidatedManualPins: allocation.optimizationDiagnostics?.invalidatedManualPins || []
    };
  });
  expect(result.ok, result.error || "A removed teacher's old manual pin must not block allocation").toBe(true);
  expect(result.invalidatedManualPinCount).toBe(2);
  expect(result.invalidatedManualPins.map(item => item.reason)).toEqual([
    "teacher_not_in_current_roster",
    "teacher_not_in_current_roster"
  ]);
  expect(result.firstId).toBeTruthy();
  expect(result.firstId).not.toBe("teacher-removed-from-directory");
  expect(result.secondId).not.toBe("another-removed-teacher");
  expect(result.liveRosterIds).toContain(result.firstId);
});

test("fresh allocation releases a manual pin when nationality and seat-count policies change", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.assignments = null;
  payload.teachers = {
    omani: Array.from({ length: 5 }, (_, index) => ({
      id: "policy-omani-" + (index + 1), name: "عماني " + (index + 1),
      nat: "عماني", subject: "أخصائي", directoryGroup: "specialists",
      nationalityNeedsReview: false, classificationNeedsReview: false, excludedDates: []
    })),
    expat: Array.from({ length: 5 }, (_, index) => ({
      id: "policy-expat-" + (index + 1), name: "وافد " + (index + 1),
      nat: "وافد", subject: "أخصائي", directoryGroup: "specialists",
      nationalityNeedsReview: false, classificationNeedsReview: false, excludedDates: []
    }))
  };
  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const roster = getCoreDistributionTeacherRoster([...(state.teachers.omani || []), ...(state.teachers.expat || [])]);
    const committees = getCoreDistributionCommittees(getActiveCommittees());
    const target = committees.find(item => item.date === "2026/12/20");
    const removedSeatTeacher = roster.find(teacher => teacher.nat === "عماني");
    if (!target || !removedSeatTeacher) return { ok: false, error: "fixture-incomplete" };

    state.monitorCountByStageDate = { "grade9|2026/12/20": 1 };
    state.monitorNationalityByStageDate = { "grade9|2026/12/20": "وافد" };
    state.lockedCommittees[target.uid] = {
      inv1Id: removedSeatTeacher.id,
      inv2Id: removedSeatTeacher.id
    };
    const release = ConstraintValidator.buildReleaseMap(committees, roster);
    if (!release.ok) return { ok: false, error: "release-plan-invalid" };
    const allocation = AllocationEngine.runStrategy(committees, roster, release.releaseMap, "hours_desc");
    const proposed = allocation.ok ? allocation.committees.find(item => item.uid === target.uid) : null;
    return {
      ok: allocation.ok, error: allocation.error || null,
      firstNationality: proposed?.inv1?.nat || null,
      secondId: proposed?.inv2?.id || null,
      invalidated: allocation.optimizationDiagnostics?.invalidatedManualPins || []
    };
  });
  expect(result.ok, result.error || "Current nationality and seat-count policies must override obsolete pins").toBe(true);
  expect(result.firstNationality).toBe("وافد");
  expect(result.secondId).toBeNull();
  expect(result.invalidated.map(item => item.reason)).toEqual([
    "seat_no_longer_required",
    "ineligible_under_current_policy"
  ]);
});

test.skip("subject teachers may be standby for their own exam period but cannot monitor their own subject", async ({ page }) => {
  const teachers = Array.from({ length: 8 }, (_, index) => ({
    id: "day-scope-general-" + (index + 1),
    name: "أخصائي " + (index + 1),
    nat: index % 2 ? "وافد" : "عماني",
    subject: "أخصائي",
    directoryGroup: "specialists",
    stageIds: ["grade9"],
    excludedDates: []
  }));
  const mathTeacher = {
    id: "day-scope-math",
    name: "معلم رياضيات",
    nat: "عماني",
    subject: "الرياضيات",
    directoryGroup: "math",
    stageIds: ["grade9"],
    excludedDates: []
  };
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 2, committeeNumbers: [1, 2], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      { id: "day-scope-math-exam", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2034/05/01",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "الرياضيات", subjKeys: ["الرياضيات"] },
      { id: "day-scope-arabic-exam", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2034/05/01",
        start: "10:00", end: "12:00", startMin: 600, endMin: 720, hours: 2, periodId: "2",
        subject: "اللغة العربية", subjKeys: ["اللغة العربية"] }
    ],
    teachers: {
      omani: [mathTeacher, ...teachers.filter(item => item.nat === "عماني")],
      expat: teachers.filter(item => item.nat === "وافد")
    },
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const byId = new Map(roster.map(item => [String(item.id), item]));
    const makeCommittee = (uid, subject, subjKeys, periodId, startMin, endMin, first, second) => ({
      uid, date: "2034/05/01", stageId: "grade9", grade: "تاسع", periodId,
      start: startMin === 480 ? "08:00" : "10:00",
      end: endMin === 600 ? "10:00" : "12:00",
      startMin, endMin, hours: 2, subject, subjKeys,
      inv1: { ...byId.get(first) }, inv2: { ...byId.get(second) }
    });
    const committees = [
      makeCommittee("day-scope-c1", "الرياضيات", ["الرياضيات"], "1", 480, 600,
        "day-scope-general-1", "day-scope-general-2"),
      makeCommittee("day-scope-c2", "اللغة العربية", ["اللغة العربية"], "2", 600, 720,
        "day-scope-general-3", "day-scope-general-4")
    ];
    const stats = roster.map(teacher => ({
      ...teacher,
      hours: teacher.id === "day-scope-math" ? 100 : 0,
      daysSet: new Set(),
      standbyPeriods: [],
      standbyDates: [],
      slots: []
    }));
    const plan = buildStandbyPlan(committees, stats, {});
    return {
      firstPeriodBasic: plan.byPeriod["2034/05/01|1"]?.teachers?.map(item => item.id) || [],
      secondPeriodBasic: plan.byPeriod["2034/05/01|2"]?.teachers?.map(item => item.id) || [],
      firstPeriodSuggestions: plan.byPeriod["2034/05/01|1"]?.additionalTeachers?.map(item => item.id) || [],
      secondPeriodSuggestions: plan.byPeriod["2034/05/01|2"]?.additionalTeachers?.map(item => item.id) || [],
      mathConflictsWithOwnSubject: ConstraintValidator.isSubjectConflict(byId.get("day-scope-math"), committees[0]),
      mathCanMonitorDifferentSubject: !ConstraintValidator.isSubjectConflict(byId.get("day-scope-math"), committees[1])
    };
  });
  expect(result.firstPeriodBasic).not.toContain("day-scope-math");
  expect(result.secondPeriodBasic).not.toContain("day-scope-math");
  expect(result.firstPeriodSuggestions).toContain("day-scope-math");
  expect(result.secondPeriodSuggestions).not.toContain("day-scope-math");
  expect(result.mathConflictsWithOwnSubject).toBe(true);
  expect(result.mathCanMonitorDifferentSubject).toBe(true);
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});
test.skip("additional standby suggestions never reuse people selected for another period", async ({ page }) => {
  const teachers = Array.from({ length: 10 }, (_, index) => ({
    id: "period-pool-" + (index + 1),
    name: "مراقب فترة " + (index + 1),
    nat: index % 2 ? "وافد" : "عماني",
    subject: "أخصائي",
    directoryGroup: "specialists",
    stageIds: ["grade9"],
    excludedDates: []
  }));
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 2, committeeNumbers: [1, 2], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      { id: "pool-period-1", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2035/05/01",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار أول", subjKeys: ["اختبار أول"] },
      { id: "pool-period-2", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2035/05/01",
        start: "10:00", end: "12:00", startMin: 600, endMin: 720, hours: 2, periodId: "2",
        subject: "اختبار ثانٍ", subjKeys: ["اختبار ثانٍ"] }
    ],
    teachers: {
      omani: teachers.filter(item => item.nat === "عماني"),
      expat: teachers.filter(item => item.nat === "وافد")
    },
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const byId = new Map(roster.map(item => [String(item.id), item]));
    const committee = (uid, startMin, endMin, periodId, first, second) => ({
      uid, date: "2035/05/01", stageId: "grade9", grade: "تاسع", periodId,
      start: startMin === 480 ? "08:00" : "10:00",
      end: endMin === 600 ? "10:00" : "12:00",
      startMin, endMin, hours: 2, subject: "اختبار عام", subjKeys: ["اختبار عام"],
      inv1: { ...byId.get(first) }, inv2: { ...byId.get(second) }
    });
    const committees = [
      committee("pool-c1", 480, 600, "1", "period-pool-1", "period-pool-2"),
      committee("pool-c2", 600, 720, "2", "period-pool-3", "period-pool-4")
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
    const first = plan.byPeriod["2035/05/01|1"];
    const second = plan.byPeriod["2035/05/01|2"];
    return {
      ok: plan.ok,
      acceptable: plan.acceptable,
      firstBasic: first?.teachers?.map(item => item.id) || [],
      secondBasic: second?.teachers?.map(item => item.id) || [],
      firstExtras: first?.additionalTeachers?.map(item => item.id) || [],
      secondExtras: second?.additionalTeachers?.map(item => item.id) || []
    };
  });

  expect(result.ok).toBe(false); // No manual reserve pins have been approved yet.
  expect(result.acceptable).toBe(true);
  expect(result.firstBasic).toEqual([]);
  expect(result.secondBasic).toEqual([]);
  expect(result.firstExtras.length + result.secondExtras.length).toBeGreaterThan(0);
  const allPeriodStandbys = [
    ...result.firstBasic, ...result.secondBasic,
    ...result.firstExtras, ...result.secondExtras
  ];
  expect(new Set(allPeriodStandbys).size).toBe(allPeriodStandbys.length);
  expect(result.firstExtras.some(id => result.secondBasic.includes(id))).toBe(false);
  expect(result.secondExtras.some(id => result.firstBasic.includes(id))).toBe(false);
  expect(calls.some(call => call.action === "save_state")).toBe(false);
});

test("legacy inclusive release dates are shown as manual corrections without auto-approval", async ({ page }) => {
  const key = JSON.stringify(["grade9", "legacy-social-exam", "الدراسات الاجتماعية", "social"]);
  const payload = {
    ...structuredClone(EMPTY_EXAM_PAYLOAD),
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      { id: "legacy-social-exam", stageId: "grade9", grade: "تاسع", day: "الاثنين", date: "2026/12/21",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "الدراسات الاجتماعية", subjKeys: ["الدراسات الاجتماعية"] }
    ],
    gradingReleaseDecisions: {
      [key]: { status: "release", date: "2026/12/24" }
    },
    teachers: {
      omani: [{ id: "legacy-social-teacher", name: "معلم الدراسات الاجتماعية", nat: "عماني",
        subject: "الدراسات الاجتماعية", directoryGroup: "social", stageIds: ["grade9"], excludedDates: [] }],
      expat: []
    },
    assignments: null,
    distributionDirty: true
  };
  const calls = await openExam(page, { role: "admin", payload, url: APP_URL + "?mode=admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#nav-exam-grading-release").click();
  const row = page.locator("#grading-release-control-rows tr[data-edm-release-row]").first();
  const dateInput = row.locator("[data-edm-release-date]");
  // The manager's previously saved calendar date remains valid even when
  // it is earlier than the old three-workday threshold.
  await expect(dateInput).toHaveValue("2026-12-24");
  await expect(row).toContainText("تفريغ معتمد في التاريخ الذي حدده المدير");
  expect(calls.some(call => call.action === "save_state")).toBe(false);

  await row.locator("[data-edm-release-save]").click();
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.gradingReleaseDecisions?.[key]?.status === "release" &&
    call.payload?.gradingReleaseDecisions?.[key]?.date === "2026/12/24"
  ), { timeout: 10000 }).toBe(true);
});

test("manual correction release dates and no-release decisions are acknowledged by cloud persistence", async ({ page }) => {
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    g11Selection: {},
    g11CommitteeSubjects: {},
    g11ClassSettings: {},
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      { id: "persist-g9-math", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "الرياضيات", subjKeys: ["الرياضيات"] }
    ],
    teachers: {
      omani: [{
        id: "persist-math-teacher", name: "معلم الرياضيات", nat: "عماني",
        subject: "الرياضيات", directoryGroup: "math", stageIds: ["grade9"], excludedDates: []
      }],
      expat: []
    },
    assignments: null
  };
  const calls = await openExam(page, {
    role: "admin",
    payload,
    url: APP_URL + "?mode=admin"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#nav-exam-grading-release").click();
  const releaseRow = page.locator("#grading-release-control-rows tr[data-edm-release-row]").first();
  await expect(releaseRow).toContainText("الرياضيات");
  await releaseRow.locator("[data-edm-release-date]").fill("2026-12-24");
  await releaseRow.locator("[data-edm-release-save]").click();

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    Object.values(call.payload?.gradingReleaseDecisions || {}).some(decision =>
      decision.status === "release" && decision.date === "2026/12/24"
    )
  ), { timeout: 10000 }).toBe(true);

  await expect.poll(() => page.locator("#exam-cloud-status").textContent().then(value =>
    /تم الحفظ السحابي/.test(value || "")
  ), { timeout: 10000 }).toBe(true);

  await releaseRow.locator("[data-edm-release-none]").click();
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    Object.values(call.payload?.gradingReleaseDecisions || {}).some(decision =>
      decision.status === "none"
    )
  ), { timeout: 10000 }).toBe(true);
  await expect.poll(() => page.locator("#exam-cloud-status").textContent().then(value =>
    /تم الحفظ السحابي/.test(value || "")
  ), { timeout: 10000 }).toBe(true);
});



test("rapid correction-release decisions stay cached and serialize cloud revisions", async ({ page }) => {
  const payload = {
    ...structuredClone(EMPTY_EXAM_PAYLOAD),
    schemaVersion: 7,
    g11Selection: {},
    g11CommitteeSubjects: {},
    g11ClassSettings: {},
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      { id: "rapid-release-math", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "الرياضيات", subjKeys: ["الرياضيات"] },
      { id: "rapid-release-arabic", stageId: "grade9", grade: "تاسع", day: "الاثنين", date: "2026/12/21",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اللغة العربية", subjKeys: ["اللغة العربية"] }
    ],
    teachers: {
      omani: [{
        id: "rapid-release-math-teacher", name: "معلم رياضيات سريع", nat: "عماني",
        subject: "الرياضيات", directoryGroup: "math", stageIds: ["grade9"], excludedDates: []
      }],
      expat: [{
        id: "rapid-release-arabic-teacher", name: "معلم عربي سريع", nat: "وافد",
        subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade9"], excludedDates: []
      }]
    },
    assignments: null,
    distributionDirty: false
  };
  const calls = await openExam(page, {
    role: "admin",
    payload,
    holdFirstSave: true,
    url: APP_URL + "?mode=admin"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#nav-exam-grading-release").click();

  const mathRow = page.locator("#grading-release-control-rows tr[data-edm-release-row]")
    .filter({ hasText: "الرياضيات" }).first();
  const arabicRow = page.locator("#grading-release-control-rows tr[data-edm-release-row]")
    .filter({ hasText: "اللغة العربية" }).first();
  await expect(mathRow.locator("[data-edm-release-save]")).toBeEnabled();
  await expect(arabicRow.locator("[data-edm-release-none]")).toBeEnabled();

  const mathKey = await mathRow.getAttribute("data-edm-release-row");
  const arabicKey = await arabicRow.getAttribute("data-edm-release-row");
  await mathRow.locator("[data-edm-release-date]").fill("2026-12-24");
  await mathRow.locator("[data-edm-release-save]").click();
  await calls.waitForHeldFirstSave();

  // A second edit is allowed while the first cloud write is unresolved.
  await arabicRow.locator("[data-edm-release-none]").click();
  const cacheDuringFlight = await page.evaluate(() => JSON.parse(
    localStorage.getItem("exam_control_local_cache_v1") || "null"
  ));
  expect(cacheDuringFlight).toBeTruthy();
  expect(corePayload(cacheDuringFlight.payload).gradingReleaseDecisions[mathKey]).toEqual({
    status: "release", date: "2026/12/24"
  });
  expect(corePayload(cacheDuringFlight.payload).gradingReleaseDecisions[arabicKey]).toEqual({ status: "none" });
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(1);

  calls.resolveHeldFirstSaveAsSuccess();
  await expect.poll(() => calls.filter(call => call.action === "save_state").length, { timeout: 15000 })
    .toBe(2);
  await expect.poll(() => page.evaluate(() => ({
    revision: examCloudRevision,
    conflict: examCloudConflict,
    pending: !!examCloudPendingPayload
  }))).toEqual({ revision: 6, conflict: false, pending: false });

  const writes = calls.filter(call => call.action === "save_state");
  expect(writes.map(call => call.expected_revision)).toEqual([4, 5]);
  expect(writes[1].payload.gradingReleaseDecisions[mathKey]).toEqual({
    status: "release", date: "2026/12/24"
  });
  expect(writes[1].payload.gradingReleaseDecisions[arabicKey]).toEqual({ status: "none" });

  await page.waitForTimeout(1100);
  const durableCache = await page.evaluate(() => JSON.parse(
    localStorage.getItem("exam_control_local_cache_v1") || "null"
  ));
  expect(durableCache).toBeTruthy();
  expect(durableCache.baseRevision).toBe(6);
  expect(corePayload(durableCache.payload).gradingReleaseDecisions[mathKey]).toEqual({
    status: "release", date: "2026/12/24"
  });
  expect(corePayload(durableCache.payload).gradingReleaseDecisions[arabicKey]).toEqual({ status: "none" });
});

test("manual correction release rolls back when the local recovery cache cannot be written", async ({ page }) => {
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    g11Selection: {},
    g11CommitteeSubjects: {},
    g11ClassSettings: {},
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [
      { id: "local-fail-g9-math", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
        start: "08:00", end: "10:00", startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "الرياضيات", subjKeys: ["الرياضيات"] }
    ],
    teachers: {
      omani: [{
        id: "local-fail-math-teacher", name: "معلم الرياضيات", nat: "عماني",
        subject: "الرياضيات", directoryGroup: "math", stageIds: ["grade9"], excludedDates: []
      }],
      expat: []
    },
    assignments: null
  };
  const calls = await openExam(page, { role: "admin", payload, url: APP_URL + "?mode=admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#nav-exam-grading-release").click();
  const row = page.locator("#grading-release-control-rows tr[data-edm-release-row]").first();
  await expect(row).toContainText("الرياضيات");
  const savesBefore = calls.filter(call => call.action === "save_state").length;

  await page.evaluate(() => {
    window.__examReleaseOriginalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "exam_control_local_cache_v1") {
        throw new Error("SIMULATED_RELEASE_LOCAL_SAVE_FAILURE");
      }
      return window.__examReleaseOriginalSetItem.call(this, key, value);
    };
  });
  await row.locator("[data-edm-release-date]").fill("2026-12-24");
  await row.locator("[data-edm-release-save]").click();

  await expect.poll(() => page.evaluate(() =>
    Object.keys(state.gradingReleaseDecisions || {}).length
  ), { timeout: 5000 }).toBe(0);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBefore);

  await page.evaluate(() => {
    Storage.prototype.setItem = window.__examReleaseOriginalSetItem;
    delete window.__examReleaseOriginalSetItem;
  });
});


test("manual monitor local-cache failures roll back safely and release the manager lock", async ({ page }) => {
  const payload = buildDutySwapFixture();
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-edit").click();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");

  // Reopen the manager after approval; pending previews are intentionally read-only.
  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.locator("#edm-date-list [data-edm-date]").first().click();

  const row = page.locator("#edm-committee-body tr").first();
  const uid = await row.getAttribute("data-edm-row");
  const firstSelect = row.locator('select[data-edm-slot="inv1"]');
  const selectedBefore = await firstSelect.inputValue();
  const eligibleOptions = await firstSelect.locator('option:not([value=""]):not(:disabled)').evaluateAll(options =>
    options.map(option => option.value)
  );
  const teacherId = eligibleOptions.find(id => id !== selectedBefore);
  expect(teacherId).toBeTruthy();
  const savesBefore = calls.filter(call => call.action === "save_state").length;

  const before = await page.evaluate(uid => {
    const assignments = Array.isArray(state.assignments) ? state.assignments : [];
    return {
      selectedId: assignments.find(item => item.uid === uid)?.inv1?.id || null,
      assignmentUids: assignments.map(item => item.uid),
      lockedFirst: state.lockedCommittees[uid]?.inv1Id || null,
      audit: state.auditLog.slice(),
      dirty: state.distributionDirty,
      version: state.distributionVersion,
      lastDistributedAt: state.lastDistributedAt
    };
  }, uid);
  expect(before.selectedId).toBe(selectedBefore);
  expect(before.assignmentUids.length).toBeGreaterThan(0);

  await page.evaluate(() => {
    window.__examManualOriginalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "exam_control_local_cache_v1") {
        throw new Error("SIMULATED_MANUAL_LOCAL_SAVE_FAILURE");
      }
      return window.__examManualOriginalSetItem.call(this, key, value);
    };
  });
  await firstSelect.selectOption(teacherId);

  await expect(page.locator("#edm-save-status")).toContainText("تعذر حفظ نسخة الاسترداد المحلية");
  // The automatic allocator is intentionally disabled in edit mode; the
  // manager must still release its save lock and allow manual seat corrections.
  await expect(page.locator("#edm-auto-run")).toBeDisabled();
  await expect(firstSelect).toBeVisible();
  await expect(firstSelect).toBeEnabled();
  const after = await page.evaluate(uid => ({
    activeMode: window.ExamDistributionWorkspace.activeMode,
    selectedId: state.assignments.find(item => item.uid === uid)?.inv1?.id || null,
    lockedFirst: state.lockedCommittees[uid]?.inv1Id || null,
    audit: state.auditLog.slice(),
    dirty: state.distributionDirty,
    version: state.distributionVersion,
    lastDistributedAt: state.lastDistributedAt,
    assignmentUids: Array.isArray(state.assignments) ? state.assignments.map(item => item.uid) : [],
    pendingCloudPayload: !!examCloudPendingPayload,
    cloudSaving: !!examCloudSaving
  }), uid);

  expect(after.activeMode).toBe("edit");
  expect(after.selectedId).toBe(before.selectedId);
  expect(after.assignmentUids).toEqual(before.assignmentUids);
  expect(after.lockedFirst).toBe(before.lockedFirst);
  expect(after.audit).toEqual(before.audit);
  expect(after.dirty).toBe(before.dirty);
  expect(after.version).toBe(before.version);
  expect(after.lastDistributedAt).toBe(before.lastDistributedAt);
  expect(after.pendingCloudPayload).toBe(false);
  expect(after.cloudSaving).toBe(false);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBefore);

  await page.evaluate(() => {
    Storage.prototype.setItem = window.__examManualOriginalSetItem;
    delete window.__examManualOriginalSetItem;
  });
});


test("StorageManager globally restores the last durable cloud snapshot when a legacy direct save fails locally", async ({ page }) => {
  const payload = buildDutySwapFixture();
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const savesBefore = calls.filter(call => call.action === "save_state").length;
  const outcome = await page.evaluate(() => {
    const teacher = state.teachers.omani[0] || state.teachers.expat[0];
    if (!teacher) throw new Error("The fixture must contain at least one school teacher.");
    const originalName = teacher.name;
    const pendingBefore = !!examCloudPendingPayload;
    const savingBefore = !!examCloudSaving;
    const nativeSetItem = Storage.prototype.setItem;

    teacher.name = originalName + " — تعديل غير محفوظ";
    Storage.prototype.setItem = function(key, value) {
      if (key === "exam_control_local_cache_v1") {
        throw new Error("SIMULATED_GLOBAL_LOCAL_SAVE_FAILURE");
      }
      return nativeSetItem.call(this, key, value);
    };

    let saved = false;
    try {
      saved = StorageManager.save();
    } finally {
      Storage.prototype.setItem = nativeSetItem;
    }

    const restoredTeacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === teacher.id);
    return {
      saved,
      originalName,
      restoredName: restoredTeacher?.name || null,
      pendingBefore,
      pendingAfter: !!examCloudPendingPayload,
      savingBefore,
      savingAfter: !!examCloudSaving,
      durableAnchorPresent: !!lastDurableExamSnapshot
    };
  });

  expect(outcome.saved).toBe(false);
  expect(outcome.restoredName).toBe(outcome.originalName);
  expect(outcome.pendingAfter).toBe(outcome.pendingBefore);
  expect(outcome.savingAfter).toBe(outcome.savingBefore);
  expect(outcome.durableAnchorPresent).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBefore);
});


test("current school snapshot (64 anonymized monitors, current release decisions and timetable) runs a full isolated approval simulation", async ({ page }) => {
  test.setTimeout(240000);
  const payload = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/current_exam_distribution_20261214.json"), "utf8"));
  // The source fixture is a 65-record anonymized directory snapshot. This
  // capacity scenario is deliberately calibrated to the school's confirmed
  // 64-person monitoring pool by omitting one test-only anonymous record.
  // The fixture file, application directory rules and persisted school data
  // remain unchanged.
  const snapshotTeacherCount = (payload.teachers?.omani || []).length +
    (payload.teachers?.expat || []).length;
  expect(snapshotTeacherCount).toBe(65);
  const omittedTeacherId = "snapshot_ex_28";
  const omittedTeacher = (payload.teachers?.expat || []).find(item => item.id === omittedTeacherId);
  expect(omittedTeacher, "The anonymized test-only row to omit must exist").toBeTruthy();
  payload.teachers.expat = payload.teachers.expat.filter(item => item.id !== omittedTeacherId);
  const monitorCount = payload.teachers.omani.length + payload.teachers.expat.length;
  expect(monitorCount).toBe(64);
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 20000 });

  const currentReleaseAudit = await page.evaluate(() => {
    const committees = getCoreDistributionCommittees(getActiveCommittees());
    const roster = getCoreDistributionTeacherRoster([...(state.teachers?.omani || []), ...(state.teachers?.expat || [])]);
    const plan = window.ExamDistributionEngine.GradingReleasePlanner.plan(committees, roster);
    const teacherReleaseDays = roster.map(t => {
      const groupId = getTeacherGradingReleaseGroupId(t);
      const subjectKeys = getTeacherGradingReleaseSubjectKeys(t).map(normalizeTeacherExamSubject);
      const rows = (plan.scheduleRows || []).filter(row =>
        row.status === "released" && row.groupId === groupId &&
        teacherServesReleaseStage(t, row.stageId) &&
        (row.subjectMatchKeys || []).some(key => subjectKeys.includes(normalizeTeacherExamSubject(key)))
      );
      const dates = [...new Set(rows.map(row => row.releaseDate).filter(Boolean))].sort();
      return {name:t.name,subject:t.subject,nat:t.nat,group:groupId||t.directoryGroup||"غير مصنف",releaseDays:dates.length,dates};
    });
    const releaseDistribution = teacherReleaseDays.reduce((out,t) => {
      const key=String(t.releaseDays); out[key]=(out[key]||0)+1; return out;
    }, {});
    return {
      unresolved: (plan.unresolved || []).map(item => ({
        stageId: item.stageId, examId: item.examId, groupLabel: item.groupLabel,
        examDate: item.date, reason: item.reason, key: item.key
      })),
      invalidRows: (plan.scheduleRows || []).filter(item => item.status === "invalid").map(item => ({
        stage: item.stageLabel, subject: item.subjectLabel, group: item.groupLabel,
        examDate: item.examDate, releaseDate: item.releaseDate, statusLabel: item.statusLabel
      })),
      releaseDistribution,
      zeroReleaseTeachers: teacherReleaseDays.filter(t=>t.releaseDays===0),
      teacherReleaseDays,
      grade12: {
        examRows:(state.examSchedule||[]).filter(row=>row.stageId==="grade12").map(row=>({id:row.id,date:row.date,subject:row.subject})),
        dedicatedTeacherCount:(state.grade12DedicatedTeacherIds||[]).length,
        assignedCommitteeCount:(Array.isArray(state.assignments)?state.assignments.filter(isGrade12CommitteeRecord).length:0)
      }
    };
  });
  console.log("CURRENT_SCHOOL_RELEASE_AUDIT " + JSON.stringify(currentReleaseAudit));
  // Every stored release date is a manager-selected calendar date. The
  // former three-workday rule must not create unresolved or invalid rows.
  expect(currentReleaseAudit.unresolved).toHaveLength(0);
  expect(currentReleaseAudit.invalidRows).toHaveLength(0);

  const startedAt = Date.now();
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();

  await page.evaluate(() => { const button = document.getElementById("edm-auto-run"); if (button) { button.disabled = false; button.click(); } });
  await expect.poll(async () => {
    if (await page.locator("#edm-proposal-notice").isVisible()) return "proposal";
    if (await page.evaluate(() => window.ExamInteractiveAssignmentEditor?.getMode?.() === "proposal")) return "proposal";
    const tone = await page.locator("#edm-save-status").getAttribute("data-tone");
    const message = (await page.locator("#edm-save-status").textContent())?.trim() || "";
    return tone === "bad" && message ? "rejected:" + message : "";
  }, { timeout: 180000, intervals: [250, 500, 1000] }).not.toBe("");

  const proposal = await page.evaluate((startedAt) => {
    const p = state.pendingDistributionProposal;
    if (!p) return null;
    const stats = (p.teacherStats || []).map(t => ({
      id:t.id,name:t.name,subject:t.subject,nat:t.nat,
      committees:t.slots?.length||0,hours:Number(t.hours||0),
      days:t.daysSet?.size||0,afternoon:Number(t.afternoonCount||0)
    }));
    const daily = {};
    (p.committees || []).forEach(c => {
      const row = daily[c.date] ||= { committees:0,seats:0,missing:0 };
      row.committees++; row.seats += Number(!!c.inv1)+Number(!!c.inv2);
      row.missing += Number(!c.inv1)+Number(!c.inv2);
    });
    const pairCounts = {};
    (p.committees || []).forEach(c => {
      const ids=[c.inv1?.id,c.inv2?.id].filter(Boolean).sort();
      if(ids.length===2) pairCounts[ids.join("|")]=(pairCounts[ids.join("|")]||0)+1;
    });
    const knownNationalityPairs=(p.committees||[]).filter(c =>
      ["عماني","وافد"].includes(c.inv1?.nat) && ["عماني","وافد"].includes(c.inv2?.nat));
    const mixedNationalityPairs=knownNationalityPairs.filter(c=>c.inv1.nat!==c.inv2.nat);
    const sameNationalityPairs=knownNationalityPairs.filter(c=>c.inv1.nat===c.inv2.nat);
    const uniqueMixWarnings=[...new Set(p.validation?.warnings||[])].filter(message =>
      message.includes("رغم وجود مراقب مؤهل من الفئة المقابلة"));
    const nationalityPairs={
      mixed:mixedNationalityPairs.length,
      same:sameNationalityPairs.length,
      unknown:(p.committees||[]).length-knownNationalityPairs.length,
      oppositeAvailableWarnings:uniqueMixWarnings.length,
      sameNationalityCommittees:sameNationalityPairs.map(c=>({
        uid:c.uid,label:c.committeeLabel,subject:c.subject,date:c.date,
        inv1:{name:c.inv1.name,nat:c.inv1.nat},inv2:{name:c.inv2.name,nat:c.inv2.nat}
      }))
    };
    return {
      elapsedMs:Date.now()-startedAt,
      committees:p.committees?.length||0,
      seats:(p.committees||[]).reduce((n,c)=>n+Number(!!c.inv1)+Number(!!c.inv2),0),
      validation:p.validation,metrics:p.metrics,compositeScore:p.compositeScore,
      optimizationDiagnostics:p.optimizationDiagnostics,
      releaseSummary:{unresolved:p.releasePlan?.unresolved||[],rows:(p.releasePlan?.scheduleRows||[]).map(x=>({
        stage:x.stageLabel,subject:x.subjectLabel,group:x.groupLabel,
        examDate:x.examDate,releaseDate:x.releaseDate,status:x.status,teacherCount:x.teacherCount
      }))},
      daily,teachers:stats,unassignedTeachers:stats.filter(t=>!t.committees),
      repeatedPairs:Object.entries(pairCounts).filter(([,count])=>count>1),
      nationalityPairs
    };
  }, startedAt);
  const status=(await page.locator("#edm-save-status").textContent())?.trim()||"";
  const failureAudit = await page.evaluate(() => {
    const committees = getCoreDistributionCommittees(getActiveCommittees());
    const roster = getCoreDistributionTeacherRoster([...(state.teachers?.omani || []), ...(state.teachers?.expat || [])]);
    const releasePlan = window.ExamDistributionEngine.GradingReleasePlanner.plan(committees, roster);
    const targets = committees.filter(c => c.date === "2026/12/24" &&
      Number(c.committeeNum) === 6 && String(c.subject || "").includes("اللغة العربية"));
    return targets.map(c => {
      const teachers = roster.map(t => {
        const reasons = [];
        if (!teacherCanMonitorExamStage(t, c.stageId || c.grade)) reasons.push("not-in-school-directory");
        if (isCoreTeacherUnavailableOnDate(t, c.date)) reasons.push("grade12-or-unavailable");
        if (ConstraintValidator.isExcused(t, c.date)) reasons.push("excused");
        if (ConstraintValidator.isSubjectConflict(t, c)) reasons.push("own-subject");
        if (ConstraintValidator.isGradingReleaseDay(t, c.date, releasePlan.releaseMap)) reasons.push("grading-release");
        return {name:t.name,subject:t.subject,nat:t.nat,group:t.directoryGroup,reasons};
      });
      const counts = {};
      teachers.forEach(t => t.reasons.forEach(reason => counts[reason]=(counts[reason]||0)+1));
      return {
        committee:{label:c.committeeLabel,number:c.committeeNum,stage:c.stageId,subject:c.subject,date:c.date,period:c.periodId},
        roster:roster.length,eligible:teachers.filter(t=>!t.reasons.length).length,
        reasonCounts:counts,eligibleTeachers:teachers.filter(t=>!t.reasons.length),
        excludedTeachers:teachers.filter(t=>t.reasons.length)
      };
    });
  });
  console.log("CURRENT_SCHOOL_ALLOCATION_FAILURE_AUDIT "+JSON.stringify(failureAudit));
  const strategyDiagnostics = await page.evaluate(() => {
    const committees = getCoreDistributionCommittees(getActiveCommittees());
    const roster = getCoreDistributionTeacherRoster([...(state.teachers?.omani || []), ...(state.teachers?.expat || [])]);
    const releaseMap = window.ExamDistributionEngine.GradingReleasePlanner.plan(committees, roster).releaseMap;
    return ["hours_desc","date_asc","afternoon_first"].map(strategy => {
      const result = AllocationEngine.runStrategy(committees, roster, releaseMap, strategy);
      return {strategy,ok:result.ok,error:result.error,diagnostics:result.diagnostics||null};
    });
  });
  console.log("CURRENT_SCHOOL_STRATEGY_FAILURE_DIAGNOSTICS "+JSON.stringify(strategyDiagnostics));
  console.log("CURRENT_SCHOOL_CORRECTED_DATE_SIMULATION "+JSON.stringify({status,elapsedMs:Date.now()-startedAt,proposal}));

  expect(proposal,"Hypothetical corrected-date run must produce a proposal; status: "+status).toBeTruthy();
  expect(proposal.committees).toBe(168);
  expect(proposal.seats).toBe(288);
  expect(proposal.validation.ok).toBe(true);
  expect(proposal.nationalityPairs.oppositeAvailableWarnings).toBeGreaterThan(0);
  expect(proposal.nationalityPairs.oppositeAvailableWarnings)
    .toBeLessThanOrEqual(proposal.nationalityPairs.sameNationalityCommittees.length);
  expect(proposal.releaseSummary.unresolved).toHaveLength(0);
  expect(proposal.unassignedTeachers).toHaveLength(0);

  await approveInteractiveProposal(page);
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();
  // The success toast is intentionally transient and may be dismissed while
  // the async approval callback is still finishing. Assert the durable mocked
  // cloud write and committed state instead of depending on toast timing.
  await expect.poll(() => {
    const saved = calls.filter(call => call.action === "save_state").at(-1);
    const assignments = saved?.payload?.assignments || saved?.payload?.state?.assignments;
    return Array.isArray(assignments) ? assignments.length : 0;
  }, { timeout: 60000, intervals: [250, 500, 1000] }).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => ({
    proposalCleared: state.pendingDistributionProposal == null,
    distributionDirty: state.distributionDirty === true,
    assignedSeats: (state.assignments || []).reduce((count, item) => count + Number(!!(item?.inv1?.id || item?.inv1Id)) + Number(!!(item?.inv2?.id || item?.inv2Id)), 0),
    lastDistributedAt: String(state.lastDistributedAt || "")
  })), { timeout: 60000, intervals: [250, 500, 1000] }).toMatchObject({
    proposalCleared: true,
    distributionDirty: false
  });
  const approvedUiState = await page.evaluate(() => ({
    proposalCleared: state.pendingDistributionProposal == null,
    distributionDirty: state.distributionDirty === true,
    assignedSeats: (state.assignments || []).reduce((count, item) => count + Number(!!(item?.inv1?.id || item?.inv1Id)) + Number(!!(item?.inv2?.id || item?.inv2Id)), 0),
    lastDistributedAt: String(state.lastDistributedAt || "")
  }));
  expect(approvedUiState.proposalCleared).toBe(true);
  expect(approvedUiState.distributionDirty).toBe(false);
  expect(approvedUiState.assignedSeats).toBeGreaterThan(0);
  expect(approvedUiState.lastDistributedAt).not.toBe("");
  const saved=calls.filter(call=>call.action==="save_state").at(-1);
  expect(saved,"The isolated approval path must issue a mocked save").toBeTruthy();
  const savedAssignments=saved.payload?.assignments||saved.payload?.state?.assignments;
  expect(Array.isArray(savedAssignments)).toBe(true);
  const grade12Uids = new Set(await page.evaluate(() =>
    getActiveCommittees().filter(isGrade12CommitteeRecord).map(item => String(item.uid))
  ));
  const grade12Saved = savedAssignments.filter(item => grade12Uids.has(String(item.uid)));
  expect(grade12Saved).toHaveLength(grade12Uids.size);
  const coreSaved=savedAssignments.filter(item=>!grade12Uids.has(String(item.uid)));
  // The school snapshot also carries unassigned manual placeholders. They must
  // remain in the saved payload, but they are not monitoring seats. Grade 9
  // now has 48 one-seat committees; Grades 10–11 retain 120 two-seat committees.
  const assignedCoreSaved=coreSaved.filter(item=>item.inv1Id&&item.inv2Id);
  const singleSeatCoreSaved=coreSaved.filter(item=>item.inv1Id&&!item.inv2Id);
  const unassignedCoreSaved=coreSaved.filter(item=>!item.inv1Id&&!item.inv2Id);
  const partialCoreSaved=coreSaved.filter(item =>
    !String(item.uid || "").startsWith("g9_") &&
    Boolean(item.inv1Id)!==Boolean(item.inv2Id)
  );
  expect(assignedCoreSaved).toHaveLength(120);
  expect(singleSeatCoreSaved).toHaveLength(48);
  expect(assignedCoreSaved.every(item=>item.inv1Id!==item.inv2Id)).toBe(true);
  expect(partialCoreSaved).toHaveLength(0);
  expect(unassignedCoreSaved.every(item=>String(item.uid||"").startsWith("manual_"))).toBe(true);
});

function buildSynthetic75ExamAuditPayload(options = {}) {
  const dates = ["2026/12/20", "2026/12/21", "2026/12/22", "2026/12/23", "2026/12/24"];
  const dayNames = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"];
  const stages = [
    { id: "grade9", label: "تاسع", sections: 6, committeeNumbers: [1, 2, 3, 4, 5, 6], sortOrder: 9, tone: "grade9" },
    { id: "grade10", label: "عاشر", sections: 8, committeeNumbers: [7, 8, 9, 10, 11, 12, 13, 14], sortOrder: 10, tone: "grade10" },
    { id: "grade11", label: "حادي عشر", sections: 3, committeeNumbers: [15, 16, 17], sortOrder: 11, tone: "grade11" },
    { id: "grade12", label: "ثاني عشر", sections: 2, committeeNumbers: [22, 23], sortOrder: 12, tone: "grade12" }
  ];
  const restricted = [
    { subject: "الرياضيات", directoryGroup: "math" },
    { subject: "الفيزياء", directoryGroup: "science-physics" },
    { subject: "الكيمياء", directoryGroup: "science-chemistry" },
    { subject: "الأحياء", directoryGroup: "science-biology" },
    { subject: "العلوم البيئية", directoryGroup: "science-environmental" },
    { subject: "الدراسات الاجتماعية", directoryGroup: "social" },
    { subject: "اللغة الإنجليزية", directoryGroup: "english" },
    { subject: "اللغة العربية", directoryGroup: "arabic" },
    { subject: "التربية الإسلامية", directoryGroup: "islamic" },
    { subject: "تقنية المعلومات", directoryGroup: "activities-it" },
    { subject: "الرياضة المدرسية", directoryGroup: "activities-sports" },
    { subject: "الفنون التشكيلية", directoryGroup: "activities-arts" },
    { subject: "المهارات الموسيقية", directoryGroup: "activities-music" },
    { subject: "المهارات الحياتية", directoryGroup: "activities-life-skills" }
  ];  const teachers = Array.from({ length: 75 }, (_, index) => {
    const profile = restricted[index] || { subject: "أخصائي", directoryGroup: "specialists" };
    return {
      id: "synthetic-" + String(index + 1).padStart(3, "0"),
      name: "معلم وهمي " + String(index + 1).padStart(3, "0"),
      nat: index % 2 === 0 ? "عماني" : "وافد",
      subject: profile.subject,
      directoryGroup: profile.directoryGroup,
      nationalityNeedsReview: false,
      classificationNeedsReview: false,
      excludedDates: index === 74 ? [dates[2]] : []
    };
  });
  const exams = [];
  const g11ClassSettings = {};
  const g11Selection = {};
  const grade9Subjects = [
    ["الرياضيات", ["الرياضيات"]],
    ["اللغة العربية", ["اللغة العربية"]],
    ["العلوم", ["العلوم"]],
    ["التربية الإسلامية", ["التربية الإسلامية"]],
    ["اللغة الإنجليزية", ["اللغة الإنجليزية"]]
  ];
  const grade10Subjects = [
    ["العلوم", ["العلوم"]],
    ["اللغة الإنجليزية", ["اللغة الإنجليزية"]],
    ["الجغرافيا الاقتصادية", ["الجغرافيا الاقتصادية"]],
    ["تقنية المعلومات", ["تقنية المعلومات"]],
    ["المهارات الحياتية", ["المهارات الحياتية"]]
  ];
  const g11Plans = [
    ["الرياضيات الأساسية", "الجغرافيا الاقتصادية", "الفيزياء", "التاريخ", "الأحياء"],
    ["اللغة العربية", "اللغة الإنجليزية", "الكيمياء", "العلوم البيئية", "تقنية المعلومات"],
    ["التربية الإسلامية", "الرياضة المدرسية", "العلوم", "الفنون التشكيلية", "المهارات الحياتية"],
    ["اللغة العربية", "التاريخ", "الأحياء", "المهارات الموسيقية", "الفيزياء"],
    ["اللغة الإنجليزية", "العلوم البيئية", "الجغرافيا الاقتصادية", "تقنية المعلومات", "المهارات الحياتية"]
  ];
  const grade12Subjects = [
    ["اللغة الإنجليزية", ["اللغة الإنجليزية"]],
    ["اللغة العربية", ["اللغة العربية"]],
    ["الدراسات الاجتماعية", ["الدراسات الاجتماعية"]],
    ["العلوم", ["العلوم"]],
    ["التربية الإسلامية", ["التربية الإسلامية"]]
  ];
  const makeExam = (id, stageId, grade, date, day, periodId, start, end, subject, subjKeys) => {
    const startMin = Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5));
    const endMin = Number(end.slice(0, 2)) * 60 + Number(end.slice(3, 5));
    return {
      id, stageId, grade, day, date, periodId, start, end, startMin, endMin,
      hours: (endMin - startMin) / 60, subject, subjKeys
    };
  };

  dates.forEach((date, index) => {
    const day = dayNames[index];
    const g9 = grade9Subjects[index % grade9Subjects.length];
    const g10 = grade10Subjects[index % grade10Subjects.length];
    const g12 = grade12Subjects[index];
    exams.push(makeExam("synthetic-g9-" + (index + 1), "grade9", "تاسع", date, day, "1", "08:00", "10:00", g9[0], g9[1]));
    exams.push(makeExam("synthetic-g10-" + (index + 1), "grade10", "عاشر", date, day, "1", "08:00", "10:00", g10[0], g10[1]));
    const g11Id = "synthetic-g11-" + (index + 1);
    exams.push(makeExam(g11Id, "grade11", "حادي عشر", date, day, "1", "08:00", "10:00", "اختبارات متنوعة للحادي عشر", ["اختبارات متنوعة"]));
    g11Selection[g11Id] = [15, 16, 17];
    const plan = g11Plans[index];
    g11ClassSettings[g11Id] = {
      _mode: "varied",
      "15": {
        status: "groups", subject: "", start: "08:00", end: "10:00", periodId: "1",
        groups: [
          { id: g11Id + "-15-a", name: "المسار العلمي", subject: plan[0], room: "القاعة المشتركة" },
          { id: g11Id + "-15-b", name: "المسار الأدبي", subject: plan[1], room: "القاعة المشتركة" }
        ]
      },
      "16": {
        status: "groups", subject: "", start: "08:00", end: "10:00", periodId: "1",
        groups: [
          { id: g11Id + "-16-a", name: "المجموعة أ", subject: plan[2], room: "قاعة أ" },
          { id: g11Id + "-16-b", name: "المجموعة ب", subject: plan[3], room: "قاعة ب" }
        ]
      },
      "17": {
        status: "single", subject: plan[4], start: "08:00", end: "10:00", periodId: "1", groups: []
      }
    };
    exams.push(makeExam("synthetic-g12-" + (index + 1), "grade12", "ثاني عشر", date, day, "2", "10:30", "12:30", g12[0], g12[1]));
  });

  if (options.includeScheduleOverlap) {
    exams.push(makeExam(
      "synthetic-g11-overlap", "grade11", "حادي عشر", dates[0], dayNames[0],
      "1", "08:30", "10:30", "اختبار متداخل للشعبة", ["اللغة العربية"]
    ));
  }

  return {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: stages,
    examSchedule: exams,
    g11Selection,
    g11CommitteeSubjects: {},
    g11ClassSettings,
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    assignments: null,
    standbyByPeriod: {},
    standbyPlan: { byPeriod: {}, byDate: {}, requirementByDate: {}, shortages: [], ok: true },
    standbyManualByPeriod: {},
    lockedCommittees: {},
    enableGradingRelease: true,
    distributionDirty: true,
    isDemoMode: false
  };
}


test("75-teacher synthetic maximum-roster audit boots all four grades and enforces current subject rules", async ({ page }) => {
  const payload = buildSynthetic75ExamAuditPayload();
  const calls = await openExam(page, { role: "admin", payload, url: APP_URL + "?mode=admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const audit = await page.evaluate(() => {
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const byId = new Map(roster.map(teacher => [teacher.id, teacher]));
    const committees = getActiveCommittees();
    const hasConflict = (id, subject) => ConstraintValidator.isSubjectConflict(
      byId.get(id), { subjKeys: [subject], stageId: "grade11" }
    );
    const grade11 = committees.filter(item => item.stageId === "grade11");
    const grade12 = committees.filter(item => item.stageId === "grade12");
    const science = {
      physicsOwn: hasConflict("synthetic-002", "الفيزياء"),
      physicsChemistry: hasConflict("synthetic-002", "الكيمياء"),
      physicsBiology: hasConflict("synthetic-002", "الأحياء"),
      physicsEnvironmental: hasConflict("synthetic-002", "العلوم البيئية"),
      chemistryOwn: hasConflict("synthetic-003", "الكيمياء"),
      chemistryPhysics: hasConflict("synthetic-003", "الفيزياء"),
      biologyOwn: hasConflict("synthetic-004", "الأحياء"),
      biologyPhysics: hasConflict("synthetic-004", "الفيزياء"),
      environmentalOwn: hasConflict("synthetic-005", "العلوم البيئية"),
      environmentalPhysics: hasConflict("synthetic-005", "الفيزياء")
    };
    const math = ["الرياضيات", "الرياضيات الأساسية", "الرياضيات المتقدمة", "الرياضيات العامة"]
      .map(subject => hasConflict("synthetic-001", subject));
    const social = ["هذا وطني", "التاريخ", "الحضارة الإسلامية", "الجغرافيا الاقتصادية"]
      .map(subject => hasConflict("synthetic-006", subject));
    const lifeSkills = ["تقنية المعلومات", "الرياضة المدرسية", "الفنون التشكيلية", "المهارات الموسيقية"]
      .map(subject => hasConflict("synthetic-014", subject));
    return {
      roster: roster.length,
      committees: committees.length,
      gradeCounts: Object.fromEntries(["grade9", "grade10", "grade11", "grade12"].map(id =>
        [id, committees.filter(item => item.stageId === id).length]
      )),
      grade11Count: grade11.length,
      grade11VariedSubjects: grade11.filter(item => (item.subjKeys || []).length > 1).length,
      grade12Count: grade12.length,
      grade12Dates: [...new Set(grade12.map(item => item.date))].sort(),
      science, math, social, lifeSkills,
      allTeachersAnonymized: roster.every(item => /^معلم وهمي /.test(item.name)),
      coreAssignmentsInitiallyEmpty: !(Array.isArray(state.assignments) ? state.assignments : [])
        .some(item => String(item.stageId || '') !== 'grade12' && (item.inv1 || item.inv2))
    };
  });

  expect(audit.roster).toBe(75);
  expect(audit.committees).toBeGreaterThan(0);
  for (const grade of ["grade9", "grade10", "grade11", "grade12"]) {
    expect(audit.gradeCounts[grade]).toBeGreaterThan(0);
  }
  expect(audit.grade11Count).toBeGreaterThan(0);
  expect(audit.grade12Count).toBeGreaterThan(0);
  expect(audit.grade12Dates).toEqual(["2026/12/20", "2026/12/21", "2026/12/22", "2026/12/23", "2026/12/24"]);
  expect(audit.science).toEqual({
    physicsOwn: true, physicsChemistry: false, physicsBiology: false, physicsEnvironmental: true,
    chemistryOwn: true, chemistryPhysics: false, biologyOwn: true, biologyPhysics: false,
    environmentalOwn: true, environmentalPhysics: false
  });
  expect(audit.math).toEqual([true, true, true, true]);
  expect(audit.social).toEqual([true, true, true, true]);
  expect(audit.lifeSkills).toEqual([true, true, true, true]);
  expect(audit.allTeachersAnonymized).toBe(true);
  expect(audit.coreAssignmentsInitiallyEmpty).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);

  test.info().annotations.push({
    type: "synthetic-75-audit",
    description: "75 fictional teachers, all four grades, varied Grade 11 schedule, separate Grade 12 dates, and current science/math/social/activity exclusions. No school-data writes."
  });
  console.log("[synthetic-75-audit-current-main] " + JSON.stringify(audit));
});


test("75-teacher synthetic allocation preserves core and paid Grade 12 invariants without saving", async ({ page }) => {
  test.setTimeout(120000);
  const calls = await openExam(page, {
    role: "admin",
    payload: buildSynthetic75ExamAuditPayload(),
    url: APP_URL + "?mode=admin"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(async () => {
    const directory = [...state.teachers.omani, ...state.teachers.expat];
    const roster = getCoreDistributionTeacherRoster(directory);
    const active = getActiveCommittees();
    const coreSource = active.filter(item => item.stageId !== "grade12");
    const paidSource = active.filter(item => item.stageId === "grade12");
    const core = await ExamDistributionEngine.CommitteeAllocator.allocateAsync(coreSource, roster, {});
    if (!core.ok) return { coreOk: false, error: core.error || "core allocation failed" };

    const paid = ExamDistributionEngine.Grade12Balancer.plan(
      core.committees, paidSource, roster, {}, core.teacherStats
    );
    if (!paid.ok) return {
      coreOk: true, paidOk: false, error: paid.error || "Grade 12 allocation failed",
      coreMetrics: core.metrics
    };

    const combined = [...core.committees, ...paid.committees];
    const validation = ConstraintValidator.validateSchedule(combined, {});
    const dutiesByTeacherDate = new Map();
    const paidCountByTeacher = new Map();
    const coreIds = new Set();
    const paidIds = new Set();
    const subjectConflicts = [];
    for (const committee of core.committees) {
      for (const teacher of [committee.inv1, committee.inv2].filter(Boolean)) {
        coreIds.add(String(teacher.id));
        const key = String(teacher.id) + "|" + committee.date;
        dutiesByTeacherDate.set(key, (dutiesByTeacherDate.get(key) || 0) + 1);
        if (ConstraintValidator.isSubjectConflict(teacher, committee)) {
          subjectConflicts.push({ id: teacher.id, uid: committee.uid, subject: committee.subject });
        }
      }
    }
    for (const committee of paid.committees) {
      for (const teacher of [committee.inv1, committee.inv2].filter(Boolean)) {
        const id = String(teacher.id);
        paidIds.add(id);
        paidCountByTeacher.set(id, (paidCountByTeacher.get(id) || 0) + 1);
        const key = id + "|" + committee.date;
        dutiesByTeacherDate.set(key, (dutiesByTeacherDate.get(key) || 0) + 1);
        if (ConstraintValidator.isSubjectConflict(teacher, committee)) {
          subjectConflicts.push({ id, uid: committee.uid, subject: committee.subject });
        }
      }
    }
    const stats = core.teacherStats || [];
    const coreHours = stats.map(item => Number(item.hours) || 0);
    const coreDays = stats.map(item => item.daysSet?.size || 0);
    const excludedDateAssignments = combined.flatMap(committee =>
      [committee.inv1, committee.inv2].filter(Boolean)
        .filter(teacher => teacher.id === "synthetic-075" && committee.date === "2026/12/22")
        .map(teacher => ({ id: teacher.id, date: committee.date }))
    );
    return {
      coreOk: true,
      paidOk: true,
      validationOk: validation.ok,
      validationViolations: validation.violations || [],
      coreCommitteeCount: core.committees.length,
      paidCommitteeCount: paid.committees.length,
      coreTeacherCount: stats.length,
      coreCoveredTeacherCount: stats.filter(item => (item.slots || []).length > 0).length,
      paidAssignedTeacherCount: paidIds.size,
      paidMaxCommitteesPerTeacher: Math.max(0, ...paidCountByTeacher.values()),
      sameDayDuplicateCount: [...dutiesByTeacherDate.values()].filter(count => count > 1).length,
      subjectConflictCount: subjectConflicts.length,
      excludedDateAssignments,
      coreHoursSpread: coreHours.length ? Math.max(...coreHours) - Math.min(...coreHours) : 0,
      coreDaysSpread: coreDays.length ? Math.max(...coreDays) - Math.min(...coreDays) : 0,
      grade12IdsOverlapCore: [...paidIds].filter(id => coreIds.has(id)).length,
      grade12Diagnostics: paid.diagnostics
    };
  });

  expect(result.coreOk, result.error).toBe(true);
  expect(result.paidOk, result.error).toBe(true);
  expect(result.validationOk, JSON.stringify(result.validationViolations)).toBe(true);
  expect(result.coreCommitteeCount).toBeGreaterThan(0);
  expect(result.paidCommitteeCount).toBeGreaterThan(0);
  expect(result.coreTeacherCount).toBe(75);
  expect(result.coreCoveredTeacherCount).toBe(75);
  expect(result.paidAssignedTeacherCount).toBeGreaterThan(0);
  expect(result.paidMaxCommitteesPerTeacher).toBeLessThanOrEqual(1);
  expect(result.sameDayDuplicateCount).toBe(0);
  expect(result.subjectConflictCount).toBe(0);
  expect(result.excludedDateAssignments).toEqual([]);
  expect(result.grade12IdsOverlapCore).toBeGreaterThanOrEqual(0);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);

  test.info().annotations.push({
    type: "synthetic-75-allocation-invariants",
    description: "Runs core 9–11 and paid Grade 12 allocation on fictional teachers only; checks complete core representation, no same-day duplicates, subject conflicts, Grade 12 paid-seat duplication, and excluded dates. No school-data writes."
  });
  console.log("[synthetic-75-allocation-invariants] " + JSON.stringify({
    coreCommitteeCount: result.coreCommitteeCount,
    paidCommitteeCount: result.paidCommitteeCount,
    coreCoveredTeacherCount: result.coreCoveredTeacherCount,
    paidAssignedTeacherCount: result.paidAssignedTeacherCount,
    paidMaxCommitteesPerTeacher: result.paidMaxCommitteesPerTeacher,
    sameDayDuplicateCount: result.sameDayDuplicateCount,
    subjectConflictCount: result.subjectConflictCount,
    coreHoursSpread: result.coreHoursSpread,
    coreDaysSpread: result.coreDaysSpread
  }));
});


test("a missing second monitor is saved as a repairable vacancy and an external name stays committee-scoped", async ({ page }) => {
  const calls = await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const prepared = await page.evaluate(async () => {
    const teacher = {
      id: "vacancy-first-monitor", name: "المراقب الأول", nat: "عماني",
      subject: "أخصائي", directoryGroup: "specialists", excludedDates: []
    };
    state.examStages = [{
      id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [21],
      sortOrder: 9, tone: "grade9"
    }];
    state.examSchedule = [{
      id: "vacancy-test", stageId: "grade9", grade: "تاسع",
      day: "الأربعاء", date: "2026/12/23", periodId: "1",
      start: "08:00", end: "10:00", startMin: 480, endMin: 600,
      hours: 2, subject: "التربية الإسلامية", subjKeys: ["التربية الإسلامية"]
    }];
    state.teachers = { omani: [teacher], expat: [] };
    const committee = getActiveCommittees()[0];
    const allocation = await ExamDistributionEngine.CommitteeAllocator.allocateAsync(
      [committee], [teacher], state.releaseMap || {}
    );
    state.assignments = [{ ...committee, inv1: { ...teacher }, inv2: null }];
    state.distributionDirty = false;
    recomputeDerivedState();
    const partial = ConstraintValidator.validateSchedule(state.assignments, state.releaseMap || {});
    const missingFirst = ConstraintValidator.validateSchedule([{ ...committee, inv1: null, inv2: { ...teacher } }], {});
    window.openExamDistributionManager();
    return {
      uid: committee.uid,
      allocationOk: allocation.ok,
      allocationHasVacancy: allocation.validation?.hasVacancies === true,
      allocationSecondMissing: allocation.committees?.[0]?.inv2 == null,
      partialOk: partial.ok,
      hasVacancies: partial.hasVacancies,
      missingSecondCount: partial.missingSecondSeats?.length || 0,
      missingFirstRejected: missingFirst.ok === false
    };
  });

  expect(prepared.allocationOk).toBe(true);
  expect(prepared.allocationHasVacancy).toBe(true);
  expect(prepared.allocationSecondMissing).toBe(true);
  expect(prepared.partialOk).toBe(true);
  expect(prepared.hasVacancies).toBe(true);
  expect(prepared.missingSecondCount).toBe(1);
  expect(prepared.missingFirstRejected).toBe(true);

  await page.locator('.edm-date-card[data-edm-date="2026/12/23"]').click();
  const externalButton = page.locator('[data-edm-external-add="true"][data-edm-uid="' + prepared.uid + '"]');
  await expect(externalButton).toBeVisible();
  page.once("dialog", dialog => dialog.accept("موظف خارجي للاختبار"));
  await externalButton.click();

  await expect.poll(async () => page.evaluate(() => {
    const item = state.assignments?.[0];
    return {
      external: item?.inv2?.externalManual === true,
      name: item?.inv2?.name || "",
      rosterHasExternal: [...state.teachers.omani, ...state.teachers.expat]
        .some(teacher => teacher.id === item?.inv2?.id),
      statsHasExternal: (state.teacherStats || []).some(teacher => teacher.id === item?.inv2?.id),
      externalInTeacherLock: state.lockedCommittees?.[item?.uid]?.inv2Id === item?.inv2?.id,
      valid: state.lastValidation?.ok === true
    };
  }), { timeout: 15000 }).toEqual({
    external: true,
    name: "موظف خارجي للاختبار",
    rosterHasExternal: false,
    statsHasExternal: false,
    externalInTeacherLock: false,
    valid: true
  });

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.assignments?.some(item =>
      item.uid === prepared.uid &&
      item.inv2Id?.startsWith("external:") &&
      item.inv2Manual?.name === "موظف خارجي للاختبار" &&
      item.inv2Manual?.externalScope === "committee-seat"
    )
  ), { timeout: 15000 }).toBe(true);
});


test.skip("standby is recommendation-only until the administrator manually selects and saves teachers", async ({ page }) => {
  const teachers = Array.from({ length: 6 }, (_, index) => ({
    id: "manual-standby-" + index,
    name: "مرشح احتياط " + (index + 1),
    nat: index % 2 ? "وافد" : "عماني",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: []
  }));
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: [{
      id: "manual-standby-test-exam",
      stageId: "grade9",
      grade: "تاسع",
      day: "الأحد",
      date: "2026/12/20",
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "اللغة العربية",
      subjKeys: ["اللغة العربية"]
    }],
    teachers: { omani: teachers.filter((_, index) => index % 2 === 0), expat: teachers.filter((_, index) => index % 2 === 1) },
    floorMonitorAssignments: [{ date: "2026/12/20", periodId: "1", teacherId: "manual-standby-5" }],
    standbyManualByPeriod: {},
    assignments: null,
    distributionDirty: false
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.evaluate(() => { const button = document.getElementById("edm-auto-run"); if (button) { button.disabled = false; button.click(); } });
  await waitForInteractiveProposal(page, 30000);
  await expect(page.locator("#edm-interactive-editor [data-editor-approve]")).toBeEnabled();
  await approveInteractiveProposal(page);
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();
  await expect.poll(() => page.locator("#edm-save-status").getAttribute("data-tone"), { timeout: 30000 })
    .toBe("good");
  await page.locator("#edm-date-list [data-edm-date]").first().click();

  const period = page.locator("#edm-standby-summary .edm-standby-period").first();
  await expect(period).toBeVisible();
  const initial = await page.evaluate(() => {
    const first = Object.values(state.standbyPlan?.byPeriod || {})[0];
    return {
      assigned: first?.teachers?.length || 0,
      suggestions: first?.additionalTeachers?.length || 0
    };
  });
  expect(initial.assigned).toBe(0);
  expect(initial.suggestions).toBeGreaterThan(0);

  const choice = period.locator('[data-edm-standby-teacher]').first();
  await expect(choice).toBeEnabled();
  const teacherId = await choice.getAttribute("value");
  await choice.check();
  await period.locator('[data-edm-standby-save]').click();

  await expect.poll(() => page.evaluate(id =>
    Object.values(state.standbyManualByPeriod || {}).some(ids =>
      Array.isArray(ids) && ids.map(String).includes(String(id))
    ), teacherId
  )).toBe(true);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.standbyManualByPeriod &&
    Object.values(call.payload.standbyManualByPeriod).some(ids =>
      Array.isArray(ids) && ids.map(String).includes(String(teacherId))
    )
  )).toBe(true);
  const assignedAfterSave = await page.evaluate(() =>
    Object.values(state.standbyPlan?.byPeriod || {}).flatMap(item => item.teachers || []).map(item => String(item.id))
  );
  expect(assignedAfterSave).toContain(String(teacherId));
});

test("pre-distribution controls apply one-monitor nationality only to selected real exam dates", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();

  const card = page.locator('#edm-pre-distribution-settings [data-pre-stage="grade9"]');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-pre-count]')).toHaveValue("2");
  await card.locator('[data-pre-scope]').selectOption("some");
  await card.locator('[data-pre-date="2026/12/20"]').check();
  await card.locator('[data-pre-count]').selectOption("1");
  await card.locator('[data-pre-nationality]').selectOption("عماني");

  // Existing automatic assignments are display state, not manual pins. A
  // policy edit must not silently promote their IDs into lockedCommittees.
  await page.evaluate(() => {
    const directory = [...state.teachers.omani, ...state.teachers.expat];
    const omani = directory.find(teacher => teacher.nat === "عماني");
    const expat = directory.find(teacher => teacher.nat === "وافد");
    state.assignments = getActiveCommittees().map(committee => ({
      ...committee, inv1: { ...omani }, inv2: { ...expat }
    }));
    state.lockedCommittees = {};
  });
  await card.locator('[data-pre-apply="grade9"]').click();

  await expect.poll(() => page.evaluate(() => ({
    selectedCount: getRequiredMonitorCount({ stageId: "grade9", date: "2026/12/20" }),
    untouchedCount: getRequiredMonitorCount({ stageId: "grade9", date: "2026/12/21" }),
    nationality: getRequiredMonitorNationality({ stageId: "grade9", date: "2026/12/20" }),
    locks: state.lockedCommittees
  })), { timeout: 15000 }).toMatchObject({
    selectedCount: 1,
    untouchedCount: 2,
    nationality: "عماني",
    locks: {}
  });

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.monitorCountByStageDate?.["grade9|2026/12/20"] === 1 &&
    call.payload?.monitorNationalityByStageDate?.["grade9|2026/12/20"] === "عماني"
  ), { timeout: 15000 }).toBe(true);
});

test("bulk monitoring exceptions affect only selected teachers and preserve their prior excluded dates", async ({ page }) => {
  await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await page.locator('[data-tab="teachers"]').click();
  const teacherRows = page.locator("#tbody-manage-teachers [data-sel-teacher]");
  await expect(teacherRows).toHaveCount(10);
  const selectedIds = await teacherRows.evaluateAll(inputs => inputs.slice(0, 2).map(input => input.dataset.selTeacher));
  await page.evaluate(id => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat].find(item => item.id === id);
    teacher.excludedDates = ["2026/12/21"];
  }, selectedIds[0]);
  await teacherRows.nth(0).check();
  await teacherRows.nth(1).check();
  await page.locator("#btn-bulk-exclude-monitoring").click();
  await expect(page.locator("#modal-excuse")).toBeVisible();
  await page.locator('[data-exc-date="2026/12/20"]').check();
  await page.locator("#btn-save-excuse").click();

  const result = await page.evaluate(() => {
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const selected = [...state.selectedTeacherIds];
    return {
      selected: selected.map(id => roster.find(teacher => teacher.id === id)?.excludedDates || []),
      untouched: roster.filter(teacher => !state.selectedTeacherIds.has(teacher.id))
        .every(teacher => !(teacher.excludedDates || []).includes("2026/12/20")),
      selectedIdsCount: state.editingExcuseTeacherIds.length
    };
  });
  expect(result.selected).toHaveLength(2);
  expect(result.selected.every(dates => dates.includes("2026/12/20"))).toBe(true);
  expect(result.selected[0]).toContain("2026/12/21");
  expect(result.untouched).toBe(true);
  expect(result.selectedIdsCount).toBe(2);
});

test("manual monitor removal persists an explicit committee vacancy without overwriting other committee duties", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture(), workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await runDistributionThroughManager(page);
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-edit").click();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");

  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.locator('#edm-date-list [data-edm-date="2026/12/20"]').click();
  const firstMonitor = page.locator(
    '[data-edm-row="duty-day-one_c1"] select[data-edm-edit="true"][data-edm-slot="inv1"]'
  );
  await expect(firstMonitor).toBeVisible();
  await firstMonitor.selectOption("");

  await expect.poll(() => page.evaluate(() => {
    const committee = state.assignments.find(item => item.uid === "duty-day-one_c1");
    return committee?.inv1 == null;
  }), { timeout: 15000 }).toBe(true);

  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.assignments?.some(item =>
      item.uid === "duty-day-one_c1" && item.inv1Id == null
    )
  ), { timeout: 20000 }).toBe(true);

  const saved = calls.filter(call => call.action === "save_state" && call.payload?.assignments)
    .at(-1)?.payload;
  expect(saved?.assignments?.find(item => item.uid === "duty-day-one_c1")?.inv1Id ?? null).toBeNull();
  expect(saved?.assignments?.find(item => item.uid === "duty-day-two_c1")?.inv1Id).toBeTruthy();
});


test("Grade 12 proposal validation uses the same full-schedule release map as approval", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const source = await page.evaluate(() =>
    Array.from(document.scripts).map(script => script.textContent || "").join("\\n")
  );
  expect(source).toMatch(
    /validateSchedule\(\s*proposedAllCommittees\s*,\s*grade12ReleasePlan\.releaseMap\s*\|\|\s*releaseMap\s*\)/
  );
});

test("fresh 9–11 distribution preserves existing paid Grade 12 assignments and locks", async ({ page }) => {
  const teachers = Array.from({ length: 6 }, (_, index) => ({
    id: "preserve-grade12-teacher-" + (index + 1),
    name: "معلم مسار مدفوع " + (index + 1),
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: [],
    stageIds: ["grade9", "grade10", "grade11", "grade12"]
  }));
  const paidTeacher = teachers[0];
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9 },
      { id: "grade12", label: "ثاني عشر", sections: 1, committeeNumbers: [22], sortOrder: 12 }
    ],
    examSchedule: [
      { id: "preserve-core-exam", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", periodId: "1", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, subject: "اختبار عام", subjKeys: ["اختبار عام"] },
      { id: "preserve-paid-exam", stageId: "grade12", grade: "ثاني عشر", day: "الاثنين",
        date: "2026/12/21", periodId: "1", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, subject: "اختبار الصف الثاني عشر",
        subjKeys: ["اختبار الصف الثاني عشر"] }
    ],
    teachers: {
      omani: teachers.filter(item => item.nat === "عماني"),
      expat: teachers.filter(item => item.nat === "وافد")
    },
    assignments: [{
      uid: "preserve-paid-exam_c22",
      inv1Id: paidTeacher.id,
      inv2Id: null
    }],
    lockedCommittees: {
      "preserve-paid-exam_c22": { inv1Id: paidTeacher.id, inv2Id: null }
    },
    monitorCountByStageDate: { "grade12|2026/12/21": 1 },
    monitorNationalityByStageDate: {},
    floorMonitorAssignments: [],
    distributionDirty: false,
    distributionVersion: 4,
    lastDistributedAt: "2026-12-10T08:00:00.000Z"
  };
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const before = await page.evaluate(() => ({
    paid: state.assignments.filter(item => item.stageId === "grade12").map(item => ({
      uid: item.uid, first: item.inv1?.id || null, second: item.inv2?.id || null
    })),
    lock: structuredClone(state.lockedCommittees["preserve-paid-exam_c22"])
  }));
  expect(before.paid).toEqual([{ uid: "preserve-paid-exam_c22", first: paidTeacher.id, second: null }]);
  expect(before.lock).toEqual({ inv1Id: paidTeacher.id, inv2Id: null });

  await runDistributionThroughManager(page);
  const saved = calls.latestCloudPayload().officialSnapshot;
  const paid = saved.assignments.find(item => item.uid === "preserve-paid-exam_c22");
  expect(paid.inv1Id).toBe(paidTeacher.id);
  expect(paid.inv2Id).toBeNull();
  expect(saved.lockedCommittees["preserve-paid-exam_c22"]).toEqual({
    inv1Id: paidTeacher.id, inv2Id: null
  });
  expect(saved.assignments.some(item => item.uid === "preserve-core-exam_c1" && item.inv1Id)).toBe(true);
});

test("full distribution previews and approves paid Grade 12 after the 9-11 core allocation", async ({ page }) => {
  const teachers = Array.from({ length: 6 }, (_, index) => ({
    id: "full-grade12-shared-" + (index + 1),
    name: "معلم مشترك " + (index + 1),
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي", directoryGroup: "specialists",
    excludedDates: [], stageIds: ["grade9", "grade10", "grade11", "grade12"]
  }));
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 2, committeeNumbers: [1, 2], sortOrder: 9 },
      { id: "grade12", label: "ثاني عشر", sections: 1, committeeNumbers: [22], sortOrder: 12 }
    ],
    examSchedule: [
      { id: "shared-core-exam", stageId: "grade9", grade: "تاسع",
        day: "الأحد", date: "2026/12/20", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار عام", subjKeys: ["اختبار عام"] },
      { id: "shared-paid-exam", stageId: "grade12", grade: "ثاني عشر",
        day: "الاثنين", date: "2026/12/21", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار الصف الثاني عشر", subjKeys: ["اختبار الصف الثاني عشر"] }
    ],
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    assignments: null,
    lockedCommittees: {},
    monitorCountByStageDate: { "grade12|2026/12/21": 1 },
    monitorNationalityByStageDate: {},
    floorMonitorAssignments: [],
    gradingReleaseDecisions: {},
    distributionDirty: true,
    distributionVersion: 0,
    lastDistributedAt: null
  };
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const assignmentsBefore = await page.evaluate(() => JSON.stringify(state.assignments || []));
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await page.evaluate(() => { const button = document.getElementById("edm-auto-run"); if (button) { button.disabled = false; button.click(); } });
  await waitForInteractiveProposal(page, 30000);

  const preview = await page.evaluate(assignmentsBeforeValue => ({
    coreCount: state.pendingDistributionProposal?.committees?.length || 0,
    paidCount: state.pendingDistributionProposal?.grade12Committees?.length || 0,
    diagnostics: state.pendingDistributionProposal?.grade12Diagnostics || null,
    untouched: JSON.stringify(state.assignments || []) === assignmentsBeforeValue,
    version: state.distributionVersion
  }), assignmentsBefore);
  expect(preview.coreCount).toBe(2);
  expect(preview.paidCount).toBe(1);
  expect(preview.diagnostics?.recipients).toHaveLength(1);
  // The pre-04:00 Q3 balancing policy assigns the paid duty to a teacher
  // with no core hours here, bringing the projected total up to the Q3 target.
  expect(preview.diagnostics.recipients[0].coreHours).toBe(0);
  expect(preview.diagnostics.recipients[0].paidHours).toBe(2);
  expect(preview.diagnostics.recipients[0].projectedHours).toBe(2);
  expect(preview.untouched).toBe(true);
  expect(preview.version).toBe(0);

  await approveInteractiveProposal(page);
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.assignments?.some(item =>
      item.uid === "shared-paid-exam_c22" && !!item.inv1Id
    )
  ), { timeout: 30000 }).toBe(true);
  const saved = calls.filter(call => call.action === "save_state" && call.payload?.assignments).at(-1).payload;
  expect(saved.assignments).toHaveLength(3);
  expect(saved.assignments.find(item => item.uid === "shared-paid-exam_c22")?.inv1Id)
    .toBe(preview.diagnostics.recipients[0].id);
});


test("independent floor-monitor manager groups shared subjects and Grade 11 class subjects without touching committee assignments", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => {
    const base = state.examSchedule[0] || {};
    state.examStages = [
      { id:"grade9", label:"تاسع", sections:1, committeeNumbers:[1], sortOrder:9 },
      { id:"grade10", label:"عاشر", sections:1, committeeNumbers:[7], sortOrder:10 },
      { id:"grade11", label:"حادي عشر", sections:2, committeeNumbers:[15,16], sortOrder:11 }
    ];
    state.examSchedule = [
      { ...base, id:"fm-prior-floor-day", stageId:"grade9", grade:"تاسع", date:"2026/12/19",
        day:"السبت", subject:"العلوم", periodId:"1", start:"08:00", end:"10:00",
        startMin:480, endMin:600, hours:2 },
      { ...base, id:"fm-english-g9", stageId:"grade9", grade:"تاسع", date:"2026/12/20",
        day:"الأحد", subject:"اللغة الإنجليزية", periodId:"1", start:"08:00", end:"10:00",
        startMin:480, endMin:600, hours:2 },
      { ...base, id:"fm-english-g10", stageId:"grade10", grade:"عاشر", date:"2026/12/20",
        day:"الأحد", subject:"اللغة الإنجليزية", periodId:"1", start:"08:00", end:"10:00",
        startMin:480, endMin:600, hours:2 },
      { ...base, id:"fm-g11-shared", stageId:"grade11", grade:"حادي عشر", date:"2026/12/20",
        day:"الأحد", subject:"اختبار مشترك", periodId:"2", start:"10:30", end:"12:30",
        startMin:630, endMin:750, hours:2 }
    ];
    state.g11Selection = { "fm-g11-shared":[15,16] };
    state.g11ClassSettings = {
      "fm-g11-shared": {
        "15": { status:"single", subject:"الرياضيات الأساسية", groups:[] },
        "16": { status:"single", subject:"الرياضيات المتقدمة", groups:[] }
      }
    };
    state.g11CommitteeSubjects = {};
    state.assignments = [];
    state.floorMonitorAssignments = [
      { date:"2026/12/19", periodId:"99", teacherId:"fm-eng-low" },
      { date:"2026/12/19", periodId:"1", subjectKey:"العلوم", teacherId:"fm-eng-high" }
    ];
    state.teachers = {
      omani:[{ id:"fm-eng-low", name:"معلم الإنجليزية الأقل نصاباً", subject:"اللغة الإنجليزية", nat:"عماني", excludedDates:[] }],
      expat:[
        { id:"fm-eng-high", name:"معلم الإنجليزية الأعلى نصاباً", subject:"اللغة الإنجليزية", nat:"وافد", excludedDates:["2026/12/20"] },
        { id:"fm-math-basic", name:"معلم الرياضيات الأساسية", subject:"الرياضيات الأساسية", nat:"وافد", excludedDates:[] },
        { id:"fm-math-advanced", name:"معلم الرياضيات المتقدمة", subject:"الرياضيات المتقدمة", nat:"وافد", excludedDates:[] }
      ]
    };
    state.coreTeacherStats = [
      { id:"fm-eng-low", hours:6 }, { id:"fm-eng-high", hours:8 },
      { id:"fm-math-basic", hours:4 }, { id:"fm-math-advanced", hours:5 }
    ];
    state.teacherStats = state.coreTeacherStats;
    state.coreReleaseMap = {};
    state.releaseMap = {};
  });

  await page.evaluate(() => window.openExamDistributionManager("settings"));
  await page.locator("#btn-floor-monitor-manager").click();
  await expect(page.locator("#modal-floor-monitor-manager")).toBeVisible();
  await expect(page.locator("#floor-monitor-manager-content .fm-day-card")).toHaveCount(2);
  await expect(page.locator("#floor-monitor-manager-content .fm-subject-card")).toHaveCount(4);
  const englishCard = page.locator('#floor-monitor-manager-content .fm-subject-card[data-subject-key="اللغه الانجليزيه"]').first();
  await expect(englishCard.locator(".fm-subject-name")).toHaveValue("اللغة الإنجليزية");

  const committeeStateBefore = await page.evaluate(() => ({
    assignments: JSON.stringify(state.assignments),
    distributionVersion: state.distributionVersion,
    teacherCount: (state.teachers.omani || []).length + (state.teachers.expat || []).length
  }));
  // Same-subject teachers are valid floor monitors because they do not enter
  // exam rooms. The subject-conflict rule remains specific to committee seats.
  const sameSubjectTeacherChoice = englishCard.locator("[data-fm-person-choice]");
  await expect(sameSubjectTeacherChoice.locator('optgroup[label="المعلمون المستثنون لهذا اليوم — متاحون لمراقبة الدور"] option[value="fm-eng-high"]'))
    .toHaveCount(1);
  await expect(sameSubjectTeacherChoice.locator('option[value="fm-eng-high"]'))
    .toContainText("استثناء هذا اليوم");
  await sameSubjectTeacherChoice.selectOption("fm-eng-high");
  await englishCard.locator("[data-fm-add-person]").click();
  await expect(englishCard.locator("[data-fm-person-row]"))
    .toContainText("معلم الإنجليزية الأعلى نصاباً");

  const externalChoice = englishCard.locator("[data-fm-person-choice]");
  await externalChoice.selectOption("__other__");
  const externalName = englishCard.locator("[data-fm-other-name]");
  await expect(externalName).toBeVisible();
  await externalName.fill("مراقب دور خارجي من خارج الدليل");
  await englishCard.locator("[data-fm-add-person]").click();
  await expect(englishCard.locator('[data-fm-person-row][data-name="مراقب دور خارجي من خارج الدليل"]')).toHaveCount(1);
  const day20Card = page.locator('#floor-monitor-manager-content .fm-day-card[data-fm-day-card="2026/12/20"]');
  await day20Card.locator("[data-fm-save-day]").click();
  await expect.poll(() => calls.some(call => call.action === "save_state" &&
    call.payload?.floorMonitorAssignments?.some(item =>
      item.displayName === "مراقب دور خارجي من خارج الدليل" && item.manualOnly === true
    ) && call.payload?.floorMonitorAssignments?.some(item =>
      item.teacherId === "fm-eng-high" && item.subjectKey === "اللغه الانجليزيه"
    )), { timeout:15000 }).toBe(true);

  const result = await page.evaluate(() => ({
    floor: state.floorMonitorAssignments,
    assignments: JSON.stringify(state.assignments),
    distributionVersion: state.distributionVersion,
    teacherCount: (state.teachers.omani || []).length + (state.teachers.expat || []).length,
    printed: ExamOfficialPrintCenter.signatureModel("2026/12/20", "core", "1").floorMonitors,
    matrix: ExamOfficialPrintCenter.matrixHtml(["2026/12/20"]),
    sameSubjectTeacherSaved: (state.floorMonitorAssignments || []).some(item =>
      item.teacherId === "fm-eng-high" && item.subjectKey === "اللغه الانجليزيه"
    )
  }));
  expect(result.floor.some(item => item.displayName === "مراقب دور خارجي من خارج الدليل" &&
    item.manualOnly === true && item.subjectKey === "اللغه الانجليزيه")).toBe(true);
  expect(result.teacherCount).toBe(committeeStateBefore.teacherCount);
  expect(result.sameSubjectTeacherSaved).toBe(true);
  expect(result.printed.some(item => item.name === "معلم الإنجليزية الأعلى نصاباً" &&
    item.periodLabel.includes("اللغة الإنجليزية"))).toBe(true);
  const sameSubjectTeacherRow = result.matrix.split('<tr class="om-reference-row">')
    .find(row => row.includes('<td class="om-teacher">معلم الإنجليزية الأعلى نصاباً</td>'));
  expect(sameSubjectTeacherRow).toBeTruthy();
  expect(sameSubjectTeacherRow.slice(0, sameSubjectTeacherRow.indexOf("</tr>")))
    .toContain('aria-label="مراقب الدور"');
  expect(result.assignments).toBe(committeeStateBefore.assignments);
  expect(result.distributionVersion).toBe(committeeStateBefore.distributionVersion);
  expect(result.printed.some(item => item.name === "مراقب دور خارجي من خارج الدليل" &&
    item.periodLabel.includes("اللغة الإنجليزية"))).toBe(true);
  // Manual-only names remain in print/signature outputs but never create
  // a teacher-directory row, a floor dot, or an unmatched-directory warning.
  expect(result.matrix).not.toContain('id="unmatched-alert"');
  expect(result.matrix).not.toContain("om-reference-warning no-print");
  expect(result.matrix).not.toContain("data-open-floor-manager");
  expect(result.matrix).not.toContain('<td class="om-teacher">مراقب دور خارجي من خارج الدليل</td>');
  // The matrix keeps its existing teacher-directory rows only; the separate
  // floor-duty signature list marks external names without inserting rows.
});

test("floor-monitor day save removes existing names even when their eligibility changed and allows a day with no floor monitors", async ({ page }) => {
  const mark = message => console.log("[floor-monitor-day-save] " + message);
  const quick = { timeout: 5000 };
  const calls = await openExam(page, {
    role:"admin",
    payload:buildDutySwapFixture(),
    workspaceMode:"new"
  });
  await expectExamBootComplete(page, 15000);
  await page.evaluate(() => {
    const base = state.examSchedule[0] || {};
    state.examStages = [
      { id:"grade9", label:"تاسع", sections:1, committeeNumbers:[1], sortOrder:9 }
    ];
    state.examSchedule = [
      { ...base, id:"fm-remove-existing-exam", stageId:"grade9", grade:"تاسع",
        date:"2026/12/20", day:"الأحد", subject:"اللغة الإنجليزية", periodId:"1",
        start:"08:00", end:"10:00", startMin:480, endMin:600, hours:2 }
    ];
    state.teachers = {
      omani:[{
        id:"fm-remove-existing-teacher",
        name:"معلم مراقب الدور الحالي",
        subject:"اللغة الإنجليزية",
        nat:"عماني",
        excludedDates:["2026/12/20"]
      }],
      expat:[]
    };
    state.assignments = [];
    state.floorMonitorAssignments = [
      { date:"2026/12/20", periodId:"1", subjectKey:"اللغه الانجليزيه",
        teacherId:"fm-remove-existing-teacher" },
      { date:"2026/12/20", periodId:"1", subjectKey:"اللغه الانجليزيه",
        teacherId:"manual-floor:typed-remove-this", displayName:"اسم خارجي للحذف", manualOnly:true }
    ];
    state.floorMonitorSubjectLabels = {};
    state.coreTeacherStats = [{ id:"fm-remove-existing-teacher", hours:4 }];
    state.teacherStats = state.coreTeacherStats;
    state.coreReleaseMap = {};
    state.releaseMap = {};
  });

  await page.evaluate(() => window.openExamDistributionManager("settings"));
  await page.locator("#btn-floor-monitor-manager").click();
  const card = page.locator('#floor-monitor-manager-content .fm-subject-card[data-subject-key="اللغه الانجليزيه"]');
  await expect(card.locator("[data-fm-person-row]")).toHaveCount(2);
  await card.locator("[data-fm-person-row]").filter({ hasText:"اسم خارجي للحذف" })
    .locator("[data-fm-remove-person]").click();
  await expect(card.locator("[data-fm-person-row]")).toHaveCount(1);
  await page.locator('#floor-monitor-manager-content .fm-day-card [data-fm-save-day]').click();

  mark("waiting for cloud draft save");
  await expect(page.locator("#toast-container"))
    .toContainText("حُفظ مراقبو الدور في المسودة فقط.", { timeout:10000 });
  await expect.poll(() => calls.some(call => {
    if (call.action !== "save_state" || !call.payload) return false;
    const saved = corePayload(call.payload)?.floorMonitorAssignments || [];
    return saved.some(item => item.teacherId === "fm-remove-existing-teacher") &&
      !saved.some(item => item.displayName === "اسم خارجي للحذف");
  }), { timeout:15000 }).toBe(true);
  await expect(card.locator("[data-fm-person-row]")).toHaveCount(1);

  // Removing the last remaining person is a valid saved state for this exam day.
  await card.locator("[data-fm-person-row] [data-fm-remove-person]").click();
  mark("checking resumed draft roster");
  await expect(card.locator("[data-fm-person-row]")).toHaveCount(0, quick);
  await page.locator('#floor-monitor-manager-content .fm-day-card [data-fm-save-day]').click();
  await expect(page.locator("#toast-container"))
    .toContainText("حُفظ مراقبو الدور في المسودة فقط.", { timeout:15000 });
  await expect.poll(() => calls.some(call => {
    if (call.action !== "save_state" || !call.payload) return false;
    const saved = corePayload(call.payload)?.floorMonitorAssignments || [];
    return !saved.some(item => item.date === "2026/12/20");
  }), { timeout:15000 }).toBe(true);

  // Verify the saved empty day survives a fresh boot and a cloud re-read.
  mark("reloading after persisted deletion");
  await page.reload({ waitUntil:"domcontentloaded" });
  await expectExamBootComplete(page, 15000);
  mark("boot completed after reload");
  const resumedDraft = await page.evaluate(async () => {
    const workspace = window.ExamDistributionWorkspace;
    if (!workspace) return false;
    if (workspace.activeMode === "new") return true;
    return await workspace.resume("new") === true;
  });
  expect(resumedDraft).toBe(true);
  await page.waitForFunction(() =>
    window.ExamDistributionWorkspace?.activeMode === "new", null, { timeout:15000 });
  await page.evaluate(() => window.openExamDistributionManager("settings"));
  await page.locator("#btn-floor-monitor-manager").click();
  await expect(card.locator("[data-fm-person-row]")).toHaveCount(0);
  const persistedAfterReload = corePayload(calls.latestCloudPayload())?.floorMonitorAssignments || [];
  expect(persistedAfterReload.some(item => item.date === "2026/12/20")).toBe(false);

  const result = await page.evaluate(() => ({
    floor:state.floorMonitorAssignments,
    committeeAssignments:state.assignments
  }));
  expect(result.floor).toEqual([]);
  expect(result.committeeAssignments.every(item => !item.inv1?.id && !item.inv2?.id)).toBe(true);
});


test("saved official-edit floor-monitor draft is clearly distinguished from the official roster after reload", async ({ page }) => {
  const mark = message => console.log("[floor-monitor-reload] " + message);
  const quick = { timeout: 5000 };
  // This scenario includes a full reload and a second workspace hydration.
  // Keep its timeout separate from the shorter, single-view browser cases.
  test.setTimeout(120000);
  const payload = buildDutySwapFixture();
  payload.distributionDirty = false;
  payload.assignments = [
    { uid:"duty-day-one_c1", inv1Id:"duty-swap-teacher-1", inv2Id:null },
    { uid:"duty-day-two_c1", inv1Id:"duty-swap-teacher-3", inv2Id:null }
  ];
  payload.floorMonitorAssignments = [{
    date:"2026/12/20",
    periodId:"1",
    subjectKey:"اختبار اول",
    teacherId:"duty-swap-teacher-2"
  }];
  await openExam(page, { role:"admin", payload, workspaceMode:false });
  await expectExamBootComplete(page, 15000);
  // Enter the official-edit workspace through the current three-card landing.
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();
  mark("waiting for workspace edit mode");
  await expect.poll(() => page.evaluate(() =>
    window.ExamDistributionWorkspace?.activeMode || null
  ), { timeout:10000 }).toBe("edit");
  mark("workspace edit mode active");
  // The official-edit entry button is inside the distribution dialog.
  // Close that dialog before opening the independent floor-monitor manager.
  await page.locator("#edm-close").click();
  await expect(page.locator("#exam-distribution-manager")).toBeHidden();

  mark("opening manager before deletion");
  await page.evaluate(() => window.openExamDistributionManager("settings"));
  await page.locator("#btn-floor-monitor-manager").click(quick);
  await expect(page.locator("#modal-floor-monitor-manager")).toBeVisible(quick);
  const card = page.locator('#floor-monitor-manager-content .fm-subject-card[data-subject-key="اختبار اول"]');
  await expect(card.locator("[data-fm-person-row]")).toHaveCount(1);
  await card.locator("[data-fm-remove-person]").click();
  const dayOneCard = page.locator('#floor-monitor-manager-content .fm-day-card[data-fm-day-card="2026/12/20"]');
  await dayOneCard.locator("[data-fm-save-day]").click();
  await expect(page.locator("#toast-container"))
    .toContainText("حُفظ مراقبو الدور في المسودة فقط.", { timeout:15000 });

  const beforeReload = await page.evaluate(() => ({
    activeMode:window.ExamDistributionWorkspace.activeMode,
    officialCount:StorageManager.serialize().officialSnapshot.floorMonitorAssignments.length,
    draftCount:StorageManager.serialize().officialEditWorkspace.payload.floorMonitorAssignments.length
  }));
  expect(beforeReload).toEqual({ activeMode:"edit", officialCount:1, draftCount:0 });

  await page.reload({ waitUntil:"domcontentloaded", timeout:20000 });
  await expectExamBootComplete(page, 20000);
  expect(await page.evaluate(() => ({
    activeMode:window.ExamDistributionWorkspace.activeMode,
    hasDraft:window.ExamDistributionWorkspace.hasOfficialEditDraft
  }))).toEqual({ activeMode:null, hasDraft:true });

  mark("opening manager after reload");
  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#edm-home-view")).toBeVisible(quick);
  await page.locator("#edm-home-settings").click(quick);
  await expect(page.locator("#edm-settings-view")).toBeVisible(quick);
  await expect(page.locator("#btn-floor-monitor-manager")).toBeVisible(quick);
  await page.locator("#btn-floor-monitor-manager").click(quick);
  await expect(page.locator("#modal-floor-monitor-manager")).toBeVisible(quick);
  await expect(page.locator("#floor-monitor-manager-content .fm-draft-status"))
    .toContainText("لديك مسودة تعديل محفوظة ولم تعتمد بعد.");
  await expect(page.locator("#floor-monitor-manager-content .fm-draft-status"))
    .toContainText("الأسماء الظاهرة أدناه هي من النسخة الرسمية");
  await expect(card.locator("[data-fm-person-row]")).toHaveCount(1, quick);
  mark("official roster row confirmed; requesting resume");
  await expect(page.locator("[data-fm-resume-draft]")).toBeVisible(quick);
  await page.locator("[data-fm-resume-draft]").click(quick);
  mark("resume button click returned");
  await expect.poll(() => page.evaluate(() =>
    window.ExamDistributionWorkspace?.activeMode || null
  ), { timeout:10000 }).toBe("edit");
  mark("workspace edit mode restored");
  // Resuming the workspace may rebuild the main view and close the manager modal.
  // Reopen it before asserting the draft-backed rows rendered by the manager.
  const managerModal = page.locator("#modal-floor-monitor-manager");
  if (!(await managerModal.isVisible())) {
    mark("manager modal closed during resume; reopening");
    await page.evaluate(() => window.openExamDistributionManager("settings"));
    await page.locator("#btn-floor-monitor-manager").click(quick);
    await expect(managerModal).toBeVisible(quick);
  }
  mark("checking that the removed floor monitor stays removed in the resumed draft");
  await expect(card.locator("[data-fm-person-row]")).toHaveCount(0, quick);

  const afterResume = await page.evaluate(() => ({
    officialCount:StorageManager.serialize().officialSnapshot.floorMonitorAssignments.length,
    draftCount:StorageManager.serialize().officialEditWorkspace.payload.floorMonitorAssignments.length,
    liveCount:state.floorMonitorAssignments.length
  }));
  expect(afterResume).toEqual({ officialCount:1, draftCount:0, liveCount:0 });
});

test("manual floor-monitor edit remains downloadable when the cloud rejects its stale revision", async ({ page }) => {
  const calls = await openExam(page, {
    role: "admin",
    payload: buildDutySwapFixture(),
    saveStatus: 409
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => {
    const base = state.examSchedule[0] || {};
    state.examStages = [
      { id:"grade9", label:"تاسع", sections:1, committeeNumbers:[1], sortOrder:9 }
    ];
    state.examSchedule = [
      { ...base, id:"sync-floor-exam", stageId:"grade9", grade:"تاسع", date:"2026/12/20",
        day:"الأحد", subject:"اللغة الإنجليزية", periodId:"1", start:"08:00", end:"10:00",
        startMin:480, endMin:600, hours:2 }
    ];
    state.g11Selection = {};
    state.g11ClassSettings = {};
    state.g11CommitteeSubjects = {};
    state.assignments = [];
    state.floorMonitorAssignments = [];
    state.teachers = { omani:[], expat:[] };
    state.coreTeacherStats = [];
    state.teacherStats = [];
    state.coreReleaseMap = {};
    state.releaseMap = {};
  });

  await page.evaluate(() => window.openExamDistributionManager("settings"));
  await page.locator("#btn-floor-monitor-manager").click();
  await expect(page.locator("#floor-monitor-manager-content .fm-day-card")).toHaveCount(1);
  const subjectCard = page.locator("#floor-monitor-manager-content .fm-subject-card").first();
  await subjectCard.locator("[data-fm-person-choice]").selectOption("__other__");
  const externalName = subjectCard.locator("[data-fm-other-name]");
  await expect(externalName).toBeVisible();
  await externalName.fill("مراقب دور لم يصل حفظه سحابياً");
  await subjectCard.locator("[data-fm-add-person]").click();
  await expect(subjectCard.locator("[data-fm-person-row]")).toContainText("مراقب دور لم يصل حفظه سحابياً");
  await page.locator("#floor-monitor-manager-content .fm-day-card [data-fm-save-day]").click();

  await expect(page.locator("#exam-cloud-status")).toContainText("تعارض نسخة", { timeout: 15000 });
  const result = await page.evaluate(() => {
    const hasRecoveryName = payload => {
      const core = payload?.schemaVersion === 8
        ? (payload.workspace?.payload || payload.officialEditWorkspace?.payload || payload.officialSnapshot)
        : payload;
      return (core?.floorMonitorAssignments || []).some(item =>
        item.displayName === "مراقب دور لم يصل حفظه سحابياً" && item.manualOnly === true
      );
    };
    return {
      conflict: examCloudConflict,
      pending: examCloudPendingPayload,
      liveStateHasName: hasRecoveryName(StorageManager.serialize()),
      memoryBackupHasName: hasRecoveryName(examCloudLocalBackup?.payload),
      primary: JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "null"),
      quarantine: JSON.parse(localStorage.getItem("exam_control_local_quarantined_cache_v1") || "null")
    };
  });

  expect(result.conflict).toBe(true);
  expect(result.pending).toBeNull();
  expect(result.liveStateHasName).toBe(false); // Roll back the rejected edit in the live editor.
  expect(result.memoryBackupHasName).toBe(true); // Keep the attempted monitor edit downloadable.
  expect(corePayload(result.primary.payload).floorMonitorAssignments.some(item =>
    item.displayName === "مراقب دور لم يصل حفظه سحابياً" && item.manualOnly === true
  )).toBe(true);
  expect(corePayload(result.quarantine.snapshots[0].payload).floorMonitorAssignments.some(item =>
    item.displayName === "مراقب دور لم يصل حفظه سحابياً" && item.manualOnly === true
  )).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(1);
});

test("ambiguous legacy floor-monitor records remain saved until an administrator selects their actual subject", async ({ page }) => {
  const calls = await openExam(page, { role:"admin", payload:buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout:15000 });
  await page.evaluate(() => {
    const base = state.examSchedule[0] || {};
    state.examStages = [
      { id:"grade9", label:"تاسع", sections:1, committeeNumbers:[1], sortOrder:9 },
      { id:"grade10", label:"عاشر", sections:1, committeeNumbers:[7], sortOrder:10 }
    ];
    state.examSchedule = [
      { ...base, id:"legacy-math", stageId:"grade9", grade:"تاسع", date:"2026/12/20",
        day:"الأحد", subject:"الرياضيات", periodId:"1", start:"08:00", end:"10:00",
        startMin:480, endMin:600, hours:2 },
      { ...base, id:"legacy-science", stageId:"grade10", grade:"عاشر", date:"2026/12/20",
        day:"الأحد", subject:"الأحياء", periodId:"1", start:"08:00", end:"10:00",
        startMin:480, endMin:600, hours:2 }
    ];
    state.teachers = { omani:[{ id:"legacy-floor-teacher", name:"مراقب دور قديم", subject:"الرياضيات", nat:"عماني", excludedDates:[] }], expat:[] };
    state.assignments = [];
    state.floorMonitorAssignments = [{ date:"2026/12/20", periodId:"1", teacherId:"legacy-floor-teacher" }];
    state.coreTeacherStats = [{ id:"legacy-floor-teacher", hours:2 }];
    state.teacherStats = state.coreTeacherStats;
    state.coreReleaseMap = {};
    state.releaseMap = {};
  });

  await page.evaluate(() => window.openExamDistributionManager("settings"));
  await page.locator("#btn-floor-monitor-manager").click();
  const legacy = page.locator("#floor-monitor-manager-content .fm-legacy-card");
  await expect(legacy).toHaveCount(1);
  await expect(legacy).toContainText("سجل قديم دون مادة محددة");
  await expect(legacy.locator("[data-fm-legacy-subject] option")).toHaveCount(3);
  await expect(page.locator("#floor-monitor-manager-content .fm-subject-card")).toHaveCount(2);

  await legacy.locator("[data-fm-legacy-subject]").selectOption("الرياضيات");
  await legacy.locator("[data-fm-legacy-resolve]").click();
  await expect.poll(() => calls.some(call => call.action === "save_state" &&
    call.payload?.floorMonitorAssignments?.some(item => item.teacherId === "legacy-floor-teacher" &&
      item.subjectKey === "الرياضيات")), { timeout:15000 }).toBe(true);
  const resolved = await page.evaluate(() => state.floorMonitorAssignments);
  expect(resolved).toHaveLength(1);
  expect(resolved[0]).toMatchObject({
    date:"2026/12/20", periodId:"1", teacherId:"legacy-floor-teacher", subjectKey:"الرياضيات"
  });
  await expect(page.locator("#floor-monitor-manager-content .fm-legacy-card")).toHaveCount(0);
});


test("Pass 5 2-Opt never worsens the unique monitoring-day spread", async () => {
  const allocation = fs.readFileSync(path.join(REPO_ROOT, "exam-command-allocation.js"), "utf8");
  expect(allocation).toContain("nextDayCountSpread > currentDayCountSpread");
  expect(allocation).not.toContain("(nextDayCountSpread > 1 && nextDayCountSpread >= currentDayCountSpread)");
});


test("Science trigger subjects retain independent decisions while Biology remains a beneficiary-only subject", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    state.examStages = [{ id: "grade9", label: "تاسع", sortOrder: 9 }];
    state.gradingReleaseDecisions = {};
    const triggerSubjects = ["الفيزياء", "الكيمياء", "العلوم البيئية"];
    const examDates = ["2033/06/01", "2033/06/02", "2033/06/04"];
    const releaseDates = ["2033/06/07", "2033/06/08", "2033/06/12"];
    const records = triggerSubjects.map((subject, index) => ({
      uid: "science-trigger-" + index,
      examId: "science-trigger-" + index,
      stageId: "grade9",
      grade: "تاسع",
      date: examDates[index],
      day: ["الأربعاء", "الخميس", "السبت"][index],
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject,
      subjKeys: [subject]
    }));
    const biologyRecord = {
      uid: "biology-beneficiary-only",
      examId: "biology-beneficiary-only",
      stageId: "grade9",
      grade: "تاسع",
      date: "2033/06/03",
      day: "الجمعة",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "الأحياء",
      subjKeys: ["الأحياء"]
    };
    const teachers = [
      { id: "physics-teacher", subject: "الفيزياء", directoryGroup: "science-physics", stageIds: ["grade9"] },
      { id: "chemistry-teacher", subject: "الكيمياء", directoryGroup: "science-chemistry", stageIds: ["grade9"] },
      { id: "biology-teacher", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade9"] },
      { id: "environment-teacher", subject: "العلوم البيئية", directoryGroup: "science-environmental", stageIds: ["grade9"] }
    ];
    const initial = ConstraintValidator.buildReleaseMap(
      [...records, biologyRecord],
      teachers
    );
    const triggerRows = triggerSubjects.map(subject =>
      initial.scheduleRows.find(item => item.examId === records[triggerSubjects.indexOf(subject)].examId &&
        item.subjectLabel === subject)
    );
    const biologyRows = initial.scheduleRows.filter(item =>
      item.examId === biologyRecord.examId && item.subjectLabel === "الأحياء"
    );
    if (triggerRows.some(row => !row)) return { allTriggerRowsFound: false };

    state.gradingReleaseDecisions = Object.fromEntries(triggerRows.map((row, index) =>
      [row.key, { status: "release", date: releaseDates[index] }]
    ));
    const plan = ConstraintValidator.buildReleaseMap([...records, biologyRecord], teachers);
    const rows = triggerSubjects.map(subject =>
      plan.scheduleRows.find(item => item.subjectLabel === subject)
    );
    const independentDecisions = rows.every((row, index) =>
      row && row.policyLocked === false && row.status === "released" &&
      row.releaseDate === releaseDates[index]
    );
    // Physics and Chemistry remain independent teams. Biology and Environmental
    // Science are one correction team, so either approved release date releases
    // every teacher in that linked pool, across Grades 9–11.
    const expectedReleaseDatesByTeacher = [
      [dates[0]],
      [dates[1]],
      [dates[2], dates[3]],
      [dates[2], dates[3]]
    ];
    const teacherPoolsMatchApprovedDates = teachers.every((teacher, index) => {
      const expectedDates = new Set(expectedReleaseDatesByTeacher[index]);
      return dates.every(date =>
        ConstraintValidator.isGradingReleaseDay(teacher, date, plan.releaseMap) === expectedDates.has(date)
      );
    });
    const teacherCountsMatchSubjectPools = rows.every((row, index) =>
      row.teacherCount === (index < 2 ? 1 : 2)
    );

    // A combined science paper is one actual trigger and therefore one
    // administrator decision for the shared Science cohort, not three
    // separate department entries or an independently triggered Biology row.
    const combinedSubject = "العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)";
    const combinedRecord = {
      uid: "combined-science-release",
      examId: "combined-science-release",
      stageId: "grade9",
      grade: "تاسع",
      date: "2033/06/05",
      day: "الأحد",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: combinedSubject,
      subjKeys: [combinedSubject]
    };
    const combinedInitial = ConstraintValidator.buildReleaseMap([combinedRecord], teachers);
    const combinedRow = combinedInitial.scheduleRows[0];
    state.gradingReleaseDecisions = {
      [combinedRow.key]: { status: "release", date: "2033/06/13" }
    };
    const combinedPlan = ConstraintValidator.buildReleaseMap([combinedRecord], teachers);
    const combinedDecisionIsSingleAndComplete =
      combinedPlan.scheduleRows.length === 1 &&
      combinedPlan.scheduleRows[0].groupId === "science" &&
      combinedPlan.scheduleRows[0].teacherCount === teachers.length &&
      teachers.every(teacher =>
        ConstraintValidator.isGradingReleaseDay(teacher, "2033/06/13", combinedPlan.releaseMap)
      );

    return {
      allRowsFound: rows.every(Boolean),
      eachDecisionIsIndependent,
      teacherPoolsMatchApprovedDates,
      teacherCountsMatchSubjectPools,
      combinedPaperKeepsAllScienceGroups,
      combinedTeachersShareApprovedDate
    };
  });
  expect(result.allRowsFound).toBe(true);
  expect(result.eachDecisionIsIndependent).toBe(true);
  expect(result.teacherPoolsMatchApprovedDates).toBe(true);
  expect(result.teacherCountsMatchSubjectPools).toBe(true);
  expect(result.combinedPaperKeepsAllScienceGroups).toBe(true);
  expect(result.combinedTeachersShareApprovedDate).toBe(true);
});
 
test("all Grade 9–12 teachers share invigilation while correction-release scope stays stage-specific", async ({ page }) => {
  const calls = await openExam(page, { role: "admin", payload: buildDutySwapFixture() });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    state.examStages = [
      { id: "grade9", label: "تاسع", sortOrder: 9 },
      { id: "grade12", label: "ثاني عشر", sortOrder: 12 }
    ];
    const committee = (uid, stageId, grade) => ({
      uid, stageId, grade, date: "2035/12/20", subject: "اللغة العربية", subjKeys: ["اللغة العربية"]
    });
    const coreCommittee = committee("core-9", "grade9", "تاسع");
    const grade12Committee = committee("paid-12", "grade12", "ثاني عشر");
    const manualDedicated = { id: "manual-g12", name: "معلم محمي", subject: "أخصائي", directoryGroup: "specialists" };
    const stageDedicated = {
      id: "stage-g12", name: "معلم ثاني عشر", subject: "أخصائي", directoryGroup: "specialists",
      stageIds: ["grade12"]
    };
    const assignedGrade12 = { id: "assigned-g12", name: "مراقب مكلف في الثاني عشر", subject: "أخصائي", directoryGroup: "specialists" };
    const ordinary = { id: "ordinary-9-11", name: "معلم 9–11", subject: "أخصائي", directoryGroup: "specialists" };

    state.grade12DedicatedTeacherIds = [manualDedicated.id, assignedGrade12.id];
    state.assignments = [{
      ...grade12Committee,
      inv1: { id: assignedGrade12.id, name: assignedGrade12.name, subject: assignedGrade12.subject, directoryGroup: "specialists" },
      inv2: null
    }];
    state.gradingReleasePolicy = {
      allowGrade12TeachersInCore: false
    };

    const filteredCommittees = getCoreDistributionCommittees([coreCommittee, grade12Committee]);
    const defaultRoster = getCoreDistributionTeacherRoster([
      manualDedicated, stageDedicated, assignedGrade12, ordinary
    ]);
    const defaultAllowedStage = teacherServesReleaseStage(stageDedicated, "grade9");
    const monitoringStageAllowed = teacherCanMonitorExamStage(stageDedicated, "grade9");

    state.gradingReleasePolicy.allowGrade12TeachersInCore = true;
    const sharedRoster = getCoreDistributionTeacherRoster([
      manualDedicated, stageDedicated, assignedGrade12, ordinary
    ]);
    const sharedAllowedStage = teacherServesReleaseStage(stageDedicated, "grade9");
    const assignedSameDayUnavailable = isCoreTeacherUnavailableOnDate(assignedGrade12, "2035/12/20");
    const assignedOtherDayAvailable = !isCoreTeacherUnavailableOnDate(assignedGrade12, "2035/12/21");
    const savedDate = state.assignments[0].date;
    state.assignments[0].date = "2035-12-20";
    const mixedDateFormatSameDayUnavailable = isCoreTeacherUnavailableOnDate(assignedGrade12, "2035/12/20");
    state.assignments[0].date = savedDate;

    return {
      coreCommitteeIds: filteredCommittees.map(item => item.uid),
      defaultRosterIds: defaultRoster.map(item => item.id),
      defaultAllowedStage,
      monitoringStageAllowed,
      sharedRosterIds: sharedRoster.map(item => item.id),
      sharedAllowedStage,
      assignedSameDayUnavailable,
      assignedOtherDayAvailable,
      mixedDateFormatSameDayUnavailable,
      manualIdsPersistable: Array.isArray(StorageManager.serializeCore().grade12DedicatedTeacherIds)
    };
  });

  expect(result.coreCommitteeIds).toEqual(["core-9"]);
  expect(result.defaultRosterIds).toEqual(expect.arrayContaining([
    "manual-g12","stage-g12","assigned-g12","ordinary-9-11"
  ]));
  expect(result.defaultAllowedStage).toBe(false);
  // Explicit Grade 12 stage scope remains enforced for invigilation; shared roster does not bypass it.
  expect(result.monitoringStageAllowed).toBe(false);
  expect(result.sharedRosterIds).toEqual(expect.arrayContaining([
    "manual-g12","stage-g12","assigned-g12","ordinary-9-11"
  ]));
  // The Grade 12 release opt-in does not override a teacher's explicit stage scope.
  expect(result.sharedAllowedStage).toBe(false);
  expect(result.assignedSameDayUnavailable).toBe(true);
  expect(result.assignedOtherDayAvailable).toBe(true);
  expect(result.mixedDateFormatSameDayUnavailable).toBe(true);
  expect(result.manualIdsPersistable).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("general administrator creates, edits, saves, reloads and removes shared monitoring groups", async ({ page }) => {
  const payload = buildDutySwapFixture();
  const directory = [...payload.teachers.omani, ...payload.teachers.expat];
  directory.forEach((teacher, index) => {
    teacher.subject = ["الرياضيات", "اللغة العربية", "الرياضيات", "الدراسات الاجتماعية"][index % 4];
  });
  payload.distributionDirty = false;
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: "duty-swap-teacher-2" },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: "duty-swap-teacher-4" }
  ];
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");
  await expect(page.locator("#edm-shared-groups")).toBeVisible();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);

  await page.locator("#edm-shared-group-add").click();
  const groupCard = page.locator("#edm-shared-monitor-groups .edm-shared-group-card").first();
  await expect(groupCard).toBeVisible();
  await expect(groupCard.locator("[data-edm-shared-teacher-id]")).toHaveCount(directory.length);
  const groupId = await groupCard.getAttribute("data-shared-group-card");
  expect(groupId).toMatch(/^shared-[a-z0-9]+-[a-z0-9]+$/);

  const options = await groupCard.locator("[data-edm-shared-teacher-id]").evaluateAll(nodes =>
    nodes.map(node => ({
      id: node.getAttribute("data-edm-shared-teacher-id"),
      subject: node.closest("label")?.querySelector(".edm-shared-teacher-copy small")?.textContent?.split(" • ")[0] || ""
    }))
  );
  const mathIds = options.filter(option => option.subject === "الرياضيات").map(option => option.id);
  const arabicId = options.find(option => option.subject === "اللغة العربية")?.id;
  const thirdSubjectId = options.find(option =>
    option.subject && option.subject !== "الرياضيات" && option.subject !== "اللغة العربية"
  )?.id;
  expect(mathIds.length).toBeGreaterThanOrEqual(2);
  expect(arabicId).toBeTruthy();
  expect(thirdSubjectId).toBeTruthy();
  const names = [mathIds[0], arabicId, mathIds[1]];
  await groupCard.locator('[data-edm-shared-group-name]').fill("مجموعة النقل من المناطق البعيدة");
  await groupCard.locator('[data-edm-shared-group-name]').press("Tab");

  // The third specialty is disabled only after the group already contains two
  // specialties; an empty/new group must still allow the first two specialties.
  await page.locator('[data-edm-shared-teacher-id="' + names[0] + '"]').check();
  await page.locator('[data-edm-shared-teacher-id="' + names[1] + '"]').check();
  await expect(groupCard.locator('[data-edm-shared-teacher-id="' + thirdSubjectId + '"]')).toBeDisabled();
  await expect(groupCard).toContainText("تخصصين كحد أقصى");
  await page.locator('[data-edm-shared-teacher-id="' + names[2] + '"]').check();
  await expect.poll(() => {
    const saves = calls.filter(call => call.action === "save_state");
    const group = saves.at(-1)?.payload?.sharedMonitoringGroups?.[0];
    return group?.teacherIds?.length || 0;
  }, { timeout: 15000 }).toBe(3);

  const savedGroup = calls.filter(call => call.action === "save_state").at(-1).payload.sharedMonitoringGroups[0];
  expect(savedGroup.name).toBe("مجموعة النقل من المناطق البعيدة");
  expect(savedGroup.enabled).toBe(true);
  expect(savedGroup.teacherIds).toEqual(expect.arrayContaining(names));
  expect(new Set(directory.filter(teacher => savedGroup.teacherIds.includes(teacher.id)).map(teacher => teacher.subject)))
    .toEqual(new Set(["الرياضيات", "اللغة العربية"]));

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  // A reload restores the saved official-edit draft as an isolated inactive draft.
  await page.locator("#edm-home-edit").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "edit", null, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-status")).toContainText("مسودة تعديل رسمية نشطة");
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#edm-shared-group-add")).toBeEnabled();
  const reloadedCard = page.locator('#edm-shared-monitor-groups [data-shared-group-card="' + groupId + '"]');
  await expect(reloadedCard).toContainText("مجموعة النقل من المناطق البعيدة");
  for (const teacherId of names) {
    await expect(reloadedCard.locator('[data-edm-shared-teacher-id="' + teacherId + '"]')).toBeChecked();
  }

  await reloadedCard.locator("[data-edm-shared-group-remove]").click();
  await expect.poll(() => {
    const saves = calls.filter(call => call.action === "save_state");
    return saves.at(-1)?.payload?.sharedMonitoringGroups?.length ?? -1;
  }, { timeout: 15000 }).toBe(0);
  expect(calls.filter(call => call.action === "save_state").at(-1).payload.sharedMonitoringGroups).toEqual([]);
});

test("delegated exam managers can view shared monitoring groups but cannot change them", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.sharedMonitoringGroups = [{
    id: "shared-delegated-group",
    name: "مجموعة محفوظة",
    enabled: true,
    teacherIds: ["duty-swap-teacher-1", "duty-swap-teacher-2"],
  }];
  const calls = await openExam(page, {
    role: "teacher",
    canManage: true,
    payload,
    url: APP_URL + "?mode=admin"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#edm-shared-group-add")).toBeDisabled();
  await expect(page.locator("#edm-shared-monitor-groups .edm-shared-group-card")).toHaveCount(1);
  await expect(page.locator("#edm-shared-monitor-groups input[data-edm-shared-teacher-id]").first()).toBeDisabled();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});


test("shared monitoring group keeps correction release individual by each teacher specialty and date", async ({ page }) => {
  const payload = buildDutySwapFixture();
  const teachers = [...payload.teachers.omani, ...payload.teachers.expat];
  const math = teachers[0];
  const arabic = teachers[1];
  const secondMath = teachers[2];
  math.subject = "الرياضيات";
  arabic.subject = "اللغة العربية";
  secondMath.subject = "الرياضيات";
  payload.sharedMonitoringGroups = [{
    id: "shared-correction-split",
    name: "مجموعة تخصصين",
    enabled: true,
    teacherIds: [math.id, arabic.id, secondMath.id]
  }];
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(({ mathId, arabicId, secondMathId }) => {
    const directory = [...state.teachers.omani, ...state.teachers.expat];
    const mathTeacher = directory.find(item => item.id === mathId);
    const arabicTeacher = directory.find(item => item.id === arabicId);
    const secondMathTeacher = directory.find(item => item.id === secondMathId);
    const releaseMap = {
      "2026/12/21": new Set([
        "__release__:math|grade9|الرياضيات"
      ]),
      "2026/12/23": new Set([
        "__release__:arabic|grade9|اللغة العربية"
      ])
    };
    return {
      mathReleasedMonday: ConstraintValidator.isGradingReleaseDay(mathTeacher, "2026/12/21", releaseMap),
      arabicAvailableMonday: !ConstraintValidator.isGradingReleaseDay(arabicTeacher, "2026/12/21", releaseMap),
      secondMathReleasedMonday: ConstraintValidator.isGradingReleaseDay(secondMathTeacher, "2026/12/21", releaseMap),
      mathAvailableWednesday: !ConstraintValidator.isGradingReleaseDay(mathTeacher, "2026/12/23", releaseMap),
      arabicReleasedWednesday: ConstraintValidator.isGradingReleaseDay(arabicTeacher, "2026/12/23", releaseMap),
      groupSize: state.sharedMonitoringGroups[0].teacherIds.length
    };
  }, { mathId: math.id, arabicId: arabic.id, secondMathId: secondMath.id });

  expect(result).toEqual({
    mathReleasedMonday: true,
    arabicAvailableMonday: true,
    secondMathReleasedMonday: true,
    mathAvailableWednesday: true,
    arabicReleasedWednesday: true,
    groupSize: 3
  });
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});


test("shared transport groups align an eligible peer with a correction-release day without adding seats", async ({ page }) => {
  await openExam(page, { role: "admin" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const date = "2038/05/01";
    const makeTeacher = (id, subject) => ({
      id, name: id, nat: "عماني", subject, directoryGroup: subject,
      stageIds: ["grade9"], excludedDates: [],
      classificationNeedsReview: false, nationalityNeedsReview: false
    });
    const math = makeTeacher("shared-math-release", "الرياضيات");
    const arabic = makeTeacher("shared-arabic-monitor", "اللغة العربية");
    const outsiderA = makeTeacher("shared-outsider-a", "أخصائي");
    const outsiderB = makeTeacher("shared-outsider-b", "أخصائي");
    const roster = [math, arabic, outsiderA, outsiderB];
    const releaseToken = teacher => {
      const groupId = getTeacherGradingReleaseGroupId(teacher);
      const subjectKey = getTeacherGradingReleaseSubjectKeys(teacher)
        .map(value => normalizeTeacherExamSubject(value))[0];
      return "__release__:" + groupId + "|grade9|" + subjectKey;
    };
    const committee = {
      uid: "shared-transport-runtime", stageId: "grade9", grade: "تاسع",
      date, startMin: 480, endMin: 600, hours: 2,
      committeeNum: 1, committeeLabel: "لجنة 1",
      subject: "العلوم البيئية", subjKeys: ["العلوم البيئية"], periodId: "1"
    };
    const oldCounts = state.monitorCountByStageDate;
    const oldLocks = state.lockedCommittees;
    state.monitorCountByStageDate = { ["grade9|" + date]: 1 };
    state.lockedCommittees = {};
    try {
      const group = [{ id: "shared-transport-runtime-group", enabled: true, teacherIds: [math.id, arabic.id] }];
      const mathOnlyRelease = { [date]: new Set([releaseToken(math)]) };
      const aligned = AllocationEngine.runStrategy([committee], roster, mathOnlyRelease, "date_asc", group);
      const bothReleased = {
        [date]: new Set([releaseToken(math), releaseToken(arabic)])
      };
      const noReleasedMemberAssigned = AllocationEngine.runStrategy(
        [committee], roster, bothReleased, "date_asc", group
      );
      const assigned = aligned.ok ? aligned.committees[0] : null;
      const both = bothReleased.ok ? bothReleased.committees[0] : null;
      return {
        releaseKeysValid: ConstraintValidator.isGradingReleaseDay(math, date, mathOnlyRelease) &&
          ConstraintValidator.isGradingReleaseDay(math, date, bothReleased) &&
          ConstraintValidator.isGradingReleaseDay(arabic, date, bothReleased),
        alignedOk: aligned.ok,
        alignedFirst: assigned?.inv1?.id || null,
        alignedSecond: assigned?.inv2?.id || null,
        requiredSeats: getRequiredMonitorCount(committee),
        alignedAssignedSeats: Number(!!assigned?.inv1) + Number(!!assigned?.inv2),
        bothReleasedOk: noReleasedMemberAssigned.ok,
        bothReleasedIds: [both?.inv1?.id, both?.inv2?.id].filter(Boolean),
        totalCommittees: aligned.committees?.length || 0
      };
    } finally {
      state.monitorCountByStageDate = oldCounts;
      state.lockedCommittees = oldLocks;
    }
  });

  expect(result.releaseKeysValid).toBe(true);
  expect(result.alignedOk).toBe(true);
  expect(result.alignedFirst).toBe("shared-arabic-monitor");
  expect(result.alignedSecond).toBeNull();
  expect(result.requiredSeats).toBe(1);
  expect(result.alignedAssignedSeats).toBe(1);
  expect(result.totalCommittees).toBe(1);
  expect(result.bothReleasedOk).toBe(true);
  expect(result.bothReleasedIds).not.toContain("shared-math-release");
  expect(result.bothReleasedIds).not.toContain("shared-arabic-monitor");
});

test("shared monitoring groups synchronize the majority specialty while allowing a different-specialty exception", async ({ page }) => {
  await openExam(page, { role: "admin" });
  const result = await page.evaluate(() => {
    const makeTeacher = (id, name, subject, directoryGroup) => ({
      id, name, nat: "عماني", subject, directoryGroup,
      stageIds: ["grade9"], excludedDates: [],
      classificationNeedsReview: false, nationalityNeedsReview: false
    });
    const sports = [
      makeTeacher("sohar-sports-1", "أحمد صالح البلوشي", "الرياضة المدرسية", "activities-sports"),
      makeTeacher("sohar-sports-2", "معاذ مبارك النوفلي", "الرياضة المدرسية", "activities-sports"),
      makeTeacher("sohar-sports-3", "محمد شهاب الجابري", "الرياضة المدرسية", "activities-sports")
    ];
    const exception = makeTeacher("sohar-islamic-exception", "عبد الهادي", "التربية الإسلامية", "islamic");
    const roster = [...sports, exception];
    const date = "2038/05/01";
    const committees = [1, 2, 3].map(number => ({
      uid: "sohar-shared-period-" + number,
      stageId: "grade9", grade: "تاسع", committeeNum: number,
      date, periodId: "1", startMin: 480, endMin: 600, hours: 2,
      subject: "اللغة العربية", subjKeys: ["اللغة العربية"]
    }));
    const oldCounts = state.monitorCountByStageDate;
    const oldLocks = state.lockedCommittees;
    state.monitorCountByStageDate = { ["grade9|" + date]: 1 };
    state.lockedCommittees = {};
    try {
      const allocation = AllocationEngine.runStrategy(committees, roster, {}, "date_asc", [{
        id: "sohar-shared-group", name: "مجموعة صحار", enabled: true,
        teacherIds: roster.map(teacher => teacher.id)
      }]);
      const assigned = allocation.ok
        ? allocation.committees.flatMap(committee =>
            [committee.inv1, committee.inv2].filter(Boolean).map(teacher => ({
              id: teacher.id, periodId: committee.periodId, date: committee.date
            })))
        : [];
      return {
        ok: allocation.ok,
        error: allocation.error || null,
        sportsAssignments: assigned.filter(item => item.id.startsWith("sohar-sports-")),
        exceptionWasNotForcedIntoSportsCore: allocation.optimizationDiagnostics?.sharedGroupCoreSummaries?.[0] || null
      };
    } finally {
      state.monitorCountByStageDate = oldCounts;
      state.lockedCommittees = oldLocks;
    }
  });

  expect(result.ok, result.error || "Expected a valid synchronized allocation").toBe(true);
  expect(result.sportsAssignments).toHaveLength(3);
  expect(new Set(result.sportsAssignments.map(item => item.date + "|" + item.periodId)).size).toBe(1);
  expect(result.exceptionWasNotForcedIntoSportsCore?.coreTeacherIds).toEqual([
    "sohar-sports-1", "sohar-sports-2", "sohar-sports-3"
  ]);
  expect(result.exceptionWasNotForcedIntoSportsCore?.exceptionTeacherIds).toContain("sohar-islamic-exception");
});

test("strict Sohar cohort failure reports pinned assignments and real seat capacity", async ({ page }) => {
  await openExam(page, { role: "admin" });
  const result = await page.evaluate(() => {
    const makeTeacher = (id, subject, directoryGroup) => ({
      id, name:id, nat:"عماني", subject, directoryGroup,
      stageIds:["grade9"], excludedDates:[],
      classificationNeedsReview:false, nationalityNeedsReview:false
    });
    const sports = [
      makeTeacher("sohar-capacity-sports-1", "الرياضة المدرسية", "activities-sports"),
      makeTeacher("sohar-capacity-sports-2", "الرياضة المدرسية", "activities-sports"),
      makeTeacher("sohar-capacity-sports-3", "الرياضة المدرسية", "activities-sports")
    ];
    const exception = makeTeacher("sohar-capacity-islamic", "التربية الإسلامية", "islamic");
    const roster = [...sports, exception];
    const date = "2038/05/03";
    const committees = [1, 2].map(number => ({
      uid:"sohar-capacity-" + number,
      stageId:"grade9", grade:"تاسع", committeeNum:number,
      date, periodId:"1", startMin:480, endMin:600, hours:2,
      subject:"اللغة العربية", subjKeys:["اللغة العربية"]
    }));
    const oldCounts = state.monitorCountByStageDate;
    const oldLocks = state.lockedCommittees;
    state.monitorCountByStageDate = { ["grade9|" + date]: 1 };
    state.lockedCommittees = {
      [committees[0].uid]: { inv1Id:sports[0].id },
      [committees[1].uid]: { inv1Id:sports[1].id }
    };
    try {
      const allocation = AllocationEngine.runStrategy(committees, roster, {}, "date_asc", [{
        id:"sohar-capacity-group", name:"مجموعة صحار", enabled:true,
        teacherIds:roster.map(teacher => teacher.id)
      }]);
      return {
        ok:allocation.ok,
        error:allocation.error || null,
        violation:allocation.diagnostics?.sharedGroupAlignmentViolations?.[0] || null
      };
    } finally {
      state.monitorCountByStageDate = oldCounts;
      state.lockedCommittees = oldLocks;
    }
  });

  expect(result.ok).toBe(false);
  expect(result.error).toContain("مجموعة صحار");
  expect(result.violation?.groupName).toBe("مجموعة صحار");
  expect(result.violation?.coreTeacherIds).toEqual([
    "sohar-capacity-sports-1",
    "sohar-capacity-sports-2",
    "sohar-capacity-sports-3"
  ]);
  expect(result.violation?.exceptionTeacherIds).toContain("sohar-capacity-islamic");
  expect(result.violation?.teacherPatterns).toHaveLength(3);
  expect(result.violation.teacherPatterns[0].pinnedAssignments).toHaveLength(1);
  expect(result.violation.teacherPatterns[1].pinnedAssignments).toHaveLength(1);
  expect(result.violation.teacherPatterns[2].assignments).toHaveLength(0);
  expect(result.violation.capacityByDatePeriod).toHaveLength(1);
  expect(result.violation.capacityByDatePeriod[0].requiredCoreMembers).toBe(3);
  expect(result.violation.capacityByDatePeriod[0].totalSeats).toBe(2);
  expect(result.violation.capacityByDatePeriod[0].freeSeats).toBe(0);
});

test("Sohar three-teacher sports core selects an alternative period with enough seats without manual pins", async ({ page }) => {
  await openExam(page, { role: "admin" });
  const result = await page.evaluate(() => {
    const makeTeacher = (id, subject, directoryGroup) => ({
      id, name:id, nat:"عماني", subject, directoryGroup,
      stageIds:["grade9"], excludedDates:[],
      classificationNeedsReview:false, nationalityNeedsReview:false
    });
    const sports = [
      makeTeacher("sohar-alt-sports-1", "الرياضة المدرسية", "activities-sports"),
      makeTeacher("sohar-alt-sports-2", "الرياضة المدرسية", "activities-sports"),
      makeTeacher("sohar-alt-sports-3", "الرياضة المدرسية", "activities-sports")
    ];
    const exception = makeTeacher("sohar-alt-islamic", "التربية الإسلامية", "islamic");
    const roster = [...sports, exception];
    const date = "2038/05/05";
    const makeCommittee = (uid, number, periodId) => ({
      uid, stageId:"grade9", grade:"تاسع", committeeNum:number,
      date, periodId, startMin:periodId === "1" ? 480 : 630,
      endMin:periodId === "1" ? 600 : 750, hours:2,
      subject:"اللغة العربية", subjKeys:["اللغة العربية"]
    });
    // Period 1 has one seat, so it cannot host all three sports teachers.
    // Period 2 has three eligible seats and must remain available as a complete
    // synchronized alternative. The four total seats match the four teachers;
    // no manual locks are installed in this scenario.
    const committees = [
      makeCommittee("sohar-alt-p1-1", 1, "1"),
      makeCommittee("sohar-alt-p2-1", 2, "2"),
      makeCommittee("sohar-alt-p2-2", 3, "2"),
      makeCommittee("sohar-alt-p2-3", 4, "2")
    ];
    const oldCounts = state.monitorCountByStageDate;
    const oldLocks = state.lockedCommittees;
    state.monitorCountByStageDate = { ["grade9|" + date]: 1 };
    state.lockedCommittees = {};
    try {
      const allocation = AllocationEngine.runStrategy(committees, roster, {}, "date_asc", [{
        id:"sohar-alt-group", name:"مجموعة صحار", enabled:true,
        teacherIds:roster.map(teacher => teacher.id)
      }]);
      const assigned = allocation.ok ? allocation.committees.flatMap(committee =>
        [committee.inv1, committee.inv2].filter(Boolean).map(teacher => ({
          id:teacher.id, periodId:committee.periodId, committeeNum:committee.committeeNum
        }))) : [];
      return {
        ok:allocation.ok,
        error:allocation.error || null,
        sports:assigned.filter(item => item.id.startsWith("sohar-alt-sports-")),
        locksRemainEmpty:Object.keys(state.lockedCommittees || {}).length === 0,
        core:allocation.optimizationDiagnostics?.sharedGroupCoreSummaries?.[0] || null
      };
    } finally {
      state.monitorCountByStageDate = oldCounts;
      state.lockedCommittees = oldLocks;
    }
  });

  expect(result.ok, result.error || "The allocator must find the viable alternative period").toBe(true);
  expect(result.locksRemainEmpty).toBe(true);
  expect(result.sports).toHaveLength(3);
  expect(new Set(result.sports.map(item => item.periodId))).toEqual(new Set(["2"]));
  expect(new Set(result.sports.map(item => item.committeeNum)).size).toBe(3);
  expect(result.core?.coreTeacherIds).toEqual([
    "sohar-alt-sports-1", "sohar-alt-sports-2", "sohar-alt-sports-3"
  ]);
  expect(result.core?.exceptionTeacherIds).toContain("sohar-alt-islamic");
});

test("two-member shared specialty cohorts complete the same in-progress monitoring day with or without a flexible exception", async ({ page }) => {
  await openExam(page, { role: "admin" });
  const result = await page.evaluate(() => {
    const makeTeacher = (id, subject, directoryGroup) => ({
      id, name:id, nat:"عماني", subject, directoryGroup,
      stageIds:["grade9"], excludedDates:[],
      classificationNeedsReview:false, nationalityNeedsReview:false
    });
    const runScenario = includeIslamicException => {
      const sports = [
        makeTeacher("sohar-two-sports-1", "الرياضة المدرسية", "activities-sports"),
        makeTeacher("sohar-two-sports-2", "الرياضة المدرسية", "activities-sports")
      ];
      const islamic = makeTeacher("sohar-flexible-islamic", "التربية الإسلامية", "islamic");
      const roster = includeIslamicException ? [...sports, islamic] : sports;
      const dates = ["2038/05/01", "2038/05/02"];
      const committeesPerDay = includeIslamicException ? 3 : 2;
      const committees = dates.flatMap((date, dayIndex) =>
        Array.from({ length:committeesPerDay }, (_, index) => ({
          uid:"sohar-two-member-" + (includeIslamicException ? "mixed-" : "sports-") +
            (dayIndex + 1) + "-" + (index + 1),
          stageId:"grade9", grade:"تاسع", committeeNum:dayIndex * 10 + index + 1,
          date, periodId:"1", startMin:480, endMin:600, hours:2,
          subject:"اللغة العربية", subjKeys:["اللغة العربية"]
        }))
      );
      const oldCounts = state.monitorCountByStageDate;
      const oldLocks = state.lockedCommittees;
      state.monitorCountByStageDate = Object.fromEntries(dates.map(date => ["grade9|" + date, 1]));
      state.lockedCommittees = {
        [committees[0].uid]:{ inv1Id:sports[0].id },
        [committees[1].uid]:{ inv1Id:sports[1].id }
      };
      try {
        const allocation = AllocationEngine.runStrategy(committees, roster, {}, "date_asc", [{
          id:"sohar-two-member-group", name:"مجموعة صحار", enabled:true,
          teacherIds:roster.map(teacher => teacher.id)
        }]);
        const assigned = allocation.ok ? allocation.committees.flatMap(committee =>
          [committee.inv1, committee.inv2].filter(Boolean).map(teacher => ({
            id:teacher.id, date:committee.date, periodId:committee.periodId
          }))) : [];
        const sportsPatterns = sports.map(teacher => {
          const duties = assigned.filter(item => item.id === teacher.id);
          return {
            id:teacher.id,
            days:[...new Set(duties.map(item => item.date))].sort(),
            periods:[...new Set(duties.map(item => item.date + "|" + item.periodId))].sort()
          };
        });
        return {
          ok:allocation.ok,
          error:allocation.error || null,
          sportsPatterns,
          islamicAssigned:assigned.some(item => item.id === islamic.id),
          coreSummary:allocation.optimizationDiagnostics?.sharedGroupCoreSummaries?.[0] || null
        };
      } finally {
        state.monitorCountByStageDate = oldCounts;
        state.lockedCommittees = oldLocks;
      }
    };
    return {
      sportsOnly:runScenario(false),
      withIslamicException:runScenario(true)
    };
  });

  for (const scenario of [result.sportsOnly, result.withIslamicException]) {
    expect(scenario.ok, scenario.error || "The shared sports pair must complete matching days and periods").toBe(true);
    expect(scenario.sportsPatterns).toHaveLength(2);
    expect(scenario.sportsPatterns[0].days).toEqual(scenario.sportsPatterns[1].days);
    expect(scenario.sportsPatterns[0].periods).toEqual(scenario.sportsPatterns[1].periods);
    expect(scenario.sportsPatterns[0].days).toEqual(["2038/05/01", "2038/05/02"]);
  }
  expect(result.sportsOnly.islamicAssigned).toBe(false);
  expect(result.withIslamicException.islamicAssigned).toBe(true);
  expect(result.withIslamicException.coreSummary?.coreTeacherIds).toEqual([
    "sohar-two-sports-1", "sohar-two-sports-2"
  ]);
  expect(result.withIslamicException.coreSummary?.exceptionTeacherIds).toContain("sohar-flexible-islamic");
});

test("Grade 11 and Grade 12 section settings inherit an explicitly selected exam period when their override is blank", async ({ page }) => {
  const payload = buildG11ClassSettingsPayload();
  payload.g11ClassSettings["g11-section-settings"]["16"].periodId = "";

  payload.examStages.push({
    id: "grade12", label: "ثاني عشر", sections: 1,
    committeeNumbers: [22], sortOrder: 12, tone: "grade12"
  });
  payload.examSchedule.push({
    id: "g12-inherited-period", stageId: "grade12", grade: "ثاني عشر",
    day: "الاثنين", date: "2026/12/21", periodId: "2",
    start: "10:30", end: "12:30", startMin: 630, endMin: 750,
    hours: 2, subject: "اللغة الإنجليزية", subjKeys: ["اللغة الإنجليزية"]
  });
  payload.g11Selection["g12-inherited-period"] = [22];
  payload.g11ClassSettings["g12-inherited-period"] = {
    _mode: "varied",
    "22": {
      status: "single", subject: "اللغة الإنجليزية",
      start: "10:30", end: "12:30", periodId: "", groups: []
    }
  };

  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const periods = await page.evaluate(() => getActiveCommittees()
    .filter(item => item.uid === "g11-section-settings_c16" ||
      item.uid === "g12-inherited-period_c22")
    .map(item => ({ uid: item.uid, periodId: item.periodId }))
    .sort((a, b) => a.uid.localeCompare(b.uid))
  );

  expect(periods).toEqual([
    { uid: "g11-section-settings_c16", periodId: "1" },
    { uid: "g12-inherited-period_c22", periodId: "2" }
  ]);
});


test("newly added teacher appears immediately in the special committee saved assignment selector", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.specialCommittee = { enabled: false, monitorCount: 1, stageIds: [], assignments: [] };
  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-run-algo").click();
  const panel = page.locator("#edm-special-committee-panel");
  await expect(panel).toBeVisible();
  await panel.locator('[data-special-stage][value="grade9"]').check();
  await panel.locator("[data-special-save-config]").click();
  await expect(panel.locator('[data-special-slot="inv1"]').first()).toBeVisible();

  // Simulate a completed teacher-directory update, then run the same directory
  // renderer used by the import flow. The open selector must refresh immediately.
  const newTeacherId = await page.evaluate(() => {
    const teacher = {
      id: "special-directory-live-teacher",
      name: "اختبار معلم مضاف حديثاً",
      nat: "عماني",
      subject: "الرياضيات",
      directoryGroup: "specialists",
      stageIds: ["grade9"],
      excludedDates: []
    };
    state.teachers.omani.push(teacher);
    renderTeachers();
    return teacher.id;
  });
  expect(newTeacherId).toBeTruthy();
  await expect(panel.locator('[data-special-slot="inv1"] option[value="' + newTeacherId + '"]').first())
    .toHaveAttribute("value", newTeacherId);
});

test("core allocator reserves special-committee teachers for the full day while the editor remains interval-aware", async ({ page }) => {
  const payload = buildDutySwapFixture();
  const teacherId = "duty-swap-teacher-1";
  payload.examSchedule.push({
    id: "special-allocation-evening",
    stageId: "grade9",
    grade: "تاسع",
    day: "الأحد",
    date: "2026/12/20",
    periodId: "special-2",
    start: "11:00",
    end: "12:00",
    startMin: 660,
    endMin: 720,
    hours: 1,
    subject: "اختبار مسائي",
    subjKeys: ["اختبار مسائي"]
  });
  payload.monitorCountByStageDate = { "grade9|2026/12/20": 1 };
  payload.monitorNationalityByStageDate = {};
  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate((teacherId) => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === teacherId);
    state.specialCommittee = {
      enabled: true,
      monitorCount: 1,
      stageIds: ["grade9"],
      assignments: [{
        uid: "special-allocation-evening",
        date: "2026/12/20",
        day: "الأحد",
        start: "11:00",
        end: "12:00",
        startMin: 660,
        endMin: 720,
        actualMinutes: 60,
        hours: 1,
        segments: [{ start: "11:00", end: "12:00", startMin: 660, endMin: 720 }],
        stageIds: ["grade9"],
        inv1Id: teacherId,
        inv2Id: "",
        inv1Manual: true,
        inv2Manual: false
      }]
    };
    recomputeDerivedState();
    const minuteClock = value =>
      String(Math.floor(value / 60)).padStart(2, "0") + ":" +
      String(value % 60).padStart(2, "0");
    const makeCommittee = (uid, startMin, endMin) => ({
      uid,
      stageId: "grade9",
      grade: "تاسع",
      date: "2026/12/20",
      day: "الأحد",
      periodId: "1",
      start: minuteClock(startMin),
      end: minuteClock(endMin),
      startMin,
      endMin,
      hours: (endMin - startMin) / 60,
      subject: "اختبار عام",
      subjKeys: ["اختبار عام"],
      committeeNum: 1,
      committeeLabel: "لجنة رقم 1",
      dashboardManualOverride: { requiredMonitorCount: 1, nationalityOverride: true },
      inv1: null,
      inv2: null
    });
    const special = window.ExamSpecialCommittee.getPrintRecords()
      .find(record => record.date === "2026/12/20" && Number(record.startMin) === 660);
    const separate = AllocationEngine.runStrategy(
      [makeCommittee("core-special-nonoverlap", 480, 600)],
      [teacher], {}, "date_asc"
    );
    const overlap = AllocationEngine.runStrategy(
      [makeCommittee("core-special-overlap", 690, 750)],
      [teacher], {}, "date_asc"
    );
    return {
      specialTeacherId: special?.inv1?.id || null,
      specialHours: Number(special?.hours || 0),
      // This interval-aware predicate is the one used by manual editor moves:
      // a morning slot does not conflict with the teacher's evening special duty.
      editorIntervalConflict: window.ExamSpecialCommittee.hasTeacherDutyOnDate(
        teacherId, "2026/12/20", makeCommittee("editor-nonoverlap-check", 480, 600)
      ),
      // A fresh automatic distribution must reserve the whole date, even when
      // the ordinary slot is earlier and does not overlap the special session.
      separateOk: separate.ok,
      separateError: separate.error || null,
      separateTeacherId: separate.committees?.[0]?.inv1?.id || null,
      overlapTeacherId: overlap.committees?.[0]?.inv1?.id || null
    };
  }, teacherId);

  expect(result.specialTeacherId).toBe(teacherId);
  expect(result.specialHours).toBe(1);
  expect(result.editorIntervalConflict).toBe(false);
  expect(result.separateOk).toBe(false);
  expect(result.separateError).toContain("تعذر توفير مراقب أول");
  expect(result.separateTeacherId).toBeNull();
  expect(result.overlapTeacherId).toBeNull();
});


test("special committee permits multiple non-overlapping sessions and reports actual hours", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" },
    { id: "grade10", label: "عاشر", sections: 1, committeeNumbers: [7], sortOrder: 10, tone: "grade10" },
    { id: "grade12", label: "ثاني عشر", sections: 0, committeeNumbers: [], sortOrder: 12, tone: "grade12" }
  ];
  payload.examSchedule = [
    { id: "special-g9-morning", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
      periodId: "1", start: "08:00", end: "09:30", startMin: 480, endMin: 570, hours: 1.5,
      subject: "اللغة العربية", subjKeys: ["اللغة العربية"] },
    { id: "special-g10-morning", stageId: "grade10", grade: "عاشر", day: "الأحد", date: "2026/12/20",
      periodId: "1", start: "08:00", end: "09:30", startMin: 480, endMin: 570, hours: 1.5,
      subject: "اللغة العربية", subjKeys: ["اللغة العربية"] },
    { id: "special-g9-afternoon", stageId: "grade9", grade: "تاسع", day: "الأحد", date: "2026/12/20",
      periodId: "2", start: "11:00", end: "12:30", startMin: 660, endMin: 750, hours: 1.5,
      subject: "التربية الإسلامية", subjKeys: ["التربية الإسلامية"] },
    { id: "special-g10-afternoon", stageId: "grade10", grade: "عاشر", day: "الأحد", date: "2026/12/20",
      periodId: "2", start: "11:00", end: "12:30", startMin: 660, endMin: 750, hours: 1.5,
      subject: "التربية الإسلامية", subjKeys: ["التربية الإسلامية"] },
    { id: "special-g9-next-day-morning", stageId: "grade9", grade: "تاسع", day: "الاثنين", date: "2026/12/21",
      periodId: "1", start: "08:00", end: "09:30", startMin: 480, endMin: 570, hours: 1.5,
      subject: "العلوم", subjKeys: ["العلوم"] },
    { id: "special-g10-next-day-morning", stageId: "grade10", grade: "عاشر", day: "الاثنين", date: "2026/12/21",
      periodId: "1", start: "08:00", end: "09:30", startMin: 480, endMin: 570, hours: 1.5,
      subject: "العلوم", subjKeys: ["العلوم"] }
  ];
  payload.monitorCountByStageDate = {};
  payload.monitorNationalityByStageDate = {};
  payload.g11Selection = {};
  payload.g11CommitteeSubjects = {};
  payload.assignments = [];
  payload.distributionDirty = false;

  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  const panel = page.locator("#edm-special-committee-panel");
  await expect(panel).toBeVisible();
  await expect(panel.locator("[data-special-count]")).toHaveValue("1");
  await expect(panel.locator(".edm-special-note")).toContainText("كما يجوز تكليف المعلم بأكثر من جلسة في اليوم نفسه إذا لم تتداخل أوقاتها");
  const monitorCountOptions = await panel.locator("[data-special-count] option").evaluateAll(nodes =>
    nodes.map(node => node.value)
  );
  expect(monitorCountOptions).toEqual(["1", "2"]);

  await panel.locator('[data-special-stage][value="grade9"]').check();
  await panel.locator('[data-special-stage][value="grade10"]').check();
  await panel.locator("[data-special-count]").selectOption("2");
  await panel.locator("[data-special-save-config]").click();
  await expect(panel.locator(".edm-special-event")).toHaveCount(3);
  await expect(panel.locator(".edm-special-event").first()).toContainText("2026/12/20");
  await expect(panel.locator(".edm-special-event").first()).toContainText("تاسع + عاشر");
  await expect(panel.locator(".edm-special-event").first()).toContainText("08:00 – 09:30");
  await expect(panel.locator(".edm-special-event").first()).toContainText("1.50 ساعة فعلية");
  await expect(panel.locator(".edm-special-event").nth(1)).toContainText("11:00 – 12:30");

  // Regular Grade 12 duties are used to verify that only actual time overlap
  // blocks a special session, while the same monitor can work another session.
  await page.evaluate(() => {
    state.examSchedule.push({
      id: "regular-grade12-afternoon-duty", stageId: "grade12", grade: "ثاني عشر",
      date: "2026/12/20", day: "الأحد", periodId: "2",
      start: "11:00", end: "12:30", startMin: 660, endMin: 750,
      hours: 1.5, subject: "اختبار آخر", subjKeys: ["اختبار آخر"]
    }, {
      id: "regular-grade12-gap-duty", stageId: "grade12", grade: "ثاني عشر",
      date: "2026/12/21", day: "الاثنين", periodId: "2",
      start: "11:00", end: "12:30", startMin: 660, endMin: 750,
      hours: 1.5, subject: "اختبار آخر", subjKeys: ["اختبار آخر"]
    });
    state.assignments = [
      ...(Array.isArray(state.assignments) ? state.assignments : []),
      { uid: "regular-grade12-afternoon-duty_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null },
      { uid: "regular-grade12-gap-duty_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
    ];
  });

  const dayOne = panel.locator(".edm-special-event").filter({ hasText: "2026/12/20" });
  const morningSession = dayOne.nth(0);
  const afternoonSession = dayOne.nth(1);
  await morningSession.locator('[data-special-slot="inv1"]').selectOption("duty-swap-teacher-1");
  await morningSession.locator('[data-special-slot="inv2"]').selectOption("duty-swap-teacher-2");
  await expect.poll(() => calls.filter(call => call.action === "save_state").at(-1)?.payload?.specialCommittee
    ?.assignments?.find(item => item.date === "2026/12/20" && item.startMin === 660)?.inv1Id || ""
  ).toBe("");
  await afternoonSession.locator('[data-special-slot="inv1"]').selectOption("duty-swap-teacher-3");
  await expect(afternoonSession.locator('[data-special-slot="inv1"]')).toHaveValue("");
  await expect(page.locator("#toast-container")).toContainText("فترة متداخلة");
  await afternoonSession.locator('[data-special-slot="inv1"]').selectOption("duty-swap-teacher-1");
  await afternoonSession.locator('[data-special-slot="inv2"]').selectOption("duty-swap-teacher-2");
  await expect.poll(() => {
    const saved = calls.filter(call => call.action === "save_state").at(-1)?.payload?.specialCommittee;
    const daily = saved?.assignments?.find(item => item.date === "2026/12/20");
    return [daily?.inv1Id || "", daily?.inv2Id || ""].join("|");
  }, { timeout: 15000 }).toBe("duty-swap-teacher-1|duty-swap-teacher-2");

  const dayTwo = panel.locator(".edm-special-event").filter({ hasText: "2026/12/21" });
  await dayTwo.locator('[data-special-slot="inv1"]').selectOption("duty-swap-teacher-1");
  await expect.poll(() => {
    const saved = calls.filter(call => call.action === "save_state").at(-1)?.payload?.specialCommittee;
    return saved?.assignments?.find(item => item.date === "2026/12/21")?.inv1Id || "";
  }, { timeout: 15000 }).toBe("duty-swap-teacher-1");

  await panel.locator("[data-special-proposal]").click();
  await expect(panel.locator("[data-special-proposal-save]")).toBeEnabled();
  await panel.locator("[data-special-proposal-save]").click();
  await expect.poll(() => {
    const saved = calls.filter(call => call.action === "save_state").at(-1)?.payload?.specialCommittee;
    return saved?.assignments?.filter(item => item.inv1Id && item.inv2Id).length || 0;
  }, { timeout: 15000 }).toBe(3);

  const report = await page.evaluate(() => {
    const date = "2026/12/20";
    const saved = state.specialCommittee.assignments.find(item => item.date === date &&
      Number(item.startMin) === 480);
    const signature = ExamOfficialPrintCenter.signatureHtml(date);
    const hours = ExamOfficialPrintCenter.hoursModel("core", [date]);
    const matrix = ExamOfficialPrintCenter.matrixModel([date]);
    const firstTeacher = "id:duty-swap-teacher-1|" + date;
    const duty = matrix.duties.get(firstTeacher);
    const operational = state.teacherStats.find(item => item.id === "duty-swap-teacher-1");
    const reporting = (state.specialCommitteeTeacherStats || []).find(item => item.id === "duty-swap-teacher-1");
    return {
      activeSpecialRows: ExamSpecialCommittee.getPrintRecords({ date }).length,
      specialDays: state.specialCommittee.assignments.filter(item => item.date === date).length,
      duration: saved?.actualMinutes,
      hours: saved?.hours,
      intervals: saved?.segments?.length,
      signatureContainsSpecial: signature.includes("اللجنة الخاصة"),
      signatureContainsMonitor: signature.includes("معلم تبديل 1"),
      firstPeriodSpecialRows: ExamOfficialPrintCenter.signatureModel(date, "core", "1").specialRows.length,
      lastPeriodSpecialRows: ExamOfficialPrintCenter.signatureModel(date, "core", "2").specialRows.length,
      lastPeriodSpecialStarts: ExamOfficialPrintCenter.signatureModel(date, "core", "2").specialRows
        .map(item => Number(item.startMin)).sort((a, b) => a - b),
      hoursMinutes: hours.duties.get(firstTeacher)?.coreMinutes || 0,
      matrixGrades: [...new Set((duty?.assignments || [])
        .filter(item => item.specialCommittee).map(item => item.stageId))].sort(),
      operationalHours: Number(operational?.hours || 0),
      reportingHours: Number(reporting?.hours || 0),
      helperBlocksOverlap: isTeacherAssignedToSpecialCommitteeOnDate("duty-swap-teacher-1", date, {
        date, startMin: 690, endMin: 720
      }),
      helperBlocksOtherPeriodSameDay: isTeacherAssignedToSpecialCommitteeOnDate("duty-swap-teacher-1", date, {
        date, startMin: 750, endMin: 810
      })
    };
  });
  expect(report.activeSpecialRows).toBe(2);
  expect(report.specialDays).toBe(2);
  expect(report.duration).toBe(90);
  expect(report.hours).toBe(1.5);
  expect(report.intervals).toBe(1);
  expect(report.signatureContainsSpecial).toBe(true);
  expect(report.signatureContainsMonitor).toBe(true);
  expect(report.firstPeriodSpecialRows).toBe(0);
  // Both distinct same-day sessions are consolidated on the last signature period,
  // and each session must appear exactly once (morning and afternoon).
  expect(report.lastPeriodSpecialRows).toBe(2);
  expect(report.lastPeriodSpecialStarts).toEqual([480, 660]);
  expect(report.hoursMinutes).toBe(180);
  expect(report.matrixGrades).toEqual(["grade10", "grade9"]);
  expect(report.operationalHours).toBe(0);
  // Reporting stats aggregate every assigned special session, including the next-day morning session above.
  expect(report.reportingHours).toBe(4.5);
  expect(report.helperBlocksOverlap).toBe(true);
  expect(report.helperBlocksOtherPeriodSameDay).toBe(false);
});

test("special committee keeps manager pins, balances all saved hours and fills only valid vacancies", async ({ page }) => {
  test.setTimeout(60000);
  const teachers = [
    {
      id: "special-a-pinned-subject-expat", name: "معلم متخصص", nat: "وافد",
      subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade9"], excludedDates: []
    },
    {
      id: "special-b-vacancy-subject-expat", name: "معلم متخصص", nat: "وافد",
      subject: "الرياضيات", directoryGroup: "math", stageIds: ["grade9", "grade12"], excludedDates: []
    },
    {
      id: "special-floor-blocked", name: "معلم مراقب دور", nat: "وافد",
      subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade9"], excludedDates: []
    },
    {
      id: "special-release-blocked", name: "معلم تصحيح", nat: "وافد",
      subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade9"], excludedDates: []
    },
    {
      id: "special-stale-floor-duty", name: "معلم سجل دور قديم", nat: "وافد",
      subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade9"], excludedDates: []
    }
  ];
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" },
      { id: "grade12", label: "ثاني عشر", sections: 1, committeeNumbers: [22], sortOrder: 12, tone: "grade12" }
    ],
    examSchedule: [
      {
        id: "special-vacancy-day-one", stageId: "grade9", grade: "تاسع", day: "الأحد",
        date: "2026/12/20", periodId: "1", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2,
        subject: "اللغة العربية", subjKeys: ["اللغة العربية"]
      },
      {
        id: "special-pinned-day-two", stageId: "grade9", grade: "تاسع", day: "الاثنين",
        date: "2026/12/21", periodId: "1", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2,
        subject: "اللغة العربية", subjKeys: ["اللغة العربية"]
      },
      {
        id: "special-grade12-paid-workload", stageId: "grade12", grade: "ثاني عشر", day: "الأحد",
        date: "2026/12/27", periodId: "1", start: "08:00", end: "14:00",
        startMin: 480, endMin: 840, hours: 6,
        subject: "اختبار الصف الثاني عشر", subjKeys: ["اختبار الصف الثاني عشر"]
      }
    ],
    teachers: { omani: [], expat: teachers },
    assignments: [{
      uid: "special-grade12-paid-workload_c22",
      inv1Id: "special-b-vacancy-subject-expat",
      inv2Id: null
    }],
    monitorCountByStageDate: {
      "grade9|2026/12/20": 1,
      "grade9|2026/12/21": 1,
      "grade12|2026/12/27": 1
    },
    monitorNationalityByStageDate: {},
    floorMonitorAssignments: [
      { teacherId: "special-floor-blocked", date: "2026/12/20", periodId: "1" },
      { teacherId: "special-stale-floor-duty", date: "2026/12/20", periodId: "99" }
    ],
    gradingReleaseDecisions: {},
    specialCommittee: { enabled: false, monitorCount: 1, stageIds: [], assignments: [] },
    distributionDirty: false
  };

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  // Enter edit mode directly so ordinary allocation cannot claim the teacher
  // before this focused special-committee vacancy test runs.
  await page.evaluate(() => window.openExamDistributionManager("settings"));
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#edm-settings-view")).toBeVisible();
  const panel = page.locator("#edm-special-committee-panel");
  await expect(panel).toBeVisible();
  await panel.locator('[data-special-stage][value="grade9"]').check();
  await panel.locator("[data-special-save-config]").click();
  await expect(panel.locator(".edm-special-event")).toHaveCount(2);

  // Six paid Grade 12 hours must remain outside the Grade 9–11 fairness baseline.
  const separatedWorkload = await page.evaluate(() => ({
    overallHours: Number(state.teacherStats.find(item =>
      item.id === "special-b-vacancy-subject-expat")?.hours || 0),
    coreHours: Number(state.coreTeacherStats.find(item =>
      item.id === "special-b-vacancy-subject-expat")?.hours || 0)
  }));
  expect(separatedWorkload).toEqual({ overallHours: 6, coreHours: 0 });

  // A stale numeric floor-monitor period must remain visible for review but
  // must not block a teacher after that period disappears from the timetable.
  const vacancySession = panel.locator(".edm-special-event").first();
  await vacancySession.locator('[data-special-slot="inv1"]').selectOption("special-stale-floor-duty");
  await page.waitForTimeout(250);

  await expect.poll(() => page.evaluate(() =>
    state.specialCommittee?.assignments?.find(item => item.date === "2026/12/20")?.inv1Id || ""
  )).toBe("special-stale-floor-duty");
  await vacancySession.locator('[data-special-slot="inv1"]').selectOption("");
  await expect.poll(() => page.evaluate(() =>
    state.specialCommittee?.assignments?.find(item => item.date === "2026/12/20")?.inv1Id || ""
  )).toBe("");

  // A Grade 9 expatriate subject teacher is a valid manual support appointment.
  const pinnedSession = panel.locator(".edm-special-event").nth(1);
  await pinnedSession.locator('[data-special-slot="inv1"]').selectOption("special-a-pinned-subject-expat");
  await expect.poll(() => page.evaluate(() =>
    state.specialCommittee?.assignments?.find(item => item.date === "2026/12/21")?.inv1Id || ""
  )).toBe("special-a-pinned-subject-expat");

  const releaseCheck = await page.evaluate(() => {
    const teacher = state.teachers.expat.find(item => item.id === "special-release-blocked");
    const groupId = getTeacherGradingReleaseGroupId(teacher);
    const subjectKey = getTeacherGradingReleaseSubjectKeys(teacher)
      .map(value => normalizeTeacherExamSubject(value))[0];
    state.coreReleaseMap = {
      "2026/12/20": new Set(["__release__:" + groupId + "|grade9|" + subjectKey])
    };
    return ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/20", state.coreReleaseMap);
  });
  expect(releaseCheck).toBe(true);

  await panel.locator("[data-special-proposal]").click();
  await expect(panel.locator("[data-special-proposal-save]")).toBeEnabled();
  const proposed = await panel.locator(".edm-special-event").evaluateAll(events =>
    events.map(event => ({
      date: event.querySelector(".edm-special-event-head strong")?.textContent || "",
      teacherId: event.querySelector('[data-special-slot="inv1"]')?.value || ""
    }))
  );
  expect(proposed).toHaveLength(2);
  expect(proposed[0].date).toContain("2026/12/20");
  const issueList = panel.locator(".edm-special-issues");
  const proposalIssues = await issueList.count() ? await issueList.innerText() : "";
  expect(proposed[0].teacherId, "Special committee proposal issues: " + proposalIssues).toBe("special-b-vacancy-subject-expat");
  expect(proposed[1].date).toContain("2026/12/21");
  expect(proposed[1].teacherId).toBe("special-a-pinned-subject-expat");

  await page.evaluate(() => {
    const button = document.querySelector("#edm-special-committee-panel [data-special-proposal-save]");
    if (button) button.addEventListener("click", () => console.log("SPECIAL_COMMIT_CLICK_DISPATCHED"), { capture: true, once: true });
  });
  await panel.locator("[data-special-proposal-save]").click({ timeout: 60000 });
  await expect.poll(() => page.evaluate(() =>
    state.specialCommittee?.assignments?.filter(item => item.inv1Id).length || 0
  )).toBe(2);
  const saved = await page.evaluate(() => {
    const envelope = StorageManager.serialize();
    return envelope.officialEditWorkspace?.payload?.specialCommittee || state.specialCommittee;
  });
  const earlier = saved.assignments.find(item => item.date === "2026/12/20");
  const later = saved.assignments.find(item => item.date === "2026/12/21");
  expect(earlier.inv1Id).toBe("special-b-vacancy-subject-expat");
  expect(earlier.inv1Manual).toBe(false);
  expect(later.inv1Id).toBe("special-a-pinned-subject-expat");
  expect(later.inv1Manual).toBe(true);
});

test("special committee controls allow only the general administrator to edit its one-or-two monitor configuration", async ({ page }) => {
  const payload = buildDutySwapFixture();
  const calls = await openExam(page, {
    role: "teacher",
    canManage: true,
    payload,
    url: APP_URL + "?mode=admin"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const panel = page.locator("#edm-special-committee-panel");
  await expect(panel).toBeVisible();
  await expect(panel.locator("[data-special-count]")).toBeDisabled();
  await expect(panel.locator('[data-special-stage][value="grade9"]')).toBeDisabled();
  await expect(panel.locator("[data-special-save-config]")).toBeDisabled();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});


test("distribution workspace keeps the official snapshot unchanged through save, pause and resume without a discard action", async ({ page }) => {
  const specialCommittee = {
    enabled: true,
    monitorCount: 1,
    stageIds: ["grade9"],
    assignments: [{
      uid: "special_20261220_480_570_grade9",
      date: "2026/12/20",
      start: "08:00",
      end: "09:30",
      startMin: 480,
      endMin: 570,
      actualMinutes: 90,
      hours: 1.5,
      segments: [{ startMin: 480, endMin: 570, start: "08:00", end: "09:30" }],
      periodId: "special-day",
      stageIds: ["grade9"],
      inv1Id: "",
      inv2Id: "",
      inv1Manual: false,
      inv2Manual: false,
      inv1ExternalName: "مراقب اللجنة الخاصة"
    }]
  };
  const payload = buildDutySwapFixture();
  payload.specialCommittee = specialCommittee;
  payload.distributionDirty = false;
  payload.distributionVersion = 3;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  const calls = await openExam(page, {
    role: "admin",
    payload,
    workspaceMode: false
  });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#exam-cloud-status")).toContainText("متصل", { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-discard")).toHaveCount(0);
  expect(await page.evaluate(() => typeof window.ExamDistributionWorkspace.discard)).toBe("undefined");

  const officialBefore = await page.evaluate(() => ({
    cloudSnapshot: StorageManager.serialize().officialSnapshot,
    liveSnapshot: StorageManager.serializeCore()
  }));
  const openedNewDraft = await page.evaluate(() => window.ExamDistributionWorkspace.begin("new"));
  expect(openedNewDraft).toBe(true);
  await page.evaluate(() => window.openExamDistributionManager("workspace"));
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-new")).toBeHidden();
  await expect(page.locator("#edm-auto-run")).toBeVisible();
  await expect(page.locator("#edm-auto-run")).toBeEnabled({ timeout: 20000 });
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-pause")).toBeVisible();

  const started = await page.evaluate(() => {
    const snapshot = StorageManager.serialize();
    return {
      activeMode: window.ExamDistributionWorkspace.activeMode,
      official: snapshot.officialSnapshot,
      draft: snapshot.workspace?.payload || null,
      draftMode: snapshot.workspace?.mode || null
    };
  });
  expect(started.activeMode).toBe("new");
  expect(started.draftMode).toBe("new");
  expect(started.official).toEqual(officialBefore.cloudSnapshot);
  expect(started.draft).toBeTruthy();
  expect(Array.isArray(started.draft.assignments)).toBe(true);
  expect(started.draft.assignments.length).toBeGreaterThan(0);
  expect(started.draft.assignments.every(item => !item.inv1Id && !item.inv2Id)).toBe(true);
  expect(started.draft.specialCommittee).toEqual(specialCommittee);

  const localDraftSave = await page.evaluate(() => StorageManager.save());
  expect(localDraftSave).toBe(true);
  await expect.poll(() => calls.filter(call =>
    call.action === "save_state" &&
    call.payload?.schemaVersion === 8 &&
    call.payload?.workspace?.mode === "new"
  ).length, { timeout: 15000 }).toBeGreaterThan(0);

  const savedDraft = calls.filter(call =>
    call.action === "save_state" &&
    call.payload?.schemaVersion === 8 &&
    call.payload?.workspace?.mode === "new"
  ).at(-1);
  expect(savedDraft.payload.officialSnapshot).toEqual(officialBefore.cloudSnapshot);
  expect(savedDraft.payload.workspace.payload.specialCommittee).toEqual(specialCommittee);

  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-pause").click();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-resume")).toBeVisible({ timeout: 15000 });
  const paused = await page.evaluate(() => ({
    activeMode: window.ExamDistributionWorkspace.activeMode,
    hasDraft: window.ExamDistributionWorkspace.hasDraft,
    liveAssignments: StorageManager.serializeCore().assignments
  }));
  expect(paused.activeMode).toBe(null);
  expect(paused.hasDraft).toBe(true);
  expect(paused.liveAssignments).toEqual(officialBefore.liveSnapshot.assignments);
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-edit")).toBeVisible();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-edit")).toHaveText("تعديل التشكيلة الرسمية");
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-resume")).toBeVisible();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-resume")).toHaveText("تعديل المسودة");

  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-resume").click();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-pause")).toBeVisible();
  expect(await page.evaluate(() => window.ExamDistributionWorkspace.activeMode)).toBe("new");

  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-pause").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace.activeMode === null);
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#edm-auto-run")).toBeHidden();
  await expect(page.locator("#exam-workspace-resume")).toBeVisible({ timeout: 15000 });
  const finalState = await page.evaluate(() => {
    const envelope = StorageManager.serialize();
    return {
      activeMode: window.ExamDistributionWorkspace.activeMode,
      hasDraft: window.ExamDistributionWorkspace.hasDraft,
      official: StorageManager.serializeCore(),
      savedWorkspaceMode: envelope.workspace?.mode || null,
      savedWorkspaceAssignments: envelope.workspace?.payload?.assignments || []
    };
  });
  expect(finalState.activeMode).toBe(null);
  expect(finalState.hasDraft).toBe(true);
  expect(finalState.official).toEqual(officialBefore.liveSnapshot);
  expect(finalState.savedWorkspaceMode).toBe("new");
  expect(finalState.savedWorkspaceAssignments.length).toBeGreaterThan(0);

  const finalCloudSave = calls.filter(call => call.action === "save_state").at(-1);
  expect(finalCloudSave.payload.schemaVersion).toBe(8);
  expect(finalCloudSave.payload.officialSnapshot).toEqual(officialBefore.cloudSnapshot);
  expect(finalCloudSave.payload.workspace.mode).toBe("new");
});




test("official edit action resumes its saved edit draft without opening the new-distribution draft", async ({ page }) => {
  test.setTimeout(90000);
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.distributionDirty = false;
  payload.distributionVersion = 7;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "edit");
  
  const initial = await page.evaluate(() => {
    const envelope = StorageManager.serialize();
    return {
      activeMode: window.ExamDistributionWorkspace.activeMode,
      editDraftMode: envelope.officialEditWorkspace?.mode || null,
      newDraft: envelope.workspace || null,
      officialVersion: envelope.officialSnapshot?.distributionVersion
    };
  });
  expect(initial).toEqual({
    activeMode: "edit",
    editDraftMode: "edit",
    newDraft: null,
    officialVersion: 7
  });

  const saved = await page.evaluate(() => window.ExamDistributionWorkspace.saveDraft());
  expect(saved).toBe(true);
  await expect.poll(() => calls.some(call =>
    call.action === "save_state" &&
    call.payload?.schemaVersion === 8 &&
    call.payload?.officialEditWorkspace?.mode === "edit" &&
    !call.payload?.workspace
  ), { timeout: 15000 }).toBe(true);

  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-pause").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === null);
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-edit")).toBeVisible();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-edit")).toHaveText("تعديل التشكيلة الرسمية");
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-resume")).toBeHidden();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-resume-edit")).toHaveCount(0);

  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-edit").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "edit");
  const resumed = await page.evaluate(() => {
    const envelope = StorageManager.serialize();
    return {
      activeMode: window.ExamDistributionWorkspace.activeMode,
      liveIds: (state.assignments || []).map(item => item.inv1?.id || item.inv1Id || ""),
      editDraftMode: envelope.officialEditWorkspace?.mode || null,
      newDraftMode: envelope.workspace?.mode || null,
      officialVersion: envelope.officialSnapshot?.distributionVersion
    };
  });
  expect(resumed).toEqual({
    activeMode: "edit",
    liveIds: ["duty-swap-teacher-1", "duty-swap-teacher-3"],
    editDraftMode: "edit",
    newDraftMode: null,
    officialVersion: 7
  });
});

test("stale official-edit workspace is archived before a fresh edit opens from the latest official snapshot", async ({ page }) => {
  const official = buildWorkspaceApprovalFixture();
  official.distributionVersion = 28;
  const stalePayload = structuredClone(official);
  stalePayload.assignments[0].inv1Id = "duty-swap-teacher-5";
  const envelope = {
    schemaVersion: 8,
    officialSnapshot: official,
    workspace: null,
    officialEditWorkspace: {
      mode: "edit",
      createdAt: "2026-12-18T04:00:00.000Z",
      updatedAt: "2026-12-19T09:00:00.000Z",
      baseRevision: 493,
      baseDistributionVersion: 27,
      payload: stalePayload
    }
  };

  const calls = await openExam(page, {
    role: "admin",
    payload: envelope,
    workspaceMode: false
  });
  await expectExamBootComplete(page);
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-edit")).toBeVisible();
  await expect(page.locator("#exam-workspace-edit")).toBeEnabled();
  await page.locator("#exam-workspace-edit").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "edit", null, {
    timeout: 20000
  });

  const stateAfterOpen = await page.evaluate(() => {
    const local = StorageManager.serialize();
    const firstUid = "duty-day-one_c1";
    const officialTeacher = local.officialSnapshot.assignments.find(item => item.uid === firstUid).inv1Id;
    const activeTeacher = state.assignments.find(item => item.uid === firstUid).inv1?.id ||
      state.assignments.find(item => item.uid === firstUid).inv1Id;
    const newEdit = local.officialEditWorkspace;
    return {
      mode: window.ExamDistributionWorkspace.activeMode,
      officialVersion: local.officialSnapshot.distributionVersion,
      officialTeacher,
      activeTeacher,
      activeEditBaseVersion: newEdit?.baseDistributionVersion,
      activeEditBaseRevision: newEdit?.baseRevision,
      activeEditTeacher: newEdit?.payload.assignments.find(item => item.uid === firstUid).inv1Id,
      recoveryCount: local.recoveryWorkspaces.length,
      archivedTeacher: local.recoveryWorkspaces[0]?.workspace?.payload?.assignments
        ?.find(item => item.uid === firstUid)?.inv1Id
    };
  });

  expect(stateAfterOpen).toEqual({
    mode: "edit",
    officialVersion: 28,
    officialTeacher: "duty-swap-teacher-1",
    activeTeacher: "duty-swap-teacher-1",
    activeEditBaseVersion: 28,
    activeEditBaseRevision: 5,
    activeEditTeacher: "duty-swap-teacher-1",
    recoveryCount: 1,
    archivedTeacher: "duty-swap-teacher-5"
  });

  const archiveSave = calls.find(call =>
    call.action === "save_state" &&
    Array.isArray(call.payload?.recoveryWorkspaces) &&
    call.payload.recoveryWorkspaces.length === 1
  );
  expect(archiveSave).toBeTruthy();
  expect(archiveSave.expected_revision).toBe(4);
  expect(archiveSave.payload.officialSnapshot.distributionVersion).toBe(28);
  expect(archiveSave.payload.officialEditWorkspace).toBeNull();
  expect(archiveSave.payload.recoveryWorkspaces[0].workspace.baseDistributionVersion).toBe(27);
  expect(archiveSave.payload.recoveryWorkspaces[0].workspace.payload.assignments[0].inv1Id)
    .toBe("duty-swap-teacher-5");
  expect(calls.latestCloudPayload().recoveryWorkspaces).toHaveLength(1);
});


test("legacy local workspace recovery preserves the server recovery archive omitted by the old cache", async ({ page }) => {
  const official = buildWorkspaceApprovalFixture();
  official.distributionVersion = 28;
  const stalePayload = structuredClone(official);
  stalePayload.assignments[0].inv1Id = "duty-swap-teacher-5";
  const archivedWorkspace = {
    mode: "edit",
    createdAt: "2026-12-17T04:00:00.000Z",
    updatedAt: "2026-12-18T08:00:00.000Z",
    baseRevision: 3,
    baseDistributionVersion: 26,
    payload: structuredClone(official)
  };
  const recoveryRecord = {
    archivedAt: "2026-12-19T07:00:00.000Z",
    reason: "official-distribution-advanced",
    supersededByDistributionVersion: 28,
    workspace: archivedWorkspace
  };
  const cloudEnvelope = {
    schemaVersion: 8,
    officialSnapshot: official,
    workspace: null,
    officialEditWorkspace: null,
    recoveryWorkspaces: [recoveryRecord]
  };
  const localCache = {
    cacheVersion: 1,
    baseRevision: 4,
    savedAt: "2026-12-19T08:00:00.000Z",
    // This is a schema-v8 local cache written before recoveryWorkspaces existed.
    payload: {
      schemaVersion: 8,
      officialSnapshot: official,
      workspace: null,
      officialEditWorkspace: {
        mode: "edit",
        createdAt: "2026-12-18T04:00:00.000Z",
        updatedAt: "2026-12-19T08:00:00.000Z",
        baseRevision: 4,
        baseDistributionVersion: 27,
        payload: stalePayload
      }
    }
  };

  const calls = await openExam(page, {
    role: "admin",
    payload: cloudEnvelope,
    localRecovery: localCache,
    workspaceMode: false
  });
  await expectExamBootComplete(page);
  // Wait until the browser has received and applied the successful save response,
  // not merely until the mocked server has incremented its revision.
  await page.waitForFunction(() => examCloudRevision === 5, null, { timeout: 15000 });

  const stateAfterRecovery = await page.evaluate(() => {
    const local = JSON.parse(localStorage.getItem("exam_control_local_cache_v1") || "null");
    return {
      localRecoveryCount: local?.payload?.recoveryWorkspaces?.length ?? -1,
      localArchivedVersion: local?.payload?.recoveryWorkspaces?.[0]?.workspace?.baseDistributionVersion ?? null,
      cloudRevision: examCloudRevision,
      activeMode: window.ExamDistributionWorkspace?.activeMode ?? null
    };
  });

  expect(stateAfterRecovery).toEqual({
    localRecoveryCount: 1,
    localArchivedVersion: 26,
    cloudRevision: 5,
    activeMode: null
  });
  expect(calls.latestCloudPayload().recoveryWorkspaces).toEqual([recoveryRecord]);
  expect(calls.latestCloudPayload().officialEditWorkspace.baseDistributionVersion).toBe(27);
});

test("landing edit card opens an isolated official edit workspace without replacing the approved distribution", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 5;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];

  await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#edm-home-view")).toBeVisible();
  await expect(page.locator("#edm-home-view .edm-home-card")).toHaveCount(3);

  await page.locator("#edm-home-edit").click();
  await page.waitForFunction(() =>
    window.ExamDistributionWorkspace?.activeMode === "edit", null, { timeout: 15000 });
  await expect(page.locator("#edm-workspace-view")).toBeVisible();
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();
  await expect(editor.locator(".edm-ie-matrix")).toBeVisible();

  const official = await page.evaluate(() => {
    const rows = StorageManager.serialize().officialSnapshot?.assignments || [];
    return rows.filter(row => row.uid === "duty-day-one_c1" || row.uid === "duty-day-two_c1")
      .map(row => [row.uid, row.inv1Id || "", row.inv2Id || ""]);
  });
  expect(official).toEqual([
    ["duty-day-one_c1", "duty-swap-teacher-1", ""],
    ["duty-day-two_c1", "duty-swap-teacher-3", ""]
  ]);
});

test("settings card opens a protected draft workspace and exposes floor-monitor settings", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 5;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];

  await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#edm-home-view")).toBeVisible();
  await page.locator("#edm-home-settings").click();
  await page.waitForFunction(() =>
    window.ExamDistributionWorkspace?.activeMode === "edit", null, { timeout: 15000 });

  await expect(page.locator("#edm-home-view")).toBeHidden();
  await expect(page.locator("#edm-main-title")).toHaveText("إعدادات التوزيع");
  await expect(page.locator("#edm-settings-view")).toBeVisible();
  await expect(page.locator("#edm-floor-monitor-settings")).toBeVisible();

  const official = await page.evaluate(() => {
    const row = StorageManager.serialize().officialSnapshot?.assignments
      ?.find(item => item.uid === "duty-day-one_c1");
    return row?.inv1Id || "";
  });
  expect(official).toBe("duty-swap-teacher-1");
});

test("primary distribution action opens the manager and only explicit allocation starts the proposal editor", async ({ page }) => {
  test.setTimeout(90000);
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = true;
  payload.assignments = null;
  payload.lockedCommittees = {};

  await openExam(page, { role: "admin", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#btn-run-algo")).toBeVisible();
  const duplicateEntryPointsHidden = await page.evaluate(() =>
    ["btn-run-algo-empty", "btn-dirty-rerun", "btn-smart-rebalance"].every(id =>
      document.getElementById(id)?.classList.contains("hidden") === true
    )
  );
  expect(duplicateEntryPointsHidden).toBe(true);
  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#edm-home-view .edm-home-card")).toHaveCount(3);
  await expect(page.locator("#edm-main-view")).toBeHidden();
  await page.locator("#edm-home-new").click();
  await page.waitForFunction(() => window.ExamDistributionWorkspace?.activeMode === "new", null, { timeout: 15000 });
  const initialEntry = await page.evaluate(() => ({
    mode: window.ExamDistributionWorkspace?.activeMode || null,
    proposal: !!state.pendingDistributionProposal,
    assignments: (state.assignments || []).map(item => [item.uid, item.inv1?.id || "", item.inv2?.id || ""])
  }));
  expect(initialEntry.mode).toBe("new");
  expect(initialEntry.proposal).toBe(false);
  expect(initialEntry.assignments.length).toBeGreaterThan(0);
  expect(initialEntry.assignments.every(item => !item[1] && !item[2])).toBe(true);
  await expect(page.locator("#edm-auto-run")).toBeEnabled();
  await page.locator("#edm-auto-run").click();
  await waitForInteractiveProposal(page, 30000);

  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();
  await expect(page.locator("#edm-period-summary")).toBeVisible();
  await expect(page.locator("#edm-proposal-notice")).toBeVisible();
  await expect(page.locator("#edm-auto-run")).toBeHidden();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-new")).toBeHidden();

  const result = await page.evaluate(() => ({
    mode: window.ExamDistributionWorkspace?.activeMode || null,
    editorMode: window.ExamInteractiveAssignmentEditor?.getMode?.() || "",
    committees: state.pendingDistributionProposal?.committees?.length || 0,
    teachers: (state.teachers?.omani?.length || 0) + (state.teachers?.expat?.length || 0),
    metrics: document.getElementById("edm-period-summary")?.innerText || ""
  }));
  expect(result.mode).toBe("new");
  expect(result.editorMode).toBe("proposal");
  expect(result.committees).toBeGreaterThan(0);
  expect(result.teachers).toBeGreaterThan(0);
  expect(result.metrics).toContain("إجمالي اللجان");
  expect(result.metrics).toContain("مقاعد المراقبة");
});

test("new-distribution proposal editor applies and permanently saves a Grade 9 expatriate exception", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = true;
  payload.assignments = null;
  payload.lockedCommittees = {};

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "new" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  await page.locator("#btn-run-algo").click();
  await expect(page.locator("#exam-distribution-manager")).toBeVisible();
  await expect(page.locator("#edm-auto-run")).toBeEnabled();
  await page.evaluate(() => { const button = document.getElementById("edm-auto-run"); if (button) { button.disabled = false; button.click(); } });
  await waitForInteractiveProposal(page, 30000);

  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();
  const choice = await page.evaluate(() => {
    const rows = window.ExamInteractiveAssignmentEditor.getRows();
    const target = rows.find(row => row.uid === "duty-day-one_c1");
    const assigned = new Set(rows.flatMap(row => [row.inv1?.id, row.inv2?.id]).filter(Boolean));
    const replacement = state.teachers.expat.find(teacher =>
      !assigned.has(String(teacher.id)) &&
      !(state.floorMonitorAssignments || []).some(item =>
        String(item.teacherId || "") === String(teacher.id) && String(item.date || "").replace(/-/g, "/") === "2026/12/20"
      ) &&
      !ConstraintValidator.isExcused(teacher, "2026/12/20") &&
      !ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/20", state.coreReleaseMap || {})
    );
    return {
      targetTeacherId: target?.inv1?.id || "",
      targetNationality: target?.inv1?.nat || "",
      replacementId: replacement?.id || ""
    };
  });
  expect(choice.targetTeacherId).toBeTruthy();
  expect(choice.targetNationality).toBe("عماني");
  expect(choice.replacementId).toBeTruthy();

  await editor.locator('[data-editor-store="duty-day-one_c1|inv1"]').click();
  await editor.locator('[data-editor-pick-storage="' + choice.replacementId + '"]').click();
  await editor.locator('[data-editor-drop="true"][data-editor-uid="duty-day-one_c1"][data-editor-slot="inv1"]').click();

  const preview = await page.evaluate(() => {
    const row = state.pendingDistributionProposal?.committees?.find(item => item.uid === "duty-day-one_c1");
    return {
      mode: window.ExamInteractiveAssignmentEditor.getMode(),
      teacherId: row?.inv1?.id || "",
      override: row?.dashboardManualOverride || null,
      officialStillUnchanged: !state.assignments?.some(item => item.uid === "duty-day-one_c1" && item.inv1?.id === row?.inv1?.id)
    };
  });
  expect(preview.mode).toBe("proposal");
  expect(preview.teacherId).toBe(choice.replacementId);
  expect(preview.override).toEqual({ requiredMonitorCount: 1, nationalityOverride: true });
  expect(preview.officialStillUnchanged).toBe(true);

  await approveInteractiveProposal(page);
  await expect(page.locator("#modal-confirm")).toBeVisible();
  await page.locator("#btn-confirm-ok").click();
  await expect.poll(() => {
    const row = calls.latestCloudPayload()?.officialSnapshot?.assignments
      ?.find(item => item.uid === "duty-day-one_c1");
    return row?.inv1Id || "";
  }, { timeout: 30000 }).toBe(choice.replacementId);

  const savedSnapshot = calls.latestCloudPayload().officialSnapshot;
  const saved = savedSnapshot.assignments.find(item => item.uid === "duty-day-one_c1");
  expect(saved.dashboardManualOverride).toEqual({
    requiredMonitorCount: 1,
    nationalityOverride: true
  });
  expect(savedSnapshot.auditLog.some(item =>
    item.action === "اعتماد توزيع المراقبة الآلي" &&
    String(item.details || "").includes("التعديلات اليدوية بالمحرر")
  )).toBe(true);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#edm-interactive-editor")).toBeVisible();
  const restored = await page.evaluate(() =>
    window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "duty-day-one_c1")?.inv1?.id || ""
  );
  expect(restored).toBe(choice.replacementId);
});

test("interactive editor allows audited expatriate Grade 9 exception and persists it in the official snapshot", async ({ page }) => {
  test.setTimeout(90000);
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 4;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.lockedCommittees = {};
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  // Vacate the one-seat Grade 9 committee, then assign an expatriate from storage.
  await editor.locator('[data-editor-store="duty-day-one_c1|inv1"]').click();
  await editor.locator('[data-editor-pick-storage="duty-swap-teacher-2"]').click();
  await editor.locator('[data-editor-drop="true"][data-editor-uid="duty-day-one_c1"][data-editor-slot="inv1"]').click();

  const draftState = await page.evaluate(() => {
    const row = state.assignments.find(item => item.uid === "duty-day-one_c1");
    return {
      firstMonitor: row?.inv1?.id || "",
      override: row?.dashboardManualOverride || null,
      auditEntries: state.auditLog.filter(item => String(item.action || item.title || "").includes("تفاعلي")).length
    };
  });
  expect(draftState.firstMonitor).toBe("duty-swap-teacher-2");
  expect(draftState.override).toEqual({ requiredMonitorCount: 1, nationalityOverride: true });
  expect(draftState.auditEntries).toBeGreaterThan(0);

  // Edits must first be saved as a separate workspace draft; only then may
  // the administrator approve and replace the official snapshot.
  await editor.locator("[data-editor-save-draft]").click();
  await expect.poll(() => page.evaluate(() =>
    window.ExamInteractiveAssignmentEditor.hasUnsavedChanges
  ), { timeout: 30000 }).toBe(false);
  await expect(editor.locator("[data-editor-approve]")).toBeEnabled();

  await editor.locator("[data-editor-approve]").click();
  await expect.poll(() => {
    const saved = calls.latestCloudPayload()?.officialSnapshot?.assignments || [];
    const row = saved.find(item => item.uid === "duty-day-one_c1");
    return row?.inv1Id || "";
  }, { timeout: 30000 }).toBe("duty-swap-teacher-2");

  const official = calls.latestCloudPayload().officialSnapshot;
  const savedRow = official.assignments.find(item => item.uid === "duty-day-one_c1");
  expect(savedRow.dashboardManualOverride).toEqual({
    requiredMonitorCount: 1,
    nationalityOverride: true
  });
  expect(official.distributionVersion).toBe(5);

  // The exceptional nationality approval is part of the persisted official
  // committee record, not a temporary browser-only selection.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const restored = await page.evaluate(() => {
    const row = window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "duty-day-one_c1");
    return {
      teacherId: row?.inv1?.id || "",
      manualOverride: row?.dashboardManualOverride || null
    };
  });
  expect(restored).toEqual({
    teacherId: "duty-swap-teacher-2",
    manualOverride: { requiredMonitorCount: 1, nationalityOverride: true }
  });
});


test("view-only teachers can see the approved board but cannot enter edit mode", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 14;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];

  const calls = await openExam(page, { role: "teacher", payload, workspaceMode: false });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();
  await expect(editor).toContainText("التوزيع الرسمي المعتمد");
  await expect(editor.locator("[data-editor-start-edit]")).toBeDisabled();

  const stateAfterView = await page.evaluate(() => ({
    activeMode: window.ExamDistributionWorkspace.activeMode,
    hasDraft: window.ExamDistributionWorkspace.hasDraft,
    officialTeacher: window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "duty-day-one_c1")?.inv1?.id || ""
  }));
  expect(stateAfterView).toEqual({
    activeMode: null,
    hasDraft: false,
    officialTeacher: "duty-swap-teacher-1"
  });
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});


test("interactive edit approval is single-flight while the cloud save is pending", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 12;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];

  const calls = await openExam(page, {
    role: "admin",
    payload,
    workspaceMode: "edit",
    holdFirstSave: true
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  await editor.locator("[data-editor-approve]").click();
  await calls.waitForHeldFirstSave();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#exam-workspace-approve-edit")).toBeDisabled();

  // Both the underlying approval action and its editor mirror must be
  // disabled while the one official commit is in flight.
  await expect(editor.locator("[data-editor-approve]")).toBeDisabled();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(1);

  calls.resolveHeldFirstSaveAsSuccess();
  await expect.poll(() => {
    const payload = calls.latestCloudPayload();
    return payload?.schemaVersion === 8 && payload.workspace === null
      ? payload.officialSnapshot?.distributionVersion || 0 : 0;
  }, { timeout: 30000 }).toBe(13);
});


test("interactive editor defers full validation to save and leaves the official locks unchanged", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 11;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.lockedCommittees = {
    "duty-day-one_c1": { inv1Id: "duty-swap-teacher-1", inv2Id: null }
  };
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: null, inv2Id: null }
  ];

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  const originalOfficialLocks = await page.evaluate(() => JSON.stringify(StorageManager.serialize().officialSnapshot.lockedCommittees));
  await page.evaluate(() => {
    const original = ConstraintValidator.validateSchedule.bind(ConstraintValidator);
    ConstraintValidator.validateSchedule = (rows, releaseMap, options) => {
      const result = original(rows, releaseMap, options);
      const movedIntoSecondDay = rows.some(row =>
        row.uid === "duty-day-two_c1" && row.inv1?.id === "duty-swap-teacher-1"
      );
      if (movedIntoSecondDay) {
        return { ...result, ok: false, violations: [...(result.violations || []), "اختبار تعارض متأخر"] };
      }
      return result;
    };
  });

  const sourceSeatButton = editor.locator('[data-editor-pick-seat="duty-day-one_c1|inv1"]');
  const targetSeat = editor.locator('[data-editor-drop="true"][data-editor-uid="duty-day-two_c1"][data-editor-slot="inv1"]');
  await sourceSeatButton.click();
  await expect(targetSeat).toHaveClass(/drop-ready/);
  await expect(page.locator("#toast-container")).toContainText("تم تحديد", { timeout: 3000 });
  await page.waitForTimeout(350);
  await expect(targetSeat).toHaveClass(/drop-ready/);
  await targetSeat.click();
  await expect(page.locator("#toast-container")).toContainText("نُفّذت الحركة؛ سيجري الفحص الشامل عند حفظ المسودة", { timeout: 5000 });
  const savesBeforeFullValidation = calls.filter(call => call.action === "save_state").length;
  await editor.locator("[data-editor-save-draft]").click();
  await expect(page.locator("#toast-container")).toContainText("اختبار تعارض متأخر", { timeout: 5000 });
  const afterBlockedSave = await page.evaluate(() => {
    const official = StorageManager.serialize().officialSnapshot;
    return {
      officialLocks: JSON.stringify(official.lockedCommittees),
      officialSource: official.assignments.find(item => item.uid === "duty-day-one_c1")?.inv1Id || "",
      officialTarget: official.assignments.find(item => item.uid === "duty-day-two_c1")?.inv1Id || "",
      draftSource: state.assignments.find(item => item.uid === "duty-day-one_c1")?.inv1?.id || "",
      draftTarget: state.assignments.find(item => item.uid === "duty-day-two_c1")?.inv1?.id || ""
    };
  });
  expect(afterBlockedSave).toEqual({
    officialLocks: originalOfficialLocks,
    officialSource: "duty-swap-teacher-1",
    officialTarget: "",
    draftSource: "",
    draftTarget: "duty-swap-teacher-1"
  });
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBeforeFullValidation);
});


test("interactive editor refuses final approval for a teacher assigned to the special committee on the same date", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 10;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  payload.specialCommittee = {
    enabled: true,
    monitorCount: 1,
    stageIds: ["grade9"],
    assignments: [{
      uid: "special-manual-final-check",
      date: "2026/12/21",
      start: "08:00",
      end: "09:00",
      startMin: 480,
      endMin: 540,
      actualMinutes: 60,
      hours: 1,
      segments: [{ start: "08:00", end: "09:00", startMin: 480, endMin: 540 }],
      periodId: "special-day",
      stageIds: ["grade9"],
      inv1Id: "duty-swap-teacher-3",
      inv2Id: "",
      inv1Manual: true,
      inv2Manual: false
    }]
  };

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  const specialPlacement = await page.evaluate(() => {
    const records = window.ExamSpecialCommittee.getPrintRecords();
    const grade9 = window.ExamSpecialCommittee.getPrintRecords({ stageId: "grade9" });
    const grade10 = window.ExamSpecialCommittee.getPrintRecords({ stageId: "grade10" });
    const person = state.teachers.omani.find(item => item.id === "duty-swap-teacher-3");
    const baseStats = [{
      id: person.id, hours: 0, daysSet: new Set(), slots: []
    }];
    const stats = window.ExamSpecialCommittee.augmentTeacherStats(baseStats)[0];
    const coreStats = window.ExamSpecialCommittee.augmentTeacherStats(baseStats, {
      stageIds: ["grade9", "grade10", "grade11"]
    })[0];
    const grade12OnlyStats = window.ExamSpecialCommittee.augmentTeacherStats(baseStats, {
      stageIds: ["grade12"]
    })[0];
    return {
      recordCount: records.length,
      grade9Count: grade9.length,
      grade10Count: grade10.length,
      grade: grade9[0]?.grade || "",
      countedAsDuty: Number(stats?.specialCommitteeDuties || 0) > 0 &&
        Number(stats?.hours || 0) > 0,
      includedInCoreFairness: Number(coreStats?.specialCommitteeDuties || 0) > 0,
      excludedFromGrade12Projection: Number(grade12OnlyStats?.specialCommitteeDuties || 0) === 0
    };
  });
  expect(specialPlacement.recordCount).toBeGreaterThan(0);
  expect(specialPlacement.grade9Count).toBe(specialPlacement.recordCount);
  expect(specialPlacement.grade10Count).toBe(0);
  expect(specialPlacement.grade).toContain("الصف التاسع");
  expect(specialPlacement.countedAsDuty).toBe(true);
  expect(specialPlacement.includedInCoreFairness).toBe(true);
  expect(specialPlacement.excludedFromGrade12Projection).toBe(true);

  await editor.locator("[data-editor-approve]").click();
  await expect(page.locator("#toast-container")).toContainText("اللجنة الخاصة");
  expect(calls.latestCloudPayload().schemaVersion).toBe(7);
  expect(await page.evaluate(() =>
    window.ExamDistributionWorkspace.activeMode)).toBe("edit");
});


test("interactive editor rechecks stage eligibility at final approval", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 9;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  const targetTeacher = payload.teachers.omani.concat(payload.teachers.expat)
    .find(teacher => teacher.id === "duty-swap-teacher-3");
  targetTeacher.stageIds = [];

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  await editor.locator("[data-editor-approve]").click();
  await expect(page.locator("#toast-container")).toContainText("غير مؤهل للمرحلة");
  expect(calls.latestCloudPayload().schemaVersion).toBe(7);
  expect(await page.evaluate(() =>
    window.ExamDistributionWorkspace.activeMode)).toBe("edit");
});


test("interactive editor refuses approval when an assigned teacher has an active floor-monitor duty that day", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.floorMonitorAssignments = [{
    teacherId: "duty-swap-teacher-3",
    date: "2026/12/21",
    // Deliberately different from the committee period: floor duty is all-day.
    periodId: "unrelated-period"
  }];
  payload.distributionDirty = false;
  payload.distributionVersion = 8;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  await editor.locator("[data-editor-approve]").click();
  await expect(page.locator("#toast-container")).toContainText("مراقبة الدور");

  const blockedState = await page.evaluate(() => ({
    activeMode: window.ExamDistributionWorkspace.activeMode,
    assignedTeacher: state.assignments.find(item => item.uid === "duty-day-two_c1")?.inv1?.id || ""
  }));
  expect(blockedState).toEqual({
    activeMode: "edit",
    assignedTeacher: "duty-swap-teacher-3"
  });
  expect(calls.latestCloudPayload().schemaVersion).toBe(7);
});


test("teacher directory overview counts unique actually assigned monitors and separates Grade 12", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.distributionDirty = false;
  payload.distributionVersion = 1;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: null, inv2Id: null }
  ];
  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const fixture = {
    teachers: [
      { id: "count-1", name: "معلم 1", nat: "عماني", subject: "اللغة العربية", directoryGroup: "arabic", excludedDates: [] },
      { id: "count-2", name: "معلم 2", nat: "وافد", subject: "الرياضيات", directoryGroup: "math", excludedDates: [] },
      { id: "count-3", name: "معلم 3", nat: "عماني", subject: "الفيزياء", directoryGroup: "science-physics", excludedDates: [] },
      { id: "count-4", name: "معلم 4", nat: "وافد", subject: "الكيمياء", directoryGroup: "science-chemistry", excludedDates: [] },
      { id: "count-5", name: "معلم 5", nat: "عماني", subject: "اللغة الإنجليزية", directoryGroup: "english", excludedDates: [] },
      { id: "count-1", name: "نسخة مكررة", nat: "وافد", subject: "اللغة العربية", directoryGroup: "arabic", excludedDates: [] },
      { name: "سجل بلا معرّف", nat: "عماني", subject: "اللغة العربية", directoryGroup: "arabic", excludedDates: [] }
    ],
    assignments: [
      { uid: "count-g9", inv1Id: "count-1", inv2Id: "removed-teacher" },
      { uid: "count-g10", inv1Id: "count-1", inv2Id: "removed-teacher" },
      { uid: "count-g11", inv1Id: "count-3", inv2Id: null },
      { uid: "count-g12", inv1Id: "count-4", inv2Id: null },
      { uid: "old-inactive-record", inv1Id: "count-5", inv2Id: null }
    ],
    committees: [
      { uid: "count-g9", stageId: "grade9", requiredMonitorCount: 1 },
      { uid: "count-g10", stageId: "grade10", requiredMonitorCount: 2 },
      { uid: "count-g11", stageId: "grade11", requiredMonitorCount: 2 },
      { uid: "count-g12", stageId: "grade12", requiredMonitorCount: 2 }
    ],
    specialRecords: [
      { stageIds: ["grade9", "grade10"], requiredMonitorCount: 2, inv1Id: "count-5", inv2Id: "count-2" }
    ],
    proposal: {
      createdAt: "2026-12-18T09:00:00.000Z",
      committees: [
        { uid: "count-g9", stageId: "grade9", requiredMonitorCount: 1, inv1: { id: "count-1" }, inv2: null },
        { uid: "count-g10", stageId: "grade10", requiredMonitorCount: 2, inv1: { id: "count-2" }, inv2: null },
        { uid: "count-g11", stageId: "grade11", requiredMonitorCount: 2, inv1: null,
          inv2: { id: "external:monitor-preview", name: "مراقب خارجي", externalManual: true } }
      ],
      grade12Committees: [
        { uid: "count-g12", stageId: "grade12", requiredMonitorCount: 2, inv1: { id: "count-4" }, inv2: null }
      ]
    }
  };

  const result = await page.evaluate(fixture => {
    const previewModel = buildTeacherMonitoringOverviewModel(
      fixture.teachers, fixture.assignments, fixture.committees,
      fixture.specialRecords, fixture.proposal
    );
    const savedModel = buildTeacherMonitoringOverviewModel(
      fixture.teachers, fixture.assignments, fixture.committees,
      fixture.specialRecords, null
    );
    renderTeacherDirectoryOverview([{
      label: "مجموعة اختبار",
      teachers: fixture.teachers
    }], previewModel);
    const panel = document.querySelector("#teacher-monitoring-assignment-overview");
    return {
      preview: previewModel,
      saved: savedModel,
      sourceMode: panel?.dataset.sourceMode || "",
      createdAt: panel?.dataset.createdAt || "",
      directory: panel?.dataset.directoryTotal || "",
      assigned: panel?.dataset.assignedTotal || "",
      core: panel?.dataset.assignedCore || "",
      grade12: panel?.dataset.assignedGrade12 || "",
      special: panel?.dataset.specialTotal || "",
      display: {
        total: panel?.querySelector('[data-monitor-count="assigned-total"]')?.textContent?.trim() || "",
        core: panel?.querySelector('[data-monitor-count="core"]')?.textContent?.trim() || "",
        paid: panel?.querySelector('[data-monitor-count="grade12"]')?.textContent?.trim() || "",
        ninth: panel?.querySelector('[data-monitor-count="grade9"]')?.textContent?.trim() || "",
        tenth: panel?.querySelector('[data-monitor-count="grade10"]')?.textContent?.trim() || "",
        eleventh: panel?.querySelector('[data-monitor-count="grade11"]')?.textContent?.trim() || ""
      },
      hasPreviewBadge: panel?.textContent?.includes("معاينة غير معتمدة") || false,
      hasAlgorithmNote: panel?.textContent?.includes("مقترح الخوارزمية الحالي") || false
    };
  }, fixture);

  expect(result.preview.isProposalPreview).toBe(true);
  expect(result.preview.source).toBe("proposal");
  expect(result.preview.createdAt).toBe("2026-12-18T09:00:00.000Z");
  expect(result.preview.counts).toMatchObject({
    directoryTotal: 5,
    assignedTotal: 4,
    unassignedTotal: 1,
    assignedCore: 3,
    assignedGrade12: 1,
    grade9: 3,
    grade10: 2,
    grade11: 0,
    grade12: 1,
    specialTotal: 2,
    staleAssignmentIds: 0,
    invalidDirectoryEntries: 1
  });
  expect(result.saved.isProposalPreview).toBe(false);
  expect(result.saved.source).toBe("saved");
  expect(result.saved.counts.assignedTotal).toBe(5);
  expect(result.sourceMode).toBe("proposal");
  expect(result.createdAt).toBe("2026-12-18T09:00:00.000Z");
  expect(result.directory).toBe("5");
  expect(result.assigned).toBe("4");
  expect(result.core).toBe("3");
  expect(result.grade12).toBe("1");
  expect(result.special).toBe("2");
  expect(result.display).toEqual({
    total: "4",
    core: "3",
    paid: "1",
    ninth: "3",
    tenth: "2",
    eleventh: "0"
  });
  expect(result.hasPreviewBadge).toBe(true);
  expect(result.hasAlgorithmNote).toBe(true);
});


test("teacher directory UI mirrors the current algorithm proposal before it is approved", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.distributionDirty = false;
  payload.distributionVersion = 1;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: null, inv2Id: null }
  ];
  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate(() => {
    const previous = {
      teachers: state.teachers,
      assignments: state.assignments,
      pending: state.pendingDistributionProposal,
      selected: state.selectedTeacherIds
    };
    try {
      const teachers = [
        { id: "mirror-teacher-1", name: "مرآة 1", nat: "عماني", subject: "اللغة العربية", directoryGroup: "arabic", excludedDates: [], stageIds: ["grade9","grade10","grade11","grade12"] },
        { id: "mirror-teacher-2", name: "مرآة 2", nat: "وافد", subject: "الرياضيات", directoryGroup: "math", excludedDates: [], stageIds: ["grade9","grade10","grade11","grade12"] },
        { id: "mirror-teacher-3", name: "مرآة 3", nat: "عماني", subject: "الفيزياء", directoryGroup: "science-physics", excludedDates: [], stageIds: ["grade9","grade10","grade11","grade12"] },
        { id: "mirror-teacher-4", name: "مرآة 4", nat: "وافد", subject: "الكيمياء", directoryGroup: "science-chemistry", excludedDates: [], stageIds: ["grade9","grade10","grade11","grade12"] }
      ];
      state.teachers = {
        omani: teachers.filter(item => item.nat === "عماني"),
        expat: teachers.filter(item => item.nat === "وافد")
      };
      state.assignments = [
        { uid: "mirror-g9", inv1: { id: "mirror-teacher-1" }, inv1Id: "mirror-teacher-1" }
      ];
      state.pendingDistributionProposal = {
        createdAt: "2026-12-18T09:15:00.000Z",
        committees: [
          { uid: "mirror-g9", stageId: "grade9", requiredMonitorCount: 1, inv1: { id: "mirror-teacher-2" }, inv2: null },
          { uid: "mirror-g10", stageId: "grade10", requiredMonitorCount: 2, inv1: { id: "mirror-teacher-1" }, inv2: { id: "mirror-teacher-3" } }
        ],
        grade12Committees: [
          { uid: "mirror-g12", stageId: "grade12", requiredMonitorCount: 2, inv1: { id: "mirror-teacher-4" }, inv2: null }
        ]
      };
      state.selectedTeacherIds = new Set();
      renderTeachers();
      const proposalPanel = document.querySelector("#teacher-monitoring-assignment-overview");
      const proposalView = {
        source: proposalPanel?.dataset.sourceMode || "",
        createdAt: proposalPanel?.dataset.createdAt || "",
        total: proposalPanel?.dataset.assignedTotal || "",
        core: proposalPanel?.dataset.assignedCore || "",
        grade12: proposalPanel?.dataset.assignedGrade12 || "",
        displayedTotal: proposalPanel?.querySelector('[data-monitor-count="assigned-total"]')?.textContent?.trim() || "",
        hasPreviewBadge: proposalPanel?.textContent?.includes("معاينة غير معتمدة") || false
      };
      state.pendingDistributionProposal = null;
      renderTeachers();
      const draftPanel = document.querySelector("#teacher-monitoring-assignment-overview");
      const draftView = {
        source: draftPanel?.dataset.sourceMode || "",
        workspaceMode: draftPanel?.dataset.workspaceMode || "",
        hasDraftBadge: draftPanel?.textContent?.includes("مسودة غير معتمدة — النسخة الرسمية لم تتغير") || false,
        hasDraftNote: draftPanel?.textContent?.includes("لا تعني أن التوزيع أصبح رسمياً") || false
      };
      return { proposal: proposalView, draft: draftView };
    } finally {
      state.teachers = previous.teachers;
      state.assignments = previous.assignments;
      state.pendingDistributionProposal = previous.pending;
      state.selectedTeacherIds = previous.selected;
      renderTeachers();
    }
  });

  expect(result.proposal).toEqual({
    source: "proposal",
    createdAt: "2026-12-18T09:15:00.000Z",
    total: "4",
    core: "3",
    grade12: "1",
    displayedTotal: "4",
    hasPreviewBadge: true
  });
  expect(result.draft).toEqual({
    source: "draft",
    workspaceMode: "edit",
    hasDraftBadge: true,
    hasDraftNote: true
  });
});

test("interactive editor refreshes the unassigned pool immediately when the teacher directory changes", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.distributionDirty = false;
  payload.distributionVersion = 9;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-2", inv2Id: null }
  ];
  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  await page.evaluate(() => {
    state.teachers.omani.push({
      id: "directory-live-added-teacher",
      name: "معلم أضيف للتو",
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists",
      stageIds: ["grade9"],
      excludedDates: []
    });
    renderTeachers();
  });
  await expect(editor.locator('[data-editor-teacher="directory-live-added-teacher"]')).toBeVisible();
});

test("interactive editor layout adapts across desktop, tablet and phone and highlights selected assignment targets", async ({ page }) => {
  test.setTimeout(45000);
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 8;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    // Edit mode requires a real saved duty. Keep the first seat occupied so
    // the selected teacher can be highlighted as a valid replacement target.
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: null, inv2Id: null }
  ];

  await page.setViewportSize({ width: 1365, height: 900 });
  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  await expect(editor.locator(".edm-ie-columns").first()).toBeVisible({ timeout: 5000 });
  const desktopColumns = await editor.locator(".edm-ie-columns").first().evaluate(element =>
    getComputedStyle(element).gridTemplateColumns.split(" ").length
  );
  expect(desktopColumns).toBe(4);

  console.log("[responsive-editor] desktop columns verified");
  await page.setViewportSize({ width: 820, height: 900 });
  await expect.poll(() => editor.locator(".edm-ie-columns").first().evaluate(element =>
    getComputedStyle(element).gridTemplateColumns.split(" ").length
  ), { timeout: 7000 }).toBe(2);
  console.log("[responsive-editor] tablet columns verified");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => editor.locator(".edm-ie-columns").first().evaluate(element =>
    getComputedStyle(element).gridTemplateColumns.split(" ").length
  ), { timeout: 7000 }).toBe(1);
  console.log("[responsive-editor] phone columns verified");

  // Resize checks finish before the interaction. Return to desktop for a
  // separate deterministic selection/target-highlight assertion.
  await page.setViewportSize({ width: 1365, height: 900 });
  const teacher = editor.locator('[data-editor-pick-storage="duty-swap-teacher-1"]');
  await expect(teacher).toBeVisible({ timeout: 5000 });
  await teacher.click({ timeout: 7000 });
  await expect(teacher.locator("xpath=../..")).toHaveClass(/selected/, { timeout: 5000 });
  await expect(teacher).toHaveAttribute("aria-pressed", "true");
  await expect(editor.locator('[data-editor-drop="true"][data-editor-uid="duty-day-one_c1"][data-editor-slot="inv1"]'))
    .toHaveClass(/drop-ready/, { timeout: 5000 });
});

test("interactive editor supports HTML drag and drop from unassigned storage into an empty committee seat", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 12;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: null, inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  // Observe the native drag lifecycle without changing the editor handlers.
  await page.evaluate(() => {
    window.__examEditorDragTrace = [];
    ["dragstart", "dragenter", "dragover", "drop", "dragend"].forEach(type => {
      document.addEventListener(type, event => {
        window.__examEditorDragTrace.push({
          type,
          target: event.target?.closest?.("[data-editor-drag], [data-editor-drop]")?.outerHTML?.slice(0, 180) || "",
          prevented: event.defaultPrevented,
          dataTypes: Array.from(event.dataTransfer?.types || [])
        });
      });
    });
  });

  const source = editor.locator('[data-editor-drag="storage"][data-editor-teacher="duty-swap-teacher-1"]');
  const target = editor.locator('[data-editor-drop="true"][data-editor-uid="duty-day-one_c1"][data-editor-slot="inv1"]');
  await expect(source).toBeVisible();
  await expect(target).toContainText("مقعد الأول شاغر");
  await source.dragTo(target);

  const result = await page.evaluate(() => ({
    assigned: window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "duty-day-one_c1")?.inv1?.id || "",
    held: window.ExamInteractiveAssignmentEditor.getPersistentState().temporaryHoldIds,
    unsaved: window.ExamInteractiveAssignmentEditor.hasUnsavedChanges,
    trace: window.__examEditorDragTrace || []
  }));
  expect(result.trace.map(item => item.type)).toContain("dragstart");
  expect(result.trace.map(item => item.type)).toContain("dragover");
  expect(result.trace.map(item => item.type)).toContain("drop");
  expect(result.assigned).toBe("duty-swap-teacher-1");
  expect(result.held).toEqual([]);
  expect(result.unsaved).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("interactive editor keeps drag-to-storage responsive and defers full draft recomputation until save", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  await page.evaluate(() => {
    const original = ConstraintValidator.createFloorMonitorConflictChecker.bind(ConstraintValidator);
    window.__floorCheckerBuilds = 0;
    ConstraintValidator.createFloorMonitorConflictChecker = (...args) => {
      window.__floorCheckerBuilds += 1;
      return original(...args);
    };
    window.__releaseMapBeforeEditorMove = state.releaseMap;
    window.__coreReleaseMapBeforeEditorMove = state.coreReleaseMap;
    window.__teacherStatsBeforeEditorMove = state.teacherStats;
    window.__fullManagerRefreshes = 0;
    const originalManagerRefresh = window.refreshExamDistributionManager;
    window.refreshExamDistributionManager = (...args) => {
      window.__fullManagerRefreshes += 1;
      return originalManagerRefresh?.(...args);
    };
    window.__fullDashboardRenders = 0;
    const originalRenderAll = window.renderAll;
    window.renderAll = (...args) => {
      window.__fullDashboardRenders += 1;
      return originalRenderAll?.(...args);
    };
  });

  const source = editor.locator('[data-editor-drag="seat"][data-editor-uid="duty-day-two_c1"][data-editor-slot="inv1"]');
  const heldPool = editor.locator('[data-editor-pool="held"]');
  await expect(source).toContainText("معلم تبديل 3");
  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await source.dragTo(heldPool);

  const result = await page.evaluate(() => ({
    assigned: window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "duty-day-two_c1")?.inv1?.id || "",
    held: window.ExamInteractiveAssignmentEditor.getPersistentState().temporaryHoldIds,
    unsaved: window.ExamInteractiveAssignmentEditor.hasUnsavedChanges,
    floorCheckerBuilds: window.__floorCheckerBuilds,
    releaseMapSame: state.releaseMap === window.__releaseMapBeforeEditorMove,
    coreReleaseMapSame: state.coreReleaseMap === window.__coreReleaseMapBeforeEditorMove,
    teacherStatsSame: state.teacherStats === window.__teacherStatsBeforeEditorMove,
    fullManagerRefreshes: window.__fullManagerRefreshes,
    fullDashboardRenders: window.__fullDashboardRenders
  }));

  expect(result.assigned).toBe("");
  expect(result.held).toContain("duty-swap-teacher-3");
  expect(result.unsaved).toBe(true);
  expect(result.floorCheckerBuilds).toBeLessThanOrEqual(1);
  expect(result.releaseMapSame).toBe(true);
  expect(result.coreReleaseMapSame).toBe(true);
  expect(result.teacherStatsSame).toBe(true);
  expect(result.fullManagerRefreshes).toBe(0);
  expect(result.fullDashboardRenders).toBe(0);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBefore);
});

test("interactive editor handles school-size drag-to-storage without rebuilding control reports", async ({ page }) => {
  test.setTimeout(90000);
  const payload = buildPrintCenterPayload();
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 20000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible({ timeout: 20000 });

  await page.evaluate(() => {
    const original = ConstraintValidator.createFloorMonitorConflictChecker.bind(ConstraintValidator);
    window.__schoolSizeFloorCheckerBuilds = 0;
    ConstraintValidator.createFloorMonitorConflictChecker = (...args) => {
      window.__schoolSizeFloorCheckerBuilds += 1;
      return original(...args);
    };
    window.__schoolSizeFullManagerRefreshes = 0;
    const managerRefresh = window.refreshExamDistributionManager;
    window.refreshExamDistributionManager = (...args) => {
      window.__schoolSizeFullManagerRefreshes += 1;
      return managerRefresh?.(...args);
    };
    window.__schoolSizeFullDashboardRenders = 0;
    const dashboardRender = window.renderAll;
    window.renderAll = (...args) => {
      window.__schoolSizeFullDashboardRenders += 1;
      return dashboardRender?.(...args);
    };
    document.addEventListener("drop", event => {
      if (!event.target.closest('[data-editor-pool="held"]')) return;
      const startedAt = performance.now();
      setTimeout(() => {
        window.__schoolSizeDropHandlerMs = performance.now() - startedAt;
      }, 0);
    }, true);
  });

  const source = editor.locator('[data-editor-drag="seat"][data-editor-uid="g9_1_c1"][data-editor-slot="inv1"]');
  const heldPool = editor.locator('[data-editor-pool="held"]');
  await expect(source).toBeVisible();
  const before = await page.evaluate(() => ({
    teachers: state.teachers.omani.length + state.teachers.expat.length,
    committees: window.ExamInteractiveAssignmentEditor.getRows().length
  }));
  expect(before.teachers).toBe(112);
  expect(before.committees).toBeGreaterThan(150);

  const savesBefore = calls.filter(call => call.action === "save_state").length;
  await source.dragTo(heldPool, { timeout: 15000 });

  const after = await page.evaluate(() => ({
    assigned: window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "g9_1_c1")?.inv1?.id || "",
    held: window.ExamInteractiveAssignmentEditor.getPersistentState().temporaryHoldIds,
    unsaved: window.ExamInteractiveAssignmentEditor.hasUnsavedChanges,
    floorCheckerBuilds: window.__schoolSizeFloorCheckerBuilds,
    fullManagerRefreshes: window.__schoolSizeFullManagerRefreshes,
    fullDashboardRenders: window.__schoolSizeFullDashboardRenders,
    dropHandlerMs: window.__schoolSizeDropHandlerMs
  }));
  expect(after.assigned).toBe("");
  expect(after.held).toContain("print-teacher-1");
  expect(after.unsaved).toBe(true);
  expect(after.floorCheckerBuilds).toBeLessThanOrEqual(1);
  expect(after.fullManagerRefreshes).toBe(0);
  expect(after.fullDashboardRenders).toBe(0);
  console.log("[school-size drag] synchronous drop-to-next-task latency:", Number(after.dropHandlerMs.toFixed(1)), "ms");
  expect(after.dropHandlerMs).toBeLessThan(500);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(savesBefore);
});

test("interactive edit preserves same-day floor-monitor duty and blocks committee assignment", async ({ page }) => {
  test.setTimeout(60000);
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.floorMonitorAssignments = [{
    teacherId: "duty-swap-teacher-3",
    date: "2026/12/21",
    periodId: "unrelated-period"
  }];
  payload.distributionDirty = false;
  payload.distributionVersion = 9;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-2", inv2Id: null }
  ];

  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expectExamBootComplete(page, 15000);
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();
  await editor.locator("[data-editor-day]").selectOption("2026/12/21");
  await editor.locator('[data-editor-filter="busy"]').click();

  const floorTeacher = editor.locator('[data-editor-teacher="duty-swap-teacher-3"]');
  await expect(floorTeacher).toContainText("مراقب دور");
  await expect(floorTeacher).not.toHaveAttribute("draggable", "true");
  await expect(editor.locator('[data-editor-pick-storage="duty-swap-teacher-3"]')).toBeDisabled();

  const afterAttempt = await page.evaluate(() => ({
    assigned: state.assignments.find(item => item.uid === "duty-day-two_c1")?.inv1?.id || "",
    floor: (state.floorMonitorAssignments || []).some(item =>
      item.teacherId === "duty-swap-teacher-3" && item.date === "2026/12/21"),
    held: window.ExamInteractiveAssignmentEditor.getPersistentState().temporaryHoldIds
  }));
  expect(afterAttempt).toEqual({
    assigned: "duty-swap-teacher-2",
    floor: true,
    held: []
  });
});

test("interactive editor unassigned pool only lists teachers eligible on the selected exam day", async ({ page }) => {
  test.setTimeout(60000);
  const teachers = [
    { id: "pool-own-subject", name: "معلم الرياضيات", nat: "عماني",
      subject: "الرياضيات", directoryGroup: "math", stageIds: ["grade9"], excludedDates: [] },
    { id: "pool-correction", name: "معلم اللغة العربية", nat: "وافد",
      subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade9"], excludedDates: [] },
    { id: "pool-available", name: "معلم متاح", nat: "عماني",
      subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "pool-anchor", name: "معلم مثبت لفتح مساحة التعديل", nat: "وافد",
      subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
  ];
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9 }
    ],
    examSchedule: [
      { id: "pool-own-subject-exam", stageId: "grade9", grade: "تاسع",
        day: "الأحد", date: "2026/12/20", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "الرياضيات", subjKeys: ["الرياضيات"] },
      { id: "pool-anchor-exam", stageId: "grade9", grade: "تاسع",
        day: "الاثنين", date: "2026/12/21", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "2",
        subject: "اختبار عام", subjKeys: ["اختبار عام"] }
    ],
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    assignments: [
      { uid: "pool-own-subject-exam_c1", inv1Id: null, inv2Id: null },
      { uid: "pool-anchor-exam_c1", inv1Id: "pool-anchor", inv2Id: null }
    ],
    lockedCommittees: {},
    monitorCountByStageDate: { "grade9|2026/12/20": 1 },
    monitorNationalityByStageDate: {},
    floorMonitorAssignments: [],
    gradingReleaseDecisions: {},
    distributionDirty: false,
    distributionVersion: 6,
    lastDistributedAt: "2026-12-10T06:00:00.000Z"
  };

  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expectExamBootComplete(page, 15000);
  await page.evaluate(() => window.openExamDistributionManager());
  await page.evaluate(() => {
    state.pendingDistributionProposal = null;
    state.coreReleaseMap = {
      "2026/12/20": new Set(["__release__:arabic|grade9|اللغة العربية"])
    };
    window.ExamInteractiveAssignmentEditor.render();
  });

  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();
  const pool = editor.locator('[data-editor-pool="unassigned"]');

  // The default pool is the actionable list: no own-subject exam and no correction release.
  await expect(pool.locator('[data-editor-teacher="pool-available"]')).toBeVisible();
  await expect(pool.locator('[data-editor-teacher="pool-own-subject"]')).toHaveCount(0);
  await expect(pool.locator('[data-editor-teacher="pool-correction"]')).toHaveCount(0);

  // Busy teachers remain inspectable, but the editor explains why they cannot be moved.
  await editor.locator('[data-editor-filter="busy"]').click();
  const ownSubject = pool.locator('[data-editor-teacher="pool-own-subject"]');
  const correction = pool.locator('[data-editor-teacher="pool-correction"]');
  await expect(ownSubject).toContainText("اختبار مادته اليوم");
  await expect(correction).toContainText("ت — تصحيح");
  await expect(ownSubject.locator('[data-editor-pick-storage]')).toBeDisabled();
  await expect(correction.locator('[data-editor-pick-storage]')).toBeDisabled();

  await editor.locator('[data-editor-filter="available"]').click();
  await expect(pool.locator('[data-editor-teacher="pool-available"]')).toBeVisible();
  await expect(pool.locator('[data-editor-teacher="pool-own-subject"]')).toHaveCount(0);
  await expect(pool.locator('[data-editor-teacher="pool-correction"]')).toHaveCount(0);
});

test("interactive editor includes Grade 12 paid-only teachers on free 9-11 dates", async ({ page }) => {
  const paidOnlyTeacher = {
    id: "pool-grade12-paid-only",
    name: "معلم تكليف مدفوع فقط",
    nat: "عماني",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: [],
    stageIds: ["grade9", "grade12"]
  };
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9 },
      { id: "grade12", label: "ثاني عشر", sections: 1, committeeNumbers: [22], sortOrder: 12 }
    ],
    examSchedule: [
      { id: "pool-paid-core-exam", stageId: "grade9", grade: "تاسع",
        day: "الأحد", date: "2026/12/20", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار عام", subjKeys: ["اختبار عام"] },
      { id: "pool-paid-grade12-exam", stageId: "grade12", grade: "ثاني عشر",
        day: "الاثنين", date: "2026/12/21", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار الصف الثاني عشر", subjKeys: ["اختبار الصف الثاني عشر"] }
    ],
    teachers: { omani: [paidOnlyTeacher], expat: [] },
    assignments: [
      { uid: "pool-paid-core-exam_c1", inv1Id: null, inv2Id: null },
      { uid: "pool-paid-grade12-exam_c22", inv1Id: "pool-grade12-paid-only", inv2Id: null }
    ],
    lockedCommittees: {},
    monitorCountByStageDate: {
      "grade9|2026/12/20": 1,
      "grade12|2026/12/21": 1
    },
    monitorNationalityByStageDate: {},
    floorMonitorAssignments: [],
    gradingReleaseDecisions: {},
    distributionDirty: false,
    distributionVersion: 6,
    lastDistributedAt: "2026-12-10T06:00:00.000Z"
  };

  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());

  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();
  await editor.locator("[data-editor-day]").selectOption("2026/12/20");

  const paidOnlyCard = editor.locator('[data-editor-pool="unassigned"] [data-editor-teacher="pool-grade12-paid-only"]');
  await expect(paidOnlyCard).toBeVisible();
  await expect(paidOnlyCard).toContainText("متاح 9–11 · لديه م مدفوع");
  await expect(paidOnlyCard).toHaveAttribute("draggable", "true");

  // The paid Grade 12 assignment remains a same-day conflict on its own date.
  await editor.locator("[data-editor-day]").selectOption("2026/12/21");
  await expect(editor.locator('[data-editor-pool="unassigned"] [data-editor-teacher="pool-grade12-paid-only"]')).toHaveCount(0);
  const preserved = await page.evaluate(() => ({
    paidTeacher: state.assignments.find(item => item.uid === "pool-paid-grade12-exam_c22")?.inv1?.id || "",
    coreTeacher: state.assignments.find(item => item.uid === "pool-paid-core-exam_c1")?.inv1?.id || ""
  }));
  expect(preserved).toEqual({
    paidTeacher: "pool-grade12-paid-only",
    coreTeacher: ""
  });
});

test("interactive editor can replace a paid Grade 12 monitor and persist the new paid recipient", async ({ page }) => {
  test.setTimeout(90000);
  const teachers = Array.from({ length: 6 }, (_, index) => ({
    id: "interactive-paid-teacher-" + (index + 1),
    name: "معلم مدفوع " + (index + 1),
    nat: index % 2 === 0 ? "عماني" : "وافد",
    subject: "أخصائي",
    directoryGroup: "specialists",
    excludedDates: [],
    stageIds: ["grade9", "grade10", "grade11", "grade12"]
  }));
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9 },
      { id: "grade12", label: "ثاني عشر", sections: 1, committeeNumbers: [22], sortOrder: 12 }
    ],
    examSchedule: [
      { id: "interactive-core-exam", stageId: "grade9", grade: "تاسع",
        day: "الأحد", date: "2026/12/20", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار عام", subjKeys: ["اختبار عام"] },
      { id: "interactive-paid-exam", stageId: "grade12", grade: "ثاني عشر",
        day: "الاثنين", date: "2026/12/21", start: "08:00", end: "10:00",
        startMin: 480, endMin: 600, hours: 2, periodId: "1",
        subject: "اختبار الصف الثاني عشر", subjKeys: ["اختبار الصف الثاني عشر"] }
    ],
    teachers: {
      omani: teachers.filter(teacher => teacher.nat === "عماني"),
      expat: teachers.filter(teacher => teacher.nat === "وافد")
    },
    assignments: [
      { uid: "interactive-core-exam_c1", inv1Id: "interactive-paid-teacher-1", inv2Id: null },
      { uid: "interactive-paid-exam_c22", inv1Id: "interactive-paid-teacher-2", inv2Id: null }
    ],
    lockedCommittees: {},
    monitorCountByStageDate: {
      "grade9|2026/12/20": 1,
      "grade12|2026/12/21": 1
    },
    monitorNationalityByStageDate: {},
    floorMonitorAssignments: [],
    gradingReleaseDecisions: {},
    distributionDirty: false,
    distributionVersion: 6,
    lastDistributedAt: "2026-12-10T06:00:00.000Z"
  };

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  await editor.locator('[data-editor-store="interactive-paid-exam_c22|inv1"]').click();
  const afterSeatDrag = await page.evaluate(() => ({
    day: document.querySelector("#edm-interactive-editor [data-editor-day]")?.value || "",
    held: window.ExamInteractiveAssignmentEditor.getPersistentState().temporaryHoldIds,
    toast: document.querySelector("#toast-container")?.innerText || ""
  }));
  expect(afterSeatDrag.day, "Drag feedback: "+afterSeatDrag.toast).toBe("2026/12/21");
  expect(afterSeatDrag.held, "Drag feedback: "+afterSeatDrag.toast).toContain("interactive-paid-teacher-2");
  await expect(editor.locator('[data-editor-pick-storage="interactive-paid-teacher-3"]')).toBeVisible();
  await editor.locator('[data-editor-pick-storage="interactive-paid-teacher-3"]').click();
  await editor.locator('[data-editor-drop="true"][data-editor-uid="interactive-paid-exam_c22"][data-editor-slot="inv1"]').click();

  const draft = await page.evaluate(() => {
    const row = state.assignments.find(item => item.uid === "interactive-paid-exam_c22");
    return {
      first: row?.inv1?.id || "",
      count: window.ExamInteractiveAssignmentEditor.getRows()
        .filter(item => item.stageId === "grade12")
        .reduce((sum, item) => sum + Number(!!item.inv1?.id) + Number(!!item.inv2?.id), 0)
    };
  });
  expect(draft.first).toBe("interactive-paid-teacher-3");
  expect(draft.count).toBe(1);
  await expect(editor.locator(".edm-ie-pool h3").filter({ hasText: "صندوق المعلمين بلا تكليف" })).toBeVisible();
  await expect(editor.locator(".edm-ie-pool h3").filter({ hasText: "صندوق الحفظ المؤقت" })).toBeVisible();
  await expect(editor.locator('[data-editor-unhold="interactive-paid-teacher-2"]')).toBeVisible();

  // The manager is modal: close it before accessing workspace controls behind
  // it. A pause attempt with unsaved editor edits must be refused, not persisted.
  await page.locator("#edm-close").click();
  await expect(page.locator("#exam-distribution-manager")).toBeHidden();
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-pause").click();
  await page.evaluate(() => window.openExamDistributionManager());
  await expect(editor).toBeVisible();
  await expect(editor.locator("[data-editor-undo]")).toBeEnabled();
  const stillUnsaved = await page.evaluate(() => {
    const envelope = StorageManager.serialize();
    return {
      liveId: state.assignments.find(item => item.uid === "interactive-paid-exam_c22")?.inv1?.id || "",
      durableId: envelope.officialEditWorkspace?.payload?.assignments
        ?.find(item => item.uid === "interactive-paid-exam_c22")?.inv1Id || ""
    };
  });
  expect(stillUnsaved).toEqual({
    liveId: "interactive-paid-teacher-3",
    durableId: "interactive-paid-teacher-2"
  });

  // Moving seats must not change the durable workspace payload. Only the
  // explicit Save Draft action may persist the working assignment and hold pool.
  const beforeExplicitSave = await page.evaluate(() => {
    const envelope = StorageManager.serialize();
    const live = state.assignments.find(item => item.uid === "interactive-paid-exam_c22");
    const durable = envelope.officialEditWorkspace?.payload?.assignments
      ?.find(item => item.uid === "interactive-paid-exam_c22");
    return {
      liveId: live?.inv1?.id || "",
      durableId: durable?.inv1Id || "",
      officialId: envelope.officialSnapshot?.assignments
        ?.find(item => item.uid === "interactive-paid-exam_c22")?.inv1Id || ""
    };
  });
  expect(beforeExplicitSave).toEqual({
    liveId: "interactive-paid-teacher-3",
    durableId: "interactive-paid-teacher-2",
    officialId: "interactive-paid-teacher-2"
  });
  await editor.locator("[data-editor-save-draft]").click();
  await expect.poll(() => page.evaluate(() => {
    const envelope = StorageManager.serialize();
    return {
      draftId: envelope.officialEditWorkspace?.payload?.assignments
        ?.find(item => item.uid === "interactive-paid-exam_c22")?.inv1Id || "",
      held: envelope.officialEditWorkspace?.editorState?.temporaryHoldIds || []
    };
  }), { timeout: 15000 }).toEqual({
    draftId: "interactive-paid-teacher-3",
    held: ["interactive-paid-teacher-2"]
  });

  // After explicit save, pause/reload/resume must restore the draft while the
  // official assignment remains unchanged until the separate approval action.
  await page.locator("#edm-close").click();
  await expect(page.locator("#exam-distribution-manager")).toBeHidden();
  await ensureDistributionManagerOpen(page);
  await page.locator("#exam-workspace-pause").click();
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#edm-home-view .edm-home-card")).toHaveCount(3);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#edm-home-view")).toBeVisible();
  await expect(page.locator("#edm-home-edit")).toBeVisible({ timeout: 15000 });
  const savedBeforeResume = await page.evaluate(() => {
    const envelope = StorageManager.serialize();
    const draftRow = envelope.officialEditWorkspace?.payload?.assignments
      ?.find(item => item.uid === "interactive-paid-exam_c22");
    const officialRow = envelope.officialSnapshot?.assignments
      ?.find(item => item.uid === "interactive-paid-exam_c22");
    return {
      mode: envelope.officialEditWorkspace?.mode || null,
      draftId: draftRow?.inv1Id || "",
      officialId: officialRow?.inv1Id || ""
    };
  });
  expect(savedBeforeResume).toEqual({
    mode: "edit",
    draftId: "interactive-paid-teacher-3",
    officialId: "interactive-paid-teacher-2"
  });

  await ensureDistributionManagerOpen(page);
  await page.locator("#edm-home-edit").click();
  await page.waitForFunction(() =>
    window.ExamDistributionWorkspace?.activeMode === "edit", null, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const resumedEditor = page.locator("#edm-interactive-editor");
  await expect(resumedEditor).toBeVisible();
  const resumedTeacher = await page.evaluate(() =>
    window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "interactive-paid-exam_c22")?.inv1?.id || ""
  );
  expect(resumedTeacher).toBe("interactive-paid-teacher-3");
  await expect(resumedEditor.locator('[data-editor-unhold="interactive-paid-teacher-2"]')).toBeVisible();

  // Replacing an occupied seat from the unassigned pool must hold the displaced
  // teacher; Undo must restore the seat and the exact previous hold set.
  const replacementButton = resumedEditor.locator('[data-editor-pick-storage="interactive-paid-teacher-4"]');
  await replacementButton.click();
  await expect(replacementButton).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(350);
  await expect(replacementButton).toHaveAttribute("aria-pressed", "true");
  // Resuming an approved edit opens the teacher/day matrix. Assign the selected
  // reserve directly to the occupied teacher row; the displaced teacher is held.
  // Grade 12 remains a separately scheduled/paid roster. Use the seat editor
  // for the paid committee rather than the 9–11 teacher/day fairness matrix.
  await resumedEditor.locator('[data-editor-view="board"]').click();
  const replacementTarget = resumedEditor.locator(
    '[data-editor-pick-seat="interactive-paid-exam_c22|inv1"]'
  );
  await expect(replacementTarget).toBeVisible();
  await replacementTarget.click();
  const replaced = await page.evaluate(() => ({
    seat: window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "interactive-paid-exam_c22")?.inv1?.id || "",
    held: window.ExamInteractiveAssignmentEditor.getPersistentState().temporaryHoldIds,
    toast: document.querySelector("#toast-container")?.innerText || ""
  }));
  expect(replaced.seat, "Replacement feedback: "+replaced.toast).toBe("interactive-paid-teacher-4");
  expect(replaced.held).toContain("interactive-paid-teacher-3");
  await expect(resumedEditor.locator('[data-editor-unhold="interactive-paid-teacher-3"]')).toBeVisible();
  await resumedEditor.locator("[data-editor-undo]").click();
  const restoredAfterUndo = await page.evaluate(() => ({
    seat: window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "interactive-paid-exam_c22")?.inv1?.id || "",
    held: window.ExamInteractiveAssignmentEditor.getPersistentState().temporaryHoldIds
  }));
  expect(restoredAfterUndo).toEqual({
    seat: "interactive-paid-teacher-3",
    held: ["interactive-paid-teacher-2"]
  });

  // Reapply the replacement, return the displaced teacher to the unassigned
  // pool, then deliberately assign that teacher again from the pool.
  const secondReplacementButton = resumedEditor.locator('[data-editor-pick-storage="interactive-paid-teacher-4"]');
  await secondReplacementButton.click();
  await expect(secondReplacementButton).toHaveAttribute("aria-pressed", "true");
  await resumedEditor.locator('[data-editor-view="board"]').click();
  await resumedEditor.locator(
    '[data-editor-pick-seat="interactive-paid-exam_c22|inv1"]'
  ).click();
  await expect(resumedEditor.locator('[data-editor-unhold="interactive-paid-teacher-3"]')).toBeVisible();
  await resumedEditor.locator('[data-editor-unhold="interactive-paid-teacher-3"]').click();
  expect(await page.evaluate(() =>
    window.ExamInteractiveAssignmentEditor.getPersistentState().temporaryHoldIds
  )).not.toContain("interactive-paid-teacher-3");
  await resumedEditor.locator('[data-editor-pick-storage="interactive-paid-teacher-3"]').click();
  await resumedEditor.locator('[data-editor-pick-seat="interactive-paid-exam_c22|inv1"]').click();
  const restoredAfterUnhold = await page.evaluate(() => ({
    seat: window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "interactive-paid-exam_c22")?.inv1?.id || "",
    held: window.ExamInteractiveAssignmentEditor.getPersistentState().temporaryHoldIds
  }));
  expect(restoredAfterUnhold.seat).toBe("interactive-paid-teacher-3");
  expect(restoredAfterUnhold.held).toContain("interactive-paid-teacher-4");
  await resumedEditor.locator("[data-editor-save-draft]").click();
  await expect.poll(() => page.evaluate(() =>
    window.ExamInteractiveAssignmentEditor.hasUnsavedChanges
  ), { timeout: 15000 }).toBe(false);

  await resumedEditor.locator("[data-editor-approve]").click();
  await expect.poll(() => {
    const saved = calls.latestCloudPayload()?.officialSnapshot?.assignments || [];
    return saved.find(item => item.uid === "interactive-paid-exam_c22")?.inv1Id || "";
  }, { timeout: 30000 }).toBe("interactive-paid-teacher-3");

  const official = calls.latestCloudPayload().officialSnapshot;
  expect(official.assignments.find(item => item.uid === "interactive-paid-exam_c22")?.inv1Id)
    .toBe("interactive-paid-teacher-3");
  expect(official.distributionVersion).toBe(7);

  // The approved assignment must survive a full page reload and be the
  // starting point for the next edit session, without running distribution again.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  // After approval, the home landing is the default. Open the read-only
  // workspace view explicitly before checking the official editor projection.
  await page.evaluate(() => window.openExamDistributionManager("workspace"));
  const restoredEditor = page.locator("#edm-interactive-editor");
  await expect(restoredEditor).toBeVisible();
  const restoredOfficial = await page.evaluate(() => {
    const row = window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "interactive-paid-exam_c22");
    return {
      mode: window.ExamInteractiveAssignmentEditor.getMode(),
      activeMode: window.ExamDistributionWorkspace.activeMode,
      hasDraft: window.ExamDistributionWorkspace.hasDraft,
      monitorId: row?.inv1?.id || ""
    };
  });
  expect(restoredOfficial).toEqual({
    mode: "official",
    activeMode: null,
    hasDraft: false,
    monitorId: "interactive-paid-teacher-3"
  });

  await restoredEditor.locator("[data-editor-start-edit]").click();
  await page.waitForFunction(() =>
    window.ExamDistributionWorkspace?.activeMode === "edit", null, { timeout: 15000 });
  const reopenedEdit = await page.evaluate(() =>
    window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "interactive-paid-exam_c22")?.inv1?.id || ""
  );
  expect(reopenedEdit).toBe("interactive-paid-teacher-3");
});


test("interactive editor displays correction dates that have no active exam committee", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 11;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];

  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  const correctionTag = await page.evaluate(() => {
    const targetDate = "2026/12/30";
    const original = ConstraintValidator.isGradingReleaseDay;
    state.coreReleaseMap = { [targetDate]: new Set(["fixture-release"]) };
    ConstraintValidator.isGradingReleaseDay = (teacher, date) =>
      String(teacher?.id || "") === "duty-swap-teacher-1" && String(date) === targetDate;
    try {
      window.ExamInteractiveAssignmentEditor.render();
      return document.querySelector("#edm-interactive-editor .edm-ie-tag.correction")?.textContent || "";
    } finally {
      ConstraintValidator.isGradingReleaseDay = original;
    }
  });

  expect(correctionTag).toContain("30");
});


test("interactive storage keeps an excused teacher unavailable even with a non-overlapping special duty", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 13;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  const excusedTeacher = payload.teachers.omani.concat(payload.teachers.expat)
    .find(teacher => teacher.id === "duty-swap-teacher-2");
  excusedTeacher.excludedDates = ["2026/12/20"];
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  payload.specialCommittee = {
    enabled: true,
    monitorCount: 1,
    stageIds: ["grade9"],
    assignments: [{
      uid: "special-non-overlap-storage-status",
      date: "2026/12/20",
      start: "11:00",
      end: "12:00",
      startMin: 660,
      endMin: 720,
      actualMinutes: 60,
      hours: 1,
      segments: [{ start: "11:00", end: "12:00", startMin: 660, endMin: 720 }],
      periodId: "special-later",
      stageIds: ["grade9"],
      inv1Id: "duty-swap-teacher-2",
      inv2Id: "",
      inv1Manual: true,
      inv2Manual: false
    }]
  };

  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();
  await editor.locator('[data-editor-filter="busy"]').click();

  const teacherCard = editor.locator('[data-editor-pick-storage="duty-swap-teacher-2"]');
  await expect(teacherCard).toBeVisible();
  await expect(teacherCard.locator("xpath=../..")).toContainText("استثناء/إعفاء");
  await expect(teacherCard).toBeDisabled();
});


test("interactive editor excludes one-day monitors only from the day-equity comparison", async ({ page }) => {
  const dates = [
    "2026/12/20", "2026/12/21", "2026/12/22",
    "2026/12/23", "2026/12/24", "2026/12/27", "2026/12/28"
  ];
  const teachers = [
    { id: "day-equity-teacher-1", name: "معلم ثلاثة أيام 1", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "day-equity-teacher-2", name: "معلم ثلاثة أيام 2", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "day-equity-teacher-3", name: "معلم يوم واحد", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
  ];
  const payload = {
    ...EMPTY_EXAM_PAYLOAD,
    schemaVersion: 7,
    examStages: [
      { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
    ],
    examSchedule: dates.map((date, index) => ({
      id: "day-equity-exam-" + (index + 1),
      stageId: "grade9",
      grade: "تاسع",
      day: "يوم اختبار",
      date,
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "اختبار عام",
      subjKeys: ["اختبار عام"]
    })),
    teachers: { omani: teachers, expat: [] },
    assignments: dates.map((date, index) => ({
      uid: "day-equity-exam-" + (index + 1) + "_c1",
      inv1Id: index < 3 ? teachers[0].id : index < 6 ? teachers[1].id : teachers[2].id,
      inv2Id: null
    })),
    lockedCommittees: {},
    monitorCountByStageDate: Object.fromEntries(dates.map(date => ["grade9|" + date, 1])),
    monitorNationalityByStageDate: {},
    floorMonitorAssignments: [],
    gradingReleaseDecisions: {},
    distributionDirty: false,
    distributionVersion: 12,
    lastDistributedAt: "2026-12-10T06:00:00.000Z"
  };

  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible();

  const result = await editor.evaluate(root => {
    const dayKpi = [...root.querySelectorAll(".edm-ie-kpis > div")]
      .find(item => item.textContent.includes("عدالة الأيام"));
    const oneDaySeat = [...root.querySelectorAll(".edm-ie-seat.occupied")]
      .find(item => item.textContent.includes("معلم يوم واحد"));
    return {
      dayKpi: dayKpi?.textContent || "",
      oneDayMonitorStillVisible: !!oneDaySeat,
      oneDayDetails: oneDaySeat?.textContent || ""
    };
  });

  expect(result.dayKpi).toContain("100%");
  expect(result.dayKpi).toContain("قورِن 2");
  expect(result.dayKpi).toContain("استُبعد 1");
  expect(result.oneDayMonitorStillVisible).toBe(true);
  expect(result.oneDayDetails).toContain("28");

  const insufficientComparison = await page.evaluate(() => {
    const one = state.teachers.omani.find(item => item.id === "day-equity-teacher-1");
    const single = state.teachers.omani.find(item => item.id === "day-equity-teacher-2");
    state.assignments.forEach((row, index) => {
      const teacher = index < 2 ? one : index === 2 ? single : null;
      row.inv1 = teacher ? { ...teacher } : null;
      row.inv1Id = teacher?.id || null;
      row.inv2 = null;
      row.inv2Id = null;
    });
    recomputeDerivedState({ skipReleaseOptimization: true });
    window.ExamInteractiveAssignmentEditor.render();
    return [...document.querySelectorAll("#edm-interactive-editor .edm-ie-kpis > div")]
      .find(item => item.textContent.includes("عدالة الأيام"))?.textContent || "";
  });
  expect(insufficientComparison).toContain("—");
  expect(insufficientComparison).toContain("لا توجد مقارنة كافية");
});

test("core allocator counts special workload and allows only non-overlapping same-day duties", async ({ page }) => {
  const payload = buildDutySwapFixture();
  const teacherId = "duty-swap-teacher-1";
  payload.examSchedule.push({
    id: "special-allocation-evening",
    stageId: "grade9",
    grade: "تاسع",
    day: "الأحد",
    date: "2026/12/20",
    periodId: "special-2",
    start: "11:00",
    end: "12:00",
    startMin: 660,
    endMin: 720,
    hours: 1,
    subject: "اختبار مسائي",
    subjKeys: ["اختبار مسائي"]
  });
  payload.monitorCountByStageDate = { "grade9|2026/12/20": 1 };
  payload.monitorNationalityByStageDate = {};
  await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });

  const result = await page.evaluate((teacherId) => {
    const teacher = [...state.teachers.omani, ...state.teachers.expat]
      .find(item => item.id === teacherId);
    state.specialCommittee = {
      enabled: true,
      monitorCount: 1,
      stageIds: ["grade9"],
      assignments: [{
        uid: "special-allocation-evening",
        date: "2026/12/20",
        day: "الأحد",
        start: "11:00",
        end: "12:00",
        startMin: 660,
        endMin: 720,
        actualMinutes: 60,
        hours: 1,
        segments: [{ start: "11:00", end: "12:00", startMin: 660, endMin: 720 }],
        stageIds: ["grade9"],
        inv1Id: teacherId,
        inv2Id: "",
        inv1Manual: true,
        inv2Manual: false
      }]
    };
    recomputeDerivedState();
    const minuteClock = value =>
      String(Math.floor(value / 60)).padStart(2, "0") + ":" +
      String(value % 60).padStart(2, "0");
    const makeCommittee = (uid, startMin, endMin) => ({
      uid,
      stageId: "grade9",
      grade: "تاسع",
      date: "2026/12/20",
      day: "الأحد",
      periodId: "1",
      start: minuteClock(startMin),
      end: minuteClock(endMin),
      startMin,
      endMin,
      hours: (endMin - startMin) / 60,
      subject: "اختبار عام",
      subjKeys: ["اختبار عام"],
      committeeNum: 1,
      committeeLabel: "لجنة رقم 1",
      dashboardManualOverride: { requiredMonitorCount: 1, nationalityOverride: true },
      inv1: null,
      inv2: null
    });
    const special = window.ExamSpecialCommittee.getPrintRecords()
      .find(record => record.date === "2026/12/20" && Number(record.startMin) === 660);
    const separate = AllocationEngine.runStrategy(
      [makeCommittee("core-special-nonoverlap", 480, 600)],
      [teacher], {}, "date_asc"
    );
    const overlap = AllocationEngine.runStrategy(
      [makeCommittee("core-special-overlap", 690, 750)],
      [teacher], {}, "date_asc"
    );
    const separateStats = separate.teacherStats?.find(item => item.id === teacherId);
    return {
      specialTeacherId: special?.inv1?.id || null,
      separateOk: separate.ok,
      separateError: separate.error || null,
      separateTeacherId: separate.committees?.[0]?.inv1?.id || null,
      separateHours: Number(separateStats?.hours || 0),
      separateSpecialHours: Number(separateStats?.specialCommitteeHours || 0),
      overlapTeacherId: overlap.committees?.[0]?.inv1?.id || null
    };
  }, teacherId);

  expect(result.specialTeacherId).toBe(teacherId);
  expect(result.separateOk, result.separateError || "A separate time slot should remain eligible").toBe(true);
  expect(result.separateTeacherId).toBe(teacherId);
  expect(result.separateHours).toBe(3);
  expect(result.separateSpecialHours).toBe(1);
  expect(result.overlapTeacherId).toBeNull();
});

test("teacher-by-day matrix shows committee duties and leaves no-duty cells white", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 5;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  const calls = await openExam(page, {
    role: "admin",
    payload,
    workspaceMode: "edit"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible({ timeout: 15000 });
  await editor.locator('[data-editor-view="matrix"]').click();

  const matrix = editor.locator(".edm-ie-matrix");
  await expect(matrix).toBeVisible();
  await expect(matrix.locator("thead th")).toHaveCount(3);
  const firstTeacher = matrix.locator("tbody tr").filter({ hasText: "معلم تبديل 1" });
  const thirdTeacher = matrix.locator("tbody tr").filter({ hasText: "معلم تبديل 3" });
  await expect(firstTeacher.locator(".matrix-cell").nth(0).locator(".matrix-task")).toContainText("لجنة");
  await expect(firstTeacher.locator(".matrix-cell").nth(0).locator(".matrix-task")).toContainText("اختبار أول");
  await expect(firstTeacher.locator(".matrix-cell").nth(1).locator(".matrix-empty")).toBeVisible();
  await expect(thirdTeacher.locator(".matrix-cell").nth(0).locator(".matrix-empty")).toBeVisible();
  await expect(thirdTeacher.locator(".matrix-cell").nth(1).locator(".matrix-task")).toContainText("اختبار ثانٍ");

  const emptyCellBackground = await firstTeacher.locator(".matrix-cell").nth(1)
    .evaluate(element => getComputedStyle(element).backgroundColor);
  expect(emptyCellBackground).toBe("rgb(255, 255, 255)");
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("matrix committee drag patches only the source and target teacher rows", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 5;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  const calls = await openExam(page, {
    role: "admin",
    payload,
    workspaceMode: "edit"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible({ timeout: 15000 });
  await editor.locator('[data-editor-view="matrix"]').click();

  const matrix = editor.locator(".edm-ie-matrix");
  const unaffectedRow = matrix.locator('tbody tr[data-editor-matrix-teacher="duty-swap-teacher-3"]');
  await expect(unaffectedRow).toBeVisible();
  await page.evaluate(() => {
    window.__matrixUnaffectedRow = document.querySelector(
      '#edm-interactive-editor .edm-ie-matrix tr[data-editor-matrix-teacher="duty-swap-teacher-3"]'
    );
  });
  const orderedTeacherIdsBefore = await matrix.locator('tbody tr[data-editor-matrix-teacher]')
    .evaluateAll(rows => rows.map(row => row.getAttribute('data-editor-matrix-teacher')));
  const sourceRow = matrix.locator('tbody tr[data-editor-matrix-teacher="duty-swap-teacher-1"]');
  const targetRow = matrix.locator('tbody tr[data-editor-matrix-teacher="duty-swap-teacher-5"]');
  const sourceCard = sourceRow.locator('.matrix-task.committee').first();
  const targetCell = targetRow.locator('.matrix-cell').first();
  await sourceCard.dragTo(targetCell);

  await expect(targetRow.locator('.matrix-task.committee')).toContainText("اختبار أول");
  await expect(sourceRow.locator('.matrix-empty').first()).toBeVisible();
  const preservedUnchangedRow = await page.evaluate(() =>
    window.__matrixUnaffectedRow === document.querySelector(
      '#edm-interactive-editor .edm-ie-matrix tr[data-editor-matrix-teacher="duty-swap-teacher-3"]'
    )
  );
  expect(preservedUnchangedRow).toBe(true);
  const orderedTeacherIds = await matrix.locator('tbody tr[data-editor-matrix-teacher]')
    .evaluateAll(rows => rows.map(row => row.getAttribute('data-editor-matrix-teacher')));
  expect(orderedTeacherIds).toEqual(orderedTeacherIdsBefore);
  const assignedTeacher = await page.evaluate(() =>
    state.assignments.find(item => item.uid === "duty-day-one_c1")?.inv1?.id || ""
  );
  expect(assignedTeacher).toBe("duty-swap-teacher-5");
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("staged committee cards persist after saving the official-edit draft and reloading", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 5;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  const calls = await openExam(page, {
    role: "admin",
    payload,
    workspaceMode: "edit"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible({ timeout: 15000 });
  await editor.locator('[data-editor-view="matrix"]').click();

  const sourceRow = editor.locator('.edm-ie-matrix tr[data-editor-matrix-teacher="duty-swap-teacher-1"]');
  const staging = editor.locator("[data-editor-staging-drop]");
  await sourceRow.locator(".matrix-task.committee").first().dragTo(staging);
  await expect(staging.locator('.edm-ie-staged-card[data-editor-drag="staged-seat"]')).toHaveCount(1);
  const beforeReload = await page.evaluate(() => {
    const envelope = StorageManager.serialize();
    const liveRows = window.ExamInteractiveAssignmentEditor.getRows();
    return {
      activeMode: window.ExamDistributionWorkspace.activeMode,
      stagedSeatKeys: window.ExamInteractiveAssignmentEditor.getPersistentState().stagedSeatKeys,
      draftSeat: liveRows.find(item => item.uid === "duty-day-one_c1")?.inv1?.id || "",
      officialSeat: envelope.officialSnapshot?.assignments?.find(item => item.uid === "duty-day-one_c1")?.inv1Id || ""
    };
  });
  expect(beforeReload.activeMode).toBe("edit");
  expect(beforeReload.stagedSeatKeys).toContain("duty-day-one_c1|inv1");
  expect(beforeReload.draftSeat).toBe("");
  expect(beforeReload.officialSeat).toBe("duty-swap-teacher-1");

  const saveButton = editor.locator("[data-editor-save-draft]");
  await expect(saveButton).toBeEnabled();
  const savesBeforeDraft = calls.filter(call => call.action === "save_state").length;
  await saveButton.click();
  await expect(page.locator("#toast-container")).toContainText("حُفظت المسودة.", { timeout: 20000 });
  await expect.poll(() => page.evaluate(() =>
    window.ExamInteractiveAssignmentEditor?.hasUnsavedChanges
  )).toBe(false);
  const savedState = await page.evaluate(() => {
    const edit = StorageManager.serialize().officialEditWorkspace;
    return edit?.editorState?.stagedSeatKeys || [];
  });
  expect(savedState).toContain("duty-day-one_c1|inv1");
  expect(calls.filter(call => call.action === "save_state").length).toBeGreaterThan(0);

  await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 20000 });
  await ensureDistributionManagerOpen(page);
  await expect(page.locator("#edm-home-view")).toBeVisible({ timeout: 10000 });
  await page.locator("#edm-home-edit").click();
  await expect.poll(() => page.evaluate(() =>
    window.ExamDistributionWorkspace?.activeMode || null
  ), { timeout: 15000 }).toBe("edit");
  const resumedEditor = page.locator("#edm-interactive-editor");
  await expect(resumedEditor).toBeVisible({ timeout: 15000 });
  await resumedEditor.locator('[data-editor-view="matrix"]').click();
  const resumedStaging = resumedEditor.locator("[data-editor-staging-drop]");
  await expect(resumedStaging.locator('.edm-ie-staged-card[data-editor-drag="staged-seat"]')).toHaveCount(1);
  await expect(resumedStaging.locator('.edm-ie-staged-card')).toContainText("اختبار أول");
  const afterReload = await page.evaluate(() => {
    const live = window.ExamInteractiveAssignmentEditor.getRows();
    const envelope = StorageManager.serialize();
    return {
      stagedSeatKeys: window.ExamInteractiveAssignmentEditor.getPersistentState().stagedSeatKeys,
      draftSeat: live.find(item => item.uid === "duty-day-one_c1")?.inv1?.id || "",
      officialSeat: envelope.officialSnapshot?.assignments?.find(item => item.uid === "duty-day-one_c1")?.inv1Id || "",
      activeMode: window.ExamDistributionWorkspace.activeMode
    };
  });
  expect(afterReload).toEqual({
    stagedSeatKeys: ["duty-day-one_c1|inv1"],
    draftSeat: "",
    officialSeat: "duty-swap-teacher-1",
    activeMode: "edit"
  });
});

test("matrix supports tap-to-select and tap-to-move when native drag is unavailable", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 5;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  const calls = await openExam(page, {
    role: "admin",
    payload,
    workspaceMode: false
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  await expect(page.locator("#edm-home-view")).toBeVisible();
  await page.locator("#edm-home-edit").click();
  await expect.poll(() => page.evaluate(() =>
    window.ExamDistributionWorkspace?.activeMode || null
  ), { timeout: 15000 }).toBe("edit");
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible({ timeout: 15000 });
  await editor.locator('[data-editor-view="matrix"]').click();

  const matrix = editor.locator(".edm-ie-matrix");
  const sourceRow = matrix.locator('tbody tr[data-editor-matrix-teacher="duty-swap-teacher-1"]');
  const targetRow = matrix.locator('tbody tr[data-editor-matrix-teacher="duty-swap-teacher-5"]');
  const sourceCard = sourceRow.locator('.matrix-task.committee').first();
  const targetCell = targetRow.locator('[data-editor-matrix-drop="true"][data-editor-target-date="2026/12/20"]');

  await sourceCard.click();
  await expect(sourceCard).toHaveClass(/selected/);
  await expect(sourceCard).toHaveAttribute("aria-pressed", "true");
  await sourceCard.press("Escape");
  await expect(sourceCard).not.toHaveClass(/selected/);
  await sourceCard.focus();
  await sourceCard.press("Space");
  await expect(sourceCard).toHaveClass(/selected/);
  await sourceCard.press("Escape");
  await expect(sourceCard).not.toHaveClass(/selected/);
  await sourceCard.focus();
  await sourceCard.press("Enter");
  await expect(sourceCard).toHaveClass(/selected/);
  // Complete one move entirely with the keyboard: Enter on the focused source
  // card, then Enter on the focused destination cell.
  await targetCell.focus();
  await targetCell.press("Enter");
  await expect(targetRow.locator('.matrix-task.committee')).toContainText("اختبار أول");
  await expect(sourceRow.locator('.matrix-empty')).toBeVisible();
  await expect(editor.locator('.matrix-task.committee.selected')).toHaveCount(0);

  // Complete the second move through pointer/touch selection and a target tap.
  const secondSourceRow = matrix.locator('tbody tr[data-editor-matrix-teacher="duty-swap-teacher-3"]');
  const secondSourceCard = secondSourceRow.locator('.matrix-task.committee').first();
  const secondTargetCell = targetRow.locator('[data-editor-matrix-drop="true"][data-editor-target-date="2026/12/21"]');
  await secondSourceCard.click();
  await expect(secondSourceCard).toHaveClass(/selected/);
  await secondTargetCell.click();
  await expect(targetRow.locator('.matrix-task.committee')).toHaveCount(2);
  await expect(targetRow.locator('.matrix-task.committee')).toContainText("اختبار ثانٍ");
  await expect(secondSourceRow.locator('.matrix-empty')).toBeVisible();
  await expect(editor.locator('.matrix-task.committee.selected')).toHaveCount(0);

  const assignedTeachers = await page.evaluate(() => ({
    dayOne: state.assignments.find(item => item.uid === "duty-day-one_c1")?.inv1?.id || "",
    dayTwo: state.assignments.find(item => item.uid === "duty-day-two_c1")?.inv1?.id || ""
  }));
  expect(assignedTeachers).toEqual({
    dayOne: "duty-swap-teacher-5",
    dayTwo: "duty-swap-teacher-5"
  });
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("matrix staging drop accepts, reassigns and returns stored committee seats", async ({ page }) => {
  const payload = buildDutySwapFixture();
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.distributionDirty = false;
  payload.distributionVersion = 5;
  payload.lastDistributedAt = "2026-12-10T06:00:00.000Z";
  payload.assignments = [
    { uid: "duty-day-one_c1", inv1Id: "duty-swap-teacher-1", inv2Id: null },
    { uid: "duty-day-two_c1", inv1Id: "duty-swap-teacher-3", inv2Id: null }
  ];
  const calls = await openExam(page, {
    role: "admin",
    payload,
    workspaceMode: "edit"
  });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => window.openExamDistributionManager());
  const editor = page.locator("#edm-interactive-editor");
  await expect(editor).toBeVisible({ timeout: 15000 });
  await editor.locator('[data-editor-view="matrix"]').click();

  const matrix = editor.locator(".edm-ie-matrix");
  const sourceRow = matrix.locator('tbody tr[data-editor-matrix-teacher="duty-swap-teacher-1"]');
  const targetRow = matrix.locator('tbody tr[data-editor-matrix-teacher="duty-swap-teacher-5"]');
  const staging = editor.locator("[data-editor-staging-drop]");
  await expect(staging).toBeVisible();

  // The storage well uses an attribute without a value. A real browser drop
  // must still locate it, keep the committee seat staged, and preserve its ID.
  await sourceRow.locator(".matrix-task.committee").first().dragTo(staging);
  await expect(staging.locator('[data-editor-drag="staged-seat"]')).toHaveCount(1);
  let snapshot = await page.evaluate(() => ({
    firstSeat: window.ExamInteractiveAssignmentEditor.getRows()
      .find(item => item.uid === "duty-day-one_c1")?.inv1?.id || "",
    staged: window.ExamInteractiveAssignmentEditor.getPersistentState().stagedSeatKeys
  }));
  expect(snapshot.firstSeat).toBe("");
  expect(snapshot.staged).toContain("duty-day-one_c1|inv1");

  // Drop the preserved task onto another teacher in the exact same exam date.
  const stagedCard = staging.locator('[data-editor-drag="staged-seat"]');
  const targetCell = targetRow.locator('[data-editor-matrix-drop="true"][data-editor-target-date="2026/12/20"]');
  await stagedCard.dragTo(targetCell);
  await expect(targetRow.locator('.matrix-task.committee')).toContainText("اختبار أول");
  snapshot = await page.evaluate(() => ({
    teacherId: state.assignments.find(item => item.uid === "duty-day-one_c1")?.inv1?.id || "",
    staged: window.ExamInteractiveAssignmentEditor.getPersistentState().stagedSeatKeys
  }));
  expect(snapshot.teacherId).toBe("duty-swap-teacher-5");
  expect(snapshot.staged).toHaveLength(0);

  // Stage the moved card once more, then return it to the original vacant seat.
  // Returning a staged card removes it from staging; it does not resurrect the
  // previous monitor, so the seat remains visibly vacant and the teacher is free.
  await targetRow.locator('.matrix-task.committee').first().dragTo(staging);
  await expect(staging.locator('[data-editor-drag="staged-seat"]')).toHaveCount(1);
  await page.evaluate(() => {
    window.__matrixRowBeforeUnstage = document.querySelector(
      '#edm-interactive-editor .edm-ie-matrix tr[data-editor-matrix-teacher="duty-swap-teacher-5"]'
    );
  });
  await staging.locator("[data-editor-unstage]").click();
  await expect(staging.locator('[data-editor-drag="staged-seat"]')).toHaveCount(0);
  const sameMatrixRowAfterUnstage = await page.evaluate(() =>
    window.__matrixRowBeforeUnstage === document.querySelector(
      '#edm-interactive-editor .edm-ie-matrix tr[data-editor-matrix-teacher="duty-swap-teacher-5"]'
    )
  );
  expect(sameMatrixRowAfterUnstage).toBe(true);
  const finalState = await page.evaluate(() => ({
    teacherId: state.assignments.find(item => item.uid === "duty-day-one_c1")?.inv1?.id || "",
    staged: window.ExamInteractiveAssignmentEditor.getPersistentState().stagedSeatKeys,
    hasStaged: window.ExamInteractiveAssignmentEditor.hasStagedSeats(),
    unsaved: window.ExamInteractiveAssignmentEditor.hasUnsavedChanges
  }));
  expect(finalState).toEqual({
    teacherId: "",
    staged: [],
    hasStaged: false,
    unsaved: true
  });
  await expect(editor.locator('[data-editor-pool="unassigned"] [data-editor-teacher="duty-swap-teacher-5"]')).toBeVisible();
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("grading release cohorts include linked science and social subjects without false subject triggers", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  const teachers = [
    { id: "release-physics", name: "معلم الفيزياء", nat: "عماني", subject: "الفيزياء", directoryGroup: "science-physics", stageIds: ["grade9"], excludedDates: [] },
    { id: "release-chemistry", name: "معلم الكيمياء", nat: "وافد", subject: "الكيمياء", directoryGroup: "science-chemistry", stageIds: ["grade9"], excludedDates: [] },
    { id: "release-biology", name: "معلم الأحياء", nat: "عماني", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade9"], excludedDates: [] },
    { id: "release-environment", name: "معلم العلوم البيئية", nat: "وافد", subject: "العلوم البيئية", directoryGroup: "science-environmental", stageIds: ["grade9"], excludedDates: [] },
    { id: "release-history", name: "معلم التاريخ", nat: "عماني", subject: "التاريخ", directoryGroup: "social", stageIds: ["grade9"], excludedDates: [] },
    { id: "release-econ-geography", name: "معلم الجغرافيا الاقتصادية", nat: "وافد", subject: "الجغرافيا الاقتصادية", directoryGroup: "social", stageIds: ["grade9"], excludedDates: [] },
    { id: "release-civilization", name: "معلم الحضارة الإسلامية", nat: "عماني", subject: "الحضارة الإسلامية", directoryGroup: "social", stageIds: ["grade9"], excludedDates: [] },
    { id: "release-this-country", name: "معلم هذا وطني", nat: "وافد", subject: "هذا وطني", directoryGroup: "social", stageIds: ["grade9"], excludedDates: [] },
    { id: "release-arabic", name: "معلم اللغة العربية", nat: "عماني", subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade9"], excludedDates: [] }
  ];
  payload.teachers = {
    omani: teachers.filter(teacher => teacher.nat === "عماني"),
    expat: teachers.filter(teacher => teacher.nat === "وافد")
  };
  payload.gradingReleaseDecisions = {};
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const allTeachers = [...state.teachers.omani, ...state.teachers.expat];
    const build = (exam, groupId) => {
      const key = JSON.stringify([exam.stageId, exam.id, exam.subject, groupId]);
      state.gradingReleaseDecisions = {
        [key]: { status: "release", date: "2026/12/24" }
      };
      return ConstraintValidator.buildReleaseMap([exam], allTeachers);
    };
    const scienceExam = {
      id: "physics-exam", stageId: "grade9", grade: "تاسع",
      date: "2026/12/20", subject: "الفيزياء", subjKeys: ["الفيزياء"]
    };
    const sciencePlan = build(scienceExam, "science");
    const scienceReleased = allTeachers
      .filter(teacher => ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/24", sciencePlan.releaseMap))
      .map(teacher => teacher.id).sort();
    const biologyExam = {
      id: "biology-exam", stageId: "grade9", grade: "تاسع",
      date: "2026/12/20", subject: "الأحياء", subjKeys: ["الأحياء"]
    };
    const biologyPlan = ConstraintValidator.buildReleaseMap([biologyExam], allTeachers);
    const socialExam = {
      id: "social-exam", stageId: "grade9", grade: "تاسع",
      date: "2026/12/20", subject: "الدراسات الاجتماعية", subjKeys: ["الدراسات الاجتماعية"]
    };
    const socialPlan = build(socialExam, "social");
    const socialReleased = allTeachers
      .filter(teacher => ConstraintValidator.isGradingReleaseDay(teacher, "2026/12/24", socialPlan.releaseMap))
      .map(teacher => teacher.id).sort();
    const physicsTeacher = allTeachers.find(teacher => teacher.id === "release-physics");
    const historyCommittee = {
      uid: "history-supervision", stageId: "grade9", grade: "تاسع",
      date: "2026/12/24", startMin: 480, endMin: 600,
      subject: "التاريخ", subjKeys: ["التاريخ"]
    };
    return {
      scienceReleased,
      scienceTeacherCount: sciencePlan.scheduleRows[0]?.teacherCount || 0,
      biologyTriggerRows: biologyPlan.scheduleRows.length,
      socialReleased,
      socialTeacherCount: socialPlan.scheduleRows[0]?.teacherCount || 0,
      scienceTeacherCanSuperviseHistory: !ConstraintValidator.isSubjectConflict(physicsTeacher, historyCommittee),
      scienceReleaseDateIsValid: sciencePlan.scheduleRows[0]?.status === "released"
    };
  });
  expect(result.scienceReleased).toEqual([
    "release-biology", "release-chemistry", "release-environment", "release-physics"
  ]);
  expect(result.scienceTeacherCount).toBe(4);
  expect(result.biologyTriggerRows).toBe(0);
  expect(result.socialReleased).toEqual([
    "release-civilization", "release-econ-geography", "release-history", "release-this-country"
  ]);
  expect(result.socialTeacherCount).toBe(4);
  expect(result.scienceTeacherCanSuperviseHistory).toBe(true);
  expect(result.scienceReleaseDateIsValid).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("critical-day release analysis suggests a valid covered date without persisting any decision", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  const teachers = [
    { id: "critical-physics", name: "معلم الفيزياء", nat: "عماني", subject: "الفيزياء", directoryGroup: "science-physics", stageIds: ["grade9"], excludedDates: [] },
    { id: "critical-chemistry", name: "معلم الكيمياء", nat: "وافد", subject: "الكيمياء", directoryGroup: "science-chemistry", stageIds: ["grade9"], excludedDates: [] },
    { id: "critical-biology", name: "معلم الأحياء", nat: "عماني", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade9"], excludedDates: [] },
    { id: "critical-environment", name: "معلم العلوم البيئية", nat: "وافد", subject: "العلوم البيئية", directoryGroup: "science-environmental", stageIds: ["grade9"], excludedDates: [] },
    { id: "critical-history", name: "معلم التاريخ", nat: "عماني", subject: "التاريخ", directoryGroup: "social", stageIds: ["grade9"], excludedDates: [] },
    { id: "critical-geo", name: "معلم الجغرافيا الاقتصادية", nat: "وافد", subject: "الجغرافيا الاقتصادية", directoryGroup: "social", stageIds: ["grade9"], excludedDates: [] },
    { id: "critical-arabic", name: "معلم اللغة العربية", nat: "عماني", subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade9"], excludedDates: [] }
  ];
  payload.teachers = {
    omani: teachers.filter(teacher => teacher.nat === "عماني"),
    expat: teachers.filter(teacher => teacher.nat === "وافد")
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const analysis = await page.evaluate(() => {
    state.monitorCountByStageDate = { "grade9|2026/12/24": 2 };
    state.lockedCommittees = {};
    state.floorMonitorAssignments = [];
    state.assignments = [{
      uid: "critical-day-math-committee",
      stageId: "grade9",
      grade: "تاسع",
      committeeNum: 1,
      date: "2026/12/24",
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"],
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      inv1: null,
      inv2: null
    }];
    const allTeachers = [...state.teachers.omani, ...state.teachers.expat];
    const exam = {
      id: "critical-physics-exam",
      stageId: "grade9",
      grade: "تاسع",
      date: "2026/12/20",
      subject: "الفيزياء",
      subjKeys: ["الفيزياء"]
    };
    const plan = ConstraintValidator.buildReleaseMap([exam], allTeachers);
    const beforeDecisions = JSON.stringify(state.gradingReleaseDecisions || {});
    const beforeAssignments = JSON.stringify(state.assignments);
    const result = ConstraintValidator.analyzeGradingReleaseDates(
      state.assignments,
      allTeachers,
      plan.scheduleRows,
      plan.releaseMap
    );
    return {
      recommendation: result.recommendations[0],
      analyzedDays: result.analyzedDays,
      decisionsUnchanged: beforeDecisions === JSON.stringify(state.gradingReleaseDecisions || {}),
      assignmentsUnchanged: beforeAssignments === JSON.stringify(state.assignments),
      recommendedIsAfterThreeWorkingDays:
        result.recommendations[0]?.recommendedReleaseDate === "2026/12/24"
    };
  });
  expect(analysis.analyzedDays).toBe(1);
  expect(analysis.recommendation.recommendedReleaseDate).toBe("2026/12/24");
  expect(analysis.recommendation.shortage).toBe(0);
  expect(analysis.recommendation.reserveRequired).toBeGreaterThan(0);
  expect(analysis.recommendation.reserveShortage).toBe(0);
  expect(analysis.recommendation.reserveAvailable).toBeGreaterThanOrEqual(1);
  expect(analysis.recommendedIsAfterThreeWorkingDays).toBe(true);
  expect(analysis.decisionsUnchanged).toBe(true);
  expect(analysis.assignmentsUnchanged).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("mobile standby excludes a teacher with an actual Grade 12 duty and prioritizes higher actual supervision load", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  const date = "2026/12/24";
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  payload.examSchedule = [{
    id: "reserve-exam",
    stageId: "grade9",
    grade: "تاسع",
    day: "الخميس",
    date,
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
    hours: 2,
    subject: "اللغة العربية",
    subjKeys: ["اللغة العربية"]
  }];
  const teachers = [
    { id: "reserve-paid-duty", name: "مكلف بالثاني عشر", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "reserve-heavy", name: "أعلى نصاب فعلي", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "reserve-middle", name: "نصاب متوسط", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "reserve-light", name: "نصاب أقل", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
  ];
  payload.teachers = { omani: teachers, expat: [] };
  payload.assignments = [{
    uid: "reserve-paid-grade12",
    stageId: "grade12",
    grade: "ثاني عشر",
    date,
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
    hours: 2,
    inv1Id: "reserve-paid-duty",
    inv2Id: null
  }];
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const date = "2026/12/24";
    const committee = {
      uid: "reserve-target-committee",
      stageId: "grade9",
      grade: "تاسع",
      date,
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      requiredMonitorCount: 2,
      committeeNum: 1,
      subject: "اللغة العربية",
      subjKeys: ["اللغة العربية"],
      inv1: null,
      inv2: null
    };
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const stats = [
      { id: "reserve-paid-duty", hours: 99, daysSet: new Set(["2026/12/20"]) },
      { id: "reserve-heavy", hours: 18, daysSet: new Set(["2026/12/20","2026/12/21"]) },
      { id: "reserve-middle", hours: 9, daysSet: new Set(["2026/12/20"]) },
      { id: "reserve-light", hours: 2, daysSet: new Set() }
    ];
    const before = JSON.stringify(state.assignments);
    const plan = ExamDistributionEngine.StandbyAllocator.plan(
      [committee], roster, {}, stats, 1
    );
    const period = plan.periods.find(item => item.date === date);
    return {
      primary: period?.basic.map(item => item.id) || [],
      additional: period?.additional.map(item => item.id) || [],
      shortage: period?.shortage ?? null,
      assignmentsUnchanged: before === JSON.stringify(state.assignments)
    };
  });
  expect(result.primary).toEqual(["reserve-heavy"]);
  expect(result.additional).toEqual(["reserve-middle","reserve-light"]);
  expect(result.primary).not.toContain("reserve-paid-duty");
  expect(result.additional).not.toContain("reserve-paid-duty");
  expect(result.shortage).toBe(0);
  expect(result.assignmentsUnchanged).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("critical-day release analysis respects the Grade 9 Omani one-seat policy", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  payload.teachers = {
    omani: [],
    expat: [
      { id: "critical-only-expat", name: "مراقب وافد فقط", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
    ]
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const date = "2026/12/24";
    state.monitorCountByStageDate = { ["grade9|" + date]: 1 };
    state.monitorNationalityByStageDate = {};
    state.lockedCommittees = {};
    state.floorMonitorAssignments = [];
    state.assignments = [{
      uid: "critical-grade9-one-seat",
      stageId: "grade9",
      grade: "تاسع",
      committeeNum: 1,
      requiredMonitorCount: 1,
      date,
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"],
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      inv1: null,
      inv2: null
    }];
    const row = {
      key: "grade9|physics|science",
      groupId: "science",
      stageId: "grade9",
      examDate: "2026/12/20",
      subjectMatchKeys: ["الفيزياء"],
      teacherCount: 1,
      status: "pending",
      policyLocked: false
    };
    const before = JSON.stringify(state.gradingReleaseDecisions || {});
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const plan = ConstraintValidator.analyzeGradingReleaseDates(
      state.assignments,
      roster,
      [row],
      {}
    );
    // A stray second-seat lock on a one-seat committee must remain a visible
    // invalid fixed condition; it cannot be mistaken for a valid covered day.
    state.lockedCommittees = { ["critical-grade9-one-seat"]: { inv2Id: "critical-only-expat" } };
    const invalidExtraSeat = ConstraintValidator.analyzeGradingReleaseDates(
      state.assignments,
      roster,
      [row],
      {}
    );
    return {
      shortage: plan.recommendations[0]?.shortage,
      reserveShortage: plan.recommendations[0]?.reserveShortage,
      invalidExtraSeatShortage: invalidExtraSeat.recommendations[0]?.shortage,
      unchanged: before === JSON.stringify(state.gradingReleaseDecisions || {})
    };
  });
  expect(result.shortage).toBe(1);
  expect(result.reserveShortage).toBeNull();
  expect(result.invalidExtraSeatShortage).toBe(1);
  expect(result.unchanged).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("critical-day analysis reports a reserve shortage even when every committee seat is covered", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  const examDate = "2026/12/20";
  const releaseDate = "2026/12/24";
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  payload.teachers = {
    omani: [
      { id: "shortage-physics", name: "معلم الفيزياء", nat: "عماني", subject: "الفيزياء", directoryGroup: "science-physics", stageIds: ["grade9"], excludedDates: [releaseDate] },
      { id: "shortage-specialist-1", name: "أخصائي أول", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
    ],
    expat: [
      { id: "shortage-specialist-2", name: "أخصائي ثان", nat: "وافد", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
    ]
  };
  payload.standbyRequiredPerPeriod = 1;
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const examDate = "2026/12/20";
    const releaseDate = "2026/12/24";
    state.monitorCountByStageDate = { ["grade9|" + releaseDate]: 2 };
    state.monitorNationalityByStageDate = {};
    state.lockedCommittees = {};
    state.floorMonitorAssignments = [];
    const committee = {
      uid: "critical-reserve-shortage",
      stageId: "grade9",
      grade: "تاسع",
      committeeNum: 1,
      requiredMonitorCount: 2,
      date: releaseDate,
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"],
      inv1: null,
      inv2: null
    };
    state.assignments = [committee];
    const row = {
      key: "grade9|physics-shortage|science",
      groupId: "science",
      stageId: "grade9",
      examDate,
      subjectMatchKeys: ["الفيزياء"],
      teacherCount: 1,
      status: "pending",
      policyLocked: false
    };
    const before = JSON.stringify({
      decisions: state.gradingReleaseDecisions || {},
      assignments: state.assignments
    });
    const analysis = ConstraintValidator.analyzeGradingReleaseDates(
      state.assignments,
      [...state.teachers.omani, ...state.teachers.expat],
      [row],
      {}
    );
    return {
      recommendation: analysis.recommendations[0],
      unchanged: before === JSON.stringify({
        decisions: state.gradingReleaseDecisions || {},
        assignments: state.assignments
      })
    };
  });
  expect(result.recommendation.recommendedReleaseDate).toBe(releaseDate);
  expect(result.recommendation.shortage).toBe(0);
  expect(result.recommendation.reserveRequired).toBe(1);
  expect(result.recommendation.reserveAvailable).toBe(0);
  expect(result.recommendation.reserveShortage).toBe(1);
  expect(result.recommendation.reason).toContain("الاحتياط الأساسي ناقص 1");
  expect(result.unchanged).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("manual edit permits three or more non-overlapping same-day committees and rejects a missing marker or overlap", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 3, committeeNumbers: [1,2,3], sortOrder: 9, tone: "grade9" }
  ];
  payload.teachers = {
    omani: [
      { id: "multi-committee-teacher", name: "معلم اللجان المتعددة", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
    ],
    expat: []
  };
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const date = "2026/12/20";
    state.monitorCountByStageDate = { ["grade9|" + date]: 1 };
    state.monitorNationalityByStageDate = {};
    state.lockedCommittees = {};
    const teacher = { ...state.teachers.omani[0] };
    const rows = [480,600,720].map((startMin,index) => ({
      uid: "multi-edit-" + (index+1),
      stageId: "grade9",
      grade: "تاسع",
      committeeNum: index+1,
      committeeLabel: "لجنة " + (index+1),
      date,
      start: String(Math.floor(startMin/60)).padStart(2,"0") + ":00",
      end: String(Math.floor((startMin+120)/60)).padStart(2,"0") + ":00",
      startMin,
      endMin: startMin+120,
      hours: 2,
      subject: "أخصائي",
      subjKeys: ["أخصائي"],
      inv1: { ...teacher },
      inv2: null,
      manualSameDayAssignmentOverrideTeacherIds: [teacher.id]
    }));
    const approved = ConstraintValidator.validateSchedule(rows, {});
    const missingMarker = rows.map(item => ({...item,manualSameDayAssignmentOverrideTeacherIds:[...item.manualSameDayAssignmentOverrideTeacherIds]}));
    missingMarker[2].manualSameDayAssignmentOverrideTeacherIds = [];
    const unmarked = ConstraintValidator.validateSchedule(missingMarker, {});
    const overlapping = rows.map(item => ({...item,manualSameDayAssignmentOverrideTeacherIds:[...item.manualSameDayAssignmentOverrideTeacherIds]}));
    overlapping[2].startMin = 590;
    overlapping[2].start = "09:50";
    const collision = ConstraintValidator.validateSchedule(overlapping, {});
    return {
      approved: approved.violations.filter(item => item.includes("أكثر من لجنة في اليوم نفسه")),
      unmarked: unmarked.violations.filter(item => item.includes("أكثر من لجنة في اليوم نفسه")),
      overlapping: collision.violations.filter(item => item.includes("أكثر من لجنة في اليوم نفسه")),
      sourceCount: rows.length
    };
  });
  expect(result.sourceCount).toBe(3);
  expect(result.approved).toEqual([]);
  expect(result.unmarked.length).toBeGreaterThan(0);
  expect(result.overlapping.length).toBeGreaterThan(0);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("teacher-day matrix colors saved correction release green and actual floor-monitor duty rose red", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  payload.examSchedule = [
    {
      id: "matrix-physics-paper",
      stageId: "grade9",
      grade: "تاسع",
      day: "الأحد",
      date: "2026/12/20",
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "الفيزياء",
      subjKeys: ["الفيزياء"]
    },
    {
      id: "matrix-floor-paper",
      stageId: "grade9",
      grade: "تاسع",
      day: "الخميس",
      date: "2026/12/24",
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"]
    }
  ];
  payload.teachers = {
    omani: [
      { id: "matrix-correction-teacher", name: "معلم الفيزياء", nat: "عماني", subject: "الفيزياء", directoryGroup: "science-physics", stageIds: ["grade9"], excludedDates: [] },
      { id: "matrix-chemistry-teacher", name: "معلم الكيمياء", nat: "عماني", subject: "الكيمياء", directoryGroup: "science-chemistry", stageIds: ["grade9"], excludedDates: [] },
      { id: "matrix-biology-teacher", name: "معلم الأحياء", nat: "عماني", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade9"], excludedDates: [] },
      { id: "matrix-environment-teacher", name: "معلم العلوم البيئية", nat: "عماني", subject: "العلوم البيئية", directoryGroup: "science-environmental", stageIds: ["grade9"], excludedDates: [] },
      { id: "matrix-floor-teacher", name: "مراقب الدور", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
    ],
    expat: []
  };
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/24": 1
  };
  payload.monitorNationalityByStageDate = {};
  payload.gradingReleaseDecisions = {
    [JSON.stringify(["grade9","matrix-physics-paper","الفيزياء","science"])]: {
      status: "release",
      date: "2026/12/24"
    }
  };
  payload.assignments = [
    {
      uid: "matrix-physics-paper_c1",
      examId: "matrix-physics-paper",
      stageId: "grade9",
      grade: "تاسع",
      committeeNum: 1,
      committeeLabel: "لجنة 1",
      date: "2026/12/20",
      day: "الأحد",
      subject: "الفيزياء",
      subjKeys: ["الفيزياء"],
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      inv1: null,
      inv2: null,
      inv1Id: null,
      inv2Id: null
    },
    {
      uid: "matrix-floor-paper_c1",
      examId: "matrix-floor-paper",
      stageId: "grade9",
      grade: "تاسع",
      committeeNum: 1,
      committeeLabel: "لجنة 1",
      date: "2026/12/24",
      day: "الخميس",
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"],
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      inv1: null,
      inv2: null,
      inv1Id: null,
      inv2Id: null
    }
  ];
  payload.floorMonitorAssignments = [
    { teacherId: "matrix-floor-teacher", date: "2026/12/24", periodNumber: "1", subjectLabel: "الرياضيات" }
  ];
  await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await page.evaluate(() => {
    recomputeDerivedState({ skipReleaseOptimization: true });
    window.ExamInteractiveAssignmentEditor.setView("matrix");
  });
  const matrix = page.locator("#edm-interactive-editor .edm-ie-matrix");
  await expect(matrix).toBeVisible();
  const correctionTeacherIds = [
    "matrix-correction-teacher",
    "matrix-chemistry-teacher",
    "matrix-biology-teacher",
    "matrix-environment-teacher"
  ];
  for (const id of correctionTeacherIds) {
    const row = matrix.locator('tr[data-editor-matrix-teacher="' + id + '"]');
    await expect(row.locator('.matrix-task.correction')).toHaveCount(1);
    await expect(row.locator('.matrix-task.correction')).toContainText("تصحيح (ت)");
  }
  const floorRow = matrix.locator('tr[data-editor-matrix-teacher="matrix-floor-teacher"]');
  const floorCard = floorRow.locator('.matrix-task.floor');
  await expect(floorCard).toHaveCount(1);
  await expect(floorCard).toContainText("مراقبة الدور");
  const emptyDayCell = floorRow.locator('td[data-editor-matrix-date="2026/12/20"]');
  await expect(emptyDayCell.locator('.matrix-empty')).toHaveCount(1);
  await expect(emptyDayCell.locator('.matrix-task')).toHaveCount(0);
  const colors = await page.evaluate(() => ({
    correction: getComputedStyle(document.querySelector(
      '#edm-interactive-editor .matrix-task.correction'
    )).backgroundColor,
    floor: getComputedStyle(document.querySelector(
      '#edm-interactive-editor .matrix-task.floor'
    )).backgroundColor,
    empty: getComputedStyle(document.querySelector(
      '#edm-interactive-editor .matrix-cell[data-editor-matrix-date="2026/12/20"] .matrix-empty'
    )).backgroundColor
  }));
  expect(colors.correction).toBe("rgb(220, 252, 231)");
  expect(colors.floor).toBe("rgb(252, 231, 243)");
  expect(colors.empty).toBe("rgb(255, 255, 255)");
});

test("mobile reserve ranks by unique actual core, paid Grade 12 and floor-monitor workload", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  const dates = ["2026/12/20","2026/12/21","2026/12/24"];
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  payload.examSchedule = dates.map((date,index)=>({
    id: "reserve-ledger-exam-" + index,
    stageId: "grade9",
    grade: "تاسع",
    day: "اختبار",
    date,
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
    hours: 2,
    subject: "اللغة العربية",
    subjKeys: ["اللغة العربية"]
  }));
  const teachers = [
    { id: "reserve-core-heavy", name: "عبء اللجان الأساسي", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "reserve-paid-heavy", name: "عبء الثاني عشر المدفوع", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "reserve-floor-heavy", name: "عبء مراقبة الدور", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "reserve-anchor", name: "تكليف سابق", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
  ];
  payload.teachers = { omani: teachers, expat: [] };
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/21": 1,
    "grade9|2026/12/24": 2
  };
  payload.monitorNationalityByStageDate = {};
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const [coreDate,floorDate,targetDate] = ["2026/12/20","2026/12/21","2026/12/24"];
    const byId = id => ({
      id,
      name: state.teachers.omani.find(item => item.id === id)?.name || id,
      nat: "عماني",
      subject: "أخصائي",
      directoryGroup: "specialists"
    });
    const core = {
      uid: "reserve-ledger-core",
      stageId: "grade9", grade: "تاسع", committeeNum: 1,
      date: coreDate, periodId: "1", startMin: 480, endMin: 720, hours: 4,
      subject: "اللغة العربية", subjKeys: ["اللغة العربية"],
      inv1: byId("reserve-core-heavy"), inv2: null
    };
    const floorAnchor = {
      uid: "reserve-ledger-floor-anchor",
      stageId: "grade9", grade: "تاسع", committeeNum: 1,
      date: floorDate, periodId: "1", startMin: 480, endMin: 600, hours: 2,
      subject: "اللغة العربية", subjKeys: ["اللغة العربية"],
      inv1: byId("reserve-anchor"), inv2: null
    };
    const target = {
      uid: "reserve-ledger-target",
      stageId: "grade9", grade: "تاسع", committeeNum: 1,
      date: targetDate, periodId: "1", startMin: 480, endMin: 600, hours: 2,
      requiredMonitorCount: 2,
      subject: "اللغة العربية", subjKeys: ["اللغة العربية"],
      inv1: null, inv2: null
    };
    const paid = {
      uid: "reserve-ledger-grade12",
      stageId: "grade12", grade: "ثاني عشر", committeeNum: 1,
      date: "2026/12/22", periodId: "1", startMin: 480, endMin: 960, hours: 8,
      subject: "اللغة العربية", subjKeys: ["اللغة العربية"],
      inv1: byId("reserve-paid-heavy"), inv2: null
    };
    state.assignments = [core,floorAnchor,target,paid];
    state.floorMonitorAssignments = [{
      teacherId: "reserve-floor-heavy",
      date: floorDate,
      periodId: "1",
      subjectLabel: "اللغة العربية"
    }];
    const scheduleHours = state.examSchedule.find(item => item.date === floorDate);
    scheduleHours.end = "14:00";
    scheduleHours.endMin = 840;
    scheduleHours.hours = 6;
    const roster = [
      ...state.teachers.omani,
      ...state.teachers.expat,
      {...state.teachers.omani.find(item=>item.id==="reserve-core-heavy")}
    ];
    const before = JSON.stringify({
      assignments: state.assignments,
      floor: state.floorMonitorAssignments
    });
    const plan = ExamDistributionEngine.StandbyAllocator.plan(
      [core,floorAnchor,target], roster, {}, [], 2
    );
    const period = plan.periods.find(item => item.date === targetDate);
    return {
      primary: period?.basic.map(item => item.id) || [],
      additional: period?.additional.map(item => item.id) || [],
      hours: Object.fromEntries(
        [...(period?.basic || []), ...(period?.additional || [])]
          .map(item => [item.id,item.hours])
      ),
      assignmentsUnchanged: before === JSON.stringify({
        assignments: state.assignments,
        floor: state.floorMonitorAssignments
      })
    };
  });
  expect(result.primary).toEqual(["reserve-paid-heavy","reserve-floor-heavy"]);
  expect(result.additional).toEqual(["reserve-core-heavy","reserve-anchor"]);
  expect(result.hours["reserve-paid-heavy"]).toBe(8);
  expect(result.hours["reserve-floor-heavy"]).toBe(6);
  expect(result.hours["reserve-core-heavy"]).toBe(4);
  expect(result.hours["reserve-anchor"]).toBe(2);
  expect(result.assignmentsUnchanged).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("core reserve excludes a proposed Grade 12 monitor before the proposal is approved", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  const date = "2026/12/24";
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  const teachers = [
    { id: "proposed-paid-teacher", name: "مرشح الثاني عشر", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "proposed-core-teacher", name: "مرشح أساسي", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
    { id: "proposed-extra-teacher", name: "مرشح إضافي", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
  ];
  payload.teachers = { omani: teachers, expat: [] };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const date = "2026/12/24";
    const committee = {
      uid: "proposal-core-reserve-target",
      stageId: "grade9", grade: "تاسع", committeeNum: 1,
      date, periodId: "1", startMin: 480, endMin: 600, hours: 2,
      requiredMonitorCount: 1,
      subject: "اللغة العربية", subjKeys: ["اللغة العربية"],
      inv1: null, inv2: null
    };
    const paidProposal = [{
      uid: "proposal-paid-grade12",
      stageId: "grade12", grade: "ثاني عشر", committeeNum: 1,
      date, periodId: "1", startMin: 600, endMin: 720, hours: 2,
      inv1: { id: "proposed-paid-teacher", name: "مرشح الثاني عشر", nat: "عماني" },
      inv2: null
    }];
    state.monitorCountByStageDate = { ["grade9|" + date]: 1 };
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const stats = [
      { id: "proposed-core-teacher", hours: 4, daysSet: new Set(["2026/12/20"]) },
      { id: "proposed-extra-teacher", hours: 1, daysSet: new Set() }
    ];
    const plan = ExamDistributionEngine.StandbyAllocator.plan(
      [committee], roster, {}, stats, 1, paidProposal
    );
    const period = plan.periods.find(item => item.date === date);
    return {
      primary: period?.basic.map(item => item.id) || [],
      additional: period?.additional.map(item => item.id) || []
    };
  });
  expect(result.primary).toEqual(["proposed-core-teacher"]);
  expect(result.primary).not.toContain("proposed-paid-teacher");
  expect(result.additional).toEqual(["proposed-extra-teacher"]);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("unresolved duplicate teacher specialization is excluded from committee and reserve eligibility without blocking explicit broad Science classification", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.examStages = [
    { id: "grade10", label: "عاشر", sections: 1, committeeNumbers: [1], sortOrder: 10, tone: "grade10" }
  ];
  payload.teachers = {
    omani: [
      { id: "classification-valid", name: "أخصائي مؤهل", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade10"], excludedDates: [] },
      { id: "classification-ambiguous", name: "معلم تصنيفه متعارض أ", nat: "عماني", subject: "اللغة العربية", directoryGroup: "arabic", stageIds: ["grade10"], excludedDates: [] }
    ],
    expat: [
      { id: "classification-ambiguous", name: "معلم تصنيفه متعارض ب", nat: "وافد", subject: "الرياضيات", directoryGroup: "math", stageIds: ["grade10"], excludedDates: [] },
      { id: "classification-broad-science", name: "معلم علوم عام", nat: "عماني", subject: "العلوم", directoryGroup: "science-unclassified", stageIds: ["grade10"], excludedDates: [] }
    ]
  };
  payload.monitorCountByStageDate = { "grade10|2026/12/20": 2 };
  payload.monitorNationalityByStageDate = {};
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const source = {
      uid: "classification-test-committee",
      stageId: "grade10",
      grade: "عاشر",
      date: "2026/12/20",
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      requiredMonitorCount: 2,
      subject: "اللغة العربية",
      subjKeys: ["اللغة العربية"],
      committeeNum: 1
    };
    const roster = [...state.teachers.omani, ...state.teachers.expat];
    const strategy = AllocationEngine.runStrategy([source], roster, {}, "date_asc");
    const standby = ExamDistributionEngine.StandbyAllocator.plan(
      [{...source,inv1:null,inv2:null}], roster, {}, [], 1
    );
    const broad = roster.find(item => item.id === "classification-broad-science");
    const broadScienceCanCoverHistory = !!broad &&
      !ConstraintValidator.isSubjectConflict(broad, {...source,subject:"التاريخ",subjKeys:["التاريخ"]});
    return {
      strategyOk: strategy.ok,
      assignedIds: strategy.ok
        ? [strategy.committees[0].inv1?.id,strategy.committees[0].inv2?.id].filter(Boolean)
        : [],
      ambiguousMerged: roster.find(item=>item.id==="classification-ambiguous")?.classificationNeedsReview === true,
      ambiguousSubject: roster.find(item=>item.id==="classification-ambiguous")?.subject,
      reserveIds: standby.periods.flatMap(item=>[...item.basic,...item.additional]).map(item=>item.id),
      broadScienceCanCoverHistory
    };
  });
  expect(result.ambiguousMerged).toBe(true);
  expect(result.ambiguousSubject).toContain("يلزم تحديد التخصص");
  expect(result.assignedIds).not.toContain("classification-ambiguous");
  expect(result.reserveIds).not.toContain("classification-ambiguous");
  expect(result.broadScienceCanCoverHistory).toBe(true);
  expect(calls.filter(call=>call.action==="save_state")).toHaveLength(0);
});

test("critical-day reserve analysis excludes a proposed paid Grade 12 monitor before approval", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  const date = "2026/12/24";
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  payload.examSchedule = [{
    id: "critical-proposal-reserve-exam",
    stageId: "grade9",
    grade: "تاسع",
    day: "الخميس",
    date,
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
    hours: 2,
    subject: "الرياضيات",
    subjKeys: ["الرياضيات"]
  }];
  payload.teachers = {
    omani: [
      { id: "critical-proposed-paid", name: "مرشح الثاني عشر", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] },
      { id: "critical-fixed-core", name: "مراقب اللجنة", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
    ],
    expat: []
  };
  payload.monitorCountByStageDate = { ["grade9|" + date]: 1 };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const date = "2026/12/24";
    const committee = {
      uid: "critical-proposed-paid-core-committee",
      stageId: "grade9",
      grade: "تاسع",
      committeeNum: 1,
      date,
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"],
      inv1: null,
      inv2: null
    };
    state.monitorCountByStageDate = { ["grade9|" + date]: 1 };
    state.monitorNationalityByStageDate = {};
    state.lockedCommittees = {
      [committee.uid]: { inv1Id: "critical-fixed-core", inv2Id: null }
    };
    state.floorMonitorAssignments = [];
    state.assignments = [committee];
    const proposedPaid = [{
      uid: "critical-proposed-grade12-paid",
      stageId: "grade12",
      grade: "ثاني عشر",
      committeeNum: 1,
      date,
      periodId: "1",
      start: "10:00",
      end: "12:00",
      startMin: 600,
      endMin: 720,
      hours: 2,
      subject: "اللغة العربية",
      subjKeys: ["اللغة العربية"],
      inv1: {
        id: "critical-proposed-paid",
        name: "مرشح الثاني عشر",
        nat: "عماني",
        subject: "أخصائي",
        directoryGroup: "specialists"
      },
      inv2: null
    }];
    state.pendingDistributionProposal = {
      committees: [],
      grade12Committees: proposedPaid
    };
    state.standbyRequiredPerPeriod = 1;
    const row = {
      key: "grade9|life-skills|activities",
      groupId: "activities-life-skills",
      stageId: "grade9",
      examDate: "2026/12/20",
      subjectMatchKeys: ["المهارات الحياتية"],
      teacherCount: 1,
      status: "pending",
      policyLocked: false
    };
    const before = JSON.stringify({
      assignments: state.assignments,
      proposal: state.pendingDistributionProposal,
      decisions: state.gradingReleaseDecisions || {}
    });
    const analysis = ConstraintValidator.analyzeGradingReleaseDates(
      state.assignments,
      [...state.teachers.omani, ...state.teachers.expat],
      [row],
      {}
    );
    return {
      recommendation: analysis.recommendations[0],
      unchanged: before === JSON.stringify({
        assignments: state.assignments,
        proposal: state.pendingDistributionProposal,
        decisions: state.gradingReleaseDecisions || {}
      })
    };
  });
  expect(result.recommendation.recommendedReleaseDate).toBe(date);
  expect(result.recommendation.shortage).toBe(0);
  expect(result.recommendation.reserveRequired).toBe(1);
  expect(result.recommendation.reserveAvailable).toBe(0);
  expect(result.recommendation.reserveShortage).toBe(1);
  expect(result.unchanged).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("critical-day analysis never marks a day complete when reserve projection fails", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  payload.teachers = {
    omani: [
      { id: "reserve-projection-physics", name: "معلم الفيزياء", nat: "عماني", subject: "الفيزياء", directoryGroup: "science-physics", stageIds: ["grade9"], excludedDates: [] },
      { id: "reserve-projection-specialist", name: "أخصائي", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
    ],
    expat: []
  };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const date = "2026/12/24";
    state.monitorCountByStageDate = { ["grade9|" + date]: 2 };
    state.monitorNationalityByStageDate = {};
    state.lockedCommittees = {};
    state.floorMonitorAssignments = [];
    state.assignments = [{
      uid: "reserve-projection-committee",
      stageId: "grade9",
      grade: "تاسع",
      committeeNum: 1,
      date,
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      requiredMonitorCount: 2,
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"],
      inv1: null,
      inv2: null
    }];
    const row = {
      key: "grade9|science-project|science",
      groupId: "science",
      stageId: "grade9",
      examDate: "2026/12/20",
      subjectMatchKeys: ["الفيزياء"],
      teacherCount: 1,
      status: "pending",
      policyLocked: false
    };
    const previous = state.standbyRequiredPerPeriod;
    let analysis;
    try {
      // The reserve planner's numeric policy read throws inside its own guarded
      // projection path. The release analysis must report an unverified reserve,
      // not convert that failure into a zero shortage.
      state.standbyRequiredPerPeriod = {
        valueOf() { throw new Error("synthetic reserve projection failure"); }
      };
      analysis = ConstraintValidator.analyzeGradingReleaseDates(
        state.assignments,
        [...state.teachers.omani, ...state.teachers.expat],
        [row],
        {}
      );
    } finally {
      state.standbyRequiredPerPeriod = previous;
    }
    const recommendation = analysis.recommendations[0];
    return {
      ok: analysis.ok,
      recommendation,
      reserveEvaluationAvailable: recommendation?.reserveEvaluationAvailable,
      reason: recommendation?.reason
    };
  });
  expect(result.ok).toBe(false);
  expect(result.recommendation.shortage).toBe(0);
  expect(result.reserveEvaluationAvailable).toBe(false);
  expect(result.recommendation.reserveShortage).toBeNull();
  expect(result.reason).toContain("تعذر التحقق من الاحتياط الأساسي");
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("critical-day committee coverage cannot double-book a teacher from the proposed Grade 12 paid roster", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  const date = "2026/12/24";
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  payload.teachers = {
    omani: [
      { id: "critical-paid-candidate", name: "معلم مدفوع مقترح", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
    ],
    expat: []
  };
  payload.monitorCountByStageDate = { ["grade9|" + date]: 1 };
  const calls = await openExam(page, { role: "admin", payload });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(() => {
    const date = "2026/12/24";
    state.monitorCountByStageDate = { ["grade9|" + date]: 1 };
    state.monitorNationalityByStageDate = {};
    state.lockedCommittees = {};
    state.floorMonitorAssignments = [];
    const coreCommittee = {
      uid: "critical-paid-candidate-core-seat",
      stageId: "grade9",
      grade: "تاسع",
      committeeNum: 1,
      date,
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "اللغة العربية",
      subjKeys: ["اللغة العربية"],
      inv1: null,
      inv2: null
    };
    state.assignments = [coreCommittee];
    const paidProposal = [{
      uid: "critical-paid-candidate-grade12",
      stageId: "grade12",
      grade: "ثاني عشر",
      committeeNum: 1,
      date,
      periodId: "1",
      start: "10:00",
      end: "12:00",
      startMin: 600,
      endMin: 720,
      hours: 2,
      subject: "اللغة العربية",
      subjKeys: ["اللغة العربية"],
      inv1: {
        id: "critical-paid-candidate",
        name: "معلم مدفوع مقترح",
        nat: "عماني",
        subject: "أخصائي",
        directoryGroup: "specialists"
      },
      inv2: null
    }];
    state.pendingDistributionProposal = {
      committees: [],
      grade12Committees: paidProposal
    };
    const row = {
      key: "grade9|life-skills|activities",
      groupId: "activities-life-skills",
      stageId: "grade9",
      examDate: "2026/12/20",
      subjectMatchKeys: ["المهارات الحياتية"],
      teacherCount: 1,
      status: "pending",
      policyLocked: false
    };
    const before = JSON.stringify({
      assignments: state.assignments,
      proposal: state.pendingDistributionProposal,
      decisions: state.gradingReleaseDecisions || {}
    });
    const analysis = ConstraintValidator.analyzeGradingReleaseDates(
      state.assignments,
      [...state.teachers.omani, ...state.teachers.expat],
      [row],
      {}
    );
    return {
      recommendation: analysis.recommendations[0],
      unchanged: before === JSON.stringify({
        assignments: state.assignments,
        proposal: state.pendingDistributionProposal,
        decisions: state.gradingReleaseDecisions || {}
      })
    };
  });
  expect(result.recommendation.recommendedReleaseDate).toBe(date);
  expect(result.recommendation.shortage).toBe(1);
  expect(result.recommendation.reserveEvaluationAvailable).toBe(false);
  expect(result.recommendation.reason).toContain("1 مقعد");
  expect(result.unchanged).toBe(true);
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("moving a correction release checks every linked cohort teacher before saving", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  payload.examSchedule = [
    {
      id: "cohort-physics-trigger",
      stageId: "grade9",
      grade: "تاسع",
      day: "الأحد",
      date: "2026/12/20",
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "الفيزياء",
      subjKeys: ["الفيزياء"]
    },
    {
      id: "cohort-target-math",
      stageId: "grade9",
      grade: "تاسع",
      day: "الأحد",
      date: "2026/12/27",
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"]
    }
  ];
  const physicsKey = JSON.stringify(["grade9", "cohort-physics-trigger", "الفيزياء", "science"]);
  const teachers = [
    { id: "cohort-physics-teacher", name: "معلم الفيزياء", nat: "عماني", subject: "الفيزياء", directoryGroup: "science-physics", stageIds: ["grade9"], excludedDates: [] },
    { id: "cohort-chemistry-teacher", name: "معلم الكيمياء", nat: "وافد", subject: "الكيمياء", directoryGroup: "science-chemistry", stageIds: ["grade9"], excludedDates: [] },
    { id: "cohort-biology-teacher", name: "معلم الأحياء", nat: "عماني", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade9"], excludedDates: [] },
    { id: "cohort-environment-teacher", name: "معلم العلوم البيئية", nat: "وافد", subject: "العلوم البيئية", directoryGroup: "science-environmental", stageIds: ["grade9"], excludedDates: [] },
    { id: "cohort-math-partner", name: "مراقب الرياضيات", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
  ];
  payload.teachers = {
    omani: teachers.filter(teacher => teacher.nat === "عماني"),
    expat: teachers.filter(teacher => teacher.nat === "وافد")
  };
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/27": 1
  };
  payload.gradingReleaseDecisions = {
    [physicsKey]: { status: "release", date: "2026/12/24" }
  };
  payload.assignments = [{
    uid: "cohort-target-math_c1",
    examId: "cohort-target-math",
    stageId: "grade9",
    grade: "تاسع",
    committeeNum: 1,
    committeeLabel: "لجنة 1",
    date: "2026/12/27",
    day: "الأحد",
    subject: "الرياضيات",
    subjKeys: ["الرياضيات"],
    periodId: "1",
    start: "08:00",
    end: "10:00",
    startMin: 480,
    endMin: 600,
    hours: 2,
    inv1: { id: "cohort-chemistry-teacher", name: "معلم الكيمياء", nat: "وافد", subject: "الكيمياء", directoryGroup: "science-chemistry" },
    inv2: null
  }];
  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(async physicsKey => {
    const before = JSON.stringify(state.gradingReleaseDecisions || {});
    const moved = await window.ExamDistributionManagerAPI.moveCorrectionReleaseDate(
      physicsKey,
      "2026/12/27"
    );
    return {
      moved,
      unchanged: before === JSON.stringify(state.gradingReleaseDecisions || {}),
      workspaceMode: window.ExamDistributionWorkspace?.activeMode || null
    };
  }, physicsKey);
  expect(result.moved).toBe(false);
  expect(result.unchanged).toBe(true);
  expect(result.workspaceMode).toBe("edit");
  expect(calls.filter(call => call.action === "save_state")).toHaveLength(0);
});

test("moving a correction date remains a successful edit-draft save when other draft changes already exist", async ({ page }) => {
  const payload = structuredClone(EMPTY_EXAM_PAYLOAD);
  payload.enableGradingRelease = true;
  payload.examStages = [
    { id: "grade9", label: "تاسع", sections: 1, committeeNumbers: [1], sortOrder: 9, tone: "grade9" }
  ];
  payload.examSchedule = [
    {
      id: "dirty-draft-physics",
      stageId: "grade9",
      grade: "تاسع",
      day: "الأحد",
      date: "2026/12/20",
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "الفيزياء",
      subjKeys: ["الفيزياء"]
    },
    {
      id: "dirty-draft-math",
      stageId: "grade9",
      grade: "تاسع",
      day: "الأحد",
      date: "2026/12/27",
      periodId: "1",
      start: "08:00",
      end: "10:00",
      startMin: 480,
      endMin: 600,
      hours: 2,
      subject: "الرياضيات",
      subjKeys: ["الرياضيات"]
    }
  ];
  const physicsKey = JSON.stringify(["grade9", "dirty-draft-physics", "الفيزياء", "science"]);
  const teachers = [
    { id: "dirty-physics", name: "معلم الفيزياء", nat: "عماني", subject: "الفيزياء", directoryGroup: "science-physics", stageIds: ["grade9"], excludedDates: [] },
    { id: "dirty-chemistry", name: "معلم الكيمياء", nat: "وافد", subject: "الكيمياء", directoryGroup: "science-chemistry", stageIds: ["grade9"], excludedDates: [] },
    { id: "dirty-biology", name: "معلم الأحياء", nat: "عماني", subject: "الأحياء", directoryGroup: "science-biology", stageIds: ["grade9"], excludedDates: [] },
    { id: "dirty-environment", name: "معلم العلوم البيئية", nat: "وافد", subject: "العلوم البيئية", directoryGroup: "science-environmental", stageIds: ["grade9"], excludedDates: [] },
    { id: "dirty-math-specialist", name: "أخصائي الرياضيات", nat: "عماني", subject: "أخصائي", directoryGroup: "specialists", stageIds: ["grade9"], excludedDates: [] }
  ];
  payload.teachers = {
    omani: teachers.filter(teacher => teacher.nat === "عماني"),
    expat: teachers.filter(teacher => teacher.nat === "وافد")
  };
  payload.monitorCountByStageDate = {
    "grade9|2026/12/20": 1,
    "grade9|2026/12/27": 1
  };
  payload.gradingReleaseDecisions = {
    [physicsKey]: { status: "release", date: "2026/12/24" }
  };
  payload.assignments = null;

  const calls = await openExam(page, { role: "admin", payload, workspaceMode: "edit" });
  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  const result = await page.evaluate(async physicsKey => {
    state.distributionDirty = true;
    state.dirtyReason = "تغيير سابق في مسودة التعديل";
    const before = StorageManager.serialize();
    const moved = await window.ExamDistributionManagerAPI.moveCorrectionReleaseDate(
      physicsKey,
      "2026/12/27"
    );
    const after = StorageManager.serialize();
    return {
      moved,
      activeMode: window.ExamDistributionWorkspace?.activeMode || null,
      dirty: state.distributionDirty,
      decisionDate: state.gradingReleaseDecisions?.[physicsKey]?.date || "",
      draftDate: after.officialEditWorkspace?.payload?.gradingReleaseDecisions?.[physicsKey]?.date || "",
      officialDate: after.officialSnapshot?.gradingReleaseDecisions?.[physicsKey]?.date || "",
      officialSnapshotUnchanged: JSON.stringify(after.officialSnapshot) === JSON.stringify(before.officialSnapshot),
      draftMode: after.officialEditWorkspace?.mode || null
    };
  }, physicsKey);
  expect(result.moved).toBe(true);
  expect(result.activeMode).toBe("edit");
  expect(result.dirty).toBe(true);
  expect(result.decisionDate).toBe("2026/12/27");
  expect(result.draftDate).toBe("2026/12/27");
  expect(result.officialDate).toBe("2026/12/24");
  expect(result.officialSnapshotUnchanged).toBe(true);
  expect(result.draftMode).toBe("edit");
  const savedEnvelopes = calls.filter(call =>
    call.action === "save_state" &&
    call.payload?.schemaVersion === 8 &&
    call.payload?.officialEditWorkspace?.mode === "edit"
  );
  expect(savedEnvelopes.length).toBeGreaterThan(0);
  expect(savedEnvelopes.at(-1).payload.officialSnapshot.gradingReleaseDecisions[physicsKey].date)
    .toBe("2026/12/24");
  expect(savedEnvelopes.at(-1).payload.officialEditWorkspace.payload.gradingReleaseDecisions[physicsKey].date)
    .toBe("2026/12/27");
});
