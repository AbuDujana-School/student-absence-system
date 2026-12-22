(function(root,factory){
  const api=factory();
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  if(root)root.ExamAssignmentMovementEngine=api;
})(typeof window!=="undefined"?window:(typeof globalThis!=="undefined"?globalThis:null),function(){
  "use strict";

  const SLOT_NAMES=["inv1","inv2"];
  const CORE_STAGES=new Set(["grade9","grade10","grade11","9","10","11"]);
  const GRADE12_STAGES=new Set(["grade12","12","الثاني عشر","ثاني عشر","الصف الثاني عشر","12th"]);
  const TYPE_ALIASES={
    committee:new Set(["committee","committee-monitor","invigilator"]),
    reserve:new Set(["reserve","standby"]),
    floor:new Set(["floor","floor-monitor"]),
    correction:new Set(["correction","grading-release","grading"])
  };

  function text(value){return String(value==null?"":value).trim();}
  function normalizeType(value){
    const key=text(value).toLowerCase();
    for(const pair of Object.entries(TYPE_ALIASES))if(pair[1].has(key))return pair[0];
    return key;
  }
  function stageOf(seat){
    return text(seat&&(
      seat.stageId||seat.gradeId||seat.gradeKey||seat.grade
    )).toLowerCase();
  }
  function isGrade12(seat){
    const stage=stageOf(seat);
    return GRADE12_STAGES.has(stage)||
      seat?.paid===true||seat?.paidDuty===true||
      normalizeType(seat?.type||seat?.taskType)==="grade12-paid";
  }
  function isCoreCommittee(seat){
    return normalizeType(seat?.type||seat?.taskType)==="committee"&&
      CORE_STAGES.has(stageOf(seat))&&!isGrade12(seat);
  }
  function buildCommitteeSeatId(uid,slot){
    const key=text(uid),position=text(slot);
    if(!key||!SLOT_NAMES.includes(position))throw new TypeError("Invalid committee seat identity");
    return "committee:"+encodeURIComponent(key)+":"+position;
  }
  function resolveSeatId(seat){
    const explicit=text(seat?.seatId);
    if(explicit)return explicit;
    if(text(seat?.uid)&&SLOT_NAMES.includes(text(seat?.slot)))
      return buildCommitteeSeatId(seat.uid,seat.slot);
    return "";
  }
  function cloneSeats(seats){
    return seats.map(seat=>Object.assign({},seat,{seatId:resolveSeatId(seat)}));
  }
  function indexSeats(seats){
    if(!Array.isArray(seats)||!seats.length)throw new TypeError("Seat catalog is empty");
    const rows=cloneSeats(seats),map=new Map();
    rows.forEach(seat=>{
      if(!seat.seatId)throw new TypeError("Every seat must have a stable seatId");
      if(map.has(seat.seatId))throw new TypeError("Duplicate seatId: "+seat.seatId);
      map.set(seat.seatId,seat);
    });
    return {rows,map};
  }
  function sameArraySet(left,right){
    if(left.length!==right.length)return false;
    const a=new Set(left),b=new Set(right);
    return a.size===left.length&&b.size===right.length&&left.every(value=>b.has(value));
  }
  function immutableSignature(seat){
    const copy={};
    Object.keys(seat).sort().forEach(key=>{
      if(key!=="assignedTeacherId")copy[key]=seat[key];
    });
    return JSON.stringify(copy);
  }
  function failure(code,reason){
    return {ok:false,code,reason};
  }
  function taskCompatibility(source,target){
    if(!source||!target)return failure("seat-not-found","المقعد المصدر أو الهدف غير موجود.");
    if(isGrade12(source)||isGrade12(target))
      return failure("grade12-boundary","تكليفات الصف 12 المدفوعة منفصلة ولا تقبل النقل أو التبديل مع الصفوف 9–11.");
    const a=normalizeType(source.type||source.taskType);
    const b=normalizeType(target.type||target.taskType);
    if(a==="correction"||b==="correction")
      return failure("correction-cohort","التصحيح وحدة جماعية؛ يمنع تغيير معلم منفرد من مجموعة التصحيح.");
    const allowed=(a==="committee"&&b==="committee"&&isCoreCommittee(source)&&isCoreCommittee(target))||
      ((a==="committee"&&["reserve","floor"].includes(b))||
       (b==="committee"&&["reserve","floor"].includes(a)));
    if(!allowed)
      return failure("task-type-incompatible","نوعا التكليف لا يسمحان بهذه الحركة وفق مصفوفة التوافق.");
    if(a==="committee"&&b==="committee"&&
       (!CORE_STAGES.has(stageOf(source))||!CORE_STAGES.has(stageOf(target))))
      return failure("core-stage-only","المحرك الحالي يقبل لجان الصفوف 9–11 فقط.");
    const sourceScope=text(source.scope||source.programScope||"core-9-11");
    const targetScope=text(target.scope||target.programScope||"core-9-11");
    if(sourceScope!==targetScope)
      return failure("scope-mismatch","لا يمكن خلط نطاقي التكليف في حركة واحدة.");
    return {ok:true};
  }
  function validateAssignment(teacherId,seat,previousTeacherId,command,options){
    if(!teacherId)return {ok:true};
    if(typeof options.validateAssignment!=="function")
      return failure("validator-required","يجب تشغيل مدقق أهلية المعلم والتعارضات قبل تطبيق الحركة.");
    const result=options.validateAssignment({
      teacherId:String(teacherId),seat,
      previousTeacherId:previousTeacherId==null?"":String(previousTeacherId),
      operationType:command.type,operationId:command.operationId
    });
    if(result===true||result==null)return {ok:true};
    if(result===false)return failure("assignment-ineligible","المعلم غير مؤهل للمقعد الهدف.");
    if(typeof result==="string")return failure("assignment-ineligible",result);
    if(result&&result.ok===true)return {ok:true};
    return failure(result?.code||"assignment-ineligible",result?.reason||"فشل فحص أهلية المعلم للمقعد الهدف.");
  }
  function apply(options){
    options=options||{};
    const command=options.command||{};
    const type=text(command.type).toUpperCase();
    const operationId=text(command.operationId);
    if(!operationId)return failure("operation-id-required","معرّف العملية مطلوب.");
    let indexed;
    try{indexed=indexSeats(options.seats||[]);}catch(error){return failure("invalid-seat-catalog",error.message);}
    const seats=indexed.rows,map=indexed.map;
    const authorized=Array.isArray(command.authorizedSeatIds)?command.authorizedSeatIds.map(text):[];
    if(!authorized.length||authorized.some(value=>!value)||new Set(authorized).size!==authorized.length)
      return failure("invalid-authorized-scope","قائمة المقاعد المصرّح بها فارغة أو تحتوي تكراراً.");
    const get=id=>map.get(text(id));
    const originalById=new Map(seats.map(seat=>[seat.seatId,seat]));
    const nextById=new Map(seats.map(seat=>[seat.seatId,Object.assign({},seat)]));
    const plannedIds=[];
    let holdDelta=null;
    const assign=(seatId,teacherId)=>{
      const seat=nextById.get(seatId);
      if(!seat)return failure("seat-not-found","المقعد غير موجود: "+seatId);
      seat.assignedTeacherId=teacherId==null?"":String(teacherId);
      plannedIds.push(seatId);
      return {ok:true};
    };
    const requirePair=(a,b)=>{
      const first=get(a),second=get(b);
      const check=taskCompatibility(first,second);
      if(!check.ok)return check;
      return {ok:true,first,second};
    };

    if(type==="SWAP"){
      const ids=Array.isArray(command.seatIds)?command.seatIds.map(text):[];
      if(ids.length!==2||ids[0]===ids[1])return failure("invalid-swap","SWAP يتطلب مقعدين مختلفين فقط.");
      const pair=requirePair(ids[0],ids[1]);
      if(!pair.ok)return pair;
      const a=pair.first,b=pair.second;
      const teacherA=text(a.assignedTeacherId),teacherB=text(b.assignedTeacherId);
      if(!teacherA||!teacherB)return failure("swap-needs-two-teachers","SWAP يتطلب مقعدين مشغولين.");
      assign(ids[0],teacherB);assign(ids[1],teacherA);
    }else if(type==="MOVE"){
      const fromId=text(command.fromSeatId),toId=text(command.toSeatId);
      if(!fromId||!toId||fromId===toId)return failure("invalid-move","MOVE يتطلب مقعد مصدر وهدف مختلفين.");
      const pair=requirePair(fromId,toId);
      if(!pair.ok)return pair;
      const source=pair.first,target=pair.second;
      const moving=text(source.assignedTeacherId),displaced=text(target.assignedTeacherId);
      if(!moving)return failure("move-source-empty","مقعد المصدر لا يحتوي معلماً.");
      if(!displaced){
        if(command.displacedDestination)return failure("unexpected-displacement-destination","الهدف شاغر ولا يحتاج وجهة للمعلم المزاح.");
        assign(fromId,"");assign(toId,moving);
      }else{
        const destination=command.displacedDestination;
        if(!destination||!["source-seat","seat","hold"].includes(text(destination.kind)))
          return failure("displaced-destination-required","المقعد الهدف مشغول؛ اختر صراحةً وجهة المعلم المزاح.");
        assign(fromId,"");assign(toId,moving);
        if(destination.kind==="source-seat"){
          assign(fromId,displaced);
        }else if(destination.kind==="seat"){
          const destinationId=text(destination.seatId);
          if(!destinationId||destinationId===fromId||destinationId===toId)
            return failure("invalid-displaced-seat","حدد مقعداً ثالثاً صالحاً لوجهة المعلم المزاح.");
          if(!authorized.includes(destinationId))
            return failure("unauthorized-seat","مقعد وجهة المعلم المزاح غير مصرح به.");
          const spare=get(destinationId);
          if(!spare)return failure("seat-not-found","مقعد وجهة المعلم المزاح غير موجود.");
          if(text(spare.assignedTeacherId))return failure("displaced-seat-occupied","مقعد وجهة المعلم المزاح مشغول.");
          const check=taskCompatibility(target,spare);
          if(!check.ok)return check;
          const eligible=validateAssignment(displaced,spare,"",command,options);
          if(!eligible.ok)return eligible;
          assign(destinationId,displaced);
        }else{
          const holdId=text(destination.holdId);
          if(!holdId)return failure("hold-id-required","الحفظ المؤقت يتطلب معرّف وجهة صريحاً.");
          holdDelta={holdId,teacherId:displaced,fromSeatId:toId,operationId};
        }
      }
    }else if(type==="ROTATE"){
      const ids=Array.isArray(command.seatIds)?command.seatIds.map(text):[];
      if(ids.length<3||new Set(ids).size!==ids.length)
        return failure("invalid-rotation","ROTATE يتطلب ثلاثة مقاعد مختلفة على الأقل.");
      const cycle=ids.map(get);
      if(cycle.some(seat=>!seat))return failure("seat-not-found","أحد مقاعد التدوير غير موجود.");
      if(cycle.some(seat=>!text(seat.assignedTeacherId)))
        return failure("rotation-needs-occupied-seats","كل مقاعد التدوير يجب أن تكون مشغولة.");
      for(let i=0;i<cycle.length;i++){
        const source=cycle[i],target=cycle[(i+1)%cycle.length];
        const check=taskCompatibility(source,target);
        if(!check.ok)return check;
      }
      for(let i=0;i<cycle.length;i++)
        assign(ids[(i+1)%cycle.length],text(cycle[i].assignedTeacherId));
    }else{
      return failure("unknown-operation","نوع الحركة غير مدعوم.");
    }

    const nextSeats=seats.map(seat=>nextById.get(seat.seatId));
    const deltas=[];
    nextSeats.forEach(after=>{
      const before=originalById.get(after.seatId);
      if(text(before.assignedTeacherId)!==text(after.assignedTeacherId)){
        if(immutableSignature(before)!==immutableSignature(after))
          throw new Error("Movement engine attempted to change immutable seat data.");
        deltas.push({
          seatId:after.seatId,
          beforeTeacherId:text(before.assignedTeacherId),
          afterTeacherId:text(after.assignedTeacherId)
        });
      }
    });
    const changedIds=deltas.map(delta=>delta.seatId);
    const requiredScope=[...new Set(plannedIds)];
    if(!sameArraySet(changedIds,requiredScope))
      return failure("unexpected-seat-delta","خريطة التغييرات الفعلية لا تطابق المقاعد المقصودة؛ رُفضت العملية.");
    if(!sameArraySet(changedIds,authorized))
      return failure("unauthorized-seat-delta","قائمة المقاعد المصرح بها لا تطابق المقاعد التي غيّرتها العملية.");
    const postChecks=new Set();
    for(const delta of deltas){
      const seat=nextById.get(delta.seatId);
      if(!seat.assignedTeacherId)continue;
      const validation=validateAssignment(seat.assignedTeacherId,seat,delta.beforeTeacherId,command,options);
      if(!validation.ok)return validation;
      const uniqueKey=seat.seatId+"|"+seat.assignedTeacherId;
      if(postChecks.has(uniqueKey))return failure("duplicate-seat-assignment","تكرر المعلم نفسه في المقعد ذاته.");
      postChecks.add(uniqueKey);
    }
    const audit={
      operationId,
      type,
      seatIds:changedIds.slice(),
      changes:deltas.map(delta=>Object.assign({},delta))
    };
    return {ok:true,operationId,type,seats:nextSeats,changedSeatIds:changedIds,
      authorizedSeatIds:authorized.slice(),deltas,holdDelta,holdDeltas:holdDelta?[holdDelta]:[],audit};
  }

  function undo(options){
    options=options||{};
    const command=options.command||{};
    const operationId=text(command.operationId);
    if(!operationId)return failure("operation-id-required","معرّف عملية التراجع مطلوب.");
    const sourceDeltas=Array.isArray(command.deltas)?command.deltas:[];
    const authorized=Array.isArray(command.authorizedSeatIds)?command.authorizedSeatIds.map(text):[];
    if(!sourceDeltas.length||!authorized.length||new Set(authorized).size!==authorized.length||
       sourceDeltas.some(delta=>!delta||!text(delta.seatId))){
      return failure("invalid-undo-deltas","بيانات فروقات التراجع أو نطاق المقاعد غير صالحة.");
    }
    const ids=sourceDeltas.map(delta=>text(delta.seatId));
    if(new Set(ids).size!==ids.length||!sameArraySet(ids,authorized))
      return failure("unauthorized-seat-delta","نطاق التراجع يجب أن يساوي المقاعد المتغيرة في العملية الأصلية فقط.");
    let indexed;
    try{indexed=indexSeats(options.seats||[]);}catch(error){return failure("invalid-seat-catalog",error.message);}
    const rows=indexed.rows,before=indexed.map,next=new Map(rows.map(row=>[row.seatId,Object.assign({},row)]));
    for(const delta of sourceDeltas){
      const seat=before.get(text(delta.seatId));
      if(!seat)return failure("seat-not-found","تعذر العثور على مقعد من مقاعد الحركة الأصلية.");
      if(text(seat.assignedTeacherId)!==text(delta.afterTeacherId))
        return failure("undo-stale-seat","تغير أحد المقاعد بعد الحركة الأصلية؛ رُفض التراجع حتى لا يمحو تعديلاً أحدث.");
      if(isGrade12(seat)||normalizeType(seat.type||seat.taskType)==="correction")
        return failure("undo-protected-seat","لا يمكن التراجع عن مقعد تابع للصف 12 أو لمجموعة التصحيح الفردية.");
      next.get(seat.seatId).assignedTeacherId=text(delta.beforeTeacherId);
    }
    const nextSeats=rows.map(row=>next.get(row.seatId));
    const deltas=sourceDeltas.map(delta=>({
      seatId:text(delta.seatId),
      beforeTeacherId:text(delta.afterTeacherId),
      afterTeacherId:text(delta.beforeTeacherId)
    }));
    for(const delta of deltas){
      const original=before.get(delta.seatId),after=next.get(delta.seatId);
      if(immutableSignature(original)!==immutableSignature(after))
        return failure("immutable-seat-changed","التراجع حاول تغيير بيانات ثابتة للمقعد.");
      if(after.assignedTeacherId){
        const result=validateAssignment(after.assignedTeacherId,after,delta.beforeTeacherId,
          {type:"UNDO",operationId,inverseOf:text(command.inverseOf)},options);
        if(!result.ok)return result;
      }
    }
    const holdDeltas=Array.isArray(command.holdDeltas)
      ?command.holdDeltas.filter(Boolean)
      :(command.holdDelta?[command.holdDelta]:[]);
    return {
      ok:true,operationId,type:"UNDO",inverseOf:text(command.inverseOf),
      seats:nextSeats,changedSeatIds:ids.slice(),authorizedSeatIds:authorized.slice(),
      deltas,holdDelta:holdDeltas[0]||null,holdDeltas,
      audit:{operationId,type:"UNDO",inverseOf:text(command.inverseOf),
        seatIds:ids.slice(),changes:deltas.map(delta=>Object.assign({},delta)),
        holdTeacherIds:holdDeltas.map(item=>text(item.teacherId))}
    };
  }
  return Object.freeze({
    version:"1.0.0",
    buildCommitteeSeatId,
    normalizeType,
    isGrade12,
    isCoreCommittee,
    taskCompatibility,
    apply,
    undo
  });
});
