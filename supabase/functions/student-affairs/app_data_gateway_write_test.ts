import { assertEquals, assert } from "jsr:@std/assert";
import { handleAppDataGatewayWrite } from "./app_data_gateway_write.ts";
import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const teacher: AppDataPrincipal = { type: "teacher", name: "Teacher A", permissions: { attendance: true, behavior: false } };
const admin: AppDataPrincipal = { type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: {} };
const session = { principal: { type: "teacher", name: "Teacher A" } };

function fixture(options: {
  session?: typeof session | null;
  principal?: AppDataPrincipal | null;
  scope?: { allowedClasses: string[]; allowedAttendanceClasses?: string[]; allowedBehaviorClasses?: string[] };
  dbError?: unknown;
  existingRows?: Record<string, Record<string, unknown>[]>;
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const deps = {
    headers,
    db: {
      from(table: string) {
        calls.push(["from", table]);
        return {
          select(columns: string) {
            calls.push(["select", table, columns]);
            return this;
          },
          in(column: string, values: unknown[]) {
            calls.push(["in", table, column, values]);
            return Promise.resolve({ data: options.existingRows?.[table] ?? [], error: null });
          },
          async upsert(rows: unknown, config: unknown) {
            calls.push(["upsert", table, rows, config]);
            return { error: options.dbError ?? null };
          },
        };
      },
    },
    async readSession(_authorization: string | null) {
      return options.session === undefined ? session : options.session;
    },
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

const pinHash = "a".repeat(64);
const pinSalt = "b".repeat(32);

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

Deno.test("teacher can write both attendance and behavior in any school class but only under their own identity", async () => {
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

Deno.test("a mixed-scope batch is rejected in full before any row is saved", async () => {
  const { deps, calls } = fixture();
  const response = await request({ table: "attendance", rows: [
    { record_key: "r1", class_name: "5/1", teacher_name: "Teacher A" },
    { record_key: "r2", class_name: "10/1", teacher_name: "Teacher A" },
  ] }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.length, 0);
});

Deno.test("general administrator can create a teacher account through the dedicated writer with a complete PIN verifier", async () => {
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const response = await request({ table: "teachers", rows: [{
    name: "Teacher B", role: "teacher", pin_hash: pinHash, pin_salt: pinSalt, permissions: { attendance: true },
  }] }, deps);
  assertEquals(response.status, 200);
  const saved = calls.find(([kind]) => kind === "upsert");
  assert(saved);
  assertEquals(saved[1], "teachers");
  assertEquals(saved[2], [{
    name: "Teacher B", role: "teacher", pin_hash: pinHash, pin_salt: pinSalt, permissions: { attendance: true },
  }]);
});

Deno.test("Additional Admin teacher management preserves server-owned Student Affairs and admin markers and existing PINs", async () => {
  const additional: AppDataPrincipal = {
    type: "admin", adminScope: "additional", name: "Additional A",
    permissions: { users: true, teachers: true },
  };
  const existingRows = [{
    name: "Teacher B", pin_hash: pinHash, pin_salt: pinSalt,
    permissions: {
      studentAffairs: true, student_affairs_role: "team_leader",
      student_affairs_team_name: "فريق العلوم",
      admin: false, additionalAdmin: false,
    },
  }];
  const { deps, calls } = fixture({
    principal: additional,
    session: { principal: { type: "admin", name: additional.name } },
    existingRows: { teachers: existingRows },
  });
  const response = await request({ table: "teachers", rows: [{
    name: "Teacher B", role: "teacher",
    permissions: { studentAffairs: false, student_affairs_role: "visitor", admin: true, additionalAdmin: true, attendance: true },
  }] }, deps);
  assertEquals(response.status, 200);
  const saved = calls.find(([kind]) => kind === "upsert");
  assert(saved);
  const row = (saved[2] as any[])[0];
  assertEquals(row.pin_hash, pinHash);
  assertEquals(row.pin_salt, pinSalt);
  assertEquals(row.permissions.studentAffairs, true);
  assertEquals(row.permissions.student_affairs_role, "team_leader");
  assertEquals(row.permissions.student_affairs_team_name, "فريق العلوم");
  assertEquals(row.permissions.admin, false);
  assertEquals(row.permissions.additionalAdmin, false);
  assertEquals(row.permissions.attendance, true);
});

Deno.test("teacher cannot modify the school teacher directory or another teacher's PIN", async () => {
  const { deps, calls } = fixture();
  const response = await request({ table: "teachers", rows: [{
    name: "Teacher B", role: "teacher", pin_hash: pinHash, pin_salt: pinSalt, permissions: {},
  }] }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.length, 0);
});

Deno.test("teacher account update without PIN fields preserves the current verifier; explicit removal is rejected", async () => {
  const existingRows = [{ name: "Teacher A", pin_hash: pinHash, pin_salt: pinSalt, permissions: {} }];
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } }, existingRows: { teachers: existingRows } });
  const update = await request({ table: "teachers", rows: [{ name: "Teacher A", role: "teacher", permissions: { attendance: true } }] }, deps);
  assertEquals(update.status, 200);
  const saved = calls.find(([kind]) => kind === "upsert");
  assert(saved);
  assertEquals((saved[2] as any[])[0].pin_hash, pinHash);
  assertEquals((saved[2] as any[])[0].pin_salt, pinSalt);

  const { deps: removeDeps, calls: removeCalls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const remove = await request({ table: "teachers", rows: [{
    name: "Teacher A", role: "teacher", pin_hash: null, pin_salt: null, permissions: {},
  }] }, removeDeps);
  assertEquals(remove.status, 400);
  assertEquals(removeCalls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("a new teacher without a complete PIN verifier cannot be inserted", async () => {
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const response = await request({ table: "teachers", rows: [{ name: "New Teacher", role: "teacher", permissions: {} }] }, deps);
  assertEquals(response.status, 400);
  assertEquals(calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("only the general administrator can write the isolated admin PIN verifier", async () => {
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const response = await request({ table: "school_settings", rows: [{
    key: "admin_pin", value: { hash: pinHash, salt: pinSalt },
  }] }, deps);
  assertEquals(response.status, 200);
  const saved = calls.find(([kind]) => kind === "upsert");
  assert(saved);
  assertEquals(saved[1], "school_settings");
  assertEquals(saved[2], [{ key: "admin_pin", value: { hash: pinHash, salt: pinSalt } }]);

  const additional: AppDataPrincipal = { type: "admin", adminScope: "additional", name: "Extra", permissions: { security: true } };
  const { deps: additionalDeps, calls: additionalCalls } = fixture({
    principal: additional, session: { principal: { type: "admin", name: additional.name } },
  });
  const denied = await request({ table: "school_settings", rows: [{
    key: "admin_pin", value: { hash: pinHash, salt: pinSalt },
  }] }, additionalDeps);
  assertEquals(denied.status, 403);
  assertEquals(additionalCalls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("teachers can submit their own pending duty reports but cannot review or overwrite others", async () => {
  const reporter: AppDataPrincipal = { type: "teacher", name: "Teacher A", permissions: { duty: true } };
  const newReport = {
    id: "d1", date_str: "2026-12-04", day_num: 5, period: 1, class_name: "9/1",
    teacher_name: "Teacher A", reported_by: "Teacher A", status: "pending",
    reviewed_by: null, reviewed_at: null, created_at: "2026-12-04T06:00:00.000Z",
  };
  const { deps, calls } = fixture({ principal: reporter, existingRows: { duty_reports: [] } });
  const savedResponse = await request({ table: "duty_reports", rows: [newReport] }, deps);
  assertEquals(savedResponse.status, 200);
  const saved = calls.find(([kind]) => kind === "upsert");
  assert(saved);
  assertEquals((saved[2] as any[])[0].status, "pending");

  const other = fixture({ principal: reporter, existingRows: { duty_reports: [{ id: "d2", reported_by: "Teacher B", status: "pending" }] } });
  const otherResponse = await request({ table: "duty_reports", rows: [{ ...newReport, id: "d2" }] }, other.deps);
  assertEquals(otherResponse.status, 403);
  assertEquals(other.calls.some(([kind]) => kind === "upsert"), false);

  const reviewed = fixture({ principal: reporter });
  const reviewedResponse = await request({ table: "duty_reports", rows: [{ ...newReport, status: "absence" }] }, reviewed.deps);
  assertEquals(reviewedResponse.status, 403);
  assertEquals(reviewed.calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("duty manager can manage reviewed duty reports through the authenticated gateway", async () => {
  const manager: AppDataPrincipal = { type: "teacher", name: "Manager", permissions: { dutyManagement: true } };
  const { deps, calls } = fixture({ principal: manager, existingRows: { duty_reports: [{ id: "d3", reported_by: "Teacher B", status: "pending" }] } });
  const response = await request({ table: "duty_reports", rows: [{
    id: "d3", date_str: "2026-12-04", day_num: 5, period: 1, class_name: "9/1",
    teacher_name: "Teacher B", reported_by: "Teacher B", status: "absence",
    reviewed_by: "Manager", reviewed_at: "2026-12-04T07:00:00.000Z", created_at: "2026-12-04T06:00:00.000Z",
  }] }, deps);
  assertEquals(response.status, 200);
  assert(calls.some(([kind]) => kind === "upsert"));
});

Deno.test("generic writer refuses admin PIN-shaped malformed writes, unknown columns, deletes, and mixed unapproved actions", async () => {
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const malformedAdminPin = await request({ table: "school_settings", rows: [{ key: "admin_pin", value: { hash: "secret", salt: "salt" } }] }, deps);
  const unknown = await request({ table: "students", rows: [{ class_name: "5/1", student_name: "Student A", is_admin: true }] }, deps);
  const deleteLike = await request({ table: "attendance", operation: "delete", rows: [{ record_key: "r1", class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  assertEquals(malformedAdminPin.status, 400);
  assertEquals(unknown.status, 400);
  assertEquals(deleteLike.status, 400);
  assert(calls.every(([kind]) => kind === "from" || kind === "select" || kind === "in" || kind === "upsert"));
});

Deno.test("database failure returns a safe error without claiming success", async () => {
  const { deps } = fixture({ dbError: { code: "42501", message: "sensitive database detail" } });
  const response = await request({ table: "attendance", rows: [{ record_key: "r1", class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  assertEquals(response.status, 500);
  assertEquals((await responseBody(response)).error.includes("sensitive database detail"), false);
});
