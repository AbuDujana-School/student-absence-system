import {
  APP_DATA_TABLES,
  allowedAppDataWriteFields,
  authorizeAppDataOperation,
  canManageAppDutyReports,
  canManageAppTeacherDirectory,
  isFullAppDataAdmin,
  protectedStudentAffairsPermissionKeys,
  validateAppDataWriteRows,
  isValidDutyReportStatus,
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

const WRITE_CONFLICT_COLUMNS: Record<AppDataTable, string> = {
  classes: "name",
  students: "class_name,student_name",
  teachers: "name",
  attendance: "record_key",
  behaviors: "record_key",
  school_settings: "key",
  duty_reports: "id",
};

function gatewayWriteReply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!isRecord(value)) return value;
  const output: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) output[key] = stableValue(value[key]);
  return output;
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right));
}

function mergeServerManagedTeacherPermissions(
  incomingValue: unknown,
  currentValue: unknown,
): Record<string, unknown> {
  const incoming = isRecord(incomingValue) ? { ...incomingValue } : {};
  const current = isRecord(currentValue) ? currentValue : {};
  for (const key of protectedStudentAffairsPermissionKeys()) {
    if (Object.prototype.hasOwnProperty.call(current, key)) incoming[key] = current[key];
    else delete incoming[key];
  }
  return incoming;
}

function stripMustChangePin(value: unknown): Record<string, unknown> {
  const result = isRecord(value) ? { ...value } : {};
  delete result.mustChangePin;
  delete result.must_change_pin;
  return result;
}

function isValidTeacherWriteRow(row: Record<string, unknown>): boolean {
  return typeof row.name === "string" && row.name.trim().length > 0 && row.name.trim().length <= 160 &&
    (row.role === "teacher" || row.role === "custom") &&
    isRecord(row.permissions) &&
    (row.must_change_pin === undefined || typeof row.must_change_pin === "boolean") &&
    (row.permissions.mustChangePin === undefined || typeof row.permissions.mustChangePin === "boolean") &&
    typeof row.pin_hash === "string" && row.pin_hash.length > 0 && row.pin_hash.length <= 512 &&
    typeof row.pin_salt === "string" && row.pin_salt.length > 0 && row.pin_salt.length <= 512;
}

async function writeTeacherRows(
  rows: Record<string, unknown>[],
  principal: AppDataPrincipal,
  db: GatewayWriteDependencies["db"],
): Promise<void> {
  if (!canManageAppTeacherDirectory(principal) && rows.some(row => row.name !== principal.name)) {
    throw new Error("لا تملك صلاحية تعديل حسابات المعلمين الآخرين.");
  }
  if (rows.some(row => !isValidTeacherWriteRow(row))) {
    throw new Error("بيانات حساب المعلم غير مكتملة أو غير صالحة.");
  }

  const names = rows.map(row => String(row.name));
  const { data: currentRows, error: lookupError } = await db.from("teachers")
    .select("name,role,permissions,pin_hash,pin_salt,must_change_pin")
    .in("name", names);
  if (lookupError) throw new Error("تعذر التحقق من بيانات المعلمين الحالية.");
  const currentByName = new Map<string, Record<string, unknown>>(
    (currentRows || []).map((row: Record<string, unknown>) => [String(row.name), row]),
  );
  const fullAdmin = isFullAppDataAdmin(principal);
  const canManageDirectory = canManageAppTeacherDirectory(principal);
  const prepared: Record<string, unknown>[] = [];

  for (const row of rows) {
    const name = String(row.name);
    const current = currentByName.get(name);
    if (!current && !canManageDirectory) {
      throw new Error("لا يمكن إنشاء حساب جديد من خلال جلسة المعلم.");
    }
    if (current && !canManageDirectory) {
      if (name !== principal.name || row.role !== current.role ||
          !sameValue(stripMustChangePin(row.permissions), stripMustChangePin(current.permissions))) {
        throw new Error("جلسة المعلم تسمح بتحديث رمز حسابه فقط، وليس تغيير دوره أو صلاحياته.");
      }
      const currentPermissions = isRecord(current.permissions) ? current.permissions : {};
      const clearsForcedPinFlag =
        (currentPermissions.mustChangePin === true && row.permissions.mustChangePin !== true) ||
        (current.must_change_pin === true && row.must_change_pin !== true);
      const credentialChanged = row.pin_hash !== current.pin_hash || row.pin_salt !== current.pin_salt;
      if (clearsForcedPinFlag && !credentialChanged) {
        throw new Error("لا يمكن إلغاء إلزام تغيير الرمز دون حفظ رمز جديد.");
      }
    }
    if (!fullAdmin && principal.type === "admin" && principal.adminScope === "additional") {
      const incomingPermissions = row.permissions as Record<string, unknown>;
      const currentPermissions = current && isRecord(current.permissions) ? current.permissions : {};
      for (const key of ["admin", "additionalAdmin"]) {
        if ((incomingPermissions[key] !== undefined && typeof incomingPermissions[key] !== "boolean") ||
            (currentPermissions[key] !== undefined && typeof currentPermissions[key] !== "boolean") ||
            (incomingPermissions[key] === true) !== (currentPermissions[key] === true)) {
          throw new Error("لا يمكن للحساب المفوّض تغيير علامات الصلاحيات الإدارية.");
        }
      }
    }

    const permissions = mergeServerManagedTeacherPermissions(row.permissions, current?.permissions);
    prepared.push({
      name,
      role: row.role,
      pin_hash: row.pin_hash,
      pin_salt: row.pin_salt,
      must_change_pin: row.must_change_pin === true,
      permissions,
    });
  }

  const { error } = await db.from("teachers").upsert(prepared, { onConflict: "name" });
  if (error) throw new Error("تعذر حفظ حسابات المعلمين.");
}

