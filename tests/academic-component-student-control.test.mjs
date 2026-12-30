import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {normalizeComponentCorrection} from "../academic-performance/component-student-control.mjs";

test("student component corrections accept Arabic digits and enforce independent 40/60 limits",()=>{
 assert.deepEqual(normalizeComponentCorrection("٣٢٫٥",40,"تصحيح بعد مراجعة كشف الدرجات"),{score:32.5,reason:"تصحيح بعد مراجعة كشف الدرجات"});
 assert.deepEqual(normalizeComponentCorrection("60",60,"اعتماد نتيجة المراجعة"),{score:60,reason:"اعتماد نتيجة المراجعة"});
 assert.throws(()=>normalizeComponentCorrection("41",40,"سبب صحيح للتعديل"),/بين صفر و40/);
 assert.throws(()=>normalizeComponentCorrection("61",60,"سبب صحيح للتعديل"),/بين صفر و60/);
 assert.throws(()=>normalizeComponentCorrection("غائب",60,"سبب صحيح للتعديل"),/درجة رقمية/);
 assert.throws(()=>normalizeComponentCorrection("30",40,"لا"),/سبب التعديل/);
});

test("student grade dashboard is integrated into student history and server actions are admin-only",async()=>{
 const [html,js,edge,migration,moduleText]=await Promise.all([
  readFile(new URL("../academic-performance/academic-performance.html",import.meta.url),"utf8"),
  readFile(new URL("../academic-performance/academic-performance.js",import.meta.url),"utf8"),
  readFile(new URL("../supabase/functions/academic-performance/index.ts",import.meta.url),"utf8"),
  readFile(new URL("../supabase/migrations/20261230180000_academic_component_admin_corrections.sql",import.meta.url),"utf8"),
  readFile(new URL("../academic-performance/component-student-control.mjs",import.meta.url),"utf8")
 ]);
 assert.match(html,/id="componentStudentControl"/);
 assert.match(js,/initComponentStudentControl/);
 assert.match(js,/componentStudentControl\?\.setStudent\(studentId,student\)/);
 assert.match(moduleText,/component_correct_score/);
 assert.match(edge,/body\.action==="component_student_grades"/);
 assert.match(edge,/body\.action==="component_correct_score"/);
 assert.match(edge,/if\(!principal\.isGeneralAdmin\)/);
 assert.match(migration,/component_score_corrected/);
 assert.match(migration,/superseded_by=v_new_id/);
 assert.match(migration,/academic_component_student_grades/);
 assert.match(migration,/academic_component_correct_score/);
});
