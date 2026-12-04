type ElevatedPrincipal = { type: string; name: string; permissions?: Record<string, unknown> | null; adminScope?: string };
type ActiveSession = { principal: { type: string; name: string } } | null;
type AdminElevationDependencies = {
  headers: HeadersInit;
  readSession(authorization: string | null): Promise<ActiveSession>;
  rateLimit(req: Request): Promise<{ key: string; blocked: boolean }>;
  verifyGeneralAdminPin(pin: string): Promise<ElevatedPrincipal | null>;
  failedLogin(key: string): Promise<void>;
  clearFailedLogin(key: string): Promise<void>;
  issueSession(principal: ElevatedPrincipal, now: number, ttlHours: number): Promise<{ token: string; expires_at: string }>;
  now?: () => number;
};
function response(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Verify the existing general-admin PIN and issue a separate 30-minute app
 * session. The caller's teacher session remains untouched; the returned
 * short-lived token is used only for operations that the UI exposes after
 * its temporary admin-PIN gate.
 */
export async function handleAdminPanelElevation(
  req: Request,
  body: unknown,
  deps: AdminElevationDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) return response(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);
  const pin = body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>).pin
    : null;
  if (typeof pin !== "string" || !/^[0-9]{4,10}$/.test(pin)) {
    return response(400, { error: "رمز المدير غير صالح." }, deps.headers);
  }
  const rate = await deps.rateLimit(req);
  if (rate.blocked) return response(429, { error: "محاولات كثيرة. حاول بعد 15 دقيقة." }, deps.headers);

  let principal: ElevatedPrincipal | null;
  try {
    principal = await deps.verifyGeneralAdminPin(pin);
  } catch {
    return response(500, { error: "تعذر التحقق من رمز المدير حالياً." }, deps.headers);
  }
  if (!principal || principal.type !== "admin" || principal.name !== "مدير النظام العام" ||
      (principal.adminScope !== undefined && principal.adminScope !== "general")) {
    await deps.failedLogin(rate.key);
    return response(401, { error: "رمز المدير غير صحيح." }, deps.headers);
  }

  const now = (deps.now || Date.now)();
  try {
    const [issued] = await Promise.all([
      deps.issueSession(principal, now, 0.5),
      deps.clearFailedLogin(rate.key),
    ]);
    if (!issued?.token || typeof issued.expires_at !== "string") {
      throw new Error("Invalid elevated session response");
    }
    return response(200, { ...issued, principal: { type: principal.type, name: principal.name } }, deps.headers);
  } catch {
    return response(500, { error: "تعذر إصدار الصلاحية الإدارية المؤقتة." }, deps.headers);
  }
}
