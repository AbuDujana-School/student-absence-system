import { assertEquals } from "jsr:@std/assert@1";
import {
  canImportAcademicClassSubject,canReadAcademicClass,canReadAcademicClassSubject,canIssueAcademicSubjectCertificateForPair,
  academicActionDenial,academicStageLabelForClassName,deriveAcademicOutputCapabilities,deriveAcademicScope,isCustomReadOnlyAction,isGeneralAdminOnlyAction,
  validAcademicYearLabel,validateAccessGrant, type AcademicScope
} from "./access_policy.ts";

Deno.test("general administrator retains full school scope and management capability",()=>{
 const scope=deriveAcademicScope({type:"admin",name:"مدير النظام العام",isGeneralAdmin:true},null,
  [{subject:"اللغة العربية",class_sections:["1/9"]},{subject:"الرياضيات",class_sections:["2/9"]}],
  ["1/9","2/9"]);
 assertEquals(scope.canManageAccess,true);
 assertEquals(scope.isSchoolwideReader,true);
 assertEquals(scope.classes,["1/9","2/9"]);
 assertEquals(scope.subjects,["الرياضيات","اللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الرياضيات"),true);
});

Deno.test("ordinary teacher is exact timetable read-only even when legacy write flags exist",()=>{
 const scope=deriveAcademicScope(
  {type:"teacher",name:"أحمد الذيابي"},
  {can_view:true,can_import:true,can_approve:true,is_subject_leader:false},
  [
   {matched_teacher_name:"أحمد الذيابي",subject:"الأحياء",class_sections:["5/10"]},
   {matched_teacher_name:"أحمد الذيابي",subject:"اللغة العربية",class_sections:["6/10"]},
   {matched_teacher_name:"معلم آخر",subject:"اللغة العربية",class_sections:["1/9"]}
  ],["1/9","5/10","6/10"]);
 assertEquals(scope.canView,true);
 assertEquals(scope.canImport,false);
 assertEquals(scope.canApprove,false);
 assertEquals(scope.isSchoolwideReader,false);
 assertEquals(scope.classes,["5/10","6/10"]);
 assertEquals(scope.subjects,["الأحياء","اللغة العربية"]);
 assertEquals(scope.classSubjects,["5/10\u001fالأحياء","6/10\u001fاللغة العربية"]);
 assertEquals(canReadAcademicClassSubject(scope,"5/10","الأحياء"),true);
 assertEquals(canReadAcademicClassSubject(scope,"5/10","اللغة العربية"),false);
 assertEquals(canImportAcademicClassSubject(scope,"5/10","الأحياء"),false);
});

Deno.test("explicit school-wide read sees all timetable pairs without manufacturing a cross-product",()=>{
 const cells=[
  {matched_teacher_name:"معلم أ",subject:"اللغة العربية",class_sections:["9/1","9/2"]},
  {matched_teacher_name:"معلم ب",subject:"الرياضيات",class_sections:["9/1"]},
  {matched_teacher_name:"معلم ج",subject:"الأحياء",class_sections:["10/1"]}
 ];
 const scope=deriveAcademicScope(
  {type:"custom",name:"نائب المدير",teacherId:99},
  {can_view:true,can_import:true,can_approve:true,is_schoolwide_reader:true},
  cells,["9/1","9/2","10/1","11/1"]);
 assertEquals(scope.canView,true);
 assertEquals(scope.canImport,false);
 assertEquals(scope.canApprove,false);
 assertEquals(scope.canManageAccess,false);
 assertEquals(scope.isSchoolwideReader,true);
 assertEquals(scope.classes,["10/1","11/1","9/1","9/2"]);
 assertEquals(scope.subjects,["الأحياء","الرياضيات","اللغة العربية"]);
 assertEquals(scope.classSubjects,[
  "10/1\u001fالأحياء","9/1\u001fالرياضيات",
  "9/1\u001fاللغة العربية","9/2\u001fاللغة العربية"
 ]);
 assertEquals(canReadAcademicClass(scope,"11/1"),true);
 assertEquals(canReadAcademicClassSubject(scope,"9/2","اللغة العربية"),true);
 assertEquals(canReadAcademicClassSubject(scope,"9/2","الرياضيات"),false);
 assertEquals(canImportAcademicClassSubject(scope,"9/1","الرياضيات"),false);
});


