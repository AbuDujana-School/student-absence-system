export type AbsenceReportPrincipal = {
  type?: unknown;
  name?: unknown;
  adminScope?: unknown;
  permissions?: Record<string, unknown> | null;
};

export const MAX_ABSENCE_REPORT_DAYS = 370;
export const MAX_ABSENCE_REPORT_ROWS = 100_000;
export const MAX_ABSENCE_REPORT_PAGE_SIZE = 500;

export function hasComprehensiveAbsenceReportAccess(
  principal: AbsenceReportPrincipal | null | undefined,
): boolean {
  if (!principal || typeof principal.name !== "string" || !principal.name.trim()) return false;
  const permissions = principal.permissions && typeof principal.permissions === "object"
    ? principal.permissions : {};
  const generalAdmin = principal.type === "admin" &&
    (principal.adminScope === "general" || principal.name === "مدير النظام العام");
  const delegatedFullAdmin = principal.type === "teacher" &&
    permissions.admin === true && permissions.additionalAdmin !== true;
  if (generalAdmin || delegatedFullAdmin) return true;
  // Preserve the legacy UI contract for this report only: an account with the
  // broad reports flag and no granular report flags may still open the
  // comprehensive absence report. As soon as any granular key exists, the
  // explicit reportComprehensiveAbsence value is authoritative.
  const hasExplicitReportFlags = [
    "reportMorningAssemblyLateness",
    "reportStudentAffairs",
    "reportComprehensiveAbsence",
    "reportClassLatenessFollowup",
    "reportSubstitutionDistribution",
    "reportDutyTeacherLateness",
  ].some((key) => Object.prototype.hasOwnProperty.call(permissions, key));
  if (hasExplicitReportFlags) return permissions.reportComprehensiveAbsence === true;
  return permissions.reports === true;
}

export function isValidAbsenceReportRange(fromValue: unknown, toValue: unknown): boolean {
  const valid = (value: unknown): value is string => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + "T00:00:00Z");
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  if (!valid(fromValue) || !valid(toValue)) return false;
  const from = fromValue as string;
  const to = toValue as string;
  if (from > to) return false;
  const days = (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000 + 1;
  return days >= 1 && days <= MAX_ABSENCE_REPORT_DAYS;
}

export function normalizeAbsenceReportPagination(offsetValue: unknown, limitValue: unknown): {
  offset: number;
  limit: number;
} | null {
  const offset = offsetValue === undefined ? 0 : offsetValue;
  const limit = limitValue === undefined ? MAX_ABSENCE_REPORT_PAGE_SIZE : limitValue;
  if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > MAX_ABSENCE_REPORT_ROWS) return null;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_ABSENCE_REPORT_PAGE_SIZE) return null;
  return { offset, limit };
}
