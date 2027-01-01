(function(root){
"use strict";

const ALIASES={
  studentName:[
    "اسم الطالب","اسم الطالب كاملا","اسم الطالب كامل","اسم الطالب الكامل",
    "الاسم الكامل للطالب","اسم التلميذ","اسم التلميذ الكامل",
    "student name","full student name","student full name","full name"
  ],
  score:[
    "المجموع الكلي","المجموع النهائي","المجموع","الدرجة الكلية","الدرجة النهائية",
    "الدرجة","الدرجه","العلامة","total score","final score","total","score","marks","mark"
  ],
  maxScore:[
    "النهاية العظمى","الدرجة العظمى","الدرجة القصوى","الدرجة الكلية القصوى",
    "من","الدرجة من","maximum score","max score","out of","maximum"
  ],
  gradeLabel:[
    "التقدير العام","التقدير النهائي","التقدير","المستوى","grade","level"
  ],
  status:[
    "حالة القيد","حالة الطالب","حالة النتيجة","الحالة","student status","enrolment status","status"
  ],
  serial:["الرقم التسلسلي","التسلسل","رقم الطالب","الرقم"],
  nationality:["الجنسية","nationality"]
};

function cleanText(value){
  return String(value==null?"":value).normalize("NFKC")
    .replace(/[\u0640\u064B-\u065F\u0670]/g,"")
    .replace(/[\u200E\u200F\u202A-\u202E]/g,"")
    .replace(/\s+/g," ").trim();
}
function normalizeStudentName(value){
  return cleanText(value).toLocaleLowerCase("ar");
}
function normalizeHeader(value){
  return cleanText(value).toLocaleLowerCase("ar")
    .replace(/[ـ:：()[\]{}،,._\-\/\\]+/g," ")
    .replace(/\s+/g," ").trim();
}
function parseNumericValue(value){
  if(typeof value==="number")return Number.isFinite(value)?value:null;
  if(value==null||typeof value==="boolean")return null;
  let text=String(value).trim();
  if(!text)return null;
  const digits={
    "٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9",
    "۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9"
  };
  text=text.replace(/[٠-٩۰-۹]/g,char=>digits[char])
    .replace(/[٪%]/g,"")
    .replace(/٫/g,".")
    .replace(/[٬\s,]/g,"");
  if(!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text))return null;
  const number=Number(text);
  return Number.isFinite(number)?number:null;
}
function columnCandidates(row,field){
  const aliases=ALIASES[field]||[],found=[];
  for(let index=0;index<row.length;index++){
    const header=normalizeHeader(row[index]);
    if(!header)continue;
    let rank=0;
    for(const alias of aliases){
      const normalizedAlias=normalizeHeader(alias);
      if(!normalizedAlias)continue;
      if(header===normalizedAlias)rank=Math.max(rank,3);
      else if(normalizedAlias.length>=6&&header.includes(normalizedAlias))rank=Math.max(rank,2);
    }
    if(rank)found.push({index,header:String(row[index]??""),rank});
  }
  return found.sort((a,b)=>b.rank-a.rank||a.index-b.index);
}
function detectHeader(rows,limit=30){
  if(!Array.isArray(rows))return null;
  let best=null;
  for(let rowIndex=0;rowIndex<Math.min(rows.length,limit);rowIndex++){
    const row=rows[rowIndex];
    if(!Array.isArray(row))continue;
    const candidates={},columns={},ambiguousFields={};
    for(const field of Object.keys(ALIASES)){
      const matches=columnCandidates(row,field);
      if(!matches.length)continue;
      candidates[field]=matches;
      const topRank=matches[0].rank;
      const top=matches.filter(item=>item.rank===topRank);
      if(field==="studentName"&&top.length>1){
        ambiguousFields[field]=top;
        continue;
      }
      columns[field]=matches[0].index;
      if((field==="score"||field==="maxScore")&&top.length>1)ambiguousFields[field]=top;
    }
    if(columns.studentName===undefined)continue;
    const score=(columns.score !== undefined ? 4 : 0) + (columns.gradeLabel !== undefined ? 2 : 0) +
      (columns.status !== undefined ? 1 : 0) + (columns.serial !== undefined ? 0.5 : 0) +
      (columns.nationality !== undefined ? 0.25 : 0);
    if(!best||score>best.score){
      best={rowIndex,columns,candidates,ambiguousFields,score,headers:row.map(value=>cleanText(value))};
    }
    if(columns.score!==undefined&&!ambiguousFields.score)return best;
  }
  return best;
}
function classifyStudentStatus(value){
  const status=normalizeHeader(value);
  if(!status)return "included";
  if(/غائب|غياب/.test(status))return "absent";
  if(/منقول|نقل/.test(status))return "transferred";
  if(/معفى|معفاة|إعفاء|اعفاء/.test(status))return "exempt";
  if(/منسحب|انسحاب/.test(status))return "withdrawn";
  if(/باق|مستمر|منتظم|على مقاعد الدراسة/.test(status))return "included";
  return "unknown";
}
function isExcludedStatus(value){
  return classifyStudentStatus(value)!=="included";
}
function extractRecords(rows,sheetName,overrides={}){
  const header=detectHeader(rows);
  if(!header)return{ok:false,sheetName,error:"لم أتعرف على عمود اسم الطالب. يلزم وجود الاسم الكامل في الكشف.",header:null,records:[]};
  const columns={...header.columns};
  for(const [field,index] of Object.entries(overrides||{})){
    if(Object.prototype.hasOwnProperty.call(ALIASES,field)&&Number.isInteger(index)&&index>=0)columns[field]=index;
  }
  if(columns.score===undefined)return{
    ok:false,sheetName,error:"لم أتعرف على عمود الدرجة أو المجموع. لا يمكن اعتماد هذا الكشف كدرجات رقمية.",
    header,records:[],columnCandidates:header.candidates
  };
  const ambiguous=Object.entries(header.ambiguousFields||{})
    .filter(([field])=>overrides?.[field]===undefined);
  if(ambiguous.some(([field])=>field==="studentName"||field==="score"||field==="maxScore")){
    return{
      ok:false,sheetName,error:"يوجد أكثر من عمود محتمل للاسم أو الدرجة. يلزم تحديد العمود الصحيح قبل التحليل.",
      header,records:[],columnCandidates:header.candidates,ambiguousFields:Object.fromEntries(ambiguous)
    };
  }
  const records=[],duplicateRows=[],seen=new Map();
  for(let index=header.rowIndex+1;index<rows.length;index++){
    const row=rows[index];
    if(!Array.isArray(row))continue;
    const originalName=cleanText(row[columns.studentName]);
    if(!originalName)continue;
    const score=parseNumericValue(row[columns.score]);
    const maxScore=columns.maxScore===undefined?null:parseNumericValue(row[columns.maxScore]);
    const gradeLabel=columns.gradeLabel===undefined?"":cleanText(row[columns.gradeLabel]);
    const status=columns.status===undefined?"":cleanText(row[columns.status]);
    const resultStatus=classifyStudentStatus(status);
    const serial=columns.serial===undefined?"":cleanText(row[columns.serial]);
    const nationality=columns.nationality===undefined?"":cleanText(row[columns.nationality]);
    const normalizedName=normalizeStudentName(originalName);
    const sourceValues={};
    for(const [field,columnIndex] of Object.entries(columns)){
      const label=header.headers[columnIndex]||field;
      sourceValues[label]=row[columnIndex]===undefined?null:row[columnIndex];
    }
    const record={
      sourceRow:index+1,originalName,normalizedName,score,maxScore,gradeLabel,status,
      resultStatus,serial,nationality,
      includedInStatistics:resultStatus==="included"&&score!==null,
      sourceValues
    };
    const previous=seen.get(normalizedName);
    if(previous)duplicateRows.push({name:originalName,firstSourceRow:previous,duplicateSourceRow:index+1});
    else seen.set(normalizedName,index+1);
    records.push(record);
  }
  return{
    ok:true,sheetName,header:{...header,columns},records,duplicateRows,
    rowCount:records.length,numericScoreCount:records.filter(item=>item.score!==null).length,
    missingScoreCount:records.filter(item=>item.score===null&&item.resultStatus==="included").length,
    excludedStatusCount:records.filter(item=>item.resultStatus!=="included").length
  };
}
function suggestSubject(fileName,sheetName,catalogue=[]){
  const source=cleanText(String(fileName||"").replace(/\.[^.]+$/,"")+" "+(sheetName||""));
  const normalized=normalizeHeader(source),hits=[];
  for(const item of Array.isArray(catalogue)?catalogue:[]){
    const name=cleanText(item&&(item.name||item.subject)||"");
    const aliases=[name].concat(Array.isArray(item&&item.aliases)?item.aliases:[]);
    if(aliases.some(alias=>{
      const key=normalizeHeader(alias);
      return key.length>1&&(normalized===key||normalized.includes(key));
    }))hits.push({id:item.id||null,name});
  }
  const unique=[...new Map(hits.map(item=>[normalizeHeader(item.name),item])).values()];
  if(unique.length===1)return{status:"matched",subject:unique[0],candidates:unique};
  if(unique.length>1)return{status:"ambiguous",subject:null,candidates:unique};
  const fallback=cleanText(String(fileName||"").replace(/\.[^.]+$/,"")
    .replace(/\b(كشف|نتائج|درجات|الطلاب|الطلبة|طلاب|طلبة|صف|شعبة)\b/gi," ")
    .replace(/\b\d{1,2}\s*[-_/]\s*\d{1,2}\b/g," ")
    .replace(/\s+/g," "));
  return{status:"suggestion",suggestion:fallback||cleanText(sheetName),candidates:[]};
}
function matchStudentByFullName(name,targetClass,roster){
  const key=normalizeStudentName(name),className=cleanText(targetClass);
  if(!key||!className||!Array.isArray(roster))return{status:"unmatched",studentId:null,reason:"missing_name_or_class",candidates:[]};
  const all=roster.filter(student=>normalizeStudentName(student.student_name||student.name)===key);
  const inClass=all.filter(student=>cleanText(student.class_name||student.className)===className);
  if(all.length===1)return{status:"matched",studentId:all[0].id,reason:"unique_full_name",candidates:[all[0].id]};
  if(inClass.length===1)return{status:"matched",studentId:inClass[0].id,reason:"unique_full_name_in_class",candidates:[inClass[0].id]};
  if(inClass.length>1)return{status:"ambiguous",studentId:null,reason:"duplicate_full_name_in_class",candidates:inClass.map(student=>student.id)};
  if(all.length>1)return{status:"ambiguous",studentId:null,reason:"same_name_requires_historical_or_manual_review",candidates:all.map(student=>student.id)};
  return{status:"unmatched",studentId:null,reason:"name_not_found",candidates:[]};
}
function calculateStatistics(records,scale={}){
  const source=Array.isArray(records)?records:[];
  const seen=new Set(),valid=[];
  let excludedCount=0,missingScoreCount=0,duplicateCount=0;
  for(const item of source){
    if(!item)continue;
    if((item.resultStatus&&item.resultStatus!=="included")||(!item.resultStatus&&isExcludedStatus(item.status))){
      excludedCount++;continue;
    }
    if(item.score===null||item.score===undefined||!Number.isFinite(Number(item.score))){
      missingScoreCount++;continue;
    }
    const name=normalizeStudentName(item.normalizedName||item.originalName||item.student_name||"");
    const key=item.studentId!=null?"id:"+item.studentId:"name:"+name;
    if(seen.has(key)){duplicateCount++;continue;}
    seen.add(key);
    const score=Number(item.score),maximum=parseNumericValue(item.maxScore);
    valid.push({
      score,
      normalizedScore:maximum!==null&&maximum>0?score/maximum*100:score,
      gradeLabel:cleanText(item.gradeLabel||"")||"غير مصنف"
    });
  }
  const scores=valid.map(item=>item.normalizedScore).sort((a,b)=>a-b);
  const rawScores=valid.map(item=>item.score);
  const total=valid.reduce((sum,item)=>sum+item.normalizedScore,0);
  const gradeCounts={};
  for(const item of valid)gradeCounts[item.gradeLabel]=(gradeCounts[item.gradeLabel]||0)+1;
  const pass=parseNumericValue(scale.passMark);
  const passed=pass===null?null:scores.filter(value=>value>=pass).length;
  const failed=pass===null?null:scores.length-passed;
  const middle=Math.floor(scores.length/2);
  const median=!scores.length?null:(scores.length%2?scores[middle]:(scores[middle-1]+scores[middle])/2);
  return{
    includedCount:scores.length,excludedCount,missingScoreCount,duplicateCount,
    average:scores.length?total/scores.length:null,
    rawAverage:rawScores.length?rawScores.reduce((sum,value)=>sum+value,0)/rawScores.length:null,
    median,highest:scores.length?scores[scores.length-1]:null,lowest:scores.length?scores[0]:null,
    passed,failed,passRate:passed===null||!scores.length?null:passed/scores.length*100,
    gradeCounts
  };
}
function inspectWorkbookFile(file,targetClass,roster,catalogue){
  return{
    fileName:file.fileName,sha256:file.sha256||null,
    sheets:(Array.isArray(file.sheets)?file.sheets:[]).map(sheet=>{
      const extraction=sheet.extraction||extractRecords(sheet.rows,sheet.name);
      const subject=suggestSubject(file.fileName,sheet.name,catalogue||[]);
      const matches=extraction.ok&&Array.isArray(roster)
        ?extraction.records.map(record=>({...record,match:matchStudentByFullName(record.originalName,targetClass,roster)}))
        :[];
      return{name:sheet.name,extraction,subject,matches};
    })
  };
}
root.AcademicImportCore=Object.freeze({
  VERSION:"1.1.0",cleanText,normalizeHeader,normalizeStudentName,parseNumericValue,
  detectHeader,extractRecords,classifyStudentStatus,isExcludedStatus,suggestSubject,
  matchStudentByFullName,calculateStatistics,inspectWorkbookFile
});
})(typeof self!=="undefined"?self:globalThis);
