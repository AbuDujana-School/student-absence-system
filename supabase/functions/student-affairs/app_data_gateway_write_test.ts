import { assertEquals, assert } from "jsr:@std/assert";
import { handleAppDataGatewayWrite } from "./app_data_gateway_write.ts";
import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const teacher: AppDataPrincipal = { type: "teacher", name: "Teacher A", permissions: { attendance: true, behavior: false } };
const admin: AppDataPrincipal = { type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: {} };

function fixture(options: {
  session?: { principal: { type: string; name: string } } | null;
  principal?: AppDataPrincipal | null;
  scope?: { allowedClasses: string[]; allowedAttendanceClasses?: string[]; allowedBehaviorClasses?: string[] };
  dbError?: unknown;
  teachers?: Record<string, unknown>[];
  dutyReports?: Record<string, unknown>[];
  dutyModule?: Record<string, unknown> | null;
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const session = options.session === undefined
    ? { principal: { type: options.principal?.type || "teacher", name: options.principal?.name || "Teacher A" } }
    : options.session;

  const db = {
    from(table: string) {
      calls.push(["from", table]);
      const filters: Record<string, unknown> = {};
      const query: any = {
        select(value: string) { calls.push(["select", table, value]); return query; },
        eq(column: string, value: unknown) { calls.push(["eq", table, column, value]); filters[column] = value; return query; },
        in(column: string, values: unknown[]) { calls.push(["in", table, column, values]); filters[column] = values; return query; },
        async upsert(rows: unknown, config: unknown) {
          calls.push(["upsert", table, rows, config]);
          return { error: options.dbError ?? null };
        },
        async insert(rows: unknown) {
          calls.push(["insert", table, rows]);
          return { error: options.dbError ?? null };
        },
        async maybeSingle() {
          calls.push(["maybeSingle", table]);
          if (table === "school_settings" && filters.key === "duty_module") {
            return { data: options.dutyModule ? { value: options.dutyModule } : null, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) {
          let data: Record<string, unknown>[] = [];
          if (table === "teachers") data = options.teachers ?? [];
          if (table === "duty_reports") data = options.dutyReports ?? [];
          if (Array.isArray(filters.name)) data = data.filter(row => filters.name.includes(row.name));
          if (Array.isArray(filters.id)) data = data.filter(row => filters.id.includes(row.id));
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };

  const deps = {
    headers,
    db,
    async readSession(_authorization: string | null) { return session; },
    async currentPrincipal(_type: string, _name: string) {
      return options.principal === undefined ? teacher : options.principal;
    },
    async resolveScope() {
      return options.scope ?? { allowedClasses: ["5/1", "6/1", "7/1"] };
    },
  };
  return { deps, calls };
}

async function request(body: Record<string, unknown>, deps: any) {
  return await handleAppDataGatewayWrite(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST",
    headers: { authorization: "Bearer " + "a".repeat(64), "content-type": "application/json" },
    body: JSON.stringify(body),
  }), body, deps);
}
async function responseBody(response: Response) { return await response.json(); }

Deno.test("write gateway rejects missing app sessions before touching the database", async () => {
  const { deps, calls } = fixture({ session: null });
  const response = await request({ table: "attendance", rows: [{ record_key: "r1", class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("teacher can upsert attendance in any school class returned by the server", async () => {
  const { deps, calls } = fixture();
  const response = await request({
    table: "attendance",
    rows: [{ record_key: "r1", date_str: "2026-12-03", class_name: "5/1", period: "1", teacher_name: "Teacher A", records: { "Student A": "absent" } }],
  }, deps);
  assertEquals(response.status, 200);
  assertEquals(await responseBody(response), { ok: true, table: "attendance", saved_count: 1 });
  assert(calls.some(([kind, table]) => kind === "from" && table === "attendance"));
  const saved = calls.find(([kind]) => kind === "upsert");
  assert(saved);
  assertEquals(saved[3], { onConflict: "record_key" });
});

Deno.test("teacher can write own attendance and behavior rows but cannot impersonate another teacher", async () => {
  const otherTeacher = fixture();
  const other = await request({ table: "attendance", rows: [{ record_key: "r1", class_name: "5/1", teacher_name: "Teacher B" }] }, otherTeacher.deps);
  assertEquals(other.status, 403);
  assertEquals(otherTeacher.calls.length, 0);

  const anyAttendanceClass = fixture();
  const attendance = await request({ table: "attendance", rows: [{ record_key: "r2", class_name: "6/1", teacher_name: "Teacher A" }] }, anyAttendanceClass.deps);
  assertEquals(attendance.status, 200);
  assert(anyAttendanceClass.calls.some(([kind]) => kind === "upsert"));

  const anyBehaviorClass = fixture();
  const behavior = await request({ table: "behaviors", rows: [{ record_key: "r3", class_name: "7/1", teacher_name: "Teacher A" }] }, anyBehaviorClass.deps);
  assertEquals(behavior.status, 200);
  assert(anyBehaviorClass.calls.some(([kind]) => kind === "upsert"));

  const outsideSchool = fixture();
  const outside = await request({ table: "attendance", rows: [{ record_key: "r4", class_name: "10/1", teacher_name: "Teacher A" }] }, outsideSchool.deps);
  assertEquals(outside.status, 403);
  assertEquals(outsideSchool.calls.length, 0);
});

Deno.test("a mixed-scope attendance batch is rejected in full before any row is saved", async () => {
  const { deps, calls } = fixture();
  const response = await request({ table: "attendance", rows: [
    { record_key: "r1", class_name: "5/1", teacher_name: "Teacher A" },
    { record_key: "r2", class_name: "10/1", teacher_name: "Teacher A" },
  ] }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("general administrator can write roster and teacher account records through the gateway", async () => {
  const { deps: studentsDeps, calls: studentCalls } = fixture({
    principal: admin,
    session: { principal: { type: "admin", name: admin.name } },
  });
  const students = await request({ table: "students", rows: [{ class_name: "5/1", student_name: "Student A" }] }, studentsDeps);
  assertEquals(students.status, 200);
  assert(studentCalls.some(([kind, table]) => kind === "from" && table === "students"));

  const { deps: teachersDeps, calls: teacherCalls } = fixture({
    principal: admin,
    session: { principal: { type: "admin", name: admin.name } },
  });
  const teachers = await request({ table: "teachers", rows: [{
    name: "Teacher B", role: "teacher", pin_hash: "hash-b", pin_salt: "salt-b", permissions: { attendance: true },
  }] }, teachersDeps);
  assertEquals(teachers.status, 200);
  assert(teacherCalls.some(([kind, table]) => kind === "from" && table === "teachers"));
  assert(teacherCalls.some(([kind]) => kind === "upsert"));
});

Deno.test("a teacher may update their own PIN credentials without changing role or permissions", async () => {
  const current = {
    name: "Teacher A", role: "teacher", pin_hash: "old-hash", pin_salt: "old-salt",
    must_change_pin: true,
    permissions: { category: "العلوم", studentAffairs: true, student_affairs_role: "visitor", mustChangePin: true },
  };
  const principal: AppDataPrincipal = { type: "teacher", name: "Teacher A", permissions: current.permissions };
  const { deps, calls } = fixture({ principal, teachers: [current] });
  const response = await request({ table: "teachers", rows: [{
    name: "Teacher A", role: "teacher", pin_hash: "new-hash", pin_salt: "new-salt",
    must_change_pin: false,
    permissions: { category: "العلوم", studentAffairs: true, student_affairs_role: "visitor", mustChangePin: false },
  }] }, deps);
  assertEquals(response.status, 200);
  const saved = calls.find(([kind, table]) => kind === "upsert" && table === "teachers");
  assert(saved);
  const rows = saved[2] as Record<string, unknown>[];
  assertEquals(rows[0].pin_hash, "new-hash");
  assertEquals(rows[0].must_change_pin, false);
  assertEquals(rows[0].permissions.mustChangePin, false);
  assertEquals(rows[0].permissions.studentAffairs, true);
});


Deno.test("teacher cannot clear the forced PIN change flag without changing the credential", async () => {
  const current = {
    name: "Teacher A", role: "teacher", pin_hash: "same-hash", pin_salt: "same-salt",
    must_change_pin: true,
    permissions: { category: "العلوم", mustChangePin: true },
  };
  const principal: AppDataPrincipal = { type: "teacher", name: "Teacher A", permissions: current.permissions };
  const { deps, calls } = fixture({ principal, teachers: [current] });
  const response = await request({ table: "teachers", rows: [{
    ...current, must_change_pin: false,
    permissions: { category: "العلوم", mustChangePin: false },
  }] }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("a teacher cannot use their own credential update to elevate their permissions", async () => {
  const current = { name: "Teacher A", role: "teacher", pin_hash: "old", pin_salt: "salt", permissions: { category: "العلوم" } };
  const principal: AppDataPrincipal = { type: "teacher", name: "Teacher A", permissions: current.permissions };
  const { deps, calls } = fixture({ principal, teachers: [current] });
  const response = await request({ table: "teachers", rows: [{
    name: "Teacher A", role: "teacher", pin_hash: "new", pin_salt: "salt",
    permissions: { category: "العلوم", admin: true },
  }] }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("an additional administrator cannot promote another teacher to full administrator", async () => {
  const additional: AppDataPrincipal = {
    type: "admin", adminScope: "additional", name: "Additional A",
    permissions: { teachers: true, users: true },
  };
  const current = { name: "Teacher B", role: "teacher", pin_hash: "old", pin_salt: "salt", permissions: { admin: false, additionalAdmin: false } };
  const { deps, calls } = fixture({
    principal: additional,
    session: { principal: { type: "admin", name: additional.name } },
    teachers: [current],
  });
  const response = await request({ table: "teachers", rows: [{
    name: "Teacher B", role: "teacher", pin_hash: "new", pin_salt: "salt",
    permissions: { admin: true, additionalAdmin: false },
  }] }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("only the general administrator can update the admin PIN setting", async () => {
  const { deps, calls } = fixture({
    principal: admin,
    session: { principal: { type: "admin", name: admin.name } },
  });
  const response = await request({ table: "school_settings", rows: [{
    key: "admin_pin", value: { hash: "server-hash", salt: "server-salt" },
  }] }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([kind, table]) => kind === "upsert" && table === "school_settings"));

  const deniedPrincipal: AppDataPrincipal = { type: "teacher", name: "Teacher A", permissions: {} };
  const denied = fixture({ principal: deniedPrincipal });
  const deniedResponse = await request({ table: "school_settings", rows: [{
    key: "admin_pin", value: { hash: "server-hash", salt: "server-salt" },
  }] }, denied.deps);
  assertEquals(deniedResponse.status, 403);
  assertEquals(denied.calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("duty manager can review an existing duty report without changing its original facts", async () => {
  const manager: AppDataPrincipal = { type: "teacher", name: "Duty Manager", permissions: { dutyManagement: true } };
  const current = {
    id: "d1", date_str: "2026-12-04", day_num: "الجمعة", period: 1,
    class_name: "10/1", subject: "العلوم", teacher_name: "Teacher A",
    reported_by: "Teacher A", status: "pending", reviewed_by: null, reviewed_at: null,
    created_at: "2026-12-04T06:00:00.000Z",
  };
  const { deps, calls } = fixture({ principal: manager, dutyReports: [current] });
  const response = await request({ table: "duty_reports", rows: [{
    ...current, status: "absence", reviewed_by: "Duty Manager", reviewed_at: "2026-12-04T07:00:00.000Z",
  }] }, deps);
  assertEquals(response.status, 200);
  const saved = calls.find(([kind, table]) => kind === "upsert" && table === "duty_reports");
  assert(saved);
  const rows = saved[2] as Record<string, unknown>[];
  assertEquals(rows[0].reported_by, "Teacher A");
  assertEquals(rows[0].status, "absence");
  assertEquals(rows[0].reviewed_by, "Duty Manager");
});

Deno.test("a reporter cannot approve or modify an existing duty report", async () => {
  const principal: AppDataPrincipal = { type: "teacher", name: "Teacher A", permissions: { duty: true } };
  const { deps, calls } = fixture({ principal });
  const response = await request({ table: "duty_reports", rows: [{
    id: "d1", date_str: "2026-12-04", day_num: "الجمعة", period: 1, class_name: "10/1",
    subject: "العلوم", teacher_name: "Teacher A", reported_by: "Teacher A",
    status: "absence", reviewed_by: "Teacher A", reviewed_at: "2026-12-04T07:00:00.000Z",
    created_at: "2026-12-04T06:00:00.000Z",
  }] }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([kind]) => kind === "upsert" || kind === "insert"), false);
});

Deno.test("duty reporter cannot create an old or unassigned pending report", async () => {
  const principal: AppDataPrincipal = { type: "teacher", name: "Teacher A", permissions: { duty: true } };
  const { deps, calls } = fixture({ principal, dutyModule: null });
  const response = await request({ table: "duty_reports", rows: [{
    id: "d2", date_str: "2000-01-01", day_num: "الأحد", period: 1, class_name: "10/1",
    subject: "العلوم", teacher_name: "Teacher A", reported_by: "Teacher A",
    status: "pending", reviewed_by: null, reviewed_at: null, created_at: "2000-01-01T06:00:00.000Z",
  }] }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([kind]) => kind === "insert" || kind === "upsert"), false);
});

Deno.test("PIN admin settings, unknown columns and delete operations fail closed", async () => {
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const unknown = await request({ table: "students", rows: [{ class_name: "5/1", student_name: "Student A", is_admin: true }] }, deps);
  const deleteLike = await request({ table: "attendance", operation: "delete", rows: [{ record_key: "r1", class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  const dutyInsertByAdmin = await request({ table: "duty_reports", rows: [{ id: "d1", date_str: "2026-12-04", class_name: "10/1", period: 1, status: "pending" }] }, deps);
  assertEquals(unknown.status, 400);
  assertEquals(deleteLike.status, 400);
  assertEquals(dutyInsertByAdmin.status, 403);
  assertEquals(calls.some(([kind, table]) => kind === "upsert" && table === "students"), false);
});

Deno.test("database failure returns a safe error without claiming success", async () => {
  const { deps } = fixture({ dbError: { code: "42501", message: "sensitive database detail" } });
  const response = await request({ table: "attendance", rows: [{ record_key: "r1", class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  assertEquals(response.status, 500);
  assertEquals((await responseBody(response)).error.includes("sensitive database detail"), false);
});
