// =========================================================================
// MODULE 7: UI Feedback Helpers (Toast & Clipboard)
// =========================================================================
'use strict';

function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  const colors = {
    success: 'bg-emerald-600 text-white border border-emerald-400/50',
    error: 'bg-rose-600 text-white border border-rose-400/50',
    warning: 'bg-amber-600 text-white border border-amber-400/50',
    info: 'bg-slate-800 text-white border border-white/20'
  };
  el.className = `${colors[type] || colors.info} px-4 py-3 rounded-2xl shadow-2xl text-xs sm:text-sm font-bold backdrop-blur-md transition-opacity duration-300`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3600);
}

function copyTextSafe(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast('تم نسخ جدول المعلم للواتساب!', 'success')).catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); showToast('تم نسخ جدول المعلم للواتساب!', 'success'); }
  catch (e) { showToast('تعذر النسخ التلقائي', 'error'); }
  document.body.removeChild(ta);
}


// Pure count projection: only live, saved committee seats are counted.
// A teacher is counted once across the full schedule, even when assigned to
// multiple committees or stages. Grade 12 and special-committee totals remain
// visible as separate slices without duplicating the school-wide unique total.
function computeTeacherMonitoringCounts(teachers, assignments, committees, specialRecords) {
  const roster = Array.isArray(teachers) ? teachers : [];
  const rosterById = new Map();
  let invalidDirectoryEntries = 0;
  roster.forEach(teacher => {
    const id = String(teacher?.id || '').trim();
    if (!id) {
      invalidDirectoryEntries++;
      return;
    }
    if (!rosterById.has(id)) rosterById.set(id, teacher);
  });

  const stageOf = value => {
    const key = String(value || '').trim().toLocaleLowerCase('ar');
    if (key === 'grade9' || key === '9' || key.includes('تاسع')) return 'grade9';
    if (key === 'grade10' || key === '10' || key.includes('عاشر')) return 'grade10';
    if (key === 'grade11' || key === '11' || key.includes('حادي عشر')) return 'grade11';
    if (key === 'grade12' || key === '12' || key.includes('ثاني عشر')) return 'grade12';
    return '';
  };
  const stageSets = {
    grade9: new Set(), grade10: new Set(), grade11: new Set(), grade12: new Set()
  };
  const specialIds = new Set();
  const staleIds = new Set();
  const assignmentByUid = new Map(
    (Array.isArray(assignments) ? assignments : []).map(item => [String(item?.uid || ''), item])
  );
  const seatTeacherId = (record, slot) => {
    const person = record?.[slot] || record?.[slot + 'Manual'] || null;
    const value = String(record?.[slot + 'Id'] || person?.id || '').trim();
    // External name-only monitors are valid committee entries, but are not
    // teachers from the school directory and must not inflate its headcount.
    return person?.externalManual === true || person?.external === true ||
      value.startsWith('external:') ? '' : value;
  };

  const addDuty = (rawIds, rawStages, isSpecial) => {
    const ids = [...new Set((Array.isArray(rawIds) ? rawIds : [rawIds])
      .map(value => String(value || '').trim()).filter(Boolean))];
    const stages = [...new Set((Array.isArray(rawStages) ? rawStages : [rawStages])
      .map(stageOf).filter(Boolean))];
    ids.forEach(id => {
      if (!rosterById.has(id)) {
        staleIds.add(id);
        return;
      }
      if (isSpecial) specialIds.add(id);
      stages.forEach(stage => stageSets[stage].add(id));
    });
  };

  (Array.isArray(committees) ? committees : []).forEach(committee => {
    const saved = assignmentByUid.get(String(committee?.uid || ''));
    if (!saved) return;
    const rawStage = committee?.stageId || committee?.grade || committee?.stageLabel || '';
    const stages = [rawStage];
    const stage = stageOf(rawStage);
    const configuredSeats = Number(
      saved?.dashboardManualOverride?.requiredMonitorCount ??
      committee?.dashboardManualOverride?.requiredMonitorCount ??
      committee?.requiredMonitorCount
    );
    const requiredSeats = configuredSeats === 1 || configuredSeats === 2
      ? configuredSeats : (stage === 'grade9' ? 1 : 2);
    const ids = [seatTeacherId(saved, 'inv1')];
    if (requiredSeats === 2) ids.push(seatTeacherId(saved, 'inv2'));
    addDuty(ids, stages, false);
  });

  (Array.isArray(specialRecords) ? specialRecords : []).forEach(record => {
    const stages = Array.isArray(record?.stageIds) && record.stageIds.length
      ? record.stageIds : [record?.stageId || record?.grade || ''];
    const configuredSeats = Number(record?.requiredMonitorCount ?? record?.monitorCount ?? 1);
    const requiredSeats = configuredSeats === 2 ? 2 : 1;
    const ids = [seatTeacherId(record, 'inv1')];
    if (requiredSeats === 2) ids.push(seatTeacherId(record, 'inv2'));
    addDuty(ids, stages, true);
  });

  const coreIds = new Set([
    ...stageSets.grade9, ...stageSets.grade10, ...stageSets.grade11
  ]);
  const paidIds = stageSets.grade12;
  const totalAssigned = new Set([...coreIds, ...paidIds]);
  const nationalityCounts = { omani: 0, expat: 0, unknown: 0 };
  totalAssigned.forEach(id => {
    const nationality = String(rosterById.get(id)?.nat || '');
    if (nationality === 'عماني') nationalityCounts.omani++;
    else if (nationality === 'وافد') nationalityCounts.expat++;
    else nationalityCounts.unknown++;
  });

  return {
    directoryTotal: rosterById.size,
    assignedTotal: totalAssigned.size,
    unassignedTotal: Math.max(0, rosterById.size - totalAssigned.size),
    assignedCore: coreIds.size,
    assignedGrade12: paidIds.size,
    grade9: stageSets.grade9.size,
    grade10: stageSets.grade10.size,
    grade11: stageSets.grade11.size,
    grade12: stageSets.grade12.size,
    specialTotal: specialIds.size,
    assignedOmani: nationalityCounts.omani,
    assignedExpat: nationalityCounts.expat,
    assignedUnknownNationality: nationalityCounts.unknown,
    staleAssignmentIds: staleIds.size,
    invalidDirectoryEntries
  };
}

