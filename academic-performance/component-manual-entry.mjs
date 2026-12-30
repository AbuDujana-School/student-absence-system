import { normalizeManualScoreRows, chooseManualTeacher, resolveManualStudentLink, sortManualStudents } from "./component-manual-entry-core.mjs";
const byId=id=>document.getElementById(id);
const create=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
const uuidLike=value=>typeof value==="string"&&/^[0-9a-f-]{36}$/i.test(value);
export function initManualComponentEntry({apiRequest,getBootstrap,sortClasses}){
 const root=byId("componentManualEntry");if(!root||root.dataset.initialized==="1")return;
 root.dataset.initialized="1";
 const classSelect=byId("componentManualClass"),subjectSelect=byId("componentManualSubject"),teacherSelect=byId("componentManualTeacher");
 const status=byId("componentManualStatus"),teacherStatus=byId("componentManualTeacherStatus");
 const batchLabel=byId("componentManualBatchLabel"),loadButton=byId("componentManualLoad"),saveButton=byId("componentManualSave");
 const rosterPanel=byId("componentManualRoster"),tableHost=byId("componentManualTableHost"),historyHost=byId("componentManualHistory");
 const search=byId("componentManualStudentSearch");
 let kind="continuous",context=null,busy=false;
 const maximum=()=>kind==="continuous"?40:60;
 const periodId=()=>byId("academicTerm")?.value||"";
 const bootstrap=()=>getBootstrap?.()||null;
 const fmt=value=>new Intl.NumberFormat("ar-OM").format(Number(value)||0);
 function say(message,error=false){status.textContent=message;status.dataset.state=error?"error":"ok";}
 function options(select,rows,labeler,placeholder){
  select.replaceChildren(new Option(placeholder,""));
  for(const row of rows)select.append(new Option(labeler(row),String(row.value)));
 }
 function currentKindLabel(){return kind==="continuous"?"التقويم المستمر (40)":"الاختبار النهائي (60)";}
 function populate(){
  const data=bootstrap();if(!data||data.principal?.is_general_admin!==true)return;
  const classes=typeof sortClasses==="function"?sortClasses(data.scope?.classes||[]):[...(data.scope?.classes||[])].sort();
  const subjects=(data.archive?.academic_subjects||[]).filter(s=>s.is_active!==false).sort((a,b)=>String(a.name).localeCompare(String(b.name),"ar"));
  const selectedClass=classSelect.value,selectedSubject=subjectSelect.value;
  options(classSelect,classes.map(value=>({value})),row=>row.value,"اختر الشعبة");
  options(subjectSelect,subjects.map(s=>({value:s.id,name:s.name})),row=>row.name,"اختر المادة");
  if(classes.includes(selectedClass))classSelect.value=selectedClass;
  if(subjects.some(s=>String(s.id)===selectedSubject))subjectSelect.value=selectedSubject;
 }
 function setKind(next){
  if(!["continuous","final"].includes(next))return;
  kind=next;context=null;rosterPanel.hidden=true;historyHost.hidden=true;tableHost.replaceChildren();
  for(const button of root.querySelectorAll("[data-manual-kind]")){
   const active=button.dataset.manualKind===kind;button.classList.toggle("is-active",active);button.setAttribute("aria-pressed",String(active));
  }
  const limit=maximum();for(const input of root.querySelectorAll("[data-manual-score]"))input.max=String(limit);
  say("تم اختيار "+currentKindLabel()+". حمّل طلاب الشعبة لإدخال الدفعة.");
 }
 function fillTeacherChoices(data){
  const teachers=Array.isArray(data.teachers)?data.teachers:[];
  teacherSelect.replaceChildren(new Option("اختر المعلم يدوياً عند الحاجة",""));
  for(const t of teachers)teacherSelect.append(new Option(String(t.name)+" — رقم "+t.id,String(t.id)));
  if(data.teacher_match_status==="exact"&&data.matched_teachers?.length===1){
   const matched=data.matched_teachers[0];teacherSelect.value=String(matched.id);teacherSelect.disabled=true;
   teacherStatus.textContent="تطابق وحيد مؤكد مع الجدول المرتبط بالفترة: "+matched.name+". ثُبّت المعلم آلياً.";
   teacherStatus.dataset.state="exact";
  }else{
   teacherSelect.disabled=false;teacherSelect.value="";
   if(data.teacher_match_status==="ambiguous"){
    teacherStatus.textContent="وجد النظام أكثر من معلم مرتبط بالمادة والشعبة. اختر المعلم الصحيح يدوياً قبل الحفظ: "+data.matched_teachers.map(t=>t.name).join("، ");
   }else teacherStatus.textContent="لم يجد النظام تطابقاً وحيداً مؤكداً في الجدول. اختر المعلم الصحيح يدوياً قبل الحفظ.";
   teacherStatus.dataset.state="manual";
  }
 }
 function makeStudentOptions(selectedId){
  const select=create("select","ap-manual-student-select");select.required=true;select.dataset.manualStudent="1";
  select.append(new Option("اختر الطالب الصحيح",""));
  for(const student of context.students){
   const label=String(student.student_name)+" — رقم "+student.id;
   select.append(new Option(label,String(student.id)));
  }
  if(selectedId!==undefined&&selectedId!==null)select.value=String(selectedId);
  return select;
 }
 function appendRow(student=null,score=null,isExisting=false){
  const tr=create("tr","ap-manual-score-row");tr.dataset.dirty=isExisting?"0":"1";
  const sourceCell=create("td"),source=create("input","ap-manual-source-name");
  source.type="text";source.maxLength=240;source.placeholder="اسم الطالب كما ورد في المصدر";source.value=student?.student_name||"";
  source.addEventListener("input",()=>{
   tr.dataset.dirty="1";
   try{
    const matched=resolveManualStudentLink(source.value,context.students);
    studentSelect.value=String(matched.studentId);
   }catch(error){
    studentSelect.value="";
   }
   updateSaveState();
  });
  sourceCell.append(source);
  const studentCell=create("td"),studentSelect=makeStudentOptions(student?.id);
  studentSelect.addEventListener("change",()=>{tr.dataset.dirty="1";updateSaveState();});
  studentCell.append(studentSelect);
  const scoreCell=create("td"),scoreInput=create("input","ap-manual-score-input");
  scoreInput.type="number";scoreInput.min="0";scoreInput.max=String(maximum());scoreInput.step="0.5";
  scoreInput.inputMode="decimal";scoreInput.placeholder="—";scoreInput.dataset.manualScore="1";
  scoreInput.value=score===null||score===undefined?"":String(score);
  scoreInput.addEventListener("input",()=>{tr.dataset.dirty="1";updateSaveState();});
  scoreCell.append(scoreInput);
  const actions=create("td"),remove=create("button","ap-manual-remove","إزالة");
  remove.type="button";remove.setAttribute("aria-label","إزالة صف الإدخال");
  remove.addEventListener("click",()=>{tr.remove();updateSaveState();});
  actions.append(remove);tr.append(sourceCell,studentCell,scoreCell,actions);tableHost.querySelector("tbody")?.append(tr);
  return tr;
 }
 function renderRows(data){
  tableHost.replaceChildren();
  const table=create("table","ap-manual-table"),thead=create("thead"),head=create("tr");
  for(const title of ["اسم الطالب في المصدر","ربط الطالب في سجل المدرسة","الدرجة من "+maximum(),"إجراء"])head.append(create("th","",title));
  thead.append(head);const tbody=create("tbody");table.append(thead,tbody);
  for(const student of sortManualStudents(data.students||[])){
   const score=data.current_scores?.[String(student.id)];
   appendRow(student,score===undefined?null:score,score!==undefined);
  }
  tableHost.append(table);
  byId("componentManualRosterTitle").textContent=String(data.class_name)+" • "+data.subject_name+" • "+currentKindLabel();
  byId("componentManualRosterMeta").textContent=fmt((data.students||[]).length)+" طالباً في السجل. الدرجات الموجودة معروضة للمراجعة، ولن تُرسل مجدداً إلا عند تعديلها.";
  const n=Number(data.next_batch_number)||1;
  batchLabel.value=batchLabel.value.trim()||("الدفعة "+n);
  byId("componentManualBatchCaption").textContent="الدفعة التالية رقم "+n;
  renderHistory(data.batches||[]);
  rosterPanel.hidden=false;updateSaveState();
 }
 function renderHistory(batches){
  historyHost.replaceChildren();historyHost.hidden=!batches.length;
  if(!batches.length)return;
  historyHost.append(create("strong","","سجل الدفعات المحفوظة"));
  const list=create("div","ap-manual-history-list");
  for(const batch of [...batches].sort((a,b)=>Number(b.batch_number)-Number(a.batch_number))){
   const item=create("div","ap-manual-history-item");
   const when=batch.created_at?new Date(batch.created_at).toLocaleString("ar-OM"):"";
   item.append(create("b","",String(batch.batch_label||("الدفعة "+batch.batch_number))),
    create("span","",fmt(batch.rows_count)+" سجلاً • "+(batch.teacher_binding_source==="manual"?"ربط معلم يدوي":"ربط المعلم من الجدول")),
    create("small","",(batch.created_by||"")+ (when?" • "+when:"")));
   list.append(item);
  }
  historyHost.append(list);
 }
 function visibleSearch(){
  const q=String(search.value||"").trim().toLocaleLowerCase("ar");
  for(const row of tableHost.querySelectorAll("tbody tr")){
   const source=row.querySelector(".ap-manual-source-name")?.value||"";
   const student=row.querySelector("[data-manual-student]")?.selectedOptions?.[0]?.textContent||"";
   row.hidden=Boolean(q&&!((source+" "+student).toLocaleLowerCase("ar").includes(q)));
  }
 }
 function updateSaveState(){
  const hasDirty=[...tableHost.querySelectorAll("tbody tr")].some(row=>row.dataset.dirty==="1"&&row.querySelector("[data-manual-score]")?.value.trim()!=="");
  saveButton.disabled=busy||!context||!hasDirty||!batchLabel.value.trim()||!teacherSelect.value;
 }
 async function loadContext(){
  if(busy)return;
  const period=periodId(),cls=classSelect.value,subject=subjectSelect.value;
  if(!uuidLike(period)||!cls||!uuidLike(subject)){say("حدد الفترة الدراسية والشعبة والمادة أولاً.",true);return;}
  busy=true;loadButton.disabled=true;saveButton.disabled=true;tableHost.replaceChildren();rosterPanel.hidden=true;historyHost.hidden=true;
  say("جارٍ تحميل سجل طلاب الشعبة والتحقق من إسناد المعلم...");
  try{
   const result=await apiRequest("component_manual_context",{period_id:period,class_name:cls,subject_id:subject,kind});
   context=result.context;
   if(!context||context.class_name!==cls||context.subject_id!==subject||context.kind!==kind)throw new Error("تعذر مطابقة سياق الإدخال المختار.");
   fillTeacherChoices(context);renderRows(context);
   const teacherMessage=context.teacher_match_status==="exact"?"تم التعرف على المعلم من الجدول.":"يلزم ربط المعلم يدوياً قبل حفظ الدفعة.";
   say("تم تحميل "+fmt(context.students.length)+" طالباً. "+teacherMessage);
  }catch(error){context=null;teacherStatus.textContent="لم يكتمل التحقق من المعلم.";teacherSelect.disabled=false;say(error.message||"تعذر تحميل بيانات الشعبة.",true);}
  finally{busy=false;loadButton.disabled=false;updateSaveState();}
 }
 async function saveBatch(){
  if(busy||!context)return;
  try{
   const teacher=chooseManualTeacher(context,teacherSelect.value);
   const records=[...tableHost.querySelectorAll("tbody tr")].filter(row=>row.dataset.dirty==="1").map(row=>({
    studentId:row.querySelector("[data-manual-student]")?.value,
    sourceName:row.querySelector(".ap-manual-source-name")?.value,
    score:row.querySelector("[data-manual-score]")?.value
   }));
   const rows=normalizeManualScoreRows(records,maximum(),context.students.map(s=>s.id));
   busy=true;saveButton.disabled=true;loadButton.disabled=true;
   say("جارٍ حفظ "+fmt(rows.length)+" سجلاً في الأرشيف المركزي...");
   const result=await apiRequest("component_manual_save",{
    period_id:context.period_id,class_name:context.class_name,subject_id:context.subject_id,
    kind,teacher_id:teacher.teacherId,batch_label:batchLabel.value.trim(),rows
   });
   const batch=result.batch||{};
   say("تم حفظ الدفعة رقم "+fmt(batch.batch_number||"—")+" بنجاح. حُفظ "+fmt(batch.rows_count||rows.length)+" سجلاً، مع الاحتفاظ بالنسخ السابقة.");
   window.dispatchEvent(new CustomEvent("academic:components-updated",{detail:{className:context.class_name,subjectName:context.subject_name}}));
   batchLabel.value="";
   busy=false;
   await loadContext();
  }catch(error){say(error.message||"تعذر حفظ الدفعة.",true);}
  finally{busy=false;loadButton.disabled=false;updateSaveState();}
 }
 root.querySelectorAll("[data-manual-kind]").forEach(button=>button.addEventListener("click",()=>{setKind(button.dataset.manualKind);}));
 classSelect.addEventListener("change",()=>{context=null;rosterPanel.hidden=true;historyHost.hidden=true;updateSaveState();});
 subjectSelect.addEventListener("change",()=>{context=null;rosterPanel.hidden=true;historyHost.hidden=true;updateSaveState();});
 teacherSelect.addEventListener("change",updateSaveState);
 batchLabel.addEventListener("input",updateSaveState);
 byId("componentManualLoad").addEventListener("click",()=>void loadContext());
 saveButton.addEventListener("click",()=>void saveBatch());
 byId("componentManualAddRow").addEventListener("click",()=>{appendRow(null,null,false);updateSaveState();});
 search.addEventListener("input",visibleSearch);
 window.addEventListener("academic:subjects-updated",()=>{populate();say("تم تحديث دليل المواد؛ أصبحت المادة الجديدة متاحة للاختيار.");});
 byId("academicTerm")?.addEventListener("change",()=>{context=null;rosterPanel.hidden=true;historyHost.hidden=true;updateSaveState();});
 populate();
 if(bootstrap()?.capabilities?.can_manage_component_archive===true)root.hidden=false;
}
