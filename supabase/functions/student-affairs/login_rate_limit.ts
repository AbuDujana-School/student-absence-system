/**
 * Use only platform/proxy IP headers. Never trust the caller-supplied
 * X-Forwarded-For chain as a rate-limit identity.
 */
export function getLoginRateLimitIdentity(headers: Headers): string {
  // Cloudflare sets this at the trusted edge; do not fall back to request headers
  // that the caller can forge when connecting through a non-proxy path.
  return headers.get("cf-connecting-ip")?.trim() || "unknown";
}

type LoginAttemptDatabase = {
  from(table: string): any;
};

const TABLE = "student_affairs_login_attempts";
const WINDOW_MS = 15 * 60 * 1000;
const BLOCK_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 6;
const MAX_COMPARE_AND_SET_RETRIES = 8;

function parseTimestamp(value: unknown, field: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new Error(`Invalid ${field} in login attempt record`);
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error(`Invalid ${field} in login attempt record`);
  return timestamp;
}

function readAttemptCount(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid failed attempt counter");
  return count;
}

function isUniqueViolation(error: unknown): boolean {
  return !!error && typeof error === "object" &&
    (error as Record<string, unknown>).code === "23505";
}

async function readAttemptRow(db: LoginAttemptDatabase, clientKey: string) {
  const { data, error } = await db.from(TABLE)
    .select("blocked_until,window_started_at,failed_attempts")
    .eq("client_key", clientKey)
    .maybeSingle();
  if (error) throw new Error("Unable to read login attempt state");
  return data as {
    blocked_until?: string | null;
    window_started_at?: string | null;
    failed_attempts?: number | null;
  } | null;
}

/** Update only while the counter/window values still match the values just read. */
async function compareAndSetAttemptRow(
  db: LoginAttemptDatabase,
  clientKey: string,
  expected: { failed_attempts: number; window_started_at: string },
  update: Record<string, unknown>,
): Promise<boolean> {
  const { data, error } = await db.from(TABLE)
    .update(update)
    .eq("client_key", clientKey)
    .eq("failed_attempts", expected.failed_attempts)
    .eq("window_started_at", expected.window_started_at)
    .select("client_key")
    .maybeSingle();
  if (error) throw new Error("Unable to update login attempt state");
  return data !== null;
}

/** Delete only when the same counter/window snapshot is still present. */
async function compareAndDeleteAttemptRow(
  db: LoginAttemptDatabase,
  clientKey: string,
  expected: { failed_attempts: number; window_started_at: string },
): Promise<boolean> {
  const { data, error } = await db.from(TABLE)
    .delete()
    .eq("client_key", clientKey)
    .eq("failed_attempts", expected.failed_attempts)
    .eq("window_started_at", expected.window_started_at)
    .select("client_key")
    .maybeSingle();
  if (error) throw new Error("Unable to release login attempt state");
  return data !== null;
}

/**
 * Reserve each valid-format PIN attempt before credential verification.
 * The returned window marker ties a later successful release to this exact
 * reservation window, so an older in-flight request cannot decrement a newer
 * window after the 15-minute rollover.
 */
export async function consumeLoginAttempt(
  db: LoginAttemptDatabase,
  clientKey: string,
  now = new Date(),
): Promise<{ blocked: true } | { blocked: false; windowStartedAt: string }> {
  for (let attempt = 0; attempt < MAX_COMPARE_AND_SET_RETRIES; attempt++) {
    const row = await readAttemptRow(db, clientKey);
    if (!row) {
      const windowStartedAt = now.toISOString();
      const { error } = await db.from(TABLE).insert({
        client_key: clientKey,
        window_started_at: windowStartedAt,
        failed_attempts: 1,
        blocked_until: null,
      });
      if (!error) return { blocked: false, windowStartedAt };
      if (isUniqueViolation(error)) continue;
      throw new Error("Unable to create login attempt counter");
    }

    const blockedUntil = parseTimestamp(row.blocked_until, "blocked_until");
    if (blockedUntil !== null && blockedUntil > now.getTime()) return { blocked: true };

    const windowStarted = parseTimestamp(row.window_started_at, "window_started_at");
    if (windowStarted === null) throw new Error("Missing login attempt window start");
    const previousCount = readAttemptCount(row.failed_attempts);
    const windowExpired = now.getTime() - windowStarted > WINDOW_MS;
    const nextCount = (windowExpired ? 0 : previousCount) + 1;
    const nextWindowStart = windowExpired ? now.toISOString() : row.window_started_at as string;

    const updated = await compareAndSetAttemptRow(db, clientKey, {
      failed_attempts: previousCount,
      window_started_at: row.window_started_at as string,
    }, {
      window_started_at: nextWindowStart,
      failed_attempts: nextCount,
      blocked_until: nextCount >= MAX_FAILED_ATTEMPTS
        ? new Date(now.getTime() + BLOCK_MS).toISOString()
        : null,
    });
    if (updated) {
      const normalizedWindowStart = parseTimestamp(nextWindowStart, "window_started_at");
      if (normalizedWindowStart === null) throw new Error("Missing login attempt window start");
      return { blocked: false, windowStartedAt: new Date(normalizedWindowStart).toISOString() };
    }
    // Another request changed the row after our read; re-check its new state.
  }
  throw new Error("Login attempt state remained contended");
}

/**
 * Release exactly one successful in-flight reservation. Never delete the entire
 * IP counter: other failed or concurrent attempts must remain counted.
 */
export async function releaseLoginAttempt(
  db: LoginAttemptDatabase,
  clientKey: string,
  reservationWindowStartedAt: string,
  now = new Date(),
): Promise<void> {
  const reservationWindow = parseTimestamp(reservationWindowStartedAt, "reservation window");
  if (reservationWindow === null) throw new Error("Missing login attempt reservation window");

  for (let attempt = 0; attempt < MAX_COMPARE_AND_SET_RETRIES; attempt++) {
    const row = await readAttemptRow(db, clientKey);
    if (!row) return;

    // The reservation expired or a newer window replaced it. Do not decrement
    // attempts that belong to another request/window.
    const rawWindowStartedAt = row.window_started_at;
    if (typeof rawWindowStartedAt !== "string") throw new Error("Missing login attempt window start");
    const windowStarted = parseTimestamp(rawWindowStartedAt, "window_started_at");
    if (windowStarted === null) throw new Error("Missing login attempt window start");
    // Compare timestamps semantically: PostgREST may serialize the same
    // timestamptz with a different but equivalent UTC offset/precision.
    if (windowStarted !== reservationWindow) return;
    if (now.getTime() - windowStarted > WINDOW_MS) return;

    const previousCount = readAttemptCount(row.failed_attempts);
    if (previousCount === 0) return;
    const nextCount = previousCount - 1;
    const expected = {
      failed_attempts: previousCount,
      window_started_at: rawWindowStartedAt,
    };

    if (nextCount === 0) {
      if (await compareAndDeleteAttemptRow(db, clientKey, expected)) return;
      continue;
    }

    const blockedUntil = parseTimestamp(row.blocked_until, "blocked_until");
    const keepBlock = nextCount >= MAX_FAILED_ATTEMPTS &&
      blockedUntil !== null && blockedUntil > now.getTime();
    const updated = await compareAndSetAttemptRow(db, clientKey, expected, {
      failed_attempts: nextCount,
      blocked_until: keepBlock ? row.blocked_until : null,
    });
    if (updated) return;
  }
  throw new Error("Login attempt release remained contended");
}
