// Presentation only. Keep the existing buttons (and their listeners and permission gates).
(() => {
  'use strict';
  const route = new URLSearchParams(location.search);
  if (route.get('mode') !== 'admin' || route.get('interactive') === '1') return;
  const byId = id => document.getElementById(id);
  const header = document.querySelector('.exam-command-header');
  const original = header?.querySelector('.exam-command-tabs');
  if (!original) return;
  const nav = document.createElement('nav');
  nav.className = 'exam-four';
  nav.setAttribute('aria-label', 'أقسام الاختبارات النهائية');
  const tabs = [
    [original.querySelector('[data-tab="home"]'), 'اليوم', 'M4 5h16v15H4z M8 3v4m8-4v4M4 10h16M8 14h3v3H8z'],
    [byId('nav-exam-schedule'), 'التجهيز', 'M8 5H4v16h16V5h-4M8 3h8v5H8zM8 14l3 3 5-6'],
    [original.querySelector('[data-tab="results"]'), 'التوزيع', 'M3 4h7v6H3zM14 4h7v6h-7zM3 14h7v6H3zM14 14h7v6h-7z'],
    [byId('btn-print-menu'), 'الطباعة', 'M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11h1']
  ];
  const run = byId('btn-run-algo');
  const print = byId('modal-print-center');
  const manager = byId('exam-distribution-manager');
  const home = byId('tab-home');
  const timeline = byId('cmd-timeline');
  const workspace = byId('exam-workspace-status');
  const ready = new MutationObserver(install);
  ready.observe(header, { attributes:true, attributeFilter:['inert'] });
  install();

  function install() {
    if (header.hasAttribute('inert') || !examCloudAccess?.canManage) return;
    ready.disconnect();
    // A missing asset (e.g. an older offline cache) leaves the original UI intact.
    if (!getComputedStyle(document.documentElement).getPropertyValue('--exam-four-ready').trim() ||
        tabs.some(([el]) => !el) || !run || !print || !manager || !home || !timeline || !workspace) return;
    for (const [el, title, path] of tabs) {
      el.title = el.textContent.trim();
      el.replaceChildren();
      const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('viewBox','0 0 24 24');
      svg.setAttribute('aria-hidden','true');
      const icon = document.createElementNS(svg.namespaceURI,'path');
      icon.setAttribute('d',path);
      svg.append(icon);
      el.append(svg,title);
      nav.append(el);
    }
    original.setAttribute('aria-label','أدوات التجهيز والإدارة');
    header.querySelector('.exam-command-navigation').before(nav);
    document.body.classList.add('exam-four-enabled');
    const general = examCloudAccess.isGeneralAdmin === true;
    const overview = document.createElement('section');
    overview.className = 'exam-day';
    overview.innerHTML = `
      <div class="ef-heading"><h2>متابعة اللجان</h2><span class="ef-version"></span></div>
      <div class="ef-actions">
        <label>يوم الاختبار<select id="ef-day"></select></label>
        <button type="button" id="ef-daily">طباعة كشف اليوم المحدد</button>
        <button type="button" id="ef-reserve">الاحتياط</button>
        <button type="button" id="ef-floor">مراقب الدور</button>
        <button type="button" id="ef-special">اللجنة الخاصة</button>
      </div>
      <details><summary>اللجان حسب الفترة والصف</summary>
        <div class="ef-actions">
          <label>الفترة<select id="ef-period"></select></label>
          <label>الصف<select id="ef-grade"></select></label>
        </div>
        <div class="ef-rooms"></div>
      </details>`;
    home.prepend(overview);
    const preparation = document.createElement('div');
    preparation.className = 'ef-guide';
    preparation.textContent = 'التجهيز • ابدأ بجدول الاختبارات واللجان، ثم راجع إعدادات المعلمين' +
      (general ? ' وقرارات تفريغ المواد للتصحيح.' : '.');
    byId('tab-schedule').prepend(preparation);
    const distribution = document.createElement('div');
    distribution.className = 'ef-guide';
    distribution.innerHTML = '<h2>التوزيع والعدالة</h2><p role="status"></p>';
    byId('tab-results').prepend(distribution);
    const action = document.createElement('button');
    action.type = 'button';
    action.textContent = 'فتح إدارة التوزيع';
    action.addEventListener('click', () => run.click());
    if (general) distribution.append(action);
    const services = [
      ['ef-reserve','btn-exam-reserve-manager'],
      ['ef-floor','btn-floor-monitor-manager'],
      ['ef-special','edm-home-settings']
    ];
    for (const [id,target] of services) {
      if (!general) { byId(id).remove(); continue; }
      byId(id).addEventListener('click', () => {
        if (run.disabled || examCloudAccess?.isGeneralAdmin !== true || !examCloudAccess.canManage) return;
        const trigger = byId(target);
        if (!trigger || trigger.disabled || trigger.classList.contains('hidden')) return;
        trigger.click();
        // Select only matching options. The two managers retain their own save flow.
        if (id !== 'ef-special') {
          const prefix = id === 'ef-floor' ? 'fm-' : 'erm-';
          const date = byId(prefix + 'date');
          const match = date && Array.from(date.options).find(opt => dayKey(opt.value) === dayKey(day.value));
          if (!match) return;
          if (date.value !== match.value) {
            date.value = match.value;
            date.dispatchEvent(new Event('change',{bubbles:true}));
          }
          const slot = byId(prefix + 'period');
          if (detail.open && period.value && slot && Array.from(slot.options).some(opt => opt.value === period.value)) {
            slot.value = period.value;
            slot.dispatchEvent(new Event('change',{bubbles:true}));
          }
        }
        if (id === 'ef-special') byId('edm-special-committee-panel')?.scrollIntoView({block:'start'});
      });
    }
    const hidden = el => el.classList.contains('hidden');
    function sync() {
      const current = !hidden(print) ? 3 : !hidden(manager) || !hidden(byId('tab-results')) ? 2 :
        !hidden(home) || !hidden(byId('tab-stage')) ? 0 : 1;
      tabs.forEach(([el],i) => {
        if (i === current) el.setAttribute('aria-current','page');
        else el.removeAttribute('aria-current');
      });
      action.disabled = run.disabled;
      for (const [id] of services) if (byId(id)) byId(id).disabled = run.disabled;
      const draft = window.ExamDistributionWorkspace?.activeMode;
      overview.querySelector('.ef-version').textContent = draft
        ? 'مسودة مفتوحة • الطباعة من المعتمد' : 'الطباعة من النسخة الرسمية';
      distribution.querySelector('p').textContent = general ? workspace.textContent : 'العدالة والأنصبة';
    }
    const observer = new MutationObserver(sync);
    for (const el of [print,manager,run,...document.querySelectorAll('.tab-panel')])
      observer.observe(el,{attributes:true,attributeFilter:['class','disabled']});
    observer.observe(workspace,{childList:true,characterData:true,subtree:true});
    sync();
    const day = byId('ef-day'), period = byId('ef-period'), grade = byId('ef-grade');
    const detail = overview.querySelector('details');
    let rows = [];
    function options(select,items,fallback) {
      const previous = select.value;
      select.replaceChildren(...Array.from(items,([value,label]) => new Option(label,value)));
      if (items.has(previous)) select.value = previous;
      else if (items.has(fallback)) select.value = fallback;
    }
    function showRooms() {
      const host = overview.querySelector('.ef-rooms');
      host.replaceChildren();
      const selected = byId('cmd-dashboard-committee-select');
      const open = byId('btn-dashboard-open-committee');
      const allowed = new Set(Array.from(selected.options,item => item.value));
      for (const row of rows) {
        if ((period.value && period.value !== getExamPeriodId(row)) ||
            (grade.value && grade.value !== row.stageId)) continue;
        const button = document.createElement('button');
        button.type = 'button';
        const editable = !hidden(byId('cmd-dashboard-committee-manager')) &&
          !selected.disabled && !open.disabled && allowed.has(row.uid);
        button.textContent = [row.grade,row.committeeLabel,row.subject,getExamPeriodLabel(row),
          editable ? 'فتح اللجنة' : 'عرض الصف'].filter(Boolean).join(' • ');
        button.addEventListener('click', () => {
          if (editable) {
            selected.value = row.uid;
            if (selected.value === row.uid) open.click();
          } else {
            const stage = Array.from(home.querySelectorAll('[data-open-stage]')).find(el => el.dataset.openStage === row.stageId);
            stage?.click();
          }
        });
        host.append(button);
      }
      if (!host.childElementCount) host.textContent = 'لا توجد لجان ضمن الاختيار الحالي.';
    }
    function filter() {
      if (!detail.open) return;
      rows = day.value ? getActiveCommittees().filter(row => dayKey(row.date) === dayKey(day.value)) : [];
      const periods = new Map([['','كل الفترات']]), grades = new Map([['','كل الصفوف']]);
      for (const row of rows) {
        periods.set(getExamPeriodId(row),getExamPeriodLabel(row));
        grades.set(row.stageId,row.grade || row.stageId);
      }
      options(period,periods,'');
      options(grade,grades,'');
      showRooms();
    }
    function refreshDays() {
      const days = new Map(Array.from(timeline.querySelectorAll('[data-quick-daily]'),el =>
        [el.dataset.quickDaily,commandTimelineDateLabel(el.dataset.quickDaily)]));
      const today = commandTimelineTodayKey();
      options(day,days,[...days.keys()].find(key => dayKey(key) >= today) || [...days.keys()].pop());
      day.disabled = !days.size;
      byId('ef-daily').disabled = !days.size;
      if (!days.size) day.add(new Option('لا توجد أيام اختبار',''));
      filter();
    }
    byId('ef-daily').addEventListener('click', () => {
      const match = Array.from(timeline.querySelectorAll('[data-quick-daily]')).find(el => el.dataset.quickDaily === day.value);
      match?.click();
    });
    day.addEventListener('change',filter);
    detail.addEventListener('toggle',filter);
    grade.addEventListener('change',showRooms);
    period.addEventListener('change',showRooms);
    new MutationObserver(refreshDays).observe(timeline,{childList:true});
    refreshDays();
  }
})();
