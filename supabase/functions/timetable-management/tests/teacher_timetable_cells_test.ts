import {
  createVersionedRowsCache,
  selectTeacherTimetableCells,
  TEACHER_TIMETABLE_FALLBACK_FILTER,
  type TeacherTimetableCell,
} from "../teacher_timetable_cells.ts";

type Cell = TeacherTimetableCell & { id: number };

function resolve(cell: Cell): string | null {
  const stored = String(cell.matched_teacher_name || "");
  if (stored === "Teacher B") return "Teacher B";
  if (stored === "Teacher A") return "Teacher A";
  if (cell.teacher_source_name === "Legacy A") return "Teacher A";
  return null;
}

Deno.test("fallback query includes NULL name, NULL status, and unresolved statuses", () => {
  for (const clause of [
    "matched_teacher_name.is.null",
    "match_status.is.null",
    "match_status.neq.matched",
  ]) {
    if (!TEACHER_TIMETABLE_FALLBACK_FILTER.split(",").includes(clause)) {
      throw new Error("Missing fallback filter clause: " + clause);
    }
  }
});

Deno.test("exact-name rows are returned once even when also present in fallback", () => {
  const exact: Cell = { id: 1, matched_teacher_name: "Teacher A", teacher_source_name: "Teacher A" };
  const duplicate: Cell = { id: 1, matched_teacher_name: "Teacher A", teacher_source_name: "Teacher A" };
  const result = selectTeacherTimetableCells([exact], [duplicate], "Teacher A", resolve);
  if (result.length !== 1 || result[0].id !== 1) {
    throw new Error("Exact-name fallback row was duplicated");
  }
});

Deno.test("NULL matched name resolves through the legacy source name", () => {
  const legacy: Cell = { id: 2, matched_teacher_name: null, teacher_source_name: "Legacy A" };
  const result = selectTeacherTimetableCells([], [legacy], "Teacher A", resolve);
  if (result.length !== 1 || result[0].id !== 2) {
    throw new Error("Resolvable NULL-name legacy row was lost");
  }
});

Deno.test("unresolved and other-teacher rows are not leaked into the requested teacher result", () => {
  const other: Cell = { id: 3, matched_teacher_name: "Teacher B", teacher_source_name: "Teacher B" };
  const unknown: Cell = { id: 4, matched_teacher_name: null, teacher_source_name: "Unknown Person" };
  const result = selectTeacherTimetableCells([], [other, unknown], "Teacher A", resolve);
  if (result.length !== 0) {
    throw new Error("Fallback returned a row belonging to another or unknown teacher");
  }
});

Deno.test("legacy source can recover a row with an obsolete non-canonical stored name", () => {
  const legacy: Cell = { id: 5, matched_teacher_name: "Old Alias", teacher_source_name: "Legacy A" };
  const result = selectTeacherTimetableCells([], [legacy], "Teacher A", resolve);
  if (result.length !== 1 || result[0].id !== 5) {
    throw new Error("Legacy source-name fallback did not recover the row");
  }
});

Deno.test("versioned rows cache coalesces concurrent misses and caches empty fallback results", async () => {
  let calls = 0;
  let release: ((rows: Cell[]) => void) | undefined;
  const cache = createVersionedRowsCache<Cell>({ ttlMs: 60_000, now: () => 1000 });
  const loader = () => {
    calls++;
    return new Promise<Cell[]>((resolve) => { release = resolve; });
  };

  const first = cache.get("version-3|teacher-columns|teaching", loader);
  const second = cache.get("version-3|teacher-columns|teaching", loader);
  await Promise.resolve();
  if (calls !== 1 || !release) throw new Error("Concurrent fallback misses were not coalesced.");
  release([]);
  const [firstRows, secondRows] = await Promise.all([first, second]);
  if (firstRows.length !== 0 || secondRows.length !== 0) {
    throw new Error("An empty unresolved result must remain a valid cache value.");
  }

  const cached = await cache.get("version-3|teacher-columns|teaching", async () => {
    calls++;
    return [{ id: 99, matched_teacher_name: null, teacher_source_name: "Unexpected" }];
  });
  if (calls !== 1 || cached.length !== 0) {
    throw new Error("Cached empty fallback results must not trigger another database load.");
  }
});

Deno.test("versioned rows cache keeps versions, projections, and teaching filters isolated", async () => {
  const cache = createVersionedRowsCache<Cell>({ ttlMs: 60_000 });
  let calls = 0;
  const loader = async (id: number) => {
    calls++;
    return [{ id, matched_teacher_name: null, teacher_source_name: "Legacy A" }];
  };

  await cache.get("version-3|identity|teaching", () => loader(1));
  await cache.get("version-3|identity|all", () => loader(2));
  await cache.get("version-4|identity|teaching", () => loader(3));
  await cache.get("version-3|full|teaching", () => loader(4));
  if (calls !== 4) throw new Error("Different version or query-shape keys must not share rows.");
});

Deno.test("versioned rows cache expires entries and reloads after the bounded TTL", async () => {
  let currentTime = 100;
  let calls = 0;
  const cache = createVersionedRowsCache<Cell>({
    ttlMs: 500,
    now: () => currentTime,
  });
  const loader = async () => {
    calls++;
    return [{ id: calls, matched_teacher_name: null, teacher_source_name: "Legacy A" }];
  };

  await cache.get("version-3|identity|teaching", loader);
  currentTime += 499;
  await cache.get("version-3|identity|teaching", loader);
  if (calls !== 1) throw new Error("Cache entry expired before its TTL.");
  currentTime += 1;
  await cache.get("version-3|identity|teaching", loader);
  if (Number(calls) !== 2) throw new Error("Expired cache entry was not reloaded.");
});

