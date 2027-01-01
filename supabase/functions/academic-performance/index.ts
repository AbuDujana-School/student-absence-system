import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { academicActionDenial, academicStageLabelForClassName, canImportAcademicClassSubject, canReadAcademicClass, canReadAcademicClassSubject, canIssueAcademicSubjectCertificateForPair, deriveAcademicOutputCapabilities, validAcademicYearLabel, validateAccessGrant } from "./access_policy.ts";
import { parseAcademicWorkbook, parsePortalWorkbook } from "./workbook_parser.ts";
import { validateComponent } from "./component-archive.mjs";
import { strictComponentScore } from "./score_validation.ts";
const SUPABASE_URL=Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GENERAL_ADMIN_NAME="مدير النظام العام";
const db=createClient(SUPABASE_URL,SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const cors={"Access-Control-Allow-Origin":"https://abudujana-school.github.io","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Max-Age":"600","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, max-age=0",Pragma:"no-cache"};
function reply(status:number,body:Record<string,unknown>){return new Response(JSON.stringify(body),{status,headers:cors});}
function record(value:unknown):value is Record<string,unknown>{return!!value&&typeof value==="object"&&!Array.isArray(value);}
function tokenFrom(header:string|null):string|null{const m=/^Bearer ([a-f0-9]{64})$/i.exec((header||"").trim());return m?m[1].toLowerCase():null;}
async function sha256(value:string){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(d)).map(b=>b.toString(16).padStart(2,"0")).join("");}
type Principal={type:"admin"|"teacher"|"custom";name:string;teacherId?:number;isGeneralAdmin:boolean;adminScope?:"general"|"additional";permissions:Record<string,unknown>};
type Scope={
 canView:boolean;canImport:boolean;canApprove:boolean;canManageAccess:boolean;isSchoolwideReader:boolean;isSubjectWideReader:boolean;
 classes:string[];subjects:string[];classSubjects:string[];certificateClassSubjects:string[];timetableVersionId:string|null;
};
type Context={principal:Principal;grant:Record<string,unknown>|null;scope:Scope;archive:Record<string,unknown>};
async function readPrincipal(req:Request):Promise<Principal|null>{
 const token=tokenFrom(req.headers.get("authorization"));if(!token)return null;
 const digest=await sha256(token);
 const {data:session,error:sessionError}=await db.from("app_sessions").select("principal_type,principal_name,expires_at").eq("token_hash",digest).maybeSingle();
 if(sessionError||!session||Date.parse(String(session.expires_at))<=Date.now())return null;
 const type=String(session.principal_type||""),name=String(session.principal_name||"").trim();
 if(!name||!["admin","teacher","custom"].includes(type))return null;
 if(type==="admin"&&name===GENERAL_ADMIN_NAME){
  const {data,error}=await db.from("school_settings").select("value").eq("key","admin_pin").maybeSingle();
  if(error||!data?.value?.hash||!data?.value?.salt)return null;
  return{type:"admin",name,isGeneralAdmin:true,adminScope:"general",permissions:{}};
 }
 const {data:teacher,error}=await db.from("teachers").select("id,name,role,permissions").eq("name",name).maybeSingle();
 if(error||!teacher)return null;
 const permissions=record(teacher.permissions)?teacher.permissions:{};
 if(type==="teacher"&&teacher.role!=="teacher")return null;
 if(type==="custom"&&teacher.role!=="custom")return null;
 if(type==="admin"&&!(teacher.role==="teacher"&&permissions.additionalAdmin===true))return null;
 return{type:type as Principal["type"],name:teacher.name,teacherId:Number(teacher.id),isGeneralAdmin:false,
  adminScope:type==="admin"?"additional":undefined,permissions};
}
function stringArray(value:unknown):string[]{
 return Array.isArray(value)?value.map(item=>String(item??"").trim()).filter(Boolean):[];
}
function denyScope():Scope{
 return{canView:false,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:false,isSubjectWideReader:false,
  classes:[],subjects:[],classSubjects:[],certificateClassSubjects:[],timetableVersionId:null};
}
function compactScope(principal:Principal,grant:Record<string,unknown>|null,data:Record<string,unknown>):Scope{
 const classes=stringArray(data.classes),subjects=stringArray(data.subjects),classSubjects=stringArray(data.class_subjects);
 const certificateClassSubjects=principal.isGeneralAdmin?classSubjects:stringArray(data.certificate_class_subjects);
 const timetableVersionId=typeof data.active_timetable_id==="string"?data.active_timetable_id:null;
 if(principal.isGeneralAdmin){
  return{canView:true,canImport:true,canApprove:true,canManageAccess:true,isSchoolwideReader:true,isSubjectWideReader:false,
   classes,subjects,classSubjects,certificateClassSubjects,timetableVersionId};
 }
 if(grant?.can_view!==true)return denyScope();
 const isSchoolwideReader=grant.is_schoolwide_reader===true;
 if(isSchoolwideReader){
  return{canView:true,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:true,isSubjectWideReader:false,
   classes,subjects,classSubjects,certificateClassSubjects,timetableVersionId};
 }
 if(principal.type==="custom"){
  if(grant.is_supervisor!==true||grant.can_import===true||grant.can_approve===true)return denyScope();
  return{canView:true,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:false,isSubjectWideReader:false,
   classes,subjects,classSubjects,certificateClassSubjects,timetableVersionId};
 }
 if(principal.type!=="teacher"&&principal.type!=="admin")return denyScope();
 // All non-general-admin teacher and delegated-admin sessions are strictly read-only.
 // Legacy can_import/can_approve grants are intentionally ignored.
 return{canView:true,canImport:false,canApprove:false,canManageAccess:false,isSchoolwideReader:false,isSubjectWideReader:grant.is_subject_wide_reader===true,
  classes,subjects,classSubjects,certificateClassSubjects,timetableVersionId};
}
function componentErrorMessage(error:unknown):{message:string;code:string}{
 const code=error instanceof Error?error.message:"COMPONENT_VALIDATION_FAILED";
 const messages:Record<string,string>={
  COMPONENT_KIND_MISMATCH:"نوع الكشف لا يطابق نوع الملف المختار. تحقق من نوع التقييم.",
  COMPONENT_CLASS_UNKNOWN:"لم يتعرف النظام على الشعبة من الملف.",
  COMPONENT_SUBJECT_AMBIGUOUS:"لم يتمكن النظام من تحديد مادة واحدة مؤكدة.",
  COMPONENT_ROW_LIMIT:"عدد سجلات الطلاب في الكشف غير صالح.",
  COMPONENT_DUPLICATE_NAME:"يوجد اسم طالب مكرر في الكشف.",
  COMPONENT_INVALID_SCORE:"توجد درجة غير رقمية أو تتجاوز الحد الأعلى.",
  COMPONENT_SINGLE_SHEET_REQUIRED:"يجب أن يحتوي الكشف على ورقة واحدة فقط.",
  COMPONENT_FILE_INVALID:"صيغة الملف أو حجمه غير مدعوم.",
  COMPONENT_STUDENT_MATCH_REVIEW:"تعذر ربط أحد الطلاب ربطاً فريداً بالشعبة المحددة.",
  ACADEMIC_COMPONENT_SOURCE_ALREADY_ARCHIVED:"هذا الملف محفوظ كنسخة تاريخية؛ ارفع ملفاً محدثاً إذا تغيرت درجاته."
 };
 return{message:messages[code]||"تعذر التحقق من الكشف. لم تُحفظ أي درجات؛ راجع نوع الكشف والمادة والشعبة والطلاب والدرجات.",
  code:/^[A-Z0-9_]{3,80}$/.test(code)?code:"COMPONENT_VALIDATION_FAILED"};
}
function safeErrorCode(error:unknown):string{
 const message=error instanceof Error?error.message:"";
 return message.match(/\bACADEMIC_[A-Z0-9_]+\b/)?.[0]||"UNEXPECTED_ERROR";
}
const SCOPE_ACTIONS=new Set([
 "assessment_configure","assessment_readiness","assessment_approve","assessment_seal_grade","component_save","component_list","component_withdraw","component_mastery","component_marks","component_student_grades","component_correct_score","component_plan_measure","component_plan_measurements",
 "bootstrap","scope_options","subject_merit_students","roster","student_timeline","period_analytics","period_comparison","grade_toppers","plan_list","plan_save","plan_approve","plan_action_update","plan_evidence_add","report_list","report_get","report_save","resolve_student_match","verify_teacher_assignments",
 "create_import_batch","record_batch_error","upload_source","create_sheet_import","stage_import_rows",
 "record_import_errors","correct_result","finalize_import","import_review","import_analytics",
 "approve_import","list_imports","grade_students","student_search","grade_scale","grade_scale_coverage","teacher_candidates","import_detail"
]);
async function authenticate(req:Request,action:string):Promise<Context|null>{
 const principal=await readPrincipal(req);if(!principal)return null;
 if(!SCOPE_ACTIONS.has(action)){
  return{principal,grant:null,scope:denyScope(),archive:{}};
 }
 const {data,error}=await db.rpc("academic_performance_get_request_context",{
  p_teacher_id:principal.teacherId??null,
  p_teacher_name:principal.name,
  p_is_general_admin:principal.isGeneralAdmin,
  p_include_archive:action==="bootstrap"||action==="component_save",
  p_include_certificate_scope:action==="bootstrap"||action==="subject_merit_students"
 });
 if(error||!record(data)||!record(data.scope)){
  throw new Error("تعذر تحميل سياق الصلاحيات والأرشيف الأكاديمي.");
 }
 const grant=record(data.grant)?data.grant:null;
 const archive=record(data.archive)?data.archive:{};
 if(!principal.isGeneralAdmin&&!grant?.can_view){
  return{principal,grant,scope:denyScope(),archive};
 }
 const scope=compactScope(principal,grant,data.scope);
 return{principal,grant,scope,archive};
}
function normalizeSubjectKey(value:unknown):string{
 return String(value??"").normalize("NFKC").replace(/[\u0640\u064B-\u065F\u0670]/g,"")
  .replace(/[\u200E\u200F\u202A-\u202E]/g,"").replace(/\s+/g," ").trim().toLocaleLowerCase("ar");
}
function inferredStageLabel(className:string):string{
 return academicStageLabelForClassName(className);
}
function inferSubject(fileName:string,sheetName:string,catalogue:any[],override:unknown){
 if(typeof override==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(override)){
  const subject=catalogue.find(item=>String(item.id)===override);
  return subject?{subject,source:"manual"}:null;
 }
 const source=normalizeSubjectKey(fileName.replace(/\.[^.]+$/,"")+" "+sheetName);
 const matches=catalogue.filter(item=>{
  const aliases=[item.name,...(Array.isArray(item.aliases)?item.aliases:[])].map(normalizeSubjectKey);
  return aliases.some(alias=>alias.length>1&&(source===alias||source.includes(alias)));
 });
 const unique=[...new Map(matches.map(item=>[String(item.id),item])).values()];
 return unique.length===1?{subject:unique[0],source:"detected"}:null;
}
async function processUploadedSource(file:File,batchId:string,body:Record<string,unknown>,ctx:Context):Promise<{status:number;body:Record<string,unknown>}>{
 const {principal,scope}=ctx;
 if(!scope.canImport)return{status:403,body:{error:"لا تملك صلاحية استيراد نتائج التحصيل."}};
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(batchId))
  return{status:400,body:{error:"معرّف دفعة الاستيراد غير صالح."}};
 const {data:batch,error:batchError}=await db.rpc("academic_performance_get_batch_context",{p_batch_id:batchId});
 if(batchError)throw batchError;
 if(!record(batch))return{status:404,body:{error:"دفعة الاستيراد غير موجودة."}};
 const className=String(batch.class_name||"");
 if(!canReadAcademicClass(scope,className))return{status:403,body:{error:"الشعبة خارج نطاق صلاحية الاستيراد."}};
 if(["approved","rejected","cancelled"].includes(String(batch.status)))return{status:409,body:{error:"دفعة الاستيراد مغلقة."}};

 const fileName=String(file.name||"").replaceAll("/","_").replaceAll("\\","_")
  .replace(/[\x00-\x1f]/g,"_").trim().slice(0,240);
 const extension=fileName.toLowerCase().split(".").pop()||"";
 const mimeByExt:Record<string,string>={
  xls:"application/vnd.ms-excel",
  xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xlsm:"application/vnd.ms-excel.sheet.macroEnabled.12",
  xlsb:"application/vnd.ms-excel.sheet.binary.macroEnabled.12"
 };
 const mime=mimeByExt[extension];
 if(!mime||file.size<1||file.size>25*1024*1024)return{status:400,body:{error:"صيغة الملف أو حجمه غير مدعوم. الحد الأعلى 25 ميجابايت."}};

 const bytes=new Uint8Array(await file.arrayBuffer());
 let parsed:any=null,parseError:string|null=null;
 try{parsed=parseAcademicWorkbook(bytes,fileName);}
 catch(error){parseError=error instanceof Error?error.message:"WORKBOOK_PARSE_FAILED";}

 const {data:catalogueData,error:catalogueError}=await db.schema("academic_performance").from("academic_subjects")
  .select("id,name,aliases").eq("is_active",true).order("name");
 if(catalogueError)throw catalogueError;
 const catalogue=Array.isArray(catalogueData)?catalogueData:[];
 const overrides=record(body.subject_overrides)?body.subject_overrides:{};
 const sheetSelections=new Map<string,{subject:any;stageLabel:string;gradeScale:any}>();
 const stageLabel=String(body.stage_label||inferredStageLabel(className)).trim().slice(0,120);
 if(parsed){
  const unresolved:string[]=[];
  for(const sheet of parsed.sheets){
   const selected=inferSubject(fileName,sheet.sheet_name,catalogue,overrides[sheet.sheet_name]);
   if(!selected){unresolved.push(sheet.sheet_name);continue;}
   if(!principal.isGeneralAdmin&&!canImportAcademicClassSubject(scope,className,String(selected.subject.name||""))){
    return{status:403,body:{error:"المادة "+String(selected.subject.name||"")+" أو الشعبة خارج نطاق صلاحية الاستيراد."}};
   }
   sheetSelections.set(sheet.sheet_name,{subject:selected.subject,stageLabel,gradeScale:null});
  }
  if(unresolved.length){
   return{status:409,body:{error:"يلزم تأكيد المادة لكل ورقة قبل رفع الملف.",needs_subject_selection:unresolved,
    subjects:catalogue.map(item=>({id:item.id,name:item.name,aliases:item.aliases||[]}))}};
  }
  for(const [sheetName,selection] of sheetSelections){
   const {data:scale,error}=await db.rpc("academic_performance_get_grade_scale",{
    p_period_id:String(batch.academic_period_id),p_stage_label:stageLabel,
    p_class_name:className,p_subject_id:String(selection.subject.id)
   });
   if(error)throw error;
   selection.gradeScale=record(scale)?scale:null;
  }
 }

 const digest=await crypto.subtle.digest("SHA-256",bytes);
 const fingerprint=Array.from(new Uint8Array(digest),value=>value.toString(16).padStart(2,"0")).join("");
 const storagePath=batchId+"/"+crypto.randomUUID()+"/"+fileName;
 const {error:uploadError}=await db.storage.from("academic-results-source").upload(storagePath,bytes,{contentType:mime,upsert:false});
 if(uploadError){
  await db.rpc("academic_performance_record_batch_error",{p_batch_id:batchId,p_file_name:fileName,
   p_sheet_name:null,p_error_code:"SOURCE_STORAGE_UPLOAD_FAILED",p_severity:"blocking",
   p_details:{reason:"private_storage_upload_failed"},p_actor:principal.name});
  return{status:503,body:{error:"تعذر حفظ الملف الأصلي في التخزين الأكاديمي الخاص."}};
 }

 const sheetCount=parsed?.sheet_count||1,rowCount=parsed?.row_count||0,cellCount=parsed?.cell_count||0;
 const {data:source,error:sourceError}=await db.rpc("academic_performance_register_source",{
  p_batch_id:batchId,p_file_name:fileName,p_sha256:fingerprint,p_file_size_bytes:file.size,
  p_mime_type:mime,p_storage_path:storagePath,p_sheet_count:sheetCount,p_row_count:rowCount,
  p_cell_count:cellCount,p_actor:principal.name
 });
 if(sourceError||!record(source)){
  await db.storage.from("academic-results-source").remove([storagePath]);
  const code=String(sourceError?.message||"");
  if(code.includes("ACADEMIC_SOURCE_DUPLICATE")){
   await db.rpc("academic_performance_record_batch_error",{p_batch_id:batchId,p_file_name:fileName,
    p_sheet_name:null,p_error_code:"DUPLICATE_SOURCE_SHA256",p_severity:"blocking",
    p_details:{sha256:fingerprint},p_actor:principal.name});
   return{status:409,body:{error:"هذا الملف مطابق لبصمة ملف سبق رفعه في الدفعة."}};
  }
  throw sourceError||new Error("ACADEMIC_SOURCE_REGISTER_FAILED");
 }

 if(parseError||!parsed){
  await db.rpc("academic_performance_record_batch_error",{p_batch_id:batchId,p_file_name:fileName,
   p_sheet_name:null,p_error_code:"WORKBOOK_PARSE_FAILED",p_severity:"blocking",
   p_details:{message:parseError||"تعذر تحليل الملف."},p_actor:principal.name});
  return{status:200,body:{ok:true,source,sha256:fingerprint,created_imports:[],file_error:parseError||"WORKBOOK_PARSE_FAILED"}};
 }

 const createdImports:Record<string,unknown>[]=[];
 for(const sheetError of parsed.sheetErrors||[]){
  await db.rpc("academic_performance_record_batch_error",{p_batch_id:batchId,p_file_name:fileName,
   p_sheet_name:String(sheetError.sheet_name||""),p_error_code:"SHEET_PARSE_FAILED",p_severity:"blocking",
   p_details:{error_code:sheetError.error_code},p_actor:principal.name});
 }
 for(const sheet of parsed.sheets){
  const selection=sheetSelections.get(sheet.sheet_name);
  if(!selection||!Array.isArray(sheet.rows)||!sheet.rows.length){
   await db.rpc("academic_performance_record_batch_error",{p_batch_id:batchId,p_file_name:fileName,
    p_sheet_name:sheet.sheet_name,p_error_code:"SHEET_HAS_NO_STUDENT_ROWS",p_severity:"blocking",
    p_details:{},p_actor:principal.name});
   continue;
  }
  const scale=selection.gradeScale;
  const scaleSnapshot=scale?{
   status:"configured",pass_mark:scale.pass_mark,grade_definitions:scale.grade_definitions,
   excluded_statuses:scale.excluded_statuses||[],grade_scale_id:scale.id,grade_scale_version:scale.version,
   stage_label:selection.stageLabel
  }:{status:"awaiting_official_configuration",stage_label:selection.stageLabel};
  const {data:created,error:createError}=await db.rpc("academic_performance_create_sheet_import",{
   p_batch_id:batchId,p_source_id:source.id,p_subject_id:selection.subject.id,p_sheet_name:sheet.sheet_name,
   p_parser_version:"1.0.0",p_columns_map:sheet.columns_map||{},p_grade_scale_snapshot:scaleSnapshot,
   p_timetable_version_id:typeof batch.timetable_version_id==="string"?batch.timetable_version_id:null,p_teacher_assignment_status:"historical_review",p_teacher_assignments:[],p_actor:principal.name
  });
  if(createError||!record(created)){
   await db.rpc("academic_performance_record_batch_error",{p_batch_id:batchId,p_file_name:fileName,
    p_sheet_name:sheet.sheet_name,p_error_code:safeErrorCode(createError||new Error("ACADEMIC_IMPORT_CREATE_FAILED")),
    p_severity:"blocking",p_details:{},p_actor:principal.name});
   continue;
  }

  const distinctNames=[...new Set(sheet.rows.map((row:any)=>String(row.student_name_snapshot||"")))];
  const {data:matches,error:matchError}=await db.rpc("academic_performance_match_student_names",{
   p_academic_year_id:String(batch.academic_year_id),p_class_name:className,p_source_names:distinctNames
  });
  if(matchError)throw matchError;
  if(!Array.isArray(matches))throw new Error("ACADEMIC_STUDENT_MATCH_RESPONSE_INVALID");
  const matchMap=new Map<string,any>();
  for(const match of matches)if(record(match))matchMap.set(String(match.normalized_name||""),match);
  const stagedRows=sheet.rows.map((row:any)=>{
   const normalized=String(row.normalized_student_name||"");
   const match=matchMap.get(normalized)||{};
   const matchStatus=String(match.match_status||"unmatched");
   const studentId=match.student_id==null?null:Number(match.student_id);
   return{
    source_row_number:Number(row.source_row_number),
    student_name_snapshot:String(row.student_name_snapshot||""),
    normalized_student_name:normalized,student_id:studentId,
    match_status:["matched","manual","ambiguous","unmatched"].includes(matchStatus)?matchStatus:"unmatched",
    result_status:String(row.result_status||"unknown"),score:row.score,max_score:row.max_score,
    grade_label_snapshot:row.grade_label_snapshot,student_status_snapshot:row.student_status_snapshot,
    candidate_ids:Array.isArray(match.candidate_ids)?match.candidate_ids:[],
    source_values:record(row.source_values)?row.source_values:{}
   };
  });
  for(let offset=0;offset<stagedRows.length;offset+=1000){
   const {error:appendError}=await db.rpc("academic_performance_append_result_chunk",{
    p_import_id:created.id,p_rows:stagedRows.slice(offset,offset+1000)
   });
   if(appendError)throw appendError;
  }
  if(Array.isArray(sheet.issues)&&sheet.issues.length){
   const errors=sheet.issues.map((issue:any)=>({
    code:String(issue.code||"IMPORT_ROW_REVIEW"),severity:issue.severity==="warning"?"warning":"blocking",
    source_row_number:Number.isInteger(issue.source_row_number)?issue.source_row_number:null,
    details:record(issue.details)?issue.details:{}
   }));
   const {error:issueError}=await db.rpc("academic_performance_record_import_errors",{
    p_import_id:created.id,p_errors:errors,p_actor:principal.name
   });
   if(issueError)throw issueError;
  }
  const {data:summary,error:finalizeError}=await db.rpc("academic_performance_finalize_import",{
   p_import_id:created.id,p_actor:principal.name
  });
  if(finalizeError)throw finalizeError;
  createdImports.push({
   id:created.id,subject_id:selection.subject.id,subject_name:selection.subject.name,sheet_name:sheet.sheet_name,
   row_count:stagedRows.length,summary,grade_scale_status:scale?"configured":"awaiting_official_configuration",
   teacher_assignment_status:"historical_review"
  });
 }
 return{status:200,body:{ok:true,source,sha256:fingerprint,workbook:{
  sheet_count:parsed.sheet_count,row_count:parsed.row_count,cell_count:parsed.cell_count
 },created_imports:createdImports,sheet_errors:parsed.sheetErrors||[]}};
}
function validIsoDate(value:unknown):string|null{
 if(value==null||value==="")return null;const text=String(value);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(text)||!Number.isFinite(Date.parse(text+"T00:00:00Z")))throw new Error("تاريخ العام الدراسي غير صالح.");
 return text;
}
async function handle(req:Request):Promise<Response>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
 let body:unknown,file:File|null=null;
 try{
  if((req.headers.get("content-type")||"").toLowerCase().includes("multipart/form-data")){
   const form=await req.formData();
   const raw=form.get("payload");
   if(typeof raw!=="string")throw new Error("INVALID_MULTIPART_PAYLOAD");
   body=JSON.parse(raw);
   const item=form.get("file");
   if(item instanceof File)file=item;
  }else body=await req.json();
 }catch{return reply(400,{error:"بيانات الطلب أو الملف غير صالحة."});}
 if(!record(body)||typeof body.action!=="string")return reply(400,{error:"نوع العملية المطلوبة غير صالح."});
 try{
  const ctx=await authenticate(req,body.action);if(!ctx)return reply(401,{error:"انتهت الجلسة. أعد تسجيل الدخول إلى تطبيق المدرسة."});
  const {principal,scope,archive}=ctx;
  const actionDenial=academicActionDenial(principal,body.action);
  if(actionDenial==="general_admin_only"){
   return reply(403,{error:"هذه العملية الإدارية متاحة لمدير النظام العام فقط."});
  }
  if(actionDenial==="custom_read_only"){
   return reply(403,{error:"حساب المشرف/الزائر مخصص للاطلاع والتقارير ضمن نطاقه فقط."});
  }
  if(body.action==="assessment_seal_grade"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"تثبيت الأرشيف لمدير النظام العام فقط."});
   const period=String(body.period_id||""),grade=Number(body.grade),reason=String(body.reason||"").trim();
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(period)||![9,10,11,12].includes(grade)||reason.length<5||reason.length>500)return reply(400,{error:"حدد الفترة والصف وسبب التثبيت."});
   const {data,error}=await db.rpc("academic_assessment_seal_grade",{p_period:period,p_grade:grade,p_actor:principal.name,p_reason:reason});
   if(error||!data)return reply(409,{error:"لم يُثبت الأرشيف؛ يجب اعتماد جميع شعب الصف دون تعارض."});
   return reply(200,{seal_id:data});
  }
  if(body.action==="assessment_configure"||body.action==="assessment_readiness"||body.action==="assessment_approve"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"هذه العملية متاحة لمدير النظام العام فقط."});
   const period=String(body.period_id||""),cls=String(body.class_name||"");
   const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
   if(!uuid.test(period)||!scope.classes.includes(cls))return reply(400,{error:"حدد الفترة والشعبة الصحيحة."});
   if(body.action==="assessment_readiness"){
    const {data,error}=await db.rpc("academic_assessment_readiness",{p_period:period,p_class:cls});
    if(error)return reply(503,{error:"فحص اكتمال الشعبة غير متاح."});
    return reply(200,{readiness:data});
   }
   if(body.action==="assessment_approve"){
    const reason=String(body.reason||"").trim();
    if(reason.length<5||reason.length>500||!(/^[a-f0-9]{32}$/i.test(String(body.review_token||""))))return reply(400,{error:"حدّث نتيجة المراجعة واكتب سبب الاعتماد."});
    const {data,error}=await db.rpc("academic_assessment_approve",{p_period:period,p_class:cls,p_actor:principal.name,p_reason:reason,p_review_token:body.review_token});
    if(error||!data)return reply(409,{error:"تعذر اعتماد الشعبة؛ تحقق من اكتمالها وعدم وجود تعارض."});
    return reply(200,{approval_id:data});
   }
   const subject=String(body.subject_id||""),mode=String(body.mode||""),reason=String(body.reason||"").trim();
   if(!uuid.test(subject)||!["paired","full","excluded"].includes(mode)||reason.length<5||reason.length>500)return reply(400,{error:"حدد المادة ونمط التقييم والسبب."});
   const students=body.student_ids??null;
   if(students!==null&&(!Array.isArray(students)||students.length<1||students.length>1000||students.some((id:unknown)=>typeof id!=="number"||!Number.isSafeInteger(id)||id<=0)||new Set(students).size!==students.length))return reply(400,{error:"قائمة الطلاب الاختيارية غير صالحة."});
   const args={p_period:period,p_class:cls,p_subject:subject,p_mode:mode,p_reason:reason,p_actor:principal.name};
   const {data,error}=body.elective_capability===true?await db.rpc("academic_assessment_set_policy",{...args,p_students:students}):await db.rpc("academic_assessment_configure",args);
   if(error||data!==true)return reply(409,{error:"تعذر حفظ النمط؛ تحقق من الجدول الرسمي والكشوف النشطة والفترة."});
   return reply(200,{saved:true});
  }
  // Aggregate component statistics: no raw rows, no polling, exact pair scope.
  if(body.action==="component_mastery"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية الاطلاع على التحصيل الدراسي."});
   const period=String(body.period_id||"");
   const className=typeof body.class_name==="string"&&body.class_name.trim()?body.class_name.trim():null;
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(period))return reply(400,{error:"الفترة الدراسية غير صالحة."});
   if(className&&!principal.isGeneralAdmin&&!scope.classes.includes(className))return reply(403,{error:"الشعبة خارج نطاق صلاحياتك."});
   const grade=typeof body.grade==="string"?body.grade:null;
   const subject=typeof body.subject_name==="string"?body.subject_name:null;
   if(grade&&(!["9","10","11","12"].includes(grade)||(!principal.isGeneralAdmin&&!scope.isSchoolwideReader)))
    return reply(403,{error:"الصف خارج نطاق صلاحياتك."});
   if(subject&&!principal.isGeneralAdmin&&!scope.subjects.includes(subject))
    return reply(403,{error:"المادة خارج نطاق صلاحياتك."});
   const {data,error}=await db.rpc("academic_component_mastery",{p_period:period,p_class:className,p_pairs:principal.isGeneralAdmin?null:scope.classSubjects,p_grade:grade,p_subject:subject});
   if(error)return reply(503,{error:"تحليل الاختبار النهائي غير متاح بعد."});
   if(body.include_saved_groups===true){
    const {data:groups,error:groupError}=await db.rpc("academic_assessment_saved_groups",{p_period:period,p_class:className,p_pairs:principal.isGeneralAdmin?null:scope.classSubjects});
    if(groupError)return reply(503,{error:"تعذر عرض الكشوف المحفوظة."});
    return reply(200,{mastery:{...data,saved_groups:groups}});
   }
   return reply(200,{mastery:data});
  }
  if(body.action==="component_marks"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية الاطلاع على التحصيل الدراسي."});
   const period=String(body.period_id||""),className=String(body.class_name||"").trim(),subject=String(body.subject_name||"").trim();
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(period)||!className||!subject)
    return reply(400,{error:"حدد الفترة والشعبة والمادة."});
   if(!scope.classes.includes(className)||!scope.subjects.includes(subject)||
      (!principal.isGeneralAdmin&&!scope.classSubjects.includes(className+"\u001f"+subject)))
    return reply(403,{error:"الشعبة والمادة خارج نطاق صلاحياتك."});
   const {data,error}=await db.rpc("academic_component_marks",{p_period:period,p_class:className,p_subject:subject,p_pairs:principal.isGeneralAdmin?null:scope.classSubjects});
   if(error)throw error;
   return reply(200,{marks:data});
  }

  if(body.action==="component_manual_context"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"إدخال الدرجات اليدوي متاح لمدير النظام العام فقط."});
   const periodId=String(body.period_id||""),className=String(body.class_name||"").trim(),subjectId=String(body.subject_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId)||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(subjectId)||!className||!["continuous","final"].includes(String(body.kind||"continuous")))
    return reply(400,{error:"حدد الفترة والشعبة والمادة قبل تحميل سجل الطلاب."});
   const {data:period,error:periodError}=await db.schema("academic_performance").from("academic_periods")
    .select("id,academic_year_id,ends_on,status").eq("id",periodId).maybeSingle();
   if(periodError)throw periodError;
   if(!period)return reply(404,{error:"الفترة الدراسية غير موجودة."});
   if(["approved","archived"].includes(String(period.status)))return reply(409,{error:"الفترة معتمدة أو مؤرشفة ولا تقبل إدخالات جديدة."});
   const {data:schoolClass,error:classError}=await db.from("classes").select("name").eq("name",className).maybeSingle();
   if(classError)throw classError;
   if(!schoolClass)return reply(404,{error:"الشعبة غير موجودة في دليل المدرسة."});
   const {data:subject,error:subjectError}=await db.schema("academic_performance").from("academic_subjects")
    .select("id,name,aliases,is_active").eq("id",subjectId).maybeSingle();
   if(subjectError)throw subjectError;
   if(!subject||subject.is_active!==true)return reply(404,{error:"المادة غير موجودة أو غير مفعلة."});
   const {data:students,error:studentsError}=await db.from("students").select("id,student_name")
    .eq("class_name",className).order("student_name",{ascending:true}).order("id",{ascending:true}).limit(1000);
   if(studentsError)throw studentsError;
   const {data:teachers,error:teachersError}=await db.from("teachers").select("id,name")
    .eq("role","teacher").order("name",{ascending:true}).order("id",{ascending:true}).limit(500);
   if(teachersError)throw teachersError;
   const {data:year,error:yearError}=await db.schema("academic_performance").from("academic_years")
    .select("status,label").eq("id",period.academic_year_id).maybeSingle();
   if(yearError)throw yearError;
   let timetableVersionId:string|null=null;
   let timetableQuery=db.from("timetable_weekly_versions").select("id,version,activated_at");
   if(period.ends_on){
    timetableQuery=timetableQuery.in("status",["active","superseded"]).lt("activated_at",String(period.ends_on)+"T23:59:59.999Z");
   }else if(year?.status==="active"){
    timetableQuery=timetableQuery.eq("status","active");
   }else{
    timetableQuery=null as any;
   }
   if(timetableQuery){
    const {data:versions,error:versionError}=await timetableQuery.order("activated_at",{ascending:false}).order("version",{ascending:false}).limit(1);
    if(versionError)throw versionError;
    timetableVersionId=Array.isArray(versions)&&versions[0]?.id?String(versions[0].id):null;
   }
   const acceptedSubjects=new Set([subject.name,...(Array.isArray(subject.aliases)?subject.aliases:[])].map((value:any)=>String(value??"")));
   let cells:any[]=[];
   if(timetableVersionId){
    const {data:cellRows,error:cellsError}=await db.from("timetable_weekly_cells")
     .select("matched_teacher_name,subject,match_status,cell_status,class_sections")
     .eq("version_id",timetableVersionId).eq("match_status","matched").eq("cell_status","teaching")
     .contains("class_sections",[className]).limit(5000);
    if(cellsError)throw cellsError;
    cells=(Array.isArray(cellRows)?cellRows:[]).filter((cell:any)=>acceptedSubjects.has(String(cell.subject||"")));
   }
   const teacherByName=new Map<string,any[]>();
   for(const teacher of Array.isArray(teachers)?teachers:[]){
    const name=String(teacher.name||"");
    const matches=teacherByName.get(name)||[];
    matches.push(teacher);teacherByName.set(name,matches);
   }
   const matchedTeachers=[...new Set(cells.map((cell:any)=>String(cell.matched_teacher_name||"")).filter(Boolean))]
    .flatMap(name=>teacherByName.get(name)||[])
    .sort((a:any,b:any)=>String(a.name).localeCompare(String(b.name),"ar")||Number(a.id)-Number(b.id));
   const activeQuery=db.schema("academic_performance").from("academic_component_versions")
    .select("id,teacher_ids,source_kind,batch_number,created_at")
    .eq("period_id",periodId).eq("class_name",className).eq("subject_id",subjectId)
    .eq("kind",String(body.kind||"continuous")).is("withdrawn_at",null).is("superseded_at",null).limit(1);
   const {data:activeRows,error:activeError}=await activeQuery;
   if(activeError)throw activeError;
   const activeVersion=Array.isArray(activeRows)?activeRows[0]||null:null;
   let currentScores:Record<string,number>={};
   let batches:any[]=[];
   if(activeVersion){
    const {data:scoreRows,error:scoreError}=await db.schema("academic_performance").from("academic_component_scores")
     .select("student_id,score").eq("version_id",activeVersion.id);
    if(scoreError)throw scoreError;
    currentScores=Object.fromEntries((scoreRows||[]).map((row:any)=>[String(row.student_id),Number(row.score)]));
    const {data:batchRows,error:batchError}=await db.schema("academic_performance").from("academic_component_entry_batches")
     .select("id,batch_number,batch_label,rows_count,teacher_id,teacher_binding_source,created_by,created_at")
     .eq("period_id",periodId).eq("class_name",className).eq("subject_id",subjectId)
     .eq("kind",String(body.kind||"continuous")).order("batch_number",{ascending:false}).limit(30);
    if(batchError)throw batchError;
    batches=Array.isArray(batchRows)?batchRows:[];
   }
   return reply(200,{context:{
    period_id:periodId,period_status:period.status,period_label:(year?.label||"")+(period.status?" • "+period.status:""),
    class_name:className,subject_id:subjectId,subject_name:subject.name,kind:String(body.kind||"continuous"),
    timetable_version_id:timetableVersionId,students:Array.isArray(students)?students:[],
    teachers:Array.isArray(teachers)?teachers:[],matched_teachers:matchedTeachers,
    teacher_match_status:matchedTeachers.length===1?"exact":matchedTeachers.length>1?"ambiguous":"unmatched",
    active_version:activeVersion,current_scores:currentScores,batches,
    next_batch_number:(batches.reduce((max:number,row:any)=>Math.max(max,Number(row.batch_number)||0),0)+1)
   }});
  }
  if(body.action==="component_manual_save"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"حفظ الدرجات اليدوي متاح لمدير النظام العام فقط."});
   const periodId=String(body.period_id||""),className=String(body.class_name||"").trim(),subjectId=String(body.subject_id||"");
   const kind=String(body.kind||""),teacherId=Number(body.teacher_id),batchLabel=String(body.batch_label||"").trim();
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId)||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(subjectId)||
      !className||!["continuous","final"].includes(kind)||!Number.isSafeInteger(teacherId)||teacherId<1||
      batchLabel.length<1||batchLabel.length>120||!Array.isArray(body.rows)||body.rows.length<1||body.rows.length>1000)
    return reply(400,{error:"بيانات الدفعة أو الشعبة أو المادة أو المعلم غير مكتملة."});
   const maxScore=kind==="continuous"?40:60;
   const seen=new Set<string>();
   const rows:any[]=[];
   for(const source of body.rows){
    const studentId=Number(source?.student_id),score=strictComponentScore(source?.score,maxScore),sourceName=String(source?.source_name||"").normalize("NFKC").replace(/\s+/g," ").trim();
    if(!Number.isSafeInteger(studentId)||studentId<1||!sourceName||sourceName.length>240||
       score===null||seen.has(String(studentId)))
     return reply(400,{error:"يوجد طالب غير مربوط أو درجة خارج الحد أو تكرار في الصفوف. راجع الربط والدرجات."});
    seen.add(String(studentId));rows.push({student_id:studentId,source_name:sourceName,score});
   }
   rows.sort((a,b)=>a.student_id-b.student_id);
   const canonical=JSON.stringify({period_id:periodId,class_name:className,subject_id:subjectId,kind,teacher_id:teacherId,batch_label:batchLabel,rows});
   const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical));
   const batchSha=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
   const {data,error}=await db.rpc("academic_component_manual_save",{
    p_period:periodId,p_class:className,p_subject:subjectId,p_kind:kind,p_teacher_id:teacherId,
    p_rows:rows,p_batch_label:batchLabel,p_actor:principal.name,p_sha:batchSha
   });
   if(error){
    const message=String(error.message||"");
    if(message.includes("TEACHER_MISMATCH"))return reply(409,{error:"تغير إسناد المعلم في الجدول. أعد تحميل بيانات الشعبة واختر الربط الصحيح."});
    if(message.includes("STUDENT_CLASS_MISMATCH"))return reply(409,{error:"أحد الطلاب لا ينتمي إلى الشعبة المحددة. أعد تحميل قائمة الطلاب."});
    if(message.includes("DUPLICATE_STUDENT"))return reply(400,{error:"لا يمكن تكرار الطالب مرتين في الدفعة الواحدة."});
    if(message.includes("SCORE_RANGE"))return reply(400,{error:"توجد درجة تتجاوز الحد الأعلى للمكوّن المحدد."});
    if(message.includes("PERIOD_CLOSED"))return reply(409,{error:"الفترة معتمدة أو مؤرشفة ولا تقبل التعديل."});
    if(message.includes("TEACHER_UNKNOWN"))return reply(400,{error:"المعلم المختار غير موجود في دليل المعلمين."});
    throw error;
   }
   return reply(200,{ok:true,batch:data});
  }

  if(body.action==="component_student_grades"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"عرض درجات المكونات للتحكم اليدوي متاح لمدير النظام العام فقط."});
   const period=String(body.period_id||""),studentId=Number(body.student_id);
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(period)||
      !Number.isSafeInteger(studentId)||studentId<1)return reply(400,{error:"حدد الفترة والطالب بصورة صحيحة."});
   const {data,error}=await db.rpc("academic_component_student_grades",{p_period:period,p_student_id:studentId});
   if(error){
    if(String(error.message||"").includes("ACADEMIC_COMPONENT_STUDENT_UNKNOWN"))return reply(404,{error:"الطالب غير موجود في سجل المدرسة."});
    throw error;
   }
   return reply(200,{student_grades:data});
  }
  if(body.action==="component_correct_score"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"تصحيح درجات المكونات متاح لمدير النظام العام فقط."});
   const period=String(body.period_id||""),versionId=String(body.version_id||""),studentId=Number(body.student_id);
   const score=strictComponentScore(body.score,100),expected=body.expected_score===null?null:strictComponentScore(body.expected_score,100);
   const reason=String(body.reason||"").trim();
   const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
   if(!uuid.test(period)||!uuid.test(versionId)||!Number.isSafeInteger(studentId)||studentId<1||
      score===null||(body.expected_score!==null&&expected===null)||
      reason.length<5||reason.length>500)return reply(400,{error:"بيانات تصحيح الدرجة أو سبب التعديل غير مكتملة."});
   const canonical=JSON.stringify({period_id:period,version_id:versionId,student_id:studentId,expected_score:expected,score,reason});
   const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical));
   const sha=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
   const {data,error}=await db.rpc("academic_component_correct_score",{
    p_period:period,p_version:versionId,p_student_id:studentId,p_expected_score:expected,
    p_score:score,p_reason:reason,p_actor:principal.name,p_sha:sha
   });
   if(error){
    const message=String(error.message||"");
    if(message.includes("ACADEMIC_COMPONENT_SCORE_RANGE"))return reply(400,{error:"الدرجة تتجاوز الحد الأعلى لهذا المكوّن."});
    if(message.includes("ACADEMIC_COMPONENT_SCORE_STALE"))return reply(409,{error:"تغيرت الدرجة منذ تحميلها. حدّث سجل الطالب ثم أعد المحاولة."});
    if(message.includes("ACADEMIC_COMPONENT_VERSION_NOT_ACTIVE"))return reply(409,{error:"هذه نسخة قديمة من الكشف. حدّث سجل الطالب قبل تعديل الدرجة."});
    if(message.includes("ACADEMIC_COMPONENT_PERIOD_CLOSED"))return reply(409,{error:"الفترة معتمدة أو مؤرشفة ولا تقبل تعديل الدرجات."});
    if(message.includes("ACADEMIC_COMPONENT_STUDENT_CLASS_MISMATCH"))return reply(409,{error:"الطالب لا ينتمي إلى شعبة الكشف الحالي. لا يمكن إضافة درجة إليه في هذا الكشف."});
    if(message.includes("ACADEMIC_COMPONENT_STUDENT_UNKNOWN"))return reply(404,{error:"الطالب غير موجود في سجل المدرسة."});
    throw error;
   }
   return reply(200,{correction:data});
  }
  // Independent component archive; no legacy total import replacement.
  if(body.action==="component_save"||body.action==="component_list"||body.action==="component_withdraw"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"هذه العملية متاحة لمدير النظام العام فقط."});
   const period=String(body.period_id||"");
   if(!/^[0-9a-f-]{36}$/i.test(period))return reply(400,{error:"حدد الفترة الدراسية."});
   if(body.action==="component_list"){
    const {data,error}=await db.rpc("academic_component_list",{p_period:period});
    if(error)return reply(503,{error:"أرشيف درجات التقويم والاختبار غير متاح بعد."});
    return reply(200,{components:data});
   }
   if(body.action==="component_withdraw"){
    const {data,error}=await db.rpc("academic_component_withdraw",{p_id:body.version_id,p_period:period,p_class:body.class_name,p_subject:body.subject_id,p_kind:body.kind,p_reason:body.reason,p_actor:principal.name});
    if(error)return reply(409,{error:"تعذر سحب الكشف: تحقق من النطاق والسبب وحالة النسخة."});
    return reply(200,{id:data});
   }
   if(!file)return reply(400,{error:"أرفق ملف Excel الأصلي."});
   try{
    const bytes=new Uint8Array(await file.arrayBuffer());
    const component=await parsePortalWorkbook(bytes,file.name,String(body.kind||""));
    const validated=validateComponent(component,String(body.kind||""),Array.isArray(archive.academic_subjects)?archive.academic_subjects:[],scope.classes);
    const periodRecord=(Array.isArray(archive.academic_periods)?archive.academic_periods:[]).find((p:any)=>p.id===period);
    const year=(Array.isArray(archive.academic_years)?archive.academic_years:[]).find((y:any)=>y.id===periodRecord?.academic_year_id);
    if(!periodRecord||!year)return reply(400,{error:"تعذر تحديد الفترة الدراسية."});
    if(component?.semester&&!((periodRecord.term_code==="first"&&/الأول|الاول/.test(component.semester))||(periodRecord.term_code==="second"&&/الثاني/.test(component.semester))))return reply(409,{error:"الفصل في الكشف غير مطابق للفترة المختارة."});
    if(component?.academicYear&&component.academicYear!==year.label)return reply(409,{error:"العام في الكشف غير مطابق للفترة المختارة."});
    const digest=await crypto.subtle.digest("SHA-256",bytes);
    const checksum=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
    // Random object key, no user-controlled path and no overwrite. The private bucket
    // already used by official imports retains the original even after withdrawal.
    const extension=file.name.toLowerCase().endsWith(".xlsx")?"xlsx":"xls";
    const storagePath="components/"+period+"/"+crypto.randomUUID()+"."+extension;
    const mime=extension==="xlsx"?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"application/vnd.ms-excel";
    const {error:uploadError}=await db.storage.from("academic-results-source").upload(storagePath,bytes,{contentType:mime,upsert:false});
    if(uploadError)return reply(503,{error:"تعذر حفظ ملف Excel الأصلي في الأرشيف الخاص."});
    const {data,error}=await db.rpc("academic_component_save",{p_period:period,p_class:validated.className,p_subject:validated.subjectId,p_kind:validated.kind,p_sha:checksum,p_file:file.name,p_rows:validated.rows,p_actor:principal.name,p_storage_path:storagePath});
    if(error){
     // A definite database rejection rolls back the insert. For transport/unknown
     // failures retain the object to avoid deleting a potentially committed source.
     if(error.code==="P0001"||error.code==="23505"||error.code==="23514"||error.code==="23503")await db.storage.from("academic-results-source").remove([storagePath]);
     return reply(409,{error:"لم يُؤكد حفظ الكشف. تحقق من المطابقة أو التكرار أو جاهزية الأرشيف."});
    }
    if(!record(data)||typeof data.id!=="string"||typeof data.storage_path!=="string")return reply(503,{error:"تعذر تأكيد الأرشفة؛ أعد عرض الكشوف المحفوظة."});
    // Idempotent retry: discard only this request's unused random object.
    if(data.storage_path!==storagePath)await db.storage.from("academic-results-source").remove([storagePath]);
    return reply(200,{id:data.id});
   }catch(error){const detail=componentErrorMessage(error);return reply(400,{error:detail.message,code:detail.code});}
  }
  if(body.action==="scope_options"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"عرض خيارات نطاق التحصيل متاح لمدير النظام العام فقط."});
   const teacherName=String(body.teacher_name||"").trim();
   const {data,error}=await db.rpc("academic_performance_get_current_timetable_pairs");
   if(error)throw error;
   let assignedSubjects:string[]=[];
   if(teacherName){
    let teacherCategory="";
    let departmentSubjects:string[]=[];
    if(teacherName){
     const {data:teacher,error:teacherError}=await db.from("teachers").select("id,name,role,permissions").eq("name",teacherName).maybeSingle();
     if(teacherError)throw teacherError;
     if(!teacher||teacher.role!=="teacher")return reply(404,{error:"المعلم المحدد غير موجود في دليل المدرسة."});
     teacherCategory=String(teacher.permissions?.category||"").trim();
     const {data:assigned,error:assignedError}=await db.rpc("academic_performance_get_teacher_read_scope",{
      p_teacher_name:teacherName,p_scope_mode:"assigned",p_extra_class_subjects:[]
     });
     if(assignedError)throw assignedError;
     assignedSubjects=stringArray(record(assigned)?assigned.subjects:[]);
     if(teacherCategory){
      const {data:department,error:departmentError}=await db.rpc("academic_performance_get_department_subject_names",{p_category:teacherCategory});
      if(departmentError){
       if(departmentError.code!=="PGRST202")throw departmentError;
      }else departmentSubjects=stringArray(department);
     }
    }
    return reply(200,{options:record(data)?data:{options:[]},assigned_subjects:assignedSubjects,
     teacher_category:teacherCategory,department_subjects:departmentSubjects});
   }
   return reply(200,{options:record(data)?data:{options:[]},assigned_subjects:[],teacher_category:"",department_subjects:[]});
  }
  if(body.action==="subject_sync"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"مزامنة المواد من الجدول متاحة لمدير النظام العام فقط."});
   const {data,error}=await db.rpc("academic_performance_sync_subjects_from_timetable");
   if(error)throw error;
   return reply(200,{sync:data});
  }
  if(body.action==="subject_create"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"إضافة المواد متاحة لمدير النظام العام فقط."});
   const name=String(body.name||"").trim();
   const aliases=stringArray(body.aliases);
   if(name.length<2||name.length>160)return reply(400,{error:"اسم المادة غير صالح."});
   if(aliases.length>30)return reply(400,{error:"الحد الأقصى ثلاثون اسماً بديلاً للمادة."});
   const {data,error}=await db.rpc("academic_performance_create_subject",{
    p_name:name,p_aliases:aliases,p_actor:principal.name
   });
   if(error)throw error;
   return reply(200,{subject:data});
  }
  if(body.action==="teacher_access_list"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"إدارة صلاحيات التحصيل متاحة لمدير النظام العام فقط."});
   const {data,error}=await db.rpc("academic_performance_list_teacher_access");
   if(error)throw error;
   return reply(200,record(data)?data:{teachers:[]});
  }
  if(body.action==="teacher_access_update"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"لا تملك صلاحية تعديل صلاحيات التحصيل."});
   const teacherId=Number(body.teacher_id);
   if(!Number.isSafeInteger(teacherId)||teacherId<=0)return reply(400,{error:"معرّف المعلم غير صالح."});
   const canView=body.can_view===true,canImport=body.can_import===true,canApprove=body.can_approve===true;
   const isSubjectLeader=body.is_subject_leader===true,isSupervisor=body.is_supervisor===true;
   const allowedSubjects=stringArray(body.allowed_subject_names);
   const allowedClasses=stringArray(body.allowed_class_names);
   const allowedPairs=stringArray(body.allowed_class_subjects);
   if(canImport||canApprove)return reply(400,{error:"الاستيراد والاعتماد مخصصان لمدير النظام العام ولا يمكن منحهما عبر صلاحيات المستفيد."});
   if(isSubjectLeader)return reply(400,{error:"نطاق المعلم الأول يُحدد من صلاحيات الاطلاع أو من تفويض الاطلاع المدرسي الشامل، ولا ينشئ صلاحية إدارة."});
   if(isSupervisor&&(!canView||canImport||canApprove||isSubjectLeader||!allowedClasses.length||!allowedSubjects.length||!allowedPairs.length))
    return reply(400,{error:"صلاحية المشرف تتطلب نطاقاً محدداً للصفوف والمواد، وهي للقراءة فقط."});
   if(!isSupervisor&&(allowedClasses.length||allowedPairs.length))return reply(400,{error:"نطاق الشعب الخاص بالمشرف لا يطبق على حساب المعلم."});
   const {data,error}=await db.rpc("academic_performance_set_teacher_access",{
    p_teacher_id:teacherId,p_can_view:canView,p_can_import:canImport,p_can_approve:canApprove,
    p_is_subject_leader:isSubjectLeader,p_is_supervisor:isSupervisor,
    p_allowed_subject_names:allowedSubjects,p_allowed_class_names:allowedClasses,
    p_allowed_class_subjects:allowedPairs,p_actor:principal.name
   });
   if(error)throw error;
   return reply(200,{access:data});
  }
  if(body.action==="bootstrap"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية دخول منظومة التحصيل الدراسي."});
   const subjects=(Array.isArray(archive.academic_subjects)?archive.academic_subjects:[])
    .filter((s:any)=>principal.isGeneralAdmin||scope.subjects.includes(String(s?.name||"")));
   const {data:assessmentCapability}=await db.rpc("academic_assessment_capability");
   const {data:approvalCapability}=assessmentCapability===true?await db.rpc("academic_assessment_approval_capability"):{data:false};
   const {data:historyCapability}=approvalCapability===true?await db.rpc("academic_assessment_history_capability"):{data:false};
   return reply(200,{principal:{type:principal.type,name:principal.name,is_general_admin:principal.isGeneralAdmin},capabilities:{
    can_view_assessment_unification:assessmentCapability===true,can_view_assessment_approval:approvalCapability===true,can_view_assessment_history:historyCapability===true,
    can_view:scope.canView,can_import:scope.canImport,can_approve:scope.canApprove,
    can_manage_access:scope.canManageAccess,can_view_schoolwide:scope.isSchoolwideReader,can_view_subject_wide:scope.isSubjectWideReader,
    can_view_grade_toppers:deriveAcademicOutputCapabilities(principal,scope,principal.permissions).canViewGradeToppers,
    can_print_grade_toppers:deriveAcademicOutputCapabilities(principal,scope,principal.permissions).canPrintGradeToppers,
    can_print_reports:deriveAcademicOutputCapabilities(principal,scope,principal.permissions).canPrintReports,
    can_issue_subject_certificates:deriveAcademicOutputCapabilities(principal,scope,principal.permissions).canIssueSubjectCertificates,
    can_view_component_mastery:scope.canView,can_view_component_marks:scope.canView,can_manage_component_measurements:principal.isGeneralAdmin,can_manage_component_archive:principal.isGeneralAdmin
   },scope:{classes:scope.classes,subjects:scope.subjects,class_subjects:scope.classSubjects,certificate_class_subjects:scope.certificateClassSubjects},archive:{
    academic_years:archive.academic_years||[],academic_periods:archive.academic_periods||[],
    academic_subjects:subjects,school_classes:scope.classes.map(name=>({name})),
    active_timetable:principal.type==="custom"?null:(archive.active_timetable||null)
   }});
  }
  if(body.action==="roster"){
   const className=String(body.class_name||"").trim();
   if(!className||className.length>120)return reply(400,{error:"رمز الشعبة غير صالح."});
   if(!canReadAcademicClass(scope,className))return reply(403,{error:"الشعبة خارج نطاق صلاحياتك."});
   const {data,error}=await db.from("students").select("id,student_name,class_name").eq("class_name",className).order("student_name",{ascending:true}).range(0,499);
   if(error)throw error;
   return reply(200,{class_name:className,students:data||[]});
  }
  if(body.action==="report_list"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية عرض أرشيف التقارير."});
   const periodId=String(body.period_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId))return reply(400,{error:"الفترة الدراسية غير صالحة."});
   const {data,error}=await db.rpc("academic_performance_list_reports",{
    p_period_id:periodId,p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_allowed_class_subjects:principal.isGeneralAdmin?null:scope.classSubjects,p_is_general_admin:principal.isGeneralAdmin
   });
   if(error)throw error;
   return reply(200,{reports:data||[]});
  }
  if(body.action==="report_get"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية عرض التقرير."});
   const reportId=String(body.report_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reportId))return reply(400,{error:"معرّف التقرير غير صالح."});
   const version=body.version==null?null:Number(body.version);
   const {data,error}=await db.rpc("academic_performance_get_report_snapshot",{
    p_report_id:reportId,p_version_number:version!==null&&Number.isInteger(version)&&version>0?version:null,
    p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_allowed_class_subjects:principal.isGeneralAdmin?null:scope.classSubjects,p_is_general_admin:principal.isGeneralAdmin
   });
   if(error)throw error;
   return reply(200,{saved_report:data});
  }
  if(body.action==="report_save"){
   if(!scope.canApprove&&!principal.isGeneralAdmin)return reply(403,{error:"حفظ نسخة رسمية من التقرير يتطلب صلاحية الاعتماد."});
   const periodId=String(body.period_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId))return reply(400,{error:"الفترة الدراسية غير صالحة."});
   const periodIds=Array.isArray(body.source_period_ids)?body.source_period_ids.map(String):[periodId];
   if(periodIds.length<1||periodIds.length>12||new Set(periodIds).size!==periodIds.length||
      periodIds.some(id=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)))
    return reply(400,{error:"الفترات المرجعية للتقرير غير صالحة."});
   const scopeType=String(body.scope_type||""),scopeKey=String(body.scope_key||"").trim();
   if(!principal.isGeneralAdmin&&!((scopeType==="class"&&scope.classes.includes(scopeKey))||(scopeType==="subject"&&scope.subjects.includes(scopeKey))))
    return reply(403,{error:"نطاق التقرير خارج صلاحياتك."});
   if(scopeType==="student"&&!/^\d{1,18}$/.test(scopeKey))return reply(400,{error:"معرّف الطالب غير صالح."});
   if(scopeType==="grade"&&!["9","10","11","12"].includes(scopeKey))return reply(400,{error:"الصف المحدد للتقرير غير صالح."});
   if(scopeType==="school"&&scopeKey!=="school")return reply(400,{error:"نطاق التقرير المدرسي غير صالح."});
   const reportId=body.report_id?String(body.report_id):null;
   if(reportId&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reportId))return reply(400,{error:"معرّف التقرير غير صالح."});
   if(body.report_type==="final_exam_mastery"){
    if(!principal.isGeneralAdmin)return reply(403,{error:"حفظ كشف الاختبار النهائي متاح لمدير النظام العام فقط."});
    if(periodIds.length!==1||periodIds[0]!==periodId||!["school","grade","class","subject"].includes(scopeType)||
       !record(body.snapshot)||!record(body.snapshot.mastery_preview))return reply(400,{error:"أعد إنشاء كشف الاختبار النهائي أولاً."});
    const {data,error}=await db.rpc("academic_component_save_mastery_report",{
     p_report:reportId,p_period:periodId,p_scope:scopeType,p_key:scopeKey,p_expected:body.snapshot.mastery_preview,p_actor:principal.name
    });
    if(error){
     if(error.message?.includes("ACADEMIC_COMPONENT_REPORT_STALE"))return reply(409,{error:"تغيرت مصادر الاختبار النهائي. أعد إنشاء الكشف قبل حفظه."});
     if(error.message?.includes("ACADEMIC_COMPONENT_REPORT_NO_SOURCE"))return reply(400,{error:"لا توجد درجات اختبار نهائي لحفظ الكشف."});
     throw error;
    }
    return reply(200,{saved_report:data});
   }
   const {data,error}=await db.rpc("academic_performance_save_report_snapshot",{
    p_report_id:reportId,p_period_id:periodId,p_source_period_ids:periodIds,
    p_report_type:String(body.report_type||""),p_scope_type:scopeType,p_scope_key:scopeKey,
    p_title:String(body.title||""),p_snapshot:record(body.snapshot)?body.snapshot:{},
    p_source_metadata:record(body.source_metadata)?body.source_metadata:{},
    p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_allowed_class_subjects:principal.isGeneralAdmin?null:scope.classSubjects,
    p_is_general_admin:principal.isGeneralAdmin,p_actor:principal.name
   });
   if(error)throw error;
   return reply(200,{saved_report:data});
  }
  if(body.action==="component_plan_measure"||body.action==="component_plan_measurements"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"حفظ وعرض قياسات الأثر الموثقة متاح لمدير النظام العام فقط."});
   const planId=String(body.plan_id||"");
   const isUuid=(value:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
   if(!isUuid(planId))return reply(400,{error:"معرّف الخطة غير صالح."});
   if(body.action==="component_plan_measurements"){
    const {data,error}=await db.rpc("academic_component_plan_measurements",{p_plan:planId});
    if(error)throw error;
    return reply(200,{measurements:data||[]});
   }
   const periodId=String(body.period_id||"");
   if(!isUuid(periodId)||!record(body.expected))return reply(400,{error:"اختر فترة القياس واعرض النتيجة قبل الحفظ."});
   const {data,error}=await db.rpc("academic_component_measure_plan",{p_plan:planId,p_period:periodId,p_expected:body.expected,p_actor:principal.name});
   if(error){
    if(error.message?.includes("ACADEMIC_COMPONENT_PLAN_STALE"))return reply(409,{error:"تغيرت درجات الاختبار النهائي؛ أعد القياس قبل حفظه."});
    if(error.message?.includes("ACADEMIC_COMPONENT_PLAN_NOT_APPROVED"))return reply(400,{error:"اعتمد الخطة قبل حفظ قياس الأثر."});
    if(error.message?.includes("ACADEMIC_COMPONENT_PLAN_PERIOD_ORDER"))return reply(400,{error:"فترة القياس يجب أن تكون لاحقة لخط الأساس."});
    throw error;
   }
   return reply(200,{measurement:data});
  }
  if(body.action==="plan_list"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية عرض خطط التحسين."});
   const periodId=String(body.period_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId))return reply(400,{error:"الفترة الدراسية غير صالحة."});
   const {data,error}=await db.rpc("academic_performance_list_improvement_plans_scoped",{
    p_period_id:periodId,p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_allowed_class_subjects:principal.isGeneralAdmin?null:scope.classSubjects,
    p_is_schoolwide_reader:principal.isGeneralAdmin||scope.isSchoolwideReader
   });
   if(error)throw error;
   const availablePlans=Array.isArray(data?.plans)?data.plans:[];
   const plans=principal.isGeneralAdmin?availablePlans:availablePlans.filter((plan:any)=>
    ["approved","in_progress","completed"].includes(String(plan?.status||"")));
   return reply(200,{plans:principal.isGeneralAdmin||scope.isSchoolwideReader?plans:plans.map((plan:any)=>{
    const baseline={...plan.baseline_snapshot};delete baseline.final_exam_mastery;
    const target={...plan.target_snapshot};delete target.target_final_exam_mastery_pct;
    return {...plan,baseline_snapshot:baseline,target_snapshot:target};
   })});
  }
  if(body.action==="plan_save"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"إنشاء خطط التحسين متاح لمدير النظام العام فقط."});
   const scopeType=String(body.scope_type||""),scopeKey=String(body.scope_key||"").trim();
   if(!principal.isGeneralAdmin&&!((scopeType==="class"&&scope.classes.includes(scopeKey))||(scopeType==="subject"&&scope.subjects.includes(scopeKey))))
    return reply(403,{error:"نطاق الخطة خارج صلاحياتك."});
   const periodId=String(body.period_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId))return reply(400,{error:"الفترة الدراسية غير صالحة."});
   const planId=body.plan_id?String(body.plan_id):null;
   if(planId&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(planId))return reply(400,{error:"معرّف الخطة غير صالح."});
   if(Array.isArray(body.actions)&&body.actions.length>20)return reply(400,{error:"الحد الأقصى عشرون إجراءً لكل خطة."});
   const actions=Array.isArray(body.actions)?body.actions:[];
   const baseline={...(record(body.baseline_snapshot)?body.baseline_snapshot:{})};
   const target={...(record(body.target_snapshot)?body.target_snapshot:{})};
   // Never trust client-supplied component evidence. Capture it from the current archive.
   delete baseline.final_exam_mastery;
   if(target.target_final_exam_mastery_pct!=null){
    const pct=target.target_final_exam_mastery_pct;
    if(typeof pct!=="number"||!Number.isFinite(pct)||pct<0||pct>100)
     return reply(400,{error:"مستهدف نسبة الإتقان في الاختبار النهائي غير صالح."});
    if(!["school","grade","class","subject"].includes(scopeType)||
       (scopeType==="school"&&scopeKey!=="school")||
       (scopeType==="grade"&&!["9","10","11","12"].includes(scopeKey))||
       (scopeType==="class"&&!scope.classes.includes(scopeKey))||
       (scopeType==="subject"&&!scope.subjects.includes(scopeKey)))
     return reply(400,{error:"نطاق الخطة غير صالح."});
    const {data:mastery,error:masteryError}=await db.rpc("academic_component_mastery",{
     p_period:periodId,p_class:scopeType==="class"?scopeKey:null,p_pairs:null,
     p_grade:scopeType==="grade"?scopeKey:null,p_subject:scopeType==="subject"?scopeKey:null});
    if(masteryError||!mastery?.tested_count)return reply(400,{error:"لا توجد درجات اختبار نهائي لحفظ خط الأساس في هذا النطاق."});
    baseline.final_exam_mastery={...mastery,period_id:periodId,threshold:45,max_score:60};
   }
   const {data,error}=await db.rpc("academic_performance_save_improvement_plan",{
    p_plan_id:planId,p_period_id:periodId,p_scope_type:scopeType,p_scope_key:scopeKey,
    p_title:String(body.title||""),p_focus_area:String(body.focus_area||""),
    p_baseline_snapshot:baseline,
    p_target_snapshot:target,
    p_actions:actions,p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_is_general_admin:principal.isGeneralAdmin,p_actor:principal.name
   });
   if(error)throw error;
   return reply(200,{plan:data});
  }
  if(body.action==="plan_approve"){
   if(!scope.canApprove&&!principal.isGeneralAdmin)return reply(403,{error:"اعتماد خطط التحسين يتطلب صلاحية الاعتماد."});
   const planId=String(body.plan_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(planId))return reply(400,{error:"معرّف الخطة غير صالح."});
   const {data,error}=await db.rpc("academic_performance_transition_improvement_plan",{
    p_plan_id:planId,p_new_status:String(body.status||"approved"),
    p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_is_general_admin:principal.isGeneralAdmin,p_actor:principal.name
   });
   if(error)throw error;
   return reply(200,{plan:data});
  }
  if(body.action==="plan_action_update"){
   if(!scope.canApprove&&!principal.isGeneralAdmin)return reply(403,{error:"تحديث إجراءات الخطة يتطلب صلاحية الاعتماد."});
   const actionId=String(body.action_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(actionId))return reply(400,{error:"معرّف الإجراء غير صالح."});
   const {data,error}=await db.rpc("academic_performance_update_plan_action",{
    p_action_id:actionId,p_status:String(body.status||"pending"),p_result_note:String(body.result_note||""),
    p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_is_general_admin:principal.isGeneralAdmin,p_actor:principal.name
   });
   if(error)throw error;
   return reply(200,{action:data});
  }
  if(body.action==="plan_evidence_add"){
   if(!scope.canApprove&&!principal.isGeneralAdmin)return reply(403,{error:"توثيق أدلة الخطة يتطلب صلاحية الاعتماد."});
   const actionId=String(body.action_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(actionId))return reply(400,{error:"معرّف الإجراء غير صالح."});
   const {data,error}=await db.rpc("academic_performance_add_plan_evidence",{
    p_action_id:actionId,p_evidence_type:String(body.evidence_type||""),
    p_evidence_note:String(body.evidence_note||""),
    p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_is_general_admin:principal.isGeneralAdmin,p_actor:principal.name
   });
   if(error)throw error;
   return reply(200,{evidence:data});
  }
  if(body.action==="period_comparison"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية مقارنة التحصيل الدراسي."});
   const periodIds=Array.isArray(body.period_ids)?body.period_ids.map(String):[];
   if(periodIds.length<2||periodIds.length>4||new Set(periodIds).size!==periodIds.length||
      periodIds.some(id=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)))
    return reply(400,{error:"اختر فترتين إلى أربع فترات مختلفة وصحيحة للمقارنة."});
   const className=typeof body.class_name==="string"&&body.class_name.trim()?body.class_name.trim():null;
   const subjectName=typeof body.subject_name==="string"&&body.subject_name.trim()?body.subject_name.trim():null;
   const gradePrefix=typeof body.grade_prefix==="string"&&body.grade_prefix.trim()?body.grade_prefix.trim():null;
   if(gradePrefix&&(!scope.isSchoolwideReader||!["9","10","11","12"].includes(gradePrefix)))return reply(403,{error:"مقارنة الصف الدراسي تتطلب نطاق الاطلاع المدرسي الشامل."});
   if(className&&gradePrefix)return reply(400,{error:"حدد الشعبة أو الصف، وليس كليهما."});
   if(className&&!principal.isGeneralAdmin&&!scope.classes.includes(className))return reply(403,{error:"الشعبة خارج نطاق صلاحياتك."});
   if(subjectName&&!principal.isGeneralAdmin&&!scope.subjects.includes(subjectName))return reply(403,{error:"المادة خارج نطاق صلاحياتك."});
   if(className&&subjectName&&!principal.isGeneralAdmin&&!scope.classSubjects.includes(className+"\u001f"+subjectName))return reply(403,{error:"تكليف المادة في الشعبة خارج نطاق صلاحياتك."});
   const args={
    p_period_ids:periodIds,p_class_name:className,p_subject_name:subjectName,p_grade_prefix:gradePrefix,
    p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_allowed_class_subjects:principal.isGeneralAdmin?null:scope.classSubjects
   };
   let {data,error}=await db.rpc("academic_assessment_get_period_comparison",args);
   if(error?.code==="PGRST202")({data,error}=await db.rpc("academic_performance_get_period_comparison",args));
   if(error)throw error;
   return reply(200,{comparison:data});
  }
  if(body.action==="period_analytics"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية تحليل التحصيل الدراسي."});
   const periodId=String(body.period_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId))return reply(400,{error:"الفترة الدراسية غير صالحة."});
   const className=typeof body.class_name==="string"&&body.class_name.trim()?body.class_name.trim():null;
   if(className&&!principal.isGeneralAdmin&&!scope.classes.includes(className))return reply(403,{error:"الشعبة خارج نطاق صلاحياتك."});
   const args={
    p_period_id:periodId,p_class_name:className,
    p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_allowed_class_subjects:principal.isGeneralAdmin?null:scope.classSubjects
   }; 
   let {data,error}=await db.rpc("academic_assessment_get_period_analytics",args);
   if(error?.code==="PGRST202")({data,error}=await db.rpc("academic_performance_get_period_analytics",args));
   if(error)throw error;
   return reply(200,{analytics:data});
  }
  if(body.action==="subject_merit_students"){
   const period=String(body.period_id||""),className=String(body.class_name||"").trim(),subjectName=String(body.subject_name||"").trim();
   const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
   if(!uuid.test(period)||!className||!subjectName||className.length>120||subjectName.length>160)return reply(400,{error:"حدد الفترة والشعبة والمادة بصورة صحيحة."});
   if(!canIssueAcademicSubjectCertificateForPair(principal,scope,principal.permissions,className,subjectName,scope.certificateClassSubjects)){
    return reply(403,{error:"لا تملك صلاحية إصدار شهادات هذه المادة أو أن الشعبة خارج نطاقك."});
   }
   const {data:subjectRows,error:subjectError}=await db.schema("academic_performance").from("academic_subjects")
    .select("id,name,aliases").eq("is_active",true).limit(500);
   if(subjectError)throw subjectError;
   const subjectMatches=(subjectRows||[]).filter((item:any)=>
    [item.name,...(Array.isArray(item.aliases)?item.aliases:[])].some((value:unknown)=>normalizeSubjectKey(value)===normalizeSubjectKey(subjectName)));
   const uniqueSubjects=[...new Map(subjectMatches.map((item:any)=>[String(item.id),item])).values()];
   if(uniqueSubjects.length!==1)return reply(404,{error:"تعذر تحديد مادة واحدة مؤكدة من دليل المواد لهذا النطاق."});
   const subject=uniqueSubjects[0];
   const {data,error}=await db.rpc("academic_assessment_get_subject_merits",{
    p_period:period,p_class:className,p_subject:subject.id
   });
   if(error){
    if(error.code==="PGRST202")return reply(503,{error:"خدمة شهادات التفوق في المادة لم تُفعّل على قاعدة البيانات بعد."});
    throw error;
   }
   if(!record(data))return reply(503,{error:"تعذر التحقق من نتائج المادة المعتمدة."});
   return reply(200,{merits:data});
  }
  if(body.action==="grade_toppers"){
   const outputs=deriveAcademicOutputCapabilities(principal,scope,principal.permissions);
   if(!scope.canView||!outputs.canViewGradeToppers){
    return reply(403,{error:"لا تملك صلاحية الاطلاع على أوائل المدرسة."});
   }
   const periodId=String(body.period_id||"");
   const grade=Number(body.grade);
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId))
    return reply(400,{error:"الفترة الدراسية غير صالحة."});
   if(![9,10,11,12].includes(grade))
    return reply(400,{error:"اختر الصف التاسع أو العاشر أو الحادي عشر أو الثاني عشر."});
   const studentId=body.student_id==null||body.student_id===""?null:Number(body.student_id);
   if(studentId!==null&&(!Number.isSafeInteger(studentId)||studentId<=0))
    return reply(400,{error:"معرّف الطالب غير صالح."});
    if(studentId!==null&&!outputs.canPrintGradeToppers)
     return reply(403,{error:"لا تملك صلاحية عرض تفاصيل شهادات أوائل المدرسة."});
   const offset=Number.isSafeInteger(Number(body.offset))?Math.max(0,Number(body.offset)):0;
   const limit=Number.isSafeInteger(Number(body.limit))?Math.min(200,Math.max(1,Number(body.limit))):100;
   const className=body.class_name==null||body.class_name===""?null:String(body.class_name);
   if(className&&!scope.classes.includes(className))return reply(403,{error:"الشعبة خارج نطاق الاطلاع."});
   const studentIds=body.student_ids??null;
   if(studentIds!==null&&(!Array.isArray(studentIds)||studentIds.length<1||studentIds.length>200||studentIds.some((v:unknown)=>typeof v!=="number"||!Number.isSafeInteger(v)||v<=0)||new Set(studentIds).size!==studentIds.length))return reply(400,{error:"قائمة الشهادات غير صالحة."});
   if(studentIds!==null&&!outputs.canPrintGradeToppers){
    return reply(403,{error:"لديك صلاحية عرض قائمة الأوائل فقط، ولا تملك صلاحية إصدار أو طباعة شهاداتهم."});
   }
   let {data,error}=await db.rpc("academic_assessment_get_toppers",{p_period:periodId,p_grade:grade,p_class:className,p_student:studentId,p_offset:offset,p_limit:limit,p_students:studentIds});
   // Compatibility only when the new RPC is genuinely missing; never on a partial result or internal failure.
   if(error?.code==="PGRST202"&&!className&&!studentIds&&body.unified!==true){
    ({data,error}=await db.rpc("academic_performance_get_grade_toppers",{p_period_id:periodId,p_grade:grade,p_student_id:studentId,p_offset:offset,p_limit:limit}));
   }
   if(error)throw error;
   if(!record(data))throw new Error("تعذر بناء قائمة أوائل الصف من النتائج المعتمدة.");
   if(data.status==="period_not_found")return reply(404,{error:"الفترة الدراسية غير موجودة."});
   if(studentId!==null&&!record(data.student_detail))
    return reply(404,{error:"لا يوجد سجل لهذا الطالب ضمن نتائج الصف المحدد."});
   return reply(200,{toppers:data});
  }
  if(body.action==="student_timeline"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية عرض السجل الأكاديمي."});
   const studentId=Number(body.student_id);
   if(!Number.isSafeInteger(studentId)||studentId<=0)return reply(400,{error:"معرّف الطالب غير صالح."});
   const classes=principal.isGeneralAdmin?null:scope.classes;
   const subjects=principal.isGeneralAdmin?null:scope.subjects;
   if(!principal.isGeneralAdmin&&(!classes||!classes.length))return reply(403,{error:"لا يوجد نطاق شعب مخول لعرض السجل."});
   const args={
    p_student_id:studentId,p_allowed_class_names:classes,p_allowed_subject_names:subjects,
    p_allowed_class_subjects:principal.isGeneralAdmin?null:scope.classSubjects,
    p_include_superseded:principal.isGeneralAdmin&&body.include_versions===true,p_offset:Number.isSafeInteger(Number(body.offset))?Math.max(0,Number(body.offset)):0,
    p_limit:Number.isSafeInteger(Number(body.limit))?Math.min(500,Math.max(1,Number(body.limit))):100
   };
   let {data,error}=await db.rpc("academic_assessment_get_student_timeline",args);
   if(error?.code==="PGRST202")({data,error}=await db.rpc("academic_performance_get_student_timeline",args));
   if(error)throw error;
   if(!record(data)||!Array.isArray(data.records)||data.records.length===0){
    return reply(404,{error:"لا يوجد سجل أكاديمي لهذا الطالب ضمن نطاق صلاحياتك."});
   }
   return reply(200,{timeline:data});
  }
  if(body.action==="resolve_student_match"){
   if(!principal.isGeneralAdmin&&!scope.canImport&&!scope.canApprove){
    return reply(403,{error:"لا تملك صلاحية حل حالات مطابقة الطلاب."});
   }
   const resultId=String(body.result_id||"");
   const studentId=Number(body.student_id);
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(resultId)||
      !Number.isSafeInteger(studentId)||studentId<=0){
    return reply(400,{error:"بيانات ربط الطالب غير صالحة."});
   }
   const {data:resultContext,error:contextError}=await db.rpc("academic_performance_get_result_context",{p_result_id:resultId});
   if(contextError)throw contextError;
   if(!record(resultContext)||typeof resultContext.class_name!=="string"){
    return reply(404,{error:"سجل النتيجة غير موجود."});
   }
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,resultContext.class_name,resultContext.subject_name)){
    return reply(403,{error:"كشف المادة والشعبة خارج نطاق صلاحياتك."});
   }
   const {data:student,error:studentError}=await db.from("students")
    .select("id,student_name,class_name").eq("id",studentId).maybeSingle();
   if(studentError)throw studentError;
   if(!student)return reply(404,{error:"الطالب المحدد غير موجود في دليل المدرسة."});
   if(!principal.isGeneralAdmin&&student.class_name!==resultContext.class_name){
    return reply(403,{error:"ربط سجل تاريخي بطالب انتقل إلى شعبة أخرى يتطلب مراجعة مدير النظام."});
   }
   const {data,error}=await db.rpc("academic_performance_resolve_result_match",{
    p_result_id:resultId,p_student_id:studentId,p_actor:principal.name,
    p_confirm_identity_change:principal.isGeneralAdmin&&body.confirm_identity_change===true
   });
   if(error){
    const code=String(error.message||"");
    const safe=code.includes("ACADEMIC_STUDENT_FULL_NAME_MISMATCH")
     ?"اسم الطالب في الكشف يختلف عن الاسم الحالي في دليل المدرسة. يلزم تأكيد صريح بأنه الطالب نفسه."
     :code.includes("ACADEMIC_STUDENT_LINK_CONFLICT")
      ?"هذا الاسم التاريخي مرتبط مسبقاً بطالب آخر. أوقف الربط وراجع السجل."
      :"تعذر حفظ ربط الطالب. لم يتم تأكيد التعديل.";
    return reply(/NOT_FOUND/.test(code)?404:/MISMATCH|CONFLICT|INVALID/.test(code)?409:400,{error:safe});
   }
   return reply(200,{ok:true,match:data});
  }
  if(body.action==="verify_teacher_assignments"){
   if(!principal.isGeneralAdmin&&!scope.canImport&&!scope.canApprove){
    return reply(403,{error:"لا تملك صلاحية اعتماد إسناد المعلمين."});
   }
   if(!principal.isGeneralAdmin&&(body.confirm_manual_assignments===true||body.confirm_unassigned===true)){
    return reply(403,{error:"تأكيد الإسناد اليدوي أو عدم وجود تكليف متاح لمدير النظام المخول فقط."});
   }
   const importId=String(body.import_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)){
    return reply(400,{error:"معرّف الاستيراد غير صالح."});
   }
   const {data:importContext,error:contextError}=await db.rpc("academic_performance_get_import_context",{p_import_id:importId});
   if(contextError)throw contextError;
   if(!record(importContext)||typeof importContext.class_name!=="string")return reply(404,{error:"استيراد المادة غير موجود."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,importContext.class_name,importContext.subject_name)){
    return reply(403,{error:"الفترة أو المادة أو الشعبة خارج نطاق صلاحياتك."});
   }
   const {data,error}=await db.rpc("academic_performance_verify_teacher_assignments",{
    p_import_id:importId,
    p_assignments:Array.isArray(body.assignments)?body.assignments:[],
    p_confirm_unassigned:body.confirm_unassigned===true,
    p_confirm_timetable_applicability:body.confirm_timetable_applicability===true,
    p_confirm_manual_assignments:body.confirm_manual_assignments===true,
    p_actor:principal.name
   });
   if(error){
    const code=String(error.message||"");
    const safe=code.includes("NOT_IN_SELECTED_TIMETABLE_SCOPE")
     ?"المعلم المحدد غير موجود في نسخة الجدول المختارة لهذه المادة والشعبة."
     :"تعذر توثيق إسناد المعلمين. لم يتم تأكيد العملية.";
    return reply(/NOT_FOUND/.test(code)?404:/INVALID|REQUIRED|NOT_IN_SELECTED|NOT_APPROVED/.test(code)?409:400,{error:safe});
   }
   return reply(200,{ok:true,assignment:data});
  }
  if(body.action==="create_import_batch"){
   if(!principal.isGeneralAdmin&&scope.canImport!==true)return reply(403,{error:"لا تملك صلاحية استيراد النتائج."});
   const periodId=String(body.period_id||"");
   const className=String(body.class_name||"").trim();
   const expected=Number(body.expected_file_count);
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId)||
      !Number.isInteger(expected)||expected<1||expected>20||!className||className.length>120){
    return reply(400,{error:"بيانات دفعة الاستيراد غير مكتملة."});
   }
   if(!principal.isGeneralAdmin&&!canReadAcademicClass(scope,className))return reply(403,{error:"الشعبة خارج نطاق صلاحيات الاستيراد."});
   const {data:period,error:periodError}=await db.rpc("academic_performance_get_period_context",{p_period_id:periodId});
   if(periodError)throw periodError;
   if(!record(period))return reply(404,{error:"الفترة الأكاديمية غير موجودة."});
   if(["archived","approved"].includes(String(period.period_status))||period.year_status==="archived"){
    return reply(409,{error:"لا يمكن الاستيراد إلى فترة معتمدة أو مؤرشفة."});
   }
   const {data,error}=await db.rpc("academic_performance_create_import_batch",{
    p_period_id:periodId,p_class_name:className,p_expected_file_count:expected,p_actor:principal.name
   });
   if(error)return reply(409,{error:"تعذر إنشاء دفعة الاستيراد لهذه الفترة والشعبة."});
   return reply(200,{ok:true,batch:data,period});
  }
  if(body.action==="record_batch_error"){
   if(!principal.isGeneralAdmin&&scope.canImport!==true)return reply(403,{error:"لا تملك صلاحية تسجيل خطأ في دفعة الاستيراد."});
   const batchId=String(body.batch_id||""),fileName=String(body.file_name||"").trim();
   const errorCode=String(body.error_code||"IMPORT_FILE_REVIEW");
   const severity=["info","warning","blocking"].includes(String(body.severity))?String(body.severity):"blocking";
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(batchId)||
      !fileName||fileName.length>240||errorCode.length>100){
    return reply(400,{error:"بيانات خطأ الملف غير صالحة."});
   }
   const {data:batch,error:batchError}=await db.rpc("academic_performance_get_batch_context",{p_batch_id:batchId});
   if(batchError)throw batchError;
   if(!record(batch))return reply(404,{error:"دفعة الاستيراد غير موجودة."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClass(scope,batch.class_name))return reply(403,{error:"الشعبة خارج نطاق صلاحياتك."});
   const {data,error}=await db.rpc("academic_performance_record_batch_error",{
    p_batch_id:batchId,p_file_name:fileName,p_sheet_name:body.sheet_name?String(body.sheet_name).slice(0,120):null,
    p_error_code:errorCode,p_severity:severity,
    p_details:record(body.details)?body.details:{},p_actor:principal.name
   });
   if(error)return reply(409,{error:"تعذر حفظ ملاحظة الملف في سجل التدقيق."});
   return reply(200,{ok:true,error:data});
  }
  if(body.action==="upload_source"){
   if(!file)return reply(400,{error:"لم يتم إرفاق ملف Excel."});
   const batchId=String(body.batch_id||"");
   const result=await processUploadedSource(file,batchId,body,ctx);
   return reply(result.status,result.body);
  }
  if(body.action==="create_sheet_import"){
   if(!principal.isGeneralAdmin&&scope.canImport!==true)return reply(403,{error:"لا تملك صلاحية تجهيز استيراد المادة."});
   const batchId=String(body.batch_id||""),sourceId=String(body.source_id||""),subjectId=String(body.subject_id||"");
   const sheetName=String(body.sheet_name||"").trim(),stageLabel=String(body.stage_label||"").trim();
   if(![batchId,sourceId,subjectId].every(value=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value))||
      !sheetName||sheetName.length>120||!stageLabel||stageLabel.length>120){
    return reply(400,{error:"بيانات ورقة Excel أو المادة غير صالحة."});
   }
   const {data:batch,error:batchError}=await db.rpc("academic_performance_get_batch_context",{p_batch_id:batchId});
   if(batchError)throw batchError;
   if(!record(batch))return reply(404,{error:"دفعة الاستيراد غير موجودة."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClass(scope,batch.class_name))return reply(403,{error:"الشعبة خارج نطاق صلاحياتك."});
   const {data:subject,error:subjectError}=await db.schema("academic_performance").from("academic_subjects")
    .select("id,name,is_active").eq("id",subjectId).maybeSingle();
   if(subjectError)throw subjectError;
   if(!subject||subject.is_active!==true)return reply(404,{error:"المادة المحددة غير موجودة أو غير مفعلة."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,batch.class_name,subject.name)){
    return reply(403,{error:"المادة والشعبة خارج نطاق صلاحياتك."});
   }
   const {data:period,error:periodError}=await db.rpc("academic_performance_get_period_context",{p_period_id:String(batch.academic_period_id)});
   if(periodError)throw periodError;
   const {data:scale,error:scaleError}=await db.rpc("academic_performance_get_grade_scale",{
    p_period_id:String(batch.academic_period_id),p_stage_label:stageLabel,
    p_class_name:batch.class_name,p_subject_id:subjectId
   });
   if(scaleError)throw scaleError;
   if(!record(scale)||scale.pass_mark==null||!Array.isArray(scale.grade_definitions)||!scale.grade_definitions.length){
    return reply(409,{error:"لم يُضبط معيار النجاح وشرائح التقديرات لهذه الفترة والمادة والشعبة بعد."});
   }
   const validTimetable=typeof batch.timetable_version_id==="string"?batch.timetable_version_id:null;
   const {data,error}=await db.rpc("academic_performance_create_sheet_import",{
    p_batch_id:batchId,p_source_id:sourceId,p_subject_id:subjectId,p_sheet_name:sheetName,
    p_parser_version:"1.0.0",p_columns_map:record(body.columns_map)?body.columns_map:{},
    p_grade_scale_snapshot:{pass_mark:scale.pass_mark,grade_definitions:scale.grade_definitions,
     excluded_statuses:scale.excluded_statuses||[],grade_scale_id:scale.id,grade_scale_version:scale.version},
    p_timetable_version_id:validTimetable,p_teacher_assignment_status:"pending",
    p_teacher_assignments:[],p_actor:principal.name
   });
   if(error)return reply(/DUPLICATE|CLOSED/.test(String(error.message||""))?409:400,{error:"تعذر إنشاء ورقة استيراد المادة. تحقق من التكرار وحالة الدفعة."});
   return reply(200,{ok:true,import:data,period,grade_scale:scale});
  }
  if(body.action==="stage_import_rows"){
   if(!principal.isGeneralAdmin&&scope.canImport!==true)return reply(403,{error:"لا تملك صلاحية استيراد سجلات الطلاب."});
   const importId=String(body.import_id||""),rows=Array.isArray(body.rows)?body.rows:[];
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)||
      !rows.length||rows.length>1000)return reply(400,{error:"دفعة سجلات الطلاب يجب أن تحتوي من 1 إلى 1,000 سجل."});
   const {data:context,error:contextError}=await db.rpc("academic_performance_get_import_context",{p_import_id:importId});
   if(contextError)throw contextError;
   if(!record(context))return reply(404,{error:"استيراد المادة غير موجود."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,context.class_name,context.subject_name)){
    return reply(403,{error:"المادة أو الشعبة خارج نطاق صلاحياتك."});
   }
   if(context.status!=="staged")return reply(409,{error:"هذا الاستيراد لم يعد مفتوحاً لإضافة السجلات."});
   const names:string[]=[];
   for(const row of rows){
    if(!record(row)||typeof row.original_name!=="string"||!row.original_name.trim()||row.original_name.length>240){
     return reply(400,{error:"أحد سجلات الدفعة لا يحتوي اسماً صالحاً للطالب."});
    }
    names.push(row.original_name);
   }
   const {data:matches,error:matchError}=await db.rpc("academic_performance_match_student_names",{
    p_academic_year_id:String(context.academic_year_id),p_class_name:String(context.class_name),p_source_names:names
   });
   if(matchError)throw matchError;
   if(!Array.isArray(matches)||matches.length!==rows.length)throw new Error("ACADEMIC_MATCH_RESULT_COUNT_MISMATCH");
   const staged:any[]=[];
   for(let index=0;index<rows.length;index++){
    const row=rows[index],match=matches[index];
    const rowNumber=Number(row.source_row_number),score=row.score==null?null:Number(row.score),maxScore=row.max_score==null?null:Number(row.max_score);
    const status=String(row.result_status||"unknown");
    if(!Number.isInteger(rowNumber)||rowNumber<1||rowNumber>20000||
       !["included","absent","transferred","exempt","withdrawn","unknown"].includes(status)||
       (score!==null&&(!Number.isFinite(score)||score<0))||
       (maxScore!==null&&(!Number.isFinite(maxScore)||maxScore<=0))||
       (score!==null&&maxScore!==null&&score>maxScore)){
     return reply(400,{error:"تحتوي الدفعة على درجة أو حالة أو رقم صف خارج القواعد المسموحة."});
    }
    const matchStatus=String(match.match_status||"unmatched");
    const studentId=match.student_id==null?null:Number(match.student_id);
    const candidateIds=Array.isArray(match.candidate_ids)?match.candidate_ids.map((value:unknown)=>Number(value)).filter((value:number)=>Number.isSafeInteger(value)&&value>0):[];
    const sourceValues=record(row.source_values)?row.source_values:{};
    staged.push({
     source_row_number:rowNumber,student_name_snapshot:row.original_name,
     normalized_student_name:String(match.normalized_name||""),
     student_id:studentId,match_status:matchStatus,
     result_status:status,score,max_score:maxScore,
     grade_label_snapshot:row.grade_label==null?null:String(row.grade_label).slice(0,80),
     student_status_snapshot:row.student_status==null?null:String(row.student_status).slice(0,120),
     candidate_ids:candidateIds,source_values:sourceValues
    });
   }
   const {data:inserted,error}=await db.rpc("academic_performance_append_result_chunk",{
    p_import_id:importId,p_rows:staged
   });
   if(error)return reply(409,{error:"تعذر حفظ جزء من سجلات الكشف. لم يتم اعتماد المادة."});
   return reply(200,{ok:true,import_id:importId,inserted:Number(inserted)||0,
    matched:matches.filter((item:any)=>item.match_status==="matched"||item.match_status==="manual").length,
    ambiguous:matches.filter((item:any)=>item.match_status==="ambiguous").length,
    unmatched:matches.filter((item:any)=>item.match_status==="unmatched").length});
  }
  if(body.action==="correct_result"){
   if(!principal.isGeneralAdmin&&!scope.canImport&&!scope.canApprove){
    return reply(403,{error:"لا تملك صلاحية تصحيح درجات الكشف."});
   }
   const resultId=String(body.result_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(resultId)){
    return reply(400,{error:"معرّف سجل النتيجة غير صالح."});
   }
   const {data:context,error:contextError}=await db.rpc("academic_performance_get_result_context",{p_result_id:resultId});
   if(contextError)throw contextError;
   if(!record(context))return reply(404,{error:"سجل النتيجة غير موجود."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,context.class_name,context.subject_name)){
    return reply(403,{error:"المادة والشعبة خارج نطاق صلاحياتك."});
   }
   const score=body.score==null||body.score===""?null:Number(body.score);
   const maxScore=body.max_score==null||body.max_score===""?null:Number(body.max_score);
   const resultStatus=String(body.result_status||"unknown");
   if((score!==null&&!Number.isFinite(score))||(maxScore!==null&&!Number.isFinite(maxScore))||
      !["included","absent","transferred","exempt","withdrawn","unknown"].includes(resultStatus)){
    return reply(400,{error:"الدرجة أو حالة الطالب غير صالحة."});
   }
   const {data,error}=await db.rpc("academic_performance_correct_result",{
    p_result_id:resultId,p_score:score,p_max_score:maxScore,p_result_status:resultStatus,
    p_grade_label:body.grade_label==null?"":String(body.grade_label).slice(0,80),
    p_student_status:body.student_status==null?"":String(body.student_status).slice(0,120),
    p_actor:principal.name
   });
   if(error)return reply(409,{error:"تعذر حفظ التصحيح. تأكد من الدرجة والنهاية العظمى وحالة الطالب."});
   return reply(200,{ok:true,correction:data});
  }
  if(body.action==="record_import_errors"){
   if(!principal.isGeneralAdmin&&!scope.canImport&&!scope.canApprove)return reply(403,{error:"لا تملك صلاحية تسجيل أخطاء الاستيراد."});
   const importId=String(body.import_id||""),errors=Array.isArray(body.errors)?body.errors:[];
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)||errors.length>1000){
    return reply(400,{error:"بيانات أخطاء الاستيراد غير صالحة."});
   }
   const {data:context,error:contextError}=await db.rpc("academic_performance_get_import_context",{p_import_id:importId});
   if(contextError)throw contextError;
   if(!record(context))return reply(404,{error:"استيراد المادة غير موجود."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,context.class_name,context.subject_name)){
    return reply(403,{error:"المادة والشعبة خارج نطاق صلاحياتك."});
   }
   const safeErrors=errors.map((item:any)=>({
    code:String(item?.code||"IMPORT_ROW_REVIEW").slice(0,100),
    severity:["info","warning","blocking"].includes(String(item?.severity))?String(item.severity):"blocking",
    source_row_number:Number.isInteger(Number(item?.source_row_number))?Number(item.source_row_number):null,
    details:record(item?.details)?item.details:{}
   }));
   const {data,error}=await db.rpc("academic_performance_record_import_errors",{
    p_import_id:importId,p_errors:safeErrors,p_actor:principal.name
   });
   if(error)return reply(409,{error:"تعذر تسجيل أخطاء الكشف في سجل المراجعة."});
   return reply(200,{ok:true,recorded:Number(data)||0});
  }
  if(body.action==="finalize_import"){
   if(!principal.isGeneralAdmin&&!scope.canImport&&!scope.canApprove)return reply(403,{error:"لا تملك صلاحية إنهاء مراجعة الاستيراد."});
   const importId=String(body.import_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId))return reply(400,{error:"معرّف الاستيراد غير صالح."});
   const {data:context,error:contextError}=await db.rpc("academic_performance_get_import_context",{p_import_id:importId});
   if(contextError)throw contextError;
   if(!record(context))return reply(404,{error:"استيراد المادة غير موجود."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,context.class_name,context.subject_name))return reply(403,{error:"المادة والشعبة خارج نطاق صلاحياتك."});
   const {data,error}=await db.rpc("academic_performance_finalize_import",{p_import_id:importId,p_actor:principal.name});
   if(error)return reply(409,{error:"لا يمكن نقل الاستيراد إلى المراجعة قبل اكتمال معالجة السجلات وأخطائها."});
   return reply(200,{ok:true,summary:data});
  }
  if(body.action==="import_detail"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية مراجعة نتائج التحصيل."});
   const importId=String(body.import_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId))return reply(400,{error:"معرّف الاستيراد غير صالح."});
   const {data:context,error:contextError}=await db.rpc("academic_performance_get_import_context",{p_import_id:importId});
   if(contextError)throw contextError;
   if(!record(context))return reply(404,{error:"استيراد المادة غير موجود."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,context.class_name,context.subject_name)){
    return reply(403,{error:"المادة والشعبة خارج نطاق صلاحياتك."});
   }
   const offset=Math.max(0,Number.isSafeInteger(Number(body.offset))?Number(body.offset):0);
   const limit=Math.max(1,Math.min(200,Number.isSafeInteger(Number(body.limit))?Number(body.limit):100));
   const {data,error}=await db.rpc("academic_performance_get_import_detail",{
    p_import_id:importId,p_offset:offset,p_limit:limit
   });
   if(error)throw error;
   return reply(200,{detail:data,context});
  }
  if(body.action==="import_review"||body.action==="import_analytics"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية عرض مراجعة النتائج."});
   const importId=String(body.import_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId))return reply(400,{error:"معرّف الاستيراد غير صالح."});
   const {data:context,error:contextError}=await db.rpc("academic_performance_get_import_context",{p_import_id:importId});
   if(contextError)throw contextError;
   if(!record(context))return reply(404,{error:"استيراد المادة غير موجود."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,context.class_name,context.subject_name))return reply(403,{error:"المادة والشعبة خارج نطاق صلاحياتك."});
   if(body.action==="import_analytics"){
    const {data,error}=await db.rpc("academic_performance_get_import_analytics",{p_import_id:importId});
    if(error)throw error;
    return reply(200,{analytics:data,context});
   }
   const offset=Math.max(0,Number.isSafeInteger(Number(body.offset))?Number(body.offset):0);
   const limit=Math.max(1,Math.min(200,Number.isSafeInteger(Number(body.limit))?Number(body.limit):100));
   const {data,error}=await db.rpc("academic_performance_get_import_review_rows",{p_import_id:importId,p_offset:offset,p_limit:limit});
   if(error)throw error;
   return reply(200,{review:data,context});
  }
  if(body.action==="approve_import"){
   if(!principal.isGeneralAdmin&&scope.canApprove!==true)return reply(403,{error:"صلاحية الاعتماد الرسمي غير ممنوحة لك."});
   const importId=String(body.import_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId))return reply(400,{error:"معرّف الاستيراد غير صالح."});
   const {data:context,error:contextError}=await db.rpc("academic_performance_get_import_context",{p_import_id:importId});
   if(contextError)throw contextError;
   if(!record(context))return reply(404,{error:"استيراد المادة غير موجود."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,context.class_name,context.subject_name))return reply(403,{error:"المادة والشعبة خارج نطاق اعتمادك."});
   const {data,error}=await db.rpc("academic_performance_approve_import",{p_import_id:importId,p_actor:principal.name});
   if(error){
    const code=String(error.message||"");
    const message=code.includes("UNRESOLVED_STUDENTS")?"لا يمكن الاعتماد قبل ربط جميع الطلاب غير المطابقين."
      :code.includes("BLOCKING_ERRORS")?"توجد أخطاء أو درجات مكررة تمنع الاعتماد."
      :code.includes("TEACHER_ASSIGNMENT")?"يلزم توثيق معلم المادة من الجدول التاريخي أو تأكيد عدم وجود تكليف."
      :"تعذر اعتماد النتائج. راجع قائمة الأخطاء أولاً.";
    return reply(409,{error:message});
   }
   return reply(200,{ok:true,approval:data});
  }
  if(body.action==="list_imports"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية عرض سجل الاستيرادات."});
   const periodId=String(body.period_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId))return reply(400,{error:"معرّف الفترة غير صالح."});
   const {data,error}=await db.rpc("academic_performance_list_imports",{p_period_id:periodId});
   if(error)throw error;
   const rawImports=Array.isArray(data)?data:Array.isArray(data?.imports)?data.imports:[];
   const imports=principal.isGeneralAdmin?rawImports:rawImports
    .filter((item:any)=>item.status==="approved"&&canReadAcademicClassSubject(scope,item.class_name,item.subject_name))
    .map((item:any)=>({
     subject_name:String(item.subject_name||""),class_name:String(item.class_name||""),
     row_count:Number(item.row_count)||0,status:"approved"
    }));
   return reply(200,{imports});
  }
  if(body.action==="grade_students"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية عرض قوائم التقديرات."});
   const importId=String(body.import_id||""),grade=String(body.grade_label||"").trim();
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId)||!grade||grade.length>80)return reply(400,{error:"بيانات قائمة التقدير غير صالحة."});
   const {data:context,error:contextError}=await db.rpc("academic_performance_get_import_context",{p_import_id:importId});
   if(contextError)throw contextError;
   if(!record(context))return reply(404,{error:"استيراد المادة غير موجود."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,context.class_name,context.subject_name))return reply(403,{error:"المادة والشعبة خارج نطاق صلاحياتك."});
   const {data,error}=await db.rpc("academic_performance_get_grade_students",{
    p_import_id:importId,p_grade_label:grade,p_offset:Math.max(0,Number(body.offset)||0),
    p_limit:Math.min(500,Math.max(1,Number(body.limit)||200))
   });
   if(error)throw error;
   return reply(200,{students:data,context});
  }
  if(body.action==="student_search"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية البحث في دليل الطلاب."});
   const suppliedClass=String(body.class_name||"").trim(),className=suppliedClass||null;
   const query=String(body.query||"").trim();
   if(className&&!principal.isGeneralAdmin&&!canReadAcademicClass(scope,className))
    return reply(403,{error:"الشعبة خارج نطاق البحث المصرح به."});
   if(!principal.isGeneralAdmin&&(!Array.isArray(scope.classes)||scope.classes.length===0))
    return reply(403,{error:"لا توجد شعب ضمن نطاق صلاحياتك للبحث."});
   if(query.length<2||query.length>120)return reply(400,{error:"اكتب حرفين على الأقل للبحث عن الطالب."});
   const {data,error}=await db.rpc("academic_performance_search_students_scoped_v2",{
    p_query:query,p_class_name:className,p_limit:30,
    p_allowed_class_names:principal.isGeneralAdmin?null:scope.classes,
    p_allowed_subject_names:principal.isGeneralAdmin?null:scope.subjects,
    p_allowed_class_subjects:principal.isGeneralAdmin?null:scope.classSubjects
   });
   if(error)throw error;
   return reply(200,{students:data});
  }
  if(body.action==="grade_scale_coverage"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"عرض تغطية المعايير متاح لمدير النظام العام فقط."});
   const periodId=String(body.period_id||"");
   const grade=Number(body.grade);
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId)||
      ![9,10,11,12].includes(grade))return reply(400,{error:"الفترة أو الصف المحدد غير صالح."});
   const stageLabels:Record<number,string>={9:"الصف التاسع",10:"الصف العاشر",11:"الصف الحادي عشر",12:"الصف الثاني عشر"};
   const stageLabel=stageLabels[grade];
   const gradeClasses=scope.classes.filter(name=>name.split("/").map((part:string)=>part.trim()).includes(String(grade)));
   if(!gradeClasses.length)return reply(200,{coverage:{grade,stage_label:stageLabel,status:"no_classes",class_count:0,
    classes_without_timetable:0,expected_pair_count:0,covered_pair_count:0,missing_pair_count:0,
    unmapped_pair_count:0,subjects:[],missing_pairs:[],unmapped_pairs:[],configured_scales:[],subject_catalogue:[]}});
   const {data:period,error:periodError}=await db.schema("academic_performance").from("academic_periods")
    .select("id,academic_year_id,ends_on").eq("id",periodId).maybeSingle();
   if(periodError)throw periodError;
   if(!period)return reply(404,{error:"الفترة الأكاديمية غير موجودة."});
   const {data:year,error:yearError}=await db.schema("academic_performance").from("academic_years")
    .select("status").eq("id",period.academic_year_id).maybeSingle();
   if(yearError)throw yearError;
   const {data:batchRows,error:batchError}=await db.schema("academic_performance").from("academic_import_batches")
    .select("class_name,timetable_version_id,created_at").eq("academic_period_id",periodId)
    .eq("status","approved").in("class_name",gradeClasses).order("created_at",{ascending:false});
   if(batchError)throw batchError;
   const versionByClass=new Map<string,string>();
   for(const batch of (batchRows||[])){
    const cls=String(batch.class_name||""),version=String(batch.timetable_version_id||"");
    if(cls&&!versionByClass.has(cls)&&/^[0-9a-f-]{36}$/i.test(version))versionByClass.set(cls,version);
   }
   const versionStatuses=period.ends_on?["active","superseded"]:["active"];
   const {data:versions,error:versionsError}=await db.from("timetable_weekly_versions")
    .select("id,status,activated_at,version").in("status",versionStatuses)
    .order("activated_at",{ascending:false,nullsFirst:false}).order("version",{ascending:false}).limit(100);
   if(versionsError)throw versionsError;
   let fallbackVersionId="";
   for(const version of (versions||[])){
    if(period.ends_on){
     if(!version.activated_at||Date.parse(String(version.activated_at))>=Date.parse(String(period.ends_on)+"T23:59:59.999Z"))continue;
    }else if(year?.status!=="active")continue;
    fallbackVersionId=String(version.id||"");
    if(fallbackVersionId)break;
   }
   if(!fallbackVersionId&&!period.ends_on&&year?.status==="active")fallbackVersionId=String(scope.timetableVersionId||"");
   for(const cls of gradeClasses)if(!versionByClass.has(cls)&&fallbackVersionId)versionByClass.set(cls,fallbackVersionId);
   const versionIds=Array.from(new Set(Array.from(versionByClass.values())));
   const timetableCells:any[]=[];
   let timetableTruncated=false;
   for(const versionId of versionIds){
    let offset=0;
    while(offset<20000){
     const {data:cells,error:cellsError}=await db.from("timetable_weekly_cells")
      .select("version_id,subject,class_sections").eq("version_id",versionId).eq("cell_status","teaching")
      .range(offset,offset+999);
     if(cellsError)throw cellsError;
     const page=Array.isArray(cells)?cells:[];
     timetableCells.push(...page);
     if(page.length<1000)break;
     offset+=1000;
     if(offset>=20000)timetableTruncated=true;
    }
   }
   const {data:catalogue,error:catalogueError}=await db.schema("academic_performance").from("academic_subjects")
    .select("id,name,aliases").eq("is_active",true).order("name");
   if(catalogueError)throw catalogueError;
   const subjects=Array.isArray(catalogue)?catalogue:[];
   const subjectMatches=new Map<string,{subject:any|null;status:string}>();
   const normalize=(value:unknown)=>normalizeSubjectKey(value);
   const resolveSubject=(raw:string)=>{
    const key=normalize(raw);
    if(subjectMatches.has(key))return subjectMatches.get(key)!;
    const matches=subjects.filter((item:any)=>{
     const names=[item.name,...(Array.isArray(item.aliases)?item.aliases:[])];
     return names.some((name:any)=>normalize(name)===key);
    });
    const unique=[...new Map(matches.map((item:any)=>[String(item.id),item])).values()];
    const result={subject:unique.length===1?unique[0]:null,status:unique.length===1?"matched":unique.length>1?"ambiguous":"unmapped"};
    subjectMatches.set(key,result);return result;
   };
   const classSet=new Set(gradeClasses);
   const pairMap=new Map<string,any>();
   for(const cell of timetableCells){
    const versionId=String(cell.version_id||"");
    const assignedClasses=Array.isArray(cell.class_sections)?cell.class_sections.map((value:any)=>String(value||"").trim()):[];
    const rawSubject=String(cell.subject||"").trim();
    if(!rawSubject)continue;
    const resolved=resolveSubject(rawSubject);
    for(const cls of assignedClasses){
     if(!classSet.has(cls)||versionByClass.get(cls)!==versionId)continue;
     const subjectId=resolved.subject?String(resolved.subject.id):"";
     const key=cls+"|"+(subjectId||normalize(rawSubject));
     if(!pairMap.has(key))pairMap.set(key,{class_name:cls,subject_id:subjectId||null,
      subject_name:resolved.subject?String(resolved.subject.name):rawSubject,
      mapping_status:resolved.status,source_subject_name:rawSubject});
    }
   }
   const {data:scaleRows,error:scaleError}=await db.schema("academic_performance").from("academic_grade_scales")
    .select("id,stage_label,class_name,subject_id,pass_mark,grade_definitions,version,configured_by,configured_at")
    .eq("academic_period_id",periodId).eq("stage_label",stageLabel).eq("is_active",true);
   if(scaleError)throw scaleError;
   const scales=Array.isArray(scaleRows)?scaleRows:[];
   const missingPairs:any[]=[];
   const unmappedPairs:any[]=[];
   const subjectCoverage=new Map<string,any>();
   let coveredPairCount=0;
   for(const pair of pairMap.values()){
    const exact=pair.subject_id?scales.find((s:any)=>s.class_name===pair.class_name&&String(s.subject_id||"")===pair.subject_id):null;
    const subjectWide=pair.subject_id?scales.find((s:any)=>s.class_name==null&&String(s.subject_id||"")===pair.subject_id):null;
    const gradeWide=scales.find((s:any)=>s.class_name==null&&s.subject_id==null);
    const effective=exact||subjectWide||gradeWide||null;
    const covered=Boolean(effective)&&pair.mapping_status==="matched";
    if(covered)coveredPairCount++;
    else if(missingPairs.length<120)missingPairs.push({class_name:pair.class_name,subject_name:pair.subject_name});
    if(pair.mapping_status!=="matched"&&unmappedPairs.length<120)unmappedPairs.push({class_name:pair.class_name,
      timetable_subject:pair.source_subject_name,subject_name:pair.subject_name,mapping_status:pair.mapping_status});
    const key=pair.subject_id||("unmapped:"+normalize(pair.source_subject_name));
    const row=subjectCoverage.get(key)||{subject_id:pair.subject_id,subject_name:pair.subject_name,
      required_class_count:0,covered_class_count:0,missing_class_count:0,unmapped_class_count:0};
    row.required_class_count++;
    if(covered)row.covered_class_count++;else row.missing_class_count++;
    if(pair.mapping_status!=="matched")row.unmapped_class_count++;
    subjectCoverage.set(key,row);
   }
   const classesWithoutTimetable=gradeClasses.filter(cls=>!versionByClass.has(cls)).length;
   const expected=pairMap.size;
   return reply(200,{coverage:{grade,stage_label:stageLabel,status:timetableTruncated?"timetable_truncated":!expected?"no_required_pairs":classesWithoutTimetable?"partial":coveredPairCount===expected&&Array.from(pairMap.values()).every((pair:any)=>pair.mapping_status==="matched")?"complete":"partial",
    class_count:gradeClasses.length,classes_without_timetable:classesWithoutTimetable,expected_pair_count:expected,
    covered_pair_count:coveredPairCount,missing_pair_count:expected-coveredPairCount,
    unmapped_pair_count:Array.from(pairMap.values()).filter((pair:any)=>pair.mapping_status!=="matched").length,
    timetable_truncated:timetableTruncated,subjects:Array.from(subjectCoverage.values()).sort((a:any,b:any)=>String(a.subject_name).localeCompare(String(b.subject_name),"ar")),
    missing_pairs:missingPairs,missing_pairs_truncated:expected-coveredPairCount>missingPairs.length,
    unmapped_pairs:unmappedPairs,unmapped_pairs_truncated:Array.from(pairMap.values()).filter((pair:any)=>pair.mapping_status!=="matched").length>unmappedPairs.length,
    configured_scales:scales,subject_catalogue:subjects.map((item:any)=>({id:item.id,name:item.name}))}});
  }
  if(body.action==="grade_scale"){
   if(!principal.isGeneralAdmin&&scope.canImport!==true)return reply(403,{error:"قراءة معيار التقديرات متاحة للمخولين بالاستيراد فقط."});
   if(body.mode!=="read"&&!principal.isGeneralAdmin)return reply(403,{error:"تعديل معيار التقديرات من صلاحيات مدير النظام العام فقط."});
   const periodId=String(body.period_id||""),className=String(body.class_name||"").trim(),subjectId=String(body.subject_id||"");
   const stageLabel=String(body.stage_label||"").trim();
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(periodId)||
      className.length>120||!stageLabel||stageLabel.length>120){
    return reply(400,{error:"بيانات الفترة أو الشعبة أو المرحلة غير صالحة."});
   }
   if(!principal.isGeneralAdmin&&(!className||!subjectId||!canReadAcademicClass(scope,className)))return reply(403,{error:"الشعبة خارج نطاق صلاحياتك."});
   if(className){
    const selectedStage=academicStageLabelForClassName(className);
    if(selectedStage&&selectedStage!==stageLabel)return reply(400,{error:"الصف لا يطابق رمز الشعبة المحدد."});
   }
   let subjectName:string|null=null;
   if(subjectId){
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(subjectId))return reply(400,{error:"معرّف المادة غير صالح."});
    const {data:subject,error:subjectError}=await db.schema("academic_performance").from("academic_subjects")
     .select("name,is_active").eq("id",subjectId).maybeSingle();
    if(subjectError)throw subjectError;
    if(!subject||subject.is_active!==true)return reply(404,{error:"المادة غير موجودة أو غير مفعلة."});
    subjectName=String(subject.name);
    if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,className,subjectName)){
     return reply(403,{error:"المادة والشعبة خارج نطاق الصلاحية."});
    }
   }else if(!principal.isGeneralAdmin){
    return reply(403,{error:"يلزم تحديد المادة المخولة لك عند قراءة أو ضبط معيارها."});
   }
   if(body.mode==="read"){
    const {data,error}=await db.rpc("academic_performance_get_grade_scale",{
     p_period_id:periodId,p_stage_label:stageLabel,p_class_name:className||null,p_subject_id:subjectId||null
    });
    if(error)throw error;return reply(200,{grade_scale:data});
   }
   if(!Array.isArray(body.grade_definitions)||body.grade_definitions.length<1||body.grade_definitions.length>12){
    return reply(400,{error:"شرائح التقدير غير صالحة."});
   }
   if(!principal.isGeneralAdmin&&!subjectId)return reply(403,{error:"لا يمكن حفظ معيار عام خارج صلاحية مدير النظام."});
   const passMark=Number(body.pass_mark);
   if(!Number.isFinite(passMark)||passMark<0||passMark>100)return reply(400,{error:"حد النجاح يجب أن يكون بين 0 و100."});
   const labels=new Set<string>();let previousMin:number|null=null;
   for(const band of body.grade_definitions as any[]){
    const label=String(band?.label||"").trim(),min=Number(band?.min),max=Number(band?.max);
    if(!label||label.length>40||labels.has(label)||!Number.isFinite(min)||!Number.isFinite(max)||
       min<0||max>100||min>100||max<min||
       (previousMin!==null&&(min>=previousMin||max>=previousMin))){
     return reply(400,{error:"حدود التقديرات غير صالحة أو متداخلة أو خارج نطاق 0 إلى 100."});
    }
    labels.add(label);previousMin=min;
   }
   const orderedBands=body.grade_definitions as any[];
   if(Number(orderedBands[0].max)!==100||Number(orderedBands[orderedBands.length-1].min)!==0){
    return reply(400,{error:"يجب أن تبدأ شرائح التقديرات من 100 وتنتهي عند 0 دون ترك طرف غير مغطى."});
   }
   const {data,error}=await db.rpc("academic_performance_save_grade_scale",{
    p_period_id:periodId,p_stage_label:stageLabel,p_class_name:className||null,p_subject_id:subjectId||null,
    p_pass_mark:passMark,p_grade_definitions:body.grade_definitions,
    p_excluded_statuses:Array.isArray(body.excluded_statuses)?body.excluded_statuses:[],p_actor:principal.name
   });
   if(error)return reply(409,{error:"تعذر حفظ معيار التقديرات. راجع حدود التقديرات وترتيبها."});
   return reply(200,{ok:true,grade_scale:data});
  }
  if(body.action==="teacher_candidates"){
   if(!principal.isGeneralAdmin&&!scope.canImport&&!scope.canApprove)return reply(403,{error:"لا تملك صلاحية توثيق معلم المادة."});
   const importId=String(body.import_id||"");
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(importId))return reply(400,{error:"معرّف الاستيراد غير صالح."});
   const {data:context,error:contextError}=await db.rpc("academic_performance_get_import_context",{p_import_id:importId});
   if(contextError)throw contextError;
   if(!record(context))return reply(404,{error:"استيراد المادة غير موجود."});
   if(!principal.isGeneralAdmin&&!canReadAcademicClassSubject(scope,context.class_name,context.subject_name)){
    return reply(403,{error:"المادة والشعبة خارج نطاق صلاحياتك."});
   }
   let names:string[]=[];
   const timetableId=String(context.timetable_version_id||"");
   if(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(timetableId)){
    const {data:cells,error}=await db.from("timetable_weekly_cells")
     .select("matched_teacher_name")
     .eq("version_id",timetableId).eq("cell_status","teaching").eq("match_status","matched")
     .eq("subject",String(context.subject_name))
     .contains("class_sections",[String(context.class_name)])
     .limit(50);
    if(error)throw error;
    names=Array.from(new Set((cells||[]).map((item:any)=>String(item.matched_teacher_name||"").trim()).filter(Boolean)));
   }
   let query=db.from("teachers").select("id,name").eq("role","teacher").order("name",{ascending:true}).limit(100);
   if(names.length)query=query.in("name",names);
   else if(!principal.isGeneralAdmin)return reply(200,{teachers:[],assignment_source:"unassigned_unconfirmed",timetable_version_id:timetableId||null});
   const {data:teachers,error}=await query;
   if(error)throw error;
   return reply(200,{teachers:teachers||[],assignment_source:names.length?"timetable_verified":"manual_confirmed",
    timetable_version_id:timetableId||null});
  }
  if(body.action==="access_list"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"إدارة صلاحيات التحصيل متاحة لمدير النظام العام فقط."});
   const {data,error}=await db.rpc("academic_performance_list_teacher_access");if(error)throw error;
   return reply(200,{teachers:Array.isArray(data)?data:[]});
  }
  if(body.action==="access_update"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"تعديل صلاحيات التحصيل متاح لمدير النظام العام فقط."});
   const teacherId=Number(body.teacher_id);
   if(!Number.isSafeInteger(teacherId)||teacherId<=0)return reply(400,{error:"معرّف المعلم غير صالح."});
   const grant=validateAccessGrant(body);if(!grant.ok)return reply(400,{error:"تركيبة صلاحيات التحصيل غير متوافقة: "+grant.error});
   const {data,error}=await db.rpc("academic_performance_set_teacher_access",{
    p_teacher_id:teacherId,p_can_view:body.can_view===true,p_can_import:body.can_import===true,
    p_can_approve:body.can_approve===true,p_is_subject_leader:body.is_subject_leader===true,
    p_allowed_subject_names:grant.subjects||[],p_actor:principal.name
   });
   if(error){const code=String(error.message||"");const safe=code.includes("ACADEMIC_TEACHER_NOT_FOUND")?"المعلم غير موجود في دليل المدرسة.":"تعذر حفظ صلاحية التحصيل. لم يتم تأكيد التعديل.";
    return reply(/INVALID|REQUIRES|UNKNOWN_SUBJECT/.test(code)?400:409,{error:safe});}
   return reply(200,{ok:true,access:data});
  }
  if(body.action==="create_year"){
   if(!principal.isGeneralAdmin)return reply(403,{error:"إنشاء الأعوام الدراسية متاح لمدير النظام العام فقط."});
   if(!validAcademicYearLabel(body.label))return reply(400,{error:"صيغة العام الدراسي يجب أن تكون مثل 2026/2027."});
   const start=validIsoDate(body.starts_on),end=validIsoDate(body.ends_on),status=body.status==="active"?"active":"planned";
   const {data,error}=await db.rpc("academic_performance_create_year",{p_label:String(body.label).trim(),p_actor:principal.name,p_status:status,p_starts_on:start,p_ends_on:end});
   if(error)return reply(String(error.message||"").includes("INVALID")?400:409,{error:"تعذر إنشاء العام الدراسي. قد يكون مسجلاً مسبقاً."});
   return reply(200,{ok:true,academic_year:data});
  }
  return reply(400,{error:"العملية الأكاديمية المطلوبة غير مدعومة."});
 }catch(error){
  console.error("Academic Performance request failed:",{action:body.action,error_code:safeErrorCode(error)});
  return reply(500,{error:"تعذر تنفيذ طلب التحصيل الدراسي حالياً."});
 }
}
Deno.serve(handle);
