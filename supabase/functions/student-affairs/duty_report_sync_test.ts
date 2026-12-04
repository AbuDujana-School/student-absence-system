import { assertEquals, assert } from "jsr:@std/assert";
import { handleAppDutyReportSync, canManageDutyReports } from "./duty_report_sync.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const WEDNESDAY = new Date("2026-11-18T07:20:00+04:00");
const settings = {
  subjectDays: { "الرياضيات": "الأربعاء", "اللغة الإنجليزية": "الاثنين" },
  periods: [
    { start: "07:10", end: "07:45" }, { start: "07:45", end: "08:25" },
    { start: "08:25", end: "09:05" }, { start: "09:05", end: "09:45" },
    { start: "10:05", end: "10:40" }, { start: "10:40", end: "11:25" },
    { start: "11:25", end: "12:00" }, { start: "12:00", end: "12:30" },
  ],
  graceMinutes: 5,
};
const teacher = { type: "teacher", name: "Teacher A", permissions: { category: "الرياضيات" } };
const admin = { type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: {} };
const pending = (id = "duty-1") => ({
  id, date_str: "2099-01-01", day_num: "الجمعة", period: 1,
  class_name: "9/1", subject: "forged", teacher_name: "forged",
  reported_by: "Someone Else", status: "pending", reviewed_by: "Forged",
  reviewed_at: "2099-01-01T00:00:00Z", created_at: "2099-01-01T00:00:00Z",
});

function fixture(options: {
  principal?: any;
  session?: boolean;
  classes?: string[];
  reports?: Record<string, unknown>[];
  dutySetting?: unknown;
  now?: Date;
} = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const reports = new Map((options.reports || []).map(row => [String(row.id), structuredClone(row)]));
  const classes = options.classes ?? ["9/1", "9/2"];
  const dutySetting = options.dutySetting === undefined ? settings : options.dutySetting;
  const db = {
    from(table: string) {
      calls.push(["from", table]);
      let filterValue: unknown;
      let filterValues: unknown[] = [];
      const query: any = {
        select(value: string) { calls.push(["select", value]); return this; },
        eq(column: string, value: unknown) { calls.push(["eq", column, value]); filterValue = value; return this; },
        in(column: string, values: unknown[]) { calls.push(["in", column, values]); filterValues = values; return this; },
        async maybeSingle() {
          if (table === "school_settings") return { data: { value: dutySetting }, error: null };
          if (table === "duty_reports") return { data: reports.get(String(filterValue)) || null, error: null };
          return { data: null, error: null };
        },
        async insert(rows: Record<string, unknown>[]) {
          calls.push(["insert", rows]);
          for (const row of rows) reports.set(String(row.id), structuredClone(row));
          return { data: null, error: null };
        },
        update(values: Record<string, unknown>) {
          calls.push(["update", values]);
          return {
            eq(column: string, value: unknown) {
              calls.push(["update_eq", column, value]);
              filterValue = value;
              return {
                select(selection: string) { calls.push(["update_select", selection]); return this; },
                async maybeSingle() {
                  const record = reports.get(String(filterValue));
                  if (!record) return { data: null, error: null };
                  Object.assign(record, values);
                  return { data: { id: record.id }, error: null };
                },
              };
            },
          };
        },
        then(resolve: (value: unknown) => void) {
          let data: Record<string, unknown>[] = [];
          if (table === "duty_reports") data = [...reports.values()].filter(row => filterValues.includes(row.id));
          if (table === "classes") data = classes.filter(name => filterValues.includes(name)).map(name => ({ name }));
          resolve({ data, error: null });
        },
      };
      return query;
    },
  };
  return {
    calls, reports,
    deps: {
      headers, db,
      async readSession() { return options.session === false ? null : { principal: options.principal ?? teacher }; },
      now: () => options.now || WEDNESDAY,
    },
  };
}

async function request(body: unknown, deps: any) {
  return await handleAppDutyReportSync(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST",
    headers: { authorization: "Bearer " + "a".repeat(64), "content-type": "application/json" },
    body: JSON.stringify(body),
  }), body, deps);
}
async function bodyOf(response: Response) { return await response.json(); }

