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
  if (token.includes('مهارات') && token.includes('فردي')) return 'المهارات الفردية';
  if (token.includes('مهارات') && token.includes('حياتي')) return 'المهارات الحياتية';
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
  if (s.includes('مهارات') && s.includes('فردي')) return 'المهارات الفردية';
  if (s.includes('مهارات') && s.includes('حياتي')) return 'المهارات الحياتية';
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

function getMonitorSeatPolicyKey(stageId, date) {
  return String(stageId || '') + '|' + String(date || '');
}

function getRequiredMonitorCount(committee) {
  const key = getMonitorSeatPolicyKey(committee?.stageId || committee?.grade, committee?.date);
  return Number(state.monitorCountByStageDate?.[key]) === 1 ? 1 : 2;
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
          list.push({ ...ex, stageId: ex.stageId || stage.id, subject: ex.subject, subjKeys: ex.subjKeys || [ex.subject],
            requiredMonitorCount: getRequiredMonitorCount({ stageId: stage.id, date: ex.date }),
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
          stageId: ex.stageId || stage.id,
          requiredMonitorCount: getRequiredMonitorCount({ stageId: stage.id, date: ex.date }),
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
  // A normal Grade 12 assignment does not make a shared-roster teacher
  // permanently unavailable to Grades 9–11; only an explicit admin protection does.
  const protectedIds = new Set((state.grade12DedicatedTeacherIds || []).map(String));
  return source.filter(teacher =>
    !protectedIds.has(String(teacher.id)) && !isGrade12OnlyTeacher(teacher)
  );
}

function isTeacherAssignedToGrade12OnDate(teacherId, date) {
  return (Array.isArray(state.assignments) ? state.assignments : []).some(item =>
    isGrade12CommitteeRecord(item) && String(item.date || '') === String(date || '') &&
    (String(item.inv1?.id || '') === String(teacherId) || String(item.inv2?.id || '') === String(teacherId))
  );
}

function examDutyTimeRange(record) {
  if (!record || typeof record !== 'object') return null;
  const parse = value => {
    const match = /^(\\d{1,2}):(\\d{2})/.exec(String(value || '').trim());
    return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
  };
  const start = Number.isFinite(Number(record.startMin))
    ? Number(record.startMin) : parse(record.start);
  const end = Number.isFinite(Number(record.endMin))
    ? Number(record.endMin) : parse(record.end);
  return Number.isFinite(start) && Number.isFinite(end) && end > start
    ? { start, end } : null;
}

function examDutyTimesOverlap(a, b) {
  const left = examDutyTimeRange(a);
  const right = examDutyTimeRange(b);
  // Fail closed when either schedule has an unknown time range.
  return !left || !right || left.start < right.end && right.start < left.end;
}

function isCoreTeacherUnavailableOnDate(teacher, date, targetCommittee = null) {
  if (!teacher) return true;
  if (state.gradingReleasePolicy?.allowGrade12TeachersInCore !== true && isGrade12OnlyTeacher(teacher)) return true;
  const grade12Assignments = (Array.isArray(state.assignments) ? state.assignments : []).filter(item =>
    isGrade12CommitteeRecord(item) &&
    String(item.date || '') === String(date || '') &&
    (String(item.inv1?.id || '') === String(teacher.id) ||
      String(item.inv2?.id || '') === String(teacher.id))
  );
  if (!grade12Assignments.length) return false;
  // A shared-roster teacher may receive one core duty and one paid Grade 12
  // duty on the same date only when their periods do not overlap. Release and
  // standby planners omit targetCommittee and therefore keep the whole day clear.
  if (!targetCommittee || isGrade12CommitteeRecord(targetCommittee)) return true;
  return grade12Assignments.some(item => examDutyTimesOverlap(item, targetCommittee));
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
        endMin: Number(c.endMin) || 0,
        committees: [],
        stageIds: new Set(),
        stageLabels: new Map()
      });
    }
    const group = groups.get(key);
    const rowStartMin = Number(c.startMin);
    const rowEndMin = Number(c.endMin);
    if (Number.isFinite(rowStartMin) && (group.startMin === 0 || rowStartMin < group.startMin)) {
      group.startMin = rowStartMin;
    }
    if (Number.isFinite(rowEndMin) && rowEndMin > group.endMin) group.endMin = rowEndMin;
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
    stageLabels: Object.fromEntries(group.stageLabels),
    requiredStandby: Math.min(4, Math.max(2, Math.ceil(group.committees.length / 7)))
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
  const byDate = new Map();
  (committees || []).forEach(committee => {
    const date = String(committee.date || '');
    if (!byDate.has(date)) byDate.set(date, {
      date, committeeCount: 0, requiredSeats: 0, requiredStandby: 0, periods: []
    });
    const row = byDate.get(date);
    row.committeeCount++;
    row.requiredSeats += getRequiredMonitorCount(committee);
  });
  const details = [...byDate.values()].map(row => ({
    ...row,
    minimumTeachers: row.requiredSeats
  })).sort((a,b) => a.date.localeCompare(b.date));
  return details.reduce((best, row) => row.minimumTeachers > best.peak
    ? { peak: row.minimumTeachers, peakDate: row.date, details }
    : best, { peak: 0, peakDate: '', details });
}

