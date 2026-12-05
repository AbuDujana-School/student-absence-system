import assert from "node:assert/strict";
import { Script } from "node:vm";
import { readFileSync } from "node:fs";

const html = readFileSync("index.html", "utf8");
const declarationStart = html.indexOf("const APP_DATA_GATEWAY_READ_TABLES = new Set([");
assert.ok(declarationStart >= 0, "Sensitive table gateway allowlist must exist");
const declarationEnd = html.indexOf("]);", declarationStart);
assert.ok(declarationEnd > declarationStart, "Sensitive table allowlist must close");
const declaration = html.slice(declarationStart, declarationEnd);

const secureTables = ["students", "attendance", "behaviors", "teachers", "school_settings", "duty_reports"];
for (const table of secureTables) {
  assert.ok(declaration.includes(`"${table}"`), `${table} must use app-session reads`);
}

const fetchStart = html.indexOf("async function fetchAllPaginated(");
assert.ok(fetchStart >= 0, "fetchAllPaginated must exist");
const gatewayBranch = html.indexOf("if (APP_DATA_GATEWAY_READ_TABLES.has(tableName))", fetchStart);
const restRead = html.indexOf("request.open('GET'", fetchStart);
assert.ok(gatewayBranch > fetchStart && restRead > gatewayBranch, "Protected reads must use the gateway before any direct REST branch");
const gatewayBlock = html.slice(gatewayBranch, restRead);
for (const required of ["app_data_gateway_read", "appAuthRequest", "readAppAuthToken", "return allRows", "return []"]) {
  assert.ok(gatewayBlock.includes(required), `Gateway read path is missing ${required}`);
}

// No direct browser PostgREST queries may target the protected tables.
for (const table of ["teachers", "school_settings", "duty_reports"]) {
  const hasSingleQuotedQuery = html.includes(`.from('${table}')`);
  const hasDoubleQuotedQuery = html.includes(`.from("${table}")`);
  assert.equal(hasSingleQuotedQuery || hasDoubleQuotedQuery, false,
    `Browser code must not query public PostgREST table ${table}`);
}

// Credential-bearing account writes, report submissions/reviews and admin PIN
// changes must use their dedicated authenticated server actions.
for (const action of [
  "app_sync_beneficiaries",
  "app_change_own_pin",
  "admin_change_system_pin",
  "app_duty_report_upsert",
  "app_get_own_offline_credential",
]) {
  assert.ok(html.includes(action), `Missing secure action ${action}`);
}
assert.ok(html.includes("cached.pin_hash"), "Offline teacher PIN cache must be preserved");
assert.ok(html.includes("refreshOwnOfflineCredential"), "The signed-in account's offline credential must be refreshed through the session gateway");
assert.ok(html.includes('action === "app_change_own_pin"'), "Self-service PIN changes must use the rate-limit-aware app-auth transport");
assert.ok(html.includes("current_pin: currentPin"), "The current PIN must be sent only to the authenticated server-side reauthentication action");

assert.ok(html.includes("app_data_gateway_write"), "Non-secret settings must use the authenticated generic writer");
assert.ok(html.includes("app_generate_unique_pins"), "PIN generation must be server-validated, not based on downloaded PIN hashes");
assert.ok(html.includes("pendingBeneficiaryPins.set(name, pin)"), "New beneficiary PINs must be paired with their one-time creation request");
assert.ok(html.includes("new_pin: generatedPin"), "Creation requests must let the server recheck the unique PIN before insert");

const edge = readFileSync("supabase/functions/student-affairs/index.ts", "utf8");
const rateLimitHelper = readFileSync("supabase/functions/student-affairs/login_rate_limit.ts", "utf8");
assert.ok(rateLimitHelper.includes('headers.get("cf-connecting-ip")'),
  "The rate limiter must use the trusted platform client IP");
assert.equal(rateLimitHelper.includes("x-forwarded-for"), false,
  "Caller-controlled X-Forwarded-For must never be trusted");
