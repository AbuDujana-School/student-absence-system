// =========================================================================
// MODULE 4: Teacher Parsing, Directory Rules & Constraint Validator
// =========================================================================
function normalizeTeacherExamSubject(value) {
  const subject = String(value || '').trim();
  return subject.includes('مهارات حياتي') ? 'المهارات الحياتية' : subject;
}

function matchSubjectKeyword(raw) {
  if (!raw) return 'غير محدد (يراقب الكل)';
  const s = raw.trim();
  if (s.includes('رياضيات')) return 'الرياضيات';
  if (s.includes('إنجليز') || s.includes('انجليز')) return 'اللغة الإنجليزية';
  if (s.includes('عربي')) return 'اللغة العربية';
  if (s.includes('إسلام') || s.includes('اسلام')) return 'التربية الإسلامية';
  if (s.includes('دراسات') || s.includes('وطني') || s.includes('حضار')) return 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)';
  // Check Environmental Science BEFORE generic Science!
  if (s.includes('بيئ')) return 'العلوم البيئية';
  if (s.includes('فيزيا')) return 'الفيزياء';
  if (s.includes('كيميا')) return 'الكيمياء';
  if (s.includes('أحياء') || s.includes('احياء')) return 'الأحياء';
  if (s.includes('علوم')) return 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)';
  if (s.includes('جغراف')) return 'الجغرافيا الاقتصادية';
  if (s.includes('تاريخ')) return 'التاريخ';
  if (s.includes('مهارات حياتي')) return 'المهارات الحياتية';
  if (s.includes('تقن') || s.includes('حاسوب')) return 'تقنية المعلومات';
  if (s.includes('رياضة')) return 'الرياضة المدرسية';
  if (s.includes('فنون')) return 'الفنون التشكيلية';
  if (s.includes('موسيق')) return 'المهارات الموسيقية';
  if (s.includes('أخصائي') || s.includes('اخصائي')) return 'أخصائي';
  if (s.includes('فني')) return 'فني';
  if (s.includes('إداري') || s.includes('اداري')) return 'إداري / أخرى';
  return 'غير محدد (يراقب الكل)';
}

