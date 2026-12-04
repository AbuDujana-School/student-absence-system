export type OfflineCredentialRevisionInput = {
  role?: unknown;
  hash?: unknown;
  salt?: unknown;
  permissions?: unknown;
  mustChangePin?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function isValidOfflineCredentialMaterial(hash: unknown, salt: unknown): hash is string {
  return typeof hash === "string" && /^[a-f0-9]{64,128}$/i.test(hash) &&
    typeof salt === "string" && /^[a-f0-9]{16,128}$/i.test(salt);
}

/**
 * Produce a comparison-only fingerprint for a locally cached offline verifier.
 * The PIN hash and salt are inputs only; neither is returned to the directory.
 * A permission or role change also rotates the fingerprint and invalidates stale
 * offline authorizations on that device.
 */
export async function createOfflineCredentialRevision(
  input: OfflineCredentialRevisionInput,
): Promise<string | null> {
  if (!isValidOfflineCredentialMaterial(input.hash, input.salt)) return null;
  const permissions = isRecord(input.permissions) ? input.permissions : {};
  const payload = JSON.stringify([
    typeof input.role === "string" ? input.role : "",
    input.hash.toLowerCase(),
    String(input.salt).toLowerCase(),
    permissions,
    input.mustChangePin === true,
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createAdminCredentialRevision(value: unknown): Promise<string | null> {
  if (!isRecord(value)) return null;
  return await createOfflineCredentialRevision({
    role: "admin",
    hash: value.hash,
    salt: value.salt,
  });
}
