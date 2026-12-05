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
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const data = options.rows ?? [{ class_name: "5/1", student_name: "Student A", pin_hash: "never-return" }];
  let selectedRows = [...data];
  const query: any = {
    select(value: string) { calls.push(["select", value]); return this; },
    eq(...args: unknown[]) {
      calls.push(["eq", ...args]);
      const [column, value] = args as [string, unknown];
      selectedRows = selectedRows.filter(row => row[column] === value);
      return this;
    },
    in(...args: unknown[]) {
      calls.push(["in", ...args]);
      const [column, values] = args as [string, unknown[]];
      selectedRows = selectedRows.filter(row => values.includes(row[column]));
      return this;
    },
    neq(...args: unknown[]) {
      calls.push(["neq", ...args]);
      const [column, value] = args as [string, unknown];
      selectedRows = selectedRows.filter(row => row[column] !== value);
      return this;
    },
    gte(...args: unknown[]) { calls.push(["gte", ...args]); return this; },
    lte(...args: unknown[]) { calls.push(["lte", ...args]); return this; },
    order(...args: unknown[]) { calls.push(["order", ...args]); return this; },
    async range(...args: unknown[]) { calls.push(["range", ...args]); return { data: selectedRows, error: null }; },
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

Deno.test("general and delegated full administrators read school records with an unbounded empty scope", async () => {
  const principals: AppDataPrincipal[] = [
    { type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: {} },
    { type: "teacher", name: "Delegated Admin", permissions: { admin: true, additionalAdmin: false } },
  ];
  const datasets: Array<[string, Record<string, unknown>]> = [
    ["students", { class_name: "9/1", student_name: "Student A" }],
    ["attendance", { record_key: "attendance-admin", date_str: "2026-12-04", class_name: "9/1", period: 1, teacher_name: "Teacher A", records: { "Student A": "absent" }, updated_at: "2026-12-04T08:00:00Z" }],
    ["behaviors", { record_key: "behavior-admin", date_str: "2026-12-04", class_name: "9/1", period: 1, teacher_name: "Teacher A", records: { "Student A": ["late"] }, updated_at: "2026-12-04T08:00:00Z" }],
  ];
  for (const principal of principals) {
    for (const [table, row] of datasets) {
      const { deps, calls } = fixture({
        principal,
        session: { principal: { type: principal.type, name: principal.name } },
        scope: { allowedClasses: [], allowedAttendanceClasses: [], allowedBehaviorClasses: [] },
        rows: [row],
      });
      const response = await request({ table }, deps);
      assertEquals(response.status, 200, principal.name + " must read " + table);
      assertEquals((await body(response)).rows, [row]);
      assert(calls.some(([name, value]) => name === "from" && value === table),
        principal.name + " must reach the protected " + table + " table");
      assertEquals(calls.some(([name, column]) => name === "in" && column === "class_name"), false,
        "An unbounded administrator must not receive an empty-class filter");
    }
  }
});

Deno.test("general administrator reads all non-secret settings but never the admin PIN verifier", async () => {
  const admin = { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام", permissions: {} };
  const rows = [
    { key: "duty_module", value: true },
    { key: "custom_categories", value: ["تصنيف"] },
    { key: "school_calendar", value: { enabled: true } },
    { key: "admin_pin", value: { hash: "never-expose", salt: "never-expose" } },
  ];
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } }, rows });
  const response = await request({ table: "school_settings" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, value]) => name === "neq" && column === "key" && value === "admin_pin"));
  assertEquals(calls.some(([name, column]) => name === "in" && column === "key"), false);
  assertEquals((await body(response)).rows, rows.slice(0, 3));
});

Deno.test("date and pagination validation reject malformed requests before database reads", async () => {
  const { deps, calls } = fixture();
  const badDate = await request({ table: "attendance", from_date: "2026-02-31" }, deps);
  const badLimit = await request({ table: "students", limit: 501 }, deps);
  assertEquals(badDate.status, 400);
  assertEquals(badLimit.status, 400);
  assertEquals(calls.some(([name]) => name === "from"), false);
});


