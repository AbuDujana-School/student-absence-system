import { isAdditionalAdminTeacher } from "./admin_principal_policy.ts";
import {
  createAppSessionToken,
  createSingleFlightAsyncLoader,
  type AppSessionRecord,
  type AppSessionStore,
  extractAppBearerToken,
  hashAppSessionToken,
  isAppSessionActive,
  isLinkedStudentAffairsSessionCurrent,
  isValidAppPin,
  isValidAppSessionToken,
  issueAppSession,
  readAppSession,
  revokeAppSession,
  projectAppPrincipal,
  resolveAppPrincipal,
  appCredentialLookupKey,
  projectStoredUserAppPrincipal,
  hasDelegatedFullAdminAccess,
} from "./app_auth_policy.ts";

Deno.test("general app PIN accepts only 4–10 numeric digits", () => {
  for (const pin of ["1234", "000000", "1234567890"]) if (!isValidAppPin(pin)) throw new Error(`Expected valid PIN: ${pin}`);
  for (const pin of ["123", "12345678901", "12a4", "", 1234, null]) if (isValidAppPin(pin)) throw new Error(`Expected invalid PIN: ${String(pin)}`);
});

Deno.test("principal projection accepts only supported types and non-empty names", () => {
  if (projectAppPrincipal({ type: "visitor", name: "A" }) !== null) throw new Error("Unsupported type accepted");
  if (projectAppPrincipal({ type: "teacher", name: "  " }) !== null) throw new Error("Empty name accepted");
  const projected = projectAppPrincipal({ type: "teacher", name: " Teacher A " });
  if (!projected || projected.name !== "Teacher A") throw new Error("Principal was not normalized");
});

Deno.test("admin principal projection distinguishes general and additional administrator scopes", () => {
  const general = projectAppPrincipal({ type: "admin", name: "مدير النظام العام" });
  const additional = projectAppPrincipal({ type: "admin", name: "Tester1" });
  if (general?.adminScope !== "general") throw new Error("General administrator scope was not inferred");
  if (additional?.adminScope !== "additional") throw new Error("Additional administrator scope was not inferred");
  const forged = projectAppPrincipal({ type: "admin", name: "Tester1", adminScope: "general" });
  if (forged?.adminScope !== "additional") throw new Error("Caller-supplied scope must not elevate an additional administrator");
});

Deno.test("principal projection excludes credential-shaped permission fields", () => {
  const projected = projectAppPrincipal({
    type: "teacher", name: "Teacher A",
    permissions: { attendance: true, studentAffairs: true, pin_hash: "x", pin_salt: "x", access_token: "x", nested: { apiKey: "x", visible: true } },
    mustChangePin: true,
  });
  if (!projected) throw new Error("Expected projected principal");
  if (projected.permissions.attendance !== true || projected.permissions.studentAffairs !== true) throw new Error("Permissions were not preserved");
  for (const key of ["pin_hash", "pin_salt", "access_token"]) if (key in projected.permissions) throw new Error(`Credential field leaked: ${key}`);
  const nested = projected.permissions.nested as Record<string, unknown>;
  if ("apiKey" in nested || nested.visible !== true) throw new Error("Nested credential field was not filtered safely");
  if (projected.mustChangePin !== true) throw new Error("mustChangePin flag was lost");
});

Deno.test("session token format requires 32 bytes encoded as hex", () => {
  if (!isValidAppSessionToken("a".repeat(64))) throw new Error("Valid token rejected");
  if (isValidAppSessionToken("a".repeat(63))) throw new Error("Short token accepted");
  if (isValidAppSessionToken("g".repeat(64))) throw new Error("Non-hex token accepted");
});

Deno.test("session expiry must be a valid future timestamp", () => {
  const now = Date.parse("2026-01-01T00:00:00.000Z");
  if (!isAppSessionActive("2026-01-01T00:00:01.000Z", now)) throw new Error("Future session rejected");
  if (isAppSessionActive("2025-12-31T23:59:59.000Z", now)) throw new Error("Expired session accepted");
  if (isAppSessionActive("not-a-date", now)) throw new Error("Invalid date accepted");
  if (isAppSessionActive(null, now)) throw new Error("Missing expiry accepted");
});


