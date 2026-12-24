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
  canViewSchoolwide: boolean;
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
function deniedScope():AcademicScope {
  return {canView:false,canImport:false,canApprove:false,canManageAccess:false,
    canViewSchoolwide:false,classes:[],subjects:[],classSubjects:[]};
}
function explicitReadOnlyScope(
  grant:AcademicAccessGrant|null,
  schoolClasses:string[],
  cells:TimetableTeachingCell[],
):AcademicScope|null {
  if(grant?.is_supervisor!==true)return null;
  if(grant.can_view!==true||grant.can_import===true||grant.can_approve===true||grant.is_subject_leader===true)return deniedScope();
  const classes=uniqueSorted(Array.isArray(grant.allowed_class_names)?grant.allowed_class_names.map(cleanName):[]);
  const subjects=uniqueSorted(Array.isArray(grant.allowed_subject_names)?grant.allowed_subject_names.map(cleanName):[]);
  const allowedClasses=new Set(classes),allowedSubjects=new Set(subjects);
  const classSubjects=uniqueSorted(Array.isArray(grant.allowed_class_subjects)?grant.allowed_class_subjects.map(value=>String(value??"")):[])
    .filter(pair=>{
      const separator=pair.indexOf("\u001f");
      return separator>0&&pair.indexOf("\u001f",separator+1)<0
        &&allowedClasses.has(pair.slice(0,separator))&&allowedSubjects.has(pair.slice(separator+1));
    });
  if(!classes.length||!subjects.length||classSubjects.length!==classes.length*subjects.length)return deniedScope();
  const allClasses=uniqueSorted(schoolClasses),allSubjects=uniqueSorted(cells.map(cell=>cleanName(cell.subject)));
  const canViewSchoolwide=allClasses.length>0&&allSubjects.length>0
    &&classes.length===allClasses.length&&classes.every(value=>allClasses.includes(value))
    &&subjects.length===allSubjects.length&&subjects.every(value=>allSubjects.includes(value));
  return {canView:true,canImport:false,canApprove:false,canManageAccess:false,
    canViewSchoolwide,classes,subjects,classSubjects};
}
export function deriveAcademicScope(
  principal: AcademicPrincipal,
  grant: AcademicAccessGrant | null,
  cells: TimetableTeachingCell[],
  schoolClasses: string[],
): AcademicScope {
  if (principal.isGeneralAdmin) {
    const pairs:string[]=[];
    for(const cell of cells) {
      const subject=cleanName(cell.subject);
      if(subject&&Array.isArray(cell.class_sections))for(const value of cell.class_sections) {
        const key=assignmentKey(value,subject);if(key)pairs.push(key);
      }
    }
    return {canView:true,canImport:true,canApprove:true,canManageAccess:true,canViewSchoolwide:true,
      classes:uniqueSorted(schoolClasses),
      subjects:uniqueSorted(cells.map(cell=>cleanName(cell.subject))),
      classSubjects:Array.from(new Set(pairs)).sort()};
  }
  if(principal.type!=="teacher"&&principal.type!=="admin"&&principal.type!=="custom")return deniedScope();
  if(!grant?.can_view)return deniedScope();
  const schoolwide=explicitReadOnlyScope(grant,schoolClasses,cells);
  if(schoolwide)return principal.type==="custom"||principal.type==="teacher"||principal.type==="admin"?schoolwide:deniedScope();
  if(principal.type==="custom")return deniedScope();

  const subjectLeader=grant.is_subject_leader===true;
  const allowed=new Set((Array.isArray(grant.allowed_subject_names)?grant.allowed_subject_names:[]).map(cleanName).filter(Boolean));
  const relevant=subjectLeader
    ? cells.filter(cell=>allowed.has(cleanName(cell.subject)))
    : cells.filter(cell=>cleanName(cell.matched_teacher_name)===cleanName(principal.name));
  const classes=new Set<string>(),subjects=new Set<string>(),pairs=new Set<string>();
  if(subjectLeader) {
    for(const cls of schoolClasses) if(cleanName(cls)) classes.add(cleanName(cls));
    for(const subject of allowed) {
      subjects.add(subject);
      for(const cls of classes) {
        const pair=assignmentKey(cls,subject);
        if(pair)pairs.add(pair);
      }
    }
  } else {
    for(const cell of relevant) {
      const subject=cleanName(cell.subject);
      if(subject)subjects.add(subject);
      if(Array.isArray(cell.class_sections))for(const value of cell.class_sections) {
        const cls=cleanName(value);
        if(cls)classes.add(cls);
        const pair=assignmentKey(cls,subject);
        if(pair)pairs.add(pair);
      }
    }
  }
  return {
    canView:true,
    canImport:false,
    canApprove:false,
    canManageAccess:false,
    canViewSchoolwide:false,
    classes:uniqueSorted(classes),
    subjects:uniqueSorted(subjects),
    classSubjects:Array.from(pairs).sort(),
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
  if(canImport||canApprove)return{ok:false,error:"delegated_access_is_read_only"};
  if(subjects.length>80||raw.some(value=>!cleanName(value)||cleanName(value).length>160))return{ok:false,error:"invalid_subject_scope"};
  if(isLeader&&(!canView||!subjects.length||isSupervisor))return{ok:false,error:"subject_leader_requires_subject_scope"};
  if(isSupervisor){
    if(!canView||isLeader||!classes.length||!subjects.length||pairs.length!==classes.length*subjects.length)
      return{ok:false,error:"supervisor_must_be_scoped_read_only"};
    const classSet=new Set(classes),subjectSet=new Set(subjects);
    if(classes.length>80||pairs.length>500||rawClasses.some(value=>!cleanName(value)||cleanName(value).length>120))return{ok:false,error:"invalid_supervisor_scope"};
    if(pairs.some(pair=>{
      const index=pair.indexOf("\u001f");
      return index<1||pair.indexOf("\u001f",index+1)>=0
        ||!classSet.has(pair.slice(0,index))||!subjectSet.has(pair.slice(index+1));
    }))return{ok:false,error:"invalid_supervisor_pair"};
  }else if(classes.length||pairs.length)return{ok:false,error:"class_scope_requires_supervisor"};
  return{ok:true,subjects,classes,classSubjects:pairs};
}
const READ_ONLY_ACTIONS=new Set([
  "bootstrap","roster","student_timeline","period_analytics","period_comparison",
  "report_list","report_get","list_imports","grade_students","student_search"
]);
export function canPerformAcademicAction(isGeneralAdmin:boolean,action:unknown):boolean {
  return isGeneralAdmin===true||(typeof action==="string"&&READ_ONLY_ACTIONS.has(action));
}
export function isCustomReadOnlyAction(action:unknown):boolean {
  return canPerformAcademicAction(false,action);
}
export function validAcademicYearLabel(value:unknown):value is string {
  const match=/^(\d{4})\/(\d{4})$/.exec(String(value??"").trim());
  return!!match&&Number(match[2])===Number(match[1])+1;
}
