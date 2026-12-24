import { assertEquals, assert } from "jsr:@std/assert";
import { handleAppDataGatewayRead } from "./app_data_gateway_handler.ts";
import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const teacher = { type: "teacher" as const, name: "Teacher A", permissions: { attendance: true, behavior: false } };
const session = { principal: { type: "teacher", name: "Teacher A" } };

function fixture(options: {
  session?: typeof session | null;
  principal?: AppDataPrincipal | null;
  scope?: { allowedClasses: string[]; allowedAttendanceClasses?: string[]; allowedBehaviorClasses?: string[] };
  rows?: Record<string, unknown>[];
  classes?: Record<string, unknown>[];
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const data = options.rows ?? [{ class_name: "5/1", student_name: "Student A", pin_hash: "never-return" }];
  const query: any = {
    select(value: string) { calls.push(["select", value]); return this; },
    eq(...args: unknown[]) { calls.push(["eq", ...args]); return this; },
    in(...args: unknown[]) { calls.push(["in", ...args]); return this; },
    neq(...args: unknown[]) { calls.push(["neq", ...args]); return this; },
    gte(...args: unknown[]) { calls.push(["gte", ...args]); return this; },
    lte(...args: unknown[]) { calls.push(["lte", ...args]); return this; },
    order(...args: unknown[]) { calls.push(["order", ...args]); return this; },
    async range(...args: unknown[]) {
      calls.push(["range", ...args]);
      return { data: args[0] === 0 && args[1] === 999 ? (options.classes ?? [{ name: "5/1" }, { name: "6/1" }]) : data, error: null };
    },
  };
  const deps = {
    headers,
    db: { from(table: string) { calls.push(["from", table]); return query; } },
    async readSession(_authorization: string | null) { return options.session === undefined ? session : options.session; },
    async currentPrincipal(_type: string, _name: string) { return options.principal === undefined ? teacher : options.principal; },
    async resolveScope() { return options.scope ?? { allowedClasses: ["5/1"] }; },
  };
  return { deps, calls };
}
async function request(body: Record<string, unknown>, deps: any, authorization = "Bearer " + "a".repeat(64)) {
  return await handleAppDataGatewayRead(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(body),
  }), body, deps);
}
async function body(response: Response) { return await response.json(); }

Deno.test("HTTP handler rejects missing or expired app sessions before querying data", async () => {
  const { deps, calls } = fixture({ session: null });
  const response = await request({ table: "students" }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.some(([name]) => name === "from"), false);
});

Deno.test("HTTP handler rejects a session when the current principal no longer exists", async () => {
  const { deps, calls } = fixture({ principal: null });
  const response = await request({ table: "students" }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.some(([name]) => name === "from"), false);
});

Deno.test("teacher student reads add server-derived class filters before pagination", async () => {
  const { deps, calls } = fixture();
  const response = await request({ table: "students", limit: 50 }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, values]) => name === "in" && column === "class_name" && Array.isArray(values) && values.join() === "5/1"));
  assert(calls.some(([name, from, to]) => name === "range" && from === 0 && to === 49));
  assertEquals((await body(response)).rows, [{ class_name: "5/1", student_name: "Student A" }]);
});

Deno.test("teacher cannot request a class outside the server-derived scope", async () => {
  const { deps, calls } = fixture();
  const response = await request({ table: "students", class_name: "6/1" }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([name]) => name === "from"), false);
});

Deno.test("attendance and behavior use separate server-side class grants", async () => {
  const { deps: attendanceDeps, calls: attendanceCalls } = fixture({
    scope: { allowedClasses: ["5/1"], allowedAttendanceClasses: ["7/1"], allowedBehaviorClasses: [] },
  });
  const attendanceResponse = await request({ table: "attendance" }, attendanceDeps);
  assertEquals(attendanceResponse.status, 200);
  assert(attendanceCalls.some(([name, column, values]) => name === "in" && column === "class_name" && Array.isArray(values) && values.join() === "7/1"));

  const { deps: behaviorDeps, calls: behaviorCalls } = fixture({
    scope: { allowedClasses: ["5/1"], allowedAttendanceClasses: ["7/1"], allowedBehaviorClasses: [] },
  });
  const behaviorResponse = await request({ table: "behaviors" }, behaviorDeps);
  assertEquals(behaviorResponse.status, 200);
  assertEquals(await body(behaviorResponse), { rows: [], next_offset: null });
  assertEquals(behaviorCalls.some(([name]) => name === "from"), false);
});

