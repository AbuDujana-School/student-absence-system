import {
  buildLessonNotificationEvents,
  buildLessonNotificationCopy,
  buildInitialLessonNotificationDeliveryRows,
  substitutionAssignmentsToLessonCells,
  hasTeacherRecordedAttendanceForPeriod,
  dueLessonNotificationPeriods,
  isLessonNotificationEventWithinWindow,
  isEligibleLessonNotificationPrincipal,
  isAllowedPushEndpoint,
  isLessonNotificationDeliveryForTeacher,
  obsoleteLessonNotificationRetryIds,
  muscatWallTimeToIso,
  muscatDateAndWeekday,
  isMuscatSchoolDay,
  type LessonCell,
} from "./policy.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const cells: LessonCell[] = [
  { matched_teacher_name: "أحمد", weekday: "الأحد", period: 4, cell_status: "teaching", class_sections: ["8/2"], subject: "الرياضيات" },
  { matched_teacher_name: "أحمد", weekday: "الأحد", period: 6, cell_status: "teaching", class_sections: ["9/1"], subject: "الرياضيات" },
  { matched_teacher_name: "أحمد", weekday: "الاثنين", period: 1, cell_status: "teaching", class_sections: ["7/1"], subject: "الرياضيات" },
  { matched_teacher_name: "سالم", weekday: "الأحد", period: 4, cell_status: "teaching", class_sections: ["10/1"], subject: "العلوم" },
  { matched_teacher_name: "أحمد", weekday: "الأحد", period: 5, cell_status: "free", class_sections: [], subject: "" },
];
Deno.test("notification dispatch uses the Muscat school calendar across UTC midnight boundaries", () => {
  const cases = [
    ["2026-12-19T19:59:59.000Z", "2026-12-19", "السبت", false],
    ["2026-12-19T20:00:00.000Z", "2026-12-20", "الأحد", true],
    ["2026-12-24T19:59:59.000Z", "2026-12-24", "الخميس", true],
    ["2026-12-24T20:00:00.000Z", "2026-12-25", "الجمعة", false],
    ["2026-12-25T20:00:00.000Z", "2026-12-26", "السبت", false],
  ] as const;
  for (const [timestamp, expectedDate, expectedWeekday, expectedSchoolDay] of cases) {
    const instant = new Date(timestamp);
    const resolved = muscatDateAndWeekday(instant);
    assert(resolved.date === expectedDate, `Muscat date mismatch at ${timestamp}: ${resolved.date}`);
    assert(resolved.weekday === expectedWeekday, `Muscat weekday mismatch at ${timestamp}: ${resolved.weekday}`);
    assert(isMuscatSchoolDay(instant) === expectedSchoolDay,
      `school-day gate mismatch at ${timestamp} (${resolved.weekday})`);
  }
});

Deno.test("invalid timestamps fail closed for the Muscat school-day gate", () => {
  let rejected = false;
  try {
    isMuscatSchoolDay(new Date(Number.NaN));
  } catch {
    rejected = true;
  }
  assert(rejected, "an invalid instant must not be treated as a school day");
});

Deno.test("new delivery rows are eligible in the same dispatcher cycle", () => {
  const now = new Date("2026-12-06T03:08:00.120Z");
  const rows = buildInitialLessonNotificationDeliveryRows(
    [
      { id: "event-ahmed-1", teacherName: "أحمد" },
      { id: "event-saleh-1", teacherName: "صالح" },
    ],
    [
      { teacher_name: "أحمد", endpoint: "https://fcm.googleapis.com/device-a" },
      { teacher_name: "أحمد", endpoint: "https://fcm.googleapis.com/device-b" },
      { teacher_name: "سالم", endpoint: "https://fcm.googleapis.com/device-c" },
      { teacher_name: "صالح", endpoint: "https://fcm.googleapis.com/device-d" },
    ],
    now,
  );

  assert(rows.length === 3, "delivery rows were not limited to subscriptions owned by due-event teachers");
  assert(rows.filter((row) => row.event_id === "event-ahmed-1").length === 2, "all of the teacher's devices were not included");
  assert(rows.filter((row) => row.event_id === "event-saleh-1").length === 1, "unrelated devices were incorrectly included");
  assert(rows.every((row) => row.retry_after === now.toISOString()), "new rows did not reuse the dispatcher's captured timestamp");
  assert(rows.every((row) => Date.parse(row.retry_after) <= now.getTime()), "a newly inserted delivery could remain ineligible until the next minute");
});

