function getEffectiveCommitteeRequiredMonitorCount(committee) {
  const manualCount = committee?.dashboardManualOverride?.requiredMonitorCount;
  return manualCount === 1 || manualCount === 2
    ? manualCount : getRequiredMonitorCount(committee);
}

// MODULE 9: Report Engine (4 Official A4 Print Modes + Landscape/Portrait)
// Selected print date range reads the current Print Center controls; execution and permission gates stay in the app.
// =========================================================================
function buildOfficialHeaderHtml(sectionTitle, subtitle, options = {}) {
  const demoBanner = state.isDemoMode
    ? '<div class="demo-watermark rounded px-2 py-1 text-[10px] font-extrabold text-center mb-2">⚠️ تنبيه: هذا الكشف صادر من الوضع التجريبي (بيانات افتراضية) — يُرجى إدخال أسماء المعلمين الفعليين للاعتماد الرسمي</div>'
    : '';
  const meta = options.hideMeta
    ? '<div class="w-24" aria-hidden="true"></div>'
    : '<div class="text-left text-[10px] font-bold text-slate-600 leading-relaxed"><div>إصدار رقم: #' + state.distributionVersion + '</div><div>' + SecurityUtils.escapeHtml(state.lastDistributedAt || SecurityUtils.nowStamp()) + '</div></div>';
  return '<div>' + demoBanner +
    '<div class="print-header-box rounded-lg p-3 mb-3 flex items-center justify-between">' +
      '<div class="text-right leading-relaxed">' +
        '<div class="font-extrabold text-xs">سلطنة عُمان</div>' +
        '<div class="font-extrabold text-xs">وزارة التعليم</div>' +
        '<div class="font-bold text-xs">المديرية العامة للتعليم بالسويق</div>' +
        '<div class="font-extrabold text-xs text-teal-800">مدرسة أبو دجانة الأنصاري للبنين (9 – 12)</div>' +
      '</div>' +
      '<div class="text-center flex-1 px-4">' +
        '<div class="print-grade-banner inline-block px-5 py-1.5 rounded-lg font-black text-sm mb-1">' + SecurityUtils.escapeHtml(sectionTitle) + '</div>' +
        '<div class="text-[11px] font-bold text-slate-600">الفصل الدراسي الأول • الدور الأول • للعام الدراسي 2026 / 2027 م</div>' +
        (subtitle ? '<div class="text-[10px] font-bold text-slate-700 mt-0.5">' + SecurityUtils.escapeHtml(subtitle) + '</div>' : '') +
      '</div>' +
      meta +
    '</div></div>';
}

function computeGroupSpans(rows, keyFn) {
  const spans = new Array(rows.length).fill(0);
  let i = 0;
  while (i < rows.length) {
    const k = keyFn(rows[i]);
    let j = i + 1;
    while (j < rows.length && keyFn(rows[j]) === k) j++;
    spans[i] = j - i;
    i = j;
  }
  return spans;
}

function buildGradePrintSection(gradeName, gradeLabel, committees, isFirst, specialRowsOverride = null) {
  const rows = committees
    .filter(c => c.grade === gradeName)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin || a.committeeNum - b.committeeNum);
  const stage = (state.examStages || []).find(item => item.label === gradeName);
  const specialRows = Array.isArray(specialRowsOverride) ? specialRowsOverride :
    (stage ? getSpecialCommitteePrintRows({ stageId: stage.id }) : []);
  if (rows.length === 0 && specialRows.length === 0) return '';

  const daySpans = computeGroupSpans(rows, r => r.date);
  const examSpans = computeGroupSpans(rows, r => `${r.date}|${r.startMin}|${r.subject}`);

  return `
    <div class="${isFirst ? '' : 'print-break'}">
      ${buildOfficialHeaderHtml(`كشف مراقبة اختبارات ${gradeLabel}`, `عدد اللجان: ${rows.length + (specialRows.length ? 1 : 0)} لجنة`)}
      <table class="w-full text-[11px] text-right mb-4">
        <thead>
          <tr>
            <th class="w-24 text-center">اليوم والتاريخ</th>
            <th class="w-16 text-center">لجنة رقم</th>
            <th class="text-center">المادة</th>
            <th class="w-24 text-center">الوقت</th>
            <th>المراقبون</th>
            <th class="w-32 text-center">التوقيع</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((c, idx) => `
            <tr>
              ${daySpans[idx] > 0 ? `<td rowspan="${daySpans[idx]}" class="font-extrabold text-center align-middle bg-slate-50">${c.day}<br/><span class="text-[10px] font-bold text-slate-600">${c.date}</span></td>` : ''}
              <td class="text-center font-extrabold align-middle">${c.committeeNum}<div class="text-[9px] font-normal text-slate-600">${examClassCodeMarkup(c.grade, c.committeeNum)}</div></td>
              ${examSpans[idx] > 0 ? `<td rowspan="${examSpans[idx]}" class="font-extrabold text-center align-middle">${SecurityUtils.escapeHtml(c.subject)}</td>` : ''}
              ${examSpans[idx] > 0 ? `<td rowspan="${examSpans[idx]}" class="text-center font-bold align-middle">${c.start} - ${c.end}</td>` : ''}
              <td class="split-cell font-semibold">
                <div class="split-top">${c.inv1 ? SecurityUtils.escapeHtml(c.inv1.name) : '—'}</div>
                <div class="split-bottom">${getEffectiveCommitteeRequiredMonitorCount(c) === 1 ? 'غير مطلوب' : (c.inv2 ? SecurityUtils.escapeHtml(c.inv2.name) : 'غير مستكمل')}</div>
              </td>
              <td class="split-cell">
                <div class="split-top"></div>
                <div class="split-bottom"></div>
              </td>
            </tr>
          `).join('')}
          ${buildSpecialGradePrintRows(specialRows)}
        </tbody>
      </table>
      <div class="flex justify-between text-[11px] font-bold mt-4 pt-2 px-4">
        <div>رئيس لجنة الامتحانات: ______________________</div>
        <div>يعتمد / مدير المدرسة: ______________________</div>
      </div>
    </div>
  `;
}