Deno.test("linked Student Affairs sessions require the exact active parent app session", () => {
  const hash = "a".repeat(64);
  const now = Date.parse("2026-12-04T10:00:00.000Z");
  const linked = { app_session_hash: hash, principal_type: "teacher", principal_name: "Teacher A" };
  const appRecord: AppSessionRecord = {
    token_hash: hash,
    principal_type: "teacher",
    principal_name: "Teacher A",
    expires_at: "2026-12-04T11:00:00.000Z",
  };
  if (!isLinkedStudentAffairsSessionCurrent(linked, appRecord, { type: "teacher", name: "Teacher A" }, now)) {
    throw new Error("A valid linked app session was rejected");
  }
  if (isLinkedStudentAffairsSessionCurrent(linked, null, { type: "teacher", name: "Teacher A" }, now)) {
    throw new Error("A revoked or missing parent app session was accepted");
  }
  if (isLinkedStudentAffairsSessionCurrent(linked, appRecord, { type: "teacher", name: "Teacher B" }, now)) {
    throw new Error("A parent session for a different principal was accepted");
  }
  if (isLinkedStudentAffairsSessionCurrent(linked, appRecord, null, now)) {
    throw new Error("A deleted or invalid canonical principal was accepted");
  }
  if (isLinkedStudentAffairsSessionCurrent(
    linked,
    { ...appRecord, expires_at: "2026-12-04T09:59:59.000Z" },
    { type: "teacher", name: "Teacher A" },
    now,
  )) throw new Error("An expired parent app session was accepted");
  if (isLinkedStudentAffairsSessionCurrent(
    { ...linked, app_session_hash: "invalid" },
    appRecord,
    { type: "teacher", name: "Teacher A" },
    now,
  )) throw new Error("A malformed parent-session hash was accepted");
});

Deno.test("linked Additional Admin session preserves canonical reclassification", () => {
  const hash = "b".repeat(64);
  const appRecord: AppSessionRecord = {
    token_hash: hash,
    principal_type: "teacher",
    principal_name: "Additional Admin",
    expires_at: "2026-12-04T11:00:00.000Z",
  };
  const linked = {
    app_session_hash: hash,
    principal_type: "admin",
    principal_name: "Additional Admin",
  };
  if (!isLinkedStudentAffairsSessionCurrent(
    linked,
    appRecord,
    { type: "admin", name: "Additional Admin" },
    Date.parse("2026-12-04T10:00:00.000Z"),
  )) throw new Error("A valid teacher-to-Additional-Admin reclassification was rejected");
});

Deno.test("server session tokens are opaque 256-bit hex values and hash deterministically", async () => {
  const first = createAppSessionToken();
  const second = createAppSessionToken();
  if (!isValidAppSessionToken(first) || !isValidAppSessionToken(second)) throw new Error("Generated token has invalid shape");
  if (first === second) throw new Error("Session token collision");
  const digest = await hashAppSessionToken(first);
  if (!/^[a-f0-9]{64}$/.test(digest) || digest === first) throw new Error("Token digest is invalid");
  let rejected = false;
  try { await hashAppSessionToken("not-a-token"); } catch { rejected = true; }
  if (!rejected) throw new Error("Invalid token was hashed");
});

Deno.test("Bearer extraction rejects missing, malformed, and public-key-like values", () => {
  const token = "a".repeat(64);
  if (extractAppBearerToken("Bearer " + token) !== token) throw new Error("Valid bearer token rejected");
  if (extractAppBearerToken("bearer " + token.toUpperCase()) !== token) throw new Error("Case normalization failed");
  for (const value of [null, "", "Bearer anon-key", "Basic " + token, "Bearer " + token + " extra", "Bearer " + "g".repeat(64)]) {
    if (extractAppBearerToken(value) !== null) throw new Error("Malformed authorization header accepted");
  }
});


