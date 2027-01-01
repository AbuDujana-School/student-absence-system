import { canAssignExpiredSubstitutionPeriodToday, isSubstitutionDayOpen } from "../reserve_edit_window.ts";

Deno.test("saved reserve assignments remain editable until Muscat midnight", () => {
  const today = "2026-11-25";
  const beforeMidnightMuscat = Date.parse("2026-11-25T19:59:59.999Z");
  const atMidnightMuscat = Date.parse("2026-11-25T20:00:00.000Z");
  if (!isSubstitutionDayOpen(today, beforeMidnightMuscat)) throw new Error("Today must remain editable before Muscat midnight");
  if (isSubstitutionDayOpen(today, atMidnightMuscat)) throw new Error("Today's edit window must close at Muscat midnight");
  if (isSubstitutionDayOpen("2026-11-26", beforeMidnightMuscat)) throw new Error("Future assignments must not be editable before their distribution day");
  if (!isSubstitutionDayOpen("2026-11-26", atMidnightMuscat)) throw new Error("A future assignment becomes editable only on its distribution day");
  if (isSubstitutionDayOpen("2026-11-24", beforeMidnightMuscat)) throw new Error("Past assignments must be read-only");
  if (isSubstitutionDayOpen("2026-02-30", beforeMidnightMuscat)) throw new Error("Invalid dates must never be editable");
});

Deno.test("saved reserve edit preview is separate from the per-period new-assignment gate", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const importPresent = source.includes('import { canAssignExpiredSubstitutionPeriodToday, isSubstitutionDayOpen } from "./reserve_edit_window.ts";');
  if (!importPresent) throw new Error("The timetable edge function must use the shared Muscat-day edit-window helper");
  if (!source.includes("return isSubstitutionDayOpen(assignmentDate);")) throw new Error("The saved-assignment edit predicate must use the exact Muscat day window");
  if (!source.includes("const forEdit=body.forEdit===true;")) throw new Error("Only explicit saved-edit preview requests may open candidate suggestions after lesson time");
  if (!source.includes(":isSubstitutionPeriodOpen(date,lesson.period,periodTimings)||canAssignExpiredSubstitutionPeriodToday(date,todayInMuscat,substitutionPeriodDeadlineMs(date,lesson.period,periodTimings))")) throw new Error("Ordinary previews must keep the existing lesson-end deadline");
  if (!source.includes("const editTeacherDirectory=forEdit?directory.filter")) throw new Error("The other-teachers search directory must be created only for saved edits and filtered by scope");
  if (!source.includes('teacher.role!=="teacher"||!activeTeachingTeacherNames.has(teacher.name)')) throw new Error("The edit search must exclude inactive or non-teaching directory entries");
  if (!source.includes("const reservePeriods=(assignmentRows||[]).filter")) throw new Error("The edit search must include saved reserve assignments when calculating busy periods");
  if (!source.includes("const occupiedPeriods=[...new Set([...teachingPeriods,...reservePeriods])]")) throw new Error("The edit search must combine timetable and saved reserve busy periods");
});


Deno.test("expired lesson entry is allowed only after its known deadline on the same Muscat day", () => {
  const today = "2026-11-25";
  const lessonDeadline = Date.parse("2026-11-25T11:00:00.000Z");
  const afterLessonEnd = Date.parse("2026-11-25T12:00:00.000Z");
  const beforeMuscatMidnight = Date.parse("2026-11-25T19:59:59.999Z");
  const atMuscatMidnight = Date.parse("2026-11-25T20:00:00.000Z");

  if (!canAssignExpiredSubstitutionPeriodToday(today,today,lessonDeadline,afterLessonEnd)) {
    throw new Error("An ended lesson must be recordable on the same day");
  }
  if (!canAssignExpiredSubstitutionPeriodToday(today,today,lessonDeadline,beforeMuscatMidnight)) {
    throw new Error("The same-day exception remains open until Muscat midnight");
  }
  if (canAssignExpiredSubstitutionPeriodToday("2026-11-24",today,lessonDeadline,afterLessonEnd)) {
    throw new Error("A past date must never use the exception");
  }
  if (canAssignExpiredSubstitutionPeriodToday("2026-11-26",today,lessonDeadline,afterLessonEnd)) {
    throw new Error("A future date must never use the exception early");
  }
  if (canAssignExpiredSubstitutionPeriodToday(today,"2026-11-26",lessonDeadline,atMuscatMidnight)) {
    throw new Error("The previous day closes exactly at Muscat midnight");
  }
  if (canAssignExpiredSubstitutionPeriodToday(today,today,null,afterLessonEnd)) {
    throw new Error("Unknown period timing must fail closed");
  }
  if (canAssignExpiredSubstitutionPeriodToday(today,today,afterLessonEnd+60_000,afterLessonEnd)) {
    throw new Error("A period whose deadline has not passed must remain blocked");
  }
});

Deno.test("past dates are blocked for single save, batch save, and new-assignment preview", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const pastSaveGuards = source.match(/if\(assignmentDate<todayInMuscat\)return reply\(409/g) || [];
  if (pastSaveGuards.length !== 2) throw new Error("Single and batch save must both block past dates for every role");
  if (!source.includes('if(date&&date<todayInMuscat&&["timetable_substitution_preview","timetable_substitution_batch_preview"].includes(actionName))')) {
    throw new Error("New-assignment previews must reject past dates");
  }
  if (!source.includes("substitutionPeriodDeadlineMs(assignmentDate,item.period,periodTimings)")) {
    throw new Error("Batch save must use the actual per-period deadline");
  }
  if (!source.includes("substitutionPeriodDeadlineMs(assignmentDate,cell.period,periodTimings)")) {
    throw new Error("Batch preview must use the actual per-period deadline");
  }
  if (!source.includes("substitutionPeriodDeadlineMs(date,lesson.period,periodTimings)")) {
    throw new Error("Single preview must use the actual per-period deadline");
  }
  const migration = await Deno.readTextFile(new URL("../../../migrations/20261207100000_allow_same_day_expired_substitution_assignment.sql", import.meta.url));
  if (!migration.includes("v_date < (now() at time zone 'Asia/Muscat')::date")) {
    throw new Error("The SQL creation RPC must reject all past dates");
  }
  if (!migration.includes("p_assignment_date = (now() AT TIME ZONE 'Asia/Muscat')::date")) {
    throw new Error("Saved editing must be restricted to the exact distribution day");
  }
});
