/** Read every authorized behavior report row; never silently stop at a fixed first-page cap. */
const REPORT_COLUMNS = "record_key,date_str,class_name,period,teacher_name,records";
const PAGE_SIZE = 1000;
const MAX_ROWS = 60000;

type BehaviorPageResult = { data: unknown; error: unknown; count: number | null };
interface BehaviorPageQuery extends PromiseLike<BehaviorPageResult> {
  gt(column: "record_key", cursor: string): BehaviorPageQuery;
}

export async function fetchBehaviorReportRows(db: any, classes: string[], from: string, to: string) {
  const allowed = new Set(classes);
  if (!allowed.size) return { data: [], error: null };

  const rows: any[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  let cursor: string | null = null;

  try {
    do {
      let query: BehaviorPageQuery = db.from("behaviors")
        .select(REPORT_COLUMNS, total === null ? { count: "exact" } : undefined)
        .in("class_name", [...allowed])
        .gte("date_str", from)
        .lte("date_str", to)
        .order("record_key", { ascending: true })
        .limit(PAGE_SIZE);
      if (cursor !== null) query = query.gt("record_key", cursor);

      const result: BehaviorPageResult = await query;
      if (result.error) throw result.error;
      if (total === null) {
        if (typeof result.count !== "number" || !Number.isSafeInteger(result.count) ||
            result.count < 0 || result.count > MAX_ROWS) {
          throw new Error("Behavior report count unavailable or exceeds safe limit");
        }
        total = result.count;
      }
      if (!Array.isArray(result.data)) throw new Error("Invalid behavior report page");
      if (!result.data.length && rows.length !== total) {
        throw new Error("Behavior report changed or became incomplete during pagination");
      }

      for (const row of result.data) {
        const key = row?.record_key;
        if (typeof key !== "string" || !key || seen.has(key) ||
            typeof row.class_name !== "string" || !allowed.has(row.class_name) ||
            typeof row.date_str !== "string" || row.date_str < from || row.date_str > to) {
          throw new Error("Invalid, duplicate, or out-of-scope behavior report row");
        }
        seen.add(key);
        rows.push(row);
        cursor = key;
      }
      if (rows.length > total) throw new Error("Behavior report changed during pagination");
    } while (rows.length < total);

    return { data: rows, error: null };
  } catch (error) {
    // A partial behavior report must never be presented as a complete report.
    return { data: [], error };
  }
}
