"use strict";
const $=id=>document.getElementById(id);
const input=$("excelFiles"),drop=$("dropzone"),button=$("processFiles"),stageButton=$("stageFiles");
const gradeScalePanel=$("gradeScalePanel"),saveGradeScaleButton=$("saveGradeScale"),refreshImportsButton=$("refreshImports");
const selected=[];
const MAX_FILES_PER_BATCH=20,MAX_BATCH_BYTES=100*1024*1024,MAX_BATCH_ROWS=100000,MAX_BATCH_CELLS=1000000,WORKER_TIMEOUT_MS=120000;
let selectedHistoryStudentId=null,historyOffset=0,historyNextOffset=null,historyBusy=false;
let parsed=[],busy=false,currentBatchId=null,lastImports=[],batchStaged=false;
function status(value){$("selectionSummary").textContent=value;}
function bytes(value){return value<1024?value+" B":value<1048576?(value/1024).toFixed(1)+" KB":(value/1048576).toFixed(1)+" MB";}
function count(value){return new Intl.NumberFormat("ar-OM").format(value);}
const ACADEMIC_API_URL="https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/academic-performance";
const ACADEMIC_API_KEY="sb_publishable_xHm5_31UUMAQwpegIxhOTg_iiGdFLW5";
const APP_AUTH_SESSION_KEY="abuDujana_appSession";
let liveBootstrap=null;
let lastImportsPeriodId="",importsRequest=null;
let lastGradeScaleKey="",gradeScaleRequest=null;

