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
  academic_scope?: "assigned" | "school_read";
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
  isSchoolRead: boolean;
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
function denied():AcademicScope {
  return {canView:false,canImport:false,canApprove:false,canManageAccess:false,isSchoolRead:false,
    classes:[],subjects:[],classSubjects:[]};
}
function timetablePairs(cells:TimetableTeachingCell[]):string[] {
  const pairs:string[]=[];
  for(const cell of cells) {
    const subject=cleanName(cell.subject);
    if(subject&&Array.isArray(cell.class_sections))for(const value of cell.class_sections) {
      const key=assignmentKey(value,subject);if(key)pairs.push(key);
    }
  }
  return Array.from(new Set(pairs)).sort();
}
export function deriveAcademicScope(
  principal: AcademicPrincipal,
  grant: AcademicAccessGrant | null,
  cells: TimetableTeachingCell[],
  schoolClasses: string[],
): AcademicScope {
  if (principal.isGeneralAdmin) {
    return {canView:true,canImport:true,canApprove:true,canManageAccess:true,isSchoolRead:true,
      classes:uniqueSorted(schoolClasses),
      subjects:uniqueSorted(cells.map(cell=>cleanName(cell.subject))),
      classSubjects:timetablePairs(cells)};
  }
  // A school-wide scope must be explicitly granted in the beneficiary permissions.
  // It is always read-only, regardless of any legacy import/approval bits.
  if (grant?.can_view===true && grant.academic_scope==="school_read") {
    return {canView:true,canImport:false,canApprove:false,canManageAccess:false,isSchoolRead:true,
      classes:uniqueSorted(schoolClasses),
      subjects:uniqueSorted(cells.map(cell=>cleanName(cell.subject))),
      classSubjects:timetablePairs(cells)};
  }
  if(principal.type==="custom"){
    if(!grant?.can_view||grant.is_supervisor!==true||grant.can_import===true||grant.can_approve===true){
      return denied();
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
    if(!classes.length||!subjects.length||classSubjects.length!==classes.length*subjects.length)return denied();
    return {canView:true,canImport:false,canApprove:false,canManageAccess:false,isSchoolRead:false,
      classes,subjects,classSubjects};
  }
  if(principal.type!=="teacher"&&principal.type!=="admin")return denied();
  if(!grant?.can_view)return denied();
  // Ordinary teachers are limited to their exact live timetable assignments.
  // Existing subject-leader/import grants do not widen their visibility.
  const relevant=cells.filter(cell=>cleanName(cell.matched_teacher_name)===cleanName(principal.name));
  const classes=new Set<string>(),subjects=new Set<string>(),pairs:string[]=[];
  for(const cell of relevant){
    const subject=cleanName(cell.subject);
    if(subject)subjects.add(subject);
    if(Array.isArray(cell.class_sections))for(const value of cell.class_sections){
      const cls=cleanName(value);
      if(cls)classes.add(cls);
      const pair=assignmentKey(cls,subject);
      if(pair)pairs.push(pair);
    }
  }
  return {canView:true,canImport:false,canApprove:false,canManageAccess:false,isSchoolRead:false,
    classes:uniqueSorted(classes),subjects:uniqueSorted(subjects),classSubjects:Array.from(new Set(pairs)).sort()};
}
export function canReadAcademicClass(scope:{canView:boolean;classes:string[]},value:unknown):boolean {
  const exact=String(value??"").trim();
  return scope.canView===true&&exact.length>0&&scope.classes.includes(exact);
}
export function canReadAcademicClassSubject(scope:AcademicScope,classValue:unknown,subjectValue:unknown):boolean {
  if(!scope.canView)return false;
  const cls=cleanName(classValue),subject=cleanName(subjectValue);
  if(scope.isSchoolRead)return scope.classes.includes(cls)&&scope.subjects.includes(subject);
  return scope.classSubjects.includes(assignmentKey(cls,subject));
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
  if(canImport&&!canView)return{ok:false,error:"import_requires_view"};
  if(canApprove&&!canImport)return{ok:false,error:"approval_requires_import"};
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
  "bootstrap","roster","student_timeline","period_analytics","period_comparison",
  "report_list","report_get","student_search"
]);
export function isCustomReadOnlyAction(action:unknown):boolean {
  return typeof action==="string"&&CUSTOM_READ_ONLY_ACTIONS.has(action);
}
const ACADEMIC_ADMIN_ONLY_ACTIONS=new Set([
  "plan_list","plan_save","plan_approve","plan_action_update","plan_evidence_add","report_save",
  "resolve_student_match","verify_teacher_assignments","create_import_batch","record_batch_error",
  "upload_source","create_sheet_import","stage_import_rows","record_import_errors","correct_result",
  "finalize_import","approve_import","import_review","import_analytics","list_imports",
  "grade_students","teacher_candidates","import_detail","grade_scale","subject_sync","subject_create",
  "teacher_access_list","teacher_access_update","access_list","access_update","create_year"
]);
export function isAcademicAdminOnlyAction(action:unknown):boolean {
  return typeof action==="string"&&ACADEMIC_ADMIN_ONLY_ACTIONS.has(action);
}
export function validAcademicYearLabel(value:unknown):value is string {
  const match=/^(\d{4})\/(\d{4})$/.exec(String(value??"").trim());
  return!!match&&Number(match[2])===Number(match[1])+1;
}
