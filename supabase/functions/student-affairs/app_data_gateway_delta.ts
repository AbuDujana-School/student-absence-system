import {
  authorizeAppDataOperation,
  projectAppDataRow,
  type AppDataPrincipal,
  type AppDataScope,
} from "./app_data_gateway_policy.ts";

type DeltaSession = {
  principal: AppDataPrincipal;
} | null;

type DeltaQueryResult = {
  data: any;
  error: unknown;
};

type DeltaDatabase = {
  from(table: string): any;
  rpc(name: string, args: Record<string, unknown>): PromiseLike<DeltaQueryResult>;
};

type DeltaDependencies = {
  db: DeltaDatabase;
  headers: HeadersInit;
  readSession(authorization: string | null): Promise<DeltaSession>;
  resolveScope(principal: AppDataPrincipal): Promise<AppDataScope>;
};

type DeltaTable = "students" | "attendance" | "behaviors";

const EMPTY_ROWS = {
  students: [] as Record<string, unknown>[],
  attendance: [] as Record<string, unknown>[],
  behaviors: [] as Record<string, unknown>[],
};

function deltaReply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function normalizeClassList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter((item): item is string => typeof item === "string")
    .map(item => item.trim())
    .filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "ar"));
}

function isGeneralAdmin(principal: AppDataPrincipal): boolean {
  // Match the existing read gateway and policy exactly; a display name alone
  // must never promote an admin-scoped principal to schoolwide access.
  return principal.type === "admin" && principal.adminScope === "general";
}

function isDelegatedFullAdmin(principal: AppDataPrincipal): boolean {
  return principal.type === "teacher" &&
    principal.permissions?.admin === true &&
    principal.permissions?.additionalAdmin !== true;
}

async function loadCurrentSchoolClasses(db: DeltaDatabase): Promise<string[]> {
  const { data, error } = await db.from("classes")
    .select("name")
    .order("name", { ascending: true })
    .range(0, 999) as DeltaQueryResult;
  if (error) throw new Error("Unable to resolve the current school class directory");
  if (!Array.isArray(data) || data.length >= 1000) {
    throw new Error("The school class directory exceeded its safe synchronization limit");
  }
  return normalizeClassList(data.map((row: any) => row?.name));
}

async function createScopeFingerprint(
  principal: AppDataPrincipal,
  studentClasses: string[],
  attendanceClasses: string[],
  behaviorClasses: string[],
  schoolwide: boolean,
): Promise<string> {
  const stableScope = JSON.stringify({
    principalType: principal.type,
    principalName: principal.name,
    adminScope: principal.adminScope ?? null,
    schoolwide,
    students: studentClasses,
    attendance: attendanceClasses,
    behaviors: behaviorClasses,
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableScope));
  return Array.from(new Uint8Array(digest))
    .map(value => value.toString(16).padStart(2, "0"))
    .join("");
}

type ResolvedDeltaScope = {
  principal: AppDataPrincipal;
  scope: AppDataScope;
  studentClasses: string[];
  attendanceClasses: string[];
  behaviorClasses: string[];
  scopeFingerprint: string;
  schoolwide: boolean;
};

