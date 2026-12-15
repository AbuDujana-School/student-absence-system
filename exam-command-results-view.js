// =========================================================================
// MODULE 9B: Exam Control Results & Daily Summary Renderers
// =========================================================================
// Read-only rendering; state mutation, filters' event wiring, allocation and persistence remain in the main application.

function renderResults() {
  // All stages feed one workload view. daysSet is a Set, so each teacher/date is counted once.
  const committees = Array.isArray(state.assignments) ? state.assignments : [];
  const stats = state.teacherStats || [];
  if (!committees.length || !stats.length) {
    document.getElementById('results-empty').classList.remove('hidden');
    document.getElementById('results-content').classList.add('hidden');
    return;
  }
  document.getElementById('results-empty').classList.add('hidden');
  document.getElementById('results-content').classList.remove('hidden');

  const validation = state.lastValidation || { violations: [], requiresReview: [] };
  const standbyPlan = state.standbyPlan || {};
  const totalHours = stats.reduce((sum, teacher) => sum + (Number(teacher.hours) || 0), 0);
  const hoursArr = stats.map(t => t.hours), daysArr = stats.map(t => t.daysSet.size);
  const minH = Math.min(...hoursArr), maxH = Math.max(...hoursArr);
  const avgH = (hoursArr.reduce((a, b) => a + b, 0) / stats.length).toFixed(2);
  const minD = Math.min(...daysArr), maxD = Math.max(...daysArr);
  const avgD = (daysArr.reduce((a, b) => a + b, 0) / stats.length).toFixed(2);

  const m = state.fairnessMetrics;
  document.getElementById('metric-hours-pct').textContent = `${m.hoursPct}%`;
  document.getElementById('stat-hours-range').textContent =
    `${minH} - ${maxH} س (متوسط ${avgH} س) • التباين التربيعي ${Number(m.hoursVariance || 0).toFixed(2)} ساعة²`;
  document.getElementById('metric-days-pct').textContent = `${m.daysPct}%`;
  document.getElementById('stat-days-range').textContent =
    `${minD} - ${maxD} أيام (متوسط ${avgD}) • التباين التربيعي ${Number(m.daysVariance || 0).toFixed(2)} يوم²`;
  document.getElementById('metric-afternoon-pct').textContent = `${m.afternoonPct}%`;
  document.getElementById('metric-safety-pct').textContent = `${m.safetyPct}%`;
  document.getElementById('stat-safety-note').textContent = validation.violations.length === 0 ? '✅ 0 تعارض أو مخالفة' : `⚠️ ${validation.violations.length} مخالفة`;
  document.getElementById('stat-total-summary').textContent = committees.length + ' لجنة • ' + totalHours + ' ساعة مراقبة فعلية';
  document.getElementById('audit-count-badge').textContent = state.auditLog.length;

  const rosterCount = stats.length;
  const mixedCommittees = committees.filter(c => c.inv1 && c.inv2 && ['عماني', 'وافد'].includes(c.inv1.nat) && ['عماني', 'وافد'].includes(c.inv2.nat) && c.inv1.nat !== c.inv2.nat).length;
  const standbyEntries = Object.values(standbyPlan.byPeriod || {});
  const completeStandbyPeriods = standbyEntries.filter(period => Array.isArray(period.teachers) && period.teachers.length === period.required).length;
  const activeDatesForSpread = [...new Set(committees.map(c => c.date))].sort();
  const finalWindow = new Set(activeDatesForSpread.slice(-2));
  const assignedTeachers = stats.filter(t => t.slots && t.slots.length);
  const unassignedCount = Math.max(0, rosterCount - assignedTeachers.length);
  const lateSpreadTeachers = assignedTeachers.filter(t => t.slots.some(slot => finalWindow.has(slot.date))).length;
  document.getElementById('policy-roster-count').textContent = rosterCount;
  document.getElementById('policy-mixed-count').textContent = mixedCommittees + ' من ' + committees.length;
  document.getElementById('policy-standby-count').textContent = completeStandbyPeriods + ' من ' + standbyEntries.length;
  document.getElementById('policy-spread-count').textContent = lateSpreadTeachers + ' من ' + rosterCount;
  const dailyRequirement = computeDailyStaffRequirement(committees);
  document.getElementById('policy-minimum-staff').textContent = 'الحد الأدنى لليوم الأشد: ' + dailyRequirement.peak + ' معلم حسب مقاعد المراقبة المضبوطة (' + dailyRequirement.peakDate + ')';
  const reviewCount = (validation && validation.requiresReview || []).length;
  const standbyShortages = (standbyPlan.shortages || []).length;
  const reviewNote = document.getElementById('policy-review-note');
  const notices = [];
  if (reviewCount) notices.push(reviewCount + ' ملاحظة تتطلب تأكيد بيانات الجنسية أو التخصص قبل الطباعة');
  if (unassignedCount) notices.push(unassignedCount + ' معلم لم يحصل على تكليف مراقبة بعد');
  if (standbyShortages) notices.push(standbyShortages + ' فترة لم يكتمل فيها الاحتياط المطلوب حسب عدد اللجان');
  if (validation && validation.violations && validation.violations.length) notices.push(validation.violations.length + ' مخالفة تمنع الاعتماد');
  reviewNote.textContent = notices.length ? notices.join(' • ') : 'مؤشرات التوزيع مكتملة وفق البيانات الحالية؛ راجع تفاصيل كل لجنة قبل الاعتماد.';
  reviewNote.className = notices.length ? 'rounded-xl border border-amber-400 bg-amber-50 text-amber-950 px-3 py-2 text-xs font-extrabold' : 'rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-900 px-3 py-2 text-xs font-extrabold';

  const dateSelect = document.getElementById('filter-date');
  const currentDate = dateSelect.value;
  const uniqueDates = [...new Set(committees.map(c => c.date))];
  dateSelect.innerHTML = '<option value="all">جميع الأيام</option>' + uniqueDates.map(d => `<option value="${d}">${d}</option>`).join('');
  if (uniqueDates.includes(currentDate)) dateSelect.value = currentDate;

  const gapHours = document.getElementById('results-gap-hours');
  const gapDays = document.getElementById('results-gap-days');
  const lockedCount = document.getElementById('results-locked-count');
  if (gapHours) gapHours.textContent = (maxH - minH).toFixed(1) + ' س';
  if (gapDays) gapDays.textContent = String(maxD - minD) + ' يوم';
  if (lockedCount) lockedCount.textContent = String(Object.keys(state.lockedCommittees || {}).length);
  const assignedStats = stats.slice().sort((a,b) =>
    (Number(b.hours) || 0) - (Number(a.hours) || 0) ||
    (b.daysSet?.size || 0) - (a.daysSet?.size || 0) ||
    String(a.name || '').localeCompare(String(b.name || ''), 'ar')
  );
  const byDays = stats.slice().sort((a,b) =>
    (b.daysSet?.size || 0) - (a.daysSet?.size || 0) ||
    (Number(b.hours) || 0) - (Number(a.hours) || 0) ||
    String(a.name || '').localeCompare(String(b.name || ''), 'ar')
  );
  const renderTeacherExtremes = (targetId, rows, metric) => {
    const root = document.getElementById(targetId);
    if (!root) return;
    root.innerHTML = rows.map((teacher, index) => {
      const hours = Number(teacher.hours || 0).toFixed(1);
      const days = teacher.daysSet?.size || 0;
      const value = metric === 'hours' ? hours + ' ساعة' : days + ' أيام';
      return '<div class="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-2">' +
        '<span class="min-w-0 truncate text-[11px] font-bold text-slate-100">' +
          (index + 1) + '. ' + SecurityUtils.escapeHtml(teacher.name || 'معلم دون اسم') +
        '</span><strong class="shrink-0 text-xs font-black text-white">' + value +
        '<small class="mr-1 text-[9px] font-semibold text-slate-300">(' + hours + ' س • ' + days + ' يوم)</small></strong></div>';
    }).join('') || '<p class="text-xs text-slate-400">لا توجد بيانات تكليفات.</p>';
  };
  renderTeacherExtremes('results-top-hours', assignedStats.slice(0,3), 'hours');
  renderTeacherExtremes('results-bottom-hours', assignedStats.slice(-3).reverse(), 'hours');
  renderTeacherExtremes('results-top-days', byDays.slice(0,3), 'days');
  renderTeacherExtremes('results-bottom-days', byDays.slice(-3).reverse(), 'days');
  const optimizationNote = document.getElementById('results-optimization-note');
  if (optimizationNote) {
    const diagnostic = state.lastOptimizationDiagnostics;
    optimizationNote.textContent = state.distributionDirty
      ? 'تغيّرت بيانات التوزيع؛ أعد تشغيل التوزيع لتحديث مقارنة الأنصبة وتفاصيل مرحلة التحسين.'
      : diagnostic
        ? 'مرحلة التحسين: ' + diagnostic.pass +
          ' • التبادلات المقبولة: ' + Number(diagnostic.acceptedExchangeCount || 0) +
          ' • آخر تبديل: ' + (diagnostic.lastAcceptedExchangeType || 'لم يحتج النظام إلى تبديل إضافي') +
          ' • معيار القبول: ' + diagnostic.acceptanceRule
        : 'تم تحميل تكليفات محفوظة؛ الأرقام أعلاه محسوبة من السجل الحالي. شغّل إعادة التوزيع لعرض عدد التبادلات التي قبلتها مرحلة التحسين الأخيرة.';
  }
  const heatmapRoot = document.getElementById('results-heatmap-grid');
  if (heatmapRoot) {
    const dates = [...new Set(committees.map(item => item.date))].sort();
    const head = '<thead><tr><th>المعلم</th>' + dates.map(date => '<th dir="ltr">' + SecurityUtils.escapeHtml(date.slice(5)) + '</th>').join('') + '</tr></thead>';
    const body = stats.map(teacher => {
      const dutyDates = new Set((teacher.slots || []).map(slot => slot.date));
      return '<tr><td>' + SecurityUtils.escapeHtml(teacher.name || teacher.fullName || '') + '</td>' +
        dates.map(date => dutyDates.has(date)
          ? '<td class="is-duty" title="تكليف مراقبة">●</td>'
          : '<td class="is-clear" title="لا يوجد تكليف">—</td>').join('') + '</tr>';
    }).join('');
    heatmapRoot.innerHTML = '<table class="exam-heatmap">' + head + '<tbody>' + body + '</tbody></table>';
  }
  renderDailySummary(committees);
  renderFairnessChart(stats);
  renderFilteredTables();
}

