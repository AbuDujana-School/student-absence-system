import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzePortalFileBatch,
  matchTeacherFromTimetable,
  normalizeClassCode,
  parsePortalFilename,
  resolveSubjectName,
} from "../academic-performance/oman-portal-file-matcher.mjs";

const TIMETABLE_SAMPLE = [
  { matched_teacher_name: "محمد نور الدين", teacher_source_name: "محمد نور الدين السيد خليل", subject: "الدراسات الاجتماعية", class_sections: ["4/10"] },
  { matched_teacher_name: "محمد نور الدين", teacher_source_name: "محمد نور الدين السيد خليل", subject: "الدراسات الاجتماعية", class_sections: ["4/10"] },
  { matched_teacher_name: "كردي ربيع", teacher_source_name: "كردي ربيع بكري حسين", subject: "الرياضيات", class_sections: ["4/10"] },
  { matched_teacher_name: "سلطان النعماني", teacher_source_name: "سلطان محمد حمد النعمانى", subject: "اللغة العربية", class_sections: ["4/10"] },
];

const CATALOG_SUBJECTS = [
  { name: "الدراسات الاجتماعية", aliases: ["اجتماعيات"] },
  { name: "الرياضيات", aliases: [] },
];

test("normalizeClassCode converts 10.4, 10/4, and 4/10 into unified dbClassName 4/10", () => {
  assert.deepEqual(normalizeClassCode("دراسات 10.4 تقويم.xls"), {
    gradeNumber: 10,
    gradeName: "العاشر",
    sectionNumber: 4,
    dbClassName: "4/10",
    displayCode: "10/4",
  });
  assert.equal(normalizeClassCode("4/10").dbClassName, "4/10");
  assert.equal(normalizeClassCode("10-4").displayCode, "10/4");
  assert.equal(normalizeClassCode("11.3").dbClassName, "3/11");
});

test("parsePortalFilename extracts subject, class, and assessment kind from BIFF8 filenames", () => {
  const c = parsePortalFilename("دراسات 10.4 تقويم.xls", CATALOG_SUBJECTS);
  assert.equal(c.subject, "الدراسات الاجتماعية");
  assert.equal(c.classInfo.dbClassName, "4/10");
  assert.equal(c.assessmentKind, "continuous");

  const f = parsePortalFilename("رياضيات 12/1 اختبار.xlsx", CATALOG_SUBJECTS);
  assert.equal(f.subject, "الرياضيات");
  assert.equal(f.classInfo.dbClassName, "1/12");
  assert.equal(f.assessmentKind, "final");
});

test("resolveSubjectName and matchTeacherFromTimetable match exact DB records", () => {
  assert.equal(resolveSubjectName("دراسات", CATALOG_SUBJECTS), "الدراسات الاجتماعية");
  assert.equal(resolveSubjectName("عربي"), "اللغة العربية");

  const m = matchTeacherFromTimetable("4/10", "الدراسات الاجتماعية", TIMETABLE_SAMPLE);
  assert.equal(m.status, "matched");
  assert.equal(m.teacher, "محمد نور الدين");
  assert.equal(m.periods, 2);
});

test("analyzePortalFileBatch handles blank-header BIFF8 sheets with spacer rows and pairs students", () => {
  // Mirrors real uploaded BIFF8 .xls structure: R00-R15 blank, R16 header, R18/R20 spacer rows
  const blankRows = Array.from({ length: 16 }, () => []);
  const header = ["", "", "", "", "", "", "", "درجة عنصر المادة", "", "عنصر المادة", "", "اسم الطالب", "", "", "", "", "م"];

  const contMatrix = [
    ...blankRows,
    header,
    [],
    ["", "", "", "", "", "", "", 40, "", "التقويم المستمر", "", "تميم بن خالد بن خليفه علي السعيدي", "", "", "", "", 1],
    [],
    ["", "", "", "", "", "", "", 28, "", "التقويم المستمر", "", "صهيب بن فتحي بن عبدالله عزاز البريكي", "", "", "", "", 2],
  ];

  const finalMatrix = [
    ...blankRows,
    header,
    [],
    ["", "", "", "", "", "", "", 60, "", "اختبار", "", "تميم بن خالد بن خليفه علي السعيدي", "", "", "", "", 1],
    [],
    ["", "", "", "", "", "", "", 26, "", "اختبار", "", "صهيب بن فتحي بن عبدالله عزاز البريكي", "", "", "", "", 2],
  ];

  const res = analyzePortalFileBatch(
    [
      { fileName: "دراسات 10.4 تقويم.xls", matrixRows: contMatrix },
      { fileName: "دراسات 10.4 اختبار.xls", matrixRows: finalMatrix },
    ],
    { catalogSubjects: CATALOG_SUBJECTS, timetableCells: TIMETABLE_SAMPLE },
  );

  assert.equal(res.sheets.length, 2);
  assert.equal(res.sheets[0].subject, "الدراسات الاجتماعية");
  assert.equal(res.sheets[0].dbClassName, "4/10");
  assert.equal(res.sheets[0].teacher, "محمد نور الدين");
  assert.equal(res.sheets[0].kind, "continuous");
  assert.equal(res.sheets[1].kind, "final");

  assert.equal(res.merged.totalStudents, 2);
  assert.equal(res.merged.pairedCount, 2);
  assert.equal(res.merged.rows[0].teacher, "محمد نور الدين");
  assert.equal(res.report.school.masteryPct, 50); // 1/2 mastered (60>=45, 26<45)
  assert.equal(res.report.school.passPct, 100); // 2/2 passed (100>=50, 54>=50)
});
