const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
let server, origin;
test.beforeAll(async () => {
 const root=path.resolve(__dirname,"..");
 server=http.createServer((req,res)=>{
  const pathname=decodeURIComponent(new URL(req.url,"http://localhost").pathname),file=path.resolve(root,"."+pathname);
  if(!file.startsWith(root+path.sep)&&file!==root){res.writeHead(403);res.end("forbidden");return;}
  fs.readFile(file,(error,content)=>{
   if(error){res.writeHead(404);res.end("not found");return;}
   const ext=path.extname(file).toLowerCase(),types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8"};
   res.writeHead(200,{"content-type":types[ext]||"application/octet-stream","cache-control":"no-store"});res.end(content);
  });
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));origin="http://127.0.0.1:"+server.address().port;
});
test.afterAll(async()=>{if(server)await new Promise(resolve=>server.close(resolve));});



test("selecting a student history fills the stable ID in the individual report",async({page})=>{
 const token="c".repeat(64),periodId="77777777-7777-4777-8777-777777777777",yearId="88888888-8888-4888-8888-888888888888";
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true},
   scope:{classes:["9/1"],subjects:["اللغة العربية"],class_subjects:["9/1\u001fاللغة العربية"]},
   archive:{academic_years:[{id:yearId,label:"2026/2027",status:"active"}],
    academic_periods:[{id:periodId,academic_year_id:yearId,term_code:"first",status:"active"}],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="student_search")result={students:[{id:501,student_name:"طالبة تجريبية",class_name:"9/1"}]};
  else if(body.action==="student_timeline")result={timeline:{
   student_id:501,current_student:{student_id:501,current_name:"طالبة تجريبية",current_class_name:"10/2"},
   total_count:1,next_offset:null,records:[{academic_year_label:"2026/2027",term_code:"first",class_name:"9/1",subject_name:"اللغة العربية",source_name_snapshot:"طالبة تجريبية",score:91,max_score:100,normalized_score:91,grade_label:"أ",result_status:"included",import_status:"approved"}]
  }};
  else if(body.action==="list_imports")result={imports:[]};
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await page.locator("#historyClass").selectOption("9/1");
 await page.locator("#historyQuery").fill("طالبة تجريبية");
 await page.getByRole("button",{name:"بحث عن الطالب"}).click();
 await page.getByRole("button",{name:/طالبة تجريبية/}).click();
 await expect(page.locator("#useStudentForReport")).toBeVisible();
 await page.locator("#useStudentForReport").click();
 await expect(page.locator("#reportType")).toHaveValue("student_profile");
 await expect(page.locator("#reportStudentId")).toHaveValue("501");
 await expect(page.locator("#reportScopeType")).toHaveValue("student");
 await expect(page.locator("#reportScopeType")).toBeDisabled();
});

test("comparison report passes the selected subject scope to the comparison RPC",async({page})=>{
 const token="b".repeat(64),yearId="44444444-4444-4444-8444-444444444444";
 const firstId="55555555-5555-4555-8555-555555555555",secondId="66666666-6666-4666-8666-666666666666";
 let capturedComparison=null;
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true},
   scope:{classes:["9/1","9/2"],subjects:["اللغة العربية","الرياضيات"],class_subjects:["9/1\u001fاللغة العربية","9/1\u001fالرياضيات"]},
   archive:{academic_years:[{id:yearId,label:"2026/2027",status:"active"}],
    academic_periods:[{id:firstId,academic_year_id:yearId,term_code:"first",status:"active"},{id:secondId,academic_year_id:yearId,term_code:"second",status:"awaiting_results"}],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="period_comparison"){
   capturedComparison=body;
   result={comparison:{
    periods:[{academic_year_label:"2026/2027",term_code:"first",student_count:20,result_count:20,pass_rate:85,average_normalized_score:80},
     {academic_year_label:"2026/2027",term_code:"second",student_count:18,result_count:18,pass_rate:88,average_normalized_score:82}],
    subjects:[{academic_year_label:"2026/2027",term_code:"first",subject_name:"اللغة العربية",class_name:"9/1",student_count:20,result_count:20,pass_rate:85,average_normalized_score:80}],
    cohort:{shared_student_count:16,union_student_count:22,overlap_rate:72.7}
   }};
  }else if(body.action==="list_imports")result={imports:[]};
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await page.locator("#reportScopeType").selectOption("subject");
 await page.locator("#reportScopeKey").selectOption({label:"اللغة العربية"});
 await page.locator("#reportType").selectOption("term_comparison");
 await page.getByRole("button",{name:"إنشاء التقرير"}).click();
 await expect(page.locator("#academicReportOutput")).toContainText("مقارنة نتائج المواد والشعب");
 await expect.poll(()=>capturedComparison?.subject_name).toBe("اللغة العربية");
 await expect.poll(()=>capturedComparison?.period_ids?.length).toBe(2);
});

