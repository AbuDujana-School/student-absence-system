/* Read-only, date-bounded attendance reader for the Administrative Reports Center.
 * Cloud pages are fetched only through the authenticated app-session endpoint.
 */
(function(root){
 'use strict';
 const PAGE_SIZE=500,MAX_ROWS=100000;
 function reportError(message,status){
  const error=new Error(message);error.status=status;return error;
 }
 function validateRange(from,to){
  const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))&&(()=>{const d=new Date(value+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;})();
  if(!valid(from)||!valid(to)||from>to)throw reportError('الفترة الزمنية غير صحيحة.',400);
  const span=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000+1;
  if(span>370)throw reportError('الفترة المحددة تتجاوز الحد الآمن وهو 370 يوماً.',400);
 }
 async function fetchRange(options){
  const from=options?.from,to=options?.to;
  validateRange(from,to);
  if(typeof options.fetchPage!=='function')throw reportError('قارئ التقرير يتطلب اتصالاً موثقاً ببوابة بيانات المدرسة.',400);
  const requestedPageSize=options.pageSize===undefined?PAGE_SIZE:Number(options.pageSize);
  if(!Number.isInteger(requestedPageSize)||requestedPageSize<1||requestedPageSize>PAGE_SIZE)throw reportError('حجم صفحة التقرير غير صالح.',400);
  const rows=[];let offset=0,pages=0;
  while(true){
   const response=await options.fetchPage({from:from,to:to,offset:offset,limit:requestedPageSize});
   if(!response||response.ok!==true){
    throw reportError(response?.error||'لم يُصرح بقراءة سجلات الغياب.',Number(response?.status)||403);
   }
   if(!Array.isArray(response.rows))throw reportError('استجابة بوابة سجلات الغياب لا تحتوي على قائمة سجلات صالحة.',422);
   const page=response.rows;
   if(page.length>requestedPageSize)throw reportError('حجم صفحة سجلات الغياب تجاوز الحد المطلوب.',422);
   if(page.some(row=>{
    const period=Number(row?.period);
    const records=row?.records;
    const validDate=typeof row?.date_str==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.date_str);
    return !row||typeof row.record_key!=='string'||!row.record_key||!validDate||
      row.date_str<from||row.date_str>to||
      typeof row.class_name!=='string'||!row.class_name.trim()||
      !Number.isInteger(period)||period<1||period>8||
      !records||typeof records!=='object'||Array.isArray(records);
   })){
    throw reportError('تحتوي صفحة سجلات الغياب على سجل ناقص أو خارج الفترة أو بحقول غير صالحة.',422);
   }
   pages++;
   page.forEach(row=>rows.push(row));
   if(rows.length>MAX_ROWS)throw reportError('عدد سجلات الفترة يتجاوز الحد الآمن لإعداد التقرير. قلّص الفترة الزمنية.',413);
   const nextOffset=response.next_offset;
   if(nextOffset===null||nextOffset===undefined)break;
   if(!Number.isInteger(nextOffset)||nextOffset!==offset+page.length||page.length!==requestedPageSize||nextOffset<=offset){
    throw reportError('تسلسل صفحات سجلات الغياب غير صالح؛ أوقفنا إعداد التقرير لحماية دقة النتائج.',422);
   }
   if(nextOffset>MAX_ROWS)throw reportError('عدد سجلات الفترة يتجاوز الحد الآمن لإعداد التقرير. قلّص الفترة الزمنية.',413);
   offset=nextOffset;
  }
  return {rows:rows,pages:pages,from:from,to:to};
 }
 function normalizeRow(row){
  const date=String(row?.date_str||row?.date||''),className=String(row?.class_name||row?.className||''),period=Number(row?.period);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!className||!Number.isInteger(period)||period<1||period>8)return null;
  // Keep the stable key consumed by the original horizontal PDF renderer.
  const key=date+'_'+className+'_p'+period;
  return [key,{teacher:row?.teacher_name||row?.teacher||'',date:date,className:className,period:period,records:row?.records&&typeof row.records==='object'?row.records:{},timestamp:row?.updated_at||row?.timestamp||''}];
 }
 function buildIndex(cloudRows,localDirtyRows,from,to){
  validateRange(from,to);const index=Object.create(null);
  (Array.isArray(cloudRows)?cloudRows:[]).forEach(row=>{const pair=normalizeRow(row);if(pair&&pair[1].date>=from&&pair[1].date<=to)index[pair[0]]=pair[1];});
  // Local dirty records win over the cloud snapshot for the same record key.
  (Array.isArray(localDirtyRows)?localDirtyRows:[]).forEach(row=>{const pair=normalizeRow(row);if(pair&&pair[1].date>=from&&pair[1].date<=to)index[pair[0]]=pair[1];});
  return index;
 }
 root.AdminAttendanceReportData=Object.freeze({validateRange,fetchRange,buildIndex,PAGE_SIZE:PAGE_SIZE,MAX_ROWS:MAX_ROWS});
})(window);
