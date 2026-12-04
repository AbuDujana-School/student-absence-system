import { canReadStudentAffairsActivity, omanActivityDateRange, omanTodayIsoDate } from "./activity_monitor_policy.ts";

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

 
Deno.test("general administrator keeps the privileged activity-monitor bypass", () => {
  if (!canReadStudentAffairsActivity({ type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: { studstats: false } })) throw new Error("General administrator access was removed");
});

Deno.test("Additional Admin activity access follows effective studstats and attendance permissions", () => {
  const base = { type: "admin", adminScope: "additional" as const, name: "Additional", permissions: { studstats: true, attendance: true } };
  if (!canReadStudentAffairsActivity(base)) throw new Error("Enabled effective studstats permission was denied");
  if (canReadStudentAffairsActivity({ ...base, permissions: { ...base.permissions, studstats: false } })) throw new Error("Disabled studstats was bypassed");
  if (canReadStudentAffairsActivity({ ...base, permissions: { ...base.permissions, attendance: false } })) throw new Error("Disabled attendance dependency was bypassed");
});

Deno.test("delegated full administrator keeps privileged access but ordinary teachers need explicit permission", () => {
  if (!canReadStudentAffairsActivity({ type: "teacher", name: "Delegated", permissions: { admin: true, studstats: false } })) throw new Error("Delegated full administrator lost access");
  if (canReadStudentAffairsActivity({ type: "teacher", name: "Teacher", permissions: { studstats: false, attendance: true } })) throw new Error("Ordinary teacher without studstats was allowed");
  if (!canReadStudentAffairsActivity({ type: "teacher", name: "Teacher", permissions: { studstats: true, attendance: true } })) throw new Error("Ordinary teacher with permission was denied");
});
