import { canReadStudentAffairsActivity, omanActivityDateRange, omanTodayIsoDate } from "./activity_monitor_policy.ts";
import { buildAdditionalAdminPermissions } from "../_shared/admin_principal_policy.ts";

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


Deno.test("additional administrator cannot read activity monitor when effective studstats is disabled", () => {
  const permissions = buildAdditionalAdminPermissions({
    role: "teacher",
    permissions: { additionalAdmin: true, additionalAdminOverrides: { studstats: false } },
  });
  const principal = { type: "admin", adminScope: "additional", name: "additional-admin", permissions };
  if (canReadStudentAffairsActivity(principal)) {
    throw new Error("An additional administrator with studstats=false was allowed to read activity events");
  }
});

Deno.test("additional administrator may read activity monitor when effective studstats is enabled", () => {
  const permissions = buildAdditionalAdminPermissions({
    role: "teacher",
    permissions: { additionalAdmin: true },
  });
  const principal = { type: "admin", adminScope: "additional", name: "additional-admin", permissions };
  if (!canReadStudentAffairsActivity(principal)) {
    throw new Error("An additional administrator with its effective studstats permission was denied");
  }
});

Deno.test("activity monitor authorization respects the dashboard attendance dependency", () => {
  const principal = { type: "teacher", name: "teacher", permissions: { dashboard: true, studstats: true, attendance: false } };
  if (canReadStudentAffairsActivity(principal)) {
    throw new Error("The activity monitor ignored the disabled attendance dependency");
  }
});

Deno.test("general and delegated full administrators retain the existing privileged bypass", () => {
  if (!canReadStudentAffairsActivity({
    type: "admin", adminScope: "general", name: "مدير النظام العام", permissions: { studstats: false },
  })) {
    throw new Error("The general administrator lost its privileged bypass");
  }
  if (!canReadStudentAffairsActivity({
    type: "teacher", name: "delegated-admin", permissions: { admin: true, studstats: false },
  })) {
    throw new Error("A delegated full administrator lost its privileged bypass");
  }
});

Deno.test("teacher and custom principals need an explicit effective statistics grant", () => {
  if (canReadStudentAffairsActivity({ type: "teacher", name: "teacher", permissions: { studstats: false } })) {
    throw new Error("A teacher without the statistics grant was allowed");
  }
  if (!canReadStudentAffairsActivity({ type: "teacher", name: "teacher", permissions: { studstats: true } })) {
    throw new Error("A teacher with the statistics grant was denied");
  }
  if (!canReadStudentAffairsActivity({ type: "custom", name: "custom", permissions: { studstats: true } })) {
    throw new Error("A custom principal with the statistics grant was denied");
  }
});


Deno.test("a stale teacher session with an Additional Admin marker cannot use the delegated full-admin bypass", () => {
  const principal = {
    type: "teacher",
    name: "Additional Admin",
    permissions: { admin: true, additionalAdmin: true, studstats: false },
  };
  if (canReadStudentAffairsActivity(principal)) {
    throw new Error("A stale Additional Admin teacher session bypassed the effective statistics permission");
  }
});
