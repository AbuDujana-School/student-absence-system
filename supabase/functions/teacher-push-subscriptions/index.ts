import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "600",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers });
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function resolveTeacher(authorization: string | null): Promise<string | null> {
  const match = /^Bearer\\s+([a-f0-9]{64})$/i.exec(String(authorization || "").trim());
  if (!match) return null;
  const tokenHash = await hashToken(match[1].toLowerCase());
  const now = new Date().toISOString();
  const { data: session, error: sessionError } = await db.from("app_sessions")
    .select("principal_type,principal_name,expires_at")
    .eq("token_hash", tokenHash).gt("expires_at", now).maybeSingle();
  if (sessionError || !session || !["teacher", "admin"].includes(String(session.principal_type))) return null;
  const name = String(session.principal_name || "").trim();
  if (!name || name === "مدير النظام العام" ||
      typeof session.expires_at !== "string" || Date.parse(session.expires_at) <= Date.now()) return null;
  const { data: teacher, error } = await db.from("teachers")
    .select("name,role,permissions").eq("name", name).maybeSingle();
  if (error || !teacher || teacher.name !== name || teacher.role !== "teacher") return null;
  // Additional administrators are still teacher accounts with a delegated
  // admin session. The general system administrator is intentionally excluded.
  if (session.principal_type === "admin" && teacher.permissions?.additionalAdmin !== true) return null;
  return name;
}

function validSubscription(value: unknown): value is {
  endpoint: string; keys: { p256dh: string; auth: string };
} {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  const keys = item.keys && typeof item.keys === "object" ? item.keys as Record<string, unknown> : {};
  try {
    const endpoint = new URL(String(item.endpoint || ""));
    return endpoint.protocol === "https:" &&
      typeof keys.p256dh === "string" && keys.p256dh.length >= 20 &&
      typeof keys.auth === "string" && keys.auth.length >= 8 &&
      String(item.endpoint).length <= 2048;
  } catch {
    return false;
  }
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return reply(405, { error: "Method not allowed." });
  try {
    const teacherName = await resolveTeacher(request.headers.get("authorization"));
    if (!teacherName) return reply(401, { error: "جلسة المعلم غير صالحة أو انتهت." });

    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const action = String(body?.action || "");
    if (action === "public_key") {
      if (!VAPID_PUBLIC_KEY) return reply(503, { error: "إعداد مفتاح الإشعارات غير مكتمل." });
      return reply(200, { publicKey: VAPID_PUBLIC_KEY });
    }

    if (action === "subscribe") {
      if (!validSubscription(body?.subscription)) return reply(400, { error: "بيانات اشتراك الإشعارات غير صالحة." });
      const subscription = body.subscription;
      // A Push endpoint is a capability URL. Never let another teacher claim
      // an endpoint already bound to a different authenticated teacher.
      const { data: existingOwner, error: ownerError } = await db.from("teacher_push_subscriptions")
        .select("teacher_name").eq("endpoint", subscription.endpoint).maybeSingle();
      if (ownerError) return reply(500, { error: "تعذر التحقق من اشتراك الإشعارات." });
      if (existingOwner && existingOwner.teacher_name !== teacherName) {
        return reply(409, { error: "هذا الجهاز مرتبط بحساب آخر. ألغِ الاشتراك السابق أولاً." });
      }
      const { error } = await db.from("teacher_push_subscriptions").upsert({
        teacher_name: teacherName,
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        user_agent: String(request.headers.get("user-agent") || "").slice(0, 500),
        updated_at: new Date().toISOString(),
        last_seen_at: new Date().toISOString(),
      }, { onConflict: "endpoint" });
      if (error) {
        console.error("Push subscription save failed:", error.message);
        return reply(500, { error: "تعذر حفظ اشتراك الإشعارات." });
      }
      return reply(200, { ok: true });
    }

    if (action === "unsubscribe") {
      const endpoint = String(body?.endpoint || "");
      if (!endpoint || endpoint.length > 2048) return reply(400, { error: "عنوان الاشتراك غير صالح." });
      const { error } = await db.from("teacher_push_subscriptions")
        .delete().eq("teacher_name", teacherName).eq("endpoint", endpoint);
      if (error) return reply(500, { error: "تعذر إلغاء اشتراك الإشعارات." });
      return reply(200, { ok: true });
    }

    return reply(400, { error: "Unsupported action." });
  } catch (error) {
    console.error("Teacher push subscription request failed:", error instanceof Error ? error.message : "unknown");
    return reply(500, { error: "حدث خطأ داخلي في خدمة الإشعارات." });
  }
});
