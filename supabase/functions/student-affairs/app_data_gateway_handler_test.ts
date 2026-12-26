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
  scopeRevision?: string;
  scopeRevisionSequence?: string[];
  deltaPage?: Record<string, unknown>;
  rpcError?: boolean;
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  let scopeRevisionReads = 0;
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
    db: {
      from(table: string) { calls.push(["from", table]); return query; },
      async rpc(name: string, args?: Record<string, unknown>) {
        calls.push(["rpc", name, args]);
        if (options.rpcError) return { data: null, error: new Error("synthetic RPC failure") };
        if (name === "get_app_sync_scope_revision") {
          const value = options.scopeRevisionSequence?.[scopeRevisionReads++] ?? options.scopeRevision ?? "7";
          return { data: value, error: null };
        }
        if (name === "get_app_sync_change_page") {
          return {
            data: options.deltaPage ?? { next_cursor: "3", has_more: false, changes: [] },
            error: null,
          };
        }
        return { data: null, error: new Error("Unexpected RPC name") };
      },
    },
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

Deno.test("generic settings reads return only safe synchronization keys and exclude admin_pin", async () => {
  const admin = { type: "admin" as const, adminScope: "general" as const, name: "مدير النظام العام", permissions: {} };
  const safeRows = [
    { key: "duty_module", value: true },
    { key: "custom_categories", value: [] },
  ];
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } }, rows: safeRows });
  const response = await request({ table: "school_settings" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, values]) =>
    name === "in" && column === "key" &&
    Array.isArray(values) && values.join() === "duty_module,custom_categories"
  ));
  assertEquals((await body(response)).rows, safeRows);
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


Deno.test("additional administrator without directory grant reads only the signed-in teacher row", async () => {
  const additional = { type: "admin" as const, adminScope: "additional" as const, name: "Tester1", permissions: { students: true } };
  const { deps, calls } = fixture({ principal: additional, rows: [{ name: "Tester1", role: "teacher" }] });
  const response = await request({ table: "teachers" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, value]) =>
    name === "eq" && column === "name" && value === "Tester1"
  ));
  assertEquals((await body(response)).rows, [{ name: "Tester1", role: "teacher" }]);

  const { deps: settingsDeps, calls: settingsCalls } = fixture({
    principal: additional,
    rows: [{ key: "duty_module", value: true }],
  });
  const settings = await request({ table: "school_settings" }, settingsDeps);
  assertEquals(settings.status, 200);
  assert(settingsCalls.some(([name, column, values]) =>
    name === "in" && column === "key" &&
    Array.isArray(values) && values.join() === "duty_module,custom_categories"
  ));
  assert(settingsCalls.some(([name, table]) => name === "from" && table === "school_settings"));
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



Deno.test("additional administrator with duty-management grant can read the schoolwide duty log", async () => {
  const manager = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "Duty Manager",
    permissions: { dutyManagement: true },
  };
  const { deps, calls } = fixture({
    principal: manager,
    session: { principal: { type: "admin", name: manager.name } },
    rows: [{ id: "other", class_name: "9/1", reported_by: "Teacher B" }],
  });
  const response = await request({ table: "duty_reports" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, table]) => name === "from" && table === "duty_reports"));
  assertEquals(calls.some(([name, column]) => name === "eq" && column === "reported_by"), false);
  assertEquals((await body(response)).rows.length, 1);
});


Deno.test("duty-assigned teachers read only their own duty reports through the app-session gateway", async () => {
  const reporters = [
    {
      type: "teacher" as const,
      name: "Teacher A",
      permissions: { duty: true, dutyToday: false },
    },
    {
      type: "teacher" as const,
      name: "Teacher B",
      permissions: { duty: false, dutyToday: true },
    },
  ];
  for (const principal of reporters) {
    const ownRow = {
      id: principal.name,
      class_name: "9/1",
      reported_by: principal.name,
    };
    const { deps, calls } = fixture({
      principal,
      session: { principal: { type: "teacher", name: principal.name } },
      rows: [ownRow],
    });
    const response = await request({ table: "duty_reports" }, deps);
    assertEquals(response.status, 200);
    assert(calls.some(([name, column, value]) =>
      name === "eq" && column === "reported_by" && value === principal.name
    ));
    assertEquals((await body(response)).rows, [ownRow]);
  }
});

