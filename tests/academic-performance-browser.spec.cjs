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
   const ext=path.extname(file).toLowerCase(),types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8"};
   res.writeHead(200,{"content-type":types[ext]||"application/octet-stream","cache-control":"no-store"});res.end(content);
  });
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));origin="http://127.0.0.1:"+server.address().port;
});
test.afterAll(async()=>{if(server)await new Promise(resolve=>server.close(resolve));});



test("selecting a student history fills the stable ID in the individual report",async({page})=>{
 const token="c".repeat(64),periodId="77777777-7777-4777-8777-777777777777",yearId="88888888-8888-4888-8888-888888888888";
 let searchRequest=null;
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
  else if(body.action==="student_search"){searchRequest=body;result={students:[{id:501,student_name:"محمد بن سالم",class_name:"9/1"}]};}
  else if(body.action==="student_timeline")result={timeline:{
   student_id:501,current_student:{student_id:501,current_name:"اسم الطالب الحالي",current_class_name:"10/2"},
   total_count:1,next_offset:null,records:[{result_id:"history-result-1",academic_year_label:"2026/2027",term_code:"first",class_name:"9/1",subject_name:"اللغة العربية",source_name_snapshot:"اسم في الكشف القديم",matched_student_name_snapshot:"الاسم التاريخي في دليل الطالب",score:91,max_score:100,normalized_score:91,grade_label:"أ",result_status:"included",import_status:"approved"}]
  }};
  else if(body.action==="list_imports")result={imports:[]};
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await page.locator("#historyQuery").fill("محمد سالم");
 await expect(page.locator(".ap-history-candidate")).toHaveCount(1);
 expect(searchRequest?.class_name).toBeNull();
 expect(searchRequest?.query).toBe("محمد سالم");
 await expect(page.locator(".ap-history-candidate")).toContainText("محمد بن سالم");
 await page.locator(".ap-history-candidate").click();
 await expect(page.locator("#historyStudentName")).toHaveText("اسم الطالب الحالي");
 await expect(page.locator("#historyStudentCurrentClass")).toContainText("10/2");
 await expect(page.locator("#historyRecords")).toContainText("9/1");
 await expect(page.locator("#historyRecords")).toContainText("اسم الكشف: اسم في الكشف القديم");
 await expect(page.locator("#historyRecords")).toContainText("الاسم في دليل الطالب: الاسم التاريخي في دليل الطالب");
 await expect(page.locator("#historyTrendChart svg")).toBeVisible();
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
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,can_print_reports:true},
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
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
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
 await expect(page.locator("#academicReportOutput")).toContainText("مدرسة أبو دجانة الأنصاري للبنين (9–12)");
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
 expect(wordBytes.includes(Buffer.from("مدرسة أبو دجانة الأنصاري للبنين","utf8"))).toBe(true);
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
test("standalone page renders without the main index and accepts multiple Excel files",async({page})=>{
 const forbidden=[];page.on("request",request=>{if(/supabase\.co|student-affairs|app_data_gateway/i.test(request.url()))forbidden.push(request.url());});
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.getByRole("heading",{name:/التحصيل الدراسي/})).toBeVisible();
 await expect(page.locator("#apiConnectionStatus")).toContainText("معاينة محلية");
 await page.locator("#academicYear").fill("2026/2027");await page.locator("#academicTerm").selectOption("first");await page.locator("#className").fill("1/9");
 await page.locator("#excelFiles").setInputFiles([
  {name:"نتائج-العربية.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("sample-one")},
  {name:"نتائج-الرياضيات.xls",mimeType:"application/vnd.ms-excel",buffer:Buffer.from("sample-two")}
 ]);
 await expect(page.locator("#selectionSummary")).toContainText("2 ملف");await expect(page.locator("#processFiles")).toBeEnabled();expect(forbidden).toEqual([]);
});
test("a corrupt workbook does not prevent parsing the remaining files and approval stays disabled",async({page,context})=>{
 const library='self.XLSX={read:function(buffer){if(buffer.byteLength===1)throw new Error("ملف Excel تجريبي تالف");return{SheetNames:["كشف"],Sheets:{"كشف":{rows:[["اسم الطالب","المجموع","التقدير"],["أحمد سالم",90,"أ"],["خالد ناصر",78,"ب"]]}}};},utils:{sheet_to_json:function(sheet){return sheet.rows;}}};';
 await context.route("**/academic-performance/vendor/xlsx.full.min.js",route=>route.fulfill({status:200,contentType:"application/javascript",body:library}));
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await page.locator("#academicYear").fill("2026/2027");await page.locator("#academicTerm").selectOption("first");await page.locator("#className").fill("1/9");
 await page.locator("#excelFiles").setInputFiles([
  {name:"ملف-تالف.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("x")},
  {name:"نتائج-العربية.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("valid workbook bytes")}
 ]);
 await page.locator("#processFiles").click();await expect(page.locator("#resultsPanel")).toBeVisible({timeout:15000});
 const displayedFileCount=await page.locator("#fileCount").innerText();const normalizedFileCount=displayedFileCount.replace(/[٠-٩]/g,digit=>String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));expect(normalizedFileCount).toBe("2 ملفات");await expect(page.locator(".ap-file-card-error")).toContainText("ملف Excel تجريبي تالف");
 await expect(page.locator(".ap-file-card:not(.ap-file-card-error)")).toContainText("درجة رقمية");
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
    principal:{type:"teacher",name:"معلم اختبار"},
    capabilities:{can_view:true,can_import:false,can_approve:false,can_manage_access:false,can_view_schoolwide:false},
    scope:{classes:["1/9","2/9"],subjects:["اللغة العربية"]},
    archive:{
     academic_years:[{id:"year-2026",label:"2026/2027",status:"active"}],
     academic_periods:[
      {id:"period-first",academic_year_id:"year-2026",term_code:"first",status:"awaiting_results"},
      {id:"period-second",academic_year_id:"year-2026",term_code:"second",status:"awaiting_results"}
     ],
     academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:["عربي"],is_active:true}],
     school_classes:[{name:"1/9"},{name:"2/9"}],
     active_timetable:{id:"timetable-3",version:3}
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
 expect(capturedRequests.some(request=>request.body.action==="list_imports")).toBe(false);
 await expect(page.locator("#importWorkspace")).toBeHidden();
 await expect(page.locator("#academicFilesPanel")).toBeHidden();
 await expect(page.locator("#apNavImport")).toBeHidden();
 await expect(page.locator("#apNavImports")).toBeHidden();
 await expect(page.locator("#apNavToppers")).toBeHidden();
 const storage=await page.evaluate(()=>({
  session:sessionStorage.getItem("abuDujana_appSession"),
  local:localStorage.getItem("abuDujana_appSession")
 }));
 expect(storage).toEqual({session:token,local:null});
});

test("delegated read-only student history preserves results from grades 9 through 12 without exposing raw imports",async({page})=>{
 const token="b".repeat(64),actions=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();actions.push(body.action);let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"custom",name:"نائب المدير",is_general_admin:false},
   capabilities:{can_view:true,can_view_schoolwide:true,can_view_grade_toppers:true,can_print_grade_toppers:true,can_import:false,can_approve:false,can_manage_access:false},
   scope:{classes:["1/12","1/10","1/9","1/11"],subjects:["اللغة العربية"],class_subjects:[
    "1/9\u001fاللغة العربية","1/10\u001fاللغة العربية","1/11\u001fاللغة العربية","1/12\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year-2026",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period-first",academic_year_id:"year-2026",term_code:"first",status:"approved"},
     {id:"period-second",academic_year_id:"year-2026",term_code:"second",status:"approved"}],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],
    school_classes:[{name:"1/9"},{name:"1/10"},{name:"1/11"},{name:"1/12"}]}
  };
  else if(body.action==="period_analytics")result={analytics:{
   summary:{student_count:201,total_results:402,subject_count:1,class_count:4,pass_rate:85.2,average_normalized_score:79.5,students_at_risk:1,students_at_risk_multi_subject:0},
   grade_counts:{"أ":100,"ب":120,"ج":150,"د":32},
   subjects:[{class_name:"1/9",subject_name:"اللغة العربية",student_count:25,result_count:25,average_normalized_score:80,pass_rate:88}],
   classes:[{class_name:"1/9",student_count:25,result_count:25,average_normalized_score:80,pass_rate:88}],
   students_at_risk:[{student_id:105,student_name:"طالب متعثر",class_names:["1/9"],failed_subject_count:1,failed_subjects:["اللغة العربية"]}],
   relative_strengths:[],relative_followups:[],top_students:[]
  }};
  else if(body.action==="student_search")result={students:[{id:105,student_name:"الاسم الحالي للطالب",class_name:"1/12"}]};
  else if(body.action==="student_timeline")result={timeline:{
   student_id:105,current_student:{student_id:105,current_name:"الاسم الحالي للطالب",current_class_name:"1/12"},
   total_count:4,next_offset:null,records:[
    {academic_year_label:"2026/2027",academic_period_id:"p9",term_code:"first",class_name:"1/9",subject_name:"اللغة العربية",source_name_snapshot:"اسم الطالب في التاسع",score:70,max_score:100,normalized_score:70,grade_label:"ج",result_status:"included",import_status:"approved"},
    {academic_year_label:"2027/2028",academic_period_id:"p10",term_code:"first",class_name:"1/10",subject_name:"اللغة العربية",source_name_snapshot:"اسم الطالب في العاشر",score:78,max_score:100,normalized_score:78,grade_label:"ب",result_status:"included",import_status:"approved"},
    {academic_year_label:"2028/2029",academic_period_id:"p11",term_code:"first",class_name:"1/11",subject_name:"اللغة العربية",source_name_snapshot:"اسم الطالب في الحادي عشر",score:85,max_score:100,normalized_score:85,grade_label:"ب",result_status:"included",import_status:"approved"},
    {academic_year_label:"2029/2030",academic_period_id:"p12",term_code:"first",class_name:"1/12",subject_name:"اللغة العربية",source_name_snapshot:"اسم الطالب في الثاني عشر",score:92,max_score:100,normalized_score:92,grade_label:"أ",result_status:"included",import_status:"approved"}
   ]
  }};
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#historyClass option")).toHaveCount(5);
 const historyClassOptions=await page.locator("#historyClass option").evaluateAll(options=>options.map(option=>option.value));
 expect(historyClassOptions).toEqual(["","1/9","1/10","1/11","1/12"]);
 await page.locator("#loadPeriodAnalytics").click();
 await expect(page.locator("#periodAnalyticsMetrics .ap-review-metric")).toHaveCount(6);
 await expect(page.locator("#periodRiskList")).toContainText("طالب متعثر");
 await page.locator("#historyClass").selectOption("1/12");
 await page.locator("#historyQuery").fill("الاسم الحالي");
 await page.locator("#searchStudent").click();
 await expect(page.locator(".ap-history-candidate")).toHaveCount(1);
 await page.locator(".ap-history-candidate").click();
 await expect(page.locator(".ap-history-record")).toHaveCount(4);
 await expect(page.locator("#historyStudentCurrentClass")).toContainText("1/12");
 await expect(page.locator("#historyRecords")).toContainText("اسم الطالب في التاسع");
 await expect(page.locator("#historyRecords")).toContainText("اسم الطالب في الثاني عشر");
 await expect(page.locator("#useStudentForReport")).toBeVisible();
 await page.locator("#useStudentForReport").click();
 await expect(page.locator("#reportType")).toHaveValue("student_profile");
 await expect(page.locator("#reportStudentId")).toHaveValue("105");
 for(const id of ["#importWorkspace","#academicFilesPanel","#importsPanel","#gradeScalePanel","#academicSubjectsPanel","#academicAccessPanel"])
  await expect(page.locator(id)).toBeHidden();
 expect(actions).not.toContain("list_imports");
 expect(actions).not.toContain("import_detail");
 expect(actions).not.toContain("grade_students");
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
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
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
 expect(html).toContain('id="perm_p_academicPerformance"');
 expect(html).toContain('id="tab-academic-control"');
 expect(html).toContain('id="academicControlFrame"');
 expect(html).toContain("function canAccessAcademicPerformance");
 expect(html).toContain("openAcademicPerformanceModule()");
 expect(html).toContain("const canManageAcademicControl = isGeneralAdminUser(activeUser);");
 expect(html).toContain("tab === 'academic-control' && !canManageAcademicControl");
 expect(html).toContain("academicTabButton.classList.toggle('hidden', !canManageAcademicControl)");
 expect(html).toContain("academic-performance/academic-performance.html?mode=admin&embed=1");
 expect(html).toContain("academicPerformanceScope");
 expect(html).toContain("function editCustomAcademicPermissions");
});

