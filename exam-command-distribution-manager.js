(() => {
  'use strict';
  const rootId = 'exam-distribution-manager';
  let activeDate = '';
  let saving = false;
  let saveSequence = 0;
  const byId = id => document.getElementById(id);
  const root = () => byId(rootId);
  const canManage = () => examCloudAccess?.canManage === true && !EXAM_COMMITTEES_VIEWER_MODE;
  const esc = value => SecurityUtils.escapeHtml(String(value ?? ''));
  const dayKey = value => String(value || '').slice(0, 10).replace(/-/g, '/');
  const dateLabel = value => {
    const p = dayKey(value).split('/');
    return p.length === 3 ? Number(p[2]) + '/' + Number(p[1]) : String(value || '');
  };
  const roster = () => [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
  const activeProposal = () => state.pendingDistributionProposal || null;
  const activeAssignments = () => activeProposal()?.committees || state.assignments || [];
  const activeStandbyPlan = () => activeProposal()?.standbyPlan || state.standbyPlan || {};
  const activeReleaseMap = () => activeProposal()?.releaseMap || state.releaseMap || {};
  const activeTeacherStats = () => activeProposal()?.teacherStats || state.teacherStats || [];
  const hasProposal = () => !!activeProposal();
  const canEditAssignments = () => canManage() && !hasProposal();

  function records() {
    const saved = new Map((Array.isArray(activeAssignments()) ? activeAssignments() : []).map(item => [item.uid, item]));
    return getActiveCommittees().map(item => {
      const row = saved.get(item.uid);
      return { ...item, inv1: row?.inv1 ? { ...row.inv1 } : null, inv2: row?.inv2 ? { ...row.inv2 } : null };
    });
  }

  function orderedRecords(date, source) {
    const order = new Map((state.examStages || []).map((item, index) => [
      item.id, Number.isFinite(Number(item.sortOrder)) ? Number(item.sortOrder) : index
    ]));
    return (source || records()).filter(item => dayKey(item.date) === date).sort((a, b) =>
      (order.get(a.stageId) ?? 99) - (order.get(b.stageId) ?? 99) ||
      Number(a.committeeNum || 0) - Number(b.committeeNum || 0) ||
      Number(a.startMin || 0) - Number(b.startMin || 0)
    );
  }

  function standbyPeriods(date, dayRecords) {
    const plan = activeStandbyPlan();
    return getStandbyPeriodGroups(dayRecords).map(group => {
      const saved = plan.byPeriod?.[group.key] || {};
      return {
        ...group,
        teachers: Array.isArray(saved.teachers) ? saved.teachers : [],
        additionalTeachers: Array.isArray(saved.additionalTeachers) ? saved.additionalTeachers : []
      };
    });
  }

  function daySummary(date, all) {
    const list = orderedRecords(date, all || records());
    const periods = standbyPeriods(date, list);
    const requiredSeats = list.length * 2;
    const assignedSeats = list.reduce((n, c) => n + Number(!!c.inv1) + Number(!!c.inv2), 0);
    const requiredStandby = periods.reduce((n, p) => n + p.stageIds.length, 0);
    const assignedStandby = periods.reduce((n, p) => n + p.teachers.length, 0);
    const standbyPlan = activeStandbyPlan();
    const shortages = (standbyPlan.shortages || []).filter(item => dayKey(item.date) === date);
    const missingSeats = Math.max(0, requiredSeats - assignedSeats);
    const missingStandby = periods.reduce((n, p) => n + Math.max(0, p.stageIds.length - p.teachers.length), 0);
    const dayValidation = ConstraintValidator.validateSchedule(list, activeReleaseMap());
    const violations = Array.isArray(dayValidation?.violations) ? dayValidation.violations : [];
    const dirty = !hasProposal() && state.distributionDirty === true;
    const complete = !dirty && state.gradingReleasePlanOk !== false &&
      !missingSeats && !missingStandby && !shortages.length && violations.length === 0;
    return {
      date, list, periods, day: list[0]?.day || '', requiredSeats, assignedSeats, missingSeats,
      requiredStandby, assignedStandby, missingStandby, shortages, violations, dirty, complete
    };
  }

  function setStatus(message, tone) {
    const node = byId('edm-save-status');
    if (!node) return;
    node.textContent = message;
    node.dataset.tone = tone || 'neutral';
  }

  function renderDates() {
    const source = records();
    const dates = [...new Set(source.map(item => dayKey(item.date)).filter(Boolean))].sort();
    const cards = byId('edm-date-list');
    const stats = byId('edm-period-summary');
    if (!cards || !stats) return;
    if (!dates.length) {
      stats.innerHTML = '<div class="edm-kpi"><strong>0</strong><span>أيام الاختبارات</span></div>';
      cards.innerHTML = '<div class="edm-empty">لا توجد اختبارات مسجلة في جدول الفترة الحالية.</div>';
      return;
    }
    const days = dates.map(date => daySummary(date, source));
    const complete = days.filter(item => item.complete).length;
    const committees = days.reduce((n, item) => n + item.list.length, 0);
    const required = days.reduce((n, item) => n + item.requiredSeats, 0);
    const filled = days.reduce((n, item) => n + item.assignedSeats, 0);
    const standby = days.reduce((n, item) => n + item.requiredStandby, 0);
    stats.innerHTML =
      '<div class="edm-kpi"><strong>' + days.length + '</strong><span>أيام الاختبارات</span></div>' +
      '<div class="edm-kpi"><strong>' + complete + '</strong><span>أيام مكتملة</span></div>' +
      '<div class="edm-kpi"><strong>' + (days.length - complete) + '</strong><span>أيام غير مكتملة</span></div>' +
      '<div class="edm-kpi"><strong>' + committees + '</strong><span>إجمالي اللجان</span></div>' +
      '<div class="edm-kpi"><strong>' + filled + '/' + required + '</strong><span>مقاعد المراقبة</span></div>' +
      '<div class="edm-kpi"><strong>' + standby + '</strong><span>مقاعد الاحتياط المطلوبة</span></div>';
    cards.innerHTML = days.map(item => {
      const label = (item.day ? item.day + ' • ' : '') + dateLabel(item.date);
      const text = item.complete ? 'مكتمل' : item.dirty ? 'بحاجة إلى إعادة اعتماد' : 'غير مكتمل';
      const badge = item.complete ? 'edm-pill-good' : 'edm-pill-warn';
      const progress = item.requiredSeats ? Math.round(item.assignedSeats / item.requiredSeats * 100) : 0;
      return '<button type="button" class="edm-date-card" data-edm-date="' + esc(item.date) + '">' +
        '<span class="edm-date-card-top"><strong>' + esc(label) + '</strong><span class="edm-pill ' + badge + '">' + text + '</span></span>' +
        '<span class="edm-date-card-metrics"><b>' + item.list.length + '</b> لجنة <i>•</i> <b>' + item.assignedSeats + '/' + item.requiredSeats + '</b> مقعد مراقبة</span>' +
        '<span class="edm-date-card-progress"><span style="width:' + progress + '%"></span></span>' +
        '<span class="edm-date-card-bottom"><span>شاغر: ' + item.missingSeats + '</span><span>احتياط: ' + item.assignedStandby + '/' + item.requiredStandby + '</span></span></button>';
    }).join('');
  }

  function statsMap() {
    return new Map(activeTeacherStats().map(item => [item.id, item]));
  }
  function monitorDays(id, stats) {
    const days = stats.get(id)?.daysSet;
    return days instanceof Set ? days.size : 0;
  }
  function standbyDays(id, stats) {
    const dates = stats.get(id)?.standbyDates;
    return Array.isArray(dates) ? new Set(dates.map(dayKey)).size : 0;
  }
  function committeeCode(item) {
    try { return examClassCode(item.grade, item.committeeNum); }
    catch (_) { return String(item.grade || '') + '/' + String(item.committeeNum || ''); }
  }
  function candidateError(teacher, committee, slot) {
    if (!teacher?.id) return 'اختر معلماً صالحاً.';
    const other = slot === 'inv1' ? committee.inv2 : committee.inv1;
    if (other?.id === teacher.id) return 'لا يجوز إسناد المعلم نفسه للمقعدين في اللجنة.';
    const occupied = records().find(item => item.uid !== committee.uid && dayKey(item.date) === dayKey(committee.date) &&
      (item.inv1?.id === teacher.id || item.inv2?.id === teacher.id));
    if (occupied) return 'المعلم مكلف بالفعل في ' + (occupied.committeeLabel || 'لجنة أخرى') + ' في اليوم نفسه.';
    if (ConstraintValidator.isExcused(teacher, committee.date)) return 'المعلم لديه عذر أو استثناء في هذا اليوم.';
    if (ConstraintValidator.isSubjectConflict(teacher, committee)) return 'تخصص المعلم يتعارض مع مادة الاختبار.';
    if (!teacherServesReleaseStage(teacher, committee.stageId || committee.grade)) return 'المعلم لا يخدم هذه المرحلة.';
    if (ConstraintValidator.isGradingReleaseDay(teacher, committee.date, activeReleaseMap())) return 'هذا يوم تصحيح مادة المعلم.';
    if (isTeacherPinnedAsStandbyOnDate(teacher.id, committee.date)) return 'المعلم مثبت احتياطياً في هذا اليوم.';
    return '';
  }
  function renderSelect(committee, slot) {
    const current = committee[slot];
    const options = roster().filter(item => !candidateError(item, committee, slot))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
    if (current && !options.some(item => item.id === current.id)) {
      options.unshift({ ...current, __unavailable: true });
    }
    const disabled = !canEditAssignments() || saving;
    const list = '<option value="">' + (current ? 'إلغاء التعيين' : 'لم يعيّن بعد — اختر معلماً') + '</option>' +
      options.map(item => '<option value="' + esc(item.id) + '"' +
        (item.id === current?.id ? ' selected' : '') +
        (item.__unavailable ? ' disabled' : '') + '>' +
        esc(item.name || 'اسم غير متاح') + (item.__unavailable ? ' • التكليف الحالي (غير مؤهل)' : '') + '</option>').join('');
    return '<select class="edm-monitor-select" data-edm-edit="true" data-edm-slot="' + slot +
      '" data-edm-uid="' + esc(committee.uid) + '" aria-label="' +
      (slot === 'inv1' ? 'اختيار المراقب الأول' : 'اختيار المراقب الثاني') + '"' +
      (disabled ? ' disabled' : '') + '>' + list + '</select>';
  }
  function pill(committee, summary) {
    const filled = Number(!!committee.inv1) + Number(!!committee.inv2);
    if (filled === 2) return '<span class="edm-pill edm-pill-good">مكتملة</span>';
    return '<span class="edm-pill edm-pill-warn">' + filled + '/2 مراقبين</span>';
  }

  function renderStandby(date, list) {
    const panel = byId('edm-standby-summary');
    if (!panel) return;
    const periods = standbyPeriods(date, list);
    if (!periods.length) {
      panel.innerHTML = '<p class="edm-muted">لا توجد فترات احتياط لهذا التاريخ.</p>';
      return;
    }
    panel.innerHTML = periods.map(period => {
      const names = period.teachers.map(item => esc(item.name)).join('، ');
      const extras = period.additionalTeachers.map(item => esc(item.name)).join('، ');
      const issue = (activeStandbyPlan().shortages || []).some(item =>
        dayKey(item.date) === date && item.periodId === period.periodId);
      return '<div class="edm-standby-period"><div><strong>' + esc(period.label) +
        '</strong><span>' + period.teachers.length + '/' + period.stageIds.length +
        ' احتياط أساسي' + (issue ? ' • يحتاج معالجة' : '') + '</span></div><p>' +
        (names || 'لم يكتمل تعيين الاحتياط الأساسي بعد') + '</p>' +
        '<div class="edm-additional-standby"><strong>احتياط إضافي متاح (' + period.additionalTeachers.length + ')</strong><p>' +
        (extras || 'لا يوجد احتياط إضافي متاح لهذه الفترة') +
        '</p><small>قائمة إتاحة إضافية ولا تُحسب ضمن مقاعد الاحتياط الأساسية.</small></div></div>';
    }).join('');
  }

  function renderDetails(date) {
    const list = orderedRecords(date);
    const summary = daySummary(date, records());
    const stats = statsMap();
    const title = byId('edm-selected-date-title');
    const subtitle = byId('edm-selected-date-subtitle');
    const body = byId('edm-committee-body');
    if (title) title.textContent = 'لجان يوم ' + dateLabel(date);
    if (subtitle) subtitle.textContent =
      (summary.day ? summary.day + ' • ' : '') + summary.list.length + ' لجنة • ' +
      summary.assignedSeats + '/' + summary.requiredSeats + ' مقعد مراقبة معبأ • ' + summary.missingSeats + ' مقعد شاغر';
    renderStandby(date, list);
    if (!body) return;
    body.innerHTML = list.map(item => {
      const locked = !!state.lockedCommittees?.[item.uid];
      const lockLabel = locked ? '<span class="edm-lock-label">مثبتة يدوياً</span>' : '';
      const first = canEditAssignments() ? renderSelect(item, 'inv1') : esc(item.inv1?.name || 'لم يعيّن بعد');
      const second = canEditAssignments() ? renderSelect(item, 'inv2') : esc(item.inv2?.name || 'لم يعيّن بعد');
      return '<tr data-edm-row="' + esc(item.uid) + '">' +
        '<td><strong class="edm-class-code" dir="ltr"><bdi>' + esc(committeeCode(item)) +
        '</bdi></strong><small>' + esc(item.committeeLabel || '') + '</small>' + lockLabel + '</td>' +
        '<td><strong>' + esc(item.subject || '') + '</strong><small>' + esc(item.start || '') + ' – ' + esc(item.end || '') + '</small></td>' +
        '<td>' + first + '</td><td class="edm-number">' + (item.inv1 ? monitorDays(item.inv1.id, stats) : '—') +
        '</td><td class="edm-number">' + (item.inv1 ? standbyDays(item.inv1.id, stats) : '—') + '</td>' +
        '<td>' + second + '</td><td class="edm-number">' + (item.inv2 ? monitorDays(item.inv2.id, stats) : '—') +
        '</td><td class="edm-number">' + (item.inv2 ? standbyDays(item.inv2.id, stats) : '—') +
        '</td><td>' + pill(item, summary) + '</td></tr>';
    }).join('') || '<tr><td colspan="9" class="edm-empty">لا توجد لجان مسجلة لهذا التاريخ.</td></tr>';
  }

  function showDate(date) {
    activeDate = dayKey(date);
    if (!activeDate) return;
    byId('edm-dates-panel')?.classList.add('hidden');
    byId('edm-details-panel')?.classList.remove('hidden');
    renderDetails(activeDate);
    setStatus(hasProposal()
      ? 'مقترح مؤقت غير محفوظ — راجعه ثم اعتمده'
      : (state.distributionDirty ? 'التوزيع يحتاج إلى إعادة احتساب' : 'بيانات الكنترول الحالية'),
      hasProposal() ? 'good' : (state.distributionDirty ? 'warn' : 'neutral'));
  }
  function showDates() {
    activeDate = '';
    byId('edm-details-panel')?.classList.add('hidden');
    byId('edm-dates-panel')?.classList.remove('hidden');
    renderDates();
  }
  function renderProposalNotice() {
    const panel = byId('edm-proposal-notice');
    const summary = byId('edm-proposal-summary');
    const releaseRows = byId('edm-proposal-release-rows');
    const approve = byId('edm-proposal-approve');
    if (!panel) return;
    const proposal = activeProposal();
    panel.classList.toggle('hidden', !proposal);
    if (!proposal) {
      if (summary) summary.innerHTML = '';
      if (releaseRows) releaseRows.innerHTML = '';
      return;
    }
    const metrics = proposal.metrics || {};
    const standby = proposal.standbyPlan || {};
    const extras = new Set(Object.values(standby.additionalByPeriod || {}).flatMap(rows =>
      Array.isArray(rows) ? rows.map(item => String(item.id)) : [])).size;
    const shortages = Array.isArray(standby.shortages) ? standby.shortages.length : 0;
    const releasePlan = proposal.releasePlan || {};
    const diagnostic = releasePlan.diagnostics || {};
    const releaseItems = Array.isArray(releasePlan.scheduleRows) ? releasePlan.scheduleRows : [];
    summary.innerHTML = [
      '<div class="edm-proposal-kpi"><strong>' + proposal.scheduleCount + '</strong><span>لجنة</span></div>',
      '<div class="edm-proposal-kpi"><strong>' + (metrics.hoursPct ?? '—') + '%</strong><span>عدالة الساعات</span></div>',
      '<div class="edm-proposal-kpi"><strong>' + (metrics.daysPct ?? '—') + '%</strong><span>عدالة الأيام</span></div>',
      '<div class="edm-proposal-kpi"><strong>' + (metrics.afternoonPct ?? '—') + '%</strong><span>عدالة الفترات المتأخرة</span></div>',
      '<div class="edm-proposal-kpi"><strong>' + (metrics.safetyPct ?? '—') + '%</strong><span>السلامة</span></div>',
      '<div class="edm-proposal-kpi"><strong>' + extras + '</strong><span>احتياط إضافي متاح</span></div>'
    ].join('');
    const proposalRows = releaseItems.map(item =>
      '<tr><td>' + esc(item.releaseDateLabel || item.releaseDate || '—') + '</td>' +
      '<td>' + esc(item.groupLabel || '') + '</td>' +
      '<td>' + esc(item.stageLabel || '') + '</td>' +
      '<td>' + esc(item.examLabel || '') + '</td></tr>'
    ).join('');
    releaseRows.innerHTML =
      '<div class="edm-proposal-release-head"><strong>خطة التفريغ المقترحة</strong><span>' +
      (diagnostic.moved || 0) + ' استحقاق تم نقله لحماية التغطية</span></div>' +
      (proposalRows
        ? '<div class="edm-proposal-table-wrap"><table><thead><tr><th>يوم التفريغ</th><th>القسم</th><th>المرحلة</th><th>الاختبار المؤهل</th></tr></thead><tbody>' + proposalRows + '</tbody></table></div>'
        : '<p class="edm-muted">لا توجد استحقاقات تفريغ لهذا الجدول.</p>') +
      (shortages
        ? '<p class="edm-proposal-warning">يوجد نقص في الاحتياط الأساسي في ' + shortages + ' فترة. لا يمكن اعتماد هذا المقترح.</p>'
        : '<p class="edm-proposal-safe">اجتاز المقترح فحص التخصص والتفريغ والاحتياط الأساسي.</p>');
    if (approve) {
      const authorized = examCloudAccess?.isGeneralAdmin === true && !EXAM_COMMITTEES_VIEWER_MODE;
      approve.disabled = !authorized || saving || shortages > 0;
      approve.title = !authorized
        ? 'اعتماد المقترح متاح لمدير النظام العام فقط'
        : (shortages > 0 ? 'عالج نقص الاحتياط الأساسي قبل الاعتماد' : '');
    }
  }

  function parsePolicyList(value) {
    return [...new Set(String(value || '').split(/[،,;|]/).map(item => item.trim()).filter(Boolean))];
  }

  function renderPolicySettings() {
    const combine = byId('edm-policy-combine-stages');
    const gap = byId('edm-policy-min-gap');
    if (combine) {
      combine.checked = state.gradingReleasePolicy?.allowCombineStageEntitlements !== false;
      combine.disabled = !canManage() || saving || hasProposal();
    }
    if (gap) {
      gap.value = String(Math.max(2, Math.min(4, Number(state.gradingReleasePolicy?.minimumGapScheduledDays) || 2)));
      gap.disabled = !canManage() || saving || hasProposal();
    }

    const policy = state.distributionPolicy || {};
    const compatibility = policy.subjectCompatibility || {};
    const triggers = policy.gradingReleaseTriggers || {};
    const exclusions = policy.gradingReleaseExclusions || {};
    const put = (id, values) => {
      const input = byId(id);
      if (!input) return;
      input.value = Array.isArray(values) ? values.join('، ') : '';
      input.disabled = !canManage() || saving || hasProposal();
    };
    put('edm-policy-science-blocked',
      compatibility.science ?? ConstraintValidator.getBlockedKeys('العلوم (شامل: فيزياء/كيمياء/أحياء/بيئية)', 'science'));
    put('edm-policy-social-blocked',
      compatibility.social ?? ConstraintValidator.getBlockedKeys('الدراسات الاجتماعية', 'social'));
    put('edm-policy-math-blocked',
      compatibility.math ?? ConstraintValidator.getBlockedKeys('الرياضيات', 'math'));
    put('edm-policy-life-skills-blocked',
      compatibility['activities-life-skills'] ?? ConstraintValidator.getBlockedKeys('المهارات الحياتية', 'activities-life-skills'));
    put('edm-policy-activities-blocked',
      compatibility.activities ?? ConstraintValidator.getBlockedKeys('غير محدد (يراقب الكل)', 'activities'));
    put('edm-policy-science-triggers', triggers.science ?? ['الفيزياء','الكيمياء','العلوم البيئية']);
    put('edm-policy-social-triggers', triggers.social ?? ['الدراسات الاجتماعية','هذا وطني']);
    put('edm-policy-social-exclusions', exclusions.social ?? ['التاريخ','الحضارة الإسلامية','الجغرافيا الاقتصادية']);
  }

  function updateReleasePolicy(patch, reason) {
    if (!requireExamManageAccess() || hasProposal()) return;
    state.gradingReleasePolicy = {
      allowCombineStageEntitlements: state.gradingReleasePolicy?.allowCombineStageEntitlements !== false,
      minimumGapScheduledDays: Math.max(2, Math.min(4, Number(state.gradingReleasePolicy?.minimumGapScheduledDays) || 2)),
      ...patch
    };
    markDistributionDirty(reason || 'تعديل سياسة التفريغ العامة');
    renderPolicySettings();
    renderProposalNotice();
    setStatus('حُفظت سياسة التفريغ. أعد احتساب المقترح بعد مراجعة أثرها.', 'warn');
  }

  function updateDistributionPolicy(section, key, inputValue, reason) {
    if (!requireExamManageAccess() || hasProposal()) return;
    const value = parsePolicyList(inputValue);
    const current = state.distributionPolicy || {
      subjectCompatibility: {}, gradingReleaseTriggers: {}, gradingReleaseExclusions: {}
    };
    state.distributionPolicy = {
      ...current,
      [section]: { ...(current[section] || {}), [key]: value }
    };
    markDistributionDirty(reason || 'تعديل قواعد التخصص والتفريغ');
    renderPolicySettings();
    setStatus('حُفظت قواعد التخصص والتفريغ. أعد احتساب المقترح لتطبيقها.', 'warn');
  }

  function discardProposal() {
    if (!hasProposal()) return;
    state.pendingDistributionProposal = null;
    renderManager();
    setStatus('أُلغيت المعاينة المؤقتة. لم تتغير التكليفات المحفوظة.', 'neutral');
    showToast('أُلغيت معاينة التوزيع دون حفظ أي تغيير.', 'info');
  }

  function approveProposal() {
    if (!requireExamManageAccess() || saving) return;
    if (examCloudAccess?.isGeneralAdmin !== true || EXAM_COMMITTEES_VIEWER_MODE) {
      const reason = 'اعتماد التوزيع وحفظه متاح لمدير النظام العام فقط.';
      setStatus(reason, 'bad');
      showToast(reason, 'warning');
      return;
    }
    if (!hasProposal()) return;
    openConfirmModal(
      'اعتماد مقترح توزيع المراقبة',
      'سيتم اعتماد أسماء المراقبين والاحتياط الأساسي المبينة في المعاينة وحفظها في كنترول الاختبارات. لن يتغير جدول الاختبارات. هل تؤكد الاعتماد؟',
      async () => {
        saving = true;
        renderManager();
        setStatus('جارٍ التحقق النهائي ثم حفظ الاعتماد سحابياً...', 'busy');
        let result = null;
        try {
          result = await approveExamDistributionProposal();
        } catch (error) {
          result = {
            ok: false,
            saved: false,
            reason: error?.message || 'حدث خطأ غير متوقع أثناء اعتماد التوزيع وحفظه.'
          };
        } finally {
          // Never leave the manager locked when validation, rendering, or cloud
          // persistence rejects. The cloud module retains any unsaved recovery data.
          saving = false;
        }
        renderAll();
        renderManager();
        if (result?.ok === true && result.saved === true) {
          switchTab('results');
          setStatus('تم اعتماد التوزيع وحفظه سحابياً • الإصدار #' + state.distributionVersion, 'good');
          showToast('تم اعتماد مقترح التوزيع وحفظه بنجاح.', 'success');
        } else {
          const reason = result?.reason || 'تعذر اعتماد المقترح.';
          setStatus(reason, 'bad');
          showToast(reason, 'error');
        }
      }
    );
  }

  function renderManager() {
    if (!root()) return;
    renderProposalNotice();
    renderPolicySettings();
    renderDates();
    if (activeDate) renderDetails(activeDate);
    const button = byId('edm-auto-run');
    if (button) {
      button.disabled = !canManage() || saving || hasProposal();
      button.textContent = hasProposal() ? 'مقترح جاهز للمراجعة' : 'احتساب توزيع مقترح';
    }
    root().classList.toggle('edm-readonly', !canManage());
  }
  function openManager() {
    if (!root()) return;
    if (canManage() && !requireExamManageAccess()) return;
    // Opening the page is a read-only projection; no allocation or save occurs.
    recomputeDerivedState();
    root().classList.remove('hidden');
    document.body.classList.add('edm-manager-open');
    showDates();
    setStatus(state.distributionDirty ? 'التوزيع يحتاج إلى إعادة اعتماد' : 'بيانات الكنترول الحالية',
      state.distributionDirty ? 'warn' : 'neutral');
  }
  function closeManager() {
    root()?.classList.add('hidden');
    document.body.classList.remove('edm-manager-open');
  }
  function cloneAssignments(source) {
    return Array.isArray(source) ? source.map(item => ({
      ...item, inv1: item.inv1 ? { ...item.inv1 } : null, inv2: item.inv2 ? { ...item.inv2 } : null
    })) : null;
  }
  function ensureAssignmentRows() {
    // Reconcile the saved rows with the current schedule, adding empty seats for
    // newly introduced committees while retaining every still-valid manual assignment.
    const savedByUid = new Map((Array.isArray(state.assignments) ? state.assignments : [])
      .map(item => [String(item.uid || ''), item]));
    state.assignments = getActiveCommittees().map(committee => {
      const saved = savedByUid.get(String(committee.uid));
      return {
        ...(saved || {}),
        ...committee,
        inv1: saved?.inv1 ? { ...saved.inv1 } : null,
        inv2: saved?.inv2 ? { ...saved.inv2 } : null
      };
    });
    return state.assignments;
  }

  async function saveManualChange(uid, slot, selectedId) {
    if (!requireExamManageAccess() || saving || hasProposal()) return;
    const committee = records().find(item => item.uid === uid);
    if (!committee) {
      setStatus('تعذر العثور على اللجنة في الجدول الحالي.', 'bad');
      return;
    }
    if ((committee[slot]?.id || '') === selectedId) return;
    const selected = selectedId ? roster().find(item => item.id === selectedId) : null;
    if (selectedId && !selected) {
      setStatus('لم نعثر على المعلم المحدد في دليل المراقبين.', 'bad');
      renderManager();
      return;
    }
    if (selected) {
      const issue = candidateError(selected, committee, slot);
      if (issue) {
        setStatus(issue, 'bad');
        renderManager();
        return;
      }
    }

    ensureAssignmentRows();
    recomputeDerivedState();
    const oldAssignments = cloneAssignments(state.assignments);
    const oldLocks = { ...(state.lockedCommittees || {}) };
    const oldAudit = Array.isArray(state.auditLog) ? state.auditLog.slice() : [];
    const oldDiagnostics = state.lastOptimizationDiagnostics;
    const oldDistributionMeta = {
      dirty: state.distributionDirty,
      version: state.distributionVersion,
      lastDistributedAt: state.lastDistributedAt
    };
    const previousHardViolations = new Set((state.lastValidation?.violations || [])
      .filter(message => !String(message).startsWith('نقص مراقبين في ')));
    const target = state.assignments.find(item => item.uid === uid);
    if (!target) {
      state.assignments = oldAssignments;
      setStatus('تعذر فتح سجل اللجنة للتعديل.', 'bad');
      return;
    }

    target[slot] = selected ? toTeacherAssignmentRecord(selected) : null;
    const firstId = target.inv1?.id || null;
    const secondId = target.inv2?.id || null;
    if (firstId || secondId) state.lockedCommittees[uid] = { inv1Id: firstId, inv2Id: secondId };
    else delete state.lockedCommittees[uid];

    recomputeDerivedState();
    const introducedHardViolations = (state.lastValidation?.violations || [])
      .filter(message => !String(message).startsWith('نقص مراقبين في ') && !previousHardViolations.has(message));
    if (introducedHardViolations.length) {
      state.assignments = oldAssignments;
      state.lockedCommittees = oldLocks;
      state.auditLog = oldAudit;
      state.lastOptimizationDiagnostics = oldDiagnostics;
      recomputeDerivedState();
      setStatus('رُفض التعديل لأنه يُنشئ تعارضاً: ' + introducedHardViolations[0], 'bad');
      renderManager();
      return;
    }

    const activeCommittees = getActiveCommittees();
    const savedByUid = new Map(state.assignments.map(item => [String(item.uid), item]));
    const allSeatsComplete = activeCommittees.length > 0 && activeCommittees.every(item => {
      const saved = savedByUid.get(String(item.uid));
      return !!saved?.inv1 && !!saved?.inv2 && saved.inv1.id !== saved.inv2.id;
    });
    const independentlyValid = state.lastValidation?.ok === true;

    state.lastOptimizationDiagnostics = null;
    if (allSeatsComplete && independentlyValid) {
      // A complete, independently validated manual plan is a current plan in its
      // own right; it must not be forced through the automatic allocator.
      state.distributionDirty = false;
      state.distributionVersion = (state.distributionVersion || 0) + 1;
      state.lastDistributedAt = SecurityUtils.nowStamp();
      logAudit('اعتماد توزيع يدوي',
        'اكتملت مقاعد جميع اللجان واجتاز التوزيع اليدوي التحقق المستقل دون تشغيل خوارزمية التوزيع الآلي.');
    } else {
      state.distributionDirty = true;
    }

    logAudit('تعديل يدوي للمراقبة', (target.committeeLabel || target.uid) + ' — ' +
      (slot === 'inv1' ? 'المراقب الأول: ' : 'المراقب الثاني: ') + (selected?.name || 'إلغاء التعيين'));
    saving = true;
    const currentSave = ++saveSequence;
    setStatus('جارٍ حفظ التعديل سحابياً...', 'busy');
    renderManager();
    let result = null;
    try {
      const localSaved = StorageManager.save({ silent: true });
      if (localSaved !== true) {
        throw new Error('تعذر حفظ نسخة الاسترداد المحلية. أُلغي التعديل اليدوي واستُعيدت الحالة السابقة.');
      }
      result = await flushExamCloudSave();
    } catch (error) {
      // The local snapshot could not be written, so do not leave a manual
      // change visible only in memory. Restore the last valid state; cloud
      // failures remain handled by flushExamCloudSave with a recoverable copy.
      state.assignments = oldAssignments;
      state.lockedCommittees = oldLocks;
      state.auditLog = oldAudit;
      state.lastOptimizationDiagnostics = oldDiagnostics;
      state.distributionDirty = oldDistributionMeta.dirty;
      state.distributionVersion = oldDistributionMeta.version;
      state.lastDistributedAt = oldDistributionMeta.lastDistributedAt;
      recomputeDerivedState();
      result = {
        ok: false,
        error: error?.message || 'حدث خطأ غير متوقع أثناء حفظ التعديل اليدوي.'
      };
    } finally {
      // A rejected promise must not leave the manual editor permanently locked.
      // Only the newest save request owns the shared lock.
      if (currentSave === saveSequence) saving = false;
    }
    if (currentSave !== saveSequence) return;
    if (result?.ok === true && !examCloudPendingPayload && !examCloudConflict) {
      recomputeDerivedState();
      renderAll();
      renderManager();
      const shortage = state.standbyPlan?.shortages?.[0];
      if (!state.distributionDirty) {
        setStatus('تم اعتماد التوزيع اليدوي وحفظه سحابياً بعد اكتمال اللجان.', 'good');
        showToast('تم اعتماد التوزيع اليدوي وحفظه سحابياً. لم تُشغّل خوارزمية التوزيع الآلي.', 'success');
      } else if (shortage) {
        setStatus('تم حفظ التعديل يدوياً؛ بقي نقص احتياط ' + shortage.label + ' يوم ' + dateLabel(shortage.date) + '. لا يمنع ذلك استكمال مقاعد اللجان.', 'warn');
        showToast('حُفظ تعيين المراقب. نقص الاحتياط ظاهر للمراجعة ولا يمنع استكمال اللجان.', 'warning');
      } else {
        setStatus('تم حفظ التعديل يدوياً. أكمل مقعدي جميع اللجان لاعتماد الخطة.', 'good');
        showToast('تم حفظ تعديل المراقبة بنجاح.', 'success');
      }
    } else {
      const message = examCloudConflict
        ? 'تعارضت نسخة الكنترول. احتُفظ بالنسخة المحلية للاسترداد ولم تُستبدل بيانات الخادم.'
        : result?.error || 'لم يؤكد الخادم حفظ التعديل. بقي التغيير محلياً لحين إعادة المزامنة.';
      setStatus(message, 'bad');
      renderManager();
      showToast(message, 'error');
    }
  }

  async function runAutoAllocation() {
    if (!requireExamManageAccess() || saving || hasProposal()) return;
    const button = byId('edm-auto-run');
    if (!button) return;
    button.disabled = true;
    button.textContent = 'جارٍ احتساب المقترح...';
    setStatus('يُحتسب المقترح مع احترام قيود التخصص والتفريغ والاحتياط والتثبيت والعدالة...', 'busy');
    let result = null;
    try {
      result = runDistribution(true);
    } catch (error) {
      result = {
        ok: false,
        reason: error?.message || 'حدث خطأ غير متوقع أثناء احتساب مقترح التوزيع.'
      };
    } finally {
      // Always release the calculation control after a rejected or unexpected
      // allocator failure. A successful proposal is re-locked by renderManager.
      button.disabled = false;
      button.textContent = 'احتساب توزيع مقترح';
    }
    if (!result?.ok) {
      renderManager();
      const reason = result?.reason || 'تعذر إعداد المقترح. لم تتغير التكليفات المحفوظة.';
      setStatus(reason, 'bad');
      showToast(reason, 'error');
      return;
    }
    renderManager();
    setStatus('المقترح جاهز وغير محفوظ. راجع النتائج ثم اطلب اعتماد مدير النظام العام.', 'good');
    showToast('تم إعداد المعاينة فقط. لم تُحفظ أي تكليفات.', 'success');
  }

  function bindEvents() {
    byId('edm-close')?.addEventListener('click', closeManager);
    byId('edm-back-dates')?.addEventListener('click', showDates);
    byId('edm-auto-run')?.addEventListener('click', runAutoAllocation);
    byId('edm-proposal-approve')?.addEventListener('click', approveProposal);
    byId('edm-proposal-discard')?.addEventListener('click', discardProposal);
    byId('edm-policy-combine-stages')?.addEventListener('change', event =>
      updateReleasePolicy({ allowCombineStageEntitlements: event.target.checked },
        'تغيير سياسة دمج استحقاقات المراحل في يوم واحد'));
    byId('edm-policy-min-gap')?.addEventListener('change', event =>
      updateReleasePolicy({ minimumGapScheduledDays: Number(event.target.value) || 2 },
        'تغيير الحد الأدنى للفاصل بين أيام تفريغ القسم'));
    [
      ['edm-policy-science-blocked','subjectCompatibility','science','تعديل المواد المحظورة على معلمي العلوم'],
      ['edm-policy-social-blocked','subjectCompatibility','social','تعديل المواد المحظورة على معلمي الدراسات الاجتماعية'],
      ['edm-policy-math-blocked','subjectCompatibility','math','تعديل المواد المحظورة على معلمي الرياضيات'],
      ['edm-policy-life-skills-blocked','subjectCompatibility','activities-life-skills','تعديل تعارضات معلمي المهارات الحياتية'],
      ['edm-policy-activities-blocked','subjectCompatibility','activities','تعديل تعارضات مجموعة الأنشطة'],
      ['edm-policy-science-triggers','gradingReleaseTriggers','science','تعديل مواد استحقاق تفريغ العلوم'],
      ['edm-policy-social-triggers','gradingReleaseTriggers','social','تعديل مواد استحقاق تفريغ الدراسات الاجتماعية'],
      ['edm-policy-social-exclusions','gradingReleaseExclusions','social','تعديل استثناءات تفريغ الدراسات الاجتماعية']
    ].forEach(([id,section,key,reason]) => byId(id)?.addEventListener('change', event =>
      updateDistributionPolicy(section,key,event.target.value,reason)));
    byId('edm-date-list')?.addEventListener('click', event => {
      const card = event.target.closest('[data-edm-date]');
      if (card) showDate(card.dataset.edmDate);
    });
    byId('edm-committee-body')?.addEventListener('change', event => {
      const select = event.target.closest('select[data-edm-edit="true"]');
      if (select) saveManualChange(select.dataset.edmUid, select.dataset.edmSlot, select.value);
    });
    root()?.addEventListener('click', event => { if (event.target === root()) closeManager(); });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && root() && !root().classList.contains('hidden')) closeManager();
    });
    // Capture before legacy bubble handlers, so the button opens this manager
    // instead of immediately executing an entire-period allocation.
    document.addEventListener('click', event => {
      const trigger = event.target.closest('#btn-run-algo, #btn-run-algo-empty, #btn-dirty-rerun, #btn-smart-rebalance');
      if (!trigger) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      openManager();
    }, true);
  }

  window.refreshExamDistributionManager = renderManager;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEvents, { once: true });
  else bindEvents();
})();
