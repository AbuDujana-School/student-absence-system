export const APP_DATA_TABLES = [
  "classes",
  "students",
  "teachers",
  "attendance",
  "behaviors",
  "school_settings",
  "duty_reports",
] as const;

export type AppDataTable = typeof APP_DATA_TABLES[number];
export type AppDataOperation = "read" | "write" | "delete";
export type AppDataPrincipal = {
  type: "admin" | "teacher" | "custom";
  name: string;
  permissions?: Record<string, unknown>;
  adminScope?: "general" | "additional";
};

export type OfflineCredentialReadScope = "school" | "self" | null;

/** Only the General System Administrator may refresh the shared-device school credential cache. */
export function offlineCredentialReadScope(principal: AppDataPrincipal | null): OfflineCredentialReadScope {
  if (!principal || !principal.name?.trim()) return null;
  if (principal.type === "admin") {
    if (principal.adminScope === "general" && principal.name === "مدير النظام العام") return "school";
    if (principal.adminScope === "additional") return "self";
    return null;
  }
  return principal.type === "teacher" || principal.type === "custom" ? "self" : null;
}
export type AppDataScope = {
  /** General class/roster scope: active timetable plus explicit school-affairs grants. */
  allowedClasses: readonly string[];
  /** Separate, explicitly granted attendance scope; never accepted from request JSON. */
  allowedAttendanceClasses?: readonly string[];
  /** Separate, explicitly granted behavior scope; never accepted from request JSON. */
  allowedBehaviorClasses?: readonly string[];
  /** Trusted server-derived scope for reads explicitly requested by an authorized admin-records-center session. */
  adminRecordsCenter?: boolean;
  /** Trusted server-derived flag for a principal explicitly authorized to view safe staff-directory metadata. */
  teacherDirectory?: boolean;
  /** Server-derived duty weekdays for the signed-in teacher, never accepted from request JSON. */
  dutyReportDays?: readonly string[];
  /** Current Oman calendar date, derived by the Edge Function for new duty submissions. */
  dutyReportDate?: string;
  /** Trusted server marker set only after confirming that all reviewed duty-report IDs exist. */
  dutyReportManagerUpdate?: boolean;
};

const TABLE_FIELDS: Record<AppDataTable, readonly string[]> = {
  classes: ["name"],
  students: ["class_name", "student_name"],
  teachers: ["name", "role", "permissions", "must_change_pin"],
  attendance: ["record_key", "date_str", "class_name", "period", "teacher_name", "records", "updated_at"],
  behaviors: ["record_key", "date_str", "class_name", "period", "teacher_name", "records", "updated_at"],
  school_settings: ["key", "value"],
  duty_reports: ["id", "date_str", "day_num", "period", "class_name", "subject", "teacher_name", "reported_by", "status", "reviewed_by", "reviewed_at", "created_at"],
};

const SECRET_KEY = /(pin|hash|salt|token|secret|password|credential|api.?key|private.?key)/i;
function isSecretField(key: string): boolean {
  return !/^must_?change_?pin$/i.test(key) && !/^mustChangePin$/i.test(key) && SECRET_KEY.test(key);
}
const ALLOWED_TABLES = new Set<string>(APP_DATA_TABLES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function cleanSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanSecrets);
  if (!isRecord(value)) return value;
  const output: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    if (!isSecretField(key)) output[key] = cleanSecrets(nested);
  }
  return output;
}

function normalizeClasses(values?: readonly string[]): Set<string> {
  return new Set((values || []).map((value) => String(value).trim()).filter(Boolean));
}

export function allowedAppDataFields(table: AppDataTable): readonly string[] {
  return TABLE_FIELDS[table];
}

