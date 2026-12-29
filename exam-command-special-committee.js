/* =========================================================================
 * Special committee manager — isolated from the ordinary committee allocator.
 * The schedule is projected from the selected grades' active exam intervals.
 * ========================================================================= */
(function () {
  'use strict';

  const PANEL_ID = 'edm-special-committee-panel';
  const STAGE_ORDER = ['grade9', 'grade10', 'grade11', 'grade12'];
  let proposal = null;
  let teacherDutyDateIndexCache = null;
  let proposalValidationContext = null;

  const byId = id => document.getElementById(id);
  const root = () => byId(PANEL_ID);
  const esc = value => typeof SecurityUtils !== 'undefined' && SecurityUtils.escapeHtml
    ? SecurityUtils.escapeHtml(String(value == null ? '' : value))
    : String(value == null ? '' : value).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const dayKey = value => String(value || '').slice(0, 10).replace(/-/g, '/');
  const clockMinutes = value => {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
    return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
  };
  const minuteClock = value => String(Math.floor(value / 60)).padStart(2, '0') + ':' +
    String(value % 60).padStart(2, '0');
  const clone = value => JSON.parse(JSON.stringify(value));
  const config = () => {
    if (!state.specialCommittee || typeof state.specialCommittee !== 'object') {
      state.specialCommittee = { enabled: false, monitorCount: 1, stageIds: [], assignments: [] };
    }
    const current = state.specialCommittee;
    current.enabled = current.enabled === true;
    current.monitorCount = current.monitorCount === 2 ? 2 : 1;
    current.stageIds = [...new Set((Array.isArray(current.stageIds) ? current.stageIds : [])
      .filter(id => STAGE_ORDER.includes(String(id))).map(String))].sort(
        (a, b) => STAGE_ORDER.indexOf(a) - STAGE_ORDER.indexOf(b)
      );
    current.assignments = Array.isArray(current.assignments) ? current.assignments : [];
    return current;
  };
  const directory = () => {
    const unique = new Map();
    [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])].forEach(teacher => {
      const id = String(teacher?.id || '').trim();
      if (id && teacher?.name && !unique.has(id)) unique.set(id, { ...teacher, id });
    });
    return [...unique.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
  };
  const teacherById = id => directory().find(teacher => String(teacher.id) === String(id || '')) || null;
  const canManage = () => examCloudAccess?.canManage === true &&
    examCloudAccess?.isGeneralAdmin === true && EXAM_COMMITTEES_VIEWER_MODE !== true &&
    ['new', 'edit'].includes(window.ExamDistributionWorkspace?.activeMode);
  // This exception is read-only everywhere except the two pure-plan/stage
  // methods called inside the parent daily-signature approval transaction.
  const canManageDailySignaturePreviewApproval = () =>
    examCloudAccess?.canManage === true &&
    examCloudAccess?.isGeneralAdmin === true &&
    EXAM_CONTROL_IS_PREVIEW !== true &&
    EXAM_COMMITTEES_VIEWER_MODE === true &&
    window.ExamDistributionWorkspace?.isDailySignaturePreviewApprovalInProgress === true;

  function buildEvents(stageIds) {
    const selected = new Set((Array.isArray(stageIds) ? stageIds : []).filter(id => STAGE_ORDER.includes(id)));
    if (!selected.size) return [];
    const selectedStageKey = [...selected].sort(
      (a, b) => STAGE_ORDER.indexOf(a) - STAGE_ORDER.indexOf(b)
    ).join('-');
    const uniqueIntervals = new Map();
    const addScheduleRecord = record => {
      const stageId = String(record?.stageId || '');
      const date = dayKey(record?.date);
      if (!selected.has(stageId) || !date) return;
      const hasStartMin = record.startMin !== null && record.startMin !== undefined &&
        Number.isFinite(Number(record.startMin));
      const hasEndMin = record.endMin !== null && record.endMin !== undefined &&
        Number.isFinite(Number(record.endMin));
      const startMin = hasStartMin ? Number(record.startMin) : clockMinutes(record.start);
      const endMin = hasEndMin ? Number(record.endMin) : clockMinutes(record.end);
      if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) return;
      const key = [date, stageId, startMin, endMin].join('|');
      if (!uniqueIntervals.has(key)) uniqueIntervals.set(key, {
        date, stageId, startMin, endMin, day: String(record.day || ''),
        subjects: new Set(), examIds: new Set()
      });
      const item = uniqueIntervals.get(key);
      if (record.subject) item.subjects.add(String(record.subject));
      if (record.examId || record.id) item.examIds.add(String(record.examId || record.id));
    };
    // Grades 9, 10 and 12 read their dates and times directly from the official
    // schedule. Grade 11 uses the expanded section schedule so varied section
    // subjects, times and periods are represented accurately. Grade 12 has no
    // ordinary allocation seats, so getActiveCommittees() cannot be its source.
    (Array.isArray(state.examSchedule) ? state.examSchedule : [])
      .filter(record => selected.has(String(record?.stageId || '')) && String(record.stageId) !== 'grade11')
      .forEach(addScheduleRecord);
    const grade11Records = typeof getActiveCommittees === 'function'
      ? getActiveCommittees().filter(record => String(record?.stageId || '') === 'grade11') : [];
    grade11Records.forEach(addScheduleRecord);
    const grade11Stage = (state.examStages || []).find(stage => stage.id === 'grade11');
    if (selected.has('grade11') && !grade11Records.length &&
        (!Array.isArray(grade11Stage?.committeeNumbers) || !grade11Stage.committeeNumbers.length)) {
      (Array.isArray(state.examSchedule) ? state.examSchedule : [])
        .filter(record => String(record?.stageId || '') === 'grade11').forEach(addScheduleRecord);
    }

    const byDate = new Map();
    [...uniqueIntervals.values()].forEach(item => {
      if (!byDate.has(item.date)) byDate.set(item.date, []);
      byDate.get(item.date).push(item);
    });
    const events = [];
    [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).forEach(([date, intervals]) => {
      // Build connected overlap sessions, not one assignment for the whole day.
      // A monitor may work another session on the same date when the time ranges
      // are disjoint; chained overlaps remain one continuous duty session.
      const sessions = [];
      intervals.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
      intervals.forEach(interval => {
        const last = sessions[sessions.length - 1];
        if (!last || interval.startMin >= last.endMin) {
          sessions.push({ startMin: interval.startMin, endMin: interval.endMin, intervals: [interval] });
        } else {
          last.endMin = Math.max(last.endMin, interval.endMin);
          last.intervals.push(interval);
        }
      });
      sessions.forEach(session => {
        const sessionIntervals = session.intervals;
        const stageIdsForEvent = [...new Set(sessionIntervals.map(item => item.stageId))].sort(
          (a, b) => STAGE_ORDER.indexOf(a) - STAGE_ORDER.indexOf(b)
        );
        const labels = stageIdsForEvent.map(id =>
          String((state.examStages || []).find(stage => stage.id === id)?.label || id)
        );
        const subjects = [...new Set(sessionIntervals.flatMap(item => [...item.subjects]))]
          .sort((a, b) => a.localeCompare(b, 'ar'));
        const examIds = [...new Set(sessionIntervals.flatMap(item => [...item.examIds]))];
        const segments = [{
          startMin: session.startMin, endMin: session.endMin,
          start: minuteClock(session.startMin), end: minuteClock(session.endMin)
        }];
        const actualMinutes = session.endMin - session.startMin;
        if (!actualMinutes) return;
        events.push({
          uid: 'special_' + date.replaceAll('/', '') + '_' + selectedStageKey + '_' +
            session.startMin + '_' + session.endMin,
          date,
          day: sessionIntervals.find(item => item.day)?.day ||
            (typeof scheduleDateDay === 'function' ? scheduleDateDay(date) : ''),
          startMin: session.startMin, endMin: session.endMin,
          start: minuteClock(session.startMin), end: minuteClock(session.endMin),
          actualMinutes,
          hours: actualMinutes / 60,
          segments,
          periodId: 'special-session',
          stageIds: stageIdsForEvent,
          stageLabels: labels,
          subject: subjects.join(' / ') || 'اختبارات الصفوف المحددة',
          examIds
        });
      });
    });
    return events.sort((a, b) => a.date.localeCompare(b.date) ||
      a.startMin - b.startMin || a.endMin - b.endMin);
  }

  function buildActiveRecords(sourceAssignments) {
    const current = config();
    if (!current.enabled) return [];
    const source = Array.isArray(sourceAssignments) ? sourceAssignments : current.assignments;
    const saved = new Map(source.map(item => [String(item.uid || ''), item]));
    const events = buildEvents(current.stageIds);
    const teacherLookup = new Map(directory().map(teacher => [String(teacher.id), teacher]));
    const eventsByDate = new Map();
    events.forEach(event => eventsByDate.set(event.date, (eventsByDate.get(event.date) || 0) + 1));
    const claimed = new Set();
    const stageSet = record => {
      const explicit = Array.isArray(record?.stageIds) ? record.stageIds.map(String) :
        (record?.stageId ? [String(record.stageId)] : []);
      if (explicit.length) return new Set(explicit);
      // Legacy one-session-per-day UIDs encode the selected stage group
      // after the date. Recover only recognized stage tokens when older
      // records do not carry an explicit stageIds array.
      const legacyUid = /^special_\d{8}_((?:grade9|grade10|grade11|grade12)(?:-(?:grade9|grade10|grade11|grade12))*)(?:_|$)/
        .exec(String(record?.uid || ''));
      return new Set(legacyUid ? legacyUid[1].split('-') : []);
    };
    const overlapsEvent = (record, event) => {
      const stages = stageSet(record);
      if (!stages.size && current.stageIds.length > 1) return false;
      if (stages.size && !event.stageIds.some(stage => stages.has(String(stage)))) return false;
      const hasStartMin = record?.startMin !== null && record?.startMin !== undefined &&
        Number.isFinite(Number(record.startMin));
      const hasEndMin = record?.endMin !== null && record?.endMin !== undefined &&
        Number.isFinite(Number(record.endMin));
      const start = hasStartMin ? Number(record.startMin) : clockMinutes(record?.start);
      const end = hasEndMin ? Number(record.endMin) : clockMinutes(record?.end);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        return start < event.endMin && end > event.startMin;
      }
      return eventsByDate.get(event.date) === 1;
    };
    const projected = events.map(event => {
      const legacyUid = 'special_' + event.date.replaceAll('/', '') + '_' +
        [...current.stageIds].sort((a, b) => STAGE_ORDER.indexOf(a) - STAGE_ORDER.indexOf(b)).join('-');
      // Prefer the exact current UID, then the former one-session-per-day UID.
      // Older/manual records can carry opaque UIDs; recover them by date, stage
      // and overlapping session interval without reusing one record twice.
      let item = saved.get(event.uid) ||
        (eventsByDate.get(event.date) === 1 ? saved.get(legacyUid) : null) || null;
      if (item && claimed.has(item)) item = null;
      if (!item) item = source.find(candidate =>
        candidate && !claimed.has(candidate) &&
        dayKey(candidate.date) === event.date &&
        overlapsEvent(candidate, event)
      ) || null;
      if (item) claimed.add(item);
      item = item || {};
      return {
        ...event,
        inv1Id: String(item.inv1Id || ''),
        inv2Id: current.monitorCount === 2 ? String(item.inv2Id || '') : '',
        inv1: teacherLookup.get(String(item.inv1Id || '')) || null,
        inv2: current.monitorCount === 2 ? (teacherLookup.get(String(item.inv2Id || '')) || null) : null,
        inv1ExternalName: String(item.inv1ExternalName || '').trim(),
        inv2ExternalName: current.monitorCount === 2 ? String(item.inv2ExternalName || '').trim() : '',
        inv1Name: teacherLookup.get(String(item.inv1Id || ''))?.name || String(item.inv1ExternalName || '').trim(),
        inv2Name: current.monitorCount === 2
          ? (teacherLookup.get(String(item.inv2Id || ''))?.name || String(item.inv2ExternalName || '').trim()) : '',
        inv1Manual: item.inv1Manual === true,
        inv2Manual: current.monitorCount === 2 && item.inv2Manual === true,
        ...(Array.isArray(item.adminManualDutyOverrideTeacherIds)
          ? (() => {
              const ids = [...new Set(item.adminManualDutyOverrideTeacherIds.map(String).filter(id =>
                [item.inv1Id,item.inv2Id].map(String).includes(String(id))))];
              return ids.length ? {adminManualDutyOverrideTeacherIds:ids} : {};
            })()
          : {})
      };
    });

    // Never silently discard an already assigned special duty just because a
    // later timetable edit no longer generates an event for its old interval.
    // Keep it as an explicit orphaned session until an administrator resolves
    // or removes it. These records still participate in date/time conflict
    // checks, actual-hours reports and teacher-facing outputs, but are never
    // mistaken for a newly generated official exam interval.
    const orphanedAssigned = source.filter((item, index) => {
      if (!item || claimed.has(item)) return false;
      const hasTeacher = !!String(item.inv1Id || '').trim() ||
        !!String(item.inv1ExternalName || item.inv1Name || '').trim() ||
        (current.monitorCount === 2 && (!!String(item.inv2Id || '').trim() ||
          !!String(item.inv2ExternalName || item.inv2Name || '').trim()));
      const date = dayKey(item.date);
      if (!hasTeacher || !/^\d{4}\/\d{2}\/\d{2}$/.test(date)) return false;
      const rawStages = stageSet(item);
      const selectedStages = rawStages.size
        ? [...rawStages].filter(stage => current.stageIds.includes(stage))
        : (current.stageIds.length === 1 ? current.stageIds.slice() : []);
      if (!selectedStages.length) return false;
      const segments = Array.isArray(item.segments) ? item.segments : [];
      const validSegments = segments.map(segment => ({
        startMin: Number(segment?.startMin), endMin: Number(segment?.endMin),
        start: String(segment?.start || ''), end: String(segment?.end || '')
      })).filter(segment => Number.isFinite(segment.startMin) &&
        Number.isFinite(segment.endMin) && segment.endMin > segment.startMin);
      const directStart = item.startMin !== null && item.startMin !== undefined
        ? Number(item.startMin) : clockMinutes(item.start);
      const directEnd = item.endMin !== null && item.endMin !== undefined
        ? Number(item.endMin) : clockMinutes(item.end);
      const hasDirectInterval = Number.isFinite(directStart) &&
        Number.isFinite(directEnd) && directEnd > directStart;
      return hasDirectInterval || validSegments.length > 0;
    }).map((item, index) => {
      const date = dayKey(item.date);
      const stages = stageSet(item);
      const stageIds = stages.size
        ? [...stages].filter(stage => current.stageIds.includes(stage))
        : current.stageIds.slice();
      const stageLabels = stageIds.map(stageId => {
        const stage = (state.examStages || []).find(item => String(item.id) === String(stageId));
        return String(stage?.label || ({
          grade9: 'الصف التاسع',
          grade10: 'الصف العاشر',
          grade11: 'الصف الحادي عشر',
          grade12: 'الصف الثاني عشر'
        })[stageId] || stageId);
      });
      const validSegments = (Array.isArray(item.segments) ? item.segments : []).map(segment => ({
        ...segment,
        startMin: Number(segment?.startMin), endMin: Number(segment?.endMin)
      })).filter(segment => Number.isFinite(segment.startMin) &&
        Number.isFinite(segment.endMin) && segment.endMin > segment.startMin);
      const directStart = item.startMin !== null && item.startMin !== undefined
        ? Number(item.startMin) : clockMinutes(item.start);
      const directEnd = item.endMin !== null && item.endMin !== undefined
        ? Number(item.endMin) : clockMinutes(item.end);
      const starts = validSegments.length ? validSegments.map(segment => segment.startMin) : [directStart];
      const ends = validSegments.length ? validSegments.map(segment => segment.endMin) : [directEnd];
      const startMin = Math.min(...starts), endMin = Math.max(...ends);
      const inv1Id = String(item.inv1Id || '');
      const inv2Id = current.monitorCount === 2 ? String(item.inv2Id || '') : '';
      const inv1ExternalName = String(item.inv1ExternalName || item.inv1Name || '').trim();
      const inv2ExternalName = current.monitorCount === 2
        ? String(item.inv2ExternalName || item.inv2Name || '').trim() : '';
      const inv1 = teacherLookup.get(inv1Id) || null;
      const inv2 = teacherLookup.get(inv2Id) || null;
      const actualMinutes = Number(item.actualMinutes) > 0
        ? Number(item.actualMinutes)
        : validSegments.length
          ? validSegments.reduce((sum, segment) => sum + segment.endMin - segment.startMin, 0)
          : endMin - startMin;
      return {
        ...item,
        uid: String(item.uid || ('special_orphan_' + date.replaceAll('/', '') + '_' +
          startMin + '_' + endMin + '_' + stageIds.join('-') + '_' + index)),
        date,
        startMin,
        endMin,
        start: String(item.start || minuteClock(startMin)),
        end: String(item.end || minuteClock(endMin)),
        actualMinutes,
        hours: Number(item.hours) > 0 ? Number(item.hours) : actualMinutes / 60,
        segments: validSegments.length ? validSegments : [{
          startMin, endMin, start: minuteClock(startMin), end: minuteClock(endMin)
        }],
        stageIds,
        stageLabels,
        periodId: String(item.periodId || 'orphaned-special-session'),
        inv1Id, inv2Id, inv1, inv2,
        inv1ExternalName, inv2ExternalName,
        inv1Name: inv1?.name || inv1ExternalName,
        inv2Name: inv2?.name || inv2ExternalName,
        inv1Manual: item.inv1Manual === true,
        inv2Manual: current.monitorCount === 2 && item.inv2Manual === true,
        orphaned: true,
        orphanReason: 'تكليف محفوظ لا يطابق فترة اختبار حالية؛ يلزم مراجعته دون إسقاط أثره.'
      };
    });
    return projected.concat(orphanedAssigned);
  }

  // Reuse the same projected special-duty sessions for every allocator candidate.
  // The core allocator and final-approval validator ask about this index thousands
  // of times; rebuilding sessions and teacher lookups per candidate was quadratic.
  function activeRecords(sourceAssignments) {
    if (Array.isArray(sourceAssignments)) return buildActiveRecords(sourceAssignments);
    const current = config();
    const stagesKey = current.stageIds.join('|');
    const cache = teacherDutyDateIndexCache;
    const matches = cache &&
      cache.special === state.specialCommittee &&
      cache.assignments === current.assignments &&
      cache.examSchedule === state.examSchedule &&
      cache.regularAssignments === state.assignments &&
      cache.examStages === state.examStages &&
      cache.g11Selection === state.g11Selection &&
      cache.g11CommitteeSubjects === state.g11CommitteeSubjects &&
      cache.g11ClassSettings === state.g11ClassSettings &&
      cache.teachers === state.teachers &&
      cache.omani === state.teachers?.omani &&
      cache.expat === state.teachers?.expat &&
      cache.enabled === current.enabled &&
      cache.monitorCount === current.monitorCount &&
      cache.stagesKey === stagesKey;
    if (matches) return cache.records;

    const records = buildActiveRecords();
    const byTeacherDate = new Map();
    records.forEach(record => {
      const date = dayKey(record.date);
      if (!date) return;
      [record.inv1Id, record.inv2Id].filter(Boolean).forEach(rawId => {
        const key = String(rawId) + '|' + date;
        const list = byTeacherDate.get(key) || [];
        list.push(record);
        byTeacherDate.set(key, list);
      });
    });
    teacherDutyDateIndexCache = {
      special: state.specialCommittee,
      assignments: current.assignments,
      examSchedule: state.examSchedule,
      regularAssignments: state.assignments,
      examStages: state.examStages,
      g11Selection: state.g11Selection,
      g11CommitteeSubjects: state.g11CommitteeSubjects,
      g11ClassSettings: state.g11ClassSettings,
      teachers: state.teachers,
      omani: state.teachers?.omani,
      expat: state.teachers?.expat,
      enabled: current.enabled,
      monitorCount: current.monitorCount,
      stagesKey,
      records,
      byTeacherDate
    };
    return records;
  }

  function overlaps(left, right) {
    return dayKey(left.date) === dayKey(right.date) &&
      Number(left.startMin) < Number(right.endMin) &&
      Number(right.startMin) < Number(left.endMin);
  }

  function dutySegments(record, resolving = false) {
    if (Array.isArray(record?.segments) && record.segments.length) {
      return record.segments.map(segment => ({
        startMin: Number(segment.startMin), endMin: Number(segment.endMin)
      })).filter(segment => Number.isFinite(segment.startMin) &&
        Number.isFinite(segment.endMin) && segment.endMin > segment.startMin);
    }
    const hasStart = record?.startMin !== null && record?.startMin !== undefined &&
      Number.isFinite(Number(record.startMin));
    const hasEnd = record?.endMin !== null && record?.endMin !== undefined &&
      Number.isFinite(Number(record.endMin));
    const startMin = hasStart ? Number(record.startMin) : clockMinutes(record?.start);
    const endMin = hasEnd ? Number(record.endMin) : clockMinutes(record?.end);
    if (Number.isFinite(startMin) && Number.isFinite(endMin) && endMin > startMin) {
      return [{ startMin, endMin }];
    }
    if (resolving) return [];

    // Saved committee assignments commonly contain only a stable UID and
    // teacher IDs. Resolve their official time from the matching timetable row.
    const schedules = [
      ...(Array.isArray(state.examSchedule) ? state.examSchedule : []),
      ...(typeof getActiveCommittees === 'function' ? getActiveCommittees() : [])
    ];
    const uid = String(record?.uid || '');
    const baseUid = uid.replace(/_c\d+$/, '');
    let linked = schedules.filter(item => {
      const itemId = String(item?.id || '');
      const itemUid = String(item?.uid || '');
      if (uid && (itemUid === uid || itemId === baseUid)) return true;
      if (dayKey(item?.date) !== dayKey(record?.date)) return false;
      const period = String(record?.periodId || '').trim();
      const itemPeriod = String(getExamPeriodId(item) || '').trim();
      return period && period === itemPeriod;
    });
    if (record?.committeeNum !== undefined && record?.committeeNum !== null) {
      const committeeNum = Number(record.committeeNum);
      const exactCommittee = linked.filter(item => Number(item?.committeeNum) === committeeNum);
      if (exactCommittee.length) linked = exactCommittee;
    }
    return linked.flatMap(item => dutySegments(item, true));
  }

  function dutyDate(record) {
    const directDate = dayKey(record?.date);
    if (directDate) return directDate;
    const uid = String(record?.uid || '');
    const baseUid = uid.replace(/_c\d+$/, '');
    const schedules = [
      ...(Array.isArray(state.examSchedule) ? state.examSchedule : []),
      ...(typeof getActiveCommittees === 'function' ? getActiveCommittees() : [])
    ];
    const linked = schedules.find(item =>
      (uid && String(item?.uid || '') === uid) ||
      (baseUid && String(item?.id || '') === baseUid));
    return dayKey(linked?.date);
  }

  function dutyIntervalsOverlap(event, record) {
    const eventParts = dutySegments(event);
    const otherParts = dutySegments(record);
    // If a legacy duty has no recoverable clock interval, fail safely rather
    // than accidentally assigning a teacher to a potentially concurrent duty.
    if (!eventParts.length || !otherParts.length) return true;
    return eventParts.some(left => otherParts.some(right =>
      left.startMin < right.endMin && right.startMin < left.endMin));
  }

  function hasRegularDutyConflict(teacherId, event) {
    // Only overlapping intervals conflict. Separate sessions on the same
    // exam date are valid and contribute their actual hours independently.
    return (Array.isArray(state.assignments) ? state.assignments : []).some(record =>
      dutyDate(record) === event.date &&
      [record?.inv1Id, record?.inv2Id, record?.inv1?.id, record?.inv2?.id]
        .some(personId => String(personId || '') === teacherId) &&
      dutyIntervalsOverlap(event, record)
    );
  }

  function hasExcuse(teacher, date) {
    return (Array.isArray(teacher?.excludedDates) ? teacher.excludedDates : [])
      .some(value => dayKey(value) === date);
  }

  function hasFloorDutyConflict(teacherId, event) {
    // The proposal context builds this official day-wide checker once rather
    // than rebuilding the same schedule/roster sets for each teacher candidate.
    const context = proposalValidationContext;
    const teacher = context?.teacherById?.get(String(teacherId || '')) || teacherById(teacherId);
    if (!teacher) return false;
    if (typeof context?.floorMonitorConflictChecker === 'function') {
      return context.floorMonitorConflictChecker(teacher, event);
    }
    // Use the shared validator so an active floor duty reserves the whole date,
    // while an orphaned numeric period no longer present in the timetable stays
    // visible for administrator review without blocking a valid assignment.
    const activeSchedule = Array.isArray(state.examSchedule)
      ? state.examSchedule : getActiveCommittees();
    return ConstraintValidator.isFloorMonitorConflict(teacher, event, activeSchedule);
  }

  function dutyPartsOverlap(leftParts, rightParts) {
    // Unknown legacy intervals fail closed: never permit a possible overlap.
    if (!leftParts?.length || !rightParts?.length) return true;
    return leftParts.some(left => rightParts.some(right =>
      left.startMin < right.endMin && right.startMin < left.endMin));
  }

  function requiredNationalitiesForEvent(event) {
    const stageIds = [...new Set((Array.isArray(event.stageIds) ? event.stageIds : [])
      .map(String).filter(Boolean))];
    const policyStageIds = stageIds.length ? stageIds :
      [String(event.stageId || event.grade || '')].filter(Boolean);
    return [...new Set(policyStageIds
      .filter(stageId => stageId !== 'grade9' && stageId !== 'تاسع')
      .map(stageId => {
        const stage = (state.examStages || []).find(item =>
          String(item.id) === stageId || String(item.label || '') === stageId
        );
        return typeof getRequiredMonitorNationality === 'function'
          ? getRequiredMonitorNationality({
              ...event,
              stageId,
              grade: String(stage?.label || stageId),
              requiredMonitorCount: 1
            })
          : '';
      }).filter(Boolean))];
  }

  function buildProposalValidationContext(events, teachers) {
    // Floor-monitor records are keyed to the official exam schedule's period
    // identifiers. Use those source rows directly so orphaned numeric periods
    // are reviewable but do not falsely block special-committee candidates.
    const activeSchedule = Array.isArray(state.examSchedule)
      ? state.examSchedule
      : (typeof getActiveCommittees === 'function' ? getActiveCommittees() : []);
    const floorMonitorConflictChecker =
      typeof ConstraintValidator?.createFloorMonitorConflictChecker === 'function'
        ? ConstraintValidator.createFloorMonitorConflictChecker(activeSchedule)
        : null;
    const teacherByIdMap = new Map(teachers.map(teacher => [String(teacher.id), teacher]));
    const regularDutiesByTeacherDate = new Map();
    (Array.isArray(state.assignments) ? state.assignments : []).forEach(record => {
      const date = dutyDate(record);
      if (!date) return;
      const ids = [...new Set([
        record?.inv1Id, record?.inv2Id, record?.inv1?.id, record?.inv2?.id
      ].map(value => String(value || '')).filter(Boolean))];
      if (!ids.length) return;
      const segments = dutySegments(record);
      ids.forEach(id => {
        const key = id + '|' + date;
        const list = regularDutiesByTeacherDate.get(key) || [];
        list.push({ segments });
        regularDutiesByTeacherDate.set(key, list);
      });
    });
    return {
      teacherById: teacherByIdMap,
      floorMonitorConflictChecker,
      regularDutiesByTeacherDate,
      eventSegmentsByUid: new Map(events.map(event => [
        String(event.uid), dutySegments(event, true)
      ])),
      requiredNationalitiesByUid: new Map(events.map(event => [
        String(event.uid), requiredNationalitiesForEvent(event)
      ])),
      // Candidate validation reuses the same planned-record array for every
      // teacher in a vacancy. Cache its special-duty index by array identity
      // so conflict checks visit only this teacher's duties on this date.
      specialDutyIndices: new WeakMap()
    };
  }

  function buildSpecialDutyIndex(records) {
    const byTeacherDate = new Map();
    (Array.isArray(records) ? records : []).forEach(record => {
      const date = dayKey(record?.date);
      if (!date) return;
      [record?.inv1Id, record?.inv2Id].forEach(rawId => {
        const id = String(rawId || '');
        if (!id) return;
        const key = id + '|' + date;
        const duties = byTeacherDate.get(key) || [];
        duties.push(record);
        byTeacherDate.set(key, duties);
      });
    });
    return byTeacherDate;
  }

  function hasRegularDutyConflictForProposal(teacherId, event, validationContext) {
    const duties = validationContext.regularDutiesByTeacherDate.get(
      String(teacherId) + '|' + dayKey(event.date)
    ) || [];
    if (!duties.length) return false;
    const eventParts = validationContext.eventSegmentsByUid.get(String(event.uid)) || [];
    return duties.some(duty => dutyPartsOverlap(eventParts, duty.segments));
  }

  function hasSpecialDutyConflict(teacherId, event, records, validationContext = null) {
    let byTeacherDate = null;
    if (validationContext?.specialDutyIndices instanceof WeakMap && Array.isArray(records)) {
      byTeacherDate = validationContext.specialDutyIndices.get(records);
      if (!byTeacherDate) {
        byTeacherDate = buildSpecialDutyIndex(records);
        validationContext.specialDutyIndices.set(records, byTeacherDate);
      }
    } else {
      byTeacherDate = buildSpecialDutyIndex(records);
    }
    const duties = byTeacherDate.get(String(teacherId || '') + '|' + dayKey(event?.date)) || [];
    return duties.some(record => record.uid !== event.uid && dutyIntervalsOverlap(event, record));
  }

  function validationIssue(teacher, event, slot, records, validationContext = null, adminOverride = false) {
    if (!teacher) return 'اختر معلماً من دليل المدرسة.';
    const teacherId = String(teacher.id || '');
    const date = dayKey(event?.date);
    if (!teacherId || !date) return 'بيانات المعلم أو موعد اللجنة غير مكتملة.';
    const otherSlot = slot === 'inv1' ? 'inv2Id' : 'inv1Id';
    const currentRecord = (Array.isArray(records) ? records : []).find(record =>
      String(record?.uid || '') === String(event?.uid || '')
    );
    if (currentRecord && String(currentRecord[otherSlot] || '') === teacherId)
      return 'لا يمكن إسناد المراقب نفسه إلى المقعدين.';
    // The daily-signature General Admin exception bypasses this special
    // committee's operational eligibility checks only for this teacher/event.
    // Teacher identity, event identity, and the two-seat distinctness check remain.
    if (adminOverride === true) return ''; 
    if (hasExcuse(teacher, date)) return 'المعلم لديه استثناء أو إعفاء مسجل في هذا اليوم.';
    const regularConflict = validationContext
      ? hasRegularDutyConflictForProposal(teacherId, event, validationContext)
      : hasRegularDutyConflict(teacherId, event);
    if (regularConflict) return 'المعلم مكلف بلجنة مراقبة أخرى في فترة متداخلة من اليوم نفسه.';
    if (hasFloorDutyConflict(teacherId, event)) return 'المعلم مكلف بمراقبة الدور في اليوم نفسه؛ أخلِ اسمه من مراقبة الدور أولاً.';
    if (hasSpecialDutyConflict(teacherId, event, records, validationContext)) return 'المعلم مكلف باللجنة الخاصة في فترة متداخلة من اليوم نفسه.';

    // Correction-release is a full-day commitment for special-committee work.
    // Use the isolated core plan for Grades 9–11 and the full-school plan for 12.
    const stageIds = [...new Set((Array.isArray(event.stageIds) ? event.stageIds : [])
      .map(String).filter(Boolean))];
    const releaseMaps = [];
    if (stageIds.some(id => ['grade9', 'grade10', 'grade11'].includes(id)) && state.coreReleaseMap) {
      releaseMaps.push(state.coreReleaseMap);
    }
    if ((!stageIds.length || stageIds.includes('grade12') || !releaseMaps.length) && state.releaseMap) {
      releaseMaps.push(state.releaseMap);
    }
    if (typeof ConstraintValidator !== 'undefined' &&
        typeof ConstraintValidator.isGradingReleaseDay === 'function' &&
        [...new Set(releaseMaps)].some(map =>
          ConstraintValidator.isGradingReleaseDay(teacher, date, map)
        )) {
      return 'المعلم مفرغ للتصحيح في هذا اليوم ولا يجوز تكليفه باللجنة الخاصة.';
    }

    // Special-committee support intentionally allows subject teachers and
    // expatriates in Grade 9. Other explicit single-seat nationality settings
    // remain effective for any other selected stage in a joint session.
    const requiredNationalities = validationContext
      ? (validationContext.requiredNationalitiesByUid.get(String(event.uid)) || [])
      : requiredNationalitiesForEvent(event);
    const incompatibleNationalities = requiredNationalities.filter(required =>
      String(teacher.nat || '') !== required
    );
    if (incompatibleNationalities.length) {
      return 'إعداد المرحلة يتطلب جنسية ' +
        [...new Set(incompatibleNationalities)].join(' أو ') + '.';
    }

    return '';
  }

  function saveState(next, successMessage) {
    const previous = clone(config());
    teacherDutyDateIndexCache = null;
    state.specialCommittee = next;
    if (typeof StorageManager === 'undefined' || typeof StorageManager.save !== 'function' ||
        StorageManager.save() !== true) {
      state.specialCommittee = previous;
      notify('تعذر حفظ إعداد اللجنة الخاصة. أُعيدت البيانات إلى آخر نسخة محفوظة.', 'error');
      render();
      return false;
    }
    proposal = null;
    if (typeof recomputeDerivedState === 'function') {
      recomputeDerivedState({ specialOnly: true });
    }
    notify(successMessage || 'تم حفظ إعدادات اللجنة الخاصة.', 'success');
    render();
    return true;
  }

  function hasTeacherDutyOnDate(teacherId, date, candidateDuty = null) {
    const id = String(teacherId || '');
    const normalizedDate = dayKey(date);
    if (!id || !normalizedDate || !config().enabled) return false;
    activeRecords(); // Refresh the reference-checked cache after any schedule or roster change.
    const records = teacherDutyDateIndexCache?.byTeacherDate.get(id + '|' + normalizedDate) || [];
    if (!records.length) return false;
    // With a target interval, block only a real overlap. Without one,
    // preserve the broad same-day availability query.
    return candidateDuty
      ? records.some(record => dutyIntervalsOverlap(candidateDuty, record))
      : true;
  }

  function hasAdminApprovedOverlapWithDuty(teacherId, date, candidateDuty = null) {
    const id = String(teacherId || '');
    const normalizedDate = dayKey(date);
    if (!id || !normalizedDate || !config().enabled) return false;
    const related = activeRecords().filter(record =>
      dayKey(record.date) === normalizedDate &&
      [record.inv1Id,record.inv2Id].map(String).includes(id) &&
      (!candidateDuty || dutyIntervalsOverlap(candidateDuty, record))
    );
    if (!related.length) return false;
    // Every matching overlapping special session must carry the administrator's
    // marker. One approved session can never hide a second, unapproved conflict.
    // The marker is used only during the linked approval check; allocators and
    // availability lists continue to see all special duties as occupied.
    return related.every(record =>
      Array.isArray(record.adminManualDutyOverrideTeacherIds) &&
      record.adminManualDutyOverrideTeacherIds.map(String).includes(id)
    );
  }

  function notify(message, tone) {
    if (typeof showToast === 'function') showToast(message, tone || 'info');
  }

  function saveConfiguration() {
    if (!canManage()) return notify('تعديل اللجنة الخاصة متاح لمدير النظام العام فقط.', 'warning');
    const panel = root();
    if (!panel) return;
    const stageIds = [...panel.querySelectorAll('[data-special-stage]:checked')]
      .map(input => String(input.value)).filter(id => STAGE_ORDER.includes(id));
    const count = Number(panel.querySelector('[data-special-count]')?.value || 1);
    if (!stageIds.length || ![1, 2].includes(count)) {
      return notify('حدد صفاً واحداً على الأقل، واختر مراقباً واحداً أو مراقبين.', 'warning');
    }
    const next = clone(config());
    next.enabled = true;
    next.monitorCount = count;
    next.stageIds = stageIds.sort((a, b) => STAGE_ORDER.indexOf(a) - STAGE_ORDER.indexOf(b));
    const activeByUid = new Map(buildEvents(next.stageIds).map(event => [event.uid, event]));
    next.assignments = next.assignments.map(item => {
      const event = activeByUid.get(String(item.uid || ''));
      // Keep no-longer-selected records as inactive history rather than deleting them.
      if (!event) return item;
      return {
        ...item, date: event.date, start: event.start, end: event.end,
        startMin: event.startMin, endMin: event.endMin,
        actualMinutes: event.actualMinutes, hours: event.hours, segments: clone(event.segments),
        periodId: event.periodId, stageIds: event.stageIds.slice(),
        inv2Id: count === 2 ? String(item.inv2Id || '') : '',
        inv2Manual: count === 2 && item.inv2Manual === true
      };
    });
    return saveState(next, 'تم حفظ إعدادات اللجنة الخاصة والصفوف المرتبطة بجدولها.');
  }

  async function saveManualSlot(uid, slot, teacherId, externalName) {
    if (!canManage()) return notify('تعديل تكليفات اللجنة الخاصة متاح لمدير النظام العام فقط.', 'warning');
    const current = config();
    const event = activeRecords().find(item => item.uid === uid);
    if (!event || !['inv1', 'inv2'].includes(slot)) return;
    if (slot === 'inv2' && current.monitorCount !== 2) return;
    const isExternal = teacherId === '__other__';
    const cleanExternalName = isExternal ? String(externalName || '').trim().slice(0, 160) : '';
    if (isExternal && !cleanExternalName) {
      notify('اكتب اسم المراقب في حقل «آخر» أولاً.', 'warning');
      return;
    }
    const teacher = teacherId && !isExternal ? teacherById(teacherId) : null;
    if (teacherId && !isExternal) {
      const issue = validationIssue(teacher, event, slot, activeRecords());
      if (issue) {
        notify(issue, 'warning');
        render();
        return;
      }
    }
    const next = clone(current);
    const index = next.assignments.findIndex(item => String(item.uid) === uid);
    const item = index >= 0 ? { ...next.assignments[index] } : {
      uid: event.uid, date: event.date, start: event.start, end: event.end,
      startMin: event.startMin, endMin: event.endMin, actualMinutes: event.actualMinutes,
      hours: event.hours, segments: clone(event.segments),
      periodId: event.periodId, stageIds: event.stageIds.slice(),
      inv1Id: '', inv2Id: '', inv1Manual: false, inv2Manual: false
    };
    item.date = event.date;
    item.start = event.start;
    item.end = event.end;
    item.startMin = event.startMin;
    item.endMin = event.endMin;
    item.actualMinutes = event.actualMinutes;
    item.hours = event.hours;
    item.segments = clone(event.segments);
    item.periodId = event.periodId;
    item.stageIds = event.stageIds.slice();
    item[slot + 'Id'] = teacher ? String(teacher.id) : '';
    item[slot + 'Manual'] = !!teacher;
    if (cleanExternalName) item[slot + 'ExternalName'] = cleanExternalName;
    else delete item[slot + 'ExternalName'];
    if (index >= 0) next.assignments[index] = item;
    else next.assignments.push(item);
    saveState(next, teacher ? 'تم حفظ التكليف اليدوي للجنة الخاصة.' :
      cleanExternalName ? 'تم حفظ اسم المراقب الخارجي للجنة الخاصة فقط.' :
        'تم إخلاء مقعد المراقبة في اللجنة الخاصة.');
  }

  // Plan special-committee seat edits from the daily signature preview.
  // This is deliberately a pure plan: official persistence is performed only
  // by the parent ExamDistributionWorkspace approval transaction.
  function planSignaturePreviewChanges(originalRows, editedRows) {
    const reject = reason => ({ok:false,reason});
    if ((!canManage() && !canManageDailySignaturePreviewApproval()) ||
        window.ExamDistributionWorkspace?.activeMode !== 'edit') {
      return reject('تعديل اللجنة الخاصة من المعاينة متاح لمدير النظام العام داخل مسودة التعديل الرسمي فقط.');
    }
    if (!Array.isArray(originalRows) || !Array.isArray(editedRows) ||
        originalRows.length !== editedRows.length) {
      return reject('تعذر مطابقة صفوف اللجنة الخاصة بين المعاينة الأصلية والمعدلة.');
    }
    const current = clone(config());
    const baseSignature = JSON.stringify(current);
    const events = activeRecords();
    const eventByUid = new Map(events.map(event => [String(event.uid),event]));
    const originals = new Map(), edits = new Map();
    const push = (map,row) => {
      const uid = String(row?.sourceSpecialUid || '');
      if (!uid) return false;
      const list = map.get(uid) || [];
      list.push(row);
      map.set(uid,list);
      return true;
    };
    for (const row of originalRows) if (!push(originals,row)) {
      return reject('يوجد تكليف للجنة الخاصة دون معرف ثابت؛ لم نعتمد أي تغيير.');
    }
    for (const row of editedRows) if (!push(edits,row)) {
      return reject('فُقد المعرف الثابت لأحد تكليفات اللجنة الخاصة في المعاينة.');
    }
    if (originals.size !== edits.size ||
        [...originals.keys()].some(uid => !edits.has(uid))) {
      return reject('إضافة أو حذف لجنة خاصة من صفحة التوقيع لا يمكن اعتماده كتكليف رسمي؛ استخدم إدارة اللجنة الخاصة.');
    }
    const roster = new Map(directory().map(teacher => [String(teacher.id),teacher]));
    const next = clone(current);
    const changed = [];
    const immutable = [
      'sourceSpecialUid','specialDate','specialStartMin','specialEndMin',
      'specialPeriodId','specialStageIds','specialRequiredMonitorCount','specialInv1Id','specialInv2Id',
      'specialInv1ExternalName','specialInv2ExternalName','specialInv1Manual',
      'specialInv2Manual'
    ];
    const same = (left,right) => JSON.stringify(left) === JSON.stringify(right);
    const slotChanges = [];

    for (const [uid, beforeCopies] of originals) {
      const afterCopies = edits.get(uid) || [];
      const event = eventByUid.get(uid);
      if (!event || beforeCopies.length !== afterCopies.length) {
        return reject('لم يعد تكليف اللجنة الخاصة يطابق جدول الاختبارات الحالي. أعد فتح المعاينة.');
      }
      const before = beforeCopies[0], after = afterCopies[0];
      if (beforeCopies.some(row => immutable.some(key => !same(row[key],before[key]))) ||
          afterCopies.some(row => immutable.some(key => !same(row[key],after[key]))) ||
          beforeCopies.length !== afterCopies.length) {
        return reject('تكررت هوية تكليف اللجنة الخاصة بصورة غير متطابقة.');
      }
      if (immutable.some(key => !same(before[key],after[key])) ||
          !same(before.committeeNum,after.committeeNum) ||
          !same(before.subject,after.subject) ||
          !same(before.previewGrade,after.previewGrade) ||
          !same(before.requiredMonitorCount,after.requiredMonitorCount) ||
          Number(after.requiredMonitorCount) !== Number(current.monitorCount)) {
        return reject('يمكن اعتماد تغيير أسماء مراقبي اللجنة الخاصة فقط. تغيير وصف اللجنة أو عدد المقاعد أو بياناتها يجب أن يتم من إدارة اللجنة الخاصة.');
      }
      if (String(event.date || '') !== String(before.specialDate || '') ||
          Number(event.startMin) !== Number(before.specialStartMin) ||
          Number(event.endMin) !== Number(before.specialEndMin) ||
          String(event.periodId || '') !== String(before.specialPeriodId || '') ||
          Number(current.monitorCount) !== Number(before.specialRequiredMonitorCount) ||
          String(event.inv1Id || '') !== String(before.specialInv1Id || '') ||
          String(event.inv2Id || '') !== String(before.specialInv2Id || '') ||
          String(event.inv1ExternalName || '') !== String(before.specialInv1ExternalName || '') ||
          String(event.inv2ExternalName || '') !== String(before.specialInv2ExternalName || '') ||
          (event.stageIds || []).map(String).join('|') !==
            (before.specialStageIds || []).map(String).join('|')) {
        return reject('تغير مصدر اللجنة الخاصة منذ فتح المعاينة؛ أغلق الكشف وافتح نسخة حديثة.');
      }
      const displayFields = ['inv1Name','inv1Key','inv2Name','inv2Key','previewAdminExceptionKey'];
      if (afterCopies.some(row => displayFields.some(key => !same(row[key],after[key])))) {
        return reject('اختلفت نسخ اللجنة الخاصة المكررة داخل كشف التوقيع؛ وحّد التعديل ثم أعد المحاولة.');
      }

      for (const slot of ['inv1','inv2']) {
        if (slot === 'inv2' && current.monitorCount !== 2) continue;
        const nameField = slot + 'Name', keyField = slot + 'Key';
        const beforeName = String(before[nameField] || '');
        const afterName = String(after[nameField] || '');
        const beforeKey = String(before[keyField] || '');
        const afterKey = String(after[keyField] || '');
        const beforeOverrideKey = String(before.previewAdminExceptionKey || '');
        const afterOverrideKey = String(after.previewAdminExceptionKey || '');
        const adminOverride = !!afterKey && afterOverrideKey === afterKey &&
          /^id:.+/.test(afterOverrideKey);
        if (beforeName === afterName && beforeKey === afterKey &&
            beforeOverrideKey === afterOverrideKey) continue;

        let nextId = '', nextTeacher = null;
        if (!afterKey && !afterName) {
          nextId = '';
        } else {
          const match = /^id:(.+)$/.exec(afterKey);
          const teacher = match ? roster.get(match[1]) : null;
          if (!teacher || String(teacher.name || '') !== afterName) {
            return reject('اعتماد تعديل اللجنة الخاصة يتطلب اختيار معلم مسجل من دليل المدرسة؛ لا يمكن اعتماد اسم مكتوب يدوياً.');
          }
          nextId = String(teacher.id);
          nextTeacher = teacher;
        }
        slotChanges.push({
          uid,slot,nextId,nextTeacher,event,adminOverride,
          clearAdminOverride:beforeOverrideKey !== afterOverrideKey && !adminOverride
        });
      }
    }

    if (!slotChanges.length) {
      return {ok:true,changed:false,changedSeatCount:0,baseSignature,nextConfig:current};
    }
    const assignmentByUid = new Map(next.assignments.map((item,index) => [String(item.uid || ''),index]));
    for (const change of slotChanges) {
      let index = assignmentByUid.get(change.uid);
      if (index === undefined) {
        const event = change.event;
        index = next.assignments.length;
        next.assignments.push({
          uid:event.uid,date:event.date,start:event.start,end:event.end,
          startMin:event.startMin,endMin:event.endMin,actualMinutes:event.actualMinutes,
          hours:event.hours,segments:clone(event.segments),periodId:event.periodId,
          stageIds:clone(event.stageIds),inv1Id:'',inv2Id:'',
          inv1Manual:false,inv2Manual:false
        });
        assignmentByUid.set(change.uid,index);
      }
      const item = next.assignments[index];
      const previousId = String(item[change.slot + 'Id'] || '');
      item[change.slot + 'Id'] = change.nextId;
      item[change.slot + 'Manual'] = !!change.nextTeacher;
      delete item[change.slot + 'ExternalName'];
      const overrideIds = new Set((Array.isArray(item.adminManualDutyOverrideTeacherIds)
        ? item.adminManualDutyOverrideTeacherIds : []).map(String));
      if (change.adminOverride && change.nextId) overrideIds.add(String(change.nextId));
      else if (previousId && (previousId !== String(change.nextId || '') || change.clearAdminOverride))
        overrideIds.delete(previousId);
      const scopedOverrideIds = [...overrideIds].filter(id =>
        [item.inv1Id,item.inv2Id].map(String).includes(String(id)));
      if (scopedOverrideIds.length) item.adminManualDutyOverrideTeacherIds = scopedOverrideIds;
      else delete item.adminManualDutyOverrideTeacherIds;
      changed.push(change.uid + ':' + change.slot);
    }

    // Validate the complete proposed special-duty set against the newly
    // planned ordinary committees, existing correction release and floor
    // assignments. Validation happens before anything is staged or persisted.
    const plannedRecords = buildActiveRecords(next.assignments);
    for (const change of slotChanges) {
      if (!change.nextId) continue;
      const teacher = change.nextTeacher;
      const issue = validationIssue(teacher,change.event,change.slot,plannedRecords,null,change.adminOverride);
      if (issue) {
        return reject(teacher.name + ': ' + issue);
      }
    }
    return {
      ok:true,changed:true,changedSeatCount:slotChanges.length,
      changedUids:[...new Set(slotChanges.map(item=>item.uid))],
      adminExceptionUids:[...new Set(slotChanges.filter(item=>item.adminOverride).map(item=>item.uid))],
      adminExceptionTeacherIds:[...new Set(slotChanges.filter(item=>item.adminOverride && item.nextId)
        .map(item=>item.nextId))],
      adminExceptions:slotChanges.filter(item=>item.adminOverride && item.nextId)
        .map(item=>({uid:item.uid,teacherId:item.nextId})),
      baseSignature,baseConfig:current,nextConfig:next
    };
  }

  // Stage only in the already-open official edit workspace. The call does not
  // write locally or remotely; approveExamDistributionEditsInternal() owns the
  // single audited save and revision-checked cloud commit.
  function stageSignaturePreviewChanges(originalRows, editedRows, expectedBaseSignature) {
    if ((!canManage() && !canManageDailySignaturePreviewApproval()) ||
        window.ExamDistributionWorkspace?.activeMode !== 'edit') {
      return {ok:false,reason:'لا يمكن وضع تكليفات اللجنة الخاصة خارج مسودة التعديل الرسمي.'};
    }
    // Re-run identity, schedule, roster and duty validation at the staging
    // boundary. Never accept a caller-constructed plan/nextConfig object.
    const plan = planSignaturePreviewChanges(originalRows,editedRows);
    if (!plan.ok) return plan;
    if (typeof expectedBaseSignature !== 'string' || !expectedBaseSignature ||
        plan.baseSignature !== expectedBaseSignature) {
      return {ok:false,reason:'توقيع إعدادات اللجنة الخاصة مفقود أو تغيّر أثناء الاعتماد؛ افتح المعاينة من جديد.'};
    }
    if (plan.changed !== true) return {ok:true,changed:false,changedSeatCount:0};
    state.specialCommittee = clone(plan.nextConfig);
    teacherDutyDateIndexCache = null;
    proposal = null;
    return {ok:true,changed:true,changedSeatCount:plan.changedSeatCount};
  }

  function buildProposal() {
    if (!canManage()) return notify('التوزيع المقترح للجنة الخاصة متاح لمدير النظام العام فقط.', 'warning');
    const current = config();
    if (!current.enabled) return notify('أنشئ اللجنة الخاصة وحدد الصفوف أولاً.', 'warning');
    const events = activeRecords();
    if (!events.length) return notify('لا توجد اختبارات فعلية للصفوف المحددة في الجدول الحالي.', 'warning');

    const teachers = directory();
    // Special-committee support for Grades 9–11 is balanced against the core
    // workload only. Paid Grade 12 hours remain outside this fairness ledger.
    const stats = new Map((Array.isArray(state.coreTeacherStats) ? state.coreTeacherStats : [])
      .map(item => [String(item.id), item]));
    const plannedHours = new Map();
    const plannedDays = new Map();
    const plannedDuties = new Map();
    const addPlannedDuty = (teacherId, event) => {
      const id = String(teacherId || '');
      if (!id) return;
      plannedHours.set(id, (plannedHours.get(id) || 0) + (Number(event.hours) || 0));
      const days = plannedDays.get(id) || new Set();
      days.add(dayKey(event.date));
      plannedDays.set(id, days);
      plannedDuties.set(id, (plannedDuties.get(id) || 0) + 1);
    };

    const working = clone(current.assignments);
    const byUid = new Map(working.map(item => [String(item.uid || ''), item]));
    const issues = [];
    const validationContext = buildProposalValidationContext(events, teachers);
    // Keep one stable record array so the WeakMap index is reused across
    // validations. Refresh only the two mutable monitor IDs before each check.
    const plannedRecordSnapshots = events.map(event => ({
      ...event,
      inv1Id: '',
      inv2Id: ''
    }));
    const plannedRecords = () => {
      plannedRecordSnapshots.forEach(record => {
        const saved = byUid.get(String(record.uid)) || {};
        record.inv1Id = String(saved.inv1Id || '');
        record.inv2Id = current.monitorCount === 2 ? String(saved.inv2Id || '') : '';
      });
      return plannedRecordSnapshots;
    };
    const invalidatePlannedDutyIndex = () => {
      validationContext.specialDutyIndices = new WeakMap();
    };
    proposalValidationContext = validationContext;
    const baseHoursById = new Map(teachers.map(teacher => [
      String(teacher.id), Math.max(0, Number(stats.get(String(teacher.id))?.hours) || 0)
    ]));
    const baseDaysById = new Map(teachers.map(teacher => {
      const days = stats.get(String(teacher.id))?.daysSet;
      return [String(teacher.id), new Set(
        days instanceof Set ? [...days].map(dayKey) : Array.isArray(days) ? days.map(dayKey) : []
      )];
    }));
    let vacancies = 0;

    // Phase 1: normalize the whole session list and account for all preserved
    // assignments before allocating any vacancy. This ensures a manual pin on
    // a later date still contributes its hours when an earlier vacancy is filled.
    events.forEach(event => {
      let saved = byUid.get(event.uid);
      if (!saved) {
        saved = {
          uid: event.uid, date: event.date, start: event.start, end: event.end,
          startMin: event.startMin, endMin: event.endMin, actualMinutes: event.actualMinutes,
          hours: event.hours, segments: clone(event.segments),
          periodId: event.periodId, stageIds: event.stageIds.slice(),
          inv1Id: '', inv2Id: '', inv1Manual: false, inv2Manual: false
        };
        working.push(saved);
        byUid.set(event.uid, saved);
      }
      Object.assign(saved, {
        date: event.date, start: event.start, end: event.end,
        startMin: event.startMin, endMin: event.endMin,
        actualMinutes: event.actualMinutes, hours: event.hours, segments: clone(event.segments),
        periodId: event.periodId, stageIds: event.stageIds.slice()
      });
    });

    events.forEach(event => {
      const saved = byUid.get(event.uid);
      for (const slot of (current.monitorCount === 1 ? ['inv1'] : ['inv1', 'inv2'])) {
        const idKey = slot + 'Id';
        const manualKey = slot + 'Manual';
        const rawId = String(saved[idKey] || '');
        const externalName = String(saved[slot + 'ExternalName'] || '').trim();
        // A name-only external appointment is a fixed print-only duty.
        if (externalName) continue;

        const existing = teacherById(rawId);
        if (existing && saved[manualKey] === true) {
          const issue = validationIssue(existing, event, slot, plannedRecords(), validationContext);
          if (issue) {
            issues.push({ uid: event.uid, slot, message: issue });
            vacancies++;
            continue;
          }
          addPlannedDuty(existing.id, event);
          continue;
        }
        if (saved[manualKey] === true && !existing) {
          issues.push({
            uid: event.uid, slot,
            message: 'المعلم المحدد يدوياً لم يعد موجوداً في دليل المدرسة؛ راجع هذا التكليف دون استبداله تلقائياً.'
          });
          vacancies++;
          continue;
        }

        if (existing && !validationIssue(existing, event, slot, plannedRecords(), validationContext)) {
          // Retain a valid previous automatic assignment and count its workload
          // before balancing the remaining vacant slots.
          addPlannedDuty(existing.id, event);
          continue;
        }

        // Only automatic selections may be released and recalculated.
        if (rawId) {
          saved[idKey] = '';
          invalidatePlannedDutyIndex();
        }
        saved[manualKey] = false;
      }
    });

    // Phase 2: only vacant directory-teacher seats are eligible for automatic
    // filling. All preserved assignments have already contributed their hours.
    events.forEach(event => {
      const saved = byUid.get(event.uid);
      for (const slot of (current.monitorCount === 1 ? ['inv1'] : ['inv1', 'inv2'])) {
        const idKey = slot + 'Id';
        const manualKey = slot + 'Manual';
        if (String(saved[slot + 'ExternalName'] || '').trim()) continue;
        if (String(saved[idKey] || '').trim() || saved[manualKey] === true) continue;
        const otherSlot = slot === 'inv1' ? 'inv2Id' : 'inv1Id';

        const currentPlannedRecords = plannedRecords();
        const candidates = teachers.filter(teacher =>
          !validationIssue(teacher, event, slot, currentPlannedRecords, validationContext) &&
          String(saved[otherSlot] || '') !== String(teacher.id)
        ).sort((a, b) => {
          const aId = String(a.id), bId = String(b.id);
          const aHours = (baseHoursById.get(aId) || 0) + (plannedHours.get(aId) || 0);
          const bHours = (baseHoursById.get(bId) || 0) + (plannedHours.get(bId) || 0);
          const aDays = new Set([
            ...(baseDaysById.get(aId) || []), ...(plannedDays.get(aId) || [])
          ]).size;
          const bDays = new Set([
            ...(baseDaysById.get(bId) || []), ...(plannedDays.get(bId) || [])
          ]).size;
          const aDuties = plannedDuties.get(aId) || 0;
          const bDuties = plannedDuties.get(bId) || 0;
          return aHours - bHours || aDays - bDays || aDuties - bDuties ||
            String(a.name).localeCompare(String(b.name), 'ar') || aId.localeCompare(bId);
        });

        const chosen = candidates[0];
        if (!chosen) {
          vacancies++;
          continue;
        }
        saved[idKey] = String(chosen.id);
        saved[manualKey] = false;
        invalidatePlannedDutyIndex();
        addPlannedDuty(chosen.id, event);
      }
    });

    proposalValidationContext = null;
    proposal = { assignments: working, vacancies, issues, eventCount: events.length };
    render();
    notify(issues.length
      ? 'توجد تكليفات يدوية متعارضة أو غير صالحة وتحتاج إلى مراجعة قبل الاعتماد.'
      : vacancies
        ? 'أُعد مقترح شواغر اللجنة الخاصة مع ' + vacancies + ' مقعد يحتاج إلى استكمال يدوي.'
        : 'اكتمل مقترح شواغر اللجنة الخاصة. بقيت تكليفات المدير العام ثابتة وأُضيفت الشواغر فقط.',
      (vacancies || issues.length) ? 'warning' : 'success');
  }

  function commitProposal() {
    if (!canManage() || !proposal) return;
    const next = clone(config());
    next.assignments = proposal.assignments;
    saveState(next, 'تم اعتماد وحفظ تكليفات اللجنة الخاصة. لم يتغير توزيع اللجان العادية.');
  }

  function getPrintRecords(options) {
    const opts = options || {};
    return activeRecords().filter(record =>
      (!opts.date || record.date === dayKey(opts.date)) &&
      (!opts.stageId || record.stageIds.includes(String(opts.stageId)))
    ).map(record => ({
      ...record,
      inv1: record.inv1 ? { ...record.inv1 } : null,
      inv2: record.inv2 ? { ...record.inv2 } : null,
      inv1Name: String(record.inv1Name || record.inv1?.name || '').trim(),
      inv2Name: String(record.inv2Name || record.inv2?.name || '').trim(),
      committeeLabel: 'اللجنة الخاصة',
      committeeNum: 'خاصة',
      stageLabel: ({
        grade9: 'الصف التاسع',
        grade10: 'الصف العاشر',
        grade11: 'الصف الحادي عشر',
        grade12: 'الصف الثاني عشر'
      })[String(record.stageId || record.stageIds?.[0] || '')] || 'صف غير محدد',
      grade: (({
        grade9: 'الصف التاسع',
        grade10: 'الصف العاشر',
        grade11: 'الصف الحادي عشر',
        grade12: 'الصف الثاني عشر'
      })[String(record.stageId || record.stageIds?.[0] || '')] || 'صف غير محدد') + ' — اللجنة الخاصة',
      specialCommittee: true,
      requiredMonitorCount: config().monitorCount
    }));
  }

  function augmentTeacherStats(stats, options = {}) {
    const stageIds = Array.isArray(options.stageIds) && options.stageIds.length
      ? new Set(options.stageIds.map(String)) : null;
    const exclusiveStages = options.exclusiveStages === true;
    const hoursById = new Map();
    const slotsById = new Map();
    getPrintRecords().filter(record => {
      if (!stageIds) return true;
      const recordStages = Array.isArray(record.stageIds) ? record.stageIds.map(String) :
        (record.stageId ? [String(record.stageId)] : []);
      return exclusiveStages
        ? recordStages.length > 0 && recordStages.every(stage => stageIds.has(stage))
        : recordStages.some(stage => stageIds.has(stage));
    }).forEach(record => {
      [record.inv1, record.inv2].filter(Boolean).forEach(teacher => {
        const id = String(teacher.id || '');
        if (!id) return;
        hoursById.set(id, (hoursById.get(id) || 0) + Number(record.hours || 0));
        const slots = slotsById.get(id) || [];
        slots.push(record);
        slotsById.set(id, slots);
      });
    });
    return (Array.isArray(stats) ? stats : []).map(person => {
      const id = String(person.id || '');
      const extra = hoursById.get(id) || 0;
      if (!extra) return person;
      const daysSet = new Set(person.daysSet instanceof Set ? [...person.daysSet] : []);
      (slotsById.get(id) || []).forEach(record => daysSet.add(record.date));
      return {
        ...person,
        hours: (Number(person.hours) || 0) + extra,
        specialCommitteeHours: extra,
        specialCommitteeDuties: (slotsById.get(id) || []).length,
        daysSet,
        slots: [...(Array.isArray(person.slots) ? person.slots : []), ...(slotsById.get(id) || [])]
      };
    });
  }

  function render() {
    const panel = root();
    if (!panel || typeof state === 'undefined' || !state) return;
    const current = config();
    const editable = canManage();
    const stageLabels = {
      grade9: 'الصف التاسع', grade10: 'الصف العاشر',
      grade11: 'الصف الحادي عشر', grade12: 'الصف الثاني عشر'
    };
    const checkboxes = STAGE_ORDER.map(id =>
      '<label class="edm-special-stage"><input type="checkbox" data-special-stage value="' + id + '"' +
      (current.stageIds.includes(id) ? ' checked' : '') + (editable ? '' : ' disabled') +
      '><span>' + stageLabels[id] + '</span></label>'
    ).join('');
    const countSelect = '<label class="edm-special-count"><span>عدد المراقبين</span><select data-special-count' +
      (editable ? '' : ' disabled') + '><option value="1"' + (current.monitorCount === 1 ? ' selected' : '') +
      '>مراقب واحد</option><option value="2"' + (current.monitorCount === 2 ? ' selected' : '') +
      '>مراقبان</option></select></label>';
    const events = current.enabled ? activeRecords(proposal?.assignments) : [];
    // A single render may contain many exam sessions. Resolve/sort the school
    // directory once, not once per teacher slot on every session card.
    const teachersForRender = directory();
    const teacherByIdForRender = new Map(teachersForRender.map(teacher => [String(teacher.id), teacher]));
    const rows = events.map(event => {
      const slot = (name, label) => {
        const activeId = event[name + 'Id'];
        const externalName = String(event[name + 'ExternalName'] || '').trim();
        const selectedOther = !!externalName;
        const options = '<option value="">— اختر من دليل المعلمين —</option>' +
          teachersForRender.map(teacher => '<option value="' + esc(teacher.id) + '"' +
            (String(teacher.id) === activeId ? ' selected' : '') + '>' +
            esc(teacher.name) + '</option>').join('') +
          '<option value="__other__"' + (selectedOther ? ' selected' : '') + '>آخر</option>';
        const invalid = activeId && !teacherByIdForRender.has(String(activeId)) ? '<small class="edm-special-warning">المعلم المحفوظ لم يعد موجوداً في دليل المدرسة.</small>' : '';
        const externalInput = selectedOther
          ? '<input type="text" maxlength="160" data-special-external="' + name +
            '" data-special-uid="' + esc(event.uid) + '" value="' + esc(externalName) +
            '" placeholder="اكتب اسم المراقب" ' + (editable ? '' : 'disabled') + '>'
          : '';
        return '<label class="edm-special-slot"><span>' + label + '</span><select data-special-slot="' + name +
          '" data-special-uid="' + esc(event.uid) + '"' + (editable ? '' : ' disabled') + '>' +
          options + '</select>' + externalInput + invalid + '</label>';
      };
      const intervalLabel = (event.segments || []).map(segment =>
        segment.start + ' – ' + segment.end
      ).join('، ');
      const orphanNote = event.orphaned
        ? '<p class="edm-special-warning" role="status">' +
          esc(event.orphanReason || 'تكليف محفوظ يحتاج إلى مراجعة الجدول.') + '</p>'
        : '';
      return '<article class="edm-special-event"><div class="edm-special-event-head"><strong>' +
        esc(event.day || '') + ' • ' + esc(event.date) + '</strong><span>' +
        esc(intervalLabel || (event.start + ' – ' + event.end)) + ' (' +
        Number(event.hours).toFixed(2).replace(/\.00$/, '') + ' ساعة فعلية)</span></div><p>' +
        esc(event.stageLabels.join(' + ')) + ' — ' + esc(event.subject) +
        '</p>' + orphanNote + '<div class="edm-special-slots">' + slot('inv1', 'المراقب الأول') +
        (current.monitorCount === 2 ? slot('inv2', 'المراقب الثاني') : '') + '</div></article>';
    }).join('');
    const proposalHtml = proposal
      ? '<div class="edm-special-proposal"><strong>مقترح جاهز للمراجعة</strong><span>' +
        proposal.eventCount + ' موعداً • ' + proposal.vacancies + ' مقعد شاغر</span>' +
        (proposal.issues?.length ? '<ul class="edm-special-issues">' + proposal.issues.map(issue =>
          '<li>' + esc(issue.message) + '</li>').join('') + '</ul>' : '') +
        '<button type="button" data-special-proposal-save' + (editable && !proposal.issues?.length ? '' : ' disabled') +
        '>اعتماد تكليفات اللجنة الخاصة</button><button type="button" data-special-proposal-cancel>إلغاء المعاينة</button></div>'
      : '';
    panel.innerHTML =
      '<div class="edm-special-heading"><div><h3>اللجنة الخاصة</h3>' +
      '<p>لجنة مستقلة لطلبة ذوي الاحتياجات الخاصة. تستمد الجلسات من جداول الصفوف المحددة، ولها توزيع ذكي مستقل يملأ المقاعد الشاغرة فقط دون تغيير تكليفات المدير العام.</p></div>' +
      '<span class="edm-special-state">' + (current.enabled ? 'مفعّلة' : 'غير مفعّلة') + '</span></div>' +
      '<div class="edm-special-config"><div class="edm-special-stage-list">' + checkboxes + '</div>' +
      countSelect + '<button type="button" data-special-save-config' + (editable ? '' : ' disabled') +
      '>حفظ إعداد اللجنة</button></div>' +
      '<p class="edm-special-note">تُضاف ساعات اللجنة الخاصة إلى عبء المعلم وعدالة الساعات في الصفوف 9–11، وتُحفظ ساعات الصف الثاني عشر في تقاريره المستقلة. تبقى التكليفات التي يحددها المدير العام ثابتة؛ ويملأ التوزيع الذكي المقاعد الشاغرة فقط. يجوز إسناد معلم المادة والوافد في التاسع، كما يجوز تكليف المعلم بأكثر من جلسة في اليوم نفسه إذا لم تتداخل أوقاتها. وتظل مراقبة الدور والتصحيح والإعفاءات والتعارضات الزمنية موانع للتكليف.</p>' +
      (current.enabled ? (rows.length
        ? '<div class="edm-special-events"><div class="edm-special-events-heading"><strong>أيام اللجنة حسب جدول الاختبارات</strong>' +
          '<button type="button" data-special-proposal' + (editable ? '' : ' disabled') +
          '>توزيع ذكي لشواغر اللجنة</button></div>' + rows + proposalHtml + '</div>'
        : '<p class="edm-special-empty">لا توجد مواعيد اختبار فعلية للصفوف المختارة. تحقق من جدول الاختبارات.</p>') :
        '<p class="edm-special-empty">اختر الصفوف التي تضم طلاب اللجنة الخاصة، ثم احفظ الإعداد لإنشاء مواعيدها.</p>');
  }

  function bindEvents() {
    const panel = root();
    if (!panel || panel.dataset.specialBound === 'true') return;
    panel.dataset.specialBound = 'true';
    panel.addEventListener('click', event => {
      const save = event.target.closest('[data-special-save-config]');
      if (save) { event.preventDefault(); saveConfiguration(); return; }
      const generate = event.target.closest('[data-special-proposal]');
      if (generate) { event.preventDefault(); buildProposal(); return; }
      const approve = event.target.closest('[data-special-proposal-save]');
      if (approve) {
        event.preventDefault();
        // This is an independent commit action. Stop the event here so outer
        // manager/document handlers cannot reinterpret the same click.
        event.stopPropagation();
        approve.disabled = true;
        commitProposal();
        return;
      }
      const cancel = event.target.closest('[data-special-proposal-cancel]');
      if (cancel) { event.preventDefault(); proposal = null; render(); return; }
    });
    panel.addEventListener('change', event => {
      const select = event.target.closest('select[data-special-slot]');
      if (select) {
        const uid = String(select.dataset.specialUid || '');
        const slot = String(select.dataset.specialSlot || '');
        if (select.value === '__other__') {
          const label = select.closest('.edm-special-slot');
          let input = label && label.querySelector('[data-special-external="' + slot + '"]');
          if (!input && label) {
            input = document.createElement('input');
            input.type = 'text';
            input.maxLength = 160;
            input.placeholder = 'اكتب اسم المراقب';
            input.setAttribute('data-special-external', slot);
            input.setAttribute('data-special-uid', uid);
            select.insertAdjacentElement('afterend', input);
          }
          if (input) input.focus();
          return;
        }
        saveManualSlot(uid, slot, String(select.value || ''), '');
        return;
      }
      const input = event.target.closest('input[data-special-external]');
      if (input) {
        saveManualSlot(String(input.dataset.specialUid || ''),
          String(input.dataset.specialExternal || ''), '__other__', String(input.value || ''));
      }
    });
  }

  const api = Object.freeze({
    render,
    getPrintRecords,
    augmentTeacherStats,
    hasTeacherDutyOnDate,
    hasAdminApprovedOverlapWithDuty,
    planSignaturePreviewChanges,
    stageSignaturePreviewChanges,
    buildEventsForTest: buildEvents,
    getActiveRecords: activeRecords
  });
  window.ExamSpecialCommittee = api;
  bindEvents();
})();