assert.equal(rateLimitHelper.includes("x-real-ip"), false,
  "Unverified X-Real-IP must never be trusted");
const legacyTeacherRoleFilters = edge.match(/\.or\("role\.is\.null,role\.eq\.teacher"\)/g) ?? [];
assert.equal(legacyTeacherRoleFilters.length, 3,
  "Self-PIN changes, own offline credential reads and direct teacher administration updates must accept legacy NULL-role teacher rows");
for (const action of ["app_generate_unique_pins", "app_sync_beneficiaries", "app_change_own_pin", "admin_change_system_pin", "app_duty_report_upsert"]) {
  assert.ok(edge.includes(`action === "${action}"`), `Missing authenticated backend action ${action}`);
}
assert.ok(edge.includes("existing.pin_hash !== pinHash"), "Permission-only sync must not rotate an unchanged PIN");
assert.ok(edge.includes("canReviewDutyReports"), "Duty review authorization must use the tested policy helper");

assert.ok(edge.includes("parseActivityEventCursor"), "Activity monitor cursor must be validated server-side");
assert.ok(edge.includes('.order("id", { ascending: false })'), "Activity monitor paging must use a stable bigint ID tie-breaker");
assert.ok(edge.includes(".limit(ACTIVITY_EVENT_PAGE_SIZE + 1)"), "Activity monitor must fetch one extra row to determine whether another page exists");
assert.ok(html.includes("const activityMaxPages=25"), "Activity monitor UI must use a bounded page-fetch loop");
assert.ok(html.includes("activityTruncated") && html.includes("قلّص الفترة"), "A bounded activity report must disclose truncation instead of presenting incomplete totals as complete");
assert.ok(html.includes("window.studentAffairsActivitySnapshot=null"), "Starting an activity refresh must invalidate any stale printable snapshot");


const supervisorLeaderCheckStart = edge.indexOf("const matchedLeader = supervisionLeaderName");
const supervisorLeaderCheckEnd = edge.indexOf("\n      supervisionLeaderName = matchedLeader.name;", supervisorLeaderCheckStart);
assert.ok(supervisorLeaderCheckStart >= 0 && supervisorLeaderCheckEnd > supervisorLeaderCheckStart,
  "Supervisor assignment must resolve an explicitly selected active team leader");
const supervisorLeaderCheck = edge.slice(supervisorLeaderCheckStart, supervisorLeaderCheckEnd);
assert.ok(supervisorLeaderCheck.includes("resolveTeamLeader("),
  "Explicit supervisor assignment must use the shared active-leader policy helper");
assert.ok(supervisorLeaderCheck.includes("leader.studentAffairs === true"),
  "Fallback team selection must exclude leaders whose Student Affairs membership is disabled");

const loginRateLimit = readFileSync("supabase/functions/student-affairs/login_rate_limit.ts", "utf8");
assert.ok(edge.includes('getLoginRateLimitIdentity(req.headers)'),
  "Login rate limits must use a stable proxy IP identity");
assert.ok(edge.includes('getLoginRateLimitDeviceIdentity(deviceIdentity)'),
  "A stable browser identifier may add a secondary per-device limit");
assert.ok(edge.includes('sha256("ip:" + ipIdentity)') &&
  edge.includes('sha256("device:" + ipIdentity + ":" + deviceId)'),
  "Network and device buckets must remain separate and both be tied to the trusted proxy IP");
assert.ok(loginRateLimit.includes("MAX_DEVICE_FAILED_ATTEMPTS = 6") &&
  loginRateLimit.includes("MAX_IP_FAILED_ATTEMPTS = 120"),
  "The device limit must remain six failures while the shared-IP ceiling is substantially higher");
assert.equal(edge.includes('ip + "|" + (req.headers.get("user-agent")'), false,
  "Caller-controlled User-Agent must not create a separate PIN-attempt bucket");
assert.ok(!edge.includes('x-forwarded-for') || edge.includes('getLoginRateLimitIdentity(req.headers)'),
  "The edge function must use the hardened client-IP identity helper");
