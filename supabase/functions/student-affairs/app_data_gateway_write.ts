import {
  APP_DATA_TABLES,
  authorizeAppDataOperation,
  validateAppDataWriteRows,
  validateTeacherWriteRows,
  validateDutyReportWriteRows,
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
  teachers: "name",
  school_settings: "key",
  duty_reports: "id",
};

const GATEWAY_WRITE_TABLES = new Set<AppDataTable>([
  "classes",
  "students",
  "attendance",
  "behaviors",
  "teachers",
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

  let rows = table === "teachers"
    ? validateTeacherWriteRows(body?.rows)
    : table === "duty_reports"
      ? validateDutyReportWriteRows(body?.rows)
      : validateAppDataWriteRows(table, body?.rows);
  if (!rows) return gatewayWriteReply(400, { error: "بيانات الحفظ غير صالحة أو تحتوي حقولاً غير مسموح بها." }, deps.headers);

  const isFullAdmin =
    (principal.type === "admin" && principal.adminScope === "general") ||
    (principal.type === "teacher" && principal.permissions?.admin === true && principal.permissions?.additionalAdmin !== true);
  // Teacher profile, setting and duty-report writes do not depend on a class scope.
  // Avoid unrelated timetable/permission reads before authorizing these narrow actions.
  let scope: AppDataScope = isFullAdmin || table === "teachers" ||
    table === "school_settings" || table === "duty_reports"
    ? { allowedClasses: [] }
    : await deps.resolveScope(principal);

  if (table === "duty_reports" && !isFullAdmin && principal.type === "teacher") {
    if (principal.type !== "teacher") {
      return gatewayWriteReply(403, { error: "إرسال بلاغ المناوبة يتطلب تكليفاً يومياً معتمداً." }, deps.headers);
    }
    const { data: dutySetting, error: dutySettingError } = await deps.db.from("school_settings")
      .select("value").eq("key", "duty_module").maybeSingle();
    if (dutySettingError) {
      console.error("Duty report writer could not load the approved duty schedule.");
      return gatewayWriteReply(500, { error: "تعذر التحقق من تكليف المناوبة الحالي." }, deps.headers);
    }
    const permissions = principal.permissions || {};
    const weekdays = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"];
    let dutyReportDays: string[] = [];
    if (permissions.duty === true) {
      dutyReportDays = weekdays;
    } else if (permissions.dutyToday !== false) {
      const subjectDays = dutySetting?.value?.subjectDays && typeof dutySetting.value.subjectDays === "object"
        ? dutySetting.value.subjectDays as Record<string, unknown> : {};
      const personalDay = String(permissions.dutyDay || "").trim();
      const categoryDay = String(subjectDays[String(permissions.category || "").trim()] || "").trim();
      const assignedDay = weekdays.includes(personalDay) ? personalDay : categoryDay;
      if (weekdays.includes(assignedDay)) dutyReportDays = [assignedDay];
    }
    const dutyReportDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());
    const timeParts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Muscat", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date());
    const timeValues = Object.fromEntries(timeParts.map(part => [part.type, part.value]));
    const currentMinutes = Number(timeValues.hour) * 60 + Number(timeValues.minute);
    const periods = Array.isArray(dutySetting?.value?.periods) ? dutySetting.value.periods : [];
    const rawGrace = Number(dutySetting?.value?.graceMinutes);
    const graceMinutes = Number.isFinite(rawGrace) ? Math.max(0, Math.min(30, rawGrace)) : 5;
    const parseMinutes = (value: unknown): number | null => {
      const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ""));
      return match ? Number(match[1]) * 60 + Number(match[2]) : null;
    };
    for (const row of rows) {
      const period = Number(row.period);
      const time = periods[period - 1] as Record<string, unknown> | undefined;
      const start = parseMinutes(time?.start);
      const end = parseMinutes(time?.end);
      if (start === null || end === null || end <= start ||
          currentMinutes < start + graceMinutes || currentMinutes > end) {
        return gatewayWriteReply(403, { error: "لا يمكن إرسال بلاغ المناوبة خارج نافذة الحصة المعتمدة." }, deps.headers);
      }
    }
    scope = { ...scope, dutyReportDays, dutyReportDate };
  }

  for (const row of rows) {
    if (!authorizeAppDataOperation(principal, table, "write", row, scope)) {
      return gatewayWriteReply(403, { error: "ليست لديك صلاحية حفظ هذا النوع من البيانات أو هذا الصف." }, deps.headers);
    }
  }

  // Duty-report upserts preserve the existing UI roles:
  // - teachers create only their own pending report for today's assigned period;
  // - a full administrator may create today's report outside the teacher period window;
  // - any duty manager may update an existing report, but cannot mint a new one.
  if (table === "duty_reports") {
    const ids = rows.map(row => String(row.id));
    const { data: existingRows, error: existingError } = await deps.db.from("duty_reports")
      .select("id,date_str,day_num,period,class_name,subject,teacher_name,reported_by,created_at")
      .in("id", ids);
    if (existingError) {
      console.error("Duty report writer could not verify submitted report IDs.");
      return gatewayWriteReply(500, { error: "تعذر التحقق من سجلات المناوبة الحالية." }, deps.headers);
    }

    const existingById = new Map<string, Record<string, unknown>>(
      (existingRows || []).map((row: Record<string, unknown>) => [String(row.id), row]),
    );
    const isDutyManager = isFullAdmin || principal.permissions?.dutyManagement === true;

    if (existingById.size === rows.length) {
      if (!isDutyManager) {
        return gatewayWriteReply(409, { error: "رقم البلاغ مستخدم مسبقاً ولا تملك صلاحية مراجعته." }, deps.headers);
      }
      // A review can update status only. Identity, reporter, date, class and
      // creation timestamp come from the already-existing server row.
      const reviewedAt = new Date().toISOString();
      rows = rows.map(row => ({
        ...existingById.get(String(row.id))!,
        status: row.status,
        reviewed_by: principal.name,
        reviewed_at: reviewedAt,
      }));
      if (!isFullAdmin) scope = { ...scope, dutyReportManagerUpdate: true };
    } else if (existingById.size > 0) {
      // Never partially review a mixed batch of existing and unknown IDs.
      return gatewayWriteReply(409, { error: "تحتوي الدفعة على بلاغات موجودة وأرقام جديدة؛ أعد تحميل السجلات ثم حاول مجدداً." }, deps.headers);
    } else {
      // Creation is available to the authenticated General/Delegated Full Admin
      // and to a teacher submitting their own assigned duty report. Additional
      // Admins/custom duty managers are review-only.
      if (!isFullAdmin && principal.type !== "teacher") {
        return gatewayWriteReply(403, { error: "صلاحية إدارة المناوبة تسمح بالمراجعة ولا تسمح بإنشاء بلاغ نيابة عن المعلم." }, deps.headers);
      }

      const classNames = [...new Set(rows.map(row => String(row.class_name)))];
      const { data: schoolClasses, error: classError } = await deps.db.from("classes")
        .select("name").in("name", classNames);
      if (classError) {
        console.error("Duty report writer could not verify school classes.");
        return gatewayWriteReply(500, { error: "تعذر التحقق من الصفوف المدرسية الحالية." }, deps.headers);
      }
      const knownClasses = new Set<string>((schoolClasses || []).map((row: Record<string, unknown>) => String(row.name || "")));
      if (classNames.some(name => !knownClasses.has(name))) {
        return gatewayWriteReply(403, { error: "يتضمن البلاغ صفاً غير موجود في سجلات المدرسة." }, deps.headers);
      }

      if (isFullAdmin) {
        const currentOmanDate = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit",
        }).format(new Date());
        if (rows.some(row =>
          String(row.date_str || "") !== currentOmanDate ||
          String(row.reported_by || "") !== principal.name ||
          String(row.status || "") !== "pending" ||
          !!row.reviewed_by || !!row.reviewed_at
        )) {
          return gatewayWriteReply(403, { error: "يمكن لمدير النظام إرسال بلاغ اليوم باسمه فقط؛ أما تعديل السجلات السابقة فيتم من شاشة المراجعة." }, deps.headers);
        }
      }
      // Teacher rows were additionally checked above against the current Oman
      // date, assigned duty day, and configured period window.
    }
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
