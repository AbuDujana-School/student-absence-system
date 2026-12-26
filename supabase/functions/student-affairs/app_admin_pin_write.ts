type AdminPinSession = {
  principal: {
    type: string;
    name: string;
    adminScope?: "general" | "additional";
  };
} | null;

type AdminPinWriteDependencies = {
  readSession(authorization: string | null): Promise<AdminPinSession>;
  db: { from(table: string): any };
  headers: HeadersInit;
};

function reply(status: number, body: Record<string, unknown>, headers: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Dedicated, session-authorized write for the General System Administrator PIN.
 * The generic school-settings writer intentionally cannot write admin_pin.
 */
export async function handleAdminPinWrite(
  req: Request,
  body: any,
  deps: AdminPinWriteDependencies,
): Promise<Response> {
  const session = await deps.readSession(req.headers.get("authorization"));
  if (!session) {
    return reply(401, { error: "انتهت الجلسة. أعد تسجيل الدخول." }, deps.headers);
  }

  const principal = session.principal;
  if (principal.type !== "admin" ||
      principal.adminScope !== "general" ||
      principal.name !== "مدير النظام العام") {
    return reply(403, { error: "تغيير رمز مدير النظام العام متاح للحساب العام فقط." }, deps.headers);
  }

  const pinHash = typeof body?.pin_hash === "string" ? body.pin_hash.toLowerCase() : "";
  const pinSalt = typeof body?.pin_salt === "string" ? body.pin_salt.toLowerCase() : "";
  if (!/^[a-f0-9]{64,128}$/.test(pinHash) || !/^[a-f0-9]{16,128}$/.test(pinSalt)) {
    return reply(400, { error: "بيانات رمز الدخول الجديد غير صالحة." }, deps.headers);
  }

  try {
    const { error } = await deps.db.from("school_settings").upsert({
      key: "admin_pin",
      value: { hash: pinHash, salt: pinSalt },
    }, { onConflict: "key" });
    if (error) {
      console.error("General administrator PIN update failed", { code: error.code || null });
      return reply(500, { error: "تعذر حفظ رمز مدير النظام العام حالياً." }, deps.headers);
    }
    return reply(200, { ok: true }, deps.headers);
  } catch (error) {
    console.error("General administrator PIN update failed", {
      code: (error as any)?.code || null,
    });
    return reply(500, { error: "تعذر حفظ رمز مدير النظام العام حالياً." }, deps.headers);
  }
}
