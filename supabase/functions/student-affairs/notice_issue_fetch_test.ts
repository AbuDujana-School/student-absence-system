import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { fetchNoticeRowsForClasses, fetchNoticeRowsForRangeIfSmall } from "./notice_issue_fetch.ts";

type Response = { data: any[] | null; error: Error | null; count?: number | null };

function mockDb(responses: Response[]) {
  const calls: any[] = [];
  return {
    calls,
    from(table: string) {
      const call: any = { table, orders: [] };
      const query = {
        select(columns: string, options?: unknown) { call.columns = columns; call.selectOptions = options; return query; },
        in(column: string, values: string[]) { call.in = { column, values }; return query; },
        eq(column: string, value: string) { call.eq = { column, value }; return query; },
        gt(column: string, value: string) { call.gt = { column, value }; return query; },
        gte(column: string, value: string) { call.gte = { column, value }; return query; },
        lte(column: string, value: string) { call.lte = { column, value }; return query; },
        order(column: string, options: unknown) { call.orders.push({ column, options }); return query; },
        limit(value: number) {
          call.limit = value;
          calls.push(call);
          return Promise.resolve(responses.shift() || { data: [], error: null, count: 0 });
        },
      };
      return query;
    },
  };
}

Deno.test("notice reader skips empty scopes without querying", async () => {
  const db = mockDb([]);
  assertEquals(await fetchNoticeRowsForClasses(db, "attendance", [], "2026-01-01", "2026-12-31", 2026), []);
  assertEquals(db.calls.length, 0);
});

Deno.test("notice reader batches the authorized classes when the combined result fits", async () => {
  const classes = Array.from({ length: 28 }, (_, index) => `class-${index + 1}`);
  const rows = Array.from({ length: 891 }, (_, index) => ({
    record_key: `attendance-${index}`,
    class_name: classes[index % classes.length],
    date_str: "2026-11-20",
    records: {},
  }));
  const db = mockDb([{ data: rows, error: null, count: 891 }]);

  const result = await fetchNoticeRowsForClasses(db, "attendance", classes, "2026-01-01", "2026-12-31", 2026);

  assertEquals(result.length, 891);
  assertEquals(db.calls.length, 1);
  assertEquals(db.calls[0].in, { column: "class_name", values: classes });
  assertEquals(db.calls[0].gte, { column: "date_str", value: "2026-01-01" });
  assertEquals(db.calls[0].lte, { column: "date_str", value: "2026-12-31" });
  assertEquals(db.calls[0].limit, 5000);
  assertEquals(db.calls[0].selectOptions, { count: "exact" });
  assertEquals(db.calls[0].orders.map((item: any) => item.column), ["date_str", "class_name", "record_key"]);
});

Deno.test("notice reader preserves the per-class 5,000-row safety ceiling", async () => {
  const rows = Array.from({ length: 5000 }, (_, index) => ({ class_name: "9/1", record_key: String(index) }));
  const db = mockDb([{ data: rows, error: null, count: 5000 }]);

  await assertRejects(
    () => fetchNoticeRowsForClasses(db, "attendance", ["9/1", "9/2"], "2026-01-01", "2026-12-31", 2026),
    Error,
    "بلغت سجلات أحد الصفوف الحد الأقصى في سنة 2026",
  );
  assertEquals(db.calls.length, 1);
});

Deno.test("notice reader allows 5,000 combined rows when no individual class reaches the cap", async () => {
  const rows = [
    ...Array.from({ length: 2500 }, (_, index) => ({ class_name: "9/1", record_key: `a-${index}` })),
    ...Array.from({ length: 2500 }, (_, index) => ({ class_name: "9/2", record_key: `b-${index}` })),
  ];
  const db = mockDb([{ data: rows, error: null, count: 5000 }]);

  const result = await fetchNoticeRowsForClasses(db, "attendance", ["9/1", "9/2"], "2026-01-01", "2026-12-31", 2026);

  assertEquals(result.length, 5000);
  assertEquals(db.calls.length, 1);
});

