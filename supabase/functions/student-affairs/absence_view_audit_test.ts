import assert from "node:assert/strict";
import { recordAbsenceReportViewOnce } from "./absence_view_audit.ts";
const event = {session_hash:"a".repeat(64),actor_type:"teacher",actor_name:"synthetic-teacher",metadata:{source:"absence_report_selection",audit_version:3}};
Deno.test("first and duplicate absence report views both succeed via exactly one RPC", async () => {
  for (const data of [true,false]) {
    const calls: any[] = [];
    const db = {rpc: async (...args: any[]) => {calls.push(args);return {data,error:null};}};
    assert.deepEqual(await recordAbsenceReportViewOnce(db,event),{error:null});
    assert.deepEqual(calls,[["record_absence_report_view_once",{p_session_hash:event.session_hash,p_actor_type:event.actor_type,p_actor_name:event.actor_name,p_metadata:event.metadata}]]);
  }
});
Deno.test("absence report audit database error or invalid response fails closed without retrying writes", async () => {
  const error = {code:"PGRST202",message:"missing migration"};
  assert.equal((await recordAbsenceReportViewOnce({rpc:async()=>({data:null,error})},event)).error,error);
  assert.ok((await recordAbsenceReportViewOnce({rpc:async()=>({data:null,error:null})},event)).error);
});
