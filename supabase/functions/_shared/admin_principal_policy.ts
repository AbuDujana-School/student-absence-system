export function isAdditionalAdminTeacher(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const user = value as Record<string, unknown>;
  const permissions = user.permissions && typeof user.permissions === "object" && !Array.isArray(user.permissions)
    ? user.permissions as Record<string, unknown> : {};
  // Additional-admin identity is independent of the legacy generic admin flag.
  return user.role === "teacher" && permissions.additionalAdmin === true;
}


const ADDITIONAL_ADMIN_PERMISSION_DEFAULTS: Record<string, boolean> = {
  dashboard: true, studstats: true, behaviorstats: true, users: true, students: true, teachers: true,
  duty: false, dutyManagement: true, alerts: true, reports: true, sync: true, security: true, admin: false,
  studentAffairs: true, morningAssemblyLateness: true, academicPerformance: false,
  academicPerformanceFirstTeacher: false, academicPerformanceSchoolwide: false,
  academicPerformanceReportsPrint: false, academicPerformanceGradeToppers: false,
  academicPerformanceGradeToppersPrint: false, academicPerformanceSubjectCertificates: false,
  reserve: false, schoolwideReserveArchive: false, reportSubstitutionDistribution: false,
  reportClassLatenessFollowup: false, reportComprehensiveAbsence: false,
  reportMorningAssemblyLateness: false, reportStudentAffairs: false, adminRecords: false,
};

/** Apply explicit per-account overrides without mixing them with ordinary teacher permissions. */
export function buildAdditionalAdminPermissions(value: unknown): Record<string, boolean> {
  const user = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const permissions = user.permissions && typeof user.permissions === "object" && !Array.isArray(user.permissions)
    ? user.permissions as Record<string, unknown> : {};
  const overrides = permissions.additionalAdminOverrides && typeof permissions.additionalAdminOverrides === "object" && !Array.isArray(permissions.additionalAdminOverrides)
    ? permissions.additionalAdminOverrides as Record<string, unknown> : {};
  const result = { ...ADDITIONAL_ADMIN_PERMISSION_DEFAULTS };
  for (const key of Object.keys(ADDITIONAL_ADMIN_PERMISSION_DEFAULTS)) {
    // The teacher's stored duty flag is a daily assignment, not an admin override.
    if (key === "duty" && typeof permissions.duty === "boolean") result[key] = permissions.duty;
    else if (typeof overrides[key] === "boolean") result[key] = overrides[key] as boolean;
    // Carry forward the old Additional Admin duty override as the new management grant.
    else if (key === "dutyManagement" && typeof overrides.duty === "boolean") result[key] = overrides.duty;
    else if (key === "adminRecords" && typeof permissions.adminRecords === "boolean") result[key] = permissions.adminRecords;
  }
  return result;
}