function readAppSessionToken(){
 try{
  const token=sessionStorage.getItem(APP_AUTH_SESSION_KEY)||"";
  return /^[a-f0-9]{64}$/i.test(token)?token:"";
 }catch(error){return"";}
}
async function academicRequest(action,payload={}){
 const token=readAppSessionToken();
 if(!token)throw new Error("افتح منظومة التحصيل من تبويب تطبيق المدرسة بعد تسجيل الدخول.");
 const response=await fetch(ACADEMIC_API_URL,{
  method:"POST",
  headers:{
   "Content-Type":"application/json",
   apikey:ACADEMIC_API_KEY,
   Authorization:"Bearer "+token
  },
  body:JSON.stringify({action,...payload}),
  cache:"no-store",
  credentials:"omit"
 });
 let data={};try{data=await response.json();}catch(error){}
 if(!response.ok)throw new Error(data.error||"تعذر التحقق من صلاحيات منظومة التحصيل.");
 return data;
}
async function academicUpload(payload,file){
 const token=readAppSessionToken();
 if(!token)throw new Error("افتح منظومة التحصيل من تطبيق المدرسة بعد تسجيل الدخول.");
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
function stageLabelForClass(className){
 const parts=String(className||"").split("/");
 const values=parts.map(value=>Number(value));
 const grade=values.find(value=>Number.isInteger(value)&&value>=7&&value<=12)||values[0]||values[1];
 const labels={7:"السابع",8:"الثامن",9:"التاسع",10:"العاشر",11:"الحادي عشر",12:"الثاني عشر"};
 return labels[grade]?"الصف "+labels[grade]:"الصف "+grade;
}
function updateStageButton(){
 if(!stageButton)return;
 const canImport=liveBootstrap?.capabilities?.can_import===true;
 const validSheets=parsed.flatMap(result=>result.error?[]:(result.inspected?.sheets||[]).filter(sheet=>sheet.extraction?.ok));
 const allConfirmed=validSheets.length>0&&validSheets.every(sheet=>Boolean(sheet.selectedSubjectId));
 stageButton.disabled=!canImport||busy||batchStaged||!parsed.length||Boolean(contextError())||!allConfirmed;
}
function option(label,value,disabled=false){
 const node=document.createElement("option");
 node.value=value;node.textContent=label;node.disabled=disabled;
 return node;
}
function termStatusLabel(status){
 return({
  awaiting_results:"بانتظار النتائج",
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
 const years=Array.isArray(data?.archive?.academic_years)?data.archive.academic_years:[];
 const classes=Array.isArray(data?.scope?.classes)?data.scope.classes:[];
 const yearSelect=$("academicYearSelect"),classSelect=$("classNameSelect"),historyClassSelect=$("historyClass");
 yearSelect.replaceChildren();
 for(const year of years){
  yearSelect.append(option(year.label+" — "+(year.status==="active"?"العام الحالي":year.status==="planned"?"مخطط":"أرشيف"),year.id));
 }
 classSelect.replaceChildren();
 historyClassSelect.replaceChildren(option("اختر الشعبة","",true));
 for(const className of classes){classSelect.append(option(className,className));historyClassSelect.append(option(className,className));}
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
 const canImport=data?.capabilities?.can_import===true;
 const canApprove=data?.capabilities?.can_approve===true;
 $("apiConnectionStatus").textContent="جلسة التطبيق موثّقة • نطاق الصلاحيات محمّل";
 $("apiConnectionStatus").setAttribute("data-state","connected");
 $("moduleNoticeTitle").textContent=canImport?"اتصال موثّق • حفظ ومراجعة النتائج متاح":"اتصال موثّق • العرض ضمن الصلاحيات الممنوحة";
 $("moduleNoticeMessage").textContent=canImport
  ?"تُقرأ ملفات Excel داخل عامل مستقل، ثم تُرفع نسخها الأصلية إلى تخزين أكاديمي خاص. لا تعتمد أي نتيجة حتى تُحل المطابقات والأخطاء ويُوثق إسناد المعلم."
  :"تم تحميل الأرشيف ونطاق العرض. لا تظهر عمليات رفع النتائج أو اعتمادها إلا للمستخدمين المخولين.";
 gradeScalePanel.hidden=!canImport;
 const subjectSelect=$("gradeScaleSubject");subjectSelect.replaceChildren();
 for(const subject of(data?.archive?.academic_subjects||[]))subjectSelect.append(option(subject.name,subject.id));
 if(!subjectSelect.value&&subjectSelect.options.length)subjectSelect.value=subjectSelect.options[0].value;
 updateStageButton();
}
async function loadAcademicBootstrap(){
 if(!readAppSessionToken()){
  $("apiConnectionStatus").textContent="معاينة محلية — افتح الوحدة من التطبيق للاتصال بالأرشيف";
  $("apiConnectionStatus").setAttribute("data-state","local");
  updateSelection();
  return;
 }
 $("apiConnectionStatus").textContent="جارٍ التحقق من جلسة التطبيق والصلاحيات…";
 try{
  const data=await academicRequest("bootstrap");
  if(data?.capabilities?.can_view!==true)throw new Error("لا تملك صلاحية دخول منظومة التحصيل الدراسي.");
  applyLiveBootstrap(data);
 }catch(error){
  $("apiConnectionStatus").textContent="تعذر تحميل النطاق الأكاديمي — المعاينة فقط";
  $("apiConnectionStatus").setAttribute("data-state","error");
  $("processingMessage").textContent=error?.message||"تعذر الاتصال بخدمة التحصيل.";
 }
 updateSelection();
 void loadGradeScale();
 void loadImports();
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
 updateStageButton();
}
function addFiles(list){
 const candidates=Array.from(list||[]),known=new Set(selected.map(file=>file.name+"|"+file.size+"|"+file.lastModified));
 let rejected=0;
 for(const file of candidates){
  const extension=file.name.split(".").pop().toLowerCase(),key=file.name+"|"+file.size+"|"+file.lastModified;
  const nextSize=selected.reduce((sum,item)=>sum+item.size,0)+file.size;
  if(!["xls","xlsx","xlsm","xlsb"].includes(extension)||file.size<=0||file.size>25*1024*1024||
     known.has(key)||selected.length>=MAX_FILES_PER_BATCH||nextSize>MAX_BATCH_BYTES){rejected++;continue;}
  known.add(key);selected.push(file);
 }
 batchStaged=false;input.value="";updateSelection();
 if(rejected)status($("selectionSummary").textContent+" • تم استبعاد "+rejected+" ملف لمخالفته حدود النوع أو الحجم أو العدد");
}
input.addEventListener("change",event=>addFiles(event.target.files));
for(const name of["dragenter","dragover"])drop.addEventListener(name,event=>{event.preventDefault();drop.classList.add("is-dragging");});
for(const name of["dragleave","drop"])drop.addEventListener(name,event=>{event.preventDefault();drop.classList.remove("is-dragging");});
drop.addEventListener("drop",event=>addFiles(event.dataTransfer&&event.dataTransfer.files));
for(const id of["academicYear","className"])$(id).addEventListener("input",updateSelection);
$("academicYearSelect").addEventListener("change",()=>{
 if(liveBootstrap)populateLiveTerms();
 updateSelection();
 void loadGradeScale(true);
 void loadImports(true);
});
$("academicTerm").addEventListener("change",()=>{
 updateSelection();
 void loadGradeScale(true);
 void loadImports(true);
});
$("classNameSelect").addEventListener("change",()=>{
 updateSelection();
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
 if(busy||batchStaged||!parsed.length||liveBootstrap?.capabilities?.can_import!==true)return;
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
function parseOneFile(worker,file){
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
   worker.postMessage({type:"parseWorkbook",fileName:file.name,buffer},[buffer]);
  }catch(error){finish(reject,error);}
 });
}
function createWorker(){return new Worker(new URL("./academic-import.worker.js",import.meta.url));}
async function processFiles(){
 const error=contextError();if(error){$("processingMessage").textContent=error;$("processingPanel").hidden=false;return;}
 if(busy||!selected.length)return;
 busy=true;updateSelection();parsed=[];$("fileResults").replaceChildren();$("resultsPanel").hidden=true;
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
  $("fileCount").textContent=count(parsed.length)+" ملفات";$("resultsPanel").hidden=false;
  $("processingTitle").textContent=errorCount?"اكتملت الدفعة مع ملفات تحتاج مراجعة":"اكتملت القراءة المحلية";
  $("processingMessage").textContent="نجح تحليل "+count(successCount)+" ملف، وتعذر تحليل "+count(errorCount)+" ملف. إجمالي الصفوف المقروءة: "+count(rowTotal)+". اختر المادة صراحةً لكل ورقة صالحة قبل حفظ المصدر.";
  updateStageButton();
 }catch(fatalError){
  $("processingTitle").textContent="توقفت المعالجة";$("processingMessage").textContent=fatalError&&fatalError.message?fatalError.message:"تعذر إتمام قراءة الملفات.";
 }finally{if(worker)worker.terminate();busy=false;updateSelection();}
}

async function loadImports(force=false){
 if(!liveBootstrap||!$("academicTerm").value)return;
 const periodId=$("academicTerm").value;
 if(!force&&lastImportsPeriodId===periodId)return;
 if(importsRequest?.periodId===periodId)return importsRequest.promise;
 const promise=(async()=>{
  try{
   const data=await academicRequest("list_imports",{period_id:periodId});
   lastImports=Array.isArray(data.imports)?data.imports:[];
   lastImportsPeriodId=periodId;
   renderPeriodOverview();
   renderImportsList();
   $("importsPanel").hidden=false;
  }catch(error){
   if(lastImportsPeriodId===periodId)lastImportsPeriodId="";
   $("importsPanel").hidden=false;$("importsList").textContent=error?.message||"تعذر تحميل الاستيرادات.";
   ["overviewSubjects","overviewRows","overviewUnmatched","overviewApproved"].forEach(id=>$(id).textContent="—");
  }
 })();
 importsRequest={periodId,promise};
 try{await promise;}finally{if(importsRequest?.promise===promise)importsRequest=null;}
}

function renderHistoryEmpty(message){
 const node=document.createElement("div");node.className="ap-history-empty";node.textContent=message;return node;
}
async function searchStudents(){
 if(!liveBootstrap?.capabilities?.can_view){$("historySearchResults").replaceChildren(renderHistoryEmpty("يلزم فتح المنظومة من تطبيق المدرسة بجلسة مخولة."));return;}
 const className=$("historyClass").value,query=$("historyQuery").value.trim();
 if(!className||query.length<2){$("historySearchResults").replaceChildren(renderHistoryEmpty("اختر الشعبة واكتب حرفين على الأقل للبحث."));return;}
 const button=$("searchStudent");button.disabled=true;
 $("historySearchResults").replaceChildren(renderHistoryEmpty("جارٍ البحث في دليل الطلاب المصرح به…"));
 $("historyTimeline").hidden=true;
 try{
  const data=await academicRequest("student_search",{class_name:className,query});
  const students=Array.isArray(data.students)?data.students:[];
  const results=$("historySearchResults");results.replaceChildren();
  if(!students.length){results.append(renderHistoryEmpty("لم يُعثر على طالب مطابق في الشعبة المحددة."));return;}
  for(const student of students){
   const choice=document.createElement("button");choice.type="button";choice.className="ap-history-candidate";
   const name=document.createElement("strong");name.textContent=String(student.student_name||"اسم غير متاح");
   const cls=document.createElement("span");cls.textContent=String(student.class_name||className);
   choice.append(name,cls);choice.addEventListener("click",()=>void loadStudentTimeline(Number(student.id),student));results.append(choice);
  }
 }catch(error){$("historySearchResults").replaceChildren(renderHistoryEmpty(error?.message||"تعذر البحث عن الطالب."));}
 finally{button.disabled=false;}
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
 if(!append){selectedHistoryStudentId=studentId;historyOffset=0;historyNextOffset=null;$("historyRecords").replaceChildren();}
 historyBusy=true;$("historyTimeline").hidden=false;$("loadMoreHistory").disabled=true;
 if(student){$("historyStudentName").textContent=String(student.student_name||"السجل الأكاديمي");$("historyStudentCurrentClass").textContent="الشعبة الحالية: "+String(student.class_name||"—");}
 $("historyRecords").append(renderHistoryEmpty(append?"جارٍ تحميل السجلات الأقدم…":"جارٍ تحميل السجل الأكاديمي عبر السنوات…"));
 try{
  const offset=append?historyOffset:0;
  const data=await academicRequest("student_timeline",{student_id:studentId,include_versions:$("includePreviousVersions").checked,offset,limit:100});
  const timeline=data.timeline;
  if(!append&&timeline.current_student){
   $("historyStudentName").textContent=String(timeline.current_student.current_name||student?.student_name||"السجل الأكاديمي");
   $("historyStudentCurrentClass").textContent="الشعبة الحالية: "+String(timeline.current_student.current_class_name||student?.class_name||"—");
  }
  if(!append)$("historyRecords").replaceChildren();
  else $("historyRecords").querySelectorAll(".ap-history-empty").forEach(node=>node.remove());
  const records=Array.isArray(timeline.records)?timeline.records:[];
  for(const record of records)$("historyRecords").append(renderHistoryRecord(record));
  if(!records.length&&!append)$("historyRecords").append(renderHistoryEmpty("لا توجد نتائج معتمدة لهذا الطالب ضمن الصلاحيات الحالية."));
  historyNextOffset=timeline.next_offset==null?null:Number(timeline.next_offset);
  historyOffset=historyNextOffset??offset+records.length;
  $("loadMoreHistory").hidden=historyNextOffset==null;
 }catch(error){
  if(!append)$("historyRecords").replaceChildren(renderHistoryEmpty(error?.message||"تعذر تحميل السجل الأكاديمي."));
  else{$("historyRecords").querySelectorAll(".ap-history-empty").forEach(node=>node.remove());$("historyRecords").append(renderHistoryEmpty(error?.message||"تعذر تحميل بقية السجلات."));}
 }finally{historyBusy=false;$("loadMoreHistory").disabled=false;}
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
 $("overviewSubjects").textContent=count(current.length);
 $("overviewRows").textContent=count(rows);
 $("overviewUnmatched").textContent=count(unresolved);
 $("overviewApproved").textContent=count(approved);
 const selected=$("academicTerm");
 $("overviewPeriodLabel").textContent=selected?.selectedOptions?.[0]?.textContent||"الفترة المحددة";
}
\nfunction renderImportsList(){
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
 if(!liveBootstrap||$("gradeScalePanel").hidden)return;
 const {periodId,className}=currentAcademicContext(),subjectId=$("gradeScaleSubject").value;
 if(!periodId||!className||!subjectId)return;
 const key=[periodId,className,subjectId].join("|");
 if(!force&&lastGradeScaleKey===key)return;
 if(gradeScaleRequest?.key===key)return gradeScaleRequest.promise;
 $("gradeScaleStatus").textContent="جاري قراءة المعيار الرسمي المحفوظ…";
 const promise=(async()=>{
  try{
   const data=await academicRequest("grade_scale",{mode:"read",period_id:periodId,class_name:className,
    subject_id:subjectId,stage_label:stageLabelForClass(className)});
   const scale=data.grade_scale;
   const fields={pass:$("scalePassMark"),A:$("scaleGradeA"),B:$("scaleGradeB"),C:$("scaleGradeC"),D:$("scaleGradeD")};
   Object.values(fields).forEach(field=>field.value="");
   if(!scale){lastGradeScaleKey=key;$("gradeScaleStatus").textContent="لا يوجد معيار محفوظ. أدخل الحدود الرسمية المعتمدة قبل الاستيراد.";return;}
   fields.pass.value=scale.pass_mark??"";
   for(const [label,fieldKey] of [["أ","A"],["ب","B"],["ج","C"],["د","D"]]){
    const band=(scale.grade_definitions||[]).find(item=>item.label===label);
    if(band)fields[fieldKey].value=band.min??"";
   }
   lastGradeScaleKey=key;
   $("gradeScaleStatus").textContent="معيار محفوظ • الإصدار "+String(scale.version||"—");
  }catch(error){$("gradeScaleStatus").textContent=error?.message||"تعذر قراءة المعيار.";}
 })();
 gradeScaleRequest={key,promise};
 try{await promise;}finally{if(gradeScaleRequest?.promise===promise)gradeScaleRequest=null;}
}
async function saveGradeScale(){
 if(busy||!liveBootstrap?.capabilities?.can_import)return;
 const {periodId,className}=currentAcademicContext(),subjectId=$("gradeScaleSubject").value;
 if(!periodId||!className||!subjectId){$("gradeScaleStatus").textContent="حدد العام والفصل والشعبة والمادة.";return;}
 const pass=Number($("scalePassMark").value),a=Number($("scaleGradeA").value),b=Number($("scaleGradeB").value);
 const cVal=Number($("scaleGradeC").value),d=Number($("scaleGradeD").value);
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
  const data=await academicRequest("grade_scale",{period_id:periodId,class_name:className,subject_id:subjectId,
   stage_label:stageLabelForClass(className),pass_mark:pass,grade_definitions:definitions,
   excluded_statuses:["غائب","منقول","معفى","منسحب","محروم","غير معروف"]});
  $("gradeScaleStatus").textContent="تم حفظ المعيار الرسمي • الإصدار "+String(data.grade_scale?.version||"—")+
   ". ستُحفظ نسخة منه مع كل استيراد جديد.";
 }catch(error){$("gradeScaleStatus").textContent=error?.message||"تعذر حفظ المعيار.";}
 finally{saveGradeScaleButton.disabled=false;}
}

stageButton?.addEventListener("click",()=>void stageFiles());
saveGradeScaleButton?.addEventListener("click",()=>void saveGradeScale());
$("gradeScaleSubject")?.addEventListener("change",()=>void loadGradeScale());
refreshImportsButton?.addEventListener("click",()=>void loadImports(true));
$("searchStudent")?.addEventListener("click",()=>void searchStudents());
$("historyQuery")?.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();void searchStudents();}});
$("loadMoreHistory")?.addEventListener("click",()=>{if(selectedHistoryStudentId!=null&&historyNextOffset!=null){historyOffset=historyNextOffset;void loadStudentTimeline(selectedHistoryStudentId,null,true);}});
$("includePreviousVersions")?.addEventListener("change",()=>{if(selectedHistoryStudentId!=null)void loadStudentTimeline(selectedHistoryStudentId);});
button.addEventListener("click",processFiles);updateSelection();void loadAcademicBootstrap();
