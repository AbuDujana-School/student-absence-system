// Edge-runtime-local validator mirrored from academic-performance/component-archive.mjs.
// Keep this dependency within the deployable function bundle; the browser module owns its
// separate presentation helpers and both modules use the same normalization rules.
function normalizeArabicText(value:unknown):string{
 return String(value??"")
  .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g,"")
  .replace(/\u0640/g,"").replace(/[أإآ]/g,"ا").replace(/ى/g,"ي").replace(/ة/g,"ه")
  .replace(/\s+/g," ").trim();
}
function normalizeNumericText(value:unknown):string{
 if(value===null||value===undefined)return "";
 return String(value).replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-0x0660))
  .replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-0x06f0)).replace(/٬/g,"").replace(/٫/g,".").trim();
}
export function validateComponent(component:any,expectedKind:string,subjects:any[],classes:string[]){
 if(!component||!["continuous","final"].includes(expectedKind)||component.kind!==expectedKind)
  throw new Error("COMPONENT_KIND_MISMATCH");
 if(!classes.includes(component.className))throw new Error("COMPONENT_CLASS_UNKNOWN");
 const hint=normalizeArabicText(component.subject);
 const candidates=subjects.filter(s=>s.is_active!==false&&[s.name,...(s.aliases||[])].some(n=>normalizeArabicText(n)===hint));
 if(!hint||candidates.length!==1)throw new Error("COMPONENT_SUBJECT_AMBIGUOUS");
 const max=expectedKind==="final"?60:40,names=new Set<string>();
 if(!component.records?.length||component.records.length>1000)throw new Error("COMPONENT_ROW_LIMIT");
 const rows=component.records.map((r:any)=>{
  const name=String(r.name??"").trim().normalize("NFKC").replace(/\s+/g," ");
  if(!name||name.length>240||names.has(name))throw new Error("COMPONENT_DUPLICATE_NAME");
  names.add(name);
  const value=normalizeNumericText(r.score);
  if(!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)||Number(value)>max)
   throw new Error("COMPONENT_INVALID_SCORE");
  return{name,score:Number(value)};
 });
 return{kind:expectedKind,className:component.className,subjectId:candidates[0].id,subjectName:candidates[0].name,rows};
}
