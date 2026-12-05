import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync("index.html", "utf8");

function section(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  const end = html.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `Missing source section: ${startMarker}`);
  return html.slice(start, end);
}

const defaults = section("async function initDefaults(", "/* ============ Auth ============");
assert.match(defaults, /async function initDefaults\(initialAdminPin\)/);
assert.match(defaults, /!\/\^\[0-9\]\{4,10\}\$\/.test\(explicitAdminPin\)/);
assert.match(defaults, /adminPin: await createPinRecord\(explicitAdminPin\)/);
assert.match(defaults, /const hasExistingDutySettings =/);
assert.match(defaults, /JSON\.stringify\(db\.dutyModule\?\.subjectDays/);
assert.match(defaults, /Number\(db\.dutyModule\?\.graceMinutes/);
assert.match(defaults, /period\?\.start/);
assert.match(defaults, /\(db\.customCategories \|\| \[\]\)\.length > 0/);
assert.match(defaults, /const hasExistingSchoolData =/);
assert.match(defaults, /if \(hasExistingSchoolData\)/);
assert.ok(
  defaults.indexOf("if (hasExistingSchoolData)") < defaults.indexOf("db = {"),
  "The existing-data guard must run before replacing the database object"
);
assert.doesNotMatch(defaults, /createPinRecord\(['"]1234['"]\)/,
  "New database initialization must never assign a known default administrator PIN");

const migration = section("async function migrateCredentialsIfNeeded()", "\n\nlet cloudDataLoadState");
assert.match(migration, /typeof db\.adminPin === 'string' && db\.adminPin/);
assert.match(migration, /Administrator PIN migration failed; the stored credential was preserved/);
assert.match(migration, /A missing local verifier is not proof that the server has no PIN/);
assert.match(migration, /never replace an existing administrator PIN with 1234/);
assert.doesNotMatch(migration, /createPinRecord\(['"]1234['"]\)/,
  "Credential migration must never manufacture the known default PIN");
assert.doesNotMatch(migration, /catch \(error\) \{\s*db\.adminPin = null;/,
  "A failed legacy migration must not erase the current administrator credential");

const offlineAuth = section("function hasUsableOfflineLoginSnapshot()", "function saveAppAuthSession");
assert.match(offlineAuth, /db\.adminPin/);
assert.match(offlineAuth, /db\.teachers/);
assert.match(offlineAuth, /db\.customUsers/);
assert.ok(
  html.includes("function restoreOfflineState()") &&
  html.includes("db = { ...db, ...snapshot.db }"),
  "The existing offline credential snapshot restoration path must remain intact"
);

console.log("Administrator credential migration safety checks passed.");

const scopeTransition = section("function clearPrivateReadCacheForScopeChange()", "async function preparePrivateCacheForAuthenticatedLogin");
assert.ok(scopeTransition.includes("db.teachers = [];"));
assert.ok(scopeTransition.includes("db.customUsers = [];"));
assert.ok(scopeTransition.includes("db.students = {};"));
assert.ok(scopeTransition.includes("db.attendance = {};"));
assert.ok(scopeTransition.includes("db.behaviors = {};"));
console.log("Account-scope changes clear prior private snapshots and cached credential directories.");

