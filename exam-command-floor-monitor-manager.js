(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));
  const keyOf = (date, periodId, subjectKey) => [date, periodId, subjectKey].join('|');
  const clockLabel = minutes => {
    const value = Number(minutes);
    if (!Number.isFinite(value) || value < 0 || value >= 1440) return '';
    return String(Math.floor(value / 60)).padStart(2, '0') + ':' +
      String(value % 60).padStart(2, '0');
  };
  function api() { return window.ExamFloorMonitorManagerAPI || null; }
  function open() {
    const modal = $('modal-floor-monitor-manager');
    if (!modal) return;
    modal.classList.remove('hidden');
    render();
  }
  function close() { $('modal-floor-monitor-manager')?.classList.add('hidden'); }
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
  function render() {
    const target = $('floor-monitor-manager-content');
    if (!target) return;
    const service = api();
    if (!service) {
      target.innerHTML = '<p class="fm-empty">تعذر تحميل إدارة مراقبي الدور. أعد تحميل الصفحة.</p>';
      return;
    }
    const context = service.getContext();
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
    const assignments = context.assignments || [];
    const workspace = window.ExamDistributionWorkspace || {};
    const activeMode = workspace.activeMode || null;
    const hasSavedEditDraft = workspace.hasOfficialEditDraft === true;
    const disabled = !context.editable;
    const legacy = (context.legacyAssignments || []).map(item => {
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
    const cards = [...days.values()].map(day => {
      const periods = [...day.periods.values()].sort((a,b) =>
        a.startMin-b.startMin || String(a.periodId).localeCompare(String(b.periodId),'ar'));
      const periodCards = periods.map(period => {
        const subjects = [...period.subjects.values()].sort((a,b) => a.subject.localeCompare(b.subject,'ar'));
        const subjectCards = subjects.map(subject => {
          const key = keyOf(day.date, period.periodId, subject.subjectKey);
          const records = assignments.filter(item =>
            item.date === day.date && String(item.periodId) === period.periodId &&
            String(item.subjectKey || '') === subject.subjectKey
          );
          const selectedIds = new Set(records.filter(item => item.manualOnly !== true).map(item => String(item.teacherId || '')));
          const selectedRows = records.map(item => {
            const teacherId = item.manualOnly === true ? '' : String(item.teacherId || '');
            const teacher = context.teachers.find(person => person.id === teacherId);
            const name = String(item.displayName || teacher?.name || '').trim();
            if (!name) return '';
            return '<div class="fm-person-row" data-fm-person-row data-teacher-id="' + esc(teacherId) +
              '" data-name="' + esc(name) + '"><span>' + esc(name) +
              (teacherId ? '<small>من دليل المعلمين</small>' : '<small>اسم خارجي — لا يضاف إلى دليل المعلمين</small>') +
              '</span><button type="button" data-fm-remove-person ' + (disabled ? 'disabled' : '') +
              ' aria-label="إزالة ' + esc(name) + '">إزالة</button></div>';
          }).join('');
          const candidatesResult = typeof service.getCandidates === 'function'
            ? (service.getCandidates(day.date, period.periodId, subject.subjectKey) || {}) : {};
          const exceptionCandidates = (candidatesResult.exception || []);
          const regularCandidates = [...(candidatesResult.subject || []), ...(candidatesResult.other || [])];
          const candidates = [...exceptionCandidates, ...regularCandidates]
            .filter((person,index,all) => person && person.id && !selectedIds.has(String(person.id)) &&
              all.findIndex(item => String(item?.id || '') === String(person.id)) === index);
          const buildOptions = people => people.map(person => {
            const hasException = hasIndividualExceptionOnDate(person.id, day.date);
            const label = String(person.name || person.id) +
              (hasException ? ' — استثناء هذا اليوم' : '');
            return '<option value="' + esc(person.id) + '" data-name="' + esc(person.name || person.id) + '">' +
              esc(label) + '</option>';
          }).join('');
          const exceptionIds = new Set(exceptionCandidates.map(person => String(person?.id || '')).filter(Boolean));
          const exceptionOptions = buildOptions(candidates.filter(person => exceptionIds.has(String(person.id))));
          const regularOptions = buildOptions(candidates.filter(person => !exceptionIds.has(String(person.id))));
          const options = [
            exceptionOptions ? '<optgroup label="المعلمون المستثنون لهذا اليوم — متاحون لمراقبة الدور">' +
              exceptionOptions + '</optgroup>' : '',
            regularOptions ? '<optgroup label="بقية المعلمين">' + regularOptions + '</optgroup>' : ''
          ].join('');
          const label = context.subjectLabels?.[key] || subject.subject;
          const grades = [...subject.grades].filter(Boolean).join('، ');
          return '<article class="fm-subject-card" data-fm-entry data-period-id="' + esc(period.periodId) +
            '" data-subject-key="' + esc(subject.subjectKey) + '">' +
            '<div class="fm-subject-head"><span>المادة</span><small>' + esc(grades) + '</small></div>' +
            '<input class="fm-subject-name" type="text" maxlength="160" data-fm-subject aria-label="اسم المادة للفترة ' +
            esc(period.periodId) + '" value="' + esc(label) + '" ' + (disabled ? 'disabled' : '') + '>' +
            '<label class="fm-names-label"><span>مراقبو الدور المكلفون</span>' +
            '<small>اختر معلماً من الدليل، أو اختر «آخر» لإضافة اسم من خارج قائمة المعلمين.</small></label>' +
            '<div class="fm-person-list" data-fm-person-list>' + (selectedRows ||
              '<p class="fm-no-names">— لا يوجد مراقبو دور لهذه المادة والفترة</p>') + '</div>' +
            '<div class="fm-person-add" data-fm-person-add><select data-fm-person-choice ' + (disabled ? 'disabled' : '') + '>' +
            '<option value="">اختر مراقب الدور</option>' + options +
            '<option value="__other__">آخر — اسم من خارج دليل المعلمين</option></select>' +
            '<input type="text" maxlength="160" data-fm-other-name class="hidden" placeholder="اكتب الاسم الخارجي كما تريد ظهوره في الكشف" ' +
            (disabled ? 'disabled' : '') + '>' +
            '<button type="button" data-fm-add-person ' + (disabled ? 'disabled' : '') + '>إضافة</button></div>' +
            '<div class="fm-subject-foot"><span class="fm-name-count">' + records.filter(item => item.displayName || item.teacherId).length +
            ' مراقب دور</span></div></article>';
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
        '<span>احفظ اليوم كاملاً؛ ويمكن الجمع بين أسماء المعلمين وأسماء «آخر» الخارجية.</span>' +
        '<button type="button" data-fm-save-day data-date="' + esc(day.date) + '"' +
        (disabled ? ' disabled' : '') + '>حفظ اليوم في المسودة</button></div></article>';
    }).join('');
    target.innerHTML = legacyPanel +
      '<p class="fm-intro">تُعرض الأيام والمواد تلقائياً من جدول الاختبارات. تظهر في قائمة الاختيار أسماء المعلمين المتاحين لذلك اليوم فقط: من ليس عليهم مراقبة لجنة أو لجنة خاصة أو مراقبة دور أو احتياط في أي فترة من اليوم، ولا تفريغ تصحيح أو استثناء/إعفاء فردي في التاريخ نفسه. تبقى الأسماء المحفوظة سابقاً ظاهرة في سجل التكليف للمراجعة والإزالة اليدوية، ولا يحذفها النظام تلقائياً. اختر مراقب الدور من دليل المعلمين، أو اختر «آخر» لإضافة اسم خارجي كما تريد ظهوره في الكشف. الأسماء الخارجية لا تُضاف إلى دليل المعلمين ولا تدخل في توزيع مراقبي اللجان أو حساب ساعاتهم.</p>' +
      cards;
    if (context.editable) {
      const notice = activeMode === 'edit'
        ? 'أنت تعدل مسودة التشكيلة الرسمية. زر «حفظ اليوم في المسودة» يحفظ الإضافة أو الحذف سحابياً داخل المسودة فقط؛ لا تتغير الكشوفات الرسمية أو المعاينة حتى تضغط «اعتماد التعديلات» من شريط مساحة العمل أعلى الصفحة.'
        : activeMode === 'new'
          ? 'أنت داخل مسودة توزيع جديدة. تغييرات مراقبي الدور تحفظ في المسودة فقط، ولا تصبح رسمية قبل اعتماد التوزيع.'
          : 'أنت تشاهد التشكيلة الرسمية. أول حفظ يفتح مسودة تعديل رسمية مستقلة؛ تبقى الكشوفات الرسمية كما هي حتى اعتماد التعديلات.';
      target.insertAdjacentHTML('afterbegin',
        '<p class="fm-draft-status" role="status">' + esc(notice) + '</p>');
    } else if (hasSavedEditDraft && !activeMode) {
      target.insertAdjacentHTML('afterbegin',
        '<section class="fm-draft-status" role="status">' +
        '<strong>لديك مسودة تعديل محفوظة ولم تعتمد بعد.</strong>' +
        '<p>الأسماء الظاهرة أدناه هي من النسخة الرسمية المعتمدة؛ لذلك قد ترى أسماء حذفتها من المسودة بعد تحديث الصفحة. لم يُفقد حذفك المحفوظ. استأنف المسودة لعرض التغييرات، ثم اضغط «اعتماد التعديلات» لنشرها رسمياً.</p>' +
        '<button type="button" data-fm-resume-draft>استئناف مسودة التعديل المحفوظة</button>' +
        '</section>');
    } else if (!context.editable) {
      target.insertAdjacentHTML('afterbegin',
        '<p class="fm-readonly">' +
        'أنت تشاهد النسخة الرسمية المعتمدة للقراءة فقط. لتمكين التعديل، افتح «تعديل التشكيلة الرسمية» من شريط مساحة العمل أعلى الصفحة، ثم اعتمد التعديلات بعد الانتهاء.' +
        '</p>');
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
      const resumeDraftButton = event.target.closest('button[data-fm-resume-draft]');
      if (resumeDraftButton && !resumeDraftButton.disabled) {
        const workspace = window.ExamDistributionWorkspace;
        if (!workspace || typeof workspace.resume !== 'function') return;
        resumeDraftButton.disabled = true;
        resumeDraftButton.textContent = 'جارٍ استئناف المسودة...';
        try {
          const resumed = await workspace.resume('edit');
          if (resumed) render();
          else {
            resumeDraftButton.disabled = false;
            resumeDraftButton.textContent = 'استئناف مسودة التعديل المحفوظة';
          }
        } catch (error) {
          console.error('Unable to resume saved floor-monitor draft', error);
          resumeDraftButton.disabled = false;
          resumeDraftButton.textContent = 'استئناف مسودة التعديل المحفوظة';
        }
        return;
      }
      const removePerson = event.target.closest('button[data-fm-remove-person]');
      if (removePerson) {
        removePerson.closest('[data-fm-person-row]')?.remove();
        const list = removePerson.closest('[data-fm-person-list]');
        if (list && !list.querySelector('[data-fm-person-row]')) {
          list.innerHTML = '<p class="fm-no-names">— لا يوجد مراقبو دور لهذه المادة والفترة</p>';
        }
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
        names:[...card.querySelectorAll('[data-fm-person-row]')].map(row => ({
          teacherId:row.dataset.teacherId || '',
          name:row.dataset.name || ''
        }))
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
    '.fm-person-list{display:grid;gap:6px;margin:8px 0}.fm-person-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border:1px solid #49627b;border-radius:9px;background:#0b1e31}.fm-person-row span{font-size:12px;font-weight:800;color:#f8fafc}.fm-person-row small{display:block;color:#a7f3d0;font-size:9px;margin-top:2px}.fm-person-row button{border:1px solid #7f1d1d;border-radius:7px;background:#7f1d1d;color:#fff;padding:5px 8px;font-size:10px;font-weight:800}.fm-person-add{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px;margin-top:8px}.fm-person-add select,.fm-person-add input{min-width:0;width:100%;border:1px solid #57718b;border-radius:9px;background:#0b1e31;color:#f8fafc;padding:8px;font:inherit;font-size:12px}.fm-person-add input{grid-column:1/-1}.fm-person-add button{border:1px solid #0f766e;border-radius:9px;background:#0f766e;color:#fff;padding:7px 12px;font-size:11px;font-weight:900}.fm-person-add button:disabled,.fm-person-row button:disabled{opacity:.5}',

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
    '@media(max-width:700px){.fm-dialog{padding:12px}.fm-subject-grid{grid-template-columns:1fr}.fm-day-card{padding:10px}.fm-period-card{padding:9px}.fm-day-actions{align-items:stretch}.fm-day-actions button{width:100%}}'
  ].join('\n');
  document.head.appendChild(style);
})();