Deno.test("duty report sync rejects missing sessions before touching the database", async () => {
  const { deps, calls } = fixture({ session: false });
  const response = await request({ rows: [pending()] }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("assigned teacher creates a pending report with canonical server identity, date and metadata", async () => {
  const { deps, calls, reports } = fixture({ principal: teacher });
  const response = await request({ rows: [pending()] }, deps);
  assertEquals(response.status, 200);
  assertEquals(await bodyOf(response), { ok: true, saved_count: 1, created_count: 1, reviewed_count: 0, unchanged_count: 0 });
  const saved = reports.get("duty-1")!;
  assertEquals(saved.date_str, "2026-11-18");
  assertEquals(saved.day_num, "الأربعاء");
  assertEquals(saved.class_name, "9/1");
  assertEquals(saved.period, 1);
  assertEquals(saved.reported_by, "Teacher A");
  assertEquals(saved.status, "pending");
  assertEquals(saved.reviewed_by, null);
  assertEquals(saved.reviewed_at, null);
  assertEquals(saved.teacher_name, null);
  assertEquals(saved.subject, null);
  assert(calls.some(([kind, table]) => kind === "from" && table === "duty_reports"));
});

Deno.test("unassigned teacher cannot submit reports and duty-management permission alone is not a reporting assignment", async () => {
  const unassigned = fixture({ principal: { type: "teacher", name: "Teacher B", permissions: {} } });
  const denied = await request({ rows: [pending()] }, unassigned.deps);
  assertEquals(denied.status, 403);
  assertEquals(unassigned.calls.some(([kind]) => kind === "insert"), false);

  const manager = fixture({ principal: { type: "teacher", name: "Duty Manager", permissions: { dutyManagement: true } } });
  const managerDenied = await request({ rows: [pending()] }, manager.deps);
  assertEquals(managerDenied.status, 403);
  assertEquals(manager.calls.some(([kind]) => kind === "insert"), false);
});

Deno.test("report period must be open and valid under Muscat date, weekday and grace settings", async () => {
  const beforeGrace = fixture({ now: new Date("2026-11-18T07:14:00+04:00") });
  assertEquals((await request({ rows: [pending()] }, beforeGrace.deps)).status, 403);
  const afterEnd = fixture({ now: new Date("2026-11-18T07:46:00+04:00") });
  assertEquals((await request({ rows: [pending()] }, afterEnd.deps)).status, 403);
  const wrongDay = fixture({ now: new Date("2026-11-19T07:20:00+04:00") });
  assertEquals((await request({ rows: [pending()] }, wrongDay.deps)).status, 403);
});

Deno.test("full administrator may create a school report in the school-day date without a teacher duty assignment", async () => {
  const { deps, reports } = fixture({ principal: admin });
  const response = await request({ rows: [pending()] }, deps);
  assertEquals(response.status, 200);
  assertEquals(reports.get("duty-1")?.reported_by, admin.name);
});

Deno.test("general administrator duty-period bypass remains available on non-school days", async () => {
  const friday = fixture({ principal: admin, now: new Date("2026-11-20T14:00:00+04:00") });
  const response = await request({ rows: [pending()] }, friday.deps);
  assertEquals(response.status, 200);
  assertEquals(friday.reports.get("duty-1")?.day_num, "الجمعة");
});

Deno.test("additional-admin duty management is review-only and respects explicit overrides", () => {
  assertEquals(canManageDutyReports({ type: "admin", adminScope: "additional", name: "Additional", permissions: { dutyManagement: true } }), true);
  assertEquals(canManageDutyReports({ type: "admin", adminScope: "additional", name: "Additional", permissions: { dutyManagement: true, additionalAdminOverrides: { dutyManagement: false } } }), false);
  assertEquals(canManageDutyReports({ type: "admin", adminScope: "additional", name: "Additional", permissions: { additionalAdminOverrides: { dutyManagement: true } } }), true);
  assertEquals(canManageDutyReports({ type: "teacher", name: "Teacher", permissions: { dutyManagement: true } }), true);
});

Deno.test("duty manager can update only report status and reviewer metadata", async () => {
  const existing = {
    id: "duty-1", date_str: "2026-11-18", day_num: "الأربعاء", period: 1,
    class_name: "9/1", reported_by: "Teacher A", status: "pending",
    reviewed_by: null, reviewed_at: null, created_at: "2026-11-18T03:20:00Z",
  };
  const manager = { type: "admin", adminScope: "additional", name: "Duty Lead", permissions: { dutyManagement: true } };
  const { deps, reports, calls } = fixture({ principal: manager, reports: [existing] });
  const response = await request({ rows: [{ ...pending("duty-1"), class_name: "forged", reported_by: "forged", status: "absence" }] }, deps);
  assertEquals(response.status, 200);
  const saved = reports.get("duty-1")!;
  assertEquals(saved.class_name, "9/1");
  assertEquals(saved.reported_by, "Teacher A");
  assertEquals(saved.date_str, "2026-11-18");
  assertEquals(saved.status, "absence");
  assertEquals(saved.reviewed_by, "Duty Lead");
  assertEquals(saved.reviewed_at, WEDNESDAY.toISOString());
  assert(calls.some(([kind]) => kind === "update"));
});

Deno.test("ordinary teacher cannot review another teacher report", async () => {
  const existing = {
    id: "duty-1", date_str: "2026-11-18", day_num: "الأربعاء", period: 1,
    class_name: "9/1", reported_by: "Teacher B", status: "pending",
  };
  const { deps, calls } = fixture({ principal: teacher, reports: [existing] });
  const response = await request({ rows: [{ ...pending("duty-1"), status: "absence" }] }, deps);
  assertEquals(response.status, 403);
  assertEquals(calls.some(([kind]) => kind === "update"), false);
});

Deno.test("idempotent report retry does not overwrite an existing reviewed row", async () => {
  const existing = {
    id: "duty-1", date_str: "2026-11-18", day_num: "الأربعاء", period: 1,
    class_name: "9/1", reported_by: "Teacher A", status: "absence", reviewed_by: "Duty Lead",
  };
  const { deps, reports } = fixture({ principal: teacher, reports: [existing] });
  const retry = { ...pending(), status: "absence" };
  const response = await request({ rows: [retry] }, deps);
  assertEquals(response.status, 200);
  assertEquals(await bodyOf(response), { ok: true, saved_count: 1, created_count: 0, reviewed_count: 0, unchanged_count: 1 });
  assertEquals(reports.get("duty-1")?.status, "absence");
});

Deno.test("unknown classes, forged duplicate ids and clean pseudo-records are rejected", async () => {
  const unknownClass = fixture({ classes: [] });
  assertEquals((await request({ rows: [pending()] }, unknownClass.deps)).status, 400);
  const duplicate = fixture();
  assertEquals((await request({ rows: [pending(), pending()] }, duplicate.deps)).status, 400);
  const clean = fixture();
  assertEquals((await request({ rows: [{ ...pending(), class_name: "__CLEAN__" }] }, clean.deps)).status, 400);
});

Deno.test("non-general delegated manager cannot use manager grant to bypass the reporting window", async () => {
  const delegated = fixture({
    principal: { type: "admin", adminScope: "additional", name: "Additional", permissions: { dutyManagement: true } },
    now: new Date("2026-11-18T15:30:00+04:00"),
  });
  const response = await request({ rows: [pending()] }, delegated.deps);
  assertEquals(response.status, 403);
  assertEquals(delegated.calls.some(([kind]) => kind === "insert"), false);
});

Deno.test("invalid batch rows and unsupported statuses are rejected before writes", async () => {
  const malformed = fixture();
  assertEquals((await request({ rows: [{ id: "bad/id", class_name: "9/1", period: 1 }] }, malformed.deps)).status, 400);
  assertEquals(malformed.calls.some(([kind]) => kind === "insert"), false);
  const badStatus = fixture({ principal: admin });
  assertEquals((await request({ rows: [{ ...pending(), status: "delete" }] }, badStatus.deps)).status, 400);
  assertEquals(badStatus.calls.some(([kind]) => kind === "insert" || kind === "update"), false);
});
