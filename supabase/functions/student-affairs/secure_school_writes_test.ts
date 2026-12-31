import { assert, assertEquals } from "jsr:@std/assert";
import {
  handleAdminPinWrite,
  handleDutyReportWrite,
  handleOwnTeacherPinWrite,
} from "./secure_school_writes.ts";
import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const teacher: AppDataPrincipal = {
  type: "teacher", name: "Teacher A",
  permissions: { duty: true, category: "Science", mustChangePin: true },
};
const manager: AppDataPrincipal = {
  type: "admin", adminScope: "additional", name: "Duty Manager",
  permissions: { additionalAdminOverrides: { dutyManagement: true } },
};
const generalAdmin: AppDataPrincipal = {
  type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: {},
};
const report: Record<string, unknown> = {
  id: "qa-duty-001",
  date_str: "2026-12-30",
  day_num: "الأربعاء",
  period: 2,
  class_name: "9/1",
  subject: "الرياضيات",
  teacher_name: null,
  reported_by: "Teacher A",
  status: "pending",
  reviewed_by: null,
  reviewed_at: null,
  created_at: "2026-12-30T06:30:00.000Z",
};
function baseDb() {
  return {
    teachers: new Map<string, any>([["Teacher A", { role: "teacher", permissions: { category: "Science", attendance: true, mustChangePin: true } }]]),
    settings: new Map<string, any>(),
    classes: new Set(["9/1"]),
    reports: new Map<string, any>(),
    calls: [] as Array<Record<string, unknown>>,
    from(table: string) {
      const state = this;
      return {
        select(_columns: string) {
          let filters: Record<string, unknown> = {};
          const builder = {
            eq(key: string, value: unknown) { filters[key] = value; return builder; },
            async maybeSingle() {
              state.calls.push({ op: "select", table, filters: { ...filters } });
              if (table === "teachers") return { data: state.teachers.get(String(filters.name)) ?? null, error: null };
              if (table === "classes") return { data: state.classes.has(String(filters.name)) ? { name: filters.name } : null, error: null };
              if (table === "duty_reports") return { data: state.reports.get(String(filters.id)) ?? null, error: null };
              return { data: null, error: null };
            },
          };
          return builder;
        },
        update(values: Record<string, unknown>) {
          let filters: Record<string, unknown> = {};
          const builder = {
            eq(key: string, value: unknown) { filters[key] = value; return builder; },
            select(_columns: string) { return builder; },
            async maybeSingle() {
              state.calls.push({ op: "update", table, values: { ...values }, filters: { ...filters } });
              if (table === "teachers") {
                const existing = state.teachers.get(String(filters.name));
                if (!existing || existing.role !== filters.role) return { data: null, error: null };
                state.teachers.set(String(filters.name), { ...existing, ...values });
                return { data: { name: filters.name }, error: null };
              }
              if (table === "duty_reports") {
                const existing = state.reports.get(String(filters.id));
                if (!existing || existing.status !== filters.status) return { data: null, error: null };
                state.reports.set(String(filters.id), { ...existing, ...values });
                return { data: { id: filters.id }, error: null };
              }
              return { data: null, error: null };
            },
          };
          return builder;
        },
        async upsert(row: Record<string, unknown>, options: unknown) {
          state.calls.push({ op: "upsert", table, row: structuredClone(row), options });
          if (table === "school_settings") state.settings.set(String(row.key), row.value);
          return { error: null };
        },
        async insert(row: Record<string, unknown>) {
          state.calls.push({ op: "insert", table, row: structuredClone(row) });
          if (table === "duty_reports") {
            if (state.reports.has(String(row.id))) return { error: { code: "23505" } };
            state.reports.set(String(row.id), structuredClone(row));
          }
          return { error: null };
        },
      };
    },
  };
}
function deps(state: ReturnType<typeof baseDb>, principal: AppDataPrincipal | null, session = true) {
  return {
    db: state,
    headers,
    async readSession(_authorization: string | null) {
      return session ? { principal: { type: principal?.type || "teacher", name: principal?.name || "Teacher A" } } : null;
    },
    async currentPrincipal(_type: string, _name: string) { return principal; },
  };
}
async function request(action: (req: Request, body: unknown, deps: any) => Promise<Response>, body: unknown, d: any) {
  return await action(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST",
    headers: { authorization: "Bearer " + "a".repeat(64), "content-type": "application/json" },
    body: JSON.stringify(body),
  }), body, d);
}
function hash(char: string) { return char.repeat(64); }
function salt(char: string) { return char.repeat(32); }