assert.equal((edge.match(/rateLimit\(req,\s*body\.login_device_id\)/g) ?? []).length, 6,
  "Application login, Student Affairs login, reset actions and system-PIN re-verification must pass the browser identity");
assert.equal((edge.match(/rate\.unavailable/g) ?? []).length, 5,
  "Every protected PIN action must fail closed when the rate-limit store is unavailable");
assert.ok(html.includes("abuDujana_login_device_id") &&
  html.includes("login_device_id: body?.login_device_id || getSchoolLoginClientId()") &&
  html.includes('body?.action==="login"?{...body,login_device_id:body.login_device_id||getSchoolLoginClientId()}:body'),
  "Both primary and Student Affairs login clients must send a persistent browser-local throttle ID");
assert.ok(html.includes('action === "admin_change_system_pin"'),
  "System PIN re-verification must send the same per-device throttle ID");

const beneficiarySyncStart = edge.indexOf('if (body?.action === "app_sync_beneficiaries")');
const beneficiarySyncEnd = edge.indexOf('if (body?.action === "app_duty_report_upsert")', beneficiarySyncStart);
assert.ok(beneficiarySyncStart >= 0 && beneficiarySyncEnd > beneficiarySyncStart,
  "The authenticated beneficiary batch boundary must exist");
const beneficiarySyncAction = edge.slice(beneficiarySyncStart, beneficiarySyncEnd);
assert.ok(beneficiarySyncAction.includes("const requestedPins = new Set<string>()"),
  "The server must track PINs submitted in the current beneficiary batch");
assert.ok(beneficiarySyncAction.includes("requestedPins.has(row.new_pin)") &&
  beneficiarySyncAction.includes("requestedPins.add(row.new_pin)"),
  "The server must reject a repeated PIN before saving any account in the batch");

assert(beneficiarySyncAction.includes("if (!existing && !hasPinHash)"),
  "New beneficiary accounts must retain the existing requirement for a PIN hash and salt");
const requiredBeneficiaryPinStart = beneficiarySyncAction.indexOf("const rotatesPin = hasPinHash");
const requiredBeneficiaryPinGuard = beneficiarySyncAction.indexOf("if (rotatesPin && !validPin(row.new_pin))");
assert(requiredBeneficiaryPinStart >= 0 && requiredBeneficiaryPinGuard > requiredBeneficiaryPinStart,
  "New beneficiary creation and PIN rotation must require a valid plaintext PIN for server verification");
assert(beneficiarySyncAction.includes("verifyExistingPin(row.new_pin, pinSalt, pinHash"),
  "The server must verify that each supplied PIN matches its submitted hash and salt");
assert(beneficiarySyncAction.includes("findAppPrincipal(row.new_pin"),
  "The server must check that the submitted PIN is not already used by another principal");

const ownPinStart = edge.indexOf('if (body?.action === "app_change_own_pin")');
const ownPinEnd = edge.indexOf('if (body?.action === "app_get_own_offline_credential")', ownPinStart);
assert(ownPinStart >= 0 && ownPinEnd > ownPinStart, "The own-PIN action must remain bounded");
const ownPinAction = edge.slice(ownPinStart, ownPinEnd);
assert(ownPinAction.includes("if (!validPin(body.new_pin))") &&
  ownPinAction.includes("verifyExistingPin(body.new_pin, pinSalt, pinHash"),
  "Own-PIN updates must require and verify the actual new PIN");
assert(ownPinAction.includes("if (currentPinAttempt.unavailable)") &&
  ownPinAction.includes("if (currentPinAttempt.blocked)"),
  "Self-service current-PIN verification must fail closed when rate limiting is unavailable or blocked");
assert(ownPinAction.includes("if (!validPin(body.current_pin))") &&
  ownPinAction.includes("findAppPrincipal(body.current_pin, () => getPepper())"),
  "Ordinary self-service PIN changes must verify the current PIN against canonical server credentials");
