import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const readStart = html.indexOf("const APP_DATA_GATEWAY_READ_TABLES = new Set([");
const readEnd = html.indexOf("\n/* ============ Duty helpers ============ */", readStart);
assert.ok(readStart >= 0 && readEnd > readStart, "Authenticated data-read gateway block must exist");
const readerSource = html.slice(readStart, readEnd);

function createReader(options = {}) {
  const gatewayCalls = [];
  const directCalls = [];

  class FakeXMLHttpRequest {
    constructor() {
      this.headers = {};
      this.status = 0;
      this.responseText = "";
      this.readyState = 0;
    }
    open(method, url, async) {
      this.method = method;
      this.url = url;
      this.async = async;
    }
    setRequestHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    }
    send() {
      const url = new URL(this.url);
      const table = url.pathname.split("/").filter(Boolean).pop();
      directCalls.push({ method: this.method, table, url: this.url, headers: this.headers });
      const rows = options.directRows?.[table] || [{ table }];
      this.status = 200;
      this.readyState = 4;
      this.responseText = JSON.stringify(rows);
      this.onreadystatechange?.();
      this.onload?.();
      this.onloadend?.();
    }
  }

  const appAuthRequest = async (body, token) => {
    gatewayCalls.push({ body, token });
    if (options.gatewayError) throw options.gatewayError;
    if (options.gatewayResponse) return options.gatewayResponse(body);
    return { rows: [{ table: body.table }], next_offset: null };
  };

  const factory = new Function(
    "APP_SYNC_TABLES",
    "SUPABASE_URL",
    "appAuthSession",
    "readAppAuthToken",
    "appAuthRequest",
    "XMLHttpRequest",
    "URL",
    "getSupabasePublicDataHeaders",
    "console",
    readerSource + "\nreturn { APP_DATA_GATEWAY_READ_TABLES, fetchAppDataGatewayPaginated, fetchAllPaginated };"
  );
  const api = factory(
    ["classes", "students", "teachers", "attendance", "behaviors", "school_settings", "duty_reports"],
    "https://qa-only.supabase.co",
    options.session === undefined ? { token: "a".repeat(64) } : options.session,
    () => options.storedToken || "",
    appAuthRequest,
    FakeXMLHttpRequest,
    URL,
    () => ({ apikey: "qa-only" }),
    { info() {}, warn() {}, error() {} }
  );
  return { ...api, gatewayCalls, directCalls };
}

test("only roster and classroom record reads use the authenticated app-session gateway", async () => {
  const reader = createReader();
  const tables = ["students", "attendance", "behaviors"];
  assert.deepEqual(Array.from(reader.APP_DATA_GATEWAY_READ_TABLES).sort(), tables.slice().sort());

  for (const table of tables) {
    const rows = await reader.fetchAllPaginated(table, "*", 1000);
    assert.deepEqual(rows, [{ table }]);
  }

  assert.equal(reader.gatewayCalls.length, 4);
  assert.equal(reader.directCalls.length, 0);
  for (const call of reader.gatewayCalls) {
    assert.equal(call.body.action, "app_data_gateway_read");
    assert.equal(call.token, "a".repeat(64));
    assert.ok(tables.includes(call.body.table));
    assert.equal(call.body.limit, 500);
    assert.equal(call.body.offset, 0);
  }
});

test("gateway reads follow validated server offsets and preserve all pages", async () => {
  const firstPage = Array.from({ length: 500 }, (_, index) => ({ id: index }));
  const secondPage = [{ id: 500 }];
  const reader = createReader({
    gatewayResponse: body => body.offset === 0
      ? { rows: firstPage, next_offset: 500 }
      : { rows: secondPage, next_offset: null }
  });

  const rows = await reader.fetchAllPaginated("attendance", "record_key,class_name,records", 1000);
  assert.equal(rows.length, 501);
  assert.equal(rows[0].id, 0);
  assert.equal(rows[500].id, 500);
  assert.deepEqual(reader.gatewayCalls.map(call => call.body.offset), [0, 500]);
  assert.equal(reader.directCalls.length, 0);
});

test("missing secure session fails closed without a public REST fallback", async () => {
  const reader = createReader({ session: null, storedToken: "" });
  await assert.rejects(
    reader.fetchAllPaginated("students", "class_name,student_name"),
    /انتهت جلسة الدخول الآمنة/
  );
  assert.equal(reader.gatewayCalls.length, 0);
  assert.equal(reader.directCalls.length, 0);
});

test("a signed-in account without class scope gets an empty protected read without REST fallback", async () => {
  const reader = createReader({
    gatewayError: Object.assign(new Error("Forbidden"), { status: 403 })
  });
  const rows = await reader.fetchAllPaginated("students", "class_name,student_name");
  assert.deepEqual(rows, []);
  assert.equal(reader.gatewayCalls.length, 1);
  assert.equal(reader.directCalls.length, 0);
});

test("server errors never fall back to unauthenticated table reads", async () => {
  const reader = createReader({
    gatewayError: Object.assign(new Error("Server unavailable"), { status: 500 })
  });
  await assert.rejects(
    reader.fetchAllPaginated("behaviors", "record_key,class_name,records"),
    /Server unavailable/
  );
  assert.equal(reader.gatewayCalls.length, 1);
  assert.equal(reader.directCalls.length, 0);
});

test("class labels, credential, settings and duty-report reads retain their dedicated legacy paths for now", async () => {
  const reader = createReader({
    directRows: {
      classes: [{ name: "QA_ONLY_CLASS" }],
      teachers: [{ name: "QA_ONLY_TEACHER", pin_hash: "synthetic-hash", pin_salt: "synthetic-salt" }],
      school_settings: [{ key: "custom_categories", value: [] }],
      duty_reports: [{ id: "qa-duty" }]
    }
  });

  for (const table of ["classes", "teachers", "school_settings", "duty_reports"]) {
    await reader.fetchAllPaginated(table, "*");
  }

  assert.equal(reader.gatewayCalls.length, 0);
  assert.deepEqual(reader.directCalls.map(call => call.table), ["classes", "teachers", "school_settings", "duty_reports"]);
  assert.ok(reader.directCalls.every(call => call.method === "GET"));
});