Deno.test("only assigned or confirmed substitution rows for the active date and timetable version become notification cells", () => {
  const reserveCells = substitutionAssignmentsToLessonCells([
    {
      version_id: "version-a", assignment_date: "2026-12-06", weekday: "الأحد", period: 3,
      teacher_name: "مجيد العجمي", assignment_type: "substitution", status: "assigned",
      class_sections: ["4/9"], subject: "اللغة الإنجليزية",
    },
    {
      version_id: "version-a", assignment_date: "2026-12-06", weekday: "الأحد", period: 4,
      teacher_name: "أحمد", assignment_type: "substitution", status: "confirmed",
      class_sections: ["5/1"], subject: "الرياضيات",
    },
    {
      version_id: "version-a", assignment_date: "2026-12-06", weekday: "الأحد", period: 5,
      teacher_name: "ملغى", assignment_type: "substitution", status: "cancelled",
      class_sections: ["6/1"], subject: "العلوم",
    },
    {
      version_id: "version-a", assignment_date: "2026-12-06", weekday: "الأحد", period: 5,
      teacher_name: "مكتمل", assignment_type: "substitution", status: "completed",
      class_sections: ["6/2"], subject: "العلوم",
    },
    {
      version_id: "version-b", assignment_date: "2026-12-06", weekday: "الأحد", period: 5,
      teacher_name: "نسخة أخرى", assignment_type: "substitution", status: "assigned",
      class_sections: ["6/3"], subject: "العلوم",
    },
    {
      version_id: "version-a", assignment_date: "2026-12-07", weekday: "الاثنين", period: 5,
      teacher_name: "يوم آخر", assignment_type: "substitution", status: "assigned",
      class_sections: ["6/4"], subject: "العلوم",
    },
    {
      version_id: "version-a", assignment_date: "2026-12-06", weekday: "الأحد", period: 5,
      teacher_name: "مناوبة", assignment_type: "duty", status: "assigned",
      class_sections: ["6/5"], subject: "—",
    },
  ], { date: "2026-12-06", weekday: "الأحد", scheduleVersionId: "version-a" });

  assert(reserveCells.length === 2, "cancelled, completed, stale-version, other-date, or non-substitution rows were included");
  const majeed = reserveCells.find((cell) => cell.matched_teacher_name === "مجيد العجمي");
  assert(majeed?.notification_source === "substitution", "reserve source marker was not retained");
  assert(majeed?.cell_status === "teaching", "an active reserve assignment was not treated as a notification lesson");
  assert(Array.isArray(majeed?.class_sections) && majeed.class_sections[0] === "4/9", "reserve class was not preserved");
  assert(majeed?.subject === "اللغة الإنجليزية", "reserve subject was not preserved");
});

