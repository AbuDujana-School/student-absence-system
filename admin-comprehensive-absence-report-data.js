/* Read-only, session-protected attendance reader for the Administrative Reports Center. */
(function(root){
 'use strict';
 const PAGE_SIZE=500,MAX_ROWS=100000;
 function validateRange(from,to){
  const valid=value=>/^\\d{4}-\\d{2}-\\d{2}$/.test(String(value||''))&&(()=>{
   const d=new Date(value+'T00:00:00Z');
   return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;
  })();
  if(!valid(from)||!valid(to)||from>to)throw new RangeError('الفترة الزمنية غير صحيحة.');
  const span=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000+1;
  if(span>370)throw new RangeError('الفترة المحددة تتجاوز الحد الآمن وهو 370 يوماً.');
 }
 async function fetchRange(options){
  const from=options?.from,to=options?.to;
  validateRange(from,to);
  const gatewayRequest=options?.gatewayRequest;
  if(typeof gatewayRequest!=='function')throw new Error('جلسة الدخول الآمنة غير متاحة لتحميل سجلات الغياب.');
  const requestedPageSize=options?.pageSize===undefined?PAGE_SIZE:Number(options.pageSize);
  if(!Number.isInteger(requestedPageSize)||requestedPageSize<1||requestedPageSize>PAGE_SIZE){
   throw new RangeError('حجم صفحة تقرير الغياب غير صالح.');
  }
  const rows=[];let offset=0,pages=0;
  while(true){
   const result=await gatewayRequest({
    action:'admin_comprehensive_absence_data',
    from:from,
    to:to,
    offset:offset,
    limit:requestedPageSize
   });
   pages++;
   if(!result||!Array.isArray(result.rows)||result.rows.length>requestedPageSize){
    throw new Error('استجابة بوابة تقرير الغياب غير صالحة.');
   }
   result.rows.forEach(row=>{
    const date=String(row?.date_str||'');
    if(date>=from&&date<=to&&row?.record_key)rows.push(row);
   });
   if(rows.length>MAX_ROWS)throw new RangeError('عدد سجلات الفترة يتجاوز الحد الآمن لإعداد التقرير. قلّص الفترة الزمنية.');
   const nextOffset=result.next_offset;
   if(nextOffset===null||nextOffset===undefined)break;
   if(!Number.isInteger(nextOffset)||result.rows.length!==requestedPageSize||
      nextOffset!==offset+result.rows.length||nextOffset>100000){
    throw new Error('تعذر التحقق من ترقيم صفحات تقرير الغياب.');
   }
   offset=nextOffset;
  }
  return {rows,pages,from,to};
 }
 function normalizeRow(row){
  const date=String(row?.date_str||row?.date||''),className=String(row?.class_name||row?.className||''),period=Number(row?.period);
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)||!className||!Number.isInteger(period)||period<1||period>8)return null;
  const key=date+'_'+className+'_p'+period;
  return [key,{teacher:row?.teacher_name||row?.teacher||'',date:date,className:className,period:period,records:row?.records&&typeof row.records==='object'?row.records:{},timestamp:row?.updated_at||row?.timestamp||''}];
 }
 function buildIndex(cloudRows,localDirtyRows,from,to){
  validateRange(from,to);const index=Object.create(null);
  (Array.isArray(cloudRows)?cloudRows:[]).forEach(row=>{const pair=normalizeRow(row);if(pair&&pair[1].date>=from&&pair[1].date<=to)index[pair[0]]=pair[1];});
  (Array.isArray(localDirtyRows)?localDirtyRows:[]).forEach(row=>{const pair=normalizeRow(row);if(pair&&pair[1].date>=from&&pair[1].date<=to)index[pair[0]]=pair[1];});
  return index;
 }
 root.AdminAttendanceReportData=Object.freeze({validateRange,fetchRange,buildIndex});
})(window);
