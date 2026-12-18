// =========================================================================
// MODULE 9A: Exam Control Dashboard, Timeline & Stage Renderers
// =========================================================================
// Rendering only: persistence, allocation decisions and access enforcement remain in the main application.

// MODULE 9: UI Renderer (Command Dashboard, Stages, Teachers, Results)
// =========================================================================
function renderDirtyState() {
  const banner = document.getElementById('dirty-banner');
  banner.classList.toggle('hidden', !state.distributionDirty);
  document.getElementById('hdr-demo-pill').classList.toggle('hidden', !state.isDemoMode);
}

function renderHeaderStats(committeesOverride) {
  const committees = Array.isArray(committeesOverride) ? committeesOverride : getActiveCommittees();
  const { peak } = computePeakConcurrent(committees);
  const dailyRequirement = computeDailyStaffRequirement(committees);
  const directoryCounts = computeTeacherMonitoringCounts(
    [...state.teachers.omani, ...state.teachers.expat],
    state.assignments,
    committees,
    window.ExamSpecialCommittee?.getPrintRecords?.() || []
  );
  const totalT = directoryCounts.directoryTotal;
  const peakEl = document.getElementById('hdr-peak-concurrent');
  if (peakEl) peakEl.textContent = peak;
  document.getElementById('nav-teacher-count').textContent = totalT;
  const statusEl = document.getElementById('hdr-omani-status');
  if (statusEl) {
    statusEl.className = totalT < dailyRequirement.peak
      ? 'bg-rose-500/25 border border-rose-400/50 text-rose-200 px-3 py-1 rounded-full'
      : 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 px-3 py-1 rounded-full';
  }
}


// Premium visual timeline state is presentation-only; the official schedule and
// committee identifiers remain the single source of truth.
let activeCommandTimelineDate = null;
let commandTimelineSlots = new Map();
let commandTimelineHasAnimated = false;
let commandTimelineClockInterval = null;

function updateCommandTimelineNowMarkers() {
  const axisRoot = document.getElementById('cmd-live-time-axis');
  const lanesRoot = document.getElementById('cmd-live-lanes');
  if (!axisRoot || !lanesRoot) return;
  axisRoot.querySelectorAll('.cmd-live-now-line').forEach(marker => marker.remove());
  lanesRoot.querySelectorAll('.cmd-live-now-line').forEach(marker => marker.remove());
  const today = commandTimelineTodayKey();
  if (activeCommandTimelineDate !== today) return;
  const timelineStart = Number(axisRoot.dataset.timelineStart);
  const timelineEnd = Number(axisRoot.dataset.timelineEnd);
  if (!Number.isFinite(timelineStart) || !Number.isFinite(timelineEnd) || timelineEnd <= timelineStart) return;
  const clockParts = new Intl.DateTimeFormat('en', {
    timeZone:'Asia/Muscat', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  }).formatToParts(new Date());
  const clock = Object.fromEntries(clockParts.map(part => [part.type, part.value]));
  const nowMinute = Number(clock.hour) * 60 + Number(clock.minute);
  if (nowMinute < timelineStart || nowMinute > timelineEnd) return;
  const position = (((nowMinute - timelineStart) / (timelineEnd - timelineStart)) * 100) + '%';
  const createMarker = accessible => {
    const marker = document.createElement('span');
    marker.className = 'cmd-live-now-line';
    marker.style.insetInlineStart = position;
    marker.setAttribute('aria-label', accessible ? 'الوقت الحالي بتوقيت مسقط' : 'aria-hidden');
    if (!accessible) marker.setAttribute('aria-hidden', 'true');
    return marker;
  };
  axisRoot.appendChild(createMarker(true));
  lanesRoot.querySelectorAll('.cmd-live-track').forEach(track => track.appendChild(createMarker(false)));
}

