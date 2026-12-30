/* Workbook parsing and row extraction stay inside the worker; only structured records return to the page. */
"use strict";

const MAX_FILE_BYTES=25*1024*1024;
const MAX_SHEETS=20;
const MAX_ROWS=20000;
const MAX_CELLS=250000;
const MAX_CELL_TEXT=10000;
let ready=false;

function ensureLibraries(){
  if(ready&&self.AcademicImportCore&&self.XLSX)return;
  if(!self.XLSX)importScripts("./vendor/xlsx.full.min.js");
  if(!self.AcademicImportCore)importScripts("./academic-import-core.js");
  if(!self.XLSX||!self.AcademicImportCore)throw new Error("تعذر تحميل محرك قراءة Excel.");
  ready=true;
}
async function sha256(buffer){
  if(!self.crypto||!self.crypto.subtle)throw new Error("المتصفح لا يدعم بصمة الملف الآمنة.");
  const digest=await self.crypto.subtle.digest("SHA-256",buffer);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
function validateCell(value,sheetName){
  if(value instanceof Date)return value.toISOString();
  if(value===null||value===undefined||["string","number","boolean"].includes(typeof value)){
    if(typeof value==="string"&&value.length>MAX_CELL_TEXT)throw new Error("يوجد نص طويل جداً في الورقة: "+sheetName);
    if(typeof value==="number"&&!Number.isFinite(value))throw new Error("قيمة رقمية غير صالحة في الورقة: "+sheetName);
    return value===undefined?null:value;
  }
  throw new Error("توجد خلية بصيغة غير مدعومة في الورقة: "+sheetName);
}
async function parseWorkbook(message){
  const fileName=String(message.fileName||"workbook.xlsx");
  try{
    ensureLibraries();
    const buffer=message.buffer;
    if(!(buffer instanceof ArrayBuffer)||!buffer.byteLength)throw new Error("الملف فارغ أو غير صالح.");
    if(buffer.byteLength>MAX_FILE_BYTES)throw new Error("حجم الملف يتجاوز 25 ميجابايت. قسّم الكشف ثم أعد المحاولة.");
    const extension=fileName.split(".").pop().toLowerCase();
    if(!["xlsx","xls","xlsm","xlsb"].includes(extension))throw new Error("صيغة الملف غير مدعومة.");

    const checksum=await sha256(buffer);
    const workbook=self.XLSX.read(buffer,{type:"array",cellDates:true,dense:true,WTF:true});
    const names=Array.isArray(workbook.SheetNames)?workbook.SheetNames:[];
    if(!names.length||names.length>MAX_SHEETS)throw new Error("يجب أن يحتوي الملف على ورقة واحدة إلى 20 ورقة.");

    const sheets=[];
    let rowTotal=0,cellTotal=0;
    for(let index=0;index<names.length;index++){
      const name=String(names[index]||"").trim();
      if(!name||name.length>120)throw new Error("اسم إحدى أوراق العمل غير صالح.");
      const worksheet=workbook.Sheets[name];
      if(!worksheet)throw new Error("تعذر قراءة الورقة: "+name);

      const raw=self.XLSX.utils.sheet_to_json(worksheet,{
        header:1,raw:true,defval:null,blankrows:false
      });
      if(!Array.isArray(raw))throw new Error("بنية بيانات غير صالحة في الورقة: "+name);
      rowTotal+=raw.length;
      if(rowTotal>MAX_ROWS)throw new Error("تجاوز الملف الحد المسموح وهو 20,000 صف.");

      const rows=[];
      for(const sourceRow of raw){
        if(!Array.isArray(sourceRow))throw new Error("بنية صف غير صالحة في الورقة: "+name);
        let last=sourceRow.length-1;
        while(last>=0&&(sourceRow[last]===null||sourceRow[last]===undefined||String(sourceRow[last]).trim()===""))last--;
        if(last<0)continue;
        const row=sourceRow.slice(0,last+1).map(value=>validateCell(value,name));
        cellTotal+=row.length;
        if(cellTotal>MAX_CELLS)throw new Error("تجاوز الملف الحد المسموح وهو 250,000 خلية.");
        rows.push(row);
      }

      /* Extract during parsing so large raw worksheet matrices are released before the next file. */
      const overrideSet=message.columnOverrides&&typeof message.columnOverrides==="object"
        ?message.columnOverrides:{};
      const overrides=overrideSet[name]&&typeof overrideSet[name]==="object"
        ?overrideSet[name]:{};
      const {inspectPortalComponent}=await import("./portal-pair-preview.mjs");
      const portalComponent=inspectPortalComponent(rows,fileName,message.expectedKind);
      const extraction=portalComponent
        ? {ok:false,sheetName:name,error:"كشف تقييم جزئي؛ لا يُحفظ كدرجة كلية.",records:[]}
        : self.AcademicImportCore.extractRecords(rows,name,overrides);
      sheets.push({name,rowCount:rows.length,extraction,portalComponent});
      self.postMessage({
        type:"progress",fileName,processed:index+1,total:names.length,
        percent:Math.round((index+1)/names.length*100),
        message:"قراءة وتحليل الورقة "+(index+1)+" من "+names.length+": "+name
      });
    }
    if(!sheets.some(sheet=>sheet.rowCount))throw new Error("لم يتم العثور على بيانات داخل أوراق العمل.");

    self.postMessage({
      type:"complete",fileName,sha256:checksum,sheetCount:sheets.length,
      rowCount:rowTotal,cellCount:cellTotal,sheets
    });
  }catch(error){
    self.postMessage({
      type:"error",fileName,
      message:error&&error.message?error.message:"تعذر قراءة ملف Excel."
    });
  }
}
self.onmessage=event=>{
  if(event.data&&event.data.type==="parseWorkbook")void parseWorkbook(event.data);
};
