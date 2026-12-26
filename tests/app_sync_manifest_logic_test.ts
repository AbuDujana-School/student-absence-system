const html = await Deno.readTextFile(new URL("../index.html", import.meta.url));
function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}
function loadManifestLogic() {
  const start = html.indexOf("const APP_SYNC_TABLES =");
  const end = html.indexOf("async function loadSystemDataFromCloud()", start);
  assert(start >= 0 && end > start, "Revision manifest helpers must exist before cloud loading");
  const source = html.slice(start, end);
  const factory = new Function(
    'let activeUser = {}; let db = { classes: ["5/1", "6/1"], students: {} }; let adminRecordsCenterOpen = false; ' +
    'function isAdminRecordsCenterScopedAccess() { return adminRecordsCenterOpen; } ' +
    'function isGeneralAdminUser(user = activeUser) { return user?.type === "admin" && (user.adminScope === "general" || user.name === "مدير النظام العام"); }\n' +
    source +
    '\nreturn { ' +
    'tables: APP_SYNC_TABLES, ' +
    'normalize: normalizeAppSyncManifest, ' +
    'changed: getChangedAppSyncTables, ' +
    'deltaPlan: getAppSyncDeltaPlan, ' +
    'setPrevious(value) { lastLoadedCloudManifest = value; }, ' +
    'setLocalStorageFallback(value) { localStorageFallbackSnapshot = value; }, ' +
    'setAdminRecordsCenterOpen(value) { adminRecordsCenterOpen = value === true; }, ' +
    'setActiveUser(value) { activeUser = value; }, ' +
    'setClasses(value) { db.classes = value; }, ' +
    'setRoster(value) { db.students = value; }, ' +
    '};'
  );
  return factory();
}
const logic = loadManifestLogic();
const baseline = {
  classes: 1,
  students: 1,
  teachers: 1,
  attendance: 1,
  behaviors: 1,
  school_settings: 1,
  duty_reports: 1
};
const syncBase = {
  ...baseline,
  __sync: {
    scope_revision: "1",
    change_cursors: { students: "0", attendance: "0", behaviors: "0" }
  }
};

Deno.test("manifest normalization accepts the complete seven-table revision map", () => {
  const result = logic.normalize(baseline);
  assert(result !== null, "A valid manifest must normalize");
  assert(logic.tables.length === 7, "Exactly seven application tables must be tracked");
  assert(logic.tables.every((table: string) => result[table] === 1), "Every table revision must be retained");
});

Deno.test("manifest normalization rejects incomplete, malformed, and unsafe revisions", () => {
  assert(logic.normalize(null) === null, "Null manifest must be rejected");
  assert(logic.normalize([]) === null, "Array manifest must be rejected");
  const missing = { ...baseline };
  delete (missing as Record<string, number>).attendance;
  assert(logic.normalize(missing) === null, "Missing table revision must be rejected");
  assert(logic.normalize({ ...baseline, classes: 0 }) === null, "Zero revision must be rejected");
  assert(logic.normalize({ ...baseline, classes: 1.5 }) === null, "Fractional revision must be rejected");
  assert(logic.normalize({ ...baseline, classes: Number.MAX_SAFE_INTEGER + 1 }) === null, "Unsafe integer revision must be rejected");
});

Deno.test("first load always fetches all seven tables", () => {
  logic.setPrevious(null);
  const changed = logic.changed(baseline, false);
  assert(changed.length === 7, "First load without a snapshot must fetch all seven tables");
  assert(logic.tables.every((table: string) => changed.includes(table)), "Every application table must be included on first load");
});

Deno.test("unchanged manifest produces no table downloads", () => {
  logic.setPrevious({ ...syncBase });
  const changed = logic.changed({ ...syncBase }, true);
  assert(changed.length === 0, "No revision changes must produce an empty download list");
});

Deno.test("a single attendance revision downloads only attendance", () => {
  logic.setPrevious({ ...syncBase });
  const changed = logic.changed({ ...syncBase, attendance: 2 }, true);
  assert(changed.length === 1 && changed[0] === "attendance", "Attendance-only change must not download unrelated tables");
});

Deno.test("a class revision also refreshes the coupled student roster", () => {
  logic.setPrevious({ ...syncBase });
  const changed = logic.changed({ ...syncBase, classes: 2 }, true);
  assert(changed.length === 2, "Class changes must refresh two coupled datasets");
  assert(changed.includes("classes") && changed.includes("students"), "Class changes must refresh both classes and students");
});

