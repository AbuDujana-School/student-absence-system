import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync("admin-comprehensive-absence-report-data.js", "utf8");
assert.doesNotMatch(source, /\/rest\/v1\/attendance|XMLHttpRequest|SUPABASE_URL/, "The report reader must not use the public PostgREST endpoint");
const context = { window: {} };
vm.runInNewContext(source, context, { filename: "admin-comprehensive-absence-report-data.js" });
const reader = context.window.AdminAttendanceReportData;
assert.ok(reader, "The report reader must register its public data adapter");

const calls = [];
const pages = [
  {
    ok: true,
    rows: [
      { record_key: "r1", date_str: "2026-12-01", class_name: "9/1", period: 1, teacher_name: "Teacher A", records: { StudentA: "absent" } },
      { record_key: "r2", date_str: "2026-12-02", class_name: "9/1", period: 2, teacher_name: "Teacher A", records: {} },
    ],
    next_offset: 2,
  },
  {
    ok: true,
    rows: [
      { record_key: "r3", date_str: "2026-12-03", class_name: "10/1", period: 1, teacher_name: "Teacher B", records: {} },
    ],
    next_offset: null,
  },
];
const result = await reader.fetchRange({
  from: "2026-12-01",
  to: "2026-12-03",
  pageSize: 2,
  async fetchPage(request) {
    calls.push({ ...request });
    return pages[calls.length - 1];
  },
});
assert.equal(result.rows.length, 3);
assert.equal(result.pages, 2);
assert.equal(calls.length, 2);
assert.equal(calls[0].offset, 0);
assert.equal(calls[1].offset, 2);
assert.equal(calls[0].limit, 2);
assert.equal(result.rows.every(row => row.date_str >= result.from && row.date_str <= result.to), true);

const index = reader.buildIndex(
  result.rows,
  [{ record_key: "r1", date_str: "2026-12-01", class_name: "9/1", period: 1, teacher_name: "Teacher Local", records: { StudentA: "present" } }],
  "2026-12-01",
  "2026-12-03",
);
assert.equal(index["2026-12-01_9/1_p1"].teacher, "Teacher Local");
assert.equal(index["2026-12-01_9/1_p1"].records.StudentA, "present");
assert.equal(index["2026-12-01_9/1_p1"] !== undefined, true);
assert.equal(index["2026-12-10_10/1_p1"], undefined);

await assert.rejects(
  reader.fetchRange({ from: "2026-02-30", to: "2026-03-01", fetchPage: async () => ({ ok: true, rows: [], next_offset: null }) }),
  error => error.status === 400 && /الفترة الزمنية غير صحيحة/.test(error.message),
);
await assert.rejects(
  reader.fetchRange({ from: "2026-01-01", to: "2026-12-31", fetchPage: async () => ({ ok: true, rows: [], next_offset: null }) }),
  error => error.status === 400 && /370 يوماً/.test(error.message),
);
await assert.rejects(
  reader.fetchRange({ from: "2026-12-01", to: "2026-12-02" }),
  error => error.status === 400 && /بوابة بيانات المدرسة/.test(error.message),
);
await assert.rejects(
  reader.fetchRange({
    from: "2026-12-01", to: "2026-12-02", pageSize: 1,
    fetchPage: async () => ({ ok: true, rows: [{ record_key: "r1", date_str: "2026-12-01", class_name: "9/1", period: 1 }], next_offset: 7 }),
  }),
  error => error.status === 422 && /تسلسل صفحات/.test(error.message),
);


await assert.rejects(
  reader.fetchRange({
    from: "2026-12-01", to: "2026-12-02", pageSize: 1,
    fetchPage: async () => ({ ok: true, rows: [{
      record_key: "malformed", date_str: "2026-12-01", class_name: "9/1",
      period: 0, records: {},
    }], next_offset: null }),
  }),
  error => error.status === 422 && /حقول غير صالحة/.test(error.message),
);

console.log("Comprehensive absence report uses bounded authenticated pagination and preserves report index normalization.");
