import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectPortalComponent, summarizePortalPairs } from "../academic-performance/portal-pair-preview.mjs";

const sheet = (kind, grades) => [
  ...Array.from({length:16},()=>[]),
  ["اسم الطالب","عنصر المادة","درجة عنصر المادة"],[],
  ...grades.flatMap(([name,grade])=>[[name,kind,grade],[]]),
];
function pair() {
  return [
    inspectPortalComponent(sheet("التقويم المستمر", [["طالب ألف",40],["طالب باء",30],["طالب جيم",null]]),"دراسات 10.4 تقويم.xls"),
    inspectPortalComponent(sheet("اختبار", [["طالب باء",40],["طالب ألف",45],["طالب جيم",55]]),"دراسات 10.4 اختبار.xls"),
  ];
}
test("only component header invokes portal detection, ordinary total results retain existing path",()=>{
  assert.equal(inspectPortalComponent([["اسم الطالب","المجموع"],["طالب ألف",80]],"عربي.xlsx"),null);
});
test("spacer rows ignored, exact names paired regardless of order, missing grades not zero",()=>{
  const parts=pair();
  assert.equal(parts[0].records.length,3);
  const {summaries,errors}=summarizePortalPairs(parts,"4/10");
  assert.deepEqual(errors,[]);
  assert.equal(summaries[0].pairedCount,2);
  assert.equal(summaries[0].incompleteCount,1);
  assert.equal(summaries[0].metrics.masteryPct,66.67);
  assert.equal(summaries[0].metrics.testedCount,3);
  assert.equal(summaries[0].metrics.passPct,100);
});
test("class disagreement, contradictory element type, missing and duplicate parts fail closed",()=>{
  const parts=pair();
  assert.equal(summarizePortalPairs(parts,"5/10").summaries.length,0);
  assert.ok(summarizePortalPairs(parts.slice(0,1),"4/10").summaries[0].issue);
  assert.ok(summarizePortalPairs([...parts,parts[1]],"4/10").summaries[0].issue);
  assert.equal(inspectPortalComponent(sheet("اختبار",[["طالب ألف",50]]),"دراسات 10.4 تقويم.xls").kind,"unknown");
});
test("duplicate names and conflicting periods are not silently merged",()=>{
  const parts=pair();
  parts[0].records.push(parts[0].records[0]);
  assert.ok(summarizePortalPairs(parts,"4/10").summaries[0].issue);
  const other=pair();
  other[0].academicYear="2025/2026";other[1].academicYear="2026/2027";
  assert.ok(summarizePortalPairs(other,"4/10").summaries[0].issue);
});
test("invalid scores and hex strings never become valid numeric grades",()=>{
  const parts=pair();
  parts[0].records[0].score="0x20";
  parts[1].records[0].score=61;
  assert.equal(summarizePortalPairs(parts,"4/10").summaries[0].metrics.masteryPct,100);
  assert.equal(summarizePortalPairs(parts,"4/10").summaries[0].metrics.passPct,null);
});

test("real BIFF8 binary round trip through the vendored Excel library", async()=>{
  const {createRequire}=await import("node:module");
  const XLSX=createRequire(import.meta.url)("../academic-performance/vendor/xlsx.full.min.js");
  const read=(kind,marks,fileName)=>{
    const workbook=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet(sheet(kind,marks)),"Sheet1");
    const bytes=XLSX.write(workbook,{type:"buffer",bookType:"biff8"});
    const parsed=XLSX.read(bytes,{type:"buffer",dense:true,WTF:true});
    const rows=XLSX.utils.sheet_to_json(parsed.Sheets.Sheet1,{header:1,raw:true,defval:null,blankrows:false});
    return inspectPortalComponent(rows,fileName);
  };
  const c=read("التقويم المستمر",[["طالب ألف",40],["طالب باء",30]],"دراسات 10.4 تقويم.xls");
  const f=read("اختبار",[["طالب ألف",45],["طالب باء",40]],"دراسات 10.4 اختبار.xls");
  assert.equal(summarizePortalPairs([c,f],"4/10").summaries[0].metrics.masteryPct,50);
});

test("Edge Function bundle includes a static, local portal workbook parser dependency graph",async()=>{
 const {readFile}=await import("node:fs/promises");
 const base=new URL("../supabase/functions/academic-performance/",import.meta.url);
 const [edgeParser,edgePortal,edgeMatcher,edgeOman,edgeMastery]=await Promise.all([
  readFile(new URL("workbook_parser.ts",base),"utf8"),
  readFile(new URL("portal-pair-preview.mjs",base),"utf8"),
  readFile(new URL("oman-portal-file-matcher.mjs",base),"utf8"),
  readFile(new URL("oman-portal-parser.mjs",base),"utf8"),
  readFile(new URL("mastery-engine.mjs",base),"utf8")
 ]);
 assert.match(edgeParser,/import \{ inspectPortalComponent \} from "\.\/portal-pair-preview\.mjs"/);
 assert.doesNotMatch(edgeParser,/await import\("\.\.\/\.\.\/\.\.\/academic-performance\/portal-pair-preview\.mjs"\)/);
 assert.match(edgePortal,/from "\.\/oman-portal-file-matcher\.mjs"/);
 assert.match(edgeMatcher,/from "\.\/oman-portal-parser\.mjs"/);
 assert.match(edgeOman,/from "\.\/mastery-engine\.mjs"/);
 assert.match(edgeMastery,/export function normalizeNumericText/);
});

test("final-only preview is independent of missing, duplicate or invalid continuous assessment",()=>{
  const parts=pair();
  const withBoth=summarizePortalPairs(parts,"4/10").summaries[0].metrics;
  for(const variant of [[parts[1]],[...parts,parts[0]],[{...parts[0],records:[]},parts[1]]]){
    const result=summarizePortalPairs(variant,"4/10").summaries[0].metrics;
    assert.equal(result.masteryPct,withBoth.masteryPct);
    assert.equal(result.testedCount,withBoth.testedCount);
    assert.equal(result.passPct,null);
    assert.equal(result.gapContinuousVsFinalPct,null);
  }
});

test("BIFF8 portal columns can place score before assessment element as in education portal export",()=>{
 const rows=[...Array.from({length:16},()=>[]),
 ["","","","","","","","درجة عنصر المادة","","عنصر المادة","","اسم الطالب","","","","","م"],
 [],
 ["","","","","","","",45,"","اختبار","","طالب تجريبي","","","","",1],
 []];
 const part=inspectPortalComponent(rows,"دراسات 10.4 اختبار.xls");
 assert.equal(part.kind,"final");
 assert.equal(part.records.length,1);
 assert.equal(summarizePortalPairs([part],"4/10").summaries[0].metrics.masteryPct,100);
});
