import { assertEquals, assert } from "jsr:@std/assert";
import { handleAppDataGatewayWrite } from "./app_data_gateway_write.ts";
import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const REPORT_DATE = "2026-11-29"; // Sunday in Oman
const NOW_ISO = new Date().toISOString();

function report(overrides: Record<string, unknown> = {}) {
  return {
    id: "duty-qa-1",
    date_str: REPORT_DATE,
    day_num: "الأحد",
    period: 1,
    class_name: "QA_ONLY_CLASS",
    subject: null,
    teacher_name: null,
    reported_by: "Teacher A",
    status: "pending",
    reviewed_by: null,
    reviewed_at: null,
    created_at: NOW_ISO,
    ...overrides,
  };
}

function fixture(options: {
  principal?: AppDataPrincipal;
  existing?: Record<string, unknown>[];
  classNames?: string[];
  dutySettings?: Record<string, unknown> | null;
  dbError?: unknown;
} = {}) {
  const principal: AppDataPrincipal = options.principal ?? {
    type: "teacher",
    name: "Teacher A",
    permissions: { dutyDay: "الأحد", dutyToday: true },
  };
  const existing = options.existing ?? [];
  const classNames = options.classNames ?? ["QA_ONLY_CLASS"];
  const dutySettings = options.dutySettings ?? null;
  const calls: Array<[string, ...unknown[]]> = [];

  const deps = {
    headers,
    db: {
      from(table: string) {
        calls.push(["from", table]);
        let resultRows: Record<string, unknown>[] = [];
        const query: any = {
          select(columns: string) {
            calls.push(["select", table, columns]);
            return this;
          },
          in(column: string, values: unknown[]) {
            calls.push(["in", table, column, values]);
            if (table === "duty_reports" && column === "id") {
              resultRows = existing.filter(row => values.map(String).includes(String(row.id)));
            } else if (table === "classes" && column === "name") {
              resultRows = classNames.filter(name => values.map(String).includes(name)).map(name => ({ name }));
            }
            return this;
          },
          eq(column: string, value: unknown) {
            calls.push(["eq", table, column, value]);
            if (table === "school_settings" && column === "key" && value === "duty_module" && dutySettings) {
              resultRows = [{ value: dutySettings }];
            }
            return this;
          },
          async maybeSingle() {
            return { data: resultRows[0] ?? null, error: null };
          },
          then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
            return Promise.resolve({ data: resultRows, error: null }).then(resolve, reject);
          },
          async upsert(rows: unknown, config: unknown) {
            calls.push(["upsert", table, rows, config]);
            return { error: options.dbError ?? null };
          },
        };
        return query;
      },
    },
    async readSession() {
      return { principal: { type: principal.type, name: principal.name } };
    },
    async currentPrincipal() {
      return principal;
    },
    async resolveScope() {
      return { allowedClasses: [] };
    },
  };
  return { deps, calls, principal };
}

async function request(rows: Record<string, unknown>[], deps: any) {
  const body = { table: "duty_reports", rows };
  return await handleAppDataGatewayWrite(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST",
    headers: { authorization: "Bearer " + "a".repeat(64), "content-type": "application/json" },
    body: JSON.stringify(body),
  }), body, deps);
}

async function responseBody(response: Response) {
  return await response.json();
}

Deno.test("assigned teacher can append an own pending report through the app-session gateway", async () => {
  const { deps, calls } = fixture();
  const row = report();
  const response = await request([row], deps);

  assertEquals(response.status, 200);
  assertEquals(await responseBody(response), { ok: true, table: "duty_reports", saved_count: 1 });
  assert(calls.some(([kind, table]) => kind === "upsert" && table === "duty_reports"));
  const saved = calls.find(([kind, table]) => kind === "upsert" && table === "duty_reports");
  assert(saved);
  assertEquals(saved[3], { onConflict: "id" });
});

Deno.test("teacher category duty-day fallback is resolved from server school settings", async () => {
  const principal: AppDataPrincipal = {
    type: "teacher",
    name: "Teacher A",
    permissions: { category: "QA_ONLY_CATEGORY", dutyToday: true },
  };
  const { deps, calls } = fixture({
    principal,
    dutySettings: { subjectDays: { QA_ONLY_CATEGORY: "الأحد" } },
  });
  const response = await request([report()], deps);

  assertEquals(response.status, 200);
  assert(calls.some(([kind, table, column, key]) =>
    kind === "eq" && table === "school_settings" && column === "key" && key === "duty_module"
  ));
});

