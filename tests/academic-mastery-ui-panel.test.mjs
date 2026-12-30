import test from "node:test";
import assert from "node:assert/strict";
import { buildAlignedMasteryBundle } from "../academic-performance/mastery-grade-scale-adapter.mjs";
import { escapeHtml, renderMasteryPanelHtml } from "../academic-performance/mastery-ui-panel.mjs";

test("escapeHtml neutralizes HTML injection characters", () => {
  assert.equal(
    escapeHtml(`<script>alert("x" & 'y')</script>`),
    "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;",
  );
});

test("renderMasteryPanelHtml renders clean empty state without sample data", () => {
  const html = renderMasteryPanelHtml(buildAlignedMasteryBundle([]));
  assert.ok(html.includes("لا توجد نتائج معتمدة"));
  assert.ok(html.includes("لا تُعرض بيانات تجريبية"));
  assert.equal(html.includes("محمد سالم الحارثي"), false);
});

test("renderMasteryPanelHtml escapes student names and isolates LTR class codes", () => {
  const rows = [
    { studentId: "1", studentName: `<img src=x onerror=alert(1)>`, grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 20, final: 25 },
    { studentId: "1", studentName: `<img src=x onerror=alert(1)>`, grade: "العاشر", section: "10/4", subject: "العلوم", continuous: 20, final: 25 },
    { studentId: "1", studentName: `<img src=x onerror=alert(1)>`, grade: "العاشر", section: "10/4", subject: "العربية", continuous: 20, final: 25 },
  ];
  const html = renderMasteryPanelHtml(buildAlignedMasteryBundle(rows));
  assert.equal(html.includes("<img src=x"), false);
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(html.includes("\u206610/4\u2069"));
  assert.ok(html.includes('data-mastery-action="export-excel"'));
  assert.ok(html.includes('data-mastery-action="export-briefcase"'));
});
