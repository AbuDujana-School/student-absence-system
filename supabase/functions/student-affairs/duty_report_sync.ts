import { canReadDutyReportPeriod } from "../timetable-management/duty_report_access.ts";

type DutyPrincipal = {
  type: string;
  name: string;
  adminScope?: string;
  permissions?: Record<string, unknown> | null;
};
type DutySession = { principal: DutyPrincipal } | null;
type DutyDependencies = {
  headers: HeadersInit;
  db: { from(table: string): any };
  readSession(authorization: string | null): Promise<DutySession>;
  now?: () => Date;
};
type DutyReportInput = { id: string; class_name: string; period: number; status?: string };

const REPORT_FIELDS = new Set([
  "id", "date_str", "day_num", "period", "class_name", "subject",
  "teacher_name", "reported_by", "status", "reviewed_by", "reviewed_at", "created_at",
]);
const REVIEW_STATUSES = new Set(["pending", "absence", "late", "swap", "excused", "dismissed"]);
const SCHOOL_DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function reply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}
export function dutyReportDateParts(now: Date): { date: string; weekday: string; minutes: number } | null {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const dateValues = Object.fromEntries(dateParts.map(part => [part.type, part.value]));
  const englishDay = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Muscat", weekday: "long",
  }).format(now);
  const weekdayMap: Record<string, string> = {
    Sunday: "الأحد", Monday: "الاثنين", Tuesday: "الثلاثاء",
    Wednesday: "الأربعاء", Thursday: "الخميس", Friday: "الجمعة", Saturday: "السبت",
  };
  const timeParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Muscat", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const timeValues = Object.fromEntries(timeParts.map(part => [part.type, part.value]));
  return {
    date: String(dateValues.year) + "-" + String(dateValues.month).padStart(2, "0") + "-" + String(dateValues.day).padStart(2, "0"),
    weekday: weekdayMap[englishDay] || "",
    minutes: Number(timeValues.hour) * 60 + Number(timeValues.minute),
  };
}
function isGeneralAdmin(principal: DutyPrincipal): boolean {
  return principal.type === "admin" &&
    (principal.adminScope === "general" || principal.name === "مدير النظام العام");
}
function hasFullAdminBypass(principal: DutyPrincipal): boolean {
  return isGeneralAdmin(principal) ||
    (principal.type === "teacher" &&
      principal.permissions?.admin === true &&
      principal.permissions?.additionalAdmin !== true);
}
export function canManageDutyReports(principal: DutyPrincipal): boolean {
  if (hasFullAdminBypass(principal)) return true;
  const permissions = principal.permissions || {};
  if (principal.type === "admin" && principal.adminScope === "additional") {
    const overrides = permissions.additionalAdminOverrides;
    if (isRecord(overrides) && typeof overrides.dutyManagement === "boolean") {
      return overrides.dutyManagement;
    }
  }
  return permissions.dutyManagement === true;
}
function validReportId(value: unknown): value is string {
  return typeof value === "string" && value.trim() === value &&
    value.length >= 1 && value.length <= 128 &&
    /^[A-Za-z0-9._-]+$/.test(value);
}
function normalizeInput(value: unknown): DutyReportInput | null {
  if (!isRecord(value) || Object.keys(value).some(key => !REPORT_FIELDS.has(key))) return null;
  if (!validReportId(value.id)) return null;
  const className = typeof value.class_name === "string" ? value.class_name.trim() : "";
  const period = Number(value.period);
  if (!className || className.length > 120 || className === "__CLEAN__" ||
      !Number.isInteger(period) || period < 1 || period > 8) return null;
  if (value.status !== undefined && (typeof value.status !== "string" || !REVIEW_STATUSES.has(value.status))) return null;
  return { id: value.id, class_name: className, period, ...(typeof value.status === "string" ? { status: value.status } : {}) };
}

/**
 * New reports are stamped from the verified session and Muscat server clock.
 * Existing reports are immutable to reporters; a duty manager may change
 * status only, with reviewer identity/time assigned by the server.
 */
