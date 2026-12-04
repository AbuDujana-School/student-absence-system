import { buildAdditionalAdminPermissions, isAdditionalAdminTeacher } from "../_shared/admin_principal_policy.ts";

export type AppPrincipalType = "admin" | "teacher" | "custom";
export type AppAdminScope = "general" | "additional";

export function inferAppAdminScope(type: unknown, name: unknown): AppAdminScope | undefined {
  if (type !== "admin") return undefined;
  return name === "مدير النظام العام" ? "general" : "additional";
}

export interface AppPrincipalInput {
  type: unknown;
  name: unknown;
  permissions?: unknown;
  adminScope?: unknown;
  mustChangePin?: unknown;
}

export interface AppPrincipal {
  type: AppPrincipalType;
  name: string;
  permissions: Record<string, unknown>;
  adminScope?: AppAdminScope;
  mustChangePin: boolean;
}

const SECRET_FIELD = /(pin|hash|salt|token|secret|password|credential|api.?key|private.?key)/i;

export function isValidAppPin(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{4,10}$/.test(value);
}

function removeSecretFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(removeSecretFields);
  if (!value || typeof value !== "object") return value;
  const clean: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (!SECRET_FIELD.test(key)) clean[key] = removeSecretFields(nested);
  }
  return clean;
}

export function projectAppPrincipal(input: AppPrincipalInput): AppPrincipal | null {
  const type = input.type;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if ((type !== "admin" && type !== "teacher" && type !== "custom") || !name) return null;
  const source = input.permissions && typeof input.permissions === "object" && !Array.isArray(input.permissions)
    ? input.permissions
    : {};
  const permissions = removeSecretFields(source) as Record<string, unknown>;
  // Scope is derived from the canonical server-side administrator identity;
  // never trust a caller-supplied scope to elevate an additional administrator.
  const adminScope = inferAppAdminScope(type, name);
  return { type, name, permissions, ...(adminScope ? { adminScope } : {}), mustChangePin: input.mustChangePin === true };
}

/** Rebuild a teacher/custom principal from the current database row, not stale session role data. */
export function projectStoredUserAppPrincipal(
  sessionType: unknown,
  record: {
    name?: unknown;
    role?: unknown;
    permissions?: unknown;
    must_change_pin?: unknown;
  } | null | undefined,
): AppPrincipal | null {
  if (!record || typeof record !== "object" ||
      (sessionType !== "teacher" && sessionType !== "custom")) return null;
  if (sessionType === "custom" ? record.role !== "custom" : record.role === "custom") return null;

  const storedPermissions = record.permissions && typeof record.permissions === "object" && !Array.isArray(record.permissions)
    ? record.permissions as Record<string, unknown>
    : {};
  const mustChangePin = record.must_change_pin === true || storedPermissions.mustChangePin === true;

  // A teacher may have been designated as an Additional Admin after this app
  // session was issued. Reclassify from the canonical row and apply overrides
  // before any endpoint evaluates administrative privileges.
  if (sessionType === "teacher" && isAdditionalAdminTeacher(record)) {
    return projectAppPrincipal({
      type: "admin",
      name: record.name,
      permissions: buildAdditionalAdminPermissions(record),
      mustChangePin,
    });
  }

  return projectAppPrincipal({
    type: sessionType,
    name: record.name,
    permissions: storedPermissions,
    mustChangePin,
  });
}

/** Generic delegated-admin grants must never elevate an Additional Admin marker. */
export function hasDelegatedFullAdminAccess(principal: {
  type?: unknown;
  permissions?: Record<string, unknown> | null;
} | null | undefined): boolean {
  return principal?.type === "teacher" &&
    principal.permissions?.admin === true &&
    principal.permissions?.additionalAdmin !== true;
}

export function isValidAppSessionToken(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
}

export function isAppSessionActive(expiresAt: unknown, now = Date.now()): boolean {
  if (typeof expiresAt !== "string") return false;
  const expiry = Date.parse(expiresAt);
  return Number.isFinite(expiry) && expiry > now;
}


