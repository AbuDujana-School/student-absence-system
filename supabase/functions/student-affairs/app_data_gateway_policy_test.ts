import {
  authorizeAppDataOperation,
  offlineCredentialReadScope,
  projectAppDataRow,
  validateAppDataWriteRows,
  validateTeacherWriteRows,
  validateDutyReportWriteRows,
} from "./app_data_gateway_policy.ts";
import { assertEquals } from "jsr:@std/assert@1";

Deno.test("admin can read and write allowlisted non-credential tables", () => {
  const admin = { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام" };
  assertEquals(authorizeAppDataOperation(admin, "attendance", "read"), true);
  assertEquals(authorizeAppDataOperation(admin, "students", "write"), true);
  assertEquals(authorizeAppDataOperation(admin, "unknown_table", "read"), false);
});

Deno.test("unknown tables and all delete operations fail closed", () => {
  const admin = { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام" };
  assertEquals(authorizeAppDataOperation(admin, "teachers", "delete"), false);
  assertEquals(authorizeAppDataOperation(admin, "app_sessions", "read"), false);
  assertEquals(authorizeAppDataOperation(null, "classes", "read"), false);
});

Deno.test("teacher reads are constrained to server-resolved class scope", () => {
  const teacher = { type: "teacher" as const, name: "Teacher A", permissions: { attendance: true, behavior: false } };
  const scope = { allowedClasses: ["5/1", "5/2"] };
  assertEquals(authorizeAppDataOperation(teacher, "students", "read", { class_name: "5/1" }, scope), true);
  assertEquals(authorizeAppDataOperation(teacher, "students", "read", { class_name: "6/1" }, scope), false);
  assertEquals(authorizeAppDataOperation(teacher, "attendance", "read", { class_name: "5/1" }, scope), true);
  assertEquals(authorizeAppDataOperation(teacher, "behaviors", "read", { class_name: "5/1" }, scope), true);
});

Deno.test("teacher writes are limited to own attendance or behavior rows and allowed classes", () => {
  const teacher = { type: "teacher" as const, name: "Teacher A", permissions: { attendance: true, behavior: true } };
  const scope = { allowedClasses: ["5/1"] };
  assertEquals(authorizeAppDataOperation(teacher, "attendance", "write", { class_name: "5/1", teacher_name: "Teacher A" }, scope), true);
  assertEquals(authorizeAppDataOperation(teacher, "attendance", "write", { class_name: "5/1", teacher_name: "Teacher B" }, scope), false);
  assertEquals(authorizeAppDataOperation(teacher, "attendance", "write", { class_name: "6/1", teacher_name: "Teacher A" }, scope), false);
});

Deno.test("custom users require explicit attendance and behavior permissions", () => {
  const custom = { type: "custom" as const, name: "Custom A", permissions: { attendance: true } };
  const scope = { allowedClasses: ["5/1"] };
  assertEquals(authorizeAppDataOperation(custom, "attendance", "read", { class_name: "5/1" }, scope), true);
  assertEquals(authorizeAppDataOperation(custom, "behaviors", "read", { class_name: "5/1" }, scope), false);
});

Deno.test("teacher profile projection never returns PIN or secret fields", () => {
  assertEquals(projectAppDataRow("teachers", {
    name: "Teacher A", role: "teacher", pin_hash: "never", pin_salt: "never",
    permissions: { attendance: true, api_token: "never" }, must_change_pin: true,
  }), {
    name: "Teacher A", role: "teacher", permissions: { attendance: true }, must_change_pin: true,
  });
});

Deno.test("generic settings gateway allows only non-credential duty and category settings for the general administrator", () => {
  const admin = { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام" };
  assertEquals(projectAppDataRow("school_settings", { key: "admin_pin", value: { hash: "secret", salt: "secret" } }), null);
  assertEquals(authorizeAppDataOperation(admin, "school_settings", "write", { key: "admin_pin", value: {} }), false);
  assertEquals(authorizeAppDataOperation(admin, "school_settings", "write", { key: "duty_module", value: {} }), true);
  assertEquals(authorizeAppDataOperation(admin, "school_settings", "write", { key: "custom_categories", value: ["رياضيات متقدمة"] }), true);
  assertEquals(authorizeAppDataOperation(admin, "school_settings", "write", { key: "competition_term_calendar", value: {} }), false);
  const additional = { ...admin, adminScope: "additional" as const };
  assertEquals(authorizeAppDataOperation(additional, "school_settings", "write", { key: "duty_module", value: {} }), false);
});

Deno.test("write validation rejects secret columns and unknown columns", () => {
  assertEquals(validateAppDataWriteRows("teachers", [{ name: "Teacher A", pin_hash: "secret" }]), null);
  assertEquals(validateAppDataWriteRows("students", [{ class_name: "5/1", student_name: "Student A", is_admin: true }]), null);
  assertEquals(validateAppDataWriteRows("students", [{ class_name: "5/1", student_name: "Student A" }]), [{ class_name: "5/1", student_name: "Student A" }]);
});


Deno.test("every school teacher may read and write attendance and behavior despite legacy per-teacher flags", () => {
  const scope = {
    allowedClasses: ["5/1", "6/1"],
    allowedAttendanceClasses: ["5/1", "6/1"],
    allowedBehaviorClasses: ["5/1", "6/1"],
  };
  const teachers = [
    { type: "teacher" as const, name: "Teacher A", permissions: {} },
    { type: "teacher" as const, name: "Teacher B", permissions: { attendance: false, behavior: false } },
  ];
  for (const teacher of teachers) {
    for (const table of ["attendance", "behaviors"] as const) {
      const row = { class_name: "6/1", teacher_name: teacher.name };
      assertEquals(authorizeAppDataOperation(teacher, table, "read", row, scope), true);
      assertEquals(authorizeAppDataOperation(teacher, table, "write", row, scope), true);
      assertEquals(authorizeAppDataOperation(teacher, table, "write", { ...row, teacher_name: "Someone Else" }, scope), false);
    }
  }
  const outsideScope = { class_name: "9/1", teacher_name: "Teacher A" };
  assertEquals(authorizeAppDataOperation(teachers[0], "attendance", "write", outsideScope, scope), false);
});

Deno.test("invalid principal and operation values fail closed at runtime", () => {
  const invalidPrincipal = { type: "root", name: "Unexpected" } as unknown as import("./app_data_gateway_policy.ts").AppDataPrincipal;
  const admin = { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام" };
  assertEquals(authorizeAppDataOperation(invalidPrincipal, "classes", "read"), false);
  assertEquals(authorizeAppDataOperation(admin, "classes", "update" as never), false);
});


Deno.test("student affairs grants use separate attendance and behavior scopes", () => {
  const principal = { type: "teacher" as const, name: "Affairs Teacher", permissions: { attendance: true, behavior: true } };
  const scope = {
    allowedClasses: ["5/1"],
    allowedAttendanceClasses: ["5/1", "6/1"],
    allowedBehaviorClasses: ["5/1", "7/1"],
  };
  assertEquals(authorizeAppDataOperation(principal, "students", "read", { class_name: "6/1" }, scope), false);
  assertEquals(authorizeAppDataOperation(principal, "attendance", "read", { class_name: "6/1" }, scope), true);
  assertEquals(authorizeAppDataOperation(principal, "attendance", "read", { class_name: "7/1" }, scope), false);
  assertEquals(authorizeAppDataOperation(principal, "behaviors", "read", { class_name: "7/1" }, scope), true);
  assertEquals(authorizeAppDataOperation(principal, "behaviors", "read", { class_name: "6/1" }, scope), false);
});


Deno.test("additional administrators use explicit data permissions and never inherit general settings access", () => {
  const additional = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "Tester1",
    permissions: { students: true, teachers: true, attendance: true, behavior: false, duty: true },
  };
  const scope = { allowedClasses: ["5/1"] };
  assertEquals(authorizeAppDataOperation(additional, "students", "read", { class_name: "5/1" }, scope), true);
  assertEquals(authorizeAppDataOperation(additional, "teachers", "read", { name: "Teacher B" }, scope), false);
  assertEquals(authorizeAppDataOperation(additional, "teachers", "read", { name: "Tester1" }, scope), true);
  assertEquals(authorizeAppDataOperation(
    additional, "teachers", "read", null, { allowedClasses: [], teacherDirectory: true }
  ), true);
  assertEquals(authorizeAppDataOperation(additional, "attendance", "read", { class_name: "5/1" }, scope), true);
  assertEquals(authorizeAppDataOperation(additional, "behaviors", "read", { class_name: "5/1" }, scope), false);
  assertEquals(authorizeAppDataOperation(additional, "duty_reports", "read", { class_name: "5/1" }, scope), false);
  const dutyManager = { ...additional, permissions: { ...additional.permissions, dutyManagement: true } };
  assertEquals(authorizeAppDataOperation(dutyManager, "duty_reports", "read", { class_name: "12/1" }, { allowedClasses: [] }), true);
  assertEquals(authorizeAppDataOperation(additional, "school_settings", "read", null), false);
  assertEquals(authorizeAppDataOperation(additional, "school_settings", "write", { key: "duty_module", value: {} }), false);
});

Deno.test("Additional Admin marker cannot be combined with a generic admin flag to elevate a teacher session", () => {
  const additional = {
    type: "teacher" as const,
    name: "Additional Admin",
    permissions: { admin: true, additionalAdmin: true, students: true, teachers: true },
  };
  assertEquals(authorizeAppDataOperation(additional, "students", "write", { class_name: "5/1" }), false);
  assertEquals(authorizeAppDataOperation(additional, "teachers", "write", { name: "Teacher B" }), false);
});

Deno.test("admin marker alone never grants additional-admin data access", () => {
  const additional = { type: "admin" as const, adminScope: "additional" as const, name: "Tester1", permissions: { admin: true, additionalAdmin: true } };
  assertEquals(authorizeAppDataOperation(additional, "students", "read", { class_name: "5/1" }, { allowedClasses: ["5/1"] }), false);
  assertEquals(authorizeAppDataOperation(additional, "teachers", "read", { name: "Teacher B" }), false);
});


Deno.test("delegated full administrator keeps teacher identity while receiving schoolwide data management", () => {
  const delegated = {
    type: "teacher" as const,
    name: "Tester1",
    permissions: { admin: true, additionalAdmin: false, users: true, teachers: true, students: true },
  };
  assertEquals(authorizeAppDataOperation(delegated, "classes", "read", null), true);
  assertEquals(authorizeAppDataOperation(delegated, "students", "write", { class_name: "5/1", student_name: "Student A" }), true);
  assertEquals(authorizeAppDataOperation(delegated, "teachers", "write", { name: "Teacher B", role: "teacher" }), true);
  assertEquals(authorizeAppDataOperation(delegated, "attendance", "read", { class_name: "5/1" }), true);
  assertEquals(authorizeAppDataOperation(delegated, "teachers", "read", { name: "Peer Teacher" }), false);
  assertEquals(authorizeAppDataOperation(delegated, "teachers", "read", { name: "Tester1" }), true);
  assertEquals(authorizeAppDataOperation(
    delegated, "teachers", "read", null, { allowedClasses: [], teacherDirectory: true }
  ), true);
  assertEquals(authorizeAppDataOperation(delegated, "school_settings", "read", null), false);
  assertEquals(authorizeAppDataOperation(delegated, "school_settings", "write", { key: "admin_pin", value: {} }), false);
  assertEquals(authorizeAppDataOperation(delegated, "students", "delete", { class_name: "5/1" }), false);
});

Deno.test("permanent/weekly duty can read only the teacher's own duty reports, never administer the log", () => {
  const reporter = { type: "teacher" as const, name: "Teacher A", permissions: { duty: true, dutyToday: false } };
  const row = { class_name: "12/1", reported_by: "Teacher A" };
  const other = { class_name: "12/1", reported_by: "Teacher B" };
  assertEquals(authorizeAppDataOperation(reporter, "duty_reports", "read", row, { allowedClasses: [] }), true);
  assertEquals(authorizeAppDataOperation(reporter, "duty_reports", "read", other, { allowedClasses: [] }), false);
  const manager = { ...reporter, permissions: { dutyManagement: true, duty: false } };
  assertEquals(authorizeAppDataOperation(manager, "duty_reports", "read", other, { allowedClasses: [] }), true);
});

Deno.test("admin-records-center grant enables schoolwide read-only student, attendance, and behavior access", () => {
  const additional = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "Records Center Admin",
    permissions: { canViewAdminRecords: true },
  };
  const scope = {
    allowedClasses: ["5/1", "6/1"],
    allowedAttendanceClasses: ["5/1", "6/1"],
    allowedBehaviorClasses: ["5/1", "6/1"],
    adminRecordsCenter: true,
  };
  assertEquals(authorizeAppDataOperation(additional, "students", "read", { class_name: "5/1" }, scope), true);
  assertEquals(authorizeAppDataOperation(additional, "attendance", "read", { class_name: "6/1" }, scope), true);
  assertEquals(authorizeAppDataOperation(additional, "behaviors", "read", { class_name: "5/1" }, scope), true);
  assertEquals(authorizeAppDataOperation(additional, "attendance", "read", { class_name: "9/1" }, scope), false);
  assertEquals(authorizeAppDataOperation(additional, "behaviors", "read", { class_name: "9/1" }, scope), false);
  assertEquals(authorizeAppDataOperation(additional, "students", "read", { class_name: "5/1" }, { ...scope, adminRecordsCenter: false }), false);
  assertEquals(authorizeAppDataOperation(additional, "attendance", "write", { class_name: "5/1", teacher_name: additional.name }, scope), false);
  assertEquals(authorizeAppDataOperation(additional, "behaviors", "write", { class_name: "5/1", teacher_name: additional.name }, scope), false);
});


Deno.test("duty report reads require a manager grant or the teacher's own duty-report scope", () => {
  const unauthorizedCustom = {
    type: "custom" as const,
    name: "Custom Viewer",
    permissions: { duty: true },
  };
  const additionalWithoutDutyManagement = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "Additional Admin",
    permissions: { admin: true, dutyManagement: false },
  };
  const authorizedCustomManager = {
    type: "custom" as const,
    name: "Custom Duty Manager",
    permissions: { dutyManagement: true },
  };
  const row = { class_name: "12/1", reported_by: "Teacher A" };

  assertEquals(authorizeAppDataOperation(unauthorizedCustom, "duty_reports", "read", row), false);
  assertEquals(authorizeAppDataOperation(additionalWithoutDutyManagement, "duty_reports", "read", row), false);
  assertEquals(authorizeAppDataOperation(authorizedCustomManager, "duty_reports", "read", row), true);
});

Deno.test("generic settings reads expose only duty configuration and custom categories", () => {
  const teacher = { type: "teacher" as const, name: "Teacher A", permissions: {} };
  const admin = { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام" };
  for (const principal of [teacher, admin]) {
    assertEquals(authorizeAppDataOperation(principal, "school_settings", "read", { key: "duty_module" }), true);
    assertEquals(authorizeAppDataOperation(principal, "school_settings", "read", { key: "custom_categories" }), true);
    assertEquals(authorizeAppDataOperation(principal, "school_settings", "read", { key: "admin_pin", value: { hash: "secret" } }), false);
    assertEquals(authorizeAppDataOperation(principal, "school_settings", "read", { key: "timetable" }), false);
  }
  assertEquals(authorizeAppDataOperation(teacher, "school_settings", "write", { key: "duty_module", value: {} }), false);
  assertEquals(authorizeAppDataOperation(admin, "school_settings", "write", { key: "duty_module", value: {} }), true);
});

Deno.test("trusted teacher-directory scope exposes safe staff metadata without PIN verifiers", () => {
  const teacher = { type: "teacher" as const, name: "Teacher A", permissions: {} };
  const directoryScope = { allowedClasses: [], teacherDirectory: true };
  assertEquals(authorizeAppDataOperation(teacher, "teachers", "read", null, directoryScope), true);
  assertEquals(authorizeAppDataOperation(teacher, "teachers", "read", { name: "Teacher B" }), false);
  assertEquals(projectAppDataRow("teachers", {
    name: "Teacher B", role: "teacher", pin_hash: "secret-hash", pin_salt: "secret-salt",
    permissions: { duty: true, auth_token: "secret-token" }, must_change_pin: true,
  }), {
    name: "Teacher B", role: "teacher", permissions: { duty: true }, must_change_pin: true,
  });
});

Deno.test("offline credential snapshots expose the school cache only to the General System Administrator", () => {
  assertEquals(offlineCredentialReadScope({
    type: "admin", adminScope: "general", name: "مدير النظام العام",
  }), "school");
  assertEquals(offlineCredentialReadScope({
    type: "teacher", name: "Teacher A", permissions: { admin: true, teachers: true },
  }), "self");
  assertEquals(offlineCredentialReadScope({
    type: "teacher", name: "Teacher B", permissions: {},
  }), "self");
  assertEquals(offlineCredentialReadScope({
    type: "custom", name: "Custom A", permissions: { users: true },
  }), "self");
  assertEquals(offlineCredentialReadScope({
    type: "admin", adminScope: "additional", name: "Additional Admin",
  }), "self");
  assertEquals(offlineCredentialReadScope({
    type: "admin", adminScope: "general", name: "Wrong Admin Name",
  }), null);
  assertEquals(offlineCredentialReadScope(null), null);
});

Deno.test("all administrator roles require a trusted teacher-directory scope for schoolwide reads", () => {
  const principals = [
    { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام", permissions: {} },
    { type: "admin" as const, adminScope: "additional" as const, name: "Directory Admin", permissions: { teachers: true, users: true } },
    { type: "teacher" as const, name: "Delegated Admin", permissions: { admin: true, teachers: true } },
    { type: "custom" as const, name: "Custom Directory Admin", permissions: { users: true } },
  ];
  for (const principal of principals) {
    assertEquals(authorizeAppDataOperation(principal, "teachers", "read", null), false);
    assertEquals(authorizeAppDataOperation(principal, "teachers", "read", { name: "Peer Teacher" }), false);
    assertEquals(authorizeAppDataOperation(principal, "teachers", "read", { name: principal.name }), true);
    assertEquals(authorizeAppDataOperation(
      principal,
      "teachers",
      "read",
      null,
      { allowedClasses: [], teacherDirectory: true },
    ), true);
  }
});


Deno.test("only full administrators may submit validated teacher profile batches", () => {
  const admin = { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام" };
  const delegated = { type: "teacher" as const, name: "Delegated", permissions: { admin: true } };
  const row = { name: "Teacher B", role: "teacher", permissions: { attendance: true }, pin_hash: "a".repeat(64), pin_salt: "b".repeat(32) };
  assertEquals(validateTeacherWriteRows([row]), [row]);
  assertEquals(validateTeacherWriteRows([{ name: "Teacher C", role: "teacher", permissions: {} }]), null);
  assertEquals(validateTeacherWriteRows([{ ...row, pin_salt: undefined }]), null);
  assertEquals(validateTeacherWriteRows([{ ...row, permissions: { ...row.permissions, api_token: "secret" } }]), null);
  assertEquals(validateTeacherWriteRows([{ ...row, extra_field: true }]), null);
  assertEquals(authorizeAppDataOperation(admin, "teachers", "write", row), true);
  assertEquals(authorizeAppDataOperation(delegated, "teachers", "write", row), true);
  const additional = { type: "admin" as const, adminScope: "additional" as const, name: "Additional", permissions: { teachers: true } };
  assertEquals(authorizeAppDataOperation(additional, "teachers", "write", row), false);
});

Deno.test("duty reporters may add only their own pending reports on a server-derived duty day", () => {
  const teacher = { type: "teacher" as const, name: "Teacher A", permissions: { dutyDay: "الأحد" } };
  const row = { id: "duty-1", date_str: "2026-12-27", day_num: "الأحد", period: 1, class_name: "9/1", reported_by: "Teacher A", status: "pending" };
  const scope = { allowedClasses: [], dutyReportDays: ["الأحد"], dutyReportDate: "2026-12-27" };
  assertEquals(authorizeAppDataOperation(teacher, "duty_reports", "write", row, scope), true);
  assertEquals(authorizeAppDataOperation(teacher, "duty_reports", "write", { ...row, reported_by: "Teacher B" }, scope), false);
  assertEquals(authorizeAppDataOperation(teacher, "duty_reports", "write", { ...row, status: "absence" }, scope), false);
  assertEquals(authorizeAppDataOperation(teacher, "duty_reports", "write", { ...row, reviewed_by: "Admin" }, scope), false);
  assertEquals(authorizeAppDataOperation(teacher, "duty_reports", "write", row, { allowedClasses: [], dutyReportDays: ["الاثنين"], dutyReportDate: "2026-12-27" }), false);
  assertEquals(authorizeAppDataOperation(teacher, "duty_reports", "write", row, { ...scope, dutyReportDate: "2026-12-28" }), false);
});

Deno.test("duty report validators reject inconsistent dates, statuses and incomplete records", () => {
  const row = { id: "duty-1", date_str: "2026-12-27", day_num: "الأحد", period: 1, class_name: "9/1", reported_by: "Teacher A", status: "pending", reviewed_by: null, reviewed_at: null, created_at: "2026-12-27T03:30:00.000Z" };
  assertEquals(validateDutyReportWriteRows([row]), [row]);
  assertEquals(validateDutyReportWriteRows([{ ...row, day_num: "الاثنين" }]), null);
  assertEquals(validateDutyReportWriteRows([{ ...row, status: "unknown" }]), null);
  assertEquals(validateDutyReportWriteRows([{ ...row, period: 9 }]), null);
  assertEquals(validateDutyReportWriteRows([{ ...row, reviewed_at: "not-a-date" }]), null);
});
