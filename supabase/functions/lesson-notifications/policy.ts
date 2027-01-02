/** Accept only actual teacher accounts and explicitly delegated administrators backed by teacher records. */
export function isEligibleLessonNotificationPrincipal(
  principalType: string,
  teacherRole: string,
  isAdditionalAdmin: boolean,
): boolean {
  if (teacherRole !== "teacher") return false;
  if (principalType === "teacher") return true;
  return principalType === "admin" && isAdditionalAdmin;
}

/** Allow only HTTPS Web Push service endpoints; reject lookalike hosts and URL credentials. */
export function isAllowedPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 16 || value.length > 2048) return false;
  try {
    const endpoint = new URL(value);
    const host = endpoint.hostname.toLowerCase();
    const trustedHost = host === "fcm.googleapis.com" ||
      host.endsWith(".fcm.googleapis.com") ||
      host === "updates.push.services.mozilla.com" ||
      host.endsWith(".push.services.mozilla.com") ||
      host === "web.push.apple.com" ||
      host.endsWith(".notify.windows.com");
    return endpoint.protocol === "https:" &&
      endpoint.username === "" &&
      endpoint.password === "" &&
      endpoint.port === "" &&
      trustedHost;
  } catch {
    return false;
  }
}

export type LessonCell = {
  matched_teacher_name?: unknown;
  teacher_source_name?: unknown;
  weekday?: unknown;
  period?: unknown;
  cell_status?: unknown;
  class_sections?: unknown;
  subject?: unknown;
  notification_source?: "timetable" | "substitution";
};

export type PeriodTiming = string | {
  start?: unknown;
  end?: unknown;
  durationMinutes?: unknown;
  duration_minutes?: unknown;
};

export type LessonNotificationEvent = {
  id: string;
  teacherName: string;
  scheduleVersionId?: string;
  date: string;
  weekday: string;
  period: number;
  kind: "start" | "ending_soon";
  scheduledAt: string;
  classSections: string[];
  subject: string;
  isReserve: boolean;
};
/**
 * Build first-attempt rows with the dispatcher's captured timestamp. The
 * database default for retry_after is evaluated later than the Edge Function's
 * captured "now"; leaving it implicit makes the same invocation's
 * retry_after <= now query miss every new row until the next minute.
 */
export function buildInitialLessonNotificationDeliveryRows(
  events: Array<{ id: string; teacherName: string }>,
  subscriptions: Array<{ teacher_name?: unknown; endpoint?: unknown }>,
  now: Date,
): Array<{ event_id: string; endpoint: string; retry_after: string }> {
  const retryAfter = now.toISOString();
  const endpointsByTeacher = new Map<string, string[]>();
  for (const subscription of subscriptions) {
    const teacherName = String(subscription.teacher_name ?? "").trim();
    const endpoint = String(subscription.endpoint ?? "").trim();
    if (!teacherName || !endpoint) continue;
    const endpoints = endpointsByTeacher.get(teacherName) || [];
    endpoints.push(endpoint);
    endpointsByTeacher.set(teacherName, endpoints);
  }

  return events.flatMap((event) => {
    const teacherName = String(event.teacherName ?? "").trim();
    if (!teacherName || !event.id) return [];
    return (endpointsByTeacher.get(teacherName) || []).map((endpoint) => ({
      event_id: event.id,
      endpoint,
      retry_after: retryAfter,
    }));
  });
}


const VALID_DAYS = new Set(["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"]);
const MUSCAT_OFFSET_MINUTES = 4 * 60;

/** Resolve the calendar date and weekday in Muscat, independent of the server's UTC date. */
export function muscatDateAndWeekday(now: Date): { date: string; weekday: string } {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("A valid timestamp is required to resolve the Muscat school day.");
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekday = new Intl.DateTimeFormat("ar-OM", {
    timeZone: "Asia/Muscat", weekday: "long",
  }).format(now);
  return { date: `${values.year}-${values.month}-${values.day}`, weekday };
}

/** Sunday through Thursday are the school's only notification dispatch days. */
export function isMuscatSchoolDay(now: Date): boolean {
  return VALID_DAYS.has(muscatDateAndWeekday(now).weekday);
}

function weekdayForDate(date: { year: number; month: number; day: number }): string {
  return ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"][
    new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()
  ];
}