Deno.test("multiple changed revisions download only the changed datasets", () => {
  logic.setPrevious({ ...syncBase });
  const changed = logic.changed({ ...syncBase, teachers: 3, behaviors: 2, duty_reports: 4 }, true);
  assert(changed.length === 3, "Only three changed datasets must be downloaded");
  assert(["teachers", "behaviors", "duty_reports"].every(table => changed.includes(table)), "All and only changed datasets must be selected");
});

Deno.test("a missing cached manifest safely forces a full refresh", () => {
  logic.setPrevious(null);
  const changed = logic.changed({ ...syncBase, attendance: 8 }, true);
  assert(changed.length === 7, "A snapshot without a trusted manifest must force full synchronization");
});

Deno.test("Cloudflare branch previews select the isolated Supabase project only", () => {
  const start = html.indexOf("// Cloudflare branch previews must never point at the live school database.");
  const end = html.indexOf("const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);", start);
  assert(start >= 0 && end > start, "Supabase preview routing configuration must exist");
  const source = html.slice(start, end);
  const select = new Function("location", `${source} return { url: SUPABASE_URL, key: SUPABASE_ANON_KEY };`);
  const branchPreview = select({ hostname: "fix-revision-sync-optimizati.student-absence-system.pages.dev" });
  const hashedPreview = select({ hostname: "7f978965.student-absence-system.pages.dev" });
  const pagesRoot = select({ hostname: "student-absence-system.pages.dev" });
  const legacyPreviewRoot = select({ hostname: "abu-dujana-school-preview.pages.dev" });
  const legacyPreviewBranch = select({ hostname: "fix-revision-sync-optimizati.abu-dujana-school-preview.pages.dev" });
  const githubProduction = select({ hostname: "abudujana-school.github.io" });
  assert(branchPreview.url === "https://wawplttrpiinoukpjqqx.supabase.co", "Branch preview must use isolated Supabase");
  assert(hashedPreview.url === "https://wawplttrpiinoukpjqqx.supabase.co", "Hashed preview must use isolated Supabase");
  assert(pagesRoot.url === "https://ylsocrvwqibptuwfzbke.supabase.co", "Cloudflare production root must keep production backend");
  assert(legacyPreviewRoot.url === "https://wawplttrpiinoukpjqqx.supabase.co", "Dedicated preview root must use isolated Supabase");
  assert(legacyPreviewBranch.url === "https://wawplttrpiinoukpjqqx.supabase.co", "Dedicated preview branch must use isolated Supabase");
  assert(githubProduction.url === "https://ylsocrvwqibptuwfzbke.supabase.co", "GitHub Pages production must keep production backend");
  assert(branchPreview.key !== pagesRoot.key, "Preview and production public keys must be distinct");
});

