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
import { hasAdminRecordsCenterAccess } from "../_shared/report_access_policy.ts";

type SessionIdentity = { principal: { type: string; name: string; adminScope?: "general" | "additional" } } | null;
type GatewayDependencies = {
  db: {
    from(table: string): any;
    rpc?: (name: string, args?: Record<string, unknown>) => any;
  };
  headers: HeadersInit;
  readSession(authorization: string | null): Promise<SessionIdentity>;
  currentPrincipal(type: string, name: string): Promise<AppDataPrincipal | null>;
  resolveScope(principal: AppDataPrincipal): Promise<AppDataScope>;
};

function gatewayReply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}


const APP_SYNC_DELTA_TABLES = new Set<AppDataTable>(["students", "attendance", "behaviors"]);
const APP_SYNC_CURSOR_PATTERN = /^(0|[1-9]\d{0,18})$/;
const APP_SYNC_MAX_BIGINT = 9223372036854775807n;

function isAppSyncCursor(value: unknown): value is string {
  if (typeof value !== "string" || !APP_SYNC_CURSOR_PATTERN.test(value)) return false;
  try { return BigInt(value) <= APP_SYNC_MAX_BIGINT; } catch { return false; }
}

async function readAppDataSyncDelta(
  db: GatewayDependencies["db"],
  table: AppDataTable,
  tableClasses: readonly string[],
  afterId: string,
  throughId: string,
  expectedScopeRevision: string,
  limit: number,
  headers: HeadersInit,
): Promise<Response> {
  if (typeof db.rpc !== "function") {
    throw new Error("Incremental app sync RPC is unavailable");
  }

  // Re-read the scope revision for every page. The principal and allowed classes
  // were also resolved live by this request's handler before entering this helper.
  const scopeResult = await db.rpc("get_app_sync_scope_revision");
  if (scopeResult.error || !isAppSyncCursor(String(scopeResult.data ?? ""))) {
    throw new Error("Unable to verify the current app-data scope revision");
  }
  const currentScopeRevision = String(scopeResult.data);
  if (currentScopeRevision !== expectedScopeRevision) {
    return gatewayReply(409, {
      error: "APP_SYNC_SCOPE_CHANGED",
      scope_revision: currentScopeRevision,
    }, headers);
  }

  if (BigInt(afterId) > BigInt(throughId)) {
    return gatewayReply(409, {
      error: "APP_SYNC_CURSOR_INVALID",
      scope_revision: currentScopeRevision,
    }, headers);
  }

  if (tableClasses.length === 0) {
    // An empty current scope must trigger an authoritative full read so the
    // client clears stale rows rather than merging an empty delta over them.
    return gatewayReply(409, {
      error: "APP_SYNC_SCOPE_CHANGED",
      scope_revision: currentScopeRevision,
    }, headers);
  }
  if (afterId === throughId) {
    return gatewayReply(200, {
      sync_delta: true,
      table,
      rows: [],
      ...(table === "students" ? { removed: [] } : { deleted_record_keys: [] }),
      next_cursor: throughId,
      has_more: false,
      scope_revision: currentScopeRevision,
    }, headers);
  }

  const pageResult = await db.rpc("get_app_sync_change_page", {
    p_table_name: table,
    p_after_id: afterId,
    p_through_id: throughId,
    p_limit: limit,
    p_allowed_classes: [...tableClasses],
  });
  if (pageResult.error || !pageResult.data || typeof pageResult.data !== "object") {
    throw new Error("Unable to read the authorized app-sync change page");
  }

  const page = pageResult.data as {
    next_cursor?: unknown;
    has_more?: unknown;
    changes?: unknown;
    reset_required?: unknown;
    purged_through_id?: unknown;
  };
  if (page.reset_required === true) {
    return gatewayReply(409, {
      error: "APP_SYNC_CURSOR_INVALID",
      purged_through_id: String(page.purged_through_id || "0"),
      scope_revision: currentScopeRevision,
    }, headers);
  }
  if (!isAppSyncCursor(page.next_cursor) || typeof page.has_more !== "boolean" ||
      !Array.isArray(page.changes) || BigInt(String(page.next_cursor)) < BigInt(afterId) ||
      BigInt(String(page.next_cursor)) > BigInt(throughId)) {
    throw new Error("Invalid app-sync change-page response");
  }

  const changes = page.changes as Array<Record<string, unknown>>;
  const firstChangeByRowId = new Map<string, Record<string, unknown>>();
  for (const change of changes) {
    const rowId = String(change?.row_id ?? "");
    if (!/^\d+$/.test(rowId)) continue;
    if (!firstChangeByRowId.has(rowId)) firstChangeByRowId.set(rowId, change);
  }

  const rowIds = [...firstChangeByRowId.keys()];
  let currentRows: Record<string, unknown>[] = [];
  if (rowIds.length) {
    // Read by row identity, then decide what can be returned using the current
    // server-derived class scope. This also catches a move/delete that committed
    // after the manifest cursor was captured but before this page was processed.
    const columns = ["id", ...allowedAppDataFields(table)].join(",");
    const { data, error } = await db.from(table)
      .select(columns)
      .in("id", rowIds)
      .range(0, rowIds.length - 1);
    if (error) throw new Error("Unable to resolve changed app-data rows");
    currentRows = Array.isArray(data) ? data : [];
  }

  // Recheck after fetching current rows. If permissions or the timetable scope
  // changed while this page was being resolved, return no row data and force the
  // client to discard this page and refresh all sensitive tables in the new scope.
  const finalScopeResult = await db.rpc("get_app_sync_scope_revision");
  if (finalScopeResult.error || String(finalScopeResult.data ?? "") !== currentScopeRevision) {
    return gatewayReply(409, {
      error: "APP_SYNC_SCOPE_CHANGED",
      scope_revision: String(finalScopeResult.data ?? ""),
    }, headers);
  }

  const currentById = new Map<string, Record<string, unknown>>();
  for (const row of currentRows) currentById.set(String(row.id), row);

  const allowed = new Set(tableClasses);
  const outputRows: Array<Record<string, unknown>> = [];
  const removedStudents: Array<{ class_name: string; student_name: string }> = [];
  const deletedRecordKeys = new Set<string>();
  const seenRows = new Set<string>();

  for (const [rowId, change] of firstChangeByRowId) {
    const oldClass = String(change.old_class_name || "");
    const current = currentById.get(rowId);
    const currentClass = current ? String(current.class_name || "") : "";
    const currentIsAllowed = !!current && allowed.has(currentClass);

    if (table === "students") {
      const oldName = String(change.old_student_name || "");
      if (oldClass && oldName && allowed.has(oldClass) &&
          (!current || currentClass !== oldClass || String(current.student_name || "") !== oldName)) {
        removedStudents.push({ class_name: oldClass, student_name: oldName });
      }
    } else {
      const oldKey = String(change.old_record_key || "");
      if (oldClass && oldKey && allowed.has(oldClass) &&
          (!current || currentClass !== oldClass || String(current.record_key || "") !== oldKey)) {
        deletedRecordKeys.add(oldKey);
      }
    }

    if (currentIsAllowed && !seenRows.has(rowId)) {
      const projected = projectAppDataRow(table, current);
      if (projected) {
        outputRows.push(projected);
        seenRows.add(rowId);
      }
    }
  }

  return gatewayReply(200, {
    sync_delta: true,
    table,
    rows: outputRows,
    ...(table === "students"
      ? { removed: removedStudents }
      : { deleted_record_keys: [...deletedRecordKeys] }),
    next_cursor: page.next_cursor,
    has_more: page.has_more,
    scope_revision: currentScopeRevision,
  }, headers);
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
  if (body?.sync_delta !== undefined && typeof body.sync_delta !== "boolean") {
    return gatewayReply(400, { error: "طلب المزامنة التفاضلية غير صالح." }, deps.headers);
  }
  const syncDeltaRequested = body?.sync_delta === true;
  if (syncDeltaRequested && (!APP_SYNC_DELTA_TABLES.has(table) ||
      body?.admin_records_center === true || body?.teacher_directory === true ||
      body?.class_name !== undefined || body?.from_date !== undefined || body?.to_date !== undefined)) {
    return gatewayReply(400, { error: "المزامنة التفاضلية متاحة لجداول المدرسة المعتمدة فقط." }, deps.headers);
  }
  if (syncDeltaRequested && (
    !isAppSyncCursor(body?.after_id) ||
    !isAppSyncCursor(body?.through_id) ||
    !isAppSyncCursor(body?.expected_scope_revision) ||
    (body?.limit !== undefined && (!Number.isInteger(body.limit) || body.limit < 1 || body.limit > 500))
  )) {
    return gatewayReply(400, { error: "مؤشر أو حجم صفحة المزامنة التفاضلية غير صالح." }, deps.headers);
  }
  if (body?.teacher_directory !== undefined && typeof body.teacher_directory !== "boolean") {
    return gatewayReply(400, { error: "طلب دليل المعلمين غير صالح." }, deps.headers);
  }
  const teacherDirectoryRequested = body?.teacher_directory === true;
  if (teacherDirectoryRequested && table !== "teachers") {
    return gatewayReply(400, { error: "دليل المعلمين متاح لجدول المعلمين فقط." }, deps.headers);
  }
  const isGeneralAdmin = principal.type === "admin" && principal.adminScope === "general";
  const isAdditionalAdmin = principal.type === "admin" && principal.adminScope === "additional";
  const isDelegatedAdmin = principal.type === "teacher" && principal.permissions?.admin === true &&
    principal.permissions?.additionalAdmin !== true;
  const isFullAdmin = isGeneralAdmin || isDelegatedAdmin;
  const canReadTeacherDirectory = isFullAdmin ||
    (isAdditionalAdmin && (principal.permissions?.teachers === true || principal.permissions?.users === true)) ||
    (principal.type === "custom" && (principal.permissions?.teachers === true || principal.permissions?.users === true));
  if (teacherDirectoryRequested && !canReadTeacherDirectory) {
    return gatewayReply(403, { error: "عرض دليل المعلمين يتطلب صلاحية إدارة المعلمين أو المستخدمين." }, deps.headers);
  }
  const isDutyManager = isGeneralAdmin || principal.permissions?.admin === true ||
    principal.permissions?.dutyManagement === true;
  if (body?.offset !== undefined && (!Number.isInteger(body.offset) || body.offset < 0 || body.offset > 100000)) {
    return gatewayReply(400, { error: "موضع الصفحة غير صالح." }, deps.headers);
  }
  if (body?.limit !== undefined && (!Number.isInteger(body.limit) || body.limit < 1 || body.limit > 500)) {
    return gatewayReply(400, { error: "حجم الصفحة غير صالح." }, deps.headers);
  }
  const adminRecordsCenterRequested = body?.admin_records_center === true;
  const adminRecordsCenterAccess = adminRecordsCenterRequested && (
    isFullAdmin || hasAdminRecordsCenterAccess(principal.type, principal.permissions, isGeneralAdmin)
  );
  if (adminRecordsCenterRequested && (!adminRecordsCenterAccess ||
      !["students", "attendance", "behaviors"].includes(table))) {
    return gatewayReply(403, { error: "لا تملك صلاحية قراءة بيانات مركز السجلات الإدارية." }, deps.headers);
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

  let scope: AppDataScope;
  if (adminRecordsCenterAccess || isGeneralAdmin) {
    // Resolve the schoolwide class directory from the database for both the
    // general administrator and the explicitly authorized records-center view.
    // Never derive this scope from request JSON or an empty client-side scope.
    const { data: classRows, error: classError } = await deps.db.from("classes")
      .select("name").order("name", { ascending: true }).range(0, 999);
    if (classError || !Array.isArray(classRows) || classRows.length >= 1000) {
      throw new Error("Unable to resolve schoolwide class scope");
    }
    const schoolClasses = [...new Set<string>(classRows.map((item: any) =>
      String(item?.name || "").trim()
    ).filter(Boolean))];
    scope = {
      allowedClasses: schoolClasses,
      allowedAttendanceClasses: schoolClasses,
      allowedBehaviorClasses: schoolClasses,
      adminRecordsCenter: adminRecordsCenterAccess,
    };
  } else if (teacherDirectoryRequested) {
    // This trusted flag grants safe directory metadata only; the projection
    // removes PIN hashes, salts, and nested credential fields before returning.
    scope = { allowedClasses: [], teacherDirectory: true };
  } else {
    scope = isGeneralAdmin || table === "teachers" || table === "school_settings" ||
        (table === "duty_reports" && isDutyManager)
      ? { allowedClasses: [] }
      : await deps.resolveScope(principal);
  }
  const tableClasses = table === "attendance" ? (scope.allowedAttendanceClasses || scope.allowedClasses) :
    table === "behaviors" ? (scope.allowedBehaviorClasses || scope.allowedClasses) : scope.allowedClasses;
  if (syncDeltaRequested && tableClasses.length === 0) {
    return await readAppDataSyncDelta(
      deps.db,
      table,
      tableClasses,
      body.after_id,
      body.through_id,
      body.expected_scope_revision,
      body.limit ?? 500,
      deps.headers,
    );
  }
  if (["classes", "students", "attendance", "behaviors"].includes(table) && tableClasses.length === 0) {
    return gatewayReply(200, { rows: [], next_offset: null }, deps.headers);
  }
  const firstClass = tableClasses[0] || "";
  const probe: Record<string, unknown> | null =
    table === "classes" ? { name: firstClass } :
    table === "duty_reports" ? { class_name: firstClass, reported_by: principal.name } :
    table === "students" || table === "attendance" || table === "behaviors"
      ? { class_name: firstClass, teacher_name: principal.name } :
    table === "teachers" && !teacherDirectoryRequested ? { name: principal.name } :
    table === "school_settings" ? { key: "duty_module" } : null;
  if (!authorizeAppDataOperation(principal, table, "read", probe, scope)) {
    return gatewayReply(403, { error: "ليست لديك صلاحية قراءة هذا النوع من البيانات." }, deps.headers);
  }

  if (syncDeltaRequested) {
    return await readAppDataSyncDelta(
      deps.db,
      table,
      tableClasses,
      body.after_id,
      body.through_id,
      body.expected_scope_revision,
      body.limit ?? 500,
      deps.headers,
    );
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
  // Teacher metadata defaults to the signed-in account for every principal,
  // including delegated administrators. A whole directory is returned only
  // when the caller explicitly requests the directory scope and the server
  // has already revalidated that permission above.
  if (table === "teachers" && !teacherDirectoryRequested) {
    query = query.eq("name", principal.name);
  }
  if (!isGeneralAdmin) {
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
  if (requestedClassName !== undefined) {
    query = table === "classes" ? query.eq("name", requestedClassName) : query.eq("class_name", requestedClassName);
  }
  if (table === "school_settings") {
    query = query.in("key", ["duty_module", "custom_categories"]);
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
  const rows = (data || []).map((row: unknown) => projectAppDataRow(table, row)).filter(Boolean);
  return gatewayReply(200, { rows, next_offset: rows.length === limit ? offset + rows.length : null }, deps.headers);
}
