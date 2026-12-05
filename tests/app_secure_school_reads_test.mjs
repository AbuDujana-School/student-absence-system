import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const html = readFileSync("index.html", "utf8");
const secureTables = ["students", "attendance", "behaviors", "teachers", "school_settings", "duty_reports"];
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
const legacyReadGuard = html.indexOf('if (tableName !== "classes")', gatewayEnd);
assert.ok(legacyReadGuard > gatewayEnd && legacyReadGuard < xhrRead,
  "Only the public class-name directory may use the legacy direct REST reader");
assert.ok(gatewayEnd > gatewayBranch && gatewayEnd < xhrRead, "Gateway reads must return before the direct REST reader");
const gatewaySource = html.slice(gatewayBranch, gatewayEnd);
assert.ok(gatewaySource.includes("app_data_gateway_read"), "Gateway must call the protected server action");
assert.ok(gatewaySource.includes("appAuthRequest"), "Gateway must use the authenticated app request helper");
assert.ok(gatewaySource.includes("readAppAuthToken"), "Gateway must require the active app-session token");
assert.ok(gatewaySource.includes("next_offset"), "Gateway must follow server pagination");
assert.ok(gatewaySource.includes("return []"), "Users without the relevant table permission must not fall through to public REST");

console.log("Secure school-record read routing checks passed.");

const mappingStart = html.indexOf("const cachedTeacherCredentials");
assert.ok(mappingStart >= 0, "Offline teacher credential cache must be preserved during profile refresh");
assert.ok(html.slice(mappingStart, mappingStart + 1600).includes("cached.pin_hash"), "Cached PIN hash must not be erased by a secret-free directory response");
assert.ok(html.slice(mappingStart, mappingStart + 1600).includes("cached.pin_salt"), "Cached PIN salt must not be erased by a secret-free directory response");
console.log("Private teacher/settings/duty read routing checks passed.");


const canReadStart = html.indexOf("function canReadAppDataGatewayTable(tableName)");
const canReadEnd = html.indexOf("async function fetchAllPaginated(", canReadStart);
assert.ok(canReadStart >= 0 && canReadEnd > canReadStart,
  "The client-side secure table permission gate must exist");
const canReadFunction = html.slice(canReadStart, canReadEnd);
function clientCanRead(tableName, user) {
  return runInNewContext(
    `let activeUser = ${JSON.stringify(user)};
     function isGeneralAdminUser(value) {
       return value?.type === "admin" && value?.adminScope === "general";
     }
     ${canReadFunction}
     canReadAppDataGatewayTable(${JSON.stringify(tableName)});`
  );
}
const additionalAdmin = {
  type: "admin",
  adminScope: "additional",
  name: "Additional Admin",
  permissions: { additionalAdmin: true, dutyManagement: true }
};
assert.equal(clientCanRead("school_settings", additionalAdmin), false,
  "Additional Admins must skip the app-settings read denied by the server instead of aborting school sync");
assert.equal(clientCanRead("duty_reports", additionalAdmin), true,
  "Skipping app settings must not remove a separately granted duty-management permission");
assert.equal(clientCanRead("school_settings", {
  type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: {}
}), true, "The general administrator must retain the safe settings read");
assert.equal(clientCanRead("school_settings", {
  type: "teacher", name: "Teacher A", permissions: {}
}), true, "Ordinary teacher app-shell settings must remain readable through the filtered gateway");
assert.equal(clientCanRead("attendance", {
  type: "teacher", name: "Restricted Attendance", permissions: { attendance: false }
}), false, "A teacher with attendance explicitly revoked must skip attendance reads");
assert.equal(clientCanRead("behaviors", {
  type: "teacher", name: "Restricted Behavior", permissions: { behavior: false }
}), false, "A teacher with behavior explicitly revoked must skip behavior reads");
assert.equal(clientCanRead("attendance", {
  type: "teacher", name: "Legacy Teacher", permissions: {}
}), true, "Legacy teacher rows without an explicit flag must retain the default-on attendance behavior");
assert.equal(clientCanRead("behaviors", {
  type: "teacher", name: "Legacy Teacher", permissions: {}
}), true, "Legacy teacher rows without an explicit flag must retain the default-on behavior behavior");
assert.equal(clientCanRead("attendance", {
  type: "teacher", name: "Delegated Admin", permissions: { admin: true, additionalAdmin: false, attendance: false }
}), true, "Delegated full administrators must retain their existing full school-data access");
assert.equal(clientCanRead("behaviors", {
  type: "teacher", name: "Delegated Admin", permissions: { admin: true, additionalAdmin: false, behavior: false }
}), true, "Delegated full administrators must retain their existing full school-data access");
assert.equal(clientCanRead("school_settings", {
  type: "teacher", name: "Delegated Admin", permissions: { admin: true, additionalAdmin: false }
}), true, "A delegated full administrator must retain the same non-secret settings view");
console.log("Additional Admin school-settings read gating checks passed.");

assert.ok(html.includes("function getPrivateReadScopeKey("),
  "Private cache keys must include the authenticated principal and permission scope");
assert.ok(html.includes("function preparePrivateCacheForAuthenticatedLogin("),
  "Every secure login must prepare a principal-scoped cache before rendering data");
assert.ok(html.includes("pendingScopedDirtySnapshots[quarantineKey]"),
  "Pending local writes must be quarantined under the previous principal scope");
assert.ok(html.includes("function isOfflineSnapshotAuthorizedForUser("),
  "Offline cache reuse must verify the owner principal");
assert.ok(html.includes("privateCacheScopeTransitionPending"),
  "A failed scope transition must fail closed instead of restoring another account's cache");
assert.ok(html.includes("__offlinePendingScopedDirtySnapshots"),
  "Quarantined local writes must survive IndexedDB/localStorage persistence");



const noChangeStart = html.indexOf("if (nextManifest && changedTables.length === 0)");
const noChangeEnd = html.indexOf("const shouldLoad = table =>", noChangeStart);
assert.ok(noChangeStart >= 0 && noChangeEnd > noChangeStart,
  "The no-change manifest path must remain explicit");
const noChangeBranch = html.slice(noChangeStart, noChangeEnd);
assert.match(noChangeBranch, /await refreshOwnOfflineCredential\(\)/,
  "A successful account login must hydrate its own offline PIN verifier even when no school table revision changed");
assert.ok(
  noChangeBranch.indexOf("await refreshOwnOfflineCredential()") < noChangeBranch.indexOf("return true;"),
  "Offline credential hydration must happen before the no-change sync is reported complete"
);
console.log("No-change sync current-account offline credential hydration checks passed.");