test("academic management stays in the General Admin command center while beneficiary grants stay in main Permissions",async({page})=>{
 const token="d".repeat(64),actions=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();actions.push(body.action);let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,can_view_schoolwide:true,can_view_grade_toppers:true},
   scope:{classes:["1/9","2/9"],subjects:["اللغة العربية"],class_subjects:["1/9\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"awaiting_results"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="list_imports")result={imports:[]};
  else if(body.action==="subject_create")result={subject:{id:"new-subject",name:body.name,aliases:body.aliases,is_active:true}};
  else if(body.action==="subject_sync")result={sync:{source_subject_count:2,synced_row_count:2,subjects:[{id:"life",name:"المهارات الحياتية",aliases:[],is_active:true},{id:"new-subject",name:"مهارات البحث",aliases:["بحث"],is_active:true}]}};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
 await expect(page.locator("#academicAccessNav")).toBeHidden();
 await expect(page.locator("#academicAccessPanel")).toBeHidden();
 await expect(page.locator("#apNavSubjects")).toBeVisible();
 await expect(page.locator("#academicSubjectsPanel")).toBeVisible();
 await page.locator("#academicSubjectName").fill("مهارات البحث");
 await page.locator("#academicSubjectAliases").fill("بحث");
 await page.getByRole("button",{name:"حفظ المادة"}).click();
 await expect.poll(()=>actions).toContain("subject_create");
 await page.getByRole("button",{name:"مزامنة المواد من الجدول المدرسي"}).click();
 await expect.poll(()=>actions).toContain("subject_sync");
 expect(actions).not.toContain("teacher_access_list");
 expect(actions).not.toContain("teacher_access_update");
});

test("custom scoped readers cannot manage access or see upload controls inside the academic module",async({page})=>{
 const token="e".repeat(64),actions=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();actions.push(body.action);
  const result=body.action==="bootstrap"?{
   principal:{type:"custom",name:"مشرف صفوف محددة",is_general_admin:false},
   capabilities:{can_view:true,can_import:false,can_approve:false,can_manage_access:false,can_view_schoolwide:false},
   scope:{classes:["1/9","2/9"],subjects:["اللغة العربية"],class_subjects:["1/9\u001fاللغة العربية","2/9\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"approved"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[{name:"1/9"},{name:"2/9"}]}
  }:{};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#academicAccessNav")).toBeHidden();
 await expect(page.locator("#academicAccessPanel")).toBeHidden();
 await expect(page.locator("#academicFilesPanel")).toBeHidden();
 await expect(page.locator("#importWorkspace")).toBeHidden();
 await expect(page.locator("#apNavTimeline")).toBeVisible();
 await expect(page.locator("#historyClass option")).toHaveCount(3);
 expect(actions).toEqual(["bootstrap"]);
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
 await expect(page.locator("#improvementPlansPanel")).toBeVisible();
 await expect(page.locator("#planDraftForm")).toBeHidden();
 await expect(page.locator("#academicReportsPanel")).toBeVisible();
 await expect(page.locator('#reportType option[value="improvement_plans"]')).toBeDisabled();
 await expect(page.locator('#reportType option[value="supervisory_visit_pack"]')).toBeDisabled();
 await expect(page.locator("#includePreviousVersions")).toBeDisabled();
 await page.locator("#loadImprovementPlans").click();
 await expect.poll(()=>planListCalls).toBe(1);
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

test("mobile workspace preserves the school identity and fits narrow phone widths without overlap",async({page})=>{
 await page.setViewportSize({width:375,height:812});
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator(".ap-side-brand-copy strong")).toHaveText("مدرسة أبو دجانة الأنصاري للبنين");
 await expect(page.locator(".ap-footer")).toContainText("مدرسة أبو دجانة الأنصاري للبنين (9–12)");
 await expect(page.getByRole("heading",{name:/التحصيل الدراسي/})).toBeVisible();

 for(const viewport of [
  {width:320,height:720},
  {width:360,height:780},
  {width:375,height:812},
  {width:390,height:844},
  {width:430,height:932}
 ]){
  await page.setViewportSize(viewport);
  const layout=await page.evaluate(()=>({
   width:document.documentElement.clientWidth,
   scroll:document.documentElement.scrollWidth,
   shell:document.querySelector(".ap-shell").getBoundingClientRect().toJSON(),
   topbar:document.querySelector(".ap-topbar").getBoundingClientRect().toJSON(),
   context:document.querySelector(".ap-topbar-context").getBoundingClientRect().toJSON(),
   status:document.querySelector(".ap-topbar-meta").getBoundingClientRect().toJSON(),
   menu:document.querySelector("#apSidebarToggle").getBoundingClientRect().toJSON(),
   menuVisible:getComputedStyle(document.querySelector("#apSidebarToggle")).display!=="none"
  }));
  expect(layout.scroll).toBeLessThanOrEqual(layout.width);
  expect(layout.shell.left).toBeGreaterThanOrEqual(-1);
  expect(layout.shell.right).toBeLessThanOrEqual(layout.width+1);
  expect(layout.topbar.left).toBeGreaterThanOrEqual(-1);
  expect(layout.topbar.right).toBeLessThanOrEqual(layout.width+1);
  expect(layout.menuVisible).toBe(true);
  expect(layout.menu.width).toBeGreaterThanOrEqual(40);
  expect(layout.menu.height).toBeGreaterThanOrEqual(40);
  expect(layout.status.right).toBeLessThanOrEqual(layout.context.left+1);
  expect(layout.context.right).toBeLessThanOrEqual(layout.width+1);
  expect(layout.status.left).toBeGreaterThanOrEqual(-1);
 }
});

test("premium academic workspace adapts its navigation and mobile side drawer across desktop, tablet and phone",async({page})=>{
 await page.setViewportSize({width:1440,height:960});
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator(".ap-sidebar")).toBeVisible();
  await expect(page.locator("#apNavOverview")).toBeVisible();
  await expect(page.locator("#apSidebarToggle")).toBeVisible();
  await expect(page.locator("#apWorkspaceNav")).toBeHidden();
  await expect(page.locator(".ap-royal-workspace-heading")).toHaveCount(4);
  const pageOrder=await page.evaluate(()=>{
   const ids=["periodOverview","academicContextPanel","periodAnalyticsPanel","periodComparisonPanel","importWorkspace","academicFilesPanel","academicToppersPanel","academicReportsPanel","studentHistoryPanel","improvementPlansPanel","gradeScalePanel"];
   const nodes=ids.map(id=>document.getElementById(id));
   return nodes.every(Boolean)&&nodes.every((node,index)=>index===0||Boolean(nodes[index-1].compareDocumentPosition(node)&Node.DOCUMENT_POSITION_FOLLOWING));
  });
  expect(pageOrder).toBe(true);
  const desktop=await page.evaluate(()=>({
   sidebarPosition:getComputedStyle(document.querySelector(".ap-sidebar")).position,
   sidebarHeight:document.querySelector(".ap-sidebar").getBoundingClientRect().height,
   mainWidth:document.querySelector(".ap-main").getBoundingClientRect().width,
   docWidth:document.documentElement.clientWidth,
   scrollWidth:document.documentElement.scrollWidth
  }));
  expect(desktop.sidebarPosition).toBe("fixed");
  expect(desktop.sidebarHeight).toBeGreaterThan(700);
  expect(desktop.mainWidth).toBeGreaterThan(800);
  expect(desktop.scrollWidth).toBeLessThanOrEqual(desktop.docWidth);
  await page.locator("#apSidebarToggle").click();
  await expect(page.locator("#apSidebar")).toHaveClass(/is-open/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#apSidebar")).not.toHaveClass(/is-open/);
  await page.setViewportSize({width:820,height:1180});
 await expect(page.locator("#apSidebarToggle")).toBeVisible();
 const tabletClosed=await page.evaluate(()=>({
  position:getComputedStyle(document.querySelector(".ap-sidebar")).position,
  sidebarClass:document.querySelector(".ap-sidebar").className,
  rect:document.querySelector(".ap-sidebar").getBoundingClientRect().toJSON(),
  width:document.documentElement.clientWidth,
  scroll:document.documentElement.scrollWidth
 }));
 expect(tabletClosed.position).toBe("fixed");
 expect(tabletClosed.sidebarClass).not.toContain("is-open");
 expect(tabletClosed.rect.right).toBeGreaterThanOrEqual(tabletClosed.width-1);
 expect(tabletClosed.scroll).toBeLessThanOrEqual(tabletClosed.width);
 await page.locator("#apSidebarToggle").click();
 await expect(page.locator("#apSidebar")).toHaveClass(/is-open/);
 await expect(page.locator("#apSidebarBackdrop")).toBeVisible();
 await expect(page.locator("#apSidebarToggle")).toHaveAttribute("aria-expanded","true");
 await page.keyboard.press("Escape");
 await expect(page.locator("#apSidebar")).not.toHaveClass(/is-open/);
 await expect(page.locator("#apSidebarBackdrop")).toBeHidden();
 await expect(page.locator("#apSidebarToggle")).toHaveAttribute("aria-expanded","false");
 await page.locator("#apSidebarToggle").click();
 await expect(page.locator("#apSidebar")).toHaveClass(/is-open/);
 await page.locator("#apSidebarBackdrop").click({position:{x:8,y:8}});
 await expect(page.locator("#apSidebar")).not.toHaveClass(/is-open/);
 await page.locator("#apSidebarToggle").click();
 await expect(page.locator("#apSidebar")).toHaveClass(/is-open/);
 await page.locator("#apNavOverview").click();
 await expect(page.locator("#apSidebar")).not.toHaveClass(/is-open/);

 await page.setViewportSize({width:390,height:844});
 await expect(page.locator("#apSidebarToggle")).toBeVisible();
 const phone=await page.evaluate(()=>({
  position:getComputedStyle(document.querySelector(".ap-sidebar")).position,
  width:document.documentElement.clientWidth,
  scroll:document.documentElement.scrollWidth,
  sidebarRight:document.querySelector(".ap-sidebar").getBoundingClientRect().right,
  navOverflowY:getComputedStyle(document.querySelector(".ap-side-nav")).overflowY,
  shellWidth:document.querySelector(".ap-shell").getBoundingClientRect().width
 }));
 expect(phone.position).toBe("fixed");
 expect(phone.sidebarRight).toBeGreaterThanOrEqual(phone.width-1);
 expect(phone.navOverflowY).toBe("auto");
 expect(phone.scroll).toBeLessThanOrEqual(phone.width);
 expect(phone.shellWidth).toBeLessThanOrEqual(phone.width);
 await page.locator("#apSidebarToggle").click();
 await expect(page.locator("#apSidebar")).toHaveClass(/is-open/);
 await expect(page.locator("#apSidebarBackdrop")).toBeVisible();
 await expect(page.locator("#excelFiles")).toBeAttached();
 await page.keyboard.press("Escape");
 await expect(page.locator("#apSidebar")).not.toHaveClass(/is-open/);
 await expect(page.locator("#excelFiles")).toBeAttached();
 await expect(page.locator("#processFiles")).toBeVisible();
 await expect(page.locator("#studentHistoryPanel")).toBeVisible();

 await page.setViewportSize({width:844,height:390});
 const landscape=await page.evaluate(()=>({
  position:getComputedStyle(document.querySelector(".ap-sidebar")).position,
  rect:document.querySelector(".ap-sidebar").getBoundingClientRect().toJSON(),
  navOverflowY:getComputedStyle(document.querySelector(".ap-side-nav")).overflowY,
  width:document.documentElement.clientWidth,
  scroll:document.documentElement.scrollWidth
 }));
 expect(landscape.position).toBe("fixed");
 expect(landscape.rect.top).toBeLessThanOrEqual(1);
 expect(landscape.rect.height).toBeGreaterThanOrEqual(389);
 expect(landscape.navOverflowY).toBe("auto");
 expect(landscape.scroll).toBeLessThanOrEqual(landscape.width);
 await page.locator("#apSidebarToggle").click();
 await expect(page.locator("#apSidebar")).toHaveClass(/is-open/);
 await expect(page.locator("#apSidebarBackdrop")).toBeVisible();
 await page.keyboard.press("Escape");
 await expect(page.locator("#apSidebar")).not.toHaveClass(/is-open/);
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
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
 await expect(page.locator("#improvementPlansPanel")).toBeVisible();
 await page.locator("#planTitle").fill("رفع التحصيل في اللغة العربية");
 await page.locator("#planFocus").fill("انخفاض نسبة النجاح");
 await page.locator("#planActionsText").fill("حصص علاجية | تنفيذ حصة دعم أسبوعية");
 await page.locator("#planResponsible").fill("معلم المادة");
 await page.getByRole("button",{name:"حفظ الخطة كمسودة"}).click();
 await expect(page.locator("#improvementPlansList")).toContainText("مسودة");
 await expect(page.locator(".ap-plan-card")).toHaveAttribute("data-status","draft");
 await expect(page.locator(".ap-plan-status")).toHaveClass(/is-draft/);
 await page.getByRole("button",{name:"اعتماد الخطة"}).click();
 await expect(page.locator("#improvementPlansList")).toContainText("معتمدة");
 await expect(page.locator(".ap-plan-card")).toHaveAttribute("data-status","approved");
 await expect(page.locator(".ap-plan-status")).toHaveClass(/is-approved/);
 await page.getByRole("button",{name:"بدء التنفيذ"}).click();
 await expect(page.locator("#improvementPlansList")).toContainText("قيد التنفيذ");
 await expect(page.locator(".ap-plan-card")).toHaveAttribute("data-status","in_progress");
 await expect(page.locator(".ap-plan-status")).toHaveClass(/is-in_progress/);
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
 const evidenceCard=page.locator(`#improvementPlansList .ap-plan-action[data-action-id="${actionId}"]`);
 await expect(evidenceCard).toHaveCount(1);
 const evidenceType=evidenceCard.locator(".ap-plan-evidence input");
 const evidenceNote=evidenceCard.locator(".ap-plan-evidence textarea");
 const evidenceButton=evidenceCard.locator(".ap-plan-evidence button");
 await expect(evidenceCard).toBeVisible();
 await expect(evidenceType).toBeEnabled();
 await expect(evidenceNote).toBeEnabled();
 await expect(evidenceButton).toBeEnabled();
 await evidenceType.fill("سجل متابعة");
 await evidenceNote.fill("تم توثيق نتائج المتابعة");
 await expect(evidenceNote).toHaveCount(1);
 await expect(evidenceType).toHaveValue("سجل متابعة");
 await expect(evidenceNote).toHaveValue("تم توثيق نتائج المتابعة");
 await evidenceButton.click();
 expect(planEvidenceDialog,"unexpected plan dialog: "+planDialogs.join(" | ")).toBeNull();
 await expect.poll(()=>evidenceRequests).toBe(1);
 await expect(page.locator("#improvementPlansStatus")).toContainText("تم حفظ الشاهد");
 expect(planEvidenceDialog).toBeNull();
 await expect(page.locator(".ap-plan-evidence-list")).toContainText("تم توثيق نتائج المتابعة");
 await page.getByRole("button",{name:"إكمال الخطة"}).click();
 await expect(page.locator("#improvementPlansList")).toContainText("مكتملة");
 await expect(page.locator(".ap-plan-card")).toHaveAttribute("data-status","completed");
 await expect(page.locator(".ap-plan-status")).toHaveClass(/is-completed/);
});


test("ordinary teachers get read-only assigned timetable scope with no administrative surfaces",async({page})=>{
 const token="1".repeat(64),actions=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();actions.push(body.action);let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"teacher",name:"معلم الاختبار",is_general_admin:false},
   capabilities:{can_view:true,can_import:false,can_approve:false,can_manage_access:false,can_view_schoolwide:false},
   scope:{classes:["9/1"],subjects:["اللغة العربية"],class_subjects:["9/1\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"active"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],
    school_classes:[{name:"9/1"}]}
  };
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#periodAnalyticsPanel")).toBeVisible();
 await expect(page.locator("#studentHistoryPanel")).toBeVisible();
 await expect(page.locator("#academicReportsPanel")).toBeVisible();
 await expect(page.locator("#improvementPlansPanel")).toBeVisible();
 await expect(page.locator("#planDraftForm")).toBeHidden();
 for(const id of ["#importWorkspace","#academicFilesPanel","#processingPanel","#resultsPanel","#importsPanel","#gradeScalePanel","#academicSubjectsPanel","#academicAccessPanel"])
  await expect(page.locator(id)).toBeHidden();
 await expect(page.locator("#apNavTimeline")).toBeVisible();
 await expect(page.locator("#apNavImport")).toBeHidden();
 await expect(page.locator("#apNavFiles")).toBeHidden();
 await expect(page.locator("#apNavImports")).toBeHidden();
 await expect(page.locator("#apNavCriteria")).toBeHidden();
 await expect(page.locator("#apNavSubjects")).toBeHidden();
 await expect(page.locator("#saveAcademicReport")).toBeHidden();
 await expect(page.locator('#reportType option[value="student_profile"]')).toBeDisabled();
 await expect(page.locator('#reportType option[value="by_grade"]')).toBeDisabled();
 await expect(page.locator('#reportScopeType option[value="school"]')).toBeHidden();
 await expect(page.locator('#reportScopeType option[value="grade"]')).toBeHidden();
 expect(actions).toEqual(["bootstrap"]);
});

test("delegated school-wide custom readers see all school reports but no administrative controls",async({page})=>{
 const token="2".repeat(64),actions=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();actions.push(body.action);let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"custom",name:"نائب المدير",is_general_admin:false},
   capabilities:{can_view:true,can_import:false,can_approve:false,can_manage_access:false,can_view_schoolwide:true,can_view_grade_toppers:true},
   scope:{classes:["9/1","9/2","10/1"],subjects:["اللغة العربية","الرياضيات"],class_subjects:["9/1\u001fاللغة العربية","9/2\u001fالرياضيات","10/1\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"active"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true},{id:"math",name:"الرياضيات",aliases:[],is_active:true}],
    school_classes:[{name:"9/1"},{name:"9/2"},{name:"10/1"}]}
  };
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#periodAnalyticsPanel")).toBeVisible();
 await expect(page.locator("#studentHistoryPanel")).toBeVisible();
 await expect(page.locator("#academicReportsPanel")).toBeVisible();
 await expect(page.locator("#periodComparisonPanel")).toBeVisible();
 await expect(page.locator("#improvementPlansPanel")).toBeVisible();
 await expect(page.locator("#planDraftForm")).toBeHidden();
 for(const id of ["#importWorkspace","#academicFilesPanel","#processingPanel","#resultsPanel","#importsPanel","#gradeScalePanel","#academicSubjectsPanel","#academicAccessPanel"])
  await expect(page.locator(id)).toBeHidden();
 await expect(page.locator("#saveAcademicReport")).toBeHidden();
 await expect(page.locator('#reportType option[value="student_profile"]')).toBeEnabled();
 await expect(page.locator('#reportType option[value="by_grade"]')).toBeEnabled();
 await expect(page.locator('#reportScopeType option[value="school"]')).toHaveJSProperty("hidden",false);
 await expect(page.locator('#reportScopeType option[value="grade"]')).toHaveJSProperty("hidden",false);
 await expect(page.locator("#reportScopeType")).toHaveValue("school");
 expect(actions).toEqual(["bootstrap"]);
});

test("General Admin command center unlocks full academic management only in embedded admin mode",async({page})=>{
 const token="3".repeat(64),actions=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();actions.push(body.action);let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,can_view_schoolwide:true,can_view_grade_toppers:true},
   scope:{classes:["9/1"],subjects:["اللغة العربية"],class_subjects:["9/1\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"active"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],
    school_classes:[{name:"9/1"}],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="list_imports")result={imports:[]};
  else if(body.action==="grade_scale")result=body.mode==="read"?{grade_scale:null}:{ok:true,grade_scale:{version:1}};
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
 await expect(page.locator("#importWorkspace")).toBeVisible();
 await expect(page.locator("#academicFilesPanel")).toBeVisible();
 await expect(page.locator("#componentArchivePanel")).toBeHidden();
 await expect(page.locator("#finalMasteryPanel")).toBeHidden();
 await expect(page.locator("#gradeScalePanel")).toBeVisible();
 await expect(page.locator("#academicSubjectsPanel")).toBeVisible();
 await expect(page.locator("#planDraftForm")).toBeVisible();
 await expect(page.locator("#academicAccessPanel")).toBeHidden();
 await expect(page.locator("#academicAccessNav")).toBeHidden();
 await expect(page.locator("#apNavSubjects")).toBeVisible();
 await expect(page.locator("#apNavToppers")).toBeVisible();
 await expect(page.locator("#academicToppersPanel")).toBeVisible();
 await expect(page.locator("#saveAcademicReport")).toBeHidden();
 await page.locator("#reportType").selectOption("overall");
 await page.getByRole("button",{name:"إنشاء التقرير"}).click();
 await expect(page.locator("#saveAcademicReport")).toBeVisible();
 expect(actions).toContain("bootstrap");
 expect(actions).toContain("list_imports");
});


test("grade-wide toppers rank by raw final subject totals and open a full student certificate",async({page})=>{
 const token="7".repeat(64),actions=[];
 // Keep print CSS active for assertions; Chromium may fire afterprint immediately.
 await page.addInitScript(value=>{sessionStorage.setItem("abuDujana_appSession",value);window.print=()=>{};},token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();actions.push(body.action);let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"custom",name:"نائب المدير",is_general_admin:false},
   capabilities:{can_view:true,can_view_schoolwide:true,can_view_grade_toppers:true,can_print_grade_toppers:true,can_import:false,can_approve:false,can_manage_access:false},
   scope:{classes:["1/9","2/9","1/10"],subjects:["اللغة العربية","الرياضيات"],class_subjects:[
    "1/9\u001fاللغة العربية","1/9\u001fالرياضيات","2/9\u001fاللغة العربية","1/10\u001fالرياضيات"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"approved"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true},{id:"math",name:"الرياضيات",aliases:[],is_active:true}],
    school_classes:[{name:"1/9"},{name:"2/9"},{name:"1/10"}]}
  };
  else if(body.action==="grade_toppers"&&body.student_id){
   result={toppers:{grade:9,status:"ready",student_detail:{
    rank:1,student_id:9801,student_name:"طالب المجموع الأعلى",class_name:"1/9",is_complete:true,
    total_score:100,max_total_score:300,percentage:33.33,
    expected_subject_count:2,recorded_subject_count:2,scored_subject_count:2,
    subjects:[
     {subject_name:"اللغة العربية",score:100,max_score:200,grade_label:"أ"},
     {subject_name:"الرياضيات",score:0,max_score:100,grade_label:"هـ"}
    ]
   }}};
  }else if(body.action==="grade_toppers")result={toppers:{
   grade:9,status:"ready",expected_subject_count:2,approved_subject_count:2,missing_subject_count:0,
   ranked_student_count:2,excluded_student_count:1,offset:0,limit:100,
   rankings:[
    {rank:1,student_id:9801,student_name:"طالب المجموع الأعلى",class_name:"1/9",total_score:100,max_total_score:300,percentage:33.33,subject_count:2},
    {rank:2,student_id:9802,student_name:"طالب النسبة الأعلى",class_name:"2/9",total_score:70,max_total_score:70,percentage:100,subject_count:2}
   ]
  }};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#apNavToppers")).toBeVisible();
 await expect(page.locator("#apNavToppers")).toContainText("المجيدون والمتفوقون");
 await page.locator("#topperGrade").selectOption("9");
 await page.locator("#loadGradeToppers").click();
 const rows=page.locator("#gradeToppersTable tbody tr");
 await expect(rows).toHaveCount(2);
 await expect(rows.nth(0)).toContainText("طالب المجموع الأعلى");
 await expect(rows.nth(0)).toContainText(/(100|١٠٠)/);
 await expect(rows.nth(0)).toContainText("33.33%");
 await expect(rows.nth(0).locator("td").nth(3).locator("bdi")).toHaveAttribute("dir","ltr");
 await expect(rows.nth(1)).toContainText("طالب النسبة الأعلى");
 await expect(rows.nth(1)).toContainText(/(70|٧٠)/);
 await expect(rows.nth(1)).toContainText("100.00%");
 await expect(rows.nth(0)).toContainText("33.33%");
 await expect(page.locator("#gradeToppersMetrics")).toContainText(/(1|١)/);
 await rows.nth(0).locator(".ap-topper-student-button").click();
 await expect(page.locator("#topperCertificate")).toBeVisible();
 await expect(page.locator("#certificateRank")).toContainText(/(1|١)/);
 await expect(page.locator("#certificateStudentName")).toHaveText("طالب المجموع الأعلى");
 await expect(page.locator("#certificateClassName")).toContainText("التاسع");
 await expect(page.locator("#certificateClassName bdi")).toHaveAttribute("dir","ltr");
 await expect(page.locator("#certificateClassName bdi")).toHaveText("9\\1");
 await expect(page.locator("#cGrade")).toContainText("المقيد بالصف التاسع — الشعبة 9\\1");
 await expect(page.locator("#cGrade bdi")).toHaveAttribute("dir","ltr");
 await expect(page.locator("#cGrade bdi")).toHaveText("9\\1");
 await expect(page.locator("#certPrintArea")).toHaveAttribute("data-certificate-design","science-heritage-v1");
 await expect(page.locator(".cp-khanjar-seal")).toBeVisible();
 await expect(page.locator("#certPrintArea .cp-book-mark")).toHaveCount(1);
 await expect(page.locator("#cName")).toHaveCSS("border-top-width","2px");
 await expect(page.locator("#certificateSubjects tr")).toHaveCount(2);
 await expect(page.locator("#certificateSubjects")).toContainText("اللغة العربية");
 await expect(page.locator("#certificateSubjects")).toContainText("الرياضيات");
 await expect(page.locator("#certificateSubjects")).toContainText(/(100|١٠٠)/);
 await expect(page.locator("#certificateSubjects")).toContainText(/(0|٠)/);
 await expect(page.locator("#certificateTotalScore")).toContainText(/(100|١٠٠)/);
 await expect(page.locator("#certificateMaxScore")).toContainText(/(300|٣٠٠)/);
 await expect(page.locator("#certificatePercentage")).toContainText("33.33%");
 expect(actions.filter(action=>action==="grade_toppers")).toHaveLength(2);
 expect(actions).not.toContain("list_imports");
 await page.locator("#printTopperCertificate").click();
 await expect(page.locator("body")).toHaveClass(/ap-print-toppers/);
 await page.evaluate(()=>window.dispatchEvent(new Event("afterprint")));
 await expect(page.locator("body")).not.toHaveClass(/ap-print-toppers/);
 await page.locator("#closeTopperCertificate").click();
 await expect(page.locator("#topperCertificate")).toBeHidden();
});

