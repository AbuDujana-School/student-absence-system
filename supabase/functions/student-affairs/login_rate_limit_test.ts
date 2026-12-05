Deno.test("caller-supplied X-Forwarded-For cannot create a new login identity", () => {
  const first = new Headers({ "x-forwarded-for": "198.51.100.10" });
  const changed = new Headers({ "x-forwarded-for": "203.0.113.99" });
  assertEquals(getLoginRateLimitIdentity(first), "unknown");
  assertEquals(getLoginRateLimitIdentity(changed), "unknown");
});

Deno.test("changing User-Agent does not create a new login attempt identity", () => {
  const first = new Headers({
    "cf-connecting-ip": "203.0.113.10",
    "user-agent": "Browser One",
    "x-forwarded-for": "198.51.100.90",
  });
  const second = new Headers({
    "cf-connecting-ip": "203.0.113.10",
    "user-agent": "Browser Two",
    "x-forwarded-for": "198.51.100.91",
  });
  assertEquals(getLoginRateLimitIdentity(first), "203.0.113.10");
  assertEquals(getLoginRateLimitIdentity(second), "203.0.113.10");
});

Deno.test("login rate-limit identity trusts only the platform client IP", () => {
  assertEquals(getLoginRateLimitIdentity(new Headers({
    "cf-connecting-ip": "203.0.113.10",
    "x-real-ip": "198.51.100.20",
    "x-forwarded-for": "198.51.100.21",
  })), "203.0.113.10");
  assertEquals(getLoginRateLimitIdentity(new Headers({
    "x-real-ip": "198.51.100.20",
    "x-forwarded-for": "198.51.100.21",
  })), "unknown");
  assertEquals(getLoginRateLimitIdentity(new Headers({
    "x-forwarded-for": "198.51.100.22",
  })), "unknown");
  assertEquals(getLoginRateLimitIdentity(new Headers()), "unknown");
});

import { assertEquals, assertRejects } from "jsr:@std/assert";
import { consumeLoginAttempt, getLoginRateLimitIdentity, getLoginRateLimitDeviceIdentity, releaseLoginAttempt, MAX_IP_FAILED_ATTEMPTS } from "./login_rate_limit.ts";

type AttemptRow = {
  client_key: string;
  blocked_until: string | null;
  window_started_at: string;
  failed_attempts: number;
};
type FixtureOptions = {
  initial?: AttemptRow | null;
  readError?: unknown;
  updateError?: unknown;
  insertError?: unknown;
  insertRaceRow?: AttemptRow;
  deleteError?: unknown;
  raceBeforeFirstUpdate?: boolean;
  raceBeforeFirstDelete?: boolean;
  raceWindowStartedAt?: string;
};
function fixture(options: FixtureOptions = {}) {
  let row = options.initial ?? null;
  let raced = false;
  let deleteRaced = false;
  let insertRaceUsed = false;
  const calls: Array<{ operation: string; value?: unknown; filters?: Record<string, unknown> }> = [];
  const db = {
    from(table: string) {
      assertEquals(table, "student_affairs_login_attempts");
      return {
        select(columns: string) {
          calls.push({ operation: "select", value: columns });
          return {
            eq(column: string, value: unknown) {
              calls.push({ operation: "eq", value: [column, value] });
              return {
                async maybeSingle() { return { data: row ? { ...row } : null, error: options.readError ?? null }; },
              };
            },
          };
        },
        async insert(value: AttemptRow) {
          calls.push({ operation: "insert", value: { ...value } });
          if (options.insertError) return { error: options.insertError };
          if (options.insertRaceRow && !insertRaceUsed) {
            insertRaceUsed = true;
            row = { ...options.insertRaceRow };
            return { error: { code: "23505" } };
          }
          if (row) return { error: { code: "23505" } };
          row = { ...value };
          return { error: null };
        },
        update(value: Partial<AttemptRow>) {
          calls.push({ operation: "update", value: { ...value } });
          const filters: Record<string, unknown> = {};
          const query = {
            eq(column: string, expected: unknown) {
              filters[column] = expected;
              return query;
            },
            select(columns: string) {
              calls.push({ operation: "update-select", value: columns, filters: { ...filters } });
              return {
                async maybeSingle() {
                  if (options.updateError) return { data: null, error: options.updateError };
                  if (options.raceBeforeFirstUpdate && !raced && row) {
                    raced = true;
                    row = {
                      ...row,
                      failed_attempts: row.failed_attempts + 1,
                      window_started_at: options.raceWindowStartedAt ?? row.window_started_at,
                    };
                  }
                  if (!row || Object.entries(filters).some(([key, expected]) =>
                    row![key as keyof AttemptRow] !== expected
                  )) return { data: null, error: null };
                  row = { ...row, ...value } as AttemptRow;
                  return { data: { client_key: row.client_key }, error: null };
                },
              };
            },
          };
          return query;
        },
        delete() {
          calls.push({ operation: "delete" });
          const filters: Record<string, unknown> = {};
          const query = {
            eq(column: string, expected: unknown) {
              filters[column] = expected;
              calls.push({ operation: "delete-eq", value: [column, expected] });
              return query;
            },
            select(columns: string) {
              calls.push({ operation: "delete-select", value: columns, filters: { ...filters } });
              return {
                async maybeSingle() {
                  if (options.deleteError) return { data: null, error: options.deleteError };
                  if (options.raceBeforeFirstDelete && !deleteRaced && row) {
                    deleteRaced = true;
                    row = { ...row, failed_attempts: row.failed_attempts + 1 };
                  }
                  if (!row || Object.entries(filters).some(([key, expected]) =>
                    row![key as keyof AttemptRow] !== expected
                  )) return { data: null, error: null };
                  const deleted = { client_key: row.client_key };
                  row = null;
                  return { data: deleted, error: null };
                },
              };
            },
          };
          return query;
        },
      };
    },
  };
  return { db, calls, getRow: () => row ? { ...row } : null };
}

