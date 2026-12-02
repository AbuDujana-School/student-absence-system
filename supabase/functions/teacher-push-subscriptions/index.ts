import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { readAppSession } from "../student-affairs/app_auth_policy.ts";
import { createSupabaseAppSessionStore, type AppSessionDatabaseClient } from "../student-affairs/app_session_store.ts";
import { isAdditionalAdminTeacher } from "../_shared/admin_principal_policy.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const appSessionStore = createSupabaseAppSessionStore(db as unknown as AppSessionDatabaseClient);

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

async function resolveTeacher(authorization: string | null): Promise<string | null> {
  const session = await readAppSession(appSessionStore, authorization);
  if (!session) return null;
  const { type, name } = session.principal;
  // General administrator and non-teacher custom accounts do not receive
  // teacher lesson notifications. Delegated admins are allowed only when
  // their underlying teacher record explicitly carries additionalAdmin.
  if (type === "admin" && name === "مدير النظام العام") return null;
  const { data: teacher, error } = await db.from("teachers")
    .select("name,role,permissions").eq("name", name).maybeSingle();
  if (error || !teacher || teacher.name !== name || !["teacher", "custom"].includes(String(teacher.role))) return null;
  if (type === "admin" && (teacher.role !== "teacher" || !isAdditionalAdminTeacher(teacher))) return null;
  if (type === "teacher" && teacher.role !== "teacher") return null;
  if (type === "custom" && teacher.role !== "custom") return null;
  return name;
}

function isTrustedPushEndpoint(endpoint: URL): boolean {
  const host = endpoint.hostname.toLowerCase();
  return host === "fcm.googleapis.com" ||
    host.endsWith(".fcm.googleapis.com") ||
    host === "updates.push.services.mozilla.com" ||
    host.endsWith(".push.services.mozilla.com") ||
    host === "web.push.apple.com" ||
    host.endsWith(".notify.windows.com");
}

function validPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const endpoint = new URL(value);
    return endpoint.protocol === "https:" && isTrustedPushEndpoint(endpoint);
  } catch {
    return false;
  }
}

function validSubscription(value: unknown): value is {
  endpoint: string; keys: { p256dh: string; auth: string };
} {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  const keys = item.keys && typeof item.keys === "object" ? item.keys as Record<string, unknown> : {};
  return validPushEndpoint(item.endpoint) &&
    typeof keys.p256dh === "string" && keys.p256dh.length >= 20 &&
    typeof keys.auth === "string" && keys.auth.length >= 8;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return reply(405, { error: "Method not allowed." });
  try {
    const teacherName = await resolveTeacher(request.headers.get("authorization"));
    if (!teacherName) return reply(401, { error: "جلسة المعلم غير صالحة أو انتهت." });

    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const action = String(body?.action || "");
    if (action === "history") {
      const todayParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit",
      }).formatToParts(new Date());
      const dateParts = Object.fromEntries(todayParts.map((part) => [part.type, part.value]));
      const today = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
      const { data: events, error: eventsError } = await db.from("teacher_lesson_notification_events")
        .select("event_id,period,kind,scheduled_at,class_sections,subject")
        .eq("teacher_name", teacherName).eq("lesson_date", today)
        .order("scheduled_at", { ascending: false }).limit(30);
      if (eventsError) return reply(500, { error: "تعذر تحميل سجل الإشعارات." });
      if (!events?.length) return reply(200, { ok: true, date: today, items: [] });
      const { data: deliveries, error: deliveryError } = await db.from("teacher_lesson_notification_deliveries")
        .select("event_id").in("event_id", events.map((item) => item.event_id)).eq("status", "sent");
      if (deliveryError) return reply(500, { error: "تعذر تحميل سجل الإشعارات." });
      const sentIds = new Set((deliveries || []).map((item) => item.event_id));
      return reply(200, {
        ok: true,
        date: today,
        items: events.filter((item) => sentIds.has(item.event_id)),
      });
    }

    if (action === "status") {
      const endpoint = body?.endpoint;
      if (!validPushEndpoint(endpoint)) return reply(400, { error: "عنوان الاشتراك غير صالح." });
      const { data: registration, error } = await db.from("teacher_push_subscriptions")
        .select("teacher_name").eq("endpoint", endpoint).maybeSingle();
      if (error) return reply(500, { error: "تعذر التحقق من حالة الاشتراك." });
      return reply(200, {
        ok: true,
        registeredForCurrentTeacher: registration?.teacher_name === teacherName,
        registeredToAnotherTeacher: !!registration && registration.teacher_name !== teacherName,
      });
    }

    if (action === "public_key") {
      if (!VAPID_PUBLIC_KEY) return reply(503, { error: "إعداد مفتاح الإشعارات غير مكتمل." });
      return reply(200, { publicKey: VAPID_PUBLIC_KEY });
    }

    if (action === "subscribe") {
      if (!validSubscription(body?.subscription)) return reply(400, { error: "بيانات اشتراك الإشعارات غير صالحة." });
      const subscription = body.subscription;
      // Registration is an explicit, user-initiated action from the currently
      // authenticated teacher. A browser Push endpoint is device-scoped, not
      // account-scoped; atomically transfer ownership when a shared device
      // switches teacher accounts instead of leaving the endpoint bound to the
      // previous account. The sender rechecks ownership immediately before push.
      const subscriptionRow = {
        teacher_name: teacherName,
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        user_agent: String(request.headers.get("user-agent") || "").slice(0, 500),
        updated_at: new Date().toISOString(),
        last_seen_at: new Date().toISOString(),
      };
      const { error: subscriptionError } = await db.from("teacher_push_subscriptions")
        .upsert(subscriptionRow, { onConflict: "endpoint" });
      if (subscriptionError) return reply(500, { error: "تعذر تسجيل اشتراك الإشعارات." });
      return reply(200, { ok: true });
    }

    if (action === "unsubscribe") {
      const endpoint = body?.endpoint;
      if (!validPushEndpoint(endpoint)) return reply(400, { error: "عنوان الاشتراك غير صالح." });
      const { data: removed, error } = await db.from("teacher_push_subscriptions")
        .delete().eq("teacher_name", teacherName).eq("endpoint", endpoint)
        .select("endpoint").maybeSingle();
      if (error) return reply(500, { error: "تعذر إلغاء اشتراك الإشعارات." });
      if (!removed) {
        // Ownership may have changed after the client checked status. In that
        // case, fail closed so the browser does not unsubscribe another
        // teacher's newly claimed endpoint.
        const { data: currentRegistration, error: statusError } = await db.from("teacher_push_subscriptions")
          .select("teacher_name").eq("endpoint", endpoint).maybeSingle();
        if (statusError) return reply(500, { error: "تعذر التحقق من ملكية الاشتراك أثناء الإلغاء." });
        if (currentRegistration && currentRegistration.teacher_name !== teacherName) {
          return reply(409, { error: "انتقلت ملكية هذا الجهاز إلى حساب معلم آخر؛ لم يتم إيقاف اشتراكه." });
        }
      }
      return reply(200, { ok: true, unsubscribed: !!removed });
    }

    return reply(400, { error: "Unsupported action." });
  } catch (error) {
    console.error("Teacher push subscription request failed:", error instanceof Error ? error.message : "unknown");
    return reply(500, { error: "حدث خطأ داخلي في خدمة الإشعارات." });
  }
});
