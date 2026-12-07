import { canAssignExpiredSubstitutionPeriodToday, isSubstitutionAssignmentDateOpen, isSubstitutionDayOpen } from "../reserve_edit_window.ts";

Deno.test("saved reserve assignments remain editable on today and future dates, but never in the past", () => {
  const today = "2026-11-25";
  const beforeMidnightMuscat = Date.parse("2026-11-25T19:59:59.999Z");
  const atMidnightMuscat = Date.parse("2026-11-25T20:00:00.000Z");
  if (!isSubstitutionAssignmentDateOpen(today, beforeMidnightMuscat)) throw new Error("Today's saved assignment must remain editable before Muscat midnight");
  if (!isSubstitutionAssignmentDateOpen(today, atMidnightMuscat)) throw new Error("Today's saved assignment must close when the Muscat day ends");
  if (!isSubstitutionAssignmentDateOpen("2026-11-26", beforeMidnightMuscat)) throw new Error("A future saved assignment must remain editable until its own date has passed");
  if (isSubstitutionAssignmentDateOpen("2026-11-24", beforeMidnightMuscat)) throw new Error("Past assignments must be read-only");
  if (isSubstitutionAssignmentDateOpen("2026-02-30", beforeMidnightMuscat)) throw new Error("Invalid dates must never be editable");
});

Deno.test("saved reserve edit preview is separate from the per-period new-assignment gate", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const importPresent = source.includes('import { canAssignExpiredSubstitutionPeriodToday, isSubstitutionAssignmentDateOpen, isSubstitutionDayOpen } from "./reserve_edit_window.ts";');
  if (!importPresent) throw new Error("The timetable edge function must use the shared saved-assignment date window");
  if (!source.includes("return isSubstitutionAssignmentDateOpen(assignmentDate);")) throw new Error("Saved-assignment edit predicate must allow today/future dates and reject past dates");
  if (!source.includes("const forEdit=body.forEdit===true;")) throw new Error("Only explicit saved-edit preview requests may open candidate suggestions after lesson time");
  if (!source.includes(":isSubstitutionPeriodOpen(date,lesson.period,periodTimings)")) throw new Error("Ordinary previews must keep the existing lesson-end deadline");
  if (!source.includes("const editTeacherDirectory=forEdit?directory.filter")) throw new Error("The other-teachers search directory must be created only for saved edits and filtered by scope");
  if (!source.includes('teacher.role!=="teacher"||!activeTeachingTeacherNames.has(teacher.name)')) throw new Error("The edit search must exclude inactive or non-teaching directory entries");
  if (!source.includes("const reservePeriods=(assignmentRows||[]).filter")) throw new Error("The edit search must include saved reserve assignments when calculating busy periods");
  if (!source.includes("const occupiedPeriods=[...new Set([...teachingPeriods,...reservePeriods])]")) throw new Error("The edit search must combine timetable and saved reserve busy periods");
});


Deno.test("expired lesson assignment is allowed only on the current Muscat school day", () => {
  const today = "2026-11-25";
  const lessonDeadline = Date.parse("2026-11-25T11:00:00.000Z");
  const afterLessonEnd = Date.parse("2026-11-25T12:00:00.000Z");
  const beforeMuscatMidnight = Date.parse("2026-11-25T19:59:59.999Z");
  const atMuscatMidnight = Date.parse("2026-11-25T20:00:00.000Z");

  if (!canAssignExpiredSubstitutionPeriodToday(today, today, lessonDeadline, afterLessonEnd)) {
    throw new Error("An expired lesson must remain recordable during the same Muscat school day");
  }
  if (!canAssignExpiredSubstitutionPeriodToday(today, today, lessonDeadline, beforeMuscatMidnight)) {
    throw new Error("The exception must remain available until Muscat midnight");
  }
  if (canAssignExpiredSubstitutionPeriodToday("2026-11-24", today, lessonDeadline, afterLessonEnd)) {
    throw new Error("Past school days must remain blocked");
  }
  if (canAssignExpiredSubstitutionPeriodToday("2026-11-26", today, lessonDeadline, afterLessonEnd)) {
    throw new Error("Future dates must not use the expired-period exception");
  }
  if (canAssignExpiredSubstitutionPeriodToday(today, "2026-11-26", lessonDeadline, atMuscatMidnight)) {
    throw new Error("The previous day's exception must close exactly at Muscat midnight");
  }
  if (canAssignExpiredSubstitutionPeriodToday("2026-02-30", "2026-02-30", lessonDeadline, afterLessonEnd)) {
    throw new Error("Invalid calendar dates must never be accepted");
  }
  if (canAssignExpiredSubstitutionPeriodToday(today, today, null, afterLessonEnd)) {
    throw new Error("Missing or invalid period timings must fail closed");
  }
  if (canAssignExpiredSubstitutionPeriodToday(today, today, afterLessonEnd + 60_000, afterLessonEnd)) {
    throw new Error("A lesson whose deadline has not passed must not use the expired-period exception");
  }
});


