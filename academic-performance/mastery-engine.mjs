/**
 * Pure, zero-dependency mastery & 40+60 analytics engine for Oman grades 5–12.
 * Additive module: does not alter existing storage, routes, or legacy calculations.
 */

export const DEFAULT_SCORE_STRUCTURE = Object.freeze({
  continuousMax: 40,
  finalMax: 60,
  totalMax: 100,
  masteryRatio: 0.75, // 45 / 60
  passMinTotal: 50,
  topperMinTotal: 90,
  topperMinFinal: 54,
});

export const ABSENCE_OR_TEXT_TOKENS = Object.freeze(
  new Set([
    "",
    "-",
    "—",
    "–",
    "غ",
    "غائب",
    "غياب",
    "معفى",
    "إعفاء",
    "اعفاء",
    "مؤجل",
    "منقطع",
    "منسحب",
    "محول",
    "abs",
    "absent",
    "excused",
    "n/a",
    "na",
    "null",
    "undefined",
  ]),
);

export const MASTERY_JUDGMENT_BANDS = Object.freeze([
  { min: 70, key: "outstanding", label: "متميز", color: "#0f766e" },
  { min: 60, key: "good", label: "جيد", color: "#0284c7" },
  { min: 50, key: "adequate", label: "ملائم", color: "#d97706" },
  { min: 40, key: "inadequate", label: "غير ملائم", color: "#ea580c" },
  { min: 0, key: "intervention", label: "تدخل", color: "#dc2626" },
]);

/** Convert Arabic-Indic digits (٠-٩) to ASCII digits and trim whitespace. */
export function normalizeNumericText(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٬/g, "")
    .replace(/٫/g, ".")
    .trim();
}

/**
 * Parse a single score cell strictly.
 * Absence/exempt/text tokens return { status: "excluded", value: null }.
 * Valid numeric values return { status: "valid", value: number }.
 * Out-of-bounds values return { status: "out_of_range", value: number, max }.
 */
export function parseScoreCell(raw, maxScore) {
  if (raw === null || raw === undefined) {
    return { status: "excluded", value: null, reason: "empty" };
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return { status: "excluded", value: null, reason: "invalid_number" };
    }
    if (raw < 0 || raw > maxScore) {
      return { status: "out_of_range", value: raw, max: maxScore };
    }
    return { status: "valid", value: raw };
  }

  const normalized = normalizeNumericText(raw);
  const lowered = normalized.toLowerCase();
  if (ABSENCE_OR_TEXT_TOKENS.has(lowered)) {
    return { status: "excluded", value: null, reason: lowered || "empty" };
  }

  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) {
    return { status: "excluded", value: null, reason: "text_token" };
  }
  const numeric = Number(normalized);
  if (!Number.isFinite(numeric)) {
    return { status: "excluded", value: null, reason: "text_token" };
  }
  if (numeric < 0 || numeric > maxScore) {
    return { status: "out_of_range", value: numeric, max: maxScore };
  }
  return { status: "valid", value: numeric };
}

/** Return the 5-tier mastery judgment band for a given percentage (0–100). */
export function classifyMastery(masteryPct) {
  if (masteryPct === null || masteryPct === undefined || !Number.isFinite(masteryPct)) {
    return { key: "no_data", label: "لا توجد بيانات", color: "#64748b", min: null };
  }
  for (const band of MASTERY_JUDGMENT_BANDS) {
    if (masteryPct >= band.min) return band;
  }
  return MASTERY_JUDGMENT_BANDS[MASTERY_JUDGMENT_BANDS.length - 1];
}