Deno.test("a principal or deputy with a teacher-role account can receive explicit school-wide read-only scope",()=>{
 const cells=[
  {matched_teacher_name:"معلم أ",subject:"اللغة العربية",class_sections:["1/9","2/9"]},
  {matched_teacher_name:"معلم ب",subject:"الرياضيات",class_sections:["1/10"]},
  {matched_teacher_name:null,subject:"العلوم البيئية",class_sections:["1/11"]}
 ];
 const scope=deriveAcademicScope(
  {type:"teacher",name:"مدير المدرسة"},
  {can_view:true,can_import:true,can_approve:true,is_schoolwide_reader:true},
  cells,["1/9","2/9","1/10","1/11","1/12"]
 );
 assertEquals(scope.canView,true);
 assertEquals(scope.isSchoolwideReader,true);
 assertEquals(scope.isSubjectWideReader,false);
 assertEquals(scope.canImport,false);
 assertEquals(scope.canApprove,false);
 assertEquals(scope.canManageAccess,false);
 assertEquals(scope.classes,["1/10","1/11","1/12","1/9","2/9"]);
 assertEquals(scope.classSubjects,[
  "1/10\u001fالرياضيات","1/11\u001fالعلوم البيئية",
  "1/9\u001fاللغة العربية","2/9\u001fاللغة العربية"
 ]);
 assertEquals(canReadAcademicClassSubject(scope,"1/12","اللغة العربية"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الرياضيات"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","اللغة العربية"),true);
 assertEquals(canImportAcademicClassSubject(scope,"1/9","اللغة العربية"),false);
});

Deno.test("first-teacher subject-wide scope expands only the subjects currently taught across grades 9-12",()=>{
 const cells=[
  {matched_teacher_name:"معلم أول",subject:"اللغة العربية",class_sections:["1/9"]},
  {matched_teacher_name:"معلم آخر",subject:"اللغة العربية",class_sections:["2/9","1/10","1/11","1/12"]},
  {matched_teacher_name:"معلم أول",subject:"الرياضيات",class_sections:["2/9"]},
  {matched_teacher_name:"معلم آخر",subject:"الرياضيات",class_sections:["2/10"]},
  {matched_teacher_name:"معلم علوم",subject:"الكيمياء",class_sections:["1/12"]}
 ];
 const scope=deriveAcademicScope(
  {type:"teacher",name:"معلم أول"},
  {can_view:true,is_subject_wide_reader:true,allowed_subject_names:["اللغة العربية"]},
  cells,["1/9","2/9","1/10","2/10","1/11","1/12"]
 );
 assertEquals(scope.canView,true);
 assertEquals(scope.isSchoolwideReader,false);
 assertEquals(scope.isSubjectWideReader,true);
 assertEquals(scope.canImport,false);
 assertEquals(scope.canApprove,false);
 assertEquals(scope.classSubjects,[
  "1/10\u001fاللغة العربية","1/11\u001fاللغة العربية",
  "1/12\u001fاللغة العربية","1/9\u001fاللغة العربية","2/9\u001fاللغة العربية"
 ]);
 assertEquals(canReadAcademicClassSubject(scope,"1/12","اللغة العربية"),true);
 assertEquals(canReadAcademicClassSubject(scope,"2/10","اللغة العربية"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/12","الكيمياء"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/10","الرياضيات"),false);
});

Deno.test("manual academic additions accept only exact timetable class-subject pairs",()=>{
 const cells=[
  {matched_teacher_name:"معلم عادي",subject:"اللغة الإنجليزية",class_sections:["1/9"]},
  {matched_teacher_name:"معلم آخر",subject:"اللغة الإنجليزية",class_sections:["1/10","1/12"]},
  {matched_teacher_name:"معلم آخر",subject:"الرياضيات",class_sections:["1/10"]}
 ];
 const scope=deriveAcademicScope(
  {type:"teacher",name:"معلم عادي"},
  {can_view:true,allowed_class_subjects:[
   "1/10\u001fاللغة الإنجليزية","1/12\u001fاللغة الإنجليزية",
   "1/10\u001fمادة غير موجودة","2/9\u001fاللغة الإنجليزية"
  ]},
  cells,["1/9","1/10","1/12"]
 );
 assertEquals(scope.classSubjects,[
  "1/10\u001fاللغة الإنجليزية","1/12\u001fاللغة الإنجليزية","1/9\u001fاللغة الإنجليزية"
 ]);
 assertEquals(canReadAcademicClassSubject(scope,"1/10","اللغة الإنجليزية"),true);
 assertEquals(canReadAcademicClassSubject(scope,"1/10","الرياضيات"),false);
 assertEquals(canReadAcademicClassSubject(scope,"2/9","اللغة الإنجليزية"),false);
 assertEquals(scope.canImport,false);
 assertEquals(scope.canApprove,false);
});