Deno.test("reserve lesson notifications are separate from normal lessons and name the reserve duty", () => {
  const reserveCells = substitutionAssignmentsToLessonCells([{
    version_id: "version-a", assignment_date: "2026-12-06", weekday: "الأحد", period: 3,
    teacher_name: "مجيد العجمي", assignment_type: "substitution", status: "assigned",
    class_sections: ["4/9"], subject: "اللغة الإنجليزية",
  }], { date: "2026-12-06", weekday: "الأحد", scheduleVersionId: "version-a" });
  const events = buildLessonNotificationEvents({
    teacherName: "مجيد العجمي",
    date: "2026-12-06",
    weekday: "الأحد",
    scheduleVersionId: "version-a",
    cells: [
      { matched_teacher_name: "مجيد العجمي", weekday: "الأحد", period: 3, cell_status: "teaching", class_sections: ["1/11"], subject: "اللغة الإنجليزية" },
      ...reserveCells,
    ],
    periodTimings: { "3": { start: "09:00", end: "09:45" } },
  });

  assert(events.length === 4, "normal and reserve start/end events were not kept distinct");
  const normalStart = events.find((event) => event.kind === "start" && !event.isReserve);
  const reserveStart = events.find((event) => event.kind === "start" && event.isReserve);
  const reserveEnd = events.find((event) => event.kind === "ending_soon" && event.isReserve);
  assert(normalStart && reserveStart && reserveEnd, "normal or reserve events are missing");
  assert(!normalStart.id.includes(":reserve:"), "normal lesson event identity changed");
  assert(reserveStart.id.includes(":reserve:start"), "reserve event identity is not distinct");
  const startCopy = buildLessonNotificationCopy({
    period: 3, kind: "start", isReserve: true,
    scheduledAt: reserveStart.scheduledAt, classSections: reserveStart.classSections, subject: reserveStart.subject,
  });
  assert(startCopy.title === "لديك حصة احتياط بعد دقيقتين", "reserve start title is not explicit");
  assert(startCopy.body.includes("للصف 4/9"), "reserve class is not shown");
  assert(startCopy.body.includes("اللغة الإنجليزية"), "reserve subject is not shown");
  const endCopy = buildLessonNotificationCopy({
    period: 3, kind: "ending_soon", isReserve: true,
    scheduledAt: reserveEnd.scheduledAt, classSections: reserveEnd.classSections, subject: reserveEnd.subject,
  });
  assert(endCopy.title === "تذكير بنهاية حصة الاحتياط", "reserve ending title is not explicit");
  assert(endCopy.body.includes("تبقّت دقيقتان"), "reserve ending reminder timing is missing");
});


Deno.test("only the authenticated teacher's teaching periods for the selected weekday are included", () => {
  const events = buildLessonNotificationEvents({
    teacherName: "أحمد", date: "2026-12-06", weekday: "الأحد", cells,
    periodTimings: {
      "4": { start: "09:45", end: "10:30" },
      "5": { start: "10:35", end: "11:20" },
      "6": { start: "11:25", end: "12:10" },
    },
  });
  assert(events.length === 4, "expected two alerts for periods 4 and 6 only");
  assert(events.every(event => event.teacherName === "أحمد"), "foreign teacher leaked into results");
  assert(events.every(event => event.weekday === "الأحد"), "another weekday leaked into results");
  assert(new Set(events.map(event => event.period)).size === 2, "unexpected period was included");
  assert(events.some(event => event.period === 4 && event.kind === "start"), "period 4 start missing");
  assert(events.find(event => event.period === 4 && event.kind === "start")?.scheduledAt === "2026-12-06T05:43:00.000Z",
    "start alert was not scheduled two minutes before the lesson");
  assert(events.some(event => event.period === 6 && event.kind === "ending_soon"), "period 6 reminder missing");
});

Deno.test("duplicate timetable rows merge class sections without duplicating alerts", () => {
  const secondClass: LessonCell = {
    matched_teacher_name: "أحمد", weekday: "الأحد", period: 4,
    cell_status: "teaching", class_sections: ["8/3"], subject: "الرياضيات",
  };
  const events = buildLessonNotificationEvents({
    teacherName: "أحمد", date: "2026-12-06", weekday: "الأحد",
    cells: [cells[0], secondClass, cells[0]],
    periodTimings: { "4": { start: "09:45", end: "10:30" } },
  });
  assert(events.length === 2, "duplicate source rows created duplicate notifications");
  assert(events[0].id.includes("active:أحمد:2026-12-06:4:"), "event identity is not stable");
  assert(events.every(event => event.classSections.includes("8/2") && event.classSections.includes("8/3")),
    "class sections from duplicate teacher-period rows were lost");
  assert(events.every(event => event.subject === "الرياضيات"), "duplicate subjects were not normalized");
});

Deno.test("Muscat wall-clock conversion uses UTC+4", () => {
  assert(muscatWallTimeToIso("2026-12-06", "09:45") === "2026-12-06T05:45:00.000Z", "incorrect Muscat conversion");
});