Deno.test("cloud refresh uses a manifest gate and guards every full-table request", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  assert(start >= 0 && end > start, "Cloud refresh implementation must exist");
  const load = html.slice(start, end);
  assert(load.includes("nextManifest = await fetchAppSyncManifest()"), "Each refresh must check the small manifest first");
  assert(load.includes("let changedTables = nextManifest") && load.includes("getChangedAppSyncTables(nextManifest, offlineSnapshotAvailable)"), "A valid manifest must select changed tables");
  assert(load.includes(": [...APP_SYNC_TABLES]"), "A missing manifest RPC or first load must retain the compatibility full-sync fallback");
  assert(load.includes("manifestCode === 'PGRST202'") && load.includes("manifestCode === '42883'"), "Only a known missing RPC may trigger legacy full sync after a manifest error");
  assert(load.includes("offlineSnapshotAvailable && lastLoadedCloudManifest && !manifestRpcMissing"), "A transient manifest failure with a trusted snapshot must avoid all full-table downloads");
  assert(load.includes("تعذر التحقق من تحديثات الخادم؛ التعديلات محفوظة محلياً ولن تُرفع حتى نجاح التحقق. سيُعاد المحاولة."), "A retained snapshot must be marked locally available while retrying the manifest");
  const manifestErrorGuard = load.indexOf("if (offlineSnapshotAvailable && lastLoadedCloudManifest && !manifestRpcMissing)");
  const tableFetchSetup = load.indexOf("const shouldLoad =");
  assert(manifestErrorGuard >= 0 && manifestErrorGuard < tableFetchSetup, "Transient manifest failures must return before full-table request setup");
  const noChangeStart = load.indexOf("if (nextManifest && changedTables.length === 0)");
  const noChangeEnd = load.indexOf("const shouldLoad =", noChangeStart);
  assert(noChangeStart >= 0 && noChangeEnd > noChangeStart, "No-change branch must return before table fetch setup");
  assert(!load.slice(noChangeStart, noChangeEnd).includes("fetchAllPaginated("), "No-change refresh must not download any school table");
  assert(load.includes("const loadChangedDatasets = async (allowDelta)"),
    "Changed data reads must be kept inside the bounded sequential loader");
  for (const table of ["classes", "teachers", "school_settings", "duty_reports"]) {
    assert(load.includes(`shouldLoad('${table}') ? await fetchAllPaginated('${table}'`),
      `${table} download must remain guarded by its revision`);
  }
  for (const table of ["students", "attendance", "behaviors"]) {
    assert(load.includes(`shouldLoad('${table}')`) &&
      load.includes(`await fetchAllPaginated('${table}'`),
      `${table} must retain a full-table fallback when delta sync is unavailable`);
  }
  assert(load.includes("loadChangedDatasets(true)") && load.includes("loadChangedDatasets(false)"),
    "The sync loader must use delta mode first and a full sensitive-data fallback after scope invalidation");
  assert(load.includes("scopeRevisionChanged = true") &&
    load.includes("!studentsDelta && !scopeRevisionChanged &&") &&
    load.includes("rosterReadExpected && loadedClassCount > 0 && studentsData.length === 0"),
    "A changed scope must permit an authoritative empty roster and clear stale local class data");
  assert(load.includes("shouldLoad('students') && !scopeRevisionChanged"),
    "Student delete intents must not be reconciled against a newly reduced permission scope");
});

Deno.test("local edits made during cloud requests are recaptured before replacing datasets", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  const initialCapture = load.indexOf("let pendingLocalState = captureDirtyLocalState()");
  const postFetchAwait = load.indexOf("await clearCompletedStudentDeleteIntentsFromCloud(studentsData)");
  const refreshedCapture = load.indexOf("pendingLocalState = captureDirtyLocalState()", initialCapture + "let ".length + 1);
  const firstCloudReplace = load.indexOf("db.classes = [...new Set(classesData.map(r => r.name))]");
  const merge = load.indexOf("mergeDirtyLocalState(pendingLocalState)");
  assert(initialCapture >= 0, "The initial dirty local snapshot must be captured");
  assert(postFetchAwait >= 0, "The asynchronous student-delete reconciliation must remain explicit");
  assert(refreshedCapture > postFetchAwait, "Dirty state must be recaptured after asynchronous cloud requests");
  assert(refreshedCapture < firstCloudReplace, "The latest local edits must be captured before cloud data replaces local datasets");
  assert(merge > refreshedCapture, "The refreshed dirty snapshot must be merged after cloud data is loaded");
});


Deno.test("localStorage fallback refreshes truncated attendance and behavior datasets", () => {
  logic.setPrevious({ ...syncBase });
  logic.setLocalStorageFallback(true);
  const changed = logic.changed({ ...syncBase }, true);
  logic.setLocalStorageFallback(false);
  assert(changed.length === 2, "Fallback cache must refresh only the two intentionally truncated datasets");
  assert(changed.includes("attendance") && changed.includes("behaviors"), "Attendance and behavior history must be fully refreshed");
  assert(!changed.includes("teachers") && !changed.includes("school_settings"), "Unchanged complete datasets must not be downloaded");
});

Deno.test("localStorage fallback stores and restores its matching revision manifest", () => {
  const saveStart = html.indexOf("function saveToLocalStorageSafe()");
  const saveEnd = html.indexOf("function loadDirtySetsFromLocal()", saveStart);
  const restoreStart = html.indexOf("function restoreLocalStorageOfflineSnapshot()");
  const restoreEnd = html.indexOf("async function restoreOfflineState()", restoreStart);
  assert(saveStart >= 0 && saveEnd > saveStart, "Local cache save function must exist");
  assert(restoreStart >= 0 && restoreEnd > restoreStart, "Local cache restore helper must exist");
  const save = html.slice(saveStart, saveEnd);
  const restore = html.slice(restoreStart, restoreEnd);
  assert(save.includes("__offlineCloudSyncManifest: lastLoadedCloudManifest"), "The local cache must save the matching revision manifest atomically");
  assert(restore.includes("lastLoadedCloudManifest = normalizeAppSyncManifest(localDb.__offlineCloudSyncManifest)"), "Fallback restore must recover the cached revision manifest");
  assert(restore.includes("setPendingDeletes(localPendingDeletes)"), "Fallback restore must preserve queued deletion intent");
});

