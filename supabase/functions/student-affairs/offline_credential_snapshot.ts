type OfflineCredentialSession = {
  principal: { type: string; name: string };
} | null;

type OfflineCredentialDependencies = {
  headers: HeadersInit;
  db: { from(table: string): any };
  readSession(authorization: string | null): Promise<OfflineCredentialSession>;
};

function credentialReply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

const NESTED_SECRET_KEY = /(pin|hash|salt|token|secret|password|credential|api.?key|private.?key)/i;

function cleanOfflineValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanOfflineValue);
  if (!value || typeof value !== "object") return value;
  const clean: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (key === "mustChangePin" || key === "must_change_pin" || !NESTED_SECRET_KEY.test(key)) {
      clean[key] = cleanOfflineValue(nested);
    }
  }
  return clean;
}

function cleanOfflinePermissions(value: unknown): Record<string, unknown> {
  const clean = cleanOfflineValue(value);
  return clean && typeof clean === "object" && !Array.isArray(clean)
    ? clean as Record<string, unknown>
    : {};
}

/**
 * The legacy offline PIN flow needs local verifiers to let each existing account
 * authenticate while the network is unavailable. Keep this compatibility snapshot
 * behind a freshly revalidated opaque app session; never expose it from the generic
 * school-data gateway or an anonymous PostgREST request.
 */
export async function handleAppOfflineCredentialSnapshot(
  req: Request,
  body: unknown,
  deps: OfflineCredentialDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) return credentialReply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);

  const kind = body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>).kind
    : null;

  if (kind === "teachers") {
    const { data, error } = await deps.db.from("teachers")
      .select("name,role,pin_hash,pin_salt,permissions,must_change_pin")
      .order("name", { ascending: true });
    if (error || !Array.isArray(data)) {
      return credentialReply(500, { error: "تعذر تحميل تحقق الدخول المحلي." }, deps.headers);
    }
    const rows = data.filter((row: any) =>
      row && typeof row.name === "string" && row.name.trim() &&
      (row.role === null || row.role === undefined || row.role === "teacher" || row.role === "custom")
    ).map((row: any) => ({
      name: row.name,
      role: row.role === "custom" ? "custom" : "teacher",
      pin_hash: typeof row.pin_hash === "string" ? row.pin_hash : null,
      pin_salt: typeof row.pin_salt === "string" ? row.pin_salt : null,
      permissions: cleanOfflinePermissions(row.permissions),
      must_change_pin: row.must_change_pin === true,
    }));
    return credentialReply(200, { rows }, deps.headers);
  }

  if (kind === "admin_pin") {
    const { data, error } = await deps.db.from("school_settings")
      .select("value").eq("key", "admin_pin").maybeSingle();
    if (error) return credentialReply(500, { error: "تعذر تحميل تحقق دخول المدير." }, deps.headers);
    const value = data?.value;
    const record = value && typeof value === "object" && !Array.isArray(value)
      ? (typeof value.hash === "string" && typeof value.salt === "string"
        ? { hash: value.hash, salt: value.salt }
        : typeof value.pin === "string" ? { pin: value.pin } : null)
      : typeof value === "string" ? { pin: value } : null;
    return credentialReply(200, { record }, deps.headers);
  }

  return credentialReply(400, { error: "نوع لقطة الاعتماد غير مدعوم." }, deps.headers);
}
