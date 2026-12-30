/**
 * Integration bridge aligning the additive mastery engine (mastery-engine.mjs)
 * and Oman Educational Portal parser (oman-portal-parser.mjs) with the
 * existing Abu Dujana academic_performance module and Supabase schema.
 *
 * Pure, zero-dependency ES module:
 *  - Never mutates existing database rows, routes, or localStorage/IndexedDB.
 *  - Never silently imports malformed sheets or treats blanks as zero.
 *  - Respects hierarchical academic_grade_scales (class_subject > grade_subject > grade > default).
 */

import {
  DEFAULT_SCORE_STRUCTURE,
  buildMasteryChartData,
  buildMasteryReport,
  parseScoreCell,
} from "./mastery-engine.mjs";
import {
  mergeOmanPortalSheets,
  normalizeArabicText,
} from "./oman-portal-parser.mjs";

const LTR_ISOLATE_START = "\u2066";
const LTR_ISOLATE_END = "\u2069";

/**
 * Wrap slash-delimited class codes (e.g. "11/3", "10/4") or numeric ratios in
 * Unicode bidi isolates so RTL UIs, PDFs, and Word exports never flip them.
 */
export function formatClassCodeLtr(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  return raw.replace(/\b(\d{1,2}\s*\/\s*\d{1,2})\b/g, (match) => {
    const compact = match.replace(/\s+/g, "");
    return `${LTR_ISOLATE_START}${compact}${LTR_ISOLATE_END}`;
  });
}

function readNum(obj, keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== "") {
      const n = Number(obj[k]);
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
}

function readStr(obj, keys) {
  for (const k of keys) {
    if (obj && typeof obj[k] === "string" && obj[k].trim()) {
      return obj[k].trim();
    }
  }
  return "";
}