// The directory card is a projection of the same assignment rows produced by
// the allocation engine. While a proposal exists, its 9–11 and paid Grade 12
// rows take precedence; the official saved assignments remain untouched.
function buildTeacherMonitoringOverviewModel(
  teachers, savedAssignments, activeCommittees, specialRecords, pendingProposal, workspaceMode, gradingReleaseRows = []
) {
  const isProposalPreview = !!pendingProposal &&
    Array.isArray(pendingProposal.committees) &&
    Array.isArray(pendingProposal.grade12Committees);
  const isWorkspaceDraft = !isProposalPreview &&
    ['new', 'edit'].includes(String(workspaceMode || ''));
  const proposalRows = isProposalPreview
    ? [...pendingProposal.committees, ...pendingProposal.grade12Committees]
    : null;
  const sourceAssignments = isProposalPreview ? proposalRows : savedAssignments;
  const sourceCommittees = isProposalPreview ? proposalRows : activeCommittees;
  return {
    counts: computeTeacherMonitoringCounts(
      teachers, sourceAssignments, sourceCommittees, specialRecords
    ),
    gradingReleaseRows: Array.isArray(gradingReleaseRows) ? gradingReleaseRows.slice() : [],
    isProposalPreview,
    isWorkspaceDraft,
    source: isProposalPreview ? 'proposal' : isWorkspaceDraft ? 'draft' : 'saved',
    workspaceMode: isWorkspaceDraft ? String(workspaceMode) : '',
    createdAt: isProposalPreview ? String(pendingProposal.createdAt || '') : ''
  };
}