Deno.test("first valid-format login attempt inserts a counter row", async () => {
  const { db, getRow } = fixture();
  const reservation = await consumeLoginAttempt(db, "client-a", new Date("2026-12-04T10:00:00Z"));
  assertEquals(reservation.blocked, false);
  if (reservation.blocked) throw new Error("Expected a non-blocked reservation");
  assertEquals(reservation.windowStartedAt, "2026-12-04T10:00:00.000Z");
  assertEquals(getRow()?.failed_attempts, 1);
});

Deno.test("a currently blocked client is denied without changing the counter", async () => {
  const { db, calls, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: "2026-12-04T10:15:00Z", window_started_at: "2026-12-04T10:00:00Z", failed_attempts: 6 },
  });
  assertEquals(await consumeLoginAttempt(db, "client-a", new Date("2026-12-04T10:05:00Z")), { blocked: true });
  assertEquals(calls.some(call => call.operation === "update"), false);
  assertEquals(getRow()?.failed_attempts, 6);
});

Deno.test("the sixth reservation sets a block for the next attempt but allows the current check", async () => {
  const { db, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T10:00:00.000Z", failed_attempts: 5 },
  });
  assertEquals((await consumeLoginAttempt(db, "client-a", new Date("2026-12-04T10:01:00Z"))).blocked, false);
  assertEquals(getRow()?.failed_attempts, 6);
  assertEquals(getRow()?.blocked_until, "2026-12-04T10:16:00.000Z");
  assertEquals(await consumeLoginAttempt(db, "client-a", new Date("2026-12-04T10:02:00Z")), { blocked: true });
});

Deno.test("expired attempt window resets and reserves only one new attempt", async () => {
  const { db, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T09:00:00Z", failed_attempts: 5 },
  });
  assertEquals((await consumeLoginAttempt(db, "client-a", new Date("2026-12-04T10:00:00Z"))).blocked, false);
  assertEquals(getRow()?.failed_attempts, 1);
  assertEquals(getRow()?.window_started_at, "2026-12-04T10:00:00.000Z");
});

Deno.test("a concurrent reservation is retried and counted, not overwritten", async () => {
  const { db, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T10:00:00.000Z", failed_attempts: 2 },
    raceBeforeFirstUpdate: true,
  });
  await consumeLoginAttempt(db, "client-a", new Date("2026-12-04T10:01:00Z"));
  assertEquals(getRow()?.failed_attempts, 4);
});

Deno.test("an expired-window reset cannot overwrite a new concurrent window", async () => {
  const { db, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T09:00:00Z", failed_attempts: 5 },
    raceBeforeFirstUpdate: true,
    raceWindowStartedAt: "2026-12-04T10:00:00.000Z",
  });
  await consumeLoginAttempt(db, "client-a", new Date("2026-12-04T10:00:00Z"));
  assertEquals(getRow()?.failed_attempts, 7);
  assertEquals(getRow()?.window_started_at, "2026-12-04T10:00:00.000Z");
  assertEquals(getRow()?.blocked_until, "2026-12-04T10:15:00.000Z");
});

Deno.test("concurrent initial inserts retry on the primary-key conflict", async () => {
  const { db, getRow } = fixture({
    insertRaceRow: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T10:00:00.000Z", failed_attempts: 1 },
  });
  await consumeLoginAttempt(db, "client-a", new Date("2026-12-04T10:01:00Z"));
  assertEquals(getRow()?.failed_attempts, 2);
});

Deno.test("read, insert, update and corrupt-state errors fail closed", async () => {
  await assertRejects(() => consumeLoginAttempt(fixture({ readError: new Error("db unavailable") }).db, "client-a"));
  await assertRejects(() => consumeLoginAttempt(fixture({ insertError: new Error("db unavailable") }).db, "client-a"));
  await assertRejects(() => consumeLoginAttempt(fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T10:00:00Z", failed_attempts: 1 },
    updateError: new Error("db unavailable"),
  }).db, "client-a"));
  await assertRejects(() => consumeLoginAttempt(fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "not-a-date", failed_attempts: 1 },
  }).db, "client-a"));
});

