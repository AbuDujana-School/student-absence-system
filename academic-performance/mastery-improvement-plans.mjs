/**
 * Improvement plans, before/after impact measurement, and supervision-visit
 * briefcase builder (Stages 7 & 10) aligned with academic_improvement_plans,
 * academic_plan_actions, and academic_plan_evidence.
 *
 * Pure, zero-dependency ES module:
 *  - Never fabricates completed actions, evidence, or impact figures.
 *  - Never mutates existing database records or legacy app state.
 */

import { computeGroupMetrics } from "./mastery-engine.mjs";
import { formatClassCodeLtr } from "./mastery-grade-scale-adapter.mjs";
import { buildEvidenceFindings } from "./mastery-report-diff.mjs";

export const PLAN_STATUS_LABELS = Object.freeze({
  draft: "مسودة",
  active: "قيد التنفيذ",
  completed: "مكتملة",
  cancelled: "ملغاة",
});

function round2(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

/**
 * Validate an improvement plan record before submission/display.
 */
export function validateImprovementPlan(plan = {}) {
  const missing = [];
  if (!String(plan.objective || "").trim()) missing.push("الهدف");
  if (!String(plan.targetGroup || "").trim()) missing.push("الفئة المستهدفة");
  if (!String(plan.subject || "").trim()) missing.push("المادة");
  if (!String(plan.ownerName || plan.owner || "").trim()) missing.push("المسؤول عن التنفيذ");
  if (!String(plan.startDate || "").trim()) missing.push("تاريخ البداية");
  if (!String(plan.endDate || "").trim()) missing.push("تاريخ النهاية");

  const start = plan.startDate ? Date.parse(plan.startDate) : NaN;
  const end = plan.endDate ? Date.parse(plan.endDate) : NaN;
  const invalidDateOrder = Number.isFinite(start) && Number.isFinite(end) && end < start;

  return {
    isValid: missing.length === 0 && !invalidDateOrder,
    missingFields: missing,
    invalidDateOrder,
  };
}

/**
 * Measure before/after impact of an improvement plan against actual baseline
 * and follow-up result rows. Never invents improvement when follow-up data is absent.
 */
export function evaluatePlanImpact(plan = {}, baselineRows = [], followUpRows = [], options = {}) {
  const baseline = computeGroupMetrics(baselineRows, options);
  const followUp = Array.isArray(followUpRows) && followUpRows.length > 0
    ? computeGroupMetrics(followUpRows, options)
    : null;

  const actions = Array.isArray(plan.actions) ? plan.actions : [];
  const evidence = Array.isArray(plan.evidence) ? plan.evidence : [];
  const completedActions = actions.filter((a) => a?.completed === true || a?.status === "completed").length;
  const executionPct = actions.length > 0 ? round2((completedActions / actions.length) * 100) : null;

  if (!followUp || followUp.testedCount === 0) {
    return {
      status: "awaiting_followup",
      statusLabel: "بانتظار القياس اللاحق",
      masteryMetricLabel: "نسبة الإتقان في الاختبار النهائي",
      baselineMasteryPct: baseline.masteryPct,
      followUpMasteryPct: null,
      deltaMasteryPct: null,
      deltaPassPct: null,
      targetMasteryPct: Number.isFinite(Number(plan.targetMasteryPct)) ? Number(plan.targetMasteryPct) : null,
      achievementPct: null,
      executionPct,
      completedActions,
      totalActions: actions.length,
      evidenceCount: evidence.length,
    };
  }

  const deltaMasteryPct = baseline.masteryPct !== null && followUp.masteryPct !== null
    ? round2(followUp.masteryPct - baseline.masteryPct)
    : null;
  const deltaPassPct = baseline.passPct !== null && followUp.passPct !== null
    ? round2(followUp.passPct - baseline.passPct)
    : null;

  const targetMasteryPct = Number.isFinite(Number(plan.targetMasteryPct))
    ? Number(plan.targetMasteryPct)
    : null;

  let achievementPct = null;
  let status = "needs_review";
  let statusLabel = "لم يتحقق تحسن بعد";

  if (targetMasteryPct !== null && followUp.masteryPct !== null && baseline.masteryPct !== null) {
    const requiredGain = targetMasteryPct - baseline.masteryPct;
    if (followUp.masteryPct >= targetMasteryPct) {
      achievementPct = 100;
      status = "achieved";
      statusLabel = "تحقق الهدف";
    } else if (requiredGain > 0 && deltaMasteryPct !== null && deltaMasteryPct > 0) {
      achievementPct = round2(Math.min(99.9, (deltaMasteryPct / requiredGain) * 100));
      status = "partial";
      statusLabel = "تحسن جزئي";
    } else {
      achievementPct = 0;
    }
  } else if (deltaMasteryPct !== null) {
    if (deltaMasteryPct >= 5) {
      status = "improved";
      statusLabel = "تحسن ملحوظ";
    } else if (deltaMasteryPct > 0) {
      status = "partial";
      statusLabel = "تحسن طفيف";
    }
  }

  return {
    status,
    statusLabel,
    masteryMetricLabel: "نسبة الإتقان في الاختبار النهائي",
    baselineMasteryPct: baseline.masteryPct,
    followUpMasteryPct: followUp.masteryPct,
    deltaMasteryPct,
    deltaPassPct,
    targetMasteryPct,
    achievementPct,
    executionPct,
    completedActions,
    totalActions: actions.length,
    evidenceCount: evidence.length,
  };
}

/**
 * Build a structured Supervision Visit Briefcase (حقيبة الزيارة الإشرافية)
 * supporting both "compact" (مختصرة) and "detailed" (تفصيلية) editions.
 * Strictly grounded in actual metrics, verified findings, and real plan evidence.
 */
export function buildSupervisionBriefcase(bundle, options = {}) {
  const mode = options.mode === "detailed" ? "detailed" : "compact";
  const plans = Array.isArray(options.plans) ? options.plans : [];
  const schoolName = options.schoolName || "مدرسة أبو دجانة الأنصاري";
  const scopeLabel = formatClassCodeLtr(options.scopeLabel || "نطاق الزيارة الإشرافية");
  const periodLabel = options.periodLabel || "";
  const dataVersion = options.dataVersion || "v1";

  const findings = buildEvidenceFindings(bundle);
  const planSummaries = plans.map((p) => {
    const actions = Array.isArray(p.actions) ? p.actions : [];
    const evidence = Array.isArray(p.evidence) ? p.evidence : [];
    const completed = actions.filter((a) => a?.completed === true || a?.status === "completed").length;
    return {
      objective: p.objective || "",
      subject: p.subject || "",
      section: formatClassCodeLtr(p.section || p.className || ""),
      statusLabel: PLAN_STATUS_LABELS[p.status] || "غير محدد",
      completedActions: completed,
      totalActions: actions.length,
      evidenceCount: evidence.length,
      hasVerifiedEvidence: evidence.length > 0,
    };
  });

  const base = {
    mode,
    meta: {
      schoolName,
      scopeLabel,
      periodLabel,
      dataVersion,
      generatedAt: options.generatedAt || new Date().toISOString(),
    },
    isEmpty: !bundle || bundle.isEmpty,
    overview: bundle && !bundle.isEmpty
      ? {
          masteryMetricLabel: "نسبة الإتقان في الاختبار النهائي",
          masteryPct: bundle.report.school.masteryPct,
          judgmentLabel: bundle.report.school.judgment.label,
          passPct: bundle.report.school.passPct,
          avgTotal: bundle.report.school.avgTotal,
          gapContinuousVsFinalPct: bundle.report.school.gapContinuousVsFinalPct,
          denominatorNote: bundle.report.school.denominatorNote,
        }
      : null,
    verifiedStrengths: findings.verifiedStrengths,
    verifiedDevelopmentAreas: findings.verifiedDevelopmentAreas,
    plansCount: planSummaries.length,
    plansWithEvidenceCount: planSummaries.filter((p) => p.hasVerifiedEvidence).length,
    plans: planSummaries,
  };

  if (mode === "detailed" && bundle && !bundle.isEmpty) {
    base.byGrade = bundle.report.byGrade.map((g) => ({
      ...g,
      grade: formatClassCodeLtr(g.grade),
    }));
    base.bySection = bundle.report.bySection.map((s) => ({
      ...s,
      grade: formatClassCodeLtr(s.grade),
      section: formatClassCodeLtr(s.section),
    }));
    base.interventionPriorities = bundle.interventionPriorities;
    base.draftRecommendations = findings.draftRecommendations;
  }

  return base;
}