// Department-level release dates are derived from the saved material decisions,
// grouped by subject, date and stage. Per-teacher exceptions are intentionally ignored.
function getTeacherGroupGradingReleaseEntries(group, releaseRows) {
  const groupId = String(group?.id || '');
  if (!groupId) return [];
  const scienceDirectoryGroups = new Set([
    'science-physics','science-chemistry','science-biology','science-environmental'
  ]);
  const groupTeachers = Array.isArray(group?.teachers) ? group.teachers : [];
  const releaseRowBelongsToGroup = (row, date, stageId) => {
    const rowGroupId = String(row?.groupId || '');
    if (rowGroupId === groupId) return true;
    // The teacher directory intentionally keeps Science split by specialty,
    // while correction decisions are stored against the shared "science" cohort.
    // Reuse the same release-token validator as the allocation engine so Physics,
    // Chemistry, Environmental Science and Biology beneficiaries see only the
    // dates that actually apply to their specialty and stage.
    if (rowGroupId !== 'science' || !scienceDirectoryGroups.has(groupId) ||
        !groupTeachers.length ||
        typeof ConstraintValidator === 'undefined' ||
        typeof ConstraintValidator.isGradingReleaseDay !== 'function') return false;
    const subjectKeys = Array.isArray(row?.subjectMatchKeys) && row.subjectMatchKeys.length
      ? row.subjectMatchKeys
      : (Array.isArray(row?.matchSubjects) ? row.matchSubjects : []);
    if (!subjectKeys.length) return false;
    const scope = String(row?.releaseScope || '');
    const tokens = new Set(subjectKeys.map(value => {
      const subject = typeof normalizeTeacherExamSubject === 'function'
        ? normalizeTeacherExamSubject(value) : String(value || '').trim();
      if (!subject) return '';
      return '__release__:science|' + stageId + '|' + subject + (scope ? '|' + scope : '');
    }).filter(Boolean));
    if (!tokens.size) return false;
    const singleRowMap = { [date]: tokens };
    return groupTeachers.some(teacher =>
      ConstraintValidator.isGradingReleaseDay(teacher, date, singleRowMap)
    );
  };
  const entries = new Map();
  (Array.isArray(releaseRows) ? releaseRows : []).forEach(row => {
    if (row?.status !== 'released') return;
    const date = String(row.releaseDate || '').trim().replace(/-/g, '/');
    const stageId = String(row.stageId || '');
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(date) ||
        !releaseRowBelongsToGroup(row, date, stageId)) return;
    const key = date + '|' + stageId;
    if (!entries.has(key)) {
      let dateLabel = date;
      try {
        const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(date);
        if (match) {
          const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
          const weekday = new Intl.DateTimeFormat('ar-OM', { weekday: 'long', timeZone: 'UTC' }).format(day);
          dateLabel = weekday + ' ' + date;
        }
      } catch (_) {}
      entries.set(key, { date, dateLabel, stageId, stageLabel: String(row.stageLabel || stageId || 'مرحلة غير محددة') });
    }
  });
  return [...entries.values()].sort((a, b) => a.date.localeCompare(b.date) || a.stageId.localeCompare(b.stageId));
}