test("Grade 12 toppers remain hidden until all late Excel files are approved",async({page})=>{
 const token="8".repeat(64);let state="awaiting_results",topperCalls=0;
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"custom",name:"المدير",is_general_admin:false},
   capabilities:{can_view:true,can_view_schoolwide:true,can_view_grade_toppers:true,can_print_grade_toppers:true,can_import:false,can_approve:false,can_manage_access:false},
   scope:{classes:["1/9","1/12"],subjects:["اللغة العربية","الرياضيات"],class_subjects:["1/9\u001fاللغة العربية","1/12\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"awaiting_results"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true},{id:"math",name:"الرياضيات",aliases:[],is_active:true}],
    school_classes:[{name:"1/9"},{name:"1/12"}]}
  };
  else if(body.action==="grade_toppers"){
   topperCalls++;
   result={toppers:state==="awaiting_results"?{
    grade:12,status:"awaiting_results",expected_subject_count:8,approved_subject_count:0,missing_subject_count:8,missing_pairs:[],ranked_student_count:0,rankings:[]
   }:{
    grade:12,status:"partial",expected_subject_count:8,approved_subject_count:7,missing_subject_count:1,
    missing_pairs:[{class_name:"1/12",subject_name:"الرياضيات"}],ranked_student_count:0,rankings:[]
   }};
  }else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await page.locator("#topperGrade").selectOption("12");
 await page.locator("#loadGradeToppers").click();
 await expect(page.locator("#gradeToppersStatus")).toContainText("كشوف الصف الثاني عشر لم ترد");
 await expect(page.locator("#gradeToppersResults")).toBeHidden();
 await expect(page.locator("#gradeToppersTable")).toBeEmpty();
 state="partial";
 await page.locator("#loadGradeToppers").click();
 await expect(page.locator("#gradeToppersStatus")).toContainText("لم يكتمل اعتماد جميع مواد الصف الثاني عشر");
 await expect(page.locator("#gradeToppersProgress")).toBeVisible();
 await expect(page.locator("#gradeToppersProgress")).toContainText("الرياضيات");
 await expect(page.locator("#gradeToppersResults")).toBeHidden();
 await expect(page.locator("#topperCertificate")).toBeHidden();
 expect(topperCalls).toBe(2);
});