Deno.test("general app principal resolution preserves admin-custom-teacher precedence", async () => {
  const candidates = [
    { type: "teacher", name: "Teacher", hash: "teacher-hash", salt: "teacher-salt", permissions: { reports: true } },
    { type: "custom", name: "Custom", hash: "custom-hash", salt: "custom-salt", permissions: { custom: true } },
    { type: "admin", name: "Admin", hash: "admin-hash", salt: "admin-salt", permissions: { admin: true } },
  ];
  const resolved = await resolveAppPrincipal("1234", candidates, async (_pin, _salt, hash) => hash.endsWith("-hash"));
  if (resolved?.type !== "admin" || resolved.name !== "Admin") throw new Error("Legacy admin-first precedence changed");
});

Deno.test("general app principal resolution skips invalid candidates and never exposes verifier fields", async () => {
  const candidates = [
    { type: "visitor", name: "Unsupported", hash: "h", salt: "s" },
    { type: "custom", name: "Custom", hash: "h2", salt: "s2", permissions: { canEdit: true, nested: { pin_hash: "secret", visible: "yes" } } },
  ];
  const resolved = await resolveAppPrincipal("1234", candidates, async (_pin, _salt, hash) => hash === "h2");
  if (resolved?.type !== "custom" || resolved.permissions.canEdit !== true) throw new Error("Valid custom principal not resolved");
  if ("hash" in resolved || "salt" in resolved || "pin_hash" in resolved.permissions) throw new Error("Credential fields leaked");
});

Deno.test("general app principal resolution rejects malformed PIN and missing verifiers", async () => {
  let calls = 0;
  const candidates = [{ type: "teacher", name: "Teacher", hash: "h", salt: "s" }, { type: "teacher", name: "No verifier", hash: "", salt: "" }];
  const malformed = await resolveAppPrincipal("12x4", candidates, async () => { calls++; return true; });
  const missing = await resolveAppPrincipal("1234", candidates.slice(1), async () => { calls++; return true; });
  if (malformed !== null || missing !== null || calls !== 0) throw new Error("Invalid login input reached verifier");
});


Deno.test("general app session lifecycle stores only a digest and supports expiry/revocation", async () => {
  const records = new Map<string, AppSessionRecord>();
  const store: AppSessionStore = {
    async deleteExpired(beforeIso) {
      for (const [key, record] of records) if (Date.parse(record.expires_at) <= Date.parse(beforeIso)) records.delete(key);
    },
    async insert(record) {
      if (records.has(record.token_hash)) throw new Error("duplicate token digest");
      records.set(record.token_hash, record);
    },
    async findByTokenHash(tokenHash) { return records.get(tokenHash) || null; },
    async deleteByTokenHash(tokenHash) { records.delete(tokenHash); },
  };
  const now = Date.parse("2026-01-01T00:00:00.000Z");
  const issued = await issueAppSession(store, { type: "teacher", name: "Teacher A", permissions: { attendance: true }, mustChangePin: false }, now, 2);
  const saved = [...records.values()][0];
  if (!saved || saved.token_hash === issued.token || "token" in saved) throw new Error("Raw bearer token was stored");
  if (records.size !== 1) throw new Error("Session was not persisted");
  const active = await readAppSession(store, "Bearer " + issued.token, now + 1000);
  if (active?.principal.name !== "Teacher A" || active.principal.type !== "teacher") throw new Error("Valid general app session rejected");
  if (await readAppSession(store, "Bearer " + issued.token, now + 2 * 60 * 60 * 1000) !== null) throw new Error("Expired session accepted");
  if (!await revokeAppSession(store, "Bearer " + issued.token)) throw new Error("Valid session was not revoked");
  const remainingRecords = [...records.keys()].length;
  if (remainingRecords !== 0) throw new Error("Revoked session remains stored");
});

Deno.test("general app session refuses invalid identities and invalid TTLs", async () => {
  const store: AppSessionStore = {
    async deleteExpired() {},
    async insert() { throw new Error("Should not insert"); },
    async findByTokenHash() { return null; },
    async deleteByTokenHash() {},
  };
  let rejected = false;
  try { await issueAppSession(store, { type: "teacher", name: "", permissions: {}, mustChangePin: false }); } catch { rejected = true; }
  if (!rejected) throw new Error("Invalid principal accepted");
  rejected = false;
  try { await issueAppSession(store, { type: "admin", name: "Admin", permissions: {}, mustChangePin: false }, Date.now(), 48); } catch { rejected = true; }
  if (!rejected) throw new Error("Excessive TTL accepted");
});


