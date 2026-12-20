// =========================================================================
// MODULE 6: Deterministic Multi-Strategy Allocation Engine
// =========================================================================
const AllocationEngine = {
  runStrategy(baseCommittees, allTeachers, releaseMap, sortMode, sharedGroups = []) {
    const iterator = this.runStrategyGenerator(baseCommittees, allTeachers, releaseMap, sortMode, sharedGroups);
    let step;
    do { step = iterator.next(); } while (!step.done);
    return step.value;
  },
  async runStrategyAsync(baseCommittees, allTeachers, releaseMap, sortMode, sharedGroups = []) {
    const iterator = this.runStrategyGenerator(baseCommittees, allTeachers, releaseMap, sortMode, sharedGroups);
    let step = iterator.next();
    while (!step.done) {
      // Let the browser paint status/progress and process input between bounded
      // optimization batches instead of monopolizing the main UI thread.
      await new Promise(resolve => setTimeout(resolve, 0));
      step = iterator.next();
    }
    return step.value;
  },
  *runStrategyGenerator(baseCommittees, allTeachers, releaseMap, sortMode, sharedGroups = []) {
    // A teacher ID is the identity key throughout allocation, reporting and
    // replacement eligibility. Collapse duplicate directory rows before computing
    // capacity or fairness so a repeated ID cannot inflate the roster denominator.
    const rosterById = new Map();
    (Array.isArray(allTeachers) ? allTeachers : []).forEach(teacher => {
      const id = String(teacher?.id || '').trim();
      if (!id) return;
      const current = rosterById.get(id);
      if (!current) {
        rosterById.set(id, { ...teacher, id });
        return;
      }
      current.excludedDates = [...new Set([
        ...(Array.isArray(current.excludedDates) ? current.excludedDates : []),
        ...(Array.isArray(teacher.excludedDates) ? teacher.excludedDates : [])
      ])];
      if (current.nat && teacher.nat && current.nat !== teacher.nat) {
        current.nat = 'غير محدد';
        current.nationalityNeedsReview = true;
      }
      if (String(current.subject || '') !== String(teacher.subject || '') ||
          String(current.directoryGroup || '') !== String(teacher.directoryGroup || '')) {
        current.subject = 'غير محدد (يلزم تحديد التخصص)';
        current.directoryGroup = 'unclassified';
        current.classificationNeedsReview = true;
      }
      current.duplicateDirectoryId = true;
    });
    allTeachers = [...rosterById.values()];
    const committees = baseCommittees.map(c => ({ ...c, inv1: null, inv2: null }));
    const teacherMap = {};
    allTeachers.forEach(t => {
      teacherMap[t.id] = {
        ...t, hours: 0, daysSet: new Set(), maxDayIdx: -1,
        afternoonCount: 0, slots: [], specialSlots: []
      };
    });

    const isAfternoon = c => c.startMin >= 600;
    const committeeDayPeriodKey = committee => {
      const period = String(committee.periodId || committee.periodNumber ||
        (Number(committee.startMin) >= 600 ? '2' : '1'));
      return String(committee.date || '') + '|' + period;
    };
    const sharedFamilyKey = teacher => {
      const releaseGroup = typeof getTeacherGradingReleaseGroupId === 'function'
        ? getTeacherGradingReleaseGroupId(teacher) : null;
      return String(releaseGroup || normalizeTeacherExamSubject(teacher?.subject || '') ||
        teacher?.directoryGroup || '__unclassified__');
    };
    const activeSharedGroups = (Array.isArray(sharedGroups) ? sharedGroups : [])
      .filter(group => group && group.enabled !== false)
      .map(group => {
        const ids = [...new Set((Array.isArray(group.teacherIds) ? group.teacherIds : [])
          .map(String).filter(id => Object.prototype.hasOwnProperty.call(teacherMap, id)))];
        const familyCounts = new Map();
        ids.forEach(id => {
          const key = sharedFamilyKey(teacherMap[id]);
          familyCounts.set(key, (familyCounts.get(key) || 0) + 1);
        });
        const maxFamilyCount = Math.max(0, ...familyCounts.values());
        const leadingFamilies = [...familyCounts.entries()]
          .filter(([, count]) => count === maxFamilyCount).map(([key]) => key);
        // A clear majority specialty becomes the synchronized core. Other
        // specialties remain exceptions and cannot weaken that core's pattern.
        const coreIds = leadingFamilies.length === 1 && maxFamilyCount >= 2
          ? ids.filter(id => sharedFamilyKey(teacherMap[id]) === leadingFamilies[0]) : [];
        return {
          id: String(group.id || ''),
          name: String(group.name || ''),
          ids,
          coreIds,
          strict: coreIds.length >= 2
        };
      })
      .filter(group => group.ids.length >= 2);
    const sharedGroupsByTeacher = new Map();
    activeSharedGroups.forEach(group => group.ids.forEach(id => {
      const list = sharedGroupsByTeacher.get(id) || [];
      list.push(group);
      sharedGroupsByTeacher.set(id, list);
    }));
    const strictSharedGroupTeacherIds = new Set(activeSharedGroups
      .filter(group => group.strict).flatMap(group => group.coreIds));
    const activeDates = [...new Set(baseCommittees.map(c => String(c.date || '')).filter(Boolean))].sort();
    // Shared-group fairness counts actual monitoring/special duties only.
    // Correction release remains a hard seat exclusion; it is not attendance.
    const sharedAttendanceDayKeys = (teacherId, slots) => {
      const id = String(teacherId);
      const days = new Set((slots || []).map(slot => String(slot.date || '')).filter(Boolean));
      (teacherMap[id]?.specialSlots || []).forEach(slot => days.add(String(slot.date || '')));
      return days;
    };
    const sharedMonitoringPeriodKeys = (teacherId, slots) => {
      const id = String(teacherId);
      const combined = [...(slots || []), ...(teacherMap[id]?.specialSlots || [])];
      return new Set(combined.map(committeeDayPeriodKey));
    };
    const setAlignmentCost = (left, right, weight) => {
      let cost = 0;
      for (const key of left) cost += right.has(key) ? -weight : weight;
      for (const key of right) if (!left.has(key)) cost += weight;
      return cost;
    };
    const sharedGroupCost = (group, slotsFor) => {
      const ids = group.strict ? group.coreIds : group.ids;
      let cost = 0;
      for (let i = 0; i < ids.length; i++) {
        const leftId = ids[i], leftSlots = slotsFor(leftId);
        for (let j = i + 1; j < ids.length; j++) {
          const rightId = ids[j], rightSlots = slotsFor(rightId);
          const comparableDates = sharedComparableDateKeys([leftId, rightId]);
          const leftDays = new Set([...sharedAttendanceDayKeys(leftId, leftSlots)]
            .filter(date => comparableDates.has(date)));
          const rightDays = new Set([...sharedAttendanceDayKeys(rightId, rightSlots)]
            .filter(date => comparableDates.has(date)));
          cost += setAlignmentCost(leftDays, rightDays, 100);
          const comparablePeriods = sharedComparablePeriodKeys([leftId, rightId]);
          const leftPeriods = new Set([...sharedMonitoringPeriodKeys(leftId, leftSlots)]
            .filter(key => comparablePeriods.has(key)));
          const rightPeriods = new Set([...sharedMonitoringPeriodKeys(rightId, rightSlots)]
            .filter(key => comparablePeriods.has(key)));
          cost += setAlignmentCost(leftPeriods, rightPeriods, 10);
        }
      }
      return cost;
    };
    const sharedGroupAlignmentDeltaForExchange = (lowId, lowSlots, highId, highSlots, strictOnly = false) => {
      const impactedGroups = new Set([
        ...(sharedGroupsByTeacher.get(String(lowId)) || []),
        ...(sharedGroupsByTeacher.get(String(highId)) || [])
      ].filter(group => !strictOnly || group.strict));
      if (!impactedGroups.size) return 0;
      const overrides = new Map([[String(lowId), lowSlots], [String(highId), highSlots]]);
      const beforeSlots = id => teacherMap[id]?.slots || [];
      const afterSlots = id => overrides.has(id) ? overrides.get(id) : beforeSlots(id);
      return [...impactedGroups].reduce((delta, group) =>
        delta + sharedGroupCost(group, afterSlots) - sharedGroupCost(group, beforeSlots), 0);
    };
    // A seat replacement must be checked against the current strict-cohort pattern
    // before mutating either teacher's slot list. A final validator remains as a
    // backstop, not as the first place this violation is discovered.
    const strictSharedGroupReplacementIsSafe = (currentId, replacementId, committee) => {
      const currentStats = teacherMap[String(currentId)];
      const replacementStats = teacherMap[String(replacementId)];
      if (!currentStats || !replacementStats || String(currentId) === String(replacementId)) return false;
      const currentNextSlots = currentStats.slots.filter(slot => slot.uid !== committee.uid);
      const replacementNextSlots = [...replacementStats.slots, committee];
      return sharedGroupAlignmentDeltaForExchange(
        String(currentId), currentNextSlots,
        String(replacementId), replacementNextSlots,
        true
      ) <= 0;
    };
    const sharedGroupMismatchForTeacher = (teacherId, slots) => {
      const id = String(teacherId || '');
      if (!sharedGroupsByTeacher.has(id)) return 0;
      let cost = 0;
      sharedGroupsByTeacher.get(id).forEach(group => {
        const ids = group.strict
          ? (group.coreIds.includes(id) ? group.coreIds : []) : group.ids;
        if (ids.length < 2) return;
        const slotsFor = memberId => memberId === id
          ? (slots || teacherMap[id]?.slots || []) : (teacherMap[memberId]?.slots || []);
        const partialGroup = { ...group, ids, strict: false };
        cost += sharedGroupCost(partialGroup, slotsFor);
      });
      return cost;
    };

    const coreStageIds = new Set(['grade9', 'grade10', 'grade11']);
    const specialCommitteeManager = typeof window !== 'undefined'
      ? window.ExamSpecialCommittee : null;
    // Read through the explicit current assignment array on every allocation.
    // getPrintRecords()/hasTeacherDutyOnDate() may reuse a reference-keyed UI
    // cache; nested assignment edits can change without replacing that array.
    // Passing the current array to getActiveRecords() deliberately rebuilds the
    // projected records so a fresh distribution cannot miss a newly assigned
    // special-committee teacher.
    const currentSpecialAssignments = Array.isArray(state.specialCommittee?.assignments)
      ? state.specialCommittee.assignments : undefined;
    const activeSpecialRecords = typeof specialCommitteeManager?.getActiveRecords === 'function'
      ? specialCommitteeManager.getActiveRecords(currentSpecialAssignments)
      : (specialCommitteeManager?.getPrintRecords?.() || []);
    // Special duties are reconciled by their real time intervals: an actual
    // overlap blocks a committee assignment, while a separate verified period
    // remains eligible. Missing/invalid times are treated as a conflict.
    // Grade 12 special workload remains separate from the 9–11 fairness ledger.
    const specialDutyRecordsByTeacher = new Map();
    activeSpecialRecords.forEach(record => {
      const date = String(record?.date || '').slice(0, 10).replace(/-/g, '/');
      if (!date) return;
      [...new Set([record?.inv1Id, record?.inv2Id, record?.inv1?.id, record?.inv2?.id]
        .map(value => String(value || '').trim()).filter(Boolean))].forEach(id => {
          const records = specialDutyRecordsByTeacher.get(id) || [];
          records.push(record);
          specialDutyRecordsByTeacher.set(id, records);
        });
    });
    const specialMinute = (numericValue, clockValue) => {
      if (numericValue !== null && numericValue !== undefined && String(numericValue).trim() !== '') {
        const value = Number(numericValue);
        return Number.isFinite(value) ? value : NaN;
      }
      const match = /^([01]\\d|2[0-3]):([0-5]\\d)$/.exec(String(clockValue || '').trim());
      return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
    };
    const reliableInterval = record => {
      const start = specialMinute(record?.startMin, record?.start);
      const end = specialMinute(record?.endMin, record?.end);
      return Number.isFinite(start) && Number.isFinite(end) &&
        start >= 0 && start < 1440 && end > 0 && end <= 1440 && end > start
        ? { start, end } : null;
    };
    const specialIntervals = record => {
      const segments = Array.isArray(record?.segments) && record.segments.length
        ? record.segments : [record];
      const intervals = segments.map(reliableInterval);
      return intervals.length && intervals.every(Boolean) ? intervals : null;
    };
    // A special committee blocks an ordinary committee only when its real
    // interval overlaps. Missing or malformed times remain a conservative
    // conflict: the allocator must never assume an unverified interval is free.
    const hasSpecialDutyConflict = (teacherId, committee) => {
      const id = String(teacherId || '').trim();
      const day = String(committee?.date || '').slice(0, 10).replace(/-/g, '/');
      if (!id || !day) return false;
      const records = (specialDutyRecordsByTeacher.get(id) || [])
        .filter(record => String(record?.date || '').slice(0, 10).replace(/-/g, '/') === day);
      if (!records.length) return false;
      const candidate = reliableInterval(committee);
      if (!candidate) return true;
      return records.some(record => {
        const intervals = specialIntervals(record);
        if (!intervals) return true;
        return intervals.some(interval =>
          candidate.start < interval.end && interval.start < candidate.end
        );
      });
    };
    const specialCoreRecords = activeSpecialRecords
      .filter(record => Array.isArray(record.stageIds) &&
        record.stageIds.some(stageId => coreStageIds.has(String(stageId))))
      .map(record => {
        const selectedStage = record.stageIds.map(String).find(stageId => coreStageIds.has(stageId));
        return {
          ...record,
          stageId: selectedStage,
          grade: String((state.examStages || []).find(stage => stage.id === selectedStage)?.label || selectedStage),
          committeeNum: 'خاصة',
          committeeLabel: 'اللجنة الخاصة',
          requiredMonitorCount: Number(record.requiredMonitorCount) === 2 ? 2 : 1,
          specialCommittee: true
        };
      });
    // Include special-committee dates in the fairness span as well as ordinary exam days.
    const fairnessDates = [...new Set([
      ...activeDates,
      ...specialCoreRecords.map(record => String(record.date || '')).filter(Boolean)
    ])].sort();
    const activeDateIndex = new Map(fairnessDates.map((date, index) => [date, index]));
    const specialSlotsByTeacher = new Map();
    specialCoreRecords.forEach(record => {
      [record.inv1, record.inv2].filter(Boolean).forEach(person => {
        const id = String(person.id || '');
        const tm = teacherMap[id];
        if (!tm) return;
        const date = String(record.date || '');
        const hours = Number(record.hours) || 0;
        tm.hours += hours;
        tm.daysSet.add(date);
        tm.maxDayIdx = Math.max(tm.maxDayIdx, activeDateIndex.get(date) ?? -1);
        if (Number(record.startMin) >= 600) tm.afternoonCount++;
        tm.specialSlots.push(record);
        const slots = specialSlotsByTeacher.get(id) || [];
        slots.push(record);
        specialSlotsByTeacher.set(id, slots);
      });
    });
    const specialMonitorHours = specialCoreRecords.reduce((sum, record) =>
      sum + (Number(record.hours) || 0) * getRequiredMonitorCount(record), 0);
    const totalWorkHours = baseCommittees.reduce((sum, c) =>
      sum + (Number(c.hours) || 0) * getRequiredMonitorCount(c), 0) + specialMonitorHours;
    const averageWorkHours = allTeachers.length ? totalWorkHours / allTeachers.length : 0;
    // Ordinary auto-allocation slots are one duty per day. Any active
    // special-committee duty also reserves the teacher for that whole date;
    // non-overlapping same-day exceptions belong only to explicit editor moves.
    const hasSameDay = (tm, c) =>
      (tm?.slots || []).some(slot => String(slot.date || '') === String(c.date || ''));
    const hasOverlap = (tm, c) =>
      [...(tm?.slots || []), ...(tm?.specialSlots || [])].some(slot =>
        String(slot.date || '') === String(c.date || '') &&
        Number.isFinite(Number(slot.startMin)) && Number.isFinite(Number(slot.endMin)) &&
        Number.isFinite(Number(c.startMin)) && Number.isFinite(Number(c.endMin)) &&
        Math.max(Number(slot.startMin), Number(c.startMin)) <
          Math.min(Number(slot.endMin), Number(c.endMin))
      );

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

    // Only pins accepted by the current eligibility pass may protect a seat
    // from fairness swaps. A stale raw lock must not become active merely because
    // the allocator independently selected the same teacher ID.
    const acceptedMonitorSeatPins = new Set();
    const monitorSeatPinKey = (committee, role, id) =>
      JSON.stringify([String(committee.uid), role, String(id)]);
    const isMonitorSeatPinned = (committee, role) =>
      !!committee[role]?.id &&
      acceptedMonitorSeatPins.has(monitorSeatPinKey(committee, role, committee[role].id));
    const tById = Object.fromEntries(allTeachers.map(t => [t.id, t]));
    const unlocked = committees.filter(c => !c.inv1 || (getRequiredMonitorCount(c) === 2 && !c.inv2));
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
    // Auto-generated core allocation reserves the teacher for the entire date
    // whenever the teacher has a special-committee duty. The interval-aware
    // exception belongs only to the interactive editor's explicit manual moves.
    const baseEligibilityByTeacher = new Map();
    for (const teacher of allTeachers) {
      const byCommittee = new Map();
      for (const committee of committees) {
        const requiredNationality = getRequiredMonitorNationality(committee);
        const hasResolvableClassification = teacher.classificationNeedsReview !== true ||
          !!getTeacherDirectorySubjectClassification(teacher.subject);
        byCommittee.set(committee.uid,
          hasResolvableClassification &&
          (!requiredNationality || (teacher.nat === requiredNationality && teacher.nationalityNeedsReview !== true)) &&
          teacherCanMonitorExamStage(teacher, committee.stageId || committee.grade) &&
          !isCoreTeacherUnavailableOnDate(teacher, committee.date, committee) &&
          !hasSpecialDutyConflict(teacher.id, committee) &&
          !ConstraintValidator.isExcused(teacher, committee.date) &&
          !ConstraintValidator.isSubjectConflict(teacher, committee) &&
          !ConstraintValidator.isGradingReleaseDay(teacher, committee.date, releaseMap));
      }
      baseEligibilityByTeacher.set(teacher.id, byCommittee);
    }
    // Reuse the immutable eligibility matrix in every fairness pass. Subject,
    // stage, excuse and correction-release eligibility rules do not change
    // during an allocation run; only same-day occupancy changes.
    const isBaseEligibleForCommittee = (teacher, c) =>
      baseEligibilityByTeacher.get(teacher.id)?.get(c.uid) === true;

    // Compare shared-team patterns only where all members have a real eligible
    // monitoring opportunity. Correction days are excluded by base eligibility,
    // but never add a synthetic attendance day to the fairness calculation.
    const sharedComparableDateKeys = teacherIds => new Set(activeDates.filter(date =>
      teacherIds.every(id => {
        const teacher = teacherMap[String(id)];
        if (!teacher) return false;
        if ((teacher.specialSlots || []).some(slot => String(slot.date || '') === date)) return true;
        return baseCommittees.some(committee =>
          String(committee.date || '') === date && isBaseEligibleForCommittee(teacher, committee)
        );
      })
    ));
    const sharedComparablePeriodKeys = teacherIds => {
      const keys = [...new Set(baseCommittees.map(committeeDayPeriodKey))];
      return new Set(keys.filter(key => teacherIds.every(id => {
        const teacher = teacherMap[String(id)];
        if (!teacher) return false;
        if ((teacher.specialSlots || []).some(slot => committeeDayPeriodKey(slot) === key)) return true;
        return baseCommittees.some(committee =>
          committeeDayPeriodKey(committee) === key && isBaseEligibleForCommittee(teacher, committee)
        );
      })));
    };

    // Keep a manual pin only if it still satisfies every current eligibility
    // rule. Removed teachers, changed nationality/subject eligibility, excuses,
    // grading-release dates and obsolete seats are reallocated automatically.
    const lockCandidates = [];
    const invalidatedManualPins = [];
    const lockUsageByTeacherDate = new Map();
    for (const committee of committees) {
      const lock = state.lockedCommittees[committee.uid];
      if (!lock) continue;
      if (getRequiredMonitorCount(committee) !== 2 && lock.inv2Id) {
        invalidatedManualPins.push({
          committeeUid: String(committee.uid), role: 'inv2',
          teacherId: String(lock.inv2Id), reason: 'seat_no_longer_required'
        });
      }
      const roles = [
        ['inv1', lock.inv1Id],
        ['inv2', getRequiredMonitorCount(committee) === 2 ? lock.inv2Id : null]
      ];
      const sameCommitteeIds = roles.map(([, id]) => id).filter(Boolean).map(String);
      const duplicateWithinCommittee = new Set(sameCommitteeIds).size !== sameCommitteeIds.length;
      for (const [role, rawId] of roles) {
        const id = String(rawId || '');
        if (!id) continue;
        const teacher = tById[id];
        if (duplicateWithinCommittee) {
          invalidatedManualPins.push({ committeeUid: String(committee.uid), role, teacherId: id, reason: 'duplicate_within_committee' });
          continue;
        }
        if (!teacher) {
          invalidatedManualPins.push({ committeeUid: String(committee.uid), role, teacherId: id, reason: 'teacher_not_in_current_roster' });
          continue;
        }
        if (!isBaseEligibleForCommittee(teacher, committee)) {
          invalidatedManualPins.push({ committeeUid: String(committee.uid), role, teacherId: id, reason: 'ineligible_under_current_policy' });
          continue;
        }
        const key = id + '|' + String(committee.date || '');
        const list = lockUsageByTeacherDate.get(key) || [];
        list.push({ committee, role, teacher });
        lockUsageByTeacherDate.set(key, list);
        lockCandidates.push({ committee, role, teacher, key });
      }
    }
    // A teacher pinned into more than one committee on the same day invalidates
    // all of those pins; neither old assignment wins by array order.
    const conflictingLockKeys = new Set(
      [...lockUsageByTeacherDate.entries()].filter(([, uses]) => uses.length > 1).map(([key]) => key)
    );
    lockCandidates.forEach(({ committee, role, teacher, key }) => {
      if (conflictingLockKeys.has(key)) {
        invalidatedManualPins.push({
          committeeUid: String(committee.uid), role, teacherId: String(teacher.id),
          reason: 'same_day_duplicate_manual_pin'
        });
        return;
      }
      assignSlot(teacher, committee, role === 'inv1' ? 1 : 2);
      acceptedMonitorSeatPins.add(monitorSeatPinKey(committee, role, teacher.id));
    });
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
      !hasSameDay(teacherMap[teacher.id], c) &&
      !hasOverlap(teacherMap[teacher.id], c) &&
      sharedGroupAllowsAssignment(String(teacher.id), c);

    // A majority-specialty cohort may open a new day/period only when every
    // core member can occupy a distinct eligible seat in that same period.
    // If a cohort is already partially placed, remaining members must first
    // complete that existing day/period before a new one is opened.
    const sharedGroupCanFitAtPeriod = (groupIds, targetCommittee) => {
      const targetDate = String(targetCommittee.date || '');
      const targetKey = committeeDayPeriodKey(targetCommittee);
      if (!groupIds.length) return false;
      // Compare every core member, including those not yet assigned. If
      // patterns are incomplete, complete a day/period already started by one
      // member before opening an unrelated one. A fully aligned cohort may
      // open a new day/period only when all remaining members fit there.
      // Keep empty member patterns in the comparison. When only one core
      // teacher has been placed, the remaining peers must complete that
      // existing day/period; they must not start an unrelated day just because
      // there is only one non-empty pattern so far. When an aligned cohort
      // opens a new day, the next members may complete that in-progress day.
      const targetPeriodCommittees = committees.filter(committee =>
        committeeDayPeriodKey(committee) === targetKey
      );
      // Members with no possible seat in this period do not skew the cohort
      // pattern. Existing same-day duties stay in the comparison.
      const participatingGroupIds = groupIds.filter(id => {
        const teacher = teacherMap[id];
        if (!teacher) return false;
        if ((teacher.slots || []).some(slot => String(slot.date || '') === targetDate)) return true;
        if ((teacher.specialSlots || []).some(slot => String(slot.date || '') === targetDate)) return true;
        return targetPeriodCommittees.some(committee => isBaseEligibleForCommittee(teacher, committee));
      });
      if (!participatingGroupIds.length) return false;
      const assignedDaySets = participatingGroupIds.map(id =>
        sharedAttendanceDayKeys(id, teacherMap[id]?.slots || [])
      );
      const existingDays = new Set(assignedDaySets.flatMap(set => [...set]));
      const dayPatternsAligned = assignedDaySets.every(set =>
        set.size === assignedDaySets[0].size &&
        [...assignedDaySets[0]].every(day => set.has(day))
      );
      if (existingDays.size && !dayPatternsAligned && !existingDays.has(targetDate)) return false;

      const assignedPeriodSets = participatingGroupIds.map(id =>
        sharedMonitoringPeriodKeys(id, teacherMap[id]?.slots || [])
      );
      const existingPeriods = new Set(assignedPeriodSets.flatMap(set => [...set]));
      const periodPatternsAligned = assignedPeriodSets.every(set =>
        set.size === assignedPeriodSets[0].size &&
        [...assignedPeriodSets[0]].every(key => set.has(key))
      );
      if (existingPeriods.size && !periodPatternsAligned && !existingPeriods.has(targetKey)) return false;

      const missingIds = [];
      for (const id of participatingGroupIds) {
        const sameDateSlots = (teacherMap[id]?.slots || []).filter(slot =>
          String(slot.date || '') === targetDate);
        if (sameDateSlots.length) {
          if (!sameDateSlots.some(slot => committeeDayPeriodKey(slot) === targetKey)) return false;
          continue;
        }
        missingIds.push(id);
      }
      if (!missingIds.length) return true;

      const availableSeats = [];
      targetPeriodCommittees.forEach(committee => {
          if (!committee.inv1) availableSeats.push({ committee, role: 'inv1' });
          if (getRequiredMonitorCount(committee) === 2 && !committee.inv2) {
            availableSeats.push({ committee, role: 'inv2' });
          }
        });
      if (availableSeats.length < missingIds.length) return false;
      const options = missingIds.map(id => ({
        id,
        seats: availableSeats.filter(seat =>
          isBaseEligibleForCommittee(teacherMap[id], seat.committee) &&
          !hasSameDay(teacherMap[id], seat.committee))
      })).sort((left, right) => left.seats.length - right.seats.length);
      if (options.some(option => !option.seats.length)) return false;
      const used = new Set();
      const canMatch = index => {
        if (index >= options.length) return true;
        for (const seat of options[index].seats) {
          const seatKey = String(seat.committee.uid) + '|' + seat.role;
          if (used.has(seatKey)) continue;
          used.add(seatKey);
          if (canMatch(index + 1)) return true;
          used.delete(seatKey);
        }
        return false;
      };
      return canMatch(0);
    };
    const sharedGroupAllowsAssignment = (teacherId, committee) =>
      (sharedGroupsByTeacher.get(String(teacherId)) || []).every(group =>
        !group.strict || !group.coreIds.includes(String(teacherId)) ||
        sharedGroupCanFitAtPeriod(group.coreIds, committee)
      );
    const sharedGroupFitPriority = (teacherId, committee) => {
      const id = String(teacherId || '');
      return (sharedGroupsByTeacher.get(id) || []).some(group =>
        group.strict && group.coreIds.includes(id) &&
        sharedGroupCanFitAtPeriod(group.coreIds, committee)
      ) ? 1 : 0;
    };
    // Nationality is a pairing preference during initial assignment, not a hard
    // constraint for fairness optimization. Workload and one-duty-per-day rules
    // take precedence; the final repair pass restores mixed pairs when possible
    // without worsening the workload spread.
    const diagnoseNoCandidate = (committee, excludeId = null) => {
      const staticEligible = allTeachers.filter(t => isBaseEligibleForCommittee(t, committee));
      const assignedToday = staticEligible.filter(t => hasSameDay(teacherMap[t.id], committee));
      const requiredNationality = getRequiredMonitorNationality(committee);
      const counts = {
        roster: allTeachers.length,
        requiredNationality: requiredNationality || null,
        blockedByNationality: requiredNationality
          ? allTeachers.filter(t => t.nat !== requiredNationality || t.nationalityNeedsReview === true).length
          : 0,
        staticEligible: staticEligible.length,
        alreadyAssignedToday: assignedToday.length,
        freeAfterSameDayRule: staticEligible.filter(t =>
          String(t.id) !== String(excludeId) && !hasSameDay(teacherMap[t.id], committee)
        ).length,
        blockedByStrictSharedGroup: staticEligible.filter(t =>
          String(t.id) !== String(excludeId) && !hasSameDay(teacherMap[t.id], committee) &&
          strictSharedGroupTeacherIds.has(String(t.id)) &&
          !sharedGroupAllowsAssignment(String(t.id), committee)
        ).length,
        blockedByStage: allTeachers.filter(t => !teacherCanMonitorExamStage(t, committee.stageId || committee.grade)).length,
        blockedByOwnSubject: allTeachers.filter(t => ConstraintValidator.isSubjectConflict(t, committee)).length,
        blockedByCorrectionRelease: allTeachers.filter(t => ConstraintValidator.isGradingReleaseDay(t, committee.date, releaseMap)).length,
        blockedByExcuse: allTeachers.filter(t => ConstraintValidator.isExcused(t, committee.date)).length,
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

    function pickDeterministic(pool, c, excludeId, pairedTeacher = null) {
      const curDayIdx = (activeDateIndex.get(c.date) ?? -1);
      const aft = isAfternoon(c);
      // Hard constraints: no same-day double duty, no subject conflict, no excuse,
      // and no monitoring on the teacher's next-day correction release.
      const eligibleCandidates = pool.filter(t => isEligibleForCommittee(t, c, excludeId));
      const ordinaryCandidates = eligibleCandidates.filter(t => !isExamCrossScienceFallbackCandidate(t, c));
      let candidates = ordinaryCandidates.length ? ordinaryCandidates : eligibleCandidates;
      if (!candidates.length) return null;
      const pairedNationality = hasKnownNationality(pairedTeacher) ? pairedTeacher.nat : null;

      candidates.sort((a, b) => {
        const ta = teacherMap[a.id];
        const tb = teacherMap[b.id];
        const groupPriorityA = sharedGroupFitPriority(a.id, c);
        const groupPriorityB = sharedGroupFitPriority(b.id, c);
        if (groupPriorityA !== groupPriorityB) return groupPriorityB - groupPriorityA;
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
        // Shared transport groups are an advisory tie-break only. Workload,
        // rest, eligibility and all hard constraints retain priority.
        const groupCostA = sharedGroupMismatchForTeacher(a.id, [...ta.slots, c]);
        const groupCostB = sharedGroupMismatchForTeacher(b.id, [...tb.slots, c]);
        if (groupCostA !== groupCostB) return groupCostA - groupCostB;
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
      return candidates[0];
    }

    for (const c of unlocked) {
      if (!c.inv1) {
        const t1 = pickDeterministic(allTeachers, c, c.inv2?.id || null, c.inv2 || null);
        if (!t1) return { ok: false, error: `تعذر توفير مراقب أول للجنة ${c.committeeNum} (${c.subject}) يوم ${c.date}`, diagnostics: diagnoseNoCandidate(c, c.inv2?.id || null) };
        assignSlot(t1, c, 1);
      }
      if (getRequiredMonitorCount(c) === 2 && !c.inv2) {
        const t2 = pickDeterministic(allTeachers, c, c.inv1?.id || null, c.inv1 || null);
        // A missing configured second monitor is repairable and does not discard
        // the remaining committees in this distribution pass.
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
      // Rebuild from both ledgers: otherwise a fairness swap silently erases
      // the already-approved special-committee hours from the core workload.
      const dutySlots = [...t.slots, ...(t.specialSlots || [])];
      t.hours = dutySlots.reduce((sum, slot) => sum + (Number(slot.hours) || 0), 0);
      t.daysSet = new Set(dutySlots.map(slot => String(slot.date || '')).filter(Boolean));
      t.maxDayIdx = dutySlots.reduce((max, slot) =>
        Math.max(max, activeDateIndex.get(String(slot.date || '')) ?? -1), -1);
      t.afternoonCount = dutySlots.filter(slot => isAfternoon(slot)).length;
    };

    // Coverage pass: if the roster is smaller than the available monitor slots,
    // give every retained teacher at least one real committee before repeating a teacher.
    // This keeps provisional records in the distribution too; final print still requires
    // their nationality and subject classification to be confirmed.
    const totalRequiredSeats = committees.reduce((sum, committee) => sum + getRequiredMonitorCount(committee), 0);
    if (totalRequiredSeats >= allTeachers.length) {
      const unassigned = Object.values(teacherMap).filter(t => t.slots.length === 0)
        .sort((a, b) => a.id.localeCompare(b.id));
      for (const candidate of unassigned) {
        // Roster coverage must not add only one member of a synchronized core.
        if (strictSharedGroupTeacherIds.has(String(candidate.id))) continue;
        let placed = false;
        const candidateRecord = allTeachers.find(t => t.id === candidate.id);
        const orderedCommittees = committees.filter(c =>
          (!isMonitorSeatPinned(c, 'inv1') || !isMonitorSeatPinned(c, 'inv2'))
        ).slice().sort((a, b) => b.hours - a.hours || a.date.localeCompare(b.date));
        const replacementOptions = [];
        for (const c of orderedCommittees) {
          if (!isEligibleForCommittee(candidateRecord, c)) continue;
          for (const role of [1, 2]) {
            if (role === 2 && getRequiredMonitorCount(c) === 1) continue;
            const slotKey = role === 1 ? 'inv1' : 'inv2';
            const roleName = slotKey;
            if (isMonitorSeatPinned(c, roleName)) continue;
            const current = c[slotKey];
            const other = c[role === 1 ? 'inv2' : 'inv1'];
            if (!current || !teacherMap[current.id] || teacherMap[current.id].slots.length <= 1) continue;
            if (!strictSharedGroupReplacementIsSafe(current.id, candidate.id, c)) continue;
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
    let fairnessWorkSinceYield = 0;
    const FAIRNESS_WORK_PER_SLICE = 1000;
    for (let iter = 0; iter < 600; iter++) {
      if (iter % 8 === 0) yield;
      const list = Object.values(teacherMap).sort((a, b) => b.hours - a.hours || b.daysSet.size - a.daysSet.size);
      const maxT = list[0], minT = list[list.length - 1];
      if (maxT.hours - minT.hours <= 0.5 && maxT.daysSet.size - minT.daysSet.size <= 1) break;

      let improved = false;
      for (const cMax of maxT.slots) {
        if (!cMax.inv1) continue;
        const isInv1Max = cMax.inv1.id === maxT.id;
        const maxRole = isInv1Max ? 'inv1' : 'inv2';
        if (isMonitorSeatPinned(cMax, maxRole)) continue;
        if (!teacherCanMonitorExamStage(minT, cMax.stageId || cMax.grade) || isCoreTeacherUnavailableOnDate(minT, cMax.date, cMax) || hasSpecialDutyConflict(minT.id, cMax) || ConstraintValidator.isExcused(minT, cMax.date) || ConstraintValidator.isSubjectConflict(minT, cMax) || ConstraintValidator.isGradingReleaseDay(minT, cMax.date, releaseMap)) continue;
        if (cMax.inv1.id === minT.id || cMax.inv2?.id === minT.id) continue;
        const otherPartner = isInv1Max ? cMax.inv2 : cMax.inv1;

        // Never remove a teacher's final monitoring assignment during a fairness transfer.
        // Retained teachers must remain represented in the final monitoring roster.
        if (maxT.slots.length > 1 && !hasSameDay(minT, cMax) &&
            (maxT.hours - minT.hours > cMax.hours - 0.01)) {
          const nextMaxSlots = maxT.slots.filter(s => s.uid !== cMax.uid);
          const nextMinSlots = [...minT.slots, cMax];
          if (sharedGroupAlignmentDeltaForExchange(maxT.id, nextMaxSlots, minT.id, nextMinSlots, true) > 0) continue;
          maxT.slots = nextMaxSlots;
          minT.slots.push(cMax);
          if (isInv1Max) cMax.inv1 = { ...minT };
          else cMax.inv2 = { ...minT };
          recomputeOne(maxT.id); recomputeOne(minT.id);
          improved = true; break;
        }

        for (const cMin of minT.slots) {
          if (++fairnessWorkSinceYield >= FAIRNESS_WORK_PER_SLICE) {
            fairnessWorkSinceYield = 0;
            yield;
          }
          if (!cMin.inv1) continue;
          const isInv1Min = cMin.inv1.id === minT.id;
          const minRole = isInv1Min ? 'inv1' : 'inv2';
          if (isMonitorSeatPinned(cMin, minRole)) continue;
          if (cMax.hours <= cMin.hours) continue;
          if (!teacherCanMonitorExamStage(maxT, cMin.stageId || cMin.grade) || isCoreTeacherUnavailableOnDate(maxT, cMin.date, cMin) || hasSpecialDutyConflict(maxT.id, cMin) || ConstraintValidator.isExcused(maxT, cMin.date) || ConstraintValidator.isSubjectConflict(maxT, cMin) || ConstraintValidator.isGradingReleaseDay(maxT, cMin.date, releaseMap)) continue;
          if (cMin.inv1.id === maxT.id || cMin.inv2?.id === maxT.id) continue;
          const otherForMax = isInv1Max ? cMax.inv2 : cMax.inv1;
          const otherForMin = isInv1Min ? cMin.inv2 : cMin.inv1;

          const maxFreeForMin = !maxT.slots.some(s => s.uid !== cMax.uid && s.date === cMin.date);
          const minFreeForMax = !minT.slots.some(s => s.uid !== cMin.uid && s.date === cMax.date);
          if (!maxFreeForMin || !minFreeForMax) continue;
          if (Math.abs((maxT.hours - cMax.hours + cMin.hours) - (minT.hours - cMin.hours + cMax.hours)) < Math.abs(maxT.hours - minT.hours)) {
            const nextMaxSlots = maxT.slots.filter(s => s.uid !== cMax.uid).concat(cMin);
            const nextMinSlots = minT.slots.filter(s => s.uid !== cMin.uid).concat(cMax);
            if (sharedGroupAlignmentDeltaForExchange(maxT.id, nextMaxSlots, minT.id, nextMinSlots, true) > 0) continue;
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
        if (!cLate.inv1) continue;
        const lateIsInv1 = cLate.inv1.id === lateT.id;
        const lateRole = lateIsInv1 ? 'inv1' : 'inv2';
        if (isMonitorSeatPinned(cLate, lateRole)) continue;
        if ((activeDateIndex.get(String(cLate.date || '')) ?? -1) !== lateT.maxDayIdx) continue;
        if (!isBaseEligibleForCommittee(earlyT, cLate)) continue;
        if (cLate.inv1.id === earlyT.id || cLate.inv2?.id === earlyT.id) continue;
        for (const cEarly of earlyT.slots) {
          if (++fairnessWorkSinceYield >= FAIRNESS_WORK_PER_SLICE) {
            fairnessWorkSinceYield = 0;
            yield;
          }
          if (!cEarly.inv1) continue;
          const earlyIsInv1 = cEarly.inv1.id === earlyT.id;
          const earlyRole = earlyIsInv1 ? 'inv1' : 'inv2';
          if (isMonitorSeatPinned(cEarly, earlyRole)) continue;
          if (Math.abs(cLate.hours - cEarly.hours) > 0.01) continue;
          if ((activeDateIndex.get(String(cEarly.date || '')) ?? -1) >= lateT.maxDayIdx - 1) continue;
          if (!isBaseEligibleForCommittee(lateT, cEarly)) continue;
          if (cEarly.inv1.id === lateT.id || cEarly.inv2?.id === lateT.id) continue;
          const isInv1Late = cLate.inv1.id === lateT.id, isInv1Early = earlyIsInv1;
          const otherForLate = isInv1Late ? cLate.inv2 : cLate.inv1;
          const otherForEarly = isInv1Early ? cEarly.inv2 : cEarly.inv1;
          if (earlyT.slots.some(x => x.uid !== cEarly.uid && x.date === cLate.date)) continue;
          if (lateT.slots.some(x => x.uid !== cLate.uid && x.date === cEarly.date)) continue;
          const nextEarlySlots = earlyT.slots.filter(x => x.uid !== cEarly.uid).concat(cLate);
          const nextLateSlots = lateT.slots.filter(x => x.uid !== cLate.uid).concat(cEarly);
          if (sharedGroupAlignmentDeltaForExchange(earlyT.id, nextEarlySlots, lateT.id, nextLateSlots, true) > 0) continue;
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
    const exchangeTeacherRecords = Object.fromEntries(allTeachers.map(t => [t.id, t]));

    const countValues = values => {
      const counts = new Map();
      values.forEach(value => counts.set(value, (counts.get(value) || 0) + 1));
      return counts;
    };
    // Build the immutable part of each teacher's date ledger once per sweep.
    // Pass 5 evaluates hundreds of thousands of candidate exchanges; creating
    // fresh Sets and scanning every slot for every candidate was the dominant
    // cost, while the exact day-count and last-day constraints can be projected
    // from these compact indexes in constant time.
    const buildExchangeProjection = teacher => {
      const dutySlots = [...teacher.slots, ...(teacher.specialSlots || [])];
      const dateCounts = new Map();
      dutySlots.forEach(slot => {
        const date = String(slot.date || '');
        if (date) dateCounts.set(date, (dateCounts.get(date) || 0) + 1);
      });
      // A removed assignment changes the latest occupied date only if it is
      // the unique slot on the highest indexed day. Track the top two indexes
      // once, instead of rescanning the entire duty ledger for every slot.
      let highestIndex = -1;
      let secondHighestIndex = -1;
      let highestIndexCount = 0;
      const slotDateIndexes = new Map();
      dutySlots.forEach(slot => {
        const index = activeDateIndex.get(String(slot.date || '')) ?? -1;
        slotDateIndexes.set(slot, index);
        if (index > highestIndex) {
          secondHighestIndex = highestIndex;
          highestIndex = index;
          highestIndexCount = 1;
        } else if (index === highestIndex) {
          highestIndexCount++;
        } else if (index > secondHighestIndex) {
          secondHighestIndex = index;
        }
      });
      const maxIndexWithoutSlot = new Map();
      teacher.slots.forEach(removedSlot => {
        const removedIndex = slotDateIndexes.get(removedSlot) ?? -1;
        maxIndexWithoutSlot.set(removedSlot,
          removedIndex === highestIndex && highestIndexCount === 1
            ? secondHighestIndex
            : highestIndex);
      });
      return { dateCounts, maxIndexWithoutSlot, dayCount: dateCounts.size };
    };
    const projectedDayCount = (projection, removedSlot, incomingSlot) => {
      const fromDate = String(removedSlot.date || '');
      const toDate = String(incomingSlot.date || '');
      if (!fromDate || !toDate || fromDate === toDate) return projection.dayCount;
      const fromCount = projection.dateCounts.get(fromDate) || 0;
      const toCount = projection.dateCounts.get(toDate) || 0;
      return projection.dayCount - Number(fromCount === 1) + Number(toCount === 0);
    };
    const spreadAfterExchange = (counts, oldA, oldB, newA, newB) => {
      // Avoid allocating a Set for each of the four spread checks performed
      // on every candidate pair. Existing buckets are scanned once; only
      // genuinely new buckets need separate consideration.
      let min = Infinity, max = -Infinity;
      for (const [value, current] of counts) {
        const projected = current -
          Number(oldA === value) - Number(oldB === value) +
          Number(newA === value) + Number(newB === value);
        if (projected > 0) { min = Math.min(min, value); max = Math.max(max, value); }
      }
      if (!counts.has(newA)) {
        const projected = Number(newA === newA) + Number(newB === newA) -
          Number(oldA === newA) - Number(oldB === newA);
        if (projected > 0) { min = Math.min(min, newA); max = Math.max(max, newA); }
      }
      if (newB !== newA && !counts.has(newB)) {
        const projected = Number(newA === newB) + Number(newB === newB) -
          Number(oldA === newB) - Number(oldB === newB);
        if (projected > 0) { min = Math.min(min, newB); max = Math.max(max, newB); }
      }
      return max - min;
    };

    let acceptedExchangeCount = 0;
    let lastAcceptedExchangeType = null;
    let exchangeIterations = 0;
    let exchangeEvaluations = 0;
    let exchangeWorkSinceYield = 0;
    const EXCHANGE_WORK_PER_SLICE = 1000;
    // Preserve the complete search and all strategy variants, but yield inside
    // the nested pair scan so one dense sweep cannot monopolize the UI thread.
    const MAX_EXCHANGE_ITERATIONS = 120;
    for (let iter = 0; iter < MAX_EXCHANGE_ITERATIONS; iter++) {
      // Yield after every bounded local-search sweep so even dense rosters
      // never monopolize the main thread while evaluating pair exchanges.
      yield;
      exchangeIterations++;
      const list = Object.values(teacherMap).filter(t => t.slots.length > 0)
        .sort((a, b) => a.hours - b.hours || a.id.localeCompare(b.id));
      const hourCounts = countValues(list.map(t => Math.round(t.hours * 100)));
      const afternoonCounts = countValues(list.map(t => t.afternoonCount));
      const dayCountCounts = countValues(list.map(t => t.daysSet.size));
      const dayEndCounts = countValues(list.map(t => t.maxDayIdx));
      const exchangeProjections = new Map(list.map(teacher =>
        [String(teacher.id), buildExchangeProjection(teacher)]
      ));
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
      let bestSharedGroupDelta = Infinity;
      for (let i = 0; i < list.length; i++) {
        const lowT = list[i];
        for (let j = i + 1; j < list.length; j++) {
          const highT = list[j];
          if (highT.hours < lowT.hours + 0.01) continue;
          for (const cLow of lowT.slots) {
            if (!cLow.inv1) continue;
            const lowRole = cLow.inv1?.id === lowT.id ? 'inv1' : (cLow.inv2?.id === lowT.id ? 'inv2' : null);
            if (!lowRole || isMonitorSeatPinned(cLow, lowRole)) continue;
            for (const cHigh of highT.slots) {
              if (!cHigh.inv1) continue;
              exchangeEvaluations++;
              if (++exchangeWorkSinceYield >= EXCHANGE_WORK_PER_SLICE) {
                exchangeWorkSinceYield = 0;
                yield;
              }
              if (cLow.uid === cHigh.uid) continue;
              const highRole = cHigh.inv1?.id === highT.id ? 'inv1' : (cHigh.inv2?.id === highT.id ? 'inv2' : null);
              if (!highRole || isMonitorSeatPinned(cHigh, highRole)) continue;

              if (lowT.slots.some(s => s.uid !== cLow.uid && s.date === cHigh.date) ||
                  highT.slots.some(s => s.uid !== cHigh.uid && s.date === cLow.date)) continue;
              if (!isBaseEligibleForCommittee(highT, cLow) ||
                  !isBaseEligibleForCommittee(lowT, cHigh)) continue;
              const otherForLow = lowRole === 'inv1' ? cLow.inv2 : cLow.inv1;
              const otherForHigh = highRole === 'inv1' ? cHigh.inv2 : cHigh.inv1;
              const nextLowHours = lowT.hours - cLow.hours + cHigh.hours;
              const nextHighHours = highT.hours - cHigh.hours + cLow.hours;
              const hourDelta = nextLowHours * nextLowHours + nextHighHours * nextHighHours -
                lowT.hours * lowT.hours - highT.hours * highT.hours;
              if (hourDelta > 0.0001) continue;

              const nextLowAfternoon = lowT.afternoonCount - Number(isAfternoon(cLow)) + Number(isAfternoon(cHigh));
              const nextHighAfternoon = highT.afternoonCount - Number(isAfternoon(cHigh)) + Number(isAfternoon(cLow));
              const afternoonDelta = nextLowAfternoon * nextLowAfternoon + nextHighAfternoon * nextHighAfternoon -
                lowT.afternoonCount * lowT.afternoonCount - highT.afternoonCount * highT.afternoonCount;
              const lowProjection = exchangeProjections.get(String(lowT.id));
              const highProjection = exchangeProjections.get(String(highT.id));
              const nextLowDayCount = projectedDayCount(lowProjection, cLow, cHigh);
              const nextHighDayCount = projectedDayCount(highProjection, cHigh, cLow);
              const dayCountDelta = nextLowDayCount * nextLowDayCount + nextHighDayCount * nextHighDayCount -
                lowT.daysSet.size * lowT.daysSet.size - highT.daysSet.size * highT.daysSet.size;
              const combinedDelta = hourDelta + afternoonDelta * 0.1 + dayCountDelta * 0.15;
              const fairnessImproves = combinedDelta < bestDelta - 0.0000001;
              const nextLowSlots = lowT.slots.filter(slot => slot.uid !== cLow.uid).concat(cHigh);
              const nextHighSlots = highT.slots.filter(slot => slot.uid !== cHigh.uid).concat(cLow);

              const nextLowMaxDay = Math.max(
                lowProjection.maxIndexWithoutSlot.get(cLow) ?? -1,
                activeDateIndex.get(String(cHigh.date || '')) ?? -1
              );
              const nextHighMaxDay = Math.max(
                highProjection.maxIndexWithoutSlot.get(cHigh) ?? -1,
                activeDateIndex.get(String(cLow.date || '')) ?? -1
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

              const strictGroupDelta = sharedGroupAlignmentDeltaForExchange(
                lowT.id, nextLowSlots, highT.id, nextHighSlots, true
              );
              // Workload fairness must never break the day/period pattern of a
              // majority-specialty cohort.
              if (strictGroupDelta > 0) continue;
              const sharedGroupDelta = sharedGroupAlignmentDeltaForExchange(
                lowT.id, nextLowSlots, highT.id, nextHighSlots
              );
              // Non-strict mixed-specialty groups remain a secondary preference.
              const fairnessTied = Math.abs(combinedDelta - bestDelta) <= 0.0000001;
              if (!fairnessImproves && !(fairnessTied && sharedGroupDelta < bestSharedGroupDelta)) continue;

              bestExchange = {
                lowT, highT, cLow, cHigh, lowRole, highRole
              };
              bestDelta = combinedDelta;
              bestSharedGroupDelta = sharedGroupDelta;
            }
          }
        }
      }

      if (!bestExchange) break;
      acceptedExchangeCount++;
      lastAcceptedExchangeType = bestExchange.cLow.date === bestExchange.cHigh.date
        ? 'تبادل تكليفين بين لجنتين في اليوم نفسه'
        : 'تبادل تكليفين بين يومين مختلفين';
      const { lowT, highT, cLow, cHigh, lowRole, highRole } = bestExchange;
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

    }

    // Final nationality repair: fairness swaps above may leave a same-nationality
    // pair even when an eligible opposite-nationality teacher exists. Repair each
    // unlocked seat independently without weakening subject, date, stage, excuse,
    // release, or retained-roster constraints.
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
              hasSameDay(teacherMap[candidate.id], c)) return false;
          const candidateStats = teacherMap[candidate.id];
          if (!candidateStats || !strictSharedGroupReplacementIsSafe(current.id, candidate.id, c)) return false;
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
    if (totalRequiredSeats >= allTeachers.length && unassignedRetainedTeachers.length) {
      return {
        ok: false,
        error: `تعذر اعتماد التوزيع: ${unassignedRetainedTeachers.length} معلم من القائمة بلا تكليف رغم كفاية خانات المراقبة.`
      };
    }

    const sharedGroupAlignmentViolations = activeSharedGroups.filter(group => group.strict).flatMap(group => {
      const ids = group.coreIds;
      const comparableDates = sharedComparableDateKeys(ids);
      const comparablePeriods = sharedComparablePeriodKeys(ids);
      const slotsFor = id => teacherMap[id]?.slots || [];
      const daySets = ids.map(id => new Set(
        [...sharedAttendanceDayKeys(id, slotsFor(id))].filter(date => comparableDates.has(date))
      ));
      const firstDays = daySets[0] || new Set();
      const dayMismatch = daySets.some(set =>
        set.size !== firstDays.size || [...firstDays].some(key => !set.has(key))
      );
      const periodSets = ids.map(id => new Set(
        [...sharedMonitoringPeriodKeys(id, slotsFor(id))].filter(key => comparablePeriods.has(key))
      ));
      const firstPeriods = periodSets[0] || new Set();
      const periodMismatch = periodSets.some(set =>
        set.size !== firstPeriods.size || [...firstPeriods].some(key => !set.has(key))
      );
      if (!dayMismatch && !periodMismatch) return [];

      // Keep the failed proposal read-only, but expose enough evidence to tell
      // whether the mismatch came from locked seats, missing capacity or
      // subject/stage eligibility. This diagnostic is never used to weaken rules.
      const teacherPatterns = ids.map(id => {
        const teacher = teacherMap[id];
        const assignments = slotsFor(id).map(slot => {
          const role = slot.inv1?.id === id ? 'inv1' : (slot.inv2?.id === id ? 'inv2' : '');
          return {
            uid: String(slot.uid || ''),
            date: String(slot.date || ''),
            periodId: committeeDayPeriodKey(slot).split('|').slice(1).join('|'),
            committeeNum: slot.committeeNum ?? null,
            subject: String(slot.subject || ''),
            role,
            pinned: !!role && isMonitorSeatPinned(slot, role)
          };
        }).sort((a, b) => a.date.localeCompare(b.date) ||
          a.periodId.localeCompare(b.periodId) || String(a.uid).localeCompare(String(b.uid)));
        return {
          teacherId: id,
          teacherName: String(teacher?.name || id),
          attendanceDays: [...sharedAttendanceDayKeys(id, slotsFor(id))].sort(),
          monitoringDays: [...new Set(slotsFor(id).map(slot => String(slot.date || '')).filter(Boolean))].sort(),
          monitoringPeriods: [...sharedMonitoringPeriodKeys(id, slotsFor(id))].sort(),
          pinnedAssignments: assignments.filter(item => item.pinned),
          assignments
        };
      });
      // Include every scheduled alternative period on dates touched by this
      // cohort, not only periods where a core teacher already has an assignment.
      // Otherwise diagnostics can hide a viable empty period and falsely suggest
      // that the current pattern is the only available capacity.
      const relevantDates = new Set(teacherPatterns.flatMap(item => [
        ...item.attendanceDays, ...item.monitoringDays
      ]));
      const relevantPeriodKeys = new Set(committees
        .filter(committee => relevantDates.has(String(committee.date || '')))
        .map(committeeDayPeriodKey));
      const capacityByDatePeriod = [...relevantPeriodKeys].sort().map(key => {
        const periodCommittees = committees.filter(committee => committeeDayPeriodKey(committee) === key);
        const seats = periodCommittees.flatMap(committee => [
          ...(!committee.inv1 ? [{ committee, role: 'inv1' }] : []),
          ...(getRequiredMonitorCount(committee) === 2 && !committee.inv2
            ? [{ committee, role: 'inv2' }] : [])
        ]);
        const assignedCoreTeacherIds = ids.filter(id =>
          slotsFor(id).some(slot => committeeDayPeriodKey(slot) === key));
        const eligibleFreeSeatsByTeacher = ids.map(id => ({
          teacherId: id,
          count: seats.filter(seat =>
            isBaseEligibleForCommittee(teacherMap[id], seat.committee) &&
            !hasSameDay(teacherMap[id], seat.committee)
          ).length
        }));
        return {
          key,
          date: key.split('|')[0] || '',
          periodId: key.split('|').slice(1).join('|'),
          requiredCoreMembers: ids.length,
          totalSeats: periodCommittees.reduce((sum, committee) => sum + getRequiredMonitorCount(committee), 0),
          freeSeats: seats.length,
          assignedCoreTeacherIds,
          eligibleFreeSeatsByTeacher
        };
      });
      return [{
        groupId: group.id,
        groupName: group.name,
        coreTeacherIds: ids,
        exceptionTeacherIds: group.ids.filter(id => !ids.includes(id)),
        dayMismatch,
        periodMismatch,
        teacherPatterns,
        capacityByDatePeriod
      }];
    });
    if (sharedGroupAlignmentViolations.length) {
      const names = sharedGroupAlignmentViolations.map(group =>
        group.groupName || group.groupId || 'مجموعة مشتركة'
      ).join('، ');
      return {
        ok: false,
        error: 'تعذر اعتماد التوزيع دون تفكيك مجموعة تخصصية مشتركة؛ راجع سعة المقاعد وأهلية أعضاء المجموعة: ' + names,
        diagnostics: { sharedGroupAlignmentViolations }
      };
    }
    const validation = ConstraintValidator.validateSchedule(committees, releaseMap);
    if (!validation.ok) return { ok: false, error: validation.violations.slice(0, 4).join('؛ ') || 'فشل التحقق المستقل من التوزيع' };
    const fairnessCommittees = [...committees, ...specialCoreRecords];
    const metrics = computeFairnessMetrics(Object.values(teacherMap), fairnessCommittees, validation);
    const compositeScore = metrics.safetyPct * 10 + metrics.hoursPct * 3 + metrics.daysPct * 2 + metrics.afternoonPct;
    const optimizationDiagnostics = {
      pass: 'Pass 5 / 2-Opt Local Search',
      acceptedExchangeCount,
      exchangeIterations,
      exchangeEvaluations,
      lastAcceptedExchangeType,
      invalidatedManualPinCount: invalidatedManualPins.length,
      invalidatedManualPins,
      sharedGroupCount: activeSharedGroups.length,
      strictSharedGroupCount: activeSharedGroups.filter(group => group.strict).length,
      sharedGroupCoreSummaries: activeSharedGroups.map(group => ({
        groupId: group.id, name: group.name, coreTeacherIds: group.coreIds,
        exceptionTeacherIds: group.ids.filter(id => !group.coreIds.includes(id))
      })),
      sharedGroupPreference: 'تطابق إلزامي لأيام وفترات المجموعة ذات أغلبية تخصصية واضحة؛ وتبقى التخصصات الأقل عدداً استثناءً مرناً.',
      acceptanceRule: 'كل تبادل يجب ألا يزيد فجوة الساعات أو فترات الظهيرة أو عدد أيام التكليف أو امتداد آخر يوم، وأن يحافظ على قيود الصلاحية والتثبيت والتجميد، وويقبل فرق يوم مراقبة واحداً عند تعذر المساواة؛ ونقص العدد المستهدف يبقى تنبيهاً.'
    };
    const teacherStats = Object.values(teacherMap).map(person => ({
      ...person,
      slots: [...person.slots, ...(specialSlotsByTeacher.get(String(person.id)) || [])],
      specialCommitteeHours: (specialSlotsByTeacher.get(String(person.id)) || [])
        .reduce((sum, record) => sum + (Number(record.hours) || 0), 0),
      specialCommitteeDuties: (specialSlotsByTeacher.get(String(person.id)) || []).length
    }));
    return { ok: true, committees, validation, metrics, compositeScore, optimizationDiagnostics, teacherStats };
  }
};
