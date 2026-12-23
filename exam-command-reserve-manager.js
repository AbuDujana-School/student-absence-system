(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));
  const dateLabel = value => {
    const parts = String(value || '').slice(0,10).replace(/-/g,'/').split('/');
    return parts.length === 3 ? parts[2] + ' / ' + parts[1] + ' / ' + parts[0] : String(value || '');
  };
  const periodLabel = period => String(period && period.label || ('الفترة ' + (period && period.id || '')));
  const api = () => window.ExamReserveManagerAPI || null;

  let activeDate = '';
  let activePeriodId = '';
  let selectedIds = new Set();
  let manualText = '';

  function close() {
    $('modal-exam-reserve-manager')?.classList.add('hidden');
  }

  function open() {
    const modal = $('modal-exam-reserve-manager');
    if (!modal) return;
    modal.classList.remove('hidden');
    // Let the first render snapshot choose the first official date/period.
    // Reading the context here and then reading it again for availability
    // duplicated the full official-state projection on every modal open.
    activeDate = '';
    activePeriodId = '';
    selectedIds = new Set();
    manualText = '';
    render();
  }

  function loadSelection(context) {
    const saved = (context.assignments || []).filter(item =>
      String(item.date || '').replace(/-/g,'/').slice(0,10) === activeDate &&
      String(item.periodId || '') === activePeriodId && item.manualOnly !== true
    );
    selectedIds = new Set(saved.map(item => String(item.teacherId || '')).filter(Boolean));
    const manual = (context.assignments || []).filter(item =>
      String(item.date || '').replace(/-/g,'/').slice(0,10) === activeDate &&
      String(item.periodId || '') === activePeriodId && item.manualOnly === true
    );
    manualText = manual.map(item => String(item.displayName || '')).filter(Boolean).join('\n');
  }

  function selectedPeriod(day) {
    return (day?.periods || []).find(period => String(period.id) === activePeriodId) ||
      (day?.periods || [])[0] || null;
  }

  function render() {
    const host = $('exam-reserve-manager-content');
    const service = api();
    if (!host) return;
    if (!service || typeof service.getContext !== 'function' || typeof service.getAvailable !== 'function') {
      host.innerHTML = '<p class="erm-empty">تعذر تحميل إدارة الاحتياط. أعد تحميل صفحة الكنترول.</p>';
      return;
    }
    const candidateSnapshot = typeof service.getCandidateSnapshot === 'function'
      ? service.getCandidateSnapshot(activeDate, activePeriodId) : null;
    const context = candidateSnapshot?.context || service.getContext();
    if (!context.canOpen) {
      host.innerHTML = '<p class="erm-readonly">إدارة معلمي الاحتياط متاحة لمدير النظام العام فقط.</p>';
      return;
    }
    const dates = context.dates || [];
    if (!dates.length) {
      host.innerHTML = '<p class="erm-empty">لا توجد أيام أو فترات اختبار في الجدول الحالي.</p>';
      return;
    }
    const day = dates.find(item => item.date === activeDate) || dates[0];
    activeDate = day.date;
    const period = selectedPeriod(day);
    activePeriodId = period ? String(period.id) : '';
    if (!period) {
      host.innerHTML = '<p class="erm-empty">لا توجد فترة اختبار صالحة لهذا اليوم.</p>';
      return;
    }
    const availability = candidateSnapshot && typeof service.getAvailableFromSnapshot === 'function'
      ? (service.getAvailableFromSnapshot(candidateSnapshot, activeDate, activePeriodId) || [])
      : (service.getAvailable(activeDate, activePeriodId) || []);
    const availableIds = new Set(availability.map(person => String(person.id)));
    const selectedSaved = (context.assignments || []).filter(item =>
      String(item.date || '').replace(/-/g,'/').slice(0,10) === activeDate &&
      String(item.periodId || '') === activePeriodId && item.manualOnly !== true
    ).map(item => String(item.teacherId || ''));
    selectedIds = new Set([...selectedIds].filter(id => availableIds.has(id)));
    if (!selectedIds.size && selectedSaved.length) {
      selectedIds = new Set(selectedSaved.filter(id => availableIds.has(id)));
    }
    const columns = [];
    for (let index = 0; index < availability.length; index += 3) columns.push(availability.slice(index,index + 3));
    const checks = columns.map((column,index) =>
      '<div class="erm-check-column" data-column="' + (index + 1) + '">' +
      column.map(person => {
        const checked = selectedIds.has(String(person.id));
        const status = person.isEligible === false ? ' erm-ineligible' : '';
        const hint = person.isEligible === false
          ? ' title="' + escapeHtml(person.conflictReason || 'لديه تكليف آخر؛ يظهر للاستثناء لكنه غير قابل للاختيار حالياً') + '"'
          : '';
        const specialty = String(person.subject || '').trim();
        const priority = person.isSubjectTeacher ? 'معلم مادة الاختبار' : person.isExpat ? 'معلم وافد' : '';
        const locked = person.isEligible === false && !checked;
        return '<label class="erm-check-item' + status + '"' + hint + '>' +
          '<input type="checkbox" data-reserve-teacher-id="' + escapeHtml(person.id) + '"' +
          (checked ? ' checked' : '') + (locked ? ' disabled' : '') + '>' +
          '<span class="erm-person-copy"><strong>' + escapeHtml(person.name) + '</strong>' +
          '<small>' + escapeHtml(specialty || 'التخصص غير مسجل') +
          (priority ? ' • ' + escapeHtml(priority) : '') +
          (person.isEligible === false ? ' • ' + escapeHtml(person.conflictReason || 'لديه تكليف آخر') : '') +
          '</small></span></label>';
      }).join('') + '</div>'
    ).join('');
    const dayOptions = dates.map(item =>
      '<option value="' + escapeHtml(item.date) + '"' + (item.date === activeDate ? ' selected' : '') + '>' +
      escapeHtml((item.day ? item.day + ' — ' : '') + dateLabel(item.date)) + '</option>'
    ).join('');
    const periodOptions = day.periods.map(item =>
      '<option value="' + escapeHtml(item.id) + '"' + (String(item.id) === activePeriodId ? ' selected' : '') + '>' +
      escapeHtml(periodLabel(item)) + '</option>'
    ).join('');
    const savedManualNames = (context.assignments || []).filter(item =>
      String(item.date || '').replace(/-/g,'/').slice(0,10) === activeDate &&
      String(item.periodId || '') === activePeriodId && item.manualOnly === true
    ).map(item => String(item.displayName || '')).filter(Boolean);
    if (savedManualNames.length && !manualText.trim()) manualText = savedManualNames.join('\n');

    host.innerHTML =
      '<div class="erm-selectors">' +
        '<label><span>اليوم</span><select id="erm-date">' + dayOptions + '</select></label>' +
        '<label><span>الفترة</span><select id="erm-period">' + periodOptions + '</select></label>' +
      '</div>' +
      '<div class="erm-section-title"><strong>المعلمون المتاحون</strong><small>ثلاثة أسماء في كل عمود — اختر بعلامة الصح</small></div>' +
      '<div class="erm-checklist" dir="rtl">' +
        (checks ? '<div class="erm-check-columns">' + checks + '</div>' : '<p class="erm-empty">لا يوجد معلمون متاحون في هذه الفترة.</p>') +
      '</div>' +
      '<div class="erm-selection-count" aria-live="polite">المحددون من القائمة: <strong id="erm-selected-count">' + selectedIds.size + '</strong>' +
      (selectedSaved.length > selectedIds.size ? '<small> تم استبعاد أسماء محفوظة لم تعد متاحة في هذا اليوم والفترة؛ لن تظهر في الكشف بعد حفظ القائمة الحالية.</small>' : '') + '</div>' +
      '<div class="erm-manual-section">' +
        '<label for="erm-manual-names"><strong>إضافة أسماء يدوية</strong><small>اكتب أو الصق عدة أسماء، كل اسم في سطر. يمكن فصل الأسماء بفاصلة أيضاً.</small></label>' +
        '<textarea id="erm-manual-names" rows="4" placeholder="اكتب أو الصق أسماء معلمي الاحتياط هنا...">' + escapeHtml(manualText) + '</textarea>' +
      '</div>' +
      '<div class="erm-actions">' +
        '<button id="erm-save-reserve" type="button"' + (context.editable ? '' : ' disabled') + '>حفظ الاحتياط</button>' +
        '<span id="erm-save-note">' + (context.editable
          ? 'حفظ مستقل: تظهر الأسماء مباشرة في كشف التوقيع ورسالة واتساب دون اعتماد تعديل التوزيع.'
          : 'حفظ الاحتياط المستقل متاح لمدير النظام العام بعد اكتمال الاتصال بالكنترول.') + '</span>' +
      '</div>';
  }

  function updateCount() {
    const count = $('erm-selected-count');
    if (count) count.textContent = String(selectedIds.size);
  }

  let bound = false;
  function bind() {
    if (bound) return;
    bound = true;
    $('btn-exam-reserve-manager')?.addEventListener('click',open);
    $('btn-exam-reserve-close')?.addEventListener('click',close);
    $('modal-exam-reserve-manager')?.addEventListener('click',event => {
      if (event.target === $('modal-exam-reserve-manager')) close();
    });
    document.addEventListener('keydown',event => {
      if (event.key === 'Escape') close();
    });
    $('exam-reserve-manager-content')?.addEventListener('change',event => {
      if (event.target.id === 'erm-date') {
        activeDate = event.target.value;
        // The next render captures the day and its first period together with
        // the matching availability list in one official-state read.
        activePeriodId = '';
        selectedIds = new Set();
        manualText = '';
        render();
        return;
      }
      if (event.target.id === 'erm-period') {
        activePeriodId = event.target.value;
        selectedIds = new Set();
        manualText = '';
        render();
        return;
      }
      const checkbox = event.target.closest('input[data-reserve-teacher-id]');
      if (!checkbox) return;
      const id = String(checkbox.dataset.reserveTeacherId || '');
      if (checkbox.checked) selectedIds.add(id);
      else selectedIds.delete(id);
      updateCount();
    });
    $('exam-reserve-manager-content')?.addEventListener('input',event => {
      if (event.target.id === 'erm-manual-names') manualText = event.target.value;
    });
    $('exam-reserve-manager-content')?.addEventListener('click',async event => {
      const button = event.target.closest('#erm-save-reserve');
      if (!button || button.disabled) return;
      const service = api();
      if (!service || typeof service.save !== 'function') return;
      const input = $('erm-manual-names');
      manualText = input?.value || '';
      button.disabled = true;
      button.textContent = 'جارٍ الحفظ...';
      try {
        const saved = await service.save(activeDate,activePeriodId,[...selectedIds],manualText);
        if (saved) {
          manualText = '';
          render();
        } else {
          button.disabled = false;
          button.textContent = 'حفظ الاحتياط';
        }
      } catch (error) {
        console.error('Reserve teacher save failed:',error);
        button.disabled = false;
        button.textContent = 'حفظ الاحتياط';
      }
    });
  }

  const style = document.createElement('style');
  style.textContent = [
    '#modal-exam-reserve-manager{position:fixed;inset:0;z-index:10051;background:rgba(3,12,24,.82);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:12px}',
    '#modal-exam-reserve-manager.hidden{display:none}',
    '.erm-dialog{width:min(1040px,100%);max-height:94vh;overflow:auto;background:#0b192c;color:#f8fafc;border:1px solid rgba(148,163,184,.3);border-radius:22px;padding:18px;box-shadow:0 24px 80px #0008}',
    '.erm-dialog-head{display:flex;justify-content:space-between;align-items:center;gap:12px;position:sticky;top:-18px;background:#0b192c;padding:5px 0 13px;z-index:3;border-bottom:1px solid #344a61}',
    '.erm-dialog-head h2{font-size:20px;font-weight:900}.erm-dialog-head p{font-size:12px;color:#cbd5e1;margin-top:4px}',
    '.erm-close{border:1px solid #64748b;border-radius:10px;padding:8px 12px;color:#f8fafc}',
    '.erm-selectors{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:14px 0}',
    '.erm-selectors label,.erm-manual-section label{display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:800}',
    '.erm-selectors select{background:#f8fafc;color:#0f172a;border:1px solid #94a3b8;border-radius:10px;padding:10px;min-width:0}',
    '.erm-section-title{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:12px 0 8px}',
    '.erm-section-title strong{font-size:14px}.erm-section-title small,.erm-manual-section small{font-size:11px;color:#cbd5e1;font-weight:500}',
    '.erm-checklist{border:1px solid #36516a;background:rgba(15,35,55,.75);border-radius:14px;padding:12px;max-height:290px;overflow:auto}',
    '.erm-check-columns{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start}',
    '.erm-check-column{flex:1 1 175px;min-width:155px;max-width:240px;display:flex;flex-direction:column;gap:7px}',
    '.erm-check-item{display:flex;align-items:center;gap:7px;min-height:32px;padding:5px 7px;border:1px solid rgba(148,163,184,.24);border-radius:9px;background:rgba(255,255,255,.045);font-size:12px;font-weight:700;cursor:pointer}',
    '.erm-check-item input{width:16px;height:16px;accent-color:#10b981;flex:none}.erm-check-item span{line-height:1.45;overflow-wrap:anywhere}',
    '.erm-check-item.erm-ineligible{border-style:dashed;opacity:.8}',
    '.erm-selection-count{font-size:12px;color:#cbd5e1;margin:9px 2px}.erm-selection-count strong{color:#6ee7b7}',
    '.erm-manual-section{border-top:1px solid #344a61;padding-top:13px;margin-top:12px}',
    '.erm-manual-section textarea{width:100%;margin-top:8px;background:#f8fafc;color:#0f172a;border:1px solid #94a3b8;border-radius:11px;padding:10px;line-height:1.8;resize:vertical}',
    '.erm-actions{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:13px}',
    '.erm-actions button{background:#0f766e;color:white;border:1px solid #0d9488;border-radius:11px;padding:10px 20px;font-weight:900}.erm-actions button:disabled{opacity:.5;cursor:not-allowed}',
    '.erm-actions span{font-size:11px;color:#cbd5e1;line-height:1.7}',
    '.erm-empty,.erm-readonly{padding:12px;border:1px solid #475569;border-radius:12px;color:#e2e8f0;font-size:13px;line-height:1.8}',
    '@media(max-width:640px){.erm-dialog{padding:13px}.erm-selectors{grid-template-columns:1fr}.erm-dialog-head h2{font-size:17px}.erm-section-title{align-items:flex-start;flex-direction:column}}'
  ].join('');
  document.head.appendChild(style);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded',bind,{once:true});
  } else {
    bind();
  }
})();
