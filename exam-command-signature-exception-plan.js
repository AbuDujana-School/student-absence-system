// Pure planning for approval from the daily signature preview. Never saves,
// allocates or mutates the official distribution. The caller must still run
// the existing authoritative approval pipeline and revision-checked write.
(function (root) {
  'use strict';
  const EDITABLE_STAGES = new Set(['grade9', 'grade10', 'grade11', 'grade12']);
  // Grade 12 uses its separate paid-hours allocation and keeps the existing
  // one-duty-per-day rule; only Grades 9–11 may use the explicit non-overlap
  // multi-period exception marker.
  const MULTI_PERIOD_EXCEPTION_STAGES = new Set(['grade9', 'grade10', 'grade11']);
  const seats = ['inv1', 'inv2'];
  const copy = value => JSON.parse(JSON.stringify(value));
  const idOf = person => String(person?.id || '');
  const uidOf = row => String(row?.uid || '');
  const dayOf = row => String(row?.date || '').replace(/-/g, '/');
  const groupKey = (id, row) => JSON.stringify([id, dayOf(row)]);
  const members = row => seats.map(slot => idOf(row[slot])).filter(Boolean);
  const validTime = row => Number.isInteger(row.startMin) && Number.isInteger(row.endMin) &&
    row.startMin >= 0 && row.endMin <= 1440 && row.startMin < row.endMin;
  const reject = reason => ({ok:false, reason});

  // A baseline includes placement and effective seat policy, not just names.
  // In particular, a popup may not assign a teacher to a different exam by
  // cosmetically editing its date, subject, class or period.
  function baseline(row, requiredCount) {
    return {
      uid:uidOf(row), date:dayOf(row), stageId:String(row.stageId || ''),
      committeeNum:String(row.committeeNum ?? ''), subject:String(row.subject || ''),
      periodId:String(row.periodId || ''), startMin:row.startMin, endMin:row.endMin,
      grade:String(row.grade || ''), className:String(row.className || ''),
      requiredCount, inv1Id:idOf(row.inv1), inv2Id:idOf(row.inv2)
    };
  }

  function buildPlan({rows, teachers, changes, expectedVersion, currentVersion,
      requiredCount, approveAdditionalDuty = [], reason} = {}) {
    if (typeof requiredCount !== 'function' ||
        !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 ||
        expectedVersion !== currentVersion)
      return reject('تغير إصدار التوزيع الرسمي؛ حدّث المعاينة قبل الاعتماد.');
    const note = typeof reason === 'string' ? reason.trim() : '';
    if (!note || note.length > 300) return reject('اكتب سبباً واضحاً للتعديل (حتى 300 حرف).');
    if (!Array.isArray(rows) || !Array.isArray(teachers) || !Array.isArray(changes) ||
        !changes.length || !Array.isArray(approveAdditionalDuty))
      return reject('لا توجد حزمة تعديل مكتملة.');
    const rowMap = new Map(rows.map(row => [uidOf(row), row]));
    const roster = new Map(teachers.map(person => [idOf(person), person]));
    if (rowMap.size !== rows.length || rowMap.has('') || roster.size !== teachers.length || roster.has(''))
      return reject('تعذر التحقق من هويات اللجان أو المعلمين.');
    const next = copy(rows);
    const nextMap = new Map(next.map(row => [uidOf(row), row]));
    const affected = new Set(), touched = new Set(), audit = [];
    const explicit = new Map();
    for (const entry of approveAdditionalDuty) {
      if (!entry || !roster.has(String(entry.teacherId || '')) ||
          !/^\d{4}\/\d{2}\/\d{2}$/.test(String(entry.date || '')) ||
          !Array.isArray(entry.committeeUids) || entry.committeeUids.length < 2 ||
          new Set(entry.committeeUids).size !== entry.committeeUids.length)
        return reject('تفاصيل استثناء تعدد الفترات غير مكتملة.');
      const key = JSON.stringify([String(entry.teacherId), entry.date]);
      if (explicit.has(key)) return reject('استثناء تعدد الفترات مكرر.');
      explicit.set(key, new Set(entry.committeeUids.map(String)));
    }
    for (const change of changes) {
      const before = change?.before;
      const uid = String(before?.uid || '');
      const old = rowMap.get(uid), row = nextMap.get(uid);
      if (!old || touched.has(uid) || !EDITABLE_STAGES.has(String(old.stageId)))
        return reject('اللجنة خارج نطاق تعديل اللجان الحالية للصفوف 9–11 أو مكررة.');
      const count = requiredCount(old), current = baseline(old, count);
      if (Object.keys(current).some(key => current[key] !== before[key]))
        return reject('تغيرت اللجنة أو مقاعدها بعد فتح المعاينة.');
      if (![1, 2].includes(count) || !validTime(old))
        return reject('تعذر تحديد عدد المقاعد أو الوقت المعتمد للجنة.');
      const target = change.after;
      if (!target || ![1,2].includes(target.requiredCount) ||
          typeof target.inv1Id !== 'string' || typeof target.inv2Id !== 'string' ||
          !target.inv1Id || (target.requiredCount === 2) !== Boolean(target.inv2Id) ||
          target.inv1Id === target.inv2Id)
        return reject('يجب أن يشغل اللجنة مراقب واحد على الأقل دون مقاعد ناقصة أو مكررة.');
      if (count !== target.requiredCount && change.confirmSeatCount !== true)
        return reject('يتطلب تعديل عدد المراقبين موافقة صريحة لهذه اللجنة.');
      const originalPeople = new Map(seats.map(slot => [idOf(old[slot]), old[slot]]));
      for (const slot of seats) {
        const id = target[slot + 'Id'];
        const person = id ? (roster.get(id) || originalPeople.get(id)) : null;
        if (id && (!person || (!roster.has(id) &&
            (idOf(old[slot]) !== id || person.externalManual !== true))))
          return reject('المراقب غير مرتبط بمعرف صالح في دليل المعلمين.');
        row[slot] = person ? copy(person) : null;
        // A hydrated row can carry compact legacy IDs alongside its objects.
        if (Object.hasOwn(row, slot+'Id')) row[slot+'Id'] = id || null;
        if (Object.hasOwn(row, slot+'Manual')) row[slot+'Manual'] =
          person?.externalManual === true ? copy(person) : null;
      }
      if (current.inv1Id === target.inv1Id && current.inv2Id === target.inv2Id &&
          count === target.requiredCount) return reject('تتضمن الحزمة لجنة دون تغيير.');
      if (count !== target.requiredCount) {
        // No nationality waiver is granted by reducing or expanding a seat.
        row.dashboardManualOverride = {
          requiredMonitorCount:target.requiredCount,
          nationalityOverride:false
        };
      } else if (row.dashboardManualOverride?.nationalityOverride === true &&
          current.inv1Id !== target.inv1Id) {
        row.dashboardManualOverride.nationalityOverride = false;
      }
      touched.add(uid);
      const oldIds = new Set(members(old)), newIds = new Set(members(row));
      for (const id of [...oldIds, ...newIds]) affected.add(groupKey(id, row));
      // Never transfer a personal administrative waiver to a replacement.
      if (Array.isArray(row.adminManualDutyOverrideTeacherIds))
        row.adminManualDutyOverrideTeacherIds = row.adminManualDutyOverrideTeacherIds
          .filter(id => oldIds.has(String(id)) && newIds.has(String(id)));
      audit.push({before:current, after:baseline(row, target.requiredCount)});
    }

    // Index once, across the whole approved schedule, not only displayed sheets.
    // Every row participating in an explicitly approved exception receives the
    // existing marker. Other dates and unrelated teacher markers stay intact.
    const groups = new Map(), previousGroups = new Map();
    for (const row of rows) {
      for (const id of members(row)) {
        const key = groupKey(id,row);
        if (!affected.has(key)) continue;
        const group = previousGroups.get(key) || [];
        group.push(row);
        previousGroups.set(key,group);
      }
    }
    for (const row of next) {
      for (const id of members(row)) {
        const key = groupKey(id, row);
        if (!affected.has(key)) continue;
        const group = groups.get(key) || [];
        group.push(row);
        groups.set(key, group);
      }
      if (Array.isArray(row.manualSameDayAssignmentOverrideTeacherIds)) {
        const kept = row.manualSameDayAssignmentOverrideTeacherIds
          .filter(id => !affected.has(groupKey(String(id), row)));
        if (kept.length !== row.manualSameDayAssignmentOverrideTeacherIds.length)
          row.manualSameDayAssignmentOverrideTeacherIds = kept;
      }
    }
    const usedExplicit = new Set(), markerRows = new Set();
    for (const [key, list] of groups) {
      if (list.length < 2) continue;
      const [id] = JSON.parse(key);
      if (!roster.has(id) || list.some(row => !MULTI_PERIOD_EXCEPTION_STAGES.has(String(row.stageId)) || !validTime(row)) ||
          new Set(list.map(uidOf)).size !== list.length)
        return reject('تعدد التكليفات يتطلب لجاناً مختلفة ضمن النطاق وأوقاتاً معتمدة.');
      const sorted = list.slice().sort((a,b) => a.startMin-b.startMin);
      let end = -1;
      for (const row of sorted) {
        if (row.startMin < end) return reject('تعارض زمني لا يمكن تجاوزه باستثناء.');
        end = row.endMin;
      }
      // Existing accepted group may stay only if membership is unchanged.
      // Any new group must name every committee explicitly.
      const previous = previousGroups.get(key) || [];
      const previousUids = new Set(previous.map(uidOf));
      const alreadyApproved = previous.length === list.length &&
        list.every(row => previousUids.has(uidOf(row))) &&
        previous.every(row => row.manualSameDayAssignmentOverrideTeacherIds?.includes(id));
      const authorized = explicit.get(key);
      if (authorized && (authorized.size !== list.length || !list.every(row => authorized.has(uidOf(row)))))
        return reject('نطاق استثناء تعدد الفترات لا يطابق اللجان الفعلية.');
      if (!alreadyApproved && !authorized)
        return reject('يتطلب تكليف المعلم بأكثر من لجنة في اليوم نفسه استثناءً صريحاً.');
      if (authorized) usedExplicit.add(key);
      for (const row of list) {
        row.manualSameDayAssignmentOverrideTeacherIds = [...new Set([
          ...(row.manualSameDayAssignmentOverrideTeacherIds || []), id
        ])];
        markerRows.add(uidOf(row));
      }
    }
    if (usedExplicit.size !== explicit.size)
      return reject('يوجد استثناء غير مرتبط بتكليف فعلي في الحزمة.');
    return {ok:true, rows:next, beforeVersion:expectedVersion, reason:note,
      changedCommitteeUids:[...touched], exceptionCommitteeUids:[...markerRows], audit};
  }
  // Translate the editable print projection into stable, scoped operations.
  // This first stage intentionally rejects unsupported modifications instead
  // of silently dropping them or using editable labels as database keys.
  function collectExistingCommitteeChanges({originalSheets, editedSheets, officialRows,
      teachers, requiredCount} = {}) {
    if (![originalSheets,editedSheets,officialRows,teachers].every(Array.isArray) ||
        typeof requiredCount !== 'function' || originalSheets.length !== editedSheets.length)
      return reject('حفظ اللجان أو الصفحات المستحدثة يحتاج مسار الاستثناءات المستقل.');
    const known = new Map(officialRows.map(row=>[uidOf(row),row]));
    const roster = new Map(teachers.map(person=>[idOf(person),person]));
    const headerKeys = ['date','scope','periodId','period','title','country','ministry','school','range','term'];
    const rowKeys = ['sourceUid','committeeNum','previewGrade','subject'];
    const identity = (key,name,existing) => {
      if (!key && !name) return '';
      if (typeof key !== 'string' || !key.startsWith('id:')) return null;
      const id = key.slice(3);
      const person = roster.get(id) || existing.find(item=>idOf(item)===id);
      return person && String(person.name || '') === String(name || '') ? id : null;
    };
    const changes = [], seen = new Set();
    for (let i=0;i<originalSheets.length;i++) {
      const before = originalSheets[i], after = editedSheets[i];
      if (!before?.model || !after?.model ||
          headerKeys.some(key=>before[key]!==after[key]) ||
          before.model.day!==after.model.day)
        return reject('تعديلات عنوان الكشف أو التاريخ أو الفترة تبقى للطباعة في هذه المرحلة.');
      // Special-committee rows are intentionally handled by the independent
      // ExamSpecialCommittee planner in the same parent approval transaction.
      // Do not interpret their labels as ordinary committee UIDs here.
      // Reserve and floor-monitor rows are planned by the separate,
      // source-indexed ledger adapter. Do not treat print labels as identities.
      const original = before.model.rows, edited = after.model.rows;
      if (!Array.isArray(original)||!Array.isArray(edited)||original.length!==edited.length)
        return reject('استحداث أو حذف لجنة يحتاج مسار اعتماد اللجان الطارئة.');
      const byUid = new Map(edited.map(row=>[String(row.sourceUid || ''),row]));
      if (byUid.size!==edited.length || byUid.has(''))
        return reject('تعذر تحديد هوية اللجنة من المعاينة؛ افتح كشفاً حديثاً.');
      for (const row of original) {
        const uid = String(row.sourceUid || ''), result = byUid.get(uid), official = known.get(uid);
        if (!uid || seen.has(uid) || !result || !official ||
            rowKeys.some(key=>row[key]!==result[key]))
          return reject('تغير تعريف اللجنة أو تكررت في المعاينة؛ لم نطابق أي اسم بالعنوان.');
        seen.add(uid);
        const oldPeople = [official.inv1,official.inv2].filter(Boolean);
        const oldFirst = identity(row.inv1Key,row.inv1Name,oldPeople);
        const oldSecond = identity(row.inv2Key,row.inv2Name,oldPeople);
        const count = requiredCount(official);
        if (oldFirst!==idOf(official.inv1) || oldSecond!==idOf(official.inv2) ||
            row.requiredMonitorCount!==count)
          return reject('تغيرت أسماء اللجنة الرسمية منذ فتح المعاينة.');
        const first = identity(result.inv1Key,result.inv1Name,oldPeople);
        const second = identity(result.inv2Key,result.inv2Name,oldPeople);
        if (first===null || second===null)
          return reject('لا يمكن اعتماد اسم يدوي دون ربطه بهوية مراقب معتمدة.');
        if (first===oldFirst && second===oldSecond && result.requiredMonitorCount===count) continue;
        changes.push({before:baseline(official,count),
          after:{inv1Id:first,inv2Id:second,requiredCount:result.requiredMonitorCount},
          confirmSeatCount:result.requiredMonitorCount!==count});
      }
    }
    // An empty committee change set is valid here because reserve/floor
    // ledger edits are collected by the companion source-indexed adapter.
    // The authoritative caller must still reject a completely empty package.

    // "Keep the previous duty and add this one" in the preview is an explicit
    // administrative request. Convert it to an exact same-day committee group;
    // the planner and the normal approval validator still reject any overlap.
    const explicitKeys = new Set();
    for (let i=0;i<originalSheets.length;i++) {
      const before = originalSheets[i], after = editedSheets[i];
      for (const result of (after.model.rows || [])) {
        const key = String(result.previewAdditionalDutyKey || '');
        if (!key) continue;
        const slot = key === result.inv1Key ? 'inv1' : key === result.inv2Key ? 'inv2' : '';
        if (!slot) return reject('تعذر مطابقة موافقة تعدد الفترات مع اسم المراقب المحدد.');
        const name = slot === 'inv1' ? result.inv1Name : result.inv2Name;
        const id = identity(key,name,[]);
        if (!id || !roster.has(id)) return reject('استثناء تعدد الفترات يتطلب اختيار معلم مسجل من القائمة.');
        const uid = String(result.sourceUid || '');
        const official = known.get(uid);
        if (!official) return reject('تعذر تحديد اللجنة التي طلبت استثناء تعدد الفترات.');
        explicitKeys.add(JSON.stringify([id,dayOf(official)]));
      }
    }
    const changedByUid = new Map(changes.map(change=>[String(change.before.uid),change.after]));
    const approveAdditionalDuty = [];
    for (const key of explicitKeys) {
      const [teacherId,date] = JSON.parse(key);
      const committeeUids = [];
      for (const official of officialRows) {
        if (dayOf(official) !== date) continue;
        const replacement = changedByUid.get(uidOf(official));
        const inv1Id = replacement ? replacement.inv1Id : idOf(official.inv1);
        const inv2Id = replacement ? replacement.inv2Id : idOf(official.inv2);
        if (inv1Id === teacherId || inv2Id === teacherId) committeeUids.push(uidOf(official));
      }
      const uniqueUids = [...new Set(committeeUids)];
      if (uniqueUids.length < 2)
        return reject('اخترت إبقاء التكليف السابق، لكن لا يوجد تكليف ثانٍ فعلي للمعلم في اليوم نفسه.');
      approveAdditionalDuty.push({teacherId,date,committeeUids:uniqueUids});
    }
    return {ok:true,changes,approveAdditionalDuty};
  }
  const api = Object.freeze({baseline, buildPlan, collectExistingCommitteeChanges});
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ExamSignatureExceptionPlan = api;
})(typeof window === 'undefined' ? globalThis : window);
