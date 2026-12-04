import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

const writeStart = html.indexOf("const APP_DATA_GATEWAY_WRITE_TABLES = new Set([");
const writeEnd = html.indexOf("\nasync function fetchAllPaginated(", writeStart);
assert.ok(writeStart >= 0 && writeEnd > writeStart, "Authenticated sync writer block must exist");
const writerSource = html.slice(writeStart, writeEnd);

function createWriter(options = {}) {
  const gatewayCalls = [];
  const directCalls = [];
  const sb = {
    from(table) {
      return {
        async upsert(rows, config) {
          directCalls.push({ table, rows, config });
          return { error: options.databaseError || null };
        }
      };
    }
  };
  const appAuthRequest = async (body, token) => {
    gatewayCalls.push({ body, token });
    if (options.gatewayError) throw options.gatewayError;
    if (options.gatewayResponse) return options.gatewayResponse(body);
    if (body.action === "app_change_own_pin") {
      return {
        ok: true,
        token: "b".repeat(64),
        principal: options.activeUser,
        expires_at: "2099-01-01T00:00:00.000Z"
      };
    }
    return {
      ok: true,
      ...(body.table ? { table: body.table } : {}),
      ...(Array.isArray(body.rows) ? { saved_count: body.rows.length } : {})
    };
  };
  const factory = new Function(
    "appAuthSession",
    "readAppAuthToken",
    "appAuthRequest",
    "sb",
    "console",
    "activeUser",
    "saveAppAuthSession",
    writerSource + "\nreturn { APP_DATA_GATEWAY_WRITE_TABLES, appDataGatewayUpsert, robustUpsert };"
  );
  const api = factory(
    options.session === undefined ? { token: "a".repeat(64) } : options.session,
    () => options.storedToken || "",
    appAuthRequest,
    sb,
    { error() {}, warn() {}, info() {} },
    options.activeUser ?? null,
    () => {}
  );
  return { ...api, gatewayCalls, directCalls };
}

test("only allowlisted non-credential school tables are routed through the authenticated write gateway", () => {
  const writer = createWriter();
  assert.deepEqual(
    Array.from(writer.APP_DATA_GATEWAY_WRITE_TABLES).sort(),
    ["attendance", "behaviors", "classes", "school_settings", "students"]
  );
  for (const excluded of ["teachers", "duty_reports"]) {
    assert.equal(writer.APP_DATA_GATEWAY_WRITE_TABLES.has(excluded), false);
  }
});

test("all allowlisted school-data writes use the authenticated app session and preserve chunking", async () => {
  const writer = createWriter();
  const cases = [
    ["classes", "name", [{ name: "5/1" }, { name: "5/2" }]],
    ["students", "class_name,student_name", [{ class_name: "5/1", student_name: "Student A" }, { class_name: "5/1", student_name: "Student B" }]],
    ["attendance", "record_key", [{ record_key: "a1", class_name: "5/1", teacher_name: "Teacher A" }, { record_key: "a2", class_name: "5/1", teacher_name: "Teacher A" }]],
    ["behaviors", "record_key", [{ record_key: "b1", class_name: "5/1", teacher_name: "Teacher A" }, { record_key: "b2", class_name: "5/1", teacher_name: "Teacher A" }]],
    ["school_settings", "key", [{ key: "custom_categories", value: [] }, { key: "duty_module", value: {} }]]
  ];
  for (const [table, conflict, rows] of cases) {
    await writer.robustUpsert(table, rows, conflict, 1);
  }
  assert.equal(writer.gatewayCalls.length, 10);
  assert.equal(writer.directCalls.length, 0);
  for (const call of writer.gatewayCalls) {
    assert.equal(call.body.action, "app_data_gateway_write");
    assert.equal(typeof call.token, "string");
    assert.equal(call.token.length, 64);
    assert.equal(call.body.rows.length, 1);
    assert.ok(["classes", "students", "attendance", "behaviors", "school_settings"].includes(call.body.table));
  }
});

test("credential and duty-report writes use dedicated authenticated actions while safe settings use the gateway", async () => {
  const writer = createWriter({ activeUser: { type: "teacher", name: "Teacher A", permissions: {} } });
  await writer.robustUpsert("teachers", [{ name: "Teacher A", pin_hash: "hash", pin_salt: "salt" }], "name");
  await writer.robustUpsert("teachers", [{ name: "Teacher B", pin_hash: "hash-b", pin_salt: "salt-b" }], "name");
  await writer.robustUpsert("school_settings", [{ key: "custom_categories", value: [] }], "key");
  await writer.robustUpsert("duty_reports", [{ id: "d1", reported_by: "Teacher A" }], "id");

  const dataGatewayCalls = writer.gatewayCalls.filter(call => call.body.action === "app_data_gateway_write");
  assert.deepEqual(dataGatewayCalls.map(call => call.body.table), ["school_settings"]);
  assert.deepEqual(
    writer.gatewayCalls.map(call => call.body.action),
    ["app_change_own_pin", "app_sync_beneficiaries", "app_data_gateway_write", "app_duty_report_upsert"]
  );
  assert.equal(writer.directCalls.length, 0);
  assert.ok(writer.gatewayCalls.every(call => typeof call.token === "string" && call.token.length === 64));
  assert.ok(html.includes('action: "admin_change_system_pin"'),
    "Administrator PIN updates must use the dedicated authenticated action");
});

test("gateway denial never falls back to public direct REST writes", async () => {
  const writer = createWriter({ gatewayError: Object.assign(new Error("Forbidden"), { status: 403 }) });
  await assert.rejects(
    writer.robustUpsert("attendance", [{ record_key: "a1", class_name: "5/1", teacher_name: "Teacher A" }], "record_key"),
    /Forbidden/
  );
  assert.equal(writer.gatewayCalls.length, 1);
  assert.equal(writer.directCalls.length, 0);
});

test("missing secure session and wrong conflict targets fail closed before any write", async () => {
  const noSession = createWriter({ session: null });
  await assert.rejects(
    noSession.robustUpsert("attendance", [{ record_key: "a1", class_name: "5/1", teacher_name: "Teacher A" }], "record_key"),
    /انتهت جلسة الدخول الآمنة/
  );
  assert.equal(noSession.gatewayCalls.length, 0);
  assert.equal(noSession.directCalls.length, 0);

  const wrongConflict = createWriter();
  await assert.rejects(
    wrongConflict.robustUpsert("students", [{ class_name: "5/1", student_name: "Student A" }], "student_name"),
    /مفتاح حفظ جدول المدرسة غير مطابق/
  );
  assert.equal(wrongConflict.gatewayCalls.length, 0);
  assert.equal(wrongConflict.directCalls.length, 0);
});

test("unknown sync tables fail closed instead of reaching public REST", async () => {
  const writer = createWriter();
  await assert.rejects(
    writer.robustUpsert("unreviewed_future_table", [{ id: "x1" }], "id"),
    /لا يوجد مسار مزامنة آمن معتمد/
  );
  assert.equal(writer.gatewayCalls.length, 0);
  assert.equal(writer.directCalls.length, 0);
});

test("gateway response must confirm the exact table and saved row count", async () => {
  const wrongCount = createWriter({
    gatewayResponse: body => ({ ok: true, table: body.table, saved_count: body.rows.length + 1 })
  });
  await assert.rejects(
    wrongCount.robustUpsert("classes", [{ name: "5/1" }], "name"),
    /لم يؤكد الخادم اكتمال حفظ بيانات المدرسة/
  );
  assert.equal(wrongCount.directCalls.length, 0);
});