Deno.test("admin settings query excludes admin_pin before data is returned", async () => {
  const admin = { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام", permissions: {} };
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } }, rows: [{ key: "duty_module", value: true }] });
  const response = await request({ table: "school_settings" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, keys]) => name === "in" && column === "key" &&
    Array.isArray(keys) && keys.join() === "duty_module,custom_categories"));
  assertEquals((await body(response)).rows, [{ key: "duty_module", value: true }]);
});

Deno.test("date and pagination validation reject malformed requests before database reads", async () => {
  const { deps, calls } = fixture();
  const badDate = await request({ table: "attendance", from_date: "2026-02-31" }, deps);
  const badLimit = await request({ table: "students", limit: 501 }, deps);
  assertEquals(badDate.status, 400);
  assertEquals(badLimit.status, 400);
  assertEquals(calls.some(([name]) => name === "from"), false);
});


Deno.test("teacher attendance and behavior reads ignore legacy per-teacher deny flags", async () => {
  const restricted = { ...teacher, permissions: { attendance: false, behavior: false } };
  const attendance = fixture({ principal: restricted });
  const attendanceResponse = await request({ table: "attendance" }, attendance.deps);
  assertEquals(attendanceResponse.status, 200);
  assert(attendance.calls.some(([kind, table]) => kind === "from" && table === "attendance"));

  const behavior = fixture({ principal: restricted });
  const behaviorResponse = await request({ table: "behaviors" }, behavior.deps);
  assertEquals(behaviorResponse.status, 200);
  assert(behavior.calls.some(([kind, table]) => kind === "from" && table === "behaviors"));
});

Deno.test("valid date bounds are applied server-side before the result page is read", async () => {
  const { deps, calls } = fixture({ rows: [{ record_key: "r1", date_str: "2026-10-05", class_name: "5/1" }] });
  const response = await request({ table: "attendance", from_date: "2026-10-01", to_date: "2026-10-31" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, value]) => name === "gte" && column === "date_str" && value === "2026-10-01"));
  assert(calls.some(([name, column, value]) => name === "lte" && column === "date_str" && value === "2026-10-31"));
});

Deno.test("requested in-scope class is combined with the server-derived scope filter", async () => {
  const { deps, calls } = fixture();
  const response = await request({ table: "students", class_name: "5/1" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, value]) => name === "eq" && column === "class_name" && value === "5/1"));
  assert(calls.some(([name, column, values]) => name === "in" && column === "class_name" && Array.isArray(values) && values.includes("5/1")));
});

Deno.test("full page returns a continuation offset while a short page ends pagination", async () => {
  const full = fixture({ rows: [{ student_name: "A" }] });
  const fullResponse = await request({ table: "students", offset: 20, limit: 1 }, full.deps);
  assertEquals((await body(fullResponse)).next_offset, 21);

  const short = fixture({ rows: [] });
  const shortResponse = await request({ table: "students", offset: 20, limit: 1 }, short.deps);
  assertEquals((await body(shortResponse)).next_offset, null);
});


Deno.test("additional administrator reads only explicitly granted gateway tables", async () => {
  const additional = { type: "admin" as const, adminScope: "additional" as const, name: "Tester1", permissions: { teachers: true, students: true } };
  const { deps, calls } = fixture({ principal: additional, rows: [{ name: "Teacher B", role: "teacher" }] });
  const response = await request({ table: "teachers" }, deps);
  assertEquals(response.status, 200);
  assertEquals(calls.some(([name, column]) => name === "eq" && column === "name"), false);

  const { deps: settingsDeps, calls: settingsCalls } = fixture({
    principal: additional,
    rows: [{ key: "duty_module", value: { enabled: true, pin_secret: "never-return" } }],
  });
  const settings = await request({ table: "school_settings" }, settingsDeps);
  assertEquals(settings.status, 200);
  assert(settingsCalls.some(([name, column, keys]) => name === "in" && column === "key" &&
    Array.isArray(keys) && keys.join() === "duty_module,custom_categories"));
  assertEquals((await body(settings)).rows, [{ key: "duty_module", value: { enabled: true } }]);
});

