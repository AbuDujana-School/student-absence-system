import { authorizeAppDataOperation } from "./app_data_gateway_policy.ts";

const html = await Deno.readTextFile(new URL("../../../index.html", import.meta.url));

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

Deno.test("server-managed teacher permissions override stale local values", () => {
  const match = html.match(/function saMergeServerManagedTeacherPermissions\(localPermissions,serverPermissions\)\{[\s\S]*?\n\}/);
  if (!match) throw new Error("Permission merge helper must exist in index.html");
  const merge = new Function(`${match[0]}; return saMergeServerManagedTeacherPermissions;`)() as
    (local: Record<string, unknown>, server: Record<string, unknown>) => Record<string, unknown>;

  const merged = merge(
    { attendance: true, studentAffairs: false, can_view_competition: false, competition_participant: false, competition_team_name: "stale", competition_team_classes: ["old"], duty: true },
    { studentAffairs: true, can_view_competition: true, competition_participant: true, competition_team_name: "فريق النخبة", competition_team_classes: ["1/9", "2/9"] }
  );
  assert(merged.studentAffairs === true, "Server Student Affairs access must win");
  assert(merged.can_view_competition === true, "Server competition permission must win");
  assert(merged.competition_participant === true && merged.competition_team_name === "فريق النخبة", "Server competition team membership must win");
  assert(JSON.stringify(merged.competition_team_classes) === JSON.stringify(["1/9", "2/9"]), "Server team classes must win");
  assert(merged.attendance === true && merged.duty === true, "Unrelated local permissions must remain unchanged");

  const absent = merge(
    { studentAffairs: true, can_view_competition: true, competition_participant: true, competition_team_name: "old", competition_team_classes: ["1/9"], attendance: true },
    {}
  );
  assert(!("studentAffairs" in absent) && !("can_view_competition" in absent) && !("competition_participant" in absent) && !("competition_team_name" in absent) && !("competition_team_classes" in absent), "Missing server-managed keys must not be resurrected from stale local state");
  assert(absent.attendance === true, "Unrelated permissions must remain unchanged");
});

Deno.test("Student Affairs save does not enqueue a stale full teacher overwrite", () => {
  const saveStart = html.indexOf("async function saSavePermissions()");
  const saveEnd = html.indexOf("async function saLoadReport()", saveStart);
  assert(saveStart >= 0 && saveEnd > saveStart, "Could not locate saSavePermissions");
  const save = html.slice(saveStart, saveEnd);
  assert(save.includes("saMergeServerManagedTeacherPermissions"), "Save must update local managed flags from the successful request");
  assert(!save.includes("dirtySets.teachers.add(name)"), "Student Affairs save must not enqueue a stale full teacher upsert");
});

Deno.test("teacher directory sync uses authenticated beneficiary actions and preserves server-managed fields", () => {
  const helperStart = html.indexOf("async function secureTeacherDirectoryUpsert(");
  const helperEnd = html.indexOf("async function secureAdminPinSync(", helperStart);
  assert(helperStart >= 0 && helperEnd > helperStart, "Could not locate secure teacher directory writer");
  const helper = html.slice(helperStart, helperEnd);
  assert(helper.includes('fetchAllPaginated("teachers", "name,role,permissions")'),
    "The complete directory must be read through the authenticated app-data gateway");
  assert(helper.includes("canReadTeacherDirectory(activeUser)"),
    "Schoolwide account writes require an explicit server-authorized teacher directory read");
  assert(helper.includes("saMergeServerManagedTeacherPermissions"),
    "Student Affairs-owned permission fields must be retained from canonical server state");
  assert(helper.includes('action: current ? "admin_update_beneficiary" : "admin_create_beneficiary"'),
    "Existing and new accounts must use the guarded beneficiary Edge handlers");
  assert(helper.includes("appAuthRequest(operation, token)"),
    "Every beneficiary mutation must be sent with the active app session");
  assert(helper.includes("...(!current && hasHash ? { pin_hash: row.pin_hash, pin_salt: row.pin_salt } : {})"),
    "Offline permission sync must never overwrite an existing account PIN with stale local credentials");
  assert(!helper.includes(".from('teachers')") && !helper.includes("sb.from("),
    "The account writer must not use public PostgREST for teacher credentials");
  assert(helper.includes("لا يمكن للمعلم تعديل دليل المستفيدين"),
    "A teacher without directory management must be denied account writes");
  const syncStart = html.indexOf("const teacherKeys = [...(syncDirty.teachers || [])]");
  const syncEnd = html.indexOf("clearSyncedDirtyKeys('teachers', teacherKeys, syncSnapshotDb)", syncStart);
  assert(syncStart >= 0 && syncEnd > syncStart, "Could not locate dirty teacher synchronization");
  assert(html.slice(syncStart, syncEnd).includes("await robustUpsert('teachers', rows, 'name', 100)"),
    "Dirty teacher rows must flow into the guarded account writer");
});

