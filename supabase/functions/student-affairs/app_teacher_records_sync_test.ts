import { assertEquals, assert } from "jsr:@std/assert";
import { handleAppTeacherRecordsSync } from "./app_teacher_records_sync.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const admin = { type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: {} };
const teacher = { type: "teacher", name: "Teacher A", permissions: { attendance: true, behavior: true, mustChangePin: true } };
const teacherRow = {
  name: "Teacher B", role: "teacher", pin_hash: "a".repeat(64), pin_salt: "b".repeat(32),
  permissions: { attendance: true, behavior: true, mustChangePin: true },
};

function fixture(options: {
  session?: boolean;
  principal?: any;
  rows?: Record<string, unknown>[];
  createError?: any;
  updateError?: any;
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const records = new Map((options.rows ?? []).map(row => [String(row.name), structuredClone(row)]));
  const db = {
    from(table: string) {
      calls.push(["from", table]);
      let nameFilter = "";
      let roleFilter = "";
      const query: any = {
        select(value: string) { calls.push(["select", value]); return this; },
        eq(column: string, value: string) {
          calls.push(["eq", column, value]);
          if (column === "name") nameFilter = value;
          if (column === "role") roleFilter = value;
          return this;
        },
        async maybeSingle() {
          const row = records.get(nameFilter);
          return { data: row && (!roleFilter || row.role === roleFilter) ? structuredClone(row) : null, error: null };
        },
        update(values: Record<string, unknown>) {
          calls.push(["update", values]);
          const updateQuery: any = {
            eq(column: string, value: string) {
              calls.push(["update_eq", column, value]);
              if (column === "name") nameFilter = value;
              if (column === "role") roleFilter = value;
              return this;
            },
            then(resolve: (value: unknown) => void) {
              const row = records.get(nameFilter);
              if (!row || (roleFilter && row.role !== roleFilter)) {
                resolve({ error: { code: "PGRST116" } });
              } else {
                Object.assign(row, values);
                resolve({ error: options.updateError ?? null });
              }
            },
          };
          return updateQuery;
        },
      };
      return query;
    },
    async rpc(name: string, args: Record<string, unknown>) {
      calls.push(["rpc", name, args]);
      if (options.createError) return { data: null, error: options.createError };
      if (name !== "admin_create_beneficiary") return { data: null, error: { code: "42883" } };
      const permission = { ...(args.p_permissions as Record<string, unknown>) };
      records.set(String(args.p_principal_name), {
        name: args.p_principal_name, role: args.p_principal_role,
        pin_hash: args.p_pin_hash, pin_salt: args.p_pin_salt, permissions: permission, must_change_pin: false,
      });
      return { data: { ok: true }, error: null };
    },
  };
  return {
    calls,
    records,
    deps: {
      headers,
      db,
      async readSession() {
        return options.session === false ? null : { principal: options.principal ?? admin };
      },
    },
  };
}
async function request(body: unknown, deps: any) {
  return await handleAppTeacherRecordsSync(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST",
    headers: { authorization: "Bearer " + "a".repeat(64), "content-type": "application/json" },
    body: JSON.stringify(body),
  }), body, deps);
}
async function responseBody(response: Response) { return await response.json(); }