export function authorizeAppDataOperation(
  principal: AppDataPrincipal | null,
  tableValue: unknown,
  operation: AppDataOperation,
  row: unknown = null,
  scope?: AppDataScope,
): boolean {
  if (!principal || !principal.name?.trim() ||
    (principal.type !== "admin" && principal.type !== "teacher" && principal.type !== "custom") ||
    (operation !== "read" && operation !== "write" && operation !== "delete") ||
    !ALLOWED_TABLES.has(String(tableValue))) return false;
  const table = tableValue as AppDataTable;
  const isGeneralAdmin = principal.type === "admin" && principal.adminScope === "general";
  const isDelegatedAdmin = principal.type === "teacher" && principal.permissions?.admin === true &&
    principal.permissions?.additionalAdmin !== true;
  const isFullAdmin = isGeneralAdmin || isDelegatedAdmin;
  const isAdditionalAdmin = principal.type === "admin" && principal.adminScope === "additional";

  // Deletes are deliberately held back for the existing tombstone/transfer workflows.
  if (operation === "delete") return false;

  if (table === "school_settings") {
    // Generic synchronization exposes only the two non-credential settings
    // required by the offline app. PINs and administrative configuration use
    // dedicated server actions with their own authorization checks.
    if (isRecord(row) && row.key === "admin_pin") return false;
    if (operation === "read") return isRecord(row) &&
      (row.key === "duty_module" || row.key === "custom_categories");
    if (operation === "write" && isRecord(row)) {
      if (row.key === "duty_module") {
        return isFullAdmin || principal.permissions?.dutyManagement === true;
      }
      if (row.key === "custom_categories") {
        return isFullAdmin || principal.permissions?.teachers === true || principal.permissions?.users === true;
      }
    }
    return false;
    return false;
  }

  // Even full/delegated administrators get only their own teacher row by
  // default. A schoolwide directory is a separate operation granted only by
  // the trusted server-derived teacherDirectory scope from the HTTP handler.
  if (table === "teachers") {
    // Preserve the existing schoolwide write path for the General and delegated
    // full administrators. Reads stay self-only unless the HTTP handler grants
    // the explicit, server-derived directory scope.
    if (operation === "write") return isFullAdmin;
    if (operation !== "read") return false;
    return scope?.teacherDirectory === true ||
      (isRecord(row) && String(row.name || "") === principal.name);
  }

  if (isFullAdmin) return true;

  const permissions = principal.permissions || {};
  const classes = normalizeClasses(scope?.allowedClasses);
  const attendanceClasses = normalizeClasses(scope?.allowedAttendanceClasses ?? scope?.allowedClasses);
  const behaviorClasses = normalizeClasses(scope?.allowedBehaviorClasses ?? scope?.allowedClasses);
  const className = isRecord(row) ? String(row.class_name || "") : "";

  if (table === "classes" || table === "students") {
    if (operation !== "read" || (isAdditionalAdmin && permissions.students !== true && !(table === "students" && scope?.adminRecordsCenter === true))) return false;
    return classes.size > 0 && (table === "classes"
      ? (row === null || (isRecord(row) && classes.has(String(row.name || ""))))
      : (row === null || classes.has(className)));
  }

  if (table === "attendance" || table === "behaviors") {
    const permissionKey = table === "attendance" ? "attendance" : "behavior";
    const tableClasses = table === "attendance" ? attendanceClasses : behaviorClasses;
    // The admin-records-center marker is created only by the HTTP handler after
    // verifying the current principal's grant. It expands reads only, never writes.
    if (operation === "read" && scope?.adminRecordsCenter === true) {
      return isRecord(row) && tableClasses.has(className);
    }
    // Every authenticated school teacher may record/read both domains schoolwide.
    // Custom accounts and Additional Admin principals remain subject to explicit grants.
    const enabled = principal.type === "teacher" || permissions[permissionKey] === true;
    if (!enabled || !isRecord(row) || !tableClasses.has(className)) return false;
    if (operation === "read") return true;
    return operation === "write" && String(row.teacher_name || "") === principal.name;
  }

  if (table === "duty_reports") {
    if (!isRecord(row)) return false;
    if (operation === "read") {
      if (isFullAdmin || permissions.dutyManagement === true) return true;
      // Daily/weekly duty grants permit a teacher to see only the records they submitted.
      return principal.type === "teacher" &&
        (permissions.duty === true || permissions.dutyToday !== false) &&
        String(row.reported_by || "") === principal.name;
    }
    if (operation === "write") {
      // Administrative reviewers may update the duty ledger. Deletion is
      // deliberately excluded; legacy delete intents remain review-only.
      if (isFullAdmin || (permissions.dutyManagement === true && scope?.dutyReportManagerUpdate === true)) return true;
      // A teacher may add only their own pending report, and only on a
      // server-derived assigned duty weekday. They cannot alter review fields.
      return principal.type === "teacher" &&
        String(row.reported_by || "") === principal.name &&
        String(row.status || "") === "pending" &&
        !row.reviewed_by && !row.reviewed_at &&
        String(row.date_str || "") === String(scope?.dutyReportDate || "") &&
        (scope?.dutyReportDays || []).includes(String(row.day_num || ""));
    }
    return false;
  }

  return false;
}

/** Filter both columns and nested secret-like fields before any response reaches a browser. */
export function projectAppDataRow(table: AppDataTable, row: unknown): Record<string, unknown> | null {
  if (!isRecord(row)) return null;
  const allowed = new Set(TABLE_FIELDS[table]);
  const projected: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (allowed.has(key) && !isSecretField(key)) projected[key] = cleanSecrets(value);
  }
  if (table === "school_settings" && projected.key === "admin_pin") return null;
  return projected;
}

