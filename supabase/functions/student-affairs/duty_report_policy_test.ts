import { assertEquals } from "jsr:@std/assert";
import {
  canSubmitDutyReports,
  canReviewDutyReports,
  isValidDutyReportDraft,
  isPendingSubmissionBy,
  isPendingDutyReportByPrincipal,
  hasSameDutyReportSource,
  isIdempotentPendingRetry,
  hasValidDutyReportReview,
} from "./duty_report_policy.ts";

const teacher = { type: "teacher", name: "Teacher A", permissions: { duty: true } };
const manager = { type: "teacher", name: "Manager A", permissions: { dutyManagement: true } };
const draft = {
  id: "duty-1",
  date_str: "2026-12-04",
  day_num: 5,
  period: 2,
  class_name: "9/1",
  subject: "رياضيات",
  teacher_name: "Teacher B",
  reported_by: "Teacher A",
  status: "pending",
  reviewed_by: null,
  reviewed_at: null,
  created_at: "2026-12-04T08:00:00.000Z",
};

Deno.test("ordinary teacher may submit their own new pending duty report", () => {
  assertEquals(canSubmitDutyReports(teacher), true);
  assertEquals(isPendingSubmissionBy(draft, teacher), true);
  assertEquals(isPendingSubmissionBy({ ...draft, reported_by: "Teacher B" }, teacher), false);
  assertEquals(isPendingSubmissionBy({ ...draft, status: "absence" }, teacher), false);
  assertEquals(isPendingSubmissionBy({ ...draft, reviewed_by: "Manager A" }, teacher), false);
});

Deno.test("teacher with explicit duty denial cannot submit, while the owner identity check remains role-neutral", () => {
  assertEquals(canSubmitDutyReports({ ...teacher, permissions: { duty: false, dutyToday: false } }), false);
  assertEquals(canSubmitDutyReports({ type: "custom", name: "Custom A", permissions: { duty: true } }), false);
  assertEquals(isPendingDutyReportByPrincipal(draft, { type: "admin", name: "Teacher A" }), true);
  assertEquals(isPendingDutyReportByPrincipal({ ...draft, reported_by: "Teacher B" }, { type: "admin", name: "Teacher A" }), false);
});

Deno.test("only management authority can review an existing duty report", () => {
  assertEquals(canReviewDutyReports(teacher, false), false);
  assertEquals(canReviewDutyReports(manager, false), true);
  assertEquals(canReviewDutyReports({ type: "admin", name: "مدير النظام العام" }, true), true);
});

Deno.test("duty report drafts accept the UI's Arabic weekday label and matching numeric legacy value", () => {
  assertEquals(isValidDutyReportDraft(draft), true);
  assertEquals(isValidDutyReportDraft({ ...draft, day_num: "الجمعة" }), true);
  assertEquals(isValidDutyReportDraft({ ...draft, day_num: "الأحد" }), false);
  assertEquals(isValidDutyReportDraft({ ...draft, day_num: 4 }), false);
});

Deno.test("duty report drafts reject impossible dates, invalid day values, periods and statuses", () => {
  assertEquals(isValidDutyReportDraft({ ...draft, date_str: "2026-02-30" }), false);
  assertEquals(isValidDutyReportDraft({ ...draft, day_num: 7 }), false);
  assertEquals(isValidDutyReportDraft({ ...draft, period: 9 }), false);
  assertEquals(isValidDutyReportDraft({ ...draft, period: "" }), false);
  assertEquals(isValidDutyReportDraft({ ...draft, status: "approved-by-reporter" }), false);
  assertEquals(isValidDutyReportDraft({ ...draft, class_name: "" }), false);
});

Deno.test("retrying the same pending report is idempotent and cannot mutate its source", () => {
  assertEquals(hasSameDutyReportSource(draft, draft), true);
  assertEquals(isIdempotentPendingRetry(draft, draft, teacher), true);
  assertEquals(isIdempotentPendingRetry({ ...draft, class_name: "10/1" }, draft, teacher), false);
  assertEquals(isIdempotentPendingRetry(draft, { ...draft, status: "absence" }, teacher), false);
});

Deno.test("review identity and timestamp must be supplied by the active manager", () => {
  const reviewed = { ...draft, status: "absence", reviewed_by: "Manager A", reviewed_at: "2026-12-04T09:00:00.000Z" };
  assertEquals(hasValidDutyReportReview(reviewed, manager), true);
  assertEquals(hasValidDutyReportReview({ ...reviewed, reviewed_by: "Teacher A" }, manager), false);
  assertEquals(hasValidDutyReportReview({ ...reviewed, reviewed_at: "invalid" }, manager), false);
});