Deno.test("notice reader rejects a row outside the authorized class scope", async () => {
  const db = mockDb([{ data: [{ class_name: "9/2", record_key: "unexpected" }], error: null, count: 1 }]);

  await assertRejects(
    () => fetchNoticeRowsForClasses(db, "attendance", ["9/1"], "2026-01-01", "2026-12-31", 2026),
    Error,
    "وصل سجل من صف خارج النطاق المصرح به",
  );
});

Deno.test("notice reader falls back to per-class reads when the combined result exceeds the batch window", async () => {
  const firstClass = Array.from({ length: 10 }, (_, index) => ({ class_name: "9/1", record_key: `a-${index}` }));
  const secondClass = Array.from({ length: 20 }, (_, index) => ({ class_name: "9/2", record_key: `b-${index}` }));
  const db = mockDb([
    { data: Array.from({ length: 5000 }, () => ({ class_name: "9/1" })), error: null, count: 5001 },
    { data: firstClass, error: null, count: firstClass.length },
    { data: secondClass, error: null, count: secondClass.length },
  ]);

  const result = await fetchNoticeRowsForClasses(db, "behaviors", ["9/1", "9/2"], "2026-01-01", "2026-12-31", 2026);

  assertEquals(result.length, 30);
  assertEquals(db.calls.length, 3);
  assertEquals(db.calls[1].eq, { column: "class_name", value: "9/1" });
  assertEquals(db.calls[2].eq, { column: "class_name", value: "9/2" });
});

Deno.test("notice reader refuses a class that reaches the old per-class cap after fallback", async () => {
  const cappedRows = Array.from({ length: 5000 }, (_, index) => ({ class_name: "9/1", record_key: String(index) }));
  const db = mockDb([
    { data: Array.from({ length: 5000 }, () => ({ class_name: "9/1" })), error: null, count: 5001 },
    { data: cappedRows, error: null, count: cappedRows.length },
    { data: [], error: null, count: 0 },
  ]);

  await assertRejects(
    () => fetchNoticeRowsForClasses(db, "attendance", ["9/1", "9/2"], "2026-01-01", "2026-12-31", 2026),
    Error,
    "بلغت سجلات أحد الصفوف الحد الأقصى في سنة 2026",
  );
  assertEquals(db.calls.length, 3);
});

Deno.test("notice reader falls back even below 5,000 when exact count metadata is absent", async () => {
  const firstClass = [{ class_name: "9/1", record_key: "a-1" }];
  const secondClass = [{ class_name: "9/2", record_key: "b-1" }];
  const db = mockDb([
    { data: Array.from({ length: 1000 }, () => ({ class_name: "9/1" })), error: null, count: null },
    { data: firstClass, error: null, count: firstClass.length },
    { data: secondClass, error: null, count: secondClass.length },
  ]);

  const result = await fetchNoticeRowsForClasses(db, "attendance", ["9/1", "9/2"], "2026-01-01", "2026-12-31", 2026);

  assertEquals(result.length, 2);
  assertEquals(db.calls.length, 3);
  assertEquals(db.calls[1].eq, { column: "class_name", value: "9/1" });
  assertEquals(db.calls[2].eq, { column: "class_name", value: "9/2" });
});

Deno.test("notice reader propagates database errors without returning partial rows", async () => {
  const expected = new Error("synthetic database failure");
  const db = mockDb([{ data: null, error: expected }]);
  await assertRejects(
    () => fetchNoticeRowsForClasses(db, "behaviors", ["9/1"], "2026-01-01", "2026-12-31", 2026),
    Error,
    "تعذر قراءة سجلات المخالفات التاريخية",
  );
});


