import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { readAppSession } from "../student-affairs/app_auth_policy.ts";
import { createSupabaseAppSessionStore, type AppSessionDatabaseClient } from "../student-affairs/app_session_store.ts";
import { isAdditionalAdminTeacher } from "../_shared/admin_principal_policy.ts";
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

import {
  isAllowedPushEndpoint,
  isEligibleLessonNotificationPrincipal,
} from "../lesson-notifications/policy.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const appSessionStore = createSupabaseAppSessionStore(db as unknown as AppSessionDatabaseClient);

type LessonPushConfig = {
  vapid_public_key: string;
  vapid_private_key: string;
  vapid_subject: string;
};

async function loadLessonPushConfig(): Promise<LessonPushConfig | null> {
  const { data, error } = await db.rpc("get_teacher_lesson_notification_config");
  if (error || !data || typeof data !== "object") return null;
  const config = data as Record<string, unknown>;
  const value = (key: string) => typeof config[key] === "string" ? String(config[key]).trim() : "";
  const result = {
    vapid_public_key: value("vapid_public_key"),
    vapid_private_key: value("vapid_private_key"),
    vapid_subject: value("vapid_subject"),
  };
  return Object.values(result).every(Boolean) ? result : null;
}

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-app-session",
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
  if (error || !teacher || teacher.name !== name) return null;
  const delegatedAdmin = type === "admin" && isAdditionalAdminTeacher(teacher);
  if (!isEligibleLessonNotificationPrincipal(type, String(teacher.role), delegatedAdmin)) return null;
  return name;
}

function validPushKeys(value: unknown): value is { p256dh: string; auth: string } {
  if (!value || typeof value !== "object") return false;
  const keys = value as Record<string, unknown>;
  const validKey = (key: unknown, minimum: number): key is string =>
    typeof key === "string" &&
    key.length >= minimum && key.length <= 256 &&
    /^[A-Za-z0-9_-]+={0,2}$/.test(key);
  return validKey(keys.p256dh, 20) && validKey(keys.auth, 8);
}

