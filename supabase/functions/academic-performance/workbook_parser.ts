import { XLSX as SheetJS, cptable as codepageTable } from "./vendor/xlsx.full.min.mjs";
import { inspectPortalComponent } from "./portal-pair-preview.mjs";

// Use the exact SheetJS CE 0.20.3 full build already shipped with the school UI.
// Keeping the parser fully local makes the Edge bundle deterministic and retains
// the legacy Excel codepage tables needed for older Arabic .xls workbooks.
const XLSX: any = SheetJS as any;
XLSX.set_cptable(codepageTable as any);

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_SHEETS = 20;
export const MAX_ROWS = 20_000;
export const MAX_CELLS = 250_000;
export const MAX_CELL_TEXT = 10_000;

const ALIASES: Record<string, string[]> = {
  studentName: [
    "اسم الطالب", "اسم الطالب كاملا", "اسم الطالب كامل", "اسم الطالب الكامل",
    "الاسم الكامل للطالب", "اسم التلميذ", "اسم التلميذ الكامل",
    "student name", "full student name", "student full name", "full name"
  ],
  score: [
    "المجموع الكلي", "المجموع النهائي", "المجموع", "الدرجة الكلية",
    "الدرجة النهائية", "الدرجة", "الدرجه", "العلامة",
    "total score", "final score", "total", "score", "marks", "mark"
  ],
  maxScore: [
    "النهاية العظمى", "الدرجة العظمى", "الدرجة القصوى", "الدرجة الكلية القصوى",
    "من", "الدرجة من", "maximum score", "max score", "out of", "maximum"
  ],
  gradeLabel: ["التقدير العام", "التقدير النهائي", "التقدير", "المستوى", "grade", "level"],
  status: ["حالة القيد", "حالة الطالب", "حالة النتيجة", "الحالة", "student status", "enrolment status", "status"],
  serial: ["الرقم التسلسلي", "التسلسل", "رقم الطالب", "الرقم"],
  nationality: ["الجنسية", "nationality"]
};

export type AcademicResultStatus = "included" | "absent" | "transferred" | "exempt" | "withdrawn" | "unknown";
export type AcademicMatchStatus = "matched" | "ambiguous" | "unmatched";

export type ParsedAcademicRow = {
  source_row_number: number;
  student_name_snapshot: string;
  normalized_student_name: string;
  score: number | null;
  max_score: number | null;
  grade_label_snapshot: string | null;
  student_status_snapshot: string | null;
  result_status: AcademicResultStatus;
  source_values: Record<string, unknown>;
};

export type ParsedAcademicSheet = {
  sheet_name: string;
  row_count: number;
  columns_map: Record<string, number>;
  headers: string[];
  rows: ParsedAcademicRow[];
  issues: Array<{ code: string; severity: "warning" | "blocking"; source_row_number: number | null; details: Record<string, unknown> }>;
  duplicate_names: Array<{ normalized_name: string; rows: number[] }>;
};

export type ParseOptions = {
  selected_sheets?: string[];
  column_overrides?: Record<string, Record<string, number>>;
};

const OLE_COMPOUND_FILE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const ZIP_LOCAL_FILE_SIGNATURE = 0x04034b50;
const ZIP_CENTRAL_FILE_SIGNATURE = 0x02014b50;
const ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const MAX_ZIP_ENTRIES = 512;
const MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;

function assertOleWorkbookContainer(bytes: Uint8Array): void {
  if (bytes.byteLength < 512 ||
      !OLE_COMPOUND_FILE_SIGNATURE.every((value, index) => bytes[index] === value)) {
    throw new Error("WORKBOOK_CONTENT_TYPE_MISMATCH");
  }
}

