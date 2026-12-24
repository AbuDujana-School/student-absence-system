import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const sourceStart = html.indexOf("const APP_DATA_GATEWAY_READ_TABLES = new Set(");
const sourceEnd = html.indexOf("/* ============ Duty helpers ============ */", sourceStart);
assert.ok(sourceStart >= 0 && sourceEnd > sourceStart, "Could not locate authenticated school-data read helpers");
const readerSource = html.slice(sourceStart, sourceEnd);

const APP_SYNC_TABLES = [
  "classes",
  "students",
  "teachers",
  "attendance",
  "behaviors",
  "school_settings",
  "duty_reports",
];

function createReader(activeUser, options = {}) {
  const gatewayCalls = [];
  const directCalls = [];
  const appAuthRequest = async (body, token) => {
    gatewayCalls.push({ body, token });
    if (options.gatewayError) throw options.gatewayError;
    if (options.respond) return options.respond(body);
    return { rows: [], next_offset: null };
  };
  const api = new Function(
    "APP_SYNC_TABLES",
    "activeUser",
    "appAuthSession",
    "readAppAuthToken",
    "appAuthRequest",
    "isGeneralAdminUser",
    "isAdminRecordsCenterScopedAccess",
    "XMLHttpRequest",
    "console",
    readerSource + "\nreturn { APP_DATA_GATEWAY_READ_TABLES, canReadAppDataGatewayTable, fetchAllPaginated };"
  )(
    APP_SYNC_TABLES,
    activeUser,
    options.session === undefined ? { token: "a".repeat(64) } : options.session,
    () => options.storedToken || "",
    appAuthRequest,
    user => user?.type === "admin" &&
      (user.adminScope === "general" || user.name === "مدير النظام العام"),
    () => false,
    function ForbiddenPublicXhr() {
      directCalls.push("public-rest");
      throw new Error("Public REST must never be used for duty report reads");
    },
    { info() {}, warn() {}, error() {} }
  );
  return { ...api, gatewayCalls, directCalls };
}

test("duty_reports is allowlisted and paginated through the authenticated app-session read gateway", async () => {
  const admin = { type: "admin", adminScope: "general", name: "مدير النظام العام" };
  const rows = [
    { id: "d1", reported_by: "Teacher A" },
    { id: "d2", reported_by: "Teacher B" },
    { id: "d3", reported_by: "Teacher C" }
  ];
  const reader = createReader(admin, {
    respond(body) {
      if (body.offset === 0) return { rows: rows.slice(0, 2), next_offset: 2 };
      if (body.offset === 2) return { rows: rows.slice(2), next_offset: null };
      throw new Error("Unexpected duty report page offset");
    }
  });

  assert.equal(reader.APP_DATA_GATEWAY_READ_TABLES.has("duty_reports"), true);
  assert.equal(reader.canReadAppDataGatewayTable("duty_reports"), true);
  assert.deepEqual(await reader.fetchAllPaginated("duty_reports", "*", 2), rows);
  assert.deepEqual(reader.gatewayCalls.map(call => call.body.offset), [0, 2]);
  assert.ok(reader.gatewayCalls.every(call => call.body.action === "app_data_gateway_read"));
  assert.ok(reader.gatewayCalls.every(call => call.body.table === "duty_reports"));
  assert.ok(reader.gatewayCalls.every(call => call.token === "a".repeat(64)));
  assert.deepEqual(reader.directCalls, []);
});

test("general administrator and additional duty manager retain schoolwide duty-log reads", async () => {
  const users = [
    { type: "admin", adminScope: "general", name: "مدير النظام العام" },
    { type: "admin", adminScope: "additional", name: "مدير إضافي", permissions: { dutyManagement: true } },
    { type: "teacher", name: "مدير مفوض", permissions: { admin: true, additionalAdmin: false } },
    { type: "custom", name: "مستخدم مناوبة", permissions: { dutyManagement: true } }
  ];

  for (const user of users) {
    const reader = createReader(user);
    assert.equal(reader.canReadAppDataGatewayTable("duty_reports"), true, user.name);
    await reader.fetchAllPaginated("duty_reports");
    assert.equal(reader.gatewayCalls.length, 1, user.name);
    assert.deepEqual(reader.directCalls, [], user.name);
  }
});

