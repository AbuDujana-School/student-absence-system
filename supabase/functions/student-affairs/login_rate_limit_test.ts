import { assertEquals, assertRejects } from "jsr:@std/assert";
import { clearLoginAttempts, readLoginRateLimit, recordFailedLogin } from "./login_rate_limit.ts";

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
  deleteError?: unknown;
  raceBeforeFirstUpdate?: boolean;
};
function fixture(options: FixtureOptions = {}) {
  let row = options.initial ?? null;
  let raced = false;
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
                    row = { ...row, failed_attempts: row.failed_attempts + 1 };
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
          return {
            async eq(column: string, value: unknown) {
              calls.push({ operation: "delete-eq", value: [column, value] });
              if (options.deleteError) return { error: options.deleteError };
              row = null;
              return { error: null };
            },
          };
        },
      };
    },
  };
  return { db, calls, getRow: () => row ? { ...row } : null };
}

Deno.test("missing login attempt row is allowed and does not write a row", async () => {
  const { db, calls } = fixture();
  assertEquals(await readLoginRateLimit(db, "client-a", new Date("2026-12-04T10:00:00Z")), { blocked: false });
  assertEquals(calls.some(call => call.operation === "update"), false);
});

Deno.test("active block is detected without resetting the counter", async () => {
  const { db, calls } = fixture({
    initial: { client_key: "client-a", blocked_until: "2026-12-04T10:15:00Z", window_started_at: "2026-12-04T10:00:00Z", failed_attempts: 6 },
  });
  assertEquals(await readLoginRateLimit(db, "client-a", new Date("2026-12-04T10:05:00Z")), { blocked: true });
  assertEquals(calls.some(call => call.operation === "update"), false);
});

Deno.test("expired attempt window resets with compare-and-set", async () => {
  const { db, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T09:00:00Z", failed_attempts: 5 },
  });
  assertEquals(await readLoginRateLimit(db, "client-a", new Date("2026-12-04T10:00:00Z")), { blocked: false });
  assertEquals(getRow()?.failed_attempts, 0);
  assertEquals(getRow()?.window_started_at, "2026-12-04T10:00:00.000Z");
});

Deno.test("a concurrent change prevents a stale window reset from overwriting the new count", async () => {
  const { db, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T09:00:00Z", failed_attempts: 5 },
    raceBeforeFirstUpdate: true,
  });
  await readLoginRateLimit(db, "client-a", new Date("2026-12-04T10:00:00Z"));
  assertEquals(getRow()?.failed_attempts, 0);
});

Deno.test("read errors and corrupt attempt state fail closed", async () => {
  const failedRead = fixture({ readError: new Error("database unavailable") });
  await assertRejects(() => readLoginRateLimit(failedRead.db, "client-a"));
  const corrupt = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "not-a-date", failed_attempts: 1 },
  });
  await assertRejects(() => readLoginRateLimit(corrupt.db, "client-a"));
});

Deno.test("a new failed attempt inserts a new counter row", async () => {
  const { db, getRow } = fixture();
  await recordFailedLogin(db, "client-a", new Date("2026-12-04T10:00:00Z"));
  assertEquals(getRow()?.failed_attempts, 1);
  assertEquals(getRow()?.blocked_until, null);
});

Deno.test("the sixth failed attempt sets a block using an atomic conditional update", async () => {
  const { db, getRow, calls } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T10:00:00.000Z", failed_attempts: 5 },
  });
  await recordFailedLogin(db, "client-a", new Date("2026-12-04T10:01:00Z"));
  assertEquals(getRow()?.failed_attempts, 6);
  assertEquals(getRow()?.blocked_until, "2026-12-04T10:16:00.000Z");
  assertEquals(calls.some(call => call.operation === "update-select"), true);
});

Deno.test("a conflicting simultaneous increment is retried instead of losing a failure", async () => {
  const { db, getRow } = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T10:00:00.000Z", failed_attempts: 2 },
    raceBeforeFirstUpdate: true,
  });
  await recordFailedLogin(db, "client-a", new Date("2026-12-04T10:01:00Z"));
  assertEquals(getRow()?.failed_attempts, 4);
});

Deno.test("read and write errors reject a failed attempt instead of losing it", async () => {
  const failedRead = fixture({ readError: new Error("database unavailable") });
  await assertRejects(() => recordFailedLogin(failedRead.db, "client-a"));
  const failedWrite = fixture({
    initial: { client_key: "client-a", blocked_until: null, window_started_at: "2026-12-04T10:00:00.000Z", failed_attempts: 1 },
    updateError: new Error("database unavailable"),
  });
  await assertRejects(() => recordFailedLogin(failedWrite.db, "client-a"));
});

Deno.test("concurrent first inserts retry after a unique-key race", async () => {
  const { db, getRow } = fixture({ insertError: { code: "23505" } });
  await assertRejects(() => recordFailedLogin(db, "client-a", new Date("2026-12-04T10:00:00Z")));
  assertEquals(getRow(), null);
});

Deno.test("successful-login counter cleanup errors propagate", async () => {
  const failedDelete = fixture({ deleteError: new Error("database unavailable") });
  await assertRejects(() => clearLoginAttempts(failedDelete.db, "client-a"));
  const { db, calls } = fixture();
  await clearLoginAttempts(db, "client-a");
  assertEquals(calls.some(call => call.operation === "delete-eq"), true);
});