export async function handleAppDutyReportSync(
  req: Request,
  body: unknown,
  deps: DutyDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) return reply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);
  const principal = session.principal;
  if (!isRecord(body) || !Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > 500) {
    return reply(400, { error: "دفعة بلاغات المناوبة غير صالحة." }, deps.headers);
  }
  const normalized = body.rows.map(normalizeInput);
  if (normalized.some(row => row === null)) {
    return reply(400, { error: "تحتوي دفعة بلاغات المناوبة على بيانات غير صالحة." }, deps.headers);
  }
  const rows = normalized as DutyReportInput[];
  const ids = rows.map(row => row.id);
  if (new Set(ids).size !== ids.length) return reply(400, { error: "تحتوي الدفعة على معرّف بلاغ مكرر." }, deps.headers);

  let existingRows: Record<string, unknown>[];
  try {
    const { data, error } = await deps.db.from("duty_reports")
      .select("id,date_str,day_num,period,class_name,reported_by,status,reviewed_by,reviewed_at,created_at")
      .in("id", ids);
    if (error || !Array.isArray(data)) throw new Error("Duty report lookup failed");
    existingRows = data.filter(isRecord);
  } catch {
    return reply(500, { error: "تعذر التحقق من بلاغات المناوبة الحالية." }, deps.headers);
  }
  const existingById = new Map(existingRows.map(row => [String(row.id), row]));
  const isManager = canManageDutyReports(principal);
  const now = (deps.now || (() => new Date()))();
  const current = dutyReportDateParts(now);
  if (!current) return reply(500, { error: "تعذر التحقق من تاريخ سلطنة عُمان الحالي." }, deps.headers);

  const creates: Record<string, unknown>[] = [];
  const reviews: Array<{ id: string; status: string }> = [];
  let unchangedCount = 0;
  const newRows = rows.filter(row => !existingById.has(row.id));
  const newClassNames = [...new Set(newRows.map(row => row.class_name))];
  let knownClasses = new Set<string>();
  if (newClassNames.length) {
    try {
      const { data, error } = await deps.db.from("classes").select("name").in("name", newClassNames);
      if (error || !Array.isArray(data)) throw new Error("Class lookup failed");
      knownClasses = new Set(data.filter(isRecord).map(row => String(row.name)));
    } catch {
      return reply(500, { error: "تعذر التحقق من الصفوف؛ لم يتم حفظ البلاغات." }, deps.headers);
    }
  }

  let dutySetting: Record<string, unknown> | null = null;
  if (newRows.length && !hasFullAdminBypass(principal)) {
    try {
      const { data, error } = await deps.db.from("school_settings")
        .select("value").eq("key", "duty_module").maybeSingle();
      if (error || !isRecord(data?.value)) throw new Error("Duty settings unavailable");
      dutySetting = data.value as Record<string, unknown>;
    } catch {
      return reply(403, { error: "تعذر التحقق من إعدادات وتكليف المناوبة." }, deps.headers);
    }
  }

  for (const row of rows) {
    const existing = existingById.get(row.id);
    if (existing) {
      // An unchanged sync row is a no-op, including a previously reviewed report.
      if (row.status === undefined || existing.status === row.status) {
        if (existing.class_name !== row.class_name || Number(existing.period) !== row.period) {
          return reply(409, { error: "معرّف البلاغ مرتبط بسجل آخر؛ لم يتم تعديل السجل." }, deps.headers);
        }
        unchangedCount++;
        continue;
      }
      if (!isManager) return reply(403, { error: "مراجعة بلاغات المناوبة متاحة لمسؤول المناوبة فقط." }, deps.headers);
      if (existing.class_name === "__CLEAN__") {
        return reply(403, { error: "سجل سليم لا يقبل تعديل الحالة." }, deps.headers);
      }
      reviews.push({ id: row.id, status: row.status! });
      continue;
    }

    // A new report may carry the UI's pending value, but never a reviewed state.
    if (row.status !== undefined && row.status !== "pending") {
      return reply(404, { error: "لا يمكن إنشاء بلاغ بحالة مراجعة مسبقة." }, deps.headers);
    }
    if (!knownClasses.has(row.class_name)) return reply(400, { error: "الصف المحدد غير موجود في سجل المدرسة." }, deps.headers);
    if (!SCHOOL_DAYS.includes(current.weekday)) return reply(403, { error: "تسجيل بلاغ المناوبة متاح في أيام الدراسة فقط." }, deps.headers);
    if (!hasFullAdminBypass(principal)) {
      if (!dutySetting ||
          !canReadDutyReportPeriod({
            principalType: principal.type,
            permissions: principal.permissions || {},
            subjectDays: dutySetting.subjectDays,
            date: current.date,
            weekday: current.weekday,
            period: row.period,
            periods: dutySetting.periods,
            graceMinutes: dutySetting.graceMinutes,
            now,
          })) {
        return reply(403, { error: "لا يوجد تكليف مناوبة صالح لهذه الحصة أو انتهت نافذتها." }, deps.headers);
      }
    }
    creates.push({
      id: row.id,
      date_str: current.date,
      day_num: current.weekday,
      period: row.period,
      class_name: row.class_name,
      subject: null,
      teacher_name: null,
      reported_by: principal.name,
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: now.toISOString(),
    });
  }

  if (creates.length) {
    const { error } = await deps.db.from("duty_reports").insert(creates);
    if (error) {
      if (error.code === "23505") return reply(409, { error: "تم تسجيل أحد هذه البلاغات بالفعل؛ حدّث البيانات ثم أعد المحاولة." }, deps.headers);
      console.error("Duty report insertion failed", { code: error.code || null });
      return reply(500, { error: "تعذر حفظ بلاغات المناوبة؛ بقيت النسخة المحلية محفوظة." }, deps.headers);
    }
  }

  for (const review of reviews) {
    const { data, error } = await deps.db.from("duty_reports")
      .update({ status: review.status, reviewed_by: principal.name, reviewed_at: now.toISOString() })
      .eq("id", review.id)
      .select("id")
      .maybeSingle();
    if (error || !data) {
      console.error("Duty report review failed", { code: error?.code || null });
      return reply(500, { error: "تعذر حفظ مراجعة أحد البلاغات؛ أعد المزامنة للتحقق من الحالة." }, deps.headers);
    }
  }

  return reply(200, {
    ok: true, saved_count: rows.length, created_count: creates.length,
    reviewed_count: reviews.length, unchanged_count: unchangedCount,
  }, deps.headers);
}
