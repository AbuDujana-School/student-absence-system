import test from "node:test";
import assert from "node:assert/strict";
import { buildMasteryReport } from "../academic-performance/mastery-engine.mjs";
import {
  mergeOmanPortalSheets,
  parseOmanPortalSheetMatrix,
} from "../academic-performance/oman-portal-parser.mjs";

const STUDENTS_10_4 = [
  ["أحمد بن خميس بن أحمد خميس البلوشي", 30, 30],
  ["أسامة بن نعيم بن شنّان سلام اليعربي", 30, 30],
  ["أوس اياد حسن قر قور", 40, 58],
  ["أيهم بن فتحي بن سعيد محمد الغساني", 35, 39],
  ["الوليد بن صالح بن أحمد محمد البلوشي", 33, 32],
  ["الياس بن سلطان بن سالم محمد السالمي", 38, 52],
  ["تميم بن خالد بن خليفه علي السعيدي", 40, 60],
  ["جهاد بن يونس بن راشد محمد الصالحي", 34, 31],
  ["حسام بن سالم بن محمد خلفان الشيادي", 30, 30],
  ["حسين بن ياسر بن صالح علي العجمي", 39, 56],
  ["حمد بن خليفه بن محمد يوسف البريدعي", 38, 60],
  ["حمزه بن محمد بن خميس محمد الكندي", 35, 36],
  ["خالد بن جمعه بن خصيف جميل الفجري", 38, 43],
  ["ذياب بن سعيد بن خميس ناصر الخروصي", 40, 40],
  ["سالم بن خميس بن سالم سعيد الجديدي", 33, 24],
  ["سعيد بن سالم بن سعيد غريب السعيدي", 39, 41],
  ["سليمان بن خالد بن مبارك سلمان البلوشي", 38, 32],
  ["صهيب بن فتحي بن عبدالله عزاز البريكي", 28, 26],
  ["عاجب بن سعيد بن عاجب السعدي", 34, 26],
  ["عبدالعزيز بن نايف بن خليفه راشد المعمري", 35, 30],
  ["علي بن صالح بن خميس محمد السعدي", 36, 54],
  ["محمد حاتم حمزه حامد", 39, 58],
  ["محمد بن سعيد بن عبيد محسن الوهيبي", 40, 50],
  ["محمد بن عبدالله بن زاهر عبدالله الشكيلي", 37, 44],
  ["محمد بن محمود بن جمعه ابراهيم الجديدي", 39, 52],
  ["ملهم بن يحيى بن سعيد محمد الحراصي", 35, 30],
  ["نزار بن سمير بن جمعه ابراهيم الجديدي", 37, 32],
  ["وليد بن نبيل بن درويش يسرالله السعدي", 35, 30],
  ["يوسف بن يعقوب بن حميد سيف المحذوري", 40, 55],
];

const continuousMatrix = [
  ["سلطنة عمان", "وزارة التعليم", "رمز المدرسة: 2304"],
  ["كشف مراجعة إدخال الدرجات لصف دراسي ( العاشر ) - للعام الدراسي : 2027/2026 في التقويم المستمر ( الفصل الاول )"],
  ["المادة : الدراسات الاجتماعية - الشعبة : 4"],
  ["م", "اسم الطالب", "عنصر المادة", "درجة عنصر المادة", "ملاحظات"],
  ...STUDENTS_10_4.map(([name, c], i) => [i + 1, name, "التقويم المستمر", c, ""]),
  ["م", "اسم الطالب", "عنصر المادة", "درجة عنصر المادة", "ملاحظات"],
];

const finalMatrix = [
  ["سلطنة عمان", "وزارة التعليم", "رمز المدرسة: 2304"],
  ["كشف مراجعة إدخال الدرجات لصف دراسي ( العاشر ) - للعام الدراسي : 2027/2026 في امتحان نهاية الفصل الدراسي الأول ( الفصل الاول )"],
  ["المادة : الدراسات الاجتماعية - الشعبة : 4"],
  ["م", "اسم الطالب", "عنصر المادة", "درجة عنصر المادة", "ملاحظات"],
  ...STUDENTS_10_4.map(([name, , f], i) => [i + 1, name, "اختبار", f, ""]),
];

test("auto-classifies and merges real Oman Social Studies 10/4 continuous (40) & final (60) sheets", () => {
  const cSheet = parseOmanPortalSheetMatrix(continuousMatrix);
  const fSheet = parseOmanPortalSheetMatrix(finalMatrix);

  assert.equal(cSheet.component.kind, "continuous");
  assert.equal(cSheet.component.maxScore, 40);
  assert.equal(cSheet.metadata.grade, "العاشر");
  assert.equal(cSheet.metadata.sectionNumber, "4");
  assert.equal(cSheet.metadata.subject, "الدراسات الاجتماعية");
  assert.equal(cSheet.metadata.schoolCode, "2304");
  assert.equal(cSheet.records.length, 29);

  assert.equal(fSheet.component.kind, "final");
  assert.equal(fSheet.component.maxScore, 60);
  assert.equal(fSheet.records.length, 29);

  const merged = mergeOmanPortalSheets([cSheet, fSheet]);
  assert.equal(merged.totalStudents, 29);
  assert.equal(merged.pairedCount, 29);
  assert.equal(merged.unmatched.length, 0);

  const report = buildMasteryReport(merged.rows);
  assert.equal(report.school.testedCount, 29);
  assert.equal(report.school.masteredCount, 10);
  assert.equal(report.school.masteryPct, 34.48);
  assert.equal(report.school.judgment.label, "تدخل");
  assert.equal(report.school.passPct, 100);
});