test("excelling and toppers surfaces stay hidden until the deployed backend advertises the feature",async({page})=>{
 const token="9".repeat(64),actions=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();actions.push(body.action);
  const result=body.action==="bootstrap"?{
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_view_schoolwide:true,can_import:true,can_approve:true,can_manage_access:true},
   scope:{classes:["9/1"],subjects:["اللغة العربية"],class_subjects:["9/1\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"active"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],
    school_classes:[{name:"9/1"}],active_timetable:{id:"timetable"}}
  }:{};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#academicReportsPanel")).toBeVisible();
 await expect(page.locator("#academicToppersPanel")).toBeHidden();
 await expect(page.locator("#apNavToppers")).toBeHidden();
 await expect(page.locator('#reportType option[value="top_students"]')).toBeDisabled();
 expect(actions).toEqual(["bootstrap"]);
});

test("grade scale manager supports grade-wide, subject-wide and class-specific criteria with timetable coverage",async({page})=>{
 const token="d".repeat(64),actions=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){
   await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;
  }
  const body=route.request().postDataJSON();actions.push(body);let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,can_view_schoolwide:true},
   scope:{classes:["1/9","2/9","1/10"],subjects:["اللغة العربية","الرياضيات"],class_subjects:[]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"active"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true},{id:"math",name:"الرياضيات",aliases:[],is_active:true}],
    school_classes:[{name:"1/9"},{name:"2/9"},{name:"1/10"}],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="grade_scale")result={grade_scale:null};
  else if(body.action==="grade_scale_coverage")result={coverage:{
   grade:9,stage_label:"الصف التاسع",status:"partial",class_count:2,classes_without_timetable:0,
   expected_pair_count:3,covered_pair_count:2,missing_pair_count:1,unmapped_pair_count:0,
   subjects:[{subject_id:"ar",subject_name:"اللغة العربية",required_class_count:2,covered_class_count:2,missing_class_count:0,unmapped_class_count:0},
    {subject_id:"math",subject_name:"الرياضيات",required_class_count:1,covered_class_count:0,missing_class_count:1,unmapped_class_count:0}],
   missing_pairs:[{class_name:"2/9",subject_name:"الرياضيات"}],unmapped_pairs:[],
   configured_scales:[{id:"scale1",stage_label:"الصف التاسع",class_name:null,subject_id:null,pass_mark:50,version:2}],
   subject_catalogue:[{id:"ar",name:"اللغة العربية"},{id:"math",name:"الرياضيات"}]
  }};
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
 await expect(page.locator("#gradeScalePanel")).toBeVisible();
 expect(actions.filter(item=>item.action==="grade_scale_coverage")).toHaveLength(0);
 await page.locator("#refreshGradeScaleCoverage").click();
 await expect(page.locator("#gradeScaleCoverageSummary .ap-scale-coverage-metric")).toHaveCount(4);
 await expect(page.locator("#gradeScaleCoverageSummary")).toContainText("٣");
 await expect(page.locator("#gradeScaleCoverageList")).toContainText("الرياضيات");
 await expect(page.locator("#gradeScaleConfiguredList")).toContainText("جميع المواد والشعب في الصف");
 await expect(page.locator("#gradeScaleScope")).toHaveValue("class_subject");
 await expect(page.locator("#gradeScaleClassWrap")).toBeVisible();
 await page.locator("#gradeScaleScope").selectOption("grade_subject");
 await expect(page.locator("#gradeScaleClassWrap")).toBeHidden();
 await expect(page.locator("#gradeScaleSubjectWrap")).toBeVisible();
 await page.locator("#gradeScaleScope").selectOption("grade_wide");
 await expect(page.locator("#gradeScaleSubjectWrap")).toBeHidden();
 await expect(page.locator("#gradeScaleScopeHint")).toContainText("جميع مواد وشعب الصف");
 await page.getByRole("button",{name:"فتح المعيار"}).click();
 await expect(page.locator("#gradeScaleScope")).toHaveValue("grade_wide");
 await expect(page.locator("#gradeScaleGrade")).toHaveValue("9");
 for(const [id,value] of [["#scalePassMark","50"],["#scaleGradeA","90"],["#scaleGradeB","80"],["#scaleGradeC","70"],["#scaleGradeD","60"]]){
  await page.locator(id).fill(value);
 }
 await page.locator("#saveGradeScale").click();
 await expect(page.locator("#gradeScaleStatus")).toContainText("تم حفظ معيار الصف كاملاً");
 await page.locator("#gradeScaleScope").selectOption("grade_subject");
 await expect(page.locator("#gradeScaleStatus")).toContainText("لا يوجد معيار محفوظ");
  for(const [id,value] of [["#scalePassMark","50"],["#scaleGradeA","90"],["#scaleGradeB","80"],["#scaleGradeC","70"],["#scaleGradeD","60"]]){
  await page.locator(id).fill(value);
 }
 await page.locator("#saveGradeScale").click();
 await expect(page.locator("#gradeScaleStatus")).toContainText("تم حفظ معيار المادة في جميع شعب الصف");
 await page.locator("#gradeScaleScope").selectOption("class_subject");
 await expect(page.locator("#gradeScaleStatus")).toContainText("لا يوجد معيار محفوظ");
  for(const [id,value] of [["#scalePassMark","50"],["#scaleGradeA","90"],["#scaleGradeB","80"],["#scaleGradeC","70"],["#scaleGradeD","60"]]){
  await page.locator(id).fill(value);
 }
 await page.locator("#saveGradeScale").click();
 await expect(page.locator("#gradeScaleStatus")).toContainText("تم حفظ معيار المادة في الشعبة المحددة");
 const scaleSaves=actions.filter(item=>item.action==="grade_scale"&&item.mode!== "read");
 expect(scaleSaves).toHaveLength(3);
 expect(scaleSaves[0]).toMatchObject({class_name:null,subject_id:null,stage_label:"الصف التاسع"});
 expect(scaleSaves[1]).toMatchObject({class_name:null,subject_id:"ar",stage_label:"الصف التاسع"});
 expect(scaleSaves[2]).toMatchObject({class_name:"1/9",subject_id:"ar",stage_label:"الصف التاسع"});
 const coverageCalls=actions.filter(item=>item.action==="grade_scale_coverage");
 expect(coverageCalls.some(item=>item.grade===9)).toBeTruthy();
 expect(actions.some(item=>item.action==="grade_scale"&&item.mode==="read")).toBeTruthy();
});


test("General Admin beneficiary scope selector uses exact active timetable pairs on mobile and desktop",async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.addInitScript(()=>{
  window.appAuthSession={token:"a".repeat(64)};
  window.activeUser={name:"مدير النظام العام"};
  window.isGeneralAdminUser=()=>true;
 });
 await page.route("**/scope-test",route=>route.fulfill({
  status:200,headers:{"content-type":"text/html; charset=utf-8"},
  body:`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
   <style>body{margin:0;padding:12px;font-family:Arial,sans-serif}.grid{display:grid;grid-template-columns:1fr;gap:8px}
   @media(min-width:640px){.grid{grid-template-columns:1fr 1fr}}[data-options]{display:grid;grid-template-columns:1fr;gap:6px}
   @media(min-width:640px){[data-options]{grid-template-columns:1fr 1fr}}</style></head><body>
   <section><div class="grid">
    <label>السماح بالدخول<input type="checkbox" id="perm_p_academicPerformance" checked></label>
    <label>نطاق الاطلاع<select id="perm_p_academicPerformanceScope">
     <option value="assigned">صفوفي وموادي</option><option value="subject_wide">المعلم الأول</option><option value="school_read">اطلاع شامل</option>
    </select></label>
   </div></section></body></html>`
 }));
 const captured=[];
 await page.route("https://ylsocrvwqibptuwfzbke.supabase.co/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){
   await route.fulfill({status:204,headers:{
    "access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS",
    "access-control-allow-headers":"authorization, apikey, content-type"
   }});
   return;
  }
  const request=route.request();
  captured.push({body:request.postDataJSON(),headers:request.headers()});
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify({
   options:{active_timetable_id:"timetable-active",classes:["1/9","10/2","1/10"],subjects:["اللغة العربية","الرياضيات"],
    class_subjects:["1/9\u001fاللغة العربية","10/2\u001fاللغة العربية","1/10\u001fالرياضيات"],
    options:[
     {class_name:"1/9",subject_name:"اللغة العربية",key:"1/9\u001fاللغة العربية"},
     {class_name:"10/2",subject_name:"اللغة العربية",key:"10/2\u001fاللغة العربية"},
     {class_name:"1/10",subject_name:"الرياضيات",key:"1/10\u001fالرياضيات"}
    ]}
  })});
 });
 await page.goto(origin+"/scope-test");
 await page.addScriptTag({url:origin+"/academic-performance/beneficiary-scope.js"});
 await page.evaluate(async()=>await window.renderAcademicBeneficiaryScopeEditor({
  academicPerformanceExtraScopes:["10/2\u001fاللغة العربية"]
 },"معلم أول للاختبار"));
 const editor=page.locator("#academicPerformanceExtraScopeEditor");
 await expect(editor).toBeVisible();
 await editor.locator("summary").click();
 await expect(editor.locator("details")).toHaveJSProperty("open",true);
 await expect(page.locator("[data-academic-pair]")).toHaveCount(3);
 await expect(page.locator('[data-academic-pair][value="10%2F2~%D8%A7%D9%84%D9%84%D8%BA%D8%A9%20%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9"]')).toBeChecked();
 await page.locator('[data-academic-pair][value="1%2F10~%D8%A7%D9%84%D8%B1%D9%8A%D8%A7%D8%B6%D9%8A%D8%A7%D8%AA"]').check();
 const selected=await page.evaluate(()=>window.getAcademicBeneficiaryExtraScopes());
 expect(selected).toEqual(["10/2\u001fاللغة العربية","1/10\u001fالرياضيات"]);
 expect(captured[0].body).toEqual({action:"scope_options",teacher_name:"معلم أول للاختبار"});
 expect(captured[0].headers.authorization).toBe("Bearer "+"a".repeat(64));
 await page.locator("#perm_p_academicPerformanceScope").selectOption("subject_wide");
 await expect(editor.locator("[data-mode-hint]")).toContainText("جميع شعب المواد الفعلية لهذا التخصص في الصفوف 9–12");
 await page.locator("#perm_p_academicPerformanceScope").selectOption("school_read");
 await expect(editor).toBeHidden();
 await page.locator("#perm_p_academicPerformanceScope").selectOption("assigned");
 await expect(editor).toBeVisible();
 await page.locator("[data-search]").fill("رياضيات");
 await expect(page.locator("[data-scope-option]:visible")).toHaveCount(1);
 await page.setViewportSize({width:1440,height:900});
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});


