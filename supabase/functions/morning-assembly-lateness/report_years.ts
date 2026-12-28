// Only the distinct academic years are needed for the report selector.
// The first page preserves the existing one-query fast path for small ledgers.
// Once full, seek strictly below its oldest year and fetch one row per
// remaining distinct year. Do not filter cancelled rows: the existing selector
// deliberately includes historical years even when all their events were cancelled.
export async function fetchMorningAssemblyYears(
  fetchPage: (before: string | null, limit: number) => Promise<string[]>,
): Promise<string[]> {
  const pageSize = 1000;
  const firstPage = await fetchPage(null, pageSize);
  const years = new Set(firstPage);
  if (firstPage.length >= pageSize) {
    let oldest = firstPage[firstPage.length - 1];
    while (true) {
      const page = await fetchPage(oldest, 1);
      if (!page.length) break;
      const year = page[0];
      if (year >= oldest) throw new Error("Morning assembly year cursor did not advance");
      years.add(year);
      oldest = year;
    }
  }
  return [...years].sort((a, b) => b.localeCompare(a));
}
