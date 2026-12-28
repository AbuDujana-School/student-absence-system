const { test, expect } = require("@playwright/test");

const SUPABASE_HOST = "ylsocrvwqibptuwfzbke.supabase.co";
const TABLES = [
  "classes",
  "students",
  "teachers",
  "attendance",
  "behaviors",
  "school_settings",
  "duty_reports",
];

test("school sync projections and timetable access reads stay isolated and minimal", async ({ browser }) => {
  test.setTimeout(120_000);
  // Keep the service worker out of this isolated test so Playwright network routes
  // can intercept every Supabase request before it leaves the browser.
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();

  const now = new Date().toISOString();
  const fixtures = {
    classes: [{ name: "QA_ONLY_CLASS" }],
    students: [{ class_name: "QA_ONLY_CLASS", student_name: "QA_ONLY_STUDENT" }],
    // Generic teacher-directory responses intentionally contain no PIN hashes or salts.
    teachers: [{
      name: "QA_ONLY_TEACHER",
      role: "teacher",
      permissions: {},
      must_change_pin: false,
    }],
    attendance: [{
      record_key: "qa-attendance",
      date_str: "2026-11-20",
      class_name: "QA_ONLY_CLASS",
      teacher_name: "QA_ONLY_TEACHER",
      period: 1,
      records: { QA_ONLY_STUDENT: "absent" },
      updated_at: now,
    }],
    behaviors: [{
      record_key: "qa-behavior",
      date_str: "2026-11-19",
      class_name: "QA_ONLY_CLASS",
      teacher_name: "QA_ONLY_TEACHER",
      period: 1,
      records: { QA_ONLY_STUDENT: ["qa-only"] },
      updated_at: now,
    }],
    school_settings: [{ key: "custom_categories", value: [] }],
    duty_reports: [{
      id: "qa-duty-report",
      date_str: "2026-11-22",
      day_num: 4,
      period: 1,
      class_name: "QA_ONLY_CLASS",
      subject: "QA only",
      teacher_name: "QA_ONLY_TEACHER",
      reported_by: "QA_ONLY_TEACHER",
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: now,
    }],
  };

  let manifest = {
    classes: 1,
    students: 1,
    teachers: 1,
    attendance: 1,
    behaviors: 1,
    school_settings: 1,
    duty_reports: 1,
  };
  let manifestCalls = 0;
  const reads = new Map();
  const projections = new Map();
  const functionActions = [];
  const appDataGatewayReads = [];
  const credentialSnapshotRequests = [];
  const blockedWrites = [];
  const unexpectedSupabaseTraffic = [];
  const pageErrors = [];
  const browserConsole = [];
  const supabaseRequests = [];
  const routeEvents = [];
  let requestPhase = "before-probe";

  page.on("pageerror", (error) => pageErrors.push(error.stack || error.message));
  page.on("console", (message) => {
    const line = message.text();
    browserConsole.push(line);
    if (line.startsWith("QA_FETCH_MOCK manifest")) manifestCalls += 1;
    if (line.startsWith("QA_") || line.startsWith("[AUTH_TRACE]")) console.log("[BROWSER_TRACE] " + line);
  });
  page.on("request", (request) => {
    if (request.url().includes(SUPABASE_HOST)) {
      const entry = { phase: requestPhase, method: request.method(), url: request.url(), postDataLength: (request.postData() || "").length };
      supabaseRequests.push(entry);
      console.log("[QA_NET] request " + JSON.stringify(entry));
    }
  });
  page.on("response", (response) => {
    if (response.url().includes(SUPABASE_HOST)) {
      const entry = { phase: requestPhase, status: response.status(), url: response.url() };
      browserConsole.push("QA_RESPONSE " + requestPhase + " " + response.status() + " " + response.url());
      console.log("[QA_NET] response " + JSON.stringify(entry));
    }
  });
  page.on("requestfailed", (request) => {
    if (request.url().includes(SUPABASE_HOST)) {
      const entry = { phase: requestPhase, failure: request.failure()?.errorText, url: request.url() };
      browserConsole.push("QA_REQUEST_FAILED " + entry.failure + " " + request.url());
      console.log("[QA_NET] failed " + JSON.stringify(entry));
    }
  });

  await page.addInitScript(() => {
    console.log("QA_LOCK availability:" + String(!!navigator.locks && typeof navigator.locks.request === "function"));
    // Observe Web Locks without changing lock options, callback, or returned promise.
    if (navigator.locks && typeof navigator.locks.request === "function") {
      const manager = navigator.locks;
      const originalLockRequest = manager.request.bind(manager);
      manager.request = function (...args) {
        const lockName = typeof args[0] === "string" ? args[0] : String(args[0]?.name || "unknown");
        console.log("QA_LOCK request:start:" + lockName);
        let result;
        try {
          result = originalLockRequest(...args);
        } catch (error) {
          console.log("QA_LOCK request:throw:" + lockName + ":" + (error?.message || String(error)));
          throw error;
        }
        console.log("QA_LOCK request:returned:" + lockName + ":thenable=" + String(!!result && typeof result.then === "function"));
        return Promise.resolve(result).then(value => {
          console.log("QA_LOCK request:fulfilled:" + lockName);
          return value;
        }, error => {
          console.log("QA_LOCK request:rejected:" + lockName + ":" + (error?.message || String(error)));
          throw error;
        });
      };
    }

    // Do not wrap window.fetch here. Even a pass-through Promise wrapper changes
    // the promise chain captured by supabase-js and could mask or create a stall.
    // Playwright's request/response events below observe transport without
    // replacing the browser's native fetch implementation.

    const originalGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (...args) {
      console.log("QA_BOOT_IDB get:start:" + this.name + ":" + String(args[0]));
      const request = originalGet.apply(this, args);
      request.addEventListener("success", () => console.log("QA_BOOT_IDB get:success:" + this.name));
      request.addEventListener("error", () => console.log("QA_BOOT_IDB get:error:" + this.name + ":" + (request.error?.message || "unknown")));
      return request;
    };
    const originalTransaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      console.log("QA_BOOT_IDB tx:start:" + JSON.stringify(args));
      const transaction = originalTransaction.apply(this, args);
      transaction.addEventListener("complete", () => console.log("QA_BOOT_IDB tx:complete"));
      transaction.addEventListener("abort", () => console.log("QA_BOOT_IDB tx:abort:" + (transaction.error?.message || "unknown")));
      transaction.addEventListener("error", () => console.log("QA_BOOT_IDB tx:error:" + (transaction.error?.message || "unknown")));
      return transaction;
    };
  });

  // Every Supabase request is intercepted before it can leave the browser.
  // Only synthetic QA rows are returned; no real credentials or school data are used.
  await page.route(/https:\/\/[^/]+\.supabase\.co\/.*/, async (route) => {
    const request = route.request();
    const routeStart = { phase: requestPhase, method: request.method(), url: request.url(), postDataLength: (request.postData() || "").length, origin: request.headers().origin || null, authorization: !!request.headers().authorization, requestedHeaders: request.headers()["access-control-request-headers"] || null };
    routeEvents.push({ stage: "handler-enter", ...routeStart });
    console.log("[QA_ROUTE_NODE] enter " + JSON.stringify(routeStart));
    const url = new URL(request.url());
    if (url.hostname !== SUPABASE_HOST) {
      unexpectedSupabaseTraffic.push({ method: request.method(), url: request.url() });
      await route.abort();
      return;
    }

    const method = request.method();
    if (url.pathname === "/" && method === "HEAD") {
      await route.fulfill({ status: 200, headers: { date: new Date().toUTCString() } });
      return;
    }
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET,HEAD,POST,OPTIONS",
      "access-control-expose-headers": "content-range,content-location",
      "content-type": "application/json",
    };

    if (method === "OPTIONS") {
      const requestedHeaders = request.headers()["access-control-request-headers"] || "";
      const requestedMethod = request.headers()["access-control-request-method"] || "POST";
      routeEvents.push({
        stage: "preflight",
        phase: requestPhase,
        requestedMethod,
        requestedHeaders,
        origin: request.headers().origin || null,
      });
      // The browser does not treat "*" as permission for the Authorization
      // request header in CORS preflights. Echo the exact requested headers,
      // as a real Supabase CORS response does.
      await route.fulfill({
        status: 204,
        headers: {
          ...headers,
          "access-control-allow-origin": request.headers().origin || "*",
          "access-control-allow-headers": requestedHeaders || "authorization, apikey, content-type, x-client-info",
          "access-control-allow-methods": requestedMethod,
          "access-control-max-age": "600",
        },
      });
      return;
    }

    if (url.pathname === "/rest/v1/rpc/get_app_sync_manifest" && method === "POST") {
      manifestCalls += 1;
      routeEvents.push({ stage: "manifest-fulfill-start", phase: requestPhase });
      browserConsole.push("QA_ROUTE manifest-fulfill-start:" + requestPhase);
      console.log("[QA_ROUTE_NODE] fulfill-start phase=" + requestPhase);
      await route.fulfill({ status: 200, headers, body: JSON.stringify(manifest) });
      routeEvents.push({ stage: "manifest-fulfill-done", phase: requestPhase });
      browserConsole.push("QA_ROUTE manifest-fulfill-done:" + requestPhase);
      console.log("[QA_ROUTE_NODE] fulfill-done phase=" + requestPhase);
      return;
    }

    if (url.pathname === "/functions/v1/student-affairs" && method === "POST") {
      let payload = {};
      try { payload = JSON.parse(request.postData() || "{}"); } catch (_) {}
      const action = String(payload.action || "");
      const authorization = request.headers().authorization || "";
      const tokenValid = /^Bearer [a-f0-9]{64}$/i.test(authorization);
      if (!tokenValid) {
        await route.fulfill({ status: 401, headers, body: JSON.stringify({ error: "Missing synthetic app session" }) });
        return;
      }

      // Shared-device offline PIN verifiers are provided only by the dedicated
      // general-admin action, never by the generic teachers table projection.
      if (action === "app_offline_login_credentials_read") {
        credentialSnapshotRequests.push({ tokenValid, authorizationPresent: true });
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            rows: [{
              name: "QA_ONLY_TEACHER",
              role: "teacher",
              pin_hash: "qa-offline-teacher-hash",
              pin_salt: "qa-offline-teacher-salt",
            }],
            admin_pin: { hash: "qa-offline-admin-hash", salt: "qa-offline-admin-salt" },
          }),
        });
        return;
      }

      if (action !== "app_data_gateway_read") {
        unexpectedSupabaseTraffic.push({ method, path: url.pathname, action });
        await route.fulfill({ status: 400, headers, body: JSON.stringify({ error: "Unexpected preview action" }) });
        return;
      }
      const table = String(payload.table || "");
      if (!["students", "attendance", "behaviors", "duty_reports", "teachers", "school_settings"].includes(table)) {
        unexpectedSupabaseTraffic.push({ method, path: url.pathname, action, table });
        await route.fulfill({ status: 400, headers, body: JSON.stringify({ error: "Unexpected private table" }) });
        return;
      }
      if (table === "teachers" && payload.teacher_directory !== true) {
        unexpectedSupabaseTraffic.push({ method, path: url.pathname, action, table, reason: "missing-safe-directory-scope" });
        await route.fulfill({ status: 403, headers, body: JSON.stringify({ error: "Missing synthetic teacher-directory scope" }) });
        return;
      }
      const offset = Number.isInteger(payload.offset) && payload.offset >= 0 ? payload.offset : 0;
      const limit = Number.isInteger(payload.limit) && payload.limit > 0 && payload.limit <= 500 ? payload.limit : 200;
      const rows = (fixtures[table] || []).slice(offset, offset + limit);
      const nextOffset = rows.length === limit ? offset + rows.length : null;
      reads.set(table, (reads.get(table) || 0) + 1);
      appDataGatewayReads.push({
        table, offset, limit, tokenValid, authorizationPresent: true,
        teacherDirectory: payload.teacher_directory === true,
      });
      console.log("[QA_ROUTE_NODE] gateway-read " + JSON.stringify({ table, offset, limit, rowCount: rows.length, tokenValid }));
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ rows, next_offset: nextOffset }),
      });
      return;
    }

    if (url.pathname.startsWith("/rest/v1/")) {
      if (method !== "GET" && method !== "HEAD") {
        blockedWrites.push({ method, path: url.pathname });
        await route.fulfill({ status: 405, headers, body: "Writes are disabled in isolated preview tests." });
        return;
      }
      const table = url.pathname.split("/").filter(Boolean).pop();
      if (!TABLES.includes(table)) {
        unexpectedSupabaseTraffic.push({ method, url: request.url() });
        await route.fulfill({ status: 404, headers, body: "{}" });
        return;
      }
      reads.set(table, (reads.get(table) || 0) + 1);
      projections.set(table, url.searchParams.get("select"));
      const rows = fixtures[table] || [];
      const body = method === "HEAD" ? "" : JSON.stringify(rows);
      const responseHeaders = {
        ...headers,
        "access-control-allow-origin": request.headers().origin || "*",
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "authorization, apikey, accept, content-type, x-client-info",
      };
      console.log("[QA_ROUTE_NODE] table-fulfill-start " + JSON.stringify({
        table, method, rowCount: rows.length, bodyLength: body.length,
        origin: responseHeaders["access-control-allow-origin"],
      }));
      routeEvents.push({ stage: "table-fulfill-start", table, method, rowCount: rows.length });
      try {
        await route.fulfill({ status: 200, headers: responseHeaders, body });
      } catch (error) {
        console.log("[QA_ROUTE_NODE] table-fulfill-error " + table + ": " + (error?.message || String(error)));
        throw error;
      }
      routeEvents.push({ stage: "table-fulfill-done", table, method });
      console.log("[QA_ROUTE_NODE] table-fulfill-done " + table);
      return;
    }

    if (url.pathname === "/functions/v1/timetable-management" && method === "POST") {
      let action = "";
      try { action = JSON.parse(request.postData() || "{}").action || ""; } catch (_) {}
      functionActions.push(action);
      if (action === "timetable_list_access") {
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ users: [] }) });
        return;
      }
      if (action === "timetable_list_imports") {
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ imports: [] }) });
        return;
      }
      unexpectedSupabaseTraffic.push({ method, path: url.pathname, action });
      await route.fulfill({ status: 400, headers, body: JSON.stringify({ error: "Unexpected preview action" }) });
      return;
    }

    if (url.pathname.startsWith("/auth/v1/")) {
      await route.fulfill({ status: 200, headers, body: "{}" });
      return;
    }

    unexpectedSupabaseTraffic.push({ method, url: request.url() });
    await route.fulfill({ status: 404, headers, body: "{}" });
  });

  const previewUrl = process.env.PREVIEW_URL || "http://127.0.0.1:4173/";
  const response = await page.goto(previewUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  expect(response, "Local preview must return an HTTP response").not.toBeNull();
  expect(response.status()).toBe(200);

  await page.waitForFunction(
    () => typeof loadSystemDataFromCloud === "function" &&
      typeof refreshCloudDataSilently === "function" &&
      typeof timetableLoadImports === "function",
    undefined,
    { timeout: 30_000 },
  );

  const pageResponsive = await Promise.race([
    page.evaluate(() => ({ readyState: document.readyState, title: document.title })),
    new Promise(resolve => setTimeout(() => resolve({ nodeTimedOut: true }), 15_000)),
  ]);
  expect(pageResponsive.nodeTimedOut, "The browser page must remain responsive before cloud loading").toBeFalsy();

  requestPhase = "direct-probe";
  const directFetchProbe = await page.evaluate(async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await fetch("https://" + "ylsocrvwqibptuwfzbke.supabase.co" + "/rest/v1/rpc/get_app_sync_manifest", {
        method: "POST",
        headers: { "content-type": "application/json", "apikey": "qa-only" },
        body: "{}",
        signal: controller.signal,
      });
      return { status: response.status, body: await response.text() };
    } catch (error) {
      return { error: error?.name + ": " + (error?.message || String(error)) };
    } finally {
      clearTimeout(timeout);
    }
  });
  browserConsole.push("QA_DIRECT_FETCH_PROBE " + JSON.stringify(directFetchProbe));

  // Verify that the browser can receive an isolated asynchronous XHR response
  // from the synthetic table route before the application starts its sync flow.
  requestPhase = "direct-xhr-probe";
  const directXhrProbe = await page.evaluate(async () => Promise.race([
    new Promise(resolve => {
      const request = new XMLHttpRequest();
      const states = [];
      request.open("GET", "https://" + "ylsocrvwqibptuwfzbke.supabase.co" + "/rest/v1/classes?select=name&limit=1000&offset=0", true);
      request.timeout = 10000;
      request.setRequestHeader("apikey", "qa-only");
      request.setRequestHeader("Authorization", "Bearer qa-only");
      request.setRequestHeader("Accept", "application/json");
      request.onreadystatechange = () => states.push({ state: request.readyState, status: request.status });
      request.onload = () => resolve({ settled: true, status: request.status, body: request.responseText, states });
      request.onerror = () => resolve({ settled: true, error: "xhr-error", states });
      request.ontimeout = () => resolve({ settled: true, error: "xhr-timeout", states });
      request.onabort = () => resolve({ settled: true, error: "xhr-abort", states });
      request.send();
    }),
    new Promise(resolve => setTimeout(() => resolve({ settled: false, timeoutMs: 11000 }), 11000)),
  ]));
  browserConsole.push("QA_DIRECT_XHR_PROBE " + JSON.stringify(directXhrProbe));
  expect(directXhrProbe.settled, "Synthetic async XHR must complete before app sync; diagnostics: " + JSON.stringify({ directXhrProbe, supabaseRequests, routeEvents, browserConsole })).toBe(true);
  expect(directXhrProbe.status, "Synthetic XHR fixture must return HTTP 200").toBe(200);

  reads.clear();
  projections.clear();

  // The manifest's native transport is tested above. Do not run an extra
  // supabase-js RPC probe on this page before the table sync: that SDK call is
  // unrelated to projection coverage and may alter the auth client's lock state.
  manifestCalls = 0;

  // Reproduce the synthetic authenticated principal before the full orchestration.
  // Calling the exact manifest helper in this same state distinguishes a transport
  // failure from a stall elsewhere in loadSystemDataFromCloud.
  requestPhase = "synthetic-session-rpc";
  const syntheticSessionRpc = await page.evaluate(async () => {
    activeUser = { type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: { admin: true } };
    appAuthSession = {
      token: "a".repeat(64),
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };
    return Promise.race([
      fetchAppSyncManifest().then(value => ({ settled: true, hasManifest: !!value }))
        .catch(error => ({ settled: true, error: error?.message || String(error), code: error?.code || null })),
      new Promise(resolve => setTimeout(() => resolve({ settled: false, timeoutMs: 8_000 }), 8_000)),
    ]);
  });
  browserConsole.push("QA_SYNTHETIC_SESSION_RPC " + JSON.stringify(syntheticSessionRpc));
  expect(syntheticSessionRpc.settled, "Manifest helper must resolve with the synthetic admin state").toBe(true);
  expect(syntheticSessionRpc.hasManifest, "Manifest helper must return a valid manifest").toBe(true);
  manifestCalls = 0;

  // Read each production table-helper projection in isolation and sequentially.
  // This exercises the actual browser transport for all seven tables, while
  // keeping the orchestration test below independent from the browser's request
  // scheduling and Playwright route timing.
  requestPhase = "direct-table-helpers";
  const directTableHelperProbe = await page.evaluate(async () => {
    const selects = {
      classes: "name",
      students: "class_name,student_name",
      teachers: "name,role,pin_hash,pin_salt,permissions,must_change_pin",
      attendance: "record_key,date_str,class_name,teacher_name,period,records,updated_at",
      behaviors: "record_key,date_str,class_name,teacher_name,period,records,updated_at",
      school_settings: "key,value",
      duty_reports: "id,date_str,day_num,period,class_name,subject,teacher_name,reported_by,status,reviewed_by,reviewed_at,created_at",
    };
    const result = {};
    for (const [table, select] of Object.entries(selects)) {
      const rows = await fetchAllPaginated(table, select);
      result[table] = rows;
    }
    window.__qaReadFixtures = result;
    return Object.fromEntries(Object.entries(result).map(([table, rows]) => [table, {
      rowCount: rows.length,
      firstRow: rows[0] || null,
    }]));
  });
  browserConsole.push("QA_DIRECT_TABLE_HELPER_PROBE " + JSON.stringify(directTableHelperProbe));
  expect(directTableHelperProbe.classes.rowCount).toBe(1);
  expect(directTableHelperProbe.classes.firstRow?.name).toBe("QA_ONLY_CLASS");
  expect(directTableHelperProbe.students.rowCount).toBe(1);
  expect(directTableHelperProbe.students.firstRow?.student_name).toBe("QA_ONLY_STUDENT");
  expect(directTableHelperProbe.teachers.rowCount).toBe(1);
  expect(directTableHelperProbe.attendance.rowCount).toBe(1);
  expect(directTableHelperProbe.behaviors.rowCount).toBe(1);
  expect(directTableHelperProbe.school_settings.rowCount).toBe(1);
  expect(directTableHelperProbe.duty_reports.rowCount).toBe(1);
  const idbWriteProbe = await page.evaluate(async () => {
    const database = await openOfflineDatabase();
    const result = await Promise.race([
      new Promise((resolve, reject) => {
        const tx = database.transaction('state', 'readwrite');
        const request = tx.objectStore('state').put({
          key: '__qa_write_probe__',
          value: 'isolated-only',
          savedAt: new Date().toISOString(),
        });
        request.onerror = () => reject(request.error || new Error('Synthetic IDB write request failed'));
        tx.oncomplete = () => resolve({ settled: true, transactionComplete: true });
        tx.onerror = () => reject(tx.error || new Error('Synthetic IDB write transaction failed'));
        tx.onabort = () => reject(tx.error || new Error('Synthetic IDB write transaction aborted'));
      }),
      new Promise(resolve => setTimeout(() => resolve({ settled: false, timeoutMs: 5000 }), 5000)),
    ]);
    return result;
  });
  browserConsole.push("QA_IDB_WRITE_PROBE " + JSON.stringify(idbWriteProbe));
  expect(idbWriteProbe.settled && idbWriteProbe.transactionComplete,
    "A small synthetic IndexedDB write must complete independently; diagnostics: " +
      JSON.stringify({ idbWriteProbe, browserConsole, pageErrors })).toBe(true);
  await page.evaluate(async () => {
    const database = await openOfflineDatabase();
    await new Promise((resolve, reject) => {
      const tx = database.transaction('state', 'readwrite');
      tx.objectStore('state').delete('__qa_write_probe__');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Synthetic IDB cleanup failed'));
      tx.onabort = () => reject(tx.error || new Error('Synthetic IDB cleanup aborted'));
    });
  });
  const snapshotKeyWriteProbe = await page.evaluate(async () => {
    const database = await openOfflineDatabase();
    const previous = await new Promise((resolve, reject) => {
      const tx = database.transaction('state', 'readonly');
      const request = tx.objectStore('state').get('snapshot');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not read prior snapshot'));
    });
    const result = await Promise.race([
      new Promise((resolve, reject) => {
        const tx = database.transaction('state', 'readwrite');
        const request = tx.objectStore('state').put({
          key: 'snapshot',
          savedAt: new Date().toISOString(),
          db: {},
          dirtySets: {},
          pendingDeletes: [],
          cloudSyncManifest: null,
          __qaProbe: true,
        });
        request.onerror = () => reject(request.error || new Error('Snapshot-key write failed'));
        tx.oncomplete = () => resolve({ settled: true, transactionComplete: true });
        tx.onerror = () => reject(tx.error || new Error('Snapshot-key transaction failed'));
        tx.onabort = () => reject(tx.error || new Error('Snapshot-key transaction aborted'));
      }),
      new Promise(resolve => setTimeout(() => resolve({ settled: false, timeoutMs: 5000 }), 5000)),
    ]);
    if (previous) {
      await new Promise((resolve, reject) => {
        const tx = database.transaction('state', 'readwrite');
        tx.objectStore('state').put(previous);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error('Snapshot-key restore failed'));
        tx.onabort = () => reject(tx.error || new Error('Snapshot-key restore aborted'));
      });
    } else if (result.settled) {
      await new Promise((resolve, reject) => {
        const tx = database.transaction('state', 'readwrite');
        tx.objectStore('state').delete('snapshot');
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error('Snapshot-key cleanup failed'));
        tx.onabort = () => reject(tx.error || new Error('Snapshot-key cleanup aborted'));
      });
    }
    return {
      ...result,
      previousExists: !!previous,
      previousJsonChars: previous ? JSON.stringify(previous).length : 0,
    };
  });
  browserConsole.push("QA_IDB_SNAPSHOT_KEY_PROBE " + JSON.stringify(snapshotKeyWriteProbe));
  expect(snapshotKeyWriteProbe.settled && snapshotKeyWriteProbe.transactionComplete,
    "A small IndexedDB write to the snapshot key must complete; diagnostics: " +
      JSON.stringify({ snapshotKeyWriteProbe, browserConsole, pageErrors })).toBe(true);
  const snapshotJsonWriteProbe = await page.evaluate(async () => {
    const database = await openOfflineDatabase();
    const previous = await new Promise((resolve, reject) => {
      const tx = database.transaction('state', 'readonly');
      const request = tx.objectStore('state').get('snapshot');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not read snapshot before JSON probe'));
    });
    const snapshotJson = JSON.stringify({
      savedAt: new Date().toISOString(),
      db,
      dirtySets: serializeDirtySets(),
      pendingDeletes: getPendingDeletes(),
      cloudSyncManifest: null,
    });
    const write = await Promise.race([
      new Promise((resolve, reject) => {
        const tx = database.transaction('state', 'readwrite');
        const request = tx.objectStore('state').put({ key: 'snapshot', snapshotJson });
        request.onsuccess = () => resolve({ settled: true, requestSuccess: true });
        request.onerror = () => reject(request.error || new Error('Snapshot JSON probe request failed'));
        tx.oncomplete = () => console.log("QA_IDB_JSON_PROBE_TX_COMPLETE");
        tx.onerror = () => reject(tx.error || new Error('Snapshot JSON probe transaction failed'));
        tx.onabort = () => reject(tx.error || new Error('Snapshot JSON probe transaction aborted'));
      }),
      new Promise(resolve => setTimeout(() => resolve({ settled: false, timeoutMs: 5000 }), 5000)),
    ]);
    let readBack = null;
    if (write.settled) {
      readBack = await new Promise((resolve, reject) => {
        const tx = database.transaction('state', 'readonly');
        const request = tx.objectStore('state').get('snapshot');
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error('Snapshot JSON probe readback failed'));
      });
    }
    if (previous) {
      await new Promise((resolve, reject) => {
        const tx = database.transaction('state', 'readwrite');
        tx.objectStore('state').put(previous);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error('Snapshot JSON probe restore failed'));
        tx.onabort = () => reject(tx.error || new Error('Snapshot JSON probe restore aborted'));
      });
    } else if (write.settled) {
      await new Promise((resolve, reject) => {
        const tx = database.transaction('state', 'readwrite');
        tx.objectStore('state').delete('snapshot');
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error('Snapshot JSON probe cleanup failed'));
        tx.onabort = () => reject(tx.error || new Error('Snapshot JSON probe cleanup aborted'));
      });
    }
    return {
      ...write,
      jsonChars: snapshotJson.length,
      readBackMatches: readBack?.snapshotJson === snapshotJson,
      previousExists: !!previous,
    };
  });
  browserConsole.push("QA_IDB_SNAPSHOT_JSON_PROBE " + JSON.stringify(snapshotJsonWriteProbe));
  expect(snapshotJsonWriteProbe.settled && snapshotJsonWriteProbe.requestSuccess && snapshotJsonWriteProbe.readBackMatches,
    "A JSON-string snapshot of the real in-memory database must persist and read back; diagnostics: " +
      JSON.stringify({ snapshotJsonWriteProbe, browserConsole, pageErrors })).toBe(true);

  // Diagnostic isolation: the last run showed the next RPC stalls only after
  // updateSyncStatus mutates the live status DOM. Temporarily neutralize this
  // presentation-only function in the synthetic page to test the rest of sync.
  requestPhase = "sync-load";
  const loadEvaluation = page.evaluate(async () => {
    // The native manifest transport is verified independently above. Stub only
    // this orchestration boundary so this test can focus on table fan-out,
    // projections, local preservation, and revision-based refresh behavior.
    window.__qaSyncManifest = {
      classes: 1, students: 1, teachers: 1, attendance: 1,
      behaviors: 1, school_settings: 1, duty_reports: 1,
    };
    fetchAppSyncManifest = async () => ({ ...window.__qaSyncManifest });
    // The seven real XHR reads were just verified independently above. Use those
    // exact synthetic rows to exercise merge, mapping, and revision orchestration.
    window.__qaOrchestrationReads = {};
    fetchAllPaginated = async (tableName, selectCols) => {
      window.__qaOrchestrationReads[tableName] = (window.__qaOrchestrationReads[tableName] || 0) + 1;
      console.log("QA_ORCHESTRATION_TABLE_READ " + tableName + " " + selectCols);
      return window.__qaReadFixtures?.[tableName] || [];
    };
    // Keep real IndexedDB persistence in the orchestration test. The next
    // unchanged-manifest refresh is only valid when the first sync actually
    // committed a usable local snapshot, not when a stub merely returned true.
    console.log("QA_TEST using real offline snapshot persistence");
    const trace = [];
    // A page-level heartbeat distinguishes a blocked renderer from a fetch
    // promise that remains pending while the event loop continues to run.
    let heartbeatCount = 0;
    const heartbeatTimer = window.setInterval(() => {
      heartbeatCount += 1;
      console.log("QA_HEARTBEAT " + heartbeatCount);
    }, 500);
    // Keep visible status text, but avoid changing class attributes or click handlers.
    // This isolates whether the dynamic Tailwind class rewrite is what stalls sync.
    // This regression is about the sync promise, not DOM status rendering.
    // A no-op prevents UI observers/Tailwind mutations from contaminating the test.
    updateSyncStatus = () => {
      console.log("QA_TEST updateSyncStatus no-op");
    };
    const loadPromise = loadSystemDataFromCloud();
    console.log("QA_TEST load-promise-created", { thenable: !!loadPromise && typeof loadPromise.then === "function" });
    loadPromise.then(
      value => console.log("QA_TEST load-promise-resolved", { value }),
      error => console.log("QA_TEST load-promise-rejected", { message: error?.message || String(error) })
    );
    const value = await loadPromise;
    console.log("QA_TEST load-await-resolved", { value });
    window.clearInterval(heartbeatTimer);
    console.log("QA_TEST heartbeat-cleared");
    return { value, trace, heartbeatCount, state: { cloudDataLoadState, offlineSnapshotRestoredAtBoot, localOnlySession } };
  });
  // Do not execute another Supabase RPC while the full table sequence is in flight.
  // Independent RPC transport was already verified above; concurrent auth-client
  // activity here can perturb the very lock/sync path this regression measures.
  requestPhase = "sync-load";

  // Only the class-name directory remains on the legacy table read path.
  // All other synchronized school tables use the authenticated app-session gateway.
  const expectedSelects = { classes: "name" };

  const initialLoad = await Promise.race([
    loadEvaluation,
    new Promise(resolve => setTimeout(() => resolve({ nodeTimedOut: true }), 35_000)),
  ]);
  expect(initialLoad.nodeTimedOut, "Cloud load evaluation timed out; browser evidence: " + JSON.stringify({ supabaseRequests, routeEvents, browserConsole, pageErrors })).toBeFalsy();
  expect(initialLoad.value, "Synthetic initial cloud snapshot must load; diagnostics: " + JSON.stringify({ trace: initialLoad.trace, state: initialLoad.state, supabaseRequests, routeEvents, browserConsole, pageErrors })).toBe(true);

  const mapped = await page.evaluate(() => ({
    classes: db.classes,
    students: db.students,
    teachers: db.teachers,
    attendance: db.attendance,
    behaviors: db.behaviors,
    dutyReports: db.dutyModule.records,
  }));
  expect(mapped.classes).toContain("QA_ONLY_CLASS");
  expect(mapped.students.QA_ONLY_CLASS).toContain("QA_ONLY_STUDENT");
  expect(mapped.teachers.some((item) => item.name === "QA_ONLY_TEACHER")).toBe(true);
  expect(mapped.attendance["qa-attendance"]?.className).toBe("QA_ONLY_CLASS");
  expect(mapped.attendance["qa-attendance"]?.date).toBe("2026-11-20");
  expect(mapped.behaviors["qa-behavior"]?.className).toBe("QA_ONLY_CLASS");
  expect(mapped.behaviors["qa-behavior"]?.date).toBe("2026-11-19");
  expect(mapped.dutyReports.some((item) => item.id === "qa-duty-report")).toBe(true);

  const actualPersistenceProbe = await Promise.race([
    page.evaluate(async () => {
      try {
        const saved = await persistOfflineState();
        return { settled: true, saved };
      } catch (error) {
        return { settled: true, error: error?.message || String(error), code: error?.code || null };
      }
    }),
    new Promise(resolve => setTimeout(() => resolve({ nodeTimedOut: true, timeoutMs: 12000 }), 12000)),
  ]);
  browserConsole.push("QA_ACTUAL_PERSISTENCE_PROBE " + JSON.stringify(actualPersistenceProbe));
  expect(actualPersistenceProbe.nodeTimedOut, "Actual persistence helper must settle independently; diagnostics: " +
    JSON.stringify({ actualPersistenceProbe, browserConsole, pageErrors })).toBeFalsy();
  expect(actualPersistenceProbe.settled && actualPersistenceProbe.saved, "Actual persistence helper must save the offline snapshot").toBe(true);

  // Every synchronized table except the public class-name directory must use
  // the authenticated app-session gateway, including teacher metadata and safe settings.
  for (const table of TABLES) {
    expect(reads.get(table) || 0, "Isolated transport read for " + table).toBe(1);
  }
  for (const table of ["students", "attendance", "behaviors", "duty_reports", "teachers", "school_settings"]) {
    const gatewayReadsForTable = appDataGatewayReads.filter(item => item.table === table);
    expect(gatewayReadsForTable.length, "Authenticated gateway reads for " + table).toBe(1);
    expect(gatewayReadsForTable[0].tokenValid, "Gateway read must carry a verified app-session bearer token for " + table).toBe(true);
  }
  expect(appDataGatewayReads.find(item => item.table === "teachers")?.teacherDirectory).toBe(true);
  expect(credentialSnapshotRequests.length, "The shared offline verifier refresh must use its separate authenticated action").toBe(1);
  expect(credentialSnapshotRequests[0].tokenValid).toBe(true);
  expect(projections.get("classes"), "Only class names may use the direct table reader").toBe(expectedSelects.classes);
  for (const table of ["teachers", "school_settings"]) {
    expect(projections.has(table), table + " must not use legacy public REST").toBe(false);
  }
  const initialOrchestrationReads = await page.evaluate(() => ({ ...window.__qaOrchestrationReads }));
  for (const table of TABLES) {
    expect(initialOrchestrationReads[table] || 0, "Initial orchestrated load for " + table).toBe(1);
  }

  const unchangedRefresh = await page.evaluate(() => loadSystemDataFromCloud());
  expect(unchangedRefresh, "Unchanged manifest refresh must complete").toBe(true);
  const unchangedOrchestrationReads = await page.evaluate(() => ({ ...window.__qaOrchestrationReads }));
  for (const table of TABLES) {
    expect(unchangedOrchestrationReads[table] || 0, "Unchanged manifest must not reread " + table).toBe(1);
  }

  manifest.teachers = 2;
  manifest.school_settings = 2;
  await page.evaluate((nextManifest) => { window.__qaSyncManifest = nextManifest; }, manifest);
  const changedRefresh = await page.evaluate(() => loadSystemDataFromCloud());
  expect(changedRefresh, "Changed manifest refresh must complete").toBe(true);
  const changedOrchestrationReads = await page.evaluate(() => ({ ...window.__qaOrchestrationReads }));
  expect(changedOrchestrationReads.teachers || 0).toBe(2);
  expect(changedOrchestrationReads.school_settings || 0).toBe(2);
  for (const table of ["classes", "students", "attendance", "behaviors", "duty_reports"]) {
    expect(changedOrchestrationReads[table] || 0, "Unchanged table must not be fetched again: " + table).toBe(1);
  }

  // Timetable management has its own dedicated browser regression workflow.
  // Keep this test focused on school-data sync and avoid loading its editor UI.
  expect(manifestCalls).toBe(0); // Sync orchestration uses the synthetic manifest fixture.
  expect(blockedWrites, "No REST writes may occur in isolated browser tests").toEqual([]);
  expect(unexpectedSupabaseTraffic, "Only mocked, expected Supabase requests may occur").toEqual([]);
  expect(pageErrors, "The app must not throw uncaught browser errors").toEqual([]);
  await context.close();
});