// Stateless teacher-directory presentation helpers.
function renderTeacherDirectoryOverview(groups, monitoringModel) {
  const root = document.getElementById('teacher-group-overview');
  if (!root) return;
  const items = Array.isArray(groups) ? groups : [];
  const teachers = items.flatMap(group => Array.isArray(group.teachers) ? group.teachers : []);
  const model = monitoringModel && monitoringModel.counts
    ? monitoringModel
    : { counts: monitoringModel || computeTeacherMonitoringCounts(teachers, [], [], []),
        isProposalPreview: false, isWorkspaceDraft: false, source: 'saved', workspaceMode: '', createdAt: '' };
  const counts = model.counts;
  const isProposalPreview = model.isProposalPreview === true;
  const isWorkspaceDraft = model.source === 'draft' || model.isWorkspaceDraft === true;
  const sourceLabel = isProposalPreview ? 'معاينة خوارزمية التوزيع'
    : isWorkspaceDraft
      ? (model.workspaceMode === 'edit' ? 'مسودة تعديل التوزيع' : 'مسودة توزيع جديد')
      : 'التوزيع الرسمي المعتمد';
  const sourceBadge = isProposalPreview
    ? '<span class="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-[10px] font-black text-amber-900">معاينة غير معتمدة</span>'
    : isWorkspaceDraft
      ? '<span class="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-[10px] font-black text-amber-900">مسودة غير معتمدة — النسخة الرسمية لم تتغير</span>'
      : '<span class="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[10px] font-black text-emerald-800">اعتماد رسمي محفوظ</span>';
  const sourceNote = isProposalPreview
    ? 'هذه الأرقام مستخرجة مباشرة من مقترح الخوارزمية الحالي، وتشمل الصفوف 9–11 والثاني عشر المدفوع واللجنة الخاصة. لا تصبح تكليفات رسمية إلا بعد الاعتماد والحفظ.'
    : isWorkspaceDraft
      ? 'هذه الأرقام تمثل حالة مساحة العمل الحالية بعد التعديل أو الحفظ المحلي، ولا تعني أن التوزيع أصبح رسمياً. يبقى التوزيع الرسمي السابق كما هو حتى اكتمال الاعتماد السحابي.'
      : 'هذه الأرقام مستخرجة من التوزيع الرسمي المحفوظ سحابياً، وتشمل الصفوف 9–11 والثاني عشر المدفوع واللجنة الخاصة.';
  const number = value => Number(value || 0).toLocaleString('en');
  const stageCards = [
    ['grade9', 'التاسع', counts.grade9],
    ['grade10', 'العاشر', counts.grade10],
    ['grade11', 'الحادي عشر', counts.grade11],
    ['grade12', 'الثاني عشر · مدفوع', counts.grade12]
  ].map(([stage, label, value]) =>
    '<div class="rounded-xl border border-slate-200 bg-white px-3 py-2.5">' +
      '<div class="text-[10px] font-bold text-slate-500">' + label + '</div>' +
      '<div class="mt-1 text-xl font-black tabular-nums text-slate-900" data-monitor-count="' + stage + '">' + number(value) + '</div>' +
      '<div class="text-[10px] text-slate-500">معلم فريد مكلّف</div></div>'
  ).join('');
  const staleNote = counts.staleAssignmentIds
    ? '<p class="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-900">' +
      'تنبيه: ' + number(counts.staleAssignmentIds) +
      ' معرّف تكليف لا يطابق معلماً موجوداً في الدليل؛ لم يُحتسب ضمن العدد الفعلي.</p>' : '';
  const invalidNote = counts.invalidDirectoryEntries
    ? '<p class="mt-2 text-[11px] font-bold text-rose-700">' +
      number(counts.invalidDirectoryEntries) +
      ' سجل في الدليل بلا معرّف ثابت، لذلك لا يمكن احتسابه كمعلم قابل للإسناد.</p>' : '';
  const overview =
    '<section id="teacher-monitoring-assignment-overview" data-source-mode="' + String(model.source || 'saved') +
      '" data-workspace-mode="' + SecurityUtils.escapeHtml(model.workspaceMode || '') +
      '" data-directory-total="' + counts.directoryTotal + '" data-assigned-total="' + counts.assignedTotal +
      '" data-assigned-core="' + counts.assignedCore + '" data-assigned-grade12="' + counts.assignedGrade12 +
      '" data-special-total="' + counts.specialTotal + '" data-created-at="' + SecurityUtils.escapeHtml(model.createdAt || '') +
      '" class="md:col-span-2 xl:col-span-3 rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50 via-white to-teal-50 p-4 text-slate-900 shadow-sm" aria-live="polite">' +
      '<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">' +
        '<div><div class="flex flex-wrap items-center gap-2"><span class="text-xs font-black text-teal-800">' + sourceLabel + '</span>' + sourceBadge + '</div>' +
        '<div class="mt-1 flex flex-wrap items-baseline gap-2"><strong class="text-4xl font-black tabular-nums tracking-tight text-slate-950" data-monitor-count="assigned-total">' +
          number(counts.assignedTotal) + '</strong><span class="text-sm font-bold text-slate-700">معلماً فريداً مكلّفاً فعلياً</span></div>' +
        '<p class="mt-1 text-xs text-slate-600">من أصل ' + number(counts.directoryTotal) +
          ' معلماً فريداً في دليل الكنترول؛ غير المكلّفين حالياً: ' + number(counts.unassignedTotal) + '.</p></div>' +
        '<div class="grid grid-cols-2 gap-2 text-center">' +
          '<div class="rounded-xl border border-teal-200 bg-teal-50 px-4 py-2"><b class="block text-2xl font-black tabular-nums text-teal-900" data-monitor-count="core">' +
            number(counts.assignedCore) + '</b><span class="text-[10px] font-bold text-teal-800">الصفوف 9–11</span></div>' +
          '<div class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2"><b class="block text-2xl font-black tabular-nums text-amber-900" data-monitor-count="grade12">' +
            number(counts.assignedGrade12) + '</b><span class="text-[10px] font-bold text-amber-800">الثاني عشر المدفوع</span></div>' +
        '</div></div>' +
      '<div class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">' + stageCards + '</div>' +
      '<div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-bold text-slate-600">' +
        '<span>من اللجنة الخاصة: ' + number(counts.specialTotal) + ' معلماً فريداً</span>' +
        '<span>عمانيون: ' + number(counts.assignedOmani) + '</span>' +
        '<span>وافدون: ' + number(counts.assignedExpat) + '</span>' +
        '<span>جنسية غير مؤكدة: ' + number(counts.assignedUnknownNationality) + '</span>' +
      '</div>' +
      '<p class="mt-2 text-[10px] leading-5 text-slate-600">' + sourceNote +
        ' يُحسب المعلم مرة واحدة في الإجمالي المدرسي مهما تعددت لجانه؛ وتُحسب أعداد الصفوف بصورة مستقلة، وقد يتكرر المعلم نفسه بين صفين. التكليفات الخارجية بالاسم فقط والمقاعد غير المطلوبة أو الشاغرة لا تدخل في العدد.</p>' +
      staleNote + invalidNote +
    '</section>';
  const groupsHtml = items.length ? items.map(group => {
    const names = group.teachers.map(t => SecurityUtils.escapeHtml(t.name)).join('، ');
    const releaseEntries = getTeacherGroupGradingReleaseEntries(group, model.gradingReleaseRows);
    const days = releaseEntries.map(entry =>
      '<span class="inline-flex items-center gap-1 rounded-lg border border-teal-200/20 bg-teal-400/15 px-2 py-1 text-[10px]">' +
        '<b>' + SecurityUtils.escapeHtml(entry.dateLabel) + '</b>' +
        '<span class="opacity-80">· ' + SecurityUtils.escapeHtml(entry.stageLabel) + '</span>' +
      '</span>'
    ).join('');
    return '<section class="rounded-2xl border border-white/15 bg-white/10 p-4 text-white shadow-lg">' +
      '<div class="flex items-center justify-between gap-2"><b class="text-sm">' +
      SecurityUtils.escapeHtml(group.label) + '</b><span class="rounded-full bg-white/15 px-2 py-1 text-[10px]">' +
      group.teachers.length + ' معلم</span></div><p class="mt-2 text-[10px] leading-5 text-slate-200">' + names +
      '</p><div class="mt-2 flex flex-wrap gap-1 text-[10px]"><span class="rounded-full bg-emerald-500/20 px-2 py-1">عماني ' +
      group.teachers.filter(t => t.nat === 'عماني').length +
      '</span><span class="rounded-full bg-amber-500/20 px-2 py-1">وافد ' +
      group.teachers.filter(t => t.nat === 'وافد').length +
      '</span><span class="rounded-full bg-rose-500/20 px-2 py-1">غير مؤكد ' +
      group.teachers.filter(t => t.nat === 'غير محدد').length +
      '</span></div>' +
      (days
        ? '<div class="mt-3 border-t border-white/10 pt-2"><b class="text-[10px] text-teal-200">أيام التفريغ للتصحيح</b><div class="mt-2 flex flex-wrap gap-1">' +
          days + '</div><p class="mt-2 text-[9px] text-slate-300">وفق قرارات تفريغ المادة المحفوظة؛ الاستثناءات الفردية لا تظهر هنا.</p></div>'
        : '<div class="mt-3 border-t border-white/10 pt-2"><b class="text-[10px] text-teal-200">أيام التفريغ للتصحيح</b><p class="mt-1 text-[10px] text-slate-300">لم يعتمد تفريغ جماعي لهذه المادة بعد.</p><p class="mt-1 text-[9px] text-slate-400">الاستثناءات الفردية تظهر في صف المعلم ولا تمثل تفريغاً للمادة.</p></div>') +
      '</section>';
  }).join('') : '<div class="rounded-2xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500 md:col-span-2 xl:col-span-3">استورد دليل المدرسة لعرض الأسماء حسب الأقسام.</div>';
  root.innerHTML = overview + groupsHtml;
}
function applyTeacherDirectoryGroupTheme(isLight = document.body.classList.contains('theme-light')) {
  const background = isLight ? '#e2e8f0' : '#164e63';
  const titleColor = isLight ? '#0f172a' : '#f1f5f9';
  const metaColor = isLight ? '#475569' : '#f1f5f9';
  // Use the table body's actual ID directly; do not depend on an ancestor
  // selector when the teacher panel is moved or reparented by the responsive shell.
  document.querySelectorAll('#tbody-manage-teachers tr.teacher-directory-group-heading').forEach(row => {
    // Set the shorthand and longhand: existing utility CSS applies a
    // background shorthand to the row, which can otherwise retain its
    // dark background even when individual cells have switched to light.
    row.style.setProperty('background', background, 'important');
    row.style.setProperty('background-color', background, 'important');
    row.querySelectorAll('td').forEach(cell => {
      cell.style.setProperty('background', background, 'important');
      cell.style.setProperty('background-color', background, 'important');
      cell.style.setProperty('color', titleColor, 'important');
      cell.querySelectorAll('b').forEach(node => node.style.setProperty('color', titleColor, 'important'));
      cell.querySelectorAll('span, div.mt-1').forEach(node => node.style.setProperty('color', metaColor, 'important'));
    });
  });
}