function dailyPrintGradeLabel(grade) {
  if (grade === 'تاسع') return 'الصف التاسع';
  if (grade === 'عاشر') return 'الصف العاشر';
  if (grade === 'حادي عشر') return 'الصف الحادي عشر';
  if (grade === 'ثاني عشر') return 'الصف الثاني عشر';
  const stage = (state.examStages || []).find(item => item.label === grade);
  const label = String(stage?.label || grade || 'غير محدد').replace(/^الصف\s*/u, '');
  return 'الصف ' + label;
}

function dailyPrintClassCode(committee) {
  return examClassCode(committee.grade, committee.committeeNum);
}

function normalizePrintDate(value) {
  return String(value || '').slice(0, 10).replace(/-/g, '/');
}

function getSpecialCommitteePrintRows(options = {}) {
  const api = typeof window !== 'undefined' ? window.ExamSpecialCommittee : null;
  return api && typeof api.getPrintRecords === 'function' ? api.getPrintRecords(options) : [];
}

function specialCommitteeTimeLabel(record) {
  const segments = Array.isArray(record?.segments) ? record.segments : [];
  return segments.map(segment => String(segment.start || '') + ' – ' + String(segment.end || ''))
    .filter(Boolean).join('، ') || (String(record?.start || '') + ' – ' + String(record?.end || ''));
}

function buildSpecialGradePrintRows(records) {
  return (records || []).map(record => {
    const dayLabel = ExamConfig.EXAM_DATES_LABELS[normalizePrintDate(record.date)] || record.day || record.date;
    const grades = (record.stageLabels || []).join(' + ');
    const first = record.inv1?.name ? SecurityUtils.escapeHtml(record.inv1.name) : '—';
    const second = record.requiredMonitorCount === 1 ? '' :
      (record.inv2?.name ? SecurityUtils.escapeHtml(record.inv2.name) : 'غير مستكمل');
    return '<tr class="special-committee-print-row">' +
      '<td class="font-extrabold text-center align-middle">' + SecurityUtils.escapeHtml(dayLabel) +
        '<br><span class="text-[10px] text-slate-600">' + SecurityUtils.escapeHtml(record.date) + '</span></td>' +
      '<td class="font-black text-center align-middle">اللجنة الخاصة</td>' +
      '<td class="font-bold text-center align-middle">' + SecurityUtils.escapeHtml(record.subject) +
        (grades ? '<div class="text-[9px] text-slate-600">' + SecurityUtils.escapeHtml(grades) + '</div>' : '') + '</td>' +
      '<td class="font-bold text-center align-middle">' + SecurityUtils.escapeHtml(specialCommitteeTimeLabel(record)) + '</td>' +
      '<td class="split-cell font-semibold"><div class="split-top">' + first + '</div>' +
        (record.requiredMonitorCount === 1 ? '' : '<div class="split-bottom">' + second + '</div>') + '</td>' +
      '<td class="split-cell"><div class="split-top"></div>' +
        (record.requiredMonitorCount === 1 ? '' : '<div class="split-bottom"></div>') + '</td>' +
    '</tr>';
  }).join('');
}

function buildSpecialDailyPrintRows(records) {
  return (records || []).map(record => {
    const grades = (record.stageLabels || []).join(' + ');
    const first = record.inv1?.name ? SecurityUtils.escapeHtml(record.inv1.name) : '—';
    const second = record.requiredMonitorCount === 1 ? '' :
      (record.inv2?.name ? SecurityUtils.escapeHtml(record.inv2.name) : 'غير مستكمل');
    return '<tr class="daily-committee-row daily-special-committee-row">' +
      '<td class="text-center align-middle font-black">اللجنة الخاصة</td>' +
      '<td class="daily-subject-cell">اللجنة الخاصة' +
        (grades ? '<div class="text-[9px] font-semibold">' + SecurityUtils.escapeHtml(grades) + '</div>' : '') +
        '<bdi dir="ltr" class="daily-exam-time">' + SecurityUtils.escapeHtml(specialCommitteeTimeLabel(record)) + '</bdi></td>' +
      '<td class="text-center align-middle font-black">اللجنة الخاصة</td>' +
      '<td class="daily-observers-cell"><div class="daily-observer-first">' + first + '</div>' +
        (record.requiredMonitorCount === 1 ? '' : '<div class="daily-observer-second">' + second + '</div>') + '</td>' +
      '<td class="daily-signature-cell"><div></div>' +
        (record.requiredMonitorCount === 1 ? '' : '<div></div>') + '</td>' +
    '</tr>';
  }).join('');
}


function sortDailyCommittees(rows) {
  const stages = Array.isArray(state.examStages) ? state.examStages : [];
  const gradeOrder = new Map(stages.map((stage, index) => [
    stage.label,
    Number.isFinite(Number(stage.sortOrder)) ? Number(stage.sortOrder) : index
  ]));
  return rows.slice().sort((a, b) =>
    (gradeOrder.get(a.grade) ?? Number.MAX_SAFE_INTEGER) -
      (gradeOrder.get(b.grade) ?? Number.MAX_SAFE_INTEGER) ||
    a.startMin - b.startMin ||
    a.committeeNum - b.committeeNum
  );
}

function buildDailyCommitteeRows(rows, includeGradeDividers = false) {
  let previousGrade = null;
  const output = [];
  rows.forEach(function (committee) {
    if (includeGradeDividers && committee.grade !== previousGrade) {
      output.push('<tr class="daily-grade-divider"><td colspan="5">' +
        'لجان ' + dailyPrintGradeLabel(committee.grade) +
        '</td></tr>');
      previousGrade = committee.grade;
    }
    const firstName = committee.inv1 && committee.inv1.name ? SecurityUtils.escapeHtml(committee.inv1.name) : '—';
    const secondName = getEffectiveCommitteeRequiredMonitorCount(committee) === 1 ? 'غير مطلوب' :
      (committee.inv2 && committee.inv2.name ? SecurityUtils.escapeHtml(committee.inv2.name) : 'غير مستكمل');
    output.push(
      '<tr class="daily-committee-row">' +
        '<td class="text-center align-middle"><bdi dir="ltr" class="daily-class-code">' + SecurityUtils.escapeHtml(dailyPrintClassCode(committee)) + '</bdi></td>' +
        '<td class="daily-subject-cell">' + SecurityUtils.escapeHtml(committee.subject) +
          '<bdi dir="ltr" class="daily-exam-time">' + SecurityUtils.escapeHtml(committee.start) + ' – ' + SecurityUtils.escapeHtml(committee.end) + '</bdi></td>' +
        '<td class="text-center align-middle font-black">لجنة رقم ' + SecurityUtils.escapeHtml(String(committee.committeeNum)) + '</td>' +
        '<td class="daily-observers-cell">' +
          '<div class="daily-observer-first">' + firstName + '</div>' +
          (getEffectiveCommitteeRequiredMonitorCount(committee) === 1 ? '' : '<div class="daily-observer-second">' + secondName + '</div>') +
        '</td>' +
        '<td class="daily-signature-cell"><div></div><div></div></td>' +
      '</tr>'
    );
  });
  return output.join('');
}

