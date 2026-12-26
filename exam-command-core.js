// =========================================================================
// MODULE 1: Security & Formatting Utilities
// =========================================================================
const EXAM_COMMITTEES_VIEWER_MODE = new URLSearchParams(location.search).get("mode") === "viewer";

const SecurityUtils = {
  escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },
  nowStamp() {
    return new Date().toLocaleString('ar-OM', { hour12: false });
  }
};

// =========================================================================
// MODULE 2: Exam Configuration (Immutable Master Schedule & 24h Times)
// =========================================================================
const ExamConfig = (() => {
  const HOURS_REPORT_SETTINGS = Object.freeze({
    defaultCommitteeHours: 2,
    defaultQuotaHours: 12,
    correctionAndFloorCountAsMonitoringDays: false
  });
  const SUBJECT_OPTIONS = [
    'غير محدد (يراقب الكل)',
    'الرياضيات',
    'اللغة الإنجليزية',
    'اللغة العربية',
    'التربية الإسلامية',
    'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)',
    'الفيزياء',
    'الكيمياء',
    'الأحياء',
    'العلوم البيئية',
    'الجغرافيا الاقتصادية',
    'التاريخ',
    'تقنية المعلومات',
    'الرياضة المدرسية',
    'الفنون التشكيلية',
    'المهارات الموسيقية',
    'المهارات الحياتية',
    'غير محدد (يلزم تحديد التخصص)',
    'أخصائي',
    'فني',
    'إداري / أخرى'
  ];

  const EXAM_DATES_ORDER = [
    '2026/12/20', '2026/12/21', '2026/12/22', '2026/12/23', '2026/12/24',
    '2026/12/27', '2026/12/28', '2026/12/29', '2026/12/30'
  ];

  const EXAM_DATES_LABELS = {
    '2026/12/20': 'الأحد 2026/12/20',
    '2026/12/21': 'الاثنين 2026/12/21',
    '2026/12/22': 'الثلاثاء 2026/12/22',
    '2026/12/23': 'الأربعاء 2026/12/23',
    '2026/12/24': 'الخميس 2026/12/24',
    '2026/12/27': 'الأحد 2026/12/27',
    '2026/12/28': 'الاثنين 2026/12/28',
    '2026/12/29': 'الثلاثاء 2026/12/29',
    '2026/12/30': 'الأربعاء 2026/12/30'
  };

  const G9_COMMITTEES = [1, 2, 3, 4, 5, 6];
  const G10_COMMITTEES = [7, 8, 9, 10, 11, 12, 13, 14];
  const G11_COMMITTEES = [15, 16, 17, 18, 19, 20, 21];
  // Grade 12 shares the canonical stage registry; real sections are configured by the administrator.
  const G12_COMMITTEES = [];
  const EXAMS_G12 = [];

  function getClassLabel(grade, num) {
    if (grade === 'تاسع') return `تاسع ${num}`;
    if (grade === 'عاشر') return `عاشر ${num - 6}`;
    if (grade === 'حادي عشر') return `حادي عشر ${num - 14}`;
    if (grade === 'ثاني عشر') {
      const section = G12_COMMITTEES.indexOf(num);
      return `ثاني عشر ${section >= 0 ? section + 1 : num - 21}`;
    }
    return `صف ${num}`;
  }

  const EXAMS_G9 = [
    { id: 'g9_1', grade: 'تاسع', day: 'الأحد', date: '2026/12/20', start: '08:00', end: '09:30', startMin: 480, endMin: 570, hours: 1.5, subject: 'الرياضيات', subjKeys: ['الرياضيات'] },
    { id: 'g9_2', grade: 'تاسع', day: 'الاثنين', date: '2026/12/21', start: '08:00', end: '09:30', startMin: 480, endMin: 570, hours: 1.5, subject: 'الدراسات الاجتماعية', subjKeys: ['الدراسات الاجتماعية'] },
    { id: 'g9_3', grade: 'تاسع', day: 'الثلاثاء', date: '2026/12/22', start: '08:00', end: '10:00', startMin: 480, endMin: 600, hours: 2.0, subject: 'اللغة الإنجليزية', subjKeys: ['اللغة الإنجليزية'] },
    { id: 'g9_4', grade: 'تاسع', day: 'الأربعاء', date: '2026/12/23', start: '08:00', end: '09:30', startMin: 480, endMin: 570, hours: 1.5, subject: 'الكيمياء', subjKeys: ['الكيمياء'] },
    { id: 'g9_5', grade: 'تاسع', day: 'الخميس', date: '2026/12/24', start: '08:00', end: '10:00', startMin: 480, endMin: 600, hours: 2.0, subject: 'اللغة العربية', subjKeys: ['اللغة العربية'] },
    { id: 'g9_6', grade: 'تاسع', day: 'الأحد', date: '2026/12/27', start: '08:00', end: '09:30', startMin: 480, endMin: 570, hours: 1.5, subject: 'الفيزياء', subjKeys: ['الفيزياء'] },
    { id: 'g9_7', grade: 'تاسع', day: 'الاثنين', date: '2026/12/28', start: '08:00', end: '10:00', startMin: 480, endMin: 600, hours: 2.0, subject: 'التربية الإسلامية', subjKeys: ['التربية الإسلامية'] },
    { id: 'g9_8', grade: 'تاسع', day: 'الثلاثاء', date: '2026/12/29', start: '08:00', end: '09:30', startMin: 480, endMin: 570, hours: 1.5, subject: 'الأحياء', subjKeys: ['الأحياء'] }
  ];

  const EXAMS_G10 = [
    { id: 'g10_1', grade: 'عاشر', day: 'الأحد', date: '2026/12/20', start: '08:00', end: '10:30', startMin: 480, endMin: 630, hours: 2.5, subject: 'الرياضيات', subjKeys: ['الرياضيات'] },
    { id: 'g10_2', grade: 'عاشر', day: 'الاثنين', date: '2026/12/21', start: '08:00', end: '10:00', startMin: 480, endMin: 600, hours: 2.0, subject: 'الدراسات الاجتماعية', subjKeys: ['الدراسات الاجتماعية'] },
    { id: 'g10_3', grade: 'عاشر', day: 'الثلاثاء', date: '2026/12/22', start: '08:00', end: '10:30', startMin: 480, endMin: 630, hours: 2.5, subject: 'اللغة الإنجليزية', subjKeys: ['اللغة الإنجليزية'] },
    { id: 'g10_4', grade: 'عاشر', day: 'الأربعاء', date: '2026/12/23', start: '08:00', end: '10:00', startMin: 480, endMin: 600, hours: 2.0, subject: 'الكيمياء', subjKeys: ['الكيمياء'] },
    { id: 'g10_5', grade: 'عاشر', day: 'الخميس', date: '2026/12/24', start: '08:00', end: '11:00', startMin: 480, endMin: 660, hours: 3.0, subject: 'اللغة العربية', subjKeys: ['اللغة العربية'] },
    { id: 'g10_6', grade: 'عاشر', day: 'الأحد', date: '2026/12/27', start: '08:00', end: '10:00', startMin: 480, endMin: 600, hours: 2.0, subject: 'الفيزياء', subjKeys: ['الفيزياء'] },
    { id: 'g10_7', grade: 'عاشر', day: 'الاثنين', date: '2026/12/28', start: '08:00', end: '10:00', startMin: 480, endMin: 600, hours: 2.0, subject: 'التربية الإسلامية', subjKeys: ['التربية الإسلامية'] },
    { id: 'g10_8', grade: 'عاشر', day: 'الثلاثاء', date: '2026/12/29', start: '08:00', end: '10:00', startMin: 480, endMin: 600, hours: 2.0, subject: 'الأحياء', subjKeys: ['الأحياء'] }
  ];

  // 24-hour display enforced (11:00 - 13:00)
  const EXAMS_G11 = [
    { id: 'g11_1', grade: 'حادي عشر', day: 'الأحد', date: '2026/12/20', start: '08:00', end: '10:30', startMin: 480, endMin: 630, hours: 2.5, subject: 'الرياضيات (الأساسية / المتقدمة)', elective: false, subjKeys: ['الرياضيات'], trackOptions: ['الرياضيات الأساسية', 'الرياضيات المتقدمة'] },
    { id: 'g11_2', grade: 'حادي عشر', day: 'الاثنين', date: '2026/12/21', start: '08:00', end: '10:30', startMin: 480, endMin: 630, hours: 2.5, subject: 'اللغة الإنجليزية', elective: false, subjKeys: ['اللغة الإنجليزية'] },
    { id: 'g11_3', grade: 'حادي عشر', day: 'الاثنين', date: '2026/12/21', start: '11:00', end: '13:00', startMin: 660, endMin: 780, hours: 2.0, subject: 'الرياضة المدرسية / الفنون التشكيلية / المهارات الموسيقية', elective: true, subjKeys: ['الرياضة المدرسية', 'الفنون التشكيلية', 'المهارات الموسيقية'], trackOptions: ['الرياضة المدرسية', 'الفنون التشكيلية', 'المهارات الموسيقية'] },
    { id: 'g11_4', grade: 'حادي عشر', day: 'الثلاثاء', date: '2026/12/22', start: '08:00', end: '10:30', startMin: 480, endMin: 630, hours: 2.5, subject: 'الكيمياء', elective: true, subjKeys: ['الكيمياء'] },
    { id: 'g11_5', grade: 'حادي عشر', day: 'الثلاثاء', date: '2026/12/22', start: '11:00', end: '13:00', startMin: 660, endMin: 780, hours: 2.0, subject: 'الجغرافيا الاقتصادية', elective: true, subjKeys: ['الجغرافيا الاقتصادية', 'الدراسات الاجتماعية'] },
    { id: 'g11_6', grade: 'حادي عشر', day: 'الأربعاء', date: '2026/12/23', start: '08:00', end: '10:00', startMin: 480, endMin: 600, hours: 2.0, subject: 'التربية الإسلامية', elective: false, subjKeys: ['التربية الإسلامية'] },
    { id: 'g11_7', grade: 'حادي عشر', day: 'الخميس', date: '2026/12/24', start: '08:00', end: '11:00', startMin: 480, endMin: 660, hours: 3.0, subject: 'اللغة العربية', elective: false, subjKeys: ['اللغة العربية'] },
    { id: 'g11_8', grade: 'حادي عشر', day: 'الأحد', date: '2026/12/27', start: '08:00', end: '10:30', startMin: 480, endMin: 630, hours: 2.5, subject: 'الفيزياء', elective: true, subjKeys: ['الفيزياء'] },
    { id: 'g11_9', grade: 'حادي عشر', day: 'الأحد', date: '2026/12/27', start: '11:00', end: '13:00', startMin: 660, endMin: 780, hours: 2.0, subject: 'التاريخ (الحضارة الإسلامية)', elective: true, subjKeys: ['التاريخ', 'الدراسات الاجتماعية'] },
    { id: 'g11_10', grade: 'حادي عشر', day: 'الاثنين', date: '2026/12/28', start: '08:00', end: '10:00', startMin: 480, endMin: 600, hours: 2.0, subject: 'الدراسات الاجتماعية (هذا وطني)', elective: false, subjKeys: ['الدراسات الاجتماعية'] },
    { id: 'g11_11', grade: 'حادي عشر', day: 'الاثنين', date: '2026/12/28', start: '10:30', end: '12:30', startMin: 630, endMin: 750, hours: 2.0, subject: 'تقنية المعلومات', elective: true, subjKeys: ['تقنية المعلومات'] },
    { id: 'g11_12', grade: 'حادي عشر', day: 'الثلاثاء', date: '2026/12/29', start: '08:00', end: '10:30', startMin: 480, endMin: 630, hours: 2.5, subject: 'العلوم البيئية', elective: true, subjKeys: ['العلوم البيئية'] },
    { id: 'g11_13', grade: 'حادي عشر', day: 'الأربعاء', date: '2026/12/30', start: '08:00', end: '10:30', startMin: 480, endMin: 630, hours: 2.5, subject: 'الأحياء', elective: true, subjKeys: ['الأحياء'] }
  ];

  function getDefaultSchedule() {
    return [...EXAMS_G9, ...EXAMS_G10, ...EXAMS_G11, ...EXAMS_G12].map(ex => ({
      ...ex,
      stageId: ex.grade === 'تاسع' ? 'grade9' : (ex.grade === 'عاشر' ? 'grade10' : (ex.grade === 'حادي عشر' ? 'grade11' : 'grade12'))
    }));
  }

  function getDefaultStages() {
    return [
      { id: 'grade9', label: 'تاسع', sections: 6, committeeNumbers: G9_COMMITTEES.slice(), sortOrder: 9, tone: 'grade9' },
      { id: 'grade10', label: 'عاشر', sections: 8, committeeNumbers: G10_COMMITTEES.slice(), sortOrder: 10, tone: 'grade10' },
      { id: 'grade11', label: 'حادي عشر', sections: 7, committeeNumbers: G11_COMMITTEES.slice(), sortOrder: 11, tone: 'grade11' },
      { id: 'grade12', label: 'ثاني عشر', sections: 0, committeeNumbers: G12_COMMITTEES.slice(), sortOrder: 12, tone: 'grade12' }
    ];
  }

  function replaceStages(stages) {
    const byId = new Map(stages.map(stage => [stage.id, stage]));
    const g9 = byId.get('grade9'), g10 = byId.get('grade10'), g11 = byId.get('grade11'), g12 = byId.get('grade12');
    if (g9) G9_COMMITTEES.splice(0, G9_COMMITTEES.length, ...g9.committeeNumbers);
    if (g10) G10_COMMITTEES.splice(0, G10_COMMITTEES.length, ...g10.committeeNumbers);
    if (g11) G11_COMMITTEES.splice(0, G11_COMMITTEES.length, ...g11.committeeNumbers);
    if (g12) G12_COMMITTEES.splice(0, G12_COMMITTEES.length, ...g12.committeeNumbers);
  }

  function replaceSchedule(records) {
    const groups = {
      grade9: records.filter(ex => ex.stageId === 'grade9' || (!ex.stageId && ex.grade === 'تاسع')),
      grade10: records.filter(ex => ex.stageId === 'grade10' || (!ex.stageId && ex.grade === 'عاشر')),
      grade11: records.filter(ex => ex.stageId === 'grade11' || (!ex.stageId && ex.grade === 'حادي عشر')),
      grade12: records.filter(ex => ex.stageId === 'grade12' || (!ex.stageId && ex.grade === 'ثاني عشر'))
    };
    EXAMS_G9.splice(0, EXAMS_G9.length, ...groups.grade9.map(ex => ({ ...ex })));
    EXAMS_G10.splice(0, EXAMS_G10.length, ...groups.grade10.map(ex => ({ ...ex })));
    EXAMS_G11.splice(0, EXAMS_G11.length, ...groups.grade11.map(ex => ({ ...ex })));
    EXAMS_G12.splice(0, EXAMS_G12.length, ...groups.grade12.map(ex => ({ ...ex })));
    const dates = [...new Set(records.map(ex => ex.date))].sort();
    EXAM_DATES_ORDER.splice(0, EXAM_DATES_ORDER.length, ...dates);
    Object.keys(EXAM_DATES_LABELS).forEach(key => delete EXAM_DATES_LABELS[key]);
    dates.forEach(date => {
      const item = records.find(ex => ex.date === date);
      EXAM_DATES_LABELS[date] = (item?.day ? item.day + ' ' : '') + date;
    });
  }

  return {
    SUBJECT_OPTIONS, EXAM_DATES_ORDER, EXAM_DATES_LABELS, HOURS_REPORT_SETTINGS,
    G9_COMMITTEES, G10_COMMITTEES, G11_COMMITTEES, G12_COMMITTEES,
    EXAMS_G9, EXAMS_G10, EXAMS_G11, EXAMS_G12, getClassLabel,
    getDefaultSchedule, getDefaultStages, replaceStages, replaceSchedule
  };
})();