function round2(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

/**
 * Resolve effective score thresholds from academic_grade_scales rows using
 * deterministic precedence:
 *   1. class_subject (exact class/section + subject)
 *   2. grade_subject (grade + subject)
 *   3. grade (grade-wide)
 *   4. default (40 continuous / 60 final / 75% mastery => 45/60)
 */
export function resolveScoreStructure(gradeScales = [], context = {}) {
  const ctxClass = normalizeArabicText(context.className || context.section || "");
  const ctxGrade = normalizeArabicText(context.grade || "");
  const ctxSubject = normalizeArabicText(context.subject || "");

  let best = null;
  let bestRank = 0;

  for (const scale of gradeScales || []) {
    if (!scale || scale.is_active === false || scale.isActive === false) continue;

    const sClass = normalizeArabicText(readStr(scale, ["class_name", "className", "section"]));
    const sGrade = normalizeArabicText(readStr(scale, ["grade_label", "gradeLabel", "grade_code", "gradeCode", "grade"]));
    const sSubject = normalizeArabicText(readStr(scale, ["subject_name", "subjectName", "subject"]));

    let rank = 0;
    if (sClass && ctxClass && sClass === ctxClass && sSubject && ctxSubject && sSubject === ctxSubject) {
      rank = 3;
    } else if (!sClass && sGrade && ctxGrade && sGrade === ctxGrade && sSubject && ctxSubject && sSubject === ctxSubject) {
      rank = 2;
    } else if (!sClass && !sSubject && sGrade && ctxGrade && sGrade === ctxGrade) {
      rank = 1;
    }

    if (rank > bestRank) {
      bestRank = rank;
      best = scale;
    }
  }

  if (!best) {
    return {
      ...DEFAULT_SCORE_STRUCTURE,
      source: "default",
      matchedScope: "default_40_60",
    };
  }

  const continuousMax = readNum(best, ["continuous_max", "continuousMax"]) ?? DEFAULT_SCORE_STRUCTURE.continuousMax;
  const finalMax = readNum(best, ["final_max", "finalMax"]) ?? DEFAULT_SCORE_STRUCTURE.finalMax;
  const totalMax = readNum(best, ["total_max", "totalMax"]) ?? (continuousMax + finalMax);
  const masteryRatio = readNum(best, ["mastery_ratio", "masteryRatio"]) ?? DEFAULT_SCORE_STRUCTURE.masteryRatio;
  const masteryMinFinal = readNum(best, ["mastery_min_final", "masteryMinFinal"]) ?? round2(finalMax * masteryRatio);
  const passMinTotal = readNum(best, ["pass_min_total", "passMinTotal"]) ?? round2(totalMax * 0.5);
  const topperMinTotal = readNum(best, ["topper_min_total", "topperMinTotal"]) ?? round2(totalMax * 0.9);
  const topperMinFinal = readNum(best, ["topper_min_final", "topperMinFinal"]) ?? round2(finalMax * 0.9);

  const scopeLabel = bestRank === 3 ? "class_subject" : bestRank === 2 ? "grade_subject" : "grade";

  return {
    continuousMax,
    finalMax,
    totalMax,
    masteryRatio,
    masteryMinFinal,
    passMinTotal,
    topperMinTotal,
    topperMinFinal,
    source: "academic_grade_scales",
    matchedScope: scopeLabel,
  };
}

/**
 * Classify a single student row into the 2×2 Continuous-vs-Final diagnostic matrix.
 */
export function classifyStudentDiagnostic(row, options = {}) {
  const cfg = { ...DEFAULT_SCORE_STRUCTURE, ...options };
  const continuousThresholdPct = Number.isFinite(cfg.continuousHighPct) ? cfg.continuousHighPct : 75;
  const finalThresholdPct = Number.isFinite(cfg.finalHighPct)
    ? cfg.finalHighPct
    : (cfg.masteryMinFinal ?? cfg.finalMax * cfg.masteryRatio) / cfg.finalMax * 100;

  const cParsed = parseScoreCell(row?.continuous, cfg.continuousMax);
  const fParsed = parseScoreCell(row?.final, cfg.finalMax);

  if (cParsed.status === "out_of_range" || fParsed.status === "out_of_range") {
    return { key: "out_of_range", label: "درجة خارج النطاق", priority: 0 };
  }
  if (cParsed.status !== "valid" || fParsed.status !== "valid") {
    return { key: "incomplete", label: "بيانات غير مكتملة / غياب", priority: 0 };
  }

  const cPct = (cParsed.value / cfg.continuousMax) * 100;
  const fPct = (fParsed.value / cfg.finalMax) * 100;
  const cHigh = cPct >= continuousThresholdPct;
  const fHigh = fPct >= finalThresholdPct;

  if (cHigh && fHigh) {
    return {
      key: "stable_mastery",
      label: "مستقر ومجيد",
      action: "أنشطة إثرائية وتنمية مهارات التفكير العليا",
      priority: 1,
      continuousPct: round2(cPct),
      finalPct: round2(fPct),
      gapPct: round2(cPct - fPct),
    };
  }
  if (cHigh && !fHigh) {
    return {
      key: "negative_gap",
      label: "فجوة سلبية (مرتفع مستمر / منخفض نهائي)",
      action: "مراجعة أدوات التقويم المستمر والتدريب على مهارات الاختبار التحريري",
      priority: 3,
      continuousPct: round2(cPct),
      finalPct: round2(fPct),
      gapPct: round2(cPct - fPct),
    };
  }
  if (!cHigh && fHigh) {
    return {
      key: "classroom_inconsistency",
      label: "متذبذب (منخفض مستمر / أفضل نهائي)",
      action: "تحفيز ومتابعة الواجبات والأنشطة الصفية اليومية",
      priority: 2,
      continuousPct: round2(cPct),
      finalPct: round2(fPct),
      gapPct: round2(cPct - fPct),
    };
  }
  return {
    key: "priority_support",
    label: "ضعيف في الاثنين (أولوية علاجية قصوى)",
    action: "خطة علاجية مكثفة ومتابعة فردية مع ولي الأمر",
    priority: 4,
    continuousPct: round2(cPct),
    finalPct: round2(fPct),
    gapPct: round2(cPct - fPct),
  };
}

/**
 * Build an enriched mastery & diagnostic analytics bundle aligned with
 * academic_results rows and optional academic_grade_scales overrides.
 * Returns zero sample/placeholder data when rows is empty.
 */
export function buildAlignedMasteryBundle(rows = [], options = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const scaleConfig = resolveScoreStructure(options.gradeScales || [], options.context || {});
  const mergedOptions = {
    ...scaleConfig,
    ...(options.overrides || {}),
  };

  const report = buildMasteryReport(safeRows, mergedOptions);
  const charts = buildMasteryChartData(report);

  const diagnosticCounts = {
    stable_mastery: 0,
    negative_gap: 0,
    classroom_inconsistency: 0,
    priority_support: 0,
    incomplete: 0,
    out_of_range: 0,
  };

  const studentStruggleMap = new Map();
  const subjectSupportMap = new Map();

  for (const row of safeRows) {
    const diag = classifyStudentDiagnostic(row, mergedOptions);
    diagnosticCounts[diag.key] = (diagnosticCounts[diag.key] || 0) + 1;

    const subject = String(row?.subject || "غير محدد").trim();
    if (!subjectSupportMap.has(subject)) {
      subjectSupportMap.set(subject, { subject, testedCount: 0, belowThresholdCount: 0, negativeGapCount: 0 });
    }
    const subAgg = subjectSupportMap.get(subject);
    const finalResult = parseScoreCell(row?.final, mergedOptions.finalMax);
    const masteryLimit = mergedOptions.masteryMinFinal ?? mergedOptions.finalMax * mergedOptions.masteryRatio;
    if (finalResult.status === "valid") subAgg.testedCount += 1;
    if (finalResult.status === "valid" && finalResult.value < masteryLimit) {
      subAgg.belowThresholdCount += 1;
      if (diag.key === "negative_gap") subAgg.negativeGapCount += 1;

      const studentKey = row?.studentId != null ? "id:" + row.studentId : "";
      if (studentKey) {
        if (!studentStruggleMap.has(studentKey)) {
          studentStruggleMap.set(studentKey, {
            studentId: row?.studentId || null,
            studentName: row?.studentName || "",
            section: formatClassCodeLtr(row?.section || row?.className || ""),
            grade: row?.grade || "",
            subjects: [],
          });
        }
        const entries = studentStruggleMap.get(studentKey).subjects;
        if (!entries.some(entry => entry.subject === subject)) entries.push({
          subject,
          pattern: diag.key,
          label: diag.label,
        });
      }
    }
  }

  const minSubjectsForMulti = Math.max(2, Number(options.minSubjectsForMultiStruggle || 3));
  const multiSubjectStruggling = [...studentStruggleMap.values()]
    .filter((s) => s.subjects.length >= minSubjectsForMulti)
    .sort((a, b) => b.subjects.length - a.subjects.length);

  // Intervention priority balances headcount (actual students affected) and % rate
  const interventionPriorities = [...subjectSupportMap.values()]
    .map((item) => {
      const belowThresholdPct = item.testedCount > 0
        ? round2((item.belowThresholdCount / item.testedCount) * 100)
        : 0;
      return {
        ...item,
        belowThresholdPct,
        priorityScore: round2(item.belowThresholdCount * (0.5 + belowThresholdPct / 100)),
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore);

  return {
    isEmpty: safeRows.length === 0,
    scaleConfig,
    report,
    charts,
    diagnosticCounts,
    multiSubjectStruggling,
    interventionPriorities,
    formatClassCodeLtr,
  };
}

/**
 * Convert parsed Oman Educational Portal sheets into a validated preview payload
 * ready for academic-import-core.js approval flow (never silently imports errors).
 */
export function buildPortalImportPreview(parsedSheets = [], options = {}) {
  const errors = [];
  const seenKeys = new Map();
  let duplicateCount = 0;

  for (const sheet of parsedSheets || []) {
    const label = sheet?.fileName || sheet?.metadata?.subject || "كشف بدون اسم";
    const grade = sheet?.metadata?.grade || "";
    const section = sheet?.metadata?.section || "";
    const subject = sheet?.metadata?.subject || "";
    const kind = sheet?.component?.kind || "unknown";

    if (kind === "unknown") {
      errors.push({
        severity: "error",
        code: "UNKNOWN_COMPONENT",
        sheet: label,
        message: "تعذر تحديد ما إذا كان الكشف للتقويم المستمر أم للاختبار النهائي؛ يرجى تحديده يدوياً قبل الاعتماد.",
      });
    }
    if (!subject) {
      errors.push({
        severity: "warning",
        code: "MISSING_SUBJECT",
        sheet: label,
        message: "لم يُكتشف اسم المادة من ترويسة الكشف؛ يرجى مطابقته مع دليل المواد المعتمد.",
      });
    }

    for (const rec of sheet?.records || []) {
      const key = [
        kind,
        normalizeArabicText(grade),
        normalizeArabicText(section),
        normalizeArabicText(subject),
        rec.normalizedKey || normalizeArabicText(rec.studentName),
      ].join("|");

      if (seenKeys.has(key)) {
        duplicateCount += 1;
        errors.push({
          severity: "error",
          code: "DUPLICATE_STUDENT_ROW",
          sheet: label,
          studentName: rec.studentName,
          message: `سجل مكرر للطالب "${rec.studentName}" داخل نفس المادة والشعبة.`,
        });
      } else {
        seenKeys.set(key, true);
      }

      const maxScore = kind === "continuous" ? 40 : kind === "final" ? 60 : null;
      if (maxScore !== null) {
        const parsed = parseScoreCell(rec.score, maxScore);
        if (parsed.status === "out_of_range") {
          errors.push({
            severity: "error",
            code: "SCORE_OUT_OF_RANGE",
            sheet: label,
            studentName: rec.studentName,
            message: `الدرجة (${parsed.value}) خارج النطاق المسموح (0–${maxScore}).`,
          });
        }
      }
    }
  }

  const merged = mergeOmanPortalSheets(parsedSheets, options);
  const blockingErrors = errors.filter((e) => e.severity === "error");

  return {
    canApprove: blockingErrors.length === 0 && merged.rows.length > 0,
    blockingErrorCount: blockingErrors.length,
    warningCount: errors.filter((e) => e.severity === "warning").length,
    duplicateCount,
    summary: merged.summary,
    totalStudents: merged.totalStudents,
    pairedCount: merged.pairedCount,
    unpairedCount: merged.totalStudents - merged.pairedCount,
    rows: merged.rows.map((r) => ({
      ...r,
      sectionDisplay: formatClassCodeLtr(r.section),
    })),
    errors,
  };
}
