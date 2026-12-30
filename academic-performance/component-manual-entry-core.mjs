const cleanText=value=>String(value??"").normalize("NFKC")
 .replace(/[ـ\u064B-\u065F\u0670]/g,"")
 .replace(/[\u200E\u200F\u202A-\u202E]/g,"")
 .replace(/[أإآٱ]/g,"ا").replace(/ى/g,"ي").replace(/\s+/g," ").trim();
function numericValue(value){
 const digits={"٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9",
  "۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9"};
 const normalized=String(value??"").replace(/[٠-٩۰-۹]/g,char=>digits[char]).replace(/٫/g,".").replace(/٬/g,"").replace(/,/g,"").trim();
 return normalized===""?null:Number(normalized);
}
export function normalizeManualScoreRows(rows,maxScore,allowedStudentIds){
 if(!Array.isArray(rows)||![40,60].includes(Number(maxScore)))throw new Error("INVALID_BATCH");
 const allowed=allowedStudentIds?new Set([...allowedStudentIds].map(Number)):null,seen=new Set(),result=[];
 for(const row of rows){
  const raw=String(row?.score??"").trim();if(!raw)continue;
  const studentId=Number(row?.studentId??row?.student_id),score=numericValue(raw),sourceName=String(row?.sourceName??row?.source_name??"").normalize("NFKC").replace(/\\s+/g," ").trim();
  if(!Number.isSafeInteger(studentId)||studentId<1||!sourceName||sourceName.length>240)throw new Error("STUDENT_LINK_REQUIRED");
  if(allowed&&!allowed.has(studentId))throw new Error("STUDENT_OUTSIDE_CLASS");
  if(seen.has(studentId))throw new Error("DUPLICATE_STUDENT");seen.add(studentId);
  if(score===null||!Number.isFinite(score)||score<0||score>Number(maxScore))throw new Error("SCORE_OUT_OF_RANGE");
  result.push({student_id:studentId,source_name:sourceName,score});
 }
 if(!result.length)throw new Error("NO_SCORES_ENTERED");
 return result.sort((a,b)=>a.student_id-b.student_id);
}
export function chooseManualTeacher(context,selectedTeacherId){
 const teachers=Array.isArray(context?.teachers)?context.teachers:[];
 const unique=[...new Map((Array.isArray(context?.matched_teachers)?context.matched_teachers:[]).map(t=>[Number(t.id),t])).values()];
 const selected=Number(selectedTeacherId||0);
 if(unique.length===1){
  if(selected&&selected!==Number(unique[0].id))throw new Error("EXACT_TEACHER_MISMATCH");
  return{teacherId:Number(unique[0].id),source:"timetable",name:unique[0].name};
 }
 const teacher=teachers.find(t=>Number(t.id)===selected);
 if(!teacher)throw new Error("MANUAL_TEACHER_REQUIRED");
 return{teacherId:Number(teacher.id),source:"manual",name:teacher.name};
}
export function resolveManualStudentLink(sourceName,roster,selectedStudentId){
 const name=cleanText(sourceName),students=Array.isArray(roster)?roster:[];
 if(!name)throw new Error("SOURCE_NAME_REQUIRED");
 const matches=students.filter(student=>cleanText(student.student_name??student.name)===name);
 if(matches.length===1&&!selectedStudentId)return{studentId:Number(matches[0].id),source:"exact",name:matches[0].student_name??matches[0].name};
 const selected=students.find(student=>Number(student.id)===Number(selectedStudentId));
 if(!selected)throw new Error(matches.length>1?"AMBIGUOUS_STUDENT_REQUIRES_MANUAL_LINK":"STUDENT_REQUIRES_MANUAL_LINK");
 return{studentId:Number(selected.id),source:"manual",name:selected.student_name??selected.name};
}
export function resolveManualSubjectLink(sourceName,catalogue,selectedSubjectId){
 const name=cleanText(sourceName),subjects=Array.isArray(catalogue)?catalogue:[];
 if(!name)throw new Error("SOURCE_SUBJECT_REQUIRED");
 const matches=subjects.filter(subject=>[subject.name,...(Array.isArray(subject.aliases)?subject.aliases:[])].some(alias=>cleanText(alias)===name));
 if(matches.length===1&&!selectedSubjectId)return{id:matches[0].id,source:"exact",name:matches[0].name};
 const selected=subjects.find(subject=>String(subject.id)===String(selectedSubjectId||""));
 if(!selected)throw new Error(matches.length>1?"AMBIGUOUS_SUBJECT_REQUIRES_MANUAL_LINK":"SUBJECT_REQUIRES_MANUAL_LINK");
 return{id:selected.id,source:"manual",name:selected.name};
}
export function sortManualStudents(roster){
 return[...(Array.isArray(roster)?roster:[])].sort((a,b)=>cleanText(a.student_name??a.name).localeCompare(cleanText(b.student_name??b.name),"ar",{numeric:true})||Number(a.id)-Number(b.id));
}
