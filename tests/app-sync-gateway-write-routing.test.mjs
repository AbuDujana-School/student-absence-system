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
    if (body.action === "app_duty_report_write") {
      return { ok: true, saved_count: body.rows.length };
    }
    return { ok: true };
  };
  const activeUser = options.activeUser === undefined
    ? { type: "admin", adminScope: "general", name: "مدير النظام العام" }
    : options.activeUser;
  const isGeneralAdminUser = user =>
    user?.type === "admin" && user.adminScope === "general";
  const hasFullAdministrativeAccess = user =>
    isGeneralAdminUser(user) ||
    (user?.type === "teacher" && user.permissions?.admin === true &&
      user.permissions?.additionalAdmin !== true);
  const canReadTeacherDirectory = user =>
    hasFullAdministrativeAccess(user) ||
    (user?.type === "admin" && user.adminScope === "additional" &&
      (user.permissions?.teachers === true || user.permissions?.users === true)) ||
    (user?.type === "custom" &&
      (user.permissions?.teachers === true || user.permissions?.users === true));
  const fetchAllPaginated = async () => options.serverTeachers || [
    { name: "Teacher A", role: "teacher", permissions: { attendance: true } }
  ];
  const saMergeServerManagedTeacherPermissions = (local, server) => ({ ...local, ...server });
  const factory = new Function(
    "activeUser",
    "appAuthSession",
    "readAppAuthToken",
    "appAuthRequest",
    "sb",
    "console",
    "isGeneralAdminUser",
    "hasFullAdministrativeAccess",
    "canReadTeacherDirectory",
    "fetchAllPaginated",
    "saMergeServerManagedTeacherPermissions",
    writerSource + "\nreturn { APP_DATA_GATEWAY_WRITE_TABLES, APP_DATA_GATEWAY_WRITE_SETTING_KEYS, appDataGatewayUpsert, shouldUseAppDataGatewayForTable, robustUpsert }; "
  );
  const api = factory(
    activeUser,
    options.session === undefined ? { token: "a".repeat(64) } : options.session,
    () => options.storedToken || "",
    appAuthRequest,
    sb,
    { error() {}, warn() {}, info() {} },
    isGeneralAdminUser,
    hasFullAdministrativeAccess,
    canReadTeacherDirectory,
    fetchAllPaginated,
    saMergeServerManagedTeacherPermissions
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

test("delegated duty managers route duty settings through the authenticated gateway and cannot write the admin PIN", async () => {
  const additionalAdmin = createWriter({
    activeUser: {
      type: "admin",
      adminScope: "additional",
      name: "مدير إضافي",
      permissions: { teachers: true, dutyManagement: true }
    },
    gatewayResponse: body => body.rows[0]?.key === "custom_categories"
      ? { ok: false, error: "Forbidden" }
      : { ok: true, table: body.table, saved_count: body.rows.length }
  });
  assert.equal(additionalAdmin.shouldUseAppDataGatewayForTable("school_settings"), true);
  await additionalAdmin.robustUpsert("school_settings", [{
    key: "duty_module", value: { graceMinutes: 5 }
  }], "key");
  await assert.rejects(
    additionalAdmin.robustUpsert("school_settings", [{
      key: "custom_categories", value: ["مهارات رقمية"]
    }], "key"),
    /Forbidden/
  );
  assert.equal(additionalAdmin.gatewayCalls.length, 2);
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
  assert.equal(delegatedTeacher.gatewayCalls.length, 1);
  assert.equal(delegatedTeacher.directCalls.length, 0);

  for (const writer of [additionalAdmin, delegatedTeacher]) {
    await assert.rejects(
      writer.robustUpsert("school_settings", [{
        key: "admin_pin", value: { hash: "a".repeat(64), salt: "b".repeat(32) }
      }], "key"),
      /رمز المدير تتطلب/
    );
  }
  assert.equal(additionalAdmin.directCalls.length, 0);
  assert.equal(delegatedTeacher.directCalls.length, 0);
});

test("teacher accounts cannot upload directory credentials through generic sync; duty reports use the Edge writer", async () => {
  const teacherWriter = createWriter({
    activeUser: {
      type: "teacher",
      name: "Teacher A",
      permissions: { duty: true, mustChangePin: false }
    }
  });
  await assert.rejects(
    teacherWriter.robustUpsert("teachers", [{
      name: "Teacher A", role: "teacher", pin_hash: "a".repeat(64),
      pin_salt: "b".repeat(32), permissions: { mustChangePin: false }
    }], "name"),
    /لا يمكن للمعلم تعديل دليل المستفيدين/
  );
  await teacherWriter.robustUpsert("duty_reports", [{ id: "d1", reported_by: "Teacher A" }], "id");
  assert.deepEqual(
    teacherWriter.gatewayCalls.map(call => call.body.action),
    ["app_duty_report_write"]
  );
  assert.equal(teacherWriter.directCalls.length, 0);

  const adminWriter = createWriter();
  await adminWriter.robustUpsert("school_settings", [{
    key: "admin_pin", value: { hash: "c".repeat(64), salt: "d".repeat(32) }
  }], "key");
  assert.deepEqual(adminWriter.gatewayCalls.map(call => call.body.action), ["admin_pin_sync"]);
  assert.equal(adminWriter.directCalls.length, 0);
});

test("administrator and teacher PIN changes verify the existing verifier and revoke only target sessions", () => {
  const edge = fs.readFileSync(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");
  const prepareMigration = fs.readFileSync(new URL("../supabase/migrations/20270101090000_prepare_secure_school_write_rpcs.sql", import.meta.url), "utf8");
  const lockdownMigration = fs.readFileSync(new URL("../supabase/migrations/20270101100000_lock_public_school_credential_tables.sql", import.meta.url), "utf8");
  const adminStart = edge.indexOf('if (body?.action === "admin_rotate_pin")');
  const adminEnd = edge.indexOf('if (body?.action === "admin_force_rotate_pin")', adminStart);
  assert.ok(adminStart >= 0 && adminEnd > adminStart, "General administrator PIN route must exist");
  const adminRoute = edge.slice(adminStart, adminEnd);
  assert.match(adminRoute, /isGeneralAdminPrincipal/);
  assert.match(adminRoute, /verifyNewPin\(currentPin[\s\S]*verifyExistingPin\(currentPin/);
  assert.match(adminRoute, /admin_rotate_general_admin_pin/);
  assert.match(adminRoute, /rateLimit\(req\)/);

  const forcedAdminStart = adminEnd;
  const teacherStart = edge.indexOf('if (body?.action === "teacher_change_own_pin")', forcedAdminStart);
  assert.ok(teacherStart > forcedAdminStart, "Forced administrator PIN route must exist");
  const forcedAdminRoute = edge.slice(forcedAdminStart, teacherStart);
  assert.match(forcedAdminRoute, /verifyExistingPin\("1234"/);
  assert.match(forcedAdminRoute, /admin_rotate_general_admin_pin/);

  const teacherEnd = edge.indexOf('if (body?.action === "teacher_rotate_own_pin")', teacherStart);
  assert.ok(teacherEnd > teacherStart, "Teacher PIN change route must exist");
  const teacherRoute = edge.slice(teacherStart, teacherEnd);
  assert.match(teacherRoute, /session\.principal\.type !== "teacher"/);
  assert.match(teacherRoute, /verifyNewPin\(currentPin[\s\S]*verifyExistingPin\(currentPin/);
  assert.match(teacherRoute, /app_rotate_own_teacher_pin/);
  assert.match(adminRoute, /isAppPinAlreadyAssigned\(newPin\)/);
  assert.match(forcedAdminRoute, /isAppPinAlreadyAssigned\(newPin\)/);
  assert.match(teacherRoute, /isAppPinAlreadyAssigned\(newPin\)/);
  assert.match(edge, /async function isAppPinAlreadyAssigned\(pin: string\)/);

  const adminTeacherResetStart = edge.indexOf('if (body?.action === "admin_rotate_beneficiary_pin")');
  const adminTeacherResetEnd = edge.indexOf('if (body?.action === "admin_update_beneficiary"', adminTeacherResetStart);
  assert.ok(adminTeacherResetStart >= 0 && adminTeacherResetEnd > adminTeacherResetStart,
    "Administrator teacher PIN reset must use a dedicated server route");
  const adminTeacherReset = edge.slice(adminTeacherResetStart, adminTeacherResetEnd);
  assert.match(adminTeacherReset, /hasFullAdministrativeAccess\(principal\)/);
  assert.match(adminTeacherReset, /isAppPinAlreadyAssigned\(newPin\)/);
  assert.match(adminTeacherReset, /getLegacyPeppers\(\)/);
  assert.match(adminTeacherReset, /admin_manage_beneficiary_academic_guarded/);
  assert.match(adminTeacherReset, /p_pin_hash: hash[\s\S]*p_pin_salt: salt/);
  assert.match(adminTeacherReset, /sessions_revoked: true/);
  assert.match(edge, /تحديث الصلاحيات لا يقبل بيانات PIN/);
  const uiResetStart = html.indexOf("async function showTeacherPin(");
  const uiResetEnd = html.indexOf("async function deleteTeacher(", uiResetStart);
  assert.ok(uiResetStart >= 0 && uiResetEnd > uiResetStart, "Teacher reset UI handler must exist");
  const uiReset = html.slice(uiResetStart, uiResetEnd);
  assert.match(uiReset, /action: 'admin_rotate_beneficiary_pin'/);
  assert.match(uiReset, /new_pin: pin/);
  assert.doesNotMatch(uiReset, /pin_hash:|pin_salt:/);

  const forcedTeacherEnd = edge.indexOf('if (body?.action === "app_duty_report_write")', teacherEnd);
  const forcedTeacherRoute = edge.slice(teacherEnd, forcedTeacherEnd);
  assert.match(forcedTeacherRoute, /principal\.mustChangePin !== true/);
  assert.match(forcedTeacherRoute, /app_rotate_own_teacher_pin/);
  assert.match(forcedTeacherRoute, /isAppPinAlreadyAssigned\(newPin\)/);

  assert.match(prepareMigration, /REVOKE ALL ON FUNCTION public\.admin_rotate_general_admin_pin/);
  assert.match(prepareMigration, /REVOKE ALL ON FUNCTION public\.app_rotate_own_teacher_pin/);
  assert.match(prepareMigration, /DELETE FROM public\.app_sessions[\s\S]*principal_name = 'مدير النظام العام'/);
  assert.match(prepareMigration, /DELETE FROM public\.app_sessions[\s\S]*principal_name = p_principal_name/);
  assert.match(prepareMigration, /DELETE FROM public\.student_affairs_sessions[\s\S]*principal_name = p_principal_name/);
  assert.doesNotMatch(prepareMigration, /REVOKE ALL PRIVILEGES ON TABLE public\.teachers/);
  assert.match(lockdownMigration, /REVOKE ALL PRIVILEGES ON TABLE public\.teachers/);
  assert.match(lockdownMigration, /REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public/);
  assert.match(lockdownMigration, /REVOKE MAINTAIN ON TABLE public\.classes/);
});

test("full administrators update the teacher directory without stale PIN writes", async () => {
  const writer = createWriter({
    serverTeachers: [{ name: "Teacher A", role: "teacher", permissions: { attendance: true } }]
  });
  await writer.robustUpsert("teachers", [
    {
      name: "Teacher A", role: "teacher", pin_hash: "stale-local-hash", pin_salt: null,
      permissions: { attendance: false, category: "Science" }
    },
    {
      name: "Teacher B", role: "teacher", pin_hash: "a".repeat(64), pin_salt: "b".repeat(32),
      permissions: { attendance: true, category: "Science" }
    }
  ], "name");
  assert.deepEqual(writer.gatewayCalls.map(call => call.body.action), [
    "admin_update_beneficiary", "admin_create_beneficiary"
  ]);
  const update = writer.gatewayCalls[0].body;
  const create = writer.gatewayCalls[1].body;
  assert.equal(update.principal_name, "Teacher A");
  assert.equal(Object.prototype.hasOwnProperty.call(update, "pin_hash"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(update, "pin_salt"), false);
  assert.equal(create.principal_name, "Teacher B");
  assert.equal(create.pin_hash, "a".repeat(64));
  assert.equal(create.pin_salt, "b".repeat(32));
  assert.equal(writer.directCalls.length, 0);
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
