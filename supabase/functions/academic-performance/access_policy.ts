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
  allowed_subject_names?: unknown;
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
  if (principal.isGeneralAdmin) {
    const pairs:string[]=[];
    for(const cell of cells) {
      const subject=cleanName(cell.subject);
      if(subject&&Array.isArray(cell.class_sections))for(const value of cell.class_sections) {
        const key=assignmentKey(value,subject);if(key)pairs.push(key);
      }
    }
    return {canView:true,canImport:true,canApprove:true,canManageAccess:true,
      classes:uniqueSorted(schoolClasses),
      subjects:uniqueSorted(cells.map(cell=>cleanName(cell.subject))),
      classSubjects:Array.from(new Set(pairs)).sort()};
  }
  if (principal.type!=="teacher" && principal.type!=="admin") {
    return {canView:false,canImport:false,canApprove:false,canManageAccess:false,classes:[],subjects:[],classSubjects:[]};
  }
  if (!grant?.can_view) {
    return {canView:false,canImport:false,canApprove:false,canManageAccess:false,classes:[],subjects:[],classSubjects:[]};
  }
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
    canImport:grant.can_import===true,
    canApprove:grant.can_approve===true&&grant.can_import===true,
    canManageAccess:false,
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
  const canView=input.can_view===true,canImport=input.can_import===true,canApprove=input.can_approve===true,isLeader=input.is_subject_leader===true;
  const raw=Array.isArray(input.allowed_subject_names)?input.allowed_subject_names:[];
  const subjects=uniqueSorted(raw.map(value=>cleanName(value)));
  if(canImport&&!canView)return{ok:false,error:"import_requires_view"};
  if(canApprove&&!canImport)return{ok:false,error:"approval_requires_import"};
  if(subjects.length>80||raw.some(value=>!cleanName(value)||cleanName(value).length>160))return{ok:false,error:"invalid_subject_scope"};
  if(isLeader&&(!canView||!subjects.length))return{ok:false,error:"subject_leader_requires_subject_scope"};
  return{ok:true,subjects};
}
export function validAcademicYearLabel(value:unknown):value is string {
  const match=/^(\d{4})\/(\d{4})$/.exec(String(value??"").trim());
  return!!match&&Number(match[2])===Number(match[1])+1;
}
