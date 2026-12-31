import { validateComponent, summarizeArchivedComponents } from "./component-archive.mjs";
import { initComponentStudentControl } from "./component-student-control.mjs";
import { initManualComponentEntry } from "./component-manual-entry.mjs";
import { finalMasteryScope, finalMasteryImpact } from "./component-archive.mjs";
import { summarizePortalPairs } from "./portal-pair-preview.mjs";
"use strict";
const $=id=>document.getElementById(id);
const ACADEMIC_THEME_STORAGE_KEY="abuDujana_academic_theme_v1";
function applyAcademicTheme(theme,persist=true){
 const selectedTheme=theme==="dark"?"dark":"light";
 document.documentElement.setAttribute("data-theme",selectedTheme);
 document.documentElement.style.colorScheme=selectedTheme;
 const toggle=$("apThemeToggle");
 const label=$("apThemeToggleLabel");
 const dark=selectedTheme==="dark";
 if(toggle){
  toggle.setAttribute("aria-pressed",String(dark));
  toggle.setAttribute("aria-label",dark?"تفعيل الوضع النهاري":"تفعيل الوضع الليلي");
  toggle.title=dark?"تفعيل الوضع النهاري":"تفعيل الوضع الليلي";
 }
 if(label)label.textContent=dark?"الوضع النهاري":"الوضع الليلي";
 const themeMeta=document.querySelector('meta[name="theme-color"]');
 if(themeMeta)themeMeta.setAttribute("content",dark?"#061521":"#F5F2EB");
 if(persist){try{localStorage.setItem(ACADEMIC_THEME_STORAGE_KEY,selectedTheme);}catch(error){}}
}
function initializeAcademicTheme(){
 let selectedTheme="light";
 try{
  const saved=localStorage.getItem(ACADEMIC_THEME_STORAGE_KEY);
  if(saved==="dark"||saved==="light")selectedTheme=saved;
 }catch(error){}
 applyAcademicTheme(selectedTheme,false);
 $("apThemeToggle")?.addEventListener("click",()=>{
  applyAcademicTheme(document.documentElement.getAttribute("data-theme")==="dark"?"light":"dark",true);
 });
}
initializeAcademicTheme();
const input=$("excelFiles"),drop=$("dropzone"),button=$("processFiles"),stageButton=$("stageFiles");
const gradeScalePanel=$("gradeScalePanel"),saveGradeScaleButton=$("saveGradeScale"),refreshImportsButton=$("refreshImports");
const selected=[];
const MAX_FILES_PER_BATCH=20,MAX_BATCH_BYTES=100*1024*1024,MAX_BATCH_ROWS=100000,MAX_BATCH_CELLS=1000000,WORKER_TIMEOUT_MS=120000;
let selectedHistoryStudentId=null,historyOffset=0,historyNextOffset=null,historyBusy=false,historyChartRecords=[];
let lastExecutiveAnalytics=null,lastExecutivePeriodId="",lastExecutiveClassName="",executiveExportBusy=false;
let currentReviewImport=null,reviewNextOffset=null,reviewBusy=false;
let parsed=[],busy=false,currentBatchId=null,lastImports=[],batchStaged=false;
const periodAnalyticsCache=new Map(),periodComparisonCache=new Map(),studentTimelineCache=new Map(),studentSearchCache=new Map(),improvementPlanCache=new Map(),reportArchiveCache=new Map();
const improvementPlanActionDrafts=new Map();
let lastGeneratedReport=null;
function status(value){$("selectionSummary").textContent=value;}
function bytes(value){return value<1024?value+" B":value<1048576?(value/1024).toFixed(1)+" KB":(value/1048576).toFixed(1)+" MB";}
function count(value){return new Intl.NumberFormat("ar-OM").format(value);}
const ACADEMIC_API_URL="https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/academic-performance";
const ACADEMIC_API_KEY="sb_publishable_xHm5_31UUMAQwpegIxhOTg_iiGdFLW5";
const APP_AUTH_SESSION_KEY="abuDujana_appSession";
let liveBootstrap=null;
let componentResultsAvailable=false;
let componentStudentControl=null;
const ACADEMIC_EMBEDDED_ADMIN_MODE=new URLSearchParams(location.search).get("mode")==="admin";
const ACADEMIC_EMBEDDED=new URLSearchParams(location.search).get("embed")==="1";
function canManageAcademicWorkspace(){return ACADEMIC_EMBEDDED_ADMIN_MODE&&liveBootstrap?.principal?.is_general_admin===true;}
function canViewSchoolwideAcademic(){return liveBootstrap?.principal?.is_general_admin===true||liveBootstrap?.capabilities?.can_view_schoolwide===true;}
function canViewGradeToppers(){return liveBootstrap?.capabilities?.can_view_grade_toppers===true;}
function canPrintGradeToppers(){return liveBootstrap?.capabilities?.can_print_grade_toppers===true;}
function canIssueSubjectCertificates(){return liveBootstrap?.capabilities?.can_issue_subject_certificates===true;}
let lastImportsPeriodId="",importsRequest=null;
let lastGradeScaleKey="",gradeScaleRequest=null,lastGradeScaleCoverageKey="",gradeScaleCoverageRequest=null;

function readAppSessionToken(){
 try{
  const token=sessionStorage.getItem(APP_AUTH_SESSION_KEY)||"";
  return /^[a-f0-9]{64}$/i.test(token)?token:"";
 }catch(error){return"";}
}
// Only these three actions are strictly read-only on the server. Share
// identical overlapping calls within the same token, never completed data.
// All other actions (including uploads) conservatively break sharing so a
// read started before a grade change cannot satisfy a subsequent read.
const ACADEMIC_SHARED_COMPONENT_READS=new Set(["component_marks","component_mastery","component_list"]);
const academicComponentReads=new Map();
let academicReadToken="",academicReadBarriers=0;
function beginAcademicReadBarrier(){
 academicComponentReads.clear();academicReadBarriers++;
 return()=>{academicReadBarriers--;academicComponentReads.clear();};
}
function syncAcademicReadToken(token){
 if(academicReadToken!==token){academicComponentReads.clear();academicReadToken=token;}
}
async function sendAcademicRequest(body,token){
 const response=await fetch(ACADEMIC_API_URL,{
  method:"POST",
  headers:{
   "Content-Type":"application/json",
   apikey:ACADEMIC_API_KEY,
   Authorization:"Bearer "+token
  },
  body,
  cache:"no-store",
  credentials:"omit"
 });
 let data={};try{data=await response.json();}catch(error){}
 if(!response.ok)throw new Error(data.error||"تعذر التحقق من صلاحيات منظومة التحصيل.");
 return data;
}
async function academicRequest(action,payload={}){
 const token=readAppSessionToken();
 syncAcademicReadToken(token);
 if(!token)throw new Error("افتح منظومة التحصيل من تبويب تطبيق المدرسة بعد تسجيل الدخول.");
 const request={action,...payload},body=JSON.stringify(request);
 if(!ACADEMIC_SHARED_COMPONENT_READS.has(request.action)){
  const end=beginAcademicReadBarrier();
  try{return await sendAcademicRequest(body,token);}finally{end();}
 }
 if(academicReadBarriers>0){
  const data=await sendAcademicRequest(body,token);
  if(readAppSessionToken()!==token)throw new Error("تغيرت جلسة الدخول؛ أعد فتح منظومة التحصيل.");
  return data;
 }
 let pending=academicComponentReads.get(body);
 if(!pending){
  pending=sendAcademicRequest(body,token);
  academicComponentReads.set(body,pending);
  const cleanup=()=>{if(academicComponentReads.get(body)===pending)academicComponentReads.delete(body);};
  pending.then(cleanup,cleanup);
 }
 const data=await pending;
 if(readAppSessionToken()!==token)throw new Error("تغيرت جلسة الدخول؛ أعد فتح منظومة التحصيل.");
 // Independent consumers must not mutate the result held by another view.
 return typeof structuredClone==="function"?structuredClone(data):JSON.parse(JSON.stringify(data));
}
async function academicUpload(payload,file){
 const token=readAppSessionToken();
 syncAcademicReadToken(token);
 if(!token)throw new Error("افتح منظومة التحصيل من تطبيق المدرسة بعد تسجيل الدخول.");
 const end=beginAcademicReadBarrier();
 try{
  const form=new FormData();
  form.append("payload",JSON.stringify({action:"upload_source",...payload}));
  form.append("file",file,file.name);
  const response=await fetch(ACADEMIC_API_URL,{
   method:"POST",
   headers:{apikey:ACADEMIC_API_KEY,Authorization:"Bearer "+token},
   body:form,cache:"no-store",credentials:"omit"
  });
  let data={};try{data=await response.json();}catch(error){}
  if(!response.ok)throw new Error(data.error||"تعذر حفظ الملف الأصلي في الأرشيف الخاص.");
  return data;
 }finally{end();}
}
function currentAcademicContext(){
 const periodId=liveBootstrap?$("academicTerm").value:"";
 const className=liveBootstrap?$("classNameSelect").value:$("className").value.trim();
 return{periodId,className};
}
function currentSubjects(){
 return Array.isArray(liveBootstrap?.archive?.academic_subjects)?liveBootstrap.archive.academic_subjects:[];
}
function subjectById(id){
 return currentSubjects().find(subject=>subject.id===id)||null;
}
function gradeNumberForClassName(value){
 const parts=String(value||"").split("/").map(part=>part.trim());
 return parts.find(part=>["9","10","11","12"].includes(part))||"";
}
function academicClassSortParts(value){
 const parts=String(value||"").split("/").map(part=>part.trim());
 if(parts.length!==2)return null;
 const first=Number(parts[0]),second=Number(parts[1]),grades=[9,10,11,12];
 if(!Number.isSafeInteger(first)||!Number.isSafeInteger(second))return null;
 if(grades.includes(second)&&first>0)return{grade:second,section:first};
 if(grades.includes(first)&&second>0)return{grade:first,section:second};
 return null;
}
function sortAcademicClassNames(values){
 const names=Array.isArray(values)?[...new Set(values.map(value=>String(value||"").trim()).filter(Boolean))]:[];
 return names.sort((left,right)=>{
  const a=academicClassSortParts(left),b=academicClassSortParts(right);
  if(a&&b)return a.grade-b.grade||a.section-b.section||left.localeCompare(right,"ar",{numeric:true});
  if(a)return -1;
  if(b)return 1;
  return left.localeCompare(right,"ar",{numeric:true});
 });
}
function stageLabelForGrade(value){
 const labels={"9":"التاسع","10":"العاشر","11":"الحادي عشر","12":"الثاني عشر"};
 const grade=String(value||"");
 return labels[grade]?"الصف "+labels[grade]:"";
}
function populateGradeScaleClassChoices(preferred){
 const grade=String($("gradeScaleGrade")?.value||"");
 const select=$("gradeScaleClass");
 if(!select)return;
 const classes=sortAcademicClassNames(liveBootstrap?.scope?.classes);
 const matching=classes.filter(name=>gradeNumberForClassName(name)===grade);
 select.replaceChildren();
 for(const name of matching)select.append(option(name,name));
 const requested=matching.includes(String(preferred||""))?String(preferred):"";
 select.value=requested||matching[0]||"";
}
function updateGradeScaleScopeControls(){
 const scope=$("gradeScaleScope")?.value||"class_subject";
 const classWrap=$("gradeScaleClassWrap"),subjectWrap=$("gradeScaleSubjectWrap"),hint=$("gradeScaleScopeHint");
 if(classWrap)classWrap.hidden=scope!=="class_subject";
 if(subjectWrap)subjectWrap.hidden=scope==="grade_wide";
 if(hint){
  hint.textContent=scope==="grade_wide"
   ?"سيُستخدم هذا المعيار لجميع مواد وشعب الصف المختار، ما لم يُعرّف استثناء أكثر تخصيصاً."
   :scope==="grade_subject"
   ?"سيُستخدم هذا المعيار للمادة المختارة في جميع شعب الصف، ويمكن تخصيص شعبة لاحقاً."
   :"سيُستخدم هذا المعيار للمادة المختارة في الشعبة المحددة فقط، وله الأولوية على معيار المادة أو الصف العام.";
 }
}
function currentGradeScaleTarget(){
 const grade=String($("gradeScaleGrade")?.value||"");
 const scope=String($("gradeScaleScope")?.value||"class_subject");
 return{
  grade,stageLabel:stageLabelForGrade(grade),
  className:scope==="class_subject"?String($("gradeScaleClass")?.value||""):"",
  subjectId:scope==="grade_wide"?"":String($("gradeScaleSubject")?.value||""),
  scope
 };
}
function stageLabelForClass(className){
 const parts=String(className||"").split("/");
 const values=parts.map(value=>Number(value));
 const grade=values.find(value=>Number.isInteger(value)&&value>=9&&value<=12)||
  values.find(value=>Number.isInteger(value)&&(value===7||value===8))||values[0]||values[1];
 const labels={7:"السابع",8:"الثامن",9:"التاسع",10:"العاشر",11:"الحادي عشر",12:"الثاني عشر"};
 return labels[grade]?"الصف "+labels[grade]:"الصف "+grade;
}
function portalComponents(){
 return parsed.flatMap(result=>(result.sheets||[]).map(sheet=>sheet.portalComponent).filter(Boolean));
}
function renderPortalPreview(){
 const host=$("portalPairPreview"),components=portalComponents();
 host.replaceChildren();host.hidden=!components.length;
 if(!components.length)return;
 const heading=el("h3","","معاينة نسبة الإتقان في الاختبار النهائي والتقويم المستمر");
 host.append(heading,el("p","","معاينة غير معتمدة وفق 40/60 وعتبتي 45/60 للإتقان و50/100 للنجاح، الإتقان من درجات الاختبار النهائي الصالحة وحدها، والنجاح والفجوة من الدرجات مكتملة الجزأين. لم تُطابق الهويات أو المعايير الرسمية أو تُحفظ النتائج بعد."));
 const className=$("classNameSelect").value||$("className").value.trim();
 const {summaries,errors}=summarizePortalPairs(components,className);
 for(const error of errors)host.append(el("p","ap-duplicate",error));
 for(const group of summaries){
  const card=el("article","ap-file-card");
  card.append(el("strong","",group.subject));
  if(group.issue)card.append(el("p","ap-duplicate",group.issue));
  if(group.metrics){
   const m=group.metrics, pct=v=>v==null?"—":v+"%";
   card.append(el("p","","الأسماء مكتملة الدرجات: "+count(group.pairedCount)+" • ناقصة: "+count(group.incompleteCount)));
   card.append(el("p","","نسبة الإتقان في الاختبار النهائي: "+pct(m.masteryPct)+" ("+m.masteredCount+"/"+m.testedCount+") • النجاح الاسترشادي: "+pct(m.passPct)));
   card.append(el("p","","متوسط التقويم: "+pct(m.avgContinuousPct)+" • متوسط الاختبار: "+pct(m.avgFinalPct)+" • الفجوة (نقطة مئوية): "+(m.gapContinuousVsFinalPct??"—")));
  }
  host.append(card);
 }
 host.append(el("p","ap-duplicate","الحفظ الرسمي لهذه الكشوف متوقف حتى اكتمال مسار الدمج الخادمي. لا تُرفع أي دفعة مختلطة معها."));
}
function updateStageButton(){
 if(!stageButton)return;
 const canImport=canManageAcademicWorkspace()&&liveBootstrap?.capabilities?.can_import===true;
 const validSheets=parsed.flatMap(result=>result.error?[]:(result.inspected?.sheets||[]).filter(sheet=>sheet.extraction?.ok));
 const allConfirmed=validSheets.length>0&&validSheets.every(sheet=>Boolean(sheet.selectedSubjectId));
 stageButton.disabled=!canImport||busy||batchStaged||!parsed.length||Boolean(contextError())||!allConfirmed||portalComponents().length>0;
}
function option(label,value,disabled=false){
 const node=document.createElement("option");
 node.value=value;node.textContent=label;node.disabled=disabled;
 return node;
}
function termStatusLabel(status){
 return({
  awaiting_results:"بانتظار النتائج الرسمية",
  importing:"استيراد جارٍ",
  review:"قيد المراجعة",
  approved:"معتمد",
  archived:"مؤرشف"
 })[status]||"غير محدد";
}
function populateLiveTerms(){
 const yearId=$("academicYearSelect").value;
 const terms=(liveBootstrap?.archive?.academic_periods||[])
  .filter(period=>period.academic_year_id===yearId)
  .sort((a,b)=>(a.term_code==="first"?0:1)-(b.term_code==="first"?0:1));
 const select=$("academicTerm");
 select.replaceChildren();
 if(!terms.length){
  select.append(option("لا توجد فترات لهذا العام","",true));
  select.value="";
  return;
 }
 for(const period of terms){
  const label=period.term_code==="first"?"الفصل الدراسي الأول":"الفصل الدراسي الثاني";
  select.append(option(label+" — "+termStatusLabel(period.status),period.id,period.status==="archived"));
 }
 const available=terms.find(period=>period.status!=="archived");
 select.value=available?.id||"";
}
function applyLiveBootstrap(data){
 liveBootstrap=data;
 if(!componentStudentControl)componentStudentControl=initComponentStudentControl({
  root:$("componentStudentControl"),apiRequest:academicRequest,
  getPeriod:()=>String($("academicTerm")?.value||""),
  canManage:()=>canManageAcademicWorkspace()
 });
 const isGeneralAdmin=data?.principal?.is_general_admin===true;
 const canManage=canManageAcademicWorkspace();
 const canView=data?.capabilities?.can_view===true;
 const canSchoolRead=isGeneralAdmin||data?.capabilities?.can_view_schoolwide===true;
 const canViewToppers=data?.capabilities?.can_view_grade_toppers===true;
 const canSubjectCertificates=data?.capabilities?.can_issue_subject_certificates===true;
 const canPrintReports=data?.capabilities?.can_print_reports===true;
 if(ACADEMIC_EMBEDDED_ADMIN_MODE&&!isGeneralAdmin)throw new Error("مركز قيادة التحصيل الدراسي متاح لمدير النظام العام فقط.");
 document.body.classList.toggle("ap-embedded-admin",canManage&&ACADEMIC_EMBEDDED);
 document.body.classList.toggle("ap-readonly-view",canView&&!canManage);
 // Access grants are managed only in the main app under Beneficiaries > Permissions.
 $("academicAccessNav").hidden=true;
 $("academicAccessPanel").hidden=true;
 $("legacyAcademicAccessNav").hidden=true;
 $("apAdminNavGroup").hidden=!canManage;
 $("academicSubjectsPanel").hidden=!canManage;
 const navVisibility={
  apNavAnalytics:canView,apNavToppers:canView&&canViewToppers,apNavSubjectCertificates:canSubjectCertificates,apNavComparison:canView,apNavImport:canManage,
  apNavFiles:canManage,apNavImports:canManage,apNavTimeline:canView,
  apNavPlans:canView,apNavReports:canView,apNavCriteria:canManage,
  apNavSubjects:canManage,academicAccessNav:false
 };
 for(const [id,visible] of Object.entries(navVisibility)){const link=$(id);if(link)link.hidden=!visible;}
 $("importWorkspace").hidden=!canManage;
 $("academicFilesPanel").hidden=!canManage;
 $("componentArchivePanel").hidden=!canManage||data?.capabilities?.can_manage_component_archive!==true;
 setupAssessmentControls(data,canManage);
 setupTopperScope(data);
 $("finalMasteryPanel").hidden=!canView||data?.capabilities?.can_view_component_mastery!==true;
 $("planFinalMasteryTargetWrap").hidden=!canManage||data?.capabilities?.can_manage_component_archive!==true;
 const masteryReportOption=$("reportType").querySelector('option[value="final_exam_mastery"]');
 const marksReportOption=$("reportType").querySelector('option[value="component_marks"]');
 if(canView&&data?.capabilities?.can_view_component_mastery===true){
  if(!masteryReportOption)$("reportType").append(option("نسبة الإتقان في الاختبار النهائي","final_exam_mastery"));
 }else masteryReportOption?.remove();
 if(canView&&data?.capabilities?.can_view_component_marks===true){
  if(!marksReportOption)$("reportType").append(option("كشف درجات التقويم المستمر والاختبار النهائي","component_marks"));
 }else marksReportOption?.remove();
 $("processingPanel").hidden=!canManage;
 $("resultsPanel").hidden=!canManage;
 $("importsPanel").hidden=!canManage;
 $("planDraftForm").hidden=!canManage;
 $("gradeScalePanel").hidden=!canManage;
 $("academicSubjectsPanel").hidden=!canManage;
 $("periodComparisonPanel").hidden=!canView;
 $("academicToppersPanel").hidden=!canView||!canViewToppers;
 $("academicSubjectCertificatePanel").hidden=!canSubjectCertificates;
 $("improvementPlansPanel").hidden=!canView;
 $("academicReportsPanel").hidden=!canView;
 $("saveAcademicReport").hidden=!canManage;
 $("printAcademicReport").hidden=!canPrintReports;
 $("wordAcademicReport").hidden=!canPrintReports;
 $("excelAcademicReport").hidden=!canPrintReports;
 $("exportTopperCertificatesPDF").hidden=!canPrintGradeToppers();
 $("exportCurrentCertificatePDF").hidden=!canPrintGradeToppers();
 $("printTopperCertificate").hidden=!canPrintGradeToppers();
 $("includePreviousVersions").checked=false;
 $("includePreviousVersions").disabled=!canManage;
 const workspaceNav=$("apWorkspaceNav");
 if(workspaceNav){
  for(const link of workspaceNav.querySelectorAll("a")){
   const href=link.getAttribute("href")||"";
   link.hidden=(!canManage&&["#importWorkspace","#importsPanel"].includes(href))||
    (href==="#improvementPlansPanel"&&!canView)||(href==="#academicReportsPanel"&&!canView)||
    (href==="#studentHistoryPanel"&&!canView)||(href==="#periodAnalyticsPanel"&&!canView)||
    (href==="#periodComparisonPanel"&&!canView)||
    (href==="#academicToppersPanel"&&(!canView||!canViewToppers))||
    (href==="#academicSubjectCertificatePanel"&&!canSubjectCertificates)||
    (href==="#academicSubjectsPanel"&&!canManage)||href==="#academicAccessPanel";
  }
 }
 const mobileNav=$("apMobileNav");
 if(mobileNav){
  mobileNav.hidden=!canView;
  for(const link of mobileNav.querySelectorAll("a[href^='#']")){
   const target=document.getElementById(link.getAttribute("href").slice(1));
   link.hidden=!canView||target?.hidden===true;
  }
 }
 const years=Array.isArray(data?.archive?.academic_years)?data.archive.academic_years:[];
 const classes=sortAcademicClassNames(data?.scope?.classes);
 const allPeriods=Array.isArray(data?.archive?.academic_periods)?data.archive.academic_periods:[];
 const subjectPeriod=$("subjectCertificatePeriod"),subjectPair=$("subjectCertificatePair");
 if(subjectPeriod){
  const prior=subjectPeriod.value;
  subjectPeriod.replaceChildren(option("اختر الفترة الدراسية",""));
  for(const period of allPeriods){
   const year=years.find(item=>item.id===period.academic_year_id)?.label||"عام غير محدد";
   subjectPeriod.append(option(year+" — "+(period.term_code==="first"?"الفصل الأول":"الفصل الثاني")+" • "+termStatusLabel(period.status),period.id));
  }
  if(allPeriods.some(period=>period.id===prior))subjectPeriod.value=prior;
  else if(allPeriods.length)subjectPeriod.value=allPeriods.find(period=>period.status!=="archived")?.id||allPeriods[0].id;
 }
 if(subjectPair){
  const prior=subjectPair.value;
  subjectPair.replaceChildren(option("اختر الشعبة والمادة",""));
  const pairs=Array.isArray(data?.scope?.certificate_class_subjects)?data.scope.certificate_class_subjects:(Array.isArray(data?.scope?.class_subjects)?data.scope.class_subjects:[]);
  for(const pair of pairs){
   const parts=String(pair).split("\u001f"),cls=parts[0]||"",subject=parts[1]||"";
   if(cls&&subject)subjectPair.append(option(cls+" — "+subject,pair));
  }
  if([...subjectPair.options].some(item=>item.value===prior))subjectPair.value=prior;
 }
 const yearById=new Map(years.map(year=>[year.id,year.label]));
 const comparisonA=$("comparisonPeriodA"),comparisonB=$("comparisonPeriodB"),comparisonClass=$("comparisonClass");
 comparisonA.replaceChildren();comparisonB.replaceChildren();comparisonClass.replaceChildren(option("جميع الشعب المصرح بها",""));
 for(const period of allPeriods){
  const label=(yearById.get(period.academic_year_id)||"عام غير محدد")+" — "+(period.term_code==="first"?"الفصل الأول":"الفصل الثاني")+" • "+termStatusLabel(period.status);
  comparisonA.append(option(label,period.id));comparisonB.append(option(label,period.id));
 }
 if(allPeriods.length>1){comparisonA.value=allPeriods[allPeriods.length-2].id;comparisonB.value=allPeriods[allPeriods.length-1].id;}
 const yearSelect=$("academicYearSelect"),classSelect=$("classNameSelect"),historyClassSelect=$("historyClass"),analyticsClassSelect=$("analyticsClass");
 yearSelect.replaceChildren();
 for(const year of years){
  yearSelect.append(option(year.label+" — "+(year.status==="active"?"العام الحالي":year.status==="planned"?"مخطط":"أرشيف"),year.id));
 }
 classSelect.replaceChildren();
 historyClassSelect.replaceChildren(option("جميع الشعب المصرح بها",""));
 analyticsClassSelect.replaceChildren(option("جميع الشعب المصرح بها",""));
 for(const className of classes){
  classSelect.append(option(className,className));
  historyClassSelect.append(option(className,className));
  analyticsClassSelect.append(option(className,className));
  comparisonClass.append(option(className,className));
 }
 if(years.length){
  const active=years.find(year=>year.status==="active")||years[0];
  yearSelect.value=active.id;
  $("academicYear").hidden=true;yearSelect.hidden=false;
  populateLiveTerms();
 }
 if(classes.length){
  classSelect.value=classes[0];
  $("className").hidden=true;classSelect.hidden=false;
 }
 const canImport=canManage&&data?.capabilities?.can_import===true;
 $("apiConnectionStatus").textContent="جلسة التطبيق موثّقة • نطاق الصلاحيات محمّل";
 $("apiConnectionStatus").setAttribute("data-state","connected");
 $("apiConnectionStatus").parentElement?.setAttribute("data-state","connected");
 $("moduleNoticeTitle").textContent=canManage
  ?"اتصال موثّق • إدارة الأرشيف والاستيراد متاحة"
  :"اتصال موثّق • عرض النتائج المعتمدة ضمن النطاق الممنوح";
 $("moduleNoticeMessage").textContent=canManage
  ?"أنت داخل مركز قيادة التحصيل. تُقرأ ملفات Excel داخل عامل مستقل وتبقى النتائج غير معتمدة حتى اكتمال المطابقة والمراجعة والتوثيق."
  :"تُعرض النتائج والرسوم والتقارير من البيانات الأكاديمية المعتمدة فقط. أدوات الرفع والتعديل والاعتماد وإعدادات المنظومة متاحة لمدير النظام العام حصراً.";
 const tagContainer=document.querySelector(".ap-hero-tags");
 if(tagContainer&&!canManage){
  tagContainer.replaceChildren(...["نتائج معتمدة","تحليلات الأداء","السجل الأكاديمي"].map(label=>{
   const tag=document.createElement("span");tag.textContent=label;return tag;
  }));
 }
 for(const value of ["improvement_plans","supervisory_visit_pack"]){
  const reportOption=$("reportType").querySelector('option[value="'+value+'"]');
  if(reportOption)reportOption.disabled=!canManage;
 }
 $("reportScopeType").value=canSchoolRead?"school":"class";
 for(const opt of $("reportScopeType").options){
  if(["grade","school","student"].includes(opt.value))opt.hidden=!canSchoolRead;
 }
 $("reportType").querySelector('option[value="student_profile"]').disabled=!canSchoolRead;
 $("reportType").querySelector('option[value="top_students"]').disabled=!canViewToppers;
 $("reportType").querySelector('option[value="by_grade"]').disabled=!canSchoolRead;
 for(const opt of $("planScopeType").options)if(["grade","school"].includes(opt.value))opt.hidden=!canManage;
 populatePlanScopeKeys();populateReportScopeKeys();onReportTypeChange();
 const subjectSelect=$("gradeScaleSubject");subjectSelect.replaceChildren();
 for(const subject of(data?.archive?.academic_subjects||[]))subjectSelect.append(option(subject.name,subject.id));
 if(!subjectSelect.value&&subjectSelect.options.length)subjectSelect.value=subjectSelect.options[0].value;
 const scaleGrade=$("gradeScaleGrade");
 const currentGrade=gradeNumberForClassName($("classNameSelect").value||data?.scope?.classes?.[0]||"");
 if(scaleGrade&&currentGrade)scaleGrade.value=currentGrade;
 populateGradeScaleClassChoices($("classNameSelect").value);
 updateGradeScaleScopeControls();

 if(ACADEMIC_EMBEDDED&&!canManage){
  $("moduleNoticeTitle").textContent="لا تملك صلاحية مركز قيادة التحصيل";
  $("moduleNoticeMessage").textContent="يُفتح هذا القسم من لوحة التحكم لمدير النظام العام فقط.";
 }
 updateStageButton();
 initManualComponentEntry({
  apiRequest:academicRequest,
  getBootstrap:()=>liveBootstrap,
  sortClasses:sortAcademicClassNames
 });
}
async function loadAcademicBootstrap(){
 if(!readAppSessionToken()){
  $("apiConnectionStatus").textContent="معاينة محلية — افتح الوحدة من التطبيق للاتصال بالأرشيف";
  $("apiConnectionStatus").setAttribute("data-state","local");
  $("apiConnectionStatus").parentElement?.setAttribute("data-state","local");
  updateSelection();
  return;
 }
 $("apiConnectionStatus").textContent="جارٍ التحقق من جلسة التطبيق والصلاحيات…";
 try{
  const data=await academicRequest("bootstrap");
  if(data?.capabilities?.can_view!==true)throw new Error("لا تملك صلاحية دخول منظومة التحصيل الدراسي.");
  applyLiveBootstrap(data);
  renderPeriodOverview();
 }catch(error){
  $("apiConnectionStatus").textContent="تعذر تحميل النطاق الأكاديمي — المعاينة فقط";
  $("apiConnectionStatus").setAttribute("data-state","error");
  $("apiConnectionStatus").parentElement?.setAttribute("data-state","error");
  $("processingMessage").textContent=error?.message||"تعذر الاتصال بخدمة التحصيل.";
 }
 updateSelection();
 void loadGradeScale();
 void loadImports();
 void loadSavedComponentResults();
}
function contextError(){
 const live=liveBootstrap!==null;
 const year=live?$("academicYearSelect").value:$("academicYear").value.trim();
 const term=$("academicTerm").value;
 const className=live?$("classNameSelect").value:$("className").value.trim();
 if(!year)return"اختر العام الدراسي.";
 if(!term)return"اختر الفصل الدراسي.";
 if(!className)return"اختر الشعبة كما تظهر في دليل المدرسة.";
 if(live){
  const period=(liveBootstrap.archive.academic_periods||[]).find(item=>item.id===term);
  if(!period||period.academic_year_id!==year)return"الفصل الدراسي لا يتبع العام المحدد.";
  if(period.status==="archived")return"هذه الفترة مؤرشفة ولا تقبل استيراداً جديداً.";
 }else if(!/^\d{4}\/\d{4}$/.test(year)||Number(year.slice(5))!==Number(year.slice(0,4))+1){
  return"أدخل العام الدراسي بالصيغة 2026/2027.";
 }
 return"";
}
function updateSelection(){
 const size=selected.reduce((sum,file)=>sum+file.size,0);
 status(selected.length?selected.length+" ملف • "+bytes(size)+(liveBootstrap?" • جاهز للقراءة والحفظ وفق الصلاحية":" • معاينة على هذا الجهاز"):"لم يتم اختيار ملفات بعد");
 button.disabled=!selected.length||busy||Boolean(contextError());
 $("clearSelectedFiles").disabled=busy||(!selected.length&&!parsed.length);
 updateStageButton();
}
function clearLocalImportPreview(){
 parsed=[];batchStaged=false;currentBatchId=null;
 $("fileResults").replaceChildren();renderPortalPreview();
 $("resultsPanel").hidden=true;$("processingPanel").hidden=true;
}
$("clearSelectedFiles").addEventListener("click",()=>{
 if(busy)return;
 selected.splice(0);input.value="";clearLocalImportPreview();updateSelection();
});
function addFiles(list){
 if(busy)return;
 const beforeCount=selected.length;
 const candidates=Array.from(list||[]),known=new Set(selected.map(file=>file.name+"|"+file.size+"|"+file.lastModified));
 let rejected=0;
 for(const file of candidates){
  const extension=file.name.split(".").pop().toLowerCase(),key=file.name+"|"+file.size+"|"+file.lastModified;
  const nextSize=selected.reduce((sum,item)=>sum+item.size,0)+file.size;
  if(!["xls","xlsx","xlsm","xlsb"].includes(extension)||file.size<=0||file.size>25*1024*1024||
     known.has(key)||selected.length>=MAX_FILES_PER_BATCH||nextSize>MAX_BATCH_BYTES){rejected++;continue;}
  known.add(key);selected.push(file);
 }
 if(selected.length!==beforeCount)clearLocalImportPreview();
 input.value="";updateSelection();
 if(rejected)status($("selectionSummary").textContent+" • تم استبعاد "+rejected+" ملف لمخالفته حدود النوع أو الحجم أو العدد");
}
input.addEventListener("change",event=>addFiles(event.target.files));
for(const name of["dragenter","dragover"])drop.addEventListener(name,event=>{event.preventDefault();drop.classList.add("is-dragging");});
for(const name of["dragleave","drop"])drop.addEventListener(name,event=>{event.preventDefault();drop.classList.remove("is-dragging");});
drop.addEventListener("drop",event=>addFiles(event.dataTransfer&&event.dataTransfer.files));
for(const id of["academicYear","className"])$(id).addEventListener("input",()=>{renderPortalPreview();updateSelection();});
$("academicYearSelect").addEventListener("change",()=>{
 if(liveBootstrap)populateLiveTerms();
 clearGradeToppers();resetExecutiveCommandCenter("اختر الفترة وحمّل تحليلها الفعلي لإتاحة التقرير التنفيذي.");
 updateSelection();
 $("periodAnalyticsResults").hidden=true;
 $("periodAnalyticsStatus").textContent="تغير العام الدراسي؛ حمّل تحليل الفترة الجديدة.";
 void loadGradeScale(true);
 resetGradeScaleCoverage();
 void loadImports(true);
 void loadImprovementPlans(true);
});
$("academicTerm").addEventListener("change",()=>{
 updateSelection();
 $("periodAnalyticsResults").hidden=true;
 $("periodAnalyticsStatus").textContent="تغيرت الفترة؛ حمّل التحليل لقراءة نتائجها المعتمدة.";
 void loadGradeScale(true);
 resetGradeScaleCoverage();
 void loadImports(true);
 void loadImprovementPlans(true);
});
$("classNameSelect").addEventListener("change",()=>{
 renderPortalPreview();updateSelection();
 void loadGradeScale(true);
});
function renderFileResult(result,fileIndex){
 const card=document.createElement("article");
 card.className="ap-file-card"+(result.error?" ap-file-card-error":"");
 const head=document.createElement("div");head.className="ap-file-head";
 const wrap=document.createElement("div"),name=document.createElement("div"),meta=document.createElement("div");
 name.className="ap-file-name";name.textContent=result.fileName||"ملف دون اسم";meta.className="ap-file-meta";
 const flag=document.createElement("span");flag.className="ap-file-status";
 if(result.error){
  flag.classList.add("ap-file-status-error");flag.textContent="تعذر تحليل هذا الملف";meta.textContent=result.error;
  wrap.append(name,meta);head.append(wrap,flag);card.append(head);return card;
 }
 const inspected=window.AcademicImportCore.inspectWorkbookFile(
  result,$("classNameSelect").value||$("className").value.trim(),null,currentSubjects()
 );
 result.inspected=inspected;
 meta.textContent=inspected.sheets.length+" ورقة • بصمة SHA-256: "+inspected.sha256.slice(0,16)+"…";
 wrap.append(name,meta);flag.textContent="تمت القراءة محلياً";head.append(wrap,flag);card.append(head);
 const list=document.createElement("div");list.className="ap-sheet-list";
 inspected.sheets.forEach((sheet,sheetIndex)=>{
  const row=document.createElement("div");row.className="ap-sheet";
  const left=document.createElement("div"),title=document.createElement("strong"),detail=document.createElement("small");
  title.textContent=sheet.name;
  detail.textContent=sheet.extraction.ok
   ?count(sheet.extraction.rowCount)+" سجل • "+count(sheet.extraction.numericScoreCount)+" درجة رقمية • "+
    (sheet.extraction.duplicateRows.length?"تكرارات أسماء تحتاج مراجعة":"لا تكرار داخل هذه الورقة")
   :sheet.extraction.error;
  left.append(title,detail);
  const right=document.createElement("div");right.className="ap-sheet-select-wrap";
  const label=document.createElement("label");label.textContent="تأكيد المادة:";
  const select=document.createElement("select");select.className="ap-subject-select";
  select.append(option("اختر المادة لتأكيدها…","",true));
  for(const subject of currentSubjects())select.append(option(subject.name,subject.id));
  if(sheet.subject.status==="matched"&&sheet.subject.subject?.id){
   const suggested=document.createElement("small");suggested.textContent="اقتراح المحرك: "+sheet.subject.subject.name+" — يرجى التأكيد يدوياً.";
   right.append(suggested);
  }else if(sheet.subject.status==="ambiguous"){
   const suggested=document.createElement("small");suggested.textContent="أكثر من مادة محتملة: "+sheet.subject.candidates.map(item=>item.name).join("، ");
   right.append(suggested);
  }else if(sheet.subject.suggestion){
   const suggested=document.createElement("small");suggested.textContent="اقتراح من اسم الملف/الورقة: "+sheet.subject.suggestion;
   right.append(suggested);
  }
  select.disabled=!sheet.extraction.ok||liveBootstrap?.capabilities?.can_import!==true;
  select.value=sheet.selectedSubjectId||"";
  select.addEventListener("change",()=>{
   sheet.selectedSubjectId=select.value||null;
   updateStageButton();
  });
  right.append(label,select);
  row.append(left,right);list.append(row);
  if(sheet.extraction.ok&&sheet.extraction.duplicateRows.length){
   const warning=document.createElement("div");warning.className="ap-duplicate";
   warning.textContent="أسماء مكررة: "+sheet.extraction.duplicateRows.slice(0,5).map(item=>item.name).join("، ")+" — لن تدمج تلقائياً.";
   list.append(warning);
  }
  if(sheet.extraction.ok&&sheet.extraction.missingScoreCount){
   const warning=document.createElement("div");warning.className="ap-duplicate";
   warning.textContent="درجات فارغة لعدد "+count(sheet.extraction.missingScoreCount)+" من السجلات؛ لن تُحسب صفراً وستحتاج إلى تصنيف أو تصحيح.";
   list.append(warning);
  }
 });
 card.append(list);return card;
}
async function stageFiles(){
 const contextErrorMessage=contextError();
 if(contextErrorMessage){$("processingMessage").textContent=contextErrorMessage;return;}
 if(busy||batchStaged||!parsed.length||!canManageAcademicWorkspace()||liveBootstrap?.capabilities?.can_import!==true||portalComponents().length)return;
 const {periodId,className}=currentAcademicContext();
 if(!periodId||!className)return;
 const valid=parsed.filter(result=>!result.error&&result.sourceFile&&
  (result.inspected?.sheets||[]).some(sheet=>sheet.extraction?.ok));
 if(!valid.length){$("processingMessage").textContent="لا توجد ملفات سليمة جاهزة للحفظ.";return;}
 busy=true;stageButton.disabled=true;updateSelection();
 $("processingPanel").hidden=false;$("processingTitle").textContent="جاري حفظ المصادر وتجهيز المواد";
 $("overallProgress").textContent="0%";$("overallProgressBar").style.width="0%";
 let uploaded=0,failed=0,totalImports=0;
 try{
  const batchResponse=await academicRequest("create_import_batch",{
   period_id:periodId,class_name:className,expected_file_count:parsed.length
  });
  currentBatchId=batchResponse.batch?.id;
  if(!currentBatchId)throw new Error("تعذر إنشاء دفعة الاستيراد.");
  for(let index=0;index<parsed.length;index++){
   const result=parsed[index];
   $("processingMessage").textContent="معالجة الملف "+(index+1)+" من "+parsed.length+": "+String(result.fileName||"");
   if(result.error){
    failed++;
    try{
     await academicRequest("record_batch_error",{batch_id:currentBatchId,file_name:result.fileName||"ملف غير معروف",
      error_code:"CLIENT_WORKBOOK_READ_FAILED",severity:"blocking",
      details:{message:String(result.error).slice(0,300)}});
    }catch(error){
     $("processingMessage").textContent="تعذر تسجيل خطأ "+String(result.fileName||"")+". "+(error?.message||"");
    }
   }else{
    const subjectOverrides={};
    for(const sheet of(result.inspected?.sheets||[])){
     if(sheet.extraction?.ok&&sheet.selectedSubjectId)subjectOverrides[sheet.name]=sheet.selectedSubjectId;
    }
    try{
     const response=await academicUpload({batch_id:currentBatchId,subject_overrides:subjectOverrides,
      stage_label:stageLabelForClass(className)},result.sourceFile);
     uploaded++;
     const created=Array.isArray(response.created_imports)?response.created_imports:[];
     totalImports+=created.length;
     if(response.file_error||response.sheet_errors?.length)failed++;
     $("processingMessage").textContent="حُفظ المصدر "+String(result.fileName||"")+
      " • أوراق المواد المجهزة: "+count(created.length);
    }catch(fileError){
     failed++;
     $("processingMessage").textContent="تعذر حفظ "+String(result.fileName||"")+": "+(fileError?.message||"خطأ غير محدد");
    }
   }
   const pct=Math.round((index+1)/parsed.length*100);
   $("overallProgress").textContent=pct+"%";$("overallProgressBar").style.width=pct+"%";
  }
  batchStaged=true;
  $("processingTitle").textContent=failed?"اكتمل الحفظ مع ملفات تحتاج مراجعة":"تم حفظ المصادر وتجهيز الاستيرادات";
  $("processingMessage").textContent="المصادر المحفوظة: "+count(uploaded)+
   " • الاستيرادات المجهزة: "+count(totalImports)+" • ملفات تحتاج مراجعة: "+count(failed)+
   ". هذه مرحلة مراجعة وليست اعتماداً رسمياً.";
  const summary=document.createElement("div");summary.className="ap-file-card";
  summary.textContent="دفعة الاستيراد: "+currentBatchId+" • "+count(totalImports)+
   " ورقة مادة جاهزة للمراجعة. لم تُعتمد أي نتيجة رسمياً.";
  $("fileResults").append(summary);
  selected.splice(0);input.value="";
  await loadImports(true);
 }catch(error){
  $("processingTitle").textContent="تعذر حفظ الدفعة";
  $("processingMessage").textContent=error?.message||"تعذر إنشاء دفعة الاستيراد.";
 }finally{
  busy=false;updateSelection();updateStageButton();
 }
}
function parseOneFile(worker,file,expectedKind){
 return new Promise(async(resolve,reject)=>{
  let timer=null,settled=false;
  const cleanup=()=>{if(timer!==null)clearTimeout(timer);worker.removeEventListener("message",onMessage);worker.removeEventListener("error",onError);};
  const finish=(callback,value)=>{if(settled)return;settled=true;cleanup();callback(value);};
  const onMessage=event=>{
   const message=event.data||{};if(message.fileName!==file.name)return;
   if(message.type==="progress"){$("processingMessage").textContent=message.message||("قراءة "+file.name);return;}
   if(message.type==="complete")finish(resolve,message);
   else if(message.type==="error")finish(reject,new Error(message.message||"تعذر قراءة الملف."));
  };
  const onError=event=>{const error=new Error(event&&event.message?event.message:"توقف عامل قراءة Excel بصورة غير متوقعة.");error.workerFailed=true;finish(reject,error);};
  try{
   const buffer=await file.arrayBuffer();
   worker.addEventListener("message",onMessage);worker.addEventListener("error",onError);
   timer=setTimeout(()=>{const error=new Error("تجاوزت معالجة الملف دقيقتين. جرى إيقاف هذا الملف ومتابعة بقية الدفعة.");error.workerFailed=true;finish(reject,error);},WORKER_TIMEOUT_MS);
   worker.postMessage({type:"parseWorkbook",fileName:file.name,buffer,expectedKind},[buffer]);
  }catch(error){finish(reject,error);}
 });
}
function createWorker(){return new Worker(new URL("./academic-import.worker.js",import.meta.url));}
async function processFiles(){
 const error=contextError();if(error){$("processingMessage").textContent=error;$("processingPanel").hidden=false;return;}
 if(busy||!selected.length)return;
 busy=true;updateSelection();parsed=[];renderPortalPreview();$("fileResults").replaceChildren();$("resultsPanel").hidden=true;
 $("processingPanel").hidden=false;$("processingTitle").textContent="جاري تحليل الملفات";$("overallProgress").textContent="0%";$("overallProgressBar").style.width="0%";
 let worker=null,rowTotal=0,cellTotal=0,successCount=0,errorCount=0;
 try{
  for(let index=0;index<selected.length;index++){
   const file=selected[index];$("processingMessage").textContent="الملف "+(index+1)+" من "+selected.length+": "+file.name;
   try{
    if(!worker)worker=createWorker();
    const result=await parseOneFile(worker,file);
    if(rowTotal+result.rowCount>MAX_BATCH_ROWS)throw new Error("تجاوزت الدفعة حد 100,000 صف. خفّض عدد الملفات في العملية الواحدة.");
    if(cellTotal+result.cellCount>MAX_BATCH_CELLS)throw new Error("تجاوزت الدفعة حد مليون خلية. قسّم الملفات إلى دفعات أصغر.");
    rowTotal+=result.rowCount;cellTotal+=result.cellCount;successCount++;result.sourceFile=file;parsed.push(result);
   }catch(fileError){
    errorCount++;parsed.push({fileName:file.name,error:fileError&&fileError.message?fileError.message:"تعذر تحليل الملف.",sourceFile:file});
    if(fileError&&fileError.workerFailed&&worker){worker.terminate();worker=null;}
   }
   const percent=Math.round(((index+1)/selected.length)*100);
   $("overallProgress").textContent=percent+"%";$("overallProgressBar").style.width=percent+"%";
  }
  for(let index=0;index<parsed.length;index++)$("fileResults").append(renderFileResult(parsed[index],index));
  renderPortalPreview();$("fileCount").textContent=count(parsed.length)+" ملفات";$("resultsPanel").hidden=false;
  $("processingTitle").textContent=errorCount?"اكتملت الدفعة مع ملفات تحتاج مراجعة":"اكتملت القراءة المحلية";
  $("processingMessage").textContent="نجح تحليل "+count(successCount)+" ملف، وتعذر تحليل "+count(errorCount)+" ملف. إجمالي الصفوف المقروءة: "+count(rowTotal)+". اختر المادة صراحةً لكل ورقة صالحة قبل حفظ المصدر.";
  updateStageButton();
 }catch(fatalError){
  $("processingTitle").textContent="توقفت المعالجة";$("processingMessage").textContent=fatalError&&fatalError.message?fatalError.message:"تعذر إتمام قراءة الملفات.";
 }finally{if(worker)worker.terminate();busy=false;updateSelection();}
}

async function loadImports(force=false){
 if(!canManageAcademicWorkspace()||!liveBootstrap||!$("academicTerm").value)return;
 if(force){periodAnalyticsCache.clear();periodComparisonCache.clear();studentTimelineCache.clear();studentSearchCache.clear();improvementPlanCache.clear();}
 const periodId=$("academicTerm").value;
 if(!force&&lastImportsPeriodId===periodId)return;
 if(importsRequest?.periodId===periodId)return importsRequest.promise;
 const promise=(async()=>{
  try{
   const data=await academicRequest("list_imports",{period_id:periodId});
   if(periodId!==$("academicTerm").value||importsRequest?.promise!==promise)return;
   lastImports=Array.isArray(data.imports)?data.imports:[];
   lastImportsPeriodId=periodId;
   renderPeriodOverview();
   renderImportsList();
   $("importsPanel").hidden=false;
   const importsNav=$("apNavImports");if(importsNav)importsNav.hidden=false;
  }catch(error){
   if(periodId!==$("academicTerm").value||importsRequest?.promise!==promise)return;
   if(lastImportsPeriodId===periodId)lastImportsPeriodId="";
   $("importsPanel").hidden=false;const importsNav=$("apNavImports");if(importsNav)importsNav.hidden=false;$("importsList").textContent=error?.message||"تعذر تحميل الاستيرادات.";
   ["overviewSubjects","overviewRows","overviewUnmatched","overviewApproved"].forEach(id=>$(id).textContent="—");
  }
 })();
 importsRequest={periodId,promise};
 try{await promise;}finally{if(importsRequest?.promise===promise)importsRequest=null;}
}

function renderHistoryEmpty(message){
 const node=document.createElement("div");node.className="ap-history-empty";node.textContent=message;return node;
}
let studentSearchSequence=0;
let studentSearchTimer=null;
function normalizedStudentSearchLength(value){
 return String(value||"").normalize("NFKC")
  .replace(/[\u064B-\u065F\u0670\u0640]/g,"")
  .replace(/(^|\s)بن(?=\s|$)/gu," ")
  .replace(/\s+/gu," ").trim().length;
}
async function searchStudents(requestSequence){
 if(requestSequence==null)requestSequence=++studentSearchSequence;
 if(!liveBootstrap?.capabilities?.can_view){
  if(requestSequence===studentSearchSequence)
   $("historySearchResults").replaceChildren(renderHistoryEmpty("يلزم فتح المنظومة من تطبيق المدرسة بجلسة مخولة."));
  return;
 }
 const className=$("historyClass").value.trim(),query=$("historyQuery").value.trim();
 if(normalizedStudentSearchLength(query)<2||query.length>120){
  if(requestSequence===studentSearchSequence){
   $("historySearchResults").replaceChildren(renderHistoryEmpty("اكتب جزءاً من اسم الطالب (حرفين على الأقل)."));
   $("historyTimeline").hidden=true;
   $("searchStudent").disabled=false;
  }
  return;
 }
 const button=$("searchStudent");button.disabled=true;
 $("historySearchResults").replaceChildren(renderHistoryEmpty("جارٍ البحث في دليل الطلاب المصرح به…"));
 $("historyTimeline").hidden=true;
 try{
  const cacheKey=(className||"*")+"|"+query;
  let students=studentSearchCache.get(cacheKey);
  if(!students){
   const data=await academicRequest("student_search",{class_name:className||null,query});
   students=Array.isArray(data.students)?data.students:[];
   studentSearchCache.set(cacheKey,students);
  }
  if(requestSequence!==studentSearchSequence)return;
  const results=$("historySearchResults");results.replaceChildren();
  if(!students.length){
   results.append(renderHistoryEmpty(className
    ?"لم يُعثر على طالب مطابق في الشعبة المحددة."
    :"لم يُعثر على طالب مطابق ضمن الشعب المصرح بها."));
   return;
  }
  for(const student of students){
   const choice=document.createElement("button");choice.type="button";choice.className="ap-history-candidate";
   const name=document.createElement("strong");name.textContent=String(student.student_name||"اسم غير متاح");
   const cls=document.createElement("span");cls.textContent=String(student.class_name||className||"—");
   choice.append(name,cls);choice.addEventListener("click",()=>void loadStudentTimeline(Number(student.id),student));results.append(choice);
  }
 }catch(error){
  if(requestSequence===studentSearchSequence)
   $("historySearchResults").replaceChildren(renderHistoryEmpty(error?.message||"تعذر البحث عن الطالب."));
 }finally{
  if(requestSequence===studentSearchSequence)button.disabled=false;
 }
}
function queueStudentSearch(){
 const requestSequence=++studentSearchSequence;
 if(studentSearchTimer!==null){clearTimeout(studentSearchTimer);studentSearchTimer=null;}
 $("searchStudent").disabled=false;
 const query=$("historyQuery").value.trim();
 $("historyTimeline").hidden=true;
 if(normalizedStudentSearchLength(query)<2){
  $("historySearchResults").replaceChildren(renderHistoryEmpty("اكتب حرفين على الأقل لعرض الطلاب المطابقين."));
  $("searchStudent").disabled=false;
  return;
 }
 $("historySearchResults").replaceChildren(renderHistoryEmpty("جارٍ البحث في دليل الطلاب المصرح به…"));
 studentSearchTimer=setTimeout(()=>{
  studentSearchTimer=null;
  void searchStudents(requestSequence);
 },300);
}
function submitStudentSearch(){
 if(studentSearchTimer!==null){clearTimeout(studentSearchTimer);studentSearchTimer=null;}
 void searchStudents();
}
function renderStudentTimelineChart(records){
 const target=$("historyTrendChart");if(!target)return;target.replaceChildren();
 const grouped=new Map();
 for(const record of Array.isArray(records)?records:[]){
  if(record.import_status!=="approved"||record.result_status!=="included"||record.normalized_score==null)continue;
  const value=Number(record.normalized_score);if(!Number.isFinite(value))continue;
  const key=String(record.academic_year_label||"عام غير محدد")+"|"+String(record.term_code||"");
  if(!grouped.has(key))grouped.set(key,{year:String(record.academic_year_label||"عام غير محدد"),term:String(record.term_code||""),values:[],classes:new Set()});
  const entry=grouped.get(key);entry.values.push(value);entry.classes.add(String(record.class_name||""));
 }
 const points=[...grouped.values()].map(entry=>({...entry,average:entry.values.reduce((sum,value)=>sum+value,0)/entry.values.length}));
 if(!points.length){target.append(renderHistoryEmpty("لا تتوفر درجات محتسبة ومعتمدة لرسم تطور الطالب. تبقى السجلات التاريخية وحالاتها ظاهرة أدناه."));return;}
 const width=760,height=300,left=56,right=34,top=28,bottom=78,plotW=width-left-right,plotH=height-top-bottom;
 const svg=svgElement("svg",{viewBox:"0 0 "+width+" "+height,role:"img","aria-label":"تطور متوسط نسب الدرجات المحتسبة عبر الأعوام والفصول"});
 for(const tick of [0,25,50,75,100]){
  const y=top+plotH-(tick/100)*plotH;
  svg.append(svgElement("line",{x1:left,y1:y,x2:width-right,y2:y,stroke:"#E4ECE7","stroke-dasharray":"4 5"}));
  const label=svgElement("text",{x:left-12,y:y+4,"text-anchor":"end","font-size":11,fill:"#71868A"});label.textContent=tick+"%";svg.append(label);
 }
 const coords=points.map((point,index)=>({point,x:points.length>1?left+index*plotW/(points.length-1):left+plotW/2,y:top+plotH-(Math.max(0,Math.min(100,point.average))/100)*plotH}));
 let path="";for(const point of coords)path+=(path?" L ":"M ")+point.x+" "+point.y;
 svg.append(svgElement("path",{d:path,fill:"none",stroke:"#0D6B57","stroke-width":4,"stroke-linecap":"round","stroke-linejoin":"round"}));
 for(const point of coords){
  svg.append(svgElement("circle",{cx:point.x,cy:point.y,r:7,fill:"#fff",stroke:"#0D6B57","stroke-width":3}));
  const value=svgElement("text",{x:point.x,y:point.y-16,"text-anchor":"middle","font-size":12,"font-weight":900,fill:"#173F4B"});
  value.textContent=point.point.average.toFixed(1)+"%";svg.append(value);
  const year=svgElement("text",{x:point.x,y:height-48,"text-anchor":"middle","font-size":11,"font-weight":800,fill:"#405F67"});
  year.textContent=point.point.year;svg.append(year);
  const term=svgElement("text",{x:point.x,y:height-29,"text-anchor":"middle","font-size":10,fill:"#71868A"});
  term.textContent=point.point.term==="first"?"الفصل الأول":point.point.term==="second"?"الفصل الثاني":"الفترة";svg.append(term);
  const title=svgElement("title",{});title.textContent=point.point.year+" • "+term.textContent+" • الشعب التاريخية: "+[...point.point.classes].join("، ")+" • "+point.point.values.length+" نتيجة محتسبة";
  svg.append(title);
 }
 target.append(svg);
}

function renderHistoryRecord(record){
 const card=document.createElement("article");card.className="ap-history-record";
 const year=document.createElement("div");year.className="ap-history-year";
 year.textContent=String(record.academic_year_label||"عام غير محدد");
 const period=document.createElement("small");period.textContent=record.term_code==="first"?"الفصل الدراسي الأول":record.term_code==="second"?"الفصل الدراسي الثاني":"فترة غير محددة";
 year.append(period);
 const detail=document.createElement("div");detail.className="ap-history-detail";
 const subject=document.createElement("strong");subject.textContent=String(record.subject_name||"مادة غير محددة");
 const meta=document.createElement("span");
 const sourceName=String(record.source_name_snapshot||"");
 const matchedName=String(record.matched_student_name_snapshot||"");
 const nameText=sourceName&&matchedName&&sourceName!==matchedName?"اسم الكشف: "+sourceName+" • الاسم في دليل الطالب: "+matchedName:sourceName?"اسم الكشف: "+sourceName:"";
 meta.textContent=[String(record.class_name||"شعبة غير محددة"),nameText].filter(Boolean).join(" • ");
 detail.append(subject,meta);
 const state=document.createElement("span");state.className="ap-history-state";
 if(record.import_status==="superseded"){state.className+=" ap-history-state-warning";state.textContent="نسخة سابقة مصححة";}
 else state.textContent=record.result_status==="included"?"نتيجة محتسبة":record.result_status==="absent"?"غائب":record.result_status==="transferred"?"منقول":record.result_status==="exempt"?"معفى":record.result_status==="withdrawn"?"منسحب":"حالة غير محتسبة";
 detail.append(state);
 const score=document.createElement("div");score.className="ap-history-score";
 score.textContent=record.score==null?"—":String(record.score);
 const max=document.createElement("small");max.textContent=record.max_score==null?"الدرجة":"من "+record.max_score;
 score.append(max);
 if(record.normalized_score!=null){const percent=document.createElement("small");percent.textContent=Number(record.normalized_score).toFixed(1)+"%";score.append(percent);}
 card.append(year,detail,score);return card;
}
async function loadStudentTimeline(studentId,student=null,append=false){
 if(!Number.isSafeInteger(studentId)||studentId<=0||historyBusy)return;
 if(!append){
  selectedHistoryStudentId=studentId;historyOffset=0;historyNextOffset=null;historyChartRecords=[];$("historyRecords").replaceChildren();$("historyTrendChart").replaceChildren();
  componentStudentControl?.setStudent(studentId,student);
  const useStudentButton=$("useStudentForReport");
  if(useStudentButton){
   useStudentButton.hidden=!canViewSchoolwideAcademic();
   useStudentButton.onclick=()=>{
    $("reportStudentId").value=String(studentId);
    $("reportType").value="student_profile";
    onReportTypeChange();
    $("academicReportsPanel").scrollIntoView({behavior:"smooth",block:"start"});
    $("reportStudentId").focus();
   };
  }
 }
 historyBusy=true;$("historyTimeline").hidden=false;$("loadMoreHistory").disabled=true;
 if(student){$("historyStudentName").textContent=String(student.student_name||"السجل الأكاديمي");$("historyStudentCurrentClass").textContent="الشعبة الحالية: "+String(student.class_name||"—");}
 $("historyRecords").append(renderHistoryEmpty(append?"جارٍ تحميل السجلات الأقدم…":"جارٍ تحميل السجل الأكاديمي عبر السنوات…"));
 try{
  const offset=append?historyOffset:0;
  const includeVersions=$("includePreviousVersions").checked;
  const cacheKey=studentId+"|"+includeVersions+"|"+offset;
  let timeline=studentTimelineCache.get(cacheKey);
  if(!timeline){
   const data=await academicRequest("student_timeline",{student_id:studentId,include_versions:includeVersions,offset,limit:100});
   timeline=data.timeline;studentTimelineCache.set(cacheKey,timeline);
  }
  if(!append&&timeline.current_student){
   $("historyStudentName").textContent=String(timeline.current_student.current_name||student?.student_name||"السجل الأكاديمي");
   $("historyStudentCurrentClass").textContent="الشعبة الحالية: "+String(timeline.current_student.current_class_name||"غير متاحة ضمن نطاق الصلاحية");
  }
  if(!append)$("historyRecords").replaceChildren();
  else $("historyRecords").querySelectorAll(".ap-history-empty").forEach(node=>node.remove());
  const records=Array.isArray(timeline.records)?timeline.records:[];
  const knownHistoryRows=new Set(historyChartRecords.map(record=>String(record.result_id||"")));
  for(const record of records){$("historyRecords").append(renderHistoryRecord(record));const key=String(record.result_id||"");if(!key||!knownHistoryRows.has(key)){historyChartRecords.push(record);if(key)knownHistoryRows.add(key);}}
  renderStudentTimelineChart(historyChartRecords);
  if(!records.length&&!append)$("historyRecords").append(renderHistoryEmpty("لا توجد نتائج معتمدة لهذا الطالب ضمن الصلاحيات الحالية."));
  historyNextOffset=timeline.next_offset==null?null:Number(timeline.next_offset);
  historyOffset=historyNextOffset??offset+records.length;
  $("loadMoreHistory").hidden=historyNextOffset==null;
 }catch(error){
  if(!append)$("historyRecords").replaceChildren(renderHistoryEmpty(error?.message||"تعذر تحميل السجل الأكاديمي."));
  else{$("historyRecords").querySelectorAll(".ap-history-empty").forEach(node=>node.remove());$("historyRecords").append(renderHistoryEmpty(error?.message||"تعذر تحميل بقية السجلات."));}
 }finally{historyBusy=false;$("loadMoreHistory").disabled=false;}
}





const reportTitles={
 overall:"التقرير العام للتحصيل الدراسي",by_grade:"تقرير التحصيل حسب الصف",by_class:"تقرير التحصيل حسب الشعبة",
 subject_detail:"التقرير التفصيلي لكل مادة",grade_distribution:"توزيع التقديرات",
 top_students:"أوائل الصف حسب المجموع النهائي",below_level:"الطلاب دون المستوى",
 multi_subject_risk:"المتعثرون في عدة مواد",term_comparison:"مقارنة الفصلين",year_comparison:"مقارنة الأعوام",
 student_profile:"الملف الأكاديمي الفردي",strengths_followups:"جوانب القوة والتطوير",
 improvement_plans:"خطط التحسين",supervisory_visit_pack:"حقيبة الزيارة الإشرافية",final_exam_mastery:"نسبة الإتقان في الاختبار النهائي",component_marks:"كشف درجات التقويم المستمر والاختبار النهائي"
};
function academicGradeFromClassName(value){
 const parts=String(value||"").split("/").map(part=>part.trim());
 return ["9","10","11","12"].find(grade=>parts.includes(grade))||null;
}
function gradeLabel(value){
 return ({9:"التاسع",10:"العاشر",11:"الحادي عشر",12:"الثاني عشر"})[Number(value)]||String(value);
}
function populateReportScopeKeys(){
 const type=$("reportScopeType").value,key=$("reportScopeKey");key.replaceChildren();
 const data=liveBootstrap||{},schoolRead=canViewSchoolwideAcademic();
 let values=[];
 if(type==="class")values=data.scope?.classes||[];
 else if(type==="subject")values=data.scope?.subjects||[];
 else if(type==="grade")values=schoolRead?[...new Set((data.scope?.classes||[]).map(academicGradeFromClassName).filter(Boolean))]
  .sort((a,b)=>Number(a)-Number(b)):[];
 else if(type==="school"&&schoolRead)values=["school"];
 for(const value of values)key.append(option(type==="school"?"المدرسة":type==="grade"?"الصف "+gradeLabel(value):value,value));
}
function invalidateAcademicReport(){
 lastGeneratedReport=null;
 $("academicReportOutput").replaceChildren();
 $("academicReportOutput").hidden=true;
 $("reportOutputActions").hidden=true;
}
function resetReportArchiveView(){
 $("academicReportArchive").replaceChildren(renderHistoryEmpty("تغيرت الفترة المحددة؛ حدّث الأرشيف لعرض تقاريرها المحفوظة."));
}
function populateComponentMarksSubjects(){
 const select=$("reportMarksSubject"),prior=select.value,className=$("reportScopeKey").value;
 select.replaceChildren();
 const scope=liveBootstrap?.scope||{},admin=liveBootstrap?.principal?.is_general_admin===true;
 const subjects=(scope.subjects||[]).filter(subject=>admin||(scope.class_subjects||[]).includes(className+"\u001f"+subject));
 for(const subject of subjects)select.append(option(subject,subject));
 if(subjects.includes(prior))select.value=prior;
}
function onReportTypeChange(){
 invalidateAcademicReport();
 const type=$("reportType").value,schoolRead=canViewSchoolwideAcademic();
 $("reportStudentIdWrap").hidden=type!=="student_profile";
 $("reportMarksSubjectWrap").hidden=type!=="component_marks";
 if(type==="student_profile"){
  if(schoolRead)$("reportScopeType").value="student";
  $("reportScopeType").disabled=true;
 }else{
  $("reportScopeType").disabled=false;
  if($("reportScopeType").value==="student")$("reportScopeType").value=schoolRead?"school":"class";
  if(type==="by_grade"&&schoolRead)$("reportScopeType").value="grade";
  if(type==="by_class"||type==="component_marks")$("reportScopeType").value="class";
  if(type==="component_marks")$("reportScopeType").disabled=true;
  if(type==="top_students"&&schoolRead)$("reportScopeType").value="grade";
  else if(["subject_detail","top_students"].includes(type))$("reportScopeType").value="subject";
 }
 populateReportScopeKeys();
 if(type==="component_marks")populateComponentMarksSubjects();
}
function reportTableSection(title,headers,fields,rows){
 return {title,headers,fields,rows:Array.isArray(rows)?rows:[]};
}
function reportSummaryRows(summary){
 const labels={student_count:"عدد الطلاب المحتسبين",total_results:"سجلات نتائج المواد",subject_count:"عدد المواد",
  class_count:"عدد الشعب",pass_rate:"نسبة النجاح",average_normalized_score:"متوسط النسب",
  students_at_risk:"طلاب لديهم تعثر",students_at_risk_multi_subject:"متعثرون في عدة مواد"};
 return Object.entries(labels).map(([key,label])=>({metric:label,value:summary?.[key]==null?"—":(["pass_rate","average_normalized_score"].includes(key)?Number(summary[key]).toFixed(1)+"%":summary[key])}));
}
function reportRowMatchesScope(row,scopeType,scopeKey){
 const classes=Array.isArray(row.class_names)?row.class_names:[row.class_name].filter(Boolean);
 const subjects=Array.isArray(row.failed_subjects)?row.failed_subjects:[row.subject_name].filter(Boolean);
 if(scopeType==="class")return classes.includes(scopeKey);
 if(scopeType==="subject")return subjects.includes(scopeKey);
 if(scopeType==="grade")return classes.some(value=>academicGradeFromClassName(value)===String(scopeKey));
 return true;
}
function reportGradeCounts(subjectRows){
 const counts=new Map();
 for(const row of subjectRows||[]){
  for(const [grade,count] of Object.entries(row.grade_counts||{}))counts.set(grade,(counts.get(grade)||0)+Number(count||0));
 }
 return [...counts.entries()].map(([grade,count])=>({grade,count})).sort((a,b)=>a.grade.localeCompare(b.grade,"ar"));
}
function reportDisplayRows(rows,fields){
 return (rows||[]).map(row=>{
  const result={...row};
  for(const field of fields){
   if(Array.isArray(result[field]))result[field]=result[field].join("، ");
   if(result[field]&&typeof result[field]==="object")result[field]=JSON.stringify(result[field]);
  }
  return result;
 });
}
function formatReportCell(value){
 if(value==null)return "—";
 if(Array.isArray(value))return value.join("، ");
 if(typeof value==="object")return JSON.stringify(value);
 return String(value);
}
function renderAcademicReport(snapshot){
 const host=$("academicReportOutput");host.replaceChildren();
 const school=el("p","ap-report-school","سلطنة عمان • وزارة التعليم • مدرسة أبو دجانة الأنصاري للبنين (9–12)");
 const heading=el("h2","",snapshot.title||reportTitles[snapshot.report_type]||"تقرير التحصيل الدراسي");
 const meta=el("p","ap-report-meta",(snapshot.period_label||"الفترة المحددة")+" • "+(snapshot.scope_label||"النطاق المصرح به")+" • "+(snapshot.generated_at||""));
 host.append(school,heading,meta);
 if(snapshot.intro)host.append(el("p","",snapshot.intro));
 for(const section of snapshot.sections||[]){
  host.append(el("h3","",section.title));
  if(section.text)host.append(el("p","",section.text));
  if(section.rows?.length){
   const table=document.createElement("table"),thead=document.createElement("thead"),head=document.createElement("tr");
   for(const label of section.headers||[])head.append(el("th","",label));
   thead.append(head);table.append(thead);
   const tbody=document.createElement("tbody");
   for(const row of section.rows){
    const tr=document.createElement("tr");
    for(const field of section.fields||[])tr.append(el("td","",formatReportCell(row[field])));
    tbody.append(tr);
   }
   table.append(tbody);host.append(table);
  }else if(!section.text)host.append(el("p","ap-review-muted","لا توجد بيانات معتمدة لهذا القسم في الفترة المحددة."));
 }
 if(snapshot.notes?.length){host.append(el("h3","","ملاحظات منهجية"));for(const note of snapshot.notes)host.append(el("p","",note));}
 host.hidden=false;$("reportOutputActions").hidden=false;
 $("saveAcademicReport").hidden=!canManageAcademicWorkspace()||snapshot.report_type==="component_marks"||(snapshot.report_type==="final_exam_mastery"&&(!snapshot.mastery_preview?.tested_count||liveBootstrap?.capabilities?.can_manage_component_archive!==true));
 lastGeneratedReport=snapshot;
}
async function getPeriodAnalyticsForReport(periodId,scopeType,scopeKey){
 const className=scopeType==="class"?scopeKey:null,key=periodId+"|"+(className||"*");
 let analytics=periodAnalyticsCache.get(key);
 if(!analytics){
  const response=await academicRequest("period_analytics",{period_id:periodId,class_name:className});
  analytics=response.analytics||{};periodAnalyticsCache.set(key,analytics);
 }
 return analytics;
}
async function getPeriodComparisonForReport(periodIds,scopeType,scopeKey){
 const className=scopeType==="class"?scopeKey:null;
 const subjectName=scopeType==="subject"?scopeKey:null;
 const gradePrefix=scopeType==="grade"?scopeKey:null;
 const key=[...periodIds].sort().join("|")+"|"+(className||"*")+"|"+(subjectName||"*")+"|"+(gradePrefix||"*");
 let comparison=periodComparisonCache.get(key);
 if(!comparison){
  const response=await academicRequest("period_comparison",{period_ids:periodIds,class_name:className,subject_name:subjectName,grade_prefix:gradePrefix});
  comparison=response.comparison||{};periodComparisonCache.set(key,comparison);
 }
 return comparison;
}
async function getStudentTimelineForReport(studentId){
 const cacheKey=studentId+"|false|500|0";
 let timeline=studentTimelineCache.get(cacheKey);
 if(!timeline){
  const response=await academicRequest("student_timeline",{
   student_id:Number(studentId),include_versions:false,offset:0,limit:500
  });
  timeline=response.timeline;studentTimelineCache.set(cacheKey,timeline);
 }
 return {current_student:timeline.current_student,records:timeline.records||[],has_more:timeline.next_offset!=null};
}
async function generateAcademicReport(){
 const type=$("reportType").value,periodId=$("academicTerm").value,schoolRead=canViewSchoolwideAcademic();
 let scopeType=$("reportScopeType").value,scopeKey=$("reportScopeKey").value;
 if(!periodId){$("academicReportStatus").textContent="اختر الفترة الدراسية أولاً.";return;}
 if(type==="top_students"&&!canViewGradeToppers()){
  $("academicReportStatus").textContent="خدمة ترتيب الأوائل غير متاحة في نسخة الخادم الحالية أو لم تُمنح صلاحية الاطلاع المدرسي الشامل.";
  return;
 }
 if(type==="student_profile"){
  if(!schoolRead){$("academicReportStatus").textContent="الملف الأكاديمي الفردي متاح لمنح الاطلاع المدرسي الشامل فقط.";return;}
  scopeType="student";scopeKey=$("reportStudentId").value.trim();
  if(!/^\d{1,18}$/.test(scopeKey)){alert("أدخل الرقم الداخلي الصحيح للطالب.");return;}
 }
 if(type!=="student_profile"&&!scopeKey){$("academicReportStatus").textContent="اختر نطاق التقرير أولاً.";return;}
 const periodRecords=liveBootstrap?.archive?.academic_periods||[];
 const periodLabel=id=>{
  const period=periodRecords.find(item=>item.id===id),year=liveBootstrap?.archive?.academic_years?.find(item=>item.id===period?.academic_year_id);
  return (year?.label||"عام غير محدد")+" — "+(period?.term_code==="first"?"الفصل الأول":"الفصل الثاني");
 };
 $("generateAcademicReport").disabled=true;$("academicReportStatus").textContent="جارٍ إعداد التقرير من البيانات المعتمدة…";
 try{
  let sourcePeriodIds=[periodId],sections=[],intro="",summary={},masteryPreview=null,reportPeriodLabel=periodLabel(periodId);
  if(type==="component_marks"){
   if(liveBootstrap?.capabilities?.can_view_component_marks!==true||scopeType!=="class")throw new Error("حدد شعبة للكشف.");
   const subject=$("reportMarksSubject").value;
   if(!subject)throw new Error("اختر المادة.");
   const {marks}=await academicRequest("component_marks",{period_id:periodId,class_name:scopeKey,subject_name:subject});
   if(type!==$("reportType").value||periodId!==$("academicTerm").value||scopeKey!==$("reportScopeKey").value||subject!==$("reportMarksSubject").value)return;
   if(!marks)throw new Error("تعذر استلام كشف الدرجات.");
   sections.push(reportTableSection("مصادر الدرجات والمعلمون حسب نوع التقييم",["نوع التقييم","المعلمون المرتبطون بالجدول الرسمي"],
    ["kind","teachers"],(marks.sources||[]).map(row=>({kind:row.kind==="full"?"درجة واحدة من 100":row.kind==="final"?"الاختبار النهائي":"التقويم المستمر",teachers:(row.teachers||[]).join("، ")}))));
   sections.push(reportTableSection("كشف درجات "+subject+" — "+scopeKey,["الطالب","التقويم المستمر /40","الاختبار النهائي /60","المجموع /100","الإتقان في الاختبار النهائي"],
    ["student_name","continuous_score","final_score","total_score","final_mastered"],(marks.rows||[]).map(row=>({...row,final_mastered:row.final_mastered==null?"—":row.final_mastered?"متقن":"غير متقن"}))));
   intro=(marks.sources||[]).some(s=>s.kind==="full")?"درجة واحدة من 100 بلا اختبار نهائي؛ لا يدخل هذا الكشف في إتقان الاختبارات.":"لا يُحتسب المجموع إلا عند وجود الجزأين للطالب. الإتقان في الاختبار النهائي من 45/60 فقط.";
  }else if(type==="final_exam_mastery"){
   if(liveBootstrap?.capabilities?.can_view_component_mastery!==true)throw new Error("خدمة الاختبار النهائي غير متاحة.");
   const requestScope=finalMasteryScope(scopeType,scopeKey);
   const {mastery}=await academicRequest("component_mastery",{period_id:periodId,...requestScope});
   if(type!==$("reportType").value||periodId!==$("academicTerm").value||scopeType!==$("reportScopeType").value||scopeKey!==$("reportScopeKey").value)return;
   if(!mastery)throw new Error("تعذر استلام بيانات الاختبار النهائي.");
   masteryPreview=mastery;
   const percent=row=>row.mastery_pct==null?"—":row.mastery_pct+"%";
   sections.push(reportTableSection("نسبة الإتقان في الاختبار النهائي — ملخص النطاق",
    ["سجلات الاختبار النهائي","سجلات متقنة","نسبة الإتقان في الاختبار النهائي"],
    ["tested_count","mastered_count","mastery_pct"],[{...mastery,mastery_pct:percent(mastery)}]));
   sections.push(reportTableSection("نسبة الإتقان في الاختبار النهائي حسب الشعبة والمادة",
    ["الشعبة","المادة","سجلات الاختبار النهائي","سجلات متقنة","نسبة الإتقان في الاختبار النهائي"],
    ["class_name","subject_name","tested_count","mastered_count","mastery_pct"],
    (mastery.groups||[]).map(row=>({...row,mastery_pct:percent(row)}))));
   intro="الحد المعتمد 45 من 60 في الاختبار النهائي وحده. تُحتسب سجلات الطالب والمادة، لا عدد الطلاب الفريدين عبر المواد. لا يدخل التقويم المستمر في المؤشر.";
  }else if(type==="term_comparison"||type==="year_comparison"){
   const a=$("comparisonPeriodA").value,b=$("comparisonPeriodB").value,pa=periodRecords.find(item=>item.id===a),pb=periodRecords.find(item=>item.id===b);
   if(!a||!b||a===b)throw new Error("اختر فترتين مختلفتين من لوحة المقارنة.");
   if(type==="term_comparison"&&(pa?.academic_year_id!==pb?.academic_year_id||pa?.term_code===pb?.term_code))throw new Error("مقارنة الفصلين تتطلب الفصل الأول والثاني من العام الدراسي نفسه.");
   if(type==="year_comparison"&&(pa?.academic_year_id===pb?.academic_year_id||pa?.term_code!==pb?.term_code))throw new Error("مقارنة الأعوام تتطلب العامين المختلفين والفصل الدراسي نفسه.");
   sourcePeriodIds=[a,b];reportPeriodLabel=periodLabel(a)+" ↔ "+periodLabel(b);
   const comparison=await getPeriodComparisonForReport(sourcePeriodIds,scopeType,scopeKey);
   sections.push(reportTableSection("ملخص الفترتين",["العام","الفصل","الطلاب","سجلات النتائج","نسبة النجاح","متوسط النسب"],
    ["academic_year_label","term_code","student_count","result_count","pass_rate","average_normalized_score"],
    (comparison.periods||[]).map(row=>({...row,term_code:row.term_code==="first"?"الفصل الأول":"الفصل الثاني",pass_rate:row.pass_rate==null?"—":row.pass_rate+"%",average_normalized_score:row.average_normalized_score==null?"—":row.average_normalized_score+"%"}))));
   let subjectRows=comparison.subjects||[];
   if(scopeType==="subject")subjectRows=subjectRows.filter(row=>row.subject_name===scopeKey);
   if(scopeType==="class")subjectRows=subjectRows.filter(row=>row.class_name===scopeKey);
   sections.push(reportTableSection("مقارنة نتائج المواد والشعب",["العام","الفصل","المادة","الشعبة","الطلاب","نسبة النجاح","متوسط النسب"],
    ["academic_year_label","term_code","subject_name","class_name","student_count","pass_rate","average_normalized_score"],
    subjectRows.map(row=>({...row,term_code:row.term_code==="first"?"الفصل الأول":"الفصل الثاني",pass_rate:row.pass_rate==null?"—":row.pass_rate+"%",average_normalized_score:row.average_normalized_score==null?"—":row.average_normalized_score+"%"}))));
   sections.push(reportTableSection("تداخل الدفعات",["طلاب مشتركون","إجمالي الطلاب في الفترتين","نسبة التداخل"],
    ["shared_student_count","union_student_count","overlap_rate"],[{...comparison.cohort,overlap_rate:comparison.cohort?.overlap_rate==null?"—":comparison.cohort.overlap_rate+"%"}]));
   intro="تُعرض مقارنة وصفية مع إظهار حجم كل دفعة ونسبة الطلاب المشتركين، ولا تُفسر فروق النسب دون مراعاة تغير الدفعة والمادة.";
  }else if(type==="student_profile"){
   const timeline=await getStudentTimelineForReport(scopeKey);
   const studentPeriods=[...new Set((timeline.records||[]).map(row=>row.academic_period_id).filter(Boolean))];
   const allStudentPeriods=[periodId,...studentPeriods.filter(id=>id!==periodId)];
   if(allStudentPeriods.length>12)throw new Error("يتجاوز سجل الطالب 12 فترة دراسية؛ لا يمكن أرشفة تقرير كامل ضمن الحد الآمن للفترات.");
   sourcePeriodIds=allStudentPeriods;
   reportPeriodLabel="المسار الأكاديمي عبر "+studentPeriods.length+" فترة دراسية";
   const studentName=timeline.current_student?.current_name||timeline.records?.[0]?.source_name_snapshot||"الطالب";
   sections.push(reportTableSection("المسار الأكاديمي عبر الصفوف والسنوات",["العام","الفصل","الصف / الشعبة","المادة","الاسم في الكشف","الدرجة","التقدير","حالة النتيجة"],
    ["academic_year_label","term_label","class_name","subject_name","source_name_snapshot","score","grade_label_snapshot","result_status"],
    (timeline.records||[]).map(row=>({...row,term_label:row.term_code==="first"?"الفصل الأول":"الفصل الثاني"}))));
   intro="الطالب: "+studentName+" • الرقم الداخلي: "+scopeKey+". يحتفظ التقرير بالاسم والشعبة كما ظهرا في كل كشف، ويربطها بهوية الطالب الثابتة."+
    (timeline.has_more?" • عُرضت أول 500 نتيجة معتمدة؛ توجد سجلات إضافية لم تُدرج في هذه النسخة.":"");
  }else if(type==="top_students"&&schoolRead){
   const response=await academicRequest("grade_toppers",{
    period_id:periodId,grade:Number(scopeKey),offset:0,limit:200
   });
   const result=response.toppers||{};
   if(result.status!=="ready"){
    const missing=Number(result.missing_subject_count)||0;
    throw new Error(result.status==="partial"
     ?"لم يكتمل اعتماد جميع مواد الصف "+gradeLabel(scopeKey)+". لا يمكن إصدار تقرير أوائل رسمي قبل اكتمال "+missing+" مادة / شعبة."
     :Number(scopeKey)===12
      ?"كشوف الصف الثاني عشر لم تصل أو لم تُعتمد بعد. لا يمكن إصدار ترتيب أوائل مؤقت."
      :"لا توجد نتائج مكتملة ومعتمدة للصف "+gradeLabel(scopeKey)+" في هذه الفترة.");
   }
   const rows=(Array.isArray(result.rankings)?result.rankings:[]).map(student=>({
    rank:student.rank,student_name:student.student_name,class_name:student.class_name,
    total_score:student.total_score,max_total_score:student.max_total_score,
    percentage:student.percentage==null?"—":Number(student.percentage).toFixed(2)+"%",
    subject_count:student.subject_count
   }));
   sections.push(reportTableSection(
    "أوائل الصف "+gradeLabel(scopeKey)+" حسب المجموع النهائي لجميع المواد",
    ["المركز","اسم الطالب","الشعبة","مجموع الدرجات","إجمالي الدرجات العظمى","النسبة","عدد المواد"],
    ["rank","student_name","class_name","total_score","max_total_score","percentage","subject_count"],rows
   ));
   sections.unshift(reportTableSection("ملخص اكتمال بيانات الصف",["المؤشر","العدد"],["metric","value"],[
    {metric:"الطلاب المكتملون والمؤهلون للترتيب",value:result.ranked_student_count||0},
    {metric:"طلاب استُبعدوا لعدم اكتمال مادة أو لوجود حالة غير محتسبة",value:result.excluded_student_count||0},
    {metric:"أزواج المواد والشعب المطلوبة",value:result.expected_subject_count||0},
    {metric:"أزواج المواد والشعب المعتمدة",value:result.approved_subject_count||0}
   ]));
   summary={};
   intro="الترتيب على مستوى الصف كاملاً عبر جميع شعبه. أساس الترتيب هو مجموع الدرجات الفعلية النهائية للمواد، وليس النسبة. تظهر النسبة بجانب المجموع وهي محسوبة من مجموع الدرجات العظمى. لا يدخل الترتيب إلا الطالب المكتمل في جميع المواد المطلوبة والمعتمدة.";
  }else{
   const analyticsScopeType=type==="strengths_followups"&&scopeType==="class"?"all":scopeType;
   const analytics=await getPeriodAnalyticsForReport(periodId,analyticsScopeType,scopeKey);
   summary=analytics.summary||{};
   const classes=analytics.classes||[],subjects=analytics.subjects||[];
   const filteredSubjects=scopeType==="subject"?subjects.filter(row=>row.subject_name===scopeKey):
    scopeType==="class"?subjects.filter(row=>row.class_name===scopeKey):
    scopeType==="grade"?subjects.filter(row=>academicGradeFromClassName(row.class_name)===String(scopeKey)):subjects;
   const reportClassNames=new Set(filteredSubjects.map(row=>row.class_name));
   const filteredClasses=scopeType==="grade"?classes.filter(row=>academicGradeFromClassName(row.class_name)===String(scopeKey)):
    scopeType==="class"?classes.filter(row=>row.class_name===scopeKey):
    scopeType==="subject"?classes.filter(row=>reportClassNames.has(row.class_name)):classes;
   const risk=(analytics.students_at_risk||[]).filter(row=>reportRowMatchesScope(row,scopeType,scopeKey));
   const top=(analytics.top_students||[]).filter(row=>reportRowMatchesScope(row,scopeType,scopeKey));
   if(type==="overall"){
    if(scopeType==="school"||scopeType==="class")sections.push(reportTableSection("المؤشرات العامة",["المؤشر","القيمة"],["metric","value"],reportSummaryRows(summary)));
    sections.push(reportTableSection("التحصيل حسب الشعبة",["الشعبة","الطلاب","سجلات المواد","نسبة النجاح","متوسط النسب"],["class_name","student_count","result_count","pass_rate","average_normalized_score"],filteredClasses));
    sections.push(reportTableSection("التحصيل حسب المادة",["المادة","الشعبة","الطلاب","نسبة النجاح","متوسط النسب"],["subject_name","class_name","student_count","pass_rate","average_normalized_score"],filteredSubjects));
   }else if(type==="by_grade"){
    sections.push(reportTableSection("الشعب التابعة للصف "+scopeKey,["الشعبة","الطلاب","سجلات المواد","نسبة النجاح","متوسط النسب"],["class_name","student_count","result_count","pass_rate","average_normalized_score"],filteredClasses));
   }else if(type==="by_class"){
    sections.push(reportTableSection("نتائج الشعبة "+scopeKey,["المادة","الطلاب","سجلات النتائج","نسبة النجاح","متوسط النسب"],["subject_name","student_count","result_count","pass_rate","average_normalized_score"],filteredSubjects));
   }else if(type==="subject_detail"){
    sections.push(reportTableSection("تفصيل نتائج مادة "+scopeKey,["الشعبة","الطلاب","سجلات النتائج","متوسط النسب","نسبة النجاح","التقديرات"],["class_name","student_count","result_count","average_normalized_score","pass_rate","grade_counts"],filteredSubjects));
   }else if(type==="grade_distribution"){
    const rows=reportGradeCounts(filteredSubjects);
    sections.push(reportTableSection("توزيع تقديرات سجلات المواد",["التقدير","عدد السجلات"],["grade","count"],rows));
   }else if(type==="top_students"){
    const rows=top.map(row=>({...row,normalized_score:row.normalized_score==null?"—":row.normalized_score+"%"}));
    sections.push(reportTableSection("أعلى النتائج داخل كل مادة وشعبة",["المادة","الشعبة","الطالب","النسبة","التقدير","الترتيب"],["subject_name","class_name","student_name","normalized_score","grade_label_snapshot","subject_rank"],rows));
    intro="الترتيب داخل المادة والشعبة فقط؛ لا يُنشأ متوسط موزون بين المواد ولا ترتيب مدرسي شامل دون أوزان رسمية معتمدة.";
   }else if(type==="below_level"||type==="multi_subject_risk"){
    const rows=risk.filter(row=>type==="below_level"?Number(row.failed_subject_count)>=1:Number(row.failed_subject_count)>=2)
     .map(row=>({...row,class_names:(row.class_names||[]).filter(className=>scopeType!=="grade"||academicGradeFromClassName(className)===String(scopeKey)).join("، "),
      failed_subjects:(row.failed_subjects||[]).join("، ")}));
    sections.push(reportTableSection(type==="below_level"?"طلاب لديهم تعثر في مادة واحدة أو أكثر":"طلاب متعثرون في مادتين أو أكثر",["الطالب","الشعب التاريخية","عدد المواد المتعثرة","المواد"],["student_name","class_names","failed_subject_count","failed_subjects"],rows));
   }else if(type==="strengths_followups"){
    sections.push(reportTableSection("شعب أعلى من متوسط المادة نفسها",["المادة","الشعبة","نسبة النجاح","متوسط المادة","الفرق بالنقاط"],["subject_name","class_name","pass_rate","subject_pass_rate","pass_rate_difference"],(analytics.relative_strengths||[]).filter(row=>reportRowMatchesScope(row,scopeType,scopeKey))));
    sections.push(reportTableSection("شعب أقل من متوسط المادة نفسها",["المادة","الشعبة","نسبة النجاح","متوسط المادة","الفرق بالنقاط"],["subject_name","class_name","pass_rate","subject_pass_rate","pass_rate_difference"],(analytics.relative_followups||[]).filter(row=>reportRowMatchesScope(row,scopeType,scopeKey))));
    intro="هذه مؤشرات مقارنة وصفية داخل المادة نفسها؛ لا تثبت سبباً ولا تستنتج مهارة فردية.";
   }else if(type==="improvement_plans"||type==="supervisory_visit_pack"){
    const response=await academicRequest("plan_list",{period_id:periodId}),allPlans=Array.isArray(response.plans)?response.plans:[];
    const plans=scopeType==="school"?allPlans:allPlans.filter(plan=>plan.scope_type===scopeType&&plan.scope_key===scopeKey);
    const planRows=plans.map(plan=>({title:plan.title,scope:plan.scope_type+" • "+plan.scope_key,status:plan.status,focus_area:plan.focus_area,actions:(plan.actions||[]).length,approved_by:plan.approved_by||"—"}));
    sections.push(reportTableSection("خطط التحسين وحالة اعتمادها",["الخطة","النطاق","الحالة","مجال التركيز","الإجراءات","اعتمدها"],["title","scope","status","focus_area","actions","approved_by"],planRows));
    if(type==="supervisory_visit_pack"){
     if(scopeType==="school"||scopeType==="class")sections.unshift(reportTableSection("مؤشرات التحصيل",["المؤشر","القيمة"],["metric","value"],reportSummaryRows(summary)));
     sections.push(reportTableSection("مجالات المتابعة النسبية",["المادة","الشعبة","نسبة النجاح","متوسط المادة","الفرق"],["subject_name","class_name","pass_rate","subject_pass_rate","pass_rate_difference"],(analytics.relative_followups||[]).filter(row=>reportRowMatchesScope(row,scopeType,scopeKey))));
     sections.push(reportTableSection("الطلاب الذين يحتاجون متابعة",["الطالب","عدد المواد المتعثرة","المواد"],["student_name","failed_subject_count","failed_subjects"],risk.map(row=>({...row,failed_subjects:(row.failed_subjects||[]).join("، ")}))));
    }
   }
  }
  const scopeLabel=scopeType==="school"?"المدرسة كاملة":scopeType==="grade"?"الصف "+scopeKey:scopeType==="class"?"الشعبة "+scopeKey:scopeType==="subject"?"المادة "+scopeKey:"الطالب "+scopeKey;
  const archivePeriodId=sourcePeriodIds.includes(periodId)?periodId:sourcePeriodIds[0];
  const existingReport=(reportArchiveCache.get(archivePeriodId)||[]).find(item=>
   item.report_type===type&&item.scope_type===scopeType&&item.scope_key===scopeKey);
  const snapshot={report_id:existingReport?.id||null,report_type:type,title:reportTitles[type],period_id:archivePeriodId,source_period_ids:sourcePeriodIds,
   period_label:reportPeriodLabel,scope_type:scopeType,scope_key:scopeKey,scope_label:scopeLabel,
   generated_at:new Date().toLocaleString("ar-OM"),summary,sections,intro,
   notes:["تُبنى البيانات من الكشوف المعتمدة فقط.","الخانة الفارغة والحالة غير الرقمية لا تُعامل كدرجة صفرية.",
    "لا يُستخدم متوسط غير موزون بين المواد للحكم على الطالب.","تُحفظ أرقام الفترات ومصادر الاستيراد عند أرشفة النسخة.",
    "يعرض المسار الأكاديمي النسخ المعتمدة الحالية فقط؛ تبقى النسخ المستبدلة محفوظة في سجل المراجعة ولا تضاعف مؤشرات الأداء."]};
  if(type==="component_marks")snapshot.notes=["المصدر: النسخ النشطة من درجتي التقويم والاختبار.","الشرطة تعني أن الدرجة غير متوفرة، وليست صفراً.","الكشف الحالي للطباعة والتنزيل فقط، وليس كشف المجموع المعتمد المؤرشف."];
  if(type==="final_exam_mastery"){
   snapshot.mastery_preview=masteryPreview;
   snapshot.notes=["المصدر: نسخ الاختبار النهائي النشطة في الأرشيف المخصص.","عدم وجود درجات اختبار نهائي لا يعني إتقاناً صفرياً.","عند حفظ الكشف يعيد الخادم التحقق من النسخ ويثبت مصادرها دون استخدام نتائج المجموع الكلي."];
  }
  renderAcademicReport(snapshot);
  $("academicReportStatus").textContent=["final_exam_mastery","component_marks"].includes(type)?"تم إنشاء الكشف؛ متاح للطباعة والتنزيل.":"تم إنشاء التقرير من البيانات المتاحة والمعتمدة.";
 }catch(error){$("academicReportOutput").hidden=true;$("reportOutputActions").hidden=true;$("academicReportStatus").textContent=error?.message||"تعذر إنشاء التقرير.";}
 finally{$("generateAcademicReport").disabled=false;}
}
async function saveAcademicReport(){
 if(!canManageAcademicWorkspace()||!lastGeneratedReport)return;
 if(lastGeneratedReport.report_type==="component_marks")return;
 if(lastGeneratedReport.report_type==="final_exam_mastery"&&(!lastGeneratedReport.mastery_preview?.tested_count||liveBootstrap?.capabilities?.can_manage_component_archive!==true))return;
 const snapshot=lastGeneratedReport;
 $("saveAcademicReport").disabled=true;
 try{
  const result=await academicRequest("report_save",{
   report_id:snapshot.report_id||null,period_id:snapshot.period_id,source_period_ids:snapshot.source_period_ids,
   report_type:snapshot.report_type,scope_type:snapshot.scope_type,scope_key:snapshot.scope_key,
   title:snapshot.title,snapshot,source_metadata:{generated_at:snapshot.generated_at,scope_label:snapshot.scope_label}
  });
  snapshot.report_id=result.saved_report.id;
  if(snapshot.report_type==="final_exam_mastery"&&lastGeneratedReport===snapshot){
   if(!result.saved_report.snapshot)throw new Error("تعذر استلام نسخة الكشف المحفوظة.");
   renderAcademicReport(result.saved_report.snapshot);
  }
  const cached=reportArchiveCache.get(snapshot.period_id)||[];
  const prior=cached.find(item=>item.id===result.saved_report.id);
  const savedItem={id:result.saved_report.id,title:result.saved_report.title,report_type:snapshot.report_type,
   scope_type:snapshot.scope_type,scope_key:snapshot.scope_key,
   latest_version:result.saved_report.version,generated_at:snapshot.generated_at,
   versions:[{version_number:result.saved_report.version,generated_at:snapshot.generated_at},
    ...(prior?.versions||[]).filter(version=>Number(version.version_number)!==Number(result.saved_report.version))]};
  const next=[savedItem,...cached.filter(item=>item.id!==savedItem.id)];
  reportArchiveCache.set(snapshot.period_id,next);renderReportArchive(next);
  $("academicReportStatus").textContent="حُفظت النسخة رقم "+result.saved_report.version+" في الأرشيف مع مصادرها.";
 }catch(error){$("academicReportStatus").textContent=error?.message||"تعذر حفظ التقرير في الأرشيف.";}
 finally{$("saveAcademicReport").disabled=false;}
}
async function loadReportArchive(force=false){
 const periodId=$("academicTerm").value;if(!periodId||!liveBootstrap?.capabilities?.can_view)return;
 if(reportArchiveCache.has(periodId)&&!force){renderReportArchive(reportArchiveCache.get(periodId));return;}
 try{
  const data=await academicRequest("report_list",{period_id:periodId}),reports=Array.isArray(data.reports)?data.reports:[];
  reportArchiveCache.set(periodId,reports);renderReportArchive(reports);
 }catch(error){$("academicReportArchive").replaceChildren(renderHistoryEmpty(error?.message||"تعذر تحميل أرشيف التقارير."));}
}
function renderReportArchive(reports){
 const host=$("academicReportArchive");host.replaceChildren();
 if(!reports.length){host.append(renderHistoryEmpty("لا توجد نسخ تقارير محفوظة لهذه الفترة."));return;}
 for(const report of reports){
  const item=el("div","ap-report-archive-item"),info=el("div","");
  info.append(el("strong","",report.title),el("small","",(reportTitles[report.report_type]||report.report_type)+" • نسخة "+report.latest_version+" • "+(report.generated_at||"")));
  const versions=Array.isArray(report.versions)&&report.versions.length?report.versions:[{version_number:report.latest_version,generated_at:report.generated_at}];
  const versionSelect=el("select","ap-secondary");
  for(const version of versions)versionSelect.append(option("نسخة "+version.version_number,version.version_number));
  const button=el("button","ap-secondary","فتح النسخة");button.type="button";
  button.addEventListener("click",()=>void openSavedAcademicReport(report.id,Number(versionSelect.value)));
  item.append(info,versionSelect,button);host.append(item);
 }
}
async function openSavedAcademicReport(reportId,version){
 try{
  const data=await academicRequest("report_get",{report_id:reportId,version});
  const snapshot=data.saved_report?.version?.snapshot;
  if(!snapshot)throw new Error("نسخة التقرير غير متاحة.");
  renderAcademicReport(snapshot);lastGeneratedReport=snapshot;
  $("saveAcademicReport").hidden=true;
  $("academicReportStatus").textContent="تم فتح نسخة محفوظة من الأرشيف.";
 }catch(error){$("academicReportStatus").textContent=error?.message||"تعذر فتح التقرير المحفوظ.";}
}
function printAcademicReport(){
 if(!liveBootstrap?.capabilities?.can_print_reports){$("academicReportStatus").textContent="لا تملك صلاحية طباعة التقارير.";return;}
 if(!lastGeneratedReport&&!$("academicReportOutput").innerHTML)return;
 document.body.classList.add("ap-print-report");
 const cleanup=()=>document.body.classList.remove("ap-print-report");
 window.addEventListener("afterprint",cleanup,{once:true});window.print();setTimeout(cleanup,1500);
}
function academicXmlText(value){
 const source=String(value??"");let safe="";
 for(let index=0;index<source.length;index++){
  const code=source.charCodeAt(index);
  if(code===9||code===10||code===13||code>=32)safe+=source[index];
 }
 return safe.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
}
function academicDocxParagraph(value,options={}){
 const align=options.align||"right",bold=options.bold===true,size=options.size||22,color=options.color||"243F46";
 const pPr="<w:pPr><w:bidi/><w:jc w:val=\""+align+"\"/><w:spacing w:after=\""+(options.after||120)+"\"/></w:pPr>";
 const rPr="<w:rPr><w:rFonts w:ascii=\"Tahoma\" w:hAnsi=\"Tahoma\" w:eastAsia=\"Tahoma\" w:cs=\"Tahoma\"/>"+
  (bold?"<w:b/><w:bCs/>":"")+"<w:color w:val=\""+color+"\"/><w:sz w:val=\""+size+"\"/><w:szCs w:val=\""+size+"\"/><w:rtl/><w:lang w:val=\"ar-OM\" w:eastAsia=\"ar-OM\" w:bidi=\"ar-OM\"/></w:rPr>";
 return "<w:p>"+pPr+"<w:r>"+rPr+"<w:t xml:space=\"preserve\">"+academicXmlText(value)+"</w:t></w:r></w:p>";
}
function academicDocxTable(section){
 const headers=Array.isArray(section.headers)?section.headers:[],fields=Array.isArray(section.fields)?section.fields:[];
 if(!headers.length||!fields.length)return "";
 const width=Math.max(700,Math.floor(9000/headers.length));
 const borders="<w:tblBorders><w:top w:val=\"single\" w:sz=\"5\" w:color=\"A9BBB5\"/><w:left w:val=\"single\" w:sz=\"5\" w:color=\"A9BBB5\"/><w:bottom w:val=\"single\" w:sz=\"5\" w:color=\"A9BBB5\"/><w:right w:val=\"single\" w:sz=\"5\" w:color=\"A9BBB5\"/><w:insideH w:val=\"single\" w:sz=\"4\" w:color=\"CBD8D3\"/><w:insideV w:val=\"single\" w:sz=\"4\" w:color=\"CBD8D3\"/></w:tblBorders>";
 const margins="<w:tblCellMar><w:top w:w=\"80\" w:type=\"dxa\"/><w:left w:w=\"85\" w:type=\"dxa\"/><w:bottom w:w=\"80\" w:type=\"dxa\"/><w:right w:w=\"85\" w:type=\"dxa\"/></w:tblCellMar>";
 const grid="<w:tblGrid>"+headers.map(()=>"<w:gridCol w:w=\""+width+"\"/>").join("")+"</w:tblGrid>";
 const cell=(value,isHeader)=>"<w:tc><w:tcPr><w:tcW w:w=\""+width+"\" w:type=\"dxa\"/>"+(isHeader?"<w:shd w:fill=\"DCEAE4\" w:val=\"clear\"/>":"")+"</w:tcPr>"+academicDocxParagraph(value,{align:"center",bold:isHeader,size:isHeader?19:18,color:isHeader?"173F3A":"243F46",after:0})+"</w:tc>";
 const header="<w:tr><w:trPr><w:tblHeader/></w:trPr>"+headers.map(value=>cell(value,true)).join("")+"</w:tr>";
 const rows=(Array.isArray(section.rows)?section.rows:[]).map(row=>"<w:tr>"+fields.map(field=>cell(formatReportCell(row?.[field]),false)).join("")+"</w:tr>").join("");
 return "<w:tbl><w:tblPr><w:tblW w:w=\"5000\" w:type=\"pct\"/><w:bidiVisual/>"+borders+margins+"</w:tblPr>"+grid+header+rows+"</w:tbl>";
}
function academicCrc32(bytes){
 let crc=0xffffffff;
 for(const byte of bytes){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 return (crc^0xffffffff)>>>0;
}
function academicZipStored(entries){
 const encoder=new TextEncoder(),localParts=[],centralParts=[];
 const u16=(view,offset,value)=>view.setUint16(offset,value,true),u32=(view,offset,value)=>view.setUint32(offset,value>>>0,true);
 let localOffset=0,centralSize=0;
 for(const entry of entries){
  const name=encoder.encode(entry.name),data=encoder.encode(entry.content),crc=academicCrc32(data);
  const local=new Uint8Array(30+name.length),lv=new DataView(local.buffer);
  u32(lv,0,0x04034b50);u16(lv,4,20);u16(lv,6,0x0800);u16(lv,8,0);u16(lv,10,0);u16(lv,12,33);
  u32(lv,14,crc);u32(lv,18,data.length);u32(lv,22,data.length);u16(lv,26,name.length);u16(lv,28,0);local.set(name,30);
  localParts.push(local,data);
  const central=new Uint8Array(46+name.length),cv=new DataView(central.buffer);
  u32(cv,0,0x02014b50);u16(cv,4,20);u16(cv,6,20);u16(cv,8,0x0800);u16(cv,10,0);u16(cv,12,0);u16(cv,14,33);
  u32(cv,16,crc);u32(cv,20,data.length);u32(cv,24,data.length);u16(cv,28,name.length);u16(cv,30,0);u16(cv,32,0);
  u16(cv,34,0);u16(cv,36,0);u32(cv,38,0);u32(cv,42,localOffset);central.set(name,46);
  centralParts.push(central);centralSize+=central.length;localOffset+=local.length+data.length;
 }
 const endRecord=new Uint8Array(22),ev=new DataView(endRecord.buffer);
 u32(ev,0,0x06054b50);u16(ev,4,0);u16(ev,6,0);u16(ev,8,entries.length);u16(ev,10,entries.length);
 u32(ev,12,centralSize);u32(ev,16,localOffset);u16(ev,20,0);
 return new Blob([...localParts,...centralParts,endRecord],{type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"});
}
function createAcademicDocx(snapshot){
 const title=snapshot?.title||"تقرير التحصيل الدراسي";
 const metadata=[snapshot?.period_label||"الفترة الدراسية غير محددة",snapshot?.scope_label||"النطاق غير محدد",snapshot?.generated_at||""].filter(Boolean).join(" • ");
 const body=[academicDocxParagraph(title,{align:"center",bold:true,size:32,color:"123C43",after:220}),
  academicDocxParagraph(metadata,{align:"center",size:18,color:"687D7A",after:220})];
 if(snapshot?.intro)body.push(academicDocxParagraph(snapshot.intro,{size:20,after:180}));
 for(const section of snapshot?.sections||[]){
  body.push(academicDocxParagraph(section.title||"قسم التقرير",{bold:true,size:25,color:"0D6B57",after:100}));
  if(section.text)body.push(academicDocxParagraph(section.text,{size:20}));
  if(Array.isArray(section.rows)&&section.rows.length){
   const table=academicDocxTable(section);if(table)body.push(table,academicDocxParagraph("",{size:8,after:120}));
  }else if(!section.text)body.push(academicDocxParagraph("لا توجد بيانات معتمدة لهذا القسم في الفترة المحددة.",{size:19,color:"7A8986"}));
 }
 if(snapshot?.notes?.length){
  body.push(academicDocxParagraph("ملاحظات منهجية",{bold:true,size:24,color:"0D6B57"}));
  for(const note of snapshot.notes)body.push(academicDocxParagraph(note,{size:19}));
 }
 const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 const documentXml=xml+'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>'+body.join("")+
  '<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="900" w:bottom="850" w:left="900" w:header="425" w:footer="425" w:gutter="0"/></w:sectPr></w:body></w:document>';
 const styles=xml+'<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Tahoma" w:hAnsi="Tahoma" w:eastAsia="Tahoma" w:cs="Tahoma"/><w:rtl/><w:lang w:val="ar-OM" w:eastAsia="ar-OM" w:bidi="ar-OM"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:bidi/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>';
 const header=xml+'<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'+academicDocxParagraph("سلطنة عمان  |  وزارة التعليم  |  مدرسة أبو دجانة الأنصاري للبنين (9–12)",{align:"center",bold:true,size:18,color:"315B55"})+'</w:hdr>';
 const footer=xml+'<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:bidi/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:rtl/><w:rFonts w:ascii="Tahoma" w:hAnsi="Tahoma" w:cs="Tahoma"/></w:rPr><w:t>تقرير التحصيل الدراسي  •  صفحة </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>';
 const contentTypes='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>';
 const packageRels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
 const documentRels='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>';
 return academicZipStored([
  {name:"[Content_Types].xml",content:contentTypes},{name:"_rels/.rels",content:packageRels},
  {name:"word/document.xml",content:documentXml},{name:"word/styles.xml",content:styles},
  {name:"word/header1.xml",content:header},{name:"word/footer1.xml",content:footer},
  {name:"word/_rels/document.xml.rels",content:documentRels}
 ]);
}
function downloadAcademicWord(){
 if(!liveBootstrap?.capabilities?.can_print_reports){$("academicReportStatus").textContent="لا تملك صلاحية تصدير التقارير إلى Word.";return;}
 if(!lastGeneratedReport)return;
 const title=lastGeneratedReport?.title||"تقرير التحصيل الدراسي";
 const blob=createAcademicDocx(lastGeneratedReport),url=URL.createObjectURL(blob),link=document.createElement("a");
 const safeTitle=title.replace(/[/:*?"<>|]/g,"-").replaceAll("\\","-");
 link.href=url;link.download=safeTitle+".docx";link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1500);
}
let sheetJsPromise=null;
async function loadSheetJsForReport(){
 if(globalThis.XLSX)return globalThis.XLSX;
 if(!sheetJsPromise)sheetJsPromise=new Promise((resolve,reject)=>{
  const script=document.createElement("script");script.src="./vendor/xlsx.full.min.js";script.async=true;
  script.onload=()=>globalThis.XLSX?resolve(globalThis.XLSX):reject(new Error("تعذر تحميل محرك Excel."));
  script.onerror=()=>{sheetJsPromise=null;reject(new Error("تعذر تحميل محرك Excel من ملفات الوحدة."));};
  document.head.append(script);
 });
 return sheetJsPromise;
}
async function downloadAcademicXlsx(){
 if(!liveBootstrap?.capabilities?.can_print_reports){$("academicReportStatus").textContent="لا تملك صلاحية تصدير التقارير إلى Excel.";return;}
 if(!lastGeneratedReport)return;
 const button=$("excelAcademicReport");button.disabled=true;
 try{
  const XLSX=await loadSheetJsForReport(),workbook=XLSX.utils.book_new();
  const metadata=[
   ["التقرير",lastGeneratedReport.title],["الفترة",lastGeneratedReport.period_label],
   ["النطاق",lastGeneratedReport.scope_label],["تاريخ الإنشاء",lastGeneratedReport.generated_at],
   ["ملاحظة","توزيع كل قسم في ورقة مستقلة؛ المصدر هو البيانات الأكاديمية المعتمدة."]
  ];
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet(metadata),"بيانات التقرير");
  for(let index=0;index<(lastGeneratedReport.sections||[]).length;index++){
   const section=lastGeneratedReport.sections[index],rows=[[section.title],section.headers||[]];
   for(const row of section.rows||[])rows.push((section.fields||[]).map(field=>row[field]==null?"":formatReportCell(row[field])));
   if(section.text)rows.push([section.text]);
   const sheet=XLSX.utils.aoa_to_sheet(rows);
   if(sheet["!ref"]&&section.headers?.length>0)sheet["!autofilter"]={ref:"A2:"+XLSX.utils.encode_cell({r:Math.max(1,rows.length-1),c:section.headers.length-1})};
   XLSX.utils.book_append_sheet(workbook,sheet,("قسم "+(index+1)+" "+section.title).slice(0,31));
  }
  XLSX.writeFile(workbook,(lastGeneratedReport.title||"تقرير التحصيل").replace(/[\\/:*?"<>|]/g,"-")+".xlsx",{compression:true});
 }catch(error){$("academicReportStatus").textContent=error?.message||"تعذر إنشاء ملف Excel.";}
 finally{button.disabled=false;}
}

function populatePlanScopeKeys(){
 const type=$("planScopeType").value,key=$("planScopeKey");key.replaceChildren();
 const data=liveBootstrap||{},isAdmin=data.principal?.is_general_admin===true;
 let values=[];
 if(type==="class")values=data.scope?.classes||[];
 else if(type==="subject")values=data.scope?.subjects||[];
 else if(type==="grade")values=isAdmin?[...new Set((data.scope?.classes||[]).map(academicGradeFromClassName).filter(Boolean))]:[];
 else if(type==="school"&&isAdmin)values=["school"];
 for(const value of values)key.append(option(type==="school"?"المدرسة":value,value));
}
function planBaseline(analytics,scopeType,scopeKey){
 if(scopeType==="class")return {scope_type:scopeType,scope_key:scopeKey,metrics:(analytics.classes||[]).find(row=>row.class_name===scopeKey)||null};
 if(scopeType==="subject")return {scope_type:scopeType,scope_key:scopeKey,metrics:(analytics.subjects||[]).filter(row=>row.subject_name===scopeKey)};
 if(scopeType==="grade")return {scope_type:scopeType,scope_key:scopeKey,metrics:(analytics.classes||[]).filter(row=>String(row.class_name).split("/")[0]===scopeKey)};
 return {scope_type:"school",metrics:analytics.summary||{}};
}
async function saveImprovementPlan(){
 if(!canManageAcademicWorkspace()){
  $("improvementPlansStatus").textContent="إنشاء وتعديل خطط التحسين متاح من مركز قيادة التحصيل لمدير النظام العام فقط.";
  return;
 }
 const periodId=$("academicTerm").value,scopeType=$("planScopeType").value,scopeKey=$("planScopeKey").value;
 const title=$("planTitle").value.trim(),focus=$("planFocus").value.trim();
 if(!periodId||!scopeKey||title.length<3||focus.length<3){alert("أكمل الفترة وعنوان الخطة ونطاقها ومجال التركيز.");return;}
 const classFilter=scopeType==="class"?scopeKey:null,cacheKey=periodId+"|"+(classFilter||"*");
 $("savePlanDraft").disabled=true;
 try{
  let analytics=periodAnalyticsCache.get(cacheKey);
  if(!analytics){
   const response=await academicRequest("period_analytics",{period_id:periodId,class_name:classFilter});
   analytics=response.analytics||{};periodAnalyticsCache.set(cacheKey,analytics);
  }
  const actionLines=$("planActionsText").value.split(/\r?\n/).map(value=>value.trim()).filter(Boolean);
  if(!actionLines.length){alert("أضف إجراءً تنفيذياً واحداً على الأقل.");return;}
  const targetSnapshot={target_pass_rate:$("planTargetPassRate").value===""?null:Number($("planTargetPassRate").value),
   target_students_at_risk:$("planTargetRisk").value===""?null:Number($("planTargetRisk").value),
   target_date:$("planDueDate").value||null};
  if(!$("planFinalMasteryTargetWrap").hidden&&$("planFinalMasteryTarget").value!==""){
   const value=Number($("planFinalMasteryTarget").value);
   if(!Number.isFinite(value)||value<0||value>100)throw new Error("مستهدف نسبة الإتقان في الاختبار النهائي غير صالح.");
   targetSnapshot.target_final_exam_mastery_pct=value;
  }
  const baseline=planBaseline(analytics,scopeType,scopeKey);
  const response=await academicRequest("plan_save",{period_id:periodId,scope_type:scopeType,scope_key:scopeKey,
   title,focus_area:focus,baseline_snapshot:{...baseline,captured_at:new Date().toISOString(),source:"approved_results"},
   target_snapshot:targetSnapshot,actions:actionLines.map(line=>{const parts=line.split("|");return {title:parts.shift().trim(),description:parts.join("|").trim(),responsible:$("planResponsible").value.trim(),due_date:$("planDueDate").value||null};})});
  improvementPlanCache.delete(periodId);
  $("planTitle").value="";$("planFocus").value="";$("planActionsText").value="";$("planResponsible").value="";
  $("planTargetPassRate").value="";$("planTargetRisk").value="";$("planFinalMasteryTarget").value="";
  await loadImprovementPlans(true);
  $("improvementPlansStatus").textContent="حُفظت الخطة كمسودة؛ لا تُعد خطة معتمدة قبل موافقة المسؤول المخول.";
 }catch(error){alert(error?.message||"تعذر حفظ مسودة الخطة.");}
 finally{$("savePlanDraft").disabled=false;}
}
async function loadImprovementPlans(force=false){
 const periodId=$("academicTerm").value;
 if(!periodId||!liveBootstrap?.capabilities?.can_view)return;
 const cached=improvementPlanCache.get(periodId);
 if(cached&&!force){renderImprovementPlans(cached);return;}
 $("improvementPlansStatus").textContent="جارٍ تحميل الخطط ضمن نطاق الصلاحيات…";
 try{
  const data=await academicRequest("plan_list",{period_id:periodId});
  const plans=Array.isArray(data.plans)?data.plans:[];
  if(periodId!==$("academicTerm").value)return;
  improvementPlanCache.set(periodId,plans);renderImprovementPlans(plans);
  $("improvementPlansStatus").textContent=plans.length+" خطة في هذه الفترة.";
 }catch(error){if(periodId===$("academicTerm").value)$("improvementPlansStatus").textContent=error?.message||"تعذر تحميل الخطط.";}
}
function setImprovementPlanActionDraft(actionId,patch){
 const key=String(actionId),current=improvementPlanActionDrafts.get(key)||{};
 improvementPlanActionDrafts.set(key,{...current,...patch});
}
function renderImprovementPlans(plans){
 const host=$("improvementPlansList");host.replaceChildren();
 if(!plans.length){host.append(renderHistoryEmpty("لا توجد خطط تحسين محفوظة لهذه الفترة."));return;}
 for(const plan of plans){
  const safeStatus=["draft","approved","in_progress","completed","cancelled"].includes(String(plan.status))?String(plan.status):"unknown";
  const card=el("article","ap-plan-card ap-plan-card-"+safeStatus),head=el("div","ap-plan-card-head"),title=el("h5","",plan.title);card.dataset.status=safeStatus;
  const statusLabel={draft:"مسودة",approved:"معتمدة",in_progress:"قيد التنفيذ",completed:"مكتملة",cancelled:"ملغاة"}[plan.status]||plan.status;
  head.append(title,el("span","ap-status ap-plan-status is-"+safeStatus,statusLabel));
  card.append(head,el("p","ap-plan-meta",(plan.scope_type==="class"?"الشعبة: ":plan.scope_type==="subject"?"المادة: ":plan.scope_type==="grade"?"الصف: ":"النطاق: ")+plan.scope_key+" • "+plan.focus_area));
  const masteryBaseline=plan.baseline_snapshot?.final_exam_mastery;
  if(masteryBaseline?.tested_count>0&&liveBootstrap?.capabilities?.can_view_component_mastery===true){
   const target=plan.target_snapshot?.target_final_exam_mastery_pct;
   const panel=el("div","ap-plan-meta");
   panel.append(el("strong","","نسبة الإتقان في الاختبار النهائي"),el("p","","خط الأساس: "+masteryBaseline.mastery_pct+"% ("+masteryBaseline.mastered_count+"/"+masteryBaseline.tested_count+") • المستهدف: "+(target==null?"—":target+"%")));
   const select=document.createElement("select"),result=el("p","ap-review-muted"),periods=liveBootstrap?.archive?.academic_periods||[];
   select.append(option("اختر فترة القياس اللاحق",""));
   const periodOrder=period=>{
    const year=liveBootstrap?.archive?.academic_years?.find(i=>i.id===period?.academic_year_id);
    return Number(String(year?.label||"").split("/")[0])*2+(period?.term_code==="second"?1:0);
   };
   const baselinePeriod=periods.find(p=>p.id===masteryBaseline.period_id);
   for(const period of periods){
    if(!baselinePeriod||!(periodOrder(period)>periodOrder(baselinePeriod)))continue;
    const year=liveBootstrap?.archive?.academic_years?.find(i=>i.id===period.academic_year_id);
    select.append(option((year?.label||"عام")+" — "+(period.term_code==="first"?"الفصل الأول":"الفصل الثاني"),period.id));
   }
   select.setAttribute("aria-label","فترة قياس أثر الخطة");
   let preview=null;
   const canSaveMeasurement=canManageAcademicWorkspace()&&liveBootstrap?.capabilities?.can_manage_component_measurements===true&&["approved","in_progress","completed"].includes(plan.status);
   const savedMeasurements=el("div","ap-plan-evidence-list");
   const renderMeasurements=measurements=>{
    savedMeasurements.replaceChildren();
    for(const item of measurements||[]){
     const current=item.measurement||{};
     savedMeasurements.append(el("p","","قياس موثق — "+String(item.created_at||"")+" • "+current.mastery_pct+"% ("+current.mastered_count+"/"+current.tested_count+") • الفرق "+item.delta_pct+" نقطة مئوية."));
    }
    if(!savedMeasurements.childElementCount)savedMeasurements.append(el("p","","لا توجد قياسات موثقة بعد."));
   };
   const saveMeasurement=planButton("حفظ قياس الأثر",async()=>{
    if(!preview||preview.period!==select.value)return;
    const evidence=preview;saveMeasurement.disabled=true;
    try{
     const response=await academicRequest("component_plan_measure",{plan_id:plan.id,period_id:evidence.period,expected:evidence.mastery});
     if(preview!==evidence)return;
     result.textContent="حُفظ قياس نسبة الإتقان في الاختبار النهائي: "+response.measurement.delta_pct+" نقطة مئوية (مقارنة وصفية).";
     preview=null;renderMeasurements([response.measurement]);
    }catch(error){result.textContent=error.message;if(preview===evidence)saveMeasurement.disabled=false;}
   });
   saveMeasurement.disabled=true;
   const listMeasurements=planButton("عرض القياسات المحفوظة",async()=>{
    listMeasurements.disabled=true;
    try{const response=await academicRequest("component_plan_measurements",{plan_id:plan.id});renderMeasurements(response.measurements);}
    catch(error){savedMeasurements.textContent=error.message;}finally{listMeasurements.disabled=false;}
   });
   const button=planButton("قياس فرق نسبة الإتقان في الاختبار النهائي",async()=>{
    if(!select.value){result.textContent="اختر فترة القياس.";return;}
    const selected=select.value;button.disabled=true;preview=null;saveMeasurement.disabled=true;
    try{
     const {mastery}=await academicRequest("component_mastery",{period_id:selected,...finalMasteryScope(plan.scope_type,plan.scope_key)});
     if(select.value!==selected)return;
     const impact=finalMasteryImpact(masteryBaseline,mastery);
     if(impact!=null&&canSaveMeasurement){preview={period:selected,mastery};saveMeasurement.disabled=false;}
     result.textContent=impact==null?"لا توجد درجات اختبار نهائي للقياس.":"القياس: "+mastery.mastery_pct+"% ("+mastery.mastered_count+"/"+mastery.tested_count+")؛ الفرق: "+impact+" نقطة مئوية. مقارنة وصفية، وليست إثباتاً للأثر السببي.";
    }catch(error){result.textContent=error.message;}
    finally{button.disabled=false;}
   });
   select.addEventListener("change",()=>{result.textContent="";preview=null;saveMeasurement.disabled=true;});
   panel.append(select,button,result);
   if(canSaveMeasurement)panel.append(saveMeasurement,listMeasurements,savedMeasurements);
   card.append(panel);
  }
  const actions=el("div","ap-plan-actions");
  for(const action of plan.actions||[]){
   const item=el("div","ap-plan-action");
   item.dataset.actionId=String(action.id);
   item.append(el("strong","",action.action_title),el("small","",(action.responsible_name||"دون مسؤول محدد")+(action.due_date?" • "+action.due_date:"")));
   const controls=el("div","ap-plan-action-controls"),status=document.createElement("select"),note=document.createElement("textarea"),save=el("button","ap-secondary","حفظ الإجراء");
   for(const [value,label] of [["pending","لم يبدأ"],["in_progress","قيد التنفيذ"],["completed","مكتمل"],["cancelled","ملغى"]])status.append(option(label,value));
   const actionDraft=improvementPlanActionDrafts.get(String(action.id))||{};
   status.value=actionDraft.status??action.status;note.value=actionDraft.resultNote??action.result_note??"";note.placeholder="نتيجة التنفيذ / ملاحظات المتابعة";
   status.addEventListener("change",()=>setImprovementPlanActionDraft(action.id,{status:status.value}));
   note.addEventListener("input",()=>setImprovementPlanActionDraft(action.id,{resultNote:note.value}));
   const canApprove=canManageAcademicWorkspace();
   const canUpdateAction=canApprove&&["approved","in_progress"].includes(plan.status);
   status.disabled=!canUpdateAction;note.disabled=!canUpdateAction;save.disabled=!canUpdateAction;
   save.type="button";save.addEventListener("click",()=>{const draft=improvementPlanActionDrafts.get(String(action.id))||{};const selectedStatus=draft.status??status.value??"pending";const selectedNote=draft.resultNote??note.value??"";void updatePlanAction(action.id,selectedStatus,selectedNote);});
   controls.append(status,note,save);item.append(controls);
   const evidence=el("div","ap-plan-evidence"),kind=document.createElement("input"),evidenceNote=document.createElement("textarea"),addEvidence=el("button","ap-secondary","إضافة شاهد");
   const evidenceList=el("div","ap-plan-evidence-list");
   evidenceNote.rows=2;
   const evidenceDraft=improvementPlanActionDrafts.get(String(action.id))||{};
   kind.value=evidenceDraft.evidenceType??"متابعة";evidenceNote.value=evidenceDraft.evidenceNote??"";
   kind.placeholder="نوع الشاهد";evidenceNote.placeholder="وصف الشاهد أو أثر التنفيذ";
   kind.addEventListener("input",()=>setImprovementPlanActionDraft(action.id,{evidenceType:kind.value}));
   evidenceNote.addEventListener("input",()=>setImprovementPlanActionDraft(action.id,{evidenceNote:evidenceNote.value}));
   const canAddEvidence=canApprove&&["approved","in_progress","completed"].includes(plan.status);
   kind.disabled=!canAddEvidence;evidenceNote.disabled=!canAddEvidence;addEvidence.disabled=!canAddEvidence;
   addEvidence.type="button";addEvidence.addEventListener("click",()=>{void addPlanEvidence(action.id,kind.value,evidenceNote.value);});
   evidence.append(kind,evidenceNote,addEvidence);item.append(evidence);
   for(const entry of action.evidence||[])evidenceList.append(el("p","",String(entry.evidence_type||"شاهد")+" • "+String(entry.evidence_note||"")));
   item.append(evidenceList);actions.append(item);
  }
  card.append(actions);
  const buttons=el("div","ap-plan-buttons");
  const canApprove=canManageAcademicWorkspace();
  if(canApprove&&plan.status==="draft")buttons.append(planButton("اعتماد الخطة",()=>transitionPlan(plan.id,"approved")));
  if(canApprove&&plan.status==="approved")buttons.append(planButton("بدء التنفيذ",()=>transitionPlan(plan.id,"in_progress")));
  if(canApprove&&plan.status==="in_progress")buttons.append(planButton("إكمال الخطة",()=>transitionPlan(plan.id,"completed")));
  card.append(buttons);host.append(card);
 }
}
function planButton(label,handler){const button=el("button","ap-secondary",label);button.type="button";button.addEventListener("click",handler);return button;}
async function transitionPlan(planId,status){
 try{await academicRequest("plan_approve",{plan_id:planId,status});improvementPlanCache.delete($("academicTerm").value);await loadImprovementPlans(true);}
 catch(error){alert(error?.message||"تعذر تحديث حالة الخطة.");}
}
async function updatePlanAction(actionId,status,resultNote){
 try{
  await academicRequest("plan_action_update",{action_id:actionId,status,result_note:resultNote});
  const draft=improvementPlanActionDrafts.get(String(actionId))||{};
  delete draft.status;delete draft.resultNote;
  if(Object.keys(draft).length)improvementPlanActionDrafts.set(String(actionId),draft);
  else improvementPlanActionDrafts.delete(String(actionId));
  improvementPlanCache.delete($("academicTerm").value);
  await loadImprovementPlans(true);
 }catch(error){alert(error?.message||"تعذر تحديث الإجراء.");}
}
async function addPlanEvidence(actionId,evidenceType,evidenceNote){
 const kind=String(evidenceType||"").trim(),note=String(evidenceNote||"").trim();
 if(kind.length<2||note.length<2){$("improvementPlansStatus").textContent="اكتب نوع الشاهد ووصفه قبل الحفظ.";return;}
 const periodId=$("academicTerm").value;
 try{
  const response=await academicRequest("plan_evidence_add",{
   action_id:actionId,evidence_type:kind,evidence_note:note
  });
  const returned=recordObject(response?.evidence)?response.evidence:{};
  const savedEvidence={
   ...returned,
   evidence_type:String(returned.evidence_type||kind),
   evidence_note:String(returned.evidence_note||note),
   recorded_at:returned.recorded_at||new Date().toISOString()
  };
  const cachedPlans=improvementPlanCache.get(periodId);
  let actionFound=false;
  if(Array.isArray(cachedPlans)){
   const nextPlans=cachedPlans.map(plan=>({
    ...plan,
    actions:(plan.actions||[]).map(action=>{
     if(String(action.id)!==String(actionId))return action;
     actionFound=true;
     const current=Array.isArray(action.evidence)?action.evidence:[];
     const alreadySaved=savedEvidence.id&&current.some(entry=>String(entry.id)===String(savedEvidence.id));
     return alreadySaved?action:{...action,evidence:[...current,savedEvidence]};
    })
   }));
   improvementPlanCache.set(periodId,nextPlans);
   if(actionFound)renderImprovementPlans(nextPlans);
  }
  if(!actionFound){
   improvementPlanCache.delete(periodId);
   await loadImprovementPlans(true);
   const refreshed=improvementPlanCache.get(periodId)||[];
   const refreshedAction=refreshed.flatMap(plan=>plan.actions||[]).find(action=>String(action.id)===String(actionId));
   if(!refreshedAction||(refreshedAction.evidence||[]).length===0){
    throw new Error("تم إرسال طلب حفظ الشاهد، لكن تعذر التحقق من ظهوره في الخطة.");
   }
  }
  const remainingDraft=improvementPlanActionDrafts.get(String(actionId))||{};delete remainingDraft.evidenceType;delete remainingDraft.evidenceNote;improvementPlanActionDrafts.set(String(actionId),remainingDraft);
  $("improvementPlansStatus").textContent="تم حفظ الشاهد وتحديث الخطة.";
 }catch(error){const message=error?.message||"تعذر حفظ الشاهد.";$("improvementPlansStatus").textContent=message;alert(message);}
}

function svgElement(tag,attributes={}){
 const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
 for(const [name,value] of Object.entries(attributes))node.setAttribute(name,String(value));
 return node;
}
function renderAcademicDonut(targetId,gradeCounts){
 const target=$(targetId);if(!target)return;target.replaceChildren();
 const order=["أ","ب","ج","د","هـ"],palette={"أ":"#0d6b57","ب":"#15977a","ج":"#4e8399","د":"#c49a4a","هـ":"#b0443d"};
 const extraLabels=Object.keys(recordObject(gradeCounts)?gradeCounts:{}).filter(label=>!order.includes(label)).sort((a,b)=>a.localeCompare(b,"ar"));
 const labels=[...order,...extraLabels];
 const entries=labels.map(label=>({label,value:Math.max(0,Number(gradeCounts?.[label])||0)})).filter(item=>item.value>0);
 const total=entries.reduce((sum,item)=>sum+item.value,0);
 if(!total){target.append(renderHistoryEmpty("لا توجد درجات معتمدة لتوزيعها."));return;}
 const svg=svgElement("svg",{viewBox:"0 0 140 140",role:"img","aria-label":"توزيع سجلات النتائج حسب التقدير"});
 const center=70,radius=49,circ=2*Math.PI*radius;
 svg.append(svgElement("circle",{cx:center,cy:center,r:radius,fill:"none",stroke:"#e8efeb","stroke-width":16}));
 let offset=0;
 for(const item of entries){
  const segment=item.value/total*circ;
  svg.append(svgElement("circle",{cx:center,cy:center,r:radius,fill:"none",stroke:palette[item.label]||"#78909c","stroke-width":16,
   "stroke-dasharray":segment+" "+(circ-segment),"stroke-dashoffset":-offset,transform:"rotate(-90 70 70)"}));
  offset+=segment;
 }
 const countText=svgElement("text",{x:center,y:67,"text-anchor":"middle","font-size":21,"font-weight":900,fill:"#173c4c"});
 countText.textContent=count(total);
 const labelText=svgElement("text",{x:center,y:83,"text-anchor":"middle","font-size":8.5,fill:"#73878c"});
 labelText.textContent="سجل نتيجة";
 svg.append(countText,labelText);target.append(svg);
 const legend=el("div","ap-grade-legend");
 for(const item of entries){
  const row=el("div","ap-grade-legend-item");
  const left=el("span","ap-grade-legend-label");
  const swatch=el("i","");swatch.style.background=palette[item.label]||"#78909c";
  left.append(swatch,el("strong","", "التقدير "+item.label));
  row.append(left,el("b","",count(item.value)));legend.append(row);
 }
 target.append(legend);
}
function renderAcademicDrillList(target,rows,kind){
 target.replaceChildren();
 if(!rows.length){
  target.append(renderHistoryEmpty(kind==="top"?"لم تسجل هذه المادة والشعبة أسماء ضمن قائمة المجيدين المعتمدة.":"لا توجد حالات موثقة تحتاج إلى دعم في هذه المادة والشعبة ضمن الدرجات المحتسبة."));
  return;
 }
 const list=el("div","ap-drill-list");
 for(const row of rows){
  const item=el("article","ap-drill-person");
  item.append(el("strong","",String(row.student_name||"طالب")));
  if(kind==="top"){
   const score=row.normalized_score==null?"—":Number(row.normalized_score).toFixed(1)+"%";
   item.append(el("span","ap-drill-score",score));
   item.append(el("small","",String(row.grade_label_snapshot||"تقدير غير محدد")+" • المركز "+count(Number(row.subject_rank)||0)));
  }else{
   item.append(el("span","ap-drill-support","يستفيد من متابعة داعمة"));
   item.append(el("small","", "المواد التي تحتاج متابعة: "+(Array.isArray(row.failed_subjects)?row.failed_subjects:[]).join("، ")));
  }
  list.append(item);
 }
 target.append(list);
}
async function openAcademicDrillDown(className,subjectName){
 const classKey=String(className||"").trim(),subjectKey=String(subjectName||"").trim(),periodId=$("academicTerm")?.value||"";
 const dialog=$("drillModal");
 if(!dialog||!classKey||!subjectKey||!periodId)return;
 if(!liveBootstrap?.capabilities?.can_view){$("periodAnalyticsStatus").textContent="لا تتوفر صلاحية الاطلاع على تفاصيل التحليل.";return;}
 const allowed=liveBootstrap?.principal?.is_general_admin===true||(liveBootstrap?.scope?.classes||[]).includes(classKey);
 if(!allowed){$("periodAnalyticsStatus").textContent="هذه الشعبة خارج نطاق صلاحيات حسابك.";return;}
 $("drillModalTitle").textContent="تفاصيل التحصيل: "+subjectKey;
 $("drillModalScope").textContent="الشعبة "+classKey+" • "+awaitingPeriodLabel();
 $("drillModalNote").textContent="تُعرض هنا النتائج المحتسبة المعتمدة فقط. الغائب والمنقول والمعفى والمنسحب وأي نتيجة غير محتسبة لا تتحول إلى صفر ولا تُصنف رسوباً.";
 $("drillTopStudents").replaceChildren(renderHistoryEmpty("جارٍ تحميل المجيدين الفعليين…"));
 $("drillSupportStudents").replaceChildren(renderHistoryEmpty("جارٍ تحميل حالات الدعم الفعلية…"));
 if(typeof dialog.showModal==="function"&&!dialog.open)dialog.showModal();else dialog.setAttribute("open","");
 const cacheKey=periodId+"|"+classKey;
 try{
  let analytics=periodAnalyticsCache.get(cacheKey);
  if(!analytics){
   const response=await academicRequest("period_analytics",{period_id:periodId,class_name:classKey});
   analytics=response.analytics||{};periodAnalyticsCache.set(cacheKey,analytics);
  }
  if($("academicTerm").value!==periodId)return;
  const top=(Array.isArray(analytics.top_students)?analytics.top_students:[])
   .filter(row=>String(row.class_name)===classKey&&String(row.subject_name)===subjectKey)
   .sort((a,b)=>Number(a.subject_rank)-Number(b.subject_rank));
  const risk=(Array.isArray(analytics.students_at_risk)?analytics.students_at_risk:[])
   .filter(row=>Array.isArray(row.class_names)&&row.class_names.includes(classKey)&&Array.isArray(row.failed_subjects)&&row.failed_subjects.includes(subjectKey));
  renderAcademicDrillList($("drillTopStudents"),top,"top");
  renderAcademicDrillList($("drillSupportStudents"),risk,"support");
  $("drillModalDataNote").textContent=Number(analytics.summary?.total_results||0)>0
   ?"تم تحميل التفاصيل من period_analytics للفترة والشعبة المحددتين."
   :"لا توجد نتائج محتسبة في هذا النطاق؛ لم تُنشأ درجات أو حالات تعثر افتراضية.";
 }catch(error){
  $("drillTopStudents").replaceChildren(renderHistoryEmpty(error?.message||"تعذر تحميل المجيدين."));
  $("drillSupportStudents").replaceChildren(renderHistoryEmpty(error?.message||"تعذر تحميل حالات الدعم."));
  $("drillModalDataNote").textContent="تعذر التحقق من بيانات هذه الشعبة والمادة.";
 }
}

function renderAcademicBars(targetId,rows,labelField){
 const target=$(targetId);if(!target)return;target.replaceChildren();
 const items=(Array.isArray(rows)?rows:[]).filter(row=>row&&row.average_normalized_score!=null)
  .map(row=>({...row,_value:Number(row.average_normalized_score)}))
  .filter(row=>Number.isFinite(row._value)).sort((a,b)=>b._value-a._value).slice(0,12);
 if(!items.length){target.append(renderHistoryEmpty("لا توجد متوسطات رقمية معتمدة لهذا النطاق."));return;}
 for(const row of items){
  const drillable=targetId==="periodSubjectBars"&&row.class_name&&row.subject_name&&Number(row.result_count)>0;
  const item=document.createElement(drillable?"button":"div");
  item.className="ap-live-bar-row"+(drillable?" lb-drill":"");
  if(drillable){
   item.type="button";item.dataset.className=String(row.class_name);item.dataset.subjectName=String(row.subject_name);
   item.setAttribute("aria-label","تفاصيل "+String(row.subject_name)+" في الشعبة "+String(row.class_name));
   item.title="عرض المجيدين والطلاب الذين يحتاجون إلى دعم في "+String(row.subject_name)+" • "+String(row.class_name);
   item.addEventListener("click",()=>void openAcademicDrillDown(row.class_name,row.subject_name));
  }
  const label=String(row[labelField]||"—")+(row.class_name&&labelField!=="class_name"?" • "+row.class_name:"");
  item.append(el("span","ap-live-bar-label",label));
  const track=el("div","ap-live-bar-track"),fill=el("span","ap-live-bar-fill");
  const value=Math.max(0,Math.min(100,row._value));fill.style.width=value+"%";
  fill.classList.add(value>=85?"is-high":value>=70?"is-mid":"is-low");track.append(fill);
  item.append(track,el("b","ap-live-bar-value",row._value.toFixed(1)+"%"));
  target.append(item);
 }
}
function renderAcademicHeatmap(rows){
 const target=$("periodHeatmap");if(!target)return;target.replaceChildren();
 const valid=(Array.isArray(rows)?rows:[]).filter(row=>row&&row.subject_name&&row.class_name);
 const subjects=[...new Set(valid.map(row=>String(row.subject_name)))].sort((a,b)=>a.localeCompare(b,"ar"));
 const classes=sortAcademicClassNames([...new Set(valid.map(row=>String(row.class_name)))]);
 if(!subjects.length||!classes.length){target.append(renderHistoryEmpty("لا توجد بيانات مواد وشعب كافية لبناء الخريطة الحرارية."));return;}
 const lookup=new Map(valid.map(row=>[String(row.subject_name)+"\u001f"+String(row.class_name),row]));
 const table=el("table","ap-heatmap-table"),thead=el("thead",""),head=el("tr","");
 head.append(el("th","","المادة / الشعبة"));
 for(const className of classes)head.append(el("th","",className));
 thead.append(head);table.append(thead);
 const body=el("tbody","");
 for(const subject of subjects){
  const tr=el("tr","");tr.append(el("th","ap-heatmap-subject",subject));
  for(const className of classes){
   const row=lookup.get(subject+"\u001f"+className),value=row?.average_normalized_score==null?null:Number(row.average_normalized_score);
   const hasActualRows=Boolean(row&&Number(row.result_count)>0),cell=el("td","");
   let chip;
   if(hasActualRows){
    chip=document.createElement("button");chip.type="button";chip.className="ap-heatmap-cell hm-tile";
    chip.dataset.className=String(className);chip.dataset.subjectName=String(subject);
    chip.setAttribute("aria-label","تفاصيل "+subject+" في الشعبة "+className);
    chip.addEventListener("click",()=>void openAcademicDrillDown(className,subject));
    chip.textContent=value!=null&&Number.isFinite(value)?value.toFixed(1)+"%":"بيانات غير مكتملة";
    chip.title=value!=null&&Number.isFinite(value)?subject+" • "+className+" • متوسط "+value.toFixed(1)+"%":"توجد سجلات معتمدة لكن لا تتوفر نسبة محتسبة";
    if(value!=null&&Number.isFinite(value))chip.classList.add(value>=85?"is-high":value>=75?"is-good":value>=60?"is-watch":"is-low");
    else chip.classList.add("is-unscored");
   }else{
    chip=el("span","ap-heatmap-cell","—");chip.title="لا توجد نتائج معتمدة لهذه المادة والشعبة.";
   }
   cell.append(chip);tr.append(cell);
  }
  body.append(tr);
 }
 table.append(body);target.append(table);
}
function renderPeriodTrend(periods){
 const target=$("periodTrendChart");if(!target)return;target.replaceChildren();
 const rows=(Array.isArray(periods)?periods:[]).map(period=>({...period,_value:period.pass_rate==null?null:Number(period.pass_rate)}));
 const valid=rows.filter(row=>row._value!=null&&Number.isFinite(row._value));
 if(!valid.length){target.append(renderHistoryEmpty("لا توجد فترات تحتوي على نسب نجاح معتمدة لرسم الاتجاه."));return;}
 const width=620,height=220,left=44,right=22,top=22,bottom=48,plotW=width-left-right,plotH=height-top-bottom;
 const svg=svgElement("svg",{viewBox:"0 0 "+width+" "+height,role:"img","aria-label":"اتجاه نسبة النجاح عبر الفترات"});
 for(const tick of [0,25,50,75,100]){
  const y=top+plotH-(tick/100)*plotH;
  svg.append(svgElement("line",{x1:left,y1:y,x2:width-right,y2:y,stroke:"#e5eeea","stroke-dasharray":"3 4"}));
  const textNode=svgElement("text",{x:left-9,y:y+3,"text-anchor":"end","font-size":10,fill:"#75898e"});textNode.textContent=tick+"%";svg.append(textNode);
 }
 const step=rows.length>1?plotW/(rows.length-1):0;
 const coords=rows.map((row,index)=>({row,x:rows.length>1?left+index*step:left+plotW/2,y:row._value==null?null:top+plotH-(Math.max(0,Math.min(100,row._value))/100)*plotH}));
 let path="";
 for(const point of coords){if(point.y==null)continue;path+=(path?" L ":"M ")+point.x+" "+point.y;}
 if(path)svg.append(svgElement("path",{d:path,fill:"none",stroke:"#0d6b57","stroke-width":3,"stroke-linecap":"round","stroke-linejoin":"round"}));
 for(const point of coords){
  if(point.y!=null){
   svg.append(svgElement("circle",{cx:point.x,cy:point.y,r:5.5,fill:"#fff",stroke:"#0d6b57","stroke-width":2.7}));
   const score=svgElement("text",{x:point.x,y:point.y-11,"text-anchor":"middle","font-size":10,"font-weight":900,fill:"#173e4c"});score.textContent=point.row._value.toFixed(1)+"%";svg.append(score);
  }
  const year=String(point.row.academic_year_label||"");
  const term=point.row.term_code==="first"?"ف1":point.row.term_code==="second"?"ف2":"";
  const lbl=svgElement("text",{x:point.x,y:height-24,"text-anchor":"middle","font-size":9,"font-weight":800,fill:"#526b73"});lbl.textContent=year;svg.append(lbl);
  const termLbl=svgElement("text",{x:point.x,y:height-10,"text-anchor":"middle","font-size":8,fill:"#849399"});termLbl.textContent=term;svg.append(termLbl);
 }
 target.append(svg);
}

function renderPeriodCohortVenn(comparison){
 const target=$("periodVennDiagram");if(!target)return;target.replaceChildren();
 const periods=Array.isArray(comparison?.periods)?comparison.periods:[],cohort=comparison?.cohort||{};
 const valid=periods.length===2&&periods.every(period=>Number(period.result_count)>0&&Number.isFinite(Number(period.student_count)))&&
  Number.isFinite(Number(cohort.shared_student_count))&&Number.isFinite(Number(cohort.union_student_count))&&Number(cohort.union_student_count)>0;
 if(!valid){target.append(renderHistoryEmpty("لا يظهر تقاطع الدفعات قبل توفر نتائج معتمدة في الفترتين وأعداد طلاب فعلية."));return;}
 const shared=Math.max(0,Math.min(Number(cohort.shared_student_count),Number(periods[0].student_count),Number(periods[1].student_count)));
 const firstOnly=Math.max(0,Number(periods[0].student_count)-shared),secondOnly=Math.max(0,Number(periods[1].student_count)-shared);
 const periodName=period=>[period.academic_year_label,period.term_code==="first"?"الفصل الأول":period.term_code==="second"?"الفصل الثاني":"الفترة"].filter(Boolean).join(" • ");
 const svg=svgElement("svg",{viewBox:"0 0 760 300",role:"img","aria-label":"مخطط تقاطع فوج الطلاب بين الفترتين"});
 svg.append(svgElement("circle",{cx:292,cy:145,r:116,fill:"#DCECE5",stroke:"#0D6B57","stroke-width":4,opacity:.9}));
 svg.append(svgElement("circle",{cx:468,cy:145,r:116,fill:"#F5E9C9",stroke:"#C49A4A","stroke-width":4,opacity:.9}));
 const label=(x,y,value,size,fill)=>{const node=svgElement("text",{x,y,"text-anchor":"middle","font-size":size,"font-weight":900,fill});node.textContent=String(value);svg.append(node);};
 label(228,65,periodName(periods[0]),17,"#174A40");label(532,65,periodName(periods[1]),17,"#80601F");
 label(225,151,count(firstOnly),34,"#174A40");label(380,151,count(shared),34,"#183D4F");label(535,151,count(secondOnly),34,"#80601F");
 label(225,183,"طلاب الفترة الأولى فقط",13,"#355F55");label(380,183,"مشتركون",13,"#345665");label(535,183,"طلاب الفترة الثانية فقط",13,"#80601F");
 const caption=svgElement("text",{x:380,y:278,"text-anchor":"middle","font-size":13,fill:"#61777B"});
 caption.textContent="إجمالي الاتحاد الفعلي: "+count(Number(cohort.union_student_count))+" طالباً • التداخل: "+(cohort.overlap_rate==null?"—":Number(cohort.overlap_rate).toFixed(1)+"%");
 svg.append(caption);target.append(svg);
}

function renderPeriodComparison(data){
 const comparison=data||{},periods=Array.isArray(comparison.periods)?comparison.periods:[],cohort=comparison.cohort||{};
 const noResults=periods.length>0&&periods.every(period=>Number(period.result_count||0)===0);
 if(noResults){
  renderPeriodCohortVenn(comparison);
  const waiting=periods.some(period=>period.status==="awaiting_results"||
   (liveBootstrap?.archive?.academic_periods||[]).some(item=>item.id===period.id&&item.status==="awaiting_results"));
  showAwaitingPanel("periodComparisonAwaiting",waiting,"الفترات المختارة",
   waiting?"لا توجد نتائج رسمية معتمدة في الفترات المختارة بعد. ستظهر المقارنة بعد وصول الكشوف واعتمادها، دون تقدير أرقام مسبقاً.":"لا توجد نتائج معتمدة قابلة للمقارنة في الفترات المختارة.");
  $("periodComparisonData").hidden=true;
  $("periodComparisonResults").hidden=false;
  return;
 }
 $("periodComparisonAwaiting").hidden=true;
 $("periodComparisonData").hidden=false;
 renderPeriodTrend(periods);
 const metrics=$("periodComparisonMetrics");metrics.replaceChildren();
 appendMetric(metrics,"طلاب مشتركون بين الفترتين",cohort.shared_student_count);
 renderPeriodCohortVenn(comparison);
 appendMetric(metrics,"إجمالي الطلاب في الدفعتين",cohort.union_student_count);
 appendMetric(metrics,"نسبة تداخل الدفعات",cohort.overlap_rate==null?"—":Number(cohort.overlap_rate).toFixed(1)+"%");
 const renderTable=(target,headers,rows,fields)=>{
  const wrap=$(target);wrap.replaceChildren();
  if(!rows.length){wrap.append(renderHistoryEmpty("لا توجد نتائج معتمدة قابلة للمقارنة في الفترات المختارة."));return;}
  const table=document.createElement("table"),thead=document.createElement("thead"),head=document.createElement("tr");
  for(const header of headers)head.append(el("th","",header));thead.append(head);table.append(thead);
  const tbody=document.createElement("tbody");
  for(const row of rows){const tr=document.createElement("tr");for(const field of fields){
   let value=row[field];
   if(["pass_rate","average_normalized_score"].includes(field))value=value==null?"—":Number(value).toFixed(1)+"%";
   if(field==="term_code")value=value==="first"?"الفصل الأول":"الفصل الثاني";
   if(field==="status")value=termStatusLabel(value);
   if(row.status==="awaiting_results"&&["student_count","result_count"].includes(field))value="—";
   tr.append(el("td","",value==null?"—":value));
  }tbody.append(tr);}
  table.append(tbody);wrap.append(table);
 };
 renderTable("periodComparisonTable",["العام","الفصل","حالة الفترة","الطلاب","سجلات المواد","نسبة النجاح","متوسط النسب"],periods,
  ["academic_year_label","term_code","status","student_count","result_count","pass_rate","average_normalized_score"]);
 renderTable("periodComparisonSubjects",["العام","الفصل","المادة","الشعبة","الطلاب","نسبة النجاح","متوسط النسب"],comparison.subjects||[],
  ["academic_year_label","term_code","subject_name","class_name","student_count","pass_rate","average_normalized_score"]);
 $("periodComparisonResults").hidden=false;
}
async function loadPeriodComparison(force=false){
 const periodA=$("comparisonPeriodA").value,periodB=$("comparisonPeriodB").value;
 if(!periodA||!periodB||periodA===periodB){$("periodComparisonStatus").textContent="اختر فترتين مختلفتين للمقارنة.";return;}
 const className=$("comparisonClass").value||null,key=[periodA,periodB].sort().join("|")+"|"+(className||"*");
 $("loadPeriodComparison").disabled=true;$("periodComparisonStatus").textContent="جارٍ إعداد المقارنة ضمن نطاق صلاحياتك…";
 try{
  let comparison=force?null:periodComparisonCache.get(key);
  if(!comparison){
   const data=await academicRequest("period_comparison",{period_ids:[periodA,periodB],class_name:className});
   comparison=data.comparison||{};periodComparisonCache.set(key,comparison);
  }
  renderPeriodComparison(comparison);
  $("periodComparisonStatus").textContent=(Array.isArray(comparison.periods)&&comparison.periods.length&&comparison.periods.every(period=>Number(period.result_count||0)===0))
   ?"الفترات المختارة بانتظار وصول النتائج الرسمية واعتمادها."
   :"اكتملت المقارنة • النتائج المعتمدة الحالية فقط.";
 }catch(error){$("periodComparisonResults").hidden=true;$("periodComparisonStatus").textContent=error?.message||"تعذر إعداد المقارنة.";}
 finally{$("loadPeriodComparison").disabled=false;}
}
 
let currentGradeToppers=null,gradeToppersOffset=0,gradeToppersBusy=false,topperContextEpoch=0;
const topperScope=()=>liveBootstrap?.capabilities?.can_view_assessment_approval===true?{unified:true,class_name:$("topperClass")?.value||null}:{};
const topperContextKey=()=>$("academicTerm").value+"|"+$("topperGrade").value+"|"+($("topperClass")?.value||"");
function setupTopperScope(data){
 const label=$("topperClassLabel"),select=$("topperClass");
 if(!label||!select)return;
 label.hidden=data?.capabilities?.can_view_assessment_approval!==true||!canViewGradeToppers();
 const previous=select.value,grade=String($("topperGrade").value);
 select.replaceChildren(option("جميع شعب الصف",""),...sortAcademicClassNames(data?.scope?.classes||[]).filter(c=>gradeNumberForClassName(c)===grade).map(c=>option(c,c)));
 if([...select.options].some(o=>o.value===previous))select.value=previous;
}
const topperRowsById=new Map(),selectedTopperIds=new Set();
let topperSelectionMode="manual",currentCertificateStudentId=null,currentCertificateMode="topper",currentSubjectMeritContext=null,subjectMeritRows=new Map(),subjectMeritSequence=0,jsPdfPromise=null;
function clearGradeToppers(){
 topperContextEpoch++;
 currentGradeToppers=null;gradeToppersOffset=0;topperRowsById.clear();selectedTopperIds.clear();topperSelectionMode="manual";currentCertificateStudentId=null;
 $("gradeToppersResults").hidden=true;$("gradeToppersProgress").hidden=true;$("gradeToppersProgress").replaceChildren();$("gradeToppersMetrics").replaceChildren();$("gradeToppersTable").replaceChildren();$("loadMoreGradeToppers").hidden=true;$("topperCertificate").hidden=true;
 $("gradeToppersStatus").textContent="اختر الصف ثم اعرض القائمة. لن يظهر ترتيب رسمي قبل اكتمال واعتماد جميع المواد المطلوبة.";renderTopperSelectionState();
}
function renderGradeToppersProgress(data){
 const host=$("gradeToppersProgress");host.replaceChildren();host.hidden=false;
 const expected=Number(data.expected_subject_count)||0,approved=Number(data.approved_subject_count)||0;
 const missing=Array.isArray(data.missing_pairs)?data.missing_pairs:[];
 const missingCount=Math.max(Number(data.missing_subject_count)||0,missing.length);
 host.append(el("strong","", "التغطية الحالية: "+count(approved)+" من "+count(expected)+" زوج مادة / شعبة معتمد."));
 host.append(el("p","", "لا تُعلن أوائل هذا الصف قبل اعتماد جميع المواد المطلوبة لجميع شعبه. لا تُحتسب النتائج الناقصة أو الحالات غير المحتسبة."));
 if(missing.length){
  const list=document.createElement("ul");
  for(const item of missing.slice(0,20)){
   list.append(el("li","",String(item.class_name||"شعبة غير محددة")+" — "+String(item.subject_name||"مادة غير محددة")));
  }
  host.append(list);
  if(missingCount>20)host.append(el("small","", "وتوجد "+count(missingCount-Math.min(20,missing.length))+" مواد / شعب إضافية بانتظار الاعتماد."));
 }
}
function renderGradeToppersRows(rows,append=false){
 const host=$("gradeToppersTable");let table=host.querySelector("table.ap-topper-table"),body=table?.querySelector("tbody");
 if(!append||!table){
  host.replaceChildren();const wrap=el("div","ap-topper-table-wrap");table=document.createElement("table");table.className="ap-topper-table";
  const head=document.createElement("thead"),tr=document.createElement("tr"),th=document.createElement("th"),all=document.createElement("input");
  all.type="checkbox";all.id="chkHeaderAll";all.className="ap-topper-select-all";all.setAttribute("aria-label","تحديد جميع الأسماء الظاهرة");th.append(all);tr.append(th);
  for(const title of ["المركز","اسم الطالب","الصف / الشعبة","مجموع الدرجات","الدرجة العظمى","النسبة"])tr.append(el("th","",title));
  head.append(tr);table.append(head);body=document.createElement("tbody");table.append(body);wrap.append(table);host.append(wrap);
 }
 for(const student of rows||[]){
  const id=String(student.student_id||"");if(!id)continue;const old=topperRowsById.get(id);
  if(old&&Number(old.originalRank)!==Number(student.rank))throw new Error("تغير المركز الرسمي لطالب أثناء تحميل صفحات الترتيب. أعد تحميل القائمة قبل الطباعة.");
  const saved=old||{...student,originalRank:Number(student.rank)};if(!old)topperRowsById.set(id,saved);
  const tr=document.createElement("tr");tr.dataset.studentId=id;tr.dataset.originalRank=String(saved.originalRank);
  const td=document.createElement("td"),check=document.createElement("input");check.type="checkbox";check.className="ap-topper-select";check.dataset.studentId=id;check.checked=selectedTopperIds.has(id);td.append(check);tr.append(td);
  tr.append(el("td","ap-topper-position",count(saved.originalRank)));
  const name=el("button","ap-topper-student-button",String(saved.student_name||""));name.type="button";name.addEventListener("click",()=>void loadTopperCertificate(Number(id)));const nameTd=document.createElement("td");nameTd.append(name);tr.append(nameTd);
  const cls=document.createElement("td"),code=document.createElement("bdi");code.dir="ltr";code.textContent=String(saved.class_name||"—");cls.append(code);tr.append(cls);
  tr.append(el("td","ap-topper-total",saved.total_score==null?"—":count(Number(saved.total_score))),el("td","",saved.max_total_score==null?"—":count(Number(saved.max_total_score))),el("td","ap-topper-percentage",saved.percentage==null?"—":Number(saved.percentage).toFixed(2)+"%"));body.append(tr);
 }
 if(!topperRowsById.size){const tr=document.createElement("tr"),td=el("td","","لا توجد أسماء مؤهلة في ترتيب الصف المعتمد.");td.colSpan=7;tr.append(td);body.append(tr);}
 renderTopperSelectionState();
}
function renderTopperSelectionState(){
 const n=$("rankSelectedCount");if(n)n.textContent="المحدد للطباعة: "+count(selectedTopperIds.size);
 const enabled=currentGradeToppers?.status==="ready"&&canViewGradeToppers()&&topperRowsById.size>0&&!gradeToppersBusy;
 ["selTop20Btn","selAllBtn","selManualBtn","selClearBtn"].forEach(id=>{const x=$(id);if(x)x.disabled=!enabled;});
 const exp=$("exportTopperCertificatesPDF");if(exp){exp.hidden=!canPrintGradeToppers();exp.disabled=!enabled||!canPrintGradeToppers()||selectedTopperIds.size===0;}
 const head=$("chkHeaderAll");if(head){const ids=[...topperRowsById.keys()],all=ids.length>0&&ids.every(id=>selectedTopperIds.has(id));head.checked=all;head.indeterminate=!all&&ids.some(id=>selectedTopperIds.has(id));}
 const status=$("gradeToppersSelectionStatus");if(status)status.textContent=topperSelectionMode==="manual"?"وضع التحديد اليدوي: اختر مربعات الأسماء المطلوبة. تبقى المراكز كما وردت من الترتيب الرسمي.":topperSelectionMode==="top20"?"تم تحديد أول عشرين مركزاً مع حفظ المراكز الأصلية.":topperSelectionMode==="all"?"تم تحديد جميع الطلاب من القائمة الرسمية.":"";
}
async function selectTopTwenty(){
 if(gradeToppersBusy||currentGradeToppers?.status!=="ready"||!canViewGradeToppers())return;
 const epoch=topperContextEpoch,key=topperContextKey(),periodId=$("academicTerm").value,grade=Number($("topperGrade").value);
 gradeToppersBusy=true;renderTopperSelectionState();
 try{
  let pages=0;
  while(gradeToppersOffset<Number(currentGradeToppers.ranked_student_count||0)&&[...topperRowsById.values()].every(row=>row.originalRank<=20)){
   const {toppers:data}=await academicRequest("grade_toppers",{period_id:periodId,grade,offset:gradeToppersOffset,limit:100,...topperScope()});
   if(epoch!==topperContextEpoch||key!==topperContextKey())return;
   if((currentGradeToppers?.revision&&data?.revision!==currentGradeToppers.revision)||data?.status!=="ready"||!Array.isArray(data.rankings)||!data.rankings.length)throw new Error("تعذر التحقق من جميع المتعادلين في المراكز العشرين.");
   if(++pages>100||data.rankings.every(row=>topperRowsById.has(String(row.student_id))))throw new Error("تغيرت قائمة الأوائل؛ أعد تحميلها.");
   renderGradeToppersRows(data.rankings,true);gradeToppersOffset+=data.rankings.length;
  }
  if(epoch!==topperContextEpoch||key!==topperContextKey())return;
  selectedTopperIds.clear();
  [...topperRowsById.values()].filter(row=>row.originalRank<=20).forEach(row=>selectedTopperIds.add(String(row.student_id)));
  topperSelectionMode="top20";document.querySelectorAll("#gradeToppersTable .ap-topper-select").forEach(x=>x.checked=selectedTopperIds.has(String(x.dataset.studentId)));
  $("loadMoreGradeToppers").hidden=gradeToppersOffset>=Number(currentGradeToppers.ranked_student_count||0);
 }catch(error){if(epoch===topperContextEpoch&&key===topperContextKey())$("gradeToppersStatus").textContent=error.message;}
 finally{gradeToppersBusy=false;renderTopperSelectionState();}
}
function setManualTopperSelection(){topperSelectionMode="manual";renderTopperSelectionState();}
function clearTopperSelection(){selectedTopperIds.clear();topperSelectionMode="manual";document.querySelectorAll("#gradeToppersTable .ap-topper-select").forEach(x=>x.checked=false);renderTopperSelectionState();}
function gradeTopperPeriodLabel(){
 const id=$("academicTerm").value,period=(liveBootstrap?.archive?.academic_periods||[]).find(item=>item.id===id);
 const year=(liveBootstrap?.archive?.academic_years||[]).find(item=>item.id===period?.academic_year_id);
 return (year?.label||"عام غير محدد")+" — "+(period?.term_code==="first"?"الفصل الدراسي الأول":"الفصل الدراسي الثاني");
}
async function selectAllGradeToppers(){
 if(gradeToppersBusy||!canViewGradeToppers()||currentGradeToppers?.status!=="ready")return;
 gradeToppersBusy=true;renderTopperSelectionState();
 try{
  const epoch=topperContextEpoch,key=topperContextKey();
  const periodId=$("academicTerm").value,grade=Number($("topperGrade").value),total=Number(currentGradeToppers.ranked_student_count)||0;let pages=0;
  while(topperRowsById.size<total){
   const response=await academicRequest("grade_toppers",{period_id:periodId,grade,offset:gradeToppersOffset,limit:100,...topperScope()}),data=response.toppers||{};
   if(epoch!==topperContextEpoch||key!==topperContextKey())return;
   if(data.status!=="ready"||(currentGradeToppers?.revision&&data.revision!==currentGradeToppers.revision))throw new Error("تغيرت حالة اكتمال المواد أو الشعب. لم يتم تحديد الكل.");
   const rows=Array.isArray(data.rankings)?data.rankings:[];if(!rows.length)throw new Error("لم يُرجع المصدر الرسمي بقية الطلاب.");
   currentGradeToppers={...currentGradeToppers,...data,status:"ready"};renderGradeToppersRows(rows,true);gradeToppersOffset+=rows.length;
   if(++pages>1000)throw new Error("تجاوز تحميل الترتيب عدد الصفحات المتوقع.");
  }
  selectedTopperIds.clear();[...topperRowsById.keys()].forEach(id=>selectedTopperIds.add(id));topperSelectionMode="all";
  document.querySelectorAll("#gradeToppersTable .ap-topper-select").forEach(x=>x.checked=true);
 }catch(error){$("gradeToppersStatus").textContent=error?.message||"تعذر تحديد جميع الأوائل.";}
 finally{gradeToppersBusy=false;renderTopperSelectionState();}
}
async function loadGradeToppers(append=false){
 if(gradeToppersBusy)return;
 if(!canViewGradeToppers()){$("gradeToppersStatus").textContent="هذه القائمة متاحة لمدير النظام العام أو من مُنح صلاحية الاطلاع المدرسي الشامل school_read.";return;}
 const periodId=$("academicTerm").value,grade=Number($("topperGrade").value);
 if(!periodId){$("gradeToppersStatus").textContent="اختر العام والفصل الدراسي أولاً.";return;}
 if(![9,10,11,12].includes(grade)){$("gradeToppersStatus").textContent="الصف المحدد غير صالح.";return;}
 const offset=append?gradeToppersOffset:0;gradeToppersBusy=true;$("loadGradeToppers").disabled=true;$("loadMoreGradeToppers").disabled=true;
 if(!append){topperContextEpoch++;topperRowsById.clear();selectedTopperIds.clear();topperSelectionMode="manual";currentCertificateStudentId=null;$("topperCertificate").hidden=true;$("gradeToppersResults").hidden=true;$("gradeToppersProgress").hidden=true;$("gradeToppersTable").replaceChildren();$("gradeToppersMetrics").replaceChildren();}
 const epoch=topperContextEpoch,key=topperContextKey(),current=()=>epoch===topperContextEpoch&&key===topperContextKey();
 $("gradeToppersStatus").textContent="جارٍ فحص اكتمال جميع المواد والشعب المعتمدة وبناء الترتيب الرسمي…";
 try{
  const response=await academicRequest("grade_toppers",{period_id:periodId,grade,offset,limit:100,...topperScope()}),data=response.toppers||{};if(!current())return;if(append&&currentGradeToppers?.revision&&currentGradeToppers.revision!==data.revision)throw new Error("تغير اعتماد النتائج؛ أعد تحميل قائمة الأوائل.");currentGradeToppers=data;
  if(data.status!=="ready"){
   $("gradeToppersResults").hidden=true;$("gradeToppersProgress").hidden=true;topperRowsById.clear();selectedTopperIds.clear();
   if(data.status==="partial"){renderGradeToppersProgress(data);$("gradeToppersStatus").textContent="لم يكتمل اعتماد جميع مواد الصف "+gradeLabel(grade)+". الترتيب والشهادات الرسمية غير متاحة حتى اكتمال كشوف جميع الشعب.";}
   else if(data.status==="timetable_missing")$("gradeToppersStatus").textContent="لا توجد نسخة جدول معتمدة يمكن استخدامها لتحديد المواد المطلوبة لهذا الصف والفترة.";
   else if(data.status==="no_classes")$("gradeToppersStatus").textContent="لا توجد شعب مسجلة للصف "+gradeLabel(grade)+" في دليل المدرسة.";
   else if(data.status==="period_not_found")$("gradeToppersStatus").textContent="الفترة المحددة غير موجودة في الأرشيف.";
   else $("gradeToppersStatus").textContent=grade===12?"كشوف الصف الثاني عشر لم ترد أو لم تُعتمد بعد.":"لم تكتمل نتائج الصف "+gradeLabel(grade)+" بعد.";
   renderTopperSelectionState();return;
  }
  $("gradeToppersProgress").hidden=true;
  if(!append){$("gradeToppersMetrics").replaceChildren();appendMetric($("gradeToppersMetrics"),"الطلاب المؤهلون للترتيب",Number(data.ranked_student_count)||0);appendMetric($("gradeToppersMetrics"),"طلاب ببيانات غير مكتملة",Number(data.excluded_student_count)||0);appendMetric($("gradeToppersMetrics"),"المواد / الشعب المطلوبة",Number(data.expected_subject_count)||0);appendMetric($("gradeToppersMetrics"),"المواد / الشعب المعتمدة",Number(data.approved_subject_count)||0);}
  const rows=Array.isArray(data.rankings)?data.rankings:[];renderGradeToppersRows(rows,append);$("gradeToppersResults").hidden=false;gradeToppersOffset=offset+rows.length;
  $("loadMoreGradeToppers").hidden=gradeToppersOffset>=Number(data.ranked_student_count||0);
  $("gradeToppersStatus").textContent="ترتيب أوائل الصف "+gradeLabel(grade)+" حسب مجموع الدرجات النهائية للمواد المعتمدة؛ المراكز محفوظة كما وردت من المصدر الرسمي.";
 }catch(error){if(!current())return;if(!append){$("gradeToppersResults").hidden=true;topperRowsById.clear();selectedTopperIds.clear();}$("gradeToppersStatus").textContent=error?.message||"تعذر تحميل قائمة الأوائل.";}
 finally{gradeToppersBusy=false;$("loadGradeToppers").disabled=false;$("loadMoreGradeToppers").disabled=false;renderTopperSelectionState();}
}
function fitTextFont(ctx, text, baseSize, minSize, maxWidth, fontBuilder) {
  let size = baseSize;
  ctx.font = fontBuilder(size);
  while (size > minSize && ctx.measureText(text).width > maxWidth) { size -= 2; ctx.font = fontBuilder(size); }
  return size;
}
function drawCertificateToCanvas(stu, rankLabel, dateText, awardPrefix='وذلك لحصوله على') {
  const W=1654,H=2339,canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext('2d');ctx.textBaseline='middle';
  const bg=ctx.createLinearGradient(0,0,W,H);bg.addColorStop(0,'#FFFDF7');bg.addColorStop(.58,'#FBF5E8');bg.addColorStop(1,'#F2E8D4');ctx.fillStyle=bg;ctx.fillRect(0,0,W,H);
  const sx=x=>(x/794)*W,sy=y=>(y/1122)*H;
  ctx.save();ctx.strokeStyle='#B98A37';ctx.lineWidth=4.2;ctx.strokeRect(sx(24),sy(24),sx(746),sy(1074));ctx.strokeStyle='#174B43';ctx.lineWidth=2;ctx.strokeRect(sx(34),sy(34),sx(726),sy(1054));ctx.restore();
  ctx.save();ctx.translate(sx(695),sy(545));ctx.rotate(-8*Math.PI/180);ctx.fillStyle='rgba(16,43,64,0.055)';ctx.font='700 460px "Amiri", Georgia, serif';ctx.textAlign='center';ctx.direction='rtl';ctx.fillText('عِلم',0,0);ctx.restore();
  const waveLight=ctx.createLinearGradient(0,0,sx(290),sy(278));waveLight.addColorStop(0,'rgba(13,107,86,0.36)');waveLight.addColorStop(1,'rgba(16,43,64,0.22)');ctx.fillStyle=waveLight;
  ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(sx(290),0);ctx.bezierCurveTo(sx(260),sy(72),sx(195),sy(90),sx(142),sy(108));ctx.bezierCurveTo(sx(92),sy(126),sx(112),sy(190),sx(74),sy(232));ctx.bezierCurveTo(sx(42),sy(268),sx(18),sy(274),0,sy(278));ctx.closePath();ctx.fill();
  const waveDark=ctx.createLinearGradient(0,0,sx(222),sy(252));waveDark.addColorStop(0,'#0B6B56');waveDark.addColorStop(.55,'#173D58');waveDark.addColorStop(1,'#071A2A');ctx.fillStyle=waveDark;
  ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(sx(222),0);ctx.bezierCurveTo(sx(185),sy(54),sx(128),sy(72),sx(86),sy(95));ctx.bezierCurveTo(sx(48),sy(116),sx(64),sy(174),sx(36),sy(214));ctx.bezierCurveTo(sx(18),sy(240),sx(6),sy(248),0,sy(252));ctx.closePath();ctx.fill();
  ctx.fillStyle=waveLight;ctx.beginPath();ctx.moveTo(W,H);ctx.lineTo(sx(494),H);ctx.bezierCurveTo(sx(534),sy(1054),sx(598),sy(1036),sx(654),sy(1012));ctx.bezierCurveTo(sx(702),sy(992),sx(676),sy(924),sx(714),sy(884));ctx.bezierCurveTo(sx(744),sy(852),sx(770),sy(848),W,sy(844));ctx.closePath();ctx.fill();
  const waveDark2=ctx.createLinearGradient(sx(566),sy(868),W,H);waveDark2.addColorStop(0,'#0B6B56');waveDark2.addColorStop(.55,'#173D58');waveDark2.addColorStop(1,'#071A2A');ctx.fillStyle=waveDark2;
  ctx.beginPath();ctx.moveTo(W,H);ctx.lineTo(sx(566),H);ctx.bezierCurveTo(sx(606),sy(1068),sx(662),sy(1050),sx(704),sy(1026));ctx.bezierCurveTo(sx(742),sy(1004),sx(726),sy(944),sx(754),sy(904));ctx.bezierCurveTo(sx(772),sy(878),sx(784),sy(872),W,sy(868));ctx.closePath();ctx.fill();
  ctx.strokeStyle='rgba(184,137,53,0.9)';ctx.lineWidth=4.2;
  [[556,36,760,262],[592,54,742,232],[628,72,724,202],[664,90,706,172]].forEach(([x1,y1,x2,y2])=>{ctx.beginPath();ctx.moveTo(sx(x1),sy(y1));ctx.lineTo(sx(x2),sy(y1));ctx.lineTo(sx(x2),sy(y2));ctx.stroke();});
  [[238,1086,34,860],[202,1068,52,890],[166,1050,70,920],[130,1032,88,950]].forEach(([x1,y1,x2,y2])=>{ctx.beginPath();ctx.moveTo(sx(x1),sy(y1));ctx.lineTo(sx(x2),sy(y1));ctx.lineTo(sx(x2),sy(y2));ctx.stroke();});
  ctx.direction='rtl';ctx.textAlign='center';ctx.fillStyle='#123D38';ctx.font='700 88px "Amiri", Georgia, serif';ctx.fillText('بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ',W/2,sy(118));
  ctx.fillStyle='#A7792E';ctx.font='700 80px "Amiri", Georgia, serif';ctx.fillText('وَقُل رَّبِّ زِدْنِي عِلْمًا',W/2,sy(196));
  ctx.strokeStyle='rgba(177,136,57,0.55)';ctx.lineWidth=2.4;ctx.beginPath();ctx.moveTo(W*.22,sy(262));ctx.lineTo(W*.78,sy(262));ctx.stroke();
  ctx.fillStyle='#102B40';ctx.font='800 39px "Tajawal", "IBM Plex Sans Arabic", sans-serif';ctx.fillText('سلطنة عُمان',W/2,sy(298));
  const minTxt=state.certConfig.ministry||'وزارة التعليم';fitTextFont(ctx,minTxt,39,26,W*.62,sz=>`800 ${sz}px "Tajawal", "IBM Plex Sans Arabic", sans-serif`);ctx.fillText(minTxt,W/2,sy(335));
  ctx.fillStyle='#145746';const schTxt=state.certConfig.school||'مدرسة أبو دجانة الأنصاري للبنين (9–12)';fitTextFont(ctx,schTxt,40,26,W*.68,sz=>`700 ${sz}px "Tajawal", "IBM Plex Sans Arabic", sans-serif`);ctx.fillText(schTxt,W/2,sy(374));
  ctx.fillStyle='#102B40';ctx.font='800 78px "Tajawal", "Amiri", sans-serif';ctx.fillText('شهادة تقدير وتفوق',W/2,sy(462));
  ctx.fillStyle='#174B40';ctx.font='700 39px "IBM Plex Sans Arabic", "Tajawal", sans-serif';ctx.fillText('يسر إدارة المدرسة أن تمنح هذه الشهادة للطالب',W/2,sy(548));
  ctx.save();ctx.fillStyle='rgba(255,253,246,.98)';ctx.fillRect(sx(78),sy(572),sx(638),sy(92));ctx.strokeStyle='#B98A37';ctx.lineWidth=4;ctx.strokeRect(sx(78),sy(572),sx(638),sy(92));ctx.strokeStyle='rgba(14,76,61,.58)';ctx.lineWidth=2;ctx.strokeRect(sx(84),sy(578),sx(626),sy(80));ctx.restore();
  ctx.fillStyle='#102B40';fitTextFont(ctx,stu.name,76,42,W*.72,sz=>`800 ${sz}px "Tajawal", "IBM Plex Sans Arabic", sans-serif`);ctx.fillText(stu.name,W/2,sy(618));
  const cleanClass=stu.classLabel.startsWith('الصف')?`المقيد بال${stu.classLabel.slice(2)}`:`المقيد بالصف ${stu.classLabel}`;
  ctx.fillStyle='#234A4B';ctx.font='700 39px "Tajawal", "IBM Plex Sans Arabic", sans-serif';ctx.fillText(cleanClass,W/2,sy(684));
  const prefixTxt=String(awardPrefix||'وذلك لحصوله على');
  const prefixFontSz=fitTextFont(ctx,prefixTxt,39,25,W*.58,sz=>`700 ${sz}px "Tajawal", "IBM Plex Sans Arabic", sans-serif`);
  ctx.font=`700 ${prefixFontSz}px "Tajawal", "IBM Plex Sans Arabic", sans-serif`;const preW=ctx.measureText(prefixTxt).width;
  const pillFontSz=fitTextFont(ctx,rankLabel,40,26,W*.34,sz=>`800 ${sz}px "Tajawal", "IBM Plex Sans Arabic", sans-serif`),badgeTextW=ctx.measureText(rankLabel).width;
  const pillW=Math.min(badgeTextW+78,W*.36),pillH=68,gap=18,totalRowW=preW+gap+pillW,rowRight=W/2+totalRowW/2,rowY=sy(742);
  ctx.fillStyle='#174B40';ctx.font=`700 ${prefixFontSz}px "Tajawal", "IBM Plex Sans Arabic", sans-serif`;ctx.textAlign='right';ctx.fillText(prefixTxt,rowRight,rowY);
  const pillX=rowRight-preW-gap-pillW,pillY=rowY-pillH/2,r=pillH/2,pillGrad=ctx.createLinearGradient(pillX,pillY,pillX+pillW,pillY+pillH);
  pillGrad.addColorStop(0,'#102B40');pillGrad.addColorStop(1,'#0D6B57');ctx.fillStyle=pillGrad;ctx.strokeStyle='#C49A4A';ctx.lineWidth=3.2;ctx.beginPath();
  ctx.moveTo(pillX+r,pillY);ctx.lineTo(pillX+pillW-r,pillY);ctx.arc(pillX+pillW-r,pillY+r,r,-Math.PI/2,Math.PI/2);ctx.lineTo(pillX+r,pillY+pillH);ctx.arc(pillX+r,pillY+r,r,Math.PI/2,-Math.PI/2);ctx.closePath();ctx.fill();ctx.stroke();
  ctx.fillStyle='#F7E8BF';ctx.textAlign='center';ctx.font=`800 ${pillFontSz}px "Tajawal", "IBM Plex Sans Arabic", sans-serif`;ctx.fillText(rankLabel,pillX+pillW/2,rowY+2);
  ctx.fillStyle='#53422A';ctx.font='600 36px "IBM Plex Sans Arabic", "Tajawal", sans-serif';
  ctx.fillText('تقديراً لجهوده المتميزة واجتهاده الدؤوب في طلب العلم والتفوق الدراسي،',W/2,sy(822));ctx.fillText('متمنين له دوام التوفيق والنجاح في مسيرته العلمية لخدمة دينه ووطنه.',W/2,sy(862));
  if(dateText){ctx.fillStyle='#234A4B';ctx.font='700 33px "Tajawal", "IBM Plex Sans Arabic", sans-serif';ctx.fillText(dateText,W/2,sy(916));}
  const sigX=sx(195);ctx.fillStyle='#102B40';ctx.font='800 35px "Tajawal", "IBM Plex Sans Arabic", sans-serif';ctx.fillText('مدير المدرسة :',sigX,sy(948));
  ctx.fillStyle='#102B40';const prinTxt=state.certConfig.principal||'';fitTextFont(ctx,prinTxt,36,22,sx(280),sz=>`800 ${sz}px "Tajawal", "IBM Plex Sans Arabic", sans-serif`);ctx.fillText(prinTxt,sigX,sy(982));
  ctx.save();ctx.setLineDash([12,9]);ctx.strokeStyle='rgba(16,43,64,.42)';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(sigX-135,sy(1038));ctx.lineTo(sigX+135,sy(1038));ctx.stroke();ctx.restore();
  const mx=W/2,my=sy(1018),ribGrad=ctx.createLinearGradient(mx-80,my+40,mx+80,my+165);ribGrad.addColorStop(0,'#E7C97E');ribGrad.addColorStop(.5,'#C89E4A');ribGrad.addColorStop(1,'#F5E5B8');ctx.fillStyle=ribGrad;
  ctx.beginPath();ctx.moveTo(mx-42,my+52);ctx.lineTo(mx-4,my+66);ctx.lineTo(mx-58,my+158);ctx.lineTo(mx-72,my+132);ctx.lineTo(mx-102,my+142);ctx.closePath();ctx.fill();
  ctx.beginPath();ctx.moveTo(mx+42,my+52);ctx.lineTo(mx+4,my+66);ctx.lineTo(mx+58,my+158);ctx.lineTo(mx+72,my+132);ctx.lineTo(mx+102,my+142);ctx.closePath();ctx.fill();
  // Omani flag-coloured silk ribbons behind the khanjar medal.
  ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
  ctx.lineWidth=10;ctx.strokeStyle='#B63836';ctx.beginPath();ctx.moveTo(mx-82,my+63);ctx.bezierCurveTo(mx-43,my+39,mx-19,my+51,mx+4,my+65);ctx.bezierCurveTo(mx+30,my+81,mx+57,my+73,mx+83,my+53);ctx.stroke();
  ctx.lineWidth=9;ctx.strokeStyle='#FFFDF5';ctx.beginPath();ctx.moveTo(mx-82,my+75);ctx.bezierCurveTo(mx-43,my+51,mx-17,my+63,mx+6,my+77);ctx.bezierCurveTo(mx+31,my+92,mx+57,my+85,mx+83,my+65);ctx.stroke();
  ctx.lineWidth=10;ctx.strokeStyle='#0B785B';ctx.beginPath();ctx.moveTo(mx-80,my+87);ctx.bezierCurveTo(mx-42,my+66,mx-16,my+76,mx+8,my+89);ctx.bezierCurveTo(mx+32,my+103,mx+58,my+96,mx+81,my+77);ctx.stroke();
  ctx.restore();
  const rimG=ctx.createLinearGradient(mx-90,my-90,mx+90,my+90);rimG.addColorStop(0,'#FFF0BF');rimG.addColorStop(.3,'#BE923E');rimG.addColorStop(.6,'#F2D78E');rimG.addColorStop(1,'#9A7025');ctx.fillStyle=rimG;ctx.strokeStyle='#9A7025';ctx.lineWidth=3;ctx.beginPath();ctx.arc(mx,my,92,0,Math.PI*2);ctx.fill();ctx.stroke();
  const faceG=ctx.createRadialGradient(mx,my,6,mx,my,78);faceG.addColorStop(0,'#173D58');faceG.addColorStop(.58,'#0B6B56');faceG.addColorStop(1,'#071A2A');ctx.fillStyle=faceG;ctx.strokeStyle='#F6E4B0';ctx.lineWidth=2.6;ctx.beginPath();ctx.arc(mx,my,78,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.strokeStyle='#D6B46D';ctx.lineWidth=2;ctx.beginPath();ctx.arc(mx,my,64,0,Math.PI*2);ctx.stroke();
  // Stylised Omani khanjar: curved hilt, collar and tapered blade.
  ctx.save();ctx.lineJoin='round';ctx.lineCap='round';
  const daggerGold=ctx.createLinearGradient(mx-24,my-38,mx+22,my+48);
  daggerGold.addColorStop(0,'#FFF1BD');daggerGold.addColorStop(.38,'#D9B45E');daggerGold.addColorStop(.72,'#9A6B20');daggerGold.addColorStop(1,'#F5D98D');
  ctx.fillStyle=daggerGold;ctx.strokeStyle='#704A17';ctx.lineWidth=2.4;
  ctx.beginPath();ctx.moveTo(mx-23,my-31);ctx.quadraticCurveTo(mx,my-48,mx+23,my-31);
  ctx.lineTo(mx+17,my-20);ctx.quadraticCurveTo(mx,my-10,mx-17,my-20);ctx.closePath();ctx.fill();ctx.stroke();
  ctx.beginPath();ctx.moveTo(mx-13,my-21);ctx.lineTo(mx-11,my-8);ctx.quadraticCurveTo(mx,my+1,mx+11,my-8);ctx.lineTo(mx+13,my-21);ctx.closePath();ctx.fill();ctx.stroke();
  ctx.beginPath();ctx.moveTo(mx-10,my-7);ctx.lineTo(mx-11,my+8);ctx.quadraticCurveTo(mx-18,my+24,mx-3,my+47);
  ctx.quadraticCurveTo(mx+7,my+58,mx+15,my+38);ctx.lineTo(mx+8,my+8);ctx.lineTo(mx+10,my-7);ctx.closePath();ctx.fill();ctx.stroke();
  ctx.strokeStyle='rgba(255,244,207,.88)';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(mx-3,my-31);ctx.quadraticCurveTo(mx,my-35,mx+12,my-30);ctx.stroke();
  ctx.fillStyle='#0D6B57';ctx.strokeStyle='#F5D994';ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(mx,my-38,4,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.restore();
  ctx.fillStyle='#F5DE9A';fitTextFont(ctx,'المجيدون',17,12,116,sz=>'800 '+sz+'px "Tajawal", sans-serif');ctx.fillText('المجيدون',mx,my+57);
  ctx.fillStyle='#FFF5D8';fitTextFont(ctx,rankLabel,12,8,116,sz=>'700 '+sz+'px "Tajawal", sans-serif');ctx.fillText(rankLabel,mx,my+71);
  return canvas;
}
function formatIsoDateAr(v){if(!v)return "";const p=String(v).split("-").map(Number);return new Date(p[0],p[1]-1,p[2]).toLocaleDateString("ar-OM",{day:"numeric",month:"long",year:"numeric"});}
function rankWord(rank){return ({1:"المركز الأول",2:"المركز الثاني",3:"المركز الثالث",4:"المركز الرابع",5:"المركز الخامس",6:"المركز السادس",7:"المركز السابع",8:"المركز الثامن",9:"المركز التاسع",10:"المركز العاشر"})[Number(rank)]||("المركز "+count(Number(rank)||0));}
function certificateClassLabel(value,grade){
 const raw=String(value??"").trim();
 const parts=raw.split(/[\/／]/).map(part=>part.trim()).filter(Boolean);
 const gradeNumber=Number(grade),gradeText=String(gradeNumber);
 if(parts.length===2&&Number.isFinite(gradeNumber)){
  const gradeIndex=parts.findIndex(part=>Number(part)===gradeNumber);
  if(gradeIndex>=0)return gradeText+"\\"+parts[1-gradeIndex];
 }
 return raw.replace(/[\/／]/g,"\\");
}
function renderCertificate(detail,row){
 currentCertificateMode="topper";
 const awardIntro=$("certAwardIntro");if(awardIntro)awardIntro.textContent="وذلك لحصوله على";
 $("printTopperCertificate").hidden=!canPrintGradeToppers();$("exportCurrentCertificatePDF").hidden=!canPrintGradeToppers();
 const grade=Number($("topperGrade").value),rank=rankWord(row.originalRank)+($("topperClass")?.value?" على مستوى الشعبة":""),certificateClass=certificateClassLabel(detail.class_name,grade);
 $("cName").textContent=String(detail.student_name);
 const line=$("cGrade");line.replaceChildren(document.createTextNode("المقيد بالصف "+gradeLabel(grade)+" — الشعبة "));
 const classCode=document.createElement("bdi");classCode.dir="ltr";classCode.textContent=certificateClass;line.append(classCode);
 $("cRank").textContent=rank;$("cMedRank").textContent=rank;$("certMinistryTxt").textContent=state.certConfig.ministry;$("certSchoolTxt").textContent=state.certConfig.school;$("certPrincipalTxt").textContent=state.certConfig.principal;
 $("certificatePeriodLabel").textContent=gradeTopperPeriodLabel();const date=state.printDateISO?"تحريراً في "+formatIsoDateAr(state.printDateISO):"";$("cDate").textContent=date;$("cDate").hidden=!date;
 $("certificateRank").textContent=count(detail.rank);$("certificateStudentName").textContent=String(detail.student_name);
 $("certificateClassName").replaceChildren(document.createTextNode("الصف "+gradeLabel(grade)+" — "));const bdi=document.createElement("bdi");bdi.dir="ltr";bdi.textContent=certificateClass;$("certificateClassName").append(bdi);
 $("certificateTotalScore").textContent=detail.total_score==null?"—":count(detail.total_score);$("certificateMaxScore").textContent=detail.max_total_score==null?"—":count(detail.max_total_score);$("certificatePercentage").textContent=detail.percentage==null?"—":Number(detail.percentage).toFixed(2)+"%";
 const tbody=$("certificateSubjects");tbody.replaceChildren();for(const [i,s] of (detail.subjects||[]).entries()){const tr=document.createElement("tr");tr.append(el("td","",count(i+1)),el("td","",s.subject_name||"—"),el("td","",s.score==null?"—":count(s.score)),el("td","",s.max_score==null?"—":count(s.max_score)),el("td","",s.grade_label||"—"));tbody.append(tr);}
 $("certificateFootnote").textContent="احتُسب المجموع من الدرجات النهائية للمواد والشعب المعتمدة فقط. لا تدخل النتائج الناقصة في الترتيب.";
}
async function getVerifiedTopperDetail(id){
 if(!canViewGradeToppers()||currentGradeToppers?.status!=="ready")throw new Error("قائمة الأوائل غير مكتملة أو خارج الصلاحية.");
 const epoch=topperContextEpoch,key=topperContextKey();
 const row=topperRowsById.get(String(id));if(!row)throw new Error("الطالب غير موجود في قائمة الأوائل.");
 const response=await academicRequest("grade_toppers",{period_id:$("academicTerm").value,grade:Number($("topperGrade").value),student_id:Number(id),offset:0,limit:1,...topperScope()}),data=response.toppers||{},d=data.student_detail;
 if(epoch!==topperContextEpoch||key!==topperContextKey())throw new Error("تغير نطاق الأوائل؛ أعد تحميل القائمة.");
 if(currentGradeToppers?.revision&&data.revision!==currentGradeToppers.revision)throw new Error("تغير اعتماد النتائج؛ أعد تحميل قائمة الأوائل.");
 return validateTopperDetail(data.status,d,row,id);
}
function validateTopperDetail(status,d,row,id){
 if(status!=="ready"||!d||d.is_complete!==true||d.rank==null||d.total_score==null||d.max_total_score==null||Number(d.rank)!==Number(row.originalRank)||Number(d.total_score)!==Number(row.total_score)||Number(d.max_total_score)!==Number(row.max_total_score)||String(d.class_name)!==String(row.class_name)||Number(d.student_id)!==Number(id)||!String(d.student_name||"").trim()||!String(d.class_name||"").trim())throw new Error("لا يمكن إصدار الشهادة قبل اكتمال جميع مواد وشعب الصف واعتمادها، أو عند اختلاف المركز الرسمي.");
 return d;
}
async function loadTopperCertificate(id){
 if(!canViewGradeToppers()||currentGradeToppers?.status!=="ready"||!Number.isSafeInteger(id)||id<=0)return;
 $("gradeToppersStatus").textContent="جارٍ تحميل كشف الطالب من الإجراء الرسمي…";
 try{const detail=await getVerifiedTopperDetail(id),row=topperRowsById.get(String(id));currentCertificateStudentId=String(id);renderCertificate(detail,row);$("topperCertificate").hidden=false;$("topperCertificate").scrollIntoView({behavior:"smooth",block:"start"});}
 catch(error){$("gradeToppersStatus").textContent=error?.message||"تعذر إعداد الشهادة.";}
}
function loadJsPdf(){
 if(globalThis.jspdf?.jsPDF)return Promise.resolve(globalThis.jspdf.jsPDF);
 if(!jsPdfPromise)jsPdfPromise=new Promise((resolve,reject)=>{
  const script=document.createElement("script");script.src=new URL("./vendor/jspdf.umd.min.js",import.meta.url).href;script.async=true;
  script.onload=()=>{const ctor=globalThis.jspdf?.jsPDF;if(ctor)resolve(ctor);else{jsPdfPromise=null;reject(new Error("تعذر تهيئة jsPDF المحلي."));}};
  script.onerror=()=>{jsPdfPromise=null;reject(new Error("تعذر تحميل jsPDF المحلي."));};document.head.append(script);
 });
 return jsPdfPromise;
}
function certificatePdfFileName(ids){
 if(ids.length!==1)return "شهادات_المجيدين_"+ids.length+"_طالب.pdf";
 const row=topperRowsById.get(String(ids[0])),name=String(row?.student_name||"شهادة").trim().replace(/[\\/:*?"<>|]/g,"-").replace(/\s+/g,"_").slice(0,100);
 return "شهادة_تقدير_"+name+".pdf";
}
async function exportTopperCertificatesPDF(onlyId=null){
 if(!canViewGradeToppers()||!canPrintGradeToppers()||currentGradeToppers?.status!=="ready")throw new Error("لا تملك صلاحية طباعة أوائل المدرسة، أو أن النتائج لم تكتمل وتعتمد بعد.");
 const epoch=topperContextEpoch,key=topperContextKey();
 const targets=onlyId!=null?[topperRowsById.get(String(onlyId))].filter(Boolean):[...topperRowsById.values()].filter(row=>selectedTopperIds.has(String(row.student_id))).sort((a,b)=>a.originalRank-b.originalRank);
 if(!targets.length){$("certificateExportStatus").textContent="حدد طالباً واحداً على الأقل.";return;}
 const button=$("exportTopperCertificatesPDF"),label=button?.textContent;if(button)button.disabled=true;
 $("certificateExportStatus").textContent="جارٍ إعداد الشهادات والتحقق من مراكزها الرسمية…";
 try{
  const jsPDF=await loadJsPdf();if(document.fonts?.ready)await document.fonts.ready;
  if(document.fonts?.load)await Promise.allSettled([document.fonts.load('700 88px "Amiri"'),document.fonts.load('800 76px "Tajawal"'),document.fonts.load('600 36px "IBM Plex Sans Arabic"')]);
  const pdf=new jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
  const printDate=state.printDateISO?"تحريراً في "+formatIsoDateAr(state.printDateISO):"",principal=state.certConfig.principal;
  const verified=new Map();
  if(currentGradeToppers?.unified===true){
   for(let start=0;start<targets.length;start+=100){
    if(epoch!==topperContextEpoch||key!==topperContextKey())throw new Error("تغير النطاق أثناء التصدير.");
    const batch=targets.slice(start,start+100),{toppers:data}=await academicRequest("grade_toppers",{period_id:$("academicTerm").value,grade:Number($("topperGrade").value),student_ids:batch.map(r=>Number(r.student_id)),offset:0,limit:1,...topperScope()});
    if(epoch!==topperContextEpoch||key!==topperContextKey())throw new Error("تغير النطاق أثناء التصدير.");
    if(currentGradeToppers?.revision&&data?.revision!==currentGradeToppers.revision)throw new Error("تغير اعتماد النتائج؛ أعد تحميل قائمة الأوائل.");
    const details=new Map((data?.student_details||[]).map(d=>[String(d.student_id),d]));
    for(const row of batch)verified.set(String(row.student_id),validateTopperDetail(data?.status,details.get(String(row.student_id)),row,row.student_id));
   }
  }
  for(let i=0;i<targets.length;i++){
   if(epoch!==topperContextEpoch||key!==topperContextKey())throw new Error("تغير النطاق أثناء التصدير؛ أعد المحاولة.");
   const row=targets[i],detail=verified.get(String(row.student_id))||await getVerifiedTopperDetail(Number(row.student_id));
   $("certificateExportStatus").textContent="شهادة "+count(i+1)+" من "+count(targets.length)+" — تحقق من المركز "+count(row.originalRank);
   const student={name:String(detail.student_name),classLabel:"الصف "+gradeLabel(Number($("topperGrade").value))+" — الشعبة "+certificateClassLabel(detail.class_name,Number($("topperGrade").value))};
   let canvas;try{state.certConfig.principal=principal||" ";canvas=drawCertificateToCanvas(student,rankWord(row.originalRank)+($("topperClass")?.value?" على الشعبة":""),printDate);}finally{state.certConfig.principal=principal;}
   const image=canvas.toDataURL("image/jpeg",0.94);if(i)pdf.addPage("a4","portrait");pdf.addImage(image,"JPEG",0,0,210,297,undefined,"FAST");canvas.width=0;canvas.height=0;
  }
  if(epoch!==topperContextEpoch||key!==topperContextKey())throw new Error("تغير النطاق أثناء التصدير؛ أعد المحاولة.");
  const ids=targets.map(row=>String(row.student_id)),pages=pdf.internal.getNumberOfPages();pdf.save(certificatePdfFileName(ids));
  state.printArchive.unshift({printed_at:new Date().toISOString(),count:targets.length,scope:"الصف "+gradeLabel(Number($("topperGrade").value))+($("topperClass")?.value?" — الشعبة "+$("topperClass").value:"")+" — "+gradeTopperPeriodLabel(),file_name:targets.length===1?"شهادة تقدير فردية.pdf":"شهادات المجيدين "+count(targets.length)+" طالب.pdf"});
  state.printArchive=state.printArchive.slice(0,40);saveState();renderPrintArchive();
  $("certificateExportStatus").dataset.pageCount=String(pages);$("certificateExportStatus").textContent="اكتمل ملف PDF: "+count(pages)+" صفحة A4. المراكز الأصلية محفوظة دون إعادة ترقيم.";
 }catch(error){$("certificateExportStatus").textContent=error?.message||"تعذر إنشاء ملف PDF.";}
 finally{if(button)button.textContent=label||"تنزيل الشهادات المحددة PDF";renderTopperSelectionState();}
}
function exportCurrentTopperCertificate(){if(currentCertificateStudentId!=null)void exportTopperCertificatesPDF(currentCertificateStudentId);}
function renderPrintArchive(){
 const card=$("printArchiveCard"),list=$("printArchiveList");if(!card||!list)return;list.replaceChildren();
 if(!state.printArchive.length){card.hidden=true;return;}card.hidden=false;
 for(const item of state.printArchive){
  const row=document.createElement("div");row.className="ap-print-archive-item";
  const left=document.createElement("span"),strong=document.createElement("strong");strong.textContent=String(item.scope||"دفعة مطبوعة");
  const right=document.createElement("span"),date=item.printed_at?new Date(item.printed_at):null;
  right.textContent=count(item.count||0)+" شهادة · "+(date&&!Number.isNaN(date.valueOf())?date.toLocaleString("ar-OM"):"تاريخ غير متاح");
  left.append(strong);row.append(left,right);list.append(row);
 }
}

function subjectMeritMessage(status){
 if(status==="not_approved")return "لا توجد موافقة رسمية سارية لهذه الشعبة في الفترة المحددة. لا يمكن إصدار شهادة قبل الاعتماد.";
 if(status==="subject_not_ready")return "المادة غير مكتملة أو بها تعارض أو لم يُحدد نمط تقييمها؛ لم تُعرض أسماء الطلاب.";
 if(status==="grading_scale_unavailable")return "لم يُعتمد معيار تقدير رسمي صالح لهذه المادة والشعبة؛ لا يمكن تحديد الطلاب الأعلى تقديراً.";
 return "تعذر التحقق من استحقاق الطلاب.";
}
function clearSubjectMerits(message=""){
 subjectMeritSequence++;subjectMeritRows.clear();currentSubjectMeritContext=null;
 $("subjectMeritChooser").hidden=true;
 $("subjectMeritStudent").replaceChildren(option("اختر الطالب المستحق",""));
 $("previewSubjectCertificate").disabled=true;
 $("exportSubjectCertificatesPDF").disabled=true;
 $("subjectCertificateStatus").textContent=message;
 if(currentCertificateMode==="subject")$("topperCertificate").hidden=true;
}
async function loadSubjectMeritCandidates(){
 if(!canIssueSubjectCertificates())return;
 const periodId=$("subjectCertificatePeriod").value,pair=$("subjectCertificatePair").value;
 const parts=String(pair||"").split("\u001f"),className=parts[0]||"",subjectName=parts[1]||"";
 if(!periodId||!className||!subjectName){clearSubjectMerits("حدد الفترة الدراسية والشعبة والمادة أولاً.");return;}
 const requestId=++subjectMeritSequence,button=$("loadSubjectMeritStudents");
 const contextKey=[periodId,className,subjectName].join("|");
 button.disabled=true;$("subjectCertificateStatus").textContent="جارٍ التحقق من اعتماد النتائج واستخراج الطلاب الحاصلين على أعلى تقدير…";
 $("subjectMeritChooser").hidden=true;subjectMeritRows.clear();currentSubjectMeritContext=null;$("exportSubjectCertificatesPDF").disabled=true;
 try{
  const {merits}=await academicRequest("subject_merit_students",{period_id:periodId,class_name:className,subject_name:subjectName});
  if(requestId!==subjectMeritSequence||contextKey!==[$("subjectCertificatePeriod").value,...String($("subjectCertificatePair").value||"").split("\u001f")].join("|"))return;
  if(merits?.status!=="ready"){
   $("subjectCertificateStatus").textContent=subjectMeritMessage(merits?.status);
   return;
  }
  const rows=Array.isArray(merits.students)?merits.students:[];
  for(const row of rows){
   const id=String(row.student_id||"");
   if(id&&row.student_name)subjectMeritRows.set(id,{...row,class_name:className,subject_name:subjectName,grade_label:row.grade_label||merits.top_grade_label});
  }
  currentSubjectMeritContext={periodId,className,subjectName,approvalId:String(merits.approval_id||""),topGradeLabel:String(merits.top_grade_label||"")};
  const select=$("subjectMeritStudent");
  select.replaceChildren(option("اختر الطالب المستحق",""));
  for(const row of subjectMeritRows.values()){
   const label=String(row.student_name)+" — "+String(row.grade_label||merits.top_grade_label);
   select.append(option(label,String(row.student_id)));
  }
  $("subjectMeritChooser").hidden=false;
  $("previewSubjectCertificate").disabled=true;
  $("exportSubjectCertificatesPDF").disabled=rows.length===0;
  $("subjectCertificateStatus").textContent=rows.length
   ?"عدد الطلاب المؤهلين للحصول على أعلى تقدير في "+subjectName+": "+count(rows.length)+". اختر الطالب لمعاينة شهادته."
   :"اكتمل الاعتماد، لكن لا يوجد طالب حاصل على أعلى تقدير رسمي في هذه المادة ضمن الشعبة المحددة.";
 }catch(error){
  if(requestId===subjectMeritSequence)$("subjectCertificateStatus").textContent=error?.message||"تعذر تحميل الطلاب المستحقين.";
 }finally{
  if(requestId===subjectMeritSequence)button.disabled=false;
 }
}

async function exportSubjectMeritCertificatesPDF(){
 if(!canIssueSubjectCertificates()||!currentSubjectMeritContext)throw new Error("لا تملك صلاحية إصدار شهادات المادة.");
 const context={...currentSubjectMeritContext};
 const isSameContext=()=>{
  const pair=String($("subjectCertificatePair").value||"").split(String.fromCharCode(31));
  return currentSubjectMeritContext?.approvalId===context.approvalId&&
   $("subjectCertificatePeriod").value===context.periodId&&
   pair[0]===context.className&&pair[1]===context.subjectName;
 };
 const displayed=[...subjectMeritRows.keys()].sort((a,b)=>Number(a)-Number(b));
 if(!displayed.length){$("subjectCertificateStatus").textContent="لا توجد أسماء مستحقة لتنزيل شهاداتها.";return;}
 if(displayed.length>200){$("subjectCertificateStatus").textContent="عدد الشهادات يتجاوز الحد الآمن في دفعة واحدة (200). أعد تحديد النطاق أو اطبع الشهادات فرادى.";return;}
 const button=$("exportSubjectCertificatesPDF"),label=button?.textContent;
 if(button)button.disabled=true;
 $("subjectCertificateStatus").textContent="جارٍ إعادة التحقق من اعتماد الشعبة والطلاب قبل إنشاء ملف الشهادات…";
 try{
  const {merits}=await academicRequest("subject_merit_students",{
   period_id:context.periodId,class_name:context.className,subject_name:context.subjectName
  });
  if(merits?.status!=="ready"||String(merits.approval_id||"")!==context.approvalId)
   throw new Error("تغير اعتماد نتائج المادة أو انتهت صلاحيته. أعد تحميل قائمة الطلاب قبل التصدير.");
  const freshRows=(Array.isArray(merits.students)?merits.students:[])
   .map(row=>({...row,student_id:String(row.student_id||"")}))
   .filter(row=>row.student_id&&row.student_name)
   .sort((a,b)=>Number(a.student_id)-Number(b.student_id));
  const freshIds=freshRows.map(row=>row.student_id);
  if(freshIds.length!==displayed.length||freshIds.some((id,index)=>id!==displayed[index]))
   throw new Error("تغيرت قائمة الطلاب المستحقين عن القائمة المعروضة. أعد تحميل النتائج قبل التصدير.");
  const jsPDF=await loadJsPdf();
  if(document.fonts?.ready)await document.fonts.ready;
  if(document.fonts?.load)await Promise.allSettled([
   document.fonts.load('700 88px "Amiri"'),
   document.fonts.load('800 76px "Tajawal"'),
   document.fonts.load('600 36px "IBM Plex Sans Arabic"')
  ]);
  const pdf=new jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
  const printDate=state.printDateISO?"تحريراً في "+formatIsoDateAr(state.printDateISO):"";
  const principal=state.certConfig.principal;
  for(let index=0;index<freshRows.length;index++){
   if(!isSameContext())throw new Error("تغير نطاق المادة أثناء إنشاء الشهادات. أعد التحميل ثم أعد التصدير.");
   const row=freshRows[index];
   const grade=Number(gradeNumberForClassName(context.className));
   $("subjectCertificateStatus").textContent="إنشاء شهادة "+count(index+1)+" من "+count(freshRows.length)+" — "+row.student_name;
   const student={
    name:String(row.student_name),
    classLabel:"الصف "+gradeLabel(grade)+" — الشعبة "+certificateClassLabel(context.className,grade)
   };
   let canvas;
   try{
    state.certConfig.principal=principal||" ";
    canvas=drawCertificateToCanvas(
     student,String(row.grade_label||merits.top_grade_label),printDate,
     "لتفوقه في مادة "+context.subjectName+" وحصوله على تقدير"
    );
   }finally{state.certConfig.principal=principal;}
   const image=canvas.toDataURL("image/jpeg",0.94);
   if(index)pdf.addPage("a4","portrait");
   pdf.addImage(image,"JPEG",0,0,210,297,undefined,"FAST");
   canvas.width=0;canvas.height=0;
  }
  const freshAgain=await academicRequest("subject_merit_students",{
   period_id:context.periodId,class_name:context.className,subject_name:context.subjectName
  });
  if(!isSameContext())throw new Error("تغير نطاق المادة أثناء إنشاء الشهادات. أعد التحميل ثم أعد التصدير.");
  if(freshAgain?.merits?.status!=="ready"||
     String(freshAgain.merits.approval_id||"")!==context.approvalId)
   throw new Error("تغير الاعتماد أثناء إنشاء ملف الشهادات. أعد التحميل قبل تنزيل الملف.");
  const finalIds=(Array.isArray(freshAgain.merits.students)?freshAgain.merits.students:[])
   .map(row=>String(row.student_id||"")).filter(Boolean).sort((a,b)=>Number(a)-Number(b));
  if(finalIds.length!==displayed.length||finalIds.some((id,index)=>id!==displayed[index]))
   throw new Error("تغيرت قائمة المستحقين أثناء إنشاء الملف. أعد تحميل النتائج.");
  if(!isSameContext())throw new Error("تغير نطاق المادة أثناء إنشاء الشهادات. أعد التحميل ثم أعد التصدير.");
  const safeSubject=context.subjectName.replace(/[\\/:*?"<>|]/g,"-").replace(/\s+/g,"_").slice(0,60);
  const safeClass=context.className.replace(/[\\/:*?"<>|]/g,"-");
  const filename="شهادات_تفوق_"+safeSubject+"_"+safeClass+".pdf";
  const pages=pdf.internal.getNumberOfPages();
  pdf.save(filename);
  state.printArchive.unshift({
   printed_at:new Date().toISOString(),count:freshRows.length,
   scope:"شهادات مادة "+context.subjectName+" — الشعبة "+context.className,
   file_name:filename
  });
  state.printArchive=state.printArchive.slice(0,40);saveState();renderPrintArchive();
  $("subjectCertificateStatus").textContent="اكتمل ملف شهادات "+count(freshRows.length)+" طالباً ("+count(pages)+" صفحة). تم التحقق من الاعتماد قبل التنزيل.";
 }catch(error){
  $("subjectCertificateStatus").textContent=error?.message||"تعذر إنشاء ملف شهادات المادة.";
 }finally{
  if(button)button.textContent=label||"تنزيل شهادات جميع الطلاب PDF";
  if(button)button.disabled=subjectMeritRows.size===0;
 }
}

function renderSubjectCertificate(row){
 if(!row||!currentSubjectMeritContext)throw new Error("اختر طالباً مستحقاً من القائمة.");
 currentCertificateMode="subject";currentCertificateStudentId=String(row.student_id);
 $("cName").textContent=String(row.student_name);
 const grade=Number(gradeNumberForClassName(row.class_name));
 const line=$("cGrade");line.replaceChildren(document.createTextNode("المقيد بالصف "+gradeLabel(grade)+" — الشعبة "));
 const classCode=document.createElement("bdi");classCode.dir="ltr";classCode.textContent=certificateClassLabel(row.class_name,grade);line.append(classCode);
 $("certAwardIntro").textContent="لتفوقه في مادة "+row.subject_name+" وحصوله على تقدير";
 $("cRank").textContent=String(row.grade_label||currentSubjectMeritContext.topGradeLabel);
 $("cMedRank").textContent=String(row.grade_label||currentSubjectMeritContext.topGradeLabel);
 $("certMinistryTxt").textContent=state.certConfig.ministry;
 $("certSchoolTxt").textContent=state.certConfig.school;
 $("certPrincipalTxt").textContent=state.certConfig.principal;
 $("certificatePeriodLabel").textContent=$("subjectCertificatePeriod").selectedOptions?.[0]?.textContent||"الفترة المحددة";
 const date=state.printDateISO?"تحريراً في "+formatIsoDateAr(state.printDateISO):"";
 $("cDate").textContent=date;$("cDate").hidden=!date;
 $("certificateRank").textContent=String(row.grade_label||currentSubjectMeritContext.topGradeLabel);
 $("certificateStudentName").textContent=String(row.student_name);
 $("certificateClassName").textContent="الصف "+gradeLabel(grade)+" — "+row.class_name;
 $("certificateTotalScore").textContent="—";$("certificateMaxScore").textContent="100";$("certificatePercentage").textContent="—";
 $("certificateFootnote").textContent="تم التحقق من التفوق وفق أعلى تقدير في نتائج المادة المعتمدة للشعبة.";
 $("certificateSubjects").replaceChildren();
 $("printTopperCertificate").hidden=false;
 $("exportCurrentCertificatePDF").hidden=true;
 $("topperCertificate").hidden=false;
 $("topperCertificate").scrollIntoView({behavior:"smooth",block:"center"});
}
function previewSubjectMeritCertificate(){
 if(!canIssueSubjectCertificates())return;
 const row=subjectMeritRows.get(String($("subjectMeritStudent").value||""));
 if(!row){$("previewSubjectCertificate").disabled=true;return;}
 try{renderSubjectCertificate(row);}
 catch(error){$("subjectCertificateStatus").textContent=error?.message||"تعذرت معاينة الشهادة.";}
}

async function printTopperCertificate(){
 if($("topperCertificate").hidden||currentCertificateStudentId==null)return;
 const id=currentCertificateStudentId;
 try{
  if(currentCertificateMode==="subject"){
   if(!canIssueSubjectCertificates()||!currentSubjectMeritContext)throw new Error("لا تملك صلاحية إصدار شهادات المادة.");
   const ctx=currentSubjectMeritContext;
   const {merits}=await academicRequest("subject_merit_students",{period_id:ctx.periodId,class_name:ctx.className,subject_name:ctx.subjectName});
   if(merits?.status!=="ready"||String(merits.approval_id||"")!==ctx.approvalId)
    throw new Error("تغير اعتماد نتائج المادة أو انتهت صلاحيته. أعد تحميل قائمة الطلاب قبل الطباعة.");
   const row=(merits.students||[]).find(item=>String(item.student_id)===String(id));
   if(!row)throw new Error("لم يعد الطالب ضمن قائمة المستحقين وفق آخر اعتماد رسمي.");
   renderSubjectCertificate({...row,class_name:ctx.className,subject_name:ctx.subjectName,grade_label:row.grade_label||merits.top_grade_label});
  }else{
   if(!canPrintGradeToppers())throw new Error("لا تملك صلاحية طباعة شهادات أوائل المدرسة.");
   const detail=await getVerifiedTopperDetail(Number(id));
   if(currentCertificateStudentId!==id||$("topperCertificate").hidden)return;
   renderCertificate(detail,topperRowsById.get(String(id)));
  }
  if(currentCertificateStudentId!==id||$("topperCertificate").hidden)return;
  document.body.classList.add("ap-print-toppers");window.print();
 }catch(error){
  const target=currentCertificateMode==="subject"?$("subjectCertificateStatus"):$("gradeToppersStatus");
  target.textContent=error?.message||"تعذر التحقق من الشهادة قبل الطباعة.";
  $("topperCertificate").hidden=true;
 }
}
function closeTopperCertificate(){
 $("topperCertificate").hidden=true;
 if(currentCertificateMode==="subject")$("academicSubjectCertificatePanel").scrollIntoView({behavior:"smooth",block:"start"});
 else $("gradeToppersResults").scrollIntoView({behavior:"smooth",block:"start"});
 currentCertificateMode="topper";
}
window.addEventListener("afterprint",()=>document.body.classList.remove("ap-print-toppers"));

function renderPeriodAnalytics(data){
 const analytics=data||{},summary=analytics.summary||{};
 if(Number(summary.total_results||0)===0){
  const waiting=selectedAcademicPeriod()?.status==="awaiting_results"&&!componentResultsAvailable;
  showAwaitingPanel("periodAnalyticsAwaiting",waiting,awaitingPeriodLabel(),
   componentResultsAvailable?"درجات التقويم والاختبار متاحة أعلاه؛ تحليل النتائج الكلية المعتمدة منفصل.":waiting?"لم تصل النتائج الرسمية المعتمدة لهذه الفترة بعد. ستظهر المؤشرات والتوزيعات بعد مراجعة الكشوف واعتمادها.":"لا توجد نتائج معتمدة في الفترة أو الشعبة المحددة.");
  $("periodAnalyticsData").hidden=true;
  $("periodAnalyticsResults").hidden=false;
  return;
 }
 $("periodAnalyticsAwaiting").hidden=true;
 $("periodAnalyticsData").hidden=false;
 const metrics=$("periodAnalyticsMetrics");metrics.replaceChildren();
 appendMetric(metrics,"الطلاب",summary.student_count);
 appendMetric(metrics,"سجلات المواد",summary.total_results);
 appendMetric(metrics,"نسبة النجاح",summary.pass_rate==null?"—":Number(summary.pass_rate).toFixed(1)+"%");
 appendMetric(metrics,"متوسط نسب الدرجات",summary.average_normalized_score==null?"—":Number(summary.average_normalized_score).toFixed(1)+"%");
 appendMetric(metrics,"طلاب متعثرون",summary.students_at_risk);
 appendMetric(metrics,"تعثر في مادتين فأكثر",summary.students_at_risk_multi_subject);
 renderAcademicDonut("periodGradeDonut",analytics.grade_counts||{});
 const gradeBars=$("periodGradeBars");gradeBars.replaceChildren();
 const grades=recordObject(analytics.grade_counts)?analytics.grade_counts:{};
 const maxGrade=Math.max(1,...Object.values(grades).map(Number));
 for(const [grade,value] of Object.entries(grades)){
  const line=el("div","ap-grade-bar");line.append(el("span","",grade));
  const track=el("div","ap-grade-bar-track"),fill=el("div","ap-grade-bar-fill");
  fill.style.width=Math.max(0,Math.min(100,(Number(value)||0)/maxGrade*100))+"%";track.append(fill);
  line.append(track,el("span","ap-grade-bar-count",count(Number(value)||0)));gradeBars.append(line);
 }
 const renderTable=(target,headers,rows,fields)=>{
  const wrap=$(target);wrap.replaceChildren();
  if(!rows.length){wrap.append(renderHistoryEmpty("لا توجد بيانات معتمدة في هذا النطاق."));return;}
  const table=document.createElement("table"),thead=document.createElement("thead"),head=document.createElement("tr");
  for(const header of headers)head.append(el("th","",header));thead.append(head);table.append(thead);
  const tbody=document.createElement("tbody");
  for(const row of rows){const tr=document.createElement("tr");for(const field of fields){
   let value=row[field];if(["pass_rate","average_normalized_score","normalized_score","subject_pass_rate"].includes(field))value=value==null?"—":Number(value).toFixed(1)+"%";
   if(field==="pass_rate_difference")value=value==null?"—":(Number(value)>0?"+":"")+Number(value).toFixed(1)+" نقطة مئوية";
   tr.append(el("td","",value==null?"—":Array.isArray(value)?value.join("، "):value));
  }tbody.append(tr);}
  table.append(tbody);wrap.append(table);
 };
 renderTable("periodClassTable",["الشعبة","الطلاب","سجلات المواد","متوسط النسب","نسبة النجاح"],analytics.classes||[],
  ["class_name","student_count","result_count","average_normalized_score","pass_rate"]);
 renderTable("periodSubjectTable",["المادة","الشعبة","الطلاب","متوسط النسب","نسبة النجاح","الفرق عن متوسط المادة"],analytics.subjects||[],
  ["subject_name","class_name","student_count","average_normalized_score","pass_rate","pass_rate_difference"]);
 renderAcademicBars("periodClassBars",analytics.classes||[],"class_name");
 renderAcademicBars("periodSubjectBars",analytics.subjects||[],"subject_name");
 renderAcademicHeatmap(analytics.subjects||[]);
 renderTable("periodRelativeStrengths",["المادة","الشعبة","نسبة النجاح","متوسط المادة","الفرق"],analytics.relative_strengths||[],
  ["subject_name","class_name","pass_rate","subject_pass_rate","pass_rate_difference"]);
 renderTable("periodRelativeFollowups",["المادة","الشعبة","نسبة النجاح","متوسط المادة","الفرق"],analytics.relative_followups||[],
  ["subject_name","class_name","pass_rate","subject_pass_rate","pass_rate_difference"]);
 renderTable("periodTopStudents",["المادة","الشعبة","الطالب","النسبة","التقدير","الترتيب"],analytics.top_students||[],
  ["subject_name","class_name","student_name","normalized_score","grade_label_snapshot","subject_rank"]);
 const risk=$("periodRiskList");risk.replaceChildren();
 const riskRows=Array.isArray(analytics.students_at_risk)?analytics.students_at_risk:[];
 if(!riskRows.length)risk.append(renderHistoryEmpty("لا توجد حالات تعثر في النتائج المعتمدة لهذه الفترة."));
 for(const student of riskRows){
  const item=el("article","ap-risk-item"),detail=el("div","");
  const studentLink=el("button","ap-risk-student",student.student_name||"طالب");studentLink.type="button";
  studentLink.addEventListener("click",()=>{
   void loadStudentTimeline(Number(student.student_id),{student_name:student.student_name,class_name:(student.class_names||[]).join("، ")});
   $("studentHistoryPanel").scrollIntoView({behavior:"smooth",block:"start"});
  });
  detail.append(studentLink,el("small","", "الشعبة الحالية: "+String(student.current_class_name||"—")+" • شعب الفترة: "+(student.class_names||[]).join("، ")+" • المواد المتعثرة: "+(student.failed_subjects||[]).join("، ")));
  item.append(detail,el("span","ap-risk-count",count(Number(student.failed_subject_count)||0)+" مادة"));risk.append(item);
 }
 $("periodAnalyticsResults").hidden=false;
}
function resetExecutiveCommandCenter(message="حمّل تحليل الفترة للحصول على بيانات التقرير التنفيذي."){
 lastExecutiveAnalytics=null;lastExecutivePeriodId="";lastExecutiveClassName="";
 $("executiveSummaryStudents").textContent="—";$("executiveSummaryResults").textContent="—";
 $("executiveSummaryPassRate").textContent="—";$("executiveSummaryAverage").textContent="—";
 $("executiveStageCoverage").textContent=message;
 $("executiveCommandStatus").textContent="التقرير التنفيذي غير متاح قبل توفر نتائج period_analytics الفعلية.";
 $("exportExecutivePDF").disabled=true;
}
function renderExecutiveCommandCenter(analytics,periodId,className){
 const summary=analytics?.summary||{},total=Number(summary.total_results)||0;
 const rows=(Array.isArray(analytics?.subjects)?analytics.subjects:[]).filter(row=>row&&row.class_name&&row.subject_name&&Number(row.result_count)>0);
 const classes=(Array.isArray(analytics?.classes)?analytics.classes:[]).filter(row=>row&&row.class_name&&Number(row.result_count)>0);
 if(total<=0||!rows.length){
  resetExecutiveCommandCenter("لا توجد نتائج فعلية كافية في period_analytics. لا يُصدر التقرير أصفاراً أو نتائج تقديرية للمراحل المنتظرة.");
  return;
 }
 lastExecutiveAnalytics=analytics;lastExecutivePeriodId=String(periodId);lastExecutiveClassName=String(className||"");
 $("executiveSummaryStudents").textContent=summary.student_count==null?"—":count(Number(summary.student_count));
 $("executiveSummaryResults").textContent=count(total);
 $("executiveSummaryPassRate").textContent=summary.pass_rate==null?"—":Number(summary.pass_rate).toFixed(1)+"%";
 $("executiveSummaryAverage").textContent=summary.average_normalized_score==null?"—":Number(summary.average_normalized_score).toFixed(1)+"%";
 const foundGrades=[...new Set(classes.map(row=>academicGradeFromClassName(row.class_name)).filter(Boolean))].sort((a,b)=>Number(a)-Number(b));
 const notReady=[9,10,11,12].filter(grade=>!foundGrades.includes(grade));
 const pendingCopy=notReady.length
  ?"المراحل التي لم تظهر لها شعب بنتائج معتمدة غير مدرجة في التقرير ولا تُعامل كصفر أو رسوب: "+notReady.map(grade=>"الصف "+gradeLabel(grade)).join("، ")+"."
  :"المراحل والشعب المعروضة هنا هي التي ظهرت فعلياً في نتائج period_analytics المعتمدة.";
 $("executiveStageCoverage").textContent=pendingCopy+" النطاق: "+(className||"جميع الشعب المصرح بها")+".";
 $("executiveCommandStatus").textContent="البيانات جاهزة من الفترة الحالية. يشمل التقرير المواد والشعب التي ظهرت في المخرجات الفعلية فقط.";
 $("exportExecutivePDF").disabled=false;
}
function executiveWrapLines(ctx,value,maxWidth,font){
 ctx.font=font;
 const words=String(value??"—").split(/\s+/).filter(Boolean);
 if(!words.length)return ["—"];
 const lines=[];let line="";
 for(const word of words){
  const candidate=line?line+" "+word:word;
  if(line&&ctx.measureText(candidate).width>maxWidth){lines.push(line);line=word;}
  else line=candidate;
 }
 if(line)lines.push(line);
 return lines;
}
function drawExecutiveTextLines(ctx,lines,x,y,lineHeight){
 for(let index=0;index<lines.length;index++)ctx.fillText(lines[index],x,y+index*lineHeight);
}
function executivePdfRows(analytics){
 return (Array.isArray(analytics?.subjects)?analytics.subjects:[])
  .filter(row=>row&&row.class_name&&row.subject_name&&Number(row.result_count)>0)
  .map(row=>({
   grade:academicGradeFromClassName(row.class_name)?gradeLabel(academicGradeFromClassName(row.class_name)):"—",
   className:String(row.class_name),subject:String(row.subject_name),
   students:row.student_count==null?"—":count(Number(row.student_count)),
   average:row.average_normalized_score==null?"—":Number(row.average_normalized_score).toFixed(1)+"%",
   passRate:row.pass_rate==null?"—":Number(row.pass_rate).toFixed(1)+"%"
  }));
}
function executiveRowHeight(ctx,row){
 const font='700 28px "Tajawal","IBM Plex Sans Arabic",sans-serif';
 const limits={grade:115,className:150,subject:470,students:130,average:205,passRate:180};
 const columns=["grade","className","subject","students","average","passRate"];
 const lines=columns.map(key=>executiveWrapLines(ctx,row[key],limits[key],font).length);
 return Math.max(104,58+Math.max(...lines)*38);
}
function paginateExecutiveRows(ctx,rows){
 const pages=[];let page=[],pageIndex=0,top=710,y=top+78;
 for(const row of rows){
  const height=executiveRowHeight(ctx,row);
  if(page.length&&y+height>1900){pages.push(page);page=[];pageIndex++;top=420;y=top+78;}
  page.push({row,height});y+=height;
 }
 if(page.length)pages.push(page);
 return pages;
}
function drawExecutivePdfPage(analytics,pageRows,pageIndex,pageCount,generatedAt,periodLabel){
 const W=1654,H=2339,canvas=document.createElement("canvas");canvas.width=W;canvas.height=H;
 const ctx=canvas.getContext("2d");ctx.direction="rtl";ctx.textBaseline="middle";
 const bg=ctx.createLinearGradient(0,0,W,H);bg.addColorStop(0,"#FFFEFA");bg.addColorStop(1,"#F2EBDD");ctx.fillStyle=bg;ctx.fillRect(0,0,W,H);
 ctx.strokeStyle="#C49A4A";ctx.lineWidth=5;ctx.strokeRect(42,42,W-84,H-84);
 ctx.fillStyle="#0B1F2E";ctx.textAlign="center";ctx.font='800 34px "Tajawal","IBM Plex Sans Arabic",sans-serif';
 ctx.fillText(String(state.certConfig.ministry||"وزارة التعليم"),W/2,108);
 ctx.fillStyle="#173F4B";ctx.font='800 39px "Tajawal","IBM Plex Sans Arabic",sans-serif';
 ctx.fillText(String(state.certConfig.school||"مدرسة أبو دجانة الأنصاري للبنين (9–12)"),W/2,160);
 ctx.fillStyle="#8C6825";ctx.font='800 51px "Tajawal","Amiri",sans-serif';
 ctx.fillText("التقرير التنفيذي للتحصيل الدراسي",W/2,244);
 ctx.fillStyle="#526761";ctx.font='700 27px "IBM Plex Sans Arabic","Tajawal",sans-serif';
 ctx.fillText(periodLabel,W/2,300);ctx.font='600 22px "IBM Plex Sans Arabic","Tajawal",sans-serif';
 ctx.fillText("تاريخ الإصدار: "+formatIsoDateAr(generatedAt),W/2,342);
 const columns=[
  {key:"grade",label:"الصف",width:145},{key:"className",label:"الشعبة",width:180},
  {key:"subject",label:"المادة",width:500},{key:"students",label:"الطلاب",width:160},
  {key:"average",label:"متوسط التحصيل",width:240},{key:"passRate",label:"نسبة النجاح",width:200}
 ];
 if(pageIndex===0){
  const summary=analytics.summary||{},values=[
   ["سجلات النتائج",count(Number(summary.total_results)||0)],
   ["الطلاب",summary.student_count==null?"—":count(Number(summary.student_count))],
   ["نسبة النجاح",summary.pass_rate==null?"—":Number(summary.pass_rate).toFixed(1)+"%"],
   ["متوسط التحصيل",summary.average_normalized_score==null?"—":Number(summary.average_normalized_score).toFixed(1)+"%"]
  ];
  const gap=16,boxW=(1420-gap*3)/4,left=117,y=398;
  values.forEach((entry,index)=>{
   const x=left+index*(boxW+gap);
   ctx.fillStyle="#FFFFFF";ctx.strokeStyle="#DCE8E1";ctx.lineWidth=2;ctx.beginPath();ctx.roundRect(x,y,boxW,132,18);ctx.fill();ctx.stroke();
   ctx.fillStyle="#687C7A";ctx.font='700 22px "IBM Plex Sans Arabic","Tajawal",sans-serif';ctx.fillText(entry[0],x+boxW/2,y+39);
   ctx.fillStyle="#0D6B57";ctx.font='900 37px "Tajawal","IBM Plex Sans Arabic",sans-serif';ctx.fillText(entry[1],x+boxW/2,y+91);
  });
  ctx.fillStyle="#6A7774";ctx.font='600 20px "IBM Plex Sans Arabic","Tajawal",sans-serif';
  ctx.fillText("تُدرج الصفوف والشعب ذات النتائج المحتسبة المعتمدة فقط؛ غياب مرحلة من المخرجات لا يعني صفراً أو رسوباً.",W/2,570);
 }
 const tableTop=pageIndex===0?710:420,left=114,totalWidth=1425,headerH=78;
 ctx.fillStyle="#0B1F2E";ctx.beginPath();ctx.roundRect(left,tableTop,totalWidth,headerH,14);ctx.fill();
 let x=left;
 for(const column of columns){
  const center=x+column.width/2;ctx.fillStyle="#FFFDF8";ctx.font='800 23px "Tajawal","IBM Plex Sans Arabic",sans-serif';
  ctx.textAlign="center";ctx.fillText(column.label,center,tableTop+headerH/2);x+=column.width;
 }
 let y=tableTop+headerH;
 for(let index=0;index<pageRows.length;index++){
  const entry=pageRows[index],row=entry.row,rowH=entry.height;
  ctx.fillStyle=index%2===0?"#FFFFFF":"#F3F7F4";ctx.fillRect(left,y,totalWidth,rowH);
  ctx.strokeStyle="#DDE8E2";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(left,y+rowH);ctx.lineTo(left+totalWidth,y+rowH);ctx.stroke();
  const values={grade:row.grade,className:row.className,subject:row.subject,students:row.students,average:row.average,passRate:row.passRate};
  let cellX=left;
  for(const column of columns){
   const center=cellX+column.width/2;
   const lines=executiveWrapLines(ctx,values[column.key],column.width-24,'700 28px "Tajawal","IBM Plex Sans Arabic",sans-serif');
   ctx.fillStyle=column.key==="passRate"?"#0D6B57":"#294F58";ctx.font='700 28px "Tajawal","IBM Plex Sans Arabic",sans-serif';ctx.textAlign="center";
   const startY=y+rowH/2-((lines.length-1)*37)/2;drawExecutiveTextLines(ctx,lines,center,startY,37);cellX+=column.width;
  }
  y+=rowH;
 }
 if(pageIndex===pageCount-1){
  const signY=2100;ctx.textAlign="right";ctx.fillStyle="#173F4B";ctx.font='800 27px "Tajawal","IBM Plex Sans Arabic",sans-serif';
  ctx.fillText("مدير المدرسة",1390,signY);
  const principal=String(state.certConfig.principal||"").trim();
  if(principal){ctx.font='700 26px "Tajawal","IBM Plex Sans Arabic",sans-serif';ctx.fillText(principal,1390,signY+44);}
  ctx.strokeStyle="#9A8A70";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(1030,signY+100);ctx.lineTo(1450,signY+100);ctx.stroke();
 }
 ctx.textAlign="center";ctx.fillStyle="#7B8985";ctx.font='600 18px "IBM Plex Sans Arabic","Tajawal",sans-serif';
 ctx.fillText("صفحة "+count(pageIndex+1)+" من "+count(pageCount),W/2,2290);
 return canvas;
}
async function exportExecutivePDF(){
 const periodId=$("academicTerm").value,className=$("analyticsClass").value||"",analytics=lastExecutiveAnalytics,button=$("exportExecutivePDF");
 if(executiveExportBusy)return;
 if(!analytics||lastExecutivePeriodId!==periodId||lastExecutiveClassName!==className||Number(analytics.summary?.total_results||0)<=0){
  resetExecutiveCommandCenter("أعد تحميل تحليل الفترة الحالية قبل تصدير التقرير التنفيذي.");
  $("executiveCommandStatus").textContent="لا يمكن تصدير تقرير دون نتائج period_analytics فعلية للفترة والنطاق الحاليين.";return;
 }
 const rows=executivePdfRows(analytics);
 if(!rows.length){resetExecutiveCommandCenter("لا توجد صفوف مواد وشعب فعلية قابلة للطباعة في التحليل الحالي.");return;}
 executiveExportBusy=true;button.disabled=true;$("executiveCommandStatus").textContent="جارٍ إنشاء PDF من مخرجات period_analytics...";
 try{
  await document.fonts?.ready;
  const JsPDF=await loadJsPdf(),pdf=new JsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
  const measure=document.createElement("canvas").getContext("2d");measure.direction="rtl";
  const pages=paginateExecutiveRows(measure,rows),generatedAt=state.printDateISO||localDateISO(),periodLabel=awaitingPeriodLabel();
  pages.forEach((pageRows,index)=>{
   if(index>0)pdf.addPage("a4","portrait");
   const canvas=drawExecutivePdfPage(analytics,pageRows,index,pages.length,generatedAt,periodLabel);
   pdf.addImage(canvas.toDataURL("image/jpeg",0.94),"JPEG",0,0,210,297,undefined,"FAST");
  });
  const dateLabel=generatedAt.replace(/-/g,"");
  pdf.save("التقرير_التنفيذي_للتحصيل_"+dateLabel+".pdf");
  $("executiveCommandStatus").textContent="تم إنشاء التقرير من "+count(rows.length)+" صف مادة وشعبة فعلي، على "+count(pages.length)+" صفحة.";
 }catch(error){
  $("executiveCommandStatus").textContent=error?.message||"تعذر إنشاء التقرير التنفيذي PDF.";
 }finally{
  executiveExportBusy=false;
  button.disabled=!lastExecutiveAnalytics||lastExecutivePeriodId!==$("academicTerm").value||
   lastExecutiveClassName!==($("analyticsClass").value||"")||Number(lastExecutiveAnalytics?.summary?.total_results||0)<=0||!executivePdfRows(lastExecutiveAnalytics).length;
 }
}

async function loadPeriodAnalytics(force=false){
 const periodId=$("academicTerm").value;
 if(!periodId){$("periodAnalyticsStatus").textContent="اختر فترة دراسية أولاً.";return;}
 const className=$("analyticsClass").value||"",cacheKey=periodId+"|"+(className||"*");
 const current=()=>periodId===$("academicTerm").value&&className===($("analyticsClass").value||"");
 $("loadPeriodAnalytics").disabled=true;$("periodAnalyticsStatus").textContent="جارٍ تحليل النتائج المعتمدة ضمن نطاق صلاحياتك…";
 try{
  let analytics=force?null:periodAnalyticsCache.get(cacheKey);
  if(!analytics){
   const data=await academicRequest("period_analytics",{period_id:periodId,class_name:className||null});
   analytics=data.analytics||{};periodAnalyticsCache.set(cacheKey,analytics);
  }
  if(!current())return;
  renderPeriodAnalytics(analytics);
  renderExecutiveCommandCenter(analytics,periodId,className);
  $("periodAnalyticsStatus").textContent=Number(analytics.summary?.total_results||0)===0
   ?(componentResultsAvailable?"درجات التقويم والاختبار متاحة في الكشف أعلاه؛ النتائج الكلية الرسمية منفصلة.":selectedAcademicPeriod()?.status==="awaiting_results"?"الفترة بانتظار وصول النتائج الرسمية واعتمادها.":"لا توجد نتائج معتمدة في هذا النطاق.")
   :(analytics.unified===true?"تحليل موحد • "+count(analytics.approved_class_count)+" من "+count(analytics.configured_class_count)+" شعبة مهيأة معتمدة"+(analytics.unclassified_count?" • "+count(analytics.unclassified_count)+" سجلاً بلا معيار نجاح محفوظ":""):"تحليل الفترة جاهز • يحتسب النسخ المعتمدة الحالية فقط.");
 }catch(error){if(!current())return;$("periodAnalyticsResults").hidden=true;resetExecutiveCommandCenter(error?.message||"تعذر تحميل مخرجات period_analytics؛ لذلك لا يمكن إنشاء التقرير التنفيذي.");$("periodAnalyticsStatus").textContent=error?.message||"تعذر تحميل تحليل الفترة.";}
 finally{$("loadPeriodAnalytics").disabled=false;}
}

function selectedAcademicPeriod(){
 const periodId=$("academicTerm")?.value;
 return (liveBootstrap?.archive?.academic_periods||[]).find(period=>period.id===periodId)||null;
}
function awaitingPeriodLabel(period=selectedAcademicPeriod()){
 if(!period)return $("academicTerm")?.selectedOptions?.[0]?.textContent||"الفترة المحددة";
 const year=(liveBootstrap?.archive?.academic_years||[]).find(item=>item.id===period.academic_year_id)?.label||"";
 const term=period.term_code==="first"?"الفصل الدراسي الأول":"الفصل الدراسي الثاني";
 return [year,term].filter(Boolean).join(" — ");
}
function showAwaitingPanel(id,waiting,periodLabel,copy){
 const host=$(id);if(!host)return;
 host.hidden=false;
 const title=host.querySelector("[data-awaiting-title]");
 const description=host.querySelector("[data-awaiting-copy]");
 const period=host.querySelector("[id$='AwaitingPeriod']");
 if(title)title.textContent=waiting?"بانتظار النتائج الرسمية":"لا توجد نتائج معتمدة في هذا النطاق";
 if(description)description.textContent=copy||(waiting
  ?"لم تصل نتائج رسمية معتمدة لهذه الفترة بعد. ستظهر المؤشرات بعد وصول الكشوف ومراجعتها واعتمادها."
  :"لا توجد سجلات نتائج معتمدة يمكن عرضها في هذا النطاق حالياً.");
 if(period)period.textContent=periodLabel||"الفترة المحددة";
}
function renderPeriodOverview(){
 const latest=new Map();
 for(const item of lastImports){
  if(["superseded","rejected"].includes(String(item.status)))continue;
  const key=String(item.class_name||"")+"|"+String(item.subject_id||item.subject_name||"");
  if(!latest.has(key))latest.set(key,item);
 }
 const current=[...latest.values()];
 const rows=current.reduce((sum,item)=>sum+(Number(item.row_count)||0),0);
 const unresolved=current.reduce((sum,item)=>sum+(Number(item.ambiguous_count)||0)+(Number(item.unmatched_count)||0),0);
 const approved=current.filter(item=>item.status==="approved").length;
 const empty=current.length===0;
 $("overviewSubjects").textContent=empty?"—":count(current.length);
 $("overviewRows").textContent=empty?"—":count(rows);
 $("overviewUnmatched").textContent=empty?"—":count(unresolved);
 $("overviewApproved").textContent=empty?"—":count(approved);
 const selected=$("academicTerm");
 $("overviewPeriodLabel").textContent=selected?.selectedOptions?.[0]?.textContent||"الفترة المحددة";
 const period=selectedAcademicPeriod();
 const waiting=period?.status==="awaiting_results"&&approved===0&&!componentResultsAvailable;
 $("awaitingResultsState").hidden=!waiting;
 const awaitingLabel=$("awaitingResultsPeriod");if(awaitingLabel)awaitingLabel.textContent=awaitingPeriodLabel(period);
}


function el(tag,className,text){
 const node=document.createElement(tag);if(className)node.className=className;if(text!=null)node.textContent=String(text);return node;
}
function importStatusLabel(status){
 return ({staged:"مجهز للمراجعة",review:"قيد المراجعة",approved:"معتمد رسمياً",superseded:"نسخة سابقة مستبدلة",rejected:"مرفوض"})[status]||"قيد المعالجة";
}
function appendMetric(parent,label,value,sub=""){
 const card=el("article","ap-review-metric");
 card.append(el("span","",label),el("strong","",value==null?"—":typeof value==="number"?count(value):String(value)));
 if(sub)card.append(el("small","",sub));
 parent.append(card);
}
function renderReviewRows(rows,tbody){
 for(const row of rows){
  const tr=document.createElement("tr");
  const number=el("td","ap-review-number",row.source_row_number);tr.append(number);
  const studentCell=el("td","ap-review-student");
  studentCell.append(el("strong","",row.student_name_snapshot||"اسم غير متاح"));
  if(row.student_class_name_snapshot)studentCell.append(el("small","",row.student_class_name_snapshot));
  tr.append(studentCell);
  const score=el("td","ap-review-score",row.score==null?"—":String(row.score)+(row.max_score==null?"":" / "+row.max_score));
  tr.append(score);
  tr.append(el("td","",row.grade_label_snapshot||"—"));
  const status=el("td","",row.result_status==="included"?"محتسب":row.result_status==="absent"?"غائب":row.result_status==="transferred"?"منقول":row.result_status==="exempt"?"معفى":row.result_status==="withdrawn"?"منسحب":"غير محدد");
  tr.append(status);
  const match=el("td","ap-review-match");
  const matchLabel=row.match_status==="matched"?"مطابق":row.match_status==="manual"?"ربط يدوي":row.match_status==="ambiguous"?"اسم مكرر":row.match_status==="unmatched"?"غير مربوط":"بانتظار الربط";
  match.append(el("span","ap-match-state "+(["matched","manual"].includes(row.match_status)?"is-matched":"is-pending"),matchLabel));
  if(!["matched","manual"].includes(row.match_status))match.append(buildMatchTools(row));
  tr.append(match);tbody.append(tr);
 }
}
function buildMatchTools(row){
 const wrap=el("div","ap-match-tools");
 const candidates=Array.isArray(row.candidate_ids)?row.candidate_ids:[];
 const classSelect=el("select","ap-review-select");classSelect.setAttribute("aria-label","شعبة الطالب المرشح");
 const allowed=sortAcademicClassNames(liveBootstrap?.scope?.classes);
 for(const cls of allowed)classSelect.append(option(cls,cls));
 classSelect.value=String(currentReviewImport?.class_name||"");
 const query=el("input","ap-review-input");query.type="search";query.maxLength=120;query.value=String(row.student_name_snapshot||"");
 query.placeholder="اسم الطالب";
 const candidateSelect=el("select","ap-review-select");candidateSelect.setAttribute("aria-label","الطالب المرشح");
 const populate=students=>{
  candidateSelect.replaceChildren();
  candidateSelect.append(option("اختر الطالب","",true));
  for(const student of students||[]){const choice=option(
   String(student.student_name||"")+" • "+String(student.class_name||""),String(student.id)
  );choice.dataset.studentName=String(student.student_name||"");candidateSelect.append(choice);}
 };
 if(candidates.length){
  populate(candidates);
 }else{
  wrap.append(classSelect,query);
  const search=el("button","ap-secondary","بحث");
  search.type="button";
  search.addEventListener("click",async()=>{
   if(!classSelect.value||query.value.trim().length<2){wrap.append(el("small","ap-match-note","اختر الشعبة واكتب حرفين على الأقل."));return;}
   search.disabled=true;
   try{
    const data=await academicRequest("student_search",{class_name:classSelect.value,query:query.value.trim()});
    populate(data.students||[]);
    if(!data.students?.length)wrap.append(el("small","ap-match-note","لا توجد مطابقة في الشعبة المختارة."));
   }catch(error){wrap.append(el("small","ap-match-note",error?.message||"تعذر البحث."));}
   finally{search.disabled=false;}
  });
  wrap.append(search);
 }
 wrap.append(candidateSelect);
 const link=el("button","ap-link-button","ربط الطالب");link.type="button";
 link.addEventListener("click",async()=>{
  const selectedId=Number(candidateSelect.value);
  const selected=candidates.find(item=>Number(item.id)===selectedId);
  if(!Number.isSafeInteger(selectedId)||selectedId<=0){wrap.append(el("small","ap-match-note","اختر طالباً أولاً."));return;}
  const chosen=selected||{id:selectedId,student_name:candidateSelect.selectedOptions[0]?.dataset.studentName||""};
  await resolveStudentMatch(row,chosen,link);
 });
 wrap.append(link);
 return wrap;
}
function normalizeIdentityName(value){
 return String(value??"").normalize("NFKC").replace(/[ًٌٍَُِّْٰـ]/g,"").replace(/\s+/g," ").trim().toLowerCase();
}
async function resolveStudentMatch(row,student,button){
 const generalAdmin=liveBootstrap?.principal?.is_general_admin===true;
 const changed=normalizeIdentityName(row.student_name_snapshot)!==normalizeIdentityName(student.student_name);
 if(changed&&!generalAdmin){alert("اختلاف الاسم يحتاج مراجعة مدير النظام العام حتى لا يُربط الطالب الخطأ.");return;}
 if(changed&&!window.confirm("اسم الكشف يختلف عن الاسم الحالي في دليل المدرسة. هل تحققت من أن السجلين للطالب نفسه؟ سيتم حفظ الاسم التاريخي للرجوع إليه."))return;
 button.disabled=true;
 try{
  await academicRequest("resolve_student_match",{result_id:row.id,student_id:Number(student.id),confirm_identity_change:changed});
  await loadImports(true);
  const updated=lastImports.find(item=>item.id===currentReviewImport?.id)||currentReviewImport;
  await openImportReview(updated);
 }catch(error){alert(error?.message||"تعذر ربط الطالب.");}
 finally{button.disabled=false;}
}
function renderGradeDistribution(analytics,parent){
 const counts=recordObject(analytics.grade_counts)?analytics.grade_counts:{};
 const wrap=el("div","ap-grade-distribution");
 wrap.append(el("h4","","توزيع التقديرات"));
 const chips=el("div","ap-grade-chips");
 for(const [grade,value] of Object.entries(counts)){
  const button=el("button","ap-grade-chip",grade+" • "+count(Number(value)||0));button.type="button";
  button.addEventListener("click",()=>void openGradeStudents(currentReviewImport,grade));
  chips.append(button);
 }
 if(!Object.keys(counts).length)chips.append(el("span","ap-review-muted","لا توجد تقديرات محتسبة."));
 wrap.append(chips);parent.append(wrap);
}
function recordObject(value){return!!value&&typeof value==="object"&&!Array.isArray(value);}
async function openGradeStudents(item,grade){
 const panel=$("importDetailPanel");panel.replaceChildren(el("p","ap-review-muted","جاري تحميل طلاب التقدير "+grade+"…"));
 try{
  const data=await academicRequest("grade_students",{import_id:item.id,grade_label:grade,offset:0,limit:200});
  const result=data.students||{};
  const rows=Array.isArray(result.rows)?result.rows:[];
  const header=el("div","ap-review-header");header.append(el("h3","","الطلاب الحاصلون على التقدير "+grade));
  const back=el("button","ap-secondary","العودة إلى مراجعة المادة");back.type="button";back.addEventListener("click",()=>void openImportReview(item));
  header.append(back);panel.replaceChildren(header);
  const list=el("div","ap-grade-student-list");
  for(const row of rows){const line=el("div","ap-grade-student");line.append(el("strong","",row.student_name),el("span","",String(row.class_name||"")+" • "+String(row.score??"—")+"/"+String(row.max_score??"—")));list.append(line);}
  if(!rows.length)list.append(el("div","ap-review-empty","لا يوجد طلاب في هذا التقدير."));
  panel.append(list);
 }catch(error){panel.replaceChildren(el("p","ap-review-error",error?.message||"تعذر تحميل الطلاب."));}
}
async function loadMoreImportRows(){
 if(!currentReviewImport||reviewNextOffset==null||reviewBusy)return;
 reviewBusy=true;
 const button=$("loadMoreImportRows");if(button)button.disabled=true;
 try{
  const data=await academicRequest("import_review",{import_id:currentReviewImport.id,offset:reviewNextOffset,limit:100});
  const review=data.review||{};
  renderReviewRows(Array.isArray(review.rows)?review.rows:[],$("importReviewRows"));
  reviewNextOffset=review.next_offset==null?null:Number(review.next_offset);
  if(button)button.hidden=reviewNextOffset==null;
 }catch(error){alert(error?.message||"تعذر تحميل بقية السجلات.");}
 finally{reviewBusy=false;if(button)button.disabled=false;}
}
async function loadTeacherCandidates(item,container){
 container.replaceChildren(el("p","ap-review-muted","جاري قراءة إسناد المادة من نسخة الجدول المحفوظة…"));
 try{
  const data=await academicRequest("teacher_candidates",{import_id:item.id});
  container.replaceChildren();
  const source=data.assignment_source||"unassigned_unconfirmed";
  const teachers=Array.isArray(data.teachers)?data.teachers:[];
  container.append(el("p","ap-review-muted",source==="timetable_verified"?"تم العثور على معلمي المادة في نسخة الجدول المرتبطة بهذه الفترة.":source==="manual_confirmed"?"لا يوجد إسناد آلي موثق؛ يلزم تأكيد المدير للإسناد اليدوي.":"لم يُعثر على تكليف معتمد لهذه المادة في النسخة المحددة."));
  if(teachers.length){
   const select=el("select","ap-review-select ap-teacher-select");select.multiple=true;select.size=Math.min(6,teachers.length);
   for(const teacher of teachers)select.append(option(teacher.name+" • "+teacher.id,String(teacher.id)));
   container.append(select);
   const verify=el("button","ap-primary","توثيق المعلمين المختارين");verify.type="button";
   verify.addEventListener("click",async()=>{
    const selected=[...select.selectedOptions].map(o=>Number(o.value)).filter(Number.isSafeInteger);
    if(!selected.length){alert("اختر معلماً واحداً على الأقل.");return;}
    if(selected.length>10){alert("يمكن توثيق عشرة معلمين كحد أقصى للمادة الواحدة.");return;}
    const manual=source!=="timetable_verified";
    if(manual&&!window.confirm("هذا إسناد يدوي وليس مستخرجاً من نسخة الجدول. هل تؤكد صحته؟"))return;
    verify.disabled=true;
    try{
     await academicRequest("verify_teacher_assignments",{import_id:item.id,assignments:selected.map(teacher_id=>({teacher_id})),
      confirm_unassigned:false,confirm_timetable_applicability:!manual,confirm_manual_assignments:manual});
     await loadImports(true);await openImportReview(lastImports.find(x=>x.id===item.id)||item);
    }catch(error){alert(error?.message||"تعذر توثيق المعلمين.");}
    finally{verify.disabled=false;}
   });
   container.append(verify);
  }else if(liveBootstrap?.principal?.is_general_admin===true){
   const confirm=el("button","ap-secondary","تأكيد عدم وجود معلم مكلف");confirm.type="button";
   confirm.addEventListener("click",async()=>{
    if(!window.confirm("هل تؤكد عدم وجود معلم مكلف بهذه المادة والشعبة في الفترة المحددة؟"))return;
    confirm.disabled=true;
    try{
     await academicRequest("verify_teacher_assignments",{import_id:item.id,assignments:[],confirm_unassigned:true,
      confirm_timetable_applicability:false,confirm_manual_assignments:false});
     await loadImports(true);await openImportReview(lastImports.find(x=>x.id===item.id)||item);
    }catch(error){alert(error?.message||"تعذر توثيق حالة عدم الإسناد.");}
    finally{confirm.disabled=false;}
   });
   container.append(confirm);
  }
 }catch(error){container.replaceChildren(el("p","ap-review-error",error?.message||"تعذر قراءة إسناد المعلم."));}
}
async function openImportReview(item){
 if(!item?.id)return;
 currentReviewImport=item;reviewNextOffset=null;
 const panel=$("importDetailPanel");panel.hidden=false;panel.replaceChildren(el("p","ap-review-muted","جاري تحميل تفاصيل المادة والتحليلات…"));
 try{
  const response=await academicRequest("import_detail",{import_id:item.id,offset:0,limit:100});
  const detail=response.detail||{},analytics=detail.analytics||{},review=detail.review||{};
  panel.replaceChildren();
  const header=el("div","ap-review-header");
  const title=el("div","");
  const timetableLabel=response.context?.timetable_version_id
   ?"نسخة الجدول المحفوظة: "+String(response.context.timetable_version_id)
   :"لا توجد نسخة جدول مرتبطة بهذه الفترة؛ يلزم توثيق الإسناد يدوياً من المدير.";
  title.append(el("h3","",String(item.subject_name||"مراجعة المادة")),
   el("p","",String(item.class_name||"")+" • "+String(item.file_name||"")+" • "+importStatusLabel(item.status)),
   el("p","ap-review-muted",timetableLabel));
  const close=el("button","ap-secondary","إغلاق");close.type="button";close.addEventListener("click",()=>{panel.hidden=true;});
  header.append(title,close);panel.append(header);
  const metrics=el("div","ap-review-metrics");
  appendMetric(metrics,"إجمالي السجلات",analytics.total_rows);
  appendMetric(metrics,"طلاب محتسبون",analytics.included_students);
  appendMetric(metrics,"نسبة النجاح",analytics.pass_rate==null?"—":Number(analytics.pass_rate).toFixed(1)+"%");
  appendMetric(metrics,"متوسط الدرجات",analytics.average==null?"—":Number(analytics.average).toFixed(1));
  appendMetric(metrics,"غياب",analytics.absent);
  appendMetric(metrics,"مطابقات معلقة",analytics.unresolved);
  panel.append(metrics);
  if(analytics.grade_scale_configured===false)panel.append(el("p","ap-review-warning","لا يوجد معيار تقدير رسمي محفوظ لهذه المادة والفترة؛ لن يُسمح بالاعتماد قبل ضبطه."));
  renderGradeDistribution(analytics,panel);
  const assignment=el("section","ap-assignment-box");
  assignment.append(el("h4","","توثيق معلم المادة من الجدول المدرسي"));
  if(item.status==="review"){
   const assignmentButton=el("button","ap-secondary","قراءة إسناد المعلم");assignmentButton.type="button";
   const assignmentBody=el("div","");
   assignmentButton.addEventListener("click",()=>void loadTeacherCandidates(item,assignmentBody));
   assignment.append(assignmentButton,assignmentBody);
  }else if(item.status==="approved"){
   assignment.append(el("p","ap-review-muted","حالة الإسناد المحفوظة: "+String(response.context?.teacher_assignment_status||item.teacher_assignment_status||"موثقة")));
  }else{
   assignment.append(el("p","ap-review-muted","يتاح توثيق إسناد المعلم بعد إنهاء تجهيز المراجعة."));
  }
  panel.append(assignment);
  const tableWrap=el("div","ap-review-table-wrap");
  const table=document.createElement("table");table.className="ap-review-table";
  const thead=document.createElement("thead"),headRow=document.createElement("tr");
  for(const label of ["#","الطالب","الدرجة","التقدير","حالة النتيجة","مطابقة الطالب"])headRow.append(el("th","",label));
  thead.append(headRow);table.append(thead);
  const tbody=document.createElement("tbody");tbody.id="importReviewRows";table.append(tbody);
  renderReviewRows(Array.isArray(review.rows)?review.rows:[],tbody);
  tableWrap.append(table);panel.append(tableWrap);
  reviewNextOffset=review.next_offset==null?null:Number(review.next_offset);
  const more=el("button","ap-secondary","عرض سجلات إضافية");more.id="loadMoreImportRows";more.type="button";more.hidden=reviewNextOffset==null;
  more.addEventListener("click",()=>void loadMoreImportRows());panel.append(more);
  const actions=el("div","ap-import-actions");
  if(item.status==="staged"){
   const finalize=el("button","ap-primary","إنهاء تجهيز المراجعة");finalize.type="button";
   finalize.addEventListener("click",async()=>{
    finalize.disabled=true;
    try{await academicRequest("finalize_import",{import_id:item.id});await loadImports(true);await openImportReview(lastImports.find(x=>x.id===item.id)||{...item,status:"review"});}
    catch(error){alert(error?.message||"تعذر إنهاء تجهيز المراجعة.");}finally{finalize.disabled=false;}
   });actions.append(finalize);
  }
  if(item.status==="review"&&liveBootstrap?.capabilities?.can_approve===true){
   const assignmentReady=["resolved","unassigned_confirmed"].includes(String(response.context?.teacher_assignment_status||item.teacher_assignment_status||""));
   const ready=Number(analytics.unresolved||0)===0&&analytics.grade_scale_configured===true&&assignmentReady;
   const approve=el("button","ap-primary",ready?"اعتماد النتائج رسمياً":"استكمال شروط الاعتماد أولاً");approve.type="button";approve.disabled=!ready;
   if(!ready)panel.append(el("p","ap-review-warning","لا يتاح الاعتماد قبل ضبط معيار التقديرات، وحل جميع المطابقات، وتوثيق إسناد المعلم."));
   approve.addEventListener("click",async()=>{
    if(!window.confirm("سيتم اعتماد هذه النسخة وإدراجها في السجل الأكاديمي الرسمي. هل راجعت المطابقات والمعيار وإسناد المعلم؟"))return;
    approve.disabled=true;
    try{await academicRequest("approve_import",{import_id:item.id});await loadImports(true);await openImportReview(lastImports.find(x=>x.id===item.id)||{...item,status:"approved"});}
    catch(error){alert(error?.message||"تعذر اعتماد النتائج.");}finally{approve.disabled=false;}
   });actions.append(approve);
  }
  if(actions.childNodes.length)panel.append(actions);
 }catch(error){panel.replaceChildren(el("p","ap-review-error",error?.message||"تعذر تحميل مراجعة المادة."));}
}


async function syncSubjectsFromTimetable(){
 $("syncSubjectsFromTimetable").disabled=true;
 try{
  const data=await academicRequest("subject_sync",{});
  const subjects=Array.isArray(data?.sync?.subjects)?data.sync.subjects:[];
  if(liveBootstrap?.archive)liveBootstrap.archive.academic_subjects=subjects;
  if(Array.isArray(parsed)&&parsed.length){
   $("fileResults").replaceChildren();
   for(let index=0;index<parsed.length;index++)$("fileResults").append(renderFileResult(parsed[index],index));
  }
  await loadAcademicAccess();
  alert("تمت مزامنة "+count(Number(data?.sync?.source_subject_count)||0)+" مادة من الجدول المدرسي.");
 }catch(error){alert(error?.message||"تعذرت مزامنة المواد من الجدول.");}
 finally{$("syncSubjectsFromTimetable").disabled=false;}
}

async function createAcademicSubject(){
 const name=$("academicSubjectName").value.trim();
 const aliases=$("academicSubjectAliases").value.split(/[,،]/).map(value=>value.trim()).filter(Boolean);
 if(name.length<2){alert("اكتب اسم المادة بصورة صحيحة.");return;}
 if(aliases.length>30){alert("الحد الأقصى ثلاثون اسماً بديلاً.");return;}
 $("addAcademicSubject").disabled=true;
 try{
  const data=await academicRequest("subject_create",{name,aliases});
  const subject=data.subject;
  const subjects=liveBootstrap?.archive?.academic_subjects;
  if(Array.isArray(subjects)&&subject){
   const index=subjects.findIndex(item=>item.id===subject.id);
   if(index>=0)subjects[index]=subject;else subjects.push(subject);
  }
  $("academicSubjectName").value="";$("academicSubjectAliases").value="";
  window.dispatchEvent(new CustomEvent("academic:subjects-updated"));
  if(Array.isArray(parsed)&&parsed.length){
   $("fileResults").replaceChildren();
   for(let index=0;index<parsed.length;index++)$("fileResults").append(renderFileResult(parsed[index],index));
  }
  await loadAcademicAccess();
  alert("تم حفظ المادة وأسمائها البديلة.");
 }catch(error){alert(error?.message||"تعذر حفظ المادة.");}
 finally{$("addAcademicSubject").disabled=false;}
}

async function loadAcademicAccess(){
 if(!canManageAcademicWorkspace())return;
 const list=$("academicAccessList");list.replaceChildren(renderHistoryEmpty("جاري تحميل صلاحيات المعلمين والمشرفين…"));
 try{
  const data=await academicRequest("teacher_access_list",{});
  const teachers=Array.isArray(data.teachers)?data.teachers:[];
  const subjects=Array.isArray(liveBootstrap?.archive?.academic_subjects)?liveBootstrap.archive.academic_subjects:[];
  const schoolClasses=Array.isArray(data.classes)?data.classes.map(value=>String(value||"").trim()).filter(Boolean):[];
  list.replaceChildren();
  if(!teachers.length){list.append(renderHistoryEmpty("لا يوجد معلمون أو مشرفون لديهم إذن دخول التحصيل. فعّل الإذن أولاً من إدارة المستفيدين في التطبيق الرئيسي."));return;}
  for(const teacher of teachers){
   const isCustom=teacher.role==="custom";
   const card=el("article","ap-access-teacher"),head=el("div","ap-access-teacher-head");
   head.append(el("strong","",teacher.name||"مستخدم"),el("small","",(isCustom?"مشرف/زائر":String(teacher.role||"teacher"))+" • #"+String(teacher.id)));
   card.append(head);
   const controls=el("div","ap-access-controls");
   const makeToggle=(label,key,checked)=>{
    const wrap=el("label","ap-access-toggle"),input=document.createElement("input");
    input.type="checkbox";input.checked=checked===true;input.dataset.permission=key;
    wrap.append(input,el("span","",label));controls.append(wrap);return input;
   };
   const view=makeToggle(isCustom?"السماح بالاطلاع الإشرافي":"الاطلاع","can_view",
    isCustom?teacher.is_supervisor===true&&teacher.can_view===true:teacher.can_view);
   if(isCustom){
    const classWrap=el("div","ap-access-subjects");
    classWrap.append(el("label","","الصفوف والشعب المصرح بها"));
    const classSelect=el("select","");classSelect.multiple=true;classSelect.dataset.scope="classes";
    classSelect.size=Math.min(8,Math.max(3,schoolClasses.length));
    const allowedClasses=new Set(Array.isArray(teacher.allowed_class_names)?teacher.allowed_class_names:[]);
    for(const name of schoolClasses){const choice=option(name,name);choice.selected=allowedClasses.has(name);classSelect.append(choice);}
    classWrap.append(classSelect);
    const subjectWrap=el("div","ap-access-subjects");
    subjectWrap.append(el("label","","المواد المصرح بالاطلاع عليها"));
    const subjectSelect=el("select","");subjectSelect.multiple=true;subjectSelect.dataset.scope="subjects";
    subjectSelect.size=Math.min(8,Math.max(3,subjects.length));
    const allowedSubjects=new Set(Array.isArray(teacher.allowed_subject_names)?teacher.allowed_subject_names:[]);
    for(const subject of subjects){const choice=option(subject.name,subject.name);choice.selected=allowedSubjects.has(subject.name);subjectSelect.append(choice);}
    subjectWrap.append(subjectSelect);
    const note=el("small","ap-review-muted","صلاحية المشرف قراءة فقط. يقتصر الاطلاع والتقارير على تقاطع الشعب والمواد المختارة، ولا يمكنه الاستيراد أو الاعتماد أو تعديل الخطط.");
    card.append(controls,classWrap,subjectWrap,note);
    const sync=()=>{classSelect.disabled=!view.checked;subjectSelect.disabled=!view.checked;};
    view.addEventListener("change",sync);sync();
    const save=el("button","ap-primary ap-access-save","حفظ نطاق المشرف "+String(teacher.name||""));save.type="button";
    save.addEventListener("click",async()=>{
     const selectedClasses=[...classSelect.selectedOptions].map(o=>o.value);
     const selectedSubjects=[...subjectSelect.selectedOptions].map(o=>o.value);
     if(view.checked&&(!selectedClasses.length||!selectedSubjects.length)){
      alert("حدد شعبة واحدة على الأقل ومادة واحدة على الأقل للمشرف.");return;
     }
     const selectedPairs=view.checked?selectedClasses.flatMap(className=>selectedSubjects.map(subjectName=>className+"\u001f"+subjectName)):[];
     save.disabled=true;
     try{
      await academicRequest("teacher_access_update",{
       teacher_id:Number(teacher.id),can_view:view.checked,can_import:false,can_approve:false,
       is_subject_leader:false,is_supervisor:view.checked,
       allowed_subject_names:view.checked?selectedSubjects:[],
       allowed_class_names:view.checked?selectedClasses:[],
       allowed_class_subjects:selectedPairs
      });
      await loadAcademicAccess();
     }catch(error){alert(error?.message||"تعذر حفظ نطاق المشرف.");}
     finally{save.disabled=false;}
    });
    card.append(save);list.append(card);
    continue;
   }
   const canImport=makeToggle("استيراد النتائج","can_import",teacher.can_import);
   const canApprove=makeToggle("اعتماد النتائج","can_approve",teacher.can_approve);
   const leader=makeToggle("معلم أول","is_subject_leader",teacher.is_subject_leader);
   const subjectWrap=el("div","ap-access-subjects");subjectWrap.append(el("label","","المواد التي يشرف عليها المعلم الأول"));
   const subjectSelect=el("select","");subjectSelect.multiple=true;subjectSelect.dataset.scope="teacher-subjects";
   subjectSelect.size=Math.min(7,Math.max(3,subjects.length));
   const allowed=new Set(Array.isArray(teacher.allowed_subject_names)?teacher.allowed_subject_names:[]);
   for(const subject of subjects){const choice=option(subject.name,subject.name);choice.selected=allowed.has(subject.name);subjectSelect.append(choice);}
   subjectWrap.append(subjectSelect);
   const note=el("small","ap-review-muted","عند تفعيل «معلم أول» تُتاح له شعب المدرسة كافة في المواد المحددة فقط.");
   subjectWrap.append(note);card.append(controls,subjectWrap);
   const save=el("button","ap-primary ap-access-save","حفظ صلاحيات "+String(teacher.name||"المعلم"));save.type="button";
   const syncDisabled=()=>{const enabled=view.checked;if(!enabled){canImport.checked=false;canApprove.checked=false;leader.checked=false;}
    canImport.disabled=!enabled;canApprove.disabled=!enabled;leader.disabled=!enabled;subjectSelect.disabled=!enabled||!leader.checked;};
   view.addEventListener("change",()=>{if(!view.checked){canImport.checked=false;canApprove.checked=false;leader.checked=false;}syncDisabled();});
   leader.addEventListener("change",syncDisabled);syncDisabled();
   save.addEventListener("click",async()=>{
    const selectedSubjects=[...subjectSelect.selectedOptions].map(o=>o.value);
    if(leader.checked&&!selectedSubjects.length){alert("حدد مادة واحدة على الأقل للمعلم الأول.");return;}
    if((canImport.checked||canApprove.checked)&&!view.checked){alert("صلاحية الاستيراد أو الاعتماد تتطلب الاطلاع.");return;}
    save.disabled=true;
    try{
     await academicRequest("teacher_access_update",{
      teacher_id:Number(teacher.id),can_view:view.checked,
      can_import:view.checked&&canImport.checked,can_approve:view.checked&&canApprove.checked,
      is_subject_leader:view.checked&&leader.checked,is_supervisor:false,
      allowed_subject_names:leader.checked?selectedSubjects:[],
      allowed_class_names:[],allowed_class_subjects:[]
     });
     await loadAcademicAccess();
    }catch(error){alert(error?.message||"تعذر حفظ صلاحيات المعلم.");}
    finally{save.disabled=false;}
   });
   card.append(save);list.append(card);
  }
 }catch(error){list.replaceChildren(el("p","ap-review-error",error?.message||"تعذر تحميل صلاحيات المعلمين والمشرفين."));}
}

function renderImportsList(){
 const list=$("importsList");list.replaceChildren();
 if(!lastImports.length){
  const empty=document.createElement("div");empty.className="ap-file-card";
  empty.textContent="لا توجد استيرادات محفوظة لهذه الفترة.";
  list.append(empty);return;
 }
 for(const item of lastImports){
  const card=document.createElement("article");card.className="ap-file-card";
  const head=document.createElement("div");head.className="ap-file-head";
  const title=document.createElement("div");title.className="ap-file-name";
  title.textContent=String(item.subject_name||"المادة")+" • "+String(item.class_name||"");
  const meta=document.createElement("div");meta.className="ap-file-meta";
  meta.textContent=[item.file_name,item.sheet_name,count(Number(item.row_count)||0)+" سجل",
   item.status==="approved"?"معتمد":item.status==="superseded"?"نسخة سابقة محفوظة":item.status==="review"?"قيد المراجعة":"قيد المعالجة"].filter(Boolean).join(" • ");
  const details=document.createElement("button");details.type="button";details.className="ap-secondary";details.textContent="مراجعة";
  details.addEventListener("click",()=>void openImportReview(item));
  const box=document.createElement("div");box.append(title,meta);
  head.append(box,details);card.append(head);
  const badges=document.createElement("div");badges.className="ap-import-meta";
  for(const [label,value] of [["مطابق",item.matched_count],["ملتبس",item.ambiguous_count],["غير مربوط",item.unmatched_count]]){
   const badge=document.createElement("span");badge.className="ap-import-state";
   badge.textContent=label+": "+count(Number(value)||0);badges.append(badge);
  }
  const teacher=document.createElement("span");teacher.className="ap-import-state ap-import-state-warn";
  teacher.textContent="إسناد المعلم: "+String(item.teacher_assignment_status||"بانتظار التوثيق");
  badges.append(teacher);card.append(badges);list.append(card);
 }
}
async function loadGradeScale(force=false){
 if(!canManageAcademicWorkspace()||!liveBootstrap||$("gradeScalePanel").hidden)return;
 const periodId=$("academicTerm").value,target=currentGradeScaleTarget();
 if(!periodId||!target.grade||!target.stageLabel)return;
 if(target.scope==="class_subject"&&!target.className)return;
 if(target.scope!=="grade_wide"&&!target.subjectId)return;
 const key=[periodId,target.grade,target.scope,target.className,target.subjectId].join("|");
 if(!force&&lastGradeScaleKey===key)return;
 if(gradeScaleRequest?.key===key)return gradeScaleRequest.promise;
 $("gradeScaleStatus").textContent="جاري قراءة المعيار الرسمي المحفوظ…";
 const promise=(async()=>{
  const fields={pass:$("scalePassMark"),A:$("scaleGradeA"),B:$("scaleGradeB"),C:$("scaleGradeC"),D:$("scaleGradeD")};
  Object.values(fields).forEach(field=>field.value="");
  try{
   const data=await academicRequest("grade_scale",{mode:"read",period_id:periodId,
    class_name:target.className||null,subject_id:target.subjectId||null,stage_label:target.stageLabel});
   const t=currentGradeScaleTarget();
   if(key!==[$("academicTerm").value,t.grade,t.scope,t.className,t.subjectId].join("|")||gradeScaleRequest?.promise!==promise)return;
   const scale=data.grade_scale;
   if(!scale){
    lastGradeScaleKey=key;
    $("gradeScaleStatus").textContent="لا يوجد معيار محفوظ لهذا النطاق. أدخل القيم الرسمية المعتمدة فقط.";
    return;
   }
   fields.pass.value=scale.pass_mark??"";
   for(const [label,fieldKey] of [["أ","A"],["ب","B"],["ج","C"],["د","D"]]){
    const band=(scale.grade_definitions||[]).find(item=>item.label===label);
    if(band)fields[fieldKey].value=band.min??"";
   }
   lastGradeScaleKey=key;
   const actualScope=scale.class_name
    ?"شعبة "+scale.class_name+" + مادة"
    :scale.subject_id
     ?"المادة المحددة لجميع شعب الصف"
     :"الصف كاملاً";
   $("gradeScaleStatus").textContent="معيار فعال من نطاق: "+actualScope+" • الإصدار "+String(scale.version||"—")+
    ". ستُحفظ هذه النسخة مع كل استيراد.";
  }catch(error){
   if(gradeScaleRequest?.promise===promise)$("gradeScaleStatus").textContent=error?.message||"تعذر قراءة المعيار.";
  }
 })();
 gradeScaleRequest={key,promise};
 try{await promise;}finally{if(gradeScaleRequest?.promise===promise)gradeScaleRequest=null;}
}
function renderGradeScaleCoverage(data){
 const summary=$("gradeScaleCoverageSummary"),list=$("gradeScaleCoverageList");
 summary.replaceChildren();list.replaceChildren();
 const coverage=data?.coverage;
 if(!coverage){$("gradeScaleCoverageStatus").textContent="تعذر قراءة بيانات التغطية.";return;}
 const metrics=[
  ["المواد والشعب المطلوبة",coverage.expected_pair_count],
  ["المغطاة بمعيار",coverage.covered_pair_count],
  ["تحتاج إلى معيار",coverage.missing_pair_count],
  ["أسماء تحتاج إلى مطابقة",coverage.unmapped_pair_count]
 ];
 for(const [label,value] of metrics){
  const card=document.createElement("div");card.className="ap-scale-coverage-metric";
  const strong=document.createElement("strong");strong.textContent=count(Number(value)||0);
  const caption=document.createElement("span");caption.textContent=label;
  card.append(strong,caption);summary.append(card);
 }
 const statusText=coverage.status==="complete"&&Number(coverage.unmapped_pair_count||0)===0
  ?"التغطية مكتملة لجميع المواد والشعب الظاهرة في الجدول."
  :coverage.status==="timetable_missing"||coverage.status==="no_classes"||coverage.status==="no_required_pairs"
   ?"لم تتوفر مواد تدريس قابلة للاستخراج من نسخة الجدول لهذه الفترة والصف."
   :coverage.status==="timetable_truncated"
    ?"تجاوزت نسخة الجدول الحد الآمن للقراءة؛ راجع النتيجة قبل اعتبار التغطية مكتملة."
    :"توجد مواد أو شعب تحتاج إلى استكمال المعايير أو مراجعة ربط اسم المادة.";
 $("gradeScaleCoverageStatus").textContent=statusText+
  (Number(coverage.classes_without_timetable||0)?" • شعب بلا نسخة جدول: "+count(coverage.classes_without_timetable):"");
 for(const subject of(Array.isArray(coverage.subjects)?coverage.subjects:[])){
  const row=document.createElement("article");row.className="ap-scale-coverage-row";
  const name=document.createElement("strong");name.textContent=subject.subject_name||"مادة غير معروفة";
  const progress=document.createElement("span");
  progress.textContent=count(Number(subject.covered_class_count)||0)+" من "+count(Number(subject.required_class_count)||0)+" شعبة مغطاة";
  const badge=document.createElement("span");
  const unmapped=Number(subject.unmapped_class_count||0)>0;
  const complete=Number(subject.missing_class_count||0)===0;
  badge.className="ap-scale-coverage-status"+(unmapped?" is-unmapped":complete?"":" is-missing");
  badge.textContent=unmapped?"تحتاج مطابقة":complete?"مكتمل":"معيار ناقص";
  row.append(name,progress,badge);list.append(row);
 }
 const savedList=$("gradeScaleConfiguredList");
 savedList?.replaceChildren();
 const catalogue=new Map((Array.isArray(coverage.subject_catalogue)?coverage.subject_catalogue:[]).map(item=>[String(item.id),String(item.name)]));
 const savedScales=Array.isArray(coverage.configured_scales)?coverage.configured_scales:[];
 if(savedList){
  if(!savedScales.length){
   const empty=document.createElement("div");empty.className="ap-scale-coverage-empty";
   empty.textContent="لا توجد معايير محفوظة لهذا الصف والفترة.";
   savedList.append(empty);
  }
  for(const scale of savedScales){
   const row=document.createElement("article");row.className="ap-scale-coverage-row ap-scale-configured-row";
   const name=document.createElement("strong");
   const subjectName=scale.subject_id?catalogue.get(String(scale.subject_id))||"مادة غير معروفة":"";
   name.textContent=scale.class_name
    ?"الشعبة "+scale.class_name+" — "+subjectName
    :scale.subject_id
     ?subjectName+" — جميع شعب الصف"
     :"جميع المواد والشعب في الصف";
   const meta=document.createElement("span");
   meta.textContent="إصدار "+String(scale.version||"—")+" • نجاح "+String(scale.pass_mark??"—")+"%";
   const edit=document.createElement("button");edit.type="button";edit.className="ap-secondary";
   edit.textContent="فتح المعيار";
   edit.addEventListener("click",()=>{
    $("gradeScaleScope").value=scale.class_name?"class_subject":scale.subject_id?"grade_subject":"grade_wide";
    $("gradeScaleGrade").value=String(coverage.grade);
    populateGradeScaleClassChoices(String(scale.class_name||""));
    if(scale.subject_id)$("gradeScaleSubject").value=String(scale.subject_id);
    updateGradeScaleScopeControls();lastGradeScaleKey="";
    void loadGradeScale(true);
    $("gradeScalePanel").scrollIntoView({behavior:"smooth",block:"start"});
   });
   row.append(name,meta,edit);savedList.append(row);
  }
 }
 const missing=Array.isArray(coverage.missing_pairs)?coverage.missing_pairs:[];
 const unmapped=Array.isArray(coverage.unmapped_pairs)?coverage.unmapped_pairs:[];
 if(missing.length){
  const box=document.createElement("div");box.className="ap-scale-coverage-empty";
  const title=document.createElement("strong");title.textContent="أمثلة على مواد وشعب ينقصها معيار";
  const items=document.createElement("ul");
  for(const item of missing.slice(0,30)){const li=document.createElement("li");li.textContent=String(item.subject_name||"مادة")+" — "+String(item.class_name||"شعبة");items.append(li);}
  box.append(title,items);
  if(coverage.missing_pairs_truncated){const note=document.createElement("p");note.textContent="عُرضت أول 30 حالة فقط؛ العدد الإجمالي ظاهر في المؤشرات.";box.append(note);}
  list.append(box);
 }
 if(unmapped.length){
  const box=document.createElement("div");box.className="ap-scale-coverage-empty";
  const title=document.createElement("strong");title.textContent="أسماء مواد لا تطابق دليل المواد الحالي";
  const items=document.createElement("ul");
  for(const item of unmapped.slice(0,30)){const li=document.createElement("li");li.textContent=String(item.timetable_subject||"غير معروف")+" — "+String(item.class_name||"شعبة");items.append(li);}
  box.append(title,items);
  if(coverage.unmapped_pairs_truncated){const note=document.createElement("p");note.textContent="عُرضت أول 30 حالة فقط؛ راجع دليل المواد والأسماء البديلة.";box.append(note);}
  list.append(box);
 }
 if(!coverage.expected_pair_count&&!coverage.classes_without_timetable){
  const empty=document.createElement("div");empty.className="ap-scale-coverage-empty";
  empty.textContent="لم تُستخرج مواد تدريس مطلوبة من نسخة الجدول المحددة لهذه الفترة.";
  list.append(empty);
 }
}
function resetGradeScaleCoverage(){
 lastGradeScaleCoverageKey="";gradeScaleCoverageRequest=null;
 $("gradeScaleCoverageSummary").replaceChildren();$("gradeScaleCoverageList").replaceChildren();$("gradeScaleConfiguredList").replaceChildren();
 $("gradeScaleCoverageStatus").textContent="اختر الصف ثم حدّث التغطية لقراءة المعايير عند الحاجة.";
}
async function loadGradeScaleCoverage(force=false){
 if(!canManageAcademicWorkspace()||!liveBootstrap||$("gradeScalePanel").hidden)return;
 const periodId=$("academicTerm").value,grade=Number($("gradeScaleGrade").value);
 if(!periodId||![9,10,11,12].includes(grade))return;
 const key=[periodId,grade].join("|");
 if(!force&&lastGradeScaleCoverageKey===key)return;
 if(gradeScaleCoverageRequest?.key===key)return gradeScaleCoverageRequest.promise;
 $("gradeScaleCoverageStatus").textContent="جاري فحص نسخة الجدول والمعايير الفعالة…";
 const promise=(async()=>{
  try{
   const data=await academicRequest("grade_scale_coverage",{period_id:periodId,grade});
   if(key!==[$("academicTerm").value,Number($("gradeScaleGrade").value)].join("|")||gradeScaleCoverageRequest?.promise!==promise)return;
   renderGradeScaleCoverage(data);lastGradeScaleCoverageKey=key;
  }catch(error){if(gradeScaleCoverageRequest?.promise===promise)$("gradeScaleCoverageStatus").textContent=error?.message||"تعذر فحص تغطية المعايير.";}
 })();
 gradeScaleCoverageRequest={key,promise};
 try{await promise;}finally{if(gradeScaleCoverageRequest?.promise===promise)gradeScaleCoverageRequest=null;}
}
async function saveGradeScale(){
 if(busy||!canManageAcademicWorkspace())return;
 const periodId=$("academicTerm").value,target=currentGradeScaleTarget();
 if(!periodId||!target.stageLabel||(target.scope==="class_subject"&&!target.className)||
    (target.scope!=="grade_wide"&&!target.subjectId)){
  $("gradeScaleStatus").textContent="حدد الفترة والصف ونطاق المادة والشعبة حسب نوع المعيار.";return;
 }
 const inputs=[$("scalePassMark"),$("scaleGradeA"),$("scaleGradeB"),$("scaleGradeC"),$("scaleGradeD")];
 if(inputs.some(input=>String(input.value||"").trim()==="")){
  $("gradeScaleStatus").textContent="أدخل حد النجاح وحدود التقديرات الخمسة قبل الحفظ.";return;
 }
 const [passRaw,aRaw,bRaw,cRaw,dRaw]=inputs.map(input=>Number(input.value));
 const pass=passRaw,a=aRaw,b=bRaw,cVal=cRaw,d=dRaw;
 if([pass,a,b,cVal,d].some(v=>!Number.isFinite(v))||!(a>b&&b>cVal&&cVal>d&&d>0&&a<=100&&pass>=0&&pass<=100)){
  $("gradeScaleStatus").textContent="تحقق من الحدود: أ ثم ب ثم ج ثم د، وجميعها بين 0 و100.";return;
 }
 const definitions=[
  {label:"أ",min:a,max:100},{label:"ب",min:b,max:Number((a-.001).toFixed(3))},
  {label:"ج",min:cVal,max:Number((b-.001).toFixed(3))},
  {label:"د",min:d,max:Number((cVal-.001).toFixed(3))},
  {label:"هـ",min:0,max:Number((d-.001).toFixed(3))}
 ];
 if(definitions.some(x=>x.max<x.min)){$("gradeScaleStatus").textContent="حدود التقديرات متداخلة.";return;}
 saveGradeScaleButton.disabled=true;
 try{
  const data=await academicRequest("grade_scale",{period_id:periodId,class_name:target.className||null,subject_id:target.subjectId||null,
   stage_label:target.stageLabel,pass_mark:pass,grade_definitions:definitions,
   excluded_statuses:["غائب","منقول","معفى","منسحب","محروم","غير معروف"]});
  const savedScope=target.scope==="grade_wide"?"الصف كاملاً":target.scope==="grade_subject"?"المادة في جميع شعب الصف":"المادة في الشعبة المحددة";
  const savedVersion=String(data.grade_scale?.version||"—");
  lastGradeScaleKey="";lastGradeScaleCoverageKey="";
  await loadGradeScale(true);await loadGradeScaleCoverage(true);
  $("gradeScaleStatus").textContent="تم حفظ معيار "+savedScope+" • الإصدار "+savedVersion+
   ". حفظ المعيار ينشئ إصداراً جديداً ولا يغير معايير أو نتائج الاستيرادات السابقة.";
 }catch(error){$("gradeScaleStatus").textContent=error?.message||"تعذر حفظ المعيار.";}
 finally{saveGradeScaleButton.disabled=false;}
}

stageButton?.addEventListener("click",()=>void stageFiles());
saveGradeScaleButton?.addEventListener("click",()=>void saveGradeScale());
$("gradeScaleScope")?.addEventListener("change",()=>{updateGradeScaleScopeControls();void loadGradeScale(true);});
$("gradeScaleGrade")?.addEventListener("change",()=>{populateGradeScaleClassChoices();lastGradeScaleKey="";void loadGradeScale(true);void loadGradeScaleCoverage(true);});
$("gradeScaleClass")?.addEventListener("change",()=>void loadGradeScale(true));
$("gradeScaleSubject")?.addEventListener("change",()=>void loadGradeScale(true));
$("refreshGradeScaleCoverage")?.addEventListener("click",()=>void loadGradeScaleCoverage(true));
$("apNavCriteria")?.addEventListener("click",()=>void loadGradeScaleCoverage());
refreshImportsButton?.addEventListener("click",()=>void loadImports(true));
$("loadAcademicAccess")?.addEventListener("click",()=>void loadAcademicAccess());
$("addAcademicSubject")?.addEventListener("click",()=>void createAcademicSubject());
$("syncSubjectsFromTimetable")?.addEventListener("click",()=>void syncSubjectsFromTimetable());
$("loadPeriodAnalytics")?.addEventListener("click",()=>void loadPeriodAnalytics(true));
$("loadGradeToppers")?.addEventListener("click",()=>void loadGradeToppers(false));
$("loadMoreGradeToppers")?.addEventListener("click",()=>void loadGradeToppers(true));
$("topperGrade")?.addEventListener("change",()=>{setupTopperScope(liveBootstrap);clearGradeToppers();});
$("topperClass")?.addEventListener("change",clearGradeToppers);
$("printTopperCertificate")?.addEventListener("click",printTopperCertificate);
$("loadSubjectMeritStudents")?.addEventListener("click",()=>void loadSubjectMeritCandidates());
$("subjectCertificatePeriod")?.addEventListener("change",()=>clearSubjectMerits("تغيرت الفترة؛ حمّل الطلاب المستحقين من جديد."));
$("subjectCertificatePair")?.addEventListener("change",()=>clearSubjectMerits("تغيرت الشعبة أو المادة؛ حمّل الطلاب المستحقين من جديد."));
$("subjectMeritStudent")?.addEventListener("change",()=>{$("previewSubjectCertificate").disabled=!subjectMeritRows.has(String($("subjectMeritStudent").value||""));});
$("previewSubjectCertificate")?.addEventListener("click",previewSubjectMeritCertificate);
$("exportSubjectCertificatesPDF")?.addEventListener("click",()=>void exportSubjectMeritCertificatesPDF());
$("subjectMeritSearch")?.addEventListener("input",()=>{const q=$("subjectMeritSearch").value.trim().toLocaleLowerCase("ar");for(const item of $("subjectMeritStudent").options){item.hidden=Boolean(q)&&!item.textContent.toLocaleLowerCase("ar").includes(q);}});

$("closeTopperCertificate")?.addEventListener("click",closeTopperCertificate);
$("loadPeriodComparison")?.addEventListener("click",()=>void loadPeriodComparison(true));
$("planScopeType")?.addEventListener("change",populatePlanScopeKeys);
$("savePlanDraft")?.addEventListener("click",()=>void saveImprovementPlan());
$("loadImprovementPlans")?.addEventListener("click",()=>void loadImprovementPlans(true));
$("reportType")?.addEventListener("change",onReportTypeChange);
$("reportScopeType")?.addEventListener("change",()=>{populateReportScopeKeys();invalidateAcademicReport();});
$("reportScopeKey")?.addEventListener("change",()=>{if($("reportType").value==="component_marks")populateComponentMarksSubjects();invalidateAcademicReport();});
$("reportMarksSubject")?.addEventListener("change",invalidateAcademicReport);
$("comparisonPeriodA")?.addEventListener("change",invalidateAcademicReport);
$("comparisonPeriodB")?.addEventListener("change",invalidateAcademicReport);
$("generateAcademicReport")?.addEventListener("click",()=>void generateAcademicReport());
$("saveAcademicReport")?.addEventListener("click",()=>void saveAcademicReport());
$("loadAcademicReportArchive")?.addEventListener("click",()=>void loadReportArchive(true));
$("printAcademicReport")?.addEventListener("click",printAcademicReport);
$("wordAcademicReport")?.addEventListener("click",downloadAcademicWord);
$("excelAcademicReport")?.addEventListener("click",downloadAcademicXlsx);

$("searchStudent")?.addEventListener("click",submitStudentSearch);
$("historyQuery")?.addEventListener("input",queueStudentSearch);
$("historyClass")?.addEventListener("change",queueStudentSearch);
$("historyQuery")?.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();submitStudentSearch();}});
$("loadMoreHistory")?.addEventListener("click",()=>{if(selectedHistoryStudentId!=null&&historyNextOffset!=null){historyOffset=historyNextOffset;void loadStudentTimeline(selectedHistoryStudentId,null,true);}});
$("includePreviousVersions")?.addEventListener("change",()=>{if(selectedHistoryStudentId!=null)void loadStudentTimeline(selectedHistoryStudentId);});
const academicSidebar=$("apSidebar"),academicSidebarBackdrop=$("apSidebarBackdrop"),academicSidebarToggle=$("apSidebarToggle");
function setAcademicSidebarOpen(open){
 const wasOpen=academicSidebar?.classList.contains("is-open")===true;
 const next=Boolean(open);
 academicSidebar?.classList.toggle("is-open",next);
 if(academicSidebarBackdrop)academicSidebarBackdrop.hidden=!next;
 document.body.classList.toggle("ap-sidebar-open",next);
 academicSidebarToggle?.setAttribute("aria-expanded",String(next));
 academicSidebarToggle?.setAttribute("aria-label",next?"القائمة مفتوحة — إغلاق":"فتح القائمة");
 academicSidebarToggle?.setAttribute("title",next?"إغلاق القائمة":"فتح القائمة");
 if(next){
  const firstLink=academicSidebar?.querySelector(".ap-side-link:not([hidden])");
  firstLink?.focus({preventScroll:true});
 }else if(wasOpen){
  academicSidebarToggle?.focus({preventScroll:true});
 }
}
academicSidebarToggle?.addEventListener("click",()=>setAcademicSidebarOpen(!academicSidebar?.classList.contains("is-open")));
academicSidebarBackdrop?.addEventListener("click",()=>setAcademicSidebarOpen(false));
document.addEventListener("keydown",event=>{
 if(event.key==="Escape"&&academicSidebar?.classList.contains("is-open"))setAcademicSidebarOpen(false);
});
window.addEventListener("resize",()=>{
 if(window.innerWidth>1100&&academicSidebar?.classList.contains("is-open"))setAcademicSidebarOpen(false);
});

document.querySelectorAll("#apWorkspaceNav .nav-pill,.mob-bar .mob-item").forEach(link=>link.addEventListener("click",()=>{
 const href=link.getAttribute("href");
 document.querySelectorAll("#apWorkspaceNav .nav-pill,.mob-bar .mob-item").forEach(item=>{
  const active=item.getAttribute("href")===href;
  item.classList.toggle("active",active);
  if(active)item.setAttribute("aria-current","location");else item.removeAttribute("aria-current");
 });
}));
document.querySelectorAll(".ap-side-link").forEach(link=>link.addEventListener("click",()=>{
 document.querySelectorAll(".ap-side-link").forEach(item=>{item.classList.remove("is-active");item.removeAttribute("aria-current");});
 link.classList.add("is-active");link.setAttribute("aria-current","location");
 if(academicSidebar?.classList.contains("is-open"))setAcademicSidebarOpen(false);
}));
const state={certConfig:{ministry:"وزارة التعليم",school:"مدرسة أبو دجانة الأنصاري للبنين (9–12)",principal:""},printDateISO:"",printArchive:[]};
function localDateISO(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");}
function loadState(){
 try{const v=JSON.parse(localStorage.getItem("abuDujana_academic_certificate_v1")||"null");if(!v||typeof v!=="object")return;
  const c=v.certConfig&&typeof v.certConfig==="object"?v.certConfig:{};
  state.certConfig={ministry:String(c.ministry??state.certConfig.ministry).slice(0,160),school:String(c.school??state.certConfig.school).slice(0,200),principal:String(c.principal??"").slice(0,160)};
  if(typeof v.printDateISO==="string"&&(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v.printDateISO)||v.printDateISO===""))state.printDateISO=v.printDateISO;
  state.printArchive=Array.isArray(v.printArchive)?v.printArchive.slice(0,40).filter(x=>x&&typeof x==="object").map(x=>({printed_at:String(x.printed_at||""),count:Math.max(0,Number(x.count)||0),scope:String(x.scope||"").slice(0,240),file_name:String(x.file_name||"").slice(0,200)})):[];
 }catch(e){state.printArchive=[];}
}
function saveState(){
 try{localStorage.setItem("abuDujana_academic_certificate_v1",JSON.stringify({version:1,certConfig:state.certConfig,printDateISO:state.printDateISO,printArchive:state.printArchive.slice(0,40)}));return true;}catch(e){return false;}
}
function renderCertificateSettings(){
 for(const [id,key] of Object.entries({certMinistrySetting:"ministry",certSchoolSetting:"school",certPrincipalSetting:"principal"})){const x=$(id);if(x)x.value=state.certConfig[key];}
 const d=$("printDatePicker");if(d)d.value=state.printDateISO;
 $("certMinistryTxt").textContent=state.certConfig.ministry;$("certSchoolTxt").textContent=state.certConfig.school;$("certPrincipalTxt").textContent=state.certConfig.principal;
 renderPrintArchive();
}
function bindCertificateControls(){
 $("certMinistrySetting")?.addEventListener("input",e=>{state.certConfig.ministry=String(e.target.value||"").slice(0,160);saveState();$("certMinistryTxt").textContent=state.certConfig.ministry||"وزارة التعليم";});
 $("certSchoolSetting")?.addEventListener("input",e=>{state.certConfig.school=String(e.target.value||"").slice(0,200);saveState();$("certSchoolTxt").textContent=state.certConfig.school||"مدرسة أبو دجانة الأنصاري للبنين (9–12)";});
 $("certPrincipalSetting")?.addEventListener("input",e=>{state.certConfig.principal=String(e.target.value||"").slice(0,160);saveState();$("certPrincipalTxt").textContent=state.certConfig.principal;});
 $("printDatePicker")?.addEventListener("input",e=>{const v=String(e.target.value||"");state.printDateISO=/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v)?v:"";saveState();const date=state.printDateISO?"تحريراً في "+formatIsoDateAr(state.printDateISO):"";$("cDate").textContent=date;$("cDate").hidden=!date;});
 $("clearArchiveBtn")?.addEventListener("click",()=>{state.printArchive=[];saveState();renderPrintArchive();});
 $("selTop20Btn")?.addEventListener("click",selectTopTwenty);$("selAllBtn")?.addEventListener("click",()=>void selectAllGradeToppers());$("selManualBtn")?.addEventListener("click",setManualTopperSelection);$("selClearBtn")?.addEventListener("click",clearTopperSelection);
 $("exportTopperCertificatesPDF")?.addEventListener("click",()=>void exportTopperCertificatesPDF());$("exportCurrentCertificatePDF")?.addEventListener("click",exportCurrentTopperCertificate);
 $("gradeToppersTable")?.addEventListener("change",e=>{const x=e.target;
  if(x?.id==="chkHeaderAll"){for(const id of topperRowsById.keys()){if(x.checked)selectedTopperIds.add(id);else selectedTopperIds.delete(id);}topperSelectionMode="manual";$("gradeToppersTable").querySelectorAll(".ap-topper-select").forEach(n=>n.checked=x.checked);renderTopperSelectionState();return;}
  if(x?.classList?.contains("ap-topper-select")){const id=String(x.dataset.studentId);if(x.checked)selectedTopperIds.add(id);else selectedTopperIds.delete(id);topperSelectionMode="manual";renderTopperSelectionState();}
 });
 $("academicTerm")?.addEventListener("change",()=>{clearGradeToppers();resetExecutiveCommandCenter("اختر الفترة وحمّل تحليلها الفعلي لإتاحة التقرير التنفيذي.");});
 $("analyticsClass")?.addEventListener("change",()=>resetExecutiveCommandCenter("تغيّر نطاق التحليل؛ حمّل النتائج من جديد قبل التصدير."));
 $("exportExecutivePDF")?.addEventListener("click",()=>void exportExecutivePDF());
 $("drillModalClose")?.addEventListener("click",()=>{if($("drillModal")?.open)$("drillModal").close();else $("drillModal")?.removeAttribute("open");});
}
loadState();bindCertificateControls();renderCertificateSettings();
button.addEventListener("click",processFiles);updateSelection();void loadAcademicBootstrap();


// Component uploads are isolated from the legacy total-score importer.
let componentDrafts=[],componentBusy=false,componentPeriod="";
const componentIds=["componentContinuous","componentFinal","componentFull"].filter(id=>$(id));
function componentReset(){
 componentDrafts=[];componentPeriod="";$("componentPreview").replaceChildren();$("componentSave").disabled=true;
}
for(const id of componentIds)$(id).addEventListener("change",componentReset);
$("academicTerm").addEventListener("change",()=>{componentReset();$("componentArchive").replaceChildren();});
function componentLock(value){
 componentBusy=value;
 for(const id of [...componentIds,"componentRead","componentRefresh"])$(id).disabled=value;
 $("componentSave").disabled=value||!componentDrafts.length;
}
$("componentRead").addEventListener("click",async()=>{
 if(componentBusy||!canManageAcademicWorkspace()||liveBootstrap?.capabilities?.can_manage_component_archive!==true)return;
 componentReset();
 const period=$("academicTerm").value;
 const files=componentIds.flatMap((id,index)=>Array.from($(id).files||[]).map(file=>({file,kind:["continuous","final","full"][index]})));
 if(!period||!files.length||files.length>MAX_FILES_PER_BATCH||files.reduce((n,x)=>n+x.file.size,0)>MAX_BATCH_BYTES){
  $("componentStatus").textContent="حدد الفترة واختر من 1 إلى 20 ملفاً (100 MB للدفعة).";return;
 }
 componentLock(true);let worker=null;const keys=new Set();
 try{
  worker=createWorker();
  for(const item of files){
   const line=el("p","",item.file.name+" — ");
   try{
    const parsed=await parseOneFile(worker,item.file,item.kind);
    if(parsed.sheets?.length!==1)throw new Error("COMPONENT_SINGLE_SHEET_REQUIRED");
    const resolved=validateComponent(parsed.sheets[0].portalComponent,item.kind,currentSubjects(),liveBootstrap.scope.classes);
    const key=JSON.stringify([resolved.className,resolved.subjectId,item.kind]);
    if(keys.has(key))throw new Error("COMPONENT_DUPLICATE_SCOPE");
    keys.add(key);componentDrafts.push({...item,resolved});
    line.append(document.createTextNode(resolved.className+" • "+resolved.subjectName+" • "+count(resolved.rows.length)+" سجل"));
   }catch{line.append(document.createTextNode("يحتاج مراجعة النوع أو المادة أو الصف أو الدرجات؛ لن يُحفظ."));}
   $("componentPreview").append(line);
  }
  if(period!==$("academicTerm").value||componentDrafts.length!==files.length)componentDrafts=[];
  componentPeriod=period;
  $("componentStatus").textContent=componentDrafts.length?"راجع التصنيف ثم أكد الحفظ؛ المطابقة النهائية تتم على الخادم.":"لم تُقبل الدفعة كاملة؛ صحح الملفات وأعد المعاينة.";
 }finally{worker?.terminate();componentLock(false);}
});
async function refreshComponentArchive(){
 const period=$("academicTerm").value;
 if(!period||!canManageAcademicWorkspace()||liveBootstrap?.capabilities?.can_manage_component_archive!==true)return;
 const host=$("componentArchive");host.replaceChildren();
 const data=await academicRequest("component_list",{period_id:period});
 if(period!==$("academicTerm").value)return;
 for(const group of summarizeArchivedComponents(data.components||[])){
  const card=el("article","ap-file-card");
  card.append(el("h4","",group.class_name+" • "+group.subject_name));
  card.append(el("p","","نسبة الإتقان في الاختبار النهائي: "+(group.metrics.masteryPct==null?"—":group.metrics.masteryPct+"%")+" • "+group.metrics.masteredCount+"/"+group.metrics.testedCount));
  for(const kind of ["continuous","final","full"]){
   const version=group[kind];if(!version)continue;
   const label=kind==="full"?"درجة كلية من 100":kind==="final"?"الاختبار النهائي":"التقويم المستمر";
   const row=el("div","ap-sheet");row.append(el("span","",label+" • "+version.file_name+" • "+count(version.row_count??version.rows?.length??0)+" درجة"));
   const withdraw=el("button","ap-secondary","إزالة الكشف النشط");withdraw.type="button";
   withdraw.addEventListener("click",async()=>{
    if(componentBusy||period!==$("academicTerm").value)return;
    const reason=prompt("سبب سحب كشف "+label+" فقط ("+group.class_name+" / "+group.subject_name+"):");
    if(!reason||reason.trim().length<5||!confirm("إزالة هذا الكشف من النتائج النشطة؟ سيبقى ملف المصدر والدرجات وسبب السحب محفوظاً في سجل التدقيق."))return;
    componentLock(true);
    try{await academicRequest("component_withdraw",{period_id:period,version_id:version.id,class_name:group.class_name,subject_id:group.subject_id,kind,reason:reason.trim()});periodAnalyticsCache.clear();periodComparisonCache.clear();studentTimelineCache.clear();clearGradeToppers();await refreshComponentArchive();void loadSavedComponentResults();}
    catch(error){$("componentStatus").textContent=error.message;}finally{componentLock(false);}
   });row.append(withdraw);card.append(row);
  }
  host.append(card);
 }
 if(!host.children.length)host.append(el("p","","لا توجد كشوف محفوظة لهذه الفترة."));
}
$("componentRefresh").addEventListener("click",async()=>{
 if(componentBusy)return;componentLock(true);
 try{await refreshComponentArchive();}catch(error){$("componentStatus").textContent=error.message;}finally{componentLock(false);}
});
$("componentSave").addEventListener("click",async()=>{
 if(componentBusy||!canManageAcademicWorkspace()||liveBootstrap?.capabilities?.can_manage_component_archive!==true||!componentDrafts.length||componentPeriod!==$("academicTerm").value)return;
 if(!confirm("حفظ الكشوف المصنفة لهذه الفترة؟ إذا وُجد كشف نشط لنفس الفترة والشعبة والمادة ونوع الدرجة فسيُستبدل بالنسخة الجديدة، مع الاحتفاظ بالنسخة السابقة وملفها وسجل التدقيق."))return;
 componentLock(true);let saved=0;const drafts=[...componentDrafts],period=componentPeriod;
 try{
  for(const {file,kind} of drafts){
   if(period!==$("academicTerm").value)break;
   try{
    const form=new FormData();form.append("payload",JSON.stringify({action:"component_save",period_id:period,kind}));form.append("file",file,file.name);
    const response=await fetch(ACADEMIC_API_URL,{method:"POST",headers:{apikey:ACADEMIC_API_KEY,Authorization:"Bearer "+readAppSessionToken()},body:form,cache:"no-store",credentials:"omit"});
    const data=await response.json();if(!response.ok)throw new Error(data.error||"تعذر الحفظ");saved++;
   }catch(error){$("componentPreview").append(el("p","ap-duplicate",file.name+" — "+error.message));}
  }
  $("componentStatus").textContent="تم قبول "+saved+" من "+drafts.length+" كشوف. راجع أي كشف لم يُحفظ.";
  await refreshComponentArchive();
  if(saved&&period===$("academicTerm").value)void loadSavedComponentResults(drafts[0]?.resolved);
 }catch(error){$("componentStatus").textContent=error.message;if(saved&&period===$("academicTerm").value)void loadSavedComponentResults(drafts[0]?.resolved);}finally{componentDrafts=[];componentLock(false);}
});


// Load the independent archive, not the legacy official-total importer. No polling.
let masteryRequestSerial=0,marksRequestSerial=0;
function showComponentOverview(available,text=""){
 componentResultsAvailable=available;
 const node=$("componentLiveOverview");node.hidden=!available;node.textContent=text;
 renderPeriodOverview();
 if(available&&!$("periodAnalyticsAwaiting").hidden){
  showAwaitingPanel("periodAnalyticsAwaiting",false,awaitingPeriodLabel(),"درجات التقويم والاختبار متاحة أعلاه؛ تحليل النتائج الكلية المعتمدة منفصل.");
 }
}
async function loadLiveComponentMarks(){
 const serial=++marksRequestSerial,period=$("academicTerm").value,key=$("componentLivePair").value;
 const host=$("componentLiveMarks"),status=$("componentLiveMarksStatus");
 host.replaceChildren();status.textContent="";royalClearPair();
 if(!key||!period||liveBootstrap?.capabilities?.can_view_component_marks!==true)return;
 const [className,subject]=JSON.parse(key);
 status.textContent="جارٍ تحميل درجات الشعبة والمادة…";
 try{
  const {marks}=await academicRequest("component_marks",{period_id:period,class_name:className,subject_name:subject});
  if(serial!==marksRequestSerial||period!==$("academicTerm").value||key!==$("componentLivePair").value)return;
  if(!Array.isArray(marks?.rows))throw new Error("تعذر استلام كشف الدرجات.");
  royalTeacherAccept(key,marks);
  if(!marks.rows.length){status.textContent="لا توجد درجات محفوظة لهذه الشعبة والمادة.";return;}
  const fullMode=(marks.sources||[]).some(s=>s.kind==="full");
  const rows=marks.rows,c=rows.filter(r=>r.continuous_score!=null).length,f=rows.filter(r=>r.final_score!=null).length;
  status.textContent=fullMode?count(rows.length)+" طالب • درجة واحدة من 100 — بلا اختبار":count(rows.length)+" طالب • التقويم: "+count(c)+" • الاختبار: "+count(f);
  if(!componentResultsAvailable)showComponentOverview(true,"درجات محفوظة متاحة الآن • النتائج الكلية الرسمية منفصلة.");
  for(const source of marks.sources||[])host.append(el("p","ap-review-muted",(source.kind==="full"?"معلم المادة: ":source.kind==="final"?"معلم الاختبار النهائي: ":"معلم التقويم المستمر: ")+(source.teachers||[]).join("، ")));
  const table=el("table",""),head=el("thead",""),tr=el("tr","");
  for(const label of (fullMode?["الطالب","الدرجة /100","الاختبار النهائي"]:["الطالب","التقويم /40","الاختبار /60","المجموع /100","الإتقان"]))tr.append(el("th","",label));
  head.append(tr);table.append(head);const body=el("tbody","");
  for(const row of rows){
   const line=el("tr","");
   const nameCell=el("td",""),nameButton=el("button","ap-royal-student-link",row.student_name||"—");nameButton.type="button";nameButton.addEventListener("click",()=>royalStudent(row,className,subject,marks.sources));nameCell.append(nameButton);line.append(nameCell);
   for(const value of (fullMode?[row.total_score,"لا ينطبق"]:[row.continuous_score,row.final_score,row.total_score,row.final_mastered==null?"—":row.final_mastered?"متقن":"غير متقن"]))line.append(el("td","",value==null?"—":String(value)));
   body.append(line);
  }
  table.append(body);host.append(table);royalPairChart(rows,className,subject,marks.sources,table);
 }catch(error){if(serial===marksRequestSerial)status.textContent=error.message||"تعذر تحميل الدرجات.";}
}
async function loadSavedComponentResults(preferred){
 if(liveBootstrap?.capabilities?.can_view_component_mastery!==true)return;
 const serial=++masteryRequestSerial,period=$("academicTerm").value,className=$("analyticsClass").value;
 marksRequestSerial++;
 const select=$("componentLivePair"),prior=select.value;
 select.replaceChildren(option("اختر الشعبة والمادة",""));royalExplorerReset();royalTeacherReset();
 $("componentLiveMarks").replaceChildren();$("componentLiveMarksStatus").textContent="";
 showComponentOverview(false);
 $("finalMasteryResults").replaceChildren();$("royalMasterySummary").replaceChildren();$("royalMasterySummary").hidden=true;royalClearPair();
 if(!period)return;
 $("loadFinalMastery").disabled=true;$("finalMasteryStatus").textContent="جارٍ تحميل الدرجات المحفوظة...";
 const current=()=>serial===masteryRequestSerial&&period===$("academicTerm").value&&className===$("analyticsClass").value;
 try{
  const {mastery}=await academicRequest("component_mastery",{period_id:period,class_name:className||null,...(liveBootstrap?.capabilities?.can_view_assessment_unification===true?{include_saved_groups:true}:{})});
  if(!current())return;
  if(!Array.isArray(mastery?.groups))throw new Error("تعذر استلام تحليل الاختبار النهائي.");
  let groups=mastery.saved_groups??mastery.groups;
  if(!mastery.saved_groups&&!groups.length&&canManageAcademicWorkspace()&&liveBootstrap.capabilities.can_manage_component_archive===true){
   const {components}=await academicRequest("component_list",{period_id:period});
   if(!current())return;
   groups=(Array.isArray(components)?components:[]).filter(x=>!className||x.class_name===className);
  }
  if(groups.length)showComponentOverview(true,"درجات محفوظة متاحة الآن • "+(mastery.tested_count?count(mastery.tested_count)+" سجل اختبار نهائي • الإتقان: "+mastery.mastery_pct+"%":"درجات محفوظة بلا اختبار نهائي")+" • لا يلزم اكتمال جميع المواد.");
  $("finalMasteryStatus").textContent=mastery.tested_count?"نسبة الإتقان في الاختبار النهائي: "+mastery.mastery_pct+"% ("+mastery.mastered_count+"/"+mastery.tested_count+")":"لا توجد درجات اختبار نهائي محفوظة في النطاق؛ اختر الشعبة والمادة لعرض التقويم المستمر.";
  royalMasteryCard(mastery);
  for(const group of mastery.groups){
   const row=el("button","ap-sheet ap-royal-group-link");row.type="button";
   row.append(el("strong","",group.class_name+" • "+group.subject_name),el("span","",group.mastery_pct+"% • "+group.mastered_count+"/"+group.tested_count));
   const track=el("div","ap-royal-bar-track"),fill=el("i","");fill.style.width=(royalNumeric(group.mastery_pct,100)??0)+"%";track.append(fill);row.append(track);
   row.addEventListener("click",()=>{const key=JSON.stringify([group.class_name,group.subject_name]);if(select.value!==key){select.value=key;royalSyncExplorer(key);void loadLiveComponentMarks();}$("componentLivePair").scrollIntoView({block:"center",behavior:"smooth"});});
   $("finalMasteryResults").append(row);
  }
  const pairs=new Map(),saved=new Set();
  const add=(cls,sub,isSaved=false)=>{
   if(!cls||!sub||(className&&cls!==className))return;
   const key=JSON.stringify([cls,sub]);if(isSaved)saved.add(key);
   if(!pairs.has(key))pairs.set(key,cls+" • "+sub);
  };
  for(const group of groups)add(group.class_name,group.subject_name,true);
  for(const pair of liveBootstrap.scope?.class_subjects||[]){const [cls,sub]=pair.split("\u001f");add(cls,sub);}
  for(const [key,label] of pairs)select.append(option(label+(saved.has(key)?" — محفوظ":""),key));
  const wanted=preferred?JSON.stringify([preferred.className,preferred.subjectName]):"";
  const auto=pairs.has(wanted)?wanted:pairs.has(prior)?prior:saved.size===1?[...saved][0]:pairs.size===1?[...pairs.keys()][0]:"";
  royalExplorerPopulate(pairs,auto);royalTeacherInit(groups);
  if(auto){select.value=auto;await loadLiveComponentMarks();}
 }catch(error){if(current())$("finalMasteryStatus").textContent=error.message||"تعذر تحميل الدرجات المحفوظة.";}
 finally{if(current())$("loadFinalMastery").disabled=false;}
}
$("componentLivePair").addEventListener("change",()=>{royalSyncExplorer($("componentLivePair").value);void loadLiveComponentMarks();});
$("loadFinalMastery").addEventListener("click",()=>void loadSavedComponentResults());
for(const id of ["academicTerm","academicYearSelect","analyticsClass"])$(id).addEventListener("change",()=>void loadSavedComponentResults());
window.addEventListener("academic:components-updated",event=>void loadSavedComponentResults(event.detail));

// Royal presentation layer: all visual diagnostics use the already-authorized response.
// No new API, persistence, grade mutations or official mastery calculation.
const royalNumeric=(value,max)=>value!==null&&value!==undefined&&value!==""&&Number.isFinite(Number(value))&&Number(value)>=0&&Number(value)<=max?Number(value):null;
const royalPercent=value=>value==null?"—":Number(value).toFixed(1)+"%";
const royalLevels=[{name:"متقن",key:"mastered"},{name:"قريب",key:"near"},{name:"متابعة",key:"follow"},{name:"تدخل",key:"support"}];
function royalLevel(row){
 const f=royalNumeric(row.final_score,60);
 return f===null?null:row.final_mastered===true?"mastered":row.final_mastered===false?(f>=39?"near":f>=30?"follow":"support"):null;
}
function royalMasteryCard(mastery){
 const host=$("royalMasterySummary");host.replaceChildren();host.hidden=true;
 const pct=royalNumeric(mastery?.mastery_pct,100);
 if(!mastery?.tested_count||pct===null)return;
 const ring=el("div","ap-royal-ring");ring.style.setProperty("--royal-pct",pct+"%");
 const inside=el("div","ap-royal-ring-inner");inside.append(el("strong","",royalPercent(pct)),el("span","","الإتقان النهائي"));ring.append(inside);
 const detail=el("div","ap-royal-mastery-copy");detail.append(el("h4","","الإتقان في الاختبار النهائي"),el("p","",count(mastery.mastered_count)+" من "+count(mastery.tested_count)+" سجل اختبار"),el("small","","الحد المعتمد: 45 من 60 • النتائج المتاحة فقط"));
 host.append(ring,detail);host.hidden=false;
}
function royalStudent(row,className,subject,sources){
 const dialog=$("royalStudentDialog"),body=$("royalStudentBody"),history=$("royalStudentHistory");
 $("royalStudentTitle").textContent=row.student_name||"بطاقة الطالب";
 $("royalStudentScope").textContent=className+" • "+subject;
 body.replaceChildren();
 const scores=el("div","ap-royal-score-grid");
 for(const [label,value,max] of ((sources||[]).some(s=>s.kind==="full")?[["الدرجة الكلية — بلا اختبار",row.total_score,100]]:[["التقويم المستمر",row.continuous_score,40],["الاختبار النهائي",row.final_score,60],["المجموع",row.total_score,100]])){
  const card=el("div","ap-royal-score"),number=royalNumeric(value,max);
  card.append(el("span","",label),el("strong","",number===null?"—":number+" / "+max));scores.append(card);
 }
 body.append(scores,el("p","ap-review-muted","الإتقان النهائي: "+(row.final_mastered==null?"غير متاح":row.final_mastered?"متقن":"دون الإتقان")));
 for(const source of sources||[])body.append(el("p","ap-review-muted",(source.kind==="full"?"معلم المادة: ":source.kind==="final"?"معلم الاختبار: ":"معلم التقويم: ")+(source.teachers||[]).join("، ")));
 body.append(el("p","ap-review-muted","بطاقة نتائج للاطلاع — ليست شهادة رسمية. الشهادة الرسمية للأوائل تبقى مرتبطة بالاستحقاق والتغطية المعتمدة."));
 const studentId=Number(row.student_id);
 history.hidden=!Number.isSafeInteger(studentId)||studentId<=0;
 history.onclick=()=>{dialog.close();$("studentHistoryPanel").scrollIntoView({block:"start",behavior:"smooth"});void loadStudentTimeline(studentId,{student_name:row.student_name,class_name:className});};
 royalProfileStart(row,className,subject,sources);
 if(!dialog.open)dialog.showModal();
}
function royalPairChart(rows,className,subject,sources,table){
 const host=$("royalPairAnalysis");host.replaceChildren();host.hidden=false;
 if((sources||[]).some(s=>s.kind==="full")){host.append(el("p","ap-review-muted","هذه المادة درجة واحدة من 100؛ التباين والإتقان في الاختبار النهائي لا ينطبقان."));return;}
 const eligible=rows.filter(r=>royalLevel(r)!==null), paired=rows.map((r,index)=>({row:r,index,c:royalNumeric(r.continuous_score,40),f:royalNumeric(r.final_score,60)})).filter(r=>r.c!==null&&r.f!==null);
 const levels=el("div","ap-royal-levels"),intro=el("div","ap-royal-chart-heading");
 intro.append(el("h4","","مستويات الأداء"),el("p","ap-review-muted","تصنيف متابعة وصفي مقترح؛ الإتقان من النتيجة المعتمدة للنهائي فقط. الدرجات الناقصة مستبعدة."));
 const ribbon=el("div","ap-royal-level-ribbon");ribbon.setAttribute("aria-label","توزيع الطلاب ذوي الاختبار النهائي");
 host.append(intro,ribbon,levels);
 const controls=el("div","ap-royal-filter"),search=el("input",""),reset=el("button","ap-secondary","عرض الكل"),gapButton=el("button","ap-secondary","فجوة 20 نقطة فأكثر"),status=el("span","ap-review-muted");search.type="search";search.placeholder="ابحث في كشف الطلاب";search.setAttribute("aria-label","بحث في كشف الطلاب");reset.type="button";
 let active="",gapOnly=false;
 const gap=r=>{const c=royalNumeric(r.continuous_score,40),f=royalNumeric(r.final_score,60);return c===null||f===null?null:c/40*100-f/60*100;};
 const match=r=>(!active||royalLevel(r)===active)&&(!gapOnly||(gap(r)!==null&&gap(r)>=20))&&String(r.student_name||"").includes(search.value.trim());
 const update=()=>{let n=0;Array.from(table.tBodies[0].rows).forEach((line,i)=>{const visible=match(rows[i]);line.hidden=!visible;if(visible)n++;});for(const point of host.querySelectorAll(".royal-dot"))point.toggleAttribute("hidden",!match(rows[Number(point.dataset.rowIndex)]));status.textContent=count(n)+" من "+count(rows.length)+" طالب";for(const b of levels.querySelectorAll("button"))b.setAttribute("aria-pressed",String(b.dataset.level===active));gapButton.setAttribute("aria-pressed",String(gapOnly));};
 for(const level of royalLevels){const n=eligible.filter(r=>royalLevel(r)===level.key).length,segment=el("span","ap-royal-level-segment "+level.key);segment.style.flexGrow=String(n);segment.title=level.name+" "+count(n);if(n)ribbon.append(segment);const button=el("button","ap-royal-level",null);button.type="button";button.dataset.level=level.key;button.setAttribute("aria-pressed","false");button.append(el("span","",level.name),el("strong","",count(n)),el("small","",eligible.length?royalPercent(n/eligible.length*100):"—"));button.addEventListener("click",()=>{active=active===level.key?"":level.key;update();});levels.append(button);}
 search.addEventListener("input",update);reset.addEventListener("click",()=>{active="";gapOnly=false;search.value="";update();});gapButton.type="button";gapButton.addEventListener("click",()=>{gapOnly=!gapOnly;update();});controls.append(search,gapButton,reset,status);
 const graph=el("section","ap-royal-scatter");graph.append(el("h4","","التباين بين التقويم والاختبار النهائي"),el("p","ap-review-muted","كل نقطة تمثل طالباً لديه الدرجتان. الانحراف عن خط التساوي يستحق الدراسة، ولا يثبت تضخماً أو تقصيراً."));
 if(!paired.length)graph.append(el("p","ap-review-muted","لا توجد درجات مزدوجة في الكشف الحالي."));
 else{
  const mean=key=>paired.reduce((n,p)=>n+p[key],0)/paired.length;
  const means=el("div","ap-royal-comparison");
  for(const [label,pct] of [["التقويم المستمر",mean("c")/40*100],["الاختبار النهائي",mean("f")/60*100]]){
   const block=el("div","ap-royal-bar"),bar=el("div","ap-royal-bar-track"),fill=el("i","");fill.style.width=pct+"%";bar.append(fill);block.append(el("span","",label),el("strong","",royalPercent(pct)),bar);means.append(block);
  }
  graph.append(means,el("p","ap-review-muted","الفجوة على السجلات المزدوجة: "+(mean("c")/40*100-mean("f")/60*100).toFixed(1)+" نقطة مئوية • "+count(paired.length)+" طالب"));
  const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg");svg.setAttribute("viewBox","0 0 340 266");svg.setAttribute("role","group");svg.setAttribute("aria-label","مخطط التباين، المحور الأفقي التقويم والمحور الرأسي الاختبار النهائي");
  function shape(tag,atts,text){const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(atts))n.setAttribute(k,String(v));if(text!=null)n.textContent=text;svg.append(n);return n;}
  const x=v=>42+v*2.75,y=v=>218-v*2.0;
  shape("rect",{x:42,y:18,width:275,height:200,rx:6,class:"royal-plot-bg"});
  for(const t of [0,25,50,75,100]){
   shape("line",{x1:x(t),x2:x(t),y1:18,y2:218,class:"royal-gridline"});shape("line",{x1:42,x2:317,y1:y(t),y2:y(t),class:"royal-gridline"});
   shape("text",{x:x(t),y:233,"text-anchor":"middle",class:"royal-axis"},t);shape("text",{x:34,y:y(t)+3,"text-anchor":"end",class:"royal-axis"},t);
  }
  shape("path",{d:"M "+x(20)+" "+y(0)+" L "+x(100)+" "+y(80)+" L "+x(100)+" "+y(0)+" Z",class:"royal-gap-zone"});
  shape("line",{x1:x(0),y1:y(0),x2:x(100),y2:y(100),class:"royal-diagonal"});
  shape("line",{x1:x(0),x2:x(100),y1:y(75),y2:y(75),class:"royal-threshold"});
  shape("text",{x:55,y:y(75)-5,class:"royal-axis"},"75%");
  shape("text",{x:180,y:254,"text-anchor":"middle",class:"royal-axis"},"التقويم المستمر (%)");
  shape("text",{transform:"translate(12 118) rotate(-90)","text-anchor":"middle",class:"royal-axis"},"الاختبار النهائي (%)");
  for(const p of paired){
   const node=shape("circle",{cx:x(p.c/40*100),cy:y(p.f/60*100),r:4.6,class:"royal-dot "+(royalLevel(p.row)||"")+(gap(p.row)>=20?" has-gap":""),"data-row-index":p.index,tabindex:0,role:"button","aria-label":p.row.student_name+"، "+p.c+" من 40، "+p.f+" من 60"});
   const title=document.createElementNS(ns,"title");title.textContent=p.row.student_name+" · "+p.c+"/40 · "+p.f+"/60";node.append(title);
   const open=()=>royalStudent(p.row,className,subject,sources);
   node.addEventListener("click",open);node.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();open();}});
  }
  graph.append(svg,el("p","ap-review-muted","المنطقة المظللة = التقويم أعلى من النهائي بـ20 نقطة مئوية فأكثر؛ عتبة استكشافية وليست حكماً رسمياً."));
 }
 host.append(graph,controls);update();
}
function royalClearPair(){royalProfileReset();const host=$("royalPairAnalysis");host.replaceChildren();host.hidden=true;const dialog=$("royalStudentDialog");if(dialog.open)dialog.close();$("royalStudentBody").replaceChildren();$("royalStudentHistory").onclick=null;}
for(const btn of document.querySelectorAll("[data-royal-close]"))btn.addEventListener("click",()=>$(btn.dataset.royalClose)?.close());
$("royalPlanPreview").addEventListener("click",()=>{
 const article=$("royalPlanPrint");article.replaceChildren();
 article.append(el("p","ap-royal-plan-school","مدرسة أبو دجانة الأنصاري"),el("h2","","خطة علاجية وإثرائية"),el("p","ap-review-muted","معاينة مسودة • غير معتمدة"));
 for(const [label,id] of [["عنوان الخطة","planTitle"],["النطاق","planScopeKey"],["المسؤول","planResponsible"],["المتابعة","planDueDate"],["مجال التركيز والسبب","planFocus"],["مستهدف النجاح %","planTargetPassRate"],["مستهدف الإتقان النهائي %","planFinalMasteryTarget"],["مستهدف عدد المتعثرين","planTargetRisk"],["إجراءات التنفيذ","planActionsText"]]){
  const field=$(id);if(field.closest("[hidden]"))continue;
  const section=el("div","ap-royal-plan-field");section.append(el("strong","",label),el("p","",field.tagName==="SELECT"?field.selectedOptions[0]?.textContent||"—":field.value||"—"));article.append(section);
 }
 article.append(el("p","ap-royal-plan-sign","معلم المادة  •  المعلم الأول  •  مدير المدرسة"));
 $("royalPlanDialog").showModal();
});
$("royalPlanPrintBtn").addEventListener("click",()=>{document.body.classList.add("ap-print-royal-plan");try{window.print();}finally{document.body.classList.remove("ap-print-royal-plan");}});

let royalPairs=new Map();
function royalExplorerReset(){
 royalPairs=new Map();$("royalExplorer").hidden=true;
 $("royalClassFilter").replaceChildren(option("جميع الشعب",""));$("royalSubjectFilter").replaceChildren(option("اختر المادة",""));
}
function royalExplorerPopulate(pairs,selected){
 royalPairs=new Map(pairs);const classes=new Set([...pairs.keys()].map(k=>JSON.parse(k)[0]));
 $("royalClassFilter").replaceChildren(option("اختر الشعبة",""),...[...classes].map(c=>option(c,c)));
 $("royalExplorer").hidden=!classes.size;
 royalSyncExplorer(selected);
}
function royalSyncExplorer(key){
 const [cls,sub]=royalPairs.has(key)?JSON.parse(key):["",""];
 $("royalClassFilter").value=cls;royalExplorerSubjects(cls,sub);
}
function royalExplorerSubjects(cls,sub=""){
 const subject=$("royalSubjectFilter");subject.replaceChildren(option("اختر المادة",""));
 for(const key of royalPairs.keys()){const [c,s]=JSON.parse(key);if(c===cls)subject.append(option(s,s));}
 subject.value=sub;
}
$("royalClassFilter").addEventListener("change",()=>royalExplorerSubjects($("royalClassFilter").value));
$("royalSubjectFilter").addEventListener("change",()=>{
 const cls=$("royalClassFilter").value,sub=$("royalSubjectFilter").value,key=JSON.stringify([cls,sub]);
 if(royalPairs.has(key)&&$("componentLivePair").value!==key){$("componentLivePair").value=key;void loadLiveComponentMarks();}
});

// Embedded return: never navigate the parent or reload it from inside the frame.
document.querySelectorAll('a[href="../index.html"]').forEach(link=>link.addEventListener("click",event=>{
 if(window.self===window.top||!ACADEMIC_EMBEDDED)return;
 event.preventDefault();window.parent.postMessage({type:"abudujana:close-academic-module"},window.location.origin);
}));


// Scoped, on-demand academic explorer. No polling, no background school-wide reads.
// Teacher cards store only aggregates; raw rows live in the current response/student view.
let royalTeacherKnown=new Map(),royalTeacherData=new Map(),royalTeacherSequence=0,royalTeacherBusy=false;
let royalProfile=null,royalProfileSequence=0;
const royalKey=(c,s)=>JSON.stringify([c,s]);
const royalMean=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
const royalNames=(sources,kind)=>[...new Set((Array.isArray(sources)?sources:[]).filter(s=>s.kind===kind).flatMap(s=>Array.isArray(s.teachers)?s.teachers.filter(t=>typeof t==="string"&&t.trim()):[]))];
function royalTeacherReset(){
 royalTeacherSequence++;royalTeacherKnown=new Map();royalTeacherData=new Map();royalTeacherBusy=false;
 $("royalTeacherPanel").hidden=true;$("royalTeacherResults").replaceChildren();$("royalTeacherStatus").textContent="";
}
function royalTeacherInit(groups){
 royalTeacherKnown=new Map((groups||[]).filter(g=>g.class_name&&g.subject_name).map(g=>[royalKey(g.class_name,g.subject_name),g]));
 $("royalTeacherPanel").hidden=!royalTeacherKnown.size||liveBootstrap?.capabilities?.can_view_component_marks!==true;
 royalTeacherOptions();royalTeacherRender();
}
function royalTeacherOptions(){
 const keys=new Set([...royalTeacherKnown.keys(),...royalTeacherData.keys()]);
 const teacher=$("royalTeacherName"),priorName=teacher.value,names=[...new Set([...royalTeacherData.values()].flatMap(r=>[...r.finalTeachers,...r.continuousTeachers,...(r.fullTeachers||[])]))].sort((a,b)=>a.localeCompare(b,"ar"));
 teacher.replaceChildren(option("جميع الإسنادات",""),...names.map(n=>option(n,n)));if(names.includes(priorName))teacher.value=priorName;
 for(const [id,index,label] of [["royalTeacherClass",0,"جميع الشعب"],["royalTeacherSubject",1,"جميع المواد"]]){
  const ctl=$(id),prior=ctl.value,values=[...new Set([...keys].map(k=>JSON.parse(k)[index]))].sort((a,b)=>a.localeCompare(b,"ar",{numeric:true}));
  ctl.replaceChildren(option(label,""),...values.map(v=>option(v,v)));if(values.includes(prior))ctl.value=prior;
 }
}
function royalTeacherAccept(key,marks){
 if(!Array.isArray(marks?.rows))return;
 const [className,subject]=JSON.parse(key),rows=marks.rows;
 const continuous=rows.map(r=>royalNumeric(r.continuous_score,40)).filter(v=>v!==null);
 const final=rows.map(r=>royalNumeric(r.final_score,60)).filter(v=>v!==null);
 const tested=rows.filter(r=>royalNumeric(r.final_score,60)!==null&&typeof r.final_mastered==="boolean");
 const mastered=tested.filter(r=>r.final_mastered).length;
 const paired=rows.map(r=>[royalNumeric(r.continuous_score,40),royalNumeric(r.final_score,60)]).filter(r=>r[0]!==null&&r[1]!==null);
 const cMean=royalMean(continuous),fMean=royalMean(final),fullMode=(marks.sources||[]).some(s=>s.kind==="full"),fullMean=royalMean(rows.map(r=>royalNumeric(r.full_score,100)).filter(v=>v!==null));
 royalTeacherData.set(key,{className,subject,fullMode,fullMean,fullTeachers:royalNames(marks.sources,"full"),continuousTeachers:royalNames(marks.sources,"continuous"),finalTeachers:royalNames(marks.sources,"final"),cCount:continuous.length,fCount:final.length,tested:tested.length,mastered,
  mastery:tested.length?100*mastered/tested.length:null,cMean,fMean,paired:paired.length,gap:royalMean(paired.map(([c,f])=>100*c/40-100*f/60))});
 if(royalTeacherKnown.size||rows.length){$("royalTeacherPanel").hidden=false;royalTeacherOptions();royalTeacherRender();}
}
function royalTeacherMatches(key){
 const [c,s]=JSON.parse(key);
 return (!$("royalTeacherClass").value||$("royalTeacherClass").value===c)&&(!$("royalTeacherSubject").value||$("royalTeacherSubject").value===s);
}
function royalTeacherRender(){
 const host=$("royalTeacherResults");host.replaceChildren();
 const known=[...royalTeacherKnown.keys()].filter(royalTeacherMatches),loaded=known.filter(k=>royalTeacherData.has(k)).length;
 const remaining=known.filter(k=>!royalTeacherData.has(k));
 const teacher=$("royalTeacherName").value;
 const data=[...royalTeacherData.entries()].filter(([k,v])=>royalTeacherMatches(k)&&(!teacher||v.finalTeachers.includes(teacher)||v.continuousTeachers.includes(teacher)||v.fullTeachers?.includes(teacher))).map(([,v])=>v);
 const sorting=$("royalTeacherSort").value;
 data.sort((a,b)=>sorting==="name"?(a.finalTeachers.join("، ")||a.className).localeCompare(b.finalTeachers.join("، ")||b.className,"ar"):(a.mastery===null&&b.mastery===null?0:a.mastery===null?1:b.mastery===null?-1:sorting==="high"?b.mastery-a.mastery:a.mastery-b.mastery));
 $("royalTeacherLoad").disabled=royalTeacherBusy||!remaining.length;
 $("royalTeacherStatus").textContent=(royalTeacherBusy?"جارٍ قراءة الدفعة… • ":"")+count(loaded)+" من "+count(known.length)+" كشف معروف في النطاق فُحص إسناده. "+(remaining.length?"الدفعة التالية تُقرأ بطلبك فقط. ":"تم فحص الكشوف المعروفة ضمن التصفية. ")+"قد توجد مواد لم تُرفع أو لم يصل اختبارها.";
 if(!data.length){host.append(el("p","ap-review-muted","اختر مادة أو حمّل الدفعة الأولى لعرض المعلمين المرتبطين."));return;}
 for(const item of data){
  const card=el("article","ap-royal-teacher-card"),head=el("div","ap-royal-teacher-head");
  const names=item.fullMode?(item.fullTeachers.join("، ")||"إسناد المادة غير متاح"):item.finalTeachers.length?item.finalTeachers.join("، "):"إسناد الاختبار غير متاح";
  const title=el("div","");title.append(el("span","ap-royal-kpi-caption",item.className+" • "+item.subject),el("h5","",names));
  const pct=el("strong","ap-royal-teacher-pct",item.fullMode?(item.fullMean==null?"—":item.fullMean.toFixed(1)+"/100"):royalPercent(item.mastery));head.append(title,pct);card.append(head);
  if(item.fullMode){card.append(el("p","ap-review-muted","متوسط الدرجة الكلية — لا ينطبق إتقان الاختبار النهائي."));host.append(card);continue;}
  if(item.finalTeachers.length>1)card.append(el("p","ap-review-muted","إسناد مشترك للكشف؛ لا تُنسب النتيجة لكل معلم منفرداً."));
  const track=el("div","ap-royal-bar-track"),fill=el("i","");fill.style.width=(item.mastery??0)+"%";track.append(fill);card.append(track);
  card.append(el("p","ap-review-muted","الإتقان: "+count(item.mastered)+" / "+count(item.tested)+" سجل اختبار"));
  const metrics=el("div","ap-royal-teacher-metrics");
  for(const [label,val] of [["متوسط التقويم",item.cMean===null?"—":item.cMean.toFixed(1)+"/40"],["متوسط النهائي",item.fMean===null?"—":item.fMean.toFixed(1)+"/60"],["فجوة المزدوج",item.gap===null?"—":item.gap.toFixed(1)+" ن.م."]]){
   const m=el("div","");m.append(el("small","",label),el("strong","",val));metrics.append(m);
  }
  card.append(metrics,el("p","ap-review-muted","معلم التقويم: "+(item.continuousTeachers.join("، ")||"غير متاح")),el("small","ap-review-muted","التقويم: "+count(item.cCount)+" • النهائي: "+count(item.fCount)+" • المزدوج: "+count(item.paired)));
  const open=el("button","ap-secondary","فتح كشف المادة والشعبة");open.type="button";open.addEventListener("click",()=>{
   const key=royalKey(item.className,item.subject);
   if(!royalPairs.has(key))return;
   if($("componentLivePair").value!==key){$("componentLivePair").value=key;royalSyncExplorer(key);void loadLiveComponentMarks();}
   $("componentLivePair").scrollIntoView({block:"center",behavior:"smooth"});
  });card.append(open);host.append(card);
 }
}
async function royalTeacherLoad(){
 if(royalTeacherBusy||liveBootstrap?.capabilities?.can_view_component_marks!==true)return;
 const period=$("academicTerm").value,sequence=royalTeacherSequence;
 const keys=[...royalTeacherKnown.keys()].filter(k=>royalTeacherMatches(k)&&!royalTeacherData.has(k)).slice(0,5);
 if(!period||!keys.length)return;
 royalTeacherBusy=true;royalTeacherRender();let failures=0;
 for(const key of keys){
  if(sequence!==royalTeacherSequence||period!==$("academicTerm").value)return;
  const [className,subject]=JSON.parse(key);
  try{const {marks}=await academicRequest("component_marks",{period_id:period,class_name:className,subject_name:subject});
   if(sequence!==royalTeacherSequence||period!==$("academicTerm").value)return;
   if(!Array.isArray(marks?.rows))throw new Error("invalid response");
   royalTeacherAccept(key,marks);
  }catch(error){failures++;}
 }
 if(sequence===royalTeacherSequence){royalTeacherBusy=false;royalTeacherRender();if(failures)$("royalTeacherStatus").textContent+=" تعذر تحميل "+count(failures)+" كشف؛ يمكن إعادة المحاولة.";}
}
for(const id of ["royalTeacherClass","royalTeacherSubject","royalTeacherName","royalTeacherSort"])$(id).addEventListener("change",royalTeacherRender);
$("royalTeacherLoad").addEventListener("click",()=>void royalTeacherLoad());

function royalProfileReset(){
 royalProfileSequence++;royalProfile=null;
 $("royalStudentProfile").hidden=true;$("royalStudentSubjects").replaceChildren();$("royalStudentProfileStatus").textContent="";
}
function royalProfileStart(row,className,subject,sources){
 royalProfileReset();const studentId=Number(row.student_id),period=$("academicTerm").value;
 if(!Number.isSafeInteger(studentId)||studentId<=0||!period)return;
 const key=royalKey(className,subject);
 royalProfile={studentId,period,className,admin:canManageAcademicWorkspace(),rows:new Map(),done:new Set([key]),busy:false,allLoaded:false,failed:0,
  keys:[...royalPairs.keys()].filter(k=>JSON.parse(k)[0]===className&&k!==key)};
 royalProfile.rows.set(key,{subject,className,c:royalNumeric(row.continuous_score,40),f:royalNumeric(row.final_score,60),mastered:row.final_mastered,fullMode:(sources||[]).some(s=>s.kind==="full"),full:royalNumeric(row.full_score,100),ct:royalNames(sources,"continuous"),ft:royalNames(sources,"final"),fullTeachers:royalNames(sources,"full")});
 $("royalStudentProfile").hidden=false;royalProfileRender();
}
function royalProfileRender(){
 const p=royalProfile;if(!p)return;
 const host=$("royalStudentSubjects");host.replaceChildren();
 const rows=[...p.rows.values()].sort((a,b)=>a.subject.localeCompare(b.subject,"ar")||a.className.localeCompare(b.className,"ar"));
 const complete=rows.filter(r=>r.fullMode?r.full!=null:r.c!==null&&r.f!==null),tested=rows.filter(r=>r.f!==null&&typeof r.mastered==="boolean"),mastered=tested.filter(r=>r.mastered===true);
 const metrics=el("div","ap-royal-score-grid");
 for(const [label,value] of [["متوسط المواد المكتملة",complete.length?royalMean(complete.map(r=>r.fullMode?r.full:r.c+r.f)).toFixed(1)+"%":"—"],["المواد المكتملة",count(complete.length)+" / "+count(rows.length)],["إتقان النهائي",count(mastered.length)+" / "+count(tested.length)]]){
  const card=el("div","ap-royal-score");card.append(el("span","",label),el("strong","",value));metrics.append(card);
 }
 host.append(metrics);
 const table=el("div","ap-royal-subject-grid");
 for(const r of rows){
  const card=el("article","ap-royal-subject-card"),head=el("div","ap-royal-panel-head");
  const title=el("div","");title.append(el("small","ap-review-muted",r.className),el("h5","",r.subject));
  const total=el("strong","ap-royal-subject-total",r.fullMode?(r.full==null?"—":r.full+"/100"):r.c===null||r.f===null?"—":(r.c+r.f).toFixed(1)+"/100");head.append(title,total);card.append(head);
  for(const [label,value,max,kind] of (r.fullMode?[["الدرجة الكلية",r.full,100,"continuous"]]:[["التقويم",r.c,40,"continuous"],["النهائي",r.f,60,"final"]])){
   const line=el("div","ap-royal-bar");line.append(el("span","",label),el("strong","",value===null?"—":value+"/"+max));const track=el("div","ap-royal-bar-track"),fill=el("i","");fill.className=kind;fill.style.width=(value===null?0:100*value/max)+"%";track.append(fill);line.append(track);card.append(line);
  }
  card.append(el("p","ap-review-muted","الإتقان: "+(r.mastered==null?"غير متاح":r.mastered?"متقن":"دون الإتقان")));
  if(r.fullMode)card.append(el("small","ap-review-muted","معلم المادة: "+(r.fullTeachers?.join("، ")||"—")));else card.append(el("small","ap-review-muted","معلم التقويم: "+(r.ct.join("، ")||"—")),el("small","ap-review-muted","معلم النهائي: "+(r.ft.join("، ")||"—")));table.append(card);
 }
 host.append(table);
 const remaining=p.keys.filter(k=>!p.done.has(k)).length;
 const canLoad=p.admin?!p.allLoaded:remaining>0;
 $("royalStudentLoad").disabled=p.busy||!canLoad;$("royalStudentLoad").hidden=!canLoad;
 $("royalStudentLoad").textContent=p.admin?"عرض جميع المواد المحفوظة":"عرض الدفعة التالية (5 مواد)";
 $("royalStudentProfileStatus").textContent=(p.busy?"جارٍ التحميل… • ":"")+count(rows.length)+" مادة/شعبة لها سجل في العرض. "+(p.admin?(p.allLoaded?"جميع المكونات النشطة المتاحة للطالب.":"يمكن للمدير العام طلب الملف الكامل مرة واحدة."):(remaining?count(remaining)+" مادة أخرى ضمن نطاق الشعبة للقراءة عند الطلب.":"تم فحص المواد المتاحة ضمن نطاق الشعبة."))+" المفقود ليس صفراً."+(p.failed?" تعذر تحميل "+count(p.failed)+"؛ أعد المحاولة.":"");
}
async function royalProfileLoad(){
 const p=royalProfile,seq=royalProfileSequence;if(!p||p.busy||p.period!==$("academicTerm").value)return;
 const current=()=>royalProfile===p&&seq===royalProfileSequence&&p.period===$("academicTerm").value&&$("royalStudentDialog").open;
 p.busy=true;p.failed=0;royalProfileRender();
 if(p.admin){
  try{
   if(!canManageAcademicWorkspace())return;
   const {student_grades:data}=await academicRequest("component_student_grades",{period_id:p.period,student_id:p.studentId});
   if(!current())return;
   if(!Array.isArray(data?.grades)||Number(data?.student?.id)!==p.studentId)throw new Error("invalid student");
   const next=new Map();
   for(const g of data.grades){
    if(!g.class_name||!g.subject_name||!["continuous","final","full"].includes(g.kind))continue;
    const key=royalKey(g.class_name,g.subject_name),r=next.get(key)||{subject:g.subject_name,className:g.class_name,c:null,f:null,mastered:null,ct:[],ft:[]};
    const teachers=Array.isArray(g.teacher_names)?g.teacher_names.filter(t=>typeof t==="string"):[];
    if(g.kind==="full"){r.fullMode=true;r.full=royalNumeric(g.score,100);r.fullTeachers=teachers;}else if(g.kind==="continuous"){r.c=royalNumeric(g.score,40);r.ct=teachers;}else{r.f=royalNumeric(g.score,60);r.ft=teachers;r.mastered=r.f===null?null:r.f>=45;}
    next.set(key,r);
   }
   if(next.size)p.rows=next;p.allLoaded=true;
  }catch(error){if(current())p.failed=1;}
 }else{
  const keys=p.keys.filter(k=>!p.done.has(k)).slice(0,5);
  for(const key of keys){
   if(!current())return;
   if(!royalPairs.has(key))continue;
   const [className,subject]=JSON.parse(key);
   try{
    const {marks}=await academicRequest("component_marks",{period_id:p.period,class_name:className,subject_name:subject});
    if(!current())return;
    if(!Array.isArray(marks?.rows))throw new Error("invalid marks");
    royalTeacherAccept(key,marks);p.done.add(key);
    const row=marks.rows.find(r=>Number(r.student_id)===p.studentId);
    if(row)p.rows.set(key,{subject,className,c:royalNumeric(row.continuous_score,40),f:royalNumeric(row.final_score,60),mastered:row.final_mastered,fullMode:(marks.sources||[]).some(s=>s.kind==="full"),full:royalNumeric(row.full_score,100),ct:royalNames(marks.sources,"continuous"),ft:royalNames(marks.sources,"final"),fullTeachers:royalNames(marks.sources,"full")});
   }catch(error){if(current())p.failed++;}
  }
 }
 if(current()){p.busy=false;royalProfileRender();}
}
$("royalStudentLoad").addEventListener("click",()=>void royalProfileLoad());
$("royalStudentDialog").addEventListener("close",()=>{if(!$("royalStudentDialog").open)royalProfileReset();});
$("royalStudentPrint").addEventListener("click",()=>{document.body.classList.add("ap-print-royal-student");try{window.print();}finally{document.body.classList.remove("ap-print-royal-student");}});


// Assessment policy management is only enabled after the database capability exists.
function setupAssessmentControls(data,canManage){
 const lane=$("componentFullLane"),panel=$("assessmentPolicyControls");
 if(!lane||!panel)return;
 const enabled=canManage&&data?.capabilities?.can_view_assessment_unification===true;
 lane.hidden=panel.hidden=!enabled;
 if(!enabled)return;
 const classes=$("assessmentClass"),subjects=$("assessmentSubject");
 classes.replaceChildren(option("اختر الشعبة",""),...(data.scope?.classes||[]).map(x=>option(x,x)));
 subjects.replaceChildren(option("اختر المادة",""),...(data.archive?.academic_subjects||[]).filter(x=>x.is_active!==false).map(x=>option(x.name,x.id)));
 const output=$("assessmentReadinessOutput"),approvalEnabled=data?.capabilities?.can_view_assessment_approval===true;
 const enrollment=$("assessmentEnrollment"),roster=$("assessmentRoster"),approve=$("assessmentApprove"),seal=$("assessmentSealGrade");
 if(seal)seal.hidden=data?.capabilities?.can_view_assessment_history!==true;
 $("assessmentEnrollmentLabel").hidden=!approvalEnabled;approve.hidden=!approvalEnabled;
 let review=null,rosterClass="",generation=0;
 const resetReview=()=>{review=null;approve.disabled=true;};
 const loadRoster=async()=>{
  const id=++generation,cls=classes.value;roster.replaceChildren();rosterClass="";
  roster.hidden=!approvalEnabled||enrollment.value!=="elective"||!cls;
  if(roster.hidden)return;
  roster.textContent="جارٍ تحميل طلاب الشعبة…";
  try{
   const result=await academicRequest("roster",{class_name:cls});
   if(id!==generation||classes.value!==cls||enrollment.value!=="elective")return;
   roster.replaceChildren(el("p","","حدد الطلاب المسجلين فعلياً في هذه المادة."));
   if(!Array.isArray(result.students)||!result.students.length)throw new Error("لا توجد قائمة طلاب صالحة.");
   for(const student of result.students){const label=el("label",""),input=document.createElement("input");input.type="checkbox";input.value=String(student.id);label.append(input,document.createTextNode(student.student_name));roster.append(label);}
   rosterClass=cls;
  }catch(error){if(id===generation)roster.textContent=error.message;}
 };
 enrollment.onchange=()=>{void loadRoster();};
 const refresh=async()=>{
  const period=$("academicTerm").value,cls=classes.value;
  if(!period||!cls){output.textContent="حدد الفترة والشعبة.";return;}
  resetReview();output.textContent="جارٍ التحقق…";
  try{
   const {readiness}=await academicRequest("assessment_readiness",{period_id:period,class_name:cls});
   if(period!==$("academicTerm").value||cls!==classes.value)return;
   review={period,cls,token:readiness.review_token};
   approve.disabled=!approvalEnabled||readiness.status!=="ready_for_review"||!review.token;
   output.replaceChildren(el("strong","",readiness.sealed?"أرشيف تاريخي مثبت — لا يتغير بانتقال الطلاب":readiness.status==="approved"?"معتمدة رسمياً":readiness.status==="ready_for_review"?"مكتملة للمراجعة — جاهزة للاعتماد":readiness.previous_approval?"تغيرت النتائج بعد الاعتماد — يلزم مراجعتها من جديد":"غير مكتملة"));
   for(const r of readiness.pairs||[])output.append(el("p","",r.subject_name+" • "+(!r.matched?"المادة غير مطابقة للدليل":r.roster_conflict||r.source_conflict?"تعارض في الطلاب أو مصادر الدرجات":r.mode==="excluded"?"غير محتسبة":!r.mode?"لم يُحدد نمط التقييم":count(r.complete_count)+" / "+count(r.expected_count)+" طالب")));
  }catch(error){if(period===$("academicTerm").value&&cls===classes.value)output.textContent=error.message;}
 };
 $("assessmentReadiness").onclick=refresh;
 $("assessmentSavePolicy").onclick=async()=>{
  const period=$("academicTerm").value,cls=classes.value,subject=subjects.value,mode=$("assessmentMode").value,reason=$("assessmentReason").value.trim();
  if(!period||!cls||!subject||reason.length<5){output.textContent="حدد الفترة والشعبة والمادة واكتب سبباً واضحاً.";return;}
  if(!confirm("تأكيد نمط التقييم لهذه المادة والشعبة فقط؟ لن تُحذف أو تُحوّل أي درجة."))return;
  const studentIds=approvalEnabled&&enrollment.value==="elective"?[...roster.querySelectorAll("input:checked")].map(x=>Number(x.value)):null;
  if(studentIds!==null&&(rosterClass!==cls||!studentIds.length)){output.textContent="حدد الطلاب المسجلين في المادة الاختيارية.";return;}
  const button=$("assessmentSavePolicy");button.disabled=true;resetReview();
  try{await academicRequest("assessment_configure",{period_id:period,class_name:cls,subject_id:subject,mode,reason,...(approvalEnabled?{elective_capability:true,student_ids:studentIds}:{})});periodAnalyticsCache.clear();periodComparisonCache.clear();studentTimelineCache.clear();clearGradeToppers();await refresh();}
  catch(error){output.textContent=error.message;}finally{button.disabled=false;}
 };
 approve.onclick=async()=>{
  if(!review||review.period!==$("academicTerm").value||review.cls!==classes.value||approve.disabled)return;
  const reason=$("assessmentReason").value.trim();
  if(reason.length<5){output.textContent="اكتب سبب الاعتماد في خانة السبب.";return;}
  if(!confirm("اعتماد نتائج هذه الشعبة فقط؟ أي تغيير لاحق في مصادرها سيستلزم مراجعة واعتماداً جديدين."))return;
  const {period,cls,token}=review;approve.disabled=true;
  try{await academicRequest("assessment_approve",{period_id:period,class_name:cls,review_token:token,reason});clearGradeToppers();periodAnalyticsCache.clear();periodComparisonCache.clear();studentTimelineCache.clear();await refresh();}
  catch(error){output.textContent=error.message;resetReview();}
 };
 if(seal)seal.onclick=async()=>{
  const period=$("academicTerm").value,cls=classes.value,grade=Number(cls.split("/").find(x=>["9","10","11","12"].includes(x))),reason=$("assessmentReason").value.trim();
  if(!period||!grade||reason.length<5){output.textContent="حدد شعبة من الصف المطلوب واكتب سبب التثبيت.";return;}
  if(!confirm("تثبيت أرشيف الصف "+grade+" بكامل شعبه نهائياً؟ لن تغير عمليات النقل اللاحقة النتائج المثبتة. لا يتم التثبيت إلا بعد اعتماد شعبه جميعها."))return;
  seal.disabled=true;
  try{await academicRequest("assessment_seal_grade",{period_id:period,grade,reason});clearGradeToppers();periodAnalyticsCache.clear();periodComparisonCache.clear();studentTimelineCache.clear();await refresh();}
  catch(error){output.textContent=error.message;}finally{seal.disabled=false;}
 };
 classes.onchange=()=>{resetReview();output.replaceChildren();void loadRoster();};
 $("academicTerm").addEventListener("change",()=>{resetReview();output.replaceChildren();});
}