test("generates, saves and reopens a scoped academic report without eager archive reads",async({page})=>{
 const token="a".repeat(64),reportId="33333333-3333-4333-8333-333333333333";
 let savedSnapshot=null,archiveReads=0,saveCalls=0,lastReportSaveId=null;
 const periodId="11111111-1111-4111-8111-111111111111",yearId="22222222-2222-4222-8222-222222222222";
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true},
   scope:{classes:["9/1","9/2"],subjects:["اللغة العربية","الرياضيات"],class_subjects:["9/1\u001fاللغة العربية","9/1\u001fالرياضيات","9/2\u001fاللغة العربية"]},
   archive:{academic_years:[{id:yearId,label:"2026/2027",status:"active"}],
    academic_periods:[{id:periodId,academic_year_id:yearId,term_code:"first",status:"active"}],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="period_analytics")result={analytics:{
   summary:{student_count:40,total_results:80,subject_count:2,class_count:2,pass_rate:82.5,average_normalized_score:78.2,students_at_risk:6,students_at_risk_multi_subject:2},
   classes:[{class_name:"9/1",student_count:20,result_count:40,pass_rate:85,average_normalized_score:80},
    {class_name:"9/2",student_count:20,result_count:40,pass_rate:80,average_normalized_score:76.4}],
   subjects:[{subject_name:"اللغة العربية",class_name:"9/1",student_count:20,result_count:20,pass_rate:90,average_normalized_score:84,grade_counts:{"أ":6,"ب":8,"ج":4,"د":2}},
    {subject_name:"الرياضيات",class_name:"9/1",student_count:20,result_count:20,pass_rate:80,average_normalized_score:76,grade_counts:{"أ":4,"ب":7,"ج":5,"د":4}}],
   grade_counts:{"أ":10,"ب":15,"ج":10,"د":5,"غير مصنف":2},
   students_at_risk:[{student_name:"طالب تجريبي",class_names:["9/1"],failed_subject_count:2,failed_subjects:["اللغة العربية","الرياضيات"]}],
   top_students:[{student_id:501,student_name:"طالبة متفوقة",class_name:"9/1",subject_name:"اللغة العربية",normalized_score:98,grade_label_snapshot:"أ",subject_rank:1}],
   relative_strengths:[],relative_followups:[]
  }};
  else if(body.action==="report_list"){archiveReads++;result={reports:[{id:reportId,title:"التقرير العام للتحصيل الدراسي",report_type:"overall",latest_version:saveCalls||1,generated_at:"2026-12-23",versions:[{version_number:saveCalls||1,generated_at:"2026-12-23"}]}]};}
  else if(body.action==="report_save"){saveCalls++;lastReportSaveId=body.report_id||null;savedSnapshot=body.snapshot;result={saved_report:{id:reportId,version:saveCalls,title:body.title,source_import_count:2}};}
  else if(body.action==="report_get")result={saved_report:{report:{id:reportId},version:{version_number:body.version||1,snapshot:savedSnapshot}}};
  else if(body.action==="list_imports")result={imports:[]};
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#academicReportsPanel")).toBeVisible();
 await page.getByRole("button",{name:"تحميل تحليل الفترة"}).click();
 await expect(page.locator("#periodGradeDonut svg")).toBeVisible();
 await expect(page.locator("#periodGradeDonut")).toContainText("غير مصنف");
 await expect(page.locator("#periodClassBars .ap-live-bar-row")).toHaveCount(2);
 await expect(page.locator("#periodSubjectBars .ap-live-bar-row")).toHaveCount(2);
 await expect(page.locator("#periodHeatmap .ap-heatmap-table tbody tr")).toHaveCount(2);
 await expect.poll(()=>archiveReads).toBe(0);
 await page.locator("#reportType").selectOption("overall");
 await page.getByRole("button",{name:"إنشاء التقرير"}).click();
 await expect(page.locator("#academicReportOutput")).toContainText("التقرير العام للتحصيل الدراسي");
 await expect(page.locator("#academicReportOutput")).toContainText("85");
 await expect(page.locator("#academicReportOutput")).toContainText("التحصيل حسب المادة");
 const wordDownloadPromise=page.waitForEvent("download");
 await page.getByRole("button",{name:"تنزيل Word"}).click();
 const wordDownload=await wordDownloadPromise;
 expect(wordDownload.suggestedFilename().endsWith(".docx")).toBe(true);
 const wordBytes=fs.readFileSync(await wordDownload.path());
 expect(wordBytes.readUInt32LE(0)).toBe(0x04034b50);
 expect(wordBytes.includes(Buffer.from("[Content_Types].xml"))).toBe(true);
 expect(wordBytes.includes(Buffer.from("word/document.xml"))).toBe(true);
 expect(wordBytes.includes(Buffer.from("application/vnd.openxmlformats-officedocument.wordprocessingml.document"))).toBe(true);
 expect(wordBytes.includes(Buffer.from("<w:document"))).toBe(true);
 expect(wordBytes.includes(Buffer.from("التقرير العام للتحصيل الدراسي","utf8"))).toBe(true);
 expect(wordBytes.includes(Buffer.from("مدرسة أبو دجانة","utf8"))).toBe(true);
 expect(wordBytes.indexOf(Buffer.from([0x50,0x4b,0x05,0x06]))).toBeGreaterThan(0);
 await page.getByRole("button",{name:"حفظ نسخة معتمدة"}).click();
 await expect(page.locator("#academicReportStatus")).toContainText("حُفظت النسخة رقم 1");
 await expect.poll(()=>archiveReads).toBe(0);
 await page.getByRole("button",{name:"إنشاء التقرير"}).click();
 await page.getByRole("button",{name:"حفظ نسخة معتمدة"}).click();
 await expect(page.locator("#academicReportStatus")).toContainText("حُفظت النسخة رقم 2");
 expect(lastReportSaveId).toBe(reportId);
 await expect.poll(()=>archiveReads).toBe(0);
 await page.getByRole("button",{name:"تحديث الأرشيف"}).click();
 await expect.poll(()=>archiveReads).toBe(1);
 await expect(page.locator("#academicReportArchive")).toContainText("نسخة 2");
 await page.getByRole("button",{name:"فتح النسخة"}).click();
 await expect(page.locator("#academicReportStatus")).toContainText("تم فتح نسخة محفوظة");
 await expect(page.locator("#academicReportOutput")).toContainText("التقرير العام للتحصيل الدراسي");
 await expect(page.locator("#excelAcademicReport")).toBeVisible();
});

