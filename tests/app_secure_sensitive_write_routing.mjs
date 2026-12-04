import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("index.html", "utf8");
const secureTables = ["students", "attendance", "behaviors", "teachers", "school_settings", "duty_reports"];
const declaration = html.match(/const APP_DATA_GATEWAY_READ_TABLES\\s*=\\s*new Set\\(([\\s\\S]*?)\\);/);
assert.ok(declaration, "Sensitive table read allowlist must exist");
for (const table of secureTables) {
  assert.ok(declaration[1].includes(`"${table}"`), `${table} must use app-session reads`);
}

const fetchStart = html.indexOf("async function fetchAllPaginated(");
assert.ok(fetchStart >= 0);
const gatewayBranch = html.indexOf("if (APP_DATA_GATEWAY_READ_TABLES.has(tableName))", fetchStart);
const restRead = html.indexOf("request.open('GET'", fetchStart);
assert.ok(gatewayBranch > fetchStart && restRead > gatewayBranch);
const gatewayBlock = html.slice(gatewayBranch, restRead);
assert.ok(gatewayBlock.includes("app_data_gateway_read"));
assert.ok(gatewayBlock.includes("appAuthRequest"));
assert.ok(gatewayBlock.includes("return allRows"));
assert.ok(gatewayBlock.includes("return []"));

// No direct browser PostgREST queries may target the protected tables.
for (const table of ["teachers", "school_settings", "duty_reports"]) {
  assert.equal(new RegExp(`\\.from\\(['"]${table}['"]\\)`).test(html), false,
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
assert.ok(html.includes("app_data_gateway_write"), "Non-secret settings must use the generic authenticated writer");

console.log("Sensitive account, settings and duty write-routing checks passed.");
