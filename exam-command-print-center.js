(function (root) {
  'use strict';

  var SCHOOL = 'مدرسة أبو دجانة الأنصاري للبنين (9-12)';
  function termLabel() {
    var subtitle = val(document.getElementById('exam-command-subtitle') && document.getElementById('exam-command-subtitle').textContent);
    var prefix = 'مدرسة أبو دجانة الأنصاري';
    if (subtitle && subtitle.indexOf(prefix) === 0) subtitle = subtitle.slice(prefix.length).replace(/^\s*[•·-]\s*/, '');
    if (!subtitle) {
      var pageText = val(document.body && document.body.innerText);
      var semester = pageText.match(/الفصل الدراسي (الأول|الثاني)/);
      var round = pageText.match(/الدور (الأول|الثاني)/);
      subtitle = [semester ? 'الفصل الدراسي ' + semester[1] : '', round ? 'الدور ' + round[1] : ''].filter(Boolean).join(' • ');
    }
    var dates = uniqueDates(activeRecords());
    if (dates.length) {
      var first = dateParts(dates[0]), last = dateParts(dates[dates.length-1]);
      if (first && last) {
        var academicStart = first.month >= 8 ? first.year : first.year - 1;
        var academicEnd = academicStart + 1;
        subtitle = [subtitle, 'العام الدراسي ' + academicStart + ' / ' + academicEnd + ' م'].filter(Boolean).join(' • ');
      }
    }
    return subtitle || (dates.length ? 'الفترة الفعلية: ' + displayDate(dates[0]) +
      (dates.length > 1 ? ' — ' + displayDate(dates[dates.length-1]) : '') : '');
  }
  var ROOT_ID = 'official-exam-print-root';
  var STYLE_ID = 'official-exam-print-runtime-style';
  var initialized = false;
  var printing = false;

  function val(input) { return String(input == null ? '' : input).trim(); }
  function esc(input) {
    return String(input == null ? '' : input).replace(/[&<>"']/g, function (c) {
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  }
  function dateKey(input) { return val(input).slice(0, 10).replace(/-/g, '/'); }
  function dateParts(input) {
    var p = dateKey(input).split('/');
    if (p.length !== 3 || !p.every(function (x) { return /^\d+$/.test(x); })) return null;
    var y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
    var date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
      ? { year:y, month:m, day:d, date:date } : null;
  }
  function displayDate(input) {
    var p = dateParts(input);
    return p ? String(p.day).padStart(2,'0') + '/' + String(p.month).padStart(2,'0') + '/' + p.year : '';
  }
  function dayName(input, supplied) {
    if (val(supplied)) return val(supplied);
    var p = dateParts(input);
    return p ? ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'][p.date.getUTCDay()] : '';
  }
  function stageId(record) {
    var id = val(record && record.stageId);
    if (id) return id;
    var grade = val(record && record.grade);
    if (/تاسع|التاسع/.test(grade)) return 'grade9';
    if (/عاشر|العاشر/.test(grade)) return 'grade10';
    if (/حادي عشر|الحادي عشر/.test(grade)) return 'grade11';
    if (/ثاني عشر|الثاني عشر/.test(grade)) return 'grade12';
    return '';
  }
  function gradeName(id, record) {
    var stage = (Array.isArray(state.examStages) ? state.examStages : []).find(function (x) { return x.id === id; });
    var label = val(stage && stage.label) || val(record && record.grade);
    return ({ grade9:'التاسع', grade10:'العاشر', grade11:'الحادي عشر', grade12:'الثاني عشر' })[id] || label;
  }
  function classCode(record) {
    try {
      if (typeof examClassCode === 'function') return val(examClassCode(record.grade, record.committeeNum));
    } catch (_) {}
    var id = stageId(record);
    var stage = (state.examStages || []).find(function (x) { return x.id === id; });
    var numbers = stage && Array.isArray(stage.committeeNumbers) ? stage.committeeNumbers : [];
    var index = numbers.map(String).indexOf(String(record.committeeNum));
    var prefix = ({ grade9:'9', grade10:'10', grade11:'11', grade12:'12' })[id];
    return prefix && index >= 0 ? prefix + '/' + (index + 1) : '';
  }
  function activeRecords() {
    if (typeof state === 'undefined' || !state || !Array.isArray(state.examSchedule) ||
        typeof getActiveCommittees !== 'function') return [];
    var records = getActiveCommittees();
    if (!Array.isArray(records)) return [];
    return records.filter(function (x) {
      return x && dateParts(x.date) && stageId(x) && val(x.uid);
    }).map(function (x) {
      return Object.assign({}, x, {
        uid:val(x.uid), date:dateKey(x.date), stageId:stageId(x),
        grade:val(x.grade), subject:val(x.subject), start:val(x.start), end:val(x.end),
        periodId:val(x.periodId || x.periodNumber || x.period), room:val(x.room)
      });
    });
  }
  function recordsFor(date, scope) {
    return activeRecords().filter(function (x) {
      if (x.date !== date) return false;
      return scope === 'core' ? ['grade9','grade10','grade11'].includes(x.stageId)
        : scope === 'grade12' ? x.stageId === 'grade12' : true;
    });
  }
  function uniqueDates(records) {
    return Array.from(new Set((records || []).map(function (x) { return dateKey(x.date); }).filter(Boolean))).sort();
  }
  function teacherRoster(coreOnly) {
    var source = [].concat(state.teachers && state.teachers.omani || [], state.teachers && state.teachers.expat || []);
    var people = new Map();
    source.forEach(function (x, index) {
      if (!x || !val(x.name)) return;
      var id = val(x.id), name = val(x.name).replace(/\s+/g, ' ');
      var key = id ? 'id:' + id : 'name:' + name;
      if (!people.has(key)) people.set(key, { id:id, name:name, key:key, source:x, order:index });
    });
    var result = Array.from(people.values());
    if (coreOnly && typeof getCoreDistributionTeacherRoster === 'function') {
      var allowed = new Set(getCoreDistributionTeacherRoster(result.map(function (x) { return x.source; }))
        .map(function (x) { return val(x.id) || 'name:' + val(x.name).replace(/\\s+/g,' '); }));
      result = result.filter(function (x) { return allowed.has(x.id || 'name:' + x.name); });
    }
    return result;
  }
  function mapsForRoster(coreOnly) {
    var people = teacherRoster(coreOnly), byId = new Map(), byName = new Map(), duplicateNames = new Set();
    people.forEach(function (x) {
      if (x.id) byId.set(x.id, x);
      if (byName.has(x.name)) duplicateNames.add(x.name);
      else byName.set(x.name, x);
    });
    duplicateNames.forEach(function (x) { byName.set(x, null); });
    return { people:people, byId:byId, byName:byName };
  }
  function personKey(person) {
    if (!person) return '';
    return val(person.id) ? 'id:' + val(person.id) : (val(person.name) ? 'name:' + val(person.name).replace(/\s+/g,' ') : '');
  }
  function resolvePerson(record, maps) {
    if (!record) return null;
    var id = val(record.id), name = val(record.name).replace(/\s+/g,' ');
    if (id && maps.byId.has(id)) return maps.byId.get(id);
    if (name && maps.byName.has(name)) return maps.byName.get(name);
    return name ? { id:'', name:name, key:'name:'+name, source:record } : null;
  }
  function assignmentMap() {
    var map = new Map();
    (Array.isArray(state.assignments) ? state.assignments : []).forEach(function (x) {
      if (x && val(x.uid)) map.set(val(x.uid), x);
    });
    return map;
  }
  function resolveSavedPerson(assignment, slot, maps) {
    if (!assignment) return null;
    if (assignment[slot]) return resolvePerson(assignment[slot], maps);
    var id = val(assignment[slot + 'Id']);
    if (id && maps.byId.has(id)) return maps.byId.get(id);
    var name = val(assignment[slot + 'Name']);
    return name ? resolvePerson({ name:name }, maps) : null;
  }
  function normalizedStageIds(period, key, date) {
    var source = Array.isArray(period.stageIds) ? period.stageIds : [];
    var ids = source.map(function (raw) {
      var s = val(raw);
      if (/^(grade9|grade10|grade11|grade12)$/.test(s)) return s;
      if (/تاسع/.test(s)) return 'grade9';
      if (/عاشر/.test(s)) return 'grade10';
      if (/حادي عشر/.test(s)) return 'grade11';
      if (/ثاني عشر/.test(s)) return 'grade12';
      return '';
    }).filter(Boolean);
    if (!ids.length) {
      var periodId = val(period.periodId || period.id || String(key).split('|')[1]);
      ids = Array.from(new Set(activeRecords().filter(function (x) {
        return x.date === date && (!periodId || x.periodId === periodId);
      }).map(function (x) { return x.stageId; })));
    }
    return ids;
  }
  function standbyPeriods(date, scope) {
    var preferred = scope === 'core' && state.coreStandbyPlan && state.coreStandbyPlan.byPeriod
      ? state.coreStandbyPlan.byPeriod : (state.standbyPlan && state.standbyPlan.byPeriod);
    var fallback = scope === 'core' && state.coreStandbyPlan && state.coreStandbyPlan.byPeriod
      ? state.coreStandbyPlan.byPeriod : state.standbyByPeriod;
    var source = preferred && typeof preferred === 'object' && Object.keys(preferred).length
      ? preferred : (fallback || {});
    var periods = [];
    Object.keys(source).forEach(function (key) {
      var period = source[key];
      if (!period || !Array.isArray(period.teachers) || dateKey(period.date || String(key).split('|')[0]) !== date) return;
      var ids = normalizedStageIds(period, key, date);
      var hasCore = ids.some(function (x) { return ['grade9','grade10','grade11'].includes(x); });
      var has12 = ids.includes('grade12');
      // A combined period is never attributed to either reporting scope.
      if (hasCore && has12) return;
      if (scope === 'core' && !hasCore) return;
      if (scope === 'grade12' && !has12) return;
      periods.push({ key:String(key), date:date, periodId:val(period.periodId || period.id || String(key).split('|')[1]),
        label:val(period.label), teachers:period.teachers.slice(), stageIds:ids, source:period });
    });
    return periods.sort(function (x,y) {
      return x.periodId.localeCompare(y.periodId,'en',{numeric:true}) || x.key.localeCompare(y.key);
    });
  }
  function notify(message, tone) {
    if (typeof showToast === 'function') showToast(message, tone || 'warning');
    else if (root.console && root.console.warn) root.console.warn(message);
  }
  function accessGate(kind) {
    if (typeof state === 'undefined' || !state || typeof examCloudAccess === 'undefined' || !examCloudAccess) {
      return { ok:false, message:'لم تكتمل مصادقة الكنترول. افتح قسم الاختبارات بعد تسجيل الدخول.' };
    }
    if (document.body.classList.contains('exam-booting') || document.body.classList.contains('exam-access-denied')) {
      return { ok:false, message:'لا يمكن الطباعة قبل اكتمال التحقق من صلاحية عرض الاختبارات.' };
    }
    if (typeof EXAM_CONTROL_IS_PREVIEW !== 'undefined' && EXAM_CONTROL_IS_PREVIEW) {
      return { ok:false, message:'الطباعة الرسمية غير متاحة من المعاينة المعزولة.' };
    }
    if (state.isDemoMode === true) return { ok:false, message:'البيانات في الوضع التجريبي؛ أوقفنا المستندات الرسمية.' };
    if (kind !== 'timetable') {
      if (examCloudPendingPayload || examCloudSaving || examCloudConflict || examCloudLastError) {
        return { ok:false, message:'توجد تغييرات أو مشكلة مزامنة. أكمل الحفظ السحابي قبل طباعة التكليفات.' };
      }
      if (state.distributionDirty === true) return { ok:false, message:'التوزيع تغيّر بعد آخر اعتماد. أعد التوزيع واعتمده قبل الطباعة.' };
    }
    return { ok:true, message:'' };
  }

  function timetableModel() {
    var records = activeRecords().filter(function (x) { return ['grade9','grade10','grade11'].includes(x.stageId); });
    var groups = new Map();
    records.forEach(function (x) {
      var subject = val(x.subject);
      var key = [x.date,x.stageId,subject,x.start,x.end,x.periodId,x.room].join('|');
      if (!subject) key += '|' + x.uid;
      if (!groups.has(key)) groups.set(key, {
        date:x.date, day:dayName(x.date,x.day), stageId:x.stageId, grade:gradeName(x.stageId,x),
        subject:subject, start:x.start, end:x.end, room:x.room, classes:[], committees:[]
      });
      var group = groups.get(key), code = classCode(x), number = String(x.committeeNum);
      if (code && !group.classes.includes(code)) group.classes.push(code);
      if (number && !group.committees.includes(number)) group.committees.push(number);
    });
    return Array.from(groups.values()).map(function (group) {
      group.classes.sort(function (a,b) { return a.localeCompare(b,'en',{numeric:true}); });
      group.committees.sort(function (a,b) { return Number(a)-Number(b); });
      return group;
    }).sort(function (a,b) {
      return a.date.localeCompare(b.date) ||
        ['grade9','grade10','grade11'].indexOf(a.stageId)-['grade9','grade10','grade11'].indexOf(b.stageId) ||
        a.start.localeCompare(b.start) || a.subject.localeCompare(b.subject,'ar');
    });
  }
  function timetableHtml() {
    var model = timetableModel(), days = uniqueDates(model), pages = [];
    if (!model.length) return '';
    for (var i=0;i<model.length;i+=24) pages.push(model.slice(i,i+24));
    return pages.map(function (rows,page) {
      var body = rows.map(function (x) {
        var classes = x.classes.join('، ');
        var committees = x.committees.map(function (n) { return 'لجنة رقم ' + esc(n); }).join('، ');
        var subject = esc(x.subject);
        if (x.stageId === 'grade11' && x.classes.length) subject += ' (' + esc(classes) + ')';
        return '<tr><td class="op-date">' + esc(x.day) + '<bdi dir="ltr">' + esc(displayDate(x.date)) + '</bdi></td>' +
          '<td>' + esc(x.grade) + '</td><td>' + committees + '</td><td class="op-classes">' + esc(classes) +
          '</td><td class="op-subject">' + subject + (x.room ? '<small>' + esc(x.room) + '</small>' : '') +
          '</td><td class="op-time"><bdi dir="ltr">' + esc(x.start) + '</bdi>' +
          ((x.start || x.end) ? ' - ' : '') + '<bdi dir="ltr">' + esc(x.end) + '</bdi></td></tr>';
      }).join('');
      return '<section class="op-page"><header class="op-header"><div><h1>طباعة جداول الاختبار للجان</h1><strong>' +
        esc(SCHOOL) + '</strong><p>' + esc(termLabel()) + '</p></div><div class="op-meta"><span>أيام الاختبار الفعلية: ' +
        days.length + '</span><span>المواد/المجموعات: ' + model.length + '</span><span>صفحة ' + (page+1) +
        ' من ' + pages.length + '</span></div></header><table class="op-table"><thead><tr><th>اليوم / التاريخ</th>' +
        '<th>الصف</th><th>اللجان</th><th>الشعب</th><th>المادة</th><th>وقت الاختبار (من - إلى)</th></tr></thead>' +
        '<tbody>' + body + '</tbody></table><footer class="op-footer"><span>المصدر: إدارة جدول الاختبارات في النظام</span>' +
        '<span>' + esc(SCHOOL) + '</span></footer></section>';
    }).join('');
  }

  function matrixModel() {
    var records = activeRecords().filter(function (x) { return ['grade9','grade10','grade11'].includes(x.stageId); });
    var maps = mapsForRoster(true), assignments = assignmentMap(), dates = uniqueDates(records);
    var startsByDate = new Map(), duties = new Map();
    records.filter(function (x) { return x.stageId === 'grade11'; }).forEach(function (x) {
      if (!startsByDate.has(x.date)) startsByDate.set(x.date, []);
      var start = Number(x.startMin);
      if (Number.isFinite(start) && !startsByDate.get(x.date).includes(start)) startsByDate.get(x.date).push(start);
    });
    startsByDate.forEach(function (list) { list.sort(function (a,b) { return a-b; }); });
    function add(person, record, mark) {
      var key = personKey(person);
      if (!key) return;
      var dutyKey = key + '|' + record.date;
      if (!duties.has(dutyKey)) duties.set(dutyKey,{grade9:false,grade10:false,grade11:new Set(),standby:false});
      var duty = duties.get(dutyKey);
      if (record.stageId === 'grade9') duty.grade9 = true;
      if (record.stageId === 'grade10') duty.grade10 = true;
      if (record.stageId === 'grade11' && mark) duty.grade11.add(mark);
    }
    records.forEach(function (committee) {
      var saved = assignments.get(committee.uid);
      if (!saved) return;
      ['inv1','inv2'].forEach(function (slot) {
        var person = resolveSavedPerson(saved,slot,maps);
        if (!person) return;
        var mark = '';
        if (committee.stageId === 'grade11') {
          var period = val(committee.periodId || saved.periodId || saved.periodNumber);
          if (period === '1' || period === '2') mark = period;
          else {
            var starts = startsByDate.get(committee.date) || [];
            var pos = starts.indexOf(Number(committee.startMin));
            if (pos === 0 || pos === 1) mark = String(pos+1);
          }
        }
        add(person,committee,mark);
      });
    });
    dates.forEach(function (date) {
      standbyPeriods(date,'core').forEach(function (period) {
        period.teachers.forEach(function (raw) {
          var person = resolvePerson(raw,maps);
          if (!person) return;
          var key = personKey(person) + '|' + date;
          if (!duties.has(key)) duties.set(key,{grade9:false,grade10:false,grade11:new Set(),standby:false});
          duties.get(key).standby = true;
        });
      });
    });
    return { roster:maps.people, dates:dates, duties:duties };
  }
  function matrixHtml() {
    var model = matrixModel();
    var teacherPages = [], dayPages = [];
    for (var ti=0;ti<model.roster.length;ti+=26) teacherPages.push(model.roster.slice(ti,ti+26));
    for (var di=0;di<model.dates.length;di+=8) dayPages.push(model.dates.slice(di,di+8));
    if (!teacherPages.length) teacherPages.push([]);
    if (!dayPages.length) dayPages.push([]);
    var totalPages = teacherPages.length * dayPages.length;
    var pageNumber = 0;
    var output = [];
    teacherPages.forEach(function (teacherPage) {
      dayPages.forEach(function (datePage) {
        pageNumber++;
        var dayHeaders = datePage.map(function (date) {
          var first = activeRecords().find(function (x) { return x.date === date; });
          return '<th colspan="4" class="day-group"><span>' + esc(dayName(date,first && first.day)) +
            '</span><bdi dir="ltr">' + esc(displayDate(date)) + '</bdi></th>';
        }).join('');
        var subHeaders = datePage.map(function () {
          return '<th class="day-first">9</th><th>10</th><th>11</th><th>احتياط</th>';
        }).join('');
        var rows = teacherPage.map(function (teacher) {
          var cells = datePage.map(function (date) {
            var duty = model.duties.get(personKey(teacher)+'|'+date) ||
              {grade9:false,grade10:false,grade11:new Set(),standby:false};
            var x11 = Array.from(duty.grade11).sort().map(function (period) {
              return 'x<sub>' + esc(period) + '</sub>';
            }).join(' ');
            return '<td class="day-first">' + (duty.grade9?'x':'') + '</td><td>' +
              (duty.grade10?'x':'') + '</td><td>' + x11 + '</td><td>' +
              (duty.standby?'x':'') + '</td>';
          }).join('');
          return '<tr><td class="teacher-name">' + esc(teacher.name) + '</td>' + cells + '</tr>';
        }).join('');
        var rangeLabel = datePage.length
          ? displayDate(datePage[0]) + ' — ' + displayDate(datePage[datePage.length-1])
          : 'لا توجد تواريخ مسجلة';
        output.push('<section class="om-page"><header class="om-header"><div><h1>كشف توزيع المراقبين والاحتياط</h1><strong>' +
          esc(SCHOOL) + '</strong><p>' + esc(termLabel()) + '</p></div><div class="om-meta"><span>عدد المعلمين: ' +
          model.roster.length + '</span><span>الفترة الفعلية: ' + esc(rangeLabel) + '</span><span>أيام هذه الصفحة: ' +
          datePage.length + '</span><span>صفحة ' + pageNumber + ' من ' + totalPages +
          '</span></div></header><div class="om-legend"><span>(x) مراقبة / احتياط</span>' +
          '<span>(x₁) الحادي عشر - الفترة الأولى</span><span>(x₂) الحادي عشر - الفترة الثانية</span></div>' +
          '<table class="om-table"><thead><tr><th class="teacher-head" rowspan="2">اسم المعلم</th>' +
          dayHeaders + '</tr><tr>' + subHeaders + '</tr></thead><tbody>' + rows +
          '</tbody></table><footer class="om-footer"><span>' + esc(SCHOOL) +
          '</span><span>المصدر: التكليفات والاحتياط المحفوظان في النظام</span></footer></section>');
      });
    });
    return output.join('');
  }

  function signatureModel(date, scope) {
    var rows = recordsFor(date,scope), assignments = assignmentMap(), maps = mapsForRoster(false);
    rows.sort(function (a,b) {
      var order = ['grade9','grade10','grade11','grade12'];
      return order.indexOf(a.stageId)-order.indexOf(b.stageId) ||
        Number(a.committeeNum)-Number(b.committeeNum) || Number(a.startMin)-Number(b.startMin);
    });
    rows = rows.map(function (x) {
      var saved = assignments.get(x.uid);
      var one = resolveSavedPerson(saved,'inv1',maps);
      var two = resolveSavedPerson(saved,'inv2',maps);
      return Object.assign({},x,{inv1Name:one?one.name:'',inv2Name:two?two.name:'',
        inv1Key:personKey(one),inv2Key:personKey(two)});
    });
    var standby = [], indexByKey = new Map();
    uniqueDates(rows).forEach(function (d) {
      standbyPeriods(d,scope).forEach(function (period) {
        period.teachers.forEach(function (raw) {
          var person = resolvePerson(raw,maps), key = personKey(person);
          if (!person || !key) return;
          var task = val(period.source && (period.source.committeeLabel || period.source.committee ||
            period.source.assignment || period.source.task));
          if (!indexByKey.has(key)) {
            indexByKey.set(key,standby.length);
            standby.push({name:person.name,task:task});
          } else if (task) {
            var existing = standby[indexByKey.get(key)];
            var tasks = existing.task ? existing.task.split('، ') : [];
            if (!tasks.includes(task)) existing.task = (existing.task ? existing.task + '، ' : '') + task;
          }
        });
      });
    });
    var monitorNames = new Set();
    rows.forEach(function (x) { [x.inv1Key,x.inv2Key].forEach(function (key) { if (val(key)) monitorNames.add(val(key)); }); });
    var first = rows[0];
    return {date:date,day:dayName(date,first&&first.day),rows:rows,standby:standby,monitorCount:monitorNames.size};
  }
  function signaturePages(date,scope,title) {
    var model = signatureModel(date,scope), pages = [];
    for (var i=0;i<model.rows.length;i+=10) pages.push(model.rows.slice(i,i+10));
    if (!pages.length) pages.push([]);
    return pages.map(function (pageRows,page) {
      var previous = '';
      var body = pageRows.map(function (x) {
        var divider = '';
        if (x.stageId !== previous) {
          divider = '<tr class="grade-divider"><td colspan="5">لجان الصف ' + esc(gradeName(x.stageId,x)) + '</td></tr>';
          previous = x.stageId;
        }
        return divider + '<tr><td class="class-code"><bdi dir="ltr">' + esc(classCode(x)) + '</bdi></td>' +
          '<td class="subject">' + esc(x.subject) + '</td><td class="committee">' +
          (val(x.committeeNum) ? 'لجنة رقم ' + esc(x.committeeNum) : '') + '</td>' +
          '<td class="monitor-pair"><div>المراقب الأول: ' + esc(x.inv1Name) + '</div>' +
          '<div>المراقب الثاني: ' + esc(x.inv2Name) + '</div></td>' +
          '<td class="signature-cell"><div></div><div></div></td></tr>';
      }).join('');
      return '<section class="os-page"><header class="os-header"><div><h1>' + esc(title) + '</h1><strong>' +
        esc(SCHOOL) + '</strong><p>' + esc(termLabel()) + '</p></div><div class="os-date"><strong>' + esc(model.day) +
        '</strong><bdi dir="ltr">' + esc(displayDate(date)) + '</bdi></div></header><div class="os-stats">' +
        '<span>عدد اللجان: ' + model.rows.length + '</span><span>عدد المراقبين: ' + model.monitorCount +
        '</span><span>عدد الاحتياط: ' + model.standby.length + '</span></div><table class="os-table"><thead><tr>' +
        '<th>الصف</th><th>المادة</th><th>اللجنة</th><th>المراقبان</th><th>التوقيع</th>' +
        '</tr></thead><tbody>' + body + '</tbody></table><footer class="os-footer"><span>صفحة ' + (page+1) +
        ' من ' + pages.length + '</span><span>' + esc(SCHOOL) + '</span></footer></section>';
    }).join('');
  }
  function reservePages(date,scope,title) {
    var model = signatureModel(date,scope), pages = [];
    for (var i=0;i<model.standby.length;i+=14) pages.push(model.standby.slice(i,i+14));
    if (!pages.length) pages.push([]);
    return pages.map(function (chunk,page) {
      var rows = chunk.map(function (x) {
        return '<tr><td>' + esc(x.name) + '</td><td>' + esc(x.task) + '</td><td class="reserve-signature"></td></tr>';
      }).join('');
      if (!rows) rows = '<tr><td></td><td></td><td class="reserve-signature"></td></tr>';
      return '<section class="os-page os-reserve-page"><header class="os-header"><div><h1>' +
        esc(title) + '</h1><strong>' + esc(SCHOOL) + '</strong><p>' + esc(termLabel()) +
        '</p></div><div class="os-date"><strong>' + esc(model.day) + '</strong><bdi dir="ltr">' +
        esc(displayDate(date)) + '</bdi></div></header><h2>معلمي الاحتياط</h2><table class="os-table reserve-table">' +
        '<thead><tr><th>اسم المعلم</th><th>اللجنة / التكليف إن وُجد</th><th>التوقيع</th></tr></thead><tbody>' +
        rows + '</tbody></table><footer class="os-footer"><span>صفحة الاحتياط ' + (page+1) + ' من ' +
        pages.length + '</span><span>' + esc(SCHOOL) + '</span></footer></section>';
    }).join('');
  }
  function signatureHtml(date) {
    var core = signatureModel(date,'core'), grade12 = signatureModel(date,'grade12');
    if (!core.rows.length && !grade12.rows.length) return '';
    var html = '';
    if (core.rows.length) html += signaturePages(date,'core','كشف التوقيع على المراقبة');
    if (core.rows.length) html += reservePages(date,'core','كشف التوقيع على المراقبة');
    if (grade12.rows.length) {
      html += signaturePages(date,'grade12','كشف التوقيع على المراقبة — الصف الثاني عشر (مستقل)');
      html += reservePages(date,'grade12','كشف التوقيع على المراقبة — الصف الثاني عشر (مستقل)');
    }
    return html + '<section class="os-page os-approvals-page"><header class="os-header"><div><h1>اعتماد التدقيق والمراجعة</h1><strong>' +
      esc(SCHOOL) + '</strong><p>' + esc(termLabel()) + '</p></div><div class="os-date"><bdi dir="ltr">' +
      esc(displayDate(date)) + '</bdi></div></header><section class="os-approvals"><div><strong>مسؤول الكنترول</strong>' +
      '<span>التوقيع: __________________________</span></div><div><strong>رئيس لجنة الكنترول</strong>' +
      '<span>التوقيع: __________________________</span></div><div><strong>مدير المدرسة</strong>' +
      '<span>التوقيع: __________________________</span></div></section><footer class="os-footer">' +
      esc(SCHOOL) + '</footer></section>';
  }

  function printCss() {
    return [
      '@media screen{#'+ROOT_ID+'{display:none!important;}}',
      '#'+ROOT_ID+'{font-family:"Times New Roman",serif!important;color:#000!important;background:#fff!important;direction:rtl;}',
      '#'+ROOT_ID+' *{box-sizing:border-box;font-family:"Times New Roman",serif!important;color:#000!important;}',
      '#'+ROOT_ID+' h1{font-size:16pt;text-align:center;font-weight:700;margin:0 0 1.5mm;}',
      '#'+ROOT_ID+' table{width:100%;border-collapse:collapse;table-layout:fixed;}',
      '#'+ROOT_ID+' th,#'+ROOT_ID+' td{border:.4pt solid #222;padding:1mm;vertical-align:middle;}',
      '#'+ROOT_ID+' th{font-size:9pt;font-weight:700;text-align:center;background:#eee!important;}#'+ROOT_ID+' td{font-size:8.4pt;}',
      '#'+ROOT_ID+' .op-page{min-height:190mm;position:relative;direction:rtl;}',
      '#'+ROOT_ID+' .op-header,#'+ROOT_ID+' .om-header,#'+ROOT_ID+' .os-header{display:flex;justify-content:space-between;align-items:center;border-bottom:1.2pt solid #000;padding-bottom:2mm;margin-bottom:3mm;}',
      '#'+ROOT_ID+' .op-header p,#'+ROOT_ID+' .om-header p,#'+ROOT_ID+' .os-header p{text-align:center;font-size:8.5pt;margin-top:1mm;}',
      '#'+ROOT_ID+' .op-meta,#'+ROOT_ID+' .om-meta,#'+ROOT_ID+' .os-date{display:flex;flex-direction:column;text-align:left;font-size:8pt;gap:1mm;}',
      '#'+ROOT_ID+' .op-table td{height:9mm;}#'+ROOT_ID+' .op-date{text-align:center;}#'+ROOT_ID+' .op-date bdi{display:block;}',
      '#'+ROOT_ID+' .op-classes{text-align:center;direction:ltr;unicode-bidi:isolate;}#'+ROOT_ID+' .op-subject{font-weight:700;}',
      '#'+ROOT_ID+' .op-time{text-align:center;white-space:nowrap;}#'+ROOT_ID+' .op-footer,#'+ROOT_ID+' .om-footer,#'+ROOT_ID+' .os-footer{display:flex;justify-content:space-between;border-top:.5pt solid #555;margin-top:2mm;padding-top:1.5mm;font-size:7.5pt;}',
      '#'+ROOT_ID+' .om-legend{display:flex;justify-content:center;gap:7mm;font-size:8pt;margin:1.5mm 0 2mm;}',
      '#'+ROOT_ID+' .om-table{table-layout:fixed;}#'+ROOT_ID+' .om-table th,#'+ROOT_ID+' .om-table td{padding:.55mm .25mm;text-align:center;font-size:7.2pt;height:6.2mm;line-height:1.05;}',
      '#'+ROOT_ID+' .om-table .teacher-head,#'+ROOT_ID+' .om-table .teacher-name{width:34mm;text-align:right;padding-right:1.5mm;font-size:8pt;white-space:normal;overflow-wrap:anywhere;}',
      '#'+ROOT_ID+' .om-table thead th{background:#eee!important;border:.65pt solid #111;}#'+ROOT_ID+' .om-table .day-first{border-right:1.1pt solid #000!important;}',
      '#'+ROOT_ID+' .om-table tbody tr:nth-child(odd) td{background:#fff!important;}#'+ROOT_ID+' .om-table tbody tr:nth-child(even) td{background:#e6e6e6!important;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      '#'+ROOT_ID+' .om-table tbody td:first-child{border-right:1.15pt solid #000;}#'+ROOT_ID+' .om-table tbody td sub{font-size:65%;vertical-align:sub;}',
      '#'+ROOT_ID+' .os-page{min-height:260mm;direction:rtl;}#'+ROOT_ID+' .os-stats{display:flex;justify-content:center;gap:5mm;border:1px solid #222;padding:2mm;margin:2mm 0 3mm;font-size:9pt;font-weight:700;}',
      '#'+ROOT_ID+' .os-table th,#'+ROOT_ID+' .os-table td{font-size:9pt;padding:1.3mm 1mm;}#'+ROOT_ID+' .os-table td{height:15mm;}',
      '#'+ROOT_ID+' .os-table .class-code,#'+ROOT_ID+' .os-table .committee{text-align:center;font-weight:700;}#'+ROOT_ID+' .os-table .subject{font-weight:700;}',
      '#'+ROOT_ID+' .os-table .monitor-pair{padding:0!important;}#'+ROOT_ID+' .os-table .monitor-pair div{height:7.5mm;padding:1.2mm;border-bottom:.4pt solid #333;font-size:8.5pt;}#'+ROOT_ID+' .os-table .monitor-pair div:last-child{border-bottom:0;}',
      '#'+ROOT_ID+' .os-table .signature-cell{padding:0!important;}#'+ROOT_ID+' .os-table .signature-cell div{height:7.5mm;border-bottom:.4pt solid #333;}#'+ROOT_ID+' .os-table .signature-cell div:last-child{border-bottom:0;}',
      '#'+ROOT_ID+' .grade-divider td{background:#e7e7e7!important;font-weight:700;text-align:right;border-top:1pt solid #000;}',
      '#'+ROOT_ID+' .os-reserve-page h2{text-align:right;font-size:13pt;margin:4mm 0 2mm;border-bottom:1pt solid #000;padding-bottom:1.5mm;}#'+ROOT_ID+' .reserve-table td{height:12mm;}',
      '#'+ROOT_ID+' .os-approvals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4mm;margin-top:12mm;}',
      '#'+ROOT_ID+' .os-approvals div{border-top:1pt solid #000;padding-top:2mm;display:flex;flex-direction:column;gap:12mm;min-height:24mm;font-size:9pt;text-align:center;}',
      '#'+ROOT_ID+' .os-approvals span{white-space:nowrap;font-size:8.5pt;}',
      '@media print{body.exam-official-print-mode>*:not(#'+ROOT_ID+'){display:none!important;}#'+ROOT_ID+'{display:block!important;}#'+ROOT_ID+' .om-table thead,#'+ROOT_ID+' .os-table thead{display:table-header-group;}#'+ROOT_ID+' .om-table tr,#'+ROOT_ID+' .os-table tr{break-inside:avoid;page-break-inside:avoid;}#'+ROOT_ID+' .op-page,#'+ROOT_ID+' .om-page,#'+ROOT_ID+' .os-page{break-after:page;page-break-after:always;margin:0!important;box-shadow:none!important;overflow:visible!important;}#'+ROOT_ID+' .op-page:last-child,#'+ROOT_ID+' .om-page:last-child,#'+ROOT_ID+' .os-page:last-child{break-after:auto;page-break-after:auto;}}'
    ].join('');
  }
  function renderRoot(html,kind) {
    document.getElementById(ROOT_ID)?.remove();
    var node = document.createElement('main');
    node.id = ROOT_ID; node.className = 'official-print-root'; node.dir = 'rtl'; node.innerHTML = html;
    document.body.appendChild(node); document.body.classList.add('exam-official-print-mode');
    var style = document.getElementById(STYLE_ID);
    if (!style) { style = document.createElement('style'); style.id = STYLE_ID; document.head.appendChild(style); }
    style.textContent = '@media print{@page{size:A4 '+(kind==='matrix'?'landscape':'portrait')+';margin:'+
      (kind==='matrix'?'5mm':'8mm')+';}}'+printCss();
  }
  function cloudIsSynced() {
    return !examCloudPendingPayload && !examCloudSaving && !examCloudConflict && !examCloudLastError;
  }
  function checkMatrixGate(records) {
    var assignments = assignmentMap();
    var maps = mapsForRoster(true);
    var scoped = records.map(function (record) {
      var saved = assignments.get(record.uid);
      return Object.assign({},record,{
        inv1:resolveSavedPerson(saved,'inv1',maps),
        inv2:resolveSavedPerson(saved,'inv2',maps)
      });
    });
    var validation = ConstraintValidator.validateSchedule(scoped,state.coreReleaseMap || state.releaseMap || {});
    var periods = uniqueDates(records).flatMap(function (date) {
      return standbyPeriods(date,'core').map(function (period) { return period.source; });
    });
    var coreStandby = state.coreStandbyPlan || {};
    var coreRoster = maps.people;
    var coreGateState = Object.assign({},state,{
      assignments:scoped,
      teachers:{
        omani:coreRoster.filter(function (person) { return person.source && person.source.nat === 'عماني'; }).map(function (person) { return person.source; }),
        expat:coreRoster.filter(function (person) { return person.source && person.source.nat === 'وافد'; }).map(function (person) { return person.source; })
      },
      releaseMap:state.coreReleaseMap || state.releaseMap || {},
      gradingReleasePlanOk:state.coreGradingReleasePlanOk !== false,
      gradingReleaseUnresolved:Array.isArray(state.coreGradingReleaseUnresolved) ? state.coreGradingReleaseUnresolved : [],
      standbyPlan:coreStandby
    });
    var context = {
      action:'general',
      expectedCommitteeUids:records.map(function (record) { return record.uid; }),
      assignments:scoped,
      cloudSynced:cloudIsSynced(),
      validation:validation,
      standbyPeriods:periods,
      standbyShortages:Array.isArray(coreStandby.shortages) ? coreStandby.shortages : []
    };
    var gates = getPrintGateResults(coreGateState,context);
    if (typeof renderPrintGateChecklist === 'function') renderPrintGateChecklist(coreGateState,context);
    var blocked = gates.filter(function (item) { return !item.ok && item.blocking === true; });
    if (blocked.length) {
      notify('أوقفنا الطباعة حتى تكتمل بوابات الاعتماد: '+blocked.map(function (item) { return item.label; }).join('، '),'warning');
      return false;
    }
    return true;
  }

  function printOfficial(kind,date) {
    if (printing) return false;
    if (kind === 'signature' && !dateParts(date)) { notify('اختر تاريخاً فعلياً من جدول الاختبارات.'); return false; }
    var access = accessGate(kind);
    if (!access.ok) { notify(access.message); return false; }

    var html = '';
    if (kind === 'timetable') html = timetableHtml();
    else if (kind === 'matrix') {
      var coreRecords = activeRecords().filter(function (x) { return ['grade9','grade10','grade11'].includes(x.stageId); });
      if (!checkMatrixGate(coreRecords)) return false;
      html = matrixHtml();
    } else {
      if (!checkPrintAllowed('daily-comprehensive',[date])) return false;
      html = signatureHtml(date);
    }
    if (!html) { notify('لا توجد سجلات فعلية مناسبة لهذا المستند في التاريخ أو الجدول المحدد.'); return false; }

    document.getElementById('modal-print-center')?.classList.add('hidden');
    renderRoot(html,kind); printing = true;
    var cleaned = false;
    var cleanup = function () {
      if (cleaned) return;
      cleaned = true; printing = false;
      document.body.classList.remove('exam-official-print-mode');
      document.getElementById(ROOT_ID)?.remove();
      document.getElementById(STYLE_ID)?.remove();
      root.removeEventListener('afterprint',cleanup);
    };
    root.addEventListener('afterprint',cleanup);
    try { root.print(); }
    catch (error) { cleanup(); notify('تعذرت تهيئة الطباعة: '+val(error&&error.message),'error'); return false; }
    root.setTimeout(function () { if (document.visibilityState === 'visible') cleanup(); },90000);
    return true;
  }

  function refreshDateOptions() {
    var select = document.getElementById('official-print-signature-date');
    if (!select) return;
    var records = activeRecords(), dates = uniqueDates(records), current = select.value;
    select.innerHTML = '<option value="">اختر تاريخاً فعلياً من الجدول</option>' + dates.map(function (date) {
      var item = records.find(function (x) { return x.date === date; });
      return '<option value="'+esc(date)+'">'+esc(dayName(date,item&&item.day)+' '+displayDate(date))+'</option>';
    }).join('');
    if (dates.includes(current)) select.value = current;
  }
  function openSharedCenter() {
    var status = accessGate('timetable');
    if (!status.ok) { notify(status.message); return; }
    refreshDateOptions();
    document.getElementById('modal-print-center')?.classList.remove('hidden');
  }
  function injectCenter() {
    var modal = document.getElementById('modal-print-center');
    var host = modal && modal.querySelector('.glass-light');
    if (host && !document.getElementById('official-print-center-controls')) {
      var section = document.createElement('section');
      section.id = 'official-print-center-controls';
      section.className = 'rounded-2xl border border-slate-300 bg-white p-4 space-y-3';
      section.innerHTML = '<div><h3 class="text-sm font-black text-slate-900">المستندات الرسمية للاختبارات النهائية</h3>'+
        '<p class="mt-1 text-xs text-slate-600">تُستخرج مباشرة من إدارة جدول الاختبارات وسجل التوزيع والاحتياط المحفوظ.</p></div>'+
        '<div class="grid grid-cols-1 sm:grid-cols-3 gap-2">'+
        '<button type="button" data-official-print-kind="timetable" class="rounded-xl border border-slate-300 bg-white p-3 text-right text-slate-900"><strong class="block text-sm">أولاً: طباعة جداول الاختبار للجان</strong><small>اليوم والتاريخ والصف واللجان والمادة والوقت</small></button>'+
        '<button type="button" data-official-print-kind="matrix" class="rounded-xl border border-slate-300 bg-white p-3 text-right text-slate-900"><strong class="block text-sm">ثانياً: كشف توزيع المراقبين والاحتياط</strong><small>مصفوفة الأيام والصفوف وعلامات x₁ وx₂</small></button>'+
        '<div class="rounded-xl border border-slate-300 bg-slate-50 p-3"><strong class="block text-sm text-slate-900">ثالثاً: كشف التوقيع على المراقبة</strong>'+
        '<label for="official-print-signature-date" class="block mt-2 text-xs font-bold text-slate-700">اليوم والتاريخ</label>'+
        '<select id="official-print-signature-date" class="w-full mt-1 rounded-lg border border-slate-300 bg-white p-2 text-sm"><option value="">اختر تاريخاً</option></select>'+
        '<button type="button" data-official-print-kind="signature" class="w-full mt-2 rounded-xl bg-slate-800 p-2.5 text-sm font-bold text-white">طباعة كشف التوقيع</button></div></div>';
      host.insertBefore(section,host.children[1]||null);
      section.addEventListener('click',function (event) {
        var button=event.target.closest('[data-official-print-kind]');
        if (!button) return;
        printOfficial(button.getAttribute('data-official-print-kind'),
          document.getElementById('official-print-signature-date')?.value||'');
      });
    }
    var viewerActions = document.querySelector('#exam-viewer-root .exam-viewer-header .flex.flex-wrap.items-center.gap-2');
    if (viewerActions && !document.getElementById('exam-viewer-print-center-button')) {
      var button = document.createElement('button');
      button.id='exam-viewer-print-center-button'; button.type='button';
      button.className='rounded-xl px-4 py-2 text-xs font-extrabold text-white border border-white/20';
      button.style.background='rgba(255,255,255,.10)'; button.textContent='مركز الطباعة';
      button.addEventListener('click',openSharedCenter);
      var themeButton=document.getElementById('exam-viewer-theme-toggle');
      viewerActions.insertBefore(button,themeButton||null);
    }
  }
  function initialize() {
    if (initialized) return;
    initialized = true;
    injectCenter();
    refreshDateOptions();
    document.getElementById('btn-print-menu')?.addEventListener('click',function () {
      root.setTimeout(refreshDateOptions,0);
    });
    if (typeof MutationObserver === 'function') {
      var domObserver = new MutationObserver(function () {
        injectCenter();
        if (document.getElementById('exam-viewer-print-center-button') &&
            document.getElementById('official-print-center-controls')) domObserver.disconnect();
      });
      domObserver.observe(document.body,{childList:true,subtree:true});
    }
    var requested = false;
    try { requested = new URLSearchParams(root.location.search).get('openPrintCenter') === '1'; } catch (_) {}
    if (requested) {
      var tryOpen = function () {
        if (requested && !document.body.classList.contains('exam-booting') &&
            !document.body.classList.contains('exam-access-denied')) {
          requested = false;
          openSharedCenter();
          return true;
        }
        return false;
      };
      if (!tryOpen() && typeof MutationObserver === 'function') {
        var observer = new MutationObserver(function () {
          if (tryOpen()) observer.disconnect();
          if (document.body.classList.contains('exam-access-denied')) observer.disconnect();
        });
        observer.observe(document.body,{attributes:true,attributeFilter:['class']});
      }
    }
  }
  root.ExamOfficialPrintCenter = {
    timetableModel:timetableModel, timetableHtml:timetableHtml, matrixModel:matrixModel,
    matrixHtml:matrixHtml, signatureModel:signatureModel, signatureHtml:signatureHtml,
    printOfficial:printOfficial, refreshDateOptions:refreshDateOptions
  };
  if (root.document) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',initialize,{once:true});
    else initialize();
  }
})(window);
