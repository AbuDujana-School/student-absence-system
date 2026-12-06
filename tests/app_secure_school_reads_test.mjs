import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("index.html", "utf8");
const secureTables = ["students", "attendance", "behaviors", "duty_reports"];
const declaration = html.match(/const APP_DATA_GATEWAY_READ_TABLES\s*=\s*new Set\((\[[^;]+\])\);/);
assert.ok(declaration, "Secure read table allowlist must be declared");
for (const table of secureTables) {
  assert.ok(declaration[1].includes(`"${table}"`), `${table} must use the authenticated gateway`);
}

const start = html.indexOf("async function fetchAllPaginated(");
assert.ok(start >= 0, "fetchAllPaginated must exist");
const gatewayBranch = html.indexOf("if (APP_DATA_GATEWAY_READ_TABLES.has(tableName))", start);
const xhrRead = html.indexOf("request.open('GET'", start);
assert.ok(gatewayBranch > start, "Secure tables must enter the gateway branch");
assert.ok(xhrRead > gatewayBranch, "Legacy XHR reads must remain after the secure gateway branch");

const gatewayEnd = html.indexOf("return allRows;", gatewayBranch);
assert.ok(gatewayEnd > gatewayBranch && gatewayEnd < xhrRead, "Gateway reads must return before the direct REST reader");
const gatewaySource = html.slice(gatewayBranch, gatewayEnd);
assert.ok(gatewaySource.includes("app_data_gateway_read"), "Gateway must call the protected server action");
assert.ok(gatewaySource.includes("appAuthRequest"), "Gateway must use the authenticated app request helper");
assert.ok(gatewaySource.includes("readAppAuthToken"), "Gateway must require the active app-session token");
assert.ok(gatewaySource.includes("next_offset"), "Gateway must follow server pagination");
assert.ok(gatewaySource.includes("return []"), "Users without the relevant table permission must not fall through to public REST");

const gateStart = html.indexOf("function canReadAppDataGatewayTable(");
const fetchStart = html.indexOf("async function fetchAllPaginated(", gateStart);
assert.ok(gateStart >= 0 && fetchStart > gateStart, "Client-side read permission gate must exist");
const gateSource = html.slice(gateStart, fetchStart);
assert.ok(gateSource.includes('tableName === "duty_reports"'), "Duty reports need an explicit client permission gate");
assert.ok(gateSource.includes("dutyManagement") && gateSource.includes("dutyToday"),
  "Duty-report client gate must mirror manager and daily-duty read grants");
assert.ok(html.includes("function getPrivateReadScopeKey("), "Private cache must be bound to the authenticated principal and permissions");
assert.ok(html.includes("privateReadScopeKey: lastPrivateReadScopeKey"), "IndexedDB must persist the private-read scope key");
assert.ok(html.includes("__offlinePrivateReadScopeKey: lastPrivateReadScopeKey"), "LocalStorage fallback must persist the private-read scope key");

console.log("Secure school-record read routing checks passed.");