/** Resolve every table scope from the live principal; never accept client class lists. */
async function resolveDeltaScope(
  principal: AppDataPrincipal,
  deps: DeltaDependencies,
): Promise<ResolvedDeltaScope> {
  const generalAdmin = isGeneralAdmin(principal);
  // The full-read gateway derives the general admin scope from the directory
  // itself, not the delegated scope resolver.
  const resolvedScope = generalAdmin ? { allowedClasses: [] } as AppDataScope : await deps.resolveScope(principal);
  const fullAdmin = generalAdmin || isDelegatedFullAdmin(principal);
  const allClasses = generalAdmin ? await loadCurrentSchoolClasses(deps.db) : [];

  // Match the full reader: an empty directory means no data; a nonempty
  // directory permits the general admin to read historical classes as well.
  // Delegated and ordinary principals remain restricted to their class lists.
  const schoolwide = generalAdmin && allClasses.length > 0 &&
    authorizeAppDataOperation(principal, "students", "read", { class_name: allClasses[0] }, resolvedScope);
  const candidateStudentClasses = generalAdmin
    ? allClasses
    : normalizeClassList(resolvedScope.allowedClasses);
  const candidateAttendanceClasses = generalAdmin
    ? allClasses
    : normalizeClassList(resolvedScope.allowedAttendanceClasses ?? resolvedScope.allowedClasses);
  const candidateBehaviorClasses = generalAdmin
    ? allClasses
    : normalizeClassList(resolvedScope.allowedBehaviorClasses ?? resolvedScope.allowedClasses);

  const scope: AppDataScope = {
    ...resolvedScope,
    allowedClasses: candidateStudentClasses,
    allowedAttendanceClasses: candidateAttendanceClasses,
    allowedBehaviorClasses: candidateBehaviorClasses,
  };

  const canReadStudents = fullAdmin || candidateStudentClasses.some(className =>
    authorizeAppDataOperation(principal, "students", "read", { class_name: className }, scope));
  const canReadAttendance = fullAdmin || candidateAttendanceClasses.some(className =>
    authorizeAppDataOperation(principal, "attendance", "read", { class_name: className }, scope));
  const canReadBehaviors = fullAdmin || candidateBehaviorClasses.some(className =>
    authorizeAppDataOperation(principal, "behaviors", "read", { class_name: className }, scope));

  const studentClasses = canReadStudents ? candidateStudentClasses : [];
  const attendanceClasses = canReadAttendance ? candidateAttendanceClasses : [];
  const behaviorClasses = canReadBehaviors ? candidateBehaviorClasses : [];
  const scopeFingerprint = await createScopeFingerprint(
    principal,
    studentClasses,
    attendanceClasses,
    behaviorClasses,
    schoolwide,
  );
  return { principal, scope, studentClasses, attendanceClasses, behaviorClasses, scopeFingerprint, schoolwide };
}

/**
 * Re-read the session and all three data scopes after querying the change feed.
 * A permission revocation or role/scope update during the request returns no
 * school rows; the client must perform an authoritative full reconciliation.
 */
async function verifyDeltaScopeStillCurrent(
  authorization: string | null,
  expected: ResolvedDeltaScope,
  deps: DeltaDependencies,
): Promise<Response | null> {
  const latestSession = await deps.readSession(authorization);
  if (!latestSession) {
    return deltaReply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);
  }
  if (latestSession.principal.type !== expected.principal.type ||
      latestSession.principal.name !== expected.principal.name) {
    return deltaReply(409, { error: "APP_SYNC_SCOPE_CHANGED", retry_full_sync: true }, deps.headers);
  }
  const latestScope = await resolveDeltaScope(latestSession.principal, deps);
  if (latestScope.scopeFingerprint !== expected.scopeFingerprint) {
    return deltaReply(409, {
      error: "APP_SYNC_SCOPE_CHANGED",
      retry_full_sync: true,
      scope_fingerprint: latestScope.scopeFingerprint,
    }, deps.headers);
  }
  return null;
}

function isDeltaTable(value: unknown): value is DeltaTable {
  return value === "students" || value === "attendance" || value === "behaviors";
}

function toSafeChange(
  change: Record<string, unknown>,
  table: DeltaTable,
  allowedClasses: Set<string>,
  schoolwide: boolean,
): Record<string, unknown> | null {
  const operation = change.operation;
  if (operation !== "INSERT" && operation !== "UPDATE" && operation !== "DELETE") return null;

  const oldClass = typeof change.old_class_name === "string" ? change.old_class_name : null;
  const newClass = typeof change.new_class_name === "string" ? change.new_class_name : null;
  const oldVisible = schoolwide ? operation !== "INSERT" : !!oldClass && allowedClasses.has(oldClass);
  const newVisible = schoolwide ? operation !== "DELETE" : !!newClass && allowedClasses.has(newClass);
  if (!oldVisible && !newVisible) return null;

  const safe: Record<string, unknown> = {
    table_name: table,
    operation,
    changed_at: typeof change.changed_at === "string" ? change.changed_at : null,
    old_class_name: oldVisible ? oldClass : null,
    new_class_name: newVisible ? newClass : null,
  };

  if (table === "students") {
    safe.old_student_name = oldVisible && typeof change.old_student_name === "string"
      ? change.old_student_name : null;
    safe.new_student_name = newVisible && typeof change.new_student_name === "string"
      ? change.new_student_name : null;
  } else {
    safe.old_record_key = oldVisible && typeof change.old_record_key === "string"
      ? change.old_record_key : null;
    safe.new_record_key = newVisible && typeof change.new_record_key === "string"
      ? change.new_record_key : null;
  }
  return safe;
}