Deno.test("invalid date, weekday, or missing end time never creates a guessed ending reminder", () => {
  const invalid = buildLessonNotificationEvents({
    teacherName: "أحمد", date: "2026-02-30", weekday: "الأحد", cells: [cells[0]],
    periodTimings: { "4": { start: "09:45" } },
  });
  assert(invalid.length === 0, "invalid date was accepted");
  const validWithoutEnd = buildLessonNotificationEvents({
    teacherName: "أحمد", date: "2026-12-06", weekday: "الأحد", cells: [cells[0]],
    periodTimings: { "4": { start: "09:45" } },
  });
  assert(validWithoutEnd.length === 1 && validWithoutEnd[0].kind === "start", "end time was guessed");
});


Deno.test("weekday must match the actual Muscat calendar date", () => {
  const events = buildLessonNotificationEvents({
    teacherName: "أحمد", date: "2026-12-06", weekday: "الاثنين", cells: [cells[0]],
    periodTimings: { "4": { start: "09:45", end: "10:30" } },
  });
  assert(events.length === 0, "a mismatched weekday was accepted");
});


Deno.test("invalid or reversed period end times never create ending reminders", () => {
  const events = buildLessonNotificationEvents({
    teacherName: "أحمد", date: "2026-12-06", weekday: "الأحد", cells: [cells[0]],
    periodTimings: { "4": { start: "10:30", end: "09:45" } },
  });
  assert(events.length === 1 && events[0].kind === "start", "invalid period end created a reminder");
});


Deno.test("ending reminder is exactly two minutes before the configured lesson end", () => {
  const events = buildLessonNotificationEvents({
    teacherName: "أحمد", date: "2026-12-06", weekday: "الأحد", cells: [cells[0]],
    periodTimings: { "4": { start: "09:45", end: "10:30" } },
  });
  const reminder = events.find((event) => event.kind === "ending_soon");
  assert(reminder?.scheduledAt === "2026-12-06T06:28:00.000Z", "reminder was not scheduled exactly two minutes before the end");
});

Deno.test("eighth-period alerts are supported only when the active timetable provides its timing", () => {
  const eighth: LessonCell = {
    matched_teacher_name: "أحمد", weekday: "الأحد", period: 8,
    cell_status: "teaching", class_sections: ["10/1"], subject: "الفيزياء",
  };
  const events = buildLessonNotificationEvents({
    teacherName: "أحمد", date: "2026-12-06", weekday: "الأحد", cells: [eighth],
    periodTimings: { "8": { start: "13:00", end: "13:45" } },
  });
  assert(events.length === 2 && events.every((event) => event.period === 8), "period eight was not handled");
});


Deno.test("event identity changes when the active timetable version changes", () => {
  const input = {
    teacherName: "أحمد", date: "2026-12-06", weekday: "الأحد",
    cells: [cells[0]], periodTimings: { "4": { start: "09:45", end: "10:30" } },
  };
  const first = buildLessonNotificationEvents({ ...input, scheduleVersionId: "version-a" });
  const second = buildLessonNotificationEvents({ ...input, scheduleVersionId: "version-b" });
  assert(first.length === 2 && second.length === 2, "expected two events per timetable version");
  assert(first[0].id !== second[0].id, "a changed timetable reused an old event identity");
});

Deno.test("retry eligibility is bounded, excludes future events, and accepts the exact grace boundary", () => {
  const now = new Date("2026-12-06T06:00:00.000Z");
  assert(
    isLessonNotificationEventWithinWindow("2026-12-06T05:56:00.000Z", now, 10 * 60_000),
    "a retryable event just outside the initial 3-minute window was rejected",
  );
  assert(
    !isLessonNotificationEventWithinWindow("2026-12-06T05:56:00.000Z", now, 3 * 60_000),
    "the initial alert window unexpectedly expanded",
  );
  assert(
    isLessonNotificationEventWithinWindow("2026-12-06T05:50:00.000Z", now, 10 * 60_000),
    "the exact 10-minute retry boundary was rejected",
  );
  assert(
    !isLessonNotificationEventWithinWindow("2026-12-06T05:49:59.999Z", now, 10 * 60_000),
    "an expired retry event remained eligible",
  );
  assert(
    !isLessonNotificationEventWithinWindow("2026-12-06T06:00:01.000Z", now, 10 * 60_000),
    "a future event was treated as due",
  );
  assert(
    !isLessonNotificationEventWithinWindow("not-a-date", now, 10 * 60_000),
    "an invalid event timestamp was accepted",
  );
});

