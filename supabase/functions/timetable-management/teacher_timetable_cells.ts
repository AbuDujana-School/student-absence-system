
export type VersionedRowsCacheOptions = {
  ttlMs?: number;
  maxEntries?: number;
  maxRows?: number;
  maxEntryRows?: number;
  now?: () => number;
};

type CacheEntry<T> = {
  rows: T[];
  expiresAt: number;
};

/**
 * Small, bounded, per-isolate cache for immutable version-scoped query rows.
 *
 * Callers must include the immutable source version and every query-shaping
 * option in the key. Do not use this cache for authentication, sessions,
 * permissions, or mutable records.
 */
export function createVersionedRowsCache<T>(options: VersionedRowsCacheOptions = {}) {
  const ttlMs = Math.max(1, Math.floor(options.ttlMs ?? 600_000));
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 8));
  const maxRows = Math.max(0, Math.floor(options.maxRows ?? 10_000));
  const maxEntryRows = Math.max(0, Math.min(maxRows, Math.floor(options.maxEntryRows ?? 5_000)));
  const now = options.now ?? (() => Date.now());
  const entries = new Map<string, CacheEntry<T>>();
  const inFlight = new Map<string, Promise<T[]>>();
  let retainedRows = 0;

  function remove(key: string) {
    const entry = entries.get(key);
    if (!entry) return;
    retainedRows -= entry.rows.length;
    entries.delete(key);
  }

  function pruneExpired(currentTime: number) {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= currentTime) remove(key);
    }
  }

  function touch(key: string, entry: CacheEntry<T>) {
    entries.delete(key);
    entries.set(key, entry);
  }

  async function get(key: string, loader: () => Promise<T[]>): Promise<T[]> {
    const currentTime = now();
    pruneExpired(currentTime);

    const cached = entries.get(key);
    if (cached) {
      touch(key, cached);
      return cached.rows.slice();
    }

    const pending = inFlight.get(key);
    if (pending) return (await pending).slice();

    const load = (async () => {
      const rows = await loader();
      if (!Array.isArray(rows)) throw new TypeError("Versioned rows cache loader must return an array.");

      // Oversized results remain correct but uncached, keeping isolate memory bounded.
      if (rows.length <= maxEntryRows && rows.length <= maxRows && maxEntryRows > 0) {
        while (
          entries.size >= maxEntries ||
          retainedRows + rows.length > maxRows
        ) {
          const oldestKey = entries.keys().next().value;
          if (oldestKey === undefined) break;
          remove(oldestKey);
        }

        entries.set(key, { rows, expiresAt: now() + ttlMs });
        retainedRows += rows.length;
      }
      return rows;
    })();

    inFlight.set(key, load);
    try {
      return (await load).slice();
    } finally {
      if (inFlight.get(key) === load) inFlight.delete(key);
    }
  }

  return {
    get,
    clear() {
      entries.clear();
      inFlight.clear();
      retainedRows = 0;
    },
  };
}

export const TEACHER_TIMETABLE_FALLBACK_FILTER =
  "matched_teacher_name.is.null,match_status.is.null,match_status.neq.matched";

export type TeacherTimetableCell = {
  matched_teacher_name?: unknown;
  teacher_source_name?: unknown;
  [key: string]: unknown;
};

/**
 * Combine indexed exact-name rows with legacy rows resolved through source names.
 * Exact-name rows are excluded from fallback to avoid duplicates.
 */
export function selectTeacherTimetableCells<T extends TeacherTimetableCell>(
  matchedRows: T[],
  fallbackRows: T[],
  teacherName: string,
  resolveName: (cell: T) => string | null,
): T[] {
  const fallback = fallbackRows.filter((cell) =>
    cell.matched_teacher_name !== teacherName && resolveName(cell) === teacherName
  );
  return [...matchedRows, ...fallback];
}
