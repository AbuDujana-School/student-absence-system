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
    if (body.action === "app_data_gateway_write") {
      return { ok: true, table: body.table, saved_count: body.rows.length };
    }
    return { ok: true, result: { saved: true } };
  };
  const fetchAllPaginated = async (table, columns) => {
    gatewayCalls.push({ tableRead: table, columns });
    if (table !== "teachers") throw new Error("Unexpected directory read: " + table);
    return options.serverTeachers || [];
  };
  const canReadTeacherDirectory = (user) => {
    const permissions = user?.permissions || {};
    return (user?.type === "admin" && user.adminScope === "general") ||
      (user?.type === "teacher" && permissions.admin === true && permissions.additionalAdmin !== true) ||
      (user?.type === "admin" && user.adminScope === "additional" && (permissions.teachers === true || permissions.users === true)) ||
      (user?.type === "custom" && (permissions.teachers === true || permissions.users === true));
  };
  const factory = new Function(
    "activeUser",
    "appAuthSession",
    "readAppAuthToken",
    "appAuthRequest",
    "fetchAllPaginated",
    "canReadTeacherDirectory",
    "sb",
    "console",
    writerSource + "\nreturn { APP_DATA_GATEWAY_WRITE_TABLES, APP_DATA_GATEWAY_WRITE_SETTING_KEYS, appDataGatewayUpsert, syncBeneficiaryDirectoryRows, shouldUseAppDataGatewayForTable, robustUpsert }; "
  );
  const api = factory(
    options.activeUser === undefined
      ? { type: "admin", adminScope: "general", name: "مدير النظام العام" }
      : options.activeUser,
    options.session === undefined ? { token: "a".repeat(64) } : options.session,
    () => options.storedToken || "",
    appAuthRequest,
    fetchAllPaginated,
    canReadTeacherDirectory,
    sb,
    { error() {}, warn() {}, info() {} }
  );
  return { ...api, gatewayCalls, directCalls };
}

test("only non-credential roster, record, and explicitly allowlisted settings use the authenticated gateway", () => {
  const writer = createWriter();
  assert.deepEqual(
    Array.from(writer.APP_DATA_GATEWAY_WRITE_TABLES).sort(),
    ["attendance", "behaviors", "classes", "duty_reports", "school_settings", "students"]
  );
  assert.deepEqual(
    Array.from(writer.APP_DATA_GATEWAY_WRITE_SETTING_KEYS).sort(),
    ["custom_categories", "duty_module"]
  );
  assert.equal(writer.shouldUseAppDataGatewayForTable("school_settings"), true);
  assert.equal(writer.shouldUseAppDataGatewayForTable("duty_reports"), true);
  assert.equal(writer.shouldUseAppDataGatewayForTable("classes"), true);
  assert.equal(writer.APP_DATA_GATEWAY_WRITE_TABLES.has("teachers"), false);
});

test("all allowlisted school-data writes use the authenticated app session and preserve chunking", async () => {
  const writer = createWriter();
  const cases = [
    ["classes", "name", [{ name: "5/1" }, { name: "5/2" }]],
    ["students", "class_name,student_name", [{ class_name: "5/1", student_name: "Student A" }, { class_name: "5/1", student_name: "Student B" }]],
    ["attendance", "record_key", [{ record_key: "a1", class_name: "5/1", teacher_name: "Teacher A" }, { record_key: "a2", class_name: "5/1", teacher_name: "Teacher A" }]],
    ["behaviors", "record_key", [{ record_key: "b1", class_name: "5/1", teacher_name: "Teacher A" }, { record_key: "b2", class_name: "5/1", teacher_name: "Teacher A" }]],
    ["school_settings", "key", [{ key: "custom_categories", value: ["مهارات رقمية"] }, { key: "duty_module", value: { graceMinutes: 5 } }]],
    ["duty_reports", "id", [{
      id: "d1", date_str: "2026-12-03", day_num: "الأربعاء", period: 1,
      class_name: "5/1", subject: null, teacher_name: null, reported_by: "Teacher A",
      status: "pending", reviewed_by: null, reviewed_at: null, created_at: "2026-12-03T07:30:00.000Z"
    }]]
  ];
  for (const [table, conflict, rows] of cases) {
    await writer.robustUpsert(table, rows, conflict, 1);
  }
  assert.equal(writer.gatewayCalls.filter(call => call.body && call.body.action === "app_data_gateway_write").length, 11);
  assert.equal(writer.directCalls.length, 0);
  for (const call of writer.gatewayCalls) {
    assert.equal(call.body.action, "app_data_gateway_write");
    assert.equal(typeof call.token, "string");
    assert.equal(call.token.length, 64);
    assert.equal(call.body.rows.length, 1);
    assert.ok(["classes", "students", "attendance", "behaviors", "school_settings", "duty_reports"].includes(call.body.table));
  }
});