test("a teacher with a duty assignment can read through the gateway; own-report scope remains server-enforced", async () => {
  const assignedTeacher = createReader({
    type: "teacher",
    name: "Teacher A",
    permissions: { duty: true, dutyToday: false }
  });
  const weeklyReporter = createReader({
    type: "teacher",
    name: "Teacher B",
    permissions: { duty: false, dutyToday: true }
  });

  for (const reader of [assignedTeacher, weeklyReporter]) {
    assert.equal(reader.canReadAppDataGatewayTable("duty_reports"), true);
    await reader.fetchAllPaginated("duty_reports");
    assert.equal(reader.gatewayCalls.length, 1);
    assert.equal(reader.gatewayCalls[0].body.table, "duty_reports");
    assert.deepEqual(reader.directCalls, []);
  }
});

test("users without duty-log scope receive no rows and never fall through to public REST", async () => {
  const users = [
    { type: "custom", name: "Custom Viewer", permissions: { duty: true } },
    { type: "admin", adminScope: "additional", name: "No Duty Grant", permissions: { admin: true, dutyManagement: false } },
    { type: "teacher", name: "Teacher Not Assigned", permissions: { duty: false, dutyToday: false } }
  ];

  for (const user of users) {
    const reader = createReader(user);
    assert.equal(reader.canReadAppDataGatewayTable("duty_reports"), false, user.name);
    assert.deepEqual(await reader.fetchAllPaginated("duty_reports"), [], user.name);
    assert.equal(reader.gatewayCalls.length, 0, user.name);
    assert.deepEqual(reader.directCalls, [], user.name);
  }
});

test("an authorized duty reader without an app session fails closed without public REST fallback", async () => {
  const reader = createReader(
    { type: "admin", adminScope: "general", name: "مدير النظام العام" },
    { session: null }
  );
  await assert.rejects(
    reader.fetchAllPaginated("duty_reports"),
    /انتهت جلسة الدخول الآمنة/
  );
  assert.equal(reader.gatewayCalls.length, 0);
  assert.deepEqual(reader.directCalls, []);
});

test("a gateway denial is not retried through the public PostgREST role", async () => {
  const reader = createReader(
    { type: "admin", adminScope: "general", name: "مدير النظام العام" },
    { gatewayError: Object.assign(new Error("Forbidden"), { status: 403 }) }
  );
  await assert.rejects(reader.fetchAllPaginated("duty_reports"), /Forbidden/);
  assert.equal(reader.gatewayCalls.length, 1);
  assert.deepEqual(reader.directCalls, []);
});


test("shared-device offline duty snapshots remain scoped to the active user's existing UI permissions", () => {
  const todayStart = html.indexOf("function renderDutyTodayRecords()");
  const reviewStart = html.indexOf("function renderDutyAdminReview()", todayStart);
  const reviewEnd = html.indexOf("async function updateDutyRecordStatus", reviewStart);
  const exportStart = html.indexOf("function exportDutyReportsCSV()", reviewEnd);
  const exportEnd = html.indexOf("\n}", exportStart);
  assert.ok(todayStart >= 0 && reviewStart > todayStart && reviewEnd > reviewStart && exportStart > reviewEnd);

  const todayView = html.slice(todayStart, reviewStart);
  assert.ok(todayView.includes("canManageDuty(activeUser)"), "Today's duty list must preserve manager scope");
  assert.ok(todayView.includes("(isA || r.reportedBy === activeUser?.name)"), "Teachers must see only their own cached duty reports");

  const reviewView = html.slice(reviewStart, reviewEnd);
  assert.ok(reviewView.includes("if (!canManageDuty(activeUser))"), "The complete cached review log must stay manager-only");
  assert.ok(reviewView.indexOf("if (!canManageDuty(activeUser))") < reviewView.indexOf("const d = dutyData()"), "Unauthorized users must be rejected before reading the cached review list");

  const exportView = html.slice(exportStart, exportEnd);
  assert.ok(exportView.includes("if (!canManageDuty(activeUser))"), "Cached duty exports must remain manager-only");
});