test("report center exposes fourteen distinct report types without loading the Excel exporter eagerly",async({page})=>{
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#academicReportsPanel")).toHaveCount(1);
 await expect(page.locator("#reportType option")).toHaveCount(14);
 await expect(page.locator("#reportType option[value='student_profile']")).toHaveText("11. الملف الأكاديمي الفردي");
 await expect(page.locator("#excelAcademicReport")).toHaveText("تنزيل Excel");
 const eagerVendor=await page.locator('script[src*="xlsx.full.min.js"]').count();
 expect(eagerVendor).toBe(0);
 expect(await page.evaluate(()=>typeof globalThis.XLSX)).toBe("undefined");
});
test("standalone academic page exposes Excel upload only to the authenticated General System Administrator",async({page})=>{
 const forbidden=[];page.on("request",request=>{if(/\/rest\/v1\/|student-affairs|app_data_gateway/i.test(request.url()))forbidden.push(request.url());});
 const token="9".repeat(64);await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,is_school_wide_read:false},
   scope:{classes:["1/9"],subjects:["اللغة العربية"],class_subjects:["1/9\\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year-2026",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period-first",academic_year_id:"year-2026",term_code:"first",status:"awaiting_results"}],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[{name:"1/9"}],active_timetable:{id:"timetable"}}};
  else if(body.action==="list_imports")result={imports:[]};
  else if(body.action==="grade_scale")result={grade_scale:null};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.getByRole("heading",{name:/التحصيل الدراسي/})).toBeVisible();
 await expect(page.locator("#apiConnectionStatus")).toContainText("جلسة التطبيق موثّقة");
 await expect(page.locator("#academicFilesPanel")).toBeVisible();
 await page.locator("#academicYearSelect").selectOption("year-2026");await page.locator("#academicTerm").selectOption("period-first");await page.locator("#classNameSelect").selectOption("1/9");
 await page.locator("#excelFiles").setInputFiles([
  {name:"نتائج-العربية.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("sample-one")},
  {name:"نتائج-الرياضيات.xls",mimeType:"application/vnd.ms-excel",buffer:Buffer.from("sample-two")}
 ]);
 await expect(page.locator("#selectionSummary")).toContainText("2 ملف");await expect(page.locator("#processFiles")).toBeEnabled();expect(forbidden).toEqual([]);
});
test("a corrupt workbook does not prevent parsing the remaining files and approval stays disabled",async({page,context})=>{
 const token="8".repeat(64);
 const library='self.XLSX={read:function(buffer){if(buffer.byteLength===1)throw new Error("ملف Excel تجريبي تالف");return{SheetNames:["كشف"],Sheets:{"كشف":{rows:[["اسم الطالب","المجموع","التقدير"],["أحمد سالم",90,"أ"],["خالد ناصر",78,"ب"]]}}};},utils:{sheet_to_json:function(sheet){return sheet.rows;}}};';
 await context.route("**/academic-performance/vendor/xlsx.full.min.js",route=>route.fulfill({status:200,contentType:"application/javascript",body:library}));
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,is_school_wide_read:false},
   scope:{classes:["1/9"],subjects:["اللغة العربية"],class_subjects:["1/9\\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year-2026",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period-first",academic_year_id:"year-2026",term_code:"first",status:"review"}],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[{name:"1/9"}],active_timetable:{id:"timetable"}}};
  else if(body.action==="list_imports")result={imports:[]};
  else if(body.action==="grade_scale")result={grade_scale:null};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await page.locator("#academicYearSelect").selectOption("year-2026");await page.locator("#academicTerm").selectOption("period-first");await page.locator("#classNameSelect").selectOption("1/9");
 await page.locator("#excelFiles").setInputFiles([
  {name:"ملف-تالف.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("x")},
  {name:"نتائج-العربية.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("valid workbook bytes")}
 ]);
 await page.locator("#processFiles").click();await expect(page.locator("#resultsPanel")).toBeVisible({timeout:15000});
 const displayedFileCount=await page.locator("#fileCount").innerText();const normalizedFileCount=displayedFileCount.replace(/[٠-٩]/g,digit=>String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));expect(normalizedFileCount).toBe("2 ملفات");await expect(page.locator(".ap-file-card-error")).toContainText("ملف Excel تجريبي تالف");
 await expect(page.locator("#fileResults .ap-file-card:not(.ap-file-card-error)")).toContainText("درجة رقمية");
 await expect(page.locator("#stageFiles")).toBeDisabled();await expect(page.locator("#processingTitle")).toContainText("اكتملت الدفعة");
});
test("reuses the existing app session and populates academic context from the scoped archive",async({page})=>{
 const token="a".repeat(64);
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 const capturedRequests=[];
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){
   await route.fulfill({status:204,headers:{
    "access-control-allow-origin":"*",
    "access-control-allow-methods":"POST, OPTIONS",
    "access-control-allow-headers":"authorization, apikey, content-type"
   }});
   return;
  }
  capturedRequests.push({headers:route.request().headers(),body:route.request().postDataJSON()});
  await route.fulfill({
   status:200,
   headers:{"access-control-allow-origin":"*","content-type":"application/json"},
   body:JSON.stringify({
    principal:{type:"teacher",name:"معلم اختبار",is_general_admin:false},
    capabilities:{can_view:true,can_import:false,can_approve:false,can_manage_access:false,is_school_wide_read:false},
    scope:{classes:["1/9","2/9"],subjects:["اللغة العربية"]},
    archive:{
     academic_years:[{id:"year-2026",label:"2026/2027",status:"active"}],
     academic_periods:[
      {id:"period-first",academic_year_id:"year-2026",term_code:"first",status:"awaiting_results"},
      {id:"period-second",academic_year_id:"year-2026",term_code:"second",status:"awaiting_results"}
     ],
     academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:["عربي"],is_active:true}],
     school_classes:[{name:"1/9"},{name:"2/9"}],
     active_timetable:null
    }
   })
  });
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#apiConnectionStatus")).toContainText("جلسة التطبيق موثّقة");
 await expect(page.locator("#academicYearSelect")).toBeVisible();
 await expect(page.locator("#classNameSelect")).toBeVisible();
 await expect(page.locator("#academicYear")).toBeHidden();
 await expect(page.locator("#className")).toBeHidden();
 await expect(page.locator("#academicYearSelect option")).toHaveCount(1);
 await page.locator("#academicYearSelect").selectOption("year-2026");
 await expect(page.locator("#academicTerm option")).toHaveCount(2);
 await page.locator("#academicTerm").selectOption("period-second");
 await page.locator("#classNameSelect").selectOption("2/9");
 expect(capturedRequests.length).toBeGreaterThan(0);
 expect(capturedRequests[0].headers.authorization).toBe("Bearer "+token);
 expect(capturedRequests[0].body).toEqual({action:"bootstrap"});
 expect(capturedRequests.some(request=>request.body.action==="list_imports")).toBeFalsy();
 await expect(page.locator("#academicFilesPanel")).toBeHidden();
 const storage=await page.evaluate(()=>({
  session:sessionStorage.getItem("abuDujana_appSession"),
  local:localStorage.getItem("abuDujana_appSession")
 }));
 expect(storage).toEqual({session:token,local:null});
});

