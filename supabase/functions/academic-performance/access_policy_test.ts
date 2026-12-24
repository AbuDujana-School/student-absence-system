import { assertEquals } from "jsr:@std/assert@1";
import { canImportAcademicClassSubject, canReadAcademicClass, canReadAcademicClassSubject, deriveAcademicScope, isAcademicViewerAction, isCustomReadOnlyAction, validAcademicYearLabel, validateAccessGrant } from "./access_policy.ts";

Deno.test("general administrator gets school-wide visibility and import scope",()=>{
 const scope=deriveAcademicScope({type:"admin",name:"مدير النظام العام",isGeneralAdmin:true},null,
  [{subject:"اللغة العربية",class_sections:["1/9"]},{subject:"الرياضيات",class_sections:["2/9"]}],["1/9","2/9"]);
 assertEquals(scope.canManageAccess,true);assertEquals(scope.classes,["1/9","2/9"]);
 assertEquals(scope.subjects,["الرياضيات","اللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الرياضيات"),true);
});
Deno.test("teacher scope is an exact class-subject pair, not a cross-product of arrays",()=>{
 const scope=deriveAcademicScope({type:"teacher",name:"أحمد الذيابي"},{can_view:true,can_import:true,can_approve:false,is_subject_leader:false},
  [{matched_teacher_name:"أحمد الذيابي",subject:"الأحياء",class_sections:["5/10"]},
   {matched_teacher_name:"أحمد الذيابي",subject:"اللغة العربية",class_sections:["6/10"]},
   {matched_teacher_name:"معلم آخر",subject:"اللغة العربية",class_sections:["1/9"]}],["1/9","5/10","6/10"]);
 assertEquals(scope.classes,["5/10","6/10"]);assertEquals(scope.subjects,["الأحياء","اللغة العربية"]);
 assertEquals(scope.classSubjects,["5/10\u001fالأحياء","6/10\u001fاللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"5/10","الأحياء"),true);
 assertEquals(canReadAcademicClassSubject(scope,"5/10","اللغة العربية"),false);
 assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
 assertEquals(canImportAcademicClassSubject(scope,"5/10","الأحياء"),false);
 assertEquals(canImportAcademicClassSubject(scope,"5/10","اللغة العربية"),false);
});
Deno.test("subject leader sees all class sections for granted subjects only",()=>{
 const scope=deriveAcademicScope({type:"teacher",name:"قائد مادة"},{can_view:true,can_import:true,can_approve:true,is_subject_leader:true,allowed_subject_names:["الأحياء"]},
  [{matched_teacher_name:"أحمد",subject:"الأحياء",class_sections:["5/10","6/10"]},
   {matched_teacher_name:"سالم",subject:"الأحياء",class_sections:["7/10","8/10"]},
   {matched_teacher_name:"أحمد",subject:"الكيمياء",class_sections:["1/10"]}],["1/10","5/10","6/10","7/10","8/10","9/10"]);
 assertEquals(scope.classes,["1/10","5/10","6/10","7/10","8/10","9/10"]);
 assertEquals(scope.subjects,["الأحياء"]);
 assertEquals(scope.classSubjects,["1/10\u001fالأحياء","5/10\u001fالأحياء","6/10\u001fالأحياء","7/10\u001fالأحياء","8/10\u001fالأحياء","9/10\u001fالأحياء"]);
 assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
 assertEquals(canImportAcademicClassSubject(scope,"9/10","الأحياء"),false);
 assertEquals(canReadAcademicClassSubject(scope,"9/10","الأحياء"),true);
 assertEquals(canReadAcademicClassSubject(scope,"9/10","الكيمياء"),false);
});
Deno.test("ungranted and custom principals have no academic scope",()=>{
 const scope=deriveAcademicScope({type:"custom",name:"مستخدم مخصص"},{can_view:true,can_import:true},
  [{matched_teacher_name:"مستخدم مخصص",subject:"مادة",class_sections:["1/9"]}],["1/9"]);
 assertEquals(scope.canView,false);assertEquals(scope.classes,[]);assertEquals(scope.classSubjects,[]);
});
Deno.test("custom supervisor action allowlist excludes plans and every write operation",()=>{
 assertEquals(isCustomReadOnlyAction("bootstrap"),true);
 assertEquals(isCustomReadOnlyAction("period_analytics"),true);
 assertEquals(isCustomReadOnlyAction("report_get"),true);
 assertEquals(isCustomReadOnlyAction("plan_list"),false);
 assertEquals(isCustomReadOnlyAction("plan_save"),false);
 assertEquals(isCustomReadOnlyAction("plan_approve"),false);
 assertEquals(isCustomReadOnlyAction("teacher_access_update"),false);
 assertEquals(isCustomReadOnlyAction("create_import_batch"),false);
});
Deno.test("delegated school-wide read sees all actual timetable pairs but has no write capability",()=>{
 const scope=deriveAcademicScope({type:"teacher",name:"مدير المدرسة"},
  {can_view:true,can_import:true,can_approve:true},
  [{subject:"اللغة العربية",class_sections:["1/9","2/9"]},
   {subject:"الرياضيات",class_sections:["1/10"]}],
  ["1/9","2/9","1/10"],true);
 assertEquals(scope.canView,true);assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
 assertEquals(scope.canManageAccess,false);assertEquals(scope.isSchoolWideRead,true);
 assertEquals(scope.classes,["1/10","1/9","2/9"]);
 assertEquals(scope.subjects,["الرياضيات","اللغة العربية"]);
 assertEquals(scope.classSubjects,["1/10\u001fالرياضيات","1/9\u001fاللغة العربية","2/9\u001fاللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"1/10","الرياضيات"),true);
 assertEquals(canReadAcademicClassSubject(scope,"2/9","الرياضيات"),false);
 assertEquals(canImportAcademicClassSubject(scope,"1/9","اللغة العربية"),false);
});
Deno.test("viewer action allowlist excludes every mutation and import-review operation",()=>{
 for(const action of ["bootstrap","roster","student_timeline","period_analytics","period_comparison","report_list","report_get","student_search"])
  assertEquals(isAcademicViewerAction(action),true,action);
 for(const action of ["plan_list","plan_save","plan_approve","plan_action_update","plan_evidence_add","report_save",
  "create_import_batch","upload_source","stage_import_rows","resolve_student_match","correct_result",
  "approve_import","list_imports","import_detail","import_review","import_analytics","grade_students","grade_scale",
  "teacher_access_update","subject_create","subject_sync"])
  assertEquals(isAcademicViewerAction(action),false,action);
});
Deno.test("custom supervisor receives only explicit class-subject pairs and remains read-only",()=>
 const scope=deriveAcademicScope({type:"custom",name:"مشرف زائر",teacherId:8},{
  can_view:true,can_import:false,can_approve:false,is_supervisor:true,
  allowed_class_names:["1/9","2/9"],allowed_subject_names:["اللغة العربية"],
  allowed_class_subjects:["1/9\u001fاللغة العربية","2/9\u001fاللغة العربية"]
 },[],["1/9","2/9","3/9"]);
 assertEquals(scope.canView,true);assertEquals(scope.canImport,false);assertEquals(scope.canApprove,false);
 assertEquals(scope.classes,["1/9","2/9"]);
 assertEquals(scope.classSubjects,["1/9\u001fاللغة العربية","2/9\u001fاللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","اللغة العربية"),true);
 assertEquals(canReadAcademicClassSubject(scope,"3/9","اللغة العربية"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الرياضيات"),false);
 assertEquals(canImportAcademicClassSubject(scope,"1/9","اللغة العربية"),false);
});
Deno.test("custom principals without a supervisor grant or with write privileges remain denied",()=>{
 const principal={type:"custom" as const,name:"مشرف زائر"};
 const noGrant=deriveAcademicScope(principal,{can_view:true},[],["1/9"]);
 const writable=deriveAcademicScope(principal,{can_view:true,can_import:true,is_supervisor:true,
  allowed_class_names:["1/9"],allowed_subject_names:["اللغة العربية"],
  allowed_class_subjects:["1/9\u001fاللغة العربية"]},[],["1/9"]);
 assertEquals(noGrant.canView,false);assertEquals(writable.canView,false);
 assertEquals(writable.canImport,false);assertEquals(writable.classes,[]);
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
