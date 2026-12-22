(() => {
  'use strict';

  const SLOTS = new Set(['inv1', 'inv2']);
  const CORE_STAGES = new Set(['grade9', 'grade10', 'grade11']);
  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const teacherId = value => String(value?.id || value?.teacherId || '');
  const slotValue = value => value === null ? null : teacherId(value) || null;
  const seatId = (uid, slot) => {
    const key = String(uid || '').trim();
    const role = String(slot || '');
    if (!key || !SLOTS.has(role)) return '';
    return 'committee-seat:' + encodeURIComponent(key) + ':' + role;
  };
  const stageOf = row => {
    const id = String(row?.stageId || '');
    if (CORE_STAGES.has(id)) return id;
    const grade = String(row?.grade || '');
    if (grade.includes('تاسع')) return 'grade9';
    if (grade.includes('عاشر')) return 'grade10';
    if (grade.includes('حادي')) return 'grade11';
    if (id === 'grade12' || grade.includes('ثاني عشر')) return 'grade12';
    return 'unknown';
  };
  const rowIndex = rows => new Map((Array.isArray(rows) ? rows : [])
    .map(row => [String(row?.uid || ''), row]));
  const seatIndex = rows => {
    const result = new Map();
    (Array.isArray(rows) ? rows : []).forEach(row => {
      if (!row?.uid) return;
      ['inv1', 'inv2'].forEach(slot => {
        const id = seatId(row.uid, slot);
        if (id) result.set(id, { id, uid: String(row.uid), slot, row });
      });
    });
    return result;
  };
  const fixedRow = row => {
    const value = { ...row };
    delete value.inv1;
    delete value.inv2;
    delete value.inv1Id;
    delete value.inv2Id;
    return JSON.stringify(value);
  };
  const operationId = () => 'eame-' + Date.now().toString(36) + '-' +
    Math.random().toString(36).slice(2, 10);

  function buildCommand(type, options, rows, expectedVersion) {
    const kind = String(type || '').toUpperCase();
    const index = seatIndex(rows);
    const pick = id => index.get(String(id || '')) || null;
    let assignments = [];
    let displacedTeacherId = '';
    let heldTeacherIds = [];
    let direction = 'forward';

    if (kind === 'ASSIGN') {
      const target = pick(options?.targetSeatId);
      const assignedTeacherId = String(options?.assignedTeacherId || '');
      if (!target || !assignedTeacherId)
        return { ok: false, reason: 'حدد المعلم والمقعد الهدف أولاً.' };
      const targetTeacherId = slotValue(target.row[target.slot]);
      if (targetTeacherId === assignedTeacherId)
        return { ok: false, reason: 'المعلم المحدد يشغل المقعد بالفعل.' };
      if (targetTeacherId && options?.displacedDestination !== 'temporary-hold')
        return { ok: false, reason: 'المقعد مشغول؛ حدد صراحةً نقل شاغله إلى الحفظ المؤقت.' };
      if (!targetTeacherId && options?.displacedDestination)
        return { ok: false, reason: 'المقعد شاغر ولا يحتاج إلى وجهة للمعلم المزاح.' };
      assignments = [{ seatId: target.id, assignedTeacherId }];
      if (targetTeacherId) {
        displacedTeacherId = targetTeacherId;
        heldTeacherIds = [targetTeacherId];
      }
    } else if (kind === 'SWAP') {
      const a = pick(options?.firstSeatId);
      const b = pick(options?.secondSeatId);
      if (!a || !b || a.id === b.id) return { ok: false, reason: 'حدد مقعدين مختلفين للتبديل.' };
      if (!slotValue(a.row[a.slot]) || !slotValue(b.row[b.slot]))
        return { ok: false, reason: 'SWAP يتطلب مقعدين مشغولين.' };
      assignments = [
        { seatId: a.id, assignedTeacherId: slotValue(b.row[b.slot]) },
        { seatId: b.id, assignedTeacherId: slotValue(a.row[a.slot]) }
      ];
    } else if (kind === 'MOVE') {
      const source = pick(options?.sourceSeatId);
      const target = pick(options?.targetSeatId);
      if (!source || !target || source.id === target.id)
        return { ok: false, reason: 'حدد مقعد مصدر ومقعد هدف مختلفين.' };
      const movingId = slotValue(source.row[source.slot]);
      const targetId = slotValue(target.row[target.slot]);
      if (!movingId) return { ok: false, reason: 'مقعد المصدر لا يشغله معلم.' };
      if (targetId && !['source-seat', 'temporary-hold'].includes(options?.displacedDestination))
        return { ok: false, reason: 'اختر وجهة المعلم الموجود في المقعد الهدف صراحةً.' };
      if (targetId && options.displacedDestination === 'source-seat') {
        assignments = [
          { seatId: source.id, assignedTeacherId: targetId },
          { seatId: target.id, assignedTeacherId: movingId }
        ];
      } else {
        assignments = [
          { seatId: source.id, assignedTeacherId: null },
          { seatId: target.id, assignedTeacherId: movingId }
        ];
        if (targetId && options.displacedDestination === 'temporary-hold') {
          displacedTeacherId = targetId;
          heldTeacherIds = [targetId];
        }
      }
    } else if (kind === 'ROTATE') {
      const ids = Array.isArray(options?.seatIds) ? options.seatIds.map(String) : [];
      if (ids.length < 3 || new Set(ids).size !== ids.length)
        return { ok: false, reason: 'ROTATE يتطلب ثلاثة مقاعد مختلفة على الأقل.' };
      const seats = ids.map(pick);
      if (seats.some(value => !value)) return { ok: false, reason: 'أحد المقاعد المحددة لم يعد موجوداً.' };
      const teachers = seats.map(item => slotValue(item.row[item.slot]));
      if (teachers.some(value => !value) || new Set(teachers).size !== teachers.length)
        return { ok: false, reason: 'ROTATE يتطلب مقعداً مشغولاً بمعلم مختلف في كل موقع.' };
      direction = options?.direction === 'reverse' ? 'reverse' : 'forward';
      assignments = seats.map((item, index) => ({
        seatId: item.id,
        assignedTeacherId: teachers[(index + (direction === 'forward' ? teachers.length - 1 : 1)) % teachers.length]
      }));
    } else {
      return { ok: false, reason: 'نوع حركة غير معروف.' };
    }

    const authorizedSeatIds = assignments.map(item => item.seatId);
    if (new Set(authorizedSeatIds).size !== authorizedSeatIds.length)
      return { ok: false, reason: 'تكرر مقعد داخل نطاق الحركة.' };
    const touched = authorizedSeatIds.map(id => index.get(id));
    if (touched.some(item => !CORE_STAGES.has(stageOf(item.row))))
      return { ok: false, reason: 'الحركة محصورة بلجان الصفوف 9–11؛ الصف 12 خارج هذا النطاق تماماً.' };
    if (!Number.isSafeInteger(Number(expectedVersion)) || Number(expectedVersion) < 0)
      return { ok: false, reason: 'تعذر تحديد إصدار المسودة الذي بُنيت عليه المعاينة.' };

    const before = touched.map(item => ({
      seatId: item.id,
      assignedTeacherId: slotValue(item.row[item.slot])
    }));
    return {
      ok: true,
      command: {
        operationId: operationId(),
        operationType: kind,
        expectedVersion: Number(expectedVersion),
        authorizedSeatIds,
        assignments,
        before,
        displacedTeacherId,
        heldTeacherIds,
        direction,
        sourceSeatId: kind === 'MOVE' ? String(options?.sourceSeatId || '') : '',
        targetSeatId: ['MOVE','ASSIGN'].includes(kind) ? String(options?.targetSeatId || '') : '',
        displacedDestination: ['MOVE','ASSIGN'].includes(kind) ? String(options?.displacedDestination || '') : '',
        assignedTeacherId: kind === 'ASSIGN' ? String(options?.assignedTeacherId || '') : '',
        rotateSeatIds: kind === 'ROTATE' ? (Array.isArray(options?.seatIds) ? options.seatIds.map(String) : []) : []
      }
    };
  }

  function buildUndoCommand(originalCommand, rows, expectedVersion) {
    const allowedTypes = new Set(['ASSIGN', 'SWAP', 'MOVE', 'ROTATE']);
    const ids = Array.isArray(originalCommand?.authorizedSeatIds)
      ? originalCommand.authorizedSeatIds.map(String) : [];
    const originalBefore = Array.isArray(originalCommand?.before) ? originalCommand.before : [];
    const originalAfter = Array.isArray(originalCommand?.assignments) ? originalCommand.assignments : [];
    if (!originalCommand?.operationId || !allowedTypes.has(String(originalCommand.operationType || '').toUpperCase()) ||
        ids.length < 1 || new Set(ids).size !== ids.length ||
        originalBefore.length !== ids.length || originalAfter.length !== ids.length)
      return { ok: false, reason: 'لا توجد حركة أصلية مكتملة يمكن التراجع عنها.' };
    if (!Number.isSafeInteger(Number(expectedVersion)) || Number(expectedVersion) < 0)
      return { ok: false, reason: 'تعذر تحديد إصدار المسودة للتراجع المحدد.' };
    const beforeMap = new Map(originalBefore.map(item =>
      [String(item?.seatId || ''), item?.assignedTeacherId == null ? null : String(item.assignedTeacherId)]));
    const afterMap = new Map(originalAfter.map(item =>
      [String(item?.seatId || ''), item?.assignedTeacherId == null ? null : String(item.assignedTeacherId)]));
    if (beforeMap.size !== ids.length || afterMap.size !== ids.length ||
        ids.some(id => !beforeMap.has(id) || !afterMap.has(id)))
      return { ok: false, reason: 'بيانات الحركة الأصلية لا تطابق المقاعد المصرح بها.' };
    const index = seatIndex(rows);
    const before = [];
    const assignments = [];
    for (const id of ids) {
      const seat = index.get(id);
      if (!seat || !CORE_STAGES.has(stageOf(seat.row)))
        return { ok: false, reason: 'أحد مقاعد الحركة الأصلية لم يعد متاحاً للتراجع.' };
      const currentTeacherId = slotValue(seat.row[seat.slot]);
      if (currentTeacherId !== afterMap.get(id))
        return { ok: false, reason: 'تغير أحد المقاعد المتأثرة بعد الحركة؛ رُفض التراجع حتى لا يمحو تعديلاً أحدث.' };
      before.push({ seatId: id, assignedTeacherId: currentTeacherId });
      assignments.push({ seatId: id, assignedTeacherId: beforeMap.get(id) });
    }
    return {
      ok: true,
      command: {
        operationId: operationId(),
        operationType: 'UNDO',
        expectedVersion: Number(expectedVersion),
        authorizedSeatIds: ids.slice(),
        assignments,
        before,
        undoOf: {
          operationId: String(originalCommand.operationId),
          operationType: String(originalCommand.operationType).toUpperCase(),
          authorizedSeatIds: ids.slice(),
          before: originalBefore.map(item => ({
            seatId: String(item.seatId),
            assignedTeacherId: item.assignedTeacherId == null ? null : String(item.assignedTeacherId)
          })),
          after: originalAfter.map(item => ({
            seatId: String(item.seatId),
            assignedTeacherId: item.assignedTeacherId == null ? null : String(item.assignedTeacherId)
          }))
        },
        heldTeacherIds: []
      }
    };
  }

  function applyCommand(rows, command, teachers) {
    if (!command || !Array.isArray(command.authorizedSeatIds) ||
        !Array.isArray(command.assignments) ||
        command.authorizedSeatIds.length !== command.assignments.length ||
        new Set(command.authorizedSeatIds).size !== command.authorizedSeatIds.length)
      return { ok: false, reason: 'عقد الحركة غير مكتمل أو يحتوي مقاعد مكررة.' };

    const next = (Array.isArray(rows) ? rows : []).map(row => ({
      ...row,
      inv1: row?.inv1 ? { ...row.inv1 } : null,
      inv2: row?.inv2 ? { ...row.inv2 } : null
    }));
    const index = seatIndex(next);
    const initialIndex = seatIndex(rows);
    const teacherIndex = new Map((Array.isArray(teachers) ? teachers : [])
      .filter(item => item?.id).map(item => [String(item.id), item]));
    const authorized = new Set(command.authorizedSeatIds);

    for (const id of command.authorizedSeatIds) {
      if (!initialIndex.has(id) || !index.has(id))
        return { ok: false, reason: 'أحد المقاعد المصرح بها لم يعد موجوداً؛ حدّث المعاينة.' };
      const current = initialIndex.get(id);
      const expected = (command.before || []).find(item => item.seatId === id);
      if (!expected || slotValue(current.row[current.slot]) !== (expected.assignedTeacherId || null))
        return { ok: false, reason: 'تغير شاغل أحد المقاعد بعد المعاينة؛ حدّث المعاينة.' };
      if (!CORE_STAGES.has(stageOf(current.row)))
        return { ok: false, reason: 'رُفضت الحركة لأن أحد المقاعد خارج نطاق 9–11.' };
    }

    const beforeMap = new Map((command.before || []).map(item =>
      [String(item.seatId), item.assignedTeacherId == null ? null : String(item.assignedTeacherId)]));
    const changeMap = new Map(command.assignments.map(item =>
      [String(item.seatId), item.assignedTeacherId == null ? null : String(item.assignedTeacherId)]));
    if (beforeMap.size !== authorized.size || changeMap.size !== authorized.size ||
        [...authorized].some(id => !beforeMap.has(id) || !changeMap.has(id)))
      return { ok: false, reason: 'قائمة المقاعد وقيم ما قبل الحركة لا تطابق النطاق المصرح.' };

    if (command.operationType === 'ASSIGN') {
      const [targetSeatId] = command.authorizedSeatIds;
      const beforeTeacherId = beforeMap.get(targetSeatId);
      const assignedTeacherId = changeMap.get(targetSeatId);
      if (authorized.size !== 1 || !assignedTeacherId ||
          assignedTeacherId === beforeTeacherId ||
          String(command.targetSeatId || '') !== targetSeatId ||
          String(command.assignedTeacherId || '') !== assignedTeacherId)
        return { ok: false, reason: 'تركيبة أمر ASSIGN غير صحيحة.' };
      if (beforeTeacherId) {
        if (command.displacedDestination !== 'temporary-hold' ||
            String(command.displacedTeacherId || '') !== beforeTeacherId ||
            JSON.stringify(command.heldTeacherIds || []) !== JSON.stringify([beforeTeacherId]))
          return { ok: false, reason: 'لم تُحدد وجهة شاغل المقعد المشغول صراحةً.' };
      } else if (command.displacedDestination || command.displacedTeacherId ||
          (command.heldTeacherIds || []).length) {
        return { ok: false, reason: 'تمرير وجهة إزاحة لمقعد شاغر غير صحيح.' };
      }
    } else if (command.operationType === 'SWAP') {
      const [a, b] = command.authorizedSeatIds;
      if (authorized.size !== 2 || !beforeMap.get(a) || !beforeMap.get(b) ||
          changeMap.get(a) !== beforeMap.get(b) || changeMap.get(b) !== beforeMap.get(a))
        return { ok: false, reason: 'تركيبة أمر SWAP غير صحيحة.' };
    } else if (command.operationType === 'MOVE') {
      const source = String(command.sourceSeatId || ''), target = String(command.targetSeatId || '');
      const from = beforeMap.get(source), to = beforeMap.get(target);
      if (authorized.size !== 2 || !authorized.has(source) || !authorized.has(target) || !from)
        return { ok: false, reason: 'تركيبة أمر MOVE غير صحيحة.' };
      if (to && command.displacedDestination === 'source-seat') {
        if (changeMap.get(source) !== to || changeMap.get(target) !== from ||
            (command.heldTeacherIds || []).length)
          return { ok: false, reason: 'وجهة المعلم المزاح لا تطابق أمر MOVE.' };
      } else if (to && command.displacedDestination === 'temporary-hold') {
        if (changeMap.get(source) !== null || changeMap.get(target) !== from ||
            String(command.displacedTeacherId || '') !== to ||
            JSON.stringify(command.heldTeacherIds || []) !== JSON.stringify([to]))
          return { ok: false, reason: 'اختيار الحفظ المؤقت لا يطابق أمر MOVE.' };
      } else if (!to) {
        if (command.displacedDestination || command.displacedTeacherId ||
            (command.heldTeacherIds || []).length ||
            changeMap.get(source) !== null || changeMap.get(target) !== from)
          return { ok: false, reason: 'وجهة النقل إلى المقعد الشاغر غير صحيحة.' };
      } else {
        return { ok: false, reason: 'يجب تحديد وجهة المعلم الموجود في المقعد الهدف.' };
      }
    } else if (command.operationType === 'ROTATE') {
      const ids = Array.isArray(command.rotateSeatIds) ? command.rotateSeatIds.map(String) : [];
      if (ids.length < 3 || ids.length !== authorized.size ||
          ids.some(id => !authorized.has(id)) || new Set(ids).size !== ids.length ||
          ids.some(id => !beforeMap.get(id)))
        return { ok: false, reason: 'تركيبة أمر ROTATE غير صحيحة.' };
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        const expectedIndex = (i + (command.direction === 'reverse' ? 1 : ids.length - 1)) % ids.length;
        if (changeMap.get(id) !== beforeMap.get(ids[expectedIndex]))
          return { ok: false, reason: 'ترتيب ROTATE لا يطابق القيم المحددة قبل الحركة.' };
      }
    } else if (command.operationType === 'UNDO') {
      const undoOf = command.undoOf || {};
      const undoIds = Array.isArray(undoOf.authorizedSeatIds) ? undoOf.authorizedSeatIds.map(String) : [];
      const undoBefore = new Map((undoOf.before || []).map(item =>
        [String(item?.seatId || ''), item?.assignedTeacherId == null ? null : String(item.assignedTeacherId)]));
      const undoAfter = new Map((undoOf.after || []).map(item =>
        [String(item?.seatId || ''), item?.assignedTeacherId == null ? null : String(item.assignedTeacherId)]));
      if (!undoOf.operationId || !new Set(['ASSIGN','SWAP','MOVE','ROTATE']).has(String(undoOf.operationType || '').toUpperCase()) ||
          undoIds.length !== authorized.size || new Set(undoIds).size !== undoIds.length ||
          undoBefore.size !== authorized.size || undoAfter.size !== authorized.size ||
          [...authorized].some(id => !undoIds.includes(id) ||
            beforeMap.get(id) !== undoAfter.get(id) ||
            changeMap.get(id) !== undoBefore.get(id)))
        return { ok: false, reason: 'بيانات التراجع لا تعكس الحركة الأصلية بدقة؛ أُلغيت العملية.' };
    } else {
      return { ok: false, reason: 'نوع حركة غير مدعوم.' };
    }

    for (const change of command.assignments) {
      if (!authorized.has(change?.seatId) || !index.has(change.seatId))
        return { ok: false, reason: 'تحتوي الحركة على مقعد غير مصرح به.' };
      const target = index.get(change.seatId);
      const id = change.assignedTeacherId == null ? '' : String(change.assignedTeacherId);
      const teacher = id ? teacherIndex.get(id) : null;
      if (id && !teacher) return { ok: false, reason: 'المعلم المقترح غير موجود في الدليل.' };
      target.row[target.slot] = teacher ? { ...teacher } : null;
      target.row[target.slot + 'Id'] = id || null;
    }

    const afterIndex = seatIndex(next);
    const actualChanges = [];
    for (const [id, beforeSeat] of initialIndex) {
      const afterSeat = afterIndex.get(id);
      if (!afterSeat) return { ok: false, reason: 'تغير تعريف مقعد أثناء الحركة.' };
      if (fixedRow(beforeSeat.row) !== fixedRow(afterSeat.row))
        return { ok: false, reason: 'حاولت الحركة تعديل بيانات ثابتة للمقعد؛ أُلغيت العملية.' };
      const beforeId = slotValue(beforeSeat.row[beforeSeat.slot]);
      const afterId = slotValue(afterSeat.row[afterSeat.slot]);
      if (beforeId !== afterId) actualChanges.push(id);
    }
    if (actualChanges.length !== authorized.size ||
        actualChanges.some(id => !authorized.has(id)))
      return { ok: false, reason: 'تجاوز فرق الحركة المقاعد المصرح بها؛ أُلغيت العملية قبل الحفظ.' };

    return { ok: true, rows: next, changedSeatIds: actualChanges };
  }

  window.ExamAssignmentMovementEngine = Object.freeze({
    version: '1.0.0',
    seatId,
    buildCommand,
    buildUndoCommand,
    applyCommand,
    stageOf
  });
})();