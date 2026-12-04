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
export type AppDataScope = {
  /** General class/roster scope: active timetable plus explicit school-affairs grants. */
  allowedClasses: readonly string[];
  /** Separate, explicitly granted attendance scope; never accepted from request JSON. */
  allowedAttendanceClasses?: readonly string[];
  /** Separate, explicitly granted behavior scope; never accepted from request JSON. */
  allowedBehaviorClasses?: readonly string[];
};

const TABLE_FIELDS: Record<AppDataTable, readonly string[]> = {
  classes: ["name"],
  students: ["class_name", "student_name"],
  teachers: ["name", "role", "permissions", "must_change_pin", "pin_hash", "pin_salt"],
  attendance: ["record_key", "date_str", "class_name", "period", "teacher_name", "records", "updated_at"],
  behaviors: ["record_key", "date_str", "class_name", "period", "teacher_name", "records", "updated_at"],
  school_settings: ["key", "value"],
  duty_reports: ["id", "date_str", "day_num", "period", "class_name", "subject", "teacher_name", "reported_by", "status", "reviewed_by", "reviewed_at", "created_at"],
};

const WRITE_FIELDS: Record<AppDataTable, readonly string[]> = {
  classes: ["name"],
  students: ["class_name", "student_name"],
  teachers: ["name", "role", "permissions", "must_change_pin", "pin_hash", "pin_salt"],
  attendance: ["record_key", "date_str", "class_name", "period", "teacher_name", "records", "updated_at"],
  behaviors: ["record_key", "date_str", "class_name", "period", "teacher_name", "records", "updated_at"],
  school_settings: ["key", "value"],
  duty_reports: ["id", "date_str", "day_num", "period", "class_name", "subject", "teacher_name", "reported_by", "status", "reviewed_by", "reviewed_at", "created_at"],
};