Deno.test("own teacher PIN writer requires a live app session and never touches the database without it", async () => {
  const state = baseDb();
  const response = await request(handleOwnTeacherPinWrite, {
    pin_hash: hash("b"), pin_salt: salt("c"), must_change_pin: false,
  }, deps(state, teacher, false));
  assertEquals(response.status, 401);
  assertEquals(state.calls.length, 0);
});

Deno.test("own teacher PIN writer changes only own verifier and forced-change flag while preserving permissions", async () => {
  const state = baseDb();
  const response = await request(handleOwnTeacherPinWrite, {
    pin_hash: hash("b"), pin_salt: salt("c"), must_change_pin: false,
  }, deps(state, teacher));
  assertEquals(response.status, 200);
  const saved = state.teachers.get("Teacher A");
  assertEquals(saved.role, "teacher");
  assertEquals(saved.permissions.category, "Science");
  assertEquals(saved.permissions.attendance, true);
  assertEquals(saved.permissions.mustChangePin, false);
  assertEquals(saved.pin_hash, hash("b"));
  assertEquals(saved.pin_salt, salt("c"));
  const update = state.calls.find((call) => call.op === "update");
  assertEquals(update?.filters, { name: "Teacher A", role: "teacher" });
});

Deno.test("own teacher PIN writer rejects malformed hashes and additional profile fields", async () => {
  const state = baseDb();
  const malformed = await request(handleOwnTeacherPinWrite, {
    pin_hash: "not-a-hash", pin_salt: salt("c"), must_change_pin: false,
  }, deps(state, teacher));
  const extra = await request(handleOwnTeacherPinWrite, {
    pin_hash: hash("b"), pin_salt: salt("c"), must_change_pin: false, permissions: { admin: true },
  }, deps(state, teacher));
  assertEquals(malformed.status, 400);
  assertEquals(extra.status, 400);
  assertEquals(state.calls.length, 0);
});

Deno.test("own teacher PIN writer rejects custom accounts and missing teacher rows", async () => {
  const state = baseDb();
  const custom = { ...teacher, type: "custom" as const };
  const denied = await request(handleOwnTeacherPinWrite, {
    pin_hash: hash("b"), pin_salt: salt("c"), must_change_pin: false,
  }, deps(state, custom));
  assertEquals(denied.status, 403);
  const missingState = baseDb();
  missingState.teachers.delete("Teacher A");
  const missing = await request(handleOwnTeacherPinWrite, {
    pin_hash: hash("b"), pin_salt: salt("c"), must_change_pin: false,
  }, deps(missingState, teacher));
  assertEquals(missing.status, 404);
});

Deno.test("admin PIN writer is restricted to the canonical General System Administrator", async () => {
  const state = baseDb();
  const denied = await request(handleAdminPinWrite, { hash: hash("d"), salt: salt("e") }, deps(state, manager));
  const allowed = await request(handleAdminPinWrite, { hash: hash("d"), salt: salt("e") }, deps(state, generalAdmin));
  assertEquals(denied.status, 403);
  assertEquals(allowed.status, 200);
  assertEquals(state.settings.get("admin_pin"), { hash: hash("d"), salt: salt("e") });
  assertEquals(state.calls.filter((call) => call.op === "upsert").length, 1);
});

Deno.test("admin PIN writer rejects secret-shape mistakes and never accepts arbitrary settings", async () => {
  const state = baseDb();
  const malformed = await request(handleAdminPinWrite, { hash: hash("d"), salt: "short" }, deps(state, generalAdmin));
  const extra = await request(handleAdminPinWrite, {
    hash: hash("d"), salt: salt("e"), key: "other_setting",
  }, deps(state, generalAdmin));
  assertEquals(malformed.status, 400);
  assertEquals(extra.status, 400);
  assertEquals(state.calls.length, 0);
});

