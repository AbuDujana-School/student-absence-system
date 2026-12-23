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
function cleanName(value: unknown): string {
  return String(value ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
}
function uniqueSorted(values: Iterable<string>): string[] {
  return Array.from(new Set(Array.from(values).map(cleanName).filter(Boolean))).sort((a,b)=>a.localeCompare(b,"ar"));
}
export function deriveAcademicScope(
  principal: AcademicPrincipal,
  grant: AcademicAccessGrant | null,
  cells: TimetableTeachingCell[],
  schoolClasses: string[],
) {
  if (principal.isGeneralAdmin) {
    return {canView:true,canImport:true,canApprove:true,canManageAccess:true,
      classes:uniqueSorted(schoolClasses),subjects:uniqueSorted(cells.map(cell=>cleanName(cell.subject)))};
  }
  if (principal.type!=="teacher" && principal.type!=="admin") {
    return {canView:false,canImport:false,canApprove:false,canManageAccess:false,classes:[],subjects:[]};
  }
  if (!grant?.can_view) {
    return {canView:false,canImport:false,canApprove:false,canManageAccess:false,classes:[],subjects:[]};
  }
  const subjectLeader=grant.is_subject_leader===true;
  const allowed=new Set((Array.isArray(grant.allowed_subject_names)?grant.allowed_subject_names:[]).map(cleanName).filter(Boolean));
  const relevant=cells.filter(cell=>subjectLeader?allowed.has(cleanName(cell.subject)):cleanName(cell.matched_teacher_name)===cleanName(principal.name));
  const classes=new Set<string>(),subjects=new Set<string>();
  for(const cell of relevant){
    const subject=cleanName(cell.subject);if(subject)subjects.add(subject);
    if(Array.isArray(cell.class_sections))for(const value of cell.class_sections){const cls=cleanName(value);if(cls)classes.add(cls);}
  }
  return {canView:true,canImport:grant.can_import===true,
    canApprove:grant.can_approve===true&&grant.can_import===true,canManageAccess:false,
    classes:uniqueSorted(classes),subjects:uniqueSorted(subjects)};
}
export function canReadAcademicClass(scope:{canView:boolean;classes:string[]},value:unknown):boolean{
  const exact=String(value??"").trim();return scope.canView===true&&exact.length>0&&scope.classes.includes(exact);
}
export function validateAccessGrant(input:Record<string,unknown>){
  const canView=input.can_view===true,canImport=input.can_import===true,canApprove=input.can_approve===true,isLeader=input.is_subject_leader===true;
  const raw=Array.isArray(input.allowed_subject_names)?input.allowed_subject_names:[];
  const subjects=uniqueSorted(raw.map(value=>cleanName(value)));
  if(canImport&&!canView)return{ok:false,error:"import_requires_view"};
  if(canApprove&&!canImport)return{ok:false,error:"approval_requires_import"};
  if(subjects.length>80||raw.some(value=>!cleanName(value)||cleanName(value).length>160))return{ok:false,error:"invalid_subject_scope"};
  if(isLeader&&(!canView||!subjects.length))return{ok:false,error:"subject_leader_requires_subject_scope"};
  return{ok:true,subjects};
}
export function validAcademicYearLabel(value:unknown):value is string{
  const match=/^(\d{4})\/(\d{4})$/.exec(String(value??"").trim());
  return!!match&&Number(match[2])===Number(match[1])+1;
}
