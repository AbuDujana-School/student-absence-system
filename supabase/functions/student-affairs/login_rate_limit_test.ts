import { assertEquals, assertRejects } from "jsr:@std/assert";
import { clearLoginAttempts, readLoginRateLimit, recordFailedLogin } from "./login_rate_limit.ts";

type FixtureOptions = {
  readData?: Record<string, unknown> | null;
  readError?: unknown;
  upsertError?: unknown;
  deleteError?: unknown;
};
function fixture(options: FixtureOptions = {}) {
  const calls: Array<{ operation: string; value?: unknown }> = [];
  const db = {
    from(table: string) {
      assertEquals(table, "student_affairs_login_attempts");
      return {
        select(columns: string) {
          calls.push({ operation: "select", value: columns });
          return {
            eq(column: string, value: string) {
              calls.push({ operation: "eq", value: [column, value] });
              return {
                async maybeSingle() { return { data: options.readData ?? null, error: options.readError ?? null }; },
              };
            },
          };
        },
        async upsert(value: unknown) {
          calls.push({ operation: "upsert", value });
          return { error: options.upsertError ?? null };
        },
        delete() {
          calls.push({ operation: "delete" });
          return {
            async eq(column: string, value: string) {
              calls.push({ operation: "delete-eq", value: [column, value] });
              return { error: options.deleteError ?? null };
            },
          };
        },
      };
    },
  };
  return { db, calls };
}

Deno.test("missing login attempt row is allowed and does not write a row", async () => {
  const { db, calls } = fixture();
  assertEquals(await readLoginRateLimit(db, "client-a", new Date("2026-12-04T10:00:00Z")), { blocked: false });
  assertEquals(calls.some(call => call.operation === "upsert"), false);
});

Deno.test("active block is detected without resetting the counter", async () => {
  const { db, calls } = fixture({
    readData: { blocked_until: "2026-12-04T10:15:00Z", window_started_at: "2026-12-04T10:00:00Z", failed_attempts: 6 },
  });
  assertEquals(await readLoginRateLimit(db, "client-a", new Date("2026-12-04T10:05:00Z")), { blocked: true });
  assertEquals(calls.some(call => call.operation === "upsert"), false);
});

Deno.test("expired attempt window is reset and reset failures reject the login check", async () => {
  const { db, calls } = fixture({
    readData: { blocked_until: null, window_started_at: "2026-12-04T09:00:00Z", failed_attempts: 5 },
  });
  assertEquals(await readLoginRateLimit(db, "client-a", new Date("2026-12-04T10:00:00Z")), { blocked: false });
  const reset = calls.find(call => call.operation === "upsert")?.value as Record<string, unknown>;
  assertEquals(reset.failed_attempts, 0);
  assertEquals(reset.blocked_until, null);

  const failedReset = fixture({
    readData: { blocked_until: null, window_started_at: "2026-12-04T09:00:00Z", failed_attempts: 5 },
    upsertError: new Error("database unavailable"),
  });
  await assertRejects(() => readLoginRateLimit(failedReset.db, "client-a", new Date("2026-12-04T10:00:00Z")));
});

Deno.test("read errors and corrupt attempt state fail closed", async () => {
  const failedRead = fixture({ readError: new Error("database unavailable") });
  await assertRejects(() => readLoginRateLimit(failedRead.db, "client-a"));
  const corrupt = fixture({ readData: { window_started_at: "not-a-date", failed_attempts: 1 } });
  await assertRejects(() => readLoginRateLimit(corrupt.db, "client-a"));
});

Deno.test("failed attempts increment and the sixth failure persists a temporary block", async () => {
  const { db, calls } = fixture({
    readData: { window_started_at: "2026-12-04T10:00:00.000Z", failed_attempts: 5 },
  });
  await recordFailedLogin(db, "client-a", new Date("2026-12-04T10:01:00Z"));
  const saved = calls.find(call => call.operation === "upsert")?.value as Record<string, unknown>;
  assertEquals(saved.failed_attempts, 6);
  assertEquals(saved.blocked_until, "2026-12-04T10:16:00.000Z");
});

Deno.test("failed counter read and write errors propagate", async () => {
  const failedRead = fixture({ readError: new Error("database unavailable") });
  await assertRejects(() => recordFailedLogin(failedRead.db, "client-a"));
  const failedWrite = fixture({ upsertError: new Error("database unavailable") });
  await assertRejects(() => recordFailedLogin(failedWrite.db, "client-a"));
});

Deno.test("successful-login counter cleanup errors propagate", async () => {
  const failedDelete = fixture({ deleteError: new Error("database unavailable") });
  await assertRejects(() => clearLoginAttempts(failedDelete.db, "client-a"));
  const { db, calls } = fixture();
  await clearLoginAttempts(db, "client-a");
  assertEquals(calls.some(call => call.operation === "delete-eq"), true);
});
