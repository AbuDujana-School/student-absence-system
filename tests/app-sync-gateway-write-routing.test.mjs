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
    return { ok: true, table: body.table, saved_count: body.rows.length };
  };
  const factory = new Function(
    "activeUser",
    "appAuthSession",
    "readAppAuthToken",
    "appAuthRequest",
    "sb",
    "console",
    writerSource + "\nreturn { APP_DATA_GATEWAY_WRITE_TABLES, APP_DATA_GATEWAY_WRITE_SETTING_KEYS, appDataGatewayUpsert, shouldUseAppDataGatewayForTable, robustUpsert }; "
  );
  const api = factory(
    options.activeUser === undefined
      ? { type: "admin", adminScope: "general", name: "مدير النظام العام" }
      : options.activeUser,
    options.session === undefined ? { token: "a".repeat(64) } : options.session,
    () => options.storedToken || "",
    appAuthRequest,
    sb,
    { error() {}, warn() {}, info() {} }
  );
  return { ...api, gatewayCalls, directCalls };
}

test("roster, records, teacher profiles, duty reports, and allowlisted settings use the authenticated gateway", () => {
  const writer = createWriter();
  assert.deepEqual(
    Array.from(writer.APP_DATA_GATEWAY_WRITE_TABLES).sort(),
    ["attendance", "behaviors", "classes", "duty_reports", "school_settings", "students", "teachers"]
  );
  assert.deepEqual(
    Array.from(writer.APP_DATA_GATEWAY_WRITE_SETTING_KEYS).sort(),
    ["custom_categories", "duty_module"]
  );
  assert.equal(writer.shouldUseAppDataGatewayForTable("school_settings"), true);
  assert.equal(writer.shouldUseAppDataGatewayForTable("classes"), true);
  for (const protectedTable of ["teachers", "duty_reports"]) {
    assert.equal(writer.APP_DATA_GATEWAY_WRITE_TABLES.has(protectedTable), true);
  }
});

test("all allowlisted school-data writes use the authenticated app session and preserve chunking", async () => {
  const writer = createWriter();
  const cases = [
    ["classes", "name", [{ name: "5/1" }, { name: "5/2" }]],
    ["students", "class_name,student_name", [{ class_name: "5/1", student_name: "Student A" }, { class_name: "5/1", student_name: "Student B" }]],
    ["attendance", "record_key", [{ record_key: "a1", class_name: "5/1", teacher_name: "Teacher A" }, { record_key: "a2", class_name: "5/1", teacher_name: "Teacher A" }]],
    ["behaviors", "record_key", [{ record_key: "b1", class_name: "5/1", teacher_name: "Teacher A" }, { record_key: "b2", class_name: "5/1", teacher_name: "Teacher A" }]],
    ["teachers", "name", [{ name: "Teacher A", role: "teacher", permissions: { attendance: true }, pin_hash: "a".repeat(64), pin_salt: "b".repeat(32) }]],
    ["duty_reports", "id", [{ id: "d1", date_str: "2026-12-29", day_num: "الثلاثاء", period: 1, class_name: "9/1", reported_by: "Teacher A", status: "pending" }]],
    ["school_settings", "key", [{ key: "custom_categories", value: ["مهارات رقمية"] }, { key: "duty_module", value: { graceMinutes: 5 } }]]
  ];
  for (const [table, conflict, rows] of cases) {
    await writer.robustUpsert(table, rows, conflict, 1);
  }
  assert.equal(writer.gatewayCalls.length, 12);
  assert.equal(writer.directCalls.length, 0);
  for (const call of writer.gatewayCalls) {
    assert.equal(call.body.action, "app_data_gateway_write");
    assert.equal(typeof call.token, "string");
    assert.equal(call.token.length, 64);
    assert.equal(call.body.rows.length, 1);
    assert.ok(["classes", "students", "attendance", "behaviors", "teachers", "duty_reports", "school_settings"].includes(call.body.table));
  }
});

