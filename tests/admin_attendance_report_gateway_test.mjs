import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../admin-comprehensive-absence-report-data.js", import.meta.url), "utf8");
const sandbox = { window: {}, Date, Object, Array, Number, String, RangeError, Error, Promise, Set, Map };
vm.runInNewContext(source, sandbox, { filename: "admin-comprehensive-absence-report-data.js" });
const reader = sandbox.window.AdminAttendanceReportData;

test("comprehensive absence report reads every page only through the authenticated gateway callback", async () => {
  const requests = [];
  const result = await reader.fetchRange({
    from: "2026-12-01",
    to: "2026-12-03",
    pageSize: 2,
    fetchPage: async request => {
      requests.push(request);
      if (request.offset === 0) {
        return {
          rows: [
            { record_key: "r1", date_str: "2026-12-01", class_name: "10/1", period: 1 },
            { record_key: "outside", date_str: "2026-11-30", class_name: "10/1", period: 2 },
          ],
          next_offset: 2,
        };
      }
      return {
        rows: [{ record_key: "r2", date_str: "2026-12-03", class_name: "10/2", period: 2 }],
        next_offset: null,
      };
    },
  });

  assert.equal(result.pages, 2);
  assert.equal(JSON.stringify(result.rows.map(row => row.record_key)), JSON.stringify(["r1", "r2"]));
  assert.equal(JSON.stringify(requests), JSON.stringify([
    { table: "attendance", from_date: "2026-12-01", to_date: "2026-12-03", offset: 0, limit: 2 },
    { table: "attendance", from_date: "2026-12-01", to_date: "2026-12-03", offset: 2, limit: 2 },
  ]));
});

test("report reader fails closed when the app-session gateway callback is missing", async () => {
  await assert.rejects(
    reader.fetchRange({ from: "2026-12-01", to: "2026-12-02" }),
    /بوابة البيانات/,
  );
});

test("report reader rejects repeated or non-contiguous pagination offsets", async () => {
  await assert.rejects(reader.fetchRange({
    from: "2026-12-01",
    to: "2026-12-02",
    pageSize: 2,
    fetchPage: async () => ({
      rows: [
        { record_key: "r1", date_str: "2026-12-01", class_name: "10/1", period: 1 },
        { record_key: "r2", date_str: "2026-12-01", class_name: "10/1", period: 2 },
      ],
      next_offset: 1,
    }),
  }), /مؤشر متابعة/);
});

test("dirty local attendance rows override the cloud snapshot only inside the selected range", () => {
  const index = reader.buildIndex([
    { date_str: "2026-12-01", class_name: "10/1", period: 1, teacher_name: "Cloud", records: { Student: "absent" } },
  ], [
    { date: "2026-12-01", className: "10/1", period: 1, teacher: "Local", records: { Student: "present" } },
    { date: "2026-11-30", className: "10/1", period: 1, teacher: "Old", records: {} },
  ], "2026-12-01", "2026-12-03");

  assert.equal(index["2026-12-01_10/1_p1"].teacher, "Local");
  assert.equal(index["2026-11-30_10/1_p1"], undefined);
});

test("report data module contains no anonymous REST or XHR transport", () => {
  assert.doesNotMatch(source, /\/rest\/v1\//);
  assert.doesNotMatch(source, /XMLHttpRequest/);
});
