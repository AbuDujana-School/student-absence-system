(() => {
  'use strict';

  // One view of the existing Exam Control runtime, never a separate data store.
  const route = new URLSearchParams(location.search);
  const standalone = route.get('interactive') === '1';
  const requestType = 'abu-dujana:exam-control-session-request';
  const responseType = 'abu-dujana:exam-control-session-response';
  const channelPrefix = 'abu-dujana:exam-session:';
  const revisionChannel = 'abu-dujana:exam-official-revision-v1';
  const isToken = token => /^[a-f0-9]{64}$/i.test(String(token || ''));
  const canOpen = () => !EXAM_COMMITTEES_VIEWER_MODE && !EXAM_CONTROL_IS_PREVIEW &&
    examCloudAccess?.canManage === true && examCloudAccess?.isGeneralAdmin === true;
  function hasActiveLocalWork() {
    return !!(window.ExamDistributionWorkspace?.activeMode ||
      window.ExamInteractiveAssignmentEditor?.hasUnsavedChanges ||
      examCloudPendingPayload || examCloudSaving || examCloudConflict ||
      examIndependentLedgerSaveInFlight || examIndependentLedgerSavePreparing);
  }
  function open() {
    if (standalone || !canOpen()) return false;
    if (hasActiveLocalWork()) {
      showToast('احفظ المسودة الحالية وأوقف تحريرها قبل فتح مركز التعديل في تبويب آخر؛ لن ننقل تغييرات غير محفوظة بين التبويبات.', 'warning');
      return false;
    }
    const token = examControlSessionTokenCache;
    if (!isToken(token)) {
      showToast('تعذر تأكيد جلسة الكنترول. أعد فتح الكنترول من تطبيق المدرسة.', 'warning');
      return false;
    }
    // Keep the browser gesture synchronous. Never navigate the originating tab.
    const child = window.open('about:blank', '_blank');
    if (!child) {
      showToast('المتصفح منع فتح التبويب الجديد. اسمح بفتح التبويبات لهذا الموقع ثم أعد المحاولة.', 'warning');
      return false;
    }
    let channel = null, expiry = null, consumed = false;
    const cleanup = () => {
      if (expiry !== null) clearTimeout(expiry);
      window.removeEventListener('message', receive);
      try { channel?.close(); } catch (_) {}
    };
    const validRequest = data => data?.type === requestType &&
      /^[a-z0-9-]{8,64}$/i.test(String(data.requestId || ''));
    const respond = (data, send) => {
      if (consumed || !canOpen() || !validRequest(data)) return;
      consumed = true;
      send({type:responseType, requestId:String(data.requestId), token});
      window.removeEventListener('message', receive);
      if (expiry !== null) clearTimeout(expiry);
      expiry = setTimeout(cleanup, 1000);
    };
    function receive(event) {
      if (event.origin !== location.origin || event.source !== child) return;
      respond(event.data, message => child.postMessage(message, location.origin));
    }
    try {
      const target = new URL('./exam-command.html?mode=admin&interactive=1', location.href);
      let stored = '';
      try { stored = sessionStorage.getItem('abuDujana_appSession') || ''; } catch (_) {}
      // Normal same-origin window opening copies sessionStorage. The existing
      // exam handoff protocol also covers storage-restricted in-memory sessions.
      window.addEventListener('message', receive);
      expiry = setTimeout(cleanup, 30000);
      if (stored !== token) {
        if (typeof BroadcastChannel === 'function') {
          try {
            const bytes = new Uint8Array(24);
            crypto.getRandomValues(bytes);
            const id = Array.from(bytes, value => value.toString(16).padStart(2,'0')).join('');
            channel = new BroadcastChannel(channelPrefix + id);
            channel.onmessage = event => respond(event.data, message => channel.postMessage(message));
            target.hash = 'exam-session=' + id;
          } catch (_) {}
        }
      }
      child.location.replace(target.href);
      return true;
    } catch (_) {
      cleanup();
      try { child.close(); } catch (_) {}
      showToast('تعذر فتح مركز التعديل في تبويب مستقل.', 'error');
      return false;
    }
  }
  function refreshEntry() {
    const button = document.getElementById('edm-home-interactive');
    if (!button) return;
    button.classList.toggle('hidden', standalone || !canOpen());
    button.disabled = standalone || !canOpen();
  }
  function enter() {
    if (!standalone || !canOpen()) return false;
    document.body.classList.add('exam-interactive-standalone');
    document.title = 'مركز التعديل التفاعلي — مدرسة أبو دجانة الأنصاري';
    window.ExamInteractiveAssignmentEditor?.setView?.('board');
    window.openExamDistributionManager?.('workspace');
    return true;
  }
  let revisionBus = null;
  function armRevisionBus() {
    if (EXAM_CONTROL_IS_PREVIEW || !examCloudAccess || revisionBus) return;
    try {
      revisionBus = new BroadcastChannel(revisionChannel);
      revisionBus.onmessage = event => {
        const revision = event.data?.revision;
        if (event.data?.type !== 'official-committed' || !Number.isSafeInteger(revision) ||
          revision <= examCloudRevision || !examCloudAccess) return;
        // A message is only an invalidation hint. Fetch through the existing
        // authenticated, conditional state route; never trust peer data.
        lastExamAccessCheckAt = 0;
        if (document.visibilityState !== 'hidden') revalidateExamAccess();
      };
    } catch (_) {}
  }
  function announceOfficialRevision(revision) {
    if (!canOpen() || !Number.isSafeInteger(revision)) return;
    armRevisionBus();
    try { revisionBus?.postMessage({type:'official-committed', revision}); } catch (_) {}
  }
  // Pure grouping of the live expanded committee rows. A varied-class session
  // may contain multiple real records in one cell: preserve each UID, not only
  // the first record. Period identity comes from the existing period resolver.
  function projectCommitteeMatrix(rows, groups, stageOf) {
    const columns = (groups || []).map(group => ({
      key:String(group.key), date:String(group.date), periodId:String(group.periodId),
      label:String(group.label || group.periodId), startMin:Number(group.startMin) || 0
    }));
    const byUid = new Map();
    (groups || []).forEach(group => (group.committees || []).forEach(row => {
      byUid.set(String(row.uid), String(group.key));
    }));
    const rowMap = new Map();
    (rows || []).forEach(row => {
      const stage = String(stageOf(row)), committee = String(row.committeeNum ?? row.uid);
      const key = stage + '|' + committee;
      if (!rowMap.has(key)) rowMap.set(key,{key,stage,committee,label:row.classLabel || '',cells:new Map()});
      const entry = rowMap.get(key), column = byUid.get(String(row.uid));
      if (!column) throw new Error('تعذر ربط أحد مقاعد اللجان بفترته الفعلية.');
      if (!entry.cells.has(column)) entry.cells.set(column,[]);
      entry.cells.get(column).push(row);
    });
    const stageRank = stage => ({grade9:9,grade10:10,grade11:11,grade12:12})[stage] || 99;
    const matrixRows = [...rowMap.values()].sort((a,b) =>
      stageRank(a.stage)-stageRank(b.stage) ||
      a.committee.localeCompare(b.committee,'en',{numeric:true}));
    let previousDate = '', index = -1;
    columns.forEach(column => {
      if (column.date !== previousDate) {
        const gap = previousDate ? (Date.parse(column.date.split('/').join('-')+'T12:00:00Z') -
          Date.parse(previousDate.split('/').join('-')+'T12:00:00Z'))/86400000 : 0;
        column.weekStart = gap > 2;
        previousDate = column.date;
        index++;
      }
      column.alternate = index % 2 === 1;
    });
    return {columns, rows:matrixRows};
  }
  // Build an atomic seat-only preview. Both assignments are evaluated
  // against the proposed end state, never against the old occupied seats.
  function planSeatMove(rows, source, targetUid, targetSlot, rules) {
    const fail = reason => ({ok:false,level:'blocked',reason});
    const slots=['inv1','inv2'];
    if(!source?.teacherId||!slots.includes(targetSlot))return fail('حدد معلماً ومقعداً صالحاً.');
    const target=rows.find(row=>String(row.uid)===String(targetUid));
    const from=source.fromUid?rows.find(row=>String(row.uid)===String(source.fromUid)):null;
    if(!target||(targetSlot==='inv2'&&rules.requiredSeats(target)!==2))return fail('لا يوجد مقعد مطلوب في هذه الفترة.');
    if(source.fromUid&&(!from||!slots.includes(source.fromSlot)||String(from[source.fromSlot]?.id||'')!==String(source.teacherId)))
      return fail('تغيّر مقعد المعلم المصدر؛ أعد تحديده.');
    if(from&&String(from.uid)===String(target.uid)&&source.fromSlot===targetSlot)return fail('هذا هو مقعد المصدر.');
    if(from&&rules.isPaid(from)!==rules.isPaid(target))return fail('تكليفات الصف الثاني عشر المدفوعة مستقلة عن مقاعد الصفوف 9–11.');
    const incoming=rules.teacherById(source.teacherId);
    if(!incoming)return fail('المعلم غير موجود في دليل المدرسة.');
    const outgoing=target[targetSlot];
    if(String(outgoing?.id||'')===String(incoming.id))return fail('المعلم يشغل هذا المقعد بالفعل.');
    const displaced=outgoing?.id?rules.teacherById(outgoing.id):null;
    if(outgoing?.id&&!displaced)return fail('لا يمكن نقل مراقب خارجي خارج مساره المعتمد.');
    const returning=from?displaced:null;
    const next=rows.map(row=>row===target||row===from?{...row}:row);
    const nextTarget=next.find(row=>String(row.uid)===String(targetUid));
    const nextFrom=from?next.find(row=>String(row.uid)===String(from.uid)):null;
    const assign=(row,slot,teacher)=>{
      row[slot]=teacher?{...teacher}:null;
      row[slot+'Id']=teacher?String(teacher.id):null;
    };
    if(nextFrom)assign(nextFrom,source.fromSlot,returning);
    assign(nextTarget,targetSlot,incoming);
    const changes=[{row:nextTarget,slot:targetSlot,teacher:incoming}];
    if(nextFrom)changes.push({row:nextFrom,slot:source.fromSlot,teacher:returning});
    const warnings=[];let replacementTeacherId=null;
    for(const change of changes){
      if(!change.teacher)continue;
      const result=rules.checkAssignment(change.teacher,change.row,change.slot,next);
      if(result?.reason){
        // An occupied destination can be moved across dates even if the returning
        // teacher already works the source period, but only with an eligible
        // substitute and an explicit confirmation. All other hard constraints stay red.
        if(change.row!==nextFrom||result.code!=='duplicate_period'||String(from.date)===String(target.date)||rules.isPaid(from)||!rules.replacementCandidates)return fail(result.reason);
        const displacedId=String(change.teacher.id);let replacement=null;
        for(const candidate of rules.replacementCandidates(nextFrom,next)){
          if(!candidate?.id||[String(incoming.id),displacedId].includes(String(candidate.id)))continue;
          assign(nextFrom,change.slot,candidate);
          const eligibility=rules.checkAssignment(candidate,nextFrom,change.slot,next);
          if(!eligibility?.reason&&!eligibility?.warning){replacement=candidate;break;}
        }
        if(!replacement)return fail(result.reason+' لا يوجد بديل متاح للمقعد الأول.');
        change.teacher=replacement;replacementTeacherId=String(replacement.id);
        warnings.push('سيبقى المعلم الآخر في تكليفه الموجود، ويحلّ '+String(replacement.name||replacement.id)+' من الاحتياط في مقعد المصدر بعد التأكيد.');
      }
      if(result?.warning){change.warning=result.warning;warnings.push(result.warning);}
    }
    if(!nextFrom&&outgoing?.id)warnings.push('سينتقل شاغل المقعد الحالي إلى سلة الانتظار بعد التأكيد.');
    if(nextFrom&&!returning)warnings.push('سيبقى مقعد المصدر شاغراً حتى إسناد مراقب بديل.');
    const extra=rules.warnings?.(changes,next,rows)||[];
    const reasons=[...new Set([...warnings,...extra])];
    return {ok:true,level:reasons.length?'warning':'safe',reason:reasons.join(' • ')||'تبديل آمن بلا تعارض',rows:next,changes,replacementTeacherId,heldTeacherId:!from&&outgoing?.id?String(outgoing.id):null};
  }
  // Pure exports contain seat identities, not a replacement copy of school policy.
  const requiredSlots=(row,rules)=>rules.requiredSeats(row)===2?['inv1','inv2']:['inv1'];
  const seatId=(row,slot)=>String(Object.prototype.hasOwnProperty.call(row,slot)?row[slot]?.id||'':row[slot+'Id']||'');
  function rowIdentity(row,rules){return [String(row.uid),String(row.date),String(row.stageId||''),String(row.subject||''),String(row.startMin??''),String(row.endMin??''),String(row.committeeNum??''),rules.requiredSeats(row)];}
  function assignmentBackup(rows,revision,rules){
    return {format:'abudujana-exam-center-seat-backup',version:1,revision,rows:rows.map(row=>({identity:rowIdentity(row,rules),inv1:seatId(row,'inv1'),inv2:rules.requiredSeats(row)===2?seatId(row,'inv2'):''}))};
  }
  function restoreSeatBackup(rows,backup,revision,rules){
    const fail=reason=>({ok:false,reason});
    if(backup?.format!=='abudujana-exam-center-seat-backup'||backup.version!==1||backup.revision!==revision||!Array.isArray(backup.rows)||backup.rows.length!==rows.length)
      return fail('النسخة غير مطابقة لإصدار التوزيع الحالي أو ليست نسخة مقاعد صالحة.');
    const saved=new Map();
    for(const item of backup.rows){
      if(!Array.isArray(item?.identity)||typeof item.inv1!=='string'||typeof item.inv2!=='string'||saved.has(item.identity[0]))return fail('نسخة المقاعد غير صالحة أو مكررة.');
      saved.set(item.identity[0],item);
    }
    const next=rows.map(row=>({...row})),changes=[];
    for(const row of next){
      const item=saved.get(String(row.uid));
      if(!item||JSON.stringify(item.identity)!==JSON.stringify(rowIdentity(row,rules)))return fail('تغير جدول الاختبارات أو عدد المقاعد؛ لم تُسترجع النسخة.');
      if(rules.requiredSeats(row)!==2&&item.inv2)return fail('النسخة تحتوي مقعداً غير مطلوب.');
      for(const slot of requiredSlots(row,rules)){
        const old=seatId(row,slot),id=item[slot];if(old===id)continue;
        if(old&&!rules.teacherById(old))return fail('لا يمكن تعديل تكليف مراقب خارجي من ملف المقاعد.');
        const teacher=id?rules.teacherById(id):null;
        if(id&&!teacher)return fail('يوجد معرف معلم غير معروف في النسخة.');
        row[slot]=teacher?{...teacher}:null;row[slot+'Id']=id||null;
        changes.push({row,slot,teacher,oldId:old});
      }
    }
    for(const change of changes){
      if(!change.teacher)continue;
      const issue=rules.checkAssignment(change.teacher,change.row,change.slot,next);
      if(issue?.reason||issue?.warning)return fail(issue.reason||issue.warning);
    }
    return {ok:true,rows:next,changes};
  }
  function planVacancies(rows,teachers,rules){
    const next=rows.map(row=>({...row})),changes=[],load=new Map(),assigned=new Map();
    const remember=(row,id)=>{load.set(id,(load.get(id)||0)+(Number(rules.hours(row))||0));if(!assigned.has(id))assigned.set(id,[]);assigned.get(id).push(row);};
    for(const row of next)for(const slot of requiredSlots(row,rules)){
      const id=seatId(row,slot);if(id)remember(row,id);
    }
    for(const row of next)for(const slot of requiredSlots(row,rules)){
      if(seatId(row,slot))continue;
      const candidates=teachers.filter(teacher=>teacher?.id&&rules.eligible(teacher,row)).map(teacher=>{
        const id=String(teacher.id);let score=(load.get(id)||0)*100;
        for(const other of assigned.get(id)||[]){
          if(String(other.date)===String(row.date))score+=25;
          if(String(other.stageId)===String(row.stageId)&&String(other.committeeNum)===String(row.committeeNum))score+=10;
        }
        return {teacher,score};
      }).sort((a,b)=>a.score-b.score||String(a.teacher.id).localeCompare(String(b.teacher.id)));
      for(const {teacher} of candidates){
        const issue=rules.checkAssignment(teacher,row,slot,next);
        if(issue?.reason||issue?.warning)continue;
        row[slot]={...teacher};row[slot+'Id']=String(teacher.id);remember(row,String(teacher.id));
        changes.push({row,slot,teacher,oldId:''});break;
      }
    }
    const remaining=next.reduce((n,row)=>n+requiredSlots(row,rules).filter(slot=>!seatId(row,slot)).length,0);
    return {ok:true,rows:next,changes,remaining};
  }
  function csvCell(value){
    let input=String(value??'');
    // Prevent spreadsheet formulas, including ones preceded by whitespace.
    if(/^[\s\u0000-\u001f]*[=+@-]/.test(input)||/^[\t\r\n]/.test(input))input="'"+input;
    return '"'+input.replace(/"/g,'""')+'"';
  }
  function scheduleCsv(rows,rules){
    const header=['التاريخ','الفترة','اللجنة','الصف','المادة','البداية','النهاية','المراقب الأول','المراقب الثاني'];
    const values=rows.map(row=>[row.date,rules.period(row),row.committeeLabel||row.committeeNum,rules.stage(row),row.subject,row.start,row.end,row.inv1?.name||row.inv1?.id||'',rules.requiredSeats(row)===2?(row.inv2?.name||row.inv2?.id||''):'']);
    return '\ufeff'+[header,...values].map(line=>line.map(csvCell).join(',')).join('\r\n');
  }
  window.ExamInteractiveCenter = Object.freeze({
    isStandalone:() => standalone, open, enter, refreshEntry, armRevisionBus,
    announceOfficialRevision, projectCommitteeMatrix, planSeatMove, planVacancies, assignmentBackup, restoreSeatBackup, scheduleCsv
  });
  document.getElementById('edm-home-interactive')?.addEventListener('click', open);
})();
