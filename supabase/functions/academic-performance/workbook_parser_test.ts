import { XLSX as SheetJS } from "./vendor/xlsx.full.min.mjs";
import { parseAcademicWorkbook } from "./workbook_parser.ts";

const XLSX: any = SheetJS as any;

function workbookBytes(bookType: "xlsx" | "xls"): Uint8Array {
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet([
    ["اسم الطالب", "المجموع النهائي", "النهاية العظمى", "التقدير"],
    ["طالب اختبار محلي", 87, 100, "جيد جداً"],
  ]);
  XLSX.utils.book_append_sheet(workbook, worksheet, "نتائج");
  const bytes = XLSX.write(workbook, { bookType, type: "array" });
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

for (const format of ["xlsx", "xls"] as const) {
  Deno.test("academic workbook parser reads Arabic " + format.toUpperCase() + " files locally", () => {
    const fileName = format === "xls" ? "اختبار.xls" : "اختبار.xlsx";
    const parsed = parseAcademicWorkbook(workbookBytes(format), fileName);
    const row = parsed.sheets[0]?.rows[0];
    if (!row) throw new Error("Expected one parsed student row.");
    if (row.student_name_snapshot !== "طالب اختبار محلي") {
      throw new Error("Arabic student name mismatch: " + row.student_name_snapshot);
    }
    if (row.score !== 87 || row.max_score !== 100) {
      throw new Error("Score parsing mismatch: " + row.score + "/" + row.max_score);
    }
    if (row.result_status !== "included") {
      throw new Error("Unexpected result status: " + row.result_status);
    }
  });
}

Deno.test("component sheet must not become a full-term import even with an extra total column", () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([
    ["اسم الطالب","درجة عنصر المادة","عنصر المادة","المجموع"],
    ["طالب تجريبي",45,"اختبار",45],
  ]),"component");
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([
    ["اسم الطالب","المجموع النهائي","النهاية العظمى"],
    ["طالب تجريبي",85,100],
  ]),"ordinary");
  const bytes = new Uint8Array(XLSX.write(workbook,{bookType:"xls",type:"array"}));
  const parsed = parseAcademicWorkbook(bytes,"sample.xls");
  if (parsed.sheets.length !== 1 || parsed.sheets[0].sheet_name !== "ordinary") {
    throw new Error("Unexpected component accepted by legacy total import");
  }
  if (parsed.sheetErrors[0]?.error_code !== "PORTAL_COMPONENT_REQUIRES_PAIRED_IMPORT") {
    throw new Error("Expected explicit component rejection");
  }
});