Deno.test("notice range reader batches a complete multi-year range in one query", async () => {
  const classes = ["9/1", "9/2"];
  const rows = [
    { class_name: "9/1", date_str: "2026-12-31", record_key: "a-1" },
    { class_name: "9/1", date_str: "2027-01-01", record_key: "a-2" },
    { class_name: "9/2", date_str: "2026-11-20", record_key: "b-1" },
  ];
  const db = mockDb([{ data: rows, error: null, count: rows.length }]);
  const result = await fetchNoticeRowsForRangeIfSmall(db, "behaviors", classes, "2000-01-01", "2027-01-01");
  assertEquals(result, [rows[2], rows[0], rows[1]]);
  assertEquals(db.calls.length, 1);
  assertEquals(db.calls[0].in, { column: "class_name", values: classes });
  assertEquals(db.calls[0].gte, { column: "date_str", value: "2000-01-01" });
  assertEquals(db.calls[0].lte, { column: "date_str", value: "2027-01-01" });
  assertEquals(db.calls[0].limit, 1000);
});

Deno.test("notice range reader preserves the per-class per-year ceiling across multiple years", async () => {
  const page = (start: number, end: number, date: string) => Array.from({ length: end - start + 1 }, (_, offset) => ({
    class_name: "9/1", date_str: date, record_key: "k-" + String(start + offset).padStart(4, "0"),
  }));
  const db = mockDb([
    { data: page(1, 1000, "2026-12-31"), error: null, count: 5000 },
    { data: page(1001, 2000, "2026-12-31"), error: null },
    { data: [...page(2001, 2500, "2026-12-31"), ...page(2501, 3000, "2027-01-01")], error: null },
    { data: page(3001, 4000, "2027-01-01"), error: null },
    { data: page(4001, 5000, "2027-01-01"), error: null },
  ]);
  const result = await fetchNoticeRowsForRangeIfSmall(db, "attendance", ["9/1"], "2000-01-01", "2027-01-01");
  assertEquals(result?.length, 5000);
  assertEquals(db.calls.length, 5);
  assertEquals(db.calls[1].gt, { column: "record_key", value: "k-1000" });
});

Deno.test("notice range reader rejects one class reaching its annual limit", async () => {
  const page = (start: number, end: number) => Array.from({ length: end - start + 1 }, (_, offset) => ({
    class_name: "9/1", date_str: "2026-11-20", record_key: "k-" + String(start + offset).padStart(4, "0"),
  }));
  const db = mockDb([
    { data: page(1, 1000), error: null, count: 5000 },
    { data: page(1001, 2000), error: null },
    { data: page(2001, 3000), error: null },
    { data: page(3001, 4000), error: null },
    { data: page(4001, 5000), error: null },
  ]);
  await assertRejects(
    () => fetchNoticeRowsForRangeIfSmall(db, "behaviors", ["9/1"], "2000-01-01", "2027-01-01"),
    Error,
    "بلغت سجلات أحد الصفوف الحد الأقصى في سنة 2026",
  );
  assertEquals(db.calls.length, 5);
});

Deno.test("notice range reader returns null for large, incomplete, or uncounted ranges", async () => {
  const classes = ["9/1", "9/2"];
  const fullLimit = Array.from({ length: 1000 }, (_, index) => ({ class_name: "9/1", date_str: "2026-01-01", record_key: "a-" + index }));
  const tooLarge = mockDb([{ data: fullLimit, error: null, count: 5001 }]);
  assertEquals(await fetchNoticeRowsForRangeIfSmall(tooLarge, "attendance", classes, "2000-01-01", "2027-01-01"), null);
  const incomplete = mockDb([{ data: fullLimit.slice(0, 100), error: null, count: 5000 }]);
  assertEquals(await fetchNoticeRowsForRangeIfSmall(incomplete, "attendance", classes, "2000-01-01", "2027-01-01"), null);
  const noExactCount = mockDb([{ data: fullLimit.slice(0, 100), error: null, count: null }]);
  assertEquals(await fetchNoticeRowsForRangeIfSmall(noExactCount, "attendance", classes, "2000-01-01", "2027-01-01"), null);
});

Deno.test("notice range reader rejects rows outside the authorized class scope", async () => {
  const db = mockDb([{ data: [{ class_name: "10/1", date_str: "2026-11-20", record_key: "out" }], error: null, count: 1 }]);
  await assertRejects(
    () => fetchNoticeRowsForRangeIfSmall(db, "behaviors", ["9/1"], "2000-01-01", "2027-01-01"),
    Error,
    "وصل سجل من صف خارج النطاق المصرح به",
  );
});

