import { assertEquals, assert } from "jsr:@std/assert";
import { handleAppDataGatewayWrite } from "./app_data_gateway_write.ts";
import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const teacher: AppDataPrincipal = { type: "teacher", name: "Teacher A", permissions: { attendance: true, behavior: false } };
const admin: AppDataPrincipal = { type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: {} };
const session = { principal: { type: "teacher", name: "Teacher A" } };
const OMAN_WEEKDAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const CURRENT_OMAN_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const CURRENT_OMAN_WEEKDAY = OMAN_WEEKDAYS[new Date(CURRENT_OMAN_DATE + "T12:00:00Z").getUTCDay()];
const OTHER_OMAN_WEEKDAY = OMAN_WEEKDAYS.find(day => day !== CURRENT_OMAN_WEEKDAY)!;
const CURRENT_OMAN_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Muscat", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}).formatToParts(new Date()).reduce((value, part) => ({ ...value, [part.type]: part.value }), {} as Record<string, string>);
const CURRENT_OMAN_MINUTES = Number(CURRENT_OMAN_TIME.hour) * 60 + Number(CURRENT_OMAN_TIME.minute);
const formatClock = (minutes: number) => String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0");

function fixture(options: {
  session?: typeof session | null;
  principal?: AppDataPrincipal | null;
  scope?: { allowedClasses: string[]; allowedAttendanceClasses?: string[]; allowedBehaviorClasses?: string[] };
  dutySetting?: { subjectDays?: Record<string, string> } | null;
  dutySettingError?: unknown;
  schoolClasses?: string[];
  existingDutyReports?: Record<string, unknown>[];
  dbError?: unknown;
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const deps = {
    headers,
    db: {
      from(table: string) {
        calls.push(["from", table]);
        const query: any = {
          select(columns: string) { calls.push(["select", table, columns]); return query; },
          eq(column: string, value: unknown) {
            calls.push(["eq", table, column, value]);
            return query;
          },
          async maybeSingle() {
            const value = {
              subjectDays: {},
              periods: Array.from({ length: 8 }, () => ({ start: "00:00", end: "23:59" })),
              graceMinutes: 0,
              ...(options.dutySetting || {}),
            };
            return { data: { value }, error: options.dutySettingError ?? null };
          },
          in(column: string, values: unknown[]) {
            calls.push(["in", table, column, values]);
            if (table === "classes" && column === "name") {
              const available = options.schoolClasses ?? ["9/1"];
              return Promise.resolve({
                data: available.filter(name => values.includes(name)).map(name => ({ name })),
                error: null,
              });
            }
            if (table === "duty_reports" && column === "id") {
              const available = options.existingDutyReports ?? [];
              return Promise.resolve({
                data: available.filter(row => values.includes(row.id)),
                error: null,
              });
            }
            return Promise.resolve({ data: [], error: null });
          },
          async upsert(rows: unknown, config: unknown) {
            calls.push(["upsert", rows, config]);
            return { error: options.dbError ?? null };
          },
        };
        return query;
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

Deno.test("general administrator can write authenticated teacher profile batches with validated PIN verifier pairs", async () => {
  const { deps: studentsDeps, calls: studentCalls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const students = await request({ table: "students", rows: [{ class_name: "5/1", student_name: "Student A" }] }, studentsDeps);
  assertEquals(students.status, 200);
  assert(studentCalls.some(([kind, table]) => kind === "from" && table === "students"));

  const { deps: teachersDeps, calls: teacherCalls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const teachers = await request({ table: "teachers", rows: [{
    name: "Teacher B", role: "teacher", permissions: { attendance: true },
    pin_hash: "a".repeat(64), pin_salt: "b".repeat(32),
  }] }, teachersDeps);
  assertEquals(teachers.status, 200);
  const save = teacherCalls.find(([kind]) => kind === "upsert");
  assert(save);
  assertEquals(save[2], { onConflict: "name" });

  const { deps: delegatedDeps, calls: delegatedCalls } = fixture({
    principal: { type: "admin", adminScope: "additional", name: "Delegated", permissions: { teachers: true } },
    session: { principal: { type: "admin", name: "Delegated" } },
  });
  const delegated = await request({ table: "teachers", rows: [{
    name: "Teacher C", role: "teacher", permissions: {}, pin_hash: "c".repeat(64), pin_salt: "d".repeat(32),
  }] }, delegatedDeps);
  assertEquals(delegated.status, 403);
  assertEquals(delegatedCalls.length, 0);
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

Deno.test("delegated duty managers and teacher-directory managers retain only their existing settings capabilities", async () => {
  const dutyManager = {
    type: "admin" as const, adminScope: "additional" as const, name: "Duty Manager",
    permissions: { dutyManagement: true },
  };
  const dutyFixture = fixture({
    principal: dutyManager,
    session: { principal: { type: "admin", name: dutyManager.name } },
  });
  assertEquals((await request({
    table: "school_settings", rows: [{ key: "duty_module", value: { graceMinutes: 5 } }],
  }, dutyFixture.deps)).status, 200);
  assertEquals((await request({
    table: "school_settings", rows: [{ key: "custom_categories", value: ["مادة جديدة"] }],
  }, dutyFixture.deps)).status, 403);

  const teacherManager = {
    type: "admin" as const, adminScope: "additional" as const, name: "Teacher Manager",
    permissions: { teachers: true },
  };
  const teacherFixture = fixture({
    principal: teacherManager,
    session: { principal: { type: "admin", name: teacherManager.name } },
  });
  assertEquals((await request({
    table: "school_settings", rows: [{ key: "custom_categories", value: ["مادة جديدة"] }],
  }, teacherFixture.deps)).status, 200);
  assertEquals((await request({
    table: "school_settings", rows: [{ key: "duty_module", value: { graceMinutes: 5 } }],
  }, teacherFixture.deps)).status, 403);

  const delegatedFull = fixture({
    principal: { type: "teacher", name: "Delegated Full", permissions: { admin: true } },
    session: { principal: { type: "teacher", name: "Delegated Full" } },
  });
  assertEquals((await request({
    table: "school_settings", rows: [{ key: "duty_module", value: { graceMinutes: 10 } }],
  }, delegatedFull.deps)).status, 200);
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

Deno.test("the generic writer rejects malformed credential material, admin PIN settings, unknown columns and deletes", async () => {
  const { deps, calls } = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  const credential = await request({ table: "teachers", rows: [{ name: "Teacher B", pin_hash: "secret", pin_salt: "salt" }] }, deps);
  const adminPin = await request({ table: "school_settings", rows: [{ key: "admin_pin", value: { hash: "secret", salt: "salt" } }] }, deps);
  const unknown = await request({ table: "students", rows: [{ class_name: "5/1", student_name: "Student A", is_admin: true }] }, deps);
  const deleteLike = await request({ table: "attendance", operation: "delete", rows: [{ record_key: "r1", class_name: "5/1", teacher_name: "Teacher A" }] }, deps);
  const duty = await request({ table: "duty_reports", rows: [{ id: "d1", reported_by: "Teacher A" }] }, deps);
  assertEquals(credential.status, 400);
  assertEquals(adminPin.status, 400);
  assertEquals(unknown.status, 400);
  assertEquals(deleteLike.status, 400);
  assertEquals(duty.status, 400);
  assert(calls.every(([kind]) => kind === "from" || kind === "upsert"));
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


Deno.test("assigned teacher can upload only today's own pending duty report for a real school class", async () => {
  const reporter: AppDataPrincipal = {
    type: "teacher", name: "Teacher A", permissions: { category: "الرياضيات" },
  };
  const { deps, calls } = fixture({
    principal: reporter,
    dutySetting: { subjectDays: { "الرياضيات": CURRENT_OMAN_WEEKDAY } },
  });
  const response = await request({ table: "duty_reports", rows: [{
    id: "duty-1", date_str: CURRENT_OMAN_DATE, day_num: CURRENT_OMAN_WEEKDAY, period: 1,
    class_name: "9/1", subject: null, teacher_name: null, reported_by: "Teacher A",
    status: "pending", reviewed_by: null, reviewed_at: null,
    created_at: new Date().toISOString(),
  }] }, deps);
  assertEquals(response.status, 200);
  assertEquals(calls.find(([kind]) => kind === "upsert")?.[2], { onConflict: "id" });
  assert(calls.some(([kind, table]) => kind === "from" && table === "classes"));
});

Deno.test("duty report gateway rejects wrong reporter, wrong weekday, old dates and teacher review changes", async () => {
  const reporter: AppDataPrincipal = {
    type: "teacher", name: "Teacher A", permissions: { category: "الرياضيات" },
  };
  const makeRow = (overrides: Record<string, unknown> = {}) => ({
    id: "duty-2", date_str: CURRENT_OMAN_DATE, day_num: CURRENT_OMAN_WEEKDAY, period: 1,
    class_name: "9/1", reported_by: "Teacher A", status: "pending",
    created_at: new Date().toISOString(), ...overrides,
  });
  const wrongReporter = fixture({ principal: reporter, dutySetting: { subjectDays: { "الرياضيات": CURRENT_OMAN_WEEKDAY } } });
  assertEquals((await request({ table: "duty_reports", rows: [makeRow({ reported_by: "Teacher B" })] }, wrongReporter.deps)).status, 403);
  assertEquals(wrongReporter.calls.some(([kind]) => kind === "upsert"), false);

  const wrongDay = fixture({ principal: reporter, dutySetting: { subjectDays: { "الرياضيات": OTHER_OMAN_WEEKDAY } } });
  assertEquals((await request({ table: "duty_reports", rows: [makeRow()] }, wrongDay.deps)).status, 403);
  assertEquals(wrongDay.calls.some(([kind]) => kind === "upsert"), false);

  const oldDate = fixture({ principal: reporter, dutySetting: { subjectDays: { "الرياضيات": CURRENT_OMAN_WEEKDAY } } });
  assertEquals((await request({ table: "duty_reports", rows: [makeRow({ date_str: "2026-12-27", day_num: "الأحد" })] }, oldDate.deps)).status, CURRENT_OMAN_DATE === "2026-12-27" ? 200 : 403);

  const unknownClass = fixture({ principal: reporter, dutySetting: { subjectDays: { "الرياضيات": CURRENT_OMAN_WEEKDAY } }, schoolClasses: ["10/1"] });
  assertEquals((await request({ table: "duty_reports", rows: [makeRow()] }, unknownClass.deps)).status, 403);

  const reviewChange = fixture({ principal: reporter, dutySetting: { subjectDays: { "الرياضيات": CURRENT_OMAN_WEEKDAY } } });
  assertEquals((await request({ table: "duty_reports", rows: [makeRow({ status: "absence", reviewed_by: "Teacher A" })] }, reviewChange.deps)).status, 403);
  assertEquals(reviewChange.calls.some(([kind]) => kind === "upsert"), false);

  const closedStart = (CURRENT_OMAN_MINUTES + 2) % (24 * 60);
  const closedEnd = (CURRENT_OMAN_MINUTES + 3) % (24 * 60);
  const closedPeriod = fixture({
    principal: reporter,
    dutySetting: {
      subjectDays: { "الرياضيات": CURRENT_OMAN_WEEKDAY },
      periods: [{ start: formatClock(closedStart), end: formatClock(closedEnd) }],
      graceMinutes: 0,
    },
  });
  assertEquals((await request({ table: "duty_reports", rows: [makeRow()] }, closedPeriod.deps)).status, 403);
  assertEquals(closedPeriod.calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("General Admin retains the existing teacher-window bypass to submit only today's own duty report", async () => {
  const row = {
    id: "admin-duty-new",
    date_str: CURRENT_OMAN_DATE,
    day_num: CURRENT_OMAN_WEEKDAY,
    period: 1,
    class_name: "9/1",
    reported_by: admin.name,
    status: "pending",
    reviewed_by: null,
    reviewed_at: null,
    created_at: new Date().toISOString(),
  };
  const general = fixture({
    principal: admin,
    session: { principal: { type: "admin", name: admin.name } },
    dutySetting: {
      periods: [{ start: formatClock((CURRENT_OMAN_MINUTES + 10) % (24 * 60)), end: formatClock((CURRENT_OMAN_MINUTES + 20) % (24 * 60)) }],
      graceMinutes: 5,
    },
  });
  assertEquals((await request({ table: "duty_reports", rows: [row] }, general.deps)).status, 200);
  assertEquals(general.calls.find(([kind]) => kind === "upsert")?.[2], { onConflict: "id" });

  const historical = fixture({
    principal: admin,
    session: { principal: { type: "admin", name: admin.name } },
  });
  assertEquals((await request({
    table: "duty_reports",
    rows: [{ ...row, id: "admin-duty-old", date_str: "2026-12-27", day_num: "الأحد" }],
  }, historical.deps)).status, 403);
  assertEquals(historical.calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("a delegated duty manager is review-only and cannot create a new duty report", async () => {
  const delegatedAdmin = {
    type: "admin" as const, adminScope: "additional" as const, name: "Duty Manager",
    permissions: { dutyManagement: true },
  };
  const delegated = fixture({
    principal: delegatedAdmin,
    session: { principal: { type: "admin", name: delegatedAdmin.name } },
  });
  const row = {
    id: "new-delegated-duty", date_str: CURRENT_OMAN_DATE, day_num: CURRENT_OMAN_WEEKDAY,
    period: 1, class_name: "9/1", reported_by: delegatedAdmin.name, status: "pending",
    created_at: new Date().toISOString(),
  };
  assertEquals((await request({ table: "duty_reports", rows: [row] }, delegated.deps)).status, 403);
  assertEquals(delegated.calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("a teacher who also manages duty may report on their own assigned period and review existing reports outside that period", async () => {
  const teacherManager: AppDataPrincipal = {
    type: "teacher", name: "Teacher A",
    permissions: { category: "الرياضيات", dutyManagement: true },
  };
  const submitted = fixture({
    principal: teacherManager,
    dutySetting: {
      subjectDays: { "الرياضيات": CURRENT_OMAN_WEEKDAY },
      periods: [{ start: "00:00", end: "23:59" }],
      graceMinutes: 0,
    },
  });
  const ownRow = {
    id: "teacher-manager-new", date_str: CURRENT_OMAN_DATE, day_num: CURRENT_OMAN_WEEKDAY,
    period: 1, class_name: "9/1", reported_by: "Teacher A", status: "pending",
    reviewed_by: null, reviewed_at: null, created_at: new Date().toISOString(),
  };
  assertEquals((await request({ table: "duty_reports", rows: [ownRow] }, submitted.deps)).status, 200);

  const existing = { ...ownRow, id: "teacher-manager-existing", reported_by: "Teacher B", status: "pending" };
  const review = fixture({
    principal: teacherManager,
    existingDutyReports: [existing],
    dutySettingError: { code: "XX000" },
  });
  assertEquals((await request({
    table: "duty_reports", rows: [{ ...existing, status: "absence" }],
  }, review.deps)).status, 200);
  const saved = review.calls.find(([kind]) => kind === "upsert")?.[1] as Record<string, unknown>[];
  assertEquals(saved[0].reported_by, "Teacher B");
  assertEquals(saved[0].reviewed_by, "Teacher A");
});

Deno.test("General Admin and delegated duty managers retain their authorized duty-report review writes", async () => {
  const row = {
    id: "duty-3", date_str: "2026-12-27", day_num: "الأحد", period: 1,
    class_name: "9/1", reported_by: "Teacher A", status: "absence",
    reviewed_by: "مدير النظام العام", reviewed_at: "2026-12-27T05:00:00.000Z",
    created_at: "2026-12-27T03:30:00.000Z",
  };
  const existingRow = { ...row, reviewed_by: "Previous Admin", reviewed_at: "2026-12-27T04:00:00.000Z" };
  const general = fixture({
    principal: admin,
    session: { principal: { type: "admin", name: admin.name } },
    existingDutyReports: [existingRow],
  });
  assertEquals((await request({ table: "duty_reports", rows: [row] }, general.deps)).status, 200);
  const savedGeneral = general.calls.find(([kind]) => kind === "upsert")?.[1] as Record<string, unknown>[];
  assertEquals(savedGeneral[0].reported_by, "Teacher A");
  assertEquals(savedGeneral[0].reviewed_by, admin.name);
  assertEquals(savedGeneral[0].class_name, "9/1");

  const missingRow = fixture({ principal: admin, session: { principal: { type: "admin", name: admin.name } } });
  assertEquals((await request({ table: "duty_reports", rows: [row] }, missingRow.deps)).status, 403);
  assertEquals(missingRow.calls.some(([kind]) => kind === "upsert"), false);

  const delegatedAdmin = {
    type: "admin" as const, adminScope: "additional" as const, name: "Duty Manager",
    permissions: { dutyManagement: true },
  };
  const delegated = fixture({
    principal: delegatedAdmin,
    session: { principal: { type: "admin", name: delegatedAdmin.name } },
    existingDutyReports: [existingRow],
  });
  assertEquals((await request({ table: "duty_reports", rows: [row] }, delegated.deps)).status, 200);
});
