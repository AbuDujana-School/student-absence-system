export type DutyReportPrincipal = {
  type: string;
  name: string;
  permissions?: Record<string, unknown>;
};

export const DUTY_REPORT_STATUSES = new Set([
  "pending", "absence", "late", "swap", "excused", "dismissed",
]);

const IMMUTABLE_FIELDS = [
  "date_str", "day_num", "period", "class_name", "subject",
  "teacher_name", "reported_by", "created_at",
] as const;

function normalize(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

export function canSubmitDutyReports(principal: DutyReportPrincipal): boolean {
  return principal.type === "teacher" &&
    (principal.permissions?.duty === true || principal.permissions?.dutyToday !== false);
}

export function canReviewDutyReports(
  principal: DutyReportPrincipal,
  hasFullAdministrativeAccess: boolean,
): boolean {
  return hasFullAdministrativeAccess === true || principal.permissions?.dutyManagement === true;
}

export function isValidDutyReportDraft(row: Record<string, unknown>): boolean {
  const date = String(row.date_str || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    return false;
  }
  const period = row.period;
  return typeof row.id === "string" && row.id.trim().length > 0 && row.id.length <= 200 &&
    Number.isInteger(Number(row.day_num)) && Number(row.day_num) >= 0 && Number(row.day_num) <= 6 &&
    (typeof period === "string" || typeof period === "number") &&
    normalize(period).trim().length > 0 &&
    typeof row.class_name === "string" && row.class_name.trim().length > 0 && row.class_name.length <= 120 &&
    DUTY_REPORT_STATUSES.has(String(row.status || ""));
}

export function isPendingSubmissionBy(
  row: Record<string, unknown>,
  principal: DutyReportPrincipal,
): boolean {
  return canSubmitDutyReports(principal) &&
    String(row.reported_by || "") === principal.name &&
    row.status === "pending" &&
    !row.reviewed_by && !row.reviewed_at;
}

export function hasSameDutyReportSource(
  incoming: Record<string, unknown>,
  existing: Record<string, unknown>,
): boolean {
  return IMMUTABLE_FIELDS.every((key) => normalize(incoming[key]) === normalize(existing[key]));
}

export function isIdempotentPendingRetry(
  incoming: Record<string, unknown>,
  existing: Record<string, unknown>,
  principal: DutyReportPrincipal,
): boolean {
  return hasSameDutyReportSource(incoming, existing) &&
    canSubmitDutyReports(principal) &&
    existing.reported_by === principal.name &&
    existing.status === "pending" &&
    incoming.status === "pending" &&
    !incoming.reviewed_by && !incoming.reviewed_at &&
    !existing.reviewed_by && !existing.reviewed_at;
}

export function hasValidDutyReportReview(
  incoming: Record<string, unknown>,
  principal: DutyReportPrincipal,
): boolean {
  return String(incoming.reviewed_by || "") === principal.name &&
    typeof incoming.reviewed_at === "string" &&
    Number.isFinite(Date.parse(incoming.reviewed_at));
}