Deno.test("notice range reader skips an empty class scope without querying", async () => {
  const db = mockDb([]);
  assertEquals(await fetchNoticeRowsForRangeIfSmall(db, "behaviors", [], "2000-01-01", "2027-01-01"), []);
  assertEquals(db.calls.length, 0);
});


Deno.test("notice reader paginates the per-class fallback and verifies the exact row count", async () => {
  const firstPage = Array.from({ length: 1000 }, (_, index) => ({
    class_name: "9/1", date_str: "2026-11-20", record_key: "k-" + String(index + 1).padStart(4, "0"),
  }));
  const secondPage = Array.from({ length: 500 }, (_, index) => ({
    class_name: "9/1", date_str: "2026-11-21", record_key: "k-" + String(index + 1001).padStart(4, "0"),
  }));
  const db = mockDb([
    { data: Array.from({ length: 5000 }, () => ({ class_name: "9/1" })), error: null, count: 5001 },
    { data: firstPage, error: null, count: 1500 },
    { data: secondPage, error: null },
  ]);
  const result = await fetchNoticeRowsForClasses(db, "behaviors", ["9/1"], "2026-01-01", "2026-12-31", 2026);
  assertEquals(result.length, 1500);
  assertEquals(db.calls.length, 3);
  assertEquals(db.calls[1].limit, 1000);
  assertEquals(db.calls[2].gt, { column: "record_key", value: "k-1000" });
});

Deno.test("notice reader fails closed if a fallback page ends before the exact count", async () => {
  const firstPage = Array.from({ length: 1000 }, (_, index) => ({
    class_name: "9/1", date_str: "2026-11-20", record_key: "k-" + String(index + 1).padStart(4, "0"),
  }));
  const db = mockDb([
    { data: Array.from({ length: 5000 }, () => ({ class_name: "9/1" })), error: null, count: 5001 },
    { data: firstPage, error: null, count: 1500 },
    { data: [], error: null },
  ]);
  await assertRejects(
    () => fetchNoticeRowsForClasses(db, "behaviors", ["9/1"], "2026-01-01", "2026-12-31", 2026),
    Error,
    "انتهت صفحات القراءة قبل العدد الدقيق",
  );
});


Deno.test("notice range reader keyset-paginates the complete small multi-year result", async () => {
  const firstPage = Array.from({ length: 1000 }, (_, index) => ({
    class_name: "9/1", date_str: "2026-11-20", record_key: "r-" + String(index + 1).padStart(4, "0"),
  }));
  const secondPage = Array.from({ length: 500 }, (_, index) => ({
    class_name: "9/2", date_str: "2027-01-01", record_key: "r-" + String(index + 1001).padStart(4, "0"),
  }));
  const db = mockDb([
    { data: firstPage, error: null, count: 1500 },
    { data: secondPage, error: null },
  ]);
  const result = await fetchNoticeRowsForRangeIfSmall(db, "attendance", ["9/1", "9/2"], "2000-01-01", "2027-01-01");
  assertEquals(result?.length, 1500);
  assertEquals(db.calls.length, 2);
  assertEquals(db.calls[0].limit, 1000);
  assertEquals(db.calls[1].gt, { column: "record_key", value: "r-1000" });
});

Deno.test("notice range reader returns null when a keyset page cannot complete the exact count", async () => {
  const firstPage = Array.from({ length: 1000 }, (_, index) => ({
    class_name: "9/1", date_str: "2026-11-20", record_key: "r-" + String(index + 1).padStart(4, "0"),
  }));
  const db = mockDb([
    { data: firstPage, error: null, count: 1500 },
    { data: [], error: null },
  ]);
  const result = await fetchNoticeRowsForRangeIfSmall(db, "attendance", ["9/1"], "2000-01-01", "2027-01-01");
  assertEquals(result, null);
});