Deno.test("additional administrator without duty-management grant and custom viewer cannot read the duty log", async () => {
  const principals = [
    {
      type: "admin" as const,
      adminScope: "additional" as const,
      name: "No Duty Grant",
      permissions: { admin: true, dutyManagement: false },
    },
    { type: "custom" as const, name: "Custom Viewer", permissions: { duty: true } },
  ];
  for (const principal of principals) {
    const { deps, calls } = fixture({
      principal,
      session: { principal: { type: principal.type, name: principal.name } },
    });
    const response = await request({ table: "duty_reports" }, deps);
    assertEquals(response.status, 403);
    assertEquals(calls.some(([name, table]) => name === "from" && table === "duty_reports"), false);
  }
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

Deno.test("authorized teacher-directory requests return safe staff metadata without PIN material", async () => {
  const directoryAdmin = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "Directory Admin",
    permissions: { teachers: true },
  };
  const { deps, calls } = fixture({
    principal: directoryAdmin,
    session: { principal: { type: "admin", name: directoryAdmin.name } },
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

Deno.test("teacher-directory flag is limited to teachers and denied without an explicit directory grant", async () => {
  const wrongTable = fixture();
  const wrongTableResponse = await request({ table: "students", teacher_directory: true }, wrongTable.deps);
  assertEquals(wrongTableResponse.status, 400);
  assertEquals(wrongTable.calls.some(([name]) => name === "from"), false);

  const ordinaryTeacher = fixture();
  const denied = await request({ table: "teachers", teacher_directory: true }, ordinaryTeacher.deps);
  assertEquals(denied.status, 403);
  assertEquals(ordinaryTeacher.calls.some(([name]) => name === "from"), false);
});

Deno.test("ordinary teacher directory reads are filtered to the signed-in account", async () => {
  const { deps, calls } = fixture({ rows: [{ name: "Teacher A", role: "teacher", permissions: { duty: true } }] });
  const response = await request({ table: "teachers" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, value]) => name === "eq" && column === "name" && value === "Teacher A"));
});

Deno.test("delegated administrators receive only their own teacher row unless directory scope is explicitly requested", async () => {
  const directoryAdmin = {
    type: "admin" as const,
    adminScope: "additional" as const,
    name: "Directory Admin",
    permissions: { teachers: true },
  };
  const { deps, calls } = fixture({
    principal: directoryAdmin,
    session: { principal: { type: "admin", name: directoryAdmin.name } },
    // The fixture returns rows without applying query filters; keep only the
    // matching row here and assert that the handler adds the server-side filter.
    rows: [
      { name: "Directory Admin", role: "teacher", permissions: { teachers: true } },
    ],
  });
  const response = await request({ table: "teachers", limit: 1 }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, value]) =>
    name === "eq" && column === "name" && value === "Directory Admin"
  ));
  assertEquals((await body(response)).rows, [
    { name: "Directory Admin", role: "teacher", permissions: { teachers: true } },
  ]);
});

Deno.test("general administrator must explicitly request the safe teacher directory", async () => {
  const admin = {
    type: "admin" as const,
    adminScope: "general" as const,
    name: "مدير النظام العام",
    permissions: {},
  };
  const { deps, calls } = fixture({
    principal: admin,
    session: { principal: { type: "admin", name: admin.name } },
    rows: [],
  });
  const response = await request({ table: "teachers", limit: 1 }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, value]) =>
    name === "eq" && column === "name" && value === "مدير النظام العام"
  ));
  assertEquals((await body(response)).rows, []);
});