Deno.test("teacher account sync rejects missing sessions before reading or writing records", async () => {
  const { deps, calls } = fixture({ session: false });
  const response = await request({ rows: [teacherRow] }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("general administrator creates an ordinary teacher through the dedicated credential RPC", async () => {
  const { deps, calls } = fixture({ principal: admin });
  const response = await request({ rows: [teacherRow] }, deps);
  assertEquals(response.status, 200);
  assertEquals(await responseBody(response), {
    ok: true, saved_count: 1, created_count: 1, self_credential_updates: 0, unchanged_count: 0,
  });
  assert(calls.some(([kind, name]) => kind === "rpc" && name === "admin_create_beneficiary"));
  assertEquals(calls.some(([kind, table]) => kind === "update" && table === "teachers"), false);
});

Deno.test("an Additional Admin can create ordinary teachers only with its teachers grant", async () => {
  const principal = { type: "admin", adminScope: "additional", name: "Additional A", permissions: { teachers: false } };
  const denied = fixture({ principal });
  const no = await request({ rows: [teacherRow] }, denied.deps);
  assertEquals(no.status, 403);
  assertEquals(denied.calls.some(([kind]) => kind === "rpc"), false);

  const allowed = fixture({ principal: { ...principal, permissions: { teachers: true } } });
  const yes = await request({ rows: [teacherRow] }, allowed.deps);
  assertEquals(yes.status, 200);
  assert(allowed.calls.some(([kind, name]) => kind === "rpc" && name === "admin_create_beneficiary"));
});

Deno.test("ordinary teachers cannot create accounts or overwrite another teacher's credential", async () => {
  const existing = { ...teacherRow, name: "Teacher B" };
  const { deps, calls } = fixture({ principal: teacher, rows: [existing] });
  const create = await request({ rows: [{ ...teacherRow, name: "Teacher C" }] }, deps);
  const other = await request({ rows: [{ ...teacherRow, pin_hash: "c".repeat(64), name: "Teacher B" }] }, deps);
  assertEquals(create.status, 403);
  assertEquals(other.status, 409);
  assertEquals(calls.some(([kind]) => kind === "rpc"), false);
});

Deno.test("teacher can update only their own PIN while preserving canonical permissions", async () => {
  const own = {
    name: "Teacher A", role: "teacher", pin_hash: "d".repeat(64), pin_salt: "e".repeat(32),
    permissions: { attendance: true, behavior: true, mustChangePin: true, additionalAdmin: false },
    must_change_pin: true,
  };
  const { deps, calls, records } = fixture({ principal: teacher, rows: [own] });
  const next = {
    name: own.name, role: "teacher", pin_hash: "f".repeat(64), pin_salt: "1".repeat(32),
    permissions: { ...own.permissions, mustChangePin: false },
  };
  const response = await request({ rows: [next] }, deps);
  assertEquals(response.status, 200);
  assertEquals(await responseBody(response), {
    ok: true, saved_count: 1, created_count: 0, self_credential_updates: 1, unchanged_count: 0,
  });
  const saved = records.get("Teacher A")!;
  const savedPermissions = saved.permissions as Record<string, unknown>;
  assertEquals(saved.pin_hash, next.pin_hash);
  assertEquals(saved.pin_salt, next.pin_salt);
  assertEquals(savedPermissions.additionalAdmin, false);
  assertEquals(savedPermissions.attendance, true);
  assertEquals(savedPermissions.mustChangePin, false);
  assert(calls.some(([kind]) => kind === "update"));
});

Deno.test("teacher self-PIN update preserves canonical Student Affairs permissions when local cache is older", async () => {
  const own = {
    name: "Teacher A", role: "teacher", pin_hash: "d".repeat(64), pin_salt: "e".repeat(32),
    permissions: { attendance: true, behavior: true, mustChangePin: true, studentAffairs: true, student_affairs_role: "supervisor" },
    must_change_pin: true,
  };
  const { deps, records } = fixture({ principal: teacher, rows: [own] });
  const staleLocal = {
    name: own.name,
    role: "teacher",
    pin_hash: "f".repeat(64),
    pin_salt: "1".repeat(32),
    permissions: { attendance: true, behavior: true, mustChangePin: false },
  };
  const response = await request({ rows: [staleLocal] }, deps);
  assertEquals(response.status, 200);
  const saved = records.get("Teacher A")!;
  const savedPermissions = saved.permissions as Record<string, unknown>;
  assertEquals(savedPermissions.studentAffairs, true);
  assertEquals(savedPermissions.student_affairs_role, "supervisor");
  assertEquals(savedPermissions.attendance, true);
  assertEquals(savedPermissions.mustChangePin, false);
});

Deno.test("teacher cannot modify their own permissions through the credential sync route", async () => {
  const own = {
    name: "Teacher A", role: "teacher", pin_hash: "d".repeat(64), pin_salt: "e".repeat(32),
    permissions: { attendance: true, behavior: true, mustChangePin: true },
  };
  const { deps, calls } = fixture({ principal: teacher, rows: [own] });
  const next = { ...own, pin_hash: "f".repeat(64), pin_salt: "1".repeat(32), permissions: { attendance: false, behavior: true, mustChangePin: false } };
  const response = await request({ rows: [next] }, deps);
  assertEquals(response.status, 409);
  assertEquals(calls.some(([kind]) => kind === "update"), false);
});

Deno.test("an Additional Admin cannot use the teacher self-PIN route", async () => {
  const additional = { ...teacher, type: "admin", adminScope: "additional" };
  const own = {
    name: additional.name, role: "teacher", pin_hash: "d".repeat(64), pin_salt: "e".repeat(32),
    permissions: { attendance: true, behavior: true, additionalAdmin: true, mustChangePin: true },
  };
  const { deps, calls } = fixture({ principal: additional, rows: [own] });
  const response = await request({ rows: [{ ...own, pin_hash: "f".repeat(64), pin_salt: "1".repeat(32), permissions: { ...own.permissions, mustChangePin: false } }] }, deps);
  assertEquals(response.status, 409);
  assertEquals(calls.some(([kind]) => kind === "update"), false);
});

Deno.test("exact retries after partial batch creation are idempotent", async () => {
  const { deps } = fixture({ principal: admin });
  const response = await request({ rows: [teacherRow] }, deps);
  assertEquals(response.status, 200);
  const retry = await request({ rows: [teacherRow] }, deps);
  assertEquals(retry.status, 200);
  assertEquals((await responseBody(retry)).unchanged_count, 1);
});

Deno.test("invalid, elevated, duplicated and secret-bearing account payloads fail before writes", async () => {
  const cases = [
    { ...teacherRow, permissions: { ...teacherRow.permissions, admin: true } },
    { ...teacherRow, permissions: { ...teacherRow.permissions, additionalAdmin: true } },
    { ...teacherRow, permissions: { ...teacherRow.permissions, nested: { api_token: "secret" } } },
    { ...teacherRow, permissions: { ...teacherRow.permissions, studentAffairs: true } },
    { ...teacherRow, extra_secret: "no" },
  ];
  const expectedStatuses = [403, 403, 400, 403, 400];
  for (let index = 0; index < cases.length; index++) {
    const { deps, calls } = fixture({ principal: admin });
    const response = await request({ rows: [cases[index]] }, deps);
    assertEquals(response.status, expectedStatuses[index]);
    assertEquals(calls.some(([kind]) => kind === "rpc" || kind === "update"), false);
  }

  const duplicated = fixture({ principal: admin });
  const response = await request({ rows: [teacherRow, teacherRow] }, duplicated.deps);
  assertEquals(response.status, 400);
  assertEquals(duplicated.calls.some(([kind]) => kind === "rpc"), false);
});

Deno.test("account sync never rewrites an existing account with mismatched credentials or permissions", async () => {
  const existing = { ...teacherRow, permissions: { attendance: false } };
  const { deps, calls } = fixture({ principal: admin, rows: [existing] });
  const changed = { ...teacherRow, pin_hash: "d".repeat(64), pin_salt: "e".repeat(32) };
  const response = await request({ rows: [changed] }, deps);
  assertEquals(response.status, 409);
  assertEquals(calls.some(([kind]) => kind === "rpc" || kind === "update"), false);
});