Deno.test("HTTP gateway enforces explicit teacher attendance and behavior revocations", async () => {
  const restricted = { ...teacher, permissions: { attendance: false, behavior: false } };

  const attendance = fixture({ principal: restricted });
  const attendanceResponse = await request({ table: "attendance" }, attendance.deps);
  assertEquals(attendanceResponse.status, 403);
  assertEquals(attendance.calls.some(([kind, table]) => kind === "from" && table === "attendance"), false);

  const behavior = fixture({ principal: restricted });
  const behaviorResponse = await request({ table: "behaviors" }, behavior.deps);
  assertEquals(behaviorResponse.status, 403);
  assertEquals(behavior.calls.some(([kind, table]) => kind === "from" && table === "behaviors"), false);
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
  const full = fixture({ rows: [{ class_name: "5/1", student_name: "A" }] });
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

  const { deps: settingsDeps, calls: settingsCalls } = fixture({ principal: additional });
  const settings = await request({ table: "school_settings" }, settingsDeps);
  assertEquals(settings.status, 403);
  assertEquals(settingsCalls.some(([name]) => name === "from"), false);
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


Deno.test("regular teacher directory reads retain the own profile but minimize other permission metadata", async () => {
  const { deps, calls } = fixture({
    rows: [
      {
        name: "Teacher A", role: "teacher",
        permissions: { category: "علوم", dutyDay: "Sunday", studentAffairs: true },
        pin_hash: "never", pin_salt: "never",
      },
      {
        name: "Teacher B", role: "teacher",
        permissions: {
          category: "رياضيات", dutyDay: "Monday", admin: true, additionalAdmin: true,
          teachers: true, users: true, studentAffairs: true, reserve: true,
        },
        pin_hash: "never", pin_salt: "never",
      },
    ],
  });
  const response = await request({ table: "teachers" }, deps);
  assertEquals(response.status, 200);
  assertEquals((await body(response)).rows, [
    { name: "Teacher A", role: "teacher", permissions: { category: "علوم", dutyDay: "Sunday", studentAffairs: true } },
    { name: "Teacher B", role: "teacher", permissions: { category: "رياضيات", dutyDay: "Monday" } },
  ]);
  assertEquals(calls.some(([name, column]) => name === "eq" && column === "name"), false);
});

Deno.test("authorized Additional Admin teacher-directory reads retain the granted management profile", async () => {
  const additional = {
    type: "admin" as const, adminScope: "additional" as const,
    name: "Additional Admin", permissions: { teachers: true },
  };
  const { deps } = fixture({
    principal: additional,
    session: { principal: { type: "admin", name: additional.name } },
    rows: [{
      name: "Teacher B", role: "teacher",
      permissions: { category: "رياضيات", admin: true, additionalAdmin: true, reserve: true },
      pin_hash: "never", pin_salt: "never",
    }],
  });
  const response = await request({ table: "teachers" }, deps);
  assertEquals(response.status, 200);
  assertEquals((await body(response)).rows, [{
    name: "Teacher B", role: "teacher",
    permissions: { category: "رياضيات", admin: true, additionalAdmin: true, reserve: true },
  }]);
});

Deno.test("delegated full administrators remain limited to non-secret app-shell settings", async () => {
  const delegated = {
    type: "teacher" as const,
    name: "Delegated Admin",
    permissions: { admin: true, additionalAdmin: false },
  };
  const rows = [
    { key: "duty_module", value: { periods: [] } },
    { key: "custom_categories", value: ["علوم"] },
    { key: "admin_pin", value: { hash: "never", salt: "never" } },
    { key: "private_school_setting", value: { internal_token: "never" } },
  ];
  const { deps, calls } = fixture({
    principal: delegated,
    session: { principal: { type: "teacher", name: delegated.name } },
    rows,
  });
  const response = await request({ table: "school_settings" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, values]) => name === "in" && column === "key" &&
    Array.isArray(values) && values.join(",") === "duty_module,custom_categories"));
  assertEquals((await body(response)).rows, rows.slice(0, 2));
});

Deno.test("regular app sessions read only duty and category settings, never administrator PIN values", async () => {
  const { deps, calls } = fixture({
    rows: [
      { key: "duty_module", value: { periods: [] } },
      { key: "custom_categories", value: ["علوم"] },
      { key: "admin_pin", value: { hash: "never", salt: "never" } },
    ],
  });
  const response = await request({ table: "school_settings" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, values]) => name === "in" && column === "key" &&
    Array.isArray(values) && values.join(",") === "duty_module,custom_categories"));
  assertEquals((await body(response)).rows, [
    { key: "duty_module", value: { periods: [] } },
    { key: "custom_categories", value: ["علوم"] },
  ]);
});
