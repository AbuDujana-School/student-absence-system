// =========================================================================
// MODULE 9C: Schedule & Teacher Management View Renderers
// =========================================================================
// Rendering and read-only projections only. State mutations, event handlers, saving, editing and allocation stay in the main application.

function getFilteredTeachersList(){const natVal=document.getElementById('t-filter-nat').value,subjVal=document.getElementById('t-filter-subject').value,excuseVal=document.getElementById('t-filter-excuse')?.value||'all',searchVal=document.getElementById('t-filter-search').value.trim().toLocaleLowerCase('ar');return[...state.teachers.omani,...state.teachers.expat].filter(t=>{const excluded=Array.isArray(t.excludedDates)?t.excludedDates:[];if(natVal!=='all'&&t.nat!==natVal)return false;if(subjVal!=='all'&&normalizeTeacherExamSubject(t.subject||'غير محدد (يراقب الكل)')!==subjVal)return false;if(excuseVal==='has'&&!excluded.length)return false;if(excuseVal==='none'&&excluded.length)return false;if(excuseVal!=='all'&&excuseVal!=='has'&&excuseVal!=='none'&&!excluded.includes(excuseVal))return false;return!searchVal||String(t.name||'').toLocaleLowerCase('ar').includes(searchVal);});}

function getG11SectionSetting(exam, committeeNum) {
  const saved = state.g11ClassSettings?.[exam.id]?.[committeeNum];
  if (saved && ['none','single','groups'].includes(saved.status)) {
    return {
      status: saved.status,
      subject: String(saved.subject || ''),
      groups: Array.isArray(saved.groups) ? saved.groups.map((group,index) => ({
        id: String(group.id || 'group-' + index),
        name: String(group.name || ''),
        subject: String(group.subject || ''),
        room: String(group.room || 'القاعة نفسها')
      })) : []
    };
  }
  const selected = (state.g11Selection?.[exam.id] || []).map(Number).includes(Number(committeeNum));
  if (!selected) return { status: 'none', subject: '', groups: [] };
  const selectedTrack = state.g11CommitteeSubjects?.[exam.id]?.[committeeNum];
  const subject = String(selectedTrack || (exam.trackOptions?.[0]) || exam.subject || '');
  return { status: 'single', subject, groups: [] };
}

    function renderG11SectionSettingsEditor(exam, stage) {
      const numbers = stage.committeeNumbers || [];
      return '<div class="mt-3 rounded-xl border border-teal-200/30 bg-slate-950/20 p-3">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-2"><b class="text-xs text-teal-100">تحديد الاختبارات لكل شعبة في هذا اليوم والفترة</b><span class="text-[10px] text-slate-300">اختر: لا يوجد اختبار / مادة واحدة / مجموعات</span></div>' +
        '<div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">' +
        numbers.map((num,index) => {
          const setting = getG11SectionSetting(exam, num);
          const cls = '11/' + (index + 1);
          const status = setting.status;
          const subjectInput = status === 'single'
            ? '<label class="block text-[10px] text-slate-300 mt-2">المادة<input data-g11-class-subject data-exam-id="' + SecurityUtils.escapeHtml(exam.id) + '" data-class-num="' + num + '" value="' + SecurityUtils.escapeHtml(setting.subject) + '" maxlength="120" class="mt-1 w-full rounded-lg bg-white text-slate-900 px-2 py-1.5 text-xs" placeholder="اسم المادة" /></label>'
            : '';
          const groupRows = status === 'groups' ? '<div class="space-y-2 mt-2">' + setting.groups.map((group,groupIndex) =>
            '<div class="rounded-lg border border-white/15 bg-white/5 p-2 space-y-1.5">' +
              '<div class="flex items-center justify-between gap-2"><b class="text-[10px] text-teal-100">' + SecurityUtils.escapeHtml(group.name || ('مجموعة ' + (groupIndex + 1))) + '</b>' +
                (setting.groups.length > 2 ? '<button type="button" data-g11-remove-group data-exam-id="' + SecurityUtils.escapeHtml(exam.id) + '" data-class-num="' + num + '" data-group-index="' + groupIndex + '" class="text-[10px] text-rose-200">حذف المجموعة</button>' : '') +
              '</div>' +
              '<input data-g11-group-field="name" data-exam-id="' + SecurityUtils.escapeHtml(exam.id) + '" data-class-num="' + num + '" data-group-index="' + groupIndex + '" value="' + SecurityUtils.escapeHtml(group.name) + '" maxlength="80" class="w-full rounded-lg bg-white text-slate-900 px-2 py-1.5 text-[11px]" placeholder="اسم المجموعة: أ / ب" />' +
              '<input data-g11-group-field="subject" data-exam-id="' + SecurityUtils.escapeHtml(exam.id) + '" data-class-num="' + num + '" data-group-index="' + groupIndex + '" value="' + SecurityUtils.escapeHtml(group.subject) + '" maxlength="120" class="w-full rounded-lg bg-white text-slate-900 px-2 py-1.5 text-[11px]" placeholder="مادة هذه المجموعة" />' +
              '<input data-g11-group-field="room" data-exam-id="' + SecurityUtils.escapeHtml(exam.id) + '" data-class-num="' + num + '" data-group-index="' + groupIndex + '" value="' + SecurityUtils.escapeHtml(group.room) + '" maxlength="80" class="w-full rounded-lg bg-white text-slate-900 px-2 py-1.5 text-[11px]" placeholder="القاعة نفسها أو اسم القاعة" />' +
            '</div>'
          ).join('') + '<button type="button" data-g11-add-group data-exam-id="' + SecurityUtils.escapeHtml(exam.id) + '" data-class-num="' + num + '" class="w-full rounded-lg border border-teal-200/40 text-teal-100 py-1.5 text-[10px] font-bold">＋ إضافة مجموعة أخرى</button></div>' : '';
          return '<section class="rounded-xl bg-white/10 border border-white/15 p-2.5">' +
            '<div class="flex items-center justify-between gap-2"><b class="text-sm font-black text-white" dir="ltr">' + cls + '</b>' +
            '<span class="text-[9px] font-bold text-slate-300">' + (status === 'none' ? 'مستبعدة من هذه الفترة' : status === 'groups' ? setting.groups.length + ' مجموعات' : 'اختبار واحد') + '</span></div>' +
            '<select data-g11-class-status data-exam-id="' + SecurityUtils.escapeHtml(exam.id) + '" data-class-num="' + num + '" class="mt-2 w-full rounded-lg bg-white text-slate-900 px-2 py-1.5 text-xs font-bold">' +
              '<option value="none" ' + (status === 'none' ? 'selected' : '') + '>لا يوجد اختبار</option>' +
              '<option value="single" ' + (status === 'single' ? 'selected' : '') + '>مادة واحدة</option>' +
              '<option value="groups" ' + (status === 'groups' ? 'selected' : '') + '>تقسيم إلى مجموعات</option>' +
            '</select>' + subjectInput + groupRows + '</section>';
        }).join('') + '</div></div>';
    }

    function renderScheduleManager() {
      const stageList = document.getElementById('schedule-stage-list');
      const rows = document.getElementById('schedule-exam-rows');
      if (!stageList || !rows) return;
      const fixedStages = state.examStages.slice().sort((a,b) =>
        (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) || String(a.label).localeCompare(String(b.label), 'ar')
      );
      if (!fixedStages.some(stage => stage.id === scheduleManagerStageId)) scheduleManagerStageId = fixedStages[0]?.id || 'grade9';
      const selectedStage = state.examStages.find(stage => stage.id === scheduleManagerStageId);
      const selectedExams = state.examSchedule.filter(ex => ex.stageId === scheduleManagerStageId)
        .slice().sort((a,b) => a.date.localeCompare(b.date) || a.startMin - b.startMin || a.id.localeCompare(b.id));
      document.getElementById('schedule-record-count').textContent = state.examSchedule.length + ' اختباراً في المراحل المسجلة';
      document.getElementById('schedule-new-exam-stage').innerHTML = fixedStages.map(stage =>
        '<option value="' + SecurityUtils.escapeHtml(stage.id) + '" ' + (stage.id === scheduleManagerStageId ? 'selected' : '') + '>' +
        SecurityUtils.escapeHtml(stage.label) + '</option>').join('');
      stageList.innerHTML = fixedStages.map(stage => {
        const exams = state.examSchedule.filter(ex => ex.stageId === stage.id).slice().sort((a,b) => a.date.localeCompare(b.date));
        const active = stage.id === scheduleManagerStageId;
        const title = ({ grade9:'الصف التاسع', grade10:'الصف العاشر', grade11:'الصف الحادي عشر', grade12:'الصف الثاني عشر' })[stage.id] || ('الصف ' + String(stage.label || '').replace('الصف ', ''));
        const sectionCount = Array.isArray(stage.committeeNumbers) ? stage.committeeNumbers.length : 0;
        const minimum = stage.id === 'grade12' ? 0 : 1;
        const fixedStageLabel = ['grade9','grade10','grade11','grade12'].includes(stage.id) ? ' readonly aria-readonly="true"' : '';
        return '<article class="schedule-stage-choice rounded-2xl border-2 p-3 sm:p-4 transition ' +
          (active ? 'border-teal-300 bg-teal-500/20 shadow-lg' : 'border-white/15 bg-white/5') + '">' +
          '<button type="button" data-schedule-stage="' + SecurityUtils.escapeHtml(stage.id) + '" class="w-full text-right rounded-xl p-2 hover:bg-white/10">' +
            '<div class="flex items-center justify-between gap-2"><span class="text-lg font-black text-white">' + title + '</span>' +
            '<span class="rounded-xl px-3 py-1.5 bg-white/10 text-white font-black">' + sectionCount + ' شعب</span></div>' +
            '<div class="mt-2 text-sm font-bold text-slate-200">' + exams.length + ' اختبارات مسجلة</div>' +
          '</button>' +
          '<div class="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 border-t border-white/10 pt-3">' +
            '<label class="block text-xs font-bold text-slate-200">اسم المرحلة<input data-stage-label="' + SecurityUtils.escapeHtml(stage.id) + '" value="' + SecurityUtils.escapeHtml(stage.label) + '" maxlength="50"' + fixedStageLabel + ' class="mt-1 w-full rounded-lg bg-white text-slate-900 px-2.5 py-2 text-sm font-bold" /></label>' +
            '<label class="block text-xs font-bold text-slate-200">عدد الشعب<input data-stage-sections="' + SecurityUtils.escapeHtml(stage.id) + '" type="number" min="' + minimum + '" max="100" value="' + sectionCount + '" class="mt-1 w-full rounded-lg bg-white text-slate-900 px-2.5 py-2 text-sm font-bold" /></label>' +
            '<button type="button" data-update-stage="' + SecurityUtils.escapeHtml(stage.id) + '" class="sm:col-span-2 rounded-lg bg-teal-700 hover:bg-teal-600 text-white px-3 py-2 text-xs font-black">حفظ إعداد المرحلة</button>' +
          '</div>' +
        '</article>';
      }).join('');

      const title = selectedStage
        ? 'جدول ' + (({ grade9:'الصف التاسع', grade10:'الصف العاشر', grade11:'الصف الحادي عشر', grade12:'الصف الثاني عشر' })[selectedStage.id] || ('الصف ' + String(selectedStage.label || '').replace('الصف ', '')))
        : 'جدول الاختبارات';
      document.getElementById('schedule-selected-stage-title').textContent = title;
      const byDate = new Map();
      selectedExams.forEach(ex => {
        if (!byDate.has(ex.date)) byDate.set(ex.date, []);
        byDate.get(ex.date).push(ex);
      });
      const dayHtml = [...byDate.entries()].map(([date, dayExams]) => {
        dayExams.sort((a,b) => a.startMin - b.startMin || a.id.localeCompare(b.id));
        const day = dayExams[0]?.day || scheduleDateDay(date);
        const examHtml = dayExams.map(ex => {
          const assigned = (state.assignments || []).some(c => c.examId === ex.id);
          const frozen = (state.temporalFrozenDates || []).some(value => String(value || '').replace(/-/g, '/') === String(ex.date || '').replace(/-/g, '/'));
          const readOnlyAttr = frozen ? ' disabled aria-disabled="true"' : '';
          const period = getExamPeriodLabel(ex);
          const periodOptions = ['auto','1','2','3'].map(value =>
            '<option value="' + value + '" ' + ((String(ex.periodId || 'auto') === value) ? 'selected' : '') + '>' +
              (value === 'auto' ? 'تلقائي حسب الوقت' : value === '1' ? 'الفترة الأولى' : value === '2' ? 'الفترة الثانية' : 'الفترة الثالثة') +
            '</option>').join('');
          const rawGroupEditor = selectedStage?.id === 'grade11' ? renderG11SectionSettingsEditor(ex, selectedStage) : '';
          const groupEditor = frozen && rawGroupEditor
            ? '<fieldset disabled class="w-full opacity-60" aria-label="إعدادات شعبة مجمدة">' + rawGroupEditor + '</fieldset>'
            : rawGroupEditor;
          return '<div class="schedule-exam-row rounded-xl ' + (frozen ? 'bg-sky-950/20 border-sky-300/40' : 'bg-white/10 border-white/15') + ' border p-3 sm:p-4 space-y-3" data-exam-id="' + SecurityUtils.escapeHtml(ex.id) + '"' + (frozen ? ' data-temporally-frozen="true"' : '') + '>' +
            '<input type="hidden" data-field="stageId" value="' + SecurityUtils.escapeHtml(ex.stageId) + '" />' +
            '<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2 items-end">' +
              '<label class="schedule-field-label text-sm text-slate-200 font-bold sm:col-span-2">المادة<input data-field="subject" value="' + SecurityUtils.escapeHtml(ex.subject) + '" maxlength="120" class="mt-1 w-full rounded-xl bg-white text-slate-900 px-3 py-3 text-base"' + readOnlyAttr + ' /></label>' +
              '<label class="schedule-field-label text-sm text-slate-200 font-bold">التاريخ<input data-field="date" type="date" value="' + String(ex.date).replace(/\//g,'-') + '" class="mt-1 w-full rounded-xl bg-white text-slate-900 px-3 py-3 text-base"' + readOnlyAttr + ' /></label>' +
              '<label class="schedule-field-label text-sm text-slate-200 font-bold">وقت البداية<input data-field="start" type="time" value="' + SecurityUtils.escapeHtml(ex.start) + '" class="mt-1 w-full rounded-xl bg-white text-slate-900 px-3 py-3 text-base"' + readOnlyAttr + ' /></label>' +
              '<label class="schedule-field-label text-sm text-slate-200 font-bold">وقت النهاية<input data-field="end" type="time" value="' + SecurityUtils.escapeHtml(ex.end) + '" class="mt-1 w-full rounded-xl bg-white text-slate-900 px-3 py-3 text-base"' + readOnlyAttr + ' /></label>' +
              '<label class="schedule-field-label text-sm text-slate-200 font-bold">الفترة<select data-field="periodId" class="mt-1 w-full rounded-xl bg-white text-slate-900 px-3 py-3 text-base"' + readOnlyAttr + '>' + periodOptions + '</select></label>' +
              '<div class="flex items-center justify-between gap-2"><span class="text-[10px] ' + (frozen ? 'text-sky-100' : assigned ? 'text-amber-200' : 'text-slate-300') + '">' + (frozen ? '❄ يوم منجز مجمد • قراءة فقط' : period + ' • ' + (assigned ? 'مرتبط بتكليفات' : 'غير موزع')) + '</span>' +
                '<button type="button" data-remove-exam="' + SecurityUtils.escapeHtml(ex.id) + '" class="text-xs font-bold text-rose-200 border border-rose-300/30 rounded-lg px-2 py-2"' + readOnlyAttr + '>حذف الاختبار</button></div>' +
            '</div>' + groupEditor + '</div>';
        }).join('');
        return '<section class="schedule-day-block rounded-2xl border border-white/15 bg-slate-950/20 p-4 sm:p-5 space-y-3">' +
          '<div class="schedule-day-heading flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">' +
            '<div class="font-black text-white"><strong>' + SecurityUtils.escapeHtml(day) + '</strong> <span class="schedule-day-date">' + SecurityUtils.escapeHtml(date) + '</span></div>' +
            '<span class="schedule-day-count">' + dayExams.length + ' فترات اختبار</span></div>' +
          examHtml + '</section>';
      }).join('');
      rows.innerHTML = dayHtml || '<p class="text-sm text-slate-300 rounded-xl border border-white/15 bg-white/5 p-4">لا توجد اختبارات لهذا الصف بعد. أضف اختبارًا لتحديد تاريخه وفترته.</p>';
      document.getElementById('schedule-save-status').textContent =
        'الصف المختار: ' + (selectedStage?.label || '') + ' • ' + selectedExams.length +
        ' اختبارات. ينتهي الجدول عند آخر يوم مسجل لهذه المرحلة فقط.';
      if (typeof updateScheduleConflictFeedback === 'function') updateScheduleConflictFeedback();
    }

    function renderTeachers(){const all=[...state.teachers.omani,...state.teachers.expat];document.getElementById('omani-badge').textContent=all.filter(t=>t.nat==='عماني').length;document.getElementById('expat-badge').textContent=all.filter(t=>t.nat==='وافد').length;document.getElementById('unknown-nat-badge').textContent=all.filter(t=>t.nat==='غير محدد').length;document.getElementById('unassigned-badge').textContent=all.filter(t=>t.classificationNeedsReview===true||!t.subject||t.subject==='غير محدد (يراقب الكل)').length;document.getElementById('selected-teachers-count').textContent=state.selectedTeacherIds.size;const statsById=Object.fromEntries((state.teacherStats||[]).map(t=>[t.id,t])),filtered=getFilteredTeachersList(),groups=getTeacherDirectoryGroups(filtered);renderTeacherDirectoryOverview(getTeacherDirectoryGroups(all));const tbody=document.getElementById('tbody-manage-teachers');if(!filtered.length){tbody.innerHTML='<tr><td colspan="8" class="p-6 text-center text-slate-400 font-bold">لا يوجد معلمون مطابقون للبحث</td></tr>';}else{let rowNumber=0;tbody.innerHTML=groups.map(group=>{const dayBadges=ExamConfig.EXAM_DATES_ORDER.map(date=>{const names=group.teachers.filter(t=>(t.excludedDates||[]).includes(date)).map(t=>SecurityUtils.escapeHtml(t.name));return names.length?`<span class="inline-flex rounded-full bg-teal-50 text-teal-800 px-2 py-1 text-[10px] mr-1 mb-1">${SecurityUtils.escapeHtml(ExamConfig.EXAM_DATES_LABELS[date]||date)}: ${names.join('، ')}</span>`:'';}).join(''),heading=`<tr class="teacher-directory-group-heading bg-slate-100"><td colspan="8" class="px-3 py-3 border-y border-slate-200"><div class="flex flex-wrap items-center justify-between gap-2"><b class="text-sm text-slate-900">${SecurityUtils.escapeHtml(group.label)}</b><span class="text-[10px] font-bold text-slate-600">${group.teachers.length} معلم • ${group.teachers.filter(t=>t.nat==='عماني').length} عماني • ${group.teachers.filter(t=>t.nat==='وافد').length} وافد • ${group.teachers.filter(t=>t.nat==='غير محدد').length} غير مؤكد</span></div>${dayBadges||'<div class="mt-1 text-[10px] text-slate-500">أيام التفريغ للتصحيح: لم تحدد بعد</div>'}</td></tr>`,rows=group.teachers.map(t=>{rowNumber++;const subject=normalizeTeacherExamSubject(t.subject||'غير محدد (يراقب الكل)'),exc=(t.excludedDates||[]).length,stats=statsById[t.id],natLabel=t.nat==='غير محدد'?'حدد الجنسية':t.nat,natStyle=t.nat==='عماني'?'bg-emerald-100 text-emerald-800':t.nat==='وافد'?'bg-amber-100 text-amber-800':'bg-rose-100 text-rose-800';return`<tr class="hover:bg-slate-50"><td class="p-2.5 text-center"><input type="checkbox" data-sel-teacher="${t.id}" ${state.selectedTeacherIds.has(t.id)?'checked':''} class="accent-teal-700 w-4 h-4 cursor-pointer" /></td><td class="p-2.5 text-center text-slate-400 font-bold">${rowNumber}</td><td class="p-2.5"><input type="text" data-row-name="${t.id}" value="${SecurityUtils.escapeHtml(t.name)}" class="w-full min-w-36 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-extrabold text-slate-800 bg-white" aria-label="تعديل الاسم" /></td><td class="p-2.5"><button data-toggle-nat="${t.id}" class="px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer ${natStyle}">${natLabel} ⇄</button></td><td class="p-2.5"><select data-row-subj="${t.id}" class="w-full border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold bg-white">${ExamConfig.SUBJECT_OPTIONS.map(opt=>`<option value="${SecurityUtils.escapeHtml(opt)}" ${opt===subject?'selected':''}>${SecurityUtils.escapeHtml(opt)}</option>`).join('')}</select></td><td class="p-2.5 text-center"><button data-open-excuse="${t.id}" class="px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${exc?'bg-rose-100 text-rose-800 border border-rose-300':'bg-slate-100 text-slate-700 hover:bg-slate-200'}">${exc?`تفريغ (${exc})`:'تفريغ التصحيح'}</button></td><td class="p-2.5 text-center text-xs font-bold text-teal-800">${stats?`${stats.hours} س`:'—'}</td><td class="p-2.5 text-center"><button data-del-teacher="${t.id}" class="text-rose-600 hover:text-rose-800 text-xs font-bold cursor-pointer">حذف</button></td></tr>`;}).join('');return heading+rows;}).join('');}applyTeacherDirectoryGroupTheme();renderHeaderStats();}