Deno.test("due-period discovery schedules the start alert two minutes before the lesson", () => {
  const now = new Date("2026-12-06T05:43:00.000Z");
  const after = new Date(now.getTime() - 180_000);
  const periods = dueLessonNotificationPeriods("2026-12-06", {
    "4": { start: "09:45", end: "10:30" },
  }, now, after);
  assert(periods.includes(4), "the two-minute early start alert was not discovered");
});

Deno.test("due-period discovery supports explicit ends and configured durations", () => {
  const now = new Date("2026-12-06T06:28:00.000Z");
  const after = new Date(now.getTime() - 180_000);
  const periods = dueLessonNotificationPeriods("2026-12-06", {
    "4": { start: "09:45", end: "10:30" },
    "5": { start: "09:45", durationMinutes: 45 },
    "6": { start: "09:45", duration_minutes: 45 },
  }, now, after);
  assert(periods.includes(4), "explicit end time was not discovered");
  assert(periods.includes(5), "camelCase duration was not discovered");
  assert(periods.includes(6), "snake_case duration was not discovered");
  assert(periods.length === 3, "unexpected periods were included");
});


Deno.test("retry IDs are obsolete when their event is absent from the current timetable", () => {
  const obsolete = obsoleteLessonNotificationRetryIds(
    ["old-teacher-event", "moved-period-event", "still-current-event", "old-teacher-event"],
    [{ id: "still-current-event" }, { id: "new-teacher-event" }],
  );
  assert(obsolete.length === 2, "obsolete retry IDs were not deduplicated");
  assert(obsolete.includes("old-teacher-event"), "changed teacher retry was not closed");
  assert(obsolete.includes("moved-period-event"), "changed period retry was not closed");
});


Deno.test("pending retries cannot cross teacher ownership after a shared endpoint is reassigned", () => {
  assert(
    isLessonNotificationDeliveryForTeacher("أحمد", "أحمد"),
    "the event owner should receive a delivery registered to the same teacher",
  );
  assert(
    !isLessonNotificationDeliveryForTeacher("أحمد", "سالم"),
    "a pending event must not be delivered to a different teacher who reclaimed the endpoint",
  );
  assert(
    !isLessonNotificationDeliveryForTeacher("", "أحمد"),
    "an event without a resolved teacher must never be delivered",
  );
});


Deno.test("only teacher principals and explicitly delegated teacher-backed administrators are eligible", () => {
  assert(isEligibleLessonNotificationPrincipal("teacher", "teacher", false), "ordinary teacher was rejected");
  assert(isEligibleLessonNotificationPrincipal("admin", "teacher", true), "delegated administrator with teacher record was rejected");
  assert(!isEligibleLessonNotificationPrincipal("admin", "teacher", false), "non-delegated administrator was accepted");
  assert(!isEligibleLessonNotificationPrincipal("custom", "custom", false), "custom account was accepted as a timetable teacher");
  assert(!isEligibleLessonNotificationPrincipal("custom", "teacher", false), "custom principal was accepted despite a teacher record");
  assert(!isEligibleLessonNotificationPrincipal("teacher", "custom", false), "custom teacher record was accepted");
});