function renderDailySummary(committees) {
  const standbyPlan = state.coreStandbyPlan || state.standbyPlan || {};
  const uniqueDates = [...new Set(committees.map(c => c.date))].sort();
  const container = document.getElementById('daily-summary-list');
  container.innerHTML = uniqueDates.map(date => {
    const dayComms = committees.filter(c => c.date === date);
    const periods = Object.values(standbyPlan.byPeriod || {}).filter(period => period.date === date);
    const standby = (standbyPlan.byDate || {})[date] || [];
    const required = Number(standbyPlan.requirementByDate?.[date] || 0);
    const deficit = periods.some(period => period.teachers.length < period.required);
    const requiredMonitorSeats = dayComms.reduce((sum, committee) => sum + getRequiredMonitorCount(committee), 0);
    const periodHtml = periods.map(period => `
      <div class="mt-1 rounded-lg border border-amber-100 bg-white/80 px-2 py-1.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <strong class="text-[10px] text-slate-700">${SecurityUtils.escapeHtml(period.label)} — ${period.teachers.length} / ${period.required} احتياط (${period.committeeCount || 0} لجنة)</strong>
        </div>
        <div class="flex flex-wrap gap-1 mt-1">
          ${period.teachers.map(teacher => `<span class="inline-block bg-white border border-amber-200 text-slate-900 px-1.5 py-0.5 rounded ml-1">${SecurityUtils.escapeHtml(teacher.name)}</span>`).join('')}
        </div>
      </div>
    `).join('');
    return `
      <div class="border ${deficit ? 'border-amber-300 bg-amber-50/70' : 'border-slate-200 bg-slate-50'} rounded-xl p-2.5">
        <div class="flex items-center justify-between gap-2 mb-1">
          <span class="font-extrabold text-xs text-teal-800">${ExamConfig.EXAM_DATES_LABELS[date] || date}</span>
          <span class="text-[11px] font-bold bg-white border border-slate-200 px-2 py-0.5 rounded-md">${dayComms.length} لجنة (${requiredMonitorSeats} مقعد مراقبة)</span>
        </div>
        <div class="text-[11px] text-slate-700">
          <strong class="${deficit ? 'text-rose-700' : 'text-amber-700'}">الاحتياط (${standby.length} / ${required}):</strong>
          ${periodHtml || '<span class="text-slate-500">لا يوجد احتياط مطلوب في هذا اليوم.</span>'}
          ${deficit ? '<span class="text-rose-700 font-extrabold mr-1">⚠️ عجز احتياط في فترة نشطة</span>' : ''}
        </div>
      </div>
    `;
  }).join('');
}