test("official awaiting-results periods show premium no-data states without invented KPI figures",async({page})=>{
 const token="e".repeat(64),yearId="12121212-1212-4212-8212-121212121212";
 const firstId="13131313-1313-4313-8313-131313131313",secondId="14141414-1414-4414-8414-141414141414";
 await page.setViewportSize({width:390,height:844});
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){
   await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});
   return;
  }
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,can_view_schoolwide:true,can_view_grade_toppers:true},
   scope:{classes:["1/9","2/9"],subjects:["اللغة العربية"],class_subjects:["1/9\u001fاللغة العربية","2/9\u001fاللغة العربية"]},
   archive:{
    academic_years:[{id:yearId,label:"2026/2027",status:"active"}],
    academic_periods:[
     {id:firstId,academic_year_id:yearId,term_code:"first",status:"awaiting_results"},
     {id:secondId,academic_year_id:yearId,term_code:"second",status:"awaiting_results"}
    ],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],
    school_classes:[],active_timetable:{id:"active-timetable"}
   }
  };
  else if(body.action==="list_imports")result={imports:[]};
  else if(body.action==="period_analytics")result={analytics:{
   summary:{approved_import_count:0,total_results:0,student_count:0,subject_count:0,class_count:0,passed_results:0,failed_results:0,pass_rate:null,average_normalized_score:null,students_at_risk:0,students_at_risk_multi_subject:0},
   classes:[],subjects:[],grade_counts:{},relative_strengths:[],relative_followups:[],top_students:[],students_at_risk:[]
  }};
  else if(body.action==="period_comparison")result={comparison:{
   periods:[
    {id:firstId,academic_year_label:"2026/2027",term_code:"first",status:"awaiting_results",student_count:0,result_count:0,subject_count:0,class_count:0,passed_results:0,failed_results:0,pass_rate:null,average_normalized_score:null},
    {id:secondId,academic_year_label:"2026/2027",term_code:"second",status:"awaiting_results",student_count:0,result_count:0,subject_count:0,class_count:0,passed_results:0,failed_results:0,pass_rate:null,average_normalized_score:null}
   ],subjects:[],cohort:{shared_student_count:0,union_student_count:0,overlap_rate:null}
  }};
  else result={};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#awaitingResultsState")).toBeVisible();
 await expect(page.locator("#awaitingResultsState")).toContainText("بانتظار النتائج الرسمية");
 await expect(page.locator("#awaitingResultsPeriod")).toContainText("الفصل الدراسي الأول");
 await expect(page.locator(".ap-overview-card strong")).toHaveText(["—","—","—","—"]);
 await expect(page.locator("#apMobileNav")).toBeVisible();
 await expect(page.locator("#apMobileNav .mob-item:visible")).toHaveCount(5);
 const gridColumns=await page.locator("#apMobileNav").evaluate(node=>getComputedStyle(node).gridTemplateColumns);
 expect(gridColumns.trim().split(/\s+/)).toHaveLength(5);
 await page.getByRole("button",{name:"تحميل تحليل الفترة"}).click();
 await expect(page.locator("#periodAnalyticsResults")).toBeVisible();
 await expect(page.locator("#periodAnalyticsAwaiting")).toBeVisible();
 await expect(page.locator("#periodAnalyticsData")).toBeHidden();
 await expect(page.locator("#periodAnalyticsAwaiting")).toContainText("بانتظار النتائج الرسمية");
 await page.getByRole("button",{name:"إنشاء المقارنة"}).click();
 await expect(page.locator("#periodComparisonAwaiting")).toBeVisible();
 await expect(page.locator("#periodComparisonData")).toBeHidden();
 await expect(page.locator("#periodComparisonAwaiting")).toContainText("بانتظار النتائج الرسمية");
});


test("certificate PDF exports one and multiple A4 pages and shapes a long five-part Arabic name without clipping",async({page})=>{
 const token="9".repeat(64),actions=[],longName="محمد عبدالله بن سعيد البلوشي";
 const rows=[
  {rank:1,student_id:9801,student_name:longName,class_name:"1/9",total_score:480,max_total_score:500,percentage:96,subject_count:1},
  {rank:2,student_id:9802,student_name:"طالب اختباري ثان",class_name:"1/9",total_score:470,max_total_score:500,percentage:94,subject_count:1},
  {rank:3,student_id:9803,student_name:"طالب اختباري ثالث",class_name:"1/9",total_score:460,max_total_score:500,percentage:92,subject_count:1},
  {rank:4,student_id:9804,student_name:"طالب اختباري رابع",class_name:"1/9",total_score:450,max_total_score:500,percentage:90,subject_count:1}
 ];
 await page.addInitScript(({value,name})=>{
  sessionStorage.setItem("abuDujana_appSession",value);
  const originalFillText=CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...args){
   if(String(text)!==name||this.canvas.width!==1654||this.canvas.height!==2339)
    return originalFillText.call(this,text,x,y,...args);
   const {width,height}=this.canvas,metrics=this.measureText(String(text));
   window.__certificateTextRuns=window.__certificateTextRuns||[];
   window.__certificateTextRuns.push({width:metrics.width,direction:this.direction,font:this.font,x,y,align:this.textAlign});
   // Compare the actual name draw against the existing canvas, excluding
   // pre-painted decorative borders and watermark without masking any edge.
   const before=this.getImageData(0,0,width,height).data;
   const result=originalFillText.call(this,text,x,y,...args);
   const after=this.getImageData(0,0,width,height).data;
   let minX=width,maxX=-1,minY=height,maxY=-1,ink=0;
   for(let py=0;py<height;py++)for(let px=0;px<width;px++){
    const i=(py*width+px)*4;
    if((after[i]!==before[i]||after[i+1]!==before[i+1]||after[i+2]!==before[i+2])&&after[i]<125&&after[i+1]<95&&after[i+2]<70){
     minX=Math.min(minX,px);maxX=Math.max(maxX,px);minY=Math.min(minY,py);maxY=Math.max(maxY,py);ink++;
    }
   }
   window.__certificatePixelStats={width,height,direction:this.direction,minX,maxX,minY,maxY,ink};
   return result;
  };
 },{value:token,name:longName});
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){
   await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;
  }
  const body=route.request().postDataJSON();actions.push(body.action);let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"custom",name:"مفوّض الاطلاع المدرسي",is_general_admin:false},
   capabilities:{can_view:true,can_view_schoolwide:true,can_view_grade_toppers:true,can_print_grade_toppers:true,can_import:false,can_approve:false,can_manage_access:false},
   scope:{classes:["1/9"],subjects:["اللغة العربية"],class_subjects:["1/9"+String.fromCharCode(31)+"اللغة العربية"]},
   archive:{
    academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:"period",academic_year_id:"year",term_code:"first",status:"approved"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],
    school_classes:[{name:"1/9"}]
   }
  };
  else if(body.action==="grade_toppers"&&body.student_id){
   const student=rows.find(item=>item.student_id===Number(body.student_id));
   result={toppers:{grade:9,status:"ready",student_detail:student?{
    ...student,is_complete:true,expected_subject_count:1,recorded_subject_count:1,scored_subject_count:1,
    subjects:[{subject_name:"اللغة العربية",score:student.total_score,max_score:500,grade_label:"أ"}]
   }:null}};
  }else if(body.action==="grade_toppers"){
   const offset=Number(body.offset)||0,limit=Number(body.limit)||100;
   result={toppers:{grade:9,status:"ready",expected_subject_count:1,approved_subject_count:1,missing_subject_count:0,
    ranked_student_count:rows.length,excluded_student_count:0,offset,limit,rankings:rows.slice(offset,offset+limit)}};
  }
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#academicToppersPanel")).toBeVisible();
 await page.locator("#topperGrade").selectOption("9");
 await page.locator("#loadGradeToppers").click();
 const visibleRows=page.locator("#gradeToppersTable tbody tr");
 await expect(visibleRows).toHaveCount(4);
 await expect(page.locator("#gradeToppersTable thead th")).toHaveCount(7);
 await expect(visibleRows.nth(0)).toContainText(longName);
 await page.locator("#selTop20Btn").click();
 await expect(page.locator("#rankSelectedCount")).toContainText(/(4|٤)/);
 await visibleRows.nth(1).locator(".ap-topper-select").uncheck();
 await expect(page.locator("#rankSelectedCount")).toContainText(/(3|٣)/);
 await expect(visibleRows.nth(2).locator("td").nth(1)).toContainText(/(3|٣)/);
 await page.locator("#selManualBtn").click();
 await page.locator("#selClearBtn").click();
 await visibleRows.nth(0).locator(".ap-topper-select").check();
 const oneDownloadPromise=page.waitForEvent("download");
 await page.locator("#exportTopperCertificatesPDF").click();
 const oneDownload=await oneDownloadPromise;
 expect(oneDownload.suggestedFilename().endsWith(".pdf")).toBe(true);
 const oneBytes=fs.readFileSync(await oneDownload.path()),oneText=oneBytes.toString("latin1");
 expect(oneText.startsWith("%PDF-")).toBe(true);
 expect((oneText.match(/\/Type\s*\/Page\b/g) || []).length).toBe(1);
 const mediaBoxStart=oneText.indexOf("/MediaBox [");
 const mediaBox=mediaBoxStart>=0?oneText.slice(mediaBoxStart).match(/\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)\s*\]/):null;
 expect(mediaBox).not.toBeNull();
 expect(Number(mediaBox[1])).toBeCloseTo(595.28,1);
 expect(Number(mediaBox[2])).toBeCloseTo(841.89,1);
 const textRuns=await page.evaluate(()=>window.__certificateTextRuns||[]);
 expect(textRuns.length).toBeGreaterThan(0);
 expect(textRuns[0].direction).toBe("rtl");
 expect(textRuns[0].width).toBeLessThanOrEqual(1654*.72);
 expect(textRuns[0].width).toBeGreaterThan(100);
 const pixelStats=await page.evaluate(()=>window.__certificatePixelStats||null);
 expect(pixelStats).not.toBeNull();
 expect(pixelStats.width).toBe(1654);expect(pixelStats.height).toBe(2339);
 expect(pixelStats.direction).toBe("rtl");expect(pixelStats.ink).toBeGreaterThan(150);
 expect(pixelStats.minX).toBeGreaterThan(80);expect(pixelStats.maxX).toBeLessThan(1574);
 expect(pixelStats.minY).toBeGreaterThan(0);expect(pixelStats.maxY).toBeLessThan(2338);
 expect(pixelStats.minY).toBeGreaterThan(Math.round(572/1122*2339));
 expect(pixelStats.maxY).toBeLessThan(Math.round(664/1122*2339));

 await page.locator("#selClearBtn").click();
 await visibleRows.nth(0).locator(".ap-topper-select").check();
 await visibleRows.nth(2).locator(".ap-topper-select").check();
 await visibleRows.nth(3).locator(".ap-topper-select").check();
 const multiDownloadPromise=page.waitForEvent("download");
 await page.locator("#exportTopperCertificatesPDF").click();
 const multiDownload=await multiDownloadPromise;
 const multiBytes=fs.readFileSync(await multiDownload.path()),multiText=multiBytes.toString("latin1");
 expect(multiText.startsWith("%PDF-")).toBe(true);
 expect((multiText.match(/\/Type\s*\/Page\b/g) || []).length).toBe(3);

 await page.locator("#certMinistrySetting").fill("وزارة التعليم");
 await page.locator("#certSchoolSetting").fill("مدرسة أبو دجانة الأنصاري للبنين (9–12)");
 await page.locator("#certPrincipalSetting").fill("اسم المدير المحفوظ للاختبار");
 await page.locator("#printDatePicker").fill("2026-12-25");
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem("abuDujana_academic_certificate_v1")||"{}"));
 expect(saved).toMatchObject({certConfig:{ministry:"وزارة التعليم",school:"مدرسة أبو دجانة الأنصاري للبنين (9–12)",principal:"اسم المدير المحفوظ للاختبار"},printDateISO:"2026-12-25"});
 expect(saved.printArchive).toHaveLength(2);
 expect(JSON.stringify(saved.printArchive)).not.toContain(longName);
 expect(actions).toContain("bootstrap");
 expect(actions.filter(action=>action!=="bootstrap").every(action=>action==="grade_toppers")).toBe(true);
});