Deno.test("duty management reads schoolwide logs while daily-duty reporters are filtered to their own submissions", async () => {
  const reporter = { type: "teacher" as const, name: "Teacher A", permissions: { duty: true, dutyToday: false } };
  const own = fixture({ principal: reporter, rows: [{ id: "own", class_name: "9/1", reported_by: "Teacher A" }] });
  const ownResponse = await request({ table: "duty_reports" }, own.deps);
  assertEquals(ownResponse.status, 200);
  assert(own.calls.some(([name, column, value]) => name === "eq" && column === "reported_by" && value === "Teacher A"));
  assertEquals(own.calls.some(([name, column]) => name === "in" && column === "class_name"), false);

  const manager = { ...reporter, permissions: { dutyManagement: true } };
  const all = fixture({ principal: manager, rows: [{ id: "other", class_name: "9/1", reported_by: "Teacher B" }] });
  const allResponse = await request({ table: "duty_reports" }, all.deps);
  assertEquals(allResponse.status, 200);
  assertEquals(all.calls.some(([name, column]) => name === "eq" && column === "reported_by"), false);
  assertEquals(all.calls.some(([name, column]) => name === "in" && column === "class_name"), false);
});


Deno.test("empty server-derived class scope returns an empty page without querying private records", async () => {
  for (const table of ["students", "attendance", "behaviors"]) {
    const { deps, calls } = fixture({ scope: { allowedClasses: [], allowedAttendanceClasses: [], allowedBehaviorClasses: [] } });
    const response = await request({ table }, deps);
    assertEquals(response.status, 200);
    assertEquals(await body(response), { rows: [], next_offset: null });
    assertEquals(calls.some(([name]) => name === "from"), false);
  }
});

Deno.test("admin-records-center read uses server class directory and grants only read access", async () => {
  const additional = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "Records Center Admin",
    permissions: { canViewAdminRecords: true },
  };
  const { deps, calls } = fixture({
    principal: additional,
    rows: [{ class_name: "6/1", student_name: "Student B" }],
    classes: [{ name: "5/1" }, { name: "6/1" }],
  });
  const response = await request({ table: "students", admin_records_center: true }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, table]) => name === "from" && table === "classes"));
  assert(calls.some(([name, column, values]) => name === "in" && column === "class_name" &&
    Array.isArray(values) && values.join() === "5/1,6/1"));
  assertEquals((await body(response)).rows, [{ class_name: "6/1", student_name: "Student B" }]);
});

Deno.test("admin-records-center flag without the current permission is rejected before reading", async () => {
  const additional = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "No Records Grant",
    permissions: { students: true, attendance: true, behavior: true },
  };
  const { deps, calls } = fixture({ principal: additional });
  const response = await request({ table: "attendance", admin_records_center: true }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([name, table]) => name === "from" && table === "attendance"), false);
});

Deno.test("admin-records-center flag cannot be used for unrelated data routes", async () => {
  const additional = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "Records Center Admin",
    permissions: { canViewAdminRecords: true },
  };
  const { deps, calls } = fixture({ principal: additional });
  const response = await request({ table: "duty_reports", admin_records_center: true }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([name]) => name === "from"), false);
});


Deno.test("general administrator reads schoolwide students, attendance, and behavior records", async () => {
  const admin = {
    type: "admin" as const,
    adminScope: "general" as const,
    name: "مدير النظام العام",
    permissions: {},
  };
  for (const table of ["students", "attendance", "behaviors"]) {
    const { deps, calls } = fixture({
      principal: admin,
      session: { principal: { type: "admin", name: admin.name } },
      classes: [{ name: "5/1" }, { name: "6/1" }],
      rows: [{ class_name: "5/1", student_name: "Student A", record_key: "record-1", teacher_name: "Teacher A", records: {} }],
    });
    const response = await request({ table }, deps);
    assertEquals(response.status, 200);
    assert(calls.some(([name, source]) => name === "from" && source === "classes"),
      "general administrator must resolve the school class directory");
    assert(calls.some(([name, source]) => name === "from" && source === table),
      `general administrator must query ${table} after resolving the class directory`);
    assertEquals((await body(response)).rows.length, 1);
  }
});