function buildStandbyPlan(committees, teacherStats, releaseMap) {
  const groups = getStandbyPeriodGroups(committees || []);
  const floorMonitorConflict = ConstraintValidator.createFloorMonitorConflictChecker();
  const teacherById = new Map((teacherStats || []).filter(t => t && t.id).map(t => [String(t.id), t]));
  const assignedByDate = new Map();
  (committees || []).forEach(c => {
    if (!assignedByDate.has(c.date)) assignedByDate.set(c.date, new Set());
    [c.inv1?.id, c.inv2?.id].filter(Boolean).forEach(id => assignedByDate.get(c.date).add(String(id)));
  });
  const byPeriod = {}, byDate = {}, requirementByDate = {}, shortages = [];
  const subjectKeys = group => [...new Set(group.committees.flatMap(c =>
    (Array.isArray(c.subjKeys) && c.subjKeys.length ? c.subjKeys : [c.subject || ''])
      .map(normalizeTeacherExamSubject).filter(Boolean)))];
  const subjectGroups = group => new Set(group.committees.flatMap(c =>
    ConstraintValidator.getGradingGroupsForExam({
      subject: c.subject,
      subjKeys: Array.isArray(c.subjKeys) && c.subjKeys.length ? c.subjKeys : [c.subject || '']
    }).map(item => item.groupId)
  ));
  const standbyRank = (a,b) =>
    (Number(a.standbyDates?.length || 0) - Number(b.standbyDates?.length || 0)) ||
    (Number(a.standbyPeriods?.length || 0) - Number(b.standbyPeriods?.length || 0)) ||
    (Number(a.hours) || 0) - (Number(b.hours) || 0) ||
    ((a.daysSet?.size || 0) - (b.daysSet?.size || 0)) ||
    String(a.id).localeCompare(String(b.id));
  const periodStates = groups.map(group => {
    const assignedIds = assignedByDate.get(group.date) || new Set();
    const eligible = [...teacherById.values()].filter(t =>
      !assignedIds.has(String(t.id)) &&
      group.stageIds.some(stageId => teacherServesReleaseStage(t, stageId)) &&
      !ConstraintValidator.isExcused(t, group.date) &&
      !isCoreTeacherUnavailableOnDate(t, group.date) &&
      !ConstraintValidator.isGradingReleaseDay(t, group.date, releaseMap) &&
      !floorMonitorConflict(t, group)
    );
    const pinnedIds = [...new Set((state.standbyManualByPeriod?.[group.key] || []).map(String))];
    return { group, eligible, eligibleById: new Map(eligible.map(t => [String(t.id),t])), pinnedIds, chosen: [], issues: [] };
  });
  const statesByDate = new Map();
  periodStates.forEach(item => {
    if (!statesByDate.has(item.group.date)) statesByDate.set(item.group.date, []);
    statesByDate.get(item.group.date).push(item);
  });
  const usedStandbyByDate = new Map();
  statesByDate.forEach((dailyStates, date) => {
    const usedStandby = new Set();
    const pinnedOwnerByTeacher = new Map();
    dailyStates.forEach(item => item.pinnedIds.forEach(id => {
      if (!pinnedOwnerByTeacher.has(id)) pinnedOwnerByTeacher.set(id, item.group.key);
    }));
    dailyStates.sort((a,b) => {
      const aSlots = Math.max(0, a.group.requiredStandby - a.pinnedIds.length);
      const bSlots = Math.max(0, b.group.requiredStandby - b.pinnedIds.length);
      const aSlack = a.eligible.length - a.pinnedIds.length - aSlots;
      const bSlack = b.eligible.length - b.pinnedIds.length - bSlots;
      return aSlack - bSlack || a.group.startMin - b.group.startMin ||
        a.group.periodId.localeCompare(b.group.periodId);
    });
    dailyStates.forEach(periodState => {
      const { group, eligible, eligibleById, pinnedIds, chosen, issues } = periodState;
      const required = group.requiredStandby;
      const assignedIds = assignedByDate.get(group.date) || new Set();
      const remainingPinnedIds = pinnedIds.filter(id => !assignedIds.has(id));
      if (remainingPinnedIds.length > required) issues.push('عدد الاحتياط المثبت يدويًا المتبقي يتجاوز المطلوب لهذه الفترة');
      const assign = (teacher, pinned = false) => {
        chosen.push(teacher);
        usedStandby.add(String(teacher.id));
        if (!Array.isArray(teacher.standbyPeriods)) teacher.standbyPeriods = [];
        if (!teacher.standbyPeriods.includes(group.key)) teacher.standbyPeriods.push(group.key);
        if (!Array.isArray(teacher.standbyDates)) teacher.standbyDates = [];
        if (!teacher.standbyDates.includes(group.date)) teacher.standbyDates.push(group.date);
      };
      remainingPinnedIds.forEach(id => {
        const teacher = eligibleById.get(id);
        if (!teacher) {
          // A manually reserved teacher may be drawn into a missing monitor seat
          // by the allocator; do not report that deliberate draw as a broken pin.
          if (assignedIds.has(id)) return;
          issues.push('معلم الاحتياط المثبت غير متاح أو لديه تعارض: ' + (teacherById.get(id)?.name || id));
          return;
        }
        if (usedStandby.has(id) || chosen.some(item => String(item.id) === id)) {
          issues.push('المعلم مثبت احتياطًا في فترة أخرى من اليوم نفسه: ' + teacher.name);
          return;
        }
        assign(teacher, true);
      });
      const periodSubjects = subjectKeys(group);
      const periodSubjectGroups = subjectGroups(group);
      const teachesExam = teacher => {
        const normalizedSubject = normalizeTeacherExamSubject(teacher.subject);
        const teacherGroupId = getTeacherGradingReleaseGroupId(teacher);
        const directoryGroup = String(teacher.directoryGroup || '').trim();
        const isBroadScienceTeacher =
          ['science','science-unclassified'].includes(directoryGroup) ||
          ['العلوم','العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)'].includes(normalizedSubject);
        const periodHasScienceSubject = [...periodSubjectGroups].some(groupId =>
          String(groupId).startsWith('science-')
        );
        return periodSubjects.includes(normalizedSubject) ||
          periodSubjectGroups.has(teacherGroupId) ||
          (isBroadScienceTeacher && periodHasScienceSubject);
      };
      const remaining = Math.max(0, required - chosen.length);
      const candidates = eligible.filter(t =>
        !usedStandby.has(String(t.id)) &&
        !chosen.some(item => String(item.id) === String(t.id)) &&
        (!pinnedOwnerByTeacher.has(String(t.id)) || pinnedOwnerByTeacher.get(String(t.id)) === group.key)
      ).sort((a,b) => {
        const teachesExamA = teachesExam(a) ? 0 : 1;
        const teachesExamB = teachesExam(b) ? 0 : 1;
        return teachesExamA - teachesExamB || standbyRank(a,b);
      });
      candidates.slice(0, remaining).forEach(t => assign(t));
      const entry = {
        key: group.key, date: group.date, periodId: group.periodId, label: group.label, startMin: group.startMin,
        required, stageIds: group.stageIds.slice(), committeeCount: group.committees.length,
        teachers: chosen.map(t => ({ id:t.id, name:t.name, nat:t.nat, subject:t.subject })),
        stageAssignments: chosen.map(t => {
          const stageId = group.stageIds.find(id => teacherServesReleaseStage(t,id)) || group.stageIds[0] || '';
          return { stageId, stageLabel: group.stageLabels[stageId] || stageId,
            teacher: { id:t.id, name:t.name, nat:t.nat, subject:t.subject } };
        })
      };
      byPeriod[group.key] = entry;
      byDate[group.date] = byDate[group.date] || [];
      byDate[group.date].push(...entry.teachers);
      requirementByDate[group.date] = (requirementByDate[group.date] || 0) + required;
      if (issues.length || chosen.length < required) shortages.push({
        date:group.date, periodId:group.periodId, label:group.label,
        required, assigned:chosen.length, missing:Math.max(0,required-chosen.length), issues
      });
    });
    usedStandbyByDate.set(date, new Set(usedStandby));
  });
  const additionalByPeriod = {}, additionalByDate = {};
  statesByDate.forEach((dailyStates,date) => {
    const bounds = row => ({
      start: Math.min(...row.group.committees.map(c => Number(c.startMin)||0)),
      end: Math.max(...row.group.committees.map(c => Number(c.endMin)||0))
    });
    const overlaps = (left,right) => {
      const a=bounds(left), b=bounds(right);
      if (!a.start || !a.end || !b.start || !b.end) return true;
      return a.start < b.end && b.start < a.end;
    };
    const dateAdditional = new Map();
    const additionalUsed = new Set(usedStandbyByDate.get(date) || []);
    dailyStates.forEach(item => {
      const own = new Set(item.chosen.map(t=>String(t.id)));
      const overlapping = new Set(dailyStates.filter(other=>other!==item&&overlaps(other,item))
        .flatMap(other=>other.chosen.map(t=>String(t.id))));
      const extras = item.eligible.filter(t =>
        !own.has(String(t.id)) &&
        !overlapping.has(String(t.id)) &&
        !additionalUsed.has(String(t.id))
      ).sort(standbyRank).map(t=>({id:t.id,name:t.name,nat:t.nat,subject:t.subject}));
      extras.forEach(t => additionalUsed.add(String(t.id)));
      byPeriod[item.group.key].additionalTeachers = extras;
      additionalByPeriod[item.group.key] = extras;
      extras.forEach(t=>{
        const id=String(t.id);
        if(!dateAdditional.has(id)) dateAdditional.set(id,{...t,availablePeriods:[]});
        dateAdditional.get(id).availablePeriods.push({key:item.group.key,periodId:item.group.periodId,label:item.group.label});
      });
    });
    additionalByDate[date]=[...dateAdditional.values()];
  });
  return {
    byPeriod, byDate, requirementByDate, shortages, additionalByPeriod, additionalByDate,
    // Keep strict completeness separate from operational acceptability. A numeric
    // reserve shortage (including zero available) is a warning, not a committee
    // allocation blocker; invalid or conflicting manual reserve pins remain blocking.
    ok: shortages.length === 0,
    acceptable: shortages.every(item => !(item.issues || []).length)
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
  if (explicit) return explicit.groupId === 'science-environmental' ? 'science-biology' : explicit.groupId;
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
    'science-physics','science-chemistry','science-biology','science-environmental',
    'social','math','english','arabic','islamic',
    'activities-life-skills','activities-individual-skills','activities-it','activities-sports','activities-arts','activities-music'
  ]);
  if (knownGroups.has(directoryGroup)) return directoryGroup === 'science-environmental' ? 'science-biology' : directoryGroup;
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

