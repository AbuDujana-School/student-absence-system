const html = await Deno.readTextFile(new URL("../../../index.html", import.meta.url));
const edge = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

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

Deno.test("general teacher sync preserves server-managed permissions before full-row upsert", () => {
  const syncStart = html.indexOf("const teacherKeys = [...(syncDirty.teachers || [])]");
  const syncEnd = html.indexOf("clearSyncedDirtyKeys('teachers', teacherKeys, syncSnapshotDb)", syncStart);
  assert(syncStart >= 0 && syncEnd > syncStart, "Could not locate teacher sync block");
  const sync = html.slice(syncStart, syncEnd);
  assert(sync.includes("fetchAllPaginated('teachers', 'name,permissions')"), "Teacher sync must read canonical server permissions through the authenticated app-data gateway");
  assert(!sync.includes(".from('teachers')"), "Teacher sync must never fetch canonical teacher permissions through direct public REST");
  assert(sync.includes("canReadTeacherDirectory(activeUser)"), "Uploads beyond the current account require the server-authorized teacher directory");
  assert(sync.includes("saMergeServerManagedTeacherPermissions"), "Teacher sync must merge canonical Student Affairs flags");
  assert(sync.includes("await robustUpsert('teachers', rows, 'name', 100)"), "Teacher sync must keep the existing upsert path");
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

Deno.test("general-admin settings use the gateway while delegated settings retain their existing permission path", () => {
  const allowlistStart = html.indexOf("const APP_DATA_GATEWAY_WRITE_TABLES");
  const allowlistEnd = html.indexOf("const APP_DATA_GATEWAY_WRITE_CONFLICTS", allowlistStart);
  assert(allowlistStart >= 0 && allowlistEnd > allowlistStart, "Could not locate the generic write allowlist");
  const allowlist = html.slice(allowlistStart, allowlistEnd);
  assert(allowlist.includes('"school_settings"'), "Non-credential school settings must use the authenticated gateway");
  const settingsKeysStart = html.indexOf("const APP_DATA_GATEWAY_WRITE_SETTING_KEYS");
  const settingsKeysEnd = html.indexOf("};", settingsKeysStart);
  assert(settingsKeysStart >= 0 && settingsKeysEnd > settingsKeysStart, "Could not locate the settings-key allowlist");
  const settingsKeys = html.slice(settingsKeysStart, settingsKeysEnd);
  assert(settingsKeys.includes('"custom_categories"') && settingsKeys.includes('"duty_module"'), "Only the two approved settings keys may use the generic gateway");
  const gatewayStart = html.indexOf("async function appDataGatewayUpsert");
  const gatewayEnd = html.indexOf("async function robustUpsert", gatewayStart);
  assert(gatewayStart >= 0 && gatewayEnd > gatewayStart, "Could not locate appDataGatewayUpsert");
  const gateway = html.slice(gatewayStart, gatewayEnd);
  assert(gateway.includes("APP_DATA_GATEWAY_WRITE_SETTING_KEYS.has(row?.key)"), "The browser must block PIN and unrelated settings keys before sending the request");

  const routeStart = html.indexOf("function shouldUseAppDataGatewayForTable");
  const routeEnd = html.indexOf("async function robustUpsert", routeStart);
  assert(routeStart >= 0 && routeEnd > routeStart, "Could not locate the table gateway routing policy");
  const route = html.slice(routeStart, routeEnd);
  assert(route.includes('activeUser?.type === "admin"'), "School settings must use the gateway only for an admin principal");
  assert(route.includes('activeUser.adminScope === "general"'), "Only the general administrator may use the deployed settings writer");
  assert(route.includes('activeUser.name === "مدير النظام العام"'), "The established general-admin identity must retain its access");

  const genericStart = routeEnd;
  const robust = html.slice(genericStart, genericStart + 2500);
  assert(robust.includes("rows.some(row => !APP_DATA_GATEWAY_WRITE_SETTING_KEYS.has(row?.key))"), "Generic settings sync must reject admin PIN and every unrelated settings key before either path");

  const customStart = html.indexOf("if (syncDirty.custom_categories)");
  const reportsStart = html.indexOf("const dutyReportKeys", customStart);
  assert(customStart >= 0 && reportsStart > customStart, "Could not locate custom category sync");
  const customSync = html.slice(customStart, reportsStart);
  assert(customSync.includes("robustUpsert('school_settings'"), "Custom categories must use the gateway-backed upsert");
  assert(!customSync.includes("sb.from('school_settings')"), "Custom category sync must not use direct browser REST");

  const dutyStart = html.indexOf("if (syncDirty.duty_module)", reportsStart);
  const dutyEnd = html.indexOf("saveToLocalStorageSafe();", dutyStart);
  assert(dutyStart >= 0 && dutyEnd > dutyStart, "Could not locate duty module sync");
  const dutySync = html.slice(dutyStart, dutyEnd);
  assert(dutySync.includes("robustUpsert('school_settings'"), "Duty module settings must use the gateway-backed upsert");
  assert(!dutySync.includes("sb.from('school_settings')"), "Duty module sync must not use direct browser REST");

  const pinStart = html.indexOf("if (syncDirty.admin_pin)");
  const pinEnd = html.indexOf("if (syncDirty.custom_categories)", pinStart);
  assert(pinStart >= 0 && pinEnd > pinStart, "The dedicated admin PIN sync block must remain intact");
  const pinSync = html.slice(pinStart, pinEnd);
  assert(pinSync.includes("admin_update_admin_pin"), "Admin PIN sync must use the dedicated session action");
  assert(pinSync.includes("appAuthRequest("), "Admin PIN sync must use the authenticated app session");
  assert(!pinSync.includes("sb.from('school_settings')"), "Admin PIN sync must never write through browser REST");
  const adminPinRouteStart = edge.indexOf('if (body?.action === "admin_update_admin_pin")');
  const adminPinRouteEnd = edge.indexOf('if (body?.action === "app_data_gateway_read")', adminPinRouteStart);
  assert(adminPinRouteStart >= 0 && adminPinRouteEnd > adminPinRouteStart, "The server-side admin PIN route must exist");
  assert(edge.slice(adminPinRouteStart, adminPinRouteEnd).includes("handleAdminPinWrite"), "Admin PIN route must use its dedicated session-authorized handler");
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
  const syncEnd = html.indexOf("const [classesData", syncCodeStart);
  assert(syncStart >= 0 && syncCodeStart > syncStart && syncEnd > syncCodeStart, "Could not locate the documented role-scoped full-sync table selection");
  const sync = html.slice(syncStart, syncEnd);
  assert(sync.includes("(table !== 'duty_reports' || canReadDutyReports)"), "Accounts without duty-report scope must skip the cloud refresh");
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
