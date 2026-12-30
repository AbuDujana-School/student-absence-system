import test from "node:test";
import assert from "node:assert/strict";
import { buildAlignedMasteryBundle } from "../academic-performance/mastery-grade-scale-adapter.mjs";
import {
  buildSupervisionBriefcase,
  evaluatePlanImpact,
  validateImprovementPlan,
} from "../academic-performance/mastery-improvement-plans.mjs";

test("validateImprovementPlan flags missing required fields and invalid date order", () => {
  const bad = validateImprovementPlan({ objective: "رفع الإتقان", startDate: "2026-12-20", endDate: "2026-12-10" });
  assert.equal(bad.isValid, false);
  assert.equal(bad.invalidDateOrder, true);
  assert.ok(bad.missingFields.includes("المادة"));

  const ok = validateImprovementPlan({
    objective: "رفع نسبة الإتقان في الرياضيات",
    targetGroup: "طلبة 10/4 دون المستوى",
    subject: "الرياضيات",
    ownerName: "أحمد السعيدي",
    startDate: "2026-11-01",
    endDate: "2026-12-30",
  });
  assert.equal(ok.isValid, true);
});

test("evaluatePlanImpact measures awaiting_followup, partial, and achieved accurately", () => {
  const baseline = [
    { continuous: 30, final: 35 },
    { continuous: 32, final: 40 },
    { continuous: 38, final: 50 },
    { continuous: 34, final: 42 },
  ];

  const pending = evaluatePlanImpact(
    { targetMasteryPct: 75, actions: [{ completed: true }, { completed: false }], evidence: [] },
    baseline,
    [],
  );
  assert.equal(pending.status, "awaiting_followup");
  assert.equal(pending.executionPct, 50);
  assert.equal(pending.evidenceCount, 0);

  const partial = evaluatePlanImpact(
    { targetMasteryPct: 75, actions: [{ completed: true }], evidence: [{ id: "e1" }] },
    baseline,
    [
      { continuous: 35, final: 48 },
      { continuous: 35, final: 50 },
      { continuous: 30, final: 40 },
      { continuous: 30, final: 38 },
    ],
  );
  assert.equal(partial.status, "partial");
  assert.equal(partial.deltaMasteryPct, 25);
  assert.equal(partial.achievementPct, 50);

  const achieved = evaluatePlanImpact(
    { targetMasteryPct: 75, actions: [{ completed: true }], evidence: [{ id: "e1" }] },
    baseline,
    [
      { continuous: 35, final: 48 },
      { continuous: 35, final: 50 },
      { continuous: 38, final: 52 },
      { continuous: 30, final: 38 },
    ],
  );
  assert.equal(achieved.status, "achieved");
  assert.equal(achieved.achievementPct, 100);
});

test("buildSupervisionBriefcase supports compact and detailed modes without fabricated evidence", () => {
  const rows = [
    { studentId: "1", studentName: "طالب 1", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 38, final: 50 },
    { studentId: "2", studentName: "طالب 2", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 36, final: 30 },
  ];
  const bundle = buildAlignedMasteryBundle(rows);
  const plans = [
    {
      objective: "تقليل الفجوة في الاختبار النهائي",
      subject: "الرياضيات",
      section: "10/4",
      status: "active",
      actions: [{ completed: true }, { completed: false }],
      evidence: [],
    },
  ];

  const compact = buildSupervisionBriefcase(bundle, { mode: "compact", scopeLabel: "قسم الرياضيات 10/4", plans });
  assert.equal(compact.mode, "compact");
  assert.equal(compact.plansCount, 1);
  assert.equal(compact.plansWithEvidenceCount, 0);
  assert.equal(compact.bySection, undefined);

  const detailed = buildSupervisionBriefcase(bundle, { mode: "detailed", scopeLabel: "قسم الرياضيات 10/4", plans });
  assert.equal(detailed.mode, "detailed");
  assert.equal(detailed.bySection.length, 1);
  assert.ok(detailed.bySection[0].section.includes("\u206610/4\u2069"));
});

test("improving only continuous assessment cannot increase final-exam mastery impact",()=>{
 const baseline=[{final:44,continuous:0},{final:45,continuous:null}];
 const after=[{final:44,continuous:40},{final:45,continuous:40}];
 const impact=evaluatePlanImpact({targetMasteryPct:75},baseline,after);
 assert.equal(impact.masteryMetricLabel,"نسبة الإتقان في الاختبار النهائي");
 assert.equal(impact.baselineMasteryPct,50);
 assert.equal(impact.followUpMasteryPct,50);
 assert.equal(impact.deltaMasteryPct,0);
});
