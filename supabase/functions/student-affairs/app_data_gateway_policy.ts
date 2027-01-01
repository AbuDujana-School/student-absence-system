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
    // PINs and administrative configuration are deliberately excluded from
    // generic synchronization and use a dedicated, session-checked server action.
    if (isRecord(row) && row.key === "admin_pin") return false;
    if (operation === "read") return isRecord(row) &&
      (row.key === "duty_module" || row.key === "custom_categories");
    if (operation === "write") {
      if (!isRecord(row)) return false;
      if (row.key === "duty_module") {
        return isGeneralAdmin || principal.permissions?.dutyManagement === true;
      }
      if (row.key === "custom_categories") {
        return isGeneralAdmin || principal.permissions?.teachers === true;
      }
    }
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
      if (permissions.dutyManagement === true || isFullAdmin) return true;
      // Daily/weekly duty grants permit a teacher to see only the records they submitted.
      return principal.type === "teacher" &&
        (permissions.duty === true || permissions.dutyToday !== false) &&
        String(row.reported_by || "") === principal.name;
    }
    if (operation === "write") {
      if (permissions.dutyManagement === true || isFullAdmin) return true;
      // A reporter may submit only their own pending report. Review/status fields
      // are reserved for duty managers; existing reviewed reports cannot be rewritten.
      return principal.type === "teacher" &&
        (permissions.duty === true || permissions.dutyToday !== false) &&
        String(row.reported_by || "") === principal.name &&
        row.status === "pending" &&
        (row.reviewed_by === undefined || row.reviewed_by === null) &&
        (row.reviewed_at === undefined || row.reviewed_at === null);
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
