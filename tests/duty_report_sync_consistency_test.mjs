import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
function section(start,end){const a=html.indexOf(start),b=html.indexOf(end,a+start.length);assert.ok(a>=0 && b>a,start);return html.slice(a,b);}
let uuidSerial=0;
function harness(){
 const state={date:"2026-12-07",minutes:490,requests:[],links:[],toasts:[],contextFail:false,contextHook:null,ambiguous:false,failAfterCommit:false,serverRows:[],replays:new Map(),deletes:[]};
 const nodes=new Map();
 function element(){
  const c=new Set(["hidden"]);
  return {children:[],dataset:{},style:{},textContent:"",_html:"",
   get innerHTML(){return this._html},set innerHTML(v){this._html=v;this.children=[]},
   appendChild(e){this.children.push(e)},removeChild(e){this.children.splice(this.children.indexOf(e),1)},
   click(){if(this.href)state.links.push({url:this.href,target:this.target,rel:this.rel});else this.onclick?.()},
   classList:{add(k){c.add(k)},remove(k){c.delete(k)},contains(k){return c.has(k)},toggle(k,v){v?c.add(k):c.delete(k)}}};
 }
 const node=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)};
 const document={getElementById:node,createElement:element,body:element(),querySelectorAll(){return node("dutyClassesPageGrid").children.filter(e=>e.dataset.noTeacher==="true")}};
 const db={teachers:[],classes:["1/10","2/9","1/9"],dutyModule:{subjectDays:{"اللغة الإنجليزية":"الاثنين","الرياضيات":"الأربعاء"},graceMinutes:5,periods:[{start:"08:00",end:"08:45"},...Array.from({length:7},()=>({start:"",end:""}))],records:[]}};
 const code=[
 section("const SCHOOL_DAYS =","const ADMIN_TAB_PERMISSIONS ="),
 section("function dutyDayForDate(","/* ============ DB ============ */"),
 section("function normalizeDutyModule(","/* ============ Durable Offline Storage"),
 section("function isGeneralAdminUser(","// Reserve management"),
 section("const UNIFIED_PERIOD_GRADIENT =","async function sha256Hex"),
 section("function getSchoolClassOrderParts(","const SA_ATTENDANCE_STATUS"),
 section("function canManageDuty(","async function copyLastDutyMessage"),
 section("function renderDutyTodayRecords()","function initDutyAdminPanel()")
 ].join("\n");
 let i=0;
 return new Function("state","db","document","node","uuid",`
 let activeUser=null, selectedDutyPeriod=null, lastDutyMessage="";
 const appAuthSession={token:"synthetic"};const window={crypto:{randomUUID:uuid}};
 const navigator={onLine:true}; let localOnlySession=false,cloudDataLoadState="ready",cloudSaveInProgress=false,cloudRefreshInProgress=false,cloudWritesBlockedByManifestFailure=false;
 const dirtySets={duty_reports:new Set()};
 ${code}
 function refreshMorningAssemblyLatenessCard(){}
 function getOmanLocalDate(){return state.date}
 function omanNowParts(){return {minutes:state.minutes}}
 function getTrustedDate(){return new Date(state.date+"T04:10:00Z")}
 function distronDashboardStagePending(){return false}
 function isAdminAuthorized(){return false}
 function showToast(msg){state.toasts.push(msg)}
 function escapeHtml(s){return String(s)}
 function setTimeout(){}
 function saveToLocalStorageSafe(){return true} async function persistOfflineState(){return true} function getPendingDeletes(){return state.deletes} function setPendingDeletes(v){state.deletes=v;return true} function renderDutyAdminReview(){}
 function queueCloudDelete(){throw new Error("Unexpected delete")}
 function readAppAuthToken(){return "synthetic"}
 async function appAuthRequest(payload){
  state.requests.push(payload);
  if(payload.action==="timetable_duty_report_replace_v1"){
   state.contextHook?.();
   if(state.contextFail) throw Object.assign(new Error("denied"),{status:403});
   const classes=payload.classNames.map(className=>({className,lessons:[{teacherName:"معلم تجريبي "+className,subject:"مادة تجريبية",substituteNames:["احتياط تجريبي","احتياط تجريبي"]},...(state.ambiguous?[{teacherName:"Another Synthetic",subject:"Other"}]:[])]}));
   if(state.replays.has(payload.requestId)) return structuredClone(state.replays.get(payload.requestId));
   const scope=r=>r.date_str===payload.date&&r.period===payload.period&&r.reported_by===activeUser.name;
   const prior=state.serverRows.filter(scope);
   const expected=prior.map(r=>({id:r.id,class_name:r.class_name,status:r.status})).sort((a,b)=>a.id.localeCompare(b.id));
   if(JSON.stringify(expected)!==JSON.stringify(payload.expected.slice().sort((a,b)=>a.id.localeCompare(b.id)))) return {ok:false,code:"conflict",rows:structuredClone(prior)};
   const rows=classes.map(c=>({id:prior.find(r=>r.class_name===c.className)?.id||uuid(),date_str:payload.date,day_num:payload.weekday,period:payload.period,class_name:c.className,reported_by:activeUser.name,status:"pending",teacher_name:state.ambiguous?"":c.lessons[0].teacherName,subject:state.ambiguous?"":c.lessons[0].subject}));
   state.serverRows=state.serverRows.filter(r=>!scope(r)).concat(rows);
   const result={ok:true,version:{id:"synthetic"},contextComplete:!state.ambiguous,classes,rows};
   state.replays.set(payload.requestId,structuredClone(result));
   if(state.failAfterCommit){state.failAfterCommit=false;throw Error("connection lost after commit")}
   return structuredClone(result);
  }
  throw new Error("Unanticipated request");
 }
 return {state,db,node,setUser(u){activeUser=u;db.teachers=[u]},refresh:refreshDutyDashboardCard,visible:()=>!node("dutyDashboardCard").classList.contains("hidden"),open:openDutyView,submit:submitDutyReport,message:()=>lastDutyMessage};
 `)(state,db,document,node,()=>`synthetic-${++uuidSerial}`);
}
const teacher=category=>({name:"Synthetic",type:"teacher",permissions:{category}});
test("English Monday and mathematics Wednesday exclusively by configured category across seven days; no requests",()=>{
 for(const [category,day] of [["اللغة الإنجليزية",7],["الرياضيات",9]]){
  const h=harness();h.setUser(teacher(category));
  for(let d=6;d<=12;d++){h.state.date="2026-12-"+String(d).padStart(2,"0");h.refresh();assert.equal(h.visible(),d===day,category+" "+h.state.date)}
  assert.equal(h.state.requests.length,0);
 }
});
test("Monday English: real rendered period buttons, class selection and deselection, multi-class save and WhatsApp URL",async()=>{
 const h=harness();h.setUser(teacher("اللغة الإنجليزية"));h.refresh();h.open();
 const periods=h.node("dutyPeriodsGrid").children;assert.equal(periods.length,8);assert.equal(periods[0].disabled,false);assert.equal(periods[1].disabled,true);
 periods[0].click();const cards=h.node("dutyClassesPageGrid").children;
 assert.deepEqual(cards.map(x=>x.dataset.className),["1/9","2/9","1/10"]);
 cards[2].click();cards[1].click();cards[0].click();cards[1].click();
 assert.equal(cards[1].dataset.noTeacher,"false");assert.match(h.node("dutySelectionCount").textContent,/^2 /);
 await h.submit();
 assert.deepEqual(h.db.dutyModule.records.map(r=>r.className),["1/9","1/10"]);
 assert.deepEqual(h.db.dutyModule.records.map(r=>r.teacherName),["معلم تجريبي 1/9","معلم تجريبي 1/10"]);
 assert.ok(h.db.dutyModule.records.every(r=>r.subject==="مادة تجريبية"));
 assert.equal(h.state.requests.filter(r=>r.action==="timetable_duty_report_replace_v1").length,1);
 const ctx=h.state.requests.find(x=>x.action==="timetable_duty_report_replace_v1");
 assert.deepEqual(ctx.classNames,["1/9","1/10"]);assert.equal(ctx.weekday,"الاثنين");assert.equal(ctx.period,1);
 assert.equal(h.state.requests.length,1);
 const u=new URL(h.state.links[0].url);assert.equal(u.origin,"https://wa.me");assert.equal(u.searchParams.get("text"),h.message());
 assert.match(h.message(),/تقرير المناوبة/);assert.match(h.message(),/الاثنين/);assert.match(h.message(),/الحصة الأولى/);
 assert.match(h.message(),/معلم تجريبي 1\/9/);assert.match(h.message(),/معلم تجريبي 1\/10/);assert.doesNotMatch(h.message(),/2\/9/);
 assert.match(h.message(),/مادة تجريبية/);assert.match(h.message(),/الاحتياط/);assert.doesNotMatch(h.message(),/احتياط تجريبي، احتياط تجريبي/);
 assert.equal(h.state.links[0].rel,"noopener noreferrer");
});
test("Wednesday mathematics: no missing teacher confirms clear report via one scoped transaction",async()=>{
 const h=harness();h.state.date="2026-12-09";h.setUser(teacher("الرياضيات"));h.refresh();h.open();h.node("dutyPeriodsGrid").children[0].click();
 await h.submit();assert.equal(h.db.dutyModule.records.length,0);assert.equal(h.state.requests.length,1);
 assert.match(new URL(h.state.links[0].url).searchParams.get("text"),/لا يوجد صف بدون معلم/);
});
test("wrong day cannot access or submit, including after day rollover",async()=>{
 const h=harness();h.setUser(teacher("اللغة الإنجليزية"));h.open();h.node("dutyPeriodsGrid").children[0].click();h.node("dutyClassesPageGrid").children[0].click();
 h.state.date="2026-12-08";h.refresh();assert.equal(h.visible(),false);await h.submit();assert.equal(h.state.requests.length,0);assert.equal(h.state.links.length,0);
});
test("server authorization or context failure never shares or claims a save",async()=>{
 const h=harness();h.state.contextFail=true;h.setUser(teacher("اللغة الإنجليزية"));h.open();h.node("dutyPeriodsGrid").children[0].click();h.node("dutyClassesPageGrid").children[0].click();
 await h.submit();assert.equal(h.db.dutyModule.records.length,0);assert.equal(h.state.links.length,0);assert.equal(h.state.requests.length,1);
});

