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

function getScheduleConfigurationIssues(options = {}) {
  const issues = [];
  const includedStages = options.includeGrade12 === false ? ['grade11'] : ['grade11','grade12'];
  (state.examSchedule || []).filter(ex => includedStages.includes(ex.stageId)).forEach(exam => {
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

function isGrade12CommitteeRecord(committee) {
  const stageId = String(committee?.stageId || '').trim().toLowerCase();
  const grade = String(committee?.grade || '').trim().toLocaleLowerCase('ar');
  return stageId === 'grade12' || stageId === 'grade_12' ||
    ['12','ثاني عشر','الثاني عشر','الصف الثاني عشر'].includes(grade);
}

function getCoreDistributionCommittees(committees = getActiveCommittees()) {
  return (Array.isArray(committees) ? committees : []).filter(item => !isGrade12CommitteeRecord(item));
}

function isTeacherAssignedToAnyGrade12(teacherId) {
  const id = String(teacherId || '');
  if (!id) return false;
  return (Array.isArray(state.assignments) ? state.assignments : []).some(item =>
    isGrade12CommitteeRecord(item) &&
    (String(item.inv1?.id || '') === id || String(item.inv2?.id || '') === id)
  );
}

function isGrade12OnlyTeacher(teacher) {
  if (!teacher || typeof teacher !== 'object') return false;
  const id = String(teacher.id || '');
  if (id && (state.grade12DedicatedTeacherIds || []).map(String).includes(id)) return true;
  if (id && isTeacherAssignedToAnyGrade12(id)) return true;
  if (teacher.grade12Only === true || teacher.grade12Dedicated === true ||
      teacher.isGrade12Teacher === true || String(teacher.examStageId || '') === 'grade12') return true;
  const scope = getTeacherStageIds(teacher);
  const normalized = scope.map(value => String(value).trim().toLocaleLowerCase('ar'));
  return normalized.length > 0 && normalized.every(value =>
    ['grade12','grade_12','12','ثاني عشر','الثاني عشر','الصف الثاني عشر'].includes(value)
  );
}

function getGrade12DedicatedTeacherIds(assignments = state.assignments) {
  const activeGrade12Ids = new Set(getActiveCommittees()
    .filter(isGrade12CommitteeRecord)
    .map(item => String(item.uid)));
  return [...new Set((Array.isArray(assignments) ? assignments : [])
    .filter(item => isGrade12CommitteeRecord(item) && activeGrade12Ids.has(String(item.uid)))
    .flatMap(item => [item.inv1?.id, item.inv2?.id])
    .filter(Boolean)
    .map(String))];
}

function getCoreDistributionTeacherRoster(teachers) {
  const source = Array.isArray(teachers) ? teachers : [];
  if (state.gradingReleasePolicy?.allowGrade12TeachersInCore === true) return source.slice();
  const protectedIds = new Set([
    ...(state.grade12DedicatedTeacherIds || []).map(String),
    ...getGrade12DedicatedTeacherIds()
  ]);
  return source.filter(teacher =>
    !protectedIds.has(String(teacher.id)) && !isGrade12OnlyTeacher(teacher)
  );
}

function isTeacherAssignedToGrade12OnDate(teacherId, date) {
  if (state.gradingReleasePolicy?.allowGrade12TeachersInCore !== true) return false;
  return (Array.isArray(state.assignments) ? state.assignments : []).some(item =>
    isGrade12CommitteeRecord(item) && String(item.date || '') === String(date || '') &&
    (String(item.inv1?.id || '') === String(teacherId) || String(item.inv2?.id || '') === String(teacherId))
  );
}

function isCoreTeacherUnavailableOnDate(teacher, date) {
  if (!teacher) return true;
  if (state.gradingReleasePolicy?.allowGrade12TeachersInCore !== true && isGrade12OnlyTeacher(teacher)) return true;
  return isTeacherAssignedToGrade12OnDate(teacher.id, date);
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
        stageIds: new Set(),
        stageLabels: new Map()
      });
    }
    const group = groups.get(key);
    group.committees.push(c);
    const stage = (state.examStages || []).find(item => item.id === c.stageId || item.label === c.grade);
    const stageId = String(stage?.id || c.stageId || c.grade || 'unknown');
    const stageLabel = String(stage?.label || c.grade || stageId);
    group.stageIds.add(stageId);
    group.stageLabels.set(stageId, stageLabel);
  });
  return [...groups.values()].map(group => ({
    ...group,
    stageIds: [...group.stageIds].sort(),
    stageLabels: Object.fromEntries(group.stageLabels)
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
  const teacherById = new Map((teacherStats || []).filter(t => t && t.id).map(t => [t.id, t]));
  const assignedByDate = new Map();
  (committees || []).forEach(c => {
    if (!assignedByDate.has(c.date)) assignedByDate.set(c.date, new Set());
    [c.inv1?.id, c.inv2?.id].filter(Boolean).forEach(id => assignedByDate.get(c.date).add(id));
  });
  const byPeriod = {};
  const byDate = {};
  const requirementByDate = {};
  const shortages = [];
  const standbyRank = (a,b) =>
    (Number(b.hours) || 0) - (Number(a.hours) || 0) ||
    ((b.daysSet?.size || 0) - (a.daysSet?.size || 0)) ||
    ((a.standbyPeriods?.length || 0) - (b.standbyPeriods?.length || 0)) ||
    String(a.id).localeCompare(String(b.id));

  const periodStates = groups.map(group => {
    const assignedIds = assignedByDate.get(group.date) || new Set();
    const eligibleByStage = new Map(group.stageIds.map(stageId => [stageId,
      [...teacherById.values()].filter(t =>
        !assignedIds.has(t.id) &&
        teacherServesReleaseStage(t, stageId) &&
        !ConstraintValidator.isExcused(t, group.date) &&
        !isCoreTeacherUnavailableOnDate(t, group.date) &&
        !ConstraintValidator.isGradingReleaseDay(t, group.date, releaseMap) &&
        !group.committees.filter(c => String(c.stageId || c.grade) === String(stageId))
          .some(c => ConstraintValidator.isSubjectConflict(t, c))
      )
    ]));
    const eligible = [...new Map([...eligibleByStage.values()].flat().map(t => [String(t.id),t])).values()];
    return {
      group,
      eligible,
      eligibleById: new Map(eligible.map(t => [String(t.id), t])),
      eligibleByStage,
      pinnedIds: [...new Set((state.standbyManualByPeriod?.[group.key] || []).map(String))],
      chosen: [],
      issues: []
    };
  });

  // Allocate scarce and manually reserved periods first. This avoids consuming
  // a teacher who is the only eligible standby for a later period on the same day.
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
      const aSlots = Math.max(0, a.group.stageIds.length - aPinned);
      const bSlots = Math.max(0, b.group.stageIds.length - bPinned);
      const aSlack = a.eligible.filter(t => !a.pinnedIds.includes(String(t.id))).length - aSlots;
      const bSlack = b.eligible.filter(t => !b.pinnedIds.includes(String(t.id))).length - bSlots;
      return aSlack - bSlack ||
        a.group.startMin - b.group.startMin ||
        a.group.periodId.localeCompare(b.group.periodId);
    });

    dailyStates.forEach(periodState => {
      const { group, eligible, eligibleById, pinnedIds, chosen, issues } = periodState;
      if (pinnedIds.length > group.stageIds.length) {
        issues.push('عدد الاحتياط المثبت يدويًا يتجاوز المطلوب لهذه الفترة');
      }
      const stageAssignments = [];
      const assignedStageIds = new Set();
      pinnedIds.forEach(id => {
        const teacher = eligibleById.get(String(id));
        if (!teacher) {
          issues.push('معلم الاحتياط المثبت غير متاح أو لديه تعارض: ' + (teacherById.get(id)?.name || id));
          return;
        }
        if (usedStandby.has(String(id)) || chosen.some(item => String(item.id) === String(id))) {
          issues.push('المعلم مثبت احتياطًا في فترة أخرى من اليوم نفسه: ' + teacher.name);
          return;
        }
        const stageId = group.stageIds.find(candidate =>
          !assignedStageIds.has(candidate) &&
          (eligibleByStage.get(candidate) || []).some(item => String(item.id) === String(id))
        );
        if (!stageId) {
          issues.push('المعلم المثبت لا يخدم أي مرحلة مطلوبة في هذه الفترة: ' + teacher.name);
          return;
        }
        chosen.push(teacher);
        assignedStageIds.add(stageId);
        stageAssignments.push({ stageId, stageLabel: group.stageLabels[stageId] || stageId, teacher });
        usedStandby.add(String(id));
      });

      const pendingStages = group.stageIds.filter(stageId => !assignedStageIds.has(stageId))
        .sort((a,b) =>
          (eligibleByStage.get(a) || []).filter(t => !usedStandby.has(String(t.id))).length -
          (eligibleByStage.get(b) || []).filter(t => !usedStandby.has(String(t.id))).length
        );
      pendingStages.forEach(stageId => {
        const teacher = (eligibleByStage.get(stageId) || [])
          .filter(t => !usedStandby.has(String(t.id)) && !chosen.some(item => String(item.id) === String(t.id)))
          .sort(standbyRank)[0];
        if (!teacher) {
          issues.push('لا يوجد احتياط مؤهل للمرحلة ' + (group.stageLabels[stageId] || stageId));
          return;
        }
        chosen.push(teacher);
        assignedStageIds.add(stageId);
        stageAssignments.push({ stageId, stageLabel: group.stageLabels[stageId] || stageId, teacher });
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
        stageAssignments: stageAssignments.map(item => ({ stageId: item.stageId, stageLabel: item.stageLabel, teacher: { id: item.teacher.id, name: item.teacher.name, nat: item.teacher.nat, subject: item.teacher.subject } }))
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
  });

  // Additional mobile standby is a separate availability pool. It never
  // increases the mandatory standby requirement and excludes every teacher
  // already assigned to a committee or selected as basic standby that day.
  const additionalByPeriod = {};
  const additionalByDate = {};
  statesByDate.forEach((dailyStates, date) => {
    const basicIds = new Set(dailyStates.flatMap(periodState =>
      periodState.chosen.map(teacher => String(teacher.id))
    ));
    const availableById = new Map();
    dailyStates.forEach(periodState => {
      const group = periodState.group;
      const extras = periodState.eligible
        .filter(teacher => !basicIds.has(String(teacher.id)))
        .sort((a,b) =>
          (Number(a.hours) || 0) - (Number(b.hours) || 0) ||
          ((a.daysSet?.size || 0) - (b.daysSet?.size || 0)) ||
          String(a.id).localeCompare(String(b.id))
        )
        .map(teacher => ({
          id: teacher.id, name: teacher.name, nat: teacher.nat, subject: teacher.subject
        }));
      byPeriod[group.key].additionalTeachers = extras;
      additionalByPeriod[group.key] = extras;
      extras.forEach(teacher => {
        if (!availableById.has(String(teacher.id))) {
          availableById.set(String(teacher.id), { ...teacher, availablePeriods: [] });
        }
        availableById.get(String(teacher.id)).availablePeriods.push({
          key: group.key, periodId: group.periodId, label: group.label
        });
      });
    });
    additionalByDate[date] = [...availableById.values()];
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

function getTeacherGradingReleaseGroupId(teacherObj) {
  const directoryGroup = String(teacherObj?.directoryGroup || '').trim();
  const knownGroups = new Set([
    'science','social','math','english','arabic','islamic',
    'activities-life-skills','activities-it','activities-sports','activities-arts','activities-music'
  ]);
  if (knownGroups.has(directoryGroup)) return directoryGroup;

  const subject = normalizeTeacherExamSubject(teacherObj?.subject);
  if (!subject || [
    'أخصائي','فني','إداري / أخرى',
    'غير محدد (يراقب الكل)','غير محدد (يلزم تحديد التخصص)'
  ].includes(subject)) return null;

  const normalized = subject.replace(/\s+/g, ' ').trim();
  if (normalized === 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)' ||
      ['الفيزياء','الكيمياء','الأحياء','العلوم البيئية'].includes(normalized)) return 'science';
  if (normalized === 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)' ||
      normalized === 'الدراسات الاجتماعية') return 'social';
  if (normalized === 'الرياضيات' || normalized === 'الرياضيات الأساسية' ||
      normalized === 'الرياضيات المتقدمة') return 'math';
  if (normalized === 'اللغة الإنجليزية') return 'english';
  if (normalized === 'اللغة العربية') return 'arabic';
  if (normalized === 'التربية الإسلامية') return 'islamic';
  if (normalized === 'المهارات الحياتية') return 'activities-life-skills';
  if (normalized === 'تقنية المعلومات') return 'activities-it';
  if (normalized === 'الرياضة المدرسية') return 'activities-sports';
  if (normalized === 'الفنون التشكيلية') return 'activities-arts';
  if (normalized === 'المهارات الموسيقية') return 'activities-music';
  return 'subject:' + normalized;
}

function getTeacherStageIds(teacherObj) {
  const candidates = ['stageIds','stages','teachingStages','allowedStages','gradeIds','grades'];
  for (const field of candidates) {
    if (teacherObj && Object.prototype.hasOwnProperty.call(teacherObj, field)) {
      const raw = teacherObj[field];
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
  }
  // Legacy roster records have no stage metadata. Preserve their historical
  // participation in grades 9–11, while Grade 12 requires explicit opt-in.
  return ['grade9','grade10','grade11'];
}

function teacherServesReleaseStage(teacherObj, stageId) {
  if (isGrade12OnlyTeacher(teacherObj)) {
    if (isGrade12CommitteeRecord({ stageId })) return true;
    return state.gradingReleasePolicy?.allowGrade12TeachersInCore === true;
  }
  const values = getTeacherStageIds(teacherObj);
  const stage = (state.examStages || []).find(item =>
    String(item.id) === String(stageId) || String(item.label) === String(stageId));
  const id = String(stage?.id || stageId || '');
  const label = String(stage?.label || '');
  const digits = id.match(/\d+/)?.[0] || '';
  const aliases = new Set([id, label, digits].filter(Boolean)
    .map(value => value.trim().toLocaleLowerCase('ar')));
  if (label === 'تاسع') aliases.add('9');
  if (label === 'عاشر') aliases.add('10');
  if (label === 'حادي عشر') aliases.add('11');
  if (label === 'ثاني عشر') aliases.add('12');
  return values.some(value => {
    const normalized = value.trim().toLocaleLowerCase('ar');
    if (aliases.has(normalized)) return true;
    const match = normalized.match(/^(?:grade|stage|الصف)?\s*(9|10|11|12)$/i);
    return !!match && aliases.has(match[1]);
  });
}
const EXAM_GRADING_RELEASE_GROUP_META = {
  science: {
    label: 'معلمو قسم العلوم',
    matchSubjects: ['العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)','الفيزياء','الكيمياء','الأحياء','العلوم البيئية']
  },
  social: {
    label: 'معلمو الدراسات الاجتماعية',
    matchSubjects: ['الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)','الدراسات الاجتماعية','هذا وطني','التاريخ','الجغرافيا الاقتصادية','الحضارة الإسلامية']
  },
  math: { label: 'معلمو الرياضيات', matchSubjects: ['الرياضيات','الرياضيات الأساسية','الرياضيات المتقدمة'] },
  english: { label: 'معلمو اللغة الإنجليزية', matchSubjects: ['اللغة الإنجليزية'] },
  arabic: { label: 'معلمو اللغة العربية', matchSubjects: ['اللغة العربية'] },
  islamic: { label: 'معلمو التربية الإسلامية', matchSubjects: ['التربية الإسلامية'] },
  'activities-life-skills': { label: 'معلمو المهارات الحياتية', matchSubjects: ['المهارات الحياتية'] },
  'activities-it': { label: 'معلمو تقنية المعلومات', matchSubjects: ['تقنية المعلومات'] },
  'activities-sports': { label: 'معلمو الرياضة المدرسية', matchSubjects: ['الرياضة المدرسية'] },
  'activities-arts': { label: 'معلمو الفنون التشكيلية', matchSubjects: ['الفنون التشكيلية'] },
  'activities-music': { label: 'معلمو المهارات الموسيقية', matchSubjects: ['المهارات الموسيقية'] }
};

function getGradingGroupsForExam(exam) {
  const rawKeys = Array.isArray(exam?.subjKeys) && exam.subjKeys.length
    ? exam.subjKeys
    : [exam?.subject || ''];
  const keys = [...new Set(rawKeys.map(normalizeTeacherExamSubject).filter(Boolean))];
  const examLabel = String(exam?.subject || '');
  const labelLower = examLabel.toLocaleLowerCase('ar');
  const groups = new Map();
  const addGroup = (groupId, triggerSubjects) => {
    const meta = EXAM_GRADING_RELEASE_GROUP_META[groupId] || {
      label: 'معلمو ' + String(groupId).replace(/^subject:/, ''),
      matchSubjects: [String(groupId).replace(/^subject:/, '')]
    };
    if (!groups.has(groupId)) {
      groups.set(groupId, {
        groupId,
        groupLabel: meta.label,
        matchSubjects: meta.matchSubjects.slice(),
        triggerSubjects: []
      });
    }
    const row = groups.get(groupId);
    (triggerSubjects || []).forEach(subject => {
      if (!row.triggerSubjects.includes(subject)) row.triggerSubjects.push(subject);
    });
  };

  // Science release is triggered by Physics, Chemistry or Environmental Science only.
  // Biology remains a subject conflict for science teachers, but does not earn release.
  const scienceTriggers = keys.filter(subject =>
    ['الفيزياء','الكيمياء','العلوم البيئية'].includes(subject)
  );
  if (scienceTriggers.length) addGroup('science', scienceTriggers);

  // Social Studies and "هذا وطني" qualify. History, Economic Geography and
  // Islamic Civilization must not trigger a release through a broad compatibility key.
  const hasThisWatani = keys.includes('هذا وطني') || labelLower.includes('هذا وطني');
  const hasSocialStudiesKey = keys.includes('الدراسات الاجتماعية');
  const hasExcludedSocialTitle =
    /التاريخ|الجغرافيا الاقتصادية|الحضارة الإسلامية|الحضارة الاسلامية/.test(examLabel) && !hasThisWatani;
  if (hasThisWatani || (hasSocialStudiesKey && !hasExcludedSocialTitle)) {
    const triggers = [];
    if (hasThisWatani) triggers.push('هذا وطني');
    if (hasSocialStudiesKey && !hasExcludedSocialTitle) triggers.push('الدراسات الاجتماعية');
    addGroup('social', triggers);
  }

  const subjectToGroup = {
    'الرياضيات':'math',
    'الرياضيات الأساسية':'math',
    'الرياضيات المتقدمة':'math',
    'اللغة الإنجليزية':'english',
    'اللغة العربية':'arabic',
    'التربية الإسلامية':'islamic',
    'المهارات الحياتية':'activities-life-skills',
    'تقنية المعلومات':'activities-it',
    'الرياضة المدرسية':'activities-sports',
    'الفنون التشكيلية':'activities-arts',
    'المهارات الموسيقية':'activities-music'
  };
  const excludedStandaloneKeys = new Set([
    'العلوم','الأحياء','احياء','التاريخ','الجغرافيا الاقتصادية',
    'الحضارة الإسلامية','الحضارة الاسلامية','الدراسات الاجتماعية',
    'هذا وطني','الفيزياء','الكيمياء','العلوم البيئية'
  ]);
  keys.forEach(subject => {
    if (excludedStandaloneKeys.has(subject)) return;
    const groupId = subjectToGroup[subject] || ('subject:' + subject);
    addGroup(groupId, [subject]);
  });
  return [...groups.values()];
}


const ConstraintValidator = {
  getBlockedKeys(subject, directoryGroup) {
    const custom = state.distributionPolicy?.subjectCompatibility?.[directoryGroup];
    if (custom && Array.isArray(custom.blockedSubjects)) return custom.blockedSubjects.map(String);
    if (['specialists','career','school-systems','school-activities-specialist','learning-resources','psychological','technical','science-lab-tech'].includes(directoryGroup)) return [];
    const normalizedSubject = normalizeTeacherExamSubject(subject);
    if (directoryGroup === 'science' || normalizedSubject === 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)') return ['العلوم','الفيزياء','الكيمياء','الأحياء','العلوم البيئية'];
    if (directoryGroup === 'social' || normalizedSubject === 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)' || normalizedSubject === 'الدراسات الاجتماعية') return ['الدراسات الاجتماعية','هذا وطني','التاريخ','الحضارة الإسلامية','الجغرافيا الاقتصادية'];
    if (directoryGroup === 'math' || normalizedSubject === 'الرياضيات') return ['الرياضيات','الرياضيات الأساسية','الرياضيات المتقدمة'];
    if (directoryGroup === 'activities-life-skills' || normalizedSubject === 'المهارات الحياتية') return ['المهارات الحياتية'];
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
    const groupId = getTeacherGradingReleaseGroupId(teacherObj);
    const dayTokens = releaseMap && releaseMap[date];
    if (!dayTokens) return false;
    if (groupId && dayTokens instanceof Set) {
      const prefix = '__release__:' + groupId + '|';
      for (const token of dayTokens) {
        if (String(token).startsWith(prefix)) {
          const stageId = String(token).slice(prefix.length);
          if (teacherServesReleaseStage(teacherObj, stageId)) return true;
        }
      }
    }
    // Keep compatibility with callers that still pass legacy subject-key maps.
    const keys = this.getBlockedKeys(teacherObj.subject, teacherObj.directoryGroup);
    return keys.length > 0 && [...keys].some(key => dayTokens.has?.(key));
  },
  getGradingGroupsForExam(exam) {
    return getGradingGroupsForExam(exam);
  },
  getGradingGroupForExam(exam) {
    return getGradingGroupsForExam(exam)[0] || {
      groupId: 'unqualified',
      groupLabel: 'لا يوجد استحقاق تفريغ لهذه المادة',
      matchSubjects: [],
      triggerSubjects: []
    };
  },
  buildReleaseMap(committees, teacherRoster) {
    const source = Array.isArray(committees) ? committees : [];
    const dates = [...new Set(source.map(item => String(item.date || '').trim()).filter(Boolean))].sort();
    const roster = Array.isArray(teacherRoster) ? teacherRoster :
      [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
    const eventsByKey = new Map();
    const dateMeta = new Map();

    source.forEach(committee => {
      const date = String(committee.date || '').trim();
      if (!date) return;
      if (!dateMeta.has(date)) dateMeta.set(date, committee);
      this.getGradingGroupsForExam(committee).forEach(group => {
        const stageId = String(committee.stageId || committee.grade || 'all');
        const combineStageEntitlements = state.gradingReleasePolicy?.allowCombineStageEntitlements === true;
        const key = group.groupId + '|' + (combineStageEntitlements ? '*' : stageId) + '|' + date;
        if (!eventsByKey.has(key)) {
          eventsByKey.set(key, {
            key,
            groupId: group.groupId,
            groupLabel: group.groupLabel,
            matchSubjects: group.matchSubjects.slice(),
            triggerSubjects: [],
            stageIds: [],
            stageLabels: [],
            date,
            examIndex: dates.indexOf(date),
            day: committee.day || '',
            exams: []
          });
        }
        const event = eventsByKey.get(key);
        if (!event.stageIds.includes(stageId)) {
          const stage = (state.examStages || []).find(item => String(item.id) === stageId);
          event.stageIds.push(stageId);
          event.stageLabels.push(stage?.label || committee.grade || stageId);
        }
        group.triggerSubjects.forEach(subject => {
          if (!event.triggerSubjects.includes(subject)) event.triggerSubjects.push(subject);
        });
        event.exams.push({ subject: String(committee.subject || ''), day: String(committee.day || ''), date });
      });
    });

    const events = [...eventsByKey.values()].map(event => ({
      ...event,
      exams: [...new Map(event.exams.map(item => [item.subject, item])).values()]
    }));
    const groupDateIndexes = new Map();
    const currentAssignments = new Map();
    const MAX_SEARCH_NODES = 50000;
    let searchedNodes = 0;
    let searchLimitReached = false;
    let bestCount = -1;
    let bestDelay = Infinity;
    let bestAssignments = new Map();

    const orderedEvents = events.slice().sort((a, b) =>
      (dates.length - a.examIndex - 1) - (dates.length - b.examIndex - 1) ||
      a.examIndex - b.examIndex ||
      a.groupId.localeCompare(b.groupId) ||
      a.stageIds[0].localeCompare(b.stageIds[0])
    );

    const captureBest = (assignedCount, totalDelay) => {
      if (assignedCount > bestCount || (assignedCount === bestCount && totalDelay < bestDelay)) {
        bestCount = assignedCount;
        bestDelay = totalDelay;
        bestAssignments = new Map(currentAssignments);
      }
    };
    const addEventTokens = (map, date, event) => {
      if (!map[date]) map[date] = new Set();
      event.stageIds.forEach(stageId => map[date].add('__release__:' + event.groupId + '|' + stageId));
    };
    const removeEventTokens = (map, date, event) => {
      const tokens = map[date];
      if (!tokens) return;
      event.stageIds.forEach(stageId => tokens.delete('__release__:' + event.groupId + '|' + stageId));
      if (tokens.size === 0) delete map[date];
    };
    const hasGroupOnDate = (map, date, groupId) => {
      const tokens = map[date];
      if (!tokens) return false;
      const prefix = '__release__:' + groupId + '|';
      return [...tokens].some(token => String(token).startsWith(prefix));
    };
    const canPreserveDailyCoverage = (map, date) => {
      const dayCommittees = source.filter(item => String(item.date || '') === date);
      const dayGroups = getStandbyPeriodGroups(dayCommittees);
      const manuallyPinnedByPeriod = state.standbyManualByPeriod || {};
      const candidatesFor = (committee, slotRole) => {
        const lock = state.lockedCommittees?.[committee.uid] || {};
        const lockedId = slotRole === 'inv1' ? lock.inv1Id : lock.inv2Id;
        const pinnedStandbyIds = new Set(dayGroups.flatMap(group =>
          (manuallyPinnedByPeriod[group.key] || []).map(String)
        ));
        const available = roster.filter(teacher =>
          !this.isExcused(teacher, date) &&
          !isCoreTeacherUnavailableOnDate(teacher, date) &&
          !this.isGradingReleaseDay(teacher, date, map) &&
          !pinnedStandbyIds.has(String(teacher.id)) &&
          !this.isSubjectConflict(teacher, committee) &&
          teacherServesReleaseStage(teacher, committee.stageId || committee.grade)
        );
        if (lockedId) return available.some(teacher => String(teacher.id) === String(lockedId)) ? [String(lockedId)] : [];
        return available.map(teacher => String(teacher.id));
      };

      const tasks = [];
      dayCommittees.forEach(committee => {
        ['inv1','inv2'].forEach(role => {
          const candidates = candidatesFor(committee, role);
          if (!candidates.length) {
            tasks.push({ candidates: [] });
            return;
          }
          tasks.push({ candidates });
        });
      });

      dayGroups.forEach(group => {
        const pinnedIds = [...new Set((manuallyPinnedByPeriod[group.key] || []).map(String))];
        if (pinnedIds.length > group.stageIds.length) {
          tasks.push({ candidates: [] });
          return;
        }
        const stageEligibility = new Map(group.stageIds.map(stageId => {
          const stageCommittees = group.committees.filter(committee =>
            String(committee.stageId || committee.grade) === String(stageId)
          );
          const eligibleIds = new Set(roster.filter(teacher =>
            !this.isExcused(teacher, date) &&
            !isCoreTeacherUnavailableOnDate(teacher, date) &&
            !this.isGradingReleaseDay(teacher, date, map) &&
            !stageCommittees.some(committee => this.isSubjectConflict(teacher, committee)) &&
            teacherServesReleaseStage(teacher, stageId)
          ).map(teacher => String(teacher.id)));
          return [stageId, eligibleIds];
        }));
        const pinnedOptions = pinnedIds.map(id => ({
          id,
          stages: group.stageIds.filter(stageId => stageEligibility.get(stageId)?.has(id))
        })).sort((a,b) => a.stages.length - b.stages.length);
        if (pinnedOptions.some(item => !item.stages.length)) {
          tasks.push({ candidates: [] });
          return;
        }
        const stageToPinnedTeacher = new Map();
        const assignPinnedTeacher = (index, visitedStages) => {
          const pinned = pinnedOptions[index];
          for (const stageId of pinned.stages) {
            if (visitedStages.has(stageId)) continue;
            visitedStages.add(stageId);
            const previous = stageToPinnedTeacher.get(stageId);
            if (previous === undefined || assignPinnedTeacher(previous, visitedStages)) {
              stageToPinnedTeacher.set(stageId, index);
              return true;
            }
          }
          return false;
        };
        const pinnedMatch = pinnedOptions.every((_, index) =>
          assignPinnedTeacher(index, new Set())
        );
        if (!pinnedMatch) {
          tasks.push({ candidates: [] });
          return;
        }
        group.stageIds.forEach(stageId => {
          const pinnedIndex = stageToPinnedTeacher.get(stageId);
          if (pinnedIndex !== undefined) {
            tasks.push({ candidates: [pinnedOptions[pinnedIndex].id] });
            return;
          }
          const candidates = roster.filter(teacher =>
            !pinnedIds.includes(String(teacher.id)) &&
            stageEligibility.get(stageId)?.has(String(teacher.id))
          ).map(teacher => String(teacher.id));
          tasks.push({ candidates });
        });
      });

      // Maximum bipartite matching verifies that every committee seat and every
      // mandatory standby seat can be staffed by a distinct eligible teacher.
      // This is stricter than merely comparing the total headcount with the demand.
      if (tasks.some(task => !task.candidates.length)) return false;
      tasks.sort((a,b) => a.candidates.length - b.candidates.length);
      const teacherToTask = new Map();
      const assignTask = (taskIndex, visited) => {
        for (const teacherId of tasks[taskIndex].candidates) {
          if (visited.has(teacherId)) continue;
          visited.add(teacherId);
          const previousTask = teacherToTask.get(teacherId);
          if (previousTask === undefined || assignTask(previousTask, visited)) {
            teacherToTask.set(teacherId, taskIndex);
            return true;
          }
        }
        return false;
      };
      for (let index = 0; index < tasks.length; index++) {
        if (!assignTask(index, new Set())) return false;
      }
      return teacherToTask.size === tasks.length;
    };

    // Search the whole date sequence. The first objective is to preserve every
    // department entitlement; among complete solutions the search prefers the
    // nearest eligible date. A department cannot be released on adjacent
    // scheduled exam days, and each department's entitlement remains stage-aware.
    const workingReleaseMap = {};
    const minimumGapScheduledDays = Math.max(2, Number(state.gradingReleasePolicy?.minimumGapScheduledDays) || 2);
    const search = (index, assignedCount, totalDelay) => {
      searchedNodes++;
      captureBest(assignedCount, totalDelay);
      if (assignedCount === events.length) return true;
      if (index >= orderedEvents.length) return false;
      if (searchedNodes >= MAX_SEARCH_NODES) {
        searchLimitReached = true;
        return false;
      }
      if (assignedCount + (orderedEvents.length - index) < bestCount) return false;

      const event = orderedEvents[index];
      const groupDays = groupDateIndexes.get(event.groupId) || [];
      const candidates = dates.map((date, dateIndex) => ({ date, dateIndex }))
        .filter(item => item.dateIndex > event.examIndex);
      let foundCompletePlan = false;

      for (const candidate of candidates) {
        if (groupDays.some(indexValue => Math.abs(indexValue - candidate.dateIndex) < minimumGapScheduledDays)) continue;
        if (hasGroupOnDate(workingReleaseMap, candidate.date, event.groupId)) continue;
        addEventTokens(workingReleaseMap, candidate.date, event);
        if (canPreserveDailyCoverage(workingReleaseMap, candidate.date)) {
          currentAssignments.set(event.key, candidate.date);
          groupDateIndexes.set(event.groupId, [...groupDays, candidate.dateIndex]);
          const found = search(index + 1, assignedCount + 1, totalDelay + candidate.dateIndex - event.examIndex - 1);
          foundCompletePlan = found || foundCompletePlan;
          currentAssignments.delete(event.key);
          if (groupDays.length) groupDateIndexes.set(event.groupId, groupDays);
          else groupDateIndexes.delete(event.groupId);
        }
        removeEventTokens(workingReleaseMap, candidate.date, event);
        if (searchLimitReached) break;
      }
      if (!searchLimitReached) {
        // Keep the entitlement unresolved only if no later date can preserve it.
        const skipped = search(index + 1, assignedCount, totalDelay);
        foundCompletePlan = skipped || foundCompletePlan;
      }
      return foundCompletePlan;
    };
    const searchSucceeded = search(0, 0, 0);

    const releaseMap = {};
    const chosenEvents = [];
    events.forEach(event => {
      const targetDate = bestAssignments.get(event.key);
      if (!targetDate) return;
      addEventTokens(releaseMap, targetDate, event);
      chosenEvents.push({ event, targetDate });
    });

    const unresolved = [];
    const scheduleRows = events.map(event => {
      const targetDate = bestAssignments.get(event.key) || '';
      const teacherCount = roster.filter(teacher =>
        getTeacherGradingReleaseGroupId(teacher) === event.groupId &&
        event.stageIds.some(stageId => teacherServesReleaseStage(teacher, stageId))
      ).length;
      const examNames = event.exams.map(item => item.subject).filter(Boolean);
      const examDateLabel = (event.day ? event.day + ' ' : '') + event.date;
      const targetMeta = targetDate ? dateMeta.get(targetDate) : null;
      const releaseDateLabel = targetDate
        ? ((targetMeta?.day ? targetMeta.day + ' ' : '') + targetDate)
        : 'غير مجدول — الاستحقاق محفوظ للمراجعة';
      const row = {
        releaseIdx: targetDate ? dates.indexOf(targetDate) : Number.MAX_SAFE_INTEGER,
        releaseDate: targetDate || null,
        releaseDateLabel,
        groupId: event.groupId,
        groupLabel: event.groupLabel,
        matchSubjects: event.matchSubjects,
        triggerSubjects: event.triggerSubjects,
        examLabel: examNames.join('، ') + ' — المرحلة ' + event.stageLabels.join(' + '),
        examDateLabel,
        stageIds: event.stageIds,
        stageLabels: event.stageLabels,
        teacherCount,
        status: targetDate ? 'scheduled' : 'pending'
      };
      if (!targetDate) {
        const reason = event.examIndex >= dates.length - 1
          ? 'لا يوجد يوم اختبارات تالٍ بعد الاختبار المؤهل.'
          : searchLimitReached
            ? 'بلغ مخطط التفريغ حد البحث دون إيجاد خطة مكتملة.'
            : 'لم يتوفر يوم يحافظ على تغطية اللجان والاحتياط ويمنع التفريغ المتتالي للقسم.';
        unresolved.push({ key: event.key, groupId: event.groupId, date: event.date, groupLabel: event.groupLabel, reason });
        row.statusLabel = reason;
      } else {
        row.statusLabel = 'تم تحديد يوم التفريغ';
      }
      return row;
    }).sort((a, b) =>
      a.releaseIdx - b.releaseIdx ||
      String(a.groupLabel).localeCompare(String(b.groupLabel), 'ar') ||
      String(a.examDateLabel).localeCompare(String(b.examDateLabel))
    );

    return {
      releaseMap,
      scheduleRows,
      entitlements: events,
      unresolved,
      ok: unresolved.length === 0 && searchSucceeded,
      searchNodes: searchedNodes,
      searchLimitReached
    };
  },
  validateSchedule(committees, releaseMap, options = {}) {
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
        if (options.enforceCoreScope === true) {
          if (!teacherServesReleaseStage(inv, c.stageId || c.grade)) {
            violations.push('المعلم ' + inv.name + ' غير مرتبط بالمرحلة ' + (c.grade || c.stageId) + '.');
          }
          if (isCoreTeacherUnavailableOnDate(inv, c.date)) {
            violations.push('المعلم ' + inv.name + ' مخصص للثاني عشر أو مكلف فيه في اليوم نفسه.');
          }
        }
        if (!['عماني', 'وافد'].includes(inv.nat) || inv.nationalityNeedsReview === true) {
          requiresReview.push(`تأكيد جنسية ${inv.name} في ${c.committeeLabel}`);
        }
        if (inv.classificationNeedsReview === true || !inv.subject || String(inv.subject).includes('غير محدد')) {
          requiresReview.push(`تأكيد تخصص ${inv.name} في ${c.committeeLabel}`);
        }
        if (this.isSubjectConflict(inv, c)) violations.push(`تعارض تخصص (${inv.name}) في ${c.committeeLabel}`);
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
