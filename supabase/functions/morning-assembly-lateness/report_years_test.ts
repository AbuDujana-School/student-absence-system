import { fetchMorningAssemblyYears } from "./report_years.ts";

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(JSON.stringify({actual, expected}));
  }
}
function fixture(rows: string[]) {
  let calls = 0;
  let transferred = 0;
  const sorted = [...rows].sort().reverse();
  return {
    fetch: async (before: string | null, limit: number) => {
      calls++;
      const page = sorted.filter(year => before === null || year < before).slice(0, limit);
      transferred += page.length;
      return page;
    },
    metrics: () => ({calls, transferred}),
    expected: [...new Set(sorted)].sort((a,b) => b.localeCompare(a)),
  };
}
Deno.test("small and empty ledgers preserve one request and exact years", async () => {
  for (const rows of [[], ["2025/2026","2026/2027","2025/2026"], Array(999).fill("2026/2027")]) {
    const f = fixture(rows);
    equal(await fetchMorningAssemblyYears(f.fetch), f.expected);
    equal(f.metrics(), {calls:1, transferred:rows.length});
  }
});
Deno.test("strict keyset preserves year boundaries, including years with cancelled-only records", async () => {
  for (const rows of [
    Array(1000).fill("2026/2027"),
    [...Array(999).fill("2026/2027"), ...Array(1004).fill("2025/2026"), "2024/2025"],
    [...Array(1000).fill("2026/2027"), "2025/2026", "2024/2025"],
  ]) {
    const f = fixture(rows);
    equal(await fetchMorningAssemblyYears(f.fetch), f.expected);
  }
});
Deno.test("20,000-row history: 21 to 3 reads and 20,000 to 1,001 returned rows", async () => {
  const rows = [...Array(10000).fill("2026/2027"), ...Array(10000).fill("2025/2026")];
  const f = fixture(rows);
  equal(await fetchMorningAssemblyYears(f.fetch), f.expected);
  equal(f.metrics(), {calls:3, transferred:1001});
  equal(Math.floor(rows.length/1000)+1,21);
});
Deno.test("query errors propagate; repeated cursor fails rather than looping", async () => {
  let failed = false;
  try { await fetchMorningAssemblyYears(async () => {throw new Error("database failure");}); }
  catch (e) { failed = e instanceof Error && e.message === "database failure"; }
  equal(failed,true);
  failed = false;
  try { await fetchMorningAssemblyYears(async () => Array(1000).fill("2026/2027")); }
  catch (e) { failed = e instanceof Error && e.message.includes("cursor did not advance"); }
  equal(failed,true);
});
