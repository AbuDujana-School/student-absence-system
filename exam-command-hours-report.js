(() => {
  'use strict';

  const CONFIG = window.ExamHoursReportConfig || {
    defaultCommitteeHours: 2,
    quotaHours: 12,
    excludeCorrectionAndFloorFromMonitoringDays: true
  };
  window.ExamHoursReportConfig = CONFIG;

  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));
  const dateKey = value => String(value || '').slice(0,10).replace(/-/g,'/');
  const keyOf = (teacherId,date) => String(teacherId || '') + '|' + dateKey(date);
  const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  const hoursText = value => {
    const n = Math.round((Number(value) || 0) * 100) / 100;
    return (Number.isInteger(n) ? String(n) : n.toFixed(1)) + ' س';
  };
  const formatDay = value => {
    const key = dateKey(value);
    const parts = key.split('/');
    if (parts.length !== 3) return key;
    const parsed = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12);
    if (!Number.isFinite(parsed.getTime())) return key;
    return new Intl.DateTimeFormat('ar-OM',{weekday:'short',day:'numeric',month:'numeric'}).format(parsed);
  };
  const formatDate = value => {
    const key = dateKey(value);
    return key.replace(/\//g,'/');
  };
  const parseMinutes = value => {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(value || '').trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  const timeRange = record => {
    const start = finite(record?.startMin) ? Number(record.startMin) : parseMinutes(record?.start);
    const end = finite(record?.endMin) ? Number(record.endMin) : parseMinutes(record?.end);
    return Number.isFinite(start) && Number.isFinite(end) && end > start ? {start,end} : null;
  };
  const durationHours = record => {
    if (finite(record?.actualMinutes) && Number(record.actualMinutes) >= 0) return Number(record.actualMinutes) / 60;
    if (finite(record?.hours) && Number(record.hours) > 0) return Number(record.hours);
    const interval = timeRange(record);
    if (interval) return (interval.end - interval.start) / 60;
    return Number(CONFIG.defaultCommitteeHours) > 0 ? Number(CONFIG.defaultCommitteeHours) : 2;
  };
  const isPaidGrade12 = record => {
    if (typeof isGrade12CommitteeRecord === 'function') return isGrade12CommitteeRecord(record);
    return String(record?.stageId || '').toLowerCase() === 'grade12' ||
      (Array.isArray(record?.stageIds) && record.stageIds.includes('grade12') &&
        !record.stageIds.some(id => ['grade9','grade10','grade11'].includes(String(id))));
  };
  const stageIsCore = record => {
    const ids = Array.isArray(record?.stageIds) ? record.stageIds.map(String) : [];
    return ['grade9','grade10','grade11'].includes(String(record?.stageId || '')) ||
      ids.some(id => ['grade9','grade10','grade11'].includes(id));
  };
  const periodKind = record => {
    if (isPaidGrade12(record)) return 'grade-12';
    const explicit = String(record?.periodNumber || record?.periodId || record?.period || '').trim().toLowerCase();
    if (explicit === '2' || explicit === 'period-2' || explicit === 'period2' || explicit === 'second') return 'period-2';
    if (typeof getExamPeriodId === 'function' && String(getExamPeriodId(record)) === '2') return 'period-2';
    return 'period-1';
  };
  const recordTeacherId = (record,slot) => String(
    record?.[slot]?.id || record?.[slot + 'Id'] || ''
  ).trim();
  const recordTimeLabel = record => {
    const start = String(record?.start || '').trim();
    const end = String(record?.end || '').trim();
    return start && end ? start + '–' + end : (start || end || '');
  };
  const committeeLabel = record => {
    if (record?.specialCommittee) return 'اللجنة الخاصة';
    const number = record?.committeeNum ?? record?.committeeNumber;
    if (number !== undefined && number !== null && String(number).trim()) return 'لجنة رقم ' + String(number).trim();
    const label = String(record?.committeeLabel || '').trim();
    return label || 'لجنة';
  };

  function getApi() {
    return window.ExamInteractiveAssignmentEditor || null;
  }
  function getModel(dateFilter,includeDraft) {
    const api = getApi();
    if (!api || typeof api.getHoursReportModel !== 'function') return null;
    return api.getHoursReportModel(dateFilter, {includeDraft:includeDraft !== false});
  }
  function buildProjection(model) {
    const teachers = Array.isArray(model?.teachers) ? model.teachers : [];
    const dates = Array.isArray(model?.dates) ? model.dates : [];
    const rowRecords = Array.isArray(model?.rows) ? model.rows : [];
    const specialRecords = Array.isArray(model?.specialRecords) ? model.specialRecords : [];
    const floors = Array.isArray(model?.floorAssignments) ? model.floorAssignments : [];
    const corrections = Array.isArray(model?.corrections) ? model.corrections : [];
    const schedule = Array.isArray(model?.schedule) ? model.schedule : [];
    const cardsByCell = new Map();
    const stats = new Map();
    teachers.forEach(teacher => stats.set(String(teacher.id), {
      teacher, coreHours:0, paidHours:0, coreDays:new Set(), paidDays:new Set(),
      totalHours:0, hasPaid:false, tasks:[]
    }));
    function addCard(teacherId,date,card) {
      const key = keyOf(teacherId,date);
      if (!cardsByCell.has(key)) cardsByCell.set(key,[]);
      cardsByCell.get(key).push(card);
    }
    function addCommittee(record,slot,teacherId,isSpecial) {
      const date = dateKey(record?.date);
      if (!date || !teacherId) return;
      const paid = isPaidGrade12(record);
      const kind = periodKind(record);
      const hours = durationHours(record);
      const number = committeeLabel(record);
      const rowLabel = isSpecial ? 'اللجنة الخاصة' : number;
      const title = rowLabel + (record?.classLabel ? ' · ' + String(record.classLabel) : '');
      const card = {
        type:kind, title, time:recordTimeLabel(record), hours,
        subject:String(record?.subject || record?.stageLabel || record?.grade || '').trim(),
        badge:isSpecial ? 'لجنة خاصة' : (kind === 'period-2' ? 'ف 2' : kind === 'grade-12' ? '★ 12' : ''),
        uid:String(record?.uid || ''), slot, date, teacherId:String(teacherId),
        draggable:!isSpecial && !!record?.uid && ['inv1','inv2'].includes(slot),
        special:isSpecial
      };
      addCard(teacherId,date,card);
      const stat = stats.get(String(teacherId));
      if (!stat) return;
      if (paid) {
        stat.paidHours += hours;
        stat.paidDays.add(date);
        stat.hasPaid = true;
      } else {
        stat.coreHours += hours;
        stat.coreDays.add(date);
      }
      stat.tasks.push(card);
    }

    rowRecords.forEach(record => ['inv1','inv2'].forEach(slot => {
      const teacherId = recordTeacherId(record,slot);
      if (teacherId) addCommittee(record,slot,teacherId,false);
    }));
    specialRecords.forEach(record => ['inv1','inv2'].forEach(slot => {
      const teacherId = recordTeacherId(record,slot);
      if (teacherId) addCommittee(record,slot,teacherId,true);
    }));

    floors.forEach(item => {
      const date = dateKey(item?.date);
      const teacherId = String(item?.teacherId || '').trim();
      if (!date || !teacherId || item?.manualOnly === true || item?.displayName ||
          teacherId.indexOf('manual-floor:') === 0) return;
      const subjectKey = String(item?.subjectKey || '');
      const labelKey = [date,String(item?.periodId || ''),subjectKey].join('|');
      const subjectLabel = String(model?.floorMonitorSubjectLabels?.[labelKey] || item?.subjectLabel || '').trim();
      addCard(teacherId,date,{
        type:'floor-sup',title:'مراقب دور',time:String(item?.periodLabel || item?.periodId || '').trim(),
        hours:0,subject:subjectLabel,badge:'مراقب دور',date,teacherId,draggable:false
      });
    });
    corrections.forEach(item => {
      if (!item?.teacherId || !item?.date) return;
      addCard(item.teacherId,item.date,{
        type:'correction',title:'تصحيح',time:'',hours:0,
        subject:String(item.subject || '').trim(),badge:'تصحيح',date:dateKey(item.date),
        teacherId:String(item.teacherId),draggable:false
      });
    });

    teachers.forEach(teacher => {
      const teacherId = String(teacher.id);
      const stat = stats.get(teacherId);
      if (!stat) return;
      dates.forEach(date => {
        const cellKey = keyOf(teacherId,date);
        const existing = cardsByCell.get(cellKey) || [];
        if (existing.length) return;
        const hasSubjectExam = schedule.some(exam => dateKey(exam?.date) === date &&
          typeof ConstraintValidator !== 'undefined' &&
          typeof ConstraintValidator.isSubjectConflict === 'function' &&
          ConstraintValidator.isSubjectConflict(teacher,exam));
        const excluded = (Array.isArray(teacher.excludedDates) ? teacher.excludedDates : [])
          .some(item => dateKey(item) === date);
        if (hasSubjectExam) addCard(teacherId,date,{
          type:'unavailable',title:'اختبار مادة المعلم',time:'',hours:0,badge:'اختبار مادة',
          subject:'غير متاح للمراقبة في مادته',date,teacherId,draggable:false
        });
        else if (excluded) addCard(teacherId,date,{
          type:'unavailable',title:'استثناء / إعفاء',time:'',hours:0,badge:'استثناء',
          subject:'غير متاح وفق الاستثناء المسجل',date,teacherId,draggable:false
        });
      });
      stat.totalHours = stat.coreHours + stat.paidHours;
    });

    const totalHours = [...stats.values()].reduce((sum,item)=>sum+item.totalHours,0);
    const paidTeachers = [...stats.values()].filter(item=>item.hasPaid).length;
    return {model,teachers,dates,stats,cardsByCell,totalHours,paidTeachers,
      quota: Number(model?.quotaHours) > 0 ? Number(model.quotaHours) :
        (Number(CONFIG.quotaHours) > 0 ? Number(CONFIG.quotaHours) : 12)};
  }

  function cardMarkup(card,interactive) {
    const draggable = interactive && card.draggable;
    const classes = 'hr-duty-card ' + card.type + (draggable ? ' is-draggable' : '');
    const payload = draggable
      ? ' draggable="true" tabindex="0" role="button" aria-label="' + esc('نقل ' + card.title + ' للمعلم الآخر') +
        '" data-hr-drag="assignment" data-hr-uid="' + esc(card.uid) +
        '" data-hr-slot="' + esc(card.slot) + '" data-hr-date="' + esc(card.date) +
        '" data-hr-teacher="' + esc(card.teacherId) + '"'
      : '';
    const meta = [card.time,card.subject].filter(Boolean).join(' · ');
    return '<div class="' + classes + '"' + payload + '>' +
      '<div class="hr-duty-title">' + esc(card.title) + '</div>' +
      (card.badge ? '<span class="hr-badge">' + esc(card.badge) + '</span>' : '') +
      (meta ? '<div class="hr-duty-meta">' + esc(meta) + '</div>' : '') +
      (Number(card.hours) > 0 ? '<div class="hr-duty-hours">' + esc(hoursText(card.hours)) + '</div>' : '') +
      '</div>';
  }

  function renderCell(projection,teacher,date,interactive) {
    const teacherId = String(teacher.id);
    const cards = projection.cardsByCell.get(keyOf(teacherId,date)) || [];
    const inner = cards.length
      ? cards.map(card=>cardMarkup(card,interactive)).join('')
      : '<span class="hr-empty-cell">—</span>';
    return '<td class="hr-drop-cell' + (cards.length ? ' has-duty' : ' is-free') + '" data-hr-drop-teacher="' +
      esc(teacherId) + '" data-hr-drop-date="' + esc(date) + '" tabindex="' + (interactive?'0':'-1') +
      '" aria-label="' + esc(teacher.name + ' — ' + formatDate(date) + (cards.length ? ' — لديه تكليف' : ' — متاح')) + '">' +
      '<div class="hr-cell-cards">' + inner + '</div></td>';
  }

  function renderTeacherRow(projection,teacher,index,interactive) {
    const stat = projection.stats.get(String(teacher.id)) || {
      coreHours:0,paidHours:0,coreDays:new Set(),paidDays:new Set(),totalHours:0,hasPaid:false
    };
    const days = new Set([...stat.coreDays,...stat.paidDays]).size;
    const pct = Math.max(0,Math.min(100,Math.round(stat.totalHours / projection.quota * 100)));
    const progressTone = pct >= 100 ? 'complete' : pct >= 80 ? 'near' : 'normal';
    const status = stat.hasPaid
      ? '<span class="hr-status-dot yes">✓</span>'
      : '<span class="hr-status-dot no">–</span>';
    return '<tr data-teacher-id="' + esc(teacher.id) + '">' +
      '<td class="hr-index">' + (index+1) + '</td>' +
      '<td class="hr-teacher-cell"><strong>' + esc(teacher.name || '') + '</strong><small>' +
        esc(teacher.subject || '—') + '</small></td>' +
      projection.dates.map(date=>renderCell(projection,teacher,date,interactive)).join('') +
      '<td class="hr-stat">' + days + '</td>' +
      '<td class="hr-stat">' + hoursText(stat.coreHours) + '</td>' +
      '<td class="hr-stat">' + status + '</td>' +
      '<td class="hr-total"><strong>' + esc(hoursText(stat.totalHours)) + '</strong>' +
        '<div class="hr-progress"><span class="' + progressTone + '" style="width:' + pct + '%"></span></div></td>' +
      '</tr>';
  }

  function renderKpis(projection) {
    return '<div class="hr-kpi-strip">' +
      '<div class="hr-kpi-card"><span>إجمالي المعلمين</span><strong data-hr-kpi="teachers">' + projection.teachers.length + '</strong></div>' +
      '<div class="hr-kpi-card teal"><span>أيام الاختبارات</span><strong data-hr-kpi="days">' + projection.dates.length + '</strong></div>' +
      '<div class="hr-kpi-card"><span>إجمالي ساعات المراقبة</span><strong data-hr-kpi="hours">' + esc(hoursText(projection.totalHours)) + '</strong></div>' +
      '<div class="hr-kpi-card gold"><span>مكلفون بالثاني عشر ★</span><strong data-hr-kpi="grade12">' + projection.paidTeachers + '</strong></div>' +
      '</div>';
  }

  function renderHead(projection) {
    const dateCount = projection.dates.length;
    const dateFont = Math.max(5.5,9.5 - Math.max(0,dateCount-8)*0.35);
    return '<div class="hr-table-wrap"><table class="hr-report-table" style="--hr-date-font:' + dateFont + 'px">' +
      '<thead><tr><th class="hr-col-index">م</th><th class="hr-col-teacher">اسم المعلم / التخصص</th>' +
      projection.dates.map(date=>'<th class="hr-date-head"><strong>' + esc(formatDay(date)) +
        '</strong><small>' + esc(formatDate(date).slice(5).replace('/','/')) + '</small></th>').join('') +
      '<th class="hr-col-days">أيام المراقبة</th><th class="hr-col-core">ساعات المراقبة (9–11)</th>' +
      '<th class="hr-col-g12">مراقبة الثاني عشر</th><th class="hr-col-total">إجمالي الساعات</th></tr></thead>';
  }

  function renderLegendAndSignatures() {
    return '<footer class="hr-footer">' +
      '<div class="hr-legend">' +
      '<span><i class="swatch p1"></i>الفترة الأولى (9–11)</span>' +
      '<span><i class="swatch p2"></i>الفترة الثانية (ف 2)</span>' +
      '<span><i class="swatch g12"></i>الثاني عشر (★ مكافأة)</span>' +
      '<span><i class="swatch corr"></i>تصحيح</span>' +
      '<span><i class="swatch floor"></i>مراقب دور</span>' +
      '</div><div class="hr-signatures">' +
      '<div><strong>منسق الكنترول والاختبارات</strong><small>التوقيع</small></div>' +
      '<div><strong>مدير المدرسة</strong><small>التوقيع والاعتماد</small></div>' +
      '</div></footer>';
  }

  function renderSheet(model,interactive) {
    const projection = buildProjection(model);
    const header = '<header class="hr-exec-header">' +
      '<div class="hr-header-side"><strong>' + esc(model.ministryName || '') + '</strong><span>' +
        esc(model.schoolName || '') + '</span></div>' +
      '<div class="hr-header-center"><h1>كشف رصد ساعات المراقبة الفعلية لجميع المراحل</h1>' +
        '<span>' + esc(model.sessionLabel || '') + '</span></div>' +
      '<div class="hr-header-side left"><strong>إدارة الكنترول والاختبارات</strong><span>تاريخ الطباعة: ' +
        esc(model.printDate || '') + '</span></div></header>';
    const teacherRows = projection.teachers.map((teacher,index)=>
      renderTeacherRow(projection,teacher,index,interactive)).join('');
    const table = renderHead(projection) + '<tbody>' + (teacherRows ||
      '<tr><td colspan="' + (projection.dates.length + 6) + '" class="hr-empty-roster">لا يوجد معلمون في دليل الكنترول الحالي.</td></tr>') +
      '</tbody></table></div>';
    const staging = interactive
      ? renderStaging(projection,model.seatHolds || [])
      : '';
    const note = model.readOnly
      ? '<div class="hr-readonly-note">عرض قراءة فقط — يعرض التقرير التوزيع الرسمي المعتمد.</div>'
      : '<div class="hr-edit-note">تعديل يدوي: يُسمح بأكثر من لجنة للمعلم في اليوم نفسه فقط عند عدم تداخل وقتي اللجنتين. التوزيع الآلي لا يتأثر بهذا الاستثناء.</div>';
    const controls = interactive
      ? '<div class="hr-toolbar no-print"><div><strong>كشف رصد ساعات المراقبة التفاعلي</strong><small>اسحب بطاقة اللجنة إلى خلية معلم آخر في التاريخ نفسه، أو إلى صندوق التخزين.</small></div>' +
        '<div class="hr-actions">' +
          '<button type="button" data-hr-undo>تراجع</button>' +
          '<button type="button" data-hr-save>حفظ المسودة</button>' +
          '<button type="button" data-hr-approve class="primary">اعتماد التعديلات</button>' +
          '<button type="button" data-hr-print>طباعة / PDF</button>' +
        '</div></div>'
      : '';
    return '<section class="hr-report-root' + (interactive?' is-interactive':' is-readonly') + '" dir="rtl">' +
      controls + note + '<div class="hr-workspace-layout">' +
      '<main class="hr-main-sheet">' + header + renderKpis(projection) + table + renderLegendAndSignatures() + '</main>' +
      staging + '</div></section>';
  }

  function renderStaging(projection,holds) {
    const records = Array.isArray(holds) ? holds : [];
    const cards = records.map(item => {
      const title = item.committeeLabel || ('لجنة ' + String(item.committeeNum || item.uid || ''));
      const line = [formatDate(item.date),item.start && item.end ? item.start + '–' + item.end : '',item.subject,item.slotLabel]
        .filter(Boolean).join(' · ');
      return '<div class="hr-staged-seat" draggable="true" data-hr-drag="staged-seat" data-hr-uid="' +
        esc(item.uid) + '" data-hr-slot="' + esc(item.slot) + '" data-hr-date="' + esc(item.date) + '">' +
        '<strong>' + esc(title) + '</strong><small>' + esc(line) + '</small></div>';
    }).join('');
    return '<aside class="hr-staging-box no-print" data-hr-staging>' +
      '<div class="hr-staging-title"><strong>📦 صندوق التخزين</strong><b data-hr-staging-count>' + records.length + '</b></div>' +
      '<p>المقاعد المسحوبة تحفظ بهوية اللجنة والمقعد والتاريخ، وتبقى في المسودة حتى إسنادها أو التراجع.</p>' +
      '<div class="hr-staging-list">' + (cards || '<div class="hr-staging-empty">الصندوق فارغ حالياً</div>') + '</div></aside>';
  }

  function ensureStyles() {
    if (document.getElementById('exam-hours-report-style')) return;
    const style = document.createElement('style');
    style.id = 'exam-hours-report-style';
    style.textContent = [
      '.hr-report-root{font-family:"Tajawal","Cairo",sans-serif;color:#0F2A44;--hr-navy:#0F2A44;--hr-gold:#C59B27;min-width:0}',
      '.hr-report-root *{box-sizing:border-box;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}',
      '.hr-toolbar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 10px;padding:10px 12px;background:#F8FAFC;border:1px solid #CBD5E1;border-radius:10px}',
      '.hr-toolbar>div:first-child{display:flex;flex-direction:column;gap:3px}.hr-toolbar strong{font-size:14px;font-weight:800}.hr-toolbar small{font-size:11px;color:#64748B}',
      '.hr-actions{display:flex;gap:6px;flex-wrap:wrap}.hr-actions button{min-height:36px;border:1px solid #CBD5E1;background:#fff;color:#0F2A44;border-radius:7px;padding:6px 11px;font:700 11px inherit;cursor:pointer}',
      '.hr-actions button.primary{background:#0F2A44;color:#fff;border-color:#0F2A44}.hr-actions button:focus-visible{outline:3px solid rgba(197,155,39,.55);outline-offset:2px}',
      '.hr-edit-note,.hr-readonly-note{padding:8px 11px;margin-bottom:9px;border:1px solid #E2E8F0;border-right:3px solid #C59B27;border-radius:7px;background:#FFFBEB;color:#475569;font-size:11px;line-height:1.7}',
      '.hr-readonly-note{background:#F8FAFC;border-right-color:#0F2A44}',
      '.hr-workspace-layout{display:flex;align-items:flex-start;gap:12px;direction:rtl}',
      '.hr-main-sheet{flex:1;min-width:0;background:#fff;color:#0F2A44;border:1px solid #CBD5E1;border-radius:8px;overflow:hidden;box-shadow:0 2px 10px rgba(15,42,68,.08)}',
      '.hr-exec-header{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px 18px;background:#0F2A44;color:#fff;border-bottom:4px solid #C59B27}',
      '.hr-header-side{width:24%;display:flex;flex-direction:column;gap:2px;color:#E2E8F0;font-size:10.5px;line-height:1.6}.hr-header-side strong{color:#fff;font-weight:800}.hr-header-side.left{text-align:left;align-items:flex-start}',
      '.hr-header-center{width:52%;text-align:center}.hr-header-center h1{font-size:17px;line-height:1.5;margin:0;font-weight:800;color:#fff}.hr-header-center span{display:inline-block;margin-top:4px;padding:2px 13px;border:1px solid #C59B27;border-radius:20px;background:rgba(197,155,39,.22);color:#FDE68A;font-size:10px;font-weight:700}',
      '.hr-kpi-strip{display:flex;gap:8px;padding:8px 12px;background:#F8FAFC;border-bottom:1px solid #E2E8F0}',
      '.hr-kpi-card{flex:1;min-width:0;display:flex;justify-content:space-between;align-items:center;gap:7px;padding:6px 9px;background:#fff;border:1px solid #E2E8F0;border-right:3px solid #0F2A44;border-radius:5px}',
      '.hr-kpi-card.teal{border-right-color:#0E7490}.hr-kpi-card.gold{border-right-color:#D97706}.hr-kpi-card span{font-size:9.5px;color:#475569;font-weight:700}.hr-kpi-card strong{font-size:13px;color:#0F2A44;font-weight:800;white-space:nowrap}',
      '.hr-table-wrap{overflow-x:auto;padding:7px}',
      '.hr-report-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9px;min-width:760px;color:#0F2A44}',
      '.hr-report-table th{background:#0F2A44;color:#fff;padding:6px 2px;border:1px solid #1E3A5F;font-size:9px;font-weight:700;text-align:center;line-height:1.25}',
      '.hr-report-table th.hr-date-head{font-size:var(--hr-date-font,9px);min-width:45px}.hr-date-head strong,.hr-date-head small{display:block}.hr-date-head small{margin-top:2px;color:#DBEAFE;font-size:8px;font-weight:500}',
      '.hr-report-table th.hr-col-index{width:3%}.hr-report-table th.hr-col-teacher{width:15%}.hr-report-table th.hr-col-days{width:6%}.hr-report-table th.hr-col-core{width:7%}.hr-report-table th.hr-col-g12{width:6%;background:#92400E;color:#FEF3C7}.hr-report-table th.hr-col-total{width:8%;background:#0B1F33}',
      '.hr-report-table tbody tr:nth-child(even){background:#F8FAFC}.hr-report-table td{padding:3px 2px;border:1px solid #CBD5E1;text-align:center;vertical-align:middle;height:44px}',
      '.hr-index{width:3%;font-size:9px;color:#64748B;font-weight:700}.hr-teacher-cell{text-align:right!important;padding:4px 6px!important;width:15%}.hr-teacher-cell strong,.hr-teacher-cell small{display:block}.hr-teacher-cell strong{font-size:9.5px;font-weight:800;color:#0F2A44}.hr-teacher-cell small{font-size:8px;color:#64748B;margin-top:2px}',
      '.hr-drop-cell{min-width:45px;background:#fff;transition:background .12s,outline .12s}.hr-drop-cell.is-free{background:#fff}.hr-drop-cell.drag-over{background:#DBEAFE!important;outline:2px dashed #1D4ED8;outline-offset:-3px}.hr-drop-cell:focus-visible{outline:2px solid #C59B27;outline-offset:-2px}',
      '.hr-cell-cards{display:flex;flex-direction:column;gap:3px;min-height:28px}.hr-empty-cell{font-size:9px;color:#CBD5E1}',
      '.hr-duty-card{position:relative;padding:3px 4px;border-radius:4px;line-height:1.22;text-align:center;background:#F4F7FA;border:1px solid #CBD5E1;border-right:3px solid #1E4976;color:#0F2A44;overflow-wrap:anywhere}',
      '.hr-duty-card.is-draggable{cursor:grab;user-select:none}.hr-duty-card.is-draggable:active{cursor:grabbing;opacity:.65}.hr-duty-card.selected,.hr-staged-seat.selected{outline:2px solid #0E7490;outline-offset:1px}',
      '.hr-duty-card.period-2{background:#EBF7F9;border-color:#BAE6FD;border-right-color:#0E7490}.hr-duty-card.grade-12{background:#FEF9EC;border-color:#F3D999;border-right-color:#D97706}',
      '.hr-duty-card.correction{background:#ECFDF5;border-color:#A7F3D0;border-right-color:#059669}.hr-duty-card.floor-sup{background:#FDF2F8;border-color:#FBCFE8;border-right-color:#DB2777}',
      '.hr-duty-card.unavailable{background:#F8FAFC;border-color:#CBD5E1;border-right-color:#94A3B8;color:#64748B}',
      '.hr-duty-title{font-size:8.4px;font-weight:800;color:#0F2A44}.hr-duty-meta{font-size:7.4px;color:#475569;margin-top:2px}.hr-duty-hours{font-size:7.7px;color:#475569;margin-top:2px;padding-top:2px;border-top:1px dashed rgba(15,42,68,.18)}',
      '.hr-badge{display:inline-block;margin:2px 1px 0;padding:1px 4px;border-radius:3px;background:#E2E8F0;color:#334155;font-size:7px;font-weight:800}.hr-duty-card.period-2 .hr-badge{background:#0E7490;color:#fff}.hr-duty-card.grade-12 .hr-badge{background:#B45309;color:#FEF3C7}.hr-duty-card.correction .hr-badge{background:#059669;color:#fff}.hr-duty-card.floor-sup .hr-badge{background:#DB2777;color:#fff}',
      '.hr-stat{font-size:9px;font-weight:800;color:#0F2A44}.hr-total strong{display:block;font-size:9px;font-weight:800}.hr-progress{height:4px;margin-top:3px;background:#E2E8F0;border-radius:4px;overflow:hidden}.hr-progress span{display:block;height:100%;background:#0F2A44}.hr-progress span.near{background:#D97706}.hr-progress span.complete{background:#059669}',
      '.hr-status-dot{display:inline-flex;align-items:center;justify-content:center;width:19px;height:19px;border-radius:50%;font-size:11px;font-weight:800}.hr-status-dot.yes{background:#059669;color:#fff}.hr-status-dot.no{background:#E2E8F0;color:#64748B}',
      '.hr-footer{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:9px 12px 12px;border-top:1px solid #E2E8F0;font-size:8.5px;background:#fff}',
      '.hr-legend{display:flex;flex-wrap:wrap;gap:9px;align-items:center}.hr-legend span{display:flex;align-items:center;gap:4px;color:#334155;font-weight:700}.hr-legend .swatch{display:inline-block;width:11px;height:11px;border-radius:3px;border:1px solid #94A3B8}.swatch.p1{background:#F4F7FA;border-color:#1E4976}.swatch.p2{background:#EBF7F9;border-color:#0E7490}.swatch.g12{background:#FEF9EC;border-color:#D97706}.swatch.corr{background:#ECFDF5;border-color:#059669}.swatch.floor{background:#FDF2F8;border-color:#DB2777}',
      '.hr-signatures{display:flex;gap:24px;color:#0F2A44;font-weight:700}.hr-signatures>div{text-align:center;min-width:115px}.hr-signatures strong,.hr-signatures small{display:block}.hr-signatures small{margin-top:17px;padding-top:2px;border-top:1px solid #64748B;color:#64748B;font-size:8px}',
      '.hr-staging-box{position:sticky;top:12px;flex:0 0 210px;max-height:calc(100vh - 24px);overflow:auto;padding:10px;background:#fff;color:#0F2A44;border:2px dashed #C59B27;border-radius:8px;box-shadow:0 4px 12px rgba(15,42,68,.1)}',
      '.hr-staging-title{display:flex;justify-content:space-between;align-items:center;padding-bottom:7px;border-bottom:2px solid #F1F5F9;font-size:12px}.hr-staging-title b{color:#B45309}.hr-staging-box>p{font-size:9px;line-height:1.6;color:#64748B;margin:7px 0}',
      '.hr-staging-list{display:flex;flex-direction:column;gap:6px;min-height:120px;padding:4px;border-radius:6px;background:#FFFBEB}.hr-staging-empty{padding:14px 6px;text-align:center;color:#94A3B8;font-size:10px;font-weight:700}',
      '.hr-staged-seat{padding:7px;border:1px solid #F3D999;border-right:3px solid #D97706;border-radius:6px;background:#FEF9EC;cursor:grab}.hr-staged-seat strong,.hr-staged-seat small{display:block}.hr-staged-seat strong{font-size:10px;color:#0F2A44}.hr-staged-seat small{font-size:8px;color:#64748B;margin-top:3px;line-height:1.5}',
      '.hr-empty-roster{padding:18px!important;color:#64748B;font-size:11px;font-weight:700}',
      '@media(max-width:850px){.hr-workspace-layout{flex-direction:column}.hr-staging-box{position:static;width:100%;max-height:330px;flex-basis:auto;order:2}.hr-main-sheet{width:100%}}',
      '@media(max-width:580px){.hr-header-center h1{font-size:14px}.hr-header-side{font-size:8px}.hr-header-center span{font-size:8px}.hr-kpi-strip{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}.hr-kpi-card{padding:6px}.hr-kpi-card span{font-size:8px}.hr-kpi-card strong{font-size:11px}.hr-toolbar{align-items:stretch}.hr-actions button{flex:1}.hr-report-table{min-width:720px}}',
      '@media print{body{background:#fff!important;padding:0!important}.hr-toolbar,.hr-staging-box,.hr-edit-note,.hr-readonly-note,.no-print{display:none!important}.hr-workspace-layout{display:block!important}.hr-main-sheet{width:100%!important;box-shadow:none!important;border:0!important;border-radius:0!important;overflow:visible!important}.hr-table-wrap{padding:0!important;overflow:visible!important}.hr-report-table{min-width:0!important;width:100%!important;font-size:8px!important}.hr-report-table thead{display:table-header-group!important}.hr-report-table tr{break-inside:avoid!important;page-break-inside:avoid!important}.hr-report-table th,.hr-report-table td{padding:2px 1px!important}.hr-duty-card{break-inside:avoid!important;cursor:default!important}.hr-footer{break-inside:avoid!important;page-break-inside:avoid!important;margin-top:8px!important}.hr-exec-header{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function renderKpiValues(root,projection) {
    const values = {teachers:projection.teachers.length,days:projection.dates.length,
      hours:hoursText(projection.totalHours),grade12:projection.paidTeachers};
    Object.keys(values).forEach(key=>{
      const node=root.querySelector('[data-hr-kpi="' + key + '"]');
      if(node) node.textContent=String(values[key]);
    });
  }
  function refreshRows(root,teacherIds) {
    const api=getApi();
    if(!api) return;
    const model=getModel(null,true);
    if(!model) return;
    const projection=buildProjection(model);
    const ids=new Set((teacherIds||[]).map(String).filter(Boolean));
    ids.forEach(id=>{
      const teacher=projection.teachers.find(item=>String(item.id)===id);
      const old=Array.from(root.querySelectorAll('tr[data-teacher-id]')).find(node=>node.dataset.teacherId===id);
      if(!teacher||!old) return;
      const index=projection.teachers.findIndex(item=>String(item.id)===id);
      const holder=document.createElement('tbody');
      holder.innerHTML=renderTeacherRow(projection,teacher,index,true);
      const fresh=holder.firstElementChild;
      if(fresh) old.replaceWith(fresh);
    });
    renderKpiValues(root,projection);
    const staging=root.querySelector('[data-hr-staging]');
    if(staging) {
      const fresh=document.createElement('div');
      fresh.innerHTML=renderStaging(projection,model.seatHolds||[]);
      staging.replaceWith(fresh.firstElementChild);
    }
  }
  function mount(target,options) {
    if(typeof target==='string') target=document.getElementById(target);
    if(!target) return false;
    ensureStyles();
    const model=getModel(options?.dateFilter,true);
    if(!model) {
      target.innerHTML='<div class="hr-readonly-note">تعذر تحميل بيانات كشف الساعات من حالة الكنترول الحالية.</div>';
      return false;
    }
    const interactive=model.mode==='edit' && options?.readOnly!==true;
    target.classList.toggle('hr-host-interactive',interactive);
    target.innerHTML=renderSheet(model,interactive);
    bind(target);
    return true;
  }

  function printHtml(dateFilter) {
    ensureStyles();
    const api=window.ExamDistributionWorkspace;
    const renderOfficial=() => {
      const model=getModel(dateFilter,false);
      if(!model) return '';
      return renderSheet(Object.assign({},model,{readOnly:true}),false);
    };
    let html='';
    if(api && typeof api.withOfficialRead==='function') {
      const result=api.withOfficialRead(renderOfficial);
      if(result!==false) html=String(result || '');
    } else html=renderOfficial();
    return '<style>' + document.getElementById('exam-hours-report-style').textContent + '</style>' + html;
  }

  function printCurrent() {
    if(window.ExamOfficialPrintCenter?.printOfficial) {
      return window.ExamOfficialPrintCenter.printOfficial('hours');
    }
    if(window.ExamOfficialPrintCenter?.openCenter) {
      window.ExamOfficialPrintCenter.openCenter();
      return false;
    }
    notify('مركز الطباعة غير متاح في هذه النسخة. افتح مركز الطباعة ثم اختر كشف رصد ساعات المراقبة الفعلية.','warning');
    return false;
  }
  function notify(message,tone) {
    if(typeof showToast==='function') showToast(message,tone||'info');
  }

  function bind(root) {
    if(root.dataset.hrEventsBound==='true') return;
    root.dataset.hrEventsBound='true';
    let dragPayload=null,selected=null;
    root.addEventListener('click',async event=>{
      const undo=event.target.closest('[data-hr-undo]');
      if(undo) {
        const ok=getApi()?.undo?.();
        if(ok) mount(root,{readOnly:false});
        return;
      }
      const save=event.target.closest('[data-hr-save]');
      if(save) {
        save.disabled=true;
        try { const ok=await getApi()?.saveDraft?.(); if(ok) mount(root,{readOnly:false}); }
        finally { save.disabled=false; }
        return;
      }
      const approve=event.target.closest('[data-hr-approve]');
      if(approve) {
        const button=document.getElementById('exam-workspace-approve-edit');
        if(button && !button.disabled && !button.classList.contains('hidden')) button.click();
        else notify('احفظ المسودة أولاً، ثم استخدم اعتماد التعديلات المتاح لمدير النظام العام.','warning');
        return;
      }
      if(event.target.closest('[data-hr-print]')) { printCurrent(); return; }
      const card=event.target.closest('[data-hr-drag="assignment"],[data-hr-drag="staged-seat"]');
      if(card) {
        selected=card.dataset.hrDrag==='staged-seat'
          ? {kind:'staged-seat',uid:card.dataset.hrUid,slot:card.dataset.hrSlot,date:card.dataset.hrDate}
          : {kind:'assignment',uid:card.dataset.hrUid,slot:card.dataset.hrSlot,teacherId:card.dataset.hrTeacher,date:card.dataset.hrDate};
        root.querySelectorAll('.hr-duty-card.selected,.hr-staged-seat.selected').forEach(node=>node.classList.remove('selected'));
        card.classList.add('selected');
        return;
      }
      const cell=event.target.closest('[data-hr-drop-teacher]');
      if(cell && selected) {
        const api=getApi();
        const ok=selected.kind==='staged-seat'
          ? api?.assignHeldSeatToTeacher?.(selected.uid,selected.slot,cell.dataset.hrDropTeacher,cell.dataset.hrDropDate)
          : api?.moveSeatToTeacher?.(selected.uid,selected.slot,cell.dataset.hrDropTeacher,cell.dataset.hrDropDate);
        if(ok) {
          refreshRows(root,[selected.teacherId,cell.dataset.hrDropTeacher]);
          selected=null;
        }
      }
    });
    root.addEventListener('keydown',event=>{
      if(event.key!=='Enter'&&event.key!==' ') return;
      const sourceCard=event.target.closest('[data-hr-drag]');
      if(sourceCard) {
        event.preventDefault();
        selected=sourceCard.dataset.hrDrag==='staged-seat'
          ? {kind:'staged-seat',uid:sourceCard.dataset.hrUid,slot:sourceCard.dataset.hrSlot,date:sourceCard.dataset.hrDate}
          : {kind:'assignment',uid:sourceCard.dataset.hrUid,slot:sourceCard.dataset.hrSlot,teacherId:sourceCard.dataset.hrTeacher,date:sourceCard.dataset.hrDate};
        sourceCard.classList.add('selected');
        return;
      }
      const cell=event.target.closest('[data-hr-drop-teacher]');
      if(cell&&selected) {
        event.preventDefault();
        const api=getApi();
        const ok=selected.kind==='staged-seat'
          ? api?.assignHeldSeatToTeacher?.(selected.uid,selected.slot,cell.dataset.hrDropTeacher,cell.dataset.hrDropDate)
          : api?.moveSeatToTeacher?.(selected.uid,selected.slot,cell.dataset.hrDropTeacher,cell.dataset.hrDropDate);
        if(ok) { refreshRows(root,[selected.teacherId,cell.dataset.hrDropTeacher]); selected=null; }
      }
    });
    root.addEventListener('dragstart',event=>{
      const card=event.target.closest('[data-hr-drag]');
      if(!card||!root.classList.contains('hr-host-interactive')) return;
      if(card.dataset.hrDrag==='assignment') dragPayload={
        kind:'assignment',uid:card.dataset.hrUid,slot:card.dataset.hrSlot,
        teacherId:card.dataset.hrTeacher,date:card.dataset.hrDate
      };
      else dragPayload={kind:'staged-seat',uid:card.dataset.hrUid,slot:card.dataset.hrSlot,date:card.dataset.hrDate};
      try { event.dataTransfer.setData('application/json',JSON.stringify(dragPayload)); event.dataTransfer.effectAllowed='move'; }
      catch (_) {}
    });
    root.addEventListener('dragover',event=>{
      const cell=event.target.closest('[data-hr-drop-teacher]');
      const staging=event.target.closest('[data-hr-staging]');
      if(!dragPayload||(!cell&&!staging)) return;
      event.preventDefault();
      (cell||staging).classList.add('drag-over');
    });
    root.addEventListener('dragleave',event=>{
      const target=event.target.closest('[data-hr-drop-teacher],[data-hr-staging]');
      if(target&&!target.contains(event.relatedTarget)) target.classList.remove('drag-over');
    });
    root.addEventListener('drop',event=>{
      const cell=event.target.closest('[data-hr-drop-teacher]');
      const staging=event.target.closest('[data-hr-staging]');
      if(!dragPayload||(!cell&&!staging)) return;
      event.preventDefault();
      (cell||staging).classList.remove('drag-over');
      let ok=false;
      const api=getApi();
      if(staging && dragPayload.kind==='assignment') {
        ok=api?.sendSeatToStorage?.(dragPayload.uid,dragPayload.slot);
        if(ok) refreshRows(root,[dragPayload.teacherId]);
      } else if(cell && dragPayload.kind==='assignment') {
        ok=api?.moveSeatToTeacher?.(dragPayload.uid,dragPayload.slot,cell.dataset.hrDropTeacher,cell.dataset.hrDropDate);
        if(ok) refreshRows(root,[dragPayload.teacherId,cell.dataset.hrDropTeacher]);
      } else if(cell && dragPayload.kind==='staged-seat') {
        ok=api?.assignHeldSeatToTeacher?.(dragPayload.uid,dragPayload.slot,cell.dataset.hrDropTeacher,cell.dataset.hrDropDate);
        if(ok) refreshRows(root,[cell.dataset.hrDropTeacher]);
      }
      dragPayload=null;
    });
    root.addEventListener('dragend',()=>{
      dragPayload=null;
      root.querySelectorAll('.drag-over').forEach(node=>node.classList.remove('drag-over'));
    });
  }

  window.ExamHoursReport = {
    mount,
    renderPrintHtml:printHtml,
    print:printCurrent,
    getModel:(dates)=>getModel(dates,true),
    buildProjection,
    version:'1.0.0'
  };
})();