Deno.test("generic school-settings reads are restricted to non-credential synchronization keys", async () => {
  const { deps, calls } = fixture({
    rows: [
      { key: "duty_module", value: {} },
      { key: "custom_categories", value: [] },
    ],
  });
  const response = await request({ table: "school_settings" }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([name, column, values]) =>
    name === "in" && column === "key" &&
    Array.isArray(values) && values.join() === "duty_module,custom_categories"
  ));
});


Deno.test("incremental attendance delta removes a moved record without returning its unauthorized destination row", async () => {
  const { deps, calls } = fixture({
    scope: { allowedClasses: ["5/1"], allowedAttendanceClasses: ["5/1"], allowedBehaviorClasses: [] },
    scopeRevision: "12",
    rows: [{
      id: 41,
      record_key: "new-key-outside",
      date_str: "2026-12-26",
      class_name: "6/1",
      period: 1,
      teacher_name: "Teacher A",
      records: { Student: "absent" },
      updated_at: "2026-12-26T08:00:00Z",
    }],
    deltaPage: {
      next_cursor: "9",
      has_more: false,
      changes: [{
        change_id: "9",
        operation: "UPDATE",
        row_id: "41",
        old_record_key: "old-key-in-scope",
        new_record_key: "new-key-outside",
        old_class_name: "5/1",
        new_class_name: "6/1",
      }],
    },
  });
  const response = await request({
    table: "attendance",
    sync_delta: true,
    after_id: "4",
    through_id: "9",
    expected_scope_revision: "12",
    limit: 100,
  }, deps);
  assertEquals(response.status, 200);
  assertEquals(await body(response), {
    sync_delta: true,
    table: "attendance",
    rows: [],
    deleted_record_keys: ["old-key-in-scope"],
    next_cursor: "9",
    has_more: false,
    scope_revision: "12",
  });
  assert(calls.some(([kind, name]) => kind === "rpc" && name === "get_app_sync_scope_revision"));
  assert(calls.some(([kind, name, args]) =>
    kind === "rpc" && name === "get_app_sync_change_page" &&
    (args as Record<string, unknown>)?.p_allowed_classes?.toString() === "5/1"
  ));
});

Deno.test("incremental student transfer returns the old-scope removal and only the currently authorized roster row", async () => {
  const { deps } = fixture({
    scope: { allowedClasses: ["5/1", "6/1"] },
    scopeRevision: "15",
    rows: [{ id: 52, class_name: "6/1", student_name: "Student After Transfer" }],
    deltaPage: {
      next_cursor: "20",
      has_more: false,
      changes: [{
        change_id: "20",
        operation: "UPDATE",
        row_id: "52",
        old_class_name: "5/1",
        new_class_name: "6/1",
        old_student_name: "Student Before Transfer",
        new_student_name: "Student After Transfer",
      }],
    },
  });
  const response = await request({
    table: "students",
    sync_delta: true,
    after_id: "19",
    through_id: "20",
    expected_scope_revision: "15",
    limit: 50,
  }, deps);
  assertEquals(response.status, 200);
  assertEquals(await body(response), {
    sync_delta: true,
    table: "students",
    rows: [{ class_name: "6/1", student_name: "Student After Transfer" }],
    removed: [{ class_name: "5/1", student_name: "Student Before Transfer" }],
    next_cursor: "20",
    has_more: false,
    scope_revision: "15",
  });
});

Deno.test("scope revision mismatch stops the delta before reading any changed school rows", async () => {
  const { deps, calls } = fixture({
    scope: { allowedClasses: ["5/1"] },
    scopeRevision: "13",
    rows: [{ id: 41, class_name: "5/1", student_name: "Must not be read" }],
  });
  const response = await request({
    table: "students",
    sync_delta: true,
    after_id: "4",
    through_id: "9",
    expected_scope_revision: "12",
    limit: 100,
  }, deps);
  assertEquals(response.status, 409);
  assertEquals(await body(response), { error: "APP_SYNC_SCOPE_CHANGED", scope_revision: "13" });
  assertEquals(calls.some(([kind, table]) => kind === "from" && table === "students"), false);
  assertEquals(calls.some(([kind, name]) => kind === "rpc" && name === "get_app_sync_change_page"), false);
});