function openCommandTimelineSlot(slot) {
  if (!slot) return;
  const modal = document.getElementById('cmd-live-slot-modal');
  const list = document.getElementById('cmd-live-slot-list');
  if (!modal || !list) return;

  const assignments = new Map((state.assignments || []).map(item => [item.uid, item]));
  const committees = Array.isArray(slot.committees) ? slot.committees : [];
  document.getElementById('cmd-live-slot-kicker').textContent = slot.stage.label + ' • ' + commandTimelineDateLabel(slot.date);
  document.getElementById('cmd-live-slot-title').textContent = [...slot.subjects].join('، ') || 'اختبار المرحلة';
  document.getElementById('cmd-live-slot-meta').textContent =
    slot.start + ' – ' + slot.end + ' • ' + examArabicCommitteeCountLabel(committees.length) + ' • ' + slot.stage.label;

  list.innerHTML = committees.map(committee => {
    const assignment = assignments.get(committee.uid);
    const first = assignment?.inv1?.name || 'لم يعيّن';
    const requiredCount = assignment?.dashboardManualOverride?.requiredMonitorCount === 1 ||
      assignment?.dashboardManualOverride?.requiredMonitorCount === 2
      ? assignment.dashboardManualOverride.requiredMonitorCount : getRequiredMonitorCount(committee);
    const second = requiredCount === 1 ? 'غير مطلوب' : (assignment?.inv2?.name || 'لم يعيّن');
    const complete = !!(assignment?.inv1 && (requiredCount === 1 ||
      (assignment?.inv2 && assignment.inv1.id !== assignment.inv2.id)));
    const locked = !!state.lockedCommittees?.[committee.uid];
    return '<article class="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">' +
      '<div class="min-w-0"><div class="flex flex-wrap items-center gap-2">' +
      '<strong class="text-sm font-black text-slate-900">' + SecurityUtils.escapeHtml(committee.committeeLabel || ('لجنة ' + committee.committeeNum)) + '</strong>' +
      '<span class="rounded-full px-2 py-1 text-[10px] font-extrabold ' + (complete ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800') + '">' +
      (complete ? 'مكتملة' : 'غير مكتملة') + '</span>' +
      (locked ? '<span class="rounded-full bg-amber-100 px-2 py-1 text-[10px] font-extrabold text-amber-800">🔒 مثبتة</span>' : '') +
      '</div><p class="mt-1 text-xs font-bold text-slate-600">' + SecurityUtils.escapeHtml(committee.subject || '') +
      ' • ' + SecurityUtils.escapeHtml(committee.classLabel || '') + '</p>' +
      '<p class="mt-2 text-xs leading-6 text-slate-700">المراقب الأول: <b>' + SecurityUtils.escapeHtml(first) +
      '</b><br>المراقب الثاني: <b>' + SecurityUtils.escapeHtml(second) + '</b></p></div>' +
      '<button type="button" data-timeline-open-committee="' + SecurityUtils.escapeHtml(committee.uid) +
        '" class="shrink-0 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-extrabold text-emerald-800 hover:bg-emerald-100">تفاصيل اللجنة ←</button>' +
      '</article>';
  }).join('');

  modal.classList.remove('hidden');
  document.getElementById('cmd-live-slot-close')?.focus();
}

function renderCommandTimeline(committees) {
  const root = document.getElementById('cmd-live-timeline');
  const daysRoot = document.getElementById('cmd-live-days');
  const axisRoot = document.getElementById('cmd-live-time-axis');
  const lanesRoot = document.getElementById('cmd-live-lanes');
  const dateLabel = document.getElementById('cmd-live-date-label');
  if (!root || !daysRoot || !axisRoot || !lanesRoot || !dateLabel) return;

  const rows = Array.isArray(committees) ? committees : [];
  const today = commandTimelineTodayKey();
  const scheduledDates = rows.map(item => commandTimelineDateKey(item.date)).filter(Boolean);
  // Only official committee dates are selectable; never invent an unscheduled weekend/current day.
  const dates = [...new Set(scheduledDates)].sort();
  const summaryRange = document.getElementById('cmd-timeline-range');
  if (summaryRange) {
    summaryRange.textContent = dates.length
      ? commandTimelineDateLabel(dates[0]) + (dates.length > 1 ? ' — ' + commandTimelineDateLabel(dates[dates.length - 1]) : '')
      : 'لا توجد اختبارات مجدولة';
  }

  if (!dates.length) {
    activeCommandTimelineDate = null;
    daysRoot.innerHTML = '';
    dateLabel.textContent = 'لا توجد أيام اختبار في الجدول الحالي';
    axisRoot.innerHTML = [7,8,9,10,11,12,13].map(hour =>
      '<span style="inset-inline-start:' + (((hour - 7) / 6) * 100) + '%">' +
      String(hour).padStart(2, '0') + ':00</span>'
    ).join('');
    lanesRoot.innerHTML = '<div class="cmd-live-lane-empty" style="margin-top:10px">لا توجد لجان نشطة لعرضها حالياً.</div>';
    return;
  }

  if (!activeCommandTimelineDate || !dates.includes(activeCommandTimelineDate)) {
    activeCommandTimelineDate = dates.find(date => date >= today) || dates[0];
  }
  const selectedDate = activeCommandTimelineDate;
  const selectedRecords = rows.filter(item => commandTimelineDateKey(item.date) === selectedDate);
  commandTimelineSlots = new Map();

  const validTimes = selectedRecords.flatMap(record => [
    Number.isFinite(Number(record.startMin)) ? Number(record.startMin) : commandTimelineTimeMinutes(record.start),
    Number.isFinite(Number(record.endMin)) ? Number(record.endMin) : commandTimelineTimeMinutes(record.end)
  ]).filter(Number.isFinite);
  const minTime = validTimes.length ? Math.min(...validTimes) : 480;
  const maxTime = validTimes.length ? Math.max(...validTimes) : 780;
  const timelineStart = Math.min(420, Math.floor(minTime / 60) * 60);
  const timelineEnd = Math.max(780, Math.ceil(maxTime / 60) * 60);
  const timelineSpan = Math.max(60, timelineEnd - timelineStart);
  const tickStep = timelineSpan > 9 * 60 ? 120 : 60;
  const timeTicks = [];
  for (let minute = timelineStart; minute <= timelineEnd; minute += tickStep) timeTicks.push(minute);
  if (timeTicks[timeTicks.length - 1] !== timelineEnd) timeTicks.push(timelineEnd);

  daysRoot.innerHTML = dates.map(date => {
    const dayRecords = rows.filter(item => commandTimelineDateKey(item.date) === date);
    const parts = date.split('/');
    const dateObject = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12));
    const weekday = new Intl.DateTimeFormat('ar-OM', { timeZone: 'Asia/Muscat', weekday: 'short' }).format(dateObject);
    const dayState = date < today ? 'completed' : (date === today ? 'today' : 'upcoming');
    const committeeCountLabel = examArabicCommitteeCountLabel(dayRecords.length);
    return '<button type="button" class="cmd-live-day" data-live-date="' + date +
      '" data-committee-count="' + dayRecords.length + '" data-exam-day-state="' + dayState + '" aria-pressed="' +
      String(date === selectedDate) + '" title="عرض اختبارات ' + SecurityUtils.escapeHtml(commandTimelineDateLabel(date)) + '">' +
      '<small>' + SecurityUtils.escapeHtml(weekday) + ' • ' + parts[2] + '/' + parts[1] + '</small>' +
      '<strong>' + SecurityUtils.escapeHtml(committeeCountLabel) + '</strong></button>';
  }).join('');

  dateLabel.textContent = (selectedDate === today ? 'اليوم في ' : 'اختبارات يوم ') + commandTimelineDateLabel(selectedDate);
  axisRoot.innerHTML = timeTicks.map(minute =>
    '<span style="inset-inline-start:' + (((minute - timelineStart) / timelineSpan) * 100) + '%">' +
    String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0') + '</span>'
  ).join('');
  axisRoot.dataset.timelineStart = String(timelineStart);
  axisRoot.dataset.timelineEnd = String(timelineEnd);

  const stages = Array.isArray(state.examStages) ? state.examStages : [];
  const stageColors = { grade9: '#1D4ED8', grade10: '#047857', grade11: '#B45309', grade12: '#0B192C' };
  let slotSequence = 0;
  const stageRows = stages.map(stage => {
    const stageRecords = selectedRecords.filter(item =>
      item.stageId === stage.id ||
      (!item.stageId && item.grade === stage.label)
    );
    const color = stageColors[stage.id] || '#a9bfd0';
    const slots = new Map();
    stageRecords.forEach(record => {
      const startMin = Number.isFinite(Number(record.startMin))
        ? Number(record.startMin) : commandTimelineTimeMinutes(record.start);
      const endMin = Number.isFinite(Number(record.endMin))
        ? Number(record.endMin) : commandTimelineTimeMinutes(record.end);
      if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) return;
      const key = startMin + '|' + endMin;
      if (!slots.has(key)) slots.set(key, {
        startMin,
        endMin,
        start: record.start || '',
        end: record.end || '',
        committees: [],
        subjects: new Set()
      });
      const slot = slots.get(key);
      slot.committees.push(record);
      slot.subjects.add(String(record.subject || 'اختبار').trim());
    });

    const orderedSlots = [...slots.values()].sort((a,b) => a.startMin - b.startMin || a.endMin - b.endMin);
    // If sessions overlap only partially, place them on separate visual rows rather than hiding one.
    const visualRowEnds = [];
    const laidOutSlots = orderedSlots.map(slot => {
      let row = visualRowEnds.findIndex(end => end <= slot.startMin);
      if (row < 0) row = visualRowEnds.length;
      visualRowEnds[row] = slot.endMin;
      return { ...slot, visualRow: row };
    });
    const trackHeight = Math.max(54, visualRowEnds.length * 48 + 8);
    const blocks = laidOutSlots.map(slot => {
      const rawStart = ((slot.startMin - timelineStart) / timelineSpan) * 100;
      const rawEnd = ((slot.endMin - timelineStart) / timelineSpan) * 100;
      const left = Math.max(0, Math.min(100, rawStart));
      const right = Math.max(0, Math.min(100, rawEnd));
      const width = Math.max(1.5, right - left);
      const subjects = [...slot.subjects];
      const title = subjects.join('، ') + ' • ' + slot.committees.length + ' لجنة • ' + slot.start + '–' + slot.end;
      const shortSubject = subjects.length > 1 ? subjects[0] + ' +' + (subjects.length - 1) : subjects[0];
      const slotId = 'slot-' + (++slotSequence);
      commandTimelineSlots.set(slotId, { stage, date: selectedDate, ...slot });
      const top = 5 + slot.visualRow * 48;
      return '<button type="button" class="cmd-live-block" data-live-slot="' + slotId +
        '" style="--stage-accent:' + color + ';inset-inline-start:' + left + '%;width:' + width + '%;top:' + top + 'px;bottom:auto;height:42px" title="' +
        SecurityUtils.escapeHtml(title) + '" aria-label="' + SecurityUtils.escapeHtml(title) + '">' +
        '<strong>' + SecurityUtils.escapeHtml(shortSubject) + '</strong>' +
        '<small>' + SecurityUtils.escapeHtml(examArabicCommitteeCountLabel(slot.committees.length)) + ' • ' + SecurityUtils.escapeHtml(slot.start) + '–' + SecurityUtils.escapeHtml(slot.end) + '</small>' +
        '</button>';
    }).join('');

    return '<div class="cmd-live-lane" data-live-stage="' + SecurityUtils.escapeHtml(stage.id) + '">' +
      '<div class="cmd-live-stage-name"><span>' + SecurityUtils.escapeHtml(stage.label) + '</span>' +
      '<small>' + SecurityUtils.escapeHtml(examArabicCommitteeCountLabel(stageRecords.length)) + '</small></div>' +
      '<div class="cmd-live-track" style="height:' + trackHeight + 'px;--cmd-time-divisions:' + Math.max(1,Math.ceil(timelineSpan / 60)) + '">' + blocks + (blocks ? '' : '<div class="cmd-live-lane-empty">لا توجد اختبارات لهذه المرحلة في هذا اليوم</div>') + '</div>' +
      '</div>';
  }).join('');

  lanesRoot.innerHTML = stageRows || '<div class="cmd-live-lane-empty">لا توجد مراحل مهيأة.</div>';
  updateCommandTimelineNowMarkers();
  if (!commandTimelineClockInterval) {
    commandTimelineClockInterval = window.setInterval(updateCommandTimelineNowMarkers, 30000);
  }
  if (commandTimelineHasAnimated) {
    lanesRoot.querySelectorAll('.cmd-live-block').forEach(block => block.classList.add('cmd-live-static'));
  } else if (lanesRoot.querySelector('.cmd-live-block')) {
    commandTimelineHasAnimated = true;
  }
}

