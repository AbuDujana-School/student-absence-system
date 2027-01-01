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


test("browser-only sessions are discarded on startup, including forged offline admin sessions", async () => {
  const restore = section("async function checkExistingSession() {", "\n\n\nfunction normalizeAppPinDigits");
  assert.doesNotMatch(restore, /verifyStoredSession|token\.role\s*===\s*["']admin["']/);
  assert.doesNotMatch(restore, /activeUser\s*=\s*user/);
  assert.match(restore, /discardBrowserOnlySession\(\)/);
  assert.match(restore, /appAuthRequest\(\{ action: "app_session" \}, appToken/);
  assert.match(restore, /activeUser = result\.principal/);
  assert.match(restore, /localStorage\.removeItem\(["']abuDujana_activeUser["']\)/);

  const cleanup = section("function discardBrowserOnlySession() {", "function clearSession()");
  const makeStorage = entries => {
    const values = new Map(Object.entries(entries));
    return {
      getItem: key => values.has(key) ? values.get(key) : null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: key => values.delete(key),
      has: key => values.has(key),
      get: key => values.has(key) ? values.get(key) : null,
    };
  };
  for (const online of [false, true]) {
    const schoolSnapshot = JSON.stringify({ classes: ["9/1"], students: { "9/1": ["طالب محفوظ"] } });
    const local = makeStorage({
      abuDujana_session: JSON.stringify({
        userName: "محاولة انتحال",
        role: "admin",
        expiresAt: Date.now() + 60_000,
        sig: "self-forged-signature",
      }),
      abuDujana_activeUser: JSON.stringify({ type: "admin", name: "مدير النظام العام" }),
      abuDujana_db_v30: schoolSnapshot,
    });
    const session = makeStorage({ abuDujana_session_secret: "attacker-controlled-secret" });
    const discard = new Function("localStorage", "sessionStorage", cleanup + "\nreturn discardBrowserOnlySession;")(local, session);
    const syncMessages = [];
    const makeRestore = new Function(
      "appLoginGeneration", "appLoginInProgress", "readAppAuthToken", "navigator",
      "localStorage", "sessionStorage", "updateSyncStatus", "discardBrowserOnlySession",
      restore + "\nreturn checkExistingSession;"
    );
    const restoreSession = makeRestore(
      4, false, () => null, { onLine: online }, local, session,
      (...args) => syncMessages.push(args), discard,
    );

    await restoreSession();

    assert.equal(local.get("abuDujana_session"), null, "the browser-only session token must be discarded");
    assert.equal(session.get("abuDujana_session_secret"), null, "the browser-only signing secret must be discarded");
    assert.equal(local.get("abuDujana_activeUser"), null, "a stale browser user label must not survive startup");
    assert.equal(local.get("abuDujana_db_v30"), schoolSnapshot, "the saved school snapshot must remain byte-for-byte intact");
    if (!online) {
      assert.ok(syncMessages.some(args => String(args[1] || "").includes("أدخل الرقم السري")));
    }
  }
});

test("offline login still authenticates with the entered PIN and preserves local-only behavior", () => {
  const login = section("async function handleUserLogin(e)", "async function findUserByPinWithRecord");
  assert.match(login, /findUserByPinWithRecord\(pin\)/);
  assert.match(login, /discardBrowserOnlySession\(\)/);
  assert.match(login, /localOnlySession = true/);
  assert.match(login, /await finalizeLoginState\(\)/);
  assert.doesNotMatch(login, /createSignedSession|deriveSessionSecret/);
});


test("temporary admin authentication cannot be forged through sessionStorage", () => {
  const adminStart = html.indexOf("function isAdminAuthorized() {");
  assert.ok(adminStart >= 0);
  const adminEnd = html.indexOf("\n}", adminStart);
  assert.ok(adminEnd > adminStart);
  const adminFunction = html.slice(adminStart, adminEnd + 2);

  const grantStart = html.indexOf("function grantTemporaryAdminAuth() {");
  assert.ok(grantStart >= 0);
  const grantEnd = html.indexOf("\n}", grantStart);
  assert.ok(grantEnd > grantStart);
  const grantFunction = html.slice(grantStart, grantEnd + 2);

  const logout = section("function clearSession() {", "function isGeneralAdminUser(");
  const discard = section("function discardBrowserOnlySession() {", "function clearSession() {");

  assert.match(html, /let temporaryAdminAuthUntil = 0/);
  assert.match(adminFunction, /temporaryAdminAuthUntil > Date\.now\(\)/);
  assert.doesNotMatch(adminFunction, /sessionStorage\\s*\\.\\s*(?:getItem|setItem)\\s*\\(/);
  assert.match(grantFunction, /temporaryAdminAuthUntil = Date\.now\(\) \+ ADMIN_AUTH_TTL_MS/);
  assert.doesNotMatch(grantFunction, /sessionStorage\.setItem/);
  assert.match(grantFunction, /sessionStorage\.removeItem\(['"]abuDujana_adminAuthUntil['"]\)/);
  assert.match(logout, /temporaryAdminAuthUntil = 0/);
  assert.match(discard, /removeItem\(['"]abuDujana_adminAuthUntil['"]\)/);

  let now = 1000;
  const fakeDate = { now: () => now };
  const storage = {
    values: new Map([["abuDujana_adminAuthUntil", String(now + 24 * 60 * 60 * 1000)]]),
    removeItem(key) { this.values.delete(key); },
    setItem() { throw new Error("temporary authorization must never be persisted"); },
    getItem(key) { return this.values.get(key) ?? null; },
  };
  const api = new Function(
    "sessionStorage", "window", "isGeneralAdminUser", "isAdditionalAdminUser", "Date",
    "let temporaryAdminAuthUntil = 0; const ADMIN_AUTH_TTL_MS = 30 * 60 * 1000; " +
      adminFunction + "\n" + grantFunction +
      "\nreturn { isAdminAuthorized, grantTemporaryAdminAuth, getUntil: () => temporaryAdminAuthUntil };",
  )(storage, { refreshCombinedReportTabs() {} }, () => false, () => false, fakeDate);

  assert.equal(api.isAdminAuthorized(), false, "a forged future expiry in sessionStorage must not grant admin access");
  api.grantTemporaryAdminAuth();
  assert.equal(api.isAdminAuthorized(), true, "verified in-page grant remains usable");
  assert.equal(api.getUntil(), now + 30 * 60 * 1000);
  assert.equal(storage.values.has("abuDujana_adminAuthUntil"), false, "legacy stored marker is removed");
  now += 30 * 60 * 1000 + 1;
  assert.equal(api.isAdminAuthorized(), false, "temporary authorization expires in page memory");
});