Deno.test("a successful credential check releases one reservation and preserves other failures", async () => {
  const window = "2026-12-04T10:00:00.000Z";
  const { db, getRow, calls } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: window, failed_attempts: 4 },
  });
  await releaseLoginAttempt(db, "client-a", window, new Date("2026-12-04T10:05:00Z"));
  assertEquals(getRow()?.failed_attempts, 3);
  assertEquals(getRow()?.window_started_at, window);
  assertEquals(calls.some(call => call.operation === "delete"), false);
});

Deno.test("a successful reservation release clears a block only when count falls below the threshold", async () => {
  const window = "2026-12-04T10:00:00.000Z";
  const { db, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: "2026-12-04T10:16:00.000Z", window_started_at: window, failed_attempts: 6 },
  });
  await releaseLoginAttempt(db, "client-a", window, new Date("2026-12-04T10:05:00Z"));
  assertEquals(getRow()?.failed_attempts, 5);
  assertEquals(getRow()?.blocked_until, null);
});

Deno.test("a concurrent attempt is preserved when the last successful slot is released", async () => {
  const window = "2026-12-04T10:00:00.000Z";
  const { db, getRow, calls } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: window, failed_attempts: 1 },
    raceBeforeFirstDelete: true,
  });
  await releaseLoginAttempt(db, "client-a", window, new Date("2026-12-04T10:05:00Z"));
  assertEquals(getRow()?.failed_attempts, 1);
  assertEquals(getRow()?.window_started_at, window);
  assertEquals(calls.filter(call => call.operation === "delete").length, 1);
  assertEquals(calls.some(call => call.operation === "update"), true);
});

Deno.test("an older in-flight success cannot decrement a newer attempt window", async () => {
  const newWindow = "2026-12-04T10:20:00.000Z";
  const { db, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: newWindow, failed_attempts: 3 },
  });
  await releaseLoginAttempt(db, "client-a", "2026-12-04T10:00:00.000Z", new Date("2026-12-04T10:21:00Z"));
  assertEquals(getRow()?.failed_attempts, 3);
  assertEquals(getRow()?.window_started_at, newWindow);
});

Deno.test("a concurrent reservation during release is preserved by compare-and-set retry", async () => {
  const window = "2026-12-04T10:00:00.000Z";
  const { db, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: window, failed_attempts: 3 },
    raceBeforeFirstUpdate: true,
  });
  await releaseLoginAttempt(db, "client-a", window, new Date("2026-12-04T10:05:00Z"));
  assertEquals(getRow()?.failed_attempts, 3);
});

Deno.test("release read and delete errors propagate", async () => {
  await assertRejects(() => releaseLoginAttempt(
    fixture({ readError: new Error("db unavailable") }).db,
    "client-a",
    "2026-12-04T10:00:00.000Z",
  ));
  await assertRejects(() => releaseLoginAttempt(
    fixture({
      initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T10:00:00.000Z", failed_attempts: 1 },
      deleteError: new Error("db unavailable"),
    }).db,
    "client-a",
    "2026-12-04T10:00:00.000Z",
    new Date("2026-12-04T10:05:00Z"),
  ));
});


Deno.test("only a correctly formatted browser UUID is accepted as a secondary device identity", () => {
  assertEquals(
    getLoginRateLimitDeviceIdentity("6f1e5d3c-4b2a-4c8d-9e1f-1234567890ab"),
    "6f1e5d3c-4b2a-4c8d-9e1f-1234567890ab",
  );
  assertEquals(getLoginRateLimitDeviceIdentity("not-a-device"), null);
  assertEquals(getLoginRateLimitDeviceIdentity("../../ip-spoof"), null);
  assertEquals(getLoginRateLimitDeviceIdentity(null), null);
});

Deno.test("the shared-IP ceiling is independent from the six-failure device ceiling", async () => {
  const start = "2026-12-04T10:00:00.000Z";
  const { db, getRow } = fixture({
    initial: { client_key: "shared-school-ip", blocked_until: null, window_started_at: start, failed_attempts: MAX_IP_FAILED_ATTEMPTS - 1 },
  });
  const reservation = await consumeLoginAttempt(
    db, "shared-school-ip", new Date("2026-12-04T10:05:00Z"), MAX_IP_FAILED_ATTEMPTS
  );
  assertEquals(reservation.blocked, false);
  assertEquals(getRow()?.failed_attempts, MAX_IP_FAILED_ATTEMPTS);
  assertEquals(getRow()?.blocked_until, "2026-12-04T10:20:00.000Z");
});

Deno.test("the default per-device ceiling remains six failed attempts", async () => {
  const start = "2026-12-04T10:00:00.000Z";
  const { db, getRow } = fixture({
    initial: { client_key: "device-one", blocked_until: null, window_started_at: start, failed_attempts: 5 },
  });
  const reservation = await consumeLoginAttempt(db, "device-one", new Date("2026-12-04T10:05:00Z"));
  assertEquals(reservation.blocked, false);
  assertEquals(getRow()?.failed_attempts, 6);
  assertEquals(getRow()?.blocked_until, "2026-12-04T10:20:00.000Z");
});