test("academic heatmap tiles and subject bars open the same scoped period_analytics drill-down",async({page})=>{
 const token="d".repeat(64),yearId="a1111111-1111-4111-8111-111111111111",periodId="b2222222-2222-4222-8222-222222222222";
 const classQueries=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,can_view_schoolwide:true,can_view_grade_toppers:true},
   scope:{classes:["9/1"],subjects:["اللغة العربية"],class_subjects:["9/1\u001fاللغة العربية"]},
   archive:{academic_years:[{id:yearId,label:"2026/2027",status:"active"}],
    academic_periods:[{id:periodId,academic_year_id:yearId,term_code:"first",status:"active"}],
    academic_subjects:[{id:"subject-ar",name:"اللغة العربية",aliases:[],is_active:true}],
    school_classes:[{name:"9/1"}],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="period_analytics"){
   classQueries.push(body.class_name||"all");
   result={analytics:{
    summary:{student_count:3,total_results:3,subject_count:1,class_count:1,pass_rate:66.7,average_normalized_score:78.3,students_at_risk:1,students_at_risk_multi_subject:0},
    classes:[{class_name:"9/1",student_count:3,result_count:3,pass_rate:66.7,average_normalized_score:78.3}],
    subjects:[{class_name:"9/1",subject_id:"subject-ar",subject_name:"اللغة العربية",student_count:3,result_count:3,average_normalized_score:78.3,pass_rate:66.7,subject_pass_rate:66.7,pass_rate_difference:0,grade_counts:{"أ":1,"ب":1,"د":1}}],
    top_students:[{student_id:901,student_name:"طالب مجيد فعلي",class_name:"9/1",subject_name:"اللغة العربية",normalized_score:98,grade_label_snapshot:"أ",subject_rank:1}],
    students_at_risk:[{student_id:902,student_name:"طالب يحتاج إلى دعم",class_names:["9/1"],current_class_name:"9/1",failed_subject_count:1,included_subject_count:1,failed_subjects:["اللغة العربية"]}],
    grade_counts:{"أ":1,"ب":1,"د":1},relative_strengths:[],relative_followups:[]
   }};
  }
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
 await page.getByRole("button",{name:"تحميل تحليل الفترة"}).click();
 await expect(page.locator("#periodHeatmap .hm-tile")).toHaveCount(1);
 await page.locator("#periodHeatmap .hm-tile").click();
 await expect(page.locator("#drillModal")).toBeVisible();
 await expect(page.locator("#drillModalScope")).toContainText("9/1");
 await expect(page.locator("#drillModalTitle")).toContainText("اللغة العربية");
 await expect(page.locator("#drillTopStudents")).toContainText("طالب مجيد فعلي");
 await expect(page.locator("#drillSupportStudents")).toContainText("طالب يحتاج إلى دعم");
 await expect(page.locator("#drillModalNote")).toContainText("الغائب والمنقول والمعفى والمنسحب");
 expect(classQueries).toContain("9/1");
 await page.locator("#drillModalClose").click();
 await expect(page.locator("#drillModal")).not.toBeVisible();
 await expect(page.locator("#periodSubjectBars .lb-drill")).toHaveCount(1);
 await page.locator("#periodSubjectBars .lb-drill").click();
 await expect(page.locator("#drillModal")).toBeVisible();
 await expect(page.locator("#drillTopStudents")).toContainText("طالب مجيد فعلي");
});

test("period comparison Venn SVG uses the API cohort intersection and actual period counts",async({page})=>{
 const token="e".repeat(64),yearId="c3333333-3333-4333-8333-333333333333";
 const firstId="d4444444-4444-4444-8444-444444444444",secondId="e5555555-5555-4555-8555-555555555555";
 let captured=null;
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true},
   scope:{classes:["9/1"],subjects:["اللغة العربية"],class_subjects:["9/1\u001fاللغة العربية"]},
   archive:{academic_years:[{id:yearId,label:"2026/2027",status:"active"}],
    academic_periods:[{id:firstId,academic_year_id:yearId,term_code:"first",status:"approved"},{id:secondId,academic_year_id:yearId,term_code:"second",status:"approved"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="period_comparison"){
   captured=body;
   result={comparison:{
    periods:[{academic_year_label:"2026/2027",term_code:"first",student_count:20,result_count:20,pass_rate:85,average_normalized_score:80},
     {academic_year_label:"2026/2027",term_code:"second",student_count:18,result_count:18,pass_rate:88,average_normalized_score:82}],
    subjects:[],
    cohort:{shared_student_count:16,union_student_count:22,overlap_rate:72.7}
   }};
  }
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
 await page.locator("#comparisonPeriodA").selectOption(firstId);
 await page.locator("#comparisonPeriodB").selectOption(secondId);
 await page.locator("#loadPeriodComparison").click();
 await expect(page.locator("#periodVennDiagram svg")).toBeVisible();
 const values=await page.locator("#periodVennDiagram svg text").allTextContents();
 const normalized=values.join(" ").replace(/[٠-٩]/g,digit=>String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
 expect(normalized).toContain("4");
 expect(normalized).toContain("16");
 expect(normalized).toContain("2");
 expect(normalized).toContain("22");
 expect(captured.period_ids).toEqual([firstId,secondId]);
});

test("executive PDF is built from period analytics only, paginates 15 rows before the signature, and blocks awaiting results",async({page})=>{
 const token="f".repeat(64),yearId="f6666666-6666-4666-8666-666666666666";
 const firstId="a7777777-7777-4777-8777-777777777777",secondId="b8888888-8888-4888-8888-888888888888";
 await page.addInitScript(value=>{
  sessionStorage.setItem("abuDujana_appSession",value);
  const original=CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...args){
   if(String(text).startsWith("مادة اختبارية")){
    window.__executiveRowText=window.__executiveRowText||[];
    window.__executiveRowText.push({text:String(text),y});
   }
   if(String(text)==="مدير المدرسة"){
    window.__executiveSignatureY=window.__executiveSignatureY||[];
    window.__executiveSignatureY.push(y);
   }
   return original.call(this,text,x,y,...args);
  };
 },token);
 const subjectRows=Array.from({length:15},(_,index)=>({
  class_name:index<5?"9/1":index<10?"10/1":"11/1",subject_id:"subject-"+index,
  subject_name:"مادة اختبارية "+(index+1),student_count:18,result_count:18,
  average_normalized_score:75+index/10,pass_rate:80+index/10,subject_pass_rate:80,pass_rate_difference:0,grade_counts:{}
 }));
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_access:true,can_view_schoolwide:true},
   scope:{classes:["9/1","10/1","11/1"],subjects:["اللغة العربية"],class_subjects:[]},
   archive:{academic_years:[{id:yearId,label:"2026/2027",status:"active"}],
    academic_periods:[{id:firstId,academic_year_id:yearId,term_code:"first",status:"active"},{id:secondId,academic_year_id:yearId,term_code:"second",status:"awaiting_results"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],
    school_classes:[{name:"9/1"},{name:"10/1"},{name:"11/1"}],active_timetable:{id:"timetable"}}
  };
  else if(body.action==="period_analytics"&&body.period_id===firstId)result={analytics:{
   period:{academic_year_label:"2026/2027",term_code:"first"},
   summary:{student_count:54,total_results:270,subject_count:15,class_count:3,pass_rate:84.5,average_normalized_score:79.3,students_at_risk:7,students_at_risk_multi_subject:2},
   classes:[{class_name:"9/1",student_count:18,result_count:90,average_normalized_score:79,pass_rate:84},
    {class_name:"10/1",student_count:18,result_count:90,average_normalized_score:80,pass_rate:85},
    {class_name:"11/1",student_count:18,result_count:90,average_normalized_score:79,pass_rate:84}],
   subjects:subjectRows,top_students:[],students_at_risk:[],grade_counts:{"أ":10},relative_strengths:[],relative_followups:[]
  }};
  else if(body.action==="period_analytics")result={analytics:{
   summary:{student_count:0,total_results:0,subject_count:0,class_count:0,pass_rate:null,average_normalized_score:null,students_at_risk:0,students_at_risk_multi_subject:0},
   classes:[],subjects:[],top_students:[],students_at_risk:[],grade_counts:{},relative_strengths:[],relative_followups:[]
  }};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
 await page.locator("#academicTerm").selectOption(firstId);
 await page.locator("#loadPeriodAnalytics").click();
 await expect(page.locator("#exportExecutivePDF")).toBeEnabled();
 await expect(page.locator("#executiveStageCoverage")).toContainText("الثاني عشر");
 const downloadPromise=page.waitForEvent("download");
 await page.locator("#exportExecutivePDF").click();
 const download=await downloadPromise;
 expect(download.suggestedFilename().endsWith(".pdf")).toBe(true);
 const bytes=fs.readFileSync(await download.path()),pdf=bytes.toString("latin1");
 expect((pdf.match(/\/Type\s*\/Page\b/g)||[]).length).toBeGreaterThan(1);
 const layout=await page.evaluate(()=>({rows:window.__executiveRowText||[],signatures:window.__executiveSignatureY||[]}));
 expect(new Set(layout.rows.filter(row=>row.text.startsWith("مادة اختبارية")).map(row=>row.text)).size).toBe(15);
 expect(layout.signatures.length).toBe(1);
 expect(Math.max(...layout.rows.map(row=>row.y))).toBeLessThan(layout.signatures[0]);
 expect(layout.signatures[0]).toBeGreaterThan(2000);
 await page.locator("#academicTerm").selectOption(secondId);
 await page.locator("#loadPeriodAnalytics").click();
 await expect(page.locator("#exportExecutivePDF")).toBeDisabled();
 await expect(page.locator("#executiveStageCoverage")).toContainText("لا توجد نتائج فعلية");
});


test("academic workspace light and dark themes keep the header and student-history controls readable",async({page})=>{
 await page.setViewportSize({width:1280,height:900});
 await page.goto(origin+"/academic-performance/academic-performance.html");
 const toggle=page.locator("#apThemeToggle");
 await expect(toggle).toBeVisible();
 await expect(toggle).toHaveAttribute("aria-pressed","false");
 await page.evaluate(()=>{
  const candidate=document.createElement("button");
  candidate.type="button";
  candidate.className="ap-history-candidate";
  candidate.textContent="طالب للاختبار — السجل الأكاديمي";
  document.querySelector("#historySearchResults").replaceChildren(candidate);
 });
 const measure=()=>page.evaluate(()=>{
  const rgb=(value,backdrop=[255,255,255])=>{
   const c=value.slice(value.indexOf("(")+1,value.indexOf(")")).split(",").map(part=>Number(part.trim()));
   if(c.length===4){for(let i=0;i<3;i++)c[i]=c[i]*c[3]+backdrop[i]*(1-c[3]);}
   return c.slice(0,3);
  };
  const channel=value=>{value/=255;return value<=.04045?value/12.92:Math.pow((value+.055)/1.055,2.4);};
  const luminance=(value,backdrop)=>{const c=rgb(value,backdrop);return .2126*channel(c[0])+.7152*channel(c[1])+.0722*channel(c[2]);};
  const contrast=(foreground,background)=>{
   const base=document.documentElement.getAttribute("data-theme")==="dark"?[16,43,64]:[245,242,235];
   const a=luminance(foreground),b=luminance(background,base);
   return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  };
  const field=getComputedStyle(document.querySelector("#historyQuery"));
  const candidate=getComputedStyle(document.querySelector(".ap-history-candidate"));
  const panel=document.querySelector("#studentHistoryPanel");
  const heading=panel.querySelector(".ap-card-title h3");
  const panelStyle=getComputedStyle(panel),headingStyle=getComputedStyle(heading);
  const topbarText=getComputedStyle(document.querySelector(".ap-topbar-context strong")).color;
  return {
   theme:document.documentElement.getAttribute("data-theme"),
   colorScheme:getComputedStyle(document.documentElement).colorScheme,
   inputContrast:contrast(field.color,field.backgroundColor),
   candidateContrast:contrast(candidate.color,candidate.backgroundColor),
   historyHeadingContrast:contrast(headingStyle.color,panelStyle.backgroundColor),
   topbarTextContrast:contrast(topbarText,getComputedStyle(document.querySelector(".ap-topbar")).backgroundColor),
   toggleLabel:document.querySelector("#apThemeToggleLabel").textContent
  };
 });
 const light=await measure();
 expect(light.theme).toBe("light");
 expect(light.colorScheme).toContain("light");
 expect(light.inputContrast).toBeGreaterThanOrEqual(4.5);
 expect(light.candidateContrast).toBeGreaterThanOrEqual(4.5);
 expect(light.historyHeadingContrast).toBeGreaterThanOrEqual(4.5);
 expect(light.topbarTextContrast).toBeGreaterThanOrEqual(4.5);
 await toggle.click();
 await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
 await expect(toggle).toHaveAttribute("aria-pressed","true");
 const dark=await measure();
 expect(dark.theme).toBe("dark");
 expect(dark.colorScheme).toContain("dark");
 expect(dark.toggleLabel).toBe("الوضع النهاري");
 expect(dark.inputContrast).toBeGreaterThanOrEqual(4.5);
 expect(dark.candidateContrast).toBeGreaterThanOrEqual(4.5);
 expect(dark.historyHeadingContrast).toBeGreaterThanOrEqual(4.5);
 expect(dark.topbarTextContrast).toBeGreaterThanOrEqual(4.5);
 await page.reload();
 await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
 await expect(page.locator("#apThemeToggle")).toHaveAttribute("aria-pressed","true");
 await page.locator("#apThemeToggle").click();
 await page.setViewportSize({width:390,height:844});
 await expect(page.locator("#apThemeToggle")).toBeVisible();
 const mobile=await page.evaluate(()=>({width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth}));
 expect(mobile.scrollWidth).toBeLessThanOrEqual(mobile.width+1);
 await expect(page.locator("html")).toHaveAttribute("data-theme","light");
});

