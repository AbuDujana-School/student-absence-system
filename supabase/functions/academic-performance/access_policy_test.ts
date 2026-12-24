import { assertEquals } from "jsr:@std/assert@1";
import { canImportAcademicClassSubject, canPerformAcademicAction, canReadAcademicClass, canReadAcademicClassSubject, deriveAcademicScope, isCustomReadOnlyAction, validAcademicYearLabel, validateAccessGrant } from "./access_policy.ts";

Deno.test("general administrator retains complete management capabilities",()=>{
 const scope=deriveAcademicScope({type:"admin",name:"مدير النظام العام",isGeneralAdmin:true},null,
  [{subject:"اللغة العربية",class_sections:["1/9"]},{subject:"الرياضيات",class_sections:["2/9"]}],["1/9","2/9"]);
 assertEquals(scope.canManageAccess,true);assertEquals(scope.canViewSchoolwide,true);
 assertEquals(scope.canImport,true);assertEquals(scope.canApprove,true);
 assertEquals(scope.classes,["1/9","2/9"]);
 assertEquals(scope.subjects,["الرياضيات","اللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الرياضيات"),true);
});
Deno.test("ordinary teacher sees only exact timetable class-subject pairs and is always read-only",()=>{
 const scope=deriveAcademicScope({type:"teacher",name:"أحمد الذيابي"},
  {can_view:true,can_import:true,can_approve:true,is_subject_leader:false},
  [{matched_teacher_name:"أحمد الذيابي",subject:"الأحياء",class_sections:["5/10"]},
   {matched_teacher_name:"أحمد الذيابي",subject:"اللغة العربية",class_sections:["6/10"]},
   {matched_teacher_name:"معلم آخر",subject:"اللغة العربية",class_sections:["1/9"]}],["1/9","5/10","6/10"]);
 assertEquals(scope.canView,true);assertEquals(scope.canViewSchoolwide,false);
 assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
 assertEquals(scope.classes,["5/10","6/10"]);assertEquals(scope.subjects,["الأحياء","اللغة العربية"]);
 assertEquals(scope.classSubjects,["5/10\u001fالأحياء","6/10\u001fاللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"5/10","الأحياء"),true);
 assertEquals(canReadAcademicClassSubject(scope,"5/10","اللغة العربية"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","اللغة العربية"),false);
 assertEquals(canImportAcademicClassSubject(scope,"5/10","الأحياء"),false);
});
Deno.test("legacy subject-leader scope remains limited to its approved subjects and read-only",()=>{
 const scope=deriveAcademicScope({type:"teacher",name:"قائد مادة"},
  {can_view:true,can_import:true,can_approve:true,is_subject_leader:true,allowed_subject_names:["الأحياء"]},
  [{matched_teacher_name:"أحمد",subject:"الأحياء",class_sections:["5/10","6/10"]},
   {matched_teacher_name:"سالم",subject:"الأحياء",class_sections:["7/10","8/10"]},
   {matched_teacher_name:"أحمد",subject:"الكيمياء",class_sections:["1/10"]}],["1/10","5/10","6/10","7/10","8/10","9/10"]);
 assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);assertEquals(scope.canViewSchoolwide,false);
 assertEquals(scope.classes,["1/10","5/10","6/10","7/10","8/10","9/10"]);
 assertEquals(scope.subjects,["الأحياء"]);
 assertEquals(canReadAcademicClassSubject(scope,"9/10","الأحياء"),true);
 assertEquals(canReadAcademicClassSubject(scope,"9/10","الكيمياء"),false);
});
Deno.test("teacher, principal or senior-teacher accounts can receive explicit schoolwide read-only access",()=>{
 const grant={can_view:true,can_import:false,can_approve:false,is_subject_leader:false,is_supervisor:true,
  allowed_class_names:["1/9","2/9"],allowed_subject_names:["اللغة العربية","الرياضيات"],
  allowed_class_subjects:["1/9\u001fاللغة العربية","1/9\u001fالرياضيات","2/9\u001fاللغة العربية","2/9\u001fالرياضيات"]};
 const allSchoolClasses=["1/9","2/9"];
 const allSchoolCells=[{subject:"اللغة العربية",class_sections:allSchoolClasses},{subject:"الرياضيات",class_sections:allSchoolClasses}];
 for(const type of ["teacher","admin","custom"] as const){
  const scope=deriveAcademicScope({type,name:"مفوض للاطلاع"},{...grant},allSchoolCells,allSchoolClasses);
  assertEquals(scope.canView,true);assertEquals(scope.canViewSchoolwide,true);
  assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
  assertEquals(scope.classes,["1/9","2/9"]);assertEquals(scope.subjects,["اللغة العربية","الرياضيات"]);
  assertEquals(scope.classSubjects.length,4);
  assertEquals(canReadAcademicClassSubject(scope,"2/9","الرياضيات"),true);
 }
 const partial=deriveAcademicScope({type:"teacher",name:"مفوض جزئياً"},{...grant},allSchoolCells,["1/9","2/9","3/9"]);
 assertEquals(partial.canView,true);assertEquals(partial.canViewSchoolwide,false);
 assertEquals(canReadAcademicClassSubject(partial,"3/9","الرياضيات"),false);
});
Deno.test("ungranted and invalid custom principals have no academic scope",()=>{
 const noGrant=deriveAcademicScope({type:"custom",name:"مستخدم مخصص"},{can_view:true},[],["1/9"]);
 const writable=deriveAcademicScope({type:"custom",name:"مستخدم مخصص"},{can_view:true,can_import:true,is_supervisor:true,
  allowed_class_names:["1/9"],allowed_subject_names:["اللغة العربية"],allowed_class_subjects:["1/9\u001fاللغة العربية"]},[],["1/9"]);
 assertEquals(noGrant.canView,false);assertEquals(noGrant.classes,[]);
 assertEquals(writable.canView,false);assertEquals(writable.canImport,false);assertEquals(writable.classes,[]);
});
Deno.test("all non-general-admin roles are restricted to read-only academic API actions",()=>{
 for(const action of ["bootstrap","roster","student_timeline","period_analytics","period_comparison","report_list","report_get","list_imports","grade_students","student_search"]){
  assertEquals(canPerformAcademicAction(false,action),true,action);
 }
 for(const action of ["create_import_batch","upload_source","stage_import_rows","approve_import","correct_result","resolve_student_match",
  "verify_teacher_assignments","grade_scale","plan_save","plan_approve","plan_action_update","plan_evidence_add",
  "report_save","teacher_access_update","subject_create","create_year","import_review","import_detail"]){
  assertEquals(canPerformAcademicAction(false,action),false,action);
 }
 assertEquals(canPerformAcademicAction(true,"report_save"),true);
 assertEquals(isCustomReadOnlyAction("period_analytics"),true);
 assertEquals(isCustomReadOnlyAction("plan_save"),false);
});
Deno.test("section matching preserves the exact stored section key",()=>{
 const scope={canView:true,classes:["11/3"]};
 assertEquals(canReadAcademicClass(scope,"11/3"),true);assertEquals(canReadAcademicClass(scope," 11/3 "),true);
 assertEquals(canReadAcademicClass(scope,"3/11"),false);
});
Deno.test("grant validation rejects every delegated write permission and validates wide read scopes",()=>{
 assertEquals(validateAccessGrant({can_view:true,can_import:true}).error,"delegated_access_is_read_only");
 assertEquals(validateAccessGrant({can_view:true,can_approve:true}).error,"delegated_access_is_read_only");
 assertEquals(validateAccessGrant({can_view:true,is_supervisor:true,allowed_class_names:["1/9"],allowed_subject_names:["اللغة العربية"],
  allowed_class_subjects:["2/9\u001fاللغة العربية"]}).error,"invalid_supervisor_pair");
 const valid=validateAccessGrant({can_view:true,is_supervisor:true,allowed_class_names:["1/9"],allowed_subject_names:["اللغة العربية"],
  allowed_class_subjects:["1/9\u001fاللغة العربية"]});
 assertEquals(valid.ok,true);assertEquals(valid.classes,["1/9"]);
 assertEquals(validateAccessGrant({can_view:false,is_subject_leader:true,allowed_subject_names:["الأحياء"]}).error,"subject_leader_requires_subject_scope");
});
Deno.test("academic year labels must be consecutive",()=>{
 assertEquals(validAcademicYearLabel("2026/2027"),true);assertEquals(validAcademicYearLabel("2026/2028"),false);
 assertEquals(validAcademicYearLabel("26/2027"),false);
});
