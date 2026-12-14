// =========================================================================
// MODULE 4: Teacher Parsing, Directory Rules & Constraint Validator
// =========================================================================
function normalizeArabicExamToken(value) {
  return String(value || '').normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('ar');
}

function normalizeTeacherExamSubject(value) {
  const raw = String(value || '').normalize('NFKC').trim();
  const token = normalizeArabicExamToken(raw);
  if (!token) return '';
  if (token.includes('مهارات حياتي')) return 'المهارات الحياتية';
  // Legacy combined science labels must be recognized before the word "بيئية"
  // inside that old label is mistaken for the standalone Environmental Science subject.
  if (token.startsWith('العلوم (شامل') || (token.includes('شامل') && token.includes('علوم'))) {
    return 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)';
  }
  if (token.includes('علوم بيئي') || token.includes('بيئ')) return 'العلوم البيئية';
  if (token.includes('فيزيا')) return 'الفيزياء';
  if (token.includes('كيميا')) return 'الكيمياء';
  if (token.includes('احياء')) return 'الأحياء';
  if (token.includes('تقن') || token.includes('حاسوب')) return 'تقنية المعلومات';
  if (token === 'علوم' || token === 'العلوم') return 'العلوم';
  return raw.replace(/\s+/g, ' ').trim();
}
function matchSubjectKeyword(raw) {
  if (!raw) return 'غير محدد (يراقب الكل)';
  const s = normalizeArabicExamToken(raw);
  if (s.includes('شامل') && s.includes('علوم')) return 'غير محدد (يلزم تحديد التخصص)';
  if (s.includes('رياضيات')) return 'الرياضيات';
  if (s.includes('انجليز')) return 'اللغة الإنجليزية';
  if (s.includes('عربي')) return 'اللغة العربية';
  if (s.includes('اسلام')) return 'التربية الإسلامية';
  if (s.includes('دراسات') || s.includes('وطني') || s.includes('حضار')) return 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)';
  if (s.includes('بيئ')) return 'العلوم البيئية';
  if (s.includes('فيزيا')) return 'الفيزياء';
  if (s.includes('كيميا')) return 'الكيمياء';
  if (s.includes('احياء')) return 'الأحياء';
  if (s.includes('علوم')) return 'العلوم';
  if (s.includes('جغراف')) return 'الجغرافيا الاقتصادية';
  if (s.includes('تاريخ')) return 'التاريخ';
  if (s.includes('مهارات حياتي')) return 'المهارات الحياتية';
  if (s.includes('تقن') || s.includes('حاسوب')) return 'تقنية المعلومات';
  if (s.includes('رياضة')) return 'الرياضة المدرسية';
  if (s.includes('فنون')) return 'الفنون التشكيلية';
  if (s.includes('موسيق')) return 'المهارات الموسيقية';
  if (s.includes('اخصائي')) return 'أخصائي';
  if (s.includes('فني')) return 'فني';
  if (s.includes('اداري')) return 'إداري / أخرى';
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
  const committeesByDate = new Map();
  (committees || []).forEach(committee => {
    const date = String(committee.date || '');
    if (!committeesByDate.has(date)) committeesByDate.set(date, []);
    committeesByDate.get(date).push(committee);
  });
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
        (committeesByDate.get(String(group.date)) || [])
          .filter(c => String(c.stageId || c.grade) === String(stageId))
          .every(c => !ConstraintValidator.isSubjectConflict(t, c))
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
      const { group, eligible, eligibleById, eligibleByStage, pinnedIds, chosen, issues } = periodState;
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

  // Additional standby remains period-specific. A basic standby in a
  // non-overlapping period may still be called as an extra in this period,
  // while own-period and overlapping basic duties remain unavailable.
  const additionalByPeriod = {};
  const additionalByDate = {};
  statesByDate.forEach((dailyStates, date) => {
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
      const ownBasicIds = new Set(periodState.chosen.map(teacher => String(teacher.id)));
      const overlappingBasicIds = new Set(dailyStates
        .filter(other => other !== periodState && overlaps(other, periodState))
        .flatMap(other => other.chosen.map(teacher => String(teacher.id))));
      const extras = [...new Map([...periodState.eligibleByStage.values()].flat()
        .filter(teacher =>
          !ownBasicIds.has(String(teacher.id)) &&
          !overlappingBasicIds.has(String(teacher.id))
        )
        .map(teacher => [String(teacher.id), teacher])).values()]
        .sort(standbyRank)
        .map(teacher => ({
          id: teacher.id, name: teacher.name, nat: teacher.nat, subject: teacher.subject
        }));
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

function getTeacherGradingReleaseGroupId(teacherObj) {
  const directoryGroup = String(teacherObj?.directoryGroup || '').trim();
  const subject = normalizeTeacherExamSubject(teacherObj?.subject);
  const explicit = getTeacherDirectorySubjectClassification(subject);
  if (explicit) return explicit.groupId;
  const subjectGroups = {
    'الفيزياء': 'science-physics',
    'الكيمياء': 'science-chemistry',
    'الأحياء': 'science-biology',
    'العلوم البيئية': 'science-biology'
  };
  // Resolve each science subject separately before considering a legacy
  // combined science directory marker.
  if (subjectGroups[subject]) return subjectGroups[subject];
  if (directoryGroup === 'science-environmental') return 'science-biology'; // legacy alias
  if (['science','science-unclassified'].includes(directoryGroup)) return null;
  const knownGroups = new Set([
    'science-physics','science-chemistry','science-biology',
    'social','math','english','arabic','islamic',
    'activities-life-skills','activities-it','activities-sports','activities-arts','activities-music'
  ]);
  if (knownGroups.has(directoryGroup)) return directoryGroup;
  if (!subject || [
    'العلوم','العلوم البيئية','العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)',
    'أخصائي','فني','إداري / أخرى',
    'غير محدد (يراقب الكل)','غير محدد (يلزم تحديد التخصص)'
  ].includes(subject)) return null;

  const normalized = subject.replace(/\s+/g, ' ').trim();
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
  'science-physics': {
    label: 'معلمو الفيزياء',
    matchSubjects: ['الفيزياء']
  },
  'science-chemistry': {
    label: 'معلمو الكيمياء',
    matchSubjects: ['الكيمياء']
  },
  'science-biology': {
    label: 'معلمو الأحياء',
    matchSubjects: ['الأحياء','العلوم البيئية']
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
  const subjectToGroups = {
    'العلوم': ['science-physics','science-chemistry','science-biology'],
    'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)': ['science-physics','science-chemistry','science-biology'],
    'الفيزياء': ['science-physics'],
    'الكيمياء': ['science-chemistry'],
    'الأحياء': ['science-biology'],
    'العلوم البيئية': ['science-biology'],
    'الدراسات الاجتماعية': ['social'],
    'هذا وطني': ['social'],
    'التاريخ': ['social'],
    'الجغرافيا الاقتصادية': ['social'],
    'الحضارة الإسلامية': ['social'],
    'الرياضيات': ['math'],
    'الرياضيات الأساسية': ['math'],
    'الرياضيات المتقدمة': ['math'],
    'اللغة الإنجليزية': ['english'],
    'اللغة العربية': ['arabic'],
    'التربية الإسلامية': ['islamic'],
    'المهارات الحياتية': ['activities-life-skills'],
    'تقنية المعلومات': ['activities-it'],
    'الرياضة المدرسية': ['activities-sports'],
    'الفنون التشكيلية': ['activities-arts'],
    'المهارات الموسيقية': ['activities-music']
  };
  const groups = new Map();
  keys.forEach(subject => {
    const groupIds = subjectToGroups[subject] || ['subject:' + subject];
    groupIds.forEach(groupId => {
      const meta = EXAM_GRADING_RELEASE_GROUP_META[groupId] || {
        label: 'معلمو ' + String(groupId).replace(/^subject:/, ''),
        matchSubjects: [subject]
      };
      if (!groups.has(groupId)) {
        groups.set(groupId, {
          groupId,
          groupLabel: meta.label,
          matchSubjects: meta.matchSubjects.slice(),
          triggerSubjects: []
        });
      }
      const group = groups.get(groupId);
      if (!group.triggerSubjects.includes(subject)) group.triggerSubjects.push(subject);
    });
  });
  return [...groups.values()];
}


const ConstraintValidator = {
  getBlockedKeys(subject, directoryGroup) {
    const normalizedSubject = normalizeTeacherExamSubject(subject);
    const explicit = getTeacherDirectorySubjectClassification(normalizedSubject);
    const group = explicit?.groupId || String(directoryGroup || '').trim();
    const scienceGroups = new Set([
      'science','science-unclassified','science-environmental',
      'science-physics','science-chemistry','science-biology'
    ]);
    const scienceKeys = ['العلوم','الفيزياء','الكيمياء','الأحياء','العلوم البيئية'];
    const isScienceTeacher = scienceGroups.has(group) ||
      scienceKeys.slice(1).includes(normalizedSubject) ||
      normalizedSubject === 'العلوم' ||
      normalizedSubject === 'العلوم البيئية' ||
      normalizedSubject === 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)';
    const custom = state.distributionPolicy?.subjectCompatibility?.[group];
    if (custom && Array.isArray(custom.blockedSubjects)) {
      const customKeys = custom.blockedSubjects.map(value => normalizeTeacherExamSubject(value));
      return isScienceTeacher ? [...new Set([...customKeys, ...scienceKeys])] : customKeys;
    }
    if (isScienceTeacher) return scienceKeys;
    if (['specialists','career','school-systems','school-activities-specialist','learning-resources','psychological','technical','science-lab-tech'].includes(group)) return [];
    if (group === 'social' || normalizedSubject === 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)' || normalizedSubject === 'الدراسات الاجتماعية') return ['الدراسات الاجتماعية','هذا وطني','التاريخ','الحضارة الإسلامية','الجغرافيا الاقتصادية'];
    if (group === 'math' || normalizedSubject === 'الرياضيات') return ['الرياضيات','الرياضيات الأساسية','الرياضيات المتقدمة'];
    if (group === 'activities-life-skills' || normalizedSubject === 'المهارات الحياتية') return ['المهارات الحياتية','تقنية المعلومات','الرياضة المدرسية','الفنون التشكيلية','المهارات الموسيقية'];
    if (group === 'activities-it' || normalizedSubject === 'تقنية المعلومات') return ['تقنية المعلومات'];
    if (group === 'activities-sports' || normalizedSubject === 'الرياضة المدرسية') return ['الرياضة المدرسية'];
    if (group === 'activities-arts' || normalizedSubject === 'الفنون التشكيلية') return ['الفنون التشكيلية'];
    if (group === 'activities-music' || normalizedSubject === 'المهارات الموسيقية') return ['المهارات الموسيقية'];
    if (group === 'activities') return ['تقنية المعلومات','الرياضة المدرسية','الفنون التشكيلية','المهارات الموسيقية'];
    if (group === 'unclassified' || normalizedSubject === 'غير محدد (يلزم تحديد التخصص)') return ['__NEEDS_CLASSIFICATION__'];
    if (!normalizedSubject || normalizedSubject === 'غير محدد (يراقب الكل)' || normalizedSubject === 'أخصائي' || normalizedSubject === 'فني' || normalizedSubject === 'إداري / أخرى') return [];
    return [normalizedSubject];
  },
  isSubjectConflict(teacherObj, committee) {
    const keys = this.getBlockedKeys(teacherObj.subject, teacherObj.directoryGroup)
      .map(normalizeTeacherExamSubject);
    const committeeKeys = Array.isArray(committee?.subjKeys)
      ? committee.subjKeys.map(normalizeTeacherExamSubject)
      : [];
    return keys.length > 0 && committeeKeys.some(key => keys.includes(key));
  },
  isExcused(teacherObj, date) {
    return Array.isArray(teacherObj.excludedDates) && teacherObj.excludedDates.includes(date);
  },
  isGradingReleaseDay(teacherObj, date, releaseMap) {
    const groupId = getTeacherGradingReleaseGroupId(teacherObj);
    const dayTokens = releaseMap && releaseMap[date];
    if (!groupId || !dayTokens || !(dayTokens instanceof Set)) return false;
    const teacherKeys = this.getBlockedKeys(teacherObj.subject, teacherObj.directoryGroup)
      .map(value => normalizeTeacherExamSubject(value));
    const prefix = '__release__:' + groupId + '|';
    for (const token of dayTokens) {
      const value = String(token);
      if (!value.startsWith(prefix)) continue;
      const remainder = value.slice(prefix.length);
      const separator = remainder.indexOf('|');
      if (separator < 0) {
        // Compatibility with a legacy in-memory token: group + stage only.
        if (teacherServesReleaseStage(teacherObj, remainder)) return true;
        continue;
      }
      const stageId = remainder.slice(0, separator);
      const subjectKey = remainder.slice(separator + 1);
      if (teacherServesReleaseStage(teacherObj, stageId) && teacherKeys.includes(subjectKey)) return true;
    }
    return false;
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
    const roster = Array.isArray(teacherRoster) ? teacherRoster :
      [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
    const examRows = new Map();
    const stageLabelFor = stageId =>
      (state.examStages || []).find(item => String(item.id) === String(stageId))?.label || '';
    const addExamRecord = (record, fromSchedule = false) => {
      if (!record || typeof record !== 'object') return;
      const stageId = String(record.stageId || record.grade || 'all').trim();
      const examId = String(record.examId || record.id || record.uid || '').trim();
      const examDate = String(record.date || '').trim().replace(/-/g, '/');
      const examSubject = String(record.subject || '').trim();
      if (!stageId || !examId || !examDate || !examSubject) return;
      const key = stageId + '|' + examId;
      if (!examRows.has(key)) {
        examRows.set(key, {
          key,
          stageId,
          stageLabel: stageLabelFor(stageId) || String(record.grade || stageId),
          examId,
          examDate,
          examDay: String(record.day || ''),
          exam: fromSchedule ? record : null,
          records: []
        });
      }
      const row = examRows.get(key);
      if (fromSchedule) row.exam = record;
      else row.records.push(record);
      if (!row.examDay && record.day) row.examDay = String(record.day);
    };

    source.forEach(record => addExamRecord(record, false));
    // The full-school view also includes official schedule rows with no active
    // committee sections yet. A scoped core-roster calculation must not pull
    // Grade 12 rows back into the 9–11 release map.
    if (!Array.isArray(teacherRoster)) {
      (Array.isArray(state.examSchedule) ? state.examSchedule : []).forEach(exam => {
        addExamRecord(exam, true);
      });
    }

    const releaseMap = {};
    const scheduleRows = [];
    const unresolved = [];
    const decisions = state.gradingReleaseDecisions && typeof state.gradingReleaseDecisions === 'object'
      ? state.gradingReleaseDecisions : {};
    const normalizeKey = value => normalizeTeacherExamSubject(value).replace(/\s+/g, ' ').trim();
    const validExamDate = value => /^\d{4}\/\d{2}\/\d{2}$/.test(String(value || ''));
    const addToken = (date, groupId, stageId, subjectKey) => {
      if (!releaseMap[date]) releaseMap[date] = new Set();
      releaseMap[date].add('__release__:' + groupId + '|' + stageId + '|' + subjectKey);
    };

    [...examRows.values()].forEach(event => {
      const baseExam = event.exam || event.records[0] || {};
      const rawSubjects = [...new Set(event.records.map(item => String(item.subject || '').trim()).filter(Boolean))];
      const trackOptions = Array.isArray(baseExam.trackOptions)
        ? [...new Set(baseExam.trackOptions.map(value => String(value || '').trim()).filter(Boolean))]
        : [];
      let subjects = rawSubjects;
      const baseLabel = String(baseExam.subject || '').trim();
      if (trackOptions.length && (!subjects.length || subjects.every(value => value === baseLabel || value.includes(' / ')))) {
        subjects = trackOptions;
      }
      if (!subjects.length) subjects = baseLabel ? [baseLabel] : [];
      subjects = [...new Set(subjects.flatMap(value =>
        trackOptions.length && trackOptions.includes(value)
          ? [value]
          : (value.includes(' / ') ? value.split(/\s*\/\s*/).map(part => part.trim()).filter(Boolean) : [value])
      ))];

      subjects.forEach(subjectLabel => {
        const subjectKey = normalizeKey(subjectLabel);
        if (!subjectKey) return;
        const matchingRecords = event.records.filter(record =>
          normalizeKey(record.subject || '') === subjectKey
        );
        const isTrackSubject = trackOptions.some(option => normalizeKey(option) === subjectKey);
        const rawSubjectKeys = isTrackSubject
          ? [subjectLabel]
          : matchingRecords.flatMap(record =>
              Array.isArray(record.subjKeys) && record.subjKeys.length ? record.subjKeys : [record.subject || subjectLabel]
            );
        const subjectMatchKeys = [...new Set((rawSubjectKeys.length ? rawSubjectKeys : [subjectLabel])
          .map(normalizeKey).filter(Boolean))];
        const groups = this.getGradingGroupsForExam({
          subject: subjectLabel,
          subjKeys: subjectMatchKeys
        });
        if (!groups.length) return;

        groups.forEach(group => {
          const key = JSON.stringify([event.stageId, event.examId, subjectKey, group.groupId]);
          const decision = decisions[key] && typeof decisions[key] === 'object' ? decisions[key] : null;
          const decisionStatus = decision?.status === 'release' || decision?.status === 'none'
            ? decision.status : 'pending';
          const selectedDate = decisionStatus === 'release'
            ? String(decision.date || '').trim().replace(/-/g, '/') : '';
          const dateIsValid = decisionStatus !== 'release' ||
            (validExamDate(event.examDate) && validExamDate(selectedDate) && selectedDate > event.examDate);
          const teacherCount = roster.filter(teacher => {
            if (getTeacherGradingReleaseGroupId(teacher) !== group.groupId) return false;
            if (!teacherServesReleaseStage(teacher, event.stageId)) return false;
            const blockedKeys = this.getBlockedKeys(teacher.subject, teacher.directoryGroup).map(normalizeKey);
            return subjectMatchKeys.some(matchKey => blockedKeys.includes(matchKey));
          }).length;

          let status = decisionStatus;
          let statusLabel = 'لم يحدد المدير قرار التفريغ';
          let releaseDateLabel = '—';
          if (decisionStatus === 'none') {
            statusLabel = 'لا تفريغ — حسب قرار المدير';
          } else if (decisionStatus === 'release' && dateIsValid) {
            status = 'released';
            statusLabel = 'تفريغ معتمد في التاريخ المحدد';
            releaseDateLabel = selectedDate;
            subjectMatchKeys.forEach(matchKey => addToken(selectedDate, group.groupId, event.stageId, matchKey));
          } else if (decisionStatus === 'release') {
            status = 'invalid';
            statusLabel = 'تاريخ التفريغ يجب أن يكون بعد تاريخ الاختبار وبصيغة صحيحة';
            unresolved.push({
              key, groupId: group.groupId, stageId: event.stageId, examId: event.examId,
              date: event.examDate, groupLabel: group.groupLabel, reason: statusLabel
            });
          }

          const examDateLabel = (event.examDay ? event.examDay + ' ' : '') + event.examDate;
          scheduleRows.push({
            key,
            stageId: event.stageId,
            stageLabel: event.stageLabel,
            stageIds: [event.stageId],
            stageLabels: [event.stageLabel],
            examId: event.examId,
            subjectKey,
            subjectLabel,
            subjectMatchKeys,
            groupId: group.groupId,
            groupLabel: group.groupLabel,
            matchSubjects: subjectMatchKeys,
            triggerSubjects: group.triggerSubjects,
            examLabel: subjectLabel,
            examDate: event.examDate,
            examDateLabel,
            releaseDate: status === 'released' ? selectedDate : null,
            releaseDateLabel,
            teacherCount,
            status,
            statusLabel
          });
        });
      });
    });

    const stageOrder = new Map((state.examStages || []).map((stage, index) => [
      String(stage.id), Number.isFinite(Number(stage.sortOrder)) ? Number(stage.sortOrder) : index
    ]));
    scheduleRows.sort((a, b) =>
      String(a.subjectLabel).localeCompare(String(b.subjectLabel), 'ar') ||
      (stageOrder.get(a.stageId) ?? 99) - (stageOrder.get(b.stageId) ?? 99) ||
      a.examDate.localeCompare(b.examDate) ||
      String(a.examId).localeCompare(String(b.examId))
    );

    return {
      releaseMap,
      scheduleRows,
      entitlements: scheduleRows,
      unresolved,
      ok: unresolved.length === 0,
      searchNodes: 0,
      searchLimitReached: false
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
function normalizeTeacherDirectoryName(value){return String(value||'').normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/\s+/g,' ').trim().toLocaleLowerCase('ar');}
function classifySchoolDepartment(raw) {
  const v = normalizeArabicExamToken(raw);
  if (/(^|\s)(test|تست)(\s|$)|اختبار تجريبي/.test(v) || /ادار|admin/.test(v)) return { excluded: true };
  // Specific non-teaching job titles must be checked before subject keywords.
  if (/فني.*مختبر.*علوم|مختبر.*علوم.*فني/.test(v)) return { groupId: 'science-lab-tech', groupLabel: 'فنيو مختبر العلوم', subject: 'فني' };
  if (/توجيه مهني/.test(v)) return { groupId: 'career', groupLabel: 'أخصائيو التوجيه المهني', subject: 'أخصائي' };
  if (/انظمة مدرسية/.test(v)) return { groupId: 'school-systems', groupLabel: 'أخصائيو الأنظمة المدرسية', subject: 'أخصائي' };
  if (/انشطة مدرسية/.test(v)) return { groupId: 'school-activities-specialist', groupLabel: 'أخصائيو الأنشطة المدرسية', subject: 'أخصائي' };
  if (/مصادر التعلم/.test(v)) return { groupId: 'learning-resources', groupLabel: 'أخصائيو مصادر التعلم', subject: 'أخصائي' };
  if (/نفسي/.test(v)) return { groupId: 'psychological', groupLabel: 'الأخصائيون النفسيون', subject: 'أخصائي' };
  if (/فني/.test(v)) return { groupId: 'technical', groupLabel: 'الفنيون', subject: 'فني' };
  if (/اخصائي|اختصاصي/.test(v)) return { groupId: 'specialists', groupLabel: 'أخصائيون آخرون', subject: 'أخصائي' };
  if (v.includes('شامل') && v.includes('علوم')) return { groupId: 'science-unclassified', groupLabel: 'معلمو العلوم — بحاجة لتحديد التخصص', subject: 'غير محدد (يلزم تحديد التخصص)' };
  if (/علوم بيئي|بيئ/.test(v)) return { groupId: 'science-biology', groupLabel: 'معلمو الأحياء', subject: 'الأحياء' };
  if (/فيزيا/.test(v)) return { groupId: 'science-physics', groupLabel: 'معلمو الفيزياء', subject: 'الفيزياء' };
  if (/كيميا/.test(v)) return { groupId: 'science-chemistry', groupLabel: 'معلمو الكيمياء', subject: 'الكيمياء' };
  if (/احياء/.test(v)) return { groupId: 'science-biology', groupLabel: 'معلمو الأحياء', subject: 'الأحياء' };
  // IT may be recorded alongside a broad legacy "science" category. A specific
  // IT keyword must win over that generic category, but not over a named science specialty.
  if (/تقن|حاسوب/.test(v)) return { groupId: 'activities-it', groupLabel: 'معلمو تقنية المعلومات', subject: 'تقنية المعلومات' };
  if (/علوم/.test(v)) return { groupId: 'science-unclassified', groupLabel: 'معلمو العلوم — بحاجة لتحديد التخصص', subject: 'غير محدد (يلزم تحديد التخصص)' };
  if (/دراس|وطني|تاريخ|جغراف|حضار/.test(v)) return { groupId: 'social', groupLabel: 'معلمو الدراسات الاجتماعية', subject: 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)' };
  if (/رياضيات/.test(v)) return { groupId: 'math', groupLabel: 'معلمو الرياضيات', subject: 'الرياضيات' };
  if (/مهارات حياتي/.test(v)) return { groupId: 'activities-life-skills', groupLabel: 'معلمو المهارات الحياتية', subject: 'المهارات الحياتية' };
  if (/رياضة/.test(v)) return { groupId: 'activities-sports', groupLabel: 'معلمو الرياضة المدرسية', subject: 'الرياضة المدرسية' };
  if (/فنون/.test(v)) return { groupId: 'activities-arts', groupLabel: 'معلمو الفنون التشكيلية', subject: 'الفنون التشكيلية' };
  if (/موسيق/.test(v)) return { groupId: 'activities-music', groupLabel: 'معلمو المهارات الموسيقية', subject: 'المهارات الموسيقية' };
  if (/انجليز/.test(v)) return { groupId: 'english', groupLabel: 'معلمو اللغة الإنجليزية', subject: 'اللغة الإنجليزية' };
  if (/عربي/.test(v)) return { groupId: 'arabic', groupLabel: 'معلمو اللغة العربية', subject: 'اللغة العربية' };
  if (/اسلام/.test(v)) return { groupId: 'islamic', groupLabel: 'معلمو التربية الإسلامية', subject: 'التربية الإسلامية' };
  return { groupId: 'unclassified', groupLabel: 'موظفون يحتاجون مراجعة التخصص', subject: 'غير محدد (يلزم تحديد التخصص)' };
}
function getTeacherDirectorySubjectClassification(value) {
  const subject = normalizeTeacherExamSubject(value);
  if (!subject) return null;
  const classification = classifySchoolDepartment(subject);
  const explicitGroups = new Set([
    'science-physics','science-chemistry','science-biology',
    'social','math','english','arabic','islamic',
    'activities-life-skills','activities-it','activities-sports',
    'activities-arts','activities-music'
  ]);
  return explicitGroups.has(classification.groupId) ? classification : null;
}

function getTeacherDirectoryGroups(list) {
  const groups = new Map();
  const scienceGroupLabels = {
    'science-physics': 'معلمو الفيزياء',
    'science-chemistry': 'معلمو الكيمياء',
    'science-biology': 'معلمو الأحياء'
  };
  (list || []).forEach(teacher => {
    const subject = normalizeTeacherExamSubject(teacher.subject);
    const explicit = getTeacherDirectorySubjectClassification(subject);
    const isLifeSkills = subject === 'المهارات الحياتية';
    let id = teacher.directoryGroup || 'general';
    let label = teacher.directoryGroupLabel || 'موظفون آخرون';
    // A specific saved subject is more reliable than a stale broad directory group.
    // This repairs existing records without requiring deletion or re-entry.
    if (explicit) {
      id = explicit.groupId;
      label = explicit.groupLabel;
    } else if (isLifeSkills) {
      id = 'activities-life-skills';
      label = 'معلمو المهارات الحياتية';
    } else if (id === 'science-environmental') {
      id = 'science-biology';
      label = 'معلمو الأحياء';
    } else if (id === 'science') {
      const inferred = classifySchoolDepartment(teacher.subject);
      if (scienceGroupLabels[inferred.groupId]) {
        id = inferred.groupId;
        label = scienceGroupLabels[id];
      } else {
        id = 'science-unclassified';
        label = 'معلمو العلوم — بحاجة لتحديد التخصص';
      }
    }
    if (!groups.has(id)) groups.set(id, { id, label, teachers: [] });
    groups.get(id).teachers.push(teacher);
  });
  const order = [
    'science-physics','science-chemistry','science-biology','science-unclassified',
    'english','math','arabic','islamic','social','activities-life-skills','activities-it',
    'activities-sports','activities-arts','activities-music','activities','career',
    'school-systems','school-activities-specialist','learning-resources','psychological',
    'specialists','science-lab-tech','technical','unclassified'
  ];
  return [...groups.values()].sort((a,b) =>
    (order.indexOf(a.id) < 0 ? 99 : order.indexOf(a.id)) -
    (order.indexOf(b.id) < 0 ? 99 : order.indexOf(b.id)));
}
function stableSchoolTeacherId(name){let hash=2166136261;for(const char of normalizeTeacherDirectoryName(name)){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619);}return'school_'+(hash>>>0).toString(36);}