function renderCommandPriorityQueue(committees) {
  const root = document.getElementById('cmd-priority-list');
  const count = document.getElementById('cmd-priority-count');
  if (!root || !count) return;

  const assignments = new Map((state.assignments || []).map(item => [item.uid, item]));
  const validation = state.lastValidation || {};
  const violations = Array.isArray(validation.violations) ? validation.violations : [];
  const requiresReview = Array.isArray(validation.requiresReview) ? validation.requiresReview : [];
  const stageOrder = new Map((state.examStages || []).map((stage, index) => [stage.id, index]));

  const priorityRows = (Array.isArray(committees) ? committees : []).map(committee => {
    const assignment = assignments.get(committee.uid);
    const inv1 = assignment?.inv1 || null;
    const inv2 = assignment?.inv2 || null;
    const assignedCount = Number(!!inv1) + Number(!!inv2);
    const manualCount = assignment?.dashboardManualOverride?.requiredMonitorCount;
    const requiredCount = manualCount === 1 || manualCount === 2
      ? manualCount : getRequiredMonitorCount(committee);
    const duplicateObserver = !!(inv1 && inv2 && inv1.id === inv2.id);
    const label = String(committee.committeeLabel || ('لجنة ' + committee.committeeNum));
    const hasViolation = violations.some(message => String(message || '').includes(label));
    const needsReview = requiresReview.some(message => String(message || '').includes(label));

    let stateKey = '';
    let stateLabel = '';
    let priority = 99;
    if (state.distributionDirty) {
      stateKey = 'stale';
      stateLabel = 'التوزيع يحتاج إعادة اعتماد';
      priority = 0;
    } else if (hasViolation || duplicateObserver) {
      stateKey = 'blocked';
      stateLabel = duplicateObserver ? 'تكرار مراقب في اللجنة' : 'مخالفة تمنع الاعتماد';
      priority = 1;
    } else if (assignedCount < requiredCount) {
      stateKey = 'missing';
      stateLabel = assignedCount === 0
        ? (requiredCount === 1 ? 'مقعد المراقبة شاغر' : 'مقعدا المراقبة شاغران')
        : 'مقعد مراقبة شاغر';
      priority = 2;
    } else if (needsReview) {
      stateKey = 'review';
      stateLabel = 'بيانات تحتاج تأكيداً';
      priority = 3;
    } else {
      return null;
    }

    const stage = (state.examStages || []).find(item =>
      item.id === committee.stageId || item.label === committee.grade
    );
    return {
      committee,
      assignment,
      assignedCount,
      requiredCount,
      duplicateObserver,
      stateKey,
      stateLabel,
      priority,
      stageId: stage?.id || committee.stageId || '',
      stageOrder: stageOrder.get(stage?.id || committee.stageId) ?? 999
    };
  }).filter(Boolean).sort((a, b) =>
    a.priority - b.priority ||
    commandTimelineDateKey(a.committee.date).localeCompare(commandTimelineDateKey(b.committee.date)) ||
    a.stageOrder - b.stageOrder ||
    Number(a.committee.committeeNum || 0) - Number(b.committee.committeeNum || 0) ||
    String(a.committee.uid).localeCompare(String(b.committee.uid))
  );

  count.textContent = priorityRows.length + ' حالة';
  if (!priorityRows.length) {
    root.innerHTML = '<p class="cmd-priority-empty">' +
      (committees.length
        ? 'لا توجد لجان ناقصة أو ملاحظات اعتماد معلّقة وفق البيانات الحالية.'
        : 'لا توجد لجان مفعّلة في الجدول الرسمي حالياً.') +
      '</p>';
    return;
  }

  const visibleRows = priorityRows.slice(0, 8);
  root.innerHTML = visibleRows.map(row => {
    const committee = row.committee;
    const actionLabel = row.assignment ? 'فتح تفاصيل اللجنة' : 'فتح المرحلة';
    const seatText = row.assignedCount + ' من ' + row.requiredCount + ' مراقبين';
    const subject = String(committee.subject || 'المادة غير محددة');
    const stageLabel = String(committee.grade || committee.stageId || 'مرحلة غير محددة');
    const dateLabel = commandTimelineDateLabel(committee.date);
    return '<button type="button" class="cmd-priority-item" data-priority-open="' +
      SecurityUtils.escapeHtml(committee.uid) + '" data-priority-stage="' +
      SecurityUtils.escapeHtml(row.stageId) + '" aria-label="' +
      SecurityUtils.escapeHtml(row.stateLabel + '، ' + row.committee.committeeLabel + '، ' + subject + '، ' + actionLabel) + '">' +
      '<span class="cmd-priority-marker" data-priority-state="' + row.stateKey + '" aria-hidden="true"></span>' +
      '<span class="cmd-priority-copy">' +
        '<span class="cmd-priority-title">' + SecurityUtils.escapeHtml(committee.committeeLabel || ('لجنة ' + committee.committeeNum)) + '</span>' +
        '<span class="cmd-priority-meta">' + SecurityUtils.escapeHtml(stageLabel) + ' • ' +
          SecurityUtils.escapeHtml(subject) + ' • اليوم: ' +
          SecurityUtils.escapeHtml(committee.day || 'غير محدد') + '</span>' +
        '<span class="cmd-priority-state" data-priority-state="' + row.stateKey + '">' +
          SecurityUtils.escapeHtml(row.stateLabel) + '</span>' +
      '</span>' +
      '<span class="cmd-priority-side">' +
        '<span class="cmd-priority-seat-count">' + seatText + '</span>' +
        '<span class="cmd-priority-date">' + SecurityUtils.escapeHtml(dateLabel) + ' • ' +
          SecurityUtils.escapeHtml((committee.start || '') + '–' + (committee.end || '')) + '</span>' +
        '<span class="cmd-priority-action">' + actionLabel + ' ←</span>' +
      '</span>' +
    '</button>';
  }).join('') + (priorityRows.length > visibleRows.length
    ? '<p class="cmd-priority-more">وتوجد ' + (priorityRows.length - visibleRows.length) + ' حالات أخرى ضمن القائمة.</p>'
    : '');
}

