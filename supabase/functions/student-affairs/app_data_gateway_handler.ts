import { createOfflineCredentialRevision } from "./app_offline_credential_policy.ts";
import {
  APP_DATA_TABLES,
  allowedAppDataFields,
  authorizeAppDataOperation,
  projectAppDataRow,
  type AppDataPrincipal,
  type AppDataScope,
  type AppDataTable,
} from "./app_data_gateway_policy.ts";
import { isAppDataGatewayDate } from "./app_data_gateway_validation.ts";

type SessionIdentity = { principal: { type: string; name: string; adminScope?: "general" | "additional" } } | null;
type GatewayDependencies = {
  db: { from(table: string): any };
  headers: HeadersInit;
  readSession(authorization: string | null): Promise<SessionIdentity>;
  currentPrincipal(type: string, name: string): Promise<AppDataPrincipal | null>;
  resolveScope(principal: AppDataPrincipal): Promise<AppDataScope>;
};

function gatewayReply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

/** HTTP read handler with injectable identity/scope/database dependencies for isolated integration tests. */
export async function handleAppDataGatewayRead(
  req: Request,
  body: any,
  deps: GatewayDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) return gatewayReply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);
  const principal = await deps.currentPrincipal(session.principal.type, session.principal.name);
  if (!principal) return gatewayReply(401, { error: "تعذر التحقق من صلاحية الحساب الحالية." }, deps.headers);

  const tableValue = body?.table;
  if (typeof tableValue !== "string" || !(APP_DATA_TABLES as readonly string[]).includes(tableValue)) {
    return gatewayReply(400, { error: "نوع البيانات المطلوب غير مدعوم." }, deps.headers);
  }
  const table = tableValue as AppDataTable;
  const isGeneralAdmin = principal.type === "admin" && principal.adminScope === "general";
  const isAdditionalAdmin = principal.type === "admin" && principal.adminScope === "additional";
  const isFullAdmin = isGeneralAdmin ||
    (principal.type === "teacher" && principal.permissions?.admin === true && principal.permissions?.additionalAdmin !== true);
  const isAdditionalTeacherDirectoryReader = isAdditionalAdmin &&
    (principal.permissions?.teachers === true || principal.permissions?.users === true);
  const isTeacherDirectoryReader = isFullAdmin || isAdditionalTeacherDirectoryReader;
  const isDutyManager = isFullAdmin || principal.permissions?.dutyManagement === true;
  if (body?.offset !== undefined && (!Number.isInteger(body.offset) || body.offset < 0 || body.offset > 100000)) {
    return gatewayReply(400, { error: "موضع الصفحة غير صالح." }, deps.headers);
  }
  if (body?.limit !== undefined && (!Number.isInteger(body.limit) || body.limit < 1 || body.limit > 500)) {
    return gatewayReply(400, { error: "حجم الصفحة غير صالح." }, deps.headers);
  }
  const offset = body?.offset ?? 0;
  const limit = body?.limit ?? 200;
  const fromDate = body?.from_date;
  const toDate = body?.to_date;
  if ((fromDate !== undefined && !isAppDataGatewayDate(fromDate)) ||
      (toDate !== undefined && !isAppDataGatewayDate(toDate)) ||
      ((fromDate !== undefined || toDate !== undefined) && table !== "attendance" && table !== "behaviors") ||
      (fromDate && toDate && fromDate > toDate)) {
    return gatewayReply(400, { error: "نطاق التاريخ غير صالح." }, deps.headers);
  }

  const scope: AppDataScope = isFullAdmin || table === "teachers" || table === "school_settings" ||
      (table === "duty_reports" && isDutyManager)
    ? { allowedClasses: [] }
    : await deps.resolveScope(principal);
  const tableClasses = table === "attendance" ? (scope.allowedAttendanceClasses || scope.allowedClasses) :
    table === "behaviors" ? (scope.allowedBehaviorClasses || scope.allowedClasses) : scope.allowedClasses;
  const firstClass = tableClasses[0] || "";
  const probe: Record<string, unknown> | null =
    table === "classes" ? { name: firstClass } :
    table === "duty_reports" ? { class_name: firstClass, reported_by: principal.name } :
    table === "students" || table === "attendance" || table === "behaviors"
      ? { class_name: firstClass, teacher_name: principal.name } :
    table === "teachers" ? { name: principal.name } :
    table === "school_settings" ? { key: "custom_categories" } : null;
  if (!authorizeAppDataOperation(principal, table, "read", probe, scope)) {
    return gatewayReply(403, { error: "ليست لديك صلاحية قراءة هذا النوع من البيانات." }, deps.headers);
  }

  let requestedClassName: string | undefined;
  if (body?.class_name !== undefined) {
    if (typeof body.class_name !== "string" ||
        !["classes", "students", "attendance", "behaviors", "duty_reports"].includes(table)) {
      return gatewayReply(400, { error: "مرشح الصف غير صالح لهذا النوع من البيانات." }, deps.headers);
    }
    requestedClassName = body.class_name.trim();
    if (!requestedClassName || requestedClassName.length > 120 ||
      (!isGeneralAdmin && table !== "duty_reports" && !tableClasses.includes(requestedClassName))) {
      return gatewayReply(403, { error: "الصف المطلوب خارج نطاق صلاحيات الحساب." }, deps.headers);
    }
  }

  // PIN hashes/salts are selected only inside the service-role function to
  // derive a non-reversible credential revision; they are never projected.
  const selectFields = table === "teachers"
    ? [...allowedAppDataFields(table), "pin_hash", "pin_salt"]
    : [...allowedAppDataFields(table)];
  let query: any = deps.db.from(table).select(selectFields.join(","));
  if (!isGeneralAdmin) {
    if (table === "teachers" && !isTeacherDirectoryReader) {
      // Ordinary teachers/custom users and non-directory Additional Admins may
      // read exactly their own profile. Enforce this in SQL before pagination.
      query = query.eq("name", principal.name);
    } else if (table === "school_settings") {
      query = query.in("key", ["duty_module", "custom_categories"]);
    } else if (table === "classes") {
      if (!scope.allowedClasses.length) return gatewayReply(200, { rows: [], next_offset: null }, deps.headers);
      query = query.in("name", scope.allowedClasses);
    } else if (table === "duty_reports") {
      if (!isDutyManager) query = query.eq("reported_by", principal.name);
    } else if (["students", "attendance", "behaviors"].includes(table)) {
      if (!tableClasses.length) return gatewayReply(200, { rows: [], next_offset: null }, deps.headers);
      query = query.in("class_name", tableClasses);
    }
  }
  if (requestedClassName !== undefined) {
    query = table === "classes" ? query.eq("name", requestedClassName) : query.eq("class_name", requestedClassName);
  }
  if (table === "school_settings" && isGeneralAdmin) query = query.neq("key", "admin_pin");
  if (table === "attendance" || table === "behaviors") {
    if (fromDate) query = query.gte("date_str", fromDate);
    if (toDate) query = query.lte("date_str", toDate);
    query = query.order("record_key", { ascending: true });
  } else if (table === "classes") query = query.order("name", { ascending: true });
  else if (table === "students") query = query.order("class_name", { ascending: true }).order("student_name", { ascending: true });
  else if (table === "teachers") query = query.order("name", { ascending: true });
  else if (table === "duty_reports") query = query.order("created_at", { ascending: true }).order("id", { ascending: true });
  else query = query.order("key", { ascending: true });

  const { data, error } = await query.range(offset, offset + limit - 1);
  if (error) throw new Error("App data gateway read failed");
  const rows: Record<string, unknown>[] = [];
  for (const raw of data || []) {
    const projected = projectAppDataRow(table, raw);
    if (!projected) continue;
    if (table === "teachers") {
      const rawRow = raw as Record<string, unknown>;
      const revision = await createOfflineCredentialRevision({
        role: rawRow.role,
        hash: rawRow.pin_hash,
        salt: rawRow.pin_salt,
        permissions: rawRow.permissions,
        mustChangePin: rawRow.must_change_pin,
      });
      if (revision) projected.credential_revision = revision;
      if (!isTeacherDirectoryReader && String(projected.name || "") !== principal.name) {
        rows.push({ name: projected.name, role: projected.role });
        continue;
      }
    }
    rows.push(projected);
  }
  let rawNextOffset = (data || []).length === limit ? offset + (data || []).length : null;
  // The admin PIN's digest is safe to compare locally and lets devices discard a
  // stale offline verifier after a PIN change without receiving the verifier itself.
  if (table === "school_settings" && offset === 0) {
    const { data: adminSetting, error: adminSettingError } = await deps.db.from("school_settings")
      .select("value").eq("key", "admin_pin").maybeSingle();
    if (adminSettingError) throw new Error("App data gateway admin revision lookup failed");
    const value = adminSetting?.value as Record<string, unknown> | null;
    const revision = value && typeof value === "object"
      ? await createOfflineCredentialRevision({ role: "admin", hash: value.hash, salt: value.salt })
      : null;
    if (revision) rows.push({ key: "admin_pin_revision", value: revision });
  }
  return gatewayReply(200, { rows, next_offset: rawNextOffset }, deps.headers);
}