test("ambiguous timetable never falsely attributes a single teacher",async()=>{
 const h=harness();h.state.ambiguous=true;h.setUser(teacher("اللغة الإنجليزية"));h.open();h.node("dutyPeriodsGrid").children[0].click();h.node("dutyClassesPageGrid").children[0].click();
 await h.submit();assert.equal(h.db.dutyModule.records.length,1);assert.equal(h.db.dutyModule.records[0].teacherName,"");assert.match(h.message(),/Another Synthetic/);
});
test("committed response retains original report date even if day changes while awaiting response",async()=>{
 const h=harness();h.state.contextHook=()=>{h.state.date="2026-12-08"};h.setUser(teacher("اللغة الإنجليزية"));h.open();h.node("dutyPeriodsGrid").children[0].click();h.node("dutyClassesPageGrid").children[0].click();
 await h.submit();assert.equal(h.db.dutyModule.records[0].date,"2026-12-07");assert.equal(h.state.requests.length,1);assert.match(h.message(),/2026-12-07/);
});
test("visible duty panels rerender after existing hydration, with no query and no settings reset",()=>{
 const events=[], visible=new Set(["adminModal","adminContentSection","sec-duty","dutyView"]);
 const document={getElementById:id=>({classList:{contains:()=>!visible.has(id)}})};
 const run=new Function("document","events",section("function refreshVisibleDutyRecords()","function initDutyAdminPanel()")+`let activeUser={name:"Synthetic"};function renderDutyTodayRecords(){events.push("today")}function renderDutyAdminReview(){events.push("admin")}return refreshVisibleDutyRecords;`)(document,events);
 run();assert.deepEqual(events,["today","admin"]);events.length=0;visible.delete("adminModal");run();assert.deepEqual(events,["today"]);
});
test("double click while timetable context is loading produces one save, one WhatsApp share",async()=>{
 const h=harness();h.setUser(teacher("اللغة الإنجليزية"));h.open();h.node("dutyPeriodsGrid").children[0].click();h.node("dutyClassesPageGrid").children[0].click();
 await Promise.all([h.submit(),h.submit()]);
 assert.equal(h.db.dutyModule.records.length,1);assert.equal(h.state.requests.filter(r=>r.action==="timetable_duty_report_replace_v1").length,1);assert.equal(h.state.links.length,1);
});
test("manual, reconnect and silent sync paths refresh mounted duty views without a new cloud read",()=>{
 const manual=section("function doForceSync()","function updateSyncStatus(");
 assert.match(manual,/loadSystemDataFromCloud\(\)[\s\S]*refreshVisibleDutyRecords\(\)/);
 assert.equal((manual.match(/loadSystemDataFromCloud\(/g)||[]).length,1);
 const silent=section("function refreshCloudDependentViews()","async function refreshCloudDataSilently()");
 assert.match(silent,/refreshVisibleDutyRecords\(\)/);
 assert.doesNotMatch(silent,/appAuthRequest\(|loadSystemDataFromCloud\(/);
});

test("response lost after commit: retry same request ID, one canonical row and one share",async()=>{
 const h=harness();h.setUser(teacher("اللغة الإنجليزية"));h.open();h.node("dutyPeriodsGrid").children[0].click();h.node("dutyClassesPageGrid").children[0].click();
 h.state.failAfterCommit=true;await h.submit();assert.equal(h.state.serverRows.length,1);assert.equal(h.db.dutyModule.records.length,0);assert.equal(h.state.links.length,0);
 await h.submit();assert.equal(h.state.requests[0].requestId,h.state.requests[1].requestId);assert.equal(h.state.serverRows.length,1);assert.equal(h.db.dutyModule.records.length,1);assert.equal(h.state.links.length,1);
});
test("two devices: replacement removes old class, stale device reloads authoritative state without WhatsApp",async()=>{
 const a=harness(), b=harness();for(const h of [a,b]){h.setUser(teacher("اللغة الإنجليزية"));h.open();h.node("dutyPeriodsGrid").children[0].click();}
 a.node("dutyClassesPageGrid").children[0].click();await a.submit();
 b.state.serverRows=structuredClone(a.state.serverRows);b.node("dutyClassesPageGrid").children[1].click();await b.submit();assert.equal(b.state.links.length,0);assert.equal(b.db.dutyModule.records[0].className,"1/9");
 b.node("dutyPeriodsGrid").children[0].click();b.node("dutyClassesPageGrid").children[1].click();await b.submit();assert.equal(b.state.serverRows.length,1);assert.equal(b.state.serverRows[0].class_name,"2/9");assert.equal(b.state.links.length,1);
});
