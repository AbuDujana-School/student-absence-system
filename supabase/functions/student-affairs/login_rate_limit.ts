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
 * Check the persistent lockout state. An expired window is reset with a
 * compare-and-set update so a concurrent failed attempt cannot be overwritten.
 */
export async function readLoginRateLimit(
  db: LoginAttemptDatabase,
  clientKey: string,
  now = new Date(),
): Promise<{ blocked: boolean }> {
  for (let attempt = 0; attempt < MAX_COMPARE_AND_SET_RETRIES; attempt++) {
    const row = await readAttemptRow(db, clientKey);
    if (!row) return { blocked: false };

    const blockedUntil = parseTimestamp(row.blocked_until, "blocked_until");
    if (blockedUntil !== null && blockedUntil > now.getTime()) return { blocked: true };

    const windowStarted = parseTimestamp(row.window_started_at, "window_started_at");
    const count = readAttemptCount(row.failed_attempts);
    if (windowStarted === null) throw new Error("Missing login attempt window start");
    if (now.getTime() - windowStarted <= WINDOW_MS) return { blocked: false };

    const updated = await compareAndSetAttemptRow(db, clientKey, {
      failed_attempts: count,
      window_started_at: row.window_started_at as string,
    }, {
      window_started_at: now.toISOString(),
      failed_attempts: 0,
      blocked_until: null,
    });
    if (updated) return { blocked: false };
    // Another request changed the row after our read. Re-read before deciding.
  }
  throw new Error("Login attempt state remained contended");
}

/**
 * Count a failed login without lost updates. Conditional UPDATE is atomic at
 * PostgreSQL level; new rows use INSERT and retry on a concurrent unique-key race.
 */
export async function recordFailedLogin(
  db: LoginAttemptDatabase,
  clientKey: string,
  now = new Date(),
): Promise<void> {
  for (let attempt = 0; attempt < MAX_COMPARE_AND_SET_RETRIES; attempt++) {
    const row = await readAttemptRow(db, clientKey);
    if (!row) {
      const { error } = await db.from(TABLE).insert({
        client_key: clientKey,
        window_started_at: now.toISOString(),
        failed_attempts: 1,
        blocked_until: null,
      });
      if (!error) return;
      if (isUniqueViolation(error)) continue;
      throw new Error("Unable to create failed login counter");
    }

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
    if (updated) return;
    // Counter changed concurrently; retry against the latest committed value.
  }
  throw new Error("Failed login counter remained contended");
}

export async function clearLoginAttempts(
  db: LoginAttemptDatabase,
  clientKey: string,
): Promise<void> {
  const { error } = await db.from(TABLE).delete().eq("client_key", clientKey);
  if (error) throw new Error("Unable to clear login attempt state");
}
