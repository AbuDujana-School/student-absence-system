(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));
  const keyOf = (date, periodId, subjectKey) => [date, periodId, subjectKey].join('|');
  // Saved ledgers can contain the human-readable legacy spelling while the
  // schedule uses its canonical normalized key. Compare both through the same
  // normalization so a day save cannot silently drop an older assignment.
  const normalizeSubjectKey = value => String(value || '').normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ').trim().toLocaleLowerCase('ar').slice(0, 120);
  const clockLabel = minutes => {
    const value = Number(minutes);
    if (!Number.isFinite(value) || value < 0 || value >= 1440) return '';
    return String(Math.floor(value / 60)).padStart(2, '0') + ':' +
      String(value % 60).padStart(2, '0');
  };
  function api() { return window.ExamFloorMonitorManagerAPI || null; }
  let activeDate = '';
  let activePeriodId = '';
  const dateLabel = value => {
    const parts = String(value || '').slice(0,10).replace(/-/g,'/').split('/');
    return parts.length === 3 ? parts[2] + ' / ' + parts[1] + ' / ' + parts[0] : String(value || '');
  };
  function open() {
    const modal = $('modal-floor-monitor-manager');
    if (!modal) return;
    modal.classList.remove('hidden');
    render();
  }
  function close() {
    $('modal-floor-monitor-manager')?.classList.add('hidden');
    // The day form has already refreshed itself after save. Update only the
    // dependent manager side panels now that the overlay is dismissed.
    window.ExamDistributionManagerAPI?.refreshIndependentDutyPanels?.();
  }
  function namesFromRecords(records, teachers) {
    const names = [];
    const seen = new Set();
    (records || []).forEach(item => {
      const name = String(item.displayName ||
        teachers.find(person => person.id === String(item.teacherId))?.name || '').replace(/\s+/g, ' ').trim();
      if (!name) return;
      const normalized = name.normalize('NFKC').toLocaleLowerCase('ar');
      if (seen.has(normalized)) return;
      seen.add(normalized);
      names.push(name);
    });
    return names;
  }
  function hasIndividualExceptionOnDate(teacherId, date) {
    const roster = [
      ...(state.teachers?.omani || []),
      ...(state.teachers?.expat || [])
    ];
    const teacher = roster.find(item => String(item?.id || '') === String(teacherId || ''));
    return Array.isArray(teacher?.excludedDates) && teacher.excludedDates.some(value =>
      String(value || '').slice(0, 10).replace(/-/g, '/') === String(date || '').slice(0, 10).replace(/-/g, '/')
    );
  }
  function updateSubjectSelectionCount(card) {
    if (!card) return;
    const count = card.querySelectorAll('input[data-fm-teacher-choice]:checked').length +
      card.querySelectorAll('[data-fm-person-row]').length;
    const target = card.querySelector('[data-fm-selected-count]');
    if (target) target.textContent = count + ' مراقب دور محدد';
    card.querySelectorAll('[data-fm-candidate-row]').forEach(row => {
      row.classList.toggle('fm-checked', !!row.querySelector('input[data-fm-teacher-choice]:checked'));
    });
  }
  function render() {
    const target = $('floor-monitor-manager-content');
    if (!target) return;
    const service = api();
    if (!service) {
      target.innerHTML = '<p class="fm-empty">تعذر تحميل إدارة مراقبي الدور. أعد تحميل الصفحة.</p>';
      return;
    }
    const candidateSnapshot = typeof service.getCandidateSnapshot === 'function'
      ? service.getCandidateSnapshot() : null;
    const context = candidateSnapshot?.context || service.getContext();
    if (!context.canOpen) {
      target.innerHTML = '<p class="fm-readonly">إدارة مراقبي الدور متاحة لمدير النظام العام فقط.</p>';
      return;
    }
    const exams = context.exams.slice().sort((a,b) =>
      a.date.localeCompare(b.date) || a.startMin-b.startMin ||
      a.subject.localeCompare(b.subject,'ar') || a.stageId.localeCompare(b.stageId));
    const days = new Map();
    exams.forEach(exam => {
      if (!days.has(exam.date)) days.set(exam.date, {
        date:exam.date, day:exam.day || '', periods:new Map()
      });
      const day = days.get(exam.date);
      const periodId = String(exam.periodId);
      if (!day.periods.has(periodId)) day.periods.set(periodId, {
        periodId, label:exam.periodLabel || ('الفترة ' + periodId),
        startMin:exam.startMin, endMin:exam.endMin, subjects:new Map()
      });
      const period = day.periods.get(periodId);
      period.startMin = Math.min(Number(period.startMin) || Number.MAX_SAFE_INTEGER, Number(exam.startMin) || 0);
      period.endMin = Math.max(Number(period.endMin) || 0, Number(exam.endMin) || 0);
      if (!period.subjects.has(exam.subjectKey)) {
        period.subjects.set(exam.subjectKey, {
          subjectKey:exam.subjectKey, subject:exam.subject,
          grades:new Set(), stages:new Set()
        });
      }
      const subject = period.subjects.get(exam.subjectKey);
      subject.grades.add(exam.grade || exam.stageId);
      subject.stages.add(exam.stageId);
    });
    if (!days.size) {
      target.innerHTML = '<p class="fm-empty">لا توجد اختبارات في الجدول الحالي.</p>';
      return;
    }
    const dayList = [...days.values()].sort((a,b) => a.date.localeCompare(b.date));
    const activeDay = dayList.find(item => item.date === activeDate) || dayList[0];
    activeDate = activeDay.date;
    const activePeriods = [...activeDay.periods.values()].sort((a,b) =>
      a.startMin-b.startMin || String(a.periodId).localeCompare(String(b.periodId),'ar'));
    const activePeriod = activePeriods.find(item => item.periodId === activePeriodId) || activePeriods[0];
    activePeriodId = activePeriod?.periodId || '';
    const dateOptions = dayList.map(item =>
      '<option value="' + esc(item.date) + '"' + (item.date === activeDate ? ' selected' : '') + '>' +
      esc((item.day ? item.day + ' — ' : '') + dateLabel(item.date)) + '</option>'
    ).join('');
    const periodOptions = activePeriods.map(item =>
      '<option value="' + esc(item.periodId) + '"' + (item.periodId === activePeriodId ? ' selected' : '') + '>' +
      esc(item.label) + '</option>'
    ).join('');
    const assignments = context.assignments || [];
    const disabled = !context.editable;
    const legacy = (context.legacyAssignments || []).filter(item =>
      item.date === activeDate && String(item.periodId) === activePeriodId
    ).map(item => {
      const who = item.displayName || context.teachers.find(person => person.id === String(item.teacherId))?.name || 'معلم محفوظ سابقاً';
      const choices = item.legacyCandidates || [];
      return '<article class="fm-legacy-card" data-fm-legacy-card>' +
        '<div><strong>' + esc(who) + '</strong><small>' + esc(item.date) + ' • الفترة ' + esc(item.periodId) +
        ' • سجل قديم دون مادة محددة</small></div>' +
        (choices.length ? '<label class="fm-legacy-choice"><span>المادة الصحيحة بحسب الجدول</span><select data-fm-legacy-subject ' +
          (disabled ? 'disabled' : '') + '><option value="">اختر المادة بعد المراجعة</option>' +
          choices.map(choice => '<option value="' + esc(choice.subjectKey) + '">' + esc(choice.subject) + '</option>').join('') +
          '</select></label>' : '<p class="fm-card-note">لا توجد مادة نشطة يمكن ربط السجل بها حالياً؛ سيبقى السجل محفوظاً للمراجعة.</p>') +
        '<button type="button" data-fm-legacy-resolve data-date="' + esc(item.date) +
        '" data-period-id="' + esc(item.periodId) + '" data-teacher-id="' + esc(item.teacherId) + '"' +
        (disabled || !choices.length ? ' disabled' : '') + '>اعتماد ربط المادة</button></article>';
    }).join('');
    const legacyPanel = legacy ? '<section class="fm-legacy-review"><h3>مراجعة سجلات مراقبي الدور القديمة</h3>' +
      '<p>تبقى السجلات القديمة دون مادة محفوظة للمراجعة، ولا تُحذف تلقائياً أو تُنسب إلى مادة بالتخمين.</p>' +
      legacy + '</section>' : '';
    const cards = [activeDay].map(day => {
      const periods = activePeriods.filter(item => item.periodId === activePeriodId);
      const periodCards = periods.map(period => {
        const subjects = [...period.subjects.values()].sort((a,b) => a.subject.localeCompare(b.subject,'ar'));
        const subjectCards = subjects.map(subject => {
          const key = keyOf(day.date, period.periodId, subject.subjectKey);
          const records = assignments.filter(item =>
            item.date === day.date && String(item.periodId) === period.periodId &&
            normalizeSubjectKey(item.subjectKey || '') === subject.subjectKey
          );
          const selectedIds = new Set(records.filter(item => item.manualOnly !== true).map(item => String(item.teacherId || '')).filter(Boolean));
          const candidatesResult = candidateSnapshot &&
            typeof service.getCandidatesFromSnapshot === 'function'
            ? (service.getCandidatesFromSnapshot(
                candidateSnapshot, day.date, period.periodId, subject.subjectKey
              ) || {})
            : (typeof service.getCandidates === 'function'
              ? (service.getCandidates(day.date, period.periodId, subject.subjectKey) || {}) : {});
          const seenCandidateIds = new Set();
          const candidateGroups = [
            { key:'exception', title:'مرشحون متاحون ضمن الاستثناءات', people:candidatesResult.exception || [] },
            { key:'subject', title:'المعلمون المطابقون لتخصص المادة', people:candidatesResult.subject || [] },
            { key:'other', title:'بقية المعلمين المتاحين', people:candidatesResult.other || [] }
          ].map(group => ({
            ...group,
            people:(group.people || []).filter(person => {
              const id = String(person?.id || '');
              if (!id || seenCandidateIds.has(id)) return false;
              seenCandidateIds.add(id);
              return true;
            })
          })).filter(group => group.people.length);
          const candidateIds = new Set([...seenCandidateIds]);
          const candidateMarkup = candidateGroups.map(group => {
            const columns = [];
            for (let index = 0; index < group.people.length; index += 3) {
              columns.push(group.people.slice(index, index + 3));
            }
            const columnMarkup = columns.map((column,columnIndex) =>
              '<div class="fm-check-column" data-column="' + (columnIndex + 1) + '">' +
              column.map(person => {
                const teacherId = String(person.id || '');
                const checked = selectedIds.has(teacherId);
                const specialty = String(person.subject || '').trim() || 'التخصص غير مسجل';
                const knownHours = person.hours !== null && person.hours !== undefined &&
                  person.hours !== '' && Number.isFinite(Number(person.hours));
                const hoursLabel = knownHours ? 'النصاب: ' + Number(person.hours) + ' ساعة' : '';
                const nationality = String(person.nat || '').trim();
                const details = [specialty,nationality,hoursLabel].filter(Boolean).join(' • ');
                return '<label class="fm-check-item' + (checked ? ' fm-checked' : '') +
                  '" data-fm-candidate-row data-fm-candidate-id="' + esc(teacherId) + '">' +
                  '<input type="checkbox" data-fm-teacher-choice data-teacher-id="' + esc(teacherId) +
                  '" data-teacher-name="' + esc(person.name || teacherId) + '"' +
                  (checked ? ' checked' : '') + (disabled ? ' disabled' : '') + '>' +
                  '<span class="fm-person-copy"><strong>' + esc(person.name || teacherId) +
                  '</strong><small>' + esc(details) + '</small></span></label>';
              }).join('') + '</div>'
            ).join('');
            return '<section class="fm-candidate-group" data-fm-candidate-group="' + esc(group.key) + '">' +
              '<header><strong>' + esc(group.title) + '</strong><small>' + group.people.length + ' مرشح</small></header>' +
              '<div class="fm-check-columns" dir="rtl">' + columnMarkup + '</div></section>';
          }).join('');
          // Keep previously saved names visible and removable if they are no
          // longer part of the current suggestion list. Current eligible
          // teacher assignments are represented as checked candidates above.
          const savedOutsideSuggestions = records.filter(item =>
            item.manualOnly !== true && !candidateIds.has(String(item.teacherId || ''))
          );
          const manualRecords = records.filter(item => item.manualOnly === true);
          const selectedRows = [...manualRecords,...savedOutsideSuggestions].map(item => {
            const teacherId = item.manualOnly === true ? '' : String(item.teacherId || '');
            const teacher = context.teachers.find(person => person.id === teacherId);
            const name = String(item.displayName || teacher?.name || '').trim();
            if (!name) return '';
            return '<div class="fm-person-row" data-fm-person-row data-teacher-id="' + esc(teacherId) +
              '" data-name="' + esc(name) + '"><span>' + esc(name) +
              (teacherId ? '<small>تكليف محفوظ خارج قائمة الترشيح</small>' : '<small>اسم خارجي — لا يضاف إلى دليل المعلمين</small>') +
              '</span><button type="button" data-fm-remove-person ' + (disabled ? 'disabled' : '') +
              ' aria-label="إزالة ' + esc(name) + '">إزالة</button></div>';
          }).join('');
          const label = context.subjectLabels?.[key] || subject.subject;
          const grades = [...subject.grades].filter(Boolean).join('، ');
          const selectedCount = selectedIds.size + manualRecords.length + savedOutsideSuggestions.length;
          const grades = [...subject.grades].filter(Boolean).join('، ');
          return '<article class="fm-subject-card" data-fm-entry data-period-id="' + esc(period.periodId) +
            '" data-subject-key="' + esc(subject.subjectKey) + '">' +
            '<div class="fm-subject-head"><span>المادة</span><small>' + esc(grades) + '</small></div>' +
            '<input class="fm-subject-name" type="text" maxlength="160" data-fm-subject aria-label="اسم المادة للفترة ' +
            esc(period.periodId) + '" value="' + esc(label) + '" ' + (disabled ? 'disabled' : '') + '>' +
            '<section class="fm-candidate-panel">' +
            '<div class="fm-candidate-title"><strong>اقتراحات المعلمين لمراقبة الدور</strong><small>اختر أكثر من معلم من القائمة، وتظهر التخصصات والأنصبة بجانب الأسماء.</small></div>' +
            (candidateMarkup || '<p class="fm-no-candidates">لا يوجد معلمون متاحون لهذه المادة في اليوم والفترة المحددين.</p>') +
            '</section>' +
            '<div class="fm-names-label"><span>أسماء محفوظة خارج قائمة الترشيح</span><small>يمكن إزالة الأسماء الخارجية أو التكليفات القديمة من هنا.</small></div>' +
            '<div class="fm-person-list" data-fm-person-list>' + (selectedRows ||
              '<p class="fm-no-names">— لا توجد أسماء محفوظة خارج قائمة الترشيح</p>') + '</div>' +
            '<div class="fm-person-add" data-fm-person-add><select data-fm-person-choice ' + (disabled ? 'disabled' : '') + '>' +
            '<option value="">إضافة اسم خارجي يدوياً</option>' +
            '<option value="__other__">آخر — اسم من خارج دليل المعلمين</option></select>' +
            '<input type="text" maxlength="160" data-fm-other-name class="hidden" placeholder="اكتب الاسم الخارجي كما تريد ظهوره في الكشف" ' +
            (disabled ? 'disabled' : '') + '>' +
            '<button type="button" data-fm-add-person ' + (disabled ? 'disabled' : '') + '>إضافة الاسم الخارجي</button></div>' +
            '<div class="fm-subject-foot"><span class="fm-name-count" data-fm-selected-count>' + selectedCount +
            ' مراقب دور محدد</span></div></article>'
        }).join('');
        const timeRange = [clockLabel(period.startMin), clockLabel(period.endMin)].filter(Boolean).join('–');
        return '<section class="fm-period-card" data-fm-period="' + esc(period.periodId) + '"><header><strong>' + esc(period.label) +
          '</strong><span>' + (timeRange ? esc(timeRange) + ' • ' : '') + subjects.length + ' مادة</span></header><div class="fm-subject-grid">' +
          subjectCards + '</div></section>';
      }).join('');
      return '<article class="fm-day-card" data-fm-day-card="' + esc(day.date) + '">' +
        '<header class="fm-day-head"><div><strong>' + esc(day.day || 'يوم الاختبار') +
        '</strong><small>' + esc(day.date) + '</small></div><span>' + periods.length + ' فترة</span></header>' +
        periodCards + '<div class="fm-day-actions">' +
        '<span>احفظ تكليفات مراقبي الدور لهذه الفترة مستقلاً؛ وتبقى بقية الفترات محفوظة دون تغيير.</span>' +
        '<button type="button" data-fm-save-day data-date="' + esc(day.date) + '"' +
        (disabled ? ' disabled' : '') + '>حفظ الفترة مستقلاً</button></div></article>';
    }).join('');
    target.innerHTML =
      '<div class="fm-selectors">' +
        '<label><span>اليوم</span><select id="fm-date">' + dateOptions + '</select></label>' +
        '<label><span>الفترة</span><select id="fm-period">' + periodOptions + '</select></label>' +
      '</div>' + legacyPanel +
      '<p class="fm-intro">اختر يوم الاختبار والفترة الأولى أو الثانية من القائمتين، ثم أضف مراقبي الدور لكل مادة في الفترة المحددة. لا تظهر في قائمة الاختيار إلا الأسماء المتاحة وفق تكليفات اليوم؛ وتبقى الأسماء المحفوظة سابقاً ظاهرة للمراجعة والإزالة اليدوية. يمكن إضافة اسم خارجي عبر «آخر» دون إدخاله في دليل المعلمين.</p>' +
      cards;
    if (context.editable) {
      target.insertAdjacentHTML('afterbegin',
        '<p class="fm-draft-status" role="status">سجل مراقبي الدور مستقل عن مسودة التشكيلة واعتمادها. اضغط «حفظ الفترة مستقلاً» لتحديث سجلات هذه الفترة والطباعة وواتساب مباشرة، دون تغيير بقية الفترات أو اللجان أو اعتماد التوزيع.</p>');
    } else {
      target.insertAdjacentHTML('afterbegin',
        '<p class="fm-readonly">تعذر الحفظ الآن؛ تحقق من اتصال الكنترول وصلاحية مدير النظام ثم أعد المحاولة.</p>');
    }
  }
  document.addEventListener('DOMContentLoaded', () => {
    $('btn-floor-monitor-manager')?.addEventListener('click', open);
    $('btn-floor-monitor-close')?.addEventListener('click', close);
    $('modal-floor-monitor-manager')?.addEventListener('click', event => {
      if (event.target === $('modal-floor-monitor-manager')) close();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') close();
    });
    $('floor-monitor-manager-content')?.addEventListener('click', async event => {
      const removePerson = event.target.closest('button[data-fm-remove-person]');
      if (removePerson) {
        const card = removePerson.closest('[data-fm-entry]');
        removePerson.closest('[data-fm-person-row]')?.remove();
        const list = card?.querySelector('[data-fm-person-list]');
        if (list && !list.querySelector('[data-fm-person-row]')) {
          list.innerHTML = '<p class="fm-no-names">— لا توجد أسماء محفوظة خارج قائمة الترشيح</p>';
        }
        updateSubjectSelectionCount(card);
        return;
      }
      const addPerson = event.target.closest('button[data-fm-add-person]');
      if (addPerson && !addPerson.disabled) {
        const card = addPerson.closest('[data-fm-entry]');
        const choice = card?.querySelector('[data-fm-person-choice]');
        const otherInput = card?.querySelector('[data-fm-other-name]');
        if (!choice?.value) return;
        let teacherId = '', name = '';
        if (choice.value === '__other__') {
          name = String(otherInput?.value || '').replace(/\s+/g, ' ').trim();
          if (!name || name.length > 160) { otherInput?.focus(); return; }
        } else {
          teacherId = choice.value;
          const option = choice.options[choice.selectedIndex];
          // Keep the canonical directory name separate from the visible
          // exception hint appended to the option label.
          name = String(option?.dataset?.name || option?.textContent || '').trim();
          if (!teacherId || !name) return;
        }
        const list = card.querySelector('[data-fm-person-list]');
        const duplicate = [...list.querySelectorAll('[data-fm-person-row]')].some(row =>
          (teacherId && row.dataset.teacherId === teacherId) ||
          (!teacherId && !row.dataset.teacherId &&
            String(row.dataset.name || '').normalize('NFKC').toLocaleLowerCase('ar') ===
            name.normalize('NFKC').toLocaleLowerCase('ar'))
        );
        if (duplicate) return;
        list.querySelector('.fm-no-names')?.remove();
        const row = document.createElement('div');
        row.className = 'fm-person-row';
        row.dataset.fmPersonRow = '';
        row.dataset.teacherId = teacherId;
        row.dataset.name = name;
        row.innerHTML = '<span>' + esc(name) + (teacherId
          ? '<small>من دليل المعلمين</small>'
          : '<small>اسم خارجي — لا يضاف إلى دليل المعلمين</small>') +
          '</span><button type="button" data-fm-remove-person aria-label="إزالة ' + esc(name) + '">إزالة</button>';
        list.appendChild(row);
        choice.value = '';
        if (otherInput) { otherInput.value = ''; otherInput.classList.add('hidden'); }
        updateSubjectSelectionCount(card);
        return;
      }
      const resolveButton = event.target.closest('button[data-fm-legacy-resolve]');
      if (resolveButton && !resolveButton.disabled) {
        const card = resolveButton.closest('[data-fm-legacy-card]');
        const select = card?.querySelector('[data-fm-legacy-subject]');
        if (!select?.value) return;
        resolveButton.disabled = true;
        try {
          await api().resolveLegacySelection(resolveButton.dataset.date, resolveButton.dataset.periodId,
            resolveButton.dataset.teacherId, select.value);
        } catch (error) {
          console.error('Legacy floor monitor review failed', error);
        } finally { render(); }
        return;
      }
      const saveButton = event.target.closest('button[data-fm-save-day]');
      if (!saveButton || saveButton.disabled) return;
      const dayCard = saveButton.closest('[data-fm-day-card]');
      if (!dayCard) return;
      const entries = [...dayCard.querySelectorAll('[data-fm-entry]')].map(card => ({
        periodId:card.dataset.periodId || '',
        subjectKey:card.dataset.subjectKey || '',
        subjectLabel:card.querySelector('[data-fm-subject]')?.value || '',
        names:[
          ...[...card.querySelectorAll('input[data-fm-teacher-choice]:checked')].map(input => ({
            teacherId:input.dataset.teacherId || '',
            name:input.dataset.teacherName || ''
          })),
          ...[...card.querySelectorAll('[data-fm-person-row]')].map(row => ({
            teacherId:row.dataset.teacherId || '',
            name:row.dataset.name || ''
          }))
        ]
      }));
      saveButton.disabled = true;
      saveButton.textContent = 'جارٍ حفظ اليوم...';
      try {
        await api().saveManualDay(saveButton.dataset.date, entries);
      } catch (error) {
        console.error('Manual floor monitor day save failed', error);
      } finally {
        render();
      }
    });
    $('floor-monitor-manager-content')?.addEventListener('change', event => {
      if (event.target.id === 'fm-date') {
        activeDate = event.target.value;
        activePeriodId = '';
        render();
        return;
      }
      if (event.target.id === 'fm-period') {
        activePeriodId = event.target.value;
        render();
        return;
      }
      const teacherChoice = event.target.closest('input[data-fm-teacher-choice]');
      if (teacherChoice) {
        updateSubjectSelectionCount(teacherChoice.closest('[data-fm-entry]'));
        return;
      }
      const choice = event.target.closest('select[data-fm-person-choice]');
      if (!choice) return;
      const input = choice.closest('[data-fm-person-add]')?.querySelector('[data-fm-other-name]');
      if (input) {
        input.classList.toggle('hidden', choice.value !== '__other__');
        if (choice.value === '__other__') input.focus();
      }
    });
  });
  const style = document.createElement('style');
  style.textContent = [
    '#modal-floor-monitor-manager{position:fixed;inset:0;z-index:10050;background:rgba(3,12,24,.82);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:12px}',
    '#modal-floor-monitor-manager.hidden{display:none}',
    '.fm-dialog{width:min(1120px,100%);max-height:94vh;overflow:auto;background:#0b192c;color:#f8fafc;border:1px solid rgba(148,163,184,.3);border-radius:22px;padding:18px;box-shadow:0 24px 80px #0008}',
    '.fm-dialog-head{display:flex;justify-content:space-between;align-items:center;gap:12px;position:sticky;top:-18px;background:#0b192c;padding:5px 0 13px;z-index:3;border-bottom:1px solid #344a61}',
    '.fm-dialog-head h2{font-size:20px;font-weight:900}.fm-dialog-head p{font-size:12px;color:#cbd5e1}',
    '.fm-close{border:1px solid #64748b;border-radius:10px;padding:8px 12px}',
    '.fm-selectors{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:14px 0}.fm-selectors label{display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:900;color:#e2e8f0}.fm-selectors select{background:#f8fafc;color:#0f172a;border:1px solid #94a3b8;border-radius:10px;padding:10px;min-width:0}',
    '.fm-intro{padding:10px 12px;border:1px solid #35506b;border-radius:12px;background:#10243a;color:#e2e8f0;font-size:12px;line-height:1.8}',
    '.fm-draft-status{padding:12px 14px;border:1px solid #d6a54a;border-radius:12px;background:#26364a;color:#fff7df;font-size:12px;line-height:1.9;margin:10px 0}',
    '.fm-draft-status strong{display:block;color:#fbbf24;font-size:13px;font-weight:950;margin-bottom:4px}',
    '.fm-draft-status p{margin:3px 0 9px;color:#f1f5f9}',
    '.fm-draft-status button{border:1px solid #0f766e;border-radius:9px;background:#0f766e;color:#fff;padding:8px 12px;font-size:11px;font-weight:900;cursor:pointer}',
    '.fm-draft-status button:disabled{opacity:.55;cursor:wait}',
    '.fm-day-card{border:1px solid #49627b;background:#11243a;border-radius:17px;padding:14px;margin:13px 0}',
    '.fm-day-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:2px 2px 12px;border-bottom:1px solid #3b536c}',
    '.fm-day-head strong{display:block;font-size:18px;font-weight:950;color:#f8fafc}.fm-day-head small{display:block;margin-top:4px;color:#cbd5e1;font-size:12px}',
    '.fm-day-head>span,.fm-period-card>header>span{padding:5px 9px;border-radius:999px;background:#164e46;color:#a7f3d0;font-size:11px;font-weight:900;white-space:nowrap}',
    '.fm-period-card{margin-top:12px;padding:12px;border:1px solid #3b536c;border-radius:13px;background:#0d1d30}',
    '.fm-period-card>header{display:flex;justify-content:space-between;align-items:center;gap:9px;margin-bottom:10px}.fm-period-card>header strong{font-size:14px;color:#fbbf24;font-weight:950}',
    '.fm-subject-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
    '.fm-subject-card{min-width:0;padding:11px;border:1px solid #405a73;border-radius:12px;background:#142c45}',
    '.fm-subject-head{display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:7px}',
    '.fm-subject-head>span,.fm-names-label>span{font-size:11px;color:#a7f3d0;font-weight:900}.fm-subject-head small{font-size:10px;color:#cbd5e1}',
    '.fm-subject-name,.fm-names-input{width:100%;display:block;border:1px solid #57718b;border-radius:9px;background:#0b1e31;color:#f8fafc;padding:9px 10px;font:inherit;font-size:13px;font-weight:800;outline:none}',
    '.fm-subject-name:focus,.fm-names-input:focus{border-color:#34d399;box-shadow:0 0 0 2px #10b98133}',
    '.fm-names-label{display:flex;flex-direction:column;gap:4px;margin:11px 0 7px}.fm-names-label small{font-size:10px;line-height:1.7;color:#cbd5e1}',
    '.fm-names-input{min-height:78px;resize:vertical;font-weight:650;line-height:1.8}',
    '.fm-subject-foot{min-height:23px;display:flex;align-items:center;margin-top:5px}.fm-name-count{font-size:10px;color:#86efac;font-weight:850}.fm-no-names{font-size:10px;color:#fcd34d;font-weight:800}',
    '.fm-candidate-panel{margin-top:10px;border:1px solid #36516a;background:rgba(15,35,55,.75);border-radius:12px;padding:10px}',
    '.fm-candidate-title,.fm-candidate-group>header{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:2px 0 8px}',
    '.fm-candidate-title strong,.fm-candidate-group>header strong{font-size:12px;font-weight:900;color:#f8fafc}',
    '.fm-candidate-title small,.fm-candidate-group>header small{font-size:10px;color:#cbd5e1}',
    '.fm-candidate-group{padding:8px 0;border-top:1px solid rgba(148,163,184,.2)}.fm-candidate-group:first-child{border-top:0;padding-top:2px}',
    '.fm-check-columns{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start}',
    '.fm-check-column{flex:1 1 175px;min-width:155px;max-width:240px;display:flex;flex-direction:column;gap:7px}',
    '.fm-check-item{display:flex;align-items:flex-start;gap:7px;min-height:40px;padding:7px;border:1px solid rgba(148,163,184,.24);border-radius:9px;background:rgba(255,255,255,.045);font-size:12px;font-weight:700;cursor:pointer}',
    '.fm-check-item input{width:16px;height:16px;margin-top:2px;accent-color:#10b981;flex:none}.fm-check-item.fm-checked{border-color:#10b981;background:rgba(6,78,59,.35)}.fm-check-item input:disabled{opacity:.5}',
    '.fm-person-copy{min-width:0;display:block;line-height:1.45;overflow-wrap:anywhere}.fm-person-copy strong{display:block;color:#f8fafc;font-size:12px}.fm-person-copy small{display:block;color:#cbd5e1;font-size:10px;font-weight:500;margin-top:3px;line-height:1.6}',
    '.fm-person-list{display:grid;gap:6px;margin:8px 0}.fm-person-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border:1px solid #49627b;border-radius:9px;background:#0b1e31}.fm-person-row span{font-size:12px;font-weight:800;color:#f8fafc}.fm-person-row small{display:block;color:#a7f3d0;font-size:9px;margin-top:2px}.fm-person-row button{border:1px solid #7f1d1d;border-radius:7px;background:#7f1d1d;color:#fff;padding:5px 8px;font-size:10px;font-weight:800}.fm-person-add{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px;margin-top:8px}.fm-person-add select,.fm-person-add input{min-width:0;width:100%;border:1px solid #57718b;border-radius:9px;background:#0b1e31;color:#f8fafc;padding:8px;font:inherit;font-size:12px}.fm-person-add input{grid-column:1/-1}.fm-person-add button{border:1px solid #0f766e;border-radius:9px;background:#0f766e;color:#fff;padding:7px 12px;font-size:11px;font-weight:900}.fm-person-add button:disabled,.fm-person-row button:disabled{opacity:.5}',
    '.fm-subject-foot{min-height:23px;display:flex;align-items:center;margin-top:8px;padding-top:6px;border-top:1px solid rgba(148,163,184,.15)}.fm-name-count{font-size:10px;color:#86efac;font-weight:850}',


    '.fm-day-actions{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:12px;padding-top:12px;border-top:1px dashed #49627b}',
    '.fm-day-actions>span{font-size:11px;color:#cbd5e1;line-height:1.7}.fm-day-actions button,.fm-legacy-card button{border:1px solid #0f766e;border-radius:10px;background:#0f766e;color:#fff;padding:9px 15px;font-size:12px;font-weight:950;cursor:pointer}',
    '.fm-day-actions button:disabled,.fm-legacy-card button:disabled{opacity:.5;cursor:not-allowed}',
    '.fm-legacy-review{border:1px solid #a16207;background:#302516;border-radius:14px;padding:13px;margin:12px 0}',
    '.fm-legacy-review h3{font-size:14px;font-weight:900;color:#fcd34d}.fm-legacy-review>p{font-size:11px;color:#e2e8f0;line-height:1.7;margin:6px 0 10px}',
    '.fm-legacy-card{display:flex;flex-wrap:wrap;align-items:center;gap:10px;border-top:1px solid #785b2b;padding:10px 0}',
    '.fm-legacy-card>div{flex:1;min-width:180px}.fm-legacy-card strong{display:block}.fm-legacy-card small{display:block;color:#cbd5e1;font-size:11px;margin-top:3px}',
    '.fm-legacy-choice{display:flex;align-items:center;gap:8px;font-size:12px}.fm-legacy-choice select{color:#0f172a;background:#fff;border-radius:8px;padding:6px;max-width:220px}',
    '.fm-legacy-card button{background:#92400e;border-color:#b45309}.fm-card-note,.fm-empty,.fm-readonly{padding:9px;background:#0f2034;border-radius:9px;margin-top:10px}',
    '.fm-readonly{color:#fde68a}.fm-empty{color:#cbd5e1;font-size:13px}',
    '@media(max-width:700px){.fm-dialog{padding:12px}.fm-selectors{grid-template-columns:1fr}.fm-subject-grid{grid-template-columns:1fr}.fm-check-column{flex:1 1 100%;max-width:none}.fm-day-card{padding:10px}.fm-period-card{padding:9px}.fm-day-actions{align-items:stretch}.fm-day-actions button{width:100%}}'
  ].join('\n');
  document.head.appendChild(style);
})();