function validateDutyModuleValue(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.some(key => !["subjectDays", "graceMinutes", "periods"].includes(key))) return false;
  if (!Number.isFinite(Number(value.graceMinutes)) || Number(value.graceMinutes) < 0 || Number(value.graceMinutes) > 30) return false;
  if (!Array.isArray(value.periods) || value.periods.length !== 8) return false;
  if (!isRecord(value.subjectDays)) return false;
  for (const [key, item] of Object.entries(value.subjectDays)) {
    if (key.length > 120 || typeof item !== "string" || item.length > 40) return false;
  }
  return value.periods.every(period => isRecord(period) &&
    Object.keys(period).every(key => key === "start" || key === "end") &&
    typeof period.start === "string" && typeof period.end === "string" &&
    (!period.start || /^([01]\d|2[0-3]):[0-5]\d$/.test(period.start)) &&
    (!period.end || /^([01]\d|2[0-3]):[0-5]\d$/.test(period.end)));
}

async function writeSchoolSettings(
  rows: Record<string, unknown>[],
  principal: AppDataPrincipal,
  db: GatewayWriteDependencies["db"],
): Promise<void> {
  for (const row of rows) {
    if (typeof row.key !== "string" || !isRecord(row.value)) {
      if (row.key !== "custom_categories" || !Array.isArray(row.value)) {
        throw new Error("إعداد المدرسة المرسل غير صالح.");
      }
    }
    if (row.key === "admin_pin") {
      if (!(principal.type === "admin" && principal.adminScope === "general") ||
          !isRecord(row.value) || typeof row.value.hash !== "string" || !row.value.hash ||
          typeof row.value.salt !== "string" || !row.value.salt ||
          Object.keys(row.value).some(key => key !== "hash" && key !== "salt")) {
        throw new Error("تحديث رمز مدير النظام العام غير مصرح به أو غير صالح.");
      }
    } else if (row.key === "custom_categories") {
      if (!(principal.type === "admin" && principal.adminScope === "general") ||
          !Array.isArray(row.value) || row.value.length > 200 ||
          row.value.some(value => typeof value !== "string" || value.trim().length > 120)) {
        throw new Error("تحديث تصنيفات المدرسة غير مصرح به أو غير صالح.");
      }
    } else if (row.key === "duty_module") {
      if (!(isFullAppDataAdmin(principal) || principal.permissions?.dutyManagement === true) ||
          !validateDutyModuleValue(row.value)) {
        throw new Error("تحديث إعدادات المناوبة غير مصرح به أو غير صالح.");
      }
    } else {
      throw new Error("هذا الإعداد له مسار إدارة مستقل ولا يقبل المزامنة العامة.");
    }
  }
  const { error } = await db.from("school_settings").upsert(rows, { onConflict: "key" });
  if (error) throw new Error("تعذر حفظ إعدادات المدرسة.");
}