// Correction-release matching has its own subject-family keys. It must not
// reuse invigilation exclusions: environmental science belongs to the biology
// correction-release group even though invigilators from science cannot monitor it.
function getTeacherGradingReleaseSubjectKeys(teacherObj) {
  const groupId = getTeacherGradingReleaseGroupId(teacherObj);
  if (groupId === 'science-physics') return ['العلوم', 'الفيزياء'];
  if (groupId === 'science-chemistry') return ['العلوم', 'الكيمياء'];
  if (groupId === 'science-biology') return ['العلوم', 'الأحياء', 'العلوم البيئية'];
  return ConstraintValidator.getBlockedKeys(teacherObj?.subject, teacherObj?.directoryGroup);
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
// School correction releases may be scheduled only on working days (Sunday–Thursday).
// Offset counts complete working days strictly after the exam and before the release date.
function getSchoolWorkingDayOffset(examDate, releaseDate) {
  const parse = value => {
    const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(String(value || '').trim().replace(/-/g, '/'));
    if (!match) return null;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const stamp = Date.UTC(year, month - 1, day);
    const parsed = new Date(stamp);
    return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day ? stamp : null;
  };
  const start = parse(examDate);
  const end = parse(releaseDate);
  if (start === null || end === null || end <= start) return null;
  const endDay = new Date(end).getUTCDay();
  if (endDay === 5 || endDay === 6) return null;
  // Count only complete working days strictly between the exam and release.
  // The release date itself must be the next working day after the required wait.
  let offset = 0;
  for (let stamp = start + 86400000; stamp < end; stamp += 86400000) {
    const weekday = new Date(stamp).getUTCDay();
    if (weekday >= 0 && weekday <= 4) offset++;
  }
  return offset;
}

function getSchoolWorkingDayDate(examDate, offset = 3) {
  const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(String(examDate || '').trim().replace(/-/g, '/'));
  if (!match || !Number.isInteger(Number(offset)) || Number(offset) < 1 || Number(offset) > 30) return '';
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const start = Date.UTC(year, month - 1, day);
  const parsed = new Date(start);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day) return '';
  let completedDays = 0;
  for (let stamp = start + 86400000; ; stamp += 86400000) {
    const weekday = new Date(stamp).getUTCDay();
    if (weekday >= 0 && weekday <= 4) {
      if (completedDays === Number(offset)) {
        const result = new Date(stamp);
        return [result.getUTCFullYear(), String(result.getUTCMonth() + 1).padStart(2, '0'),
          String(result.getUTCDate()).padStart(2, '0')].join('-');
      }
      completedDays++;
    }
  }
  return '';
}

