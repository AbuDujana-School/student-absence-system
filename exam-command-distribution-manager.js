(() => {
  'use strict';
  const rootId = 'exam-distribution-manager';
  let activeDate = '';
  let saving = false;
  let saveSequence = 0;
  let managerView = 'home';
  const pendingReleaseDateEdits = new Map();
  const byId = id => document.getElementById(id);
  const root = () => byId(rootId);
  const canManage = () => examCloudAccess?.canManage === true &&
    !EXAM_COMMITTEES_VIEWER_MODE && !examCloudConflict &&
    ['new', 'edit'].includes(window.ExamDistributionWorkspace?.activeMode);
  const hasEditableExamWorkspace = () =>
    ['new', 'edit'].includes(window.ExamDistributionWorkspace?.activeMode);
  async function requireDraftEditWorkspaceAccess() {
    // The ordinary manager guard also requires an already-open workspace.
    // This entry point must be able to create that workspace from the approved
    // view, so check the administrator capability directly before switching.
    const canOpenOfficialEditWorkspace =
      examCloudAccess?.canManage === true &&
      examCloudAccess?.isGeneralAdmin === true &&
      !EXAM_COMMITTEES_VIEWER_MODE && !examCloudConflict;
    if (!canOpenOfficialEditWorkspace) {
      showToast('تعديل بيانات المراقبة والتفريغ متاح لمدير النظام العام فقط.', 'warning');
      return false;
    }
    if (saving || activeProposal()) {
      showToast('يتعذر تعديل بيانات المراقبة أو التفريغ أثناء الحفظ أو وجود مقترح توزيع مفتوح.', 'warning');
      return false;
    }
    // Opening Floor Monitor Management from the approved view creates/resumes
    // an isolated official-edit draft. It never runs an allocation algorithm
    // and its changes remain non-official until the administrator approves.
    if (!hasEditableExamWorkspace()) {
      const workspace = window.ExamDistributionWorkspace;
      const opened = typeof workspace?.switchTo === 'function'
        ? await workspace.switchTo('edit')
        : false;
      if (!opened || !hasEditableExamWorkspace()) {
        showToast('تعذر فتح مسودة تعديل مستقلة؛ لم تتغير السجلات الرسمية.', 'error');
        return false;
      }
    }
    return true;
  }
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
  function hasTeacherDayException(teacher, date) {
    const keyDate = dayKey(date);
    if (!teacher || !keyDate) return false;
    const excluded = Array.isArray(teacher.excludedDates) &&
      teacher.excludedDates.some(value => dayKey(value) === keyDate);
    const validated = typeof ConstraintValidator !== 'undefined' &&
      typeof ConstraintValidator.isExcused === 'function' &&
      ConstraintValidator.isExcused(teacher, keyDate);
    return !!(excluded || validated);
  }
  function hasTeacherCorrectionRelease(teacher, date, preferredMap) {
    if (typeof ConstraintValidator === 'undefined' ||
        typeof ConstraintValidator.isGradingReleaseDay !== 'function') return false;
    const maps = [preferredMap, activeProposal()?.releaseMap, state.coreReleaseMap, state.releaseMap]
      .filter(map => map && typeof map === 'object');
    return maps.some(map => ConstraintValidator.isGradingReleaseDay(teacher, dayKey(date), map));
  }
  const canEditGradingRelease = () =>
    examCloudAccess?.canManage === true &&
    examCloudAccess?.isGeneralAdmin === true &&
    !EXAM_COMMITTEES_VIEWER_MODE && !examCloudConflict &&
    !saving && !activeProposal();
  // A correction-release choice is a draft input, not a committee allocation
  // change. Persist it through the active workspace without invalidating the
  // approved distribution (distributionDirty is reserved for changes to the
  // schedule, teacher directory, or structural allocation constraints).
  function saveCorrectionReleaseDraft(reason) {
    if (!hasEditableExamWorkspace()) return false;
    if (reason) logAudit('تعديل مسودة تفريغ التصحيح', reason);
    return StorageManager.save() === true;
  }
  const freshDistributionWorkspaceActive = () =>
    window.ExamDistributionWorkspace?.activeMode === 'new';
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

  function daySummary(date, all) {
    const list = orderedRecords(date, all || records());
    const requiredSeats = list.reduce((total, committee) => total + getRequiredMonitorCount(committee), 0);
    const assignedSeats = list.reduce((n, committee) => n + Number(!!committee.inv1) + Number(!!committee.inv2), 0);
    const missingSeats = Math.max(0, requiredSeats - assignedSeats);
    const dayValidation = ConstraintValidator.validateSchedule(
      list, activeProposal()?.releaseMap || state.coreReleaseMap || {}, { enforceCoreScope: true }
    );
    const violations = Array.isArray(dayValidation?.violations) ? dayValidation.violations : [];
    const dirty = !activeProposal() && state.distributionDirty === true;
    const releasePlanOk = activeProposal()
      ? activeProposal().releasePlan?.ok === true
      : state.coreGradingReleasePlanOk !== false;
    const complete = !dirty && releasePlanOk && !missingSeats && violations.length === 0;
    return { date, list, day: list[0]?.day || '', requiredSeats, assignedSeats, missingSeats, violations, dirty, releasePlanOk, complete };
  }

  function setStatus(message, tone) {
    const node = byId('edm-save-status');
    if (!node) return;
    node.textContent = message;
    node.dataset.tone = tone || 'neutral';
  }

  function renderGlobalFloorMonitorOrphans() {
    const target = byId('edm-floor-monitor-orphans-global');
    if (!target) return;
    const activePeriodKeys = new Set(getExamPeriodGroups(getActiveCommittees()).map(group =>
      dayKey(group.date) + '|' + String(group.periodId || String(group.key || '').split('|').slice(1).join('|'))
    ));
    const assignments = Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [];
    const floorRoster = [
      ...(state.teachers?.omani || []),
      ...(state.teachers?.expat || [])
    ].filter(teacher => teacher && teacher.id);
    const rosterIds = new Set(floorRoster.map(teacher => String(teacher.id)));
    const orphans = assignments.filter(item => !item.manualOnly && (
      !activePeriodKeys.has(dayKey(item.date) + '|' + String(item.periodId || '')) ||
      !rosterIds.has(String(item.teacherId || ''))
    ));
    target.classList.toggle('hidden', !orphans.length);
    if (!orphans.length) {
      target.innerHTML = '';
      return;
    }
    const newDistributionDraft = window.ExamDistributionWorkspace?.activeMode === 'new';
    const disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true ||
      !!activeProposal() || saving || newDistributionDraft;
    const orphanGuidance = newDistributionDraft
      ? 'هذه السجلات جزء من مسودة «توزيع جديد» وليست من السجل الرسمي المستقل. تُعرض للمراجعة فقط هنا، ولا يمكن حذفها من السجل الرسمي أو اعتماد المسودة بما يطمس سجلاً مستقلاً.'
      : 'تظهر هنا السجلات التي لم تعد فترتها نشطة أو التي لا يرتبط معرّفها بمعلم موجود في الدليل. تبقى محفوظة ولا تمنع التوزيع، ولن يحذفها النظام تلقائياً. راجع كل سجل وأزله يدوياً بعد التأكد من عدم الحاجة إليه.';
    target.innerHTML = '<div class="edm-floor-monitor-orphans-head"><strong>مراجعة سجلات مراقب الدور التي تحتاج إجراءً</strong>' +
      '<span>' + orphans.length + ' سجل محفوظ</span></div>' +
      '<p class="edm-policy-hint">' + esc(orphanGuidance) + '</p>' +
      orphans.map(item => {
        const teacher = floorRoster.find(record => String(record.id) === String(item.teacherId));
        const reason = !teacher ? 'المعلم غير موجود في دليل المعلمين' : 'الفترة غير موجودة في الجدول النشط';
        return '<div class="edm-floor-monitor-chip edm-floor-monitor-orphan"><span><strong>' +
          esc(teacher?.name || 'معلم غير موجود في الدليل') + '</strong><small>التاريخ: ' +
          esc(dateLabel(dayKey(item.date))) + ' — الفترة: ' + esc(item.periodId || 'غير محددة') +
          ' — ' + esc(reason) + '</small></span>' +
          '<button type="button" data-edm-floor-monitor-remove="' + esc(item.teacherId) +
          '" data-date="' + esc(item.date) + '" data-period-id="' + esc(item.periodId || '') + '"' +
          (disabled ? ' disabled' : '') + '>إزالة السجل القديم</button></div>';
      }).join('');
  }

  function renderDates() {
    renderGlobalFloorMonitorOrphans();
    const source = records();
    const dates = [...new Set(source.map(item => dayKey(item.date)).filter(Boolean))].sort();
    const cards = byId('edm-date-list'), stats = byId('edm-period-summary');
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
    const teacherCount = (state.teachers?.omani?.length || 0) + (state.teachers?.expat?.length || 0);
    const completionPct = required ? Math.round((filled / required) * 100) : 0;
    stats.innerHTML =
      '<div class="edm-kpi"><strong>' + days.length + '</strong><span>أيام الاختبارات</span></div>' +
      '<div class="edm-kpi"><strong>' + complete + '</strong><span>أيام مكتملة</span></div>' +
      '<div class="edm-kpi"><strong>' + (days.length - complete) + '</strong><span>أيام غير مكتملة</span></div>' +
      '<div class="edm-kpi"><strong>' + committees + '</strong><span>إجمالي اللجان</span></div>' +
      '<div class="edm-kpi"><strong>' + filled + '/' + required + '</strong><span>مقاعد المراقبة</span></div>' +
      '<div class="edm-kpi"><strong>' + completionPct + '%</strong><span>نسبة اكتمال المقاعد</span></div>' +
      '<div class="edm-kpi"><strong>' + teacherCount + '</strong><span>المعلمون في الدليل</span></div>';
    const vacancies = source.filter(item => {
      const requiredCount = getRequiredMonitorCount(item);
      return !item.inv1 || (requiredCount === 2 && !item.inv2);
    }).sort((a, b) => dayKey(a.date).localeCompare(dayKey(b.date), 'en') ||
      String(a.committeeLabel || '').localeCompare(String(b.committeeLabel || ''), 'ar'));
    const vacancyRows = vacancies.map(item => {
      const date = dayKey(item.date);
      const summary = daySummary(date, source);
      const missingSeat = !item.inv1 ? 'المراقب الأول' : 'المراقب الثاني';
      const dayLabel = (summary.day ? summary.day + ' • ' : '') + dateLabel(date);
      const examLabel = String(item.subject || 'اختبار غير محدد');
      const committeeLabel = String(item.committeeLabel || ('لجنة ' + committeeCode(item)));
      return '<article class="edm-vacancy-row">' +
        '<div class="edm-vacancy-main"><strong>' + esc(committeeLabel) + '</strong>' +
        '<span>' + esc(dayLabel) + '</span><span>الاختبار: ' + esc(examLabel) + '</span>' +
        '<small>المقعد الناقص: ' + esc(missingSeat) + '</small></div>' +
        '<button type="button" class="edm-vacancy-open" data-edm-vacancy-open="true" data-edm-vacancy-date="' +
        esc(date) + '" data-edm-uid="' + esc(item.uid) + '">الوصول إلى اللجنة وتعديلها</button></article>';
    }).join('');
    const vacancyPanel = vacancies.length
      ? '<section class="edm-vacancy-panel" aria-label="اللجان ذات المقاعد الشاغرة">' +
        '<div class="edm-vacancy-heading"><strong>المقاعد الشاغرة</strong><span>' +
        vacancies.length + ' لجنة تحتاج إلى استكمال</span></div>' + vacancyRows + '</section>'
      : '';
    cards.innerHTML = vacancyPanel + days.map(item => {
      const label = (item.day ? item.day + ' • ' : '') + dateLabel(item.date);
      const text = item.dirty ? 'بحاجة إلى إعادة اعتماد' : !item.complete ? 'غير مكتمل' : 'مكتمل';
      const badge = item.complete ? 'edm-pill-good' : 'edm-pill-warn';
      const progress = item.requiredSeats ? Math.round(item.assignedSeats / item.requiredSeats * 100) : 0;
      return '<button type="button" class="edm-date-card" data-edm-date="' + esc(item.date) + '">' +
        '<span class="edm-date-card-top"><strong>' + esc(label) + '</strong><span class="edm-pill ' + badge + '">' + text + '</span></span>' +
        '<span class="edm-date-card-metrics"><b>' + item.list.length + '</b> لجنة <i>•</i> <b>' + item.assignedSeats + '/' + item.requiredSeats + '</b> مقعد مراقبة</span>' +
        '<span class="edm-date-card-progress"><span style="width:' + progress + '%"></span></span>' +
        '<span class="edm-date-card-bottom"><span>شاغر: ' + item.missingSeats + '</span><span>مراقبو الدور: يدوي</span></span></button>';
    }).join('');
  }

  function statsMap() {
    const stats = activeProposal()?.teacherStats || state.coreTeacherStats || [];
    return new Map(stats.map(item => [item.id, item]));
  }
  function monitorDays(id, stats) {
    const days = stats.get(id)?.daysSet;
    return days instanceof Set ? days.size : Array.isArray(days) ? new Set(days).size : 0;
  }
  function monitorHours(id, stats) {
    const hours = Number(stats.get(id)?.hours);
    if (!Number.isFinite(hours) || hours <= 0) return '0';
    return hours.toFixed(1).replace(/\\.0$/, '');
  }
  function monitorWorkload(id, stats) {
    return monitorDays(id, stats) + ' أيام • ' + monitorHours(id, stats) + ' ساعة';
  }
  function committeeCode(item) {
    try { return examClassCode(item.grade, item.committeeNum); }
    catch (_) { return String(item.grade || '') + '/' + String(item.committeeNum || ''); }
  }
  function canUseAdminPageDutyExceptions() {
    return examCloudAccess?.canManage === true &&
      examCloudAccess?.isGeneralAdmin === true &&
      (!EXAM_COMMITTEES_VIEWER_MODE ||
        (typeof isExamDailySignaturePreviewApproval === 'function' && isExamDailySignaturePreviewApproval())) &&
      !examCloudConflict && !activeProposal() &&
      window.ExamDistributionWorkspace?.activeMode === 'edit';
  }
  function isGrade12DutyCommittee(item) {
    return String(item?.stageId || '') === 'grade12' ||
      /ثاني\s*عشر|الصف\s*الثاني\s*عشر/.test(String(item?.grade || ''));
  }
  function periodGroupsForDate(date, source) {
    const rows = (Array.isArray(source) ? source : records()).filter(item =>
      dayKey(item.date) === dayKey(date)
    );
    return (typeof getExamPeriodGroups === 'function' ? getExamPeriodGroups(rows) : [])
      .slice().sort((a,b) => Number(a.startMin || 0) - Number(b.startMin || 0));
  }
  function periodGroupId(group) {
    return String(group?.periodId || String(group?.key || '').split('|').slice(1).join('|'));
  }
  function committeePeriodOrdinal(committee, source) {
    if (!committee) return 0;
    const key = String(committee.periodId || getExamPeriodId(committee) || '');
    if (!key) return 0;
    const groups = periodGroupsForDate(committee.date, source);
    const index = groups.findIndex(group => periodGroupId(group) === key);
    return index < 0 ? 0 : index + 1;
  }
  function dutyIntervalsDoNotOverlap(first, second) {
    const firstStart = Number(first?.startMin), firstEnd = Number(first?.endMin);
    const secondStart = Number(second?.startMin), secondEnd = Number(second?.endMin);
    return Number.isFinite(firstStart) && Number.isFinite(firstEnd) && firstEnd > firstStart &&
      Number.isFinite(secondStart) && Number.isFinite(secondEnd) && secondEnd > secondStart &&
      (firstEnd <= secondStart || secondEnd <= firstStart);
  }
  function pageSupportPairGroups(date, source) {
    const groups = periodGroupsForDate(date, source);
    if (groups.length < 2) return null;
    const first = groups[0], second = groups[1];
    if (!periodGroupId(first) || !periodGroupId(second) ||
        !dutyIntervalsDoNotOverlap(first, second)) return null;
    return { first, second };
  }
  function isFirstPeriodSupportPair(teacherId, committee, kind) {
    if (!canUseAdminPageDutyExceptions() || !committee || isGrade12DutyCommittee(committee) ||
        committeePeriodOrdinal(committee) !== 2) return false;
    const groups = periodGroupsForDate(committee.date);
    if (groups.length < 2 || !dutyIntervalsDoNotOverlap(groups[0], groups[1])) return false;
    const id = String(teacherId || '');
    if (!id) return false;
    const date = dayKey(committee.date);
    const firstPeriodId = periodGroupId(groups[0]);
    const secondPeriodId = periodGroupId(groups[1]);
    const ledgers = getOfficialIndependentLedgerSnapshot();
    const floorRows = (ledgers.floorMonitorAssignments || []).filter(item =>
      dayKey(item.date) === date && String(item.teacherId || '') === id
    );
    const reserveRows = (ledgers.reserveTeacherAssignments || []).filter(item =>
      dayKey(item.date) === date && item.manualOnly !== true && String(item.teacherId || '') === id
    );
    const specialDuty = (window.ExamSpecialCommittee?.getActiveRecords?.() || []).some(item =>
      dayKey(item.date) === date &&
      [item.inv1?.id,item.inv2?.id,item.inv1Id,item.inv2Id].some(value => String(value || '') === id)
    );
    const committeeRows = records().filter(item => dayKey(item.date) === date &&
      [item.inv1?.id,item.inv2?.id].some(value => String(value || '') === id));
    // A pair may be evaluated while creating the second-period seat (zero
    // committee rows) or while revalidating that already-saved seat (one row
    // whose UID is the exact committee being edited). Never permit a second
    // committee assignment or a different committee to reuse this exception.
    if (specialDuty || committeeRows.length > 1 ||
        (committeeRows.length === 1 && String(committeeRows[0].uid || '') !== String(committee.uid || ''))) {
      return false;
    }
    if (kind === 'floor') {
      return floorRows.length === 1 && String(floorRows[0].periodId || '') === firstPeriodId &&
        reserveRows.length === 0 && String(committee.periodId || getExamPeriodId(committee) || '') === secondPeriodId;
    }
    if (kind === 'reserve') {
      return reserveRows.length === 1 && String(reserveRows[0].periodId || '') === firstPeriodId &&
        floorRows.length === 0 && String(committee.periodId || getExamPeriodId(committee) || '') === secondPeriodId;
    }
    return false;
  }
  function canUseSecondPeriodCorrectionOverride(teacher, committee) {
    if (!canUseAdminPageDutyExceptions() || !teacher?.id || !committee ||
        isGrade12DutyCommittee(committee) || committeePeriodOrdinal(committee) !== 2) return false;
    const date = dayKey(committee.date), id = String(teacher.id);
    if (!pageSupportPairGroups(date)) return false;
    const hasOtherCommittee = records().some(item => dayKey(item.date) === date &&
      item.uid !== committee.uid && [item.inv1?.id,item.inv2?.id].some(value => String(value || '') === id));
    const ledgers = getOfficialIndependentLedgerSnapshot();
    const hasFloorOrReserve = (ledgers.floorMonitorAssignments || []).some(item =>
      dayKey(item.date) === date && String(item.teacherId || '') === id) ||
      (ledgers.reserveTeacherAssignments || []).some(item =>
        dayKey(item.date) === date && String(item.teacherId || '') === id);
    const hasSpecial = (window.ExamSpecialCommittee?.getActiveRecords?.() || []).some(item =>
      dayKey(item.date) === date &&
      [item.inv1?.id,item.inv2?.id,item.inv1Id,item.inv2Id].some(value => String(value || '') === id));
    return !hasOtherCommittee && !hasFloorOrReserve && !hasSpecial;
  }
  function canUseTwoPeriodCommitteeException(teacher, committee, source) {
    if (!canUseAdminPageDutyExceptions() || !teacher?.id || !committee ||
        isGrade12DutyCommittee(committee)) return false;
    const rows = Array.isArray(source) ? source : records();
    const existing = rows.filter(item => dayKey(item.date) === dayKey(committee.date) &&
      item.uid !== committee.uid &&
      [item.inv1?.id,item.inv2?.id].some(value => String(value || '') === String(teacher.id)));
    if (existing.length !== 1 || isGrade12DutyCommittee(existing[0])) return false;
    const ordinals = [committeePeriodOrdinal(existing[0], rows), committeePeriodOrdinal(committee, rows)].sort();
    if (ordinals[0] !== 1 || ordinals[1] !== 2 ||
        !dutyIntervalsDoNotOverlap(existing[0], committee)) return false;
    const ledgers = getOfficialIndependentLedgerSnapshot();
    const id = String(teacher.id), date = dayKey(committee.date);
    const supportDutyExists = (ledgers.floorMonitorAssignments || []).some(item =>
      dayKey(item.date) === date && String(item.teacherId || '') === id) ||
      (ledgers.reserveTeacherAssignments || []).some(item =>
        dayKey(item.date) === date && String(item.teacherId || '') === id);
    const hasSpecial = (window.ExamSpecialCommittee?.getActiveRecords?.() || []).some(item =>
      dayKey(item.date) === date &&
      [item.inv1?.id,item.inv2?.id,item.inv1Id,item.inv2Id].some(value => String(value || '') === id));
    return !supportDutyExists && !hasSpecial;
  }
  function candidateError(teacher, committee, slot, floorDutyChecker) {
    if (!teacher?.id) return 'اختر معلماً صالحاً.';
    const other = slot === 'inv1' ? committee.inv2 : committee.inv1;
    if (other?.id === teacher.id) return 'لا يجوز إسناد المعلم نفسه للمقعدين في اللجنة.';
    const occupied = records().find(item => item.uid !== committee.uid && dayKey(item.date) === dayKey(committee.date) &&
      (item.inv1?.id === teacher.id || item.inv2?.id === teacher.id));
    if (occupied && !canUseTwoPeriodCommitteeException(teacher, committee)) {
      return 'المعلم مكلف بالفعل في ' + (occupied.committeeLabel || 'لجنة أخرى') + ' في اليوم نفسه.';
    }
    if (!teacherCanMonitorExamStage(teacher, committee.stageId || committee.grade)) return 'بيانات المعلم غير موجودة في دليل المدرسة.';
    const requiredNationality = getRequiredMonitorNationality(committee);
    if (requiredNationality && (teacher.nat !== requiredNationality || teacher.nationalityNeedsReview === true)) {
      return 'إعداد هذه اللجنة يتطلب مراقباً واحداً من فئة ' + requiredNationality + '.';
    }
    if (isTeacherAssignedToGrade12OnDateForTeacher(teacher, committee.date, String(committee.uid || ''))) {
      return 'المعلم مخصص للثاني عشر أو مكلف في لجنة للثاني عشر في اليوم نفسه.';
    }
    if (ConstraintValidator.isExcused(teacher, committee.date)) return 'المعلم لديه عذر أو استثناء في هذا اليوم.';
    if (ConstraintValidator.isSubjectConflict(teacher, committee)) return 'تخصص المعلم يتعارض مع مادة الاختبار.';
    if (ConstraintValidator.isGradingReleaseDay(teacher, committee.date, activeProposal()?.releaseMap || state.coreReleaseMap || {}) &&
        !canUseSecondPeriodCorrectionOverride(teacher, committee)) return 'هذا يوم تصحيح مادة المعلم.';
    if (isTeacherAssignedToSpecialCommitteeOnDate(teacher.id, committee.date, committee)) return 'المعلم مكلف باللجنة الخاصة في اليوم نفسه.';
    if ((floorDutyChecker || ConstraintValidator.createFloorMonitorConflictChecker(getActiveCommittees()))(teacher, committee) &&
        !isFirstPeriodSupportPair(teacher.id, committee, 'floor')) {
      return 'لدى المعلم تكليف مراقب دور في اليوم نفسه؛ لا يُسمح إلا باستثناء الفترة الأولى مع لجنة الفترة الثانية في تعديل مدير النظام.';
    }
    const reserveRows = (getOfficialIndependentLedgerSnapshot().reserveTeacherAssignments || []).filter(item =>
      dayKey(item.date) === dayKey(committee.date) && item.manualOnly !== true &&
      String(item.teacherId || '') === String(teacher.id));
    if (reserveRows.length && !isFirstPeriodSupportPair(teacher.id, committee, 'reserve')) {
      return 'المعلم مكلف بالاحتياط في اليوم نفسه؛ لا يُسمح إلا باستثناء الفترة الأولى مع لجنة الفترة الثانية في تعديل مدير النظام.';
    }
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
      const actions = canUseAdminPageDutyExceptions()
        ? '<button type="button" class="edm-external-action" data-edm-external-edit="true" data-edm-uid="' + esc(committee.uid) +
          '" data-edm-slot="' + slot + '">تعديل الاسم</button> ' +
          '<button type="button" class="edm-external-action" data-edm-external-remove="true" data-edm-uid="' + esc(committee.uid) +
          '" data-edm-slot="' + slot + '">حذف</button>'
        : '';
      return '<span class="edm-proposal-monitor">' + esc(current.name) +
        '<small>تكليف خارجي — لا يدخل في إحصاءات المعلمين</small>' + actions + '</span>';
    }
    const directory = roster();
    const floorDutyChecker = ConstraintValidator.createFloorMonitorConflictChecker(getActiveCommittees());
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
      (!current && !disabled && canUseAdminPageDutyExceptions()
        ? ' <button type="button" class="edm-external-action" data-edm-external-add="true" data-edm-uid="' +
          esc(committee.uid) + '" data-edm-slot="' + slot + '">إدخال اسم يدوي</button>'
        : '') +
      (slot === 'inv2' && exclusions.length
        ? '<details class="edm-candidate-exclusions"><summary>أسباب عدم أهلية ' + exclusions.length + ' مرشحاً</summary><ul>' +
          exclusions.slice(0, 80).map(entry => '<li>' + esc(entry.item.name || 'اسم غير متاح') + ': ' +
            esc(entry.reason) + '</li>').join('') + '</ul></details>'
        : '');
  }
  function renderCommitteeSeatOverrideAction(committee) {
    if (!canUseAdminPageDutyExceptions() || !canManage()) return '';
    const hasSingleOverride = Number(committee?.dashboardManualOverride?.requiredMonitorCount) === 1;
    if (hasSingleOverride) {
      return '<button type="button" class="edm-seat-override-action" data-edm-seat-count="default" data-edm-uid="' +
        esc(committee.uid) + '">استعادة عدد المراقبين الافتراضي</button>';
    }
    if (getRequiredMonitorCount(committee) === 2) {
      return '<button type="button" class="edm-seat-override-action" data-edm-seat-count="1" data-edm-uid="' +
        esc(committee.uid) + '">اعتماد مراقب واحد لهذه اللجنة</button>';
    }
    return '';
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

  function renderSeatPolicies(date, list) {
    const target = byId('edm-seat-policy-list');
    if (!target) return;
    // Every stage uses the same persisted per-date seat policy. Missing keys resolve
    // to one monitor for Grade 9 and two for the other stages.
    const configurableStages = new Map();
    (list || []).forEach(committee => {
      const stageId = String(committee.stageId || committee.grade || '');
      if (!['grade9', 'grade10', 'grade11', 'grade12'].includes(stageId) || configurableStages.has(stageId)) return;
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
    '<p class="edm-policy-hint">يحدد مدير النظام عدد المراقبين لكل لجنة في الصفوف 9–12 بشكل مستقل لكل تاريخ. القيمة الافتراضية للتاسع مراقب واحد، وللعاشر والحادي عشر والثاني عشر مراقبان ما لم يُحفظ اختيار مختلف.</p>';
  }

  function floorMonitorConflict(teacherId, date, periodId, targetGroup, dayRecords, allGroups) {
    const startMin = Number(targetGroup?.startMin);
    const endMin = Number(targetGroup?.endMin);
    if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
      return 'تعذر تحديد وقت الفترة من جدول الاختبارات.';
    }
    const dateValue = dayKey(date);
    const id = String(teacherId || '');
    const teacher = withReserveOfficialRead(() =>
      (state.teachers?.omani || []).concat(state.teachers?.expat || [])
        .find(item => String(item.id) === id)
    );
    if (!teacher) return 'المعلم غير موجود في دليل المعلمين.';
    if (withReserveOfficialRead(() => {
      const officialTeacher = (state.teachers?.omani || []).concat(state.teachers?.expat || [])
        .find(item => String(item.id) === id);
      return !officialTeacher || isCoreTeacherUnavailableOnDate(officialTeacher, dateValue);
    })) {
      return 'المعلم مكلف فعلياً بمراقبة الصف الثاني عشر في اليوم نفسه.';
    }
    const releaseMap = activeProposal()?.releaseMap || state.coreReleaseMap || state.releaseMap || {};
    if (typeof ConstraintValidator !== 'undefined' &&
        typeof ConstraintValidator.isGradingReleaseDay === 'function' &&
        ConstraintValidator.isGradingReleaseDay(teacher, dateValue, releaseMap)) {
      return 'المعلم لديه تفريغ للتصحيح في هذا اليوم (' + dateValue + ') ولا يجوز تكليفه بمراقبة الدور.';
    }
    const officialLedgers = getOfficialIndependentLedgerSnapshot();
    if (officialLedgers.reserveTeacherAssignments.some(item =>
      dayKey(item.date) === dateValue && item.manualOnly !== true &&
      String(item.teacherId || '') === id
    )) {
      return 'المعلم مكلف بالاحتياط في اليوم نفسه؛ لا يجوز جمع الاحتياط ومراقبة الدور.';
    }
    if (withReserveOfficialRead(() => (window.ExamSpecialCommittee?.getActiveRecords?.() || []).some(item =>
      dayKey(item.date) === dateValue &&
      [item.inv1?.id,item.inv2?.id,item.inv1Id,item.inv2Id].some(value => String(value || '') === id)
    ))) {
      return 'المعلم مكلف باللجنة الخاصة في اليوم نفسه؛ لا يجوز جمع المهمتين.';
    }
    // Floor monitoring is an administrator-selected support duty, not a committee assignment.
    // Teachers released for correction cannot receive this supervision duty on that date.
    // Floor monitors supervise corridors and common areas, not exam rooms.
    // Their teaching subject must not block a floor-monitor duty.
    // A dirty distribution is still the currently saved duty roster until a new
    // distribution is approved and persisted. Never allow a manual floor duty to
    // overlap an existing committee assignment merely because a rerun is pending.
    const coreConflictRows = withReserveOfficialRead(() => (state.assignments || []).filter(item =>
      dayKey(item.date) === dateValue &&
      item.stageId !== 'grade12' && item.grade !== 'ثاني عشر' &&
      [item.inv1?.id, item.inv2?.id].some(value => String(value || '') === id)
    ));
    const targetPeriodOrdinal = committeePeriodOrdinal(
      {...targetGroup,date:dateValue}, dayRecords || []
    );
    const floorCommitteePair = canUseAdminPageDutyExceptions() && targetPeriodOrdinal === 1 &&
      coreConflictRows.length === 1 &&
      committeePeriodOrdinal(coreConflictRows[0], state.assignments || []) === 2 &&
      !isGrade12DutyCommittee(coreConflictRows[0]) &&
      dutyIntervalsDoNotOverlap(targetGroup, coreConflictRows[0]);
    if (coreConflictRows.length && !floorCommitteePair) {
      return 'ممنوع جمع مراقبة اللجنة ومراقب الدور في اليوم نفسه إلا للفترة الأولى مع لجنة الفترة الثانية أثناء تعديل مدير النظام.';
    }
    const activePeriodKeys = withReserveOfficialRead(() => new Set(getExamPeriodGroups(
      getActiveCommittees().filter(record => dayKey(record.date) === dateValue)
    ).map(group => dateValue + '|' + String(group.periodId || ''))));
    const anotherFloorDuty = officialLedgers.floorMonitorAssignments.some(item =>
      dayKey(item.date) === dateValue &&
      String(item.teacherId || '') === id &&
      activePeriodKeys.has(dateValue + '|' + String(item.periodId || '')) &&
      String(item.periodId || '') !== String(periodId || '')
    );
    if (anotherFloorDuty) return 'المعلم مكلف بمراقبة دور أخرى في اليوم نفسه؛ لكل معلم تكليف مراقبة واحد في اليوم.';
    return '';
  }

  // The independent floor ledger requires an actual subject, even though
  // corridor-duty eligibility remains period-wide and not subject-restricted.
  // Use the same normalization as the independent subject-based manager.
  function floorPeriodSubjectOptions(group) {
    const options = new Map();
    (group?.committees || []).forEach(committee => {
      const subjects = Array.isArray(committee.releaseSubjectGroups) && committee.releaseSubjectGroups.length
        ? committee.releaseSubjectGroups.map(item => item?.subject)
        : [committee.subject];
      subjects.forEach(value => {
        const label = String(value || '').trim();
        const key = floorSubjectKey(label);
        if (key && !options.has(key)) options.set(key, label);
      });
    });
    return options;
  }

  function renderFloorMonitorAssignments(date, list) {
    const target = byId('edm-floor-monitor-list');
    if (!target) return;
    const groups = getExamPeriodGroups(list || []);
    const assignments = Array.isArray(state.floorMonitorAssignments) ? state.floorMonitorAssignments : [];
    const floorRoster = [
      ...(state.teachers?.omani || []),
      ...(state.teachers?.expat || [])
    ].filter(teacher => teacher && teacher.id);
    const disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true || !!activeProposal() || saving;
    if (!groups.length) {
      target.innerHTML = '<p class="edm-policy-hint">لا توجد فترات اختبار نشطة لهذا التاريخ. راجع السجلات القديمة في قسم المراجعة أعلى الصفحة إن وجدت.</p>';
      return;
    }
    target.innerHTML = groups.map(group => {
      const periodId = String(group.periodId || String(group.key || '').split('|').slice(1).join('|'));
      const selected = assignments.filter(item =>
        dayKey(item.date) === dayKey(date) && String(item.periodId) === periodId
      );
      const selectedIds = new Set(selected.map(item => String(item.teacherId)));
      const subjectOptions = floorPeriodSubjectOptions(group);
      const subjectChoice = subjectOptions.size > 1
        ? '<label class="edm-floor-monitor-add"><span>المادة المرتبط بها سجل مراقب الدور</span>' +
          '<select data-edm-floor-monitor-subject' + (disabled ? ' disabled' : '') +
          '><option value="">اختر مادة الفترة</option>' +
          [...subjectOptions].map(([key,label]) => '<option value="' + esc(key) + '">' + esc(label) + '</option>').join('') +
          '</select></label>'
        : '';
      const selectedHtml = selected.map(item => {
        const teacher = floorRoster.find(record => String(record.id) === String(item.teacherId));
        const conflict = item.displayName ? '' : floorMonitorConflict(item.teacherId, date, periodId, group, list || [], groups);
        const displayName = String(item.displayName || teacher?.name || 'معلم غير موجود في الدليل');
        return '<div class="edm-floor-monitor-chip"><span><strong>' + esc(displayName) +
          '</strong>' + (item.displayName ? '<small>اسم للطباعة فقط — ليس ضمن دليل المعلمين</small>' :
            (conflict ? '<small class="edm-floor-monitor-warning">' + esc(conflict) + '</small>' : '')) +
          '</span><button type="button" ' + (item.displayName
            ? 'data-edm-floor-monitor-remove-name="' + esc(item.displayName) + '"'
            : 'data-edm-floor-monitor-remove="' + esc(item.teacherId) + '"') +
          ' data-date="' + esc(date) + '" data-period-id="' + esc(periodId) + '"' +
          (disabled ? ' disabled' : '') + '>إزالة</button></div>';
      }).join('');
      // Subject does not restrict a floor monitor: they remain outside exam rooms.
      // Offer every otherwise-eligible teacher and keep a predictable workload order.
      const candidates = floorRoster.filter(teacher =>
        !selectedIds.has(String(teacher.id)) &&
        !floorMonitorConflict(teacher.id, date, periodId, group, list || [], groups)
      ).map(teacher => {
        const stats = (state.teacherStats || []).find(item => String(item.id) === String(teacher.id));
        const hours = Number(stats?.hours);
        return { teacher, hours: Number.isFinite(hours) ? hours : null };
      }).sort((left, right) => {
        return (left.hours === null ? (right.hours === null ? 0 : 1) :
          (right.hours === null ? -1 : left.hours - right.hours)) ||
          String(left.teacher.name || '').localeCompare(String(right.teacher.name || ''), 'ar');
      });
      const options = candidates.map(({ teacher, hours }) =>
        '<option value="' + esc(teacher.id) + '">' +
        esc((teacher.name || teacher.id) +
          (hours === null ? '' : ' — نصاب ' + hours + ' ساعة')) + '</option>'
      ).join('');
      return '<article class="edm-floor-monitor-period">' +
        '<div class="edm-floor-monitor-period-head"><strong>' + esc(group.label || 'الفترة') +
        '</strong><span>' + selected.length + ' مراقب دور</span></div>' +
        (selectedHtml || '<p class="edm-policy-hint">لم يُكلّف مراقب دور لهذه الفترة.</p>') + subjectChoice +
        '<label class="edm-floor-monitor-add"><span>اختيار مراقب الدور من دليل معلمي المدرسة — تُرتّب الأسماء حسب ساعات المراقبة الفعلية</span>' +
        '<select data-edm-floor-monitor-add="true" data-date="' + esc(date) +
        '" data-period-id="' + esc(periodId) + '"' + (disabled || !options ? ' disabled' : '') + '>' +
        '<option value="">' + (options ? 'اختر المعلم المتاح' : 'لا يوجد معلم متاح لهذه الفترة') + '</option>' +
        options + '</select></label>' +
        '<div class="edm-floor-monitor-add edm-floor-monitor-manual"><label><span>إضافة اسم للطباعة فقط (ليس في دليل المعلمين)</span>' +
        '<input type="text" maxlength="160" data-edm-floor-monitor-name data-date="' + esc(date) +
        '" data-period-id="' + esc(periodId) + '" placeholder="اكتب اسم المراقب الخارجي"' +
        (disabled ? ' disabled' : '') + '></label><button type="button" data-edm-floor-monitor-add-name data-date="' +
        esc(date) + '" data-period-id="' + esc(periodId) + '"' + (disabled ? ' disabled' : '') +
        '>إضافة إلى الكشف</button></div></article>';
    }).join('') +
      '<p class="edm-policy-hint">تعيين مراقب الدور اختياري ويعتمده المدير يدوياً فقط. لا يُشترط توافق تخصص المعلم مع مادة الاختبار لأن مراقب الدور لا يدخل قاعات الاختبار. تُرتّب الأسماء حسب ساعات المراقبة الفعلية المسجلة. لا يعيّن النظام أحداً تلقائياً ولا يحتسب مراقب الدور ضمن مقاعد اللجان. تبقى قيود العذر والتفريغ والتكليفات الأخرى في اليوم نفسه سارية.</p>';
  }

  async function saveManualFloorMonitorName(date, periodId, rawName, remove = false) {
    if (examCloudAccess?.canManage !== true || examCloudAccess?.isGeneralAdmin !== true ||
        EXAM_COMMITTEES_VIEWER_MODE || EXAM_CONTROL_IS_PREVIEW || examCloudConflict ||
        !window.ExamControlCloud?.saveFloorMonitorAssignments) {
      showToast('إضافة اسم مراقب دور للطباعة متاحة لمدير النظام العام فقط.', 'warning');
      return false;
    }
    const name = String(rawName || '').trim().replace(/\s+/g, ' ');
    if (!name || name.length > 160) {
      showToast('أدخل اسماً صحيحاً لا يتجاوز 160 حرفاً.', 'warning');
      return false;
    }
    const keyDate = dayKey(date);
    const officialLedgers = getOfficialIndependentLedgerSnapshot();
    const existing = officialLedgers.floorMonitorAssignments;
    const exists = existing.some(item => dayKey(item.date) === keyDate &&
      String(item.periodId || '') === String(periodId || '') &&
      String(item.displayName || '').trim() === name);
    if (remove && !exists) return false;
    if (!remove && exists) {
      showToast('هذا الاسم موجود بالفعل في سجل مراقبي الدور لهذه الفترة.', 'info');
      return false;
    }
    const nextAssignments = remove
      ? existing.filter(item => !(dayKey(item.date) === keyDate &&
          String(item.periodId || '') === String(periodId || '') &&
          String(item.displayName || '').trim() === name))
      : [...existing, { date:keyDate, periodId:String(periodId || ''),
          teacherId:'manual-floor:' + normalizeArabicExamToken(name).replace(/\s+/g, '-'),
          displayName:name, manualOnly:true }];
    const labels = { ...officialLedgers.floorMonitorSubjectLabels };
    const saved = await window.ExamControlCloud.saveFloorMonitorAssignments(nextAssignments, labels);
    if (saved) {
      recomputeDerivedState();
      renderDates();
      renderDetails(activeDate);
      setStatus('تم حفظ اسم مراقب الدور مستقلاً في النسخة السحابية.', 'good');
      showToast(remove ? 'تمت إزالة الاسم من الكشف.' : 'تمت إضافة الاسم إلى كشف مراقبي الدور.', 'success');
    }
    return saved;
  }

  async function saveFloorMonitorAssignment(date, periodId, teacherId, remove = false, requestedSubjectKey = '') {
    if (examCloudAccess?.canManage !== true || examCloudAccess?.isGeneralAdmin !== true ||
        EXAM_COMMITTEES_VIEWER_MODE || EXAM_CONTROL_IS_PREVIEW || examCloudConflict ||
        !window.ExamControlCloud?.saveFloorMonitorAssignments) {
      const reason = 'تحديد مراقب الدور أو تغييره متاح لمدير النظام العام فقط.';
      setStatus(reason, 'bad');
      showToast(reason, 'warning');
      return false;
    }
    let subjectKey = '', subjectLabel = '';
    const officialLedgers = getOfficialIndependentLedgerSnapshot();
    const existing = officialLedgers.floorMonitorAssignments;
    const teacher = (state.teachers?.omani || []).concat(state.teachers?.expat || [])
      .find(item => String(item.id) === String(teacherId));
    if (!remove && (!teacher || !teacher.id)) {
      setStatus('اختر معلماً موجوداً في دليل المعلمين.', 'bad');
      renderDetails(activeDate);
      return false;
    }

    if (!remove) {
      const dayRecords = orderedRecords(dayKey(date), records());
      const groups = getExamPeriodGroups(dayRecords);
      const targetGroup = groups.find(group =>
        String(group.periodId || String(group.key || '').split('|').slice(1).join('|')) === String(periodId)
      );
      if (!targetGroup) {
        setStatus('لا يمكن تكليف مراقب الدور بفترة غير موجودة في جدول الاختبارات.', 'bad');
        renderDetails(activeDate);
        return false;
      }
      const subjects = floorPeriodSubjectOptions(targetGroup);
      subjectKey = subjects.size === 1 ? subjects.keys().next().value : floorSubjectKey(requestedSubjectKey);
      if (!subjectKey || !subjects.has(subjectKey)) {
        const reason = 'اختر مادة فعلية من هذه الفترة لربط سجل مراقب الدور قبل الحفظ.';
        setStatus(reason, 'bad');
        showToast(reason, 'warning');
        renderDetails(activeDate);
        return false;
      }
      subjectLabel = subjects.get(subjectKey);
      const conflict = floorMonitorConflict(teacherId, date, periodId, targetGroup, dayRecords, groups);
      if (conflict) {
        setStatus(conflict + ' اختر معلماً آخر متاحاً.', 'bad');
        showToast(conflict, 'error');
        renderDetails(activeDate);
        return false;
      }
    }
    if (remove && !existing.some(item =>
      dayKey(item.date) === dayKey(date) && String(item.periodId || '') === String(periodId || '') &&
      String(item.teacherId) === String(teacherId)
    )) return false;
    if (!remove && existing.some(item =>
      dayKey(item.date) === dayKey(date) && item.periodId === periodId && String(item.teacherId) === String(teacherId)
    )) {
      renderDetails(activeDate);
      return false;
    }

    const nextAssignments = remove
      ? existing.filter(item =>
          !(dayKey(item.date) === dayKey(date) && String(item.periodId || '') === String(periodId || '') &&
            String(item.teacherId) === String(teacherId))
        )
      : [...existing, { date, periodId, subjectKey, teacherId: String(teacher.id) }];
    const labels = { ...officialLedgers.floorMonitorSubjectLabels };
    if (!remove) labels[dayKey(date) + '|' + String(periodId) + '|' + subjectKey] = subjectLabel;
    const saved = await window.ExamControlCloud.saveFloorMonitorAssignments(nextAssignments, labels);
    if (saved) {
      recomputeDerivedState();
      renderDates();
      renderDetails(activeDate);
      setStatus('تم حفظ تكليف مراقب الدور مستقلاً في النسخة السحابية.', 'good');
      showToast(remove ? 'تمت إزالة تكليف مراقب الدور.' : 'تم حفظ تكليف مراقب الدور مستقلاً.', 'success');
    }
    return saved;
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
    const beforeCount = getRequiredMonitorCount({ stageId, date });
    if (beforeCount === Number(count)) {
      renderDetails(activeDate);
      return true;
    }
    state.monitorCountByStageDate = { ...(state.monitorCountByStageDate || {}), [key]: Number(count) };
    if (Number(count) === 1 && String(stageId) === 'grade9') {
      state.monitorNationalityByStageDate = { ...(state.monitorNationalityByStageDate || {}) };
      const savedNationality = state.monitorNationalityByStageDate[key];
      if (savedNationality !== 'عماني' && savedNationality !== 'وافد') {
        state.monitorNationalityByStageDate[key] = 'عماني';
      }
    }
    const requiredNationality = Number(count) === 1
      ? getRequiredMonitorNationality({ stageId, date }) : '';
    const affected = (state.assignments || []).filter(item =>
      String(item.stageId || item.grade || '') === String(stageId) && dayKey(item.date) === dayKey(date)
    );
    const released = [];
    if (Number(count) === 1) {
      affected.forEach(item => {
        const existingMonitors = [item.inv1, item.inv2].filter(Boolean);
        const retained = requiredNationality
          ? existingMonitors.find(monitor => monitor.externalManual !== true &&
              monitor.nat === requiredNationality && monitor.nationalityNeedsReview !== true) || null
          : (item.inv1 || item.inv2 || null);
        existingMonitors.filter(monitor => monitor !== retained).forEach(monitor =>
          released.push(monitor.name || monitor.id || 'مراقب غير معروف')
        );
        item.inv1 = retained ? { ...retained } : null;
        item.inv2 = null;
        const previousLock = state.lockedCommittees?.[item.uid] || {};
        // A policy edit must never promote an automatic assignment into a
        // manual pin. Preserve only an already-pinned teacher that remains in
        // the retained seat; otherwise let the next fresh allocation choose.
        const retainedId = item.inv1?.externalManual === true ? null : String(item.inv1?.id || '');
        const firstId = retainedId && [previousLock.inv1Id, previousLock.inv2Id]
          .some(id => String(id || '') === retainedId) ? retainedId : null;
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
    const pendingSeatOnlyViolations = (state.lastValidation?.violations || []).length > 0 &&
      (state.lastValidation.violations || []).every(issue =>
        String(issue).includes('نقص المراقب الأول') ||
        String(issue).includes('يجب أن يكون المراقب الوحيد')
      );
    const newlyRequiredSeatsAreMissing = state.lastValidation?.complete !== true || pendingSeatOnlyViolations;
    state.distributionDirty = wasDistributionDirty || newlyRequiredSeatsAreMissing;
    state.dirtyReason = wasDistributionDirty
      ? previousDirtyReason
      : newlyRequiredSeatsAreMissing
        ? 'تغير عدد المراقبين وأصبحت هناك مقاعد جديدة تحتاج إلى استكمال التوزيع.'
        : '';
    if (!state.lastValidation?.ok && !pendingSeatOnlyViolations) {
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
  function getCurrentStandbyPlan() {
    const proposal = activeProposal();
    if (proposal?.standbyPlan) return proposal.standbyPlan;
    const planner = window.ExamDistributionEngine?.StandbyAllocator;
    if (typeof planner?.plan !== 'function') return { periods:[], shortages:[] };
    const current = records();
    const rosterRows = getCoreDistributionTeacherRoster([
      ...(state.teachers?.omani || []), ...(state.teachers?.expat || [])
    ]);
    return planner.plan(
      current, rosterRows, state.coreReleaseMap || state.releaseMap || {},
      state.coreTeacherStats || [], state.standbyRequiredPerPeriod ?? 1
    );
  }
  function renderStandbyAssignments(date) {
    const target = byId('edm-standby-list');
    if (!target) return;
    const plan = getCurrentStandbyPlan();
    const periods = (plan.periods || []).filter(item => dayKey(item.date) === dayKey(date));
    if (!periods.length) {
      target.innerHTML = '<p class="edm-policy-hint">لا توجد فترات اختبار نشطة أو لم تتوفر خطة احتياط لهذا اليوم.</p>';
      return;
    }
    target.innerHTML = periods.map(period => {
      const people = items => (items || []).map(item =>
        '<li><strong>' + esc(item.name || item.id) + '</strong>' +
        (item.subject ? '<small>' + esc(item.subject) + '</small>' : '') +
        '<small>' + Number(item.hours || 0).toFixed(1) + ' ساعة مراقبة فعلية · ' +
        Number(item.days || 0) + ' أيام · متوافق مع ' +
        (item.eligibleCommitteeLabels || []).map(esc).join('، ') + '</small></li>'
      ).join('');
      const basicHtml = people(period.basic);
      const additionalHtml = people(period.additional);
      return '<article class="edm-standby-period">' +
        '<header><strong>' + esc(period.label || 'الفترة ' + period.periodId) + '</strong>' +
        '<span>' + Number(period.committeeCount || 0) + ' لجنة</span></header>' +
        '<div class="edm-standby-columns">' +
        '<section><h4>الاحتياط الأساسي (' + period.basic.length + '/' + period.required + ')</h4>' +
        (basicHtml ? '<ol>' + basicHtml + '</ol>' : '<p>لا يوجد معلم مؤهل للاحتياط الأساسي.</p>') +
        '</section><section><h4>الاحتياط الإضافي (' + period.additional.length + ')</h4>' +
        (additionalHtml ? '<ul>' + additionalHtml + '</ul>' : '<p>لا يوجد احتياط إضافي متاح.</p>') +
        '</section></div>' +
        (period.shortage ? '<p class="edm-standby-shortage">عجز الاحتياط الأساسي: ' + period.shortage +
          ' — المتاحون المؤهلون: ' + period.availableCount + '</p>' : '') +
        '</article>';
    }).join('') +
    (plan.shortages?.some(item => dayKey(item.date) === dayKey(date))
      ? '<p class="edm-policy-hint">العجز ظاهر في الخطة ولا يُعالج بإسناد معلم غير مؤهل أو معلم عليه تكليف في اليوم نفسه.</p>' : '');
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
    renderSeatPolicies(date, list);
    renderFloorMonitorAssignments(date, list);
    renderStandbyAssignments(date);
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
        '<td>' + first + '</td><td class="edm-number">' + (item.inv1 ? monitorWorkload(item.inv1.id, stats) : '—') +
        '<td>' + second + '</td><td class="edm-number">' + (item.inv2 ? monitorWorkload(item.inv2.id, stats) : '—') +
        '</td><td>' + pill(item, summary) + renderCommitteeSeatOverrideAction(item) + '</td></tr>';
    }).join('') || '<tr><td colspan="7" class="edm-empty">لا توجد لجان مسجلة لهذا التاريخ.</td></tr>';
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
  function sharedGroupControlsDisabled() {
    return !canManage() || examCloudAccess?.isGeneralAdmin !== true || saving || !!activeProposal();
  }

  // Group teachers by their correction-release subject family. Basic/advanced
  // Mathematics and other officially shared departments count as one specialty,
  // while distinct subjects remain independently releasable.
  function sharedMonitoringSubjectKey(teacher) {
    const subject = normalizeTeacherExamSubject(teacher?.subject || '').replace(/\s+/g, ' ').trim();
    const family = typeof getTeacherGradingReleaseGroupId === 'function'
      ? getTeacherGradingReleaseGroupId(teacher) : '';
    return String(family || subject || 'unclassified');
  }

  function renderSharedMonitoringGroups() {
    const target = byId('edm-shared-monitor-groups');
    const addButton = byId('edm-shared-group-add');
    if (!target) return;
    const groups = Array.isArray(state.sharedMonitoringGroups) ? state.sharedMonitoringGroups : [];
    const directory = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])]
      .filter(teacher => teacher && teacher.id)
      .sort((a, b) => String(a.subject || '').localeCompare(String(b.subject || ''), 'ar') ||
        String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
    const rosterIds = new Set(directory.map(teacher => String(teacher.id)));
    const assignedElsewhere = new Map();
    groups.forEach(group => (group.teacherIds || []).forEach(id => {
      const key = String(id);
      if (!assignedElsewhere.has(key)) assignedElsewhere.set(key, String(group.id));
    }));
    const disabled = sharedGroupControlsDisabled();
    if (addButton) addButton.disabled = disabled || groups.length >= 100;
    if (!directory.length) {
      target.innerHTML = '<div class="edm-empty">أضف المعلمين إلى دليل المدرسة أولاً حتى تتمكن من تكوين المجموعات.</div>';
      return;
    }
    if (!groups.length) {
      target.innerHTML = '<div class="edm-shared-groups-empty">لم تُنشأ مجموعات بعد. أضف مجموعة ثم اختر المعلمين الذين يتشاركون وسيلة النقل.</div>';
      return;
    }
    target.innerHTML = groups.map((group, index) => {
      const groupId = String(group.id || '');
      const memberIds = new Set((Array.isArray(group.teacherIds) ? group.teacherIds : []).map(String));
      const missingIds = [...memberIds].filter(id => !rosterIds.has(id));
      const selectedSubjectKeys = new Set(directory.filter(teacher => memberIds.has(String(teacher.id)))
        .map(sharedMonitoringSubjectKey));
      const members = directory.map(teacher => {
        const id = String(teacher.id);
        const selected = memberIds.has(id);
        const belongsToOther = assignedElsewhere.has(id) && assignedElsewhere.get(id) !== groupId;
        const subject = String(teacher.subject || 'تخصص غير محدد');
        const subjectKey = sharedMonitoringSubjectKey(teacher);
        const exceedsSubjectLimit = !selected && !selectedSubjectKeys.has(subjectKey) && selectedSubjectKeys.size >= 2;
        return '<label class="edm-shared-teacher-option' + (selected ? ' is-selected' : '') + '">' +
          '<input type="checkbox" data-edm-shared-teacher-id="' + esc(id) + '" data-group-id="' + esc(groupId) + '"' +
          (selected ? ' checked' : '') + (disabled || belongsToOther || exceedsSubjectLimit ? ' disabled' : '') + '>' +
          '<span class="edm-shared-teacher-copy"><strong>' + esc(teacher.name || 'اسم غير متاح') + '</strong>' +
          '<small>' + esc(subject) + ' • ' + esc(teacher.nat || 'الجنسية غير محددة') + '</small></span>' +
          (belongsToOther ? '<small class="edm-shared-member-lock">ضمن مجموعة أخرى</small>' : '') +
          (exceedsSubjectLimit ? '<small class="edm-shared-member-lock">اكتمل حد التخصصين</small>' : '') +
          '</label>';
      }).join('');
      const missing = missingIds.map(id =>
        '<div class="edm-shared-missing-member"><span>معلم غير موجود حالياً في الدليل — ' + esc(id) + '</span>' +
        '<button type="button" data-edm-shared-member-remove="' + esc(id) + '" data-group-id="' + esc(groupId) + '"' +
        (disabled ? ' disabled' : '') + '>إزالة</button></div>'
      ).join('');
      const memberCount = memberIds.size;
      return '<article class="edm-shared-group-card" data-shared-group-card="' + esc(groupId) + '">' +
        '<div class="edm-shared-group-top">' +
        '<div class="edm-shared-group-title"><span>المجموعة ' + (index + 1) + '</span>' +
        '<strong>' + esc(group.name || ('مجموعة ' + (index + 1))) + '</strong>' +
        '<small>' + memberCount + ' معلم • ' + selectedSubjectKeys.size + ' تخصصين كحد أقصى</small></div>' +
        '<button type="button" class="edm-shared-delete" data-edm-shared-group-remove="' + esc(groupId) + '"' +
        (disabled ? ' disabled' : '') + '>حذف المجموعة</button></div>' +
        '<label class="edm-shared-name-field"><span>اسم المجموعة</span>' +
        '<input type="text" maxlength="80" value="' + esc(group.name || '') + '" data-edm-shared-group-name="' + esc(groupId) + '"' +
        (disabled ? ' disabled' : '') + '></label>' +
        '<label class="edm-shared-enabled"><input type="checkbox" data-edm-shared-group-enabled="' + esc(groupId) + '"' +
        (group.enabled !== false ? ' checked' : '') + (disabled ? ' disabled' : '') + '>' +
        '<span>مراعاة هذه المجموعة عند احتساب التوزيع</span></label>' +
        '<p class="edm-policy-hint">يمكن أن تضم المجموعة معلمين أو أكثر من تخصص واحد أو تخصصين فقط. يُحتسب التفريغ للتصحيح لكل معلم بحسب تخصصه وتاريخه المعتمد، ويُحتسب يوم التصحيح يوم حضور للمجموعة لأغراض تنسيق النقل. يفضّل النظام جمع أيام حضور أفراد المجموعة (تصحيحًا أو مراقبةً) في الأيام نفسها، دون إنشاء تكليفات إضافية أو رفع النصاب؛ فاختيار المراقبين يبقى وفق الاحتياج وعدالة النصاب مثل بقية المعلمين، وتظل المطابقة تفضيلًا مرنًا لا يتجاوز الأهلية أو القيود.</p>' +
        (selectedSubjectKeys.size > 2 ? '<small class="edm-shared-group-note">هذه المجموعة المحفوظة تضم ' + selectedSubjectKeys.size + ' تخصصات. أزل أعضاء التخصصات الزائدة يدويًا لتصبح تخصصين كحد أقصى؛ لم يحذف النظام أي بيانات قديمة تلقائيًا.</small>' : '') +
        '<div class="edm-shared-teacher-list">' + members + '</div>' + missing +
        (memberCount < 2 ? '<small class="edm-shared-group-note">أضف معلمين اثنين على الأقل ليطبق النظام تفضيل التوافق.</small>' : '') +
        '</article>';
    }).join('');
  }

  function persistSharedMonitoringGroups(action, details) {
    if (!requireExamManageAccess() || examCloudAccess?.isGeneralAdmin !== true ||
        saving || activeProposal()) {
      showToast('إدارة مجموعات المعلمين متاحة لمدير النظام العام بعد إلغاء أي معاينة قائمة.', 'warning');
      renderSharedMonitoringGroups();
      return false;
    }
    logAudit('تحديث مجموعات المعلمين المشتركة في أيام وفترات المراقبة',
      String(details || action || 'تحديث إعداد المجموعة').slice(0, 500));
    const saved = StorageManager.save();
    if (!saved) {
      renderSharedMonitoringGroups();
      return false;
    }
    setStatus('تم حفظ مجموعات المعلمين المشتركة.', 'good');
    renderSharedMonitoringGroups();
    return true;
  }

  function addSharedMonitoringGroup() {
    if (sharedGroupControlsDisabled()) {
      showToast('إضافة المجموعات متاحة لمدير النظام العام فقط.', 'warning');
      return;
    }
    const groups = Array.isArray(state.sharedMonitoringGroups) ? state.sharedMonitoringGroups : [];
    if (groups.length >= 100) {
      showToast('وصلت إلى الحد الأعلى للمجموعات (100 مجموعة).', 'warning');
      return;
    }
    const id = 'shared-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
    state.sharedMonitoringGroups = [...groups, {
      id,
      name: 'مجموعة جديدة',
      enabled: true,
      teacherIds: []
    }];
    if (!persistSharedMonitoringGroups('add', 'إضافة مجموعة جديدة؛ لم تُعدّل أي تكليفات أو توزيع محفوظ.')) return;
    const input = targetGroupNameInput(id);
    input?.focus();
    input?.select();
  }

  function targetGroupNameInput(id) {
    return root()?.querySelector('[data-edm-shared-group-name="' + String(id).replace(/["\\]/g, '') + '"]');
  }

  function updateSharedMonitoringGroup(groupId, updater, details) {
    const groups = Array.isArray(state.sharedMonitoringGroups) ? state.sharedMonitoringGroups : [];
    let found = false;
    state.sharedMonitoringGroups = groups.map(group => {
      if (String(group.id) !== String(groupId)) return group;
      found = true;
      return updater({ ...group, teacherIds: [...(group.teacherIds || [])] });
    });
    if (!found) return false;
    return persistSharedMonitoringGroups('update', details);
  }

  function handleSharedGroupChange(event) {
    if (sharedGroupControlsDisabled()) {
      showToast('إدارة المجموعات متاحة لمدير النظام العام فقط.', 'warning');
      renderSharedMonitoringGroups();
      return;
    }
    const input = event.target;
    if (input.matches('[data-edm-shared-group-name]')) {
      const id = String(input.dataset.edmSharedGroupName || '');
      const value = String(input.value || '').trim().slice(0, 80);
      if (!value) {
        showToast('اكتب اسماً للمجموعة قبل الحفظ.', 'warning');
        renderSharedMonitoringGroups();
        return;
      }
      updateSharedMonitoringGroup(id, group => ({ ...group, name: value }),
        'تغيير اسم مجموعة المعلمين إلى ' + value + '.');
      return;
    }
    if (input.matches('[data-edm-shared-group-enabled]')) {
      const id = String(input.dataset.edmSharedGroupEnabled || '');
      updateSharedMonitoringGroup(id, group => ({ ...group, enabled: input.checked }),
        (input.checked ? 'تفعيل' : 'تعطيل') + ' مراعاة مجموعة ' + id + '.');
      return;
    }
    if (input.matches('[data-edm-shared-teacher-id]')) {
      const id = String(input.dataset.groupId || '');
      const teacherId = String(input.dataset.edmSharedTeacherId || '');
      if (input.checked) {
        const currentGroup = (state.sharedMonitoringGroups || []).find(group => String(group.id) === id);
        const currentIds = new Set((currentGroup?.teacherIds || []).map(String));
        const directory = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
        const selectedKeys = new Set(directory.filter(teacher => currentIds.has(String(teacher.id)))
          .map(sharedMonitoringSubjectKey));
        const candidate = directory.find(teacher => String(teacher.id) === teacherId);
        if (candidate && !selectedKeys.has(sharedMonitoringSubjectKey(candidate)) && selectedKeys.size >= 2) {
          showToast('لا يمكن إضافة تخصص ثالث إلى المجموعة. أزل معلمًا من أحد التخصصين أولاً.', 'warning');
          renderSharedMonitoringGroups();
          return;
        }
      }
      updateSharedMonitoringGroup(id, group => {
        const ids = new Set((group.teacherIds || []).map(String));
        if (input.checked) {
          const belongsElsewhere = (state.sharedMonitoringGroups || []).some(other =>
            String(other.id) !== id && (other.teacherIds || []).some(memberId => String(memberId) === teacherId)
          );
          if (belongsElsewhere) {
            showToast('المعلم موجود في مجموعة أخرى. أزله منها أولاً إذا رغبت في نقله.', 'warning');
            return group;
          }
          ids.add(teacherId);
        } else ids.delete(teacherId);
        return { ...group, teacherIds: [...ids] };
      }, 'تحديث أعضاء مجموعة ' + id + '.');
    }
  }

  function handleSharedGroupClick(event) {
    if (sharedGroupControlsDisabled()) {
      showToast('إدارة المجموعات متاحة لمدير النظام العام فقط.', 'warning');
      renderSharedMonitoringGroups();
      return;
    }
    const removeMember = event.target.closest('[data-edm-shared-member-remove]');
    if (removeMember) {
      const id = String(removeMember.dataset.groupId || '');
      const teacherId = String(removeMember.dataset.edmSharedMemberRemove || '');
      updateSharedMonitoringGroup(id, group => ({
        ...group, teacherIds: (group.teacherIds || []).filter(memberId => String(memberId) !== teacherId)
      }), 'إزالة مرجع معلم غير موجود في الدليل من المجموعة ' + id + '.');
      return;
    }
    const removeGroup = event.target.closest('[data-edm-shared-group-remove]');
    if (!removeGroup) return;
    const id = String(removeGroup.dataset.edmSharedGroupRemove || '');
    state.sharedMonitoringGroups = (state.sharedMonitoringGroups || []).filter(group => String(group.id) !== id);
    persistSharedMonitoringGroups('remove', 'حذف مجموعة المعلمين ' + id + '.');
  }

  function renderPolicySettings() {
    const note = byId('edm-shared-roster-note');
    const directory = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
    if (note) {
      note.textContent = 'دليل المدرسة الموحد يضم ' + directory.length +
        ' معلماً مسجلاً. جميع الأسماء الموجودة مشتركة في المراقبة للصفوف 9–12؛ لا تُستحدث أسماء، ولا تُطبّق قوائم العزل القديمة على أهلية المراقبة.';
    }
  }

  function stageExamDates(stageId) {
    return [...new Set((state.examSchedule || [])
      .filter(exam => String(exam.stageId || '') === String(stageId))
      .map(exam => dayKey(exam.date)).filter(Boolean))].sort();
  }

  function renderPreDistributionSettings() {
    const target = byId('edm-pre-distribution-settings');
    if (!target) return;
    const stages = (state.examStages || []).filter(stage =>
      ['grade9', 'grade10', 'grade11', 'grade12'].includes(String(stage.id))
    );
    const disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true || saving || !!activeProposal();
    target.innerHTML = stages.map(stage => {
      const dates = stageExamDates(stage.id);
      if (!dates.length) {
        return '<article class="edm-pre-stage" data-pre-stage="' + esc(stage.id) + '">' +
          '<strong>' + esc(stage.label || stage.id) + '</strong>' +
          '<p class="edm-policy-hint">لا توجد تواريخ اختبار فعلية مسجلة لهذا الصف في الجدول الحالي.</p></article>';
      }
      const counts = [...new Set(dates.map(date =>
        getRequiredMonitorCount({ stageId: stage.id, date })
      ))];
      const countValue = counts.length === 1 ? String(counts[0]) : 'mixed';
      const nationalities = [...new Set(dates.map(date =>
        getRequiredMonitorNationality({ stageId: stage.id, date })
      ))];
      const nationalityValue = nationalities.length === 1 ? nationalities[0] : 'mixed';
      const nationalityCounts = {
        'عماني': (state.teachers?.omani || []).filter(teacher =>
          teacher?.nat === 'عماني' && teacher.nationalityNeedsReview !== true
        ).length,
        'وافد': (state.teachers?.expat || []).filter(teacher =>
          teacher?.nat === 'وافد' && teacher.nationalityNeedsReview !== true
        ).length
      };
      const days = dates.map(date => {
        const exam = (state.examSchedule || []).find(item =>
          String(item.stageId || '') === String(stage.id) && dayKey(item.date) === date
        );
        const day = exam?.day ? String(exam.day) + ' • ' : '';
        return '<label class="edm-pre-day"><input type="checkbox" data-pre-date="' + esc(date) + '"' +
          (disabled ? ' disabled' : '') + '><span>' + esc(day + date) + '</span></label>';
      }).join('');
      return '<article class="edm-pre-stage" data-pre-stage="' + esc(stage.id) + '">' +
        '<div class="edm-pre-stage-head"><strong>' + esc(stage.label || stage.id) + '</strong>' +
        '<small>' + dates.length + ' أيام اختبار فعلية</small></div>' +
        '<div class="edm-pre-controls">' +
        '<label><span>عدد المراقبين</span><select data-pre-count="true"' + (disabled ? ' disabled' : '') + '>' +
        '<option value="mixed"' + (countValue === 'mixed' ? ' selected' : '') + ' disabled>إعدادات الأيام مختلفة</option>' +
        '<option value="2"' + (countValue === '2' ? ' selected' : '') + '>مراقبان</option>' +
        '<option value="1"' + (countValue === '1' ? ' selected' : '') + '>مراقب واحد</option></select></label>' +
        '<label data-pre-nationality-wrap="' + esc(stage.id) + '"' + (countValue === '1' ? '' : ' class="hidden"') + '><span>جنسية المراقب الوحيد</span><select data-pre-nationality="true"' + (disabled ? ' disabled' : '') + '>' +
        '<option value=""' + (nationalityValue === '' ? ' selected' : '') +
          (stage.id === 'grade9' && countValue === '1' ? ' disabled' : '') + '>دون تقييد جنسية</option>' +
        '<option value="mixed"' + (nationalityValue === 'mixed' ? ' selected' : '') + ' disabled>إعدادات الأيام مختلفة</option>' +
        '<option value="عماني"' + (nationalityValue === 'عماني' ? ' selected' : '') +
          (nationalityCounts['عماني'] ? '' : ' disabled') + '>عماني (' + nationalityCounts['عماني'] + ')</option>' +
        '<option value="وافد"' + (nationalityValue === 'وافد' ? ' selected' : '') +
          (nationalityCounts['وافد'] ? '' : ' disabled') + '>وافد (' + nationalityCounts['وافد'] + ')</option></select>' +
        '<small class="edm-policy-hint">الأعداد من دليل المعلمين المؤكد فقط؛ أهلية كل تاريخ تُراجع أيضاً حسب التكليفات والاستثناءات والمواد.</small></label>' +
        '<label><span>نطاق التطبيق</span><select data-pre-scope="true"' + (disabled ? ' disabled' : '') + '>' +
        '<option value="all">جميع الأيام</option><option value="some">بعض الأيام</option></select></label>' +
        '</div><div class="edm-pre-days hidden" data-pre-days="true">' + days + '</div>' +
        '<button type="button" data-pre-apply="' + esc(stage.id) + '"' + (disabled ? ' disabled' : '') +
        '>تطبيق إعداد هذا الصف</button></article>';
    }).join('') || '<p class="edm-policy-hint">لا توجد مراحل دراسية معرّفة.</p>';
  }

  async function applyPreDistributionStage(stageId) {
    if (!requireExamManageAccess() || examCloudAccess?.isGeneralAdmin !== true || saving || activeProposal()) {
      showToast('إعدادات ما قبل التوزيع متاحة لمدير النظام العام قبل اعتماد المقترح.', 'warning');
      return false;
    }
    const card = root()?.querySelector('[data-pre-stage="' + String(stageId).replace(/[^A-Za-z0-9_-]/g, '') + '"]');
    if (!card) return false;
    const count = Number(card.querySelector('[data-pre-count]')?.value);
    const scope = String(card.querySelector('[data-pre-scope]')?.value || 'all');
    if (![1, 2].includes(count) || !['all', 'some'].includes(scope)) {
      showToast('حدد عدد المراقبين ونطاق التطبيق أولاً.', 'warning');
      return false;
    }
    const selectedNationality = count === 1 ? String(card.querySelector('[data-pre-nationality]')?.value || '') : '';
    const nationality = count === 1 && String(stageId) === 'grade9' && !selectedNationality
      ? 'عماني' : selectedNationality;
    if (count === 1 && nationality === 'mixed') {
      showToast('حدد جنسية واحدة أو اختر دون تقييد جنسية.', 'warning');
      return false;
    }
    const allDates = stageExamDates(stageId);
    const selectedDates = scope === 'all' ? allDates :
      scope === 'some'
        ? [...card.querySelectorAll('[data-pre-date]:checked')].map(input => dayKey(input.dataset.preDate))
        : [];
    const dates = [...new Set(selectedDates)].filter(date => allDates.includes(date));
    if (!dates.length) {
      showToast('لم تحدد أي يوم اختبار لهذا الصف.', 'warning');
      return false;
    }

    const changes = dates.filter(date => {
      const key = getMonitorSeatPolicyKey(stageId, date);
      const previousCount = getRequiredMonitorCount({ stageId, date });
      const previousNationality = state.monitorNationalityByStageDate?.[key] || '';
      return previousCount !== count ||
        (count === 1 ? previousNationality !== nationality : !!previousNationality);
    });
    if (!changes.length) {
      showToast('الإعداد المحدد مطابق بالفعل للإعدادات المحفوظة.', 'info');
      return true;
    }

    const snapshot = captureDutyEditSnapshot();
    const hasExistingDistribution = Array.isArray(state.assignments);
    const wasDirty = state.distributionDirty === true;
    const previousDirtyReason = String(state.dirtyReason || '');
    const previousDistributedAt = state.lastDistributedAt || null;
    const released = [];
    state.monitorCountByStageDate = { ...(state.monitorCountByStageDate || {}) };
    state.monitorNationalityByStageDate = { ...(state.monitorNationalityByStageDate || {}) };
    changes.forEach(date => {
      const policyKey = getMonitorSeatPolicyKey(stageId, date);
      state.monitorCountByStageDate[policyKey] = count;
      if (count === 1 && nationality) state.monitorNationalityByStageDate[policyKey] = nationality;
      else delete state.monitorNationalityByStageDate[policyKey];
      if (count !== 1) return;
      (state.assignments || []).filter(item =>
        String(item.stageId || item.grade || '') === String(stageId) && dayKey(item.date) === date
      ).forEach(item => {
        const existingMonitors = [item.inv1, item.inv2].filter(Boolean);
        const retained = nationality
          ? existingMonitors.find(monitor => monitor.externalManual !== true &&
              monitor.nat === nationality && monitor.nationalityNeedsReview !== true) || null
          : (item.inv1 || item.inv2 || null);
        const removed = existingMonitors.filter(monitor => monitor !== retained);
        removed.forEach(monitor => released.push(monitor.name || monitor.id || 'مراقب غير معروف'));
        item.inv1 = retained ? { ...retained } : null;
        item.inv2 = null;
        const previousLock = state.lockedCommittees?.[item.uid] || {};
        // A policy edit must never promote an automatic assignment into a
        // manual pin. Preserve only an already-pinned teacher that remains in
        // the retained seat; otherwise let the next fresh allocation choose.
        const retainedId = item.inv1?.externalManual === true ? null : String(item.inv1?.id || '');
        const firstId = retainedId && [previousLock.inv1Id, previousLock.inv2Id]
          .some(id => String(id || '') === retainedId) ? retainedId : null;
        if (firstId) state.lockedCommittees[item.uid] = { inv1Id: firstId, inv2Id: null };
        else delete state.lockedCommittees[item.uid];
      });
    });

    state.pendingDistributionProposal = null;
    state.lastOptimizationDiagnostics = null;
    state.distributionVersion = Number(state.distributionVersion || 0) + 1;
    state.lastDistributedAt = previousDistributedAt;
    logAudit('إعداد مقاعد ما قبل التوزيع',
      'المرحلة ' + stageId + '؛ ' + (scope === 'all' ? 'جميع الأيام' : 'الأيام المحددة') +
      ' (' + changes.join('، ') + ')؛ العدد ' + count + ' مراقب لكل لجنة.' +
      (released.length ? ' المقاعد الثانية التي أُزيلت: ' + released.join('، ') : ''));
    recomputeDerivedState();
    const pendingSeatOnlyViolations = (state.lastValidation?.violations || []).length > 0 &&
      (state.lastValidation.violations || []).every(issue =>
        String(issue).includes('نقص المراقب الأول') ||
        String(issue).includes('يجب أن يكون المراقب الوحيد')
      );
    if (hasExistingDistribution && !state.lastValidation?.ok && !pendingSeatOnlyViolations) {
      restoreDutyEditSnapshot(snapshot);
      renderManager();
      showToast('رُفض الإعداد لوجود تعارض آخر غير متعلق بالمقاعد التي تحتاج إعادة توزيع؛ لم تُحفظ أي تغييرات.', 'error');
      return false;
    }
    const newlyRequiredSeatsAreMissing = hasExistingDistribution &&
      (state.lastValidation?.complete !== true || pendingSeatOnlyViolations);
    state.distributionDirty = wasDirty || newlyRequiredSeatsAreMissing;
    state.dirtyReason = wasDirty ? previousDirtyReason :
      newlyRequiredSeatsAreMissing ? 'تغيرت إعدادات مقاعد المراقبة وتحتاج المقاعد المطلوبة إلى استكمال التوزيع.' : '';
    saving = true;
    renderManager();
    setStatus('جارٍ حفظ إعدادات ما قبل التوزيع...', 'busy');
    try {
      const saved = await persistDutyEditAtomically(snapshot);
      if (saved) {
        setStatus('تم حفظ إعدادات الصف وتواريخها سحابياً.', 'good');
        showToast('تم تطبيق إعداد ' + (count === 1 ? 'مراقب واحد' : 'مراقبين') +
          ' على ' + changes.length + ' تاريخ/تواريخ فعلية للصف ' + stageId + '.', 'success');
      }
      return saved;
    } finally {
      saving = false;
      renderManager();
    }
  }

  function updateReleaseSaveAllButton() {
    const button = byId('edm-release-save-all');
    const status = byId('edm-release-save-all-status');
    const canSave = canEditGradingRelease();
    const count = pendingReleaseDateEdits.size;
    if (button) {
      button.disabled = !canSave || count === 0;
      button.textContent = count
        ? 'حفظ تعديلات التفريغ في المعاينة (' + count + ')'
        : 'حفظ تعديلات التفريغ في المعاينة';
    }
    if (status) {
      status.textContent = count
        ? 'توجد ' + count + ' تعديلات تفريغ غير محفوظة في مسودة المعاينة.'
        : 'لا توجد تعديلات تفريغ غير محفوظة في المعاينة.';
      status.className = 'text-xs ' + (count ? 'font-bold text-amber-200' : 'text-slate-300');
    }
  }

  async function analyzeGradingReleaseDates() {
    if (!requireExamManageAccess() || examCloudAccess?.isGeneralAdmin !== true || saving) {
      showToast('تحليل ضغط أيام التفريغ متاح لمدير النظام العام فقط.', 'warning');
      return false;
    }
    const button=byId('edm-release-analyze');
    const status=byId('edm-release-analysis-status');
    if(button) { button.disabled=true; button.textContent='جارٍ تحليل التغطية...'; }
    if(status) status.textContent='يُحسب أثر التفريغ على اللجان الفعلية والتخصصات والاحتياط؛ لم يتم حفظ أي قرار.';
    try {
      // Give the browser one paint before the bounded, explicit analysis. It is
      // never part of page boot or a committee drag/drop operation.
      await new Promise(resolve => {
        if(typeof requestAnimationFrame==='function') requestAnimationFrame(()=>resolve());
        else setTimeout(resolve,0);
      });
      const records=Array.isArray(state.assignments)?state.assignments:getActiveCommittees();
      const rosterRows=roster();
      const sourceRows=Array.isArray(state.gradingReleaseSchedule)?state.gradingReleaseSchedule:[];
      const analysis=ConstraintValidator.analyzeGradingReleaseDates(
        records,rosterRows,sourceRows,state.coreReleaseMap||state.releaseMap||{}
      );
      const byKey=new Map((analysis.recommendations||[]).map(item=>[String(item.key),item]));
      state.gradingReleaseSchedule=sourceRows.map(row=>{
        const recommendation=byKey.get(String(row.key));
        return recommendation
          ? {...row,...recommendation,recommendationAnalyzed:true}
          : row;
      });
      renderGradingReleaseControls();
      if(status){
        status.textContent=analysis.recommendations?.length
          ? 'اكتمل التحليل: '+analysis.analyzedRows+' مادة/مرحلة عبر '+analysis.analyzedDays+
            ' أيام اختبار. التوصيات إرشادية فقط؛ لم يتغير أي تاريخ أو توزيع محفوظ.'
          : (analysis.reason||'لم تتوفر صفوف تفريغ قابلة للتحليل.');
      }
      showToast(analysis.recommendations?.length
        ? 'اكتمل تحليل ضغط الأيام دون حفظ أي قرار.'
        : (analysis.reason||'لا توجد بيانات كافية للتحليل.'),analysis.recommendations?.length?'success':'warning');
      return analysis;
    } catch(error) {
      if(status) status.textContent=error?.message||'تعذر تحليل ضغط أيام التفريغ.';
      showToast(error?.message||'تعذر تحليل ضغط أيام التفريغ. لم تتغير البيانات المحفوظة.','error');
      return false;
    } finally {
      if(button){
        button.disabled=!(canManage()&&examCloudAccess?.isGeneralAdmin===true)||saving;
        button.textContent='تحليل ضغط الأيام واقتراح المواعيد';
      }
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
    const canEdit = canEditGradingRelease();
    const html = rows.map(row => {
      const storedValue = row.releaseDate || row.savedReleaseDate || '';
      const storedDate = storedValue ? dayKey(storedValue).replace(/\//g, '-') : '';
      const policyLocked = row.policyLocked === true;
      const canEditRow = canEdit && !policyLocked;
      const minimumReleaseDate = !policyLocked && row.minimumReleaseDate
        ? String(row.minimumReleaseDate).replace(/\//g, '-') : '';
      const maximumReleaseDate = '';
      const releaseKey = String(row.key);
      const hasPendingDate = !policyLocked && pendingReleaseDateEdits.has(releaseKey);
      // The correction table is the sole source of the selected date. Keep a saved value for review,
      // but never auto-fill the minimum legal date or a recommendation as a manager decision.
      const releaseDateInput = hasPendingDate
        ? String(pendingReleaseDateEdits.get(String(row.key)) || '')
        : storedDate;
      const tone = row.status === 'released' ? 'released' :
        (row.status === 'none' ? 'none' : (row.status === 'invalid' ? 'invalid' : 'pending'));
      const saveLabel = row.status === 'released' ? 'تحديث التفريغ' : 'تفريغ';
      const statusText = row.status === 'none'
        ? (row.statusLabel || 'لا تفريغ — حسب قرار المدير')
        : (hasPendingDate
          ? 'موعد معدل غير معتمد — راجع التاريخ ثم اعتمد هذا الصف'
          : (row.status === 'invalid'
            ? (row.statusLabel || 'تاريخ التفريغ غير صالح') +
              (minimumReleaseDate ? ' — أول يوم عمل بعد الاختبار: ' + minimumReleaseDate : '')
            : (row.status === 'pending' && minimumReleaseDate
              ? (row.statusLabel || 'لم يحدد المدير قرار التفريغ')
              : (row.statusLabel || ''))));
      const recommendationDate=row.recommendationAnalyzed&&row.recommendedReleaseDate
        ? String(row.recommendedReleaseDate).replace(/-/g,'/') : '';
      const recommendationMarkup=row.recommendationAnalyzed
        ? '<small class="edm-release-recommendation">'+
            (recommendationDate?'المقترح بعد تحليل ضغط الأيام: '+esc(recommendationDate)+' — ':'')+
            esc(row.reason||'لم يعثر التحليل على يوم مناسب؛ راجع تفاصيل التغطية.')+
            (row.shortage!==null&&row.shortage!==undefined&&Number.isFinite(Number(row.shortage))
              ? ' (العجز التقديري: '+Number(row.shortage)+' مقعد)' : '')+
            (row.reserveShortage!==null&&row.reserveShortage!==undefined&&Number.isFinite(Number(row.reserveShortage))
              ? '؛ الاحتياط الأساسي: '+Number(row.reserveAvailable||0)+' من '+Number(row.reserveRequired||0)+
                '؛ العجز '+Number(row.reserveShortage)+
                (Number(row.reserveAdditionalAvailable||0)?'؛ احتياط إضافي متاح '+Number(row.reserveAdditionalAvailable):'')
              : '')+
          '</small>'
        : '';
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
          '<small class="edm-release-status ' + (hasPendingDate ? 'invalid' : tone) + '">' + esc(statusText) + '</small>' + recommendationMarkup + '</td>' +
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
    if (!key || !row || row.policyLocked === true || !canEditGradingRelease()) return;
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
    if (!canEditGradingRelease()) {
      showToast('تعديل مواعيد التفريغ متاح لمدير النظام العام فقط.', 'warning');
      updateReleaseSaveAllButton();
      return;
    }
    if (!pendingReleaseDateEdits.size) {
      updateReleaseSaveAllButton();
      return;
    }
    // Match floor-monitor editing: branch into an isolated edit workspace first.
    // This saves the correction-release changes as an unofficial draft only.
    if (!await requireDraftEditWorkspaceAccess()) {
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
      const releaseOffset = row && typeof getSchoolWorkingDayOffset === 'function'
        ? getSchoolWorkingDayOffset(String(row.examDate || ''), date) : null;
      if (!row || row.policyLocked === true || !validDate ||
          releaseOffset === null || releaseOffset < 0) {
        const minimum = row && typeof getSchoolWorkingDayDate === 'function'
          ? getSchoolWorkingDayDate(String(row.examDate || ''), 0).replace(/-/g, '/') : '';
        const message = !validDate
          ? 'أدخل تاريخاً تقويمياً صحيحاً يحدده مدير النظام.'
          : 'اختر يوم عمل بعد الاختبار؛ لا يمكن اعتماد تاريخ خارج أيام العمل التالية للاختبار.';
        setStatus(message, 'bad');
        showToast('تعذر الاعتماد: ' + message, 'warning');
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
      const scheduleRows = Array.isArray(state.gradingReleaseSchedule) ? state.gradingReleaseSchedule : [];
      const invalidEdited = edits.map(([key]) => scheduleRows.find(row => String(row.key) === key))
        .filter(row => !row || row.status !== 'released');
      const invalidCohorts = edits.map(([key]) => scheduleRows.find(row => String(row.key) === key))
        .filter(Boolean)
        .filter(row => scheduleRows.some(item =>
          String(item.groupId || '') === String(row.groupId || '') &&
          String(item.stageId || '') === String(row.stageId || '') &&
          item.status === 'invalid'
        ));
      if (invalidEdited.length || invalidCohorts.length) {
        state.gradingReleaseDecisions = previous.gradingReleaseDecisions;
        state.distributionDirty = previous.distributionDirty;
        state.lastOptimizationDiagnostics = previous.lastOptimizationDiagnostics;
        state.pendingDistributionProposal = previous.pendingDistributionProposal;
        state.auditLog = previous.auditLog;
        recomputeDerivedState();
        const reason = invalidEdited[0]?.statusLabel ||
          invalidCohorts[0]?.statusLabel ||
          'تتعارض تواريخ التفريغ مع استحقاق آخر للمجموعة نفسها.';
        setStatus(reason, 'bad');
        showToast('لم تُحفظ تواريخ التفريغ: ' + reason, 'warning');
        return;
      }
      const localSaved = saveCorrectionReleaseDraft(
        'حفظ ' + edits.length + ' من مواعيد تفريغ المواد للتصحيح في مسودة غير معتمدة.'
      );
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
        setStatus('تم حفظ تعديلات التفريغ في مسودة المعاينة سحابياً. لم تتغير النسخة الرسمية حتى اعتماد المعاينة.', 'good');
        showToast('تم حفظ تعديلات التفريغ في المعاينة غير الرسمية.', 'success');
      } else {
        const message = examCloudConflict
          ? 'تعذر حفظ مسودة التفريغ بسبب تعارض النسخة السحابية. بقيت النسخة الرسمية كما هي، واحتُفظ بنسخة الاسترداد للمراجعة.'
          : (saved?.error || 'لم يصل تأكيد حفظ مسودة التفريغ؛ بقيت النسخة الرسمية كما هي واحتُفظت تعديلات المعاينة محلياً.');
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
    if (!requireExamManagePermission() || examCloudAccess?.isGeneralAdmin !== true) {
      if (examCloudConflict) {
        showToast('هناك تعارض في النسخة السحابية. نزّل النسخة المحلية وراجعها قبل فتح إعدادات التوزيع.', 'warning');
        return false;
      }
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

  async function saveGradingReleaseDecision(key, status, selectedDate, options = {}) {
    if (!canEditGradingRelease()) {
      showToast('تحديد تفريغ المواد متاح لمدير النظام فقط.', 'warning');
      renderGradingReleaseControls();
      return;
    }
    // Automatically open/resume the same isolated edit workspace used by
    // floor-monitor management before mutating any correction-release decision.
    if (!await requireDraftEditWorkspaceAccess()) {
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
        return false;
      }
      const releaseOffset = typeof getSchoolWorkingDayOffset === 'function'
        ? getSchoolWorkingDayOffset(String(row.examDate || ''), date) : null;
      if (releaseOffset === null || releaseOffset < 0) {
        const minimum = typeof getSchoolWorkingDayDate === 'function'
          ? getSchoolWorkingDayDate(String(row.examDate || ''), 0).replace(/-/g, '/') : '';
        showToast('اختر يوم عمل بعد الاختبار؛ لا يمكن اعتماد تاريخ خارج أيام العمل التالية للاختبار.', 'warning');
        return false;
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
      if (status === 'release') {
        const refreshedRows = Array.isArray(state.gradingReleaseSchedule) ? state.gradingReleaseSchedule : [];
        const refreshed = refreshedRows.find(item => String(item.key) === String(row.key));
        const conflictingCohortRows = refreshedRows.filter(item =>
          String(item.groupId || '') === String(row.groupId || '') &&
          String(item.stageId || '') === String(row.stageId || '') &&
          item.status === 'invalid'
        );
        if (!refreshed || refreshed.status !== 'released' || conflictingCohortRows.length) {
          state.gradingReleaseDecisions = previousDecisionState.gradingReleaseDecisions;
          state.distributionDirty = previousDecisionState.distributionDirty;
          state.lastOptimizationDiagnostics = previousDecisionState.lastOptimizationDiagnostics;
          state.pendingDistributionProposal = previousDecisionState.pendingDistributionProposal;
          state.auditLog = previousDecisionState.auditLog;
          recomputeDerivedState();
          const message = refreshed?.statusLabel ||
            conflictingCohortRows[0]?.statusLabel ||
            'يتعارض التاريخ مع استحقاق آخر للمجموعة نفسها؛ لم يُحفظ قرار التفريغ.';
          setStatus(message, 'bad');
          showToast(message, 'warning');
          return false;
        }
      }
      const localSaved = saveCorrectionReleaseDraft(status === 'release'
        ? 'تحديد تفريغ ' + row.subjectLabel + ' — ' + row.stageLabel + ' بتاريخ ' + decision.date
        : 'تحديد «لا تفريغ» لمادة ' + row.subjectLabel + ' — ' + row.stageLabel);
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
          ? 'تم حفظ تاريخ التفريغ في مسودة المعاينة لهذه المادة والمرحلة فقط. لم يتغير السجل الرسمي حتى الاعتماد.'
          : 'تم حفظ قرار «لا تفريغ» في مسودة المعاينة لهذه المادة والمرحلة فقط. لم يتغير السجل الرسمي حتى الاعتماد.';
        setStatus(message, 'good');
        showToast('تم حفظ قرار التفريغ في المعاينة غير الرسمية.', 'success');
        return true;
      } else {
        const message = examCloudConflict
          ? 'تعذر حفظ قرار التفريغ في المسودة بسبب تعارض النسخة السحابية. لم تتغير النسخة الرسمية.'
          : (saved?.error || 'احتُفظ بقرار التفريغ محلياً كمسودة، لكن لم يصل تأكيد الحفظ السحابي. لم تتغير النسخة الرسمية.');
        setStatus(message, 'bad');
        showToast(message, 'error');
        return false;
      }
    } catch (error) {
      const message = error?.message || 'تعذر تأكيد حفظ قرار التفريغ سحابياً.';
      setStatus('احتُفظ بالقرار في النسخة المحلية للمراجعة، ولم يتأكد حفظه سحابياً: ' + message, 'bad');
      showToast(message, 'error');
      return false;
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
      if (run) run.classList.toggle('hidden', !freshDistributionWorkspaceActive());
      if (approve) approve.disabled = true;
      if (discard) discard.disabled = true;
      if (run) run.disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true ||
        saving || !freshDistributionWorkspaceActive();
      return;
    }
    panel.classList.remove('hidden');
    const metrics = proposal.metrics || {};
    const releaseRows = proposal.releasePlan?.scheduleRows || [];
    const standbyPlan = proposal.standbyPlan || { periods:[], shortages:[] };
    const standbyHtml = (standbyPlan.periods || []).map(period =>
      '<li><strong>' + esc(period.date) + ' — ' + esc(period.label) + '</strong>: الأساسي ' +
      period.basic.length + '/' + period.required + '، الإضافي ' + period.additional.length +
      (period.shortage ? '، عجز ' + period.shortage : '') + '</li>'
    ).join('');
    const invalidatedPins = proposal.optimizationDiagnostics?.invalidatedManualPins || [];
    const grade12Diagnostics = proposal.grade12Diagnostics || {};
    const grade12Recipients = grade12Diagnostics.recipients || [];
    const grade12InvalidatedPins = grade12Diagnostics.invalidatedManualPins || [];
    const pinReasonLabels = {
      seat_no_longer_required: 'المقعد الثاني لم يعد مطلوباً وفق الإعداد الحالي',
      duplicate_within_committee: 'المعلم مثبت مرتين داخل اللجنة نفسها',
      duplicate_grade12_manual_pin: 'المعلم مثبت في أكثر من لجنة للصف الثاني عشر',
      teacher_not_in_current_roster: 'المعلم لم يعد موجوداً في دليل المعلمين الحالي',
      ineligible_under_current_policy: 'المعلم غير مؤهل وفق جنسية اليوم أو المادة أو الاستثناءات أو التفريغ',
      same_day_duplicate_manual_pin: 'المعلم مثبت في أكثر من لجنة في اليوم نفسه'
    };
    const invalidatedPinsHtml = invalidatedPins.map(pin =>
      '<li>اللجنة ' + esc(pin.committeeUid || '') + ' — ' +
      (pin.role === 'inv2' ? 'المقعد الثاني' : 'المقعد الأول') + ': ' +
      esc(pinReasonLabels[pin.reason] || 'التثبيت لا يطابق القيود الحالية') + '</li>'
    ).join('');
    const grade12InvalidatedHtml = grade12InvalidatedPins.map(pin =>
      '<li>لجنة الثاني عشر ' + esc(pin.committeeUid || '') + ' — ' +
      (pin.role === 'inv2' ? 'المقعد الثاني' : 'المقعد الأول') + ': ' +
      esc(pinReasonLabels[pin.reason] || 'التثبيت لا يطابق القيود الحالية') + '</li>'
    ).join('');
    const grade12RecipientsHtml = grade12Recipients.map(item =>
      '<li><strong>' + esc(item.name || item.id) + '</strong> — النصاب الأساسي ' +
      Number(item.coreHours || 0).toFixed(1) + ' س + مدفوع ' +
      Number(item.paidHours || 0).toFixed(1) + ' س = ' +
      Number(item.projectedHours || 0).toFixed(1) + ' س</li>'
    ).join('');
    const grade12PreservedHtml = grade12Diagnostics.preservedExistingAssignments === true
      ? '<li>تم الحفاظ على ' + Number(grade12Diagnostics.assignedCommitteeCount || 0) +
        ' من أصل ' + Number(grade12Diagnostics.committeeCount || 0) +
        ' لجنة مدفوعة سابقة كما هي؛ لا يعاد توزيعها ضمن موازنة 9–11.</li>'
      : '';
    const grade12BalanceWarningsHtml = (grade12Diagnostics.balanceWarnings || []).map(warning =>
      '<li>' + esc(warning) + '</li>'
    ).join('');
    const releaseHtml = releaseRows.map(row =>
      '<li><strong>' + esc(row.subjectLabel || row.groupLabel) + '</strong> — ' +
      esc(row.stageLabel || row.stageLabels?.join(' + ') || '') + ' — ' +
      esc(row.examDateLabel || '') + ' — ' + esc(row.releaseDateLabel || row.statusLabel || '') +
      '</li>'
    ).join('');
    panel.innerHTML =
      '<div class="edm-proposal-heading"><strong>مقترح توزيع — لم يُحفظ بعد</strong>' +
      '<span>' + esc(proposal.createdAt || '') + '</span></div>' +
      '<p id="edm-proposal-summary">اللجان: ' + proposal.committees.length +
      ' • عدالة الساعات: ' + Number(metrics.hoursPct || 0) + '%' +
      ' • عدالة الأيام: ' + Number(metrics.daysPct || 0) + '%' +
      ' • عدالة الفترات: ' + Number(metrics.afternoonPct || 0) + '%' +
      ' • السلامة: ' + Number(metrics.safetyPct || 0) + '%' +
      '</p>' +
      (invalidatedPins.length
        ? '<details class="edm-invalidated-pins"><summary>تثبيتات يدوية استُبعدت وأُعيد توزيع مقاعدها (' +
          invalidatedPins.length + ')</summary><ul>' + invalidatedPinsHtml + '</ul></details>'
        : '') +
      '<details><summary>' + (grade12Diagnostics.preservedExistingAssignments === true
        ? 'الصف الثاني عشر المدفوع — التكليفات محفوظة'
        : 'موازنة الثاني عشر المدفوعة — المستوى المستهدف ' + Number(grade12Diagnostics.targetCoreHours || 0).toFixed(1) + ' ساعة') + '</summary><ul>' +
      (grade12RecipientsHtml || grade12PreservedHtml || '<li>لا توجد لجان مدفوعة نشطة للصف الثاني عشر.</li>') +
      '</ul>' +
      (grade12Recipients.length
        ? (grade12BalanceWarningsHtml
          ? '<p>ملاحظات موازنة النصاب:</p><ul>' + grade12BalanceWarningsHtml + '</ul>'
          : '<p>اكتمل مستوى الموازنة المستهدف ضمن هامش الزيادة المقبول.</p>')
        : '') +
      (grade12InvalidatedPins.length
        ? '<p>تثبيتات الثاني عشر المستبعدة:</p><ul>' + grade12InvalidatedHtml + '</ul>'
        : '') + '</details>' +
      '<details><summary>عرض خطة التفريغ المحسوبة من الجدول الحالي</summary><ul>' +
      (releaseHtml || '<li>لا توجد استحقاقات تفريغ حسب مواد الجدول الحالي.</li>') +
      '</ul></details>' +
      '<details><summary>الاحتياط الأساسي والإضافي حسب الفترات</summary><ul>' +
      (standbyHtml || '<li>لا توجد فترات احتياط في جدول الاختبارات الحالي.</li>') +
      '</ul><p>اختير الاحتياط الأساسي من المؤهلين الأعلى في ساعات المراقبة الفعلية. لا يُحتسب له نصاب لجنة ما لم يُكلّف فعلياً.</p></details>' +
      '<p class="edm-proposal-note">المعاينة لم تغيّر الجدول الرسمي أو التكليفات المحفوظة. الاعتماد والحفظ يتطلبان حساب مدير النظام العام.</p>' +
      '<div class="edm-proposal-actions"><button id="edm-proposal-approve" type="button">اعتماد المقترح وحفظه</button>' +
      '<button id="edm-proposal-discard" type="button">إلغاء المعاينة</button></div>';
    approve = byId('edm-proposal-approve');
    discard = byId('edm-proposal-discard');
    if (approve) {
      approve.disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true || saving;
    }
    if (discard) discard.disabled = saving;
    if (run) { run.disabled = true; run.classList.add('hidden'); }
  }

  function refreshProposalMetricsOnly() {
    const proposal=activeProposal();
    const panel=byId('edm-proposal-notice');
    const summary=panel?.querySelector('#edm-proposal-summary');
    if(!proposal||!summary)return;
    const metrics=proposal.metrics||{};
    summary.textContent='اللجان: '+proposal.committees.length+
      ' • عدالة الساعات: '+Number(metrics.hoursPct||0)+'%'+
      ' • عدالة الأيام: '+Number(metrics.daysPct||0)+'%'+
      ' • عدالة الفترات: '+Number(metrics.afternoonPct||0)+'%'+
      ' • السلامة: '+Number(metrics.safetyPct||0)+'%';
  }

  function renderStandbyPolicyControl() {
    const input = byId('edm-standby-required');
    if (!input) return;
    const value = Number.isSafeInteger(Number(state.standbyRequiredPerPeriod))
      ? Math.max(0, Math.min(5, Number(state.standbyRequiredPerPeriod))) : 1;
    input.value = String(value);
    const editable = freshDistributionWorkspaceActive() &&
      canManage() && examCloudAccess?.isGeneralAdmin === true &&
      !saving && !activeProposal();
    input.disabled = !editable;
    input.title = editable
      ? 'يُطبق العدد على كل فترة اختبار نشطة في التوزيع الجديد.'
      : 'يُحدد عدد الاحتياط قبل احتساب مقترح التوزيع الجديد.';
  }
  function saveStandbyRequiredPerPeriod(rawValue) {
    if (!freshDistributionWorkspaceActive() || !canManage() ||
        examCloudAccess?.isGeneralAdmin !== true || saving || activeProposal()) {
      renderStandbyPolicyControl();
      showToast('يمكن تغيير عدد الاحتياط داخل مساحة توزيع جديدة قبل احتساب المقترح فقط.', 'warning');
      return false;
    }
    const next = Number(rawValue);
    if (!Number.isSafeInteger(next) || next < 0 || next > 5) {
      renderStandbyPolicyControl();
      showToast('عدد الاحتياط الأساسي يجب أن يكون عدداً صحيحاً من صفر إلى خمسة لكل فترة.', 'warning');
      return false;
    }
    const previous = Number(state.standbyRequiredPerPeriod ?? 1);
    if (next === previous) return true;
    const previousDirty = state.distributionDirty;
    const previousProposal = state.pendingDistributionProposal;
    const previousDiagnostics = state.lastOptimizationDiagnostics;
    const previousAudit = Array.isArray(state.auditLog) ? state.auditLog.slice() : state.auditLog;
    state.standbyRequiredPerPeriod = next;
    const saved = markDistributionDirty('تغيير عدد الاحتياط الأساسي لكل فترة إلى ' + next);
    if (saved !== true) {
      state.standbyRequiredPerPeriod = previous;
      state.distributionDirty = previousDirty;
      state.pendingDistributionProposal = previousProposal;
      state.lastOptimizationDiagnostics = previousDiagnostics;
      state.auditLog = previousAudit;
      renderStandbyPolicyControl();
      showToast('تعذر حفظ عدد الاحتياط؛ أُعيدت القيمة السابقة.', 'error');
      return false;
    }
    renderManager();
    showToast('تم حفظ إعداد الاحتياط الأساسي. أعد احتساب المقترح لتحديث الاحتياط لكل فترة.', 'success');
    return true;
  }
  function applyManagerView(view, workspaceMode) {
    const selected = ['home','workspace','settings'].includes(view) ? view : 'home';
    managerView = selected;
    const activeMode = workspaceMode || window.ExamDistributionWorkspace?.activeMode || '';
    byId('edm-home-view')?.classList.toggle('hidden', selected !== 'home');
    byId('edm-main-view')?.classList.toggle('hidden', selected === 'home');
    byId('edm-workspace-view')?.classList.toggle('hidden', selected !== 'workspace');
    byId('edm-settings-view')?.classList.toggle('hidden', selected !== 'settings');
    const title = byId('edm-main-title');
    if (title) {
      title.textContent = selected === 'settings'
        ? 'إعدادات التوزيع'
        : (selected === 'workspace'
          ? (activeMode === 'new' ? 'توزيع جديد — معاينة المقترح' : 'تعديل التوزيع المعتمد')
          : 'إدارة توزيع المراقبة');
    }
    const workspaceTitle = byId('edm-workspace-view-title');
    const workspaceDescription = byId('edm-workspace-view-description');
    if (workspaceTitle) workspaceTitle.textContent =
      activeMode === 'new' ? 'توزيع جديد' : 'تعديل التوزيع المعتمد';
    if (workspaceDescription) workspaceDescription.textContent =
      activeMode === 'new'
        ? 'تُعرض هنا معاينة التوزيع الذي ولّدته الخوارزمية الحالية. لا يتغير التوزيع الرسمي قبل الاعتماد الصريح.'
        : 'كشف رصد الساعات ومحرر اللجان يقرآن المسودة نفسها؛ لا يتغير التوزيع الرسمي حتى اعتماد التعديلات.';
  }

  async function openWorkspaceFromLanding(mode) {
    if (!['new','edit'].includes(mode) || !requireExamManagePermission()) return false;
    if (examCloudConflict) {
      showToast('هناك تعارض في النسخة السحابية. نزّل النسخة المحلية وراجعها قبل بدء مساحة التعديل.', 'warning');
      return false;
    }
    if (mode === 'new' && examCloudAccess?.isGeneralAdmin !== true) {
      showToast('إنشاء توزيع جديد متاح لمدير النظام العام فقط.', 'warning');
      return false;
    }
    const workspace = window.ExamDistributionWorkspace;
    if (!workspace) {
      showToast('مساحة التوزيع غير متاحة في هذه النسخة.', 'error');
      return false;
    }
    let opened = false;
    try {
      if (workspace.activeMode === mode) opened = true;
      else if (workspace.activeMode) opened = await workspace.switchTo(mode);
      else opened = await workspace.begin(mode);
    } catch (error) {
      showToast(error?.message || 'تعذر فتح مساحة التوزيع المطلوبة. بقي التوزيع الرسمي دون تغيير.', 'error');
      return false;
    }
    if (opened !== true) return false;

    openManager('workspace');
    window.ExamInteractiveAssignmentEditor?.setView?.(mode === 'edit' ? 'matrix' : 'board');
    window.ExamInteractiveAssignmentEditor?.render?.();

    // A fresh distribution starts the existing allocation engine in proposal
    // mode. The resulting proposal remains a draft and is not saved or approved.
    // The administrator explicitly starts allocation from the workspace action;
    // merely entering the new-distribution area must not calculate or save anything.
    return true;
  }

  async function openSettingsFromLanding() {
    if (!requireExamManagePermission()) {
      showToast('لا تملك صلاحية الاطلاع على إعدادات التوزيع.', 'warning');
      return false;
    }
    if (examCloudConflict) {
      showToast('هناك تعارض في النسخة السحابية. نزّل النسخة المحلية وراجعها قبل فتح إعدادات التوزيع.', 'warning');
      return false;
    }
    // Delegated exam managers may inspect the shared-group and roster settings
    // without starting or mutating a workspace. Every setting editor, delete
    // action, release decision and special-committee control is independently
    // disabled unless the signed-in user is the General Admin.
    if (examCloudAccess?.isGeneralAdmin !== true) {
      if (examCloudAccess?.canManage !== true) {
        showToast('إعدادات التوزيع متاحة للمدير العام أو مدير الاختبارات المفوض للعرض فقط.', 'warning');
        return false;
      }
      openManager('settings');
      return true;
    }
    // Settings opens on the approved view. Reserve management is an
    // independent ledger and must not create or resume a distribution draft.
    // Floor-monitor edits create their own edit workspace only when saved.
    openManager('settings');
    return true;
  }

  function renderManager() {
    if (!root()) return;
    if (managerView === 'workspace') {
      renderProposalNotice();
      renderDates();
      if (activeDate) renderDetails(activeDate);
    } else if (managerView === 'settings') {
      renderGlobalFloorMonitorOrphans();
      renderStandbyPolicyControl();
      renderSharedMonitoringGroups();
      renderPolicySettings();
      renderPreDistributionSettings();
      window.ExamSpecialCommittee?.render();
    }
    renderGradingReleaseControls();
    const button = byId('edm-auto-run');
    if (button) button.disabled = !canManage() || examCloudAccess?.isGeneralAdmin !== true ||
      saving || !freshDistributionWorkspaceActive() || !!activeProposal();
    const releaseAnalyzeButton=byId('edm-release-analyze');
    if(releaseAnalyzeButton)releaseAnalyzeButton.disabled=!(canManage()&&examCloudAccess?.isGeneralAdmin===true)||saving;
    root().classList.toggle('edm-readonly', !canManage());
  }
  function openManager(view) {
    if (!root()) return;
    if (examCloudAccess?.canManage === true && !requireExamManagePermission()) return;
    // Edit entry reuses the hydrated official snapshot. Only a new workspace
    // needs its derived proposal projections refreshed before the editor opens.
    const activeMode = window.ExamDistributionWorkspace?.activeMode;
    if (activeMode === 'new') recomputeDerivedState();
    root().classList.remove('hidden');
    document.body.classList.add('edm-manager-open');
    activeDate = '';
    byId('edm-details-panel')?.classList.add('hidden');
    byId('edm-dates-panel')?.classList.remove('hidden');
    const nextView = view || (activeMode ? 'workspace' : 'home');
    applyManagerView(nextView, activeMode);
    renderManager();
    // The interactive editor is created only after the manager is visible.
    window.ExamInteractiveAssignmentEditor?.render?.();
    setStatus(state.distributionDirty ? 'التوزيع يحتاج إلى إعادة اعتماد' : 'بيانات الكنترول الحالية',
      state.distributionDirty ? 'warn' : 'neutral');
  }
  function closeManager() {
    root()?.classList.add('hidden');
    document.body.classList.remove('edm-manager-open');
  }
  function cloneAssignments(source) {
    return Array.isArray(source) ? source.map(item => ({
      ...item, inv1: item.inv1 ? { ...item.inv1 } : null, inv2: item.inv2 ? { ...item.inv2 } : null,
      manualSameDayAssignmentOverrideTeacherIds:Array.isArray(item.manualSameDayAssignmentOverrideTeacherIds)
        ? item.manualSameDayAssignmentOverrideTeacherIds.slice() : [],
      manualCorrectionAfternoonOverrideTeacherIds:Array.isArray(item.manualCorrectionAfternoonOverrideTeacherIds)
        ? item.manualCorrectionAfternoonOverrideTeacherIds.slice() : [],
      dashboardManualOverride:item.dashboardManualOverride ? { ...item.dashboardManualOverride } : item.dashboardManualOverride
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

  // Keep marker membership tied to the actual occupied seat. Removing one
  // member of a same-day group must not erase the remaining valid group.
  function clearRemovedSeatExceptionMarkers(rows, target, teacherId) {
    const id = String(teacherId || '');
    if (!id) return;
    for (const field of ['adminManualDutyOverrideTeacherIds',
      'manualCorrectionAfternoonOverrideTeacherIds','manualSameDayAssignmentOverrideTeacherIds']) {
      target[field] = (target[field] || []).filter(value => String(value) !== id);
    }
    const sameDate = rows.filter(item => dayKey(item.date) === dayKey(target.date));
    const remaining = sameDate.filter(item =>
      [item.inv1?.id,item.inv2?.id].some(value => String(value || '') === id));
    if (remaining.length <= 1) {
      sameDate.forEach(item => {
        item.manualSameDayAssignmentOverrideTeacherIds =
          (item.manualSameDayAssignmentOverrideTeacherIds || []).filter(value => String(value) !== id);
      });
    }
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
    if ((externalRecord || committee[slot]?.externalManual === true) &&
        !canUseAdminPageDutyExceptions()) {
      setStatus('إضافة الاسم الخارجي أو تعديله أو حذفه متاحة لمدير النظام داخل وضع التعديل فقط.', 'bad');
      return;
    }
    if (!externalRecord && (committee[slot]?.id || '') === selectedId) return;
    const savedSeat = (state.assignments || []).find(item => item.uid === uid) || committee;
    const previousId = String(committee[slot]?.id || '');
    if (previousId && !canUseAdminPageDutyExceptions() &&
        ['adminManualDutyOverrideTeacherIds','manualCorrectionAfternoonOverrideTeacherIds',
          'manualSameDayAssignmentOverrideTeacherIds'].some(field =>
          (savedSeat[field] || []).map(String).includes(previousId))) {
      setStatus('لا يمكن تغيير مقعد مرتبط باستثناء إداري قائم إلا بواسطة مدير النظام.', 'bad');
      renderManager();
      return;
    }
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
    const isSeatVacancyViolation = message =>
      /^نقص المراقب الأول في /.test(String(message)) ||
      /^نقص مراقبين في /.test(String(message));
    const previousHardViolations = new Set((state.lastValidation?.violations || [])
      .filter(message => !isSeatVacancyViolation(message)));
    const target = state.assignments.find(item => item.uid === uid);
    if (!target) {
      state.assignments = oldAssignments;
      setStatus('تعذر فتح سجل اللجنة للتعديل.', 'bad');
      return;
    }

    const previousAssignedTeacherId = target[slot] && target[slot].externalManual !== true
      ? String(target[slot].id || '') : '';
    const selectedTeacherId = selected && selected.externalManual !== true
      ? String(selected.id || '') : '';
    target[slot] = selected ? (selected.externalManual === true ? { ...selected } : toTeacherAssignmentRecord(selected)) : null;
    if (previousAssignedTeacherId && previousAssignedTeacherId !== selectedTeacherId) {
      clearRemovedSeatExceptionMarkers(state.assignments, target, previousAssignedTeacherId);
    }
    if (selectedTeacherId) {
      const assignedRows = state.assignments.filter(item =>
        dayKey(item.date) === dayKey(target.date) &&
        [item.inv1?.id,item.inv2?.id].some(value => String(value || '') === selectedTeacherId));
      if (assignedRows.length === 2 && canUseTwoPeriodCommitteeException(selected, target, state.assignments)) {
        assignedRows.forEach(item => {
          item.manualSameDayAssignmentOverrideTeacherIds = [...new Set([
            ...(item.manualSameDayAssignmentOverrideTeacherIds || []).map(String), selectedTeacherId
          ])];
        });
      }
      const correctionOverride = canUseSecondPeriodCorrectionOverride(selected, target);
      if (correctionOverride && ConstraintValidator.isGradingReleaseDay(
          selected, target.date, activeProposal()?.releaseMap || state.coreReleaseMap || {})) {
        target.manualCorrectionAfternoonOverrideTeacherIds = [...new Set([
          ...(target.manualCorrectionAfternoonOverrideTeacherIds || []).map(String), selectedTeacherId
        ])];
      } else {
        target.manualCorrectionAfternoonOverrideTeacherIds =
          (target.manualCorrectionAfternoonOverrideTeacherIds || []).filter(id => String(id) !== selectedTeacherId);
      }
    }
    // External names are committee-only records, never teacher-directory IDs.
    // Do not serialize them into the allocator's teacher lock map.
    const firstId = target.inv1 && target.inv1.externalManual !== true ? target.inv1.id : null;
    const secondId = target.inv2 && target.inv2.externalManual !== true ? target.inv2.id : null;
    if (firstId || secondId) state.lockedCommittees[uid] = { inv1Id: firstId || null, inv2Id: secondId || null };
    else delete state.lockedCommittees[uid];

    recomputeDerivedState();
    const introducedHardViolations = (state.lastValidation?.violations || [])
      .filter(message => !isSeatVacancyViolation(message) && !previousHardViolations.has(message));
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
      const editingDraft = window.ExamDistributionWorkspace?.activeMode === 'edit';
      logAudit(editingDraft ? 'حفظ تعديل مسودة التوزيع' :
        hasVacancies ? 'حفظ توزيع أولي مع مقاعد شاغرة' : 'اعتماد توزيع يدوي',
        editingDraft
          ? 'حُفظ تعديل المسودة دون إعادة توزيع؛ لا يصبح رسمياً إلا بعد تأكيد اعتماد التعديلات.'
          : hasVacancies
            ? 'حُفظ التوزيع دون تعارض؛ بقيت مقاعد مراقب ثانٍ محددة للاستكمال اليدوي دون إعادة توزيع اللجان الأخرى.'
            : 'اكتملت مقاعد جميع اللجان واجتاز التوزيع اليدوي التحقق المستقل دون تشغيل خوارزمية التوزيع الآلي.');
    } else {
      state.distributionDirty = true;
    }

    logAudit('تعديل يدوي للمراقبة', (target.committeeLabel || target.uid) + ' — ' +
      (slot === 'inv1' ? 'المراقب الأول: ' : 'المراقب الثاني: ') + (selected?.name || 'إلغاء التعيين'));
    if (selectedTeacherId && (target.manualSameDayAssignmentOverrideTeacherIds || []).includes(selectedTeacherId)) {
      logAudit('استثناء إداري لفترتين', (selected?.name || selectedTeacherId) +
        ' — تكليف في الفترة الأولى والثانية دون تداخل زمني.');
    }
    if (selectedTeacherId && (target.manualCorrectionAfternoonOverrideTeacherIds || []).includes(selectedTeacherId)) {
      logAudit('استثناء إداري لتفريغ التصحيح', (selected?.name || selectedTeacherId) +
        ' — مراقبة الفترة الثانية مع بقاء تفريغ التصحيح الصباحي.');
    }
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
        const remainingVacancies = state.lastValidation?.missingSecondSeats || [];
      if (!state.distributionDirty && remainingVacancies.length) {
        const warning = 'حُفظ التعديل اليدوي دون إعادة توزيع بقية اللجان. بقي ' +
          remainingVacancies.length + ' لجنة تحتاج استكمال المراقب الثاني؛ الطباعة متاحة مع إظهار المقعد غير المستكمل.';
        setStatus(warning, 'warn');
        showToast(warning, 'warning');
      } else if (!state.distributionDirty) {
        if (window.ExamDistributionWorkspace?.activeMode === 'edit') {
          setStatus('تم حفظ مسودة التعديل سحابياً. اضغط حفظ واعتماد التعديلات الرسمية لنشرها في الكشوف.', 'good');
          showToast('تم حفظ المسودة؛ لم يتغير التوزيع الرسمي بعد.', 'success');
        } else {
          setStatus('تم اعتماد التوزيع اليدوي وحفظه سحابياً بعد اكتمال اللجان.', 'good');
          showToast('تم اعتماد التوزيع اليدوي وحفظه سحابياً. لم تُشغّل خوارزمية التوزيع الآلي.', 'success');
        }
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

  async function saveCommitteeSeatCountOverride(uid, mode) {
    if (!canUseAdminPageDutyExceptions() || !requireExamManageAccess() || saving) return false;
    const source = records().find(item => String(item.uid) === String(uid));
    if (!source || !['1','default'].includes(String(mode))) return false;
    const setSingle = String(mode) === '1';
    if (setSingle && Number(source.dashboardManualOverride?.requiredMonitorCount) === 1) return true;
    if (!setSingle && !source.dashboardManualOverride) return true;

    ensureAssignmentRows();
    recomputeDerivedState();
    const oldAssignments = cloneAssignments(state.assignments);
    const oldLocks = { ...(state.lockedCommittees || {}) };
    const oldAudit = Array.isArray(state.auditLog) ? state.auditLog.slice() : [];
    const oldDiagnostics = state.lastOptimizationDiagnostics;
    const oldMeta = {
      dirty:state.distributionDirty, version:state.distributionVersion,
      lastDistributedAt:state.lastDistributedAt
    };
    const previousHardViolations = new Set((state.lastValidation?.violations || []));
    const target = state.assignments.find(item => String(item.uid) === String(uid));
    if (!target) return false;
    if (setSingle) {
      const removedTeacherId = target.inv2?.externalManual !== true ? target.inv2?.id : null;
      target.dashboardManualOverride = { requiredMonitorCount:1, nationalityOverride:false };
      target.requiredMonitorCount = 1;
      target.inv2 = null;
      clearRemovedSeatExceptionMarkers(state.assignments, target, removedTeacherId);
    } else {
      delete target.dashboardManualOverride;
      // Do not fall back to the cached one-seat value when the stage has no
      // explicit date-specific setting: restore the original stage policy.
      target.requiredMonitorCount = getRequiredMonitorCount({
        ...target, requiredMonitorCount:undefined, dashboardManualOverride:null
      });
    }
    const firstId = target.inv1 && target.inv1.externalManual !== true ? target.inv1.id : null;
    const secondId = target.inv2 && target.inv2.externalManual !== true ? target.inv2.id : null;
    if (firstId || secondId) state.lockedCommittees[uid] = {inv1Id:firstId || null,inv2Id:secondId || null};
    else delete state.lockedCommittees[uid];
    recomputeDerivedState();
    const isSeatVacancyViolation = message =>
      /^نقص المراقب الأول في /.test(String(message)) || /^نقص مراقبين في /.test(String(message));
    const introduced = (state.lastValidation?.violations || []).filter(message =>
      !isSeatVacancyViolation(message) && !previousHardViolations.has(message));
    if (introduced.length) {
      state.assignments = oldAssignments;
      state.lockedCommittees = oldLocks;
      state.auditLog = oldAudit;
      state.lastOptimizationDiagnostics = oldDiagnostics;
      recomputeDerivedState();
      setStatus('تعذر تطبيق الاستثناء بسبب تعارض: ' + introduced[0], 'bad');
      renderManager();
      return false;
    }
    const vacancies = state.lastValidation?.missingSecondSeats || [];
    state.lastOptimizationDiagnostics = null;
    if (state.lastValidation?.ok === true) {
      state.distributionDirty = false;
      state.distributionVersion = Number(state.distributionVersion || 0) + 1;
      state.lastDistributedAt = SecurityUtils.nowStamp();
    } else {
      state.distributionDirty = true;
    }
    logAudit('استثناء عدد مراقبي لجنة', (target.committeeLabel || target.uid) + ' — ' +
      (setSingle ? 'اعتماد مراقب واحد لهذه اللجنة فقط' : 'استعادة الإعداد الأصلي لهذه اللجنة'));
    saving = true;
    const currentSave = ++saveSequence;
    setStatus('جارٍ حفظ استثناء عدد المراقبين...', 'busy');
    renderManager();
    let result = null;
    try {
      if (StorageManager.save() !== true) throw new Error('تعذر حفظ نسخة الاسترداد المحلية.');
      result = await flushExamCloudSave();
    } catch (error) {
      state.assignments = oldAssignments;
      state.lockedCommittees = oldLocks;
      state.auditLog = oldAudit;
      state.lastOptimizationDiagnostics = oldDiagnostics;
      state.distributionDirty = oldMeta.dirty;
      state.distributionVersion = oldMeta.version;
      state.lastDistributedAt = oldMeta.lastDistributedAt;
      recomputeDerivedState();
      result = {ok:false,error:error?.message || 'تعذر حفظ الاستثناء.'};
    } finally {
      if (currentSave === saveSequence) saving = false;
    }
    if (currentSave !== saveSequence) return false;
    saving = false;
    if (result?.ok === true && !examCloudPendingPayload && !examCloudConflict) {
      recomputeDerivedState();
      renderAll();
      renderManager();
      const message = vacancies.length
        ? 'تم حفظ الإعداد لهذه اللجنة فقط. توجد ' + vacancies.length + ' لجنة أخرى تحتاج استكمال المراقب الثاني.'
        : 'تم حفظ الإعداد لهذه اللجنة فقط دون تغيير الإعداد العام.';
      setStatus(message, vacancies.length ? 'warn' : 'good');
      showToast(message, vacancies.length ? 'warning' : 'success');
      return true;
    }
    const message = examCloudConflict
      ? 'تعارض إصدار الكنترول؛ احتُفظ بنسخة الاسترداد المحلية ولم تُستبدل بيانات الخادم.'
      : result?.error || 'لم يؤكد الخادم حفظ استثناء عدد المراقبين.';
    setStatus(message, 'bad');
    renderManager();
    showToast(message, 'error');
    return false;
  }

  async function runAutoAllocation() {
    if (!requireExamManageAccess() || saving) return;
    if (!freshDistributionWorkspaceActive()) {
      const reason = 'إعادة التوزيع الآلي متاحة في مساحة «توزيع جديد» فقط. في وضع تعديل التوزيع الحالي يمكنك تعديل مقاعد اللجان يدوياً دون تغيير بقية التشكيلة.';
      setStatus(reason, 'warn');
      showToast(reason, 'warning');
      return;
    }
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
    // Refresh the teacher-count mirror from the proposal just produced by the
    // allocation engine, or back to saved assignments when calculation fails.
    if (typeof renderTeachers === 'function') renderTeachers();
    if (!result?.ok) {
      const reason = result?.reason || 'تعذر إنشاء مقترح صالح. لم يتم تغيير التوزيع المحفوظ.';
      setStatus(reason, 'bad');
      showToast(reason, 'error');
      return;
    }
    setStatus('اكتمل المقترح. راجع توزيع اللجان والتفريغ ثم اضغط اعتماد المقترح.', 'good');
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
    if (window.ExamInteractiveAssignmentEditor?.hasStagedSeats?.() === true) {
      const count = window.ExamInteractiveAssignmentEditor?.getStagedSeatCount?.() || 0;
      const reason = 'لا يمكن اعتماد المقترح وفي صندوق تخزين بطاقات اللجان '+count+' مقعداً غير مسند. أعد كل بطاقة إلى مقعدها وأسند لها مراقباً أولاً.';
      setStatus(reason, 'bad');
      showToast(reason, 'error');
      return;
    }
    if (window.ExamInteractiveAssignmentEditor?.hasTemporaryHeldTeachers?.() === true) {
      const count = window.ExamInteractiveAssignmentEditor?.getTemporaryHeldTeacherCount?.() || 0;
      const reason = 'لا يمكن اعتماد المقترح وفي صندوق الحفظ المؤقت '+count+' معلماً لم يُعد إسنادهم. أعد إسنادهم أو أعدهم إلى قائمة بلا تكليف قبل الاعتماد.';
      setStatus(reason, 'bad');
      showToast(reason, 'error');
      return;
    }
    openConfirmModal(
      'اعتماد توزيع الاختبارات وحفظه',
      'سيتم حفظ ' + proposal.committees.length +
      ' لجنة مع مراقبيها بعد فحص التخصصات والتفريغ والعدالة. هل تؤكد الاعتماد؟',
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
    window.ExamInteractiveAssignmentEditor?.resetState?.();
    renderManager();
    if (typeof renderTeachers === 'function') renderTeachers();
    setStatus('تم إلغاء المعاينة دون تغيير التوزيع المحفوظ.', 'neutral');
    showToast('أُلغي المقترح. لم تُحفظ أو تُحذف أي تكليفات.', 'info');
  }

  function bindEvents() {
    byId('tab-grading-release')?.addEventListener('input', trackReleaseDateEdit);
    byId('tab-grading-release')?.addEventListener('change', trackReleaseDateEdit);
    byId('tab-grading-release')?.addEventListener('click', event => {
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
      const analyzeRelease = event.target.closest('#edm-release-analyze');
      if (analyzeRelease) {
        event.preventDefault();
        analyzeGradingReleaseDates();
        return;
      }
      const saveAll = event.target.closest('#edm-release-save-all');
      if (saveAll) {
        event.preventDefault();
        savePendingGradingReleaseDates();
        return;
      }
    });
    byId('edm-shared-group-add')?.addEventListener('click', addSharedMonitoringGroup);
    byId('edm-shared-monitor-groups')?.addEventListener('change', handleSharedGroupChange);
    byId('edm-shared-monitor-groups')?.addEventListener('click', handleSharedGroupClick);
    byId('edm-close')?.addEventListener('click', closeManager);
    byId('edm-back-dates')?.addEventListener('click', showDates);
    byId('edm-auto-run')?.addEventListener('click', runAutoAllocation);
    byId('edm-standby-required')?.addEventListener('change', event =>
      saveStandbyRequiredPerPeriod(event.target.value));
    root()?.addEventListener('change', event => {
      const card = event.target.closest('[data-pre-stage]');
      if (!card) return;
      const scope = event.target.closest('select[data-pre-scope]');
      if (scope) card.querySelector('[data-pre-days]')?.classList.toggle('hidden', scope.value !== 'some');
      const count = event.target.closest('select[data-pre-count]');
      if (count) {
        card.querySelector('[data-pre-nationality-wrap]')?.classList.toggle('hidden', count.value !== '1');
        const nationality = card.querySelector('[data-pre-nationality]');
        if (count.value === '1' && card.dataset.preStage === 'grade9' && nationality && !nationality.value) {
          nationality.value = 'عماني';
        }
      }
    });
    root()?.addEventListener('click', event => {
      const homeAction = event.target.closest('[data-edm-home-action]');
      if (homeAction) {
        event.preventDefault();
        const action = String(homeAction.dataset.edmHomeAction || '');
        if (action === 'edit' || action === 'new') openWorkspaceFromLanding(action);
        else if (action === 'settings') openSettingsFromLanding();
        return;
      }
      if (event.target.closest('#edm-home-back')) {
        event.preventDefault();
        applyManagerView('home');
        return;
      }
      const vacancyOpen = event.target.closest('[data-edm-vacancy-open]');
      if (vacancyOpen) {
        event.preventDefault();
        showDate(vacancyOpen.dataset.edmVacancyDate);
        const uid = String(vacancyOpen.dataset.edmUid || '');
        const row = [...(root()?.querySelectorAll('[data-edm-row]') || [])]
          .find(item => item.getAttribute('data-edm-row') === uid);
        if (row) {
          row.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const secondSeat = row.querySelector('select[data-edm-slot="inv2"]');
          if (secondSeat && !secondSeat.disabled) secondSeat.focus({ preventScroll: true });
        }
        return;
      }
      const globalOrphanRemove = event.target.closest('#edm-floor-monitor-orphans-global [data-edm-floor-monitor-remove]');
      if (globalOrphanRemove) {
        event.preventDefault();
        if (globalOrphanRemove.disabled) return;
        saveFloorMonitorAssignment(
          dayKey(globalOrphanRemove.dataset.date),
          String(globalOrphanRemove.dataset.periodId || ''),
          String(globalOrphanRemove.dataset.edmFloorMonitorRemove || ''),
          true
        );
        return;
      }
      const exceptionLink = event.target.closest('[data-pre-open-teacher-exceptions]');
      if (exceptionLink) {
        event.preventDefault();
        if (!requireExamManageAccess()) return;
        closeManager();
        document.querySelector('[data-tab="teachers"]')?.click();
        return;
      }
      const applyPolicy = event.target.closest('[data-pre-apply]');
      if (applyPolicy) {
        event.preventDefault();
        applyPreDistributionStage(applyPolicy.dataset.preApply);
        return;
      }
      const seatOverride = event.target.closest('[data-edm-seat-count][data-edm-uid]');
      if (seatOverride) {
        event.preventDefault();
        if (!canUseAdminPageDutyExceptions() || saving) return;
        const uid = String(seatOverride.dataset.edmUid || '');
        const mode = String(seatOverride.dataset.edmSeatCount || '');
        const committee = records().find(item => String(item.uid) === uid);
        if (!committee || !['1','default'].includes(mode)) return;
        const apply = () => saveCommitteeSeatCountOverride(uid, mode);
        if (mode === '1' && committee.inv2) {
          openConfirmModal(
            'اعتماد مراقب واحد لهذه اللجنة',
            'سيُزال إسناد المراقب الثاني من هذه اللجنة فقط. سيبقى الإعداد العام وبقية اللجان كما هما. هل تؤكد؟',
            apply
          );
        } else {
          apply();
        }
        return;
      }
      const externalAction = event.target.closest('[data-edm-external-add], [data-edm-external-edit], [data-edm-external-remove]');
      if (externalAction) {
        event.preventDefault();
        if (!canUseAdminPageDutyExceptions() || !requireExamManageAccess() || saving || activeProposal()) return;
        const uid = String(externalAction.dataset.edmUid || '');
        const slot = String(externalAction.dataset.edmSlot || 'inv2');
        const committee = records().find(item => String(item.uid) === uid);
        if (!committee || !['inv1','inv2'].includes(slot)) return;
        if (externalAction.hasAttribute('data-edm-external-remove')) {
          saveManualChange(uid, slot, '');
          return;
        }
        const existing = committee[slot]?.externalManual === true ? committee[slot] : null;
        const entered = window.prompt(existing ? 'عدّل اسم المراقب الخارجي:' : 'أدخل اسم المراقب الخارجي:', existing?.name || '');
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
        false,
        String(select.closest('.edm-floor-monitor-period')?.querySelector('[data-edm-floor-monitor-subject]')?.value || '')
      );
    });
    byId('edm-floor-monitor-list')?.addEventListener('click', event => {
      const addName = event.target.closest('[data-edm-floor-monitor-add-name]');
      if (addName && !addName.disabled) {
        const wrap = addName.closest('.edm-floor-monitor-period');
        const input = wrap?.querySelector('[data-edm-floor-monitor-name]');
        saveManualFloorMonitorName(dayKey(addName.dataset.date),
          String(addName.dataset.periodId || ''), String(input?.value || ''), false);
        return;
      }
      const removeName = event.target.closest('[data-edm-floor-monitor-remove-name]');
      if (removeName && !removeName.disabled) {
        saveManualFloorMonitorName(dayKey(removeName.dataset.date),
          String(removeName.dataset.periodId || ''), String(removeName.dataset.edmFloorMonitorRemoveName || ''), true);
        return;
      }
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
      const previous = getRequiredMonitorCount({ stageId, date });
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
    // The primary action starts a fresh full-period allocation only when
    // no official assignment exists or the official inputs are dirty. Existing
    // official data and saved drafts open for review and remain isolated.
    async function handleDistributionTrigger() {
      if (!requireExamManagePermission()) return;
      if (examCloudAccess?.isGeneralAdmin !== true) {
        showToast('إدارة توزيع المراقبة متاحة لمدير النظام العام فقط.', 'warning');
        return;
      }
      openManager();
      const workspace = window.ExamDistributionWorkspace;
      if (!workspace || workspace.activeMode || workspace.hasDraft ||
          workspace.hasOfficialEditDraft) return;

      const hasOfficialAssignments = Array.isArray(state.assignments) &&
        state.assignments.some(item => item?.inv1?.id || item?.inv2?.id || item?.inv1Id || item?.inv2Id);
      // A first-time/dirty allocation opens an isolated local draft only.
      // The administrator must still explicitly run the proposal calculation
      // in the manager; this entry point never allocates or changes official data.
      if (!hasOfficialAssignments || state.distributionDirty === true) {
        const opened = await workspace.begin('new');
        if (opened) window.refreshExamDistributionManager?.();
      }
    }
    document.addEventListener('click', event => {
      const trigger = event.target.closest('#btn-run-algo, #btn-run-algo-empty, #btn-dirty-rerun, #btn-smart-rebalance');
      if (!trigger) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!trigger.matches('#btn-run-algo, #btn-run-algo-empty')) {
        openManager();
        return;
      }
      handleDistributionTrigger().catch(error => {
        console.error('Unable to start exam distribution from the main action:', error);
        showToast(error?.message || 'تعذر بدء مسودة التوزيع. لم تتغير النسخة الرسمية.', 'error');
      });
    }, true);
  }

  function floorSubjectKey(value) {
    return String(value || '').normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ').trim().toLocaleLowerCase('ar').slice(0, 120);
  }
  let floorMonitorLedgerSaving = false;
  function getIndependentFloorMonitorContext(options = {}) {
    return withActiveCommitteeDutyRead(() => {
    // Candidate eligibility follows the live edited committee roster when an
    // official-edit workspace is open, but the independent duty ledger itself
    // always comes from its separately published official root.
    const schedule = typeof getActiveCommittees === 'function' ? getActiveCommittees() : [];
    const teachers = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])].filter(t => t && t.id);
    const officialLedgers = options.officialLedgers || getOfficialIndependentLedgerSnapshot();
    const assignments = officialLedgers.floorMonitorAssignments;
    const coreStats = new Map();
    const allStats = new Map();
    (state.coreTeacherStats || []).forEach(item => {
      if (!item?.id) return;
      const rawHours = item.hours;
      if (rawHours !== null && rawHours !== undefined && rawHours !== '' && Number.isFinite(Number(rawHours))) {
        coreStats.set(String(item.id), Number(rawHours));
      }
    });
    (state.teacherStats || []).forEach(item => {
      if (!item?.id) return;
      const rawHours = item.hours;
      if (rawHours !== null && rawHours !== undefined && rawHours !== '' && Number.isFinite(Number(rawHours))) {
        allStats.set(String(item.id), Number(rawHours));
      }
    });
    const exams = schedule.filter(exam =>
      ['grade9','grade10','grade11'].includes(String(exam.stageId || ''))
    ).flatMap(exam => {
      const date = dayKey(exam.date);
      const periodId = String(getExamPeriodId(exam) || '');
      const day = String(exam.day || '');
      const stageId = String(exam.stageId || '');
      const periodLabel = typeof getExamPeriodLabel === 'function'
        ? getExamPeriodLabel(exam) : ('الفترة ' + periodId);
      const actualSubjects = Array.isArray(exam.releaseSubjectGroups) && exam.releaseSubjectGroups.length
        ? exam.releaseSubjectGroups.map(group => String(group?.subject || '').trim()).filter(Boolean)
        : [String(exam.subject || '').trim()].filter(Boolean);
      return [...new Set(actualSubjects)].map(subject => ({
        id:String(exam.examId || exam.id || ''), date, day, periodId,
        periodLabel:String(periodLabel || ''),
        subject, subjectKey:floorSubjectKey(subject), stageId,
        grade:String(exam.grade || ''),
        startMin:Number(exam.startMin), endMin:Number(exam.endMin)
      }));
    }).filter(exam => exam.date && exam.periodId && exam.subjectKey);
    // General administrators may inspect official floor-monitor records before
    // starting a draft; only edit operations require an active workspace.
    const scopedSignatureValidation = options.signaturePreviewValidation === true &&
      typeof isExamDailySignaturePreviewApproval === 'function' && isExamDailySignaturePreviewApproval() &&
      window.ExamDistributionWorkspace?.activeMode === 'edit';
    const canOpen = examCloudAccess?.canManage === true &&
      examCloudAccess?.isGeneralAdmin === true && (!EXAM_COMMITTEES_VIEWER_MODE || scopedSignatureValidation);
    const subjectsByPeriod = new Map();
    exams.forEach(exam => {
      const key = exam.date + '|' + exam.periodId;
      if (!subjectsByPeriod.has(key)) subjectsByPeriod.set(key, new Map());
      subjectsByPeriod.get(key).set(exam.subjectKey, exam.subject);
    });
    const legacyAssignments = canOpen ? assignments.filter(item => !item.subjectKey).map(item => {
      const choices = [...(subjectsByPeriod.get(dayKey(item.date) + '|' + String(item.periodId || '')) || new Map())]
        .map(([subjectKey, subject]) => ({ subjectKey, subject }));
      return { ...item, legacyCandidates:choices };
    }) : [];
    return {
      exams,
      activeCommittees:canOpen ? schedule : [],
      teachers: canOpen ? teachers.map(teacher => ({
        id:String(teacher.id), name:String(teacher.name || ''), subject:String(teacher.subject || ''),
        subjectKey:floorSubjectKey(teacher.subject),
        hours:(() => {
          const raw = coreStats.has(String(teacher.id)) ? coreStats.get(String(teacher.id)) : allStats.get(String(teacher.id));
          return Number.isFinite(Number(raw)) ? Number(raw) : null;
        })(),
        nat:String(teacher.nat || '')
      })) : [],
      assignments: canOpen ? assignments.map(item => ({...item})) : [],
      subjectLabels: canOpen ? { ...officialLedgers.floorMonitorSubjectLabels } : {},
      legacyAssignments,
      canOpen,
      editable: canOpen && !EXAM_COMMITTEES_VIEWER_MODE && !floorMonitorLedgerSaving
    };
    });
  }
  async function saveIndependentFloorMonitorSelection(date, periodId, subjectKey, selectedIds) {
    const initialContext = getIndependentFloorMonitorContext();
    if (!initialContext.canOpen || !initialContext.editable ||
        !window.ExamControlCloud?.saveFloorMonitorAssignments) {
      showToast('حفظ مراقبي الدور المستقل متاح لمدير النظام العام من النسخة الرسمية فقط.', 'warning');
      return false;
    }
    const keyDate = dayKey(date), keyPeriod = String(periodId || ''), keySubject = floorSubjectKey(subjectKey);
    const ids = [...new Set((Array.isArray(selectedIds) ? selectedIds : []).map(String).filter(Boolean))];
    const floorContext = initialContext;
    const matchingExams = floorContext.exams.filter(exam =>
      exam.date === keyDate && exam.periodId === keyPeriod && exam.subjectKey === keySubject
    );
    const activeFloorPeriodKeys = new Set(floorContext.exams.map(exam => exam.date + '|' + exam.periodId));
    if (!matchingExams.length || !keySubject) {
      showToast('لم يعد هذا الاختبار موجوداً في الجدول؛ حدّث الصفحة وراجع الجدول.', 'error');
      return false;
    }
    const roster = withActiveCommitteeDutyRead(() =>
      [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])].map(teacher => ({
        ...teacher,
        excludedDates:Array.isArray(teacher?.excludedDates) ? [...teacher.excludedDates] : []
      }))
    );
    const officialLedgers = getOfficialIndependentLedgerSnapshot();
    const existing = officialLedgers.floorMonitorAssignments;
    const currentGroupRecords = existing.filter(item =>
      dayKey(item.date) === keyDate && String(item.periodId || '') === keyPeriod &&
      floorSubjectKey(item.subjectKey || '') === keySubject
    );
    const currentGroupIds = new Set(currentGroupRecords.map(item => String(item.teacherId || '')));
    const reserveDutyIds = new Set(officialLedgers.reserveTeacherAssignments
      .filter(item => dayKey(item.date) === keyDate && item.manualOnly !== true)
      .map(item => String(item.teacherId || '')).filter(Boolean));
    const specialDutyIds = new Set((window.ExamSpecialCommittee?.getActiveRecords?.() || [])
      .filter(item => dayKey(item.date) === keyDate)
      .flatMap(item => [item.inv1?.id, item.inv2?.id, item.inv1Id, item.inv2Id])
      .filter(Boolean).map(String));
    const selected = ids.map(id => roster.find(teacher => String(teacher?.id) === id));
    if (selected.some((item,index) => !item && !currentGroupIds.has(ids[index]))) {
      showToast('أحد المعلمين المختارين لم يعد موجوداً في دليل المعلمين.', 'error');
      return false;
    }
    const otherAssignments = existing.filter(item =>
      activeFloorPeriodKeys.has(dayKey(item.date) + '|' + String(item.periodId || '')) && !(
        dayKey(item.date) === keyDate && String(item.periodId || '') === keyPeriod &&
        floorSubjectKey(item.subjectKey || '') === keySubject
      ));
    const currentStats = floorContext.teachers;
    const releaseMap = activeProposal()?.releaseMap || state.coreReleaseMap || state.releaseMap || {};
    const hasKnownHours = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
    const highestHours = currentStats.reduce((max, item) => hasKnownHours(item.hours) ? Math.max(max, Number(item.hours)) : max, 0);
    for (let index = 0; index < selected.length; index++) {
      const teacher = selected[index];
      const id = ids[index];
      if (currentGroupIds.has(id)) continue;
      if (!teacher) continue;
      const rawTeacherHours = currentStats.find(item => item.id === id)?.hours;
      const teacherHours = hasKnownHours(rawTeacherHours) ? Number(rawTeacherHours) : Infinity;
      const previousFloorDays = new Set(existing.filter(item =>
        String(item.teacherId || '') === id &&
        activeFloorPeriodKeys.has(dayKey(item.date) + '|' + String(item.periodId || ''))
      ).map(item => dayKey(item.date)).filter(value => value && value !== keyDate));
      if (hasTeacherDayException(teacher, keyDate)) {
        showToast('لا يمكن اختيار ' + teacher.name + '؛ لديه استثناء أو إعفاء في هذا اليوم.', 'warning'); return false;
      }
      if (reserveDutyIds.has(id)) {
        showToast('لا يمكن اختيار ' + teacher.name + '؛ هو محفوظ بالفعل ضمن الاحتياط في فترة أخرى من اليوم نفسه.', 'warning'); return false;
      }
      if (specialDutyIds.has(id)) {
        showToast('لا يمكن اختيار ' + teacher.name + '؛ لديه تكليف لجنة خاصة في هذا اليوم.', 'warning'); return false;
      }
      if (previousFloorDays.size && teacherHours > highestHours - 5) {
        showToast('لا يمكن تكرار اختيار ' + teacher.name + ' في يوم آخر؛ نصابه لم يعد منخفضاً بما يكفي مقارنة بأعلى نصاب.', 'warning'); return false;
      }
      if (hasTeacherCorrectionRelease(teacher, keyDate, releaseMap)) {
        showToast('لا يمكن اختيار ' + teacher.name + '؛ لديه تفريغ للتصحيح بتاريخ ' +
          keyDate + ' ولا يجوز تكليفه بمراقبة الدور في يوم تفريغه.', 'warning'); return false;
      }
      if (withActiveCommitteeDutyRead(() => isCoreTeacherUnavailableOnDate(teacher, keyDate))) {
        showToast('لا يمكن اختيار ' + teacher.name + '؛ لديه تكليف للصف الثاني عشر في هذا اليوم.', 'warning'); return false;
      }
      const committeeDutyRows = withActiveCommitteeDutyRead(() => {
        const sources = [
          ...(typeof getActiveCommittees === 'function' ? getActiveCommittees() : []),
          ...(Array.isArray(state.assignments) ? state.assignments : [])
        ];
        const byUid = new Map();
        sources.filter(item => dayKey(item?.date) === keyDate &&
          [item?.inv1?.id,item?.inv2?.id,item?.inv1Id,item?.inv2Id]
            .some(value => String(value || '') === id))
          .forEach(item => byUid.set(String(item.uid || ''),item));
        return [...byUid.values()];
      });
      const supportPeriods = pageSupportPairGroups(keyDate);
      const floorWithSecondCommittee = canUseAdminPageDutyExceptions() &&
        !!supportPeriods && keyPeriod === periodGroupId(supportPeriods.first) &&
        committeeDutyRows.length === 1 &&
        committeePeriodOrdinal(committeeDutyRows[0]) === 2 &&
        !isGrade12DutyCommittee(committeeDutyRows[0]) &&
        dutyIntervalsDoNotOverlap(supportPeriods.first,committeeDutyRows[0]);
      if (committeeDutyRows.length && !floorWithSecondCommittee) {
        showToast('لا يمكن اختيار ' + teacher.name +
          '؛ لا يُسمح إلا بجمع مراقب الدور في الفترة الأولى مع لجنة واحدة في الفترة الثانية أثناء تعديل مدير النظام.', 'warning');
        return false;
      }
      if (otherAssignments.some(item => dayKey(item.date) === keyDate && String(item.teacherId || '') === id)) {
        showToast('لا يمكن اختيار ' + teacher.name + '؛ سبق اختياره مراقب دور في اختبار آخر اليوم نفسه.', 'warning'); return false;
      }
    }
    const retained = existing.filter(item => !(
      dayKey(item.date) === keyDate && String(item.periodId || '') === keyPeriod &&
      floorSubjectKey(item.subjectKey || '') === keySubject
    ));
    const recordsToAdd = ids.map((id,index) => selected[index]
      ? { date:keyDate, periodId:keyPeriod, subjectKey:keySubject, teacherId:String(id) }
      : currentGroupRecords.find(item => String(item.teacherId || '') === String(id))
    ).filter(Boolean);
    const nextAssignments = [...retained, ...recordsToAdd];
    const nextLabels = { ...officialLedgers.floorMonitorSubjectLabels };
    nextLabels[keyDate + '|' + keyPeriod + '|' + keySubject] =
      String(matchingExams[0].subject || keySubject);
    floorMonitorLedgerSaving = true;
    try {
      const saved = await window.ExamControlCloud.saveFloorMonitorAssignments(nextAssignments, nextLabels);
      if (saved) {
        // This independent ledger does not change committee seats, release decisions,
        // teacher invigilation hours, or allocation constraints. Updating the official
        // ledger already updates the live state projection; a full release/fairness
        // rebuild here would only delay the save and repeat unrelated work.
        setStatus('حُفظ مراقبو الدور مستقلاً وأصبحت أسماؤهم متاحة في كشوف التوقيع والطباعة وواتساب دون اعتماد التشكيلة.', 'good');
        showToast('تم حفظ مراقبي الدور مستقلاً.', 'success');
      }
      return saved;
    } finally {
      floorMonitorLedgerSaving = false;
      renderGlobalFloorMonitorOrphans();
      if (activeDate) renderDetails(activeDate);
    }
  }


  function typedFloorMonitorId(date, periodId, subjectKey, name) {
    const source = [date, periodId, subjectKey, String(name || '').normalize('NFKC').replace(/\s+/g, ' ').trim()].join('|');
    let hash = 2166136261;
    for (let index = 0; index < source.length; index++) {
      hash ^= source.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return 'manual-floor:typed-' + (hash >>> 0).toString(36);
  }
  async function saveManualFloorMonitorDay(date, rawEntries) {
    // Capture one official/live read for the whole day transaction. The context,
    // teacher lookup and candidate sets for each subject are all built inside
    // that same read so saving never hydrates the official snapshot twice.
    const keyDate = dayKey(date);
    const snapshot = withActiveCommitteeDutyRead(() => {
      const officialLedgers = getOfficialIndependentLedgerSnapshot();
      const context = getIndependentFloorMonitorContext({ officialLedgers });
      const teacherById = new Map(context.teachers.map(teacher => [String(teacher.id), teacher]));
      const candidateIdsByGroup = new Map();
      if (/^\d{4}\/\d{2}\/\d{2}$/.test(keyDate) &&
          Array.isArray(rawEntries) && rawEntries.length <= 100 &&
          context.canOpen && context.editable) {
        rawEntries.forEach(raw => {
          const periodId = String(raw?.periodId || '').trim();
          const subjectKey = floorSubjectKey(raw?.subjectKey || '');
          if (!periodId || !subjectKey) return;
          const key = keyDate + '|' + periodId + '|' + subjectKey;
          if (candidateIdsByGroup.has(key) || !context.exams.some(exam =>
            exam.date === keyDate && exam.periodId === periodId && exam.subjectKey === subjectKey
          )) return;
          const candidateResult = getIndependentFloorMonitorCandidatesFromContext(
            context, keyDate, periodId, subjectKey, officialLedgers
          );
          candidateIdsByGroup.set(key, new Set([
            ...(candidateResult.exception || []),
            ...(candidateResult.subject || []),
            ...(candidateResult.other || [])
          ].map(item => String(item.id || ''))));
        });
      }
      return { context, officialLedgers, teacherById, candidateIdsByGroup };
    });
    const { context, officialLedgers, teacherById, candidateIdsByGroup } = snapshot;
    if (!context.canOpen || !context.editable ||
        !window.ExamControlCloud?.saveFloorMonitorAssignments) {
      showToast('حفظ مراقبي الدور المستقل متاح لمدير النظام العام من النسخة الرسمية فقط.', 'warning');
      return false;
    }
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(keyDate) || !Array.isArray(rawEntries) ||
        !rawEntries.length || rawEntries.length > 100) {
      showToast('بيانات اليوم غير مكتملة؛ حدّث الشاشة ثم أعد المحاولة.', 'error');
      return false;
    }
    const normalizedEntries = [];
    const seenGroups = new Set();
    for (const raw of rawEntries) {
      const periodId = String(raw?.periodId || '').trim();
      const subjectKey = floorSubjectKey(raw?.subjectKey || '');
      const matchingExams = context.exams.filter(exam =>
        exam.date === keyDate && exam.periodId === periodId && exam.subjectKey === subjectKey
      );
      if (!periodId || !subjectKey || !matchingExams.length) {
        showToast('أحد المواد لم يعد موجوداً في جدول هذا اليوم؛ لم تُحفظ التغييرات.', 'error');
        return false;
      }
      const groupKey = keyDate + '|' + periodId + '|' + subjectKey;
      if (seenGroups.has(groupKey)) {
        showToast('تكرر إدخال المادة نفسها في الفترة نفسها؛ لم تُحفظ التغييرات.', 'error');
        return false;
      }
      seenGroups.add(groupKey);
      const subjectLabel = String(raw?.subjectLabel || matchingExams[0].subject || '').trim().slice(0, 160);
      if (!subjectLabel) {
        showToast('اكتب اسم المادة قبل حفظ اليوم.', 'warning');
        return false;
      }
      const rawPeople = Array.isArray(raw?.names) ? raw.names : [];
      if (rawPeople.length > 30) {
        showToast('الحد الأقصى 30 اسماً لكل مادة وفترة.', 'warning');
        return false;
      }
      const people = [];
      const seenPeople = new Set();
      const candidateIds = candidateIdsByGroup.get(keyDate + '|' + periodId + '|' + subjectKey) || new Set();
      // Existing names must remain removable even when their eligibility changed
      // after the original appointment (for example, a new committee duty or
      // correction release). Only newly added teachers must pass current eligibility.
      const existingGroupTeacherIds = new Set(officialLedgers.floorMonitorAssignments.filter(item =>
        dayKey(item.date) === keyDate && String(item.periodId || '') === periodId &&
        floorSubjectKey(item.subjectKey || '') === subjectKey && item.manualOnly !== true
      ).map(item => String(item.teacherId || '')).filter(Boolean));
      for (const value of rawPeople) {
        const entry = value && typeof value === 'object' ? value : { name:value };
        const teacherId = String(entry.teacherId || '').trim();
        const name = String(entry.name || '').replace(/\s+/g, ' ').trim();
        if (!name) continue;
        if (name.length > 160) {
          showToast('أحد الأسماء أطول من الحد المسموح (160 حرفاً).', 'warning');
          return false;
        }
        let personKey;
        let normalizedPerson;
        if (teacherId) {
          const teacher = teacherById.get(teacherId);
          if (!teacher || (!candidateIds.has(teacherId) && !existingGroupTeacherIds.has(teacherId))) {
            showToast('المعلم المختار لم يعد مؤهلاً أو متاحاً لمراقبة الدور في هذا اليوم؛ راجع التعارضات.', 'warning');
            return false;
          }
          if (String(teacher.name || '').trim() !== name) {
            showToast('تغير اسم المعلم المختار؛ حدّث القائمة ثم أعد الحفظ.', 'warning');
            return false;
          }
          personKey = 'teacher:' + teacherId;
          normalizedPerson = { teacherId:teacherId, name:String(teacher.name || '').trim() };
        } else {
          personKey = 'external:' + name.normalize('NFKC').toLocaleLowerCase('ar');
          normalizedPerson = { teacherId:'', name:name };
        }
        if (seenPeople.has(personKey)) continue;
        seenPeople.add(personKey);
        people.push(normalizedPerson);
      }
      normalizedEntries.push({ periodId, subjectKey, subjectLabel, names:people });
    }
    const groupKeys = new Set(normalizedEntries.map(entry =>
      keyDate + '|' + entry.periodId + '|' + entry.subjectKey
    ));
    const existing = officialLedgers.floorMonitorAssignments;
    const retained = existing.filter(item => !groupKeys.has(
      dayKey(item.date) + '|' + String(item.periodId || '') + '|' + floorSubjectKey(item.subjectKey || '')
    ));
    const nextAssignments = [];
    normalizedEntries.forEach(entry => entry.names.forEach(person => {
      if (person.teacherId) {
        nextAssignments.push({
          date:keyDate, periodId:entry.periodId, subjectKey:entry.subjectKey,
          teacherId:person.teacherId
        });
      } else {
        nextAssignments.push({
          date:keyDate, periodId:entry.periodId, subjectKey:entry.subjectKey,
          teacherId:typedFloorMonitorId(keyDate, entry.periodId, entry.subjectKey, person.name),
          displayName:person.name, manualOnly:true
        });
      }
    }));
    const labels = { ...officialLedgers.floorMonitorSubjectLabels };
    normalizedEntries.forEach(entry => {
      labels[keyDate + '|' + entry.periodId + '|' + entry.subjectKey] = entry.subjectLabel;
    });
    floorMonitorLedgerSaving = true;
    try {
      const saved = await window.ExamControlCloud.saveFloorMonitorAssignments(
        [...retained, ...nextAssignments], labels
      );
      if (saved) {
        // This independent ledger does not change committee seats, release decisions,
        // teacher invigilation hours, or allocation constraints. Updating the official
        // ledger already updates the live state projection; a full release/fairness
        // rebuild here would only delay the save and repeat unrelated work.
        setStatus('حُفظت أسماء مراقبي الدور مستقلاً وأصبحت متاحة في كشوف التوقيع والطباعة وواتساب دون اعتماد التشكيلة.', 'good');
        showToast('تم حفظ مراقبي الدور لهذا اليوم مستقلاً.', 'success');
      }
      return saved;
    } finally {
      // The floor-monitor dialog owns the edited day and redraws that view once
      // its save promise settles. Do not rebuild the hidden manager details and
      // orphan panel here as well; they are refreshed when the dialog closes.
      floorMonitorLedgerSaving = false;
    }
  }

  async function resolveLegacyFloorMonitorSelection(date, periodId, teacherId, subjectKey) {
    const context = getIndependentFloorMonitorContext();
    if (!context.canOpen || !context.editable ||
        !window.ExamControlCloud?.saveFloorMonitorAssignments) {
      showToast('حفظ مراقبي الدور المستقل متاح لمدير النظام العام من النسخة الرسمية فقط.', 'warning');
      return false;
    }
    const keyDate = dayKey(date), keyPeriod = String(periodId || ''), keySubject = floorSubjectKey(subjectKey);
    if (!keySubject || !context.exams.some(exam => exam.date === keyDate &&
      exam.periodId === keyPeriod && exam.subjectKey === keySubject)) {
      showToast('اختر مادة موجودة فعلياً في تاريخ وفترة السجل.', 'error'); return false;
    }
    const officialLedgers = getOfficialIndependentLedgerSnapshot();
    const existing = officialLedgers.floorMonitorAssignments;
    const index = existing.findIndex(item => dayKey(item.date) === keyDate &&
      String(item.periodId || '') === keyPeriod && String(item.teacherId || '') === String(teacherId) && !item.subjectKey);
    if (index < 0) {
      showToast('لم يعد السجل القديم موجوداً أو تمت مراجعته مسبقاً.', 'warning'); return false;
    }
    if (existing.some((item, itemIndex) => itemIndex !== index && dayKey(item.date) === keyDate &&
      String(item.periodId || '') === keyPeriod && String(item.teacherId || '') === String(teacherId) &&
      floorSubjectKey(item.subjectKey || '') === keySubject)) {
      showToast('يوجد بالفعل سجل مرتبط بهذه المادة لهذا المعلم؛ لم يتم إنشاء تكرار.', 'warning'); return false;
    }
    const nextAssignments = existing.map((item, itemIndex) =>
      itemIndex === index ? { ...item, subjectKey:keySubject } : item);
    const subjectName = context.exams.find(exam => exam.date === keyDate &&
      exam.periodId === keyPeriod && exam.subjectKey === keySubject)?.subject || keySubject;
    const nextLabels = { ...officialLedgers.floorMonitorSubjectLabels };
    nextLabels[keyDate + '|' + keyPeriod + '|' + keySubject] = subjectName;
    floorMonitorLedgerSaving = true;
    try {
      const saved = await window.ExamControlCloud.saveFloorMonitorAssignments(nextAssignments, nextLabels);
      if (saved) {
        // This independent ledger does not change committee seats, release decisions,
        // teacher invigilation hours, or allocation constraints. Updating the official
        // ledger already updates the live state projection; a full release/fairness
        // rebuild here would only delay the save and repeat unrelated work.
        setStatus('تم ربط السجل القديم بالمادة وحفظه مستقلاً.', 'good');
        showToast('تم ربط السجل بالمادة وحفظه مستقلاً.', 'success');
      }
      return saved;
    } finally {
      floorMonitorLedgerSaving = false;
      renderGlobalFloorMonitorOrphans();
      if (activeDate) renderDetails(activeDate);
    }
  }
  function getIndependentFloorMonitorCandidatesFromContext(context, date, periodId, subjectKey, officialLedgers) {
    const keyDate = dayKey(date), keyPeriod = String(periodId || ''), keySubject = floorSubjectKey(subjectKey);
    const exams = context.exams.filter(exam => exam.date === keyDate && exam.periodId === keyPeriod && exam.subjectKey === keySubject);
    if (!exams.length) return { exception:[], subject:[], other:[] };
    const existing = officialLedgers.floorMonitorAssignments;
    const currentGroupIds = new Set(existing.filter(item =>
      dayKey(item.date) === keyDate && String(item.periodId || '') === keyPeriod &&
      floorSubjectKey(item.subjectKey || '') === keySubject
    ).map(item => String(item.teacherId || '')).filter(Boolean));
    const activeFloorPeriodKeys = new Set(context.exams.map(exam => exam.date + '|' + exam.periodId));
    const releaseMap = activeProposal()?.releaseMap || state.coreReleaseMap || state.releaseMap || {};
    const hasCorrectionRelease = teacher => hasTeacherCorrectionRelease(teacher, keyDate, releaseMap);
    const activeCommittees = Array.isArray(context.activeCommittees)
      ? context.activeCommittees
      : (typeof getActiveCommittees === 'function' ? getActiveCommittees() : []);
    const committeeSources = [
      ...activeCommittees,
      ...(Array.isArray(state.assignments) ? state.assignments : [])
    ];
    const committeeRowsByTeacher = new Map();
    committeeSources.filter(item => dayKey(item?.date) === keyDate).forEach(item => {
      [item?.inv1?.id,item?.inv2?.id,item?.inv1Id,item?.inv2Id].filter(Boolean).forEach(value => {
        const id = String(value);
        if (!committeeRowsByTeacher.has(id)) committeeRowsByTeacher.set(id,new Map());
        committeeRowsByTeacher.get(id).set(String(item.uid || ''),item);
      });
    });
    const coreIds = new Set(committeeRowsByTeacher.keys());
    const floorPairGroups = pageSupportPairGroups(keyDate, activeCommittees);
    const canUseFirstPeriodFloorPair = teacherId => {
      if (!canUseAdminPageDutyExceptions() || !floorPairGroups ||
          keyPeriod !== periodGroupId(floorPairGroups.first)) return false;
      const rows = [...(committeeRowsByTeacher.get(String(teacherId))?.values() || [])];
      return rows.length === 1 &&
        committeePeriodOrdinal(rows[0],committeeSources) === 2 &&
        !isGrade12DutyCommittee(rows[0]) &&
        dutyIntervalsDoNotOverlap(floorPairGroups.first,rows[0]);
    };
    const specialDutyIds = new Set((window.ExamSpecialCommittee?.getActiveRecords?.() || [])
      .filter(item => dayKey(item.date) === keyDate)
      .flatMap(item => [item.inv1?.id, item.inv2?.id, item.inv1Id, item.inv2Id])
      .filter(Boolean).map(String));
    const reserveDutyIds = new Set(officialLedgers.reserveTeacherAssignments
      .filter(item => dayKey(item.date) === keyDate && item.manualOnly !== true)
      .map(item => String(item.teacherId || '')).filter(Boolean));
    const assignedElsewhere = new Set(existing.filter(item => dayKey(item.date) === keyDate &&
      activeFloorPeriodKeys.has(dayKey(item.date) + '|' + String(item.periodId || '')) &&
      !(String(item.periodId || '') === keyPeriod && floorSubjectKey(item.subjectKey || '') === keySubject))
      .map(item => String(item.teacherId || '')));
    const roster = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
    const sourceById = new Map(roster.filter(item => item?.id).map(item => [String(item.id), item]));
    const previousFloorDaysByTeacher = new Map();
    existing.forEach(item => {
      const id = String(item.teacherId || '');
      const assignedDate = dayKey(item.date);
      if (!id || assignedDate === keyDate ||
          !activeFloorPeriodKeys.has(assignedDate + '|' + String(item.periodId || ''))) return;
      if (!previousFloorDaysByTeacher.has(id)) previousFloorDaysByTeacher.set(id, new Set());
      previousFloorDaysByTeacher.get(id).add(assignedDate);
    });
    const hasKnownHours = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
    const highestHours = context.teachers.reduce((max, item) => hasKnownHours(item.hours) ? Math.max(max, Number(item.hours)) : max, 0);
    const available = context.teachers.filter(teacher => {
      const source = sourceById.get(teacher.id);
      const previousFloorDays = previousFloorDaysByTeacher.get(teacher.id);
      const repeatAllowed = !previousFloorDays?.size ||
        (hasKnownHours(teacher.hours) && Number(teacher.hours) <= highestHours - 5);
      if (currentGroupIds.has(teacher.id)) return !!source;
      return source && repeatAllowed &&
        (!coreIds.has(teacher.id) || canUseFirstPeriodFloorPair(teacher.id)) &&
        !specialDutyIds.has(teacher.id) && !reserveDutyIds.has(teacher.id) &&
        !assignedElsewhere.has(teacher.id) && !hasTeacherDayException(source, keyDate) &&
        !hasCorrectionRelease(source) &&
        // Floor monitors do not enter exam rooms. Subject compatibility is a
        // committee-invigilation rule, not a floor-monitor eligibility rule.
        !isCoreTeacherUnavailableOnDate(source, keyDate);
    }).sort((a,b) => (hasKnownHours(a.hours) ? Number(a.hours) : Infinity) -
      (hasKnownHours(b.hours) ? Number(b.hours) : Infinity) || a.name.localeCompare(b.name, 'ar'));
    const isSameSubject = item => item.subjectKey === keySubject;
    return {
      exception:[],
      subject:available.filter(isSameSubject),
      other:available.filter(item => !isSameSubject(item))
    };
  }

  function getIndependentFloorMonitorCandidates(date, periodId, subjectKey) {
    return withActiveCommitteeDutyRead(() => {
      const context = getIndependentFloorMonitorContext();
      return getIndependentFloorMonitorCandidatesFromContext(
        context, date, periodId, subjectKey, getOfficialIndependentLedgerSnapshot()
      );
    });
  }
  async function moveCorrectionReleaseDate(key,targetDate) {
    if (!canEditGradingRelease() || window.ExamDistributionWorkspace?.activeMode !== 'edit') {
      showToast('نقل يوم التصحيح متاح لمدير النظام داخل تعديل التوزيع المعتمد فقط.', 'warning');
      return false;
    }
    const envelopeBeforeMove=StorageManager.serialize();
    const officialSnapshotBeforeMove=JSON.stringify(envelopeBeforeMove?.officialSnapshot||null);
    const row=(state.gradingReleaseSchedule||[]).find(item=>String(item.key)===String(key));
    if (!row || row.status!=='released') {
      showToast('تعذر العثور على تكليف التصحيح الفعّال لنقله.', 'warning');
      return false;
    }
    if (row.policyLocked===true) {
      showToast('هذا التفريغ مثبت بسياسة نظامية ولا يمكن نقله يدوياً.', 'warning');
      return false;
    }
    const date=String(targetDate||'').trim().replace(/-/g,'/');
    const validDate=/^\d{4}\/\d{2}\/\d{2}$/.test(date) && (() => {
      const [year,month,day]=date.split('/').map(Number);
      const parsed=new Date(Date.UTC(year,month-1,day));
      return parsed.getUTCFullYear()===year&&parsed.getUTCMonth()===month-1&&parsed.getUTCDate()===day;
    })();
    if(!validDate){showToast('تاريخ النقل غير صحيح؛ لم يتغير يوم التصحيح.','warning');return false;}
    if(date===dayKey(row.releaseDate||row.savedReleaseDate))return true;

    // Rebuild the proposed release map before touching persisted data. Every
    // teacher in the linked subject cohort must be free of committee, special-
    // committee and floor-monitor duties on the destination date.
    const previousDecisions={...(state.gradingReleaseDecisions||{})};
    state.gradingReleaseDecisions={
      ...previousDecisions,
      [row.key]:{status:'release',date}
    };
    let releasePlan;
    try {
      const roster=[...(state.teachers?.omani||[]),...(state.teachers?.expat||[])];
      releasePlan=ConstraintValidator.buildReleaseMap(
        getActiveCommittees(),
        getCoreDistributionTeacherRoster(roster),
        {skipRecommendationOptimization:true}
      );
    } finally {
      state.gradingReleaseDecisions=previousDecisions;
    }
    const proposedRow=(releasePlan?.scheduleRows||[]).find(item=>String(item.key)===String(row.key));
    const cohortHasInvalidRows=(releasePlan?.scheduleRows||[]).some(item=>
      String(item.groupId||'')===String(row.groupId||'')&&
      String(item.stageId||'')===String(row.stageId||'')&&
      item.status==='invalid'
    );
    if(!proposedRow||proposedRow.status!=='released'||dayKey(proposedRow.releaseDate)!==date||cohortHasInvalidRows){
      const reason=proposedRow?.statusLabel||
        releasePlan?.unresolved?.find(item=>
          String(item.groupId||'')===String(row.groupId||'')&&
          String(item.stageId||'')===String(row.stageId||'')
        )?.reason||
        'تاريخ النقل يتعارض مع قرارات التفريغ الأخرى أو لا يطابق سياسة أيام العمل.';
      showToast('تعذر نقل يوم التصحيح: '+reason,'warning');
      return false;
    }
    const roster=[...(state.teachers?.omani||[]),...(state.teachers?.expat||[])];
    // Resolve the affected cohort from the validated release row as well as
    // its map tokens. This is important for shared beneficiary groups (notably
    // Biology on Physics/Chemistry/Environmental Science papers): every teacher
    // who matches the row's stage and subject scope must be checked even when a
    // legacy/in-memory map omits a linked beneficiary token.
    const releaseScope=String(proposedRow.releaseScope||row.releaseScope||'');
    const rowSubjectKeys=[...new Set([
      ...(Array.isArray(proposedRow.subjectMatchKeys)?proposedRow.subjectMatchKeys:[]),
      ...(Array.isArray(proposedRow.matchSubjects)?proposedRow.matchSubjects:[]),
      ...(Array.isArray(row.subjectMatchKeys)?row.subjectMatchKeys:[]),
      proposedRow.subjectKey,
      row.subjectKey
    ].map(value=>normalizeTeacherExamSubject(value)).filter(Boolean))];
    const linkedScienceSubjects=new Set(['الفيزياء','الكيمياء','العلوم البيئية']);
    // Older saved release rows may not carry the newer releaseScope marker.
    // Infer the specialty cohort from the canonical group + actual trigger subject
    // so linked Biology beneficiaries are never missed during a date move.
    const scienceSpecialtyCohort=String(proposedRow.groupId||row.groupId||'')==='science'&&
      rowSubjectKeys.some(subjectKey=>linkedScienceSubjects.has(subjectKey));
    const isSpecialtyScienceRelease=['science-specialty','grade11-specialty'].includes(releaseScope)||
      scienceSpecialtyCohort;
    const isBiologyBeneficiary=teacher=>
      scienceSpecialtyCohort&&normalizeTeacherExamSubject(teacher?.subject)==='الأحياء';
    const affected=roster.filter(teacher=>{
      const groupMatches=getTeacherGradingReleaseGroupId(teacher)===String(proposedRow.groupId||row.groupId||'');
      const stageMatches=teacherServesReleaseStage(teacher,proposedRow.stageId||row.stageId);
      const teacherSubjectKeys=getTeacherGradingReleaseSubjectKeys(teacher,{
        scienceSpecialty:isSpecialtyScienceRelease,
        grade11Grouped:releaseScope==='grade11-specialty'
      }).map(value=>normalizeTeacherExamSubject(value));
      const rowCohortMatch=stageMatches&&(
        (groupMatches&&rowSubjectKeys.some(subjectKey=>teacherSubjectKeys.includes(subjectKey)))||
        isBiologyBeneficiary(teacher)
      );
      return rowCohortMatch||
        ConstraintValidator.isGradingReleaseDay(teacher,date,releasePlan.releaseMap);
    });
    const activeAssignments=typeof getActiveCommittees==='function'?getActiveCommittees():[];
    const assignments=[...(Array.isArray(activeAssignments)?activeAssignments:[]),
      ...(Array.isArray(state.assignments)?state.assignments:[])];
    const specialRecords=window.ExamSpecialCommittee?.getPrintRecords?.()||
      (Array.isArray(state.specialCommittee?.assignments)?state.specialCommittee.assignments:[]);
    const floorChecker=ConstraintValidator.createFloorMonitorConflictChecker(getActiveCommittees());
    const conflicts=[];
    affected.forEach(teacher=>{
      const id=String(teacher.id||'');
      if(!id)return;
      const committee=assignments.find(item=>dayKey(item.date)===date&&
        [item.inv1?.id,item.inv2?.id,item.inv1Id,item.inv2Id].some(value=>String(value||'')===id));
      if(committee)conflicts.push(teacher.name+' لديه لجنة مراقبة في هذا اليوم.');
      const special=specialRecords.find(item=>dayKey(item.date)===date&&
        [item.inv1?.id,item.inv2?.id,item.inv1Id,item.inv2Id].some(value=>String(value||'')===id));
      if(special)conflicts.push(teacher.name+' لديه تكليف لجنة خاصة أو لقاء في هذا اليوم.');
      if(floorChecker(teacher,{date}))
        conflicts.push(teacher.name+' مكلف بمراقبة الدور في هذا اليوم.');
    });
    if(conflicts.length){
      showToast('لا يمكن نقل التصحيح إلى '+date+'؛ '+[...new Set(conflicts)].slice(0,4).join(' '),'warning');
      return false;
    }
    const saved=await saveGradingReleaseDecision(row.key,'release',date,{preserveEditWorkspace:true});
    const decision=state.gradingReleaseDecisions?.[row.key];
    const refreshed=(state.gradingReleaseSchedule||[]).find(item=>String(item.key)===String(row.key));
    const persistedEnvelope=StorageManager.serialize();
    const persistedDraftDecision=persistedEnvelope?.officialEditWorkspace?.payload?.gradingReleaseDecisions?.[row.key];
    const officialSnapshotUnchanged=
      JSON.stringify(persistedEnvelope?.officialSnapshot||null)===officialSnapshotBeforeMove;
    const confirmed=saved===true&&decision?.status==='release'&&dayKey(decision.date)===date&&
      refreshed?.status==='released'&&dayKey(refreshed.releaseDate)===date&&
      window.ExamDistributionWorkspace?.activeMode==='edit'&&
      persistedEnvelope?.officialEditWorkspace?.mode==='edit'&&
      persistedDraftDecision?.status==='release'&&dayKey(persistedDraftDecision.date)===date&&
      officialSnapshotUnchanged&&!examCloudPendingPayload&&!examCloudConflict;
    return confirmed;
  }


  function reserveNameKey(value) {
    return String(value || '').normalize('NFKC')
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ').trim().toLocaleLowerCase('ar').slice(0, 160);
  }

  function withReserveOfficialRead(callback) {
    const workspace = window.ExamDistributionWorkspace;
    return typeof workspace?.withOfficialRead === 'function'
      ? workspace.withOfficialRead(callback)
      : callback();
  }

  // During an official-edit workspace, duty candidate checks must see the
  // edited committee seats: a teacher removed from a seat may be reassigned to
  // reserve or floor-monitor duty before the committee edit is approved. Outside
  // that workspace, retain the original official-snapshot read boundary.
  function withActiveCommitteeDutyRead(callback) {
    // All active draft modes use their own current committee seats. The
    // official snapshot is used only while the manager is outside a workspace.
    if (window.ExamDistributionWorkspace?.activeMode) return callback();
    return withReserveOfficialRead(callback);
  }

  function getOfficialIndependentLedgerSnapshot() {
    const official = window.ExamDistributionWorkspace?.getOfficialIndependentLedgers?.();
    const source = official && typeof official === 'object' ? official : {
      reserveTeacherAssignments:state.reserveTeacherAssignments || [],
      floorMonitorAssignments:state.floorMonitorAssignments || [],
      floorMonitorSubjectLabels:state.floorMonitorSubjectLabels || {}
    };
    return {
      reserveTeacherAssignments:Array.isArray(source.reserveTeacherAssignments)
        ? source.reserveTeacherAssignments.map(item => ({...item})) : [],
      floorMonitorAssignments:Array.isArray(source.floorMonitorAssignments)
        ? source.floorMonitorAssignments.map(item => ({...item})) : [],
      floorMonitorSubjectLabels:source.floorMonitorSubjectLabels &&
        typeof source.floorMonitorSubjectLabels === 'object'
        ? {...source.floorMonitorSubjectLabels} : {}
    };
  }

  function getReserveTeacherContext(options = {}) {
    return withActiveCommitteeDutyRead(() => {
    // Reserve periods must come from the expanded, effective committee schedule.
    // Raw Grade 11 exam rows can have an empty periodId even when each class has
    // an explicit saved period in g11ClassSettings; reading those rows creates
    // synthetic keys such as start-480 and hides the actual second period.
    const schedule = typeof getActiveCommittees === 'function'
      ? getActiveCommittees() : [];
    const periodGroups = typeof getExamPeriodGroups === 'function'
      ? getExamPeriodGroups(schedule) : [];
    const dateMap = new Map();
    periodGroups.forEach(group => {
      const date = dayKey(group.date);
      const periodId = String(group.periodId || getExamPeriodId(group) || '').trim();
      if (!date || !periodId) return;
      if (!dateMap.has(date)) dateMap.set(date, new Map());
      const periods = dateMap.get(date);
      if (!periods.has(periodId)) {
        periods.set(periodId, {
          id:periodId,
          label:String(group.label || (typeof getExamPeriodLabel === 'function'
            ? getExamPeriodLabel(group) : ('الفترة ' + periodId))),
          startMin:Number.isFinite(Number(group.startMin)) ? Number(group.startMin) : 0,
          endMin:Number.isFinite(Number(group.endMin)) ? Number(group.endMin) : 0
        });
      }
    });
    const dates = [...dateMap.entries()].sort((a,b) => a[0].localeCompare(b[0])).map(([date, periods]) => ({
      date,
      day:String(schedule.find(exam => dayKey(exam.date) === date)?.day || ''),
      periods:[...periods.values()].sort((a,b) =>
        a.startMin-b.startMin || String(a.id).localeCompare(String(b.id),'ar'))
    }));
    const expatIds = new Set((state.teachers?.expat || []).map(teacher => String(teacher?.id || '')).filter(Boolean));
    const teachers = [
      ...(state.teachers?.omani || []),
      ...(state.teachers?.expat || [])
    ].filter(teacher => teacher && teacher.id).map(teacher => ({
      id:String(teacher.id),
      name:String(teacher.name || '').trim(),
      subject:String(teacher.subject || teacher.specialization || teacher.specialty || teacher.subjectName || teacher.major || '').trim(),
      nat:String(teacher.nat || teacher.nationality || (expatIds.has(String(teacher.id)) ? 'وافد' : '')),
      isExpat:expatIds.has(String(teacher.id))
    })).filter(teacher => teacher.name);
    const officialLedgers = options.officialLedgers || getOfficialIndependentLedgerSnapshot();
    const scopedSignatureValidation = options.signaturePreviewValidation === true &&
      typeof isExamDailySignaturePreviewApproval === 'function' && isExamDailySignaturePreviewApproval() &&
      window.ExamDistributionWorkspace?.activeMode === 'edit';
    const canOpen = examCloudAccess?.canManage === true &&
      examCloudAccess?.isGeneralAdmin === true && (!EXAM_COMMITTEES_VIEWER_MODE || scopedSignatureValidation);
    return {
      dates,
      teachers:canOpen ? teachers : [],
      assignments:canOpen ? officialLedgers.reserveTeacherAssignments.map(item => ({...item})) : [],
      activeCommittees:canOpen ? schedule : [],
      canOpen,
      editable:canOpen && !EXAM_COMMITTEES_VIEWER_MODE && !saving
    };
    });
  }

  function getAvailableReserveTeachers(date, periodId, options = {}) {
    return withActiveCommitteeDutyRead(() => {
    const keyDate = dayKey(date), keyPeriod = String(periodId || '').trim();
    const context = options.context || getReserveTeacherContext();
    if (!context.canOpen || !context.dates.some(day =>
      day.date === keyDate && day.periods.some(period => period.id === keyPeriod))) return [];
    const officialLedgers = options.officialLedgers || getOfficialIndependentLedgerSnapshot();
    const existing = officialLedgers.reserveTeacherAssignments;
    const currentRecords = existing.filter(item =>
      dayKey(item.date) === keyDate && String(item.periodId || '') === keyPeriod);
    const currentIds = new Set(currentRecords.filter(item => item.manualOnly !== true)
      .map(item => String(item.teacherId || '')));
    // Union the active projection with the persisted state rows. In isolated
    // edit workspaces the active projection can be a filtered view; relying
    // on it alone may omit a real same-day assignment still present in state.
    const activeCommittees = Array.isArray(options.activeCommittees)
      ? options.activeCommittees
      : Array.isArray(context.activeCommittees)
        ? context.activeCommittees
        : typeof getActiveCommittees === 'function' ? getActiveCommittees() : [];
    const committeeSources = [
      ...(Array.isArray(activeCommittees) ? activeCommittees : []),
      ...(Array.isArray(state.assignments) ? state.assignments : [])
    ];
    const committeeIds = new Set(committeeSources
      .filter(item => dayKey(item?.date) === keyDate)
      .flatMap(item => [item?.inv1?.id,item?.inv2?.id,item?.inv1Id,item?.inv2Id])
      .filter(Boolean).map(String));
    const floorIds = new Set(officialLedgers.floorMonitorAssignments
      .filter(item => dayKey(item?.date) === keyDate)
      .map(item => String(item?.teacherId || '')).filter(Boolean));
    const reserveIdsOtherPeriods = new Set(existing.filter(item =>
      dayKey(item?.date) === keyDate && String(item?.periodId || '') !== keyPeriod && item.manualOnly !== true
    ).map(item => String(item.teacherId || '')).filter(Boolean));
    const specialIds = new Set((window.ExamSpecialCommittee?.getActiveRecords?.() || [])
      .filter(item => dayKey(item?.date) === keyDate)
      .flatMap(item => [item?.inv1?.id,item?.inv2?.id,item?.inv1Id,item?.inv2Id])
      .filter(Boolean).map(String));
    const roster = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
    const sourceById = new Map(roster.filter(item => item?.id).map(item => [String(item.id), item]));
    const hasCorrectionDuty = teacher => hasTeacherCorrectionRelease(teacher, keyDate);
    const periodSubjects = new Set((context.activeCommittees || activeCommittees || [])
      .filter(item => dayKey(item?.date) === keyDate &&
        String(item?.periodId || getExamPeriodId(item) || '') === keyPeriod)
      .map(item => normalizeTeacherExamSubject(item?.subject || item?.subjectName || ''))
      .filter(Boolean));
    const isSameSubjectTeacher = source => {
      const own = normalizeTeacherExamSubject(source?.subject || source?.specialization || source?.specialty || '');
      return !!own && periodSubjects.has(own);
    };
    const reserveGroups = pageSupportPairGroups(keyDate, activeCommittees);
    const reserveFirstPeriodId = reserveGroups ? periodGroupId(reserveGroups.first) : '';
    const reserveSecondPeriodId = reserveGroups ? periodGroupId(reserveGroups.second) : '';
    const committeeDutyRowsByTeacher = new Map();
    committeeSources.filter(item => dayKey(item?.date) === keyDate).forEach(item => {
      [item?.inv1?.id,item?.inv2?.id,item?.inv1Id,item?.inv2Id].filter(Boolean).forEach(value => {
        const id = String(value);
        if (!committeeDutyRowsByTeacher.has(id)) committeeDutyRowsByTeacher.set(id, new Map());
        committeeDutyRowsByTeacher.get(id).set(String(item.uid || ''), item);
      });
    });
    return context.teachers.map(person => {
      const id = String(person.id);
      const source = sourceById.get(id);
      // Personal absence/exemption, a reserve in another period, correction
      // release and Grade 12 duty are hard availability constraints. Priority
      // candidates may bypass same-day committee, floor-monitor or special-duty
      // conflicts, but must never bypass these hard exclusions.
      const hardUnavailableReason = !source ? 'المعلم غير موجود في دليل المعلمين' :
        hasTeacherDayException(source, keyDate) ? 'لديه استثناء أو إعفاء في هذا اليوم' :
        reserveIdsOtherPeriods.has(id) ? 'محفوظ في الاحتياط بفترة أخرى من اليوم' :
        hasCorrectionDuty(source) ? 'لديه تفريغ تصحيح في هذا اليوم' :
        (typeof isTeacherAssignedToGrade12OnDateForTeacher === 'function' &&
          isTeacherAssignedToGrade12OnDateForTeacher(source, keyDate)) ? 'لديه تكليف للصف الثاني عشر في هذا اليوم' : '';
      const committeeDutyRows = [...(committeeDutyRowsByTeacher.get(id)?.values() || [])];
    const reserveCommitteePair = canUseAdminPageDutyExceptions() &&
      !!reserveGroups && keyPeriod === reserveFirstPeriodId &&
      committeeDutyRows.length === 1 &&
      committeePeriodOrdinal(committeeDutyRows[0], committeeSources) === 2 &&
      String(committeeDutyRows[0].periodId || getExamPeriodId(committeeDutyRows[0]) || '') === reserveSecondPeriodId &&
      !isGrade12DutyCommittee(committeeDutyRows[0]) &&
      !floorIds.has(id) && !specialIds.has(id);
    const dutyConflictReason = floorIds.has(id) ? 'لديه تكليف مراقب دور في اليوم نفسه' :
        specialIds.has(id) ? 'لديه تكليف لجنة خاصة في اليوم نفسه' :
        (committeeIds.has(id) && !reserveCommitteePair) ? 'لديه مراقبة لجنة في اليوم نفسه' : '';
      const reason = hardUnavailableReason || dutyConflictReason;
      const isExpat = person.isExpat === true;
      const isSubjectTeacher = !!source && isSameSubjectTeacher(source);
      const isPriority = isExpat || isSubjectTeacher;
      // Priority allows a visible, explicitly selected exception to a same-day
      // task conflict only. It does not remove hard exclusions from the roster.
      const isEligible = !hardUnavailableReason && (!dutyConflictReason || isPriority);
      const isSelected = currentIds.has(id);
      return {
        ...person,
        subject:String(source?.subject || source?.specialization || source?.specialty || source?.subjectName || source?.major || person.subject || '').trim(),
        isExpat,
        isSubjectTeacher,
        isPriority,
        isHardUnavailable:!!hardUnavailableReason,
        isEligible,
        conflictReason:reason,
        isSelected
      };
    }).filter(person => person.isEligible || (person.isPriority && !person.isHardUnavailable) || person.isSelected)
      .sort((a,b) => Number(b.isPriority)-Number(a.isPriority) || a.name.localeCompare(b.name,'ar'));
    });
  }

  function reserveManualId(date, periodId, name) {
    const source = [date,periodId,reserveNameKey(name)].join('|');
    let hash = 2166136261;
    for (let index=0; index<source.length; index++) {
      hash ^= source.charCodeAt(index);
      hash = Math.imul(hash,16777619);
    }
    return 'manual-reserve:' + (hash >>> 0).toString(36);
  }

  async function saveReserveTeacherSelection(date, periodId, selectedIds, manualNames) {
    const keyDate = dayKey(date), keyPeriod = String(periodId || '').trim();
    const snapshot = withActiveCommitteeDutyRead(() => {
      const officialLedgers = getOfficialIndependentLedgerSnapshot();
      const context = getReserveTeacherContext({ officialLedgers });
      const available = new Map(getAvailableReserveTeachers(keyDate,keyPeriod, {
        context, officialLedgers
      }).map(person => [person.id,person]));
      return { officialLedgers, context, available };
    });
    const { officialLedgers, context, available } = snapshot;
    if (!context.canOpen || !context.editable || !window.ExamControlCloud?.saveReserveAssignments) {
      showToast('تعذر فتح سجل الاحتياط المستقل؛ تحقق من صلاحية مدير النظام واتصال الكنترول.', 'warning');
      return false;
    }
    const activeDay = context.dates.find(day => day.date === keyDate);
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(keyDate) ||
        !activeDay || !activeDay.periods.some(period => period.id === keyPeriod)) {
      showToast('اختر يوماً وفترة موجودين في جدول الاختبارات.', 'error');
      return false;
    }
    const ids = [...new Set((Array.isArray(selectedIds) ? selectedIds : [])
      .map(value => String(value || '').trim()).filter(Boolean))];
    const selectedNames = [];
    for (const id of ids) {
      const person = available.get(id);
      if (!person || person.isEligible !== true) {
        showToast('أحد المعلمين المختارين لم يعد متاحاً في اليوم والفترة المحددين؛ أزل اختياره أو حدّث القائمة.', 'warning');
        return false;
      }
      selectedNames.push({date:keyDate,periodId:keyPeriod,teacherId:id,displayName:person.name,manualOnly:false});
    }
    const rawManual = Array.isArray(manualNames) ? manualNames : String(manualNames || '').split(/[\r\n,،;؛]+/);
    const normalizedManual = [];
    const seenNames = new Set(selectedNames.map(item => reserveNameKey(item.displayName)));
    for (const raw of rawManual) {
      const name = String(raw || '').replace(/\s+/g,' ').trim().slice(0,160);
      const normalized = reserveNameKey(name);
      if (!normalized || seenNames.has(normalized)) continue;
      if (name.length < 2) {
        showToast('تأكد من كتابة الاسم كاملاً قبل الحفظ.', 'warning');
        return false;
      }
      if (context.teachers.some(person => reserveNameKey(person.name) === normalized)) {
        showToast('هذا الاسم موجود في قائمة المعلمين؛ اختره من قائمة الصح بدلاً من إدخاله يدوياً.', 'warning');
        return false;
      }
      seenNames.add(normalized);
      normalizedManual.push({
        date:keyDate,periodId:keyPeriod,
        teacherId:reserveManualId(keyDate,keyPeriod,name),
        displayName:name,manualOnly:true
      });
    }
    if (selectedNames.length + normalizedManual.length > 80) {
      showToast('الحد الأقصى 80 اسماً للاحتياط في الفترة الواحدة.', 'warning');
      return false;
    }
    const retained = officialLedgers.reserveTeacherAssignments
      .filter(item => !(dayKey(item.date) === keyDate && String(item.periodId || '') === keyPeriod));
    const nextAssignments = [...retained,...selectedNames,...normalizedManual];
    saving = true;
    try {
      const saved = await window.ExamControlCloud.saveReserveAssignments(nextAssignments);
      if (saved) {
        setStatus('حُفظ الاحتياط مستقلاً وظهر في كشف التوقيع اليومي ورسالة واتساب دون اعتماد تعديل التوزيع.', 'good');
        showToast('تم حفظ الاحتياط مستقلاً، وأصبحت الأسماء متاحة في الكشف وواتساب.', 'success');
      }
      return saved;
    } finally {
      saving = false;
      // Only the standby panel depends on this ledger. Rebuilding committee rows,
      // seat policies and floor-monitor controls behind the reserve dialog was
      // unnecessary work on every save.
      if (activeDate) renderStandbyAssignments(activeDate);
    }
  }

  window.ExamDistributionManagerAPI = {
    moveCorrectionReleaseDate,
    // Called when the independent floor-monitor dialog closes. Refresh only
    // the dependent side panels, not the full committee table or validation UI.
    refreshIndependentDutyPanels:function() {
      renderGlobalFloorMonitorOrphans();
      if (activeDate) {
        const list = orderedRecords(activeDate);
        renderFloorMonitorAssignments(activeDate, list);
        renderStandbyAssignments(activeDate);
      }
      return true;
    }
  };
  window.ExamReserveManagerAPI = {
    getContext:getReserveTeacherContext,
    getAvailable:getAvailableReserveTeachers,
    getCandidateSnapshot:function(date, periodId) {
      return withActiveCommitteeDutyRead(() => {
        const officialLedgers = getOfficialIndependentLedgerSnapshot();
        const context = getReserveTeacherContext({ officialLedgers });
        const day = context.dates.find(item => item.date === dayKey(date)) || context.dates[0];
        const period = day?.periods.find(item => String(item.id) === String(periodId || '')) ||
          day?.periods[0] || null;
        const availability = day && period
          ? getAvailableReserveTeachers(day.date, period.id, { context, officialLedgers })
          : [];
        return {
          context, officialLedgers,
          date:day?.date || '',
          periodId:String(period?.id || ''),
          availability
        };
      });
    },
    getAvailableFromSnapshot:function(snapshot, date, periodId) {
      if (!snapshot?.context || !snapshot?.officialLedgers) return [];
      if (snapshot.date === dayKey(date) && snapshot.periodId === String(periodId || '')) {
        return snapshot.availability || [];
      }
      return getAvailableReserveTeachers(date, periodId, {
        context:snapshot.context, officialLedgers:snapshot.officialLedgers
      });
    },
    validatePreviewSelection:function(date, periodId, teacherIds, ledgerOverride) {
      return withActiveCommitteeDutyRead(() => {
        const officialLedgers = ledgerOverride && typeof ledgerOverride === 'object'
          ? ledgerOverride : getOfficialIndependentLedgerSnapshot();
        const context = getReserveTeacherContext({ officialLedgers, signaturePreviewValidation:true });
        const available = new Map(getAvailableReserveTeachers(date, periodId, {
          context, officialLedgers
        }).map(person => [String(person.id),person]));
        return [...new Set((Array.isArray(teacherIds) ? teacherIds : []).map(String))]
          .every(id => available.get(id)?.isEligible === true);
      });
    },
    save:saveReserveTeacherSelection
  };
  window.ExamFloorMonitorManagerAPI = {
    getContext:getIndependentFloorMonitorContext,
    getCandidates:getIndependentFloorMonitorCandidates,
    // A manager render should build the full schedule/teacher context only once,
    // then reuse it for every subject card in that render.
    getCandidateSnapshot:function() {
      return withActiveCommitteeDutyRead(() => {
        const officialLedgers = getOfficialIndependentLedgerSnapshot();
        const context = getIndependentFloorMonitorContext({ officialLedgers });
        // Build every subject card's candidates before leaving the official/live
        // read. A later card lookup is a Map access only; it must not rehydrate
        // the entire official snapshot once per subject when no draft is open.
        const candidateResults = new Map();
        context.exams.forEach(exam => {
          const key = [exam.date, exam.periodId, exam.subjectKey].join('|');
          if (candidateResults.has(key)) return;
          candidateResults.set(key, getIndependentFloorMonitorCandidatesFromContext(
            context, exam.date, exam.periodId, exam.subjectKey, officialLedgers
          ));
        });
        return { context, officialLedgers, candidateResults };
      });
    },
    getCandidatesFromSnapshot:function(snapshot, date, periodId, subjectKey) {
      if (!snapshot?.context || !snapshot?.officialLedgers ||
          !(snapshot.candidateResults instanceof Map)) return { exception:[], subject:[], other:[] };
      return snapshot.candidateResults.get([dayKey(date), String(periodId || ''), floorSubjectKey(subjectKey)].join('|')) ||
        { exception:[], subject:[], other:[] };
    },
    saveSelection:saveIndependentFloorMonitorSelection,
    saveManualDay:saveManualFloorMonitorDay,
    validatePreviewSelection:function(date, periodId, subjectKey, teacherIds, ledgerOverride) {
      return withActiveCommitteeDutyRead(() => {
        const officialLedgers = ledgerOverride && typeof ledgerOverride === 'object'
          ? ledgerOverride : getOfficialIndependentLedgerSnapshot();
        const context = getIndependentFloorMonitorContext({ officialLedgers, signaturePreviewValidation:true });
        const candidates = getIndependentFloorMonitorCandidatesFromContext(
          context, date, periodId, subjectKey, officialLedgers
        );
        const available = new Set([
          ...(candidates.exception || []),...(candidates.subject || []),...(candidates.other || [])
        ].map(person => String(person.id)));
        return [...new Set((Array.isArray(teacherIds) ? teacherIds : []).map(String))]
          .every(id => available.has(id));
      });
    },
    resolveLegacySelection:resolveLegacyFloorMonitorSelection
  };

  window.openExamDistributionManager = openManager;
  window.refreshExamDistributionManager = renderManager;
  window.refreshExamDistributionProposalSummary = refreshProposalMetricsOnly;
  window.refreshExamGradingReleaseControls = renderGradingReleaseControls;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindEvents, { once: true });
  else bindEvents();
})();