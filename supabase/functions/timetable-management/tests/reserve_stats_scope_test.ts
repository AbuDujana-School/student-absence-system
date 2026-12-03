import { canViewReserveStatsForDepartment } from "../reserve_authorization.ts";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

Deno.test("reserve statistics are visible only within the authenticated coordinator department", () => {
  assert(
    canViewReserveStatsForDepartment("teacher", "science", "science"),
    "A coordinator must see teachers in the department they coordinate",
  );
  assert(
    !canViewReserveStatsForDepartment("teacher", "science", "arabic"),
    "A coordinator must not see statistics for another department",
  );
  assert(
    !canViewReserveStatsForDepartment("teacher", "", "science"),
    "An unassigned coordinator must not receive a department-wide view",
  );
  assert(
    !canViewReserveStatsForDepartment("teacher", "science", ""),
    "Teachers without a department must not leak into department statistics",
  );
});

Deno.test("only the system administrator retains schoolwide reserve statistics", () => {
  assert(
    canViewReserveStatsForDepartment("admin", "", "science"),
    "The system administrator must retain schoolwide statistics",
  );
  assert(
    canViewReserveStatsForDepartment("admin", "", "arabic"),
    "The system administrator must retain visibility across departments",
  );
  assert(
    !canViewReserveStatsForDepartment("custom", "science", "arabic"),
    "Custom coordinators must remain department-scoped",
  );
});

Deno.test("the stats endpoint applies server-derived department scope to every returned ranking", async () => {
  const backend = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const start = backend.indexOf('if(body.action==="timetable_substitution_stats"){');
  const end = backend.indexOf("      const absent=directory.find", start);
  assert(start >= 0 && end > start, "Could not locate the reserve statistics handler");
  const handler = backend.slice(start, end);
  assert(
    handler.includes('if(principal.type!=="admin"&&!String(actorDepartmentId||"").trim())'),
    "A non-admin without a server-resolved department must be denied",
  );
  assert(
    handler.includes("canViewReserveStatsForDepartment(principal.type,actorDepartmentId,teacher.departmentId)"),
    "Visible teachers must be filtered by the authenticated actor's department",
  );
  assert(
    !handler.includes("principal.schoolwideReserveStats"),
    "The schoolwide statistics override must not widen a coordinator's statistics response",
  );
  assert(
    handler.includes("teachers:stats,topPoints:[...stats]") &&
    handler.includes("mostSubstitutions:[...stats]") &&
    handler.includes("mostCoveredAbsenceDays:[...stats]"),
    "All rankings must be derived only from the department-scoped statistics set",
  );
});
