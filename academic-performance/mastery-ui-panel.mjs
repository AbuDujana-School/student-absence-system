/**
 * Drop-in RTL UI panel renderer & Excel export helper for the Abu Dujana
 * academic-performance workspace.
 *
 * Pure ES module (zero hard DOM globals required for HTML generation):
 *  - Escapes all dynamic text to prevent XSS.
 *  - Renders ZERO sample/mock numbers when no approved rows are present.
 *  - Never writes student grades to localStorage or IndexedDB.
 *  - Uses neutral CSS custom properties aligned with light/dark theme tokens.
 */

import { buildAlignedMasteryBundle, formatClassCodeLtr } from "./mastery-grade-scale-adapter.mjs";
import { buildReportExportPayload } from "./mastery-report-diff.mjs";
import { buildSupervisionBriefcase } from "./mastery-improvement-plans.mjs";

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtPct(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return `${Number(value)}%`;
}

/**
 * Generate safe RTL HTML markup for the integrated Mastery & 40+60 Diagnostic Panel.
 * Designed to mount inside any container in academic-performance.html with a single call.
 */
export function renderMasteryPanelHtml(bundle, options = {}) {
  const title = options.title || "تحليل نسبة الإتقان في الاختبار النهائي والفجوة";

  if (!bundle || bundle.isEmpty) {
    return `<section class="ap-mastery-panel" dir="rtl" aria-label="${escapeHtml(title)}">
  <div class="ap-mastery-empty" role="status">
    <h3>${escapeHtml(title)}</h3>
    <p>لا توجد نتائج معتمدة ضمن النطاق الحالي بعد. ارفع كشوف البوابة التعليمية واعتمدها لعرض المؤشرات الفعلية (لا تُعرض بيانات تجريبية).</p>
  </div>
</section>`;
  }

  const { report, diagnosticCounts, interventionPriorities, multiSubjectStruggling, scaleConfig } = bundle;
  const school = report.school;

  const kpiCards = [
    {
      label: `نسبة الإتقان في الاختبار النهائي (مجمّعة) (≥ ${school.masteryThresholdScore}/${scaleConfig.finalMax})`,
      value: fmtPct(school.masteryPct),
      sub: `${school.judgment.label} · ${school.masteredCount}/${school.testedCount}`,
      color: school.judgment.color,
    },
    {
      label: "نسبة النجاح",
      value: fmtPct(school.passPct),
      sub: "منفصلة عن نسبة الإتقان في الاختبار النهائي",
      color: "#0284c7",
    },
    {
      label: "الفجوة (المستمر − النهائي)",
      value: school.gapContinuousVsFinalPct !== null
        ? `${school.gapContinuousVsFinalPct > 0 ? "+" : ""}${school.gapContinuousVsFinalPct}%`
        : "—",
      sub: `المستمر ${fmtPct(school.avgContinuousPct)} · النهائي ${fmtPct(school.avgFinalPct)}`,
      color: "#d97706",
    },
    {
      label: "متعددو التعثر (3+ مواد)",
      value: String(multiSubjectStruggling.length),
      sub: `أولوية علاجية موحّدة`,
      color: "#dc2626",
    },
  ];

  const diagRows = [
    ["مستقر ومجيد (مرتفع مستمر + مرتفع نهائي)", diagnosticCounts.stable_mastery || 0, "#0f766e"],
    ["فجوة سلبية (مرتفع مستمر + منخفض نهائي)", diagnosticCounts.negative_gap || 0, "#d97706"],
    ["متذبذب (منخفض مستمر + أفضل نهائي)", diagnosticCounts.classroom_inconsistency || 0, "#0284c7"],
    ["ضعيف في الاثنين (أولوية علاجية قصوى)", diagnosticCounts.priority_support || 0, "#dc2626"],
    ["بيانات غير مكتملة / غياب", diagnosticCounts.incomplete || 0, "#64748b"],
  ];

  const priorityRowsHtml = interventionPriorities
    .slice(0, 12)
    .map((p) => `<tr>
      <td>${escapeHtml(p.subject)}</td>
      <td>${escapeHtml(p.testedCount)}</td>
      <td>${escapeHtml(p.belowThresholdCount)}</td>
      <td>${escapeHtml(fmtPct(p.belowThresholdPct))}</td>
      <td>${escapeHtml(p.negativeGapCount)}</td>
      <td><strong>${escapeHtml(p.priorityScore)}</strong></td>
    </tr>`)
    .join("");

  const multiRowsHtml = multiSubjectStruggling.length
    ? multiSubjectStruggling
        .map((st) => `<tr>
          <td><strong>${escapeHtml(st.studentName)}</strong></td>
          <td>${escapeHtml(formatClassCodeLtr(st.section))}</td>
          <td>${escapeHtml(st.subjects.length)}</td>
          <td>${escapeHtml(st.subjects.map((x) => x.subject).join("، "))}</td>
        </tr>`)
        .join("")
    : `<tr><td colspan="4">لا يوجد طلبة متعثرون في 3 مواد أو أكثر ضمن النطاق الحالي.</td></tr>`;

  return `<section class="ap-mastery-panel" dir="rtl" aria-label="${escapeHtml(title)}">
  <header class="ap-mastery-head">
    <div>
      <h3>${escapeHtml(title)}</h3>
      <p class="ap-mastery-denom">${escapeHtml(school.denominatorNote)} · مصدر السلم: ${escapeHtml(scaleConfig.source)}</p>
    </div>
    <div class="ap-mastery-actions">
      <button type="button" data-mastery-action="export-excel">تصدير Excel (7 أوراق)</button>
      <button type="button" data-mastery-action="export-briefcase">حقيبة الزيارة الإشرافية</button>
    </div>
  </header>

  <div class="ap-mastery-kpis">
    ${kpiCards
      .map(
        (c) => `<article class="ap-mastery-kpi" style="border-inline-start:4px solid ${escapeHtml(c.color)}">
          <div class="ap-mastery-kpi-label">${escapeHtml(c.label)}</div>
          <div class="ap-mastery-kpi-value">${escapeHtml(c.value)}</div>
          <div class="ap-mastery-kpi-sub">${escapeHtml(c.sub)}</div>
        </article>`,
      )
      .join("")}
  </div>

  <div class="ap-mastery-grid">
    <div class="ap-mastery-card">
      <h4>مصفوفة التشخيص الرباعية (التقويم المستمر × الاختبار النهائي)</h4>
      <table>
        <thead><tr><th>الفئة التشخيصية</th><th>العدد</th></tr></thead>
        <tbody>
          ${diagRows.map(([lbl, cnt, color]) => `<tr><td><span style="color:${escapeHtml(color)};font-weight:700">●</span> ${escapeHtml(lbl)}</td><td><strong>${escapeHtml(cnt)}</strong></td></tr>`).join("")}
        </tbody>
      </table>
    </div>

    <div class="ap-mastery-card">
      <h4>ترتيب المواد حسب أولوية التدخل (العدد الفعلي + النسبة)</h4>
      <table>
        <thead><tr><th>المادة</th><th>ممتحنون</th><th>دون المستوى</th><th>النسبة</th><th>فجوة سلبية</th><th>مؤشر الأولوية</th></tr></thead>
        <tbody>${priorityRowsHtml}</tbody>
      </table>
    </div>
  </div>

  <div class="ap-mastery-card">
    <h4>الطلبة متعددو التعثر (الأولوية الإرشادية والعلاجية الموحّدة)</h4>
    <table>
      <thead><tr><th>اسم الطالب</th><th>الشعبة</th><th>عدد المواد</th><th>المواد المتعثر فيها</th></tr></thead>
      <tbody>${multiRowsHtml}</tbody>
    </table>
  </div>
</section>`;
}

