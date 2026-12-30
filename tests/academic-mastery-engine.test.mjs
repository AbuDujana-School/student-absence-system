import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMasteryChartData,
  buildMasteryReport,
  classifyMastery,
  computeGroupMetrics,
  parseScoreCell,
} from "../academic-performance/mastery-engine.mjs";

test("parseScoreCell handles Arabic numerals, absence tokens, and bounds", () => {
  assert.deepEqual(parseScoreCell("٤٥", 60), { status: "valid", value: 45 });
  assert.deepEqual(parseScoreCell("غ", 60), { status: "excluded", value: null, reason: "غ" });
  assert.deepEqual(parseScoreCell("غائب", 60), { status: "excluded", value: null, reason: "غائب" });
  assert.deepEqual(parseScoreCell("معفى", 60), { status: "excluded", value: null, reason: "معفى" });
  assert.deepEqual(parseScoreCell("", 60), { status: "excluded", value: null, reason: "empty" });
  assert.equal(parseScoreCell(61, 60).status, "out_of_range");
  assert.equal(parseScoreCell(-1, 60).status, "out_of_range");
});

test("classifyMastery matches the 5-tier judgment scale", () => {
  assert.equal(classifyMastery(70).label, "متميز");
  assert.equal(classifyMastery(69.99).label, "جيد");
  assert.equal(classifyMastery(60).label, "جيد");
  assert.equal(classifyMastery(50).label, "ملائم");
  assert.equal(classifyMastery(40).label, "غير ملائم");
  assert.equal(classifyMastery(39.9).label, "تدخل");
  assert.equal(classifyMastery(null).label, "لا توجد بيانات");
});

test("computeGroupMetrics excludes absence tokens from mastery denominator & averages", () => {
  const rows = [
    { continuous: 35, final: 45 },
    { continuous: 30, final: 50 },
    { continuous: 28, final: 44.5 },
    { continuous: 32, final: "غائب" },
    { continuous: 40, final: "" },
    { continuous: 38, final: 65 },
  ];
  const m = computeGroupMetrics(rows);
  assert.equal(m.testedCount, 3);
  assert.equal(m.masteredCount, 2);
  assert.equal(m.excludedFinalCount, 2);
  assert.equal(m.outOfRangeCount, 1);
  assert.equal(m.masteryPct, 66.67);
  assert.equal(m.judgment.label, "جيد");
  assert.equal(m.passPct, 100);
});

test("buildMasteryReport pools grade-level mastery properly (not unweighted section average)", () => {
  const rows = [
    ...Array.from({ length: 8 }, () => ({ grade: "التاسع", section: "التاسع أول", subject: "الرياضيات", teacher: "أحمد", continuous: 36, final: 50 })),
    ...Array.from({ length: 2 }, () => ({ grade: "التاسع", section: "التاسع أول", subject: "الرياضيات", teacher: "أحمد", continuous: 30, final: 35 })),
    ...Array.from({ length: 2 }, () => ({ grade: "التاسع", section: "التاسع ثاني", subject: "الرياضيات", teacher: "سالم", continuous: 28, final: 30 })),
  ];
  const report = buildMasteryReport(rows);
  assert.equal(report.byGrade[0].masteryPct, 66.67);
  assert.equal(report.byGrade[0].testedCount, 12);
  assert.equal(report.byGrade[0].masteredCount, 8);
  assert.equal(report.bySection.find((s) => s.section === "التاسع أول").masteryPct, 80);
  assert.equal(report.bySection.find((s) => s.section === "التاسع ثاني").masteryPct, 0);
  assert.equal(report.school.masteryPct, 66.67);

  const charts = buildMasteryChartData(report);
  assert.equal(charts.kpis.masteryJudgment, "جيد");
  assert.equal(charts.sectionMasteryBars.length, 2);
  assert.equal(charts.subjectGapBars.length, 1);
  assert.equal(charts.tierDistribution.length, 5);
});

test("final-exam mastery is invariant under changes, omission and invalidity of continuous scores",()=>{
 const final = [45,44.99,60,0,"غائب",61,"0x30"];
 const variants = [[40,40,40,40,40,40,40],[0,0,0,0,0,0,0],[null,"غياب",41,-1,"",undefined,"bad"]];
 const analyses=variants.map(values=>computeGroupMetrics(final.map((score,index)=>({final:score,continuous:values[index]}))));
 for(const m of analyses){
   assert.equal(m.masteryPct,50);
   assert.equal(m.testedCount,4);
   assert.equal(m.masteredCount,2);
   assert.equal(m.masteryThresholdScore,45);
   assert.equal(m.masteryThresholdRatioPct,75);
 }
 assert.notEqual(analyses[0].passPct,analyses[1].passPct);
 assert.equal(analyses[2].passPct,null);
 assert.equal(analyses[2].gapContinuousVsFinalPct,null);
 assert.equal(computeGroupMetrics([{final:45,continuous:100}],{masteryMinFinal:48}).masteryPct,0);
 assert.equal(computeGroupMetrics([{final:48}],{masteryMinFinal:48}).masteryThresholdRatioPct,80);
});