Deno.test("teacher cannot create a report for another reporter, another assigned day, or a future school day", async () => {
  const otherReporter = fixture();
  const wrongReporter = await request([report({ reported_by: "Teacher B" })], otherReporter.deps);
  assertEquals(wrongReporter.status, 403);

  const wrongDay = fixture();
  const wrongAssignment = await request([report({ date_str: "2026-11-30", day_num: "الاثنين" })], wrongDay.deps);
  assertEquals(wrongAssignment.status, 403);

  const schoolDayNames: Record<string, string> = {
    Sunday: "الأحد", Monday: "الاثنين", Tuesday: "الثلاثاء", Wednesday: "الأربعاء", Thursday: "الخميس",
  };
  let candidate = Date.now() + 24 * 60 * 60 * 1000;
  let futureSchoolDate = "";
  let futureSchoolDay = "";
  for (let attempt = 0; attempt < 8 && !futureSchoolDate; attempt++, candidate += 24 * 60 * 60 * 1000) {
    const dateParts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date(candidate));
    const values: Record<string, string> = {};
    for (const part of dateParts) if (part.type !== "literal") values[part.type] = part.value;
    const englishDay = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Muscat", weekday: "long",
    }).format(new Date(candidate));
    if (schoolDayNames[englishDay]) {
      futureSchoolDate = `${values.year}-${values.month}-${values.day}`;
      futureSchoolDay = schoolDayNames[englishDay];
    }
  }
  assert(futureSchoolDate && futureSchoolDay, "must find a future Oman school day");
  const permanentDutyTeacher: AppDataPrincipal = {
    type: "teacher",
    name: "Teacher A",
    permissions: { duty: true },
  };
  const future = fixture({ principal: permanentDutyTeacher });
  const futureDate = await request([report({ date_str: futureSchoolDate, day_num: futureSchoolDay })], future.deps);
  assertEquals(futureDate.status, 403);
});

Deno.test("teacher cannot submit reviewed, non-pending, or duplicate duty reports", async () => {
  const reviewed = fixture();
  const reviewedResponse = await request([report({ reviewed_by: "Manager", reviewed_at: NOW_ISO })], reviewed.deps);
  assertEquals(reviewedResponse.status, 403);

  const nonPending = fixture();
  const statusResponse = await request([report({ status: "absence" })], nonPending.deps);
  assertEquals(statusResponse.status, 403);

  const duplicate = fixture();
  const duplicateResponse = await request([report(), report({ class_name: "QA_ONLY_CLASS_2" })], duplicate.deps);
  assertEquals(duplicateResponse.status, 400);
});

Deno.test("teacher cannot append a report for an unregistered class or update an existing report", async () => {
  const outside = fixture({ classNames: [] });
  const noClass = await request([report()], outside.deps);
  assertEquals(noClass.status, 403);

  const existing = fixture({ existing: [report()] });
  const update = await request([report({ status: "absence" })], existing.deps);
  assertEquals(update.status, 403);
  assertEquals(existing.calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("duty manager may update only the status and review metadata of an existing report", async () => {
  const original = report();
  const manager: AppDataPrincipal = {
    type: "teacher",
    name: "Manager A",
    permissions: { dutyManagement: true },
  };
  const { deps, calls } = fixture({ principal: manager, existing: [original] });
  const updated = report({ status: "late", reviewed_by: "Manager A", reviewed_at: NOW_ISO });
  const response = await request([updated], deps);

  assertEquals(response.status, 200);
  assert(calls.some(([kind, table]) => kind === "upsert" && table === "duty_reports"));
});

Deno.test("duty manager cannot fabricate reports or change source facts while reviewing", async () => {
  const manager: AppDataPrincipal = {
    type: "teacher",
    name: "Manager A",
    permissions: { dutyManagement: true },
  };
  const missing = fixture({ principal: manager });
  const fabricated = await request([report({ reviewed_by: "Manager A", reviewed_at: NOW_ISO })], missing.deps);
  assertEquals(fabricated.status, 403);

  const original = report();
  const changed = fixture({ principal: manager, existing: [original] });
  const rewrite = await request([report({
    class_name: "OTHER_CLASS",
    status: "absence",
    reviewed_by: "Manager A",
    reviewed_at: NOW_ISO,
  })], changed.deps);
  assertEquals(rewrite.status, 403);
  assertEquals(changed.calls.some(([kind]) => kind === "upsert"), false);
});

Deno.test("daily permanent duty grants apply only on Sunday through Thursday", async () => {
  const permanent: AppDataPrincipal = {
    type: "teacher",
    name: "Teacher A",
    permissions: { duty: true, dutyToday: false },
  };
  const weekend = fixture({ principal: permanent });
  const weekendResponse = await request([report({ date_str: "2026-11-28", day_num: "السبت" })], weekend.deps);
  assertEquals(weekendResponse.status, 400);

  const schoolDay = fixture({ principal: permanent });
  const validResponse = await request([report()], schoolDay.deps);
  assertEquals(validResponse.status, 200);
});

Deno.test("teacher without an active duty assignment cannot create duty reports", async () => {
  const unassigned: AppDataPrincipal = {
    type: "teacher",
    name: "Teacher A",
    permissions: { dutyToday: false },
  };
  const { deps, calls } = fixture({ principal: unassigned });
  const response = await request([report()], deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([kind]) => kind === "upsert"), false);
});