Deno.test("push endpoints accept trusted HTTPS providers and reject SSRF/lookalike URLs", () => {
  const accepted = [
    "https://fcm.googleapis.com/fcm/send/browser-token",
    "https://region.fcm.googleapis.com/fcm/send/browser-token",
    "https://updates.push.services.mozilla.com/wpush/v2/browser-token",
    "https://web.push.apple.com/3/device/browser-token",
    "https://wns.notify.windows.com/w/?token=browser-token",
  ];
  for (const endpoint of accepted) {
    assert(isAllowedPushEndpoint(endpoint), `trusted provider endpoint was rejected: ${endpoint}`);
  }

  const rejected = [
    "http://fcm.googleapis.com/fcm/send/token",
    "https://fcm.googleapis.com.attacker.invalid/fcm/send/token",
    "https://evilfcm.googleapis.com/fcm/send/token",
    "https://fcm.googleapis.com.attacker.invalid/",
    "https://user:password@fcm.googleapis.com/fcm/send/token",
    "https://fcm.googleapis.com:8443/fcm/send/token",
    "https://attacker.invalid/fcm/send/token",
    "not-a-url",
    "https://fcm.googleapis.com/" + "x".repeat(2050),
  ];
  for (const endpoint of rejected) {
    assert(!isAllowedPushEndpoint(endpoint), `untrusted push endpoint was accepted: ${endpoint.slice(0, 100)}`);
  }
});


Deno.test("one saved attendance sheet suppresses the whole teacher-period reminder, regardless of class", () => {
  const savedSheets = [
    { date_str: "2026-12-06", teacher_name: "أحمد", period: 4, class_name: "8/2" },
    { date_str: "2026-12-06", teacher_name: "سالم", period: 4, class_name: "9/1" },
    { date_str: "2026-12-06", teacher_name: "أحمد", period: 5, class_name: "8/3" },
    { date_str: "2026-12-07", teacher_name: "أحمد", period: 6, class_name: "8/2" },
  ];
  assert(
    hasTeacherRecordedAttendanceForPeriod(savedSheets, "2026-12-06", "أحمد", 4),
    "one saved class sheet should suppress the ending reminder for the teacher's whole period",
  );
  assert(
    !hasTeacherRecordedAttendanceForPeriod(savedSheets, "2026-12-06", "أحمد", 6),
    "a different period should not suppress the reminder",
  );
  assert(
    !hasTeacherRecordedAttendanceForPeriod(savedSheets, "2026-12-06", "سالم", 5),
    "another teacher's sheet must not suppress this teacher's reminder",
  );
  assert(
    !hasTeacherRecordedAttendanceForPeriod(savedSheets, "2026-12-06", "أحمد", 6),
    "a sheet from another date must not suppress today's reminder",
  );
});

Deno.test("period attendance lookup accepts numeric period values and ignores extra name whitespace", () => {
  assert(
    hasTeacherRecordedAttendanceForPeriod(
      [{ date_str: "2026-12-06", teacher_name: " أحمد ", period: "4" }],
      "2026-12-06", "أحمد", 4,
    ),
    "saved attendance row was not normalized safely",
  );
});

Deno.test("phone notification copy is concise, RTL, and contains the assigned class and subject", () => {
  const start = buildLessonNotificationCopy({
    period: 3, kind: "start", scheduledAt: "2026-12-06T04:25:00.000Z",
    classSections: ["7/1"], subject: "الرياضيات",
  });
  assert(start.title === "ستبدأ حصتك بعد دقيقتين", "start notification title is incorrect");
  assert(start.body.includes("للصف 7/1"), "start notification is missing the teacher's class");
  assert(start.body.includes("الرياضيات"), "start notification is missing the subject");
  assert(start.body.includes("الحصة الثالثة"), "start notification is missing the period");

  const ending = buildLessonNotificationCopy({
    period: 3, kind: "ending_soon", scheduledAt: "2026-12-06T04:58:00.000Z",
    classSections: ["7/1", "7/2"], subject: "الرياضيات",
  });
  assert(ending.title === "لا تنس تسجيل الغياب", "ending notification title is incorrect");
  assert(ending.body.includes("تبقّت دقيقتان"), "ending notification is missing the two-minute reminder");
  assert(ending.body.includes("للصفوف 7/1، 7/2"), "multiple assigned classes were not shown");
  assert(ending.body.includes("الرياضيات"), "ending notification is missing the subject");
});