Deno.test("transient manifest failure preserves local edits and blocks stale cloud uploads", () => {
  const loadStart = html.indexOf("async function loadSystemDataFromCloud()");
  const saveStart = html.indexOf("async function saveSystemDataToCloud(options = {})", loadStart);
  assert(loadStart >= 0 && saveStart > loadStart, "Cloud load and save functions must exist");
  const load = html.slice(loadStart, saveStart);
  const save = html.slice(saveStart);
  assert(load.includes("cloudWritesBlockedByManifestFailure = true"), "A transient manifest failure with a trusted snapshot must pause cloud writes");
  assert(load.includes("cloudWritesBlockedByManifestFailure = false"), "A later successful manifest check must release the write pause");
  assert(save.includes("if (cloudWritesBlockedByManifestFailure)"), "The central cloud-save path must enforce the write pause");
  assert(save.includes("await persistOfflineState()"), "Blocked uploads must still persist local edits before returning");
  const guard = load.indexOf("if (offlineSnapshotAvailable && lastLoadedCloudManifest && !manifestRpcMissing)");
  const fetchSetup = load.indexOf("const shouldLoad =");
  assert(guard >= 0 && guard < fetchSetup && load.indexOf("return false", guard) < fetchSetup, "Transient manifest failures must return before any full-table fetch");
});

Deno.test("opening admin records center does not re-read unchanged source datasets", () => {
  logic.setPrevious({ ...syncBase });
  logic.setLocalStorageFallback(false);
  logic.setAdminRecordsCenterOpen(true);
  const changed = logic.changed({ ...syncBase }, true);
  logic.setAdminRecordsCenterOpen(false);
  assert(changed.length === 0, "An open records center must not force downloads when the manifest is unchanged");
});

Deno.test("admin records center follows source revisions without downloading unrelated datasets", () => {
  logic.setPrevious({ ...syncBase });
  logic.setLocalStorageFallback(false);
  logic.setAdminRecordsCenterOpen(true);
  const changed = logic.changed({ ...syncBase, attendance: 2 }, true);
  logic.setAdminRecordsCenterOpen(false);
  assert(changed.length === 1 && changed[0] === "attendance",
    "Only the source table with a changed revision must be re-read while the records center is open");
});


Deno.test("empty schoolwide local roster forces a student refresh even when revisions are unchanged", () => {
  logic.setPrevious({ ...syncBase });
  logic.setLocalStorageFallback(false);
  logic.setAdminRecordsCenterOpen(false);
  logic.setActiveUser({ type: "admin", adminScope: "general", name: "مدير النظام العام" });
  logic.setRoster({});
  const changed = logic.changed({ ...syncBase }, true);
  assert(changed.length === 1 && changed[0] === "students",
    "A general administrator with an empty local roster must re-fetch students despite unchanged revisions");
});

Deno.test("schoolwide teacher with an empty local roster also triggers safe roster recovery", () => {
  logic.setPrevious({ ...syncBase });
  logic.setActiveUser({ type: "teacher", name: "Teacher A" });
  logic.setRoster({ "5/1": [], "6/1": [] });
  const changed = logic.changed({ ...syncBase }, true);
  assert(changed.length === 1 && changed[0] === "students",
    "A teacher with no locally cached student names must re-fetch the roster");
});

Deno.test("a partially populated local roster triggers a student refresh even when another class has names", () => {
  logic.setPrevious({ ...syncBase });
  logic.setLocalStorageFallback(false);
  logic.setAdminRecordsCenterOpen(false);
  logic.setActiveUser({ type: "admin", adminScope: "general", name: "مدير النظام العام" });
  logic.setClasses(["5/1", "6/1", "7/1"]);
  logic.setRoster({ "5/1": ["Student A"], "6/1": [], "7/1": ["Student C"] });
  const changed = logic.changed({ ...syncBase }, true);
  assert(changed.length === 1 && changed[0] === "students",
    "A missing/empty class roster must trigger a full students refresh even when another class has names");
});