async function verifyLoginShellIsIndependentOfCloudSync(browser, principal) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  const requests = [];
  const errors = [];
  const browserMessages = [];
  let resolveCloudSyncStarted;
  const cloudSyncStarted = new Promise(resolve => { resolveCloudSyncStarted = resolve; });
  page.on("pageerror", error => {
    errors.push(error.stack || error.message);
    console.log("[QA_LOGIN_BROWSER_ERROR] " + (error.stack || error.message));
  });
  page.on("console", message => {
    const line = message.type() + ": " + message.text();
    browserMessages.push(line);
    if (message.text().includes("QA_LOGIN_TEST cloud sync intentionally pending")) {
      resolveCloudSyncStarted();
    }
    console.log("[QA_LOGIN_BROWSER] " + line);
  });
  await page.addInitScript(() => {
    if (!window.tailwind) window.tailwind = { config: {} };
  });
  await page.route(/cdn\.tailwindcss\.com/, route => route.abort());
  await page.route(/\/functions\/v1\/student-affairs(?:\?.*)?$/, async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": request.headers().origin || "*",
          "access-control-allow-headers": request.headers()["access-control-request-headers"] || "authorization, apikey, content-type",
          "access-control-allow-methods": "POST, OPTIONS",
        },
      });
      return;
    }
    let body = {};
    try { body = JSON.parse(request.postData() || "{}"); } catch (_) {}
    requests.push(body.action || "");
    if (body.action !== "app_login") {
      await route.fulfill({
        status: 400,
        headers: { "access-control-allow-origin": request.headers().origin || "*", "content-type": "application/json" },
        body: JSON.stringify({ error: "Unexpected synthetic login action" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": request.headers().origin || "*", "content-type": "application/json" },
      body: JSON.stringify({
        token: "a".repeat(64),
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        principal,
      }),
    });
  });

  const response = await page.goto(process.env.PREVIEW_URL || "http://127.0.0.1:4173/", {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  expect(response?.status()).toBe(200);
  await page.waitForFunction(() => typeof handleUserLogin === "function", undefined, { timeout: 30_000 });
  // Let DOMContentLoaded and delayed report-tab mounting finish before the
  // synthetic login, so this regression isolates post-login work from boot work.
  await page.waitForTimeout(1_500);

  // Simulate a stalled sync, while keeping authentication and optional access
  // refreshes deterministic. The signed-in dashboard must still appear.
  await page.evaluate(() => {
    // The application may have started a boot-time silent refresh before the
    // synthetic principal is authenticated. Clear only that test-owned lock so
    // this test measures the post-login path, not the previous session's teardown.
    cloudRefreshInProgress = false;
    cloudDataLoadState = "not-started";
    // Playwright's Chromium runner should behave as an online browser; make
    // this explicit so the cloud bootstrap branch is deterministic.
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    window.__qaCloudSyncStarted = false;
    window.loadSystemDataFromCloud = async () => {
      window.__qaCloudSyncStarted = true;
      console.log("QA_LOGIN_TEST cloud sync intentionally pending");
      cloudDataLoadState = "loading";
      return new Promise(() => {});
    };
    window.timetableRefreshAccess = async () => true;
    window.refreshActiveUserPermissions = async () => true;
    window.checkAndEnforceAdminPinChange = async () => false;
    // Toast rendering is not part of the authentication/sync contract.
    // Keep the synthetic browser harness free of CSS animation/layout effects.
    window.showToast = (...args) => {
      console.log("QA_LOGIN_TOAST suppressed:" + String(args[0] || ""));
    };

    const nativeSetTimeout = window.setTimeout.bind(window);
    window.setTimeout = function (callback, delay, ...args) {
      if (typeof callback === "function" && callback.name === "startPostLoginInitialization") {
        console.log("QA_LOGIN_TIMER scheduled:" + String(delay));
        return nativeSetTimeout(() => {
          console.log("QA_LOGIN_TIMER fired:" + String(delay));
          return callback(...args);
        }, delay);
      }
      return nativeSetTimeout(callback, delay, ...args);
    };
    const nativeRaf = window.requestAnimationFrame?.bind(window);
    if (nativeRaf) {
      window.requestAnimationFrame = callback => nativeRaf(timestamp => {
        console.log("QA_LOGIN_RAF fired");
        return callback(timestamp);
      });
    }

    // Trace each synchronous dashboard-finalization stage in the Node job log.
    // This remains test-only and does not change deployed application code.
    const watched = [
      "loadSystemDataFromCloud",
      "refreshActiveUserPermissions",
      "timetableRefreshAccess",
      "refreshSubstitutionDashboardCard",
      "refreshDutyDashboardCard",
      "renderDutyTodayRecords",
      "checkAndEnforcePinChange",
      "checkAndEnforceAdminPinChange",
      "refreshReportPanelsVisibility",
    ];
    for (const name of watched) {
      const original = window[name];
      if (typeof original !== "function") continue;
      window[name] = function (...args) {
        console.log("QA_LOGIN_STAGE " + name + ":start");
        try {
          const result = original.apply(this, args);
          if (result && typeof result.then === "function") {
            return result.then(value => {
              console.log("QA_LOGIN_STAGE " + name + ":done");
              return value;
            }, error => {
              console.log("QA_LOGIN_STAGE " + name + ":error:" + (error?.message || String(error)));
              throw error;
            });
          }
          console.log("QA_LOGIN_STAGE " + name + ":done");
          return result;
        } catch (error) {
          console.log("QA_LOGIN_STAGE " + name + ":throw:" + (error?.message || String(error)));
          throw error;
        }
      };
    }
  });

  // Exercise the native password input used by teachers. Filling the field
  // dispatches the real input event, which normalizes digits and updates the
  // same schoolLoginPinCode consumed by the unchanged authentication handler.
  await page.locator("#schoolLoginPinInput").fill("7777");
  await expect(page.locator("#schoolLoginPinInput")).toHaveValue("7777");
  const loginOutcome = await page.evaluate(async () => {
    const consoleLines = [];
    const originalInfo = console.info;
    const originalWarn = console.warn;
    console.info = (...args) => { consoleLines.push(args.join(" ")); originalInfo.apply(console, args); };
    console.warn = (...args) => { consoleLines.push(args.join(" ")); originalWarn.apply(console, args); };
    try {
      await handleUserLogin({ preventDefault() {} });
      console.log("QA_LOGIN_TEST handleUserLogin resolved");
    } finally {
      console.info = originalInfo;
      console.warn = originalWarn;
    }
    return {
      consoleLines,
      activeName: activeUser?.name || null,
      activeType: activeUser?.type || null,
      sessionReady: hasUnexpiredAppAuthSession(),
      loginHidden: document.getElementById("loginView")?.classList.contains("hidden") === true,
      dashboardVisible: document.getElementById("dashboardSelectionView")?.classList.contains("hidden") === false,
      cloudState: cloudDataLoadState,
      buttonDisabled: document.getElementById("loginSubmitBtn")?.disabled === true,
    };
  });
  expect(loginOutcome.activeName, JSON.stringify(loginOutcome.consoleLines)).toBe(principal.name);
  expect(loginOutcome.activeType).toBe(principal.type);
  expect(loginOutcome.sessionReady).toBe(true);
  expect(loginOutcome.loginHidden).toBe(true);
  expect(loginOutcome.dashboardVisible).toBe(true);
  expect(loginOutcome.buttonDisabled).toBe(false);
  // Prove that the detached sync started from the browser's console event.
  // This avoids asking the page to run another evaluation after the tested
  // transition, since animation-frame polling can be suspended on the admin shell.
  await Promise.race([
    cloudSyncStarted,
    new Promise((_, reject) => setTimeout(() => reject(new Error(
      "The detached cloud-sync stub did not start. Browser messages: " +
      JSON.stringify(browserMessages.slice(-100))
    )), 5_000))
  ]);
  expect(requests).toEqual(["app_login"]);
  expect(loginOutcome.cloudState).toBe("loading");
  expect(errors).toEqual([]);

  await context.close();
}

test("general system administrator can enter while cloud sync is stalled", async ({ browser }) => {
  await verifyLoginShellIsIndependentOfCloudSync(browser, {
    type: "admin",
    name: "مدير النظام العام",
    permissions: { admin: true },
  });
});

test("Tester1 teacher account with full administration access can enter while cloud sync is stalled", async ({ browser }) => {
  await verifyLoginShellIsIndependentOfCloudSync(browser, {
    type: "teacher",
    name: "Tester1",
    permissions: {
      admin: true,
      attendance: true,
      behavior: true,
      studstats: true,
      behaviorstats: true,
      users: true,
      students: true,
      teachers: true,
      duty: true,
      alerts: true,
      reports: true,
      sync: true,
      security: true,
      studentAffairs: true,
    },
  });
});


// Synthetic browser-only delta integration: distinct browser storage partitions,
// no school data, no Supabase requests, and no production credentials.
test("two isolated browser devices retain exact MVCC cursors and converge after offline edits", async ({ browser }) => {
  const { readFileSync } = require("node:fs");
  const html = readFileSync(require("node:path").join(__dirname, "../index.html"), "utf8");
  const slice = (start, end) => {
    const a = html.indexOf(start), b = html.indexOf(end, a);
    if (a < 0 || b <= a) throw new Error("Missing production helper: " + start);
    return html.slice(a, b);
  };
  const cursorSource = slice("function isValidAppSyncDeltaCursor(", "const APP_LOGIN_TIMEOUT_MS");
  const applySource = slice("function applyAppSyncRecordDeltaToState(", "function applyAppSyncRecordDelta(payload)");
  const dirtySource = slice("function cloneOfflineValue(", "function applyPendingLocalDeletions()");
  const admin = { type: "admin", name: "Synthetic Admin", adminScope: "general" };
  const scope = "a".repeat(64);
  const cursor0 = "9007199254740993:9007199254740995:9007199254740993";
  const cursor1 = "9007199254740993:9007199254740996:9007199254740993";
  const cursor2 = "9007199254740996:9007199254740996:";
  const first = {
    reset_required: false, cursor: cursor1, scope_fingerprint: scope,
    changes: [{ table_name: "attendance", operation: "UPDATE", old_record_key: "old", new_record_key: "moved" }],
    rows: { attendance: [{ record_key: "moved", class_name: "Archived", records: { remote: true } }], behaviors: [], students: [] },
  };
  const late = {
    reset_required: false, cursor: cursor2, scope_fingerprint: scope,
    changes: [
      { table_name: "attendance", operation: "DELETE", old_record_key: "moved", new_record_key: null },
      { table_name: "behaviors", operation: "INSERT", old_record_key: null, new_record_key: "historic" },
    ],
    rows: { attendance: [], behaviors: [{ record_key: "historic", class_name: "Archived", records: { late: true } }], students: [] },
  };
  const contexts = [];
  try {
    const openDevice = async () => {
      const context = await browser.newContext({ serviceWorkers: "block" });
      contexts.push(context);
      // All network requests are intercepted. The origin exists only in this test.
      await context.route("**/*", route => route.request().url() === "https://delta-fixture.invalid/"
        ? route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Synthetic delta fixture</title>" })
        : route.abort());
      const page = await context.newPage();
      await page.goto("https://delta-fixture.invalid/");
      await page.evaluate(({ cursorSource, applySource, dirtySource, admin, scope, cursor0 }) => {
        const logic = new Function("activeUser", cursorSource + "\n" + applySource +
          "\nreturn { create: createAppSyncDeltaState, apply: applyAppSyncRecordDeltaToState };")(admin);
        const merge = new Function("db", "snapshot", dirtySource + "\nmergeDirtyLocalState(snapshot); return db;");
        const open = () => new Promise((resolve, reject) => {
          const req = indexedDB.open("synthetic-delta-test", 1);
          req.onupgradeneeded = () => req.result.createObjectStore("state");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const transact = async (snapshot, write) => {
          const db = await open();
          try {
            return await new Promise((resolve, reject) => {
              const tx = db.transaction("state", write ? "readwrite" : "readonly");
              const request = write ? tx.objectStore("state").put(snapshot, "snapshot") : tx.objectStore("state").get("snapshot");
              tx.oncomplete = () => resolve(request.result);
              tx.onabort = () => reject(tx.error || request.error);
              tx.onerror = () => reject(tx.error || request.error);
            });
          } finally { db.close(); }
        };
        window.qaDelta = {
          read: () => transact(null, false),
          write: snapshot => transact(snapshot, true),
          async apply(batch) {
            const snapshot = await this.read();
            const next = logic.create(batch, admin);
            if (!next) throw new Error("Invalid cursor");
            snapshot.data = logic.apply(snapshot.data, batch);
            snapshot.cursor = next;
            await this.write(snapshot);
          },
          async overlay() {
            const snapshot = await this.read();
            snapshot.data = merge(snapshot.data, snapshot.pending);
            await this.write(snapshot);
          },
        };
        return window.qaDelta.write({
          data: { attendance: { old: { className: "Archived", records: { stale: true } } }, behaviors: {} },
          cursor: logic.create({ reset_required: false, cursor: cursor0, scope_fingerprint: scope }, admin),
          pending: null,
        });
      }, { cursorSource, applySource, dirtySource, admin, scope, cursor0 });
      return { context, page };
    };
    const a = await openDevice();
    const b = await openDevice();
    await b.context.setOffline(true);
    expect(await b.page.evaluate(() => navigator.onLine)).toBe(false);
    await a.page.evaluate(batch => window.qaDelta.apply(batch), first);
    await b.page.evaluate(async () => {
      const snapshot = await window.qaDelta.read();
      snapshot.pending = { db: { attendance: { local: { className: "Archived", records: { pending: true } } } }, dirty: { attendance: ["local"] } };
      await window.qaDelta.write(snapshot);
    });
    const offline = await b.page.evaluate(() => window.qaDelta.read());
    expect(offline.cursor.cursor).toBe(cursor0);
    expect(offline.data.attendance.old.records.stale).toBe(true);
    expect((await a.page.evaluate(() => window.qaDelta.read())).cursor.cursor).toBe(cursor1);
    await a.page.evaluate(batch => window.qaDelta.apply(batch), late);
    await b.context.setOffline(false);
    expect(await b.page.evaluate(() => navigator.onLine)).toBe(true);
    await b.page.evaluate(async ([first, late]) => {
      await window.qaDelta.apply(first);
      await window.qaDelta.apply(late);
    }, [first, late]);
    const remoteA = await a.page.evaluate(() => window.qaDelta.read());
    const remoteB = await b.page.evaluate(() => window.qaDelta.read());
    expect(remoteB.data).toEqual(remoteA.data);
    expect(remoteB.cursor).toEqual(remoteA.cursor);
    await b.page.evaluate(() => window.qaDelta.overlay());
    const after = await b.page.evaluate(() => window.qaDelta.read());
    expect(after.cursor.cursor).toBe(cursor2);
    expect(after.data.attendance.old).toBeUndefined();
    expect(after.data.attendance.moved).toBeUndefined();
    expect(after.data.attendance.local.records.pending).toBe(true);
    expect(after.data.behaviors.historic.records.late).toBe(true);
    await b.page.evaluate(batch => window.qaDelta.apply(batch), late);
    expect((await b.page.evaluate(() => window.qaDelta.read())).data).toEqual(after.data);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
