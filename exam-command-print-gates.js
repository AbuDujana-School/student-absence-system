/* Read-only print-approval gate calculation.
 * Receives a report-scoped state snapshot and never mutates it.
 */
function getPrintGateResults(state, context = {}) {
  const action = String(context.action || 'preview');
  const assignments = Array.isArray(context.assignments)
    ? context.assignments
    : (Array.isArray(state.assignments) ? state.assignments : []);
  const expectedUids = Array.isArray(context.expectedCommitteeUids)
    ? context.expectedCommitteeUids.map(String) : null;
  const assignmentByUid = new Map(assignments.map(item => [String(item.uid || ''), item]));
  const scopedAssignments = expectedUids
    ? expectedUids.map(uid => assignmentByUid.get(uid) || { uid, inv1: null, inv2: null })
    : assignments;
  const requiresCommitteePlan = action !== 'doors';
  const cloudSynced = context.cloudSynced !== false;
  const hasDistribution = scopedAssignments.length > 0 &&
    scopedAssignments.some(committee => !!committee.inv1 || !!committee.inv2);
  const validation = context.validation || state.lastValidation || null;
  const validationOk = !!validation && validation.ok === true;
  const needsReview = (validation?.requiresReview || []).length > 0;
  const seatsComplete = scopedAssignments.length > 0 && scopedAssignments.every(committee =>
    !!committee.inv1 && !!committee.inv2 && committee.inv1.id !== committee.inv2.id
  );

  const allAssignments = Array.isArray(state.assignments) ? state.assignments : [];
  const assignedTeacherIds = new Set(allAssignments.flatMap(committee =>
    [committee.inv1?.id, committee.inv2?.id].filter(Boolean)
  ));
  const roster = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
  const unassignedTeacher = roster.find(teacher => !assignedTeacherIds.has(teacher.id));

  const standbyPeriods = Array.isArray(context.standbyPeriods)
    ? context.standbyPeriods
    : Object.values(state.standbyByPeriod || state.standbyPlan?.byPeriod || {});
  const standbyShortages = Array.isArray(context.standbyShortages)
    ? context.standbyShortages
    : (state.standbyPlan?.shortages || []);
  const periodShortage = standbyPeriods.find(period =>
    (Array.isArray(period.teachers) ? period.teachers.length : 0) < Number(period.required || 0)
  );
  const standbyShortage = standbyShortages[0] || (periodShortage ? {
    label: periodShortage.label || 'فترة اختبار',
    date: periodShortage.date || '',
    assigned: (periodShortage.teachers || []).length,
    required: periodShortage.required || 0
  } : null);
  const standbyComplete = hasDistribution && !standbyShortage;
  const releaseIssues = Array.isArray(state.gradingReleaseUnresolved) ? state.gradingReleaseUnresolved : [];
  const scopedStageIds = new Set(scopedAssignments.map(item => String(item.stageId || item.grade || '')).filter(Boolean));
  const scopedReleaseIssues = scopedStageIds.size
    ? releaseIssues.filter(item => scopedStageIds.has(String(item.stageId || '')))
    : releaseIssues;
  const releasePlanOk = scopedStageIds.size
    ? (scopedReleaseIssues.length === 0 && (state.gradingReleasePlanOk !== false || releaseIssues.length > 0))
    : state.gradingReleasePlanOk !== false;
  const requiresStandby = ['daily-comprehensive', 'daily', 'general'].includes(action);

  const notRequiredDetail = 'لا يلزم هذا الشرط لهذا الكشف.';
  return [
    {
      id: 'distribution',
      label: 'وجود توزيع مراقبة نشط',
      ok: !requiresCommitteePlan || hasDistribution,
      blocking: requiresCommitteePlan,
      detail: !requiresCommitteePlan
        ? notRequiredDetail
        : (hasDistribution
          ? 'يوجد توزيع محفوظ؛ يمكن أن يكون آلياً أو مكتملاً يدوياً.'
          : 'لم يُحفظ أي تكليف مراقبة بعد. ابدأ التوزيع أو أضف المراقبين يدوياً.'),
      fix: 'distribution',
      action: 'فتح التوزيع'
    },
    {
      id: 'freshness',
      label: 'حداثة نتائج التوزيع',
      ok: !requiresCommitteePlan || (hasDistribution && state.distributionDirty !== true && cloudSynced),
      blocking: requiresCommitteePlan,
      detail: !requiresCommitteePlan
        ? notRequiredDetail
        : (!cloudSynced
          ? 'لم يصل تأكيد المزامنة السحابية لآخر تعديل؛ تحقق من الاتصال وانتظر تأكيد الحفظ قبل الطباعة.'
          : (state.distributionDirty
            ? 'توجد تعديلات لم تُعتمد بعد. أكمل اللجان يدوياً أو أعد التوزيع ثم راجع النتائج.'
            : (hasDistribution ? 'الخطة الحالية مواكبة للتعديلات والمعتمدة.' : 'يلزم حفظ تكليفات المراقبة أولاً.'))),
      fix: 'distribution',
      action: 'مراجعة التوزيع'
    },
    {
      id: 'validation',
      label: 'اجتياز التحقق المستقل',
      ok: !requiresCommitteePlan || validationOk,
      blocking: requiresCommitteePlan,
      detail: !requiresCommitteePlan
        ? notRequiredDetail
        : (validationOk
          ? 'لم يرصد المدقق المستقل تعارضات في اللجان المشمولة بالكشف.'
          : ((validation?.violations || []).length
            ? 'توجد مخالفات فعلية: ' + validation.violations.slice(0, 2).join('؛ ')
            : 'لم يكتمل التحقق المستقل من التكليفات بعد.')),
      fix: 'results',
      action: 'مراجعة النتائج'
    },
    {
      id: 'release',
      label: 'سلامة مواعيد تفريغ المواد للتصحيح',
      ok: !requiresCommitteePlan || releasePlanOk,
      blocking: requiresCommitteePlan,
      detail: !requiresCommitteePlan
        ? notRequiredDetail
        : (releasePlanOk
          ? 'قرارات التفريغ في نطاق هذا الكشف صالحة.'
          : (scopedReleaseIssues.slice(0, 2).map(item =>
              (item.groupLabel || item.groupId || 'قسم') + ' بعد اختبار ' + (item.date || '') +
              (item.reason ? ': ' + item.reason : '')
            ).join('؛ ') || 'يوجد تاريخ تفريغ غير صالح؛ راجع قرارات التفريغ قبل الطباعة.')),
      fix: 'distribution',
      action: 'مراجعة التفريغ'
    },
    {
      id: 'review',
      label: 'اعتماد بيانات التخصص والجنسية',
      ok: !requiresCommitteePlan || !needsReview,
      blocking: requiresCommitteePlan,
      detail: !requiresCommitteePlan
        ? notRequiredDetail
        : (needsReview
          ? 'توجد بيانات تخصص أو جنسية للمراقبين المكلفين تحتاج إلى تأكيد.'
          : 'لا توجد بيانات معلقة للمراجعة في اللجان المشمولة بالكشف.'),
      fix: 'teachers',
      action: 'مراجعة المعلمين'
    },
    {
      id: 'seats',
      label: 'اكتمال مقعدي كل لجنة',
      ok: !requiresCommitteePlan || seatsComplete,
      blocking: requiresCommitteePlan,
      detail: !requiresCommitteePlan
        ? notRequiredDetail
        : (seatsComplete
          ? 'كل لجنة في نطاق الكشف لها مراقبان مختلفان.'
          : 'توجد لجنة في نطاق الكشف ينقصها مراقب أو بها تكرار. أكملها يدوياً من إدارة توزيع المراقبين.'),
      fix: 'distribution',
      action: 'مراجعة اللجان'
    },
    {
      id: 'roster',
      label: 'إدراج جميع المعلمين في النصاب',
      ok: action === 'doors' || !unassignedTeacher,
      blocking: false,
      detail: action === 'doors'
        ? notRequiredDetail
        : (unassignedTeacher
          ? 'تنبيه عدالة: يوجد معلم بلا تكليف مراقبة: ' + unassignedTeacher.name +
            '. لا يمنع ذلك طباعة كشف اللجان ما دامت اللجان مكتملة واجتازت التحقق.'
          : 'جميع المعلمين في القائمة لديهم تكليف مراقبة.'),
      fix: 'teachers',
      action: 'مراجعة قائمة المعلمين'
    },
    {
      id: 'standby',
      label: 'اكتمال احتياط جميع الفترات',
      ok: action === 'doors' || standbyComplete,
      blocking: requiresStandby,
      detail: action === 'doors'
        ? notRequiredDetail
        : (requiresStandby
          ? (standbyShortage
            ? 'نقص في ' + (standbyShortage.label || 'فترة اختبار') + ' يوم ' +
              (standbyShortage.date || '') + ' (' +
              (standbyShortage.assigned ?? '?') + ' / ' +
              (standbyShortage.required ?? '?') + ').'
            : 'احتياط جميع الفترات المطلوبة في هذا الكشف مكتمل.')
          : (standbyShortage
            ? 'تنبيه احتياط: يوجد نقص، لكنه لا يمنع طباعة هذا الكشف؛ يلزم فقط للكشف الشامل الذي يتضمن أسماء الاحتياط.'
            : 'احتياط جميع الفترات مكتمل، ولا يشترطه هذا الكشف.')),
      fix: 'results',
      action: 'مراجعة الاحتياط'
    }
  ];
}