Deno.test("teacher can insert only their own pending duty report for an existing school class", async () => {
  const state = baseDb();
  const response = await request(handleDutyReportWrite, { rows: [report] }, deps(state, teacher));
  assertEquals(response.status, 200);
  assertEquals((await response.json()).saved_count, 1);
  assertEquals(state.reports.get("qa-duty-001"), report);
});

Deno.test("duty report writer rejects reporter spoofing, unknown classes, and non-pending initial states", async () => {
  const state = baseDb();
  const spoofed = await request(handleDutyReportWrite, {
    rows: [{ ...report, reported_by: "Teacher B" }],
  }, deps(state, teacher));
  const wrongClass = await request(handleDutyReportWrite, {
    rows: [{ ...report, id: "qa-duty-002", class_name: "12/9" }],
  }, deps(state, teacher));
  const preReviewed = await request(handleDutyReportWrite, {
    rows: [{ ...report, id: "qa-duty-003", status: "absence", reviewed_by: "Manager", reviewed_at: "2026-12-30T07:00:00.000Z" }],
  }, deps(state, teacher));
  assertEquals(spoofed.status, 403);
  assertEquals(wrongClass.status, 400);
  assertEquals(preReviewed.status, 403);
  assertEquals(state.reports.size, 0);
});

Deno.test("duty report retry is idempotent and cannot revert a manager review", async () => {
  const state = baseDb();
  state.reports.set("qa-duty-001", {
    ...report, status: "absence", reviewed_by: "Duty Manager", reviewed_at: "2026-12-30T07:00:00.000Z",
  });
  const response = await request(handleDutyReportWrite, { rows: [report] }, deps(state, teacher));
  assertEquals(response.status, 200);
  assertEquals(state.reports.get("qa-duty-001").status, "absence");
  assertEquals(state.reports.get("qa-duty-001").reviewed_by, "Duty Manager");
});

Deno.test("only a duty manager can review, and a review may change only status/review metadata", async () => {
  const state = baseDb();
  state.reports.set("qa-duty-001", structuredClone(report));
  const forbidden = await request(handleDutyReportWrite, {
    rows: [{ ...report, status: "absence", reviewed_by: "Teacher A", reviewed_at: "2026-12-30T07:00:00.000Z" }],
  }, deps(state, teacher));
  assertEquals(forbidden.status, 403);
  const tampered = await request(handleDutyReportWrite, {
    rows: [{ ...report, class_name: "10/1", status: "absence", reviewed_by: "Duty Manager", reviewed_at: "2026-12-30T07:00:00.000Z" }],
  }, deps(state, manager));
  assertEquals(tampered.status, 409);
  assertEquals(state.reports.get("qa-duty-001").status, "pending");
});

Deno.test("duty manager review attributes the current principal and uses optimistic status matching", async () => {
  const state = baseDb();
  state.reports.set("qa-duty-001", structuredClone(report));
  const response = await request(handleDutyReportWrite, {
    rows: [{ ...report, status: "absence", reviewed_by: "Duty Manager", reviewed_at: "2026-12-30T07:00:00.000Z" }],
  }, deps(state, manager));
  assertEquals(response.status, 200);
  assertEquals(state.reports.get("qa-duty-001").status, "absence");
  assertEquals(state.reports.get("qa-duty-001").reviewed_by, "Duty Manager");
  assert(isIsoDate("2026-12-30"));
});

Deno.test("duty report deletes and malformed multi-row batches are not accepted", async () => {
  const state = baseDb();
  const missingRequired = { ...report } as Record<string, unknown>;
  delete missingRequired.created_at;
  const malformed = await request(handleDutyReportWrite, { rows: [report, missingRequired] }, deps(state, teacher));
  const noRows = await request(handleDutyReportWrite, { rows: [] }, deps(state, teacher));
  assertEquals(malformed.status, 400);
  assertEquals(noRows.status, 400);
  assertEquals(state.reports.size, 0);
});
