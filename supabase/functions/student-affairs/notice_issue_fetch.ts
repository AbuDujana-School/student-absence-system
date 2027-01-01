/** Batched reads for the historical rows used when issuing Student Affairs notices. */
export type NoticeSourceTable = "attendance" | "behaviors";

const NOTICE_CLASS_ROW_LIMIT = 5000;
const NOTICE_PAGE_SIZE = 1000;
const NOTICE_COLUMNS = "record_key,date_str,class_name,period,records";

function limitError(year: number): Error {
  return new Error("بلغت سجلات أحد الصفوف الحد الأقصى في سنة " + year + ". لم نعتمد أي تنبيه حتى لا تكون النتائج ناقصة.");
}

/**
 * Use one multi-year read when the complete selected history is small. Preserve
 * the existing 5,000-row ceiling for each class/year pair. If the combined
 * result is larger or exact-count metadata is incomplete, return null so the
 * caller uses the established year-partitioned fallback.
 */
export async function fetchNoticeRowsForRangeIfSmall(
  db: any,
  table: NoticeSourceTable,
  classNames: string[],
  from: string,
  to: string,
): Promise<any[] | null> {
  const classes = [...new Set(classNames.map((value) => String(value)).filter(Boolean))];
  if (!classes.length) return [];

  const firstPage = await db.from(table)
    .select(NOTICE_COLUMNS, { count: "exact" })
    .in("class_name", classes)
    .gte("date_str", from)
    .lte("date_str", to)
    .order("record_key", { ascending: true })
    .limit(NOTICE_PAGE_SIZE);

  if (firstPage.error) throw new Error("تعذر قراءة سجلات المخالفات التاريخية.");
  if (typeof firstPage.count !== "number" || !Number.isFinite(firstPage.count) || firstPage.count < 0) return null;
  const total = Number(firstPage.count);
  if (total > NOTICE_CLASS_ROW_LIMIT) return null;

  const rows: any[] = [], seenKeys = new Set<string>();
  let cursor: string | null = null;
  const appendPage = (page: any[]): boolean => {
    for (const row of page) {
      const className = String(row.class_name || "");
      if (!classes.includes(className)) throw new Error("وصل سجل من صف خارج النطاق المصرح به.");
      const key = String(row.record_key || "");
      if (!key || seenKeys.has(key)) return false;
      seenKeys.add(key);
      rows.push(row);
    }
    if (page.length) cursor = String(page[page.length - 1].record_key);
    return true;
  };

  const firstRows: any[] = Array.isArray(firstPage.data) ? firstPage.data : [];
  if (!appendPage(firstRows) || rows.length > total) return null;
  while (rows.length < total) {
    const previousCursor: string | null = cursor;
    if (!previousCursor) return null;
    const nextPage = await db.from(table)
      .select(NOTICE_COLUMNS)
      .in("class_name", classes)
      .gte("date_str", from)
      .lte("date_str", to)
      .gt("record_key", previousCursor)
      .order("record_key", { ascending: true })
      .limit(NOTICE_PAGE_SIZE);
    if (nextPage.error) throw new Error("تعذر قراءة صفحات سجلات المخالفات التاريخية.");
    const nextRows: any[] = Array.isArray(nextPage.data) ? nextPage.data : [];
    if (!nextRows.length || !appendPage(nextRows) || rows.length > total || cursor === previousCursor) return null;
  }
  if (rows.length !== total) return null;

  rows.sort((a, b) =>
    String(a.date_str || "").localeCompare(String(b.date_str || "")) ||
    String(a.class_name || "").localeCompare(String(b.class_name || "")) ||
    String(a.record_key || "").localeCompare(String(b.record_key || ""))
  );
  const counts = new Map<string, { yearText: string; count: number }>();
  for (const row of rows) {
    const className = String(row.class_name || "");
    const yearText = String(row.date_str || "").slice(0, 4);
    const key = className + String.fromCharCode(31) + yearText;
    const current = counts.get(key) || { yearText, count: 0 };
    current.count++;
    counts.set(key, current);
  }
  for (const item of counts.values()) {
    if (item.count >= NOTICE_CLASS_ROW_LIMIT) {
      const year = /^\d{4}$/.test(item.yearText) ? Number(item.yearText) : item.yearText;
      throw new Error("بلغت سجلات أحد الصفوف الحد الأقصى في سنة " + year + ". لم نعتمد أي تنبيه حتى لا تكون النتائج ناقصة.");
    }
  }
  return rows;
}

/**
 * Read a year's rows for the authorized class set in one request when the
 * combined result is small. If the combined result exceeds the safe batch
 * window, retain the previous per-class limit behavior instead of truncating.
 */
