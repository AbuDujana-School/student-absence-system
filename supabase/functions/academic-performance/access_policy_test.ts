import { assertEquals } from "jsr:@std/assert@1";
import { canImportAcademicClassSubject, canReadAcademicClass, canReadAcademicClassSubject, deriveAcademicScope, isAcademicAdminOnlyAction, isCustomReadOnlyAction, validAcademicYearLabel, validateAccessGrant } from "./access_policy.ts";

Deno.test("general administrator retains complete academic administration",()=>{
 const scope=deriveAcademicScope({type:"admin",name:"مدير النظام العام",isGeneralAdmin:true},null,
  [{subject:"اللغة العربية",class_sections:["1/9"]},{subject:"الرياضيات",class_sections:["2/9"]}],["1/9","2/9"]);
 assertEquals(scope.canManageAccess,true);assertEquals(scope.isSchoolRead,true);
 assertEquals(scope.canImport,true);assertEquals(scope.canApprove,true);
 assertEquals(scope.classes,["1/9","2/9"]);
 assertEquals(scope.subjects,["الرياضيات","اللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الرياضيات"),true);
});
Deno.test("ordinary teacher is limited to exact assigned class-subject pairs and read-only",()=>{
 const scope=deriveAcademicScope({type:"teacher",name:"أحمد الذيابي"},
  {can_view:true,can_import:true,can_approve:true,is_subject_leader:false},
  [{matched_teacher_name:"أحمد الذيابي",subject:"الأحياء",class_sections:["5/10"]},
   {matched_teacher_name:"أحمد الذيابي",subject:"اللغة العربية",class_sections:["6/10"]},
   {matched_teacher_name:"معلم آخر",subject:"اللغة العربية",class_sections:["1/9"]}],
  ["1/9","5/10","6/10"]);
 assertEquals(scope.classes,["5/10","6/10"]);assertEquals(scope.subjects,["الأحياء","اللغة العربية"]);
 assertEquals(scope.classSubjects,["5/10\u001fالأحياء","6/10\u001fاللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"5/10","الأحياء"),true);
 assertEquals(canReadAcademicClassSubject(scope,"5/10","اللغة العربية"),false);
 assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
 assertEquals(canImportAcademicClassSubject(scope,"5/10","الأحياء"),false);
});
Deno.test("legacy subject-leader flag never expands a teacher's live timetable scope",()=>{
 const scope=deriveAcademicScope({type:"teacher",name:"قائد مادة"},
  {can_view:true,can_import:true,can_approve:true,is_subject_leader:true,allowed_subject_names:["الأحياء"]},
  [{matched_teacher_name:"قائد مادة",subject:"اللغة العربية",class_sections:["1/9"]},
   {matched_teacher_name:"معلم آخر",subject:"الأحياء",class_sections:["5/10","6/10"]}],
  ["1/9","5/10","6/10","9/10"]);
 assertEquals(scope.classes,["1/9"]);assertEquals(scope.subjects,["اللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الأحياء"),false);
 assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
});
Deno.test("explicit school-wide permission grants read-only access to all school classes and subjects",()=>{
 const cells=[
  {matched_teacher_name:"معلم 1",subject:"الأحياء",class_sections:["1/9","2/9"]},
  {matched_teacher_name:"معلم 2",subject:"الرياضيات",class_sections:["3/10"]},
  {matched_teacher_name:"معلم 3",subject:"اللغة العربية",class_sections:["1/11"]}
 ];
 const scope=deriveAcademicScope({type:"teacher",name:"المدير"},
  {can_view:true,can_import:true,can_approve:true,academic_scope:"school_read"},
  cells,["1/9","2/9","3/10","1/11"]);
 assertEquals(scope.canView,true);assertEquals(scope.isSchoolRead,true);
 assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
 assertEquals(scope.classes,["1/11","1/9","2/9","3/10"]);
 assertEquals(scope.subjects,["الأحياء","الرياضيات","اللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"3/10","الأحياء"),true);
 assertEquals(canReadAcademicClassSubject(scope,"2/9","الرياضيات"),true);
 assertEquals(canImportAcademicClassSubject(scope,"3/10","الأحياء"),false);
});
Deno.test("custom user can receive explicit school-wide read-only access",()=>{
 const scope=deriveAcademicScope({type:"custom",name:"نائب المدير"},
  {can_view:true,academic_scope:"school_read"},
  [{subject:"الفيزياء",class_sections:["1/10"]}],["1/9","1/10"]);
 assertEquals(scope.canView,true);assertEquals(scope.isSchoolRead,true);
 assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الفيزياء"),true);
});
Deno.test("ungranted custom principals have no academic scope",()=>{
 const scope=deriveAcademicScope({type:"custom",name:"مستخدم مخصص"},{can_view:true,can_import:true},
  [{matched_teacher_name:"مستخدم مخصص",subject:"مادة",class_sections:["1/9"]}],["1/9"]);
 assertEquals(scope.canView,false);assertEquals(scope.classes,[]);assertEquals(scope.classSubjects,[]);
});
Deno.test("custom supervisor receives only explicit class-subject pairs and remains read-only",()=>{
 const scope=deriveAcademicScope({type:"custom",name:"مشرف زائر",teacherId:8},{
  can_view:true,can_import:false,can_approve:false,is_supervisor:true,
  allowed_class_names:["1/9","2/9"],allowed_subject_names:["اللغة العربية"],
  allowed_class_subjects:["1/9\u001fاللغة العربية","2/9\u001fاللغة العربية"]
 },[],["1/9","2/9","3/9"]);
 assertEquals(scope.canView,true);assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
 assertEquals(scope.classes,["1/9","2/9"]);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","اللغة العربية"),true);
 assertEquals(canReadAcademicClassSubject(scope,"3/9","اللغة العربية"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الرياضيات"),false);
});
Deno.test("custom read-only allowlist excludes raw import and draft management surfaces",()=>{
 for(const action of ["bootstrap","roster","student_timeline","period_analytics","period_comparison","report_list","report_get","student_search"])
  assertEquals(isCustomReadOnlyAction(action),true,action);
 for(const action of ["plan_list","plan_save","plan_approve","teacher_access_update","create_import_batch","list_imports","import_detail","import_review","import_analytics","grade_students","report_save"])
  assertEquals(isCustomReadOnlyAction(action),false,action);
});
Deno.test("server marks every academic write and raw import inspection as General Admin only",()=>{
 for(const action of [
  "plan_list","plan_save","plan_approve","plan_action_update","plan_evidence_add","report_save",
  "resolve_student_match","verify_teacher_assignments","create_import_batch","record_batch_error",
  "upload_source","create_sheet_import","stage_import_rows","record_import_errors","correct_result",
  "finalize_import","approve_import","import_review","import_analytics","list_imports",
  "grade_students","teacher_candidates","import_detail","grade_scale","subject_sync","subject_create",
  "teacher_access_list","teacher_access_update","access_list","access_update","create_year"
 ])assertEquals(isAcademicAdminOnlyAction(action),true,action);
 assertEquals(isAcademicAdminOnlyAction("period_analytics"),false);
 assertEquals(isAcademicAdminOnlyAction("report_get"),false);
});
Deno.test("section matching preserves the exact stored section key",()=>{
 const scope={canView:true,classes:["11/3"]};
 assertEquals(canReadAcademicClass(scope,"11/3"),true);assertEquals(canReadAcademicClass(scope," 11/3 "),true);
 assertEquals(canReadAcademicClass(scope,"3/11"),false);
});
Deno.test("grant validation blocks inconsistent privilege combinations",()=>{
 assertEquals(validateAccessGrant({can_view:true,can_import:false,can_approve:true}).error,"approval_requires_import");
 assertEquals(validateAccessGrant({can_view:false,is_subject_leader:true,allowed_subject_names:["الأحياء"]}).error,"subject_leader_requires_subject_scope");
 assertEquals(validateAccessGrant({can_view:true,can_import:true,can_approve:true,is_subject_leader:true,allowed_subject_names:[" الأحياء ","الأحياء"]}).subjects,["الأحياء"]);
});
Deno.test("academic year labels must be consecutive",()=>{
 assertEquals(validAcademicYearLabel("2026/2027"),true);assertEquals(validAcademicYearLabel("2026/2028"),false);
 assertEquals(validAcademicYearLabel("26/2027"),false);
});
