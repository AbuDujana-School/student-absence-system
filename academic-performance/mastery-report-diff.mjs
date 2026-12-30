/**
 * Version-diff & structured report-export builder for the Abu Dujana
 * academic-performance mastery layer (Stages 9, 10, and 11).
 *
 * Pure, zero-dependency ES module:
 *  - Never mutates or deletes prior import versions.
 *  - Never invents sample data or claims unverified skill weaknesses.
 *  - Produces Excel-ready sheet matrices and PDF/HTML executive sections
 *    with strict RTL class-code isolation (e.g. 11/3, 10/4).
 */

import { computeGroupMetrics, parseScoreCell } from "./mastery-engine.mjs";
import { normalizeArabicText } from "./oman-portal-parser.mjs";
import { formatClassCodeLtr } from "./mastery-grade-scale-adapter.mjs";

function studentSubjectKey(row) {
  return [
    normalizeArabicText(row?.grade || ""),
    normalizeArabicText(row?.section || row?.className || ""),
    normalizeArabicText(row?.subject || ""),
    normalizeArabicText(row?.studentId || row?.studentName || ""),
  ].join("|");
}

function round2(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

/**
 * Compare two import snapshots (v1 -> v2) without mutating either array.
 * Detects added/removed students, changed continuous/final scores, and mastery delta.
 */
export function diffImportVersions(previousRows = [], nextRows = [], options = {}) {
  const prevList = Array.isArray(previousRows) ? previousRows : [];
  const nextList = Array.isArray(nextRows) ? nextRows : [];
  const continuousMax = Number.isFinite(options.continuousMax) ? options.continuousMax : 40;
  const finalMax = Number.isFinite(options.finalMax) ? options.finalMax : 60;

  const prevMap = new Map();
  for (const row of prevList) {
    prevMap.set(studentSubjectKey(row), row);
  }

  const nextMap = new Map();
  for (const row of nextList) {
    nextMap.set(studentSubjectKey(row), row);
  }

  const addedStudents = [];
  const removedStudents = [];
  const changedScores = [];
  let unchangedCount = 0;

  for (const [key, nextRow] of nextMap.entries()) {
    if (!prevMap.has(key)) {
      addedStudents.push({
        studentId: nextRow?.studentId || null,
        studentName: nextRow?.studentName || "",
        grade: nextRow?.grade || "",
        section: formatClassCodeLtr(nextRow?.section || nextRow?.className || ""),
        subject: nextRow?.subject || "",
      });
      continue;
    }

    const prevRow = prevMap.get(key);
    const pc = parseScoreCell(prevRow?.continuous, continuousMax);
    const nc = parseScoreCell(nextRow?.continuous, continuousMax);
    const pf = parseScoreCell(prevRow?.final, finalMax);
    const nf = parseScoreCell(nextRow?.final, finalMax);

    const contChanged = pc.status !== nc.status || pc.value !== nc.value;
    const finalChanged = pf.status !== nf.status || pf.value !== nf.value;

    if (contChanged || finalChanged) {
      changedScores.push({
        studentId: nextRow?.studentId || prevRow?.studentId || null,
        studentName: nextRow?.studentName || prevRow?.studentName || "",
        grade: nextRow?.grade || prevRow?.grade || "",
        section: formatClassCodeLtr(nextRow?.section || nextRow?.className || prevRow?.section || ""),
        subject: nextRow?.subject || prevRow?.subject || "",
        previousContinuous: prevRow?.continuous ?? "",
        nextContinuous: nextRow?.continuous ?? "",
        deltaContinuous: pc.status === "valid" && nc.status === "valid" ? round2(nc.value - pc.value) : null,
        previousFinal: prevRow?.final ?? "",
        nextFinal: nextRow?.final ?? "",
        deltaFinal: pf.status === "valid" && nf.status === "valid" ? round2(nf.value - pf.value) : null,
      });
    } else {
      unchangedCount += 1;
    }
  }

  for (const [key, prevRow] of prevMap.entries()) {
    if (!nextMap.has(key)) {
      removedStudents.push({
        studentId: prevRow?.studentId || null,
        studentName: prevRow?.studentName || "",
        grade: prevRow?.grade || "",
        section: formatClassCodeLtr(prevRow?.section || prevRow?.className || ""),
        subject: prevRow?.subject || "",
      });
    }
  }

  const prevMetrics = computeGroupMetrics(prevList, options);
  const nextMetrics = computeGroupMetrics(nextList, options);

  const masteryDeltaPct = prevMetrics.masteryPct !== null && nextMetrics.masteryPct !== null
    ? round2(nextMetrics.masteryPct - prevMetrics.masteryPct)
    : null;
  const passDeltaPct = prevMetrics.passPct !== null && nextMetrics.passPct !== null
    ? round2(nextMetrics.passPct - prevMetrics.passPct)
    : null;

  return {
    summary: {
      previousCount: prevList.length,
      nextCount: nextList.length,
      addedCount: addedStudents.length,
      removedCount: removedStudents.length,
      changedCount: changedScores.length,
      unchangedCount,
      masteryDeltaPct,
      passDeltaPct,
      hasChanges: addedStudents.length > 0 || removedStudents.length > 0 || changedScores.length > 0,
    },
    addedStudents,
    removedStudents,
    changedScores,
    previousMetrics: prevMetrics,
    nextMetrics: nextMetrics,
  };
}

/**
 * Derive evidence-backed strengths and development areas from an aligned mastery bundle.
 * Strictly separates verified quantitative facts from draft suggestions requiring Senior Teacher approval.
 */
export function buildEvidenceFindings(bundle) {
  if (!bundle || bundle.isEmpty) {
    return { verifiedStrengths: [], verifiedDevelopmentAreas: [], draftRecommendations: [] };
  }

  const { report, diagnosticCounts } = bundle;
  const verifiedStrengths = [];
  const verifiedDevelopmentAreas = [];
  const draftRecommendations = [];

  if (report.school.masteryPct !== null && report.school.masteryPct >= 70) {
    verifiedStrengths.push({
      type: "confirmed_metric",
      text: `نسبة الإتقان في الاختبار النهائي (عامة) بلغت ${report.school.masteryPct}% (${report.school.judgment.label}) — ${report.school.denominatorNote}.`,
    });
  } else if (report.school.masteryPct !== null && report.school.masteryPct < 50) {
    verifiedDevelopmentAreas.push({
      type: "confirmed_metric",
      text: `انخفاض نسبة الإتقان في الاختبار النهائي (عامة) إلى ${report.school.masteryPct}% (${report.school.judgment.label}) — ${report.school.denominatorNote}.`,
    });
    draftRecommendations.push({
      status: "draft_pending_approval",
      text: "مسودة مقترحة (بانتظار اعتماد المعلم الأول): مراجعة توزيع الخطط العلاجية للطلبة دون عتبة الإتقان وتحديد المهارات المتعثرة من تحليل أوراق الاختبار.",
    });
  }

  if (report.school.gapContinuousVsFinalPct !== null && report.school.gapContinuousVsFinalPct >= 15) {
    verifiedDevelopmentAreas.push({
      type: "confirmed_gap",
      text: `فجوة واضحة بين التقويم المستمر (${report.school.avgContinuousPct}%) والاختبار النهائي (${report.school.avgFinalPct}%) بمقدار +${report.school.gapContinuousVsFinalPct} نقطة مئوية.`,
    });
    draftRecommendations.push({
      status: "draft_pending_approval",
      text: "مسودة مقترحة (بانتظار اعتماد المعلم الأول): مراجعة اتساق أدوات التقويم المستمر وتدريب الطلبة على مهارات الحل التحريري وإدارة زمن الاختبار.",
    });
  }

  if ((diagnosticCounts?.negative_gap || 0) > 0) {
    verifiedDevelopmentAreas.push({
      type: "confirmed_count",
      text: `رُصد ${diagnosticCounts.negative_gap} سجل طالب/مادة بنمط فجوة سلبية (مرتفع في التقويم المستمر ومنخفض في الاختبار النهائي).`,
    });
  }

  if ((diagnosticCounts?.priority_support || 0) > 0) {
    verifiedDevelopmentAreas.push({
      type: "confirmed_count",
      text: `رُصد ${diagnosticCounts.priority_support} سجل طالب/مادة بنمط ضعف مشترك في التقويم المستمر والاختبار النهائي (أولوية علاجية قصوى).`,
    });
  }

  if (report.bySection.length >= 2) {
    const validSections = report.bySection.filter((s) => s.masteryPct !== null);
    if (validSections.length >= 2) {
      const sorted = [...validSections].sort((a, b) => b.masteryPct - a.masteryPct);
      const top = sorted[0];
      const low = sorted[sorted.length - 1];
      verifiedStrengths.push({
        type: "confirmed_comparison",
        text: `أعلى شعبة في الإتقان: ${formatClassCodeLtr(top.section)} بنسبة ${top.masteryPct}% (${top.masteredCount}/${top.testedCount}).`,
      });
      if (top.masteryPct - low.masteryPct >= 20) {
        verifiedDevelopmentAreas.push({
          type: "confirmed_variance",
          text: `تفاوت ملحوظ بين أعلى شعبة (${formatClassCodeLtr(top.section)}: ${top.masteryPct}%) وأدنى شعبة (${formatClassCodeLtr(low.section)}: ${low.masteryPct}%).`,
        });
      }
    }
  }

  return { verifiedStrengths, verifiedDevelopmentAreas, draftRecommendations };
}

/**
 * Produce deterministic Excel sheet matrices (compatible with SheetJS aoa_to_sheet)
 * and metadata header suitable for PDF/Word report templates.
 */
export function buildReportExportPayload(bundle, meta = {}) {
  const safeMeta = {
    schoolName: meta.schoolName || "مدرسة أبو دجانة الأنصاري",
    academicYear: meta.academicYear || "",
    periodLabel: meta.periodLabel || "",
    dataVersion: meta.dataVersion || "v1",
    generatedAt: meta.generatedAt || new Date().toISOString(),
  };

  if (!bundle || bundle.isEmpty) {
    return {
      meta: safeMeta,
      isEmpty: true,
      sheets: {},
      findings: { verifiedStrengths: [], verifiedDevelopmentAreas: [], draftRecommendations: [] },
    };
  }

  const { report, diagnosticCounts, interventionPriorities, multiSubjectStruggling, scaleConfig } = bundle;
  const school = report.school;

  const sheets = {
    "ملخص_الإتقان": [
      ["المؤشر", "القيمة", "ملاحظة التوثيق"],
      ["المدرسة", safeMeta.schoolName, ""],
      ["العام الدراسي / الفترة", `${safeMeta.academicYear} ${safeMeta.periodLabel}`.trim(), ""],
      ["إصدار البيانات", safeMeta.dataVersion, ""],
      ["مصدر سلم الدرجات", scaleConfig.source, scaleConfig.matchedScope],
      ["نسبة الإتقان في الاختبار النهائي (مجمّعة) (%)", school.masteryPct ?? "", school.denominatorNote],
      ["الحكم العام", school.judgment.label, ""],
      ["نسبة النجاح (%)", school.passPct ?? "", "منفصلة عن نسبة الإتقان في الاختبار النهائي"],
      ["المتوسط العام (100)", school.avgTotal ?? "", ""],
      ["متوسط التقويم المستمر (%)", school.avgContinuousPct ?? "", ""],
      ["متوسط الاختبار النهائي (%)", school.avgFinalPct ?? "", ""],
      ["فجوة المستمر مقابل النهائي", school.gapContinuousVsFinalPct ?? "", "نقطة مئوية"],
    ],
    "المراحل_والصفوف": [
      ["المرحلة / الصف", "الممتحنون", "المتقنون", "المستبعدون", "نسبة الإتقان في الاختبار النهائي (%)", "الحكم", "نسبة النجاح (%)"],
      ...report.byGrade.map((g) => [
        formatClassCodeLtr(g.grade),
        g.testedCount,
        g.masteredCount,
        g.excludedFinalCount,
        g.masteryPct ?? "",
        g.judgment.label,
        g.passPct ?? "",
      ]),
    ],
    "الشعب": [
      ["الصف", "الشعبة", "الممتحنون", "المتقنون", "نسبة الإتقان في الاختبار النهائي (%)", "الحكم", "الفجوة"],
      ...report.bySection.map((s) => [
        formatClassCodeLtr(s.grade),
        formatClassCodeLtr(s.section),
        s.testedCount,
        s.masteredCount,
        s.masteryPct ?? "",
        s.judgment.label,
        s.gapContinuousVsFinalPct ?? "",
      ]),
    ],
    "المواد": [
      ["المادة", "الممتحنون", "المتقنون", "نسبة الإتقان في الاختبار النهائي (%)", "المتوسط المستمر (%)", "المتوسط النهائي (%)", "الفجوة"],
      ...report.bySubject.map((s) => [
        s.subject,
        s.testedCount,
        s.masteredCount,
        s.masteryPct ?? "",
        s.avgContinuousPct ?? "",
        s.avgFinalPct ?? "",
        s.gapContinuousVsFinalPct ?? "",
      ]),
    ],
    "مصفوفة_التشخيص": [
      ["الفئة التشخيصية", "العدد"],
      ["مستقر ومجيد (مرتفع مستمر + مرتفع نهائي)", diagnosticCounts.stable_mastery || 0],
      ["فجوة سلبية (مرتفع مستمر + منخفض نهائي)", diagnosticCounts.negative_gap || 0],
      ["متذبذب (منخفض مستمر + أفضل نهائي)", diagnosticCounts.classroom_inconsistency || 0],
      ["ضعيف في الاثنين (أولوية علاجية قصوى)", diagnosticCounts.priority_support || 0],
      ["بيانات غير مكتملة / غياب", diagnosticCounts.incomplete || 0],
      ["درجات خارج النطاق", diagnosticCounts.out_of_range || 0],
    ],
    "أولويات_التدخل": [
      ["المادة", "عدد الممتحنين", "عدد دون المستوى", "نسبة دون المستوى (%)", "عدد الفجوة السلبية", "مؤشر الأولوية"],
      ...interventionPriorities.map((p) => [
        p.subject,
        p.testedCount,
        p.belowThresholdCount,
        p.belowThresholdPct,
        p.negativeGapCount,
        p.priorityScore,
      ]),
    ],
    "متعددو_التعثر": [
      ["اسم الطالب", "الصف", "الشعبة", "عدد المواد المتعثر فيها", "المواد"],
      ...multiSubjectStruggling.map((st) => [
        st.studentName,
        formatClassCodeLtr(st.grade),
        st.section,
        st.subjects.length,
        st.subjects.map((x) => x.subject).join("، "),
      ]),
    ],
  };

  return {
    meta: safeMeta,
    isEmpty: false,
    sheets,
    findings: buildEvidenceFindings(bundle),
  };
}