Deno.test("a local roster missing a class key triggers a student refresh", () => {
  logic.setPrevious({ ...syncBase });
  logic.setLocalStorageFallback(false);
  logic.setAdminRecordsCenterOpen(false);
  logic.setActiveUser({ type: "teacher", name: "Teacher A" });
  logic.setClasses(["5/1", "6/1"]);
  logic.setRoster({ "5/1": ["Student A"] });
  const changed = logic.changed({ ...syncBase }, true);
  assert(changed.length === 1 && changed[0] === "students",
    "A cached roster missing a current class key must be refreshed");
});

Deno.test("a healthy schoolwide local roster does not trigger unnecessary student downloads", () => {
  logic.setPrevious({ ...syncBase });
  logic.setActiveUser({ type: "admin", adminScope: "general", name: "مدير النظام العام" });
  logic.setRoster({ "5/1": ["Student A"], "6/1": ["Student B"] });
  const changed = logic.changed({ ...syncBase }, true);
  assert(changed.length === 0, "A healthy local roster with unchanged revisions must remain a no-op");
});


Deno.test("manifest normalization preserves valid sync scope revision and row-change cursors", () => {
  const result = logic.normalize({
    ...baseline,
    __sync: {
      scope_revision: "18",
      change_cursors: { students: "9007199254740993", attendance: "41", behaviors: "52" }
    }
  });
  assert(result?.__sync?.scope_revision === "18", "Scope revision metadata must be preserved");
  assert(result?.__sync?.change_cursors?.students === "9007199254740993",
    "Bigint cursors must remain strings without JavaScript number precision loss");
});

Deno.test("invalid or absent sync metadata remains compatible but cannot qualify for delta reads", () => {
  const legacy = logic.normalize(baseline);
  assert(legacy !== null && !legacy.__sync, "Legacy seven-table manifests must remain readable");
  const invalid = logic.normalize({
    ...baseline,
    __sync: { scope_revision: "1", change_cursors: { students: "bad", attendance: "0", behaviors: "0" } }
  });
  assert(invalid !== null && !invalid.__sync, "Malformed delta metadata must be ignored and force safe full reads");
});

Deno.test("missing sync metadata after migration forces full sensitive-table refresh", () => {
  logic.setPrevious({ ...baseline });
  const changed = logic.changed({ ...syncBase }, true);
  assert(["classes", "students", "teachers", "attendance", "behaviors"].every(table => changed.includes(table)),
    "A device with a legacy manifest must refresh every scope-dependent dataset before adopting change cursors");
});

Deno.test("scope revision changes force full refresh of all sensitive tables", () => {
  logic.setPrevious({ ...syncBase });
  const changed = logic.changed({
    ...syncBase,
    __sync: {
      scope_revision: "2",
      change_cursors: { students: "1", attendance: "1", behaviors: "1" }
    }
  }, true);
  assert(["classes", "students", "teachers", "attendance", "behaviors"].every(table => changed.includes(table)),
    "Permission/timetable scope changes must fully refresh classes, current teacher metadata, and sensitive datasets");
});

Deno.test("change cursor advancement schedules a delta even if table revision is unchanged", () => {
  logic.setPrevious({ ...syncBase });
  const changed = logic.changed({
    ...syncBase,
    __sync: {
      scope_revision: "1",
      change_cursors: { students: "0", attendance: "1", behaviors: "0" }
    }
  }, true);
  assert(changed.length === 1 && changed[0] === "attendance",
    "The row-change cursor must catch a table change even if the revision did not advance");
});

Deno.test("delta planning is limited to changed sensitive tables with matching scope and safe cursors", () => {
  logic.setPrevious({ ...syncBase });
  const plan = logic.deltaPlan("attendance", {
    ...syncBase,
    attendance: 2,
    __sync: {
      scope_revision: "1",
      change_cursors: { students: "0", attendance: "184467440737095", behaviors: "0" }
    }
  }, true);
  assert(plan?.afterId === "0" && plan?.throughId === "184467440737095",
    "A valid changed attendance table should produce its string cursor range");
  assert(logic.deltaPlan("teachers", { ...syncBase, teachers: 2 }, true) === null,
    "Non-sensitive tables must never enter delta mode");
  assert(logic.deltaPlan("attendance", {
    ...syncBase,
    attendance: 2,
    __sync: { scope_revision: "2", change_cursors: { students: "0", attendance: "1", behaviors: "0" } }
  }, true) === null, "A changed permission scope must disable delta mode");
  assert(logic.deltaPlan("attendance", {
    ...syncBase,
    attendance: 2,
    __sync: { scope_revision: "1", change_cursors: { students: "0", attendance: "0", behaviors: "0" } }
  }, true, true) === null, "localStorage fallback must continue using complete history reads");
});


