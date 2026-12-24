function permissionRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/**
 * Only the General System Admin may grant or change academic-performance access.
 * Delegated administrators may update other beneficiary fields, but the academic
 * entry/scope pair must stay exactly as recorded on the server.
 */
export function canMutateBeneficiaryAcademicScope(
  actorIsGeneralAdmin: boolean,
  action: "create" | "update",
  currentPermissions: unknown,
  nextPermissions: unknown,
): boolean {
  if (actorIsGeneralAdmin) return true;
  const next = permissionRecord(nextPermissions);
  if (action === "create") {
    const entry = next.academicPerformance;
    const scope = next.academicPerformanceScope;
    return (entry === undefined || entry === false)
      && (scope === undefined || scope === "assigned");
  }

  const current = permissionRecord(currentPermissions);
  const currentEntry = Object.prototype.hasOwnProperty.call(current, "academicPerformance")
    ? current.academicPerformance : null;
  const nextEntry = Object.prototype.hasOwnProperty.call(next, "academicPerformance")
    ? next.academicPerformance : null;
  const currentScope = Object.prototype.hasOwnProperty.call(current, "academicPerformanceScope")
    ? current.academicPerformanceScope : null;
  const nextScope = Object.prototype.hasOwnProperty.call(next, "academicPerformanceScope")
    ? next.academicPerformanceScope : null;
  return currentEntry === nextEntry && currentScope === nextScope;
}