test("student profile preserves names, classes and results from grades 9 through 12",async({page})=>{
 const token="b".repeat(64);
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 const actions=[];
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){
   await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;
  }
  const body=route.request().postDataJSON();actions.push(body.action);
  const common={principal:{type:"teacher",name:"المكلف بالاطلاع الشامل",is_general_admin:false},capabilities:{can_view:true,can_import:false,can_approve:false,can_manage_access:false,is_school_wide_read:true},
   scope:{classes:["1/9","1/10","1/11","1/12"],subjects:["اللغة العربية"]},
   archive:{academic_years:[{id:"year-2026",label:"2026/2027",status:"active"}],
    academic_periods:[
     {id:"period-first",academic_year_id:"year-2026",term_code:"first",status:"approved"},
     {id:"period-second",academic_year_id:"year-2026",term_code:"second",status:"approved"}
    ],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[],active_timetable:null}};
  let result={};
  if(body.action==="bootstrap")result=common;
  else if(body.action==="list_imports")result={imports:[
   {id:"new-ar",class_name:"1/9",subject_id:"ar",subject_name:"اللغة العربية",status:"approved",row_count:200,matched_count:197,ambiguous_count:1,unmatched_count:2},
   {id:"old-ar",class_name:"1/9",subject_id:"ar",subject_name:"اللغة العربية",status:"superseded",row_count:999,matched_count:0,ambiguous_count:0,unmatched_count:999},
   {id:"new-math",class_name:"1/9",subject_id:"math",subject_name:"الرياضيات",status:"review",row_count:150,matched_count:148,ambiguous_count:1,unmatched_count:1}
  ]};
  else if(body.action==="student_search")result={students:[{id:105,student_name:"الاسم الحالي للطالب",class_name:"1/12"}]};
  else if(body.action==="period_analytics")result={analytics:{summary:{student_count:197,total_results:200,subject_count:1,class_count:4,pass_rate:93.4,average_normalized_score:88.5,students_at_risk:3,students_at_risk_multi_subject:1},
   grade_counts:{"أ":100,"ب":120,"ج":150,"د":32},
   subjects:[{class_name:"1/9",subject_name:"اللغة العربية",student_count:25,result_count:25,average_normalized_score:80,pass_rate:88,subject_pass_rate:82,pass_rate_difference:6}],
   relative_strengths:[{class_name:"1/9",subject_name:"اللغة العربية",pass_rate:88,subject_pass_rate:82,pass_rate_difference:6}],
   relative_followups:[],
   classes:[{class_name:"1/9",student_count:25,result_count:100,average_normalized_score:79,pass_rate:85}],
   students_at_risk:[{student_id:105,student_name:"طالب متعثر",class_names:["1/9"],failed_subject_count:2,included_subject_count:8,failed_subjects:["الرياضيات","اللغة العربية"]}]}};
  else if(body.action==="period_comparison")result={comparison:{periods:[{academic_year_label:"2026/2027",term_code:"first",student_count:201,result_count:402,pass_rate:85.2,average_normalized_score:79.5},{academic_year_label:"2026/2027",term_code:"second",student_count:198,result_count:396,pass_rate:87.1,average_normalized_score:80.4}],
   cohort:{shared_student_count:180,union_student_count:219,overlap_rate:82.2},
   subjects:[{academic_year_label:"2026/2027",term_code:"first",class_name:"1/9",subject_name:"اللغة العربية",student_count:25,result_count:25,pass_rate:88,average_normalized_score:80}]}};


  else if(body.action==="import_detail")result={detail:{analytics:{total_rows:200,included_students:197,pass_rate:93.4,average:88.5,absent:3,unresolved:0,grade_counts:{"أ":50,"ب":70},grade_scale_configured:true},
   review:{rows:[{id:"00000000-0000-4000-8000-000000000001",source_row_number:2,student_name_snapshot:"طالب تجريبي",student_class_name_snapshot:"1/9",score:92,max_score:100,grade_label_snapshot:"أ",result_status:"included",match_status:"matched",candidate_ids:[]}],next_offset:null}},context:{class_name:"1/9",subject_name:"اللغة العربية"}};
  else if(body.action==="grade_students")result={students:{rows:[{student_name:"طالب مجيد",class_name:"1/9",score:92,max_score:100}],total_count:1,next_offset:null},context:{class_name:"1/9"}};
  else if(body.action==="student_timeline")result={timeline:{student_id:105,current_student:{student_id:105,current_name:"الاسم الحالي للطالب",current_class_name:"1/12"},total_count:4,next_offset:null,records:[
   {academic_year_label:"2026/2027",term_code:"first",class_name:"1/9",subject_name:"اللغة العربية",source_name_snapshot:"اسم الطالب في التاسع",matched_student_name_snapshot:"الاسم الحالي للطالب",score:70,max_score:100,normalized_score:70,grade_label:"ج",result_status:"included",import_status:"approved"},
   {academic_year_label:"2027/2028",term_code:"first",class_name:"1/10",subject_name:"اللغة العربية",source_name_snapshot:"اسم الطالب في العاشر",matched_student_name_snapshot:"الاسم الحالي للطالب",score:78,max_score:100,normalized_score:78,grade_label:"ب",result_status:"included",import_status:"approved"},
   {academic_year_label:"2028/2029",term_code:"first",class_name:"1/11",subject_name:"اللغة العربية",source_name_snapshot:"اسم الطالب في الحادي عشر",matched_student_name_snapshot:"الاسم الحالي للطالب",score:85,max_score:100,normalized_score:85,grade_label:"ب",result_status:"included",import_status:"approved"},
   {academic_year_label:"2029/2030",term_code:"first",class_name:"1/12",subject_name:"اللغة العربية",source_name_snapshot:"اسم الطالب في الثاني عشر",matched_student_name_snapshot:"الاسم الحالي للطالب",score:92,max_score:100,normalized_score:92,grade_label:"أ",result_status:"included",import_status:"approved"}
  ]}};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#overviewSubjects")).toHaveText(/^(1|١)$/);
 await expect(page.locator("#overviewRows")).toHaveText(/^(200|٢٠٠)$/);
 await expect(page.locator("#overviewUnmatched")).toHaveText("93.4%");
 await expect(page.locator("#overviewApproved")).toHaveText(/^(197|١٩٧)$/);
 await page.locator("#analyticsClass").selectOption("1/9");
 await page.getByRole("button",{name:"تحميل تحليل الفترة"}).click();
 await expect(page.locator(".ap-review-metric")).toHaveCount(6);
 await expect(page.locator("#periodSubjectTable")).toContainText("اللغة العربية");
 await expect(page.locator("#periodRiskList")).toContainText("طالب متعثر");
 await page.getByRole("button",{name:"إنشاء المقارنة"}).click();
 await expect(page.locator("#periodComparisonMetrics .ap-review-metric")).toHaveCount(3);
 await expect(page.locator("#periodComparisonTable")).toContainText("الفصل الأول");
 await expect(page.locator("#periodComparisonSubjects")).toContainText("اللغة العربية");
 await page.locator(".ap-risk-student").click();
 await expect(page.locator("#historyTimeline")).toBeVisible();
 await expect(page.locator(".ap-history-record")).toHaveCount(4);
 expect(actions).not.toContain("list_imports");
 expect(actions).not.toContain("import_detail");
 expect(actions).not.toContain("grade_students");
 await page.locator("#historyClass").selectOption("1/12");
 await page.locator("#historyQuery").fill("الاسم الحالي");
 await page.locator("#searchStudent").click();
 await expect(page.locator(".ap-history-candidate")).toHaveCount(1);
 await page.locator(".ap-history-candidate").click();
 await expect(page.locator(".ap-history-record")).toHaveCount(4);
 await expect(page.locator("#historyStudentCurrentClass")).toContainText("1/12");
 await expect(page.locator("#historyRecords")).toContainText("اسم الطالب في التاسع");
 await expect(page.locator("#historyRecords")).toContainText("اسم الطالب في العاشر");
 await expect(page.locator("#historyRecords")).toContainText("اسم الطالب في الحادي عشر");
 await expect(page.locator("#historyRecords")).toContainText("اسم الطالب في الثاني عشر");
 expect(actions).toContain("student_search");expect(actions).toContain("student_timeline");
 expect(actions).not.toContain("list_imports");expect(actions).not.toContain("import_detail");expect(actions).not.toContain("grade_students");
});

