import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("index.html", "utf8");
const writeTables = html.match(/const APP_DATA_GATEWAY_WRITE_TABLES\s*=\s*new Set\((\[[^;]+\])\);/);
assert.ok(writeTables, "Authenticated write-gateway table allowlist must be declared");
for (const table of ["teachers", "school_settings", "duty_reports"]) {
  assert.ok(writeTables[1].includes(`"${table}"`), `${table} must use the authenticated gateway`);
}

for (const table of ["teachers", "school_settings", "duty_reports"]) {
  const directRestWrite = new RegExp(`sb\\s*\\.\\s*from\\s*\\(\\s*["']${table}["']\\s*\\)\\s*\\.\\s*upsert`, "i");
  assert.doesNotMatch(html, directRestWrite, `${table} must not be written directly from the browser`);
}

const saveStart = html.indexOf("async function saveSystemDataToCloud(");
assert.ok(saveStart >= 0, "Cloud synchronization function must exist");
const saveEnd = html.indexOf("\nfunction forceSyncWithCloud(", saveStart);
assert.ok(saveEnd > saveStart, "Cloud synchronization function boundary must be found");
const saveBlock = html.slice(saveStart, saveEnd);
assert.ok(saveBlock.includes("appDataGatewayUpsert('teachers'") || saveBlock.includes('appDataGatewayUpsert("teachers"') || saveBlock.includes("robustUpsert('teachers'"), "Teacher profile sync must use the protected upsert adapter");
assert.ok(saveBlock.includes("robustUpsert('duty_reports'"), "Duty reports must use the protected upsert adapter");
assert.ok(saveBlock.includes("action: 'admin_pin_sync'"), "Legacy PIN migration must use the protected server action");
assert.doesNotMatch(saveBlock, /sb\s*\.\s*from\s*\(\s*["']school_settings["']\s*\)/, "Administrator PIN must not be written through public PostgREST");

const pinAction = html.slice(html.indexOf("async function saveNewAdminPin()"), html.indexOf("async function executeFullReset()", html.indexOf("async function saveNewAdminPin()")));
assert.ok(pinAction.includes("action: 'admin_rotate_pin'"), "PIN rotation must use the dedicated server-side action");

console.log("Sensitive school-table writes use the authenticated gateway and dedicated PIN rotation action.");
