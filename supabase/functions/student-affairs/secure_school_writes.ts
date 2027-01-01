import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

type SessionIdentity = { principal: { type: string; name: string } } | null;
type SecureWriteDependencies = {
  db: { from(table: string): any };
  headers: HeadersInit;
  readSession(authorization: string | null): Promise<SessionIdentity>;
  currentPrincipal(type: string, name: string): Promise<AppDataPrincipal | null>;
};

const REPORT_STATUSES = new Set(["pending", "absence", "late", "swap", "excused", "dismissed"]);
const REPORT_COLUMNS = [
  "id", "date_str", "day_num", "period", "class_name", "subject",
  "teacher_name", "reported_by", "status", "reviewed_by", "reviewed_at", "created_at",
] as const;

type DutyReportRow = {
  id: string;
  date_str: string;
  day_num: string | null;
  period: number | null;
  class_name: string | null;
  subject: string | null;
  teacher_name: string | null;
  reported_by: string | null;
  status: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string | null;
};

function reply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function isIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 50) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && /^\d{4}-\d{2}-\d{2}T/.test(value);
}
function nullableText(value: unknown, max: number): value is string | null {
  return value === null || (typeof value === "string" && value.length <= max);
}
function parseDutyReport(value: unknown): DutyReportRow | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.some((key) => !(REPORT_COLUMNS as readonly string[]).includes(key)) ||
      REPORT_COLUMNS.some((key) => !Object.prototype.hasOwnProperty.call(value, key))) return null;
  if (typeof value.id !== "string" || !value.id.trim() || value.id.length > 120 ||
      /[\u0000-\u001f]/.test(value.id) ||
      !isIsoDate(value.date_str) ||
      !nullableText(value.day_num, 30) ||
      (value.day_num !== null && !value.day_num.trim()) ||
      (value.period !== null && (!Number.isInteger(value.period) || Number(value.period) < 1 || Number(value.period) > 8)) ||
      !nullableText(value.class_name, 120) ||
      (value.class_name !== null && value.class_name === "__CLEAN__") ||
      !nullableText(value.subject, 160) || !nullableText(value.teacher_name, 200) ||
      !nullableText(value.reported_by, 200) ||
      !nullableText(value.status, 32) ||
      (value.status !== null && !REPORT_STATUSES.has(value.status)) ||
      !nullableText(value.reviewed_by, 200) ||
      (value.reviewed_at !== null && !isIsoTimestamp(value.reviewed_at)) ||
      (value.created_at !== null && !isIsoTimestamp(value.created_at))) return null;
  return value as DutyReportRow;
}
function isDutyManager(principal: AppDataPrincipal): boolean {
  const overrides = principal.permissions?.additionalAdminOverrides;
  return (principal.type === "admin" && principal.adminScope === "general") ||
    (principal.type === "teacher" && principal.permissions?.admin === true &&
      principal.permissions?.additionalAdmin !== true) ||
    principal.permissions?.dutyManagement === true ||
    (principal.type === "admin" && principal.adminScope === "additional" &&
      isRecord(overrides) && overrides.dutyManagement === true);
}
function canSubmitDutyReport(principal: AppDataPrincipal): boolean {
  return principal.type === "teacher" &&
    (principal.permissions?.duty === true || principal.permissions?.dutyToday !== false);
}
function sameReportIdentity(a: DutyReportRow, b: DutyReportRow): boolean {
  const nullable = (value: unknown) =>
    value === null || value === undefined || value === "" ? null : String(value);
  return a.id === b.id &&
    a.date_str === b.date_str &&
    a.day_num === b.day_num &&
    a.period === b.period &&
    a.class_name === b.class_name &&
    nullable(a.subject) === nullable(b.subject) &&
    nullable(a.teacher_name) === nullable(b.teacher_name);
}

/**
 * Authenticated duty-report synchronization.
 * Teachers may insert their own pending reports; duty managers may only change
 * status/review metadata on an existing report. Immutable report identity fields
 * are compared with the stored row before any update.
 */
