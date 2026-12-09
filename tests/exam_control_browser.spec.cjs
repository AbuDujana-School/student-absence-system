const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

const APP_ORIGIN = "https://abudujana-school.github.io";
const APP_BASE = "/student-absence-system/";
const APP_URL = APP_ORIGIN + APP_BASE + "exam-command.html";
const API_URL = "https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/exam-control";
const REPO_ROOT = path.join(__dirname, "..");

const EMPTY_EXAM_PAYLOAD = {
  schemaVersion: 5,
  g11Selection: {},
  g11CommitteeSubjects: {},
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

async function openExam(page, options = {}) {
  const calls = [];
  const token = options.withToken === false ? "" : "a".repeat(64);

  await page.addInitScript((sessionToken) => {
    if (sessionToken) sessionStorage.setItem("abuDujana_appSession", sessionToken);
    const style = document.createElement("style");
    style.textContent = ".hidden{display:none!important}";
    document.documentElement.appendChild(style);
  }, token);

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

  await page.route(API_URL, async (route) => {
    const request = route.request();
    let body = {};
    try { body = request.postDataJSON() || {}; } catch (_) {}
    calls.push(body);

    if (body.action === "get_access") {
      if (options.accessStatus === 403) {
        return jsonResponse(route, 403, { error: "لا تملك صلاحية الاطلاع على كنترول الاختبارات النهائية." });
      }
      const isManager = options.role !== "teacher";
      return jsonResponse(route, 200, {
        can_view: true,
        can_manage: isManager,
        is_general_admin: isManager,
        principal: isManager
          ? { type: "admin", name: "مدير النظام العام" }
          : { type: "teacher", name: "معلم الاختبار التجريبي" }
      });
    }

    if (body.action === "get_state") {
      return jsonResponse(route, 200, {
        payload: EMPTY_EXAM_PAYLOAD,
        revision: 4,
        updated_at: "2026-12-09T00:00:00.000Z",
        updated_by: "fixture",
        can_manage: options.role !== "teacher"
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

  await page.goto(APP_URL, { waitUntil: "domcontentloaded" });
  return calls;
}

test("general system administrator opens the manager view and saves only to the mocked API", async ({ page }) => {
  const calls = await openExam(page, { role: "admin" });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("#exam-cloud-status")).toContainText("إدارة");
  await expect(page.locator("#tab-home")).toBeVisible();

  await page.locator('[data-tab="teachers"]').click();
  await expect(page.locator("#tab-teachers")).toBeVisible();

  await page.locator('[data-tab="home"]').click();
  await page.locator('#tab-home [data-open-stage="grade11"]').click();
  await expect(page.locator("#tab-stage")).toBeVisible();
  await expect(page.locator("#btn-g11-default")).toBeVisible();
  await expect(page.locator("#btn-g11-default")).toBeEnabled();

  await page.locator("#btn-g11-default").click();
  await expect.poll(() => calls.filter((call) => call.action === "save_state").length).toBe(1);
  const saveCall = calls.find((call) => call.action === "save_state");
  expect(saveCall.expected_revision).toBe(4);
  expect(saveCall.payload.schemaVersion).toBe(5);
  expect(calls.filter((call) => call.action === "get_state")).toHaveLength(1);
});

test("teacher with view-only access can inspect and print menus but cannot mutate or save", async ({ page }) => {
  const calls = await openExam(page, { role: "teacher" });

  await expect(page.locator("body")).not.toHaveClass(/exam-booting/, { timeout: 15000 });
  await expect(page.locator("body")).toHaveClass(/exam-readonly/);
  await expect(page.locator("#exam-cloud-status")).toContainText("اطلاع");

  await expect(page.locator('[data-tab="teachers"]')).toBeHidden();
  await page.locator('[data-tab="teachers"]').evaluate((element) => element.click());
  await expect(page.locator("#tab-teachers")).toBeHidden();

  await page.locator('#tab-home [data-open-stage="grade11"]').click();
  await expect(page.locator("#tab-stage")).toBeVisible();
  await expect(page.locator("#btn-g11-default")).toBeHidden();

  // Exercise the capture-phase guard even if another script dispatches a click
  // programmatically against a hidden control.
  await page.locator("#btn-g11-default").evaluate((element) => element.click());
  await expect.poll(() => calls.filter((call) => call.action === "save_state").length).toBe(0);

  await page.locator("#btn-print-menu").click();
  await expect(page.locator("#print-dropdown-menu")).toBeVisible();
  expect(calls.filter((call) => call.action === "save_state")).toHaveLength(0);
});

test("unauthorized teacher is rejected before the exam state is requested", async ({ page }) => {
  const calls = await openExam(page, { role: "teacher", accessStatus: 403 });

  await expect(page.locator("#exam-boot-overlay")).toBeVisible({ timeout: 10000 });
  await expect(page.locator("#exam-boot-title")).toContainText("تعذر");
  expect(calls.map((call) => call.action)).toEqual(["get_access"]);
  expect(calls.some((call) => call.action === "get_state" || call.action === "save_state")).toBe(false);
});

test("missing school app session fails closed without making any API request", async ({ page }) => {
  const calls = await openExam(page, { withToken: false });

  await expect(page.locator("#exam-boot-overlay")).toBeVisible({ timeout: 10000 });
  await expect(page.locator("#exam-boot-message")).toContainText("جلسة دخول المدرسة");
  expect(calls).toHaveLength(0);
});
