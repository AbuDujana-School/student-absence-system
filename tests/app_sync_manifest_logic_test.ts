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
    'scopeRevisionChanged: hasAppSyncScopeRevisionChanged, ' +
    'canAttemptDelta: canAttemptAppSyncDelta, deferDelta: deferAppSyncDeltaRetry, clearDeltaRetry: clearAppSyncDeltaRetry, ' +
    'normalizeDelta: normalizeAppSyncDeltaState, ' +
    'validDeltaCursor: isValidAppSyncDeltaCursor, ' +
    'principalKey: getAppSyncDeltaPrincipalKey, ' +
    'createDelta: createAppSyncDeltaState, ' +
    'applyRecordDelta: applyAppSyncRecordDeltaToState, ' +
    'changed: getChangedAppSyncTables, ' +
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

Deno.test("manifest normalization accepts the complete seven-table revision map", () => {
  const result = logic.normalize(baseline);
  assert(result !== null, "A valid manifest must normalize");
  assert(logic.tables.length === 7, "Exactly seven application tables must be tracked");
  assert(logic.tables.every((table: string) => result[table] === 1), "Every table revision must be retained");
});

Deno.test("manifest normalization retains only the supported delta capability marker", () => {
  const supported = logic.normalize({ ...baseline, __sync: { delta_version: 1, scope_revision: 1 } });
  const unknown = logic.normalize({ ...baseline, __sync: { delta_version: 2, extra: true } });
  assert(supported?.__sync?.delta_version === 1 && supported.__sync.scope_revision === 1, "Supported delta and scope markers must be retained");
  assert(unknown?.__sync === undefined, "Unknown protocol versions must remain on the legacy sync path");
});

Deno.test("a delta capability transition forces one authoritative baseline refresh", () => {
  logic.setPrevious({ ...baseline });
  const enabled = logic.changed({ ...baseline, __sync: { delta_version: 1 } }, true);
  assert(enabled.length === 5, "Enabling deltas must refresh the class, roster, teacher and record datasets once");
  assert(["classes", "students", "teachers", "attendance", "behaviors"].every(table => enabled.includes(table)),
    "All scope and delta record datasets must be re-baselined when capability changes");

  logic.setPrevious({ ...baseline, __sync: { delta_version: 1 } });
  const disabled = logic.changed({ ...baseline }, true);
  assert(disabled.length === 5, "Removing delta capability must re-baseline the same datasets");
});

Deno.test("delta cursor normalization binds a PostgreSQL snapshot and SHA-256 scope to a principal", () => {
  const state = logic.normalizeDelta({
    version: 1,
    cursor: "1000:1001:",
    scope_fingerprint: "a".repeat(64),
    principal_key: "teacher\u001fTeacher A\u001f",
  });
  assert(state?.version === 1, "Supported delta cursor version must be retained");
  assert(state?.scope_fingerprint === "a".repeat(64), "Scope fingerprint must be retained exactly");
  assert(state?.principal_key === "teacher\u001fTeacher A\u001f", "Principal binding must be retained");
  assert(logic.normalizeDelta({ ...state, scope_fingerprint: "bad" }) === null,
    "Malformed scope fingerprints must invalidate the cursor");
  assert(logic.normalizeDelta({ ...state, cursor: "not-a-snapshot" }) === null,
    "Malformed PostgreSQL snapshot strings must invalidate the cursor");
  assert(logic.normalizeDelta({ ...state, version: 2 }) === null,
    "Unknown cursor versions must invalidate the cursor");
});

Deno.test("PostgreSQL MVCC delta cursors retain exact text and reject ISO dates", () => {
  const valid = "9223372036854775807:9223372036854775808:9223372036854775806,9223372036854775807";
  assert(logic.validDeltaCursor("123:124:"), "An empty active-transaction list is a valid MVCC snapshot");
  assert(logic.validDeltaCursor(valid), "Large transaction IDs must remain exact strings");
  assert(!logic.validDeltaCursor("2026-12-26T08:00:00.000Z"), "An ISO timestamp is not a PostgreSQL snapshot cursor");
  assert(!logic.validDeltaCursor("1:2:1,,3"), "Malformed active transaction lists must be rejected");
  assert(!logic.validDeltaCursor("1:2:" + "3".repeat(65537)), "Unbounded cursors must be rejected");
  const state = logic.normalizeDelta({
    version: 1,
    cursor: "123:124:",
    scope_fingerprint: "c".repeat(64),
    principal_key: "teacher\\u001fTeacher A\\u001f",
  });
  assert(state?.cursor === "123:124:", "Validated MVCC cursor must persist verbatim");
  assert(logic.normalizeDelta({ ...state, cursor: "2026-12-26T08:00:00.000Z" }) === null,
    "Legacy ISO-style delta cursor must not be restored");
});