test("official import workspace previews a genuine BIFF8 pair without saving partial scores",async({page})=>{
 const XLSX=require("../academic-performance/vendor/xlsx.full.min.js");
 function workbook(kind, marks){
  const book=XLSX.utils.book_new();
  const rows=[...Array.from({length:16},()=>[]),["اسم الطالب","عنصر المادة","درجة عنصر المادة"],[],
   ["طالب أول",kind,marks[0]],[],["طالب ثان",kind,marks[1]]];
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),"Sheet1");
  return Buffer.from(XLSX.write(book,{type:"buffer",bookType:"biff8"}));
 }
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await page.locator("#academicYear").fill("2026/2027");
 await page.locator("#academicTerm").selectOption("first");
 await page.locator("#className").fill("4/10");
 await page.locator("#excelFiles").setInputFiles([
  {name:"دراسات 10.4 تقويم.xls",mimeType:"application/vnd.ms-excel",buffer:workbook("التقويم المستمر",[40,30])},
  {name:"دراسات 10.4 اختبار.xls",mimeType:"application/vnd.ms-excel",buffer:workbook("اختبار",[45,40])}
 ]);
 await page.locator("#processFiles").click();
 await expect(page.locator("#portalPairPreview")).toBeVisible();
 await expect(page.locator("#portalPairPreview")).toContainText("نسبة الإتقان في الاختبار النهائي: 50%");
 await expect(page.locator("#stageFiles")).toBeDisabled();
 await page.locator("#className").fill("5/10");
 await expect(page.locator("#portalPairPreview")).toContainText("تعذر تأكيد");
 await expect(page.locator("#portalPairPreview")).not.toContainText("نسبة الإتقان في الاختبار النهائي: 50%");
 await page.locator("#clearSelectedFiles").click();
 await expect(page.locator("#portalPairPreview")).toBeHidden();
 await expect(page.locator("#processFiles")).toBeDisabled();
 await expect(page.locator("#stageFiles")).toBeDisabled();
});

