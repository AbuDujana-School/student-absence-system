import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("index.html", "utf8");
const declarationStart = html.indexOf("const APP_DATA_GATEWAY_READ_TABLES = new Set([");
assert.ok(declarationStart >= 0, "Sensitive table gateway allowlist must exist");
const declarationEnd = html.indexOf("]);", declarationStart);
assert.ok(declarationEnd > declarationStart, "Sensitive table allowlist must close");
const declaration = html.slice(declarationStart, declarationEnd);

const secureTables = ["students", "attendance", "behaviors", "teachers", "school_settings", "duty_reports"];
for (const table of secureTables) {
  assert.ok(declaration.includes(`"${table}"`), `${table} must use app-session reads`);
}

const fetchStart = html.indexOf("async function fetchAllPaginated(");
assert.ok(fetchStart >= 0, "fetchAllPaginated must exist");
const gatewayBranch = html.indexOf("if (APP_DATA_GATEWAY_READ_TABLES.has(tableName))", fetchStart);
const restRead = html.indexOf("request.open('GET'", fetchStart);
assert.ok(gatewayBranch > fetchStart && restRead > gatewayBranch, "Protected reads must use the gateway before any direct REST branch");
const gatewayBlock = html.slice(gatewayBranch, restRead);
for (const required of ["app_data_gateway_read", "appAuthRequest", "readAppAuthToken", "return allRows", "return []"]) {
  assert.ok(gatewayBlock.includes(required), `Gateway read path is missing ${required}`);
}

// No direct browser PostgREST queries may target the protected tables.
for (const table of ["teachers", "school_settings", "duty_reports"]) {
  const hasSingleQuotedQuery = html.includes(`.from('${table}')`);
  const hasDoubleQuotedQuery = html.includes(`.from("${table}")`);
  assert.equal(hasSingleQuotedQuery || hasDoubleQuotedQuery, false,
    `Browser code must not query public PostgREST table ${table}`);
}

// Credential-bearing account writes, report submissions/reviews and admin PIN
// changes must use their dedicated authenticated server actions.
for (const action of [
  "app_sync_beneficiaries",
  "app_change_own_pin",
  "admin_change_system_pin",
  "app_duty_report_upsert",
]) {
  assert.ok(html.includes(action), `Missing secure action ${action}`);
}
assert.ok(html.includes("cached.pin_hash"), "Offline teacher PIN cache must be preserved");
assert.ok(html.includes("app_data_gateway_write"), "Non-secret settings must use the authenticated generic writer");

console.log("Sensitive account, settings and duty write-routing checks passed.");