Deno.test("successful delta responses create a cursor bound to the active principal", () => {
  const payload = {
    reset_required: false,
    cursor: "1000:1001:",
    scope_fingerprint: "b".repeat(64),
  };
  const state = logic.createDelta(payload, { type: "teacher", name: "Teacher A" });
  assert(state?.version === 1, "Successful response must create a v1 delta cursor");
  assert(state?.cursor === payload.cursor, "Returned cursor must be preserved");
  assert(state?.scope_fingerprint === payload.scope_fingerprint, "Returned server scope must be preserved");
  assert(state?.principal_key === "teacher\u001fTeacher A\u001f", "Cursor must bind to the active account");
  assert(logic.createDelta({ ...payload, reset_required: true }, { type: "teacher", name: "Teacher A" }) === null,
    "Reset responses must never become persisted cursors");
});

Deno.test("IndexedDB persists data, manifest and delta cursor as one snapshot", () => {
  const persistStart = html.indexOf("async function persistOfflineState()");
  const persistEnd = html.indexOf("function restoreLocalStorageOfflineSnapshot()", persistStart);
  const restoreStart = html.indexOf("async function restoreOfflineState()");
  const restoreEnd = html.indexOf("function loadDirtySetsFromLocal()", restoreStart);
  assert(persistStart >= 0 && persistEnd > persistStart, "Offline snapshot persistence must exist");
  assert(restoreStart >= 0 && restoreEnd > restoreStart, "Offline snapshot restore must exist");
  const persist = html.slice(persistStart, persistEnd);
  const restore = html.slice(restoreStart, restoreEnd);
  assert(persist.includes("cloudSyncManifest: lastLoadedCloudManifest"), "Manifest must remain in the data snapshot");
  assert(persist.includes("cloudSyncDeltaState: lastLoadedCloudDeltaState"), "Delta cursor must share the same IndexedDB snapshot");
  assert(restore.includes("lastLoadedCloudDeltaState = normalizeAppSyncDeltaState(snapshot.cloudSyncDeltaState)"),
    "Only a validated delta cursor may be restored from IndexedDB");
});

Deno.test("localStorage fallback deliberately discards delta cursors", () => {
  const start = html.indexOf("function restoreLocalStorageOfflineSnapshot()");
  const end = html.indexOf("async function restoreOfflineState()", start);
  assert(start >= 0 && end > start, "localStorage offline fallback must exist");
  const restore = html.slice(start, end);
  assert(restore.includes("lastLoadedCloudDeltaState = null"),
    "The truncated localStorage fallback must never claim a trusted delta cursor");
  assert(restore.includes("localStorageFallbackSnapshot = true"),
    "The fallback state must continue to force complete attendance/behavior reads");
});

Deno.test("client delta reads are gated by the manifest marker and preserve the legacy fallback", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  assert(load.includes("nextManifest?.__sync?.delta_version === 1"),
    "The client must require an explicit server capability marker");
  assert(load.includes("deltaAdvertised && !localStorageFallbackSnapshot") && load.includes("canAttemptAppSyncDelta(snapshotOwnerToken)"),
    "Truncated localStorage and cooling-down Edge sessions must remain on the full path");
  assert(load.includes("!(canApplyRecordDelta && APP_SYNC_DELTA_TABLES.includes(table))"),
    "Only a validated delta response may suppress full attendance/behavior reads");
  assert(load.includes("if (deltaError?.status === 401 || deltaError?.status === 403) throw deltaError"),
    "Authentication and authorization failures must never fall through to public full-table reads");
  assert(load.includes("deferAppSyncDeltaRetry(deltaError, snapshotOwnerToken)"),
    "An unavailable delta endpoint must defer repeated attempts for the same authenticated login");
});

Deno.test("record deltas are applied before dirty local edits are merged", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  const apply = load.indexOf("for (const payload of deltaPayloads) applyAppSyncRecordDelta(payload)");
  const merge = load.indexOf("mergeDirtyLocalState(pendingLocalState)");
  const recapture = load.indexOf("pendingLocalState = captureDirtyLocalState()");
  assert(apply >= 0 && merge > apply, "Server deltas must be applied before re-merging local dirty edits");
  assert(recapture >= 0 && apply > recapture, "Dirty state must be recaptured after network awaits and before delta application");
});

