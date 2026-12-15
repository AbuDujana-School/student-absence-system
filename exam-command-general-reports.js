(function (root) {
  'use strict';

  var INCLUDED_STAGES = ['grade9', 'grade10', 'grade11'];
  var GRADE_NUMBERS = { grade9: '9', grade10: '10', grade11: '11' };
  var GRADE_LABELS = { grade9: 'الصف التاسع', grade10: 'الصف العاشر', grade11: 'الصف الحادي عشر' };
  var GRADE_COLORS = { grade9: '#0D9488', grade10: '#2563EB', grade11: '#7C3AED' };
  var GRID_38 = '18px 86px repeat(9, minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 0.38fr))';
  var GRID_10 = '50px repeat(9, minmax(0, 1fr))';
  var AR_COLLATOR = typeof Intl !== 'undefined' && Intl.Collator
    ? new Intl.Collator('ar', { sensitivity: 'base', numeric: false }) : null;

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }

  function normalizeDate(value) {
    return String(value || '').slice(0, 10).replace(/-/g, '/');
  }

  function normalizeNameKey(value) {
    return String(value || '').trim().replace(/\s+/g, ' ')
      .replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/[\u064B-\u065F\u0670]/g, '');
  }

  function formatTeacherName(value) {
    var parts = String(value || '').trim().split(/\s+/).filter(Boolean)
      .filter(function (part) { return part !== 'بن' && part !== 'ابن'; });
    if (parts.length > 3) {
      var compoundAbd = parts[1] === 'عبد' &&
        ['الله', 'الرحمن', 'العزيز', 'الكريم', 'اللطيف', 'الرزاق', 'الملك', 'الجبار', 'السلام', 'الحميد', 'القادر']
          .indexOf(parts[2]) !== -1;
      var compoundFamily = parts[parts.length - 2] === 'آل';
      if (compoundAbd) parts = [parts[0], parts[1], parts[2], parts[parts.length - 1]];
      else if (compoundFamily) parts = [parts[0], parts[1], 'آل', parts[parts.length - 1]];
      else parts = [parts[0], parts[1], parts[parts.length - 1]];
    }
    return parts.join(' ');
  }

  function formatTeacherNameLines(value) {
    var parts = formatTeacherName(value).split(/\s+/).filter(Boolean);
    if (parts.length <= 1) return [parts.join(' '), ''];
    var familyLength = parts.length > 2 && parts[parts.length - 2] === 'آل' ? 2 : 1;
    return [
      parts.slice(0, -familyLength).join(' '),
      parts.slice(-familyLength).join(' ')
    ];
  }

  function shortSubject(value) {
    var text = String(value || '').trim();
    var checks = [
      [/رياضيات/, 'رياضيات'],
      [/إنجليز|انجليز/, 'إنجليزي'],
      [/عربي|لغة عربية/, 'عربي'],
      [/إسلام|اسلام|حضارة إسلامية/, 'إسلامية'],
      [/جغراف/, 'جغرافيا'],
      [/تاريخ/, 'تاريخ'],
      [/وطني|هذا وطني/, 'وطني'],
      [/دراسات اجتماعية|دراسات/, 'دراسات'],
      [/أحياء|احياء/, 'أحياء'],
      [/كيمياء|كيميا/, 'كيمياء'],
      [/فيزياء|فيزيا/, 'فيزياء'],
      [/تقنية|حاسوب/, 'تقنية'],
      [/فنون/, 'فنون'],
      [/رياضة/, 'رياضة'],
      [/مهارات حياتية|مهارات/, 'مهارات']
    ];
    for (var i = 0; i < checks.length; i++) {
      if (checks[i][0].test(text)) return checks[i][1];
    }
    return text || '—';
  }

  function shortSubjects(committee) {
    var values = Array.isArray(committee && committee.subjKeys) && committee.subjKeys.length
      ? committee.subjKeys : [committee && committee.subject];
    var aliases = [];
    values.forEach(function (subject) {
      var alias = shortSubject(subject);
      if (alias && alias !== '—' && aliases.indexOf(alias) === -1) aliases.push(alias);
    });
    return aliases.join(' / ') || shortSubject(committee && committee.subject);
  }

  function classCode(stageId, committeeNum, stages) {
    var stage = (stages || []).find(function (item) { return item.id === stageId; });
    var numbers = stage && Array.isArray(stage.committeeNumbers) ? stage.committeeNumbers : [];
    var section = numbers.indexOf(committeeNum);
    if (section < 0) section = numbers.indexOf(Number(committeeNum));
    if (section < 0) return GRADE_NUMBERS[stageId] ? GRADE_NUMBERS[stageId] + '/' + String(committeeNum) : String(committeeNum);
    return GRADE_NUMBERS[stageId] + '/' + String(section + 1);
  }

  function stageIdFromLabel(value) {
    var label = String(value || '');
    if (label === 'grade9') return 'grade9';
    if (label === 'grade10') return 'grade10';
    if (label === 'grade11') return 'grade11';
    if (label === 'grade12') return 'grade12';
    if (/تاسع|التاسع/.test(label)) return 'grade9';
    if (/عاشر|العاشر/.test(label)) return 'grade10';
    if (/حادي عشر|الحادي عشر/.test(label)) return 'grade11';
    if (/ثاني عشر|الثاني عشر/.test(label)) return 'grade12';
    return '';
  }

  function periodKey(record) {
    var periodId = String(record && (record.periodId || record.periodNumber || record.period) || '').trim();
    if (!periodId) {
      var startMin = Number(record && record.startMin);
      periodId = Number.isFinite(startMin) ? 'start-' + startMin : 'start-' + String(record && record.start || 'unknown');
    }
    return normalizeDate(record && record.date) + '|' + periodId;
  }

  function personFromRecord(record, byId, byName, duplicates) {
    if (!record) return null;
    var id = record.id == null ? '' : String(record.id);
    if (id && byId.has(id)) return byId.get(id);
    var key = normalizeNameKey(record.name);
    if (key && byName.has(key) && !duplicates.has(key)) return byName.get(key);
    return null;
  }

  function makeDays(config) {
    var dates = config && Array.isArray(config.dates) ? config.dates : [];
    var labels = config && config.labels ? config.labels : {};
    return dates.map(function (date) {
      var key = normalizeDate(date);
      var day = String(labels[key] || labels[date] || '').trim().split(/\s+/)[0];
      if (!day) {
        var dateObject = new Date(key.replace(/\//g, '-') + 'T12:00:00Z');
        day = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'][dateObject.getUTCDay()];
      }
      var parts = key.split('/');
      var displayDate = parts.length === 3 ? parts[2] + '/' + parts[1] : key;
      return { key: key, label: day + ' ' + displayDate, dayName: day, dateLabel: displayDate };
    });
  }

  function buildReportModel(sourceState, activeCommittees, config) {
    var state = sourceState || {};
    var stages = Array.isArray(state.examStages) ? state.examStages : [];
    var days = makeDays(config);
    var allowedDates = new Set(days.map(function (day) { return day.key; }));
    var rawTeachers = []
      .concat(state.teachers && Array.isArray(state.teachers.omani) ? state.teachers.omani : [])
      .concat(state.teachers && Array.isArray(state.teachers.expat) ? state.teachers.expat : []);
    var teachers = [];
    var byId = new Map();
    var byName = new Map();
    var duplicates = new Set();

    rawTeachers.forEach(function (teacher) {
      if (!teacher || !String(teacher.name || '').trim()) return;
      var id = teacher.id == null ? '' : String(teacher.id);
      var nameKey = normalizeNameKey(teacher.name);
      var key = id ? 'id:' + id : 'name:' + nameKey;
      if (teachers.some(function (item) { return item.key === key; })) return;
      var person = {
        key: key,
        id: id,
        name: String(teacher.name).trim(),
        displayName: formatTeacherName(teacher.name),
        displayLines: formatTeacherNameLines(teacher.name),
        source: teacher,
        duties: Object.create(null),
        reserveDates: new Set()
      };
      teachers.push(person);
      if (id) byId.set(id, person);
      if (nameKey) {
        if (byName.has(nameKey)) duplicates.add(nameKey);
        else byName.set(nameKey, person);
      }
    });

    var savedByUid = new Map((Array.isArray(state.assignments) ? state.assignments : [])
      .map(function (item) { return [String(item && item.uid || ''), item]; }));
    var allScheduled = (Array.isArray(activeCommittees) ? activeCommittees : []);
    var scoped = allScheduled.filter(function (item) {
      var stageId = item.stageId || stageIdFromLabel(item.grade);
      return INCLUDED_STAGES.indexOf(stageId) !== -1 && allowedDates.has(normalizeDate(item.date));
    }).map(function (item) {
      var saved = savedByUid.get(String(item.uid || ''));
      var resolvedStageId = item.stageId || stageIdFromLabel(item.grade);
      var first = saved && saved.inv1 ? Object.assign({}, saved.inv1) : null;
      var second = saved && saved.inv2 ? Object.assign({}, saved.inv2) : null;
      return Object.assign({}, item, {
        stageId: resolvedStageId,
        date: normalizeDate(item.date),
        inv1: first,
        inv2: second,
        inv1Person: personFromRecord(first, byId, byName, duplicates),
        inv2Person: personFromRecord(second, byId, byName, duplicates)
      });
    });

    var unmatched = [];
    scoped.forEach(function (committee) {
      [committee.inv1, committee.inv2].forEach(function (record) {
        if (record && record.externalManual !== true && !personFromRecord(record, byId, byName, duplicates)) {
          unmatched.push(String(record.name || record.id || 'مراقب غير معروف'));
        }
      });
      [committee.inv1Person, committee.inv2Person].forEach(function (person, index) {
        if (!person) return;
        var roleRecord = index === 0 ? committee.inv1 : committee.inv2;
        var key = committee.date + '|' + committee.stageId;
        if (!person.duties[key]) person.duties[key] = [];
        person.duties[key].push({
          subject: shortSubjects(committee),
          classCode: classCode(committee.stageId, committee.committeeNum, stages),
          startMin: Number(committee.startMin) || 0,
          uid: String(committee.uid || '')
        });
      });
    });

    var plan = state.standbyPlan && state.standbyPlan.byPeriod
      ? state.standbyPlan.byPeriod
      : (state.standbyByPeriod || {});
    var standbyByDate = Object.create(null);
    Object.keys(plan).forEach(function (key) {
      var period = plan[key];
      if (!period || !Array.isArray(period.teachers)) return;
      var date = normalizeDate(period.date || String(key).split('|')[0]);
      if (!allowedDates.has(date)) return;
      var periodStages = Array.isArray(period.stageIds) ? period.stageIds.map(stageIdFromLabel).filter(Boolean) : [];
      var included = periodStages.filter(function (id) { return INCLUDED_STAGES.indexOf(id) !== -1; });
      if (!included.length) return;
      var sharedWithGrade12 = periodStages.indexOf('grade12') !== -1;
      var periodView = {
        key: String(key),
        date: date,
        label: String(period.label || 'الفترة'),
        sharedWithGrade12: sharedWithGrade12,
        teachers: []
      };
      if (!sharedWithGrade12) {
        period.teachers.forEach(function (record) {
          var person = personFromRecord(record, byId, byName, duplicates);
          if (!person) {
            unmatched.push(String(record && (record.name || record.id) || 'معلم احتياط غير معروف'));
            return;
          }
          person.reserveDates.add(date);
          periodView.teachers.push(person);
        });
      }
      periodView.teachers = periodView.teachers.filter(function (person, index, list) {
        return list.findIndex(function (item) { return item.key === person.key; }) === index;
      });
      if (!standbyByDate[date]) standbyByDate[date] = [];
      standbyByDate[date].push(periodView);
    });

    teachers.sort(function (a, b) {
      var first = AR_COLLATOR ? AR_COLLATOR.compare(a.displayName, b.displayName) : a.displayName.localeCompare(b.displayName);
      return first || a.name.localeCompare(b.name);
    });
    Object.keys(standbyByDate).forEach(function (date) {
      standbyByDate[date].sort(function (a, b) { return a.label.localeCompare(b.label, 'ar'); });
    });

    return {
      days: days,
      stages: stages,
      teachers: teachers,
      committees: scoped,
      allCommittees: allScheduled,
      standbyByDate: standbyByDate,
      unmatched: Array.from(new Set(unmatched)),
      gradeDefinitions: INCLUDED_STAGES.map(function (id) {
        var stage = stages.find(function (item) { return item.id === id; }) || { id: id, committeeNumbers: [] };
        return {
          id: id,
          label: GRADE_LABELS[id],
          number: GRADE_NUMBERS[id],
          color: GRADE_COLORS[id],
          committeeNumbers: (Array.isArray(stage.committeeNumbers) ? stage.committeeNumbers : []).slice().sort(function (a, b) { return Number(a) - Number(b); })
        };
      })
    };
  }

  function personName(record) {
    return record && record.displayName ? record.displayName : formatTeacherName(record && record.name);
  }

  function monitorCellHtml(teacher, date, stageId) {
    var duties = teacher.duties[date + '|' + stageId] || [];
    duties.sort(function (a, b) { return a.startMin - b.startMin || a.uid.localeCompare(b.uid); });
    var content = duties.map(function (duty) {
      return '<div class="gmr-duty"><span class="gc-subj-small">' + escapeHtml(duty.subject) +
        '</span><bdi class="cls-code" dir="rtl">' + escapeHtml(duty.classCode) + '</bdi></div>';
    }).join('');
    return duties.length
      ? '<div class="gc is-yellow">' + content + '</div>'
      : '<div class="gc gc-empty" aria-label="لا يوجد تكليف"></div>';
  }

  function monitorHeaderHtml(model) {
    var top = '<div class="gmr-dates-line"><div class="gmr-side-head">#</div><div class="gmr-side-head">اسم المعلم</div>';
    top += model.days.map(function (day) { return '<div class="gmr-day-head"><span>' + escapeHtml(day.dayName) + '</span> <bdi dir="ltr">' + escapeHtml(day.dateLabel) + '</bdi></div>'; }).join('');
    top += '</div>';
    var sub = '<div class="gmr-subhead-line"><div class="gmr-sub-side"></div><div class="gmr-sub-side"></div>';
    model.days.forEach(function () {
      sub += '<div class="gmr-subhead g9">9</div><div class="gmr-subhead g10">10</div>' +
        '<div class="gmr-subhead g11">11</div><div class="gmr-subhead reserve">ح</div>';
    });
    return top + sub + '</div>';
  }

  function monitorRowsHtml(model, teacherList, pageIndex) {
    return teacherList.map(function (teacher, localIndex) {
      var globalIndex = pageIndex * 10 + localIndex + 1;
      var html = '<div class="gmr-row"><div class="gmr-seq">' + globalIndex + '</div>' +
        '<div class="gmr-name" title="' + escapeHtml(teacher.name) + '"><span>' + escapeHtml(teacher.displayLines[0]) + '</span><span>' + escapeHtml(teacher.displayLines[1]) + '</span></div>';
      model.days.forEach(function (day) {
        html += monitorCellHtml(teacher, day.key, 'grade9') +
          monitorCellHtml(teacher, day.key, 'grade10') +
          monitorCellHtml(teacher, day.key, 'grade11');
        html += teacher.reserveDates.has(day.key)
          ? '<div class="gc is-gray"><span>احتياط</span></div>'
          : '<div class="gc gc-empty reserve-empty"></div>';
      });
      return html + '</div>';
    }).join('');
  }

  function monitorPagesHtml(model) {
    var pages = [];
    for (var i = 0; i < model.teachers.length; i += 10) pages.push(model.teachers.slice(i, i + 10));
    if (!pages.length) pages.push([]);
    return pages.map(function (teacherList, index) {
      var header = '<header class="gmr-title"><div><strong>التقرير العام للمراقبين</strong>' +
        '<span>مدرسة أبو دجانة الأنصاري للبنين • الفترة 20/12 – 30/12/2026</span></div>' +
        '<b>' + model.teachers.length + ' معلماً • الصفحة ' + (index + 1) + '</b></header>';
      var tableHead = '<div class="gmr-header">' + monitorHeaderHtml(model) + '</div>';
      var rows = monitorRowsHtml(model, teacherList, index);
      var empty = teacherList.length ? '' : '<div class="gmr-empty">لا توجد أسماء معلمين في دليل الكنترول.</div>';
      var footer = '<footer class="gmr-footer"><span>مدرسة أبو دجانة الأنصاري</span><span>صفحة ' +
        (index + 1) + ' من ' + pages.length + '</span></footer>';
      return '<section class="gmr-page">' + header + tableHead + '<div class="gmr-rows">' +
        rows + empty + '</div>' + footer + '</section>';
    }).join('');
  }

  function committeeCellHtml(model, gradeId, committeeNum, date) {
    var records = model.committees.filter(function (item) {
      return item.stageId === gradeId && Number(item.committeeNum) === Number(committeeNum) && item.date === date;
    }).sort(function (a, b) { return (Number(a.startMin) || 0) - (Number(b.startMin) || 0) || String(a.uid).localeCompare(String(b.uid)); });
    if (!records.length) return '<div class="cc-cell cc-empty">—</div>';
    var html = records.map(function (record) {
      var first = personName(record.inv1Person) || formatTeacherName(record.inv1 && record.inv1.name) || '—';
      var second = Number(record.requiredMonitorCount || getRequiredMonitorCount(record)) === 1
        ? 'غير مطلوب'
        : (record.inv2 ? (personName(record.inv2Person) || formatTeacherName(record.inv2.name) || '—') : 'غير مستكمل');
      return '<div class="cc-exam"><span class="subj-pill">' + escapeHtml(shortSubjects(record)) +
        '</span><div class="cc-observer"><b>1</b><span class="inv-name">' + escapeHtml(first) + '</span></div>' +
        '<div class="cc-observer"><b>2</b><span class="inv-name">' + escapeHtml(second) + '</span></div></div>';
    }).join('');
    return '<div class="cc-cell">' + html + '</div>';
  }

  function standbyCellHtml(model, date) {
    var periods = model.standbyByDate[date] || [];
    if (!periods.length) return '<div class="cc-cell cc-standby-cell"><span class="sb-empty">لا يوجد احتياط مسجل</span></div>';
    var html = periods.map(function (period) {
      if (period.sharedWithGrade12) {
        return '<div class="sb-period"><strong>' + escapeHtml(period.label) +
          '</strong><div class="sb-empty">احتياط فترة مشتركة بين مراحل متعددة؛ لا تُدرج في هذا التقرير.</div></div>';
      }
      var names = period.teachers.map(function (teacher) {
        return '<span class="sb-name">' + escapeHtml(personName(teacher)) + '</span>';
      }).join('، ');
      return '<div class="sb-period"><strong>' + escapeHtml(period.label) + '</strong><div>' + names + '</div></div>';
    }).join('');
    return '<div class="cc-cell cc-standby-cell">' + html + '</div>';
  }

  function committeePageHtml(model, grade, pageIndex) {
    var stage = model.gradeDefinitions.find(function (item) { return item.id === grade.id; }) || grade;
    var committeeRowHeight = stage.committeeNumbers.length >= 8 ? '17mm'
      : (stage.committeeNumbers.length === 7 ? '18mm' : '20mm');
    var heading = '<header class="cc-title" style="--grade-accent:' + stage.color + '">' +
      '<div><strong>التقرير العام للجان — ' + escapeHtml(stage.label) + '</strong>' +
      '<span>مدرسة أبو دجانة الأنصاري للبنين • الفترة 20/12 – 30/12/2026</span></div>' +
      '<b>عدد الشعب: ' + stage.committeeNumbers.length + '</b></header>';
    var head = '<div class="cc-grid cc-grid-head" style="--grade-accent:' + stage.color + '">' +
      '<div class="cc-head-committee">اللجنة</div>' +
      model.days.map(function (day) { return '<div class="cc-day-head"><span>' + escapeHtml(day.dayName) + '</span> <bdi dir="ltr">' + escapeHtml(day.dateLabel) + '</bdi></div>'; }).join('') +
      '</div>';
    var rows = stage.committeeNumbers.map(function (number) {
      var code = classCode(stage.id, number, model.stages);
      var html = '<div class="cc-grid cc-row-grid" style="--grade-accent:' + stage.color + '">' +
        '<div class="cc-class-code"><bdi dir="rtl">' + escapeHtml(code) + '</bdi></div>';
      model.days.forEach(function (day) { html += committeeCellHtml(model, stage.id, number, day.key); });
      return html + '</div>';
    }).join('');
    var standby = '<div class="cc-grid cc-row-grid cc-standby-row" style="--grade-accent:' + stage.color + '">' +
      '<div class="cc-class-code cc-standby-title">الاحتياط اليومي</div>' +
      model.days.map(function (day) { return standbyCellHtml(model, day.key); }).join('') + '</div>';
    var footer = '<footer class="gmr-footer"><span>مدرسة أبو دجانة الأنصاري</span><span>صفحة ' +
      (pageIndex + 1) + ' من 3</span></footer>';
    return '<section class="cc-page" style="--grade-accent:' + stage.color +
      ';--committee-row-height:' + committeeRowHeight + '">' + heading + head + '<div class="cc-rows">' + rows +
      '</div>' + standby + footer + '</section>';
  }

  function committeeReportHtml(model) {
    return model.gradeDefinitions.map(function (grade, index) {
      return committeePageHtml(model, grade, index);
    }).join('');
  }

  function reportStyles() {
    return [
      '@media print{@page{size:A4 landscape;margin:3mm 3mm 8mm;}',
      'html,body{background:#fff!important;color:#0f172a!important;font-family:"Noto Sans Arabic",Tahoma,Arial,sans-serif!important;}',
      '#print-area{display:block!important;padding:0!important;margin:0!important;background:#fff!important;color:#0f172a!important;font-family:"Noto Sans Arabic",Tahoma,Arial,sans-serif!important;}',
      '#print-area .gmr-page,#print-area .cc-page{width:100%;height:199mm;min-height:199mm;max-height:199mm;box-sizing:border-box;position:relative;overflow:hidden;padding:0 0 7mm;margin:0;direction:rtl;background:#fff;color:#0f172a;break-after:page;page-break-after:always;}',
      '#print-area .gmr-page:last-child,#print-area .cc-page:last-child{break-after:auto;page-break-after:auto;}',
      '#print-area .gmr-title,#print-area .cc-title{height:13mm;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #0f172a;margin:0 0 2mm;padding:0 1mm 1.5mm;font-weight:800;}',
      '#print-area .gmr-title strong,#print-area .cc-title strong{display:block;font-size:14pt;font-weight:900;color:#0f172a;}',
      '#print-area .gmr-title span,#print-area .cc-title span{display:block;font-size:8pt;color:#475569;margin-top:1mm;font-weight:700;}',
      '#print-area .gmr-title>b,#print-area .cc-title>b{font-size:8.5pt;color:#334155;white-space:nowrap;}',
      '#print-area .gmr-header{margin-bottom:1mm;}',
      '#print-area .gmr-dates-line{display:grid;grid-template-columns:18px 86px repeat(9,minmax(0,3.38fr));direction:rtl;height:8mm;}',
      '#print-area .gmr-side-head{display:flex;align-items:center;justify-content:center;background:#e2e8f0;border:1px solid #64748b;font-size:8pt;font-weight:900;}',
      '#print-area .gmr-day-head{display:flex;align-items:center;justify-content:center;gap:2px;direction:rtl;background:#e2e8f0;border:1px solid #64748b;font-size:8pt;font-weight:900;white-space:nowrap;}#print-area .gmr-day-head bdi,#print-area .cc-day-head bdi{direction:ltr;unicode-bidi:isolate;display:inline-block;}',
      '#print-area .gmr-subhead-line,#print-area .gmr-row{display:grid;grid-template-columns:' + GRID_38 + ';direction:rtl;}',
      '#print-area .gmr-subhead-line{height:7mm;}',
      '#print-area .gmr-sub-side{border:1px solid #64748b;background:#f8fafc;}',
      '#print-area .gmr-subhead{display:flex;align-items:center;justify-content:center;border:1px solid #64748b;font-size:8pt;font-weight:900;}',
      '#print-area .gmr-subhead.g9{background:#ccfbf1;color:#115e59;}#print-area .gmr-subhead.g10{background:#dbeafe;color:#1e40af;}#print-area .gmr-subhead.g11{background:#ede9fe;color:#5b21b6;}#print-area .gmr-subhead.reserve{background:#cbd5e1;color:#334155;}',
      '#print-area .gmr-row{min-height:14.4mm;max-height:14.4mm;break-inside:avoid;page-break-inside:avoid;}',
      '#print-area .gmr-seq,#print-area .gmr-name{display:flex;align-items:center;justify-content:center;border:1px solid #64748b;background:#f8fafc;min-width:0;overflow:hidden;}',
      '#print-area .gmr-seq{font-size:8pt;font-weight:900;white-space:nowrap;}#print-area .gmr-name{display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:8.5pt;font-weight:800;line-height:1.15;text-align:center;white-space:normal;padding:1px;overflow-wrap:anywhere;}#print-area .gmr-name span{display:block;white-space:nowrap;max-width:100%;}',
      '#print-area .gc{border:1px solid #94a3b8;min-width:0;min-height:14.4mm;max-height:14.4mm;box-sizing:border-box;padding:2px 0;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;text-align:center;}',
      '#print-area .gc.is-yellow{background:#FEF08A;border-color:#CA8A04;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#print-area .gc-subj-small{display:inline-block;max-width:none;font-size:9pt;font-weight:800;line-height:1.1;white-space:nowrap;transform:scaleX(.60);transform-origin:center;}',
      '#print-area .cls-code{display:inline-block;font-size:9.5pt;font-weight:800;color:#1E3A8A;direction:rtl;unicode-bidi:isolate;white-space:nowrap;transform:scaleX(.88);transform-origin:center;}',
      '#print-area .gc.is-gray{background:#CBD5E1;border-color:#475569;color:#334155;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#print-area .gc.is-gray>span{writing-mode:vertical-rl;font-size:9pt;font-weight:800;line-height:1;transform:scaleY(.84);transform-origin:center;}',
      '#print-area .gc-empty{background:#fff;}#print-area .reserve-empty{background:#f8fafc;}',
      '#print-area .gmr-duty{display:flex;flex-direction:column;align-items:center;justify-content:center;max-width:100%;line-height:1.1;}',
      '#print-area .gmr-footer{position:absolute;bottom:0;left:0;right:0;height:5mm;display:flex;align-items:center;justify-content:space-between;direction:ltr;border-top:1px solid #94a3b8;padding:0 1mm;font-size:8pt;font-weight:800;color:#334155;}',
      '#print-area .gmr-empty{padding:12mm;text-align:center;font-weight:800;}',
      '#print-area .cc-title{border-bottom-color:var(--grade-accent);}',
      '#print-area .cc-grid{display:grid;grid-template-columns:' + GRID_10 + ';direction:rtl;width:100%;}',
      '#print-area .cc-grid-head{height:9mm;}',
      '#print-area .cc-head-committee,#print-area .cc-day-head{display:flex;align-items:center;justify-content:center;gap:2px;direction:rtl;border:1px solid #64748b;background:#e2e8f0;font-size:8pt;font-weight:900;text-align:center;white-space:nowrap;}',
      '#print-area .cc-class-code{display:flex;align-items:center;justify-content:center;border:1px solid var(--grade-accent);background:color-mix(in srgb,var(--grade-accent) 13%,white);font-size:10pt;font-weight:900;direction:rtl;unicode-bidi:isolate;}',
      '#print-area .cc-row-grid{min-height:var(--committee-row-height,17mm);max-height:var(--committee-row-height,17mm);break-inside:avoid;page-break-inside:avoid;}',
      '#print-area .cc-cell{box-sizing:border-box;min-width:0;min-height:var(--committee-row-height,17mm);max-height:var(--committee-row-height,17mm);border:1px solid #94a3b8;padding:3px 3px;overflow:hidden;display:flex;flex-direction:column;justify-content:center;gap:1px;text-align:right;}',
      '#print-area .cc-empty{align-items:center;justify-content:center;color:#94a3b8;font-size:10pt;}',
      '#print-area .cc-exam{border-bottom:1px dotted #94a3b8;padding:0 0 1px;margin:0 0 1px;}#print-area .cc-exam:last-child{border-bottom:0;margin-bottom:0;}',
      '#print-area .subj-pill{display:inline-block;max-width:100%;border-radius:99px;background:color-mix(in srgb,var(--grade-accent) 14%,white);border:1px solid var(--grade-accent);color:#0f172a;padding:0 5px;font-size:8.5pt;font-weight:900;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:clip;}',
      '#print-area .cc-observer{display:flex;align-items:center;gap:3px;min-width:0;line-height:1.18;white-space:nowrap;}',
      '#print-area .cc-observer>b{flex:0 0 10px;font-size:8pt;color:#475569;}',
      '#print-area .inv-name{display:inline-block;min-width:0;font-size:9.5pt;font-weight:700;white-space:nowrap;transform:scaleX(.66);transform-origin:right center;}',
      '#print-area .cc-standby-row{min-height:23mm;max-height:23mm;margin-top:1mm;}',
      '#print-area .cc-standby-title{background:#F1F5F9;border-color:#CBD5E1;font-size:9pt;color:#334155;}',
      '#print-area .cc-standby-cell{min-height:23mm;max-height:23mm;background:#F1F5F9;border-color:#CBD5E1;justify-content:center;}',
      '#print-area .sb-period{border-bottom:1px dotted #94a3b8;padding:1px 0;}#print-area .sb-period:last-child{border-bottom:0;}',
      '#print-area .sb-period>strong{display:block;font-size:7pt;color:#475569;white-space:nowrap;}',
      '#print-area .sb-name{display:inline-block;font-size:9.5pt;font-weight:700;white-space:nowrap;transform:scaleX(.74);transform-origin:right center;margin-left:3px;}',
      '#print-area .sb-period em{font-size:6.5pt;color:#475569;font-style:normal;font-weight:800;}',
      '#print-area .sb-empty{font-size:7.5pt;color:#94a3b8;}',
      '*,*::before,*::after{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}}',
      '@media screen{#print-area .gmr-page,#print-area .cc-page{background:#fff;color:#0f172a;font-family:"Noto Sans Arabic",Tahoma,Arial,sans-serif;}}'
    ].join('');
  }

  function collectExportWarnings(model, sourceState) {
    var errors = [];
    var state = sourceState || {};
    if (state.isDemoMode === true) errors.push('البيانات الحالية في الوضع التجريبي؛ لا يمكن إصدار تقرير رسمي منها.');
    if (state.distributionDirty === true) errors.push('توجد تعديلات غير معتمدة على التوزيع. احفظ التوزيع واعتمده أولاً.');
    if (!Array.isArray(state.assignments)) errors.push('لا يوجد توزيع محفوظ للمراقبين.');
    if (!model.teachers.length) errors.push('دليل المعلمين فارغ؛ لا يمكن إصدار التقرير العام.');
    if (!model.committees.length) errors.push('لا توجد لجان فعلية للصفوف 9–11 ضمن الفترة المحددة.');
    model.committees.forEach(function (committee) {
      if (!committee.inv1) errors.push('اللجنة ' + (committee.committeeLabel || committee.uid) + ' يوم ' + committee.date + ' لا تحتوي مراقباً أول.');
      if (committee.inv1 && committee.inv2) {
        var firstId = String(committee.inv1.id || normalizeNameKey(committee.inv1.name));
        var secondId = String(committee.inv2.id || normalizeNameKey(committee.inv2.name));
        if (firstId && firstId === secondId) errors.push('المراقب مكرر في ' + (committee.committeeLabel || committee.uid) + ' يوم ' + committee.date + '.');
      }
      if ((committee.inv1 && !committee.inv1Person && committee.inv1.externalManual !== true) ||
          (committee.inv2 && !committee.inv2Person && committee.inv2.externalManual !== true)) {
        errors.push('يوجد مراقب في ' + (committee.committeeLabel || committee.uid) + ' غير مرتبط بدليل المعلمين أو غير معرّف كتكلّيف خارجي.');
      }
    });
    if (model.unmatched.length) errors.push('توجد أسماء تكليف أو احتياط غير مطابقة لدليل المعلمين: ' + model.unmatched.slice(0, 3).join('، '));
    Object.keys(model.standbyByDate).forEach(function (date) {
      (model.standbyByDate[date] || []).forEach(function (period) {
        (period.teachers || []).forEach(function (teacher) {
          var hasMonitorDuty = Object.keys(teacher.duties).some(function (key) {
            return key.indexOf(date + '|') === 0;
          });
          if (hasMonitorDuty) {
            errors.push('المعلم ' + teacher.displayName + ' مُسجل مراقباً واحتياطياً في اليوم نفسه ' + date + '.');
          }
        });
      });
    });
    try {
      if (typeof ConstraintValidator !== 'undefined' && model.committees.length) {
        var validation = ConstraintValidator.validateSchedule(model.committees, state.releaseMap || {});
        if (!validation.ok) errors.push((validation.violations || []).slice(0, 3).join('؛ ') || 'لم يجتز التوزيع التحقق المستقل.');
      }
    } catch (error) {
      errors.push('تعذر إكمال التحقق المستقل قبل الطباعة: ' + error.message);
    }
    var pendingCloud =
      (typeof examCloudPendingPayload !== 'undefined' && !!examCloudPendingPayload) ||
      (typeof examCloudSaving !== 'undefined' && !!examCloudSaving) ||
      (typeof examCloudConflict !== 'undefined' && !!examCloudConflict) ||
      (typeof examCloudLastError !== 'undefined' && !!examCloudLastError);
    if (pendingCloud) errors.push('لم يكتمل حفظ آخر نسخة في السحابة؛ أعد المحاولة بعد تأكيد المزامنة.');
    return Array.from(new Set(errors));
  }

  function crossGrade12Conflicts(model) {
    var errors = [];
    var all = model.allCommittees || [];
    var savedByUid = new Map((Array.isArray(state.assignments) ? state.assignments : [])
      .map(function (item) { return [String(item && item.uid || ''), item]; }));
    var grade12 = all.filter(function (item) {
      return (item.stageId || stageIdFromLabel(item.grade)) === 'grade12' && model.days.some(function (day) { return day.key === normalizeDate(item.date); });
    }).map(function (item) {
      var saved = savedByUid.get(String(item.uid || ''));
      return Object.assign({}, item, {
        stageId: item.stageId || stageIdFromLabel(item.grade),
        inv1: saved && saved.inv1 ? saved.inv1 : null,
        inv2: saved && saved.inv2 ? saved.inv2 : null
      });
    });
    model.committees.forEach(function (committee) {
      [committee.inv1, committee.inv2].forEach(function (observer) {
        if (!observer) return;
        var id = String(observer.id || normalizeNameKey(observer.name));
        grade12.forEach(function (other) {
          if (normalizeDate(committee.date) !== normalizeDate(other.date)) return;
          var overlaps = Number(committee.startMin) < Number(other.endMin) && Number(other.startMin) < Number(committee.endMin);
          if (!overlaps) return;
          [other.inv1, other.inv2].forEach(function (otherObserver) {
            if (!otherObserver) return;
            var otherId = String(otherObserver.id || normalizeNameKey(otherObserver.name));
            if (id && id === otherId) errors.push('تعارض توقيت مع تكليف الصف الثاني عشر للمعلم ' + (observer.name || id) + ' يوم ' + committee.date + '.');
          });
        });
      });
    });
    return Array.from(new Set(errors));
  }

  function notify(message, tone) {
    if (typeof showToast === 'function') showToast(message, tone || 'warning');
    else if (root.console && root.console.warn) root.console.warn(message);
  }

  function injectUI() {
    var modal = document.getElementById('modal-print-center');
    var host = modal && modal.querySelector('.glass-light');
    if (!host || document.getElementById('exam-general-reports-export')) return;
    var section = document.createElement('section');
    section.id = 'exam-general-reports-export';
    section.className = 'space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3';
    section.innerHTML =
      '<div><h3 class="font-black text-slate-900 text-sm">التقريران العامان (الصفوف 9–11)</h3>' +
      '<p class="mt-1 text-[10px] font-semibold text-slate-600">تُنشأ كل نسخة من الجدول والتوزيع ودليل المعلمين والاحتياط المحفوظ لحظة التصدير.</p></div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<button type="button" data-exam-general-export="monitors" class="rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 p-3 text-right text-slate-900">' +
      '<strong class="block text-sm font-black">👥 التقرير العام للمراقبين</strong><span class="mt-1 block text-[10px] font-bold text-slate-600">شبكة 38 عموداً • 10 معلمين في الصفحة</span></button>' +
      '<button type="button" data-exam-general-export="committees" class="rounded-xl border border-teal-300 bg-teal-50 hover:bg-teal-100 p-3 text-right text-slate-900">' +
      '<strong class="block text-sm font-black">🏫 التقرير العام للجان</strong><span class="mt-1 block text-[10px] font-bold text-slate-600">ثلاث صفحات مستقلة • التاسع والعاشر والحادي عشر</span></button></div>';
    host.appendChild(section);
    section.addEventListener('click', function (event) {
      var button = event.target.closest('[data-exam-general-export]');
      if (!button) return;
      createPdf(button.getAttribute('data-exam-general-export'));
    });
  }

  function createPdf(kind) {
    var container = document.getElementById('print-area');
    var pageStyle = document.getElementById('print-page-style');
    if (!container || !pageStyle) {
      notify('تعذر تجهيز مساحة الطباعة في غرفة العمليات.', 'error');
      return false;
    }
    var model;
    try {
      model = buildReportModel(state, getActiveCommittees(), {
        dates: ExamConfig.EXAM_DATES_ORDER,
        labels: ExamConfig.EXAM_DATES_LABELS
      });
    } catch (error) {
      notify('تعذر قراءة بيانات التقرير: ' + error.message, 'error');
      return false;
    }
    var warnings = collectExportWarnings(model, state).concat(crossGrade12Conflicts(model));
    if (warnings.length) {
      notify('تنبيه قبل إصدار التقرير: ' + warnings.slice(0, 3).join('؛ ') +
        ' — سيُصدر التقرير بالبيانات المسجلة فعلياً فقط، دون إضافة مراقبين أو افتراض اكتمال النواقص.', 'warning');
    }
    if (!model.teachers.length && !model.committees.length) {
      notify('لا توجد بيانات فعلية في دليل المعلمين أو اللجان لإنشاء هذا التقرير.', 'warning');
      return false;
    }

    var html = kind === 'committees' ? committeeReportHtml(model) : monitorPagesHtml(model);
    if (!html) {
      notify('لا توجد بيانات فعلية كافية لإنشاء هذا التقرير.', 'warning');
      return false;
    }
    var oldTitle = document.title;
    var oldPageStyle = pageStyle.textContent;
    var reportStyle = document.getElementById('exam-general-pdf-style');
    var createdReportStyle = !reportStyle;
    if (!reportStyle) {
      reportStyle = document.createElement('style');
      reportStyle.id = 'exam-general-pdf-style';
      document.head.appendChild(reportStyle);
    }
    var oldReportStyle = reportStyle.textContent;
    var reportTitle = kind === 'committees' ? 'التقرير العام للجان' : 'التقرير العام للمراقبين';
    document.title = reportTitle + ' - مدرسة أبو دجانة الأنصاري';
    pageStyle.textContent = '@media print{@page{size:A4 landscape;margin:3mm 3mm 8mm;}}';
    reportStyle.textContent = reportStyles();
    container.innerHTML = '<div class="exam-general-pdf-root">' + html + '</div>';
    var restored = false;
    var cleanup = function () {
      if (restored) return;
      restored = true;
      document.title = oldTitle;
      pageStyle.textContent = oldPageStyle;
      if (createdReportStyle) reportStyle.remove();
      else reportStyle.textContent = oldReportStyle;
      container.innerHTML = '';
      root.removeEventListener('afterprint', cleanup);
    };
    root.addEventListener('afterprint', cleanup);
    try {
      root.print();
    } catch (error) {
      cleanup();
      notify('تعذر فتح نافذة حفظ التقرير PDF: ' + error.message, 'error');
      return false;
    }
    root.setTimeout(function () {
      if (document.visibilityState === 'visible') cleanup();
    }, 60000);
    return true;
  }

  root.ExamGeneralReports = {
    buildReportModel: buildReportModel,
    formatTeacherName: formatTeacherName,
    formatTeacherNameLines: formatTeacherNameLines,
    shortSubject: shortSubject,
    classCode: classCode,
    monitorPagesHtml: monitorPagesHtml,
    committeeReportHtml: committeeReportHtml,
    // Preserve the public method name for existing callers; its results are
    // now advisory warnings and are never used to block report creation.
    validateExport: collectExportWarnings,
    collectExportWarnings: collectExportWarnings,
    exportMonitorsPdf: function () { return createPdf('monitors'); },
    exportCommitteesPdf: function () { return createPdf('committees'); },
    includedStages: INCLUDED_STAGES.slice()
  };

  if (root.document) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectUI, { once: true });
    else injectUI();
  }
})(window);