const edgeIndex = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("verified app principals reuse Student Affairs permissions without a duplicate teachers lookup", () => {
  const accessStart = edgeIndex.indexOf("async function hasStudentAffairsAccess");
  const accessEnd = edgeIndex.indexOf("async function getSession", accessStart);
  assert(accessStart >= 0 && accessEnd > accessStart, "Could not locate Student Affairs access helper");
  const access = edgeIndex.slice(accessStart, accessEnd);
  const principalCheck = access.indexOf('if (p.permissions && typeof p.permissions === "object")');
  const teacherLookup = access.indexOf('db.from("teachers")');
  assert(principalCheck >= 0 && teacherLookup > principalCheck, "Verified principal permissions must be checked before the legacy teachers lookup");
  assert(access.includes("p.permissions.studentAffairs === true"), "Verified additional-admin permissions must use the explicit Student Affairs grant");
  assert(!access.includes("p.permissions.admin === true"), "The admin marker must not grant Student Affairs access");

  const permissionsStart = edgeIndex.indexOf("async function permissionsFor");
  const legacyStart = edgeIndex.indexOf("const legacy = Array.isArray(data?.allowed_classes)", permissionsStart);
  assert(permissionsStart >= 0 && legacyStart > permissionsStart, "Could not locate permissionsFor lookup");
  const permissions = edgeIndex.slice(permissionsStart, legacyStart);
  assert(permissions.includes("const principalPermissions = p.permissions"), "permissionsFor must recognize permissions from a verified app principal");
  assert(permissions.includes("Promise.resolve({ data: { name: p.name"), "Verified principals must avoid a second teachers request");
  assert(permissions.includes('db.from("teachers").select("name,role,permissions")'), "Legacy Student Affairs sessions must retain the database fallback");
});

Deno.test("competition term calendar and visibility settings use one database request", () => {
  const start = edgeIndex.indexOf("async function readCompetitionTermSettings()");
  const end = edgeIndex.indexOf("async function buildTermCompetitionSnapshot", start);
  assert(start >= 0 && end > start, "Could not locate competition term settings reader");
  const reader = edgeIndex.slice(start, end);
  const tableReads = reader.match(/db\.from\("school_settings"\)/g) || [];
  assert(tableReads.length === 1, "Competition settings must use one school_settings request");
  assert(reader.includes('.select("key,value")'), "The combined request must retrieve only key and value");
  assert(reader.includes('.in("key", ["competition_term_calendar", "competition_visibility_mode"])'), "The combined request must fetch both required settings");
  assert(reader.includes('settings.get("competition_term_calendar")'), "Calendar data must retain its original setting key");
  assert(reader.includes('settings.get("competition_visibility_mode")'), "Visibility data must retain its original setting key");
  assert(reader.includes("visibility?.showBothTerms === true"), "The visibility behavior must remain unchanged");
});

