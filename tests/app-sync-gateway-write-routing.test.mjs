import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const edge = fs.readFileSync(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");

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

test("only non-credential roster, record, and explicitly allowlisted settings use the authenticated gateway", () => {
  const writer = createWriter();
  assert.deepEqual(
    Array.from(writer.APP_DATA_GATEWAY_WRITE_TABLES).sort(),
    ["attendance", "behaviors", "classes", "school_settings", "students"]
  );
  assert.deepEqual(
    Array.from(writer.APP_DATA_GATEWAY_WRITE_SETTING_KEYS).sort(),
    ["custom_categories", "duty_module"]
  );
  assert.equal(writer.shouldUseAppDataGatewayForTable("school_settings"), true);
  assert.equal(writer.shouldUseAppDataGatewayForTable("classes"), true);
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
    ["school_settings", "key", [{ key: "custom_categories", value: ["مهارات رقمية"] }, { key: "duty_module", value: { graceMinutes: 5 } }]]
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

test("teacher credentials and duty reports remain outside the generic writer", async () => {
  const writer = createWriter();
  await writer.robustUpsert("teachers", [{ name: "Teacher A", pin_hash: "hash", pin_salt: "salt" }], "name");
  await writer.robustUpsert("duty_reports", [{ id: "d1", reported_by: "Teacher A" }], "id");
  assert.equal(writer.gatewayCalls.length, 0);
  assert.deepEqual(writer.directCalls.map(call => call.table), ["teachers", "duty_reports"]);
});

test("admin PIN sync uses its dedicated authenticated server action and never direct REST", () => {
  const pinStart = html.indexOf("if (syncDirty.admin_pin)");
  const categoriesStart = html.indexOf("if (syncDirty.custom_categories)", pinStart);
  assert.ok(pinStart >= 0 && categoriesStart > pinStart, "Dedicated admin PIN sync block must remain present");
  const pinSync = html.slice(pinStart, categoriesStart);
  assert.match(pinSync, /action:\\s*['"]admin_update_admin_pin['"]/);
  assert.match(pinSync, /appAuthRequest\\(/);
  assert.doesNotMatch(pinSync, /sb\\.from\\(['"]school_settings['"]\\)/);
  assert.match(pinSync, /clearSyncedDirtyFlag\\(['"]admin_pin['"]/);

  const routeStart = edge.indexOf('if (body?.action === "admin_update_admin_pin")');
  const routeEnd = edge.indexOf('if (body?.action === "app_data_gateway_read")', routeStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, "Dedicated admin PIN server route must exist");
  assert.match(edge.slice(routeStart, routeEnd), /handleAdminPinWrite/);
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
