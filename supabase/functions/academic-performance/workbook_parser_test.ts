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