// Stateless teacher dropdown and dashboard KPI presentation helpers.
function populateSubjectDropdowns() {
  const subjectFilter = document.getElementById('t-filter-subject');
  const selectedSubject = subjectFilter.value || 'all';
  subjectFilter.innerHTML = '<option value="all">كل التخصصات</option>' + ExamConfig.SUBJECT_OPTIONS.map(s => `<option value="${SecurityUtils.escapeHtml(s)}">${SecurityUtils.escapeHtml(s)}</option>`).join('');
  if ([...subjectFilter.options].some(option => option.value === selectedSubject)) subjectFilter.value = selectedSubject;
  document.getElementById('t-filter-excuse').innerHTML = '<option value="all">كل الاستثناءات الفردية</option><option value="has">لديهم استثناءات فردية</option><option value="none">بدون استثناءات فردية</option>' + ExamConfig.EXAM_DATES_ORDER.map(date => `<option value="${SecurityUtils.escapeHtml(date)}">${SecurityUtils.escapeHtml(ExamConfig.EXAM_DATES_LABELS[date] || date)}</option>`).join('');
  document.getElementById('bulk-assign-subject').innerHTML = ExamConfig.SUBJECT_OPTIONS.map(s => `<option value="${SecurityUtils.escapeHtml(s)}">${SecurityUtils.escapeHtml(s)}</option>`).join('');
}

