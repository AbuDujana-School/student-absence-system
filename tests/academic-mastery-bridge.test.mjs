import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAlignedMasteryBundle,
  buildPortalImportPreview,
  classifyStudentDiagnostic,
  formatClassCodeLtr,
  resolveScoreStructure,
} from "../academic-performance/mastery-grade-scale-adapter.mjs";
import { parseOmanPortalSheetMatrix } from "../academic-performance/oman-portal-parser.mjs";

test("resolveScoreStructure applies deterministic academic_grade_scales precedence", () => {
  const scales = [
    { grade_label: "العاشر", continuous_max: 30, final_max: 70, mastery_ratio: 0.7 },
    { grade_label: "العاشر", subject_name: "الرياضيات", continuous_max: 40, final_max: 60, mastery_min_final: 48 },
    { class_name: "10/4", subject_name: "الرياضيات", continuous_max: 50, final_max: 50, mastery_min_final: 40 },
  ];

  const defaultCfg = resolveScoreStructure([], { grade: "التاسع", subject: "العلوم" });
  assert.equal(defaultCfg.source, "default");
  assert.equal(defaultCfg.continuousMax, 40);
  assert.equal(defaultCfg.finalMax, 60);

  const gradeCfg = resolveScoreStructure(scales, { grade: "العاشر", subject: "العلوم" });
  assert.equal(gradeCfg.matchedScope, "grade");
  assert.equal(gradeCfg.finalMax, 70);

  const gradeSubjCfg = resolveScoreStructure(scales, { grade: "العاشر", subject: "الرياضيات" });
  assert.equal(gradeSubjCfg.matchedScope, "grade_subject");
  assert.equal(gradeSubjCfg.masteryMinFinal, 48);

  const classSubjCfg = resolveScoreStructure(scales, { className: "10/4", grade: "العاشر", subject: "الرياضيات" });
  assert.equal(classSubjCfg.matchedScope, "class_subject");
  assert.equal(classSubjCfg.finalMax, 50);
  assert.equal(classSubjCfg.masteryMinFinal, 40);
});

test("formatClassCodeLtr wraps slash-delimited class codes in bidi isolates", () => {
  const formatted = formatClassCodeLtr("الصف 11/3 - شعبة 10/4");
  assert.equal(formatted.includes("\u206611/3\u2069"), true);
  assert.equal(formatted.includes("\u206610/4\u2069"), true);
});

test("classifyStudentDiagnostic separates the 4 continuous-vs-final patterns", () => {
  assert.equal(classifyStudentDiagnostic({ continuous: 36, final: 50 }).key, "stable_mastery");
  assert.equal(classifyStudentDiagnostic({ continuous: 36, final: 30 }).key, "negative_gap");
  assert.equal(classifyStudentDiagnostic({ continuous: 20, final: 48 }).key, "classroom_inconsistency");
  assert.equal(classifyStudentDiagnostic({ continuous: 20, final: 25 }).key, "priority_support");
  assert.equal(classifyStudentDiagnostic({ continuous: 35, final: "غائب" }).key, "incomplete");
});

test("buildAlignedMasteryBundle detects multi-subject struggling students and weights headcount", () => {
  const rows = [
    { studentId: "1", studentName: "طالب أ", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 20, final: 25 },
    { studentId: "1", studentName: "طالب أ", grade: "العاشر", section: "10/4", subject: "العلوم", continuous: 35, final: 30 },
    { studentId: "1", studentName: "طالب أ", grade: "العاشر", section: "10/4", subject: "اللغة العربية", continuous: 22, final: 28 },
    { studentId: "2", studentName: "طالب ب", grade: "العاشر", section: "10/4", subject: "الرياضيات", continuous: 38, final: 55 },
    { studentId: "2", studentName: "طالب ب", grade: "العاشر", section: "10/4", subject: "العلوم", continuous: 37, final: 52 },
  ];

  const bundle = buildAlignedMasteryBundle(rows, { minSubjectsForMultiStruggle: 3 });
  assert.equal(bundle.isEmpty, false);
  assert.equal(bundle.multiSubjectStruggling.length, 1);
  assert.equal(bundle.multiSubjectStruggling[0].studentName, "طالب أ");
  assert.equal(bundle.multiSubjectStruggling[0].subjects.length, 3);
  assert.equal(bundle.diagnosticCounts.stable_mastery, 2);
  assert.equal(bundle.diagnosticCounts.priority_support, 2);
  assert.equal(bundle.diagnosticCounts.negative_gap, 1);
  assert.equal(bundle.interventionPriorities.length, 3);
});

test("buildPortalImportPreview blocks duplicates and out-of-range scores without silent import", () => {
  const matrix = [
    ["سلطنة عمان", "وزارة التعليم"],
    ["كشف مراجعة إدخال الدرجات لصف دراسي ( العاشر ) - في امتحان نهاية الفصل الدراسي الأول ( الفصل الاول )"],
    ["المادة : الدراسات الاجتماعية - الشعبة : 4"],
    ["م", "اسم الطالب", "عنصر المادة", "درجة عنصر المادة", "ملاحظات"],
    [1, "أحمد سالم", "اختبار", 55, ""],
    [2, "أحمد سالم", "اختبار", 55, ""],
    [3, "خالد ناصر", "اختبار", 75, ""],
  ];

  const parsed = parseOmanPortalSheetMatrix(matrix);
  const preview = buildPortalImportPreview([{ ...parsed, fileName: "final_10_4.xlsx" }]);
  assert.equal(preview.canApprove, false);
  assert.equal(preview.duplicateCount, 1);
  assert.equal(preview.blockingErrorCount, 2);
  assert.equal(preview.errors.some((e) => e.code === "DUPLICATE_STUDENT_ROW"), true);
  assert.equal(preview.errors.some((e) => e.code === "SCORE_OUT_OF_RANGE"), true);
});

test("intervention threshold uses only final scores, even with no continuous mark",()=>{
 const rows=[
  {studentId:1,subject:"الرياضيات",section:"4/10",final:44,continuous:null},
  {studentId:2,subject:"الرياضيات",section:"4/10",final:45,continuous:99},
 ];
 const bundle=buildAlignedMasteryBundle(rows);
 assert.equal(bundle.report.school.masteryPct,50);
 assert.equal(bundle.interventionPriorities[0].testedCount,2);
 assert.equal(bundle.interventionPriorities[0].belowThresholdCount,1);
 assert.equal(bundle.interventionPriorities[0].belowThresholdPct,50);
});