Deno.test("legacy subject-leader flags cannot widen reading beyond the principal's own timetable assignments",()=>{
 const scope=deriveAcademicScope(
  {type:"teacher",name:"أحمد"},
  {can_view:true,can_import:true,can_approve:true,is_subject_leader:true,allowed_subject_names:["الأحياء"]},
  [
   {matched_teacher_name:"أحمد",subject:"الأحياء",class_sections:["5/10","6/10"]},
   {matched_teacher_name:"سالم",subject:"الأحياء",class_sections:["7/10","8/10"]},
   {matched_teacher_name:"أحمد",subject:"الكيمياء",class_sections:["1/10"]}
  ],["1/10","5/10","6/10","7/10","8/10","9/10"]);
 assertEquals(scope.classes,["1/10","5/10","6/10"]);
 assertEquals(scope.subjects,["الأحياء","الكيمياء"]);
 assertEquals(scope.classSubjects,[
  "1/10\u001fالكيمياء","5/10\u001fالأحياء","6/10\u001fالأحياء"
 ]);
 assertEquals(scope.canImport,false);
 assertEquals(scope.canApprove,false);
 assertEquals(canReadAcademicClassSubject(scope,"7/10","الأحياء"),false);
});

Deno.test("ungranted custom principals remain denied",()=>{
 const scope=deriveAcademicScope({type:"custom",name:"مستخدم مخصص"},{can_view:true,can_import:true},
  [{matched_teacher_name:"مستخدم مخصص",subject:"مادة",class_sections:["1/9"]}],["1/9"]);
 assertEquals(scope.canView,false);
 assertEquals(scope.classes,[]);
 assertEquals(scope.classSubjects,[]);
});

Deno.test("explicit school-read delegation grants all active class-subject pairs without write capabilities",()=>{
 const scope=deriveAcademicScope(
  {type:"custom",name:"نائب المدير",teacherId:8},
  {can_view:true,can_import:false,can_approve:false,is_schoolwide_reader:true},
  [
   {matched_teacher_name:"معلم أول",subject:"اللغة العربية",class_sections:["1/9","2/9"]},
   {matched_teacher_name:"معلم رياضيات",subject:"الرياضيات",class_sections:["1/10"]}
  ],
  ["1/9","2/9","1/10","1/11","1/12"]
 );
 assertEquals(scope.canView,true);
 assertEquals(scope.isSchoolwideReader,true);
 assertEquals(scope.canImport,false);
 assertEquals(scope.canApprove,false);
 assertEquals(scope.canManageAccess,false);
 assertEquals(scope.classes,["1/10","1/11","1/12","1/9","2/9"]);
 assertEquals(scope.classSubjects,[
  "1/10\u001fالرياضيات","1/9\u001fاللغة العربية","2/9\u001fاللغة العربية"
 ]);
 // School-wide reading sees every real timetable pair, never a class/subject cross-product.
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الرياضيات"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/10","اللغة العربية"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/10","الرياضيات"),true);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الرياضيات"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/11","الرياضيات"),false);
 assertEquals(canImportAcademicClassSubject(scope,"1/9","الرياضيات"),false);
});

Deno.test("custom supervisor remains read-only and restricted to explicitly stored pairs",()=>{
 const scope=deriveAcademicScope({type:"custom",name:"مشرف زائر",teacherId:8},{
  can_view:true,can_import:false,can_approve:false,is_supervisor:true,
  allowed_class_names:["1/9","2/9"],allowed_subject_names:["اللغة العربية"],
  allowed_class_subjects:["1/9\u001fاللغة العربية","2/9\u001fاللغة العربية"]
 },[],["1/9","2/9","3/9"]);
 assertEquals(scope.canView,true);
 assertEquals(scope.canImport,false);
 assertEquals(scope.canApprove,false);
 assertEquals(scope.classes,["1/9","2/9"]);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","اللغة العربية"),true);
 assertEquals(canReadAcademicClassSubject(scope,"3/9","اللغة العربية"),false);
 assertEquals(canReadAcademicClassSubject(scope,"1/9","الرياضيات"),false);
 assertEquals(canImportAcademicClassSubject(scope,"1/9","اللغة العربية"),false);
});