Deno.test("delta principal binding changes across account roles or names", () => {
  assert(logic.principalKey({ type: "teacher", name: "Teacher A" }) !==
    logic.principalKey({ type: "teacher", name: "Teacher B" }),
    "A different teacher must not reuse the previous teacher cursor");
  assert(logic.principalKey({ type: "admin", adminScope: "general", name: "مدير النظام العام" }) !==
    logic.principalKey({ type: "admin", adminScope: "additional", name: "مدير النظام العام" }),
    "General and additional admin scopes must not share a cursor");
});

Deno.test("record deltas remove old and new keys before applying only current returned rows", () => {
  const current = {
    attendance: {
      "att-old": { className: "5/1", records: { old: true } },
      "att-stable": { className: "5/1", records: { stable: true } },
    },
    behaviors: {
      "beh-delete": { className: "6/1", records: { remove: true } },
      "beh-stable": { className: "6/1", records: { keep: true } },
    },
  };
  const payload = {
    reset_required: false,
    changes: [
      { table_name: "attendance", operation: "UPDATE", old_record_key: "att-old", new_record_key: "att-new" },
      { table_name: "behaviors", operation: "DELETE", old_record_key: "beh-delete", new_record_key: null },
      { table_name: "students", operation: "UPDATE", old_student_name: "ignored" },
    ],
    rows: {
      attendance: [{
        record_key: "att-new",
        class_name: "5/2",
        date_str: "2026-12-26",
        period: 2,
        teacher_name: "Teacher A",
        records: { updated: true },
        updated_at: "2026-12-26T08:00:00.000Z",
      }],
      behaviors: [],
    },
  };
  const result = logic.applyRecordDelta(current, payload);
  assert(!result.attendance["att-old"], "Old attendance key must be removed");
  assert(!!result.attendance["att-new"], "Current attendance key must be added");
  assert(result.attendance["att-new"]?.className === "5/2", "Current row data must replace the old record");
  assert(result.attendance["att-stable"]?.records?.stable === true, "Unchanged attendance rows must remain");
  assert(!result.behaviors["beh-delete"], "Deleted behavior key must be removed");
  assert(result.behaviors["beh-stable"]?.records?.keep === true, "Unchanged behavior rows must remain");
});

Deno.test("record delta refuses reset responses rather than applying partial rows", () => {
  let rejected = false;
  try {
    logic.applyRecordDelta({ attendance: {}, behaviors: {} }, {
      reset_required: true,
      changes: [],
      rows: { attendance: [], behaviors: [] },
    });
  } catch {
    rejected = true;
  }
  assert(rejected, "A reset response must never be interpreted as a partial delta");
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
  logic.setPrevious({ ...baseline });
  const changed = logic.changed({ ...baseline }, true);
  assert(changed.length === 0, "No revision changes must produce an empty download list");
});

Deno.test("a single attendance revision downloads only attendance", () => {
  logic.setPrevious({ ...baseline });
  const changed = logic.changed({ ...baseline, attendance: 2 }, true);
  assert(changed.length === 1 && changed[0] === "attendance", "Attendance-only change must not download unrelated tables");
});

Deno.test("a class revision also refreshes the coupled student roster", () => {
  logic.setPrevious({ ...baseline });
  const changed = logic.changed({ ...baseline, classes: 2 }, true);
  assert(changed.length === 2, "Class changes must refresh two coupled datasets");
  assert(changed.includes("classes") && changed.includes("students"), "Class changes must refresh both classes and students");
});

Deno.test("multiple changed revisions download only the changed datasets", () => {
  logic.setPrevious({ ...baseline });
  const changed = logic.changed({ ...baseline, teachers: 3, behaviors: 2, duty_reports: 4 }, true);
  assert(changed.length === 3, "Only three changed datasets must be downloaded");
  assert(["teachers", "behaviors", "duty_reports"].every(table => changed.includes(table)), "All and only changed datasets must be selected");
});