/**
 * Single-call controller for academic-performance.js:
 * builds the aligned bundle, renders into hostEl, and wires optional callbacks
 * for Excel export (SheetJS) and Supervision Briefcase generation.
 */
export function mountMasteryPanel(hostEl, rows = [], options = {}) {
  if (!hostEl) return null;
  const bundle = buildAlignedMasteryBundle(rows, options);
  hostEl.innerHTML = renderMasteryPanelHtml(bundle, options);

  const exportBtn = hostEl.querySelector('[data-mastery-action="export-excel"]');
  if (exportBtn && typeof options.onExportExcel === "function") {
    exportBtn.addEventListener("click", () => {
      const payload = buildReportExportPayload(bundle, options.meta || {});
      options.onExportExcel(payload, bundle);
    });
  }

  const briefcaseBtn = hostEl.querySelector('[data-mastery-action="export-briefcase"]');
  if (briefcaseBtn && typeof options.onExportBriefcase === "function") {
    briefcaseBtn.addEventListener("click", () => {
      const briefcase = buildSupervisionBriefcase(bundle, {
        mode: options.briefcaseMode || "detailed",
        plans: options.plans || [],
        ...(options.meta || {}),
      });
      options.onExportBriefcase(briefcase, bundle);
    });
  }

  return bundle;
}
