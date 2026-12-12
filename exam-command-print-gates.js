/* Read-only print-approval gate calculation.
 * Receives an explicit Exam Control state snapshot and never mutates it.
 */
function getPrintGateResults(state) {
  const assignments = Array.isArray(state.assignments) ? state.assignments : [];
  const hasDistribution = assignments.length > 0 && !!state.teacherStats;
  const validationOk = !!state.lastValidation && state.lastValidation.ok === true;
  const needsReview = (state.lastValidation?.requiresReview || []).length > 0;
  const seatsComplete = hasDistribution && assignments.every(committee =>
    !!committee.inv1 && !!committee.inv2 && committee.inv1.id !== committee.inv2.id
  );
  const assignedTeacherIds = new Set(assignments.flatMap(committee =>
    [committee.inv1?.id, committee.inv2?.id].filter(Boolean)
  ));
  const roster = [...(state.teachers?.omani || []), ...(state.teachers?.expat || [])];
  const unassignedTeacher = roster.find(teacher => !assignedTeacherIds.has(teacher.id));
  const standbyShortage = state.standbyPlan?.shortages?.[0] || null;
  const standbyComplete = hasDistribution && state.standbyPlan?.ok === true &&
    (state.standbyPlan?.shortages || []).length === 0;

  return [
    { id: 'distribution', label: 'وجود توزيع مراقبة نشط', ok: hasDistribution, detail: hasDistribution ? 'يوجد توزيع قابل للمراجعة.' : 'لم يُنشأ توزيع مراقبة بعد.', fix: 'distribution', action: 'فتح التوزيع' },
    { id: 'freshness', label: 'حداثة نتائج التوزيع', ok: hasDistribution && !state.distributionDirty, detail: state.distributionDirty ? 'توجد تعديلات بعد آخر توزيع.' : (hasDistribution ? 'النتائج مواكبة للبيانات الحالية.' : 'يلزم إنشاء التوزيع أولاً.'), fix: 'distribution', action: 'مراجعة التوزيع' },
    { id: 'validation', label: 'اجتياز التحقق المستقل', ok: validationOk, detail: validationOk ? 'لم يرصد المدقق المستقل تعارضات.' : 'التوزيع لم يجتز التحقق المستقل.', fix: 'results', action: 'مراجعة النتائج' },
    { id: 'review', label: 'اعتماد بيانات التخصص والجنسية', ok: !needsReview, detail: needsReview ? 'توجد بيانات تحتاج إلى تأكيد.' : 'لا توجد بيانات معلقة للمراجعة.', fix: 'teachers', action: 'مراجعة المعلمين' },
    { id: 'seats', label: 'اكتمال مقعدي كل لجنة', ok: seatsComplete, detail: seatsComplete ? 'كل لجنة لها مراقبان مختلفان.' : 'توجد لجنة ناقصة أو بها تكرار مراقب.', fix: 'home', action: 'مراجعة اللجان' },
    { id: 'roster', label: 'إدراج جميع المعلمين في النصاب', ok: hasDistribution && !unassignedTeacher, detail: unassignedTeacher ? 'لا يمكن الطباعة: يوجد معلم بلا تكليف مراقبة: ' + unassignedTeacher.name : (hasDistribution ? 'جميع المعلمين في القائمة لديهم تكليف.' : 'لا يمكن فحص النصاب قبل التوزيع.'), fix: 'teachers', action: 'مراجعة قائمة المعلمين' },
    { id: 'standby', label: 'اكتمال احتياط جميع الفترات', ok: standbyComplete, detail: standbyShortage ? 'نقص في ' + standbyShortage.label + ' يوم ' + standbyShortage.date + ' (' + standbyShortage.assigned + ' / ' + standbyShortage.required + ').' : (standbyComplete ? 'احتياط كل فترة مكتمل.' : 'يلزم إكمال حساب الاحتياط بعد التوزيع.'), fix: 'results', action: 'مراجعة الاحتياط' }
  ];
}
