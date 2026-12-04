import { assertEquals, assert } from "jsr:@std/assert";
import { handleAppOfflineCredential } from "./app_offline_credential_handler.ts";
import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const session = { principal: { type: "teacher", name: "Teacher A" } };
const teacher: AppDataPrincipal & { mustChangePin?: boolean } = {
  type: "teacher", name: "Teacher A", permissions: { attendance: true }, 
};

function fixture(options: {
  session?: typeof session | null;
  principal?: (AppDataPrincipal & { mustChangePin?: boolean }) | null;
  teacherRow?: Record<string, unknown> | null;
  adminSetting?: Record<string, unknown> | null;
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const query: any = {
    select(value: string) { calls.push(["select", value]); return this; },
    eq(...args: unknown[]) { calls.push(["eq", ...args]); return this; },
    async maybeSingle() {
      calls.push(["maybeSingle"]);
      const table = calls.find((item) => item[0] === "from")?.[1];
      return { data: table === "school_settings" ? options.adminSetting ?? null : options.teacherRow ?? null, error: null };
    },
  };
  const deps = {
    headers,
    db: { from(table: string) { calls.push(["from", table]); return query; } },
    async readSession(_authorization: string | null) { return options.session === undefined ? session : options.session; },
    async currentPrincipal(_type: string, _name: string) { return options.principal === undefined ? teacher : options.principal; },
  };
  return { deps, calls };
}

async function request(deps: any, body: Record<string, unknown> = {}, authorization = "Bearer " + "a".repeat(64)) {
  return await handleAppOfflineCredential(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(body),
  }), deps);
}
async function responseBody(response: Response) { return await response.json(); }

Deno.test("offline credential handler rejects missing sessions before reading any credential", async () => {
  const { deps, calls } = fixture({ session: null });
  const response = await request(deps);
  assertEquals(response.status, 401);
  assertEquals(calls.some(([kind]) => kind === "from"), false);
});

Deno.test("teacher receives only the verifier bound to the current session principal", async () => {
  const { deps, calls } = fixture({
    teacherRow: {
      name: "Teacher A", role: "teacher", pin_hash: "a".repeat(64), pin_salt: "b".repeat(32),
      permissions: { attendance: true }, must_change_pin: false,
    },
  });
  const response = await request(deps, { name: "Teacher B", role: "custom" });
  assertEquals(response.status, 200);
  const credential = (await responseBody(response)).credential;
  assertEquals(credential.kind, "teacher");
  assertEquals(credential.isAdditionalAdmin, false);
  assertEquals(credential.name, "Teacher A");
  assertEquals(credential.hash, "a".repeat(64));
  assertEquals(credential.salt, "b".repeat(32));
  assertEquals(credential.permissions, { attendance: true });
  assertEquals(typeof credential.credential_revision, "string");
  assert(calls.some(([kind, column, value]) => kind === "eq" && column === "name" && value === "Teacher A"));
  assert(calls.some(([kind, column, value]) => kind === "eq" && column === "role" && value === "teacher"));
  assertEquals(calls.some(([kind, column, value]) => kind === "eq" && column === "name" && value === "Teacher B"), false);
});

Deno.test("custom user verifier is fetched from the custom role only", async () => {
  const custom = { type: "custom" as const, name: "Custom A", permissions: { attendance: true } };
  const { deps, calls } = fixture({
    principal: custom,
    session: { principal: { type: "custom", name: "Custom A" } },
    teacherRow: { name: "Custom A", role: "custom", pin_hash: "c".repeat(64), pin_salt: "d".repeat(32), permissions: { attendance: true } },
  });
  const response = await request(deps);
  assertEquals(response.status, 200);
  assertEquals((await responseBody(response)).credential.kind, "custom");
  assert(calls.some(([kind, column, value]) => kind === "eq" && column === "role" && value === "custom"));
});

Deno.test("additional admin offline verifier is looked up through its original teacher identity", async () => {
  const additional = {
    type: "admin" as const, adminScope: "additional" as const, name: "Teacher A",
    permissions: { additionalAdmin: true, teachers: true },
  };
  const { deps, calls } = fixture({
    principal: additional,
    session: { principal: { type: "admin", name: "Teacher A" } },
    teacherRow: { name: "Teacher A", role: "teacher", pin_hash: "e".repeat(64), pin_salt: "f".repeat(32), permissions: { additionalAdmin: true } },
  });
  const response = await request(deps);
  assertEquals(response.status, 200);
  const credential = (await responseBody(response)).credential;
  assertEquals(credential.kind, "teacher");
  assertEquals(credential.isAdditionalAdmin, true);
  assertEquals(credential.name, "Teacher A");
  assert(calls.some(([kind, column, value]) => kind === "eq" && column === "role" && value === "teacher"));
});

Deno.test("general administrator receives only its own admin PIN verifier", async () => {
  const admin = { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام", permissions: {} };
  const { deps, calls } = fixture({
    principal: admin,
    session: { principal: { type: "admin", name: admin.name } },
    adminSetting: { value: { hash: "1".repeat(64), salt: "2".repeat(32) } },
  });
  const response = await request(deps);
  assertEquals(response.status, 200);
  const credential = (await responseBody(response)).credential;
  assertEquals(credential.kind, "admin");
  assertEquals(credential.name, admin.name);
  assertEquals(credential.hash, "1".repeat(64));
  assertEquals(calls.some(([kind, table]) => kind === "from" && table === "school_settings"), true);
  assertEquals(calls.some(([kind, column, value]) => kind === "eq" && column === "key" && value === "admin_pin"), true);
});

Deno.test("changed or missing principals and invalid stored PIN material fail closed", async () => {
  const noPrincipal = fixture({ principal: null });
  assertEquals((await request(noPrincipal.deps)).status, 401);
  const invalid = fixture({
    teacherRow: { name: "Teacher A", role: "teacher", pin_hash: "plaintext", pin_salt: "salt" },
  });
  assertEquals((await request(invalid.deps)).status, 404);
});