test("approval stays blocked until timetable teacher assignment is verified",async({page})=>{
 const token="c".repeat(64),actions=[];let assignmentResolved=false,approved=false;
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 page.on("dialog",dialog=>dialog.accept());
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();actions.push(body.action);
  const base={principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true},
   scope:{classes:["1/9"],subjects:["اللغة العربية"],class_subjects:[]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"review"}],
    academic_subjects:[{id:"subject",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[],active_timetable:{id:"timetable-v1"}}};
  let result={};
  if(body.action==="bootstrap")result=base;
  else if(body.action==="list_imports")result={imports:[{id:"import-1",class_name:"1/9",subject_id:"ar",subject_name:"اللغة العربية",file_name:"arabic.xlsx",status:approved?"approved":"review",row_count:1,matched_count:1,ambiguous_count:0,unmatched_count:0,teacher_assignment_status:assignmentResolved?"resolved":"pending"}]};
  else if(body.action==="import_detail")result={detail:{analytics:{total_rows:1,included_students:1,pass_rate:100,average:92,absent:0,unresolved:0,grade_counts:{"أ":1},grade_scale_configured:true},
   review:{rows:[{id:"00000000-0000-4000-8000-000000000002",source_row_number:2,student_name_snapshot:"طالب",student_class_name_snapshot:"1/9",score:92,max_score:100,grade_label_snapshot:"أ",result_status:"included",match_status:"matched",candidate_ids:[]}],next_offset:null}},
   context:{class_name:"1/9",subject_name:"اللغة العربية",timetable_version_id:"timetable-v1",teacher_assignment_status:assignmentResolved?"resolved":"pending"}};
  else if(body.action==="teacher_candidates")result={teachers:[{id:7,name:"معلم المادة"}],assignment_source:"timetable_verified",timetable_version_id:"timetable-v1"};
  else if(body.action==="verify_teacher_assignments"){assignmentResolved=true;result={ok:true,assignment:{teacher_assignment_status:"resolved"}};}
  else if(body.action==="approve_import"){approved=true;result={ok:true,approval:{status:"approved"}};}
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await page.getByRole("button",{name:"مراجعة"}).click();
 const blocked=page.getByRole("button",{name:"استكمال شروط الاعتماد أولاً"});
 await expect(blocked).toBeDisabled();
 await page.getByRole("button",{name:"قراءة إسناد المعلم"}).click();
 await page.locator(".ap-teacher-select").selectOption(["7"]);
 await page.getByRole("button",{name:"توثيق المعلمين المختارين"}).click();
 await expect(page.getByRole("button",{name:"اعتماد النتائج رسمياً"})).toBeEnabled();
 await page.getByRole("button",{name:"اعتماد النتائج رسمياً"}).click();
 await expect(page.locator("#importDetailPanel")).toContainText("معتمد رسمياً");
 expect(actions).toContain("verify_teacher_assignments");expect(actions).toContain("approve_import");
});

test("main school app exposes a permission-gated academic performance entry",async({page})=>{
 const response=await page.request.get(origin+"/index.html");
 expect(response.ok()).toBeTruthy();
 const html=await response.text();
 expect(html).toContain('id="academicPerformanceBtn"');
 expect(html).toContain('id="academicManagerDashboardCard"');
 expect(html).toContain('id="perm_p_academicPerformance"');
 expect(html).toContain('id="perm_p_academicPerformanceScope"');
 expect(html).toContain('id="customAcademicPermissionModal"');
 expect(html).toContain("function saveCustomAcademicPermission");
 expect(html).toContain('"academicPerformance","academicPerformanceScope"');
 expect(html).toContain("function canAccessAcademicPerformance");
 expect(html).toContain("openAcademicPerformanceModule()");
});

test("academic management module exposes subject directory only; beneficiary permissions own access scope",async({page})=>{
 const token="d".repeat(64),actions=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 page.on("dialog",dialog=>dialog.accept());
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();actions.push(body.action);let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,is_school_wide_read:false},
   scope:{classes:["1/9","2/9"],subjects:["اللغة العربية"],class_subjects:[]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"awaiting_results"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="list_imports")result={imports:[]};
  else if(body.action==="grade_scale")result={grade_scale:null};
  else if(body.action==="subject_create")result={subject:{id:"new-subject",name:body.name,aliases:body.aliases,is_active:true}};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#academicAccessNav")).toBeVisible();
 await page.locator("#academicAccessNav").click();
 await expect(page.locator("#academicAccessPanel")).toContainText("إدارة دليل المواد الأكاديمية");
 await expect(page.locator("#academicSubjectName")).toBeVisible();
 await expect(page.getByRole("button",{name:"تحميل قائمة المعلمين"})).toHaveCount(0);
 await expect(page.locator(".ap-access-teacher")).toHaveCount(0);
 await expect(page.locator("#academicAccessList")).toHaveCount(0);
 await page.locator("#academicSubjectName").fill("مهارات البحث");
 await page.locator("#academicSubjectAliases").fill("بحث، مهارات بحث");
 await page.getByRole("button",{name:"حفظ المادة"}).click();
 await expect.poll(()=>actions.includes("subject_create")).toBe(true);
 expect(actions).not.toContain("teacher_access_list");
 expect(actions).not.toContain("teacher_access_update");
});


