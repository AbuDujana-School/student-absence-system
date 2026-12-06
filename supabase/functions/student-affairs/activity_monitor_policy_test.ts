import { areNoticeIdsConfirmedDelivered, hasNoticeDeliveryConfirmation, isActivitySessionDeduplicationConflict, isConfirmedDeliveredNoticeBatch, omanActivityDateRange, omanTodayIsoDate } from "./activity_monitor_policy.ts";

Deno.test("Oman date filter includes the complete local calendar day", () => {
  const range = omanActivityDateRange("2026-11-23", "2026-11-23");
  if (range.startInclusive !== "2026-11-22T20:00:00.000Z") {
    throw new Error(`Unexpected Oman start boundary: ${range.startInclusive}`);
  }
  if (range.endExclusive !== "2026-11-23T20:00:00.000Z") {
    throw new Error(`Unexpected Oman end boundary: ${range.endExclusive}`);
  }
});

Deno.test("Oman date filter supports a multi-day inclusive range", () => {
  const range = omanActivityDateRange("2026-11-21", "2026-11-23");
  if (range.startInclusive !== "2026-11-20T20:00:00.000Z" ||
      range.endExclusive !== "2026-11-23T20:00:00.000Z") {
    throw new Error(`Unexpected multi-day range: ${JSON.stringify(range)}`);
  }
});

Deno.test("Oman today uses UTC+04 even when UTC is still on the previous date", () => {
  const today = omanTodayIsoDate(new Date("2026-11-22T21:30:00.000Z"));
  if (today !== "2026-11-23") throw new Error(`Unexpected Oman date: ${today}`);
});

Deno.test("official notice issuance requires an explicit boolean delivery confirmation", () => {
  if (!hasNoticeDeliveryConfirmation(true)) {
    throw new Error("An explicit true confirmation should be accepted");
  }
  for (const value of [false, undefined, null, 1, "true", "yes"]) {
    if (hasNoticeDeliveryConfirmation(value)) {
      throw new Error("Only the explicit boolean true may confirm delivery");
    }
  }
});

Deno.test("session activity insert ignores only this ledger's session/event unique conflict", () => {
  if (!isActivitySessionDeduplicationConflict({
    code: "23505",
    message: 'duplicate key value violates unique constraint "student_affairs_activity_events_session_type_uidx"',
  })) {
    throw new Error("A duplicate session/event pair must be treated as already recorded");
  }
  const unrelatedFailures = [
    { code: "23505", message: 'duplicate key value violates unique constraint "student_affairs_activity_events_pkey"' },
    { code: "23503", message: "foreign key violation" },
    { code: "23514", message: "check constraint violation" },
    { code: "42P01", message: "undefined table" },
    null,
    undefined,
  ];
  for (const error of unrelatedFailures) {
    if (isActivitySessionDeduplicationConflict(error)) {
      throw new Error("Only the ledger session/event unique conflict may be swallowed");
    }
  }
});

Deno.test("official print audit requires a non-empty fully delivered notice batch", () => {
  if (!isConfirmedDeliveredNoticeBatch([{ delivered: true }, { delivered: true }])) {
    throw new Error("A fully delivered batch should be eligible for an official print audit");
  }
});

Deno.test("official print audit rejects a batch with any undelivered notice", () => {
  if (isConfirmedDeliveredNoticeBatch([{ delivered: true }, { delivered: false }])) {
    throw new Error("A batch containing an undelivered notice must not be counted");
  }
});

Deno.test("official print audit rejects empty or unconfirmed batches", () => {
  if (isConfirmedDeliveredNoticeBatch([]) || isConfirmedDeliveredNoticeBatch([{}])) {
    throw new Error("Empty or unconfirmed batches must not be counted");
  }
});

Deno.test("historic official print is counted only when every referenced notice was delivered", () => {
  const delivered = new Map([["101", true], ["102", true]]);
  if (!areNoticeIdsConfirmedDelivered([101, "102"], delivered)) {
    throw new Error("A fully delivered historical batch should be retained");
  }
});

Deno.test("historic official print is excluded when any notice was not delivered or cannot be verified", () => {
  const delivered = new Map([["101", true], ["102", false]]);
  if (areNoticeIdsConfirmedDelivered([101, 102], delivered) ||
      areNoticeIdsConfirmedDelivered([101, 999], delivered)) {
    throw new Error("An unconfirmed historical batch must not be counted");
  }
});

Deno.test("historic official print is excluded when its notice ID metadata is missing", () => {
  const delivered = new Map([["101", true]]);
  if (areNoticeIdsConfirmedDelivered([], delivered) ||
      areNoticeIdsConfirmedDelivered(null, delivered)) {
    throw new Error("Missing notice IDs must fail closed");
  }
});
