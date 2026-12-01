(function (root) {
  'use strict';

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
  }
  function dateLabel(value) {
    const parts = String(value || '').slice(0, 10).split('-');
    return parts.length === 3 ? parts[2] + '/' + parts[1] + '/' + parts[0] : '—';
  }
  function dayLabel(value) {
    const date = String(value || '').slice(0, 10);
    const day = new Date(date + 'T12:00:00.000Z').getUTCDay();
    return ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'][day] || '—';
  }
  function api(options) {
    const token = (typeof appAuthSession !== 'undefined' && appAuthSession?.token) ||
      (typeof readAppAuthToken === 'function' ? readAppAuthToken() : '');
    if (!token) return Promise.reject(new Error('انتهت جلسة الدخول الآمنة. سجّل الدخول مجدداً.'));
    const scoped = typeof isAdminRecordsCenterScopedAccess === 'function' &&
      typeof activeUser !== 'undefined' && isAdminRecordsCenterScopedAccess(activeUser);
    const request = Object.assign({ action: 'timetable_duty_teacher_lateness_report' }, options || {});
    if (scoped) request.admin_records_center = true;
    return appAuthRequest(request, token);
  }
  function normalizeData(data) {
    const teachers = Array.isArray(data?.teachers) ? data.teachers : [];
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    const map = new Map();
    teachers.forEach(teacher => {
      const name = String(teacher?.name || '').trim();
      if (name) map.set(name, { name, department_name: String(teacher?.department_name || '') });
    });
    rows.forEach(row => {
      const name = String(row?.teacher_name || '').trim();
      if (name && !map.has(name)) map.set(name, { name, department_name: String(row?.department_name || '') });
    });
    const directory = [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    const eventsByTeacher = new Map(directory.map(teacher => [teacher.name, []]));
    rows.forEach(row => {
      const key = String(row?.teacher_name || '');
      if (!eventsByTeacher.has(key)) eventsByTeacher.set(key, []);
      eventsByTeacher.get(key).push(row);
    });
    directory.forEach(teacher => (eventsByTeacher.get(teacher.name) || [])
      .sort((a, b) => String(a.late_date).localeCompare(String(b.late_date)) || Number(a.period) - Number(b.period)));
    return { teachers: directory, rows, eventsByTeacher };
  }
  function print(data, scope, value, from, to) {
    const normalized = normalizeData(data);
    let teachers = normalized.teachers;
    let title = 'كشف المدرسة الشامل لرصد المعلمين أثناء المناوبة';
    let scopeLabel = 'جميع معلمي المدرسة';
    if (scope === 'teacher') {
      teachers = teachers.filter(teacher => teacher.name === value);
      title = 'كشف رصد المعلم أثناء المناوبة';
      scopeLabel = value;
    } else if (scope === 'department') {
      teachers = teachers.filter(teacher => teacher.department_name === value);
      title = 'كشف رصد المعلمين حسب القسم';
      scopeLabel = value;
    }
    if (!teachers.length) {
      if (typeof showToast === 'function') showToast('لا يوجد معلمون ضمن النطاق المحدد للطباعة.', 'info');
      return false;
    }
    const totalEvents = teachers.reduce((sum, teacher) =>
      sum + (normalized.eventsByTeacher.get(teacher.name) || []).length, 0);
    const teacherBlocks = teachers.map((teacher, index) => {
      const events = normalized.eventsByTeacher.get(teacher.name) || [];
      const rows = events.length ? events.map((event, eventIndex) =>
        '<tr><td>' + (eventIndex + 1) + '</td><td>' + dateLabel(event.late_date) + '<small>' + dayLabel(event.late_date) + '</small></td>' +
        '<td>الحصة ' + esc(event.period) + '</td><td>' + esc((typeof root.sortClassesList === 'function' ? root.sortClassesList(event.class_names || []) : (event.class_names || [])).join('، ') || '—') + '</td>' +
        '<td>' + esc((event.subjects || []).join('، ') || '—') + '</td><td>' + esc(event.reported_by || '—') + '</td></tr>'
      ).join('') : '<tr><td colspan="6" class="empty">لا توجد بلاغات مسجلة لهذا المعلم خلال الفترة.</td></tr>';
      return '<section class="teacher-block"><div class="teacher-head"><div><h2>' + (index + 1) + '. ' + esc(teacher.name) +
        '</h2><p>' + esc(teacher.department_name || 'القسم غير محدد') + '</p></div><strong>' + events.length +
        ' بلاغ</strong></div><table><thead><tr><th>م</th><th>التاريخ</th><th>الحصة</th><th>الصفوف</th><th>المواد</th><th>المناوب الراصد</th></tr></thead><tbody>' +
        rows + '</tbody></table></section>';
    }).join('');
    const w = root.open('', '_blank');
    if (!w) {
      if (typeof showToast === 'function') showToast('يرجى السماح بالنوافذ المنبثقة لطباعة PDF.', 'error');
      return false;
    }
    const html = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + esc(title) + '</title><style>' +
      '@page{size:A4 portrait;margin:12mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      'body{font-family:Arial,Tahoma,sans-serif;color:#1d2f40;margin:0;font-size:11px}' +
      '.top{border:1px solid #d4dfeb;border-top:5px solid #183653;border-radius:10px;padding:14px 16px;margin-bottom:12px;background:#f6f9fc}' +
      '.school{font-size:16px;font-weight:900;color:#183653}.title{font-size:13px;font-weight:800;margin-top:5px}' +
      '.meta{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:10px;color:#526579;font-size:10px;font-weight:700}' +
      '.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0 14px}.stat{border:1px solid #dbe4ec;border-radius:8px;padding:9px}.stat b{display:block;font-size:17px;color:#183653;margin-top:4px}' +
      '.teacher-block{margin:0 0 16px;break-inside:avoid}.teacher-head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:8px 10px;background:#edf3f8;border:1px solid #d5e0ea;border-radius:8px}.teacher-head h2{font-size:12px;margin:0;color:#183653}.teacher-head p{margin:4px 0 0;color:#607387;font-size:9px}.teacher-head strong{white-space:nowrap;color:#8b651f}' +
      'table{width:100%;border-collapse:collapse;margin-top:6px}th,td{border:1px solid #dce4eb;padding:6px 5px;text-align:center;vertical-align:middle;font-size:9px}th{background:#183653;color:#fff;font-weight:800}td small{display:block;color:#6c7d8d;margin-top:3px}.empty{color:#728194;padding:10px}' +
      '.note{font-size:9px;line-height:1.7;color:#68798a;border-top:1px solid #dce4eb;padding-top:8px;margin-top:12px}' +
      '@media print{.teacher-block{break-inside:avoid} .top{break-inside:avoid}}' +
      '</style></head><body><header class="top"><div class="school">مدرسة أبو دجانة الأنصاري</div><div class="title">' + esc(title) +
      '</div><div class="meta"><span>النطاق: ' + esc(scopeLabel) + '</span><span>الفترة: ' + dateLabel(from) + ' – ' + dateLabel(to) +
      '</span><span>تاريخ الطباعة: ' + dateLabel(new Date().toISOString().slice(0,10)) + '</span></div></header>' +
      '<div class="stats"><div class="stat">عدد المعلمين<b>' + teachers.length + '</b></div><div class="stat">عدد البلاغات<b>' +
      totalEvents + '</b></div><div class="stat">عدد الأيام المرصودة<b>' +
      new Set(teachers.flatMap(teacher => (normalized.eventsByTeacher.get(teacher.name) || []).map(event => String(event.late_date)))).size +
      '</b></div></div>' + teacherBlocks +
      '<p class="note">هذا الكشف يعرض بلاغات المناوبة التي أفادت بعدم وجود المعلم في الحصة وقت الرصد. وهو سجل متابعة إداري، ولا يُعد وحده قراراً نهائياً بإثبات الغياب أو تحديد سببه.</p>' +
      '<script>window.addEventListener("load",function(){setTimeout(function(){window.focus();window.print();},250);});<\/script></body></html>';
    w.document.open(); w.document.write(html); w.document.close();
    return true;
  }
  function render(container, data, from, to, fetchData, preferredTeacher) {
    if (!container) throw new Error('تعذر العثور على مساحة عرض التقرير.');
    let currentData = data;
    const renderBody = () => {
      const normalized = normalizeData(currentData);
      const departments = [...new Set(normalized.teachers.map(teacher => teacher.department_name).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'ar'));
      const events = normalized.rows;
      const totalTeachers = normalized.teachers.length;
      const totalEvents = events.length;
      const activeTeachers = new Set(events.map(event => event.teacher_name)).size;
      const departmentOptions = departments.map(department =>
        '<option value="' + esc(department) + '">' + esc(department) + '</option>').join('');
      const teacherOptions = normalized.teachers.map(teacher =>
        '<option value="' + esc(teacher.name) + '">' + esc(teacher.name) +
        (teacher.department_name ? ' · ' + esc(teacher.department_name) : '') + '</option>').join('');
      container.innerHTML = '<section class="space-y-4" dir="rtl">' +
        '<div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div class="grid grid-cols-1 gap-3 sm:grid-cols-2">' +
        '<label class="text-xs font-bold text-slate-700">من تاريخ<input id="dtlFrom" type="date" value="' + esc(from) + '" class="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm font-bold"></label>' +
        '<label class="text-xs font-bold text-slate-700">إلى تاريخ<input id="dtlTo" type="date" value="' + esc(to) + '" class="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm font-bold"></label></div>' +
        '<div class="mt-3 flex flex-wrap gap-2"><button type="button" id="dtlReload" class="rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-black text-white">تحديث الفترة</button>' +
        '<button type="button" data-dtl-print="school" class="rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-black text-white">طباعة تقرير المدرسة PDF</button></div></div>' +
        '<div class="grid grid-cols-2 gap-2 sm:grid-cols-4"><div class="rounded-2xl border bg-white p-3"><small class="text-xs text-slate-500">إجمالي البلاغات</small><b class="mt-1 block text-2xl">' + totalEvents + '</b></div>' +
        '<div class="rounded-2xl border bg-white p-3"><small class="text-xs text-slate-500">المعلمون في الدليل</small><b class="mt-1 block text-2xl">' + totalTeachers + '</b></div>' +
        '<div class="rounded-2xl border bg-white p-3"><small class="text-xs text-slate-500">معلمون لديهم بلاغات</small><b class="mt-1 block text-2xl">' + activeTeachers + '</b></div>' +
        '<div class="rounded-2xl border bg-white p-3"><small class="text-xs text-slate-500">الأقسام</small><b class="mt-1 block text-2xl">' + departments.length + '</b></div></div>' +
        '<div class="rounded-2xl border border-slate-200 bg-white p-4"><h3 class="mb-3 text-sm font-black text-slate-800">طباعة كشف محدد</h3><div class="grid grid-cols-1 gap-3 sm:grid-cols-2">' +
        '<label class="text-xs font-bold">القسم<select id="dtlDepartment" class="mt-1 w-full rounded-xl border p-3"><option value="">اختر القسم</option>' + departmentOptions + '</select></label>' +
        '<label class="text-xs font-bold">المعلم<select id="dtlTeacher" class="mt-1 w-full rounded-xl border p-3">' + teacherOptions + '</select></label></div>' +
        '<div class="mt-3 flex flex-wrap gap-2"><button type="button" data-dtl-print="department" class="rounded-xl bg-amber-700 px-4 py-2.5 text-xs font-black text-white">طباعة القسم PDF</button>' +
        '<button type="button" data-dtl-print="teacher" class="rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-black text-white">طباعة المعلم المحدد PDF</button></div>' +
        '<p class="mt-2 text-[10px] leading-5 text-slate-500">كل بلاغ يمثل معلماً واحداً في حصة وتاريخ محددين؛ تكرار اسمه في عدة صفوف في الحصة نفسها لا يضاعف العدد.</p></div>' +
        '<div class="overflow-x-auto rounded-2xl border border-slate-200 bg-white"><table class="w-full min-w-[750px] text-center text-xs"><thead class="bg-slate-100 text-slate-700"><tr><th class="p-3 text-right">المعلم</th><th class="p-3">القسم</th><th class="p-3">عدد البلاغات</th><th class="p-3">تواريخ الرصد</th><th class="p-3">PDF</th></tr></thead><tbody>' +
        normalized.teachers.map(teacher => {
          const list = normalized.eventsByTeacher.get(teacher.name) || [];
          const dates = [...new Set(list.map(event => String(event.late_date)))].sort().map(dateLabel).join('، ') || '—';
          return '<tr class="border-t"><td class="p-3 text-right font-bold">' + esc(teacher.name) + '</td><td class="p-3">' +
            esc(teacher.department_name || '—') + '</td><td class="p-3 font-black">' + list.length + '</td><td class="p-3">' + esc(dates) +
            '</td><td class="p-3"><button type="button" data-dtl-print-teacher="' + esc(teacher.name) + '" class="rounded-lg bg-blue-50 px-3 py-1.5 font-bold text-blue-800">طباعة</button></td></tr>';
        }).join('') +
        '</tbody></table></div>' +
        '<div class="overflow-x-auto rounded-2xl border border-slate-200 bg-white"><div class="border-b p-3 text-sm font-black">تفاصيل البلاغات</div><table class="w-full min-w-[780px] text-center text-xs"><thead class="bg-slate-100"><tr><th class="p-3">التاريخ</th><th class="p-3">اليوم</th><th class="p-3">الحصة</th><th class="p-3">المعلم</th><th class="p-3">الصفوف</th><th class="p-3">المواد</th><th class="p-3">المناوب</th></tr></thead><tbody>' +
        (events.length ? events.map(event => '<tr class="border-t"><td class="p-2">' + dateLabel(event.late_date) + '</td><td class="p-2">' + dayLabel(event.late_date) +
          '</td><td class="p-2">' + esc(event.period) + '</td><td class="p-2 font-bold">' + esc(event.teacher_name) + '</td><td class="p-2">' +
          esc((event.class_names || []).join('، ')) + '</td><td class="p-2">' + esc((event.subjects || []).join('، ')) + '</td><td class="p-2">' +
          esc(event.reported_by) + '</td></tr>').join('') : '<tr><td colspan="7" class="p-6 text-slate-400">لا توجد بلاغات مسجلة في هذه الفترة.</td></tr>') +
        '</tbody></table></div>' +
        '<p class="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] font-bold leading-6 text-amber-900">تنبيه: السجل يوثق إفادة المناوب بأن المعلم لم يكن موجوداً في الحصة وقت الرصد. لا يحوّل ذلك البلاغ تلقائياً إلى غياب معتمد أو خصم من سجل الحضور.</p>' +
        '</section>';
      if (preferredTeacher && normalized.teachers.some(teacher => teacher.name === preferredTeacher)) {
        const select = container.querySelector('#dtlTeacher');
        if (select) select.value = preferredTeacher;
      }
    };
    renderBody();
    container.onclick = async function (event) {
      const teacherButton = event.target.closest('[data-dtl-print-teacher]');
      if (teacherButton) { print(currentData, 'teacher', teacherButton.dataset.dtlPrintTeacher, from, to); return; }
      const printButton = event.target.closest('[data-dtl-print]');
      if (printButton) {
        const scope = printButton.dataset.dtlPrint;
        const department = container.querySelector('#dtlDepartment')?.value || '';
        const teacher = container.querySelector('#dtlTeacher')?.value || '';
        if (scope === 'department' && !department) { if (typeof showToast === 'function') showToast('اختر القسم أولاً.', 'error'); return; }
        if (scope === 'teacher' && !teacher) { if (typeof showToast === 'function') showToast('اختر المعلم أولاً.', 'error'); return; }
        print(currentData, scope, scope === 'department' ? department : teacher, from, to);
        return;
      }
      if (event.target.closest('#dtlReload')) {
        const nextFrom = container.querySelector('#dtlFrom')?.value || '';
        const nextTo = container.querySelector('#dtlTo')?.value || '';
        if (!nextFrom || !nextTo || nextFrom > nextTo) { if (typeof showToast === 'function') showToast('تأكد من صحة تاريخ البداية والنهاية.', 'error'); return; }
        const button = container.querySelector('#dtlReload');
        if (button) { button.disabled = true; button.textContent = 'جارٍ التحديث...'; }
        try {
          const nextData = await fetchData({ dateFrom: nextFrom, dateTo: nextTo });
          currentData = nextData;
          from = nextFrom; to = nextTo;
          renderBody();
        } catch (error) {
          if (typeof showToast === 'function') showToast(error?.message || 'تعذر تحديث التقرير.', 'error');
          if (button) { button.disabled = false; button.textContent = 'تحديث الفترة'; }
        }
      }
    };
  }

  root.DutyTeacherLatenessReport = Object.freeze({ api, render, print });
})(window);
