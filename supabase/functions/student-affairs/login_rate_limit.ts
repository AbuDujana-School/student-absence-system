type LoginAttemptRow = {
  client_key?: string;
  blocked_until?: string | null;
  window_started_at?: string | null;
  failed_attempts?: number | null;
};

type LoginAttemptDatabase = {
  from(table: string): any;
};

const WINDOW_MS = 15 * 60 * 1000;
const BLOCK_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 6;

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

/**
 * Fail closed when the persistent login-attempt store is unavailable or corrupt.
 * Concurrent increments still require a database-side atomic operation.
 */
export async function readLoginRateLimit(
  db: LoginAttemptDatabase,
  clientKey: string,
  now = new Date(),
): Promise<{ blocked: boolean }> {
  const { data, error } = await db.from("student_affairs_login_attempts")
    .select("blocked_until,window_started_at,failed_attempts")
    .eq("client_key", clientKey)
    .maybeSingle();
  if (error) throw new Error("Unable to read login attempt state");

  const blockedUntil = parseTimestamp(data?.blocked_until, "blocked_until");
  if (blockedUntil !== null && blockedUntil > now.getTime()) return { blocked: true };

  const windowStarted = parseTimestamp(data?.window_started_at, "window_started_at");
  readAttemptCount(data?.failed_attempts);
  if (windowStarted !== null && now.getTime() - windowStarted > WINDOW_MS) {
    const { error: resetError } = await db.from("student_affairs_login_attempts").upsert({
      client_key: clientKey,
      window_started_at: now.toISOString(),
      failed_attempts: 0,
      blocked_until: null,
    });
    if (resetError) throw new Error("Unable to reset expired login attempt window");
  }
  return { blocked: false };
}

export async function recordFailedLogin(
  db: LoginAttemptDatabase,
  clientKey: string,
  now = new Date(),
): Promise<void> {
  const { data, error } = await db.from("student_affairs_login_attempts")
    .select("window_started_at,failed_attempts")
    .eq("client_key", clientKey)
    .maybeSingle();
  if (error) throw new Error("Unable to read failed login counter");

  const startedAt = parseTimestamp(data?.window_started_at, "window_started_at");
  const previousCount = readAttemptCount(data?.failed_attempts);
  const windowExpired = startedAt === null || now.getTime() - startedAt > WINDOW_MS;
  const count = (windowExpired ? 0 : previousCount) + 1;
  const { error: saveError } = await db.from("student_affairs_login_attempts").upsert({
    client_key: clientKey,
    window_started_at: windowExpired ? now.toISOString() : data.window_started_at,
    failed_attempts: count,
    blocked_until: count >= MAX_FAILED_ATTEMPTS
      ? new Date(now.getTime() + BLOCK_MS).toISOString()
      : null,
  });
  if (saveError) throw new Error("Unable to persist failed login counter");
}

export async function clearLoginAttempts(
  db: LoginAttemptDatabase,
  clientKey: string,
): Promise<void> {
  const { error } = await db.from("student_affairs_login_attempts")
    .delete()
    .eq("client_key", clientKey);
  if (error) throw new Error("Unable to clear login attempt state");
}
