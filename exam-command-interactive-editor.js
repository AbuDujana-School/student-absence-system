(() => {
  'use strict';
  const ROOT_ID = 'edm-interactive-editor';
  let root = null, rowsCache = [], selected = null, storageDay = '', storageFilter = 'available';
  let centerStoragePeriod='';
  let searchQuery = '', history = [], mode = 'hidden', renderBusy = false, dragPayload = null, hasUnsavedChanges = false, editorView = 'board';
  let pendingCrossDayMove = null;
  let centerDark=false,centerBusy=false,centerThemeInitialized=false,centerStats=null,centerXrayId='',centerRedo=[],centerHistoryReplay=false;
  let pendingFreeDayPlan=null;
  let pendingMovementIntent=null, pendingMovementCommand=null;
  let selectedDutySource=null, pendingCrossDutyMovement=null, crossDutyMovementBusy=false;
  let crossDutyRotationMode=false, crossDutyRotationSources=[], pendingCrossDutyRotation=null;
  let movementUndoBusy=false;
  let rotationSeatIds=[];
  let temporaryHoldIds = new Set();
  // Staged committee seats are kept separately from the teacher hold pool.
  // Keys identify a real committee seat; no committee/date data is copied.
  let stagedSeatKeys = new Set();
  const seatKey = (uid,slot) => String(uid||'')+'|'+String(slot||'');
  const parseSeatKey = value => {
    const key=String(value||'');
    const match=key.match(/^(.{1,256})\|(inv1|inv2)$/);
    return match?{uid:match[1],slot:match[2]}:null;
  };
  // Reuse the schedule-derived floor-duty index throughout one editor render.
  // Rebuilding it for every teacher/date badge made a single render quadratic.
  let renderFloorDutyChecker = null;
  let activeRenderContext = null;
  let floorDutyCheckerCache = null;
  let lastValidatedRows = null, lastValidatedResult = null;
  // Snapshot hard violations when an edit workspace opens; draft movements may not be blamed for older, unrelated defects.
  let editBaselineViolationCounts = null;
  let derivedStateDirty = false;
  // Cache drag-target eligibility while a card is moving; clear it as soon as
  // a drag starts/ends or a new render replaces the matrix.
  const dragValidationCache = new Map();
  const handledDragStartEvents = new WeakSet();
  const boundDragDropRoots = new WeakSet();
  let pointerDragState = null;
  // Primary standby reservations must remain available to drag checks after
  // render() clears its temporary context, and across every exam date.
  let standbyBasicByTeacherDateCache = new Map();
  // Reuse the reserve plan across search/filter-only redraws. The key is a
  // content snapshot of every mutable input consumed by StandbyAllocator.
  let standbyPlanCacheKey = '';
  let standbyPlanCacheValue = null;

  const byId = id => document.getElementById(id);
  const esc = value => typeof SecurityUtils !== 'undefined' && SecurityUtils.escapeHtml
    ? SecurityUtils.escapeHtml(String(value == null ? '' : value))
    : String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const dateKey = value => String(value || '').slice(0,10).replace(/-/g,'/');
  const dayNo = value => String(Number(dateKey(value).split('/')[2]) || '');
  const clonePerson = value => value ? { ...value } : null;
  const cloneRows = rows => (Array.isArray(rows) ? rows : []).map(row => {
    const inv1Provided=Object.prototype.hasOwnProperty.call(row,'inv1');
    const inv2Provided=Object.prototype.hasOwnProperty.call(row,'inv2');
    const inv1=inv1Provided?clonePerson(row.inv1):(row.inv1Id?{id:String(row.inv1Id)}:null);
    const inv2=inv2Provided?clonePerson(row.inv2):(row.inv2Id?{id:String(row.inv2Id)}:null);
    return {
      ...row,
      inv1,
      inv2,
      inv1Id:inv1Provided?(inv1?.id?String(inv1.id):null):(row.inv1Id||null),
      inv2Id:inv2Provided?(inv2?.id?String(inv2.id):null):(row.inv2Id||null),
      dashboardManualOverride:row.dashboardManualOverride ? {...row.dashboardManualOverride} : null,
      adminManualDutyOverrideTeacherIds:Array.isArray(row.adminManualDutyOverrideTeacherIds)
        ? row.adminManualDutyOverrideTeacherIds.map(String) : [],
      manualSameDayAssignmentOverrideTeacherIds:Array.isArray(row.manualSameDayAssignmentOverrideTeacherIds)
        ? row.manualSameDayAssignmentOverrideTeacherIds.map(String) : [],
      manualCorrectionAfternoonOverrideTeacherIds:Array.isArray(row.manualCorrectionAfternoonOverrideTeacherIds)
        ? row.manualCorrectionAfternoonOverrideTeacherIds.map(String) : []
    };
  });
  const roster = () => [...(state?.teachers?.omani || []), ...(state?.teachers?.expat || [])].filter(item => item?.id);
  // Match the official actual-hours PDF order: highest workload first, then original directory order.
  const actualHoursForTeacher = (teacher,stats) => {
    const stat=stats?.get(String(teacher?.id||''))||{};
    return (Number(stat.coreHours)||0)+(Number(stat.paidHours)||0);
  };
  const sortTeachersByActualHours = (items,stats) => {
    const sourceOrder=new Map((items||[]).map((teacher,index)=>[String(teacher?.id||''),index]));
    return (items||[]).slice().sort((a,b)=>
      actualHoursForTeacher(b,stats)-actualHoursForTeacher(a,stats)||
      Number(sourceOrder.get(String(a?.id||''))||0)-Number(sourceOrder.get(String(b?.id||''))||0)||
      teacherName(a).localeCompare(teacherName(b),'ar')
    );
  };
  const rosterMap = () => new Map(roster().map(item => [String(item.id),item]));
  const rosterTeacher = id => rosterMap().get(String(id || '')) || null;
  const paid = row => typeof isGrade12CommitteeRecord === 'function'
    ? isGrade12CommitteeRecord(row) : String(row?.stageId || '').toLowerCase()==='grade12';
  const stageKey = row => {
    const id=String(row?.stageId||'');
    if(id==='grade9'||String(row?.grade||'').includes('تاسع'))return 'grade9';
    if(id==='grade10'||String(row?.grade||'').includes('عاشر'))return 'grade10';
    if(id==='grade11'||String(row?.grade||'').includes('حادي'))return 'grade11';
    if(paid(row))return 'grade12';
    return 'unknown';
  };
  const stageName = key => ({grade9:'التاسع',grade10:'العاشر',grade11:'الحادي عشر',grade12:'الثاني عشر المدفوع'}[key]||'غير محدد');
  const requiredSeats = row => {
    const manual=Number(row?.dashboardManualOverride?.requiredMonitorCount);
    return manual===1||manual===2?manual:getRequiredMonitorCount(row);
  };
  const teacherName = teacher => String(teacher?.name||teacher?.id||'معلم غير معروف');
  const teacherNat = teacher => String(teacher?.nat||teacher?.nationality||'').trim();
  const fmtHours = value => {const n=Number(value)||0;return Number.isInteger(n)?String(n):n.toFixed(1);};
  function committeeHours(record) {
    const actual=Number(record?.hours);
    if(Number.isFinite(actual)&&actual>0)return actual;
    const configured=Number(ExamConfig?.HOURS_REPORT_SETTINGS?.defaultCommitteeHours);
    return Number.isFinite(configured)&&configured>0?configured:0;
  }
  const dayNumbers = values => [...new Set((values||[]).map(dayNo).filter(Boolean))].sort((a,b)=>Number(a)-Number(b));
  const getReleaseMap = () => state?.pendingDistributionProposal?.releaseMap || state?.coreReleaseMap || state?.releaseMap || {};

  function currentMode() {
    const active=window.ExamDistributionWorkspace?.activeMode||null;
    if(active==='new'&&state?.pendingDistributionProposal)return 'proposal';
    if(active==='new')return 'new';
    if(active==='edit')return 'edit';
    if(Array.isArray(state?.assignments)&&state.assignments.some(item=>item?.inv1?.id||item?.inv2?.id||item?.inv1Id||item?.inv2Id))return 'official';
    return 'none';
  }
  function sourceRows(which) {
    if(which==='proposal'){
      const p=state.pendingDistributionProposal;
      return [...(p?.committees||[]),...(p?.grade12Committees||[])];
    }
    return Array.isArray(state.assignments)?state.assignments:[];
  }
  function getRows(which, activeCommittees) {
    const byUid=new Map(sourceRows(which).map(row=>[String(row.uid),row]));
    const people=rosterMap();
    const committees=Array.isArray(activeCommittees)?activeCommittees:getActiveCommittees();
    return committees.map(committee=>{
      const saved=byUid.get(String(committee.uid))||{};
      const firstId=saved.inv1?.id||saved.inv1Id||'', secondId=saved.inv2?.id||saved.inv2Id||'';
      return {...saved,...committee,
        inv1:firstId?clonePerson(people.get(String(firstId))||saved.inv1):null,
        inv2:secondId?clonePerson(people.get(String(secondId))||saved.inv2):null,
        dashboardManualOverride:saved.dashboardManualOverride?{...saved.dashboardManualOverride}:null};
    });
  }
  function syncRows(rows,which) {
    const copy=cloneRows(rows);
    if(which==='proposal'){
      const p=state.pendingDistributionProposal;if(!p)return false;
      // Metrics and validation are recalculated once by the scheduled editor render.
      p.committees=copy.filter(row=>!paid(row));p.grade12Committees=copy.filter(paid);return true;
    }
    if(which==='edit'){state.assignments=copy;return true;}
    return false;
  }
  function statsFor(rows) {
    const map=new Map();
    roster().forEach(teacher=>map.set(String(teacher.id),{
      teacher,coreHours:0,paidHours:0,paidCount:0,coreDays:new Set(),paidDays:new Set(),afternoonCount:0,slots:[]
    }));
    rows.forEach(row=>['inv1','inv2'].forEach(slot=>{
      const teacher=row[slot];if(!teacher?.id)return;
      const stat=map.get(String(teacher.id));if(!stat)return;
      const hours=committeeHours(row);
      if(paid(row)){stat.paidHours+=hours;stat.paidCount++;stat.paidDays.add(dateKey(row.date));}
      else{stat.coreHours+=hours;stat.coreDays.add(dateKey(row.date));if(Number(row.startMin)>=600)stat.afternoonCount++;}
      stat.slots.push(row);
    }));
    const specialRows=window.ExamSpecialCommittee?.getPrintRecords?.()||[];
    specialRows.forEach(row=>{
      const stages=Array.isArray(row.stageIds)?row.stageIds.map(String):[];
      const isCore=stages.some(stage=>['grade9','grade10','grade11'].includes(stage));
      const isPaidOnly=!isCore&&stages.includes('grade12');
      if(!isCore&&!isPaidOnly)return;
      ['inv1','inv2'].forEach(slot=>{
        const teacher=row[slot];if(!teacher?.id)return;
        const stat=map.get(String(teacher.id));if(!stat)return;
        const hours=committeeHours(row);
        if(isPaidOnly){stat.paidHours+=hours;stat.paidDays.add(dateKey(row.date));}
        else{stat.coreHours+=hours;stat.coreDays.add(dateKey(row.date));if(Number(row.startMin)>=600)stat.afternoonCount++;}
        stat.slots.push({...row,specialCommittee:true});
      });
    });
    return map;
  }
  function corrections(teacher,rows) {
    // Reuse a teacher's correction dates across all of their rendered seats/cards.
    const id=String(teacher?.id||'');
    if(activeRenderContext?.rows===rows&&id&&activeRenderContext.correctionsByTeacher.has(id))
      return activeRenderContext.correctionsByTeacher.get(id);
    const releaseMap=activeRenderContext?.rows===rows?activeRenderContext.releaseMap:getReleaseMap();
    const dates=activeRenderContext?.rows===rows
      ? activeRenderContext.releaseDates
      : [...new Set(Object.keys(releaseMap||{}).map(dateKey).filter(Boolean))].sort();
    const result=dates.filter(date=>ConstraintValidator.isGradingReleaseDay(teacher,date,releaseMap));
    if(activeRenderContext?.rows===rows&&id)activeRenderContext.correctionsByTeacher.set(id,result);
    return result;
  }
  function floorDates(teacher,rows) {
    // Floor-monitor duties block a whole day. One representative live session
    // per date is enough; the shared indexed checker makes this O(days), not
    // repeated scans of every committee for every teacher card.
    const id=String(teacher?.id||'');
    if(activeRenderContext?.rows===rows&&id&&activeRenderContext.floorDatesByTeacher.has(id))
      return activeRenderContext.floorDatesByTeacher.get(id);
    const dates=activeRenderContext?.rows===rows
      ? activeRenderContext.dateEntries
      : [...new Set(rows.map(row=>dateKey(row.date)).filter(Boolean))].map(date=>[date,rows.find(row=>dateKey(row.date)===date)]);
    const result=dates.filter(([,sample])=>sample&&floorDuty(teacher,sample)).map(([date])=>date);
    if(activeRenderContext?.rows===rows&&id)activeRenderContext.floorDatesByTeacher.set(id,result);
    return result;
  }
  function specialDuties(teacher) {
    const id=String(teacher?.id||'');
    if(!id)return [];
    if(activeRenderContext?.rows&&id)return activeRenderContext.specialDutiesByTeacher.get(id)||[];
    const records=window.ExamSpecialCommittee?.getActiveRecords?.()||[];
    return records.filter(item=>
      String(item.inv1Id||item.inv1?.id||'')===id ||
      String(item.inv2Id||item.inv2?.id||'')===id
    );
  }
  function buildRenderContext(rows) {
    const context={
      rows,roster:roster(),rowsByDate:new Map(),dateEntries:[],
      assignedByTeacherDate:new Map(),assignedCoreAnywhere:new Set(),
      paidTeachers:new Set(),overrideTeachers:new Set(),
      correctionsByTeacher:new Map(),floorDatesByTeacher:new Map(),
      specialDutiesByTeacher:new Map(),specialOverlapByTeacherDate:new Map(),
      metaByTeacher:new Map(),statusByTeacherDate:new Map(),
      releaseMap:getReleaseMap(),releaseDates:[],
      specialRecords:window.ExamSpecialCommittee?.getActiveRecords?.()||[]
    };
    context.releaseDates=[...new Set(Object.keys(context.releaseMap||{}).map(dateKey).filter(Boolean))].sort();
    rows.forEach(row=>{
      const date=dateKey(row.date);
      if(date){if(!context.rowsByDate.has(date))context.rowsByDate.set(date,[]);context.rowsByDate.get(date).push(row);}
      ['inv1','inv2'].forEach(slot=>{
        const id=String(row[slot]?.id||'');if(!id)return;
        if(!paid(row))context.assignedCoreAnywhere.add(id);
        const key=id+'|'+date;
        if(!context.assignedByTeacherDate.has(key))context.assignedByTeacherDate.set(key,[]);
        context.assignedByTeacherDate.get(key).push(row);
        if(paid(row))context.paidTeachers.add(id);
        if(row.dashboardManualOverride?.nationalityOverride)context.overrideTeachers.add(id);
      });
    });
    context.dateEntries=[...context.rowsByDate.entries()];
    context.specialRecords.forEach(item=>{
      const ids=new Set(['inv1Id','inv2Id'].map((field,index)=>String(item[field]||item[index===0?'inv1':'inv2']?.id||'').trim()).filter(Boolean));
      ids.forEach(id=>{
        if(!context.specialDutiesByTeacher.has(id))context.specialDutiesByTeacher.set(id,[]);
        context.specialDutiesByTeacher.get(id).push(item);
      });
    });
    return context;
  }
  function hasSpecialDutyOverlapOnDate(teacher,date,rows) {
    const id=String(teacher?.id||''),day=dateKey(date),context=activeRenderContext;
    if(context?.rows===rows&&id){
      const key=id+'|'+day;
      if(context.specialOverlapByTeacherDate.has(key))return context.specialOverlapByTeacherDate.get(key);
      const result=(context.rowsByDate.get(day)||[]).some(row=>specialDuty(teacher,row));
      context.specialOverlapByTeacherDate.set(key,result);
      return result;
    }
    return rows.some(row=>dateKey(row.date)===day&&specialDuty(teacher,row));
  }
  function getFloorDutyChecker() {
    if(renderFloorDutyChecker)return renderFloorDutyChecker;
    const teachers=state?.teachers||{};
    const schedule=Array.isArray(state?.examSchedule)?state.examSchedule:[];
    const floors=Array.isArray(state?.floorMonitorAssignments)?state.floorMonitorAssignments:[];
    const rosterIds=[...(teachers.omani||[]),...(teachers.expat||[])]
      .map(teacher=>String(teacher?.id||'')).filter(Boolean).sort();
    const refs={
      floor:state?.floorMonitorAssignments,
      omani:teachers.omani,
      expat:teachers.expat,
      schedule:state?.examSchedule,
      assignments:state?.assignments,
      // Content signatures catch in-place edits to the mutable policy inputs.
      floorSignature:JSON.stringify(floors.map(item=>[
        String(item?.teacherId||''),dateKey(item?.date),
        String(item?.periodId||item?.periodNumber||item?.period||'').trim()
      ])),
      scheduleSignature:JSON.stringify(schedule.map(item=>[
        dateKey(item?.date),String(getExamPeriodId(item)||'')
      ])),
      rosterSignature:JSON.stringify([...new Set(rosterIds)].sort())
    };
    if(Array.isArray(state?.examSchedule))refs.assignments=null;
    if(floorDutyCheckerCache&&Object.keys(refs).every(key=>floorDutyCheckerCache.refs[key]===refs[key]))
      return floorDutyCheckerCache.checker;
    const checker=typeof getFloorMonitorConflictChecker==='function'
      ?getFloorMonitorConflictChecker()
      :ConstraintValidator.createFloorMonitorConflictChecker(
        Array.isArray(state?.examSchedule)?state.examSchedule:getActiveCommittees()
      );
    floorDutyCheckerCache={refs,checker};
    return checker;
  }
  function floorDuty(teacher,committee) {
    return !!getFloorDutyChecker()?.(teacher,committee);
  }
  function specialDuty(teacher,committee) {
    return !!window.ExamSpecialCommittee?.hasTeacherDutyOnDate?.(String(teacher?.id||''),dateKey(committee?.date),committee);
  }
  function assignmentsOnDate(rows,id,date,ignored) {
    if(activeRenderContext?.rows===rows){
      const indexed=activeRenderContext.assignedByTeacherDate.get(String(id)+'|'+date)||[];
      return ignored&&ignored.size?indexed.filter(row=>!ignored.has(String(row.uid))):indexed;
    }
    const skip=ignored||new Set();
    return rows.filter(row=>dateKey(row.date)===date&&!skip.has(String(row.uid))&&
      [row.inv1?.id,row.inv2?.id].some(value=>String(value||'')===String(id)));
  }
  function paidElsewhere(rows,id,ignored) {
    if(activeRenderContext?.rows===rows&&(!ignored||ignored.size===0))
      return activeRenderContext.paidTeachers.has(String(id));
    return rows.some(row=>paid(row)&&!ignored.has(String(row.uid))&&
      [row.inv1?.id,row.inv2?.id].some(value=>String(value||'')===String(id)));
  }
  function candidateIssue(teacher,target,rows,ignored,slot) {
    if(!teacher?.id)return 'المعلم غير موجود في دليل المدرسة.';
    const teacherId=String(teacher.id),targetDate=dateKey(target.date);
    const adminOverride=isGeneralAdminManualEdit();
    const exceptions=[];
    if(!teacherCanMonitorExamStage(teacher,target.stageId||target.grade))
      return 'المعلم غير مؤهل لهذه المرحلة وفق دليل المعلمين؛ لا يتجاوز مدير النظام نطاق المرحلة.';
    // A general-admin correction-day exception is not an absence waiver.
    // Explicit teacher exclusions remain hard constraints for every role.
    if(ConstraintValidator.isExcused(teacher,targetDate))
      return 'لدى المعلم استثناء أو إعفاء في هذا التاريخ؛ لا يمكن تجاوزه بتكليف يدوي.';
    if(ConstraintValidator.isGradingReleaseDay(teacher,targetDate,getReleaseMap()))
      exceptions.push('هذا تاريخ تصحيح للمعلم (ت)');
    if(floorDuty(teacher,target))
      exceptions.push('لدى المعلم تكليف مراقب دور في هذا التاريخ');
    // A real special-session time overlap is never overridable. The special
    // manager already permits distinct, non-overlapping sessions on one date.
    if(specialDuty(teacher,target))
      return 'يتعارض توقيت اللجنة مع جلسة اللجنة الخاصة؛ اختر جلسة غير متداخلة.';
    const basicReservePeriod=standbyBasicByTeacherDateCache.get(teacherId+'|'+targetDate)||null;
    if(basicReservePeriod&&String(getExamPeriodId(target))!==String(basicReservePeriod))
      exceptions.push('المعلم احتياط أساسي للفترة '+basicReservePeriod+' في هذا اليوم');
    if(ConstraintValidator.isSubjectConflict(teacher,target))
      return 'تخصص المعلم يتعارض مع مادة الاختبار؛ الاستثناء الإداري لا يتجاوز تعارض المادة.';
    const sameDayRows=assignmentsOnDate(rows,teacherId,targetDate,ignored);
    if(sameDayRows.length){
      if(currentMode()!=='edit')return 'التوزيع الجديد لا يسمح بأكثر من لجنة للمعلم في اليوم نفسه.';
      const intervals=[...sameDayRows,target].map(row=>({start:Number(row.startMin),end:Number(row.endMin)}))
        .sort((a,b)=>a.start-b.start||a.end-b.end);
      if(intervals.some(item=>!Number.isFinite(item.start)||!Number.isFinite(item.end)||item.end<=item.start))
        return 'لا يمكن السماح بتعدد اللجان في اليوم نفسه دون أوقات بداية ونهاية موثوقة لكل لجنة.';
      let furthestEnd=-Infinity,hasOverlap=false;
      intervals.forEach(item=>{
        if(item.start<furthestEnd)hasOverlap=true;
        furthestEnd=Math.max(furthestEnd,item.end);
      });
      if(hasOverlap)
        return 'يتعارض توقيت اللجنة مع تكليف آخر للمعلم في اليوم نفسه؛ لا يمكن إسناد لجنتين متداخلتين.';
    }
    if(paid(target)&&paidElsewhere(rows,teacherId,ignored))
      return 'تكليف الصف الثاني عشر مدفوع لمرة واحدة فقط طوال فترة الاختبارات.';
    if(!paid(target)){
      const paidRows=rows.filter(row=>paid(row)&&!ignored.has(String(row.uid))&&dateKey(row.date)===targetDate&&
        [row.inv1?.id,row.inv2?.id].some(value=>String(value||'')===teacherId));
      if(paidRows.length){
        const overlap=paidRows.some(row=>{
          const a=Number(row.startMin),b=Number(row.endMin),c=Number(target.startMin),d=Number(target.endMin);
          return ![a,b,c,d].every(Number.isFinite)||a<d&&c<b;
        });
        if(overlap)return 'يتعارض توقيت اللجنة مع تكليف الصف الثاني عشر المدفوع في اليوم نفسه.';
        exceptions.push('لدى المعلم تكليف مدفوع آخر في اليوم نفسه');
      }
    }
    const other=slot==='inv1'?'inv2':'inv1';
    if(String(target[other]?.id||'')===teacherId)return 'لا يجوز إسناد المعلم نفسه إلى مقعدي اللجنة.';
    const required=getRequiredMonitorNationality(target);
    const ninthException=stageKey(target)==='grade9'&&requiredSeats(target)===1&&required==='عماني'&&teacherNat(teacher)==='وافد';
    if(required&&teacherNat(teacher)!==required&&!ninthException)
      exceptions.push('إعداد هذه اللجنة يتطلب مراقباً من فئة '+required);
    if(ninthException)exceptions.push('إسناد معلم وافد إلى لجنة الصف التاسع');
    if(exceptions.length){
      // In a new proposal, allow only the General Admin's explicit Grade 9
      // single-seat expatriate exception. Do not extend proposal mode to
      // correction days, floor duties, paid conflicts or any other constraint.
      const proposalGrade9NationalityOverride = currentMode()==='proposal' &&
        examCloudAccess?.canManage===true && examCloudAccess?.isGeneralAdmin===true &&
        ninthException && exceptions.length===1 &&
        exceptions[0]==='إسناد معلم وافد إلى لجنة الصف التاسع';
      if(adminOverride||proposalGrade9NationalityOverride)
        return 'استثناء إداري: '+[...new Set(exceptions)].join('؛ ')+'.';
      return exceptions[0]+'.';
    }
    return '';
  }
  function refreshManualSameDayOverrides(rows, teacherIds, allowInvalidExisting=false, authorizedRowUids=null) {
    const scoped=Array.isArray(teacherIds)&&teacherIds.length>0;
    const affectedIds=new Set((scoped?teacherIds:[]).map(value=>String(value||'')).filter(Boolean));
    const authorizedRows=authorizedRowUids instanceof Set
      ? new Set([...authorizedRowUids].map(value=>String(value||''))) : null;
    rows.forEach(row => {
      if(authorizedRows&&!authorizedRows.has(String(row.uid||'')))return;
      const current=Array.isArray(row.manualSameDayAssignmentOverrideTeacherIds)
        ? row.manualSameDayAssignmentOverrideTeacherIds : [];
      row.manualSameDayAssignmentOverrideTeacherIds=scoped
        ? current.filter(id=>!affectedIds.has(String(id||''))) : [];
    });
    if(currentMode()!=='edit')return true;
    const groups=new Map();
    rows.forEach(row=>['inv1','inv2'].forEach(slot=>{
      const id=String(row[slot]?.id||'');if(!id||(scoped&&!affectedIds.has(id)))return;
      const key=id+'|'+dateKey(row.date);
      if(!groups.has(key))groups.set(key,{id,rows:[]});
      groups.get(key).rows.push(row);
    }));
    for(const group of groups.values()){
      if(group.rows.length<2)continue;
      if(new Set(group.rows.map(row=>String(row.uid||''))).size!==group.rows.length)return false;
      const intervals=group.rows.map(row=>({row,start:Number(row.startMin),end:Number(row.endMin)}))
        .sort((a,b)=>a.start-b.start||a.end-b.end);
      const invalidInterval=intervals.some(item=>
        !Number.isFinite(item.start)||!Number.isFinite(item.end)||item.end<=item.start
      );
      let furthestEnd=-Infinity,hasOverlap=false;
      intervals.forEach(item=>{
        if(item.start<furthestEnd)hasOverlap=true;
        furthestEnd=Math.max(furthestEnd,item.end);
      });
      if(invalidInterval||hasOverlap){
        if(allowInvalidExisting)continue;
        return false;
      }
      if(authorizedRows){
        const outside=group.rows.filter(item=>!authorizedRows.has(String(item.uid||'')));
        if(outside.some(item=>!Array.isArray(item.manualSameDayAssignmentOverrideTeacherIds)||
          !item.manualSameDayAssignmentOverrideTeacherIds.map(String).includes(group.id)))return false;
      }
      group.rows.filter(item=>!authorizedRows||authorizedRows.has(String(item.uid||'')))
        .forEach(item=>{
          if(!Array.isArray(item.manualSameDayAssignmentOverrideTeacherIds))
            item.manualSameDayAssignmentOverrideTeacherIds=[];
          if(!item.manualSameDayAssignmentOverrideTeacherIds.map(String).includes(group.id))
            item.manualSameDayAssignmentOverrideTeacherIds.push(group.id);
        });
    }
    return true;
  }
  function markNationalityException(row) {
    const count=requiredSeats(row),required=getRequiredMonitorNationality(row),teacher=row.inv1;
    const needs=stageKey(row)==='grade9'&&count===1&&teacher&&required==='عماني'&&teacherNat(teacher)==='وافد';
    if(needs)row.dashboardManualOverride={requiredMonitorCount:count,nationalityOverride:true};
    else if(row.dashboardManualOverride?.nationalityOverride===true)row.dashboardManualOverride={requiredMonitorCount:count,nationalityOverride:false};
  }
  function isGeneralAdminManualEdit() {
    return currentMode()==='edit'&&examCloudAccess?.canManage===true&&
      examCloudAccess?.isGeneralAdmin===true&&EXAM_COMMITTEES_VIEWER_MODE!==true;
  }
  function hasAdminManualDutyOverride(row,teacherId) {
    return Array.isArray(row?.adminManualDutyOverrideTeacherIds)&&
      row.adminManualDutyOverrideTeacherIds.map(String).includes(String(teacherId||''));
  }
  function markAdminManualDutyOverride(row,teacherId,issue) {
    if(!isGeneralAdminManualEdit()||!row||!teacherId||
       !String(issue||'').startsWith('استثناء إداري:'))return false;
    const ids=Array.isArray(row.adminManualDutyOverrideTeacherIds)
      ?row.adminManualDutyOverrideTeacherIds.map(String):[];
    if(!ids.includes(String(teacherId)))ids.push(String(teacherId));
    row.adminManualDutyOverrideTeacherIds=ids.slice(0,2);
    return true;
  }
  function adminManualDutyOverrideAuditSuffix(teacher,row,issue) {
    if(!String(issue||'').startsWith('استثناء إداري:'))return '';
    const rawReason=String(issue).replace(/^استثناء إداري:\s*/,'');
    const auditReason=/مراقب دور/.test(rawReason)?'مراقبة الدور':rawReason;
    return 'استثناء مدير النظام: تكليف يدوي موثق للمعلم '+teacherName(teacher)+
      ' (المعرف: '+String(teacher?.id||'غير متاح')+') في '+
      String(row?.committeeLabel||('لجنة '+(row?.committeeNum??row?.uid??'')))+
      ' بتاريخ '+dateKey(row?.date)+'؛ سبب الاستثناء: '+auditReason+'.';
  }
  function syncAdminManualDutyOverrides(rows) {
    (Array.isArray(rows)?rows:[]).forEach(row=>{
      const assigned=new Set([row.inv1?.id,row.inv2?.id].map(value=>String(value||'')).filter(Boolean));
      row.adminManualDutyOverrideTeacherIds=(Array.isArray(row.adminManualDutyOverrideTeacherIds)
        ?row.adminManualDutyOverrideTeacherIds.map(String):[]).filter(id=>assigned.has(id)).slice(0,2);
    });
  }
  function correctionOverrideAuditSuffix(teacher,date) {
    const allowed=currentMode()==='edit'&&examCloudAccess?.canManage===true&&
      examCloudAccess?.isGeneralAdmin===true&&EXAM_COMMITTEES_VIEWER_MODE!==true;
    if(!allowed||!teacher?.id||!ConstraintValidator.isGradingReleaseDay(teacher,dateKey(date),getReleaseMap()))return '';
    return 'استثناء مدير النظام: تكليف يدوي للمعلم '+teacherName(teacher)+
      ' (المعرف: '+String(teacher.id)+') في يوم تصحيح (ت) بتاريخ '+dateKey(date)+'.';
  }
  function setLock(uid,slot,teacher,which) {
    if(which!=='edit')return;
    if(!state.lockedCommittees||typeof state.lockedCommittees!=='object')state.lockedCommittees={};
    const key=String(uid),old=state.lockedCommittees[key]||{};
    const next={inv1Id:slot==='inv1'?String(teacher?.id||'')||null:(old.inv1Id||null),
      inv2Id:slot==='inv2'?String(teacher?.id||'')||null:(old.inv2Id||null)};
    if(!next.inv1Id&&!next.inv2Id)delete state.lockedCommittees[key];else state.lockedCommittees[key]=next;
  }
  function syncManualCorrectionAfternoonOverrides(rows) {
    if(currentMode()!=='edit')return;
    const byDate=new Map();
    (Array.isArray(rows)?rows:[]).forEach(row=>{
      const date=dateKey(row?.date);
      if(!date)return;
      if(!byDate.has(date))byDate.set(date,[]);
      byDate.get(date).push(row);
    });
    const secondPeriodByDate=new Map();
    byDate.forEach((items,date)=>{
      const groups=typeof getExamPeriodGroups==='function'
        ? getExamPeriodGroups(items).slice().sort((a,b)=>
            Number(a.startMin||0)-Number(b.startMin||0)) : [];
      const second=groups.length>=2?groups[1]:null;
      const id=String(second?.periodId||String(second?.key||'').split('|').slice(1).join('|'));
      secondPeriodByDate.set(date,id);
    });
    const teachers=new Map(roster().map(person=>[String(person.id),person]));
    (Array.isArray(rows)?rows:[]).forEach(row=>{
      const current=Array.isArray(row.manualCorrectionAfternoonOverrideTeacherIds)
        ? row.manualCorrectionAfternoonOverrideTeacherIds.map(String) : [];
      const assigned=new Set([row.inv1?.id,row.inv2?.id].map(value=>String(value||'')).filter(Boolean));
      const periodId=String(row.periodId||getExamPeriodId(row)||'');
      const isSecondPeriod=!paid(row)&&!!periodId&&periodId===secondPeriodByDate.get(dateKey(row.date));
      row.manualCorrectionAfternoonOverrideTeacherIds=[...new Set(current.filter(id=>{
        const teacher=teachers.get(id);
        return assigned.has(id)&&isSecondPeriod&&!!teacher&&
          ConstraintValidator.isGradingReleaseDay(teacher,dateKey(row.date),getReleaseMap());
      }))];
    });
  }

  function validateRows(rows,requireComplete) {
    syncAdminManualDutyOverrides(rows);
    syncManualCorrectionAfternoonOverrides(rows);
    const base=ConstraintValidator.validateSchedule(rows,getReleaseMap());
    const extra=[],people=rosterMap(),floorChecker=getFloorDutyChecker();
    rows.forEach(row=>['inv1','inv2'].forEach(slot=>{
      const assigned=row[slot];if(!assigned?.id||assigned.externalManual===true)return;
      const teacher=people.get(String(assigned.id));
      if(!teacher){extra.push('المعلم غير موجود في الدليل: '+teacherName(assigned));return;}
      if(!hasAdminManualDutyOverride(row,teacher.id)){
        if(!teacherCanMonitorExamStage(teacher,row.stageId||row.grade))extra.push('المعلم غير مؤهل للمرحلة: '+teacherName(teacher));
        if(floorChecker(teacher,row))extra.push('تعارض مراقبة الدور في التاريخ نفسه: '+teacherName(teacher));
      }
      // Admin exceptions never waive a real overlapping special-session interval.
      if(specialDuty(teacher,row))extra.push('تكليف اللجنة الخاصة يتعارض زمنياً مع '+teacherName(teacher));
    }));
    if(requireComplete)rows.forEach(row=>{
      if(!row.inv1?.id)extra.push('مقعد المراقب الأول شاغر: '+(row.committeeLabel||row.uid));
      if(requiredSeats(row)===2&&!row.inv2?.id)extra.push('مقعد المراقب الثاني شاغر: '+(row.committeeLabel||row.uid));
      if(requiredSeats(row)===1&&row.inv2?.id)extra.push('مقعد ثانٍ غير مطلوب: '+(row.committeeLabel||row.uid));
    });
    const vacancy=/^نقص المراقب الأول في /;
    const violations=[...new Set([...(base.violations||[]).filter(message=>!vacancy.test(String(message))),...extra])];
    return {...base,violations,ok:violations.length===0,complete:violations.length===0&&!base.hasVacancies};
  }
  function countViolations(violations) {
    const counts=new Map();
    (Array.isArray(violations)?violations:[]).forEach(message=>{
      const key=String(message||'');counts.set(key,(counts.get(key)||0)+1);
    });
    return counts;
  }
  function introducedViolations(currentViolations,baselineCounts) {
    if(!(baselineCounts instanceof Map))return (Array.isArray(currentViolations)?currentViolations:[]).map(String);
    const remaining=new Map(baselineCounts),introduced=[];
    (Array.isArray(currentViolations)?currentViolations:[]).forEach(message=>{
      const key=String(message||''),count=remaining.get(key)||0;
      if(count>0)remaining.set(key,count-1);else introduced.push(key);
    });
    return introduced;
  }
  function summary(rows,stats=statsFor(rows),validationOverride=null) {
    const core=rows.filter(row=>!paid(row)),valid=validationOverride||validateRows(rows,false);
    // Fairness is compared among teachers who actually have a 9–11 committee duty.
    // Teachers assigned on one day remain visible and included in all workload data,
    // but are excluded only from the displayed day-equity calculation as requested.
    const eligible=[...stats.values()].filter(item=>item.coreDays.size>0 &&
      (typeof isGrade12OnlyTeacher!=='function'||!isGrade12OnlyTeacher(item.teacher)));
    const input=eligible.map(item=>({id:item.teacher.id,hours:item.coreHours,daysSet:item.coreDays,
      afternoonCount:item.afternoonCount,slots:item.slots.filter(row=>!paid(row))}));
    let metrics={hoursPct:0,daysPct:100,afternoonPct:0,safetyPct:0};
    if(core.length&&typeof computeFairnessMetrics==='function')
      metrics=computeFairnessMetrics(input,core,{violations:valid.violations,missingSecondSeats:[]});
    const counts=input.map(item=>item.daysSet.size),excludedOne=counts.filter(value=>value===1).length;
    const measuredInput=input.filter(item=>item.daysSet.size>1);
    const measured=measuredInput.map(item=>item.daysSet.size);
    // Reuse the project's fairness formula, but pass only teachers with more
    // than one core-monitoring day. One-day exceptions remain in every other
    // KPI and in the visible roster; they are excluded only from day equity.
    if(typeof computeFairnessMetrics==='function'&&core.length&&measuredInput.length){
      const dayMetrics=computeFairnessMetrics(measuredInput,core,{violations:valid.violations,missingSecondSeats:[]});
      metrics.daysPct=dayMetrics.daysPct;
      metrics.daysVariance=dayMetrics.daysVariance;
    }else{
      metrics.daysPct=100;
      metrics.daysVariance=0;
    }
    metrics.safetyPct=rows.length?Math.max(0,Math.round(100-valid.violations.length/rows.length*100)):0;
    const hours=input.map(item=>item.hours),minHours=hours.length?Math.min(...hours):0,maxHours=hours.length?Math.max(...hours):0;
    const vacancies=rows.reduce((sum,row)=>sum+(row.inv1?.id?0:1)+(requiredSeats(row)===2&&!row.inv2?.id?1:0),0);
    const paidCount=rows.filter(paid).reduce((sum,row)=>sum+Number(!!row.inv1?.id)+Number(!!row.inv2?.id),0);
    return {metrics,validation:valid,excludedOne,measured:measured.length,activeTeachers:eligible.length,
      minHours,maxHours,spreadHours:maxHours-minHours,vacancies,paidCount,total:rows.length};
  }
  function teacherMeta(teacher,stat,rows) {
    if(!teacher)return '';
    const teacherId=String(teacher.id||'');
    if(activeRenderContext?.rows===rows&&teacherId&&activeRenderContext.metaByTeacher.has(teacherId))
      return activeRenderContext.metaByTeacher.get(teacherId);
    const core=[...(stat?.coreDays||[])],paidDays=[...(stat?.paidDays||[])],all=dayNumbers([...core,...paidDays]);
    const tags=[],correction=dayNumbers(corrections(teacher,rows)),floor=dayNumbers(floorDates(teacher,rows));
    const special=specialDuties(teacher);
    const specialDayNumbers=dayNumbers(special.map(item=>item.date));
    const specialHours=special.reduce((sum,item)=>sum+(Number(item.hours)||0),0);
    if(correction.length)tags.push('<span class="edm-ie-tag correction">ت × '+correction.length+' ('+correction.join('، ')+')</span>');
    if(floor.length)tags.push('<span class="edm-ie-tag floor">ط × '+floor.length+' ('+floor.join('، ')+')</span>');
    if(specialDayNumbers.length)tags.push('<span class="edm-ie-tag special">خ × '+special.length+' ('+specialDayNumbers.join('، ')+')'+
      (specialHours?' · '+fmtHours(specialHours)+' س':'')+'</span>');
    if(stat?.paidCount)tags.push('<span class="edm-ie-tag paid">م × '+stat.paidCount+' ('+dayNumbers(paidDays).join('، ')+')</span>');
    const hasOverride=activeRenderContext?.rows===rows
      ? activeRenderContext.overrideTeachers.has(teacherId)
      : rows.some(row=>row.dashboardManualOverride?.nationalityOverride&&[row.inv1?.id,row.inv2?.id].some(id=>String(id||'')===teacherId));
    if(hasOverride)tags.push('<span class="edm-ie-tag override">استثناء التاسع</span>');
    const markup='<div class="edm-ie-meta"><strong>'+fmtHours(stat?.coreHours)+' س</strong> أساسي'+
      (stat?.paidCount?' · <strong>'+fmtHours(stat.paidHours)+' س</strong> مدفوع':'')+
      ' · الأيام: '+(all.length?all.join('، '):'—')+(tags.length?'<div class="edm-ie-tags">'+tags.join('')+'</div>':'')+'</div>';
    if(activeRenderContext?.rows===rows&&teacherId)activeRenderContext.metaByTeacher.set(teacherId,markup);
    return markup;
  }
  function statusOnDay(teacher,date,rows) {
    // Match the target-specific validator: a separate, non-overlapping special
    // committee session is allowed and must not hide the teacher as all-day busy.
    return dayStatus(teacher,date,rows);
  }
  function seatMarkup(row,slot,stats,which,rows) {
    if(slot==='inv2'&&requiredSeats(row)===1)return '';
    const teacher=row[slot],editable=which==='proposal'||which==='edit',uid=esc(row.uid);
    if(!teacher?.id)return '<div class="edm-ie-seat empty'+(selected?' drop-ready':'')+'" data-editor-drop="true" data-editor-uid="'+uid+
      '" data-editor-slot="'+slot+'"'+(selected?' aria-label="مقعد متاح لإسناد المعلم المحدد"':'')+'><strong>مقعد '+(slot==='inv1'?'الأول':'الثاني')+' شاغر</strong>'+
      '<small>'+(selected?'اضغط هنا لإسناد المعلم المحدد':'اسحب معلماً أو حدده ثم اختر المقعد')+'</small>'+
      (standaloneCenter()&&which==='edit'&&!selected?'<button type="button" class="btn" data-center-suggest="'+uid+'|'+slot+'">اقترح بديلاً</button>':'')+'</div>';
    const override=row.dashboardManualOverride?.nationalityOverride===true&&stageKey(row)==='grade9'&&teacherNat(teacher)==='وافد';
    const rotateId=movementSeatId(row.uid,slot),rotationPicked=rotationSeatIds.includes(rotateId);
    const rotateButton=which==='edit'&&!paid(row)&&['grade9','grade10','grade11'].includes(stageKey(row))
      ?'<button type="button" data-editor-rotate-pick data-editor-rotate-uid="'+uid+'" data-editor-rotate-slot="'+slot+'" aria-pressed="'+(rotationPicked?'true':'false')+'">'+(rotationPicked?'إلغاء التدوير':'اختيار للتدوير')+'</button>':'';
    return '<div class="edm-ie-seat occupied'+(override?' override':'')+(selected?' drop-ready':'')+'" data-editor-drop="true" data-editor-uid="'+uid+
      '" data-editor-slot="'+slot+'"'+(standaloneCenter()?' data-center-teacher="'+esc(teacher.id)+'"':'')+'><div class="edm-ie-person" '+(editable?'draggable="true" data-editor-drag="seat" data-editor-uid="'+uid+
      '" data-editor-slot="'+slot+'"':'')+'><div><strong>'+esc(teacherName(teacher))+'</strong><small>'+
      esc(teacher.subject||'التخصص غير محدد')+' · '+esc(teacherNat(teacher)||'الجنسية غير مؤكدة')+
      (override?' · <b>استثناء التاسع</b>':'')+'</small></div>'+
      (editable?'<div class="edm-ie-seat-actions"><button type="button" title="تحديد للتبديل" data-editor-pick-seat="'+uid+'|'+slot+'">'+(standaloneCenter()?'⇄':'حركة')+'</button>'+(standaloneCenter()?'':rotateButton)+
      (which==='edit'&&!standaloneCenter()&&teacher?.externalManual!==true?'<button type="button" class="free-day" data-editor-free-day data-editor-free-day-uid="'+uid+'" data-editor-free-day-slot="'+slot+'" data-editor-free-day-teacher="'+esc(teacher.id)+'">إفراغ اليوم</button>':'')+
      '<button type="button" class="store" title="نقل للحفظ المؤقت" data-editor-store="'+uid+'|'+slot+'">'+(standaloneCenter()?'انتظار':'نقل للحفظ المؤقت')+'</button></div>':'')+
      '</div>'+teacherMeta(teacher,stats.get(String(teacher.id)),rows)+'</div>';
  }
  function committeeMarkup(row,stats,which,rows) {
    const key=stageKey(row);
    return '<article class="edm-ie-committee stage-'+key+'"><header><strong>لجنة '+esc(row.committeeNum??row.committeeLabel??row.uid)+
      '</strong><span>'+esc(row.start||'')+' – '+esc(row.end||'')+' · '+fmtHours(committeeHours(row))+' س</span></header>'+
      '<div class="edm-ie-subject">'+esc(row.subject||'المادة غير محددة')+(paid(row)?' <b>مدفوع (م)</b>':'')+
      (row.dashboardManualOverride?.nationalityOverride?' <b class="override">استثناء جنسية</b>':'')+
      '</div><div class="edm-ie-seats">'+seatMarkup(row,'inv1',stats,which,rows)+seatMarkup(row,'inv2',stats,which,rows)+'</div></article>';
  }
  function renderCommitteeMatrix(rows,stats,which) {
    const projection=window.ExamInteractiveCenter.projectCommitteeMatrix(
      rows,getExamPeriodGroups(rows),stageKey);
    if(!storageDay&&projection.columns.length)storageDay=dateKey(projection.columns[0].date);
    if(!centerStoragePeriod)centerStoragePeriod=String(projection.columns.find(column=>dateKey(column.date)===storageDay)?.periodId||'');
    const query=searchQuery.trim().toLocaleLowerCase('ar');
    const cellMatches=row=>!query||[row.subject,row.uid,row.committeeNum,row.inv1?.name,
      row.inv2?.name,row.inv1?.subject,row.inv2?.subject]
      .some(value=>String(value||'').toLocaleLowerCase('ar').includes(query));
    const columnClass=column=>(column.alternate?' day-alt':'')+(column.weekStart?' week-start':'');
    const headers=projection.columns.map(column=>'<th scope="col" class="'+columnClass(column)+(dateKey(column.date)===storageDay&&String(column.periodId)===centerStoragePeriod?' center-active-period':'')+'"><button type="button" data-center-period-date="'+esc(dateKey(column.date))+'" data-center-period-id="'+esc(column.periodId)+'" title="عرض الاحتياط لهذه الفترة"><strong>'+
      esc(column.date)+'</strong><small>'+esc(column.label)+'</small></button></th>').join('');
    const body=projection.rows.filter(entry=>!query||[...entry.cells.values()].flat().some(cellMatches))
      .map(entry=>'<tr><th scope="row" class="stage-'+esc(entry.stage)+'"><strong>لجنة '+esc(entry.committee)+'</strong>'+
        '<small>'+esc(entry.label||stageName(entry.stage))+'</small></th>'+
        projection.columns.map(column=>{
          const records=entry.cells.get(column.key)||[];
          return '<td class="'+columnClass(column)+(records.length?'':' no-exam')+'">'+
            (records.length?records.map(row=>committeeMarkup(row,stats,which,rows)).join(''):
              '<span class="exam-matrix-no-exam">لا اختبار</span>')+'</td>';
        }).join('')+'</tr>').join('');
    return '<table class="exam-interactive-committee-matrix" aria-label="اللجان حسب جميع أيام الاختبارات والفترات"><thead><tr><th scope="col">اللجنة / الصف</th>'+
      headers+'</tr></thead><tbody>'+body+'</tbody></table>';
  }
  function renderBoard(rows,stats,which) {
    if(window.ExamInteractiveCenter?.isStandalone()===true)return renderCommitteeMatrix(rows,stats,which);
    const query=searchQuery.trim().toLocaleLowerCase('ar'),dates=[...new Set(rows.map(row=>dateKey(row.date)).filter(Boolean))].sort();
    return '<div class="edm-ie-board">'+dates.map(date=>{
      const dayRows=rows.filter(row=>dateKey(row.date)===date);
      const visible=dayRows.filter(row=>!query||[row.subject,row.uid,row.committeeNum,row.inv1?.name,row.inv2?.name,row.inv1?.subject,row.inv2?.subject]
        .some(value=>String(value||'').toLocaleLowerCase('ar').includes(query)));
      if(query&&!visible.length)return '';
      const vacancies=dayRows.reduce((sum,row)=>sum+(row.inv1?.id?0:1)+(requiredSeats(row)===2&&!row.inv2?.id?1:0),0);
      return '<section class="edm-ie-day"><header class="edm-ie-day-header"><strong>'+dayNo(date)+' — '+esc(date)+'</strong><span>'+
        dayRows.length+' لجنة · '+(vacancies?vacancies+' مقعد شاغر':'جميع المقاعد مكتملة')+'</span></header><div class="edm-ie-columns">'+
        ['grade9','grade10','grade11','grade12'].map(key=>{
          const items=visible.filter(row=>stageKey(row)===key);
          return '<section class="edm-ie-column stage-'+key+'"><header><strong>'+stageName(key)+'</strong><span>'+
            dayRows.filter(row=>stageKey(row)===key).length+'</span></header>'+
            (items.length?items.map(row=>committeeMarkup(row,stats,which,rows)).join(''):'<div class="edm-ie-empty">لا توجد لجان مطابقة</div>')+
            '</section>';
        }).join('')+'</div></section>';
    }).join('')+'</div>';
  }
  function standbyCacheSnapshot(value,ancestors=new Set()) {
    if(value===null)return null;
    const type=typeof value;
    if(type==='undefined')return {__undefined:true};
    if(type==='function')return {__function:true};
    if(type==='bigint')return {__bigint:String(value)};
    if(type==='number'&&!Number.isFinite(value))return {__number:String(value)};
    if(type!=='object')return value;
    if(value instanceof Date)return {__date:value.toISOString()};
    if(ancestors.has(value))throw new Error('Cyclic standby cache input');
    ancestors.add(value);
    let snapshot;
    if(value instanceof Set){
      const values=[...value].map(item=>standbyCacheSnapshot(item,ancestors));
      values.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
      snapshot={__set:values};
    }else if(value instanceof Map){
      const entries=[...value.entries()].map(([key,item])=>[
        standbyCacheSnapshot(key,ancestors),standbyCacheSnapshot(item,ancestors)
      ]);
      entries.sort((a,b)=>JSON.stringify(a[0]).localeCompare(JSON.stringify(b[0])));
      snapshot={__map:entries};
    }else if(Array.isArray(value)){
      snapshot=value.map(item=>standbyCacheSnapshot(item,ancestors));
    }else{
      snapshot={};
      Object.keys(value).sort().forEach(key=>{
        snapshot[key]=standbyCacheSnapshot(value[key],ancestors);
      });
    }
    ancestors.delete(value);
    return snapshot;
  }
  function getCachedStandbyPlan(rows,coreRoster,releaseMap,teacherStats,requiredPerPeriod,additionalAssignments) {
    const allocator=window.ExamDistributionEngine?.StandbyAllocator;
    if(typeof allocator?.plan!=='function')return {periods:[]};
    // These globals are read inside StandbyAllocator.plan (not passed as
    // parameters): Grade 12 assignments, active timetable, floor duties,
    // school roster, stage seat policy, and special-committee records.
    const stateInputs={
      assignments:state.assignments,
      examSchedule:state.examSchedule,
      examStages:state.examStages,
      floorMonitorAssignments:state.floorMonitorAssignments,
      teachers:state.teachers,
      monitorCountByStageDate:state.monitorCountByStageDate,
      monitorNationalityByStageDate:state.monitorNationalityByStageDate
    };
    const specialRecords=window.ExamSpecialCommittee?.getPrintRecords?.()||[];
    let cacheKey='';
    try{
      cacheKey=JSON.stringify(standbyCacheSnapshot({
        rows,coreRoster,releaseMap,teacherStats,requiredPerPeriod,
        additionalAssignments,stateInputs,specialRecords
      }));
    }catch(_){
      // If a plugin or legacy input contains a cycle, fall back to a fresh plan.
      // Correctness is more important than caching an unkeyable state.
      standbyPlanCacheKey='';
      standbyPlanCacheValue=null;
      return allocator.plan(rows,coreRoster,releaseMap,teacherStats,requiredPerPeriod,additionalAssignments)||{periods:[]};
    }
    if(cacheKey&&cacheKey===standbyPlanCacheKey&&standbyPlanCacheValue)
      return standbyPlanCacheValue;
    const nextPlan=allocator.plan(rows,coreRoster,releaseMap,teacherStats,requiredPerPeriod,additionalAssignments)||{periods:[]};
    standbyPlanCacheKey=cacheKey;
    standbyPlanCacheValue=nextPlan;
    return nextPlan;
  }
  function centerPeriodStatus(teacher,date,period,rows,periodRows=null){
    const targets=periodRows||rows.filter(row=>dateKey(row.date)===date&&String(getExamPeriodId(row))===period),id=String(teacher.id);
    if(!targets.length)return {type:'busy',label:'لا توجد لجنة في هذه الفترة'};
    if(ConstraintValidator.isExcused(teacher,date))return {type:'busy',label:'استثناء/إعفاء — غير متاح'};
    if(ConstraintValidator.isGradingReleaseDay(teacher,date,getReleaseMap()))return {type:'busy',label:'مفرّغ للتصحيح'};
    if((state.reserveTeacherAssignments||[]).some(item=>dateKey(item.date)===date&&String(item.teacherId||'')===id))return {type:'busy',label:'احتياط رسمي محفوظ — مسار مستقل'};
    const same=assignmentsOnDate(rows,id,date,new Set());
    if(same.some(row=>String(getExamPeriodId(row))===period))return {type:'busy',label:'مكلف بلجنة في الفترة نفسها'};
    if(targets.some(row=>['inv1','inv2'].some(slot=>(slot==='inv1'||requiredSeats(row)===2)&&!centerAssignmentCheck(teacher,row,slot,rows).reason)))
      return {type:'available',label:same.length?'متاح لفترة غير متداخلة':'متاح لبعض مقاعد الفترة'};
    return {type:'busy',label:'لا يوجد مقعد مطابق للقيود في الفترة'};
  }
  function renderStorage(rows,stats,which) {
    const dateSet=new Set((rows||[]).map(row=>dateKey(row.date)).filter(Boolean));
    // Include the full official calendar so empty committee days, Grade 12,
    // floor/special duties and approved correction days remain reachable.
    (Array.isArray(state?.examSchedule)?state.examSchedule:[]).forEach(exam=>{
      const date=dateKey(exam?.date);
      if(date&&['grade9','grade10','grade11','grade12'].includes(String(exam?.stageId||'')))dateSet.add(date);
    });
    (Array.isArray(state?.floorMonitorAssignments)?state.floorMonitorAssignments:[]).forEach(item=>{
      const date=dateKey(item?.date);if(date)dateSet.add(date);
    });
    (window.ExamSpecialCommittee?.getPrintRecords?.()||[]).forEach(item=>{
      const date=dateKey(item?.date);if(date)dateSet.add(date);
    });
    Object.keys(getReleaseMap()||{}).forEach(value=>{
      const date=dateKey(value);if(date)dateSet.add(date);
    });
    const dates=[...dateSet].sort();
    if(!dates.length)return '<aside class="edm-ie-storage"><strong>المعلمون بلا تكليف والحفظ المؤقت</strong><p>لا توجد أيام اختبار.</p></aside>';
    if(!storageDay||!dates.includes(storageDay))storageDay=dates[0];
    const centerPeriods=standaloneCenter()?getExamPeriodGroups(rows.filter(row=>dateKey(row.date)===storageDay)):[];
    if(standaloneCenter()&&!centerPeriods.some(item=>String(item.periodId)===centerStoragePeriod))centerStoragePeriod=String(centerPeriods[0]?.periodId||'');
    const centerPeriodRows=standaloneCenter()?rows.filter(row=>dateKey(row.date)===storageDay&&String(getExamPeriodId(row))===centerStoragePeriod):null;
    const query=searchQuery.trim().toLocaleLowerCase('ar');
    const people=activeRenderContext?.rows===rows?activeRenderContext.roster:roster();
    const coreRoster=getCoreDistributionTeacherRoster(people);
    const standbyPlan=which==='proposal'&&state.pendingDistributionProposal?.standbyPlan
      ? state.pendingDistributionProposal.standbyPlan
      : getCachedStandbyPlan(
          rows,coreRoster,getReleaseMap(),[...stats.values()],state.standbyRequiredPerPeriod??1,
          which==='proposal'?(state.pendingDistributionProposal?.grade12Committees||[]):[]
        );
    const standbyBasicByTeacherDate=new Map(),standbyMetaByTeacherDate=new Map();
    (standbyPlan.periods||[]).forEach(period=>{
      const periodDate=dateKey(period.date);
      if(!periodDate)return;
      const showOnSelectedDay=periodDate===storageDay;
      (period.basic||[]).forEach(item=>{
        const key=String(item.id)+'|'+periodDate;
        standbyBasicByTeacherDate.set(key,String(period.periodId||''));
        if(showOnSelectedDay)standbyMetaByTeacherDate.set(key,{
          type:'basic',periods:[String(period.label||period.periodId||'')]
        });
      });
      (period.additional||[]).forEach(item=>{
        const key=String(item.id)+'|'+periodDate;
        if(!showOnSelectedDay||standbyBasicByTeacherDate.has(key))return;
        const meta=standbyMetaByTeacherDate.get(key)||{type:'additional',periods:[]};
        if(!meta.periods.includes(String(period.label||period.periodId||'')))
          meta.periods.push(String(period.label||period.periodId||''));
        standbyMetaByTeacherDate.set(key,meta);
      });
    });
    standbyBasicByTeacherDateCache=standbyBasicByTeacherDate;
    if(activeRenderContext?.rows===rows)
      activeRenderContext.standbyBasicByTeacherDate=standbyBasicByTeacherDate;
    const availableForDay=sortTeachersByActualHours(people.filter(teacher=>
      !assignmentsOnDate(rows,teacher.id,storageDay,new Set()).some(row=>!standaloneCenter()||String(getExamPeriodId(row))===centerStoragePeriod)
    ),stats).map(teacher=>{
      const movementIssue=standaloneCenter()?'':strictMovementDayIssue(teacher,storageDay,rows);
      return {
        teacher,
        status:standaloneCenter()?centerPeriodStatus(teacher,storageDay,centerStoragePeriod,rows,centerPeriodRows):statusOnDay(teacher,storageDay,rows),
        movementIssue,
        movementEligible:!movementIssue
      };
    });
    const matches=(item,applyAvailabilityFilter=true)=>{
      if(applyAvailabilityFilter&&storageFilter==='available'&&
         !['available','available-paid','available-special','available-correction','available-floor-override'].includes(item.status.type))return false;
      if(applyAvailabilityFilter&&storageFilter==='busy'&&item.status.type!=='busy')return false;
      if(query&&!(''+teacherName(item.teacher)+' '+String(item.teacher.subject||'')).toLocaleLowerCase('ar').includes(query))return false;
      return true;
    };
    // The hold pool is a recovery queue, not an availability view. A held
    // teacher may still have another committee or a floor/special duty today;
    // never hide that card behind the "available/busy" filter, or the pending
    // approval blocker would become invisible and impossible to resolve.
    const held=sortTeachersByActualHours(people.filter(teacher=>temporaryHoldIds.has(String(teacher.id))),stats)
      .map(teacher=>({teacher,status:standaloneCenter()?centerPeriodStatus(teacher,storageDay,centerStoragePeriod,rows,centerPeriodRows):statusOnDay(teacher,storageDay,rows)})).filter(item=>matches(item,false));
    const stagedEntries=[...stagedSeatKeys].map(key=>{
      const parsed=parseSeatKey(key);
      const row=parsed?rows.find(item=>String(item.uid)===parsed.uid):null;
      if(!parsed||!row||row[parsed.slot]?.id)return null;
      return {key,uid:parsed.uid,slot:parsed.slot,row};
    }).filter(Boolean);
    const unassigned=availableForDay.filter(item=>
      !temporaryHoldIds.has(String(item.teacher.id))
    ).filter(matches);
    const renderPerson=(item,isHeld)=>{
      const teacher=item.teacher,stat=stats.get(String(teacher.id));
      const available=item.status.type!=='busy'&&(!standaloneCenter()||!['available-correction','available-floor-override'].includes(item.status.type));
      const canUse=(available||isHeld&&standaloneCenter())&&(which==='proposal'||which==='edit');
      const statusLabel=item.movementIssue
        ?item.status.label+' · غير متاح لحركات 9–11'
        :item.status.label;
      const isSelected=String(selected?.teacherId||'')===String(teacher.id);
      const reserveMeta=standbyMetaByTeacherDate.get(String(teacher.id)+'|'+storageDay);
      const reserveBadge=reserveMeta
        ? '<small class="edm-ie-reserve-tag '+(reserveMeta.type==='basic'?'basic':'additional')+'">'+
          (reserveMeta.type==='basic'?'احتياط أساسي':'احتياط إضافي')+' · '+esc(reserveMeta.periods.join('، '))+'</small>'
        : '';
      return '<article class="edm-ie-storage-person '+(available?'available':'busy')+(isSelected?' selected':'')+'"'+
        ' data-editor-teacher="'+esc(teacher.id)+'"'+
        (canUse?' draggable="true" data-editor-drag="storage" data-editor-held="'+(isHeld?'true':'false')+'"':'')+'>'+
        '<div><strong>'+esc(teacherName(teacher))+'</strong><small>'+esc(teacher.subject||'التخصص غير محدد')+' · '+
        esc(teacherNat(teacher)||'الجنسية غير مؤكدة')+'</small><b>'+esc(statusLabel)+'</b>'+reserveBadge+'</div>'+
        teacherMeta(teacher,stat,rows)+'<div class="edm-ie-pool-actions">'+
        '<button type="button" data-editor-pick-storage="'+esc(teacher.id)+'" aria-pressed="'+(isSelected?'true':'false')+'"'+(canUse?'':' disabled')+'>'+(isSelected?'تم التحديد ✓':'تحديد للنقل')+'</button>'+
        (isHeld?'<button type="button" class="store" data-editor-unhold="'+esc(teacher.id)+'">إعادة إلى بلا تكليف</button>':'')+
        '</div></article>';
    };
    const centerPeriodOptions=centerPeriods.map(item=>'<option value="'+esc(item.periodId)+'"'+(String(item.periodId)===centerStoragePeriod?' selected':'')+'>'+esc(item.label)+'</option>').join('');
    const options=dates.map(date=>'<option value="'+esc(date)+'"'+(date===storageDay?' selected':'')+'>'+dayNo(date)+' — '+esc(date)+'</option>').join('');
    return '<aside class="edm-ie-storage"><div class="edm-ie-storage-head">'+(standaloneCenter()?'<strong>الاحتياط وسلة الانتظار</strong>':'<strong>صندوق التخزين</strong>')+
      '<label>تاريخ فحص الإتاحة <select data-editor-day>'+options+'</select></label>'+
      (standaloneCenter()?'<label>الفترة <select data-center-storage-period>'+centerPeriodOptions+'</select></label>':'')+'<div class="filters">'+
      '<button type="button" data-editor-filter="all" class="'+(storageFilter==='all'?'active':'')+'">الكل</button>'+
      '<button type="button" data-editor-filter="available" class="'+(storageFilter==='available'?'active':'')+'">متاح</button>'+
      '<button type="button" data-editor-filter="busy" class="'+(storageFilter==='busy'?'active':'')+'">عليه التزام</button></div>'+
      '<small>بلا تكليف: '+unassigned.length+' · الحفظ المؤقت: '+held.length+'</small></div>'+
      '<section class="edm-ie-staging" data-editor-staging-drop>'+
      '<header><strong>صندوق تخزين بطاقات اللجان</strong><span>'+stagedEntries.length+'</span></header>'+
      '<p>اسحب بطاقة اللجنة إلى هنا مؤقتاً؛ تبقى اللجنة وتفاصيلها محفوظة حتى تعيين مراقب بديل.</p>'+
      (stagedEntries.map(item=>'<article class="edm-ie-staged-card" draggable="true" data-editor-drag="staged-seat" data-editor-uid="'+esc(item.uid)+
        '" data-editor-slot="'+esc(item.slot)+'"><div><b>لجنة '+esc(item.row.committeeNum??item.row.committeeLabel??item.uid)+'</b>'+
        '<span>'+esc(stageName(stageKey(item.row)))+' · '+esc(item.row.subject||'المادة غير محددة')+'</span>'+
        '<small>'+esc(dateKey(item.row.date))+' · '+esc(item.row.start||'')+' – '+esc(item.row.end||'')+
        ' · '+(item.slot==='inv1'?'المراقب الأول':'المراقب الثاني')+'</small></div>'+
        '<button type="button" data-editor-unstage="'+esc(item.key)+'">إعادة إلى مقعد اللجنة</button></article>').join('')||
        '<div class="edm-ie-empty">لا توجد بطاقات لجان مخزنة.</div>')+
      '</section><div class="edm-ie-pools" data-editor-storage-drop>'+
      '<section class="edm-ie-pool" data-editor-pool="unassigned">'+(standaloneCenter()?'<h3>الاحتياط المتاح</h3><p>حسب الفترة المختارة؛ يُتحقق من مادة اللجنة والوقت قبل النقل.</p>':'<h3>صندوق المعلمين بلا تكليف</h3><p>يعرض افتراضياً المعلمين غير الموزعين والمتاحين في اليوم المحدد فقط؛ ويُستبعد من لديهم اختبار في مادتهم أو تفريغ للتصحيح.</p>')+
      (unassigned.map(item=>renderPerson(item,false)).join('')||'<div class="edm-ie-empty">لا يوجد معلمون بلا تكليف.</div>')+'</section>'+
      '<section class="edm-ie-pool" data-editor-pool="held"><h3>صندوق الحفظ المؤقت</h3><p>معلمون أُخرجوا من مقاعدهم يدوياً؛ تبقى التزاماتهم السابقة محفوظة ويمكن إعادتهم إلى الصندوق الأول.</p>'+
      (held.map(item=>renderPerson(item,true)).join('')||'<div class="edm-ie-empty">لا يوجد معلمون في الحفظ المؤقت.</div>')+'</section></div>'+
      '<footer><span>ت = تصحيح</span><span>ط = مراقبة الدور</span><span>خ = اللجنة الخاصة</span><span>م = تكليف مدفوع للثاني عشر</span></footer></aside>';
  }
  function releaseRowMatchesTeacher(teacher,row) {
    const source=teacher?.source||teacher;
    const date=dateKey(row?.releaseDate||row?.savedReleaseDate||row?.date);
    const groupId=String(row?.groupId||'').trim();
    const keys=Array.isArray(row?.subjectMatchKeys)?row.subjectMatchKeys:
      Array.isArray(row?.matchSubjects)?row.matchSubjects:(row?.subjectKey?[row.subjectKey]:[]);
    const stages=Array.isArray(row?.stageIds)&&row.stageIds.length?row.stageIds:(row?.stageId?[row.stageId]:[]);
    if(!source||!date||!groupId||!keys.length||!stages.length)return false;
    const tokens=new Set();
    stages.forEach(stage=>keys.forEach(key=>{
      if(String(key||'').trim())tokens.add('__release__:'+groupId+'|'+String(stage)+'|'+String(key)+
        (row?.releaseScope?'|'+String(row.releaseScope):''));
    }));
    return tokens.size>0&&ConstraintValidator.isGradingReleaseDay(source,date,{[date]:tokens});
  }
  function hoursReportSettings() {
    return typeof ExamConfig!=='undefined'&&ExamConfig.HOURS_REPORT_SETTINGS
      ? ExamConfig.HOURS_REPORT_SETTINGS : null;
  }
  function monitoringQuotaHours() {
    const configured=Number(state?.monitoringQuotaHours);
    if(Number.isFinite(configured)&&configured>0)return configured;
    const fallback=Number(hoursReportSettings()?.defaultQuotaHours);
    return Number.isFinite(fallback)&&fallback>0?fallback:0;
  }
  function renderTeacherDayMatrix(rows,which,stats,onlyTeacherIds=null) {
    const context=activeRenderContext?.rows===rows?activeRenderContext:buildRenderContext(rows);
    const allPeople=context.roster||roster();
    const onlyIds=onlyTeacherIds instanceof Set?onlyTeacherIds:null;
    const people=onlyIds?allPeople.filter(teacher=>onlyIds.has(String(teacher.id||''))):allPeople;
    const floorSchedule=Array.isArray(state?.examSchedule)?state.examSchedule:[];
    const activeFloorPeriods=new Set(floorSchedule
      .filter(exam=>['grade9','grade10','grade11'].includes(String(exam.stageId||'')))
      .map(exam=>dateKey(exam.date)+'|'+String(getExamPeriodId(exam))));
    const floorRows=(Array.isArray(state?.floorMonitorAssignments)?state.floorMonitorAssignments:[])
      .filter(item=>activeFloorPeriods.has(dateKey(item.date)+'|'+String(getExamPeriodId(item))));
    const specialRows=window.ExamSpecialCommittee?.getPrintRecords?.()||[];
    const reserveRows=Array.isArray(state?.reserveTeacherAssignments)?state.reserveTeacherAssignments:[];
    const releaseRows=(Array.isArray(state?.gradingReleaseSchedule)?state.gradingReleaseSchedule:[])
      .filter(item=>item&&['released','invalid'].includes(String(item.status||''))&&
        dateKey(item.releaseDate||item.savedReleaseDate||item.date));
    const dateSet=new Set(rows.map(row=>dateKey(row.date)).filter(Boolean));
    releaseRows.forEach(item=>dateSet.add(dateKey(item.releaseDate||item.savedReleaseDate||item.date)));
    floorRows.forEach(item=>{const key=dateKey(item.date);if(key)dateSet.add(key);});
    specialRows.forEach(item=>{const key=dateKey(item.date);if(key)dateSet.add(key);});
    reserveRows.forEach(item=>{const key=dateKey(item.date);if(key)dateSet.add(key);});
    const dates=[...dateSet].sort();
    if(!people.length||!dates.length)return '<div class="edm-ie-matrix-empty">لا توجد بيانات معلمين أو أيام لعرضها.</div>';

    // Build one indexed projection before rendering any row: rendering 72+ teachers
    // across every official date stays linear in the number of real duties.
    const floorByTeacherDate=new Map(),specialByTeacherDate=new Map();
    const correctionByTeacherDate=new Map(),correctionRowsByTeacher=new Map();
    const reserveByTeacherDate=new Map();
    const addToIndex=(index,key,value)=>{
      if(!index.has(key))index.set(key,[]);
      index.get(key).push(value);
    };
    reserveRows.forEach(item=>{
      const id=String(item.teacherId||'').trim(),date=dateKey(item.date);
      if(id&&date)addToIndex(reserveByTeacherDate,id+'|'+date,item);
    });
    floorRows.forEach(item=>{
      const id=String(item.teacherId||'').trim(),date=dateKey(item.date);
      if(id&&date)addToIndex(floorByTeacherDate,id+'|'+date,item);
    });
    specialRows.forEach(item=>{
      const date=dateKey(item.date);
      if(!date)return;
      const ids=new Set([item.inv1?.id,item.inv2?.id,item.inv1Id,item.inv2Id]
        .map(value=>String(value||'').trim()).filter(Boolean));
      ids.forEach(id=>addToIndex(specialByTeacherDate,id+'|'+date,item));
    });
    releaseRows.forEach(item=>{
      const date=dateKey(item.releaseDate||item.savedReleaseDate||item.date);
      people.forEach(teacher=>{
        const id=String(teacher.id||'').trim();
        if(!id||!releaseRowMatchesTeacher(teacher,item))return;
        addToIndex(correctionByTeacherDate,id+'|'+date,item);
        addToIndex(correctionRowsByTeacher,id,item);
      });
    });

    const query=searchQuery.trim().toLocaleLowerCase('ar');
    const sortedPeople=sortTeachersByActualHours(people,stats);
    const baseTeacherOrder=new Map(sortedPeople.map((teacher,index)=>[String(teacher.id||''),index]));
    const badgeDataByTeacher=new Map(),priorityByTeacher=new Map(),queryMatchByTeacher=new Map();
    const preferredDate=dates.includes(storageDay)?storageDay:dates[0];
    const dutyPeriod=item=>String(getExamPeriodId(item)||item?.periodId||'').trim();
    const intervalsOverlap=(a,b)=>{
      const aStart=Number(a?.startMin),aEnd=Number(a?.endMin),bStart=Number(b?.startMin),bEnd=Number(b?.endMin);
      return Number.isFinite(aStart)&&Number.isFinite(aEnd)&&Number.isFinite(bStart)&&Number.isFinite(bEnd)&&
        aEnd>aStart&&bEnd>bStart&&aStart<bEnd&&bStart<aEnd;
    };
    people.forEach(teacher=>{
      const id=String(teacher.id||'');
      const buckets={available:[],reserve:[],floor:[],committee:[],special:[],correction:[],exception:[],conflict:[]};
      dates.forEach(date=>{
        const key=id+'|'+date;
        const assignments=context.assignedByTeacherDate.get(key)||[];
        const reserves=reserveByTeacherDate.get(key)||[];
        const floors=floorByTeacherDate.get(key)||[];
        const specials=specialByTeacherDate.get(key)||[];
        const corrections=correctionByTeacherDate.get(key)||[];
        const excused=ConstraintValidator.isExcused(teacher,date);
        const subjectConflict=(context.rowsByDate.get(date)||[])
          .some(row=>ConstraintValidator.isSubjectConflict(teacher,row));
        if(reserves.length)buckets.reserve.push(date);
        if(floors.length)buckets.floor.push(date);
        if(assignments.length)buckets.committee.push(date);
        if(specials.length)buckets.special.push(date);
        if(corrections.length)buckets.correction.push(date);
        if(excused)buckets.exception.push(date);
        const dutyCount=assignments.length+reserves.length+floors.length+specials.length+corrections.length;
        const duplicateCommitteeOverlap=assignments.some((row,index)=>
          assignments.slice(index+1).some(other=>intervalsOverlap(row,other)));
        const reserveCommitteeConflict=reserves.some(reserve=>
          assignments.some(row=>dutyPeriod(reserve)&&dutyPeriod(reserve)===dutyPeriod(row)));
        const floorCommitteeConflict=floors.some(floor=>
          assignments.some(row=>dutyPeriod(floor)&&dutyPeriod(floor)===dutyPeriod(row)));
        const correctionConflict=corrections.length>0&&
          (assignments.length>0||reserves.length>0||floors.length>0||specials.length>0);
        const specialCommitteeConflict=assignments.length>0&&hasSpecialDutyOverlapOnDate(teacher,date,rows);
        if((excused&&dutyCount>0)||subjectConflict&&assignments.length>0||
          duplicateCommitteeOverlap||reserveCommitteeConflict||floorCommitteeConflict||
          correctionConflict||specialCommitteeConflict)buckets.conflict.push(date);
        const dayState=statusOnDay(teacher,date,rows);
        if(!dutyCount&&!excused&&!subjectConflict&&
          ['available','available-paid'].includes(String(dayState?.type||'')))buckets.available.push(date);
      });
      badgeDataByTeacher.set(id,buckets);
      const hasOnFocus=key=>(buckets[key]||[]).includes(preferredDate);
      const priority=hasOnFocus('available')?0:
        (hasOnFocus('correction')||hasOnFocus('exception')||hasOnFocus('conflict'))?3:
        (hasOnFocus('reserve')||hasOnFocus('floor'))?1:
        (hasOnFocus('committee')||hasOnFocus('special'))?2:4;
      priorityByTeacher.set(id,priority);
      const text=(teacherName(teacher)+' '+String(teacher.subject||'')).toLocaleLowerCase('ar');
      const committeeMatch=dates.some(date=>(context.assignedByTeacherDate.get(id+'|'+date)||[])
        .some(row=>('لجنة '+String(row.committeeNum||row.committeeLabel||row.uid)+' '+String(row.subject||''))
          .toLocaleLowerCase('ar').includes(query)));
      queryMatchByTeacher.set(id,!!query&&(text.includes(query)||committeeMatch));
    });
    // Search ranks matching teachers first, but never removes any of the 72 directory rows.
    const orderedFiltered=people.slice().sort((a,b)=>{
      const aId=String(a.id||''),bId=String(b.id||'');
      const matchDelta=Number(queryMatchByTeacher.get(bId)===true)-Number(queryMatchByTeacher.get(aId)===true);
      return matchDelta||
        Number(priorityByTeacher.get(aId)??4)-Number(priorityByTeacher.get(bId)??4)||
        Number(baseTeacherOrder.get(aId)??0)-Number(baseTeacherOrder.get(bId)??0);
    });
    const sortedTeacherOrder=new Map(orderedFiltered.map((teacher,index)=>[String(teacher.id||''),index]));
    const matchedTeacherCount=orderedFiltered.filter(teacher=>queryMatchByTeacher.get(String(teacher.id||''))===true).length;
    const badgeLabels=[
      ['available','متاح'],['reserve','احتياط'],['floor','مراقب الدور'],['committee','لجان'],
      ['special','لجنة خاصة'],['correction','تصحيح (ت)'],['exception','استثناء/إعفاء'],['conflict','تعارض']
    ];
    const teacherBadges=teacher=>badgeLabels.map(([key,label])=>{
      const values=badgeDataByTeacher.get(String(teacher?.id||''))?.[key]||[];
      return values.length?'<span class="matrix-status-badge '+key+'" title="'+esc(label+' · '+values.join('، '))+'">'+
        label+'</span>':'';
    }).join('');

    const dayLabel=date=>{
      const parts=String(date||'').split('/').map(Number);
      if(parts.length!==3||!parts.every(Number.isFinite))return {day:dayNo(date),short:date};
      const dateObject=new Date(Date.UTC(parts[0],parts[1]-1,parts[2]));
      const weekday=new Intl.DateTimeFormat('ar-OM',{weekday:'long',timeZone:'UTC'}).format(dateObject);
      return {day:weekday,short:String(parts[2]).padStart(2,'0')+'/'+String(parts[1]).padStart(2,'0')};
    };
    const periodTwo=row=>String(getExamPeriodId(row)||row.periodNumber||row.period||'')==='2';
    const committeeMarkup=(row,slot,teacherId)=>{
      const editable=which==='edit'||which==='proposal';
      const isSelected=String(selected?.fromUid||'')===String(row.uid)&&
        String(selected?.fromSlot||'')===String(slot)&&String(selected?.teacherId||'')===teacherId;
      const cardClass=paid(row)?'card-g12':(periodTwo(row)?'card-p2':'card-p1');
      const label='لجنة رقم '+String(row.committeeNum??row.committeeLabel??row.uid);
      const cardTag=editable?'button':'div';
      const freeDayAction=which==='edit'&&teacherId&&rosterTeacher(teacherId)
        ?'<button type="button" class="matrix-free-day" data-editor-free-day data-editor-free-day-uid="'+esc(row.uid)+
          '" data-editor-free-day-slot="'+slot+'" data-editor-free-day-teacher="'+esc(teacherId)+'" title="استبدال جميع تكليفات هذا المعلم في هذا اليوم ببدلاء متاحين">إفراغ اليوم</button>'
        :'';
      const rotateId=movementSeatId(row.uid,slot),rotationPicked=rotationSeatIds.includes(rotateId);
      const crossRotationPicked=crossDutyRotationSources.some(item=>item.kind==='committee'&&
        String(item.uid)===String(row.uid)&&String(item.slot)===String(slot));
      const rotateAction=which==='edit'&&teacherId&&!paid(row)&&['grade9','grade10','grade11'].includes(stageKey(row))
        ?'<button type="button" class="matrix-rotate-pick" data-editor-rotate-pick data-editor-rotate-uid="'+esc(row.uid)+
          '" data-editor-rotate-slot="'+slot+'" aria-pressed="'+(rotationPicked?'true':'false')+'">'+(rotationPicked?'إلغاء التدوير':'تدوير +')+'</button>':'';
      return '<div class="matrix-task-wrap"><'+cardTag+(editable?' type="button"':'')+' class="matrix-task committee '+cardClass+' stage-'+stageKey(row)+(isSelected?' selected':'')+'"'+
        (editable?' draggable="true" tabindex="0" aria-pressed="'+(isSelected?'true':'false')+
          '" data-editor-matrix-select="true" data-editor-drag="seat" data-editor-drop="true" data-editor-uid="'+esc(row.uid)+'" data-editor-slot="'+slot+'"':'')+(standaloneCenter()?' data-center-teacher="'+esc(teacherId)+'"':'')+'>'+
        '<b>'+esc(label)+'</b><span>'+esc(stageName(stageKey(row)))+' · '+esc(row.subject||'المادة غير محددة')+'</span>'+
        '<small>'+esc(row.start||'')+' – '+esc(row.end||'')+' · '+fmtHours(committeeHours(row))+' س</small></'+cardTag+'>'+rotateAction+freeDayAction+'</div>';
    };
    const header='<thead><tr><th class="matrix-index-head">م</th><th class="matrix-teacher-head">اسم المعلم / التخصص</th>'+
      dates.map(date=>{
        const label=dayLabel(date);
        return '<th class="matrix-day-head"><strong>'+esc(label.day)+'</strong><small>'+esc(label.short)+'</small></th>';
      }).join('')+
      '<th class="matrix-days-head">أيام<br>المراقبة</th>'+
      '<th class="matrix-core-head">ساعات<br>(9–11)</th>'+
      '<th class="matrix-g12-head">مراقبة<br>الثاني عشر ★</th>'+
      '<th class="matrix-total-head">إجمالي<br>الساعات</th></tr></thead>';

    const quotaHours=monitoringQuotaHours();
    const centerMaxLoad=standaloneCenter()?Math.max(1,...Array.from(stats.values(),item=>item.slots?.length||0)):1;
    const body=orderedFiltered.map(teacher=>{
      const teacherId=String(teacher.id||'');
      const canMoveCorrection=which==='edit'&&
        (correctionRowsByTeacher.get(teacherId)||[]).some(item=>item.policyLocked!==true);
      const cells=dates.map(date=>{
        const key=teacherId+'|'+date,tasks=[];
        const assigned=context.assignedByTeacherDate.get(key)||[];
        assigned.forEach(row=>{
          ['inv1','inv2'].forEach(slot=>{
            if(String(row[slot]?.id||'')!==teacherId)return;
            tasks.push(committeeMarkup(row,slot,teacherId));
          });
        });
        (specialByTeacherDate.get(key)||[]).forEach(item=>tasks.push(
          '<div class="matrix-task special"><b>اللجنة الخاصة / اللقاء</b><span>'+
          esc(item.stageLabel||item.grade||'تكليف خاص')+'</span><small>'+
          esc(item.committeeNum||item.committeeLabel||'خاصة')+' · '+esc(item.start||'')+' – '+esc(item.end||'')+'</small></div>'
        ));
        (reserveByTeacherDate.get(key)||[]).forEach(item=>{
          const reserveId=String(item.teacherId||'');
          const manualOnly=item.manualOnly===true;
          const reserveName=teacherName(teacher);
          const reserveSelected=selectedDutySource?.kind==='reserve'&&
            selectedDutySource.teacherId===reserveId&&selectedDutySource.date===date&&
            selectedDutySource.periodId===String(item.periodId||'');
          const reserveTag=which==='edit'&&!manualOnly?'button':'div';
          tasks.push('<'+reserveTag+(reserveTag==='button'?' type="button"':'')+
            ' class="matrix-task reserve '+(reserveSelected?'selected':'')+
             (crossDutyRotationSources.some(source=>source.kind==='reserve'&&source.key===date+'|'+String(item.periodId||'')+'|'+reserveId)?' cross-duty-rotation-selected':'')+'"'+
            (reserveTag==='button'?' data-editor-duty-source="true" data-editor-duty-type="reserve"'+
              ' data-editor-duty-date="'+esc(date)+'" data-editor-duty-period="'+esc(item.periodId)+'"'+
              ' data-editor-duty-teacher="'+esc(reserveId)+'" tabindex="0"':'')+'>'+
            '<b>الاحتياط</b><span>'+esc(reserveName)+'</span><small>'+esc(item.periodLabel||item.periodId||'')+
            (manualOnly?' · إدخال يدوي':' · تكليف محفوظ')+'</small></'+reserveTag+'>');
        });
        (floorByTeacherDate.get(key)||[]).forEach(item=>{
          const floorTeacherId=String(item.teacherId||'');
          const manualOnly=item.manualOnly===true;
          const subjectKey=String(item.subjectKey||'');
          const floorLabel=String(state?.floorMonitorSubjectLabels?.[date+'|'+String(item.periodId||'')+'|'+subjectKey]||
            item.subjectLabel||item.subject||subjectKey||'');
          const floorSelected=selectedDutySource?.kind==='floor'&&
            selectedDutySource.teacherId===floorTeacherId&&selectedDutySource.date===date&&
            selectedDutySource.periodId===String(item.periodId||'')&&selectedDutySource.subjectKey===subjectKey;
          const floorTag=which==='edit'&&!manualOnly?'button':'div';
          tasks.push('<'+floorTag+(floorTag==='button'?' type="button"':'')+
            ' class="matrix-task floor card-supervisor '+(floorSelected?'selected':'')+
             (crossDutyRotationSources.some(source=>source.kind==='floor'&&source.key===date+'|'+String(item.periodId||'')+'|'+subjectKey+'|'+floorTeacherId)?' cross-duty-rotation-selected':'')+'"'+
            (floorTag==='button'?' data-editor-duty-source="true" data-editor-duty-type="floor"'+
              ' data-editor-duty-date="'+esc(date)+'" data-editor-duty-period="'+esc(item.periodId)+'"'+
              ' data-editor-duty-subject="'+esc(subjectKey)+'" data-editor-duty-teacher="'+esc(floorTeacherId)+'" tabindex="0"':'')+'>'+
            '<b>مراقبة الدور</b><span>'+esc(teacherName(teacher))+' · '+esc(floorLabel)+'</span><small>'+
            esc(item.periodLabel||item.periodId||'')+' · '+esc(item.start||'')+' – '+esc(item.end||'')+
            (manualOnly?' · إدخال يدوي':' · تكليف محفوظ')+'</small></'+floorTag+'>');
        });
        (correctionByTeacherDate.get(key)||[]).forEach(item=>{
          const invalid=item.status==='invalid';
          const movable=which==='edit'&&item.policyLocked!==true;
          const releaseKey=String(item.key||'');
          tasks.push('<div class="matrix-task '+(invalid?'release-warning':'correction card-correction')+'"'+
            (movable?' draggable="true" data-editor-drag="correction" data-editor-correction-key="'+esc(releaseKey)+
              '" data-editor-source-date="'+esc(date)+'" data-editor-teacher="'+esc(teacherId)+'"':'')+'>'+
            '<b>'+(invalid?'موعد تصحيح يحتاج مراجعة':'تصحيح (ت)')+'</b><span>'+esc(item.subjectLabel||item.groupLabel||'تفريغ للتصحيح')+
            ' · '+esc(item.stageLabel||'')+'</span>'+
            (invalid?'<small>'+esc(item.statusLabel||'التاريخ المختار غير مستوفٍ للسياسة')+'</small>':
              (movable?'<small>اسحب البطاقة لنقل موعد التفريغ للمجموعة كاملة</small>':'<small>موعد تصحيح مثبت حسب إعدادات النظام</small>'))+
            '</div>');
        });
        const correctionDrop=canMoveCorrection
          ?' data-editor-correction-drop="true" data-editor-target-date="'+esc(date)+
            '" data-editor-target-teacher="'+esc(teacherId)+'"':'';
        const editableMatrix=['edit','proposal'].includes(which);
        const matrixDrop=editableMatrix
          ?' data-editor-matrix-drop="true" aria-label="خلية نقل إلى '+esc(teacherName(teacher))+' بتاريخ '+esc(date)+
            '" data-editor-target-date="'+esc(date)+'" data-editor-target-teacher="'+esc(teacherId)+'"':'';
        const matrixKeyboardTarget=editableMatrix
          ?'<button type="button" class="matrix-keyboard-target" aria-label="نقل بطاقة اللجنة إلى '+esc(teacherName(teacher))+
            ' بتاريخ '+esc(date)+'" title="نقل إلى هذه الخلية"><span aria-hidden="true">↵</span></button>':'';
        return '<td class="matrix-cell" data-editor-matrix-date="'+esc(date)+'"'+matrixDrop+correctionDrop+'>'+
          (tasks.length?tasks.join(''):'<div class="matrix-empty" aria-label="لا يوجد تكليف"> </div>')+
          matrixKeyboardTarget+'</td>';
      }).join('');
      const stat=stats?.get(teacherId)||{};
      const coreHours=Number(stat.coreHours)||0,paidHours=Number(stat.paidHours)||0,totalHours=coreHours+paidHours;
      const allDutyDays=new Set([...(stat.coreDays||[]),...(stat.paidDays||[])]);
      const monitorsGrade12=Number(stat.paidCount||0)>0||allDutyDays.size>0&&(stat.paidDays?.size||0)>0;
      const order=Number(sortedTeacherOrder.get(teacherId)??0);
      const progress=quotaHours>0?Math.max(0,Math.min(100,Math.round(totalHours/quotaHours*100))):0;
      const progressTone=quotaHours>0&&totalHours>=quotaHours?'is-complete':
        (quotaHours>0&&totalHours>=quotaHours*.85?'is-near':'');
      const g12=monitorsGrade12
        ?'<span class="matrix-grade12-mark is-yes" aria-label="يراقب الثاني عشر">✓</span>'
        :'<span class="matrix-grade12-mark is-no" aria-label="لا يراقب الثاني عشر">–</span>';
      return '<tr data-editor-matrix-teacher="'+esc(teacherId)+'" data-editor-matrix-order="'+String(order)+'">'+
        '<td class="matrix-index">'+String(order+1)+'</td>'+
        '<th class="matrix-teacher"><b>'+esc(teacherName(teacher))+'</b><small>'+esc(teacher.subject||'التخصص غير محدد')+'</small>'+
        '<div class="matrix-status-badges">'+teacherBadges(teacher)+'</div>'+
        (standaloneCenter()?'<div class="center-row-load" data-center-teacher="'+esc(teacherId)+'"><meter min="0" max="'+centerMaxLoad+'" value="'+(stat.slots?.length||0)+'"></meter> '+(stat.slots?.length||0)+' تكليف • '+fmtHours(totalHours)+' س</div>':'')+'</th>'+
        cells+
        '<td class="matrix-days">'+String(allDutyDays.size)+'</td>'+
        '<td class="matrix-core-total">'+fmtHours(coreHours)+' س</td>'+
        '<td class="matrix-grade12-total">'+g12+'</td>'+
        '<td class="matrix-total"><strong>'+fmtHours(totalHours)+' س</strong><span class="matrix-total-progress '+progressTone+'" aria-hidden="true"><i style="width:'+progress+'%"></i></span></td>'+
        '</tr>';
    }).join('');
    return '<div class="matrix-roster-caption">دليل المعلمين: '+people.length+' اسم؛ البحث يقدّم الأسماء المطابقة دون إخفاء بقية المعلمين.'+
      (query?' · '+matchedTeacherCount+' نتيجة مطابقة':' · جميع الأسماء معروضة')+'</div>'+
      '<div class="edm-ie-matrix-scroll"><table class="edm-ie-matrix report-table">'+header+'<tbody>'+
      (body||'<tr><td colspan="'+(dates.length+6)+'" class="edm-ie-matrix-empty">لا توجد بيانات معلمين لعرضها.</td></tr>')+
      '</tbody></table></div>';
  }
  function renderHoursHeader(rows) {
    const dates=[...new Set((rows||[]).map(row=>dateKey(row.date)).filter(Boolean))].sort();
    const dateRange=dates.length?dates[0]+' — '+dates[dates.length-1]:'فترة الاختبارات';
    const today=new Date().toLocaleDateString('ar-OM',{timeZone:'Asia/Muscat'});
    const context=window.getExamSchoolDisplayContext?.()||{};
    const official=[context.countryName,context.ministryName].filter(Boolean).join(' • ');
    const subtitle=[String(context.termLabel||'').trim(),dateRange].filter(Boolean).join(' • ');
    return '<header class="hours-interactive-header">'+
      '<div class="hours-header-right"><strong>'+esc(official)+'</strong><span>'+esc(context.schoolName||'')+'</span></div>'+
      '<div class="hours-header-center"><h2>كشف رصد ساعات المراقبة الفعلية</h2><span>'+esc(subtitle)+'</span></div>'+
      '<div class="hours-header-left"><strong>إدارة الكنترول والاختبارات</strong><span>تاريخ العرض: '+esc(today)+'</span></div>'+
      '</header>';
  }
  function renderHoursKpis(rows,stats) {
    const teachers=roster(),dates=[...new Set((rows||[]).map(row=>dateKey(row.date)).filter(Boolean))];
    let totalHours=0,grade12Count=0;
    Array.from(stats instanceof Map?stats.values():[]).forEach(stat=>{
      totalHours+=(Number(stat.coreHours)||0)+(Number(stat.paidHours)||0);
      if(Number(stat.paidCount||0)>0)grade12Count++;
    });
    const values=[
      ['إجمالي المعلمين',String(teachers.length),'people'],
      ['أيام الاختبارات',String(dates.length),'calendar'],
      ['إجمالي الساعات',fmtHours(totalHours)+' س','hours'],
      ['مكلفون بالثاني عشر ★',String(grade12Count),'grade12']
    ];
    return '<div class="edm-ie-kpis hours-sheet-kpis" aria-label="مؤشرات كشف رصد ساعات المراقبة">'+
      values.map(item=>'<div><small>'+item[0]+'</small><strong>'+item[1]+'</strong></div>').join('')+
      '</div>';
  }
  function renderHoursFooter() {
    return '<footer class="hours-sheet-footer"><div class="hours-sheet-legend">'+
      '<span><i class="p1"></i>الفترة الأولى (9–11)</span><span><i class="p2"></i>الفترة الثانية (ف 2)</span>'+
      '<span><i class="g12"></i>الثاني عشر (★ 12)</span><span><i class="correction"></i>تصحيح</span>'+
      '<span><i class="supervisor"></i>مراقب دور</span><span><i class="empty"></i>يوم مفرّغ</span>'+
      '</div><div class="hours-sheet-signatures"><span>منسق الكنترول والاختبارات <b>التوقيع</b></span>'+
      '<span>مدير المدرسة <b>التوقيع والاعتماد</b></span></div></footer>';
  }
function renderKpis(rows,computed,validationDeferred=false) {
    const s=computed||summary(rows),m=s.metrics;
    const dayEquityValue=s.measured>=2?m.daysPct+'%':'—';
    const dayEquityNote=s.measured>=2
      ? 'قورِن '+s.measured+' · استُبعد '+s.excludedOne+' (يوم واحد)'
      : 'لا توجد مقارنة كافية · استُبعد '+s.excludedOne+' (يوم واحد)';
    return '<div class="edm-ie-kpis"><div><small>إجمالي اللجان</small><strong>'+s.total+'</strong></div>'+
      '<div><small>المقاعد الشاغرة</small><strong class="'+(s.vacancies?'warn':'')+'">'+s.vacancies+'</strong></div>'+
      '<div><small>المراقبون الفعليون 9–11</small><strong>'+s.activeTeachers+'</strong></div>'+
      '<div><small>التكليفات المدفوعة 12</small><strong>'+s.paidCount+'</strong></div>'+
      '<div><small>عدالة الساعات 9–11</small><strong>'+m.hoursPct+'%</strong><small>فارق الساعات '+fmtHours(s.spreadHours)+' س</small></div>'+
      '<div><small>عدالة الأيام 9–11</small><strong>'+dayEquityValue+'</strong><small>'+dayEquityNote+'</small></div>'+
      '<div><small>عدالة الفترات 9–11</small><strong>'+m.afternoonPct+'%</strong></div>'+
      '<div><small>السلامة'+(validationDeferred?' (آخر تحقق)':'')+'</small><strong class="'+(m.safetyPct===100?'':'warn')+'">'+m.safetyPct+'%</strong></div></div>';
  }
  function ensureRoot() {
    const notice=byId('edm-proposal-notice');if(!notice)return null;
    root=byId(ROOT_ID);
    if(!root){root=document.createElement('section');root.id=ROOT_ID;root.className='edm-ie-shell hidden';
      root.setAttribute('aria-label','محرر التوزيع التفاعلي');notice.insertAdjacentElement('afterend',root);}
    return root;
  }
  function ensureStyles() {
    if(byId('edm-ie-style'))return;
    const id='#'+ROOT_ID;
    const lines=[
      id+'{margin:12px 0 18px;padding:12px;border:1px solid #cbd5e1;border-radius:18px;background:linear-gradient(145deg,#f8fafc,#ffffff);color:#0F2A44}',
      id+' .head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}',
      id+' h2{margin:0;color:#0F2A44;font-size:16px;font-weight:950}',
      id+' .hint{margin:4px 0 10px;color:#52647a;font-size:10px;line-height:1.7}',
      id+' .status{padding:5px 9px;border-radius:20px;background:#FEF3C7;color:#78350F;font-size:10px;font-weight:900}',
      id+' .actions{display:flex;gap:6px;flex-wrap:wrap}',
      id+' button{font:inherit;cursor:pointer}'+id+' button:disabled{opacity:.4;cursor:not-allowed}',
      id+' .btn{padding:7px 10px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;color:#0F2A44;font-size:10px;font-weight:900}',
      id+' .btn.primary{background:#0F2A44;border-color:#C59B27;color:#fff}',
      id+' .edm-ie-kpis{display:grid;grid-template-columns:repeat(4,minmax(105px,1fr));gap:7px;margin:10px 0}',
      id+' .edm-ie-kpis>div{padding:8px;border:1px solid #cbd5e1;border-radius:11px;background:#fff;display:flex;flex-direction:column;gap:4px}',
      id+' .edm-ie-kpis small{font-size:9px;color:#52647a;font-weight:800}'+id+' .edm-ie-kpis strong{font-size:17px;color:#0F2A44;font-weight:950}',
      id+' .edm-ie-kpis strong.warn{color:#b45309}',
      id+' .tools{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:8px;background:#F1F5F9;border:1px solid #CBD5E1;border-radius:11px;margin:9px 0}',
      id+' .tools input{min-width:180px;flex:1;min-height:32px;border:1px solid #cbd5e1;border-radius:8px;padding:5px 9px;font-size:10px}',
      id+' .main{display:grid;grid-template-columns:minmax(0,1fr) clamp(224px,17vw,240px);gap:10px;align-items:start;overflow:visible}',
      id+' .edm-ie-board-wrap{min-width:0;overflow-x:auto}'+id+' .edm-ie-board{min-width:980px;display:grid;gap:10px}',
      id+' .edm-ie-day{border:1px solid #CBD5E1;border-radius:13px;background:#fff;overflow:hidden}',
      id+' .edm-ie-day-header{display:flex;justify-content:space-between;padding:8px 10px;background:linear-gradient(105deg,#0B1F33 0%,#0F2A44 60%,#1E4976 100%);border-bottom:3px solid #C59B27;color:white;font-size:11px;font-weight:900}',
      id+' .edm-ie-columns{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;padding:7px}',
      id+' .edm-ie-column{min-width:0;padding:5px;border:1px solid #dbeafe;border-radius:10px;background:#f8fbff;display:flex;flex-direction:column;gap:6px}',
      id+' .edm-ie-seats{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}',
      id+' .edm-ie-column.stage-grade10{background:#f0fdfa;border-color:#99f6e4}'+id+' .edm-ie-column.stage-grade11{background:#fffbeb;border-color:#e8c986}'+id+' .edm-ie-column.stage-grade12{background:#f1f5f9;border-color:#d6b86a}',
      id+' .edm-ie-column>header{display:flex;justify-content:space-between;padding:4px;color:#075985;font-size:11px;font-weight:900}'+id+' .stage-grade10>header{color:#0f766e}'+id+' .stage-grade11>header{color:#92400e}'+id+' .stage-grade12>header{color:#0b192c}',
      id+' .stage-grade11 .edm-ie-committee{border-color:#ead6a8;background:#fffdf7}'+id+' .stage-grade12 .edm-ie-committee{border-color:#d6b86a;background:#fff}',
      id+' .stage-grade12 .edm-ie-committee>header{border-bottom-color:#e6d6a8}'+id+' .stage-grade12 .edm-ie-committee>header strong{color:#0b192c}',
      id+' .stage-grade12 .edm-ie-subject b{background:#0b192c;color:#fbbf24;padding:1px 4px;border-radius:4px}',
      id+' .edm-ie-committee{padding:6px;border:1px solid #dbe3ec;border-radius:9px;background:white}'+id+' .stage-grade12 .committee{border-color:#f3d18a;background:#fffdf5}',
      id+' .edm-ie-committee>header{display:flex;justify-content:space-between;gap:4px;border-bottom:1px solid #e2e8f0;padding-bottom:4px}'+id+' .edm-ie-committee>header strong{font-size:10px;color:#0f172a}'+id+' .edm-ie-committee>header span{font-size:9px;color:#64748b;direction:ltr}',
      id+' .edm-ie-subject{padding:4px 0;color:#475569;font-size:9px;font-weight:800}'+id+' .edm-ie-subject b{color:#92400e}',
      id+' .edm-ie-seats{display:grid;gap:4px}'+id+' .edm-ie-seat{padding:5px;border:1px solid #dbe3ec;border-radius:8px;background:#f8fafc;margin-top:4px}'+id+' .edm-ie-seat.empty{min-height:48px;border-style:dashed;border-color:#fbbf24;background:#fffbeb;color:#92400e;text-align:center;display:grid;place-content:center}'+id+' .edm-ie-seat.override{background:#f0f9ff;border-color:#38bdf8}',
      id+' .edm-ie-person{display:flex;justify-content:space-between;gap:4px;align-items:flex-start}'+id+' .edm-ie-person[draggable=true]{cursor:grab;user-select:none;-webkit-user-drag:element}'+id+' .edm-ie-person[draggable=true]:active{cursor:grabbing}'+id+' .edm-ie-person strong{display:block;color:#0f172a;font-size:11px;line-height:1.5}'+id+' .edm-ie-person small{display:block;color:#64748b;font-size:9px;line-height:1.5}'+id+' .edm-ie-person b{color:#0369a1}',
      id+' .edm-ie-seat-actions{display:flex;flex-direction:row;gap:4px;flex-shrink:0}'+id+' .edm-ie-seat-actions button{padding:4px 7px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#164e3a;font-size:9px;font-weight:900}'+id+' .edm-ie-seat-actions .store{border-color:#fcd34d;background:#fffbeb;color:#92400e}',
      id+' .edm-ie-meta{margin-top:4px;padding-top:3px;border-top:1px solid #e2e8f0;color:#475569;font-size:9px;line-height:1.55}'+id+' .edm-ie-meta strong{color:#065f46;font-size:10px}'+id+' .edm-ie-tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}',
      id+' .edm-ie-tag{padding:2px 5px;border-radius:5px;font-size:9px;font-weight:900}'+id+' .edm-ie-tag.correction{background:#fef3c7;color:#92400e}'+id+' .edm-ie-tag.floor{background:#e0f2fe;color:#075985}'+id+' .edm-ie-tag.special{background:#e2e8f0;color:#334155}'+id+' .edm-ie-tag.paid{background:#dcfce7;color:#166534}'+id+' .edm-ie-tag.override{background:#dbeafe;color:#1d4ed8}',
      id+' .edm-ie-storage{position:static;top:auto;align-self:start;display:flex;flex-direction:column;width:100%;max-width:245px;height:auto;max-height:none;overflow:visible;box-sizing:border-box;border:1px solid #C59B27;border-radius:12px;background:#fff}'+id+' .edm-ie-storage-head{padding:8px;background:linear-gradient(130deg,#0B1F33,#1E4976);border-bottom:2px solid #C59B27;color:#fff}'+id+' .edm-ie-storage-head>strong{display:block;color:#fff;font-size:11px}',
      id+' .edm-ie-storage-head label{display:flex;align-items:center;justify-content:space-between;gap:4px;margin:6px 0;color:#dbe5ef;font-size:10px}'+id+' .edm-ie-storage-head select{max-width:150px;padding:5px;border:1px solid #b7d4c8;border-radius:6px;font-size:10px}',
      id+' .filters{display:flex;gap:3px;margin:5px 0}'+id+' .filters button{flex:1;padding:5px;border:1px solid #cbd5e1;border-radius:5px;background:white;color:#475569;font-size:9px}'+id+' .filters button.active{background:#0F2A44;color:white;border-color:#C59B27}',
      id+' .edm-ie-storage-list{max-height:65vh;overflow:auto;padding:6px;display:grid;gap:5px}'+id+' .edm-ie-storage-person{padding:6px;border:1px solid #dbe3ec;border-radius:8px;background:#fff}'+id+' .edm-ie-storage-person.available{border-color:#a7f3d0}'+id+' .edm-ie-storage-person.busy{background:#fffbeb;border-color:#fcd34d}',
      id+' .edm-ie-storage-person strong{display:block;color:#0f172a;font-size:11px}'+id+' .edm-ie-storage-person small{display:block;color:#64748b;font-size:9px}'+id+' .edm-ie-storage-person b{display:block;margin-top:4px;color:#92400e;font-size:9px}'+id+' .edm-ie-storage-person button{margin-top:5px;padding:4px 7px;border:1px solid #a7f3d0;border-radius:6px;background:#ecfdf5;color:#166534;font-size:9px;font-weight:900}',
      id+' .edm-ie-storage footer{display:flex;flex-wrap:wrap;gap:7px;padding:8px;color:#52647a;font-size:9px}'+id+' .edm-ie-empty{padding:10px;text-align:center;color:#94a3b8;font-size:10px}'+id+' .notice{padding:8px 10px;margin:8px 0;border:1px solid #cbded4;border-radius:9px;background:#fff;color:#52647a;font-size:10px;line-height:1.7}'+id+' .drop-active{background:#dcfce7!important;border-color:#16a34a!important}',
      id+' .edm-ie-pools{max-height:58vh;min-height:120px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:6px;display:grid;align-content:start;gap:8px;flex:0 1 auto}'+
      id+' .edm-ie-staging{position:static;flex:0 0 auto;max-height:190px;overflow-y:auto;overflow-x:hidden;margin:7px;padding:9px;border:2px dashed #c59b27;border-radius:11px;background:linear-gradient(145deg,#fffbeb,#fff);box-shadow:0 5px 12px rgba(15,23,42,.08)}'+
      id+' .edm-ie-staging.drop-active{background:#fef3c7;border-color:#d97706;outline:2px solid #d97706}'+
      id+' .edm-ie-staging>header{display:flex;justify-content:space-between;gap:8px;color:#713f12;font-size:11px;font-weight:900}'+
      id+' .edm-ie-staging>header span{min-width:22px;padding:2px 6px;border-radius:12px;background:#fbbf24;color:#422006;text-align:center}'+
      id+' .edm-ie-staging>p{margin:4px 0 7px;color:#92400e;font-size:9px;line-height:1.6}'+
      id+' .edm-ie-staged-card{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:6px;padding:7px;border:1px solid #f2d38d;border-radius:8px;background:#fff;color:#713f12}'+
      id+' .edm-ie-staged-card[draggable=true]{cursor:grab;user-select:none;-webkit-user-drag:element}'+id+' .edm-ie-staged-card[draggable=true]:active{cursor:grabbing}'+
      id+' .edm-ie-staged-card b{display:block;font-size:10px}'+
      id+' .edm-ie-staged-card span,'+id+' .edm-ie-staged-card small{display:block;font-size:9px;line-height:1.5;color:#92400e}'+
      id+' .edm-ie-staged-card button{flex-shrink:0;padding:4px 6px;border:1px solid #d6a84a;border-radius:6px;background:#fffbeb;color:#78350f;font-size:9px;font-weight:900}'+
      id+' .edm-ie-pool{padding:7px;border:1px solid #d7e5dc;border-radius:9px;background:#f8fbf9}'+id+' .edm-ie-pool h3{margin:0;color:#0F2A44;font-size:11px}'+id+' .edm-ie-pool>p{margin:3px 0 7px;color:#64748b;font-size:9px;line-height:1.5}'+id+' .edm-ie-pool-actions{display:flex;gap:4px;flex-wrap:wrap}'+id+' .edm-ie-pool-actions button.store{border-color:#fcd34d;background:#fffbeb;color:#92400e}',
      '@media(max-width:1024px){'+id+' .main{grid-template-columns:1fr}'+id+' .edm-ie-storage{position:static;order:2;top:auto;width:100%;max-width:none;height:auto;max-height:none;overflow:visible}'+id+' .edm-ie-staging{position:static;max-height:190px;overflow-y:auto;overflow-x:hidden}'+id+' .edm-ie-pools{max-height:58vh;min-height:120px;overflow-y:auto;overflow-x:hidden}}',
      '@media(max-width:760px){'+id+' .edm-ie-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}'
    ];
    lines.push(
      id+' .head{position:relative;overflow:hidden;padding:15px 17px;border:1px solid #C59B27;border-radius:16px;background:linear-gradient(112deg,#0B1F33 0%,#0F2A44 52%,#1E4976 100%);box-shadow:0 10px 24px rgba(15,42,68,.18);color:#fff}',
      id+' .head:after{content:"";position:absolute;inset-inline-end:-42px;top:-70px;width:180px;height:180px;border:1px solid rgba(255,255,255,.13);border-radius:50%;box-shadow:0 0 0 18px rgba(255,255,255,.035),0 0 0 38px rgba(255,255,255,.025);pointer-events:none}',
      id+' .head>div{position:relative;z-index:1}',
      id+' .head h2{color:#fff;font-size:18px;letter-spacing:-.2px;text-shadow:0 1px 1px rgba(0,0,0,.12)}',
      id+' .head .hint{max-width:760px;margin:5px 0 0;color:#dbe5ef;font-size:11px;line-height:1.75}',
      id+' .status{position:relative;z-index:1;padding:7px 11px;border:1px solid rgba(253,230,138,.55);background:rgba(251,191,36,.16);color:#fef3c7;font-size:10px;box-shadow:inset 0 1px 0 rgba(255,255,255,.1)}',
      id+' .edm-ie-kpis{grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin:11px 0}',
      id+' .edm-ie-kpis>div{position:relative;min-height:76px;justify-content:center;padding:10px 12px;border:1px solid #cbd5e1;border-radius:13px;background:linear-gradient(160deg,#fff 0%,#f8fafc 100%);box-shadow:0 3px 9px rgba(15,23,42,.045);transition:transform .16s ease,box-shadow .16s ease,border-color .16s ease}',
      id+' .edm-ie-kpis>div:hover{transform:translateY(-2px);border-color:#C59B27;box-shadow:0 8px 16px rgba(15,42,68,.09)}',
      id+' .edm-ie-kpis small{font-size:10px;color:#526779;line-height:1.45}',
      id+' .edm-ie-kpis strong{font-size:20px;line-height:1.25;color:#0F2A44;font-variant-numeric:tabular-nums}',
      id+' .edm-ie-kpis strong.warn{color:#b45309}',
      id+' .tools{padding:10px 12px;border:1px solid #cbd5e1;border-radius:13px;background:linear-gradient(100deg,#F1F5F9 0%,#F8FAFC 66%,#fff 100%);box-shadow:0 4px 12px rgba(15,23,42,.045)}',
      id+' .tools input{min-height:37px;border-color:#cbd5e1;background:#fff;color:#0F2A44;font-size:11px;box-shadow:inset 0 1px 2px rgba(15,23,42,.035)}',
      id+' .tools input:focus{outline:3px solid rgba(197,155,39,.18);border-color:#0F2A44}',
      id+' .actions{align-items:center;gap:7px}',
      id+' .btn{min-height:34px;padding:7px 11px;border-color:#cbd5e1;background:#fff;color:#0F2A44;font-size:10px;box-shadow:0 1px 2px rgba(15,23,42,.035);transition:transform .14s ease,box-shadow .14s ease,background .14s ease}',
      id+' .btn:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 5px 11px rgba(15,42,68,.10);background:#F8FAFC}',
      id+' .btn.primary{border-color:#C59B27;background:linear-gradient(110deg,#0F2A44,#1E4976);color:#fff;box-shadow:0 4px 10px rgba(15,42,68,.18)}',
      id+' .btn.primary:hover:not(:disabled){background:linear-gradient(110deg,#1E4976,#0F2A44)}',
      id+' .notice{position:relative;padding:10px 13px;border:1px solid #cbd5e1;border-inline-start:4px solid #C59B27;border-radius:11px;background:linear-gradient(100deg,#fff 0%,#f8fafc 100%);box-shadow:0 2px 7px rgba(15,23,42,.035);font-size:10.5px;line-height:1.8}',
      id+' .edm-ie-day{border-color:#CBD5E1;box-shadow:0 5px 14px rgba(15,42,68,.055)}',
      id+' .edm-ie-day-header{align-items:center;min-height:42px;padding:9px 13px;background:linear-gradient(105deg,#0B1F33 0%,#0F2A44 60%,#1E4976 100%);border-bottom:3px solid #C59B27;font-size:11px;box-shadow:inset 0 1px 0 rgba(255,255,255,.1)}',
      id+' .edm-ie-day-header strong{font-size:12px;color:#fff}',
      id+' .edm-ie-day-header span{color:#d1fae5}',
      id+' .edm-ie-columns{gap:9px;padding:9px}',
      id+' .edm-ie-column{gap:7px;padding:7px;border-radius:12px;background:#f7fbff;box-shadow:inset 0 1px 0 rgba(255,255,255,.9)}',
      id+' .edm-ie-column>header{align-items:center;min-height:32px;padding:6px 8px;border:1px solid #bfdbfe;border-radius:8px;background:linear-gradient(110deg,#eff6ff,#fff);color:#1e40af;font-size:11px}',
      id+' .edm-ie-column>header span{min-width:24px;padding:2px 6px;border-radius:20px;background:#dbeafe;color:#1d4ed8;text-align:center;font-variant-numeric:tabular-nums}',
      id+' .edm-ie-column.stage-grade9{border-color:#bfdbfe;background:linear-gradient(180deg,#eff6ff,#f8fbff)}',
      id+' .edm-ie-column.stage-grade9>header{border-color:#93c5fd;background:linear-gradient(110deg,#dbeafe,#fff);color:#1e40af}',
      id+' .edm-ie-column.stage-grade9>header span{background:#1d4ed8;color:#fff}',
      id+' .edm-ie-column.stage-grade10{border-color:#a7e7d2;background:linear-gradient(180deg,#ecfdf5,#f8fdfa)}',
      id+' .edm-ie-column.stage-grade10>header{border-color:#86d8bb;background:linear-gradient(110deg,#d1fae5,#fff);color:#065f46}',
      id+' .edm-ie-column.stage-grade10>header span{background:#047857;color:#fff}',
      id+' .edm-ie-column.stage-grade11{border-color:#e7d2a3;background:linear-gradient(180deg,#fffbeb,#fffdf7)}',
      id+' .edm-ie-column.stage-grade11>header{border-color:#e5c782;background:linear-gradient(110deg,#fef3c7,#fff);color:#854d0e}',
      id+' .edm-ie-column.stage-grade11>header span{background:#a16207;color:#fff}',
      id+' .edm-ie-column.stage-grade12{border-color:#c5b579;background:linear-gradient(180deg,#eef2f7,#f8fafc)}',
      id+' .edm-ie-column.stage-grade12>header{border-color:#c8b46b;background:linear-gradient(110deg,#0b192c,#17324c);color:#fbbf24}',
      id+' .edm-ie-column.stage-grade12>header span{background:#fbbf24;color:#0b192c}',
      id+' .edm-ie-committee{position:relative;padding:7px;border-color:#d5e0e8;border-radius:10px;box-shadow:0 2px 6px rgba(15,23,42,.045);transition:transform .14s ease,box-shadow .14s ease,border-color .14s ease}',
      id+' .edm-ie-committee:hover{transform:translateY(-1px);border-color:#9bcdb8;box-shadow:0 7px 13px rgba(15,23,42,.075)}',
      id+' .edm-ie-committee>header{align-items:center;padding-bottom:6px}',
      id+' .edm-ie-committee>header strong{font-size:11px;color:#0b192c}',
      id+' .edm-ie-committee>header span{font-size:9.5px;color:#526779;font-weight:700}',
      id+' .edm-ie-subject{padding:6px 2px;color:#334155;font-size:9.5px}',
      id+' .edm-ie-seat{padding:7px;border-radius:9px;background:linear-gradient(135deg,#fff,#f8fafc)}',
      id+' .edm-ie-seat.empty{min-height:58px;border-width:2px;background:linear-gradient(135deg,#fffbeb,#fff);color:#92400e}',
      id+' .edm-ie-seat.empty strong{font-size:10.5px}',
      id+' .edm-ie-person strong{font-size:11.5px;color:#0b192c}',
      id+' .edm-ie-person small{font-size:9.5px;color:#526779}',
      id+' .edm-ie-seat-actions button{min-height:25px;padding:4px 7px;border-radius:7px;font-size:9.5px}',
      id+' .edm-ie-storage{top:auto;width:100%;max-width:240px;height:auto;max-height:none;overflow:visible;border-color:#C59B27;border-radius:14px;box-shadow:0 6px 17px rgba(15,42,68,.09)}',
      id+' .edm-ie-storage-head{padding:11px;background:linear-gradient(130deg,#0B1F33,#1E4976);border-bottom:2px solid #C59B27;color:#fff}',
      id+' .edm-ie-storage-head>strong{font-size:12px;color:#fff}',
      id+' .edm-ie-storage-head label{margin:8px 0;font-size:10.5px;color:#dbe5ef}',
      id+' .edm-ie-storage-head select{min-height:30px;border-color:#94a3b8;background:#fff;color:#0F2A44;font-weight:800}',
      id+' .filters{gap:5px;margin:7px 0}',
      id+' .filters button{padding:6px;border-color:#cbd5e1;border-radius:7px;font-size:9.5px}',
      id+' .filters button.active{background:linear-gradient(110deg,#0F2A44,#1E4976);border-color:#C59B27;box-shadow:0 2px 5px rgba(15,42,68,.15)}',
      id+' .edm-ie-pools{gap:10px;padding:8px;background:#F8FAFC}',
      id+' .edm-ie-pool{padding:9px;border-radius:11px;box-shadow:inset 0 1px 0 rgba(255,255,255,.9)}',
      id+' .edm-ie-pool[data-editor-pool="unassigned"]{border-color:#a8d9c0;background:linear-gradient(145deg,#ecfdf5,#f8fcfa)}',
      id+' .edm-ie-pool[data-editor-pool="held"]{border-color:#e7c987;background:linear-gradient(145deg,#fffbeb,#fffdf7)}',
      id+' .edm-ie-pool h3{font-size:11.5px;line-height:1.6}',
      id+' .edm-ie-pool>p{font-size:9.5px;line-height:1.65}',
      id+' .edm-ie-storage-person{padding:8px;border-radius:9px;box-shadow:0 1px 3px rgba(15,23,42,.035);transition:box-shadow .14s ease,border-color .14s ease}',
      id+' .edm-ie-storage-person:hover{border-color:#86bda2;box-shadow:0 4px 9px rgba(6,78,59,.075)}',
      id+' .edm-ie-storage-person strong{font-size:11.5px}',
      id+' .edm-ie-storage-person small{font-size:9.5px}',
      id+' .edm-ie-storage-person b{font-size:9.5px;line-height:1.55}',
      id+' .edm-ie-reserve-tag{display:inline-block;margin-top:4px;padding:3px 6px;border-radius:6px;font-size:9px;font-weight:900}',
      id+' .edm-ie-reserve-tag.basic{background:#dbeafe;color:#1e40af;border:1px solid #93c5fd}',
      id+' .edm-ie-reserve-tag.additional{background:#fef3c7;color:#92400e;border:1px solid #fcd34d}',
      id+' .edm-ie-pool-actions button{min-height:27px;padding:5px 8px;border:1px solid #a7d8c0;border-radius:7px;background:#ecfdf5;color:#166534;font-size:9.5px;font-weight:900}',
      id+' .edm-ie-pool-actions button.store{border-color:#f2d38d;background:#fffbeb;color:#92400e}',
      id+' .edm-ie-storage footer{gap:8px;padding:10px;background:#fff;font-size:9.5px}',
      id+' button:focus-visible, '+id+' select:focus-visible, '+id+' input:focus-visible{outline:3px solid rgba(16,185,129,.22);outline-offset:2px}',
      id+' .edm-ie-board-wrap{scrollbar-color:#8fb9a3 #edf5f0;scrollbar-width:thin}',
      '@media(max-width:1024px){'+id+' .main{grid-template-columns:1fr}'+id+' .edm-ie-storage{position:static;top:auto;width:100%;max-width:none;height:auto;max-height:none;overflow:visible}'+id+' .edm-ie-pools{max-height:58vh;min-height:120px;overflow-y:auto;overflow-x:hidden}}',
      '@media(max-width:900px){'+id+' .edm-ie-columns{grid-template-columns:repeat(2,minmax(0,1fr))}'+id+' .edm-ie-board{min-width:0}}',
      '@media(max-width:560px){'+id+'{padding:9px;border-radius:13px}'+id+' .head{padding:12px}'+id+' .head h2{font-size:16px}'+id+' .edm-ie-kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}'+id+' .edm-ie-kpis>div{min-height:67px;padding:8px}'+id+' .edm-ie-kpis strong{font-size:18px}'+id+' .edm-ie-columns{grid-template-columns:1fr}'+id+' .edm-ie-board{min-width:0}'+id+' .tools{align-items:stretch}'+id+' .tools input{min-width:100%}'+id+' .actions{width:100%}'+id+' .actions .btn{flex:1}}',
      '@media(prefers-reduced-motion:reduce){'+id+' *, '+id+' *:before, '+id+' *:after{transition:none!important;animation:none!important;scroll-behavior:auto!important}}'
    );
    lines.push(
      id+' .edm-ie-matrix-scroll{max-width:100%;overflow-x:auto;overflow-y:visible;border:1px solid #cbded4;border-radius:12px;background:#fff;max-height:none;overscroll-behavior-x:contain}',
      id+' .edm-ie-matrix{width:max-content;min-width:100%;border-collapse:separate;border-spacing:0;font-size:10px;direction:rtl}',
      id+' .edm-ie-matrix th,'+id+' .edm-ie-matrix td{min-width:132px;max-width:180px;padding:5px;border-inline-start:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;vertical-align:top;background:#fff}',
      id+' .edm-ie-matrix thead th{position:sticky;top:0;z-index:4;background:#e7f5ed;color:#064e3b;text-align:center;min-width:118px}',
      id+' .edm-ie-matrix thead th strong{display:block;font-size:13px}',
      id+' .edm-ie-matrix thead th small{display:block;color:#526779;font-size:9px}',
      id+' .edm-ie-matrix .matrix-teacher-head,'+id+' .edm-ie-matrix .matrix-teacher{position:sticky;right:0;z-index:5;min-width:190px;max-width:220px;background:#f8fbf9;text-align:right;box-shadow:-3px 0 7px rgba(15,23,42,.05)}',
      id+' .edm-ie-matrix .matrix-teacher-head{z-index:7;background:#d9eee3}',
      id+' .edm-ie-matrix .matrix-teacher b{display:block;color:#0b192c;font-size:10.5px}',
      id+' .edm-ie-matrix .matrix-teacher small{display:block;color:#64748b;font-size:9px}',
      id+' .edm-ie-matrix .matrix-cell{background:#fff;min-height:60px;position:relative}',
      id+' .edm-ie-matrix .matrix-keyboard-target{position:absolute;inset-inline-start:6px;bottom:6px;z-index:3;display:inline-flex;align-items:center;justify-content:center;width:28px;height:26px;padding:0;border:1px solid #0d9488;border-radius:7px;background:#ecfdf5;color:#065f46;font:inherit;font-size:13px;font-weight:900;line-height:1;opacity:0;pointer-events:none;transform:translateY(2px);transition:opacity .12s ease,transform .12s ease}',
      id+' .edm-ie-matrix .matrix-keyboard-target:focus-visible{opacity:1;pointer-events:auto;transform:none;outline:3px solid #0d9488;outline-offset:2px;box-shadow:0 0 0 4px rgba(13,148,136,.14)}',
      id+' .edm-ie-matrix .matrix-cell[data-editor-matrix-drop]{cursor:copy;touch-action:manipulation}',
      id+' .edm-ie-matrix .matrix-cell[data-editor-matrix-drop]:focus-visible{outline:3px solid #0d9488;outline-offset:-3px;box-shadow:inset 0 0 0 2px rgba(13,148,136,.14)}',
      id+' .edm-ie-matrix .matrix-cell.matrix-drop-ready{background:#ecfdf5!important;outline:2px dashed #059669;outline-offset:-4px;box-shadow:inset 0 0 0 3px rgba(5,150,105,.08)}',
      id+' .edm-ie-matrix .matrix-cell.matrix-drop-blocked{background:#fef2f2!important;outline:2px dashed #dc2626;outline-offset:-4px;box-shadow:inset 0 0 0 3px rgba(220,38,38,.11);color:#991b1b}',
      id+' .edm-ie-matrix .matrix-cell.matrix-drop-blocked:after{content:"غير متاح لهذا المعلم في هذا اليوم";display:block;padding:3px 5px;margin-top:3px;border-radius:4px;background:#fee2e2;color:#991b1b;font-size:9px;font-weight:900;text-align:center}',
      id+' .edm-ie-matrix .matrix-empty{min-height:42px;background:#fff;border-radius:5px}',
      id+' .matrix-task{display:grid;gap:2px;margin:2px 0;padding:5px;border:1px solid #dbe3ec;border-radius:7px;background:#eff6ff;color:#1e3a8a;line-height:1.45}',
      id+' .matrix-task b{font-size:9.5px}',
      id+' .matrix-task span,'+id+' .matrix-task small{font-size:9px;color:inherit}',
      id+' .matrix-task[draggable=true]{cursor:grab;user-select:none;-webkit-user-drag:element}'+id+' .matrix-task[draggable=true]:active{cursor:grabbing}',
      id+' .matrix-task.committee[data-editor-matrix-select]{cursor:pointer;touch-action:manipulation}'+
      id+' .edm-ie-matrix button.matrix-task{appearance:none;-webkit-appearance:none;width:100%;font:inherit;text-align:right;}',
      id+' .matrix-task.committee.selected{outline:2px solid #0d9488;outline-offset:1px;box-shadow:0 0 0 3px rgba(13,148,136,.13);background:#ccfbf1;color:#134e4a}',
      id+' .matrix-task.cross-duty-rotation-selected{outline:3px solid #b45309;outline-offset:2px;box-shadow:0 0 0 4px rgba(180,83,9,.15);filter:saturate(1.15)}',
      id+' .matrix-task.committee[data-editor-matrix-select]:focus-visible{outline:3px solid #0d9488;outline-offset:2px}',
      id+' .matrix-task.stage-grade10{background:#ecfdf5;border-color:#a7e7d2;color:#065f46}',
      id+' .matrix-task.stage-grade11{background:#fffbeb;border-color:#e7d2a3;color:#854d0e}',
      id+' .matrix-task.stage-grade12{background:#f1f5f9;border-color:#c5b579;color:#0b192c}',
      id+' .matrix-task.correction{background:#dcfce7;border-color:#86efac;color:#166534}',
      id+' .matrix-task.correction[draggable=true]{cursor:grab;border-style:dashed}',
      id+' .matrix-task.correction[draggable=true]:active{cursor:grabbing}',
      id+' .edm-ie-matrix .matrix-cell.correction-drop-active{outline:2px dashed #059669;outline-offset:-4px;background:#f0fdf4;box-shadow:inset 0 0 0 3px rgba(5,150,105,.1)}',
      id+' .edm-ie-matrix .matrix-cell.correction-drop-blocked{outline:2px dashed #dc2626;outline-offset:-4px;background:#fef2f2!important;box-shadow:inset 0 0 0 3px rgba(220,38,38,.1)}',
      id+' .edm-ie-matrix .matrix-cell.correction-drop-blocked:after{content:"لا يمكن التفريغ في يوم عليه تكليف";display:block;margin-top:3px;padding:3px 5px;background:#fee2e2;color:#991b1b;border-radius:4px;font-size:9px;font-weight:900;text-align:center}',
      id+' .matrix-task.floor{background:#fce7f3;border-color:#f9a8d4;color:#9d174d}',
      id+' .matrix-task.reserve{background:#fef3c7;border-color:#fcd34d;color:#92400e}',
      id+' .edm-ie-matrix button.matrix-task.reserve,'+id+' .edm-ie-matrix button.matrix-task.floor{appearance:none;-webkit-appearance:none;width:100%;font:inherit;text-align:right;cursor:pointer;touch-action:manipulation}',
      id+' .matrix-task.reserve.selected,'+id+' .matrix-task.floor.selected{outline:2px solid #0d9488;outline-offset:1px;box-shadow:0 0 0 3px rgba(13,148,136,.13)}',
      id+' .matrix-task.special{background:#e2e8f0;border-color:#cbd5e1;color:#334155}',
      id+' .edm-ie-matrix-legend{display:flex;flex-wrap:wrap;gap:7px;padding:8px 2px;color:#475569;font-size:9px}',
      id+' .edm-ie-matrix-legend span{padding:4px 7px;border:1px solid #dbe3ec;border-radius:6px;background:#fff}',
      id+' .edm-ie-matrix-legend .correction{background:#dcfce7;color:#166534}',
      id+' .edm-ie-matrix-legend .floor{background:#fce7f3;color:#9d174d}',
      id+' .edm-ie-matrix-legend .special{background:#e2e8f0;color:#334155}',
      id+' .edm-ie-matrix-legend .committee{background:#eff6ff;color:#1e3a8a}',
      id+' .edm-ie-matrix-empty{padding:16px;text-align:center;color:#64748b;background:#fff}',
      id+' .edm-ie-seat.drop-ready{border:2px dashed #059669;background:linear-gradient(135deg,#ecfdf5,#fff);box-shadow:0 0 0 2px rgba(5,150,105,.08),0 5px 12px rgba(5,150,105,.08);cursor:pointer}',
      id+' .edm-ie-seat.drop-ready:after{content:"مقعد هدف";display:block;margin-top:4px;color:#047857;font-size:9px;font-weight:900;text-align:center}',
      id+' .edm-ie-storage-person.selected{border:2px solid #059669!important;background:linear-gradient(135deg,#d1fae5,#fff)!important;box-shadow:0 0 0 3px rgba(5,150,105,.12),0 6px 13px rgba(6,78,59,.09)}',
      id+' .edm-ie-storage-person.selected .edm-ie-pool-actions button[aria-pressed="true"]{border-color:#047857;background:#047857;color:#fff}'
    );
    lines.push(
      id+' .hours-interactive-header{display:grid;grid-template-columns:1fr 2fr 1fr;align-items:center;gap:12px;padding:14px 17px;background:#0F2A44;color:#fff;border-bottom:4px solid #C59B27;text-align:center}',
      id+' .hours-header-right,'+id+' .hours-header-left{display:flex;flex-direction:column;gap:4px;font-size:11px;line-height:1.65;color:#dbe5ef}',
      id+' .hours-header-right strong,'+id+' .hours-header-left strong{font-size:12px;color:#fff;font-weight:900}',
      id+' .hours-header-left{align-items:flex-end;text-align:left}',
      id+' .hours-header-center h2{margin:0;color:#fff;font-size:19px;font-weight:950;letter-spacing:-.2px}',
      id+' .hours-header-center span{display:inline-block;margin-top:7px;padding:3px 12px;border:1px solid #C59B27;border-radius:99px;background:rgba(197,155,39,.16);color:#fde68a;font-size:10px;font-weight:900}',
      id+' .hours-sheet-kpis{grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:10px 0 11px}',
      id+' .hours-sheet-kpis>div{min-height:64px;border-right:4px solid #0F2A44;border-radius:9px;padding:8px 10px;background:#fff}',
      id+' .hours-sheet-kpis>div:nth-child(2){border-right-color:#0E7490}',
      id+' .hours-sheet-kpis>div:nth-child(3){border-right-color:#1E4976}',
      id+' .hours-sheet-kpis>div:nth-child(4){border-right-color:#D97706;background:#fffbeb}',
      id+' .hours-sheet-kpis small{font-size:10px;color:#64748b;font-weight:800}',
      id+' .hours-sheet-kpis strong{font-size:20px;color:#0F2A44;font-weight:950;font-variant-numeric:tabular-nums}',
      id+' .hours-sheet-main{grid-template-columns:minmax(0,1fr) clamp(224px,17vw,240px)}',
      id+' .edm-ie-matrix-scroll{border:1px solid #cbd5e1;border-radius:11px;overflow-x:auto;overflow-y:visible;max-height:none;background:#fff}',
      id+' .edm-ie-matrix{width:100%;min-width:1120px;table-layout:fixed;border-collapse:collapse;border-spacing:0;direction:rtl;font-size:10px;color:#0F2A44}',
      id+' .edm-ie-matrix th,'+id+' .edm-ie-matrix td{min-width:0;max-width:none;padding:3px 3px;border:1px solid #cbd5e1;vertical-align:middle;text-align:center;background:#fff}',
      id+' .edm-ie-matrix thead th{position:sticky;top:0;z-index:4;background:#0F2A44;color:#fff;border-color:#334155;font-size:9px;font-weight:900;line-height:1.4}',
      id+' .edm-ie-matrix thead th strong{display:block;font-size:10px;color:#fff}',
      id+' .edm-ie-matrix thead th small{display:block;color:#dbe5ef;font-size:9px;font-weight:700}',
      id+' .edm-ie-matrix .matrix-index-head,'+id+' .edm-ie-matrix .matrix-index{width:30px;min-width:30px;max-width:30px;position:sticky;right:0;z-index:7;background:#f8fafc;font-weight:900}',
      id+' .edm-ie-matrix .matrix-index-head{background:#0F2A44;color:#fff}',
      id+' .edm-ie-matrix .matrix-teacher-head,'+id+' .edm-ie-matrix .matrix-teacher{width:170px;min-width:170px;max-width:170px;position:sticky;right:30px;z-index:6;background:#f8fbf9;text-align:right;box-shadow:-3px 0 7px rgba(15,23,42,.05)}',
      id+' .edm-ie-matrix .matrix-teacher-head{z-index:8;background:#0F2A44;color:#fff}',
      id+' .edm-ie-matrix .matrix-teacher b{display:block;color:#0F2A44;font-size:10px;font-weight:950;line-height:1.45}',
      id+' .edm-ie-matrix .matrix-teacher small{display:block;margin-top:2px;color:#64748b;font-size:9px;font-weight:700;line-height:1.45}',
      id+' .matrix-roster-caption{padding:7px 10px;border:1px solid #cbd5e1;border-bottom:0;border-radius:10px 10px 0 0;background:#eff6f3;color:#234b3b;font-size:10px;font-weight:850;text-align:right}',
      id+' .edm-ie-matrix .matrix-status-badges{display:flex;flex-wrap:wrap;gap:3px;margin-top:4px;align-items:center}',
      id+' .edm-ie-matrix .matrix-status-badge{display:inline-flex;align-items:center;padding:2px 4px;border:1px solid transparent;border-radius:5px;font-size:9px;font-weight:900;line-height:1.35;white-space:nowrap}',
      id+' .edm-ie-matrix .matrix-status-badge.available{background:#dcfce7;color:#166534;border-color:#86efac}',
      id+' .edm-ie-matrix .matrix-status-badge.reserve{background:#fef3c7;color:#92400e;border-color:#fcd34d}',
      id+' .edm-ie-matrix .matrix-status-badge.floor{background:#fce7f3;color:#9d174d;border-color:#f9a8d4}',
      id+' .edm-ie-matrix .matrix-status-badge.committee{background:#dbeafe;color:#1e40af;border-color:#93c5fd}',
      id+' .edm-ie-matrix .matrix-status-badge.special{background:#e2e8f0;color:#334155;border-color:#cbd5e1}',
      id+' .edm-ie-matrix .matrix-status-badge.correction{background:#d1fae5;color:#065f46;border-color:#6ee7b7}',
      id+' .edm-ie-matrix .matrix-status-badge.exception{background:#fee2e2;color:#991b1b;border-color:#fca5a5}',
      id+' .edm-ie-matrix .matrix-status-badge.conflict{background:#fecaca;color:#7f1d1d;border-color:#f87171}',
      id+' .edm-ie-matrix .matrix-day-head{width:70px;min-width:70px;max-width:70px}',
      id+' .edm-ie-matrix .matrix-cell{min-height:58px;position:relative;background:#fff}',
      id+' .edm-ie-matrix .matrix-empty{min-height:42px;background:#fff;border-radius:4px}',
      id+' .matrix-task{display:grid;gap:2px;margin:2px 0;padding:4px 5px;border:1px solid #cbd5e1;border-radius:6px;line-height:1.35;text-align:right;white-space:normal;overflow-wrap:anywhere}',
      id+' .matrix-task b{display:block;font-size:9px;font-weight:950}',
      id+' .matrix-task span,'+id+' .matrix-task small{display:block;font-size:9px;line-height:1.35;color:inherit}',
      id+' .matrix-task.committee{width:100%;font:inherit;text-align:right;cursor:grab;user-select:none;-webkit-user-drag:element;touch-action:none}',
      id+' .edm-ie-storage-person[draggable=true]{touch-action:none}',
      id+' .matrix-task.committee:active{cursor:grabbing}',
      id+' .matrix-task.card-p1{background:#F4F7FA;border-color:#CBD5E1;border-right:3px solid #1E4976;color:#0F2A44}',
      id+' .matrix-task.card-p2{background:#EBF7F9;border-color:#BAE6FD;border-right:3px solid #0E7490;color:#0F2A44}',
      id+' .matrix-task.card-g12{background:#FEF9EC;border-color:#F3D999;border-right:3px solid #D97706;color:#78350f}',
      id+' .matrix-task.card-correction{background:#DCFCE7;border-color:#86EFAC;border-right:3px solid #059669;color:#166534}',
      id+' .matrix-task.card-supervisor{background:#FCE7F3;border-color:#F9A8D4;border-right:3px solid #DB2777;color:#9d174d}',
      id+' .matrix-task.release-warning{background:#fffbeb;border-color:#fcd34d;border-right:3px solid #d97706;color:#92400e}',
      id+' .matrix-task.special{background:#f1f5f9;border-color:#cbd5e1;border-right:3px solid #64748b;color:#334155}',
      id+' .matrix-task.committee.selected{outline:2px solid #0E7490;outline-offset:1px;box-shadow:0 0 0 3px rgba(14,116,144,.12)}',
      id+' .edm-ie-matrix .matrix-days-head,'+id+' .edm-ie-matrix .matrix-days{width:48px;min-width:48px;max-width:48px;font-weight:900}',
      id+' .edm-ie-matrix .matrix-core-head,'+id+' .edm-ie-matrix .matrix-core-total{width:60px;min-width:60px;max-width:60px;background:#edf2f7;font-weight:900}',
      id+' .edm-ie-matrix .matrix-g12-head,'+id+' .edm-ie-matrix .matrix-grade12-total{width:56px;min-width:56px;max-width:56px;background:#f7f0df;font-weight:900}',
      id+' .edm-ie-matrix .matrix-total-head,'+id+' .edm-ie-matrix .matrix-total{width:78px;min-width:78px;max-width:78px;background:#e2e8f0;font-weight:950}',
      id+' .matrix-grade12-mark{display:inline-flex;align-items:center;justify-content:center;min-width:23px;min-height:23px;border:1px solid currentColor;border-radius:50%;font-size:14px;font-weight:950;line-height:1}',
      id+' .matrix-grade12-mark.is-yes{background:#059669;border-color:#059669;color:#fff}',
      id+' .matrix-grade12-mark.is-no{background:#e2e8f0;border-color:#cbd5e1;color:#94a3b8}',
      id+' .matrix-total strong{display:block;font-size:9px;color:#0F2A44}',
      id+' .matrix-total-progress{display:block;height:5px;margin-top:4px;border-radius:9px;background:#cbd5e1;overflow:hidden}',
      id+' .matrix-total-progress i{display:block;height:100%;border-radius:9px;background:#0F2A44}',
      id+' .matrix-total-progress.is-near i{background:#D97706}',
      id+' .matrix-total-progress.is-complete i{background:#059669}',
      id+' .hours-sheet-footer{margin-top:12px;padding:10px 12px;border:1px solid #e2e8f0;border-radius:11px;background:#f8fafc;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}',
      id+' .hours-sheet-legend{display:flex;align-items:center;gap:7px 12px;flex-wrap:wrap;font-size:9px;font-weight:900;color:#334155}',
      id+' .hours-sheet-legend span{display:inline-flex;align-items:center;gap:5px}',
      id+' .hours-sheet-legend i{width:13px;height:13px;display:inline-block;border:1px solid #cbd5e1;border-radius:3px}',
      id+' .hours-sheet-legend i.p1{background:#F4F7FA;border-right:3px solid #1E4976}',
      id+' .hours-sheet-legend i.p2{background:#EBF7F9;border-right:3px solid #0E7490}',
      id+' .hours-sheet-legend i.g12{background:#FEF9EC;border-right:3px solid #D97706}',
      id+' .hours-sheet-legend i.correction{background:#ECFDF5;border-right:3px solid #059669}',
      id+' .hours-sheet-legend i.supervisor{background:#FDF2F8;border-right:3px solid #DB2777}',
      id+' .hours-sheet-legend i.empty{background:#fff}',
      id+' .hours-sheet-signatures{display:flex;align-items:center;gap:22px;color:#0F2A44;font-size:9px;font-weight:900}',
      id+' .hours-sheet-signatures b{display:block;margin-top:18px;padding-top:4px;border-top:1px solid #94a3b8;color:#64748b;text-align:center;font-size:9px}',
      id+' .matrix-task-wrap{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:stretch;gap:3px;min-width:0}',
      id+' .matrix-task-wrap .matrix-task{width:100%;min-width:0}',
      id+' .matrix-free-day{align-self:stretch;padding:3px 5px;border:1px solid #f3b5a8;border-radius:6px;background:#fff7f5;color:#9f2d20;font-size:9px;font-weight:950;white-space:nowrap}',
      id+' .matrix-free-day:hover,'+id+' .edm-ie-seat-actions .free-day:hover{background:#fee2e2;border-color:#dc6b55}',
      id+' .edm-ie-seat-actions .free-day{border-color:#f3b5a8;background:#fff7f5;color:#9f2d20}',
      id+' .edm-ie-seat-actions button[data-editor-rotate-pick],'+id+' .matrix-rotate-pick{border-color:#99c6b5;background:#ecfdf5;color:#065f46;font-weight:950}',
      id+' .edm-ie-seat-actions button[data-editor-rotate-pick][aria-pressed=true],'+id+' .matrix-rotate-pick[aria-pressed=true]{border-color:#0f766e;background:#0f766e;color:#fff;box-shadow:0 0 0 2px rgba(15,118,110,.16)}',
      id+' .edm-ie-free-day-overlay{position:fixed;inset:0;z-index:100001;display:flex;align-items:center;justify-content:center;padding:14px;background:rgba(8,24,39,.62);backdrop-filter:blur(5px)}',
      id+' .edm-ie-free-day-dialog{width:min(560px,96vw);max-height:86vh;overflow:auto;border:1px solid #c59b27;border-radius:17px;background:#fff;color:#0f2a44;box-shadow:0 24px 80px rgba(0,0,0,.3);padding:17px}',
      id+' .edm-ie-free-day-dialog h3{margin:0 0 6px;font-size:17px;font-weight:950;color:#0f2a44}',
      id+' .edm-ie-free-day-dialog p{margin:5px 0 11px;color:#52647a;font-size:11px;line-height:1.8}',
      id+' .edm-ie-free-day-item{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;padding:9px;margin:7px 0;border:1px solid #dbe3ec;border-radius:10px;background:#f8fafc}',
      id+' .edm-ie-free-day-item strong{display:block;color:#0f2a44;font-size:10px}',
      id+' .edm-ie-free-day-item small{display:block;margin-top:3px;color:#64748b;font-size:9px;line-height:1.5}',
      id+' .edm-ie-free-day-item .replacement{color:#166534}',
      id+' .edm-ie-free-day-actions{display:flex;justify-content:flex-start;gap:7px;margin-top:13px}',
      id+' .edm-ie-free-day-actions button{min-height:36px;padding:7px 13px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;color:#334155;font-size:10px;font-weight:900}',
      id+' .edm-ie-free-day-actions button.confirm{border-color:#047857;background:linear-gradient(110deg,#047857,#065f46);color:#fff}',
      id+' .edm-ie-free-day-safe{padding:8px 10px;border:1px solid #a7f3d0;border-radius:9px;background:#ecfdf5;color:#166534;font-size:10px;line-height:1.7}',
      id+' .edm-ie-matrix .matrix-keyboard-target{inset-inline-start:4px;bottom:4px;width:22px;height:22px}',
      '@media(max-width:1024px){'+id+' .hours-interactive-header{grid-template-columns:1fr;gap:5px;text-align:center}'+id+' .hours-header-left{align-items:center;text-align:center}'+id+' .hours-sheet-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}'+id+' .hours-sheet-main{grid-template-columns:1fr}'+id+' .edm-ie-storage{position:static;width:100%;max-width:none;height:auto;max-height:none;overflow:visible}'+id+' .edm-ie-staging{position:static;max-height:190px;overflow-y:auto;overflow-x:hidden}'+id+' .edm-ie-pools{max-height:58vh;min-height:120px;overflow-y:auto;overflow-x:hidden}}',
      '@media(max-width:760px){'+id+' .hours-sheet-signatures{width:100%;justify-content:space-between;gap:8px}}'
    );
    // Keep the storage tray in normal document flow and cap its pool area
    // with the scoped base and responsive rules above.
    const style=document.createElement('style');style.id='edm-ie-style';style.textContent=lines.join('\n');document.head.appendChild(style);
  }
  function render(options={}) {
    if(renderBusy)return;
    const panel=ensureRoot();if(!panel)return;
    // The interactive board is a heavy, all-dates projection. Do not calculate
    // it during normal Exam Control boot or report/print navigation while its
    // owning distribution manager is closed. The manager explicitly requests
    // a render after it opens; draft/proposal state remains safely in memory.
    const managerPanel=byId('exam-distribution-manager');
    if(!managerPanel||managerPanel.classList.contains('hidden')){
      panel.classList.add('hidden');
      return;
    }
    mode=currentMode();
    const proposalNotice=byId('edm-proposal-notice');
    // Keep proposal diagnostics and metrics visible above the interactive board.
    const hasRows=['proposal','edit','official'].includes(mode);
    panel.classList.toggle('hidden',!hasRows);
    // The interactive editor replaces the legacy date cards and single-day table
    // while a proposal or approved distribution is being reviewed.
    // Keep the existing date selector and day-policy tools available as secondary controls.
    // The all-days interactive board remains the primary assignment editor.
    byId('edm-dates-panel')?.classList.remove('hidden');
    // The manager owns the selected-day detail panel visibility; do not override it here.
    if(!hasRows){
      panel.innerHTML=mode==='new'?'<div class="head"><h2>محرر التوزيع التفاعلي</h2></div><p class="hint">احتسب المقترح في وضع «توزيع جديد» لتظهر جميع اللجان هنا. بعد الاعتماد ستتمكن من العودة للتشكيلة نفسها وتعديلها دون إعادة التوزيع من الصفر.</p>':'';
      return;
    }
    renderBusy=true;
    const previousFloorDutyChecker=renderFloorDutyChecker;
    try{
      const activeCommittees=getActiveCommittees();
      rowsCache=getRows(mode,activeCommittees);
      renderFloorDutyChecker=getFloorDutyChecker();
      activeRenderContext=buildRenderContext(rowsCache);
      const stats=statsFor(rowsCache);
      if(standaloneCenter()){
        centerStats=stats;
        if(!centerThemeInitialized){centerThemeInitialized=true;centerDark=window.matchMedia?.('(prefers-color-scheme:dark)')?.matches===true;document.body.classList.toggle('exam-center-dark',centerDark);}
      }
      // Every move is gated by targeted eligibility checks. Reuse the last full
      // validation for the fast redraw; saveDraft performs the full validation.
      const validationDeferred=options.skipValidation===true&&!!lastValidatedResult;
      const renderSummary=summary(rowsCache,stats,validationDeferred?lastValidatedResult:null);
      lastValidatedRows=rowsCache;
      lastValidatedResult=renderSummary.validation;
      if(mode==='proposal'&&state.pendingDistributionProposal){
        state.pendingDistributionProposal.metrics=renderSummary.metrics;
        state.pendingDistributionProposal.validation=renderSummary.validation;
      }
      const editable=mode==='proposal'||mode==='edit';
      const approvalButton=byId(mode==='proposal'?'edm-proposal-approve':'exam-workspace-approve-edit');
      const workspaceApi=window.ExamDistributionWorkspace;
      const apiApprovalDisabled=mode==='edit'&&workspaceApi?.canApproveOfficialEdit!==true;
      const storageItemsPending=temporaryHoldIds.size+stagedSeatKeys.size;
      const approvalBlockedByStorage=storageItemsPending>0;
      const approvalDisabled=!approvalButton||approvalButton.disabled||approvalButton.classList.contains('hidden')||
        (mode==='edit'&&hasUnsavedChanges)||approvalBlockedByStorage;
      const editOfficialDisabled=examCloudAccess?.canManage!==true||
        examCloudAccess?.isGeneralAdmin!==true||EXAM_COMMITTEES_VIEWER_MODE===true;
      const discardButton=byId('edm-proposal-discard');
      const discardDisabled=!discardButton||discardButton.disabled;
      const label=mode==='proposal'?'مسودة مقترح — لم تتغير التكليفات الرسمية':
        mode==='edit'?'تعديل التوزيع المعتمد — مسودة حتى الاعتماد':'التوزيع الرسمي المعتمد — عرض فقط حتى بدء التعديل';
      const currentBoard=standaloneCenter()&&panel.dataset.centerView===editorView?panel.querySelector('.edm-ie-board-wrap'):null;
      const currentDock=standaloneCenter()?panel.querySelector('.edm-ie-storage'):null;
      const scrolls={x:currentBoard?.scrollLeft||0,y:currentBoard?.scrollTop||0,dock:currentDock?.scrollTop||0};
      if(standaloneCenter()){centerXray('');panel.dataset.centerView=editorView;}
      panel.innerHTML=(editorView==='matrix'?renderHoursHeader(rowsCache):'<div class="head"><div><h2>محرر التوزيع التفاعلي</h2><p class="hint">جميع اللجان حسب التاريخ والصف، مع ساعات المعلمين والتصحيح ومراقبة الدور والتكليفات المدفوعة.</p></div><span class="status">'+esc(label)+'</span></div>')+
        (editorView==='matrix'?renderHoursKpis(rowsCache,stats):renderKpis(rowsCache,renderSummary,validationDeferred))+'<div class="tools"><input type="search" data-editor-search placeholder="ابحث باسم المعلم أو اللجنة أو المادة..." value="'+esc(searchQuery)+'"><div class="actions">'+
        '<button type="button" class="btn'+(editorView==='matrix'?' primary':'')+'" data-editor-view="matrix">'+(standaloneCenter()?'حسب المعلمين':'كشف رصد ساعات المراقبة التفاعلي')+'</button>'+
        '<button type="button" class="btn'+(editorView==='board'?' primary':'')+'" data-editor-view="board">'+(standaloneCenter()?'حسب اللجان':'محرر التوزيع التفاعلي (حسب اللجان)')+'</button>'+
        (standaloneCenter()?centerToolbar(mode):'')+
        (mode==='edit'?'<button type="button" class="btn" data-editor-rotate-run'+(rotationSeatIds.length<3?' disabled':'')+'>تدوير مقاعد اللجان ('+rotationSeatIds.length+')</button>':'')+
        (mode==='edit'&&editorView==='matrix'?'<button type="button" class="btn'+(crossDutyRotationMode?' primary':'')+'" data-cross-duty-rotation-toggle>'+
          (crossDutyRotationMode?'إلغاء تدوير المهام المختلطة ('+crossDutyRotationSources.length+')':'تحديد تدوير مهام مختلطة')+'</button>'+
          '<button type="button" class="btn primary" data-cross-duty-rotation-run'+(crossDutyRotationSources.length<3?' disabled':'')+
          '>معاينة التدوير المختلط ('+crossDutyRotationSources.length+')</button>':'')+
        '<button type="button" class="btn" data-editor-undo'+(!history.length||history[history.length-1]?.undoApplied===true||movementUndoBusy||crossDutyMovementBusy?' disabled':'')+'>تراجع عن آخر حركة</button>'+
        (mode==='proposal'?'<button type="button" class="btn" data-editor-cancel-proposal'+(discardDisabled?' disabled':'')+'>إلغاء المعاينة</button>':'')+
        (editable?(mode==='edit'
          ?'<button type="button" class="btn" data-editor-save-draft'+(!hasUnsavedChanges?' disabled':'')+'>حفظ المسودة فقط</button>'+
           '<button type="button" class="btn primary" data-editor-save-approve data-editor-approve'+
             (approvalBlockedByStorage||editOfficialDisabled||saveAndApproveBusy||
             apiApprovalDisabled?' disabled':'')+
             ' title="يحفظ المسودة أولاً، ثم يعتمد التوزيع رسمياً بعد فحص جميع اللجان والقيود">'+(window.ExamInteractiveCenter?.isStandalone()===true?'حفظ في النظام':'حفظ واعتماد التوزيع بالكامل')+'</button>'
          :'<button type="button" class="btn primary" data-editor-approve'+(approvalDisabled?' disabled':'')+'>اعتماد المقترح وحفظه</button>') :
          '<button type="button" class="btn primary" data-editor-start-edit'+(editOfficialDisabled?' disabled':'')+'>تعديل التوزيع المعتمد</button>')+
        '</div></div>'+ (standaloneCenter()?'<div class="exam-center-legend"><span class="safe">⇄ تبديل آمن</span><span class="warning">⚠ تنبيه</span><span class="blocked">✕ ممنوع</span><span class="reserve">احتياط</span></div>':'')+'<div class="notice">'+
        (mode==='proposal'?'كل حركة تعدّل المقترح فقط؛ لا تتغير السجلات الرسمية قبل الاعتماد.':
         mode==='edit'?(hasUnsavedChanges?'توجد تغييرات غير محفوظة؛ تبقى في المحرر ولا يتغير التوزيع الرسمي حتى الحفظ ثم الاعتماد.':'المسودة محفوظة؛ لا يتغير التوزيع الرسمي إلا بعد الاعتماد الصريح.'):
         'هذه هي التشكيلة الرسمية التي تقرؤها بقية القوائم والتقارير والطباعة. ابدأ التعديل لفتح مسودة مستقلة.')+
        (mode==='edit'&&standaloneBoard()?' لا يسمح مركز التعديل بتكليف معلم مادته أو المفرغ للتصحيح أو المعذور؛ الفترات غير المتداخلة تنبيه فقط، ومقاعد الثاني عشر المدفوعة مستقلة.':mode==='edit'?' صلاحية مدير النظام العام تسمح بتجاوز قيد التخصص أو يوم التصحيح أو التفريغ أو مراقبة الدور أو الجنسية مع توثيق الاستثناء في سجل اللجنة؛ ويمكن النقل بين جميع الأيام واللجان دون تغيير الجدول الرسمي. ويمكن تعدد لجان المعلم في اليوم نفسه بشرط موثوقية الأوقات وعدم تداخلها.':' قاعدة السلامة: لا يسمح التوزيع الجديد بتكليفين للمعلم في اليوم نفسه.')+' تبقى تعارضات أوقات اللجان الفعلية ممنوعة. '+
        (approvalBlockedByStorage?' لا يمكن الاعتماد الآن: يوجد '+temporaryHoldIds.size+' معلم في الحفظ المؤقت و'+stagedSeatKeys.size+' مقعد لجنة مخزّن؛ أعد إسنادهم أو أعد المقاعد أولاً.':'')+
        (validationDeferred?' سيعاد الفحص الشامل للمسودة عند حفظها.':'')+'</div>'+
        '<div class="main '+(editorView==='matrix'?'hours-sheet-main':'')+'"><div class="edm-ie-board-wrap">'+(editorView==='matrix'?renderTeacherDayMatrix(rowsCache,mode,stats):renderBoard(rowsCache,stats,mode))+'</div>'+renderStorage(rowsCache,stats,mode)+'</div>'+(editorView==='matrix'?renderHoursFooter():'');
      panel.classList.toggle('readonly',!editable);
      bindRootDragDrop(panel);
      if(standaloneCenter()){const board=panel.querySelector('.edm-ie-board-wrap'),dock=panel.querySelector('.edm-ie-storage');if(board){board.scrollLeft=scrolls.x;board.scrollTop=scrolls.y;}if(dock)dock.scrollTop=scrolls.dock;}
      if(standaloneCenter()&&selected)paintStandaloneTargets(selected);
    }finally{renderBusy=false;renderFloorDutyChecker=previousFloorDutyChecker;activeRenderContext=null;}
  }
  function notify(message,type){if(typeof showToast==='function')showToast(message,type||'info');}
  function makeSnapshot(rows){return {rows:cloneRows(rows),locks:JSON.parse(JSON.stringify(state.lockedCommittees||{})),audit:Array.isArray(state.auditLog)?state.auditLog.slice():[],reserveTeacherAssignments:JSON.parse(JSON.stringify(state.reserveTeacherAssignments||[])),floorMonitorAssignments:JSON.parse(JSON.stringify(state.floorMonitorAssignments||[])),floorMonitorSubjectLabels:JSON.parse(JSON.stringify(state.floorMonitorSubjectLabels||{})),proposalChanges:(state.pendingDistributionProposal?.editorManualChanges||[]).slice(),holds:[...temporaryHoldIds],stagedSeats:[...stagedSeatKeys]};}
  function restoreMutationState(snapshot) {
    if(!snapshot)return;
    state.lockedCommittees=JSON.parse(JSON.stringify(snapshot.locks||{}));
    state.reserveTeacherAssignments=JSON.parse(JSON.stringify(snapshot.reserveTeacherAssignments||[]));
    state.floorMonitorAssignments=JSON.parse(JSON.stringify(snapshot.floorMonitorAssignments||[]));
    state.floorMonitorSubjectLabels=JSON.parse(JSON.stringify(snapshot.floorMonitorSubjectLabels||{}));
    temporaryHoldIds=new Set(snapshot.holds||[]);
    stagedSeatKeys=new Set(snapshot.stagedSeats||[]);
    if(Array.isArray(snapshot.audit))state.auditLog=snapshot.audit.slice();
    if(currentMode()==='proposal'&&state.pendingDistributionProposal)
      state.pendingDistributionProposal.editorManualChanges=(snapshot.proposalChanges||[]).slice();
  }
  function captureMovementUndoEntry(command,beforeSnapshot) {
    const affectedTeacherIds=[...new Set([
      ...(command.before||[]).map(item=>String(item.assignedTeacherId||'')),
      ...(command.assignments||[]).map(item=>String(item.assignedTeacherId||'')),
      ...(command.heldTeacherIds||[]).map(String)
    ].filter(Boolean))];
    const seats=(command.authorizedSeatIds||[]).map(id=>{
      let match=null;
      for(const row of beforeSnapshot.rows||[]){
        for(const slot of ['inv1','inv2']){
          if(movementSeatId(row.uid,slot)===id){match={row,slot};break;}
        }
        if(match)break;
      }
      if(!match)return null;
      const {row,slot}=match,lock=beforeSnapshot.locks?.[String(row.uid)]||{};
      const lockKey=slot==='inv1'?'inv1Id':'inv2Id';
      const sameMarkers=Array.isArray(row.manualSameDayAssignmentOverrideTeacherIds)
        ?row.manualSameDayAssignmentOverrideTeacherIds.map(String):[];
      const correctionMarkers=Array.isArray(row.manualCorrectionAfternoonOverrideTeacherIds)
        ?row.manualCorrectionAfternoonOverrideTeacherIds.map(String):[];
      const adminMarkers=Array.isArray(row.adminManualDutyOverrideTeacherIds)
        ?row.adminManualDutyOverrideTeacherIds.map(String):[];
      return {
        seatId:id,uid:String(row.uid),slot,
        lock:{had:Object.prototype.hasOwnProperty.call(lock,lockKey),value:lock[lockKey]??null},
        sameDay:{hadArray:Array.isArray(row.manualSameDayAssignmentOverrideTeacherIds),
          memberships:affectedTeacherIds.map(teacherId=>({teacherId,had:sameMarkers.includes(teacherId)}))},
        correction:{hadArray:Array.isArray(row.manualCorrectionAfternoonOverrideTeacherIds),
          memberships:affectedTeacherIds.map(teacherId=>({teacherId,had:correctionMarkers.includes(teacherId)}))},
        admin:{hadArray:Array.isArray(row.adminManualDutyOverrideTeacherIds),
          memberships:affectedTeacherIds.map(teacherId=>({teacherId,had:adminMarkers.includes(teacherId)}))},
        dashboard:slot==='inv1'
          ?{had:Object.prototype.hasOwnProperty.call(row,'dashboardManualOverride'),
            value:row.dashboardManualOverride==null?null:JSON.parse(JSON.stringify(row.dashboardManualOverride))}
          :null
      };
    });
    return {
      kind:'movement-delta',
      command:JSON.parse(JSON.stringify(command)),
      seats:seats.filter(Boolean),
      newlyHeldTeacherIds:(command.heldTeacherIds||[])
        .map(String).filter(id=>!(beforeSnapshot.holds||[]).map(String).includes(id))
    };
  }
  function restoreMovementUndoMetadata(entry,rows) {
    const setMembership=(row,property,metadata)=>{
      if(!row||!metadata)return;
      const current=Array.isArray(row[property])?row[property].map(String):[];
      for(const item of metadata.memberships||[]){
        const id=String(item.teacherId||'');
        const filtered=current.filter(value=>value!==id);
        if(item.had)filtered.push(id);
        current.splice(0,current.length,...filtered);
      }
      if(metadata.hadArray||current.length)row[property]=current;
      else delete row[property];
    };
    let locks=JSON.parse(JSON.stringify(state.lockedCommittees||{}));
    for(const meta of entry.seats||[]){
      const row=(rows||[]).find(item=>String(item.uid)===String(meta.uid));
      if(!row)continue;
      setMembership(row,'manualSameDayAssignmentOverrideTeacherIds',meta.sameDay);
      setMembership(row,'manualCorrectionAfternoonOverrideTeacherIds',meta.correction);
      setMembership(row,'adminManualDutyOverrideTeacherIds',meta.admin);
      if(meta.dashboard){
        if(meta.dashboard.had)row.dashboardManualOverride=meta.dashboard.value==null
          ?null:JSON.parse(JSON.stringify(meta.dashboard.value));
        else delete row.dashboardManualOverride;
      }
      const lock={...(locks[String(meta.uid)]||{})};
      const key=meta.slot==='inv1'?'inv1Id':'inv2Id';
      if(meta.lock?.had)lock[key]=meta.lock.value;
      else delete lock[key];
      if(!lock.inv1Id&&!lock.inv2Id)delete locks[String(meta.uid)];
      else locks[String(meta.uid)]=lock;
    }
    state.lockedCommittees=locks;
    for(const id of entry.newlyHeldTeacherIds||[])temporaryHoldIds.delete(String(id));
  }
  async function undoMovementCommand(entry) {
    if(currentMode()!=='edit'||!entry?.command||movementUndoBusy)return false;
    if(entry.undoApplied===true){
      notify('عُكست الحركة محلياً لكن حفظ التراجع لم يكتمل؛ استخدم «حفظ المسودة» لإتمام الحفظ دون تكرار التراجع.','warning');
      return false;
    }
    // The inverse is seat-scoped; unrelated unsaved rows remain untouched and
    // are included in the same validated draft write after the targeted reversal.
    movementUndoBusy=true;
    syncUndoButtonAvailability();
    try{
      const revision=movementRevision();
      if(revision===null||examCloudConflict===true){
        notify('تعذر التحقق من إصدار المسودة؛ لم يُنفّذ التراجع المحدد.','warning');return false;
      }
      const engine=window.ExamAssignmentMovementEngine;
      const planned=engine?.buildUndoCommand?.(entry.command,rowsCache,revision);
      if(!planned?.ok){
        notify(planned?.reason||'تغير أحد المقاعد المتأثرة؛ رُفض التراجع حتى لا يمحو حركة أحدث.','warning');return false;
      }
      const applied=engine.applyCommand(rowsCache,planned.command,roster());
      if(!applied?.ok){
        notify(applied?.reason||'تعذر عكس المقاعد المصرح بها فقط.','error');return false;
      }
      const authorized=new Set(entry.command.authorizedSeatIds||[]);
      const seatById=new Map();
      rowsCache.forEach(row=>['inv1','inv2'].forEach(slot=>{
        seatById.set(movementSeatId(row.uid,slot),{row,slot});
      }));
      const authorizedRowUids=new Set([...authorized]
        .map(id=>seatById.get(id)?.row?.uid).filter(Boolean).map(String));
      for(const change of planned.command.assignments){
        if(!change.assignedTeacherId)continue;
        const seat=seatById.get(change.seatId);
        const finalRow=applied.rows.find(item=>String(item.uid)===String(seat?.row?.uid));
        const teacher=rosterTeacher(change.assignedTeacherId);
        const issue=strictMovementEligibility(
          teacher,finalRow,applied.rows,authorizedRowUids,seat?.slot,authorized
        );
        if(issue&&!isAllowedMovementGrade9NationalityOverride(issue,finalRow)){
          notify('رُفض التراجع؛ لم يعد إسناد أحد المعلمين متاحاً بالكامل في تاريخ المهمة: '+issue,'warning');
          return false;
        }
      }
      const affectedTeacherIds=[...new Set([
        ...(entry.command.before||[]).map(item=>String(item.assignedTeacherId||'')),
        ...(entry.command.assignments||[]).map(item=>String(item.assignedTeacherId||''))
      ].filter(Boolean))];
      if(!refreshManualSameDayOverrides(applied.rows,affectedTeacherIds,false,authorizedRowUids)){
        notify('رُفض التراجع لأن فحص أوقات اللجان يتطلب تغييراً خارج المقاعد المصرح بها.','warning');return false;
      }
      for(const row of applied.rows){
        if(row.inv1?.id&&row.inv2?.id&&String(row.inv1.id)===String(row.inv2.id)){
          notify('رُفض التراجع لأن المعلم نفسه سيشغل مقعدي اللجنة.','error');return false;
        }
      }
      const current=makeSnapshot(rowsCache);
      restoreMovementUndoMetadata(entry,applied.rows);
      const details='تراجع محدد عن حركة '+entry.command.operationType+' ('+
        entry.command.operationId+')؛ عُكست المقاعد المصرح بها فقط: '+
        (entry.command.authorizedSeatIds||[]).join(', ')+
        '. سُجل التراجع كحركة مستقلة ولم تُستعد لقطة التوزيع الكاملة.';
      const saved=saveRows(applied.rows,'edit',current,details);
      if(!saved){
        state.assignments=cloneRows(current.rows);
        restoreMutationState(current);
        notify('تعذر تنفيذ التراجع المحدد؛ بقيت الحركة السابقة كما هي.','error');return false;
      }
      const persisted=await saveDraft({atomicAssignmentMovement:true});
      if(examCloudConflict===true){
        state.assignments=cloneRows(current.rows);
        restoreMutationState(current);
        hasUnsavedChanges=false;derivedStateDirty=false;
        render();
        notify('رفض الخادم التراجع لأن إصدار المسودة أصبح قديماً. لم يُكتب التراجع فوق النسخة الأحدث؛ حدّث المعاينة.','warning');
        return false;
      }
      if(!persisted){
        entry.undoApplied=true;
        render();
        notify('عُكس نطاق المقاعد المحدد محلياً، لكن تعذر حفظ التراجع سحابياً؛ استخدم «حفظ المسودة» لإتمام الحفظ دون إعادة تطبيق التراجع.','warning');
        return false;
      }
      if(history[history.length-1]===entry)history.pop();
      render();
      notify('تم التراجع المحدد وحُفظت المسودة؛ بقيت كل المقاعد والتعديلات خارج نطاق الحركة كما هي، وسُجل التراجع في سجل التدقيق.','success');
      return true;
    }catch(error){
      console.error('Targeted assignment movement undo failed:',error);
      notify('تعذر إكمال التراجع المحدد؛ لم يُعتمد أي تغيير.','error');
      return false;
    }finally{
      movementUndoBusy=false;
      syncUndoButtonAvailability();
    }
  }
  function stageCommitteeSeat(data) {
    const which=currentMode();
    if(!['proposal','edit'].includes(which))return false;
    const slot=String(data?.fromSlot||'');
    const uid=String(data?.fromUid||'');
    if(!['inv1','inv2'].includes(slot))return false;
    const rows=cloneRows(rowsCache);
    const row=rows.find(item=>String(item.uid)===uid);
    if(!row||!row[slot]?.id||String(row[slot].id)!==String(data?.teacherId||'')) {
      notify('تغير موقع بطاقة اللجنة؛ حدّث العرض ثم أعد السحب.','warning');
      return false;
    }
    if(slot==='inv2'&&requiredSeats(row)!==2)return false;
    const key=seatKey(uid,slot);
    if(stagedSeatKeys.has(key))return false;
    const before=makeSnapshot(rowsCache);
    const removed=clonePerson(row[slot]);
    row[slot]=null;
    markNationalityException(row);
    setLock(uid,slot,null,which);
    stagedSeatKeys.add(key);
    if(which==='edit'&&!refreshManualSameDayOverrides(rows)){
      restoreMutationState(before);
      notify('تعذر تخزين البطاقة؛ يوجد تعارض في التكليفات اليدوية لهذا اليوم.','error');
      return false;
    }
    history.push(before);if(history.length>40)history.shift();
    const saved=saveRows(rows,which,before,
      'تخزين بطاقة لجنة '+(row.committeeLabel||row.committeeNum||row.uid)+' بتاريخ '+dateKey(row.date)+
      ' بعد إخلاء مقعد '+(slot==='inv1'?'المراقب الأول':'المراقب الثاني')+'.');
    if(!saved){
      history.pop();restoreMutationState(before);
      return false;
    }
    notify('نُقلت بطاقة اللجنة إلى صندوق التخزين؛ أصبح '+teacherName(removed)+' متاحاً للترشيح ولم يتغير التوزيع الرسمي.','success');
    return true;
  }
  function unstageCommitteeSeat(key) {
    const parsed=parseSeatKey(key);
    if(!parsed||!stagedSeatKeys.has(String(key)))return false;
    const row=rowsCache.find(item=>String(item.uid)===parsed.uid);
    if(!row||row[parsed.slot]?.id)return false;
    const before=makeSnapshot(rowsCache);
    stagedSeatKeys.delete(String(key));
    history.push(before);if(history.length>40)history.shift();
    const saved=saveRows(cloneRows(rowsCache),currentMode(),before,
      'إعادة بطاقة اللجنة '+(row.committeeLabel||row.committeeNum||row.uid)+' إلى المقعد الشاغر في اللوحة.');
    if(!saved){history.pop();stagedSeatKeys=new Set(before.stagedSeats||[]);return false;}
    notify('أعيدت البطاقة إلى مقعدها الشاغر في لوحة اللجان.','success');
    return true;
  }
  function stagedSeatDropIssue(data,targetTeacherId,targetDate) {
    const key=seatKey(data?.fromUid,data?.fromSlot);
    const date=dateKey(targetDate);
    const cacheKey=['staged-seat',key,String(targetTeacherId||''),date].join('|');
    if(dragValidationCache.has(cacheKey))return dragValidationCache.get(cacheKey);
    let issue='';
    const parsed=parseSeatKey(key);
    const row=parsed?rowsCache.find(item=>String(item.uid)===parsed.uid):null;
    if(!['edit','proposal'].includes(currentMode()))issue='إسناد البطاقة المخزنة متاح في مسودة التوزيع أو التعديل فقط.';
    else if(!parsed||!stagedSeatKeys.has(key))issue='بطاقة اللجنة لم تعد في صندوق التخزين؛ حدّث العرض ثم أعد المحاولة.';
    else if(!row||row[parsed.slot]?.id)issue='المقعد لم يعد شاغراً؛ حدّث العرض ثم أعد المحاولة.';
    else if(dateKey(row.date)!==date)issue='تاريخ الاختبار ثابت؛ أسند البطاقة إلى معلم في اليوم نفسه فقط.';
    else {
      const teacher=rosterTeacher(targetTeacherId);
      if(!teacher)issue='المعلم الهدف غير موجود في دليل المدرسة.';
      else issue=strictMovementEligibility(
        teacher,row,rowsCache,new Set([String(row.uid)]),parsed.slot,
        new Set([movementSeatId(row.uid,parsed.slot)])
      );
    }
    if(dragValidationCache.size>512)dragValidationCache.clear();
    dragValidationCache.set(cacheKey,issue);
    return issue;
  }
  function assignStagedSeatToTeacher(data,targetTeacherId,targetDate) {
    const which=currentMode(),parsed=parseSeatKey(seatKey(data?.fromUid,data?.fromSlot));
    if(!['edit','proposal'].includes(which)||!parsed||!stagedSeatKeys.has(seatKey(parsed.uid,parsed.slot)))return false;
    const issue=stagedSeatDropIssue(data,targetTeacherId,targetDate);
    if(issue&&!issue.startsWith('استثناء إداري:')){
      notify(issue,'error');return false;
    }
    const rows=cloneRows(rowsCache),row=rows.find(item=>String(item.uid)===parsed.uid);
    const teacher=rosterTeacher(targetTeacherId);
    if(!row||row[parsed.slot]?.id||!teacher)return false;
    const before=makeSnapshot(rowsCache);
    row[parsed.slot]=clonePerson(teacher);
    markNationalityException(row);
    setLock(row.uid,parsed.slot,teacher,which);
    markAdminManualDutyOverride(row,teacher.id,issue);
    stagedSeatKeys.delete(seatKey(parsed.uid,parsed.slot));
    if(!refreshManualSameDayOverrides(rows)){
      restoreMutationState(before);
      notify('تعذر إسناد البطاقة؛ أوقات اللجان متداخلة أو غير مكتملة.','error');return false;
    }
    history.push(before);if(history.length>40)history.shift();
    const saved=saveRows(rows,which,before,
      'إسناد بطاقة اللجنة '+(row.committeeLabel||row.committeeNum||row.uid)+' إلى '+teacherName(teacher)+
      ' من صندوق التخزين بتاريخ '+dateKey(row.date)+'. '+
      correctionOverrideAuditSuffix(teacher,row.date)+' '+
      adminManualDutyOverrideAuditSuffix(teacher,row,issue));
    if(!saved){
      history.pop();restoreMutationState(before);
      return false;
    }
    if(issue.startsWith('استثناء إداري:'))notify(issue+' سُجل الاستثناء على اللجنة.','warning');
    return true;
  }
  function changedMatrixTeacherIds(previousRows,nextRows) {
    const before=new Map((Array.isArray(previousRows)?previousRows:[]).map(row=>[String(row.uid||''),row]));
    const after=new Map((Array.isArray(nextRows)?nextRows:[]).map(row=>[String(row.uid||''),row]));
    const ids=new Set(),keys=new Set([...before.keys(),...after.keys()]);
    keys.forEach(key=>{
      const oldRow=before.get(key),newRow=after.get(key);
      ['inv1','inv2'].forEach(slot=>{
        const oldId=String(oldRow?.[slot]?.id||''),newId=String(newRow?.[slot]?.id||'');
        if(oldId!==newId){if(oldId)ids.add(oldId);if(newId)ids.add(newId);}
      });
    });
    return ids;
  }
  function patchMatrixAfterSave(rows,oldSnapshot) {
    const panel=root||byId(ROOT_ID);
    const matrix=panel?.querySelector('.edm-ie-matrix');
    if(editorView!=='matrix'||!matrix||!oldSnapshot?.rows)return false;
    const affectedIds=changedMatrixTeacherIds(oldSnapshot.rows,rows);
    // A staging/unstaging action may only change the storage metadata while
    // every teacher assignment remains identical. Keep the matrix DOM untouched
    // and refresh its side panel instead of forcing a full editor render.
    const stats=statsFor(rows);
    const previousContext=activeRenderContext;
    try{
      activeRenderContext=buildRenderContext(rows);
      const partial=document.createElement('div');
      partial.innerHTML=renderTeacherDayMatrix(rows,'edit',stats,affectedIds);
      const partialRows=[...partial.querySelectorAll('tr[data-editor-matrix-teacher]')];
      const body=matrix.querySelector('tbody');
      if(!body)return false;
      // Remove stale affected rows first: with an active search, moving a
      // committee can make its former teacher stop matching the query.
      affectedIds.forEach(id=>{
        const current=[...body.querySelectorAll('tr[data-editor-matrix-teacher]')]
          .find(item=>item.getAttribute('data-editor-matrix-teacher')===String(id));
        if(current)current.remove();
      });
      partialRows.sort((a,b)=>
        Number(a.getAttribute('data-editor-matrix-order')||Number.MAX_SAFE_INTEGER)-
        Number(b.getAttribute('data-editor-matrix-order')||Number.MAX_SAFE_INTEGER)
      );
      partialRows.forEach(nextRow=>{
        const order=Number(nextRow.getAttribute('data-editor-matrix-order'));
        const before=[...body.querySelectorAll('tr[data-editor-matrix-teacher]')].find(current=>{
          const currentOrder=Number(current.getAttribute('data-editor-matrix-order'));
          return Number.isFinite(currentOrder)&&currentOrder>order;
        });
        body.insertBefore(nextRow,before||null);
      });

      // The workload order can change for teachers whose rows were not rebuilt
      // (for example, after moving a committee from one teacher to another).
      // Recompute ranks for the complete roster and reorder the existing row
      // nodes. This preserves unaffected row identity and their event/scroll
      // state while keeping every visible row in the same actual-hours order
      // as a full matrix render.
      const sortedRoster=sortTeachersByActualHours(activeRenderContext.roster||roster(),stats);
      const orderByTeacher=new Map(sortedRoster.map((teacher,index)=>[
        String(teacher.id||''),index
      ]));
      const liveRows=[...body.querySelectorAll('tr[data-editor-matrix-teacher]')];
      liveRows.forEach(row=>{
        const teacherId=String(row.getAttribute('data-editor-matrix-teacher')||'');
        const order=orderByTeacher.get(teacherId);
        if(!Number.isFinite(order))return;
        row.setAttribute('data-editor-matrix-order',String(order));
        const indexCell=row.querySelector('.matrix-index');
        if(indexCell)indexCell.textContent=String(order+1);
      });
      liveRows.sort((a,b)=>
        Number(a.getAttribute('data-editor-matrix-order')||Number.MAX_SAFE_INTEGER)-
        Number(b.getAttribute('data-editor-matrix-order')||Number.MAX_SAFE_INTEGER)
      );
      if(liveRows.length){
        body.querySelectorAll('tr:not([data-editor-matrix-teacher])').forEach(row=>row.remove());
        liveRows.forEach(row=>body.appendChild(row));
      }else{
        const emptyRow=document.createElement('tr');
        const cell=document.createElement('td');
        cell.colSpan=matrix.querySelectorAll('thead th').length;
        cell.className='edm-ie-matrix-empty';
        cell.textContent=searchQuery.trim()?'لا توجد نتائج مطابقة للبحث.':'لا توجد بيانات معلمين أو أيام لعرضها.';
        emptyRow.appendChild(cell);
        body.replaceChildren(emptyRow);
      }
      // Update only the compact metrics and storage panel; preserve the matrix
      // table, its scroll position, and every unaffected teacher row.
      const kpis=panel.querySelector('.edm-ie-kpis');
      if(kpis)kpis.outerHTML=renderHoursKpis(rows,stats);
      const storage=panel.querySelector('.edm-ie-storage');
      if(storage){
        const storageScrollTop=storage.scrollTop,storageScrollLeft=storage.scrollLeft;
        const storageHost=document.createElement('div');
        storageHost.innerHTML=renderStorage(rows,stats,'edit');
        const nextStorage=storageHost.querySelector('.edm-ie-storage');
        if(nextStorage){
          storage.replaceWith(nextStorage);
          nextStorage.scrollTop=storageScrollTop;
          nextStorage.scrollLeft=storageScrollLeft;
        }
      }
      const saveButton=panel.querySelector('[data-editor-save-draft]');
      if(saveButton)saveButton.disabled=false;
      const undoButton=panel.querySelector('[data-editor-undo]');
      if(undoButton)undoButton.disabled=!history.length||history[history.length-1]?.undoApplied===true||movementUndoBusy||crossDutyMovementBusy;
      const approveButton=panel.querySelector('[data-editor-approve]:not([data-editor-save-approve])');
      if(approveButton)approveButton.disabled=true;
      const saveApproveButton=panel.querySelector('[data-editor-save-approve]');
      if(saveApproveButton)saveApproveButton.disabled=temporaryHoldIds.size>0||stagedSeatKeys.size>0||
        saveAndApproveBusy||examCloudAccess?.canManage!==true||examCloudAccess?.isGeneralAdmin!==true||
        EXAM_COMMITTEES_VIEWER_MODE===true;
      const notice=panel.querySelector('.notice');
      if(notice)notice.textContent='توجد تغييرات غير محفوظة؛ حدّث النظام صفوف المعلمين المتأثرين فقط. لم يتغير التوزيع الرسمي حتى حفظ المسودة ثم اعتمادها.';
      rowsCache=cloneRows(rows);
      return true;
    }catch(error){
      return false;
    }finally{
      activeRenderContext=previousContext;
    }
  }
  function saveRows(rows,which,oldSnapshot,details) {
    if(which==='proposal'){
      syncRows(rows,which);
      if(state.pendingDistributionProposal){
        state.pendingDistributionProposal.standbyPlan=window.ExamDistributionEngine?.StandbyAllocator?.plan?.(
          rows.filter(row=>['grade9','grade10','grade11'].includes(String(row.stageId||''))),
          getCoreDistributionTeacherRoster(roster()),getReleaseMap(),
          [...statsFor(rows).values()],state.standbyRequiredPerPeriod??1,
          state.pendingDistributionProposal.grade12Committees||[]
        ) || state.pendingDistributionProposal.standbyPlan;
        if(state.pendingDistributionProposal.engineReport)
          state.pendingDistributionProposal.engineReport.standbyPlan=state.pendingDistributionProposal.standbyPlan;
      }
      if(details){const p=state.pendingDistributionProposal;p.editorManualChanges=[...(p.editorManualChanges||[]),String(details).slice(0,240)].slice(-30);}
      selected=null;render({skipValidation:true});
      window.refreshExamDistributionProposalSummary?.();
      notify('تم تحديث المقترح فقط. لم يتغير التوزيع الرسمي.','success');return true;
    }
    if(which!=='edit')return false;
    if(standaloneCenter()&&!centerHistoryReplay)centerRedo=[];
    syncManualCorrectionAfternoonOverrides(rows);
    state.assignments=cloneRows(rows);
    if(details&&typeof logAudit==='function'){
      const auditText=String(details);
      const exceptionAt=auditText.indexOf('استثناء مدير النظام:');
      // Keep the actual administrator exception, teacher and date at the front
      // of the bounded audit field. The verbose movement description must not
      // truncate the safety-critical override record.
      const auditDetails=(exceptionAt>=0
        ? auditText.slice(exceptionAt)+' '+auditText.slice(0,exceptionAt)
        : auditText).slice(0,240);
      logAudit('تعديل تفاعلي للتوزيع',auditDetails);
    }
    // Assignments are a local working draft. Do not rebuild release plans,
    // dashboard reports and manager tables after every drag/drop operation.
    // Their derived projections are refreshed once when the administrator saves.
    derivedStateDirty=true;
    hasUnsavedChanges=true;
    selected=null;
    if(editorView==='matrix'&&!standaloneCenter()&&patchMatrixAfterSave(rows,oldSnapshot)){
      notify('نُفّذت الحركة بتحديث صفوف المعلمين المتأثرين وصندوق التخزين فقط؛ لم يتغير التوزيع الرسمي.','info');
      return true;
    }
    render({skipValidation:true});
    notify('نُفّذت الحركة؛ سيجري الفحص الشامل عند حفظ المسودة، ولم يتغير التوزيع الرسمي.','info');
    return true;
  }
  function movementRevision() {
    const value=Number(window.ExamDistributionWorkspace?.revision);
    return Number.isSafeInteger(value)&&value>=0?value:null;
  }
  function movementSeatId(uid,slot) {
    return window.ExamAssignmentMovementEngine?.seatId?.(uid,slot)||'';
  }
  function movementSeatLabel(row,slot) {
    return (row?.committeeLabel||('لجنة رقم '+String(row?.committeeNum??row?.uid??'')))+
      ' — '+(slot==='inv1'?'المراقب الأول':'المراقب الثاني')+' — '+dateKey(row?.date);
  }
  function movementSeat(uid,slot,rows=rowsCache) {
    const row=(rows||[]).find(item=>String(item.uid)===String(uid));
    if(!row||!['inv1','inv2'].includes(String(slot)))return null;
    return {row,uid:String(uid),slot:String(slot),id:movementSeatId(uid,slot)};
  }
  function openMovementDialog(markup) {
    root?.querySelector('#edm-ie-movement-dialog')?.remove();
    root?.insertAdjacentHTML('beforeend',
      '<div id="edm-ie-movement-dialog" role="presentation" style="position:fixed;inset:0;z-index:100010;background:rgba(15,23,42,.62);display:flex;align-items:center;justify-content:center;padding:14px">'+
      '<section role="dialog" aria-modal="true" aria-labelledby="edm-ie-movement-title" style="width:min(640px,96vw);max-height:88vh;overflow:auto;background:#fff;border:1px solid #cbd5e1;border-radius:17px;padding:18px;box-shadow:0 22px 70px rgba(0,0,0,.3);direction:rtl;color:#0f172a">'+markup+'</section></div>');
  }
  function closeMovementDialog() {
    pendingMovementIntent=null;pendingMovementCommand=null;
    root?.querySelector('#edm-ie-movement-dialog')?.remove();
  }
  function movementCommandOptions(intent) {
    if(intent.operationType==='ASSIGN')return {
      targetSeatId:intent.targetSeatId,
      assignedTeacherId:intent.assignedTeacherId,
      displacedDestination:intent.displacedDestination||''
    };
    if(intent.operationType==='SWAP')return {firstSeatId:intent.sourceSeatId,secondSeatId:intent.targetSeatId};
    if(intent.operationType==='MOVE')return {
      sourceSeatId:intent.sourceSeatId,targetSeatId:intent.targetSeatId,
      displacedDestination:intent.displacedDestination||''
    };
    return {seatIds:intent.seatIds||[],direction:intent.direction||'forward'};
  }
  function crossDutyStableJson(value) {
    const normalize=item=>{
      if(Array.isArray(item))return item.map(normalize);
      if(item&&typeof item==='object'){
        const output={};
        Object.keys(item).sort().forEach(key=>output[key]=normalize(item[key]));
        return output;
      }
      return item;
    };
    return JSON.stringify(normalize(value));
  }
  function crossDutyRecordKey(kind,item) {
    if(kind==='reserve')return dateKey(item?.date)+'|'+String(item?.periodId||'')+'|'+String(item?.teacherId||'');
    if(kind==='floor')return dateKey(item?.date)+'|'+String(item?.periodId||'')+'|'+
      String(item?.subjectKey||'')+'|'+String(item?.teacherId||'');
    return '';
  }
  function withCrossDutyValidationState(rows,reserve,floor,labels,callback) {
    const previous={
      assignments:state.assignments,
      reserve:state.reserveTeacherAssignments,
      floor:state.floorMonitorAssignments,
      labels:state.floorMonitorSubjectLabels
    };
    try{
      state.assignments=cloneRows(rows);
      state.reserveTeacherAssignments=JSON.parse(JSON.stringify(reserve||[]));
      state.floorMonitorAssignments=JSON.parse(JSON.stringify(floor||[]));
      state.floorMonitorSubjectLabels=JSON.parse(JSON.stringify(labels||{}));
      return callback();
    }finally{
      state.assignments=previous.assignments;
      state.reserveTeacherAssignments=previous.reserve;
      state.floorMonitorAssignments=previous.floor;
      state.floorMonitorSubjectLabels=previous.labels;
    }
  }
  function crossDutyTeacherIssue(teacher,date,rows,reserve,floor,ignoredRecordKey='') {
    const id=String(teacher?.id||''),day=dateKey(date);
    if(!id||!day)return 'بيانات المعلم أو تاريخ التكليف غير مكتملة.';
    if(ConstraintValidator.isExcused(teacher,day))return 'لدى المعلم استثناء أو إعفاء في هذا التاريخ.';
    if(ConstraintValidator.isGradingReleaseDay(teacher,day,getReleaseMap()))
      return 'المعلم ضمن مجموعة تصحيح في هذا التاريخ؛ لا يسمح بسحبه فردياً.';
    // Keep Grade 12's paid duties as a hard exclusion, but do not use the
    // combined core-unavailable helper here: it also sees the floor ledger.
    // During targeted undo the original floor row is already restored into the
    // working ledger, so that helper would reject the very row being restored.
    // The explicit floor-ledger check below enforces every other same-day floor
    // duty while allowing only the exact record identified by ignoredRecordKey.
    if(typeof isTeacherAssignedToGrade12OnDate!=='function' ||
       isTeacherAssignedToGrade12OnDate(id,day))
      return 'لدى المعلم تكليف مدفوع للصف الثاني عشر في هذا التاريخ.';
    if(assignmentsOnDate(rows,id,day,new Set()).length)
      return 'لدى المعلم مراقبة لجنة أخرى في هذا التاريخ.';
    if((reserve||[]).some(item=>String(item.teacherId||'')===id&&dateKey(item.date)===day&&
      crossDutyRecordKey('reserve',item)!==ignoredRecordKey))
      return 'لدى المعلم تكليف احتياط آخر في هذا التاريخ.';
    if((floor||[]).some(item=>String(item.teacherId||'')===id&&dateKey(item.date)===day&&
      crossDutyRecordKey('floor',item)!==ignoredRecordKey))
      return 'لدى المعلم مراقبة دور أخرى في هذا التاريخ.';
    if(specialDuties(teacher).some(item=>dateKey(item.date)===day)||
       (window.ExamSpecialCommittee?.getActiveRecords?.()||[]).some(item=>dateKey(item.date)===day&&
        [item?.inv1?.id,item?.inv2?.id,item?.inv1Id,item?.inv2Id].some(value=>String(value||'')===id)))
      return 'لدى المعلم لجنة خاصة أو لقاء في هذا التاريخ.';
    return '';
  }
  function crossDutySideLedgerIssue(teacher,date,reserve,floor,ignoredRecordKey='') {
    // Reuse the same hard date/role checks, but intentionally pass no committee
    // rows: the committee engine itself allows non-overlapping same-day duties.
    // Side-ledger conflicts (another reserve/floor duty) must never be softened
    // into a General Admin exception when moving a teacher into a committee.
    return crossDutyTeacherIssue(teacher,date,[],reserve,floor,ignoredRecordKey);
  }

  function validateCrossDutyGroup(target,teacher,reserve,floor) {
    if(!target||!['reserve','floor'].includes(target.kind))return 'حدد وجهة احتياط أو مراقبة دور صحيحة.';
    const day=dateKey(target.date),period=String(target.periodId||'').trim(),id=String(teacher?.id||'');
    if(!day||!period||!id)return 'بيانات وجهة التكليف غير مكتملة.';
    if(target.kind==='reserve'){
      const context=window.ExamReserveManagerAPI?.getContext?.();
      if(!context?.canOpen||!context.dates?.some(item=>item.date===day&&
        (item.periods||[]).some(value=>String(value.id)===period)))
        return 'فترة الاحتياط الهدف لم تعد موجودة في جدول الاختبارات.';
      const count=(reserve||[]).filter(item=>dateKey(item.date)===day&&String(item.periodId||'')===period).length;
      if(count>=80)return 'بلغت قائمة الاحتياط الحد الأقصى لهذه الفترة.';
      if((reserve||[]).some(item=>dateKey(item.date)===day&&String(item.periodId||'')===period&&
        String(item.teacherId||'')===id))return 'المعلم موجود بالفعل في مجموعة الاحتياط الهدف.';
      return '';
    }
    const subjectKey=String(target.subjectKey||'').trim();
    if(!subjectKey)return 'مجموعة مراقبة الدور لا تحتوي مفتاح مادة صالحاً.';
    const context=window.ExamFloorMonitorManagerAPI?.getContext?.();
    const exam=(context?.exams||[]).find(item=>item.date===day&&String(item.periodId||'')===period&&
      String(item.subjectKey||'')===subjectKey);
    if(!context?.canOpen||!exam)return 'مجموعة مراقبي الدور الهدف لم تعد موجودة في جدول المادة والفترة.';
    const count=(floor||[]).filter(item=>dateKey(item.date)===day&&String(item.periodId||'')===period&&
      String(item.subjectKey||'')===subjectKey).length;
    if(count>=30)return 'بلغت مجموعة مراقبي الدور الحد الأقصى لهذه المادة والفترة.';
    if((floor||[]).some(item=>dateKey(item.date)===day&&String(item.periodId||'')===period&&
      String(item.subjectKey||'')===subjectKey&&String(item.teacherId||'')===id))
      return 'المعلم موجود بالفعل في مجموعة مراقبة الدور الهدف.';
    const activePeriods=new Set((context.exams||[]).map(item=>
      dateKey(item.date)+'|'+String(item.periodId||'')
    ));
    const previousFloorDays=new Set((floor||[]).filter(item=>
      String(item.teacherId||'')===id&&activePeriods.has(dateKey(item.date)+'|'+String(item.periodId||''))
    ).map(item=>dateKey(item.date)).filter(value=>value&&value!==day));
    if(previousFloorDays.size){
      const candidate=context.teachers?.find(item=>String(item.id||'')===id);
      const hours=Number(candidate?.hours);
      const highest=(context.teachers||[]).reduce((max,item)=>{
        const value=Number(item?.hours);
        return item?.hours!==null&&item?.hours!==undefined&&item?.hours!==''&&Number.isFinite(value)
          ?Math.max(max,value):max;
      },0);
      if(!Number.isFinite(hours)||hours>highest-5)
        return 'لا يسمح بتكرار مراقبة الدور في أيام متعددة إلا للمعلم الأقل نصاباً بما لا يقل عن خمس ساعات عن أعلى نصاب.';
    }
    return '';
  }
  function createCrossDutyRecord(target,teacher) {
    if(target.kind==='reserve')return {
      date:dateKey(target.date),periodId:String(target.periodId),
      teacherId:String(teacher.id),displayName:teacherName(teacher),manualOnly:false
    };
    return {
      date:dateKey(target.date),periodId:String(target.periodId),
      subjectKey:String(target.subjectKey),teacherId:String(teacher.id)
    };
  }
  function crossDutyRecordDeltas(kind,before,after) {
    const keyFn=item=>crossDutyRecordKey(kind,item);
    const beforeMap=new Map((before||[]).map(item=>[keyFn(item),item]));
    const afterMap=new Map((after||[]).map(item=>[keyFn(item),item]));
    const keys=new Set([...beforeMap.keys(),...afterMap.keys()]);
    const deltas=[];
    for(const key of keys){
      const oldValue=beforeMap.get(key)||null,newValue=afterMap.get(key)||null;
      if(crossDutyStableJson(oldValue)!==crossDutyStableJson(newValue))
        deltas.push({kind,key,before:oldValue?JSON.parse(JSON.stringify(oldValue)):null,
          after:newValue?JSON.parse(JSON.stringify(newValue)):null});
    }
    return deltas;
  }
  function crossDutyLabelDeltas(before,after) {
    const keys=new Set([...Object.keys(before||{}),...Object.keys(after||{})]),deltas=[];
    for(const key of keys){
      const oldValue=Object.prototype.hasOwnProperty.call(before||{},key)?before[key]:null;
      const newValue=Object.prototype.hasOwnProperty.call(after||{},key)?after[key]:null;
      if(oldValue!==newValue)deltas.push({key,before:oldValue,after:newValue});
    }
    return deltas;
  }
  function buildCrossDutyMovementPlan(source,target,operationType,displacedDestination) {
    if(currentMode()!=='edit'||examCloudAccess?.canManage!==true||
       examCloudAccess?.isGeneralAdmin!==true||EXAM_COMMITTEES_VIEWER_MODE===true)
      return {ok:false,reason:'النقل بين أنواع التكليفات متاح لمدير النظام العام داخل تعديل التوزيع فقط.'};
    const revision=movementRevision();
    if(revision===null||examCloudConflict===true)return {ok:false,reason:'تعذر التحقق من إصدار المسودة السحابي.'};
    if(!source||!target||source.kind===target.kind&&source.kind==='committee')
      return {ok:false,reason:'اختر مصدرًا ووجهة من نوعي تكليف مختلفين.'};

    const rows=cloneRows(rowsCache);
    const reserve=JSON.parse(JSON.stringify(state.reserveTeacherAssignments||[]));
    const floor=JSON.parse(JSON.stringify(state.floorMonitorAssignments||[]));
    const labels=JSON.parse(JSON.stringify(state.floorMonitorSubjectLabels||{}));
    let sourceTeacher=null,sourceRecord=null,sourceRow=null,sourceSlot='';
    let targetRow=null,targetSlot='',displacedTeacher=null,seatIssue='';
    let sourceRecordKey='',sourceDutyDate='',sourceDutyPeriod='',sourceDutySubject='';
    if(source.kind==='committee'){
      sourceSlot=String(source.slot||'');
      sourceRow=rows.find(item=>String(item.uid)===String(source.uid));
      if(!sourceRow||!['inv1','inv2'].includes(sourceSlot)||!sourceRow[sourceSlot]?.id||
         String(sourceRow[sourceSlot].id)!==String(source.teacherId||''))
        return {ok:false,reason:'تغير شاغل مقعد اللجنة المصدر؛ حدّث المصفوفة وأعد المعاينة.'};
      if(paid(sourceRow)||!['grade9','grade10','grade11'].includes(stageKey(sourceRow)))
        return {ok:false,reason:'لا يجوز نقل تكليف الصف الثاني عشر المدفوع إلى سجلات 9–11.'};
      sourceTeacher=rosterTeacher(source.teacherId);
      if(!sourceTeacher)return {ok:false,reason:'المعلم المصدر غير موجود في دليل المدرسة.'};
      sourceDutyDate=dateKey(sourceRow.date);
      sourceRow[sourceSlot]=null;sourceRow[sourceSlot+'Id']=null;
    }else if(source.kind==='reserve'){
      sourceRecord=reserve.find(item=>crossDutyRecordKey('reserve',item)===String(source.key||''));
      if(!sourceRecord||sourceRecord.manualOnly===true||String(sourceRecord.teacherId||'')!==String(source.teacherId||''))
        return {ok:false,reason:'سجل الاحتياط المصدر لم يعد موجوداً أو أنه إدخال يدوي غير مرتبط بمعلم.'};
      sourceRecordKey=crossDutyRecordKey('reserve',sourceRecord);
      sourceTeacher=rosterTeacher(sourceRecord.teacherId);
      if(!sourceTeacher)return {ok:false,reason:'المعلم المصدر للاحتياط لم يعد موجوداً في الدليل.'};
      sourceDutyDate=dateKey(sourceRecord.date);sourceDutyPeriod=String(sourceRecord.periodId||'');
      reserve.splice(reserve.indexOf(sourceRecord),1);
    }else if(source.kind==='floor'){
      sourceRecord=floor.find(item=>crossDutyRecordKey('floor',item)===String(source.key||''));
      if(!sourceRecord||sourceRecord.manualOnly===true||String(sourceRecord.teacherId||'')!==String(source.teacherId||''))
        return {ok:false,reason:'سجل مراقب الدور المصدر لم يعد موجوداً أو أنه إدخال يدوي غير مرتبط بمعلم.'};
      sourceRecordKey=crossDutyRecordKey('floor',sourceRecord);
      sourceTeacher=rosterTeacher(sourceRecord.teacherId);
      if(!sourceTeacher)return {ok:false,reason:'المعلم المصدر لمراقبة الدور لم يعد موجوداً في الدليل.'};
      sourceDutyDate=dateKey(sourceRecord.date);sourceDutyPeriod=String(sourceRecord.periodId||'');
      sourceDutySubject=String(sourceRecord.subjectKey||'');
      floor.splice(floor.indexOf(sourceRecord),1);
    }else return {ok:false,reason:'نوع مصدر التكليف غير مدعوم.'};

    if(source.kind===target.kind&&source.kind==='reserve'&&
       source.date===dateKey(target.date)&&source.periodId===String(target.periodId||''))
      return {ok:false,reason:'المعلم موجود في مجموعة الاحتياط نفسها؛ اختر فترة أو نوع تكليف آخر.'};
    if(source.kind===target.kind&&source.kind==='floor'&&
       source.date===dateKey(target.date)&&source.periodId===String(target.periodId||'')&&
       source.subjectKey===String(target.subjectKey||''))
      return {ok:false,reason:'المعلم موجود في مجموعة مراقبة الدور نفسها؛ اختر مجموعة أخرى.'};
    if(target.kind==='committee'){
      targetSlot=String(target.slot||'');
      targetRow=rows.find(item=>String(item.uid)===String(target.uid));
      if(!targetRow||!['inv1','inv2'].includes(targetSlot)||paid(targetRow)||
         !['grade9','grade10','grade11'].includes(stageKey(targetRow))||
         targetSlot==='inv2'&&requiredSeats(targetRow)!==2)
        return {ok:false,reason:'المقعد الهدف غير صالح لمحرك الحركات أو أنه خارج الصفوف 9–11.'};
      const targetSeatId=movementSeatId(targetRow.uid,targetSlot);
      if(source.kind==='committee'&&String(source.uid)===String(target.uid)&&sourceSlot===targetSlot)
        return {ok:false,reason:'اختر مقعدًا آخر غير مقعد المصدر.'};
      displacedTeacher=targetRow[targetSlot]?.id?rosterTeacher(targetRow[targetSlot].id):null;
      if(targetRow[targetSlot]?.id&&!displacedTeacher)
        return {ok:false,reason:'شاغل المقعد الهدف غير موجود في دليل المعلمين؛ رُفضت الحركة حتى لا يُفقد تكليف غير معروف.'};
      if(displacedTeacher&&String(displacedTeacher.id)===String(sourceTeacher.id))
        return {ok:false,reason:'المعلم نفسه هو مصدر التكليف وشاغل المقعد الهدف؛ رُفضت الحركة لمنع إنشاء تكليف مزدوج أو حفظه مؤقتاً.'};
      if(targetRow[targetSlot]?.id&&!['SWAP','MOVE'].includes(operationType))
        return {ok:false,requiresChoice:true,reason:'المقعد الهدف مشغول؛ اختر تبديلًا أو نقلًا مع تحديد وجهة الشاغل.'};
      if(targetRow[targetSlot]?.id&&operationType==='MOVE'&&
         !['source-duty','temporary-hold'].includes(displacedDestination))
        return {ok:false,requiresChoice:true,reason:'حدد صراحةً هل يعود شاغل المقعد إلى مجموعة التكليف المصدر أم ينتقل إلى الحفظ المؤقت.'};
      if(operationType==='SWAP'&&source.kind==='committee')
        return {ok:false,reason:'تبديل لجنة بلجنة يتم من محرك SWAP الأصلي؛ اختر وجهة احتياط أو مراقبة دور لهذا النقل.'};
      targetRow[targetSlot]=null;targetRow[targetSlot+'Id']=null;
      const authorized=new Set([targetSeatId]);
      const ignored=new Set([String(targetRow.uid)]);
      const validation=withCrossDutyValidationState(rows,reserve,floor,labels,()=>{
        const sideDutyIssue=crossDutySideLedgerIssue(sourceTeacher,dateKey(targetRow.date),reserve,floor);
        if(sideDutyIssue)return {issue:sideDutyIssue};
        const issue=strictMovementEligibility(sourceTeacher,targetRow,rows,ignored,targetSlot,authorized);
        if(issue&&!issue.startsWith('استثناء إداري:'))return {issue};
        if(displacedTeacher&&operationType==='MOVE'){
          const displacedIssue=crossDutyTeacherIssue(displacedTeacher,dateKey(targetRow.date),rows,reserve,floor);
          if(displacedIssue)return {issue:'لا يمكن إزاحة شاغل المقعد إلى الحفظ المؤقت: '+displacedIssue};
        }
        return {issue:issue||''};
      });
      if(validation.issue&&!validation.issue.startsWith('استثناء إداري:'))return {ok:false,reason:validation.issue};
      const sourceIssue=validation.issue||'';
      seatIssue=sourceIssue;
      targetRow[targetSlot]=clonePerson(sourceTeacher);
      targetRow[targetSlot+'Id']=String(sourceTeacher.id);
      markNationalityException(targetRow);
      markAdminManualDutyOverride(targetRow,sourceTeacher.id,sourceIssue);
      if(displacedTeacher&&operationType==='SWAP'){
        if(source.kind==='reserve'){
          const reserveTarget={kind:'reserve',date:sourceDutyDate,periodId:sourceDutyPeriod};
          const groupIssue=validateCrossDutyGroup(reserveTarget,displacedTeacher,reserve,floor);
          if(groupIssue)return {ok:false,reason:groupIssue};
          const issue=withCrossDutyValidationState(rows,reserve,floor,labels,()=>
            crossDutyTeacherIssue(displacedTeacher,sourceDutyDate,rows,reserve,floor));
          if(issue)return {ok:false,reason:'لا يمكن إسناد شاغل المقعد إلى مجموعة الاحتياط المصدر: '+issue};
          reserve.push(createCrossDutyRecord(reserveTarget,displacedTeacher));
        }else{
          const issue=withCrossDutyValidationState(rows,reserve,floor,labels,()=>
            crossDutyTeacherIssue(displacedTeacher,sourceDutyDate,rows,reserve,floor));
          if(issue)return {ok:false,reason:'لا يمكن إسناد شاغل المقعد إلى مجموعة مراقبي الدور المصدر: '+issue};
          const floorTarget={kind:'floor',date:sourceDutyDate,periodId:sourceDutyPeriod,subjectKey:sourceDutySubject};
          const groupIssue=validateCrossDutyGroup(floorTarget,displacedTeacher,floor,reserve);
          if(groupIssue)return {ok:false,reason:groupIssue};
          floor.push(createCrossDutyRecord(floorTarget,displacedTeacher));
        }
      }
      if(displacedTeacher&&operationType==='MOVE'){
        if(!displacedTeacher.id)return {ok:false,reason:'تعذر التحقق من شاغل المقعد المزاح.'};
        if(displacedDestination==='source-duty'){
          if(source.kind==='reserve'){
            const reserveTarget={kind:'reserve',date:sourceDutyDate,periodId:sourceDutyPeriod};
            const groupIssue=validateCrossDutyGroup(reserveTarget,displacedTeacher,reserve,floor);
            if(groupIssue)return {ok:false,reason:groupIssue};
            const issue=crossDutyTeacherIssue(displacedTeacher,sourceDutyDate,rows,reserve,floor);
            if(issue)return {ok:false,reason:'لا يمكن إعادة شاغل المقعد إلى مجموعة الاحتياط المصدر: '+issue};
            reserve.push(createCrossDutyRecord(reserveTarget,displacedTeacher));
          }else if(source.kind==='floor'){
            const floorTarget={kind:'floor',date:sourceDutyDate,periodId:sourceDutyPeriod,subjectKey:sourceDutySubject};
            const groupIssue=validateCrossDutyGroup(floorTarget,displacedTeacher,floor,reserve);
            if(groupIssue)return {ok:false,reason:groupIssue};
            const issue=crossDutyTeacherIssue(displacedTeacher,sourceDutyDate,rows,reserve,floor);
            if(issue)return {ok:false,reason:'لا يمكن إعادة شاغل المقعد إلى مجموعة مراقبي الدور المصدر: '+issue};
            floor.push(createCrossDutyRecord(floorTarget,displacedTeacher));
          }else return {ok:false,reason:'لا توجد مجموعة مصدر مستقلة لإعادة شاغل المقعد إليها.'};
        }
      }
    }else if(target.kind==='reserve'||target.kind==='floor'){
      const groupIssue=validateCrossDutyGroup(target,sourceTeacher,reserve,floor);
      if(groupIssue)return {ok:false,reason:groupIssue};
      const issue=withCrossDutyValidationState(rows,reserve,floor,labels,()=>
        crossDutyTeacherIssue(sourceTeacher,target.date,rows,reserve,floor,sourceRecordKey));
      if(issue)return {ok:false,reason:issue};
      if(target.kind==='reserve')reserve.push(createCrossDutyRecord(target,sourceTeacher));
      else{
        floor.push(createCrossDutyRecord(target,sourceTeacher));
        const context=window.ExamFloorMonitorManagerAPI?.getContext?.();
        const exam=(context?.exams||[]).find(item=>item.date===dateKey(target.date)&&
          String(item.periodId||'')===String(target.periodId)&&String(item.subjectKey||'')===String(target.subjectKey));
        const labelKey=dateKey(target.date)+'|'+String(target.periodId)+'|'+String(target.subjectKey);
        labels[labelKey]=String(labels[labelKey]||exam?.subject||target.subjectKey);
      }
    }else return {ok:false,reason:'نوع وجهة التكليف غير مدعوم.'};

    const affectedIds=[sourceTeacher.id,displacedTeacher?.id].filter(Boolean).map(String);
    const affectedRows=new Set([
      ...(sourceRow?[String(sourceRow.uid)]:[]),
      ...(targetRow?[String(targetRow.uid)]:[])
    ]);
    if(!refreshManualSameDayOverrides(rows,affectedIds,false,affectedRows))
      return {ok:false,reason:'تتطلب الحركة تغيير علامة تعارض في صف لجنة خارج نطاق المقاعد المصرح بها؛ رُفضت العملية.'};
    for(const row of rows){
      if(row.inv1?.id&&row.inv2?.id&&String(row.inv1.id)===String(row.inv2.id))
        return {ok:false,reason:'لا يجوز إسناد المعلم نفسه إلى مقعدي اللجنة.'};
    }
    const ledgerDeltas=[
      ...crossDutyRecordDeltas('reserve',state.reserveTeacherAssignments||[],reserve),
      ...crossDutyRecordDeltas('floor',state.floorMonitorAssignments||[],floor)
    ];
    const labelDeltas=crossDutyLabelDeltas(state.floorMonitorSubjectLabels||{},labels);
    const seatChange=source.kind==='committee'
      ?{uid:String(sourceRow.uid),slot:sourceSlot,beforeTeacherId:String(source.teacherId),afterTeacherId:''}
      :target.kind==='committee'
        ?{uid:String(targetRow.uid),slot:targetSlot,beforeTeacherId:String(displacedTeacher?.id||''),afterTeacherId:String(sourceTeacher.id)}
        :null;
    const operationId='cross-duty-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);
    const audit='نقل نوع تكليف '+String(source.kind)+' → '+String(target.kind)+' ('+operationId+')؛ '+
      teacherName(sourceTeacher)+' من '+(source.kind==='committee'?movementSeatLabel(sourceRow,sourceSlot):
        source.kind==='reserve'?'الاحتياط '+sourceDutyDate+' · '+sourceDutyPeriod:
        'مراقبة الدور '+sourceDutyDate+' · '+sourceDutyPeriod+' · '+sourceDutySubject)+
      ' إلى '+(target.kind==='committee'?movementSeatLabel(targetRow,targetSlot):
        target.kind==='reserve'?'الاحتياط '+dateKey(target.date)+' · '+target.periodId:
        'مراقبة الدور '+dateKey(target.date)+' · '+target.periodId+' · '+target.subjectKey)+
      (displacedTeacher?'؛ الشاغل السابق '+teacherName(displacedTeacher)+' '+
        (operationType==='SWAP'||displacedDestination==='source-duty'?'أُعيد إلى مجموعة المصدر.':'نُقل إلى الحفظ المؤقت باختيار صريح.'):'')+
      '؛ سُجلت الحركة ذرياً في مسودة التعديل.';
    return {
      ok:true,revision,operationId,operationType:operationType||'TRANSFER',
      source:{...source},target:{...target},rows,reserve,floor,labels,
      sourceTeacherId:String(sourceTeacher.id),displacedTeacherId:String(displacedTeacher?.id||''),
      heldTeacherIds:displacedTeacher&&operationType==='MOVE'&&displacedDestination==='temporary-hold'
        ?[String(displacedTeacher.id)]:[],
      ledgerDeltas,labelDeltas,seatChange,seatIssue,audit
    };
  }
  function crossDutyRotationTaskKey(item) {
    if(item?.kind==='committee')return 'committee|'+String(item.uid||'')+'|'+String(item.slot||'');
    return String(item?.kind||'')+'|'+String(item?.key||'');
  }
  function crossDutyRotationTaskLabel(item,row) {
    if(item.kind==='committee')return movementSeatLabel(row||rowsCache.find(value=>String(value.uid)===String(item.uid)),item.slot);
    if(item.kind==='reserve')return 'الاحتياط · '+dateKey(item.date)+' · الفترة '+String(item.periodId||'');
    return 'مراقبة الدور · '+dateKey(item.date)+' · '+String(item.subjectKey||'')+' · الفترة '+String(item.periodId||'');
  }
  function toggleCrossDutyRotationTask(item) {
    if(!crossDutyRotationMode||currentMode()!=='edit'||!item)return false;
    const key=crossDutyRotationTaskKey(item);
    const existing=crossDutyRotationSources.findIndex(value=>crossDutyRotationTaskKey(value)===key);
    if(existing>=0)crossDutyRotationSources.splice(existing,1);
    else crossDutyRotationSources.push(JSON.parse(JSON.stringify(item)));
    selected=null;selectedDutySource=null;render();
    notify('المهام المحددة للتدوير المختلط: '+crossDutyRotationSources.length+'. اختر ثلاث مهام أو أكثر من أنواع مختلفة.','info');
    return true;
  }
  function buildCrossDutyRotationPlan(descriptors,direction) {
    if(currentMode()!=='edit'||examCloudAccess?.canManage!==true||
       examCloudAccess?.isGeneralAdmin!==true||EXAM_COMMITTEES_VIEWER_MODE===true)
      return {ok:false,reason:'التدوير المختلط متاح لمدير النظام العام داخل تعديل التوزيع فقط.'};
    const revision=movementRevision();
    if(revision===null||examCloudConflict===true)return {ok:false,reason:'تعذر التحقق من إصدار المسودة السحابي.'};
    const selectedItems=Array.isArray(descriptors)?descriptors:[];
    if(selectedItems.length<3||!['forward','reverse'].includes(direction))
      return {ok:false,reason:'حدد ثلاث مهام على الأقل واتجاه تدوير صالحاً.'};
    const taskKeys=selectedItems.map(crossDutyRotationTaskKey);
    if(new Set(taskKeys).size!==taskKeys.length)
      return {ok:false,reason:'لا يمكن اختيار المهمة نفسها أكثر من مرة في دورة واحدة.'};
    if(new Set(selectedItems.map(item=>String(item.kind||''))).size<2)
      return {ok:false,reason:'التدوير المختلط يتطلب نوعين مختلفين على الأقل من المهام؛ استخدم تدوير مقاعد اللجان للجان فقط.'};

    const rows=cloneRows(rowsCache);
    const reserve=JSON.parse(JSON.stringify(state.reserveTeacherAssignments||[]));
    const floor=JSON.parse(JSON.stringify(state.floorMonitorAssignments||[]));
    const labels=JSON.parse(JSON.stringify(state.floorMonitorSubjectLabels||{}));
    const tasks=[];
    const teacherIds=new Set();
    for(const descriptor of selectedItems){
      let teacher=null,row=null,slot='',record=null;
      if(descriptor.kind==='committee'){
        slot=String(descriptor.slot||'');
        row=rows.find(item=>String(item.uid)===String(descriptor.uid));
        if(!row||!['inv1','inv2'].includes(slot)||!row[slot]?.id||
           String(row[slot].id)!==String(descriptor.teacherId||''))
          return {ok:false,reason:'تغير شاغل أحد مقاعد اللجان المختارة؛ حدّث المصفوفة وأعد التحديد.'};
        if(paid(row)||!['grade9','grade10','grade11'].includes(stageKey(row))||
           slot==='inv2'&&requiredSeats(row)!==2)
          return {ok:false,reason:'التدوير المختلط لا يشمل المقاعد المدفوعة للصف 12 أو المقاعد غير المطلوبة.'};
        teacher=rosterTeacher(descriptor.teacherId);
      }else if(descriptor.kind==='reserve'){
        record=reserve.find(item=>crossDutyRecordKey('reserve',item)===String(descriptor.key||''));
        if(!record||record.manualOnly===true||String(record.teacherId||'')!==String(descriptor.teacherId||''))
          return {ok:false,reason:'أحد سجلات الاحتياط المختارة غير مرتبط بمعلم في الدليل أو تغير بعد التحديد.'};
        teacher=rosterTeacher(record.teacherId);
      }else if(descriptor.kind==='floor'){
        record=floor.find(item=>crossDutyRecordKey('floor',item)===String(descriptor.key||''));
        if(!record||record.manualOnly===true||String(record.teacherId||'')!==String(descriptor.teacherId||''))
          return {ok:false,reason:'أحد سجلات مراقبة الدور المختارة غير مرتبط بمعلم في الدليل أو تغير بعد التحديد.'};
        teacher=rosterTeacher(record.teacherId);
      }else return {ok:false,reason:'نوع إحدى المهام المختارة غير مدعوم في التدوير المختلط.'};
      if(!teacher?.id)return {ok:false,reason:'أحد المعلمين المختارين لم يعد موجوداً في دليل المدرسة.'};
      const id=String(teacher.id);
      if(teacherIds.has(id))return {ok:false,reason:'لا يجوز اختيار المعلم نفسه في أكثر من مهمة ضمن دورة واحدة.'};
      teacherIds.add(id);
      const normalized={...descriptor,teacherId:id,key:crossDutyRotationTaskKey(descriptor),
        recordKey:String(descriptor.key||''),teacher:clonePerson(teacher),rowUid:row?String(row.uid):''};
      if(row){normalized.date=dateKey(row.date);normalized.slot=slot;normalized.rowUid=String(row.uid);}
      else{
        normalized.date=dateKey(record.date);
        normalized.periodId=String(record.periodId||'');
        if(descriptor.kind==='floor')normalized.subjectKey=String(record.subjectKey||'');
      }
      tasks.push(normalized);
    }

    // Remove all selected duties from the working copies before validating any destination.
    // This makes the cycle one unit: a participant is not blocked by another selected task.
    const selectedSeatIds=[],selectedRowUids=new Set();
    for(const task of tasks){
      if(task.kind==='committee'){
        const row=rows.find(item=>String(item.uid)===task.rowUid);
        row[task.slot]=null;row[task.slot+'Id']=null;
        selectedSeatIds.push(movementSeatId(row.uid,task.slot));
        selectedRowUids.add(String(row.uid));
      }else if(task.kind==='reserve'){
        const index=reserve.findIndex(item=>crossDutyRecordKey('reserve',item)===task.recordKey);
        if(index<0)return {ok:false,reason:'تغير سجل الاحتياط قبل إنشاء دورة التدوير.'};
        reserve.splice(index,1);
      }else{
        const index=floor.findIndex(item=>crossDutyRecordKey('floor',item)===task.recordKey);
        if(index<0)return {ok:false,reason:'تغير سجل مراقبة الدور قبل إنشاء دورة التدوير.'};
        floor.splice(index,1);
      }
    }

    const placements=tasks.map((target,index)=>{
      const sourceIndex=direction==='reverse'
        ?(index+1)%tasks.length
        :(index-1+tasks.length)%tasks.length;
      const source=tasks[sourceIndex];
      return {target,source,teacherId:String(source.teacher.id)};
    });
    const authorizedSeats=new Set(selectedSeatIds);
    const seatIssueByTaskKey=new Map();
    const validation=withCrossDutyValidationState(rows,reserve,floor,labels,()=>{
      for(const placement of placements){
        const target=placement.target,teacher=placement.source.teacher;
        if(target.kind==='committee'){
          const row=rows.find(item=>String(item.uid)===target.rowUid);
          const sideDutyIssue=crossDutySideLedgerIssue(teacher,dateKey(row?.date),reserve,floor);
          if(sideDutyIssue)return 'لا يمكن إسناد '+teacherName(teacher)+' إلى '+crossDutyRotationTaskLabel(target,row)+': '+sideDutyIssue;
          const issue=strictMovementEligibility(teacher,row,rows,new Set(),target.slot,authorizedSeats);
          seatIssueByTaskKey.set(target.key,issue||'');
          if(issue&&!issue.startsWith('استثناء إداري:'))
            return 'لا يمكن إسناد '+teacherName(teacher)+' إلى '+crossDutyRotationTaskLabel(target,row)+': '+issue;
        }else{
          const issue=crossDutyTeacherIssue(teacher,target.date,rows,reserve,floor);
          if(issue)return 'لا يمكن نقل '+teacherName(teacher)+' إلى '+crossDutyRotationTaskLabel(target)+': '+issue;
          const groupIssue=validateCrossDutyGroup(target,teacher,reserve,floor);
          if(groupIssue)return 'وجهة '+crossDutyRotationTaskLabel(target)+' غير صالحة: '+groupIssue;
        }
      }
      return '';
    });
    if(validation)return {ok:false,reason:validation};

    const seatChanges=[],seatIssues=[];
    for(const placement of placements){
      const target=placement.target,teacher=placement.source.teacher;
      if(target.kind==='committee'){
        const row=rows.find(item=>String(item.uid)===target.rowUid);
        row[target.slot]=clonePerson(teacher);
        row[target.slot+'Id']=String(teacher.id);
        const issue=seatIssueByTaskKey.get(target.key)||'';
        seatChanges.push({
          uid:String(row.uid),slot:target.slot,
          beforeTeacherId:String(tasks.find(item=>item.key===target.key).teacherId),
          afterTeacherId:String(teacher.id)
        });
        seatIssues.push({uid:String(row.uid),slot:target.slot,issue});
      }else if(target.kind==='reserve'){
        reserve.push(createCrossDutyRecord(target,teacher));
      }else{
        floor.push(createCrossDutyRecord(target,teacher));
        const key=target.date+'|'+target.periodId+'|'+target.subjectKey;
        const context=window.ExamFloorMonitorManagerAPI?.getContext?.();
        const exam=(context?.exams||[]).find(item=>item.date===target.date&&
          String(item.periodId||'')===target.periodId&&String(item.subjectKey||'')===target.subjectKey);
        labels[key]=String(labels[key]||exam?.subject||target.subjectKey);
      }
    }
    const affectedIds=[...teacherIds];
    if(!refreshManualSameDayOverrides(rows,affectedIds,false,selectedRowUids))
      return {ok:false,reason:'تتطلب دورة التدوير تعديل علامة في صف لجنة خارج المقاعد المختارة؛ أُلغيت الدورة كاملة.'};
    for(const row of rows){
      if(row.inv1?.id&&row.inv2?.id&&String(row.inv1.id)===String(row.inv2.id))
        return {ok:false,reason:'ستؤدي الدورة إلى إسناد المعلم نفسه إلى مقعدي اللجنة.'};
    }
    const ledgerDeltas=[
      ...crossDutyRecordDeltas('reserve',state.reserveTeacherAssignments||[],reserve),
      ...crossDutyRecordDeltas('floor',state.floorMonitorAssignments||[],floor)
    ];
    const labelDeltas=crossDutyLabelDeltas(state.floorMonitorSubjectLabels||{},labels);
    const operationId='cross-duty-rotation-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);
    const mapping=placements.map(placement=>({
      targetKey:placement.target.key,
      targetKind:placement.target.kind,
      targetLabel:crossDutyRotationTaskLabel(placement.target,
        placement.target.kind==='committee'?rows.find(item=>String(item.uid)===placement.target.rowUid):null),
      targetTeacherId:placement.target.teacherId,
      sourceTeacherId:placement.teacherId,
      sourceTeacherName:teacherName(placement.source.teacher)
    }));
    const audit='تدوير مختلط للمهام ('+operationId+')؛ '+mapping.map(item=>
      item.targetLabel+' ← '+item.sourceTeacherName
    ).join('؛ ')+'؛ عدد المهام '+tasks.length+'؛ الاتجاه '+(direction==='reverse'?'عكسي':'أمامي')+
      '؛ تم حفظ المقاعد وسجلي الاحتياط ومراقبي الدور معاً في المسودة الذرية.';
    return {
      ok:true,revision,operationId,direction,
      tasks:selectedItems.map(item=>JSON.parse(JSON.stringify(item))),
      placements:mapping,seatChanges,seatIssues,
      rows,reserve,floor,labels,ledgerDeltas,labelDeltas,
      heldTeacherIds:[],affectedTeacherIds:affectedIds,
      affectedRowUids:[...selectedRowUids],audit
    };
  }
  function closeCrossDutyRotationDialog() {
    pendingCrossDutyRotation=null;
    root?.querySelector('#edm-ie-cross-duty-rotation-dialog')?.remove();
  }
  function compileCrossDutyRotation(direction) {
    if(!pendingCrossDutyRotation)return false;
    const plan=buildCrossDutyRotationPlan(pendingCrossDutyRotation.sources,direction||pendingCrossDutyRotation.direction);
    if(!plan.ok){
      pendingCrossDutyRotation.plan=null;
      const summary=root?.querySelector('#edm-ie-cross-duty-rotation-summary');
      if(summary)summary.innerHTML='<p style="margin:10px 0;padding:10px;border:1px solid #fecaca;background:#fef2f2;border-radius:9px;color:#991b1b;font-weight:900">'+esc(plan.reason)+'</p>';
      const confirm=root?.querySelector('[data-cross-duty-rotation-confirm]');if(confirm)confirm.disabled=true;
      return false;
    }
    pendingCrossDutyRotation.direction=direction||pendingCrossDutyRotation.direction;
    pendingCrossDutyRotation.plan=plan;
    const rows=plan.placements.map(item=>'<li><strong>'+esc(item.targetLabel)+'</strong> ← '+esc(item.sourceTeacherName)+'</li>').join('');
    const summary=root?.querySelector('#edm-ie-cross-duty-rotation-summary');
    if(summary)summary.innerHTML=
      '<div style="margin-top:10px;padding:10px;border:1px solid #86efac;background:#f0fdf4;border-radius:10px;color:#14532d">'+
      '<strong>معاينة دورة '+(plan.direction==='reverse'?'عكسية':'أمامية')+' · '+plan.tasks.length+' مهام · إصدار '+plan.revision+'</strong>'+
      '<ol style="margin:7px 0 0;padding-right:20px;line-height:1.9">'+rows+'</ol>'+
      '<p style="margin:7px 0 0;font-size:11px">ستُنقل جميع المهام المختارة كوحدة واحدة؛ لن تتغير أي مهمة خارج الدورة.</p></div>';
    const confirm=root?.querySelector('[data-cross-duty-rotation-confirm]');if(confirm)confirm.disabled=false;
    return true;
  }
  function previewCrossDutyRotation() {
    if(!crossDutyRotationMode||currentMode()!=='edit'||crossDutyRotationSources.length<3){
      notify('فعّل تحديد التدوير المختلط واختر ثلاث مهام على الأقل.','warning');return false;
    }
    pendingCrossDutyRotation={sources:JSON.parse(JSON.stringify(crossDutyRotationSources)),direction:'forward',plan:null};
    const markup='<div id="edm-ie-cross-duty-rotation-dialog" style="position:fixed;inset:0;z-index:100002;background:rgba(15,23,42,.58);display:flex;align-items:center;justify-content:center;padding:16px">'+
      '<section role="dialog" aria-modal="true" aria-labelledby="edm-ie-cross-duty-rotation-title" style="width:min(680px,96vw);max-height:84vh;overflow:auto;background:#fff;border-radius:16px;padding:18px;direction:rtl;box-shadow:0 22px 70px rgba(0,0,0,.28)">'+
      '<h3 id="edm-ie-cross-duty-rotation-title" style="margin:0 0 8px;font-size:18px;font-weight:900">تدوير مختلط للمهام</h3>'+
      '<p style="margin:0;color:#475569;font-size:12px;line-height:1.8">تدور أسماء المعلمين بين مواقع المهام المختارة، مع بقاء تاريخ وفترة ومادة ومقعد كل مهمة كما هي. لا يمكن إدخال مهمة الصف 12 أو مجموعة تصحيح أو تكليف يدوي خارجي.</p>'+
      '<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">'+
      '<button type="button" class="btn primary" data-cross-duty-rotation-direction="forward">تدوير أمامي</button>'+
      '<button type="button" class="btn" data-cross-duty-rotation-direction="reverse">تدوير عكسي</button></div>'+
      '<div id="edm-ie-cross-duty-rotation-summary"></div>'+
      '<div style="display:flex;gap:8px;justify-content:flex-start;margin-top:14px">'+
      '<button type="button" data-cross-duty-rotation-confirm disabled class="btn primary">تأكيد وحفظ ذري للمسودة والسجلات</button>'+
      '<button type="button" data-cross-duty-rotation-cancel class="btn">إلغاء</button></div>'+
      '</section></div>';
    root?.insertAdjacentHTML('beforeend',markup);
    compileCrossDutyRotation('forward');
    return true;
  }
  async function confirmCrossDutyRotation() {
    const pending=pendingCrossDutyRotation,plan=pending?.plan;
    if(!pending||!plan||crossDutyMovementBusy)return false;
    crossDutyMovementBusy=true;syncUndoButtonAvailability();
    try{
      if(movementRevision()!==plan.revision||examCloudConflict===true){
        closeCrossDutyRotationDialog();notify('تغير إصدار الكنترول منذ معاينة الدورة؛ أُلغيت العملية. حدّث البيانات وأعد المحاولة.','warning');render();return false;
      }
      const rebuilt=buildCrossDutyRotationPlan(pending.sources,pending.direction);
      if(!rebuilt.ok||crossDutyStableJson(rebuilt.placements)!==crossDutyStableJson(plan.placements)||
         crossDutyStableJson(rebuilt.seatChanges)!==crossDutyStableJson(plan.seatChanges)||
         crossDutyStableJson(rebuilt.ledgerDeltas)!==crossDutyStableJson(plan.ledgerDeltas)||
         crossDutyStableJson(rebuilt.labelDeltas)!==crossDutyStableJson(plan.labelDeltas)){
        closeCrossDutyRotationDialog();notify(rebuilt.reason||'تغير أحد المقاعد أو سجلات التكليف بعد المعاينة؛ أُلغيت الدورة كاملة.','warning');render();return false;
      }
      const before=makeSnapshot(rowsCache);
      const beforeReserve=JSON.parse(JSON.stringify(state.reserveTeacherAssignments||[]));
      const beforeFloor=JSON.parse(JSON.stringify(state.floorMonitorAssignments||[]));
      const beforeLabels=JSON.parse(JSON.stringify(state.floorMonitorSubjectLabels||{}));
      for(const change of rebuilt.seatChanges){
        const row=rebuilt.rows.find(item=>String(item.uid)===String(change.uid));
        if(!row){notify('اختفى مقعد من نطاق الدورة؛ أُلغيت العملية.','warning');return false;}
        const teacherId=String(change.afterTeacherId||''),teacher=rosterTeacher(teacherId);
        if(!teacher){notify('أحد المعلمين لم يعد موجوداً في الدليل؛ أُلغيت الدورة.','warning');return false;}
        if(change.beforeTeacherId&&Array.isArray(row.adminManualDutyOverrideTeacherIds))
          row.adminManualDutyOverrideTeacherIds=row.adminManualDutyOverrideTeacherIds.map(String)
            .filter(id=>id!==String(change.beforeTeacherId));
        markNationalityException(row);
        const issue=rebuilt.seatIssues.find(item=>item.uid===change.uid&&item.slot===change.slot)?.issue||'';
        markAdminManualDutyOverride(row,teacherId,issue);
        setLock(row.uid,change.slot,teacher,'edit');
      }
      const undoEntry=captureCrossDutyUndoEntry(rebuilt,before);
      state.reserveTeacherAssignments=rebuilt.reserve;
      state.floorMonitorAssignments=rebuilt.floor;
      state.floorMonitorSubjectLabels=rebuilt.labels;
      history.push(undoEntry);if(history.length>40)history.shift();
      for(const id of rebuilt.heldTeacherIds||[])temporaryHoldIds.add(String(id));
      closeCrossDutyRotationDialog();
      crossDutyRotationSources=[];crossDutyRotationMode=false;
      selected=null;selectedDutySource=null;
      const saved=saveRows(rebuilt.rows,'edit',before,rebuilt.audit);
      if(!saved){
        state.assignments=cloneRows(before.rows);history.pop();restoreMutationState(before);
        state.reserveTeacherAssignments=JSON.parse(JSON.stringify(beforeReserve));
        state.floorMonitorAssignments=JSON.parse(JSON.stringify(beforeFloor));
        state.floorMonitorSubjectLabels=JSON.parse(JSON.stringify(beforeLabels));
        notify('تعذر تطبيق دورة التدوير؛ أُعيدت الحالة السابقة.','error');return false;
      }
      const persisted=await saveDraft({atomicAssignmentMovement:true});
      if(!persisted){
        if(examCloudConflict===true){
          state.assignments=cloneRows(before.rows);restoreMutationState(before);history.pop();
          state.reserveTeacherAssignments=JSON.parse(JSON.stringify(beforeReserve));
          state.floorMonitorAssignments=JSON.parse(JSON.stringify(beforeFloor));
          state.floorMonitorSubjectLabels=JSON.parse(JSON.stringify(beforeLabels));
          hasUnsavedChanges=false;derivedStateDirty=false;render();
          notify('رفض الخادم دورة التدوير لتعارض إصدار؛ أُلغيت كل التغييرات محلياً.','warning');return false;
        }
        notify('بقيت دورة التدوير محلياً في المسودة؛ لم تتغير النسخة الرسمية. أعد حفظ المسودة لإتمام الحفظ الذري.','warning');
        return false;
      }
      notify('تم تدوير '+rebuilt.tasks.length+' مهام مختلطة وحُفظت المسودة والسجلات في معاملة واحدة. الاعتماد الرسمي منفصل.','success');
      render();return true;
    }finally{
      crossDutyMovementBusy=false;syncUndoButtonAvailability();
    }
  }
  function closeCrossDutyDialog() {
    pendingCrossDutyMovement=null;
    root?.querySelector('#edm-ie-cross-duty-dialog')?.remove();
  }
  function compileCrossDutyMovement() {
    const pending=pendingCrossDutyMovement;
    if(!pending)return false;
    const planned=buildCrossDutyMovementPlan(pending.source,pending.target,pending.operationType,pending.displacedDestination);
    const summary=root?.querySelector('#edm-ie-cross-duty-summary');
    if(!planned.ok){
      pending.plan=null;
      if(summary){
        const paragraph=summary.ownerDocument.createElement('p');
        paragraph.style.cssText='margin:8px 0;padding:9px;border-radius:9px;background:#fff1f2;color:#9f1239';
        paragraph.textContent=String(planned.reason||'تعذر إعداد الحركة.');
        summary.replaceChildren(paragraph);
      }
      const confirm=root?.querySelector('[data-cross-duty-confirm]');
      if(confirm)confirm.disabled=true;
      if(planned.requiresChoice&&pending.target.kind==='committee'){
        const choices=root?.querySelector('#edm-ie-cross-duty-choices');
        if(choices)choices.style.display='grid';
      }else if(planned.reason)notify(planned.reason,'warning');
      return false;
    }
    pending.plan=planned;
    if(summary){
      const doc=summary.ownerDocument;
      const card=doc.createElement('div');
      card.style.cssText='margin-top:10px;padding:10px;border:1px solid #a7f3d0;background:#ecfdf5;border-radius:10px;color:#064e3b';

      const title=doc.createElement('strong');
      title.textContent='معاينة نقل التكليف';
      card.appendChild(title);

      const seat=planned.seatChange;
      const seatSummary=doc.createElement('p');
      seatSummary.textContent=seat
        ? 'مقعد اللجنة '+String(seat.uid)+' ('+String(seat.slot)+') ← '+String(planned.afterTeacherName||planned.sourceTeacherId)
        : 'لا يوجد مقعد لجنة ضمن العملية';
      card.appendChild(seatSummary);

      for(const delta of (Array.isArray(planned.ledgerDeltas)?planned.ledgerDeltas:[])){
        const line=doc.createElement('p');
        line.textContent=
          (delta.kind==='reserve'?'الاحتياط':'مراقبة الدور')+' · '+String(delta.key||'')+
          ' · '+(delta.before?'إزالة':'إضافة')+(delta.after?' ثم تحديث':'');
        card.appendChild(line);
      }

      const revision=doc.createElement('p');
      revision.textContent='مصدر الحفظ الذري: المسودة + الاحتياط + مراقبو الدور · إصدار '+String(planned.revision);
      card.appendChild(revision);
      summary.replaceChildren(card);
    }
    const confirm=root?.querySelector('[data-cross-duty-confirm]');
    if(confirm){confirm.disabled=false;confirm.style.opacity='1';}
    return true;
  }
  function selectCrossDutyMode(mode) {
    if(!pendingCrossDutyMovement)return false;
    if(mode==='SWAP'){
      pendingCrossDutyMovement.operationType='SWAP';
      pendingCrossDutyMovement.displacedDestination='';
      const choices=root?.querySelector('#edm-ie-cross-duty-choices');
      if(choices)choices.style.display='none';
      return compileCrossDutyMovement();
    }
    if(mode==='MOVE'){
      pendingCrossDutyMovement.operationType='MOVE';
      pendingCrossDutyMovement.displacedDestination='';
      pendingCrossDutyMovement.plan=null;
      const destination=root?.querySelector('#edm-ie-cross-duty-displaced');
      if(destination)destination.style.display='block';
      const confirm=root?.querySelector('[data-cross-duty-confirm]');
      if(confirm)confirm.disabled=true;
      const summary=root?.querySelector('#edm-ie-cross-duty-summary');
      if(summary)summary.replaceChildren();
      return true;
    }
    return false;
  }
  function selectCrossDutyDisplaced(destination) {
    if(!pendingCrossDutyMovement||pendingCrossDutyMovement.operationType!=='MOVE'||
       !['source-duty','temporary-hold'].includes(destination))return false;
    pendingCrossDutyMovement.displacedDestination=destination;
    return compileCrossDutyMovement();
  }
  function previewCrossDutyMovement(source,target) {
    if(currentMode()!=='edit'||examCloudAccess?.canManage!==true||
       examCloudAccess?.isGeneralAdmin!==true||EXAM_COMMITTEES_VIEWER_MODE===true)return false;
    if(!source||!target||source.kind===target.kind&&source.kind==='committee')return false;
    if(!root||!root.ownerDocument)return false;

    root.querySelector('#edm-ie-cross-duty-dialog')?.remove();
    const doc=root.ownerDocument;
    const sourceName=teacherName(rosterTeacher(source.teacherId));
    const dutyKindLabel=kind=>kind==='committee'?'اللجنة':kind==='reserve'?'الاحتياط':
      kind==='floor'?'مراقبة الدور':'تكليف';
    let displaced='';
    let hasDisplacedChoice=false;
    if(target.kind==='committee'){
      const seat=movementSeat(target.uid,target.slot);
      if(!seat)return false;
      displaced=seat.row[seat.slot]?.id?teacherName(seat.row[seat.slot]):'';
      hasDisplacedChoice=!!displaced;
    }

    const targetLabel=target.kind==='committee'
      ? 'لجنة رقم '+String(movementSeat(target.uid,target.slot)?.row?.committeeNum||target.uid)
      : target.kind==='reserve'
        ? 'الاحتياط '+String(target.date||'')+' · '+String(target.periodId||'')
        : 'مراقبة الدور '+String(target.date||'')+' · '+String(target.periodId||'')+' · '+String(target.subjectKey||'');

    pendingCrossDutyMovement={source:{...source},target:{...target},
      operationType:target.kind==='committee'&&displaced?'':'TRANSFER',
      displacedDestination:'',plan:null};

    const overlay=doc.createElement('div');
    overlay.id='edm-ie-cross-duty-dialog';
    overlay.setAttribute('role','presentation');
    overlay.style.cssText='position:fixed;inset:0;z-index:100001;background:rgba(15,23,42,.58);display:flex;align-items:center;justify-content:center;padding:16px';

    const section=doc.createElement('section');
    section.setAttribute('role','dialog');
    section.setAttribute('aria-modal','true');
    section.setAttribute('aria-labelledby','edm-ie-cross-duty-title');
    section.style.cssText='width:min(620px,96vw);max-height:82vh;overflow:auto;background:#fff;border-radius:16px;padding:18px;box-shadow:0 22px 70px rgba(0,0,0,.28);direction:rtl';

    const heading=doc.createElement('h3');
    heading.id='edm-ie-cross-duty-title';
    heading.style.cssText='font-size:18px;font-weight:900;margin:0 0 8px';
    heading.textContent='نقل بين أنواع التكليف';
    section.appendChild(heading);

    const details=doc.createElement('p');
    details.style.cssText='font-size:13px;line-height:1.8;color:#334155';
    const sourceStrong=doc.createElement('strong');
    sourceStrong.textContent=String(sourceName||source.teacherId||'');
    const targetStrong=doc.createElement('strong');
    targetStrong.textContent=targetLabel;
    details.append('المصدر: ',sourceStrong,' · ',dutyKindLabel(source.kind),doc.createElement('br'),
      'الوجهة: ',targetStrong);
    if(displaced){
      details.appendChild(doc.createElement('br'));
      details.append('شاغل المقعد الحالي: ');
      const displacedStrong=doc.createElement('strong');
      displacedStrong.textContent=String(displaced);
      details.appendChild(displacedStrong);
    }
    section.appendChild(details);

    if(hasDisplacedChoice){
      const choices=doc.createElement('div');
      choices.id='edm-ie-cross-duty-choices';
      choices.style.cssText='display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:12px 0';

      const swap=doc.createElement('button');
      swap.type='button';
      swap.setAttribute('data-cross-duty-mode','SWAP');
      swap.style.cssText='padding:10px;border:1px solid #0f766e;border-radius:9px;background:#ecfdf5;color:#065f46;font-weight:900';
      swap.textContent='SWAP — تبديل';

      const move=doc.createElement('button');
      move.type='button';
      move.setAttribute('data-cross-duty-mode','MOVE');
      move.style.cssText='padding:10px;border:1px solid #64748b;border-radius:9px;background:#f8fafc;color:#0f172a;font-weight:900';
      move.textContent='MOVE — نقل';
      choices.append(swap,move);
      section.appendChild(choices);

      const destination=doc.createElement('div');
      destination.id='edm-ie-cross-duty-displaced';
      destination.style.cssText='display:none;padding:10px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc';
      const destinationTitle=doc.createElement('strong');
      destinationTitle.textContent='حدد وجهة '+String(displaced)+' صراحةً:';
      destination.appendChild(destinationTitle);

      const returnToSource=doc.createElement('button');
      returnToSource.type='button';
      returnToSource.setAttribute('data-cross-duty-displaced','source-duty');
      returnToSource.style.cssText='display:block;margin-top:8px;padding:9px;border:1px solid #0f766e;border-radius:9px;background:#fff;color:#065f46;font-weight:900';
      returnToSource.textContent='إعادته إلى مجموعة المصدر';

      const temporaryHold=doc.createElement('button');
      temporaryHold.type='button';
      temporaryHold.setAttribute('data-cross-duty-displaced','temporary-hold');
      temporaryHold.style.cssText='display:block;margin-top:8px;padding:9px;border:1px solid #d97706;border-radius:9px;background:#fff;color:#92400e;font-weight:900';
      temporaryHold.textContent='الحفظ المؤقت';
      destination.append(returnToSource,temporaryHold);
      section.appendChild(destination);
    }

    const summary=doc.createElement('div');
    summary.id='edm-ie-cross-duty-summary';
    section.appendChild(summary);

    const actions=doc.createElement('div');
    actions.style.cssText='display:flex;gap:8px;justify-content:flex-start;margin-top:14px';

    const confirm=doc.createElement('button');
    confirm.type='button';
    confirm.setAttribute('data-cross-duty-confirm','');
    confirm.disabled=true;
    confirm.style.cssText='padding:10px 16px;border:0;border-radius:9px;background:#0f766e;color:#fff;font-weight:900;opacity:.55';
    confirm.textContent='تأكيد وحفظ ذري للمسودة والسجلات';

    const cancel=doc.createElement('button');
    cancel.type='button';
    cancel.setAttribute('data-cross-duty-cancel','');
    cancel.style.cssText='padding:10px 16px;border:1px solid #cbd5e1;border-radius:9px;background:#f8fafc;color:#334155;font-weight:800';
    cancel.textContent='إلغاء';
    actions.append(confirm,cancel);
    section.appendChild(actions);

    const note=doc.createElement('p');
    note.style.cssText='font-size:11px;color:#64748b;margin:10px 0 0';
    note.textContent='لن يتغير التوزيع الرسمي أو موعد الاختبار. تحفظ الحركة مع سجلي الاحتياط ومراقبي الدور في معاملة واحدة.';
    section.appendChild(note);

    overlay.appendChild(section);
    root.appendChild(overlay);
    if(!hasDisplacedChoice)compileCrossDutyMovement();
    return true;
  }
  function captureCrossDutyUndoEntry(plan,before) {
    const seatChanges=Array.isArray(plan.seatChanges)?plan.seatChanges:
      (plan.seatChange?[plan.seatChange]:[]);
    const seats=[];
    if(seatChanges.length){
      const seatIds=seatChanges.map(change=>movementSeatId(change.uid,change.slot));
      const pseudoCommand={
        operationId:plan.operationId,operationType:seatChanges.length>1?'ROTATE':'MOVE',
        authorizedSeatIds:seatIds,
        before:seatChanges.map(change=>({
          seatId:movementSeatId(change.uid,change.slot),
          assignedTeacherId:change.beforeTeacherId||null
        })),
        assignments:seatChanges.map(change=>({
          seatId:movementSeatId(change.uid,change.slot),
          assignedTeacherId:change.afterTeacherId||null
        })),
        heldTeacherIds:plan.heldTeacherIds||[]
      };
      seats.push(...captureMovementUndoEntry(pseudoCommand,before).seats);
    }
    return {
      kind:'cross-duty-delta',operationId:plan.operationId,
      source:plan.source?JSON.parse(JSON.stringify(plan.source)):null,
      target:plan.target?JSON.parse(JSON.stringify(plan.target)):null,
      seats,seatChanges:JSON.parse(JSON.stringify(seatChanges)),
      seatChange:plan.seatChange?JSON.parse(JSON.stringify(plan.seatChange)):null,
      ledgerDeltas:JSON.parse(JSON.stringify(plan.ledgerDeltas||[])),
      labelDeltas:JSON.parse(JSON.stringify(plan.labelDeltas||[])),
      newlyHeldTeacherIds:(plan.heldTeacherIds||[]).filter(id=>!(before.holds||[]).map(String).includes(String(id))).map(String)
    };
  }
  function applyCrossDutyLedgerUndo(entry,reserve,floor,labels) {
    for(const delta of entry.ledgerDeltas||[]){
      const list=delta.kind==='reserve'?reserve:floor;
      const keyFn=item=>crossDutyRecordKey(delta.kind,item);
      const currentIndex=list.findIndex(item=>keyFn(item)===delta.key);
      const current=currentIndex>=0?list[currentIndex]:null;
      if(crossDutyStableJson(current)!==crossDutyStableJson(delta.after||null))
        return 'تغير سجل '+(delta.kind==='reserve'?'الاحتياط':'مراقبي الدور')+' بعد الحركة؛ رُفض التراجع حتى لا يمحو تعديلاً أحدث.';
      if(currentIndex>=0)list.splice(currentIndex,1);
      if(delta.before)list.push(JSON.parse(JSON.stringify(delta.before)));
    }
    for(const delta of entry.labelDeltas||[]){
      const current=Object.prototype.hasOwnProperty.call(labels,delta.key)?labels[delta.key]:null;
      if(current!==delta.after)
        return 'تغير اسم مادة مراقبة الدور بعد الحركة؛ رُفض التراجع المحدد.';
      if(delta.before===null||delta.before===undefined)delete labels[delta.key];
      else labels[delta.key]=delta.before;
    }
    return '';
  }
  async function undoCrossDutyMovement(entry) {
    if(currentMode()!=='edit'||!entry?.kind||crossDutyMovementBusy)return false;
    if(entry.undoApplied===true){
      notify('عُكس النقل محلياً لكن حفظ التراجع لم يكتمل؛ استخدم «حفظ المسودة» لإتمام الحفظ الذري دون تكرار التراجع.','warning');
      return false;
    }
    crossDutyMovementBusy=true;
    syncUndoButtonAvailability();
    try{
      const revision=movementRevision();
      if(revision===null||examCloudConflict===true){
        notify('تعذر التحقق من إصدار المسودة؛ لم يُنفّذ التراجع.','warning');return false;
      }
      const current=makeSnapshot(rowsCache);
      const currentReserve=JSON.parse(JSON.stringify(state.reserveTeacherAssignments||[]));
      const currentFloor=JSON.parse(JSON.stringify(state.floorMonitorAssignments||[]));
      const currentLabels=JSON.parse(JSON.stringify(state.floorMonitorSubjectLabels||{}));
      const rows=cloneRows(rowsCache);
      const reserve=JSON.parse(JSON.stringify(currentReserve));
      const floor=JSON.parse(JSON.stringify(currentFloor));
      const labels=JSON.parse(JSON.stringify(currentLabels));
      const ledgerIssue=applyCrossDutyLedgerUndo(entry,reserve,floor,labels);
      if(ledgerIssue){notify(ledgerIssue,'warning');return false;}
      const seatChanges=Array.isArray(entry.seatChanges)?entry.seatChanges:
        (entry.seatChange?[entry.seatChange]:[]);
      for(const change of seatChanges){
        const row=rows.find(item=>String(item.uid)===String(change.uid));
        const slot=String(change.slot||'');
        if(!row||!['inv1','inv2'].includes(slot)||
           String(row[slot]?.id||'')!==String(change.afterTeacherId||'')){
          notify('تغير أحد مقاعد اللجنة المتأثرة بعد النقل؛ رُفض التراجع المحدد.','warning');return false;
        }
        row[slot]=change.beforeTeacherId?clonePerson(rosterTeacher(change.beforeTeacherId)):null;
        row[slot+'Id']=change.beforeTeacherId||null;
        if(change.beforeTeacherId&&!row[slot]){
          notify('لم يعد أحد المعلمين الأصليين موجوداً في الدليل؛ تعذر التراجع.','warning');return false;
        }
      }
      const seatUids=new Set(seatChanges.map(item=>String(item.uid)));
      const authorizedSeatIds=new Set(seatChanges.map(item=>movementSeatId(item.uid,item.slot)));
      const teacherIds=[...new Set([
        ...seatChanges.flatMap(change=>[change.beforeTeacherId,change.afterTeacherId]),
        ...(entry.ledgerDeltas||[]).flatMap(delta=>[delta.before?.teacherId,delta.after?.teacherId])
      ].filter(Boolean).map(String))];
      const valid=withCrossDutyValidationState(rows,reserve,floor,labels,()=>{
        for(const delta of entry.ledgerDeltas||[]){
          if(!delta.before?.teacherId)continue;
          const person=rosterTeacher(delta.before.teacherId);
          if(!person)return 'أحد المعلمين الأصليين لم يعد موجوداً في الدليل.';
          const day=dateKey(delta.before.date),key=crossDutyRecordKey(delta.kind,delta.before);
          const issue=crossDutyTeacherIssue(person,day,rows,reserve,floor,key);
          if(issue)return 'تعذر استعادة سجل '+(delta.kind==='reserve'?'الاحتياط':'مراقبة الدور')+': '+issue;
          const dutyTarget=delta.kind==='floor'
            ?{kind:'floor',date:day,periodId:String(delta.before.periodId||''),subjectKey:String(delta.before.subjectKey||'')}
            :{kind:'reserve',date:day,periodId:String(delta.before.periodId||'')};
          const otherReserve=reserve.filter(item=>crossDutyRecordKey('reserve',item)!==key);
          const otherFloor=floor.filter(item=>crossDutyRecordKey('floor',item)!==key);
          const groupIssue=validateCrossDutyGroup(dutyTarget,person,otherReserve,otherFloor);
          if(groupIssue)return 'تعذر استعادة سجل التكليف الأصلي: '+groupIssue;
        }
        for(const change of seatChanges){
          if(!change.beforeTeacherId)continue;
          const row=rows.find(item=>String(item.uid)===String(change.uid));
          const slot=String(change.slot||''),teacher=rosterTeacher(change.beforeTeacherId);
          if(!row||!teacher)return 'تعذر التحقق من أحد المعلمين أو المقاعد الأصلية.';
          const issue=strictMovementEligibility(teacher,row,rows,seatUids,slot,authorizedSeatIds);
          if(issue&&!issue.startsWith('استثناء إداري:'))return issue;
        }
        return '';
      });
      if(valid){notify('رُفض التراجع: '+valid,'warning');return false;}
      if(seatChanges.length&&!refreshManualSameDayOverrides(rows,teacherIds,false,seatUids)){
        notify('تتطلب استعادة علامات المقاعد المتأثرة تغيير صف خارج نطاق الحركة؛ رُفض التراجع.','warning');return false;
      }
      for(const row of rows){
        if(row.inv1?.id&&row.inv2?.id&&String(row.inv1.id)===String(row.inv2.id)){
          notify('رُفض التراجع لأن المعلم نفسه سيشغل مقعدي اللجنة.','error');return false;
        }
      }
      state.reserveTeacherAssignments=reserve;
      state.floorMonitorAssignments=floor;
      state.floorMonitorSubjectLabels=labels;
      restoreMovementUndoMetadata(entry,rows);
      for(const id of entry.newlyHeldTeacherIds||[])temporaryHoldIds.delete(String(id));
      const saved=saveRows(rows,'edit',current,'تراجع محدد عن نقل نوع التكليف ('+entry.operationId+'). عُكست سجلات المصدر والوجهة والمقعد المرتبط فقط.');
      if(!saved){
        state.assignments=cloneRows(current.rows);restoreMutationState(current);
        state.reserveTeacherAssignments=JSON.parse(JSON.stringify(currentReserve));
        state.floorMonitorAssignments=JSON.parse(JSON.stringify(currentFloor));
        state.floorMonitorSubjectLabels=JSON.parse(JSON.stringify(currentLabels));
        return false;
      }
      const persisted=await saveDraft({atomicAssignmentMovement:true});
      if(examCloudConflict===true){
        state.assignments=cloneRows(current.rows);
        restoreMutationState(current);
        state.reserveTeacherAssignments=JSON.parse(JSON.stringify(currentReserve));
        state.floorMonitorAssignments=JSON.parse(JSON.stringify(currentFloor));
        state.floorMonitorSubjectLabels=JSON.parse(JSON.stringify(currentLabels));
        hasUnsavedChanges=false;derivedStateDirty=false;
        render();notify('رفض الخادم التراجع بسبب تعارض إصدار؛ لم تتغير النسخة الأحدث.','warning');return false;
      }
      if(!persisted){
        entry.undoApplied=true;
        render();
        notify('عُكس النقل محلياً لكن تعذر حفظ التراجع ذرياً؛ استخدم «حفظ المسودة» لإتمام المعاملة دون تكرار التراجع.','warning');
        return false;
      }
      if(history[history.length-1]===entry)history.pop();
      render();
      notify('تم التراجع المحدد عن نقل التكليف وحُفظت المسودة ذرياً.','success');return true;
    }catch(error){
      console.error('Cross-duty movement undo failed:',error);
      notify('تعذر إكمال التراجع المحدد عن نقل التكليف.','error');return false;
    }finally{
      crossDutyMovementBusy=false;
      syncUndoButtonAvailability();
    }
  }
  async function confirmCrossDutyMovement() {
    const pending=pendingCrossDutyMovement,plan=pending?.plan;
    if(!pending||!plan||crossDutyMovementBusy)return false;
    crossDutyMovementBusy=true;
    syncUndoButtonAvailability();
    try{
      if(movementRevision()!==plan.revision||examCloudConflict===true){
        closeCrossDutyDialog();notify('تغير إصدار الكنترول منذ المعاينة؛ أُلغيت الحركة. حدّث البيانات وأعد المحاولة.','warning');render();return false;
      }
      const rebuilt=buildCrossDutyMovementPlan(pending.source,pending.target,pending.operationType,pending.displacedDestination);
      if(!rebuilt.ok||crossDutyStableJson(rebuilt.source)!==crossDutyStableJson(plan.source)||
         crossDutyStableJson(rebuilt.target)!==crossDutyStableJson(plan.target)||
         crossDutyStableJson(rebuilt.ledgerDeltas)!==crossDutyStableJson(plan.ledgerDeltas)||
         crossDutyStableJson(rebuilt.labelDeltas)!==crossDutyStableJson(plan.labelDeltas)||
         crossDutyStableJson(rebuilt.seatChange)!==crossDutyStableJson(plan.seatChange)||
         crossDutyStableJson(rebuilt.heldTeacherIds)!==crossDutyStableJson(plan.heldTeacherIds)){
        closeCrossDutyDialog();notify(rebuilt.reason||'تغير أحد سجلات المصدر أو الوجهة بعد المعاينة؛ أُلغيت الحركة.','warning');render();return false;
      }
      const before=makeSnapshot(rowsCache);
      if(rebuilt.seatChange){
        const row=rebuilt.rows.find(item=>String(item.uid)===String(rebuilt.seatChange.uid));
        const teacherId=String(rebuilt.seatChange.afterTeacherId||'');
        const previousTeacherId=String(rebuilt.seatChange.beforeTeacherId||'');
        if(!row){notify('اختفى صف اللجنة المتأثر؛ أُلغيت الحركة.','warning');return false;}
        if(previousTeacherId&&Array.isArray(row.adminManualDutyOverrideTeacherIds))
          row.adminManualDutyOverrideTeacherIds=row.adminManualDutyOverrideTeacherIds
            .map(String).filter(id=>id!==previousTeacherId);
        if(teacherId){
          const teacher=rosterTeacher(teacherId);
          if(!teacher){notify('المعلم الهدف لم يعد موجوداً في الدليل.','error');return false;}
          markNationalityException(row);
          markAdminManualDutyOverride(row,teacherId,rebuilt.seatIssue||'');
          setLock(row.uid,rebuilt.seatChange.slot,teacher,'edit');
        }else{
          markNationalityException(row);
          setLock(row.uid,rebuilt.seatChange.slot,null,'edit');
        }
      }
      const entry=captureCrossDutyUndoEntry(rebuilt,before);
      state.reserveTeacherAssignments=rebuilt.reserve;
      state.floorMonitorAssignments=rebuilt.floor;
      state.floorMonitorSubjectLabels=rebuilt.labels;
      for(const id of rebuilt.heldTeacherIds||[])temporaryHoldIds.add(String(id));
      history.push(entry);if(history.length>40)history.shift();
      closeCrossDutyDialog();
      selected=null;selectedDutySource=null;
      const saved=saveRows(rebuilt.rows,'edit',before,rebuilt.audit);
      if(!saved){
        state.assignments=cloneRows(before.rows);
        history.pop();restoreMutationState(before);
        notify('تعذر تنفيذ النقل؛ أُعيدت الحالة السابقة دون تغيير.','error');return false;
      }
      const persisted=await saveDraft({atomicAssignmentMovement:true});
      if(!persisted){
        if(examCloudConflict===true){
          state.assignments=cloneRows(before.rows);
          restoreMutationState(before);history.pop();hasUnsavedChanges=false;derivedStateDirty=false;render();
          notify('رفض الخادم نقل التكليف لأن إصدار البيانات أصبح قديماً؛ أُلغيت العملية كاملة وبقيت نسخة الاسترداد منفصلة.','warning');
          return false;
        }
        notify('نُفذت الحركة في مسودة المحرر محلياً، لكن تعذر تأكيد الحفظ الذري. بقيت غير معتمدة؛ أعد المحاولة.','error');
        return false;
      }
      const dutyKindLabel=kind=>kind==='committee'?'اللجنة':kind==='reserve'?'الاحتياط':'مراقبة الدور';
      notify('تم نقل التكليف بين '+dutyKindLabel(rebuilt.source.kind)+
        ' و'+dutyKindLabel(rebuilt.target.kind)+
        ' وحُفظت المسودة والسجلات المستقلة في معاملة واحدة. الاعتماد الرسمي منفصل.','success');
      return true;
    }finally{
      crossDutyMovementBusy=false;
      syncUndoButtonAvailability();
    }
  }
  function compilePendingMovement() {
    if(!pendingMovementIntent)return false;
    const revision=movementRevision();
    if(revision===null){notify('تعذر قراءة إصدار المسودة السحابي؛ لم تُنشأ الحركة.','error');return false;}
    const engine=window.ExamAssignmentMovementEngine;
    if(!engine?.buildCommand){notify('محرك حركات التكليفات غير محمل في هذه النسخة.','error');return false;}
    const result=engine.buildCommand(pendingMovementIntent.operationType,
      movementCommandOptions(pendingMovementIntent),rowsCache,revision);
    if(!result?.ok){pendingMovementCommand=null;notify(result?.reason||'تعذر إعداد أمر الحركة.','error');return false;}
    pendingMovementCommand=result.command;
    const descriptions=pendingMovementCommand.assignments.map(change=>{
      const item=(rowsCache||[]).flatMap(row=>['inv1','inv2'].map(slot=>({row,slot,id:movementSeatId(row.uid,slot)})))
        .find(value=>value.id===change.seatId);
      const teacher=change.assignedTeacherId?rosterTeacher(change.assignedTeacherId):null;
      return '<li><strong>'+esc(movementSeatLabel(item?.row,item?.slot))+'</strong>: '+
        esc(teacher?teacherName(teacher):'مقعد شاغر')+'</li>';
    }).join('');
    const summary=root?.querySelector('#edm-ie-movement-summary');
    if(summary)summary.innerHTML=
      '<div style="margin-top:10px;padding:10px;border:1px solid #a7f3d0;background:#ecfdf5;border-radius:10px;color:#064e3b">'+
      '<strong>معاينة '+esc(pendingMovementCommand.operationType)+' · إصدار '+esc(pendingMovementCommand.expectedVersion)+'</strong>'+
      '<ul style="margin:7px 0 0;padding-right:20px;line-height:1.8">'+descriptions+'</ul>'+
      (pendingMovementCommand.heldTeacherIds.length
        ?'<p style="margin:6px 0 0;font-weight:800;color:#92400e">سيُنقل '+esc(teacherName(rosterTeacher(pendingMovementCommand.displacedTeacherId)))+' إلى الحفظ المؤقت بناءً على اختيارك الصريح.</p>':'')+
      '</div>';
    const confirm=root?.querySelector('[data-eame-confirm]');
    if(confirm){confirm.disabled=false;confirm.style.opacity='1';}
    return true;
  }
  function showMovementChoices(source,target) {
    const occupied=!!target.row[target.slot]?.id;
    pendingMovementIntent={
      sourceSeatId:source.id,targetSeatId:target.id,
      sourceUid:source.uid,sourceSlot:source.slot,targetUid:target.uid,targetSlot:target.slot,
      sourceTeacherId:String(source.row[source.slot]?.id||''),
      targetTeacherId:String(target.row[target.slot]?.id||''),
      operationType:'MOVE',displacedDestination:''
    };
    const sourceName=teacherName(source.row[source.slot]);
    const targetName=target.row[target.slot]?.id?teacherName(target.row[target.slot]):'مقعد شاغر';
    let options='';
    if(occupied){
      options='<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:12px 0">'+
        '<button type="button" data-eame-mode="SWAP" style="padding:11px;border:1px solid #0f766e;border-radius:10px;background:#ecfdf5;color:#065f46;font-weight:900">SWAP — تبديل</button>'+
        '<button type="button" data-eame-mode="MOVE" style="padding:11px;border:1px solid #64748b;border-radius:10px;background:#f8fafc;color:#0f172a;font-weight:900">MOVE — نقل</button></div>'+
        '<div id="edm-ie-movement-destinations" style="display:none;padding:10px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc">'+
        '<strong>حدد وجهة '+esc(targetName)+' صراحةً:</strong><div style="display:grid;gap:7px;margin-top:8px">'+
        '<button type="button" data-eame-displaced="source-seat" style="padding:9px;border:1px solid #0f766e;border-radius:9px;background:#fff;color:#065f46;font-weight:800">مقعد المصدر الذي سيصبح شاغراً</button>'+
        '<button type="button" data-eame-displaced="temporary-hold" style="padding:9px;border:1px solid #d97706;border-radius:9px;background:#fff;color:#92400e;font-weight:800">الحفظ المؤقت — باختيار صريح</button></div></div>';
    }else{
      options='<p style="margin:10px 0;padding:9px;border:1px solid #a7f3d0;border-radius:9px;background:#ecfdf5;color:#065f46;font-weight:800">المقعد الهدف شاغر؛ ستنتقل إليه مباشرةً وتصبح خانة المصدر شاغرة.</p>';
      compilePendingMovement();
    }
    openMovementDialog(
      '<h3 id="edm-ie-movement-title" style="font-size:18px;font-weight:900;margin:0 0 8px">تأكيد حركة المقاعد</h3>'+
      '<p style="font-size:13px;line-height:1.8;color:#334155;margin:0">المصدر: <strong>'+esc(sourceName)+'</strong> في '+esc(movementSeatLabel(source.row,source.slot))+
      '<br>الهدف: <strong>'+esc(targetName)+'</strong> في '+esc(movementSeatLabel(target.row,target.slot))+'</p>'+
      options+
      '<div id="edm-ie-movement-summary"></div>'+
      '<div style="display:flex;gap:8px;justify-content:flex-start;margin-top:14px">'+
      '<button type="button" data-eame-confirm disabled style="padding:10px 16px;border:0;border-radius:9px;background:#0f766e;color:#fff;font-weight:900;opacity:.55">تأكيد وحفظ المسودة</button>'+
      '<button type="button" data-eame-cancel style="padding:10px 16px;border:1px solid #cbd5e1;border-radius:9px;background:#f8fafc;color:#334155;font-weight:800">إلغاء</button></div>'+
      '<p style="font-size:11px;color:#64748b;margin:10px 0 0">الحركة لا تعتمد التوزيع رسمياً. لا تُغيّر التصحيح الجماعي أو مواعيد الاختبارات أو المقاعد خارج نطاقها.</p>'
    );
    if(!occupied)compilePendingMovement();
  }
  function previewPoolAssignment(teacherId,targetUid,targetSlot) {
    if(currentMode()!=='edit'||examCloudAccess?.canManage!==true||
       examCloudAccess?.isGeneralAdmin!==true||EXAM_COMMITTEES_VIEWER_MODE===true){
      notify('إسناد معلم من قائمة المتاحين متاح لمدير النظام العام داخل تعديل التوزيع فقط.','warning');return false;
    }
    const target=movementSeat(targetUid,targetSlot);
    const teacher=rosterTeacher(teacherId);
    if(!target||!teacher?.id||paid(target.row)||
       !['grade9','grade10','grade11'].includes(stageKey(target.row))){
      notify('حدد مقعداً صالحاً في الصفوف 9–11 ومعلمًا من دليل المدرسة.','warning');return false;
    }
    if(targetSlot==='inv2'&&requiredSeats(target.row)!==2){
      notify('المقعد الثاني غير مطلوب في هذه اللجنة.','warning');return false;
    }
    const strictIssue=strictMovementEligibility(
      teacher,target.row,rowsCache,new Set([String(target.uid)]),target.slot,
      new Set([target.id])
    );
    if(strictIssue&&!isAllowedMovementGrade9NationalityOverride(strictIssue,target.row)){
      notify('لا يمكن إسناد المعلم؛ يشترط أن يكون متاحاً بالكامل في يوم اللجنة: '+strictIssue,'warning');
      return false;
    }
    const occupied=!!target.row[target.slot]?.id;
    const displaced=occupied?teacherName(target.row[target.slot]):'';
    pendingMovementIntent={
      operationType:'ASSIGN',
      targetSeatId:target.id,
      targetUid:target.uid,
      targetSlot:target.slot,
      assignedTeacherId:String(teacher.id),
      displacedTeacherId:String(target.row[target.slot]?.id||''),
      displacedDestination:''
    };
    const destination=occupied
      ?'<div style="margin:12px 0;padding:10px;border:1px solid #f0c98b;background:#fffbeb;border-radius:10px;color:#854d0e">'+
        '<strong>المقعد مشغول حالياً بـ '+esc(displaced)+'.</strong>'+
        '<p style="margin:6px 0">اختر وجهة المعلم الحالي صراحةً؛ لن يُنقل تلقائياً.</p>'+
        '<button type="button" data-eame-displaced="temporary-hold" style="padding:9px 12px;border:1px solid #d97706;border-radius:9px;background:#fff;color:#92400e;font-weight:900">نقل الشاغل إلى الحفظ المؤقت</button></div>'
      :'<p style="margin:10px 0;padding:9px;border:1px solid #a7f3d0;border-radius:9px;background:#ecfdf5;color:#065f46;font-weight:800">المقعد شاغر؛ سيُسند إليه المعلم مباشرةً.</p>';
    openMovementDialog(
      '<h3 id="edm-ie-movement-title" style="font-size:18px;font-weight:900;margin:0 0 8px">إسناد معلم إلى مقعد لجنة</h3>'+
      '<p style="font-size:13px;line-height:1.8;color:#334155;margin:0">المعلم المختار: <strong>'+esc(teacherName(teacher))+'</strong>'+
      '<br>المقعد الهدف: <strong>'+esc(movementSeatLabel(target.row,target.slot))+'</strong></p>'+
      destination+
      '<div id="edm-ie-movement-summary"></div>'+
      '<div style="display:flex;gap:8px;justify-content:flex-start;margin-top:14px">'+
      '<button type="button" data-eame-confirm disabled style="padding:10px 16px;border:0;border-radius:9px;background:#0f766e;color:#fff;font-weight:900;opacity:.55">تأكيد وحفظ المسودة</button>'+
      '<button type="button" data-eame-cancel style="padding:10px 16px;border:1px solid #cbd5e1;border-radius:9px;background:#f8fafc;color:#334155;font-weight:800">إلغاء</button></div>'+
      '<p style="font-size:11px;color:#64748b;margin:10px 0 0">لا يُعتمد التوزيع رسمياً. التصحيح الجماعي والاستثناءات والتكليفات الأخرى تبقى محمية.</p>'
    );
    if(!occupied)compilePendingMovement();
    return true;
  }

  function previewCommitteeMovement(sourceData,targetUid,targetSlot) {
    if(currentMode()!=='edit'||examCloudAccess?.canManage!==true||
       examCloudAccess?.isGeneralAdmin!==true||EXAM_COMMITTEES_VIEWER_MODE===true){
      notify('محرك الحركات متاح لمدير النظام العام داخل تعديل التوزيع المعتمد فقط.','warning');return false;
    }
    const source=movementSeat(sourceData?.fromUid,sourceData?.fromSlot);
    const target=movementSeat(targetUid,targetSlot);
    if(!source||!target||source.id===target.id||!source.row[source.slot]?.id){
      notify('تعذر تحديد مقعد المصدر والهدف؛ حدّث المحرر ثم أعد الاختيار.','warning');return false;
    }
    if(String(source.row[source.slot]?.id)!==String(sourceData?.teacherId||'')){
      notify('تغير شاغل مقعد المصدر بعد تحديده؛ حدّث المعاينة.','warning');return false;
    }
    if((source.slot==='inv2'&&requiredSeats(source.row)!==2)||
       (target.slot==='inv2'&&requiredSeats(target.row)!==2)){
      notify('أحد المقاعد غير مطلوب وفق إعداد اللجنة الحالي.','warning');return false;
    }
    if(paid(source.row)||paid(target.row)||
       !['grade9','grade10','grade11'].includes(stageKey(source.row))||
       !['grade9','grade10','grade11'].includes(stageKey(target.row))){
      notify('الحركة بين مقاعد الصفوف 9–11 فقط؛ الصف 12 محمي بحاجز مستقل.','error');return false;
    }
    showMovementChoices(source,target);
    return true;
  }
  function strictMovementDayIssue(teacher,date,rows,ignoredUids=new Set(),target=null,slot='inv1',authorizedSeatIds=new Set()) {
    const id=String(teacher?.id||''),day=dateKey(date);
    if(!id||!day)return 'بيانات المعلم أو تاريخ اللجنة غير مكتملة.';
    if(ConstraintValidator.isExcused(teacher,day))
      return 'لدى المعلم إعفاء أو استثناء مانع في هذا التاريخ؛ لا يقبل في حركة بديلة.';
    if(ConstraintValidator.isGradingReleaseDay(teacher,day,getReleaseMap()))
      return 'المعلم ضمن مجموعة تصحيح في هذا التاريخ؛ لا يجوز تكليفه بالمراقبة.';
    if(assignmentsOnDate(rows,id,day,ignoredUids||new Set()).length)
      return 'لدى المعلم لجنة مراقبة أخرى في اليوم الهدف؛ النقل يشترط خلو اليوم من اللجان.';
    if((Array.isArray(state?.reserveTeacherAssignments)?state.reserveTeacherAssignments:[])
      .some(item=>dateKey(item?.date)===day&&String(item?.teacherId||'')===id))
      return 'لدى المعلم تكليف احتياط في هذا التاريخ.';
    if((Array.isArray(state?.floorMonitorAssignments)?state.floorMonitorAssignments:[])
      .some(item=>dateKey(item?.date)===day&&String(item?.teacherId||'')===id)||
       floorDuty(teacher,target||{date:day}))
      return 'لدى المعلم تكليف مراقبة دور في هذا التاريخ.';
    const specialRecords=[
      ...specialDuties(teacher),
      ...(window.ExamSpecialCommittee?.getActiveRecords?.()||[]),
      ...(window.ExamSpecialCommittee?.getPrintRecords?.()||[])
    ];
    if(specialRecords.some(item=>dateKey(item?.date)===day&&
      [item?.inv1Id,item?.inv2Id,item?.inv1?.id,item?.inv2?.id]
        .some(value=>String(value||'')===id)))
      return 'لدى المعلم تكليف لجنة خاصة أو لقاء في هذا التاريخ.';
    if(target){
      if(!['grade9','grade10','grade11'].includes(stageKey(target))||paid(target))
        return 'الحركة محصورة بمقاعد الصفوف 9–11؛ الصف 12 خارج هذا المسار.';
      if(!teacherCanMonitorExamStage(teacher,target.stageId||target.grade))
        return 'المعلم غير مؤهل للمرحلة المطلوبة.';
      const sibling=slot==='inv1'?'inv2':'inv1';
      const siblingSeatId=movementSeatId(target.uid,sibling);
      if(String(target[sibling]?.id||'')===id&&!authorizedSeatIds.has(siblingSeatId))
        return 'المعلم يشغل المقعد الآخر في اللجنة نفسها.';
      const targetForCheck={...target};
      if(authorizedSeatIds.has(siblingSeatId))targetForCheck[sibling]=null;
      // Any warning returned by the ordinary validator, including an audited
      // General Admin override, is a hard block for movement/assignment.
      if(typeof isTeacherAssignedToGrade12OnDate==='function'&&isTeacherAssignedToGrade12OnDate(id,day))
        return 'لدى المعلم تكليف مراقبة مدفوع للصف الثاني عشر في هذا التاريخ.';
      const issue=candidateIssue(teacher,targetForCheck,rows,ignoredUids,slot);
      // Preserve the explicitly audited Grade 9 nationality exception only;
      // every other candidate warning remains a hard movement block.
      if(issue&&!isAllowedMovementGrade9NationalityOverride(issue,target))return issue;
      // Return the allowed warning as metadata so the confirmed assignment
      // records the nationality override in the row and its audit trail.
      if(issue)return issue;
    }else{
      const scheduledRows=[
        ...(Array.isArray(rows)?rows:[]),
        ...(Array.isArray(state?.examSchedule)?state.examSchedule:[])
      ];
      if(scheduledRows.some(item=>dateKey(item?.date)===day&&ConstraintValidator.isSubjectConflict(teacher,item)))
        return 'لدى المعلم اختبار في مادته في هذا التاريخ.';
    }
    return '';
  }
  function isAllowedMovementGrade9NationalityOverride(issue,target) {
    return stageKey(target)==='grade9'&&
      String(issue||'')==='استثناء إداري: إسناد معلم وافد إلى لجنة الصف التاسع.';
  }
  function strictMovementEligibility(teacher,target,rows,ignoredUids,slot,authorizedSeatIds) {
    return strictMovementDayIssue(teacher,target?.date,rows,ignoredUids,target,slot,authorizedSeatIds);
  }
  async function confirmMovementCommand() {
    const command=pendingMovementCommand,intent=pendingMovementIntent;
    if(!command||!intent)return false;
    const revision=movementRevision();
    if(revision===null||revision!==command.expectedVersion){
      closeMovementDialog();
      notify('تغير إصدار المسودة منذ المعاينة. لم تُنفّذ الحركة؛ حدّث التوزيع وأعد المعاينة.','warning');
      render();return false;
    }
    const engine=window.ExamAssignmentMovementEngine;
    const rebuilt=engine?.buildCommand?.(intent.operationType,movementCommandOptions(intent),rowsCache,revision);
    if(!rebuilt?.ok||JSON.stringify(rebuilt.command.before)!==JSON.stringify(command.before)){
      closeMovementDialog();
      notify('تغير أحد المقاعد بعد المعاينة. رُفض الحفظ بالكامل؛ أعد المعاينة.','warning');
      render();return false;
    }
    const authorized=new Set(command.authorizedSeatIds);
    const seatById=new Map();
    rowsCache.forEach(row=>['inv1','inv2'].forEach(slot=>{
      seatById.set(movementSeatId(row.uid,slot),{row,slot});
    }));
    for(const change of command.assignments){
      const seat=seatById.get(change.seatId);
      if(!seat){closeMovementDialog();notify('اختفى مقعد من نطاق الحركة. حدّث المعاينة.','warning');return false;}
      if(change.assignedTeacherId&&seat.slot==='inv2'&&requiredSeats(seat.row)!==2){
        closeMovementDialog();notify('المقعد الثاني لم يعد مطلوباً؛ أُلغيت الحركة دون تغيير.','error');return false;
      }
    }
    const applied=engine.applyCommand(rowsCache,command,roster());
    if(!applied?.ok){
      closeMovementDialog();notify(applied?.reason||'فشل فحص نطاق المقاعد؛ لم تُحفظ الحركة.','error');return false;
    }
    // Exclude all rows participating in this atomic command from the external-duty
    // lookup; otherwise a valid ROTATE/SWAP would look like a duplicate assignment.
    // Same-day overlaps between the resulting selected seats are checked separately
    // below by refreshManualSameDayOverrides.
    const authorizedRowUids=new Set(command.authorizedSeatIds
      .map(id=>seatById.get(id)?.row?.uid).filter(Boolean).map(String));
    // Correction release is a cohort obligation: a committee movement may not
    // remove one member from their correction-day seat, even by putting them
    // into temporary hold or swapping them into another date.
    const afterTeacherBySeat=new Map(command.assignments.map(item=>
      [String(item.seatId),String(item.assignedTeacherId||'')]));
    for(const entry of command.before||[]){
      const seat=seatById.get(String(entry.seatId||''));
      const outgoingId=String(entry.assignedTeacherId||'');
      if(!seat||!outgoingId||afterTeacherBySeat.get(String(entry.seatId))===outgoingId)continue;
      const outgoingTeacher=rosterTeacher(outgoingId);
      if(outgoingTeacher&&ConstraintValidator.isGradingReleaseDay(
        outgoingTeacher,dateKey(seat.row.date),getReleaseMap()
      )){
        closeMovementDialog();
        notify('رُفضت الحركة؛ لا يسمح بسحبه فردياً من مجموعة التصحيح (ت) في '+
          dateKey(seat.row.date)+'. لم يتغير التوزيع.','error');
        return false;
      }
    }
    // Displaced teachers enter temporary hold and leave the duty. Validate
    // their identity and authorized source seat, but do not require them to
    // remain eligible for the duty they are explicitly leaving.
    for(const heldId of command.heldTeacherIds||[]){
      const origin=rowsCache.find(row=>['inv1','inv2'].some(slot=>
        String(row?.[slot]?.id||'')===String(heldId)));
      const originSlot=origin
        ? ['inv1','inv2'].find(slot=>String(origin?.[slot]?.id||'')===String(heldId))
        : '';
      const displacedTeacher=rosterTeacher(heldId);
      const originSeatId=origin&&originSlot?movementSeatId(origin.uid,originSlot):'';
      if(!origin||!originSlot||!displacedTeacher||!authorized.has(originSeatId)){
        closeMovementDialog();
        notify('تعذر التحقق من شاغل المقعد المزاح أو نطاقه المصرح؛ أُلغيت الحركة دون تعديل.','error');
        return false;
      }
      // Temporary hold removes this teacher from the duty; do not require
      // them to be eligible for the seat they are explicitly leaving.
    }
    const movementValidationIssues=new Map();
    for(const change of command.assignments){
      if(!change.assignedTeacherId)continue;
      const seat=seatById.get(change.seatId);
      const finalRow=applied.rows.find(item=>String(item.uid)===String(seat.row.uid));
      const teacher=rosterTeacher(change.assignedTeacherId);
      const issue=strictMovementEligibility(
        teacher,finalRow,applied.rows,authorizedRowUids,seat.slot,authorized
      );
      if(issue&&!isAllowedMovementGrade9NationalityOverride(issue,finalRow)){
        closeMovementDialog();notify('رُفضت الحركة بعد فحص الإتاحة الكاملة: '+issue+' لم يتغير أي مقعد.','error');return false;
      }
      movementValidationIssues.set(change.seatId,issue);
    }
    const affectedTeacherIds=[...new Set([
      ...(command.before||[]).map(item=>String(item.assignedTeacherId||'')),
      ...command.assignments.map(item=>String(item.assignedTeacherId||''))
    ].filter(Boolean))];
    if(!refreshManualSameDayOverrides(applied.rows,affectedTeacherIds,false,authorizedRowUids)){
      closeMovementDialog();
      notify('رُفضت الحركة لأن أحد المعلمين أصبح مرتبطاً بلجنتين متداخلتين في اليوم نفسه. لم يتغير أي مقعد.','error');
      return false;
    }
    for(const row of applied.rows){
      if(row.inv1?.id&&row.inv2?.id&&String(row.inv1.id)===String(row.inv2.id)){
        closeMovementDialog();notify('لا يجوز إسناد المعلم نفسه إلى مقعدي اللجنة. لم يتغير التوزيع.','error');return false;
      }
    }
    const before=makeSnapshot(rowsCache);
    for(const id of command.authorizedSeatIds){
      const seat=seatById.get(id);
      const row=applied.rows.find(item=>String(item.uid)===String(seat.row.uid));
      const assigned=row?.[seat.slot]||null;
      if(assigned?.id){
        if(seat.slot==='inv1')markNationalityException(row);
        markAdminManualDutyOverride(row,assigned.id,movementValidationIssues.get(id)||'');
      }
      setLock(seat.row.uid,seat.slot,assigned,'edit');
    }
    (command.heldTeacherIds||[]).forEach(id=>temporaryHoldIds.add(String(id)));
    const actionText='محرك حركات التكليفات '+command.operationType+' ('+command.operationId+'): '+
      command.assignments.map(change=>{
        const seat=seatById.get(change.seatId);
        return movementSeatLabel(seat?.row,seat?.slot)+' ← '+(change.assignedTeacherId
          ?teacherName(rosterTeacher(change.assignedTeacherId)):'مقعد شاغر');
      }).join('؛ ')+
      (command.heldTeacherIds?.length?'؛ حُفظ المعلم المزاح في الحفظ المؤقت باختيار المستخدم.':'')+
      command.assignments.map(change=>{
        const seat=seatById.get(change.seatId);
        const person=change.assignedTeacherId?rosterTeacher(change.assignedTeacherId):null;
        const row=applied.rows.find(item=>String(item.uid)===String(seat?.row?.uid));
        return person?adminManualDutyOverrideAuditSuffix(person,row,movementValidationIssues.get(change.seatId)||''):'';
      }).filter(Boolean).join(' ')+
      '؛ المقاعد المصرح بها فقط: '+command.authorizedSeatIds.join(', ')+'.';
    const undoEntry=captureMovementUndoEntry(command,before);
    history.push(undoEntry);if(history.length>40)history.shift();
    closeMovementDialog();selected=null;rotationSeatIds=[];
    const saved=saveRows(applied.rows,'edit',before,actionText);
    if(!saved){
      history.pop();restoreMutationState(before);
      notify('تعذر تطبيق الحركة؛ أُعيدت الحالة السابقة بالكامل.','error');return false;
    }
    const persisted=await saveDraft({atomicAssignmentMovement:true});
    if(!persisted){
      if(examCloudConflict===true){
        state.assignments=cloneRows(before.rows);
        restoreMutationState(before);
        hasUnsavedChanges=false;derivedStateDirty=false;
        history.pop();render();
        notify('رفض الخادم الحركة لأن إصدار المسودة أصبح قديماً؛ أُلغيت محلياً وسحابياً بالكامل. حدّث المعاينة قبل إعادة المحاولة.','warning');
        return false;
      }
      const prior=String(byId('toast-container')?.textContent||'');
      if(!prior.includes('لم تُحفظ المسودة؛ كشف الفحص الشامل تعارضاً:'))
        notify('نُفذت الحركة في مسودة المحرر، لكن تعذر تأكيد حفظها سحابياً. بقيت غير معتمدة؛ أعد حفظ المسودة قبل المتابعة.','error');
      return false;
    }
    notify('اكتملت حركة '+command.operationType+' وحُفظت المسودة. لم تتغير المقاعد الأخرى أو مواعيد الاختبارات؛ الاعتماد الرسمي منفصل.','success');
    return true;
  }
  function toggleRotationSeat(uid,slot) {
    const seat=movementSeat(uid,slot);
    if(currentMode()!=='edit'||!seat?.row?.[slot]?.id)return false;
    if(paid(seat.row)||!['grade9','grade10','grade11'].includes(stageKey(seat.row))||
       (slot==='inv2'&&requiredSeats(seat.row)!==2)){
      notify('التدوير متاح للمقاعد المشغولة في الصفوف 9–11 فقط.','warning');return false;
    }
    const index=rotationSeatIds.indexOf(seat.id);
    if(index>=0)rotationSeatIds.splice(index,1);else rotationSeatIds.push(seat.id);
    render();return true;
  }
  function previewRotation() {
    const seats=rotationSeatIds.map(id=>{
      for(const row of rowsCache)for(const slot of ['inv1','inv2'])
        if(movementSeatId(row.uid,slot)===id)return {row,slot,id};
      return null;
    }).filter(Boolean);
    if(seats.length<3||seats.length!==rotationSeatIds.length){
      notify('حدد ثلاثة مقاعد مشغولة مختلفة على الأقل.','warning');return false;
    }
    if(new Set(seats.map(item=>String(item.row[item.slot]?.id||''))).size!==seats.length){
      notify('يجب أن يشغل كل مقعد معلم مختلف حتى يكون التدوير واضحاً.','warning');return false;
    }
    pendingMovementIntent={operationType:'ROTATE',seatIds:seats.map(item=>item.id),direction:'forward'};
    openMovementDialog(
      '<h3 id="edm-ie-movement-title" style="font-size:18px;font-weight:900;margin:0 0 8px">تدوير جماعي ROTATE</h3>'+
      '<p style="font-size:13px;line-height:1.8;color:#334155">حدد اتجاه الدورة؛ ستنتقل أسماء المعلمين بين المقاعد المحددة فقط كوحدة واحدة.</p>'+
      '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:12px 0">'+
      '<button type="button" data-eame-direction="forward" style="padding:10px;border:1px solid #0f766e;border-radius:9px;background:#ecfdf5;color:#065f46;font-weight:900">الاتجاه الأول</button>'+
      '<button type="button" data-eame-direction="reverse" style="padding:10px;border:1px solid #64748b;border-radius:9px;background:#f8fafc;color:#0f172a;font-weight:900">الاتجاه العكسي</button></div>'+
      '<div id="edm-ie-movement-summary"></div>'+
      '<div style="display:flex;gap:8px;justify-content:flex-start;margin-top:14px">'+
      '<button type="button" data-eame-confirm disabled style="padding:10px 16px;border:0;border-radius:9px;background:#0f766e;color:#fff;font-weight:900;opacity:.55">تأكيد التدوير وحفظ المسودة</button>'+
      '<button type="button" data-eame-cancel style="padding:10px 16px;border:1px solid #cbd5e1;border-radius:9px;background:#f8fafc;color:#334155;font-weight:800">إلغاء</button></div>'+
      '<p style="font-size:11px;color:#64748b;margin:10px 0 0">لا تتغير بيانات المقعد أو أي تكليف خارج المقاعد المختارة.</p>'
    );
    compilePendingMovement();return true;
  }
  function selectMovementDirection(direction) {
    if(!pendingMovementIntent||pendingMovementIntent.operationType!=='ROTATE')return false;
    pendingMovementIntent.direction=direction==='reverse'?'reverse':'forward';
    pendingMovementCommand=null;
    return compilePendingMovement();
  }

  const standaloneCenter=()=>window.ExamInteractiveCenter?.isStandalone()===true;
  const standaloneBoard=()=>standaloneCenter()&&editorView==='board';
  function centerAssignmentCheck(teacher,row,slot,projected){
        const date=dateKey(row.date),id=String(teacher.id);
        // Explicit saved reserve duties and the official correction/floor
        // ledgers remain independent; a seat-only move never removes them.
        if((state.reserveTeacherAssignments||[]).some(item=>dateKey(item.date)===date&&String(item.teacherId||'')===id))
          return {reason:'المعلم مكلف بالاحتياط الرسمي في هذا اليوم؛ عدّل تكليف الاحتياط من مساره المعتمد.'};
        if(ConstraintValidator.isGradingReleaseDay(teacher,date,getReleaseMap()))
          return {reason:'المعلم مفرّغ للتصحيح في هذا التاريخ.'};
        const ignored=new Set([String(row.uid)]);
        const otherRows=assignmentsOnDate(projected,id,date,ignored);
        if(otherRows.some(item=>String(getExamPeriodId(item))===String(getExamPeriodId(row))))
          return {reason:'المعلم مكلف بلجنة أخرى في الفترة نفسها.',code:'duplicate_period'};
        const issue=candidateIssue(teacher,row,projected,ignored,slot);
        if(issue&&!isAllowedMovementGrade9NationalityOverride(issue,row))return {reason:issue};
        return {warning:issue||''};
  }
  function standaloneSeatPlan(source,targetUid,targetSlot,context=null) {
    if(!isGeneralAdminManualEdit())return {ok:false,level:'blocked',reason:'ابدأ مسودة تعديل التوزيع المعتمد أولاً.'};
    const people=context?.people||rosterMap();
    const coreCount=context?.coreCount??getCoreDistributionTeacherRoster([...people.values()]).length;
    const loadByTeacher=(rows,teacher,isPaid)=>rows.reduce((total,row)=>
      paid(row)===isPaid&&[row.inv1?.id,row.inv2?.id].some(id=>String(id||'')===String(teacher))
        ?total+committeeHours(row):total,0);
    return window.ExamInteractiveCenter.planSeatMove(rowsCache,source,targetUid,targetSlot,{
      teacherById:id=>people.get(String(id))||null,
      requiredSeats,isPaid:paid,
      checkAssignment:centerAssignmentCheck,
      replacementCandidates:(row,projected)=>getCoreDistributionTeacherRoster([...people.values()]).filter(teacher=>!temporaryHoldIds.has(String(teacher.id))).sort((a,b)=>loadByTeacher(projected,a.id,false)-loadByTeacher(projected,b.id,false)||String(a.id).localeCompare(String(b.id))),
      warnings:(changes,next,previous)=>{
        const warnings=[];
        for(const change of changes){
          if(!change.teacher)continue;
          const id=String(change.teacher.id),row=change.row,other=next.filter(item=>String(item.uid)!==String(row.uid)&&
            [item.inv1?.id,item.inv2?.id].some(value=>String(value||'')===id));
          if(other.some(item=>dateKey(item.date)===dateKey(row.date)))
            warnings.push('فترتان غير متداخلتين للمعلم '+teacherName(change.teacher)+' في اليوم نفسه.');
          if(other.some(item=>stageKey(item)===stageKey(row)&&String(item.committeeNum)===String(row.committeeNum)))
            warnings.push('سبق للمعلم '+teacherName(change.teacher)+' مراقبة اللجنة نفسها.');
          if(!paid(row)){
            const total=next.reduce((sum,item)=>sum+(paid(item)?0:committeeHours(item)*(Number(!!item.inv1?.id)+Number(!!item.inv2?.id))),0);
            const current=loadByTeacher(next,id,false),before=loadByTeacher(previous,id,false);
            if(coreCount&&current>before&&current>total/coreCount)
              warnings.push('ارتفاع نصاب '+teacherName(change.teacher)+' فوق متوسط ساعات المراقبة الأساسية.');
          }
        }
        return warnings;
      }
    });
  }
  function paintStandaloneTargets(source) {
    if(!standaloneCenter()||!root)return;
    const people=source?rosterMap():null;
    const context=people?{people,coreCount:getCoreDistributionTeacherRoster([...people.values()]).length}:null;
    const priorFloorChecker=renderFloorDutyChecker;
    if(source&&!renderFloorDutyChecker)renderFloorDutyChecker=getFloorDutyChecker();
    try{
    root.querySelectorAll('.exam-interactive-committee-matrix .no-exam').forEach(cell=>{cell.classList.toggle('interactive-blocked',!!source);cell.title=source?'✕ لا يوجد اختبار لهذه اللجنة في الفترة':'';});
    root.querySelectorAll('[data-editor-drop="true"]').forEach(seat=>{
      seat.classList.remove('interactive-safe','interactive-warning','interactive-blocked');
      if(seat.hasAttribute('data-interactive-reason')){seat.removeAttribute('title');seat.removeAttribute('data-interactive-reason');}
      if(!source)return;
      const plan=standaloneSeatPlan(source,seat.dataset.editorUid,seat.dataset.editorSlot,context);
      seat.classList.add('interactive-'+plan.level);
      const prefix=plan.ok?(plan.level==='warning'?'⚠ ':'⇄ '):'✕ ';
      seat.title=prefix+plan.reason;seat.dataset.interactiveReason=seat.title;
    });
    }finally{renderFloorDutyChecker=priorFloorChecker;}
  }
  function applyStandaloneSeatMove(source,targetUid,targetSlot,returnToReserve=false) {
    const plan=standaloneSeatPlan(source,targetUid,targetSlot);
    if(!plan.ok){notify(plan.reason,'error');return false;}
    // Displacing a teacher without a source seat is an explicit hold action.
    if(plan.heldTeacherId&&!window.confirm(returnToReserve?'سيحل المعلم المختار في المقعد، ويعود المراقب السابق إلى قائمة الإتاحة دون وضعه في الانتظار. هل تؤكد؟':plan.reason+' هل تؤكد نقل الشاغل إلى سلة الانتظار؟'))return false;
    if(plan.replacementTeacherId&&!window.confirm(plan.reason+' هل تؤكد إسناد البديل؟'))return false;
    const rows=cloneRows(plan.rows),before=makeSnapshot(rowsCache);
    const affectedIds=new Set();
    for(const change of plan.changes){
      const row=rows.find(item=>String(item.uid)===String(change.row.uid));
      const old=rowsCache.find(item=>String(item.uid)===String(row.uid))?.[change.slot];
      if(old?.id)affectedIds.add(String(old.id));
      if(change.teacher?.id)affectedIds.add(String(change.teacher.id));
    }
    if(!refreshManualSameDayOverrides(rows,[...affectedIds])){
      notify('تعذر اعتماد الأوقات الفعلية للتكليفات المتعددة؛ لم تُنفّذ الحركة.','error');return false;
    }
    if(plan.heldTeacherId&&!returnToReserve)temporaryHoldIds.add(plan.heldTeacherId);
    temporaryHoldIds.delete(String(source.teacherId));
    for(const change of plan.changes){
      const row=rows.find(item=>String(item.uid)===String(change.row.uid));
      markNationalityException(row);
      if(change.teacher)markAdminManualDutyOverride(row,change.teacher.id,change.warning||'');
      setLock(row.uid,change.slot,change.teacher,'edit');
    }
    syncAdminManualDutyOverrides(rows);
    history.push(before);if(history.length>40)history.shift();
    const moved=plan.changes.map(change=>movementSeatLabel(change.row,change.slot)+' ← '+(change.teacher?teacherName(change.teacher):'شاغر')).join('؛ ');
    const ok=saveRows(rows,'edit',before,'التعديل التفاعلي: '+moved+(plan.level==='warning'?'؛ تنبيه: '+plan.reason:''));
    if(!ok){history.pop();restoreMutationState(before);return false;}
    if(plan.level==='warning')notify(plan.reason,'warning');
    return true;
  }

  function move(source,targetUid,targetSlot) {
    const which=currentMode();if(!['proposal','edit'].includes(which)||!source?.teacherId)return false;
    if(which==='edit'&&standaloneCenter())return applyStandaloneSeatMove(source,targetUid,targetSlot);
    if(which==='edit'&&source?.fromUid){
      const sourceSeatRow=rowsCache.find(row=>String(row.uid)===String(source.fromUid));
      const targetSeatRow=rowsCache.find(row=>String(row.uid)===String(targetUid));
      const coreStages=['grade9','grade10','grade11'];
      if(sourceSeatRow&&targetSeatRow&&!paid(sourceSeatRow)&&!paid(targetSeatRow)&&
         coreStages.includes(stageKey(sourceSeatRow))&&coreStages.includes(stageKey(targetSeatRow)))
        return previewCommitteeMovement(source,targetUid,targetSlot);
    }
    const rows=cloneRows(rowsCache),target=rows.find(row=>String(row.uid)===String(targetUid));
    if(!target||!['inv1','inv2'].includes(targetSlot))return false;
    if(targetSlot==='inv2'&&requiredSeats(target)!==2){notify('هذه اللجنة لا تتطلب مراقباً ثانياً وفق الإعداد الحالي.','warning');return false;}
    const sourceRow=source.fromUid?rows.find(row=>String(row.uid)===String(source.fromUid)):null,sourceSlot=source.fromSlot;
    if(source.fromUid&&(!sourceRow||!sourceRow[sourceSlot]?.id||String(sourceRow[sourceSlot].id)!==String(source.teacherId))){
      selected=null;render();notify('تغير موقع المعلم. حدده مجدداً ثم أعد النقل.','warning');return false;
    }
    if(source.fromUid===String(targetUid)&&sourceSlot===targetSlot){selected=null;render();return false;}
    const targetPerson=clonePerson(target[targetSlot]);
    if(which==='edit'&&!sourceRow){
      const targetStage=stageKey(target);
      if(['grade9','grade10','grade11'].includes(targetStage)&&!paid(target))
        return previewPoolAssignment(source.teacherId,targetUid,targetSlot);
      if(!paid(target)&&targetStage!=='grade12'){
        notify('هذا المقعد خارج نطاق محرك 9–11 ولا يندرج تحت مسار الصف 12 المدفوع.','warning');
        return false;
      }
      // Grade 12 remains on its independent paid-roster editor path. It must
      // not be routed through the 9–11 movement engine or affect core fairness.
    }
    const ignored=new Set([String(targetUid)]);if(source.fromUid)ignored.add(String(source.fromUid));
    const person=rosterTeacher(source.teacherId);if(!person){notify('لم نعثر على المعلم في دليل المدرسة.','error');return false;}
    const before=makeSnapshot(rowsCache);
    // A floor-monitor assignment is a real same-day duty, not a temporary
    // reservation that committee editing may silently release. Keep it intact
    // and reject any drag/drop that would double-book that teacher.
    const issue=candidateIssue(person,target,rows,ignored,targetSlot);
    if(issue&&!issue.startsWith('استثناء إداري:')){
      notify(issue,'error');return false;
    }
    let other='';
    if(targetPerson?.id&&sourceRow){
      const swapped=rosterTeacher(targetPerson.id);
      other=candidateIssue(swapped,sourceRow,rows,ignored,sourceSlot);
      if(other&&!other.startsWith('استثناء إداري:')){
        notify('تعذر التبديل: '+other,'error');return false;
      }
    }
    if(targetPerson?.id&&sourceRow){sourceRow[sourceSlot]=clonePerson(targetPerson);markNationalityException(sourceRow);setLock(sourceRow.uid,sourceSlot,targetPerson,which);}
    else if(targetPerson?.id&&!sourceRow){temporaryHoldIds.add(String(targetPerson.id));}
    else if(sourceRow&&sourceSlot){sourceRow[sourceSlot]=null;markNationalityException(sourceRow);setLock(sourceRow.uid,sourceSlot,null,which);}
    if(!sourceRow)temporaryHoldIds.delete(String(person.id));
    target[targetSlot]=clonePerson(person);markNationalityException(target);setLock(target.uid,targetSlot,person,which);
    markAdminManualDutyOverride(target,person.id,issue);
    if(targetPerson?.id&&sourceRow)markAdminManualDutyOverride(sourceRow,targetPerson.id,other);
    if(which==='edit'&&!refreshManualSameDayOverrides(rows)){
      restoreMutationState(before);
      notify('تعذر حفظ الحركة؛ لا يمكن اعتماد لجنتين متداخلتين أو دون أوقات مؤكدة.','error');return false;
    }
    history.push(before);if(history.length>40)history.shift();
    const sourceLabel=sourceRow?(sourceRow.committeeLabel||sourceRow.uid):'التخزين';
    const targetLabel=target.committeeLabel||target.uid;
    const correctionAudit=[
      correctionOverrideAuditSuffix(person,target.date),
      targetPerson?.id&&sourceRow?correctionOverrideAuditSuffix(targetPerson,sourceRow.date):''
    ].filter(Boolean).join(' ');
    const actionText=(targetPerson?.id&&sourceRow
      ? 'تبديل '+teacherName(person)+' من '+sourceLabel+' مع '+teacherName(targetPerson)+' من '+targetLabel+'.'
      : targetPerson?.id
        ? 'استبدال '+teacherName(targetPerson)+' في '+targetLabel+' بالمعلم '+teacherName(person)+'؛ نُقل المستبدل إلى الحفظ المؤقت.'
        : 'نقل '+teacherName(person)+' من '+sourceLabel+' إلى '+targetLabel+'، '+dateKey(target.date)+'.')+
      (correctionAudit?' '+correctionAudit:'')+' '+
      adminManualDutyOverrideAuditSuffix(person,target,issue)+' '+
      (targetPerson?.id&&sourceRow?adminManualDutyOverrideAuditSuffix(targetPerson,sourceRow,other):'');
    const ok=saveRows(rows,which,before,actionText);
    if(!ok){history.pop();restoreMutationState(before);}
    if(ok&&issue.startsWith('استثناء إداري:'))notify(issue+' سُجل الاستثناء على لجنة التاسع.','warning');
    return ok;
  }
  function crossDayEligibleSeats(targetTeacherId,targetDate,sourceData) {
    const teacher=rosterTeacher(targetTeacherId),day=dateKey(targetDate);
    const sourceUid=String(sourceData?.fromUid||'');
    if(!teacher?.id||!day)return [];
    const choices=[];
    rowsCache.forEach(row=>{
      if(dateKey(row.date)!==day||String(row.uid)===sourceUid)return;
      ['inv1','inv2'].forEach(slot=>{
        if(slot==='inv2'&&requiredSeats(row)!==2)return;
        // The administrator may replace an occupied seat; its current monitor
        // is moved to the visible temporary-hold pool and cannot be approved
        // until reassigned or returned.
        if(String(row[slot]?.id||'')===String(teacher.id))return;
        const candidate=strictMovementEligibility(
          teacher,row,rowsCache,new Set([String(row.uid)]),slot,
          new Set([movementSeatId(row.uid,slot)])
        );
        if(candidate&&!isAllowedMovementGrade9NationalityOverride(candidate,row))return;
        choices.push({
          uid:String(row.uid),slot,row,
          displaced:clonePerson(row[slot]),
          warning:candidate||''
        });
      });
    });
    return choices.sort((a,b)=>
      Number(a.row.startMin||0)-Number(b.row.startMin||0)||
      String(a.row.stageId||'').localeCompare(String(b.row.stageId||''))||
      Number(a.row.committeeNum||0)-Number(b.row.committeeNum||0)||
      a.slot.localeCompare(b.slot)
    );
  }
  function showCrossDayTargetPicker(data,targetTeacherId,targetDate,choices) {
    if(!root||!root.ownerDocument)return false;
    pendingCrossDayMove={
      data:{kind:'seat',teacherId:String(data?.teacherId||''),fromUid:String(data?.fromUid||''),fromSlot:String(data?.fromSlot||'')},
      targetTeacherId:String(targetTeacherId||''),targetDate:dateKey(targetDate)
    };
    const existing=root.querySelector('#edm-ie-cross-day-picker');
    existing?.remove();
    const doc=root.ownerDocument;
    const teacher=rosterTeacher(targetTeacherId);

    const overlay=doc.createElement('div');
    overlay.id='edm-ie-cross-day-picker';
    overlay.setAttribute('role','presentation');
    overlay.style.cssText='position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.58);display:flex;align-items:center;justify-content:center;padding:16px';

    const section=doc.createElement('section');
    section.setAttribute('role','dialog');
    section.setAttribute('aria-modal','true');
    section.setAttribute('aria-labelledby','edm-ie-cross-day-title');
    section.style.cssText='width:min(620px,96vw);max-height:82vh;overflow:auto;background:#fff;border-radius:16px;padding:18px;box-shadow:0 22px 70px rgba(0,0,0,.28);direction:rtl';

    const heading=doc.createElement('h3');
    heading.id='edm-ie-cross-day-title';
    heading.style.cssText='font-size:18px;font-weight:900;color:#0f172a;margin:0 0 8px';
    heading.textContent='اختيار لجنة في اليوم الآخر';
    section.appendChild(heading);

    const details=doc.createElement('p');
    details.style.cssText='font-size:13px;line-height:1.7;color:#334155;margin:0 0 10px';
    const teacherStrong=doc.createElement('strong');
    teacherStrong.textContent=String(teacherName(teacher)||'');
    const dateStrong=doc.createElement('strong');
    dateStrong.textContent=String(targetDate||'');
    const sourceDate=dateKey(rowsCache.find(row=>String(row.uid)===String(data?.fromUid||''))?.date);
    details.append('سيُسند ',teacherStrong,' إلى مقعد تختاره بتاريخ ',dateStrong,
      '. سيُفرغ مقعد المصدر بتاريخ '+sourceDate+
      '، وينتقل مراقبه السابق إلى الحفظ المؤقت. لا يتغير موعد الاختبار الرسمي.');
    section.appendChild(details);

    const list=doc.createElement('div');
    const makeSmall=(text,color)=>{
      const small=doc.createElement('small');
      small.style.cssText='display:block;color:'+color+';margin-top:3px';
      small.textContent=String(text||'');
      return small;
    };
    for(const choice of (Array.isArray(choices)?choices:[])){
      const row=choice.row||{};
      const occupant=choice.displaced;
      const committeeNumber=String(row.committeeNum??'').trim();
      const committee=committeeNumber?'لجنة رقم '+committeeNumber:
        String(row.committeeLabel||('لجنة '+String(row.uid||'')));
      const stage=stageName(stageKey(row));

      const button=doc.createElement('button');
      button.type='button';
      button.setAttribute('data-editor-crossday-seat','');
      button.setAttribute('data-editor-crossday-uid',String(choice.uid||''));
      button.setAttribute('data-editor-crossday-slot',String(choice.slot||''));
      button.style.cssText='display:block;width:100%;text-align:right;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;background:#fff;color:#0f172a;margin:6px 0';

      const title=doc.createElement('strong');
      title.textContent=committee+' — '+String(stage||'');
      button.appendChild(title);

      const metadata=doc.createElement('span');
      metadata.style.cssText='display:block;font-size:12px;color:#475569;margin-top:3px';
      metadata.textContent=String(row.subject||'المادة غير محددة')+
        ' · '+String(row.start||'وقت غير محدد')+'–'+String(row.end||'')+
        ' · '+(choice.slot==='inv1'?'المراقب الأول':'المراقب الثاني');
      button.appendChild(metadata);

      if(occupant?.id){
        button.appendChild(makeSmall('سيُنقل المراقب الحالي إلى الحفظ المؤقت: '+String(teacherName(occupant)||''),'#9a3412'));
      }else{
        button.appendChild(makeSmall('مقعد شاغر','#047857'));
      }
      if(choice.warning)button.appendChild(makeSmall(choice.warning,'#92400e'));
      list.appendChild(button);
    }
    section.appendChild(list);

    const actions=doc.createElement('div');
    actions.style.cssText='display:flex;justify-content:flex-start;gap:8px;margin-top:12px';
    const cancel=doc.createElement('button');
    cancel.type='button';
    cancel.setAttribute('data-editor-crossday-cancel','');
    cancel.style.cssText='border:1px solid #94a3b8;border-radius:9px;padding:8px 16px;background:#f8fafc;color:#0f172a';
    cancel.textContent='إلغاء';
    actions.appendChild(cancel);
    section.appendChild(actions);

    overlay.appendChild(section);
    root.appendChild(overlay);
    root.querySelector('#edm-ie-cross-day-picker [data-editor-crossday-seat]')?.focus();
    return true;
  }
  function matrixCardDropIssue(data,targetTeacherId,targetDate) {
    const cacheKey=['committee',String(data?.fromUid||''),String(data?.fromSlot||''),
      String(data?.teacherId||''),String(targetTeacherId||''),dateKey(targetDate)].join('|');
    if(dragValidationCache.has(cacheKey))return dragValidationCache.get(cacheKey);
    let issue='';
    if(currentMode()!=='edit')issue='السحب المباشر إلى خلايا المعلمين متاح في تعديل التوزيع المعتمد فقط.';
    else {
      const sourceRow=rowsCache.find(row=>String(row.uid)===String(data?.fromUid||''));
      const slot=String(data?.fromSlot||'');
      const teacher=rosterTeacher(targetTeacherId);
      if(!sourceRow||!['inv1','inv2'].includes(slot)||String(sourceRow[slot]?.id||'')!==String(data?.teacherId||''))
        issue='تغير موقع بطاقة اللجنة؛ حدّث المصفوفة ثم أعد السحب.';
      else if(!teacher)issue='المعلم الهدف غير موجود في دليل المدرسة.';
      else if(dateKey(sourceRow.date)!==dateKey(targetDate)){
        const choices=crossDayEligibleSeats(targetTeacherId,targetDate,data);
        if(!choices.length)issue='لا توجد مقاعد لجنة قابلة للإسناد لهذا المعلم في اليوم الهدف؛ راجع التخصص والتعارضات والأوقات.';
      } else if(String(teacher.id)!==String(sourceRow[slot]?.id||'')){
        const candidate=candidateIssue(teacher,sourceRow,rowsCache,new Set(),slot);
        issue=candidate.startsWith('استثناء إداري:')?'':candidate;
      }
    }
    if(dragValidationCache.size>512)dragValidationCache.clear();
    dragValidationCache.set(cacheKey,issue);
    return issue;
  }
  function moveMatrixCardAcrossDays(data,targetTeacherId,targetUid,targetSlot) {
    if(currentMode()==='edit'){
      notify('تم إيقاف مسار النقل القديم بين خلايا المعلمين مؤقتاً حتى لا يودع مراقبين في الحفظ المؤقت تلقائياً. اختر مقعد لجنة مصدراً ثم بطاقة لجنة هدفاً في المصفوفة.','warning');
      return false;
    }
    const issue=matrixCardDropIssue(data,targetTeacherId,
      rowsCache.find(row=>String(row.uid)===String(targetUid))?.date);
    if(issue){notify(issue,'error');return false;}
    const rows=cloneRows(rowsCache);
    const sourceRow=rows.find(row=>String(row.uid)===String(data?.fromUid||''));
    const targetRow=rows.find(row=>String(row.uid)===String(targetUid||''));
    const sourceSlot=String(data?.fromSlot||''),slot=String(targetSlot||'');
    const teacher=rosterTeacher(targetTeacherId);
    if(!sourceRow||!targetRow||!teacher||!['inv1','inv2'].includes(sourceSlot)||
       !['inv1','inv2'].includes(slot)||dateKey(sourceRow.date)===dateKey(targetRow.date)||
       (slot==='inv2'&&requiredSeats(targetRow)!==2))return false;
    if(String(sourceRow[sourceSlot]?.id||'')!==String(data?.teacherId||''))return false;
    const choices=crossDayEligibleSeats(targetTeacherId,targetRow.date,data);
    if(!choices.some(choice=>choice.uid===String(targetRow.uid)&&choice.slot===slot)){
      notify('تغيرت أهلية المقعد الهدف أو شُغل بعد فتح القائمة؛ اختر مقعداً آخر.','warning');
      return false;
    }
    const previous=clonePerson(sourceRow[sourceSlot]);
    const displaced=clonePerson(targetRow[slot]);
    const targetIssue=candidateIssue(teacher,targetRow,rowsCache,new Set([String(targetRow.uid)]),slot);
    if(targetIssue&&!targetIssue.startsWith('استثناء إداري:')){notify(targetIssue,'error');return false;}
    const before=makeSnapshot(rowsCache);
    sourceRow[sourceSlot]=null;
    markNationalityException(sourceRow);
    setLock(sourceRow.uid,sourceSlot,null,'edit');
    targetRow[slot]=clonePerson(teacher);
    markNationalityException(targetRow);
    setLock(targetRow.uid,slot,teacher,'edit');
    markAdminManualDutyOverride(targetRow,teacher.id,targetIssue);
    if(previous?.id&&String(previous.id)!==String(teacher.id))temporaryHoldIds.add(String(previous.id));
    if(displaced?.id&&String(displaced.id)!==String(teacher.id))temporaryHoldIds.add(String(displaced.id));
    temporaryHoldIds.delete(String(teacher.id));
    if(!refreshManualSameDayOverrides(rows,[previous?.id,displaced?.id,teacher.id].filter(Boolean))){
      restoreMutationState(before);
      notify('رُفض النقل؛ توجد أوقات غير موثوقة أو فترات متداخلة لهذا المعلم في اليوم الهدف.','error');
      return false;
    }
    history.push(before);if(history.length>40)history.shift();
    const sourceLabel=String(sourceRow.committeeLabel||('لجنة '+(sourceRow.committeeNum??'')));
    const targetLabel=String(targetRow.committeeLabel||('لجنة '+(targetRow.committeeNum??'')));
    const actionText='نقل يدوي بين يومين: إخلاء '+sourceLabel+' بتاريخ '+dateKey(sourceRow.date)+
      ' عن '+teacherName(previous)+'، وإسناد '+teacherName(teacher)+' إلى '+targetLabel+
      ' بتاريخ '+dateKey(targetRow.date)+'.'+
      (displaced?.id?' نُقل المراقب السابق '+teacherName(displaced)+' إلى الحفظ المؤقت.':'')+
      ' يجب إعادة إسناد كل من في الحفظ المؤقت قبل الاعتماد. '+
      correctionOverrideAuditSuffix(teacher,targetRow.date)+' '+
      adminManualDutyOverrideAuditSuffix(teacher,targetRow,targetIssue);
    const saved=saveRows(rows,'edit',before,actionText);
    if(!saved){history.pop();restoreMutationState(before);return false;}
    notify('تم النقل بين '+dateKey(sourceRow.date)+' و'+dateKey(targetRow.date)+
      '. أُفرغ المقعد القديم، ووُضع أي مراقب مزاح في الحفظ المؤقت؛ لن يُسمح بالاعتماد حتى إفراغ صندوق الحفظ.','success');
    return true;
  }
  function moveMatrixCardToTeacher(data,targetTeacherId,targetDate) {
    if(currentMode()==='edit'){
      notify('اختر بطاقة لجنة هدفاً محددة بدلاً من خلية المعلم العامة؛ لا يُنقل أي شاغل إلى الحفظ المؤقت دون اختيار صريح.','warning');
      return false;
    }
    const issue=matrixCardDropIssue(data,targetTeacherId,targetDate);
    if(issue){notify(issue,'error');return false;}
    const sourceRow=rowsCache.find(row=>String(row.uid)===String(data?.fromUid||''));
    const slot=String(data?.fromSlot||'');
    const teacher=rosterTeacher(targetTeacherId);
    if(!sourceRow||!teacher||!['inv1','inv2'].includes(slot))return false;
    if(dateKey(sourceRow.date)!==dateKey(targetDate)){
      const choices=crossDayEligibleSeats(targetTeacherId,targetDate,data);
      if(!choices.length){notify('لا يوجد مقعد مؤهل في اليوم الهدف.','warning');return false;}
      showCrossDayTargetPicker(data,targetTeacherId,targetDate,choices);
      return true;
    }
    const previous=clonePerson(sourceRow[slot]);
    if(String(previous?.id||'')===String(teacher.id))return false;
    const before=makeSnapshot(rowsCache);
    const manualIssue=candidateIssue(teacher,sourceRow,rowsCache,new Set([String(sourceRow.uid)]),slot);
    if(manualIssue&&!manualIssue.startsWith('استثناء إداري:')){notify(manualIssue,'error');return false;}
    const rows=cloneRows(rowsCache);
    const targetSource=rows.find(row=>String(row.uid)===String(sourceRow.uid));
    targetSource[slot]=clonePerson(teacher);
    markNationalityException(targetSource);
    setLock(targetSource.uid,slot,teacher,'edit');
    markAdminManualDutyOverride(targetSource,teacher.id,manualIssue);
    if(previous?.id)temporaryHoldIds.add(String(previous.id));
    if(!refreshManualSameDayOverrides(rows,[previous?.id,teacher.id].filter(Boolean))){
      restoreMutationState(before);
      notify('رُفض النقل؛ تعدد اللجان لا يسمح بتداخل الأوقات أو بأوقات غير مؤكدة.','error');
      return false;
    }
    history.push(before);if(history.length>40)history.shift();
    const actionText='نقل '+(targetSource.committeeLabel||targetSource.uid)+' بتاريخ '+dateKey(targetSource.date)+
      ' من '+teacherName(previous)+' إلى '+teacherName(teacher)+' عبر مصفوفة المعلمين. '+
      correctionOverrideAuditSuffix(teacher,targetSource.date)+' '+
      adminManualDutyOverrideAuditSuffix(teacher,targetSource,manualIssue);
    const saved=saveRows(rows,'edit',before,actionText);
    if(!saved){history.pop();restoreMutationState(before);return false;}
    notify('تم نقل '+(targetSource.committeeLabel||'اللجنة')+' إلى '+teacherName(teacher)+
      '؛ حُفظت الحركة في مسودة تعديل المعتمد دون تغيير التوزيع الرسمي.','success');
    return true;
  }
  function freeDayReplacementIsEligible(teacher,date,target,rows,slot,usedIds) {
    const id=String(teacher?.id||''),day=dateKey(date);
    if(!id||usedIds?.has(id))return false;
    // The cover teacher must be entirely free of duties on this date.
    if(assignmentsOnDate(rows,id,day,new Set()).length)return false;
    if(ConstraintValidator.isExcused(teacher,day))return false;
    // Correction release is a cohort rule: never borrow one teacher from a
    // shared subject group, and never edit the cohort's release date here.
    if(ConstraintValidator.isGradingReleaseDay(teacher,day,getReleaseMap()))return false;
    if(floorDuty(teacher,{...target,date:day}))return false;
    if((Array.isArray(state?.floorMonitorAssignments)?state.floorMonitorAssignments:[])
      .some(item=>dateKey(item?.date)===day&&String(item?.teacherId||'')===id))return false;
    if((Array.isArray(state?.reserveTeacherAssignments)?state.reserveTeacherAssignments:[])
      .some(item=>dateKey(item?.date)===day&&String(item?.teacherId||'')===id))return false;
    const specialRecords=[
      ...(window.ExamSpecialCommittee?.getActiveRecords?.()||[]),
      ...(window.ExamSpecialCommittee?.getPrintRecords?.()||[])
    ];
    if(specialRecords.some(item=>dateKey(item?.date)===day&&
      [item?.inv1?.id,item?.inv2?.id,item?.inv1Id,item?.inv2Id]
        .some(value=>String(value||'')===id)))return false;
    if(specialDuties(teacher).some(item=>dateKey(item?.date)===day))return false;
    if(typeof isCoreTeacherUnavailableOnDate==='function'&&isCoreTeacherUnavailableOnDate(teacher,day))return false;
    // Do not accept even an administrator-overridable warning for an automatic
    // cover. Subject, grade, nationality, time and paid-duty rules still apply.
    return candidateIssue(teacher,target,rows,new Set([String(target.uid)]),slot)==='';
  }

  function buildFreeDayPlan(sourceUid,sourceSlot,sourceTeacherId) {
    if(currentMode()!=='edit'||examCloudAccess?.canManage!==true||
       examCloudAccess?.isGeneralAdmin!==true||EXAM_COMMITTEES_VIEWER_MODE===true)
      return {ok:false,reason:'إفراغ اليوم متاح لمدير النظام العام داخل تعديل التوزيع المعتمد فقط.'};
    if(!['inv1','inv2'].includes(String(sourceSlot||'')))
      return {ok:false,reason:'حدد مقعد مراقب صحيحاً أولاً.'};
    const sourceRow=rowsCache.find(row=>String(row.uid)===String(sourceUid||''));
    const sourceTeacher=rosterTeacher(sourceTeacherId);
    if(!sourceRow||!sourceTeacher||String(sourceRow[sourceSlot]?.id||'')!==String(sourceTeacherId||''))
      return {ok:false,reason:'تغير موقع المعلم؛ حدّث التشكيلة ثم حاول مرة أخرى.'};
    const day=dateKey(sourceRow.date);
    const sourceSeats=[];
    rowsCache.forEach(row=>{
      if(dateKey(row.date)!==day)return;
      ['inv1','inv2'].forEach(slot=>{
        if(String(row[slot]?.id||'')===String(sourceTeacherId))
          sourceSeats.push({uid:String(row.uid),slot,row});
      });
    });
    if(!sourceSeats.length)return {ok:false,reason:'لا توجد تكليفات لجان لهذا المعلم في هذا اليوم.'};

    const people=roster(),stats=statsFor(rowsCache);
    const directoryOrder=new Map(people.map((person,index)=>[String(person.id),index]));
    const orderedPeople=people.slice().sort((a,b)=>
      actualHoursForTeacher(a,stats)-actualHoursForTeacher(b,stats)||
      Number(directoryOrder.get(String(a.id))||0)-Number(directoryOrder.get(String(b.id))||0));
    const requests=sourceSeats.map(item=>{
      const candidates=orderedPeople.filter(person=>
        String(person.id)!==String(sourceTeacherId)&&
        freeDayReplacementIsEligible(person,day,item.row,rowsCache,item.slot,new Set()));
      return {...item,candidates};
    }).sort((a,b)=>a.candidates.length-b.candidates.length);
    const blocked=requests.find(item=>!item.candidates.length);
    if(blocked){
      const row=blocked.row;
      return {ok:false,reason:'لم أجد معلماً بديلاً متاحاً بالكامل في '+day+' لتغطية '+
        String(row.committeeLabel||('لجنة رقم '+(row.committeeNum??'')))+' ('+
        (blocked.slot==='inv1'?'المراقب الأول':'المراقب الثاني')+
        '). لم يتغير أي تكليف. راجع المعلمين المفرغين للتصحيح أو أصحاب الاستثناءات.'};
    }
    const chosen=[];
    function search(index,used) {
      if(index>=requests.length)return true;
      const request=requests[index];
      for(const person of request.candidates){
        const id=String(person.id);
        if(used.has(id))continue;
        used.add(id);
        chosen.push({uid:request.uid,slot:request.slot,sourceTeacherId:String(sourceTeacherId),
          teacherId:id,teacherName:teacherName(person),committeeLabel:String(
            request.row.committeeLabel||('لجنة رقم '+(request.row.committeeNum??''))),
          committeeNum:String(request.row.committeeNum??''),subject:String(request.row.subject||''),
          start:String(request.row.start||''),end:String(request.row.end||'')});
        if(search(index+1,used))return true;
        chosen.pop();used.delete(id);
      }
      return false;
    }
    if(!search(0,new Set()))
      return {ok:false,reason:'عدد المعلمين المتاحين لا يكفي لتغطية جميع تكليفات هذا المعلم في اليوم. لم يتغير أي تكليف.'};
    return {ok:true,date:day,sourceUid:String(sourceUid),sourceSlot:String(sourceSlot),
      sourceTeacherId:String(sourceTeacherId),sourceTeacherName:teacherName(sourceTeacher),
      seatCount:sourceSeats.length,assignments:chosen};
  }

  function previewFreeDay(sourceUid,sourceSlot,sourceTeacherId) {
    const plan=buildFreeDayPlan(sourceUid,sourceSlot,sourceTeacherId);
    if(!plan.ok){notify(plan.reason,'warning');return false;}
    pendingFreeDayPlan=plan;
    root?.querySelector('#edm-ie-free-day-confirmation')?.remove();
    const items=plan.assignments.map(item=>
      '<div class="edm-ie-free-day-item"><div><strong>'+esc(item.committeeLabel)+' · '+
      esc(item.slot==='inv1'?'المراقب الأول':'المراقب الثاني')+'</strong><small>'+
      esc(item.subject)+' · '+esc(item.start)+'–'+esc(item.end)+'</small></div>'+
      '<div><strong class="replacement">'+esc(item.teacherName)+'</strong>'+
      '<small>بديل متاح بالكامل في هذا التاريخ</small></div></div>'
    ).join('');
    const markup='<div id="edm-ie-free-day-confirmation" class="edm-ie-free-day-overlay">'+
      '<section class="edm-ie-free-day-dialog" role="dialog" aria-modal="true" aria-labelledby="edm-ie-free-day-title">'+
      '<h3 id="edm-ie-free-day-title">إفراغ '+esc(plan.sourceTeacherName)+' من اللجان</h3>'+
      '<p>التاريخ: <strong>'+esc(plan.date)+'</strong>. سيبحث النظام عن بديل لكل مقعد يشغله هذا المعلم في هذا اليوم.</p>'+
      items+
      '<div class="edm-ie-free-day-safe">البدلاء ليس لديهم لجنة مراقبة أو مراقبة دور أو احتياط أو تصحيح أو استثناء في هذا اليوم. لن يُنقل أي معلم من مجموعة التصحيح، وستبقى مواعيد التصحيح الجماعي والاستثناءات والاختبارات وبقية المقاعد كما هي.</div>'+
      '<div class="edm-ie-free-day-actions"><button type="button" data-editor-free-day-cancel>إلغاء</button>'+
      '<button type="button" class="confirm" data-editor-free-day-confirm>تأكيد الإفراغ وتغطية المقاعد</button></div></section></div>';
    root?.insertAdjacentHTML('beforeend',markup);
    root?.querySelector('[data-editor-free-day-confirm]')?.focus();
    return true;
  }

  async function confirmFreeDay() {
    const plan=pendingFreeDayPlan;
    if(!plan)return false;
    const latest=buildFreeDayPlan(plan.sourceUid,plan.sourceSlot,plan.sourceTeacherId);
    if(!latest.ok){
      pendingFreeDayPlan=null;
      root?.querySelector('#edm-ie-free-day-confirmation')?.remove();
      notify(latest.reason,'warning');
      return false;
    }
    const keyOf=item=>String(item.uid)+'|'+String(item.slot)+'|'+String(item.teacherId);
    const previousKeys=plan.assignments.map(keyOf).sort();
    const latestKeys=latest.assignments.map(keyOf).sort();
    if(previousKeys.length!==latestKeys.length||previousKeys.some((key,index)=>key!==latestKeys[index])){
      pendingFreeDayPlan=null;
      root?.querySelector('#edm-ie-free-day-confirmation')?.remove();
      notify('تغيرت حالة الإتاحة منذ المعاينة؛ راجع البدلاء الجدد قبل التأكيد.','warning');
      previewFreeDay(plan.sourceUid,plan.sourceSlot,plan.sourceTeacherId);
      return false;
    }
    const rows=cloneRows(rowsCache),before=makeSnapshot(rowsCache),changedIds=new Set([plan.sourceTeacherId]);
    for(const item of plan.assignments){
      const row=rows.find(record=>String(record.uid)===String(item.uid));
      const teacher=rosterTeacher(item.teacherId);
      if(!row||String(row.date||'').slice(0,10).replace(/-/g,'/')!==plan.date||
         String(row[item.slot]?.id||'')!==plan.sourceTeacherId||!teacher||
         !freeDayReplacementIsEligible(teacher,plan.date,row,rowsCache,item.slot,changedIds)){
        pendingFreeDayPlan=null;
        root?.querySelector('#edm-ie-free-day-confirmation')?.remove();
        notify('تغيرت أهلية أحد البدلاء؛ أُلغيت العملية دون تعديل. أعد المعاينة.','warning');
        return false;
      }
      row[item.slot]=clonePerson(teacher);
      markNationalityException(row);
      setLock(row.uid,item.slot,teacher,'edit');
      changedIds.add(String(teacher.id));
    }
    if(!refreshManualSameDayOverrides(rows,[...changedIds])){
      pendingFreeDayPlan=null;
      root?.querySelector('#edm-ie-free-day-confirmation')?.remove();
      notify('تعذر تنفيذ الإفراغ؛ فحص أوقات اللجان لم يسمح بالحركة. لم يتغير التوزيع.','error');
      return false;
    }
    const actionText='إفراغ '+plan.sourceTeacherName+' من جميع لجان '+plan.date+
      ' وإسناد '+plan.assignments.map(item=>item.committeeLabel+': '+item.teacherName).join('؛ ')+
      '. لم تُمس مجموعة التصحيح أو الاستثناءات أو الاحتياط أو مراقبو الدور أو مواعيد الاختبارات.';
    history.push(before);if(history.length>40)history.shift();
    pendingFreeDayPlan=null;
    root?.querySelector('#edm-ie-free-day-confirmation')?.remove();
    const saved=saveRows(rows,'edit',before,actionText);
    if(!saved){
      history.pop();restoreMutationState(before);
      notify('تعذر حفظ الإفراغ؛ أُعيدت الحالة السابقة دون تغيير.','error');
      return false;
    }
    const persisted=await saveDraft({atomicAssignmentMovement:true});
    if(!persisted){
      if(examCloudConflict===true){
        state.assignments=cloneRows(before.rows);
        restoreMutationState(before);
        hasUnsavedChanges=false;derivedStateDirty=false;
        history.pop();render();
        notify('رفض الخادم الإفراغ لأن إصدار الكنترول أصبح قديماً؛ أُلغيت الحركة محلياً وبقيت نسخة الاسترداد منفصلة. حدّث المعاينة قبل المحاولة مجدداً.','warning');
        return false;
      }
      notify('تم تجهيز الإفراغ في المسودة، لكن تعذر حفظه سحابياً. بقيت التغييرات ظاهرة في المسودة؛ أعد المحاولة من «حفظ المسودة».','error');
      return false;
    }
    notify('اكتمل إفراغ '+plan.sourceTeacherName+' من '+plan.assignments.length+
      ' مقعد/مقاعد في '+plan.date+' وحُفظت المسودة. لم تتغير بقية التكليفات أو أيام التصحيح الجماعي؛ الاعتماد الرسمي ما زال منفصلاً.','success');
    return true;
  }

  function sendToStorage(uid,slot) {
    const which=currentMode();if(!['proposal','edit'].includes(which))return false;
    const rows=cloneRows(rowsCache),row=rows.find(item=>String(item.uid)===String(uid));
    if(!row?.[slot]?.id)return false;
    if(standaloneCenter()&&!rosterTeacher(row[slot].id)){notify('المراقب الخارجي له مسار مستقل.','warning');return false;}
    const before=makeSnapshot(rowsCache),removed=clonePerson(row[slot]),previousStorageDay=storageDay;
    storageDay=dateKey(row.date);if(standaloneCenter())centerStoragePeriod=String(getExamPeriodId(row));
    row[slot]=null;markNationalityException(row);setLock(row.uid,slot,null,which);
    temporaryHoldIds.add(String(removed.id));
    if(which==='edit'&&!refreshManualSameDayOverrides(rows,[removed.id],true)){
      storageDay=previousStorageDay;restoreMutationState(before);
      notify('تعذر تخزين البطاقة؛ راجع أوقات اللجان اليدوية في هذا اليوم.','error');
      return false;
    }
    history.push(before);if(history.length>40)history.shift();
    const ok=saveRows(rows,which,before,'نقل '+teacherName(removed)+' من '+(row.committeeLabel||row.uid)+' إلى التخزين بتاريخ '+dateKey(row.date)+'.');
    if(!ok){history.pop();storageDay=previousStorageDay;restoreMutationState(before);}
    if(ok)notify('نُقل '+teacherName(removed)+' إلى تخزين يوم '+dayNo(row.date)+'، وأُفرغ المقعد وأُعيد احتساب نصابه.','success');
    return ok;
  }
  function returnToUnassigned(id) {
    const which=currentMode();if(!['proposal','edit'].includes(which))return false;
    const key=String(id||'');if(!temporaryHoldIds.has(key))return false;
    const before=makeSnapshot(rowsCache);
    temporaryHoldIds.delete(key);
    history.push(before);if(history.length>40)history.shift();
    const ok=saveRows(cloneRows(rowsCache),which,before,'إعادة '+teacherName(rosterTeacher(key))+' من الحفظ المؤقت إلى بلا تكليف.');
    if(!ok){history.pop();temporaryHoldIds=new Set(before.holds||[]);return false;}
    notify('أُعيد المعلم إلى صندوق بلا تكليف. لم يُسند إلى أي لجنة.','success');
    return true;
  }
  function syncUndoButtonAvailability() {
    const undoButton=root?.querySelector('[data-editor-undo]');
    if(undoButton)undoButton.disabled=!history.length||
      history[history.length-1]?.undoApplied===true||movementUndoBusy||crossDutyMovementBusy;
  }
  function undo() {
    const which=currentMode();
    if(!history.length||!['proposal','edit'].includes(which))return;
    const previous=history[history.length-1];
    if(which==='edit'&&previous?.undoApplied===true){
      notify('يوجد تراجع محلي بانتظار الحفظ؛ استخدم «حفظ المسودة» قبل طلب تراجع آخر.','warning');
      return false;
    }
    if(which==='edit'&&previous?.kind==='movement-delta'){
      undoMovementCommand(previous);
      return true;
    }
    if(which==='edit'&&previous?.kind==='cross-duty-delta'){
      undoCrossDutyMovement(previous);
      return true;
    }
    history.pop();
    const current=makeSnapshot(rowsCache);
    state.lockedCommittees=JSON.parse(JSON.stringify(previous.locks||{}));
    state.floorMonitorAssignments=JSON.parse(JSON.stringify(previous.floorMonitorAssignments||[]));
    temporaryHoldIds=new Set(previous.holds||[]);
    stagedSeatKeys=new Set(previous.stagedSeats||[]);
    if(previous.audit)state.auditLog=previous.audit.slice();
    if(which==='proposal'&&state.pendingDistributionProposal)state.pendingDistributionProposal.editorManualChanges=(previous.proposalChanges||[]).slice();
    if(standaloneCenter()&&which==='edit'){centerRedo.push(current);centerHistoryReplay=true;}
    let ok;try{ok=saveRows(previous.rows,which,current,'تراجع عن آخر حركة يدوية في المحرر.');}finally{centerHistoryReplay=false;}
    if(!ok&&standaloneCenter()&&which==='edit')centerRedo.pop();
    if(!ok){history.push(previous);restoreMutationState(current);notify('تعذر تنفيذ التراجع؛ بقيت الحركة السابقة كما هي.','error');return false;}
    notify('تم التراجع عن آخر حركة.','success');
    return true;
  }
  function chooseSeat(uid,slot) {
    const row=rowsCache.find(item=>String(item.uid)===String(uid));if(!row?.[slot]?.id)return;
    selected={teacherId:String(row[slot].id),fromUid:String(uid),fromSlot:slot};render();
    notify('تم تحديد '+teacherName(row[slot])+'؛ اختر المقعد الهدف.','info');
  }
  function chooseStorage(id) {
    const teacher=rosterTeacher(id);if(!teacher)return;
    const status=standaloneCenter()?centerPeriodStatus(teacher,storageDay,centerStoragePeriod,rowsCache):dayStatus(teacher,storageDay,rowsCache);
    if(status.type==='busy'&&!(standaloneCenter()&&temporaryHoldIds.has(String(id)))){
      notify('لا يمكن إسناد المعلم في '+dayNo(storageDay)+': '+status.label+'؛ يجب إزالة التكليف الأصلي من إدارته أولاً.','warning');
      return;
    }
    selected={teacherId:String(id),teacher,fromUid:null,fromSlot:null};render();
    notify('تم تحديد '+teacherName(teacher)+' من التخزين؛ اختر المقعد الهدف.','info');
  }
  function dayStatus(teacher,date,rows) {
    const context=activeRenderContext,id=String(teacher?.id||''),day=dateKey(date),cacheKey=id+'|'+day;
    if(context?.rows===rows&&context.statusByTeacherDate.has(cacheKey))return context.statusByTeacherDate.get(cacheKey);
    const dayRows=context?.rows===rows
      ? (context.rowsByDate.get(day)||[])
      : rows.filter(row=>dateKey(row.date)===day);
    let result;
    if(assignmentsOnDate(rows,id,day,new Set()).length)result={type:'busy',label:'مكلف بلجنة'};
    else if(dayRows.some(committee=>ConstraintValidator.isSubjectConflict(teacher,committee)))result={type:'busy',label:'اختبار مادته اليوم'};
    else if(ConstraintValidator.isExcused(teacher,day)){
      // Explicit date exceptions are hard restrictions for every role. They
      // precede the General Admin's narrow operational overrides and match
      // candidateIssue(), which never permits an excused teacher to be assigned.
      result={type:'busy',label:'استثناء/إعفاء — غير متاح للتكليف'};
    }else{
      const correctionDay=ConstraintValidator.isGradingReleaseDay(teacher,day,
        context?.rows===rows?context.releaseMap:getReleaseMap());
      const correctionOverrideAllowed=currentMode()==='edit'&&examCloudAccess?.canManage===true&&
        examCloudAccess?.isGeneralAdmin===true&&EXAM_COMMITTEES_VIEWER_MODE!==true;
      const sample=context?.rows===rows?context.rowsByDate.get(day)?.[0]:rows.find(row=>dateKey(row.date)===day);
      if(correctionDay&&!correctionOverrideAllowed)result={type:'busy',label:'ت — تصحيح'};
      else if(sample&&floorDuty(teacher,sample))result=correctionOverrideAllowed
        ?{type:'available-floor-override',label:'مراقبة الدور — استثناء مدير النظام'}
        :{type:'busy',label:'مراقب دور'};
      else if(hasSpecialDutyOverlapOnDate(teacher,day,rows))result={type:'available-special',label:'لجنة خاصة — راعِ الفترة'};
      else if(correctionDay)result={type:'available-correction',label:'تصحيح (ت) — استثناء مدير النظام'};
      else if(paidElsewhere(rows,id,new Set()))result={type:'available-paid',label:'متاح 9–11 · لديه م مدفوع'};
      else result={type:'available',label:'متاح'};
    }
    if(context?.rows===rows)context.statusByTeacherDate.set(cacheKey,result);
    return result;
  }
  function dropMove(data,uid,slot) {
    if(data?.kind==='storage')move({teacherId:data.teacherId,fromUid:null,fromSlot:null},uid,slot);
    if(data?.kind==='seat')move({teacherId:data.teacherId,fromUid:data.fromUid,fromSlot:data.fromSlot},uid,slot);
  }
  async function startEdit() {
    const api=window.ExamDistributionWorkspace;
    if(!api?.begin){notify('تعذر فتح مساحة تعديل التوزيع المعتمد.','error');return;}
    let ok=false;
    if(api.hasDraft===true) {
      if(api.draftMode==='edit' && typeof api.resume==='function') ok=await api.resume();
      else {
        notify('توجد مسودة توزيع جديد محفوظة. استأنفها أو أكملها أولاً قبل تعديل التشكيلة الرسمية.','warning');
        return;
      }
    } else ok=await api.begin('edit');
    if(ok){
      history=[];selected=null;hasUnsavedChanges=false;derivedStateDirty=false;
      editBaselineViolationCounts=null;
      render();
      editBaselineViolationCounts=countViolations(lastValidatedResult?.violations||[]);
      notify('فُتحت التشكيلة الرسمية في محرر التعديل.','success');
    }
  }
  function prepareDraftSave() {
    if(currentMode()!=='edit')return false;
    if(derivedStateDirty)recomputeDerivedState({skipReleaseOptimization:true});
    // Keep the full validator, but compare its result with the edit-workspace baseline.
    // Existing unrelated violations (for example, another teacher's correction-day
    // record on a different date) must not block this seat-only replacement.
    // Any newly introduced violation still blocks the save, including duplicate counts.
    const fullValidation=validateRows(getRows('edit',getActiveCommittees()),false);
    lastValidatedRows=rowsCache;
    lastValidatedResult=fullValidation;
    derivedStateDirty=false;
    const introduced=editBaselineViolationCounts instanceof Map
      ? introducedViolations(fullValidation.violations,editBaselineViolationCounts)
      : (fullValidation.violations||[]);
    if(introduced.length){
      notify('لم تُحفظ المسودة؛ أحدثت الحركة تعارضاً جديداً: '+
        String(introduced[0]||'راجع صلاحية التوزيع.'), 'error');
      return false;
    }
    return fullValidation;
  }
  function prepareForSave() {
    return prepareDraftSave()!==false;
  }
  let saveAndApproveBusy=false;
  async function saveDraft(options={}) {
    if(currentMode()!=='edit'||!hasUnsavedChanges)return false;
    const api=window.ExamDistributionWorkspace;
    if(typeof api?.saveDraft!=='function'){notify('ميزة حفظ المسودة غير متاحة في هذه النسخة.','error');return false;}
    // The workspace persistence API performs the one authoritative draft
    // validation before writing local or cloud state. Avoid validating the
    // same 72-teacher matrix twice on every explicit save.
    // A failed atomic movement or undo remains in the edit draft with its delta intact.
    // Retry cross-duty changes and applied seat-only undos through the same atomic endpoint;
    // never fall back to save_state or separate the affected assignment records.
    const hasPendingAtomicMovement=history.some(entry=>
      entry?.kind==='cross-duty-delta'||(entry?.kind==='movement-delta'&&entry?.undoApplied===true));
    const atomicAssignmentMovement=options?.atomicAssignmentMovement===true||
      (hasUnsavedChanges&&hasPendingAtomicMovement);
    const ok=await api.saveDraft({atomicAssignmentMovement});
    if(ok){
      hasUnsavedChanges=false;
      // Advance the baseline only after the workspace confirms persistence.
      editBaselineViolationCounts=countViolations(lastValidatedResult?.violations||[]);
      // Preserve only seat-scoped movement deltas across a successful draft save.
      // Legacy full-snapshot undo entries intentionally remain transient.
      history=history.filter(entry=>['movement-delta','cross-duty-delta'].includes(entry?.kind)&&entry?.undoApplied!==true);
      if(standaloneCenter())centerRedo=[];
      render();
      notify('حُفظت المسودة. لم يتغير التوزيع الرسمي؛ الاعتماد منفصل.','success');
    } else {
      const prior=String(byId('toast-container')?.textContent||'');
      if(!prior.includes('لم تُحفظ المسودة؛ كشف الفحص الشامل تعارضاً:'))
        notify('تعذر حفظ المسودة؛ بقيت التغييرات ظاهرة في المحرر ولم يتغير التوزيع الرسمي.','error');
    }
    return ok;
  }
  function centerMoveToReserve(source,reserveId=''){
    if(!source?.fromUid||!isGeneralAdminManualEdit())return false;
    const row=rowsCache.find(item=>String(item.uid)===String(source.fromUid));
    if(!row||String(row[source.fromSlot]?.id||'')!==String(source.teacherId)||!rosterTeacher(source.teacherId))return false;
    if(dateKey(row.date)!==storageDay||String(getExamPeriodId(row))!==centerStoragePeriod){notify('اختر الاحتياط لنفس تاريخ وفترة المقعد أو استخدم سلة الانتظار للنقل البعيد.','warning');return false;}
    if(reserveId){if(String(reserveId)===String(source.teacherId))return false;return applyStandaloneSeatMove({teacherId:String(reserveId)},source.fromUid,source.fromSlot,true);}
    if(!window.confirm('إعادة المعلم إلى الإتاحة وترك مقعد اللجنة شاغراً في المسودة؟ يجب استكمال المقعد المطلوب قبل الاعتماد.'))return false;
    const rows=cloneRows(rowsCache),target=rows.find(item=>String(item.uid)===String(row.uid)),before=makeSnapshot(rowsCache);
    target[source.fromSlot]=null;target[source.fromSlot+'Id']=null;
    if(!refreshManualSameDayOverrides(rows,[source.teacherId],true))return false;
    markNationalityException(target);syncAdminManualDutyOverrides(rows);setLock(target.uid,source.fromSlot,null,'edit');
    history.push(before);if(history.length>40)history.shift();
    if(!saveRows(rows,'edit',before,'إعادة '+teacherName(row[source.fromSlot])+' إلى الإتاحة؛ بقي المقعد شاغراً.')){history.pop();restoreMutationState(before);return false;}
    return true;
  }
  function centerSuggest(uid,slot){
    if(!isGeneralAdminManualEdit())return;
    const row=rowsCache.find(item=>String(item.uid)===uid);if(!row||row[slot]?.id)return;
    const rules=centerRules(),stats=statsFor(rowsCache);
    const candidates=roster().filter(teacher=>rules.eligible(teacher,row)).map(teacher=>({teacher,issue:rules.checkAssignment(teacher,row,slot,rowsCache)})).filter(item=>!item.issue.reason&&!item.issue.warning)
      .sort((a,b)=>actualHoursForTeacher(a.teacher,stats)-actualHoursForTeacher(b.teacher,stats)||teacherName(a.teacher).localeCompare(teacherName(b.teacher),'ar')).slice(0,3);
    if(!candidates.length){notify('لا يوجد معلم مطابق للقيود لهذا المقعد.','warning');return;}
    const dialog=document.createElement('dialog');dialog.className='exam-center-conflicts center-suggestion';
    const title=document.createElement('h2');title.textContent='أفضل المتاحين — '+movementSeatLabel(row,slot);dialog.append(title);
    const list=document.createElement('div');list.className='exam-center-conflict-list';dialog.append(list);
    candidates.forEach(item=>{const button=document.createElement('button');button.type='button';button.textContent=teacherName(item.teacher)+' • '+fmtHours(actualHoursForTeacher(item.teacher,stats))+' س';button.addEventListener('click',()=>{dialog.close();applyStandaloneSeatMove({teacherId:String(item.teacher.id)},uid,slot);});list.append(button);});
    const close=document.createElement('button');close.type='button';close.textContent='إلغاء';close.addEventListener('click',()=>dialog.close());dialog.append(close);dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
  }
  function centerXray(id){
    id=String(id||'');if(!standaloneCenter()||centerXrayId===id)return;
    centerXrayId=id;
    const pillId='exam-center-xray-pill';document.getElementById(pillId)?.remove();
    const nodes=root?.querySelectorAll('[data-center-teacher],[data-editor-teacher]')||[];
    for(const el of nodes){const same=(el.dataset.centerTeacher||el.dataset.editorTeacher)===id;el.classList.toggle('center-xray-match',!!id&&same);el.classList.toggle('center-xray-dim',!!id&&!same);}
    if(!id)return;
    const item=centerStats?.get(id);if(!item)return;
    const all=[...centerStats.values()];const avg=all.length?all.reduce((sum,stat)=>sum+Number(stat.coreHours||0)+Number(stat.paidHours||0),0)/all.length:0;
    const meanCount=all.length?all.reduce((sum,stat)=>sum+(stat.slots?.length||0),0)/all.length:0;
    const pill=document.createElement('div');pill.id=pillId;pill.className='center-xray-pill';pill.textContent=teacherName(item.teacher)+' • '+(item.slots?.length||0)+' تكليف • '+fmtHours(actualHoursForTeacher(item.teacher,centerStats))+' س • متوسط المدرسة '+meanCount.toFixed(1)+' تكليف / '+fmtHours(avg)+' س';document.body.append(pill);
  }
  function centerRedoMove(){
    if(!centerCanBulkEdit()||!centerRedo.length)return false;
    const target=centerRedo.pop(),current=makeSnapshot(rowsCache);
    restoreMutationState(target);history.push(current);centerHistoryReplay=true;
    try{if(!saveRows(target.rows,'edit',current,'إعادة الحركة السابقة')){history.pop();centerRedo.push(target);restoreMutationState(current);return false;}return true;}
    finally{centerHistoryReplay=false;render();}
  }
  function centerToolbar(which){
    const editable=which==='edit', disabled=centerBusy?' disabled':'';
    return (editable?'<button type="button" class="btn" data-center-redo'+(!centerRedo.length?' disabled':'')+'>إعادة</button>':'')+'<button type="button" class="btn" data-center-theme aria-pressed="'+centerDark+'">'+(centerDark?'☀ الوضع الفاتح':'☾ الوضع الداكن')+'</button>'+
      '<button type="button" class="btn" data-center-csv>تصدير Excel (CSV)</button><button type="button" class="btn" data-center-json>حفظ JSON</button>'+
      (editable?'<button type="button" class="btn" data-center-import'+disabled+'>استرجاع JSON</button><input type="file" accept=".json,application/json" data-center-file hidden><button type="button" class="btn" data-center-fill'+disabled+'>املأ الشواغر</button>':'')+
      (which==='official'?'<button type="button" class="btn" data-center-redistribute>وزّع من جديد</button>':'')+
      '<button type="button" class="btn" data-center-print>مركز الطباعة (PDF)</button>';
  }
  function centerRules(){
    const people=rosterMap(),coreIds=new Set(getCoreDistributionTeacherRoster([...people.values()]).map(teacher=>String(teacher.id)));
    return {teacherById:id=>people.get(String(id)),requiredSeats,hours:committeeHours,period:getExamPeriodId,stage:row=>stageName(stageKey(row)),
      eligible:(teacher,row)=>!temporaryHoldIds.has(String(teacher.id))&&(paid(row)||coreIds.has(String(teacher.id))),checkAssignment:centerAssignmentCheck};
  }
  function centerCanBulkEdit(){
    if(!isGeneralAdminManualEdit()||centerBusy)return false;
    if(temporaryHoldIds.size||stagedSeatKeys.size){notify('أعد إسناد عناصر سلة الانتظار قبل تنفيذ عملية جماعية.','warning');return false;}
    return true;
  }
  function applyCenterBulk(plan,label){
    if(!plan.ok||!plan.changes.length){notify(plan.reason||'لا توجد تغييرات قابلة للتطبيق.','info');return false;}
    const rows=cloneRows(plan.rows),before=makeSnapshot(rowsCache),ids=new Set();
    const byUid=new Map(rows.map(row=>[String(row.uid),row]));
    for(const change of plan.changes){if(change.oldId)ids.add(change.oldId);if(change.teacher?.id)ids.add(String(change.teacher.id));}
    if(!refreshManualSameDayOverrides(rows,[...ids])){notify('تعذرت مراجعة أوقات المقاعد؛ لم تُطبّق العملية.','error');return false;}
    // Changes to school records are restricted to the actual assigned seat IDs.
    for(const change of plan.changes){const row=byUid.get(String(change.row.uid));markNationalityException(row);setLock(row.uid,change.slot,change.teacher,'edit');}
    syncAdminManualDutyOverrides(rows);
    history.push(before);if(history.length>40)history.shift();
    if(!saveRows(rows,'edit',before,label+' — '+plan.changes.length+' مقعد')){history.pop();restoreMutationState(before);return false;}
    return true;
  }
  async function centerFill(){
    if(!centerCanBulkEdit())return;
    if(!rowsCache.some(row=>!row.inv1?.id||(requiredSeats(row)===2&&!row.inv2?.id))){notify('جميع المقاعد المطلوبة مكتملة.','info');return;}
    centerBusy=true;render();
    try{
      const snapshot=rowsCache,revision=movementRevision();
      await new Promise(resolve=>setTimeout(resolve,0));
      if(currentMode()!=='edit'||rowsCache!==snapshot||movementRevision()!==revision)return;
      const plan=window.ExamInteractiveCenter.planVacancies(rowsCache,roster(),centerRules());
      if(!plan.changes.length){notify('لم نجد بديلاً مطابقاً للقيود؛ بقيت الشواغر دون تغيير.','warning');return;}
      if(!window.confirm('يمكن ملء '+plan.changes.length+' مقعد دون تغيير أي تكليف موجود.'+(plan.remaining?' سيبقى '+plan.remaining+' شاغراً لعدم توفر بديل مطابق.':'')+' هل تطبّق المقترح على المسودة؟'))return;
      if(applyCenterBulk(plan,'ملء الشواغر'))notify('مُلئ '+plan.changes.length+' مقعد. المتبقي '+plan.remaining+'؛ لم تتغير التشكيلة الرسمية.','success');
    }catch(error){notify('تعذر ملء الشواغر: '+String(error?.message||error),'error');}
    finally{centerBusy=false;render();}
  }
  function centerDownload(name,mime,content){
    const url=URL.createObjectURL(new Blob([content],{type:mime}));
    const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function centerExport(kind){
    if(!standaloneCenter()||!examCloudAccess?.isGeneralAdmin)return;
    const label=currentMode()==='official'?'official':'draft';
    if(!window.confirm('سيُنزّل الملف على هذا الجهاز ويحتوي على تكليفات '+(label==='official'?'التوزيع الرسمي':'المسودة غير المعتمدة')+'. احفظه في مكان آمن.'))return;
    const api=window.ExamInteractiveCenter, rules=centerRules();
    if(kind==='csv'){centerDownload('abudujana-'+label+'-proctors.csv','text/csv;charset=utf-8',api.scheduleCsv(rowsCache,rules));return;}
    if(temporaryHoldIds.size||stagedSeatKeys.size){notify('أعد إسناد عناصر سلة الانتظار قبل حفظ نسخة المقاعد.','warning');return;}
    centerDownload('abudujana-'+label+'-seats.json','application/json',JSON.stringify(api.assignmentBackup(rowsCache,movementRevision(),rules),null,2));
  }
  async function centerRestore(file){
    if(!file||!centerCanBulkEdit())return;
    if(file.size>4*1024*1024){notify('حجم ملف المقاعد أكبر من الحد المسموح.','warning');return;}
    const revision=movementRevision(),snapshot=rowsCache;
    centerBusy=true;
    try{
      const backup=JSON.parse(await file.text());
      if(currentMode()!=='edit'||movementRevision()!==revision||rowsCache!==snapshot){notify('تغيرت المسودة أثناء قراءة الملف؛ أعد المحاولة.','warning');return;}
      const plan=window.ExamInteractiveCenter.restoreSeatBackup(rowsCache,backup,revision,centerRules());
      if(!plan.ok){notify(plan.reason,'error');return;}
      if(!plan.changes.length){notify('نسخة المقاعد مطابقة للمسودة.','info');return;}
      if(window.confirm('استرجاع '+plan.changes.length+' مقعد في المسودة فقط؟ لا تُستبدل الأسماء أو الجداول أو الصلاحيات.'))applyCenterBulk(plan,'استرجاع نسخة المقاعد');
    }catch(error){notify('ملف JSON غير صالح؛ لم تتغير أي تكليفات.','error');}
    finally{centerBusy=false;render();}
  }
  function centerRedistribute(){
    const api=window.ExamDistributionWorkspace;
    if(currentMode()!=='official'||api?.activeMode||api?.hasDraft){notify('أنهِ المسودة المحفوظة أولاً لتجنب فقد التعديلات.','warning');return;}
    if(!window.confirm('فتح مسار التوزيع الجديد المعتمد واحتساب مقترح كامل؟ لن تتغير السجلات الرسمية إلا بعد اعتماد صريح.'))return;
    // Call the real allocation workflow, never implement a parallel allocator for a complete run.
    const button=byId('edm-home-new');if(!button){notify('مسار التوزيع الجديد غير متاح.','error');return;}button.click();
  }
  function strictCenterConflicts(rows) {
    const people=rosterMap(), seen=new Map(), conflicts=[];
    const releaseMap=getReleaseMap();
    for(const row of rows){
      for(const slot of ['inv1','inv2']){
        if(slot==='inv2'&&requiredSeats(row)!==2)continue;
        if(!row[slot]?.id)continue;
        const teacher=people.get(String(row[slot].id));
        const id=String(row[slot].id),date=dateKey(row.date);
        const key=id+'|'+date+'|'+String(getExamPeriodId(row));
        const label=(teacher?teacherName(teacher):teacherName(row[slot]))+' — '+movementSeatLabel(row,slot);
        const add=reason=>conflicts.push({uid:String(row.uid),slot,label,reason});
        if(teacher){
          if(ConstraintValidator.isSubjectConflict(teacher,row))add('تخصص المعلم يتعارض مع مادة الاختبار');
          if(ConstraintValidator.isGradingReleaseDay(teacher,date,releaseMap))add('المعلم مفرّغ للتصحيح');
          if(ConstraintValidator.isExcused(teacher,date))add('المعلم لديه عذر أو إعفاء');
        }
        if(seen.has(key))add('المعلم مكلّف مرتين في الفترة نفسها');
        else seen.set(key,true);
      }
    }
    return conflicts;
  }
  function showCenterConflicts(conflicts){
    const dialog=document.createElement('dialog');dialog.className='exam-center-conflicts';
    const title=document.createElement('h2');title.textContent='تعذر الحفظ — '+conflicts.length+' تعارض';dialog.append(title);
    const list=document.createElement('div');list.className='exam-center-conflict-list';dialog.append(list);
    for(const conflict of conflicts){
      const button=document.createElement('button');button.type='button';button.textContent='✕ '+conflict.label+' — '+conflict.reason;
      button.addEventListener('click',()=>{
        dialog.close();editorView='board';searchQuery='';selected=null;render();
        const seat=[...root.querySelectorAll('[data-editor-drop="true"]')].find(el=>el.dataset.editorUid===conflict.uid&&el.dataset.editorSlot===conflict.slot);
        if(seat){seat.scrollIntoView({block:'center',inline:'center',behavior:'smooth'});seat.classList.add('interactive-blocked');seat.title=conflict.reason;seat.setAttribute('tabindex','-1');seat.focus({preventScroll:true});}
      });list.append(button);
    }
    const close=document.createElement('button');close.type='button';close.textContent='إغلاق';close.addEventListener('click',()=>dialog.close());dialog.append(close);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
  }
  function validateStandaloneApproval(){
    if(!standaloneCenter())return true;
    const conflicts=strictCenterConflicts(getRows('edit',getActiveCommittees()));
    if(conflicts.length){showCenterConflicts(conflicts);return false;}
    return true;
  }
  async function saveAndApprove() {
    if(saveAndApproveBusy)return false;
    const api=window.ExamDistributionWorkspace;
    if(currentMode()!=='edit'||api?.activeMode!=='edit'){
      notify('الحفظ والاعتماد الموحد متاحان داخل تعديل التوزيع المعتمد فقط.','warning');
      return false;
    }
    if(examCloudAccess?.canManage!==true||examCloudAccess?.isGeneralAdmin!==true||
       EXAM_COMMITTEES_VIEWER_MODE===true){
      notify('اعتماد التوزيع بالكامل متاح لمدير النظام العام فقط.','warning');
      return false;
    }
    if(api?.canApproveOfficialEdit!==true){
      notify('الاعتماد الرسمي غير متاح حالياً؛ تحقق من مزامنة الكنترول وصلاحية مدير النظام العام.','warning');
      return false;
    }
    if(temporaryHoldIds.size||stagedSeatKeys.size){
      notify('لا يمكن الاعتماد مع وجود معلمين أو مقاعد لجان في الحفظ المؤقت. أعد إسنادهم أولاً.','error');
      return false;
    }
    if(!validateStandaloneApproval())return false;
    if(!prepareForSave())return false;
    saveAndApproveBusy=true;
    try{
      if(hasUnsavedChanges){
        const saved=await saveDraft();
        if(!saved)return false;
      }
      if(api.activeMode!=='edit'||temporaryHoldIds.size||stagedSeatKeys.size){
        notify('تغيرت حالة المسودة أو صندوق الحفظ أثناء العملية؛ أُوقف الاعتماد لحماية التوزيع.','error');
        return false;
      }
      const result=await api.approve();
      if(result?.ok===true){
        notify('تم حفظ التعديلات واعتماد التوزيع بالكامل بعد التحقق الرسمي.','success');
        return true;
      }
      notify(result?.reason||'لم يكتمل الاعتماد؛ بقي التوزيع الرسمي دون تغيير.','error');
      return false;
    }catch(error){
      notify(error?.message||'تعذر إكمال الحفظ والاعتماد؛ لم نعتبر التوزيع معتمداً.','error');
      return false;
    }finally{
      saveAndApproveBusy=false;
      render();
    }
  }
  function approve(){if(mode==='proposal')byId('edm-proposal-approve')?.click();else if(mode==='edit')byId('exam-workspace-approve-edit')?.click();}
  function activateMatrixTargetCell(matrixCell) {
    if(!matrixCell||!selected||currentMode()!=='edit')return false;
    notify('لإتمام حركة آمنة، اختر بطاقة لجنة هدفاً محددة بدلاً من خلية اليوم العامة. اختر المقعد الفعلي حتى لا يُنقل أي معلم إلى الحفظ المؤقت ضمنياً.','info');
    return true;
  }
  function dutySourceFromButton(button) {
    const kind=String(button?.dataset?.editorDutyType||'');
    const date=dateKey(button?.dataset?.editorDutyDate);
    const periodId=String(button?.dataset?.editorDutyPeriod||'').trim();
    const teacherId=String(button?.dataset?.editorDutyTeacher||'').trim();
    if(!['reserve','floor'].includes(kind)||!date||!periodId||!teacherId)return null;
    if(kind==='reserve')return {
      kind,date,periodId,teacherId,
      manualOnly:false,
      key:date+'|'+periodId+'|'+teacherId
    };
    const subjectKey=String(button?.dataset?.editorDutySubject||'').trim();
    if(!subjectKey)return null;
    return {
      kind,date,periodId,subjectKey,teacherId,
      manualOnly:false,
      key:date+'|'+periodId+'|'+subjectKey+'|'+teacherId
    };
  }
  function activateDutySource(button) {
    if(currentMode()!=='edit')return false;
    const target=dutySourceFromButton(button);
    if(!target)return false;
    if(crossDutyRotationMode)return toggleCrossDutyRotationTask(target);
    if(selected?.fromUid){
      const source={kind:'committee',uid:String(selected.fromUid),slot:String(selected.fromSlot),
        teacherId:String(selected.teacherId||'')};
      selected=null;
      previewCrossDutyMovement(source,target);
      return true;
    }
    if(selectedDutySource){
      if(selectedDutySource.key===target.key&&selectedDutySource.kind===target.kind){
        selectedDutySource=null;render();
        notify('أُلغي تحديد التكليف المستقل.','info');
        return true;
      }
      const source={...selectedDutySource};
      selectedDutySource=null;
      previewCrossDutyMovement(source,target);
      return true;
    }
    selected=null;
    selectedDutySource=target;
    render();
    notify('تم تحديد تكليف '+(target.kind==='reserve'?'الاحتياط':'مراقبة الدور')+
      '. اختر بطاقة لجنة أو تكليفًا مستقلاً آخر لتحديد وجهة النقل.','info');
    return true;
  }

  function activateMatrixCard(matrixCard) {
    if(!matrixCard||editorView!=='matrix'||currentMode()!=='edit')return false;
    const uid=String(matrixCard.dataset.editorUid||'');
    const slot=String(matrixCard.dataset.editorSlot||'');
    const row=rowsCache.find(item=>String(item.uid)===uid);
    const teacher=row?.[slot];
    if(!teacher?.id)return false;
    if(crossDutyRotationMode){
      if(paid(row)||!['grade9','grade10','grade11'].includes(stageKey(row))||
         slot==='inv2'&&requiredSeats(row)!==2){
        notify('التدوير المختلط لا يشمل الصف 12 أو المقاعد غير المطلوبة.','warning');return false;
      }
      return toggleCrossDutyRotationTask({
        kind:'committee',uid,slot,teacherId:String(teacher.id),
        key:'committee|'+uid+'|'+slot,date:dateKey(row.date)
      });
    }
    if(selectedDutySource){
      const source={...selectedDutySource};
      selectedDutySource=null;
      previewCrossDutyMovement(source,{kind:'committee',uid,slot,teacherId:String(teacher.id)});
      return true;
    }
    if(selected){
      if(String(selected.fromUid)===uid&&String(selected.fromSlot)===slot){
        selected=null;
        matrixCard.classList.remove('selected');
        matrixCard.setAttribute('aria-pressed','false');
        notify('أُلغي تحديد بطاقة اللجنة.','info');
        return true;
      }
      if(String(teacher.id)===String(selected.teacherId)){
        selected={teacherId:String(teacher.id),fromUid:uid,fromSlot:slot};
        root?.querySelectorAll('.matrix-task.committee.selected').forEach(item=>{
          item.classList.remove('selected');item.setAttribute('aria-pressed','false');
        });
        matrixCard.classList.add('selected');
        matrixCard.setAttribute('aria-pressed','true');
        notify('تم تحديد بطاقة مصدر جديدة للمعلم نفسه.','info');
        return true;
      }
      if(standaloneCenter()){
        const source={...selected};
        selected=null;
        const ok=applyStandaloneSeatMove(source,uid,slot);
        if(!ok){selected=source;paintStandaloneTargets(selected);}
        return true;
      }
      if(selected.fromUid){
        const source={...selected};
        selected=null;
        const ok=previewCommitteeMovement(source,uid,slot);
        if(!ok)selected=source;
        return true;
      }
      move({...selected},uid,slot);
      return true;
    }
    selected={teacherId:String(teacher.id),fromUid:uid,fromSlot:slot};
    root?.querySelectorAll('.matrix-task.committee.selected').forEach(item=>{
      item.classList.remove('selected');item.setAttribute('aria-pressed','false');
    });
    matrixCard.classList.add('selected');
    matrixCard.setAttribute('aria-pressed','true');
    notify('تم تحديد مقعد المصدر. اختر بطاقة لجنة هدفاً لإظهار SWAP أو MOVE؛ ويمكن تحديد ثلاثة مقاعد أو أكثر للتدوير.','info');
    return true;
  }
  function clickHandler(event) {
    const button=event.target.closest('button');
    if(button){
      if(standaloneCenter()){
        if(button.matches('[data-center-suggest]')){const [uid,slot]=button.dataset.centerSuggest.split('|');centerSuggest(uid,slot);return;}
        if(button.matches('[data-center-period-date]')){storageDay=dateKey(button.dataset.centerPeriodDate);centerStoragePeriod=String(button.dataset.centerPeriodId);render();return;}
        if(button.matches('[data-center-redo]')){centerRedoMove();return;}
        if(button.matches('[data-center-theme]')){centerDark=!centerDark;document.body.classList.toggle('exam-center-dark',centerDark);render();return;}
        if(button.matches('[data-center-csv]')){centerExport('csv');return;}
        if(button.matches('[data-center-json]')){centerExport('json');return;}
        if(button.matches('[data-center-import]')){if(centerCanBulkEdit())root.querySelector('[data-center-file]')?.click();return;}
        if(button.matches('[data-center-fill]')){void centerFill();return;}
        if(button.matches('[data-center-redistribute]')){centerRedistribute();return;}
        if(button.matches('[data-center-print]')){window.ExamOfficialPrintCenter?.openCenter?.();return;}
      }
      if(button.matches('[data-cross-duty-rotation-toggle]')){
        crossDutyRotationMode=!crossDutyRotationMode;
        crossDutyRotationSources=[];selected=null;selectedDutySource=null;rotationSeatIds=[];
        render();
        notify(crossDutyRotationMode
          ?'اختر ثلاث مهام أو أكثر من اللجنة والاحتياط ومراقبة الدور؛ ستظهر معاينة قبل الحفظ.'
          :'أُلغي تحديد مهام التدوير المختلط.','info');
        return;
      }
      if(button.matches('[data-cross-duty-rotation-run]')){previewCrossDutyRotation();return;}
      if(button.matches('[data-cross-duty-rotation-cancel]')){closeCrossDutyRotationDialog();return;}
      if(button.matches('[data-cross-duty-rotation-direction]')){
        compileCrossDutyRotation(String(button.dataset.crossDutyRotationDirection||'forward'));return;
      }
      if(button.matches('[data-cross-duty-rotation-confirm]')){confirmCrossDutyRotation();return;}
      if(button.matches('[data-editor-duty-source]')){activateDutySource(button);return;}
      if(button.matches('[data-cross-duty-cancel]')){closeCrossDutyDialog();render();return;}
      if(button.matches('[data-cross-duty-mode]')){selectCrossDutyMode(String(button.dataset.crossDutyMode||''));return;}
      if(button.matches('[data-cross-duty-displaced]')){selectCrossDutyDisplaced(String(button.dataset.crossDutyDisplaced||''));return;}
      if(button.matches('[data-cross-duty-confirm]')){confirmCrossDutyMovement();return;}
      if(button.matches('[data-eame-cancel]')){closeMovementDialog();render();return;}
      if(button.matches('[data-eame-mode]')){
        const mode=String(button.dataset.eameMode||'');
        if(!pendingMovementIntent)return;
        if(mode==='SWAP'){
          pendingMovementIntent.operationType='SWAP';
          pendingMovementIntent.displacedDestination='';
          pendingMovementCommand=null;
          compilePendingMovement();
          const box=root?.querySelector('#edm-ie-movement-destinations');if(box)box.style.display='none';
        }else if(mode==='MOVE'){
          pendingMovementIntent.operationType='MOVE';
          pendingMovementCommand=null;
          const box=root?.querySelector('#edm-ie-movement-destinations');if(box)box.style.display='block';
          const summary=root?.querySelector('#edm-ie-movement-summary');if(summary)summary.innerHTML='';
          const confirm=root?.querySelector('[data-eame-confirm]');if(confirm)confirm.disabled=true;
        }
        return;
      }
      if(button.matches('[data-eame-displaced]')){
        if(!pendingMovementIntent)return;
        if(pendingMovementIntent.operationType!=='ASSIGN')pendingMovementIntent.operationType='MOVE';
        pendingMovementIntent.displacedDestination=String(button.dataset.eameDisplaced||'');
        compilePendingMovement();return;
      }
      if(button.matches('[data-eame-direction]')){
        selectMovementDirection(button.dataset.eameDirection);return;
      }
      if(button.matches('[data-eame-confirm]')){confirmMovementCommand();return;}
      if(button.matches('[data-editor-rotate-pick]')){
        toggleRotationSeat(button.dataset.editorRotateUid,button.dataset.editorRotateSlot);return;
      }
      if(button.matches('[data-editor-rotate-run]')){previewRotation();return;}
      if(button.matches('[data-editor-free-day]')){
        previewFreeDay(button.dataset.editorFreeDayUid,button.dataset.editorFreeDaySlot,button.dataset.editorFreeDayTeacher);return;
      }
      if(button.matches('[data-editor-free-day-confirm]')){confirmFreeDay();return;}
      if(button.matches('[data-editor-free-day-cancel]')){
        pendingFreeDayPlan=null;root?.querySelector('#edm-ie-free-day-confirmation')?.remove();return;
      }
      if(button.matches('[data-editor-crossday-cancel]')){
        pendingCrossDayMove=null;root?.querySelector('#edm-ie-cross-day-picker')?.remove();return;
      }
      if(button.matches('[data-editor-crossday-seat]')){
        const pending=pendingCrossDayMove;
        const uid=String(button.dataset.editorCrossdayUid||''),slot=String(button.dataset.editorCrossdaySlot||'');
        pendingCrossDayMove=null;root?.querySelector('#edm-ie-cross-day-picker')?.remove();
        if(pending)moveMatrixCardAcrossDays(pending.data,pending.targetTeacherId,uid,slot);
        return;
      }
      if(button.matches('[data-editor-view]')){
        editorView=button.dataset.editorView==='matrix'?'matrix':'board';
        if(editorView!=='matrix'){crossDutyRotationMode=false;crossDutyRotationSources=[];}
        render();return;
      }
      if(button.matches('[data-editor-store]')){const p=button.dataset.editorStore.split('|');sendToStorage(p[0],p[1]);return;}
      if(button.matches('[data-editor-pick-seat]')){const p=button.dataset.editorPickSeat.split('|');if(selected&&['proposal','edit'].includes(currentMode()))move(selected,p[0],p[1]);else chooseSeat(p[0],p[1]);return;}
      if(button.matches('[data-editor-pick-storage]')){if(standaloneCenter()&&selected?.fromUid&&button.closest('[data-editor-pool="unassigned"]'))centerMoveToReserve(selected,button.dataset.editorPickStorage);else chooseStorage(button.dataset.editorPickStorage);return;}
      if(button.matches('[data-editor-undo]')){undo();return;}
      if(button.matches('[data-editor-save-draft]')){saveDraft();return;}
      if(button.matches('[data-editor-save-approve]')){saveAndApprove();return;}
      if(button.matches('[data-editor-unhold]')){returnToUnassigned(button.dataset.editorUnhold);return;}
      if(button.matches('[data-editor-unstage]')){unstageCommitteeSeat(button.dataset.editorUnstage);return;}
      if(button.matches('[data-editor-cancel-proposal]')){const discard=byId('edm-proposal-discard');if(discard&&!discard.disabled)discard.click();else notify('لا يمكن إلغاء المعاينة أثناء الحفظ.','warning');return;}
      if(button.matches('[data-editor-approve]')){approve();return;}
      if(button.matches('[data-editor-start-edit]')){startEdit();return;}
      if(button.matches('[data-editor-filter]')){storageFilter=button.dataset.editorFilter;render();return;}
    }
    if(editorView==='matrix'&&currentMode()==='edit'){
      const matrixCard=event.target.closest('[data-editor-matrix-select="true"]');
      const matrixCell=event.target.closest('[data-editor-matrix-drop="true"]');
      if(matrixCard){activateMatrixCard(matrixCard);return;}
      if(matrixCell&&selected){activateMatrixTargetCell(matrixCell);return;}
    }
    // The standalone dock is optional; never pass a boolean into DOM lookup.
    // Preserve the legacy seat-click path when standalone mode is disabled.
    if(standaloneCenter()&&selected?.fromUid){
      const dockPool=event.target.closest('[data-editor-pool]');
      if(dockPool?.dataset.editorPool==='held'){sendToStorage(selected.fromUid,selected.fromSlot);return;}
      if(dockPool?.dataset.editorPool==='unassigned'){centerMoveToReserve(selected,event.target.closest('[data-editor-teacher]')?.dataset.editorTeacher||'');return;}
    }
    const seat=event.target.closest('[data-editor-drop="true"]');
    if(seat&&selected&&['proposal','edit'].includes(currentMode()))move(selected,seat.dataset.editorUid,seat.dataset.editorSlot);
    else if(seat&&standaloneBoard()&&currentMode()==='edit')chooseSeat(seat.dataset.editorUid,seat.dataset.editorSlot);
  }
  function changeHandler(event) {
    if(standaloneCenter()&&event.target.matches('[data-center-storage-period]')){centerStoragePeriod=event.target.value;render();return;}
    if(standaloneCenter()&&event.target.matches('[data-center-file]')){const file=event.target.files?.[0];event.target.value='';void centerRestore(file);return;}
    if(event.target.matches('[data-editor-day]')){storageDay=event.target.value;centerStoragePeriod='';render();return;}
    if(event.target.matches('[data-editor-search]')){
      searchQuery=event.target.value;const pos=event.target.selectionStart;render();
      const input=root?.querySelector('[data-editor-search]');input?.focus();input?.setSelectionRange(pos,pos);
    }
  }
  function dragStart(event) {
    if(handledDragStartEvents.has(event))return;
    handledDragStartEvents.add(event);
    if(event.type==='dragstart'&&pointerDragState)pointerDragState.nativeStarted=true;
    dragValidationCache.clear();
    const correction=event.target.closest('[data-editor-drag="correction"]');
    const staged=event.target.closest('[data-editor-drag="staged-seat"]');
    const seat=event.target.closest('[data-editor-drag="seat"]');
    const storage=event.target.closest('[data-editor-drag="storage"]');
    if(!correction&&!staged&&!seat&&!storage)return;
    if(correction){
      if(currentMode()!=='edit')return;
      dragPayload={kind:'correction',releaseKey:String(correction.dataset.editorCorrectionKey||''),
        sourceDate:String(correction.dataset.editorSourceDate||''),teacherId:String(correction.dataset.editorTeacher||'')};
    } else if(staged){
      dragPayload={kind:'staged-seat',fromUid:String(staged.dataset.editorUid||''),fromSlot:String(staged.dataset.editorSlot||'')};
    } else if(seat){
      const uid=seat.dataset.editorUid,slot=seat.dataset.editorSlot,row=rowsCache.find(item=>String(item.uid)===String(uid));
      dragPayload={kind:'seat',teacherId:String(row?.[slot]?.id||''),fromUid:uid,fromSlot:slot};
    } else dragPayload={kind:'storage',teacherId:String(storage.dataset.editorTeacher||''),fromHeld:storage.dataset.editorHeld==='true'};
    if(event.type==='dragstart'&&standaloneCenter()&&['seat','storage'].includes(dragPayload?.kind))paintStandaloneTargets(dragPayload);
    const serialized=JSON.stringify(dragPayload);
    // Isolate MIME writes: one unsupported custom type must not prevent the
    // standard text payload from being available to the drop handler.
    try{event.dataTransfer.setData('application/json',serialized);}catch(_){}
    try{event.dataTransfer.setData('text/plain',serialized);}catch(_){}
    try{event.dataTransfer.effectAllowed='move';}catch(_){}
  }
  function clearPointerDragState() {
    if(pointerDragState?.source)pointerDragState.source.classList.remove('pointer-dragging');
    if(pointerDragState?.lastTarget){
      try{dragLeave({target:pointerDragState.lastTarget,relatedTarget:null});}catch(_){}
    }
    pointerDragState=null;
    dragValidationCache.clear();
  }
  function pointerDragStart(event) {
    if(pointerDragState||event.isPrimary===false||
       (event.pointerType==='mouse'&&event.button!==0))return;
    const panel=refreshLiveEditorRoot();
    const target=event.target?.nodeType===1?event.target:event.target?.parentElement;
    const source=target?.closest?.('[data-editor-drag]');
    if(!panel||!source||!panel.contains(source))return;
    const synthetic={
      type:'pointerdragstart',
      target:source,
      dataTransfer:{
        setData(){},
        effectAllowed:'move'
      }
    };
    dragStart(synthetic);
    if(!dragPayload)return;
    pointerDragState={
      pointerId:event.pointerId,
      source,
      startX:Number(event.clientX)||0,
      startY:Number(event.clientY)||0,
      moved:false,
      nativeStarted:false,
      lastTarget:null
    };
  }
  function pointerDragMove(event) {
    const current=pointerDragState;
    if(!current||current.pointerId!==event.pointerId||current.nativeStarted)return;
    const dx=(Number(event.clientX)||0)-current.startX;
    const dy=(Number(event.clientY)||0)-current.startY;
    const target=document.elementFromPoint(Number(event.clientX)||0,Number(event.clientY)||0)||
      (event.target?.nodeType===1?event.target:event.target?.parentElement);
    const leftSource=!!target&&!current.source.contains(target);
    if(!current.moved&&Math.hypot(dx,dy)<6&&!leftSource)return;
    if(!current.moved&&standaloneCenter()&&['seat','storage'].includes(dragPayload?.kind))paintStandaloneTargets(dragPayload);
    current.moved=true;
    event.preventDefault?.();
    current.source.classList.add('pointer-dragging');
    if(!target)return;
    if(current.lastTarget&&current.lastTarget!==target){
      try{dragLeave({target:current.lastTarget,relatedTarget:target});}catch(_){}
    }
    current.lastTarget=target;
    dragOver({
      target,clientX:event.clientX,clientY:event.clientY,
      dataTransfer:{dropEffect:'move'},
      preventDefault(){},
      relatedTarget:null
    });
  }
  function pointerDragEnd(event,cancelled=false) {
    const current=pointerDragState;
    if(!current||current.pointerId!==event.pointerId)return;
    const nativeStarted=current.nativeStarted;
    const target=document.elementFromPoint(Number(event.clientX)||0,Number(event.clientY)||0)||
      (event.target?.nodeType===1?event.target:event.target?.parentElement);
    const moved=current.moved||!!(target&&!current.source.contains(target));
    if(!nativeStarted&&moved&&!cancelled&&dragPayload&&target){
      // Reuse the same policy checks, state mutation, rollback and row patching
      // as native drag/drop. Only the event transport differs.
      const syntheticDrop={
        type:'drop',
        target,
        dataTransfer:null,
        preventDefault(){},
        stopPropagation(){},
        stopImmediatePropagation(){}
      };
      clearPointerDragState();
      void drop(syntheticDrop);
      return;
    }
    if(!nativeStarted)dragPayload=null;
    clearPointerDragState();
    if(!nativeStarted&&standaloneCenter())paintStandaloneTargets(selected);
  }
  function correctionMoveIssue(data,targetDate) {
    const date=dateKey(targetDate);
    const cacheKey=['correction',String(data?.releaseKey||''),String(data?.teacherId||''),
      dateKey(data?.sourceDate),date].join('|');
    if(dragValidationCache.has(cacheKey))return dragValidationCache.get(cacheKey);
    let issue='';
    if(currentMode()!=='edit')issue='نقل يوم التصحيح متاح في تعديل التوزيع المعتمد فقط.';
    else {
      const row=(state.gradingReleaseSchedule||[]).find(item=>String(item.key)===String(data?.releaseKey||''));
      const teacher=rosterTeacher(data?.teacherId);
      if(!row||row.status!=='released')issue='بطاقة التصحيح لم تعد فعّالة؛ حدّث المصفوفة ثم أعد المحاولة.';
      else if(row.policyLocked===true)issue='هذا الموعد مثبت ولا يمكن نقله يدوياً.';
      else if(!teacher)issue='المعلم غير موجود في دليل المدرسة.';
      else if(!date)issue='حدد تاريخاً صحيحاً لنقل التصحيح.';
      else if(date!==dateKey(data?.sourceDate)){
        const workingDayOffset=typeof getSchoolWorkingDayOffset==='function'
          ?getSchoolWorkingDayOffset(String(row.examDate||''),date):null;
        if(workingDayOffset===null||workingDayOffset<3){
          const minimum=typeof getSchoolWorkingDayDate==='function'
            ?getSchoolWorkingDayDate(String(row.examDate||''),3).replace(/-/g,'/'):'';
          issue='يجب مرور ثلاثة أيام عمل كاملة بعد الاختبار المؤهل؛ أقرب تاريخ مسموح هو '+(minimum||'غير محدد')+'.';
        } else if(assignmentsOnDate(rowsCache,teacher.id,date,new Set()).length)
          issue='لا يمكن نقل التصحيح إلى هذا اليوم؛ لدى المعلم تكليف لجنة مراقبة.';
        else if(floorDuty(teacher,{date}))
          issue='لا يمكن نقل التصحيح إلى هذا اليوم؛ لدى المعلم مراقبة دور.';
        else if(specialDuty(teacher,{date}))
          issue='لا يمكن نقل التصحيح إلى هذا اليوم؛ لدى المعلم لجنة خاصة أو لقاء.';
      }
    }
    if(dragValidationCache.size>512)dragValidationCache.clear();
    dragValidationCache.set(cacheKey,issue);
    return issue;
  }
  function centerAutoScroll(event){
    if(!standaloneCenter()||!dragPayload||!Number.isFinite(event.clientX)||!Number.isFinite(event.clientY))return;
    const el=root?.querySelector('.edm-ie-board-wrap');if(!el)return;
    const rect=el.getBoundingClientRect(),x=event.clientX,y=event.clientY,edge=45;
    if(x<rect.left-edge||x>rect.right+edge||y<rect.top-edge||y>rect.bottom+edge)return;
    const axis=(p,min,max)=>p<min+edge?-Math.min(24,Math.ceil((min+edge-p)/3)):p>max-edge?Math.min(24,Math.ceil((p-max+edge)/3)):0;
    const dx=axis(x,rect.left,rect.right),dy=axis(y,rect.top,rect.bottom);
    if(dx||dy)el.scrollBy({left:dx,top:dy,behavior:'instant'});
  }
  function dragOver(event) {
    // Resolve only the relevant target for this card type. dragover fires
    // repeatedly while the pointer moves; walking five selector chains for
    // every event made large teacher matrices feel heavy.
    const mode=currentMode();
    const editable=mode==='proposal'||mode==='edit';
    const kind=dragPayload?.kind;
    const target=event.target;
    centerAutoScroll(event);
    const actualSeat=standaloneCenter()&&target.closest('[data-editor-drop="true"]');
    if(actualSeat&&mode==='edit'&&['seat','storage'].includes(kind)){
      event.preventDefault();
      const blocked=actualSeat.classList.contains('interactive-blocked');
      actualSeat.classList.toggle('drop-active',!blocked);
      if(event.dataTransfer)event.dataTransfer.dropEffect=blocked?'none':'move';
      return;
    }

    if(editable&&kind==='storage'&&dragPayload.fromHeld){
      const pool=target.closest('[data-editor-pool]');
      if(pool?.dataset.editorPool==='unassigned'){
        event.preventDefault();pool.classList.add('drop-active');
        if(event.dataTransfer)event.dataTransfer.dropEffect='move';
        return;
      }
    }
    if(editable&&kind==='seat'){
      const pool=target.closest('[data-editor-pool]');
      if(standaloneCenter()&&mode==='edit'&&pool?.dataset.editorPool==='unassigned'){event.preventDefault();pool.classList.add('drop-active');if(event.dataTransfer)event.dataTransfer.dropEffect='move';return;}
      if(pool?.dataset.editorPool==='held'){
        event.preventDefault();pool.classList.add('drop-active');
        if(event.dataTransfer)event.dataTransfer.dropEffect='move';
        return;
      }
      const staging=target.closest('[data-editor-staging-drop]');
      if(staging){
        event.preventDefault();staging.classList.add('drop-active');
        if(event.dataTransfer)event.dataTransfer.dropEffect='move';
        return;
      }
    }
    if(editable&&(kind==='staged-seat'||(mode==='edit'&&kind==='seat'))){
      const matrixCell=target.closest('[data-editor-matrix-drop="true"]');
      if(matrixCell){
        event.preventDefault();
        if(kind==='staged-seat'){
          const teacherId=String(matrixCell.dataset.editorTargetTeacher||'');
          const targetDate=String(matrixCell.dataset.editorTargetDate||'');
          const issue=stagedSeatDropIssue(dragPayload,teacherId,targetDate);
          matrixCell.classList.toggle('matrix-drop-blocked',!!issue);
          matrixCell.classList.toggle('matrix-drop-ready',!issue);
          if(issue)matrixCell.setAttribute('title',issue);
          else matrixCell.removeAttribute('title');
          if(event.dataTransfer)event.dataTransfer.dropEffect=issue?'none':'move';
        }else{
          const issue=matrixCardDropIssue(dragPayload,
            String(matrixCell.dataset.editorTargetTeacher||''),
            String(matrixCell.dataset.editorTargetDate||''));
          matrixCell.classList.toggle('matrix-drop-blocked',!!issue);
          matrixCell.classList.toggle('matrix-drop-ready',!issue);
          if(issue)matrixCell.setAttribute('title',issue);
          else matrixCell.removeAttribute('title');
          if(event.dataTransfer)event.dataTransfer.dropEffect=issue?'none':'move';
        }
        return;
      }
    }
    if(mode==='edit'&&kind==='correction'){
      const correctionTarget=target.closest('[data-editor-correction-drop="true"]');
      if(correctionTarget&&
         String(correctionTarget.dataset.editorTargetTeacher||'')===String(dragPayload.teacherId||'')){
        event.preventDefault();
        const issue=correctionMoveIssue(dragPayload,String(correctionTarget.dataset.editorTargetDate||''));
        correctionTarget.classList.toggle('correction-drop-active',!issue);
        correctionTarget.classList.toggle('correction-drop-blocked',!!issue);
        if(issue)correctionTarget.setAttribute('title',issue);
        else correctionTarget.removeAttribute('title');
        if(event.dataTransfer)event.dataTransfer.dropEffect=issue?'none':'move';
        return;
      }
    }
    const seat=target.closest('[data-editor-drop="true"]');
    if(seat&&editable){
      event.preventDefault();
      if(standaloneBoard()&&seat.classList.contains('interactive-blocked')){
        if(event.dataTransfer)event.dataTransfer.dropEffect='none';
        return;
      }
      seat.classList.add('drop-active');
      if(event.dataTransfer)event.dataTransfer.dropEffect='move';
    }
  }
  function dragLeave(event) {
    const storage=event.target.closest('[data-editor-storage-drop]');
    if(storage&&!storage.contains(event.relatedTarget))storage.classList.remove('drop-active');
    const pool=event.target.closest('[data-editor-pool]');
    if(pool&&!pool.contains(event.relatedTarget))pool.classList.remove('drop-active');
    const seat=event.target.closest('[data-editor-drop="true"]');
    if(seat&&!seat.contains(event.relatedTarget))seat.classList.remove('drop-active');
    const correctionTarget=event.target.closest('[data-editor-correction-drop="true"]');
    if(correctionTarget&&!correctionTarget.contains(event.relatedTarget)){
      correctionTarget.classList.remove('correction-drop-active','correction-drop-blocked');
      correctionTarget.removeAttribute('title');
    }
    const staging=event.target.closest('[data-editor-staging-drop]');
    if(staging&&!staging.contains(event.relatedTarget))staging.classList.remove('drop-active');
    const matrixCell=event.target.closest('[data-editor-matrix-drop="true"]');
    if(matrixCell&&!matrixCell.contains(event.relatedTarget)){
      matrixCell.classList.remove('matrix-drop-ready','matrix-drop-blocked');
      matrixCell.removeAttribute('title');
    }
  }
  async function drop(event) {
    let data=dragPayload;
    try{
      const serialized=event.dataTransfer?.getData('application/json')||
        event.dataTransfer?.getData('text/plain')||'';
      if(serialized)data=JSON.parse(serialized)||data;
    }catch(_){}
    // Hover checks are cached for smooth pointer movement, but the final drop
    // always revalidates against the latest rows and policy state.
    dragValidationCache.clear();
    const correctionTarget=event.target.closest('[data-editor-correction-drop="true"]');
    if(data?.kind==='correction'&&correctionTarget&&currentMode()==='edit'&&
       String(correctionTarget.dataset.editorTargetTeacher||'')===String(data.teacherId||'')){
      event.preventDefault();correctionTarget.classList.remove('correction-drop-active');
      const targetDate=String(correctionTarget.dataset.editorTargetDate||'');
      const issue=correctionMoveIssue(data,targetDate);
      correctionTarget.classList.remove('correction-drop-active','correction-drop-blocked');
      correctionTarget.removeAttribute('title');
      dragPayload=null;
      if(issue){notify(issue,'warning');return;}
      if(!data.releaseKey||!targetDate||targetDate===data.sourceDate)return;
      const api=window.ExamDistributionManagerAPI;
      if(typeof api?.moveCorrectionReleaseDate!=='function'){
        notify('تعذر نقل التصحيح؛ مسار الحفظ الآمن غير متاح في هذه النسخة.','error');
        return;
      }
      try{
        const saved=await api.moveCorrectionReleaseDate(data.releaseKey,targetDate);
        render();
        notify(saved?'تم نقل يوم التصحيح وحفظه في مسودة التعديل.':'لم يتم نقل التصحيح؛ راجع صلاحية الصف والمادة وحالة الحفظ السحابي.',saved?'success':'error');
      }catch(error){
        render();
        notify(error?.message||'تعذر نقل يوم التصحيح وحفظه.','error');
      }
      return;
    }
    const staging=event.target.closest('[data-editor-staging-drop]');
    if(data?.kind==='seat'&&staging&&['edit','proposal'].includes(currentMode())){
      event.preventDefault();staging.classList.remove('drop-active');
      stageCommitteeSeat(data);dragPayload=null;return;
    }
    const directSeat=standaloneCenter()&&event.target.closest('[data-editor-drop="true"]');
    if(directSeat&&currentMode()==='edit'&&['seat','storage'].includes(data?.kind)){
      event.preventDefault();directSeat.classList.remove('drop-active');
      dropMove(data,directSeat.dataset.editorUid,directSeat.dataset.editorSlot);dragPayload=null;paintStandaloneTargets(selected);return;
    }
    const matrixCell=event.target.closest('[data-editor-matrix-drop="true"]');
    if(data?.kind==='staged-seat'&&matrixCell&&['edit','proposal'].includes(currentMode())){
      event.preventDefault();
      matrixCell.classList.remove('matrix-drop-ready','matrix-drop-blocked');
      matrixCell.removeAttribute('title');
      assignStagedSeatToTeacher(data,
        String(matrixCell.dataset.editorTargetTeacher||''),
        String(matrixCell.dataset.editorTargetDate||''));
      dragPayload=null;return;
    }
    if(data?.kind==='seat'&&matrixCell&&currentMode()==='edit'){
      event.preventDefault();
      matrixCell.classList.remove('matrix-drop-ready','matrix-drop-blocked');
      matrixCell.removeAttribute('title');
      if(standaloneCenter()){notify('اختر بطاقة لجنة محددة أو مقعداً شاغراً في عرض اللجان.','info');dragPayload=null;return;}
      moveMatrixCardToTeacher(data,
        String(matrixCell.dataset.editorTargetTeacher||''),
        String(matrixCell.dataset.editorTargetDate||''));
      dragPayload=null;
      return;
    }
    const pool=event.target.closest('[data-editor-pool]');
    if(pool?.dataset.editorPool==='unassigned'&&data?.kind==='storage'&&data.fromHeld){
      event.preventDefault();pool.classList.remove('drop-active');returnToUnassigned(data.teacherId);dragPayload=null;return;
    }
    if(standaloneCenter()&&pool?.dataset.editorPool==='unassigned'&&data?.kind==='seat'){event.preventDefault();pool.classList.remove('drop-active');centerMoveToReserve(data,event.target.closest('[data-editor-teacher]')?.dataset.editorTeacher||'');dragPayload=null;paintStandaloneTargets(selected);return;}
    if(pool?.dataset.editorPool==='held'&&data?.kind==='seat'){
      event.preventDefault();pool.classList.remove('drop-active');
      sendToStorage(data.fromUid,data.fromSlot);dragPayload=null;return;
    }
    const seat=event.target.closest('[data-editor-drop="true"]');if(!seat)return;
    event.preventDefault();seat.classList.remove('drop-active');
    dropMove(data,seat.dataset.editorUid,seat.dataset.editorSlot);dragPayload=null;
  }
  function bindRootDragDrop(panel) {
    if(!panel||boundDragDropRoots.has(panel))return;
    boundDragDropRoots.add(panel);
    panel.addEventListener('dragstart',dragStart,true);
    panel.addEventListener('dragover',dragOver,true);
    panel.addEventListener('dragleave',dragLeave,true);
    panel.addEventListener('drop',drop,true);
    panel.addEventListener('dragend',()=>{
      dragPayload=null;
      clearPointerDragState();
      dragValidationCache.clear();
      if(standaloneCenter())paintStandaloneTargets(selected);
      panel.querySelectorAll('.drop-active,.matrix-drop-ready,.matrix-drop-blocked,.correction-drop-active,.correction-drop-blocked')
        .forEach(item=>item.classList.remove('drop-active','matrix-drop-ready','matrix-drop-blocked','correction-drop-active','correction-drop-blocked'));
      panel.querySelectorAll('[data-editor-matrix-drop][title]').forEach(item=>item.removeAttribute('title'));
    },true);
  }
  function refreshLiveEditorRoot() {
    const live=byId(ROOT_ID);
    if(live&&live!==root)root=live;
    return root;
  }
  function attach() {
    if(root)return;ensureStyles();ensureRoot();if(!root)return;
    // Capture storage drops at document level before nested scrolling containers
    // or the matrix handlers can consume the event. This keeps large-school
    // seat-to-hold moves deterministic even when the pointer lands on a child.
    document.addEventListener('dragstart',event=>{
      if(handledDragStartEvents.has(event))return;
      const draggable=event.target?.closest?.('[data-editor-drag]');
      if(!draggable||!root?.contains(draggable))return;
      dragStart(event);
    },true);
    // Route drag targets from one delegated document listener. The editor contains
    // nested scroll panes, table cells and a staging well; relying on a bubbling
    // listener on the shell allowed some native drops to be consumed before they
    // reached the editor (especially matrix-to-staging and large held pools).
    document.addEventListener('dragover',event=>{
      const target=event.target?.nodeType===1?event.target:event.target?.parentElement;
      const panel=refreshLiveEditorRoot();
      if(!target||!panel?.contains(target))return;
      dragOver(event);
    },true);
    document.addEventListener('dragleave',event=>{
      const target=event.target?.nodeType===1?event.target:event.target?.parentElement;
      const panel=refreshLiveEditorRoot();
      if(!target||!panel?.contains(target))return;
      dragLeave(event);
    },true);
    document.addEventListener('drop',event=>{
      const target=event.target?.nodeType===1?event.target:event.target?.parentElement;
      const panel=refreshLiveEditorRoot();
      if(!target||!panel?.contains(target))return;
      const kind=dragPayload?.kind;
      const correctionTarget=target.closest('[data-editor-correction-drop="true"]');
      const staging=target.closest('[data-editor-staging-drop]');
      const matrixCell=target.closest('[data-editor-matrix-drop="true"]');
      const pool=target.closest('[data-editor-pool]');
      const seat=target.closest('[data-editor-drop="true"]');
      const editable=['edit','proposal'].includes(currentMode());
      const handled=
        (kind==='correction'&&correctionTarget&&currentMode()==='edit'&&
          String(correctionTarget.dataset.editorTargetTeacher||'')===String(dragPayload?.teacherId||''))||
        (kind==='seat'&&staging&&editable)||
        (kind==='staged-seat'&&matrixCell&&editable)||
        (kind==='seat'&&matrixCell&&currentMode()==='edit')||
        (kind==='seat'&&pool?.dataset.editorPool==='held'&&editable)||
        (standaloneCenter()&&kind==='seat'&&pool?.dataset.editorPool==='unassigned'&&currentMode()==='edit')||
        (kind==='storage'&&dragPayload?.fromHeld&&pool?.dataset.editorPool==='unassigned'&&editable)||
        ((kind==='seat'||kind==='storage')&&seat&&editable);
      if(!handled)return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      drop(event);
    },true);
    document.addEventListener('pointerdown',event=>{
      const target=event.target?.nodeType===1?event.target:event.target?.parentElement;
      const panel=refreshLiveEditorRoot();
      if(!target||!panel?.contains(target))return;
      pointerDragStart(event);
    },true);
    document.addEventListener('pointermove',event=>{
      if(!pointerDragState||pointerDragState.pointerId!==event.pointerId)return;
      pointerDragMove(event);
    },{capture:true,passive:false});
    document.addEventListener('pointerup',event=>pointerDragEnd(event,false),true);
    document.addEventListener('pointercancel',event=>pointerDragEnd(event,true),true);
    root.addEventListener('click',clickHandler);
    root.addEventListener('pointerover',event=>{if(!standaloneCenter()||selected||dragPayload)return;const el=event.target.closest('[data-center-teacher],[data-editor-teacher]');centerXray(el?.dataset.centerTeacher||el?.dataset.editorTeacher||'');});
    root.addEventListener('pointerleave',()=>centerXray(''));
    root.addEventListener('dragstart',()=>centerXray(''),true);
    root.addEventListener('input',event=>{
      if(!event.target.matches('[data-editor-search]'))return;
      searchQuery=event.target.value;
      const pos=event.target.selectionStart;
      render();
      const input=root?.querySelector('[data-editor-search]');
      input?.focus();
      input?.setSelectionRange(pos,pos);
    });
    root.addEventListener('change',changeHandler);
    document.addEventListener('keydown',event=>{
      if(!standaloneCenter()||!root||event.defaultPrevented||document.querySelector('dialog[open]'))return;
      const typing=event.target?.matches?.('input,textarea,select,[contenteditable=true]');
      if(event.key==='Escape'&&selected){event.preventDefault();event.stopPropagation();selected=null;render();return;}
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();if(currentMode()==='edit')saveAndApprove();return;}
      if(typing)return;
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'){event.preventDefault();if(event.shiftKey)centerRedoMove();else undo();return;}
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='y'){event.preventDefault();centerRedoMove();return;}
      if(event.key==='/'){event.preventDefault();root.querySelector('[data-editor-search]')?.focus();}
    },true);
    root.addEventListener('keydown',event=>{
      const activationKey=event.key==='Enter'||event.key===' ';
      const matrixCard=event.target.closest?.('[data-editor-matrix-select="true"]');
      // Draggable buttons do not consistently receive native Enter/Space
      // activation across browsers. Route keyboard activation through the same
      // delegated click path used by pointer and touch, exactly once.
      if(activationKey&&matrixCard){
        event.preventDefault();
        event.stopPropagation();
        matrixCard.click();
        return;
      }
      if(event.key==='Escape'&&selected&&editorView==='matrix'){
        // Escape cancels the pending matrix move only. Do not let the same key
        // bubble to the manager/document handlers, which would close the editor
        // instead of simply clearing the selected source card.
        event.preventDefault();
        event.stopPropagation();
        selected=null;
        root.querySelectorAll('.matrix-task.committee.selected').forEach(item=>{
          item.classList.remove('selected');item.setAttribute('aria-pressed','false');
        });
        notify('أُلغي تحديد بطاقة اللجنة.','info');
        return;
      }
      const matrixCell=event.target.closest?.('[data-editor-matrix-drop="true"]');
      if(activationKey&&matrixCell){
        event.preventDefault();
        event.stopPropagation();
        if(selected&&editorView==='matrix'&&currentMode()==='edit'){
          activateMatrixTargetCell(matrixCell);
          return;
        }
        matrixCell.click();
      }
    },true);
    bindRootDragDrop(root);
  }
  function patchApis() {
    const api=window.ExamDistributionWorkspace;
    if(api&&!api.__interactiveEditorPatched){
      ['begin','resume','pause','discard'].forEach(name=>{
        const original=api[name];if(typeof original!=='function')return;
        api[name]=async function(...args){const result=await original.apply(this,args);if(result!==false){history=[];centerRedo=[];selected=null;}render();return result;};
      });
      api.__interactiveEditorPatched=true;
    }
    const open=window.openExamDistributionManager;
    if(typeof open==='function'&&!open.__interactiveEditorPatched){
      const wrapped=function(...args){const result=open.apply(this,args);render();return result;};
      wrapped.__interactiveEditorPatched=true;window.openExamDistributionManager=wrapped;
    }
    const refresh=window.refreshExamDistributionManager;
    if(typeof refresh==='function'&&!refresh.__interactiveEditorPatched){
      const wrapped=function(...args){const result=refresh.apply(this,args);render();return result;};
      wrapped.__interactiveEditorPatched=true;window.refreshExamDistributionManager=wrapped;
    }
  }
  function init() {
    attach();patchApis();render();
    window.addEventListener('beforeunload',event=>{
      if(!hasUnsavedChanges)return;
      event.preventDefault();
      event.returnValue='';
    });
    const manager=byId('exam-distribution-manager');
    if(manager&&typeof MutationObserver!=='undefined'){
      const observer=new MutationObserver(records=>{
        if(records.some(record=>(record.type==='attributes'&&record.target===manager)||
          (record.type==='childList'&&!record.target.closest?.('#'+ROOT_ID))))render();
      });
      observer.observe(manager,{attributes:true,attributeFilter:['class'],childList:true,subtree:true});
    }
    // begin()/resume() are wrapped above and clear stale editor state only
    // after the workspace transition succeeds. Do not schedule a second delayed
    // reset here: it can erase a fresh teacher selection made immediately after
    // opening or resuming the editor, before the administrator clicks a seat.
    document.addEventListener('click',event=>{
      if(event.target.closest('#exam-workspace-approve-edit')||event.target.closest('#edm-proposal-approve'))
        setTimeout(()=>{
          if(!window.ExamDistributionWorkspace?.activeMode){
            history=[];selected=null;render();
          }
        },600);
    },true);
  }
  window.ExamInteractiveAssignmentEditor={render,prepareForSave,prepareDraftSave,validateStandaloneApproval,getMode:currentMode,
  setView:value=>{editorView=value==='matrix'?'matrix':'board';render();return editorView;},
  getRows:()=>cloneRows(rowsCache),getPersistentState:()=>({temporaryHoldIds:[...temporaryHoldIds],stagedSeatKeys:[...stagedSeatKeys]}),restoreState:value=>{
    temporaryHoldIds=new Set(Array.isArray(value?.temporaryHoldIds)?value.temporaryHoldIds.map(String):[]);
    stagedSeatKeys=new Set((Array.isArray(value?.stagedSeatKeys)?value.stagedSeatKeys:[])
      .map(String).filter(key=>parseSeatKey(key)));
    window.ExamInteractiveAssignmentEditor?.resolveAssignedIndependentDutyHolds?.();
    render();
  },hasStagedSeats:()=>stagedSeatKeys.size>0,getStagedSeatCount:()=>stagedSeatKeys.size,
  resolveAssignedIndependentDutyHolds:ledgers=>{
    const source=ledgers&&typeof ledgers==='object'?ledgers:{
      reserveTeacherAssignments:state.reserveTeacherAssignments||[],
      floorMonitorAssignments:state.floorMonitorAssignments||[]
    };
    const assignedIds=new Set([
      ...(Array.isArray(source.reserveTeacherAssignments)?source.reserveTeacherAssignments:[]),
      ...(Array.isArray(source.floorMonitorAssignments)?source.floorMonitorAssignments:[])
    ].filter(item=>item&&item.manualOnly!==true)
      .map(item=>String(item.teacherId||'').trim())
      .filter(id=>id&&!id.startsWith('manual-')&&!id.startsWith('external:')));
    let changed=false;
    for(const id of [...temporaryHoldIds]){
      if(assignedIds.has(String(id))){temporaryHoldIds.delete(String(id));changed=true;}
    }
    if(changed)render();
    return changed;
  },
  hasTemporaryHeldTeachers:()=>temporaryHoldIds.size>0,getTemporaryHeldTeacherCount:()=>temporaryHoldIds.size,
  resetState:()=>{movementUndoBusy=false;selectedDutySource=null;pendingCrossDutyMovement=null;crossDutyMovementBusy=false;crossDutyRotationMode=false;crossDutyRotationSources=[];pendingCrossDutyRotation=null;temporaryHoldIds.clear();stagedSeatKeys.clear();pendingCrossDayMove=null;pendingFreeDayPlan=null;pendingMovementIntent=null;pendingMovementCommand=null;rotationSeatIds=[];standbyBasicByTeacherDateCache.clear();standbyPlanCacheKey='';standbyPlanCacheValue=null;dragValidationCache.clear();hasUnsavedChanges=false;derivedStateDirty=false;history=[];centerRedo=[];selected=null;render();},get hasUnsavedChanges(){return hasUnsavedChanges;},version:'1.3.0'};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();