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

function validSubscription(value: unknown): value is {
  endpoint: string; keys: { p256dh: string; auth: string };
} {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  const keys = item.keys && typeof item.keys === "object" ? item.keys as Record<string, unknown> : {};
  try {
    const endpoint = new URL(String(item.endpoint || ""));
    return endpoint.protocol === "https:" && isTrustedPushEndpoint(endpoint) &&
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

    if (action === "public_key") {
      if (!VAPID_PUBLIC_KEY) return reply(503, { error: "إعداد مفتاح الإشعارات غير مكتمل." });
      return reply(200, { publicKey: VAPID_PUBLIC_KEY });
    }

    if (action === "subscribe") {
      if (!validSubscription(body?.subscription)) return reply(400, { error: "بيانات اشتراك الإشعارات غير صالحة." });
      const subscription = body.subscription;
      // A Push endpoint is a capability URL. Use INSERT, never an upsert
      // that could reassign ownership in a race between two teachers.
      const subscriptionRow = {
        teacher_name: teacherName,
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        user_agent: String(request.headers.get("user-agent") || "").slice(0, 500),
        updated_at: new Date().toISOString(),
        last_seen_at: new Date().toISOString(),
      };
      const { error: insertError } = await db.from("teacher_push_subscriptions").insert(subscriptionRow);
      if (insertError) {
        // A duplicate endpoint is acceptable only if it already belongs to this
        // same teacher. The unique index serializes competing first registrations.
        const { data: existingOwner, error: ownerError } = await db.from("teacher_push_subscriptions")
          .select("teacher_name").eq("endpoint", subscription.endpoint).maybeSingle();
        if (ownerError) return reply(500, { error: "تعذر التحقق من اشتراك الإشعارات." });
        if (!existingOwner || existingOwner.teacher_name !== teacherName) {
          return reply(409, { error: "هذا الجهاز مرتبط بحساب آخر. ألغِ الاشتراك السابق أولاً." });
        }
        const { error: updateError } = await db.from("teacher_push_subscriptions")
          .update({
            p256dh: subscription.keys.p256dh,
            auth: subscription.keys.auth,
            user_agent: subscriptionRow.user_agent,
            updated_at: subscriptionRow.updated_at,
            last_seen_at: subscriptionRow.last_seen_at,
          })
          .eq("endpoint", subscription.endpoint).eq("teacher_name", teacherName);
        if (updateError) return reply(500, { error: "تعذر تحديث اشتراك الإشعارات." });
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
