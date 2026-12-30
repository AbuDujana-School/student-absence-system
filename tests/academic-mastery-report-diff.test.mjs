import test from "node:test";
import assert from "node:assert/strict";
import { buildAlignedMasteryBundle } from "../academic-performance/mastery-grade-scale-adapter.mjs";
import {
  buildEvidenceFindings,
  buildReportExportPayload,
  diffImportVersions,
} from "../academic-performance/mastery-report-diff.mjs";

test("diffImportVersions detects added, removed, changed, and unchanged student scores", () => {
  const v1 = [
    { studentId: "1", studentName: "أحمد", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 30, final: 40 },
    { studentId: "2", studentName: "سالم", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 35, final: 50 },
    { studentId: "3", studentName: "خالد", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 28, final: 32 },
  ];
  const v2 = [
    { studentId: "1", studentName: "أحمد", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 34, final: 46 },
    { studentId: "2", studentName: "سالم", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 35, final: 50 },
    { studentId: "4", studentName: "علي", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 36, final: 54 },
  ];

  const diff = diffImportVersions(v1, v2);
  assert.equal(diff.summary.hasChanges, true);
  assert.equal(diff.summary.addedCount, 1);
  assert.equal(diff.summary.removedCount, 1);
  assert.equal(diff.summary.changedCount, 1);
  assert.equal(diff.summary.unchangedCount, 1);
  assert.equal(diff.changedScores[0].deltaContinuous, 4);
  assert.equal(diff.changedScores[0].deltaFinal, 6);
  assert.equal(diff.summary.masteryDeltaPct, 66.67);
});

test("buildEvidenceFindings separates confirmed metrics from draft recommendations pending approval", () => {
  const rows = [
    { studentId: "1", studentName: "طالب 1", grade: "العاشر", section: "10/1", subject: "العلوم", continuous: 38, final: 50 },
    { studentId: "2", studentName: "طالب 2", grade: "العاشر", section: "10/2", subject: "العلوم", continuous: 38, final: 30 },
    { studentId: "3", studentName: "طالب 3", grade: "العاشر", section: "10/2", subject: "العلوم", continuous: 20, final: 25 },
  ];
  const bundle = buildAlignedMasteryBundle(rows);
  const findings = buildEvidenceFindings(bundle);

  assert.ok(findings.verifiedStrengths.some((f) => f.type === "confirmed_comparison"));
  assert.ok(findings.verifiedDevelopmentAreas.some((f) => f.type === "confirmed_variance"));
  assert.ok(findings.draftRecommendations.every((r) => r.status === "draft_pending_approval"));
});

test("buildReportExportPayload produces all 7 RTL-safe Excel sheets and handles empty input", () => {
  const emptyPayload = buildReportExportPayload(buildAlignedMasteryBundle([]), { periodLabel: "الفصل الأول" });
  assert.equal(emptyPayload.isEmpty, true);
  assert.deepEqual(emptyPayload.sheets, {});

  const rows = [
    { studentId: "1", studentName: "أحمد", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 38, final: 52 },
    { studentId: "1", studentName: "أحمد", grade: "العاشر", section: "10/4", subject: "العلوم", continuous: 22, final: 28 },
    { studentId: "1", studentName: "أحمد", grade: "العاشر", section: "10/4", subject: "العربية", continuous: 35, final: 30 },
  ];
  const payload = buildReportExportPayload(buildAlignedMasteryBundle(rows, { minSubjectsForMultiStruggle: 2 }), {
    academicYear: "2026/2027",
    periodLabel: "الفصل الأول",
    dataVersion: "v2",
  });

  assert.equal(payload.isEmpty, false);
  const sheetNames = Object.keys(payload.sheets);
  assert.deepEqual(sheetNames, [
    "ملخص_الإتقان",
    "المراحل_والصفوف",
    "الشعب",
    "المواد",
    "مصفوفة_التشخيص",
    "أولويات_التدخل",
    "متعددو_التعثر",
  ]);
  assert.equal(payload.sheets["متعددو_التعثر"].length, 2);
  assert.equal(payload.sheets["الشعب"][1][1].includes("\u206610/4\u2069"), true);
});

test("export and comparison consistently identify final exam mastery and preserve it when only continuous changes",()=>{
 const baseline=[{studentId:"1",subject:"العلوم",final:45,continuous:20}];
 const after=[{studentId:"1",subject:"العلوم",final:45,continuous:40}];
 assert.equal(diffImportVersions(baseline,after).summary.masteryDeltaPct,0);
 const payload=buildReportExportPayload(buildAlignedMasteryBundle(after));
 for(const key of ["ملخص_الإتقان","المراحل_والصفوف","الشعب","المواد"]){
  assert.ok(payload.sheets[key].flat().some(x=>String(x).includes("نسبة الإتقان في الاختبار النهائي")));
 }
});
