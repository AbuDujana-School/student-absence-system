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

export function omanTodayIsoDate(now: Date = new Date()): string {
  return new Date(now.getTime() + OMAN_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

/** Require an explicit boolean confirmation before officially issuing notices. */
export function hasNoticeDeliveryConfirmation(value: unknown): boolean {
  return value === true;
}

/** Treat a unique-index conflict as a previously recorded session action. */
export function isActivitySessionDeduplicationConflict(errorCode: unknown): boolean {
  return errorCode === "23505";
}

/** An official print audit is valid only for a non-empty batch fully confirmed as delivered. */
export function isConfirmedDeliveredNoticeBatch(
  rows: ReadonlyArray<{ delivered?: unknown }>,
): boolean {
  return rows.length > 0 && rows.every((row) => row.delivered === true);
}

/** Validate historic print events against every notice ID in their original batch. */
export function areNoticeIdsConfirmedDelivered(
  noticeIds: unknown,
  deliveredById: ReadonlyMap<string, boolean>,
): boolean {
  if (!Array.isArray(noticeIds) || noticeIds.length === 0) return false;
  return noticeIds.every((id) => deliveredById.get(String(id)) === true);
}
