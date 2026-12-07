const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

Deno.test("reserve server permissions follow each lesson's configured end time", () => {
  assert(source.includes("function substitutionPeriodDeadlineMs"), "The server must calculate a deadline for each period");
  assert(source.includes("function isSubstitutionPeriodOpen"), "The server must expose a shared per-period open-window check");
  assert(source.includes("loadSubstitutionPeriodTimings"), "The server must read the school's configured period timings");
  assert(source.includes("isSubstitutionPeriodOpen(assignmentDate,period,periodTimings)"), "Single new assignments must be blocked after the lesson deadline");
  assert(source.includes("normalized.some((item:any)=>!isSubstitutionPeriodOpen(assignmentDate,item.period,periodTimings)&&!canAssignExpiredSubstitutionPeriodToday(assignmentDate,todayInMuscat,substitutionPeriodDeadlineMs(assignmentDate,item.period,periodTimings)))"), "Batch additions must use the current-day-only exception for ended lessons");
  assert(source.includes('if(principal.type!=="admin"&&!isSubstitutionPeriodOpen(assignmentDate,period,periodTimings)&&!canAssignExpiredSubstitutionPeriodToday('), "Single additions after the lesson deadline must use the current-day-only exception");
  assert(source.includes("planningTimetable=principal.type===\"admin\"?timetable:"), "Batch preview must not suggest new assignments for expired lessons");
  assert(source.includes('blockReason:periodOpen?null:"period_passed"'), "Single preview must explain that an expired lesson cannot receive a new assignment");
  assert(source.includes("isSubstitutionAssignmentEditableUntilDayEnd(cancellationDate,todayInMuscat)"), "Individual deletion must remain available through the assigned day");
  assert(source.includes("isSubstitutionAssignmentEditableUntilDayEnd(assignmentDate,todayInMuscat)"), "Group deletion must remain available through the assigned day");
  assert(source.includes("isSubstitutionAssignmentEditableUntilDayEnd(editableAssignment.assignment_date,todayInMuscat)"), "Saved assignment reassignment must remain available through the assigned day");
  assert(source.includes("hasReservePermission&&isSubstitutionAssignmentEditableUntilDayEnd(row.assignment_date,todayInMuscat)"), "Archive edit grants must follow the assignment day and coordinator scope");
  assert(source.includes("canDelete:Boolean(activeVersion.data"), "Archive rows must expose a separate delete permission");
});

Deno.test("authorized future reserve assignments remain editable and deletable until their assigned Muscat day ends", () => {
  assert(source.includes('import { canAssignExpiredSubstitutionPeriodToday, isSubstitutionAssignmentDateOpen, isSubstitutionDayOpen } from "./reserve_edit_window.ts";') &&
    source.includes("return isSubstitutionAssignmentDateOpen(assignmentDate);"),
    "Saved assignments must remain editable from their assigned date through its Muscat-day end");
  assert(source.includes('principal.type==="admin"?isSubstitutionAssignmentEditableUntilDayEnd(row.assignment_date,todayInMuscat)'),
    "Admin deletion permissions must use the same assigned-day cutoff as coordinators");
  assert(source.includes('return !isSubstitutionAssignmentEditableUntilDayEnd(row.assignment_date,todayInMuscat);'),
    "Batch edits must allow future dates while rejecting dates already in the past");
  assert(!source.includes('String(row.assignment_date||"")!==todayInMuscat'),
    "Admin batch edits must not be restricted to today when the assignment is in the future");
});


import { isSubstitutionAssignmentDateOpen } from "../reserve_edit_window.ts";

Deno.test("saved reserve assignments are editable through their own Muscat day but never in the past", () => {
  const now = new Date("2026-12-07T06:00:00.000Z").getTime(); // 10:00 in Muscat
  assert(isSubstitutionAssignmentDateOpen("2026-12-07", now), "Today's saved reserve must remain editable until Muscat day-end");
  assert(isSubstitutionAssignmentDateOpen("2026-12-08", now), "A future saved reserve must remain editable until its assigned day ends");
  assert(isSubstitutionAssignmentDateOpen("2026-12-14", now), "Future reserve dates must not be blocked merely because they are not today");
  assert(!isSubstitutionAssignmentDateOpen("2026-12-06", now), "A past reserve date must not be editable");
  assert(!isSubstitutionAssignmentDateOpen("2026-12-07T00:00:00Z", now), "Datetime values must not pass strict ISO date validation");
  assert(!isSubstitutionAssignmentDateOpen("2026-02-30", now), "Impossible calendar dates must not pass validation");
});