function round2(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

/**
 * Compute mastery, pass rate, averages, and continuous-vs-final gap for a list of rows.
 * Each row expects: { grade, section, subject, teacher, studentName, studentId, continuous, final }
 * Absence/exempt/blank rows are strictly excluded from mastery denominator and averages.
 */
export function computeGroupMetrics(rows, options = {}) {
  const cfg = { ...DEFAULT_SCORE_STRUCTURE, ...options };
  const masteryMinFinal = cfg.masteryMinFinal !== undefined
    ? Number(cfg.masteryMinFinal)
    : cfg.finalMax * cfg.masteryRatio; // 45 when finalMax=60, masteryRatio=0.75

  let totalRows = 0;
  let testedCount = 0;
  let excludedFinalCount = 0;
  let masteredCount = 0;
  let outOfRangeCount = 0;
  let outOfRangeFinalCount = 0;
  let pairedContinuousSum = 0, pairedFinalSum = 0;

  let continuousCount = 0;
  let continuousSum = 0;
  let finalSum = 0;
  let totalTestedCount = 0;
  let totalSum = 0;
  let passedCount = 0;
  let toppersByTotalCount = 0;
  let toppersByFinalCount = 0;

  const tierCounts = {
    outstanding: 0,
    very_good: 0,
    good: 0,
    acceptable: 0,
    needs_support: 0,
  };

  for (const row of rows || []) {
    totalRows += 1;
    const cParsed = parseScoreCell(row?.continuous, cfg.continuousMax);
    const fParsed = parseScoreCell(row?.final, cfg.finalMax);

    if (cParsed.status === "out_of_range" || fParsed.status === "out_of_range") {
      outOfRangeCount += 1;
    }

    if (cParsed.status === "valid") {
      continuousCount += 1;
      continuousSum += cParsed.value;
    }

    if (fParsed.status !== "valid") {
      if (fParsed.status === "out_of_range") outOfRangeFinalCount += 1;
      else excludedFinalCount += 1;
      continue;
    }

    testedCount += 1;
    finalSum += fParsed.value;

    if (fParsed.value >= masteryMinFinal) {
      masteredCount += 1;
    }
    if (fParsed.value >= cfg.topperMinFinal) {
      toppersByFinalCount += 1;
    }

    if (cParsed.status === "valid") {
      const total = cParsed.value + fParsed.value;
      pairedContinuousSum += cParsed.value;
      pairedFinalSum += fParsed.value;
      totalTestedCount += 1;
      totalSum += total;
      if (total >= cfg.passMinTotal) passedCount += 1;
      if (total >= cfg.topperMinTotal) toppersByTotalCount += 1;

      if (total >= 90) tierCounts.outstanding += 1;
      else if (total >= 80) tierCounts.very_good += 1;
      else if (total >= 65) tierCounts.good += 1;
      else if (total >= 50) tierCounts.acceptable += 1;
      else tierCounts.needs_support += 1;
    }
  }

  const masteryPct = testedCount > 0 ? round2((masteredCount / testedCount) * 100) : null;
  const passPct = totalTestedCount > 0 ? round2((passedCount / totalTestedCount) * 100) : null;
  const avgContinuous = continuousCount > 0 ? round2(continuousSum / continuousCount) : null;
  const avgFinal = testedCount > 0 ? round2(finalSum / testedCount) : null;
  const avgTotal = totalTestedCount > 0 ? round2(totalSum / totalTestedCount) : null;

  const avgContinuousPct = avgContinuous !== null ? round2((avgContinuous / cfg.continuousMax) * 100) : null;
  const avgFinalPct = avgFinal !== null ? round2((avgFinal / cfg.finalMax) * 100) : null;
  const gapContinuousVsFinalPct = totalTestedCount > 0
    ? round2((pairedContinuousSum / cfg.continuousMax - pairedFinalSum / cfg.finalMax) / totalTestedCount * 100)
    : null;

  const judgment = classifyMastery(masteryPct);

  return {
    totalRows,
    testedCount,
    excludedFinalCount,
    outOfRangeCount,
    outOfRangeFinalCount,
    masteredCount,
    masteryThresholdScore: masteryMinFinal,
    masteryThresholdRatioPct: round2(masteryMinFinal / cfg.finalMax * 100),
    masteryPct,
    judgment,
    passPct,
    passedCount,
    totalTestedCount,
    avgContinuous,
    avgFinal,
    avgTotal,
    avgContinuousPct,
    avgFinalPct,
    gapContinuousVsFinalPct,
    toppersByTotalCount,
    toppersByFinalCount,
    tierCounts,
    denominatorNote: testedCount > 0
      ? `المقام: ${testedCount} سجل اختبار نهائي صالح (استُبعد ${excludedFinalCount} غياب/رمز نصي${outOfRangeFinalCount ? ` و${outOfRangeFinalCount} خارج نطاق الاختبار النهائي` : ""})`
      : "لا يوجد طلاب ممتحنون فعلياً لحساب نسبة الإتقان",
  };
}

function groupByKey(rows, keyFn) {
  const map = new Map();
  for (const row of rows || []) {
    const key = keyFn(row);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  return map;
}

/**
 * Full school analytics bundle:
 * - school: pooled mastery across ALL tested students (NOT unweighted average of class %)
 * - byGrade: pooled mastery per grade level (e.g. التاسع كامل)
 * - bySection: mastery per individual class/section (e.g. التاسع أول)
 * - bySubject: mastery per subject across all sections
 * - byTeacher: mastery per teacher across their assigned classes/subjects
 */
export function buildMasteryReport(rows, options = {}) {
  const school = computeGroupMetrics(rows, options);

  const byGrade = [];
  for (const [grade, list] of groupByKey(rows, (r) => String(r?.grade || "غير محدد").trim())) {
    byGrade.push({ grade, ...computeGroupMetrics(list, options) });
  }
  byGrade.sort((a, b) => a.grade.localeCompare(b.grade, "ar"));

  const bySection = [];
  for (const [section, list] of groupByKey(rows, (r) => String(r?.section || r?.className || "غير محدد").trim())) {
    const grade = String(list[0]?.grade || "").trim();
    bySection.push({ grade, section, ...computeGroupMetrics(list, options) });
  }
  bySection.sort((a, b) => a.section.localeCompare(b.section, "ar"));

  const bySubject = [];
  for (const [subject, list] of groupByKey(rows, (r) => String(r?.subject || "غير محدد").trim())) {
    bySubject.push({ subject, ...computeGroupMetrics(list, options) });
  }
  bySubject.sort((a, b) => (b.masteryPct ?? -1) - (a.masteryPct ?? -1));

  const byTeacher = [];
  for (const [teacher, list] of groupByKey(rows, (r) => String(r?.teacher || "غير محدد").trim())) {
    byTeacher.push({ teacher, ...computeGroupMetrics(list, options) });
  }
  byTeacher.sort((a, b) => (b.masteryPct ?? -1) - (a.masteryPct ?? -1));

  return { school, byGrade, bySection, bySubject, byTeacher };
}

/** Shape report metrics directly for Bar / Grouped Bar / Stacked / Donut charts. */
export function buildMasteryChartData(report) {
  return {
    kpis: {
      masteryPct: report.school.masteryPct,
      masteryJudgment: report.school.judgment.label,
      passPct: report.school.passPct,
      avgTotal: report.school.avgTotal,
      toppersByTotalCount: report.school.toppersByTotalCount,
      testedCount: report.school.testedCount,
      excludedFinalCount: report.school.excludedFinalCount,
    },
    sectionMasteryBars: report.bySection.map((s) => ({
      label: s.section,
      value: s.masteryPct ?? 0,
      masteredCount: s.masteredCount,
      testedCount: s.testedCount,
      color: s.judgment.color,
      judgment: s.judgment.label,
    })),
    subjectGapBars: report.bySubject.map((s) => ({
      label: s.subject,
      continuousPct: s.avgContinuousPct ?? 0,
      finalPct: s.avgFinalPct ?? 0,
      gapPct: s.gapContinuousVsFinalPct ?? 0,
    })),
    tierDistribution: [
      { key: "outstanding", label: "متميز (90–100)", count: report.school.tierCounts.outstanding, color: "#0f766e" },
      { key: "very_good", label: "جيد جداً (80–89)", count: report.school.tierCounts.very_good, color: "#0284c7" },
      { key: "good", label: "جيد (65–79)", count: report.school.tierCounts.good, color: "#2563eb" },
      { key: "acceptable", label: "مقبول (50–64)", count: report.school.tierCounts.acceptable, color: "#d97706" },
      { key: "needs_support", label: "بحاجة لدعم (<50)", count: report.school.tierCounts.needs_support, color: "#dc2626" },
    ],
  };
}
