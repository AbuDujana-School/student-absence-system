const fmt=value=>new Intl.NumberFormat("ar-OM").format(Number(value)||0);
function node(tag,className,text){const item=document.createElement(tag);if(className)item.className=className;if(text!==undefined)item.textContent=String(text);return item;}
export function normalizeComponentCorrection(rawScore,maxScore,rawReason){
 const digits={"٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9","۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9"};
 const text=String(rawScore??"").replace(/[٠-٩۰-۹]/g,c=>digits[c]).replace(/٫/g,".").replace(/[٬,\s]/g,"").trim();
 if(![40,60,100].includes(Number(maxScore))||!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text))throw new Error("أدخل درجة رقمية صحيحة.");
 const score=Number(text),reason=String(rawReason??"").trim();
 if(!Number.isFinite(score)||score<0||score>Number(maxScore))throw new Error("الدرجة يجب أن تكون بين صفر و"+maxScore+".");
 if(reason.length<5||reason.length>500)throw new Error("اكتب سبب التعديل بوضوح (5 أحرف على الأقل).");
 return{score,reason};
}
export function initComponentStudentControl({root,apiRequest,getPeriod,canManage}){
 if(!root)return{setStudent(){},refresh(){}};
 if(root.dataset.initialized==="1")return root.__componentStudentControl||{setStudent(){},refresh(){}};
 root.dataset.initialized="1";
 const status=root.querySelector("#componentStudentGradesStatus"),list=root.querySelector("#componentStudentGradesList");
 const studentName=root.querySelector("#componentStudentGradesName"),periodName=root.querySelector("#componentStudentGradesPeriod");
 let selected=null,requestSequence=0,busy=false;
 const maximum=kind=>kind==="full"?100:kind==="continuous"?40:60;
 const kindLabel=kind=>kind==="full"?"درجة كلية من 100":kind==="continuous"?"التقويم المستمر":"الاختبار النهائي";
 function say(message,isError=false){status.textContent=message;status.dataset.state=isError?"error":"";}
 function displayNumber(value){return value===null||value===undefined?"غير مسجل":fmt(value);}
 function clearEditors(){root.querySelectorAll(".ap-component-control-editor-row").forEach(item=>{item.previousElementSibling?.querySelector("button")?.removeAttribute("disabled");item.remove();});}
 function renderGrades(grades){
  clearEditors();list.replaceChildren();
  if(!grades.length){list.append(node("p","ap-component-control-empty","لا توجد كشوف مكونات محفوظة للطالب في هذه الفترة."));return;}
  const wrap=node("div","ap-component-control-table-wrap"),table=node("table","ap-component-control-table");
  const thead=node("thead"),head=node("tr");
  for(const label of ["المادة","الشعبة","نوع الدرجة","الدرجة","مصدر الكشف","المعلم","الإجراء"])head.append(node("th","",label));
  thead.append(head);const tbody=node("tbody");
  for(const grade of grades){
   const row=node("tr");row.dataset.versionId=String(grade.version_id||"");
   row.append(node("td","ap-component-control-subject",grade.subject_name||"مادة غير محددة"),node("td","",grade.class_name||"—"),
    node("td","",kindLabel(grade.kind)),node("td","ap-component-control-mark",displayNumber(grade.score)+" / "+maximum(grade.kind)),
    node("td","ap-component-control-source",grade.source_kind==="manual"?"تصحيح/إدخال يدوي":(grade.file_name||"كشف Excel")),
    node("td","",Array.isArray(grade.teacher_names)?grade.teacher_names.join("، "):"—"));
   const actions=node("td","ap-component-control-actions"),edit=node("button","ap-secondary",grade.score===null?"إدخال الدرجة":"تعديل الدرجة");
   edit.type="button";edit.disabled=!grade.version_id;edit.addEventListener("click",()=>openEditor(row,grade,edit));actions.append(edit);row.append(actions);tbody.append(row);
  }
  table.append(thead,tbody);wrap.append(table);list.append(wrap);
 }
 function closeEditor(row,button){if(row.nextElementSibling?.classList.contains("ap-component-control-editor-row"))row.nextElementSibling.remove();button.disabled=false;}
 function openEditor(row,grade,button){
  if(row.nextElementSibling?.classList.contains("ap-component-control-editor-row")){closeEditor(row,button);return;}
  clearEditors();
  const editorRow=node("tr","ap-component-control-editor-row"),cell=node("td");cell.colSpan=7;
  const panel=node("div","ap-component-control-editor");
  panel.append(node("strong","",grade.score===null?"إدخال درجة للطالب في "+grade.subject_name:"تصحيح درجة "+grade.subject_name),
   node("small","","الدرجة الحالية: "+displayNumber(grade.score)+" • الحد الأعلى: "+maximum(grade.kind)));
  const fields=node("div","ap-component-control-editor-fields");
  const scoreLabel=node("label","");scoreLabel.append(node("span","","الدرجة الجديدة"));
  const scoreInput=node("input","");scoreInput.type="text";scoreInput.inputMode="decimal";scoreInput.autocomplete="off";
  scoreInput.placeholder="مثال: ٣٥ أو 35.5";scoreInput.value=grade.score===null?"":String(grade.score);scoreLabel.append(scoreInput);
  const reasonLabel=node("label","");reasonLabel.append(node("span","","سبب التعديل (إلزامي)"));
  const reasonInput=node("textarea","");reasonInput.rows=2;reasonInput.maxLength=500;reasonInput.placeholder="مثال: تصحيح بناءً على مراجعة كشف الدرجات.";reasonLabel.append(reasonInput);
  fields.append(scoreLabel,reasonLabel);
  const actions=node("div","ap-component-control-editor-actions"),save=node("button","ap-primary","حفظ التصحيح"),cancel=node("button","ap-secondary","إلغاء");
  save.type="button";cancel.type="button";const localStatus=node("p","ap-component-control-editor-status","");
  cancel.addEventListener("click",()=>closeEditor(row,button));
  save.addEventListener("click",async()=>{
   if(busy||!selected)return;let correction;
   try{correction=normalizeComponentCorrection(scoreInput.value,maximum(grade.kind),reasonInput.value);}
   catch(error){localStatus.textContent=error.message;localStatus.dataset.state="error";return;}
   const old=grade.score===null?"غير مسجل":String(grade.score);
   if(!confirm("تأكيد تعديل درجة "+selected.name+" في "+grade.subject_name+"؟\nمن "+old+" إلى "+correction.score+" من "+maximum(grade.kind)+".\nسيُحفظ سبب التعديل والدرجة السابقة في سجل التدقيق."))return;
   busy=true;save.disabled=true;cancel.disabled=true;scoreInput.disabled=true;reasonInput.disabled=true;localStatus.textContent="جارٍ حفظ التصحيح وإنشاء نسخة موثقة...";
   try{
    await apiRequest("component_correct_score",{period_id:String(getPeriod()||""),version_id:String(grade.version_id),student_id:Number(selected.id),
     expected_score:grade.score===null?null:Number(grade.score),score:correction.score,reason:correction.reason});
    window.dispatchEvent(new CustomEvent("academic:components-updated"));
    say("تم حفظ الدرجة الجديدة. النسخة السابقة وسبب التعديل محفوظان في سجل التدقيق.");await load();
   }catch(error){
    localStatus.textContent=error?.message||"تعذر حفظ التصحيح.";localStatus.dataset.state="error";
    save.disabled=false;cancel.disabled=false;scoreInput.disabled=false;reasonInput.disabled=false;
   }finally{busy=false;}
  });
  actions.append(save,cancel);panel.append(fields,actions,localStatus);cell.append(panel);editorRow.append(cell);row.after(editorRow);button.disabled=true;
 }
 async function load(){
  if(!selected||!canManage())return;
  const period=String(getPeriod()||"");
  if(!period){say("اختر الفترة الدراسية لعرض درجات الطالب.",true);list.replaceChildren();return;}
  const sequence=++requestSequence;busy=true;say("جارٍ تحميل درجات الطالب في جميع المواد...");
  list.replaceChildren(node("p","ap-component-control-empty","جارٍ التحميل..."));
  try{
   const result=await apiRequest("component_student_grades",{period_id:period,student_id:Number(selected.id)});
   if(sequence!==requestSequence||String(getPeriod()||"")!==period)return;
   const data=result.student_grades||{};
   if(data.student){selected={...selected,...data.student,name:String(data.student.student_name||selected.name||"")};studentName.textContent=String(data.student.student_name||selected.name||"الطالب المحدد");}
   periodName.textContent=document.querySelector("#academicTerm")?.selectedOptions?.[0]?.textContent||"الفترة المحددة";
   busy=false;renderGrades(Array.isArray(data.grades)?data.grades:[]);
   say("تظهر الدرجات النشطة فقط. يمكن تعديل الدرجة أو إكمال الخانة الناقصة، مع توثيق السبب والاحتفاظ بالنسخة السابقة.");
  }catch(error){if(sequence===requestSequence){list.replaceChildren(node("p","ap-component-control-empty",error?.message||"تعذر تحميل درجات الطالب."));say(error?.message||"تعذر تحميل درجات الطالب.",true);}}
  finally{if(sequence===requestSequence)busy=false;}
 }
 function setStudent(studentId,student){
  if(!canManage()){root.hidden=true;return;}root.hidden=false;
  selected={id:Number(studentId),name:String(student?.student_name||"الطالب المحدد"),class_name:String(student?.class_name||"")};
  studentName.textContent=selected.name;void load();
 }
 document.querySelector("#academicTerm")?.addEventListener("change",()=>{if(selected)void load();});
 root.querySelector("#componentStudentGradesRefresh")?.addEventListener("click",()=>void load());
 if(!canManage())root.hidden=true;
 const api={setStudent,refresh:load};root.__componentStudentControl=api;return api;
}
