import {
  APP_DATA_TABLES,
  authorizeAppDataOperation,
  validateAppDataWriteRows,
  type AppDataPrincipal,
  type AppDataScope,
  type AppDataTable,
} from "./app_data_gateway_policy.ts";
import { isAppDataGatewayDate } from "./app_data_gateway_validation.ts";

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

/**
 * Session-protected batch upsert. The complete batch is validated and authorized
 * before any database write, preventing partially applied mixed-scope payloads.
 * Deletes and duty-report status transitions remain on their dedicated workflows.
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
  const isDutyManager = isFullAdmin || principal.permissions?.dutyManagement === true;
  const scope: AppDataScope = isFullAdmin || table === "teachers" || table === "school_settings" || table === "duty_reports"
    ? { allowedClasses: [] }
    : await deps.resolveScope(principal);

  let existingDutyRows = new Map<string, Record<string, unknown>>();
  if (table === "duty_reports") {
    const ids = rows.map((row) => typeof row.id === "string" ? row.id.trim() : "");
    if (ids.some((id) => !id || id.length > 128) || new Set(ids).size !== ids.length) {
      return gatewayWriteReply(400, { error: "معرّفات بلاغات المناوبة غير صالحة أو مكررة." }, deps.headers);
    }
    for (const row of rows) {
      if (!isAppDataGatewayDate(row.date_str) ||
          typeof row.day_num !== "string" || row.day_num.length > 24 ||
          !Number.isInteger(Number(row.period)) || Number(row.period) < 1 || Number(row.period) > 10 ||
          typeof row.class_name !== "string" || !row.class_name.trim() || row.class_name.length > 120 ||
          row.class_name === "__CLEAN__" ||
          typeof row.reported_by !== "string" || !row.reported_by.trim() ||
          typeof row.status !== "string" ||
          !["pending", "absence", "late", "swap", "excused", "dismissed"].includes(row.status) ||
          typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at)) ||
          (row.subject !== null && row.subject !== undefined && typeof row.subject !== "string") ||
          (row.teacher_name !== null && row.teacher_name !== undefined && typeof row.teacher_name !== "string") ||
          (row.reviewed_by !== null && row.reviewed_by !== undefined && typeof row.reviewed_by !== "string") ||
          (row.reviewed_at !== null && row.reviewed_at !== undefined &&
            (typeof row.reviewed_at !== "string" || !Number.isFinite(Date.parse(row.reviewed_at))))) {
        return gatewayWriteReply(400, { error: "بيانات بلاغ المناوبة غير صالحة." }, deps.headers);
      }
    }
    const { data, error } = await deps.db.from("duty_reports")
      .select("id,reported_by,status,reviewed_by,reviewed_at,date_str,day_num,period,class_name,created_at")
      .in("id", ids);
    if (error || !Array.isArray(data)) {
      console.error("Duty report ownership check failed", { code: (error as any)?.code || null });
      return gatewayWriteReply(500, { error: "تعذر التحقق من سجل المناوبة الحالي؛ لم يتم حفظ التغييرات." }, deps.headers);
    }
    existingDutyRows = new Map(data.map((row: Record<string, unknown>) => [String(row.id), row]));
    const immutableFields = ["reported_by", "date_str", "day_num", "period", "class_name", "created_at"];
    for (const row of rows) {
      const prior = existingDutyRows.get(String(row.id));
      if (!isDutyManager) {
        if (principal.type !== "teacher" ||
            !(principal.permissions?.duty === true || principal.permissions?.dutyToday !== false) ||
            row.reported_by !== principal.name || row.status !== "pending" ||
            (row.reviewed_by !== null && row.reviewed_by !== undefined) ||
            (row.reviewed_at !== null && row.reviewed_at !== undefined)) {
          return gatewayWriteReply(403, { error: "يمكن للمعلم إرسال بلاغ المناوبة المعلّق الخاص به فقط." }, deps.headers);
        }
        if (prior && (prior.reported_by !== principal.name || prior.status !== "pending" ||
            prior.reviewed_by !== null && prior.reviewed_by !== undefined ||
            prior.reviewed_at !== null && prior.reviewed_at !== undefined)) {
          return gatewayWriteReply(403, { error: "لا يمكن تعديل بلاغ تمت مراجعته أو لا يتبع حسابك." }, deps.headers);
        }
      } else if (prior) {
        for (const key of immutableFields) {
          if (String(row[key] ?? "") !== String(prior[key] ?? "")) {
            return gatewayWriteReply(400, { error: "لا يمكن تغيير هوية بلاغ المناوبة أو مصدره بعد إنشائه." }, deps.headers);
          }
        }
        if (row.reviewed_by !== null && row.reviewed_by !== undefined && row.reviewed_by !== principal.name) {
          return gatewayWriteReply(403, { error: "اسم مراجع البلاغ يجب أن يطابق الحساب الإداري الحالي." }, deps.headers);
        }
      } else if (row.reported_by !== principal.name || row.status !== "pending" ||
          row.reviewed_by !== null && row.reviewed_by !== undefined ||
          row.reviewed_at !== null && row.reviewed_at !== undefined) {
        return gatewayWriteReply(403, { error: "يجب أن يبدأ بلاغ المناوبة الجديد بحالة معلّقة ومن الحساب المبلّغ نفسه." }, deps.headers);
      }
      if (!authorizeAppDataOperation(principal, table, "write", row, scope)) {
        return gatewayWriteReply(403, { error: "ليست لديك صلاحية حفظ هذا النوع من البيانات أو هذا الصف." }, deps.headers);
      }
    }
  } else {
    for (const row of rows) {
      if (!authorizeAppDataOperation(principal, table, "write", row, scope)) {
        return gatewayWriteReply(403, { error: "ليست لديك صلاحية حفظ هذا النوع من البيانات أو هذا الصف." }, deps.headers);
      }
    }
  }

  if (table === "duty_reports" && !isDutyManager) {
    // New reports are insert-only. Existing reports can be retried only while
    // still pending and owned by this principal; conditional UPDATE prevents a
    // concurrent manager review from being overwritten by a stale offline copy.
    const newRows = rows.filter((row) => !existingDutyRows.has(String(row.id)));
    const existingRows = rows.filter((row) => existingDutyRows.has(String(row.id)));
    if (newRows.length) {
      const { error } = await deps.db.from(table).insert(newRows);
      if (error) {
        console.error("Duty report insert failed", { code: (error as any)?.code || null });
        return gatewayWriteReply(409, { error: "تعذر إنشاء بلاغ المناوبة؛ حدّث البيانات ثم أعد المحاولة." }, deps.headers);
      }
    }
    for (const row of existingRows) {
      const { data, error } = await deps.db.from(table).update(row)
        .eq("id", row.id).eq("reported_by", principal.name).eq("status", "pending")
        .is("reviewed_by", null).is("reviewed_at", null).select("id");
      if (error || !Array.isArray(data) || data.length !== 1) {
        console.error("Duty report conditional update failed", { code: (error as any)?.code || null });
        return gatewayWriteReply(409, { error: "تغيرت حالة بلاغ المناوبة أثناء الحفظ؛ أعد تحميل السجل قبل المحاولة." }, deps.headers);
      }
    }
    return gatewayWriteReply(200, { ok: true, table, saved_count: rows.length }, deps.headers);
  }

  // Roster synchronization sends only the two fields that form its unique key.
  // Existing exact keys already satisfy that intent; use atomic conflict-ignore
  // instead of rewriting them or introducing a race-prone existence read.
  // Preserve the legacy path for malformed/duplicate batches (and every other
  // table), including its database validation and error behavior.
  const rosterKeys = new Set<string>();
  const insertOnlyRoster = table === "students" && rows.every((row) => {
    if (Object.keys(row).length !== 2 ||
        typeof row.class_name !== "string" || !row.class_name.trim() ||
        typeof row.student_name !== "string" || !row.student_name.trim()) return false;
    const key = JSON.stringify([row.class_name, row.student_name]);
    if (rosterKeys.has(key)) return false;
    rosterKeys.add(key);
    return true;
  });
  const config = insertOnlyRoster
    ? { onConflict: conflictColumn, ignoreDuplicates: true }
    : { onConflict: conflictColumn };
  const { error } = await deps.db.from(table).upsert(rows, config);
  if (error) {
    console.error("App data gateway write failed", { table, code: (error as any)?.code || null });
    return gatewayWriteReply(500, { error: "تعذر حفظ بيانات المدرسة حالياً. بقيت التعديلات المحلية محفوظة للمزامنة." }, deps.headers);
  }

  return gatewayWriteReply(200, { ok: true, table, saved_count: rows.length }, deps.headers);
}