Deno.test("report permissions are independent and legacy broad access maps only to comprehensive absence", () => {
  const helperStart = html.indexOf("const REPORT_PERMISSION_KEYS");
  const helperEnd = html.indexOf("function switchAdminTab", helperStart);
  assert(helperStart >= 0 && helperEnd > helperStart, "Could not locate report permission helpers");
  const helperSource = html.slice(helperStart, helperEnd);
  const create = new Function("activeUser", "isAdminAuthorized", "isGeneralAdminUser", "isAdminRecordsCenterScopedAccess", "isAdditionalAdminUser", "canBypassDashboard", `${helperSource}; return { canAccessReport, canAccessAnyReport };`) as
    (user: Record<string, unknown>, isAdminAuthorized: () => boolean, isGeneralAdminUser: (user: Record<string, unknown>) => boolean, isAdminRecordsCenterScopedAccess: () => boolean, isAdditionalAdminUser: (user: Record<string, unknown>) => boolean, canBypassDashboard: (user: Record<string, unknown>) => boolean) => {
      canAccessReport: (key: string) => boolean;
      canAccessAnyReport: () => boolean;
    };

  const isGeneralAdminUser = (user: Record<string, unknown>) => user.type === "admin" && (user.adminScope === "general" || user.name === "مدير النظام العام");
  const isAdditionalAdminUser = (user: Record<string, unknown>) => user.type === "admin" && user.adminScope === "additional";
  const make = (user: Record<string, unknown>, centerOpen = false) => {
    const isAdminAuthorized = () => false;
    const canBypassDashboard = (candidate: Record<string, unknown>) =>
      isGeneralAdminUser(candidate) || (candidate === user && !isAdditionalAdminUser(candidate) && isAdminAuthorized());
    return create(user, isAdminAuthorized, isGeneralAdminUser, () => centerOpen, isAdditionalAdminUser, canBypassDashboard);
  };
  const legacy = make({ type: "teacher", permissions: { reports: true } });
  assert(legacy.canAccessAnyReport(), "Legacy reports permission must preserve access to the comprehensive absence report");
  assert(legacy.canAccessReport("reportComprehensiveAbsence"), "Legacy reports permission must preserve the comprehensive absence report");
  for (const key of ["reportMorningAssemblyLateness", "reportStudentAffairs", "reportClassLatenessFollowup", "reportSubstitutionDistribution"]) {
    assert(!legacy.canAccessReport(key), "Legacy reports permission must not grant unrelated reports");
  }
  const granularOtherOnly = make({ type: "teacher", permissions: { reports: true, reportStudentAffairs: true } });
  assert(granularOtherOnly.canAccessReport("reportStudentAffairs"), "The explicit Student Affairs report must remain accessible");
  assert(!granularOtherOnly.canAccessReport("reportComprehensiveAbsence"), "Granular report assignments must not inherit the legacy comprehensive report");

  const limited = make({ type: "teacher", permissions: {
    reports: true,
    reportMorningAssemblyLateness: false,
    reportStudentAffairs: true,
    reportComprehensiveAbsence: false,
    reportClassLatenessFollowup: false
  } }, false);
  assert(limited.canAccessReport("reportStudentAffairs"), "The selected report must be accessible");
  assert(!limited.canAccessReport("reportMorningAssemblyLateness"), "Unselected morning report must be hidden");
  assert(!limited.canAccessReport("reportComprehensiveAbsence"), "Unselected absence report must be hidden");
  assert(!limited.canAccessReport("reportClassLatenessFollowup"), "Unselected class-lateness report must be hidden");

  const centerOnly = make({ type: "teacher", permissions: { adminRecords: true } }, true);
  assert(centerOnly.canAccessReport("reportComprehensiveAbsence"), "Center access must enable the absence report while the center is open");
  assert(centerOnly.canAccessReport("reportClassLatenessFollowup"), "Center access must enable the class-lateness report while the center is open");
  assert(centerOnly.canAccessReport("reportSubstitutionDistribution"), "Center access must enable the reserve report while the center is open");
  assert(centerOnly.canAccessReport("reportStudentAffairs"), "Center access must enable Student Affairs reports while the center is open");
});

Deno.test("only administrators can change report permissions in the teacher editor", () => {
  const openStart = html.indexOf("function openPermissionsModal(idx)");
  const saveStart = html.indexOf("async function saveTeacherPermissions()", openStart);
  const saveEnd = html.indexOf("/* ============ Custom Users ============ */", saveStart);
  assert(openStart >= 0 && saveStart > openStart && saveEnd > saveStart, "Could not locate teacher permission editor");
  const editor = html.slice(openStart, saveEnd);
  assert(editor.includes("control.disabled = !canManageReportPermissions()"), "Non-admin report permission controls must be disabled");
  assert(editor.includes("if (canManageReportPermissions())"), "Save must ignore report permission edits from non-admin accounts");
  for (const key of ["reportMorningAssemblyLateness", "reportStudentAffairs", "reportComprehensiveAbsence", "reportClassLatenessFollowup", "reportSubstitutionDistribution"]) {
    assert(editor.includes("nextPermissions." + key), "Teacher permission save must persist " + key + " in the server-first payload");
  }
});

