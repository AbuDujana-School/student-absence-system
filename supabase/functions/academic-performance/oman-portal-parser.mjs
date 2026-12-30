/**
 * Oman Ministry of Education (البوابة التعليمية) sheet classifier, parser & merger.
 * Automatically distinguishes:
 *  - التقويم المستمر (continuous, max 40)
 *  - امتحان نهاية الفصل / اختبار (final, max 60)
 * Extracts grade, section, subject, academicYear, semester, and merges students by normalized Arabic name.
 */

import { normalizeNumericText } from "./mastery-engine.mjs";

/** Normalize Arabic text for reliable matching across Excel/PDF exports. */
export function normalizeArabicText(value) {
  return String(value ?? "")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/\u0640/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseOmanPortalMetadata(headerText) {
  const raw = String(headerText ?? "");
  const flat = raw.replace(/\s+/g, " ");

  const gradeMatch = flat.match(/لصف\s+دراسي\s*\(\s*([^)]+?)\s*\)/);
  const yearMatch = flat.match(/للعام\s+الدراسي\s*[:：]?\s*(\d{4}\s*\/\s*\d{4})/);
  const subjectMatch = flat.match(/المادة\s*[:：]\s*([^-–\n\r]+)/);
  const sectionMatch = flat.match(/الشعبة\s*[:：]\s*([^\s\-–\n\r]+)/);
  const semesterMatch = flat.match(/\(\s*(الفصل\s+[^)]+?)\s*\)/);
  const schoolCodeMatch = flat.match(/رمز\s+المدرسة\s*[:：]?\s*(\d+)/);

  const grade = gradeMatch ? gradeMatch[1].trim() : "";
  const sectionNumber = sectionMatch ? normalizeNumericText(sectionMatch[1]) : "";
  const subject = subjectMatch ? subjectMatch[1].trim() : "";
  const academicYear = yearMatch ? yearMatch[1].replace(/\s+/g, "") : "";
  const semester = semesterMatch ? semesterMatch[1].trim() : "";
  const schoolCode = schoolCodeMatch ? schoolCodeMatch[1].trim() : "";
  const section = grade && sectionNumber ? `${grade} (${sectionNumber})` : (sectionNumber || grade);

  return { grade, sectionNumber, section, subject, academicYear, semester, schoolCode };
}

export function classifyAssessmentComponent({ headerText = "", elementValues = [], maxScoreSeen = null } = {}) {
  const headerNorm = normalizeArabicText(headerText);
  const elemNorms = (elementValues || []).map(normalizeArabicText).filter(Boolean);

  const hasContinuousElem = elemNorms.some((v) => v.includes("التقويم المستمر") || v.includes("مستمر"));
  const hasFinalElem = elemNorms.some((v) => v === "اختبار" || v.includes("نهايه الفصل") || v.includes("الاختبار النهائي") || v.includes("امتحان"));

  if (hasContinuousElem && !hasFinalElem) {
    return { kind: "continuous", maxScore: 40, confidence: "high", reason: "عمود عنصر المادة = التقويم المستمر" };
  }
  if (hasFinalElem && !hasContinuousElem) {
    return { kind: "final", maxScore: 60, confidence: "high", reason: "عمود عنصر المادة = اختبار" };
  }

  if (headerNorm.includes("امتحان نهايه الفصل") || headerNorm.includes("الاختبار النهائي") || headerNorm.includes("نهايه الفصل الدراسي")) {
    return { kind: "final", maxScore: 60, confidence: "high", reason: "عنوان الكشف يشير إلى امتحان نهاية الفصل" };
  }
  if (headerNorm.includes("في التقويم المستمر") || headerNorm.includes("التقويم المستمر")) {
    return { kind: "continuous", maxScore: 40, confidence: "high", reason: "عنوان الكشف يشير إلى التقويم المستمر" };
  }

  if (maxScoreSeen !== null && Number.isFinite(maxScoreSeen)) {
    if (maxScoreSeen > 40 && maxScoreSeen <= 60) {
      return { kind: "final", maxScore: 60, confidence: "medium", reason: "أعلى درجة تتجاوز 40 وحتى 60" };
    }
  }
  return { kind: "unknown", maxScore: null, confidence: "low", reason: "لم يتم التعرف على نوع التقييم تلقائياً" };
}

