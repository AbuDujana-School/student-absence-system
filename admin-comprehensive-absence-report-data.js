/* Read-only, date-bounded attendance reader for the Administrative Reports Center. */
(function(root){
 'use strict';
 const PAGE_SIZE=500,MAX_ROWS=100000;
 function validateRange(from,to){
  const valid=value=>/^\\d{4}-\\d{2}-\\d{2}$/.test(String(value||''))&&(()=>{const d=new Date(value+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;})();
  if(!valid(from)||!valid(to)||from>to)throw new RangeError('الفترة الزمنية غير صحيحة.');
  const span=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000+1;
  if(span>370)throw new RangeError('الفترة المحددة تتجاوز الحد الآمن وهو 370 يوماً.');
 }
 async function requestPage(options,from,to,offset,pageSize){
  const request=options?.appAuthRequest||root.appAuthRequest;
  const token=options?.token||(typeof root.readAppAuthToken==='function'?root.readAppAuthToken():'');
  if(typeof request!=='function'||!token)throw new Error('يلزم تسجيل الدخول الآمن لتحميل سجلات الغياب.');
  const result=await request({
   action:'app_data_gateway_read',
   table:'attendance',
   from_date:from,
   to_date:to,
   offset,
   limit:pageSize,
  },token);
  if(!Array.isArray(result?.rows)||!(result.next_offset===null||Number.isSafeInteger(result.next_offset))){
   throw new Error('استجابة بوابة سجلات الغياب غير صالحة.');
  }
  if(result.next_offset!==null&&(result.next_offset<=offset||result.next_offset>100000)){
   throw new Error('تعذر متابعة صفحات سجلات الغياب بأمان.');
  }
  return result;
 }
 async function fetchRange(options){
  const from=options?.from,to=options?.to;validateRange(from,to);
  const requested=Number(options?.pageSize)||PAGE_SIZE;
  const pageSize=Math.min(PAGE_SIZE,Math.max(1,Math.floor(requested)));
  const rows=[];let offset=0,pages=0;
  while(true){
   const page=await requestPage(options,from,to,offset,pageSize);pages++;
   page.rows.forEach(row=>{const date=String(row?.date_str||'');if(date>=from&&date<=to&&row?.record_key)rows.push(row);});
   if(rows.length>MAX_ROWS)throw new RangeError('عدد سجلات الفترة يتجاوز الحد الآمن لإعداد التقرير. قلّص الفترة الزمنية.');
   if(page.next_offset===null)break;
   offset=page.next_offset;
  }
  return {rows,pages,from,to};
 }
 function normalizeRow(row){
  const date=String(row?.date_str||row?.date||''),className=String(row?.class_name||row?.className||''),period=Number(row?.period);
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)||!className||!Number.isInteger(period)||period<1||period>8)return null;
  // Report lookups use the application's stable date_class_period key. Some
  // legacy rows may carry a different record_key; normalize from the row fields
  // so valid attendance data remains addressable by the original report renderer.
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
