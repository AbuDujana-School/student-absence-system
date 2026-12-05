import { assertEquals } from "jsr:@std/assert";
import { canTeacherSubmitAssignedDutyReportNow } from "./duty_report_authorization.ts";

const periods = Array.from({ length: 8 }, () => ({ start: "", end: "" }));
periods[0] = { start: "07:10", end: "08:00" };

const dutyModule = {
  subjectDays: { "علوم": "الأحد", "رياضيات": "الاثنين" },
  graceMinutes: 5,
  periods,
};

const assignedTeacher = {
  type: "teacher",
  permissions: { category: "علوم", dutyToday: true },
};

Deno.test("weekly duty reporter is authorized only on the assigned Oman school day and open period", () => {
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: assignedTeacher,
    dutyModule,
    reportDate: "2026-12-06",
    period: 1,
    now: new Date("2026-12-06T03:15:00.000Z"),
  }), true);
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: assignedTeacher,
    dutyModule,
    reportDate: "2026-12-07",
    period: 1,
    now: new Date("2026-12-06T03:15:00.000Z"),
  }), false);
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: assignedTeacher,
    dutyModule,
    reportDate: "2026-12-06",
    period: 1,
    now: new Date("2026-12-06T03:14:00.000Z"),
  }), false);
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: assignedTeacher,
    dutyModule,
    reportDate: "2026-12-06",
    period: 1,
    now: new Date("2026-12-06T04:01:00.000Z"),
  }), false);
});

Deno.test("weekly duty assignment, opt-out, and school-day restrictions are enforced from server data", () => {
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: { type: "teacher", permissions: { category: "رياضيات", dutyToday: true } },
    dutyModule,
    reportDate: "2026-12-06",
    period: 1,
    now: new Date("2026-12-06T03:15:00.000Z"),
  }), false);
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: { type: "teacher", permissions: { category: "علوم", dutyToday: false } },
    dutyModule,
    reportDate: "2026-12-06",
    period: 1,
    now: new Date("2026-12-06T03:15:00.000Z"),
  }), false);
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: { type: "teacher", permissions: { duty: true, dutyToday: false } },
    dutyModule,
    reportDate: "2026-12-11",
    period: 1,
    now: new Date("2026-12-11T03:15:00.000Z"),
  }), false);
});

Deno.test("permanent daily duty bypasses the weekly day switch but not the active period window", () => {
  const permanentTeacher = { type: "teacher", permissions: { duty: true, dutyToday: false } };
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: permanentTeacher,
    dutyModule,
    reportDate: "2026-12-06",
    period: 1,
    now: new Date("2026-12-06T03:15:00.000Z"),
  }), true);
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: permanentTeacher,
    dutyModule,
    reportDate: "2026-12-06",
    period: 1,
    now: new Date("2026-12-06T03:14:00.000Z"),
  }), false);
});

Deno.test("custom users and unconfigured periods are denied", () => {
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: { type: "custom", permissions: { duty: true } },
    dutyModule,
    reportDate: "2026-12-06",
    period: 1,
    now: new Date("2026-12-06T03:15:00.000Z"),
  }), false);
  assertEquals(canTeacherSubmitAssignedDutyReportNow({
    principal: assignedTeacher,
    dutyModule: { ...dutyModule, periods: [] },
    reportDate: "2026-12-06",
    period: 1,
    now: new Date("2026-12-06T03:15:00.000Z"),
  }), false);
});