export function parseOmanPortalSheetMatrix(matrixRows, options = {}) {
  const rows = Array.isArray(matrixRows) ? matrixRows : [];
  let headerIdx = -1;
  let cols = { student: -1, element: -1, score: -1, notes: -1, seq: -1 };

  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const row = Array.isArray(rows[i]) ? rows[i] : [];
    const normCells = row.map(normalizeArabicText);
    const sIdx = normCells.findIndex((c) => c.includes("اسم الطالب") || c === "الطالب");
    const scIdx = normCells.findIndex((c) => c.includes("درجه عنصر الماده") || c.includes("درجه الماده") || c === "الدرجه");
    if (sIdx !== -1 && scIdx !== -1) {
      headerIdx = i;
      cols = {
        seq: normCells.findIndex((c) => c === "م" || c === "#"),
        student: sIdx,
        element: normCells.findIndex((c) => c === "عنصر الماده" || c === "العنصر"),
        score: scIdx,
        notes: normCells.findIndex((c) => c.includes("ملاحظات")),
      };
      break;
    }
  }

  const headerLines = rows.slice(0, headerIdx > 0 ? headerIdx : Math.min(rows.length, 15))
    .map((r) => (Array.isArray(r) ? r.join(" ") : String(r || "")))
    .join("\n");
  const metadata = parseOmanPortalMetadata(headerLines);

  const records = [];
  const elementValues = [];
  let maxScoreSeen = null;

  const start = headerIdx >= 0 ? headerIdx + 1 : 0;
  for (let i = start; i < rows.length; i++) {
    const row = Array.isArray(rows[i]) ? rows[i] : [];
    const studentName = String((cols.student >= 0 ? row[cols.student] : "") ?? "").trim();
    if (!studentName) continue;
    const studentNorm = normalizeArabicText(studentName);
    if (studentNorm.includes("اسم الطالب") || studentNorm === "الطالب") continue;

    const element = String((cols.element >= 0 ? row[cols.element] : "") ?? "").trim();
    const rawScore = cols.score >= 0 ? row[cols.score] : "";
    const notes = String((cols.notes >= 0 ? row[cols.notes] : "") ?? "").trim();
    const numTry = Number(normalizeNumericText(rawScore));
    if (Number.isFinite(numTry) && (maxScoreSeen === null || numTry > maxScoreSeen)) {
      maxScoreSeen = numTry;
    }
    if (element) elementValues.push(element);

    records.push({
      seq: cols.seq >= 0 ? row[cols.seq] : records.length + 1,
      studentName,
      normalizedKey: studentNorm,
      element,
      score: rawScore,
      notes,
    });
  }

  const component = classifyAssessmentComponent({ headerText: headerLines, elementValues, maxScoreSeen });
  if (options.overrideKind === "continuous" || options.overrideKind === "final") {
    component.kind = options.overrideKind;
    component.maxScore = options.overrideKind === "continuous" ? 40 : 60;
  }

  return { metadata, component, records };
}

export function mergeOmanPortalSheets(parsedSheets, options = {}) {
  const byKey = new Map();
  const unmatched = [];
  const summary = { continuousSheets: 0, finalSheets: 0, unknownSheets: 0 };

  for (const sheet of parsedSheets || []) {
    const kind = sheet?.component?.kind;
    if (kind === "continuous") summary.continuousSheets += 1;
    else if (kind === "final") summary.finalSheets += 1;
    else {
      summary.unknownSheets += 1;
      unmatched.push(sheet);
      continue;
    }

    const grade = sheet.metadata?.grade || options.defaultGrade || "غير محدد";
    const section = sheet.metadata?.section || options.defaultSection || "غير محدد";
    const subject = sheet.metadata?.subject || options.defaultSubject || "غير محدد";
    const teacher = options.teacherByKey?.[`${normalizeArabicText(section)}|${normalizeArabicText(subject)}`] || options.defaultTeacher || "";

    for (const rec of sheet.records || []) {
      const mergeKey = [
        normalizeArabicText(grade),
        normalizeArabicText(section),
        normalizeArabicText(subject),
        rec.normalizedKey || normalizeArabicText(rec.studentName),
      ].join("|");

      if (!byKey.has(mergeKey)) {
        byKey.set(mergeKey, {
          grade,
          section,
          subject,
          teacher,
          studentName: rec.studentName,
          continuous: "",
          final: "",
          notes: [],
        });
      }
      const entry = byKey.get(mergeKey);
      if (kind === "continuous") entry.continuous = rec.score;
      if (kind === "final") entry.final = rec.score;
      if (rec.notes) entry.notes.push(rec.notes);
    }
  }

  const rows = [...byKey.values()].map((r) => ({ ...r, notes: r.notes.join(" / ") }));
  const pairedCount = rows.filter((r) => r.continuous !== "" && r.final !== "").length;
  return { rows, pairedCount, totalStudents: rows.length, summary, unmatched };
}
