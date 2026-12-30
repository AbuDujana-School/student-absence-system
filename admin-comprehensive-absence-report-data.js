/* Read-only, date-bounded attendance reader for the Administrative Reports Center. */
(function(root){
 'use strict';
 const PAGE_SIZE=500,MAX_ROWS=100000;
 function validateRange(from,to){
  const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))&&(()=>{const d=new Date(value+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;})();
  if(!valid(from)||!valid(to)||from>to)throw new RangeError('الفترة الزمنية غير صحيحة.');
  const span=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000+1;
  if(span>370)throw new RangeError('الفترة المحددة تتجاوز الحد الآمن وهو 370 يوماً.');
 }
 async function fetchRange(options){
  const from=options?.from,to=options?.to;validateRange(from,to);
  if(typeof options.requestPage!=='function')throw new Error('جلسة القراءة الآمنة غير متاحة.');
  const pageSize=options.pageSize??PAGE_SIZE;
  if(!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>PAGE_SIZE)throw new RangeError('حجم الصفحة غير صالح.');
  const rows=[],seen=new Set();let offset=0,pages=0;
  while(true){
   const response=await options.requestPage({action:'app_data_gateway_read',table:'attendance',admin_records_center:true,from_date:from,to_date:to,offset,limit:pageSize});pages++;
   const page=response?.rows;
   if(!Array.isArray(page)||page.length>pageSize)throw new Error('استجابة سجلات الغياب غير صالحة.');
   for(const row of page){
    if(!row?.record_key||seen.has(row.record_key)||!row.class_name||typeof row.date_str!=='string'||row.date_str<from||row.date_str>to)throw new Error('سجل غياب مكرر أو خارج الفترة المحددة.');
    seen.add(row.record_key);rows.push(row);
   }
   if(rows.length>MAX_ROWS)throw new RangeError('عدد سجلات الفترة يتجاوز الحد الآمن لإعداد التقرير. قلّص الفترة الزمنية.');
   if(response.next_offset===null){
    if(page.length===pageSize)throw new Error('ترقيم صفحات سجلات الغياب غير مكتمل.');
    break;
   }
   const next=response.next_offset;
   if(!Number.isSafeInteger(next)||next!==offset+page.length||next<=offset||next>MAX_ROWS)throw new Error('ترقيم صفحات سجلات الغياب غير صالح.');
   offset=next;
  }
  return {rows,pages,from,to};
 }
 function normalizeRow(row){
  const date=String(row?.date_str||row?.date||''),className=String(row?.class_name||row?.className||''),period=Number(row?.period);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!className||!Number.isInteger(period)||period<1||period>8)return null;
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
