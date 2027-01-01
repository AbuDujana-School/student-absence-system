import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

type DutyReportRow = Record<string, unknown>;
type DutyWriteDatabase = { from(table: string): any };
export type DutyWriteResult = { status: number; body: Record<string, unknown> };

function isDutyManager(principal: AppDataPrincipal): boolean {
  return (principal.type === "admin" && principal.adminScope === "general") ||
    (principal.type === "teacher" && principal.permissions?.admin === true &&
      principal.permissions?.additionalAdmin !== true) ||
    principal.permissions?.dutyManagement === true;
}

function isValidDutyRow(row: DutyReportRow): boolean {
  return typeof row.id === "string" && row.id.trim().length > 0 && row.id.length <= 200 &&
    typeof row.class_name === "string" && row.class_name.trim().length > 0 && row.class_name.length <= 120 &&
    typeof row.date_str === "string" && row.date_str.length >= 8 && row.date_str.length <= 20 &&
    typeof row.period === "string" && row.period.length <= 40 &&
    typeof row.reported_by === "string" && row.reported_by.trim().length > 0 &&
    typeof row.status === "string" && row.status.length > 0 && row.status.length <= 32;
}

/**
 * Duty-report writes are session-authorized and never trust a browser-supplied reporter.
 * Teachers may submit only new pending reports for themselves (retries are insert-only).
 * Duty managers may update existing reports, but reporter and creation timestamp are
 * immutable, and the server supplies reviewer identity/timestamp on status changes.
 */
export async function writeDutyReportsSafely(
  db: DutyWriteDatabase,
  principal: AppDataPrincipal,
  rows: DutyReportRow[],
): Promise<DutyWriteResult> {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 100 ||
      rows.some(row => !isValidDutyRow(row))) {
    return { status: 400, body: { error: "بيانات تقرير المناوبة غير مكتملة أو غير صالحة." } };
  }
  const ids = rows.map(row => String(row.id));
  if (new Set(ids).size !== ids.length) {
    return { status: 400, body: { error: "توجد معرفات مكررة في دفعة تقارير المناوبة." } };
  }
  const manager = isDutyManager(principal);
  if (!manager && principal.type !== "teacher") {
    return { status: 403, body: { error: "لا تملك صلاحية إرسال تقارير المناوبة." } };
  }
  if (!manager && rows.some(row =>
    row.reported_by !== principal.name || row.status !== "pending" ||
    (row.reviewed_by != null && row.reviewed_by !== "") ||
    (row.reviewed_at != null && row.reviewed_at !== "")
  )) {
    return { status: 403, body: { error: "يمكن للمعلم إرسال بلاغاته الجديدة فقط؛ لا يمكنه تعديل حالة المراجعة." } };
  }

  const { data: existingRows, error: readError } = await db.from("duty_reports")
    .select("id,reported_by,created_at,status,reviewed_by,reviewed_at")
    .in("id", ids);
  if (readError || !Array.isArray(existingRows)) {
    return { status: 500, body: { error: "تعذر التحقق من سجلات المناوبة الحالية." } };
  }
  const existingById = new Map<string, DutyReportRow>(
    existingRows.map((row: DutyReportRow) => [String(row.id), row]),
  );
  const inserts: DutyReportRow[] = [];
  const updates: Array<{ id: string; before: DutyReportRow; row: DutyReportRow }> = [];

  for (const row of rows) {
    const id = String(row.id);
    const existing = existingById.get(id);
    if (!existing) {
      if (row.reported_by !== principal.name) {
        return { status: 403, body: { error: "لا يمكن إرسال بلاغ باسم مستخدم آخر." } };
      }
      inserts.push({
        ...row,
        status: "pending",
        reported_by: principal.name,
        reviewed_by: null,
        reviewed_at: null,
        created_at: typeof row.created_at === "string" && row.created_at
          ? row.created_at : new Date().toISOString(),
      });
      continue;
    }

    if (!manager) {
      // An existing ID is a harmless offline retry only: the insert-only upsert
      // below would ignore it, but no edit of an existing report is authorized.
      inserts.push(row);
      continue;
    }
    const nextStatus = String(row.status);
    const statusChanged = nextStatus !== String(existing.status || "");
    updates.push({
      id,
      before: existing,
      row: {
        ...row,
        reported_by: existing.reported_by,
        created_at: existing.created_at,
        reviewed_by: statusChanged ? principal.name : existing.reviewed_by ?? null,
        reviewed_at: statusChanged ? new Date().toISOString() : existing.reviewed_at ?? null,
      },
    });
  }

  if (inserts.length) {
    // Conflict-ignore makes teacher retries and manager create races insert-only:
    // an existing row is never overwritten by an insert attempt.
    const { error } = await db.from("duty_reports").upsert(inserts, {
      onConflict: "id",
      ignoreDuplicates: true,
    });
    if (error) {
      return { status: 500, body: { error: "تعذر حفظ بلاغات المناوبة الجديدة." } };
    }
  }

  for (const update of updates) {
    const { data, error } = await db.from("duty_reports")
      .update(update.row)
      .eq("id", update.id)
      .eq("reported_by", update.before.reported_by)
      .eq("created_at", update.before.created_at)
      .select("id")
      .maybeSingle();
    if (error || !data) {
      return { status: 409, body: { error: "تغير تقرير المناوبة أثناء المراجعة؛ حدّث البيانات ثم أعد المحاولة." } };
    }
  }

  return { status: 200, body: { ok: true, table: "duty_reports", saved_count: rows.length } };
}