// Pure defaults and demo-data factories. These preserve the legacy global function names.
function defaultG11Selection() {
  const sel = {};
  ExamConfig.EXAMS_G11.forEach(ex => { sel[ex.id] = ExamConfig.G11_COMMITTEES.slice(); });
  return sel;
}

function defaultG11CommitteeSubjects() {
  const map = {};
  ExamConfig.EXAMS_G11.forEach(ex => {
    if (ex.trackOptions && ex.trackOptions.length) {
      map[ex.id] = {};
      ExamConfig.G11_COMMITTEES.forEach(num => {
        map[ex.id][num] = ex.trackOptions[0];
      });
    }
  });
  return map;
}

function getG11SubjectKeys(subject, exam) {
  const value = String(subject || '').trim();
  if (!value) return [];
  if (value.includes('الجغرافيا')) return ['الجغرافيا الاقتصادية'];
  if (value.includes('الحضارة')) return ['الحضارة الإسلامية'];
  if (value.includes('التاريخ')) return ['التاريخ'];
  if (value.includes('الرياضيات')) return ['الرياضيات'];
  if (value.includes('الفيزياء')) return ['الفيزياء'];
  if (value.includes('الكيمياء')) return ['الكيمياء'];
  if (value.includes('الأحياء')) return ['الأحياء'];
  if (value.includes('العلوم البيئية')) return ['العلوم البيئية'];
  if (value.includes('تقنية المعلومات')) return ['تقنية المعلومات'];
  if (value.includes('الرياضة المدرسية')) return ['الرياضة المدرسية'];
  if (value.includes('الفنون التشكيلية')) return ['الفنون التشكيلية'];
  if (value.includes('المهارات الموسيقية')) return ['المهارات الموسيقية'];
  if (value.includes('المهارات الحياتية')) return ['المهارات الحياتية'];
  if (value.includes('الدراسات الاجتماعية')) return ['الدراسات الاجتماعية'];
  return [value];
}

