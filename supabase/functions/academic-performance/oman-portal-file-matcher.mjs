/**
 * General-purpose Oman Educational Portal (BIFF8 .xls / .xlsx) file metadata
 * extractor, canonical class-code normalizer (10.4 <-> 4/10), subject alias
 * matcher, and timetable teacher resolver.
 *
 * Pure, zero-dependency ES module — works for ANY subject, grade (5–12),
 * section, student roster, and assessment component (Continuous 40 / Final 60).
 *
 * Real BIFF8 .xls hardening:
 *  - Filters out sparse/empty spacer rows (where row[col] === undefined, which
 *    previously became the literal string "undefined").
 *  - Falls back to filename metadata when header rows R00–R15 are empty.
 *  - Normalizes class codes between portal order (10.4 / 10/4) and DB order (4/10).
 */

import { buildMasteryReport } from "./mastery-engine.mjs";
import {
  mergeOmanPortalSheets,
  normalizeArabicText,
  parseOmanPortalSheetMatrix,
} from "./oman-portal-parser.mjs";

const GRADE_NAME_TO_NUMBER = Object.freeze({
  "الخامس": 5,
  "خامس": 5,
  "السادس": 6,
  "سادس": 6,
  "السابع": 7,
  "سابع": 7,
  "الثامن": 8,
  "ثامن": 8,
  "التاسع": 9,
  "تاسع": 9,
  "العاشر": 10,
  "عاشر": 10,
  "الحادي عشر": 11,
  "حادي عشر": 11,
  "الثاني عشر": 12,
  "ثاني عشر": 12,
});

const GRADE_NUMBER_TO_NAME = Object.freeze({
  5: "الخامس",
  6: "السادس",
  7: "السابع",
  8: "الثامن",
  9: "التاسع",
  10: "العاشر",
  11: "الحادي عشر",
  12: "الثاني عشر",
});

/** Common short aliases used in portal filenames vs. official catalog labels. */
export const DEFAULT_SUBJECT_ALIASES = Object.freeze([
  { canonical: "الدراسات الاجتماعية", tokens: ["دراسات", "اجتماعيات", "الدراسات"] },
  { canonical: "اللغة العربية", tokens: ["عربي", "العربية", "لغتي", "اللغه العربيه"] },
  { canonical: "اللغة الإنجليزية", tokens: ["انجليزي", "إنجليزي", "انكليزي", "اللغه الانجليزيه", "english"] },
  { canonical: "التربية الإسلامية", tokens: ["اسلاميه", "اسلامية", "دين", "التربيه الاسلاميه"] },
  { canonical: "الرياضيات", tokens: ["رياضيات", "الرياضيات", "math"] },
  { canonical: "العلوم", tokens: ["علوم", "العلوم"] },
  { canonical: "الفيزياء", tokens: ["فيزياء", "فيزيا", "الفيزياء"] },
  { canonical: "الكيمياء", tokens: ["كيمياء", "كيميا", "الكيمياء"] },
  { canonical: "الأحياء", tokens: ["احياء", "احيا", "الأحياء"] },
  { canonical: "تقنية المعلومات", tokens: ["تقنيه", "تقنية", "حاسوب", "مهارات رقميه", "it"] },
  { canonical: "الفنون التشكيلية", tokens: ["فنون", "تشكيليه", "رسم"] },
  { canonical: "المهارات الموسيقية", tokens: ["موسيقي", "موسيقى", "موسيقيه"] },
  { canonical: "الرياضة المدرسية", tokens: ["رياضه", "رياضة", "بدنيه"] },
  { canonical: "المهارات الحياتية", tokens: ["مهارات حياتيه", "حياتيه"] },
  { canonical: "هذا وطني", tokens: ["هذا وطني", "وطني"] },
]);