function parseClock(value: unknown): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value ?? "").trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function parseDate(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(m) - 1 || date.getUTCDate() !== Number(d)) return null;
  return { year: Number(y), month: Number(m), day: Number(d) };
}

/** Convert an Asia/Muscat wall-clock time to an absolute instant (UTC+4). */
export function muscatWallTimeToIso(dateValue: string, clockValue: unknown): string | null {
  const date = parseDate(dateValue);
  const minutes = parseClock(clockValue);
  if (!date || minutes === null) return null;
  const timestamp = Date.UTC(date.year, date.month - 1, date.day, 0, minutes) - MUSCAT_OFFSET_MINUTES * 60_000;
  return new Date(timestamp).toISOString();
}

/** Identify retry event IDs that no longer exist in the reconstructed active timetable. */
export function obsoleteLessonNotificationRetryIds(
  retryEventIds: string[],
  currentEvents: Array<{ id: string }>,
): string[] {
  const currentIds = new Set(currentEvents.map((event) => event.id));
  return [...new Set(retryEventIds)].filter((eventId) => !currentIds.has(eventId));
}

/** Confirm a pending delivery still belongs to the teacher who owns the event. */
export function isLessonNotificationDeliveryForTeacher(
  eventTeacherName: string,
  subscriptionTeacherName: string,
): boolean {
  return eventTeacherName.length > 0 && eventTeacherName === subscriptionTeacherName;
}


export type AttendanceLessonRecord = {
  date_str?: unknown;
  teacher_name?: unknown;
  period?: unknown;
};

/**
 * One successfully saved attendance sheet is enough to suppress the ending
 * reminder for this teacher/date/period, regardless of which class it covers.
 */
export function hasTeacherRecordedAttendanceForPeriod(
  records: AttendanceLessonRecord[],
  date: string,
  teacherName: string,
  period: number,
): boolean {
  const owner = teacherName.trim();
  if (!date || !owner || !Number.isInteger(period) || period < 1 || period > 8) return false;
  return records.some((record) =>
    String(record.date_str ?? "").slice(0, 10) === date &&
    String(record.teacher_name ?? "").trim() === owner &&
    Number(record.period) === period
  );
}
/**
 * Find periods with a start or ending-soon event inside the initial catch-up
 * window. Supports both explicit end clocks and the duration formats accepted
 * by buildLessonNotificationEvents, keeping dispatcher discovery in sync with
 * event construction.
 */
export function dueLessonNotificationPeriods(
  date: string,
  timings: Record<string, PeriodTiming>,
  now: Date,
  dueAfter: Date,
  endingSoonMinutes = 2,
): number[] {
  const due = new Set<number>();
  const nowMs = now.getTime();
  const afterMs = dueAfter.getTime();
  if (!Number.isFinite(nowMs) || !Number.isFinite(afterMs) ||
      !Number.isInteger(endingSoonMinutes) || endingSoonMinutes < 1 || endingSoonMinutes > 15) return [];

  for (const [periodText, rawTiming] of Object.entries(timings)) {
    const period = Number(periodText);
    if (!Number.isInteger(period) || period < 1 || period > 8) continue;
    const timing = typeof rawTiming === "string" ? { start: rawTiming } : rawTiming;
    const startMinutes = parseClock(timing?.start);
    if (startMinutes === null) continue;

    const startIso = muscatWallTimeToIso(date, timing?.start);
    if (startIso) {
      const startReminderMs = Date.parse(startIso) - 2 * 60_000;
      if (startReminderMs <= nowMs && startReminderMs >= afterMs) due.add(period);
    }

    let endMinutes = parseClock(timing?.end);
    if (endMinutes === null) {
      const duration = Number(timing?.durationMinutes ?? timing?.duration_minutes);
      if (Number.isFinite(duration) && duration > 0 && duration <= 180) {
        endMinutes = startMinutes + duration;
      }
    }
    if (endMinutes === null || endMinutes <= startMinutes) continue;
    const reminderMinutes = endMinutes - endingSoonMinutes;
    if (reminderMinutes < 0 || reminderMinutes >= 24 * 60) continue;
    const reminderClock = String(Math.floor(reminderMinutes / 60)).padStart(2, "0") + ":" +
      String(reminderMinutes % 60).padStart(2, "0");
    const reminderIso = muscatWallTimeToIso(date, reminderClock);
    if (!reminderIso) continue;
    const reminderMs = Date.parse(reminderIso);
    if (reminderMs <= nowMs && reminderMs >= afterMs) due.add(period);
  }
  return [...due].sort((a, b) => a - b);
}

