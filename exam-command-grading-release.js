(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const root = () => byId('tab-grading-release');
  const canManage = () =>
    examCloudAccess?.canManage === true && !EXAM_COMMITTEES_VIEWER_MODE;
  const esc = value => SecurityUtils.escapeHtml(String(value ?? ''));
  const cloneSelections = value => {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const copy = {};
    Object.entries(source).forEach(([key, selection]) => {
      if (!selection || typeof selection !== 'object' || Array.isArray(selection)) return;
      if (selection.mode === 'none') copy[key] = { mode: 'none' };
      else if (selection.mode === 'date') {
        const releaseDate = String(selection.releaseDate || '');
        copy[key] = { mode: 'date', releaseDate:
          /^\d{4}\/\d{2}\/\d{2}$/.test(releaseDate) ? releaseDate : '' };
      }
    });
    return copy;
  };
  const roster = () => [
    ...(state.teachers?.omani || []),
    ...(state.teachers?.expat || [])
  ];
  const dateLabel = value => {
    if (typeof commandTimelineDateLabel === 'function') return commandTimelineDateLabel(value);
    return String(value || '');
  };

  let draft = null;
  let dirty = false;
  let saving = false;
  let activeStageFilter = 'all';

  function ensureDraft() {
    if (!draft) draft = cloneSelections(state.gradingReleaseSelections);
    return draft;
  }

  function planForDraft() {
    const saved = state.gradingReleaseSelections;
    state.gradingReleaseSelections = cloneSelections(ensureDraft());
    try {
      return ConstraintValidator.buildReleaseMap(getActiveCommittees(), roster());
    } finally {
      state.gradingReleaseSelections = saved;
    }
  }

  function summarizeDays(plan) {
    const committees = getActiveCommittees();
    const byDate = new Map();
    committees.forEach(item => {
      const date = String(item.date || '');
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push(item);
    });
    return (plan.diagnostics?.dayMetrics || []).map(metric => {
      const dayCommittees = byDate.get(metric.date) || [];
      return {
        ...metric,
        committeeCount: dayCommittees.length,
        monitorSeats: dayCommittees.reduce((total, committee) => total + getRequiredMonitorCount(committee), 0)
      };
    });
  }

  function renderStatus(plan) {
    const status = byId('grm-status');
    if (!status) return;
    const issues = plan.diagnostics?.manualIssues || [];
    const shortageCount = (plan.diagnostics?.shortages || [])
      .reduce((sum, item) => sum + (Number(item.shortage) || 0), 0);
    if (issues.length) {
      status.className = 'rounded-xl border border-rose-300/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-100';
      status.textContent = issues[0].reason || 'يوجد تاريخ تفريغ غير صالح. راجع الاختيارات.';
    } else if (shortageCount > 0) {
      status.className = 'rounded-xl border border-rose-300/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-100';
      status.textContent = 'توجد ' + shortageCount +
        ' مهمة مراقبة غير مغطاة في المعاينة. عدّل مواعيد التفريغ قبل الحفظ.';
    } else if ((plan.diagnostics?.spacingPenalty || 0) > 0) {
      status.className = 'rounded-xl border border-amber-300/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-100';
      status.textContent = 'التغطية متاحة، لكن مواعيد التفريغ لا تحقق الفاصل المعتمد بين استحقاقات القسم. راجع التواريخ.';
    } else {
      status.className = 'rounded-xl border border-emerald-300/40 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-100';
      status.textContent = dirty
        ? 'المعاينة الحالية تغطي جميع المهام وتحترم القيود. اضغط «حفظ واعتماد مواعيد التفريغ» لتسجيل اختياراتك.'
        : 'مواعيد التفريغ المحفوظة صالحة وتغطي مهام المراقبة في الجدول الحالي.';
    }
  }

  function renderRows(plan) {
    const body = byId('grm-rows');
    if (!body) return;
    const filter = byId('grm-filter-stage')?.value || activeStageFilter;
    const rows = (plan.controlRows || []).filter(row =>
      filter === 'all' || row.stageId === filter
    );
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-sm font-semibold text-slate-500">لا توجد مواد اختبار نشطة في الجدول الحالي.</td></tr>';
      return;
    }

    body.innerHTML = rows.map(row => {
      const details = (row.examDetails || []).map(item =>
        '<div class="text-[11px] leading-5 text-slate-500">' +
        esc(item.subject) + ' — ' + esc(dateLabel(item.date)) + '</div>'
      ).join('');
      const selectedDate = row.mode === 'date' ? String(row.releaseDate || '') : '';
      const dateInputValue = selectedDate.replace(/\//g, '-');
      const options = [
        '<option value="__none__"' + (row.mode === 'none' ? ' selected' : '') +
          '>لا تفريغ — متاح للمراقبة</option>',
        '<option value="__date__"' + (row.mode === 'date' ? ' selected' : '') +
          '>يفرغ للتصحيح في التاريخ الذي أحدده</option>'
      ];
      const statusLabel = row.mode === 'none'
        ? '<span class="inline-flex rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-600">لا تفريغ</span>'
        : row.mode === 'date'
          ? '<span class="inline-flex rounded-full bg-teal-100 px-2 py-1 text-[10px] font-bold text-teal-800">موعد يدوي</span>'
          : '<span class="inline-flex rounded-full bg-sky-100 px-2 py-1 text-[10px] font-bold text-sky-800">اقتراح النظام</span>';
      return '<tr class="align-top hover:bg-slate-50">' +
        '<td class="p-3"><div class="font-black text-slate-900">' + esc(row.subjectLabel || row.groupLabel) + '</div>' +
        '<div class="mt-1 text-[10px] font-semibold text-slate-500">' + esc(row.groupLabel) + '</div></td>' +
        '<td class="p-3 whitespace-nowrap font-bold text-slate-700">' + esc(row.stageLabel) + '</td>' +
        '<td class="p-3 min-w-[190px]">' + details + '</td>' +
        '<td class="p-3">' + statusLabel + '</td>' +
        '<td class="p-3 min-w-[240px] space-y-2"><select data-grm-selection="' + esc(row.key) +
        '" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 focus:border-teal-600 focus:outline-none"' +
        (!canManage() || saving ? ' disabled' : '') + '>' + options.join('') +
        '</select><input type="date" data-grm-date="' + esc(row.key) + '" value="' + esc(dateInputValue) +
        '" aria-label="تاريخ تفريغ ' + esc(row.subjectLabel || row.groupLabel) + ' — ' + esc(row.stageLabel) +
        '" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800"' +
        (row.mode !== 'date' || !canManage() || saving ? ' disabled' : '') +
        '><span class="block text-[10px] text-slate-500">يمكن اختيار أي تاريخ تقويمي، ثم معاينة التغطية قبل الاعتماد.</span></td></tr>';
    }).join('');
  }

  function renderDays(plan) {
    const container = byId('grm-days');
    if (!container) return;
    const days = summarizeDays(plan);
    if (!days.length) {
      container.innerHTML = '<p class="text-xs text-slate-300">لا توجد أيام اختبارات لاحتساب التغطية.</p>';
      return;
    }
    container.innerHTML = days.map(day => {
      const short = Number(day.shortage) || 0;
      const color = short > 0
        ? 'border-rose-300/50 bg-rose-500/10'
        : (Number(day.surplus) || 0) <= 1
          ? 'border-amber-300/40 bg-amber-500/10'
          : 'border-emerald-300/40 bg-emerald-500/10';
      const status = short > 0
        ? '<span class="text-rose-200">عجز ' + short + '</span>'
        : (Number(day.surplus) || 0) <= 1
          ? '<span class="text-amber-200">تغطية مكتملة بهامش محدود</span>'
          : '<span class="text-emerald-200">تغطية جيدة</span>';
      return '<article class="rounded-2xl border ' + color + ' p-4 space-y-3">' +
        '<div class="flex items-center justify-between gap-2"><h4 class="font-black text-white">' +
        esc(dateLabel(day.date)) + '</h4><span class="text-[10px] font-extrabold">' + status + '</span></div>' +
        '<div class="grid grid-cols-2 gap-2 text-xs">' +
        '<div class="rounded-lg bg-black/15 p-2"><div class="text-slate-300">اللجان</div><strong class="text-white text-lg">' + day.committeeCount + '</strong></div>' +
        '<div class="rounded-lg bg-black/15 p-2"><div class="text-slate-300">مقاعد المراقبة</div><strong class="text-white text-lg">' + day.monitorSeats + '</strong></div>' +
        '<div class="rounded-lg bg-black/15 p-2"><div class="text-slate-300">المهام المغطاة</div><strong class="text-white text-lg">' + day.matched + ' / ' + day.required + '</strong></div>' +
        '</div><div class="h-1.5 overflow-hidden rounded-full bg-black/20"><div class="h-full rounded-full ' +
        (short > 0 ? 'bg-rose-400' : 'bg-emerald-400') + '" style="width:' +
        Math.max(0, Math.min(100, day.required ? (day.matched / day.required) * 100 : 100)) + '%"></div></div>' +
        '</article>';
    }).join('');
  }

  function render() {
    if (!root()) return;
    if (!draft) ensureDraft();
    const plan = planForDraft();
    const rows = plan.controlRows || [];
    const releases = rows.filter(row => row.mode !== 'none').length;
    const shortages = (plan.diagnostics?.shortages || [])
      .reduce((sum, item) => sum + (Number(item.shortage) || 0), 0);
    const materials = byId('grm-kpi-materials');
    const releaseCount = byId('grm-kpi-releases');
    const shortageCount = byId('grm-kpi-shortages');
    if (materials) materials.textContent = String(rows.length);
    if (releaseCount) releaseCount.textContent = String(releases);
    if (shortageCount) {
      shortageCount.textContent = String(shortages);
      shortageCount.className = 'mt-1 text-2xl font-black ' + (shortages ? 'text-rose-200' : 'text-emerald-200');
    }
    renderRows(plan);
    renderDays(plan);
    renderStatus(plan);
    const save = byId('grm-save');
    const reset = byId('grm-reset');
    if (save) {
      save.disabled = !canManage() || saving || !dirty || plan.ok !== true;
      save.textContent = saving ? 'جارٍ الحفظ...' : 'حفظ واعتماد مواعيد التفريغ';
      save.classList.toggle('opacity-50', save.disabled);
      save.classList.toggle('cursor-not-allowed', save.disabled);
    }
    if (reset) {
      reset.disabled = !dirty || saving;
      reset.classList.toggle('opacity-50', reset.disabled);
    }
  }

  function restoreMeta(snapshot) {
    state.gradingReleaseSelections = cloneSelections(snapshot.selections);
    state.distributionDirty = snapshot.distributionDirty;
    state.distributionVersion = snapshot.distributionVersion;
    state.lastDistributedAt = snapshot.lastDistributedAt;
    state.lastOptimizationDiagnostics = snapshot.lastOptimizationDiagnostics;
    state.pendingDistributionProposal = snapshot.pendingDistributionProposal;
    state.auditLog = snapshot.auditLog;
    recomputeDerivedState();
  }

  async function save() {
    if (!canManage() || saving || !requireExamManageAccess()) return;
    const proposed = cloneSelections(ensureDraft());
    const originalPlan = planForDraft();
    if (originalPlan.ok !== true) {
      showToast('لا يمكن حفظ مواعيد التفريغ قبل معالجة عجز التغطية أو تعارض الفاصل بين الأيام.', 'warning');
      render();
      return;
    }

    saving = true;
    render();
    const snapshot = {
      selections: cloneSelections(state.gradingReleaseSelections),
      distributionDirty: state.distributionDirty,
      distributionVersion: state.distributionVersion,
      lastDistributedAt: state.lastDistributedAt,
      lastOptimizationDiagnostics: state.lastOptimizationDiagnostics,
      pendingDistributionProposal: state.pendingDistributionProposal,
      auditLog: Array.isArray(state.auditLog) ? state.auditLog.slice() : []
    };
    let localSaved = false;
    try {
      state.gradingReleaseSelections = proposed;
      state.lastOptimizationDiagnostics = null;
      state.pendingDistributionProposal = null;
      state.distributionDirty = true;
      logAudit('اعتماد مواعيد تفريغ التصحيح',
        'تم تحديث مواعيد تفريغ المواد يدوياً. يلزم إعادة احتساب توزيع المراقبة بهذه المواعيد.');
      recomputeDerivedState();
      const verified = ConstraintValidator.buildReleaseMap(getActiveCommittees(), roster());
      if (verified?.ok !== true) {
        restoreMeta(snapshot);
        throw new Error('أصبح جدول التفريغ غير صالح بعد إعادة التحقق. لم يتم حفظ أي تغيير.');
      }
      localSaved = StorageManager.save({ silent: true });
      if (localSaved !== true) {
        restoreMeta(snapshot);
        throw new Error('تعذر حفظ نسخة الاسترداد المحلية. أُلغي اعتماد مواعيد التفريغ ولم تُرسل إلى الخادم.');
      }
      renderAll();
      const result = await flushExamCloudSave();
      if (result?.ok === true && !examCloudPendingPayload && !examCloudConflict) {
        draft = cloneSelections(state.gradingReleaseSelections);
        dirty = false;
        showToast('تم حفظ مواعيد تفريغ التصحيح سحابياً. أعد احتساب توزيع المراقبة لتطبيقها على التكليفات.', 'success');
        setStatusMessage('تم حفظ المواعيد. التوزيع الحالي أصبح بحاجة إلى إعادة احتساب.', 'good');
      } else {
        // Keep the confirmed local recovery snapshot and the draft in memory.
        // The cloud module owns retries/conflict handling; never roll back a
        // successfully written local snapshot after an uncertain cloud result.
        draft = cloneSelections(state.gradingReleaseSelections);
        dirty = false;
        setStatusMessage(examCloudConflict
          ? 'حُفظت نسخة محلية للاسترداد، لكن توجد نسخة سحابية متعارضة. لم تُستبدل بيانات الخادم.'
          : 'حُفظت نسخة الاسترداد المحلية، ولم يصل تأكيد الحفظ السحابي بعد. راجع حالة المزامنة قبل أي تعديل آخر.',
          'warn');
        showToast('لم يصل تأكيد الحفظ السحابي. احتُفظ بنسخة الاسترداد المحلية ولم تُعتبر المزامنة مكتملة.', 'warning');
      }
    } catch (error) {
      if (!localSaved) {
        // The local cache failure path is rolled back atomically. A cloud error
        // after local save deliberately retains the local recovery payload.
        if (state.gradingReleaseSelections !== snapshot.selections) restoreMeta(snapshot);
      }
      showToast(error?.message || 'تعذر حفظ مواعيد التفريغ.', 'error');
    } finally {
      saving = false;
      renderAll();
      render();
    }
  }

  function setStatusMessage(message, tone) {
    const status = byId('grm-status');
    if (!status) return;
    status.textContent = message;
    status.className = 'rounded-xl border px-3 py-2 text-xs ' +
      (tone === 'good'
        ? 'border-emerald-300/40 bg-emerald-500/15 text-emerald-100'
        : tone === 'warn'
          ? 'border-amber-300/40 bg-amber-500/15 text-amber-100'
          : 'border-white/15 bg-black/15 text-slate-100');
  }

  function resetDraft() {
    if (saving) return;
    draft = cloneSelections(state.gradingReleaseSelections);
    dirty = false;
    render();
  }

  function handleChange(event) {
    const stageFilter = event.target.closest('#grm-filter-stage');
    if (stageFilter) {
      activeStageFilter = stageFilter.value || 'all';
      renderRows(planForDraft());
      return;
    }
    const select = event.target.closest('select[data-grm-selection]');
    const dateInput = event.target.closest('input[data-grm-date]');
    if ((!select && !dateInput) || !canManage() || saving) return;
    const key = String((select || dateInput).dataset.grmSelection ||
      (dateInput && dateInput.dataset.grmDate) || '');
    if (!key) return;
    ensureDraft();
    if (select) {
      if (select.value === '__none__') draft[key] = { mode: 'none' };
      else if (select.value === '__date__') {
        const current = draft[key]?.mode === 'date' ? String(draft[key].releaseDate || '') : '';
        draft[key] = { mode: 'date', releaseDate: current };
      }
    } else {
      const value = String(dateInput.value || '').trim();
      if (!value) {
        draft[key] = { mode: 'date', releaseDate: '' };
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        draft[key] = { mode: 'date', releaseDate: value.replace(/-/g, '/') };
      }
    }
    dirty = JSON.stringify(draft) !== JSON.stringify(cloneSelections(state.gradingReleaseSelections));
    render();
  }

  function bindEvents() {
    byId('tab-grading-release')?.addEventListener('change', handleChange);
    byId('grm-save')?.addEventListener('click', save);
    byId('grm-reset')?.addEventListener('click', resetDraft);
    window.refreshExamGradingReleaseManager = render;
  }

  window.refreshExamGradingReleaseManager = render;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindEvents, { once: true });
  } else {
    bindEvents();
  }
})();
