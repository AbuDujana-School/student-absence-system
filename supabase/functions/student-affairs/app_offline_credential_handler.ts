import {
  createAdminCredentialRevision,
  createOfflineCredentialRevision,
  isValidOfflineCredentialMaterial,
} from "./app_offline_credential_policy.ts";
import type { AppDataPrincipal } from "./app_data_gateway_policy.ts";

type OfflineCredentialPrincipal = AppDataPrincipal & {
  mustChangePin?: boolean;
};
type SessionIdentity = { principal: { type: string; name: string } } | null;
type OfflineCredentialDependencies = {
  db: { from(table: string): any };
  headers: HeadersInit;
  readSession(authorization: string | null): Promise<SessionIdentity>;
  currentPrincipal(type: string, name: string): Promise<OfflineCredentialPrincipal | null>;
};

function offlineCredentialReply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Return only the signed-in account's own offline PIN verifier. The caller cannot
 * supply a principal name or role; both are taken from the validated app session.
 */
export async function handleAppOfflineCredential(
  req: Request,
  deps: OfflineCredentialDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) return offlineCredentialReply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);

  const principal = await deps.currentPrincipal(session.principal.type, session.principal.name);
  if (!principal || principal.name !== session.principal.name) {
    return offlineCredentialReply(401, { error: "تعذر التحقق من الحساب الحالي." }, deps.headers);
  }

  let hash: unknown;
  let salt: unknown;
  let revision: string | null = null;
  let kind: "admin" | "teacher" | "custom";

  if (principal.type === "admin" && principal.adminScope === "general" &&
      principal.name === "مدير النظام العام") {
    kind = "admin";
    const { data, error } = await deps.db.from("school_settings")
      .select("value").eq("key", "admin_pin").maybeSingle();
    if (error) throw new Error("Offline credential lookup failed");
    const value = data?.value as Record<string, unknown> | null;
    hash = value?.hash;
    salt = value?.salt;
    revision = await createAdminCredentialRevision(value);
  } else {
    const role = principal.type === "custom" ? "custom" : "teacher";
    if (principal.type === "admin" && principal.adminScope !== "additional") {
      return offlineCredentialReply(403, { error: "نوع الحساب غير مدعوم للتخزين المحلي الآمن." }, deps.headers);
    }
    if (principal.type !== "admin" && principal.type !== "teacher" && principal.type !== "custom") {
      return offlineCredentialReply(403, { error: "نوع الحساب غير مدعوم للتخزين المحلي الآمن." }, deps.headers);
    }
    kind = role;
    const { data, error } = await deps.db.from("teachers")
      .select("name,role,pin_hash,pin_salt,permissions,must_change_pin")
      .eq("name", principal.name).eq("role", role).maybeSingle();
    if (error) throw new Error("Offline credential lookup failed");
    if (!data || data.name !== principal.name || data.role !== role ||
        (principal.type === "admin" && principal.adminScope === "additional" &&
          data.permissions?.additionalAdmin !== true)) {
      return offlineCredentialReply(404, { error: "بيانات الدخول المحلية غير متاحة لهذا الحساب." }, deps.headers);
    }
    hash = data.pin_hash;
    salt = data.pin_salt;
    revision = await createOfflineCredentialRevision({
      role: data.role,
      hash,
      salt,
      permissions: data.permissions,
      mustChangePin: data.must_change_pin === true,
    });
  }

  if (!isValidOfflineCredentialMaterial(hash, salt) || !revision) {
    return offlineCredentialReply(404, { error: "لا توجد بيانات اعتماد محلية صالحة لهذا الحساب." }, deps.headers);
  }

  return offlineCredentialReply(200, {
    credential: {
      kind,
      name: principal.name,
      hash: String(hash),
      salt: String(salt),
      permissions: principal.permissions || {},
      mustChangePin: principal.mustChangePin === true,
      isAdditionalAdmin: principal.type === "admin" && principal.adminScope === "additional",
      credential_revision: revision,
    },
  }, deps.headers);
}