const commandKpiAnimationFrames = new WeakMap();

function setCommandKpiNumber(elementId, value, suffix = '') {
  const element = document.getElementById(elementId);
  const target = Number(value);
  if (!element) return;
  if (!Number.isFinite(target)) {
    const previousFrame = commandKpiAnimationFrames.get(element);
    if (previousFrame) cancelAnimationFrame(previousFrame);
    commandKpiAnimationFrames.delete(element);
    element.textContent = String(value);
    return;
  }
  const finalText = String(Math.round(target)) + suffix;
  const previousFrame = commandKpiAnimationFrames.get(element);
  if (previousFrame) cancelAnimationFrame(previousFrame);

  const reduceMotion = typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (element.dataset.commandKpiAnimated === 'true' || reduceMotion) {
    commandKpiAnimationFrames.delete(element);
    element.textContent = finalText;
    element.dataset.commandKpiAnimated = 'true';
    return;
  }

  element.dataset.commandKpiAnimated = 'true';
  const startedAt = performance.now();
  const duration = 820;
  const tick = now => {
    if (!element.isConnected) {
      commandKpiAnimationFrames.delete(element);
      return;
    }
    const progress = Math.min(1, Math.max(0, (now - startedAt) / duration));
    const eased = 1 - Math.pow(1 - progress, 3);
    element.textContent = String(Math.round(target * eased)) + suffix;
    if (progress < 1) {
      commandKpiAnimationFrames.set(element, requestAnimationFrame(tick));
    } else {
      commandKpiAnimationFrames.delete(element);
    }
  };
  commandKpiAnimationFrames.set(element, requestAnimationFrame(tick));
}