function getCorrectionReleasePolicy(stageId, groupId, subjectMatchKeys, scheduleSource = state.examSchedule) {
  const stage = String(stageId || '').trim();
  const keys = [...new Set((Array.isArray(subjectMatchKeys) ? subjectMatchKeys : [])
    .map(value => normalizeTeacherExamSubject(value).replace(/\s+/g, ' ').trim())
    .filter(Boolean))];
  const noRelease = (reason) => ({ mode: 'fixed-none', reason });
  if (groupId === 'activities-arts') return noRelease('الفنون التشكيلية لا تُفرّغ للتصحيح');
  if (groupId === 'activities-it') return noRelease('تقنية المعلومات لا تُفرّغ للتصحيح');
  if (groupId === 'science-biology' && stage === 'grade11') {
    return noRelease('معلمو الأحياء لا يُفرّغون للصف الحادي عشر');
  }
  const protectedSocialSubjects = new Set(['التاريخ', 'الجغرافيا', 'الجغرافيا الاقتصادية', 'الحضارة الإسلامية']);
  if (groupId === 'social' && keys.some(value => protectedSocialSubjects.has(value))) {
    return noRelease('التاريخ والجغرافيا لا يُفرّغان للتصحيح');
  }
  if (groupId === 'science-biology' && ['grade9', 'grade10'].includes(stage) &&
      keys.some(value => value === 'الأحياء' || value === 'العلوم البيئية')) {
    const chemistryExam = (Array.isArray(scheduleSource) ? scheduleSource : []).find(exam => {
      if (String(exam?.stageId || '') !== stage) return false;
      const chemistryKeys = [
        ...(Array.isArray(exam?.subjKeys) ? exam.subjKeys : []),
        exam?.subject || ''
      ].map(value => normalizeTeacherExamSubject(value));
      return chemistryKeys.includes('الكيمياء');
    });
    const chemistryDate = String(chemistryExam?.date || '').trim().replace(/-/g, '/');
    return {
      mode: 'fixed-release',
      date: chemistryDate,
      reason: chemistryDate
        ? 'يُفرّغ معلمو الأحياء للصفين التاسع والعاشر في يوم اختبار الكيمياء للمرحلة نفسها'
        : 'لم يُعثر على تاريخ اختبار الكيمياء لهذه المرحلة'
    };
  }
  return { mode: 'manual', reason: '' };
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


function isExamCrossScienceFallbackCandidate(teacher, committee) {
  const subject = normalizeTeacherExamSubject(teacher?.subject);
  const explicit = getTeacherDirectorySubjectClassification(subject);
  const group = explicit?.groupId || String(teacher?.directoryGroup || '').trim();
  const ownByGroup = {
    'science-physics': 'الفيزياء',
    'science-chemistry': 'الكيمياء',
    'science-biology': 'الأحياء'
  };
  const ownSubject = ownByGroup[group] || subject;
  if (!['science-physics','science-chemistry','science-biology'].includes(group) ||
      !['الفيزياء','الكيمياء','الأحياء'].includes(ownSubject)) return false;
  const committeeKeys = (Array.isArray(committee?.subjKeys) && committee.subjKeys.length
    ? committee.subjKeys : [committee?.subject || '']).map(normalizeTeacherExamSubject);
  const crossScienceKeys = ['الفيزياء','الكيمياء','الأحياء'];
  return committeeKeys.some(key => crossScienceKeys.includes(key) && key !== ownSubject) &&
    !committeeKeys.includes(ownSubject) &&
    !committeeKeys.includes('العلوم البيئية');
}

const ConstraintValidator = {
  getBlockedKeys(subject, directoryGroup) {
    const normalizedSubject = normalizeTeacherExamSubject(subject);
    const explicit = getTeacherDirectorySubjectClassification(normalizedSubject);
    const group = explicit?.groupId || String(directoryGroup || '').trim();
    const normalizedSubjectToken = normalizeArabicExamToken(subject);
    const isMathTeacher = group === 'math' || normalizedSubjectToken.includes('رياضيات');
    const scienceKeys = ['العلوم','الفيزياء','الكيمياء','الأحياء','العلوم البيئية'];
    const scienceSubjectByGroup = {
      'science-physics': 'الفيزياء',
      'science-chemistry': 'الكيمياء',
      'science-biology': 'الأحياء',
      'science-environmental': 'العلوم البيئية'
    };
    const scienceGroups = new Set([
      'science','science-unclassified','science-environmental',
      'science-physics','science-chemistry','science-biology'
    ]);
    const ownScienceSubject = scienceSubjectByGroup[group] ||
      (scienceKeys.slice(1).includes(normalizedSubject) ? normalizedSubject : '');
    const isBroadScienceTeacher = ['science','science-unclassified'].includes(group) ||
      normalizedSubject === 'العلوم' ||
      normalizedSubject === 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)';
    // Named physics/chemistry/biology teachers may cross-cover the other two
    // named subjects, but never their own subject or Environmental Science.
    // Environmental-science teachers may cover the other named sciences, but
    // not their own subject; broad/unclassified science teachers remain excluded.
    const isNamedCrossScienceTeacher = ['science-physics','science-chemistry','science-biology'].includes(group) && !!ownScienceSubject;
    const isScienceTeacher = scienceGroups.has(group) || isBroadScienceTeacher || !!ownScienceSubject;
    const isEnvironmentalScienceTeacher = group === 'science-environmental';
    const scienceBlockedKeys = !isScienceTeacher ? null
      : isNamedCrossScienceTeacher
        ? ['العلوم', ownScienceSubject, 'العلوم البيئية']
        : isEnvironmentalScienceTeacher
          ? ['العلوم', 'العلوم البيئية']
          : scienceKeys;
    const custom = state.distributionPolicy?.subjectCompatibility?.[group];
    if (custom && Array.isArray(custom.blockedSubjects)) {
      const customKeys = custom.blockedSubjects.map(value => normalizeTeacherExamSubject(value));
      return isScienceTeacher ? [...new Set([...customKeys, ...scienceBlockedKeys])] : customKeys;
    }
    if (isScienceTeacher) return scienceBlockedKeys;
    if (['specialists','career','school-systems','school-activities-specialist','learning-resources','psychological','technical','science-lab-tech','activities-individual-skills'].includes(group) ||
        normalizedSubject === 'المهارات الفردية') return [];
    if (group === 'social' || normalizedSubject === 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)' || normalizedSubject === 'الدراسات الاجتماعية') return ['الدراسات الاجتماعية','هذا وطني','التاريخ','الحضارة الإسلامية','الجغرافيا','الجغرافيا الاقتصادية'];
    // Every math designation is excluded from every mathematics exam level,
    // including generic, basic, advanced, general and legacy title variants.
    if (isMathTeacher) return ['الرياضيات','الرياضيات الأساسية','الرياضيات المتقدمة','الرياضيات العامة'];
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
  createFloorMonitorConflictChecker(scheduleRecords) {
    const records = Array.isArray(scheduleRecords)
      ? scheduleRecords
      : (typeof getActiveCommittees === 'function' ? getActiveCommittees() : []);
    const periodRanges = new Map();
    const dateKey = value => String(value || '').slice(0, 10).replace(/-/g, '/');
    const periodId = record => String(
      record?.periodId ?? record?.periodNumber ?? record?.period ?? ''
    ).trim();
    const rangeFor = record => {
      const start = record?.startMin != null
        ? Number(record.startMin)
        : (typeof scheduleTimeMinutes === 'function' ? scheduleTimeMinutes(record?.start) : NaN);
      const end = record?.endMin != null
        ? Number(record.endMin)
        : (typeof scheduleTimeMinutes === 'function' ? scheduleTimeMinutes(record?.end) : NaN);
      return Number.isFinite(start) && Number.isFinite(end) && end > start
        ? { start, end }
        : null;
    };
    records.forEach(record => {
      const date = dateKey(record?.date);
      const id = periodId(record);
      const range = rangeFor(record);
      if (!date || !id || !range) return;
      const key = date + '|' + id;
      if (!periodRanges.has(key)) periodRanges.set(key, []);
      const ranges = periodRanges.get(key);
      if (!ranges.some(item => item.start === range.start && item.end === range.end)) ranges.push(range);
    });

    const floorDutiesByTeacherDate = new Map();
    (Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : []).forEach(item => {
      const id = String(item?.teacherId || '');
      const date = dateKey(item?.date);
      const period = String(item?.periodId || '').trim();
      if (!id || !date || !period) return;
      const key = id + '|' + date;
      if (!floorDutiesByTeacherDate.has(key)) floorDutiesByTeacherDate.set(key, []);
      floorDutiesByTeacherDate.get(key).push({
        periodId: period,
        ranges: periodRanges.get(date + '|' + period) || []
      });
    });

    return function (teacherObj, committee) {
      const id = String(teacherObj?.id || '');
      const date = dateKey(committee?.date);
      if (!id || !date) return false;
      const duties = floorDutiesByTeacherDate.get(id + '|' + date);
      if (!duties?.length) return false;
      const candidatePeriod = periodId(committee);
      const candidateRange = rangeFor(committee);
      return duties.some(duty => {
        if (candidatePeriod && duty.periodId === candidatePeriod) return true;
        // Fail closed when persisted floor duty timing cannot be reconstructed.
        if (!candidateRange || !duty.ranges.length) return true;
        return duty.ranges.some(range =>
          candidateRange.start < range.end && range.start < candidateRange.end
        );
      });
    };
  },
  isFloorMonitorConflict(teacherObj, committee) {
    return this.createFloorMonitorConflictChecker()(teacherObj, committee);
  },
  isGradingReleaseDay(teacherObj, date, releaseMap) {
    const groupId = getTeacherGradingReleaseGroupId(teacherObj);
    const dayTokens = releaseMap && releaseMap[date];
    if (!groupId || !dayTokens || !(dayTokens instanceof Set)) return false;
    const teacherKeys = getTeacherGradingReleaseSubjectKeys(teacherObj)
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
  buildReleaseMap(committees, teacherRoster, options = {}) {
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
    const validExamDate = value => {
      const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(String(value || '').trim());
      if (!match) return false;
      const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
      const parsed = new Date(Date.UTC(year, month - 1, day));
      return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 &&
        parsed.getUTCDate() === day;
    };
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
          const policySchedule = [...examRows.values()].map(row => row.exam || row.records[0]).filter(Boolean);
          const policy = getCorrectionReleasePolicy(event.stageId, group.groupId, subjectMatchKeys, policySchedule);
          const decisionStatus = policy.mode === 'fixed-none' ? 'none'
            : (policy.mode === 'fixed-release' ? 'release'
              : (decision?.status === 'release' || decision?.status === 'none' ? decision.status : 'pending'));
          const selectedDate = policy.mode === 'fixed-release'
            ? String(policy.date || '')
            : (decisionStatus === 'release' ? String(decision.date || '').trim().replace(/-/g, '/') : '');
          const workingDayOffset = policy.mode === 'manual'
            ? getSchoolWorkingDayOffset(event.examDate, selectedDate) : null;
          const dateIsValid = decisionStatus !== 'release' || validExamDate(selectedDate);
          const teacherCount = roster.filter(teacher => {
            if (getTeacherGradingReleaseGroupId(teacher) !== group.groupId) return false;
            if (!teacherServesReleaseStage(teacher, event.stageId)) return false;
            const blockedKeys = getTeacherGradingReleaseSubjectKeys(teacher).map(normalizeKey);
            return subjectMatchKeys.some(matchKey => blockedKeys.includes(matchKey));
          }).length;

          let status = decisionStatus;
          let statusLabel = 'لم يحدد المدير قرار التفريغ';
          let releaseDateLabel = '—';
          if (policy.mode === 'fixed-none') {
            status = 'none';
            statusLabel = 'لا تفريغ — سياسة ثابتة: ' + policy.reason;
          } else if (decisionStatus === 'none') {
            statusLabel = 'لا تفريغ — حسب قرار المدير';
          } else if (decisionStatus === 'release' && dateIsValid) {
            status = 'released';
            statusLabel = policy.mode === 'fixed-release'
              ? policy.reason
              : 'تفريغ معتمد في التاريخ الذي حدده المدير';
            releaseDateLabel = selectedDate;
            subjectMatchKeys.forEach(matchKey => addToken(selectedDate, group.groupId, event.stageId, matchKey));
          } else if (decisionStatus === 'release') {
            status = 'invalid';
            statusLabel = policy.mode === 'fixed-release'
              ? policy.reason
              : 'تاريخ التفريغ المحدد غير صالح؛ اختر تاريخاً تقويمياً صحيحاً';
            unresolved.push({
              key, groupId: group.groupId, stageId: event.stageId, examId: event.examId,
              date: event.examDate, selectedDate,
              minimumReleaseDate: '',
              groupLabel: group.groupLabel, reason: statusLabel
            });
          }

          const examDateLabel = (event.examDay ? event.examDay + ' ' : '') + event.examDate;
          const recommendedReleaseDate = '';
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
            recommendedReleaseDate,
            releaseDate: status === 'released' ? selectedDate : null,
            savedReleaseDate: decisionStatus === 'release' ? selectedDate : '',
            releaseDateLabel,
            teacherCount,
            status,
            statusLabel,
            policyLocked: policy.mode !== 'manual',
            policyReason: policy.reason || ''
          });
        });
      });
    });


    // Recommend correction-release dates against the real 9–11 committee and
    // standby demand. This is advisory only: releaseMap above still reflects
    // the General Admin's saved decisions and is never silently overwritten.
    const hasManualStandbyPins = Object.values(state.standbyManualByPeriod || {})
      .some(ids => Array.isArray(ids) && ids.length > 0);
    const hasManualCommitteeLocks = Object.keys(state.lockedCommittees || {}).length > 0;
    // Release dates are an explicit General Admin decision. The engine may
    // validate dates and expose the earliest permissible date as a blank/default
    // aid, but it must never optimize or choose a delayed release date.
    const mayOptimizeRecommendations = false;

    if (mayOptimizeRecommendations) {
      const manualRows = scheduleRows.filter(row => {
        if (row.policyLocked || !validExamDate(row.examDate) || Number(row.teacherCount || 0) <= 0) return false;
        const saved = decisions[String(row.key)];
        return saved?.status !== 'none';
      });
      const fixedRows = scheduleRows.filter(row =>
        row.policyLocked && row.status === 'released' && validExamDate(row.releaseDate)
      );
      const offsets = new Map(manualRows.map(row => [String(row.key), 3]));
      const workingDate = (row, offset) =>
        getSchoolWorkingDayDate(row.examDate, offset).replace(/-/g, '/');

      const buildRecommendationMap = plan => {
        const map = {};
        const add = (date, row) => {
          if (!date) return;
          if (!map[date]) map[date] = new Set();
          (row.subjectMatchKeys || []).forEach(subjectKey => {
            const normalized = normalizeKey(subjectKey);
            if (normalized) map[date].add('__release__:' + row.groupId + '|' + row.stageId + '|' + normalized);
          });
        };
        fixedRows.forEach(row => add(row.releaseDate, row));
        manualRows.forEach(row => add(workingDate(row, plan.get(String(row.key)) || 3), row));
        return map;
      };

      const evaluateRecommendationMap = (map, plan) => {
        const releaseTeacherIdsByDate = new Map();
        const recordReleaseLoad = (row, date) => {
          if (!date) return;
          if (!releaseTeacherIdsByDate.has(date)) releaseTeacherIdsByDate.set(date, new Set());
          const releasedIds = releaseTeacherIdsByDate.get(date);
          roster.forEach(teacher => {
            if (getTeacherGradingReleaseGroupId(teacher) !== row.groupId ||
                !teacherServesReleaseStage(teacher, row.stageId)) return;
            const teacherKeys = getTeacherGradingReleaseSubjectKeys(teacher).map(normalizeKey);
            if ((row.subjectMatchKeys || []).some(subjectKey => teacherKeys.includes(normalizeKey(subjectKey)))) {
              releasedIds.add(String(teacher.id));
            }
          });
        };
        fixedRows.forEach(row => recordReleaseLoad(row, row.releaseDate));
        manualRows.forEach(row => recordReleaseLoad(row, workingDate(row, plan.get(String(row.key)) || 3)));
        const releaseLoadValues = [...releaseTeacherIdsByDate.values()].map(ids => ids.size);
        const correctionLoadBalance = releaseLoadValues.reduce((sum, count) => sum + count * count, 0);
        const maximumCorrectionLoad = releaseLoadValues.length ? Math.max(...releaseLoadValues) : 0;

        const workingCommittees = source.map(item => ({ ...item, inv1: null, inv2: null }));
        const statById = new Map(roster.map(teacher => [String(teacher.id), {
          ...teacher,
          hours: 0,
          daysSet: new Set(),
          maxDayIdx: -1,
          afternoonCount: 0,
          standbyDates: [],
          standbyPeriods: [],
          slots: []
        }]));
        let missingMonitors = 0;

        const examDates = [...new Set(workingCommittees.map(item => String(item.date || '')))]
          .filter(Boolean).sort();
        const dayIndex = new Map(examDates.map((date, index) => [date, index]));

        for (const date of examDates) {
          const dayCommittees = workingCommittees.filter(item => String(item.date || '') === date);
          const eligibleByCommittee = dayCommittees.map(committee =>
            roster.filter(teacher =>
              teacherServesReleaseStage(teacher, committee.stageId || committee.grade) &&
              !isCoreTeacherUnavailableOnDate(teacher, date) &&
              !ConstraintValidator.isExcused(teacher, date) &&
              !ConstraintValidator.isSubjectConflict(teacher, committee) &&
              !ConstraintValidator.isGradingReleaseDay(teacher, date, map)
            )
          );

          // Maximum bipartite matching: one person can occupy only one seat
          // on a date; each committee contributes the configured one or two seats.
          const seats = dayCommittees.flatMap((committee, committeeIndex) =>
            Array.from({ length: getRequiredMonitorCount(committee) }, (_, roleIndex) => ({
              committeeIndex, role: roleIndex + 1
            }))
          );
          const seatCount = seats.length;
          const seatOwner = Array(seatCount).fill(-1);
          const teacherSeat = Array(roster.length).fill(-1);
          const eligibleIdSets = eligibleByCommittee.map(list =>
            new Set(list.map(item => String(item.id)))
          );
          const eligibleMatrix = roster.map(teacher =>
            eligibleIdSets.map(ids => ids.has(String(teacher.id)))
          );
          const order = roster.map((teacher, index) => index).sort((a, b) =>
            eligibleMatrix[a].filter(Boolean).length - eligibleMatrix[b].filter(Boolean).length ||
            String(roster[a].id).localeCompare(String(roster[b].id))
          );
          const augment = (teacherIndex, seenSeats) => {
            for (let seat = 0; seat < seatCount; seat++) {
              const committeeIndex = seats[seat].committeeIndex;
              if (!eligibleMatrix[teacherIndex][committeeIndex] || seenSeats.has(seat)) continue;
              seenSeats.add(seat);
              const currentOwner = seatOwner[seat];
              if (currentOwner < 0 || augment(currentOwner, seenSeats)) {
                seatOwner[seat] = teacherIndex;
                teacherSeat[teacherIndex] = seat;
                return true;
              }
            }
            return false;
          };
          let matched = 0;
          order.forEach(index => {
            // An earlier augmenting path may already have assigned this teacher.
            // Never start a second root search for an already-matched teacher.
            if (teacherSeat[index] >= 0) return;
            if (augment(index, new Set())) matched++;
          });
          missingMonitors += Math.max(0, seatCount - matched);

          seatOwner.forEach((teacherIndex, seat) => {
            if (teacherIndex < 0) return;
            const committeeIndex = seats[seat].committeeIndex;
            const committee = dayCommittees[committeeIndex];
            const originalIndex = workingCommittees.findIndex(item => item.uid === committee.uid);
            const teacher = roster[teacherIndex];
            const assignment = { id: teacher.id, name: teacher.name, nat: teacher.nat, subject: teacher.subject };
            if (seats[seat].role === 1) workingCommittees[originalIndex].inv1 = assignment;
            else workingCommittees[originalIndex].inv2 = assignment;

            const stats = statById.get(String(teacher.id));
            if (stats) {
              stats.hours += Number(committee.hours) || 0;
              stats.daysSet.add(date);
              stats.maxDayIdx = Math.max(stats.maxDayIdx, dayIndex.get(date) ?? -1);
              if ((Number(committee.startMin) || 0) >= 600) stats.afternoonCount++;
              stats.slots.push(workingCommittees[originalIndex]);
            }
          });
        }

        const standby = buildStandbyPlan(workingCommittees, [...statById.values()], map);
        const standbyMissing = (standby.shortages || []).reduce((sum, item) =>
          sum + Math.max(0, Number(item.missing) || 0), 0);
        const standbyIssues = (standby.shortages || []).reduce((sum, item) =>
          sum + (Array.isArray(item.issues) ? item.issues.length : 0), 0);
        return {
          score: missingMonitors * 1000000 + standbyMissing * 10000 + standbyIssues * 1000,
          correctionLoadBalance,
          maximumCorrectionLoad,
          missingMonitors,
          standbyMissing,
          standbyIssues
        };
      };

      let current = evaluateRecommendationMap(buildRecommendationMap(offsets), offsets);
      const isBetterPlan = (candidate, baseline) =>
        candidate.score < baseline.score ||
        (candidate.score === baseline.score &&
          (candidate.correctionLoadBalance < baseline.correctionLoadBalance ||
            (candidate.correctionLoadBalance === baseline.correctionLoadBalance &&
              candidate.maximumCorrectionLoad < baseline.maximumCorrectionLoad)));
      // Run two bounded sweeps over every subject row. Each row may choose its
      // best alternate day in each sweep; this keeps the search responsive
      // without limiting improvements to only two subjects in the whole school.
      const maximumSweeps = 2;
      for (let sweep = 0; sweep < maximumSweeps; sweep++) {
        let changed = false;
        for (const row of manualRows) {
          const key = String(row.key);
          const currentOffset = offsets.get(key) || 3;
          let best = null;
          for (const candidateOffset of [4, 5, 6, 7, 8, 9, 10]) {
            if (candidateOffset === currentOffset) continue;
            const candidateOffsets = new Map(offsets);
            candidateOffsets.set(key, candidateOffset);
            const metrics = evaluateRecommendationMap(buildRecommendationMap(candidateOffsets), candidateOffsets);
            const preference = candidateOffset - 4;
            if (isBetterPlan(metrics, current) &&
                (!best || isBetterPlan(metrics, best.metrics) ||
                  (!isBetterPlan(best.metrics, metrics) && preference < best.preference))) {
              best = { candidateOffset, metrics, preference };
            }
          }
          if (!best) continue;
          offsets.set(key, best.candidateOffset);
          current = best.metrics;
          changed = true;
        }
        if (!changed) break;
      }

      manualRows.forEach(row => {
        const offset = offsets.get(String(row.key)) || 3;
        const date = workingDate(row, offset);
        row.recommendedReleaseOffset = offset;
        row.recommendedReleaseDate = date;
        row.recommendationReason = offset === 3
          ? 'الموعد الأساسي بعد ثلاثة أيام عمل'
          : 'اقتراح ترحيل التفريغ إلى ما بعد اكتمال ' + offset +
            ' أيام عمل لتأمين التغطية؛ التاريخ المقترح ' + date + '، ويعتمده مدير النظام يدوياً.';
        if (current.score > 0) {
          row.recommendationWarning = 'بقي نقص تقديري بعد اختبار أفضل المواعيد: ' +
            current.missingMonitors + ' مقعد مراقبة و' + current.standbyMissing + ' احتياط.';
        }
      });
    } else {
      // No automatic date, offset, or recommendation: the General Admin alone
      // chooses whether to release and the exact calendar date for every subject.
      scheduleRows.forEach(row => {
        row.recommendedReleaseOffset = null;
        row.recommendedReleaseDate = '';
        row.recommendationReason = 'يحدد مدير النظام قرار التفريغ وتاريخه يدوياً.';
      });
    }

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
    const missingSecondSeats = [];
    const externalMonitorIds = new Set();
    const floorMonitorConflict = this.createFloorMonitorConflictChecker();
    const directoryTeacherIds = new Set([...(state.teachers?.omani || []), ...(state.teachers?.expat || [])]
      .map(teacher => String(teacher?.id || '')).filter(Boolean));

    committees.forEach(c => {
      const requiredMonitorCount = getRequiredMonitorCount(c);
      if (!c.inv1) {
        violations.push(`نقص المراقب الأول في ${c.committeeLabel} (${c.subject})`);
        return;
      }
      if (requiredMonitorCount === 2 && !c.inv2) {
        missingSecondSeats.push({ uid: c.uid, committeeLabel: c.committeeLabel, subject: c.subject, date: c.date });
        warnings.push(`اللجنة تحتاج المراقب الثاني حسب إعداد ${c.date}: ${c.committeeLabel} (${c.subject})`);
      } else if (requiredMonitorCount === 1 && c.inv2) {
        violations.push(`يوجد مراقب ثانٍ غير مطلوب وفق إعداد المقعد الواحد: ${c.committeeLabel} يوم ${c.date}`);
      }
      [c.inv1, c.inv2].filter(inv => inv?.externalManual === true).forEach(inv => {
        const validExternal = typeof inv.id === 'string' &&
          /^external:[A-Za-z0-9:_-]{1,180}$/.test(inv.id) &&
          typeof inv.name === 'string' && inv.name.trim().length > 0 && inv.name.length <= 160 && inv.externalScope === 'committee-seat' && !directoryTeacherIds.has(inv.id);
        if (!validExternal) violations.push('بيانات المراقب الخارجي غير صالحة في ' + c.committeeLabel);
        else if (externalMonitorIds.has(inv.id)) violations.push('معرّف المراقب الخارجي مستخدم أكثر من مرة: ' + inv.name);
        else externalMonitorIds.add(inv.id);
      });
      if (c.inv2 && c.inv1.id === c.inv2.id) {
        violations.push(`تكرار نفس المعلم في ${c.committeeLabel}`);
      }
      const inv1HasKnownNationality = ['عماني', 'وافد'].includes(c.inv1.nat) && c.inv1.nationalityNeedsReview !== true;
      const inv2HasKnownNationality = !!c.inv2 && ['عماني', 'وافد'].includes(c.inv2.nat) && c.inv2.nationalityNeedsReview !== true;
      const isMixedNationality = inv1HasKnownNationality && inv2HasKnownNationality && c.inv1.nat !== c.inv2.nat;
      if (requiredMonitorCount === 2 && c.inv2 && inv1HasKnownNationality && inv2HasKnownNationality && c.inv1.nat === c.inv2.nat) {
        const roster = [...state.teachers.omani, ...state.teachers.expat];
        const eligibleCandidates = roster.filter(t =>
          t.id !== c.inv1.id && t.id !== c.inv2.id &&
          ['عماني', 'وافد'].includes(t.nat) &&
          t.nationalityNeedsReview !== true && t.classificationNeedsReview !== true &&
          t.subject && !String(t.subject).includes('يلزم تحديد التخصص') &&
          teacherServesReleaseStage(t, c.stageId || c.grade) &&
          !isCoreTeacherUnavailableOnDate(t, c.date) &&
          !this.isExcused(t, c.date) && !this.isSubjectConflict(t, c) &&
          !this.isGradingReleaseDay(t, c.date, releaseMap) &&
          !floorMonitorConflict(t, c) &&
          !committees.some(other => other.uid !== c.uid && other.date === c.date &&
            (other.inv1?.id === t.id || other.inv2?.id === t.id))
        );
        // Match allocation: ordinary eligible staff first; named science
        // cross-cover is considered only when no ordinary candidate is available.
        const ordinaryCandidates = eligibleCandidates.filter(t => !isExamCrossScienceFallbackCandidate(t, c));
        const candidatePool = ordinaryCandidates.length ? ordinaryCandidates : eligibleCandidates;
        const oppositeCandidates = candidatePool.filter(t => t.nat !== c.inv1.nat);
        if (oppositeCandidates.length && !state.lockedCommittees[c.uid]) {
          // Include date and candidate names so repeated committee labels on different
          // exam dates remain distinguishable during audit and in the admin warning.
          warnings.push(`اللجنة غير مختلطة رغم وجود مراقب مؤهل من الفئة المقابلة؛ ${c.committeeLabel} — ${c.date}: ${oppositeCandidates.map(t => t.name).join('، ')}`);
        } else {
          warnings.push(`اللجنة غير مختلطة لعدم توفر مراقب مؤهل من الفئة المقابلة أو لكونها مقفلة: ${c.committeeLabel}`);
        }
      } else if (requiredMonitorCount === 2 && c.inv2 && !isMixedNationality) {
        // Unconfirmed nationality is not treated as a different category and
        // must not block a teacher from receiving a fair monitoring assignment.
        warnings.push(`تحتاج جنسية أحد مراقبي اللجنة إلى تأكيد قبل اعتماد اختلاطها: ${c.committeeLabel}`);
      }
      [c.inv1, c.inv2].filter(Boolean).filter(inv => inv.externalManual !== true).forEach(inv => {
        if (options.enforceCoreScope === true) {
          if (!teacherServesReleaseStage(inv, c.stageId || c.grade)) {
            violations.push('المعلم ' + inv.name + ' غير مرتبط بالمرحلة ' + (c.grade || c.stageId) + '.');
          }
          if (isCoreTeacherUnavailableOnDate(inv, c.date, c)) {
            violations.push('المعلم ' + inv.name + ' مخصص للثاني عشر أو مكلف فيه في اليوم نفسه.');
          }
        }
        if (!['عماني', 'وافد'].includes(inv.nat) || inv.nationalityNeedsReview === true) {
          requiresReview.push(`تأكيد جنسية ${inv.name} في ${c.committeeLabel}`);
        }
        const hasExplicitSubjectClassification = !!getTeacherDirectorySubjectClassification(inv.subject);
        if ((inv.classificationNeedsReview === true && !hasExplicitSubjectClassification) ||
            !inv.subject || String(inv.subject).includes('غير محدد') ||
            String(inv.subject).includes('يلزم تحديد التخصص')) {
          requiresReview.push(`تأكيد تخصص ${inv.name} في ${c.committeeLabel}`);
        }
        if (this.isSubjectConflict(inv, c)) violations.push(`تعارض تخصص (${inv.name}) في ${c.committeeLabel}`);
        if (this.isExcused(inv, c.date)) violations.push(`تعارض استثناء (${inv.name}) يوم ${c.date}`);
        if (this.isGradingReleaseDay(inv, c.date, releaseMap)) violations.push(`ممنوع تكليف ${inv.name} بالمراقبة في يوم تصحيح مادته: ${c.date}`);
        if (floorMonitorConflict(inv, c)) violations.push(`تعارض زمني بين تكليف مراقب الدور ومراقبة اللجنة للمعلم ${inv.name} يوم ${c.date}`);
        const key = `${inv.id}|${c.date}`;
        if (!byTeacherDate[key]) byTeacherDate[key] = [];
        byTeacherDate[key].push(c);
      });
    });

    Object.entries(byTeacherDate).forEach(([teacherDate, list]) => {
      if (list.length <= 1) return;
      const grade12Duties = list.filter(isGrade12CommitteeRecord);
      const coreDuties = list.filter(item => !isGrade12CommitteeRecord(item));
      const oneCorePlusOnePaid = grade12Duties.length === 1 && coreDuties.length === 1 &&
        !examDutyTimesOverlap(grade12Duties[0], coreDuties[0]);
      if (!oneCorePlusOnePaid) {
        violations.push(`ممنوع تكليف المعلم بأكثر من لجنة في اليوم نفسه: ${list[0].date}`);
      }
    });

    // Grade 12 is a paid one-off duty: each directory teacher may receive
    // at most one Grade 12 committee assignment across the entire exam period.
    const grade12ByTeacher = new Map();
    committees.filter(isGrade12CommitteeRecord).forEach(committee => {
      [committee.inv1, committee.inv2].filter(inv => inv && inv.externalManual !== true).forEach(inv => {
        const id = String(inv.id || '');
        if (!id) return;
        if (!grade12ByTeacher.has(id)) grade12ByTeacher.set(id, new Set());
        grade12ByTeacher.get(id).add(String(committee.uid));
      });
    });
    grade12ByTeacher.forEach((committeeIds, teacherId) => {
      if (committeeIds.size > 1) {
        const teacher = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])]
          .find(item => String(item.id) === teacherId);
        violations.push(`لا يجوز تكليف المعلم ${teacher?.name || teacherId} بأكثر من لجنة واحدة في الصف الثاني عشر طوال فترة الاختبارات.`);
      }
    });

    return { ok: violations.length === 0, violations, warnings, missingSecondSeats, hasVacancies: missingSecondSeats.length > 0, complete: missingSecondSeats.length === 0 && violations.length === 0, requiresReview: [...new Set(requiresReview)] };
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
  if (/علوم بيئي|بيئ/.test(v)) return { groupId: 'science-environmental', groupLabel: 'معلمو العلوم البيئية', subject: 'العلوم البيئية' };
  if (/فيزيا/.test(v)) return { groupId: 'science-physics', groupLabel: 'معلمو الفيزياء', subject: 'الفيزياء' };
  if (/كيميا/.test(v)) return { groupId: 'science-chemistry', groupLabel: 'معلمو الكيمياء', subject: 'الكيمياء' };
  if (/احياء/.test(v)) return { groupId: 'science-biology', groupLabel: 'معلمو الأحياء', subject: 'الأحياء' };
  // IT may be recorded alongside a broad legacy "science" category. A specific
  // IT keyword must win over that generic category, but not over a named science specialty.
  if (/تقن|حاسوب/.test(v)) return { groupId: 'activities-it', groupLabel: 'معلمو تقنية المعلومات', subject: 'تقنية المعلومات' };
  if (/علوم/.test(v)) return { groupId: 'science-unclassified', groupLabel: 'معلمو العلوم — بحاجة لتحديد التخصص', subject: 'غير محدد (يلزم تحديد التخصص)' };
  if (/دراس|وطني|تاريخ|جغراف|حضار/.test(v)) return { groupId: 'social', groupLabel: 'معلمو الدراسات الاجتماعية', subject: 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)' };
  if (/رياضيات/.test(v)) return { groupId: 'math', groupLabel: 'معلمو الرياضيات', subject: 'الرياضيات' };
  if (v.includes('مهارات') && v.includes('فردي')) return { groupId: 'activities-individual-skills', groupLabel: 'قسم المهارات الفردية', subject: 'المهارات الفردية' };
  if (v.includes('مهارات') && v.includes('حياتي')) return { groupId: 'activities-life-skills', groupLabel: 'معلمو المهارات الحياتية', subject: 'المهارات الحياتية' };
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
    'science-physics','science-chemistry','science-biology','science-environmental',
    'social','math','english','arabic','islamic',
    'activities-life-skills','activities-individual-skills','activities-it','activities-sports',
    'activities-arts','activities-music'
  ]);
  return explicitGroups.has(classification.groupId) ? classification : null;
}

function getTeacherDirectoryGroups(list) {
  const groups = new Map();
  const scienceGroupLabels = {
    'science-physics': 'معلمو الفيزياء',
    'science-chemistry': 'معلمو الكيمياء',
    'science-biology': 'معلمو الأحياء',
    'science-environmental': 'معلمو العلوم البيئية'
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
    'science-physics','science-chemistry','science-biology','science-environmental','science-unclassified',
    'english','math','arabic','islamic','social','activities-life-skills','activities-individual-skills','activities-it',
    'activities-sports','activities-arts','activities-music','activities','career',
    'school-systems','school-activities-specialist','learning-resources','psychological',
    'specialists','science-lab-tech','technical','unclassified'
  ];
  return [...groups.values()].sort((a,b) =>
    (order.indexOf(a.id) < 0 ? 99 : order.indexOf(a.id)) -
    (order.indexOf(b.id) < 0 ? 99 : order.indexOf(b.id)));
}
function stableSchoolTeacherId(name){let hash=2166136261;for(const char of normalizeTeacherDirectoryName(name)){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619);}return'school_'+(hash>>>0).toString(36);}
