/**
 * Permissions owned by the Student Affairs membership/competition workflows.
 * Ordinary beneficiary create/update requests must never assign these fields.
 */
export const STUDENT_AFFAIRS_OWNED_PERMISSION_KEYS = [
  "studentAffairs",
  "can_view_competition",
  "competition_participant",
  "competition_team_name",
  "competition_team_classes",
  "student_affairs_role",
  "student_affairs_team_name",
  "supervisor_team_leader_name",
] as const;

export function hasStudentAffairsOwnedValue(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return !!value && typeof value === "object" &&
    Object.keys(value as Record<string, unknown>).length > 0;
}

export function hasStudentAffairsOwnedPermissions(
  permissions: Record<string, unknown>,
): boolean {
  return STUDENT_AFFAIRS_OWNED_PERMISSION_KEYS.some((key) =>
    hasStudentAffairsOwnedValue(permissions[key])
  );
}

/**
 * Merge an existing account's permission snapshot with an authorized update.
 *
 * Missing keys are preserved from the canonical server row. This is important
 * when a client is holding a partial/offline directory projection: omission is
 * not an instruction to revoke reserve, duty, timetable, admin-records,
 * reporting, or future permission flags. Explicit false values still apply.
 *
 * Student Affairs membership/competition keys remain exclusively owned by
 * their dedicated workflow and are always restored from the server row.
 */
export function preserveStudentAffairsOwnedPermissions(
  requested: Record<string, unknown>,
  existing: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...existing };

  for (const [key, value] of Object.entries(requested)) {
    if (value !== undefined) result[key] = value;
  }

  const existingOverrides = existing.additionalAdminOverrides;
  const requestedOverrides = requested.additionalAdminOverrides;
  if (existingOverrides && typeof existingOverrides === "object" && !Array.isArray(existingOverrides)) {
    const safeRequestedOverrides = requestedOverrides && typeof requestedOverrides === "object" &&
      !Array.isArray(requestedOverrides)
      ? requestedOverrides as Record<string, unknown>
      : {};
    result.additionalAdminOverrides = {
      ...(existingOverrides as Record<string, unknown>),
      ...safeRequestedOverrides,
    };
  }

  for (const key of STUDENT_AFFAIRS_OWNED_PERMISSION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(existing, key)) {
      result[key] = existing[key];
    } else {
      delete result[key];
    }
  }

  return result;
}