export async function fetchNoticeRowsForClasses(
  db: any,
  table: NoticeSourceTable,
  classNames: string[],
  from: string,
  to: string,
  year: number,
): Promise<any[]> {
  const classes = [...new Set(classNames.map((value) => String(value)).filter(Boolean))];
  if (!classes.length) return [];

  const batch = await db.from(table)
    .select(NOTICE_COLUMNS, { count: "exact" })
    .in("class_name", classes)
    .gte("date_str", from)
    .lte("date_str", to)
    .order("date_str", { ascending: true })
    .order("class_name", { ascending: true })
    .order("record_key", { ascending: true })
    .limit(NOTICE_CLASS_ROW_LIMIT);

  if (batch.error) throw new Error("تعذر قراءة سجلات المخالفات التاريخية.");
  const batchRows: any[] = Array.isArray(batch.data) ? batch.data : [];
  const hasExactCount = typeof batch.count === "number" && Number.isFinite(batch.count);
  const total = hasExactCount ? Number(batch.count) : batchRows.length;
  const batchIsComplete = hasExactCount && total <= NOTICE_CLASS_ROW_LIMIT && batchRows.length === total;

  if (batchIsComplete) {
    const perClass = new Map<string, number>();
    for (const row of batchRows) {
      const className = String(row.class_name || "");
      if (!classes.includes(className)) throw new Error("وصل سجل من صف خارج النطاق المصرح به.");
      perClass.set(className, (perClass.get(className) || 0) + 1);
    }
    if ([...perClass.values()].some((count) => count >= NOTICE_CLASS_ROW_LIMIT)) throw limitError(year);
    return batchRows;
  }

  // The batch count is above the safe window, the returned row count is
  // incomplete, or exact count metadata is unavailable. Fall back to the old
  // per-class reads and enforce the same
  // 5,000-row ceiling independently for each class.
  const rowsByClass = new Map<string, any[]>();
  const fallbackErrors: Error[] = [];
  let classCursor = 0;
  const fallbackWorker = async () => {
    while (classCursor < classes.length) {
      const className = classes[classCursor++];
      try {
        const firstPage = await db.from(table)
          .select(NOTICE_COLUMNS, { count: "exact" })
          .eq("class_name", className)
          .gte("date_str", from)
          .lte("date_str", to)
          .order("record_key", { ascending: true })
          .limit(NOTICE_PAGE_SIZE);
        if (firstPage.error) throw new Error("تعذر قراءة سجلات المخالفات التاريخية.");
        if (typeof firstPage.count !== "number" || !Number.isFinite(firstPage.count) || firstPage.count < 0) {
          throw new Error("تعذر التحقق من العدد الكامل لسجلات المخالفات. لم نعتمد أي تنبيه.");
        }
        const total = Number(firstPage.count);
        if (total >= NOTICE_CLASS_ROW_LIMIT) throw limitError(year);
        const collected: any[] = [], seenKeys = new Set<string>();
        let cursor: string | null = null;
        const appendPage = (rows: any[]) => {
          for (const row of rows) {
            if (String(row.class_name || "") !== className) throw new Error("وصل سجل من صف خارج النطاق المصرح به.");
            const key = String(row.record_key || "");
            if (!key || seenKeys.has(key)) throw new Error("تعذر التحقق من اكتمال صفحات سجلات المخالفات. لم نعتمد أي تنبيه.");
            seenKeys.add(key);
            collected.push(row);
          }
          if (rows.length) cursor = String(rows[rows.length - 1].record_key);
        };
        const initialRows: any[] = Array.isArray(firstPage.data) ? firstPage.data : [];
        appendPage(initialRows);
        if (collected.length > total) throw new Error("تجاوزت القراءة العدد الدقيق لسجلات المخالفات. لم نعتمد أي تنبيه.");
        while (collected.length < total) {
          const previousCursor: string | null = cursor;
          if (!previousCursor) throw new Error("تعذر استكمال صفحات سجلات المخالفات. لم نعتمد أي تنبيه.");
          const nextPage = await db.from(table)
            .select(NOTICE_COLUMNS)
            .eq("class_name", className)
            .gte("date_str", from)
            .lte("date_str", to)
            .gt("record_key", previousCursor)
            .order("record_key", { ascending: true })
            .limit(NOTICE_PAGE_SIZE);
          if (nextPage.error) throw new Error("تعذر قراءة صفحات سجلات المخالفات التاريخية.");
          const nextRows: any[] = Array.isArray(nextPage.data) ? nextPage.data : [];
          if (!nextRows.length) throw new Error("انتهت صفحات القراءة قبل العدد الدقيق لسجلات المخالفات. لم نعتمد أي تنبيه.");
          appendPage(nextRows);
          if (cursor === previousCursor || collected.length > total) {
            throw new Error("تعذر التحقق من اكتمال صفحات سجلات المخالفات. لم نعتمد أي تنبيه.");
          }
        }
        if (collected.length !== total) throw new Error("لا تتطابق صفحات القراءة مع العدد الدقيق لسجلات المخالفات.");
        collected.sort((a, b) =>
          String(a.date_str || "").localeCompare(String(b.date_str || "")) ||
          String(a.record_key || "").localeCompare(String(b.record_key || ""))
        );
        rowsByClass.set(className, collected);
      } catch (error) {
        fallbackErrors.push(error instanceof Error ? error : new Error("تعذر قراءة السجلات."));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, classes.length) }, () => fallbackWorker()));
  if (fallbackErrors.length) throw fallbackErrors[0];
  return classes.flatMap((className) => rowsByClass.get(className) || []);
}