function assertZipWorkbookContainer(bytes: Uint8Array, extension: string): void {
  if (bytes.byteLength < 22 ||
      bytes[0] !== 0x50 || bytes[1] !== 0x4b ||
      bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    throw new Error("WORKBOOK_CONTENT_TYPE_MISMATCH");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minimumEndRecordOffset = Math.max(0, bytes.byteLength - 22 - 0xffff);
  let endRecordOffset = -1;
  for (let offset = bytes.byteLength - 22; offset >= minimumEndRecordOffset; offset--) {
    if (view.getUint32(offset, true) === ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE) {
      const commentLength = view.getUint16(offset + 20, true);
      if (offset + 22 + commentLength <= bytes.byteLength) {
        endRecordOffset = offset;
        break;
      }
    }
  }
  if (endRecordOffset < 0) throw new Error("WORKBOOK_ZIP_DIRECTORY_INVALID");

  const diskNumber = view.getUint16(endRecordOffset + 4, true);
  const centralDirectoryDisk = view.getUint16(endRecordOffset + 6, true);
  const entriesOnDisk = view.getUint16(endRecordOffset + 8, true);
  const entryCount = view.getUint16(endRecordOffset + 10, true);
  const centralDirectorySize = view.getUint32(endRecordOffset + 12, true);
  const centralDirectoryOffset = view.getUint32(endRecordOffset + 16, true);

  if (diskNumber !== 0 || centralDirectoryDisk !== 0 || entriesOnDisk !== entryCount) {
    throw new Error("WORKBOOK_ZIP_MULTI_DISK_UNSUPPORTED");
  }
  if (entryCount === 0 || entryCount > MAX_ZIP_ENTRIES) {
    throw new Error("WORKBOOK_ZIP_ENTRY_LIMIT");
  }
  if (centralDirectorySize === 0xffffffff || centralDirectoryOffset === 0xffffffff) {
    throw new Error("WORKBOOK_ZIP64_UNSUPPORTED");
  }
  const centralDirectoryEnd = centralDirectoryOffset + centralDirectorySize;
  if (!Number.isSafeInteger(centralDirectoryEnd) ||
      centralDirectoryOffset < 0 || centralDirectoryEnd > endRecordOffset) {
    throw new Error("WORKBOOK_ZIP_DIRECTORY_INVALID");
  }

  const decoder = new TextDecoder("utf-8", { fatal: false });
  const parts = new Set<string>();
  let totalUncompressedBytes = 0;
  let cursor = centralDirectoryOffset;

  for (let entryIndex = 0; entryIndex < entryCount; entryIndex++) {
    if (cursor + 46 > centralDirectoryEnd ||
        view.getUint32(cursor, true) !== ZIP_CENTRAL_FILE_SIGNATURE) {
      throw new Error("WORKBOOK_ZIP_DIRECTORY_INVALID");
    }

    const flags = view.getUint16(cursor + 8, true);
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedBytes = view.getUint32(cursor + 20, true);
    const uncompressedBytes = view.getUint32(cursor + 24, true);
    const fileNameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const startDisk = view.getUint16(cursor + 34, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const entryEnd = cursor + 46 + fileNameLength + extraLength + commentLength;

    if (entryEnd > centralDirectoryEnd || entryEnd < cursor ||
        startDisk !== 0 || localHeaderOffset === 0xffffffff) {
      throw new Error("WORKBOOK_ZIP_DIRECTORY_INVALID");
    }
    if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0) {
      throw new Error("WORKBOOK_ZIP_ENCRYPTED");
    }
    if (compressionMethod !== 0 && compressionMethod !== 8) {
      throw new Error("WORKBOOK_ZIP_COMPRESSION_UNSUPPORTED");
    }
    if (compressedBytes === 0xffffffff || uncompressedBytes === 0xffffffff) {
      throw new Error("WORKBOOK_ZIP64_UNSUPPORTED");
    }
    if (uncompressedBytes > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) {
      throw new Error("WORKBOOK_ZIP_ENTRY_SIZE_LIMIT");
    }
    totalUncompressedBytes += uncompressedBytes;
    if (totalUncompressedBytes > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error("WORKBOOK_ZIP_EXPANDED_SIZE_LIMIT");
    }
    if (compressedBytes === 0 && uncompressedBytes > 0) {
      throw new Error("WORKBOOK_ZIP_EXPANSION_RATIO_LIMIT");
    }
    if (compressedBytes > 0 && uncompressedBytes / compressedBytes > 1000) {
      throw new Error("WORKBOOK_ZIP_EXPANSION_RATIO_LIMIT");
    }

    const fileName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + fileNameLength));
    parts.add(fileName.replaceAll("\\", "/"));
    cursor = entryEnd;
  }

  if (cursor !== centralDirectoryEnd) throw new Error("WORKBOOK_ZIP_DIRECTORY_INVALID");
  if (!parts.has("[Content_Types].xml")) throw new Error("WORKBOOK_ZIP_REQUIRED_PART_MISSING");

  const workbookPart = extension === "xlsb" ? "xl/workbook.bin" : "xl/workbook.xml";
  if (!parts.has(workbookPart)) throw new Error("WORKBOOK_ZIP_REQUIRED_PART_MISSING");
}

