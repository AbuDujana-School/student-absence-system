import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const policy = readFileSync(new URL("../supabase/functions/morning-assembly-lateness/policy.ts", import.meta.url), "utf8");

function loadReportDateHelpers() {
  const start = html.indexOf("function reportDateDefaults()");
  const end = html.indexOf("function reportCatalog()", start);
  assert.ok(start >= 0 && end > start, "morning report date helpers must exist");
  const context = { window: {}, getOmanLocalDate: () => "2026-12-08" };
  vm.runInNewContext(html.slice(start, end), context);
  return context;
}

test("the report exposes all days, today, and a custom from/to date range", () => {
  const start = html.indexOf("var dayFilters=document.createElement('div');");
  const end = html.indexOf("var reportSummary=document.createElement('div');", start);
  assert.ok(start >= 0 && end > start);
  const controls = html.slice(start, end);
  assert.match(controls, /data-ma-period="all"[^>]*>كل الأيام/);
  assert.match(controls, /data-ma-period="today"[^>]*>اليوم/);
  assert.match(controls, /data-ma-period="range"[^>]*>تاريخ آخر/);
  assert.match(controls, /id="maReportDateFrom" type="date"/);
  assert.match(controls, /id="maReportDateTo" type="date"/);
  assert.match(controls, /id="maReportApplyDateRange"/);
  assert.doesNotMatch(controls, /الأحد|الاثنين|الثلاثاء|الأربعاء|الخميس/);
});

test("frequency ranges are applied after the selected date period", () => {
  const start = html.indexOf("function renderFilteredReport(){");
  const end = html.indexOf("function choosePeriod(period)", start);
  assert.ok(start >= 0 && end > start);
  const render = html.slice(start, end);
  assert.ok(render.indexOf("filterMorningAssemblyReportRowsByDate") < render.indexOf("if(activeFrequency==='1-2')"));
  assert.match(render, /activeFrequency==='1-2'.*item\.count>=1&&item\.count<=2/);
  assert.match(render, /activeFrequency==='3-4'.*item\.count>=3&&item\.count<=4/);
  assert.match(render, /activeFrequency==='5-9'.*item\.count>=5&&item\.count<=9/);
  assert.match(render, /activeFrequency==='10\+'.*item\.count>=10/);
  assert.match(render, /الطلاب المتأخرون في الفترة المحددة:/);
});

test("date defaults begin on September 1 and end at today for the active academic year", () => {
  const context = loadReportDateHelpers();
  const defaults = context.reportDateDefaults();
  assert.deepEqual({ ...defaults }, { from: "2026-09-01", to: "2026-12-08" });
});

test("date range filtering uses actual saved event dates and recalculates counts and absence days", () => {
  const context = loadReportDateHelpers();
  const rows = [{
    name: "طالب تجريبي", className: "9/1", count: 4, absenceDays: 1, remaining: 0,
    events: [
      { late_date: "2026-09-03" }, { late_date: "2026-09-10" },
      { late_date: "2026-10-01" }, { late_date: "2026-11-02" },
    ],
  }];
  const filtered = context.filterMorningAssemblyReportRowsByDate(rows, "2026-09-05", "2026-10-31");
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].count, 2);
  assert.equal(filtered[0].absenceDays, 0);
  assert.deepEqual(Array.from(filtered[0].events, event => event.late_date), ["2026-09-10", "2026-10-01"]);
});

test("the quick-record view remains permission-visible even when time recording is closed", () => {
  const start = html.indexOf("function setTab(tab){", html.indexOf("function initMorningAssemblyCalmGlass"));
  const end = html.indexOf("function updateCounts()", start);
  assert.ok(start >= 0 && end > start);
  const setTab = html.slice(start, end);
  assert.ok(setTab.includes("canAccessMorningAssemblyLateness"));
  assert.ok(!setTab.includes("canUseMorningAssemblyLateness"));
  assert.ok(setTab.includes("searchCard.classList.toggle('hidden',tab!=='quick'||!canLookup)"));
});

test("the Edge Function rejects recording after 09:00:00 in Oman time", () => {
  assert.match(policy, /minutes\s*>=\s*420\s*&&\s*minutes\s*<=\s*540/);
  const api = readFileSync(new URL("../supabase/functions/morning-assembly-lateness/index.ts", import.meta.url), "utf8");
  assert.match(api, /if \(ctx\.minutes > 540\)/);
  assert.match(api, /بعد الساعة 9:00 صباحاً/);
  assert.match(html, /<= 9\*3600;/);
  assert.match(html, /أُغلق الرصد بعد 9:00 صباحاً|حتى 9:00 صباحاً/);
});


test("date filtering preserves distinct student IDs even when names and classes match", () => {
  const context = loadReportDateHelpers();
  const rows = [
    { studentId: 101, name: "اسم متشابه", className: "9/1", events: [{ late_date: "2026-10-01" }] },
    { studentId: 102, name: "اسم متشابه", className: "9/1", events: [{ late_date: "2026-10-02" }] },
  ];
  const filtered = context.filterMorningAssemblyReportRowsByDate(rows, "2026-09-01", "2026-10-31");
  assert.equal(filtered.length, 2, "unique student IDs must remain separate");
  assert.deepEqual(Array.from(filtered, row => row.studentId).sort(), [101, 102]);
});
