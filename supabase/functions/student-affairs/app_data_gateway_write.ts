import {
  APP_DATA_TABLES,
  authorizeAppDataOperation,
  validateAppDataWriteRows,
  type AppDataPrincipal,
  type AppDataScope,
  type AppDataTable,
} from "./app_data_gateway_policy.ts";

type SessionIdentity = { principal: { type: string; name: string } } | null;
type GatewayWriteDependencies = {
  db: { from(table: string): any };
  headers: HeadersInit;
  readSession(authorization: string | null): Promise<SessionIdentity>;
  currentPrincipal(type: string, name: string): Promise<AppDataPrincipal | null>;
  resolveScope(principal: AppDataPrincipal): Promise<AppDataScope>;
};

const WRITE_CONFLICT_COLUMNS: Partial<Record<AppDataTable, string>> = {
  classes: "name",
  students: "class_name,student_name",
  attendance: "record_key",
  behaviors: "record_key",
  school_settings: "key",
  duty_reports: "id",
};

const GATEWAY_WRITE_TABLES = new Set<AppDataTable>([
  "classes",
  "students",
  "attendance",
  "behaviors",
  "school_settings",
  "duty_reports",
]);

function gatewayWriteReply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

const DUTY_REPORT_STATUSES = new Set(["pending", "absence", "late", "swap", "excused", "dismissed"]);
const DUTY_DAY_NAMES: Record<string, string> = {
  Sunday: "الأحد",
  Monday: "الاثنين",
  Tuesday: "الثلاثاء",
  Wednesday: "الأربعاء",
  Thursday: "الخميس",
  Friday: "الجمعة",
  Saturday: "السبت",
};
const DUTY_SCHOOL_DAYS = new Set(["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"]);
const DUTY_REPORT_IMMUTABLE_FIELDS = [
  "id", "date_str", "day_num", "period", "class_name", "subject",
  "teacher_name", "reported_by", "created_at",
] as const;

function isDutyReportIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T12:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function omanDutyWeekday(date: string): string | null {
  if (!isDutyReportIsoDate(date)) return null;
  const english = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Muscat",
    weekday: "long",
  }).format(new Date(date + "T12:00:00.000Z"));
  return DUTY_DAY_NAMES[english] || null;
}

function currentOmanDutyDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Muscat",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values: Record<string, string> = {};
  for (const part of parts) if (part.type !== "literal") values[part.type] = part.value;
  return `${values.year}-${values.month}-${values.day}`;
}

function validDutyReportInstant(value: unknown, now = Date.now()): value is string {
  if (typeof value !== "string") return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp <= now + 5 * 60 * 1000;
}