function validSubscription(value: unknown): value is {
  endpoint: string; keys: { p256dh: string; auth: string };
} {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return isAllowedPushEndpoint(item.endpoint) && validPushKeys(item.keys);
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return reply(405, { error: "Method not allowed." });
  try {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const action = String(body?.action || "");

    if (action === "admin_get_notification_control" || action === "admin_set_notification_control") {
      const adminSession = await readAppSession(appSessionStore, request.headers.get("x-app-session"));
      const isGeneralAdmin = adminSession?.principal?.type === "admin" &&
        adminSession.principal.name === "مدير النظام العام";
      if (!isGeneralAdmin) return reply(403, { error: "هذه العملية متاحة لمدير النظام العام فقط." });

      if (action === "admin_set_notification_control") {
        if (typeof body?.enabled !== "boolean") return reply(400, { error: "حالة التشغيل غير صالحة." });
        const { error: saveError } = await db.from("school_settings").upsert({
          key: "teacher_lesson_notifications",
          value: { enabled: body.enabled, updated_at: new Date().toISOString() },
        }, { onConflict: "key" });
        if (saveError) return reply(500, { error: "تعذر حفظ إعداد التنبيهات المركزي." });
        return reply(200, { ok: true, enabled: body.enabled });
      }

      const { data: setting, error: settingError } = await db.from("school_settings")
        .select("value").eq("key", "teacher_lesson_notifications").maybeSingle();
      if (settingError) return reply(500, { error: "تعذر قراءة إعداد التنبيهات المركزي." });
      const value = setting?.value && typeof setting.value === "object"
        ? setting.value as Record<string, unknown>
        : {};
      return reply(200, { ok: true, enabled: value.enabled !== false });
    }

    const teacherName = await resolveTeacher(request.headers.get("x-app-session"));
    if (!teacherName) return reply(401, { error: "جلسة المعلم غير صالحة أو انتهت." });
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
      if (!isAllowedPushEndpoint(endpoint)) return reply(400, { error: "عنوان الاشتراك غير صالح." });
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
      const config = await loadLessonPushConfig();
      if (!config) return reply(503, { error: "إعداد مفتاح الإشعارات غير مكتمل." });
      return reply(200, { publicKey: config.vapid_public_key });
    }

    // A teacher can send a one-off test only to a Push endpoint already
    // registered to their own authenticated account. No schedule or ledger
    // rows are created by this diagnostic action.
    if (action === "test_push") {
      const endpoint = body?.endpoint;
      if (!isAllowedPushEndpoint(endpoint)) return reply(400, { error: "عنوان اشتراك هذا الجهاز غير صالح." });
      const { data: subscription, error: subscriptionError } = await db.from("teacher_push_subscriptions")
        .select("endpoint,p256dh,auth").eq("teacher_name", teacherName).eq("endpoint", endpoint).maybeSingle();
      if (subscriptionError) return reply(500, { error: "تعذر التحقق من اشتراك هذا الجهاز." });
      if (!subscription) return reply(404, { error: "هذا الجهاز غير مسجل لحسابك. فعّل الإشعارات أولاً." });
      const config = await loadLessonPushConfig();
      if (!config) return reply(503, { error: "إعداد مفاتيح Push غير مكتمل على الخادم." });
      webpush.setVapidDetails(config.vapid_subject, config.vapid_public_key, config.vapid_private_key);
      const delaySeconds = 90;
      const endpointSnapshot = {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      };
      const payload = JSON.stringify({
        title: "اختبار إشعارات الحصص",
        body: "هذا إشعار تجريبي مؤجل. إذا ظهر بعد إغلاق التطبيق، فإن إشعارات الخلفية تعمل على هاتفك.",
        tag: "teacher-lesson-push-test-" + crypto.randomUUID(),
        teacherName,
        timestamp: Date.now() + delaySeconds * 1000,
        url: "./",
      });
      // Keep the delayed send on the server runtime, independent of the app page.
      // waitUntil allows the client to close the PWA after receiving this acknowledgement.
      EdgeRuntime.waitUntil((async () => {
        await new Promise((resolve) => setTimeout(resolve, delaySeconds * 1000));
        try {
          await webpush.sendNotification(endpointSnapshot, payload, { TTL: 300, urgency: "high" });
        } catch (error) {
          const statusCode = error && typeof error === "object"
            ? Number((error as Record<string, unknown>).statusCode) || 0
            : 0;
          console.error("Delayed teacher Push diagnostic failed:", statusCode || "unknown");
          if (statusCode === 404 || statusCode === 410) {
            await db.from("teacher_push_subscriptions").delete()
              .eq("teacher_name", teacherName).eq("endpoint", endpointSnapshot.endpoint);
          }
        }
      })());
      return reply(202, { ok: true, accepted: true, scheduled: true, delaySeconds });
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
      return reply(403, { error: "إيقاف اشتراك التنبيهات من حساب المعلم غير متاح؛ يتحكم مدير النظام العام في التنبيهات مركزياً." });
      const endpoint = body?.endpoint;
      if (!isAllowedPushEndpoint(endpoint)) return reply(400, { error: "عنوان الاشتراك غير صالح." });
      const suppliedKeys = body?.keys;
      if (!validPushKeys(suppliedKeys)) return reply(400, { error: "مفاتيح الاشتراك غير صالحة." });
      const keys = suppliedKeys;
      const { data: removed, error } = await db.from("teacher_push_subscriptions")
        .delete().eq("teacher_name", teacherName).eq("endpoint", endpoint)
        .eq("p256dh", keys.p256dh).eq("auth", keys.auth)
        .select("endpoint").maybeSingle();
      if (error) return reply(500, { error: "تعذر إلغاء اشتراك الإشعارات." });
      if (!removed) {
        // Fail closed if ownership OR key material changed after the client
        // checked status. A stale tab must not unsubscribe a newer registration.
        const { data: currentRegistration, error: statusError } = await db.from("teacher_push_subscriptions")
          .select("teacher_name,p256dh,auth").eq("endpoint", endpoint).maybeSingle();
        if (statusError) return reply(500, { error: "تعذر التحقق من ملكية الاشتراك أثناء الإلغاء." });
        if (currentRegistration && (
          currentRegistration.teacher_name !== teacherName ||
          currentRegistration.p256dh !== keys.p256dh ||
          currentRegistration.auth !== keys.auth
        )) {
          return reply(409, { error: "تغيّرت ملكية الجهاز أو بيانات اشتراكه؛ حدّث الحالة ثم أعد المحاولة." });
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