Deno.test("invalid delta cursors and unsupported tables are rejected before RPC access", async () => {
  const { deps, calls } = fixture();
  const invalid = await request({
    table: "students",
    sync_delta: true,
    after_id: "-1",
    through_id: "9",
    expected_scope_revision: "7",
  }, deps);
  const unsupported = await request({
    table: "classes",
    sync_delta: true,
    after_id: "1",
    through_id: "9",
    expected_scope_revision: "7",
  }, deps);
  assertEquals(invalid.status, 400);
  assertEquals(unsupported.status, 400);
  assertEquals(calls.some(([kind]) => kind === "rpc"), false);
});

Deno.test("empty server scope requests an authoritative full refresh instead of merging an empty delta", async () => {
  const { deps, calls } = fixture({
    scope: { allowedClasses: [], allowedAttendanceClasses: [], allowedBehaviorClasses: [] },
    scopeRevision: "18",
  });
  const response = await request({
    table: "behaviors",
    sync_delta: true,
    after_id: "40",
    through_id: "50",
    expected_scope_revision: "18",
  }, deps);
  assertEquals(response.status, 409);
  assertEquals(await body(response), {
    error: "APP_SYNC_SCOPE_CHANGED",
    scope_revision: "18",
  });
  assertEquals(calls.some(([kind, name]) => kind === "rpc" && name === "get_app_sync_change_page"), false);
});

Deno.test("delta requests without a current app session cannot call the internal change feed", async () => {
  const { deps, calls } = fixture({ session: null });
  const response = await request({
    table: "attendance",
    sync_delta: true,
    after_id: "0",
    through_id: "9",
    expected_scope_revision: "7",
  }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.some(([kind]) => kind === "rpc"), false);
});


Deno.test("scope revision is rechecked after current rows are resolved and before any row is returned", async () => {
  const { deps, calls } = fixture({
    scope: { allowedClasses: ["5/1"] },
    scopeRevisionSequence: ["12", "13"],
    rows: [{ id: 90, class_name: "5/1", student_name: "Must not be returned after revocation" }],
    deltaPage: {
      next_cursor: "9",
      has_more: false,
      changes: [{
        change_id: "9",
        operation: "INSERT",
        row_id: "90",
        new_class_name: "5/1",
        new_student_name: "Must not be returned after revocation",
      }],
    },
  });
  const response = await request({
    table: "students",
    sync_delta: true,
    after_id: "4",
    through_id: "9",
    expected_scope_revision: "12",
    limit: 100,
  }, deps);
  assertEquals(response.status, 409);
  assertEquals(await body(response), { error: "APP_SYNC_SCOPE_CHANGED", scope_revision: "13" });
  assertEquals(calls.filter(([kind, name]) => kind === "rpc" && name === "get_app_sync_scope_revision").length, 2);
});


Deno.test("expired delta cursor after retention pruning requires a complete table refresh", async () => {
  const { deps } = fixture({
    scope: { allowedClasses: ["5/1"] },
    scopeRevision: "19",
    deltaPage: {
      reset_required: true,
      purged_through_id: "100",
      next_cursor: "3",
      has_more: false,
      changes: [],
    },
  });
  const response = await request({
    table: "attendance",
    sync_delta: true,
    after_id: "3",
    through_id: "120",
    expected_scope_revision: "19",
    limit: 500,
  }, deps);
  assertEquals(response.status, 409);
  assertEquals(await body(response), {
    error: "APP_SYNC_CURSOR_INVALID",
    purged_through_id: "100",
    scope_revision: "19",
  });
});
