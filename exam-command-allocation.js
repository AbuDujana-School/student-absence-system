// =========================================================================
// MODULE 6: Deterministic Multi-Strategy Allocation Engine
// =========================================================================
const AllocationEngine = {
  runStrategy(baseCommittees, allTeachers, releaseMap, sortMode) {
    const committees = baseCommittees.map(c => ({ ...c, inv1: null, inv2: null }));
    const teacherMap = {};
    allTeachers.forEach(t => {
      teacherMap[t.id] = { ...t, hours: 0, daysSet: new Set(), maxDayIdx: -1, afternoonCount: 0, slots: [] };
    });

    const isAfternoon = c => c.startMin >= 600;
    const activeDates = [...new Set(baseCommittees.map(c => c.date))].sort();
    const totalWorkHours = baseCommittees.reduce((sum, c) => sum + (Number(c.hours) || 0) * 2, 0);
    const averageWorkHours = allTeachers.length ? totalWorkHours / allTeachers.length : 0;
    const hasSameDay = (tm, c) => tm.daysSet.has(c.date);
    const hasOverlap = (tm, c) => tm.slots.some(s => s.date === c.date && Math.max(s.startMin, c.startMin) < Math.min(s.endMin, c.endMin));

    function assignSlot(t, c, role) {
      if (role === 1) c.inv1 = { ...t };
      else c.inv2 = { ...t };
      const tm = teacherMap[t.id];
      tm.hours += c.hours;
      tm.daysSet.add(c.date);
      tm.maxDayIdx = Math.max(tm.maxDayIdx, activeDates.indexOf(c.date));
      if (isAfternoon(c)) tm.afternoonCount++;
      tm.slots.push(c);
    }

    // Completed exam days are frozen independently from a user's manual committee lock.
    // Their previously assigned invigilators are pre-applied so completed workload
    // remains part of fairness calculations exactly once during every recalculation.
    const frozenDates = new Set((state.temporalFrozenDates || []).map(value => String(value || '').replace(/-/g, '/')));
    const isTemporallyFrozen = committee => frozenDates.has(String(committee.date || '').replace(/-/g, '/'));
    const isMonitorSeatPinned = (committee, role) => {
      if (isTemporallyFrozen(committee)) return true;
      const lock = state.lockedCommittees[committee.uid];
      if (!lock) return false;
      const pinnedId = role === 'inv1' ? lock.inv1Id : lock.inv2Id;
      return !!pinnedId && committee[role]?.id === pinnedId;
    };
    const previousAssignments = new Map((state.assignments || []).map(item => [item.uid, item]));
    const tById = Object.fromEntries(allTeachers.map(t => [t.id, t]));
    const invalidPinnedCommittee = committees.find(committee => {
      const manualLock = state.lockedCommittees[committee.uid];
      const previous = isTemporallyFrozen(committee) ? previousAssignments.get(committee.uid) : null;
      const frozenIds = previous ? {
        inv1Id: previous.inv1?.id || null,
        inv2Id: previous.inv2?.id || null
      } : null;
      if (isTemporallyFrozen(committee) && (!frozenIds?.inv1Id || !frozenIds?.inv2Id)) return true;
      // A manual committee lock may intentionally pin only one monitor seat.
      // The unpinned seat remains available to the deterministic allocator.
      if (manualLock && !manualLock.inv1Id && !manualLock.inv2Id) return true;
      if (manualLock &&
          ((manualLock.inv1Id && !tById[manualLock.inv1Id]) ||
           (manualLock.inv2Id && !tById[manualLock.inv2Id]) ||
           (manualLock.inv1Id && manualLock.inv1Id === manualLock.inv2Id))) return true;
      if (manualLock && frozenIds &&
          ((manualLock.inv1Id && manualLock.inv1Id !== frozenIds.inv1Id) ||
           (manualLock.inv2Id && manualLock.inv2Id !== frozenIds.inv2Id))) return true;
      // A completed day always reuses both frozen monitor IDs, even when the
      // prior manual lock intentionally pinned only one seat.
      const pin = frozenIds || manualLock;
      return !!(pin && ((pin.inv1Id && !tById[pin.inv1Id]) || (pin.inv2Id && !tById[pin.inv2Id])));
    });
    if (invalidPinnedCommittee) {
      const invalidLock = state.lockedCommittees[invalidPinnedCommittee.uid];
      const duplicateManualMonitor = !!(invalidLock?.inv1Id && invalidLock.inv1Id === invalidLock.inv2Id);
      return {
        ok: false,
        error: duplicateManualMonitor
          ? `تكرار نفس المعلم في التثبيت اليدوي للجنة ${invalidPinnedCommittee.committeeLabel}.`
          : isTemporallyFrozen(invalidPinnedCommittee)
            ? `تعذر تجميد ${invalidPinnedCommittee.committeeLabel}: تكليف اليوم المنجز غير مكتمل أو أن أحد مراقبيه لم يعد موجوداً في الدليل. لن يُعاد توزيع هذا اليوم تلقائياً.`
            : `تعذر احترام التثبيت اليدوي للجنة ${invalidPinnedCommittee.committeeLabel}: أحد المراقبين المثبتين غير موجود في قائمة المعلمين.`
      };
    }
    committees.forEach(committee => {
      const manualLock = state.lockedCommittees[committee.uid];
      const previous = isTemporallyFrozen(committee) ? previousAssignments.get(committee.uid) : null;
      const pin = previous ? {
        inv1Id: previous.inv1?.id || null,
        inv2Id: previous.inv2?.id || null
      } : manualLock;
      if (pin?.inv1Id) assignSlot(tById[pin.inv1Id], committee, 1);
      if (pin?.inv2Id) assignSlot(tById[pin.inv2Id], committee, 2);
    });

    const unlocked = committees.filter(c => !c.inv1 || !c.inv2);
    if (sortMode === 'hours_desc') {
      unlocked.sort((a, b) => b.hours - a.hours || a.date.localeCompare(b.date) || a.startMin - b.startMin || a.committeeNum - b.committeeNum);
    } else if (sortMode === 'date_asc') {
      unlocked.sort((a, b) => a.date.localeCompare(b.date) || b.hours - a.hours || a.committeeNum - b.committeeNum);
    } else {
      unlocked.sort((a, b) => (isAfternoon(b) - isAfternoon(a)) || b.hours - a.hours || a.date.localeCompare(b.date) || a.committeeNum - b.committeeNum);
    }

    const hasKnownNationality = teacher => ['عماني', 'وافد'].includes(teacher?.nat) && teacher.nationalityNeedsReview !== true;
    const isEligibleForCommittee = (teacher, c, excludeId = null) =>
      teacher.id !== excludeId && !ConstraintValidator.isExcused(teacher, c.date) &&
      !ConstraintValidator.isSubjectConflict(teacher, c) &&
      !ConstraintValidator.isGradingReleaseDay(teacher, c.date, releaseMap) &&
      !isTeacherPinnedAsStandbyOnDate(teacher.id, c.date) &&
      !hasSameDay(teacherMap[teacher.id], c);

    function pickDeterministic(pool, c, excludeId, pairedTeacher = null) {
      const curDayIdx = activeDates.indexOf(c.date);
      const aft = isAfternoon(c);
      // Hard constraints: no same-day double duty, no subject conflict, no excuse,
      // and no monitoring on the teacher's next-day correction release.
      const candidates = pool.filter(t => isEligibleForCommittee(t, c, excludeId));
      if (candidates.length === 0) return null;
      const pairedNationality = hasKnownNationality(pairedTeacher) ? pairedTeacher.nat : null;

      candidates.sort((a, b) => {
        const ta = teacherMap[a.id];
        const tb = teacherMap[b.id];
        // Workload, rest and spreading always outrank nationality composition.
        const progress = activeDates.length ? (curDayIdx + 1) / activeDates.length : 1;
        const targetHours = averageWorkHours * progress;
        const deficitA = targetHours - ta.hours;
        const deficitB = targetHours - tb.hours;
        if (Math.abs(deficitA - deficitB) > 0.25) return deficitB - deficitA;
        if (ta.hours !== tb.hours) return ta.hours - tb.hours;
        if (aft && ta.afternoonCount !== tb.afternoonCount) return ta.afternoonCount - tb.afternoonCount;
        if (ta.daysSet.size !== tb.daysSet.size) return ta.daysSet.size - tb.daysSet.size;
        const gapA = curDayIdx - ta.maxDayIdx;
        const gapB = curDayIdx - tb.maxDayIdx;
        const restedA = gapA >= 2, restedB = gapB >= 2;
        if (restedA !== restedB) return restedA ? -1 : 1;
        if (gapA !== gapB) return gapB - gapA;
        // Only break an otherwise equal fairness tie in favor of a confirmed mixed pair.
        if (pairedNationality) {
          const oppositeA = hasKnownNationality(a) && a.nat !== pairedNationality;
          const oppositeB = hasKnownNationality(b) && b.nat !== pairedNationality;
          if (oppositeA !== oppositeB) return oppositeA ? -1 : 1;
        }
        return a.id.localeCompare(b.id);
      });
      return candidates[0];
    }

    for (const c of unlocked) {
      if (!c.inv1) {
        const t1 = pickDeterministic(allTeachers, c, c.inv2?.id || null, c.inv2 || null);
        if (!t1) return { ok: false, error: `تعذر توفير مراقب أول للجنة ${c.committeeNum} (${c.subject}) يوم ${c.date}` };
        assignSlot(t1, c, 1);
      }
      if (!c.inv2) {
        const t2 = pickDeterministic(allTeachers, c, c.inv1?.id || null, c.inv1 || null);
        if (!t2) return { ok: false, error: `تعذر توفير مراقب ثانٍ للجنة ${c.committeeNum} (${c.subject}) يوم ${c.date}` };
        assignSlot(t2, c, 2);
      }
    }

    const recomputeOne = id => {
      const t = teacherMap[id];
      t.hours = t.slots.reduce((s, x) => s + x.hours, 0);
      t.daysSet = new Set(t.slots.map(x => x.date));
      t.maxDayIdx = t.slots.reduce((m, x) => Math.max(m, activeDates.indexOf(x.date)), -1);
      t.afternoonCount = t.slots.filter(x => isAfternoon(x)).length;
    };

    // Coverage pass: if the roster is smaller than the available monitor slots,
    // give every retained teacher at least one real committee before repeating a teacher.
    // This keeps provisional records in the distribution too; final print still requires
    // their nationality and subject classification to be confirmed.
    if (committees.length * 2 >= allTeachers.length) {
      const unassigned = Object.values(teacherMap).filter(t => t.slots.length === 0)
        .sort((a, b) => a.id.localeCompare(b.id));
      for (const candidate of unassigned) {
        let placed = false;
        const candidateRecord = allTeachers.find(t => t.id === candidate.id);
        const orderedCommittees = committees.filter(c =>
          !isTemporallyFrozen(c) && (!isMonitorSeatPinned(c, 'inv1') || !isMonitorSeatPinned(c, 'inv2'))
        ).slice().sort((a, b) => b.hours - a.hours || a.date.localeCompare(b.date));
        const replacementOptions = [];
        for (const c of orderedCommittees) {
          if (!isEligibleForCommittee(candidateRecord, c)) continue;
          for (const role of [1, 2]) {
            const slotKey = role === 1 ? 'inv1' : 'inv2';
            const roleName = slotKey;
            if (isMonitorSeatPinned(c, roleName)) continue;
            const current = c[slotKey];
            const other = c[role === 1 ? 'inv2' : 'inv1'];
            if (!current || !teacherMap[current.id] || teacherMap[current.id].slots.length <= 1) continue;
            const preservesMixedPair = hasKnownNationality(candidateRecord) &&
              hasKnownNationality(other) && candidateRecord.nat !== other.nat;
            replacementOptions.push({ c, slotKey, current, preservesMixedPair });
          }
        }
        // Preserve a confirmed mixed pair when possible, but never exclude a retained
        // teacher from invigilation solely because their nationality differs.
        replacementOptions.sort((a, b) => Number(b.preservesMixedPair) - Number(a.preservesMixedPair));
        const option = replacementOptions[0];
        if (option) {
          const currentStats = teacherMap[option.current.id];
          currentStats.slots = currentStats.slots.filter(slot => slot.uid !== option.c.uid);
          candidate.slots.push(option.c);
          option.c[option.slotKey] = { ...candidateRecord };
          recomputeOne(option.current.id);
          recomputeOne(candidate.id);
          placed = true;
        }
      }
    }

    // Pass 3: Hours Fairness Swaps (skipping locked committees)
    // Nationality must never veto an otherwise valid hours-fairness or day-spread improvement.
    for (let iter = 0; iter < 600; iter++) {
      const list = Object.values(teacherMap).sort((a, b) => b.hours - a.hours || b.daysSet.size - a.daysSet.size);
      const maxT = list[0], minT = list[list.length - 1];
      if (maxT.hours - minT.hours <= 0.5 && maxT.daysSet.size - minT.daysSet.size <= 1) break;

      let improved = false;
      for (const cMax of maxT.slots) {
        if (isTemporallyFrozen(cMax)) continue;
        const isInv1Max = cMax.inv1.id === maxT.id;
        const maxRole = isInv1Max ? 'inv1' : 'inv2';
        if (isMonitorSeatPinned(cMax, maxRole)) continue;
        if (ConstraintValidator.isExcused(minT, cMax.date) || ConstraintValidator.isSubjectConflict(minT, cMax) || ConstraintValidator.isGradingReleaseDay(minT, cMax.date, releaseMap) || isTeacherPinnedAsStandbyOnDate(minT.id, cMax.date)) continue;
        if (cMax.inv1.id === minT.id || cMax.inv2.id === minT.id) continue;
        const otherPartner = isInv1Max ? cMax.inv2 : cMax.inv1;

        // Never remove a teacher's final monitoring assignment during a fairness transfer.
        // Retained teachers must remain represented in the final monitoring roster.
        if (maxT.slots.length > 1 && !hasSameDay(minT, cMax) && (maxT.hours - minT.hours > cMax.hours - 0.01)) {
          maxT.slots = maxT.slots.filter(s => s.uid !== cMax.uid);
          minT.slots.push(cMax);
          if (isInv1Max) cMax.inv1 = { ...minT };
          else cMax.inv2 = { ...minT };
          recomputeOne(maxT.id); recomputeOne(minT.id);
          improved = true; break;
        }

        for (const cMin of minT.slots) {
          if (isTemporallyFrozen(cMin)) continue;
          const isInv1Min = cMin.inv1.id === minT.id;
          const minRole = isInv1Min ? 'inv1' : 'inv2';
          if (isMonitorSeatPinned(cMin, minRole)) continue;
          if (cMax.hours <= cMin.hours) continue;
          if (ConstraintValidator.isExcused(maxT, cMin.date) || ConstraintValidator.isSubjectConflict(maxT, cMin) || ConstraintValidator.isGradingReleaseDay(maxT, cMin.date, releaseMap) || isTeacherPinnedAsStandbyOnDate(maxT.id, cMin.date)) continue;
          if (cMin.inv1.id === maxT.id || cMin.inv2.id === maxT.id) continue;
          const otherForMax = isInv1Max ? cMax.inv2 : cMax.inv1;
          const otherForMin = isInv1Min ? cMin.inv2 : cMin.inv1;

          const maxFreeForMin = !maxT.slots.some(s => s.uid !== cMax.uid && s.date === cMin.date);
          const minFreeForMax = !minT.slots.some(s => s.uid !== cMin.uid && s.date === cMax.date);
          if (!maxFreeForMin || !minFreeForMax) continue;

          if (Math.abs((maxT.hours - cMax.hours + cMin.hours) - (minT.hours - cMin.hours + cMax.hours)) < Math.abs(maxT.hours - minT.hours)) {
            maxT.slots = maxT.slots.filter(s => s.uid !== cMax.uid);
            minT.slots = minT.slots.filter(s => s.uid !== cMin.uid);
            maxT.slots.push(cMin); minT.slots.push(cMax);
            if (isInv1Max) cMax.inv1 = { ...minT };
            else cMax.inv2 = { ...minT };
            if (isInv1Min) cMin.inv1 = { ...maxT };
            else cMin.inv2 = { ...maxT };
            recomputeOne(maxT.id); recomputeOne(minT.id);
            improved = true; break;
          }
        }
        if (improved) break;
      }
      if (!improved) break;
    }

    // Pass 4: Day-Spread Swaps
    for (let iter = 0; iter < 300; iter++) {
      const list = Object.values(teacherMap).sort((a, b) => a.maxDayIdx - b.maxDayIdx);
      const earlyT = list[0], lateT = list[list.length - 1];
      if (lateT.maxDayIdx - earlyT.maxDayIdx <= 1) break;
      let swapped = false;
      for (const cLate of lateT.slots) {
        if (isTemporallyFrozen(cLate)) continue;
        const lateIsInv1 = cLate.inv1.id === lateT.id;
        const lateRole = lateIsInv1 ? 'inv1' : 'inv2';
        if (isMonitorSeatPinned(cLate, lateRole)) continue;
        if (activeDates.indexOf(cLate.date) !== lateT.maxDayIdx) continue;
        if (ConstraintValidator.isExcused(earlyT, cLate.date) || ConstraintValidator.isSubjectConflict(earlyT, cLate) || ConstraintValidator.isGradingReleaseDay(earlyT, cLate.date, releaseMap) || isTeacherPinnedAsStandbyOnDate(earlyT.id, cLate.date)) continue;
        if (cLate.inv1.id === earlyT.id || cLate.inv2.id === earlyT.id) continue;
        for (const cEarly of earlyT.slots) {
          if (isTemporallyFrozen(cEarly)) continue;
          const earlyIsInv1 = cEarly.inv1.id === earlyT.id;
          const earlyRole = earlyIsInv1 ? 'inv1' : 'inv2';
          if (isMonitorSeatPinned(cEarly, earlyRole)) continue;
          if (Math.abs(cLate.hours - cEarly.hours) > 0.01) continue;
          if (activeDates.indexOf(cEarly.date) >= lateT.maxDayIdx - 1) continue;
          if (ConstraintValidator.isExcused(lateT, cEarly.date) || ConstraintValidator.isSubjectConflict(lateT, cEarly) || ConstraintValidator.isGradingReleaseDay(lateT, cEarly.date, releaseMap) || isTeacherPinnedAsStandbyOnDate(lateT.id, cEarly.date)) continue;
          if (cEarly.inv1.id === lateT.id || cEarly.inv2.id === lateT.id) continue;
          const isInv1Late = cLate.inv1.id === lateT.id, isInv1Early = earlyIsInv1;
          const otherForLate = isInv1Late ? cLate.inv2 : cLate.inv1;
          const otherForEarly = isInv1Early ? cEarly.inv2 : cEarly.inv1;
          if (earlyT.slots.some(x => x.uid !== cEarly.uid && x.date === cLate.date)) continue;
          if (lateT.slots.some(x => x.uid !== cLate.uid && x.date === cEarly.date)) continue;

          earlyT.slots = earlyT.slots.filter(x => x.uid !== cEarly.uid);
          lateT.slots = lateT.slots.filter(x => x.uid !== cLate.uid);
          earlyT.slots.push(cLate); lateT.slots.push(cEarly);
          if (isInv1Late) cLate.inv1 = { ...earlyT }; else cLate.inv2 = { ...earlyT };
          if (isInv1Early) cEarly.inv1 = { ...lateT }; else cEarly.inv2 = { ...lateT };
          recomputeOne(earlyT.id); recomputeOne(lateT.id);
          swapped = true; break;
        }
        if (swapped) break;
      }
      if (!swapped) break;
    }

    // Pass 5 (final 2-Opt-style / Pass 3B local refinement): all-pairs workload exchange.
    // This searches balanced pairwise assignment exchanges beyond the current max/min
    // teacher extremes. Candidate moves must not worsen hour, afternoon, unique-day,
    // or day-span spread, and are checked against manual locks, temporal freezes,
    // subject rules, excuses, correction releases, and per-period standby eligibility.
    const exchangeStats = Object.values(teacherMap);
    const exchangeTeacherRecords = Object.fromEntries(allTeachers.map(t => [t.id, t]));
    const standbyEligibleByPeriod = new Map();
    const standbyCountByPeriod = new Map();
    const standbyGroupsForExchange = getStandbyPeriodGroups(committees);
    for (const group of standbyGroupsForExchange) {
      const assignedIds = new Set(committees.filter(c => c.date === group.date)
        .flatMap(c => [c.inv1?.id, c.inv2?.id]).filter(Boolean));
      const pinnedInThisPeriod = new Set((state.standbyManualByPeriod?.[group.key] || []).map(String));
      const eligibleIds = new Set(exchangeStats.filter(t =>
        !ConstraintValidator.isExcused(t, group.date) &&
        !ConstraintValidator.isGradingReleaseDay(t, group.date, releaseMap) &&
        !group.committees.some(c => ConstraintValidator.isSubjectConflict(t, c)) &&
        (!isTeacherPinnedAsStandbyOnDate(t.id, group.date) || pinnedInThisPeriod.has(String(t.id)))
      ).map(t => t.id));
      standbyEligibleByPeriod.set(group.key, eligibleIds);
      standbyCountByPeriod.set(group.key, [...eligibleIds].filter(id => !assignedIds.has(id)).length);
    }

    const countValues = values => {
      const counts = new Map();
      values.forEach(value => counts.set(value, (counts.get(value) || 0) + 1));
      return counts;
    };
    const spreadAfterExchange = (counts, oldA, oldB, newA, newB) => {
      const values = new Set([...counts.keys(), newA, newB]);
      let min = Infinity, max = -Infinity;
      for (const value of values) {
        const count = (counts.get(value) || 0) -
          (oldA === value ? 1 : 0) - (oldB === value ? 1 : 0) +
          (newA === value ? 1 : 0) + (newB === value ? 1 : 0);
        if (count > 0) { min = Math.min(min, value); max = Math.max(max, value); }
      }
      return max - min;
    };

    let acceptedExchangeCount = 0;
    let lastAcceptedExchangeType = null;
    for (let iter = 0; iter < 120; iter++) {
      const list = Object.values(teacherMap).filter(t => t.slots.length > 0)
        .sort((a, b) => a.hours - b.hours || a.id.localeCompare(b.id));
      const hourCounts = countValues(list.map(t => Math.round(t.hours * 100)));
      const afternoonCounts = countValues(list.map(t => t.afternoonCount));
      const dayCountCounts = countValues(list.map(t => t.daysSet.size));
      const dayEndCounts = countValues(list.map(t => t.maxDayIdx));
      const currentHourSpread = spreadAfterExchange(hourCounts,
        Math.min(...hourCounts.keys()), Math.min(...hourCounts.keys()),
        Math.min(...hourCounts.keys()), Math.min(...hourCounts.keys()));
      const currentAfternoonSpread = spreadAfterExchange(afternoonCounts,
        Math.min(...afternoonCounts.keys()), Math.min(...afternoonCounts.keys()),
        Math.min(...afternoonCounts.keys()), Math.min(...afternoonCounts.keys()));
      const currentDayCountSpread = spreadAfterExchange(dayCountCounts,
        Math.min(...dayCountCounts.keys()), Math.min(...dayCountCounts.keys()),
        Math.min(...dayCountCounts.keys()), Math.min(...dayCountCounts.keys()));
      const currentDayEndSpread = spreadAfterExchange(dayEndCounts,
        Math.min(...dayEndCounts.keys()), Math.min(...dayEndCounts.keys()),
        Math.min(...dayEndCounts.keys()), Math.min(...dayEndCounts.keys()));

      let bestExchange = null;
      let bestDelta = -0.0001;
      for (let i = 0; i < list.length; i++) {
        const lowT = list[i];
        for (let j = i + 1; j < list.length; j++) {
          const highT = list[j];
          if (highT.hours < lowT.hours + 0.01) continue;
          for (const cLow of lowT.slots) {
            if (isTemporallyFrozen(cLow)) continue;
            const lowRole = cLow.inv1?.id === lowT.id ? 'inv1' : (cLow.inv2?.id === lowT.id ? 'inv2' : null);
            if (!lowRole || isMonitorSeatPinned(cLow, lowRole)) continue;
            for (const cHigh of highT.slots) {
              if (cLow.uid === cHigh.uid || isTemporallyFrozen(cHigh)) continue;
              const highRole = cHigh.inv1?.id === highT.id ? 'inv1' : (cHigh.inv2?.id === highT.id ? 'inv2' : null);
              if (!highRole || isMonitorSeatPinned(cHigh, highRole)) continue;

              if (lowT.slots.some(s => s.uid !== cLow.uid && s.date === cHigh.date) ||
                  highT.slots.some(s => s.uid !== cHigh.uid && s.date === cLow.date)) continue;
              if (ConstraintValidator.isExcused(highT, cLow.date) ||
                  ConstraintValidator.isSubjectConflict(highT, cLow) ||
                  ConstraintValidator.isGradingReleaseDay(highT, cLow.date, releaseMap) ||
                  isTeacherPinnedAsStandbyOnDate(highT.id, cLow.date) ||
                  ConstraintValidator.isExcused(lowT, cHigh.date) ||
                  ConstraintValidator.isSubjectConflict(lowT, cHigh) ||
                  ConstraintValidator.isGradingReleaseDay(lowT, cHigh.date, releaseMap) ||
                  isTeacherPinnedAsStandbyOnDate(lowT.id, cHigh.date)) continue;

              const nextLowHours = lowT.hours - cLow.hours + cHigh.hours;
              const nextHighHours = highT.hours - cHigh.hours + cLow.hours;
              const hourDelta = nextLowHours * nextLowHours + nextHighHours * nextHighHours -
                lowT.hours * lowT.hours - highT.hours * highT.hours;
              if (hourDelta > 0.0001) continue;

              const nextLowAfternoon = lowT.afternoonCount - Number(isAfternoon(cLow)) + Number(isAfternoon(cHigh));
              const nextHighAfternoon = highT.afternoonCount - Number(isAfternoon(cHigh)) + Number(isAfternoon(cLow));
              const afternoonDelta = nextLowAfternoon * nextLowAfternoon + nextHighAfternoon * nextHighAfternoon -
                lowT.afternoonCount * lowT.afternoonCount - highT.afternoonCount * highT.afternoonCount;
              const nextLowDates = new Set(lowT.slots.filter(slot => slot.uid !== cLow.uid).map(slot => slot.date));
              const nextHighDates = new Set(highT.slots.filter(slot => slot.uid !== cHigh.uid).map(slot => slot.date));
              nextLowDates.add(cHigh.date);
              nextHighDates.add(cLow.date);
              const nextLowDayCount = nextLowDates.size;
              const nextHighDayCount = nextHighDates.size;
              const dayCountDelta = nextLowDayCount * nextLowDayCount + nextHighDayCount * nextHighDayCount -
                lowT.daysSet.size * lowT.daysSet.size - highT.daysSet.size * highT.daysSet.size;
              const combinedDelta = hourDelta + afternoonDelta * 0.1 + dayCountDelta * 0.15;
              if (combinedDelta >= bestDelta) continue;

              const nextLowMaxDay = Math.max(
                ...lowT.slots.filter(s => s.uid !== cLow.uid).map(s => activeDates.indexOf(s.date)),
                activeDates.indexOf(cHigh.date)
              );
              const nextHighMaxDay = Math.max(
                ...highT.slots.filter(s => s.uid !== cHigh.uid).map(s => activeDates.indexOf(s.date)),
                activeDates.indexOf(cLow.date)
              );
              const nextHourSpread = spreadAfterExchange(hourCounts,
                Math.round(lowT.hours * 100), Math.round(highT.hours * 100),
                Math.round(nextLowHours * 100), Math.round(nextHighHours * 100));
              const nextAfternoonSpread = spreadAfterExchange(afternoonCounts,
                lowT.afternoonCount, highT.afternoonCount, nextLowAfternoon, nextHighAfternoon);
              const nextDayCountSpread = spreadAfterExchange(dayCountCounts,
                lowT.daysSet.size, highT.daysSet.size, nextLowDayCount, nextHighDayCount);
              const nextDayEndSpread = spreadAfterExchange(dayEndCounts,
                lowT.maxDayIdx, highT.maxDayIdx, nextLowMaxDay, nextHighMaxDay);
              if (nextHourSpread > currentHourSpread ||
                  nextAfternoonSpread > currentAfternoonSpread ||
                  nextDayCountSpread > currentDayCountSpread ||
                  nextDayEndSpread > currentDayEndSpread) continue;

              const nextStandbyCounts = [];
              let preservesStandby = true;
              if (cLow.date !== cHigh.date) {
                for (const group of standbyGroupsForExchange) {
                  if (group.date !== cLow.date && group.date !== cHigh.date) continue;
                  const eligibleIds = standbyEligibleByPeriod.get(group.key);
                  const currentCount = standbyCountByPeriod.get(group.key);
                  const delta = group.date === cLow.date
                    ? Number(eligibleIds.has(lowT.id)) - Number(eligibleIds.has(highT.id))
                    : Number(eligibleIds.has(highT.id)) - Number(eligibleIds.has(lowT.id));
                  const nextCount = currentCount + delta;
                  if (nextCount < group.stageIds.length) { preservesStandby = false; break; }
                  nextStandbyCounts.push([group.key, nextCount]);
                }
              }
              if (!preservesStandby) continue;

              bestExchange = {
                lowT, highT, cLow, cHigh, lowRole, highRole, nextStandbyCounts
              };
              bestDelta = combinedDelta;
            }
          }
        }
      }

      if (!bestExchange) break;
      acceptedExchangeCount++;
      lastAcceptedExchangeType = bestExchange.cLow.date === bestExchange.cHigh.date
        ? 'تبادل تكليفين بين لجنتين في اليوم نفسه'
        : 'تبادل تكليفين بين يومين مختلفين';
      const { lowT, highT, cLow, cHigh, lowRole, highRole, nextStandbyCounts } = bestExchange;
      const lowRecord = exchangeTeacherRecords[lowT.id];
      const highRecord = exchangeTeacherRecords[highT.id];
      if (lowRole === 'inv1') cLow.inv1 = { ...highRecord };
      else cLow.inv2 = { ...highRecord };
      if (highRole === 'inv1') cHigh.inv1 = { ...lowRecord };
      else cHigh.inv2 = { ...lowRecord };

      lowT.slots = lowT.slots.filter(s => s.uid !== cLow.uid);
      highT.slots = highT.slots.filter(s => s.uid !== cHigh.uid);
      lowT.slots.push(cHigh);
      highT.slots.push(cLow);
      recomputeOne(lowT.id);
      recomputeOne(highT.id);

      (nextStandbyCounts || []).forEach(([key, count]) => standbyCountByPeriod.set(key, count));
    }

    // Final coverage invariant: when the number of available monitor seats can cover
    // the retained roster, every retained teacher must still have a real assignment.
    // This independently catches regressions in any later fairness/day-spread pass.
    const unassignedRetainedTeachers = Object.values(teacherMap).filter(t => t.slots.length === 0);
    if (committees.length * 2 >= allTeachers.length && unassignedRetainedTeachers.length) {
      return {
        ok: false,
        error: `تعذر اعتماد التوزيع: ${unassignedRetainedTeachers.length} معلم من القائمة بلا تكليف رغم كفاية خانات المراقبة.`
      };
    }

    // Independently build the per-period standby plan. Every period needs one
    // standby per active stage, with no teacher repeated on the same date.
    const standbyPlan = buildStandbyPlan(committees, Object.values(teacherMap), releaseMap);
    if (!standbyPlan.ok) {
      const shortage = standbyPlan.shortages[0];
      return {
        ok: false,
        error: shortage
          ? `لا يمكن اعتماد التوزيع يوم ${shortage.date} (${shortage.label}): المطلوب ${shortage.required} احتياط حسب المراحل النشطة، والمتاح ${shortage.assigned}. ${(shortage.issues || []).join('؛ ')}`
          : 'تعذر استكمال الاحتياط للفترات النشطة.'
      };
    }

    const validation = ConstraintValidator.validateSchedule(committees, releaseMap);
    if (!validation.ok) return { ok: false, error: validation.violations.slice(0, 4).join('؛ ') || 'فشل التحقق المستقل من التوزيع' };
    const metrics = computeFairnessMetrics(Object.values(teacherMap), committees, validation);
    const compositeScore = metrics.safetyPct * 10 + metrics.hoursPct * 3 + metrics.daysPct * 2 + metrics.afternoonPct;
    const optimizationDiagnostics = {
      pass: 'Pass 5 / 2-Opt Local Search',
      acceptedExchangeCount,
      lastAcceptedExchangeType,
      acceptanceRule: 'كل تبادل يجب ألا يزيد فجوة الساعات أو فترات الظهيرة أو عدد أيام التكليف أو امتداد آخر يوم، وأن يحافظ على جميع قيود الصلاحية والاحتياط والتثبيت والتجميد.'
    };
    return { ok: true, committees, validation, metrics, compositeScore, optimizationDiagnostics };
  }
};
