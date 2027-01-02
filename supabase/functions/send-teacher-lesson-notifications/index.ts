import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { matchSystemTeacherName, type SystemTeacher } from "../timetable-management/timetable_import.ts";
import {
  buildLessonNotificationEvents,
  buildLessonNotificationCopy,
  buildInitialLessonNotificationDeliveryRows,
  substitutionAssignmentsToLessonCells,
  hasTeacherRecordedAttendanceForPeriod,
  dueLessonNotificationPeriods,
  isLessonNotificationDeliveryForTeacher,
  isLessonNotificationEventWithinWindow,
  obsoleteLessonNotificationRetryIds,
  muscatWallTimeToIso,
  muscatDateAndWeekday,
  isMuscatSchoolDay,
  type LessonCell,
  type PeriodTiming,
} from "../lesson-notifications/policy.ts";

function safeErrorCode(error: unknown): string {
  const candidate = error && typeof error === "object" && "code" in error
    ? (error as { code?: unknown }).code
    : null;
  if (typeof candidate === "string" && /^[A-Z0-9_]{1,40}$/.test(candidate)) return candidate;
  if (typeof candidate === "number" && Number.isSafeInteger(candidate) && candidate >= 0 && candidate <= 999999) return String(candidate);
  const name = error instanceof Error ? error.name : "unknown_error";
  return /^[A-Za-z0-9_]{1,40}$/.test(name) ? name : "unknown_error";
}
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type LessonNotificationRuntimeConfig = {
  teacher_lesson_cron_secret: string;
  vapid_public_key: string;
  vapid_private_key: string;
  vapid_subject: string;
  notifications_enabled: boolean | null;
};

async function loadNotificationConfig(): Promise<LessonNotificationRuntimeConfig | null> {
  const { data, error } = await db.rpc("get_teacher_lesson_notification_config");
  if (error || !data || typeof data !== "object") return null;
  const config = data as Record<string, unknown>;
  const value = (name: string) => typeof config[name] === "string" ? String(config[name]).trim() : "";
  const result = {
    teacher_lesson_cron_secret: value("teacher_lesson_cron_secret"),
    vapid_public_key: value("vapid_public_key"),
    vapid_private_key: value("vapid_private_key"),
    vapid_subject: value("vapid_subject"),
    // Older deployed RPCs do not include the flag; null keeps the legacy
    // authenticated read fallback until the additive migration is deployed.
    notifications_enabled: typeof config.notifications_enabled === "boolean"
      ? config.notifications_enabled
      : null,
  };
  const requiredSecrets = [
    result.teacher_lesson_cron_secret,
    result.vapid_public_key,
    result.vapid_private_key,
    result.vapid_subject,
  ];
  return requiredSecrets.every(Boolean) ? result : null;
}

const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

async function closeObsoleteRetryDeliveries(eventIds: string[], now: Date): Promise<void> {
  if (!eventIds.length) return;
  const { error } = await db.from("teacher_lesson_notification_deliveries")
    .update({
      status: "failed", locked_until: null,
      last_error: "لم يعد الحدث مطابقاً لخلايا الجدول النشطة الحالية.",
      updated_at: now.toISOString(),
    })
    .eq("status", "pending").in("event_id", eventIds);
  if (error) throw error;
}

function constantTimeEqual(left: string, right: string): boolean {
  if (!left || !right || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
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
    result[String(index + 1)] = {
      start: item.start,
      end: item.end,
      durationMinutes: item.durationMinutes,
      duration_minutes: item.duration_minutes,
    };
  }
  return result;
}

