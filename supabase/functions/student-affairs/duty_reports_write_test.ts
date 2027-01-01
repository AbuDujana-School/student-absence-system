import { assertEquals } from "jsr:@std/assert";
import { writeDutyReportsSafely } from "./duty_reports_write.ts";

type Stored = Record<string, unknown>;
function fixture(options: { existing?: Stored[]; readError?: boolean; writeError?: boolean; lostUpdate?: boolean } = {}) {
  const calls: Array<{ table: string; operation: string; args: unknown[] }> = [];
  const stored = (options.existing || []).map(row => ({ ...row }));
  const db = {
    from(table: string) {
      let filterId: string | null = null;
      let filterReporter: unknown = undefined;
      let filterCreatedAt: unknown = undefined;
      return {
        select(columns: string) {
          calls.push({ table, operation: "select", args: [columns] });
          return {
            in(column: string, values: string[]) {
              calls.push({ table, operation: "in", args: [column, values] });
              return Promise.resolve({
                data: options.readError ? null : stored.filter(row => values.includes(String(row.id))),
                error: options.readError ? new Error("read failed") : null,
              });
            },
          };
        },
        async upsert(rows: Stored[], config: Stored) {
          calls.push({ table, operation: "upsert", args: [rows, config] });
          if (options.writeError) return { error: new Error("write failed") };
          for (const row of rows) {
            if (stored.some(existing => existing.id === row.id)) continue;
            stored.push({ ...row });
          }
          return { error: null };
        },
        update(row: Stored) {
          calls.push({ table, operation: "update", args: [row] });
          return {
            eq(column: string, value: unknown) {
              if (column === "id") filterId = String(value);
              if (column === "reported_by") filterReporter = value;
              if (column === "created_at") filterCreatedAt = value;
              return {
                eq(nextColumn: string, nextValue: unknown) {
                  if (nextColumn === "reported_by") filterReporter = nextValue;
                  if (nextColumn === "created_at") filterCreatedAt = nextValue;
                  return {
                    select(columns: string) {
                      calls.push({ table, operation: "select-after-update", args: [columns] });
                      return {
                        async maybeSingle() {
                          if (options.writeError || options.lostUpdate) return { data: null, error: options.writeError ? new Error("write failed") : null };
                          const found = stored.find(item => String(item.id) === filterId &&
                            item.reported_by === filterReporter && item.created_at === filterCreatedAt);
                          if (!found) return { data: null, error: null };
                          Object.assign(found, row);
                          return { data: { id: found.id }, error: null };
                        },
                      };
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
  return { db, calls, stored };
}
const teacher = { type: "teacher" as const, name: "Teacher A", permissions: {} };
const manager = { type: "admin" as const, adminScope: "additional" as const, name: "Duty Manager", permissions: { dutyManagement: true } };
const report = (id: string, extra: Stored = {}): Stored => ({
  id, date_str: "2026-12-20", day_num: "الأحد", period: "1", class_name: "9/1",
  subject: "رياضيات", teacher_name: null, reported_by: "Teacher A", status: "pending",
  reviewed_by: null, reviewed_at: null, created_at: "2026-12-20T06:30:00.000Z",
  ...extra,
});

Deno.test("teacher can submit only a new pending report under their own identity", async () => {
  const { db, stored, calls } = fixture();
  const result = await writeDutyReportsSafely(db, teacher, [report("new-1")]);
  assertEquals(result.status, 200);
  assertEquals(stored.length, 1);
  assertEquals(stored[0].reported_by, teacher.name);
  assertEquals(stored[0].status, "pending");
  assertEquals(stored[0].reviewed_by, null);
  assertEquals(stored[0].reviewed_at, null);
  assertEquals(calls.filter(call => call.operation === "upsert").length, 1);
});

Deno.test("teacher cannot spoof reporter identity or submit reviewed/completed reports", async () => {
  for (const row of [
    report("spoof", { reported_by: "Teacher B" }),
    report("reviewed", { reviewed_by: "Manager" }),
    report("reviewed-at", { reviewed_at: "2026-12-20T07:00:00Z" }),
    report("complete", { status: "complete" }),
  ]) {
    const { db, calls } = fixture();
    const result = await writeDutyReportsSafely(db, teacher, [row]);
    assertEquals(result.status, 403);
    assertEquals(calls.some(call => call.operation === "upsert" || call.operation === "update"), false);
  }
});

Deno.test("teacher offline retries use conflict-ignore and never update an existing report", async () => {
  const existing = report("same-id", { subject: "Original" });
  const { db, stored, calls } = fixture({ existing: [existing] });
  const result = await writeDutyReportsSafely(db, teacher, [report("same-id", { subject: "Tampered" })]);
  assertEquals(result.status, 200);
  assertEquals(stored[0].subject, "Original");
  assertEquals(calls.some(call => call.operation === "upsert" && (call.args[1] as Stored).ignoreDuplicates === true), true);
  assertEquals(calls.some(call => call.operation === "update"), false);
});

Deno.test("duty manager can update a report but cannot change its original reporter or creation time", async () => {
  const original = report("managed", { created_at: "2026-12-20T06:00:00Z" });
  const { db, stored, calls } = fixture({ existing: [original] });
  const result = await writeDutyReportsSafely(db, manager, [
    report("managed", { reported_by: "Attacker", created_at: "1999-01-01T00:00:00Z", status: "complete" }),
  ]);
  assertEquals(result.status, 200);
  assertEquals(stored[0].reported_by, "Teacher A");
  assertEquals(stored[0].created_at, "2026-12-20T06:00:00Z");
  assertEquals(stored[0].status, "complete");
  assertEquals(stored[0].reviewed_by, manager.name);
  assertEquals(typeof stored[0].reviewed_at, "string");
  assertEquals(calls.some(call => call.operation === "update"), true);
});

Deno.test("manager update is rejected if the row changed after the authorization read", async () => {
  const { db } = fixture({ existing: [report("race")], lostUpdate: true });
  const result = await writeDutyReportsSafely(db, manager, [report("race", { status: "complete" })]);
  assertEquals(result.status, 409);
});

Deno.test("malformed and duplicate report identifiers are rejected before any write", async () => {
  for (const rows of [
    [report("")],
    [report("duplicate"), report("duplicate")],
    [report("missing-class", { class_name: "" })],
    [report("missing-reporter", { reported_by: "" })],
  ]) {
    const { db, calls } = fixture();
    const result = await writeDutyReportsSafely(db, teacher, rows);
    assertEquals(result.status, 400);
    assertEquals(calls.some(call => call.operation === "upsert" || call.operation === "update"), false);
  }
});

Deno.test("read failures and database write failures never claim success", async () => {
  const failedRead = fixture({ readError: true });
  assertEquals((await writeDutyReportsSafely(failedRead.db, teacher, [report("read")])).status, 500);
  const failedWrite = fixture({ writeError: true });
  assertEquals((await writeDutyReportsSafely(failedWrite.db, teacher, [report("write")])).status, 500);
});
