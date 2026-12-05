const OMAN_SCHOOL_DAYS = new Set(["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"]);
const OMAN_WEEKDAY_LABELS: Record<string, string> = {
  Sun: "الأحد",
  Mon: "الاثنين",
  Tue: "الثلاثاء",
  Wed: "الأربعاء",
  Thu: "الخميس",
  Fri: "الجمعة",
  Sat: "السبت",
};

function parseClockMinutes(value: unknown): number | null {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function omanNowParts(now: Date): { date: string; weekday: string; minutes: number } | null {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Muscat",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekday = OMAN_WEEKDAY_LABELS[values.weekday || ""];
  const year = values.year || "";
  const month = values.month || "";
  const day = values.day || "";
  const hour = Number(values.hour);
  const minute = Number(values.minute);
  if (!weekday || !/^\d{4}$/.test(year) || !/^\d{2}$/.test(month) ||
      !/^\d{2}$/.test(day) || !Number.isInteger(hour) || !Number.isInteger(minute)) {
    return null;
  }
  return {
    date: year + "-" + month + "-" + day,
    weekday,
    minutes: hour * 60 + minute,
  };
}

export function canTeacherSubmitAssignedDutyReportNow(input: {
  principal: { type?: unknown; permissions?: Record<string, unknown> | null };
  dutyModule: Record<string, unknown> | null | undefined;
  reportDate: unknown;
  period: unknown;
  now?: Date;
}): boolean {
  const { principal, dutyModule } = input;
  if (principal?.type !== "teacher" || !dutyModule || typeof dutyModule !== "object") return false;

  const now = omanNowParts(input.now ?? new Date());
  if (!now || input.reportDate !== now.date || !OMAN_SCHOOL_DAYS.has(now.weekday)) return false;

  const permissions = principal.permissions && typeof principal.permissions === "object"
    ? principal.permissions
    : {};
  const isPermanentDuty = permissions.duty === true;

  if (!isPermanentDuty) {
    if (permissions.dutyToday === false) return false;
    const personalDay = String(permissions.dutyDay ?? "").trim();
    let assignedDay = "";
    if (OMAN_SCHOOL_DAYS.has(personalDay)) {
      assignedDay = personalDay;
    } else {
      const category = String(permissions.category ?? "").trim();
      const subjectDays = dutyModule.subjectDays && typeof dutyModule.subjectDays === "object"
        ? dutyModule.subjectDays as Record<string, unknown>
        : {};
      assignedDay = String(subjectDays[category] ?? "").trim();
    }
    if (assignedDay !== now.weekday) return false;
  }

  const periodNumber = Number(input.period);
  if (!Number.isInteger(periodNumber) || periodNumber < 1 || periodNumber > 8) return false;
  const periods = Array.isArray(dutyModule.periods) ? dutyModule.periods : [];
  const period = periods[periodNumber - 1] as Record<string, unknown> | undefined;
  const start = parseClockMinutes(period?.start);
  const end = parseClockMinutes(period?.end);
  if (start === null || end === null || end <= start) return false;

  const rawGrace = Number(dutyModule.graceMinutes);
  const grace = Number.isFinite(rawGrace) ? Math.max(0, Math.min(30, rawGrace)) : 5;
  return now.minutes >= start + grace && now.minutes <= end;
}