function assertWorkbookContainer(bytes: Uint8Array, extension: string): void {
  if (extension === "xls") {
    assertOleWorkbookContainer(bytes);
    return;
  }
  if (["xlsx", "xlsm", "xlsb"].includes(extension)) {
    assertZipWorkbookContainer(bytes, extension);
    return;
  }
  throw new Error("WORKBOOK_EXTENSION_UNSUPPORTED");
}

function cleanText(value: unknown): string {
  return String(value ?? "").normalize("NFKC")
    .replace(/[\u0640\u064B-\u065F\u0670]/g, "")
    .replace(/[\u200E\u200F\u202A-\u202E]/g, "")
    .replace(/\s+/g, " ").trim();
}

export function normalizeAcademicStudentName(value: unknown): string {
  return cleanText(value).toLocaleLowerCase("ar");
}

function normalizeHeader(value: unknown): string {
  return cleanText(value).toLocaleLowerCase("ar")
    .replace(/[ـ:：()[\]{}،,._\-\/\\]+/g, " ")
    .replace(/\s+/g, " ").trim();
}

function parseNumeric(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value === null || value === undefined || typeof value === "boolean") return null;
  let text = String(value).trim();
  if (!text) return null;
  const digits: Record<string, string> = {
    "٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9",
    "۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9"
  };
  text = text.replace(/[٠-٩۰-۹]/g, char => digits[char])
    .replace(/[٪%]/g, "").replace(/٫/g, ".").replace(/[٬\s,]/g, "");
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const result = Number(text);
  return Number.isFinite(result) ? result : null;
}

function classifyResultStatus(value: unknown): AcademicResultStatus {
  const status = normalizeHeader(value);
  if (!status) return "included";
  if (/غائب|غياب/.test(status)) return "absent";
  if (/منقول|نقل/.test(status)) return "transferred";
  if (/معفى|معفاة|إعفاء|اعفاء/.test(status)) return "exempt";
  if (/منسحب|انسحاب/.test(status)) return "withdrawn";
  if (/باق|مستمر|منتظم|على مقاعد الدراسة/.test(status)) return "included";
  return "unknown";
}

function candidatesFor(row: unknown[], field: string) {
  const aliases = ALIASES[field] || [];
  const found: Array<{ index: number; label: string; rank: number }> = [];
  for (let index = 0; index < row.length; index++) {
    const header = normalizeHeader(row[index]);
    if (!header) continue;
    let rank = 0;
    for (const alias of aliases) {
      const normalizedAlias = normalizeHeader(alias);
      if (!normalizedAlias) continue;
      if (header === normalizedAlias) rank = Math.max(rank, 3);
      else if (normalizedAlias.length >= 6 && header.includes(normalizedAlias)) rank = Math.max(rank, 2);
    }
    if (rank) found.push({ index, label: String(row[index] ?? ""), rank });
  }
  return found.sort((a, b) => b.rank - a.rank || a.index - b.index);
}

function detectHeader(rows: unknown[][]) {
  let best: { rowIndex: number; columns: Record<string, number>; headers: string[]; ambiguous: string[] } | null = null;
  for (let rowIndex = 0; rowIndex < Math.min(rows.length, 30); rowIndex++) {
    const row = rows[rowIndex];
    if (!Array.isArray(row)) continue;
    const columns: Record<string, number> = {};
    const ambiguous: string[] = [];
    for (const field of Object.keys(ALIASES)) {
      const candidates = candidatesFor(row, field);
      if (!candidates.length) continue;
      const bestRank = candidates[0].rank;
      const top = candidates.filter(item => item.rank === bestRank);
      if (top.length > 1 && ["studentName", "score", "maxScore"].includes(field)) {
        ambiguous.push(field);
        continue;
      }
      columns[field] = candidates[0].index;
    }
    if (columns.studentName === undefined) continue;
    const score = (columns.score !== undefined ? 4 : 0) + (columns.gradeLabel !== undefined ? 2 : 0) +
      (columns.status !== undefined ? 1 : 0);
    if (!best || score > (best.columns.score !== undefined ? 7 : 0)) {
      best = { rowIndex, columns, headers: row.map(cleanText), ambiguous };
    }
    if (columns.score !== undefined && !ambiguous.includes("score")) return best;
  }
  return best;
}

