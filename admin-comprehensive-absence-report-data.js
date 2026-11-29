/* Read-only, date-bounded attendance reader for the Administrative Reports Center. */
(function(root){
 'use strict';
 const SELECT='record_key,date_str,class_name,teacher_name,period,records,updated_at';
 const PAGE_SIZE=1000,MAX_ROWS=100000;
 function validateRange(from,to){
  const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))&&(()=>{const d=new Date(value+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;})();
  if(!valid(from)||!valid(to)||from>to)throw new RangeError('الفترة الزمنية غير صحيحة.');
  const span=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000+1;
  if(span>370)throw new RangeError('الفترة المحددة تتجاوز الحد الآمن وهو 370 يوماً.');
 }
 function buildUrl(baseUrl,from,to,offset,pageSize){
  const url=new URL(String(baseUrl).replace(/\/+$/,'')+'/rest/v1/attendance');
  url.searchParams.set('select',SELECT);
  url.searchParams.set('and','(date_str.gte.'+from+',date_str.lte.'+to+')');
  url.searchParams.set('order','date_str.asc,record_key.asc');
  url.searchParams.set('limit',String(pageSize||PAGE_SIZE));
  url.searchParams.set('offset',String(offset||0));
  return url.toString();
 }
 function requestPage(url,headers,XMLHttpRequestImpl){
  return new Promise((resolve,reject)=>{
   const request=new XMLHttpRequestImpl();
   request.open('GET',url,true);request.timeout=60000;
   Object.entries(headers||{}).forEach(([name,value])=>request.setRequestHeader(name,value));
   request.setRequestHeader('Accept','application/json');
   request.onload=()=>{
    if(request.status<200||request.status>=300){const error=new Error('تعذر تحميل سجلات الغياب من الخادم (HTTP '+request.status+').');error.status=request.status;reject(error);return;}
    try{const data=JSON.parse(request.responseText||'null');if(!Array.isArray(data))throw new Error('استجابة سجلات الغياب غير صالحة.');resolve(data);}
    catch(error){reject(error);}
   };
   request.onerror=()=>reject(new Error('تعذر الاتصال بخادم سجلات الغياب.'));
   request.ontimeout=()=>reject(new Error('انتهت مهلة تحميل سجلات الغياب. حاول تحديث التقرير.'));
   request.send();
  });
 }
 async function fetchRange(options){
  const from=options?.from,to=options?.to;validateRange(from,to);
  const XHR=options.XMLHttpRequestImpl||root.XMLHttpRequest;
  if(typeof XHR!=='function')throw new Error('واجهة الاتصال بسجلات الغياب غير متاحة.');
  const pageSize=Number(options.pageSize)||PAGE_SIZE,rows=[];let offset=0,pages=0;
  while(true){
   const page=await requestPage(buildUrl(options.baseUrl,from,to,offset,pageSize),options.headers,XHR);pages++;
   page.forEach(row=>{const date=String(row?.date_str||'');if(date>=from&&date<=to&&row?.record_key)rows.push(row);});
   if(rows.length>MAX_ROWS)throw new RangeError('عدد سجلات الفترة يتجاوز الحد الآمن لإعداد التقرير. قلّص الفترة الزمنية.');
   if(page.length<pageSize)break;
   offset+=page.length;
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
 root.AdminAttendanceReportData=Object.freeze({validateRange,buildUrl,fetchRange,buildIndex});
})(window);
