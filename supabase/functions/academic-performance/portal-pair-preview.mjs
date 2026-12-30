// Local, non-authoritative preview only. Do not submit component sheets through
// the legacy total-score API: an approved import supersedes the same subject.
import { parsePortalFileWithFallback, parsePortalFilename } from "./oman-portal-file-matcher.mjs";
import { normalizeArabicText } from "./oman-portal-parser.mjs";
import { computeGroupMetrics, normalizeNumericText } from "./mastery-engine.mjs";

const exactName = value => String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
const isHeader = row => {
  const cells = row.map(normalizeArabicText);
  return cells.includes("درجه عنصر الماده") && cells.some(x => x.includes("اسم الطالب"));
};

export function inspectPortalComponent(rows, fileName, expectedKind) {
  // A full-score source is an explicit import lane, never inferred from scores.
  if (expectedKind === "full") {
    rows = rows.map((row,i) => i < 30 && row.some(c=>normalizeArabicText(c).includes("اسم الطالب"))
      ? row.map(c=>["الدرجه الكليه","المجموع","درجه الماده","الدرجه"].includes(normalizeArabicText(c))?"درجة عنصر المادة":c) : row);
  }
  if (!rows.slice(0, 30).some(isHeader)) return null;
  const parsed = parsePortalFileWithFallback(rows, fileName);
  const fromName = parsePortalFilename(fileName);
  const types = new Set(parsed.records.map(r => normalizeArabicText(r.element))
    .filter(Boolean).map(v => /مستمر|تقويم/.test(v) ? "continuous" :
      /اختبار|امتحان|نهائي/.test(v) ? "final" : "unknown"));
  const explicit = types.size === 1 ? [...types][0] : null;
  const kind = explicit && explicit !== "unknown" ? explicit :
    types.size === 0 ? fromName.assessmentKind : "unknown";
  const full = expectedKind === "full";
  const fullConflict = full && (fromName.assessmentKind === "final" ||
    parsed.records.some(r=>/اختبار|امتحان/.test(normalizeArabicText(r.element))) ||
    types.size > 1 || rows.slice(0,30).some(row=>row.some(cell=>/^(?:الدرجه العظمي|النهايه العظمي|من)\s*[:：]?\s*(?:40|60|٤٠|٦٠)$/.test(normalizeArabicText(cell)))));
  const conflict = fullConflict || types.size > 1 || (!full && fromName.assessmentKind !== "unknown" && kind !== fromName.assessmentKind) ||
    (fromName.classInfo?.dbClassName && parsed.metadata.dbClassName && fromName.classInfo.dbClassName !== parsed.metadata.dbClassName) ||
    (fromName.subject && parsed.metadata.subject && fromName.subject !== parsed.metadata.subject);
  return {
    kind: conflict ? "unknown" : full ? "full" : kind,
    className: parsed.metadata.dbClassName,
    subject: parsed.metadata.subject,
    academicYear: parsed.metadata.academicYear,
    semester: parsed.metadata.semester,
    records: parsed.records.map(r => ({ name: exactName(r.studentName), score: r.score })),
  };
}

function decimalScore(value, max) {
  const text = normalizeNumericText(value);
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) && number >= 0 && number <= max ? number : null;
}

export function summarizePortalPairs(components, className) {
  const groups = new Map(), errors = [];
  for (const c of components) {
    if (!c.subject || !c.className || c.className !== className || !["continuous","final"].includes(c.kind)) {
      errors.push("تعذر تأكيد المادة أو الشعبة أو نوع التقييم لأحد الكشوف.");
      continue;
    }
    const key = c.subject;
    if (!groups.has(key)) groups.set(key, { subject: key, continuous: [], final: [] });
    groups.get(key)[c.kind].push(c);
  }
  const summaries = [];
  for (const group of groups.values()) {
    if (group.final.length !== 1) {
      summaries.push({ subject: group.subject, issue: "يلزم كشف اختبار نهائي واحد لحساب نسبة الإتقان في الاختبار النهائي." });
      continue;
    }
    const [f] = group.final, [c] = group.continuous;
    const byName = records => {
      const map = new Map();
      for (const r of records) {
        if (!r.name || map.has(r.name)) return null;
        map.set(r.name, r.score);
      }
      return map;
    };
    const fm = byName(f.records);
    if (!fm) {
      summaries.push({ subject: group.subject, issue: "يوجد اسم مكرر في كشف الاختبار النهائي؛ لا تُحتسب درجاته تلقائياً." });
      continue;
    }
    let cm = new Map(), issue = "";
    if (group.continuous.length !== 1) {
      issue = "يلزم كشف تقويم مستمر واحد لإظهار النجاح والفجوة؛ لا يؤثر نقصه أو تكراره في نسبة الإتقان في الاختبار النهائي.";
    } else if ((c.academicYear && f.academicYear && c.academicYear !== f.academicYear) ||
        (c.semester && f.semester && c.semester !== f.semester)) {
      issue = "الفترة الدراسية في الكشفين غير متطابقة؛ لم يُدمج التقويم المستمر.";
    } else {
      const mapped = byName(c.records);
      if (mapped) cm = mapped;
      else issue = "يوجد اسم مكرر في التقويم المستمر؛ لم تُدمج درجاته.";
    }
    const names = new Set([...cm.keys(), ...fm.keys()]);
    const rows = [...names].map(name => ({ continuous: decimalScore(cm.get(name),40), final: decimalScore(fm.get(name),60) }));
    // The final exam denominator is independent of the continuous assessment.
    const complete = rows.filter(r => r.continuous !== null && r.final !== null);
    const metrics = computeGroupMetrics(rows);
    summaries.push({ subject: group.subject, pairedCount: complete.length,
      incompleteCount: rows.length - complete.length, metrics, issue });
  }
  return { summaries, errors };
}