/** Create an opaque 256-bit bearer token. Store only its SHA-256 digest server-side. */
export function createAppSessionToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Hash a validated bearer token before looking it up in a session store. */
export async function hashAppSessionToken(token: unknown): Promise<string> {
  if (!isValidAppSessionToken(token)) throw new TypeError("Invalid application session token");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Accept only a single well-formed Bearer token; never treat the public API key as a session. */
export function extractAppBearerToken(header: unknown): string | null {
  if (typeof header !== "string") return null;
  const match = /^Bearer ([a-f0-9]{64})$/i.exec(header.trim());
  return match ? match[1].toLowerCase() : null;
}


export interface AppLoginCandidate extends AppPrincipalInput {
  /** The stored credential namespace can differ from the effective session role.
   * Additional administrators authenticate against their original teacher record. */
  credentialType?: "teacher" | "custom";
  hash: unknown;
  salt: unknown;
}

/** Resolve the credential row using its storage identity, not an elevated session role. */
export function appCredentialLookupKey(candidate: Pick<AppLoginCandidate, "type" | "name" | "credentialType">): string {
  const credentialType = candidate.credentialType || candidate.type;
  const name = typeof candidate.name === "string" ? candidate.name.trim() : "";
  return `${String(credentialType)}|${name}`;
}

/** Share one in-flight asynchronous secret/config lookup across concurrent verifications. */
export function createSingleFlightAsyncLoader<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    if (!pending) pending = load();
    return pending;
  };
}

/**
 * Resolve an application identity without coupling it to Student Affairs access.
 * Candidate order is normalized to the legacy login precedence: admin, custom, teacher.
 * The caller supplies the server-side credential verifier; raw credentials never leave this module.
 */
const MAX_CONCURRENT_PIN_CHECKS = 8;

/**
 * Resolve an application identity without coupling it to Student Affairs authorization.
 * Candidate order is normalized to the legacy login precedence: admin, custom, teacher.
 * Credential checks run in small bounded batches to avoid serial PBKDF2 delays while
 * preserving candidate order and the existing first-match precedence.
 */
export async function resolveAppPrincipal(
  pin: unknown,
  candidates: AppLoginCandidate[],
  verify: (pin: string, salt: string, hash: string) => Promise<boolean>,
): Promise<AppPrincipal | null> {
  if (!isValidAppPin(pin) || !Array.isArray(candidates)) return null;
  const priority: Record<AppPrincipalType, number> = { admin: 0, custom: 1, teacher: 2 };
  const ordered = candidates
    .filter((candidate) =>
      (candidate.type === "admin" || candidate.type === "custom" || candidate.type === "teacher") &&
      typeof candidate.name === "string" && candidate.name.trim() !== "" &&
      typeof candidate.hash === "string" && candidate.hash.length > 0 &&
      typeof candidate.salt === "string" && candidate.salt.length > 0
    )
    .slice()
    .sort((a, b) => priority[a.type as AppPrincipalType] - priority[b.type as AppPrincipalType]);

  for (const type of ["admin", "custom", "teacher"] as const) {
    const group = ordered.filter((candidate) => candidate.type === type);
    for (let offset = 0; offset < group.length; offset += MAX_CONCURRENT_PIN_CHECKS) {
      const batch = group.slice(offset, offset + MAX_CONCURRENT_PIN_CHECKS);
      const results = await Promise.allSettled(
        batch.map((candidate) => verify(pin, candidate.salt as string, candidate.hash as string)),
      );
      // Evaluate results in the original candidate order. An error before a
      // matching candidate still fails closed; errors after the first match
      // cannot override a credential that the legacy sequential flow accepted.
      for (let index = 0; index < results.length; index++) {
        const result = results[index];
        if (result.status === "rejected") throw result.reason;
        if (result.value) return projectAppPrincipal(batch[index]);
      }
    }
  }
  return null;
}


export interface AppSessionRecord {
  token_hash: string;
  principal_type: AppPrincipalType;
  principal_name: string;
  expires_at: string;
}

