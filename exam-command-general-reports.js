/* Official General Invigilation Reports — read-only, shared source for Grades 9–11.
 * The module never writes to Exam Control state. Every export rebuilds its model
 * from the live schedule, teacher directory, committee assignments and standby plan.
 */
(function () {
  'use strict';

  const STAGE_IDS = ['grade9', 'grade10', 'grade11'];
  const STAGE_TONES = {
    grade9: '#0D9488',
    grade10: '#2563EB',
    grade11: '#7C3AED'
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function dateKey(value) {
    return String(value || '').slice(0, 10).replace(/-/g, '/');
  }

  function officialDayLabel(date) {
    const raw = (typeof ExamConfig !== 'undefined' && ExamConfig.EXAM_DATES_LABELS && ExamConfig.EXAM_DATES_LABELS[date]) || '';
    const dayName = raw ? raw.split(/\s+/)[0] : '';
    const parts = date.split('/');
    return (dayName ? dayName + ' ' : '') + String(parts[2] || '').padStart(2, '0') + '/' +
      String(parts[1] || '').padStart(2, '0');
  }

  function fullTeacherName(value) {
    return String(value || '').trim().replace(/\s+/g, ' ');
  }

  function teacherNameParts(value) {
    const parts = fullTeacherName(value).split(' ').filter(part => part && part !== 'بن');
    if (parts.length <= 3) return parts;
    return [parts[0], parts[1], parts[parts.length - 1]];
  }

  function teacherNameThree(value) {
    return teacherNameParts(value).join(' ');
  }

  function shortSingleSubject(value) {
    const subject = String(value || '').replace(/\s+/g, ' ').trim();
    const normalized = subject.replace(/[()（）]/g, ' ');
    const rules = [
      [/اللغة\s*العربية|العربية|عربي/u, 'عربي'],
      [/اللغة\s*الإنجليزية|اللغة\s*الانجليزية|الإنجليزية|الانجليزية|إنجليزي/u, 'إنجليزي'],
      [/التربية\s*الإسلامية|الحضارة\s*الإسلامية|الإسلامية|الاسلامية/u, 'إسلامية'],
      [/الدراسات\s*الاجتماعية|الدراسات/u, 'دراسات'],
      [/الجغرافيا/u, 'جغرافيا'],
      [/التاريخ|تاريخ/u, 'تاريخ'],
      [/الرياضيات|رياضيات/u, 'رياضيات'],
      [/الأحياء|الاحياء|أحياء/u, 'أحياء'],
      [/الكيمياء|كيمياء/u, 'كيمياء'],
      [/الفيزياء|فيزياء/u, 'فيزياء'],
      [/تقنية\s*المعلومات|التقنية|تقنية/u, 'تقنية'],
      [/هذا\s*وطني|وطني/u, 'وطني'],
      [/الفنون\s*التشكيلية|الفنون|فنون/u, 'فنون'],
      [/الرياضة\s*المدرسية|الرياضة|رياضة/u, 'رياضة'],
      [/المهارات\s*(الحياتية|الموسيقية)|مهارات/u, 'مهارات']
    ];
    for (const pair of rules) if (pair[0].test(normalized)) return pair[1];
    return subject || 'غير محدد';
  }

  function shortSubject(value) {
    const subject = String(value || '').replace(/\s+/g, ' ').trim();
    if (!subject) return 'غير محدد';
    // Grade 11 elective/group committees can contain multiple simultaneous
    // subject labels. Preserve every real subject instead of picking the first.
    const withoutParentheses = subject.replace(/[（(][^）)]*[）)]/g, ' ');
    const parts = withoutParentheses.split(/\s*(?:؛|\/|\|)\s*/u)
      .map(part => part.replace(/^.*?:\s*/u, '').trim())
      .filter(Boolean);
    if (parts.length > 1) {
      const labels = [...new Set(parts.map(shortSingleSubject))];
      return labels.join(' / ');
    }
    return shortSingleSubject(subject);
  }

  function getStageMap(sourceState) {
    const stages = Array.isArray(sourceState.examStages) ? sourceState.examStages : [];
    return new Map(stages.map(stage => [String(stage.id), stage]));
  }

  function stageOrder(sourceState, stageId) {
    const stage = getStageMap(sourceState).get(String(stageId));
    const order = Number(stage && stage.sortOrder);
    return Number.isFinite(order) ? order : STAGE_IDS.indexOf(String(stageId));
  }

  function classCode(sourceState, committee) {
    const stage = getStageMap(sourceState).get(String(committee.stageId));
    const numbers = Array.isArray(stage && stage.committeeNumbers) ? stage.committeeNumbers : [];
    const localIndex = numbers.indexOf(Number(committee.committeeNum));
    const section = localIndex >= 0 ? localIndex + 1 : Number(committee.committeeNum);
    const gradeCode = ({ grade9: '9', grade10: '10', grade11: '11' })[committee.stageId];
    return gradeCode + '/' + String(section);
  }

  function rosterList(sourceState) {
    const teachers = sourceState.teachers || {};
    return [...(Array.isArray(teachers.omani) ? teachers.omani : []),
      ...(Array.isArray(teachers.expat) ? teachers.expat : [])]
      .filter(teacher => teacher && teacher.id != null);
  }

  function resolveTeacher(record, slot, teacherMap) {
    const nested = record && record[slot];
    const id = nested && nested.id != null ? String(nested.id)
      : (record && record[slot + 'Id'] != null ? String(record[slot + 'Id']) : '');
    if (!id) return null;
    return teacherMap.get(id) || null;
  }

  function committeeRows(sourceState, activeSchedule) {
    const schedule = Array.isArray(activeSchedule) ? activeSchedule
      : (Array.isArray(sourceState.assignments) ? sourceState.assignments : []);
    const assignments = new Map((Array.isArray(sourceState.assignments) ? sourceState.assignments : [])
      .filter(item => item && item.uid != null).map(item => [String(item.uid), item]));
    return schedule.filter(item => item && STAGE_IDS.includes(String(item.stageId))).map(item => {
      const stored = assignments.get(String(item.uid)) || item;
      return { ...item, inv1: stored.inv1 || item.inv1 || null, inv2: stored.inv2 || item.inv2 || null,
        inv1Id: stored.inv1Id || item.inv1Id || null, inv2Id: stored.inv2Id || item.inv2Id || null };
    });
  }

  function getStageSlots(sourceState, period) {
    const stages = Array.isArray(sourceState.examStages) ? sourceState.examStages : [];
    const savedSlots = Array.isArray(period.stageSlots) ? period.stageSlots : [];
    if (savedSlots.length) {
      const savedIds = new Set(savedSlots.map(slot => String(slot.stageId || slot.id || '')));
      return stages.filter(stage => savedIds.has(String(stage.id)))
        .sort((a, b) => stageOrder(sourceState, a.id) - stageOrder(sourceState, b.id));
    }
    const labels = new Set(Array.isArray(period.stageIds) ? period.stageIds.map(String) : []);
    return stages.filter(stage => labels.has(String(stage.label)))
      .sort((a, b) => stageOrder(sourceState, a.id) - stageOrder(sourceState, b.id));
  }

  function standbyRecordsByPeriod(sourceState) {
    const source = sourceState.standbyByPeriod ||
      (sourceState.standbyPlan && sourceState.standbyPlan.byPeriod) || {};
    const values = Array.isArray(source) ? source : Object.values(source);
    return values.filter(period => period && dateKey(period.date));
  }

  function buildModel(sourceState, activeSchedule) {
    if (!sourceState || typeof sourceState !== 'object') {
      return { ok: false, error: 'تعذر قراءة بيانات كنترول الاختبارات الحالية.' };
    }
    if (sourceState.isDemoMode === true) {
      return { ok: false, error: 'وضع البيانات التجريبية نشط؛ لا يمكن إصدار تقارير رسمية منه. حمّل بيانات الكنترول الفعلية أولاً.' };
    }
    const stages = getStageMap(sourceState);
    const missingStages = STAGE_IDS.filter(id => !stages.has(id));
    if (missingStages.length) {
      return { ok: false, error: 'تعذر العثور على إعدادات الصفوف التاسع والعاشر والحادي عشر كاملة.' };
    }

    const teachers = rosterList(sourceState);
    const unnamedTeachers = teachers.filter(teacher => !fullTeacherName(teacher.name));
    if (unnamedTeachers.length) {
      return { ok: false, error: 'يوجد ' + unnamedTeachers.length +
        ' سجل معلم بلا اسم معتمد في دليل المعلمين؛ أصلح الدليل قبل إصدار التقرير حتى لا يُحذف أي معلم من الكشف.' };
    }
    const teacherMap = new Map(teachers.map(teacher => [String(teacher.id), teacher]));
    if (teacherMap.size !== teachers.length) {
      return { ok: false, error: 'توجد معرّفات مكررة في دليل المعلمين؛ تعذر ضمان تطابق الأسماء بين التقريرين.' };
    }
    const committees = committeeRows(sourceState, activeSchedule);
    if (!committees.length) {
      return { ok: false, error: 'لا توجد لجان فعلية للصفوف التاسع إلى الحادي عشر في جدول الاختبارات.' };
    }

    const officialOrder = typeof ExamConfig !== 'undefined' && Array.isArray(ExamConfig.EXAM_DATES_ORDER)
      ? ExamConfig.EXAM_DATES_ORDER.map(dateKey) : [];
    const scheduleHasOfficialDate = committees.some(item => officialOrder.includes(dateKey(item.date)));
    if (!scheduleHasOfficialDate) {
      return { ok: false, error: 'لا توجد اختبارات فعلية للصفوف 9–11 ضمن فترة 20/12 إلى 30/12.' };
    }
    const days = officialOrder.map(date => ({
      date,
      label: officialDayLabel(date)
    }));
    if (days.length !== 9) {
      return { ok: false, error: 'تاريخ فترة الاختبارات لا يحتوي على أيام الدوام التسعة المعتمدة (20/12 إلى 30/12).' };
    }

    const missingTeacherReferences = [];
    const committeeRecords = committees.map(committee => {
      const inv1 = resolveTeacher(committee, 'inv1', teacherMap);
      const inv2 = resolveTeacher(committee, 'inv2', teacherMap);
      const rawInv1Id = committee.inv1 && committee.inv1.id != null ? String(committee.inv1.id)
        : (committee.inv1Id == null ? '' : String(committee.inv1Id));
      const rawInv2Id = committee.inv2 && committee.inv2.id != null ? String(committee.inv2.id)
        : (committee.inv2Id == null ? '' : String(committee.inv2Id));
      if (rawInv1Id && !inv1) missingTeacherReferences.push({ uid: committee.uid, id: rawInv1Id });
      if (rawInv2Id && !inv2) missingTeacherReferences.push({ uid: committee.uid, id: rawInv2Id });
      return {
        ...committee,
        date: dateKey(committee.date),
        inv1Teacher: inv1,
        inv2Teacher: inv2,
        code: classCode(sourceState, committee),
        subjectShort: shortSubject(committee.subject)
      };
    });

    const assignedByTeacher = new Map(teachers.map(teacher => [String(teacher.id), new Map()]));
    committeeRecords.forEach(committee => {
      [committee.inv1Teacher, committee.inv2Teacher].forEach(teacher => {
        if (!teacher) return;
        const byDate = assignedByTeacher.get(String(teacher.id));
        if (!byDate.has(committee.date)) byDate.set(committee.date, { grade9: [], grade10: [], grade11: [] });
        byDate.get(committee.date)[committee.stageId].push({
          code: committee.code,
          subject: committee.subjectShort,
          uid: committee.uid
        });
      });
    });

    const standbyPeriods = standbyRecordsByPeriod(sourceState);
    const standbyByDate = new Map(days.map(day => [day.date, []]));
    const standbyByTeacherDate = new Map(teachers.map(teacher => [String(teacher.id), new Set()]));
    const standbyIssues = [];

    standbyPeriods.forEach(period => {
      const date = dateKey(period.date);
      if (!standbyByDate.has(date)) return;
      const stageSlots = getStageSlots(sourceState, period);
      const eligibleSlots = stageSlots.filter(stage => STAGE_IDS.includes(String(stage.id)));
      const assignedTeachers = Array.isArray(period.teachers) ? period.teachers : [];
      const byStage = new Map();

      assignedTeachers.forEach((entry, index) => {
        const stageId = entry && entry.stageId
          ? String(entry.stageId)
          : String((stageSlots[index] && stageSlots[index].id) || '');
        if (!STAGE_IDS.includes(stageId)) return;
        const id = entry && entry.id != null ? String(entry.id) : '';
        const teacher = teacherMap.get(id);
        if (!teacher) {
          if (id) missingTeacherReferences.push({ uid: period.key || date, id, standby: true });
          else standbyIssues.push({ date, message: 'سجل احتياط بلا معرّف معلم.' });
          return;
        }
        if (!byStage.has(stageId)) byStage.set(stageId, []);
        byStage.get(stageId).push(teacher);
        standbyByTeacherDate.get(id).add(date);
      });

      const periodReport = {
        date,
        periodId: String(period.periodId || ''),
        label: String(period.label || 'فترة الاختبار'),
        stageIds: eligibleSlots.map(stage => String(stage.id)),
        required: eligibleSlots.length,
        teachers: [...byStage.entries()].flatMap(([stageId, rows]) =>
          rows.map(teacher => ({ id: String(teacher.id), name: teacherNameThree(teacher.name), stageId })))
      };
      if (periodReport.required) standbyByDate.get(date).push(periodReport);
    });

    const teacherRows = teachers.map(teacher => ({
      id: String(teacher.id),
      fullName: fullTeacherName(teacher.name),
      name: teacherNameThree(teacher.name),
      nameParts: teacherNameParts(teacher.name),
      byDate: assignedByTeacher.get(String(teacher.id)) || new Map(),
      standbyDates: standbyByTeacherDate.get(String(teacher.id)) || new Set()
    })).sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar', { sensitivity: 'base' }));

    const stagesData = STAGE_IDS.map(id => {
      const stage = stages.get(id);
      const committeeNumbers = Array.isArray(stage.committeeNumbers) ? stage.committeeNumbers.slice() : [];
      return {
        id,
        code: ({ grade9: '9', grade10: '10', grade11: '11' })[id],
        label: ({ grade9: 'الصف التاسع', grade10: 'الصف العاشر', grade11: 'الصف الحادي عشر' })[id],
        color: STAGE_TONES[id],
        committeeNumbers: committeeNumbers.sort((a, b) => Number(a) - Number(b))
      };
    });

    return {
      ok: missingTeacherReferences.length === 0,
      error: missingTeacherReferences.length
        ? 'هناك تكليفات تشير إلى معلمين غير موجودين في دليل المعلمين (' + missingTeacherReferences.length + '). راجع الدليل قبل إصدار التقرير الرسمي.'
        : '',
      days,
      teachers: teacherRows,
      stages: stagesData,
      committees: committeeRecords,
      standbyByDate,
      missingTeacherReferences,
      standbyIssues,
      rosterCount: teacherRows.length,
      builtAt: new Date().toISOString()
    };
  }

  function pageFooter() {
    return '<div class="gr-page-footer"><span class="gr-school-footer">مدرسة أبو دجانة الأنصاري</span>' +
      '<span class="gr-page-counter"></span></div>';
  }

  function reportHeader(title, subtitle) {
    return '<header class="gr-report-header" dir="rtl">' +
      '<div class="gr-school-identity"><strong>سلطنة عُمان • وزارة التعليم</strong>' +
      '<span>مدرسة أبو دجانة الأنصاري للبنين</span></div>' +
      '<div class="gr-report-title"><h1>' + escapeHtml(title) + '</h1><p>' + escapeHtml(subtitle) + '</p></div>' +
      '<div class="gr-report-period"><strong>الفصل الدراسي الأول</strong><span>الدور الأول • 2026 / 2027</span></div>' +
      '</header>';
  }

  function monitorDateHeaders(days) {
    const labels = [
      { code: '9', className: 'grade9' },
      { code: '10', className: 'grade10' },
      { code: '11', className: 'grade11' },
      { code: 'ح', className: 'reserve' }
    ];
    return '<div class="gr-monitor-headers">' +
      '<div class="gr-mh gr-seq-head">#</div><div class="gr-mh gr-name-head">اسم المعلم</div>' +
      days.map(day => '<div class="gr-day-head">' + escapeHtml(day.label) + '</div>').join('') +
      days.map(() => labels.map(label => '<div class="gr-sh gr-' + label.className + '">' + label.code + '</div>').join('')).join('') +
      '</div>';
  }

  function monitorCell(entries) {
    if (!entries || !entries.length) return '<div class="gc gr-empty-cell"></div>';
    const distinct = new Map();
    entries.forEach(entry => distinct.set(entry.code + '|' + entry.subject, entry));
    return '<div class="gc is-yellow">' + [...distinct.values()].map(entry =>
      '<div class="gr-gc-entry"><span class="gc-subj-small">' + escapeHtml(entry.subject) +
      '</span><bdi class="cls-code" dir="rtl">' + escapeHtml(entry.code) + '</bdi></div>'
    ).join('') + '</div>';
  }

  function buildMonitorPage(model, pageTeachers, pageIndex, pageCount) {
    const pageStart = pageIndex * 10 + 1;
    const pageEnd = pageStart + pageTeachers.length - 1;
    const subtitle = 'المراحل التاسع والعاشر والحادي عشر فقط • المعلمون ' + pageStart + '–' + pageEnd +
      ' من ' + model.rosterCount + ' • تسعة أيام الاختبارات الفعلية';
    let body = '<section class="gr-report-page gr-monitor-page" dir="rtl">' +
      reportHeader('التقرير العام للمراقبين', subtitle) +
      '<div class="gr-monitor-grid">' + monitorDateHeaders(model.days);

    pageTeachers.forEach((teacher, index) => {
      body += '<div class="gr-monitor-row">' +
        '<div class="gr-cell gr-seq-cell">' + (pageStart + index) + '</div>' +
        '<div class="gr-cell gr-teacher-cell"><span class="gr-teacher-line">' +
          escapeHtml(teacher.nameParts.slice(0, 2).join(' ')) + '</span><span class="gr-teacher-line">' +
          escapeHtml(teacher.nameParts.slice(2).join(' ')) + '</span></div>';
      model.days.forEach(day => {
        const dayRecords = teacher.byDate.get(day.date) || { grade9: [], grade10: [], grade11: [] };
        body += monitorCell(dayRecords.grade9) + monitorCell(dayRecords.grade10) + monitorCell(dayRecords.grade11);
        body += teacher.standbyDates.has(day.date)
          ? '<div class="gc is-gray"><span class="gr-reserve-word">احتياط</span></div>'
          : '<div class="gc gr-empty-cell"></div>';
      });
      body += '</div>';
    });
    body += '</div><div class="gr-page-note">يظهر تكليف المعلم في الصفوف 9–11 فقط؛ ولا تدخل مراقبة الصف الثاني عشر في هذا التقرير أو في نصاب المراقبة العام.</div></section>';
    return body;
  }

  function buildMonitorsHtml(model) {
    if (!model || !model.ok) return '';
    const pageCount = Math.max(1, Math.ceil(model.teachers.length / 10));
    const pages = [];
    for (let index = 0; index < pageCount; index++) {
      pages.push(buildMonitorPage(model, model.teachers.slice(index * 10, (index + 1) * 10), index, pageCount));
    }
    return pages.join('') + pageFooter();
  }

  function committeeExamCell(records) {
    if (!records || !records.length) return '<div class="cc-cell gr-committee-empty"></div>';
    return '<div class="cc-cell">' + records.map(record => {
      const inv1 = record.inv1Teacher ? teacherNameThree(record.inv1Teacher.name) : 'غير مكتمل';
      const inv2 = record.inv2Teacher ? teacherNameThree(record.inv2Teacher.name) : 'غير مكتمل';
      return '<div class="gr-committee-exam">' +
        '<div class="gr-committee-exam-meta"><span class="subj-pill">' + escapeHtml(record.subjectShort) + '</span>' +
        (record.start || record.end ? '<small class="gr-committee-time">' + escapeHtml(record.start || '') + '–' + escapeHtml(record.end || '') + '</small>' : '') +
        '</div>' +
        '<div class="gr-inv-row"><b>1</b><span class="inv-name">' + escapeHtml(inv1) + '</span></div>' +
        '<div class="gr-inv-row"><b>2</b><span class="inv-name">' + escapeHtml(inv2) + '</span></div>' +
        '</div>';
    }).join('') + '</div>';
  }

  function standbyCell(periods) {
    if (!periods || !periods.length) return '<div class="cc-cell gr-committee-empty"></div>';
    return '<div class="cc-cell gr-standby-cell">' + periods.map(period => {
      const names = period.teachers.map(teacher => teacher.name);
      return '<div class="gr-standby-period"><strong>' + escapeHtml(period.label) + '</strong>' +
        names.map(name => '<span class="sb-name">' + escapeHtml(name) + '</span>').join('') +
        (names.length < period.required ? '<em>نقص ' + (period.required - names.length) + '</em>' : '') +
        '</div>';
    }).join('') + '</div>';
  }

  function buildCommitteePage(model, stage, pageIndex) {
    const dates = model.days;
    let body = '<section class="gr-report-page gr-committee-page" dir="rtl">' +
      reportHeader('التقرير العام للجان', stage.label + ' • اللجان ' + stage.committeeNumbers.length +
        ' • تسعة أيام الاختبارات الفعلية') +
      '<div class="gr-committee-grid" style="--gr-stage-color:' + stage.color + '">' +
      '<div class="gr-committee-header-row"><div class="gr-ch gr-committee-label">اللجنة</div>' +
      dates.map(day => '<div class="gr-ch gr-day-column">' + escapeHtml(day.label) + '</div>').join('') +
      '</div>';

    stage.committeeNumbers.forEach(number => {
      const relevant = model.committees.filter(item => item.stageId === stage.id &&
        Number(item.committeeNum) === Number(number));
      body += '<div class="gr-committee-row">' +
        '<div class="gr-committee-code"><bdi dir="rtl">' + escapeHtml(stage.code + '/' +
          String(stage.committeeNumbers.indexOf(number) + 1)) + '</bdi></div>';
      dates.forEach(day => {
        const entries = relevant.filter(item => item.date === day.date);
        body += committeeExamCell(entries);
      });
      body += '</div>';
    });

    body += '<div class="gr-committee-row gr-standby-row">' +
      '<div class="gr-standby-label">الاحتياط اليومي</div>';
    dates.forEach(day => body += standbyCell(model.standbyByDate.get(day.date) || []));
    body += '</div></div>' +
      '<div class="gr-page-note">هذا التقرير مخصص للصفوف 9–11 فقط. تكليفات ومكافآت مراقبة الصف الثاني عشر تُعالج في قسمها المستقل.</div></section>';
    return body;
  }

  function buildCommitteesHtml(model) {
    if (!model || !model.ok) return '';
    return model.stages.map((stage, index) => buildCommitteePage(model, stage, index)).join('') + pageFooter();
  }

  function getPrintCss() {
    return [
      '@page{size:A4 landscape;margin:3mm 3mm 8mm;@bottom-left{content:"مدرسة أبو دجانة الأنصاري";direction:rtl;text-align:left;font-family:"Noto Sans Arabic",Tahoma,Arial,sans-serif;font-size:7.5pt;font-weight:800;color:#334155;border-top:1px solid #94a3b8;padding-top:1mm;}@bottom-right{content:"صفحة " counter(page) " من " counter(pages);direction:rtl;text-align:right;font-family:"Noto Sans Arabic",Tahoma,Arial,sans-serif;font-size:7.5pt;font-weight:800;color:#334155;border-top:1px solid #94a3b8;padding-top:1mm;}}',
      '#print-area{background:#fff!important;color:#0f172a!important;font-family:"Noto Sans Arabic",Tahoma,Arial,sans-serif!important;direction:rtl;}',
      '#print-area .gr-report-page{width:100%;box-sizing:border-box;background:#fff;color:#0f172a;padding:0 0 7mm;break-after:page;page-break-after:always;overflow:hidden;}',
      '#print-area .gr-report-page:last-of-type{break-after:auto;page-break-after:auto;}',
      '#print-area .gr-report-header{display:grid;grid-template-columns:1fr 2fr 1fr;direction:ltr;align-items:center;gap:8px;border-bottom:2px solid #0f172a;padding:1mm 1mm 2mm;margin-bottom:2mm;}',
      '#print-area .gr-school-identity,#print-area .gr-report-period{display:flex;flex-direction:column;gap:2px;font-size:8pt;font-weight:800;}',
      '#print-area .gr-school-identity{align-items:flex-start;text-align:left;}#print-area .gr-report-period{align-items:flex-end;text-align:right;}',
      '#print-area .gr-report-title{text-align:center;}#print-area .gr-report-title h1{font-size:15pt;line-height:1.2;font-weight:900;margin:0;}',
      '#print-area .gr-report-title p{font-size:8pt;font-weight:800;color:#475569;margin:1mm 0 0;}',
      '#print-area .gr-monitor-grid{display:grid;width:100%;grid-template-columns:18px 86px repeat(9,minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,.38fr));border-top:1px solid #64748b;border-right:1px solid #64748b;direction:rtl;}',
      '#print-area .gr-monitor-headers,#print-area .gr-monitor-row{display:grid;grid-column:1/-1;grid-template-columns:inherit;break-inside:avoid;page-break-inside:avoid;}',
      '#print-area .gr-monitor-headers{grid-template-rows:22px 17px;}#print-area .gr-day-head{grid-column:span 4;grid-row:1;text-align:center;background:#e2e8f0;border-left:1px solid #64748b;border-bottom:1px solid #64748b;font-size:7.5pt;font-weight:900;padding:2px 0;white-space:nowrap;}',
      '#print-area .gr-mh,#print-area .gr-sh{display:flex;align-items:center;justify-content:center;border-left:1px solid #64748b;border-bottom:1px solid #64748b;font-weight:900;min-width:0;}',
      '#print-area .gr-seq-head,#print-area .gr-name-head{grid-row:1/3;background:#1e293b;color:#fff;font-size:8pt;}',
      '#print-area .gr-sh{grid-row:2;font-size:7pt;background:#f1f5f9;}',
      '#print-area .gr-sh.gr-grade9{background:#0d9488!important;color:#fff!important;}#print-area .gr-sh.gr-grade10{background:#2563eb!important;color:#fff!important;}#print-area .gr-sh.gr-grade11{background:#7c3aed!important;color:#fff!important;}#print-area .gr-sh.gr-reserve{background:#475569!important;color:#fff!important;}',
      '#print-area .gr-monitor-row{min-height:39px;}#print-area .gr-cell,#print-area .gc{box-sizing:border-box;min-width:0;min-height:39px;border-left:1px solid #94a3b8;border-bottom:1px solid #94a3b8;display:flex;align-items:center;justify-content:center;text-align:center;overflow:hidden;}',
      '#print-area .gr-seq-cell{font-size:8pt;font-weight:900;}#print-area .gr-teacher-cell{padding:1px 3px;font-size:8pt;font-weight:900;line-height:1.3;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;}#print-area .gr-teacher-line{display:block;max-width:100%;white-space:nowrap;overflow:hidden;text-align:center;}',
      '#print-area .gr-gc-entry{display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;min-height:100%;padding:2px 0;overflow:hidden;line-height:1.08;}',
      '#print-area .gc.is-yellow{background:#fef08a!important;border:1px solid #ca8a04!important;padding:2px 0;overflow:hidden;color:#1e3a8a!important;}',
      '#print-area .gc-subj-small{display:inline-block;font-size:9pt;font-weight:800;line-height:1.1;white-space:nowrap;transform:scaleX(.60);transform-origin:center;}',
      '#print-area .cls-code{display:inline-block;font-size:9.5pt;font-weight:800;color:#1e3a8a;direction:rtl;unicode-bidi:isolate;white-space:nowrap;transform:scaleX(.88);transform-origin:center;}',
      '#print-area .gc.is-gray{background:#cbd5e1!important;border:1px solid #475569!important;color:#334155!important;}',
      '#print-area .gr-reserve-word{writing-mode:vertical-rl;font-size:9pt;font-weight:800;transform:scaleY(.84);transform-origin:center;white-space:nowrap;}',
      '#print-area .gr-empty-cell{background:#fff;}#print-area .gr-page-note{font-size:7pt;font-weight:700;color:#475569;text-align:center;padding-top:1.2mm;}',
      '#print-area .gr-committee-grid{display:grid;width:100%;grid-template-columns:50px repeat(9,minmax(0,1fr));border-top:1px solid #94a3b8;border-right:1px solid #94a3b8;direction:rtl;}',
      '#print-area .gr-committee-header-row,#print-area .gr-committee-row{display:grid;grid-column:1/-1;grid-template-columns:inherit;break-inside:avoid;page-break-inside:avoid;}',
      '#print-area .gr-ch{display:flex;align-items:center;justify-content:center;text-align:center;min-width:0;overflow:hidden;border-left:1px solid #64748b;border-bottom:1px solid #64748b;background:#e2e8f0;font-size:7.5pt;font-weight:900;padding:2px 1px;}',
      '#print-area .gr-committee-label{background:var(--gr-stage-color)!important;color:#fff!important;}#print-area .gr-day-column{background:#e2e8f0;}',
      '#print-area .gr-committee-code{display:flex;align-items:center;justify-content:center;min-height:48px;background:color-mix(in srgb,var(--gr-stage-color) 12%,white);color:var(--gr-stage-color);font-size:11pt;font-weight:900;border-left:1px solid #64748b;border-bottom:1px solid #64748b;direction:rtl;unicode-bidi:isolate;}',
      '#print-area .cc-cell{padding:3px 3px;overflow:hidden;min-width:0;min-height:48px;border-left:1px solid #94a3b8;border-bottom:1px solid #94a3b8;display:flex;flex-direction:column;justify-content:center;gap:2px;}',
      '#print-area .gr-committee-exam{display:flex;flex-direction:column;gap:0;align-items:stretch;break-inside:avoid;page-break-inside:avoid;line-height:1;}#print-area .gr-committee-exam+.gr-committee-exam{border-top:1px dashed #94a3b8;padding-top:1px;}',
      '#print-area .gr-committee-exam-meta{display:flex;align-items:center;justify-content:center;gap:3px;min-width:0;line-height:1;}',
      '#print-area .subj-pill{align-self:center;display:inline-block;max-width:100%;border-radius:6px;background:color-mix(in srgb,var(--gr-stage-color) 14%,white);color:var(--gr-stage-color);padding:1px 4px;font-size:7.5pt;font-weight:900;line-height:1;white-space:nowrap;overflow:hidden;}',
      '#print-area .gr-inv-row{display:flex;align-items:center;gap:2px;min-width:0;direction:rtl;line-height:1;}#print-area .gr-inv-row>b{flex:0 0 10px;font-size:7pt;line-height:1;text-align:center;color:var(--gr-stage-color);}',
      '#print-area .inv-name{display:inline-block;min-width:0;max-width:100%;font-size:9.5pt;font-weight:700;line-height:1;white-space:nowrap;transform:scaleX(.66);transform-origin:right center;}',
      '#print-area .gr-committee-time{font-size:6.5pt;line-height:1;font-weight:700;text-align:center;color:#475569;direction:ltr;unicode-bidi:isolate;white-space:nowrap;}',
      '#print-area .gr-standby-row .gr-standby-label{display:flex;align-items:center;justify-content:center;background:#475569;color:#fff;font-size:8pt;font-weight:900;text-align:center;padding:2px;border-left:1px solid #64748b;border-bottom:1px solid #64748b;}',
      '#print-area .gr-standby-cell{background:#f1f5f9!important;border-left:1px solid #94a3b8;border-bottom:1px solid #94a3b8;}#print-area .gr-standby-period{width:100%;display:flex;flex-direction:column;align-items:flex-start;gap:1px;break-inside:avoid;}',
      '#print-area .gr-standby-period strong{font-size:6pt;color:#475569;}#print-area .sb-name{display:inline-block;font-size:9.5pt;font-weight:700;white-space:nowrap;transform:scaleX(.74);transform-origin:right center;}',
      '#print-area .gr-standby-period em{font-size:6.5pt;color:#b91c1c;font-weight:900;}',
      '#print-area .gr-page-footer{display:none!important;}',
      '#print-area .gr-page-counter:after{content:"صفحة " counter(page) " من " counter(pages);}',
      '#print-area .gr-page-footer .gr-school-footer{direction:rtl;}',
      '@media print{html,body{background:#fff!important;color:#0f172a!important;font-family:"Noto Sans Arabic",Tahoma,Arial,sans-serif!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}#print-area{display:block!important;visibility:visible!important;width:100%!important;margin:0!important;padding:0!important;}#print-area *{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}#print-area .gr-report-page{overflow:visible!important;}#print-area .gr-monitor-row,#print-area .gr-committee-row,#print-area .gr-committee-exam{break-inside:avoid!important;page-break-inside:avoid!important;}#print-area .gr-report-header{break-inside:avoid!important;page-break-inside:avoid!important;}}'
    ].join('');
  }

  window.ExamGeneralReports = Object.freeze({
    stageIds: STAGE_IDS.slice(),
    buildModel,
    buildMonitorsHtml,
    buildCommitteesHtml,
    getPrintCss,
    teacherNameThree,
    shortSubject
  });
})();