Deno.test("custom read-only allowlist includes viewing plans but excludes uploads and review drafts",()=>{
 assertEquals(isCustomReadOnlyAction("bootstrap"),true);
 assertEquals(isCustomReadOnlyAction("period_analytics"),true);
 assertEquals(isCustomReadOnlyAction("report_get"),true);
 assertEquals(isCustomReadOnlyAction("plan_list"),true);
 assertEquals(isCustomReadOnlyAction("grade_toppers"),true);
 for(const action of ["plan_save","plan_approve","plan_action_update","plan_evidence_add",
  "teacher_access_update","create_import_batch","upload_source","import_detail","import_review","import_analytics","list_imports"])
  assertEquals(isCustomReadOnlyAction(action),false);
});

Deno.test("all non-general-admin write and raw-review API actions are explicitly admin-only",()=>{
 for(const action of ["scope_options","subject_sync","subject_create","teacher_access_update","create_year",
  "plan_save","plan_approve","plan_action_update","plan_evidence_add","report_save",
  "resolve_student_match","verify_teacher_assignments","create_import_batch","record_batch_error",
  "upload_source","create_sheet_import","stage_import_rows","record_import_errors","correct_result",
  "finalize_import","approve_import","teacher_candidates","import_detail","import_review",
  "import_analytics","list_imports","grade_students","grade_scale","grade_scale_coverage"])
  assertEquals(isGeneralAdminOnlyAction(action),true,action);
 for(const action of ["bootstrap","roster","student_timeline","period_analytics","period_comparison",
  "grade_toppers","report_list","report_get","student_search","plan_list"])
  assertEquals(isGeneralAdminOnlyAction(action),false,action);
});

Deno.test("access grant validation rejects teacher import and approval capabilities",()=>{
 assertEquals(validateAccessGrant({can_view:true,can_import:true}).error,"non_admin_write_privileges_forbidden");
 assertEquals(validateAccessGrant({can_view:true,can_import:false,can_approve:true}).error,"non_admin_write_privileges_forbidden");
});


Deno.test("print and certificate grants are independent from academic viewing scope",()=>{
 const teacher={type:"teacher" as const,name:"معلم",isGeneralAdmin:false};
 const teacherScope=deriveAcademicScope(teacher,{can_view:true},
  [{matched_teacher_name:"معلم",subject:"الدراسات الاجتماعية",class_sections:["4/10"]}],["4/10"]);
 const caps=deriveAcademicOutputCapabilities(teacher,teacherScope,{
  academicPerformanceReportsPrint:true,
  academicPerformanceGradeToppers:false,academicPerformanceGradeToppersPrint:false,
  academicPerformanceSubjectCertificates:true
 });
 assertEquals(caps.canPrintReports,true);
 assertEquals(caps.canViewGradeToppers,false);
 assertEquals(caps.canPrintGradeToppers,false);
 assertEquals(caps.canIssueSubjectCertificates,true);
 assertEquals(canIssueAcademicSubjectCertificateForPair(teacher,teacherScope,{
  academicPerformanceSubjectCertificates:true
 },"4/10","الدراسات الاجتماعية"),true);
 assertEquals(canIssueAcademicSubjectCertificateForPair(teacher,teacherScope,{
  academicPerformanceSubjectCertificates:true
 },"4/10","الرياضيات"),false);
});
Deno.test("schoolwide readers can view toppers with the dedicated grant but need separate print permission",()=>{
 const principal={type:"teacher" as const,name:"مدير",isGeneralAdmin:false};
 const scope=deriveAcademicScope(principal,{can_view:true,is_schoolwide_reader:true},
  [{subject:"اللغة العربية",class_sections:["4/10"]}],["4/10"]);
 const caps=deriveAcademicOutputCapabilities(principal,scope,{academicPerformanceGradeToppers:true});
 assertEquals(caps.canViewGradeToppers,true);
 assertEquals(caps.canPrintGradeToppers,false);
 assertEquals(caps.canPrintReports,false);
 assertEquals(caps.canIssueSubjectCertificates,false);
 const printGranted=deriveAcademicOutputCapabilities(principal,scope,{academicPerformanceGradeToppers:true,academicPerformanceGradeToppersPrint:true});
 assertEquals(printGranted.canViewGradeToppers,true);
 assertEquals(printGranted.canPrintGradeToppers,true);
});