assert(ownPinAction.indexOf("rateLimit(req, body.login_device_id)") <
  ownPinAction.indexOf("findAppPrincipal(body.current_pin"),
  "Self-service current-PIN verification must reserve device and IP attempts before checking the credential");
assert(ownPinAction.includes("currentPinPrincipal.type !== principal.type") &&
  ownPinAction.includes("currentPinPrincipal.name !== principal.name"),
  "The current PIN must belong to the exact account authenticated by the app session");
assert(ownPinAction.includes("const requiredFirstChange = body.force_change === true && principal.mustChangePin === true"),
  "Only a server-marked mandatory first-login PIN change may skip re-entering the current PIN");
assert(ownPinAction.includes("if (body.force_change === true && !requiredFirstChange)"),
  "A caller must not self-assert the mandatory first-login change exception");
assert(ownPinAction.includes("await releaseFailedLogin(currentPinAttempt);"),
  "A successful current-PIN check must release only its own rate-limit reservation");
assert(ownPinAction.includes("pinBelongsToDifferentPrincipal(duplicate, (principal.type === \"custom\" ? \"custom\" : \"teacher\"), principal.name)"),
  "Own-PIN updates must reject duplicates owned by other principals while allowing the same account");

const directBeneficiaryCreateStart = edge.indexOf('if (body?.action === "admin_create_beneficiary")');
const directBeneficiaryCreateEnd = edge.indexOf('if (body?.action === "admin_update_beneficiary"', directBeneficiaryCreateStart);
assert(directBeneficiaryCreateStart >= 0 && directBeneficiaryCreateEnd > directBeneficiaryCreateStart,
  "The direct beneficiary creation action must remain bounded");
const directBeneficiaryCreate = edge.slice(directBeneficiaryCreateStart, directBeneficiaryCreateEnd);
assert(directBeneficiaryCreate.includes("verifyExistingPin(body.new_pin, pinSalt, pinHash"),
  "Every direct beneficiary creation route must verify the submitted PIN against its verifier");
assert(directBeneficiaryCreate.includes("findAppPrincipal(body.new_pin"),
  "Every direct beneficiary creation route must check PIN uniqueness against current principals");

const directBeneficiaryUpdateStart = edge.indexOf('body?.action === "admin_update_beneficiary"');
const directBeneficiaryUpdateEnd = edge.indexOf('body?.action === "app_session"', directBeneficiaryUpdateStart);
assert(directBeneficiaryUpdateStart >= 0 && directBeneficiaryUpdateEnd > directBeneficiaryUpdateStart,
  "The direct beneficiary update action must remain bounded");
const directBeneficiaryUpdate = edge.slice(directBeneficiaryUpdateStart, directBeneficiaryUpdateEnd);
assert(directBeneficiaryUpdate.includes("if (!validPin(body.new_pin))") &&
  directBeneficiaryUpdate.includes("verifyExistingPin(body.new_pin, verifiedPinSalt, verifiedPinHash"),
  "Direct PIN rotation must require and verify the supplied plaintext PIN");
assert(directBeneficiaryUpdate.includes("findAppPrincipal(body.new_pin"),
  "Direct PIN rotation must check PIN uniqueness against current principals");

const retryGuardStart = edge.indexOf("function pinBelongsToDifferentPrincipal(");
const retryGuardEnd = edge.indexOf("\nconst appSessionStore", retryGuardStart);
assert(retryGuardStart >= 0 && retryGuardEnd > retryGuardStart,
  "The cross-principal duplicate PIN guard must exist");
const retryGuard = edge.slice(retryGuardStart, retryGuardEnd);
assert(retryGuard.includes("match.name !== name") &&
  retryGuard.includes('role === "custom"') &&
  retryGuard.includes('match.adminScope === "additional"'),
  "PIN retries may match only the same principal identity and credential namespace");
assert(edge.includes("pinBelongsToDifferentPrincipal(duplicate, role, name)"),
  "Beneficiary sync and direct account update must permit same-principal idempotent PIN retries");