function makeSampleTeachers(omaniN, expatN) {
  const sampleSubjects = ['الرياضيات', 'اللغة الإنجليزية', 'اللغة العربية', 'التربية الإسلامية', 'الدراسات الاجتماعية (يشمل التاريخ والجغرافيا)', 'الفيزياء', 'الكيمياء', 'الأحياء', 'العلوم البيئية', 'تقنية المعلومات', 'أخصائي', 'فني'];
  const omani = [];
  for (let i = 1; i <= omaniN; i++) {
    omani.push({ id: `om_${i}`, name: `أ. معلم عماني ${i}`, nat: 'عماني', subject: sampleSubjects[i % sampleSubjects.length], excludedDates: [] });
  }
  const expat = [];
  for (let i = 1; i <= expatN; i++) {
    expat.push({ id: `ex_${i}`, name: `أ. معلم وافد ${i}`, nat: 'وافد', subject: sampleSubjects[i % 7], excludedDates: [] });
  }
  return { omani, expat };
}

function toTeacherAssignmentRecord(teacher) {
  return {
    id: teacher.id,
    name: teacher.name,
    nat: teacher.nat,
    subject: teacher.subject,
    nationalityNeedsReview: teacher.nationalityNeedsReview,
    classificationNeedsReview: teacher.classificationNeedsReview,
    directoryGroup: teacher.directoryGroup,
    directoryGroupLabel: teacher.directoryGroupLabel,
    ...(Array.isArray(teacher.stageIds) ? { stageIds: teacher.stageIds.slice() } : {})
  };
}