/** Validate teacher profile batches without ever exposing credential fields in read projections. */
export function validateTeacherWriteRows(rows: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) return null;
  const allowed = new Set(["name", "role", "permissions", "pin_hash", "pin_salt", "must_change_pin"]);
  const seen = new Set<string>();
  const hasUnsafePermissionKey = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(hasUnsafePermissionKey);
    if (!isRecord(value)) return false;
    return Object.entries(value).some(([key, nested]) =>
      (!/^must_?change_?pin$/i.test(key) && !/^mustChangePin$/i.test(key) && SECRET_KEY.test(key)) ||
      hasUnsafePermissionKey(nested)
    );
  };
  const output: Record<string, unknown>[] = [];
  for (const value of rows) {
    if (!isRecord(value)) return null;
    const keys = Object.keys(value);
    if (!keys.length || keys.some((key) => !allowed.has(key))) return null;
    const name = typeof value.name === "string" ? value.name.trim() : "";
    if (!name || name.length > 200 || !["teacher", "custom"].includes(String(value.role || ""))) return null;
    if (seen.has(name)) return null;
    seen.add(name);
    if (!isRecord(value.permissions) || hasUnsafePermissionKey(value.permissions)) return null;
    const hasHash = typeof value.pin_hash === "string" && value.pin_hash !== "";
    const hasSalt = typeof value.pin_salt === "string" && value.pin_salt !== "";
    // A profile upsert must never turn an omitted credential field into NULL.
    // Existing accounts are migrated before sync; reject incomplete credentials.
    if (!hasHash || !hasSalt ||
        !/^[a-f0-9]{64,128}$/i.test(value.pin_hash as string) ||
        !/^[a-f0-9]{16,128}$/i.test(value.pin_salt as string)) return null;
    if (value.must_change_pin !== undefined && typeof value.must_change_pin !== "boolean") return null;
    output.push({
      ...value,
      name,
      role: String(value.role),
      permissions: { ...value.permissions as Record<string, unknown> },
    });
  }
  return output;
}

/** Validate duty-report upserts before checking the authenticated reporter/reviewer. */
export function validateDutyReportWriteRows(rows: unknown): Record<string, unknown>[] | null {
  const validated = validateAppDataWriteRows("duty_reports", rows);
  if (!validated) return null;
  const seen = new Set<string>();
  const validStatuses = new Set(["pending", "absence", "late", "swap", "excused", "dismissed"]);
  const validDate = (value: unknown): boolean => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + "T12:00:00Z");
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  const weekdayForDate = (date: string): string => {
    const days = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
    return days[new Date(date + "T12:00:00Z").getUTCDay()];
  };
  for (const row of validated) {
    const id = String(row.id || "").trim();
    const date = row.date_str;
    const day = String(row.day_num || "").trim();
    const period = Number(row.period);
    const className = String(row.class_name || "").trim();
    const reporter = String(row.reported_by || "").trim();
    if (!id || id.length > 100 || seen.has(id) || !validDate(date) ||
        !day || day !== weekdayForDate(String(date)) ||
        !Number.isInteger(period) || period < 1 || period > 8 ||
        !className || className.length > 120 || !reporter || reporter.length > 200 ||
        !validStatuses.has(String(row.status || ""))) return null;
    if (row.reviewed_by !== undefined && row.reviewed_by !== null &&
        (typeof row.reviewed_by !== "string" || row.reviewed_by.length > 200)) return null;
    if (row.reviewed_at !== undefined && row.reviewed_at !== null &&
        (typeof row.reviewed_at !== "string" || !Number.isFinite(Date.parse(row.reviewed_at)))) return null;
    if (row.created_at !== undefined && row.created_at !== null &&
        (typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at)))) return null;
    seen.add(id);
  }
  return validated;
}

export function validateAppDataWriteRows(
  table: AppDataTable,
  rows: unknown,
): Record<string, unknown>[] | null {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) return null;
  const allowed = new Set(TABLE_FIELDS[table]);
  const output: Record<string, unknown>[] = [];
  for (const value of rows) {
    if (!isRecord(value)) return null;
    const keys = Object.keys(value);
    if (!keys.length || keys.some((key) => !allowed.has(key) || isSecretField(key))) return null;
    const projected = projectAppDataRow(table, value);
    if (!projected) return null;
    output.push(projected);
  }
  return output;
}
