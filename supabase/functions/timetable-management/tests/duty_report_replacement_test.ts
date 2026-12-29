import { parseDutyReplacement, dutyReplacementRows } from "../duty_report_replacement.ts";
import { canUseTimetableAction, canReviewDutyReports } from "../session_auth.ts";
function assert(x:unknown,msg="assertion failed"): asserts x { if (!x) throw new Error(msg); }
const requestId="00000000-0000-0000-0000-000000000001";
Deno.test("replacement payload rejects duplicate classes, malformed expected records and forged scope fields",()=>{
  const valid={requestId,classNames:["1/9"],expected:[{id:"old",class_name:"2/9",status:"pending"}],reportedBy:"forged"};
  const parsed=parseDutyReplacement(valid);
  assert(parsed && !("reportedBy" in parsed));
  assert(!parseDutyReplacement({...valid,classNames:["1/9","1/9"]}));
  assert(!parseDutyReplacement({...valid,classNames:["__CLEAN__"]}));
  assert(!parseDutyReplacement({...valid,expected:[...valid.expected,...valid.expected]}));
  assert(!parseDutyReplacement({...valid,requestId:"invalid"}));
  assert(parseDutyReplacement({...valid,classNames:[],expected:[]}));
});
Deno.test("server derives target from verified context, not caller, including ambiguity",()=>{
  const result=dutyReplacementRows(["1/9","2/9","3/9"],[
    {className:"1/9",lessons:[{teacherName:"Teacher A",subject:"Math",substituteNames:[]}]},
    {className:"2/9",lessons:[{teacherName:"Teacher A",subject:"Math",substituteNames:[]},{teacherName:"Teacher B",subject:"English",substituteNames:[]}]}
  ]);
  assert(result[0].teacher_name==="Teacher A" && result[0].subject==="Math");
  assert(result[1].teacher_name==="" && result[2].teacher_name==="");
});
Deno.test("duty-only permission grants only narrow report route, not reserve management",()=>{
  assert(canUseTimetableAction("teacher","timetable_duty_report_replace_v1",false,false,false,false,true));
  assert(!canUseTimetableAction("teacher","timetable_substitution_save",false,false,false,false,true));
  assert(!canUseTimetableAction("teacher","timetable_duty_report_replace_v1",true,false,false,false,false));
});

Deno.test("review grant is independent from daily reporting and respects additional admin override",()=>{
  assert(canReviewDutyReports("admin",{}));
  assert(canReviewDutyReports("custom",{dutyManagement:true}));
  assert(!canReviewDutyReports("teacher",{duty:true}));
  assert(!canReviewDutyReports("teacher",{additionalAdmin:true,dutyManagement:true,additionalAdminOverrides:{dutyManagement:false}}));
  assert(canReviewDutyReports("teacher",{additionalAdmin:true,additionalAdminOverrides:{dutyManagement:true}}));
});
