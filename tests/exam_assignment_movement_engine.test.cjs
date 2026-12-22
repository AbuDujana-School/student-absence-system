const assert = require("node:assert/strict");
const Engine = require("../exam-command-movement-engine.js");

const mk = (seatId, assignedTeacherId, extra = {}) => ({
  seatId, type: "committee", stageId: "grade9", scope: "core-9-11",
  date: "2026/12/20", periodId: "1", startMin: 480, endMin: 600,
  committeeId: "paper-a", subject: "اللغة العربية",
  assignedTeacherId, note: { immutable: true }, ...extra
});
const valid = () => true;

{
  const seats=[mk("a","t1"),mk("b","t2"),mk("unrelated","t3")];
  const moved=Engine.apply({seats,command:{type:"SWAP",operationId:"undo-swap",
    seatIds:["a","b"],authorizedSeatIds:["a","b"]},validateAssignment:valid});
  assert.equal(moved.ok,true);
  const undone=Engine.undo({seats:moved.seats,command:{
    type:"UNDO",operationId:"undo-swap-1",inverseOf:"undo-swap",
    deltas:moved.deltas,authorizedSeatIds:["a","b"]
  },validateAssignment:valid});
  assert.equal(undone.ok,true);
  assert.deepEqual(undone.seats.map(x=>x.assignedTeacherId),["t1","t2","t3"]);
  assert.deepEqual(undone.changedSeatIds,["a","b"]);
  assert.equal(undone.audit.inverseOf,"undo-swap");
}

{
  const seats=[mk("a","t1"),mk("b","t2"),mk("unrelated","t3")];
  const moved=Engine.apply({seats,command:{type:"SWAP",operationId:"stale-undo",
    seatIds:["a","b"],authorizedSeatIds:["a","b"]},validateAssignment:valid});
  assert.equal(moved.ok,true);
  const newer=moved.seats.map(seat=>seat.seatId==="unrelated"?{...seat,assignedTeacherId:"t4"}:seat);
  const undone=Engine.undo({seats:newer,command:{
    operationId:"undo-stale",inverseOf:"stale-undo",deltas:moved.deltas,
    authorizedSeatIds:["a","b"]
  },validateAssignment:valid});
  assert.equal(undone.ok,true,"an unrelated seat change must not block targeted undo");
  const changed=moved.seats.map(seat=>seat.seatId==="a"?{...seat,assignedTeacherId:"new-teacher"}:seat);
  const blocked=Engine.undo({seats:changed,command:{
    operationId:"undo-stale-seat",inverseOf:"stale-undo",deltas:moved.deltas,
    authorizedSeatIds:["a","b"]
  },validateAssignment:valid});
  assert.equal(blocked.ok,false);
  assert.equal(blocked.code,"undo-stale-seat");
}

{
  const seats=[mk("a","t1"),mk("b","t2"),mk("unrelated","t3")];
  const moved=Engine.apply({seats,command:{type:"SWAP",operationId:"scope-undo",
    seatIds:["a","b"],authorizedSeatIds:["a","b"]},validateAssignment:valid});
  const blocked=Engine.undo({seats:moved.seats,command:{
    operationId:"undo-scope",inverseOf:"scope-undo",deltas:moved.deltas,
    authorizedSeatIds:["a","b","unrelated"]
  },validateAssignment:valid});
  assert.equal(blocked.ok,false);
  assert.equal(blocked.code,"unauthorized-seat-delta");
}

{
  const seats = [mk("a","t1"),mk("b","t2")];
  const result = Engine.apply({seats,command:{type:"SWAP",operationId:"swap-1",seatIds:["a","b"],authorizedSeatIds:["a","b"]},validateAssignment:valid});
  assert.equal(result.ok,true);
  assert.deepEqual(result.changedSeatIds,["a","b"]);
  assert.deepEqual(result.seats.map(x=>x.assignedTeacherId),["t2","t1"]);
  assert.deepEqual(result.seats.map(x=>x.note),[{immutable:true},{immutable:true}]);
  assert.deepEqual(seats.map(x=>x.assignedTeacherId),["t1","t2"],"input seats remain untouched");
}

