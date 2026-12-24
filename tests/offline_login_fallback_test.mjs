import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
function section(start, end) {
  const from = html.indexOf(start); assert.notEqual(from, -1, `missing section: ${start}`);
  const to = html.indexOf(end, from + start.length); assert.notEqual(to, -1, `missing boundary: ${end}`);
  return html.slice(from, to);
}
test("network failures are distinguished from explicit authentication denials", () => {
  assert.match(html, /error\.networkFailure = networkError instanceof TypeError \|\| networkError\?\.name === "NetworkError"/);
  assert.match(html, /function isNetworkFailureForOfflineFallback\(error\) \{ return error\?\.status === 0 && error\?\.networkFailure === true; \}/);
  const login = section("async function handleUserLogin(e)", "async function findUserByPinWithRecord");
  assert.match(login, /isLegacyAuthEndpointUnavailable\(serverError\)\s*\|\|\s*\(!navigator\.onLine && isNetworkFailureForOfflineFallback\(serverError\)\)/);
  assert.match(login, /if \(useLegacyLogin && !hasUsableOfflineLoginSnapshot\(\)\)/);
  assert.match(login, /!navigator\.onLine && isNetworkFailureForOfflineFallback\(serverError\)/, "online network/preflight failures must not silently downgrade to a local-only login");
  assert.doesNotMatch(login, /serverError\.status === (401|403|429)[\s\S]{0,120}useLegacyLogin = true/);
});
test("offline PIN validation requires a restored snapshot with credential hashes", () => {
  const policy = section("function isNetworkFailureForOfflineFallback(error)", "function saveAppAuthSession(session)");
  assert.match(policy, /if \(!offlineSnapshotRestoredAtBoot\) return false/);
  assert.match(policy, /db\.adminPin/); assert.match(policy, /db\.customUsers/); assert.match(policy, /db\.teachers/);
  const login = section("async function handleUserLogin(e)", "async function findUserByPinWithRecord");
  assert.ok(login.indexOf("hasUsableOfflineLoginSnapshot()") < login.indexOf("findUserByPinWithRecord(pin)"));
});
test("local-only mode blocks cloud reads, writes, and sync entry points", () => {
  const loader = section("async function loadSystemDataFromCloud()", "function syncValuesEqual");
  assert.match(loader, /if \(!activeUser\)/);
  assert.match(loader, /if \(localOnlySession\)/);
  assert.match(loader, /if \(navigator\.onLine && !await ensureAppAuthSession\(\)\)/);
  assert.match(section("async function saveSystemDataToCloud(options = {})", "async function checkExistingSession()"), /if \(localOnlySession \|\|/);
  assert.match(section("async function retryOfflineSyncSilently()", "async function refreshCloudDataSilently()"), /if \(localOnlySession \|\|/);
  assert.match(section("async function syncPendingLocalChanges()", "/* ============ LocalStorage ============ */"), /if \(localOnlySession\)/);
  assert.match(section("async function finalizeLoginState()", "function hasAdminPanelAccess"), /if \(localOnlySession\)/);
  assert.match(section("async function appAuthRequest(body, token, signal)", "function isLegacyAuthEndpointUnavailable(error)"), /if \(localOnlySession && action !== "app_login"\) throw/);
  assert.match(section("async function saRequest(body)", "async function appAuthRequest(body, token, signal)"), /if \(localOnlySession\) throw/);
});
test("reconnection requires secure authentication before sync", () => {
  const init = section("window.addEventListener('offline'", "function initDarkMode()");
  assert.match(init, /localOnlySession \|\| !hasUnexpiredAppAuthSession\(\)/);
  assert.match(init, /if \(localOnlySession\) \{[\s\S]*?أعد تسجيل الدخول الآمن/);
  assert.match(section("function saveAppAuthSession(session)", "function readAppAuthToken()"), /localOnlySession = false/);
  assert.match(section("function _performLogout()", "function openChangePinModal()"), /localOnlySession = false/);
});
test("explicit HTTP auth and rate-limit denials are not converted to offline login", () => {
  const request = section("async function appAuthRequest(body, token, signal)", "function isLegacyAuthEndpointUnavailable(error)");
  assert.match(request, /if \(!response\.ok\)[\s\S]*?error\.status = response\.status/);
  assert.doesNotMatch(request, /response\.status === (401|403|429)[\s\S]*?useLegacyLogin/);
});


test("offline PIN lookup keeps every cached school account available on the same device", async () => {
  const lookup = section("async function findUserByPinWithRecord(pin)", "async function refreshActiveUserPermissions()");
  const factory = new Function(
    "db",
    "verifyPinAgainstRecord",
    lookup + "\nreturn findUserByPinWithRecord;"
  );
  const db = {
    adminPin: { hash: "1111", salt: "admin-salt" },
    customUsers: [{ name: "QA_CUSTOM", pin_hash: "2222", pin_salt: "custom-salt", permissions: { reports: true } }],
    teachers: [
      { name: "QA_TEACHER_A", pin_hash: "3333", pin_salt: "teacher-a-salt", permissions: { attendance: true } },
      { name: "QA_TEACHER_B", pin_hash: "4444", pin_salt: "teacher-b-salt", permissions: { timetable: true } },
    ],
  };
  const originalCredentialSnapshot = JSON.stringify(db);
  const finder = factory(db, async (pin, record) => pin === record?.hash);

  const admin = await finder("1111");
  const custom = await finder("2222");
  const teacherA = await finder("3333");
  const teacherB = await finder("4444");

  assert.equal(admin?.user?.type, "admin");
  assert.equal(custom?.user?.name, "QA_CUSTOM");
  assert.equal(teacherA?.user?.name, "QA_TEACHER_A");
  assert.equal(teacherB?.user?.name, "QA_TEACHER_B");
  assert.equal(await finder("9999"), null);
  assert.equal(
    JSON.stringify(db),
    originalCredentialSnapshot,
    "Offline login lookup must never rewrite any stored PIN hash, salt, account, or permission",
  );
});

test("signing out does not erase the saved school snapshot or other teachers' offline verifiers", () => {
  const logout = section("function _performLogout()", "function openChangePinModal()");
  assert.doesNotMatch(logout, /localStorage\.clear\s*\(|indexedDB\.deleteDatabase\s*\(/);
  assert.doesNotMatch(logout, /removeItem\s*\(\s*['"]abuDujana_db_v30['"]/);
  assert.doesNotMatch(logout, /db\.(?:teachers|customUsers|students|attendance|behaviors)\s*=\s*(?:\[\]|\{\}|null)/);

  const persistence = section("async function persistOfflineState()", "function restoreLocalStorageOfflineSnapshot()");
  assert.match(persistence, /db:\s*JSON\.parse\(JSON\.stringify\(db\)\)/);
  assert.match(persistence, /snapshotJson/);
});

test("offline account lookup remains independent of the last online principal", () => {
  const login = section("async function handleUserLogin(e)", "async function findUserByPinWithRecord");
  assert.match(login, /if \(useLegacyLogin\)/);
  assert.match(login, /findUserByPinWithRecord\(pin\)/);
  assert.doesNotMatch(login, /isOfflineSnapshotAuthorizedForUser/);

  // A per-principal cleanup must never discard the shared offline credential directory.
  const privateCacheCleanup = html.match(/function clearPrivateReadCacheForScopeChange\(\)\s*\{[\s\S]*?\n\}/)?.[0] || "";
  assert.doesNotMatch(privateCacheCleanup, /db\.(?:teachers|customUsers)\s*=\s*\[\]/);
  assert.doesNotMatch(privateCacheCleanup, /db\.adminPin\s*=\s*null/);
  assert.doesNotMatch(html, /(?:^|[;\n])\s*db\.(?:teachers|customUsers)\s*=\s*\[\]\s*;/m);
  assert.doesNotMatch(html, /(?:^|[;\n])\s*db\.adminPin\s*=\s*null\s*;/m);
});


test("redacted cloud teacher refresh preserves the complete cached multi-account offline verifier set", () => {
  assert.match(html, /buildOfflineCredentialByName\(teacherRows, offlineCredentialSnapshot, currentDb\)/);
  assert.ok(html.includes("refreshedCredential?.pin_hash || cachedCredential?.pin_hash"), "Empty cloud verifiers must preserve the existing device verifier");
  assert.match(html, /action: "app_offline_login_credentials_read"/);
  assert.match(html, /hasCompleteOfflineCredentialSnapshot\(teachers, offlineCredentialSnapshot\)/);
  assert.match(html, /let offlineCredentialSnapshotRevision = null/);
  assert.match(html, /shouldRefreshOfflineCredentialSnapshot\(nextManifest, offlineCredentialSnapshotRevision, isGeneralAdminUser\(activeUser\)\)/);
  assert.match(html, /changedTables\.push\('teachers'\)/);
  assert.match(html, /offlineCredentialSnapshotRevision = Number\(nextManifest\.teachers\)/);
});


test("ordinary teacher refresh preserves every cached shared-device account verifier", () => {
  const mapping = section(
    "function hasCompleteOfflineCredentialSnapshot(teacherRows, snapshot)",
    "async function loadSystemDataFromCloud()"
  );
  const api = new Function(mapping + "\nreturn { hasCompleteOfflineCredentialSnapshot, buildOfflineCredentialByName };")();
  const directory = [
    { name: "QA_TEACHER_A", role: "teacher", permissions: { category: "علوم", duty: true } },
    { name: "QA_TEACHER_B", role: "teacher", permissions: { category: "لغة انجليزية" } },
    { name: "QA_CUSTOM", role: "custom", permissions: { reports: true } },
  ];
  const currentDb = {
    teachers: [{ name: "QA_TEACHER_A", pin_hash: "cached-a", pin_salt: "cached-a-salt", permissions: { attendance: true } }],
    customUsers: [{ name: "QA_CUSTOM", pin_hash: "cached-custom", pin_salt: "cached-custom-salt", permissions: { reports: true } }],
    adminPin: { hash: "cached-admin", salt: "cached-admin-salt" },
  };
  const originalDb = JSON.stringify(currentDb);
  const ordinary = api.buildOfflineCredentialByName(directory, null, currentDb);
  assert.equal(ordinary.get("QA_TEACHER_A")?.pin_hash, "cached-a");
  assert.equal(ordinary.get("QA_TEACHER_B")?.pin_hash, null);
  assert.equal(ordinary.get("QA_CUSTOM")?.pin_hash, "cached-custom");
  assert.equal(JSON.stringify(currentDb), originalDb, "Directory mapping must not mutate the existing local snapshot");

  const adminSnapshot = {
    rows: [
      { name: "QA_TEACHER_A", role: "teacher", pin_hash: "fresh-a", pin_salt: "fresh-a-salt" },
      { name: "QA_TEACHER_B", role: "teacher", pin_hash: "fresh-b", pin_salt: "fresh-b-salt" },
      { name: "QA_CUSTOM", role: "custom", pin_hash: "fresh-custom", pin_salt: "fresh-custom-salt" },
    ],
    admin_pin: { hash: "fresh-admin", salt: "fresh-admin-salt" },
  };
  assert.equal(api.hasCompleteOfflineCredentialSnapshot(directory, adminSnapshot), true);
  const refreshed = api.buildOfflineCredentialByName(directory, adminSnapshot, currentDb);
  assert.equal(refreshed.get("QA_TEACHER_A")?.pin_hash, "fresh-a");
  assert.equal(refreshed.get("QA_TEACHER_B")?.pin_hash, "fresh-b");
  assert.equal(refreshed.get("QA_CUSTOM")?.pin_hash, "fresh-custom");
  assert.match(html, /db\.adminPin = \{ hash: offlineCredentialSnapshot\.admin_pin\.hash, salt: offlineCredentialSnapshot\.admin_pin\.salt \}/);

  const emptyCredentialSnapshot = {
    ...adminSnapshot,
    rows: adminSnapshot.rows.map(row => row.name === "QA_TEACHER_A"
      ? { ...row, pin_hash: null, pin_salt: null }
      : row),
  };
  assert.equal(api.hasCompleteOfflineCredentialSnapshot(directory, emptyCredentialSnapshot), false,
    "A snapshot with any missing PIN verifier must be rejected before replacing local credentials");
  const safeRefresh = api.buildOfflineCredentialByName(directory, emptyCredentialSnapshot, currentDb);
  assert.equal(safeRefresh.get("QA_TEACHER_A")?.pin_hash, "cached-a",
    "An empty cloud credential must never erase a valid cached offline verifier");

  const incomplete = { ...adminSnapshot, rows: adminSnapshot.rows.filter(row => row.name !== "QA_TEACHER_B") };
  assert.equal(api.hasCompleteOfflineCredentialSnapshot(directory, incomplete), false,
    "A partial admin verifier snapshot must never replace the device's complete cached credential set");
});


test("general-admin offline verifier refresh is not skipped after another account advances the sync manifest", () => {
  const source = section(
    "function shouldRefreshOfflineCredentialSnapshot(manifest, savedRevisions, generalAdmin)",
    "async function loadSystemDataFromCloud()"
  );
  const shouldRefresh = new Function(source + "\nreturn shouldRefreshOfflineCredentialSnapshot;")();
  const baseline = { teachers: 8, school_settings: 4 };
  assert.equal(shouldRefresh(baseline, null, true), true,
    "A general administrator without a verifier snapshot must refresh after another account synced");
  assert.equal(shouldRefresh({ ...baseline, teachers: 9 }, baseline, true), true,
    "A new teacher account or PIN change must refresh the credential snapshot");
  assert.equal(shouldRefresh({ ...baseline, school_settings: 5 }, baseline, true), true,
    "A manager PIN rotation must refresh the offline administrator verifier");
  assert.equal(shouldRefresh(baseline, baseline, true), false,
    "A complete snapshot at both current revisions must not trigger repeated work");
  assert.equal(shouldRefresh({ ...baseline, teachers: 9 }, baseline, false), false,
    "Ordinary teachers must never receive the credential snapshot action");
  assert.equal(shouldRefresh({ ...baseline, teachers: 0 }, baseline, true), false,
    "An invalid zero teacher revision must fail closed");
  assert.equal(shouldRefresh({ ...baseline, school_settings: null }, baseline, true), false,
    "A null settings revision must fail closed");
  assert.equal(shouldRefresh(null, null, true), false);
  const sync = section("async function loadSystemDataFromCloud()", "async function saveSystemDataToCloud(");
  assert.match(sync, /shouldRefreshOfflineCredentialSnapshot\(nextManifest, offlineCredentialSnapshotRevisions, isGeneralAdminUser\(activeUser\)\)/);
  assert.match(sync, /changedTables\.push\(\x27teachers\x27\)/);
  assert.match(sync, /offlineCredentialSnapshotRevisions = \{\s*teachers: Number\(nextManifest\.teachers\),\s*school_settings: Number\(nextManifest\.school_settings\)\s*\}/);
});


test("limited teacher sync updates only the signed-in account and preserves other shared-device users", () => {
  const source = section(
    "function mergeOwnTeacherDirectoryRow(teacherRows, user, currentDb, offlineCredentialByName)",
    "function shouldRefreshOfflineCredentialSnapshot("
  );
  const mergeOwn = new Function(source + "\nreturn mergeOwnTeacherDirectoryRow;")();
  const currentDb = {
    teachers: [
      { name: "QA_TEACHER_A", pin_hash: "cached-a", pin_salt: "salt-a", permissions: { category: "قديم" } },
      { name: "QA_TEACHER_B", pin_hash: "cached-b", pin_salt: "salt-b", permissions: { category: "إنجليزي" } },
    ],
    customUsers: [
      { name: "QA_CUSTOM", pin_hash: "cached-custom", pin_salt: "salt-custom", permissions: { reports: true } },
    ],
  };
  const original = JSON.stringify(currentDb);
  const credentialMap = new Map([["QA_TEACHER_A", { pin_hash: "cached-a", pin_salt: "salt-a" }]]);
  const merged = mergeOwn([
    { name: "QA_TEACHER_A", role: "teacher", must_change_pin: false, permissions: { category: "علوم", dutyDay: "الأحد" } },
  ], { type: "teacher", name: "QA_TEACHER_A" }, currentDb, credentialMap);
  assert.equal(merged.teachers.length, 2);
  assert.equal(merged.customUsers.length, 1);
  assert.equal(merged.teachers.find(row => row.name === "QA_TEACHER_A")?.permissions.category, "علوم");
  assert.equal(merged.teachers.find(row => row.name === "QA_TEACHER_A")?.pin_hash, "cached-a");
  assert.equal(merged.teachers.find(row => row.name === "QA_TEACHER_B")?.pin_hash, "cached-b");
  assert.equal(merged.customUsers[0].pin_hash, "cached-custom");
  assert.equal(JSON.stringify(currentDb), original, "Limited sync must not mutate or discard the other local accounts");

  const customMerge = mergeOwn([
    { name: "QA_CUSTOM", role: "custom", permissions: { reports: true, timetable: true } },
  ], { type: "custom", name: "QA_CUSTOM" }, currentDb,
  new Map([["QA_CUSTOM", { pin_hash: "cached-custom", pin_salt: "salt-custom" }]]));
  assert.equal(customMerge.customUsers[0].permissions.timetable, true);
  assert.equal(customMerge.teachers.length, 2);
  assert.equal(customMerge.teachers.find(row => row.name === "QA_TEACHER_B")?.pin_hash, "cached-b");
});