function notificationPayload(event: {
  event_id: string;
  teacher_name: string;
  period: number;
  kind: "start" | "ending_soon";
  scheduled_at: string;
  class_sections: unknown;
  subject?: string;
  is_reserve?: boolean;
}) {
  const copy = buildLessonNotificationCopy({
    period: event.period,
    kind: event.kind,
    scheduledAt: event.scheduled_at,
    classSections: event.class_sections,
    subject: event.subject,
    isReserve: event.is_reserve === true,
  });
  return {
    title: copy.title,
    body: copy.body,
    tag: event.event_id.slice(0, 120),
    eventId: event.event_id,
    teacherName: event.teacher_name,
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

function pushErrorSummary(statusCode: number): string {
  if (Number.isSafeInteger(statusCode) && statusCode >= 100 && statusCode <= 599) {
    return `Push delivery failed (HTTP ${statusCode})`;
  }
  return "Push delivery failed";
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: jsonHeaders });
  if (request.method !== "POST") return reply(405, { error: "Method not allowed." });
  const notificationConfig = await loadNotificationConfig().catch(() => null);
  if (!notificationConfig) {
    return reply(503, { error: "إعدادات إرسال إشعارات الحصص غير مكتملة." });
  }
  if (!constantTimeEqual(
    request.headers.get("x-cron-secret") || "",
    notificationConfig.teacher_lesson_cron_secret,
  )) {
    return reply(401, { error: "Unauthorized." });
  }

  const now = new Date();
  const { date, weekday } = muscatDateAndWeekday(now);
  // Authenticate first, then stop on Friday/Saturday before any school-setting,
  // timetable, delivery-ledger or push-provider work.
  if (!isMuscatSchoolDay(now)) {
    return reply(200, { ok: true, skipped: "weekend", date, weekday });
  }

  try {
    if (notificationConfig.notifications_enabled === false) {
      return reply(200, { ok: true, skipped: "disabled_by_general_admin" });
    }
    if (notificationConfig.notifications_enabled === null) {
      // Backward compatibility while the new Vault RPC migration is not live.
      const { data: globalNotificationSetting, error: globalNotificationSettingError } = await db.from("school_settings")
        .select("value").eq("key", "teacher_lesson_notifications").maybeSingle();
      if (globalNotificationSettingError) throw globalNotificationSettingError;
      const globalNotificationValue = globalNotificationSetting?.value && typeof globalNotificationSetting.value === "object"
        ? globalNotificationSetting.value as Record<string, unknown>
        : {};
      if (globalNotificationValue.enabled === false) {
        return reply(200, { ok: true, skipped: "disabled_by_general_admin" });
      }
    }

    webpush.setVapidDetails(notificationConfig.vapid_subject, notificationConfig.vapid_public_key, notificationConfig.vapid_private_key);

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

    // New alerts use a 3-minute catch-up window. Retry candidates are
    // independently discovered for up to 10 minutes, then checked against
    // current timetable cells before any delivery is allowed.
    const dueAfter = new Date(now.getTime() - 180_000);
    const duePeriods = new Set(dueLessonNotificationPeriods(date, timings, now, dueAfter));

    // Recover expired leases before discovering retryable pending deliveries.
    const { error: exhaustedLeaseError } = await db.from("teacher_lesson_notification_deliveries")
      .update({
        status: "failed", locked_until: null,
        last_error: "انتهت مهلة العامل بعد استنفاد محاولات الإرسال.",
        updated_at: now.toISOString(),
      })
      .eq("status", "sending").gte("attempts", 3).lt("locked_until", now.toISOString());
    if (exhaustedLeaseError) throw exhaustedLeaseError;
    const { error: recoverLeaseError } = await db.from("teacher_lesson_notification_deliveries")
      .update({ status: "pending", locked_until: null, updated_at: now.toISOString() })
      .eq("status", "sending").lt("attempts", 3).lt("locked_until", now.toISOString());
    if (recoverLeaseError) throw recoverLeaseError;

    const { data: retryDeliveries, error: retryDeliveryError } = await db.from("teacher_lesson_notification_deliveries")
      .select("event_id").eq("status", "pending").lte("retry_after", now.toISOString())
      .order("retry_after", { ascending: true }).order("created_at", { ascending: true }).limit(500);
    if (retryDeliveryError) throw retryDeliveryError;
    const retryIds = [...new Set((retryDeliveries || []).map((row) => String(row.event_id)))];
    let retryEventRows: { event_id: string; period: number; scheduled_at: string }[] = [];
    if (retryIds.length) {
      const { data, error } = await db.from("teacher_lesson_notification_events")
        .select("event_id,period,scheduled_at,lesson_date,schedule_version_id")
        .in("event_id", retryIds);
      if (error) throw error;
      const ledgerRows = data || [];
      retryEventRows = ledgerRows.filter((row) =>
        row.lesson_date === date &&
        String(row.schedule_version_id) === String(version.id) &&
        isLessonNotificationEventWithinWindow(row.scheduled_at, now, 10 * 60_000)
      ) as typeof retryEventRows;
      const validRetryIds = new Set(retryEventRows.map((row) => row.event_id));
      const expiredRetryIds = retryIds.filter((eventId) => !validRetryIds.has(eventId));
      if (expiredRetryIds.length) {
        const { error: expireError } = await db.from("teacher_lesson_notification_deliveries")
          .update({
            status: "failed", locked_until: null,
            last_error: "انتهت صلاحية الحدث أو لم يعد تابعاً لنسخة الجدول النشطة.",
            updated_at: now.toISOString(),
          })
          .eq("status", "pending").in("event_id", expiredRetryIds);
        if (expireError) throw expireError;
      }
    }
    const retryEventIds = new Set(retryEventRows.map((row) => row.event_id));
    const candidatePeriods = new Set<number>([
      ...duePeriods,
      ...retryEventRows.map((row) => Number(row.period)).filter((period) => Number.isInteger(period) && period >= 1 && period <= 8),
    ]);
    if (!candidatePeriods.size) {
      return reply(200, { ok: true, skipped: "no_lesson_alert_or_retry_due", date, weekday });
    }

    const [
      { data: cells, error: cellsError },
      { data: reserveAssignments, error: reserveAssignmentsError },
    ] = await Promise.all([
      db.from("timetable_weekly_cells")
        .select("matched_teacher_name,teacher_source_name,weekday,period,cell_status,class_sections,subject")
        .eq("version_id", version.id).eq("weekday", weekday)
        .eq("cell_status", "teaching").in("period", [...candidatePeriods]),
      db.from("timetable_assignments")
        .select("version_id,teacher_name,assignment_type,weekday,period,status,assignment_date,class_sections,subject")
        .eq("version_id", version.id).eq("assignment_date", date).eq("weekday", weekday)
        .eq("assignment_type", "substitution").in("status", ["assigned", "confirmed"])
        .in("period", [...candidatePeriods]),
    ]);
    if (cellsError) throw cellsError;
    if (reserveAssignmentsError) throw reserveAssignmentsError;

    const reserveCells = substitutionAssignmentsToLessonCells(reserveAssignments || [], {
      date, weekday, scheduleVersionId: String(version.id),
    });
    const notificationCells = [...(cells || []), ...reserveCells];
    if (!notificationCells.length) {
      await closeObsoleteRetryDeliveries([...retryEventIds], now);
      return reply(200, { ok: true, skipped: "no_assigned_teachers", date, weekday });
    }

    // Use the same reviewed Arabic-name resolution rules as timetable-management.
    // Ambiguous or unresolved source names are deliberately excluded.
    const { data: teachers, error: teachersError } = await db.from("teachers")
      .select("name").eq("role", "teacher");
    if (teachersError) throw teachersError;
    const systemTeachers: SystemTeacher[] = (teachers || [])
      .map((row) => ({ name: String(row.name || "").trim() }))
      .filter((row) => row.name);
    const cellsByTeacher = new Map<string, LessonCell[]>();
    for (const cell of notificationCells) {
      const name = resolveLessonTeacherName(cell.matched_teacher_name, cell.teacher_source_name, systemTeachers);
      if (!name) continue;
      const group = cellsByTeacher.get(name) || [];
      // Canonicalize the matched field after the shared resolver has verified
      // the directory identity; policy construction then uses the exact name.
      group.push({ ...cell, matched_teacher_name: name } as LessonCell);
      cellsByTeacher.set(name, group);
    }
    if (!cellsByTeacher.size) {
      await closeObsoleteRetryDeliveries([...retryEventIds], now);
      return reply(200, { ok: true, skipped: "no_resolved_teachers", date, weekday });
    }

    const currentEvents = [];
    for (const [teacherName, teacherCells] of cellsByTeacher) {
      currentEvents.push(...buildLessonNotificationEvents({
        teacherName, scheduleVersionId: String(version.id), date, weekday, cells: teacherCells, periodTimings: timings,
      }));
    }
    // If a teacher, period, or teaching status changed within the same
    // schedule version, the old event ID is no longer reconstructed. Close
    // its pending deliveries instead of scanning the stale row every minute.
    const obsoleteRetryIds = obsoleteLessonNotificationRetryIds(
      [...retryEventIds], currentEvents,
    );
    await closeObsoleteRetryDeliveries(obsoleteRetryIds, now);

    const dueEventCandidates = currentEvents.filter((event) =>
      duePeriods.has(event.period) &&
      isLessonNotificationEventWithinWindow(event.scheduledAt, now, 180_000)
    );
    // A retry can outlive the initial 3-minute window, but only for 10 minutes
    // after its scheduled time and only while the same event exists in the
    // current active timetable reconstructed above.
    const dispatchEventCandidates = currentEvents.filter((event) =>
      isLessonNotificationEventWithinWindow(event.scheduledAt, now, 10 * 60_000) &&
      (duePeriods.has(event.period) || retryEventIds.has(event.id))
    );

    // The ending reminder is unnecessary once this teacher has saved even one
    // class attendance sheet in the same Muscat school day and lesson period.
    // The lookup intentionally does not filter by class_name: one class is enough.
    const reminderCandidates = dispatchEventCandidates.filter((event) => event.kind === "ending_soon");
    const recordedAttendanceRows: Array<{ date_str: string; teacher_name: string; period: number | string }> = [];
    if (reminderCandidates.length) {
      const reminderTeachers = [...new Set(reminderCandidates.map((event) => event.teacherName))];
      const reminderPeriods = [...new Set(reminderCandidates.map((event) => event.period))];
      const { data, error } = await db.from("attendance")
        .select("date_str,teacher_name,period")
        .eq("date_str", date)
        .in("teacher_name", reminderTeachers)
        .in("period", reminderPeriods);
      if (error) throw error;
      recordedAttendanceRows.push(...(data || []));
    }
    const suppressedReminderIds = new Set(reminderCandidates
      .filter((event) => hasTeacherRecordedAttendanceForPeriod(
        recordedAttendanceRows, date, event.teacherName, event.period,
      ))
      .map((event) => event.id));

    // Close older pending retries too, so a saved attendance sheet cannot leave
    // a reminder queued for another attempt later in the retry window.
    if (suppressedReminderIds.size) {
      const { error } = await db.from("teacher_lesson_notification_deliveries")
        .update({
          status: "failed",
          locked_until: null,
          last_error: "تم حفظ رصد الغياب للحصة؛ أُلغي تذكير نهاية الحصة.",
          updated_at: now.toISOString(),
        })
        .eq("status", "pending")
        .in("event_id", [...suppressedReminderIds]);
      if (error) throw error;
    }

    const dueEvents = dueEventCandidates.filter((event) => !suppressedReminderIds.has(event.id));
    const dispatchEvents = dispatchEventCandidates.filter((event) => !suppressedReminderIds.has(event.id));

    if (dispatchEvents.length) {
      // Refresh persisted event details from the current timetable for both
      // first deliveries and retries; this prevents stale class/subject text.
      const eventRows = dispatchEvents.map((event) => ({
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
    if (!dispatchEvents.length) {
      return reply(200, { ok: true, date, weekday, dueEvents: dueEvents.length, deliveries: 0 });
    }

    // Recheck the active version immediately before constructing the delivery batch.
    const { data: latestVersion, error: latestVersionError } = await db.from("timetable_weekly_versions")
      .select("id").eq("status", "active").maybeSingle();
    if (latestVersionError) throw latestVersionError;
    if (!latestVersion || String(latestVersion.id) !== String(version.id)) {
      return reply(200, { ok: true, skipped: "timetable_version_changed", date, weekday });
    }

    const names = [...new Set(dispatchEvents.map((event) => event.teacherName))];
    const { data: subscriptions, error: subscriptionsError } = await db.from("teacher_push_subscriptions")
      .select("teacher_name,endpoint,p256dh,auth")
      .in("teacher_name", names);
    if (subscriptionsError) throw subscriptionsError;
    const activeSubscriptions = subscriptions || [];

    const eventById = new Map(dispatchEvents.map((event) => [event.id, {
      event_id: event.id, teacher_name: event.teacherName, period: event.period, kind: event.kind,
      scheduled_at: event.scheduledAt, class_sections: event.classSections, subject: event.subject,
      is_reserve: event.isReserve,
    }]));
    // New deliveries use the dispatcher's captured "now" explicitly.
    // The database default is evaluated after that timestamp and would make
    // the same-cycle retry_after <= now filter defer delivery until next minute.
    const deliveryRows = buildInitialLessonNotificationDeliveryRows(
      dueEvents,
      activeSubscriptions,
      now,
    );
    if (deliveryRows.length) {
      const { error } = await db.from("teacher_lesson_notification_deliveries")
        .upsert(deliveryRows, { onConflict: "event_id,endpoint", ignoreDuplicates: true });
      if (error) throw error;
    }

    const eventIds = dispatchEvents.map((event) => event.id);
    const { data: pending, error: pendingError } = await db.from("teacher_lesson_notification_deliveries")
      .select("event_id,endpoint,status,attempts,retry_after")
      .in("event_id", eventIds)
      .eq("status", "pending")
      .lte("retry_after", now.toISOString())
      .order("retry_after", { ascending: true }).order("created_at", { ascending: true })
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
      const subscription = activeSubscriptions.find((item) =>
        item.endpoint === delivery.endpoint && !!event &&
        isLessonNotificationDeliveryForTeacher(event.teacher_name, item.teacher_name)
      );
      if (!event || !subscription) {
        const { error: missingUpdateError } = await db.from("teacher_lesson_notification_deliveries")
          .update({ status: "failed", last_error: "Missing event or subscription", locked_until: null, updated_at: new Date().toISOString() })
          .eq("event_id", delivery.event_id).eq("endpoint", delivery.endpoint)
          .eq("status", "sending").eq("attempts", nextAttempt);
        if (missingUpdateError) console.error("Could not close missing delivery:", safeErrorCode(missingUpdateError));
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
        if (ownershipUpdateError) console.error("Could not close reassigned endpoint delivery:", safeErrorCode(ownershipUpdateError));
        skipped++;
        return;
      }

      try {
        // Recheck immediately before the external Push call. This closes the
        // race where the teacher saves attendance after the bulk lookup above.
        if (event.kind === "ending_soon") {
          const { data: savedSheets, error: attendanceError } = await db.from("attendance")
            .select("record_key")
            .eq("date_str", date)
            .eq("teacher_name", event.teacher_name)
            .eq("period", event.period)
            .limit(1);
          if (attendanceError) throw attendanceError;
          if (savedSheets?.length) {
            const { error: suppressedUpdateError } = await db.from("teacher_lesson_notification_deliveries")
              .update({
                status: "failed",
                locked_until: null,
                last_error: "تم حفظ رصد الغياب للحصة قبل الإرسال؛ أُلغي التذكير.",
                updated_at: new Date().toISOString(),
              })
              .eq("event_id", delivery.event_id)
              .eq("endpoint", delivery.endpoint)
              .eq("status", "sending")
              .eq("attempts", nextAttempt);
            if (suppressedUpdateError) throw suppressedUpdateError;
            skipped++;
            return;
          }
        }
        const { data: latestGlobalSetting, error: latestGlobalSettingError } = await db.from("school_settings")
          .select("value").eq("key", "teacher_lesson_notifications").maybeSingle();
        if (latestGlobalSettingError) throw latestGlobalSettingError;
        const latestGlobalValue = latestGlobalSetting?.value && typeof latestGlobalSetting.value === "object"
          ? latestGlobalSetting.value as Record<string, unknown>
          : {};
        if (latestGlobalValue.enabled === false) {
          const { error: disabledUpdateError } = await db.from("teacher_lesson_notification_deliveries")
            .update({
              status: "failed", locked_until: null,
              last_error: "أوقف المدير العام التنبيهات قبل الإرسال.",
              updated_at: new Date().toISOString(),
            })
            .eq("event_id", delivery.event_id).eq("endpoint", delivery.endpoint)
            .eq("status", "sending").eq("attempts", nextAttempt);
          if (disabledUpdateError) throw disabledUpdateError;
          skipped++;
          return;
        }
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
          console.error("Push accepted but delivery ledger update was not confirmed:", safeErrorCode(markSentError));
          failed++;
          return;
        }
        sent++;
      } catch (error) {
        const statusCode = pushErrorStatus(error);
        const message = pushErrorSummary(statusCode);
        if (statusCode === 404 || statusCode === 410) {
          // Do not delete a newer registration that reclaimed the same endpoint
          // while this worker was sending with an older key pair.
          const { error: pruneError } = await db.from("teacher_push_subscriptions").delete()
            .eq("endpoint", delivery.endpoint)
            .eq("teacher_name", subscription.teacher_name)
            .eq("p256dh", subscription.p256dh).eq("auth", subscription.auth);
          if (pruneError) console.error("Could not prune expired push endpoint:", safeErrorCode(pruneError));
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
        if (retryUpdateError) console.error("Could not record push failure:", safeErrorCode(retryUpdateError));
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
      ok: true, date, weekday, dueEvents: dueEvents.length, retryEligibleEvents: dispatchEvents.length,
      deliveriesAttempted: (pending || []).length, sent, failed, skipped,
    });
  } catch (error) {
    console.error("Teacher lesson push dispatch failed:", safeErrorCode(error));
    return reply(500, { error: "تعذر تنفيذ دورة إرسال إشعارات الحصص." });
  }
});