{
  const seats=[mk("a","t1"),mk("b","t2")];
  const result=Engine.apply({seats,command:{type:"MOVE",operationId:"move-missing",fromSeatId:"a",toSeatId:"b",authorizedSeatIds:["a","b"]},validateAssignment:valid});
  assert.equal(result.ok,false);
  assert.equal(result.code,"displaced-destination-required");
  assert.deepEqual(seats.map(x=>x.assignedTeacherId),["t1","t2"]);
}

{
  const seats=[mk("a","t1"),mk("b","t2")];
  const result=Engine.apply({seats,command:{type:"MOVE",operationId:"move-source",fromSeatId:"a",toSeatId:"b",displacedDestination:{kind:"source-seat"},authorizedSeatIds:["a","b"]},validateAssignment:valid});
  assert.equal(result.ok,true);
  assert.deepEqual(result.seats.map(x=>x.assignedTeacherId),["t2","t1"]);
}

{
  const seats=[mk("a","t1"),mk("b","t2"),{
    seatId:"r1",type:"reserve",stageId:"grade9",scope:"core-9-11",
    date:"2026/12/20",periodId:"1",assignedTeacherId:""
  }];
  const result=Engine.apply({seats,command:{type:"MOVE",operationId:"move-reserve",fromSeatId:"a",toSeatId:"b",displacedDestination:{kind:"seat",seatId:"r1"},authorizedSeatIds:["a","b","r1"]},validateAssignment:valid});
  assert.equal(result.ok,true);
  assert.deepEqual(result.seats.map(x=>x.assignedTeacherId),["","t1","t2"]);
}

{
  const seats=[mk("a","t1"),mk("b","t2")];
  const result=Engine.apply({seats,command:{type:"MOVE",operationId:"move-hold",fromSeatId:"a",toSeatId:"b",displacedDestination:{kind:"hold",holdId:"hold-1"},authorizedSeatIds:["a","b"]},validateAssignment:valid});
  assert.equal(result.ok,true);
  assert.deepEqual(result.seats.map(x=>x.assignedTeacherId),["","t1"]);
  assert.deepEqual(result.holdDelta,{holdId:"hold-1",teacherId:"t2",fromSeatId:"b",operationId:"move-hold"});
}

{
  for (const size of [3,5]) {
    const seats=Array.from({length:size},(_,i)=>mk("seat-"+i,"teacher-"+i,{committeeId:"committee-"+i,subject:"مادة "+i}));
    const before=seats.map(x=>JSON.stringify(Object.fromEntries(Object.entries(x).filter(([key])=>key!=="assignedTeacherId"))));
    const ids=seats.map(x=>x.seatId);
    const result=Engine.apply({seats,command:{type:"ROTATE",operationId:"rotate-"+size,seatIds:ids,authorizedSeatIds:ids},validateAssignment:valid});
    assert.equal(result.ok,true);
    assert.deepEqual(result.seats.map(x=>x.assignedTeacherId),
      Array.from({length:size},(_,i)=>"teacher-"+((i+size-1)%size)));
    assert.deepEqual(result.seats.map(x=>JSON.stringify(Object.fromEntries(Object.entries(x).filter(([key])=>key!=="assignedTeacherId")))),before);
    assert.deepEqual(result.changedSeatIds.sort(),ids.slice().sort());
  }
}

{
  const seats=[mk("a","t1"),mk("b","t2",{stageId:"grade12"})];
  const result=Engine.apply({seats,command:{type:"SWAP",operationId:"grade12",seatIds:["a","b"],authorizedSeatIds:["a","b"]},validateAssignment:valid});
  assert.equal(result.ok,false);
  assert.equal(result.code,"grade12-boundary");
}