test("custom beneficiaries with an explicit school-wide grant see school results read-only",async({page})=>{
 const token="d".repeat(64);
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 const calls=[];
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();calls.push(body.action);let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"custom",name:"نائب المدير",is_general_admin:false},
   capabilities:{can_view:true,can_import:false,can_approve:false,can_manage_access:false,is_school_wide_read:true},
   scope:{classes:["1/9","2/9","1/10"],subjects:["اللغة العربية","الرياضيات"],class_subjects:["1/9\u001fاللغة العربية","2/9\u001fاللغة العربية","1/10\u001fالرياضيات"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"approved"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true},{id:"math",name:"الرياضيات",aliases:[],is_active:true}],
    school_classes:[{name:"1/9"},{name:"2/9"},{name:"1/10"}]}
  };
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#academicReportsPanel")).toBeVisible();
 await expect(page.locator("#academicFilesPanel")).toBeHidden();
 await expect(page.locator("#academicAccessPanel")).toBeHidden();
 expect(await page.locator('#reportScopeType option[value="school"]').evaluate(node=>node.hidden)).toBe(false);
 expect(await page.locator('#reportType option[value="student_profile"]').isDisabled()).toBe(false);
 expect(await page.locator("#classNameSelect").locator("option").allTextContents()).toContain("1/10");
 expect(calls).not.toContain("list_imports");
});


test("custom supervisors see only read-only reports and cannot open improvement-plan workflows",async({page})=>{
 const token="f".repeat(64);let planListCalls=0,planWriteCalls=0;
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){
   await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;
  }
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"custom",name:"مشرف زائر",is_general_admin:false},
   capabilities:{can_view:true,can_import:false,can_approve:false,can_manage_access:false},
   scope:{classes:["1/9"],subjects:["اللغة العربية"],class_subjects:["1/9\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"awaiting_results"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[]}
  };
  else if(body.action==="list_imports")result={imports:[]};
  else if(body.action==="plan_list"){planListCalls++;result={plans:[]};}
  else if(["plan_save","plan_approve","plan_action_update","plan_evidence_add"].includes(body.action)){planWriteCalls++;result={};}
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#improvementPlansPanel")).toBeHidden();
 await expect(page.locator("#planDraftForm")).toBeHidden();
 await expect(page.locator("#academicReportsPanel")).toBeVisible();
 await expect(page.locator('#reportType option[value="improvement_plans"]')).toBeDisabled();
 await expect(page.locator('#reportType option[value="supervisory_visit_pack"]')).toBeDisabled();
 expect(planListCalls).toBe(0);
 await page.locator("#reportType").evaluate(select=>{select.value="improvement_plans";});
 await page.locator("#generateAcademicReport").click();
 await expect(page.locator("#academicReportStatus")).toContainText("خارج نطاق صلاحية المشرف");
 expect(planListCalls).toBe(0);
 expect(planWriteCalls).toBe(0);
});
test("real Web Worker parses a multi-row XLSX and computes SHA-256 off the page thread",async({page})=>{
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),"e".repeat(64));
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();
  const result=body.action==="bootstrap"?{principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true},scope:{classes:[],subjects:[],class_subjects:[]},
   archive:{academic_years:[],academic_periods:[],academic_subjects:[],school_classes:[]}}:
   body.action==="list_imports"?{imports:[]}:{};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await page.addScriptTag({url:origin+"/academic-performance/vendor/xlsx.full.min.js"});
 const result=await page.evaluate(async()=>{
  const rows=[["مدرسة أبو دجانة"],["كشف نتائج"],["م","اسم الطالب","المجموع","التقدير","حالة القيد"]];
  for(let i=1;i<=1000;i++)rows.push([i,"طالب تجريبي "+i,50+(i%50),i%2?"أ":"ب","منتظم"]);
  const workbook=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet(rows),"نتائج");
  const output=XLSX.write(workbook,{bookType:"xlsx",type:"array"});
  const buffer=new Uint8Array(output).buffer;
  const worker=new Worker(new URL("./academic-import.worker.js",location.href));
  const tick=new Promise(resolve=>setTimeout(()=>resolve(true),0));
  const parsed=new Promise((resolve,reject)=>{
   worker.onmessage=event=>{
    if(event.data.type==="complete"){worker.terminate();resolve(event.data);}
    if(event.data.type==="error"){worker.terminate();reject(new Error(event.data.message));}
   };
   worker.postMessage({type:"parseWorkbook",fileName:"نتائج-اللغة-العربية.xlsx",buffer},[buffer]);
  });
  const [data,uiTick]=await Promise.all([parsed,tick]);
  return {sheetCount:data.sheetCount,rowCount:data.rowCount,records:data.sheets[0].extraction.records.length,
   sha256:data.sha256,uiTick};
 });
 expect(result.sheetCount).toBe(1);
 expect(result.rowCount).toBe(1003); // All non-empty source rows, including title and header rows.
 expect(result.records).toBe(1000);
 expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
 expect(result.uiTick).toBe(true);
});

test("mobile workspace fits the viewport without horizontal overflow",async({page})=>{
 await page.setViewportSize({width:375,height:812});await page.goto(origin+"/academic-performance/academic-performance.html");
 const dimensions=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
 expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width);await expect(page.getByRole("heading",{name:/التحصيل الدراسي/})).toBeVisible();
});

