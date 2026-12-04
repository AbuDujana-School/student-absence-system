import {
  APP_DATA_TABLES,
  allowedAppDataFields,
  authorizeAppDataOperation,
  canManageAppDutyReports,
  projectAppDataRow,
  sharedSchoolSettingsKeys,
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

/** HTTP read handler. Identity and class scopes are always reloaded server-side. */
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
  const isDutyManager = canManageAppDutyReports(principal);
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

  const scope: AppDataScope = isGeneralAdmin || table === "teachers" || table === "school_settings" ||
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
    table === "teachers" ? { name: principal.name } : null;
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

  let query: any = deps.db.from(table).select(allowedAppDataFields(table).join(","));
  if (table === "school_settings" && !isGeneralAdmin) {
    // The browser only needs non-credential module settings. The admin PIN row is
    // returned exclusively to the general administrator for the existing offline-login snapshot.
    query = query.in("key", sharedSchoolSettingsKeys());
  } else if (!isGeneralAdmin) {
    if (table === "classes") {
      if (!scope.allowedClasses.length) return gatewayReply(200, { rows: [], next_offset: null }, deps.headers);
      query = query.in("name", scope.allowedClasses);
    } else if (table === "duty_reports") {
      if (!isDutyManager) query = query.eq("reported_by", principal.name);
    } else if (["students", "attendance", "behaviors"].includes(table)) {
      if (!tableClasses.length) return gatewayReply(200, { rows: [], next_offset: null }, deps.headers);
      query = query.in("class_name", tableClasses);
    }
  }
  if (body?.name !== undefined) {
    if (table !== "teachers" || typeof body.name !== "string" || !body.name.trim() || body.name.length > 160) {
      return gatewayReply(400, { error: "مرشح اسم المعلم غير صالح." }, deps.headers);
    }
    const requestedName = body.name.trim();
    const canReadOtherTeacher = isGeneralAdmin ||
      (principal.type === "admin" && principal.adminScope === "additional" &&
        (principal.permissions?.teachers === true || principal.permissions?.users === true));
    if (!canReadOtherTeacher && requestedName !== principal.name) {
      return gatewayReply(403, { error: "لا يمكن قراءة بيانات اعتماد معلم آخر." }, deps.headers);
    }
    query = query.eq("name", requestedName);
  }
  if (requestedClassName !== undefined) {
    query = table === "classes" ? query.eq("name", requestedClassName) : query.eq("class_name", requestedClassName);
  }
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
  const rows = (data || []).map((row: unknown) => projectAppDataRow(table, row, principal)).filter(Boolean);
  return gatewayReply(200, { rows, next_offset: rows.length === limit ? offset + rows.length : null }, deps.headers);
}