const adminPinStart = edge.indexOf('if (body?.action === "admin_change_system_pin")');
const adminPinEnd = edge.indexOf('if (body?.action === "app_change_own_pin")', adminPinStart);
assert.ok(adminPinStart >= 0 && adminPinEnd > adminPinStart, "The system-PIN action boundary must exist");
const adminPinAction = edge.slice(adminPinStart, adminPinEnd);
assert.ok(adminPinAction.includes("const rate = await rateLimit(req, body.login_device_id);"),
  "System-PIN re-verification must reserve both network and per-device attempts before checking the current PIN");
assert.ok(adminPinAction.includes("if (!validPin(body.new_pin))") &&
  adminPinAction.includes("verifyExistingPin(body.new_pin, pinSalt, pinHash"),
  "System PIN changes must require and verify the supplied new PIN against its hash and salt");
assert.ok(adminPinAction.includes("isSameGeneralAdminDuringMigration"),
  "Only authenticated force-migration may retain the current general administrator PIN fingerprint");
assert.ok(adminPinAction.includes('db.rpc("app_update_general_admin_pin"'),
  "Admin PIN updates and revocation of other admin sessions must be one transactional server operation");
assert.ok(adminPinAction.includes("p_keep_session_hash: session.tokenHash"),
  "The active administrator session must be explicitly preserved during PIN rotation");
assert.ok(adminPinAction.includes("expectedAdminPinHash") && adminPinAction.includes("expectedAdminPinSalt"),
  "PIN rotation must capture the exact verifier snapshot before validating and writing");
assert.ok(adminPinAction.includes("p_expected_pin_hash: expectedAdminPinHash") &&
  adminPinAction.includes("p_expected_pin_salt: expectedAdminPinSalt"),
  "The atomic rotation RPC must compare against the verifier that was checked by the Edge Function");
assert.ok(adminPinAction.includes('error?.code === "40001"'),
  "A concurrent stale PIN update must fail with a conflict rather than overwrite the latest PIN");
assert.ok(adminPinAction.includes("p_revoke_other_sessions: !isSameGeneralAdminDuringMigration"),
  "A same-PIN credential rehash must not revoke sessions, but a real PIN change must");
assert.ok(adminPinAction.includes("if (forceChange && !isSameGeneralAdminDuringMigration)"),
  "Force migration must reject any PIN that is not already the current general administrator PIN");
assert.ok(
  adminPinAction.indexOf("if (forceChange && !isSameGeneralAdminDuringMigration)") <
    adminPinAction.indexOf('db.rpc("app_update_general_admin_pin"'),
  "Force migration must be rejected before the administrator PIN is written",
);

assert.ok(adminPinAction.includes("if (rate.unavailable)") && adminPinAction.includes("if (rate.blocked)"),
  "System-PIN re-verification must fail closed on limiter errors and active blocks");
assert.ok(adminPinAction.includes("await releaseFailedLogin(rate);"),
  "A verified current system PIN must clear its failed-attempt counter");

const adminPinRotationSql = readFileSync(
  "supabase/migrations/20261205003000_atomic_admin_pin_rotation.sql",
  "utf8",
).toLowerCase();
for (const required of [
  "begin;",
  "for update;",
  "principal_name = 'مدير النظام العام'",
  "token_hash <> p_keep_session_hash",
  "delete from public.student_affairs_sessions",
  "app_session_hash <> p_keep_session_hash",
  "revoke all on function public.app_update_general_admin_pin",
  "from public, anon, authenticated",
  "grant execute on function public.app_update_general_admin_pin",
  "to service_role",
]) {
  assert.ok(adminPinRotationSql.includes(required), `Atomic admin PIN migration must include: ${required}`);
}

assert.ok(adminPinRotationSql.includes("p_expected_pin_hash text") &&
  adminPinRotationSql.includes("p_expected_pin_salt text") &&
  adminPinRotationSql.includes("for update") &&
  adminPinRotationSql.includes("using errcode = '40001'"),
  "PIN rotation must compare-and-swap the previously checked verifier under a row lock");
