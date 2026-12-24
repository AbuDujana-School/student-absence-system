import { assertEquals } from "jsr:@std/assert@1";
import { hasAcademicAccessGrant, preservesAcademicAccessGrant } from "./academic_permission_grant_policy.ts";

Deno.test("only a positive academic entry or school_read scope counts as an academic grant",()=>{
  assertEquals(hasAcademicAccessGrant({academicPerformance:true}),true);
  assertEquals(hasAcademicAccessGrant({academicPerformanceScope:"school_read"}),true);
  assertEquals(hasAcademicAccessGrant({additionalAdminOverrides:{academicPerformance:true}}),true);
  assertEquals(hasAcademicAccessGrant({additionalAdminOverrides:{academicPerformanceScope:"school_read"}}),true);
  assertEquals(hasAcademicAccessGrant({academicPerformance:false,academicPerformanceScope:"assigned"}),false);
  assertEquals(hasAcademicAccessGrant({}),false);
});
Deno.test("additional administrators can preserve existing academic keys while changing unrelated permissions",()=>{
  assertEquals(preservesAcademicAccessGrant(
    {academicPerformance:true,academicPerformanceScope:"assigned",users:true},
    {academicPerformance:true,academicPerformanceScope:"assigned",users:false}
  ),true);
  assertEquals(preservesAcademicAccessGrant(
    {additionalAdminOverrides:{academicPerformance:true,academicPerformanceScope:"school_read",reports:true}},
    {additionalAdminOverrides:{academicPerformance:true,academicPerformanceScope:"school_read",reports:false}}
  ),true);
  assertEquals(preservesAcademicAccessGrant({}, {users:true}),true);
});
Deno.test("additional administrators cannot create, widen, narrow, or remove academic access grants",()=>{
  assertEquals(preservesAcademicAccessGrant({}, {academicPerformance:true}),false);
  assertEquals(preservesAcademicAccessGrant({}, {academicPerformanceScope:"school_read"}),false);
  assertEquals(preservesAcademicAccessGrant(
    {academicPerformance:true,academicPerformanceScope:"assigned"},
    {academicPerformance:true,academicPerformanceScope:"school_read"}
  ),false);
  assertEquals(preservesAcademicAccessGrant(
    {additionalAdminOverrides:{academicPerformance:true,academicPerformanceScope:"assigned"}},
    {additionalAdminOverrides:{academicPerformance:false,academicPerformanceScope:"assigned"}}
  ),false);
  assertEquals(preservesAcademicAccessGrant(
    {additionalAdminOverrides:{academicPerformanceScope:"school_read"}},
    {additionalAdminOverrides:{}}
  ),false);
});
