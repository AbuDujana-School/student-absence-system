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

Deno.test("general teacher sync sends beneficiary batches through the server-owned permission merge", () => {
  const syncStart = html.indexOf("const teacherKeys = [...(syncDirty.teachers || [])]");
  const syncEnd = html.indexOf("clearSyncedDirtyKeys('teachers', teacherKeys, syncSnapshotDb)", syncStart);
  assert(syncStart >= 0 && syncEnd > syncStart, "Could not locate teacher sync block");
  const sync = html.slice(syncStart, syncEnd);
  assert(sync.includes("await robustUpsert('teachers', rows, 'name', 100)"),
    "Teacher rows must retain the existing chunked sync entry point");

  const upsertStart = html.indexOf("async function robustUpsert(");
  const upsertEnd = html.indexOf("\nconst APP_DATA_GATEWAY_READ_TABLES", upsertStart);
  assert(upsertStart >= 0 && upsertEnd > upsertStart, "Could not locate the secure upsert router");
  const upsert = html.slice(upsertStart, upsertEnd);
  const teacherRoute = upsert.indexOf('if (table === "teachers")');
  const beneficiaryRoute = upsert.indexOf("await appBeneficiaryBatchUpsert(chunk)", teacherRoute);
  const teacherContinue = upsert.indexOf("continue;", beneficiaryRoute);
  const genericFallback = upsert.indexOf("sb.from(table).upsert(chunk");
  assert(teacherRoute >= 0 && beneficiaryRoute > teacherRoute && teacherContinue > beneficiaryRoute,
    "Teacher writes must route through the dedicated session-validated beneficiary action and exit that branch");
  assert(genericFallback === -1,
    "No public REST write fallback may exist after the dedicated teacher action branch");
  assert(upsert.includes("لا يوجد مسار مزامنة آمن معتمد"),
    "Unrecognized tables must fail closed instead of reaching public PostgREST");

  const beneficiaryStart = html.indexOf("async function appBeneficiaryBatchUpsert(rows)");
  const beneficiaryEnd = html.indexOf("\nasync function appDutyReportUpsert", beneficiaryStart);
  assert(beneficiaryStart >= 0 && beneficiaryEnd > beneficiaryStart, "Could not locate the beneficiary batch client");
  const beneficiary = html.slice(beneficiaryStart, beneficiaryEnd);
  assert(beneficiary.includes('action: "app_sync_beneficiaries"'),
    "The browser must send teacher updates through the dedicated server action");
  assert(beneficiary.includes("pendingBeneficiaryPins.get(row.name)") && beneficiary.includes("new_pin: generatedPin"),
    "Generated PINs must be supplied to the server for uniqueness verification");

  const syncActionStart = edgeIndex.indexOf('if (body?.action === "app_sync_beneficiaries")');
  const syncActionEnd = edgeIndex.indexOf('if (body?.action === "app_duty_report_upsert")', syncActionStart);
  assert(syncActionStart >= 0 && syncActionEnd > syncActionStart, "Could not locate the server beneficiary action");
  const serverSync = edgeIndex.slice(syncActionStart, syncActionEnd);
  assert(serverSync.includes('.select("name,role,permissions,pin_hash,pin_salt").in("name", names)'),
    "The server must read canonical teacher permissions and credentials before applying updates");
  assert(serverSync.includes("preserveStudentAffairsOwnedPermissions(permissions, saved)"),
    "Existing Student Affairs and competition-owned flags must be preserved from canonical server state");
  assert(serverSync.includes("hasStudentAffairsOwnedPermissions(permissions)"),
    "New beneficiary accounts must not acquire Student Affairs or competition membership through general sync");
  assert(serverSync.includes("admin_update_beneficiary_if_unchanged") && serverSync.includes("admin_create_beneficiary"),
    "The server must persist existing beneficiaries through the compare-and-swap update and new beneficiaries through the restricted create procedure");
  assert(serverSync.includes("row.expected_permissions === undefined") && serverSync.includes("permissions = { ...saved }"),
    "Generic sync must preserve canonical server permissions instead of trusting a cached directory snapshot");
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