Deno.test("a missing cached manifest safely forces a full refresh", () => {
  logic.setPrevious(null);
  const changed = logic.changed({ ...baseline, attendance: 8 }, true);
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
  assert(load.includes("changedTables = nextManifest") && load.includes("getChangedAppSyncTables(nextManifest, offlineSnapshotAvailable)"), "A valid manifest must select changed tables");
  assert(load.includes(": [...APP_SYNC_TABLES]"), "A missing manifest RPC or first load must retain the compatibility full-sync fallback");
  assert(load.includes("manifestCode === 'PGRST202'") && load.includes("manifestCode === '42883'"), "Only a known missing RPC may trigger legacy full sync after a manifest error");
  assert(load.includes("offlineSnapshotAvailable && lastLoadedCloudManifest && !manifestRpcMissing"), "A transient manifest failure with a trusted snapshot must avoid all full-table downloads");
  assert(load.includes("تعذر التحقق من تحديثات الخادم؛ التعديلات محفوظة محلياً ولن تُرفع حتى نجاح التحقق. سيُعاد المحاولة."), "A retained snapshot must be marked locally available while retrying the manifest");
  const manifestErrorGuard = load.indexOf("if (offlineSnapshotAvailable && lastLoadedCloudManifest && !manifestRpcMissing)");
  const tableFetchSetup = load.indexOf("const shouldLoad =");
  assert(manifestErrorGuard >= 0 && manifestErrorGuard < tableFetchSetup, "Transient manifest failures must return before full-table request setup");
  const noChangeStart = load.indexOf("if (nextManifest && changedTables.length === 0 && !scopeRevisionChanged)");
  const noChangeEnd = load.indexOf("const shouldLoad =", noChangeStart);
  assert(noChangeStart >= 0 && noChangeEnd > noChangeStart, "No-change branch must return before table fetch setup");
  assert(!load.slice(noChangeStart, noChangeEnd).includes("fetchAllPaginated("), "No-change refresh must not download any school table");
  for (const table of logic.tables) {
    assert(load.includes(`shouldLoad('${table}') ? await fetchAllPaginated('${table}'`), `${table} download must be guarded by its revision and awaited sequentially`);
  }
});

Deno.test("local edits made during cloud requests are recaptured before replacing datasets", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  const initialCapture = load.indexOf("let pendingLocalState = captureDirtyLocalState()");
  const postFetchAwait = load.indexOf("await clearCompletedStudentDeleteIntentsFromCloud(studentsData, ownsCloudLoad)");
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
  logic.setPrevious({ ...baseline });
  logic.setLocalStorageFallback(true);
  const changed = logic.changed({ ...baseline }, true);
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
  logic.setPrevious({ ...baseline });
  logic.setLocalStorageFallback(false);
  logic.setAdminRecordsCenterOpen(true);
  const changed = logic.changed({ ...baseline }, true);
  logic.setAdminRecordsCenterOpen(false);
  assert(changed.length === 0, "An open records center must not force downloads when the manifest is unchanged");
});

Deno.test("admin records center follows source revisions without downloading unrelated datasets", () => {
  logic.setPrevious({ ...baseline });
  logic.setLocalStorageFallback(false);
  logic.setAdminRecordsCenterOpen(true);
  const changed = logic.changed({ ...baseline, attendance: 2 }, true);
  logic.setAdminRecordsCenterOpen(false);
  assert(changed.length === 1 && changed[0] === "attendance",
    "Only the source table with a changed revision must be re-read while the records center is open");
});


Deno.test("empty schoolwide local roster forces a student refresh even when revisions are unchanged", () => {
  logic.setPrevious({ ...baseline });
  logic.setLocalStorageFallback(false);
  logic.setAdminRecordsCenterOpen(false);
  logic.setActiveUser({ type: "admin", adminScope: "general", name: "مدير النظام العام" });
  logic.setRoster({});
  const changed = logic.changed({ ...baseline }, true);
  assert(changed.length === 1 && changed[0] === "students",
    "A general administrator with an empty local roster must re-fetch students despite unchanged revisions");
});

Deno.test("schoolwide teacher with an empty local roster also triggers safe roster recovery", () => {
  logic.setPrevious({ ...baseline });
  logic.setActiveUser({ type: "teacher", name: "Teacher A" });
  logic.setRoster({ "5/1": [], "6/1": [] });
  const changed = logic.changed({ ...baseline }, true);
  assert(changed.length === 1 && changed[0] === "students",
    "A teacher with no locally cached student names must re-fetch the roster");
});

Deno.test("a partially populated local roster triggers a student refresh even when another class has names", () => {
  logic.setPrevious({ ...baseline });
  logic.setLocalStorageFallback(false);
  logic.setAdminRecordsCenterOpen(false);
  logic.setActiveUser({ type: "admin", adminScope: "general", name: "مدير النظام العام" });
  logic.setClasses(["5/1", "6/1", "7/1"]);
  logic.setRoster({ "5/1": ["Student A"], "6/1": [], "7/1": ["Student C"] });
  const changed = logic.changed({ ...baseline }, true);
  assert(changed.length === 1 && changed[0] === "students",
    "A missing/empty class roster must trigger a full students refresh even when another class has names");
});