function readRecordIds(
  changes: Record<string, unknown>[],
  table: DeltaTable,
  classes: string[],
  schoolwide: boolean,
): string[] {
  const allowedClasses = new Set(classes);
  const ids = new Set<string>();
  for (const change of changes) {
    if (change.table_name !== table || change.operation === "DELETE") continue;
    const rawId = change.record_id;
    const id = typeof rawId === "string" && /^\d+$/.test(rawId)
      ? rawId
      : typeof rawId === "number" && Number.isSafeInteger(rawId) && rawId >= 0
        ? String(rawId)
        : "";
    // PostgreSQL BIGINT may exceed JavaScript's exact integer range. Fail closed
    // rather than silently querying a rounded identifier.
    if (!id) throw new Error("The change feed returned an invalid or unsafe row identifier");
    // An explicit move outside the live scope is delivered as an old-side
    // tombstone, not a current row. In-scope updates (including a later
    // return in the same batch) still add the ID; the query also rechecks
    // class_name. Keep validating every non-delete identifier first.
    const newClass = change.new_class_name;
    if (!schoolwide && typeof newClass === "string" && !allowedClasses.has(newClass)) continue;
    ids.add(id);
  }
  return [...ids];
}

async function fetchAuthorizedCurrentRows(
  db: DeltaDatabase,
  table: DeltaTable,
  ids: string[],
  classes: string[],
  principal: AppDataPrincipal,
  scope: AppDataScope,
  schoolwide: boolean,
): Promise<Record<string, unknown>[]> {
  if (!ids.length || (!schoolwide && !classes.length)) return [];

  const columns = table === "students"
    ? "id,class_name,student_name"
    : "id,record_key,date_str,class_name,period,teacher_name,records,updated_at";

  let query = db.from(table).select(columns).in("id", ids);
  if (!schoolwide) query = query.in("class_name", classes);
  const { data, error } = await query as DeltaQueryResult;

  if (error) throw new Error("Unable to read the current authorized rows for the change feed");
  if (!Array.isArray(data)) throw new Error("The current change-feed rows response is invalid");

  const rows: Record<string, unknown>[] = [];
  for (const row of data) {
    if (!authorizeAppDataOperation(principal, table, "read", row, scope)) continue;
    const projected = projectAppDataRow(table, row);
    if (projected) rows.push(projected);
  }
  return rows;
}

/**
 * Authenticated, scope-derived delta reader.
 * Session/principal and class scopes are recalculated on every request.
 * Client-supplied class lists are explicitly rejected.
 */