test("delegated administrators route duty settings and categories through the authenticated gateway", async () => {
  const additionalAdmin = createWriter({
    activeUser: {
      type: "admin",
      adminScope: "additional",
      name: "مدير إضافي",
      permissions: { teachers: true, dutyManagement: true }
    }
  });
  assert.equal(additionalAdmin.shouldUseAppDataGatewayForTable("school_settings"), true);
  await additionalAdmin.robustUpsert("school_settings", [{
    key: "custom_categories", value: ["مهارات رقمية"]
  }], "key");
  await additionalAdmin.robustUpsert("school_settings", [{
    key: "duty_module", value: { graceMinutes: 5 }
  }], "key");
  assert.equal(additionalAdmin.gatewayCalls.filter(call => call.body && call.body.action === "app_data_gateway_write").length, 2);
  assert.equal(additionalAdmin.directCalls.length, 0);

  const delegatedTeacher = createWriter({
    activeUser: {
      type: "teacher",
      name: "مدير مفوض",
      permissions: { admin: true, teachers: true, dutyManagement: true }
    }
  });
  assert.equal(delegatedTeacher.shouldUseAppDataGatewayForTable("school_settings"), true);
  await delegatedTeacher.robustUpsert("school_settings", [{
    key: "duty_module", value: { graceMinutes: 10 }
  }], "key");
  assert.equal(delegatedTeacher.gatewayCalls.filter(call => call.body && call.body.action === "app_data_gateway_write").length, 1);
  assert.equal(delegatedTeacher.directCalls.length, 0);

  for (const writer of [additionalAdmin, delegatedTeacher]) {
    await assert.rejects(
      writer.robustUpsert("school_settings", [{
        key: "admin_pin", value: { hash: "must-not-leave", salt: "must-not-leave" }
      }], "key"),
      /مفتاح إعدادات المدرسة غير مفعّل/
    );
    assert.equal(writer.directCalls.length, 0);
  }
});

test("teacher PIN material uses dedicated beneficiary actions; duty reports use the session gateway", async () => {
  const createWriterInstance = createWriter();
  await createWriterInstance.robustUpsert("teachers", [{
    name: "Teacher A", role: "teacher", pin_hash: "a".repeat(64), pin_salt: "b".repeat(32),
    permissions: { duty: true, mustChangePin: true }
  }], "name");
  assert.equal(createWriterInstance.directCalls.length, 0);
  assert.ok(createWriterInstance.gatewayCalls.some(call => call.body && call.body.action === "admin_create_beneficiary"));
  assert.equal(createWriterInstance.gatewayCalls.find(call => call.body && call.body.action === "admin_create_beneficiary").body.pin_hash.length, 64);

  const updateWriter = createWriter({
    serverTeachers: [{ name: "Teacher A", role: "teacher", permissions: { duty: true } }]
  });
  await updateWriter.robustUpsert("teachers", [{
    name: "Teacher A", role: "teacher", permissions: { duty: true },
    pin_hash: "c".repeat(64), pin_salt: "d".repeat(32)
  }], "name");
  assert.ok(updateWriter.gatewayCalls.some(call => call.body && call.body.action === "admin_update_beneficiary"));
  assert.equal(updateWriter.directCalls.length, 0);

  const reports = createWriter();
  await reports.robustUpsert("duty_reports", [{
    id: "d1", date_str: "2026-12-03", day_num: "الأربعاء", period: 1,
    class_name: "5/1", subject: null, teacher_name: null, reported_by: "Teacher A",
    status: "pending", reviewed_by: null, reviewed_at: null, created_at: "2026-12-03T07:30:00.000Z"
  }], "id");
  assert.equal(reports.gatewayCalls.filter(call => call.body && call.body.action === "app_data_gateway_write").length, 1);
  assert.equal(reports.directCalls.length, 0);

  const incomplete = createWriter();
  await assert.rejects(
    incomplete.robustUpsert("teachers", [{
      name: "New Teacher", role: "teacher", permissions: { duty: true }
    }], "name"),
    /متحقق PIN غير مكتمل/
  );
  assert.equal(incomplete.directCalls.length, 0);

  const pinSyncStart = html.indexOf("if (syncDirty.admin_pin)");
  const categoriesStart = html.indexOf("if (syncDirty.custom_categories)", pinSyncStart);
  assert.ok(pinSyncStart >= 0 && categoriesStart > pinSyncStart);
  const pinSync = html.slice(pinSyncStart, categoriesStart);
  assert.ok(pinSync.includes("admin_update_admin_pin"));
  assert.ok(!pinSync.includes("sb.from("));
  assert.ok(!pinSync.includes("robustUpsert"));
});