test("assigned teachers can see their own analytics but never see import, review, criteria or plan controls",async({page})=>{
 const token="a".repeat(64),periodId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",yearId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
 const calls=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();calls.push(body.action);
  let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"teacher",name:"معلم المادة",is_general_admin:false},
   capabilities:{can_view:true,can_import:false,can_approve:false,can_manage_access:false,is_school_wide_read:false},
   scope:{classes:["9/1"],subjects:["اللغة العربية"],class_subjects:["9/1\u001fاللغة العربية"]},
   archive:{academic_years:[{id:yearId,label:"2026/2027",status:"active"}],
    academic_periods:[{id:periodId,academic_year_id:yearId,term_code:"first",status:"active"}],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[{name:"9/1"}],active_timetable:null}
  };
  await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#apNavAnalytics")).toBeVisible();
 await expect(page.locator("#apNavTimeline")).toBeVisible();
 await expect(page.locator("#apNavReports")).toBeVisible();
 for(const id of ["#apNavImport","#apNavFiles","#apNavImports","#apNavPlans","#apNavCriteria","#academicAccessNav"])
  await expect(page.locator(id)).toBeHidden();
 for(const id of ["#academicFilesPanel","#resultsPanel","#processingPanel","#importsPanel","#improvementPlansPanel","#gradeScalePanel","#academicAccessPanel"])
  await expect(page.locator(id)).toBeHidden();
 await expect(page.locator("#academicReportsPanel")).toBeVisible();
 await expect(page.locator("#studentHistoryPanel")).toBeVisible();
 expect(await page.locator('#reportScopeType option[value="school"]').evaluate(node=>node.hidden)).toBe(true);
 expect(await page.locator('#reportType option[value="by_grade"]').isDisabled()).toBe(true);
 expect(calls).not.toContain("list_imports");
 expect(calls).not.toContain("grade_scale");
});

test("explicit school-wide delegation unlocks broad read reports without showing administration controls",async({page})=>{
 const token="b".repeat(64),periodId="cccccccc-cccc-4ccc-8ccc-cccccccccccc",yearId="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"teacher",name:"المكلف بالاطلاع الشامل",is_general_admin:false},
   capabilities:{can_view:true,can_import:false,can_approve:false,can_manage_access:false,is_school_wide_read:true},
   scope:{classes:["9/1","9/2","10/1"],subjects:["اللغة العربية","الرياضيات"],class_subjects:["9/1\u001fاللغة العربية","9/2\u001fاللغة العربية","10/1\u001fالرياضيات"]},
   archive:{academic_years:[{id:yearId,label:"2026/2027",status:"active"}],
    academic_periods:[{id:periodId,academic_year_id:yearId,term_code:"first",status:"active"}],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true},{id:"subject-math",name:"الرياضيات",aliases:[],is_active:true}],
    school_classes:[{name:"9/1"},{name:"9/2"},{name:"10/1"}],active_timetable:null}
  };
  await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#academicReportsPanel")).toBeVisible();
 await expect(page.locator("#apNavReports")).toBeVisible();
 await expect(page.locator("#academicFilesPanel")).toBeHidden();
 await expect(page.locator("#gradeScalePanel")).toBeHidden();
 await expect(page.locator("#academicAccessPanel")).toBeHidden();
 expect(await page.locator('#reportScopeType option[value="school"]').evaluate(node=>node.hidden)).toBe(false);
 expect(await page.locator('#reportScopeType option[value="grade"]').evaluate(node=>node.hidden)).toBe(false);
 expect(await page.locator('#reportType option[value="by_grade"]').isDisabled()).toBe(false);
 expect(await page.locator('#reportType option[value="student_profile"]').isDisabled()).toBe(false);
 expect(await page.locator("#classNameSelect").locator("option").allTextContents()).toContain("10/1");
});

test("premium academic workspace adapts its navigation and layout across desktop, tablet and phone",async({page})=>{
 const token="e".repeat(64),periodId="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",yearId="ffffffff-ffff-4fff-8fff-ffffffffffff";
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,is_school_wide_read:false},
   scope:{classes:["9/1"],subjects:["اللغة العربية"],class_subjects:["9/1\u001fاللغة العربية"]},
   archive:{academic_years:[{id:yearId,label:"2026/2027",status:"active"}],
    academic_periods:[{id:periodId,academic_year_id:yearId,term_code:"first",status:"active"}],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[{name:"9/1"}],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="grade_scale")result={grade_scale:null};
  else if(body.action==="list_imports")result={imports:[]};
  await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(result)});
 });
 await page.setViewportSize({width:1440,height:960});
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator(".ap-sidebar")).toBeVisible();
 await expect(page.locator("#apNavOverview")).toBeVisible();
 const desktop=await page.evaluate(()=>({
  columns:getComputedStyle(document.querySelector(".ap-shell")).gridTemplateColumns,
  sidebarHeight:document.querySelector(".ap-sidebar").getBoundingClientRect().height,
  mainWidth:document.querySelector(".ap-main").getBoundingClientRect().width,
  docWidth:document.documentElement.clientWidth,
  scrollWidth:document.documentElement.scrollWidth
 }));
 expect(desktop.sidebarHeight).toBeGreaterThan(700);
 expect(desktop.mainWidth).toBeGreaterThan(800);
 expect(desktop.scrollWidth).toBeLessThanOrEqual(desktop.docWidth);

 await page.setViewportSize({width:820,height:1180});
 const tablet=await page.evaluate(()=>({
  columns:getComputedStyle(document.querySelector(".ap-shell")).gridTemplateColumns,
  sidebarHeight:document.querySelector(".ap-sidebar").getBoundingClientRect().height,
  width:document.documentElement.clientWidth,
  scroll:document.documentElement.scrollWidth
 }));
 expect(tablet.sidebarHeight).toBeLessThan(150);
 expect(tablet.scroll).toBeLessThanOrEqual(tablet.width);

 await page.setViewportSize({width:390,height:844});
 const phone=await page.evaluate(()=>({
  sidebarHeight:document.querySelector(".ap-sidebar").getBoundingClientRect().height,
  width:document.documentElement.clientWidth,
  scroll:document.documentElement.scrollWidth,
  navScroll:getComputedStyle(document.querySelector(".ap-side-nav")).overflowX,
  shellWidth:document.querySelector(".ap-shell").getBoundingClientRect().width
 }));
 expect(phone.sidebarHeight).toBeLessThan(100);
 expect(phone.scroll).toBeLessThanOrEqual(phone.width);
 expect(phone.shellWidth).toBeLessThanOrEqual(phone.width);
 await expect(page.locator("#excelFiles")).toBeAttached();
 await expect(page.locator("#processFiles")).toBeVisible();
 await expect(page.locator("#studentHistoryPanel")).toBeVisible();
});