function parseBulkLines(text, defaultNat) {
  const lines = String(text || '').split('\n').map(line => line.trim()).filter(Boolean);
  const parsed = [];
  for (const line of lines) {
    // Preserve the full teacher name: split only on an explicit field separator.
    const tabOrPipe = line.split(/[\t|]/).map(part => part.trim()).filter(Boolean);
    const dashParts = tabOrPipe.length > 1
      ? tabOrPipe
      : (line.match(/^(.*?)\s+[-–—]\s+(.*?)$/) || []).slice(1).map(part => part.trim()).filter(Boolean);
    const parts = dashParts.length ? dashParts : [line];
    const name = parts.shift() || line;
    let nat = defaultNat === 'وافد' ? 'وافد' : 'عماني';
    const roleParts = [];
    parts.forEach(part => {
      if (/عماني/.test(part)) nat = 'عماني';
      else if (/وافد/.test(part)) nat = 'وافد';
      else roleParts.push(part);
    });
    const rawRole = roleParts.join(' ').trim();
    const classification = rawRole ? classifySchoolDepartment(rawRole) : {
      groupId: 'unclassified',
      groupLabel: 'موظفون يحتاجون مراجعة التخصص',
      subject: 'غير محدد (يلزم تحديد التخصص)'
    };
    const safeClassification = classification.excluded ? {
      groupId: 'unclassified',
      groupLabel: 'موظفون يحتاجون مراجعة التخصص',
      subject: 'غير محدد (يلزم تحديد التخصص)'
    } : classification;
    parsed.push({
      id: `${nat === 'عماني' ? 'om' : 'ex'}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name,
      nat,
      subject: safeClassification.subject || matchSubjectKeyword(rawRole),
      directoryGroup: safeClassification.groupId || 'unclassified',
      directoryGroupLabel: safeClassification.groupLabel || 'موظفون يحتاجون مراجعة التخصص',
      classificationNeedsReview: safeClassification.groupId === 'unclassified',
      sourceCategory: 'إضافة يدوية',
      excludedDates: []
    });
  }
  return parsed;
}

function getScheduleConfigurationIssues() {
  const issues = [];
  (state.examSchedule || []).filter(ex => ['grade11','grade12'].includes(ex.stageId)).forEach(exam => {
    const stage = (state.examStages || []).find(item => item.id === exam.stageId);
    if (!stage || getStageScheduleMode(exam, stage) === 'all') return;
    (stage.committeeNumbers || []).forEach(num => {
      const setting = getStageClassSetting(exam, num, true);
      const className = examClassCode(exam.grade, num);
      if (setting.status === 'single' && !String(setting.subject || '').trim()) {
        issues.push('حدد مادة اختبار الشعبة ' + className + ' في ' + exam.day + ' ' + exam.date + '.');
      } else if (setting.status === 'groups' &&
          (setting.groups.length < 2 || setting.groups.some(group => !group.name.trim() || !group.subject.trim() || !group.room.trim()))) {
        issues.push('أكمل أسماء ومواد وقاعات مجموعات الشعبة ' + className + '، أو اختر «لا يوجد اختبار».');
      }
      if (setting.status !== 'none') {
        const startMin = scheduleTimeMinutes(setting.start);
        const endMin = scheduleTimeMinutes(setting.end);
        if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
          issues.push('راجع وقت اختبار الشعبة ' + className + '؛ يجب أن تكون النهاية بعد البداية.');
        }
      }
    });
  });
  return issues;
}

function getActiveCommittees() {
  const list = [];
  const stages = Array.isArray(state.examStages) ? state.examStages : ExamConfig.getDefaultStages();
  const schedule = Array.isArray(state.examSchedule) ? state.examSchedule : ExamConfig.getDefaultSchedule();
  stages.forEach(stage => {
    const exams = schedule.filter(ex => ex.stageId === stage.id || (!ex.stageId && ex.grade === stage.label));
    const numbers = Array.isArray(stage.committeeNumbers) ? stage.committeeNumbers : [];
    exams.forEach(ex => {
      if (!['grade11','grade12'].includes(stage.id)) {
        numbers.forEach(num => {
          const cls = stage.label + ' ' + (numbers.indexOf(num) + 1);
          list.push({ ...ex, subject: ex.subject, subjKeys: ex.subjKeys || [ex.subject],
            uid: `${ex.id}_c${num}`, examId: ex.id,
            committeeNum: num, classLabel: cls, committeeLabel: `لجنة ${num} (${cls})` });
        });
        return;
      }

      const mode = getStageScheduleMode(ex, stage);
      numbers.forEach(num => {
        const setting = mode === 'all'
          ? { status: 'single', subject: ex.subject, start: ex.start, end: ex.end, periodId: ex.periodId || '', groups: [] }
          : getStageClassSetting(ex, num, true);
        if (setting.status === 'none') return;
        const cls = stage.label + ' ' + (numbers.indexOf(num) + 1);
        const start = setting.start || ex.start;
        const end = setting.end || ex.end;
        const startMin = scheduleTimeMinutes(start);
        const endMin = scheduleTimeMinutes(end);
        const rawPeriod = String(setting.periodId ?? ex.periodId ?? '');
        const common = {
          ...ex,
          start,
          end,
          startMin: Number.isFinite(startMin) ? startMin : ex.startMin,
          endMin: Number.isFinite(endMin) ? endMin : ex.endMin,
          hours: Number.isFinite(startMin) && Number.isFinite(endMin) && endMin > startMin
            ? (endMin - startMin) / 60 : ex.hours,
          periodId: rawPeriod === 'auto' ? '' : rawPeriod,
          committeeNum: num,
          classLabel: cls,
          examId: ex.id
        };

        if (setting.status === 'groups') {
          if (setting.groups.length < 2 ||
              setting.groups.some(group => !group.name.trim() || !group.subject.trim() || !group.room.trim())) return;
          const rooms = new Map();
          setting.groups.forEach(group => {
            const room = group.room.trim() || 'القاعة نفسها';
            if (!rooms.has(room)) rooms.set(room, []);
            rooms.get(room).push(group);
          });
          const roomEntries = [...rooms.entries()].sort((a,b) => {
            const aDefault = a[0] === 'القاعة نفسها', bDefault = b[0] === 'القاعة نفسها';
            if (aDefault !== bDefault) return aDefault ? -1 : 1;
            return a[0].localeCompare(b[0], 'ar');
          });
          roomEntries.forEach(([room, roomGroups], roomIndex) => {
            const subject = roomGroups.map(group => group.name.trim() + ': ' + group.subject.trim()).join('؛ ');
            const subjKeys = [...new Set(roomGroups.flatMap(group => getG11SubjectKeys(group.subject, ex)))];
            const uid = roomEntries.length === 1 || roomIndex === 0
              ? `${ex.id}_c${num}`
              : `${ex.id}_c${num}_room_${roomIndex + 1}_${room.replace(/[^\\u0600-\\u06FF\\w-]/g, '').slice(0,18) || roomIndex + 1}`;
            const roomLabel = roomEntries.length > 1 ? ' — ' + room : '';
            list.push({ ...common, subject, subjKeys, uid,
              groupNames: roomGroups.map(group => group.name), room,
              committeeLabel: `لجنة ${num} (${cls})${roomLabel}` });
          });
          return;
        }

        const subject = String(setting.subject || ex.subject || '').trim();
        let subjKeys = getG11SubjectKeys(subject, ex);
        if (stage.id === 'grade11' && !state.g11ClassSettings?.[ex.id]?.[num] &&
            ex.trackOptions?.length && state.g11CommitteeSubjects?.[ex.id]?.[num]) {
          subjKeys = ex.id === 'g11_1' ? ['الرياضيات'] : getG11SubjectKeys(subject, ex);
        }
        list.push({ ...common, subject, subjKeys, uid: `${ex.id}_c${num}`,
          committeeLabel: `لجنة ${num} (${cls})` });
      });
    });
  });
  return list;
}

function computePeakConcurrent(committees) {
  const byDate = {};
  committees.forEach(c => { if (!byDate[c.date]) byDate[c.date] = []; byDate[c.date].push(c); });
  let peak = 0, peakDate = '';
  Object.entries(byDate).forEach(([date, items]) => {
    const points = [];
    items.forEach(c => { points.push({ min: c.startMin, delta: 1 }); points.push({ min: c.endMin, delta: -1 }); });
    points.sort((a, b) => a.min - b.min || a.delta - b.delta);
    let cur = 0;
    points.forEach(p => { cur += p.delta; if (cur > peak) { peak = cur; peakDate = date; } });
  });
  return { peak, peakDate };
}

function getExamPeriodId(record) {
  const explicit = String(record?.periodId || record?.periodNumber || record?.period || '').trim();
  if (explicit) return explicit;
  const startMin = Number(record?.startMin);
  if (Number.isFinite(startMin)) return 'start-' + startMin;
  return 'start-' + String(record?.start || 'unknown');
}

function getExamPeriodKey(record) {
  return String(record?.date || '') + '|' + getExamPeriodId(record);
}

function getExamPeriodLabel(record) {
  if (record?.periodLabel) return String(record.periodLabel);
  const periodId = getExamPeriodId(record);
  if (!periodId.startsWith('start-')) return ({ '1': 'الفترة الأولى', '2': 'الفترة الثانية', '3': 'الفترة الثالثة' }[periodId] || 'الفترة ' + periodId);
  const start = String(record?.start || '').trim();
  const end = String(record?.end || '').trim();
  return start && end ? 'الفترة ' + start + '–' + end : (start ? 'الفترة ' + start : 'الفترة');
}

function getStandbyPeriodGroups(committees) {
  const groups = new Map();
  (committees || []).forEach(c => {
    const key = getExamPeriodKey(c);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        date: String(c.date || ''),
        periodId: getExamPeriodId(c),
        label: getExamPeriodLabel(c),
        startMin: Number(c.startMin) || 0,
        committees: [],
        stageIds: new Set()
      });
    }
    const group = groups.get(key);
    group.committees.push(c);
    const stageLabel = String((state.examStages || []).find(stage => stage.id === c.stageId)?.label || c.grade || c.stageId || 'unknown');
    group.stageIds.add(stageLabel);
  });
  return [...groups.values()].map(group => ({
    ...group,
    stageIds: [...group.stageIds].sort()
  })).sort((a,b) => a.date.localeCompare(b.date) || a.startMin - b.startMin || a.periodId.localeCompare(b.periodId));
}

// Rebuilt once with the current schedule; hot allocation loops only read this Set.
let activeStandbyPeriodKeysForAllocation = new Set();

function refreshActiveStandbyPeriodKeys(committees) {
  activeStandbyPeriodKeysForAllocation = new Set(
    getStandbyPeriodGroups(committees || []).map(group => group.key)
  );
}

function isTeacherPinnedAsStandbyOnDate(teacherId, date) {
  const prefix = String(date || '') + '|';
  const id = String(teacherId);
  return Object.entries(state.standbyManualByPeriod || {}).some(([key, ids]) =>
    key.startsWith(prefix) && activeStandbyPeriodKeysForAllocation.has(key) &&
    Array.isArray(ids) && ids.some(value => String(value) === id)
  );
}

function computeDailyStaffRequirement(committees) {
  const groups = getStandbyPeriodGroups(committees || []);
  const byDate = new Map();
  groups.forEach(group => {
    if (!byDate.has(group.date)) byDate.set(group.date, { date: group.date, committeeCount: 0, requiredStandby: 0, periods: [] });
    const row = byDate.get(group.date);
    row.committeeCount += group.committees.length;
    row.requiredStandby += group.stageIds.length;
    row.periods.push({ key: group.key, label: group.label, required: group.stageIds.length, stageIds: group.stageIds.slice() });
  });
  const details = [...byDate.values()].map(row => ({
    ...row,
    minimumTeachers: row.committeeCount * 2 + row.requiredStandby
  })).sort((a,b) => a.date.localeCompare(b.date));
  return details.reduce((best, row) => row.minimumTeachers > best.peak
    ? { peak: row.minimumTeachers, peakDate: row.date, details }
    : best, { peak: 0, peakDate: '', details });
}

function buildStandbyPlan(committees, teacherStats, releaseMap) {
  const groups = getStandbyPeriodGroups(committees || []);
  const committeesByDate = new Map();
  (committees || []).forEach(committee => {
    if (!committeesByDate.has(committee.date)) committeesByDate.set(committee.date, []);
    committeesByDate.get(committee.date).push(committee);
  });
  const teacherById = new Map((teacherStats || []).filter(t => t && t.id).map(t => [String(t.id), t]));
  const assignedByDate = new Map();
  (committees || []).forEach(c => {
    if (!assignedByDate.has(c.date)) assignedByDate.set(c.date, new Set());
    [c.inv1?.id, c.inv2?.id].filter(Boolean).forEach(id => assignedByDate.get(c.date).add(String(id)));
  });

  const byPeriod = {};
  const byDate = {};
  const requirementByDate = {};
  const additionalByPeriod = {};
  const additionalByDate = {};
  const shortages = [];
  const standbyRank = (a,b) =>
    (Number(b.hours) || 0) - (Number(a.hours) || 0) ||
    ((b.daysSet?.size || 0) - (a.daysSet?.size || 0)) ||
    ((a.standbyPeriods?.length || 0) - (b.standbyPeriods?.length || 0)) ||
    String(a.id).localeCompare(String(b.id));

  const periodStates = groups.map(group => {
    const assignedIds = assignedByDate.get(group.date) || new Set();
    const eligibleByStage = new Map(group.stageIds.map(stageLabel => {
      // A subject teacher is excluded from every standby pool that day if
      // any exam in the same stage conflicts, even when that paper is in
      // another non-overlapping period.
      const stageCommittees = (committeesByDate.get(group.date) || [])
        .filter(committee => isCommitteeInStandbyStage(committee, stageLabel));
      const candidates = [...teacherById.values()].filter(t =>
        !assignedIds.has(String(t.id)) &&
        teacherServesReleaseStage(t, stageLabel) &&
        !ConstraintValidator.isExcused(t, group.date) &&
        !ConstraintValidator.isGradingReleaseDay(t, group.date, releaseMap) &&
        stageCommittees.every(c => !ConstraintValidator.isSubjectConflict(t, c))
      );
      return [stageLabel, candidates];
    }));
    const eligible = [...new Map([...eligibleByStage.values()].flat()
      .map(t => [String(t.id), t])).values()];
    return {
      group, eligible, eligibleByStage,
      eligibleById: new Map(eligible.map(t => [String(t.id), t])),
      pinnedIds: [...new Set((state.standbyManualByPeriod?.[group.key] || []).map(String))],
      chosen: [], stageAssignments: [], issues: []
    };
  });

  // Solve the scarcest periods and stages first. The used set is per day, so
  // one teacher cannot cover two standby duties on the same day.
  const statesByDate = new Map();
  periodStates.forEach(periodState => {
    const date = periodState.group.date;
    if (!statesByDate.has(date)) statesByDate.set(date, []);
    statesByDate.get(date).push(periodState);
  });

  statesByDate.forEach((dailyStates, date) => {
    const usedStandby = new Set();
    dailyStates.sort((a,b) => {
      const aPinned = Math.min(a.pinnedIds.length, a.group.stageIds.length);
      const bPinned = Math.min(b.pinnedIds.length, b.group.stageIds.length);
      if (aPinned !== bPinned) return bPinned - aPinned;
      const slack = row => row.group.stageIds.reduce((sum, stage) =>
        sum + (row.eligibleByStage.get(stage) || []).filter(t =>
          !row.pinnedIds.includes(String(t.id))).length, 0) - row.group.stageIds.length;
      return slack(a) - slack(b) ||
        a.group.startMin - b.group.startMin ||
        a.group.periodId.localeCompare(b.group.periodId);
    });

    dailyStates.forEach(periodState => {
      const { group, eligibleById, eligibleByStage, pinnedIds, chosen, stageAssignments, issues } = periodState;
      if (pinnedIds.length > group.stageIds.length) {
        issues.push('عدد الاحتياط المثبت يدويًا يتجاوز المطلوب لهذه الفترة');
      }
      const assignedStages = new Set();
      pinnedIds.forEach(id => {
        const teacher = eligibleById.get(String(id));
        if (!teacher) {
          issues.push('معلم الاحتياط المثبت غير متاح أو لديه تعارض: ' + (teacherById.get(String(id))?.name || id));
          return;
        }
        if (usedStandby.has(String(id))) {
          issues.push('المعلم مثبت احتياطًا في فترة أخرى من اليوم نفسه: ' + teacher.name);
          return;
        }
        const stageLabel = group.stageIds.find(stage =>
          !assignedStages.has(stage) &&
          (eligibleByStage.get(stage) || []).some(item => String(item.id) === String(id))
        );
        if (!stageLabel) {
          issues.push('المعلم المثبت لا يخدم أي مرحلة مطلوبة في هذه الفترة: ' + teacher.name);
          return;
        }
        assignedStages.add(stageLabel);
        chosen.push(teacher);
        stageAssignments.push({ stageLabel, teacher });
        usedStandby.add(String(id));
      });

      // Least-flexible stage first ensures a broad-scope teacher is not consumed
      // before the only stage-specific standby candidate is assigned.
      const pendingStages = group.stageIds.filter(stage => !assignedStages.has(stage))
        .sort((a,b) =>
          (eligibleByStage.get(a) || []).filter(t => !usedStandby.has(String(t.id))).length -
          (eligibleByStage.get(b) || []).filter(t => !usedStandby.has(String(t.id))).length
        );
      pendingStages.forEach(stageLabel => {
        const teacher = (eligibleByStage.get(stageLabel) || [])
          .filter(t => !usedStandby.has(String(t.id)) && !chosen.some(item => String(item.id) === String(t.id)))
          .sort(standbyRank)[0];
        if (!teacher) {
          issues.push('لا يوجد احتياط مؤهل للمرحلة ' + stageLabel);
          return;
        }
        assignedStages.add(stageLabel);
        chosen.push(teacher);
        stageAssignments.push({ stageLabel, teacher });
        usedStandby.add(String(teacher.id));
      });

      chosen.forEach(t => {
        if (!Array.isArray(t.standbyPeriods)) t.standbyPeriods = [];
        if (!t.standbyPeriods.includes(group.key)) t.standbyPeriods.push(group.key);
        if (!Array.isArray(t.standbyDates)) t.standbyDates = [];
        if (!t.standbyDates.includes(date)) t.standbyDates.push(date);
      });

      const entry = {
        key: group.key, date: group.date, periodId: group.periodId, label: group.label, startMin: group.startMin,
        required: group.stageIds.length, stageIds: group.stageIds.slice(),
        committeeCount: group.committees.length,
        teachers: chosen.map(t => ({ id: t.id, name: t.name, nat: t.nat, subject: t.subject })),
        stageAssignments: stageAssignments.map(item => ({
          stageLabel: item.stageLabel,
          teacher: { id: item.teacher.id, name: item.teacher.name, nat: item.teacher.nat, subject: item.teacher.subject }
        }))
      };
      byPeriod[group.key] = entry;
      byDate[date] = byDate[date] || [];
      byDate[date].push(...entry.teachers);
      requirementByDate[date] = (requirementByDate[date] || 0) + entry.required;
      if (issues.length || chosen.length < entry.required) {
        shortages.push({
          date, periodId: group.periodId, label: group.label,
          required: entry.required, assigned: chosen.length,
          missing: Math.max(0, entry.required - chosen.length), issues
        });
      }
    });

    // Additional standby is calculated per period, not as a full-day reservation.
    // A teacher who is basic standby in another non-overlapping period remains
    // available as an extra here; a simultaneous basic duty still blocks them.
    const periodBounds = row => ({
      start: Math.min(...row.group.committees.map(c => Number(c.startMin) || 0)),
      end: Math.max(...row.group.committees.map(c => Number(c.endMin) || 0))
    });
    const overlaps = (left, right) => {
      const a = periodBounds(left), b = periodBounds(right);
      if (!a.start || !a.end || !b.start || !b.end) return true;
      return a.start < b.end && b.start < a.end;
    };
    const dateAdditional = new Map();
    dailyStates.forEach(periodState => {
      const ownBasicIds = new Set(periodState.chosen.map(t => String(t.id)));
      const overlappingBasicIds = new Set(dailyStates
        .filter(other => other !== periodState && overlaps(other, periodState))
        .flatMap(other => other.chosen.map(t => String(t.id))));
      const extras = [...new Map([...periodState.eligibleByStage.values()].flat()
        .filter(t => !ownBasicIds.has(String(t.id)) && !overlappingBasicIds.has(String(t.id)))
        .map(t => [String(t.id), t])).values()]
        .sort(standbyRank)
        .map(t => ({ id: t.id, name: t.name, nat: t.nat, subject: t.subject }));
      byPeriod[periodState.group.key].additionalTeachers = extras;
      additionalByPeriod[periodState.group.key] = extras;
      extras.forEach(teacher => {
        const id = String(teacher.id);
        if (!dateAdditional.has(id)) dateAdditional.set(id, { ...teacher, availablePeriods: [] });
        dateAdditional.get(id).availablePeriods.push({
          key: periodState.group.key,
          periodId: periodState.group.periodId,
          label: periodState.group.label
        });
      });
    });
    additionalByDate[date] = [...dateAdditional.values()];
  });

  return {
    byPeriod, byDate, requirementByDate, shortages,
    additionalByPeriod, additionalByDate,
    ok: shortages.length === 0
  };
}

function computePeakDailyCommitteeCount(committees) {
  const byDate = {};
  (committees || []).forEach(c => { byDate[c.date] = (byDate[c.date] || 0) + 1; });
  return Object.entries(byDate).reduce((best, [date, count]) =>
    count > best.peak ? { peak: count, peakDate: date } : best,
  { peak: 0, peakDate: '' });
}


// General correction-release planning. All dates are derived from the active
// schedule; no school-year dates or fixed next-day assumptions live in code.
function getTeacherReleaseGroupId(teacher) {
  const direct = String(teacher?.directoryGroup || '').trim();
  const known = new Set([
    'science', 'social', 'math', 'english', 'arabic', 'islamic',
    'activities-life-skills', 'activities-it', 'activities-sports',
    'activities-arts', 'activities-music'
  ]);
  if (known.has(direct)) return direct;

  const subject = normalizeTeacherExamSubject(teacher?.subject);
  const bySubject = {
    'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)': 'science',
    'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)': 'social',
    'الدراسات الاجتماعية': 'social',
    'الرياضيات': 'math',
    'الرياضيات الأساسية': 'math',
    'الرياضيات المتقدمة': 'math',
    'اللغة الإنجليزية': 'english',
    'الإنجليزية': 'english',
    'اللغة العربية': 'arabic',
    'العربية': 'arabic',
    'التربية الإسلامية': 'islamic',
    'المهارات الحياتية': 'activities-life-skills',
    'تقنية المعلومات': 'activities-it',
    'الرياضة المدرسية': 'activities-sports',
    'الفنون التشكيلية': 'activities-arts',
    'المهارات الموسيقية': 'activities-music'
  };
  if (bySubject[subject]) return bySubject[subject];
  if (!subject || ['أخصائي','فني','إداري / أخرى','غير محدد (يراقب الكل)','غير محدد (يلزم تحديد التخصص)'].includes(subject)) return null;
  return 'subject:' + subject;
}

function getExamReleaseEntitlements(exam) {
  const keys = [...new Set((Array.isArray(exam?.subjKeys) ? exam.subjKeys : [])
    .map(value => String(value || '').trim()).filter(Boolean))];
  const subject = String(exam?.subject || '').trim();
  const allText = [subject, ...keys].join(' ');
  const has = value => keys.includes(value) || subject.includes(value);
  const result = [];
  const labels = {
    science: 'معلمو العلوم',
    social: 'معلمو الدراسات الاجتماعية',
    math: 'معلمو الرياضيات',
    english: 'معلمو اللغة الإنجليزية',
    arabic: 'معلمو اللغة العربية',
    islamic: 'معلمو التربية الإسلامية',
    'activities-life-skills': 'معلمو المهارات الحياتية',
    'activities-it': 'معلمو تقنية المعلومات',
    'activities-sports': 'معلمو الرياضة المدرسية',
    'activities-arts': 'معلمو الفنون التشكيلية',
    'activities-music': 'معلمو المهارات الموسيقية'
  };

  // Science release is earned only after the configured qualifying papers.
  // The default excludes Biology; an administrator may change the trigger list in settings.
  const scienceTriggers = Array.isArray(state.distributionPolicy?.gradingReleaseTriggers?.science)
    ? state.distributionPolicy.gradingReleaseTriggers.science
    : ['الفيزياء', 'الكيمياء', 'العلوم البيئية'];
  const matchedScience = scienceTriggers.filter(has);
  if (matchedScience.length) {
    result.push({
      groupId: 'science',
      groupLabel: labels.science,
      matchSubjects: ['العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)', ...matchedScience]
    });
  }

  // Social-studies release is earned after Social Studies / This Is My Country.
  // History, Islamic Civilization, and Economic Geography are explicitly excluded,
  // even if legacy exam rows also contain the broad "الدراسات الاجتماعية" tag.
  const socialBlocked = Array.isArray(state.distributionPolicy?.gradingReleaseExclusions?.social)
    ? state.distributionPolicy.gradingReleaseExclusions.social
    : ['التاريخ', 'الحضارة الإسلامية', 'الجغرافيا الاقتصادية'];
  const socialTriggers = Array.isArray(state.distributionPolicy?.gradingReleaseTriggers?.social)
    ? state.distributionPolicy.gradingReleaseTriggers.social
    : ['الدراسات الاجتماعية', 'هذا وطني'];
  const hasSocialBlock = socialBlocked.some(token => has(token) || subject.includes(token));
  const hasSocialTrigger = socialTriggers.some(token => has(token) || subject.includes(token));
  if (hasSocialTrigger && !hasSocialBlock) {
    result.push({
      groupId: 'social',
      groupLabel: labels.social,
      matchSubjects: ['الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)', 'الدراسات الاجتماعية', 'هذا وطني']
    });
  }

  const map = new Map([
    ['الرياضيات', 'math'], ['الرياضيات الأساسية', 'math'], ['الرياضيات المتقدمة', 'math'],
    ['اللغة الإنجليزية', 'english'], ['الإنجليزية', 'english'],
    ['اللغة العربية', 'arabic'], ['العربية', 'arabic'],
    ['التربية الإسلامية', 'islamic'],
    ['المهارات الحياتية', 'activities-life-skills'],
    ['تقنية المعلومات', 'activities-it'],
    ['الرياضة المدرسية', 'activities-sports'],
    ['الفنون التشكيلية', 'activities-arts'],
    ['المهارات الموسيقية', 'activities-music']
  ]);
  const seen = new Set(result.map(item => item.groupId));
  keys.forEach(key => {
    const groupId = map.get(key);
    if (!groupId || seen.has(groupId)) return;
    seen.add(groupId);
    result.push({ groupId, groupLabel: labels[groupId] || ('معلمو ' + key), matchSubjects: [key] });
  });

  // Preserve the existing exact-subject entitlement for other real school
  // subjects, but never turn excluded science/social subjects into a release.
  const excludedOnly = new Set([
    'الأحياء', 'العلوم', 'التاريخ', 'الحضارة الإسلامية', 'الجغرافيا الاقتصادية'
  ]);
  if (!result.length) {
    const fallback = keys.find(key => !excludedOnly.has(key) &&
      !['الدراسات الاجتماعية', 'هذا وطني'].includes(key));
    if (fallback && !['غير محدد', 'اختبار عجز تجريبي'].includes(fallback)) {
      result.push({
        groupId: 'subject:' + fallback,
        groupLabel: 'معلمو ' + fallback,
        matchSubjects: [fallback]
      });
    }
  }

  return result;
}


function getExamReleaseControlEntitlements(exam) {
  const keys = [...new Set((Array.isArray(exam?.subjKeys) ? exam.subjKeys : [])
    .map(value => String(value || '').trim()).filter(Boolean))];
  const subject = String(exam?.subject || '').trim();
  const has = value => keys.includes(value) || subject.includes(value) ||
    keys.some(key => key.includes(value));
  const automatic = getExamReleaseEntitlements(exam);
  const result = new Map(automatic.map(item => [item.groupId, { ...item, defaultEligible: true }]));
  const add = (groupId, groupLabel, matchSubjects) => {
    if (!result.has(groupId)) result.set(groupId, {
      groupId, groupLabel, matchSubjects, defaultEligible: false
    });
  };

  // Keep subjects that are deliberately not auto-entitled visible to the
  // administrator. They remain "no release" unless the administrator opts in.
  if (['الفيزياء','الكيمياء','الأحياء','العلوم البيئية','العلوم']
      .some(token => has(token))) {
    add('science', 'معلمو العلوم',
      ['العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)']);
  }
  if (['الدراسات الاجتماعية','هذا وطني','التاريخ','الحضارة الإسلامية','الجغرافيا الاقتصادية']
      .some(token => has(token))) {
    add('social', 'معلمو الدراسات الاجتماعية',
      ['الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)', 'الدراسات الاجتماعية']);
  }

  // A configured, real subject that has no department rule can still be
  // managed explicitly using the same exact-subject compatibility fallback.
  if (!result.size) {
    const excludedOnly = new Set([
      'الأحياء','العلوم','التاريخ','الحضارة الإسلامية','الجغرافيا الاقتصادية',
      'الدراسات الاجتماعية','هذا وطني'
    ]);
    const fallback = keys.find(key => !excludedOnly.has(key) &&
      !['غير محدد','اختبار عجز تجريبي'].includes(key));
    if (fallback) {
      result.set('subject:' + fallback, {
        groupId: 'subject:' + fallback,
        groupLabel: 'معلمو ' + fallback,
        matchSubjects: [fallback],
        defaultEligible: false
      });
    }
  }
  return [...result.values()];
}

function addDaysToExamDate(dateKey, days) {
  const parts = String(dateKey || '').replace(/-/g, '/').split('/');
  if (parts.length !== 3) return '';
  const date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) + days, 12));
  return date.getUTCFullYear() + '/' +
    String(date.getUTCMonth() + 1).padStart(2, '0') + '/' +
    String(date.getUTCDate()).padStart(2, '0');
}

function gradingReleaseDateLabel(dateKey) {
  return ExamConfig.EXAM_DATES_LABELS?.[dateKey] ||
    (typeof commandTimelineDateLabel === 'function' ? commandTimelineDateLabel(dateKey) : dateKey);
}

function buildReleaseMapForEvents(events, assignments) {
  const releaseMap = {};
  events.forEach((event, index) => {
    const date = assignments[index];
    if (!date) return;
    if (!releaseMap[date]) releaseMap[date] = new Set();
    // Every current release entitlement is scoped to its exam stage. Without
    // this suffix, the compatibility fallback below would block all teachers
    // in the department, including teachers who do not serve this stage.
    const stageId = String(event.stageId || '').trim();
    releaseMap[date].add(stageId
      ? '__release_group__:' + event.groupId + '|' + stageId
      : '__release_group__:' + event.groupId);
    (event.matchSubjects || []).forEach(key => releaseMap[date].add(key));
  });
  return releaseMap;
}

function getTeacherStageIds(teacherObj) {
  // stageIds is the dedicated Exam Control scope property introduced for this
  // module. Do not reinterpret older "stages", "grades" or school-class fields.
  if (teacherObj && Object.prototype.hasOwnProperty.call(teacherObj, 'stageIds')) {
    const raw = teacherObj.stageIds;
    if (Array.isArray(raw)) return raw.map(item => {
      const value = item && typeof item === 'object'
        ? (item.id ?? item.stageId ?? item.gradeId ?? item.label ?? item.grade ?? item.name)
        : item;
      return String(value ?? '').trim();
    }).filter(Boolean);
    if (typeof raw === 'string') return raw.split(/[،,|]/).map(value => value.trim()).filter(Boolean);
    if (raw && typeof raw === 'object') return Object.keys(raw).filter(key => raw[key] === true);
    return [];
  }
  // Existing school teacher records have no Exam Control stage scope. Keep
  // them eligible for grades 9–11 only; grade 12 requires explicit opt-in.
  return ['grade9','grade10','grade11'];
}

function teacherServesReleaseStage(teacherObj, stageId) {
  const values = getTeacherStageIds(teacherObj).map(value =>
    String(value).trim().toLocaleLowerCase('ar'));
  const stage = (state.examStages || []).find(item =>
    String(item.id) === String(stageId) || String(item.label) === String(stageId));
  const id = String(stage?.id || stageId || '');
  const label = String(stage?.label || '');
  const digits = id.match(/\d+/)?.[0] || '';
  const aliases = new Set([id,label,digits].filter(Boolean)
    .map(value => value.trim().toLocaleLowerCase('ar')));
  if (label === 'تاسع') { aliases.add('9'); aliases.add('grade9'); }
  if (label === 'عاشر') { aliases.add('10'); aliases.add('grade10'); }
  if (label === 'حادي عشر') { aliases.add('11'); aliases.add('grade11'); }
  if (label === 'ثاني عشر') { aliases.add('12'); aliases.add('grade12'); }
  return values.some(value => {
    if (aliases.has(value)) return true;
    const match = value.match(/^(?:grade|stage|الصف)?\s*(9|10|11|12)$/i);
    return !!match && aliases.has(match[1]);
  });
}

function isCommitteeInStandbyStage(committee, stageLabel) {
  const stage = (state.examStages || []).find(item =>
    String(item.id) === String(committee.stageId) || String(item.label) === String(committee.grade));
  const canonicalLabel = String(stage?.label || committee.grade || committee.stageId || 'unknown');
  return canonicalLabel === String(stageLabel);
}

function measureGradingReleaseDay(date, committees, teachers, releaseMap) {
  const dayCommittees = committees.filter(item => item.date === date);
  if (!dayCommittees.length) return { required: 0, matched: 0, shortage: 0, surplus: 999, eligible: 0 };

  const tasks = [];
  const uniqueTeachers = [...new Map(teachers.filter(t => t && t.id).map(t => [String(t.id), t])).values()];
  const periods = getStandbyPeriodGroups(dayCommittees);
  const pinnedStandbyIds = new Set(periods.flatMap(group =>
    (state.standbyManualByPeriod?.[group.key] || []).map(String)
  ));
  const eligibleForCommittee = (teacher, committee) =>
    !pinnedStandbyIds.has(String(teacher.id)) &&
    teacherServesReleaseStage(teacher, committee.stageId || committee.grade) &&
    !ConstraintValidator.isExcused(teacher, date) &&
    !ConstraintValidator.isGradingReleaseDay(teacher, date, releaseMap) &&
    !ConstraintValidator.isSubjectConflict(teacher, committee);

  dayCommittees.forEach(committee => {
    [1, 2].forEach(role => {
      const lock = state.lockedCommittees?.[committee.uid];
      const lockedId = lock?.['inv' + role + 'Id'];
      const candidates = uniqueTeachers.filter(teacher =>
        (!lockedId || String(teacher.id) === String(lockedId)) &&
        eligibleForCommittee(teacher, committee)
      ).map(teacher => String(teacher.id));
      tasks.push({ kind: 'monitor', candidates });
    });
  });

  periods.forEach(group => {
    const pinnedIds = [...new Set((state.standbyManualByPeriod?.[group.key] || []).map(String))];
    if (pinnedIds.length > group.stageIds.length) {
      tasks.push({ kind: 'standby-pinned-overflow', candidates: [] });
      return;
    }
    const assignedStageIds = new Set();
    pinnedIds.forEach(id => {
      const teacher = uniqueTeachers.find(item => String(item.id) === id);
      const stageId = teacher && group.stageIds.find(candidateStageId => {
        const stageCommittees = dayCommittees.filter(item =>
          isCommitteeInStandbyStage(item, candidateStageId));
        return !assignedStageIds.has(candidateStageId) &&
          teacherServesReleaseStage(teacher, candidateStageId) &&
          !ConstraintValidator.isExcused(teacher, date) &&
          !ConstraintValidator.isGradingReleaseDay(teacher, date, releaseMap) &&
          stageCommittees.every(committee => !ConstraintValidator.isSubjectConflict(teacher, committee));
      });
      if (!stageId) {
        tasks.push({ kind: 'standby-pinned', candidates: [] });
        return;
      }
      assignedStageIds.add(stageId);
      tasks.push({ kind: 'standby-pinned', candidates: [id] });
    });
    group.stageIds.filter(stageId => !assignedStageIds.has(stageId)).forEach(stageId => {
      const stageCommittees = dayCommittees.filter(item =>
        isCommitteeInStandbyStage(item, stageId));
      const candidates = uniqueTeachers.filter(teacher =>
        !pinnedIds.includes(String(teacher.id)) &&
        teacherServesReleaseStage(teacher, stageId) &&
        !ConstraintValidator.isExcused(teacher, date) &&
        !ConstraintValidator.isGradingReleaseDay(teacher, date, releaseMap) &&
        stageCommittees.every(committee => !ConstraintValidator.isSubjectConflict(teacher, committee))
      ).map(teacher => String(teacher.id));
      tasks.push({ kind: 'standby', candidates });
    });
  });

  // Maximum bipartite matching gives each teacher at most one assignment per day.
  // Scarce tasks are visited first; this is a feasibility measurement, not the
  // final allocator, so the existing fairness optimizer remains authoritative.
  const candidateUnion = new Set(tasks.flatMap(task => task.candidates));
  tasks.sort((a, b) => a.candidates.length - b.candidates.length);
  const teacherToTask = new Map();
  function augment(taskIndex, visited) {
    for (const teacherId of tasks[taskIndex].candidates) {
      if (visited.has(teacherId)) continue;
      visited.add(teacherId);
      const previous = teacherToTask.get(teacherId);
      if (previous === undefined || augment(previous, visited)) {
        teacherToTask.set(teacherId, taskIndex);
        return true;
      }
    }
    return false;
  }
  let matched = 0;
  tasks.forEach((_, index) => {
    if (augment(index, new Set())) matched++;
  });

  return {
    required: tasks.length,
    matched,
    shortage: Math.max(0, tasks.length - matched),
    surplus: Math.max(0, candidateUnion.size - matched),
    eligible: candidateUnion.size
  };
}

function buildGeneralGradingReleasePlan(committees, teachers) {
  const source = Array.isArray(committees) ? committees : [];
  const roster = Array.isArray(teachers) ? teachers : [];
  const examDates = [...new Set(source.map(item => String(item.date || '')).filter(Boolean))].sort();
  if (!source.length || !examDates.length) return { ok: true, releaseMap: {}, scheduleRows: [], diagnostics: { events: 0, moved: 0, shortages: [], dayMetrics: [] } };

  const postScheduleDate = addDaysToExamDate(examDates[examDates.length - 1], 1);
  const candidateDates = [...examDates, postScheduleDate].filter(Boolean);
  const groupLabels = {
    science: 'معلمو العلوم',
    social: 'معلمو الدراسات الاجتماعية',
    math: 'معلمو الرياضيات',
    english: 'معلمو اللغة الإنجليزية',
    arabic: 'معلمو اللغة العربية',
    islamic: 'معلمو التربية الإسلامية',
    'activities-life-skills': 'معلمو المهارات الحياتية',
    'activities-it': 'معلمو تقنية المعلومات',
    'activities-sports': 'معلمو الرياضة المدرسية',
    'activities-arts': 'معلمو الفنون التشكيلية',
    'activities-music': 'معلمو المهارات الموسيقية'
  };

  const uniqueExams = [];
  const seenExams = new Set();
  source.forEach(exam => {
    const key = [
      exam.date, exam.stageId || exam.grade || 'stage',
      exam.examId || exam.id || '',
      exam.subject || '',
      (exam.subjKeys || []).join('|')
    ].join('|');
    if (!seenExams.has(key)) {
      seenExams.add(key);
      uniqueExams.push(exam);
    }
  });


  const controlGroupByStage = new Map();
  uniqueExams.forEach(exam => {
    const stageId = String(exam.stageId || exam.grade || 'unknown');
    const stageLabel = String(exam.grade ||
      (state.examStages || []).find(stage => stage.id === stageId)?.label || stageId);
    getExamReleaseControlEntitlements(exam).forEach(policy => {
      const key = policy.groupId + '|' + stageId;
      let group = controlGroupByStage.get(key);
      if (!group) {
        group = {
          key, groupId: policy.groupId, groupLabel: policy.groupLabel,
          stageId, stageLabel, subjects: [], exams: [], matchSubjects: new Set(),
          latestExamDate: ''
        };
        controlGroupByStage.set(key, group);
      }
      const examSubject = String(exam.subject || policy.groupLabel || '').trim();
      if (examSubject && !group.subjects.includes(examSubject)) group.subjects.push(examSubject);
      group.exams.push({
        subject: examSubject,
        date: String(exam.date || ''),
        day: String(exam.day || ''),
        startMin: Number(exam.startMin) || 0
      });
      (policy.matchSubjects || []).forEach(value => group.matchSubjects.add(String(value)));
      if (String(exam.date || '') > group.latestExamDate) group.latestExamDate = String(exam.date || '');
    });
  });
  const savedSelections = state.gradingReleaseSelections &&
    typeof state.gradingReleaseSelections === 'object' && !Array.isArray(state.gradingReleaseSelections)
    ? state.gradingReleaseSelections : {};

  // One entitlement per subject department and stage, based on its latest
  // qualifying examination in that stage. This avoids multiple releases for
  // earlier papers in the same subject family.
  const eventByGroupStage = new Map();
  uniqueExams.forEach(exam => {
    getExamReleaseEntitlements(exam).forEach(policy => {
      const stageId = String(exam.stageId || exam.grade || 'unknown');
      const key = policy.groupId + '|' + stageId;
      const existing = eventByGroupStage.get(key);
      const examDate = String(exam.date || '');
      const examOrder = Number(exam.startMin) || 0;
      if (!existing || examDate > existing.examDate ||
        (examDate === existing.examDate && examOrder > existing.examStartMin)) {
        eventByGroupStage.set(key, {
          groupId: policy.groupId,
          groupLabel: groupLabels[policy.groupId] || policy.groupLabel,
          stageId,
          stageLabel: String(exam.grade || (state.examStages || []).find(stage => stage.id === stageId)?.label || stageId),
          examDate,
          examStartMin: examOrder,
          examLabel: (exam.subject || policy.groupLabel) + ' — الصف ' + (exam.grade || stageId),
          examDateLabel: (exam.day ? exam.day + ' ' : '') + examDate,
          matchSubjects: [...new Set(policy.matchSubjects || [])]
        });
      } else if (existing && examDate === existing.examDate) {
        existing.matchSubjects = [...new Set([
          ...(existing.matchSubjects || []),
          ...(policy.matchSubjects || [])
        ])];
        const label = (exam.subject || policy.groupLabel) + ' — الصف ' + (exam.grade || stageId);
        if (!existing.examLabel.includes(label)) existing.examLabel += ' / ' + label;
      }
    });
  });


  // Explicit manual releases may opt in even when the standard subject policy
  // does not grant an automatic entitlement (for example, a paper the manager
  // decides needs correction time). A "none" selection removes the entitlement.
  controlGroupByStage.forEach((group, key) => {
    const selection = savedSelections[key];
    if (selection?.mode !== 'date' || eventByGroupStage.has(key)) return;
    const orderedGroupExams = [...group.exams].sort((a,b) =>
      a.date.localeCompare(b.date) || a.startMin - b.startMin);
    const latestExam = orderedGroupExams[orderedGroupExams.length - 1];
    eventByGroupStage.set(key, {
      groupId: group.groupId,
      groupLabel: group.groupLabel,
      stageId: group.stageId,
      stageLabel: group.stageLabel,
      examDate: group.latestExamDate,
      examStartMin: latestExam?.startMin || 0,
      examLabel: group.subjects.join(' / ') + ' — الصف ' + group.stageLabel,
      examDateLabel: group.latestExamDate,
      matchSubjects: [...group.matchSubjects],
      manualOnly: true
    });
  });
  const events = [...eventByGroupStage.entries()]
    .filter(([key]) => savedSelections[key]?.mode !== 'none')
    .map(([key, event]) => ({ ...event, eventKey: key }))
    .sort((a, b) => a.examDate.localeCompare(b.examDate) ||
      a.groupId.localeCompare(b.groupId) || a.stageId.localeCompare(b.stageId));

  const dateRank = new Map(candidateDates.map((date, index) => [date, index]));
  const manualIssues = [];
  events.forEach(event => {
    event.candidateDates = candidateDates.filter(date => date > event.examDate);
    if (!event.candidateDates.length) event.candidateDates = [postScheduleDate];
    event.firstCandidateDate = event.candidateDates[0];
    event.firstCandidateRank = dateRank.get(event.firstCandidateDate) ?? candidateDates.length;
    const selection = savedSelections[event.eventKey];
    if (selection?.mode === 'date') {
      const selectedDate = String(selection.releaseDate || '');
      if (!event.candidateDates.includes(selectedDate)) {
        manualIssues.push({
          key: event.eventKey,
          groupLabel: event.groupLabel,
          stageLabel: event.stageLabel,
          reason: 'تاريخ التفريغ المحدد يجب أن يكون بعد آخر اختبار مستحق لهذه المجموعة وضمن أيام الجدول.'
        });
      } else {
        event.manualReleaseDate = selectedDate;
      }
    }
  });

  if (!events.length) return { ok: true, releaseMap: {}, scheduleRows: [], diagnostics: { events: 0, moved: 0, shortages: [], dayMetrics: [] } };

  const assignments = events.map(event => event.manualReleaseDate || event.firstCandidateDate);
  const reserveTarget = 2;
  const minimumGap = Math.max(2, Math.min(4, Number(state.gradingReleasePolicy?.minimumGapScheduledDays) || 2));

  function respectsDepartmentSpacing(nextAssignments) {
    const byGroup = new Map();
    events.forEach((event, index) => {
      if (!byGroup.has(event.groupId)) byGroup.set(event.groupId, []);
      byGroup.get(event.groupId).push(dateRank.get(nextAssignments[index]) ?? candidateDates.length);
    });
    for (const ranks of byGroup.values()) {
      if (state.gradingReleasePolicy?.allowCombineStageEntitlements === false &&
          new Set(ranks).size !== ranks.length) return false;
      const sorted = [...new Set(ranks)].sort((a, b) => a - b);
      for (let index = 1; index < sorted.length; index++) {
        if (sorted[index] - sorted[index - 1] < minimumGap) return false;
      }
    }
    return true;
  }

  // A release-plan score repeatedly evaluates the same exam day while nearby
  // entitlements move between candidate dates. Day feasibility depends only on
  // that day's entitlement tokens and the immutable schedule/roster constraints,
  // so memoize it without changing matching or scoring decisions.
  const dayMetricCache = new Map();
  function getCachedDayMetric(date, releaseMap) {
    const tokens = [...(releaseMap?.[date] || [])].map(String).sort();
    const key = JSON.stringify([date, tokens]);
    if (dayMetricCache.has(key)) return dayMetricCache.get(key);
    const metric = measureGradingReleaseDay(date, source, roster, releaseMap);
    dayMetricCache.set(key, metric);
    return metric;
  }

  function scorePlan(nextAssignments) {
    const releaseMap = {};
    events.forEach((event, index) => {
      const date = nextAssignments[index];
      if (!date) return;
      if (!releaseMap[date]) releaseMap[date] = new Set();
      releaseMap[date].add('__release_group__:' + event.groupId + '|' + event.stageId);
      (event.matchSubjects || []).forEach(subject => releaseMap[date].add(subject));
    });

    let shortageTotal = 0;
    let reserveDebt = 0;
    const dayMetrics = [];
    for (const date of examDates) {
      const metric = getCachedDayMetric(date, releaseMap);
      shortageTotal += metric.shortage;
      reserveDebt += Math.max(0, reserveTarget - metric.surplus);
      dayMetrics.push({ date, ...metric });
    }
    let delay = 0;
    events.forEach((event, index) => {
      delay += Math.max(0, (dateRank.get(nextAssignments[index]) ?? candidateDates.length) - event.firstCandidateRank);
    });
    let spacingPenalty = 0;
    const grouped = new Map();
    events.forEach((event, index) => {
      if (!grouped.has(event.groupId)) grouped.set(event.groupId, []);
      grouped.get(event.groupId).push(dateRank.get(nextAssignments[index]) ?? candidateDates.length);
    });
    grouped.forEach(ranks => {
      const sorted = [...new Set(ranks)].sort((a, b) => a - b);
      for (let index = 1; index < sorted.length; index++) {
        if (sorted[index] - sorted[index - 1] < minimumGap) {
          spacingPenalty += minimumGap - (sorted[index] - sorted[index - 1]);
        }
      }
      if (state.gradingReleasePolicy?.allowCombineStageEntitlements === false) {
        spacingPenalty += ranks.length - new Set(ranks).size;
      }
    });

    const score = shortageTotal * 1000000 + spacingPenalty * 500000 +
      reserveDebt * 250 + delay * 2;
    return { score, releaseMap, dayMetrics, shortageTotal, reserveDebt, delay, spacingPenalty };
  }
  let current = scorePlan(assignments);
  const maxIterations = Math.max(20, events.length * candidateDates.length * 2);
  // A department's stage entitlements may be combined on one correction day.
  // When locked committees consume those same teachers, moving only one stage
  // entitlement can be forbidden by the minimum-gap rule and therefore cannot
  // improve the score. Evaluate a coordinated whole-department move as well as
  // single-stage moves so the planner can escape that local-search dead end.
  const eventIndexesByGroup = new Map();
  events.forEach((event, index) => {
    if (!eventIndexesByGroup.has(event.groupId)) eventIndexesByGroup.set(event.groupId, []);
    eventIndexesByGroup.get(event.groupId).push(index);
  });

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    let bestMove = null;
    let bestScore = current.score;
    for (let eventIndex = 0; eventIndex < events.length; eventIndex++) {
      const event = events[eventIndex];
      if (event.manualReleaseDate) continue;
      for (const date of event.candidateDates) {
        if (date === assignments[eventIndex]) continue;
        const trial = assignments.slice();
        trial[eventIndex] = date;
        if (!respectsDepartmentSpacing(trial)) continue;
        const trialScore = scorePlan(trial);
        if (trialScore.score + 0.0001 < bestScore) {
          bestScore = trialScore.score;
          bestMove = { eventIndex, date, score: trialScore };
        }
      }
    }

    // Move every stage entitlement for one department to a shared eligible day.
    // Common candidate dates preserve each entitlement's "after its own exam"
    // condition, while the spacing validator protects non-combinable policies.
    for (const eventIndexes of eventIndexesByGroup.values()) {
      if (!eventIndexes.length || eventIndexes.some(index => events[index].manualReleaseDate)) continue;
      const commonDates = events[eventIndexes[0]].candidateDates.filter(date =>
        eventIndexes.every(index => events[index].candidateDates.includes(date))
      );
      for (const date of commonDates) {
        if (eventIndexes.every(index => assignments[index] === date)) continue;
        const trial = assignments.slice();
        eventIndexes.forEach(index => { trial[index] = date; });
        if (!respectsDepartmentSpacing(trial)) continue;
        const trialScore = scorePlan(trial);
        if (trialScore.score + 0.0001 < bestScore) {
          bestScore = trialScore.score;
          bestMove = { eventIndexes: eventIndexes.slice(), date, score: trialScore };
        }
      }
    }

    if (!bestMove) break;
    if (Array.isArray(bestMove.eventIndexes)) {
      bestMove.eventIndexes.forEach(index => { assignments[index] = bestMove.date; });
    } else {
      assignments[bestMove.eventIndex] = bestMove.date;
    }
    current = bestMove.score;
  }

  const releaseMap = current.releaseMap;
  const scheduleRows = events.map((event, index) => {
    const releaseDate = assignments[index];
    const releaseRank = dateRank.get(releaseDate) ?? candidateDates.length;
    return {
      releaseIdx: releaseRank,
      releaseDate,
      releaseDateLabel: releaseDate === postScheduleDate
        ? 'بعد آخر يوم في جدول الاختبارات (' + releaseDate + ')'
        : gradingReleaseDateLabel(releaseDate),
      groupLabel: event.groupLabel || groupLabels[event.groupId] || event.groupId,
      groupId: event.groupId,
      stageId: event.stageId,
      stageLabel: event.stageLabel,
      matchSubjects: event.matchSubjects,
      examLabel: event.examLabel,
      examDate: event.examDate,
      examDateLabel: event.examDateLabel,
      eventKey: event.eventKey,
      manual: !!event.manualReleaseDate,
      delayDays: Math.max(0, releaseRank - event.firstCandidateRank)
    };
  }).sort((a, b) => a.releaseIdx - b.releaseIdx ||
    a.groupLabel.localeCompare(b.groupLabel) || a.stageLabel.localeCompare(b.stageLabel));

  const scheduledByKey = new Map(scheduleRows.map(row => [row.eventKey, row]));
  const controlRows = [...controlGroupByStage.values()].map(group => {
    const selection = savedSelections[group.key];
    const scheduled = scheduledByKey.get(group.key) || null;
    const mode = selection?.mode === 'none' ? 'none'
      : selection?.mode === 'date' ? 'date'
      : scheduled ? 'auto' : 'none';
    const examRows = [...group.exams].sort((a,b) =>
      a.date.localeCompare(b.date) || a.startMin - b.startMin);
    return {
      key: group.key,
      groupId: group.groupId,
      groupLabel: group.groupLabel,
      stageId: group.stageId,
      stageLabel: group.stageLabel,
      subjectLabel: group.subjects.join('، '),
      examDate: scheduled?.examDate || group.latestExamDate,
      examDetails: examRows.map(item => ({
        subject: item.subject, date: item.date, day: item.day
      })),
      defaultEligible: eventByGroupStage.has(group.key) &&
        !events.find(event => event.eventKey === group.key)?.manualOnly,
      mode,
      releaseDate: mode === 'none' ? '' :
        mode === 'date' ? String(selection?.releaseDate || '') : String(scheduled?.releaseDate || ''),
      suggestedDate: scheduled?.manual ? '' : String(scheduled?.releaseDate || ''),
      allowedDates: candidateDates.filter(date => date > group.latestExamDate),
      invalid: manualIssues.some(issue => issue.key === group.key)
    };
  }).sort((a,b) =>
    (state.examStages || []).findIndex(stage => stage.id === a.stageId) -
      (state.examStages || []).findIndex(stage => stage.id === b.stageId) ||
    a.subjectLabel.localeCompare(b.subjectLabel, 'ar'));

  return {
    releaseMap,
    scheduleRows,
    controlRows,
    ok: current.shortageTotal === 0 && current.spacingPenalty === 0 && manualIssues.length === 0,
    diagnostics: {
      events: events.length,
      moved: scheduleRows.filter(row => row.delayDays > 0).length,
      shortages: current.dayMetrics.filter(day => day.shortage > 0),
      dayMetrics: current.dayMetrics,
      manualIssues,
      reserveTarget,
      totalDelay: current.delay,
      spacingPenalty: current.spacingPenalty
    }
  };
}

const ConstraintValidator = {
  getBlockedKeys(subject, directoryGroup) {
    const customRules = state.distributionPolicy?.subjectCompatibility || {};
    if (Object.prototype.hasOwnProperty.call(customRules, directoryGroup) &&
        Array.isArray(customRules[directoryGroup])) return customRules[directoryGroup].map(String);
    if (['specialists','career','school-systems','school-activities-specialist','learning-resources','psychological','technical','science-lab-tech'].includes(directoryGroup)) return [];
    const normalizedSubject = normalizeTeacherExamSubject(subject);
    if (directoryGroup === 'science' || normalizedSubject === 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)') return ['العلوم','الفيزياء','الكيمياء','الأحياء','العلوم البيئية'];
    if (directoryGroup === 'social' || normalizedSubject === 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)' || normalizedSubject === 'الدراسات الاجتماعية') return ['الدراسات الاجتماعية','هذا وطني','التاريخ','الحضارة الإسلامية','الجغرافيا الاقتصادية'];
    if (directoryGroup === 'math' || normalizedSubject === 'الرياضيات') return ['الرياضيات','الرياضيات الأساسية','الرياضيات المتقدمة'];
    if (directoryGroup === 'activities-life-skills' || normalizedSubject === 'المهارات الحياتية') return ['المهارات الحياتية'].concat(
      directoryGroup === 'activities-life-skills'
        ? ['تقنية المعلومات','الرياضة المدرسية','الفنون التشكيلية','المهارات الموسيقية']
        : []
    );
    if (directoryGroup === 'activities-it' || normalizedSubject === 'تقنية المعلومات') return ['تقنية المعلومات'];
    if (directoryGroup === 'activities-sports' || normalizedSubject === 'الرياضة المدرسية') return ['الرياضة المدرسية'];
    if (directoryGroup === 'activities-arts' || normalizedSubject === 'الفنون التشكيلية') return ['الفنون التشكيلية'];
    if (directoryGroup === 'activities-music' || normalizedSubject === 'المهارات الموسيقية') return ['المهارات الموسيقية'];
    if (directoryGroup === 'activities') return ['تقنية المعلومات','الرياضة المدرسية','الفنون التشكيلية','المهارات الموسيقية'];
    if (directoryGroup === 'unclassified' || normalizedSubject === 'غير محدد (يلزم تحديد التخصص)') return ['__NEEDS_CLASSIFICATION__'];
    if (!normalizedSubject || normalizedSubject === 'غير محدد (يراقب الكل)' || normalizedSubject === 'أخصائي' || normalizedSubject === 'فني' || normalizedSubject === 'إداري / أخرى') return [];
    return [normalizedSubject];
  },
  isSubjectConflict(teacherObj, committee) {
    const keys = this.getBlockedKeys(teacherObj.subject, teacherObj.directoryGroup);
    return keys.length > 0 && committee.subjKeys && committee.subjKeys.some(k => keys.includes(k));
  },
  isExcused(teacherObj, date) {
    return Array.isArray(teacherObj.excludedDates) && teacherObj.excludedDates.includes(date);
  },
  isGradingReleaseDay(teacherObj, date, releaseMap) {
    const blockedToday = releaseMap?.[date];
    if (!blockedToday) return false;
    const teacherGroupId = getTeacherReleaseGroupId(teacherObj);
    if (teacherGroupId) {
      const prefix = '__release_group__:' + teacherGroupId + '|';
      let hasStageAwareEntitlement = false;
      for (const token of blockedToday) {
        if (String(token).startsWith(prefix)) {
          hasStageAwareEntitlement = true;
          const stageId = String(token).slice(prefix.length);
          if (teacherServesReleaseStage(teacherObj, stageId)) return true;
        }
        // Compatibility with old maps is allowed only when no stage-aware
        // entitlement for this department exists on the requested date.
        if (String(token) === '__release_group__:' + teacherGroupId) return true;
      }
      if (hasStageAwareEntitlement) return false;
    }
    const keys = this.getBlockedKeys(teacherObj.subject, teacherObj.directoryGroup);
    return keys.some(key => blockedToday.has(key));
  },
  getGradingGroupForExam(exam) {
    const k = exam.subjKeys || [];
    if (k.some(x => ['الفيزياء', 'الكيمياء', 'الأحياء', 'العلوم البيئية'].includes(x))) {
      return { groupId: 'science', groupLabel: 'معلمو العلوم (شامل)', matchSubjects: ['العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)', ...k] };
    }
    if (k.some(x => ['الدراسات الاجتماعية','هذا وطني','الجغرافيا الاقتصادية','التاريخ','الحضارة الإسلامية'].includes(x))) {
      return { groupId: 'social', groupLabel: 'معلمو الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)', matchSubjects: ['الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)', 'الدراسات الاجتماعية', ...k] };
    }
    if (k.includes('المهارات الحياتية')) {
      return { groupId: 'activities-life-skills', groupLabel: 'معلمو المهارات الحياتية', matchSubjects: ['المهارات الحياتية'] };
    }
    if (k.some(x => ['تقنية المعلومات','الرياضة المدرسية','الفنون التشكيلية','المهارات الموسيقية'].includes(x))) {
      return { groupId: 'activities', groupLabel: 'معلمو تقنية المعلومات / الرياضة / الفنون / الموسيقى', matchSubjects: k };
    }
    return { groupId: k[0] || exam.subject, groupLabel: `معلمو ${k[0] || exam.subject}`, matchSubjects: k };
  },
  buildReleaseMap(committees, teacherRoster) {
    const teachers = Array.isArray(teacherRoster) ? teacherRoster :
      [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
    return buildGeneralGradingReleasePlan(committees || [], teachers);
  },
  validateSchedule(committees, releaseMap) {
    const violations = [];
    const warnings = [];
    const requiresReview = [];
    const byTeacherDate = {};

    committees.forEach(c => {
      if (!c.inv1 || !c.inv2) {
        violations.push(`نقص مراقبين في ${c.committeeLabel} (${c.subject})`);
        return;
      }
      if (c.inv1.id === c.inv2.id) {
        violations.push(`تكرار نفس المعلم في ${c.committeeLabel}`);
      }
      const inv1HasKnownNationality = ['عماني', 'وافد'].includes(c.inv1.nat) && c.inv1.nationalityNeedsReview !== true;
      const inv2HasKnownNationality = ['عماني', 'وافد'].includes(c.inv2.nat) && c.inv2.nationalityNeedsReview !== true;
      const isMixedNationality = inv1HasKnownNationality && inv2HasKnownNationality && c.inv1.nat !== c.inv2.nat;
      if (inv1HasKnownNationality && inv2HasKnownNationality && c.inv1.nat === c.inv2.nat) {
        const roster = [...state.teachers.omani, ...state.teachers.expat];
        const hasEligibleOpposite = roster.some(t =>
          t.id !== c.inv1.id && t.id !== c.inv2.id &&
          t.nat !== c.inv1.nat && ['عماني', 'وافد'].includes(t.nat) &&
          t.nationalityNeedsReview !== true && t.classificationNeedsReview !== true &&
          t.subject && !String(t.subject).includes('يلزم تحديد التخصص') &&
          !this.isExcused(t, c.date) && !this.isSubjectConflict(t, c) &&
          !this.isGradingReleaseDay(t, c.date, releaseMap) &&
          !committees.some(other => other.uid !== c.uid && other.date === c.date &&
            (other.inv1?.id === t.id || other.inv2?.id === t.id))
        );
        if (hasEligibleOpposite && !state.lockedCommittees[c.uid]) {
          // Nationality mixing is a preference only; it must never override workload fairness.
          warnings.push(`تفضيل تكوين لجنة مختلطة متاح، لكن لا يُقدَّم على عدالة نصاب المراقبة: ${c.committeeLabel}`);
        } else {
          warnings.push(`اللجنة غير مختلطة لعدم توفر مراقب مؤهل من الفئة المقابلة أو لكونها مقفلة: ${c.committeeLabel}`);
        }
      } else if (!isMixedNationality) {
        // Unconfirmed nationality is not treated as a different category and
        // must not block a teacher from receiving a fair monitoring assignment.
        warnings.push(`تحتاج جنسية أحد مراقبي اللجنة إلى تأكيد قبل اعتماد اختلاطها: ${c.committeeLabel}`);
      }
      [c.inv1, c.inv2].forEach(inv => {
        if (!['عماني', 'وافد'].includes(inv.nat) || inv.nationalityNeedsReview === true) {
          requiresReview.push(`تأكيد جنسية ${inv.name} في ${c.committeeLabel}`);
        }
        if (inv.classificationNeedsReview === true || !inv.subject || String(inv.subject).includes('غير محدد')) {
          requiresReview.push(`تأكيد تخصص ${inv.name} في ${c.committeeLabel}`);
        }
        if (this.isSubjectConflict(inv, c)) violations.push(`تعارض تخصص (${inv.name}) في ${c.committeeLabel}`);
        if (!teacherServesReleaseStage(inv, c.stageId || c.grade)) violations.push(`المعلم (${inv.name}) لا يخدم المرحلة ${c.grade || c.stageId} في ${c.committeeLabel}`);
        if (this.isExcused(inv, c.date)) violations.push(`تعارض استثناء (${inv.name}) يوم ${c.date}`);
        if (this.isGradingReleaseDay(inv, c.date, releaseMap)) violations.push(`ممنوع تكليف ${inv.name} بالمراقبة في يوم تصحيح مادته: ${c.date}`);
        const key = `${inv.id}|${c.date}`;
        if (!byTeacherDate[key]) byTeacherDate[key] = [];
        byTeacherDate[key].push(c);
      });
    });

    Object.values(byTeacherDate).forEach(list => {
      if (list.length > 1) {
        violations.push(`ممنوع تكليف المعلم بأكثر من لجنة في اليوم نفسه: ${list[0].date}`);
      }
    });

    return { ok: violations.length === 0, violations, warnings, requiresReview: [...new Set(requiresReview)] };
  }
};

function getMonitorSelectionReason(teacher, committee, teacherStats, releaseMap) {
  if (!teacher || !committee) return 'لا يوجد تكليف معتمد لهذا المقعد.';
  const stats = (teacherStats || []).find(item => item.id === teacher.id);
  if (!stats) return 'بيانات النصاب غير متاحة لهذا المعلم حالياً.';
  const roster = teacherStats || [];
  const average = key => roster.reduce((sum, item) => sum + (Number(key(item)) || 0), 0) / Math.max(roster.length, 1);
  const avgHours = average(item => item.hours);
  const avgDays = average(item => item.daysSet?.size || 0);
  const avgAfternoon = average(item => item.afternoonCount);
  const facts = [];

  facts.push(ConstraintValidator.isSubjectConflict(stats, committee)
    ? 'تعارض تخصص يحتاج مراجعة'
    : 'التخصص متوافق مع اللجنة');
  facts.push(ConstraintValidator.isExcused(stats, committee.date)
    ? 'يوجد اعتذار في هذا اليوم'
    : 'لا يوجد اعتذار في هذا اليوم');
  facts.push(ConstraintValidator.isGradingReleaseDay(stats, committee.date, releaseMap)
    ? 'هذا يوم تصحيح للمعلم'
    : 'ليس يوم تصحيح للمعلم');

  const otherSameDay = (stats.slots || []).some(slot =>
    slot.uid !== committee.uid && slot.date === committee.date
  );
  facts.push(otherSameDay ? 'لديه تكليف آخر في اليوم نفسه' : 'لا يوجد تكليف مراقبة آخر في اليوم');

  facts.push(`الساعات: ${Number(stats.hours || 0).toFixed(1)} مقابل متوسط ${avgHours.toFixed(1)}`);
  facts.push(`أيام المراقبة: ${stats.daysSet?.size || 0} مقابل متوسط ${avgDays.toFixed(1)}`);
  facts.push(`الفترات المتأخرة: ${Number(stats.afternoonCount || 0)} مقابل متوسط ${avgAfternoon.toFixed(1)}`);
  return facts.join(' • ');
}

// Pure teacher-directory normalization, department classification and grouping helpers.
function normalizeTeacherDirectoryName(value){return String(value||'').normalize('NFKC').replace(/[\u064B-\u065F\u0670]/g,'').replace(/\s+/g,' ').trim().toLocaleLowerCase('ar');}
function classifySchoolDepartment(raw) {
  const v = String(raw || '').trim().toLocaleLowerCase('ar');
  if (/(^|\s)(test|تست)(\s|$)|اختبار تجريبي/.test(v) || /إدار|ادار|admin/.test(v)) return { excluded: true };
  // Specific non-teaching job titles must be checked before broad science/specialist keywords.
  if (/فني.*مختبر.*علوم|مختبر.*علوم.*فني/.test(v)) return { groupId: 'science-lab-tech', groupLabel: 'فنيو مختبر العلوم', subject: 'فني' };
  if (/توجيه مهني/.test(v)) return { groupId: 'career', groupLabel: 'أخصائيو التوجيه المهني', subject: 'أخصائي' };
  if (/أنظمة مدرسية|انظمة مدرسية/.test(v)) return { groupId: 'school-systems', groupLabel: 'أخصائيو الأنظمة المدرسية', subject: 'أخصائي' };
  if (/أنشطة مدرسية|انشطة مدرسية/.test(v)) return { groupId: 'school-activities-specialist', groupLabel: 'أخصائيو الأنشطة المدرسية', subject: 'أخصائي' };
  if (/مصادر التعلم/.test(v)) return { groupId: 'learning-resources', groupLabel: 'أخصائيو مصادر التعلم', subject: 'أخصائي' };
  if (/نفسي/.test(v)) return { groupId: 'psychological', groupLabel: 'الأخصائيون النفسيون', subject: 'أخصائي' };
  if (/فني/.test(v)) return { groupId: 'technical', groupLabel: 'الفنيون', subject: 'فني' };
  if (/أخصائي|اخصائي|اختصاصي/.test(v)) return { groupId: 'specialists', groupLabel: 'أخصائيون آخرون', subject: 'أخصائي' };
  if (/علوم|فيزيا|كيميا|أحياء|احياء|بيئ/.test(v)) return { groupId: 'science', groupLabel: 'معلمو قسم العلوم', subject: 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)' };
  if (/دراس|وطني|تاريخ|جغراف|حضار/.test(v)) return { groupId: 'social', groupLabel: 'معلمو الدراسات الاجتماعية', subject: 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)' };
  if (/رياضيات/.test(v)) return { groupId: 'math', groupLabel: 'معلمو الرياضيات', subject: 'الرياضيات' };
  if (/مهارات حياتي/.test(v)) return { groupId: 'activities-life-skills', groupLabel: 'معلمو المهارات الحياتية', subject: 'المهارات الحياتية' };
  if (/تقن|حاسوب/.test(v)) return { groupId: 'activities-it', groupLabel: 'معلمو تقنية المعلومات', subject: 'تقنية المعلومات' };
  if (/رياضة/.test(v)) return { groupId: 'activities-sports', groupLabel: 'معلمو الرياضة المدرسية', subject: 'الرياضة المدرسية' };
  if (/فنون/.test(v)) return { groupId: 'activities-arts', groupLabel: 'معلمو الفنون التشكيلية', subject: 'الفنون التشكيلية' };
  if (/موسيق/.test(v)) return { groupId: 'activities-music', groupLabel: 'معلمو المهارات الموسيقية', subject: 'المهارات الموسيقية' };
  if (/إنجليز|انجليز/.test(v)) return { groupId: 'english', groupLabel: 'معلمو اللغة الإنجليزية', subject: 'اللغة الإنجليزية' };
  if (/عربي/.test(v)) return { groupId: 'arabic', groupLabel: 'معلمو اللغة العربية', subject: 'اللغة العربية' };
  if (/إسلام|اسلام/.test(v)) return { groupId: 'islamic', groupLabel: 'معلمو التربية الإسلامية', subject: 'التربية الإسلامية' };
  return { groupId: 'unclassified', groupLabel: 'موظفون يحتاجون مراجعة التخصص', subject: 'غير محدد (يلزم تحديد التخصص)' };
}
function getTeacherDirectoryGroups(list){const groups=new Map();(list||[]).forEach(t=>{const isLifeSkills=normalizeTeacherExamSubject(t.subject)==='المهارات الحياتية',id=isLifeSkills?'activities-life-skills':(t.directoryGroup||'general'),label=isLifeSkills?'معلمو المهارات الحياتية':(t.directoryGroupLabel||'موظفون آخرون');if(!groups.has(id))groups.set(id,{id,label,teachers:[]});groups.get(id).teachers.push(t);});const order=['english','math','arabic','islamic','science','social','activities-life-skills','activities-it','activities-sports','activities-arts','activities-music','activities','career','school-systems','school-activities-specialist','learning-resources','psychological','specialists','science-lab-tech','technical','unclassified'];return[...groups.values()].sort((x,y)=>(order.indexOf(x.id)<0?99:order.indexOf(x.id))-(order.indexOf(y.id)<0?99:order.indexOf(y.id)));}
function stableSchoolTeacherId(name){let hash=2166136261;for(const char of normalizeTeacherDirectoryName(name)){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619);}return'school_'+(hash>>>0).toString(36);}
