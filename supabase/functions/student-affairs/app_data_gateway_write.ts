import {
  APP_DATA_TABLES,
  authorizeAppDataOperation,
  validateAppDataWriteRows,
  validateAppDataTeacherWriteRows,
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
  "teachers",
  "attendance",
  "behaviors",
  "school_settings",
  "duty_reports",
]);

const SERVER_MANAGED_TEACHER_PERMISSION_KEYS = [
  "studentAffairs",
  "can_view_competition",
  "competition_participant",
  "competition_team_name",
  "competition_team_classes",
  "student_affairs_role",
  "student_affairs_team_name",
  "supervisor_team_leader_name",
] as const;

function isGeneralAdmin(principal: AppDataPrincipal): boolean {
  return principal.type === "admin" && principal.adminScope === "general";
}

function isDelegatedFullAdmin(principal: AppDataPrincipal): boolean {
  return principal.type === "teacher" &&
    principal.permissions?.admin === true &&
    principal.permissions?.additionalAdmin !== true;
}

function isAdditionalUserManager(principal: AppDataPrincipal): boolean {
  return principal.type === "admin" && principal.adminScope === "additional" &&
    (principal.permissions?.users === true || principal.permissions?.teachers === true);
}

function isDutyManager(principal: AppDataPrincipal): boolean {
  return isGeneralAdmin(principal) || isDelegatedFullAdmin(principal) ||
    principal.permissions?.dutyManagement === true;
}