export async function handleAppDataGatewayDelta(
  req: Request,
  body: any,
  deps: DeltaDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) {
    return deltaReply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return deltaReply(400, { error: "طلب المزامنة التفاضلية غير صالح." }, deps.headers);
  }
  if (["student_classes", "attendance_classes", "behavior_classes", "allowed_classes", "schoolwide", "p_schoolwide"].some(key =>
    Object.prototype.hasOwnProperty.call(body, key))) {
    return deltaReply(400, { error: "نطاق الصفوف يُحدد من الخادم ولا يُقبل من الجهاز." }, deps.headers);
  }

  // Opt-in only: older clients retain the current student-row response.
  if (body.roster_metadata_only !== undefined && typeof body.roster_metadata_only !== "boolean") {
    return deltaReply(400, { error: "خيار مزامنة قائمة الطلاب غير صالح." }, deps.headers);
  }
  const rosterMetadataOnly = body.roster_metadata_only === true;

  const since = body.since == null ? null : body.since;
  // Cursor is a PostgreSQL MVCC snapshot token, kept as text end-to-end.
  // Never parse it into a JavaScript number or timestamp.
  if (since !== null && (typeof since !== "string" ||
      !/^[0-9]{1,20}:[0-9]{1,20}:(?:[0-9]{1,20}(?:,[0-9]{1,20})*)?$/.test(since))) {
    return deltaReply(400, { error: "مؤشر المزامنة غير صالح." }, deps.headers);
  }
  const limit = body.limit === undefined ? 500 : Number(body.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    return deltaReply(400, { error: "حجم دفعة المزامنة خارج الحد الآمن." }, deps.headers);
  }

  const expectedScopeFingerprint = body.expected_scope_fingerprint;
  if (expectedScopeFingerprint !== undefined &&
      (typeof expectedScopeFingerprint !== "string" || !/^[0-9a-f]{64}$/.test(expectedScopeFingerprint))) {
    return deltaReply(400, { error: "بصمة نطاق المزامنة غير صالحة." }, deps.headers);
  }

  try {
    const principal = session.principal;
    const resolved = await resolveDeltaScope(principal, deps);
    const { studentClasses, attendanceClasses, behaviorClasses, scopeFingerprint, scope, schoolwide } = resolved;

    if (expectedScopeFingerprint && expectedScopeFingerprint !== scopeFingerprint) {
      return deltaReply(409, {
        error: "APP_SYNC_SCOPE_CHANGED",
        retry_full_sync: true,
        scope_fingerprint: scopeFingerprint,
      }, deps.headers);
    }

    const { data: feed, error: feedError } = await deps.db.rpc("get_app_sync_change_feed_v2", {
      p_since: since,
      p_student_classes: studentClasses,
      p_attendance_classes: attendanceClasses,
      p_behavior_classes: behaviorClasses,
      p_limit: limit,
      p_schoolwide: schoolwide,
    });
    if (feedError) throw new Error("Unable to read the private school-data change feed");
    if (!feed || typeof feed !== "object" || !Array.isArray(feed.changes) ||
        typeof feed.reset_required !== "boolean" || typeof feed.cursor !== "string") {
      throw new Error("The private school-data change feed response is invalid");
    }

    if (feed.reset_required) {
      const scopeChanged = await verifyDeltaScopeStillCurrent(
        req.headers.get("authorization"), resolved, deps,
      );
      if (scopeChanged) return scopeChanged;
      return deltaReply(200, {
        cursor: feed.cursor,
        reset_required: true,
        reason: feed.reason || "reconciliation_required",
        count: Number(feed.count || 0),
        has_more: feed.has_more === true,
        scope_fingerprint: scopeFingerprint,
        changes: [],
        rows: { ...EMPTY_ROWS },
      }, deps.headers);
    }

    const sourceChanges = feed.changes as Record<string, unknown>[];
    const changes = sourceChanges.flatMap(change => {
      if (!isDeltaTable(change?.table_name)) return [];
      const allowed = change.table_name === "students"
        ? new Set(studentClasses)
        : change.table_name === "attendance"
          ? new Set(attendanceClasses)
          : new Set(behaviorClasses);
      const safe = toSafeChange(change, change.table_name, allowed, schoolwide);
      return safe ? [safe] : [];
    });

    // Validate student identifiers even when current rows are intentionally omitted.
    // The scoped old/new membership metadata is unchanged and triggers the
    // client's authoritative roster reconciliation (including delete intents).
    const studentIds = readRecordIds(sourceChanges, "students", studentClasses, schoolwide);
    const [students, attendance, behaviors] = await Promise.all([
      rosterMetadataOnly ? Promise.resolve([]) : fetchAuthorizedCurrentRows(
        deps.db, "students", studentIds,
        studentClasses, principal, scope, schoolwide,
      ),
      fetchAuthorizedCurrentRows(
        deps.db, "attendance", readRecordIds(sourceChanges, "attendance", attendanceClasses, schoolwide),
        attendanceClasses, principal, scope, schoolwide,
      ),
      fetchAuthorizedCurrentRows(
        deps.db, "behaviors", readRecordIds(sourceChanges, "behaviors", behaviorClasses, schoolwide),
        behaviorClasses, principal, scope, schoolwide,
      ),
    ]);

    const scopeChanged = await verifyDeltaScopeStillCurrent(
      req.headers.get("authorization"), resolved, deps,
    );
    if (scopeChanged) return scopeChanged;

    return deltaReply(200, {
      cursor: feed.cursor,
      reset_required: false,
      count: Number(feed.count || changes.length),
      has_more: feed.has_more === true,
      scope_fingerprint: scopeFingerprint,
      changes,
      rows: { students, attendance, behaviors },
    }, deps.headers);
  } catch (error) {
    console.error("App data delta gateway failed", error instanceof Error ? error.message : "unknown");
    return deltaReply(500, { error: "تعذر تحميل التغييرات التفاضلية بأمان حالياً." }, deps.headers);
  }
}