Deno.test("additional admin elevation requires a separate explicit marker on a teacher", () => {
  if (!isAdditionalAdminTeacher({ role: "teacher", permissions: { admin: true, additionalAdmin: true } })) {
    throw new Error("Explicitly designated additional administrator was rejected");
  }
  if (isAdditionalAdminTeacher({ role: "teacher", permissions: { admin: true } })) {
    throw new Error("Admin permission alone must not elevate a teacher");
  }
  if (!isAdditionalAdminTeacher({ role: "teacher", permissions: { admin: false, additionalAdmin: true } })) {
    throw new Error("Dedicated additional-admin marker must work independently of the generic admin bit");
  }
  if (isAdditionalAdminTeacher({ role: "custom", permissions: { additionalAdmin: true } })) {
    throw new Error("Additional-admin marker must not elevate a custom principal");
  }
});


Deno.test("additional administrator uses the original teacher credential namespace", () => {
  const additionalAdmin = appCredentialLookupKey({
    type: "admin",
    credentialType: "teacher",
    name: "Tester1",
  });
  if (additionalAdmin !== "teacher|Tester1") {
    throw new Error("Elevated additional-admin role must not change the stored teacher credential key");
  }
  const generalAdmin = appCredentialLookupKey({
    type: "admin",
    name: "مدير النظام العام",
  });
  if (generalAdmin !== "admin|مدير النظام العام") {
    throw new Error("General administrator credential namespace changed");
  }
  const custom = appCredentialLookupKey({
    type: "custom",
    credentialType: "custom",
    name: "Custom User",
  });
  if (custom !== "custom|Custom User") throw new Error("Custom credential namespace changed");
});

Deno.test("general app principal resolution uses eight bounded PIN checks and preserves first-match precedence", async () => {
  const candidates = [
    { type: "teacher", name: "Teacher", hash: "teacher-match", salt: "s" },
    { type: "custom", name: "Custom", hash: "custom-match", salt: "s" },
    ...Array.from({ length: 16 }, (_, index) => ({
      type: "admin",
      name: `Admin ${index + 1}`,
      hash: `admin-${index + 1}`,
      salt: "s",
    })),
  ];
  let active = 0;
  let maximumActive = 0;
  const checked: string[] = [];
  const resolved = await resolveAppPrincipal("1234", candidates, async (_pin, _salt, hash) => {
    active++;
    maximumActive = Math.max(maximumActive, active);
    checked.push(hash);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active--;
    return hash === "admin-13" || hash === "custom-match" || hash === "teacher-match";
  });
  if (resolved?.type !== "admin" || resolved.name !== "Admin 13") {
    throw new Error("Bounded checks changed the legacy admin-first / first-match precedence");
  }
  if (maximumActive !== 8) throw new Error(`Expected exactly eight concurrent checks, got ${maximumActive}`);
  if (checked.length !== 16 || checked.some((hash) => !hash.startsWith("admin-"))) {
    throw new Error("Lower-priority credentials were checked after an administrator match");
  }
});


Deno.test("session issuance overlaps best-effort expired-session cleanup with the required insert", async () => {
  let cleanupStarted = false;
  let insertStarted = false;
  const store: AppSessionStore = {
    async deleteExpired() {
      cleanupStarted = true;
      await Promise.resolve();
      throw new Error("Expired-session cleanup is unavailable");
    },
    async insert() {
      insertStarted = true;
      if (!cleanupStarted) throw new Error("Session insert waited for cleanup to start");
    },
    async findByTokenHash() { return null; },
    async deleteByTokenHash() {},
  };
  const issued = await issueAppSession(
    store,
    { type: "teacher", name: "Teacher A", permissions: {}, mustChangePin: false },
    Date.parse("2026-01-01T00:00:00.000Z"),
  );
  if (!cleanupStarted || !insertStarted) throw new Error("Cleanup and insert did not both start");
  if (!isValidAppSessionToken(issued.token)) throw new Error("Cleanup failure prevented valid session issuance");
});