Deno.test("a local roster missing a class key triggers a student refresh", () => {
  logic.setPrevious({ ...baseline });
  logic.setLocalStorageFallback(false);
  logic.setAdminRecordsCenterOpen(false);
  logic.setActiveUser({ type: "teacher", name: "Teacher A" });
  logic.setClasses(["5/1", "6/1"]);
  logic.setRoster({ "5/1": ["Student A"] });
  const changed = logic.changed({ ...baseline }, true);
  assert(changed.length === 1 && changed[0] === "students",
    "A cached roster missing a current class key must be refreshed");
});

Deno.test("a healthy schoolwide local roster does not trigger unnecessary student downloads", () => {
  logic.setPrevious({ ...baseline });
  logic.setActiveUser({ type: "admin", adminScope: "general", name: "مدير النظام العام" });
  logic.setRoster({ "5/1": ["Student A"], "6/1": ["Student B"] });
  const changed = logic.changed({ ...baseline }, true);
  assert(changed.length === 0, "A healthy local roster with unchanged revisions must remain a no-op");
});

Deno.test("scope revision is required and preserved with the delta capability", () => {
  const manifest = { ...baseline, __sync: { delta_version: 1, scope_revision: 42 } };
  const normalized = logic.normalize(manifest);
  assert(normalized?.__sync?.delta_version === 1 && normalized.__sync.scope_revision === 42,
    "The normalized manifest must preserve the scope revision as safe metadata");
  const missingScope = logic.normalize({ ...baseline, __sync: { delta_version: 1 } });
  assert(missingScope?.__sync?.delta_version === 0 && missingScope.__sync.scope_marker_missing === true,
    "A backend without the scope marker must remain on legacy full sync");
});

Deno.test("a partially migrated delta capability forces a full scope baseline instead of blocking cloud sync", () => {
  const prior = { ...baseline, __sync: { delta_version: 1, scope_revision: 41 } };
  logic.setPrevious(prior);
  const incomplete = logic.normalize({ ...baseline, __sync: { delta_version: 1 } });
  assert(incomplete?.__sync?.scope_marker_missing === true, "The incomplete capability marker must be recognized");
  const changed = logic.changed(incomplete, true);
  assert(["classes", "students", "teachers", "attendance", "behaviors"].every(table => changed.includes(table)),
    "Partial backend rollout must fall back to a complete authenticated scope baseline");
});

Deno.test("scope-only source changes request a delta check without implying school-table downloads", () => {
  logic.setPrevious({ ...baseline, __sync: { delta_version: 1 } });
  assert(logic.scopeRevisionChanged({ ...baseline, __sync: { delta_version: 1, scope_revision: 42 } }),
    "A legacy offline manifest without a scope revision must trigger one server-side scope revalidation");
  logic.setPrevious({ ...baseline, __sync: { delta_version: 1, scope_revision: 41 } });
  logic.setRoster({ "5/1": ["Student A"], "6/1": ["Student B"] });
  const unchangedScope = { ...baseline, __sync: { delta_version: 1, scope_revision: 41 } };
  const changedScope = { ...baseline, __sync: { delta_version: 1, scope_revision: 42 } };
  assert(!logic.scopeRevisionChanged(unchangedScope), "An unchanged scope revision must not cause extra requests");
  assert(logic.scopeRevisionChanged(changedScope), "A scope metadata revision must trigger server scope revalidation");
  const next = logic.changed(changedScope, true);
  assert(next.length === 0, "Scope-only updates must not mark any of the seven data tables as changed");
});

Deno.test("a scope-only revision runs the delta check rather than taking the no-change early return", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  assert(load.includes("changedTables.some(table => APP_SYNC_DELTA_SCOPE_TABLES.includes(table)) ||\n      scopeRevisionChanged"),
    "A changed scope source must trigger authenticated delta scope verification");
  assert(load.includes("changedTables.length === 0 && !scopeRevisionChanged"),
    "The no-change return may only run after confirming the scope revision is unchanged");
  assert(html.includes("{ delta_version: 0, scope_marker_missing: true }"),
    "An incomplete scope manifest must disable delta and keep the legacy full-sync path");
  assert(html.includes("nextManifest?.__sync?.scope_marker_missing === true"),
    "An incomplete scope marker must force the scope-backed datasets to refresh");
});

Deno.test("delta client checks every scope-driving revision, not just attendance and behavior", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  assert(html.includes("const APP_SYNC_DELTA_SCOPE_TABLES = ['classes','students','teachers','attendance','behaviors']"),
    "Class, student, teacher, attendance and behavior revisions must be considered for scope freshness");
  assert(load.includes("changedTables.some(table => APP_SYNC_DELTA_SCOPE_TABLES.includes(table))"),
    "Any scope-driving revision must trigger a server delta/scope validation");
});

