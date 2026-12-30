import { normalizeArabicText } from "./oman-portal-parser.mjs";
import { normalizeNumericText, computeGroupMetrics } from "./mastery-engine.mjs";

export function validateComponent(component, expectedKind, subjects, classes) {
  if (!component || !["continuous","final"].includes(expectedKind) || component.kind !== expectedKind)
    throw new Error("COMPONENT_KIND_MISMATCH");
  if (!classes.includes(component.className)) throw new Error("COMPONENT_CLASS_UNKNOWN");
  const hint=normalizeArabicText(component.subject);
  const candidates=subjects.filter(s=>s.is_active!==false && [s.name,...(s.aliases||[])].some(n=>normalizeArabicText(n)===hint));
  if (!hint || candidates.length!==1) throw new Error("COMPONENT_SUBJECT_AMBIGUOUS");
  const max=expectedKind==="final"?60:40;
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
    if(!groups.has(key))groups.set(key,{class_name:item.class_name,subject_id:item.subject_id,subject_name:item.subject_name,continuous:null,final:null});
    const group=groups.get(key);
    if(!["continuous","final"].includes(item.kind)||group[item.kind])throw new Error("COMPONENT_ARCHIVE_CONFLICT");
    group[item.kind]=item;
  }
  return [...groups.values()].map(group=>{
    const rows=new Map();
    for(const kind of ["continuous","final"])for(const row of group[kind]?.rows||[]){
      const id=String(row.student_id);
      if(!rows.has(id)) rows.set(id,{continuous:null,final:null});
      rows.get(id)[kind]=Number(row.score);
    }
    return {...group,metrics:computeGroupMetrics([...rows.values()])};
  }).sort((a,b)=>a.class_name.localeCompare(b.class_name,"ar",{numeric:true})||a.subject_name.localeCompare(b.subject_name,"ar"));
}
