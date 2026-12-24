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
  if (left.present !== right.present) return false;
  if (!left.present) return true;
  return JSON.stringify(left.value) === JSON.stringify(right.value);
}
function emptyExtraScopes(field: PermissionField): boolean {
  return !field.present || (Array.isArray(field.value) && field.value.length === 0);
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
    permissionField(next, "academicPerformanceExtraScopes"),
    permissionField(nextOverrides, "academicPerformance"),
    permissionField(nextOverrides, "academicPerformanceScope"),
    permissionField(nextOverrides, "academicPerformanceExtraScopes"),
  ];
  if (action === "create") {
    const [entry, scope, extras, overrideEntry, overrideScope, overrideExtras] = nextFields;
    return (!entry.present || entry.value === false)
      && (!scope.present || scope.value === "assigned")
      && emptyExtraScopes(extras)
      && (!overrideEntry.present || overrideEntry.value === false)
      && (!overrideScope.present || overrideScope.value === "assigned")
      && emptyExtraScopes(overrideExtras);
  }

  const current = permissionRecord(currentPermissions);
  const currentOverrides = permissionRecord(current.additionalAdminOverrides);
  const currentFields = [
    permissionField(current, "academicPerformance"),
    permissionField(current, "academicPerformanceScope"),
    permissionField(current, "academicPerformanceExtraScopes"),
    permissionField(currentOverrides, "academicPerformance"),
    permissionField(currentOverrides, "academicPerformanceScope"),
    permissionField(currentOverrides, "academicPerformanceExtraScopes"),
  ];

  // A delegated administrator cannot edit any beneficiary record carrying an
  // active General-Admin academic entry grant. This fail-closed rule prevents
  // unrelated permission forms from rewriting or removing a school-read grant.
  const hasProtectedGrant = currentFields[0].value === true || currentFields[3].value === true;
  if (hasProtectedGrant) return false;

  // Accounts without an active academic grant may still be edited for unrelated
  // permissions, but the academic entry/scope fields (including nested overrides)
  // must remain byte-for-byte equivalent in value and presence.
  return currentFields.every((field, index) => samePermissionField(field, nextFields[index]));
}
