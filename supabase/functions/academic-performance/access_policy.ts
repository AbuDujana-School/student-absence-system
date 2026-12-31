export type AcademicPrincipal = {
  type: "admin" | "teacher" | "custom";
  name: string;
  teacherId?: number | null;
  isGeneralAdmin?: boolean;
};
export type AcademicAccessGrant = {
  can_view?: boolean;
  can_import?: boolean;
  can_approve?: boolean;
  is_subject_leader?: boolean;
  is_supervisor?: boolean;
  is_schoolwide_reader?: boolean;
  is_subject_wide_reader?: boolean;
  allowed_subject_names?: unknown;
  allowed_class_names?: unknown;
  allowed_class_subjects?: unknown;
};
export type TimetableTeachingCell = {
  matched_teacher_name?: string | null;
  subject?: string | null;
  class_sections?: unknown;
};
export type AcademicScope = {
  canView: boolean;
  canImport: boolean;
  canApprove: boolean;
  canManageAccess: boolean;
  isSchoolwideReader: boolean;
  isSubjectWideReader: boolean;
  classes: string[];
  subjects: string[];
  classSubjects: string[];
};
function cleanName(value: unknown): string {
  return String(value ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
}
function uniqueSorted(values: Iterable<string>): string[] {
  return Array.from(new Set(Array.from(values).map(cleanName).filter(Boolean))).sort((a,b)=>a.localeCompare(b,"ar"));
}
function assignmentKey(className: unknown, subjectName: unknown): string {
  const cls=cleanName(className),subject=cleanName(subjectName);
  return cls&&subject?cls+"\u001f"+subject:"";
}
export function deriveAcademicScope(
  principal: AcademicPrincipal,
  grant: AcademicAccessGrant | null,
  cells: TimetableTeachingCell[],
  schoolClasses: string[],
): AcademicScope {
  const timetablePairs=(source:TimetableTeachingCell[])=>{
    const pairs:string[]=[];
    for(const cell of source){
      const subject=cleanName(cell.subject);
      if(subject&&Array.isArray(cell.class_sections))for(const value of cell.class_sections){
        const cls=cleanName(value),parts=cls.split("/").map(part=>part.trim());
        const grade=["9","10","11","12"].includes(parts[0])?parts[0]:["9","10","11","12"].includes(parts[1])?parts[1]:cls;
        if(!["9","10","11","12"].includes(grade))continue;
        const key=assignmentKey(cls,subject);if(key)pairs.push(key);
      }
    }
    return Array.from(new Set(pairs)).sort();
  };
  if (principal.isGeneralAdmin) {
    return {canView:true,canImport:true,canApprove:true,canManageAccess:true,isSchoolwideReader:true,isSubjectWideReader:false,
      classes:uniqueSorted(schoolClasses),
      subjects:uniqueSorted(cells.map(cell=>cleanName(cell.subject))),
      classSubjects:timetablePairs(cells)};
  }
  if(grant?.can_view&&grant.is_schoolwide_reader===true){
    return {canView:true,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:true,isSubjectWideReader:false,
      classes:uniqueSorted(schoolClasses),
      subjects:uniqueSorted(cells.map(cell=>cleanName(cell.subject))),
      classSubjects:timetablePairs(cells)};
  }
  if(principal.type==="custom"){
    if(!grant?.can_view||grant.is_supervisor!==true||grant.can_import===true||grant.can_approve===true){
      return {canView:false,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:false,isSubjectWideReader:false,classes:[],subjects:[],classSubjects:[]};
    }
    const classes=uniqueSorted(Array.isArray(grant.allowed_class_names)?grant.allowed_class_names.map(cleanName):[]);
    const subjects=uniqueSorted(Array.isArray(grant.allowed_subject_names)?grant.allowed_subject_names.map(cleanName):[]);
    const allowedClasses=new Set(classes),allowedSubjects=new Set(subjects);
    const classSubjects=uniqueSorted(Array.isArray(grant.allowed_class_subjects)?grant.allowed_class_subjects.map(value=>String(value??"")):[])
      .filter(pair=>{
        const separator=pair.indexOf("\u001f");
        return separator>0&&pair.indexOf("\u001f",separator+1)<0
          &&allowedClasses.has(pair.slice(0,separator))&&allowedSubjects.has(pair.slice(separator+1));
      });
    if(!classes.length||!subjects.length||classSubjects.length!==classes.length*subjects.length){
      return {canView:false,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:false,isSubjectWideReader:false,classes:[],subjects:[],classSubjects:[]};
    }
    return {canView:true,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:false,isSubjectWideReader:false,classes,subjects,classSubjects};
  }
  if (principal.type!=="teacher" && principal.type!=="admin") {
    return {canView:false,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:false,isSubjectWideReader:false,classes:[],subjects:[],classSubjects:[]};
  }
  if (!grant?.can_view) {
    return {canView:false,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:false,isSubjectWideReader:false,classes:[],subjects:[],classSubjects:[]};
  }
  // The ordinary scope is the teacher's exact active timetable assignment.
  // A separately granted subject_wide scope expands only their assigned subjects
  // to exact timetable pairs across Grades 9-12.
  const relevant=cells.filter(cell=>cleanName(cell.matched_teacher_name)===cleanName(principal.name));
  const isSubjectWide=grant.is_subject_wide_reader===true;
  const assignedPairs=timetablePairs(relevant);
  const allowedSubjects=uniqueSorted(Array.isArray(grant.allowed_subject_names)
    ? grant.allowed_subject_names.map(cleanName) : []);
  const subjectSet=new Set(allowedSubjects);
  const validTimetablePairs=timetablePairs(cells);
  const basePairs=isSubjectWide
    ? validTimetablePairs.filter(pair=>subjectSet.has(pair.slice(pair.indexOf("\u001f")+1)))
    : assignedPairs;
  const validPairSet=new Set(validTimetablePairs);
  const extraPairs=uniqueSorted(Array.isArray(grant.allowed_class_subjects)
    ? grant.allowed_class_subjects.map(value=>String(value??"")) : [])
    .filter(pair=>validPairSet.has(pair));
  const pairs=uniqueSorted([...basePairs,...extraPairs]);
  const classes=uniqueSorted(pairs.map(pair=>pair.slice(0,pair.indexOf("\u001f"))));
  const subjects=uniqueSorted(pairs.map(pair=>pair.slice(pair.indexOf("\u001f")+1)));
  return {
    canView:true,
    canImport:false,
    canApprove:false,
    canManageAccess:false,
    isSchoolwideReader:false,
    isSubjectWideReader:isSubjectWide,
    classes,
    subjects,
    classSubjects:pairs,
  };
}
export function canReadAcademicClass(scope:{canView:boolean;classes:string[]},value:unknown):boolean {
  const exact=String(value??"").trim();
  return scope.canView===true&&exact.length>0&&scope.classes.includes(exact);
}
export function canReadAcademicClassSubject(scope:AcademicScope,classValue:unknown,subjectValue:unknown):boolean {
  if(!scope.canView)return false;
  if(scope.canManageAccess)return true;
  return scope.classSubjects.includes(assignmentKey(classValue,subjectValue));
}
export function canImportAcademicClassSubject(scope:AcademicScope,classValue:unknown,subjectValue:unknown):boolean {
  return scope.canImport&&canReadAcademicClassSubject(scope,classValue,subjectValue);
}
export function validateAccessGrant(input:Record<string,unknown>) {
  const canView=input.can_view===true,canImport=input.can_import===true,canApprove=input.can_approve===true;
  const isLeader=input.is_subject_leader===true,isSupervisor=input.is_supervisor===true;
  const raw=Array.isArray(input.allowed_subject_names)?input.allowed_subject_names:[];
  const rawClasses=Array.isArray(input.allowed_class_names)?input.allowed_class_names:[];
  const rawPairs=Array.isArray(input.allowed_class_subjects)?input.allowed_class_subjects:[];
  const subjects=uniqueSorted(raw.map(value=>cleanName(value)));
  const classes=uniqueSorted(rawClasses.map(value=>cleanName(value)));
  const pairs=uniqueSorted(rawPairs.map(value=>String(value??"")));
  if(canImport||canApprove)return{ok:false,error:"non_admin_write_privileges_forbidden"};
  if(subjects.length>80||raw.some(value=>!cleanName(value)||cleanName(value).length>160))return{ok:false,error:"invalid_subject_scope"};
  if(isLeader&&(!canView||!subjects.length))return{ok:false,error:"subject_leader_requires_subject_scope"};
  if(isSupervisor){
    if(!canView||canImport||canApprove||isLeader||!classes.length||!subjects.length||pairs.length!==classes.length*subjects.length)
      return{ok:false,error:"supervisor_must_be_scoped_read_only"};
    const classSet=new Set(classes),subjectSet=new Set(subjects);
    if(pairs.some(pair=>{
      const index=pair.indexOf("\u001f");
      return index<1||pair.indexOf("\u001f",index+1)>=0
        ||!classSet.has(pair.slice(0,index))||!subjectSet.has(pair.slice(index+1));
    }))return{ok:false,error:"invalid_supervisor_pair"};
  }else if(classes.length||pairs.length)return{ok:false,error:"class_scope_requires_supervisor"};
  return{ok:true,subjects,classes,classSubjects:pairs};
}
const CUSTOM_READ_ONLY_ACTIONS=new Set([
  "bootstrap","roster","student_timeline","period_analytics","period_comparison","grade_toppers","component_mastery","component_marks",
  "report_list","report_get","student_search","plan_list"
]);
const GENERAL_ADMIN_ONLY_ACTIONS=new Set([
  "assessment_configure","assessment_readiness","assessment_approve","assessment_seal_grade","component_correct_score","component_student_grades",
  "component_save","component_list","component_withdraw","component_plan_measure","component_plan_measurements","component_manual_context","component_manual_save",
  "scope_options","subject_sync","subject_create","teacher_access_list","teacher_access_update","access_list","access_update","create_year",
  "plan_save","plan_approve","plan_action_update","plan_evidence_add","report_save",
  "resolve_student_match","verify_teacher_assignments","create_import_batch","record_batch_error","upload_source",
  "create_sheet_import","stage_import_rows","record_import_errors","correct_result","finalize_import","approve_import",
  "teacher_candidates","import_detail","import_review","import_analytics","list_imports","grade_students","grade_scale","grade_scale_coverage"
]);
export function isGeneralAdminOnlyAction(action:unknown):boolean{
  return typeof action==="string"&&GENERAL_ADMIN_ONLY_ACTIONS.has(action);
}
export function isCustomReadOnlyAction(action:unknown):boolean {
  return typeof action==="string"&&CUSTOM_READ_ONLY_ACTIONS.has(action);
}
/**
 * Central server-side action gate. UI visibility is never an authorization boundary.
 * Non-general-admin principals cannot call write/review actions; custom accounts
 * are additionally constrained to the explicit read-only allowlist.
 */
export function academicActionDenial(
  principal:AcademicPrincipal,
  action:unknown,
):"general_admin_only"|"custom_read_only"|null {
  if(!principal.isGeneralAdmin&&isGeneralAdminOnlyAction(action))return "general_admin_only";
  if(principal.type==="custom"&&!isCustomReadOnlyAction(action))return "custom_read_only";
  return null;
}

export type AcademicOutputCapabilities = {
  canPrintReports: boolean;
  canViewGradeToppers: boolean;
  canPrintGradeToppers: boolean;
  canIssueSubjectCertificates: boolean;
};
function effectivePermission(principal:AcademicPrincipal,permissions:Record<string,unknown>,key:string):unknown {
  const overrides=permissions.additionalAdminOverrides;
  if(principal.type==="admin"&&overrides&&typeof overrides==="object"&&!Array.isArray(overrides)){
    const value=(overrides as Record<string,unknown>)[key];
    if(typeof value==="boolean"||Array.isArray(value))return value;
  }
  return permissions[key];
}
export function deriveAcademicOutputCapabilities(
  principal:AcademicPrincipal,
  scope:AcademicScope,
  permissions:Record<string,unknown> = {},
):AcademicOutputCapabilities {
  const general=principal.isGeneralAdmin===true;
  const schoolwide=general||scope.isSchoolwideReader;
  const enabled=(key:string)=>effectivePermission(principal,permissions,key)===true;
  return {
    canPrintReports:general||enabled("academicPerformanceReportsPrint"),
    // School toppers require a complete schoolwide view; subject/class scopes cannot
    // calculate or expose grade-wide rankings from partial subject results.
    canViewGradeToppers:schoolwide&&(general||enabled("academicPerformanceGradeToppers")),
    canPrintGradeToppers:schoolwide&&(general||(enabled("academicPerformanceGradeToppers")&&enabled("academicPerformanceGradeToppersPrint"))),
    canIssueSubjectCertificates:general||
      ((principal.type==="teacher"||(principal.type==="admin"&&permissions.additionalAdmin===true))
       &&scope.canView&&enabled("academicPerformanceSubjectCertificates")),
  };
}
export function canIssueAcademicSubjectCertificateForPair(
 principal:AcademicPrincipal,scope:AcademicScope,permissions:Record<string,unknown>,
 className:unknown,subjectName:unknown,certificateClassSubjects?:string[],
):boolean {
 const capabilities=deriveAcademicOutputCapabilities(principal,scope,permissions);
 if(!capabilities.canIssueSubjectCertificates)return false;
 if(principal.isGeneralAdmin===true)return true;
 const allowedPairs=Array.isArray(certificateClassSubjects)?certificateClassSubjects:scope.classSubjects;
 return allowedPairs.includes(assignmentKey(className,subjectName));
}
export function academicStageLabelForClassName(value:unknown):string {
  const parts=String(value??"").split("/").map(part=>part.trim());
  const grade=parts.find(part=>/^(9|10|11|12)$/.test(part))||parts.find(part=>/^(7|8)$/.test(part))||parts[0]||"";
  const labels:Record<string,string>={
    "7":"السابع","8":"الثامن","9":"التاسع","10":"العاشر","11":"الحادي عشر","12":"الثاني عشر"
  };
  return labels[grade] ? "الصف "+labels[grade] : (grade ? "الصف "+grade : "");
}
export function validAcademicYearLabel(value:unknown):value is string {
  const match=/^(\d{4})\/(\d{4})$/.exec(String(value??"").trim());
  return!!match&&Number(match[2])===Number(match[1])+1;
}