function omanNow(): { date: string; weekday: string; minutes: number } {
  const now = new Date();
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => dateParts.find(item => item.type === type)?.value || "";
  const date = part("year") + "-" + part("month") + "-" + part("day");
  const weekday = new Intl.DateTimeFormat("ar-OM", {
    timeZone: "Asia/Muscat", weekday: "long",
  }).format(now);
  const clockParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Muscat", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const hour = Number(clockParts.find(item => item.type === "hour")?.value);
  const minute = Number(clockParts.find(item => item.type === "minute")?.value);
  return { date, weekday, minutes: hour * 60 + minute };
}

function parseDutyTime(value: unknown): number | null {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

async function canSubmitDutyReport(
  principal: AppDataPrincipal,
  rows: Record<string, unknown>[],
  db: GatewayWriteDependencies["db"],
): Promise<boolean> {
  if (isFullAppDataAdmin(principal)) return true;
  if (principal.type !== "teacher") return false;
  const { date, weekday, minutes } = omanNow();
  if (!["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"].includes(weekday)) return false;
  if (rows.some(row => String(row.date_str || "") !== date)) return false;

  const permanentDuty = principal.permissions?.duty === true;
  if (!permanentDuty && principal.permissions?.dutyToday === false) return false;
  let assignedDay = typeof principal.permissions?.dutyDay === "string" ? principal.permissions.dutyDay : "";
  const { data: settings, error } = await db.from("school_settings")
    .select("value").eq("key", "duty_module").maybeSingle();
  if (error) throw new Error("تعذر التحقق من إعدادات المناوبة الحالية.");
  const dutyModule = isRecord(settings?.value) ? settings.value : {};
  if (!assignedDay && typeof principal.permissions?.category === "string" && isRecord(dutyModule.subjectDays)) {
    assignedDay = String(dutyModule.subjectDays[principal.permissions.category] || "");
  }
  if (!permanentDuty && assignedDay !== weekday) return false;

  const periods = Array.isArray(dutyModule.periods) ? dutyModule.periods : [];
  const grace = Math.max(0, Math.min(30, Number(dutyModule.graceMinutes) || 0));
  for (const row of rows) {
    const periodNumber = Number(row.period);
    if (!Number.isInteger(periodNumber) || periodNumber < 1 || periodNumber > 8) return false;
    const period = periods[periodNumber - 1];
    const start = parseDutyTime(period?.start);
    const end = parseDutyTime(period?.end);
    if (start === null || end === null || end <= start || minutes < start + grace || minutes > end) return false;
  }
  return true;
}

function sameDutyReportImmutableFields(row: Record<string, unknown>, current: Record<string, unknown>): boolean {
  const fields = [
    "date_str", "day_num", "period", "class_name", "subject", "teacher_name",
    "reported_by", "created_at",
  ];
  return fields.every(key => String(row[key] ?? "") === String(current[key] ?? ""));
}

async function writeDutyReports(
  rows: Record<string, unknown>[],
  principal: AppDataPrincipal,
  db: GatewayWriteDependencies["db"],
): Promise<void> {
  if (rows.some(row => typeof row.id !== "string" || !row.id || row.id.length > 160 ||
      typeof row.date_str !== "string" || !/^\\d{4}-\\d{2}-\\d{2}$/.test(row.date_str) ||
      typeof row.class_name !== "string" || !row.class_name || row.class_name === "__CLEAN__" ||
      !Number.isInteger(Number(row.period)) || Number(row.period) < 1 || Number(row.period) > 8 ||
      !isValidDutyReportStatus(row.status))) {
    throw new Error("بيانات بلاغ المناوبة غير مكتملة أو غير صالحة.");
  }
  const ids = rows.map(row => String(row.id));
  const { data: existingRows, error: lookupError } = await db.from("duty_reports")
    .select(allowedAppDataWriteFields("duty_reports").join(","))
    .in("id", ids);
  if (lookupError) throw new Error("تعذر التحقق من سجلات المناوبة الحالية.");
  const existingById = new Map<string, Record<string, unknown>>(
    (existingRows || []).map((row: Record<string, unknown>) => [String(row.id), row]),
  );

  const updates: Record<string, unknown>[] = [];
  const creates: Record<string, unknown>[] = [];
  const canReview = canManageAppDutyReports(principal);

  for (const row of rows) {
    const current = existingById.get(String(row.id));
    if (current) {
      if (!canReview || !sameDutyReportImmutableFields(row, current) ||
          row.reviewed_by !== principal.name ||
          typeof row.reviewed_at !== "string" || !Number.isFinite(Date.parse(row.reviewed_at))) {
        throw new Error("يسمح لمسؤول المناوبة بتحديث حالة سجل موجود فقط.");
      }
      updates.push({
        ...current,
        status: row.status,
        reviewed_by: principal.name,
        reviewed_at: row.reviewed_at,
      });
      continue;
    }

    if (row.reported_by !== principal.name || row.status !== "pending" ||
        (row.reviewed_by && String(row.reviewed_by)) || row.reviewed_at) {
      throw new Error("يمكن للمعلم إرسال بلاغ جديد بحالة انتظار فقط، ولا يمكنه اعتماد البلاغات أو تعديلها.");
    }
    creates.push(row);
  }

  if (creates.length && !await canSubmitDutyReport(principal, creates, db)) {
    throw new Error("لا يمكن إرسال البلاغ خارج تكليف المناوبة ونافذة الحصة الحالية.");
  }
  if (updates.length) {
    const { error } = await db.from("duty_reports").upsert(updates, { onConflict: "id" });
    if (error) throw new Error("تعذر اعتماد بلاغات المناوبة.");
  }
  if (creates.length) {
    const { error } = await db.from("duty_reports").insert(creates);
    if (error) throw new Error("تعذر حفظ بلاغات المناوبة.");
  }
}

/**
 * Session-protected batch upsert. Every row is authorized and normalized before
 * any mutation occurs. Deletes remain on the separate local review/transfer path.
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
  const conflictColumn = WRITE_CONFLICT_COLUMNS[table];
  const rows = validateAppDataWriteRows(table, body?.rows);
  if (!conflictColumn || !rows) {
    return gatewayWriteReply(400, { error: "بيانات الحفظ غير صالحة أو تحتوي حقولاً غير مسموح بها." }, deps.headers);
  }

  try {
    const scope: AppDataScope = isFullAppDataAdmin(principal) ||
        table === "teachers" || table === "school_settings" ||
        (table === "duty_reports" && canManageAppDutyReports(principal))
      ? { allowedClasses: [] }
      : await deps.resolveScope(principal);

    for (const row of rows) {
      if (!authorizeAppDataOperation(principal, table, "write", row, scope)) {
        return gatewayWriteReply(403, { error: "ليست لديك صلاحية حفظ هذا النوع من البيانات أو هذا الصف." }, deps.headers);
      }
    }

    if (table === "teachers") {
      await writeTeacherRows(rows, principal, deps.db);
    } else if (table === "school_settings") {
      await writeSchoolSettings(rows, principal, deps.db);
    } else if (table === "duty_reports") {
      await writeDutyReports(rows, principal, deps.db);
    } else {
      const { error } = await deps.db.from(table).upsert(rows, { onConflict: conflictColumn });
      if (error) throw new Error("Database write rejected");
    }

    return gatewayWriteReply(200, { ok: true, table, saved_count: rows.length }, deps.headers);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = /غير صالح|غير صالحة|غير مكتمل|غير مكتملة|غير مطابق/.test(message)
      ? 400
      : /لا يمكن|ليس لديك|غير مصرح|يسمح|جلسة المعلم|مدير إضافي/.test(message)
        ? 403
        : 500;
    const safeMessage = status === 500
      ? "تعذر حفظ البيانات المطلوبة حالياً. بقيت التعديلات المحلية محفوظة للمزامنة."
      : message;
    if (status === 500) console.error("App data gateway write failed", { table });
    return gatewayWriteReply(status, { error: safeMessage }, deps.headers);
  }
}
