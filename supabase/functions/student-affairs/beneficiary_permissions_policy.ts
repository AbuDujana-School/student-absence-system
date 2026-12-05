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
 * Preserve canonical Student Affairs state when a generic beneficiary editor
 * saves an existing account. Client-submitted values are never authoritative.
 */
export function preserveStudentAffairsOwnedPermissions(
  requested: Record<string, unknown>,
  existing: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...requested };
  for (const key of STUDENT_AFFAIRS_OWNED_PERMISSION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(existing, key)) {
      result[key] = existing[key];
    } else {
      delete result[key];
    }
  }
  return result;
}
