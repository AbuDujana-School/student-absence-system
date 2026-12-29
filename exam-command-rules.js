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
  if (token.includes('رياضيات')) {
    if (token.includes('اساسي')) return 'الرياضيات الأساسية';
    if (token.includes('متقدم')) return 'الرياضيات المتقدمة';
    return 'الرياضيات';
  }
  if (token.includes('انجليز')) return 'اللغة الإنجليزية';
  if (token.includes('عربي')) return 'اللغة العربية';
  // "الحضارة الإسلامية" is a Social Studies subject, not Islamic Education.
  if (token.includes('حضار')) return 'الحضارة الإسلامية';
  if (token.includes('اسلام')) return 'التربية الإسلامية';
  if (token.includes('رياضة')) return 'الرياضة المدرسية';
  if (token.includes('فنون')) return 'الفنون التشكيلية';
  if (token.includes('موسيق')) return 'المهارات الموسيقية';
  if (token.includes('مهارات') && token.includes('حياتي')) return 'المهارات الحياتية';
  if (token.includes('جغراف') && token.includes('اقتصاد')) return 'الجغرافيا الاقتصادية';
  if (token.includes('تاريخ')) return 'التاريخ';
  if (token.includes('وطني')) return 'هذا وطني';
  if (token.includes('دراس') && token.includes('اجتماع')) return 'الدراسات الاجتماعية';
  if (token === 'علوم' || token === 'العلوم') return 'العلوم';
  return raw.replace(/\s+/g, ' ').trim();
}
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
  const manual = Number(committee?.dashboardManualOverride?.requiredMonitorCount);
  if (manual === 1 || manual === 2) return manual;
  const stageId = String(committee?.stageId || committee?.grade || '');
  const key = getMonitorSeatPolicyKey(stageId, committee?.date);
  const configured = Number(state.monitorCountByStageDate?.[key]);
  if (configured === 1 || configured === 2) return configured;
  const explicit = Number(committee?.requiredMonitorCount);
  if (explicit === 1 || explicit === 2) return explicit;
  // The approved operating policy is one monitor per Grade 9 committee.
  // Other stages retain the two-monitor default unless explicitly configured.
  return stageId === 'grade9' || stageId === 'تاسع' ? 1 : 2;
}

function getRequiredMonitorNationality(committee) {
  if (getRequiredMonitorCount(committee) !== 1) return '';
  const stageId = String(committee?.stageId || committee?.grade || '');
  const key = getMonitorSeatPolicyKey(stageId, committee?.date);
  const nationality = state.monitorNationalityByStageDate?.[key];
  if (nationality === 'عماني' || nationality === 'وافد') return nationality;
  // Grade 9's approved one-seat policy requires an Omani monitor by default.
  // A saved, explicit per-date nationality override remains authoritative.
  return stageId === 'grade9' || stageId === 'تاسع' ? 'عماني' : '';
}

