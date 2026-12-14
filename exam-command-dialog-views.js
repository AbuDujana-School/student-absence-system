// =========================================================================
// MODULE 10A: Swap & Duty-Exchange Dialog Renderers
// =========================================================================
// Candidate-list presentation only. Eligibility validation, mutations, authorization and saving stay in the main application.

    function renderSwapCandidates() {
      if (!state.swapTarget || !state.teacherStats) return;
      const { uid, role } = state.swapTarget;
      const c = state.assignments.find(x => x.uid === uid);
      if (!c) return;
      const q = document.getElementById('modal-swap-search').value.trim().toLocaleLowerCase('ar');
      const otherInv = role === 1 ? c.inv2 : c.inv1;
      const period = state.standbyByPeriod?.[getExamPeriodKey(c)];
      const basicStandbyIds = new Set((period?.teachers || []).map(teacher => teacher.id));
      const additionalStandbyIds = new Set((period?.additionalTeachers || []).map(teacher => teacher.id));
      const standbyIds = new Set([...basicStandbyIds, ...additionalStandbyIds]);
      const hasConfirmedNationality = t => ['عماني', 'وافد'].includes(t?.nat) && t.nationalityNeedsReview !== true;
      const evaluated = state.teacherStats
        .filter(t => standbyIds.has(t.id) && (!otherInv || t.id !== otherInv.id) &&
          (!q || String(t.name || '').toLocaleLowerCase('ar').includes(q)))
        .map(t => {
          const issues = [];
          if (ConstraintValidator.isSubjectConflict(t, c)) issues.push('تعارض التخصص');
          if (isGrade12CommitteeRecord(c) && (state.assignments || []).some(item =>
            item.uid !== c.uid && isGrade12CommitteeRecord(item) &&
            (String(item.inv1?.id || '') === String(t.id) || String(item.inv2?.id || '') === String(t.id))
          )) issues.push('استنفد تكليف الصف الثاني عشر الوحيد');
          if (!teacherServesReleaseStage(t, c.stageId || c.grade)) issues.push('لا يخدم هذه المرحلة');
          if (ConstraintValidator.isExcused(t, c.date)) issues.push('يوم استثناء');
          if (ConstraintValidator.isGradingReleaseDay(t, c.date, state.releaseMap)) issues.push('يوم تصحيح');
          if (t.slots.some(slot => slot.uid !== c.uid && slot.date === c.date)) issues.push('مكلف بمراقبة أخرى في اليوم نفسه');
          if (isTeacherPinnedAsStandbyOnDate(t.id, c.date) &&
              !(state.standbyManualByPeriod?.[getExamPeriodKey(c)] || []).map(String).includes(String(t.id))) {
            issues.push('مثبت احتياطًا لفترة أخرى في اليوم نفسه');
          }
          const pairingPreferred = hasConfirmedNationality(otherInv) && hasConfirmedNationality(t) && t.nat !== otherInv.nat;
          const standbyType = basicStandbyIds.has(t.id) ? 'احتياط أساسي' : 'احتياط إضافي متحرك';
          return { t, issues, ok: issues.length === 0, pairingPreferred, standbyType };
        })
        .sort((a,b) => {
          if (a.ok !== b.ok) return Number(b.ok) - Number(a.ok);
          if (a.t.hours !== b.t.hours) return a.t.hours - b.t.hours;
          if (c.startMin >= 600 && a.t.afternoonCount !== b.t.afternoonCount) return a.t.afternoonCount - b.t.afternoonCount;
          if (a.t.daysSet.size !== b.t.daysSet.size) return a.t.daysSet.size - b.t.daysSet.size;
          const currentDayIndex = ExamConfig.EXAM_DATES_ORDER.indexOf(c.date);
          const gapA = currentDayIndex - a.t.maxDayIdx;
          const gapB = currentDayIndex - b.t.maxDayIdx;
          const restedA = gapA >= 2, restedB = gapB >= 2;
          if (restedA !== restedB) return restedA ? -1 : 1;
          if (gapA !== gapB) return gapB - gapA;
          if (a.pairingPreferred !== b.pairingPreferred) return a.pairingPreferred ? -1 : 1;
          return a.t.name.localeCompare(b.t.name, 'ar');
        });

      document.getElementById('modal-swap-list').innerHTML = evaluated.length ? evaluated.map(({ t, issues, ok, standbyType }) => {
        const canSelect = ok;
        return `
          <div class="flex items-center justify-between gap-3 p-2.5 ${ok ? 'hover:bg-slate-50' : 'bg-rose-50/40'} text-xs">
            <div class="min-w-0">
              <div class="font-extrabold text-slate-800">${SecurityUtils.escapeHtml(t.name)} <span class="text-[10px] text-slate-500">(${t.hours} س • ${SecurityUtils.escapeHtml(t.subject || 'عام')})</span></div>
              <div class="text-[10px] ${ok ? 'text-emerald-700 font-bold' : 'text-rose-600 font-bold'}">${ok ? '✅ ' + standbyType + ' مؤهل لهذه الفترة' : `⛔ ${issues.join(' • ')}`}</div>
            </div>
            <button data-confirm-swap="${SecurityUtils.escapeHtml(t.id)}" ${canSelect ? '' : 'disabled'} class="${ok ? 'bg-teal-700 hover:bg-teal-800 text-white cursor-pointer' : 'bg-slate-200 text-slate-400 cursor-not-allowed'} px-3 py-1 rounded-lg font-bold shrink-0">
              ${ok ? 'استبدال' : 'محظور'}
            </button>
          </div>
        `;
      }).join('') : '<p class="p-4 text-xs font-bold text-amber-800">لا يوجد معلم احتياط مؤهل في هذه الفترة يمكنه استبدال المراقب الحالي.</p>';
    }

    function renderDutyExchangeCandidates() {
      if (!state.dutyExchangeTarget) return;
      const { uid, role } = state.dutyExchangeTarget;
      const current = (state.assignments || []).find(c => c.uid === uid);
      if (!current) return;
      const currentTeacher = role === 1 ? current.inv1 : current.inv2;
      if (!currentTeacher) return;
      const q = document.getElementById('modal-duty-exchange-search').value.trim().toLocaleLowerCase('ar');
      const items = [];
      (state.assignments || []).forEach(other => {
        if (other.uid === current.uid || other.date === current.date) return;
        [1,2].forEach(otherRole => {
          const otherTeacher = otherRole === 1 ? other.inv1 : other.inv2;
          if (!otherTeacher || otherTeacher.id === currentTeacher.id) return;
          const incoming = state.teacherStats.find(t => t.id === otherTeacher.id);
          const outgoing = state.teacherStats.find(t => t.id === currentTeacher.id);
          const incomingIssue = getDutyExchangeEligibilityError(incoming, current, other.uid);
          const outgoingIssue = getDutyExchangeEligibilityError(outgoing, other, current.uid);
          const issues = [incomingIssue, outgoingIssue].filter(Boolean);
          const searchable = [otherTeacher.name, other.subject, other.grade, other.date, other.day, other.committeeLabel].join(' ').toLocaleLowerCase('ar');
          if (q && !searchable.includes(q)) return;
          items.push({ other, otherRole, otherTeacher, issues, ok: issues.length === 0 });
        });
      });
      items.sort((a,b) =>
        Number(b.ok) - Number(a.ok) ||
        a.other.date.localeCompare(b.other.date) ||
        a.other.startMin - b.other.startMin ||
        a.otherTeacher.name.localeCompare(b.otherTeacher.name, 'ar')
      );
      document.getElementById('modal-duty-exchange-list').innerHTML = items.length ? items.map(item => `
        <div class="flex flex-wrap items-center justify-between gap-3 p-3 ${item.ok ? 'hover:bg-sky-50' : 'bg-rose-50/50'}">
          <div class="min-w-0 flex-1">
            <div class="font-extrabold text-slate-900 text-xs">${SecurityUtils.escapeHtml(item.otherTeacher.name)}</div>
            <div class="text-[10px] text-slate-600 mt-1">${SecurityUtils.escapeHtml(item.other.day)} ${SecurityUtils.escapeHtml(item.other.date)} • ${SecurityUtils.escapeHtml(item.other.start)}–${SecurityUtils.escapeHtml(item.other.end)} • ${SecurityUtils.escapeHtml(item.other.grade)} • ${SecurityUtils.escapeHtml(item.other.subject)}</div>
            <div class="text-[10px] ${item.ok ? 'text-emerald-700' : 'text-rose-700'} font-bold mt-1">${item.ok ? 'مناسب للتبادل — سيتم نقل المعلمين في التكليفين معًا' : '⛔ ' + SecurityUtils.escapeHtml(item.issues.join(' • '))}</div>
          </div>
          <button type="button" data-confirm-duty-exchange="${SecurityUtils.escapeHtml(item.other.uid)}" data-exchange-role="${item.otherRole}" ${item.ok ? '' : 'disabled'} class="${item.ok ? 'bg-sky-700 hover:bg-sky-800 text-white' : 'bg-slate-200 text-slate-400 cursor-not-allowed'} rounded-lg px-3 py-2 text-[11px] font-extrabold shrink-0">تبادل التكليفين</button>
        </div>
      `).join('') : '<p class="p-4 text-xs font-bold text-slate-600">لا توجد تكليفات في أيام أخرى تطابق شروط التبادل.</p>';
    }