test("improvement plans stay drafts until approval and retain action evidence",async({page})=>{
 const token="f".repeat(64);let planStatus="none",actionStatus="pending",evidence=[],evidenceRequests=0,actionUpdateRequests=0,actionUpdatePayload=null,planEvidenceDialog=null,planDialogs=[];
 const planId="11111111-1111-4111-8111-111111111111",actionId="22222222-2222-4222-8222-222222222222";
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.on("dialog",async dialog=>{planEvidenceDialog=dialog.message();planDialogs.push(dialog.message());await dialog.dismiss();});
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true},
   scope:{classes:["1/9"],subjects:["اللغة العربية"],class_subjects:["1/9\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"active"},{id:"period2",academic_year_id:"year",term_code:"second",status:"awaiting_results"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[],active_timetable:{id:"timetable"}}};
  else if(body.action==="list_imports")result={imports:[]};
  else if(body.action==="plan_list")result={plans:planStatus==="none"?[]:[{id:planId,academic_period_id:"period",scope_type:"class",scope_key:"1/9",title:"رفع التحصيل في اللغة العربية",focus_area:"انخفاض نسبة النجاح",status:planStatus,
   actions:[{id:actionId,action_title:"حصص علاجية",action_description:"تنفيذ حصة دعم",responsible_name:"معلم المادة",due_date:"2027-01-15",status:actionStatus,result_note:"",evidence}]}]};
  else if(body.action==="period_analytics")result={analytics:{summary:{student_count:25,pass_rate:72,students_at_risk:8},classes:[{class_name:"1/9",student_count:25,pass_rate:72}],subjects:[]}};
  else if(body.action==="plan_save"){planStatus="draft";result={plan:{id:planId,status:"draft"}};}
  else if(body.action==="plan_approve"){planStatus=body.status;result={plan:{id:planId,status:planStatus}};}
  else if(body.action==="plan_action_update"){actionUpdateRequests++;actionUpdatePayload=body;actionStatus=body.status;result={action:{id:actionId,status:actionStatus}};}
  else if(body.action==="plan_evidence_add"){evidenceRequests++;evidence.push({id:"e1",evidence_type:body.evidence_type,evidence_note:body.evidence_note,recorded_by:"مدير النظام",recorded_at:"2026-12-23"});result={evidence:evidence[0]};}
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#improvementPlansPanel")).toBeVisible();
 await page.locator("#planTitle").fill("رفع التحصيل في اللغة العربية");
 await page.locator("#planFocus").fill("انخفاض نسبة النجاح");
 await page.locator("#planActionsText").fill("حصص علاجية | تنفيذ حصة دعم أسبوعية");
 await page.locator("#planResponsible").fill("معلم المادة");
 await page.getByRole("button",{name:"حفظ الخطة كمسودة"}).click();
 await expect(page.locator("#improvementPlansList")).toContainText("مسودة");
 await page.getByRole("button",{name:"اعتماد الخطة"}).click();
 await expect(page.locator("#improvementPlansList")).toContainText("معتمدة");
 await page.getByRole("button",{name:"بدء التنفيذ"}).click();
 await expect(page.locator("#improvementPlansList")).toContainText("قيد التنفيذ");
 const actionCard=page.locator(".ap-plan-action").filter({hasText:"حصص علاجية"});
 const actionStatusSelect=actionCard.locator(".ap-plan-action-controls select");
 const actionResultNote=actionCard.locator(".ap-plan-action-controls textarea");
 await actionStatusSelect.selectOption("completed");
 await expect(actionStatusSelect).toHaveValue("completed");
 await actionResultNote.fill("تم تنفيذ الحصص العلاجية");
 await expect(actionStatusSelect).toHaveValue("completed");
 const actionSaveButton=actionCard.getByRole("button",{name:"حفظ الإجراء"});
 await expect(actionSaveButton).toBeEnabled();
 const buttonRowState=await actionSaveButton.evaluate(button=>({parentClass:button.parentElement?.className,actionRowFound:Boolean(button.closest(".ap-plan-action")),selectedStatus:button.closest(".ap-plan-action")?.querySelector(".ap-plan-action-controls select")?.value}));
 expect(buttonRowState).toEqual({parentClass:"ap-plan-action-controls",actionRowFound:true,selectedStatus:"completed"});
 await actionSaveButton.click();
 await expect.poll(()=>actionUpdateRequests).toBe(1);
 expect(actionUpdatePayload?.status).toBe("completed");
 await expect.poll(()=>actionStatus).toBe("completed");
 await expect(page.locator("#improvementPlansStatus")).toContainText("خطة في هذه الفترة.");
 await expect(page.locator(".ap-plan-action-controls select")).toHaveValue("completed");
 const evidenceCard=actionCard;
 const evidenceType=evidenceCard.locator(".ap-plan-evidence input");
 const evidenceNote=evidenceCard.locator(".ap-plan-evidence textarea");
 const evidenceButton=evidenceCard.locator(".ap-plan-evidence button");
 await expect(evidenceCard).toBeVisible();
 await expect(evidenceType).toBeEnabled();
 await expect(evidenceNote).toBeEnabled();
 await expect(evidenceButton).toBeEnabled();
 await evidenceType.fill("سجل متابعة");
 const noteHandle=await evidenceNote.elementHandle();
 await noteHandle.evaluate(node=>{node.dataset.testIdentity="original-evidence-note";});
 await evidenceNote.fill("تم توثيق نتائج المتابعة");
 const noteDiagnostic=await noteHandle.evaluate(node=>({connected:node.isConnected,value:node.value,identity:node.dataset.testIdentity}));
 const liveNoteDiagnostic=await evidenceNote.evaluate(node=>({connected:node.isConnected,value:node.value,identity:node.dataset.testIdentity}));
 console.log("EVIDENCE NOTE DIAGNOSTIC",JSON.stringify({noteDiagnostic,liveNoteDiagnostic}));
 await expect(evidenceType).toHaveValue("سجل متابعة");
 await expect(evidenceNote).toHaveValue("تم توثيق نتائج المتابعة");
 await evidenceButton.click();
 expect(planEvidenceDialog,"unexpected plan dialog: "+planDialogs.join(" | ")).toBeNull();
 await expect(page.locator("#improvementPlansStatus"),"evidence handler result: "+await page.locator("#improvementPlansStatus").textContent()).toContainText("جارٍ حفظ الشاهد");
 await expect.poll(()=>evidenceRequests).toBe(1);
 await expect(page.locator("#improvementPlansStatus")).toContainText("تم حفظ الشاهد");
 expect(planEvidenceDialog).toBeNull();
 await expect(page.locator(".ap-plan-evidence-list")).toContainText("تم توثيق نتائج المتابعة");
 await page.getByRole("button",{name:"إكمال الخطة"}).click();
 await expect(page.locator("#improvementPlansList")).toContainText("مكتملة");
});