/**
 * A Student Affairs bridge session created from the general app must remain
 * bound to that exact, active parent session. Legacy standalone Student Affairs
 * PIN sessions have no app_session_hash and are intentionally handled separately.
 */
export function isLinkedStudentAffairsSessionCurrent(
  linkedSession: { app_session_hash?: unknown; principal_type?: unknown; principal_name?: unknown },
  appSession: AppSessionRecord | null,
  currentPrincipal: { type?: unknown; name?: unknown } | null,
  now = Date.now(),
): boolean {
  const linkedHash = linkedSession.app_session_hash;
  if (typeof linkedHash !== "string" || !/^[a-f0-9]{64}$/i.test(linkedHash) ||
      !appSession || !/^[a-f0-9]{64}$/.test(appSession.token_hash) ||
      appSession.token_hash !== linkedHash.toLowerCase() ||
      !isAppSessionActive(appSession.expires_at, now)) return false;

  return !!currentPrincipal &&
    currentPrincipal.type === linkedSession.principal_type &&
    currentPrincipal.name === linkedSession.principal_name;
}

export interface AppSessionStore {
  deleteExpired(beforeIso: string): Promise<void>;
  insert(record: AppSessionRecord): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<AppSessionRecord | null>;
  deleteByTokenHash(tokenHash: string): Promise<void>;
}

export interface ActiveAppSession {
  tokenHash: string;
  principal: { type: AppPrincipalType; name: string };
  expiresAt: string;
}

/** Issue an app-only session. Store only the token digest, never the bearer token. */
export async function issueAppSession(
  store: AppSessionStore,
  principal: AppPrincipal,
  now = Date.now(),
  ttlHours = 8,
): Promise<{ token: string; expires_at: string }> {
  if (!projectAppPrincipal(principal) || !Number.isFinite(now) || !Number.isFinite(ttlHours) || ttlHours <= 0 || ttlHours > 24) {
    throw new TypeError("Invalid application session parameters");
  }
  const token = createAppSessionToken();
  const tokenHash = await hashAppSessionToken(token);
  const expiresAt = new Date(now + ttlHours * 60 * 60 * 1000).toISOString();
  // Expired-session cleanup is maintenance only: readAppSession rejects expired
  // records independently. Start cleanup alongside the required insert so a
  // cleanup round-trip cannot be added serially to every successful login.
  // Cleanup failures must not prevent a valid session from being issued.
  // Cleanup is housekeeping only: expired sessions are rejected by
  // readAppSession even while old rows await deletion. Never delay login on it.
  // Catch failures here so a background cleanup rejection cannot become unhandled.
  void store.deleteExpired(new Date(now).toISOString()).catch(() => undefined);
  await store.insert({
    token_hash: tokenHash,
    principal_type: principal.type,
    principal_name: principal.name,
    expires_at: expiresAt,
  });
  return { token, expires_at: expiresAt };
}

/** Validate a general-app bearer session without applying Student Affairs authorization. */
export async function readAppSession(
  store: AppSessionStore,
  authorization: unknown,
  now = Date.now(),
): Promise<ActiveAppSession | null> {
  const token = extractAppBearerToken(authorization);
  if (!token || !Number.isFinite(now)) return null;
  const tokenHash = await hashAppSessionToken(token);
  const record = await store.findByTokenHash(tokenHash);
  if (!record || !isAppSessionActive(record.expires_at, now)) return null;
  const principal = projectAppPrincipal({ type: record.principal_type, name: record.principal_name, adminScope: inferAppAdminScope(record.principal_type, record.principal_name) });
  if (!principal) return null;
  return { tokenHash, principal: { type: principal.type, name: principal.name }, expiresAt: record.expires_at };
}

/** Revoke exactly the session represented by the supplied bearer header. */
export async function revokeAppSession(store: AppSessionStore, authorization: unknown): Promise<boolean> {
  const token = extractAppBearerToken(authorization);
  if (!token) return false;
  await store.deleteByTokenHash(await hashAppSessionToken(token));
  return true;
}