/** Return true only for a valid event scheduled at or before now and within the supplied age window. */
export function isLessonNotificationEventWithinWindow(
  scheduledAt: string,
  now: Date,
  windowMs: number,
): boolean {
  const scheduled = Date.parse(scheduledAt);
  const current = now.getTime();
  return Number.isFinite(scheduled) && Number.isFinite(current) &&
    Number.isFinite(windowMs) && windowMs >= 0 &&
    scheduled <= current && scheduled >= current - windowMs;
}

function classLabels(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    if (typeof entry === "string") return entry.trim();
    if (entry && typeof entry === "object") {
      const item = entry as Record<string, unknown>;
      return String(item.label ?? item.name ?? item.className ?? "").trim();
    }
    return "";
  }).filter(Boolean);
}
/**
 * Convert only current, active substitution assignments into notification
 * cells. This is a read-only notification adapter: it does not write or alter
 * the substitution workflow, assignment status, or fairness ledger.
 */
export function substitutionAssignmentsToLessonCells(
  assignments: unknown,
  context: { date: string; weekday: string; scheduleVersionId: string },
): LessonCell[] {
  const parsedDate = parseDate(context.date);
  const weekday = String(context.weekday || "").trim();
  const versionId = String(context.scheduleVersionId || "").trim();
  if (!parsedDate || !VALID_DAYS.has(weekday) ||
      weekdayForDate(parsedDate) !== weekday || !versionId || !Array.isArray(assignments)) return [];

  return assignments.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const row = value as Record<string, unknown>;
    const teacherName = String(row.teacher_name ?? "").trim();
    const assignmentDate = String(row.assignment_date ?? "").slice(0, 10);
    const assignmentWeekday = String(row.weekday ?? "").trim();
    const period = Number(row.period);
    if (
      row.assignment_type !== "substitution" ||
      !["assigned", "confirmed"].includes(String(row.status ?? "")) ||
      String(row.version_id ?? "") !== versionId ||
      assignmentDate !== context.date ||
      assignmentWeekday !== weekday ||
      !teacherName ||
      !Number.isInteger(period) || period < 1 || period > 8
    ) return [];

    return [{
      matched_teacher_name: teacherName,
      teacher_source_name: teacherName,
      weekday,
      period,
      cell_status: "teaching",
      class_sections: Array.isArray(row.class_sections) ? row.class_sections : [],
      subject: String(row.subject ?? "").trim(),
      notification_source: "substitution" as const,
    }];
  });
}



/**
 * Produce concise Arabic copy for the phone's native notification surface.
 * The operating system controls font rendering; the title/body are optimized
 * for clear RTL display and remain separate from any in-app toast.
 */
export function buildLessonNotificationCopy(input: {
  period: number;
  kind: "start" | "ending_soon";
  scheduledAt: string;
  classSections: unknown;
  subject?: unknown;
  isReserve?: boolean;
}): { title: string; body: string } {
  const classes = classLabels(input.classSections);
  const classText = classes.length ? classes.join("، ") : "راجع جدولك";
  const classPhrase = classes.length > 1 ? `للصفوف ${classText}` : `للصف ${classText}`;
  const subject = String(input.subject ?? "").trim();
  const subjectSuffix = subject ? ` — ${subject}` : "";
  const isReserve = input.isReserve === true;
  const periodName = ["الأولى", "الثانية", "الثالثة", "الرابعة", "الخامسة", "السادسة", "السابعة", "الثامنة"][
    input.period - 1
  ] || String(input.period);
  if (input.kind === "start") {
    const time = new Intl.DateTimeFormat("ar-OM", {
      timeZone: "Asia/Muscat", hour: "2-digit", minute: "2-digit", hourCycle: "h12",
    }).format(new Date(Date.parse(input.scheduledAt) + 2 * 60_000));
    return {
      title: isReserve ? "لديك حصة احتياط بعد دقيقتين" : "ستبدأ حصتك بعد دقيقتين",
      body: `استعد ${isReserve ? "لحصة الاحتياط" : "لحصتك"} ${classPhrase}${subjectSuffix} • الحصة ${periodName} • تبدأ ${time}`,
    };
  }
  return {
    title: isReserve ? "تذكير بنهاية حصة الاحتياط" : "لا تنس تسجيل الغياب",
    body: `تبقّت دقيقتان على نهاية ${isReserve ? "حصة الاحتياط" : "الحصة"} ${classPhrase}${subjectSuffix} • الحصة ${periodName}`,
  };
}