Deno.test("new reserve preview and save paths share the current-day expired-period exception", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  if (!source.includes("!isSubstitutionPeriodOpen(assignmentDate,period,periodTimings)&&!canAssignExpiredSubstitutionPeriodToday(assignmentDate,todayInMuscat,substitutionPeriodDeadlineMs(assignmentDate,period,periodTimings))")) {
    throw new Error("Single assignment save must allow ended lessons only on today's Muscat date");
  }
  if (!source.includes("normalized.some((item:any)=>!isSubstitutionPeriodOpen(assignmentDate,item.period,periodTimings)&&!canAssignExpiredSubstitutionPeriodToday(assignmentDate,todayInMuscat,substitutionPeriodDeadlineMs(assignmentDate,item.period,periodTimings)))")) {
    throw new Error("Batch save must apply the same current-day exception");
  }
  if (!source.includes("isSubstitutionPeriodOpen(date,lesson.period,periodTimings)||canAssignExpiredSubstitutionPeriodToday(date,todayInMuscat,substitutionPeriodDeadlineMs(date,lesson.period,periodTimings))")) {
    throw new Error("Single preview must expose candidates for today's ended lessons");
  }
  if (!source.includes("isSubstitutionPeriodOpen(assignmentDate,cell.period,periodTimings)||canAssignExpiredSubstitutionPeriodToday(assignmentDate,todayInMuscat,substitutionPeriodDeadlineMs(assignmentDate,cell.period,periodTimings))")) {
    throw new Error("Batch preview must include today's ended lessons");
  }
  const migration = await Deno.readTextFile(new URL("../../../migrations/20261207100000_allow_same_day_expired_substitution_assignment.sql", import.meta.url));
  if (!migration.includes("v_date is distinct from (now() at time zone 'Asia/Muscat')::date")) {
    throw new Error("The SQL creation RPC migration must enforce the same strict Muscat-day boundary");
  }
});


Deno.test("late new-assignment exception remains restricted to the current Muscat day", () => {
  const distributionDate = "2026-11-25";
  const beforeMidnight = Date.parse("2026-11-25T19:59:59.999Z");
  const midnight = Date.parse("2026-11-25T20:00:00.000Z");
  if (!isSubstitutionDayOpen(distributionDate, beforeMidnight)) throw new Error("The same-day late-addition exception remains open until Muscat midnight");
  if (isSubstitutionDayOpen("2026-11-24", beforeMidnight)) throw new Error("Past dates must never use the late-addition exception");
  if (isSubstitutionDayOpen("2026-11-26", beforeMidnight)) throw new Error("Future dates must not use the late-addition exception");
  if (isSubstitutionDayOpen(distributionDate, midnight)) throw new Error("The late-addition exception must close at Muscat midnight");
});


Deno.test("old reserve dates are rejected for preview and saving for every role", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const pastDateGuards = source.match(/if\(assignmentDate<todayInMuscat\)return reply\(409/g) || [];
  if (pastDateGuards.length !== 2) {
    throw new Error("Single and batch saves must both reject past dates for every role");
  }
  if (!source.includes('if(date&&date<todayInMuscat&&["timetable_substitution_preview","timetable_substitution_batch_preview"].includes(actionName))')) {
    throw new Error("Past dates must not expose new-assignment candidate previews");
  }
});
