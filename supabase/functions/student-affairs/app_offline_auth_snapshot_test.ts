import { assert, assertEquals, assertRejects } from "jsr:@std/assert";
import { loadAppOfflineAuthSnapshot } from "./app_offline_auth_snapshot.ts";

Deno.test("offline authentication snapshot returns only approved teacher credential fields and admin PIN verifier", async () => {
  const calls: Array<[string, ...unknown[]]> = [];
  const db = {
    from(table: string) {
      calls.push(["from", table]);
      const query: any = {
        select(fields: string) { calls.push(["select", fields]); return this; },
        in(column: string, values: unknown[]) { calls.push(["in", column, values]); return this; },
        order(column: string, options: unknown) { calls.push(["order", column, options]); return this; },
        limit(value: number) {
          calls.push(["limit", value]);
          return Promise.resolve({ data: [
            { name: "Teacher A", role: "teacher", pin_hash: "a".repeat(64), pin_salt: "b".repeat(32), permissions: { attendance: true, pin_hash: "nested-secret" }, must_change_pin: false },
            { name: "Custom A", role: "custom", pin_hash: "c".repeat(64), pin_salt: "d".repeat(32), permissions: { users: true }, must_change_pin: true },
            { name: "Invalid credential", role: "teacher", pin_hash: "bad", pin_salt: "bad", permissions: {}, must_change_pin: false },
            { name: "Ignored role", role: "service", pin_hash: "e".repeat(64), pin_salt: "f".repeat(32), permissions: {}, must_change_pin: false },
          ], error: null });
        },
        eq(column: string, value: unknown) { calls.push(["eq", column, value]); return this; },
        maybeSingle() {
          return Promise.resolve({ data: { value: { hash: "1".repeat(64), salt: "2".repeat(32), extra: "drop" } }, error: null });
        },
      };
      return query;
    },
  };
  const result = await loadAppOfflineAuthSnapshot(db);
  assertEquals(result.teachers, [
    { name: "Custom A", role: "custom", pin_hash: "c".repeat(64), pin_salt: "d".repeat(32), permissions: { users: true }, must_change_pin: true },
    { name: "Invalid credential", role: "teacher", pin_hash: null, pin_salt: null, permissions: {}, must_change_pin: false },
    { name: "Teacher A", role: "teacher", pin_hash: "a".repeat(64), pin_salt: "b".repeat(32), permissions: { attendance: true }, must_change_pin: false },
  ]);
  assertEquals(result.adminPin, { hash: "1".repeat(64), salt: "2".repeat(32) });
  assert(calls.some(([kind, table]) => kind === "from" && table === "teachers"));
  assert(calls.some(([kind, table]) => kind === "from" && table === "school_settings"));
  assert(calls.some(([kind, column, value]) => kind === "eq" && column === "key" && value === "admin_pin"));
});

Deno.test("offline snapshot rejects truncated or failed teacher directory reads", async () => {
  const truncatedDb = {
    from() {
      return {
        select() { return this; }, in() { return this; }, order() { return this; },
        async limit() { return { data: Array.from({ length: 1000 }, (_, i) => ({ name: "Teacher " + i, role: "teacher" })), error: null }; },
      };
    },
  };
  await assertRejects(() => loadAppOfflineAuthSnapshot(truncatedDb), Error, "Offline authentication snapshot could not be safely loaded");
  const failedDb = {
    from(table: string) {
      return { select() { return this; }, in() { return this; }, order() { return this; },
        async limit() { return { data: null, error: new Error("synthetic") }; } };
    },
  };
  await assertRejects(() => loadAppOfflineAuthSnapshot(failedDb), Error, "Offline authentication snapshot could not be safely loaded");
});