test("delegated administrators retain existing duty and category settings while generic PIN writes stay blocked", async () => {
  const additionalAdmin = createWriter({
    activeUser: {
      type: "admin",
      adminScope: "additional",
      name: "مدير إضافي",
      permissions: { teachers: true, dutyManagement: true }
    }
  });
  assert.equal(additionalAdmin.shouldUseAppDataGatewayForTable("school_settings"), false);
  await additionalAdmin.robustUpsert("school_settings", [{
    key: "custom_categories", value: ["مهارات رقمية"]
  }], "key");
  await additionalAdmin.robustUpsert("school_settings", [{
    key: "duty_module", value: { graceMinutes: 5 }
  }], "key");
  assert.equal(additionalAdmin.gatewayCalls.length, 0);
  assert.deepEqual(additionalAdmin.directCalls.map(call => call.table), ["school_settings", "school_settings"]);

  const delegatedTeacher = createWriter({
    activeUser: {
      type: "teacher",
      name: "مدير مفوض",
      permissions: { admin: true, teachers: true, dutyManagement: true }
    }
  });
  assert.equal(delegatedTeacher.shouldUseAppDataGatewayForTable("school_settings"), false);
  await delegatedTeacher.robustUpsert("school_settings", [{
    key: "duty_module", value: { graceMinutes: 10 }
  }], "key");
  assert.deepEqual(delegatedTeacher.directCalls.map(call => call.table), ["school_settings"]);

  for (const writer of [additionalAdmin, delegatedTeacher]) {
    await assert.rejects(
      writer.robustUpsert("school_settings", [{
        key: "admin_pin", value: { hash: "must-not-leave", salt: "must-not-leave" }
      }], "key"),
      /مفتاح إعدادات المدرسة غير مفعّل/
    );
  }
  assert.deepEqual(additionalAdmin.directCalls.map(call => call.table), ["school_settings", "school_settings"]);
  assert.deepEqual(delegatedTeacher.directCalls.map(call => call.table), ["school_settings"]);
});

test("teacher profiles and duty reports use the authenticated gateway while administrator PIN uses a dedicated server action", async () => {
  const writer = createWriter();
  await writer.robustUpsert("teachers", [{
    name: "Teacher A", role: "teacher", permissions: { attendance: true },
    pin_hash: "a".repeat(64), pin_salt: "b".repeat(32)
  }], "name");
  await writer.robustUpsert("duty_reports", [{
    id: "d1", date_str: "2026-12-29", day_num: "الثلاثاء", period: 1,
    class_name: "9/1", reported_by: "Teacher A", status: "pending"
  }], "id");
  assert.equal(writer.gatewayCalls.length, 2);
  assert.deepEqual(writer.gatewayCalls.map(call => call.body.table), ["teachers", "duty_reports"]);
  assert.equal(writer.directCalls.length, 0);

  const pinSyncStart = html.indexOf("if (syncDirty.admin_pin)");
  const categoriesStart = html.indexOf("if (syncDirty.custom_categories)", pinSyncStart);
  assert.ok(pinSyncStart >= 0 && categoriesStart > pinSyncStart, "Dedicated admin PIN sync block must remain present");
  const pinSync = html.slice(pinSyncStart, categoriesStart);
  assert.ok(pinSync.includes("action: 'admin_pin_sync'"), "Admin PIN synchronization must use its dedicated server action");
  assert.ok(!pinSync.includes("sb.from"), "Admin PIN must never be written through public PostgREST");
  assert.ok(!pinSync.includes("robustUpsert"), "Admin PIN must never be passed to the generic writer");

  const pinActionStart = html.indexOf("async function saveNewAdminPin()");
  const pinActionEnd = html.indexOf("async function executeFullReset()", pinActionStart);
  const pinAction = html.slice(pinActionStart, pinActionEnd);
  assert.ok(pinAction.includes("action: 'admin_rotate_pin'"), "Manual PIN rotation must verify the current PIN on the server");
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
