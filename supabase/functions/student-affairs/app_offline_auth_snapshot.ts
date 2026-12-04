type QueryResult<T> = { data: T | null; error: unknown };

type OfflineAuthDatabase = {
  from(table: "teachers" | "school_settings"): any;
};

const SECRET_PERMISSION_KEY = /(pin|hash|salt|token|secret|password|credential|api.?key|private.?key)/i;

function cleanPermissions(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const output: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_PERMISSION_KEY.test(key)) continue;
    output[key] = nested && typeof nested === "object" && !Array.isArray(nested)
      ? cleanPermissions(nested)
      : Array.isArray(nested)
        ? nested.map((item) => item && typeof item === "object" && !Array.isArray(item)
          ? cleanPermissions(item) : item)
        : nested;
  }
  return output;
}

function isCredentialPair(hash: unknown, salt: unknown): boolean {
  return typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash) &&
    typeof salt === "string" && /^[a-f0-9]{32}$/i.test(salt);
}

/**
 * The legacy offline PIN fallback needs the same local credential snapshot it
 * used before the Data API hardening. This payload is available only after the
 * app-session gateway has authenticated the current principal. It is not a
 * generic table read and contains only the fields the legacy offline verifier
 * actually consumes. The publishable/anon REST endpoint never serves this data.
 */
export async function loadAppOfflineAuthSnapshot(db: OfflineAuthDatabase): Promise<{
  teachers: Array<Record<string, unknown>>;
  adminPin: { hash: string; salt: string } | null;
}> {
  const { data: teacherRows, error: teacherError } = await db.from("teachers")
    .select("name,role,pin_hash,pin_salt,permissions,must_change_pin")
    .in("role", ["teacher", "custom"])
    .order("name", { ascending: true })
    .limit(1000) as QueryResult<Array<Record<string, unknown>>>;

  if (teacherError || !Array.isArray(teacherRows) || teacherRows.length >= 1000) {
    throw new Error("Offline authentication snapshot could not be safely loaded");
  }

  const { data: settingsRow, error: settingsError } = await db.from("school_settings")
    .select("value")
    .eq("key", "admin_pin")
    .maybeSingle() as QueryResult<{ value?: unknown }>;

  if (settingsError) throw new Error("Offline administrator credential could not be safely loaded");

  const teachers = teacherRows
    .filter((row) => typeof row.name === "string" && row.name.trim().length > 0 &&
      (row.role === "teacher" || row.role === "custom"))
    .map((row) => {
      const validCredentials = isCredentialPair(row.pin_hash, row.pin_salt);
      return {
        name: String(row.name).trim(),
        role: row.role,
        pin_hash: validCredentials ? row.pin_hash : null,
        pin_salt: validCredentials ? row.pin_salt : null,
        permissions: cleanPermissions(row.permissions),
        must_change_pin: row.must_change_pin === true,
      };
    });

  const pinValue = settingsRow?.value && typeof settingsRow.value === "object" &&
    !Array.isArray(settingsRow.value) ? settingsRow.value as Record<string, unknown> : {};
  const adminPin = isCredentialPair(pinValue.hash, pinValue.salt)
    ? { hash: pinValue.hash as string, salt: pinValue.salt as string }
    : null;

  return { teachers, adminPin };
}