Deno.test("delta bootstrap takes its cursor boundary before a fresh manifest and baseline reads", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  const bootstrap = load.indexOf("if (deltaNeedsBootstrap)");
  const cursor = load.indexOf("const baseline = await fetchAppSyncDelta(null)", bootstrap);
  const manifest = load.indexOf("nextManifest = await fetchAppSyncManifest()", cursor);
  const baselineReads = load.indexOf("fetchAllPaginated('classes'", manifest);
  assert(bootstrap >= 0 && cursor > bootstrap, "First use must establish an authenticated server snapshot boundary");
  assert(manifest > cursor, "A new revision manifest must be read after that boundary");
  assert(baselineReads > manifest, "The full baseline must be loaded only after the second manifest");
  assert(load.includes("nextManifest?.__sync?.delta_version !== 1"),
    "A capability disappearing during bootstrap must cancel delta mode and keep the legacy fallback");
});

Deno.test("delta cursor reset refreshes all scope tables and never applies partial feed rows", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  const reset = load.indexOf("if (deltaResponse.reset_required)");
  const resetEnd = load.indexOf("} else {", reset);
  const resetBlock = load.slice(reset, resetEnd);
  assert(resetBlock.includes("APP_SYNC_DELTA_SCOPE_TABLES"),
    "A reset must reconcile classes, students, teachers and both record tables");
  assert(resetBlock.includes("deltaResponse = null"),
    "A reset response must not be treated as an applicable partial delta");
  assert(!resetBlock.includes("deltaPayloadToApply = deltaResponse"),
    "No reset payload may be applied as a delta");
});

Deno.test("student changes during delta catch-up force a full roster read before cursor commit", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  const event = load.indexOf("catchup.changes.some(change => change?.table_name === 'students')");
  const roster = load.indexOf("fetchAllPaginated('students', 'class_name, student_name')", event);
  const continueLoop = load.indexOf("continue;", roster);
  const cursorCommit = load.indexOf("deltaStateToPersist = nextDeltaState", continueLoop);
  assert(event >= 0 && roster > event && continueLoop > roster,
    "A student identity/class change must trigger an authoritative roster read and another feed pass");
  assert(cursorCommit > continueLoop,
    "The new cursor must not be committed until a stable post-roster catch-up response arrives");
  assert(load.includes("for (let attempt = 0; attempt < 4; attempt++)"),
    "Catch-up must be bounded rather than loop forever during ongoing writes");
});

Deno.test("delta overflow reconciliation reloads student, attendance and behavior tables before retry", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  const loop = load.indexOf("for (let attempt = 0; attempt < 4; attempt++)");
  const reset = load.indexOf("if (catchup.reset_required)", loop);
  const fetchStudents = load.indexOf("fetchAllPaginated('students'", reset);
  const fetchAttendance = load.indexOf("fetchAllPaginated('attendance'", fetchStudents);
  const fetchBehaviors = load.indexOf("fetchAllPaginated('behaviors'", fetchAttendance);
  const continueLoop = load.indexOf("continue;", fetchBehaviors);
  assert(loop >= 0 && reset > loop && fetchStudents > reset &&
    fetchAttendance > fetchStudents && fetchBehaviors > fetchAttendance && continueLoop > fetchBehaviors,
    "A feed overflow must advance the boundary, reload every feed-backed table, and then retry");
});

Deno.test("delta payload batches are applied in order after cloud baseline mapping", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  const apply = load.indexOf("const deltaPayloads = Array.isArray(deltaPayloadToApply)");
  const map = load.indexOf("if (shouldLoad('attendance'))");
  const merge = load.indexOf("mergeDirtyLocalState(pendingLocalState)");
  assert(map >= 0 && apply > map && merge > apply,
    "Cloud baseline rows must be mapped first, then ordered deltas applied, then dirty local edits merged");
  assert(load.includes("for (const payload of deltaPayloads) applyAppSyncRecordDelta(payload)"),
    "Every catch-up page must be applied in order to preserve deletes and key transfers");
});

Deno.test("legacy fallback fetches every scope table and defers repeated delta attempts for the same login", () => {
  const start = html.indexOf("async function loadSystemDataFromCloud()");
  const end = html.indexOf("async function saveSystemDataToCloud(", start);
  const load = html.slice(start, end);
  const fallback = load.indexOf("deferAppSyncDeltaRetry(deltaError, snapshotOwnerToken)");
  const forceAll = load.indexOf("for (const table of APP_SYNC_DELTA_SCOPE_TABLES)", fallback);
  assert(fallback >= 0 && forceAll > fallback,
    "A failed delta route must defer repeated requests and force the authenticated complete baseline");
  assert(load.includes("if (deltaError?.status === 401 || deltaError?.status === 403) throw deltaError"),
    "Authentication or authorization failures must never fall through to a broader reader");
});

