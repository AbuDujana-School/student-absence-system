export interface SubstitutionDistributorDirectoryEntry {
  name?: unknown;
  departmentName?: unknown;
  department?: unknown;
  departmentId?: unknown;
}

/**
 * Resolves the department of the account that created a saved substitution.
 * Returns an empty string when the creator or their department is unavailable.
 * The caller provides the display fallback, keeping this field distinct from
 * the absent teacher's department and the lesson subject.
 */
export function resolveSubstitutionDistributorDepartmentName(
  creatorName: unknown,
  directory: readonly SubstitutionDistributorDirectoryEntry[],
): string {
  const normalizedCreator = String(creatorName ?? "").trim();
  if (!normalizedCreator) return "";
  const creator = directory.find((entry) => String(entry?.name ?? "").trim() === normalizedCreator);
  return String(creator?.departmentName ?? "").trim()
    || String(creator?.department ?? "").trim()
    || String(creator?.departmentId ?? "").trim();
}
