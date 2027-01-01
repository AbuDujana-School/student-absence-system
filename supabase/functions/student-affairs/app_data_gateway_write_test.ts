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
          async select(columns: string) {
            calls.push(["select", table, columns]);
            return {
              async in(column: string, values: string[]) {
                calls.push(["in", table, column, values]);
                return { data: [], error: options.dbError ?? null };
              },
            };
          },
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
  assertEquals(saved[2], { onConflict: "record_key" });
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

Deno.test("general administrator can write allowlisted roster rows but cannot use the generic writer for teacher profiles", async () => {
  const { deps: studentsDeps, calls: studentCalls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const students = await request({ table: "students", rows: [{ class_name: "5/1", student_name: "Student A" }] }, studentsDeps);
  assertEquals(students.status, 200);
  assert(studentCalls.some(([kind, table]) => kind === "from" && table === "students"));

  const { deps: teachersDeps, calls: teacherCalls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const teachers = await request({ table: "teachers", rows: [{ name: "Teacher B", role: "teacher", permissions: { attendance: true } }] }, teachersDeps);
  assertEquals(teachers.status, 403);
  assertEquals(teacherCalls.length, 0);
});


Deno.test("general administrator can save only the two allowlisted non-credential school settings", async () => {
  const { deps, calls } = fixture({
    principal: admin,
    session: { principal: { type: "admin", name: admin.name } },
  });
  const categories = await request({
    table: "school_settings",
    rows: [{ key: "custom_categories", value: ["رياضيات متقدمة", "مهارات رقمية"] }],
  }, deps);
  assertEquals(categories.status, 200);

  const duty = await request({
    table: "school_settings",
    rows: [{
      key: "duty_module",
      value: {
        subjectDays: { "اللغة العربية": "الأحد" },
        graceMinutes: 5,
        periods: Array.from({ length: 8 }, () => ({ start: "07:30", end: "08:15" })),
      },
    }],
  }, deps);
  assertEquals(duty.status, 200);

  const blocked = await request({
    table: "school_settings",
    rows: [{ key: "competition_term_calendar", value: { terms: [] } }],
  }, deps);
  assertEquals(blocked.status, 403);

  const saves = calls.filter(([kind]) => kind === "upsert");
  assertEquals(saves.length, 2);
  assertEquals(saves[0][2], { onConflict: "key" });
  assertEquals(saves[1][2], { onConflict: "key" });
});

Deno.test("teacher cannot use the administrator-only settings writer", async () => {
  const { deps, calls } = fixture();
  const response = await request({
    table: "school_settings",
    rows: [{ key: "custom_categories", value: ["غير مصرح"] }],
  }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.length, 0);
});

Deno.test("PIN hashes, salts, admin PIN settings and unknown columns never enter the generic writer; duty reports use the scoped route", async () => {
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const credential = await request({ table: "teachers", rows: [{ name: "Teacher B", pin_hash: "secret", pin_salt: "salt" }] }, deps);
  const adminPin = await request({ table: "school_settings", rows: [{ key: "admin_pin", value: { hash: "secret", salt: "salt" } }] }, deps);
  const unknown = await request({ table: "students", rows: [{ class_name: "5/1", student_name: "Student A", is_admin: true }] }, deps);
  const deleteLike = await request({ table: "attendance", operation: "delete", rows: [{ record_key: "r1", class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  const duty = await request({ table: "duty_reports", rows: [{
    id: "d1", date_str: "2026-12-20", period: "1", class_name: "5/1",
    reported_by: admin.name, status: "pending"
  }] }, deps);
  assertEquals(credential.status, 403);
  assertEquals(adminPin.status, 400);
  assertEquals(unknown.status, 400);
  assertEquals(deleteLike.status, 400);
  assertEquals(duty.status, 200);
  const dutySave = calls.find(([kind, table]) => kind === "upsert" && table === "duty_reports");
  assert(dutySave);
  assertEquals(dutySave[2], { onConflict: "id", ignoreDuplicates: true });
});

Deno.test("database failure returns a safe error without claiming success", async () => {
  const { deps } = fixture({ dbError: { code: "42501", message: "sensitive database detail" } });
  const response = await request({ table: "attendance", rows: [{ record_key: "r1", class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  assertEquals(response.status, 500);
  assertEquals((await responseBody(response)).error.includes("sensitive database detail"), false);
});

Deno.test("roster replay uses atomic key-conflict ignore without extra reads and acknowledges all rows", async () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ class_name: "10/1", student_name: "Synthetic " + i }));
  for (const principal of [admin, { ...teacher, permissions: { admin: true } }]) {
    const { deps, calls } = fixture({ principal });
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await request({ table: "students", rows }, deps);
      assertEquals(response.status, 200);
      assertEquals(await responseBody(response), { ok: true, table: "students", saved_count: rows.length });
    }
    assertEquals(calls, [
      ["from", "students"], ["upsert", rows, { onConflict: "class_name,student_name", ignoreDuplicates: true }],
      ["from", "students"], ["upsert", rows, { onConflict: "class_name,student_name", ignoreDuplicates: true }],
    ]);
  }
});

Deno.test("roster optimization cannot bypass current authorization, payload validation or database errors", async () => {
  const row = { class_name: "10/1", student_name: "Synthetic A" };
  for (const principal of [null, teacher, { ...teacher, permissions: { admin: true, additionalAdmin: true } },
    { ...admin, adminScope: "additional" as const }]) {
    const { deps, calls } = fixture({ principal });
    const response = await request({ table: "students", rows: [row] }, deps);
    assertEquals(response.status, principal === null ? 401 : 403);
    assertEquals(calls.length, 0);
  }
  const invalid = fixture({ principal: admin });
  assertEquals((await request({ table: "students", rows: [{ ...row, id: 1 }] }, invalid.deps)).status, 400);
  assertEquals(invalid.calls.length, 0);
  const failed = fixture({ principal: admin, dbError: { code: "23503" } });
  assertEquals((await request({ table: "students", rows: [row] }, failed.deps)).status, 500);
  assertEquals(failed.calls[1][2], { onConflict: "class_name,student_name", ignoreDuplicates: true });
});

Deno.test("ambiguous roster batches keep legacy validation and non-roster writes keep merge semantics", async () => {
  const row = { class_name: "10/1", student_name: "Synthetic A" };
  for (const rows of [[row, row], [{ class_name: "10/1" }], [{ ...row, student_name: "" }], [{ ...row, student_name: null }]]) {
    const { deps, calls } = fixture({ principal: admin, dbError: { code: "23502" } });
    const response = await request({ table: "students", rows }, deps);
    assertEquals(response.status, 500);
    assertEquals(calls[1][2], { onConflict: "class_name,student_name" });
  }
  const { deps, calls } = fixture({ principal: admin });
  for (const [table, rows, onConflict] of [
    ["classes", [{ name: "10/1" }], "name"],
    ["attendance", [{ record_key: "a" }], "record_key"],
    ["behaviors", [{ record_key: "b" }], "record_key"],
    ["school_settings", [{ key: "custom_categories", value: [] }], "key"],
  ] as const) {
    assertEquals((await request({ table, rows }, deps)).status, 200);
    assertEquals(calls.at(-1)?.[2], { onConflict });
  }
});
