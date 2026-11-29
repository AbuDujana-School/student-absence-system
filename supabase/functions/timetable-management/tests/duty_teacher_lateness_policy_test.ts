import {
  buildDutyTeacherLatenessEvents,
  hasDutyTeacherLatenessReportGrant,
} from "../duty_teacher_lateness_policy.ts";

function equal(actual: unknown, expected: unknown, message: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(message + ": expected " + JSON.stringify(expected) + ", received " + JSON.stringify(actual));
  }
}

Deno.test("one teacher is counted once when several no-teacher classes share the same period", () => {
  const events = buildDutyTeacherLatenessEvents([
    { className: "9/1", lessons: [{ teacherName: "أحمد سالم", subject: "اللغة العربية" }] },
    { className: "9/2", lessons: [{ teacherName: "أحمد سالم", subject: "اللغة العربية" }] },
    { className: "10/1", lessons: [{ teacherName: "سالم علي", subject: "الرياضيات" }] },
  ]);
  equal(events, [
    { teacherName: "أحمد سالم", classNames: ["9/1", "9/2"], subjects: ["اللغة العربية"] },
    { teacherName: "سالم علي", classNames: ["10/1"], subjects: ["الرياضيات"] },
  ], "Teacher count must be unique within one period");
});

Deno.test("unresolved or blank teacher names are never logged", () => {
  const events = buildDutyTeacherLatenessEvents([
    { className: "9/1", lessons: [{ teacherName: "", subject: "رياضيات" }, { subject: "لغة عربية" }] },
    { className: "9/2", lessons: [{ teacherName: null, subject: "علوم" }] },
  ]);
  equal(events, [], "Unresolved teacher identity must not be guessed");
});

Deno.test("Arabic spelling variants resolve to one teacher event", () => {
  const events = buildDutyTeacherLatenessEvents([
    { className: "9/1", lessons: [{ teacherName: "أحمد سالم", subject: "لغة عربية" }] },
    { className: "9/2", lessons: [{ teacherName: "احمد سالم", subject: "لغة عربية" }] },
  ]);
  equal(events, [
    { teacherName: "أحمد سالم", classNames: ["9/1", "9/2"], subjects: ["لغة عربية"] },
  ], "One canonical teacher must not be counted twice");
});

Deno.test("report visibility requires an explicit report grant or admin-records-center grant", () => {
  if (!hasDutyTeacherLatenessReportGrant({ reportDutyTeacherLateness: true })) {
    throw new Error("Explicit report permission was denied");
  }
  if (!hasDutyTeacherLatenessReportGrant({ additionalAdminOverrides: { reportDutyTeacherLateness: true } })) {
    throw new Error("Additional Admin report override was denied");
  }
  if (!hasDutyTeacherLatenessReportGrant({}, true)) {
    throw new Error("Admin-records-center grant was denied");
  }
  if (hasDutyTeacherLatenessReportGrant({ reportSubstitutionDistribution: true })) {
    throw new Error("Reserve-report permission must not unlock duty-teacher lateness");
  }
  if (hasDutyTeacherLatenessReportGrant({ reports: true })) {
    throw new Error("Legacy broad reports permission must not unlock duty-teacher lateness");
  }
});