Deno.test("sequential delta batches preserve earlier changed keys while applying later updates", () => {
  const first = {
    reset_required: false,
    changes: [{ table_name: "attendance", operation: "UPDATE", old_record_key: "att-1", new_record_key: "att-2" }],
    rows: {
      attendance: [{ record_key: "att-2", class_name: "5/1", date_str: "2026-12-26", period: 1, teacher_name: "Teacher A", records: { first: true }, updated_at: "2026-12-26T08:00:00.000Z" }],
      behaviors: [],
    },
  };
  const second = {
    reset_required: false,
    changes: [
      { table_name: "attendance", operation: "UPDATE", old_record_key: "att-2", new_record_key: "att-2" },
      { table_name: "behaviors", operation: "INSERT", old_record_key: null, new_record_key: "beh-1" },
    ],
    rows: {
      attendance: [{ record_key: "att-2", class_name: "5/1", date_str: "2026-12-26", period: 1, teacher_name: "Teacher A", records: { second: true }, updated_at: "2026-12-26T08:01:00.000Z" }],
      behaviors: [{ record_key: "beh-1", class_name: "5/1", date_str: "2026-12-26", period: 2, teacher_name: "Teacher A", records: { positive: true }, updated_at: "2026-12-26T08:01:00.000Z" }],
    },
  };
  const initial = { attendance: { "att-1": { className: "5/1", records: { stale: true } } }, behaviors: {} };
  const once = logic.applyRecordDelta(initial, first);
  const twice = logic.applyRecordDelta(once, second);
  assert(!twice.attendance["att-1"], "The original key must remain removed after multiple catch-up batches");
  assert(twice.attendance["att-2"]?.records?.second === true, "The latest row version must win");
  assert(twice.behaviors["beh-1"]?.records?.positive === true, "Later batches must apply newly inserted behavior records");
});



Deno.test("two independently cached devices converge after offline historical-record changes while preserving pending edits", () => {
  const admin = { type: "admin", name: "Synthetic Admin", adminScope: "general" };
  const scope = "a".repeat(64);
  const cursor0 = "9007199254740993:9007199254740995:9007199254740993";
  const cursor1 = "9007199254740993:9007199254740996:9007199254740993";
  const cursor2 = "9007199254740996:9007199254740996:";
  const initial = { attendance: { old: { className: "Archived", records: { stale: true } } }, behaviors: {} };
  const originalState = logic.createDelta({ reset_required: false, cursor: cursor0, scope_fingerprint: scope }, admin);
  const deviceA: { data: { attendance: Record<string, any>; behaviors: Record<string, any> }; cursor: any } =
    structuredClone({ data: initial, cursor: originalState });
  let deviceB = structuredClone(deviceA);
  const first = {
    reset_required: false, cursor: cursor1, scope_fingerprint: scope,
    changes: [{ table_name: "attendance", operation: "UPDATE", old_record_key: "old", new_record_key: "moved" }],
    rows: { attendance: [{ record_key: "moved", class_name: "Archived", records: { remote: true } }], behaviors: [] },
  };
  // Device A receives a later transaction while the first transaction remains active.
  deviceA.data = logic.applyRecordDelta(deviceA.data, first);
  deviceA.cursor = logic.createDelta(first, admin);
  assert(deviceA.cursor?.cursor === cursor1, "A must retain the exact active-transaction list");
  // B is disconnected, with an independently pending local edit.
  const pending = { db: { attendance: { local: { className: "Archived", records: { pending: true } } } }, dirty: { attendance: ["local"] } };
  assert(deviceB.cursor?.cursor === cursor0 && !!deviceB.data.attendance.old, "Offline B must retain its own prior snapshot");
  const late = {
    reset_required: false, cursor: cursor2, scope_fingerprint: scope,
    changes: [
      { table_name: "attendance", operation: "DELETE", old_record_key: "moved", new_record_key: null },
      { table_name: "behaviors", operation: "INSERT", old_record_key: null, new_record_key: "historic" },
    ],
    rows: { attendance: [], behaviors: [{ record_key: "historic", class_name: "Archived", records: { late: true } }] },
  };
  deviceA.data = logic.applyRecordDelta(deviceA.data, late);
  deviceA.cursor = logic.createDelta(late, admin);
  // B reconnects and applies the same two server batches from its saved cursor.
  deviceB.data = logic.applyRecordDelta(logic.applyRecordDelta(deviceB.data, first), late);
  deviceB.cursor = logic.createDelta(late, admin);
  assert(JSON.stringify(deviceB) === JSON.stringify(deviceA), "Independent devices must converge before local dirty-state overlay");
  const begin = html.indexOf("function cloneOfflineValue(");
  const end = html.indexOf("function applyPendingLocalDeletions()", begin);
  assert(begin >= 0 && end > begin, "Actual dirty-state merge implementation must be available");
  const mergePending = new Function("db", "snapshot", html.slice(begin, end) + "\nmergeDirtyLocalState(snapshot); return db;");
  deviceB.data = mergePending(deviceB.data, pending);
  assert(deviceB.data.attendance.local?.records?.pending === true, "B must preserve the pending offline edit");
  assert(!deviceB.data.attendance.old && !deviceB.data.attendance.moved, "Historical tombstones must survive reconnection");
  assert(deviceB.data.behaviors.historic?.records?.late === true, "Late committed change must be retained");
  assert(deviceB.cursor?.cursor === cursor2, "B must preserve the exact final MVCC cursor");
  assert(JSON.stringify(logic.applyRecordDelta(deviceB.data, late)) === JSON.stringify(deviceB.data), "Repeated delivery must not duplicate or remove unrelated offline records");
});