Deno.test("session issuance returns after the required insert without waiting for expiry cleanup", async () => {
  let releaseCleanup!: () => void;
  let cleanupStarted = false;
  let insertStarted = false;
  const cleanupGate = new Promise<void>((resolve) => { releaseCleanup = resolve; });
  const store: AppSessionStore = {
    async deleteExpired() {
      cleanupStarted = true;
      await cleanupGate;
    },
    async insert() {
      insertStarted = true;
    },
    async findByTokenHash() { return null; },
    async deleteByTokenHash() {},
  };
  const issued = await issueAppSession(
    store,
    { type: "teacher", name: "Teacher A", permissions: {}, mustChangePin: false },
    Date.parse("2026-01-01T00:00:00.000Z"),
  );
  if (!cleanupStarted || !insertStarted) throw new Error("Required session operations did not start");
  if (!isValidAppSessionToken(issued.token)) throw new Error("Valid session was not issued");
  releaseCleanup();
});

Deno.test("single-flight async loader performs one shared legacy-secret lookup for concurrent PIN checks", async () => {
  let calls = 0;
  const expected = { pbkdf2: "legacy-pepper", sha256: "legacy-hash-secret" };
  const load = createSingleFlightAsyncLoader(async () => {
    calls++;
    await Promise.resolve();
    return expected;
  });
  const [first, second, third, fourth] = await Promise.all([load(), load(), load(), load()]);
  if (calls !== 1) throw new Error(`Expected one legacy-secret lookup, got ${calls}`);
  if (first !== expected || second !== first || third !== first || fourth !== first) {
    throw new Error("Concurrent PIN checks did not share the same resolved secret value");
  }
});



Deno.test("an existing teacher session is reclassified when the canonical row becomes an Additional Admin", () => {
  const principal = projectStoredUserAppPrincipal("teacher", {
    name: "Additional Admin",
    role: "teacher",
    must_change_pin: true,
    permissions: {
      admin: true,
      additionalAdmin: true,
      studstats: true,
      additionalAdminOverrides: { studstats: false, security: false },
    },
  });
  if (!principal || principal.type !== "admin" || principal.adminScope !== "additional") {
    throw new Error("A stale teacher session was not reclassified as an Additional Admin");
  }
  if (principal.permissions.admin !== false || principal.permissions.studstats !== false ||
      principal.permissions.security !== false) {
    throw new Error("Additional Admin effective permissions or overrides were not applied");
  }
  if (principal.mustChangePin !== true) throw new Error("The existing PIN-change requirement was lost");
  if (hasDelegatedFullAdminAccess(principal)) throw new Error("An Additional Admin received delegated full-admin access");
});

Deno.test("a normal teacher keeps the teacher identity and explicit delegated-admin behavior", () => {
  const principal = projectStoredUserAppPrincipal("teacher", {
    name: "Delegated Teacher Admin",
    role: "teacher",
    permissions: { admin: true, studstats: false },
  });
  if (!principal || principal.type !== "teacher") throw new Error("A normal teacher was unexpectedly reclassified");
  if (!hasDelegatedFullAdminAccess(principal)) throw new Error("A delegated full administrator lost its explicit bypass");
});

Deno.test("custom users cannot be reclassified by an Additional Admin marker", () => {
  const principal = projectStoredUserAppPrincipal("custom", {
    name: "Custom User",
    role: "custom",
    permissions: { additionalAdmin: true, admin: true, studstats: true },
  });
  if (!principal || principal.type !== "custom" || principal.adminScope !== undefined) {
    throw new Error("A custom account was elevated by an Additional Admin marker");
  }
  if (hasDelegatedFullAdminAccess(principal)) throw new Error("A custom account received delegated full-admin access");
});

Deno.test("stored user principal projection rejects role changes that invalidate the session", () => {
  if (projectStoredUserAppPrincipal("teacher", { name: "Changed Role", role: "custom", permissions: {} }) !== null) {
    throw new Error("A teacher session survived a change to the custom role");
  }
  if (projectStoredUserAppPrincipal("custom", { name: "Changed Role", role: "teacher", permissions: {} }) !== null) {
    throw new Error("A custom session survived a change to the teacher role");
  }
  if (projectStoredUserAppPrincipal("admin", { name: "Admin", role: "teacher", permissions: {} }) !== null) {
    throw new Error("An unsupported stored principal type was accepted");
  }
});
