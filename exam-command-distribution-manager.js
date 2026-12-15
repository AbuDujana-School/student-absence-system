(() => {
  'use strict';
  const rootId = 'exam-distribution-manager';
  let activeDate = '';
  let saving = false;
  let saveSequence = 0;
  const pendingReleaseDateEdits = new Map();
  const byId = id => document.getElementById(id);
  const root = () => byId(rootId);
  const canManage = () => examCloudAccess?.canManage === true && !EXAM_COMMITTEES_VIEWER_MODE;
  const esc = value => SecurityUtils.escapeHtml(String(value ?? ''));
  const dayKey = value => String(value || '').slice(0, 10).replace(/-/g, '/');
  const nextDateInput = value => {
    const parts = dayKey(value).split('/').map(Number);
    if (parts.length !== 3 || parts.some(part => !Number.isFinite(part) || part <= 0)) return '';
    const next = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]) + 86400000);
    return next.getUTCFullYear() + '-' +
      String(next.getUTCMonth() + 1).padStart(2, '0') + '-' +
      String(next.getUTCDate()).padStart(2, '0');
  };
  const dateLabel = value => {
    const p = dayKey(value).split('/');
    return p.length === 3 ? Number(p[2]) + '/' + Number(p[1]) : String(value || '');
  };
  const roster = () => getCoreDistributionTeacherRoster([...(state.teachers?.omani || []), ...(state.teachers?.expat || [])]);

  const activeProposal = () => state.pendingDistributionProposal || null;
  function records() {
    const proposal = activeProposal();
    const source = proposal?.committees || state.assignments || [];
    const saved = new Map(source.map(item => [item.uid, item]));
    return getCoreDistributionCommittees(getActiveCommittees()).map(item => {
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

  function standbyPeriods(date, dayRecords, planOverride = null) {
    const plan = planOverride || activeProposal()?.standbyPlan || state.standbyPlan || state.coreStandbyPlan || {};
    return getStandbyPeriodGroups(dayRecords).map(group => {
      const saved = plan.byPeriod?.[group.key];
      return {
        ...group,
        teachers: Array.isArray(saved?.teachers) ? saved.teachers : [],
        additionalTeachers: Array.isArray(saved?.additionalTeachers) ? saved.additionalTeachers : []
      };
    });
  }

  function daySummary(date, all) {
    const list = orderedRecords(date, all || records());
    const fullDayRecords = getActiveCommittees().filter(item => dayKey(item.date) === dayKey(date));
    const proposal = activeProposal();
    const activeStandbyPlan = proposal?.standbyPlan || state.standbyPlan || state.coreStandbyPlan || {};
    const periods = standbyPeriods(date, fullDayRecords.length ? fullDayRecords : list, activeStandbyPlan);
    const requiredSeats = list.reduce((total, committee) => total + getRequiredMonitorCount(committee), 0);
    const assignedSeats = list.reduce((n, c) => n + Number(!!c.inv1) + Number(!!c.inv2), 0);
    const requiredStandby = periods.reduce((n, p) => n + Number(p.requiredStandby || Math.min(4, Math.ceil(p.committees.length / 7))), 0);
    // Only the administrator's saved manual pins count as assigned standby.
    // System-generated candidates are recommendations, never actual duties.
    const manualStandbyCount = period => Array.isArray(state.standbyManualByPeriod?.[period.key])
      ? new Set(state.standbyManualByPeriod[period.key].map(String)).size : 0;
    const assignedStandby = periods.reduce((n, p) => n + manualStandbyCount(p), 0);
    const activePlan = activeStandbyPlan;
    const activeReleaseMap = proposal?.releaseMap || state.coreReleaseMap || {};
    const shortages = (activePlan.shortages || []).filter(item => dayKey(item.date) === date);
    const missingSeats = Math.max(0, requiredSeats - assignedSeats);
    const missingStandby = periods.reduce((n, p) =>
      n + Math.max(0, Number(p.requiredStandby || Math.min(4, Math.ceil(p.committees.length / 7))) - manualStandbyCount(p)), 0);
    const dayValidation = ConstraintValidator.validateSchedule(list, activeReleaseMap, { enforceCoreScope: true });
    const violations = Array.isArray(dayValidation?.violations) ? dayValidation.violations : [];
    const dirty = !proposal && state.distributionDirty === true;
    const releasePlanOk = proposal ? proposal.releasePlan?.ok === true : state.coreGradingReleasePlanOk !== false;
    // Missing reserve seats are a visible warning, not a committee-plan blocker.
    const complete = !dirty && releasePlanOk && !missingSeats && violations.length === 0;
    return {
      date, list, periods, day: list[0]?.day || '', requiredSeats, assignedSeats, missingSeats,
      requiredStandby, assignedStandby, missingStandby, shortages, violations, dirty, releasePlanOk, complete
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
      const hasStandbyWarning = item.missingStandby > 0 || item.shortages.length > 0;
      const text = item.dirty ? 'بحاجة إلى إعادة اعتماد' : !item.complete ? 'غير مكتمل'
        : hasStandbyWarning ? 'مكتمل • نقص احتياط' : 'مكتمل';
      const badge = item.complete && !hasStandbyWarning ? 'edm-pill-good' : 'edm-pill-warn';
      const progress = item.requiredSeats ? Math.round(item.assignedSeats / item.requiredSeats * 100) : 0;
      return '<button type="button" class="edm-date-card" data-edm-date="' + esc(item.date) + '">' +
        '<span class="edm-date-card-top"><strong>' + esc(label) + '</strong><span class="edm-pill ' + badge + '">' + text + '</span></span>' +
        '<span class="edm-date-card-metrics"><b>' + item.list.length + '</b> لجنة <i>•</i> <b>' + item.assignedSeats + '/' + item.requiredSeats + '</b> مقعد مراقبة</span>' +
        '<span class="edm-date-card-progress"><span style="width:' + progress + '%"></span></span>' +
        '<span class="edm-date-card-bottom"><span>شاغر: ' + item.missingSeats + '</span><span>احتياط: ' + item.assignedStandby + '/' + item.requiredStandby + (hasStandbyWarning ? ' • تنبيه' : '') + '</span></span></button>';
    }).join('');
  }

  function statsMap() {
    const stats = activeProposal()?.teacherStats || state.coreTeacherStats || [];
    return new Map(stats.map(item => [item.id, item]));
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
  function candidateError(teacher, committee, slot, floorDutyChecker) {
    if (!teacher?.id) return 'اختر معلماً صالحاً.';
    const other = slot === 'inv1' ? committee.inv2 : committee.inv1;
    if (other?.id === teacher.id) return 'لا يجوز إسناد المعلم نفسه للمقعدين في اللجنة.';
    const occupied = records().find(item => item.uid !== committee.uid && dayKey(item.date) === dayKey(committee.date) &&
      (item.inv1?.id === teacher.id || item.inv2?.id === teacher.id));
    if (occupied) return 'المعلم مكلف بالفعل في ' + (occupied.committeeLabel || 'لجنة أخرى') + ' في اليوم نفسه.';
    if (!teacherCanMonitorExamStage(teacher, committee.stageId || committee.grade)) return 'بيانات المعلم غير موجودة في دليل المدرسة.';
    if (isCoreTeacherUnavailableOnDate(teacher, committee.date, committee)) return 'المعلم مخصص للثاني عشر أو مكلف في لجنة للثاني عشر في اليوم نفسه.';
    if (ConstraintValidator.isExcused(teacher, committee.date)) return 'المعلم لديه عذر أو استثناء في هذا اليوم.';
    if (ConstraintValidator.isSubjectConflict(teacher, committee)) return 'تخصص المعلم يتعارض مع مادة الاختبار.';
    if (ConstraintValidator.isGradingReleaseDay(teacher, committee.date, activeProposal()?.releaseMap || state.coreReleaseMap || {})) return 'هذا يوم تصحيح مادة المعلم.';
    if ((floorDutyChecker || ConstraintValidator.createFloorMonitorConflictChecker())(teacher, committee)) return 'لدى المعلم تكليف مراقب دور في فترة متداخلة زمنياً.';
    return '';
  }
  function externalMonitorRecord(name, committee, slot, existingId) {
    const safeUid = String(committee.uid || 'committee').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
    return {
      id: existingId || ('external:' + safeUid + ':' + slot + ':' + Date.now().toString(36) + ':' + Math.random().toString(36).slice(2, 9)),
      name: String(name || '').trim().slice(0, 160),
      nat: 'خارجي',
      subject: 'موظف خارجي',
      externalManual: true,
      externalScope: 'committee-seat'
    };
  }
  function renderSelect(committee, slot) {
    const current = committee[slot];
    if (slot === 'inv2' && getRequiredMonitorCount(committee) === 1 && !current) {
      return '<span class="edm-proposal-monitor">غير مطلوب وفق إعداد المقعد الواحد</span>';
    }
    if (activeProposal()) {
      return '<span class="edm-proposal-monitor">' +
        esc(current?.name || 'لم يعيّن بعد') +
        (current?.subject ? '<small>' + esc(current.subject) + '</small>' : '') +
        '</span>';
    }
    if (current?.externalManual === true) {
      return '<span class="edm-proposal-monitor">' + esc(current.name) +
        '<small>تكليف خارجي — لا يدخل في إحصاءات المعلمين</small>' +
        '<button type="button" class="edm-external-action" data-edm-external-edit="true" data-edm-uid="' + esc(committee.uid) +
        '" data-edm-slot="' + slot + '">تعديل الاسم</button> ' +
        '<button type="button" class="edm-external-action" data-edm-external-remove="true" data-edm-uid="' + esc(committee.uid) +
        '" data-edm-slot="' + slot + '">حذف</button></span>';
    }
    const directory = roster();
    const floorDutyChecker = ConstraintValidator.createFloorMonitorConflictChecker();
    const exclusions = slot === 'inv2'
      ? directory.map(item => ({ item, reason: candidateError(item, committee, slot, floorDutyChecker) })).filter(entry => entry.reason)
      : [];
    const options = directory.filter(item => !candidateError(item, committee, slot, floorDutyChecker))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
    if (current && !options.some(item => item.id === current.id)) {
      options.unshift({ ...current, __unavailable: true });
    }
    const disabled = !canManage() || saving;
    const list = '<option value="">' + (current ? 'إلغاء التعيين' : 'لم يعيّن بعد — اختر معلماً') + '</option>' +
      options.map(item => '<option value="' + esc(item.id) + '"' +
        (item.id === current?.id ? ' selected' : '') +
        (item.__unavailable ? ' disabled' : '') + '>' +
        esc(item.name || 'اسم غير متاح') + (item.__unavailable ? ' • التكليف الحالي (غير مؤهل)' : '') + '</option>').join('');
    return '<select class="edm-monitor-select" data-edm-edit="true" data-edm-slot="' + slot +
      '" data-edm-uid="' + esc(committee.uid) + '" aria-label="' +
      (slot === 'inv1' ? 'اختيار المراقب الأول' : 'اختيار المراقب الثاني') + '"' +
      (disabled ? ' disabled' : '') + '>' + list + '</select>' +
      (slot === 'inv2' && !current && !disabled && options.length === 0
        ? ' <button type="button" class="edm-external-action" data-edm-external-add="true" data-edm-uid="' +
          esc(committee.uid) + '" data-edm-slot="inv2">إدخال اسم يدوي</button>'
        : '') +
      (slot === 'inv2' && exclusions.length
        ? '<details class="edm-candidate-exclusions"><summary>أسباب عدم أهلية ' + exclusions.length + ' مرشحاً</summary><ul>' +
          exclusions.slice(0, 80).map(entry => '<li>' + esc(entry.item.name || 'اسم غير متاح') + ': ' +
            esc(entry.reason) + '</li>').join('') + '</ul></details>'
        : '');
  }
  function pill(committee, summary) {
    const required = getRequiredMonitorCount(committee);
    const filled = Number(!!committee.inv1) + Number(!!committee.inv2);
    if (required === 1 && committee.inv2) {
      return '<span class="edm-pill edm-pill-warn">مقعد زائد يحتاج إزالة</span>';
    }
    if (required === 1 && committee.inv1) return '<span class="edm-pill edm-pill-good">مكتملة • مراقب واحد</span>';
    if (required === 2 && filled === 2 && committee.inv1.id !== committee.inv2.id) {
      return '<span class="edm-pill edm-pill-good">مكتملة • مراقبان</span>';
    }
    return '<span class="edm-pill edm-pill-warn">' +
      (required === 2 && committee.inv1 && !committee.inv2 ? 'يحتاج المراقب الثاني' : filled + '/' + required + ' مقعد') +
      '</span>';
  }

  function renderStandby(date, list) {
    const panel = byId('edm-standby-summary');
    if (!panel) return;
    // Standby is a whole-school pool: include Grade 12 periods alongside
    // Grades 9–11 even though the committee editor itself remains core-only.
    const allDayRecords = getActiveCommittees().filter(item => dayKey(item.date) === dayKey(date));
    const activeStandbyPlan = activeProposal()?.standbyPlan || state.standbyPlan || state.coreStandbyPlan || {};
    const periods = standbyPeriods(date, allDayRecords.length ? allDayRecords : list, activeStandbyPlan);
    if (!periods.length) {
      panel.innerHTML = '<p class="edm-muted">لا توجد فترات احتياط لهذا التاريخ.</p>';
      return;
    }
    const editable = canManage() && examCloudAccess?.isGeneralAdmin === true &&
      !activeProposal() && !saving;
    panel.innerHTML = periods.map(period => {
      const recommendations = Array.isArray(period.teachers) ? period.teachers : [];
      const candidates = new Map();
      recommendations.forEach(item => candidates.set(String(item.id), item));
      (period.additionalTeachers || []).forEach(item => candidates.set(String(item.id), item));
      const manualIds = Array.isArray(state.standbyManualByPeriod?.[period.key])
        ? [...new Set(state.standbyManualByPeriod[period.key].map(String))] : [];
      const manualTeachers = manualIds.map(id => {
        const teacher = roster().find(item => String(item.id) === id);
        if (!candidates.has(id)) candidates.set(id, {
          id, name: teacher?.name || id, unavailable: true
        });
        return teacher || { id, name: id };
      });
      const candidateRows = [...candidates.values()].map(item => {
        const id = String(item.id || '');
        return '<label class="edm-standby-choice"><input type="checkbox" data-edm-standby-teacher="true" value="' +
          esc(id) + '"' + (manualIds.includes(id) ? ' checked' : '') +
          (editable ? '' : ' disabled') + '><span>' + esc(item.name || id) +
          (item.unavailable ? '<small>اختيار سابق غير متاح — أزل التحديد</small>' :
            item.subject ? '<small>' + esc(item.subject) + '</small>' : '') + '</span></label>';
      }).join('');
      const names = manualTeachers.map(item => esc(item.name)).join('، ');
      const issue = manualIds.length < Number(period.requiredStandby || Math.min(4, Math.ceil(period.committees.length / 7)));
      const required = Number(period.requiredStandby || Math.min(4, Math.ceil(period.committees.length / 7)));
      return '<div class="edm-standby-period" data-edm-standby-period="' + esc(period.key) + '">' +
        '<div><strong>' + esc(period.label) + '</strong><span>الاحتياط المعتمد يدوياً: ' +
        manualIds.length + '/' + required + (issue ? ' • لم يكتمل اعتماد المدير' : '') + '</span></div>' +
        '<p>' + (names || 'لم يعتمد المدير أي معلم احتياط لهذه الفترة بعد') + '</p>' +
        '<details class="edm-additional-standby"' + (editable ? ' open' : '') + '><summary>ترشيحات النظام — اختر الاحتياط يدوياً (' +
        (period.additionalTeachers || []).length + ' مرشح متاح)</summary>' +
        '<div class="edm-standby-choices">' +
        (candidateRows || '<p class="edm-muted">لا يوجد معلم متاح لهذه الفترة حالياً.</p>') +
        '</div>' +
        '<button type="button" data-edm-standby-save="true" data-edm-standby-key="' +
        esc(period.key) + '" data-edm-date="' + esc(date) + '"' +
        (editable ? '' : ' disabled') + '>حفظ اختيار الاحتياط</button></details>' +
        '<p class="edm-policy-hint">لا يُعيّن النظام الاحتياط تلقائياً. الاعتماد والحفظ بيد مدير النظام فقط، ولا يدخل المرشح في مقاعد مراقبي اللجان.</p>' +
        '</div>';
    }).join('');
  }

  function renderSeatPolicies(date, list) {
    const target = byId('edm-seat-policy-list');
    if (!target) return;
    // Seat-count controls are intentionally exposed only for Grades 9 and 10.
    // Grades 11 and 12 retain their existing two-monitor policy.
    const configurableStages = new Map();
    (list || []).forEach(committee => {
      const stageId = String(committee.stageId || committee.grade || '');
      if (!['grade9', 'grade10'].includes(stageId) || configurableStages.has(stageId)) return;
      const stage = (state.examStages || []).find(item => String(item.id) === stageId);
      configurableStages.set(stageId, {
        stageId,
        label: String(stage?.label || committee.grade || stageId),
        required: getRequiredMonitorCount(committee)
      });
    });
    if (!configurableStages.size) {
      target.innerHTML = '<p class="edm-policy-hint">لا توجد اختبارات للتاسع أو العاشر في هذا التاريخ.</p>';
      return;
    }
    const disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true || !!activeProposal() || saving;
    target.innerHTML = [...configurableStages.values()].map(item =>
      '<label class="edm-seat-policy-row"><span><strong>' + esc(item.label) +
      '</strong><small>عدد المراقبين لكل لجنة في هذا اليوم</small></span>' +
      '<select aria-label="عدد مراقبي ' + esc(item.label) + ' يوم ' + esc(date) +
      '" data-edm-seat-count="true" data-edm-stage-id="' + esc(item.stageId) +
      '" data-edm-date="' + esc(date) + '"' + (disabled ? ' disabled' : '') + '>' +
      '<option value="1"' + (item.required === 1 ? ' selected' : '') + '>مراقب واحد</option>' +
      '<option value="2"' + (item.required === 2 ? ' selected' : '') + '>مراقبان</option>' +
      '</select></label>'
    ).join('') +
    '<p class="edm-policy-hint">يحدد مدير النظام عدد المراقبين لكل لجنة في التاسع والعاشر بشكل مستقل لكل تاريخ. لا يغيّر هذا الإعداد لجان الحادي عشر أو الثاني عشر.</p>';
  }

  function floorMonitorConflict(teacherId, date, periodId, targetGroup, dayRecords, allGroups) {
    const startMin = Number(targetGroup?.startMin);
    const endMin = Number(targetGroup?.endMin);
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
      return 'تعذر تحديد وقت الفترة من جدول الاختبارات.';
    }
    const dateValue = dayKey(date);
    const id = String(teacherId || '');
    const teacher = (state.teachers?.omani || []).concat(state.teachers?.expat || [])
      .find(item => String(item.id) === id);
    if (!teacher) return 'المعلم غير موجود في دليل المعلمين.';
    if (isCoreTeacherUnavailableOnDate(teacher, dateValue)) {
      return 'المعلم مكلف فعلياً بمراقبة الصف الثاني عشر في اليوم نفسه.';
    }
    if (ConstraintValidator.isExcused(teacher, dateValue)) return 'المعلم لديه عذر أو استثناء في هذا اليوم.';
    if (ConstraintValidator.isGradingReleaseDay(teacher, dateValue, state.releaseMap || {})) {
      return 'المعلم مفرغ لتصحيح مادته في هذا اليوم.';
    }

    // If a replacement distribution is pending, old 9–11 seats will be rebuilt;
    // otherwise the saved committee assignment is already binding for the date.
    const coreConflict = state.distributionDirty !== true &&
      (state.assignments || []).some(item =>
        dayKey(item.date) === dateValue &&
        item.stageId !== 'grade12' && item.grade !== 'ثاني عشر' &&
        [item.inv1?.id, item.inv2?.id].some(value => String(value || '') === id)
      );
    if (coreConflict) {
      return 'ممنوع جمع مراقبة اللجنة ومراقب الدور للمعلم في اليوم نفسه، حتى لو اختلفت الفترة.';
    }
    const anotherFloorDuty = (state.floorMonitorAssignments || []).some(item =>
      dayKey(item.date) === dateValue &&
      String(item.teacherId || '') === id &&
      String(item.periodId || '') !== String(periodId || '')
    );
    if (anotherFloorDuty) return 'المعلم مكلف بمراقبة دور أخرى في اليوم نفسه؛ لكل معلم تكليف مراقبة واحد في اليوم.';
    return '';
  }

  function floorMonitorCandidateLoad(teacher) {
    const id = String(teacher?.id || '');
    const committeeDuties = (state.assignments || []).filter(item =>
      [item.inv1?.id, item.inv2?.id].some(value => String(value || '') === id)
    );
    const floorDuties = (state.floorMonitorAssignments || []).filter(item =>
      String(item.teacherId || '') === id
    );
    const dutyDays = new Set([
      ...committeeDuties.map(item => dayKey(item.date)).filter(Boolean),
      ...floorDuties.map(item => dayKey(item.date)).filter(Boolean)
    ]);
    const hours = committeeDuties.reduce((sum, item) => {
      const start = Number(item.startMin), end = Number(item.endMin);
      const duration = Number.isFinite(start) && Number.isFinite(end) && end > start
        ? (end - start) / 60 : Number(item.hours || 0);
      return sum + (Number.isFinite(duration) && duration > 0 ? duration : 0);
    }, 0);
    return { floorDuties: floorDuties.length, dutyDays: dutyDays.size, hours };
  }

  function renderFloorMonitorAssignments(date, list) {
    const target = byId('edm-floor-monitor-list');
    if (!target) return;
    const groups = getStandbyPeriodGroups(list || []);
    const assignments = Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [];
    const floorRoster = [
      ...(state.teachers?.omani || []),
      ...(state.teachers?.expat || [])
    ].filter(teacher => teacher && teacher.id);
    if (!groups.length) {
      target.innerHTML = '<p class="edm-policy-hint">لا توجد فترات اختبار نشطة لهذا التاريخ.</p>';
      return;
    }
    const disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true || !!activeProposal() || saving;
    target.innerHTML = groups.map(group => {
      const periodId = String(group.periodId || String(group.key || '').split('|').slice(1).join('|'));
      const selected = assignments.filter(item =>
        dayKey(item.date) === dayKey(date) && String(item.periodId) === periodId
      );
      const selectedIds = new Set(selected.map(item => String(item.teacherId)));
      const selectedHtml = selected.map(item => {
        const teacher = floorRoster.find(record => String(record.id) === String(item.teacherId));
        const conflict = floorMonitorConflict(item.teacherId, date, periodId, group, list || [], groups);
        return '<div class="edm-floor-monitor-chip"><span><strong>' + esc(teacher?.name || 'معلم غير موجود في الدليل') +
          '</strong>' + (conflict ? '<small class="edm-floor-monitor-warning">' + esc(conflict) + '</small>' : '') +
          '</span><button type="button" data-edm-floor-monitor-remove="' + esc(item.teacherId) +
          '" data-date="' + esc(date) + '" data-period-id="' + esc(periodId) + '"' +
          (disabled ? ' disabled' : '') + '>إزالة</button></div>';
      }).join('');
      const candidates = floorRoster.filter(teacher =>
        !selectedIds.has(String(teacher.id)) &&
        !floorMonitorConflict(teacher.id, date, periodId, group, list || [], groups)
      ).map(teacher => ({ teacher, load: floorMonitorCandidateLoad(teacher) }))
        .sort((left, right) =>
          left.load.floorDuties - right.load.floorDuties ||
          left.load.dutyDays - right.load.dutyDays ||
          left.load.hours - right.load.hours ||
          String(left.teacher.name || '').localeCompare(String(right.teacher.name || ''), 'ar')
        );
      const loadText = item => 'مراقبو دور ' + item.load.floorDuties +
        '، أيام مراقبة ' + item.load.dutyDays + '، ساعات لجان ' + item.load.hours.toFixed(1);
      const recommended = candidates.slice(0, Math.min(3, candidates.length));
      const otherCandidates = candidates.slice(recommended.length);
      const optionsFor = (items, isRecommended) => items.map((item, index) =>
        '<option value="' + esc(item.teacher.id) + '">' +
        (isRecommended ? '★ مرشح ' + (index + 1) + ' — ' : '') +
        esc(item.teacher.name || item.teacher.id) + ' (' + esc(loadText(item)) + ')</option>'
      ).join('');
      const options = (recommended.length
        ? '<optgroup label="ترشيحات النظام — الأقل تكليفاً">' + optionsFor(recommended, true) + '</optgroup>' : '') +
        (otherCandidates.length
        ? '<optgroup label="بقية المعلمين المتاحين">' + optionsFor(otherCandidates, false) + '</optgroup>' : '');
      return '<article class="edm-floor-monitor-period">' +
        '<div class="edm-floor-monitor-period-head"><strong>' + esc(group.label || 'الفترة') +
        '</strong><span>' + selected.length + ' مراقب دور</span></div>' +
        (selectedHtml || '<p class="edm-policy-hint">لم يُكلّف مراقب دور لهذه الفترة.</p>') +
        '<label class="edm-floor-monitor-add"><span>اختيار مراقب الدور — المرشحون أولاً حسب الأقل تكليفاً</span>' +
        '<select data-edm-floor-monitor-add="true" data-date="' + esc(date) +
        '" data-period-id="' + esc(periodId) + '"' + (disabled || !options ? ' disabled' : '') + '>' +
        '<option value="">' + (options ? 'اختر المرشح أو أي معلم متاح' : 'لا يوجد معلم متاح لهذه الفترة') + '</option>' +
        options + '</select></label></article>';
    }).join('') +
      '<p class="edm-policy-hint">مراقب الدور تكليف مستقل عن مقاعد اللجان وعن قائمة الاحتياط البديل. يُمنع جمعه مع أي تكليف مراقبة آخر للمعلم في التاريخ نفسه مهما اختلفت الفترة. ترتّب الترشيحات حسب الأقل تكليفاً بمراقبة الدور، ثم أيام المراقبة، ثم ساعات اللجان.</p>';
  }

  async function saveStandbyManualAssignment(date, periodKey, selectedIds) {
    if (!requireExamManageAccess() || examCloudAccess?.isGeneralAdmin !== true) {
      setStatus('اعتماد الاحتياط اليدوي متاح لمدير النظام العام فقط.', 'bad');
      return false;
    }
    if (saving || activeProposal()) return false;
    const dateValue = dayKey(date);
    // Rebuild eligibility from the latest committee, excuse, release and floor-duty
    // state immediately before accepting the administrator's selections.
    recomputeDerivedState();
    const dayRecords = getActiveCommittees().filter(item => dayKey(item.date) === dateValue);
    const group = getStandbyPeriodGroups(dayRecords).find(item => String(item.key) === String(periodKey));
    if (!group) {
      setStatus('تعذر العثور على فترة الاحتياط في الجدول الحالي. حدّث اليوم ثم أعد المحاولة.', 'bad');
      renderDetails(activeDate);
      return false;
    }
    const ids = [...new Set((selectedIds || []).map(String).filter(Boolean))];
    if (ids.length > Number(group.requiredStandby || 0)) {
      setStatus('عدد المعلمين المختارين يتجاوز الاحتياط المطلوب لهذه الفترة.', 'bad');
      renderDetails(activeDate);
      return false;
    }
    const plan = state.standbyPlan || state.coreStandbyPlan || {};
    const savedPeriod = plan.byPeriod?.[group.key] || {};
    const allowed = new Set([
      ...(savedPeriod.teachers || []).map(item => String(item.id)),
      ...(savedPeriod.additionalTeachers || []).map(item => String(item.id))
    ]);
    const rosterById = new Map(roster().map(item => [String(item.id), item]));
    const otherPeriodPins = new Set(Object.entries(state.standbyManualByPeriod || {})
      .filter(([key]) => key !== group.key && key.startsWith(dateValue + '|'))
      .flatMap(([, values]) => Array.isArray(values) ? values.map(String) : []));
    for (const id of ids) {
      if (!allowed.has(id) || !rosterById.has(id)) {
        setStatus('أحد المختارين ليس ضمن المرشحين المؤهلين لهذه الفترة. أعد تحديث الترشيحات.', 'bad');
        renderDetails(activeDate);
        return false;
      }
      if (otherPeriodPins.has(id)) {
        setStatus('لا يمكن اعتماد المعلم احتياطاً في فترتين من اليوم نفسه.', 'bad');
        renderDetails(activeDate);
        return false;
      }
    }
    const previous = Array.isArray(state.standbyManualByPeriod?.[group.key])
      ? state.standbyManualByPeriod[group.key].map(String) : [];
    if (JSON.stringify(previous) === JSON.stringify(ids)) return true;

    const snapshot = captureDutyEditSnapshot();
    state.standbyManualByPeriod = { ...(state.standbyManualByPeriod || {}), [group.key]: ids };
    const names = ids.map(id => rosterById.get(id)?.name || id);
    logAudit('اعتماد احتياط يدوي', 'اعتماد ' + (names.join('، ') || 'إزالة جميع اختيارات') +
      ' احتياطاً للفترة ' + group.label + ' يوم ' + dateValue + '.');
    recomputeDerivedState();
    saving = true;
    renderDetails(activeDate);
    setStatus('جارٍ حفظ اختيار الاحتياط يدوياً...', 'busy');
    try {
      const saved = await persistDutyEditAtomically(snapshot);
      if (saved) {
        renderDates();
        renderDetails(activeDate);
        setStatus('تم حفظ اختيار الاحتياط اليدوي سحابياً.', 'good');
        showToast('تم اعتماد اختيار الاحتياط يدوياً وحفظه.', 'success');
      } else {
        renderDetails(activeDate);
      }
      return saved;
    } finally {
      saving = false;
      if (activeDate) renderDetails(activeDate);
    }
  }

  async function saveFloorMonitorAssignment(date, periodId, teacherId, remove = false) {
    if (!requireExamManageAccess()) return false;
    if (examCloudAccess?.isGeneralAdmin !== true) {
      const reason = 'تحديد مراقب الدور أو تغييره متاح لمدير النظام العام فقط.';
      setStatus(reason, 'bad');
      showToast(reason, 'warning');
      return false;
    }
    if (saving || activeProposal()) return false;
    const key = String(date) + '|' + String(periodId);
    const existing = Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [];
    const teacher = (state.teachers?.omani || []).concat(state.teachers?.expat || [])
      .find(item => String(item.id) === String(teacherId));
    if (!remove && (!teacher || !teacher.id)) {
      setStatus('اختر معلماً موجوداً في دليل المعلمين.', 'bad');
      renderDetails(activeDate);
      return false;
    }

    if (!remove) {
      const dayRecords = orderedRecords(dayKey(date), records());
      const groups = getStandbyPeriodGroups(dayRecords);
      const targetGroup = groups.find(group =>
        String(group.periodId || String(group.key || '').split('|').slice(1).join('|')) === String(periodId)
      );
      if (!targetGroup) {
        setStatus('لا يمكن تكليف مراقب الدور بفترة غير موجودة في جدول الاختبارات.', 'bad');
        renderDetails(activeDate);
        return false;
      }
      const conflict = floorMonitorConflict(teacherId, date, periodId, targetGroup, dayRecords, groups);
      if (conflict) {
        setStatus(conflict + ' اختر معلماً آخر متاحاً.', 'bad');
        showToast(conflict, 'error');
        renderDetails(activeDate);
        return false;
      }
    }
    if (remove && !existing.some(item =>
      dayKey(item.date) === dayKey(date) && item.periodId === periodId && String(item.teacherId) === String(teacherId)
    )) return false;
    if (!remove && existing.some(item =>
      dayKey(item.date) === dayKey(date) && item.periodId === periodId && String(item.teacherId) === String(teacherId)
    )) {
      renderDetails(activeDate);
      return false;
    }

    const snapshot = captureDutyEditSnapshot();
    if (remove) {
      state.floorMonitorAssignments = existing.filter(item =>
        !(dayKey(item.date) === dayKey(date) && item.periodId === periodId && String(item.teacherId) === String(teacherId))
      );
    } else {
      state.floorMonitorAssignments = [...existing, { date, periodId, teacherId: String(teacher.id) }];
    }
    logAudit(remove ? 'إزالة تكليف مراقب دور' : 'تكليف مراقب دور',
      (remove ? 'إزالة ' : 'إضافة ') + (teacher?.name || teacherId) +
      ' للفترة ' + periodId + ' يوم ' + date + '؛ ويمنع تكليف المعلم بمراقبة أخرى في التاريخ نفسه.');
    recomputeDerivedState();
    saving = true;
    renderDetails(activeDate);
    setStatus('جارٍ حفظ تكليف مراقب الدور...', 'busy');
    try {
      const saved = await persistDutyEditAtomically(snapshot);
      if (saved) {
        renderDates();
        renderDetails(activeDate);
        setStatus('تم حفظ تكليف مراقب الدور في النسخة السحابية.', 'good');
        showToast(remove ? 'تمت إزالة تكليف مراقب الدور.' : 'تم حفظ تكليف مراقب الدور.', 'success');
      } else {
        renderDetails(activeDate);
      }
      return saved;
    } finally {
      saving = false;
      if (activeDate) renderDetails(activeDate);
    }
  }

  async function saveMonitorSeatPolicy(stageId, date, count) {
    if (!requireExamManageAccess() || examCloudAccess?.isGeneralAdmin !== true || saving || activeProposal()) {
      setStatus('تغيير عدد مقاعد المراقبة متاح لمدير النظام العام بعد إغلاق المعاينة.', 'bad');
      renderDetails(activeDate);
      return false;
    }
    if (![1, 2].includes(Number(count))) {
      renderDetails(activeDate);
      return false;
    }
    const snapshot = captureDutyEditSnapshot();
    const wasDistributionDirty = state.distributionDirty === true;
    const previousDirtyReason = String(state.dirtyReason || '');
    const previousDistributedAt = state.lastDistributedAt || null;
    const key = getMonitorSeatPolicyKey(stageId, date);
    const beforeCount = Number(state.monitorCountByStageDate?.[key]) === 1 ? 1 : 2;
    if (beforeCount === Number(count)) {
      renderDetails(activeDate);
      return true;
    }
    state.monitorCountByStageDate = { ...(state.monitorCountByStageDate || {}), [key]: Number(count) };
    const affected = (state.assignments || []).filter(item =>
      String(item.stageId || item.grade || '') === String(stageId) && dayKey(item.date) === dayKey(date)
    );
    const released = [];
    if (Number(count) === 1) {
      affected.forEach(item => {
        if (!item.inv1 && item.inv2) {
          item.inv1 = { ...item.inv2 };
        } else if (item.inv2) {
          released.push(item.inv2.name || item.inv2.id || 'مراقب غير معروف');
        }
        item.inv2 = null;
        const previousLock = state.lockedCommittees?.[item.uid] || {};
        const firstId = item.inv1?.externalManual === true ? null : (item.inv1?.id || previousLock.inv1Id || null);
        if (firstId) state.lockedCommittees[item.uid] = { inv1Id: firstId, inv2Id: null };
        else delete state.lockedCommittees[item.uid];
      });
    }

    state.pendingDistributionProposal = null;
    state.distributionDirty = wasDistributionDirty;
    state.dirtyReason = previousDirtyReason;
    state.lastOptimizationDiagnostics = null;
    state.distributionVersion = Number(state.distributionVersion || 0) + 1;
    // A policy change is not a new distribution. Preserve the real timestamp.
    state.lastDistributedAt = previousDistributedAt;
    logAudit('تغيير عدد مقاعد المراقبة',
      'المرحلة ' + stageId + ' يوم ' + date + ': ' + beforeCount + ' ← ' + count +
      ' مراقب لكل لجنة. ' + (released.length ? 'المقاعد الثانية التي أُزيلت: ' + released.join('، ') : ''));
    recomputeDerivedState();
    const newlyRequiredSeatsAreMissing = state.lastValidation?.complete !== true;
    state.distributionDirty = wasDistributionDirty || newlyRequiredSeatsAreMissing;
    state.dirtyReason = wasDistributionDirty
      ? previousDirtyReason
      : newlyRequiredSeatsAreMissing
        ? 'تغير عدد المراقبين وأصبحت هناك مقاعد جديدة تحتاج إلى استكمال التوزيع.'
        : '';
    if (!state.lastValidation?.ok) {
      restoreDutyEditSnapshot(snapshot);
      renderAll();
      setStatus('رُفض إعداد المقاعد لأن الجدول الناتج لا يجتاز التحقق.', 'bad');
      return false;
    }

    saving = true;
    renderDetails(activeDate);
    setStatus('جارٍ حفظ إعداد المقاعد والتكليفات...', 'busy');
    try {
      const saved = await persistDutyEditAtomically(snapshot);
      if (saved) {
        renderDates();
        renderDetails(activeDate);
        setStatus(state.distributionDirty
          ? 'تم حفظ الإعداد، لكن التوزيع يحتاج إلى استكمال المقاعد الجديدة.'
          : 'تم حفظ إعداد المقاعد والتكليفات سحابياً.', state.distributionDirty ? 'warn' : 'good');
        showToast('تم اعتماد ' + (count === 1 ? 'مراقب واحد' : 'مراقبين') +
          ' للمرحلة ' + stageId + ' يوم ' + date + ' وحفظ الإعداد.' +
          (state.distributionDirty ? ' أعد التوزيع لاستكمال المقاعد المطلوبة.' : ''), state.distributionDirty ? 'warning' : 'success');
      }
      return saved;
    } finally {
      saving = false;
      if (activeDate) renderDetails(activeDate);
    }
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
    renderSeatPolicies(date, list);
    renderFloorMonitorAssignments(date, list);
    if (!body) return;
    body.innerHTML = list.map(item => {
      const locked = !!state.lockedCommittees?.[item.uid];
      const lockLabel = locked ? '<span class="edm-lock-label">مثبتة يدوياً</span>' : '';
      const first = canManage() ? renderSelect(item, 'inv1') : esc(item.inv1?.name || 'لم يعيّن بعد');
      const second = (canManage() || item.inv2) ? renderSelect(item, 'inv2') :
        (getRequiredMonitorCount(item) === 1 ? 'غير مطلوب' : esc(item.inv2?.name || 'لم يعيّن بعد'));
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
    setStatus(state.distributionDirty ? 'التوزيع يحتاج إلى إعادة اعتماد' : 'بيانات الكنترول الحالية',
      state.distributionDirty ? 'warn' : 'neutral');
  }
  function showDates() {
    activeDate = '';
    byId('edm-details-panel')?.classList.add('hidden');
    byId('edm-dates-panel')?.classList.remove('hidden');
    renderDates();
  }
  function renderPolicySettings() {
    const note = byId('edm-shared-roster-note');
    const directory = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
    if (note) {
      note.textContent = 'دليل المدرسة الموحد يضم ' + directory.length +
        ' معلماً مسجلاً. جميع الأسماء الموجودة مشتركة في المراقبة للصفوف 9–12؛ لا تُستحدث أسماء، ولا تُطبّق قوائم العزل القديمة على أهلية المراقبة.';
    }
  }

  function updateReleaseSaveAllButton() {
    const button = byId('edm-release-save-all');
    const status = byId('edm-release-save-all-status');
    const canSave = canManage() && examCloudAccess?.isGeneralAdmin === true && !saving;
    const count = pendingReleaseDateEdits.size;
    if (button) {
      button.disabled = !canSave || count === 0;
      button.textContent = count
        ? 'حفظ واعتماد مواعيد التفريغ (' + count + ')'
        : 'حفظ واعتماد مواعيد التفريغ';
    }
    if (status) {
      status.textContent = count
        ? 'توجد ' + count + ' توصيات أو تعديلات على تواريخ التفريغ لم تُعتمد بعد.'
        : 'لا توجد توصيات غير معتمدة.';
      status.className = 'text-xs ' + (count ? 'font-bold text-amber-200' : 'text-slate-300');
    }
  }

  function renderGradingReleaseControls() {
    const bodies = ['grading-release-control-rows'].map(byId).filter(Boolean);
    if (!bodies.length) return;
    const rows = Array.isArray(state.gradingReleaseSchedule) ? state.gradingReleaseSchedule : [];
    if (!rows.length) {
      bodies.forEach(body => {
        body.innerHTML = '<tr><td colspan="6" class="edm-release-empty">لا توجد مواد في جدول الاختبارات الحالي.</td></tr>';
      });
      updateReleaseSaveAllButton();
      return;
    }
    const canEdit = canManage() && examCloudAccess?.isGeneralAdmin === true && !saving;
    const html = rows.map(row => {
      const storedValue = row.releaseDate || row.savedReleaseDate || '';
      const storedDate = storedValue ? dayKey(storedValue).replace(/\//g, '-') : '';
      const policyLocked = row.policyLocked === true;
      const canEditRow = canEdit && !policyLocked;
      const expectedReleaseDate = '';
      const minimumReleaseDate = '';
      const maximumReleaseDate = '';
      const releaseKey = String(row.key);
      const hasPendingDate = !policyLocked && pendingReleaseDateEdits.has(releaseKey);
      // Legacy saved dates can predate the full-three-workday rule. Show the
      // earliest valid date as an editable suggestion, but never save it implicitly.
      const releaseDateInput = hasPendingDate
        ? String(pendingReleaseDateEdits.get(String(row.key)) || '')
        : (row.status === 'invalid' && expectedReleaseDate
          ? expectedReleaseDate
          : (storedDate || ''));
      const tone = row.status === 'released' ? 'released' :
        (row.status === 'none' ? 'none' : (row.status === 'invalid' ? 'invalid' : 'pending'));
      const saveLabel = row.status === 'released' ? 'تحديث التفريغ' : 'تفريغ';
      const statusText = row.status === 'none'
        ? (row.statusLabel || 'لا تفريغ — حسب قرار المدير')
        : (hasPendingDate
          ? 'موعد معدل غير معتمد — راجع التاريخ ثم اعتمد هذا الصف'
          : (row.status === 'invalid'
            ? 'التاريخ المحفوظ (' + (storedDate || '—') + ') غير صالح؛ يجب على المدير اختيار تاريخ تقويمي صحيح.'
            : (row.statusLabel || '')));
      return '<tr data-edm-release-row="' + esc(row.key) + '">' +
        '<td><strong>' + esc(row.subjectLabel || row.examLabel || '—') + '</strong></td>' +
        '<td>' + esc(row.stageLabel || row.stageId || '—') + '</td>' +
        '<td class="edm-release-date-cell">' + esc(row.examDateLabel || row.examDate || '—') + '</td>' +
        '<td><input type="date" data-edm-release-date value="' + esc(releaseDateInput) + '"' +
          (minimumReleaseDate ? ' min="' + esc(minimumReleaseDate) + '"' : '') +
          (maximumReleaseDate ? ' max="' + esc(maximumReleaseDate) + '"' : '') +
          (canEditRow ? '' : ' disabled') + (policyLocked ? ' title="' + esc(row.policyReason || row.statusLabel || 'قرار ثابت') + '"' : '') +
          ' aria-label="تاريخ تفريغ ' + esc(row.subjectLabel || '') +
          ' للمرحلة ' + esc(row.stageLabel || '') + '">' +
          '<small class="edm-release-status ' + (hasPendingDate ? 'invalid' : tone) + '">' + esc(statusText) + '</small></td>' +
        '<td><div class="edm-release-actions">' +
          '<button type="button" data-edm-release-save="' + esc(row.key) + '"' + (canEditRow ? '' : ' disabled') +
            (policyLocked ? ' title="' + esc(row.policyReason || row.statusLabel || 'قرار ثابت') + '"' : '') +
            '>' + saveLabel + '</button>' +
          '<button type="button" data-edm-release-none="' + esc(row.key) + '"' + (canEditRow ? '' : ' disabled') +
            (policyLocked ? ' title="' + esc(row.policyReason || row.statusLabel || 'قرار ثابت') + '"' : '') +
            '>لا تفريغ</button>' +
        '</div></td>' +
        '<td class="edm-release-count">' + Number(row.teacherCount || 0) + ' معلم</td>' +
      '</tr>';
    }).join('');
    bodies.forEach(body => { body.innerHTML = html; });
    updateReleaseSaveAllButton();
  }

  function trackReleaseDateEdit(event) {
    const input = event.target.closest('input[data-edm-release-date]');
    if (!input) return;
    const rowElement = input.closest('tr[data-edm-release-row]');
    const key = String(rowElement?.dataset.edmReleaseRow || '');
    const row = (state.gradingReleaseSchedule || []).find(item => String(item.key) === key);
    if (!key || !row || row.policyLocked === true) return;
    const value = String(input.value || '');
    const savedValue = row.releaseDate ? dayKey(row.releaseDate).replace(/\//g, '-') : '';
    if (value === savedValue) pendingReleaseDateEdits.delete(key);
    else pendingReleaseDateEdits.set(key, value);
    const status = rowElement.querySelector('.edm-release-status');
    if (status) {
      status.textContent = pendingReleaseDateEdits.has(key)
        ? 'موعد مقترح أو معدل غير معتمد — راجع التاريخ ثم اعتمد جميع المواعيد أو هذا الصف'
        : (row.statusLabel || '');
      status.classList.toggle('invalid', pendingReleaseDateEdits.has(key));
    }
    updateReleaseSaveAllButton();
  }

  async function savePendingGradingReleaseDates() {
    if (!requireExamManageAccess() || examCloudAccess?.isGeneralAdmin !== true || saving) {
      showToast('اعتماد مواعيد التفريغ متاح لمدير النظام العام فقط.', 'warning');
      updateReleaseSaveAllButton();
      return;
    }
    if (!pendingReleaseDateEdits.size) {
      updateReleaseSaveAllButton();
      return;
    }
    const edits = [...pendingReleaseDateEdits.entries()];
    const decisions = {};
    for (const [key, rawValue] of edits) {
      const row = (state.gradingReleaseSchedule || []).find(item => String(item.key) === key);
      const date = String(rawValue || '').trim().replace(/-/g, '/');
      const validDate = /^\d{4}\/\d{2}\/\d{2}$/.test(date) &&
        (() => {
          const [year, month, day] = date.split('/').map(Number);
          const parsed = new Date(Date.UTC(year, month - 1, day));
          return parsed.getUTCFullYear() === year &&
            parsed.getUTCMonth() === month - 1 &&
            parsed.getUTCDate() === day;
        })();
      if (!row || row.policyLocked === true || !validDate) {
        setStatus('يحدد مدير النظام تاريخ التفريغ يدوياً؛ اختر تاريخاً تقويمياً صحيحاً.', 'bad');
        showToast('تعذر الاعتماد: أدخل تاريخاً تقويمياً صحيحاً يحدده مدير النظام.', 'warning');
        return;
      }
      decisions[key] = { status: 'release', date };
    }

    const previous = {
      gradingReleaseDecisions: { ...(state.gradingReleaseDecisions || {}) },
      distributionDirty: state.distributionDirty,
      lastOptimizationDiagnostics: state.lastOptimizationDiagnostics,
      pendingDistributionProposal: state.pendingDistributionProposal,
      auditLog: Array.isArray(state.auditLog) ? state.auditLog.slice() : state.auditLog
    };
    saving = true;
    updateReleaseSaveAllButton();
    try {
      state.gradingReleaseDecisions = {
        ...(state.gradingReleaseDecisions || {}),
        ...decisions
      };
      recomputeDerivedState();
      const localSaved = markDistributionDirty('حفظ واعتماد ' + edits.length + ' من مواعيد تفريغ المواد للتصحيح');
      if (localSaved !== true) {
        state.gradingReleaseDecisions = previous.gradingReleaseDecisions;
        state.distributionDirty = previous.distributionDirty;
        state.lastOptimizationDiagnostics = previous.lastOptimizationDiagnostics;
        state.pendingDistributionProposal = previous.pendingDistributionProposal;
        state.auditLog = previous.auditLog;
        recomputeDerivedState();
        const message = 'تعذر حفظ نسخة الاسترداد المحلية. أُلغيت تعديلات التفريغ ولم تُرسل إلى الخادم.';
        setStatus(message, 'bad');
        showToast(message, 'error');
        return;
      }
      const saved = await flushExamCloudSave();
      if (saved?.ok === true && !examCloudPendingPayload && !examCloudConflict) {
        edits.forEach(([key, value]) => {
          if (pendingReleaseDateEdits.get(key) === value) pendingReleaseDateEdits.delete(key);
        });
        setStatus('تم حفظ واعتماد مواعيد التفريغ المحددة سحابياً.', 'good');
        showToast('تم حفظ واعتماد مواعيد التفريغ المحددة.', 'success');
      } else {
        const message = examCloudConflict
          ? 'تعذر اعتماد التواريخ بسبب تعارض النسخة السحابية. بقيت التغييرات المحلية للمراجعة.'
          : (saved?.error || 'لم يصل تأكيد الحفظ السحابي؛ بقيت التواريخ معلّمة كتعديلات غير معتمدة.');
        setStatus(message, 'bad');
        showToast(message, 'error');
      }
    } catch (error) {
      const message = error?.message || 'تعذر حفظ مواعيد التفريغ.';
      setStatus(message, 'bad');
      showToast(message, 'error');
    } finally {
      saving = false;
      renderGradingReleaseControls();
      renderManager();
    }
  }
  function updateReleasePolicy(patch, description) {
    if (!requireExamManageAccess() || examCloudAccess?.isGeneralAdmin !== true) {
      showToast('تعديل سياسة موارد الصف الثاني عشر متاح لمدير النظام العام فقط.', 'warning');
      renderPolicySettings();
      return;
    }
    const next = {
      allowGrade12TeachersInCore: state.gradingReleasePolicy?.allowGrade12TeachersInCore === true,
      ...patch
    };
    if (JSON.stringify(next) === JSON.stringify(state.gradingReleasePolicy || {})) return;
    state.gradingReleasePolicy = next;
    recomputeDerivedState();
    markDistributionDirty(description);
    renderManager();
    setStatus('تم حفظ سياسة موارد الصف الثاني عشر.', 'warn');
  }

  async function saveGradingReleaseDecision(key, status, selectedDate) {
    if (!requireExamManageAccess() || examCloudAccess?.isGeneralAdmin !== true || saving) {
      showToast('تحديد تفريغ المواد متاح لمدير النظام فقط.', 'warning');
      renderGradingReleaseControls();
      return;
    }
    const row = (state.gradingReleaseSchedule || []).find(item => String(item.key) === String(key));
    if (!row) {
      showToast('تعذر العثور على مادة الاختبار. حدّث الشاشة ثم أعد المحاولة.', 'error');
      return;
    }
    if (row.policyLocked === true) {
      showToast('هذا التفريغ محكوم بسياسة ثابتة ولا يمكن تغييره يدوياً: ' + (row.policyReason || row.statusLabel || ''), 'warning');
      renderGradingReleaseControls();
      return;
    }
    let decision = null;
    if (status === 'release') {
      const date = String(selectedDate || '').trim().replace(/-/g, '/');
      const validDate = /^\d{4}\/\d{2}\/\d{2}$/.test(date) &&
        (() => {
          const [year, month, day] = date.split('/').map(Number);
          const parsed = new Date(Date.UTC(year, month - 1, day));
          return parsed.getUTCFullYear() === year &&
            parsed.getUTCMonth() === month - 1 &&
            parsed.getUTCDate() === day;
        })();
      if (!validDate) {
        showToast('حدد تاريخاً تقويمياً صحيحاً للتفريغ بنفسك.', 'warning');
        return;
      }
      decision = { status: 'release', date };
    } else if (status === 'none') {
      decision = { status: 'none' };
    } else {
      return;
    }

    const previousDecisionState = {
      gradingReleaseDecisions: { ...(state.gradingReleaseDecisions || {}) },
      distributionDirty: state.distributionDirty,
      lastOptimizationDiagnostics: state.lastOptimizationDiagnostics,
      pendingDistributionProposal: state.pendingDistributionProposal,
      auditLog: Array.isArray(state.auditLog) ? state.auditLog.slice() : state.auditLog
    };
    // StorageManager.save writes the newest local recovery snapshot immediately.
    // Keep this single-decision path out of the manager-wide network lock: if a
    // second date is selected while the first cloud write is in flight, the cloud
    // queue coalesces it and flushes it using the revision acknowledged by the
    // preceding write instead of rejecting the user's next edit.
    try {
      state.gradingReleaseDecisions = {
        ...(state.gradingReleaseDecisions || {}),
        [row.key]: decision
      };
      recomputeDerivedState();
      const localSaved = markDistributionDirty(status === 'release'
        ? 'تحديد تفريغ ' + row.subjectLabel + ' — ' + row.stageLabel + ' بتاريخ ' + selectedDate
        : 'اعتماد عدم تفريغ ' + row.subjectLabel + ' — ' + row.stageLabel);
      if (localSaved !== true) {
        state.gradingReleaseDecisions = previousDecisionState.gradingReleaseDecisions;
        state.distributionDirty = previousDecisionState.distributionDirty;
        state.lastOptimizationDiagnostics = previousDecisionState.lastOptimizationDiagnostics;
        state.pendingDistributionProposal = previousDecisionState.pendingDistributionProposal;
        state.auditLog = previousDecisionState.auditLog;
        recomputeDerivedState();
        const message = 'تعذر حفظ نسخة الاسترداد المحلية. أُلغي قرار التفريغ ولم يُرسل أي تغيير إلى الخادم.';
        setStatus(message, 'bad');
        showToast(message, 'error');
        return;
      }

      const saved = await flushExamCloudSave();
      if (saved?.ok === true && !examCloudPendingPayload && !examCloudConflict) {
        pendingReleaseDateEdits.delete(String(row.key));
        const message = status === 'release'
          ? 'تم حفظ تاريخ التفريغ سحابياً وتطبيقه على معلمي التخصص المعني في المرحلة المحددة فقط.'
          : 'تم حفظ قرار «لا تفريغ» سحابياً لهذه المادة والمرحلة.';
        setStatus(message, 'good');
        showToast('تم حفظ قرار التفريغ سحابياً.', 'success');
      } else {
        const message = examCloudConflict
          ? 'احتُفظ بالقرار محلياً، لكن توجد نسخة سحابية أحدث. حدّث البيانات قبل أي تعديل آخر.'
          : (saved?.error || 'احتُفظ بالقرار محلياً، لكن لم يصل تأكيد الحفظ السحابي. أعد المحاولة بعد مراجعة حالة المزامنة.');
        setStatus(message, 'bad');
        showToast(message, 'error');
      }
    } catch (error) {
      const message = error?.message || 'تعذر تأكيد حفظ قرار التفريغ سحابياً.';
      setStatus('احتُفظ بالقرار في النسخة المحلية للمراجعة، ولم يتأكد حفظه سحابياً: ' + message, 'bad');
      showToast(message, 'error');
    } finally {
      renderGradingReleaseControls();
      updateReleaseSaveAllButton();
      renderManager();
    }
  }
  function renderProposalNotice() {
    const panel = byId('edm-proposal-notice');
    if (!panel) return;
    const proposal = activeProposal();
    let approve = byId('edm-proposal-approve');
    let discard = byId('edm-proposal-discard');
    const run = byId('edm-auto-run');
    if (!proposal) {
      panel.classList.add('hidden');
      if (approve) approve.disabled = true;
      if (discard) discard.disabled = true;
      if (run) run.disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true || saving;
      return;
    }
    panel.classList.remove('hidden');
    const metrics = proposal.metrics || {};
    const releaseRows = proposal.releasePlan?.scheduleRows || [];
    const releaseHtml = releaseRows.map(row =>
      '<li><strong>' + esc(row.subjectLabel || row.groupLabel) + '</strong> — ' +
      esc(row.stageLabel || row.stageLabels?.join(' + ') || '') + ' — ' +
      esc(row.examDateLabel || '') + ' — ' + esc(row.releaseDateLabel || row.statusLabel || '') +
      '</li>'
    ).join('');
    panel.innerHTML =
      '<div class="edm-proposal-heading"><strong>مقترح توزيع — لم يُحفظ بعد</strong>' +
      '<span>' + esc(proposal.createdAt || '') + '</span></div>' +
      '<p>اللجان: ' + proposal.committees.length +
      ' • عدالة الساعات: ' + Number(metrics.hoursPct || 0) + '%' +
      ' • عدالة الأيام: ' + Number(metrics.daysPct || 0) + '%' +
      ' • عدالة الفترات: ' + Number(metrics.afternoonPct || 0) + '%' +
      ' • السلامة: ' + Number(metrics.safetyPct || 0) + '%' +
      '</p>' +
      '<details><summary>عرض خطة التفريغ المحسوبة من الجدول الحالي</summary><ul>' +
      (releaseHtml || '<li>لا توجد استحقاقات تفريغ حسب مواد الجدول الحالي.</li>') +
      '</ul></details>' +
      '<p class="edm-proposal-note">المعاينة لم تغيّر الجدول الرسمي أو التكليفات المحفوظة. الاعتماد والحفظ يتطلبان حساب مدير النظام العام.</p>' +
      '<div class="edm-proposal-actions"><button id="edm-proposal-approve" type="button">اعتماد المقترح وحفظه</button>' +
      '<button id="edm-proposal-discard" type="button">إلغاء المعاينة</button></div>';
    approve = byId('edm-proposal-approve');
    discard = byId('edm-proposal-discard');
    if (approve) {
      approve.disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true || saving;
    }
    if (discard) discard.disabled = saving;
    if (run) run.disabled = true;
  }

  function renderManager() {
    if (!root()) return;
    renderProposalNotice();
    renderPolicySettings();
    renderGradingReleaseControls();
    renderDates();
    if (activeDate) renderDetails(activeDate);
    const button = byId('edm-auto-run');
    if (button) button.disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true || saving || !!activeProposal();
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

  async function saveManualChange(uid, slot, selectedId, externalRecord = null) {
    if (activeProposal()) {
      setStatus('المعاينة الحالية للقراءة فقط. ألغِها قبل إجراء أي تعديل يدوي.', 'warn');
      return;
    }
    if (!requireExamManageAccess() || saving) return;
    const committee = records().find(item => item.uid === uid);
    if (!committee) {
      setStatus('تعذر العثور على اللجنة في الجدول الحالي.', 'bad');
      return;
    }
    if (!externalRecord && (committee[slot]?.id || '') === selectedId) return;
    const selected = externalRecord || (selectedId ? roster().find(item => item.id === selectedId) : null);
    if (slot === 'inv2' && getRequiredMonitorCount(committee) === 1 && (selectedId || externalRecord)) {
      setStatus('هذه اللجنة مضبوطة على مراقب واحد؛ لا يمكن إضافة مراقب ثانٍ.', 'bad');
      renderManager();
      return;
    }
    if (selectedId && !selected) {
      setStatus('لم نعثر على المعلم المحدد في دليل المراقبين.', 'bad');
      renderManager();
      return;
    }
    if (selected && selected.externalManual !== true) {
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

    target[slot] = selected ? (selected.externalManual === true ? { ...selected } : toTeacherAssignmentRecord(selected)) : null;
    // External names are committee-only records, never teacher-directory IDs.
    // Do not serialize them into the allocator's teacher lock map.
    const firstId = target.inv1 && target.inv1.externalManual !== true ? target.inv1.id : null;
    const secondId = target.inv2 && target.inv2.externalManual !== true ? target.inv2.id : null;
    if (firstId || secondId) state.lockedCommittees[uid] = { inv1Id: firstId || null, inv2Id: secondId || null };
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
      return !!saved?.inv1 && (getRequiredMonitorCount(item) === 1
        ? !saved.inv2
        : !!saved?.inv2 && saved.inv1.id !== saved.inv2.id);
    });
    const independentlyValid = state.lastValidation?.ok === true;
    const hasVacancies = state.lastValidation?.hasVacancies === true;

    state.lastOptimizationDiagnostics = null;
    if (independentlyValid) {
      // A partial but conflict-free plan is durable and printable. Missing second
      // seats remain an explicit completion status, not a dirty/reallocation gate.
      state.distributionDirty = false;
      state.distributionVersion = (state.distributionVersion || 0) + 1;
      state.lastDistributedAt = SecurityUtils.nowStamp();
      logAudit(hasVacancies ? 'حفظ توزيع أولي مع مقاعد شاغرة' : 'اعتماد توزيع يدوي',
        hasVacancies
          ? 'حُفظ التوزيع دون تعارض؛ بقيت مقاعد مراقب ثانٍ محددة للاستكمال اليدوي دون إعادة توزيع اللجان الأخرى.'
          : 'اكتملت مقاعد جميع اللجان واجتاز التوزيع اليدوي التحقق المستقل دون تشغيل خوارزمية التوزيع الآلي.');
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
      const localSaved = StorageManager.save();
      if (localSaved !== true) {
        throw new Error('تعذر حفظ نسخة الاسترداد المحلية. أُلغي التعديل اليدوي واستُعيدت الحالة السابقة.');
      }
      result = await flushExamCloudSave();
    } catch (error) {
      // A failed local recovery write must not leave a manual assignment
      // visible only in memory. Cloud failures remain recoverable in the
      // shared flush handler and therefore do not roll back a durable cache.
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
      if (currentSave === saveSequence) saving = false;
    }
    if (currentSave !== saveSequence) return;
    saving = false;
    if (result?.ok === true && !examCloudPendingPayload && !examCloudConflict) {
      recomputeDerivedState();
      renderAll();
      renderManager();
      const shortage = state.coreStandbyPlan?.shortages?.[0];
      const remainingVacancies = state.lastValidation?.missingSecondSeats || [];
      if (!state.distributionDirty && remainingVacancies.length) {
        const warning = 'حُفظ التعديل اليدوي دون إعادة توزيع بقية اللجان. بقي ' +
          remainingVacancies.length + ' لجنة تحتاج استكمال المراقب الثاني؛ الطباعة متاحة مع إظهار المقعد غير المستكمل.';
        setStatus(warning, 'warn');
        showToast(warning, 'warning');
      } else if (!state.distributionDirty && shortage) {
        const warning = 'تم اعتماد التوزيع اليدوي وحفظه سحابياً بعد اكتمال اللجان؛ بقي نقص احتياط ' +
          shortage.label + ' يوم ' + dateLabel(shortage.date) +
          '. النقص لا يلغي الاعتماد ولا يمنع استكمال مقاعد اللجان أو الطباعة.';
        setStatus(warning, 'warn');
        showToast('اعتمد التوزيع اليدوي وحُفظ سحابياً. تنبيه: نقص الاحتياط ظاهر للمراجعة ويمكن استكماله يدوياً.', 'warning');
      } else if (!state.distributionDirty) {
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
    if (!requireExamManageAccess() || saving) return;
    if (examCloudAccess?.isGeneralAdmin !== true) {
      const reason = 'احتساب المقترح واعتماده متاحان لمدير النظام العام فقط.';
      setStatus(reason, 'bad');
      showToast(reason, 'warning');
      return;
    }
    const button = byId('edm-auto-run');
    if (!button) return;
    button.disabled = true;
    button.textContent = 'جارٍ احتساب المقترح...';
    setStatus('يُحتسب التوزيع على كامل الفترة؛ لن يتم حفظه قبل اعتمادك الصريح.', 'busy');
    let result = null;
    try {
      // Paint the busy state before beginning any calculation.
      await new Promise(resolve => setTimeout(resolve, 0));
      result = await runDistribution(true);
    } catch (error) {
      console.error('Exam distribution calculation failed:', error);
      result = { ok: false, reason: error?.message || 'حدث خطأ غير متوقع أثناء احتساب التوزيع.' };
    } finally {
      button.textContent = 'احتساب توزيع مقترح';
      renderManager();
    }
    if (!result?.ok) {
      const reason = result?.reason || 'تعذر إنشاء مقترح صالح. لم يتم تغيير التوزيع المحفوظ.';
      setStatus(reason, 'bad');
      showToast(reason, 'error');
      return;
    }
    setStatus('اكتمل المقترح. راجع توزيع اللجان والاحتياط والتفريغ ثم اضغط اعتماد المقترح.', 'good');
    showToast('تم إنشاء المعاينة فقط؛ لم تُحفظ أي تكليفات.', 'success');
  }

  async function approveProposal() {
    if (!requireExamManageAccess() || saving) return;
    if (examCloudAccess?.isGeneralAdmin !== true) {
      showToast('الاعتماد متاح لمدير النظام العام فقط.', 'warning');
      return;
    }
    const proposal = activeProposal();
    if (!proposal) return;
    openConfirmModal(
      'اعتماد توزيع الاختبارات وحفظه',
      'سيتم حفظ ' + proposal.committees.length +
      ' لجنة مع مراقبيها والاحتياط الأساسي والإضافي بعد فحص التخصصات والتفريغ والعدالة. هل تؤكد الاعتماد؟',
      async () => {
        saving = true;
        renderManager();
        setStatus('جارٍ التحقق النهائي والاعتماد...', 'busy');
        let result = null;
        let approvalError = null;
        try {
          result = await approveExamDistributionProposal();
        } catch (error) {
          approvalError = error;
        } finally {
          saving = false;
          renderAll();
          renderManager();
        }
        if (approvalError) {
          const message = approvalError.message || 'تعذر اعتماد التوزيع بسبب خطأ غير متوقع.';
          setStatus(message, 'bad');
          showToast(message, 'error');
          return;
        }
        if (result?.ok && result.hasVacancies === true) {
          setStatus('حُفظ التوزيع الأولي. توجد ' + (result.vacancies?.length || 0) +
            ' لجنة تحتاج استكمال المراقب الثاني؛ لم تُغيّر تكليفات بقية اللجان.', 'warn');
        } else if (result?.ok) {
          setStatus('تم اعتماد التوزيع وحفظه سحابياً.', 'good');
        } else {
          setStatus(result?.reason || 'لم يكتمل الاعتماد السحابي.', 'bad');
        }
      }
    );
  }

  function discardProposal() {
    if (saving) return;
    state.pendingDistributionProposal = null;
    renderManager();
    setStatus('تم إلغاء المعاينة دون تغيير التوزيع المحفوظ.', 'neutral');
    showToast('أُلغي المقترح. لم تُحفظ أو تُحذف أي تكليفات.', 'info');
  }

  function bindEvents() {
    byId('tab-grading-release')?.addEventListener('input', trackReleaseDateEdit);
    byId('tab-grading-release')?.addEventListener('change', trackReleaseDateEdit);
    byId('tab-grading-release')?.addEventListener('click', event => {
      const saveAll = event.target.closest('#edm-release-save-all');
      if (saveAll) {
        event.preventDefault();
        savePendingGradingReleaseDates();
        return;
      }
      const releaseSave = event.target.closest('[data-edm-release-save]');
      if (releaseSave) {
        event.preventDefault();
        const key = String(releaseSave.dataset.edmReleaseSave || '');
        const input = releaseSave.closest('tr')?.querySelector('[data-edm-release-date]');
        saveGradingReleaseDecision(key, 'release', String(input?.value || '').replace(/-/g, '/'));
        return;
      }
      const releaseNone = event.target.closest('[data-edm-release-none]');
      if (releaseNone) {
        event.preventDefault();
        saveGradingReleaseDecision(String(releaseNone.dataset.edmReleaseNone || ''), 'none');
      }
    });
    byId('edm-close')?.addEventListener('click', closeManager);
    byId('edm-back-dates')?.addEventListener('click', showDates);
    byId('edm-auto-run')?.addEventListener('click', runAutoAllocation);
    root()?.addEventListener('click', event => {
      const standbySave = event.target.closest('[data-edm-standby-save]');
      if (standbySave) {
        event.preventDefault();
        const period = standbySave.closest('[data-edm-standby-period]');
        const selectedIds = [...(period?.querySelectorAll('[data-edm-standby-teacher]:checked') || [])]
          .map(input => String(input.value || ''));
        saveStandbyManualAssignment(
          dayKey(standbySave.dataset.edmDate),
          String(standbySave.dataset.edmStandbyKey || ''),
          selectedIds
        );
        return;
      }
      const externalAction = event.target.closest('[data-edm-external-add], [data-edm-external-edit], [data-edm-external-remove]');
      if (externalAction) {
        event.preventDefault();
        if (!requireExamManageAccess() || saving || activeProposal()) return;
        const uid = String(externalAction.dataset.edmUid || '');
        const slot = String(externalAction.dataset.edmSlot || 'inv2');
        const committee = records().find(item => String(item.uid) === uid);
        if (!committee || slot !== 'inv2') return;
        if (externalAction.hasAttribute('data-edm-external-remove')) {
          saveManualChange(uid, slot, '');
          return;
        }
        const existing = committee[slot]?.externalManual === true ? committee[slot] : null;
        const entered = window.prompt(existing ? 'عدّل اسم المراقب الخارجي:' : 'أدخل اسم الموظف أو المراقب الخارجي: ', existing?.name || '');
        if (entered == null) return;
        const name = String(entered).trim();
        if (!name || name.length > 160) {
          showToast('أدخل اسماً صحيحاً لا يتجاوز 160 حرفاً.', 'warning');
          return;
        }
        const manual = externalMonitorRecord(name, committee, slot, existing?.id);
        saveManualChange(uid, slot, manual.id, manual);
        return;
      }
      const releaseSave = event.target.closest('[data-edm-release-save]');
      if (releaseSave) {
        event.preventDefault();
        const key = String(releaseSave.dataset.edmReleaseSave || '');
        const input = releaseSave.closest('tr')?.querySelector('[data-edm-release-date]');
        const date = String(input?.value || '').replace(/-/g, '/');
        saveGradingReleaseDecision(key, 'release', date);
        return;
      }
      const releaseNone = event.target.closest('[data-edm-release-none]');
      if (releaseNone) {
        event.preventDefault();
        saveGradingReleaseDecision(String(releaseNone.dataset.edmReleaseNone || ''), 'none');
        return;
      }
      if (event.target.closest('#edm-proposal-approve')) {
        event.preventDefault();
        approveProposal();
        return;
      }
      if (event.target.closest('#edm-proposal-discard')) {
        event.preventDefault();
        discardProposal();
        return;
      }
    });
    byId('edm-floor-monitor-list')?.addEventListener('change', event => {
      const select = event.target.closest('select[data-edm-floor-monitor-add]');
      if (!select || !select.value) return;
      saveFloorMonitorAssignment(
        dayKey(select.dataset.date),
        String(select.dataset.periodId || ''),
        String(select.value),
        false
      );
    });
    byId('edm-floor-monitor-list')?.addEventListener('click', event => {
      const button = event.target.closest('[data-edm-floor-monitor-remove]');
      if (!button || button.disabled) return;
      saveFloorMonitorAssignment(
        dayKey(button.dataset.date),
        String(button.dataset.periodId || ''),
        String(button.dataset.edmFloorMonitorRemove || ''),
        true
      );
    });
    byId('edm-seat-policy-list')?.addEventListener('change', event => {
      const select = event.target.closest('select[data-edm-seat-count]');
      if (!select) return;
      const stageId = String(select.dataset.edmStageId || '');
      const date = dayKey(select.dataset.edmDate);
      const count = Number(select.value);
      const key = getMonitorSeatPolicyKey(stageId, date);
      const previous = Number(state.monitorCountByStageDate?.[key]) === 1 ? 1 : 2;
      const occupiedSecondSeats = (state.assignments || []).filter(item =>
        String(item.stageId || item.grade || '') === stageId &&
        dayKey(item.date) === date && !!item.inv2
      );
      if (count === 1 && previous !== 1 && occupiedSecondSeats.length) {
        renderDetails(activeDate);
        openConfirmModal(
          'اعتماد لجنة بمراقب واحد',
          'سيتم تغيير إعداد ' + stageId + ' ليوم ' + date + ' إلى مراقب واحد لكل لجنة. ستُزال ' +
          occupiedSecondSeats.length + ' تكليفات للمراقب الثاني من هذا اليوم والمرحلة، ويصبح أصحابها متاحين للتوزيع في الأيام الأخرى. هل تعتمد التغيير؟',
          () => { saveMonitorSeatPolicy(stageId, date, count); }
        );
        return;
      }
      saveMonitorSeatPolicy(stageId, date, count);
    });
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

  window.openExamDistributionManager = openManager;
  window.refreshExamDistributionManager = renderManager;
  window.refreshExamGradingReleaseControls = renderGradingReleaseControls;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEvents, { once: true });
  else bindEvents();
})();
