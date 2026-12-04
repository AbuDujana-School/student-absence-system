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

/**
 * Reserve each valid-format PIN attempt before credential verification.
 * Conditional UPDATE is atomic at PostgreSQL level, and INSERT races retry on
 * the primary key. This prevents simultaneous requests from bypassing the
 * six-attempt threshold or overwriting each other's counter increments.
 */
export async function consumeLoginAttempt(
  db: LoginAttemptDatabase,
  clientKey: string,
  now = new Date(),
): Promise<{ blocked: boolean }> {
  for (let attempt = 0; attempt < MAX_COMPARE_AND_SET_RETRIES; attempt++) {
    const row = await readAttemptRow(db, clientKey);
    if (!row) {
      const { error } = await db.from(TABLE).insert({
        client_key: clientKey,
        window_started_at: now.toISOString(),
        failed_attempts: 1,
        blocked_until: null,
      });
      if (!error) return { blocked: false };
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
    if (updated) return { blocked: false };
    // Another request changed the row after our read; re-check its new state.
  }
  throw new Error("Login attempt state remained contended");
}

export async function clearLoginAttempts(
  db: LoginAttemptDatabase,
  clientKey: string,
): Promise<void> {
  const { error } = await db.from(TABLE).delete().eq("client_key", clientKey);
  if (error) throw new Error("Unable to clear login attempt state");
}