function toJsonCell(value: unknown, sheetName: string): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value === null || value === undefined || ["string", "number", "boolean"].includes(typeof value)) {
    if (typeof value === "string" && value.length > MAX_CELL_TEXT) throw new Error("CELL_TEXT_LIMIT:" + sheetName);
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("CELL_NUMBER_INVALID:" + sheetName);
    return value ?? null;
  }
  return String(value);
}

function extractSheet(
  sheetName: string,
  rawRows: unknown[][],
  overrides: Record<string, number> = {}
): ParsedAcademicSheet {
  // Component exports are not interchangeable with full term results. A
  // separate paired-import contract must preserve their identities and scores;
  // never fall back to a generic total-score column or column override.
  const componentHeader = rawRows.slice(0, 30).some(row => {
    if (!Array.isArray(row)) return false;
    const cells = row.map(value => normalizeHeader(value).replace(/ة/g, "ه"));
    return cells.includes("درجه عنصر الماده") && cells.some(value => value.includes("اسم الطالب"));
  });
  if (componentHeader) throw new Error("PORTAL_COMPONENT_REQUIRES_PAIRED_IMPORT");
  const header = detectHeader(rawRows);
  if (!header) throw new Error("STUDENT_NAME_HEADER_NOT_FOUND");
  const columns = { ...header.columns };
  for (const [field, index] of Object.entries(overrides)) {
    if (!Object.prototype.hasOwnProperty.call(ALIASES, field) || !Number.isInteger(index) || index < 0 ||
        index >= rawRows[header.rowIndex].length) throw new Error("COLUMN_OVERRIDE_INVALID:" + field);
    columns[field] = index;
  }
  if (columns.score === undefined) throw new Error("SCORE_HEADER_NOT_FOUND");
  if (header.ambiguous.some(field => ["studentName", "score", "maxScore"].includes(field) && overrides[field] === undefined)) {
    throw new Error("AMBIGUOUS_IMPORT_COLUMNS");
  }

  const rows: ParsedAcademicRow[] = [];
  const issues: ParsedAcademicSheet["issues"] = [];
  const seen = new Map<string, number[]>();
  let rowCount = 0;
  for (let index = header.rowIndex + 1; index < rawRows.length; index++) {
    const source = rawRows[index];
    if (!Array.isArray(source) || source.every(value => value === null || value === undefined || String(value).trim() === "")) continue;
    rowCount++;
    const name = cleanText(source[columns.studentName]);
    const scoreValue = source[columns.score];
    const statusRaw = columns.status === undefined ? "" : cleanText(source[columns.status]);
    const resultStatus = classifyResultStatus(statusRaw);
    if (!name) {
      if (scoreValue !== null && scoreValue !== undefined && String(scoreValue).trim() !== "") {
        issues.push({ code: "student_name_missing", severity: "blocking", source_row_number: index + 1, details: {} });
      }
      continue;
    }

    const rawScore = parseNumeric(scoreValue);
    const rawMaxScore = columns.maxScore === undefined ? null : parseNumeric(source[columns.maxScore]);
    let score = rawScore;
    let maxScore = rawMaxScore;
    if (rawScore !== null && rawScore < 0) {
      issues.push({ code: "negative_score", severity: "blocking", source_row_number: index + 1, details: { score: rawScore } });
      score = null;
    }
    if (rawMaxScore !== null && rawMaxScore <= 0) {
      issues.push({ code: "invalid_max_score", severity: "blocking", source_row_number: index + 1, details: { max_score: rawMaxScore } });
      maxScore = null;
    }
    if (rawScore !== null && rawMaxScore !== null && rawScore > rawMaxScore) {
      issues.push({ code: "score_exceeds_max", severity: "blocking", source_row_number: index + 1, details: { score: rawScore, max_score: rawMaxScore } });
      score = null;
    }
    if (resultStatus === "included" && score === null) {
      issues.push({ code: "included_score_missing", severity: "blocking", source_row_number: index + 1, details: {} });
    }

    const normalizedName = normalizeAcademicStudentName(name);
    const sourceValues: Record<string, unknown> = {};
    for (const [field, columnIndex] of Object.entries(columns)) {
      const label = header.headers[columnIndex] || field;
      sourceValues[label] = toJsonCell(source[columnIndex], sheetName);
    }
    rows.push({
      source_row_number: index + 1,
      student_name_snapshot: name,
      normalized_student_name: normalizedName,
      score,
      max_score: maxScore,
      grade_label_snapshot: columns.gradeLabel === undefined ? null : cleanText(source[columns.gradeLabel]) || null,
      student_status_snapshot: statusRaw || null,
      result_status: resultStatus,
      source_values: sourceValues
    });
    const existing = seen.get(normalizedName) || [];
    existing.push(index + 1);
    seen.set(normalizedName, existing);
  }

  const duplicateNames = Array.from(seen.entries())
    .filter(([, positions]) => positions.length > 1)
    .map(([normalized_name, positions]) => ({ normalized_name, rows: positions }));

  if (rows.length === 0) throw new Error("NO_STUDENT_ROWS");
  return {
    sheet_name: sheetName,
    row_count: rowCount,
    columns_map: columns,
    headers: header.headers,
    rows,
    issues,
    duplicate_names: duplicateNames
  };
}

