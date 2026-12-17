// =========================================================================
// MODULE 10A: Swap & Duty-Exchange Dialog Renderers
// =========================================================================
// Candidate-list presentation only. Eligibility validation, mutations, authorization and saving stay in the main application.

    function renderSwapCandidates() {
      if (!state.swapTarget || !state.teacherStats) return;
      const { uid, role } = state.swapTarget;
      const c = (state.assignments || []).find(x => x.uid === uid);
      if (!c) return;
      const q = document.getElementById('modal-swap-search').value.trim().toLocaleLowerCase('ar');
      const evaluated = getMonitorReplacementCandidates(c, role, q).filter(item => item.ok);
      const outgoing = Number(role) === 1 ? c.inv1 : c.inv2;
      const actionLabel = outgoing ? 'استبدال' : 'تعيين';

      document.getElementById('modal-swap-list').innerHTML = evaluated.length ? evaluated.map(({ t, pairingPreferred }) => {
        const nationalityNote = pairingPreferred ? ' • يحقق مزج الجنسية' : '';
        return `
          <div class="flex items-center justify-between gap-3 p-2.5 hover:bg-slate-50 text-xs">
            <div class="min-w-0">
              <div class="font-extrabold text-slate-800">${SecurityUtils.escapeHtml(t.name)} <span class="text-[10px] text-slate-500">(${Number(t.hours || 0)} س • ${SecurityUtils.escapeHtml(t.subject || 'عام')})</span></div>
              <div class="text-[10px] text-emerald-700 font-bold">✅ مرشح مؤهل وفق جميع شروط اللجنة${nationalityNote}</div>
            </div>
            <button data-confirm-swap="${SecurityUtils.escapeHtml(t.id)}" class="bg-teal-700 hover:bg-teal-800 text-white cursor-pointer px-3 py-1 rounded-lg font-bold shrink-0">
              ${actionLabel}
            </button>
          </div>
        `;
      }).join('') : '<p class="p-4 text-xs font-bold text-amber-800">لا يوجد حالياً مرشح مؤهل يستوفي جميع شروط هذه اللجنة.</p>';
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
        if (other.uid === current.uid) return;
        [1,2].forEach(otherRole => {
          const otherTeacher = otherRole === 1 ? other.inv1 : other.inv2;
          if (!otherTeacher || otherTeacher.id === currentTeacher.id) return;
          const incoming = state.teacherStats.find(t => t.id === otherTeacher.id);
          const outgoing = state.teacherStats.find(t => t.id === currentTeacher.id);
          const currentPartner = Number(role) === 1 ? current.inv2 : current.inv1;
          const otherPartner = Number(otherRole) === 1 ? other.inv2 : other.inv1;
          const incomingIssue = getDutyExchangeEligibilityError(incoming, current, other.uid, currentPartner);
          const outgoingIssue = getDutyExchangeEligibilityError(outgoing, other, current.uid, otherPartner);
          const issues = [incomingIssue, outgoingIssue].filter(Boolean);
          const sameDayOverlap = normalizeExamDutyDate(other.date) === normalizeExamDutyDate(current.date) &&
            examDutyTimesOverlap(current, other);
          if (sameDayOverlap) {
            issues.push('تعارض وقتي: فترة اللجنة الأخرى تتداخل مع فترة هذه اللجنة في اليوم نفسه.');
          }
          const searchable = [otherTeacher.name, other.subject, other.grade, other.date, other.day, other.committeeLabel].join(' ').toLocaleLowerCase('ar');
          if (q && !searchable.includes(q)) return;
          const currentStart = Number(current.startMin);
          const currentEnd = Number(current.endMin);
          const otherStart = Number(other.startMin);
          const otherEnd = Number(other.endMin);
          const currentDutyHours = Number.isFinite(currentStart) && Number.isFinite(currentEnd) && currentEnd > currentStart
            ? (currentEnd - currentStart) / 60 : null;
          const otherDutyHours = Number.isFinite(otherStart) && Number.isFinite(otherEnd) && otherEnd > otherStart
            ? (otherEnd - otherStart) / 60 : null;
          const outgoingHours = Number(outgoing?.hours);
          const incomingHours = Number(incoming?.hours);
          if (currentDutyHours === null || otherDutyHours === null ||
              !Number.isFinite(outgoingHours) || !Number.isFinite(incomingHours)) {
            issues.push('تعذر حساب نصاب الساعات الفعلي أو مدة أحد التكليفين من البيانات المسجلة؛ لا يمكن اعتماد ترتيب نصاب لهذا التبادل.');
          }
          // Use the exact scheduled duration of each exchanged duty and the
          // actual recorded teacher totals. Missing source values disqualify the
          // recommendation instead of being silently treated as zero.
          const outgoingAfterHours = currentDutyHours === null || otherDutyHours === null || !Number.isFinite(outgoingHours)
            ? null : Math.max(0, outgoingHours - currentDutyHours + otherDutyHours);
          const incomingAfterHours = currentDutyHours === null || otherDutyHours === null || !Number.isFinite(incomingHours)
            ? null : Math.max(0, incomingHours - otherDutyHours + currentDutyHours);
          const resultingWorkloadGap = outgoingAfterHours === null || incomingAfterHours === null
            ? Number.POSITIVE_INFINITY : Math.abs(outgoingAfterHours - incomingAfterHours);
          items.push({
            other, otherRole, otherTeacher, issues, ok: issues.length === 0,
            outgoingHours, incomingHours, outgoingAfterHours, incomingAfterHours,
            resultingWorkloadGap
          });
        });
      });
      items.sort((a,b) =>
        Number(b.ok) - Number(a.ok) ||
        (a.ok && b.ok ? a.resultingWorkloadGap - b.resultingWorkloadGap : 0) ||
        a.other.date.localeCompare(b.other.date) ||
        a.other.startMin - b.other.startMin ||
        a.otherTeacher.name.localeCompare(b.otherTeacher.name, 'ar')
      );
      document.getElementById('modal-duty-exchange-list').innerHTML = items.length ? items.map(item => `
        <div class="flex flex-wrap items-center justify-between gap-3 p-3 ${item.ok ? 'hover:bg-sky-50' : 'bg-rose-50/50'}">
          <div class="min-w-0 flex-1">
            <div class="font-extrabold text-slate-900 text-xs">${SecurityUtils.escapeHtml(item.otherTeacher.name)}</div>
            <div class="text-[10px] text-slate-600 mt-1">${SecurityUtils.escapeHtml(item.other.day)} ${SecurityUtils.escapeHtml(item.other.date)} • ${SecurityUtils.escapeHtml(item.other.start)}–${SecurityUtils.escapeHtml(item.other.end)} • ${SecurityUtils.escapeHtml(item.other.grade)} • ${SecurityUtils.escapeHtml(item.other.subject)}</div>
            <div class="text-[10px] text-slate-600 mt-1">النصاب الحالي: ${Number.isFinite(item.outgoingHours) ? item.outgoingHours.toFixed(2) : 'غير متاح'} س / ${Number.isFinite(item.incomingHours) ? item.incomingHours.toFixed(2) : 'غير متاح'} س • بعد التبادل: ${Number.isFinite(item.outgoingAfterHours) ? item.outgoingAfterHours.toFixed(2) : 'غير محسوب'} س / ${Number.isFinite(item.incomingAfterHours) ? item.incomingAfterHours.toFixed(2) : 'غير محسوب'} س • الفارق: ${Number.isFinite(item.resultingWorkloadGap) ? item.resultingWorkloadGap.toFixed(2) : 'غير محسوب'} س</div>
            <div class="text-[10px] ${item.ok ? 'text-emerald-700' : 'text-rose-700'} font-bold mt-1">${item.ok ? 'مناسب للتبادل — مرتب حسب أقل فارق نصاب بعد التبادل' : '⛔ ' + SecurityUtils.escapeHtml(item.issues.join(' • '))}</div>
          </div>
          <button type="button" data-confirm-duty-exchange="${SecurityUtils.escapeHtml(item.other.uid)}" data-exchange-role="${item.otherRole}" ${item.ok ? '' : 'disabled'} class="${item.ok ? 'bg-sky-700 hover:bg-sky-800 text-white' : 'bg-slate-200 text-slate-400 cursor-not-allowed'} rounded-lg px-3 py-2 text-[11px] font-extrabold shrink-0">تبادل التكليفين</button>
        </div>
      `).join('') : '<p class="p-4 text-xs font-bold text-slate-600">لا توجد لجان أخرى تستوفي شروط التبادل حالياً. جرّب البحث أو راجع اليوم والتوقيت وأهلية المراقبين.</p>';
    }
