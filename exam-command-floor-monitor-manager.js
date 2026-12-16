(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));
  const keyOf = (date, periodId, subjectKey) => [date, periodId, subjectKey].join('|');
  function api() { return window.ExamFloorMonitorManagerAPI || null; }
  function open() {
    const modal = $('modal-floor-monitor-manager');
    if (!modal) return;
    modal.classList.remove('hidden');
    render();
  }
  function close() { $('modal-floor-monitor-manager')?.classList.add('hidden'); }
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
    const groups = new Map();
    exams.forEach(exam => {
      const key = keyOf(exam.date, exam.periodId, exam.subjectKey);
      if (!groups.has(key)) groups.set(key, { ...exam, stages:new Set(), grades:new Set(), examIds:[] });
      const group = groups.get(key);
      group.stages.add(exam.stageId);
      group.grades.add(exam.grade);
      group.examIds.push(exam.id);
    });
    if (!groups.size) {
      target.innerHTML = '<p class="fm-empty">لا توجد اختبارات في الجدول الحالي.</p>';
      return;
    }
    const assignments = context.assignments || [];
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
      '<p>لم تُنسب السجلات التالية إلى مادة بالتخمين. اختر المادة الصحيحة من الجدول ثم اعتمد الربط؛ ترك السجل دون مراجعة لا يحذفه.</p>' +
      legacy + '</section>' : '';
    target.innerHTML = legacyPanel + [...groups.values()].map(group => {
      const selectedRecords = assignments.filter(item =>
        item.date === group.date && String(item.periodId) === group.periodId &&
        String(item.subjectKey || '') === group.subjectKey
      );
      const selected = selectedRecords.map(item => String(item.teacherId));
      const selectedPeople = selectedRecords.map(item => context.teachers.find(person =>
        person.id === String(item.teacherId)
      ) || {
        id:String(item.teacherId), name:String(item.displayName || 'معلم محفوظ سابقاً — راجع الدليل'),
        hours:'—', subjectKey:'', missing:true
      });
      const lists = service.getCandidates(group.date, group.periodId, group.subjectKey);
      const isSubjectTeacher = person => person.subjectKey === group.subjectKey;
      const draw = (items, heading, selectedIds, subjectGroup) => {
        const visible = items.slice();
        selectedPeople.filter(person => !visible.some(item => item.id === person.id) &&
          isSubjectTeacher(person) === subjectGroup).forEach(person => visible.push({ ...person, unavailableSaved:true }));
        return '<section class="fm-candidate-group"><h4>' + esc(heading) + '</h4>' +
          (visible.length ? visible.map(person => {
            const checked = selectedIds.includes(person.id);
            return '<label class="fm-candidate' + (person.unavailableSaved ? ' fm-saved-unavailable' : '') + '">' +
              '<input type="checkbox" data-fm-person="' + esc(person.id) + '" data-fm-group="' +
              esc(keyOf(group.date,group.periodId,group.subjectKey)) + '"' +
              (checked ? ' checked' : '') + (disabled ? ' disabled' : '') + '>' +
              '<span class="fm-candidate-name">' + esc(person.name) +
              (person.unavailableSaved ? '<small>تكليف محفوظ سابقاً — لم يعد ضمن المرشحين المتاحين</small>' : '') +
              '</span><span class="fm-candidate-hours">' +
              (person.hours === '—' || person.hours === null ? 'النصاب غير متاح' : esc(person.hours) + ' ساعة مراقبة') +
              '</span></label>';
          }).join('') : '<p class="fm-no-candidates">لا يوجد مرشح متاح في هذه القائمة.</p>') + '</section>';
      };
      const stages = [...group.grades].join('، ');
      return '<article class="fm-exam-card" data-fm-card="' +
        esc(keyOf(group.date,group.periodId,group.subjectKey)) + '">' +
        '<header><div><strong>' + esc(group.subject) + '</strong><small>' +
        esc(group.day ? group.day + ' • ' : '') + esc(group.date) + ' • ' +
        esc(group.periodLabel) + '</small></div><span>' + esc(stages) + '</span></header>' +
        '<p class="fm-selection-count">' + selected.length + ' مراقب دور مختار</p>' +
        draw(lists.subject, 'معلمو المادة — مرتّبون من الأقل إلى الأعلى في ساعات المراقبة', selected, true) +
        '<div class="fm-separator"><span>مرشحون من بقية مواد المدرسة</span></div>' +
        draw(lists.other, 'بقية المعلمين المتاحين — الأقل نصاباً أولاً', selected, false) +
        '<p class="fm-card-note">يُستبعد من الترشيح من لديه تصحيح أو عذر أو مراقبة لجنة أو تكليف مراقب دور آخر في اليوم نفسه.</p>' +
        '</article>';
    }).join('');
    if (!context.editable) {
      target.insertAdjacentHTML('afterbegin',
        '<p class="fm-readonly">المعاينة متاحة، أما تعديل الاختيارات وحفظها فمتاح لمدير النظام العام فقط.</p>');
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
      const resolveButton = event.target.closest('button[data-fm-legacy-resolve]');
      if (!resolveButton || resolveButton.disabled) return;
      const card = resolveButton.closest('[data-fm-legacy-card]');
      const select = card?.querySelector('[data-fm-legacy-subject]');
      if (!select?.value) return;
      resolveButton.disabled = true;
      try {
        await api().resolveLegacySelection(resolveButton.dataset.date, resolveButton.dataset.periodId,
          resolveButton.dataset.teacherId, select.value);
      } finally { render(); }
    });
    $('floor-monitor-manager-content')?.addEventListener('change', async event => {
      const input = event.target.closest('input[data-fm-person]');
      if (!input || input.disabled) return;
      const groupKey = input.dataset.fmGroup || '';
      const [date, periodId, ...subjectParts] = groupKey.split('|');
      const subjectKey = subjectParts.join('|');
      const card = input.closest('[data-fm-card]');
      if (!card) return;
      const selectedIds = [...card.querySelectorAll('input[data-fm-person]:checked')]
        .map(node => node.dataset.fmPerson);
      card.querySelectorAll('input[data-fm-person]').forEach(node => { node.disabled = true; });
      try {
        const saved = await api().saveSelection(date, periodId, subjectKey, selectedIds);
        if (!saved) render();
        else render();
      } catch (error) {
        console.error('Floor monitor save failed', error);
        render();
      }
    });
  });
  const style = document.createElement('style');
  style.textContent = `
    #modal-floor-monitor-manager{position:fixed;inset:0;z-index:10050;background:rgba(3,12,24,.82);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:16px}
    #modal-floor-monitor-manager.hidden{display:none}
    .fm-dialog{width:min(1080px,100%);max-height:92vh;overflow:auto;background:#0b192c;color:#f8fafc;border:1px solid rgba(148,163,184,.3);border-radius:22px;padding:20px;box-shadow:0 24px 80px #0008}
    .fm-dialog-head{display:flex;justify-content:space-between;align-items:center;gap:12px;position:sticky;top:-20px;background:#0b192c;padding:6px 0 14px;z-index:2}
    .fm-dialog-head h2{font-size:20px;font-weight:900}.fm-dialog-head p,.fm-card-note{font-size:12px;color:#cbd5e1}
    .fm-close{border:1px solid #64748b;border-radius:10px;padding:8px 12px}
    .fm-exam-card{border:1px solid #475569;background:#12243a;border-radius:16px;padding:14px;margin:12px 0}
    .fm-exam-card>header{display:flex;justify-content:space-between;gap:10px;align-items:center;border-bottom:1px solid #475569;padding-bottom:10px}
    .fm-exam-card>header strong{display:block;font-size:17px}.fm-exam-card>header small{display:block;color:#cbd5e1;font-size:12px;margin-top:4px}
    .fm-exam-card>header>span{color:#fde68a;font-size:12px}.fm-selection-count{font-size:12px;color:#a7f3d0;margin:10px 0}
    .fm-candidate-group h4{font-size:13px;font-weight:800;color:#e2e8f0;margin:8px 0}
    .fm-candidate{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:9px;background:#1e334b;margin:5px 0;cursor:pointer}
    .fm-candidate input{width:17px;height:17px;accent-color:#10b981}.fm-candidate-name{font-weight:700;flex:1}
    .fm-candidate-hours{font-size:12px;color:#fcd34d;white-space:nowrap}
    .fm-candidate small{display:block;color:#fbbf24;font-size:11px;margin-top:3px}.fm-saved-unavailable{border:1px dashed #f59e0b;background:#3b2d1a}
    .fm-legacy-review{border:1px solid #b45309;background:#2b2418;border-radius:14px;padding:14px;margin:12px 0}
    .fm-legacy-review h3{font-size:15px;font-weight:900;color:#fcd34d}
    .fm-legacy-review>p{font-size:12px;color:#e2e8f0;line-height:1.7;margin:6px 0 10px}
    .fm-legacy-card{display:flex;flex-wrap:wrap;align-items:center;gap:10px;border-top:1px solid #785b2b;padding:10px 0}
    .fm-legacy-card>div{flex:1;min-width:180px}.fm-legacy-card strong{display:block}.fm-legacy-card small{display:block;color:#cbd5e1;font-size:11px;margin-top:3px}
    .fm-legacy-choice{display:flex;align-items:center;gap:8px;font-size:12px}.fm-legacy-choice select{color:#0f172a;background:#fff;border-radius:8px;padding:6px;max-width:220px}
    .fm-legacy-card button{background:#b45309;color:white;border-radius:8px;padding:7px 10px;font-size:12px;font-weight:800}.fm-legacy-card button:disabled{opacity:.45;cursor:not-allowed}
    .fm-separator{display:flex;align-items:center;gap:10px;color:#fbbf24;font-size:12px;font-weight:800;margin:14px 0}
    .fm-separator:before,.fm-separator:after{content:"";height:1px;background:#64748b;flex:1}
    .fm-card-note,.fm-no-candidates,.fm-empty,.fm-readonly{padding:9px;background:#0f2034;border-radius:9px;margin-top:10px}
    .fm-readonly{color:#fde68a}.fm-no-candidates,.fm-empty{color:#cbd5e1;font-size:13px}
    @media(max-width:640px){.fm-dialog{padding:13px}.fm-candidate{gap:7px}.fm-candidate-hours{font-size:11px}}
  `;
  document.head.appendChild(style);
})();
