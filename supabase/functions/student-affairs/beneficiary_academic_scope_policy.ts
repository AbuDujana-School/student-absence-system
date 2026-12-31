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
  const protectedKeys = [
    "academicPerformance","academicPerformanceScope","academicPerformanceExtraScopes",
    "academicPerformanceFirstTeacher","academicPerformanceSchoolwide",
    "academicPerformanceReportsPrint","academicPerformanceGradeToppers",
    "academicPerformanceGradeToppersPrint","academicPerformanceSubjectCertificates",
  ];
  const nextFields = [
    ...protectedKeys.map(key => permissionField(next,key)),
    ...protectedKeys.map(key => permissionField(nextOverrides,key)),
  ];
  if (action === "create") {
    return nextFields.every((field,index) => {
      const key=protectedKeys[index%protectedKeys.length];
      if(key==="academicPerformanceExtraScopes")return emptyExtraScopes(field);
      if(key==="academicPerformanceScope")return !field.present||field.value==="assigned";
      return !field.present||field.value===false;
    });
  }

  const current = permissionRecord(currentPermissions);
  const currentOverrides = permissionRecord(current.additionalAdminOverrides);
  const currentFields = [
    ...protectedKeys.map(key => permissionField(current,key)),
    ...protectedKeys.map(key => permissionField(currentOverrides,key)),
  ];

  // Any beneficiary record may still be edited for unrelated permissions, including when
  // an academic grant is active, provided every academic entry, first-teacher, schoolwide,
  // print, certificate and manual-pair capability remains unchanged at both JSON levels.
  // This mirrors the row-locked database guard and prevents escalation/revocation.
  return currentFields.every((field, index) => samePermissionField(field, nextFields[index]));
}
