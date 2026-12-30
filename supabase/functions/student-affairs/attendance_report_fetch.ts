/** Read all authorized attendance report rows, not a silently capped first page. */
const REPORT_COLUMNS = "record_key,date_str,class_name,period,teacher_name,records";
const ANALYTICS_COLUMNS = "record_key,date_str,class_name,records";
const PAGE_SIZE = 1000;
const MAX_ROWS = 60000;

type AttendancePageResult = { data: unknown; error: unknown; count: number | null };
interface AttendancePageQuery extends PromiseLike<AttendancePageResult> {
  gt(column: "record_key", cursor: string): AttendancePageQuery;
}

export async function fetchAttendanceReportRows(db: any, classes: string[], from: string, to: string, projection: "report" | "analytics" = "report") {
  const allowed = new Set(classes);
  if (!allowed.size) return { data: [], error: null };
  const rows: any[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  let cursor: string | null = null;
  try {
    do {
      let query: AttendancePageQuery = db.from("attendance")
        .select(projection === "analytics" ? ANALYTICS_COLUMNS : REPORT_COLUMNS, total === null ? { count: "exact" } : undefined)
        .in("class_name", [...allowed]).gte("date_str", from).lte("date_str", to)
        .order("record_key", { ascending: true }).limit(PAGE_SIZE);
      if (cursor !== null) query = query.gt("record_key", cursor);
      const result: AttendancePageResult = await query;
      if (result.error) throw result.error;
      if (total === null) {
        if (typeof result.count !== "number" || !Number.isSafeInteger(result.count) || result.count < 0 || result.count > MAX_ROWS) {
          throw new Error("Attendance report count unavailable or exceeds safe limit");
        }
        total = result.count;
      }
      if (!Array.isArray(result.data)) throw new Error("Invalid attendance report page");
      if (!result.data.length && rows.length !== total) throw new Error("Attendance report changed during pagination");
      for (const row of result.data) {
        const key = row?.record_key;
        if (typeof key !== "string" || !key || seen.has(key) ||
            !allowed.has(row.class_name) || typeof row.date_str !== "string" || row.date_str < from || row.date_str > to) {
          throw new Error("Invalid or out-of-scope attendance report row");
        }
        seen.add(key); rows.push(row); cursor = key;
      }
      if (rows.length > total!) throw new Error("Attendance report changed during pagination");
    } while (rows.length < total!);
    return { data: rows, error: null };
  } catch (error) {
    return { data: [], error };
  }
}
