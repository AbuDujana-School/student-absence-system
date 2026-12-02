import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { matchSystemTeacherName, type SystemTeacher } from "../timetable-management/timetable_import.ts";
import {
  buildLessonNotificationEvents,
  muscatWallTimeToIso,
  type LessonCell,
  type PeriodTiming,
} from "../lesson-notifications/policy.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CRON_SECRET = Deno.env.get("TEACHER_LESSON_CRON_SECRET") || "";
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "";
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function constantTimeEqual(left: string, right: string): boolean {
  if (!left || !right || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function muscatDateAndWeekday(now: Date): { date: string; weekday: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Muscat", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekday = new Intl.DateTimeFormat("ar-OM", {
    timeZone: "Asia/Muscat", weekday: "long",
  }).format(now);
  return { date: `${values.year}-${values.month}-${values.day}`, weekday };
}

function teacherIdentityKey(value: unknown): string {
  return String(value ?? "").normalize("NFKC").replace(/[\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي").replace(/ة/g, "ه")
    .replace(/\s+/g, "").trim();
}

function resolveLessonTeacherName(
  matchedName: unknown,
  sourceName: unknown,
  systemTeachers: SystemTeacher[],
): string | null {
  const storedKey = teacherIdentityKey(matchedName);
  if (storedKey) {
    const indexed = systemTeachers.filter((teacher) => teacherIdentityKey(teacher.name) === storedKey);
    // Normalization can collapse distinct Arabic spellings (for example ة/ه).
    // Never choose the first directory row when the normalized identity is not unique.
    if (indexed.length === 1) return indexed[0].name;
    if (indexed.length > 1) return null;
  }
  const source = String(sourceName || "").trim();
  if (!source) return null;
  return matchSystemTeacherName(source, systemTeachers).teacherName;
}
function periodTimingMap(value: unknown, periodCount: number): Record<string, PeriodTiming> {
  if (!Array.isArray(value) || ![7, 8].includes(periodCount)) return {};
  const result: Record<string, PeriodTiming> = {};
  for (let index = 0; index < Math.min(periodCount, value.length); index++) {
    const item = value[index] && typeof value[index] === "object"
      ? value[index] as Record<string, unknown>
      : {};
    result[String(index + 1)] = { start: item.start, end: item.end };
  }
  return result;
}

function clockMinutes(value: unknown): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value ?? "").trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function duePeriodNumbers(
  date: string,
  timings: Record<string, PeriodTiming>,
  now: Date,
  dueAfter: Date,
): number[] {
  const due = new Set<number>();
  for (const [periodText, rawTiming] of Object.entries(timings)) {
    const period = Number(periodText);
    const timing = typeof rawTiming === "string" ? { start: rawTiming } : rawTiming;
    const start = muscatWallTimeToIso(date, timing?.start);
    if (start) {
      const instant = Date.parse(start);
      if (instant <= now.getTime() && instant >= dueAfter.getTime()) due.add(period);
    }
    const end = clockMinutes(timing?.end);
    if (end !== null) {
      const reminder = end - 2;
      if (reminder >= 0) {
        const clock = String(Math.floor(reminder / 60)).padStart(2, "0") + ":" +
          String(reminder % 60).padStart(2, "0");
        const reminderIso = muscatWallTimeToIso(date, clock);
        if (reminderIso) {
          const instant = Date.parse(reminderIso);
          if (instant <= now.getTime() && instant >= dueAfter.getTime()) due.add(period);
        }
      }
    }
  }
  return [...due];
}

function formatMuscatClock(iso: string): string {
  const date = new Date(iso);
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Muscat", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(date);
  const [hourText, minute] = clock.split(":");
  const hour = Number(hourText);
  const suffix = hour < 12 ? "ص" : "م";
  const hour12 = hour % 12 || 12;
  return `${String(hour12).padStart(2, "0")}:${minute} ${suffix}`;
}

function notificationPayload(event: {
  event_id: string;
  period: number;
  kind: "start" | "ending_soon";
  scheduled_at: string;
  class_sections: unknown;
  subject?: string;
}) {
  const classes = Array.isArray(event.class_sections)
    ? event.class_sections.map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") {
        const row = item as Record<string, unknown>;
        return String(row.label ?? row.name ?? row.className ?? "").trim();
      }
      return "";
    }).filter(Boolean)
    : [];
  const classText = classes.length ? classes.join("، ") : "راجع جدولك";
  const subjectText = String(event.subject || "").trim();
  const subjectSuffix = subjectText ? ` • ${subjectText}` : "";
  const title = event.kind === "start"
    ? `بدأت الحصة ${["الأولى","الثانية","الثالثة","الرابعة","الخامسة","السادسة","السابعة","الثامنة"][event.period - 1] || event.period}`
    : `ينتهي وقت الحصة ${["الأولى","الثانية","الثالثة","الرابعة","الخامسة","السادسة","السابعة","الثامنة"][event.period - 1] || event.period} بعد دقيقتين`;
  const body = event.kind === "start"
    ? `الصف ${classText}${subjectSuffix} • ${formatMuscatClock(event.scheduled_at)}`
    : `تبقّت دقيقتان على نهاية الحصة • الصف ${classText}${subjectSuffix}`;
  return {
    title,
    body,
    tag: event.event_id.slice(0, 120),
    eventId: event.event_id,
    timestamp: Date.parse(event.scheduled_at),
    url: "./",
  };
}