function buildComprehensiveDailyPrintSection(dateStr, committees, isFirst) {
  const dateKey = normalizePrintDate(dateStr);
  const rows = sortDailyCommittees(committees.filter(c => normalizePrintDate(c.date) === dateKey));
  const specialRows = getSpecialCommitteePrintRows({ date: dateKey });
  if (rows.length === 0 && specialRows.length === 0) return '';
  const dayLabel = ExamConfig.EXAM_DATES_LABELS[dateKey] || dateKey;
  const monitorCount = getAssignedMonitorNames(dateKey, rows).length;
  const floorGroups = new Map();
  (Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [])
    .filter(item => normalizePrintDate(item.date) === dateKey)
    .forEach(item => {
      const teacher = (state.teachers?.omani || []).concat(state.teachers?.expat || [])
        .find(record => String(record.id) === String(item.teacherId));
      if (!teacher) return;
      const periodId = String(item.periodId || '');
      const periodRecord = rows.find(record => String(record.periodId || '') === periodId);
      const periodLabel = periodRecord && typeof getExamPeriodLabel === 'function'
        ? String(getExamPeriodLabel(periodRecord) || '')
        : '';
      if (!floorGroups.has(periodId)) floorGroups.set(periodId, {
        label: periodLabel || ('الفترة ' + periodId), teachers: []
      });
      const group = floorGroups.get(periodId);
      if (!group.teachers.some(record => String(record.id) === String(teacher.id))) {
        group.teachers.push(teacher);
      }
    });
  const floorMonitorCount = [...floorGroups.values()].reduce((sum, group) => sum + group.teachers.length, 0);
  const floorMonitorHtml = floorGroups.size
    ? '<section class="mt-4">' +
        '<h3 class="font-black text-xs mb-2">مراقبو الدور حسب الفترة — (' + SecurityUtils.escapeHtml(dayLabel) + ')</h3>' +
        [...floorGroups.values()].map(group =>
          '<div class="mb-3"><h4 class="font-extrabold text-[11px] mb-1">' + SecurityUtils.escapeHtml(group.label) + '</h4>' +
          '<table class="w-full text-[11px] text-right mb-2">' +
            '<thead><tr><th class="w-12 text-center">م</th><th>اسم مراقب الدور</th><th class="w-40 text-center">التوقيع</th></tr></thead>' +
            '<tbody>' + group.teachers.map((teacher, index) =>
              '<tr><td class="text-center font-bold">' + (index + 1) + '</td><td class="font-bold">' + SecurityUtils.escapeHtml(teacher.name || '—') + '</td><td style="height:28px"></td></tr>'
            ).join('') + '</tbody></table></div>'
        ).join('') + '</section>'
    : '';
  return '<div class="' + (isFirst ? '' : 'print-break') + '">' +
    buildOfficialHeaderHtml('الكشف اليومي الشامل للمراقبة — ' + dayLabel,
      'جميع الصفوف واللجان • ' + (rows.length + specialRows.length) + ' لجنة • ' + monitorCount + ' مراقب لجنة • ' + floorMonitorCount + ' مراقب دور',
      { hideMeta: true }) +
    '<table class="daily-print-table w-full text-right mb-4">' +
      '<colgroup><col style="width:12%"><col style="width:21%"><col style="width:17%"><col style="width:33%"><col style="width:17%"></colgroup>' +
      '<thead><tr><th class="text-center">الصف</th><th class="text-center">المادة والتوقيت</th><th class="text-center">اللجنة</th><th class="text-center">المراقبان</th><th class="text-center">التوقيع</th></tr></thead>' +
      '<tbody>' + buildDailyCommitteeRows(rows, true) + buildSpecialDailyPrintRows(specialRows) + '</tbody>' +
    '</table>' +
    floorMonitorHtml +
    '<div class="flex justify-between text-[11px] font-bold mt-4 pt-2 px-4"><div>رئيس لجنة الامتحانات: ______________________</div><div>يعتمد / مدير المدرسة: ______________________</div></div>' +
  '</div>';
}

function getAssignedMonitorNames(dateStr, committees) {
  const names = new Set();
  committees.filter(c => normalizePrintDate(c.date) === normalizePrintDate(dateStr)).forEach(c => {
    if (c.inv1 && c.inv1.name) names.add(String(c.inv1.name).trim());
    if (c.inv2 && c.inv2.name) names.add(String(c.inv2.name).trim());
  });
  getSpecialCommitteePrintRows({ date: normalizePrintDate(dateStr) }).forEach(record => {
    if (record.inv1?.name) names.add(String(record.inv1.name).trim());
    if (record.requiredMonitorCount === 2 && record.inv2?.name) names.add(String(record.inv2.name).trim());
  });
  return Array.from(names).filter(Boolean).sort((a, b) => a.localeCompare(b, 'ar'));
}

function buildMonitorNamesPrintSection(dateStr, committees, isFirst) {
  const dateKey = normalizePrintDate(dateStr);
  const label = ExamConfig.EXAM_DATES_LABELS[dateKey] || dateKey;
  const names = getAssignedMonitorNames(dateKey, committees);
  return '<div class="' + (isFirst ? '' : 'print-break') + '">' +
    buildOfficialHeaderHtml('المراقبون ليوم ' + label, 'عدد المعلمين المكلفين: ' + names.length, { hideMeta: true }) +
    (names.length
      ? '<table class="w-full text-[11px] text-right mb-4"><thead><tr><th class="w-14 text-center">م</th><th>اسم المعلم المكلف بالمراقبة</th></tr></thead><tbody>' +
        names.map((name, index) => '<tr><td class="text-center font-black">' + (index + 1) + '</td><td class="font-bold">' + SecurityUtils.escapeHtml(name) + '</td></tr>').join('') +
        '</tbody></table>'
      : '<p class="rounded-xl border border-slate-300 bg-slate-50 p-5 text-center font-bold text-slate-600">لا توجد أسماء مراقبين مكلفين في هذا التاريخ.</p>') +
  '</div>';
}