Deno.test("school settings use the session gateway with per-key server authorization and dedicated admin PIN sync", async () => {
  const allowlistStart = html.indexOf("const APP_DATA_GATEWAY_WRITE_TABLES");
  const allowlistEnd = html.indexOf("const APP_DATA_GATEWAY_WRITE_CONFLICTS", allowlistStart);
  assert(allowlistStart >= 0 && allowlistEnd > allowlistStart, "Could not locate the generic write allowlist");
  const allowlist = html.slice(allowlistStart, allowlistEnd);
  assert(allowlist.includes('"school_settings"'), "Non-credential settings must use the authenticated gateway");
  const settingsKeysStart = html.indexOf("const APP_DATA_GATEWAY_WRITE_SETTING_KEYS");
  const settingsKeysEnd = html.indexOf("};", settingsKeysStart);
  assert(settingsKeysStart >= 0 && settingsKeysEnd > settingsKeysStart, "Could not locate the settings-key allowlist");
  const settingsKeys = html.slice(settingsKeysStart, settingsKeysEnd);
  assert(settingsKeys.includes('"custom_categories"') && settingsKeys.includes('"duty_module"'),
    "Only the two non-credential settings keys may use the generic gateway");
  assert(!settingsKeys.includes('"admin_pin"'), "The administrator PIN must never enter generic settings sync");

  const gatewayStart = html.indexOf("async function appDataGatewayUpsert");
  const gatewayEnd = html.indexOf("async function secureTeacherDirectoryUpsert", gatewayStart);
  assert(gatewayStart >= 0 && gatewayEnd > gatewayStart, "Could not locate the generic and dedicated school writers");
  const gateway = html.slice(gatewayStart, gatewayEnd);
  assert(gateway.includes("APP_DATA_GATEWAY_WRITE_SETTING_KEYS.has(row?.key)"),
    "The browser must block credential and unrelated setting keys before sending the generic request");
  assert(gateway.includes('action: "app_data_gateway_write"'),
    "Generic school settings must use the active session-protected Edge action");
  assert(!gateway.includes("sb.from("), "Generic settings must never fall back to public PostgREST");

  const generalAdmin = {
    type: "admin" as const, adminScope: "general" as const,
    name: "مدير النظام العام", permissions: {},
  };
  const delegatedDutyManager = {
    type: "admin" as const, adminScope: "additional" as const,
    name: "Duty Manager", permissions: { additionalAdminOverrides: { dutyManagement: true } },
  };
  assert(authorizeAppDataOperation(generalAdmin, "school_settings", "write", {
    key: "custom_categories", value: [],
  }), "Custom categories must remain available to the General Admin");
  assert(authorizeAppDataOperation(delegatedDutyManager, "school_settings", "write", {
    key: "duty_module", value: {},
  }), "The explicit delegated duty manager must retain duty-module settings access");
  assert(!authorizeAppDataOperation(delegatedDutyManager, "school_settings", "write", {
    key: "custom_categories", value: [],
  }), "Duty managers must not inherit the General Admin custom-category permission");
  assert(!authorizeAppDataOperation(generalAdmin, "school_settings", "write", {
    key: "admin_pin", value: { hash: "not-a-real-hash", salt: "not-a-real-salt" },
  }), "Administrator PIN must remain excluded from the generic settings gateway");

  const robustStart = html.indexOf("async function robustUpsert(");
  const robustEnd = html.indexOf("const APP_DATA_GATEWAY_READ_TABLES", robustStart);
  assert(robustStart >= 0 && robustEnd > robustStart, "Could not locate robustUpsert");
  const robust = html.slice(robustStart, robustEnd);
  assert(robust.includes("secureAdminPinSync(rows[0].value)"),
    "The administrator PIN must use its dedicated session-protected synchronization route");
  assert(robust.includes("await appDataGatewayUpsert(table, chunk, onConflictCols)"),
    "Allowlisted duty settings and custom categories must use the generic gateway");
  assert(!robust.includes("sb.from("), "No school setting may fall back to public PostgREST");

  const pinStart = html.indexOf("async function secureAdminPinSync(");
  const pinEnd = html.indexOf("async function secureDutyReportWrite(", pinStart);
  assert(pinStart >= 0 && pinEnd > pinStart, "The dedicated administrator PIN sync helper must exist");
  const pinSync = html.slice(pinStart, pinEnd);
  assert(pinSync.includes('action: "admin_pin_sync"') && pinSync.includes("isGeneralAdminUser(activeUser)"),
    "Only a General Admin app session may synchronize the existing PIN verifier");
});