Deno.test("schoolwide academic read does not silently grant topper-list access",()=>{
 const custom={type:"custom" as const,name:"مسؤول",isGeneralAdmin:false};
 const scope=deriveAcademicScope(custom,{can_view:true,is_schoolwide_reader:true},[],["1/9"]);
 const caps=deriveAcademicOutputCapabilities(custom,scope,{});
 assertEquals(caps.canViewGradeToppers,false);
 assertEquals(caps.canPrintGradeToppers,false);
 const granted=deriveAcademicOutputCapabilities(custom,scope,{academicPerformanceGradeToppers:true});
 assertEquals(granted.canViewGradeToppers,true);
 assertEquals(granted.canPrintGradeToppers,false);
});

Deno.test("subject-scoped teachers cannot access schoolwide toppers even with explicit output flags",()=>{
 const principal={type:"teacher" as const,name:"معلم",isGeneralAdmin:false};
 const scope=deriveAcademicScope(principal,{can_view:true},[
  {matched_teacher_name:"معلم",subject:"اللغة العربية",class_sections:["1/9"]}
 ],["1/9","2/9"]);
 const viewOnly=deriveAcademicOutputCapabilities(principal,scope,{academicPerformanceGradeToppers:true});
 assertEquals(viewOnly.canViewGradeToppers,false);
 assertEquals(viewOnly.canPrintGradeToppers,false);
 const both=deriveAcademicOutputCapabilities(principal,scope,{
  academicPerformanceGradeToppers:true,academicPerformanceGradeToppersPrint:true
 });
 assertEquals(both.canViewGradeToppers,false);
 assertEquals(both.canPrintGradeToppers,false);
});
Deno.test("schoolwide reader view and print topper permissions remain separate",()=>{
 const principal={type:"custom" as const,name:"مسؤول",isGeneralAdmin:false};
 const scope=deriveAcademicScope(principal,{can_view:true,is_schoolwide_reader:true},[],["1/9","2/9"]);
 const viewOnly=deriveAcademicOutputCapabilities(principal,scope,{academicPerformanceGradeToppers:true});
 assertEquals(viewOnly.canViewGradeToppers,true);
 assertEquals(viewOnly.canPrintGradeToppers,false);
 const printOnly=deriveAcademicOutputCapabilities(principal,scope,{academicPerformanceGradeToppersPrint:true});
 assertEquals(printOnly.canViewGradeToppers,false);
 assertEquals(printOnly.canPrintGradeToppers,false);
 const both=deriveAcademicOutputCapabilities(principal,scope,{
  academicPerformanceGradeToppers:true,academicPerformanceGradeToppersPrint:true
 });
 assertEquals(both.canViewGradeToppers,true);
 assertEquals(both.canPrintGradeToppers,true);
});