Deno.test("transient delta failure retries after five minutes without suppressing a different login", () => {
  const local = loadManifestLogic();
  const t = 1000000;
  assert(local.canAttemptDelta("login-a", t), "first request is allowed");
  local.deferDelta({status:503}, "login-a", t);
  assert(!local.canAttemptDelta("login-a", t+299999), "no repeated failed route during cooldown");
  assert(local.canAttemptDelta("login-a", t+300000), "temporary failure recovers automatically");
  assert(local.canAttemptDelta("login-b", t+1), "new session is independent");
  local.clearDeltaRetry("login-b");
  assert(!local.canAttemptDelta("login-a", t+1), "another session cannot clear this session's retry gate");
  local.clearDeltaRetry("login-a");
  assert(local.canAttemptDelta("login-a", t+1), "successful recovery clears retry gate");
});
Deno.test("old Edge routes receive a bounded thirty minute retry window", () => {
  const local = loadManifestLogic();
  const t = 1000000;
  local.deferDelta({status:400,message:"Unknown action"}, "login-a", t);
  assert(!local.canAttemptDelta("login-a", t+1799999), "old route does not get hammered");
  assert(local.canAttemptDelta("login-a", t+1800000), "deployed route can recover without a page reload");
});
Deno.test("scope revision reconciliation is independent of delta cooldown", () => {
  const start = html.indexOf("const deltaAdvertised =");
  const end = html.indexOf("const currentDeltaPrincipalKey", start);
  const source = html.slice(start,end);
  const run = new Function("nextManifest", "offlineSnapshotAvailable", "changedTables",
    "hasAppSyncScopeRevisionChanged", "canAttemptAppSyncDelta",
    "let localStorageFallbackSnapshot=false; const snapshotOwnerToken='synthetic'; let lastLoadedCloudDeltaState={cursor:'old'}; const APP_SYNC_DELTA_SCOPE_TABLES=['classes','students','teachers','attendance','behaviors'];\n" +
    source + "\nreturn {changedTables,lastLoadedCloudDeltaState,scopeRevisionChanged,deltaSupported};");
  const manifest={__sync:{delta_version:1,scope_revision:2}};
  const result=run(manifest,true,["school_settings"],()=>true,()=>false);
  assert(result.scopeRevisionChanged && !result.deltaSupported, "cooldown cannot hide a scope revision");
  assert(result.changedTables.length===6 && result.changedTables.includes("attendance"), "all scoped tables must reconcile");
  assert(result.lastLoadedCloudDeltaState===null, "old scope cursor must not survive the fallback");
  const noChange=run(manifest,true,[],()=>false,()=>false);
  assert(noChange.changedTables.length===0 && noChange.lastLoadedCloudDeltaState.cursor==="old", "ordinary no-change checks stay lightweight");
});

Deno.test("the name-keyed roster opts out of unused delta rows while retaining authoritative refresh", () => {
  const start = html.indexOf("async function fetchAppSyncDelta(");
  const end = html.indexOf("function applyAppSyncRecordDeltaToState", start);
  assert(start >= 0 && end > start, "Delta request must exist");
  assert(html.slice(start, end).includes("roster_metadata_only: true"), "Client requests metadata-only roster changes");
  assert(html.includes("catchup.changes.some(change => change?.table_name === 'students')"), "Roster catch-up remains authoritative");
  assert(html.includes("await clearCompletedStudentDeleteIntentsFromCloud(studentsData, ownsCloudLoad)"), "Pending delete reconciliation remains unchanged");
});