function normalizeG11ClassSettings(value) {
  const result = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  Object.entries(value).slice(0,1000).forEach(([examId, classes]) => {
    if (!classes || typeof classes !== 'object' || Array.isArray(classes)) return;
    const cleanClasses = {};
    Object.entries(classes).slice(0,100).forEach(([num, raw]) => {
      if (num === '_mode') {
        if (raw === 'all' || raw === 'varied') cleanClasses._mode = raw;
        return;
      }
      if (!raw || typeof raw !== 'object' || !['none','single','groups'].includes(raw.status)) return;
      const validTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''));
      const normalizedClass = {
        status: raw.status,
        subject: String(raw.subject || '').slice(0,120),
        groups: Array.isArray(raw.groups) ? raw.groups.slice(0,20).map((group,index) => ({
          id: String(group?.id || 'group-' + index).slice(0,80),
          name: String(group?.name || '').slice(0,80),
          subject: String(group?.subject || '').slice(0,120),
          room: String(group?.room || 'القاعة نفسها').slice(0,80)
        })) : []
      };
      if (validTime(raw.start)) normalizedClass.start = String(raw.start);
      if (validTime(raw.end)) normalizedClass.end = String(raw.end);
      if (['','auto','1','2','3'].includes(String(raw.periodId ?? '')) && raw.periodId != null) {
        normalizedClass.periodId = String(raw.periodId);
      }
      cleanClasses[num] = normalizedClass;
    });
    result[String(examId).slice(0,100)] = cleanClasses;
  });
  return result;
}