function renderFairnessChart(stats) {
  if (typeof Chart === 'undefined') return;
  const ctx = document.getElementById('fairness-chart').getContext('2d');
  if (state.chartInstance) state.chartInstance.destroy();
  const sorted = stats.slice().sort((a, b) => a.hours - b.hours);
  state.chartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: sorted.map(t => t.name.replace('أ. ', '')),
      datasets: [{
        label: 'ساعات المراقبة',
        data: sorted.map(t => t.hours),
        backgroundColor: 'rgba(15, 118, 110, 0.82)',
        borderRadius: 4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { display: false } },
        y: { beginAtZero: true, title: { display: true, text: 'الساعات' } }
      }
    }
  });
}

function renderFilteredTables() {
  const committees = Array.isArray(state.assignments) ? state.assignments : [];
  const stats = state.teacherStats || [];
  if (!committees.length || !stats.length) return;
  const dateVal = document.getElementById('filter-date').value;
  const gradeVal = document.getElementById('filter-grade').value;
  const searchVal = document.getElementById('filter-search').value.trim().toLowerCase();

  const filteredC = committees.filter(c => {
    if (dateVal !== 'all' && c.date !== dateVal) return false;
    if (gradeVal !== 'all' && c.grade !== gradeVal) return false;
    if (searchVal) {
      const text = `${c.subject} ${c.committeeLabel} ${c.inv1 ? c.inv1.name : ''} ${c.inv2 ? c.inv2.name : ''}`.toLowerCase();
      if (!text.includes(searchVal)) return false;
    }
    return true;
  });

  document.getElementById('tbody-committees').innerHTML = filteredC.map(c => `
    <tr class="hover:bg-slate-50">
      <td class="p-2.5 border border-slate-200 font-bold text-slate-700">${c.day} ${c.date}</td>
      <td class="p-2.5 border border-slate-200 text-slate-600">${c.start} - ${c.end} <span class="text-xs font-bold text-teal-700">(${c.hours} س)</span></td>
      <td class="p-2.5 border border-slate-200 font-bold">${c.grade}</td>
      <td class="p-2.5 border border-slate-200">${SecurityUtils.escapeHtml(c.subject)}</td>
      <td class="p-2.5 border border-slate-200 font-extrabold text-teal-800">لجنة رقم ${SecurityUtils.escapeHtml(String(c.committeeNum))} (${examClassCodeMarkup(c.grade, c.committeeNum)})</td>
      <td class="p-2.5 border border-slate-200">
        <div class="flex items-center justify-between gap-1">
          <span class="bg-emerald-50 text-emerald-800 px-2 py-0.5 rounded font-semibold text-xs">${c.inv1 ? SecurityUtils.escapeHtml(c.inv1.name) : '—'}</span>
          <button data-swap-uid="${c.uid}" data-swap-role="1" class="text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded font-bold cursor-pointer">تبديل</button>
        </div>
        ${c.inv1 ? `<details class="mt-1 text-[10px] text-slate-600"><summary class="cursor-pointer font-bold text-emerald-800">مؤشرات تكليف المراقب</summary><p class="mt-1 leading-5">${SecurityUtils.escapeHtml(getMonitorSelectionReason(stats.find(t => t.id === c.inv1.id), c))}</p></details>` : '' }
      </td>
      <td class="p-2.5 border border-slate-200">
        <div class="flex items-center justify-between gap-1">
          <span class="bg-teal-50 text-teal-800 px-2 py-0.5 rounded font-semibold text-xs">${c.inv2 ? SecurityUtils.escapeHtml(c.inv2.name) : '—'}</span>
          <button data-swap-uid="${c.uid}" data-swap-role="2" class="text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded font-bold cursor-pointer">تبديل</button>
        </div>
        ${c.inv2 ? `<details class="mt-1 text-[10px] text-slate-600"><summary class="cursor-pointer font-bold text-teal-800">مؤشرات تكليف المراقب</summary><p class="mt-1 leading-5">${SecurityUtils.escapeHtml(getMonitorSelectionReason(stats.find(t => t.id === c.inv2.id), c))}</p></details>` : '' }
        <div class="hidden">
        </div>
      </td>
    </tr>
  `).join('');

  const sortedTeachers = stats.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar')).filter(t => {
    if (!searchVal) return true;
    return `${t.name} ${t.subject || ''} ${t.slots.map(s => s.subject + ' ' + s.grade).join(' ')}`.toLowerCase().includes(searchVal);
  });

  document.getElementById('tbody-teachers').innerHTML = sortedTeachers.map((t, idx) => {
    const sortedSlots = t.slots.slice().sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
    return `
      <tr class="hover:bg-slate-50 align-top">
        <td class="p-2.5 border border-slate-200 text-center font-bold text-slate-500">${idx + 1}</td>
        <td class="p-2.5 border border-slate-200 font-extrabold text-slate-800">${SecurityUtils.escapeHtml(t.name)}</td>
        <td class="p-2.5 border border-slate-200 text-xs font-bold text-slate-600">${SecurityUtils.escapeHtml(t.subject || 'عام')}</td>
        <td class="p-2.5 border border-slate-200 text-center font-extrabold text-sky-700">${t.daysSet.size}</td>
        <td class="p-2.5 border border-slate-200 text-center font-extrabold text-teal-700">${t.hours} س</td>
        <td class="p-2.5 border border-slate-200 text-center font-bold text-amber-700">${t.standbyDates.length}</td>
        <td class="p-2.5 border border-slate-200">
          <div class="flex flex-wrap gap-1.5">
            ${sortedSlots.map(s => `<span class="text-xs bg-slate-100 border border-slate-200 px-2 py-1 rounded-lg">${s.day} ${s.date} (${s.start}): <strong>${SecurityUtils.escapeHtml(s.subject)}</strong> — [لجنة رقم ${SecurityUtils.escapeHtml(String(s.committeeNum))} (${examClassCodeMarkup(s.grade, s.committeeNum)})] (${s.hours} س)</span>`).join('')}
            ${t.standbyDates.map(d => `<span class="text-xs bg-amber-50 border border-amber-200 text-amber-900 px-2 py-1 rounded-lg">🛡️ احتياط: ${d}</span>`).join('')}
          </div>
        </td>
        <td class="p-2.5 border border-slate-200 text-center">
          <button data-wa-teacher="${t.id}" class="bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer">نسخ</button>
        </td>
      </tr>
    `;
  }).join('');

  const allT = [...state.teachers.omani, ...state.teachers.expat];
  document.getElementById('tbody-grading').innerHTML = (state.coreGradingReleaseSchedule || []).map(row => {
    const count = Number.isFinite(Number(row.teacherCount)) ? Number(row.teacherCount) : 0;
    return `
      <tr class="hover:bg-slate-50">
        <td class="p-2.5 border border-slate-200 font-bold text-slate-800">${SecurityUtils.escapeHtml(row.subjectLabel || row.examLabel || '—')}</td>
        <td class="p-2.5 border border-slate-200">${SecurityUtils.escapeHtml(row.stageLabel || row.stageId || '—')}</td>
        <td class="p-2.5 border border-slate-200 text-slate-600">${SecurityUtils.escapeHtml(row.examDateLabel || row.examDate || '—')}</td>
        <td class="p-2.5 border border-slate-200 font-extrabold text-teal-800">${SecurityUtils.escapeHtml(row.releaseDateLabel || '—')}</td>
        <td class="p-2.5 border border-slate-200 text-center font-extrabold text-sky-700">${count} معلم</td>
        <td class="p-2.5 border border-slate-200 text-xs font-bold">${SecurityUtils.escapeHtml(row.statusLabel || '')}</td>
      </tr>
    `;
  }).join('');

  document.getElementById('tbody-audit').innerHTML = state.auditLog.length === 0
    ? '<tr><td colspan="3" class="p-6 text-center text-slate-400 font-bold">لا توجد تعديلات مسجلة بعد</td></tr>'
    : state.auditLog.map(a => `
      <tr class="hover:bg-slate-50">
        <td class="p-2.5 border border-slate-200 text-xs text-slate-500 whitespace-nowrap">${SecurityUtils.escapeHtml(a.time)}</td>
        <td class="p-2.5 border border-slate-200 font-extrabold text-teal-800 text-xs">${SecurityUtils.escapeHtml(a.action)}</td>
        <td class="p-2.5 border border-slate-200 text-xs text-slate-700">${SecurityUtils.escapeHtml(a.details)}</td>
      </tr>
    `).join('');
}