function buildDetailedMonitorsPrintSection(dateStr, committees, isFirst) {
  const dateKey = normalizePrintDate(dateStr);
  const rows = sortDailyCommittees(committees.filter(c => normalizePrintDate(c.date) === dateKey));
  const specialRows = getSpecialCommitteePrintRows({ date: dateKey });
  if (!rows.length && !specialRows.length) return '';
  const label = ExamConfig.EXAM_DATES_LABELS[dateKey] || dateKey;
  return '<div class="' + (isFirst ? '' : 'print-break') + '">' +
    buildOfficialHeaderHtml('المراقبون ليوم ' + label, 'التكليفات التفصيلية • ' + (rows.length + specialRows.length) + ' لجنة', { hideMeta: true }) +
    '<table class="daily-print-table w-full text-right mb-4">' +
      '<colgroup><col style="width:12%"><col style="width:21%"><col style="width:17%"><col style="width:50%"></colgroup>' +
      '<thead><tr><th class="text-center">الصف</th><th class="text-center">المادة والتوقيت</th><th class="text-center">اللجنة</th><th class="text-center">المراقبان</th></tr></thead>' +
      '<tbody>' + rows.map(c =>
        '<tr class="daily-committee-row">' +
          '<td class="text-center"><bdi dir="ltr" class="daily-class-code">' + SecurityUtils.escapeHtml(dailyPrintClassCode(c)) + '</bdi></td>' +
          '<td class="daily-subject-cell">' + SecurityUtils.escapeHtml(c.subject) + '<bdi dir="ltr" class="daily-exam-time">' + SecurityUtils.escapeHtml(c.start) + ' – ' + SecurityUtils.escapeHtml(c.end) + '</bdi></td>' +
          '<td class="text-center font-black">لجنة رقم ' + SecurityUtils.escapeHtml(String(c.committeeNum)) + '</td>' +
          '<td class="daily-observers-cell"><div class="daily-observer-first">' + (c.inv1?.name ? SecurityUtils.escapeHtml(c.inv1.name) : '—') + '</div>' +
          (getEffectiveCommitteeRequiredMonitorCount(c) === 1 ? '' : '<div class="daily-observer-second">' + (c.inv2?.name ? SecurityUtils.escapeHtml(c.inv2.name) : 'غير مستكمل') + '</div>') + '</td>' +
        '</tr>'
      ).join('') + buildSpecialDailyPrintRows(specialRows) + '</tbody></table>' +
  '</div>';
}

function normalizeStandbyPrintStage(value) {
  const raw = String(value || '').trim().toLocaleLowerCase('ar');
  const stage = (Array.isArray(state.examStages) ? state.examStages : []).find(item =>
    String(item.id || '').trim().toLocaleLowerCase('ar') === raw ||
    String(item.label || '').trim().toLocaleLowerCase('ar') === raw
  );
  const identity = [raw, String(stage?.id || '').toLocaleLowerCase('ar'),
    String(stage?.label || '').toLocaleLowerCase('ar')].join(' ');
  if (identity.includes('grade12') || identity.includes('grade_12') ||
      identity.includes('ثاني عشر') || identity.includes('الثاني عشر') || raw === '12') return 'grade12';
  if (identity.includes('grade11') || identity.includes('grade_11') ||
      identity.includes('حادي عشر') || identity.includes('الحادي عشر') || raw === '11') return 'grade11';
  if (identity.includes('grade10') || identity.includes('grade_10') ||
      identity.includes('عاشر') || identity.includes('العاشر') || raw === '10') return 'grade10';
  if (identity.includes('grade9') || identity.includes('grade_9') ||
      identity.includes('تاسع') || identity.includes('التاسع') || raw === '9') return 'grade9';
  return '';
}

function buildGrade12StandbyPrintSection(dateSet) {
  const byPeriod = state.standbyPlan && state.standbyPlan.byPeriod;
  const records = byPeriod && typeof byPeriod === 'object' ? Object.values(byPeriod) : [];
  const independent = [];
  let hasSharedPeriod = false;

  records.forEach(record => {
    if (!record || typeof record !== 'object') return;
    const date = normalizePrintDate(record.date);
    if (dateSet?.size && !dateSet.has(date)) return;
    const stages = new Set((Array.isArray(record.stageIds) ? record.stageIds : [])
      .map(normalizeStandbyPrintStage).filter(Boolean));
    if (!stages.has('grade12')) return;
    if (['grade9', 'grade10', 'grade11'].some(stage => stages.has(stage))) {
      hasSharedPeriod = true;
      return;
    }
    const teachers = Array.isArray(record.teachers) ? record.teachers : [];
    const names = [...new Set(teachers.map(teacher => String(teacher?.name || '').trim()).filter(Boolean))];
    independent.push({ date, record, names });
  });

  independent.sort((a, b) =>
    a.date.localeCompare(b.date) ||
    (Number(a.record.startMin) || 0) - (Number(b.record.startMin) || 0) ||
    String(a.record.label || '').localeCompare(String(b.record.label || ''), 'ar')
  );

  const sharedNote = hasSharedPeriod
    ? '<p class="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-[10px] font-bold text-amber-900">توجد فترة احتياط مشتركة مع صفوف أخرى؛ لا تُدرج أسماؤها ضمن احتياط الصف الثاني عشر المستقل.</p>'
    : '';
  if (!independent.length) {
    return '<section class="mt-4"><p class="rounded border border-slate-300 bg-slate-50 p-2 text-[10px] font-bold text-slate-700">لا توجد فترات احتياط مستقلة مسجلة للصف الثاني عشر خلال الفترة المحددة.</p>' +
      sharedNote + '</section>';
  }

  const rows = independent.map(item => {
    const label = String(item.record.label || item.record.periodId || 'فترة غير محددة');
    const day = ExamConfig.EXAM_DATES_LABELS[item.date] || item.record.day || item.date || '—';
    return '<tr><td class="font-bold">' + SecurityUtils.escapeHtml(day) +
      '<br><span class="text-[9px] text-slate-600">' + SecurityUtils.escapeHtml(item.date) + '</span></td>' +
      '<td>' + SecurityUtils.escapeHtml(label) + '</td>' +
      '<td class="font-bold">' + SecurityUtils.escapeHtml(item.names.length ? item.names.join('، ') : 'لم يحدد أسماء احتياط') + '</td></tr>';
  }).join('');

  return '<section class="mt-4">' +
    '<h3 class="font-black text-xs mb-2">احتياط الصف الثاني عشر حسب الفترة</h3>' +
    '<table class="w-full text-[10px] text-right"><thead><tr><th>اليوم والتاريخ</th><th>الفترة</th><th>أسماء الاحتياط المستقل</th></tr></thead><tbody>' +
    rows + '</tbody></table>' + sharedNote + '</section>';
}

