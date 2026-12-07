const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

Deno.test("reserve server permissions follow each lesson's configured end time", () => {
  assert(source.includes("function substitutionPeriodDeadlineMs"), "The server must calculate a deadline for each period");
  assert(source.includes("function isSubstitutionPeriodOpen"), "The server must expose a shared per-period open-window check");
  assert(source.includes("loadSubstitutionPeriodTimings"), "The server must read the school's configured period timings");
  assert(source.includes("isSubstitutionPeriodOpen(assignmentDate,period,periodTimings)"), "Single new assignments must be blocked after the lesson deadline");
  assert(source.includes("normalized.some((item:any)=>!isSubstitutionPeriodOpen(assignmentDate,item.period,periodTimings)&&!canAssignExpiredSubstitutionPeriodToday(assignmentDate,todayInMuscat,substitutionPeriodDeadlineMs(assignmentDate,item.period,periodTimings)))"), "Batch additions must validate each period deadline while allowing only ended periods on today's Muscat date");
  assert(source.includes('if(principal.type!=="admin"&&!isSubstitutionPeriodOpen(assignmentDate,period,periodTimings)&&!canAssignExpiredSubstitutionPeriodToday(assignmentDate,todayInMuscat,substitutionPeriodDeadlineMs(assignmentDate,period,periodTimings)))'), "Single additions may bypass the period deadline only after that same-day lesson has ended");
  assert(source.includes("planningTimetable=principal.type===\"admin\"?timetable:") &&
    source.includes("canAssignExpiredSubstitutionPeriodToday(assignmentDate,todayInMuscat,substitutionPeriodDeadlineMs(assignmentDate,cell.period,periodTimings))"), "Batch preview may include an ended lesson only on its current Muscat date");
  assert(source.includes('blockReason:periodOpen?null:"period_passed"'), "Single preview must explain that an expired lesson cannot receive a new assignment");
  assert(source.includes("isSubstitutionAssignmentEditableUntilDayEnd(cancellationDate,todayInMuscat)"), "Individual deletion must remain available through the assigned day");
  assert(source.includes("isSubstitutionAssignmentEditableUntilDayEnd(assignmentDate,todayInMuscat)"), "Group deletion must remain available through the assigned day");
  assert(source.includes("isSubstitutionAssignmentEditableUntilDayEnd(editableAssignment.assignment_date,todayInMuscat)"), "Saved assignment reassignment must remain available through the assigned day");
  assert(source.includes("hasReservePermission&&isSubstitutionAssignmentEditableUntilDayEnd(row.assignment_date,todayInMuscat)"), "Archive edit grants must follow the assignment day and coordinator scope");
  assert(source.includes("canDelete:Boolean(activeVersion.data"), "Archive rows must expose a separate delete permission");
});

Deno.test("saved reserve records are editable and deletable only on their exact Muscat distribution day", async () => {
  const helper = await Deno.readTextFile(new URL("../reserve_edit_window.ts", import.meta.url));
  assert(source.includes('import { canAssignExpiredSubstitutionPeriodToday, isSubstitutionDayOpen } from "./reserve_edit_window.ts";') &&
    source.includes("return isSubstitutionDayOpen(assignmentDate);"),
    "All saved edit and delete permissions must use the shared Muscat-day window");
  assert(helper.includes("if (date !== today) return false;"),
    "A saved assignment must be read-only before and after its exact distribution date");
  assert(source.includes('principal.type==="admin"?isSubstitutionAssignmentEditableUntilDayEnd(row.assignment_date,todayInMuscat)'),
    "Admin delete permissions must use the same exact-day cutoff as coordinators");
  assert(source.includes('return !isSubstitutionAssignmentEditableUntilDayEnd(row.assignment_date,todayInMuscat);'),
    "Batch saved-record edits must reject dates outside their exact Muscat distribution day");
  assert(!source.includes('String(row.assignment_date||"")!==todayInMuscat'),
    "No alternate archive path may bypass the shared exact-day edit gate");
});