for (const forbidden of [
  "delete from public.teachers",
  "delete from public.students",
  "delete from public.attendance",
  "delete from public.behaviors",
  "delete from public.duty_reports",
]) {
  assert.equal(adminPinRotationSql.includes(forbidden), false,
    `PIN rotation must not touch school records: ${forbidden}`);
}

assert.ok(adminPinAction.indexOf("rateLimit(req, body.login_device_id)") < adminPinAction.indexOf("findAppPrincipal(body.current_pin"),
  "The attempt must be reserved before checking the supplied current system PIN");
assert.ok(edge.includes("releaseLoginAttempt(\n      db, reservation.key, reservation.windowStartedAt, new Date(), reservation.maxFailedAttempts"),
  "Successful credential checks must release each reservation using its original key, window and threshold");
assert.equal(edge.includes("clearLoginAttempts"), false,
  "Successful logins must never delete the complete IP attempt counter");
assert.ok(edge.includes("reservations") && edge.includes("windowStartedAt"),
  "The successful-attempt release must be tied to each original counter window");
assert.equal(edge.includes("failedLogin("), false,
  "Attempts must not be counted a second time after credential verification");
assert.ok(edge.includes('db.rpc("app_upsert_duty_report_batch"'),
  "Duty report batches must use one transactional database operation");
assert.equal(edge.includes("for (const item of normalized)"), false,
  "Duty reports must not be written sequentially as partially committed row operations");


const studentAffairsSessionStart = edge.indexOf("async function getSession(req: Request)");
const studentAffairsSessionEnd = edge.indexOf("\nfunction asBool", studentAffairsSessionStart);
assert.ok(studentAffairsSessionStart >= 0 && studentAffairsSessionEnd > studentAffairsSessionStart,
  "The Student Affairs session resolver must remain bounded");
const studentAffairsSession = edge.slice(studentAffairsSessionStart, studentAffairsSessionEnd);
assert.ok(studentAffairsSession.includes("data.app_session_hash !== null && data.app_session_hash !== undefined"),
  "Linked app sessions must be distinguished from legacy standalone Student Affairs PIN sessions");
assert.ok(studentAffairsSession.includes("appSessionStore.findByTokenHash(linkedHash)"),
  "A Student Affairs bridge must validate its exact parent app-session digest");
assert.ok(studentAffairsSession.includes("currentAppPrincipal(linkedRecord.principal_type, linkedRecord.principal_name)"),
  "A linked bridge must rebuild its parent identity from the current canonical account row");
assert.ok(studentAffairsSession.includes("isLinkedStudentAffairsSessionCurrent(data, linkedRecord, linkedPrincipal)"),
  "A bridge must fail closed when its parent session is expired, revoked, or no longer matches the account");
assert.ok(studentAffairsSession.includes('db.from("student_affairs_sessions").delete().eq("token_hash", tokenHash)'),
  "Invalid linked bridge sessions must be revoked server-side");
assert.ok(studentAffairsSession.includes("no app_session_hash and retain their independent login lifecycle"),
  "Legacy standalone Student Affairs PIN sessions must remain compatible");

const adminMigrationStart = html.indexOf("async function migrateCredentialsIfNeeded()");
const adminMigrationEnd = html.indexOf("\nlet cloudDataLoadState", adminMigrationStart);
assert.ok(adminMigrationStart >= 0 && adminMigrationEnd > adminMigrationStart,
  "The offline credential migration boundary must exist");
const adminMigration = html.slice(adminMigrationStart, adminMigrationEnd);
assert.ok(adminMigration.includes("if (isGeneralAdminUser(activeUser))"),
  "Only the authenticated general administrator may migrate the legacy admin verifier");
assert.equal(adminMigration.includes("pendingAdminPinPlaintext = '1234'"), false,
  "A missing offline snapshot must never reset the administrator PIN to a default");
assert.equal(adminMigration.includes("createPinRecord('1234')"), false,
  "The migration must never generate a replacement default administrator PIN");