function pushErrorStatus(error: unknown): number {
  if (error && typeof error === "object") {
    const value = (error as Record<string, unknown>).statusCode;
    return Number(value) || 0;
  }
  return 0;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: jsonHeaders });
  if (request.method !== "POST") return reply(405, { error: "Method not allowed." });
  if (!CRON_SECRET || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) {
    return reply(503, { error: "إعدادات إرسال إشعارات الحصص غير مكتملة." });
  }
  if (!constantTimeEqual(request.headers.get("x-cron-secret") || "", CRON_SECRET)) {
    return reply(401, { error: "Unauthorized." });
  }

  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    const now = new Date();
    const { date, weekday } = muscatDateAndWeekday(now);
    if (!["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"].includes(weekday)) {
      return reply(200, { ok: true, skipped: "weekend", date, weekday });
    }

    const [{ data: version, error: versionError }, { data: settings, error: settingsError }] = await Promise.all([
      db.from("timetable_weekly_versions").select("id,period_count").eq("status", "active").maybeSingle(),
      db.from("school_settings").select("value").eq("key", "duty_module").maybeSingle(),
    ]);
    if (versionError || settingsError) throw versionError || settingsError;
    if (!version) return reply(200, { ok: true, skipped: "no_active_timetable", date, weekday });

    const dutyModule = settings?.value && typeof settings.value === "object"
      ? settings.value as Record<string, unknown>
      : {};
    const timings = periodTimingMap(dutyModule.periods, Number(version.period_count || 7));
    if (!Object.keys(timings).length) {
      return reply(503, { error: "لم يتم العثور على أوقات حصص صالحة في إعدادات duty_module." });
    }

    // Most minutes have no lesson boundary. Check the eight configured times
    // first so we avoid scanning timetable and teacher rows on idle minutes.
    const dueAfter = new Date(now.getTime() - 180_000);
    const duePeriods = duePeriodNumbers(date, timings, now, dueAfter);
    if (!duePeriods.length) {
      return reply(200, { ok: true, skipped: "no_lesson_alert_due", date, weekday });
    }

    const { data: cells, error: cellsError } = await db.from("timetable_weekly_cells")
      .select("matched_teacher_name,teacher_source_name,weekday,period,cell_status,class_sections,subject")
      .eq("version_id", version.id)
      .eq("weekday", weekday)
      .eq("cell_status", "teaching")
      .in("period", duePeriods);
    if (cellsError) throw cellsError;
    if (!cells?.length) return reply(200, { ok: true, skipped: "no_assigned_teachers", date, weekday });

    // Use the same reviewed Arabic-name resolution rules as timetable-management.
    // Ambiguous or unresolved source names are deliberately excluded.
    const { data: teachers, error: teachersError } = await db.from("teachers")
      .select("name").eq("role", "teacher");
    if (teachersError) throw teachersError;
    const systemTeachers: SystemTeacher[] = (teachers || [])
      .map((row) => ({ name: String(row.name || "").trim() }))
      .filter((row) => row.name);
    const cellsByTeacher = new Map<string, LessonCell[]>();
    for (const cell of cells) {
      const name = resolveLessonTeacherName(cell.matched_teacher_name, cell.teacher_source_name, systemTeachers);
      if (!name) continue;
      const group = cellsByTeacher.get(name) || [];
      group.push(cell as LessonCell);
      cellsByTeacher.set(name, group);
    }
    if (!cellsByTeacher.size) return reply(200, { ok: true, skipped: "no_resolved_teachers", date, weekday });

    const dueEvents = [];
    for (const [teacherName, teacherCells] of cellsByTeacher) {
      const events = buildLessonNotificationEvents({
        teacherName, scheduleVersionId: String(version.id), date, weekday, cells: teacherCells, periodTimings: timings,
      });
      for (const event of events) {
        const scheduled = Date.parse(event.scheduledAt);
        if (scheduled <= now.getTime() && scheduled >= dueAfter.getTime()) dueEvents.push(event);
      }
    }

    if (dueEvents.length) {
      const eventRows = dueEvents.map((event) => ({
        event_id: event.id,
        schedule_version_id: String(version.id),
        teacher_name: event.teacherName,
        lesson_date: event.date,
        weekday: event.weekday,
        period: event.period,
        kind: event.kind,
        scheduled_at: event.scheduledAt,
        class_sections: event.classSections,
        subject: event.subject,
      }));
      const { error } = await db.from("teacher_lesson_notification_events")
        .upsert(eventRows, { onConflict: "event_id" });
      if (error) throw error;
    }

    // Only dispatch event IDs reconstructed from the currently active timetable
    // rows in this run. This suppresses pending events if a cell was edited or
    // removed after an earlier cron tick, even when the version ID stayed the same.
    if (!dueEvents.length) {
      return reply(200, { ok: true, date, weekday, dueEvents: 0, deliveries: 0 });
    }
    const currentEventIds = dueEvents.map((event) => event.id);
    const { data: dueRows, error: dueError } = await db.from("teacher_lesson_notification_events")
      .select("event_id,teacher_name,period,kind,scheduled_at,class_sections,subject")
      .eq("lesson_date", date)
      .eq("schedule_version_id", String(version.id))
      .in("event_id", currentEventIds)
      .eq("schedule_version_id", String(version.id))
      .gte("scheduled_at", dueAfter.toISOString())
      .lte("scheduled_at", now.toISOString());
    if (dueError) throw dueError;
    if (!dueRows?.length) return reply(200, { ok: true, date, weekday, dueEvents: dueEvents.length, deliveries: 0 });

    // Recheck the active version immediately before constructing the delivery batch.
    const { data: latestVersion, error: latestVersionError } = await db.from("timetable_weekly_versions")
      .select("id").eq("status", "active").maybeSingle();
    if (latestVersionError) throw latestVersionError;
    if (!latestVersion || String(latestVersion.id) !== String(version.id)) {
      return reply(200, { ok: true, skipped: "timetable_version_changed", date, weekday });
    }

    const names = [...new Set(dueRows.map((row) => row.teacher_name))];
    const { data: subscriptions, error: subscriptionsError } = await db.from("teacher_push_subscriptions")
      .select("teacher_name,endpoint,p256dh,auth")
      .in("teacher_name", names);
    if (subscriptionsError) throw subscriptionsError;
    if (!subscriptions?.length) return reply(200, { ok: true, date, weekday, dueEvents: dueRows.length, deliveries: 0 });

    const eventById = new Map(dueRows.map((event) => [event.event_id, event]));
    const subscriptionByTeacher = new Map<string, typeof subscriptions>();
    for (const subscription of subscriptions) {
      const list = subscriptionByTeacher.get(subscription.teacher_name) || [];
      list.push(subscription);
      subscriptionByTeacher.set(subscription.teacher_name, list);
    }

    const deliveryRows = [];
    for (const event of dueRows) {
      for (const subscription of subscriptionByTeacher.get(event.teacher_name) || []) {
        deliveryRows.push({ event_id: event.event_id, endpoint: subscription.endpoint });
      }
    }
    if (deliveryRows.length) {
      const { error } = await db.from("teacher_lesson_notification_deliveries")
        .upsert(deliveryRows, { onConflict: "event_id,endpoint", ignoreDuplicates: true });
      if (error) throw error;
    }

    // Recover expired leases. Exhausted deliveries are closed instead of
    // being re-queued indefinitely after repeated worker crashes.
    const { error: exhaustedLeaseError } = await db.from("teacher_lesson_notification_deliveries")
      .update({
        status: "failed",
        locked_until: null,
        last_error: "انتهت مهلة العامل بعد استنفاد محاولات الإرسال.",
        updated_at: now.toISOString(),
      })
      .eq("status", "sending")
      .gte("attempts", 3)
      .lt("locked_until", now.toISOString());
    if (exhaustedLeaseError) throw exhaustedLeaseError;

    const { error: recoverLeaseError } = await db.from("teacher_lesson_notification_deliveries")
      .update({ status: "pending", locked_until: null, updated_at: now.toISOString() })
      .eq("status", "sending")
      .lt("attempts", 3)
      .lt("locked_until", now.toISOString());
    if (recoverLeaseError) throw recoverLeaseError;

    const eventIds = dueRows.map((event) => event.event_id);
    const { data: pending, error: pendingError } = await db.from("teacher_lesson_notification_deliveries")
      .select("event_id,endpoint,status,attempts,retry_after")
      .in("event_id", eventIds)
      .eq("status", "pending")
      .lte("retry_after", now.toISOString())
      .limit(500);
    if (pendingError) throw pendingError;

    let sent = 0;
    let failed = 0;
    let skipped = 0;
    for (let offset = 0; offset < (pending || []).length; offset += 10) {
      await Promise.all((pending || []).slice(offset, offset + 10).map(async (delivery) => {
      const nextAttempt = Number(delivery.attempts || 0) + 1;
      const { data: claimed, error: claimError } = await db.from("teacher_lesson_notification_deliveries")
        .update({
          status: "sending",
          attempts: nextAttempt,
          locked_until: new Date(now.getTime() + 90_000).toISOString(),
          updated_at: now.toISOString(),
        })
        .eq("event_id", delivery.event_id)
        .eq("endpoint", delivery.endpoint)
        .eq("status", "pending")
        .lte("retry_after", now.toISOString())
        .select("event_id,endpoint")
        .maybeSingle();
      if (claimError) throw claimError;
      if (!claimed) { skipped++; return; }

      const event = eventById.get(delivery.event_id);
      const subscription = subscriptions.find((item) => item.endpoint === delivery.endpoint);
      if (!event || !subscription) {
        const { error: missingUpdateError } = await db.from("teacher_lesson_notification_deliveries")
          .update({ status: "failed", last_error: "Missing event or subscription", locked_until: null, updated_at: new Date().toISOString() })
          .eq("event_id", delivery.event_id).eq("endpoint", delivery.endpoint)
          .eq("status", "sending").eq("attempts", nextAttempt);
        if (missingUpdateError) console.error("Could not close missing delivery:", missingUpdateError.message);
        failed++;
        return;
      }

      // The subscription can be reassigned when a shared browser signs in
      // as another teacher. Revalidate its current owner and key pair immediately
      // before sending so a stale batch cannot notify the previous account.
      const { data: currentSubscription, error: currentSubscriptionError } = await db.from("teacher_push_subscriptions")
        .select("teacher_name,p256dh,auth").eq("endpoint", delivery.endpoint).maybeSingle();
      if (currentSubscriptionError) throw currentSubscriptionError;
      if (!currentSubscription ||
        currentSubscription.teacher_name !== subscription.teacher_name ||
        currentSubscription.p256dh !== subscription.p256dh ||
        currentSubscription.auth !== subscription.auth) {
        const { error: ownershipUpdateError } = await db.from("teacher_lesson_notification_deliveries")
          .update({
            status: "failed",
            locked_until: null,
            last_error: "Push endpoint ownership changed before delivery.",
            updated_at: new Date().toISOString(),
          })
          .eq("event_id", delivery.event_id).eq("endpoint", delivery.endpoint)
          .eq("status", "sending").eq("attempts", nextAttempt);
        if (ownershipUpdateError) console.error("Could not close reassigned endpoint delivery:", ownershipUpdateError.message);
        skipped++;
        return;
      }

      try {
        const payload = notificationPayload(event);
        await webpush.sendNotification({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        }, JSON.stringify(payload), { TTL: 300, urgency: "high" });
        const { data: markedSent, error: markSentError } = await db.from("teacher_lesson_notification_deliveries")
          .update({ status: "sent", sent_at: new Date().toISOString(), locked_until: null, last_error: null, updated_at: new Date().toISOString() })
          .eq("event_id", delivery.event_id).eq("endpoint", delivery.endpoint)
          .eq("status", "sending").eq("attempts", nextAttempt)
          .select("event_id").maybeSingle();
        if (markSentError || !markedSent) {
          // The push provider accepted the message, but this exact attempt did
          // not confirm its ledger transition. The attempt guard prevents an
          // expired worker from overwriting a newer worker's state. Recovery
          // may retry and duplicate this push (at-least-once semantics).
          console.error("Push accepted but delivery ledger update was not confirmed:", markSentError?.message || "attempt lease changed");
          failed++;
          return;
        }
        sent++;
      } catch (error) {
        const statusCode = pushErrorStatus(error);
        const message = error instanceof Error ? error.message.slice(0, 500) : "Push delivery failed";
        if (statusCode === 404 || statusCode === 410) {
          // Do not delete a newer registration that reclaimed the same endpoint
          // while this worker was sending with an older key pair.
          const { error: pruneError } = await db.from("teacher_push_subscriptions").delete()
            .eq("endpoint", delivery.endpoint)
            .eq("teacher_name", subscription.teacher_name)
            .eq("p256dh", subscription.p256dh).eq("auth", subscription.auth);
          if (pruneError) console.error("Could not prune expired push endpoint:", pruneError.message);
        }
        const exhausted = nextAttempt >= 3 || statusCode === 404 || statusCode === 410;
        const { error: retryUpdateError } = await db.from("teacher_lesson_notification_deliveries")
          .update({
            status: exhausted ? "failed" : "pending",
            retry_after: new Date(Date.now() + 60_000).toISOString(),
            locked_until: null,
            last_error: message,
            updated_at: new Date().toISOString(),
          })
          .eq("event_id", delivery.event_id).eq("endpoint", delivery.endpoint)
          .eq("status", "sending").eq("attempts", nextAttempt);
        if (retryUpdateError) console.error("Could not record push failure:", retryUpdateError.message);
        failed++;
      }
      }));
    }

    // Prune the operational ledger once per Muscat day, not on every minute tick.
    const localClock = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Muscat", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(now);
    if (localClock === "03:00") {
      await db.from("teacher_lesson_notification_events")
        .delete().lt("scheduled_at", new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString());
    }

    return reply(200, {
      ok: true, date, weekday, dueEvents: dueRows.length,
      deliveriesAttempted: (pending || []).length, sent, failed, skipped,
    });
  } catch (error) {
    console.error("Teacher lesson push dispatch failed:", error instanceof Error ? error.message : "unknown");
    return reply(500, { error: "تعذر تنفيذ دورة إرسال إشعارات الحصص." });
  }
});
