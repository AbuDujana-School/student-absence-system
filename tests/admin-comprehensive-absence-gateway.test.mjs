import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const moduleSource = fs.readFileSync(new URL("../admin-comprehensive-absence-report-data.js", import.meta.url), "utf8");
const indexSource = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const edgeSource = fs.readFileSync(new URL("../supabase/functions/student-affairs/index.ts", import.meta.url), "utf8");

function loadReader() {
  const sandbox = { window: {}, Date, Number, String, Array, Object, RangeError, Error, Promise };
  vm.runInNewContext(moduleSource, sandbox, { filename: "admin-comprehensive-absence-report-data.js" });
  return sandbox.window.AdminAttendanceReportData;
}

test("comprehensive absence report reads only through the authenticated app-session gateway", async () => {
  const reader = loadReader();
  const calls = [];
  const firstPage = Array.from({ length: 500 }, (_, index) => ({
    record_key: "qa-" + index,
    date_str: "2026-12-03",
    class_name: "QA_ONLY_CLASS",
    teacher_name: "QA_ONLY_TEACHER",
    period: 1,
    records: {},
    updated_at: "2026-12-03T04:00:00.000Z"
  }));
  const secondPage = [{
    record_key: "qa-500",
    date_str: "2026-12-03",
    class_name: "QA_ONLY_CLASS",
    teacher_name: "QA_ONLY_TEACHER",
    period: 2,
    records: {},
    updated_at: "2026-12-03T04:01:00.000Z"
  }];
  const result = await reader.fetchRange({
    from: "2026-12-03",
    to: "2026-12-03",
    pageSize: 500,
    gatewayRequest: async body => {
      calls.push(body);
      return body.offset === 0
        ? { rows: firstPage, next_offset: 500 }
        : { rows: secondPage, next_offset: null };
    }
  });

  assert.equal(result.rows.length, 501);
  assert.equal(result.pages, 2);
  assert.deepEqual(calls.map(call => call.offset), [0, 500]);
  assert.ok(calls.every(call =>
    call.action === "admin_comprehensive_absence_data" &&
    call.from === "2026-12-03" &&
    call.to === "2026-12-03" &&
    call.limit === 500
  ));
});

test("missing secure gateway fails closed and does not fall back to XMLHttpRequest or public REST", async () => {
  const reader = loadReader();
  await assert.rejects(
    reader.fetchRange({ from: "2026-12-03", to: "2026-12-03" }),
    /جلسة الدخول الآمنة غير متاحة/
  );
  assert.doesNotMatch(moduleSource, /rest\/v1\/attendance/);
  assert.doesNotMatch(moduleSource, /XMLHttpRequest/);
});

test("report range and page responses are validated before accepting rows", async () => {
  const reader = loadReader();
  let calls = 0;
  await assert.rejects(
    reader.fetchRange({
      from: "2025-01-01",
      to: "2026-12-03",
      gatewayRequest: async () => { calls += 1; return { rows: [], next_offset: null }; }
    }),
    /370 يوماً/
  );
  assert.equal(calls, 0);

  await assert.rejects(
    reader.fetchRange({
      from: "2026-12-03",
      to: "2026-12-03",
      gatewayRequest: async () => ({ rows: [{ record_key: "r1", date_str: "2026-12-03" }], next_offset: 7 })
    }),
    /ترقيم صفحات تقرير الغياب/
  );
});

test("browser caller sends its app-session token and Edge Function authorizes report access and class scope", () => {
  const tokenAt = indexSource.indexOf("const sessionToken=appAuthSession?.token||readAppAuthToken();");
  const callAt = indexSource.indexOf("window.AdminAttendanceReportData.fetchRange({");
  assert.ok(tokenAt >= 0 && callAt > tokenAt, "comprehensive absence report must obtain its secure app-session token before fetching");
  const call = indexSource.slice(tokenAt, callAt + 900);
  assert.match(call, /appAuthSession\?\.token\|\|readAppAuthToken\(\)/);
  assert.match(call, /appAuthRequest\(\{\.\.\.payload,admin_records_center:recordsCenterAccess\},sessionToken\)/);

  const authStart = edgeSource.indexOf('if (body?.action === "reports_permissions"');
  assert.ok(authStart >= 0);
  const authBlock = edgeSource.slice(authStart, authStart + 3600);
  assert.match(authBlock, /admin_comprehensive_absence_data/);
  assert.match(authBlock, /reportComprehensiveAbsence/);
  const handlerStart = edgeSource.lastIndexOf('if (body?.action === "admin_comprehensive_absence_data")');
  assert.ok(handlerStart > authStart, "Edge Function must implement the report data action after session authorization");
  const handler = edgeSource.slice(handlerStart, handlerStart + 9000);
  assert.match(handler, /db\.from\("classes"\)\.select\("name"\)/);
  assert.match(handler, /areClassesAllowed\(requestedClasses, allowedClasses\)/);
  assert.match(handler, /areClassesAllowed\(requestedClasses, allowedClasses\)/);
  assert.match(handler, /\.gte\("date_str", from\)/);
  assert.match(handler, /\.lte\("date_str", to\)/);
  assert.match(handler, /\.range\(offset, offset \+ limit - 1\)/);
});