export function parseAcademicWorkbook(bytes: Uint8Array, fileName: string, options: ParseOptions = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw new Error("WORKBOOK_EMPTY");
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error("WORKBOOK_TOO_LARGE");
  const extension = fileName.split(".").pop()?.toLowerCase() || "";
  if (!["xls", "xlsx", "xlsm", "xlsb"].includes(extension)) throw new Error("WORKBOOK_EXTENSION_UNSUPPORTED");
  assertWorkbookContainer(bytes, extension);

  const workbook = XLSX.read(bytes, { type: "array", cellDates: true, dense: true, WTF: true });
  const allNames: string[] = Array.isArray(workbook.SheetNames) ? workbook.SheetNames as string[] : [];
  if (allNames.length < 1 || allNames.length > MAX_SHEETS) throw new Error("WORKBOOK_SHEET_COUNT_INVALID");
  const selected: string[] = options.selected_sheets?.length ? options.selected_sheets : allNames;
  if (selected.some(name => !allNames.includes(name))) throw new Error("SELECTED_SHEET_NOT_FOUND");

  const sheets: ParsedAcademicSheet[] = [];
  let totalRows = 0;
  let totalCells = 0;
  const sheetErrors: Array<{ sheet_name: string; error_code: string }> = [];

  for (const name of selected) {
    const worksheet = workbook.Sheets[name];
    if (!worksheet) {
      sheetErrors.push({ sheet_name: name, error_code: "SHEET_NOT_FOUND" });
      continue;
    }
    const raw = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: true, defval: null, blankrows: false }) as unknown[][];
    totalRows += raw.length;
    if (totalRows > MAX_ROWS) throw new Error("WORKBOOK_ROW_LIMIT");
    let cellCount = 0;
    for (const row of raw) {
      if (!Array.isArray(row)) continue;
      cellCount += row.length;
      for (const value of row) toJsonCell(value, name);
    }
    totalCells += cellCount;
    if (totalCells > MAX_CELLS) throw new Error("WORKBOOK_CELL_LIMIT");
    try {
      sheets.push(extractSheet(name, raw, options.column_overrides?.[name] || {}));
    } catch (error) {
      sheetErrors.push({ sheet_name: name, error_code: error instanceof Error ? error.message : "SHEET_PARSE_FAILED" });
    }
  }
  if (!sheets.length) throw new Error("NO_VALID_WORKSHEETS");
  return { sheets, sheetErrors, row_count: totalRows, cell_count: totalCells, sheet_count: selected.length };
}


// The corrected portal parser is shared with the browser worker.
export async function parsePortalWorkbook(bytes: Uint8Array,fileName:string,expectedKind?:string) {
  if (!bytes.length||bytes.length>MAX_FILE_BYTES||! /\.xlsx?$/i.test(fileName)) throw new Error("COMPONENT_FILE_INVALID");
  assertWorkbookContainer(bytes, fileName.split(".").pop()?.toLowerCase() || "");
  const workbook=XLSX.read(bytes,{type:"array",cellDates:true,dense:true,WTF:true});
  if(workbook.SheetNames.length!==1)throw new Error("COMPONENT_SINGLE_SHEET_REQUIRED");
  const sheet=workbook.Sheets[workbook.SheetNames[0]];
  const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:null,blankrows:false}) as unknown[][];
  if(rows.length>MAX_ROWS||rows.reduce((n,r)=>n+r.length,0)>MAX_CELLS)throw new Error("COMPONENT_LIMIT");
  for(const row of rows)for(const value of row)toJsonCell(value,workbook.SheetNames[0]);
  return inspectPortalComponent(rows,fileName,expectedKind);
}
