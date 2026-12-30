import { normalizeArabicText } from "./oman-portal-parser.mjs";
import { normalizeNumericText, computeGroupMetrics } from "./mastery-engine.mjs";

export function validateComponent(component, expectedKind, subjects, classes) {
  if (!component || !["continuous","final","full"].includes(expectedKind) || component.kind !== expectedKind)
    throw new Error("COMPONENT_KIND_MISMATCH");
  if (!classes.includes(component.className)) throw new Error("COMPONENT_CLASS_UNKNOWN");
  const hint=normalizeArabicText(component.subject);
  const candidates=subjects.filter(s=>s.is_active!==false && [s.name,...(s.aliases||[])].some(n=>normalizeArabicText(n)===hint));
  if (!hint || candidates.length!==1) throw new Error("COMPONENT_SUBJECT_AMBIGUOUS");
  const max=expectedKind==="full"?100:expectedKind==="final"?60:40;
  const names=new Set();
  if (!component.records?.length || component.records.length>1000) throw new Error("COMPONENT_ROW_LIMIT");
  const rows=component.records.map(r=>{
    const name=String(r.name??"").trim().normalize("NFKC").replace(/\s+/g," ");
    if (!name || name.length>240 || names.has(name)) throw new Error("COMPONENT_DUPLICATE_NAME");
    names.add(name);
    const value=normalizeNumericText(r.score);
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) || Number(value)>max) throw new Error("COMPONENT_INVALID_SCORE");
    return {name,score:Number(value)};
  });
  return {kind:expectedKind,className:component.className,subjectId:candidates[0].id,subjectName:candidates[0].name,rows};
}

export function summarizeArchivedComponents(records) {
  const groups=new Map();
  for(const item of records){
    const key=JSON.stringify([item.class_name,item.subject_id]);
    if(!groups.has(key))groups.set(key,{class_name:item.class_name,subject_id:item.subject_id,subject_name:item.subject_name,continuous:null,final:null,full:null});
    const group=groups.get(key);
    if(!["continuous","final","full"].includes(item.kind)||group[item.kind])throw new Error("COMPONENT_ARCHIVE_CONFLICT");
    group[item.kind]=item;
  }
  return [...groups.values()].map(group=>{
    if(group.full&&(group.continuous||group.final))throw new Error("COMPONENT_ARCHIVE_CONFLICT");
    const rows=new Map();
    for(const kind of ["continuous","final"])for(const row of group[kind]?.rows||[]){
      const id=String(row.student_id);
      if(!rows.has(id)) rows.set(id,{continuous:null,final:null});
      rows.get(id)[kind]=Number(row.score);
    }
    return {...group,metrics:computeGroupMetrics([...rows.values()])};
  }).sort((a,b)=>a.class_name.localeCompare(b.class_name,"ar",{numeric:true})||a.subject_name.localeCompare(b.subject_name,"ar"));
}

// Class keys in the component archive follow the official section/grade format.
export function finalMasteryScope(type,key){
 if(type==="school"&&key==="school")return {};
 if(type==="class"&&typeof key==="string"&&key)return {class_name:key};
 if(type==="subject"&&typeof key==="string"&&key)return {subject_name:key};
 if(type==="grade"&&["9","10","11","12"].includes(key))return {grade:key};
 throw new Error("نطاق نسبة الإتقان في الاختبار النهائي غير صالح.");
}
export function finalMasteryImpact(baseline,current){
 if(!baseline?.tested_count||!current?.tested_count||baseline.mastery_pct==null||current.mastery_pct==null)return null;
 const a=Number(baseline.mastery_pct),b=Number(current.mastery_pct);
 if(!Number.isFinite(a)||!Number.isFinite(b))return null;
 return Math.round((b-a)*100)/100;
}