Deno.test("authenticated teacher directory returns all staff metadata without PIN verifiers", async () => {
  const directoryAdmin = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "Directory Admin",
    permissions: { teachers: true },
  };
  const { deps, calls } = fixture({
    principal: directoryAdmin,
    rows: [
      { name: "Teacher A", role: "teacher", pin_hash: "never-return", pin_salt: "never-return", permissions: { duty: true, refresh_token: "never-return" } },
      { name: "Teacher B", role: "teacher", pin_hash: "never-return", pin_salt: "never-return", permissions: { attendance: true } },
    ],
  });
  const response = await request({ table: "teachers", teacher_directory: true }, deps);
  assertEquals(response.status, 200);
  assertEquals(calls.some(([name, column]) => name === "eq" && column === "name"), false);
  assertEquals((await body(response)).rows, [
    { name: "Teacher A", role: "teacher", permissions: { duty: true } },
    { name: "Teacher B", role: "teacher", permissions: { attendance: true } },
  ]);
});

Deno.test("teacher directory flag is accepted only for the teachers table", async () => {
  const { deps, calls } = fixture();
  const response = await request({ table: "students", teacher_directory: true }, deps);
  assertEquals(response.status, 400);
  assertEquals(calls.some(([name]) => name === "from"), false);
});

Deno.test("ordinary teachers cannot request the full staff directory", async () => {
  const { deps, calls } = fixture({ principal: teacher });
  const response = await request({ table: "teachers", teacher_directory: true }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([name]) => name === "from"), false);
});

Deno.test("an additional administrator without teacher-management scope reads only their own record", async () => {
  const additional = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "Limited Admin",
    permissions: { duty: true },
  };
  const { deps, calls } = fixture({
    principal: additional,
    rows: [{ name: "Limited Admin", role: "teacher", pin_hash: "never-return", pin_salt: "never-return", permissions: { duty: true } }],
  });
  const response = await request({ table: "teachers" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, value]) => name === "eq" && column === "name" && value === "Limited Admin"));
  assertEquals((await body(response)).rows, [{ name: "Limited Admin", role: "teacher", permissions: { duty: true } }]);
});

Deno.test("ordinary teachers cannot request the full staff directory", async () => {
  const { deps, calls } = fixture({ principal: teacher });
  const response = await request({ table: "teachers", teacher_directory: true }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([name]) => name === "from"), false);
});

Deno.test("limited teacher reads return only their own credential-free staff record", async () => {
  const { deps, calls } = fixture({
    principal: teacher,
    rows: [{ name: "Teacher A", role: "teacher", pin_hash: "never-return", pin_salt: "never-return", permissions: { category: "علوم", duty: true } }],
  });
  const response = await request({ table: "teachers" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, value]) => name === "eq" && column === "name" && value === "Teacher A"));
  assertEquals((await body(response)).rows, [
    { name: "Teacher A", role: "teacher", permissions: { category: "علوم", duty: true } },
  ]);
});

Deno.test("authenticated settings reads query only safe operational keys and never return admin_pin", async () => {
  const { deps, calls } = fixture({
    rows: [
      { key: "duty_module", value: { enabled: true, token_secret: "never-return" } },
      { key: "admin_pin", value: { hash: "never-return", salt: "never-return" } },
    ],
  });
  const response = await request({ table: "school_settings" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, keys]) => name === "in" && column === "key" &&
    Array.isArray(keys) && keys.join() === "duty_module,custom_categories"));
  assertEquals((await body(response)).rows, [{ key: "duty_module", value: { enabled: true } }]);
});

Deno.test("malformed teacher-directory flags are rejected before data access", async () => {
  const { deps, calls } = fixture();
  const response = await request({ table: "teachers", teacher_directory: "yes" as unknown as boolean }, deps);
  assertEquals(response.status, 400);
  assertEquals(calls.some(([name]) => name === "from"), false);
});


Deno.test("ordinary authenticated principals receive one server-side safe-settings key filter", async () => {
  const { deps, calls } = fixture({
    rows: [{ key: "duty_module", value: { enabled: true } }],
  });
  const response = await request({ table: "school_settings" }, deps);
  assertEquals(response.status, 200);
  const filters = calls.filter(([name, column]) => name === "in" && column === "key");
  assertEquals(filters.length, 1);
  assertEquals(filters[0][2], ["duty_module", "custom_categories"]);
  assertEquals((await body(response)).rows, [{ key: "duty_module", value: { enabled: true } }]);
});