Deno.test("scope invalidation also refreshes classes and current teacher metadata", () => {
  logic.setPrevious({ ...syncBase });
  const changed = logic.changed({
    ...syncBase,
    __sync: {
      scope_revision: "3",
      change_cursors: { students: "0", attendance: "0", behaviors: "0" }
    }
  }, true);
  assert(["classes", "students", "teachers", "attendance", "behaviors"].every(table => changed.includes(table)),
    "A scope revision must refresh all datasets used to derive the principal's current scope");
});

Deno.test("delta client validates and merges rows without replacing untouched local datasets", () => {
  const start = html.indexOf("async function fetchAppDataDelta(");
  const end = html.indexOf("async function loadSystemDataFromCloud()", start);
  assert(start >= 0 && end > start, "Client delta reader and merge helpers must exist before cloud loading");
  const source = html.slice(start, end);
  assert(source.includes("after_id: cursor") && source.includes("through_id: plan.throughId"),
    "Delta reader must use bounded server cursors");
  assert(source.includes("expected_scope_revision: plan.scopeRevision"),
    "Every delta page must validate the expected scope revision on the server");
  assert(source.includes("pageCount > 1000") && source.includes("limit: 500"),
    "Delta pagination must stay within explicit page and row limits");
  assert(source.includes("page.has_more") && source.includes("nextCursor !== plan.throughId"),
    "The final delta page must reach the exact manifest cursor");
  assert(source.includes("applyStudentRosterDelta") && source.includes("applyAttendanceBehaviorDelta"),
    "Delta application must merge roster entries and keyed records rather than replace entire tables");
  assert(source.includes("clearCompletedStudentDeleteIntentsFromDelta"),
    "Only server-confirmed student-removal intents may be acknowledged from a delta");
});

Deno.test("scope changes trigger full sensitive refresh and do not clear local delete intents on partial-scope snapshots", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  assert(load.includes('const scopeChanged = ["APP_SYNC_SCOPE_CHANGED", "APP_SYNC_CURSOR_INVALID"]'),
    "Scope/cursor invalidation must be distinguished from ordinary network failures");
  assert(load.includes("nextManifest = await fetchAppSyncManifest()"),
    "A new server scope manifest must be fetched before the full fallback");
  assert(load.includes("changedTables = [...new Set([") && load.includes("...APP_SYNC_DELTA_TABLES"),
    "The fallback must refresh every sensitive dataset from the current scope");
  assert(load.includes("if (studentsDelta)") && load.includes("else if (shouldLoad('students') && !scopeRevisionChanged)"),
    "Pending deletion intents must be acknowledged only when a full roster snapshot is scope-stable");
});


Deno.test("scope revocation failure hides stale sensitive in-memory data and blocks stale uploads", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  assert(load.includes("if (scopeRevisionChanged)"),
    "A failed full refresh after scope invalidation must be handled separately");
  const locked = load.slice(load.indexOf("if (scopeRevisionChanged)"), load.indexOf("const saved =", load.indexOf("if (scopeRevisionChanged)")));
  assert(locked.includes("db.classes = [];") && locked.includes("db.students = {};") &&
    locked.includes("db.attendance = {};") && locked.includes("db.behaviors = {};"),
    "Stale class, roster, attendance, and behavior data must be removed from the active in-memory view");
  assert(locked.includes("cloudWritesBlockedByManifestFailure = true") &&
    locked.includes("return false"),
    "The app must block uploads and stop before restoring an obsolete snapshot");
});


Deno.test("restored offline snapshots without a trusted scope manifest are treated as unknown scope", () => {
  logic.setPrevious({ ...syncBase });
  const changed = logic.changed({ ...syncBase, __sync: { ...syncBase.__sync, scope_revision: "2" } }, true);
  assert(["classes", "students", "teachers", "attendance", "behaviors"].every(table => changed.includes(table)),
    "A restored local snapshot must receive a full scope-dependent refresh before it is trusted");
});