function getActiveCommittees() {
  // Hydration supplies the incoming compact seats before replacing live state.
  const savedRooms = arguments.length ? arguments[0] : state.assignments;
  const savedByUid = new Map((Array.isArray(savedRooms) ? savedRooms : [])
    .filter(item => item && typeof item.uid === 'string')
    .map(item => [String(item.uid), item]));
  const applySavedCommitteeOverrides = item => {
    const saved = savedByUid.get(String(item?.uid || ''));
    const savedTeacherIds = [saved?.inv1Id,saved?.inv2Id,saved?.inv1?.id,saved?.inv2?.id]
      .filter(Boolean).map(String);
    const source = saved?.dashboardManualOverride;
    const dashboardManualOverride = source && [1,2].includes(Number(source.requiredMonitorCount))
      ? {
          requiredMonitorCount:Number(source.requiredMonitorCount),
          nationalityOverride:source.nationalityOverride === true
        }
      : null;
    return {
      ...item,
      ...(dashboardManualOverride ? { dashboardManualOverride } : {}),
      manualSameDayAssignmentOverrideTeacherIds:Array.isArray(saved?.manualSameDayAssignmentOverrideTeacherIds)
        ? [...new Set(saved.manualSameDayAssignmentOverrideTeacherIds.map(String).filter(Boolean))]
        : [],
      manualCorrectionAfternoonOverrideTeacherIds:Array.isArray(saved?.manualCorrectionAfternoonOverrideTeacherIds)
        ? [...new Set(saved.manualCorrectionAfternoonOverrideTeacherIds.map(String).filter(Boolean))]
        : [],
      adminManualDutyOverrideTeacherIds:Array.isArray(saved?.adminManualDutyOverrideTeacherIds)
        ? [...new Set(saved.adminManualDutyOverrideTeacherIds.map(String).filter(id =>
            savedTeacherIds.includes(String(id))))]
        : [],
      adminManualSignatureExceptionTeacherIds:Array.isArray(saved?.adminManualSignatureExceptionTeacherIds)
        ? [...new Set(saved.adminManualSignatureExceptionTeacherIds.map(String).filter(id =>
            savedTeacherIds.includes(String(id))))]
        : [],
      adminManualSignatureSameDayExceptionTeacherIds:Array.isArray(saved?.adminManualSignatureSameDayExceptionTeacherIds)
        ? [...new Set(saved.adminManualSignatureSameDayExceptionTeacherIds.map(String).filter(id =>
            savedTeacherIds.includes(String(id))))]
        : [],
      adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds:Array.isArray(saved?.adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds)
        ? [...new Set(saved.adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds.map(String).filter(id =>
            savedTeacherIds.includes(String(id))))]
        : [],
      adminManualSameDayAssignmentOverrideTeacherIds:Array.isArray(saved?.adminManualSameDayAssignmentOverrideTeacherIds)
        ? [...new Set(saved.adminManualSameDayAssignmentOverrideTeacherIds.map(String).filter(id =>
            savedTeacherIds.includes(String(id))))]
        : [],
      adminManualGrade12MultiCommitteeOverrideTeacherIds:Array.isArray(saved?.adminManualGrade12MultiCommitteeOverrideTeacherIds)
        ? [...new Set(saved.adminManualGrade12MultiCommitteeOverrideTeacherIds.map(String).filter(id =>
            savedTeacherIds.includes(String(id))))]
        : [],
      requiredMonitorCount:getRequiredMonitorCount({ ...item, dashboardManualOverride })
    };
  };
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
        // An empty per-section value means "inherit the exam's configured period".
        // Nullish coalescing incorrectly treated '' as an override and erased an
        // explicitly selected period from the official exam row.
        const rawPeriod = String(String(setting.periodId ?? '').trim() ||
          String(ex.periodId ?? ex.periodNumber ?? ex.period ?? '').trim());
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
            // Preserve each actual classroom-group subject separately. The combined
            // display label is useful to supervisors, but must not become a
            // synthetic correction trigger or merge beneficiary keys from other
            // groups in the same room.
            const releaseSubjectGroups = roomGroups.map(group => {
              const actualSubject = String(group.subject || '').trim();
              return {
                subject: actualSubject,
                subjKeys: getG11SubjectKeys(actualSubject, ex)
              };
            }).filter(group => group.subject);
            const subjKeys = [...new Set(releaseSubjectGroups.flatMap(group => group.subjKeys))];
            const uid = roomEntries.length === 1 || roomIndex === 0
              ? `${ex.id}_c${num}`
              : `${ex.id}_c${num}_room_${roomIndex + 1}_${room.replace(/[^\\u0600-\\u06FF\\w-]/g, '').slice(0,18) || roomIndex + 1}`;
            const roomLabel = roomEntries.length > 1 ? ' — ' + room : '';
            list.push({ ...common, subject, subjKeys, releaseSubjectGroups, uid,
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
  const expanded = globalThis.ExamSignatureExceptionPlan?.expandEmergencyRooms?.(list,savedRooms) || list;
  return expanded.map(applySavedCommitteeOverrides);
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

function teacherCanMonitorExamStage(teacherObj, stageId) {
  // Invigilation stage checkboxes are independent from Grade 12 paid-duty
  // reservations used by correction-release planning.
  return !!teacherObj && !!String(teacherObj.id || teacherObj.name || '').trim() &&
    teacherStageScopeIncludes(teacherObj, stageId);
}

function getCoreDistributionTeacherRoster(teachers) {
  // A school-directory ID is one person, not one row. Normalize duplicate IDs
  // once at the shared roster boundary so allocator, reserves, reports and
  // eligibility checks use the same identity and conservative conflict policy.
  if (!Array.isArray(teachers)) return [];
  const byId = new Map();
  const canonicalGroup = teacher => {
    const subject = normalizeTeacherExamSubject(teacher?.subject || '');
    const explicit = getTeacherDirectorySubjectClassification(subject);
    return String(explicit?.groupId || teacher?.directoryGroup || '').trim();
  };
  teachers.forEach(raw => {
    const id = String(raw?.id || '').trim();
    if (!id) return;
    const teacher = { ...raw, id };
    const current = byId.get(id);
    if (!current) {
      byId.set(id, teacher);
      return;
    }
    current.duplicateDirectoryId = true;
    current.excludedDates = [...new Set([
      ...(Array.isArray(current.excludedDates) ? current.excludedDates : []),
      ...(Array.isArray(teacher.excludedDates) ? teacher.excludedDates : [])
    ])];
    const nationalities = [...new Set([
      String(current.nat || current.nationality || '').trim(),
      String(teacher.nat || teacher.nationality || '').trim()
    ].filter(Boolean))];
    if (nationalities.length > 1) {
      current.nat = 'غير محدد';
      current.nationalityNeedsReview = true;
    }
    const currentSubject = normalizeTeacherExamSubject(current.subject || '');
    const nextSubject = normalizeTeacherExamSubject(teacher.subject || '');
    if (currentSubject !== nextSubject || canonicalGroup(current) !== canonicalGroup(teacher)) {
      current.subject = 'غير محدد (يلزم تحديد التخصص)';
      current.directoryGroup = 'unclassified';
      current.classificationNeedsReview = true;
    }
    // Duplicate directory rows can only narrow, never broaden, the documented
    // teaching scope. Legacy rows without a scope are treated as all grades.
    const currentStages = new Set(getTeacherStageIds(current));
    const nextStages = new Set(getTeacherStageIds(teacher));
    current.stageIds = [...currentStages].filter(stage => nextStages.has(stage));
    ['stages','teachingStages','allowedStages','gradeIds','grades'].forEach(field => {
      delete current[field];
    });
  });
  return [...byId.values()];
}

function normalizeExamDutyDate(value) {
  return String(value || '').slice(0, 10).replace(/-/g, '/');
}

function isTeacherAssignedToGrade12OnDate(teacherId, date, exceptUid = null) {
  const targetDate = normalizeExamDutyDate(date);
  return !!targetDate && (Array.isArray(state.assignments) ? state.assignments : []).some(item =>
    (!exceptUid || String(item.uid || '') !== String(exceptUid)) &&
    isGrade12CommitteeRecord(item) && normalizeExamDutyDate(item.date) === targetDate &&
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

function isTeacherAssignedToGrade12OnDateForTeacher(teacher, date, exceptUid = null) {
  return isTeacherAssignedToGrade12OnDate(teacher.id, date, exceptUid);
}

function getFloorMonitorConflictChecker(scheduleRecords = null) {
  const schedule = Array.isArray(scheduleRecords) ? scheduleRecords :
    (Array.isArray(state.examSchedule) ? state.examSchedule :
      (Array.isArray(state.assignments) ? state.assignments :
        (typeof getActiveCommittees === 'function' ? getActiveCommittees() : [])));
  const teacherState = state.teachers || {};
  const normalizeDate = value => String(value || '').slice(0, 10).replace(/-/g, '/');
  // Array identity alone is not enough: managers, test fixtures and recovery
  // paths may update a saved duty in place. Fingerprint only the fields this
  // checker consumes so same-reference edits cannot keep a stale conflict map.
  const scheduleSignature = JSON.stringify(schedule.map(record => [
    normalizeDate(record?.date), getExamPeriodId(record)
  ]));
  const floorSignature = JSON.stringify((Array.isArray(state.floorMonitorAssignments)
    ? state.floorMonitorAssignments : []).map(item => [
      String(item?.teacherId || ''), normalizeDate(item?.date),
      String(item?.periodId || item?.periodNumber || item?.period || '').trim()
    ]));
  const rosterSignature = JSON.stringify([...new Set([
    ...(teacherState.omani || []), ...(teacherState.expat || [])
  ].map(teacher => String(teacher?.id || '')).filter(Boolean))].sort());
  // Committee seat edits do not affect these rules, so changing state.assignments
  // must not rebuild this full-day conflict index during a one-seat drag.
  const refs = {
    schedule,
    // If no standalone exam schedule exists, committee assignment rows are the
    // only source of active dates/periods and must invalidate this fallback cache.
    scheduleFallback: !Array.isArray(scheduleRecords) && !Array.isArray(state.examSchedule)
      ? state.assignments : null,
    floors: state.floorMonitorAssignments,
    omani: teacherState.omani,
    expat: teacherState.expat,
    scheduleSignature,
    floorSignature,
    rosterSignature
  };
  let cache = getFloorMonitorConflictChecker._cache;
  if (!cache || Object.keys(refs).some(key => cache.refs[key] !== refs[key])) {
    const checker = typeof ConstraintValidator !== 'undefined' &&
      typeof ConstraintValidator.createFloorMonitorConflictChecker === 'function'
        ? ConstraintValidator.createFloorMonitorConflictChecker(schedule) : null;
    cache = { refs, checker };
    getFloorMonitorConflictChecker._cache = cache;
  }
  return cache.checker || (() => false);
}

function isCoreTeacherUnavailableOnDate(teacher, date, exceptUid = null) {
  if (!teacher) return true;
  const ignoredUid = exceptUid && typeof exceptUid === 'object'
    ? String(exceptUid.uid || '') : String(exceptUid || '');
  if (isTeacherAssignedToGrade12OnDateForTeacher(teacher, date, ignoredUid || null)) return true;
  return getFloorMonitorConflictChecker()(teacher, { date });
}
function isTeacherAssignedToSpecialCommitteeOnDate(teacherId, date, committee = null) {
  return typeof window !== 'undefined' &&
    typeof window.ExamSpecialCommittee?.hasTeacherDutyOnDate === 'function' &&
    window.ExamSpecialCommittee.hasTeacherDutyOnDate(teacherId, date, committee);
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

function getExamPeriodGroups(committees) {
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
  })).sort((a,b) => a.date.localeCompare(b.date) || a.startMin - b.startMin || a.periodId.localeCompare(b.periodId));
}

function computeDailyStaffRequirement(committees) {
  const byDate = new Map();
  (committees || []).forEach(committee => {
    const date = String(committee.date || '');
    if (!byDate.has(date)) byDate.set(date, {
      date, committeeCount: 0, requiredSeats: 0, periods: []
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
  if (explicit && !(explicit.groupId === 'science-unclassified' && ['science-physics','science-chemistry','science-biology','science-environmental'].includes(directoryGroup))) {
    return ['science-physics','science-chemistry','science-biology','science-environmental'].includes(explicit.groupId)
      ? 'science' : explicit.groupId;
  }
  const subjectGroups = {
    'الفيزياء': 'science',
    'الكيمياء': 'science',
    'الأحياء': 'science',
    'العلوم البيئية': 'science'
  };
  // Biology and Environmental Science belong to the same correction cohort
  // as Physics/Chemistry, but only the configured trigger subjects below can
  // create a release entitlement on their own.
  if (subjectGroups[subject]) return subjectGroups[subject];
  if (['science-physics','science-chemistry','science-biology','science-environmental'].includes(directoryGroup)) return 'science';
  if (['science','science-unclassified'].includes(directoryGroup)) return null;
  const knownGroups = new Set([
    'science','social','math','english','arabic','islamic',
    'activities-life-skills','activities-individual-skills','activities-it','activities-sports','activities-arts','activities-music'
  ]);
  if (knownGroups.has(directoryGroup)) return directoryGroup;
  if (!subject || [
    'العلوم','العلوم البيئية','العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)',
    'أخصائي','فني','إداري / أخرى',
    'غير محدد (يراقب الكل)','غير محدد (يلزم تحديد التخصص)'
  ].includes(subject)) return null;

  const normalized = subject.replace(/\s+/g, ' ').trim();
  if ([
    'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)','الدراسات الاجتماعية',
    'هذا وطني','التاريخ','الجغرافيا','الجغرافيا الاقتصادية','الحضارة الإسلامية'
  ].includes(normalized)) return 'social';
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

// Science correction entitlement is deliberately narrower than the shared
// Science department label used by legacy records:
// - Physics teachers correct Physics only.
// - Chemistry teachers correct Chemistry only.
// - Biology teachers correct Biology and Environmental Science.
// - Environmental Science teachers are not a correction pool.
// This helper is the single source of truth for schedule rows, workload matrices,
// blocked-on-correction dates and print/report matching.
const SCIENCE_CORRECTION_MATCH_SUBJECTS_BY_DIRECTORY_GROUP = Object.freeze({
  'science-physics': Object.freeze(['الفيزياء']),
  'science-chemistry': Object.freeze(['الكيمياء']),
  'science-biology': Object.freeze(['الأحياء','العلوم البيئية']),
  'science-environmental': Object.freeze([])
});

function getScienceCorrectionMatchSubjects(teacherObj) {
  const subject = normalizeTeacherExamSubject(teacherObj?.subject);
  const explicit = getTeacherDirectorySubjectClassification(subject);
  const explicitGroup = explicit?.groupId;
  const directoryGroup = String(teacherObj?.directoryGroup || '').trim();
  const groupId = Object.prototype.hasOwnProperty.call(
    SCIENCE_CORRECTION_MATCH_SUBJECTS_BY_DIRECTORY_GROUP, explicitGroup
  ) ? explicitGroup : (
    Object.prototype.hasOwnProperty.call(
      SCIENCE_CORRECTION_MATCH_SUBJECTS_BY_DIRECTORY_GROUP, directoryGroup
    ) ? directoryGroup : ''
  );
  return groupId
    ? SCIENCE_CORRECTION_MATCH_SUBJECTS_BY_DIRECTORY_GROUP[groupId].slice()
    : [];
}

// Correction-release matching has its own pools and never inherits invigilation
// eligibility. The persisted 'science' cohort ID remains for key compatibility,
// but each actual paper matches only the teachers authorized above. Legacy broad
// labels such as 'العلوم' and 'العلوم الشامل' are not new release triggers.
function getTeacherGradingReleaseSubjectKeys(teacherObj, options = {}) {
  const groupId = getTeacherGradingReleaseGroupId(teacherObj);
  const subject = normalizeTeacherExamSubject(teacherObj?.subject);
  if (groupId === 'science') return getScienceCorrectionMatchSubjects(teacherObj);

  // Social Studies staff share release dates across History, Economic Geography,
  // This Is My Country and Islamic Civilization. Mathematics staff share Basic
  // and Advanced Mathematics. Sports and Arts aliases share their departments.
  if (groupId === 'social') return EXAM_GRADING_RELEASE_GROUP_META.social.matchSubjects;
  if (groupId === 'math') return EXAM_GRADING_RELEASE_GROUP_META.math.matchSubjects;
  if (groupId === 'activities-sports') return EXAM_GRADING_RELEASE_GROUP_META['activities-sports'].matchSubjects;
  if (groupId === 'activities-arts') return EXAM_GRADING_RELEASE_GROUP_META['activities-arts'].matchSubjects;
  return subject ? [subject] : [];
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
  // Legacy roster records have no saved scope. Default them to every stage;
  // once an administrator changes a checkbox, the explicit stageIds array is
  // persisted and becomes the sole source of truth.
  return ['grade9','grade10','grade11','grade12'];
}

function teacherStageScopeIncludes(teacherObj, stageId) {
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

function teacherServesReleaseStage(teacherObj, stageId) {
  // Correction release is independent of the teacher's invigilation-stage checkboxes.
  // Grades 9–11 use the matching correction specialty; Grade 12 stays a separate pool.
  const grade12Stage = isGrade12CommitteeRecord({ stageId });
  const hasExplicitStageScope = ['stageIds','stages','teachingStages','allowedStages','gradeIds','grades']
    .some(field => teacherObj && Object.prototype.hasOwnProperty.call(teacherObj, field));
  if (!grade12Stage && isGrade12OnlyTeacher(teacherObj)) {
    if (hasExplicitStageScope) return teacherStageScopeIncludes(teacherObj, stageId);
    return state.gradingReleasePolicy?.allowGrade12TeachersInCore === true;
  }
  if (grade12Stage) return teacherStageScopeIncludes(teacherObj, stageId);
  return true;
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
  if (!match || !Number.isInteger(Number(offset)) || Number(offset) < 0 || Number(offset) > 30) return '';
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
  // Every subject/stage pair is a manager-controlled decision. No subject,
  // department, or grade is hard-locked to "no release" or a fixed date.
  // Keep the signature stable for existing callers while deliberately
  // avoiding automatic policy overrides.
  return { mode: 'manual', reason: '' };
}

const EXAM_GRADING_RELEASE_GROUP_META = {
  science: {
    label: 'معلمو العلوم (الفيزياء والكيمياء والأحياء والعلوم البيئية)',
    matchSubjects: ['العلوم','الفيزياء','الكيمياء','العلوم البيئية','الأحياء']
  },
  social: {
    label: 'معلمو الدراسات الاجتماعية',
    matchSubjects: ['الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)','الدراسات الاجتماعية','هذا وطني','التاريخ','الجغرافيا','الجغرافيا الاقتصادية','الحضارة الإسلامية']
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
  // Only the actual configured exam subject can trigger a release decision.
  // subjKeys are beneficiary-link metadata used after a group is triggered;
  // treating them as trigger subjects incorrectly releases History/Geography
  // or Biology when they share a cohort with another subject.
  const actualSubject = String(exam?.subject || '').trim();
  const keys = actualSubject
    ? [...new Set([normalizeTeacherExamSubject(actualSubject)].filter(Boolean))]
    : [];
  const subjectToGroups = {
    // Only Physics, Chemistry and Environmental Science grant the Science
    // department a release entitlement. Biology is part of the beneficiary
    // cohort, but an exam in Biology alone must not trigger that entitlement.
    'العلوم': [],
    'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)': [],
    'الفيزياء': ['science'],
    'الكيمياء': ['science'],
    'العلوم البيئية': ['science'],
    'الأحياء': ['science'],
    // Only Social Studies and "This Is My Country" grant the Social department
    // a release entitlement. History, Economic Geography and Islamic Civilization
    // are linked beneficiaries, not independent triggers.
    'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)': ['social'],
    'الدراسات الاجتماعية': ['social'],
    'هذا وطني': ['social'],
    'التاريخ': [],
    'الجغرافيا': [],
    'الجغرافيا الاقتصادية': [],
    'الحضارة الإسلامية': [],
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

// Shared, explicit Science invigilation exclusions. The three named teaching
// specialties may supervise only the other two named Science subjects. All
// Science teachers are barred from Environmental Science. Environmental Science
// teachers may cover the other named papers, but not their own paper. The legacy
// broad labels are blocked defensively; they are not an additional school subject.
const SCIENCE_MONITORING_BLOCKED_SUBJECTS_BY_GROUP = Object.freeze({
  'science-physics': Object.freeze(['العلوم','الفيزياء','العلوم البيئية','العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)']),
  'science-chemistry': Object.freeze(['العلوم','الكيمياء','العلوم البيئية','العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)']),
  'science-biology': Object.freeze(['العلوم','الأحياء','العلوم البيئية','العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)']),
  'science-environmental': Object.freeze(['العلوم','العلوم البيئية','العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)']),
  'science': Object.freeze(['العلوم','الفيزياء','الكيمياء','الأحياء','العلوم البيئية','العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)']),
  'science-unclassified': Object.freeze(['العلوم','الفيزياء','الكيمياء','الأحياء','العلوم البيئية','العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)'])
});

const ConstraintValidator = {
  getBlockedKeys(subject, directoryGroup) {
    const normalizedSubject = normalizeTeacherExamSubject(subject);
    const explicit = getTeacherDirectorySubjectClassification(normalizedSubject);
    const group = explicit?.groupId === 'science-unclassified' && ['science-physics','science-chemistry','science-biology','science-environmental'].includes(String(directoryGroup || '').trim()) ? String(directoryGroup).trim() : (explicit?.groupId || String(directoryGroup || '').trim());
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
        ? (SCIENCE_MONITORING_BLOCKED_SUBJECTS_BY_GROUP[group] || ['العلوم', ownScienceSubject, 'العلوم البيئية'])
        : isEnvironmentalScienceTeacher
          ? SCIENCE_MONITORING_BLOCKED_SUBJECTS_BY_GROUP['science-environmental']
          : (SCIENCE_MONITORING_BLOCKED_SUBJECTS_BY_GROUP[group] || scienceKeys);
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
    // Legacy/manual committee rows may omit subjKeys; use the visible subject
    // as a fail-safe so a missing key array never permits own-subject supervision.
    const rawCommitteeKeys = Array.isArray(committee?.subjKeys) && committee.subjKeys.length
      ? committee.subjKeys
      : [committee?.subject];
    const committeeKeys = rawCommitteeKeys.map(normalizeTeacherExamSubject).filter(Boolean);
    return keys.length > 0 && committeeKeys.some(key => keys.includes(key));
  },
  isExcused(teacherObj, date) {
    return Array.isArray(teacherObj.excludedDates) && teacherObj.excludedDates.includes(date);
  },
  createFloorMonitorConflictChecker(scheduleRecords) {
    // A saved floor-monitor duty blocks the teacher's whole date. Numeric
    // period references must still exist in the active schedule; legacy custom
    // period tokens remain day-wide while that exam date is active. Keep stale
    // numeric records for manager review without letting them block allocation.
    const normalizeDate = value => String(value || '').slice(0, 10).replace(/-/g, '/');
    const activeRecords = Array.isArray(scheduleRecords)
      ? scheduleRecords
      : (typeof getActiveCommittees === 'function'
          ? getActiveCommittees()
          : (Array.isArray(state.assignments) ? state.assignments : []));
    // Floor-monitor assignment is a full-day duty, not a period-only duty.
    // A teacher remains unavailable for every committee on that date until the
    // floor-monitor assignment is explicitly removed by the administrator.
    const activeExamDates = new Set(activeRecords
      .filter(record => record && typeof record === 'object')
      .map(record => normalizeDate(record.date))
      .filter(Boolean));
    const activePeriodKeys = new Set(activeRecords
      .filter(record => record && typeof record === 'object')
      .map(record => normalizeDate(record.date) + '|' + getExamPeriodId(record))
      .filter(key => !key.startsWith('|')));
    const rosterIds = new Set([
      ...(state.teachers?.omani || []),
      ...(state.teachers?.expat || [])
    ].map(teacher => String(teacher?.id || '')).filter(Boolean));
    const floorDutiesByTeacherDate = new Set();
    (Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : []).forEach(item => {
      const id = String(item?.teacherId || '');
      const date = normalizeDate(item?.date);
      // The stored period is retained for display/audit, but does not narrow
      // the duty: selecting a floor monitor reserves that teacher for the day.
      // A deleted teacher's saved record remains available for manager review,
      // but cannot silently block another teacher's allocation.
      const periodId = String(item?.periodId || item?.periodNumber || item?.period || '').trim();
      const periodIsActive = !periodId
        ? activeExamDates.has(date)
        : activePeriodKeys.has(date + '|' + periodId) ||
          (!/^\d+$/.test(periodId) && activeExamDates.has(date));
      if (id && rosterIds.has(id) && date && periodIsActive) {
        floorDutiesByTeacherDate.add(id + '|' + date);
      }
    });
    return function (teacherObj, committee) {
      const id = String(teacherObj?.id || '');
      const date = normalizeDate(committee?.date);
      return !!id && !!date && floorDutiesByTeacherDate.has(id + '|' + date);
    };
  },
  isFloorMonitorConflict(teacherObj, committee, scheduleRecords) {
    return this.createFloorMonitorConflictChecker(scheduleRecords)(teacherObj, committee);
  },
  isGradingReleaseDay(teacherObj, date, releaseMap) {
    const groupId = getTeacherGradingReleaseGroupId(teacherObj);
    const dayTokens = releaseMap && releaseMap[date];
    if (!groupId || !dayTokens || !(dayTokens instanceof Set)) return false;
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
      const subjectAndScope = remainder.slice(separator + 1);
      const scopeSeparator = subjectAndScope.lastIndexOf('|');
      const subjectKey = scopeSeparator < 0
        ? subjectAndScope : subjectAndScope.slice(0, scopeSeparator);
      const scope = scopeSeparator < 0 ? '' : subjectAndScope.slice(scopeSeparator + 1);
      // Retain an explicitly approved Biology-only row saved by the legacy
      // directory schema, without turning Biology into a new release trigger.
      const teacherKeys = scope === 'legacy-biology'
        ? ((normalizeTeacherExamSubject(teacherObj?.subject) === 'الأحياء' ||
            String(teacherObj?.directoryGroup || '') === 'science-biology') ? ['الأحياء'] : [])
        : getTeacherGradingReleaseSubjectKeys(teacherObj, {
            scienceSpecialty: scope === 'science-specialty' || scope === 'grade11-specialty',
            grade11Grouped: scope === 'grade11-specialty'
          }).map(item => normalizeTeacherExamSubject(item));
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
    const addToken = (date, groupId, stageId, subjectKey, scope = '') => {
      if (!releaseMap[date]) releaseMap[date] = new Set();
      releaseMap[date].add('__release__:' + groupId + '|' + stageId + '|' + subjectKey +
        (scope ? '|' + scope : ''));
    };

    [...examRows.values()].forEach(event => {
      const baseExam = event.exam || event.records[0] || {};
      const hasExplicitReleaseSubjectGroups = event.records.some(record =>
        Array.isArray(record.releaseSubjectGroups) && record.releaseSubjectGroups.length
      );
      const rawSubjects = [...new Set(event.records.flatMap(record => {
        const groups = Array.isArray(record.releaseSubjectGroups) ? record.releaseSubjectGroups : [];
        return groups.length
          ? groups.map(group => String(group?.subject || '').trim()).filter(Boolean)
          : [String(record.subject || '').trim()].filter(Boolean);
      }))];
      const trackOptions = Array.isArray(baseExam.trackOptions)
        ? [...new Set(baseExam.trackOptions.map(value => String(value || '').trim()).filter(Boolean))]
        : [];
      let subjects = rawSubjects;
      const baseLabel = String(baseExam.subject || '').trim();
      // A varied Grade 11 class can contain several actual group subjects in
      // one room. Keep that explicit list; legacy track options are only a
      // fallback when no per-group subjects were supplied.
      if (!hasExplicitReleaseSubjectGroups && trackOptions.length &&
          (!subjects.length || subjects.every(value => value === baseLabel || value.includes(' / ')))) {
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
        const matchingRecords = event.records.filter(record => {
          const groups = Array.isArray(record.releaseSubjectGroups) ? record.releaseSubjectGroups : [];
          return groups.length
            ? groups.some(group => normalizeKey(group.subject || '') === subjectKey)
            : normalizeKey(record.subject || '') === subjectKey;
        });
        const isTrackSubject = !hasExplicitReleaseSubjectGroups &&
          trackOptions.some(option => normalizeKey(option) === subjectKey);
        const subjectEntries = matchingRecords.flatMap(record => {
          const groups = Array.isArray(record.releaseSubjectGroups) ? record.releaseSubjectGroups : [];
          return groups.length
            ? groups.filter(group => normalizeKey(group.subject || '') === subjectKey)
                .map(group => ({ subject:group.subject, subjKeys:group.subjKeys }))
            : [{ subject:record.subject, subjKeys:record.subjKeys }];
        });
        const rawSubjectKeys = isTrackSubject
          ? [subjectLabel]
          : [
              ...subjectEntries.flatMap(entry =>
                Array.isArray(entry.subjKeys) && entry.subjKeys.length
                  ? entry.subjKeys : [entry.subject || subjectLabel]
              ),
              subjectLabel
            ];
        const subjectMatchKeys = [...new Set((rawSubjectKeys.length ? rawSubjectKeys : [subjectLabel])
          .map(normalizeKey)
          .filter(Boolean)
          .flatMap(key => key === 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)' ? ['العلوم'] : [key]))];
        // Trigger eligibility follows the actual configured exam subject only.
        // subjectMatchKeys remain beneficiary-matching keys and must never turn
        // linked History/Economic Geography/Biology aliases into trigger subjects.
        const configuredGroups = this.getGradingGroupsForExam({ subject: subjectKey });
        // Older approved Science decisions were saved under one ID per specialty.
        // Read those keys as aliases without rewriting the official decision ledger.
        const legacyBiologyKey = subjectKey === 'الأحياء'
          ? JSON.stringify([event.stageId, event.examId, subjectKey, 'science-biology']) : '';
        const hasApprovedLegacyBiologyRelease = !!(
          legacyBiologyKey && decisions[legacyBiologyKey] &&
          typeof decisions[legacyBiologyKey] === 'object' &&
          decisions[legacyBiologyKey].status === 'release'
        );
        // Biology remains non-triggering for new decisions. This branch only
        // honors a previously saved explicit approval from the former schema.
        const groups = configuredGroups.length ? configuredGroups :
          (hasApprovedLegacyBiologyRelease ? [{
            groupId: 'science',
            groupLabel: EXAM_GRADING_RELEASE_GROUP_META.science.label,
            matchSubjects: ['الأحياء'],
            triggerSubjects: [subjectKey],
            legacyBiologyOnly: true
          }] : []);
        if (!groups.length) return;

        groups.forEach(group => {
          const legacyBiologyOnly = group.legacyBiologyOnly === true;
          const isNamedScienceGroup = ['science-physics','science-chemistry','science-biology'].includes(group.groupId);
          const isCombinedScienceEvent = subjectKey === 'العلوم' ||
            subjectKey === 'العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)';
          const groupMeta = EXAM_GRADING_RELEASE_GROUP_META[group.groupId];
          const groupSubjectMatchKeys = group.groupId === 'science' ? [subjectKey] : legacyBiologyOnly ? [subjectKey] :
            (group.groupId === 'science-biology' ||
              (isCombinedScienceEvent && isNamedScienceGroup)
              ? (groupMeta?.matchSubjects || subjectMatchKeys).map(normalizeKey)
              : (isNamedScienceGroup
                  ? (groupMeta?.matchSubjects || []).filter(key => subjectMatchKeys.includes(normalizeKey(key))).map(normalizeKey)
                  : subjectMatchKeys));
          // Grade 11 classes can contain several real subject groups in one
          // room. Keep each specialty's correction pool tied to its actual
          // subject; only Biology is shared as a beneficiary. A single unified
          // Science paper still releases the full Science cohort.
          const grade11GroupedScience = !legacyBiologyOnly && group.groupId === 'science' &&
            event.stageId === 'grade11' && hasExplicitReleaseSubjectGroups &&
            !isCombinedScienceEvent;
          // A subject-specific Science release includes that specialty plus the
          // shared Biology beneficiary team; other Science specialties stay unaffected.
          const specialtyScopedScience = !legacyBiologyOnly && group.groupId === 'science' &&
            ['الفيزياء','الكيمياء','الأحياء','العلوم البيئية'].includes(subjectKey) &&
            !isCombinedScienceEvent;
          const key = JSON.stringify([event.stageId, event.examId, subjectKey, group.groupId]);
          const legacyScienceGroupsBySubject = {
            'الفيزياء': ['science-physics'],
            'الكيمياء': ['science-chemistry'],
            'العلوم البيئية': ['science-environmental','science-biology'],
            'الأحياء': ['science-biology']
          };
          const decisionKeys = [key].concat(
            group.groupId === 'science'
              ? (legacyScienceGroupsBySubject[subjectKey] || []).map(legacyGroupId =>
                  JSON.stringify([event.stageId, event.examId, subjectKey, legacyGroupId]))
              : []
          );
          // The canonical key has priority even for an explicit "no release";
          // the exact legacy specialty key is consulted only when it is absent.
          const decision = decisionKeys.reduce((found, candidateKey) =>
            found || (decisions[candidateKey] && typeof decisions[candidateKey] === 'object'
              ? decisions[candidateKey] : null), null);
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
          const minimumReleaseDate = policy.mode === 'manual'
            ? getSchoolWorkingDayDate(event.examDate, 0).replace(/-/g, '/') : '';
          // The General Admin selects the release date for the whole cohort.
          // The first working day after the exam is valid; no extra waiting days apply.
          const dateIsValid = decisionStatus !== 'release' ||
            (validExamDate(selectedDate) &&
              (policy.mode !== 'manual' || (workingDayOffset !== null && workingDayOffset >= 0)));
          // The school has no dedicated Grade 12 sports-teacher release pool.
          // Grade 12 sports remains visible in the schedule but must show zero.
          const teacherCount = group.groupId === 'activities-sports' && event.stageId === 'grade12'
            ? 0
            : roster.filter(teacher =>
                getTeacherGradingReleaseGroupId(teacher) === group.groupId &&
                teacherServesReleaseStage(teacher, event.stageId) &&
                (legacyBiologyOnly
                  ? (normalizeTeacherExamSubject(teacher.subject) === 'الأحياء' ||
                      String(teacher.directoryGroup || '') === 'science-biology')
                  : getTeacherGradingReleaseSubjectKeys(teacher, {
                      scienceSpecialty: specialtyScopedScience,
                      grade11Grouped: grade11GroupedScience
                    }).some(key => groupSubjectMatchKeys.includes(normalizeKey(key))))
              ).length;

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
            groupSubjectMatchKeys.forEach(matchKey => addToken(
              selectedDate, group.groupId, event.stageId, matchKey,
              legacyBiologyOnly ? 'legacy-biology' :
                (grade11GroupedScience ? 'grade11-specialty' :
                  (specialtyScopedScience ? 'science-specialty' : ''))
            ));
          } else if (decisionStatus === 'release') {
            status = 'invalid';
            statusLabel = policy.mode === 'fixed-release'
              ? policy.reason
              : (!validExamDate(selectedDate)
                ? 'تاريخ التفريغ المحدد غير صالح؛ اختر تاريخاً تقويمياً صحيحاً'
                : (workingDayOffset === null
                  ? 'يجب أن يكون تاريخ التفريغ بعد الاختبار المؤهل وفي يوم عمل من الأحد إلى الخميس'
                  : 'اختر أول يوم عمل بعد الاختبار؛ التاريخ الأدنى هو ' + minimumReleaseDate));
            unresolved.push({
              key, groupId: group.groupId, stageId: event.stageId, examId: event.examId,
              date: event.examDate, selectedDate,
              minimumReleaseDate,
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
            subjectMatchKeys: groupSubjectMatchKeys,
            releaseScope: legacyBiologyOnly ? 'legacy-biology' :
              (grade11GroupedScience ? 'grade11-specialty' :
                (specialtyScopedScience ? 'science-specialty' : '')),
            groupId: group.groupId,
            groupLabel: group.groupLabel,
            matchSubjects: groupSubjectMatchKeys,
            triggerSubjects: group.triggerSubjects,
            examLabel: subjectLabel,
            examDate: event.examDate,
            examDateLabel,
            recommendedReleaseDate,
            minimumReleaseDate,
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


    // A department/stage cannot be released on two consecutive working days.
    // Friday and Saturday are excluded by getSchoolWorkingDayOffset(), so a
    // Thursday-to-Sunday transition is also treated as consecutive school days.
    const releasedRowsByGroupStage = new Map();
    scheduleRows.filter(row => row.status === 'released').forEach(row => {
      // Specialty-specific Science decisions were validated independently before
      // the Science directory groups were unified. Preserve those approved dates;
      // unscoped combined-Science rows still share the department-level rule.
      const specialtyKey = row.groupId === 'science' && row.releaseScope
        ? (row.releaseScope === 'legacy-biology'
            ? 'legacy-biology'
            : normalizeKey(row.subjectKey || row.subjectLabel || ''))
        : '';
      const key = String(row.groupId || '') + '|' + String(row.stageId || '') +
        (specialtyKey ? '|' + specialtyKey : '');
      if (!releasedRowsByGroupStage.has(key)) releasedRowsByGroupStage.set(key, []);
      releasedRowsByGroupStage.get(key).push(row);
    });
    releasedRowsByGroupStage.forEach(rows => {
      const dates = [...new Set(rows.map(row => String(row.releaseDate || '').replace(/-/g, '/')).filter(Boolean))].sort();
      let previousDate = '';
      dates.forEach(date => {
        const gap = previousDate ? getSchoolWorkingDayOffset(previousDate, date) : null;
        if (gap === 0) {
          rows.filter(row => String(row.releaseDate || '').replace(/-/g, '/') === date).forEach(row => {
            row.status = 'invalid';
            row.statusLabel = 'لا يسمح بتفريغ المجموعة نفسها في يومي عمل متتاليين؛ اختر يوماً آخر.';
            row.releaseDate = null;
            row.releaseDateLabel = '—';
            unresolved.push({
              key: row.key, groupId: row.groupId, stageId: row.stageId,
              examId: row.examId, date: row.examDate, selectedDate: date,
              minimumReleaseDate: '', groupLabel: row.groupLabel,
              reason: row.statusLabel
            });
          });
        } else {
          previousDate = date;
        }
      });
    });

    // Rebuild the map after consecutive-day validation so invalid decisions
    // never reserve staff or silently remove their correction entitlement.
    Object.keys(releaseMap).forEach(date => delete releaseMap[date]);
    scheduleRows.filter(row => row.status === 'released').forEach(row => {
      const date = String(row.releaseDate || row.savedReleaseDate || '').replace(/-/g, '/');
      if (!date) return;
      (row.subjectMatchKeys || []).forEach(subjectKey => {
        addToken(
          date, row.groupId, row.stageId, normalizeKey(subjectKey),
          row.releaseScope || ''
        );
      });
    });

    // Recommend correction-release dates against the real 9–11 committee demand only.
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
            if (normalized) map[date].add('__release__:' + row.groupId + '|' + row.stageId + '|' + normalized +
              (row.releaseScope ? '|' + row.releaseScope : ''));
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
            const teacherKeys = getTeacherGradingReleaseSubjectKeys(teacher, {
              grade11Grouped: row.releaseScope === 'grade11-specialty'
            }).map(normalizeKey);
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
              teacherCanMonitorExamStage(teacher, committee.stageId || committee.grade) &&
              !isCoreTeacherUnavailableOnDate(teacher, date) &&              !isTeacherAssignedToSpecialCommitteeOnDate(teacher.id, date, committee) &&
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

        return {
          score: missingMonitors * 1000000,
          correctionLoadBalance,
          maximumCorrectionLoad,
          missingMonitors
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
            current.missingMonitors + ' مقعد مراقبة.';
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
  analyzeGradingReleaseDates(committees, teacherRoster, scheduleRows, baseReleaseMap = {}) {
    const coreStages = new Set(['grade9','grade10','grade11']);
    const source = (Array.isArray(committees) ? committees : []).filter(item =>
      item && coreStages.has(String(item.stageId || ''))
    );
    const roster = (Array.isArray(teacherRoster) ? teacherRoster : [])
      .filter(teacher => teacher && teacher.id);
    const rows = Array.isArray(scheduleRows) ? scheduleRows : [];
    const result = [];
    if (!source.length || !roster.length || !rows.length) {
      return {
        ok:false,
        recommendations:[],
        reason:'لا تتوفر لجان نشطة ومعلمون وقرارات تفريغ كافية لتحليل ضغط الأيام.'
      };
    }

    const normalizeDate = value => String(value || '').slice(0,10).replace(/-/g,'/');
    const isPaidCommittee=item=>typeof isGrade12CommitteeRecord==='function'
      ? isGrade12CommitteeRecord(item)
      : (String(item?.stageId||'')==='grade12'||/ثاني عشر/.test(String(item?.grade||'')));
    // Use the pending candidate's paid Grade 12 rows when a new distribution is open;
    // otherwise use the saved official Grade 12 duties. The same-date exclusion
    // must apply to core-seat matching as well as to reserve selection.
    const paidGrade12Source=Array.isArray(state.pendingDistributionProposal?.grade12Committees)
      ?state.pendingDistributionProposal.grade12Committees
      :(Array.isArray(state.assignments)?state.assignments:[]);
    const proposedGrade12=paidGrade12Source.filter(isPaidCommittee);
    const proposedPaidTeacherDates=new Set();
    proposedGrade12.forEach(committee=>{
      const date=normalizeDate(committee?.date);
      if(!date)return;
      [committee?.inv1?.id||committee?.inv1Id,committee?.inv2?.id||committee?.inv2Id]
        .filter(Boolean).forEach(id=>proposedPaidTeacherDates.add(String(id)+'|'+date));
    });
    const dates = [...new Set(source.map(item => normalizeDate(item.date)).filter(Boolean))].sort();
    const committeesByDate = new Map();
    source.forEach(committee => {
      const date = normalizeDate(committee.date);
      if (!committeesByDate.has(date)) committeesByDate.set(date,[]);
      committeesByDate.get(date).push(committee);
    });
    const releaseMapClone = sourceMap => {
      const copy = {};
      Object.entries(sourceMap || {}).forEach(([date,tokens]) => {
        copy[normalizeDate(date)] = new Set(tokens instanceof Set ? [...tokens] : Array.isArray(tokens) ? tokens : []);
      });
      return copy;
    };
    const analysisMap = releaseMapClone(baseReleaseMap);
    const addReleaseTokens = (map,row,date) => {
      if (!date) return;
      if (!map[date]) map[date]=new Set();
      (row.subjectMatchKeys || []).forEach(subjectKey => {
        const normalized=normalizeTeacherExamSubject(subjectKey).replace(/\s+/g,' ').trim();
        if(normalized)map[date].add('__release__:'+row.groupId+'|'+row.stageId+'|'+normalized+
          (row.releaseScope?'|'+row.releaseScope:''));
      });
    };
    const eligible = (teacher,committee,date,map,floorChecker) => {
      const requiredNationality = String(getRequiredMonitorNationality(committee) || '').trim();
      const nationality = String(teacher?.nat || teacher?.nationality || '').trim();
      const hasResolvableClassification = teacher.classificationNeedsReview !== true ||
        !!getTeacherDirectorySubjectClassification(teacher.subject);
      return hasResolvableClassification &&
        teacherCanMonitorExamStage(teacher,committee.stageId||committee.grade) &&
        (!requiredNationality || (nationality === requiredNationality && teacher.nationalityNeedsReview !== true)) &&
        !isCoreTeacherUnavailableOnDate(teacher,date) &&
        !proposedPaidTeacherDates.has(String(teacher.id)+'|'+normalizeDate(date)) &&
        !isTeacherAssignedToSpecialCommitteeOnDate(teacher.id,date,committee) &&
        !this.isExcused(teacher,date) &&
        !this.isSubjectConflict(teacher,committee) &&
        !this.isGradingReleaseDay(teacher,date,map) &&
        !floorChecker(teacher,committee);
    };

    const floorChecker=this.createFloorMonitorConflictChecker(source);
    const fixedReleasedRows=rows.filter(row=>row.status==='released'&&row.releaseDate);
    const plannedRows=[];
    const priorityRows=rows.filter(row =>
      !row.policyLocked && ['pending','invalid'].includes(String(row.status||'')) &&
      Number(row.teacherCount||0)>0 && normalizeDate(row.examDate)
    ).sort((a,b)=>
      Number(b.teacherCount||0)-Number(a.teacherCount||0) ||
      normalizeDate(a.examDate).localeCompare(normalizeDate(b.examDate)) ||
      String(a.key).localeCompare(String(b.key))
    );

    const hasAdjacentRelease=(row,date) => {
      const relatives=[...fixedReleasedRows,...plannedRows].filter(item =>
        String(item.groupId||'')===String(row.groupId||'') &&
        String(item.stageId||'')===String(row.stageId||'') &&
        normalizeDate(item.releaseDate||item.recommendedReleaseDate)
      );
      return relatives.some(item=>{
        const other=normalizeDate(item.releaseDate||item.recommendedReleaseDate);
        if(other===date)return false;
        const earlier=other<date?other:date, later=other<date?date:other;
        return getSchoolWorkingDayOffset(earlier,later)===0;
      });
    };

    const evaluateCandidate=(row,date) => {
      if(hasAdjacentRelease(row,date))return {
        date,shortage:9999,reserveShortage:9999,slack:-9999,
        available:0,required:0,reserveRequired:0,reserveAvailable:0,
        reserveAdditionalAvailable:0,releasedTeachers:0,blocked:true
      };
      const map=releaseMapClone(analysisMap);
      addReleaseTokens(map,row,date);
      const dayCommittees=committeesByDate.get(date)||[];
      const plannedByUid=new Map(dayCommittees.map(committee=>[
        String(committee.uid),
        {...committee,inv1:null,inv2:null}
      ]));
      const seats=[];
      const fixedIds=new Set();
      const fixedUsesByTeacher=new Map();
      let invalidFixed=0;


      dayCommittees.forEach(committee=>{
        const required=getRequiredMonitorCount(committee);
        const lock=(state.lockedCommittees||{})[String(committee.uid)]||{};
        if(required<2&&lock.inv2Id)invalidFixed++;
        [['inv1',lock.inv1Id],['inv2',lock.inv2Id]].forEach(([slot,rawId],index)=>{
          if(index>=required||!rawId)return;
          const id=String(rawId);
          const uses=fixedUsesByTeacher.get(id)||[];
          uses.push({committee,slot,id});
          fixedUsesByTeacher.set(id,uses);
        });
        for(let index=0;index<required;index++){
          const slot=index===0?'inv1':'inv2';
          if(lock[slot+'Id'])continue;
          seats.push({committee,slot});
        }
      });

      fixedUsesByTeacher.forEach((uses,id)=>{
        if(uses.length>1){
          // A duplicate manual pin invalidates every occurrence. Keep each
          // affected seat open so a different eligible teacher may cover it.
          uses.forEach(use=>seats.push({committee:use.committee,slot:use.slot}));
          return;
        }
        const use=uses[0];
        const teacher=roster.find(item=>String(item.id)===id);
        if(!teacher||!eligible(teacher,use.committee,date,map,floorChecker)){
          // A stale, absent, excused or otherwise ineligible lock is not treated
          // as an unfillable seat; the matching pass must try a safe replacement.
          seats.push({committee:use.committee,slot:use.slot});
          return;
        }
        fixedIds.add(id);
        const planned=plannedByUid.get(String(use.committee.uid));
        if(planned)planned[use.slot]={...teacher};
      });

      const remainingTeachers=roster.filter(teacher=>!fixedIds.has(String(teacher.id)));
      const matrix=remainingTeachers.map(teacher=>seats.map(seat=>
        eligible(teacher,seat.committee,date,map,floorChecker)
      ));
      const eligibleCounts=matrix.map(values=>values.filter(Boolean).length);
      const order=remainingTeachers.map((teacher,index)=>index).sort((a,b)=>
        eligibleCounts[a]-eligibleCounts[b] ||
        String(remainingTeachers[a].id).localeCompare(String(remainingTeachers[b].id))
      );
      const seatOwner=Array(seats.length).fill(-1);
      const teacherSeat=Array(remainingTeachers.length).fill(-1);
      const augment=(teacherIndex,seenSeats)=>{
        for(let seat=0;seat<seats.length;seat++){
          if(!matrix[teacherIndex][seat]||seenSeats.has(seat))continue;
          seenSeats.add(seat);
          const owner=seatOwner[seat];
          if(owner<0||augment(owner,seenSeats)){
            seatOwner[seat]=teacherIndex;
            teacherSeat[teacherIndex]=seat;
            return true;
          }
        }
        return false;
      };
      let matched=0;
      order.forEach(index=>{
        if(teacherSeat[index]>=0)return;
        if(augment(index,new Set()))matched++;
      });
      seatOwner.forEach((teacherIndex,seatIndex)=>{
        if(teacherIndex<0)return;
        const seat=seats[seatIndex];
        const planned=plannedByUid.get(String(seat.committee.uid));
        if(planned)planned[seat.slot]={...remainingTeachers[teacherIndex]};
      });
      const required=seats.length;
      // An invalid extra locked seat and a vacant required seat are two
      // validation defects, but not two unfilled committee seats. Report the
      // larger seat deficit once; final validation still rejects the invalid
      // extra lock through its dedicated violation.
      const shortage=Math.max(invalidFixed,Math.max(0,required-matched));
      const available=eligibleCounts.filter(count=>count>0).length;
      const releasedTeachers=roster.filter(teacher=>this.isGradingReleaseDay(teacher,date,map)).length;

      // Re-score the same candidate day against the live mobile-reserve planner.
      // This reuses its nationality, subject, Grade 12, absence, correction and
      // floor-duty rules, and never writes the generated plan into official state.
      let reserveRequired=null,reserveAvailable=null,reserveShortage=null,reserveAdditionalAvailable=null,reserveEvaluationAvailable=false;
      const standbyPlanner=window.ExamDistributionEngine?.StandbyAllocator;
      if(shortage===0&&typeof standbyPlanner?.plan==='function'){
        try{
          const plannedDay=[...plannedByUid.values()];
          const plannedByKey=new Map(plannedDay.map(item=>[String(item.uid),item]));
          const plannedAll=source.map(committee=>
            normalizeDate(committee.date)===date
              ? (plannedByKey.get(String(committee.uid))||committee)
              : committee
          );
          // StandbyAllocator builds a deduplicated ledger directly from the
          // candidate 9–11 committees, actual Grade 12 assignments, special
          // sessions and floor duties. Supplying a second synthesized workload
          // snapshot here would count those same duties twice and distort the
          // reserve ranking. An empty optional stats list deliberately lets the
          // planner derive the full scenario from its authoritative ledgers.
          const reservePlan=standbyPlanner.plan(
            plannedAll,
            roster,
            map,
            [],
            state.standbyRequiredPerPeriod ?? 1,
            proposedGrade12
          );
          const dayPeriods=(reservePlan?.periods||[]).filter(period=>normalizeDate(period.date)===date);
          reserveRequired=dayPeriods.reduce((sum,period)=>sum+Number(period.required||0),0);
          reserveAvailable=dayPeriods.reduce((sum,period)=>sum+(Array.isArray(period.basic)?period.basic.length:0),0);
          reserveShortage=dayPeriods.reduce((sum,period)=>sum+Number(period.shortage||0),0);
          reserveAdditionalAvailable=dayPeriods.reduce((sum,period)=>sum+(Array.isArray(period.additional)?period.additional.length:0),0);
          reserveEvaluationAvailable=dayPeriods.length>0;
        }catch(_){
          // Any failed or partial projection remains explicitly unverified.
          reserveRequired=null;
          reserveAvailable=null;
          reserveShortage=null;
          reserveAdditionalAvailable=null;
          reserveEvaluationAvailable=false;
        }
      }
      return {
        date,shortage,slack:available-required,available,required,
        reserveRequired,reserveAvailable,reserveShortage,reserveAdditionalAvailable,reserveEvaluationAvailable,
        releasedTeachers,blocked:false
      };
    };

    for(const row of priorityRows){
      const examDate=normalizeDate(row.examDate);
      const candidates=dates.filter(date=>{
        const offset=getSchoolWorkingDayOffset(examDate,date);
        return offset!==null&&offset>=0;
      });
      const evaluations=candidates.map(date=>evaluateCandidate(row,date))
        .filter(item=>!item.blocked);
      evaluations.sort((a,b)=>
        a.shortage-b.shortage ||
        (a.reserveEvaluationAvailable?a.reserveShortage:Number.MAX_SAFE_INTEGER)-
          (b.reserveEvaluationAvailable?b.reserveShortage:Number.MAX_SAFE_INTEGER) ||
        b.slack-a.slack ||
        Number(b.reserveAdditionalAvailable||0)-Number(a.reserveAdditionalAvailable||0) ||
        a.releasedTeachers-b.releasedTeachers ||
        a.date.localeCompare(b.date)
      );
      const best=evaluations[0]||null;
      if(!best){
        result.push({
          key:String(row.key),groupId:row.groupId,stageId:row.stageId,
          recommendedReleaseDate:'',shortage:null,reserveShortage:null,
          available:0,required:0,reserveRequired:null,reserveAvailable:null,
          reason:'لا يوجد يوم عمل تالٍ للاختبار ضمن نطاق الجدول، أو أن جميع الأيام المتاحة تتعارض مع تثبيت يدوي غير صالح.'
        });
        continue;
      }
      const recommendation={
        key:String(row.key),groupId:row.groupId,stageId:row.stageId,
        recommendedReleaseDate:best.date,shortage:best.shortage,
        available:best.available,required:best.required,
        reserveRequired:best.reserveRequired,reserveAvailable:best.reserveAvailable,
        reserveShortage:best.reserveShortage,reserveEvaluationAvailable:best.reserveEvaluationAvailable,
        reserveAdditionalAvailable:best.reserveAdditionalAvailable,
        slack:best.slack,releasedTeachers:best.releasedTeachers,
        reason:best.shortage
          ? 'أفضل يوم متاح مبدئياً، لكن بقي عجز تقديري قدره '+best.shortage+' مقعد/مقاعد مراقبة.'
          : (!best.reserveEvaluationAvailable
            ? 'اكتملت مقاعد اللجان، لكن تعذر التحقق من الاحتياط الأساسي لهذا اليوم؛ لا تعتبر التوصية مكتملة حتى مراجعة خطة الاحتياط.'
            : (best.reserveShortage>0
              ? 'تغطي اللجان كلها، لكن الاحتياط الأساسي ناقص '+best.reserveShortage+' مراقب/مراقبين في فترات ذلك اليوم.'
              : 'تم اختيار اليوم الذي يغطي اللجان والاحتياط الأساسي بأفضل هامش متاح؛ القرار النهائي لمدير النظام.'))
      };
      result.push(recommendation);
      if(!analysisMap[best.date])analysisMap[best.date]=new Set();
      addReleaseTokens(analysisMap,row,best.date);
      plannedRows.push({...row,recommendedReleaseDate:best.date});
    }

    return {
      ok:result.length>0&&result.every(item=>
        item.recommendedReleaseDate&&item.shortage===0&&
        item.reserveEvaluationAvailable===true&&item.reserveShortage===0
      ),
      recommendations:result,
      analyzedDays:dates.length,
      analyzedRows:result.length,
      note:'هذه توصيات حسابية غير معتمدة. لم يتغير أي قرار تفريغ أو توزيع محفوظ.'
    };
  },
  validateSchedule(committees, releaseMap, options = {}) {
    const violations = [];
    const warnings = [];
    const requiresReview = [];
    const byTeacherDate = {};
    const missingSecondSeats = [];
    const externalMonitorIds = new Set();
    const roster = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
    const directoryTeacherIds = new Set(roster.map(teacher => String(teacher?.id || '')).filter(Boolean));
    const secondPeriodByDate = new Map();
    const isSecondPeriodCommittee = row => {
      const date = String(row?.date || '').slice(0,10).replace(/-/g,'/');
      if (!date) return false;
      if (!secondPeriodByDate.has(date)) {
        const dayRows = committees.filter(item =>
          String(item?.date || '').slice(0,10).replace(/-/g,'/') === date);
        const groups = typeof getExamPeriodGroups === 'function'
          ? getExamPeriodGroups(dayRows).slice().sort((a,b) =>
              Number(a.startMin || 0) - Number(b.startMin || 0))
          : [];
        const second = groups.length >= 2 ? groups[1] : null;
        const secondId = String(second?.periodId ||
          String(second?.key || '').split('|').slice(1).join('|'));
        secondPeriodByDate.set(date, secondId);
      }
      const periodId = String(row?.periodId || getExamPeriodId(row) || '');
      return !!periodId && !!secondPeriodByDate.get(date) &&
        periodId === secondPeriodByDate.get(date);
    };
    const hasCorrectionAfternoonOverride = (row, teacherId) =>
      isSecondPeriodCommittee(row) &&
      Array.isArray(row?.manualCorrectionAfternoonOverrideTeacherIds) &&
      row.manualCorrectionAfternoonOverrideTeacherIds.map(String).includes(String(teacherId || ''));
    // Index existing same-day assignments once. The previous validation path
    // rescanned every committee for each eligible teacher, for every committee
    // whose monitor pair had the same known nationality (O(committees² × roster)).
    // This index answers the exact same question in constant time without
    // relaxing or changing any of the one-duty-per-day or mixed-pair rules.
    const assignedTeacherUidsByDate = new Map();
    committees.forEach(committee => {
      const date = committee?.date;
      if (!assignedTeacherUidsByDate.has(date)) assignedTeacherUidsByDate.set(date, new Map());
      const dayAssignments = assignedTeacherUidsByDate.get(date);
      [committee?.inv1?.id, committee?.inv2?.id].forEach(id => {
        if (id === undefined || id === null || id === '') return;
        if (!dayAssignments.has(id)) dayAssignments.set(id, new Set());
        dayAssignments.get(id).add(committee.uid);
      });
    });

    committees.forEach(c => {
      // Dashboard-only overrides are stored on the accepted committee assignment.
      // The allocator and its stage/date policy helpers intentionally remain unchanged.
      const dashboardOverride = c.dashboardManualOverride &&
        (c.dashboardManualOverride.requiredMonitorCount === 1 || c.dashboardManualOverride.requiredMonitorCount === 2)
        ? c.dashboardManualOverride : null;
      const requiredMonitorCount = dashboardOverride
        ? dashboardOverride.requiredMonitorCount
        : getRequiredMonitorCount(c);
      const requiredNationality = dashboardOverride
        ? (dashboardOverride.requiredMonitorCount === 1 &&
            dashboardOverride.nationalityOverride !== true &&
            getRequiredMonitorCount(c) === 1
            ? getRequiredMonitorNationality(c) : '')
        : getRequiredMonitorNationality(c);
      if (!c.inv1) {
        violations.push(`نقص المراقب الأول في ${c.committeeLabel} (${c.subject})`);
        return;
      }
      const hasAdminDutyOverride = (row, teacherId) =>
        (Array.isArray(row?.adminManualDutyOverrideTeacherIds) &&
          row.adminManualDutyOverrideTeacherIds.map(String).includes(String(teacherId || ''))) ||
        (options.allowPageSignatureExceptions === true &&
          Array.isArray(row?.adminManualSignatureExceptionTeacherIds) &&
          row.adminManualSignatureExceptionTeacherIds.map(String).includes(String(teacherId || '')));
      if (requiredNationality && c.inv1.externalManual !== true &&
          !hasAdminDutyOverride(c,c.inv1.id) &&
          (c.inv1.nat !== requiredNationality || c.inv1.nationalityNeedsReview === true)) {
        violations.push('يجب أن يكون المراقب الوحيد ' + requiredNationality + ' وفق إعداد المرحلة والتاريخ: ' + c.committeeLabel + ' يوم ' + c.date);
      }
      if (requiredMonitorCount === 2 && !c.inv2) {
        missingSecondSeats.push({ uid: c.uid, committeeLabel: c.committeeLabel, stageId: c.stageId || '', grade: c.grade || '', committeeNum: c.committeeNum, subject: c.subject || 'المادة غير محددة', day: c.day || '', date: c.date || '' });
        const vacancyStage = c.grade || c.stageId || 'مرحلة غير محددة';
        const vacancyDay = c.day || 'اليوم غير محدد';
        warnings.push(`مقعد المراقب الثاني ناقص — ${vacancyStage} — ${c.committeeLabel} — المادة: ${c.subject || 'غير محددة'} — اليوم: ${vacancyDay} — التاريخ: ${c.date || 'غير محدد'}`);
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
        const eligibleCandidates = roster.filter(t =>
          t.id !== c.inv1.id && t.id !== c.inv2.id &&
          ['عماني', 'وافد'].includes(t.nat) &&
          t.nationalityNeedsReview !== true && t.classificationNeedsReview !== true &&
          t.subject && !String(t.subject).includes('يلزم تحديد التخصص') &&
          teacherCanMonitorExamStage(t, c.stageId || c.grade) &&
          !isCoreTeacherUnavailableOnDate(t, c.date) &&
          !isTeacherAssignedToSpecialCommitteeOnDate(t.id, c.date, c) &&
          !this.isExcused(t, c.date) && !this.isSubjectConflict(t, c) &&
          !this.isGradingReleaseDay(t, c.date, releaseMap) &&
          ![...(assignedTeacherUidsByDate.get(c.date)?.get(t.id) || [])].some(uid => uid !== c.uid)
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
        if (options.enforceCoreScope === true && !hasAdminDutyOverride(c,inv.id)) {
          if (!teacherCanMonitorExamStage(inv, c.stageId || c.grade)) {
            violations.push('بيانات أحد المراقبين غير موجودة في دليل المدرسة.');
          }
          const hasSpecialCommitteeDuty =
            isTeacherAssignedToSpecialCommitteeOnDate(inv.id, c.date, c);
          const approvedSpecialCommitteeOverlap =
            window.ExamSpecialCommittee?.hasAdminApprovedOverlapWithDuty?.(
              String(inv.id),c.date,c
            ) === true;
          if (isCoreTeacherUnavailableOnDate(inv, c.date, c) ||
              (hasSpecialCommitteeDuty && !approvedSpecialCommitteeOverlap)) {
            violations.push('المعلم ' + inv.name + ' مخصص للثاني عشر أو مكلف فيه في اليوم نفسه.');
          }
        }
        if (!hasAdminDutyOverride(c,inv.id)) {
          if (!['عماني', 'وافد'].includes(inv.nat) || inv.nationalityNeedsReview === true) {
            requiresReview.push(`تأكيد جنسية ${inv.name} في ${c.committeeLabel}`);
          }
          const hasExplicitSubjectClassification = !!getTeacherDirectorySubjectClassification(inv.subject);
          if ((inv.classificationNeedsReview === true && !hasExplicitSubjectClassification) ||
              !inv.subject || String(inv.subject).includes('غير محدد') ||
              String(inv.subject).includes('يلزم تحديد التخصص')) {
            requiresReview.push(`تأكيد تخصص ${inv.name} في ${c.committeeLabel}`);
          }
        }
        if (!hasAdminDutyOverride(c,inv.id)) {
          if (this.isSubjectConflict(inv, c)) violations.push(`تعارض تخصص (${inv.name}) في ${c.committeeLabel}`);
          if (this.isExcused(inv, c.date)) violations.push(`تعارض استثناء (${inv.name}) يوم ${c.date}`);
        }
        if (!hasAdminDutyOverride(c,inv.id) &&
            !hasCorrectionAfternoonOverride(c,inv.id) &&
            this.isGradingReleaseDay(inv, c.date, releaseMap)) {
          violations.push(`ممنوع تكليف ${inv.name} بالمراقبة في يوم تصحيح مادته: ${c.date}`);
        }
        const key = `${inv.id}|${c.date}`;
        if (!byTeacherDate[key]) byTeacherDate[key] = [];
        byTeacherDate[key].push(c);
      });
    });

    Object.entries(byTeacherDate).forEach(([key, list]) => {
      if (list.length <= 1) return;
      const teacherId = key.split('|')[0];
      const explicitlyMarked = list.every(item =>
        Array.isArray(item.manualSameDayAssignmentOverrideTeacherIds) &&
        item.manualSameDayAssignmentOverrideTeacherIds.map(String).includes(String(teacherId))
      );
      const explicitlyAdminMarked = list.every(item =>
        Array.isArray(item.adminManualSameDayAssignmentOverrideTeacherIds) &&
        item.adminManualSameDayAssignmentOverrideTeacherIds.map(String).includes(String(teacherId))
      );
      const explicitlySignatureApproved = options.allowPageSignatureExceptions === true &&
        list.every(item =>
          Array.isArray(item.adminManualSignatureSameDayExceptionTeacherIds) &&
          item.adminManualSignatureSameDayExceptionTeacherIds.map(String).includes(String(teacherId))
        );
      const intervals = list.map(item => ({ start:Number(item.startMin), end:Number(item.endMin) }))
        .sort((a,b) => a.start-b.start || a.end-b.end);
      const hasReliableIntervals = intervals.every(item =>
        Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start
      );
      let furthestEnd = -Infinity;
      let overlaps = !hasReliableIntervals;
      intervals.forEach(item => {
        // Compare with the furthest prior end, not only the previous row:
        // nested intervals (08–12, 09–10, 11–13) must still be rejected.
        if (item.start < furthestEnd) overlaps = true;
        furthestEnd = Math.max(furthestEnd, item.end);
      });
      const distinctCommitteeCount = new Set(list.map(item => String(item.uid || ''))).size;
      if ((!explicitlyMarked && !explicitlySignatureApproved) ||
          distinctCommitteeCount !== list.length || !hasReliableIntervals ||
          (overlaps && !explicitlyAdminMarked && !explicitlySignatureApproved)) {
        violations.push(`ممنوع تكليف المعلم بأكثر من لجنة في اليوم نفسه أو في فترتين متداخلتين: ${list[0].date}`);
      }
    });

    // Grade 12 is a paid one-off duty: each directory teacher may receive
    // at most one Grade 12 committee assignment across the entire exam period.
    const grade12ByTeacher = new Map();
    const grade12RowsByTeacher = new Map();
    committees.filter(isGrade12CommitteeRecord).forEach(committee => {
      [committee.inv1, committee.inv2].filter(inv => inv && inv.externalManual !== true).forEach(inv => {
        const id = String(inv.id || '');
        if (!id) return;
        if (!grade12ByTeacher.has(id)) grade12ByTeacher.set(id, new Set());
        grade12ByTeacher.get(id).add(String(committee.uid));
        const rows = grade12RowsByTeacher.get(id) || [];
        rows.push(committee);
        grade12RowsByTeacher.set(id, rows);
      });
    });
    grade12ByTeacher.forEach((committeeIds, teacherId) => {
      const rows = grade12RowsByTeacher.get(teacherId) || [];
      const explicitlyAdminApproved = rows.length > 1 && rows.every(row =>
        Array.isArray(row.adminManualGrade12MultiCommitteeOverrideTeacherIds) &&
        row.adminManualGrade12MultiCommitteeOverrideTeacherIds.map(String).includes(String(teacherId))
      );
      const explicitlySignatureApproved = options.allowPageSignatureExceptions === true &&
        rows.length > 1 && rows.every(row =>
          Array.isArray(row.adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds) &&
          row.adminManualSignatureGrade12MultiCommitteeExceptionTeacherIds.map(String).includes(String(teacherId))
        );
      if (committeeIds.size > 1 && !explicitlyAdminApproved && !explicitlySignatureApproved) {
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