function dutyReportValue(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function dutyReportImmutableValue(field: typeof DUTY_REPORT_IMMUTABLE_FIELDS[number], value: unknown): string | number | null {
  if (field === "period") return value === null || value === undefined ? null : Number(value);
  return dutyReportValue(value);
}

async function handleDutyReportUpsert(
  principal: AppDataPrincipal,
  rows: Record<string, unknown>[],
  deps: GatewayWriteDependencies,
): Promise<Response> {
  const isFullAdmin =
    (principal.type === "admin" && principal.adminScope === "general") ||
    (principal.type === "teacher" && principal.permissions?.admin === true && principal.permissions?.additionalAdmin !== true);
  const isDutyManager = isFullAdmin || principal.permissions?.dutyManagement === true;
  const now = Date.now();
  const ids = rows.map(row => String(row.id || "").trim());
  if (ids.some(id => !id || id.length > 160) || new Set(ids).size !== ids.length) {
    return gatewayWriteReply(400, { error: "معرّفات بلاغات المناوبة غير صالحة أو مكررة." }, deps.headers);
  }

  for (const row of rows) {
    if (!isDutyReportIsoDate(row.date_str) ||
        typeof row.class_name !== "string" || !row.class_name.trim() || row.class_name.length > 120 ||
        typeof row.reported_by !== "string" || !row.reported_by.trim() || row.reported_by.length > 160 ||
        typeof row.day_num !== "string" || row.day_num !== omanDutyWeekday(row.date_str) ||
        !DUTY_SCHOOL_DAYS.has(String(row.day_num)) ||
        typeof row.period !== "number" || !Number.isInteger(row.period) || row.period < 1 || row.period > 8 ||
        typeof row.status !== "string" || !DUTY_REPORT_STATUSES.has(row.status) ||
        !validDutyReportInstant(row.created_at, now) ||
        (row.reviewed_at !== null && row.reviewed_at !== undefined && !validDutyReportInstant(row.reviewed_at, now)) ||
        (row.reviewed_by !== null && row.reviewed_by !== undefined &&
          (typeof row.reviewed_by !== "string" || row.reviewed_by.length > 160))) {
      return gatewayWriteReply(400, { error: "توجد بيانات بلاغ مناوبة غير صالحة." }, deps.headers);
    }
  }

  let existingRows: Record<string, unknown>[];
  try {
    const { data, error } = await deps.db.from("duty_reports")
      .select("id,date_str,day_num,period,class_name,subject,teacher_name,reported_by,status,reviewed_by,reviewed_at,created_at")
      .in("id", ids);
    if (error) throw error;
    existingRows = Array.isArray(data) ? data : [];
  } catch (error) {
    console.error("Duty report ownership lookup failed:", error);
    return gatewayWriteReply(500, { error: "تعذر التحقق من بلاغات المناوبة الحالية." }, deps.headers);
  }

  const existingById = new Map<string, Record<string, unknown>>();
  for (const existing of existingRows) existingById.set(String(existing.id), existing);
  if (isDutyManager) {
    // Managers may only review existing reports. They cannot fabricate or
    // rewrite the source facts of a duty report through the generic sync path.
    for (const row of rows) {
      const existing = existingById.get(String(row.id));
      if (!existing) {
        return gatewayWriteReply(403, { error: "لا يمكن إنشاء بلاغات مناوبة جديدة من مسار المراجعة الإدارية." }, deps.headers);
      }
      for (const field of DUTY_REPORT_IMMUTABLE_FIELDS) {
        if (dutyReportImmutableValue(field, row[field]) !== dutyReportImmutableValue(field, existing[field])) {
          return gatewayWriteReply(403, { error: "لا يمكن تغيير بيانات البلاغ الأساسية أثناء مراجعته." }, deps.headers);
        }
      }
      if (row.reviewed_by !== principal.name || !validDutyReportInstant(row.reviewed_at, now)) {
        return gatewayWriteReply(403, { error: "يجب توثيق المراجع الحالي ووقت المراجعة." }, deps.headers);
      }
    }
  } else {
    // A daily-duty account may only append its own new pending reports.
    if (principal.type !== "teacher" ||
        !(principal.permissions?.duty === true ||
          (principal.permissions?.dutyToday !== false &&
            (typeof principal.permissions?.dutyDay === "string" ||
              (typeof principal.permissions?.category === "string" && principal.permissions.category.trim().length > 0))))) {
      return gatewayWriteReply(403, { error: "هذه العملية متاحة للمعلم المكلّف بالمناوبة فقط." }, deps.headers);
    }
    if (existingRows.length > 0) {
      return gatewayWriteReply(403, { error: "لا يمكن للمبلّغ تعديل بلاغ مناوبة محفوظ." }, deps.headers);
    }

    const expectedDay = String(principal.permissions?.dutyDay || "").trim();
    let assignedDay = expectedDay;
    const category = String(principal.permissions?.category || "").trim();
    if (!assignedDay && category) {
      try {
        const { data, error } = await deps.db.from("school_settings")
          .select("value").eq("key", "duty_module").maybeSingle();
        if (error) throw error;
        const subjectDays = data?.value?.subjectDays;
        assignedDay = subjectDays && typeof subjectDays === "object"
          ? String(subjectDays[category] || "")
          : "";
      } catch (error) {
        console.error("Duty report assignment lookup failed:", error);
        return gatewayWriteReply(500, { error: "تعذر التحقق من تكليف المناوبة الحالي." }, deps.headers);
      }
    }
    const hasPermanentDuty = principal.permissions?.duty === true;
    if (!hasPermanentDuty && (!assignedDay || !DUTY_SCHOOL_DAYS.has(assignedDay))) {
      return gatewayWriteReply(403, { error: "لا يوجد تكليف مناوبة معتمد لهذا الحساب." }, deps.headers);
    }

    const classNames = [...new Set(rows.map(row => String(row.class_name)))];
    try {
      const { data, error } = await deps.db.from("classes").select("name").in("name", classNames);
      if (error) throw error;
      const validClasses = new Set((data || []).map((item: any) => String(item.name || "")));
      if (classNames.some(className => !validClasses.has(className))) {
        return gatewayWriteReply(403, { error: "يتضمن البلاغ صفاً غير مسجل في المدرسة." }, deps.headers);
      }
    } catch (error) {
      console.error("Duty report class validation failed:", error);
      return gatewayWriteReply(500, { error: "تعذر التحقق من الصفوف المحددة في البلاغ." }, deps.headers);
    }

    const today = currentOmanDutyDate(new Date(now));
    for (const row of rows) {
      const reportDay = String(row.day_num);
      if (row.reported_by !== principal.name || row.status !== "pending" ||
          (row.subject !== null && row.subject !== undefined && String(row.subject).trim() !== "") ||
          (row.teacher_name !== null && row.teacher_name !== undefined && String(row.teacher_name).trim() !== "") ||
          (row.reviewed_by !== null && row.reviewed_by !== undefined) ||
          (row.reviewed_at !== null && row.reviewed_at !== undefined) ||
          String(row.date_str) > today ||
          (!hasPermanentDuty && reportDay !== assignedDay)) {
        return gatewayWriteReply(403, { error: "البلاغ لا يطابق تكليف المناوبة أو هوية المبلّغ الحالية." }, deps.headers);
      }
    }
  }

  const { error } = await deps.db.from("duty_reports").upsert(rows, { onConflict: "id" });
  if (error) {
    console.error("Duty report gateway upsert failed:", (error as any)?.code || "unknown");
    return gatewayWriteReply(500, { error: "تعذر حفظ بلاغات المناوبة حالياً. بقيت النسخة المحلية محفوظة للمزامنة." }, deps.headers);
  }
  return gatewayWriteReply(200, { ok: true, table: "duty_reports", saved_count: rows.length }, deps.headers);
}

/**
 * Session-protected batch upsert. The complete batch is validated and authorized
 * before any database write, preventing partially applied mixed-scope payloads.
 * Deletes remain on a separate reviewed workflow; duty reports use a stricter
 * specialized branch that only permits own pending submissions or manager review.
 */
export async function handleAppDataGatewayWrite(
  req: Request,
  body: any,
  deps: GatewayWriteDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) return gatewayWriteReply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);

  const principal = await deps.currentPrincipal(session.principal.type, session.principal.name);
  if (!principal) return gatewayWriteReply(401, { error: "تعذر التحقق من صلاحية الحساب الحالية." }, deps.headers);

  if (body?.operation !== undefined) {
    return gatewayWriteReply(400, { error: "بوابة المزامنة تقبل عمليات upsert فقط؛ الحذف له مسار مستقل." }, deps.headers);
  }

  const tableValue = body?.table;
  if (typeof tableValue !== "string" || !(APP_DATA_TABLES as readonly string[]).includes(tableValue)) {
    return gatewayWriteReply(400, { error: "نوع البيانات المطلوب غير مدعوم." }, deps.headers);
  }
  const table = tableValue as AppDataTable;
  if (table === "duty_reports") {
    const rows = validateAppDataWriteRows(table, body?.rows);
    if (!rows) return gatewayWriteReply(400, { error: "بيانات الحفظ غير صالحة أو تحتوي حقولاً غير مسموح بها." }, deps.headers);
    return await handleDutyReportUpsert(principal, rows, deps);
  }
  if (!GATEWAY_WRITE_TABLES.has(table)) {
    return gatewayWriteReply(403, { error: "هذا النوع من السجلات له مسار حفظ مستقل ومراجع." }, deps.headers);
  }

  const conflictColumn = WRITE_CONFLICT_COLUMNS[table];
  if (!conflictColumn) return gatewayWriteReply(400, { error: "لا يوجد مفتاح حفظ معتمد لهذا الجدول." }, deps.headers);

  const rows = validateAppDataWriteRows(table, body?.rows);
  if (!rows) return gatewayWriteReply(400, { error: "بيانات الحفظ غير صالحة أو تحتوي حقولاً غير مسموح بها." }, deps.headers);

  const isFullAdmin =
    (principal.type === "admin" && principal.adminScope === "general") ||
    (principal.type === "teacher" && principal.permissions?.admin === true && principal.permissions?.additionalAdmin !== true);
  const scope: AppDataScope = isFullAdmin || table === "teachers" || table === "school_settings"
    ? { allowedClasses: [] }
    : await deps.resolveScope(principal);

  for (const row of rows) {
    if (!authorizeAppDataOperation(principal, table, "write", row, scope)) {
      return gatewayWriteReply(403, { error: "ليست لديك صلاحية حفظ هذا النوع من البيانات أو هذا الصف." }, deps.headers);
    }
  }

  const { error } = await deps.db.from(table).upsert(rows, { onConflict: conflictColumn });
  if (error) {
    console.error("App data gateway write failed", { table, code: (error as any)?.code || null });
    return gatewayWriteReply(500, { error: "تعذر حفظ بيانات المدرسة حالياً. بقيت التعديلات المحلية محفوظة للمزامنة." }, deps.headers);
  }

  return gatewayWriteReply(200, { ok: true, table, saved_count: rows.length }, deps.headers);
}
