import { createVersionedRowsCache } from "../teacher_timetable_cells.ts";
import { fetchAllTimetablePages } from "../timetable_pagination.ts";

type Identity = { matched_teacher_name: string | null; teacher_source_name: string };

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

Deno.test("portal and reserve share the exact raw identity projection after live active-version reads", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const helper = source.slice(source.indexOf("async function fetchActiveTeachingIdentityCells("),
    source.indexOf("async function fetchUnresolvedTeacherTimetableCells("));
  for (const fragment of [
    "fetchImmutableVersionTimetableCells(",
    '"substitution-department-teacher-index-v1"',
    'select("matched_teacher_name,teacher_source_name")',
    '.eq("version_id", versionId)',
    '.eq("cell_status", "teaching").order("id").range(from, to)',
  ]) assert(helper.includes(fragment), "Missing shared query guarantee: " + fragment);

  const portal = source.slice(source.indexOf('if (action === "timetable_portal_get_status")'),
    source.indexOf('if (action === "timetable_portal_set_mode")'));
  for (const fragment of [
    'principal.type !== "admin"',
    'db.from("teacher_timetable_portal_settings")',
    '.eq("status", "active").maybeSingle()',
    'db.from("teachers").select("name,permissions").eq("role", "teacher")',
    'fetchActiveTeachingIdentityCells(version.id)',
    'matchSystemTeacherName(String(cell.teacher_source_name), systemTeachers)',
    'const eligibleNames = new Set<string>()',
  ]) assert(portal.includes(fragment), "Portal must preserve live authorization, directory, and resolution: " + fragment);
  assert(!portal.includes('db.from("timetable_weekly_cells")'), "Portal must not separately query the same projection");

  const reserve = source.slice(source.indexOf('if (action === "timetable_substitution_departments")'),
    source.indexOf('if (action === "timetable_reserve_stats_access_list")'));
  for (const fragment of [
    'teacherDirectory()',
    '.eq("status","active").maybeSingle()',
    'fetchActiveTeachingIdentityCells(activeVersionId)',
    'resolveTimetableTeacherName(cell.matched_teacher_name,cell.teacher_source_name,systemTeachers)',
    'actor?.canManageSubstitutions !== true',
  ]) assert(reserve.includes(fragment), "Reserve must preserve live authorization, directory, and resolution: " + fragment);
  assert(!reserve.includes('db.from("timetable_weekly_cells")'), "Reserve must not separately query the same projection");
});

Deno.test("shared identity read coalesces paginated reads, retains legacy rows, and reloads on version switch", async () => {
  const rows: Identity[] = Array.from({ length: 2401 }, (_, i) => ({
    matched_teacher_name: i % 7 === 0 ? null : "Synthetic " + (i % 65),
    teacher_source_name: "Source " + (i % 65),
  }));
  let now = 0;
  let pages = 0;
  let bytes = 0;
  const cache = createVersionedRowsCache<Identity>({ ttlMs: 600_000, maxEntries: 12, maxRows: 20000, maxEntryRows: 5000, now: () => now });
  const readRaw = (version: string) => fetchAllTimetablePages<Identity>(async (from, to) => {
    pages++;
    const data = (version === "v1" ? rows : rows.slice(0, 2)).slice(from, to + 1);
    bytes += new TextEncoder().encode(JSON.stringify(data)).length;
    return { data, error: null };
  });
  const readShared = (version: string) => cache.get(
    JSON.stringify([version, "substitution-department-teacher-index-v1"]),
    () => readRaw(version),
  );

  // Baseline: four independent representative consumers with a cold cache.
  await Promise.all(Array.from({ length: 4 }, () => readRaw("v1")));
  const baselinePages = pages;
  const baselineBytes = bytes;
  pages = 0;
  bytes = 0;
  const results = await Promise.all(Array.from({ length: 4 }, () => readShared("v1")));
  assert(baselinePages === 12 && pages === 3, "Expected 12 versus 3 page requests");
  assert(bytes * 4 === baselineBytes, "Expected identical rows with 75% fewer serialized database response bytes");
  for (const result of results) {
    assert(JSON.stringify(result) === JSON.stringify(rows), "No legacy, duplicate, or ordered row may disappear");
  }
  console.log("Synthetic four-consumer measurement: pages", baselinePages, "->", pages, "JSON bytes", baselineBytes, "->", bytes);

  // A version switch must miss even within TTL. A warm read of v1 must not fetch.
  await readShared("v1");
  assert(pages === 3, "Warm same-version read should not query DB");
  const newVersion = await readShared("v2");
  assert(newVersion.length === 2 && pages === 4, "Version switch must load its own rows");
  now += 600_000;
  await readShared("v1");
  assert(pages === 7, "Expired rows must reload");
});