/**
 * Build only the notifications belonging to the authenticated teacher, on the
 * requested school day. Free/meeting/activity/unclear cells never produce alerts.
 * Duplicate source rows collapse to the same deterministic event ID.
 */
export function buildLessonNotificationEvents(input: {
  teacherName: string;
  date: string;
  weekday: string;
  scheduleVersionId?: string;
  cells: LessonCell[];
  periodTimings: Record<string, PeriodTiming>;
  endingSoonMinutes?: number;
}): LessonNotificationEvent[] {
  const teacherName = input.teacherName.trim();
  const date = parseDate(input.date);
  const weekday = input.weekday.trim();
  const endingSoonMinutes = input.endingSoonMinutes ?? 2;
  if (!teacherName || !date || !VALID_DAYS.has(weekday) || weekdayForDate(date) !== weekday ||
      !Number.isInteger(endingSoonMinutes) || endingSoonMinutes < 1 || endingSoonMinutes > 15) return [];

  const events = new Map<string, LessonNotificationEvent>();
  const addEvent = (event: LessonNotificationEvent) => {
    const existing = events.get(event.id);
    if (!existing) {
      events.set(event.id, { ...event, classSections: [...new Set(event.classSections)] });
      return;
    }
    // Merge multiple class-section rows for the same teacher and period.
    existing.classSections = [...new Set([...existing.classSections, ...event.classSections])];
    const subjects = [...new Set([existing.subject, event.subject].map(value => value.trim()).filter(Boolean))];
    existing.subject = subjects.join("، ");
  };
  for (const cell of input.cells) {
    if (String(cell.matched_teacher_name ?? "").trim() !== teacherName ||
        String(cell.weekday ?? "").trim() !== weekday ||
        cell.cell_status !== "teaching") continue;

    const period = Number(cell.period);
    if (!Number.isInteger(period) || period < 1 || period > 8) continue;
    const isReserve = cell.notification_source === "substitution";
    const eventIdentity = [
      input.scheduleVersionId || "active", teacherName, input.date, period,
      ...(isReserve ? ["reserve"] : []),
    ];
    const timing = input.periodTimings[String(period)];
    const timingObject = typeof timing === "string" ? { start: timing } : timing;
    const startMinutes = parseClock(timingObject?.start);
    let endMinutes = parseClock(timingObject?.end);
    if (startMinutes === null) continue;
    if (endMinutes === null) {
      const duration = Number(timingObject?.durationMinutes ?? timingObject?.duration_minutes);
      if (Number.isFinite(duration) && duration > 0 && duration <= 180) endMinutes = startMinutes + duration;
    }
    // Never guess a lesson end: the -2 minute reminder requires an explicit or valid duration.
    const startIso = muscatWallTimeToIso(input.date, timingObject?.start);
    if (startIso) {
      const id = [...eventIdentity, "start"].join(":");
      addEvent({
        id, teacherName, scheduleVersionId: input.scheduleVersionId, date: input.date, weekday, period, kind: "start",
        scheduledAt: new Date(Date.parse(startIso) - 2 * 60_000).toISOString(),
        classSections: classLabels(cell.class_sections),
        subject: String(cell.subject ?? "").trim(),
        isReserve,
      });
    }
    if (endMinutes !== null && endMinutes > startMinutes) {
      const reminderMinutes = endMinutes - endingSoonMinutes;
      const reminderClock = String(Math.floor(reminderMinutes / 60)).padStart(2, "0") + ":" +
        String(reminderMinutes % 60).padStart(2, "0");
      const reminderIso = muscatWallTimeToIso(input.date, reminderClock);
      if (reminderIso) {
        const id = [...eventIdentity, "ending_soon"].join(":");
        addEvent({
          id, teacherName, scheduleVersionId: input.scheduleVersionId, date: input.date, weekday, period, kind: "ending_soon",
          scheduledAt: reminderIso, classSections: classLabels(cell.class_sections),
          subject: String(cell.subject ?? "").trim(),
          isReserve,
        });
      }
    }
  }
  return [...events.values()].sort((a, b) =>
    a.scheduledAt.localeCompare(b.scheduledAt) || a.period - b.period || a.kind.localeCompare(b.kind)
  );
}