function validateAdminPinWrite(rows: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(rows) || rows.length !== 1) return null;
  const row = rows[0];
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const value = row as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== "key" && key !== "value") || value.key !== "admin_pin") return null;
  if (!value.value || typeof value.value !== "object" || Array.isArray(value.value)) return null;
  const pin = value.value as Record<string, unknown>;
  if (Object.keys(pin).some((key) => key !== "hash" && key !== "salt") ||
    typeof pin.hash !== "string" || !/^[a-f0-9]{64}$/i.test(pin.hash) ||
    typeof pin.salt !== "string" || !/^[a-f0-9]{32}$/i.test(pin.salt)) return null;
  return [{ key: "admin_pin", value: { hash: pin.hash, salt: pin.salt } }];
}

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

  // Administrator PIN verifiers have a narrow, separate write path.
  if (table === "school_settings" && Array.isArray(body?.rows) &&
      body.rows.some((row: any) => row?.key === "admin_pin")) {
    if (!isGeneralAdmin(principal)) {
      return gatewayWriteReply(403, { error: "تعديل رمز المدير العام متاح لمدير النظام العام فقط." }, deps.headers);
    }
    const pinRows = validateAdminPinWrite(body.rows);
    if (!pinRows) return gatewayWriteReply(400, { error: "سجل رمز المدير غير صالح." }, deps.headers);
    const { error } = await deps.db.from("school_settings").upsert(pinRows, { onConflict: "key" });
    if (error) {
      console.error("App admin PIN gateway write failed", { code: (error as any)?.code || null });
      return gatewayWriteReply(500, { error: "تعذر حفظ إعداد الدخول الآمن حالياً." }, deps.headers);
    }
    return gatewayWriteReply(200, { ok: true, table, saved_count: 1 }, deps.headers);
  }

  const isFullAdmin = isGeneralAdmin(principal) || isDelegatedFullAdmin(principal);
  const isAdditionalManager = isAdditionalUserManager(principal);
  const scope: AppDataScope = isFullAdmin || table === "teachers" || table === "school_settings"
    ? { allowedClasses: [] }
    : await deps.resolveScope(principal);

  if (table === "teachers") {
    if (!isFullAdmin && !isAdditionalManager) {
      return gatewayWriteReply(403, { error: "إدارة حسابات المعلمين متاحة للمخولين بإدارة المستخدمين فقط." }, deps.headers);
    }
    const inputRows = validateAppDataTeacherWriteRows(body?.rows);
    if (!inputRows) return gatewayWriteReply(400, { error: "بيانات حساب المعلم غير صالحة." }, deps.headers);

    const names = inputRows.map((row) => String(row.name));
    const { data: existingRows, error: existingError } = await deps.db.from("teachers")
      .select("name,pin_hash,pin_salt,permissions").in("name", names);
    if (existingError) {
      console.error("App teacher gateway preflight failed", { code: (existingError as any)?.code || null });
      return gatewayWriteReply(500, { error: "تعذر التحقق من صلاحيات الحسابات الحالية." }, deps.headers);
    }
    const existingByName = new Map((existingRows || []).map((row: any) => [String(row.name), row]));
    const rows = inputRows.map((row) => {
      const existing = existingByName.get(String(row.name)) as any;
      const serverPermissions = existing?.permissions && typeof existing.permissions === "object"
        ? existing.permissions : {};
      const nextPermissions = { ...(row.permissions as Record<string, unknown>) };
      for (const key of SERVER_MANAGED_TEACHER_PERMISSION_KEYS) {
        if (Object.prototype.hasOwnProperty.call(serverPermissions, key)) nextPermissions[key] = serverPermissions[key];
        else delete nextPermissions[key];
      }
      // An Additional Admin may manage ordinary user permissions, but cannot
      // create or grant a delegated full administrator or another Additional Admin.
      if (isAdditionalManager) {
        for (const key of ["admin", "additionalAdmin"]) {
          if (Object.prototype.hasOwnProperty.call(serverPermissions, key)) nextPermissions[key] = serverPermissions[key];
          else delete nextPermissions[key];
        }
      }
      const safeCredentialFields: Record<string, unknown> = {};
      if (!Object.prototype.hasOwnProperty.call(row, "pin_hash") &&
          typeof existing?.pin_hash === "string" && /^[a-f0-9]{64}$/i.test(existing.pin_hash)) {
        safeCredentialFields.pin_hash = existing.pin_hash;
      }
      if (!Object.prototype.hasOwnProperty.call(row, "pin_salt") &&
          typeof existing?.pin_salt === "string" && /^[a-f0-9]{32}$/i.test(existing.pin_salt)) {
        safeCredentialFields.pin_salt = existing.pin_salt;
      }
      return { ...row, ...safeCredentialFields, permissions: nextPermissions };
    });
    if (rows.some((row) =>
      typeof row.pin_hash !== "string" || !/^[a-f0-9]{64}$/i.test(row.pin_hash) ||
      typeof row.pin_salt !== "string" || !/^[a-f0-9]{32}$/i.test(row.pin_salt))) {
      return gatewayWriteReply(400, { error: "لا يمكن حفظ حساب دون بيانات PIN صالحة؛ بقيت بيانات الحساب الحالية كما هي." }, deps.headers);
    }
    for (const row of rows) {
      if (!authorizeAppDataOperation(principal, table, "write", row, scope)) {
        return gatewayWriteReply(403, { error: "ليست لديك صلاحية تعديل حساب المعلم المحدد." }, deps.headers);
      }
    }
    const { error } = await deps.db.from(table).upsert(rows, { onConflict: conflictColumn });
    if (error) {
      console.error("App teacher gateway write failed", { code: (error as any)?.code || null });
      return gatewayWriteReply(500, { error: "تعذر حفظ بيانات حسابات المعلمين؛ بقيت التعديلات المحلية محفوظة." }, deps.headers);
    }
    return gatewayWriteReply(200, { ok: true, table, saved_count: rows.length }, deps.headers);
  }

  const rows = validateAppDataWriteRows(table, body?.rows);
  if (!rows) return gatewayWriteReply(400, { error: "بيانات الحفظ غير صالحة أو تحتوي حقولاً غير مسموح بها." }, deps.headers);

  if (table === "duty_reports" && !isDutyManager(principal)) {
    if (principal.type !== "teacher" ||
      !(principal.permissions?.duty === true || principal.permissions?.dutyToday !== false) ||
      rows.some((row) => String(row.reported_by || "") !== principal.name ||
        (row.status !== undefined && row.status !== "pending") ||
        (row.reviewed_by !== undefined && row.reviewed_by !== null) ||
        (row.reviewed_at !== undefined && row.reviewed_at !== null))) {
      return gatewayWriteReply(403, { error: "يمكن للمعلم إرسال بلاغاته غير المعتمدة فقط." }, deps.headers);
    }
    const ids = rows.map((row) => String(row.id || "")).filter(Boolean);
    if (ids.length !== rows.length) return gatewayWriteReply(400, { error: "معرّف بلاغ المناوبة غير صالح." }, deps.headers);
    const { data: existingReports, error: existingReportsError } = await deps.db.from("duty_reports")
      .select("id,reported_by,status").in("id", ids);
    if (existingReportsError) {
      console.error("App duty report gateway preflight failed", { code: (existingReportsError as any)?.code || null });
      return gatewayWriteReply(500, { error: "تعذر التحقق من حالة البلاغات الحالية." }, deps.headers);
    }
    const existingById = new Map((existingReports || []).map((row: any) => [String(row.id), row]));
    for (const row of rows) {
      const existing = existingById.get(String(row.id)) as any;
      if (existing && (String(existing.reported_by || "") !== principal.name ||
          String(existing.status || "") !== "pending")) {
        return gatewayWriteReply(403, { error: "لا يمكن تعديل بلاغ يخص مستخدماً آخر أو بلاغ تمت مراجعته." }, deps.headers);
      }
    }
  }

  for (const row of rows) {
    if (!authorizeAppDataOperation(principal, table, "write", row, scope)) {
      return gatewayWriteReply(403, { error: "ليست لديك صلاحية حفظ هذا النوع من البيانات أو هذا الصف." }, deps.headers);
    }
  }

  const safeRows = table === "duty_reports" && !isDutyManager(principal)
    ? rows.map((row) => ({ ...row, status: "pending", reviewed_by: null, reviewed_at: null }))
    : rows;
  const { error } = await deps.db.from(table).upsert(safeRows, { onConflict: conflictColumn });
  if (error) {
    console.error("App data gateway write failed", { table, code: (error as any)?.code || null });
    return gatewayWriteReply(500, { error: "تعذر حفظ بيانات المدرسة حالياً. بقيت التعديلات المحلية محفوظة للمزامنة." }, deps.headers);
  }

  return gatewayWriteReply(200, { ok: true, table, saved_count: safeRows.length }, deps.headers);
}
