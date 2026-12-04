import { assertEquals } from "jsr:@std/assert";
import { handleAppOfflineCredentialSnapshot } from "./offline_credential_snapshot.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
function fixture(options: { session?: boolean; teacherRows?: any[]; adminValue?: unknown } = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const query: any = {
    select(value: string) { calls.push(["select", value]); return this; },
    order(...args: unknown[]) { calls.push(["order", ...args]); return this; },
    eq(...args: unknown[]) { calls.push(["eq", ...args]); return this; },
    async maybeSingle() { calls.push(["maybeSingle"]); return { data: { value: options.adminValue }, error: null }; },
    then(resolve: (value: unknown) => void) {
      resolve({ data: options.teacherRows ?? [], error: null });
    },
  };
  return {
    calls,
    deps: {
      headers,
      db: { from(table: string) { calls.push(["from", table]); return query; } },
      async readSession() { return options.session === false ? null : { principal: { type: "teacher", name: "Teacher A" } }; },
    },
  };
}
async function request(body: unknown, deps: any, authorization = "Bearer " + "a".repeat(64)) {
  return await handleAppOfflineCredentialSnapshot(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(body),
  }), body, deps);
}
async function responseBody(response: Response) { return await response.json(); }

Deno.test("offline credential snapshots reject missing app sessions before querying any table", async () => {
  const { deps, calls } = fixture({ session: false });
  const response = await request({ kind: "teachers" }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.some(([name]) => name === "from"), false);
});

Deno.test("teacher offline snapshot returns only the existing verifier and permission columns", async () => {
  const { deps, calls } = fixture({
    teacherRows: [{
      name: "Teacher A", role: "teacher", pin_hash: "hash-a", pin_salt: "salt-a",
      permissions: { attendance: true, api_token: "hidden", nested: { password: "hidden", behavior: true }, flags: [{ access_token: "hidden", reports: true }] },
      must_change_pin: true, private_notes: "hidden",
    }],
  });
  const response = await request({ kind: "teachers" }, deps);
  assertEquals(response.status, 200);
  assertEquals(calls.some(([name, table]) => name === "from" && table === "teachers"), true);
  assertEquals(calls.some(([name, columns]) =>
    name === "select" && columns === "name,role,pin_hash,pin_salt,permissions,must_change_pin"
  ), true);
  assertEquals((await responseBody(response)).rows, [{
    name: "Teacher A", role: "teacher", pin_hash: "hash-a", pin_salt: "salt-a",
    permissions: { attendance: true, nested: { behavior: true }, flags: [{ reports: true }] }, must_change_pin: true,
  }]);
});

Deno.test("admin PIN offline cache returns only the current verifier fields", async () => {
  const { deps, calls } = fixture({
    adminValue: { hash: "admin-hash", salt: "admin-salt", note: "hidden", api_token: "hidden" },
  });
  const response = await request({ kind: "admin_pin" }, deps);
  assertEquals(response.status, 200);
  assertEquals(calls.some(([name, table]) => name === "from" && table === "school_settings"), true);
  assertEquals(calls.some(([name, column, value]) => name === "eq" && column === "key" && value === "admin_pin"), true);
  assertEquals((await responseBody(response)).record, { hash: "admin-hash", salt: "admin-salt" });
});

Deno.test("unsupported credential snapshot modes fail closed", async () => {
  const { deps, calls } = fixture();
  const response = await request({ kind: "all_tables" }, deps);
  assertEquals(response.status, 400);
  assertEquals(calls.some(([name]) => name === "from"), false);
});
