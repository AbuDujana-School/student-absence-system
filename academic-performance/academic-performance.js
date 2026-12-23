"use strict";
const $=id=>document.getElementById(id);
const input=$("excelFiles"),drop=$("dropzone"),button=$("processFiles");
const selected=[];
const MAX_FILES_PER_BATCH=20,MAX_BATCH_BYTES=100*1024*1024,MAX_BATCH_ROWS=100000,MAX_BATCH_CELLS=1000000,WORKER_TIMEOUT_MS=120000;
let parsed=[],busy=false;
function status(value){$("selectionSummary").textContent=value;}
function bytes(value){return value<1024?value+" B":value<1048576?(value/1024).toFixed(1)+" KB":(value/1048576).toFixed(1)+" MB";}
function count(value){return new Intl.NumberFormat("ar-OM").format(value);}
function contextError(){
 const year=$("academicYear").value.trim(),term=$("academicTerm").value,className=$("className").value.trim();
 if(!/^\d{4}\/\d{4}$/.test(year)||Number(year.slice(5))!==Number(year.slice(0,4))+1)return"أدخل العام الدراسي بالصيغة 2026/2027.";
 if(!term)return"اختر الفصل الدراسي.";
 if(!className)return"أدخل رمز الشعبة كما هو مخزن في النظام.";
 return"";
}
function updateSelection(){
 const size=selected.reduce((sum,file)=>sum+file.size,0);
 status(selected.length?selected.length+" ملف • "+bytes(size)+" • معاينة على هذا الجهاز":"لم يتم اختيار ملفات بعد");
 button.disabled=!selected.length||busy||Boolean(contextError());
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
 input.value="";updateSelection();
 if(rejected)status($("selectionSummary").textContent+" • تم استبعاد "+rejected+" ملف لمخالفته حدود النوع أو الحجم أو العدد");
}
input.addEventListener("change",event=>addFiles(event.target.files));
for(const name of["dragenter","dragover"])drop.addEventListener(name,event=>{event.preventDefault();drop.classList.add("is-dragging");});
for(const name of["dragleave","drop"])drop.addEventListener(name,event=>{event.preventDefault();drop.classList.remove("is-dragging");});
drop.addEventListener("drop",event=>addFiles(event.dataTransfer&&event.dataTransfer.files));
for(const id of["academicYear","academicTerm","className"])$(id).addEventListener("input",updateSelection);
$("academicTerm").addEventListener("change",updateSelection);
function renderFileResult(result){
 const card=document.createElement("article");card.className="ap-file-card"+(result.error?" ap-file-card-error":"");
 const head=document.createElement("div");head.className="ap-file-head";
 const wrap=document.createElement("div"),name=document.createElement("div"),meta=document.createElement("div");
 name.className="ap-file-name";name.textContent=result.fileName||"ملف دون اسم";meta.className="ap-file-meta";
 const flag=document.createElement("span");flag.className="ap-file-status";
 if(result.error){
  flag.classList.add("ap-file-status-error");flag.textContent="تعذر تحليل هذا الملف";meta.textContent=result.error;
  wrap.append(name,meta);head.append(wrap,flag);card.append(head);return card;
 }
 const inspected=window.AcademicImportCore.inspectWorkbookFile(result,$("className").value.trim(),null,[]);
 meta.textContent=inspected.sheets.length+" ورقة • بصمة SHA-256: "+inspected.sha256.slice(0,16)+"…";
 wrap.append(name,meta);flag.textContent="تمت القراءة محلياً";head.append(wrap,flag);card.append(head);
 const list=document.createElement("div");list.className="ap-sheet-list";
 for(const sheet of inspected.sheets){
  const row=document.createElement("div");row.className="ap-sheet";
  const left=document.createElement("div"),title=document.createElement("strong"),detail=document.createElement("small");
  title.textContent=sheet.name;
  detail.textContent=sheet.extraction.ok
   ?count(sheet.extraction.rowCount)+" سجل • "+count(sheet.extraction.numericScoreCount)+" درجة رقمية • "+(sheet.extraction.duplicateRows.length?"تكرارات أسماء تحتاج مراجعة":"لا تكرار داخل هذه الورقة")
   :sheet.extraction.error;
  left.append(title,detail);
  const subject=document.createElement("span");subject.className="ap-sheet-tag";
  subject.textContent=sheet.subject.status==="matched"
   ?"مادة مقترحة: "+sheet.subject.subject.name+" • تأكيد مطلوب"
   :sheet.subject.status==="ambiguous"
    ?"مواد محتملة: "+sheet.subject.candidates.map(item=>item.name).join("، ")
    :"اقتراح اسم الملف: "+(sheet.subject.suggestion||"يرجى تحديد المادة");
  row.append(left,subject);list.append(row);
  if(sheet.extraction.ok&&sheet.extraction.duplicateRows.length){
   const warning=document.createElement("div");warning.className="ap-duplicate";
   warning.textContent="أسماء مكررة: "+sheet.extraction.duplicateRows.slice(0,5).map(item=>item.name).join("، ")+" — لن تدمج تلقائياً.";
   list.append(warning);
  }
 }
 card.append(list);return card;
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
    rowTotal+=result.rowCount;cellTotal+=result.cellCount;successCount++;parsed.push(result);
   }catch(fileError){
    errorCount++;parsed.push({fileName:file.name,error:fileError&&fileError.message?fileError.message:"تعذر تحليل الملف."});
    if(fileError&&fileError.workerFailed&&worker){worker.terminate();worker=null;}
   }
   const percent=Math.round(((index+1)/selected.length)*100);
   $("overallProgress").textContent=percent+"%";$("overallProgressBar").style.width=percent+"%";
  }
  for(const result of parsed)$("fileResults").append(renderFileResult(result));
  $("fileCount").textContent=count(parsed.length)+" ملفات";$("resultsPanel").hidden=false;
  $("processingTitle").textContent=errorCount?"اكتملت الدفعة مع ملفات تحتاج مراجعة":"اكتملت القراءة المحلية";
  $("processingMessage").textContent="نجح تحليل "+count(successCount)+" ملف، وتعذر تحليل "+count(errorCount)+" ملف. إجمالي الصفوف المقروءة: "+count(rowTotal)+". لم تُرفع أي بيانات ولم يتم اعتماد أي نتيجة.";
 }catch(fatalError){
  $("processingTitle").textContent="توقفت المعالجة";$("processingMessage").textContent=fatalError&&fatalError.message?fatalError.message:"تعذر إتمام قراءة الملفات.";
 }finally{if(worker)worker.terminate();busy=false;updateSelection();}
}
button.addEventListener("click",processFiles);updateSelection();
