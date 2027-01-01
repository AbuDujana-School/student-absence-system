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


Deno.test("academic workbook parser rejects extensions that do not match the file signature", () => {
  const xlsx = workbookBytes("xlsx");
  const xls = workbookBytes("xls");

  for (const [bytes, fileName] of [[xlsx, "incorrect.xls"], [xls, "incorrect.xlsx"]] as const) {
    let code = "";
    try {
      parseAcademicWorkbook(bytes, fileName);
    } catch (error) {
      code = error instanceof Error ? error.message : "";
    }
    if (code !== "WORKBOOK_CONTENT_TYPE_MISMATCH") {
      throw new Error("Expected signature mismatch rejection, got: " + code);
    }
  }
});

Deno.test("academic workbook parser rejects arbitrary and truncated ZIP content before parsing", () => {
  for (const bytes of [new Uint8Array([0x50, 0x4b, 0x03, 0x04]), new TextEncoder().encode("<html>not an Excel file</html>")]) {
    let code = "";
    try {
      parseAcademicWorkbook(bytes, "unsafe.xlsx");
    } catch (error) {
      code = error instanceof Error ? error.message : "";
    }
    if (!["WORKBOOK_CONTENT_TYPE_MISMATCH", "WORKBOOK_ZIP_DIRECTORY_INVALID"].includes(code)) {
      throw new Error("Expected invalid ZIP container rejection, got: " + code);
    }
  }
});

Deno.test("academic workbook parser enforces declared ZIP expansion limits before decompression", () => {
  const bytes = workbookBytes("xlsx").slice();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let endRecord = -1;
  for (let offset = bytes.byteLength - 22; offset >= Math.max(0, bytes.byteLength - 22 - 0xffff); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      endRecord = offset;
      break;
    }
  }
  if (endRecord < 0) throw new Error("Generated XLSX has no end-of-central-directory record.");
  const centralOffset = view.getUint32(endRecord + 16, true);
  if (view.getUint32(centralOffset, true) !== 0x02014b50) {
    throw new Error("Generated XLSX central directory is invalid.");
  }
  view.setUint32(centralOffset + 24, 64 * 1024 * 1024 + 1, true);

  let code = "";
  try {
    parseAcademicWorkbook(bytes, "expanded.xlsx");
  } catch (error) {
    code = error instanceof Error ? error.message : "";
  }
  if (code !== "WORKBOOK_ZIP_ENTRY_SIZE_LIMIT") {
    throw new Error("Expected ZIP entry expansion limit rejection, got: " + code);
  }
});

Deno.test("portal component parser also validates workbook container signatures", async () => {
  const invalid = new TextEncoder().encode("not a workbook");
  let code = "";
  try {
    await (await import("./workbook_parser.ts")).parsePortalWorkbook(invalid, "component.xlsx");
  } catch (error) {
    code = error instanceof Error ? error.message : "";
  }
  if (code !== "WORKBOOK_CONTENT_TYPE_MISMATCH") {
    throw new Error("Expected portal signature validation, got: " + code);
  }
});
