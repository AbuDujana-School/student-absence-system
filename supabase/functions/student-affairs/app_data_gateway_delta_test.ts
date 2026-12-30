import { assertEquals, assert } from "jsr:@std/assert";
import { handleAppDataGatewayDelta } from "./app_data_gateway_delta.ts";
import type { AppDataPrincipal, AppDataScope } from "./app_data_gateway_policy.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const teacher: AppDataPrincipal = {
  type: "teacher",
  name: "Teacher A",
  permissions: { attendance: false, behavior: false },
};
const session: SessionFixture = { principal: teacher };

type SessionFixture = { principal: AppDataPrincipal };
type FixtureOptions = {
  session?: SessionFixture | null;
  scope?: AppDataScope;
  classes?: Record<string, unknown>[];
  rows?: Partial<Record<"students" | "attendance" | "behaviors", Record<string, unknown>[]>>;
  feed?: Record<string, unknown>;
  rpcError?: unknown;
  currentRowError?: unknown;
  sessionSequence?: Array<SessionFixture | null>;
  scopeSequence?: AppDataScope[];
};

function fixture(options: FixtureOptions = {}) {
  const calls: Array<{ kind: string; table?: string; args?: any }> = [];
  const currentRows = options.rows || {};
  let sessionReads = 0;
  let scopeReads = 0;
  const db = {
    async rpc(name: string, args: Record<string, unknown>) {
      calls.push({ kind: "rpc", table: name, args });
      return {
        data: options.feed ?? {
          cursor: "1001:1001:",
          reset_required: false,
          count: 0,
          has_more: false,
          changes: [],
        },
        error: options.rpcError ?? null,
      };
    },
    from(table: string) {
      const state: Record<string, any> = { filters: [] };
      const builder: any = {
        select(columns: string) { state.columns = columns; return this; },
        order(column: string, options?: unknown) { state.order = [column, options]; return this; },
        range(from: number, to: number) {
          calls.push({ kind: "class-directory", table, args: { from, to } });
          return Promise.resolve({ data: options.classes ?? [{ name: "5/1" }, { name: "6/1" }], error: null });
        },
        in(column: string, values: unknown[]) {
          state.filters.push([column, values]);
          calls.push({ kind: "row-filter", table, args: { column, values } });
          return this;
        },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          if (options.currentRowError) return Promise.reject(options.currentRowError).then(resolve, reject);
          const sourceRows = currentRows[table as keyof typeof currentRows] || [];
          const rows = sourceRows.filter(row => state.filters.every(([column, values]: [string, unknown[]]) =>
            values.some(value => String(value) === String(row?.[column]))));
          calls.push({ kind: "row-query", table, args: { columns: state.columns, filters: state.filters } });
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
  const deps = {
    db,
    headers,
    async readSession() {
      const sequenceValue = options.sessionSequence?.[sessionReads++];
      if (sequenceValue !== undefined) return sequenceValue;
      return options.session === undefined ? session : options.session;
    },
    async resolveScope() {
      const sequenceValue = options.scopeSequence?.[scopeReads++];
      if (sequenceValue !== undefined) return sequenceValue;
      return options.scope ?? {
        allowedClasses: ["5/1", "6/1"],
        allowedAttendanceClasses: ["5/1"],
        allowedBehaviorClasses: ["6/1"],
      };
    },
  };
  return { deps, calls };
}

async function request(body: Record<string, unknown>, deps: any) {
  return await handleAppDataGatewayDelta(new Request("https://unit.test/functions/v1/student-affairs", {
    method: "POST",
    headers: { authorization: "Bearer " + "a".repeat(64), "content-type": "application/json" },
    body: JSON.stringify(body),
  }), body, deps);
}
async function responseBody(response: Response) {
  return await response.json();
}

Deno.test("delta gateway rejects missing or revoked sessions before resolving scope or querying data", async () => {
  const { deps, calls } = fixture({ session: null });
  const response = await request({ since: null }, deps);
  assertEquals(response.status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("delta gateway rejects client-supplied class scopes", async () => {
  const { deps, calls } = fixture();
  const response = await request({ since: null, student_classes: ["6/1"] }, deps);
  assertEquals(response.status, 400);
  assertEquals(calls.length, 0);
});

Deno.test("delta gateway rejects malformed cursors and unsafe batch limits", async () => {
  const { deps: badCursorDeps, calls: badCursorCalls } = fixture();
  const badCursor = await request({ since: "not-a-date" }, badCursorDeps);
  const badLimit = await request({ since: null, limit: 501 }, badCursorDeps);
  assertEquals(badCursor.status, 400);
  assertEquals(badLimit.status, 400);
  assertEquals(badCursorCalls.length, 0);
});

Deno.test("delta gateway derives distinct authorized class scopes and queries the feed per request", async () => {
  const { deps, calls } = fixture();
  const response = await request({ since: "1000:1000:", limit: 200 }, deps);
  assertEquals(response.status, 200);
  const rpc = calls.find(call => call.kind === "rpc");
  assertEquals(rpc?.table, "get_app_sync_change_feed_v2");
  assertEquals(rpc?.args?.p_student_classes, ["5/1", "6/1"]);
  assertEquals(rpc?.args?.p_attendance_classes, ["5/1"]);
  assertEquals(rpc?.args?.p_behavior_classes, ["6/1"]);
  assertEquals(rpc?.args?.p_since, "1000:1000:");
  assertEquals(rpc?.args?.p_limit, 200);
});

Deno.test("additional administrator permissions remain separate for students, attendance and behavior", async () => {
  const additional: AppDataPrincipal = {
    type: "admin",
    adminScope: "additional",
    name: "Additional Admin",
    permissions: { students: true, attendance: false, behavior: true },
  };
  const { deps, calls } = fixture({
    session: { principal: additional },
    scope: {
      allowedClasses: ["5/1", "6/1"],
      allowedAttendanceClasses: ["5/1"],
      allowedBehaviorClasses: ["6/1"],
    },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  assertEquals(response.status, 200);
  const rpc = calls.find(call => call.kind === "rpc");
  assertEquals(rpc?.args?.p_student_classes, ["5/1", "6/1"]);
  assertEquals(rpc?.args?.p_attendance_classes, []);
  assertEquals(rpc?.args?.p_behavior_classes, ["6/1"]);
});

Deno.test("general administrator gets the live class directory and a scope fingerprint", async () => {
  const general: AppDataPrincipal = {
    type: "admin",
    adminScope: "general",
    name: "مدير النظام العام",
    permissions: {},
  };
  const { deps, calls } = fixture({
    session: { principal: general },
    scope: { allowedClasses: [] },
    classes: [{ name: "10/1" }, { name: "9/1" }],
  });
  const response = await request({ since: null }, deps);
  const body = await responseBody(response);
  const rpc = calls.find(call => call.kind === "rpc");
  assertEquals(response.status, 200);
  assertEquals(rpc?.args?.p_student_classes, ["10/1", "9/1"]);
  assertEquals(typeof body.scope_fingerprint, "string");
  assertEquals(body.scope_fingerprint.length, 64);
});

Deno.test("delta gateway rejects a cursor fingerprint belonging to another user scope", async () => {
  const { deps, calls } = fixture({
    scope: {
      allowedClasses: ["6/1"],
      allowedAttendanceClasses: ["6/1"],
      allowedBehaviorClasses: [],
    },
  });
  const response = await request({
    since: "1000:1000:",
    expected_scope_fingerprint: "a".repeat(64),
  }, deps);
  const body = await responseBody(response);
  assertEquals(response.status, 409);
  assertEquals(body.error, "APP_SYNC_SCOPE_CHANGED");
  assertEquals(body.retry_full_sync, true);
  assertEquals(typeof body.scope_fingerprint, "string");
  assertEquals(calls.filter(call => call.kind === "rpc").length, 0);
});

Deno.test("delta gateway accepts a cursor only when its stored scope fingerprint still matches", async () => {
  const { deps } = fixture();
  const first = await request({ since: "1000:1000:" }, deps);
  const firstBody = await responseBody(first);
  const second = await request({
    since: "1000:1000:",
    expected_scope_fingerprint: firstBody.scope_fingerprint,
  }, deps);
  assertEquals(second.status, 200);
});

Deno.test("delta gateway rejects malformed scope fingerprints before querying the database", async () => {
  const { deps, calls } = fixture();
  const response = await request({
    since: null,
    expected_scope_fingerprint: "not-a-sha256-fingerprint",
  }, deps);
  assertEquals(response.status, 400);
  assertEquals(calls.length, 0);
});

Deno.test("delta feed never returns the unauthorized side of a student transfer", async () => {
  const { deps, calls } = fixture({
    scope: {
      allowedClasses: ["6/1"],
      allowedAttendanceClasses: [],
      allowedBehaviorClasses: [],
    },
    feed: {
      cursor: "1001:1001:",
      reset_required: false,
      count: 1,
      has_more: false,
      changes: [{
        id: 1,
        table_name: "students",
        operation: "UPDATE",
        record_id: 42,
        old_class_name: "5/1",
        new_class_name: "6/1",
        old_student_name: "Old Name",
        new_student_name: "New Name",
        changed_at: "2026-12-26T07:59:00.000Z",
      }],
    },
    rows: { students: [{ id: 42, class_name: "6/1", student_name: "New Name", created_at: "2026-01-01T00:00:00Z" }] },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  const body = await responseBody(response);
  assertEquals(response.status, 200);
  assertEquals(body.changes, [{
    table_name: "students",
    operation: "UPDATE",
    changed_at: "2026-12-26T07:59:00.000Z",
    old_class_name: null,
    new_class_name: "6/1",
    old_student_name: null,
    new_student_name: "New Name",
  }]);
  assertEquals(body.rows.students, [{ class_name: "6/1", student_name: "New Name" }]);
  assert(calls.some(call => call.kind === "row-filter" && call.table === "students" &&
    call.args.column === "class_name" && call.args.values.includes("6/1")));
});

Deno.test("delta feed returns only old-side tombstones to a class that lost a record", async () => {
  const { deps, calls } = fixture({
    scope: {
      allowedClasses: ["5/1"],
      allowedAttendanceClasses: ["5/1"],
      allowedBehaviorClasses: [],
    },
    feed: {
      cursor: "1001:1001:",
      reset_required: false,
      count: 1,
      has_more: false,
      changes: [{
        id: 2,
        table_name: "attendance",
        operation: "UPDATE",
        record_id: 51,
        old_class_name: "5/1",
        new_class_name: "6/1",
        old_record_key: "att-1",
        new_record_key: "att-2",
        changed_at: "2026-12-26T07:59:00.000Z",
      }],
    },
    rows: { attendance: [] },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  const body = await responseBody(response);
  assertEquals(body.changes, [{
    table_name: "attendance",
    operation: "UPDATE",
    changed_at: "2026-12-26T07:59:00.000Z",
    old_class_name: "5/1",
    new_class_name: null,
    old_record_key: "att-1",
    new_record_key: null,
  }]);
  assertEquals(body.rows.attendance, []);
  assertEquals(calls.filter(call => call.kind === "rpc").length, 1);
  assertEquals(calls.filter(call => call.kind === "row-query").length, 0);
});

Deno.test("delta gateway does not fetch current rows when the cursor requires full reconciliation", async () => {
  const { deps, calls } = fixture({
    feed: {
      cursor: "1001:1001:",
      reset_required: true,
      reason: "cursor_before_feed",
      count: 0,
      has_more: false,
      changes: [],
    },
  });
  const response = await request({ since: "0:0:" }, deps);
  const body = await responseBody(response);
  assertEquals(response.status, 200);
  assertEquals(body.reset_required, true);
  assertEquals(body.reason, "cursor_before_feed");
  assertEquals(body.changes, []);
  assertEquals(body.rows, { students: [], attendance: [], behaviors: [] });
  assertEquals(calls.filter(call => call.kind === "row-filter").length, 0);
});

Deno.test("scope changes are recomputed and produce a different fingerprint on every new request", async () => {
  let currentScope: AppDataScope = { allowedClasses: ["5/1"] };
  let scopeReads = 0;
  const { deps, calls } = fixture();
  deps.resolveScope = async () => {
    scopeReads++;
    return currentScope;
  };
  const first = await request({ since: "1000:1000:" }, deps);
  const firstBody = await responseBody(first);
  currentScope = { allowedClasses: ["6/1"] };
  const second = await request({ since: "1000:1000:" }, deps);
  const secondBody = await responseBody(second);
  assertEquals(scopeReads, 4);
  assert(firstBody.scope_fingerprint !== secondBody.scope_fingerprint);
  const rpcScopes = calls.filter(call => call.kind === "rpc").map(call => call.args?.p_student_classes);
  assertEquals(rpcScopes, [["5/1"], ["6/1"]]);
});

Deno.test("delta gateway withholds changed rows when the permission scope changes during the request", async () => {
  const { deps, calls } = fixture({
    scopeSequence: [
      { allowedClasses: ["5/1"], allowedAttendanceClasses: [], allowedBehaviorClasses: [] },
      { allowedClasses: ["6/1"], allowedAttendanceClasses: [], allowedBehaviorClasses: [] },
    ],
    feed: {
      cursor: "1001:1001:",
      reset_required: false,
      count: 1,
      has_more: false,
      changes: [{
        id: 1, table_name: "students", operation: "UPDATE", record_id: 42,
        old_class_name: "5/1", new_class_name: "5/1",
        old_student_name: "Student A", new_student_name: "Student A",
        changed_at: "2026-12-26T07:59:00.000Z",
      }],
    },
    rows: { students: [{ id: 42, class_name: "5/1", student_name: "Student A" }] },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  const body = await responseBody(response);
  assertEquals(response.status, 409);
  assertEquals(body.error, "APP_SYNC_SCOPE_CHANGED");
  assertEquals(body.retry_full_sync, true);
  assertEquals(body.rows, undefined);
  assertEquals(calls.filter(call => call.kind === "row-query").length, 1);
});

Deno.test("delta gateway stops the response if the app session is revoked mid-request", async () => {
  const { deps } = fixture({ sessionSequence: [session, null] });
  const response = await request({ since: "1000:1000:" }, deps);
  const body = await responseBody(response);
  assertEquals(response.status, 401);
  assertEquals(body.rows, undefined);
});

Deno.test("delta gateway returns delete tombstones without querying deleted rows", async () => {
  const { deps, calls } = fixture({
    scope: {
      allowedClasses: [],
      allowedAttendanceClasses: ["5/1"],
      allowedBehaviorClasses: [],
    },
    feed: {
      cursor: "1001:1001:",
      reset_required: false,
      count: 1,
      has_more: false,
      changes: [{
        id: 8,
        table_name: "attendance",
        operation: "DELETE",
        record_id: 77,
        old_class_name: "5/1",
        new_class_name: null,
        old_record_key: "attendance-deleted",
        new_record_key: null,
        changed_at: "2026-12-26T07:59:00.000Z",
      }],
    },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  const body = await responseBody(response);
  assertEquals(response.status, 200);
  assertEquals(body.changes, [{
    table_name: "attendance",
    operation: "DELETE",
    changed_at: "2026-12-26T07:59:00.000Z",
    old_class_name: "5/1",
    new_class_name: null,
    old_record_key: "attendance-deleted",
    new_record_key: null,
  }]);
  assertEquals(calls.filter(call => call.kind === "row-query").length, 0);
});

Deno.test("delta gateway rejects unsafe PostgreSQL BIGINT identifiers instead of rounding them", async () => {
  const { deps } = fixture({
    feed: {
      cursor: "1001:1001:",
      reset_required: false,
      count: 1,
      has_more: false,
      changes: [{
        id: 9,
        table_name: "students",
        operation: "UPDATE",
        record_id: 9007199254740993,
        old_class_name: "5/1",
        new_class_name: "5/1",
        old_student_name: "Student A",
        new_student_name: "Student A",
        changed_at: "2026-12-26T07:59:00.000Z",
      }],
    },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  assertEquals(response.status, 500);
});

Deno.test("delta gateway fails closed on database errors", async () => {
  const { deps } = fixture({ rpcError: new Error("synthetic database failure") });
  const response = await request({ since: "1000:1000:" }, deps);
  assertEquals(response.status, 500);
});


Deno.test("synthetic delta benchmark bounds reads and response size for a sparse roster change", async () => {
  const roster = Array.from({ length: 500 }, (_, index) => ({
    id: index + 1,
    class_name: "5/1",
    student_name: "Synthetic Student " + String(index + 1).padStart(4, "0"),
  }));
  const changedStudent = roster[roster.length - 1];
  const { deps, calls } = fixture({
    scope: {
      allowedClasses: ["5/1"],
      allowedAttendanceClasses: [],
      allowedBehaviorClasses: [],
    },
    feed: {
      cursor: "1001:1001:",
      reset_required: false,
      count: 1,
      has_more: false,
      changes: [{
        id: 501,
        table_name: "students",
        operation: "UPDATE",
        record_id: changedStudent.id,
        old_class_name: "5/1",
        new_class_name: "5/1",
        old_student_name: "Synthetic Student 0500",
        new_student_name: "Synthetic Student 0500",
        changed_at: "2026-12-26T07:59:00.000Z",
      }],
    },
    rows: { students: roster },
  });

  const response = await request({ since: "1000:1000:", limit: 500 }, deps);
  const responseText = await response.text();
  const body = JSON.parse(responseText);

  const fullSnapshotText = JSON.stringify({
    students: roster.map(row => ({ class_name: row.class_name, student_name: row.student_name })),
  });
  const fullSnapshotBytes = new TextEncoder().encode(fullSnapshotText).length;
  const deltaResponseBytes = new TextEncoder().encode(responseText).length;
  const payloadReductionPercent = 100 * (1 - deltaResponseBytes / fullSnapshotBytes);
  const rpcCalls = calls.filter(call => call.kind === "rpc");
  const rowQueries = calls.filter(call => call.kind === "row-query");

  assertEquals(response.status, 200);
  assertEquals(body.rows.students.length, 1);
  assertEquals(rowQueries.length, 1);
  assertEquals(rowQueries[0].table, "students");
  assertEquals(rowQueries[0].args.filters, [
    ["id", [String(changedStudent.id)]],
    ["class_name", ["5/1"]],
  ]);
  assertEquals(rpcCalls.length, 1);
  assert(payloadReductionPercent >= 90, "Sparse synthetic delta should reduce response bytes by at least 90%");

  console.info("[APP_SYNC_DELTA_BENCHMARK]", JSON.stringify({
    fixtureRosterRows: roster.length,
    changedRowsReturned: body.rows.students.length,
    fullSnapshotBytes,
    deltaResponseBytes,
    payloadReductionPercent: Number(payloadReductionPercent.toFixed(2)),
    deltaFeedRpcCalls: rpcCalls.length,
    deltaCurrentRowQueries: rowQueries.length,
  }));
});

Deno.test("delta current-row query budget excludes old-only transfers but includes a return to scope", async () => {
  const changes = [
    { id: 1, record_id: 11, old_class_name: "5/1", new_class_name: "6/1", old_record_key: "out", new_record_key: "outside" },
    { id: 2, record_id: 12, old_class_name: "5/1", new_class_name: "6/1", old_record_key: "before", new_record_key: "outside-2" },
    { id: 3, record_id: 12, old_class_name: "6/1", new_class_name: "5/1", old_record_key: "outside-2", new_record_key: "back" },
    { id: 4, record_id: 13, old_class_name: "5/1", new_class_name: "5/1", old_record_key: "same", new_record_key: "same" },
  ].map(change => ({ ...change, table_name: "attendance", operation: "UPDATE", changed_at: "2026-12-26T07:59:00.000Z" }));
  const { deps, calls } = fixture({
    scope: { allowedClasses: ["5/1"], allowedAttendanceClasses: ["5/1"], allowedBehaviorClasses: [] },
    feed: { cursor: "1001:1001:", reset_required: false, count: changes.length, has_more: false, changes },
    rows: { attendance: [
      { id: 11, class_name: "6/1", record_key: "outside" },
      { id: 12, class_name: "5/1", record_key: "back" },
      { id: 13, class_name: "5/1", record_key: "same" },
    ] },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  const body = await responseBody(response);
  assertEquals(response.status, 200);
  assertEquals(body.changes.length, 4);
  assertEquals(body.changes[0].old_record_key, "out");
  assertEquals(body.changes[0].new_record_key, null);
  assertEquals(body.rows.attendance.map((row: any) => row.record_key), ["back", "same"]);
  const queries = calls.filter(call => call.kind === "row-query");
  assertEquals(queries.length, 1);
  console.info("[APP_SYNC_TRANSFER_QUERY_BUDGET]", JSON.stringify({ ids: queries[0].args.filters[0][1], currentRowQueries: queries.length }));
  assertEquals(queries[0].args.filters, [["id", ["12", "13"]], ["class_name", ["5/1"]]]);
});

Deno.test("old-side transfers on all three tables retain tombstones without current-row reads", async () => {
  const tables = ["students", "attendance", "behaviors"] as const;
  const changes = tables.map((table_name, i) => ({
    id: i + 1, record_id: i + 11, table_name, operation: "UPDATE",
    old_class_name: "5/1", new_class_name: "6/1",
    old_student_name: "Synthetic old", new_student_name: "Synthetic new",
    old_record_key: "old-" + i, new_record_key: "new-" + i,
    changed_at: "2026-12-26T07:59:00.000Z",
  }));
  const { deps, calls } = fixture({
    scope: { allowedClasses: ["5/1"], allowedAttendanceClasses: ["5/1"], allowedBehaviorClasses: ["5/1"] },
    feed: { cursor: "1001:1001:", reset_required: false, count: 3, has_more: false, changes },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  const body = await responseBody(response);
  assertEquals(response.status, 200);
  assertEquals(body.changes.length, 3);
  assert(body.changes.every((change: any) => change.old_class_name === "5/1" && change.new_class_name === null));
  assertEquals(body.rows, { students: [], attendance: [], behaviors: [] });
  assertEquals(calls.filter(call => call.kind === "rpc").length, 1);
  const currentRowQueries = calls.filter(call => call.kind === "row-query").length;
  console.info("[APP_SYNC_ALL_TABLE_TRANSFER_BUDGET]", JSON.stringify({ changes: changes.length, currentRowQueries }));
  assertEquals(currentRowQueries, 0);
});

Deno.test("a return to scope in the next snapshot is fetched and does not reuse a tombstone", async () => {
  const scope = { allowedClasses: ["5/1"], allowedAttendanceClasses: ["5/1"], allowedBehaviorClasses: [] };
  const move = {
    id: 1, record_id: 21, table_name: "attendance", operation: "UPDATE",
    old_class_name: "5/1", new_class_name: "6/1",
    old_record_key: "before", new_record_key: "outside",
    changed_at: "2026-12-26T07:59:00.000Z",
  };
  const first = fixture({
    scope, feed: { cursor: "1001:1001:", reset_required: false, count: 1, has_more: false, changes: [move] },
  });
  const firstResponse = await request({ since: "1000:1000:" }, first.deps);
  const firstBody = await responseBody(firstResponse);
  assertEquals(firstResponse.status, 200);
  assertEquals(firstBody.changes[0].new_record_key, null);
  assertEquals(firstBody.rows.attendance, []);
  assertEquals(first.calls.filter(call => call.kind === "row-query").length, 0);
  const second = fixture({
    scope, feed: { cursor: "1002:1002:", reset_required: false, count: 1, has_more: false, changes: [{
      ...move, id: 2, old_class_name: "6/1", new_class_name: "5/1",
      old_record_key: "outside", new_record_key: "returned",
    }] },
    rows: { attendance: [{ id: 21, class_name: "5/1", record_key: "returned" }] },
  });
  const secondResponse = await request({ since: firstBody.cursor, expected_scope_fingerprint: firstBody.scope_fingerprint }, second.deps);
  const secondBody = await responseBody(secondResponse);
  assertEquals(secondResponse.status, 200);
  assertEquals(secondBody.changes[0].old_record_key, null);
  assertEquals(secondBody.changes[0].new_record_key, "returned");
  assertEquals(secondBody.rows.attendance.map((row: any) => row.record_key), ["returned"]);
  assertEquals(second.calls.filter(call => call.kind === "row-query").length, 1);
});

Deno.test("delta gateway preserves decimal-string BIGINT identifiers and rejects malformed identifiers", async () => {
  const largestSignedBigInt = "9223372036854775807";
  const { deps, calls } = fixture({
    scope: {
      allowedClasses: ["5/1"],
      allowedAttendanceClasses: [],
      allowedBehaviorClasses: [],
    },
    feed: {
      cursor: "1001:1001:",
      reset_required: false,
      count: 1,
      has_more: false,
      changes: [{
        id: 10,
        table_name: "students",
        operation: "UPDATE",
        record_id: largestSignedBigInt,
        old_class_name: "5/1",
        new_class_name: "5/1",
        old_student_name: "Student Max",
        new_student_name: "Student Max",
        changed_at: "2026-12-26T07:59:00.000Z",
      }],
    },
    rows: {
      students: [{ id: largestSignedBigInt, class_name: "5/1", student_name: "Student Max" }],
    },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  const body = await responseBody(response);
  assertEquals(response.status, 200);
  assertEquals(body.rows.students, [{ class_name: "5/1", student_name: "Student Max" }]);
  const studentQuery = calls.find(call => call.kind === "row-query" && call.table === "students");
  assert(studentQuery, "A decimal-string BIGINT must produce exactly one authorized current-row lookup");
  assertEquals(studentQuery.args.filters, [
    ["id", [largestSignedBigInt]],
    ["class_name", ["5/1"]],
  ]);

  const malformed = fixture({
    scope: {
      allowedClasses: ["5/1"],
      allowedAttendanceClasses: [],
      allowedBehaviorClasses: [],
    },
    feed: {
      cursor: "1001:1001:",
      reset_required: false,
      count: 1,
      has_more: false,
      changes: [{
        id: 11,
        table_name: "students",
        operation: "UPDATE",
        record_id: "9223372036854775807x",
        old_class_name: "5/1",
        new_class_name: "5/1",
        old_student_name: "Student Invalid",
        new_student_name: "Student Invalid",
        changed_at: "2026-12-26T07:59:00.000Z",
      }],
    },
  });
  const malformedResponse = await request({ since: "1000:1000:" }, malformed.deps);
  assertEquals(malformedResponse.status, 500);
  assertEquals(malformed.calls.filter(call => call.kind === "row-query").length, 0);
});


Deno.test("delta gateway does not promote an admin by display name without general scope", async () => {
  const namedAdmin: AppDataPrincipal = {
    type: "admin",
    name: "مدير النظام العام",
  };
  const { deps, calls } = fixture({
    session: { principal: namedAdmin },
    scope: {
      allowedClasses: ["6/1"],
      allowedAttendanceClasses: ["5/1"],
      allowedBehaviorClasses: ["7/1"],
    },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  const body = await responseBody(response);
  const feedCall = calls.find(call => call.kind === "rpc" && call.table === "get_app_sync_change_feed_v2");

  assertEquals(response.status, 200);
  assertEquals(calls.filter(call => call.kind === "class-directory").length, 0);
  assert(feedCall, "The live authenticated scope must be sent to the private change feed");
  assertEquals(feedCall.args.p_student_classes, ["6/1"]);
  assertEquals(feedCall.args.p_attendance_classes, []);
  assertEquals(feedCall.args.p_behavior_classes, []);
  assertEquals(body.rows, { students: [], attendance: [], behaviors: [] });
});


Deno.test("general administrator receives historical changes absent from the current class directory", async () => {
  const principal: AppDataPrincipal = { type: "admin", adminScope: "general", name: "Synthetic Admin" };
  const { deps, calls } = fixture({
    session: { principal },
    classes: [{ name: "9/1" }],
    feed: { cursor: "1001:1001:", reset_required: false, count: 3, has_more: false, changes: [
      { table_name: "students", operation: "UPDATE", record_id: "42", old_class_name: "Archived", new_class_name: "Archived", old_student_name: "Old Name", new_student_name: "New Name" },
      { table_name: "attendance", operation: "DELETE", record_id: "43", old_class_name: "Archived", old_record_key: "deleted" },
      { table_name: "behaviors", operation: "UPDATE", record_id: "44", old_class_name: "9/1", new_class_name: "Archived", old_record_key: "before", new_record_key: "after" },
    ] },
    rows: { students: [{ id: 42, class_name: "Archived", student_name: "New Name" }],
      behaviors: [{ id: 44, class_name: "Archived", record_key: "after" }] },
  });
  const response = await request({ since: "1000:1000:" }, deps);
  const body = await responseBody(response);
  assertEquals(response.status, 200);
  assertEquals(calls.find(call => call.kind === "rpc")?.args.p_schoolwide, true);
  assertEquals(body.changes.length, 3);
  assertEquals(body.changes[1].old_record_key, "deleted");
  assertEquals(body.changes[2].new_record_key, "after");
  assertEquals(body.rows.students, [{ class_name: "Archived", student_name: "New Name" }]);
  assertEquals(body.rows.behaviors, [{ class_name: "Archived", record_key: "after" }]);
  assertEquals(calls.filter(call => call.kind === "row-query").map(call => call.args.filters), [
    [["id", ["42"]]], [["id", ["44"]]],
  ]);
});

Deno.test("schoolwide mode cannot be requested or retained after general-admin scope is revoked", async () => {
  const restricted = fixture();
  const forged = await request({ since: "1000:1000:", p_schoolwide: true }, restricted.deps);
  assertEquals(forged.status, 400);
  assertEquals(restricted.calls.length, 0);
  const general: AppDataPrincipal = { type: "admin", name: "Same Account", adminScope: "general" };
  const additional: AppDataPrincipal = { type: "admin", name: general.name, adminScope: "additional", permissions: { students: true, attendance: true, behavior: true } };
  const changed = fixture({
    sessionSequence: [{ principal: general }, { principal: additional }],
    classes: [{ name: "5/1" }],
    scope: { allowedClasses: ["5/1"] },
  });
  const response = await request({ since: "1000:1000:" }, changed.deps);
  assertEquals(response.status, 409);
  assertEquals((await responseBody(response)).rows, undefined);
});

Deno.test("general administrator with an empty directory keeps the full-read empty-scope contract", async () => {
  const { deps, calls } = fixture({
    session: { principal: { type: "admin", name: "Synthetic Admin", adminScope: "general" } },
    classes: [],
  });
  const response = await request({ since: "1000:1000:" }, deps);
  assertEquals(response.status, 200);
  assertEquals(calls.find(call => call.kind === "rpc")?.args.p_schoolwide, false);
  assertEquals((await responseBody(response)).rows, { students: [], attendance: [], behaviors: [] });
});

Deno.test("attendance-only sparse delta reads one current record and no unrelated tables", async () => {
  // Synthetic history only: count chosen to match the earlier approximate
  // attendance table size, never actual student names or school rows.
  const attendance = Array.from({ length: 1887 }, (_, i) => ({
    id: i + 1, record_key: "synthetic-attendance-" + String(i + 1),
    class_name: "5/1", date_str: "2026-12-01", period: 1,
    teacher_name: "Synthetic Teacher", records: { "Synthetic Student": "absent" },
    updated_at: "2026-12-29T00:00:00.000Z",
  }));
  const changed = attendance[attendance.length - 1];
  const { deps, calls } = fixture({
    scope: { allowedClasses: ["5/1"], allowedAttendanceClasses: ["5/1"], allowedBehaviorClasses: [] },
    rows: { attendance },
    feed: { cursor: "1001:1001:", reset_required: false, count: 1, has_more: false, changes: [{
      table_name: "attendance", operation: "UPDATE", record_id: changed.id,
      old_class_name: changed.class_name, new_class_name: changed.class_name,
      old_record_key: changed.record_key, new_record_key: changed.record_key,
      changed_at: changed.updated_at,
    }] },
  });
  const response = await request({ since: "1000:1000:", limit: 500 }, deps);
  const responseText = await response.text();
  const body = JSON.parse(responseText);
  assertEquals(response.status, 200);
  assertEquals(body.rows.attendance.length, 1);
  assertEquals(body.rows.students, []);
  assertEquals(body.rows.behaviors, []);
  assertEquals(body.rows.attendance[0].record_key, changed.record_key);
  assertEquals(calls.filter(call => call.kind === "rpc").length, 1);
  const queries = calls.filter(call => call.kind === "row-query");
  assertEquals(queries.length, 1);
  assertEquals(queries[0].table, "attendance");
  assertEquals(queries[0].args.filters, [["id", [String(changed.id)]], ["class_name", ["5/1"]]]);
  const fullBytes = new TextEncoder().encode(JSON.stringify({
    attendance: attendance.map(({ id: _id, ...row }) => row),
  })).length;
  const deltaBytes = new TextEncoder().encode(responseText).length;
  assert(deltaBytes < fullBytes * 0.01, "Sparse attendance change should return less than 1% of synthetic full history bytes");
  console.info("[ATTENDANCE_DELTA_BENCHMARK]", JSON.stringify({
    fullHistoryRows: attendance.length, deltaRows: body.rows.attendance.length,
    fullBytes, deltaBytes, payloadReductionPercent: Number((100 * (1 - deltaBytes / fullBytes)).toFixed(3)),
    feedRpcCalls: 1, currentRowQueries: queries.length,
  }));
});

Deno.test("roster metadata opt-in preserves scoped transfer tombstones and skips unused student SELECT", async () => {
  const options: FixtureOptions = {
    scope: { allowedClasses: ["6/1"], allowedAttendanceClasses: ["6/1"], allowedBehaviorClasses: [] },
    feed: { cursor: "1001:1001:", reset_required: false, count: 2, changes: [
      { table_name: "students", operation: "UPDATE", record_id: 42, old_class_name: "5/1", new_class_name: "6/1", old_student_name: "Private Name", new_student_name: "Visible Name" },
      { table_name: "attendance", operation: "UPDATE", record_id: 43, old_class_name: "6/1", new_class_name: "6/1", old_record_key: "a", new_record_key: "a" },
    ] },
    rows: { students: [{ id: 42, class_name: "6/1", student_name: "Visible Name" }], attendance: [{ id: 43, class_name: "6/1", record_key: "a" }] },
  };
  const legacy = fixture(options);
  const legacyBody = await responseBody(await request({ since: "1000:1000:" }, legacy.deps));
  const optimized = fixture(options);
  const response = await request({ since: "1000:1000:", roster_metadata_only: true }, optimized.deps);
  const body = await responseBody(response);
  assertEquals(response.status, 200);
  assertEquals(body.changes, legacyBody.changes);
  assertEquals(body.changes[0].old_student_name, null);
  assertEquals(body.rows.students, []);
  assertEquals(body.rows.attendance, legacyBody.rows.attendance);
  assertEquals(legacy.calls.filter(c => c.kind === "row-query").length, 2);
  assertEquals(optimized.calls.filter(c => c.kind === "row-query").map(c => c.table), ["attendance"]);
});

Deno.test("roster metadata opt-in does not bypass scope revocation or invalid identifiers", async () => {
  const feed = { cursor: "1001:1001:", reset_required: false, count: 1, changes: [
    { table_name: "students", operation: "UPDATE", record_id: 42, old_class_name: "5/1", new_class_name: "5/1", old_student_name: "Student A", new_student_name: "Student A" },
  ] };
  const revoked = fixture({ feed, sessionSequence: [session, null] });
  assertEquals((await request({ since: "1000:1000:", roster_metadata_only: true }, revoked.deps)).status, 401);
  const invalid = fixture({ feed: { ...feed, changes: [{ ...feed.changes[0], record_id: "bad" }] } });
  assertEquals((await request({ since: "1000:1000:", roster_metadata_only: true }, invalid.deps)).status, 500);
  const malformed = fixture();
  assertEquals((await request({ since: "1000:1000:", roster_metadata_only: "true" }, malformed.deps)).status, 400);
  assertEquals(malformed.calls.length, 0);
});
