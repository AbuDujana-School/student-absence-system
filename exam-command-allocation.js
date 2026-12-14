// =========================================================================
// MODULE 6: Deterministic Multi-Strategy Allocation Engine
// =========================================================================
const AllocationEngine = {
  runStrategy(baseCommittees, allTeachers, releaseMap, sortMode) {
    const iterator = this.runStrategyGenerator(baseCommittees, allTeachers, releaseMap, sortMode);
    let step;
    do { step = iterator.next(); } while (!step.done);
    return step.value;
  },
  async runStrategyAsync(baseCommittees, allTeachers, releaseMap, sortMode) {
    const iterator = this.runStrategyGenerator(baseCommittees, allTeachers, releaseMap, sortMode);
    let step = iterator.next();
    while (!step.done) {
      // Let the browser paint status/progress and process input between bounded
      // optimization batches instead of monopolizing the main UI thread.
      await new Promise(resolve => setTimeout(resolve, 0));
      step = iterator.next();
    }
    return step.value;
  },
  *runStrategyGenerator(baseCommittees, allTeachers, releaseMap, sortMode) {
    const committees = baseCommittees.map(c => ({ ...c, inv1: null, inv2: null }));
    const teacherMap = {};
    allTeachers.forEach(t => {
      teacherMap[t.id] = { ...t, hours: 0, daysSet: new Set(), maxDayIdx: -1, afternoonCount: 0, slots: [] };
    });

    const isAfternoon = c => c.startMin >= 600;
    const activeDates = [...new Set(baseCommittees.map(c => c.date))].sort();
    const activeDateIndex = new Map(activeDates.map((date, index) => [date, index]));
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
      tm.maxDayIdx = Math.max(tm.maxDayIdx, (activeDateIndex.get(c.date) ?? -1));
      if (isAfternoon(c)) tm.afternoonCount++;
      tm.slots.push(c);
    }

    // Manual committee locks are the only allocation pinning mechanism.
    // Schedule date changes keep their stable committee IDs; they do not freeze dates.
    const isMonitorSeatPinned = (committee, role) => {
      const lock = state.lockedCommittees[committee.uid];
      if (!lock) return false;
      const pinnedId = role === 'inv1' ? lock.inv1Id : lock.inv2Id;
      return !!pinnedId && committee[role]?.id === pinnedId;
    };
    const tById = Object.fromEntries(allTeachers.map(t => [t.id, t]));
    const invalidPinnedCommittee = committees.find(committee => {
      const lock = state.lockedCommittees[committee.uid];
      if (lock && !lock.inv1Id && !lock.inv2Id) return true;
      return !!(lock && ((lock.inv1Id && !tById[lock.inv1Id]) ||
        (lock.inv2Id && !tById[lock.inv2Id]) ||
        (lock.inv1Id && lock.inv1Id === lock.inv2Id)));
    });
    if (invalidPinnedCommittee) {
      const lock = state.lockedCommittees[invalidPinnedCommittee.uid];
      const duplicate = !!(lock?.inv1Id && lock.inv1Id === lock.inv2Id);
      return {
        ok: false,
        error: duplicate
          ? `تكرار نفس المعلم في التثبيت اليدوي للجنة ${invalidPinnedCommittee.committeeLabel}.`
          : `تعذر احترام التثبيت اليدوي للجنة ${invalidPinnedCommittee.committeeLabel}: أحد المراقبين المثبتين غير موجود في قائمة المعلمين.`
      };
    }
    committees.forEach(committee => {
      const lock = state.lockedCommittees[committee.uid];
      if (lock?.inv1Id) assignSlot(tById[lock.inv1Id], committee, 1);
      if (lock?.inv2Id) assignSlot(tById[lock.inv2Id], committee, 2);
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
    // Eligibility rules do not change during one strategy run. Cache only the
    // static constraints; same-day occupancy remains dynamic as assignments are made.
    const baseEligibilityByTeacher = new Map();
    for (const teacher of allTeachers) {
      const byCommittee = new Map();
      for (const committee of committees) {
        byCommittee.set(committee.uid,
          teacherServesReleaseStage(teacher, committee.stageId || committee.grade) &&
          !isCoreTeacherUnavailableOnDate(teacher, committee.date) &&
          !ConstraintValidator.isExcused(teacher, committee.date) &&
          !ConstraintValidator.isSubjectConflict(teacher, committee) &&
          !ConstraintValidator.isGradingReleaseDay(teacher, committee.date, releaseMap) &&
          !isTeacherPinnedAsStandbyOnDate(teacher.id, committee.date));
      }
      baseEligibilityByTeacher.set(teacher.id, byCommittee);
    }
    // Reuse the immutable eligibility matrix in every fairness pass. Subject,
    // stage, excuse, correction-release and pinned-standby rules do not change
    // during an allocation run; only same-day occupancy changes.
    const isBaseEligibleForCommittee = (teacher, c) =>
      baseEligibilityByTeacher.get(teacher.id)?.get(c.uid) === true;
    // Schedule the most constrained committees first. In particular, do not
    // consume ordinary staff on flexible committees before scarce subjects have
    // received their seats; science cross-cover remains a last-resort pool.
    const originalCommitteeOrder = new Map(unlocked.map((committee, index) => [committee.uid, index]));
    const candidateCounts = new Map(unlocked.map(committee => {
      const eligible = allTeachers.filter(teacher => isBaseEligibleForCommittee(teacher, committee));
      const ordinary = eligible.filter(teacher => !isExamCrossScienceFallbackCandidate(teacher, committee));
      return [committee.uid, { ordinary: ordinary.length, total: eligible.length }];
    }));
    unlocked.sort((a, b) => {
      const aCount = candidateCounts.get(a.uid) || { ordinary: 0, total: 0 };
      const bCount = candidateCounts.get(b.uid) || { ordinary: 0, total: 0 };
      return aCount.ordinary - bCount.ordinary ||
        aCount.total - bCount.total ||
        originalCommitteeOrder.get(a.uid) - originalCommitteeOrder.get(b.uid);
    });
    // Named science cross-cover is a controlled fallback: prefer ordinary
    // eligible staff, and use physics/chemistry/biology cross-cover only when
    // the ordinary pool cannot fill this seat. Environmental Science stays blocked.
    const isEligibleForCommittee = (teacher, c, excludeId = null) =>
      teacher.id !== excludeId &&
      isBaseEligibleForCommittee(teacher, c) &&
      !hasSameDay(teacherMap[teacher.id], c);
    const pairMixScore = (teacher, partner) =>
      hasKnownNationality(teacher) && hasKnownNationality(partner) && teacher.nat !== partner.nat ? 1 : 0;
    const preservesPairMix = (oldTeacher, newTeacher, partner) =>
      pairMixScore(newTeacher, partner) >= pairMixScore(oldTeacher, partner);
    const diagnoseNoCandidate = (committee, excludeId = null) => {
      const staticEligible = allTeachers.filter(t => isBaseEligibleForCommittee(t, committee));
      const assignedToday = staticEligible.filter(t => hasSameDay(teacherMap[t.id], committee));
      const counts = {
        roster: allTeachers.length,
        staticEligible: staticEligible.length,
        alreadyAssignedToday: assignedToday.length,
        freeAfterSameDayRule: staticEligible.length - assignedToday.length - Number(staticEligible.some(t => String(t.id) === String(excludeId))),
        blockedByStage: allTeachers.filter(t => !teacherServesReleaseStage(t, committee.stageId || committee.grade)).length,
        blockedByOwnSubject: allTeachers.filter(t => ConstraintValidator.isSubjectConflict(t, committee)).length,
        blockedByCorrectionRelease: allTeachers.filter(t => ConstraintValidator.isGradingReleaseDay(t, committee.date, releaseMap)).length,
        blockedByExcuse: allTeachers.filter(t => ConstraintValidator.isExcused(t, committee.date)).length,
        blockedByManualStandby: allTeachers.filter(t => isTeacherPinnedAsStandbyOnDate(t.id, committee.date)).length
      };
      return {
        committee: {
          uid: committee.uid, number: committee.committeeNum, stageId: committee.stageId,
          subject: committee.subject, date: committee.date, periodId: committee.periodId
        },
        counts,
        alreadyAssignedToday: assignedToday.map(t => ({
          id: t.id, subject: t.subject, nat: t.nat,
          committeeNumbers: teacherMap[t.id].slots.filter(slot => slot.date === committee.date).map(slot => slot.committeeNum)
        }))
      };
    };

    const stageDemandCounts = new Map();
    committees.forEach(committee => {
      const stageKey = String(committee.stageId || committee.grade || '');
      stageDemandCounts.set(stageKey, (stageDemandCounts.get(stageKey) || 0) + 1);
    });

    const reservePulledByPeriod = new Map();
    function pickDeterministic(pool, c, excludeId, pairedTeacher = null) {
      const curDayIdx = (activeDateIndex.get(c.date) ?? -1);
      const aft = isAfternoon(c);
      // Hard constraints: no same-day double duty, no subject conflict, no excuse,
      // and no monitoring on the teacher's next-day correction release.
      const eligibleCandidates = pool.filter(t => isEligibleForCommittee(t, c, excludeId));
      const ordinaryCandidates = eligibleCandidates.filter(t => !isExamCrossScienceFallbackCandidate(t, c));
      let candidates = ordinaryCandidates.length ? ordinaryCandidates : eligibleCandidates;
      const reserveCandidateIds = new Set();
      // Emergency reserve draw: if no ordinary/cross-science candidate can fill
      // this seat, draw at most two manually reserved staff from this period,
      // and only when more than two reserves are pinned so two remain available.
      if (!candidates.length) {
        const periodKey = getExamPeriodKey(c);
        const pinnedIds = [...new Set((state.standbyManualByPeriod?.[periodKey] || []).map(String))];
        const alreadyPulled = reservePulledByPeriod.get(periodKey) || new Set();
        const pullLimit = Math.min(2, Math.max(0, pinnedIds.length - 2));
        if (alreadyPulled.size < pullLimit) {
          const pinnedSet = new Set(pinnedIds);
          const reserveCandidates = pool.filter(t =>
            String(t.id) !== String(excludeId || '') &&
            pinnedSet.has(String(t.id)) &&
            !alreadyPulled.has(String(t.id)) &&
            teacherServesReleaseStage(t, c.stageId || c.grade) &&
            !isCoreTeacherUnavailableOnDate(t, c.date) &&
            !ConstraintValidator.isExcused(t, c.date) &&
            !ConstraintValidator.isSubjectConflict(t, c) &&
            !ConstraintValidator.isGradingReleaseDay(t, c.date, releaseMap) &&
            !hasSameDay(teacherMap[t.id], c)
          );
          const reserveOrdinary = reserveCandidates.filter(t => !isExamCrossScienceFallbackCandidate(t, c));
          candidates = reserveOrdinary.length ? reserveOrdinary : reserveCandidates;
          candidates.forEach(t => reserveCandidateIds.add(String(t.id)));
        }
      }
      if (!candidates.length) return null;
      const pairedNationality = hasKnownNationality(pairedTeacher) ? pairedTeacher.nat : null;

      candidates.sort((a, b) => {
        const ta = teacherMap[a.id];
        const tb = teacherMap[b.id];
        // Prefer an opposite confirmed nationality for the second seat whenever one is eligible.
        // If no opposite category is available, fall back to workload, rest and spreading.
        if (pairedNationality) {
          const oppositeA = hasKnownNationality(a) && a.nat !== pairedNationality;
          const oppositeB = hasKnownNationality(b) && b.nat !== pairedNationality;
          if (oppositeA !== oppositeB) return oppositeA ? -1 : 1;
        }
        const progress = activeDates.length ? (curDayIdx + 1) / activeDates.length : 1;
        const targetHours = averageWorkHours * progress;
        const deficitA = targetHours - ta.hours;
        const deficitB = targetHours - tb.hours;
        if (Math.abs(deficitA - deficitB) > 0.25) return deficitB - deficitA;
        if (ta.hours !== tb.hours) return ta.hours - tb.hours;
        // Compare each teacher's share of the current grade's total committee
        // demand, not just raw counts (grade sizes are not always equal).
        const currentStageId = String(c.stageId || c.grade || '');
        const stageDemand = Math.max(1, stageDemandCounts.get(currentStageId) || 1);
        const stageCountA = ta.slots.filter(slot => String(slot.stageId || slot.grade || '') === currentStageId).length;
        const stageCountB = tb.slots.filter(slot => String(slot.stageId || slot.grade || '') === currentStageId).length;
        const stageShareA = stageCountA / stageDemand;
        const stageShareB = stageCountB / stageDemand;
        if (Math.abs(stageShareA - stageShareB) > 0.000001) return stageShareA - stageShareB;
        if (aft && ta.afternoonCount !== tb.afternoonCount) return ta.afternoonCount - tb.afternoonCount;
        if (ta.daysSet.size !== tb.daysSet.size) return ta.daysSet.size - tb.daysSet.size;
        const gapA = curDayIdx - ta.maxDayIdx;
        const gapB = curDayIdx - tb.maxDayIdx;
        const restedA = gapA >= 2, restedB = gapB >= 2;
        if (restedA !== restedB) return restedA ? -1 : 1;
        if (gapA !== gapB) return gapB - gapA;
        // Among otherwise comparable candidates, rotate partners to avoid
        // repeatedly assigning the same two teachers together.
        const pairedStats = pairedTeacher?.id ? teacherMap[pairedTeacher.id] : null;
        const pairCountA = pairedStats ? pairedStats.slots.filter(slot =>
          slot.inv1?.id === a.id || slot.inv2?.id === a.id
        ).length : 0;
        const pairCountB = pairedStats ? pairedStats.slots.filter(slot =>
          slot.inv1?.id === b.id || slot.inv2?.id === b.id
        ).length : 0;
        if (pairCountA !== pairCountB) return pairCountA - pairCountB;
        return a.id.localeCompare(b.id);
      });
      const chosen = candidates[0];
      if (chosen && reserveCandidateIds.has(String(chosen.id))) {
        const periodKey = getExamPeriodKey(c);
        const pulled = reservePulledByPeriod.get(periodKey) || new Set();
        pulled.add(String(chosen.id));
        reservePulledByPeriod.set(periodKey, pulled);
      }
      return chosen;
    }

    for (const c of unlocked) {
      if (!c.inv1) {
        const t1 = pickDeterministic(allTeachers, c, c.inv2?.id || null, c.inv2 || null);
        if (!t1) return { ok: false, error: `تعذر توفير مراقب أول للجنة ${c.committeeNum} (${c.subject}) يوم ${c.date}`, diagnostics: diagnoseNoCandidate(c, c.inv2?.id || null) };
        assignSlot(t1, c, 1);
      }
      if (!c.inv2) {
        const t2 = pickDeterministic(allTeachers, c, c.inv1?.id || null, c.inv1 || null);
        // A missing second monitor is a repairable vacancy, not a reason to
        // discard the entire period allocation. Keep the first monitor and
        // continue assigning every other committee.
        if (t2) assignSlot(t2, c, 2);
        else c.secondMonitorVacancy = {
          status: 'pending',
          reason: 'لا يوجد مراقب ثانٍ مؤهل متاح حالياً',
          diagnostics: diagnoseNoCandidate(c, c.inv1?.id || null)
        };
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
          (!isMonitorSeatPinned(c, 'inv1') || !isMonitorSeatPinned(c, 'inv2'))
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
      if (iter % 8 === 0) yield;
      const list = Object.values(teacherMap).sort((a, b) => b.hours - a.hours || b.daysSet.size - a.daysSet.size);
      const maxT = list[0], minT = list[list.length - 1];
      if (maxT.hours - minT.hours <= 0.5 && maxT.daysSet.size - minT.daysSet.size <= 1) break;

      let improved = false;
      for (const cMax of maxT.slots) {
        if (!cMax.inv1 || !cMax.inv2) continue;
        const isInv1Max = cMax.inv1.id === maxT.id;
        const maxRole = isInv1Max ? 'inv1' : 'inv2';
        if (isMonitorSeatPinned(cMax, maxRole)) continue;
        if (!teacherServesReleaseStage(minT, cMax.stageId || cMax.grade) || isCoreTeacherUnavailableOnDate(minT, cMax.date) || ConstraintValidator.isExcused(minT, cMax.date) || ConstraintValidator.isSubjectConflict(minT, cMax) || ConstraintValidator.isGradingReleaseDay(minT, cMax.date, releaseMap) || isTeacherPinnedAsStandbyOnDate(minT.id, cMax.date)) continue;
        if (cMax.inv1.id === minT.id || cMax.inv2?.id === minT.id) continue;
        const otherPartner = isInv1Max ? cMax.inv2 : cMax.inv1;

        // Never remove a teacher's final monitoring assignment during a fairness transfer.
        // Retained teachers must remain represented in the final monitoring roster.
        if (maxT.slots.length > 1 && !hasSameDay(minT, cMax) &&
            preservesPairMix(maxT, minT, otherPartner) &&
            (maxT.hours - minT.hours > cMax.hours - 0.01)) {
          maxT.slots = maxT.slots.filter(s => s.uid !== cMax.uid);
          minT.slots.push(cMax);
          if (isInv1Max) cMax.inv1 = { ...minT };
          else cMax.inv2 = { ...minT };
          recomputeOne(maxT.id); recomputeOne(minT.id);
          improved = true; break;
        }

        for (const cMin of minT.slots) {
          if (!cMin.inv1 || !cMin.inv2) continue;
          const isInv1Min = cMin.inv1.id === minT.id;
          const minRole = isInv1Min ? 'inv1' : 'inv2';
          if (isMonitorSeatPinned(cMin, minRole)) continue;
          if (cMax.hours <= cMin.hours) continue;
          if (!teacherServesReleaseStage(maxT, cMin.stageId || cMin.grade) || isCoreTeacherUnavailableOnDate(maxT, cMin.date) || ConstraintValidator.isExcused(maxT, cMin.date) || ConstraintValidator.isSubjectConflict(maxT, cMin) || ConstraintValidator.isGradingReleaseDay(maxT, cMin.date, releaseMap) || isTeacherPinnedAsStandbyOnDate(maxT.id, cMin.date)) continue;
          if (cMin.inv1.id === maxT.id || cMin.inv2?.id === maxT.id) continue;
          const otherForMax = isInv1Max ? cMax.inv2 : cMax.inv1;
          const otherForMin = isInv1Min ? cMin.inv2 : cMin.inv1;

          const maxFreeForMin = !maxT.slots.some(s => s.uid !== cMax.uid && s.date === cMin.date);
          const minFreeForMax = !minT.slots.some(s => s.uid !== cMin.uid && s.date === cMax.date);
          if (!maxFreeForMin || !minFreeForMax) continue;
          // Preserve the nationality quality of each committee independently.
          // Comparing only the aggregate score can silently turn one mixed
          // committee into a same-nationality pair while improving another.
          if (pairMixScore(minT, otherForMax) < pairMixScore(maxT, otherForMax) ||
              pairMixScore(maxT, otherForMin) < pairMixScore(minT, otherForMin)) continue;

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
      if (iter % 8 === 0) yield;
      const list = Object.values(teacherMap).sort((a, b) => a.maxDayIdx - b.maxDayIdx);
      const earlyT = list[0], lateT = list[list.length - 1];
      if (lateT.maxDayIdx - earlyT.maxDayIdx <= 1) break;
      let swapped = false;
      for (const cLate of lateT.slots) {
        if (!cLate.inv1 || !cLate.inv2) continue;
        const lateIsInv1 = cLate.inv1.id === lateT.id;
        const lateRole = lateIsInv1 ? 'inv1' : 'inv2';
        if (isMonitorSeatPinned(cLate, lateRole)) continue;
        if (activeDates.indexOf(cLate.date) !== lateT.maxDayIdx) continue;
        if (!isBaseEligibleForCommittee(earlyT, cLate)) continue;
        if (cLate.inv1.id === earlyT.id || cLate.inv2?.id === earlyT.id) continue;
        for (const cEarly of earlyT.slots) {
          if (!cEarly.inv1 || !cEarly.inv2) continue;
          const earlyIsInv1 = cEarly.inv1.id === earlyT.id;
          const earlyRole = earlyIsInv1 ? 'inv1' : 'inv2';
          if (isMonitorSeatPinned(cEarly, earlyRole)) continue;
          if (Math.abs(cLate.hours - cEarly.hours) > 0.01) continue;
          if (activeDates.indexOf(cEarly.date) >= lateT.maxDayIdx - 1) continue;
          if (!isBaseEligibleForCommittee(lateT, cEarly)) continue;
          if (cEarly.inv1.id === lateT.id || cEarly.inv2?.id === lateT.id) continue;
          const isInv1Late = cLate.inv1.id === lateT.id, isInv1Early = earlyIsInv1;
          const otherForLate = isInv1Late ? cLate.inv2 : cLate.inv1;
          const otherForEarly = isInv1Early ? cEarly.inv2 : cEarly.inv1;
          if (earlyT.slots.some(x => x.uid !== cEarly.uid && x.date === cLate.date)) continue;
          if (lateT.slots.some(x => x.uid !== cLate.uid && x.date === cEarly.date)) continue;
          // A day-spread swap may not degrade either affected committee's
          // mixed-nationality pairing, even when the aggregate score is equal.
          if (pairMixScore(earlyT, otherForLate) < pairMixScore(lateT, otherForLate) ||
              pairMixScore(lateT, otherForEarly) < pairMixScore(earlyT, otherForEarly)) continue;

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
        !isCoreTeacherUnavailableOnDate(t, group.date) &&
        !ConstraintValidator.isGradingReleaseDay(t, group.date, releaseMap) &&
        group.stageIds.some(stageId => teacherServesReleaseStage(t, stageId)) &&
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
    let exchangeIterations = 0;
    let exchangeEvaluations = 0;
    // Keep the full fairness search depth. The asynchronous UI path yields
    // between small batches, so preserving the 120-sweep search no longer
    // monopolizes the browser or sacrifices workload balance.
    const MAX_EXCHANGE_ITERATIONS = 120;
    for (let iter = 0; iter < MAX_EXCHANGE_ITERATIONS; iter++) {
      if (iter % 8 === 0) yield;
      exchangeIterations++;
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
            if (!cLow.inv1 || !cLow.inv2) continue;
            const lowRole = cLow.inv1?.id === lowT.id ? 'inv1' : (cLow.inv2?.id === lowT.id ? 'inv2' : null);
            if (!lowRole || isMonitorSeatPinned(cLow, lowRole)) continue;
            for (const cHigh of highT.slots) {
              if (!cHigh.inv1 || !cHigh.inv2) continue;
              exchangeEvaluations++;
              if (cLow.uid === cHigh.uid) continue;
              const highRole = cHigh.inv1?.id === highT.id ? 'inv1' : (cHigh.inv2?.id === highT.id ? 'inv2' : null);
              if (!highRole || isMonitorSeatPinned(cHigh, highRole)) continue;

              if (lowT.slots.some(s => s.uid !== cLow.uid && s.date === cHigh.date) ||
                  highT.slots.some(s => s.uid !== cHigh.uid && s.date === cLow.date)) continue;
              if (!isBaseEligibleForCommittee(highT, cLow) ||
                  !isBaseEligibleForCommittee(lowT, cHigh)) continue;
              const otherForLow = lowRole === 'inv1' ? cLow.inv2 : cLow.inv1;
              const otherForHigh = highRole === 'inv1' ? cHigh.inv2 : cHigh.inv1;
              // Keep each committee's nationality mix intact during 2-Opt.
              // An aggregate-only comparison can trade away a mixed pair in one
              // committee for another and leave avoidable same-nationality pairs.
              if (pairMixScore(highT, otherForLow) < pairMixScore(lowT, otherForLow) ||
                  pairMixScore(lowT, otherForHigh) < pairMixScore(highT, otherForHigh)) continue;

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
                  (nextDayCountSpread > 1 && nextDayCountSpread >= currentDayCountSpread) ||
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
                  // Preserve two eligible reserves where two are available.
                  // If fewer exist, preserve the actual available count and keep
                  // a numeric shortage as a warning rather than blocking allocation.
                  const minimumStandbyToPreserve = Math.min(2, Number(currentCount) || 0);
                  if (nextCount < minimumStandbyToPreserve) { preservesStandby = false; break; }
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

    // Final nationality repair: fairness swaps above may leave a same-nationality
    // pair even when an eligible opposite-nationality teacher exists. Repair each
    // unlocked seat independently, without weakening subject, date, stage, reserve,
    // manual-pin, or retained-roster constraints.
    let nationalityRepairCount = 0;
    for (const c of committees) {
      if (state.lockedCommittees?.[c.uid]) continue;
      if (!c.inv1 || !c.inv2 || !hasKnownNationality(c.inv1) ||
          !hasKnownNationality(c.inv2) || c.inv1.nat !== c.inv2.nat) continue;

      const tryRepairSeat = (slotKey, partner) => {
        const current = c[slotKey];
        const currentStats = current && teacherMap[current.id];
        if (!currentStats || currentStats.slots.length <= 1 || isMonitorSeatPinned(c, slotKey)) return false;

        const currentHours = currentStats.hours;
        const candidateHourSpread = values => {
          const totals = values.map(value => value.hours);
          return Math.max(...totals) - Math.min(...totals);
        };
        const beforeSpread = candidateHourSpread(Object.values(teacherMap));
        const eligible = allTeachers.filter(candidate => {
          if (candidate.id === current.id || candidate.id === partner.id ||
              !hasKnownNationality(candidate) || candidate.nat === partner.nat ||
              !isBaseEligibleForCommittee(candidate, c) ||
              hasSameDay(teacherMap[candidate.id], c) ||
              isTeacherPinnedAsStandbyOnDate(candidate.id, c.date)) return false;
          const candidateStats = teacherMap[candidate.id];
          if (!candidateStats) return false;
          // Nationality repair must never worsen the workload spread. Moving a
          // seat from a teacher with only slightly more hours can otherwise
          // create a new underloaded teacher and fail the fairness invariant.
          const projected = Object.values(teacherMap).map(stats => ({
            hours: stats.hours +
              (stats === currentStats ? -c.hours : 0) +
              (stats === candidateStats ? c.hours : 0)
          }));
          return candidateHourSpread(projected) <= beforeSpread;
        });
        const ordinary = eligible.filter(candidate => !isExamCrossScienceFallbackCandidate(candidate, c));
        const pool = ordinary.length ? ordinary : eligible;
        pool.sort((a, b) => {
          const aStats = teacherMap[a.id], bStats = teacherMap[b.id];
          if (aStats.hours !== bStats.hours) return aStats.hours - bStats.hours;
          if (aStats.daysSet.size !== bStats.daysSet.size) return aStats.daysSet.size - bStats.daysSet.size;
          return String(a.id).localeCompare(String(b.id));
        });
        const replacement = pool[0];
        if (!replacement) return false;

        currentStats.slots = currentStats.slots.filter(slot => slot.uid !== c.uid);
        teacherMap[replacement.id].slots.push(c);
        c[slotKey] = { ...replacement };
        recomputeOne(current.id);
        recomputeOne(replacement.id);
        nationalityRepairCount++;
        return true;
      };

      // Prefer replacing the more heavily loaded seat; never remove a teacher's
      // final assignment. The second attempt covers cases where only one seat is movable.
      const firstKey = (teacherMap[c.inv1.id]?.hours ?? 0) >= (teacherMap[c.inv2?.id]?.hours ?? -1) ? 'inv1' : 'inv2';
      const secondKey = firstKey === 'inv1' ? 'inv2' : 'inv1';
      const firstPartner = c[firstKey === 'inv1' ? 'inv2' : 'inv1'];
      if (!tryRepairSeat(firstKey, firstPartner)) {
        tryRepairSeat(secondKey, c[secondKey === 'inv1' ? 'inv2' : 'inv1']);
      }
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

    // Independently build the per-period standby plan. Keep at least two reserves
    // per period where staffing allows, with no teacher repeated on the same date.
    const standbyPlan = buildStandbyPlan(committees, Object.values(teacherMap), releaseMap);
    if (!standbyPlan.acceptable) {
      const shortage = standbyPlan.shortages[0];
      return {
        ok: false,
        error: shortage
          ? `يوجد تعارض في تعيين الاحتياط يوم ${shortage.date} (${shortage.label}): ${(shortage.issues || []).join('؛ ') || 'تعذر اعتماد تثبيت يدوي للاحتياط'}`
          : 'تعذر التحقق من سلامة تعيينات الاحتياط المثبتة.'
      };
    }

    const validation = ConstraintValidator.validateSchedule(committees, releaseMap);
    if (!validation.ok) return { ok: false, error: validation.violations.slice(0, 4).join('؛ ') || 'فشل التحقق المستقل من التوزيع' };
    const metrics = computeFairnessMetrics(Object.values(teacherMap), committees, validation);
    const compositeScore = metrics.safetyPct * 10 + metrics.hoursPct * 3 + metrics.daysPct * 2 + metrics.afternoonPct;
    const optimizationDiagnostics = {
      pass: 'Pass 5 / 2-Opt Local Search',
      acceptedExchangeCount,
      exchangeIterations,
      exchangeEvaluations,
      lastAcceptedExchangeType,
      acceptanceRule: 'كل تبادل يجب ألا يزيد فجوة الساعات أو فترات الظهيرة أو عدد أيام التكليف أو امتداد آخر يوم، وأن يحافظ على قيود الصلاحية والتثبيت والتجميد، ويحافظ على احتياطيين إذا كانا متاحين أصلاً، ويقبل فرق يوم مراقبة واحداً عند تعذر المساواة؛ ونقص العدد المستهدف يبقى تنبيهاً.'
    };
    return { ok: true, committees, validation, metrics, compositeScore, optimizationDiagnostics, standbyPlan, teacherStats: Object.values(teacherMap) };
  }
};