function renderPrintArea(committees, stats, totalHours, mode = 'stages', dailyDate = null) {
  const pageStyle = document.getElementById('print-page-style');
  const isLandscape = (mode === 'general' || mode === 'teachers');
  pageStyle.textContent = `@media print { @page { size: A4 ${isLandscape ? 'landscape' : 'portrait'}; margin: ${isLandscape ? '8mm' : '10mm'}; } }`;

  const container = document.getElementById('print-area');
  const stageDefinitions = (Array.isArray(state.examStages) ? state.examStages : []).slice().sort((a, b) =>
    (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) || String(a.label).localeCompare(String(b.label), 'ar')
  );
  const stagePrintSections = stageDefinitions.map((stage, index) => {
    const knownLabels = { 'تاسع': 'الصف التاسع', 'عاشر': 'الصف العاشر', 'حادي عشر': 'الصف الحادي عشر', 'ثاني عشر': 'الصف الثاني عشر' };
    return buildGradePrintSection(stage.label, knownLabels[stage.label] || ('الصف ' + stage.label), committees, index === 0);
  }).join('');
  const gradeOrder = Object.fromEntries(stageDefinitions.map((stage, index) => [stage.label, index]));

  if (mode === 'daily') {
    if (dailyDate) {
      container.innerHTML = buildComprehensiveDailyPrintSection(dailyDate, committees, true);
    } else {
      const dates = ExamConfig.EXAM_DATES_ORDER.filter(d => committees.some(c => c.date === d));
      container.innerHTML = dates.map((d, idx) => buildComprehensiveDailyPrintSection(d, committees, idx === 0)).join('');
    }
  } else if (mode === 'stages') {
    container.innerHTML = stagePrintSections;
  } else if (mode === 'grade12') {
    const selectedDates = typeof getSelectedPrintDates === 'function' ? getSelectedPrintDates() : [];
    const dateSet = new Set(selectedDates.map(normalizePrintDate));
    const rows = committees.filter(c =>
      (c.stageId === 'grade12' || c.grade === 'ثاني عشر') &&
      (!dateSet.size || dateSet.has(normalizePrintDate(c.date)))
    );
    if (!rows.length) {
      container.innerHTML = '<div class="p-8 text-center font-bold">لا توجد لجان للصف الثاني عشر في الفترة المحددة.</div>';
    } else {
      const floorGroups = new Map();
      let hasSharedFloorMonitor = false;
      (Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [])
        .filter(item => dateSet.has(normalizePrintDate(item.date)))
        .forEach(item => {
          const date = normalizePrintDate(item.date);
          const periodId = String(item.periodId || '');
          const periodRows = committees.filter(record =>
            normalizePrintDate(record.date) === date && String(record.periodId || '') === periodId
          );
          const hasGrade12 = periodRows.some(record => record.stageId === 'grade12' || record.grade === 'ثاني عشر');
          const hasCore = periodRows.some(record => ['grade9','grade10','grade11'].includes(record.stageId));
          if (!hasGrade12) return;
          if (hasCore) {
            hasSharedFloorMonitor = true;
            return;
          }
          const teacher = (state.teachers?.omani || []).concat(state.teachers?.expat || [])
            .find(record => String(record.id) === String(item.teacherId));
          if (!teacher) return;
          const firstRecord = periodRows[0];
          const periodLabel = firstRecord && typeof getExamPeriodLabel === 'function'
            ? String(getExamPeriodLabel(firstRecord) || '')
            : '';
          const key = date + '|' + periodId;
          if (!floorGroups.has(key)) floorGroups.set(key, {
            date, periodLabel: periodLabel || ('الفترة ' + periodId), teachers: []
          });
          const group = floorGroups.get(key);
          if (!group.teachers.some(record => String(record.id) === String(teacher.id))) group.teachers.push(teacher);
        });
      const floorRows = [...floorGroups.values()].sort((a,b) =>
        a.date.localeCompare(b.date) || a.periodLabel.localeCompare(b.periodLabel, 'ar')
      ).map(group => group.teachers.map(teacher =>
        '<tr><td class="font-bold">' + SecurityUtils.escapeHtml(ExamConfig.EXAM_DATES_LABELS[group.date] || group.date) +
        '</td><td>' + SecurityUtils.escapeHtml(group.periodLabel) +
        '</td><td>' + SecurityUtils.escapeHtml(teacher.name || '—') + '</td><td></td></tr>'
      ).join('')).join('');
      const floorSection = floorRows
        ? '<h3 class="font-black text-xs mt-4 mb-1">مراقبو الدور للصف الثاني عشر حسب الفترة</h3>' +
          '<table class="w-full text-[10px] text-right"><thead><tr><th>اليوم والتاريخ</th><th>الفترة</th><th>اسم مراقب الدور</th><th>التوقيع</th></tr></thead><tbody>' +
          floorRows + '</tbody></table>'
        : '<p class="mt-4 rounded border border-slate-300 bg-slate-50 p-2 text-[10px] font-bold text-slate-700">لا توجد تكليفات مستقلة لمراقبي الدور في فترات الصف الثاني عشر خلال الفترة المحددة.</p>';

      const standbySection = buildGrade12StandbyPrintSection(dateSet);\n      container.innerHTML = buildGradePrintSection('ثاني عشر', 'الصف الثاني عشر', rows, true) + standbySection + '<section class="mt-4">' + floorSection + '</section>';
    }
  } else if (mode === 'general') {
    const sorted = committees.slice().sort((a, b) =>
      a.date.localeCompare(b.date) ||
      (gradeOrder[a.grade] ?? Number.MAX_SAFE_INTEGER) - (gradeOrder[b.grade] ?? Number.MAX_SAFE_INTEGER) ||
      a.startMin - b.startMin || a.committeeNum - b.committeeNum
    );
    const daySpans = computeGroupSpans(sorted, r => r.date);
    const examSpans = computeGroupSpans(sorted, r => `${r.date}|${r.grade}|${r.startMin}|${r.subject}`);

    const floorGroups = new Map();
    (Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [])
      .filter(item => sorted.some(record =>
        normalizePrintDate(record.date) === normalizePrintDate(item.date) &&
        String(record.periodId || '') === String(item.periodId || '')
      ))
      .forEach(item => {
        const date = normalizePrintDate(item.date);
        const periodId = String(item.periodId || '');
        const matching = sorted.filter(record =>
          normalizePrintDate(record.date) === date && String(record.periodId || '') === periodId
        );
        const first = matching[0];
        const teacher = (state.teachers?.omani || []).concat(state.teachers?.expat || [])
          .find(record => String(record.id) === String(item.teacherId));
        if (!teacher) return;
        const periodLabel = first && typeof getExamPeriodLabel === 'function'
          ? String(getExamPeriodLabel(first) || '')
          : '';
        const key = date + '|' + periodId;
        if (!floorGroups.has(key)) floorGroups.set(key, {
          date, label: periodLabel || ('الفترة ' + periodId), teachers: []
        });
        const group = floorGroups.get(key);
        if (!group.teachers.some(record => String(record.id) === String(teacher.id))) group.teachers.push(teacher);
      });
    const floorMonitorHtml = [...floorGroups.values()].sort((a,b) =>
      a.date.localeCompare(b.date) || a.label.localeCompare(b.label, 'ar')
    ).map(group => group.teachers.map(teacher =>
      `<tr><td class="font-bold">${SecurityUtils.escapeHtml(ExamConfig.EXAM_DATES_LABELS[group.date] || group.date)}</td><td>${SecurityUtils.escapeHtml(group.label)}</td><td>${SecurityUtils.escapeHtml(teacher.name || '—')}</td><td></td></tr>`
    ).join('')).join('');
    container.innerHTML = `
      <div>
        ${buildOfficialHeaderHtml('الكشف العام لجميع لجان اختبارات المدرسة', `جميع المراحل (${stageDefinitions.map(stage => stage.label).join(' • ')}) | عدد اللجان: ${sorted.length}`)}
        <table class="w-full text-[11px] text-right mb-4">
          <thead>
            <tr>
              <th class="w-24 text-center">اليوم والتاريخ</th>
              <th class="w-16 text-center">الصف</th>
              <th class="w-16 text-center">لجنة رقم</th>
              <th class="text-center">المادة</th>
              <th class="w-24 text-center">الوقت</th>
              <th>المراقبون</th>
              <th class="w-32 text-center">التوقيع</th>
            </tr>
          </thead>
          <tbody>
            ${sorted.map((c, idx) => `
              <tr>
                ${daySpans[idx] > 0 ? `<td rowspan="${daySpans[idx]}" class="font-extrabold text-center align-middle bg-slate-50">${c.day}<br/><span class="text-[10px] font-bold text-slate-600">${c.date}</span></td>` : ''}
                ${examSpans[idx] > 0 ? `<td rowspan="${examSpans[idx]}" class="text-center font-extrabold align-middle">${c.grade}</td>` : ''}
                <td class="text-center font-extrabold align-middle">${c.committeeNum}<div class="text-[9px] font-normal text-slate-600">${examClassCodeMarkup(c.grade, c.committeeNum)}</div></td>
                ${examSpans[idx] > 0 ? `<td rowspan="${examSpans[idx]}" class="font-extrabold text-center align-middle">${SecurityUtils.escapeHtml(c.subject)}</td>` : ''}
                ${examSpans[idx] > 0 ? `<td rowspan="${examSpans[idx]}" class="text-center font-bold align-middle">${c.start} - ${c.end}</td>` : ''}
                <td class="split-cell font-semibold">
                  <div class="split-top">${c.inv1 ? SecurityUtils.escapeHtml(c.inv1.name) : '—'}</div>
                  <div class="split-bottom">${getEffectiveCommitteeRequiredMonitorCount(c) === 1 ? 'غير مطلوب' : (c.inv2 ? SecurityUtils.escapeHtml(c.inv2.name) : 'غير مستكمل')}</div>
                </td>
                <td class="split-cell">
                  <div class="split-top"></div>
                  <div class="split-bottom"></div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <h3 class="font-black text-xs mb-1 mt-4">مراقبو الدور حسب الفترة:</h3>
        <table class="w-full text-[11px] text-right mb-4">
          <thead><tr><th class="w-32">اليوم والتاريخ</th><th class="w-28">الفترة</th><th>اسم مراقب الدور</th><th class="w-32">التوقيع</th></tr></thead>
          <tbody>${floorMonitorHtml || '<tr><td colspan="4">لا توجد تكليفات مراقبي دور محفوظة.</td></tr>'}</tbody>
        </table>
      </div>
    `;
  } else if (mode === 'teachers') {
    const sortedTeachers = stats.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const allT = [...state.teachers.omani, ...state.teachers.expat];
    container.innerHTML = `
      <div>
        ${buildOfficialHeaderHtml('الكشف التفصيلي لأنصبة المعلمين', `إجمالي اللجان: ${committees.length} | إجمالي الساعات: ${totalHours} | المعلمون: ${stats.length}`)}
        <table class="w-full text-[11px] text-right mb-4">
          <thead>
            <tr>
              <th class="w-8 text-center">م</th>
              <th>اسم المعلم</th>
              <th class="w-24 text-center">التخصص</th>
              <th class="w-12 text-center">الأيام</th>
              <th class="w-14 text-center">الساعات</th>
              <th>المواد واللجان والتواريخ</th>
            </tr>
          </thead>
          <tbody>
            ${sortedTeachers.map((t, idx) => {
              const sortedSlots = t.slots.slice().sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
              const details = sortedSlots.map(s => `${s.day} ${s.date} (${s.start}): ${SecurityUtils.escapeHtml(s.subject)} [${SecurityUtils.escapeHtml(s.committeeLabel)}] (${s.hours} س)`).join(' • ');
              return `
                <tr>
                  <td class="text-center">${idx + 1}</td>
                  <td class="font-bold">${SecurityUtils.escapeHtml(t.name)}</td>
                  <td class="text-center text-[10px]">${SecurityUtils.escapeHtml(t.subject || 'عام')}</td>
                  <td class="text-center font-bold">${t.daysSet.size}</td>
                  <td class="text-center font-bold">${t.hours} س</td>
                  <td class="text-[10px]">${details}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
      <div class="print-break">
        ${buildOfficialHeaderHtml('كشف أيام التفريغ للتصحيح حسب المادة والصف', 'تفريغ كامل لمعلمي كل مادة لتصحيح اختبارات صفوفهم')}
        <table class="w-full text-[11px] text-right mb-4">
          <thead><tr><th>يوم التفريغ</th><th>فئة المعلمين المفرّغين</th><th>المادة والصف المُصحَّح</th><th>تاريخ الاختبار</th><th class="text-center">العدد</th></tr></thead>
          <tbody>
            ${(state.gradingReleaseSchedule || []).map(row => {
              const count = allT.filter(t => row.matchSubjects.includes(t.subject)).length;
              return `<tr><td class="font-bold">${SecurityUtils.escapeHtml(row.releaseDateLabel)}</td><td>${SecurityUtils.escapeHtml(row.groupLabel)}</td><td>تفريغ لتصحيح: ${SecurityUtils.escapeHtml(row.examLabel)}</td><td>${SecurityUtils.escapeHtml(row.examDateLabel)}</td><td class="text-center font-bold">${count}</td></tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  } else if (mode === 'doors') {
    container.innerHTML = `
      <div>
        ${buildOfficialHeaderHtml('بطاقات أبواب لجان الاختبارات', 'تُقص وتُعلَّق على أبواب القاعات الامتحانية')}
        <div class="grid grid-cols-2 gap-4">
          ${committees.map(c => `
            <div class="door-card border-2 border-slate-800 rounded-xl p-4 text-center space-y-2 bg-white">
              <div class="text-[11px] font-bold text-slate-600">مدرسة أبو دجانة الأنصاري للبنين (9 – 12)</div>
              <div class="text-2xl font-black text-teal-800 border-y-2 border-slate-300 py-1.5">لجنة رقم (${c.committeeNum}) — ${examClassCodeMarkup(c.grade, c.committeeNum)}</div>
              <div class="text-base font-extrabold text-slate-900">${SecurityUtils.escapeHtml(c.subject)}</div>
              <div class="text-xs font-bold text-slate-700">${c.day} ${c.date} • الساعة ${c.start} – ${c.end} (${c.hours} س)</div>
              <div class="text-xs font-bold pt-2 border-t border-slate-300 text-right">
                <div>المراقب الأول: ${c.inv1 ? SecurityUtils.escapeHtml(c.inv1.name) : '—'}</div>
                <div>المراقب الثاني: ${c.inv2 ? SecurityUtils.escapeHtml(c.inv2.name) : 'غير مستكمل'}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }
}

// =========================================================================


// WhatsApp roster lists committee monitors and manually assigned floor monitors.
function buildMonitorWhatsAppMessage(dates, committees) {
  const lines = [];
  const formatDate = value => {
    const parts = normalizePrintDate(value).split('/');
    return parts.length === 3 ? parts[2] + '\\' + parts[1] + '\\' + parts[0] : String(value || '');
  };
  dates.forEach(date => {
    const dateRows = committees.filter(committee => normalizePrintDate(committee.date) === date);
    if (!dateRows.length) return;
    const dayName = dateRows[0].day || ExamConfig.EXAM_DATES_LABELS[date] || '';
    const dayLabel = 'غدا';
    lines.push('*المراقبون ليوم ' + dayLabel + '*', 'تاريخ (' + formatDate(date) + ')');
    const periods = getExamPeriodGroups(dateRows);
    periods.forEach((period, periodIndex) => {
      const periodRows = dateRows.filter(row => getExamPeriodKey(row) === period.key)
        .slice().sort((a,b) => Number(a.committeeNum || 0) - Number(b.committeeNum || 0));
      const names = [];
      const seen = new Set();
      periodRows.forEach(row => [row.inv1, row.inv2].forEach(teacher => {
        const name = String(teacher?.name || '').trim();
        if (name && !seen.has(name)) { seen.add(name); names.push(name); }
      }));
      const periodNumber = period.periodId === '1' ? 1 :
        (period.periodId === '2' ? 2 :
          (periods.length === 1 && period.startMin >= 600 ? 2 : periodIndex + 1));
      const periodLabel = periodNumber === 1 ? 'الأولى' : periodNumber === 2 ? 'الثانية' : 'الثالثة';
      lines.push('', '*الفترة ' + periodLabel + '*');
      if (!names.length) lines.push('لا توجد أسماء مكلفين.');
      else names.forEach((name,index) => lines.push((index + 1) + '. ' + name));
      const floorRoster = [
        ...(state.teachers?.omani || []),
        ...(state.teachers?.expat || [])
      ];
      const floorNames = (Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [])
        .filter(item => normalizePrintDate(item.date) === date && String(item.periodId || '') === String(period.periodId || ''))
        .map(item => floorRoster.find(teacher => String(teacher.id) === String(item.teacherId))?.name)
        .map(name => String(name || '').trim()).filter(Boolean);
      if (floorNames.length) {
        lines.push('', '*مراقبو الدور — تعيين يدوي*');
        floorNames.forEach((name,index) => lines.push((index + 1) + '. ' + name));
      }
      if (periodNumber === 2) {
        const firstCommittee = periodRows[0];
        const start = firstCommittee?.start || '';
        lines.push('', '*ملاحظة:*', 'تبدأ الفترة الثانية الساعة ' + (start || 'حسب الجدول المعتمد') + '.');
      }
    });
  });
  return lines.join('\n');
}

// Print Center presentation only. Gate calculation, authorization and print actions remain in the main application.
function renderPrintGateChecklist(state, gateContext = {}) {
  const list = document.getElementById('print-gate-list');
  const progress = document.getElementById('print-gate-progress');
  if (!list || !progress) return;
  const gates = getPrintGateResults(state, gateContext);
  const complete = gates.filter(gate => gate.ok).length;
  const blockers = gates.filter(gate => !gate.ok && gate.blocking === true).length;
  const warnings = gates.filter(gate => !gate.ok && gate.blocking !== true).length;
  progress.textContent = complete + ' / ' + gates.length + ' مكتمل • ' +
    (blockers ? blockers + ' موانع' : 'لا موانع') +
    (warnings ? ' • ' + warnings + ' تنبيهات' : '');
  progress.className = 'shrink-0 rounded-xl px-3 py-2 text-xs font-black ' +
    (blockers === 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900');
  list.innerHTML = gates.map(gate => {
    const warningOnly = !gate.ok && gate.blocking !== true;
    const tone = gate.ok
      ? 'border-emerald-200 bg-emerald-50/80 text-emerald-950'
      : (warningOnly
        ? 'border-amber-200 bg-amber-50/90 text-amber-950'
        : 'border-rose-200 bg-rose-50/80 text-rose-950');
    const status = gate.ok ? 'مكتمل' : (warningOnly ? 'تنبيه — لا يمنع هذا الكشف' : 'مانع لهذا الكشف');
    const icon = gate.ok ? '✓' : (warningOnly ? '!' : '×');
    const action = !gate.ok
      ? '<button type="button" data-print-fix="' + gate.fix + '" class="shrink-0 rounded-lg border border-current/20 bg-white/80 px-2 py-1 text-[10px] font-extrabold hover:bg-white">' +
        SecurityUtils.escapeHtml(gate.action) + '</button>'
      : '';
    return '<article data-print-gate="' + gate.id + '" data-ready="' + String(gate.ok) +
      '" data-blocking="' + String(gate.blocking === true) +
      '" class="min-w-0 rounded-xl border p-3 ' + tone + '">' +
      '<div class="flex items-start gap-2"><span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full ' +
      (gate.ok ? 'bg-emerald-600 text-white' : (warningOnly ? 'bg-amber-500 text-white' : 'bg-rose-600 text-white')) +
      ' text-xs font-black">' + icon + '</span>' +
      '<div class="min-w-0 flex-1"><div class="flex flex-wrap items-center justify-between gap-1"><strong class="text-[11px] font-black">' +
      SecurityUtils.escapeHtml(gate.label) + '</strong><span class="text-[9px] font-black">' + status + '</span></div>' +
      '<p class="mt-1 text-[10px] leading-5 opacity-80">' + SecurityUtils.escapeHtml(gate.detail) + '</p></div></div>' +
      (action ? '<div class="mt-2 flex justify-end">' + action + '</div>' : '') +
      '</article>';
  }).join('');
}

// Every report uses the same seven independent print gates.

function updatePrintCenterSummary(state, gateContext = {}) {
  renderPrintGateChecklist(state, gateContext);
  const dates = getSelectedPrintDates();
  document.querySelectorAll('[data-print-date-mode]').forEach(button => {
    const active = button.dataset.printDateMode === printDateMode;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('is-active', active);
  });
  document.getElementById('print-center-range').classList.toggle('hidden', printDateMode !== 'range');
  const summary = document.getElementById('print-center-date-summary');
  const count = document.getElementById('print-center-count');
  if (!dates.length) {
    summary.textContent = 'يرجى تحديد فترة صحيحة لا تتجاوز سنة واحدة.';
    count.textContent = '0 لجنة • 0 مراقب';
    return;
  }
  const dateLabel = date => ExamConfig.EXAM_DATES_LABELS[date] || date;
  summary.textContent = dates.length === 1
    ? dateLabel(dates[0])
    : 'الفترة: ' + dateLabel(dates[0]) + ' — ' + dateLabel(dates[dates.length - 1]);
  const dateSet = new Set(dates);
  const selected = (state.assignments || []).filter(committee => dateSet.has(normalizePrintDate(committee.date)));
  const names = new Set();
  selected.forEach(committee => {
    if (committee.inv1?.name) names.add(committee.inv1.name);
    if (committee.inv2?.name) names.add(committee.inv2.name);
  });
  count.textContent = selected.length + ' لجنة • ' + names.size + ' مراقب';
}

function getSelectedPrintDates() {
  // The official print center owns the current date controls. Grade 12 remains
  // on its independent renderer, but must consume the same selected dates.
  const officialMode = document.getElementById('official-print-date-mode');
  if (officialMode) {
    const available = Array.from(new Set(
      (typeof getActiveCommittees === 'function' ? getActiveCommittees() : [])
        .map(item => normalizePrintDate(item && item.date))
        .filter(Boolean)
    )).sort();
    if (officialMode.value === 'single') {
      const single = document.getElementById('official-print-date-single');
      return single && available.includes(single.value) ? [single.value] : [];
    }
    if (officialMode.value === 'range') {
      const fromInput = document.getElementById('official-print-date-from');
      const toInput = document.getElementById('official-print-date-to');
      const from = fromInput && fromInput.value;
      const to = toInput && toInput.value;
      if (!from || !to || from > to) return [];
      return available.filter(date => date >= from && date <= to);
    }
    return available;
  }

  // Backward-compatible fallback for the standalone legacy report entry points.
  if (typeof printDateMode !== 'undefined' && printDateMode === 'today') return [dateInputToKey(omanDateInputValue(0))];
  if (typeof printDateMode !== 'undefined' && printDateMode === 'tomorrow') return [dateInputToKey(omanDateInputValue(1))];
  const fromInput = document.getElementById('print-center-date-from');
  const toInput = document.getElementById('print-center-date-to');
  const from = fromInput && fromInput.value;
  const to = toInput && toInput.value;
  if (!from || !to || from > to) return [];
  const start = new Date(from + 'T12:00:00Z');
  const end = new Date(to + 'T12:00:00Z');
  const dayCount = Math.floor((end - start) / 86400000) + 1;
  if (!Number.isFinite(dayCount) || dayCount < 1 || dayCount > 366) return [];
  const dates = [];
  for (let i = 0; i < dayCount; i++) {
    const date = new Date(start.getTime() + i * 86400000);
    dates.push(date.getUTCFullYear() + '/' + String(date.getUTCMonth() + 1).padStart(2, '0') + '/' + String(date.getUTCDate()).padStart(2, '0'));
  }
  return dates;
}