Deno.test("duty reports use the role-scoped app-session read gateway instead of public PostgREST", () => {
  const readAllowlistStart = html.indexOf("const APP_DATA_GATEWAY_READ_TABLES");
  const readAllowlistEnd = html.indexOf(";", readAllowlistStart);
  assert(readAllowlistStart >= 0 && readAllowlistEnd > readAllowlistStart, "Could not locate the app-data read allowlist");
  const readAllowlist = html.slice(readAllowlistStart, readAllowlistEnd);
  assert(readAllowlist.includes('"duty_reports"'), "Duty reports must be allowlisted for the authenticated read gateway");

  const policyStart = html.indexOf("function canReadAppDataGatewayTable");
  const policyEnd = html.indexOf("async function fetchAllPaginated", policyStart);
  assert(policyStart >= 0 && policyEnd > policyStart, "Could not locate client-side gateway read authorization");
  const policy = html.slice(policyStart, policyEnd);
  assert(policy.includes("permissions.dutyManagement === true"), "Duty managers must retain schoolwide duty-log reads");
  assert(policy.includes("delegatedFullAdmin"), "Delegated full administrators must retain their current duty-log access");
  assert(policy.includes("permissions.duty === true"), "Permanently assigned duty teachers must retain their own report reads");
  assert(policy.includes("permissions.dutyToday !== false"), "Weekly duty reporters must retain their own report reads");

  const readerStart = policyEnd;
  const readerEnd = html.indexOf("/* ============ Duty helpers ============ */", readerStart);
  assert(readerEnd > readerStart, "Could not locate the complete paginated school-data reader");
  const reader = html.slice(readerStart, readerEnd);
  assert(reader.includes("app_data_gateway_read"), "Duty report pagination must use the authenticated read action");
  assert(reader.includes("if (!adminRecordsCenterRead && !canReadAppDataGatewayTable(tableName)) return [];"), "Unauthorized accounts must not fall through to public table reads");
  assert(reader.indexOf("if (APP_DATA_GATEWAY_READ_TABLES.has(tableName))") < reader.indexOf("new XMLHttpRequest()"), "Gateway reads must be selected before the legacy XHR path");

  const syncCodeStart = html.indexOf("const canReadDutyReports = canReadAppDataGatewayTable('duty_reports')");
  const syncStart = html.lastIndexOf("// An account without duty-log read scope", syncCodeStart);
  const syncEnd = html.indexOf("let [classesData", syncCodeStart);
  assert(syncStart >= 0 && syncCodeStart > syncStart && syncEnd > syncCodeStart, "Could not locate the documented role-scoped full-sync table selection");
  const sync = html.slice(syncStart, syncEnd);
  assert(sync.includes("(table !== 'duty_reports' || canReadDutyReports)"), "Accounts without duty-report scope must skip the cloud refresh");
  assert(html.slice(syncEnd, syncEnd + 120).includes("let [classesData"), "Cloud datasets must remain reassignable for safe post-snapshot reconciliation reads");
  assert(sync.includes("shared-device"), "The reason for preserving the shared-device snapshot must remain documented");

  const emptyGuardStart = html.indexOf("if (fullSync) {");
  const emptyGuardEnd = html.indexOf("if (empty || classesData.length === 0)", emptyGuardStart);
  assert(emptyGuardStart >= 0 && emptyGuardEnd > emptyGuardStart, "Could not locate the full-sync empty-data guard");
  const emptyGuard = html.slice(emptyGuardStart, emptyGuardEnd);
  assert(emptyGuard.includes("!shouldLoad('duty_reports')"), "A skipped duty table must not be interpreted as an empty server dataset");

  const applyDutyStart = html.indexOf("if (shouldLoad('duty_reports'))", emptyGuardEnd);
  const applyDutyEnd = html.indexOf("if (shouldLoad('attendance'))", applyDutyStart);
  assert(applyDutyStart >= 0 && applyDutyEnd > applyDutyStart, "Could not locate duty report snapshot application");
  const applyDuty = html.slice(applyDutyStart, applyDutyEnd);
  assert(applyDuty.includes("db.dutyModule.records = drData"), "Authorized duty report reads must refresh the local snapshot");
  assert(!applyDuty.includes("else"), "Unauthorized accounts must retain the existing offline duty snapshot");
});