Deno.test("first-teacher analytics scope does not expand subject certificate scope beyond personal timetable assignments",()=>{
 const teacher={type:"teacher" as const,name:"معلم أول",isGeneralAdmin:false};
 const scope:AcademicScope={
  canView:true,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:false,isSubjectWideReader:true,
  classes:["1/9","2/9","1/10"],subjects:["اللغة العربية"],
  classSubjects:["1/9\u001fاللغة العربية","2/9\u001fاللغة العربية","1/10\u001fاللغة العربية"]
 };
 const permission={academicPerformanceSubjectCertificates:true};
 const personalPairs=["1/9\u001fاللغة العربية"];
 assertEquals(canIssueAcademicSubjectCertificateForPair(teacher,scope,permission,"1/9","اللغة العربية",personalPairs),true);
 assertEquals(canIssueAcademicSubjectCertificateForPair(teacher,scope,permission,"2/9","اللغة العربية",personalPairs),false);
 assertEquals(canIssueAcademicSubjectCertificateForPair(teacher,scope,permission,"1/10","اللغة العربية",personalPairs),false);
});
Deno.test("department first-teacher certificates require a teacher identity and in-scope marks",()=>{
 const teacher={type:"teacher" as const,name:"معلم",isGeneralAdmin:false};
 const scope=deriveAcademicScope(teacher,{can_view:true},
  [{matched_teacher_name:"معلم",subject:"اللغة العربية",class_sections:["1/9"]}],["1/9"]);
 assertEquals(deriveAcademicOutputCapabilities(teacher,scope,{
  academicPerformanceSubjectCertificates:true
 }).canIssueSubjectCertificates,true);
 const visitor={type:"custom" as const,name:"مشرف",isGeneralAdmin:false};
 const visitorScope=deriveAcademicScope(visitor,{can_view:true,is_schoolwide_reader:true},[],["1/9"]);
 assertEquals(deriveAcademicOutputCapabilities(visitor,visitorScope,{
  academicPerformanceSubjectCertificates:true
 }).canIssueSubjectCertificates,false);
});

Deno.test("custom read-only users cannot issue subject certificates even with a forged local flag",()=>{
 const principal={type:"custom" as const,name:"مشرف",isGeneralAdmin:false};
 const scope=deriveAcademicScope(principal,{can_view:true,is_schoolwide_reader:true},[],["4/10"]);
 const caps=deriveAcademicOutputCapabilities(principal,scope,{academicPerformanceSubjectCertificates:true});
 assertEquals(caps.canIssueSubjectCertificates,false);
 assertEquals(canIssueAcademicSubjectCertificateForPair(principal,scope,{
  academicPerformanceSubjectCertificates:true
 },"4/10","الدراسات الاجتماعية"),false);
});


Deno.test("an additional administrator who remains a teacher may issue certificates only within assigned subject pairs",()=>{
 const principal={type:"admin" as const,name:"معلم إداري",isGeneralAdmin:false};
 const scope=deriveAcademicScope(principal,{can_view:true},
  [{matched_teacher_name:"معلم إداري",subject:"الدراسات الاجتماعية",class_sections:["4/10"]}],["4/10","4/11"]);
 const permissions={additionalAdmin:true,academicPerformanceSubjectCertificates:true};
 assertEquals(deriveAcademicOutputCapabilities(principal,scope,permissions).canIssueSubjectCertificates,true);
 assertEquals(canIssueAcademicSubjectCertificateForPair(principal,scope,permissions,"4/10","الدراسات الاجتماعية"),true);
 assertEquals(canIssueAcademicSubjectCertificateForPair(principal,scope,permissions,"4/11","الدراسات الاجتماعية"),false);
});

Deno.test("delegated administration cannot issue subject certificates outside the teacher role",()=>{
 const principal={type:"admin" as const,name:"إداري مفوض",isGeneralAdmin:false};
 const scope=deriveAcademicScope(principal,{can_view:true,is_schoolwide_reader:true},
  [{subject:"الدراسات الاجتماعية",class_sections:["4/10"]}],["4/10"]);
 assertEquals(deriveAcademicOutputCapabilities(principal,scope,{
  academicPerformanceSubjectCertificates:true
 }).canIssueSubjectCertificates,false);
});

Deno.test("additional-admin output permissions honor only explicit per-account overrides",()=>{
 const principal={type:"admin" as const,name:"إداري مفوض",isGeneralAdmin:false};
 const scope=deriveAcademicScope(principal,{can_view:true,is_schoolwide_reader:true},
  [{subject:"اللغة العربية",class_sections:["4/10"]}],["4/10"]);
 const caps=deriveAcademicOutputCapabilities(principal,scope,{
  academicPerformanceReportsPrint:false,academicPerformanceGradeToppers:false,
  additionalAdminOverrides:{academicPerformanceReportsPrint:true,academicPerformanceGradeToppers:false}
 });
 assertEquals(caps.canPrintReports,true);
 assertEquals(caps.canPrintGradeToppers,false);
});

Deno.test("section matching preserves the exact stored section key",()=>{
 const scope={canView:true,classes:["11/3"]};
 assertEquals(canReadAcademicClass(scope,"11/3"),true);
 assertEquals(canReadAcademicClass(scope," 11/3 "),true);
 assertEquals(canReadAcademicClass(scope,"3/11"),false);
});