function normalizeDigits(str) {
  return String(str ?? "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function sanitizeMatrixRows(matrixRows) {
  return (Array.isArray(matrixRows) ? matrixRows : []).map((row) =>
    Array.isArray(row) ? row.map((cell) => (cell === null || cell === undefined ? "" : cell)) : [],
  );
}

/**
 * Parse a class/section code in any common portal or filename shape:
 *   "10.4", "10/4", "10-4", "4/10", "العاشر (4)"
 */
export function normalizeClassCode(input) {
  const raw = normalizeDigits(String(input ?? "")).trim();
  if (!raw) return null;

  const pair = raw.match(/(?<!\d)(\d{1,2})\s*[./\-_]\s*(\d{1,2})(?!\d)/);
  if (pair) {
    const a = Number(pair[1]);
    const b = Number(pair[2]);
    let gradeNumber = null;
    let sectionNumber = null;

    if (a >= 5 && a <= 12 && b >= 1 && b <= 20) {
      gradeNumber = a;
      sectionNumber = b;
    } else if (b >= 5 && b <= 12 && a >= 1 && a <= 20) {
      gradeNumber = b;
      sectionNumber = a;
    }

    if (gradeNumber !== null && sectionNumber !== null) {
      return {
        gradeNumber,
        gradeName: GRADE_NUMBER_TO_NAME[gradeNumber] || `الصف ${gradeNumber}`,
        sectionNumber,
        dbClassName: `${sectionNumber}/${gradeNumber}`,
        displayCode: `${gradeNumber}/${sectionNumber}`,
      };
    }
  }

  const norm = normalizeArabicText(raw);
  for (const [label, num] of Object.entries(GRADE_NAME_TO_NUMBER)) {
    const labelNorm = normalizeArabicText(label);
    if (norm.includes(labelNorm)) {
      const secMatch = norm.match(/\b(\d{1,2})\b/);
      const sectionNumber = secMatch ? Number(secMatch[1]) : null;
      return {
        gradeNumber: num,
        gradeName: GRADE_NUMBER_TO_NAME[num],
        sectionNumber,
        dbClassName: sectionNumber ? `${sectionNumber}/${num}` : "",
        displayCode: sectionNumber ? `${num}/${sectionNumber}` : `${num}`,
      };
    }
  }

  return null;
}

export function resolveSubjectName(hint, catalogSubjects = []) {
  const normHint = normalizeArabicText(hint);
  if (!normHint) return "";

  for (const item of catalogSubjects || []) {
    const name = typeof item === "string" ? item : item?.name;
    const aliases = Array.isArray(item?.aliases) ? item.aliases : [];
    const normName = normalizeArabicText(name);
    if (!normName) continue;
    if (normHint === normName || normHint.includes(normName)) return name;
    for (const al of aliases) {
      const normAl = normalizeArabicText(al);
      if (normAl && (normHint === normAl || normHint.includes(normAl))) return name;
    }
  }

  for (const entry of DEFAULT_SUBJECT_ALIASES) {
    for (const token of entry.tokens) {
      const nt = normalizeArabicText(token);
      if (nt && normHint.includes(nt)) return entry.canonical;
    }
  }

  return "";
}

export function parsePortalFilename(fileName, catalogSubjects = []) {
  const base = String(fileName ?? "").replace(/\.(xlsx?|csv)$/i, "").trim();
  const norm = normalizeArabicText(base);

  const classInfo = normalizeClassCode(base);
  const subject = resolveSubjectName(base, catalogSubjects);

  let assessmentKind = "unknown";
  if (norm.includes("تقويم") || norm.includes("مستمر")) {
    assessmentKind = "continuous";
  } else if (norm.includes("اختبار") || norm.includes("امتحان") || norm.includes("نهائي")) {
    assessmentKind = "final";
  }

  return { fileName: String(fileName ?? ""), subject, classInfo, assessmentKind };
}

export function matchTeacherFromTimetable(dbClassName, subjectName, timetableCells = []) {
  const targetClass = normalizeDigits(String(dbClassName ?? "")).replace(/\s+/g, "");
  const targetSubjNorm = normalizeArabicText(subjectName);
  if (!targetClass || !targetSubjNorm) {
    return { status: "unmatched", teacher: "", sourceName: "", candidates: [] };
  }

  const counts = new Map();
  for (const cell of timetableCells || []) {
    const sections = Array.isArray(cell?.class_sections)
      ? cell.class_sections.map((s) => normalizeDigits(String(s)).replace(/\s+/g, ""))
      : [];
    if (!sections.includes(targetClass)) continue;

    const cellSubjNorm = normalizeArabicText(cell?.subject || "");
    const resolvedCellSubj = normalizeArabicText(resolveSubjectName(cell?.subject || "") || cell?.subject || "");
    const isMatch = cellSubjNorm === targetSubjNorm
      || resolvedCellSubj === targetSubjNorm
      || (cellSubjNorm.length >= 4 && targetSubjNorm.includes(cellSubjNorm))
      || (targetSubjNorm.length >= 4 && cellSubjNorm.includes(targetSubjNorm));
    if (!isMatch) continue;

    const name = String(cell?.matched_teacher_name || cell?.teacher_source_name || "").trim();
    if (!name) continue;
    const prev = counts.get(name) || { name, sourceName: cell?.teacher_source_name || name, periods: 0 };
    prev.periods += 1;
    counts.set(name, prev);
  }

  const candidates = [...counts.values()].sort((a, b) => b.periods - a.periods);
  if (candidates.length === 0) {
    return { status: "unmatched", teacher: "", sourceName: "", candidates: [] };
  }
  if (candidates.length === 1) {
    return {
      status: "matched",
      teacher: candidates[0].name,
      sourceName: candidates[0].sourceName,
      periods: candidates[0].periods,
      candidates,
    };
  }
  return { status: "ambiguous", teacher: "", sourceName: "", candidates };
}

export function parsePortalFileWithFallback(matrixRows, fileName, options = {}) {
  const cleanMatrix = sanitizeMatrixRows(matrixRows);
  const parsed = parseOmanPortalSheetMatrix(cleanMatrix, options);
  const cleanRecords = (parsed.records || []).filter((rec) => {
    const nm = String(rec?.studentName ?? "").trim().toLowerCase();
    return nm !== "" && nm !== "undefined" && nm !== "null";
  });

  const fromName = parsePortalFilename(fileName, options.catalogSubjects || []);
  const headerClass = normalizeClassCode(parsed.metadata?.section || parsed.metadata?.grade || "");
  const classInfo = headerClass?.dbClassName ? headerClass : (fromName.classInfo || headerClass);

  const subjectRaw = parsed.metadata?.subject || fromName.subject || "";
  const subject = resolveSubjectName(subjectRaw, options.catalogSubjects || []) || subjectRaw;

  let kind = parsed.component?.kind || "unknown";
  let maxScore = parsed.component?.maxScore ?? null;
  if (kind === "unknown" && fromName.assessmentKind !== "unknown") {
    kind = fromName.assessmentKind;
    maxScore = kind === "continuous" ? 40 : 60;
  }

  const teacherMatch = matchTeacherFromTimetable(
    classInfo?.dbClassName || "",
    subject,
    options.timetableCells || [],
  );

  return {
    ...parsed,
    records: cleanRecords,
    fileName: String(fileName ?? ""),
    metadata: {
      ...parsed.metadata,
      grade: classInfo?.gradeName || parsed.metadata?.grade || "",
      sectionNumber: classInfo?.sectionNumber ? String(classInfo.sectionNumber) : parsed.metadata?.sectionNumber || "",
      dbClassName: classInfo?.dbClassName || "",
      section: classInfo?.displayCode || parsed.metadata?.section || "",
      subject,
      teacher: teacherMatch.teacher,
      teacherMatchStatus: teacherMatch.status,
      teacherCandidates: teacherMatch.candidates,
    },
    component: { ...parsed.component, kind, maxScore },
  };
}

export function analyzePortalFileBatch(files = [], options = {}) {
  const parsedSheets = [];
  const teacherByKey = {};

  for (const file of files || []) {
    const sheet = parsePortalFileWithFallback(file.matrixRows, file.fileName, options);
    parsedSheets.push(sheet);

    if (sheet.metadata.teacher) {
      const k = `${normalizeArabicText(sheet.metadata.section)}|${normalizeArabicText(sheet.metadata.subject)}`;
      teacherByKey[k] = sheet.metadata.teacher;
    }
  }

  const merged = mergeOmanPortalSheets(parsedSheets, { teacherByKey });
  const report = buildMasteryReport(merged.rows, options);

  return {
    sheets: parsedSheets.map((s) => ({
      fileName: s.fileName,
      subject: s.metadata.subject,
      dbClassName: s.metadata.dbClassName,
      section: s.metadata.section,
      kind: s.component.kind,
      maxScore: s.component.maxScore,
      studentCount: s.records.length,
      teacher: s.metadata.teacher,
      teacherMatchStatus: s.metadata.teacherMatchStatus,
    })),
    merged,
    report,
  };
}