// Canonical grade/section label. It changes display only; committee IDs and source data stay untouched.
function examArabicCommitteeCountLabel(count) {
  const total = Math.max(0, Math.floor(Number(count) || 0));
  if (total === 0) return "لا توجد لجان";
  if (total === 1) return "لجنة واحدة";
  if (total === 2) return "لجنتان";
  if (total >= 3 && total <= 10) return total + " لجان";
  return total + " لجنة";
}

function examClassCode(grade, committeeNum) {
  const stage = typeof state !== "undefined" && Array.isArray(state.examStages)
    ? state.examStages.find(item => item.label === grade) : null;
  const section = stage && Array.isArray(stage.committeeNumbers)
    ? stage.committeeNumbers.indexOf(Number(committeeNum)) + 1 : Number(committeeNum);
  if (stage?.id === "grade9") return "9/" + String(section);
  if (stage?.id === "grade10") return "10/" + String(section);
  if (stage?.id === "grade11") return "11/" + String(section);
  if (stage?.id === "grade12") return "12/" + String(section);
  return String(grade) + " " + String(section > 0 ? section : committeeNum);
}

function examClassCodeMarkup(grade, committeeNum) {
  const value = SecurityUtils.escapeHtml(examClassCode(grade, committeeNum));
  const parts = value.split('/');
  if (parts.length !== 2) {
    return '<bdi class="exam-class-label-ltr" dir="ltr" lang="en" style="direction:ltr;unicode-bidi:bidi-override">' + value + '</bdi>';
  }
  const spoken = parts[0] + ' / ' + parts[1];
  return '<bdi class="exam-class-label-ltr" dir="ltr" lang="en" data-class-code="' + value +
    '" aria-label="' + spoken + '" style="direction:ltr;unicode-bidi:bidi-override">' +
    '<span class="exam-class-grade" dir="ltr">' + parts[0] + '</span>' +
    '<span class="exam-class-separator" dir="ltr">/</span>' +
    '<span class="exam-class-section" dir="ltr">' + parts[1] + '</span></bdi>';
}
