import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { canReadAcademicClass, canReadAcademicClassSubject, validAcademicYearLabel, validateAccessGrant } from "./access_policy.ts";
const SUPABASE_URL=Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GENERAL_ADMIN_NAME="مدير النظام العام";
const db=createClient(SUPABASE_URL,SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Max-Age":"600","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, max-age=0",Pragma:"no-cache"};
function reply(status:number,body:Record<string,unknown>){return new Response(JSON.stringify(body),{status,headers:cors});}
function record(value:unknown):value is Record<string,unknown>{return!!value&&typeof value==="object"&&!Array.isArray(value);}
function tokenFrom(header:string|null):string|null{const m=/^Bearer ([a-f0-9]{64})$/i.exec((header||"").trim());return m?m[1].toLowerCase():null;}
async function sha256(value:string){const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return Array.from(new Uint8Array(d)).map(b=>b.toString(16).padStart(2,"0")).join("");}
type Principal={type:"admin"|"teacher"|"custom";name:string;teacherId?:number;isGeneralAdmin:boolean;adminScope?:"general"|"additional";permissions:Record<string,unknown>};
type Scope={
 canView:boolean;canImport:boolean;canApprove:boolean;canManageAccess:boolean;
 classes:string[];subjects:string[];classSubjects:string[];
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
async function readGrant(principal:Principal):Promise<Record<string,unknown>|null>{
 if(principal.isGeneralAdmin||principal.teacherId==null)return null;
 const {data,error}=await db.rpc("academic_performance_get_teacher_access",{p_teacher_id:principal.teacherId});
 if(error)throw new Error("Unable to read academic access grant");
 return record(data)?data:null;
}
function stringArray(value:unknown):string[]{
 return Array.isArray(value)?value.map(item=>String(item??"").trim()).filter(Boolean):[];
}
function denyScope():Scope{
 return{canView:false,canImport:false,canApprove:false,canManageAccess:false,classes:[],subjects:[],classSubjects:[]};
}
function compactScope(principal:Principal,grant:Record<string,unknown>|null,data:Record<string,unknown>):Scope{
 const classes=stringArray(data.classes),subjects=stringArray(data.subjects),classSubjects=stringArray(data.class_subjects);
 if(principal.isGeneralAdmin){
  return{canView:true,canImport:true,canApprove:true,canManageAccess:true,
   classes,subjects,classSubjects:[]};
 }
 if((principal.type!=="teacher"&&principal.type!=="admin")||grant?.can_view!==true)return denyScope();
 return{
  canView:true,
  canImport:grant.can_import===true,
  canApprove:grant.can_approve===true&&grant.can_import===true,
  canManageAccess:false,
  classes,subjects,classSubjects
 };
}
function safeErrorCode(error:unknown):string{
 const message=error instanceof Error?error.message:"";
 return message.match(/\\bACADEMIC_[A-Z0-9_]+\\b/)?.[0]||"UNEXPECTED_ERROR";
}
const SCOPE_ACTIONS=new Set(["bootstrap","roster","student_timeline","resolve_student_match","verify_teacher_assignments"]);
async function authenticate(req:Request,action:string):Promise<Context|null>{
 const principal=await readPrincipal(req);if(!principal)return null;

 // Access-management and year-creation requests only need a verified principal.
 // Avoid loading grants or the timetable when the requested action cannot use that scope.
 if(!SCOPE_ACTIONS.has(action)){
  return{principal,grant:null,scope:denyScope(),archive:{}};
 }

 const grant=await readGrant(principal);
 if(!principal.isGeneralAdmin&&!grant?.can_view){
  return{principal,grant,scope:denyScope(),archive:{}};
 }

 let archive:Record<string,unknown>={};
 let versionId:string|null=null;
 if(action==="bootstrap"){
  const {data,error}=await db.rpc("academic_performance_bootstrap");
  if(error||!record(data))throw new Error("تعذر تحميل الأرشيف الأكاديمي.");
  archive=data;
  const active=record(archive.active_timetable)?archive.active_timetable:null;
  versionId=active?.id?String(active.id):null;
 }

 // The SQL scope function resolves the active version when versionId is null.
 // This is one bounded RPC instead of paging through all timetable cells.
 const allowedSubjects=Array.isArray(grant?.allowed_subject_names)
  ?grant.allowed_subject_names.map(String).filter(Boolean):[];
 const {data:scopeData,error:scopeError}=await db.rpc("academic_performance_get_timetable_scope",{
  p_version_id:versionId,
  p_teacher_name:principal.name,
  p_is_general_admin:principal.isGeneralAdmin,
  p_is_subject_leader:grant?.is_subject_leader===true,
  p_allowed_subject_names:allowedSubjects
 });
 if(scopeError||!record(scopeData))throw new Error("تعذر تحميل نطاق الصلاحيات الأكاديمية.");
 const scope=compactScope(principal,grant,scopeData);
 return{principal,grant,scope,archive};
}
function validIsoDate(value:unknown):string|null{
 if(value==null||value==="")return null;const text=String(value);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(text)||!Number.isFinite(Date.parse(text+"T00:00:00Z")))throw new Error("تاريخ العام الدراسي غير صالح.");
 return text;
}
async function handle(req:Request):Promise<Response>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
 let body:unknown;try{body=await req.json();}catch{return reply(400,{error:"بيانات الطلب غير صالحة."});}
 if(!record(body)||typeof body.action!=="string")return reply(400,{error:"نوع العملية المطلوبة غير صالح."});
 try{
  const ctx=await authenticate(req,body.action);if(!ctx)return reply(401,{error:"انتهت الجلسة. أعد تسجيل الدخول إلى تطبيق المدرسة."});
  const {principal,scope,archive}=ctx;
  if(body.action==="bootstrap"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية دخول منظومة التحصيل الدراسي."});
   const subjects=(Array.isArray(archive.academic_subjects)?archive.academic_subjects:[])
    .filter((s:any)=>principal.isGeneralAdmin||scope.subjects.includes(String(s?.name||"")));
   return reply(200,{principal:{type:principal.type,name:principal.name},capabilities:{
    can_view:scope.canView,can_import:scope.canImport,can_approve:scope.canApprove,can_manage_access:scope.canManageAccess
   },scope:{classes:scope.classes,subjects:scope.subjects},archive:{
    academic_years:archive.academic_years||[],academic_periods:archive.academic_periods||[],
    academic_subjects:subjects,school_classes:scope.classes.map(name=>({name})),
    active_timetable:archive.active_timetable||null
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
  if(body.action==="student_timeline"){
   if(!scope.canView)return reply(403,{error:"لا تملك صلاحية عرض السجل الأكاديمي."});
   const studentId=Number(body.student_id);
   if(!Number.isSafeInteger(studentId)||studentId<=0)return reply(400,{error:"معرّف الطالب غير صالح."});
   const classes=principal.isGeneralAdmin?null:scope.classes;
   const subjects=principal.isGeneralAdmin?null:scope.subjects;
   if(!principal.isGeneralAdmin&&!classes.length)return reply(403,{error:"لا يوجد نطاق شعب مخول لعرض السجل."});
   const {data,error}=await db.rpc("academic_performance_get_student_timeline",{
    p_student_id:studentId,p_allowed_class_names:classes,p_allowed_subject_names:subjects,
    p_allowed_class_subjects:principal.isGeneralAdmin?null:scope.classSubjects,
    p_include_superseded:body.include_versions===true,p_offset:Number.isSafeInteger(Number(body.offset))?Math.max(0,Number(body.offset)):0,
    p_limit:Number.isSafeInteger(Number(body.limit))?Math.min(200,Math.max(1,Number(body.limit))):100
   });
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
   const {data,error}=await db.rpc("academic_performance_resolve_result_match",{
    p_result_id:resultId,p_student_id:studentId,p_actor:principal.name,
    p_confirm_identity_change:body.confirm_identity_change===true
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
