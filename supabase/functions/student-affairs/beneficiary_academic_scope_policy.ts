function permissionRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}
type PermissionField = { present: boolean; value: unknown };
function permissionField(source: Record<string, unknown>, key: string): PermissionField {
  return { present: Object.prototype.hasOwnProperty.call(source, key), value: source[key] };
}
function samePermissionField(left: PermissionField, right: PermissionField): boolean {
  return left.present === right.present && left.value === right.value;
}

/**
 * Only the General System Admin may grant or change academic-performance access.
 * The protected entry and scope exist both on the beneficiary permission object
 * and, for delegated administrators, inside additionalAdminOverrides. Both paths
 * must remain unchanged for non-General-Admin beneficiary management actions.
 */
export function canMutateBeneficiaryAcademicScope(
  actorIsGeneralAdmin: boolean,
  action: "create" | "update",
  currentPermissions: unknown,
  nextPermissions: unknown,
): boolean {
  if (actorIsGeneralAdmin) return true;
  const next = permissionRecord(nextPermissions);
  const nextOverrides = permissionRecord(next.additionalAdminOverrides);
  const nextFields = [
    permissionField(next, "academicPerformance"),
    permissionField(next, "academicPerformanceScope"),
    permissionField(nextOverrides, "academicPerformance"),
    permissionField(nextOverrides, "academicPerformanceScope"),
  ];
  if (action === "create") {
    const [entry, scope, overrideEntry, overrideScope] = nextFields;
    return (!entry.present || entry.value === false)
      && (!scope.present || scope.value === "assigned")
      && (!overrideEntry.present || overrideEntry.value === false)
      && (!overrideScope.present || overrideScope.value === "assigned");
  }

  const current = permissionRecord(currentPermissions);
  const currentOverrides = permissionRecord(current.additionalAdminOverrides);
  const currentFields = [
    permissionField(current, "academicPerformance"),
    permissionField(current, "academicPerformanceScope"),
    permissionField(currentOverrides, "academicPerformance"),
    permissionField(currentOverrides, "academicPerformanceScope"),
  ];
  return currentFields.every((field, index) => samePermissionField(field, nextFields[index]));
}