Deno.test("versioned rows cache evicts least-recently-used entries and skips oversized rows", async () => {
  const cache = createVersionedRowsCache<Cell>({
    ttlMs: 60_000,
    maxEntries: 2,
    maxRows: 3,
    maxEntryRows: 3,
  });
  let calls = 0;
  const rows = (start: number, count: number) => async () => {
    calls++;
    return Array.from({ length: count }, (_, index) => ({
      id: start + index,
      matched_teacher_name: null,
      teacher_source_name: "Legacy A",
    }));
  };

  await cache.get("v1", rows(1, 1));
  await cache.get("v2", rows(2, 1));
  await cache.get("v1", rows(1, 1)); // v1 becomes most recently used
  await cache.get("v3", rows(3, 2)); // evicts v2 to stay within the row budget
  await cache.get("v1", rows(1, 1));
  if (calls !== 3) throw new Error("LRU eviction removed a recently used cache entry.");
  await cache.get("oversized", rows(10, 4));
  await cache.get("oversized", rows(10, 4));
  if (Number(calls) !== 5) throw new Error("Oversized data should be returned but deliberately not cached.");
});

Deno.test("failed versioned rows loads are not cached", async () => {
  const cache = createVersionedRowsCache<Cell>();
  let calls = 0;
  let rejected = false;
  try {
    await cache.get("v1", async () => {
      calls++;
      throw new Error("synthetic database failure");
    });
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("Cache must propagate loader failures.");
  const result = await cache.get("v1", async () => {
    calls++;
    return [];
  });
  if (calls !== 2 || result.length !== 0) {
    throw new Error("Failed loads must not poison later fallback reads.");
  }
});

Deno.test("personal timetable keeps live exact-name reads and rechecks current directory after cached fallback", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const helperStart = source.indexOf("async function fetchTeacherTimetableCells(");
  const helperEnd = source.indexOf("\nconst cors", helperStart);
  const helper = source.slice(helperStart, helperEnd);
  if (!helper.includes('.eq("version_id", versionId)') ||
      !helper.includes('.eq("matched_teacher_name", teacherName)')) {
    throw new Error("Exact teacher rows must still be filtered by the authenticated teacher and current version.");
  }
  if (!helper.includes("const directory = await teacherDirectory()")) {
    throw new Error("Legacy fallback resolution must continue using the current teacher directory.");
  }
  if (helper.includes("permission") || helper.includes("session")) {
    throw new Error("The cell cache helper must not own or cache authorization decisions.");
  }
});


Deno.test("only immutable timetable-version projections use the bounded cache and drafts bypass it", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const cacheStart = source.indexOf("async function fetchImmutableVersionTimetableCells(");
  const cacheEnd = source.indexOf("\nasync function fetchUnresolvedTeacherTimetableCells(", cacheStart);
  if (cacheStart < 0 || cacheEnd <= cacheStart) {
    throw new Error("Missing version-scoped immutable timetable cache helper.");
  }
  const cacheHelper = source.slice(cacheStart, cacheEnd);
  if (!cacheHelper.includes("JSON.stringify([versionId, queryScope])")) {
    throw new Error("Cache keys must include the immutable timetable version and query projection.");
  }

  const draftStart = source.indexOf('if (body.action === "timetable_get_weekly_draft")');
  const activationStart = source.indexOf('if (body.action === "timetable_activate_weekly_version")', draftStart);
  if (draftStart < 0 || activationStart <= draftStart) {
    throw new Error("Missing weekly draft read and activation handlers.");
  }
  const draftHandler = source.slice(draftStart, activationStart);
  if (draftHandler.includes("fetchImmutableVersionTimetableCells")) {
    throw new Error("Mutable draft reads must bypass immutable timetable caching.");
  }

  const classGridStart = source.indexOf('if (body.action === "timetable_class_weekly_get")');
  const classGridEnd = source.indexOf("\n  if (body.action ===", classGridStart + 1);
  const classGrid = source.slice(classGridStart, classGridEnd);
  if (!classGrid.includes('version.status === "draft"') ||
      !classGrid.includes("? loadCells()") ||
      !classGrid.includes(': fetchImmutableVersionTimetableCells(version.id, "class-weekly-grid-v1", loadCells)')) {
    throw new Error("Class weekly grid must read drafts live and cache only activated versions.");
  }

  const personalStart = source.indexOf("async function fetchTeacherTimetableCells(");
  const personalEnd = source.indexOf("\nconst cors", personalStart);
  const personal = source.slice(personalStart, personalEnd);
  if (!personal.includes('.eq("matched_teacher_name", teacherName)') ||
      !personal.includes("const directory = await teacherDirectory()")) {
    throw new Error("Personal timetable must retain the live exact teacher read and live directory resolution.");
  }
  if (!personal.includes("fetchUnresolvedTeacherTimetableCells(versionId, selectColumns, teachingOnly)")) {
    throw new Error("Only the unresolved fallback should use the separate versioned cache.");
  }
});
