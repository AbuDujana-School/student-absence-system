import { hasDelegatedFullAdminAccess } from "./app_auth_policy.ts";

/** Convert inclusive Oman-local calendar dates into a half-open UTC timestamp range. */
const OMAN_UTC_OFFSET_MS = 4 * 60 * 60 * 1000;

export function omanActivityDateRange(from: string, to: string): {
  startInclusive: string;
  endExclusive: string;
} {
  const start = new Date(`${from}T00:00:00+04:00`);
  const end = new Date(`${to}T00:00:00+04:00`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
    throw new RangeError("Invalid Oman activity date range");
  }
  end.setUTCDate(end.getUTCDate() + 1);
  return {
    startInclusive: start.toISOString(),
    endExclusive: end.toISOString(),
  };
}


export type ActivityEventCursor = { created_at: string; id: string };

/** Normalize and validate the timestamp and bigint ID before building a keyset filter. */
export function parseActivityEventCursor(value: unknown): ActivityEventCursor | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const rawCreatedAt = typeof input.created_at === "string" ? input.created_at : "";
  const rawId = typeof input.id === "string" || typeof input.id === "number" ? String(input.id) : "";
  if (rawCreatedAt.length < 10 || rawCreatedAt.length > 64 || !/^[0-9]{1,19}$/.test(rawId)) return null;
  const createdAt = new Date(rawCreatedAt);
  if (!Number.isFinite(createdAt.getTime())) return null;
  try {
    const eventId = BigInt(rawId);
    if (eventId <= 0n || eventId > 9223372036854775807n) return null;
    return { created_at: createdAt.toISOString(), id: eventId.toString() };
  } catch {
    return null;
  }
}

export function omanTodayIsoDate(now: Date = new Date()): string {
  return new Date(now.getTime() + OMAN_UTC_OFFSET_MS).toISOString().slice(0, 10);
}


/** Match the admin-dashboard authorization rule for the Student Affairs activity monitor. */
export function canReadStudentAffairsActivity(principal: {
  type?: unknown;
  name?: unknown;
  adminScope?: unknown;
  permissions?: Record<string, unknown> | null;
} | null | undefined): boolean {
  const isGeneralAdmin = principal?.type === "admin" &&
    (principal.adminScope === "general" || principal.name === "مدير النظام العام");
  const isDelegatedFullAdmin = hasDelegatedFullAdminAccess(principal);
  if (isGeneralAdmin || isDelegatedFullAdmin) return true;
  return principal?.permissions?.studstats === true && principal.permissions?.attendance !== false;
}
