import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

type SessionIdentity = { principal: { type: string; name: string } } | null;
type SecureWriteDependencies = {
  db: { from(table: string): any };
  headers: HeadersInit;
  readSession(authorization: string | null): Promise<SessionIdentity>;
  currentPrincipal(type: string, name: string): Promise<AppDataPrincipal | null>;
};

const HASH_RE = /^[a-f0-9]{64}$/i;
const SALT_RE = /^[a-f0-9]{32}$/i;
const REPORT_STATUSES = new Set(["pending", "absence", "late", "swap", "excused", "dismissed"]);
const REPORT_COLUMNS = [
  "id", "date_str", "day_num", "period", "class_name", "subject",
  "teacher_name", "reported_by", "status", "reviewed_by", "reviewed_at", "created_at",
] as const;

type DutyReportRow = {
  id: string;
  date_str: string;
  day_num: string;
  period: number;
  class_name: string;
  subject: string | null;
  teacher_name: string | null;
  reported_by: string;
  status: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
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
      typeof value.day_num !== "string" || !value.day_num.trim() || value.day_num.length > 30 ||
      !Number.isInteger(value.period) || Number(value.period) < 1 || Number(value.period) > 8 ||
      typeof value.class_name !== "string" || !value.class_name.trim() ||
      value.class_name.length > 120 || value.class_name === "__CLEAN__" ||
      !nullableText(value.subject, 160) || !nullableText(value.teacher_name, 200) ||
      typeof value.reported_by !== "string" || !value.reported_by.trim() ||
      value.reported_by.length > 200 ||
      typeof value.status !== "string" || !REPORT_STATUSES.has(value.status) ||
      !nullableText(value.reviewed_by, 200) ||
      (value.reviewed_at !== null && !isIsoTimestamp(value.reviewed_at)) ||
      !isIsoTimestamp(value.created_at)) return null;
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
    nullable(a.teacher_name) === nullable(b.teacher_name) &&
    a.reported_by === b.reported_by &&
    a.created_at === b.created_at;
}

/** Own teacher PIN changes may update only the verifier and the one forced-change flag. */
export async function handleOwnTeacherPinWrite(
  req: Request,
  body: unknown,
  deps: SecureWriteDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) return reply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);
  const principal = await deps.currentPrincipal(session.principal.type, session.principal.name);
  if (!principal || principal.type !== "teacher" || principal.name !== session.principal.name) {
    return reply(403, { error: "تغيير رمز الدخول عبر هذا المسار متاح للمعلم المسجل فقط." }, deps.headers);
  }
  if (!isRecord(body) || Object.keys(body).some((key) => !["pin_hash", "pin_salt", "must_change_pin"].includes(key)) ||
      !HASH_RE.test(String(body.pin_hash || "")) ||
      !SALT_RE.test(String(body.pin_salt || "")) ||
      typeof body.must_change_pin !== "boolean") {
    return reply(400, { error: "بيانات رمز الدخول غير صالحة." }, deps.headers);
  }

  const { data: existing, error: readError } = await deps.db.from("teachers")
    .select("role,permissions")
    .eq("name", principal.name)
    .maybeSingle();
  if (readError) return reply(500, { error: "تعذر التحقق من سجل حسابك." }, deps.headers);
  if (!existing || (existing.role || "teacher") !== "teacher") {
    return reply(404, { error: "لم يتم العثور على سجل المعلم الحالي." }, deps.headers);
  }
  const permissions = isRecord(existing.permissions) ? { ...existing.permissions } : {};
  permissions.mustChangePin = body.must_change_pin;
  const { data: updated, error: updateError } = await deps.db.from("teachers")
    .update({
      pin_hash: String(body.pin_hash).toLowerCase(),
      pin_salt: String(body.pin_salt).toLowerCase(),
      permissions,
      must_change_pin: body.must_change_pin,
    })
    .eq("name", principal.name)
    .eq("role", "teacher")
    .select("name")
    .maybeSingle();
  if (updateError) return reply(500, { error: "تعذر حفظ رمز الدخول. لم يتم تأكيد التحديث." }, deps.headers);
  if (!updated) return reply(409, { error: "تغير سجل الحساب أثناء الحفظ؛ أعد تسجيل الدخول وحاول مجدداً." }, deps.headers);
  return reply(200, { ok: true, name: principal.name }, deps.headers);
}

/** Only the canonical General System Administrator can replace the admin PIN verifier. */
export async function handleAdminPinWrite(
  req: Request,
  body: unknown,
  deps: SecureWriteDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) return reply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);
  const principal = await deps.currentPrincipal(session.principal.type, session.principal.name);
  if (!principal || principal.type !== "admin" || principal.adminScope !== "general" ||
      principal.name !== "مدير النظام العام") {
    return reply(403, { error: "تحديث رمز مدير النظام العام متاح للحساب العام فقط." }, deps.headers);
  }
  if (!isRecord(body) || Object.keys(body).some((key) => !["hash", "salt"].includes(key)) ||
      !HASH_RE.test(String(body.hash || "")) ||
      !SALT_RE.test(String(body.salt || ""))) {
    return reply(400, { error: "بيانات رمز المدير غير صالحة." }, deps.headers);
  }
  const { error } = await deps.db.from("school_settings").upsert({
    key: "admin_pin",
    value: { hash: String(body.hash).toLowerCase(), salt: String(body.salt).toLowerCase() },
  }, { onConflict: "key" });
  if (error) return reply(500, { error: "تعذر حفظ رمز مدير النظام. لم يتم تأكيد التحديث." }, deps.headers);
  return reply(200, { ok: true }, deps.headers);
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
        // A pending upload retried after a manager has reviewed it is an
        // idempotent replay, never a request to reset the reviewed status.
        if (parsed.reported_by === principal.name) {
          existingRows.push(parsed);
          continue;
        }
        return reply(403, { error: "لا يمكنك تعديل حالة مراجعة تقرير المناوبة." }, deps.headers);
      }
    } else {
      if (!submitter || row.reported_by !== principal.name ||
          row.status !== "pending" || row.reviewed_by !== null || row.reviewed_at !== null) {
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
      const { error } = await deps.db.from("duty_reports").insert(row);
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
    const { data: updated, error } = await deps.db.from("duty_reports")
      .update({
        status: row.status,
        reviewed_by: principal.name,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .eq("status", existing.status)
      .select("id")
      .maybeSingle();
    if (error) return reply(500, { error: "تعذر حفظ مراجعة تقرير المناوبة." }, deps.headers);
    if (!updated) return reply(409, { error: "تمت مراجعة هذا التقرير من جلسة أخرى؛ حدّث السجلات قبل إعادة المحاولة." }, deps.headers);
    saved++;
  }
  return reply(200, { ok: true, saved_count: saved }, deps.headers);
}