export async function handleDutyReportWrite(
  req: Request,
  body: unknown,
  deps: SecureWriteDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) return reply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);
  const principal = await deps.currentPrincipal(session.principal.type, session.principal.name);
  if (!principal) return reply(401, { error: "تعذر التحقق من الحساب الحالي." }, deps.headers);
  if (!isRecord(body) || !Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > 100) {
    return reply(400, { error: "دفعة تقارير المناوبة غير صالحة." }, deps.headers);
  }
  const rows = body.rows.map(parseDutyReport);
  if (rows.some((row) => row === null)) {
    return reply(400, { error: "يحتوي طلب المناوبة على سجل غير صالح أو حقل غير مسموح." }, deps.headers);
  }
  const validRows = rows as DutyReportRow[];
  if (validRows.some((row) => row.status === null)) {
    return reply(400, { error: "حالة تقرير المناوبة المطلوبة غير صالحة." }, deps.headers);
  }
  const seen = new Set<string>();
  for (const row of validRows) {
    if (seen.has(row.id)) return reply(400, { error: "تتكرر هوية سجل المناوبة داخل الدفعة." }, deps.headers);
    seen.add(row.id);
  }

  const manager = isDutyManager(principal);
  const submitter = canSubmitDutyReport(principal);
  if (!manager && !submitter) {
    return reply(403, { error: "لا تملك صلاحية مزامنة سجلات المناوبة." }, deps.headers);
  }

  // Validate the entire batch's authority and immutable fields before writes.
  const existingRows: Array<DutyReportRow | null> = [];
  for (const row of validRows) {
    const { data: existing, error } = await deps.db.from("duty_reports")
      .select(REPORT_COLUMNS.join(","))
      .eq("id", row.id)
      .maybeSingle();
    if (error) return reply(500, { error: "تعذر التحقق من سجل المناوبة الحالي." }, deps.headers);
    if (existing) {
      const parsed = parseDutyReport(existing);
      if (!parsed || !sameReportIdentity(parsed, row)) {
        return reply(409, { error: "تغيرت بيانات هوية تقرير المناوبة؛ لم يتم استبدال السجل." }, deps.headers);
      }
      if (!manager && parsed.reported_by !== principal.name) {
        return reply(403, { error: "لا يمكنك مزامنة تقرير مناوبة يخص مستخدماً آخر." }, deps.headers);
      }
      if (!manager && (row.status !== "pending" || row.reviewed_by !== null || row.reviewed_at !== null)) {
        // A teacher may replay only the original pending, unreviewed payload.
        // Any attempt to submit a review status or reviewer identity is denied,
        // even when the report belongs to that same teacher.
        return reply(403, { error: "لا يمكنك تعديل حالة مراجعة تقرير المناوبة." }, deps.headers);
      }
      if (!manager && parsed.reported_by === principal.name &&
          (parsed.status !== "pending" || parsed.reviewed_by !== null || parsed.reviewed_at !== null)) {
        // The database has already advanced this report to a manager-reviewed
        // state. Accept the original pending retry without changing that state.
        existingRows.push(parsed);
        continue;
      }
    } else {
      if (!submitter || row.reported_by !== principal.name ||
          row.status !== "pending" || !row.class_name?.trim() ||
          !row.day_num?.trim() || row.period === null ||
          row.reviewed_by !== null || row.reviewed_at !== null) {
        return reply(403, { error: "إنشاء تقرير المناوبة مسموح للمبلّغ نفسه وبحالة انتظار فقط." }, deps.headers);
      }
      const { data: schoolClass, error: classError } = await deps.db.from("classes")
        .select("name")
        .eq("name", row.class_name)
        .maybeSingle();
      if (classError) return reply(500, { error: "تعذر التحقق من الصف في تقرير المناوبة." }, deps.headers);
      if (!schoolClass) return reply(400, { error: "الصف المحدد غير موجود في دليل الصفوف الحالي." }, deps.headers);
    }
    existingRows.push(existing ? parseDutyReport(existing) : null);
  }

  let saved = 0;
  for (let index = 0; index < validRows.length; index++) {
    const row = validRows[index];
    const existing = existingRows[index];
    if (!existing) {
      const insertRow = {
        ...row,
        created_at: row.created_at || new Date().toISOString(),
      };
      const { error } = await deps.db.from("duty_reports").insert(insertRow);
      if (error) {
        // A duplicate caused by a simultaneous retry is accepted only when the
        // persisted report identity exactly matches this submission.
        const { data: raced, error: rereadError } = await deps.db.from("duty_reports")
          .select(REPORT_COLUMNS.join(","))
          .eq("id", row.id)
          .maybeSingle();
        const parsed = raced ? parseDutyReport(raced) : null;
        if (rereadError || !parsed || !sameReportIdentity(parsed, row) ||
            parsed.reported_by !== row.reported_by) {
          return reply(409, { error: "تعذر حفظ تقرير المناوبة؛ تحقق من السجل ثم أعد المحاولة." }, deps.headers);
        }
      }
      saved++;
      continue;
    }

    if (!manager) {
      // Idempotent teacher replay: never overwrite the status already set by a manager.
      saved++;
      continue;
    }
    if (existing.status === row.status && existing.reviewed_by === principal.name &&
        typeof existing.reviewed_at === "string") {
      saved++;
      continue;
    }
    let updateQuery = deps.db.from("duty_reports")
      .update({
        status: row.status,
        reviewed_by: principal.name,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", row.id);
    updateQuery = existing.status === null
      ? updateQuery.is("status", null)
      : updateQuery.eq("status", existing.status);
    const { data: updated, error } = await updateQuery
      .select("id")
      .maybeSingle();
    if (error) return reply(500, { error: "تعذر حفظ مراجعة تقرير المناوبة." }, deps.headers);
    if (!updated) return reply(409, { error: "تمت مراجعة هذا التقرير من جلسة أخرى؛ حدّث السجلات قبل إعادة المحاولة." }, deps.headers);
    saved++;
  }
  return reply(200, { ok: true, saved_count: saved }, deps.headers);
}
