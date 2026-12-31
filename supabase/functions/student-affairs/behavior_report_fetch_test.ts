import assert from "node:assert/strict";
import { fetchBehaviorReportRows } from "./behavior_report_fetch.ts";

function fixture(count: number, serverPageCap = 1000, fault?: string) {
  const data = Array.from({ length: count }, (_, index) => ({
    record_key: String(index).padStart(6, "0"),
    class_name: "9/1",
    date_str: "2026-12-01",
    period: index % 8 + 1,
    teacher_name: "Synthetic Teacher",
    records: { "Synthetic Student": { type: "talking", note: "" } },
  }));
  const calls: Array<{ cursor: string | null; exact: boolean; limit: number }> = [];
  const db = {
    from(table: string) {
      assert.equal(table, "behaviors");
      let cursor: string | null = null;
      let exact = false;
      let limit = 0;
      const query: any = {
        select(fields: string, options?: any) {
          assert.equal(fields, "record_key,date_str,class_name,period,teacher_name,records");
          exact = options?.count === "exact";
          return query;
        },
        in(field: string, values: string[]) {
          assert.equal(field, "class_name");
          assert.deepEqual(values, ["9/1"]);
          return query;
        },
        gte(field: string, value: string) {
          assert.equal(field, "date_str");
          assert.equal(value, "2026-12-01");
          return query;
        },
        lte(field: string, value: string) {
          assert.equal(field, "date_str");
          assert.equal(value, "2026-12-31");
          return query;
        },
        order(field: string, options: any) {
          assert.equal(field, "record_key");
          assert.equal(options.ascending, true);
          return query;
        },
        limit(value: number) {
          limit = value;
          return query;
        },
        gt(field: string, value: string) {
          assert.equal(field, "record_key");
          cursor = value;
          return query;
        },
        then(resolve: any) {
          calls.push({ cursor, exact, limit });
          let page = data
            .filter((row) => cursor === null || row.record_key > cursor)
            .slice(0, Math.min(serverPageCap, limit));
          if (fault === "missing" && cursor !== null) page = [];
          if (fault === "scope" && page.length) page = [{ ...page[0], class_name: "10/1" }, ...page.slice(1)];
          if (fault === "duplicate" && cursor !== null) page = [data[0], ...page];
          resolve({
            data: page,
            error: fault === "error" && cursor !== null ? new Error("synthetic network error") : null,
            count: exact
              ? fault === "count-null" ? null
                : fault === "count-invalid" ? -1
                  : fault === "count-excess" ? 60001 : count
              : null,
          });
        },
      };
      return query;
    },
  };
  return { db, calls, data };
}

const run = (db: any) => fetchBehaviorReportRows(db, ["9/1"], "2026-12-01", "2026-12-31");

Deno.test("small and empty behavior reports use one scoped request", async () => {
  for (const count of [0, 15, 1000]) {
    const f = fixture(count);
    const result = await run(f.db);
    assert.equal(result.error, null);
    assert.equal(result.data.length, count);
    assert.equal(f.calls.length, 1);
  }
});

Deno.test("behavior report returns all 5501 rows across bounded keyset pages", async () => {
  const f = fixture(5501, 700);
  const result = await run(f.db);
  assert.equal(result.error, null);
  assert.deepEqual(result.data, f.data);
  assert.equal(f.calls.length, 8);
  assert.equal(f.calls.filter((call) => call.exact).length, 1);
  assert.equal(f.calls[1].cursor, "000699");
});

Deno.test("incomplete, unauthorized, duplicate, and failed pages never return partial reports", async () => {
  for (const fault of ["missing", "scope", "duplicate", "error"]) {
    const f = fixture(1200, 1000, fault);
    const result = await run(f.db);
    assert.ok(result.error);
    assert.deepEqual(result.data, []);
  }
});

Deno.test("empty authorized class scope performs no reads", async () => {
  const f = fixture(10);
  assert.deepEqual(
    await fetchBehaviorReportRows(f.db, [], "2026-12-01", "2026-12-31"),
    { data: [], error: null },
  );
  assert.equal(f.calls.length, 0);
});

Deno.test("missing, negative, or excessive exact counts fail closed before pagination", async () => {
  for (const fault of ["count-null", "count-invalid", "count-excess"]) {
    const f = fixture(10, 1000, fault);
    const result = await run(f.db);
    assert.ok(result.error);
    assert.deepEqual(result.data, []);
    assert.equal(f.calls.length, 1);
  }
});
