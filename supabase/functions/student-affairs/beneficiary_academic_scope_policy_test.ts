import { assertEquals } from "jsr:@std/assert@1";
import { canMutateBeneficiaryAcademicScope } from "./beneficiary_academic_scope_policy.ts";

Deno.test("non-General-Admin may preserve an unchanged manual academic scope while updating unrelated permissions", () => {
  const current = {
    academicPerformance: true,
    academicPerformanceScope: "assigned",
    academicPerformanceExtraScopes: ["1/10\u001fاللغة العربية"],
    attendance: false
  };
  const next = {
    academicPerformance: true,
    academicPerformanceScope: "assigned",
    academicPerformanceExtraScopes: ["1/10\u001fاللغة العربية"],
    attendance: true
  };
  assertEquals(canMutateBeneficiaryAcademicScope(false, "update", current, next), true);
});

Deno.test("non-General-Admin cannot add, remove or rewrite manual academic class-subject scopes", () => {
  const current = {
    academicPerformance: true,
    academicPerformanceScope: "assigned",
    academicPerformanceExtraScopes: ["1/10\u001fاللغة العربية"]
  };
  for (const next of [
    { ...current, academicPerformanceExtraScopes: ["1/10\u001fاللغة العربية", "1/12\u001fالرياضيات"] },
    { ...current, academicPerformanceExtraScopes: [] },
    { ...current, academicPerformanceScope: "subject_wide" },
    { ...current, academicPerformance: false }
  ]) {
    assertEquals(canMutateBeneficiaryAcademicScope(false, "update", current, next), false);
  }
});

Deno.test("nested additional-admin overrides cannot mutate or create academic scope", () => {
  const current = {
    academicPerformance: false,
    academicPerformanceScope: "assigned",
    additionalAdminOverrides: {
      academicPerformance: true,
      academicPerformanceScope: "school_read",
      academicPerformanceExtraScopes: ["1/12\u001fاللغة العربية"]
    }
  };
  const changed = structuredClone(current);
  changed.additionalAdminOverrides.academicPerformanceExtraScopes = [];
  assertEquals(canMutateBeneficiaryAcademicScope(false, "update", current, changed), false);
  assertEquals(canMutateBeneficiaryAcademicScope(false, "create", null, {
    academicPerformance: false,
    academicPerformanceScope: "assigned",
    academicPerformanceExtraScopes: ["1/9\u001fاللغة العربية"]
  }), false);
});


Deno.test("non-General-Admin cannot grant first-teacher, schoolwide, print or certificate capabilities",()=>{
 const current={academicPerformance:true,academicPerformanceScope:"assigned",academicPerformanceExtraScopes:[]};
 const protectedChanges=[
  {...current,academicPerformanceFirstTeacher:true,academicPerformanceScope:"subject_wide"},
  {...current,academicPerformanceSchoolwide:true,academicPerformanceScope:"school_read"},
  {...current,academicPerformanceReportsPrint:true},
  {...current,academicPerformanceGradeToppers:true},
  {...current,academicPerformanceGradeToppersPrint:true},
  {...current,academicPerformanceSubjectCertificates:true},
 ];
 for(const next of protectedChanges)assertEquals(canMutateBeneficiaryAcademicScope(false,"update",current,next),false);
});
Deno.test("delegated administrator must preserve new nested academic capability flags",()=>{
 const current={academicPerformance:false,academicPerformanceScope:"assigned",additionalAdminOverrides:{
  academicPerformance:true,academicPerformanceScope:"school_read",academicPerformanceSchoolwide:true,
  academicPerformanceReportsPrint:true,academicPerformanceGradeToppersPrint:true
 }};
 const next=structuredClone(current);next.additionalAdminOverrides.academicPerformanceGradeToppersPrint=false;
 assertEquals(canMutateBeneficiaryAcademicScope(false,"update",current,next),false);
 assertEquals(canMutateBeneficiaryAcademicScope(false,"update",current,{
  ...current,attendance:true
 }),true);
});

Deno.test("General System Admin alone may change beneficiary academic scope", () => {
  const current = { academicPerformance: false, academicPerformanceScope: "assigned", academicPerformanceExtraScopes: [] };
  const next = { academicPerformance: true, academicPerformanceScope: "subject_wide", academicPerformanceExtraScopes: ["1/10\u001fاللغة العربية"] };
  assertEquals(canMutateBeneficiaryAcademicScope(true, "update", current, next), true);
  assertEquals(canMutateBeneficiaryAcademicScope(true, "create", null, next), true);
});
