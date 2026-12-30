import assert from "node:assert/strict";
import { fetchAttendanceReportRows } from "./attendance_report_fetch.ts";

function fixture(count: number, cap = 1000, fault?: string) {
  const data = Array.from({length:count},(_,i)=>({
    record_key: String(i).padStart(6,"0"),class_name:"9/1",date_str:"2026-12-01",records:{synthetic:"absent"}
  }));
  const calls: any[] = [];
  const db = {from(table:string) {
    assert.equal(table,"attendance");
    let cursor: string | null = null, exact = false, limit=0;
    const query = {
      select(_fields:string, options?:any){exact=options?.count==="exact";return query;},
      in(field:string, values:string[]){assert.equal(field,"class_name");assert.deepEqual(values,["9/1"]);return query;},
      gte(field:string,value:string){assert.equal(field,"date_str");assert.equal(value,"2026-12-01");return query;},
      lte(field:string,value:string){assert.equal(field,"date_str");assert.equal(value,"2026-12-31");return query;},
      order(field:string, options:any){assert.equal(field,"record_key");assert.equal(options.ascending,true);return query;},
      limit(n:number){limit=n;return query;},
      gt(field:string,value:string){assert.equal(field,"record_key");cursor=value;return query;},
      then(resolve:any){
        calls.push({cursor,exact,limit});
        let page=data.filter(row=>cursor===null||row.record_key>cursor).slice(0,Math.min(cap,limit));
        if(fault==="missing"&&cursor!==null)page=[];
        if(fault==="scope"&&page.length)page=[{...page[0],class_name:"10/1"},...page.slice(1)];
        if(fault==="duplicate"&&cursor!==null)page=[data[0],...page];
        resolve({data:page,error:fault==="error"&&cursor!==null?new Error("network"):null,count:exact?(fault==="count-null"?null:fault==="count-invalid"?-1:fault==="count-excess"?60001:count):null});
      }
    };return query;
  }};
  return {db,calls,data};
}
const run=(db:any)=>fetchAttendanceReportRows(db,["9/1"],"2026-12-01","2026-12-31");
Deno.test("small and empty reports require one scoped request", async()=>{
  for(const n of [0,15,1000]){const f=fixture(n);const r=await run(f.db);assert.equal(r.error,null);assert.equal(r.data.length,n);assert.equal(f.calls.length,1);}
});
Deno.test("attendance report returns all 5501 rows even below the requested server page cap",async()=>{
  const f=fixture(5501,700);const r=await run(f.db);assert.equal(r.error,null);assert.deepEqual(r.data,f.data);assert.equal(f.calls.length,8);
  assert.equal(f.calls.filter(c=>c.exact).length,1);
});
Deno.test("incomplete, unauthorized, duplicate or errored pages never return a partial report",async()=>{
  for(const fault of ["missing","scope","duplicate","error"]){const f=fixture(1200,1000,fault);const r=await run(f.db);assert.ok(r.error);assert.deepEqual(r.data,[]);}
});
Deno.test("empty authorized scope performs no reads",async()=>{
  const f=fixture(10);assert.deepEqual(await fetchAttendanceReportRows(f.db,[],"2026-12-01","2026-12-31"),{data:[],error:null});assert.equal(f.calls.length,0);
});

Deno.test("missing, negative, or excessive exact counts fail closed before pagination", async () => {
  for (const fault of ["count-null", "count-invalid", "count-excess"]) {
    const f = fixture(10, 1000, fault);
    const result = await run(f.db);
    assert.ok(result.error);
    assert.deepEqual(result.data, []);
    assert.equal(f.calls.length, 1);
  }
});