assert.ok(adminMigration.includes("createPinRecord(plain)"),
  "A present legacy verifier may be rehashed without changing the underlying PIN");

const forcedAdminPinStart = html.indexOf("async function submitForcedAdminPinChange()");
const forcedAdminPinEnd = html.indexOf("\nasync function isPinTaken", forcedAdminPinStart);
assert.ok(forcedAdminPinStart >= 0 && forcedAdminPinEnd > forcedAdminPinStart,
  "The forced default administrator PIN change flow must exist");
const forcedAdminPinFlow = html.slice(forcedAdminPinStart, forcedAdminPinEnd);
assert.ok(forcedAdminPinFlow.includes("appAdminPinUpsert(rec, newPin, '1234', false)"),
  "Changing the default administrator PIN must verify the current default PIN through the normal server path");
assert.equal(forcedAdminPinFlow.includes("appAdminPinUpsert(rec, newPin, null, true)"), false,
  "A real administrator PIN change must never use the legacy re-hash-only force migration path");

const queuedDeleteStart = html.indexOf("async function queueCloudDelete(table, filters)");
const queuedDeleteEnd = html.indexOf("const APP_DATA_GATEWAY_WRITE_TABLES", queuedDeleteStart);
assert.ok(queuedDeleteStart >= 0 && queuedDeleteEnd > queuedDeleteStart,
  "Cloud delete requests must remain within a dedicated bounded queue helper");
const queuedDeleteBlock = html.slice(queuedDeleteStart, queuedDeleteEnd);
assert.ok(queuedDeleteBlock.includes("await persistOfflineState()"),
  "Pending delete intents must be persisted locally before leaving the request pending");
assert.ok(queuedDeleteBlock.includes("async function flushPendingDeletes() { return false; }"),
  "Queued deletions must not execute automatically or bypass a reviewed server workflow");

const manualStudentDeleteStart = html.indexOf("async function executePendingStudentDeleteIntents()");
const manualStudentDeleteEnd = html.indexOf("\nasync function saveBulkStudents()", manualStudentDeleteStart);
assert.ok(manualStudentDeleteStart >= 0 && manualStudentDeleteEnd > manualStudentDeleteStart,
  "Manual legacy student deletion review must remain a bounded operation");
const manualStudentDelete = html.slice(manualStudentDeleteStart, manualStudentDeleteEnd);
assert.ok(manualStudentDelete.includes("if (!isAdminAuthorized())") &&
  manualStudentDelete.includes("await showConfirm(") &&
  manualStudentDelete.includes("saveStudentRoster(") &&
  manualStudentDelete.includes("{ confirmRemovals: false"),
  "Only the authorized administrator may explicitly confirm legacy student membership deletion through the secure roster action");
assert.ok(manualStudentDelete.includes("attendanceDirty || behaviorDirty || hasPendingOfflineRecordChanges()"),
  "Student deletion must wait until pending attendance, behavior and offline edits are safely settled");

const pinGuardStart = html.indexOf("async function generateUniquePin()");
const pinGuardEnd = html.indexOf("\nasync function appOwnPinUpsert(", pinGuardStart);
assert.ok(pinGuardStart >= 0 && pinGuardEnd > pinGuardStart, "The secure PIN generator must exist as a bounded function");
assert.doesNotThrow(
  () => new Script(html.slice(pinGuardStart, pinGuardEnd), { filename: "index.html#generateUniquePin" }),
  "The PIN generator must remain valid JavaScript syntax",
);
const pinValidationExpression = String.raw`result.pins.some(pin => !/^\d{4}$/.test(String(pin)))`;
const pinValidationLine = html.split(/\r?\n/).find(line => line.includes(pinValidationExpression));
assert.equal(
  pinValidationLine?.trim(),
  `if (result?.ok !== true || !Array.isArray(result.pins) || ${pinValidationExpression}) {`,
  "PIN values returned by the server must pass a complete four-digit validation guard",
);

console.log("Sensitive account, settings, duty and PIN rate-limit checks passed.");
