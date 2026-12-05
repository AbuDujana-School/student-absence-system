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
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const deps = {
    headers,
    db: {
      from(table: string) {
        calls.push(["from", table]);
        return {
          async upsert(rows: unknown, config: unknown) {
            calls.push(["upsert", rows, config]);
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

Deno.test("write gateway rejects missing app sessions before touching the database", async () => {
  const { deps, calls } = fixture({ session: null });
  const response = await request({ table: "attendance", rows: [{ record_key: "2026-12-03_5/1_p1", date_str: "2026-12-03", period: 1, class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("teacher can upsert attendance in any school class returned by the server", async () => {
  const { deps, calls } = fixture();
  const response = await request({
    table: "attendance",
    rows: [{ record_key: "2026-12-03_5/1_p1", date_str: "2026-12-03", class_name: "5/1", period: "1", teacher_name: "Teacher A", records: { "Student A": "absent" } }],
  }, deps);
  assertEquals(response.status, 200);
  assertEquals(await responseBody(response), { ok: true, table: "attendance", saved_count: 1 });
  assert(calls.some(([kind, table]) => kind === "from" && table === "attendance"));
  const saved = calls.find(([kind]) => kind === "upsert");
  assert(saved);
  assertEquals(saved[2], { onConflict: "record_key" });
});

Deno.test("teacher can write both attendance and behavior in any school class but only under their own identity", async () => {
  const otherTeacher = fixture();
  const other = await request({ table: "attendance", rows: [{ record_key: "2026-12-03_5/1_p1", date_str: "2026-12-03", period: 1, class_name: "5/1", teacher_name: "Teacher B" }] }, otherTeacher.deps);
  assertEquals(other.status, 403);
  assertEquals(otherTeacher.calls.length, 0);

  const anyAttendanceClass = fixture();
  const attendance = await request({ table: "attendance", rows: [{ record_key: "2026-12-03_6/1_p2", date_str: "2026-12-03", period: 2, class_name: "6/1", teacher_name: "Teacher A" }] }, anyAttendanceClass.deps);
  assertEquals(attendance.status, 200);
  assert(anyAttendanceClass.calls.some(([kind]) => kind === "upsert"));

  const behaviorEnabledTeacher = { ...teacher, permissions: { attendance: true, behavior: true } };
  const anyBehaviorClass = fixture({ principal: behaviorEnabledTeacher });
  const behavior = await request({ table: "behaviors", rows: [{ record_key: "2026-12-03_7/1_p1", date_str: "2026-12-03", period: 1, class_name: "7/1", teacher_name: "Teacher A" }] }, anyBehaviorClass.deps);
  assertEquals(behavior.status, 200);
  assert(anyBehaviorClass.calls.some(([kind]) => kind === "upsert"));

  const outsideSchool = fixture();
  const outside = await request({ table: "attendance", rows: [{ record_key: "2026-12-03_10/1_p1", date_str: "2026-12-03", period: 1, class_name: "10/1", teacher_name: "Teacher A" }] }, outsideSchool.deps);
  assertEquals(outside.status, 403);
  assertEquals(outsideSchool.calls.length, 0);
});

Deno.test("a teacher with an explicitly revoked behavior permission cannot write behavior rows", async () => {
  const restrictedTeacher = { ...teacher, permissions: { attendance: true, behavior: false } };
  const { deps, calls } = fixture({ principal: restrictedTeacher });
  const response = await request({
    table: "behaviors",
    rows: [{ record_key: "2026-12-03_7/1_p1", date_str: "2026-12-03", period: 1, class_name: "7/1", teacher_name: "Teacher A" }],
  }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.length, 0);
});

Deno.test("teacher cannot submit an allowed class while targeting another class's record key", async () => {
  const { deps, calls } = fixture();
  const response = await request({
    table: "attendance",
    rows: [{
      record_key: "2026-12-03_6/1_p2",
      date_str: "2026-12-03",
      class_name: "5/1",
      period: 1,
      teacher_name: "Teacher A",
      records: { "Student A": "absent" },
    }],
  }, deps);
  assertEquals(response.status, 400);
  assertEquals(calls.length, 0);
});

Deno.test("attendance and behavior write keys require a real ISO date and school period", async () => {
  const malformedDate = fixture();
  const badDate = await request({
    table: "attendance",
    rows: [{ record_key: "2026-02-30_5/1_p1", date_str: "2026-02-30", class_name: "5/1", period: 1, teacher_name: "Teacher A" }],
  }, malformedDate.deps);
  assertEquals(badDate.status, 400);
  assertEquals(malformedDate.calls.length, 0);

  const invalidPeriod = fixture();
  const badPeriod = await request({
    table: "behaviors",
    rows: [{ record_key: "2026-12-03_5/1_p9", date_str: "2026-12-03", class_name: "5/1", period: 9, teacher_name: "Teacher A" }],
  }, invalidPeriod.deps);
  assertEquals(badPeriod.status, 400);
  assertEquals(invalidPeriod.calls.length, 0);
});

Deno.test("a mixed-scope batch is rejected in full before any row is saved", async () => {
  const { deps, calls } = fixture();
  const response = await request({ table: "attendance", rows: [
    { record_key: "2026-12-03_5/1_p1", date_str: "2026-12-03", period: 1, class_name: "5/1", teacher_name: "Teacher A" },
    { record_key: "2026-12-03_10/1_p1", date_str: "2026-12-03", period: 1, class_name: "10/1", teacher_name: "Teacher A" },
  ] }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.length, 0);
});

Deno.test("general administrator can write allowlisted roster and teacher profile rows", async () => {
  const { deps: studentsDeps, calls: studentCalls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const students = await request({ table: "students", rows: [{ class_name: "5/1", student_name: "Student A" }] }, studentsDeps);
  assertEquals(students.status, 200);
  assert(studentCalls.some(([kind, table]) => kind === "from" && table === "students"));

  const { deps: teachersDeps, calls: teacherCalls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const teachers = await request({ table: "teachers", rows: [{ name: "Teacher B", role: "teacher", permissions: { attendance: true } }] }, teachersDeps);
  assertEquals(teachers.status, 403);
  assertEquals(teacherCalls.length, 0);
});

Deno.test("PIN hashes, salts, admin PIN settings, unknown columns, deletes and duty reports never use the generic writer", async () => {
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const credential = await request({ table: "teachers", rows: [{ name: "Teacher B", pin_hash: "secret", pin_salt: "salt" }] }, deps);
  const adminPin = await request({ table: "school_settings", rows: [{ key: "admin_pin", value: { hash: "secret", salt: "salt" } }] }, deps);
  const unknown = await request({ table: "students", rows: [{ class_name: "5/1", student_name: "Student A", is_admin: true }] }, deps);
  const deleteLike = await request({ table: "attendance", operation: "delete", rows: [{ record_key: "2026-12-03_5/1_p1", date_str: "2026-12-03", period: 1, class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  const duty = await request({ table: "duty_reports", rows: [{ id: "d1", reported_by: "Teacher A" }] }, deps);
  assertEquals(credential.status, 403);
  assertEquals(adminPin.status, 400);
  assertEquals(unknown.status, 400);
  assertEquals(deleteLike.status, 400);
  assertEquals(duty.status, 403);
  assert(calls.every(([kind]) => kind === "from" || kind === "upsert"));
});

Deno.test("database failure returns a safe error without claiming success", async () => {
  const { deps } = fixture({ dbError: { code: "42501", message: "sensitive database detail" } });
  const response = await request({ table: "attendance", rows: [{ record_key: "2026-12-03_5/1_p1", date_str: "2026-12-03", period: 1, class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  assertEquals(response.status, 500);
  assertEquals((await responseBody(response)).error.includes("sensitive database detail"), false);
});