for(const canPrintReports of [true,false])test("saved component results load automatically and remain read only within the existing analytics workspace (print grant: "+canPrintReports+")",async({page})=>{
 const token="c".repeat(64),period="11111111-1111-4111-8111-111111111111";
 const calls=[];
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();calls.push(body);
  const data=body.action==="bootstrap"?{
   principal:{type:"teacher",name:"معلم تجريبي",is_general_admin:false},
   capabilities:{can_view:true,can_view_component_mastery:true,can_view_component_marks:true,can_manage_component_archive:false,can_import:false,can_print_reports:canPrintReports},
   scope:{classes:["1/9"],subjects:["اللغة العربية"],class_subjects:["1/9\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],
    academic_periods:[{id:period,academic_year_id:"year",term_code:"first",status:"awaiting_results"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[{name:"1/9"}]}
  }:body.action==="component_mastery"?{mastery:{tested_count:2,mastered_count:1,mastery_pct:50,
   groups:[{class_name:"1/9",subject_name:"اللغة العربية",tested_count:2,mastered_count:1,mastery_pct:50}]}}:body.action==="component_marks"?{marks:{
   rows:[{student_name:"طالب تجريبي",continuous_score:null,final_score:45,total_score:null,final_mastered:true},{student_name:"طالب مزدوج",continuous_score:38,final_score:35,total_score:73,final_mastered:false},{student_name:"طالب بلا نهائي",continuous_score:30,final_score:null,total_score:null,final_mastered:null}],
   sources:[{kind:"final",teachers:["معلم تجريبي"]}]}}:{};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(data)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#finalMasteryPanel")).toBeVisible();
 await expect(page.locator("#componentArchivePanel")).toBeHidden();
 await expect(page.locator("#componentLiveMarks")).toContainText("طالب تجريبي");
 await expect(page.locator("#componentLiveOverview")).toContainText("50%");
 await expect(page.locator("#awaitingResultsState")).toBeHidden();
 await expect(page.locator("#componentLiveMarks")).toContainText("معلم تجريبي");
 expect(calls.map(c=>c.action)).toEqual(["bootstrap","component_mastery","component_marks"]);
 await expect(page.locator("#royalMasterySummary")).toContainText("50.0%");
 await expect(page.locator("#royalPairAnalysis .royal-dot")).toHaveCount(1);
 await expect(page.locator("#royalPairAnalysis [data-level=mastered] strong")).toHaveText(/^[١1]$/);
 await page.locator("#royalPairAnalysis [data-level=mastered]").click();
 await expect(page.locator("#componentLiveMarks tbody tr:visible")).toHaveCount(1);
 await page.locator("#componentLiveMarks .ap-royal-student-link:visible").click();
 await expect(page.locator("#royalStudentDialog")).toBeVisible();
 await expect(page.locator("#royalStudentDialog")).toContainText("45 / 60");
 await page.locator("[data-royal-close=royalStudentDialog]").click();
 await page.getByRole("button",{name:"عرض الكل",exact:true}).click();
 await expect(page.locator("#componentLiveMarks tbody tr:visible")).toHaveCount(3);
 expect(calls.map(c=>c.action)).toEqual(["bootstrap","component_mastery","component_marks"]);

 await page.locator("#analyticsClass").selectOption("1/9");
 await expect(page.locator("#finalMasteryStatus")).toContainText("50%");
 await expect(page.locator("#finalMasteryResults")).toContainText("اللغة العربية");
 expect(calls.filter(c=>c.action==="component_mastery").at(-1)).toEqual({action:"component_mastery",period_id:period,class_name:"1/9"});
 await page.locator("#analyticsClass").selectOption("");
 await expect(page.locator("#componentLiveMarks")).toContainText("طالب تجريبي");
 await page.locator("#reportType").selectOption("final_exam_mastery");
 await page.locator("#reportScopeType").selectOption("subject");
 await page.locator("#reportScopeKey").selectOption("اللغة العربية");
 await page.locator("#generateAcademicReport").click();
 await expect(page.locator("#academicReportOutput")).toContainText("نسبة الإتقان في الاختبار النهائي");
 await expect(page.locator("#academicReportOutput")).toContainText("50%");
 await expect(page.locator("#saveAcademicReport")).toBeHidden();
 if(canPrintReports){
  await expect(page.locator("#excelAcademicReport")).toBeVisible();
  await expect(page.locator("#wordAcademicReport")).toBeVisible();
  await expect(page.locator("#printAcademicReport")).toBeVisible();
 }else{
  for(const [id,message] of [
   ["excelAcademicReport","لا تملك صلاحية تصدير التقارير إلى Excel."],
   ["wordAcademicReport","لا تملك صلاحية تصدير التقارير إلى Word."],
   ["printAcademicReport","لا تملك صلاحية طباعة التقارير."]
  ]){
   await expect(page.locator("#"+id)).toBeHidden();
   await page.locator("#"+id).evaluate(button=>button.click());
   await expect(page.locator("#academicReportStatus")).toHaveText(message);
  }
 }
 expect(calls.filter(c=>c.action==="component_mastery").at(-1)).toEqual({action:"component_mastery",period_id:period,subject_name:"اللغة العربية"});
 expect(calls.some(c=>c.action==="report_save")).toBe(false);
 await page.locator("#reportType").selectOption("component_marks");
 await expect(page.locator("#reportScopeType")).toHaveValue("class");
 await expect(page.locator("#reportMarksSubject")).toHaveValue("اللغة العربية");
 await page.locator("#generateAcademicReport").click();
 await expect(page.locator("#academicReportOutput")).toContainText("معلم تجريبي");
 await expect(page.locator("#academicReportOutput")).toContainText("طالب تجريبي");
 await expect(page.locator("#academicReportOutput")).toContainText("45");
 await expect(page.locator("#academicReportOutput")).toContainText("متقن");
 await expect(page.locator("#saveAcademicReport")).toBeHidden();
 expect(calls.filter(c=>c.action==="component_marks").at(-1)).toEqual({action:"component_marks",period_id:period,class_name:"1/9",subject_name:"اللغة العربية"});
});

test("General Admin saves authoritative final exam mastery report and reopens the archived snapshot",async({page})=>{
 const period="11111111-1111-4111-8111-111111111111",report="22222222-2222-4222-8222-222222222222";
 const mastery={tested_count:2,mastered_count:1,mastery_pct:50,groups:[{class_name:"1/9",subject_name:"اللغة العربية",version_id:"33333333-3333-4333-8333-333333333333",tested_count:2,mastered_count:1,mastery_pct:50}]};
 let saved=null,attempts=0;
 await page.addInitScript(()=>sessionStorage.setItem("abuDujana_appSession","c".repeat(64)));
 await page.route("**/functions/v1/academic-performance",async route=>{
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type"}});return;}
  const body=route.request().postDataJSON();let data={};
  if(body.action==="bootstrap")data={
   principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},
   capabilities:{can_view:true,can_import:true,can_approve:true,can_manage_component_archive:true,can_view_component_mastery:true},
   scope:{classes:["1/9"],subjects:["اللغة العربية"],class_subjects:["1/9\u001fاللغة العربية"]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],academic_periods:[{id:period,academic_year_id:"year",term_code:"first",status:"active"}],
    academic_subjects:[{id:"ar",name:"اللغة العربية",aliases:[],is_active:true}],school_classes:[{name:"1/9"}]}};
  if(body.action==="component_mastery")data={mastery};
  if(body.action==="report_save"){
   attempts++;
   expect(body.snapshot.mastery_preview).toEqual(mastery);
   if(attempts===1){await route.fulfill({status:409,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify({error:"تغيرت مصادر الاختبار النهائي. أعد إنشاء الكشف قبل حفظه."})});return;}
   saved={...body.snapshot,report_id:report,notes:["نسخة موثقة من الخادم"]};delete saved.mastery_preview;
   data={saved_report:{id:report,version:1,title:saved.title,snapshot:saved}};
  }
  if(body.action==="report_get")data={saved_report:{version:{snapshot:saved}}};
  await route.fulfill({status:200,headers:{"access-control-allow-origin":"*","content-type":"application/json"},body:JSON.stringify(data)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
 await expect(page.locator("#academicReportsPanel")).toBeVisible();
 await page.locator("#reportType").selectOption("final_exam_mastery");
 await page.locator("#reportScopeType").selectOption("subject");
 await page.locator("#reportScopeKey").selectOption("اللغة العربية");
 await page.locator("#generateAcademicReport").click();
 await expect(page.locator("#saveAcademicReport")).toBeVisible();
 await page.locator("#saveAcademicReport").click();
 await expect(page.locator("#academicReportStatus")).toContainText("تغيرت مصادر الاختبار النهائي");
 await page.locator("#generateAcademicReport").click();
 await page.locator("#saveAcademicReport").click();
 await expect(page.locator("#academicReportStatus")).toContainText("حُفظت النسخة رقم 1");
 await expect(page.locator("#academicReportOutput")).toContainText("نسخة موثقة من الخادم");
 await expect(page.locator("#saveAcademicReport")).toBeHidden();
 await page.locator("#academicReportArchive").getByRole("button",{name:"فتح النسخة"}).click();
 await expect(page.locator("#academicReportStatus")).toContainText("تم فتح نسخة محفوظة");
 await expect(page.locator("#academicReportOutput")).toContainText("50%");
 expect(attempts).toBe(2);
});

test("royal teacher and student view reads scoped pairs on demand, keeps missing scores and stays responsive",async({page})=>{
 const token="d".repeat(64),period="11111111-1111-4111-8111-111111111111";
 const pairs=[["4/10","الدراسات"],["4/10","الرياضيات"],...Array.from({length:6},(_,i)=>[String(i+1)+"/9","الدراسات"])];
 const calls=[],errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 await page.addInitScript(value=>sessionStorage.setItem("abuDujana_appSession",value),token);
 await page.route("**/functions/v1/academic-performance",async route=>{
  const headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type","content-type":"application/json"};
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
  const body=route.request().postDataJSON();calls.push(body);let data={};
  if(body.action==="bootstrap")data={principal:{type:"custom",name:"قارئ مدرسي",is_general_admin:false},capabilities:{can_view:true,can_view_schoolwide:true,can_view_component_mastery:true,can_view_component_marks:true},scope:{classes:[...new Set(pairs.map(p=>p[0]))],subjects:["الدراسات","الرياضيات"],class_subjects:pairs.map(p=>p.join("\u001f"))},archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],academic_periods:[{id:period,academic_year_id:"year",term_code:"first",status:"active"}],academic_subjects:[{id:"social",name:"الدراسات",aliases:[],is_active:true},{id:"math",name:"الرياضيات",aliases:[],is_active:true}],school_classes:[]}};
  if(body.action==="component_mastery")data={mastery:{tested_count:8,mastered_count:4,mastery_pct:50,groups:pairs.map(([c,s])=>({class_name:c,subject_name:s,tested_count:1,mastered_count:1,mastery_pct:100}))}};
  if(body.action==="component_marks"){
   if(!pairs.some(([c,s])=>c===body.class_name&&s===body.subject_name))return route.fulfill({status:403,headers,body:"{}"});
   const math=body.subject_name==="الرياضيات";
   data={marks:{rows:[{student_id:101,student_name:"طالب نموذجي",continuous_score:math?null:36,final_score:math?40:48,total_score:math?null:84,final_mastered:!math},{student_id:102,student_name:"طالب نموذجي",continuous_score:30,final_score:12,total_score:42,final_mastered:false}],sources:[{kind:"continuous",teachers:["معلم التقويم"]},{kind:"final",teachers:[math?"معلم الرياضيات":"معلم الدراسات"]}]}};
  }
  await route.fulfill({status:200,headers,body:JSON.stringify(data)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#royalTeacherPanel")).toBeVisible();
 await expect(page.locator("#componentLivePair option")).toHaveCount(9);
 expect(calls.filter(x=>x.action==="component_marks")).toHaveLength(0);
 await page.locator("#royalClassFilter").selectOption("4/10");
 await page.locator("#royalSubjectFilter").selectOption("الدراسات");
 await expect(page.locator("#royalTeacherResults")).toContainText("معلم الدراسات");
 await expect(page.locator("#royalPairAnalysis .royal-dot")).toHaveCount(2);
 await expect(page.locator("#royalPairAnalysis .ap-royal-level-ribbon")).toBeVisible();
 await page.locator("#royalPairAnalysis").screenshot({path:"test-results/academic-royal-visual/01-analysis-desktop-light.png",animations:"disabled"});

 await page.locator("#componentLiveMarks .ap-royal-student-link").first().click();
 await expect(page.locator("#royalStudentSubjects")).toContainText("84.0/100");
 expect(calls.filter(x=>x.action==="component_marks")).toHaveLength(1);
 await page.locator("#royalStudentLoad").click();
 await expect(page.locator("#royalStudentSubjects .ap-royal-subject-card")).toHaveCount(2);
 await expect(page.locator("#royalStudentSubjects")).toContainText("40/60");
 await expect(page.locator("#royalStudentSubjects")).not.toContainText("12/60");
 await expect(page.locator("#royalStudentSubjects")).toContainText("—");
 await expect(page.locator("#royalStudentLoad")).toBeHidden();
 expect(calls.filter(x=>x.action==="component_marks")).toHaveLength(2);
 expect(calls.some(x=>x.action==="component_student_grades")).toBe(false);
 for(const width of [360,560,768,1440]){
  await page.setViewportSize({width,height:900});
  const rect=await page.locator("#royalStudentDialog").boundingBox();
  expect(rect.x).toBeGreaterThanOrEqual(0);expect(rect.x+rect.width).toBeLessThanOrEqual(width+1);
  if(width===360||width===1440)await page.locator("#royalStudentDialog").screenshot({path:"test-results/academic-royal-visual/02-student-"+width+"-light.png",animations:"disabled"});

 }
 await page.locator("[data-royal-close=royalStudentDialog]").click();
 await page.locator("#royalTeacherLoad").click();
 await expect(page.locator("#royalTeacherResults .ap-royal-teacher-card")).toHaveCount(7);
 expect(calls.filter(x=>x.action==="component_marks")).toHaveLength(7);
 await page.locator("#royalTeacherName").selectOption("معلم الرياضيات");
 await expect(page.locator("#royalTeacherResults .ap-royal-teacher-card")).toHaveCount(1);
 expect(calls.filter(x=>x.action==="component_marks")).toHaveLength(7);
 await page.locator("#apThemeToggle").click();
 await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
 await page.locator("#royalTeacherName").selectOption("");
 await page.locator("#royalTeacherPanel").screenshot({path:"test-results/academic-royal-visual/03-teachers-desktop-dark.png",animations:"disabled"});
 await page.setViewportSize({width:360,height:800});
 await page.locator("#royalPairAnalysis").screenshot({path:"test-results/academic-royal-visual/04-analysis-mobile-dark.png",animations:"disabled"});
 expect(errors).toEqual([]);
});

test("royal full student profile uses a single admin-only request and preserves the original print and plan paths",async({page})=>{
 const period="11111111-1111-4111-8111-111111111111",calls=[];
 await page.addInitScript(()=>sessionStorage.setItem("abuDujana_appSession","e".repeat(64)));
 await page.route("**/functions/v1/academic-performance",async route=>{
  const headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type","content-type":"application/json"};
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
  const body=route.request().postDataJSON();calls.push(body);let data={};
  if(body.action==="bootstrap")data={principal:{type:"admin",name:"مدير النظام العام",is_general_admin:true},capabilities:{can_view:true,can_view_schoolwide:true,can_import:true,can_approve:true,can_manage_component_archive:true,can_view_component_mastery:true,can_view_component_marks:true},scope:{classes:["4/10"],subjects:["الدراسات","الرياضيات"],class_subjects:["4/10\u001fالدراسات","4/10\u001fالرياضيات"]},archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],academic_periods:[{id:period,academic_year_id:"year",term_code:"first",status:"active"}],academic_subjects:[{id:"social",name:"الدراسات",aliases:[],is_active:true},{id:"math",name:"الرياضيات",aliases:[],is_active:true}],school_classes:[{name:"4/10"}]}};
  if(body.action==="component_mastery")data={mastery:{tested_count:1,mastered_count:1,mastery_pct:100,groups:[{class_name:"4/10",subject_name:"الدراسات",tested_count:1,mastered_count:1,mastery_pct:100}]}};
  if(body.action==="component_marks")data={marks:{rows:[{student_id:101,student_name:"طالب تجريبي",continuous_score:35,final_score:45,total_score:80,final_mastered:true}],sources:[{kind:"final",teachers:["معلم الدراسات"]}]}};
  if(body.action==="component_student_grades")data={student_grades:{student:{id:101,student_name:"طالب تجريبي",class_name:"4/10"},grades:[{class_name:"4/10",subject_name:"الدراسات",kind:"continuous",score:35,teacher_names:["معلم الدراسات"]},{class_name:"4/10",subject_name:"الدراسات",kind:"final",score:45,teacher_names:["معلم الدراسات"]},{class_name:"4/10",subject_name:"الرياضيات",kind:"continuous",score:0,teacher_names:["معلم الرياضيات"]},{class_name:"4/10",subject_name:"الرياضيات",kind:"final",score:null,teacher_names:["معلم الرياضيات"]}]}};
  if(body.action==="list_imports")data={imports:[]};
  await route.fulfill({status:200,headers,body:JSON.stringify(data)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html?mode=admin&embed=1");
 await expect(page.locator("#componentLiveMarks .ap-royal-student-link")).toBeVisible();
 await page.locator("#componentLiveMarks .ap-royal-student-link").click();
 await expect(page.locator("#royalStudentLoad")).toHaveText("عرض جميع المواد المحفوظة");
 expect(calls.filter(x=>x.action==="component_student_grades")).toHaveLength(0);
 await page.locator("#royalStudentLoad").click();
 await expect(page.locator("#royalStudentSubjects .ap-royal-subject-card")).toHaveCount(2);
 await expect(page.locator("#royalStudentSubjects")).toContainText("0/40");
 await expect(page.locator("#royalStudentSubjects")).toContainText("غير متاح");
 expect(calls.filter(x=>x.action==="component_student_grades")).toEqual([{action:"component_student_grades",period_id:period,student_id:101}]);
 await page.evaluate(()=>{window.print=()=>{window.__royalPrinted=document.body.classList.contains("ap-print-royal-student");};});
 await page.locator("#royalStudentPrint").click();
 expect(await page.evaluate(()=>window.__royalPrinted)).toBe(true);
 await page.locator("[data-royal-close=royalStudentDialog]").click();
 await page.locator("#planTitle").fill("خطة اختبار");
 await page.locator("#planFocus").fill("مهارة القراءة");
 await page.locator("#royalPlanPreview").click();
 await expect(page.locator("#royalPlanPrint")).toContainText("خطة اختبار");
 await expect(page.locator("#royalPlanPrint")).toContainText("غير معتمدة");
 await expect(page.locator("#royalPlanPrint")).toContainText("مهارة القراءة");
 await page.locator("#royalPlanPrint").screenshot({path:"test-results/academic-royal-visual/05-plan-preview.png",animations:"disabled"});

 expect(calls.some(x=>x.action==="plan_save")).toBe(false);
});

test("academic toppers discard a late period response and include ties at rank twenty",async({page})=>{
 const first="period-first",second="period-second";let release,started=false;
 const delay=new Promise(resolve=>{release=resolve;});
 await page.addInitScript(()=>sessionStorage.setItem("abuDujana_appSession","c".repeat(64)));
 await page.route("**/functions/v1/academic-performance",async route=>{
  const headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type","content-type":"application/json"};
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers});return;}
  const body=route.request().postDataJSON();let result={};
  if(body.action==="bootstrap")result={principal:{type:"custom",name:"قارئ",is_general_admin:false},
   capabilities:{can_view:true,can_view_schoolwide:true,can_view_grade_toppers:true},scope:{classes:["1/9"],subjects:["اللغة العربية"],class_subjects:[]},
   archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],academic_periods:[{id:first,academic_year_id:"year",term_code:"first",status:"approved"},{id:second,academic_year_id:"year",term_code:"second",status:"approved"}],academic_subjects:[],school_classes:[{name:"1/9"}]}};
  if(body.action==="grade_toppers"){
   if(body.period_id===first){started=true;await delay;}
   const rows=Array.from({length:22},(_,i)=>({student_id:i+1,student_name:(body.period_id===first?"قديم ":"حالي ")+(i+1),class_name:"1/9",rank:i===20?20:i+1,total_score:500-(i===20?19:i),max_total_score:500,percentage:100-(i===20?19:i)}));
   result={toppers:{status:"ready",expected_subject_count:1,approved_subject_count:1,ranked_student_count:rows.length,excluded_student_count:0,rankings:rows}};
  }
  await route.fulfill({status:200,headers,body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#academicToppersPanel")).toBeVisible();
 await page.locator("#academicTerm").selectOption(first);
 await page.locator("#topperGrade").selectOption("9");
 await page.locator("#loadGradeToppers").click();
 await expect.poll(()=>started).toBe(true);
 await page.locator("#academicTerm").selectOption(second);
 release();
 await expect(page.locator("#loadGradeToppers")).toBeEnabled();
 await expect(page.locator("#gradeToppersResults")).toBeHidden();
 await page.locator("#loadGradeToppers").click();
 await expect(page.locator("#gradeToppersTable tbody tr")).toHaveCount(22);
 await expect(page.locator("#gradeToppersTable")).not.toContainText("قديم");
 await page.locator("#selTop20Btn").click();
 await expect(page.locator("#gradeToppersTable .ap-topper-select:checked")).toHaveCount(21);
});

test("unified toppers distinguish class scope and full-score materials without changing final mastery",async({page})=>{
 const period="11111111-1111-4111-8111-111111111111",calls=[];
 await page.addInitScript(()=>sessionStorage.setItem("abuDujana_appSession","c".repeat(64)));
 await page.route("**/functions/v1/academic-performance",async route=>{
  const headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"authorization, apikey, content-type","content-type":"application/json"};
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers});return;}
  const p=route.request().postDataJSON();calls.push(p);let result={};
  if(p.action==="bootstrap")result={principal:{type:"custom",name:"قارئ تجريبي",is_general_admin:false},capabilities:{can_view:true,can_view_schoolwide:true,can_view_grade_toppers:true,can_view_assessment_unification:true,can_view_assessment_approval:true,can_view_component_mastery:true,can_view_component_marks:true},scope:{classes:["1/9","2/9","1/12"],subjects:["الرياضة"],class_subjects:["1/9\u001fالرياضة"]},archive:{academic_years:[{id:"year",label:"2026/2027",status:"active"}],academic_periods:[{id:period,academic_year_id:"year",term_code:"first",status:"awaiting_results"}],academic_subjects:[{id:"sport",name:"الرياضة",is_active:true}],school_classes:[{name:"1/9"},{name:"2/9"},{name:"1/12"}]}};
  else if(p.action==="component_mastery")result={mastery:{tested_count:0,mastered_count:0,mastery_pct:null,groups:[],saved_groups:[{class_name:"1/9",subject_name:"الرياضة"}]}};
  else if(p.action==="component_marks")result={marks:{rows:[{student_id:1,student_name:"طالب تجريبي",continuous_score:null,final_score:null,full_score:100,total_score:100,final_mastered:null}],sources:[{kind:"full",teachers:["معلم تجريبي"]}]}};
  else if(p.action==="grade_toppers")result={toppers:{unified:true,revision:"rev",status:p.class_name==="1/9"?"ready":"partial",expected_subject_count:1,approved_subject_count:p.class_name==="1/9"?1:0,ranked_student_count:1,rankings:p.class_name==="1/9"?[{student_id:1,student_name:"طالب تجريبي",class_name:"1/9",rank:1,total_score:100,max_total_score:100,percentage:100}]:[]}};
  await route.fulfill({status:200,headers,body:JSON.stringify(result)});
 });
 await page.goto(origin+"/academic-performance/academic-performance.html");
 await expect(page.locator("#componentLiveMarks")).toContainText("طالب تجريبي");
 await expect(page.locator("#componentLiveMarks")).toContainText("100");
 await expect(page.locator("#componentLiveMarks")).toContainText("لا ينطبق");
 await expect(page.locator("#topperClass")).toBeVisible();
 await page.locator("#topperClass").selectOption("1/9");
 await page.locator("#loadGradeToppers").click();
 await expect(page.locator("#gradeToppersTable")).toContainText("طالب تجريبي");
 expect(calls.filter(c=>c.action==="grade_toppers").at(-1)).toMatchObject({class_name:"1/9",grade:9,unified:true});
 await page.locator("#topperClass").selectOption("");
 await page.locator("#loadGradeToppers").click();
 await expect(page.locator("#gradeToppersResults")).toBeHidden();
 await expect(page.locator("#gradeToppersProgress")).toBeVisible();
 await expect(page.locator("#componentArchivePanel")).toBeHidden();
});