function renderDashboard(committeesOverride) {
  const committees = Array.isArray(committeesOverride) ? committeesOverride : getActiveCommittees();
  const managerPanel = document.getElementById('cmd-dashboard-committee-manager');
  const managerSelect = document.getElementById('cmd-dashboard-committee-select');
  const managerCanEdit = typeof examCloudAccess !== 'undefined' &&
    examCloudAccess?.canManage === true &&
    (typeof EXAM_COMMITTEES_VIEWER_MODE === 'undefined' || EXAM_COMMITTEES_VIEWER_MODE !== true) &&
    Array.isArray(state.assignments) && state.distributionDirty !== true;
  if (managerPanel) managerPanel.classList.toggle('hidden', !managerCanEdit);
  if (managerSelect) {
    const previousSelection = managerSelect.value;
    const assignmentsByUid = new Map((state.assignments || []).map(item => [String(item.uid), item]));
    const selectableCommittees = committees.filter(item => assignmentsByUid.has(String(item.uid)));
    managerSelect.innerHTML = '<option value="">اختر لجنة من التوزيع المحفوظ...</option>' +
      selectableCommittees.map(item => {
        const stageLabel = String(item.grade || item.stageId || 'مرحلة غير محددة');
        const committeeLabel = String(item.committeeLabel || ('لجنة ' + item.committeeNum));
        const subject = String(item.subject || 'مادة غير محددة');
        const dateLabel = commandTimelineDateLabel(item.date);
        return '<option value="' + SecurityUtils.escapeHtml(item.uid) + '">' +
          SecurityUtils.escapeHtml(stageLabel + ' • ' + committeeLabel + ' • ' + subject + ' • ' + dateLabel) +
          '</option>';
      }).join('');
    if (selectableCommittees.some(item => String(item.uid) === previousSelection)) {
      managerSelect.value = previousSelection;
    }
    managerSelect.disabled = !managerCanEdit || selectableCommittees.length === 0;
    const openButton = document.getElementById('btn-dashboard-open-committee');
    if (openButton) openButton.disabled = managerSelect.disabled;
  }
  const scheduleDates = [...new Set(committees.map(item => commandTimelineDateKey(item.date)).filter(Boolean))].sort();
  const scheduleSubtitle = document.getElementById('exam-command-subtitle');
  if (scheduleSubtitle) {
    scheduleSubtitle.textContent = scheduleDates.length
      ? 'مدرسة أبو دجانة الأنصاري • الفصل الدراسي الأول • الدور الأول • ' + commandTimelineDateLabel(scheduleDates[0]) +
        (scheduleDates.length > 1 ? ' — ' + commandTimelineDateLabel(scheduleDates[scheduleDates.length - 1]) : '')
      : 'مدرسة أبو دجانة الأنصاري • الفصل الدراسي الأول • الدور الأول • لا توجد اختبارات مجدولة';
  }
  const totalT = state.teachers.omani.length + state.teachers.expat.length;
  const { peak, peakDate } = computePeakConcurrent(committees);
  const dailyRequirement = computeDailyStaffRequirement(committees);
  const assignedByUid = new Map((state.assignments || []).map(item => [item.uid, item]));
  const assigned = committees.filter(committee => {
    const assignment = assignedByUid.get(committee.uid);
    const required = assignment?.dashboardManualOverride?.requiredMonitorCount === 1 ||
      assignment?.dashboardManualOverride?.requiredMonitorCount === 2
      ? assignment.dashboardManualOverride.requiredMonitorCount : getRequiredMonitorCount(committee);
    if (!assignment?.inv1) return false;
    if (required === 1) return !assignment.inv2;
    return !!assignment.inv2 && String(assignment.inv1.id) !== String(assignment.inv2.id);
  }).length;
  const pct = committees.length ? Math.round((assigned / committees.length) * 100) : 0;

  setCommandKpiNumber('cmd-kpi-teachers', totalT);
  document.getElementById('cmd-kpi-mode').textContent = state.isDemoMode ? 'بيانات تجريبية' : 'بيانات تشغيلية معتمدة';
  setCommandKpiNumber('cmd-kpi-committees', committees.length);
  setCommandKpiNumber('cmd-kpi-completion', pct, '%');
  document.getElementById('cmd-kpi-completion-sub').textContent = `${assigned} / ${committees.length} لجنة`;
  const completionBar = document.getElementById('cmd-kpi-completion-bar');
  const completionTrack = completionBar?.parentElement;
  if (completionBar) completionBar.style.width = Math.min(100, Math.max(0, pct)) + '%';
  if (completionTrack) completionTrack.setAttribute('aria-valuenow', String(Math.min(100, Math.max(0, pct))));
  renderCommandPriorityQueue(committees);

  if (state.assignments && !state.distributionDirty) {
    const combinedFairness = state.fairnessMetrics;
    const avgFair = Math.round((combinedFairness.hoursPct + combinedFairness.daysPct + combinedFairness.afternoonPct) / 3);
    setCommandKpiNumber('cmd-kpi-fairness', avgFair, '%');
    setCommandKpiNumber('cmd-kpi-safety', combinedFairness.safetyPct, '%');
    document.getElementById('cmd-kpi-version').textContent = `إصدار #${state.distributionVersion}`;
  } else {
    document.getElementById('cmd-kpi-fairness').textContent = '—';
    document.getElementById('cmd-kpi-safety').textContent = state.distributionDirty ? 'قديم' : '—';
    document.getElementById('cmd-kpi-version').textContent = state.distributionDirty ? 'يحتاج إعادة توزيع' : 'لم يُعتمد';
  }

  // Smart Alerts
  const alerts = [];
  if (state.isDemoMode) alerts.push({ cls: 'bg-amber-500/20 border-amber-400/40 text-amber-100', text: '⚠️ النظام يعمل حالياً ببيانات تجريبية — أدخل أسماء المعلمين الفعليين قبل الطباعة الرسمية.' });
  if (state.distributionDirty) alerts.push({ cls: 'bg-rose-500/25 border-rose-400/50 text-rose-100', text: '🔄 تم تعديل البيانات؛ اضغط «توزيع المراقبة» لتحديث النتائج.' });
  const minimumDailyMonitorStaff = Math.max(0, ...dailyRequirement.details.map(item =>
    Number(item.minimumTeachers ?? item.requiredSeats ?? 0)
  ));
  if (totalT < minimumDailyMonitorStaff) {
    const peakInfo = dailyRequirement.details.find(item =>
      Number(item.minimumTeachers ?? item.requiredSeats ?? 0) === minimumDailyMonitorStaff
    );
    alerts.push({ cls: 'bg-rose-500/25 border-rose-400/50 text-rose-100', text: `❗ عدد المعلمين (${totalT}) لا يكفي لتغطية مقاعد مراقبي اللجان يوم ${peakInfo?.date || dailyRequirement.peakDate}: المطلوب ${minimumDailyMonitorStaff} مراقباً.` });
  }
  if (alerts.length === 0) alerts.push({ cls: 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100', text: '✅ جميع المؤشرات سليمة وجاهزة للاعتماد والطباعة.' });
  document.getElementById('cmd-alerts-count').textContent = `${alerts.length} حالة`;
  document.getElementById('cmd-alerts-list').innerHTML = alerts.map(a => `<span class="border px-3 py-1 rounded-xl font-bold ${a.cls}">${SecurityUtils.escapeHtml(a.text)}</span>`).join('');

  // Keep stage cards driven by the same configurable stage registry.
  const stageSectionCount = stage => Array.isArray(stage?.committeeNumbers)
    ? stage.committeeNumbers.length
    : Math.max(0, Number(stage?.sections) || 0);
  const stageCardContainer = document.getElementById('home-custom-stage-cards');
  const customStages = state.examStages.filter(stage => !['grade9','grade10','grade11','grade12'].includes(stage.id));
  stageCardContainer.innerHTML = customStages.map(stage => {
    const examCount = state.examSchedule.filter(ex => ex.stageId === stage.id).length;
    return '<button type="button" data-open-custom-stage="' + SecurityUtils.escapeHtml(stage.id) + '" class="text-right glass-panel rounded-2xl p-5 border border-sky-300/30 bg-gradient-to-br from-sky-500/15 to-teal-600/10 flex flex-col justify-between min-h-[150px] cursor-pointer group">' +
      '<div class="flex items-center justify-between gap-2"><span class="w-11 h-11 rounded-xl bg-sky-500/20 border border-sky-300/30 flex items-center justify-center text-lg font-black text-sky-100">' + SecurityUtils.escapeHtml(String(stage.label).replace(/^الصف\s*/, '').slice(0,3)) + '</span>' +
      '<span class="text-[11px] font-bold rounded-full px-2.5 py-1 bg-white/10 text-sky-100">' + stageSectionCount(stage) + ' فصول</span></div>' +
      '<div class="mt-3"><h3 class="font-black text-white text-lg">لجان ' + SecurityUtils.escapeHtml(stage.label) + '</h3><p class="text-xs text-slate-300 mt-1">' + examCount + ' اختبارات في الجدول الرسمي</p></div>' +
      '<div class="mt-3 pt-2 border-t border-white/10 text-xs font-bold text-sky-100">فتح وإدارة اللجان ←</div></button>';
  }).join('');
  [['grade9','home-badge-g9'],['grade10','home-badge-g10'],['grade11','home-badge-g11'],['grade12','home-badge-g12']].forEach(([id,badgeId]) => {
    const stage = state.examStages.find(item => item.id === id);
    const card = document.querySelector('[data-open-stage="' + id + '"]');
    if (stage && card) {
      const heading = card.querySelector('h3');
      if (heading) heading.textContent = 'لجان ' + stage.label;
      const badge = document.getElementById(badgeId);
      if (badge) badge.textContent = stageSectionCount(stage) + (id === 'grade12' ? ' شعب' : ' فصول');
    }
  });

  // Timeline
  const byDate = {};
  committees.forEach(c => {
    if (!byDate[c.date]) byDate[c.date] = { count: 0, subjects: new Set() };
    byDate[c.date].count++;
    byDate[c.date].subjects.add(c.subject.split('(')[0].trim());
  });
  document.getElementById('cmd-timeline').innerHTML = ExamConfig.EXAM_DATES_ORDER.map(d => {
    const info = byDate[d] || { count: 0, subjects: new Set() };
    const label = (ExamConfig.EXAM_DATES_LABELS[d] || d).split(' ')[0];
    return `
      <button data-quick-daily="${d}" title="اضغط لطباعة كشف يوم ${label} (${d})" class="timeline-day-btn bg-white/10 hover:bg-white/20 border border-white/15 rounded-xl p-2.5 text-center transition cursor-pointer">
        <div class="text-[11px] font-black text-teal-300">${label}</div>
        <div class="text-[10px] text-slate-300">${d.slice(5)}</div>
        <div class="timeline-day-count text-sm font-black text-white mt-1">${info.count} لجنة</div>
        <div class="text-[9px] text-teal-300/80 mt-0.5">🖨️ كشف اليوم</div>
      </button>
    `;
  }).join('');
}

function renderStage(stageKey) {
  state.activeStage = stageKey;
  const titleEl = document.getElementById('stage-title'), subEl = document.getElementById('stage-subtitle'), g11Bar = document.getElementById('stage-g11-toolbar'), grid = document.getElementById('stage-exams-grid');
  document.querySelectorAll('.stage-switch-btn').forEach(btn => {
    btn.className = btn.dataset.openStage === stageKey
      ? 'stage-switch-btn px-3 py-1.5 rounded-xl text-xs font-extrabold bg-teal-500 text-white border border-teal-400 cursor-pointer'
      : 'stage-switch-btn px-3 py-1.5 rounded-xl text-xs font-bold bg-white/10 text-slate-200 hover:bg-white/20 border border-white/20 cursor-pointer';
  });

  const assignedMap = {};
  (state.assignments || []).forEach(c => { assignedMap[c.uid] = c; });

  const buildExamStatusBadge = (uids) => {
    if (uids.length === 0) return '<span class="text-[10px] font-extrabold bg-slate-200 text-slate-700 px-2 py-0.5 rounded-full">معطّلة</span>';
    const done = uids.filter(u => assignedMap[u] && assignedMap[u].inv1 && assignedMap[u].inv2).length;
    if (done === uids.length) return `<span class="text-[10px] font-extrabold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">✅ مكتملة (${done}/${uids.length})</span>`;
    if (done > 0) return `<span class="text-[10px] font-extrabold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">⚠️ تحتاج مراجعة (${done}/${uids.length})</span>`;
    return `<span class="text-[10px] font-extrabold bg-rose-100 text-rose-800 px-2 py-0.5 rounded-full">⏳ غير مكتملة (0/${uids.length})</span>`;
  };

  if (stageKey === 'grade9' || stageKey === 'grade10') {
    const is9 = stageKey === 'grade9';
    const stageConfig = state.examStages.find(item => item.id === stageKey);
    const comms = (stageConfig?.committeeNumbers || (is9 ? ExamConfig.G9_COMMITTEES : ExamConfig.G10_COMMITTEES)).slice();
    const stageTitles = { grade9: 'لجان صف التاسع', grade10: 'لجان صف العاشر', grade11: 'لجان صف الحادي عشر' };
    titleEl.textContent = stageTitles[stageKey] || ('لجان ' + (stageConfig?.label || (is9 ? 'الصف التاسع' : 'الصف العاشر')));
    subEl.textContent = comms.length + ' شعبة • الاختبارات المعروضة من الجدول الرسمي المحفوظ فقط';
    g11Bar.classList.add('hidden');
    const exams = (state.examSchedule || []).filter(ex =>
      ex.stageId === stageKey || (!ex.stageId && ex.grade === stageConfig?.label)
    ).slice().sort((a,b) => a.date.localeCompare(b.date) || a.startMin - b.startMin || a.id.localeCompare(b.id));
    const badgeCls = stageKey === 'grade9'
      ? 'text-teal-800 bg-teal-100'
      : stageKey === 'grade10' ? 'text-blue-800 bg-blue-100' : 'text-violet-800 bg-violet-100';
    const pillCls = stageKey === 'grade9'
      ? 'bg-teal-50 hover:bg-teal-100 border-teal-300 text-teal-900'
      : stageKey === 'grade10'
        ? 'bg-blue-50 hover:bg-blue-100 border-blue-300 text-blue-900'
        : 'bg-violet-50 hover:bg-violet-100 border-violet-300 text-violet-900';
    grid.innerHTML = exams.map(ex => {
      const uids = comms.map(n => `${ex.id}_c${n}`);
      return `
        <div class="glass-light rounded-2xl p-4 flex flex-col justify-between border-t-4" data-grade-tone="${stageKey}">
          <div>
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="text-xs font-extrabold ${badgeCls} px-2.5 py-0.5 rounded-lg">${ex.day} ${ex.date}</span>
              <span class="text-xs font-bold text-slate-600">${ex.start} - ${ex.end} (${ex.hours} س)</span>
            </div>
            <div class="flex items-start justify-between gap-2 mb-3">
              <h3 class="font-black text-slate-900 text-base">${SecurityUtils.escapeHtml(ex.subject)}</h3>
              ${buildExamStatusBadge(uids)}
            </div>
          </div>
          <div class="flex flex-wrap gap-1.5 pt-2 border-t border-slate-200">
            ${comms.map(n => {
              const uid = `${ex.id}_c${n}`;
              const cls = examClassCode(ex.grade, n);
              const hasInv = assignedMap[uid] && assignedMap[uid].inv1 && assignedMap[uid].inv2;
              const locked = state.lockedCommittees[uid];
              return `<button data-open-committee="${uid}" data-grade-tone="${stageKey}" class="text-xs font-bold ${pillCls} border px-2.5 py-1 rounded-lg cursor-pointer transition flex items-center gap-1"><span>لجنة ${n}</span><span class="text-[10px] opacity-75">(${examClassCodeMarkup(ex.grade, n)})</span>${locked ? '<span>🔒</span>' : ''}${hasInv ? '<span class="text-emerald-600 font-black">✓</span>' : ''}</button>`;
            }).join('')}
          </div>
        </div>
      `;
    }).join('');
  } else if (stageKey === 'grade11') {
    const stageConfig = state.examStages.find(item => item.id === stageKey);
    titleEl.textContent = 'لجان صف الحادي عشر';
    const g11Numbers = (stageConfig?.committeeNumbers || ExamConfig.G11_COMMITTEES).slice();
    subEl.textContent = g11Numbers.length + ' شعبة • المواد والمجموعات والفترات من الجدول الرسمي المحفوظ';
    g11Bar.classList.add('hidden');
    const activeG11ByExam = new Map();
    getActiveCommittees().filter(committee => committee.stageId === 'grade11').forEach(committee => {
      if (!activeG11ByExam.has(committee.examId)) activeG11ByExam.set(committee.examId, []);
      activeG11ByExam.get(committee.examId).push(committee);
    });
    const g11Exams = (state.examSchedule || []).filter(ex =>
      ex.stageId === 'grade11' || (!ex.stageId && ex.grade === (stageConfig?.label || 'حادي عشر'))
    ).slice().sort((a,b) => a.date.localeCompare(b.date) || a.startMin - b.startMin || a.id.localeCompare(b.id));
    grid.innerHTML = g11Exams.map(ex => {
      const activeExamCommittees = (activeG11ByExam.get(ex.id) || []).slice()
        .sort((a,b) => a.committeeNum - b.committeeNum || String(a.uid).localeCompare(String(b.uid)));
      const selected = [...new Set(activeExamCommittees.map(committee => committee.committeeNum))].sort((a,b) => a-b);
      const isOpen = state.openChecklistId === ex.id;
      const uids = activeExamCommittees.map(committee => committee.uid);
      return `
        <div class="glass-light rounded-2xl p-4 flex flex-col justify-between ${selected.length === 0 ? 'opacity-65' : ''}">
          <div>
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="text-xs font-extrabold text-teal-800 bg-teal-100 px-2.5 py-0.5 rounded-lg">${ex.day} ${ex.date}</span>
              <span class="text-xs font-bold ${ex.start !== '08:00' ? 'text-amber-800 bg-amber-100 px-2 py-0.5 rounded-lg' : 'text-slate-600'}">${ex.start} - ${ex.end} (${ex.hours} س)</span>
            </div>
            <div class="flex items-start justify-between gap-2 mb-2">
              <div>
                <h3 class="font-black text-slate-900 text-base">${SecurityUtils.escapeHtml(ex.subject)}</h3>
                <div class="flex flex-wrap items-center gap-1.5 mt-1">
                  <span class="text-xs font-bold ${ex.elective ? 'text-amber-700' : 'text-teal-700'}">${ex.elective ? 'اختيارية' : 'إلزامية'}</span>
                  ${buildExamStatusBadge(uids)}
                </div>
              </div>
              <button data-toggle-checklist="${ex.id}" class="bg-violet-700 hover:bg-violet-800 text-white px-2.5 py-1 rounded-lg text-xs font-bold shrink-0 cursor-pointer">${isOpen ? 'إغلاق ▲' : (ex.trackOptions ? 'تحديد التخصصات واللجان ▼' : 'تحديد اللجان ▼')}</button>
            </div>
            ${isOpen ? `
              <div class="bg-slate-50 border border-violet-300 rounded-xl p-2.5 mb-3">
                <div class="flex flex-wrap items-center justify-between gap-1.5 mb-2 pb-1.5 border-b border-slate-200">
                  <span class="text-xs font-bold text-slate-700">${ex.trackOptions ? 'اختر اللجان وتخصص كل صف:' : 'اختر اللجان المشاركة:'}</span>
                  <div class="flex flex-wrap gap-1">
                    ${ex.trackOptions ? ex.trackOptions.map(opt => `<button data-g11-track-all="${ex.id}" data-track-val="${SecurityUtils.escapeHtml(opt)}" class="text-[10px] bg-sky-100 hover:bg-sky-200 text-sky-800 px-2 py-0.5 rounded font-bold cursor-pointer">الكل: ${SecurityUtils.escapeHtml(opt.replace('الرياضيات ', '').replace(' المدرسية', '').replace(' التشكيلية', '').replace('المهارات ', ''))}</button>`).join('') : ''}
                    <button data-g11-all="${ex.id}" class="text-[11px] bg-teal-100 text-teal-800 px-2 py-0.5 rounded font-bold cursor-pointer">الكل</button>
                    <button data-g11-none="${ex.id}" class="text-[11px] bg-slate-200 text-slate-700 px-2 py-0.5 rounded font-bold cursor-pointer">إلغاء</button>
                  </div>
                </div>
                <div class="${ex.trackOptions ? 'space-y-1.5' : 'grid grid-cols-2 gap-1.5'}">
                  ${ExamConfig.G11_COMMITTEES.map(num => {
                    const cls = ExamConfig.getClassLabel('حادي عشر', num);
                    const isChecked = selected.includes(num);
                    if (!ex.trackOptions) {
                      return `<label class="flex items-center gap-1.5 text-xs font-bold cursor-pointer p-1 rounded hover:bg-white"><input type="checkbox" data-g11-check="${ex.id}" data-cls-num="${num}" ${isChecked ? 'checked' : ''} class="accent-violet-700 w-3.5 h-3.5" /><span>لجنة ${num} (${examClassCodeMarkup(stageConfig?.label || 'حادي عشر', num)})</span></label>`;
                    }
                    const currentTrack = (state.g11CommitteeSubjects[ex.id] && state.g11CommitteeSubjects[ex.id][num]) || ex.trackOptions[0];
                    return `
                      <div class="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2 py-1">
                        <label class="flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                          <input type="checkbox" data-g11-check="${ex.id}" data-cls-num="${num}" ${isChecked ? 'checked' : ''} class="accent-teal-700 w-3.5 h-3.5" />
                          <span>لجنة ${num} (${examClassCodeMarkup(stageConfig?.label || 'حادي عشر', num)})</span>
                        </label>
                        <select data-g11-track="${ex.id}" data-cls-num="${num}" ${isChecked ? '' : 'disabled'} class="text-[11px] font-bold border border-teal-300 rounded-md px-2 py-0.5 bg-teal-50 text-teal-900 focus:outline-none disabled:opacity-40">
                          ${ex.trackOptions.map(opt => `<option value="${SecurityUtils.escapeHtml(opt)}" ${currentTrack === opt ? 'selected' : ''}>${SecurityUtils.escapeHtml(opt)}</option>`).join('')}
                        </select>
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            ` : ''}
          </div>
          <div class="flex flex-wrap gap-1.5 pt-2 border-t border-slate-200">
            ${activeExamCommittees.length === 0 ? '<span class="text-xs text-rose-600 font-bold">لا توجد لجان مفعلة</span>' : activeExamCommittees.map(committee => {
              const num = committee.committeeNum;
              const uid = committee.uid;
              const hasInv = assignedMap[uid] && assignedMap[uid].inv1 && assignedMap[uid].inv2;
              const locked = state.lockedCommittees[uid];
              let detailBadge = '';
              if (committee.groupNames?.length) {
                detailBadge = '<span class="text-[9px] px-1.5 py-0.5 rounded font-extrabold bg-violet-100 text-violet-800">' + SecurityUtils.escapeHtml(committee.groupNames.join(' / ')) + ': ' + SecurityUtils.escapeHtml(committee.subject) + '</span>';
                if (committee.room && committee.room !== 'القاعة نفسها') {
                  detailBadge += '<span class="text-[9px] px-1.5 py-0.5 rounded font-extrabold bg-violet-100 text-violet-800">' + SecurityUtils.escapeHtml(committee.room) + '</span>';
                }
              } else if (committee.subject && committee.subject !== ex.subject) {
                detailBadge = '<span class="text-[9px] px-1.5 py-0.5 rounded font-extrabold bg-blue-100 text-blue-800">' + SecurityUtils.escapeHtml(committee.subject) + '</span>';
              }
              return '<button data-open-committee="' + SecurityUtils.escapeHtml(uid) + '" data-grade-tone="grade11" class="text-xs font-bold bg-violet-50 hover:bg-violet-100 border border-violet-300 text-violet-900 px-2.5 py-1 rounded-lg cursor-pointer transition flex items-center gap-1 flex-wrap"><span>لجنة ' + SecurityUtils.escapeHtml(String(num)) + '</span><span class="text-[10px] opacity-75">(' + examClassCodeMarkup(stageConfig?.label || 'حادي عشر', num) + ')</span>' + detailBadge + (locked ? '<span>🔒</span>' : '') + (hasInv ? '<span class="text-emerald-600 font-black">✓</span>' : '') + '</button>';
            }).join('')}
          </div>
        </div>
      `;
    }).join('');
  } else {
    const stage = state.examStages.find(item => item.id === stageKey);
    if (!stage) { showToast('المرحلة المحددة غير موجودة في الجدول.', 'error'); return; }
    titleEl.textContent = stage.id === 'grade12' ? 'لجان صف الثاني عشر' : ('لجان ' + stage.label);
    const configuredSections = Array.isArray(stage.committeeNumbers)
      ? stage.committeeNumbers.length
      : (Number(stage.sections) || 0);
    subEl.textContent = configuredSections + (stage.id === 'grade12' ? ' شعب' : ' فصول') + ' • اضغط على أي لجنة لإدارة مراقبيها';
    g11Bar.classList.add('hidden');
    const exams = state.examSchedule.filter(ex => ex.stageId === stage.id);
    const comms = stage.committeeNumbers || [];
    grid.innerHTML = exams.map(ex => {
      const uids = comms.map(num => `${ex.id}_c${num}`);
      return `<div class="glass-light rounded-2xl p-4 flex flex-col justify-between">
        <div class="flex items-center justify-between gap-2 mb-2">
          <span class="text-xs font-extrabold text-sky-800 bg-sky-100 px-2.5 py-0.5 rounded-lg">${SecurityUtils.escapeHtml(ex.day)} ${SecurityUtils.escapeHtml(ex.date)}</span>
          <span class="text-xs font-bold text-slate-600">${SecurityUtils.escapeHtml(ex.start)} - ${SecurityUtils.escapeHtml(ex.end)}</span>
        </div>
        <div class="flex items-start justify-between gap-2 mb-3">
          <h3 class="font-black text-slate-900 text-base">${SecurityUtils.escapeHtml(ex.subject)}</h3>
          ${buildExamStatusBadge(uids)}
        </div>
        <div class="flex flex-wrap gap-1.5 pt-2 border-t border-slate-200">
          ${comms.map((num,index) => {
            const uid = `${ex.id}_c${num}`;
            const hasInv = assignedMap[uid] && assignedMap[uid].inv1 && assignedMap[uid].inv2;
            const locked = state.lockedCommittees[uid];
            return `<button data-open-committee="${uid}" class="text-xs font-bold bg-sky-50 hover:bg-sky-100 border border-sky-300 text-sky-900 px-2.5 py-1 rounded-lg cursor-pointer"><span>لجنة ${num}</span><span class="text-[10px] opacity-75"> (${SecurityUtils.escapeHtml(stage.label)} ${index+1})</span>${locked ? ' 🔒' : ''}${hasInv ? ' ✓' : ''}</button>`;
          }).join('')}
        </div>
      </div>`;
    }).join('') || '<p class="text-sm text-slate-600">لم تُضف اختبارات لهذه المرحلة بعد.</p>';
  }

  renderHeaderStats();
  // Re-apply access restrictions after every dynamic stage render. Grade 11
  // track selectors are created on demand after the initial cloud boot.
  applyExamReadOnlyMode();
}