test("ordinary teacher updates only their own PIN through the dedicated session action", async () => {
  const teacher = createWriter({
    activeUser: { type: "teacher", name: "Teacher A", permissions: { duty: true } },
    serverTeachers: [{ name: "Teacher A", role: "teacher", permissions: { duty: true } }]
  });
  const result = await teacher.syncBeneficiaryDirectoryRows([{
    name: "Teacher A",
    role: "teacher",
    pin_hash: "a".repeat(64),
    pin_salt: "b".repeat(32),
    permissions: { duty: true, mustChangePin: false }
  }]);
  assert.deepEqual(result, { saved_count: 1 });
  assert.equal(teacher.gatewayCalls.filter(call => call.body?.action === "teacher_update_own_pin").length, 1);
  assert.equal(teacher.gatewayCalls.find(call => call.body?.action === "teacher_update_own_pin").body.must_change_pin, false);
  assert.equal(teacher.directCalls.length, 0);

  const other = createWriter({
    activeUser: { type: "teacher", name: "Teacher A", permissions: {} },
    serverTeachers: [{ name: "Teacher B", role: "teacher", permissions: {} }]
  });
  await assert.rejects(other.syncBeneficiaryDirectoryRows([{
    name: "Teacher B", role: "teacher", pin_hash: "c".repeat(64), pin_salt: "d".repeat(32), permissions: {}
  }]), /تحديث PIN متاح للحساب الحالي فقط/);
  assert.equal(other.gatewayCalls.filter(call => call.body?.action === "teacher_update_own_pin").length, 0);
  assert.equal(other.directCalls.length, 0);
});

test("general and delegated administrators keep beneficiary management in the dedicated actions", async () => {
  const admin = createWriter({
    serverTeachers: []
  });
  await admin.robustUpsert("teachers", [{
    name: "Teacher B", role: "teacher", pin_hash: "e".repeat(64), pin_salt: "f".repeat(32),
    permissions: { duty: true, mustChangePin: true }
  }], "name");
  assert.ok(admin.gatewayCalls.some(call => call.body?.action === "admin_create_beneficiary"));
  assert.equal(admin.directCalls.length, 0);
});

test("frontend and Edge Function contain no public direct write path for sensitive records", () => {
  const edge = fs.readFileSync(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
  assert.doesNotMatch(html, /sb\.from\(["']teachers["']\)\.upsert/);
  assert.doesNotMatch(html, /sb\.from\(["']duty_reports["']\)\.upsert/);
  const pinStart = html.indexOf("if (syncDirty.admin_pin)");
  const categoriesStart = html.indexOf("if (syncDirty.custom_categories)", pinStart);
  assert.ok(pinStart >= 0 && categoriesStart > pinStart);
  const pinSync = html.slice(pinStart, categoriesStart);
  assert.ok(pinSync.includes("admin_update_admin_pin"));
  assert.doesNotMatch(pinSync, /sb\.from\(|robustUpsert/);
  assert.equal(edge.split('if (body?.action === "teacher_update_own_pin")').length - 1, 1);
  assert.equal(edge.split('if (body?.action === "admin_update_admin_pin")').length - 1, 1);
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