Deno.test("academic year labels must be consecutive",()=>{
 assertEquals(validAcademicYearLabel("2026/2027"),true);
 assertEquals(validAcademicYearLabel("2026/2028"),false);
 assertEquals(validAcademicYearLabel("26/2027"),false);
});

Deno.test("direct plan creation API is denied to every non-general-admin principal",()=>{
 const teacher={type:"teacher" as const,name:"معلم",isGeneralAdmin:false};
 const firstTeacher={type:"teacher" as const,name:"معلم أول",isGeneralAdmin:false};
 const schoolReader={type:"custom" as const,name:"نائب المدير",isGeneralAdmin:false};
 const delegatedAdmin={type:"admin" as const,name:"إداري مفوض",isGeneralAdmin:false};
 const generalAdmin={type:"admin" as const,name:"مدير النظام العام",isGeneralAdmin:true};
 for(const principal of [teacher,firstTeacher,schoolReader,delegatedAdmin]){
  assertEquals(academicActionDenial(principal,"plan_save"),"general_admin_only");
  assertEquals(academicActionDenial(principal,"component_plan_measure"),"general_admin_only");
  assertEquals(academicActionDenial(principal,"component_plan_measurements"),"general_admin_only");
  assertEquals(academicActionDenial(principal,"plan_approve"),"general_admin_only");
  assertEquals(academicActionDenial(principal,"plan_action_update"),"general_admin_only");
  assertEquals(academicActionDenial(principal,"plan_evidence_add"),"general_admin_only");
  assertEquals(academicActionDenial(principal,"grade_scale_coverage"),"general_admin_only");
 }
 assertEquals(academicActionDenial(generalAdmin,"plan_save"),null);
 assertEquals(academicActionDenial(schoolReader,"plan_list"),null);
 assertEquals(academicActionDenial(schoolReader,"report_get"),null);
 assertEquals(academicActionDenial(schoolReader,"approve_import"),"general_admin_only");
});

Deno.test("academic stage label recognizes both section key orders",()=>{
 assertEquals(academicStageLabelForClassName("1/9"),"الصف التاسع");
 assertEquals(academicStageLabelForClassName("9/1"),"الصف التاسع");
 assertEquals(academicStageLabelForClassName("1/10"),"الصف العاشر");
 assertEquals(academicStageLabelForClassName("10/1"),"الصف العاشر");
 assertEquals(academicStageLabelForClassName("2/11"),"الصف الحادي عشر");
 assertEquals(academicStageLabelForClassName("12/4"),"الصف الثاني عشر");
 assertEquals(academicStageLabelForClassName("1/7"),"الصف السابع");
 assertEquals(academicStageLabelForClassName("8/1"),"الصف الثامن");
 assertEquals(academicStageLabelForClassName("8/10"),"الصف العاشر");
 assertEquals(academicStageLabelForClassName("10/8"),"الصف العاشر");
});

Deno.test("manual component entry and context are General-Admin-only operations",()=>{
 const teacher={type:"teacher" as const,name:"معلم",isGeneralAdmin:false};
 const custom={type:"custom" as const,name:"مشرف",isGeneralAdmin:false};
 const delegated={type:"admin" as const,name:"إداري مفوض",isGeneralAdmin:false};
 const general={type:"admin" as const,name:"مدير النظام العام",isGeneralAdmin:true};
 for(const action of ["component_manual_context","component_manual_save"]){
  for(const principal of [teacher,custom,delegated])assertEquals(academicActionDenial(principal,action),"general_admin_only");
  assertEquals(academicActionDenial(general,action),null);
 }
});

import { strictComponentScore } from "./score_validation.ts";
Deno.test("component score write boundary distinguishes missing values from explicit zero",()=>{
 for(const value of [null,undefined,""," ",false,true,"0","40",{},[],NaN,Infinity,-1,40.1]){
  assertEquals(strictComponentScore(value,40),null);
 }
 assertEquals(strictComponentScore(0,40),0);
 assertEquals(strictComponentScore(40,40),40);
 assertEquals(strictComponentScore(60,60),60);
 assertEquals(strictComponentScore(42.5,60),42.5);
 assertEquals(strictComponentScore(60.1,60),null);
});
