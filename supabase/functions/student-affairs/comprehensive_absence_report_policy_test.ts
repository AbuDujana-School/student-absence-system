import { assertEquals } from "jsr:@std/assert";
import {
  hasComprehensiveAbsenceReportAccess,
  isValidAbsenceReportRange,
  normalizeAbsenceReportPagination,
  MAX_ABSENCE_REPORT_DAYS,
  MAX_ABSENCE_REPORT_PAGE_SIZE,
} from "./comprehensive_absence_report_policy.ts";

Deno.test("only General Admin, delegated full admin, or an explicit report grant may read the comprehensive absence report", () => {
  assertEquals(hasComprehensiveAbsenceReportAccess({
    type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: {},
  }), true);
  assertEquals(hasComprehensiveAbsenceReportAccess({
    type: "teacher", name: "Delegated", permissions: { admin: true },
  }), true);
  assertEquals(hasComprehensiveAbsenceReportAccess({
    type: "admin", adminScope: "additional", name: "Additional",
    permissions: { reportComprehensiveAbsence: true },
  }), true);
  assertEquals(hasComprehensiveAbsenceReportAccess({
    type: "teacher", name: "Teacher", permissions: { reportComprehensiveAbsence: true },
  }), true);
  assertEquals(hasComprehensiveAbsenceReportAccess({
    type: "custom", name: "Custom", permissions: { reportComprehensiveAbsence: true },
  }), true);
  assertEquals(hasComprehensiveAbsenceReportAccess({
    type: "admin", adminScope: "additional", name: "Additional",
    permissions: { reports: true },
  }), false);
  assertEquals(hasComprehensiveAbsenceReportAccess({
    type: "teacher", name: "Additional", permissions: { admin: true, additionalAdmin: true },
  }), false);
  assertEquals(hasComprehensiveAbsenceReportAccess({
    type: "admin", adminScope: "additional", name: "Legacy Reports Admin",
    permissions: { reports: true },
  }), true);
  assertEquals(hasComprehensiveAbsenceReportAccess({
    type: "admin", adminScope: "additional", name: "Explicitly Denied",
    permissions: { reports: true, reportStudentAffairs: false },
  }), false);
  assertEquals(hasComprehensiveAbsenceReportAccess({
    type: "admin", adminScope: "additional", name: "Legacy Without Broad Reports",
    permissions: { teachers: true },
  }), false);
  assertEquals(hasComprehensiveAbsenceReportAccess(null), false);
});

Deno.test("absence report dates are inclusive, valid calendar dates, and capped at 370 days", () => {
  assertEquals(isValidAbsenceReportRange("2026-12-01", "2026-12-01"), true);
  assertEquals(isValidAbsenceReportRange("2026-01-01", "2026-12-31"), false);
  assertEquals(isValidAbsenceReportRange("2026-02-30", "2026-03-01"), false);
  assertEquals(isValidAbsenceReportRange("2026-12-02", "2026-12-01"), false);
  assertEquals(isValidAbsenceReportRange("2026-01-01", "2026-01-01"), true);
  assertEquals(MAX_ABSENCE_REPORT_DAYS, 370);
});

Deno.test("absence report pagination rejects unsafe offsets and oversized batches", () => {
  assertEquals(normalizeAbsenceReportPagination(undefined, undefined), {
    offset: 0, limit: MAX_ABSENCE_REPORT_PAGE_SIZE,
  });
  assertEquals(normalizeAbsenceReportPagination(500, 250), { offset: 500, limit: 250 });
  assertEquals(normalizeAbsenceReportPagination(-1, 50), null);
  assertEquals(normalizeAbsenceReportPagination(0, 501), null);
  assertEquals(normalizeAbsenceReportPagination(100001, 50), null);
  assertEquals(normalizeAbsenceReportPagination(0, 0), null);
});