const SECRET_KEY = /(pin|hash|salt|token|secret|password|credential|api.?key|private.?key)/i;
const OWN_TEACHER_CREDENTIAL_FIELDS = new Set(["pin_hash", "pin_salt"]);
const SHARED_TEACHER_DIRECTORY_PERMISSION_KEYS = [
  "category",
  "dutyDay",
  "duty",
  "dutyToday",
  "morningAssemblyLateness",
  "morningAssemblyLatenessNonDuty",
] as const;
const PROTECTED_STUDENT_AFFAIRS_PERMISSION_KEYS = [
  "studentAffairs",
  "can_view_competition",
  "competition_participant",
  "competition_team_name",
  "competition_team_classes",
  "student_affairs_role",
  "student_affairs_team_name",
  "supervisor_team_leader_name",
] as const;
const SHARED_SETTINGS_KEYS = [
  "admin_reserve_access",
  "admin_student_affairs_access",
  "competition_term_calendar",
  "competition_visibility_mode",
  "custom_categories",
  "duty_module",
  "duty_schedule",
  "period_timings",
  "timetable",
] as const;
const ALLOWED_TABLES = new Set<string>(APP_DATA_TABLES);
const ALLOWED_SETTING_WRITES = new Set(["admin_pin", "custom_categories", "duty_module"]);
const ALLOWED_DUTY_STATUSES = new Set(["pending", "absence", "late", "swap", "excused", "dismissed"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isSecretField(key: string): boolean {
  return !/^must_?change_?pin$/i.test(key) && !/^mustChangePin$/i.test(key) && SECRET_KEY.test(key);
}

function isGeneralAdmin(principal: AppDataPrincipal): boolean {
  return principal.type === "admin" && principal.adminScope === "general";
}

function isAdditionalAdmin(principal: AppDataPrincipal): boolean {
  return principal.type === "admin" && principal.adminScope === "additional";
}

function isDelegatedFullAdmin(principal: AppDataPrincipal): boolean {
  return principal.type === "teacher" && principal.permissions?.admin === true &&
    principal.permissions?.additionalAdmin !== true;
}

export function isFullAppDataAdmin(principal: AppDataPrincipal): boolean {
  return isGeneralAdmin(principal) || isDelegatedFullAdmin(principal);
}

export function canManageAppTeacherDirectory(principal: AppDataPrincipal): boolean {
  return isFullAppDataAdmin(principal) ||
    (isAdditionalAdmin(principal) &&
      (principal.permissions?.teachers === true || principal.permissions?.users === true));
}

export function canManageAppDutyReports(principal: AppDataPrincipal): boolean {
  return isFullAppDataAdmin(principal) || principal.permissions?.dutyManagement === true;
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

function hasForbiddenNestedSecret(value: unknown, allowAdminPinPair = false): boolean {
  if (Array.isArray(value)) return value.some((item) => hasForbiddenNestedSecret(item, false));
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (allowAdminPinPair) {
    if (keys.some((key) => key !== "hash" && key !== "salt")) return true;
    return !(typeof value.hash === "string" && value.hash.length > 0 &&
      typeof value.salt === "string" && value.salt.length > 0);
  }
  for (const [key, nested] of Object.entries(value)) {
    if (isSecretField(key) || hasForbiddenNestedSecret(nested, false)) return true;
  }
  return false;
}

function projectTeacherPermissions(
  permissionsValue: unknown,
  rowName: string,
  principal: AppDataPrincipal,
): Record<string, unknown> {
  const permissions = isRecord(permissionsValue) ? permissionsValue : {};
  if (canManageAppTeacherDirectory(principal) || rowName === principal.name) {
    return cleanSecrets(permissions) as Record<string, unknown>;
  }
  const safe: Record<string, unknown> = {};
  for (const key of SHARED_TEACHER_DIRECTORY_PERMISSION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(permissions, key)) safe[key] = permissions[key];
  }
  return safe;
}

export function allowedAppDataFields(table: AppDataTable): readonly string[] {
  return TABLE_FIELDS[table];
}

export function allowedAppDataWriteFields(table: AppDataTable): readonly string[] {
  return WRITE_FIELDS[table];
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
  const fullAdmin = isFullAppDataAdmin(principal);
  const additionalAdmin = isAdditionalAdmin(principal);

  // Deletes stay on the existing local tombstone / dedicated transfer workflows.
  if (operation === "delete") return false;

  if (table === "school_settings") {
    if (operation === "read") {
      if (isRecord(row) && row.key === "admin_pin") return isGeneralAdmin(principal);
      return true;
    }
    if (!isRecord(row) || typeof row.key !== "string" || !ALLOWED_SETTING_WRITES.has(row.key)) return false;
    if (row.key === "admin_pin" || row.key === "custom_categories") return isGeneralAdmin(principal);
    return isGeneralAdmin(principal) || principal.permissions?.dutyManagement === true;
  }

  if (table === "teachers") {
    if (operation === "read") return true;
    if (operation !== "write" || !isRecord(row) || typeof row.name !== "string") return false;
    if (fullAdmin || (additionalAdmin &&
      (principal.permissions?.teachers === true || principal.permissions?.users === true))) return true;
    // A non-admin can only update their own profile/PIN. The write handler additionally
    // compares role and permissions with the current database row before allowing it.
    return row.name === principal.name;
  }

  if (fullAdmin) return true;

  const permissions = principal.permissions || {};
  const classes = normalizeClasses(scope?.allowedClasses);
  const attendanceClasses = normalizeClasses(scope?.allowedAttendanceClasses ?? scope?.allowedClasses);
  const behaviorClasses = normalizeClasses(scope?.allowedBehaviorClasses ?? scope?.allowedClasses);
  const className = isRecord(row) ? String(row.class_name || "") : "";

  if (table === "classes" || table === "students") {
    if (operation !== "read" || (additionalAdmin && permissions.students !== true)) return false;
    return classes.size > 0 && (table === "classes"
      ? (row === null || (isRecord(row) && classes.has(String(row.name || ""))))
      : (row === null || classes.has(className)));
  }

  if (table === "attendance" || table === "behaviors") {
    const permissionKey = table === "attendance" ? "attendance" : "behavior";
    // Every authenticated school teacher may record/read both domains schoolwide,
    // irrespective of timetable assignment or legacy per-teacher toggles.
    const enabled = principal.type === "teacher" || permissions[permissionKey] === true;
    const tableClasses = table === "attendance" ? attendanceClasses : behaviorClasses;
    if (!enabled || !isRecord(row) || !tableClasses.has(className)) return false;
    if (operation === "read") return true;
    return operation === "write" && String(row.teacher_name || "") === principal.name;
  }

  if (table === "duty_reports") {
    if (operation === "read") {
      if (!isRecord(row)) return false;
      if (canManageAppDutyReports(principal)) return true;
      return principal.type === "teacher" &&
        (permissions.duty === true || permissions.dutyToday !== false) &&
        String(row.reported_by || "") === principal.name;
    }
    if (!isRecord(row)) return false;
    if (canManageAppDutyReports(principal)) return true;
    return principal.type === "teacher" &&
      String(row.reported_by || "") === principal.name &&
      String(row.status || "") === "pending" &&
      !row.reviewed_by && !row.reviewed_at;
  }

  return false;
}

/** Filter columns and nested secret-like fields before any response reaches a browser. */
export function projectAppDataRow(
  table: AppDataTable,
  row: unknown,
  principal: AppDataPrincipal,
): Record<string, unknown> | null {
  if (!isRecord(row)) return null;
  const allowed = new Set(TABLE_FIELDS[table]);
  const projected: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (!allowed.has(key)) continue;
    if (table === "teachers" && OWN_TEACHER_CREDENTIAL_FIELDS.has(key)) {
      if (row.name === principal.name || isFullAppDataAdmin(principal)) projected[key] = value;
      continue;
    }
    if (table === "teachers" && key === "must_change_pin" &&
        row.name !== principal.name && !canManageAppTeacherDirectory(principal)) continue;
    if (isSecretField(key)) continue;
    if (table === "teachers" && key === "permissions") {
      projected[key] = projectTeacherPermissions(value, String(row.name || ""), principal);
    } else if (table === "school_settings" && key === "value") {
      projected[key] = table === "school_settings" && row.key === "admin_pin"
        ? (isGeneralAdmin(principal) ? value : undefined)
        : cleanSecrets(value);
    } else {
      projected[key] = cleanSecrets(value);
    }
  }
  if (table === "school_settings" && projected.key === "admin_pin" && !isGeneralAdmin(principal)) return null;
  return projected;
}

export function validateAppDataWriteRows(
  table: AppDataTable,
  rows: unknown,
): Record<string, unknown>[] | null {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 500) return null;
  const allowed = new Set(WRITE_FIELDS[table]);
  const output: Record<string, unknown>[] = [];
  for (const value of rows) {
    if (!isRecord(value)) return null;
    const keys = Object.keys(value);
    if (!keys.length || keys.some((key) => !allowed.has(key))) return null;
    for (const [key, nested] of Object.entries(value)) {
      if (table === "teachers" && OWN_TEACHER_CREDENTIAL_FIELDS.has(key)) {
        if (nested !== null && typeof nested !== "string") return null;
        if (typeof nested === "string" && nested.length > 512) return null;
        continue;
      }
      if (key === "value" && table === "school_settings" && value.key === "admin_pin") {
        if (hasForbiddenNestedSecret(nested, true)) return null;
        continue;
      }
      if (isSecretField(key) || hasForbiddenNestedSecret(nested)) return null;
    }
    output.push({ ...value });
  }
  return output;
}

export function isValidDutyReportStatus(value: unknown): value is string {
  return typeof value === "string" && ALLOWED_DUTY_STATUSES.has(value);
}

export function protectedStudentAffairsPermissionKeys(): readonly string[] {
  return PROTECTED_STUDENT_AFFAIRS_PERMISSION_KEYS;
}

export function sharedSchoolSettingsKeys(): readonly string[] {
  return SHARED_SETTINGS_KEYS;
}