{
  const seats=[mk("a","t1",{type:"correction",taskType:"correction"}),mk("b","t2")];
  const result=Engine.apply({seats,command:{type:"SWAP",operationId:"correction",seatIds:["a","b"],authorizedSeatIds:["a","b"]},validateAssignment:valid});
  assert.equal(result.ok,false);
  assert.equal(result.code,"correction-cohort");
}

{
  const seats=[mk("a","t1"),mk("b","t2")];
  const result=Engine.apply({seats,command:{type:"SWAP",operationId:"out-of-scope",seatIds:["a","b"],authorizedSeatIds:["a","b","unrelated"]},validateAssignment:valid});
  assert.equal(result.ok,false);
  assert.equal(result.code,"unauthorized-seat-delta");
}

{
  const seats=[mk("a","t1"),mk("b","t2")];
  const result=Engine.apply({seats,command:{type:"SWAP",operationId:"not-eligible",seatIds:["a","b"],authorizedSeatIds:["a","b"]},validateAssignment:({teacherId})=>teacherId==="t1"?true:{ok:false,reason:"غير متاح بسبب التصحيح"}});
  assert.equal(result.ok,false);
  assert.equal(result.code,"assignment-ineligible");
  assert.deepEqual(seats.map(x=>x.assignedTeacherId),["t1","t2"]);
}

{
  const seats=[mk("a","t1"),mk("b","t2")];
  const result=Engine.apply({seats,command:{type:"ROTATE",operationId:"rotate-duplicate",seatIds:["a","b","a"],authorizedSeatIds:["a","b"]},validateAssignment:valid});
  assert.equal(result.ok,false);
  assert.equal(result.code,"invalid-rotation");
}

{
  const seats=[mk("a","t1"),mk("b","t2")];
  assert.equal(Engine.buildCommitteeSeatId("g9_1_c1","inv1"),"committee:g9_1_c1:inv1");
  assert.equal(Engine.isCoreCommittee(seats[0]),true);
}


{
  const seats=[mk("committee-a","teacher-a"),{
    seatId:"floor-b",type:"floor-monitor",stageId:"grade9",scope:"core-9-11",
    date:"2026/12/20",periodId:"1",assignedTeacherId:"teacher-b"
  }];
  const result=Engine.apply({seats,command:{type:"SWAP",operationId:"committee-floor-swap",seatIds:["committee-a","floor-b"],authorizedSeatIds:["committee-a","floor-b"]},validateAssignment:valid});
  assert.equal(result.ok,true,"committee and floor-monitor seats can swap only after task eligibility validation");
  assert.deepEqual(result.seats.map(x=>x.assignedTeacherId),["teacher-b","teacher-a"]);
}

{
  const seats=[mk("a","t1"),mk("b","t2")];
  const command={type:"MOVE",operationId:"immutable-command",fromSeatId:"a",toSeatId:"b",
    displacedDestination:{kind:"hold",holdId:"hold-safe"},authorizedSeatIds:["a","b"]};
  const before=structuredClone(command);
  Engine.apply({seats,command,validateAssignment:valid});
  assert.deepEqual(command,before,"movement engine must not mutate the submitted command");
}

{
  const seats=[mk("a","t1"),mk("b","t2"),{
    seatId:"r1",type:"reserve",stageId:"grade9",scope:"core-9-11",date:"2026/12/20",
    periodId:"1",assignedTeacherId:"t3"
  }];
  const result=Engine.apply({seats,command:{type:"MOVE",operationId:"occupied-displaced-seat",fromSeatId:"a",toSeatId:"b",
    displacedDestination:{kind:"seat",seatId:"r1"},authorizedSeatIds:["a","b","r1"]},validateAssignment:valid});
  assert.equal(result.ok,false);
  assert.equal(result.code,"displaced-seat-occupied");
}

console.log("Exam Assignment Movement Engine structural contract tests passed.");
